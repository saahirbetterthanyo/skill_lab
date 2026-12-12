import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import type {
  AnalysisResult,
  CondensedLogSummary,
  TokenStats,
  ValidationReport,
} from "./schemas.ts";

export interface SavedAnalysisRecord {
  id: string;
  created_at: string;
  service: string;
  window: string;
  top_n: number;
  source_type: string;
  sample_id: string | null;
  total_lines: number;
  patterns_kept: number;
  raw_tokens: number;
  condensed_tokens: number;
  reduction_pct: number;
  tokenizer: string;
  processing_ms: number;
  provider: string;
  model_name: string;
  validation_status: "GROUNDED" | "REVIEW_REQUIRED";
  result: AnalysisResult;
  condensed: CondensedLogSummary;
  validation: ValidationReport;
}

export interface AnalysisSummaryRow {
  id: string;
  created_at: string;
  service: string;
  window: string;
  top_n: number;
  source_type: string;
  sample_id: string | null;
  total_lines: number;
  patterns_kept: number;
  raw_tokens: number;
  condensed_tokens: number;
  reduction_pct: number;
  processing_ms: number;
  provider: string;
  model_name: string;
  validation_status: "GROUNDED" | "REVIEW_REQUIRED";
  top_hypothesis: string;
  top_confidence: string;
}

export class AnalysisStore {
  private readonly db: DatabaseSync;

  constructor(dbPath: string) {
    const resolved = path.resolve(dbPath);
    fs.mkdirSync(path.dirname(resolved), { recursive: true });
    this.db = new DatabaseSync(resolved);
    this.init();
  }

