import { useState } from "react";
import {
  AlertCircle,
  AlertTriangle,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Download,
  FileJson,
  FileSpreadsheet,
} from "lucide-react";
import { getExportUrl } from "../api";
import type { AnalysisResponse, CondensedLogSummary, Severity } from "../types";

interface ResultPanelProps {
  analysis: AnalysisResponse | null;
  preprocessPreview: {
    condensed: CondensedLogSummary;
    tokens: {
      raw_tokens: number;
      condensed_tokens: number;
      reduction_pct: number;
      tokenizer: string;
    };
    processing_ms: number;
  } | null;
  loading: boolean;
  stageIndex: number;
  stages: string[];
  error: string | null;
}

function severityTextClass(sev: Severity): string {
  if (sev === "ERROR") return "text-red-600 dark:text-red-400";
  if (sev === "WARN") return "text-amber-600 dark:text-amber-400";
  return "text-blue-600 dark:text-blue-400";
}

function severityBarClass(sev: Severity): string {
  if (sev === "ERROR") return "bg-red-600 dark:bg-red-400";
  if (sev === "WARN") return "bg-amber-500 dark:bg-amber-400";
  return "bg-blue-600 dark:bg-blue-400";
}

function confidenceClass(conf: string): string {
  if (conf === "High")
    return "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/60 dark:text-emerald-300 dark:border-emerald-800";
  if (conf === "Medium")
    return "bg-amber-50 text-amber-700 border-amber-200 dark:bg-amber-950/60 dark:text-amber-300 dark:border-amber-800";
  return "bg-slate-100 text-slate-600 border-slate-200 dark:bg-slate-800 dark:text-slate-300 dark:border-slate-700";
}

