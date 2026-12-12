import "dotenv/config";

export interface AppConfig {
  llmProvider: "gemini" | "anthropic";
  modelName: string;
  geminiApiKey: string;
  anthropicApiKey: string;
  allowedOrigins: string[];
  maxInputBytes: number;
  rateLimitPerMinute: number;
  sqliteDbPath: string;
  llmTimeoutMs: number;
  port: number;
}

function parseProvider(raw: string | undefined): "gemini" | "anthropic" {
  const val = (raw ?? "gemini").trim().toLowerCase();
  return val === "anthropic" ? "anthropic" : "gemini";
}

export function loadConfig(): AppConfig {
  const llmProvider = parseProvider(process.env.LLM_PROVIDER);
  const defaultModel =
    llmProvider === "anthropic"
      ? "claude-sonnet-4-20250514"
      : "gemini-3.5-flash-lite";

  const rawOrigins =
    process.env.ALLOWED_ORIGINS ??
    "http://localhost:3000,http://localhost:5173,http://127.0.0.1:3000";
  const allowedOrigins = rawOrigins
    .split(",")
    .map((o) => o.trim())
    .filter(Boolean);

  if (process.env.APP_URL) {
    allowedOrigins.push(process.env.APP_URL.trim());
  }

  return {
    llmProvider,
    modelName: (process.env.MODEL_NAME ?? defaultModel).trim() || defaultModel,
    geminiApiKey: (process.env.GEMINI_API_KEY ?? "").trim(),
    anthropicApiKey: (process.env.ANTHROPIC_API_KEY ?? "").trim(),
    allowedOrigins: Array.from(new Set(allowedOrigins)),
    maxInputBytes: Math.max(
      1024,
      Number.parseInt(process.env.MAX_INPUT_BYTES ?? "5242880", 10) || 5242880
    ),
    rateLimitPerMinute: Math.max(
      1,
      Number.parseInt(process.env.RATE_LIMIT ?? "30", 10) || 30
    ),
    sqliteDbPath: process.env.SQLITE_DB_PATH ?? "data/loglens.db",
    llmTimeoutMs: Math.max(
      5000,
      Number.parseInt(process.env.LLM_TIMEOUT_MS ?? "60000", 10) || 60000
    ),
    port: Number.parseInt(process.env.PORT ?? "3000", 10) || 3000,
  };
}