  private init(): void {
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS analyses (
        id TEXT PRIMARY KEY,
        created_at TEXT NOT NULL,
        service TEXT NOT NULL,
        window TEXT NOT NULL,
        top_n INTEGER NOT NULL,
        source_type TEXT NOT NULL,
        sample_id TEXT,
        total_lines INTEGER NOT NULL,
        patterns_kept INTEGER NOT NULL,
        raw_tokens INTEGER NOT NULL,
        condensed_tokens INTEGER NOT NULL,
        reduction_pct REAL NOT NULL,
        tokenizer TEXT NOT NULL,
        processing_ms INTEGER NOT NULL,
        provider TEXT NOT NULL,
        model_name TEXT NOT NULL,
        validation_status TEXT NOT NULL,
        top_hypothesis TEXT NOT NULL,
        top_confidence TEXT NOT NULL,
        result_json TEXT NOT NULL,
        condensed_json TEXT NOT NULL,
        validation_json TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_analyses_created_at ON analyses(created_at DESC);
      CREATE INDEX IF NOT EXISTS idx_analyses_status ON analyses(validation_status);
    `);
  }

  save(input: {
    service: string;
    window: string;
    top_n: number;
    source_type: string;
    sample_id?: string | null;
    total_lines: number;
    patterns_kept: number;
    tokens: TokenStats;
    processing_ms: number;
    provider: string;
    model_name: string;
    result: AnalysisResult;
    condensed: CondensedLogSummary;
    validation: ValidationReport;
  }): SavedAnalysisRecord {
    const id = crypto.randomUUID();
    const createdAt = new Date().toISOString();
    const topCause = input.result.root_causes[0];

    const stmt = this.db.prepare(`
      INSERT INTO analyses (
        id, created_at, service, window, top_n, source_type, sample_id,
        total_lines, patterns_kept, raw_tokens, condensed_tokens, reduction_pct,
        tokenizer, processing_ms, provider, model_name, validation_status,
        top_hypothesis, top_confidence, result_json, condensed_json, validation_json
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `);

    stmt.run(
      id,
      createdAt,
      input.service,
      input.window,
      input.top_n,
      input.source_type,
      input.sample_id ?? null,
      input.total_lines,
      input.patterns_kept,
      input.tokens.raw_tokens,
      input.tokens.condensed_tokens,
      input.tokens.reduction_pct,
      input.tokens.tokenizer,
      input.processing_ms,
      input.provider,
      input.model_name,
      input.validation.status,
      topCause?.hypothesis ?? "",
      topCause?.confidence ?? "Low",
      JSON.stringify(input.result),
      JSON.stringify(input.condensed),
      JSON.stringify(input.validation)
    );

    return {
      id,
      created_at: createdAt,
      service: input.service,
      window: input.window,
      top_n: input.top_n,
      source_type: input.source_type,
      sample_id: input.sample_id ?? null,
      total_lines: input.total_lines,
      patterns_kept: input.patterns_kept,
      raw_tokens: input.tokens.raw_tokens,
      condensed_tokens: input.tokens.condensed_tokens,
      reduction_pct: input.tokens.reduction_pct,
      tokenizer: input.tokens.tokenizer,
      processing_ms: input.processing_ms,
      provider: input.provider,
      model_name: input.model_name,
      validation_status: input.validation.status,
      result: input.result,
      condensed: input.condensed,
      validation: input.validation,
    };
  }

  list(filters?: {
    q?: string;
    status?: string;
    sort?: string;
  }): AnalysisSummaryRow[] {
    const clauses: string[] = [];
    const params: string[] = [];

    if (filters?.status && (filters.status === "GROUNDED" || filters.status === "REVIEW_REQUIRED")) {
      clauses.push("validation_status = ?");
      params.push(filters.status);
    }

    if (filters?.q && filters.q.trim()) {
      const pattern = `%${filters.q.trim().toLowerCase()}%`;
      clauses.push("(LOWER(service) LIKE ? OR LOWER(top_hypothesis) LIKE ? OR LOWER(COALESCE(sample_id, '')) LIKE ?)");
      params.push(pattern, pattern, pattern);
    }

    const whereSql = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
    let orderSql = "ORDER BY created_at DESC";
    if (filters?.sort === "oldest") orderSql = "ORDER BY created_at ASC";
    else if (filters?.sort === "reduction_desc") orderSql = "ORDER BY reduction_pct DESC";
    else if (filters?.sort === "tokens_desc") orderSql = "ORDER BY raw_tokens DESC";

    const stmt = this.db.prepare(`
      SELECT id, created_at, service, window, top_n, source_type, sample_id,
             total_lines, patterns_kept, raw_tokens, condensed_tokens, reduction_pct,
             processing_ms, provider, model_name, validation_status,
             top_hypothesis, top_confidence
      FROM analyses
      ${whereSql}
      ${orderSql}
      LIMIT 200
    `);

    const rows = stmt.all(...params) as unknown as AnalysisSummaryRow[];
    return rows;
  }

  getById(id: string): SavedAnalysisRecord | null {
    const stmt = this.db.prepare("SELECT * FROM analyses WHERE id = ?");
    const row = stmt.get(id) as Record<string, unknown> | undefined;
    if (!row) return null;

    return {
      id: String(row.id),
      created_at: String(row.created_at),
      service: String(row.service),
      window: String(row.window),
      top_n: Number(row.top_n),
      source_type: String(row.source_type),
      sample_id: row.sample_id ? String(row.sample_id) : null,
      total_lines: Number(row.total_lines),
      patterns_kept: Number(row.patterns_kept),
      raw_tokens: Number(row.raw_tokens),
      condensed_tokens: Number(row.condensed_tokens),
      reduction_pct: Number(row.reduction_pct),
      tokenizer: String(row.tokenizer),
      processing_ms: Number(row.processing_ms),
      provider: String(row.provider),
      model_name: String(row.model_name),
      validation_status:
        row.validation_status === "GROUNDED" ? "GROUNDED" : "REVIEW_REQUIRED",
      result: JSON.parse(String(row.result_json)) as AnalysisResult,
      condensed: JSON.parse(String(row.condensed_json)) as CondensedLogSummary,
      validation: JSON.parse(String(row.validation_json)) as ValidationReport,
    };
  }

  deleteById(id: string): boolean {
    const stmt = this.db.prepare("DELETE FROM analyses WHERE id = ?");
    const info = stmt.run(id);
    return Number(info.changes) > 0;
  }
}
