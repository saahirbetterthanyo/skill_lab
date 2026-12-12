import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { AnalysisStore } from "../server/db.ts";
import { buildCsvExport, buildJsonExport } from "../server/exporter.ts";
import {
  LlmError,
  analyzeWithLlm,
  type LlmProviderAdapter,
} from "../server/llm.ts";
import { parseLogs } from "../server/parser.ts";
import { condenseLogs, normalizeSignature } from "../server/preprocess.ts";
import {
  AnalysisResultSchema,
  AnalyzeRequestSchema,
} from "../server/schemas.ts";
import { measureCompression } from "../server/tokens.ts";
import { validateAnalysis } from "../server/validation.ts";

class StubAdapter implements LlmProviderAdapter {
  readonly providerName = "stub";
  readonly modelName = "stub-model";
  calls = 0;
  private readonly outputs: Array<string | Error>;

  constructor(outputs: Array<string | Error>) {
    this.outputs = outputs;
  }

  async generate(): Promise<string> {
    const item = this.outputs[Math.min(this.calls, this.outputs.length - 1)];
    this.calls += 1;
    if (item instanceof Error) throw item;
    return item;
  }
}

async function runTests() {
  // 1. All log format parsers
  const multiFormat = [
    '10.20.1.5 - - [02/Dec/2026:10:00:01 +0000] "POST /api/v1/payments/123 HTTP/1.1" 504 167 "-" "client/1" rt=30.01 service=payments-api',
    "2026/12/02 10:00:02 [error] 412#412: *991 upstream timed out, server: payments-api",
    "2026-12-02 10:00:03,100 ERROR [payments-api] app.db: Failed query",
    "Traceback (most recent call last):",
    '  File "/app/db.py", line 10, in run',
    "    pool.getconn()",
    "psycopg2.pool.PoolError: connection pool exhausted",
    "2026-12-02 10:00:04.100 UTC [4412] FATAL: remaining connection slots are reserved",
    "unstructured line without timestamp",
  ].join("\n");
  const parsed = parseLogs(multiFormat);
  assert.equal(parsed.totalLines, 9);
  assert.equal(parsed.entries.length, 5);
  assert.equal(parsed.entries[0].format, "nginx_access");
  assert.equal(parsed.entries[1].format, "nginx_error");
  assert.equal(parsed.entries[2].format, "python");
  assert.ok(parsed.entries[2].stackTrace?.includes("PoolError"));
  assert.equal(parsed.entries[3].format, "postgres");
  assert.equal(parsed.entries[4].timestamp, null);

  // 2. Signature normalization
  const sigA = normalizeSignature(
    "Failed req_id=550e8400-e29b-41d4-a716-446655440000 from 10.12.4.9 on /api/v1/orders/98412 wait=2310ms"
  );
  const sigB = normalizeSignature(
    "Failed req_id=111e8400-e29b-41d4-a716-446655440999 from 10.99.8.1 on /api/v1/orders/11223 wait=2490ms"
  );
  assert.equal(sigA, sigB);

  // 3. Grouping and first/last occurrence
  const grouped = condenseLogs(
    [
      "2026-12-02 10:00:01,000 ERROR [payments-api] db: PoolError order_id=101",
      "2026-12-02 10:05:10,000 ERROR [payments-api] db: PoolError order_id=202",
      "2026-12-02 10:12:45,000 ERROR [payments-api] db: PoolError order_id=303",
    ].join("\n"),
    { service: "payments-api", window: "1h", topN: 10 }
  );
  assert.equal(grouped.patterns.length, 1);
  assert.equal(grouped.patterns[0].count, 3);
  assert.equal(grouped.patterns[0].first_seen, "2026-12-02 10:00:01");
  assert.equal(grouped.patterns[0].last_seen, "2026-12-02 10:12:45");

  // 4 & 5. Empty/whitespace input rejected
  assert.equal(AnalyzeRequestSchema.safeParse({ logs: "" }).success, false);
  assert.equal(AnalyzeRequestSchema.safeParse({ logs: "   \n\t " }).success, false);

  // 6. Edge lines: single line, very long line, mixed timestamps, malformed
  const edge = condenseLogs(
    [
      "2026-12-02 10:00:00 ERROR [svc] " + "X".repeat(6000),
      "bare line no timestamp",
      "2026-12-02T10:01:00Z WARN [svc] ISO format",
      "!!! malformed ###",
    ].join("\n"),
    { service: "all", window: "all", topN: 15 }
  );
  assert.equal(edge.total_lines, 4);
  assert.equal(edge.matched_lines, 4);

  // 7. Service filter matching nothing + narrow window
  const scopedLogs = [
    "2026-12-02 08:00:00,000 ERROR [payments-api] early error",
    "2026-12-02 10:00:00,000 INFO [payments-api] later healthy log",
  ].join("\n");
  assert.equal(
    condenseLogs(scopedLogs, { service: "does-not-exist", window: "all" })
      .matched_lines,
    0
  );
  assert.equal(
    condenseLogs(scopedLogs, { service: "payments-api", window: "15m" })
      .matched_lines,
    1
  );

  // 9. LLM retry-once on invalid JSON + failure after retry + timeout
  const validJson = JSON.stringify({
    timeline: [
      { time: "2026-12-02 10:00:01", severity: "ERROR", event: "Pool exhausted" },
    ],
    root_causes: [
      {
        rank: 1,
        hypothesis: "DB connection pool exhausted",
        confidence: "High",
        evidence: ["PoolError order_id=101"],
      },
    ],
    next_steps: ["Inspect DB connection pool size"],
  });
  const retryAdapter = new StubAdapter(["invalid json", "```json\n" + validJson + "\n```"]);
  const retryOut = await analyzeWithLlm(grouped, retryAdapter, 5000);
  assert.equal(retryOut.retries, 1);
  assert.equal(retryAdapter.calls, 2);

  const failAdapter = new StubAdapter(["bad1", "bad2"]);
  await assert.rejects(
    () => analyzeWithLlm(grouped, failAdapter, 5000),
    (err: unknown) => err instanceof LlmError && err.statusCode === 502
  );
  assert.equal(failAdapter.calls, 2);

  const timeoutAdapter = new StubAdapter([new LlmError("timeout", 504, "LLM_TIMEOUT")]);
  await assert.rejects(
    () => analyzeWithLlm(grouped, timeoutAdapter, 5000),
    (err: unknown) => err instanceof LlmError && err.statusCode === 504
  );

  // 10. Rule-based validation + SQLite persistence + CSV/JSON exports
  const badParsed = AnalysisResultSchema.parse({
    timeline: [
      { time: "2026-12-02 10:12:45", severity: "ERROR", event: "Later first" },
      { time: "2026-12-02 10:00:01", severity: "ERROR", event: "Earlier second" },
      { time: "2026-12-02 18:00:00", severity: "ERROR", event: "Fabricated time" },
    ],
    root_causes: [
      { rank: 1, hypothesis: "Unsupported high cause", confidence: "High", evidence: [] },
      {
        rank: 2,
        hypothesis: "Invented evidence",
        confidence: "Medium",
        evidence: ["nonexistent etcd quorum failure"],
      },
    ],
    next_steps: ["=HYPERLINK(\"http://evil\",\"click\")"],
  });
  const valReport = validateAnalysis(badParsed, grouped);
  assert.equal(valReport.is_valid, false);
  assert.equal(valReport.status, "REVIEW_REQUIRED");
  assert.ok(valReport.errors.length >= 2);
  assert.ok(valReport.warnings.length >= 2);

  const tmpDb = path.join(os.tmpdir(), `loglens-test-${Date.now()}.db`);
  const store = new AnalysisStore(tmpDb);
  const tokens = measureCompression(multiFormat, grouped);
  const saved = store.save({
    service: "payments-api",
    window: "1h",
    top_n: 15,
    source_type: "pasted",
    total_lines: grouped.total_lines,
    patterns_kept: grouped.patterns.length,
    tokens,
    processing_ms: 42,
    provider: "stub",
    model_name: "stub-model",
    result: badParsed,
    condensed: grouped,
    validation: valReport,
  });
  assert.ok(store.getById(saved.id));
  const jsonExp = buildJsonExport(saved);
  assert.equal(jsonExp.stats.analysis_id, saved.id);
  const csvExp = buildCsvExport(saved);
  assert.ok(csvExp.includes("'=HYPERLINK"));
  assert.equal(store.deleteById(saved.id), true);
  fs.rmSync(tmpDb, { force: true });

  // 11. All 8 planted root-cause signals survive condensing
  const gt = JSON.parse(
    fs.readFileSync(path.resolve("samples/ground_truth.json"), "utf-8")
  ) as {
    incidents: Array<{
      id: string;
      filename: string;
      service: string;
      keywords: string[];
    }>;
  };
  assert.equal(gt.incidents.length, 8);
  for (const inc of gt.incidents) {
    const raw = fs.readFileSync(path.resolve("samples", inc.filename), "utf-8");
    const condensed = condenseLogs(raw, {
      service: inc.service,
      window: "1h",
      topN: 15,
    });
    const corpus = JSON.stringify(condensed).toLowerCase();
    assert.ok(
      inc.keywords.some((kw) => corpus.includes(kw.toLowerCase())),
      `Signal lost for ${inc.id}`
    );
  }

  console.log("ALL 11 NODE/TS VERIFICATION SUITES PASSED");
}

runTests().catch((err) => {
  console.error(err);
  process.exit(1);
});
