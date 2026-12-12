import { useState } from "react";
import { Eye, Play, X } from "lucide-react";
import { fetchSampleContent } from "../api";
import type { SampleIncidentMeta } from "../types";

interface SamplesViewProps {
  samples: SampleIncidentMeta[];
  onRunSample: (sample: SampleIncidentMeta, autoAnalyze: boolean) => void;
  onNotify: (msg: string, tone?: "info" | "error") => void;
}

export function SamplesView({
  samples,
  onRunSample,
  onNotify,
}: SamplesViewProps) {
  const [previewSample, setPreviewSample] = useState<
    (SampleIncidentMeta & { content: string }) | null
  >(null);
  const [loadingPreview, setLoadingPreview] = useState(false);

  const openPreview = async (id: string) => {
    setLoadingPreview(true);
    try {
      const data = await fetchSampleContent(id, true);
      setPreviewSample(data);
    } catch (err) {
      onNotify(
        err instanceof Error ? err.message : "Failed to load sample preview.",
        "error"
      );
    } finally {
      setLoadingPreview(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-lg font-semibold text-slate-900 dark:text-slate-100">
          Sample Incidents (Synthetic Benchmark Corpus)
        </h1>
        <p className="text-xs text-slate-500 dark:text-slate-400 mt-1 max-w-3xl leading-relaxed">
          These 8 incidents are deterministically generated using a seeded RNG (3,900–6,600 lines each) mixing nginx access/error logs, Python tracebacks, and PostgreSQL errors. They are clearly separated from real pasted production logs and include ground-truth labels for repeatable testing.
        </p>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {samples.map((item, idx) => (
          <article
            key={item.id}
            className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-5 flex flex-col justify-between gap-4"
          >
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span className="font-mono">
                  0{idx + 1}. {item.id}
                </span>
                <span className="font-mono tabular-nums">
                  {item.line_count.toLocaleString()} lines · {(item.size_bytes / 1024).toFixed(0)} KB
                </span>
              </div>
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                {item.title}
              </h2>
              <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                {item.description}
              </p>
              <div className="text-xs text-slate-500 dark:text-slate-400 pt-1">
                <span>Service: </span>
                <span className="font-mono text-slate-800 dark:text-slate-200">
                  {item.service}
                </span>
                <span className="mx-1.5" aria-hidden="true">
                  ·
                </span>
                <span>Planted cause: </span>
                <span className="font-medium text-slate-800 dark:text-slate-200">
                  {item.root_cause_label}
                </span>
              </div>
            </div>

            <div className="flex items-center gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => void openPreview(item.id)}
                disabled={loadingPreview}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                <Eye className="w-3.5 h-3.5" />
                Preview logs
              </button>
              <button
                type="button"
                onClick={() => onRunSample(item, false)}
                className="px-3 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors whitespace-nowrap"
              >
                Load into editor
              </button>
              <button
                type="button"
                onClick={() => onRunSample(item, true)}
                className="ml-auto inline-flex items-center gap-1.5 px-3.5 py-1.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700 transition-colors whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                Run analysis
              </button>
            </div>
          </article>
        ))}
      </div>

      {/* Preview Modal */}
      {previewSample && (
        <div
          className="fixed inset-0 z-50 bg-slate-950/60 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-4xl rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden flex flex-col max-h-[85vh]">
            <div className="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                  {previewSample.title} — First 80 Lines (Generated Sample)
                </h3>
                <p className="text-xs text-slate-500 dark:text-slate-400 font-mono mt-0.5">
                  {previewSample.filename} · {previewSample.line_count.toLocaleString()} total lines
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPreviewSample(null)}
                aria-label="Close preview"
                className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <pre className="p-4 overflow-auto text-xs font-mono text-slate-800 dark:text-slate-200 bg-slate-50 dark:bg-slate-950 flex-1 whitespace-pre">
              {previewSample.content}
            </pre>

            <div className="px-5 py-3 border-t border-slate-200 dark:border-slate-800 flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setPreviewSample(null)}
                className="px-3.5 py-1.5 text-xs font-medium rounded-lg border border-slate-200 dark:border-slate-700 text-slate-700 dark:text-slate-200"
              >
                Close
              </button>
              <button
                type="button"
                onClick={() => {
                  const s = previewSample;
                  setPreviewSample(null);
                  onRunSample(s, true);
                }}
                className="px-4 py-1.5 text-xs font-medium rounded-lg bg-blue-600 text-white hover:bg-blue-700"
              >
                Analyze this sample
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
