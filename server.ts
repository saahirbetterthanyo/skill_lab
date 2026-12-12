import express from "express";
import fs from "node:fs";
import path from "node:path";
import multer from "multer";
import { createServer as createViteServer } from "vite";
import { loadConfig } from "./server/config.ts";
import { AnalysisStore } from "./server/db.ts";
import { buildCsvExport, buildJsonExport } from "./server/exporter.ts";
import { LlmError, analyzeWithLlm, createLlmAdapter } from "./server/llm.ts";
import { condenseLogs } from "./server/preprocess.ts";
import { createRateLimiter } from "./server/rateLimit.ts";
import {
  AnalyzeRequestSchema,
  VALID_WINDOWS,
  type TimeWindow,
} from "./server/schemas.ts";
import { measureCompression } from "./server/tokens.ts";
import { validateAnalysis } from "./server/validation.ts";

const config = loadConfig();
const store = new AnalysisStore(config.sqliteDbPath);
const SAMPLES_DIR = path.resolve(process.cwd(), "samples");
const EVAL_JSON_PATH = path.resolve(process.cwd(), "data", "evaluation_results.json");
const ALLOWED_EXTENSIONS = new Set([".log", ".txt"]);
const ALLOWED_MIME = new Set([
  "text/plain",
  "application/octet-stream",
  "text/x-log",
  "",
]);

interface GroundTruthIncident {
  id: string;
  title: string;
  filename: string;
  service: string;
  is_synthetic_sample: boolean;
  line_count: number;
  size_bytes: number;
  root_cause_label: string;
  description: string;
  keywords: string[];
}

function loadGroundTruth(): GroundTruthIncident[] {
  const gtPath = path.join(SAMPLES_DIR, "ground_truth.json");
  if (!fs.existsSync(gtPath)) return [];
  const parsed = JSON.parse(fs.readFileSync(gtPath, "utf-8")) as {
    incidents?: GroundTruthIncident[];
  };
  return parsed.incidents ?? [];
}

function resolveSafeSamplePath(filename: string): string | null {
  const base = SAMPLES_DIR + path.sep;
  const resolved = path.resolve(SAMPLES_DIR, filename);
  if (!resolved.startsWith(base)) return null;
  return resolved;
}

const app = express();
app.set("trust proxy", 1);

app.use((req, res, next) => {
  const origin = req.headers.origin;
  if (origin) {
    const host = req.headers["x-forwarded-host"] || req.headers.host;
    const isSameHost =
      typeof host === "string" &&
      (origin === `https://${host}` || origin === `http://${host}`);
    if (config.allowedOrigins.includes(origin) || isSameHost) {
      res.setHeader("Access-Control-Allow-Origin", origin);
      res.setHeader("Vary", "Origin");
      res.setHeader("Access-Control-Allow-Methods", "GET,POST,DELETE,OPTIONS");
      res.setHeader("Access-Control-Allow-Headers", "Content-Type");
    } else if (req.path.startsWith("/api/")) {
      res.status(403).json({ error: "Origin not allowed by CORS policy." });
      return;
    }
  }
  if (req.method === "OPTIONS") {
    res.status(204).end();
    return;
  }
  next();
});

const apiLimiter = createRateLimiter(config.rateLimitPerMinute);
app.use("/api/", apiLimiter);

function formatLimitMb(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return Number.isInteger(mb) ? `${mb} MB` : `${mb.toFixed(1)} MB`;
}

app.use(
  "/api/",
  express.json({
    limit: Math.ceil(config.maxInputBytes * 1.5) + 131072,
  })
);

app.use(
  (
    err: unknown,
    _req: express.Request,
    res: express.Response,
    next: express.NextFunction
  ) => {
    if (
      err &&
      typeof err === "object" &&
      "type" in err &&
      (err as { type?: string }).type === "entity.too.large"
    ) {
      res.status(413).json({
        error: `Input exceeds maximum allowed size of ${formatLimitMb(
          config.maxInputBytes
        )}.`,
      });
      return;
    }
    if (err instanceof SyntaxError) {
      res.status(400).json({ error: "Malformed JSON request payload." });
      return;
    }
    next(err);
  }
);

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: config.maxInputBytes },
});

app.get("/api/health", (_req, res) => {
  const keyConfigured =
    config.llmProvider === "anthropic"
      ? Boolean(config.anthropicApiKey)
      : Boolean(config.geminiApiKey);
  res.json({
    status: "ok",
    provider: config.llmProvider,
    model_name: config.modelName,
    api_key_configured: keyConfigured,
    max_input_bytes: config.maxInputBytes,
    rate_limit_per_minute: config.rateLimitPerMinute,
    allowed_origins_count: config.allowedOrigins.length,
  });
});

