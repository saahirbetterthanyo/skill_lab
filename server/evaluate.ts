import fs from "node:fs";
import path from "node:path";
import { loadConfig } from "./config.ts";
import { analyzeWithLlm, createLlmAdapter } from "./llm.ts";
import { condenseLogs } from "./preprocess.ts";
import { measureCompression } from "./tokens.ts";
import { validateAnalysis } from "./validation.ts";

interface GroundTruthItem {
  id: string;
  title: string;
  filename: string;
  service: string;
  root_cause_label: string;
  description: string;
  keywords: string[];
}

export interface EvalIncidentRecord {
  id: string;
  title: string;
  service: string;
  planted_cause: string;
  predicted_top_cause: string;
  top1_correct: boolean;
  top3_correct: boolean;
  validation_status: "GROUNDED" | "REVIEW_REQUIRED";
  raw_tokens: number;
  condensed_tokens: number;
  reduction_pct: number;
  latency_ms: number;
  miss_reason: string | null;
}

export interface EvalReport {
  executed: boolean;
  generated_at: string;
  provider: string;
  model_name: string;
  tokenizer: string;
  headline: string;
  summary: {
    x_mean_reduction_pct: number;
    y_top1_correct: number;
    z_total_incidents: number;
    top3_correct: number;
    top3_accuracy_pct: number;
    mean_latency_ms: number;
    grounded_count: number;
  };
  incidents: EvalIncidentRecord[];
}

function matchesKeywords(text: string, keywords: string[]): boolean {
  const lower = text.toLowerCase();
  return keywords.some((kw) => lower.includes(kw.toLowerCase()));
}

