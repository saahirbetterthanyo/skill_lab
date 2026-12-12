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

const MIN_SAFE_INPUT_BYTES = 5 * 1024 * 1024;
const DEFAULT_MAX_INPUT_BYTES = 10 * 1024 * 1024;

function parseMaxInputBytes(raw: string | undefined): number {
  const parsed = Number.parseInt(raw ?? "", 10);
  if (!Number.isFinite(parsed) || parsed < MIN_SAFE_INPUT_BYTES) {
    return DEFAULT_MAX_INPUT_BYTES;
  }
  return parsed;
}

function parseModelName(
  raw: string | undefined,
  provider: "gemini" | "anthropic",
  fallback: string
): string {
  const candidate = (raw ?? "").trim();
  if (!candidate) return fallback;
  const pattern =
    provider === "anthropic" ? /^claude-[a-z0-9._-]+$/i : /^gemini-[a-z0-9._-]+$/i;
  return pattern.test(candidate) ? candidate : fallback;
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
    modelName: parseModelName(process.env.MODEL_NAME, llmProvider, defaultModel),
    geminiApiKey: (process.env.GEMINI_API_KEY ?? "").trim(),
    anthropicApiKey: (process.env.ANTHROPIC_API_KEY ?? "").trim(),
    allowedOrigins: Array.from(new Set(allowedOrigins)),
    maxInputBytes: parseMaxInputBytes(process.env.MAX_INPUT_BYTES),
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