app.post("/api/preprocess", (req, res) => {
  const parsed = AnalyzeRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({
      error: parsed.error.issues.map((i) => i.message).join("; "),
    });
    return;
  }

  const rawBytes = Buffer.byteLength(parsed.data.logs, "utf-8");
  if (rawBytes > config.maxInputBytes) {
    res.status(413).json({
      error: `Log payload (${rawBytes} bytes) exceeds ${config.maxInputBytes} byte limit.`,
    });
    return;
  }

  const start = Date.now();
  const condensed = condenseLogs(parsed.data.logs, {
    service: parsed.data.service,
    window: parsed.data.window,
    topN: parsed.data.top_n,
  });
  const tokens = measureCompression(parsed.data.logs, condensed);

  res.json({
    condensed,
    tokens,
    processing_ms: Date.now() - start,
  });
});

async function runFullAnalysis(input: {
  logs: string;
  service: string;
  window: TimeWindow;
  top_n: number;
  source_type: "pasted" | "upload" | "sample";
  sample_id?: string;
}) {
  const started = Date.now();
  const condensed = condenseLogs(input.logs, {
    service: input.service,
    window: input.window,
    topN: input.top_n,
  });

  if (condensed.matched_lines === 0 || condensed.patterns.length === 0) {
    throw new LlmError(
      `No log entries matched service="${input.service}" within window="${input.window}". Try setting service to "all" or expanding the time window.`,
      400,
      "NO_MATCHING_LOGS"
    );
  }

  const tokens = measureCompression(input.logs, condensed);
  const adapter = createLlmAdapter(config);
  const { result, retries } = await analyzeWithLlm(
    condensed,
    adapter,
    config.llmTimeoutMs
  );
  const validation = validateAnalysis(result, condensed);
  const processingMs = Date.now() - started;

  const saved = store.save({
    service: input.service,
    window: input.window,
    top_n: input.top_n,
    source_type: input.source_type,
    sample_id: input.sample_id ?? null,
    total_lines: condensed.total_lines,
    patterns_kept: condensed.patterns.length,
    tokens,
    processing_ms: processingMs,
    provider: adapter.providerName,
    model_name: adapter.modelName,
    result,
    condensed,
    validation,
  });

  return {
    id: saved.id,
    created_at: saved.created_at,
    service: saved.service,
    window: saved.window,
    top_n: saved.top_n,
    source_type: saved.source_type,
    sample_id: saved.sample_id,
    provider: saved.provider,
    model_name: saved.model_name,
    retries,
    result: saved.result,
    validation: saved.validation,
    condensed: saved.condensed,
    stats: {
      total_lines: saved.total_lines,
      matched_lines: condensed.matched_lines,
      patterns_kept: saved.patterns_kept,
      raw_tokens: saved.raw_tokens,
      condensed_tokens: saved.condensed_tokens,
      reduction_pct: saved.reduction_pct,
      tokenizer: saved.tokenizer,
      processing_ms: saved.processing_ms,
    },
  };
}

app.post("/api/analyze", async (req, res) => {
  const parsed = AnalyzeRequestSchema.safeParse(req.body);
  if (!parsed.success) {
    res.status(422).json({
      error: parsed.error.issues.map((i) => i.message).join("; "),
    });
    return;
  }

  const rawBytes = Buffer.byteLength(parsed.data.logs, "utf-8");
  if (rawBytes > config.maxInputBytes) {
    res.status(413).json({
      error: `Log payload exceeds ${formatLimitMb(config.maxInputBytes)} limit.`,
    });
    return;
  }

  try {
    const response = await runFullAnalysis(parsed.data);
    res.json(response);
  } catch (err) {
    if (err instanceof LlmError) {
      res.status(err.statusCode).json({ error: err.message, code: err.code });
      return;
    }
    res.status(502).json({ error: "Incident analysis failed unexpectedly." });
  }
});

