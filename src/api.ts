import type {
  AnalysisResponse,
  CondensedLogSummary,
  EvalReport,
  HealthInfo,
  HistoryRow,
  SampleIncidentMeta,
  TimeWindow,
} from "./types";

const API_BASE_KEY = "loglens_api_base";

export function getApiBase(): string {
  const saved = localStorage.getItem(API_BASE_KEY);
  return saved ? saved.replace(/\/$/, "") : "";
}

export function setApiBase(url: string): void {
  const cleaned = url.trim().replace(/\/$/, "");
  if (cleaned) localStorage.setItem(API_BASE_KEY, cleaned);
  else localStorage.removeItem(API_BASE_KEY);
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${getApiBase()}${path}`, init);
  if (!res.ok) {
    let message = `Request failed with HTTP ${res.status}`;
    try {
      const errBody = (await res.json()) as { error?: string; detail?: string };
      message = errBody.error || errBody.detail || message;
    } catch {
      const text = await res.text().catch(() => "");
      if (text) message = text.slice(0, 200);
    }
    throw new Error(message);
  }
  return (await res.json()) as T;
}

export function fetchHealth(): Promise<HealthInfo> {
  return apiFetch<HealthInfo>("/api/health");
}

export function analyzePastedLogs(payload: {
  logs: string;
  service: string;
  window: TimeWindow;
  top_n: number;
  source_type: "pasted" | "sample";
  sample_id?: string;
}): Promise<AnalysisResponse> {
  return apiFetch<AnalysisResponse>("/api/analyze", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function analyzeUploadedFile(payload: {
  file: File;
  service: string;
  window: TimeWindow;
  top_n: number;
}): Promise<AnalysisResponse> {
  const form = new FormData();
  form.append("file", payload.file);
  form.append("service", payload.service);
  form.append("window", payload.window);
  form.append("top_n", String(payload.top_n));
  return apiFetch<AnalysisResponse>("/api/analyze/upload", {
    method: "POST",
    body: form,
  });
}

export function preprocessOnly(payload: {
  logs: string;
  service: string;
  window: TimeWindow;
  top_n: number;
}): Promise<{
  condensed: CondensedLogSummary;
  tokens: {
    raw_tokens: number;
    condensed_tokens: number;
    reduction_pct: number;
    tokenizer: string;
  };
  processing_ms: number;
}> {
  return apiFetch("/api/preprocess", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(payload),
  });
}

export function fetchHistory(params?: {
  q?: string;
  status?: string;
  sort?: string;
}): Promise<{ items: HistoryRow[] }> {
  const sp = new URLSearchParams();
  if (params?.q) sp.set("q", params.q);
  if (params?.status && params.status !== "ALL") sp.set("status", params.status);
  if (params?.sort) sp.set("sort", params.sort);
  const qs = sp.toString();
  return apiFetch<{ items: HistoryRow[] }>(`/api/analyses${qs ? `?${qs}` : ""}`);
}

export async function fetchAnalysisById(id: string): Promise<AnalysisResponse> {
  const raw = await apiFetch<Record<string, unknown>>(
    `/api/analyses/${encodeURIComponent(id)}`
  );
  return {
    id: String(raw.id),
    created_at: String(raw.created_at),
    service: String(raw.service),
    window: String(raw.window),
    top_n: Number(raw.top_n),
    source_type: String(raw.source_type),
    sample_id: raw.sample_id ? String(raw.sample_id) : null,
    provider: String(raw.provider),
    model_name: String(raw.model_name),
    result: raw.result as AnalysisResponse["result"],
    validation: raw.validation as AnalysisResponse["validation"],
    condensed: raw.condensed as AnalysisResponse["condensed"],
    stats: {
      total_lines: Number(raw.total_lines),
      matched_lines:
        (raw.condensed as CondensedLogSummary)?.matched_lines ??
        Number(raw.total_lines),
      patterns_kept: Number(raw.patterns_kept),
      raw_tokens: Number(raw.raw_tokens),
      condensed_tokens: Number(raw.condensed_tokens),
      reduction_pct: Number(raw.reduction_pct),
      tokenizer: String(raw.tokenizer ?? "cl100k_base (approx)"),
      processing_ms: Number(raw.processing_ms),
    },
  };
}

export function deleteAnalysis(id: string): Promise<{ deleted: boolean }> {
  return apiFetch(`/api/analyses/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}

export function fetchSamples(): Promise<{
  generated: boolean;
  notice: string;
  items: SampleIncidentMeta[];
}> {
  return apiFetch("/api/samples");
}

export function fetchSampleContent(
  id: string,
  preview = false
): Promise<SampleIncidentMeta & { content: string }> {
  return apiFetch(
    `/api/samples/${encodeURIComponent(id)}${preview ? "?preview=true" : ""}`
  );
}

export function fetchEvaluation(): Promise<EvalReport> {
  return apiFetch<EvalReport>("/api/evaluation");
}

export function getExportUrl(id: string, format: "json" | "csv"): string {
  return `${getApiBase()}/api/analyses/${encodeURIComponent(id)}/export/${format}`;
}