export function ResultPanel({
  analysis,
  preprocessPreview,
  loading,
  stageIndex,
  stages,
  error,
}: ResultPanelProps) {
  const [timelineOpen, setTimelineOpen] = useState(true);
  const [modelInputOpen, setModelInputOpen] = useState(false);
  const [checkedSteps, setCheckedSteps] = useState<Record<string, boolean>>({});

  const toggleStep = (key: string) => {
    setCheckedSteps((prev) => ({ ...prev, [key]: !prev[key] }));
  };

  if (loading) {
    return (
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 flex flex-col gap-6">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Incident Log Analyzer: Result
          </h2>
          <span className="text-xs font-mono text-blue-600 dark:text-blue-400">
            {stages[stageIndex] ?? "Processing"}...
          </span>
        </div>

        <ol className="grid grid-cols-1 sm:grid-cols-5 gap-2">
          {stages.map((label, idx) => {
            const done = idx < stageIndex;
            const active = idx === stageIndex;
            return (
              <li
                key={label}
                className={`rounded-lg border px-3 py-2 text-xs transition-colors ${
                  active
                    ? "border-blue-500 bg-blue-50/70 text-blue-700 dark:bg-blue-950/40 dark:text-blue-300 font-medium"
                    : done
                    ? "border-emerald-200 dark:border-emerald-900 bg-emerald-50/40 dark:bg-emerald-950/20 text-emerald-700 dark:text-emerald-300"
                    : "border-slate-200 dark:border-slate-800 text-slate-400 dark:text-slate-500"
                }`}
              >
                <span className="font-mono mr-1.5">{idx + 1}.</span>
                {label}
              </li>
            );
          })}
        </ol>

        <div className="space-y-4 animate-pulse">
          <div className="grid grid-cols-2 sm:grid-cols-5 gap-3">
            {Array.from({ length: 5 }).map((_, i) => (
              <div
                key={i}
                className="h-14 rounded-lg bg-slate-100 dark:bg-slate-800"
              />
            ))}
          </div>
          <div className="h-32 rounded-lg bg-slate-100 dark:bg-slate-800" />
          <div className="h-44 rounded-lg bg-slate-100 dark:bg-slate-800" />
        </div>
      </section>
    );
  }

  if (error) {
    return (
      <section className="rounded-xl border border-red-200 dark:border-red-900/70 bg-white dark:bg-slate-900 p-6">
        <div className="flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-red-600 dark:text-red-400 shrink-0 mt-0.5" />
          <div className="space-y-1.5">
            <h2 className="text-base font-semibold text-red-700 dark:text-red-300">
              Analysis Failed
            </h2>
            <p className="text-sm text-slate-700 dark:text-slate-300 leading-relaxed">
              {error}
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              No synthetic or fallback diagnosis is generated when the backend or model fails.
            </p>
          </div>
        </div>
      </section>
    );
  }

  if (!analysis && preprocessPreview) {
    const { condensed, tokens, processing_ms } = preprocessPreview;
    return (
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-6 space-y-5">
        <div className="flex items-center justify-between border-b border-slate-200 dark:border-slate-800 pb-4">
          <div>
            <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Pre-Processing Preview (No LLM Call)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Deterministic parsing, signature clustering, and token compression output
            </p>
          </div>
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
            {processing_ms} ms
          </span>
        </div>

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 border-b border-slate-200 dark:border-slate-800 pb-4">
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Raw tokens</div>
            <div className="text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {tokens.raw_tokens.toLocaleString()}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Condensed tokens</div>
            <div className="text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {tokens.condensed_tokens.toLocaleString()}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Token reduction</div>
            <div className="text-lg font-semibold font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
              {tokens.reduction_pct}%
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Patterns kept</div>
            <div className="text-lg font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100">
              {condensed.patterns.length} / {condensed.unique_patterns}
            </div>
          </div>
        </div>

        <div>
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-2">
            Condensed JSON Payload ({tokens.tokenizer})
          </h3>
          <pre className="max-h-[480px] overflow-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words">
            {JSON.stringify(condensed, null, 2)}
          </pre>
        </div>
      </section>
    );
  }

  if (!analysis) {
    return (
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 flex flex-col justify-center min-h-[520px]">
        <div className="max-w-md space-y-3">
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Incident Log Analyzer: Result
          </h2>
          <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
            Paste raw server logs, upload a <span className="font-mono">.log</span> file, or load one of the 8 seeded sample incidents on the left to inspect the incident timeline, ranked root-cause hypotheses, and token reduction metrics.
          </p>
          <div className="pt-2 text-xs text-slate-500 dark:text-slate-400 space-y-1.5">
            <div>1. Deterministic regex parsing across nginx, Python tracebacks, and PostgreSQL.</div>
            <div>2. Signature clustering and stack-trace deduplication before calling the LLM.</div>
            <div>3. Independent rule-based grounding verification of every timestamp and evidence item.</div>
          </div>
        </div>
      </section>
    );
  }

  const { result, validation, stats, condensed } = analysis;
  const completedSteps = result.next_steps.filter(
    (_, idx) => checkedSteps[`${analysis.id}-${idx}`]
  ).length;

  return (
    <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 divide-y divide-slate-200 dark:divide-slate-800">
      {/* Header & Actions */}
      <div className="p-5 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Incident Log Analyzer: Result
          </h2>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-1">
            <span className="font-mono text-slate-700 dark:text-slate-300">{analysis.service}</span>
            <span aria-hidden="true">·</span>
            <span>Window: {analysis.window}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{analysis.model_name}</span>
            {analysis.source_type === "sample" && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-blue-600 dark:text-blue-400 font-medium">
                  Generated sample ({analysis.sample_id})
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <a
            href={getExportUrl(analysis.id, "json")}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <FileJson className="w-3.5 h-3.5" />
            Export JSON
          </a>
          <a
            href={getExportUrl(analysis.id, "csv")}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            Export CSV
          </a>
        </div>
      </div>

      {/* Stats Bar */}
      <div className="px-5 py-4 grid grid-cols-2 sm:grid-cols-6 gap-4 bg-slate-50/70 dark:bg-slate-950/40">
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Raw tokens</div>
          <div className="text-sm font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
            {stats.raw_tokens.toLocaleString()}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Condensed</div>
          <div className="text-sm font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
            {stats.condensed_tokens.toLocaleString()}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Reduction</div>
          <div className="text-sm font-semibold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5">
            {stats.reduction_pct}%
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Patterns kept</div>
          <div className="text-sm font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
            {stats.patterns_kept}
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Time</div>
          <div className="text-sm font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
            {(stats.processing_ms / 1000).toFixed(2)}s
          </div>
        </div>
        <div>
          <div className="text-xs text-slate-500 dark:text-slate-400">Validation</div>
          <div className="mt-0.5 flex items-center gap-1 text-xs font-semibold">
            {validation.status === "GROUNDED" ? (
              <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                <CheckCircle2 className="w-3.5 h-3.5" />
                GROUNDED
              </span>
            ) : (
              <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400">
                <AlertTriangle className="w-3.5 h-3.5" />
                REVIEW_REQUIRED
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Independent Validation Findings */}
      {(validation.errors.length > 0 || validation.warnings.length > 0) && (
        <div className="px-5 py-3.5 bg-amber-50/60 dark:bg-amber-950/20 space-y-1.5">
          <div className="text-xs font-semibold text-amber-800 dark:text-amber-300">
            Rule-based validation findings ({validation.errors.length} errors, {validation.warnings.length} warnings)
          </div>
          {validation.errors.map((err, i) => (
            <div key={`e-${i}`} className="text-xs text-red-700 dark:text-red-300">
              ERROR: {err}
            </div>
          ))}
          {validation.warnings.map((warn, i) => (
            <div key={`w-${i}`} className="text-xs text-amber-700 dark:text-amber-300">
              WARN: {warn}
            </div>
          ))}
        </div>
      )}

      {/* Collapsible Incident Timeline */}
      <div className="p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setTimelineOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
          >
            {timelineOpen ? (
              <ChevronDown className="w-4 h-4" />
            ) : (
              <ChevronRight className="w-4 h-4" />
            )}
            Incident timeline ({result.timeline.length})
          </button>

          <div className="flex items-center gap-3 text-xs text-slate-500 dark:text-slate-400">
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-xs bg-red-600 dark:bg-red-400" />
              ERROR
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-xs bg-amber-500 dark:bg-amber-400" />
              WARN
            </span>
            <span className="inline-flex items-center gap-1.5">
              <span className="w-2 h-2 rounded-xs bg-blue-600 dark:bg-blue-400" />
              INFO
            </span>
          </div>
        </div>

        {timelineOpen && (
          <ol className="mt-4 space-y-2.5">
            {result.timeline.map((item, idx) => (
              <li
                key={`${item.time}-${idx}`}
                className="grid grid-cols-1 sm:grid-cols-[155px_58px_1fr] gap-2 sm:gap-3 items-baseline text-xs py-1.5 border-b border-slate-100 dark:border-slate-800/70 last:border-b-0"
              >
                <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {item.time}
                </span>
                <span className={`font-mono font-semibold inline-flex items-center gap-1.5 ${severityTextClass(item.severity)}`}>
                  <span className={`w-1.5 h-1.5 rounded-xs ${severityBarClass(item.severity)}`} />
                  {item.severity}
                </span>
                <span className="text-slate-800 dark:text-slate-200 leading-relaxed">
                  {item.event}
                </span>
              </li>
            ))}
          </ol>
        )}
      </div>

      {/* Ranked Likely Root Causes */}
      <div className="p-5 space-y-3.5">
        <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Likely root causes
        </h3>

        <div className="space-y-3">
          {result.root_causes
            .slice()
            .sort((a, b) => a.rank - b.rank)
            .map((rc) => (
              <div
                key={rc.rank}
                className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/50 dark:bg-slate-950/30 p-4 space-y-2.5"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="text-sm font-semibold text-slate-900 dark:text-slate-100 leading-snug">
                    <span className="font-mono text-slate-400 dark:text-slate-500 mr-2">
                      #{rc.rank}
                    </span>
                    {rc.hypothesis}
                  </div>
                  <span
                    className={`shrink-0 px-2 py-0.5 text-xs font-medium rounded-md border ${confidenceClass(
                      rc.confidence
                    )}`}
                  >
                    {rc.confidence}
                  </span>
                </div>

                {rc.evidence.length > 0 ? (
                  <ul className="space-y-1 pl-4 list-disc text-xs text-slate-600 dark:text-slate-300">
                    {rc.evidence.map((ev, eIdx) => (
                      <li key={eIdx} className="font-mono break-words leading-relaxed">
                        {ev}
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="text-xs text-amber-600 dark:text-amber-400">
                    No direct evidence strings cited by the model.
                  </p>
                )}
              </div>
            ))}
        </div>
      </div>

      {/* Suggested Next Steps Checklist */}
      <div className="p-5 space-y-3">
        <div className="flex items-center justify-between">
          <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Suggested next steps
          </h3>
          <span className="text-xs font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {completedSteps}/{result.next_steps.length} completed
          </span>
        </div>

        <ul className="space-y-2">
          {result.next_steps.map((step, idx) => {
            const key = `${analysis.id}-${idx}`;
            const checked = Boolean(checkedSteps[key]);
            return (
              <li key={key}>
                <label className="flex items-start gap-2.5 cursor-pointer text-sm text-slate-700 dark:text-slate-200 select-none">
                  <input
                    type="checkbox"
                    checked={checked}
                    onChange={() => toggleStep(key)}
                    className="mt-1 h-4 w-4 rounded border-slate-300 dark:border-slate-600 accent-blue-600 cursor-pointer"
                  />
                  <span className={checked ? "line-through text-slate-400 dark:text-slate-500" : ""}>
                    {step}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      </div>

      {/* Collapsible What the Model Saw */}
      <div className="p-5">
        <div className="flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={() => setModelInputOpen((v) => !v)}
            className="inline-flex items-center gap-1.5 text-sm font-semibold text-slate-900 dark:text-slate-100 hover:text-blue-600 dark:hover:text-blue-400 transition-colors"
          >
            {modelInputOpen ? (
              <ChevronDown className="w-4 h-4" />
            ) : (
              <ChevronRight className="w-4 h-4" />
            )}
            What the model saw
          </button>
          <span className="text-xs font-mono text-slate-500 dark:text-slate-400 tabular-nums">
            {stats.condensed_tokens.toLocaleString()} tokens · {stats.tokenizer}
          </span>
        </div>

        {modelInputOpen && (
          <div className="mt-3 space-y-2">
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Exact condensed JSON wrapped in <span className="font-mono">&lt;untrusted_logs&gt;</span> tags and sent to <span className="font-mono">{analysis.model_name}</span> ({stats.total_lines.toLocaleString()} raw lines compressed to {condensed.patterns.length} top patterns).
            </p>
            <pre className="max-h-96 overflow-auto rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 p-4 text-xs font-mono text-slate-800 dark:text-slate-200 whitespace-pre-wrap break-words">
              {JSON.stringify(condensed, null, 2)}
            </pre>
            <div className="flex justify-end">
              <a
                href={getExportUrl(analysis.id, "json")}
                className="inline-flex items-center gap-1.5 text-xs text-blue-600 dark:text-blue-400 hover:underline"
              >
                <Download className="w-3.5 h-3.5" />
                Download full JSON report
              </a>
            </div>
          </div>
        )}
      </div>
    </section>
  );
}
