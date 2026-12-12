import { useEffect, useRef, useState } from "react";
import {
  Activity,
  BarChart3,
  Clock,
  FileCode2,
  Menu,
  Moon,
  Settings,
  Sun,
  Terminal,
  Upload,
  X,
} from "lucide-react";
import {
  analyzePastedLogs,
  analyzeUploadedFile,
  fetchAnalysisById,
  fetchHealth,
  fetchSampleContent,
  fetchSamples,
  preprocessOnly,
} from "./api";
import { EvaluationView } from "./components/EvaluationView";
import { HistoryView } from "./components/HistoryView";
import { ResultPanel } from "./components/ResultPanel";
import { SamplesView } from "./components/SamplesView";
import { SettingsView } from "./components/SettingsView";
import type {
  AnalysisResponse,
  CondensedLogSummary,
  HealthInfo,
  SampleIncidentMeta,
  TimeWindow,
} from "./types";

type NavSection = "analyze" | "history" | "samples" | "evaluation" | "settings";

const ANALYSIS_STAGES = [
  "Parsing logs",
  "Clustering patterns",
  "Condensing",
  "Asking the model",
  "Validating response",
];

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export default function App() {
  const [nav, setNav] = useState<NavSection>("analyze");
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const [theme, setTheme] = useState<"light" | "dark">(() => {
    const saved = localStorage.getItem("loglens_theme");
    return saved === "dark" ? "dark" : "light";
  });

  const [defaultService, setDefaultService] = useState("payments-api");
  const [defaultWindow, setDefaultWindow] = useState<TimeWindow>("1h");
  const [defaultTopN, setDefaultTopN] = useState(15);

  const [logs, setLogs] = useState("");
  const [service, setService] = useState("payments-api");
  const [windowVal, setWindowVal] = useState<TimeWindow>("1h");
  const [topN, setTopN] = useState(15);
  const [uploadedFile, setUploadedFile] = useState<File | null>(null);
  const [activeSampleId, setActiveSampleId] = useState<string>("");

  const [samples, setSamples] = useState<SampleIncidentMeta[]>([]);
  const [health, setHealth] = useState<HealthInfo | null>(null);

  const [analysis, setAnalysis] = useState<AnalysisResponse | null>(null);
  const [preprocessPreview, setPreprocessPreview] = useState<{
    condensed: CondensedLogSummary;
    tokens: {
      raw_tokens: number;
      condensed_tokens: number;
      reduction_pct: number;
      tokenizer: string;
    };
    processing_ms: number;
  } | null>(null);

  const [loading, setLoading] = useState(false);
  const [stageIndex, setStageIndex] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const [toast, setToast] = useState<{
    message: string;
    tone: "info" | "error";
  } | null>(null);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const stageTimerRef = useRef<number | null>(null);

  const notify = (message: string, tone: "info" | "error" = "info") => {
    setToast({ message, tone });
  };

  useEffect(() => {
    if (!toast) return;
    const t = window.setTimeout(() => setToast(null), 3500);
    return () => window.clearTimeout(t);
  }, [toast]);

  useEffect(() => {
    const root = document.documentElement;
    if (theme === "dark") root.classList.add("dark");
    else root.classList.remove("dark");
    localStorage.setItem("loglens_theme", theme);
  }, [theme]);

  useEffect(() => {
    fetchSamples()
      .then((res) => setSamples(res.items))
      .catch(() => {});
    fetchHealth()
      .then((h) => setHealth(h))
      .catch(() => {});
  }, []);

  const startStageProgress = () => {
    setStageIndex(0);
    if (stageTimerRef.current) window.clearInterval(stageTimerRef.current);
    let step = 0;
    stageTimerRef.current = window.setInterval(() => {
      step = Math.min(step + 1, ANALYSIS_STAGES.length - 1);
      setStageIndex(step);
    }, 650);
  };

  const stopStageProgress = () => {
    if (stageTimerRef.current) {
      window.clearInterval(stageTimerRef.current);
      stageTimerRef.current = null;
    }
  };

  const executeAnalysis = async (override?: {
    logsText?: string;
    svc?: string;
    win?: TimeWindow;
    n?: number;
    sampleId?: string;
    file?: File | null;
  }) => {
    const useFile = override?.file !== undefined ? override.file : uploadedFile;
    const text = override?.logsText !== undefined ? override.logsText : logs;
    const svc = override?.svc ?? service;
    const win = override?.win ?? windowVal;
    const n = override?.n ?? topN;
    const sampleId =
      override?.sampleId !== undefined ? override.sampleId : activeSampleId;

    if (!useFile && !text.trim()) {
      setError("Paste raw log lines, upload a .log/.txt file, or load a sample incident.");
      return;
    }

    setLoading(true);
    setError(null);
    setPreprocessPreview(null);
    startStageProgress();

    try {
      let res: AnalysisResponse;
      if (useFile) {
        res = await analyzeUploadedFile({
          file: useFile,
          service: svc,
          window: win,
          top_n: n,
        });
      } else {
        res = await analyzePastedLogs({
          logs: text,
          service: svc,
          window: win,
          top_n: n,
          source_type: sampleId ? "sample" : "pasted",
          sample_id: sampleId || undefined,
        });
      }
      setStageIndex(ANALYSIS_STAGES.length - 1);
      setAnalysis(res);
      notify(
        `Analysis complete: cut tokens by ${res.stats.reduction_pct}% (${res.validation.status}).`
      );
    } catch (err) {
      const msg =
        err instanceof Error ? err.message : "Failed to complete incident analysis.";
      setError(msg);
      setAnalysis(null);
      notify(msg, "error");
    } finally {
      stopStageProgress();
      setLoading(false);
    }
  };

  const handleCondenseOnly = async () => {
    let text = logs;
    if (!text.trim() && uploadedFile) {
      text = await uploadedFile.text();
    }
    if (!text.trim()) {
      setError("Paste logs or select a file before condensing.");
      return;
    }
    setLoading(true);
    setError(null);
    setAnalysis(null);
    setStageIndex(1);
    try {
      const preview = await preprocessOnly({
        logs: text,
        service,
        window: windowVal,
        top_n: topN,
      });
      setPreprocessPreview(preview);
      notify(
        `Condensed ${preview.condensed.total_lines.toLocaleString()} lines (${preview.tokens.reduction_pct}% token reduction).`
      );
    } catch (err) {
      const msg = err instanceof Error ? err.message : "Pre-processing failed.";
      setError(msg);
      notify(msg, "error");
    } finally {
      setLoading(false);
    }
  };

  const handleSampleSelect = async (sampleId: string, autoRun = false) => {
    setActiveSampleId(sampleId);
    if (!sampleId) return;
    try {
      const data = await fetchSampleContent(sampleId, false);
      setUploadedFile(null);
      setLogs(data.content);
      setService(data.service);
      setWindowVal("1h");
      setNav("analyze");
      notify(`Loaded generated sample "${data.title}" (${data.line_count.toLocaleString()} lines).`);
      if (autoRun) {
        await executeAnalysis({
          logsText: data.content,
          svc: data.service,
          win: "1h",
          n: topN,
          sampleId: data.id,
          file: null,
        });
      }
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Failed to load sample incident.",
        "error"
      );
    }
  };

  const handleOpenHistoryRecord = async (id: string) => {
    try {
      const record = await fetchAnalysisById(id);
      setAnalysis(record);
      setPreprocessPreview(null);
      setError(null);
      setService(record.service);
      setNav("analyze");
      notify(`Loaded saved analysis for ${record.service}.`);
    } catch (err) {
      notify(
        err instanceof Error ? err.message : "Could not load saved analysis.",
        "error"
      );
    }
  };

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0] ?? null;
    if (!file) return;
    const ext = file.name.slice(file.name.lastIndexOf(".")).toLowerCase();
    if (ext !== ".log" && ext !== ".txt") {
      notify("Only .log and .txt plain-text files are supported.", "error");
      e.target.value = "";
      return;
    }
    const maxBytes = health?.max_input_bytes ?? 10 * 1024 * 1024;
    if (file.size > maxBytes) {
      notify(
        `File exceeds the ${(maxBytes / (1024 * 1024)).toFixed(0)} MB size limit.`,
        "error"
      );
      e.target.value = "";
      return;
    }
    setUploadedFile(file);
    setActiveSampleId("");
    setLogs("");
    notify(`Attached ${file.name} (${formatBytes(file.size)}).`);
  };

  const navItems: Array<{
    id: NavSection;
    label: string;
    icon: typeof Activity;
  }> = [
    { id: "analyze", label: "Analyze", icon: Activity },
    { id: "history", label: "History", icon: Clock },
    { id: "samples", label: "Sample Incidents", icon: FileCode2 },
    { id: "evaluation", label: "Evaluation", icon: BarChart3 },
    { id: "settings", label: "Settings", icon: Settings },
  ];

  const lineCount = logs ? logs.split("\n").length : 0;

  return (
    <div className="min-h-screen flex bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      {/* Desktop Sidebar */}
      <aside className="hidden lg:flex lg:flex-col w-60 shrink-0 border-r border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
        <div className="h-14 px-5 flex items-center gap-2.5 border-b border-slate-200 dark:border-slate-800">
          <Terminal className="w-4 h-4 text-blue-600 dark:text-blue-400" />
          <span className="text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100">
            LogLens
          </span>
        </div>

        <nav className="p-3 space-y-1 flex-1" aria-label="Primary navigation">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = nav === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setNav(item.id)}
                className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg transition-colors whitespace-nowrap ${
                  active
                    ? "bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                    : "text-slate-600 dark:text-slate-400 hover:bg-slate-50 dark:hover:bg-slate-800/50 hover:text-slate-900 dark:hover:text-slate-200"
                }`}
              >
                <Icon className="w-4 h-4 shrink-0" />
                {item.label}
              </button>
            );
          })}
        </nav>

        <div className="p-4 border-t border-slate-200 dark:border-slate-800 text-xs text-slate-500 dark:text-slate-400 space-y-1">
          <div className="font-medium text-slate-700 dark:text-slate-300">
            On-Call SRE Triage
          </div>
          <div className="font-mono text-[11px] truncate">
            {health ? `${health.provider} · ${health.model_name}` : "Local backend"}
          </div>
        </div>
      </aside>

      {/* Mobile Sidebar Drawer */}
      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 lg:hidden flex">
          <div
            className="fixed inset-0 bg-slate-950/60"
            onClick={() => setMobileMenuOpen(false)}
          />
          <aside className="relative w-64 max-w-[80vw] bg-white dark:bg-slate-900 border-r border-slate-200 dark:border-slate-800 flex flex-col">
            <div className="h-14 px-4 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
              <span className="text-sm font-bold text-slate-900 dark:text-slate-100">
                LogLens
              </span>
              <button
                type="button"
                onClick={() => setMobileMenuOpen(false)}
                className="p-1.5 rounded-md text-slate-500"
                aria-label="Close menu"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <nav className="p-3 space-y-1">
              {navItems.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      setNav(item.id);
                      setMobileMenuOpen(false);
                    }}
                    className={`w-full flex items-center gap-2.5 px-3 py-2 text-sm font-medium rounded-lg ${
                      nav === item.id
                        ? "bg-slate-100 dark:bg-slate-800 text-slate-900 dark:text-slate-100"
                        : "text-slate-600 dark:text-slate-400"
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    {item.label}
                  </button>
                );
              })}
            </nav>
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex-1 flex flex-col min-w-0">
        <header className="h-14 px-4 sm:px-6 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex items-center justify-between gap-4 shrink-0">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(true)}
              className="lg:hidden p-1.5 rounded-lg border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-300"
              aria-label="Open navigation"
            >
              <Menu className="w-4 h-4" />
            </button>
            <div className="text-sm font-medium text-slate-500 dark:text-slate-400 truncate">
              <span>LogLens</span>
              <span className="mx-2" aria-hidden="true">
                /
              </span>
              <span className="text-slate-900 dark:text-slate-100 font-semibold">
                {navItems.find((i) => i.id === nav)?.label}
              </span>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setTheme((t) => (t === "dark" ? "light" : "dark"))}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
          >
            {theme === "dark" ? (
              <>
                <Sun className="w-3.5 h-3.5" />
                Light
              </>
            ) : (
              <>
                <Moon className="w-3.5 h-3.5" />
                Dark
              </>
            )}
          </button>
        </header>

        <main className="flex-1 p-4 sm:p-6 max-w-[1440px] w-full mx-auto">
          {nav === "analyze" && (
            <div className="grid grid-cols-1 xl:grid-cols-12 gap-6 items-start">
              {/* LEFT PANEL: Incident Log Analyzer */}
              <section className="xl:col-span-5 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 space-y-4">
                <div className="flex items-center justify-between gap-2 border-b border-slate-200 dark:border-slate-800 pb-3.5">
                  <h1 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                    Incident Log Analyzer
                  </h1>
                  {activeSampleId && (
                    <span className="text-xs font-mono text-blue-600 dark:text-blue-400">
                      Sample: {activeSampleId}
                    </span>
                  )}
                </div>

                {/* Load Sample Dropdown */}
                <label className="block space-y-1.5">
                  <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                    Load sample incident (generated benchmark data)
                  </span>
                  <select
                    value={activeSampleId}
                    onChange={(e) => void handleSampleSelect(e.target.value, false)}
                    className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                  >
                    <option value="">Select a planted sample incident...</option>
                    {samples.map((s, idx) => (
                      <option key={s.id} value={s.id}>
                        0{idx + 1}. {s.title} ({s.service} · {s.line_count.toLocaleString()} lines)
                      </option>
                    ))}
                  </select>
                </label>

                {/* Logs Textarea */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between">
                    <label
                      htmlFor="raw-logs-input"
                      className="text-xs font-medium text-slate-700 dark:text-slate-300"
                    >
                      Raw application or server logs
                    </label>
                    <div className="flex items-center gap-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
                      {logs && (
                        <span>
                          {lineCount.toLocaleString()} lines · {formatBytes(new Blob([logs]).size)}
                        </span>
                      )}
                      {(logs || uploadedFile) && (
                        <button
                          type="button"
                          onClick={() => {
                            setLogs("");
                            setUploadedFile(null);
                            setActiveSampleId("");
                            if (fileInputRef.current) fileInputRef.current.value = "";
                          }}
                          className="text-slate-500 hover:text-red-600 dark:hover:text-red-400 underline"
                        >
                          Clear
                        </button>
                      )}
                    </div>
                  </div>
                  <textarea
                    id="raw-logs-input"
                    rows={12}
                    value={logs}
                    onChange={(e) => {
                      setLogs(e.target.value);
                      if (uploadedFile) setUploadedFile(null);
                      if (activeSampleId) setActiveSampleId("");
                    }}
                    placeholder="Paste nginx access/error logs, Python tracebacks, or PostgreSQL logs here..."
                    className="w-full rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 p-3 text-xs font-mono text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none focus:ring-2 focus:ring-blue-500 resize-y"
                  />
                </div>

                {/* Upload .log File */}
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 px-3.5 py-2.5 bg-slate-50/50 dark:bg-slate-950/30">
                  <div className="text-xs text-slate-600 dark:text-slate-400 min-w-0 truncate">
                    {uploadedFile ? (
                      <span className="font-mono text-slate-900 dark:text-slate-100">
                        {uploadedFile.name} ({formatBytes(uploadedFile.size)})
                      </span>
                    ) : (
                      <span>
                        Upload a .log or .txt file (max{" "}
                        {Math.round(
                          (health?.max_input_bytes ?? 10 * 1024 * 1024) /
                            (1024 * 1024)
                        )}{" "}
                        MB)
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <input
                      ref={fileInputRef}
                      type="file"
                      accept=".log,.txt,text/plain"
                      onChange={handleFileChange}
                      className="hidden"
                    />
                    <button
                      type="button"
                      onClick={() => fileInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-md border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
                    >
                      <Upload className="w-3.5 h-3.5" />
                      Upload .log file
                    </button>
                  </div>
                </div>

                {/* Controls: Service, Window, Top-N */}
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Service
                    </span>
                    <input
                      type="text"
                      value={service}
                      onChange={(e) => setService(e.target.value)}
                      placeholder="payments-api"
                      className="w-full px-3 py-2 text-xs font-mono rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Time window
                    </span>
                    <select
                      value={windowVal}
                      onChange={(e) => setWindowVal(e.target.value as TimeWindow)}
                      className="w-full px-3 py-2 text-xs rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    >
                      <option value="15m">Last 15 min</option>
                      <option value="1h">Last 1 hour</option>
                      <option value="6h">Last 6 hours</option>
                      <option value="24h">Last 24 hours</option>
                      <option value="all">All</option>
                    </select>
                  </label>

                  <label className="block space-y-1">
                    <span className="text-xs font-medium text-slate-700 dark:text-slate-300">
                      Top-N patterns
                    </span>
                    <input
                      type="number"
                      min={1}
                      max={50}
                      value={topN}
                      onChange={(e) => setTopN(Number(e.target.value))}
                      className="w-full px-3 py-2 text-xs font-mono tabular-nums rounded-lg border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
                    />
                  </label>
                </div>

                {/* Action Buttons */}
                <div className="flex flex-wrap items-center gap-2.5 pt-1">
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void executeAnalysis()}
                    className="flex-1 px-4 py-2.5 text-sm font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-60 disabled:cursor-not-allowed transition-colors whitespace-nowrap"
                  >
                    {loading
                      ? `${ANALYSIS_STAGES[stageIndex] ?? "Analyzing"}...`
                      : "Analyze incident"}
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    onClick={() => void handleCondenseOnly()}
                    className="px-3.5 py-2.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-60 transition-colors whitespace-nowrap"
                  >
                    Condense only
                  </button>
                </div>
              </section>

              {/* RIGHT PANEL: Result */}
              <div className="xl:col-span-7">
                <ResultPanel
                  analysis={analysis}
                  preprocessPreview={preprocessPreview}
                  loading={loading}
                  stageIndex={stageIndex}
                  stages={ANALYSIS_STAGES}
                  error={error}
                />
              </div>
            </div>
          )}

          {nav === "history" && (
            <HistoryView
              onSelectAnalysis={(id) => void handleOpenHistoryRecord(id)}
              onNotify={notify}
              onGoAnalyze={() => setNav("analyze")}
            />
          )}

          {nav === "samples" && (
            <SamplesView
              samples={samples}
              onRunSample={(sample, auto) =>
                void handleSampleSelect(sample.id, auto)
              }
              onNotify={notify}
            />
          )}

          {nav === "evaluation" && <EvaluationView />}

          {nav === "settings" && (
            <SettingsView
              theme={theme}
              onToggleTheme={setTheme}
              defaultService={defaultService}
              defaultWindow={defaultWindow}
              defaultTopN={defaultTopN}
              onSaveDefaults={(cfg) => {
                setDefaultService(cfg.service);
                setDefaultWindow(cfg.window);
                setDefaultTopN(cfg.topN);
                setService(cfg.service);
                setWindowVal(cfg.window);
                setTopN(cfg.topN);
              }}
              health={health}
              onNotify={notify}
            />
          )}
        </main>
      </div>

      {/* Toast Notification */}
      {toast && (
        <div
          role="status"
          aria-live="polite"
          className={`fixed bottom-5 right-5 z-50 max-w-sm rounded-lg border px-4 py-3 text-xs font-medium shadow-lg transition-opacity ${
            toast.tone === "error"
              ? "border-red-200 dark:border-red-900 bg-red-50 dark:bg-red-950 text-red-800 dark:text-red-200"
              : "border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100"
          }`}
        >
          {toast.message}
        </div>
      )}
    </div>
  );
}