app.post("/api/analyze/upload", (req, res) => {
  upload.single("file")(req, res, async (uploadErr: unknown) => {
    if (uploadErr) {
      if (
        uploadErr instanceof multer.MulterError &&
        uploadErr.code === "LIMIT_FILE_SIZE"
      ) {
        res.status(413).json({
          error: `Uploaded file exceeds ${formatLimitMb(
            config.maxInputBytes
          )} limit.`,
        });
        return;
      }
      res.status(400).json({ error: "Failed to process uploaded file." });
      return;
    }

    const file = req.file;
    if (!file) {
      res.status(400).json({ error: "No file uploaded. Expected multipart field 'file'." });
      return;
    }

    const ext = path.extname(file.originalname).toLowerCase();
    if (!ALLOWED_EXTENSIONS.has(ext) || !ALLOWED_MIME.has(file.mimetype)) {
      res.status(415).json({
        error: "Unsupported file type. Only .log and .txt plain-text files are accepted.",
      });
      return;
    }

    const rawLogs = file.buffer.toString("utf-8");
    if (!rawLogs.trim()) {
      res.status(422).json({ error: "Uploaded file is empty." });
      return;
    }

    const rawWindow = String(req.body?.window ?? "1h");
    const windowVal: TimeWindow = VALID_WINDOWS.includes(rawWindow as TimeWindow)
      ? (rawWindow as TimeWindow)
      : "1h";
    const service = String(req.body?.service ?? "payments-api").trim().slice(0, 120) || "all";
    const topN = Math.max(
      1,
      Math.min(50, Number.parseInt(String(req.body?.top_n ?? "15"), 10) || 15)
    );

    try {
      const response = await runFullAnalysis({
        logs: rawLogs,
        service,
        window: windowVal,
        top_n: topN,
        source_type: "upload",
      });
      res.json(response);
    } catch (err) {
      if (err instanceof LlmError) {
        res.status(err.statusCode).json({ error: err.message, code: err.code });
        return;
      }
      res.status(502).json({ error: "Uploaded file analysis failed." });
    }
  });
});

app.get("/api/analyses", (req, res) => {
  const q = typeof req.query.q === "string" ? req.query.q : undefined;
  const status = typeof req.query.status === "string" ? req.query.status : undefined;
  const sort = typeof req.query.sort === "string" ? req.query.sort : undefined;
  res.json({ items: store.list({ q, status, sort }) });
});

app.get("/api/analyses/:id", (req, res) => {
  const record = store.getById(req.params.id);
  if (!record) {
    res.status(404).json({ error: "Analysis not found." });
    return;
  }
  res.json(record);
});

app.delete("/api/analyses/:id", (req, res) => {
  const deleted = store.deleteById(req.params.id);
  if (!deleted) {
    res.status(404).json({ error: "Analysis not found." });
    return;
  }
  res.json({ deleted: true, id: req.params.id });
});

app.get("/api/analyses/:id/export/json", (req, res) => {
  const record = store.getById(req.params.id);
  if (!record) {
    res.status(404).json({ error: "Analysis not found." });
    return;
  }
  res.setHeader("Content-Type", "application/json; charset=utf-8");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="loglens-${record.id.slice(0, 8)}.json"`
  );
  res.send(JSON.stringify(buildJsonExport(record), null, 2));
});

app.get("/api/analyses/:id/export/csv", (req, res) => {
  const record = store.getById(req.params.id);
  if (!record) {
    res.status(404).json({ error: "Analysis not found." });
    return;
  }
  res.setHeader("Content-Type", "text/csv; charset=utf-8");
  res.setHeader(
    "Content-Disposition",
    `attachment; filename="loglens-${record.id.slice(0, 8)}.csv"`
  );
  res.send(buildCsvExport(record));
});

app.get("/api/samples", (_req, res) => {
  const incidents = loadGroundTruth();
  res.json({
    generated: true,
    notice: "Synthetic seeded sample incidents generated for repeatable testing and evaluation.",
    items: incidents,
  });
});

app.get("/api/samples/:id", (req, res) => {
  const incidents = loadGroundTruth();
  const match = incidents.find((i) => i.id === req.params.id);
  if (!match) {
    res.status(404).json({ error: "Sample incident not found." });
    return;
  }
  const safePath = resolveSafeSamplePath(match.filename);
  if (!safePath || !fs.existsSync(safePath)) {
    res.status(404).json({ error: "Sample log file missing." });
    return;
  }
  const content = fs.readFileSync(safePath, "utf-8");
  const previewOnly = req.query.preview === "true";
  res.json({
    ...match,
    content: previewOnly ? content.split("\n").slice(0, 80).join("\n") : content,
  });
});

app.get("/api/evaluation", (_req, res) => {
  if (!fs.existsSync(EVAL_JSON_PATH)) {
    res.json({
      executed: false,
      message:
        "Evaluation has not been executed yet. Run `npm run evaluate` (or `python backend/evaluate.py`) with a configured API key to measure X, Y, and Z.",
      summary: null,
      incidents: [],
    });
    return;
  }
  const raw = fs.readFileSync(EVAL_JSON_PATH, "utf-8");
  res.json(JSON.parse(raw));
});

async function startServer() {
  const isProd = process.env.NODE_ENV === "production";
  if (!isProd) {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), "dist");
    app.use(express.static(distDir));
    app.get("*", (_req, res) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  app.listen(config.port, "0.0.0.0", () => {
    console.log(
      `LogLens server listening on port ${config.port} (provider=${config.llmProvider}, model=${config.modelName})`
    );
  });
}

startServer();
