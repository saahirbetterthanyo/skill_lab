import { useState } from "react";
import { Moon, Sun, ShieldCheck } from "lucide-react";
import { getApiBase, setApiBase } from "../api";
import type { HealthInfo, TimeWindow } from "../types";

interface SettingsViewProps {
  theme: "light" | "dark";
  onToggleTheme: (next: "light" | "dark") => void;
  defaultService: string;
  defaultWindow: TimeWindow;
  defaultTopN: number;
  onSaveDefaults: (cfg: {
    service: string;
    window: TimeWindow;
    topN: number;
  }) => void;
  health: HealthInfo | null;
  onNotify: (msg: string, tone?: "info" | "error") => void;
}

export function SettingsView({
  theme,
  onToggleTheme,
  defaultService,
  defaultWindow,
  defaultTopN,
  onSaveDefaults,
  health,
  onNotify,
}: SettingsViewProps) {
  const [svc, setSvc] = useState(defaultService);
  const [win, setWin] = useState<TimeWindow>(defaultWindow);
  const [topN, setTopN] = useState(defaultTopN);
  const [apiBaseInput, setApiBaseInput] = useState(getApiBase());

  const handleSave = () => {
    onSaveDefaults({
      service: svc.trim() || "payments-api",
      window: win,
      topN: Math.max(1, Math.min(50, Number(topN) || 15)),
    });
    setApiBase(apiBaseInput);
    onNotify("Preferences saved to local browser storage.");
  };

  return (
    <div className="space-y-5 max-w-3xl">
      <div>
        <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
          Settings &amp; Runtime Configuration
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
          Client interface defaults and read-only server security posture. API keys are managed exclusively on the backend via environment variables.
        </p>
      </div>

      {/* Appearance */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex items-center justify-between gap-4">
        <div>
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Appearance
          </h2>
          <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
            Switch between light and dark CSS variable themes.
          </p>
        </div>

        <div className="flex items-center gap-1 p-1 rounded-lg bg-slate-100 dark:bg-slate-800">
          <button
            type="button"
            onClick={() => onToggleTheme("light")}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
              theme === "light"
                ? "bg-white text-slate-900 shadow-xs"
                : "text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200"
            }`}
          >
            <Sun className="w-3.5 h-3.5" />
            Light
          </button>
          <button
            type="button"
            onClick={() => onToggleTheme("dark")}
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md transition-colors ${
              theme === "dark"
                ? "bg-slate-900 text-slate-100 shadow-xs"
                : "text-slate-500 hover:text-slate-900"
            }`}
          >
            <Moon className="w-3.5 h-3.5" />
            Dark
          </button>
        </div>
      </section>

      {/* Analyzer Defaults */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
        <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
          Analyzer Defaults &amp; Backend Endpoint
        </h2>

        <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Default service
            </span>
            <input
              type="text"
              value={svc}
              onChange={(e) => setSvc(e.target.value)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-mono"
            />
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Default window
            </span>
            <select
              value={win}
              onChange={(e) => setWin(e.target.value as TimeWindow)}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100"
            >
              <option value="15m">Last 15 min</option>
              <option value="1h">Last 1 hour</option>
              <option value="6h">Last 6 hours</option>
              <option value="24h">Last 24 hours</option>
              <option value="all">All logs</option>
            </select>
          </label>

          <label className="block space-y-1.5">
            <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
              Default Top-N patterns
            </span>
            <input
              type="number"
              min={1}
              max={50}
              value={topN}
              onChange={(e) => setTopN(Number(e.target.value))}
              className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-mono tabular-nums"
            />
          </label>
        </div>

        <label className="block space-y-1.5">
          <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
            Backend API_BASE (leave empty for same-origin /api)
          </span>
          <input
            type="url"
            value={apiBaseInput}
            onChange={(e) => setApiBaseInput(e.target.value)}
            placeholder="https://loglens-api.onrender.com"
            className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 font-mono"
          />
        </label>

        <div className="flex justify-end">
          <button
            type="button"
            onClick={handleSave}
            className="px-4 py-2 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 transition-colors"
          >
            Save preferences
          </button>
        </div>
      </section>

      {/* Read-only Server Security Posture */}
      <section className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
          <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
            Backend Environment &amp; Security Limits (Read-Only)
          </h2>
        </div>

        {health ? (
          <dl className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs pt-1">
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
              <dt className="text-slate-500 dark:text-slate-400">LLM Provider</dt>
              <dd className="font-mono font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                {health.provider}
              </dd>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
              <dt className="text-slate-500 dark:text-slate-400">Model</dt>
              <dd className="font-mono font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                {health.model_name}
              </dd>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
              <dt className="text-slate-500 dark:text-slate-400">Server API Key Status</dt>
              <dd className="font-mono font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                {health.api_key_configured
                  ? "Configured via backend environment"
                  : "Not configured on server"}
              </dd>
            </div>
            <div className="rounded-lg border border-slate-200 dark:border-slate-800 p-3">
              <dt className="text-slate-500 dark:text-slate-400">Max Input Size &amp; Rate Limit</dt>
              <dd className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 mt-0.5">
                {(health.max_input_bytes / (1024 * 1024)).toFixed(1)} MB · {health.rate_limit_per_minute} req/min/IP
              </dd>
            </div>
          </dl>
        ) : (
          <p className="text-xs text-slate-500 dark:text-slate-400">
            Backend health status unavailable.
          </p>
        )}
      </section>
    </div>
  );
}