export async function runEvaluation(): Promise<EvalReport> {
  const config = loadConfig();
  const samplesDir = path.resolve(process.cwd(), "samples");
  const gtPath = path.join(samplesDir, "ground_truth.json");
  const gt = JSON.parse(fs.readFileSync(gtPath, "utf-8")) as {
    incidents: GroundTruthItem[];
  };

  const hasKey =
    config.llmProvider === "anthropic"
      ? Boolean(config.anthropicApiKey)
      : Boolean(config.geminiApiKey);

  if (!hasKey) {
    throw new Error(
      `Evaluation was not run because no API key is configured for provider "${config.llmProvider}".`
    );
  }

  const adapter = createLlmAdapter(config);
  const records: EvalIncidentRecord[] = [];
  const pacingMs = Number.parseInt(process.env.EVAL_PACING_MS ?? "1500", 10) || 1500;

  for (let idx = 0; idx < gt.incidents.length; idx += 1) {
    const item = gt.incidents[idx];
    if (idx > 0 && pacingMs > 0) {
      await new Promise((r) => setTimeout(r, pacingMs));
    }
    const logPath = path.join(samplesDir, item.filename);
    const rawLogs = fs.readFileSync(logPath, "utf-8");
    const condensed = condenseLogs(rawLogs, {
      service: item.service,
      window: "1h",
      topN: 15,
    });
    const tokens = measureCompression(rawLogs, condensed);

    const started = Date.now();
    let predictedTop = "";
    let top1Correct = false;
    let top3Correct = false;
    let validationStatus: "GROUNDED" | "REVIEW_REQUIRED" = "REVIEW_REQUIRED";
    let missReason: string | null = null;

    try {
      const { result } = await analyzeWithLlm(
        condensed,
        adapter,
        config.llmTimeoutMs
      );
      const validation = validateAnalysis(result, condensed);
      validationStatus = validation.status;

      const sortedCauses = [...result.root_causes].sort((a, b) => a.rank - b.rank);
      const top1 = sortedCauses[0];
      predictedTop = top1?.hypothesis ?? "(none)";
      const top1Corpus = `${top1?.hypothesis ?? ""} ${(top1?.evidence ?? []).join(" ")}`;
      top1Correct = matchesKeywords(top1Corpus, item.keywords);

      const top3Corpus = sortedCauses
        .slice(0, 3)
        .map((c) => `${c.hypothesis} ${c.evidence.join(" ")}`)
        .join(" ");
      top3Correct = matchesKeywords(top3Corpus, item.keywords);

      if (!top1Correct) {
        missReason = top3Correct
          ? "Root cause appeared in ranks 2-3 rather than rank 1."
          : `Top hypothesis "${predictedTop}" did not match ground-truth keywords (${item.keywords.join(", ")}).`;
      }
    } catch (err) {
      predictedTop = "ERROR";
      missReason = err instanceof Error ? err.message : "LLM call failed";
    }

    const latencyMs = Date.now() - started;
    records.push({
      id: item.id,
      title: item.title,
      service: item.service,
      planted_cause: item.root_cause_label,
      predicted_top_cause: predictedTop,
      top1_correct: top1Correct,
      top3_correct: top3Correct,
      validation_status: validationStatus,
      raw_tokens: tokens.raw_tokens,
      condensed_tokens: tokens.condensed_tokens,
      reduction_pct: tokens.reduction_pct,
      latency_ms: latencyMs,
      miss_reason: missReason,
    });
  }

  const z = records.length;
  const y = records.filter((r) => r.top1_correct).length;
  const top3 = records.filter((r) => r.top3_correct).length;
  const grounded = records.filter((r) => r.validation_status === "GROUNDED").length;
  const meanReduction =
    z > 0
      ? Number(
          (
            records.reduce((acc, r) => acc + r.reduction_pct, 0) / z
          ).toFixed(2)
        )
      : 0;
  const meanLatency =
    z > 0
      ? Math.round(records.reduce((acc, r) => acc + r.latency_ms, 0) / z)
      : 0;

  const headline = `The pipeline cut input tokens by ${meanReduction}% while correctly identifying the root cause in ${y} of ${z} test incidents`;

  const report: EvalReport = {
    executed: true,
    generated_at: new Date().toISOString(),
    provider: adapter.providerName,
    model_name: adapter.modelName,
    tokenizer: "cl100k_base (approx)",
    headline,
    summary: {
      x_mean_reduction_pct: meanReduction,
      y_top1_correct: y,
      z_total_incidents: z,
      top3_correct: top3,
      top3_accuracy_pct: z > 0 ? Number(((top3 / z) * 100).toFixed(1)) : 0,
      mean_latency_ms: meanLatency,
      grounded_count: grounded,
    },
    incidents: records,
  };

  const dataDir = path.resolve(process.cwd(), "data");
  fs.mkdirSync(dataDir, { recursive: true });
  fs.writeFileSync(
    path.join(dataDir, "evaluation_results.json"),
    JSON.stringify(report, null, 2) + "\n",
    "utf-8"
  );

  const mdLines = [
    "# LogLens Evaluation Results",
    "",
    `> **${headline}.**`,
    "",
    `- **Generated at:** ${report.generated_at}`,
    `- **Provider / Model:** \`${report.provider}\` / \`${report.model_name}\``,
    `- **Tokenizer:** \`${report.tokenizer}\``,
    `- **Mean token reduction (X):** ${meanReduction}%`,
    `- **Top-1 accuracy (Y / Z):** ${y} / ${z} (${z > 0 ? ((y / z) * 100).toFixed(1) : 0}%)`,
    `- **Top-3 accuracy:** ${top3} / ${z} (${report.summary.top3_accuracy_pct}%)`,
    `- **Grounded responses:** ${grounded} / ${z}`,
    `- **Mean end-to-end latency:** ${meanLatency} ms`,
    "",
    "| Incident | Planted Root Cause | Predicted Top Cause | Top-1 | Top-3 | Raw Tokens | Condensed Tokens | Reduction | Latency | Status |",
    "| --- | --- | --- | :---: | :---: | ---: | ---: | ---: | ---: | :---: |",
    ...records.map(
      (r) =>
        `| \`${r.id}\` | ${r.planted_cause} | ${r.predicted_top_cause.replace(/\|/g, "/")} | ${
          r.top1_correct ? "PASS" : "MISS"
        } | ${r.top3_correct ? "PASS" : "MISS"} | ${r.raw_tokens.toLocaleString()} | ${r.condensed_tokens.toLocaleString()} | ${r.reduction_pct}% | ${r.latency_ms} ms | ${r.validation_status} |`
    ),
    "",
    "## Misses and Failure Analysis",
    "",
  ];

  const misses = records.filter((r) => !r.top1_correct);
  if (misses.length === 0) {
    mdLines.push(
      "All 8 planted root causes were identified at rank 1 in this evaluation run. Note that synthetic incidents still cannot guarantee identical accuracy on noisy, unformatted production logs with novel error idioms."
    );
  } else {
    for (const m of misses) {
      mdLines.push(`- **${m.id}** (${m.planted_cause}): ${m.miss_reason}`);
    }
  }

  fs.writeFileSync(
    path.resolve(process.cwd(), "results.md"),
    mdLines.join("\n") + "\n",
    "utf-8"
  );

  return report;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runEvaluation()
    .then((report) => {
      console.log(report.headline);
      console.log(
        `Top-3: ${report.summary.top3_correct}/${report.summary.z_total_incidents}, Grounded: ${report.summary.grounded_count}/${report.summary.z_total_incidents}`
      );
    })
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exit(1);
    });
}
