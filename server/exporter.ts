import type { SavedAnalysisRecord } from "./db.ts";

function csvCell(value: string | number | null | undefined): string {
  const raw = String(value ?? "");
  const safe = /^[=+\-@\t\r]/.test(raw) ? `'${raw}` : raw;
  if (/[",\n\r]/.test(safe)) {
    return `"${safe.replace(/"/g, '""')}"`;
  }
  return safe;
}

export function buildJsonExport(record: SavedAnalysisRecord) {
  return {
    timeline: record.result.timeline,
    root_causes: record.result.root_causes,
    next_steps: record.result.next_steps,
    stats: {
      analysis_id: record.id,
      created_at: record.created_at,
      service: record.service,
      window: record.window,
      top_n: record.top_n,
      total_lines: record.total_lines,
      patterns_kept: record.patterns_kept,
      raw_tokens: record.raw_tokens,
      condensed_tokens: record.condensed_tokens,
      reduction_pct: record.reduction_pct,
      tokenizer: record.tokenizer,
      processing_ms: record.processing_ms,
      provider: record.provider,
      model_name: record.model_name,
      validation: record.validation,
    },
  };
}

export function buildCsvExport(record: SavedAnalysisRecord): string {
  const rows: string[][] = [
    ["section", "order_or_time", "severity_or_confidence", "detail", "evidence"],
  ];

  for (const item of record.result.timeline) {
    rows.push(["timeline", item.time, item.severity, item.event, ""]);
  }

  for (const rc of record.result.root_causes) {
    rows.push([
      "root_cause",
      String(rc.rank),
      rc.confidence,
      rc.hypothesis,
      rc.evidence.join(" | "),
    ]);
  }

  record.result.next_steps.forEach((step, idx) => {
    rows.push(["next_step", String(idx + 1), "", step, ""]);
  });

  return rows.map((r) => r.map(csvCell).join(",")).join("\n") + "\n";
}
