import { useEffect, useState } from "react";
import { CheckCircle2, XCircle, AlertTriangle, RefreshCw } from "lucide-react";
import { fetchEvaluation } from "../api";
import type { EvalReport } from "../types";

export function EvaluationView() {
  const [report, setReport] = useState<EvalReport | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchEvaluation();
      setReport(data);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : "Failed to load evaluation report."
      );
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void load();
  }, []);

  if (loading) {
    return (
      <div className="space-y-4 animate-pulse">
        <div className="h-24 rounded-xl bg-slate-200 dark:bg-slate-800" />
        <div className="h-64 rounded-xl bg-slate-200 dark:bg-slate-800" />
      </div>
    );
  }

  if (error) {
    return (
      <div className="rounded-xl border border-red-200 dark:border-red-900 bg-white dark:bg-slate-900 p-6 text-sm text-red-700 dark:text-red-300">
        {error}
      </div>
    );
  }

  if (!report || !report.executed || !report.summary) {
    return (
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-8 space-y-3">
        <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
          Benchmark Evaluation Not Yet Executed
        </h1>
        <p className="text-sm text-slate-600 dark:text-slate-400 max-w-2xl">
          {report?.message ||
            "Evaluation has not been run yet. Configure GEMINI_API_KEY or ANTHROPIC_API_KEY and execute the evaluation script to measure real X, Y, and Z metrics."}
        </p>
        <pre className="inline-block rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950 px-4 py-2 text-xs font-mono text-slate-800 dark:text-slate-200">
          npm run evaluate
        </pre>
      </div>
    );
  }

  const { summary, incidents } = report;
  const misses = incidents.filter((i) => !i.top1_correct);

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Benchmark Evaluation (X, Y, Z)
          </h1>
          <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            <span className="font-mono">{report.provider} / {report.model_name}</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono">{report.tokenizer}</span>
            {report.generated_at && (
              <>
                <span aria-hidden="true">·</span>
                <span>Measured {new Date(report.generated_at).toLocaleString()}</span>
              </>
            )}
          </div>
        </div>
        <button
          type="button"
          onClick={() => void load()}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
        >
          <RefreshCw className="w-3.5 h-3.5" />
          Reload results
        </button>
      </div>

      {/* Measured Headline Claim */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5">
        <div className="text-xs font-medium text-slate-500 dark:text-slate-400">
          Measured Evaluation Finding
        </div>
        <p className="text-base sm:text-lg font-semibold text-slate-900 dark:text-slate-100 mt-1">
          &ldquo;{report.headline}.&rdquo;
        </p>

        <div className="grid grid-cols-2 sm:grid-cols-5 gap-4 mt-5 pt-4 border-t border-slate-200 dark:border-slate-800">
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Mean reduction (X)</div>
            <div className="text-xl font-semibold font-mono tabular-nums text-emerald-600 dark:text-emerald-400 mt-0.5">
              {summary.x_mean_reduction_pct}%
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Top-1 accuracy (Y / Z)</div>
            <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
              {summary.y_top1_correct} / {summary.z_total_incidents}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Top-3 accuracy</div>
            <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
              {summary.top3_correct} / {summary.z_total_incidents} ({summary.top3_accuracy_pct}%)
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Grounded reports</div>
            <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
              {summary.grounded_count} / {summary.z_total_incidents}
            </div>
          </div>
          <div>
            <div className="text-xs text-slate-500 dark:text-slate-400">Mean latency</div>
            <div className="text-xl font-semibold font-mono tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
              {(summary.mean_latency_ms / 1000).toFixed(2)}s
            </div>
          </div>
        </div>
      </div>

      {/* Per-Incident Results Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
        <table className="w-full text-left border-collapse text-xs">
          <thead>
            <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/40 text-slate-500 dark:text-slate-400">
              <th className="py-3 px-4 font-medium">Incident</th>
              <th className="py-3 px-4 font-medium">Planted Root Cause</th>
              <th className="py-3 px-4 font-medium">Predicted Top Cause</th>
              <th className="py-3 px-4 font-medium text-center">Top-1</th>
              <th className="py-3 px-4 font-medium text-center">Top-3</th>
              <th className="py-3 px-4 font-medium text-right">Raw Tokens</th>
              <th className="py-3 px-4 font-medium text-right">Condensed</th>
              <th className="py-3 px-4 font-medium text-right">Reduction</th>
              <th className="py-3 px-4 font-medium text-right">Latency</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
            {incidents.map((row) => (
              <tr
                key={row.id}
                className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
              >
                <td className="py-3 px-4 font-mono whitespace-nowrap">
                  <div className="font-medium text-slate-900 dark:text-slate-100">
                    {row.id}
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">
                    {row.service}
                  </div>
                </td>
                <td className="py-3 px-4 text-slate-700 dark:text-slate-300">
                  {row.planted_cause}
                </td>
                <td className="py-3 px-4 text-slate-800 dark:text-slate-200 max-w-xs">
                  {row.predicted_top_cause}
                </td>
                <td className="py-3 px-4 text-center">
                  {row.top1_correct ? (
                    <span className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Pass
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 font-medium text-red-600 dark:text-red-400">
                      <XCircle className="w-3.5 h-3.5" />
                      Miss
                    </span>
                  )}
                </td>
                <td className="py-3 px-4 text-center font-mono">
                  {row.top3_correct ? (
                    <span className="text-emerald-600 dark:text-emerald-400">Pass</span>
                  ) : (
                    <span className="text-red-600 dark:text-red-400">Miss</span>
                  )}
                </td>
                <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {row.raw_tokens.toLocaleString()}
                </td>
                <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {row.condensed_tokens.toLocaleString()}
                </td>
                <td className="py-3 px-4 text-right font-mono tabular-nums font-semibold text-emerald-600 dark:text-emerald-400">
                  {row.reduction_pct}%
                </td>
                <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-500 dark:text-slate-400">
                  {(row.latency_ms / 1000).toFixed(2)}s
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {/* Honest Miss Reporting */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-2">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Misses &amp; Failure Analysis
        </h2>
        {misses.length === 0 ? (
          <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
            Zero misses on the 8 planted benchmark incidents in this run (Y={summary.y_top1_correct}, Z={summary.z_total_incidents}). Note that synthetic incidents use structured log idioms; noisy unstructured production logs or multi-service cascading outages can still reduce accuracy or produce REVIEW_REQUIRED validation warnings.
          </p>
        ) : (
          <ul className="space-y-2 text-xs text-slate-700 dark:text-slate-300">
            {misses.map((m) => (
              <li key={m.id} className="flex items-start gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
                <span>
                  <strong className="font-mono">{m.id}</strong> ({m.planted_cause}): {m.miss_reason}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}
