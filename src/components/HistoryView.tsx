import { useCallback, useEffect, useState } from "react";
import {
  CheckCircle2,
  AlertTriangle,
  Eye,
  FileJson,
  FileSpreadsheet,
  Search,
  Trash2,
} from "lucide-react";
import { deleteAnalysis, fetchHistory, getExportUrl } from "../api";
import type { HistoryRow } from "../types";

interface HistoryViewProps {
  onSelectAnalysis: (id: string) => void;
  onNotify: (msg: string, tone?: "info" | "error") => void;
  onGoAnalyze: () => void;
}

export function HistoryView({
  onSelectAnalysis,
  onNotify,
  onGoAnalyze,
}: HistoryViewProps) {
  const [rows, setRows] = useState<HistoryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState("ALL");
  const [sortBy, setSortBy] = useState("newest");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await fetchHistory({
        q: query.trim() || undefined,
        status: statusFilter,
        sort: sortBy,
      });
      setRows(data.items);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Failed to load history.");
    } finally {
      setLoading(false);
    }
  }, [query, statusFilter, sortBy]);

  useEffect(() => {
    const t = setTimeout(() => {
      void load();
    }, 150);
    return () => clearTimeout(t);
  }, [load]);

  const handleDelete = async (id: string) => {
    try {
      await deleteAnalysis(id);
      setRows((prev) => prev.filter((r) => r.id !== id));
      onNotify("Analysis record deleted from SQLite history.");
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to delete record.",
        "error"
      );
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
            Analysis History
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Persisted in SQLite. Raw log payloads are excluded by default; only condensed summaries, token metrics, and structured results are stored.
          </p>
        </div>
      </div>

      {/* Filter Toolbar */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search by service, hypothesis, or sample ID..."
            className="w-full pl-9 pr-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
          {(["ALL", "GROUNDED", "REVIEW_REQUIRED"] as const).map((st) => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                statusFilter === st
                  ? "bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
              }`}
            >
              {st === "ALL" ? "All" : st === "GROUNDED" ? "Grounded" : "Review Required"}
            </button>
          ))}
        </div>

        <select
          value={sortBy}
          onChange={(e) => setSortBy(e.target.value)}
          aria-label="Sort analyses"
          className="px-3 py-2 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-950 text-slate-700 dark:text-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-500"
        >
          <option value="newest">Newest first</option>
          <option value="oldest">Oldest first</option>
          <option value="reduction_desc">Highest token reduction</option>
          <option value="tokens_desc">Largest raw input</option>
        </select>
      </div>

      {error && (
        <div className="rounded-xl border border-red-200 dark:border-red-900 bg-red-50/50 dark:bg-red-950/30 p-4 text-sm text-red-700 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Table */}
      <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-x-auto">
        {loading ? (
          <div className="p-5 space-y-3 animate-pulse">
            {Array.from({ length: 5 }).map((_, i) => (
              <div key={i} className="h-10 rounded-md bg-slate-100 dark:bg-slate-800" />
            ))}
          </div>
        ) : rows.length === 0 ? (
          <div className="p-10 text-center space-y-3">
            <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
              No saved analyses match your filter.
            </p>
            <p className="text-xs text-slate-500 dark:text-slate-400">
              Run an incident analysis to persist results and token metrics in SQLite.
            </p>
            <button
              type="button"
              onClick={onGoAnalyze}
              className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 transition-colors"
            >
              Analyze an incident
            </button>
          </div>
        ) : (
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                <th className="py-3 px-4 font-medium">Timestamp</th>
                <th className="py-3 px-4 font-medium">Service</th>
                <th className="py-3 px-4 font-medium">Top Root-Cause Hypothesis</th>
                <th className="py-3 px-4 font-medium text-right">Tokens</th>
                <th className="py-3 px-4 font-medium text-right">Reduction</th>
                <th className="py-3 px-4 font-medium">Status</th>
                <th className="py-3 px-4 font-medium text-right">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {rows.map((row) => (
                <tr
                  key={row.id}
                  className="hover:bg-slate-50/80 dark:hover:bg-slate-800/40 transition-colors"
                >
                  <td className="py-3 px-4 font-mono tabular-nums text-slate-500 dark:text-slate-400 whitespace-nowrap">
                    {new Date(row.created_at).toLocaleString()}
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    <div className="font-mono font-medium text-slate-900 dark:text-slate-100">
                      {row.service}
                    </div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      {row.window} · {row.source_type}
                    </div>
                  </td>
                  <td className="py-3 px-4 max-w-md">
                    <div className="text-slate-800 dark:text-slate-200 line-clamp-2">
                      {row.top_hypothesis}
                    </div>
                  </td>
                  <td className="py-3 px-4 font-mono tabular-nums text-right text-slate-700 dark:text-slate-300 whitespace-nowrap">
                    {row.raw_tokens.toLocaleString()} → {row.condensed_tokens.toLocaleString()}
                  </td>
                  <td className="py-3 px-4 font-mono tabular-nums text-right font-semibold text-emerald-600 dark:text-emerald-400 whitespace-nowrap">
                    {row.reduction_pct}%
                  </td>
                  <td className="py-3 px-4 whitespace-nowrap">
                    {row.validation_status === "GROUNDED" ? (
                      <span className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400">
                        <CheckCircle2 className="w-3.5 h-3.5" />
                        GROUNDED
                      </span>
                    ) : (
                      <span className="inline-flex items-center gap-1 font-medium text-amber-600 dark:text-amber-400">
                        <AlertTriangle className="w-3.5 h-3.5" />
                        REVIEW
                      </span>
                    )}
                  </td>
                  <td className="py-3 px-4 text-right whitespace-nowrap">
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => onSelectAnalysis(row.id)}
                        title="View details"
                        className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <Eye className="w-3.5 h-3.5" />
                      </button>
                      <a
                        href={getExportUrl(row.id, "json")}
                        title="Export JSON"
                        className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <FileJson className="w-3.5 h-3.5" />
                      </a>
                      <a
                        href={getExportUrl(row.id, "csv")}
                        title="Export CSV"
                        className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
                      >
                        <FileSpreadsheet className="w-3.5 h-3.5" />
                      </a>
                      <button
                        type="button"
                        onClick={() => void handleDelete(row.id)}
                        title="Delete analysis"
                        className="p-1.5 rounded-md border border-slate-200 dark:border-slate-700 text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}
