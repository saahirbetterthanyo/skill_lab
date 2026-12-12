import { GoogleGenAI, ThinkingLevel, Type } from "@google/genai";
import type { AppConfig } from "./config.ts";
import { SYSTEM_INSTRUCTION, buildUserPrompt } from "./prompt.ts";
import {
  AnalysisResultSchema,
  type AnalysisResult,
  type CondensedLogSummary,
} from "./schemas.ts";

export class LlmError extends Error {
  readonly statusCode: number;
  readonly code: string;

  constructor(message: string, statusCode: number, code: string) {
    super(message);
    this.statusCode = statusCode;
    this.code = code;
  }
}

export interface LlmProviderAdapter {
  readonly providerName: string;
  readonly modelName: string;
  generate(systemPrompt: string, userPrompt: string, timeoutMs: number): Promise<string>;
}

const GEMINI_RESPONSE_SCHEMA = {
  type: Type.OBJECT,
  properties: {
    timeline: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          time: { type: Type.STRING },
          severity: { type: Type.STRING, enum: ["ERROR", "WARN", "INFO"] },
          event: { type: Type.STRING },
        },
        required: ["time", "severity", "event"],
      },
    },
    root_causes: {
      type: Type.ARRAY,
      items: {
        type: Type.OBJECT,
        properties: {
          rank: { type: Type.INTEGER },
          hypothesis: { type: Type.STRING },
          confidence: { type: Type.STRING, enum: ["High", "Medium", "Low"] },
          evidence: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
        required: ["rank", "hypothesis", "confidence", "evidence"],
      },
    },
    next_steps: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
  },
  required: ["timeline", "root_causes", "next_steps"],
};

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(
        new LlmError(
          `LLM request timed out after ${Math.round(timeoutMs / 1000)}s`,
          504,
          "LLM_TIMEOUT"
        )
      );
    }, timeoutMs);
    promise.then(
      (val) => {
        clearTimeout(timer);
        resolve(val);
      },
      (err) => {
        clearTimeout(timer);
        reject(err);
      }
    );
  });
}

export class GeminiAdapter implements LlmProviderAdapter {
  readonly providerName = "gemini";
  readonly modelName: string;
  private readonly client: GoogleGenAI;

  constructor(apiKey: string, modelName: string) {
    if (!apiKey) {
      throw new LlmError(
        "GEMINI_API_KEY is not configured on the server.",
        503,
        "MISSING_API_KEY"
      );
    }
    this.modelName = modelName;
    this.client = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          "User-Agent": "aistudio-build",
        },
      },
    });
  }

  async generate(
    systemPrompt: string,
    userPrompt: string,
    timeoutMs: number
  ): Promise<string> {
    try {
      const supportsThinkingLevel = /^gemini-4-/i.test(this.modelName);
      const response = await withTimeout(
        this.client.models.generateContent({
          model: this.modelName,
          contents: userPrompt,
          config: {
            systemInstruction: systemPrompt,
            responseMimeType: "application/json",
            responseSchema: GEMINI_RESPONSE_SCHEMA,
            ...(supportsThinkingLevel
              ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } }
              : {}),
          },
        }),
        timeoutMs
      );
      const text = response.text;
      if (!text || !text.trim()) {
        throw new LlmError(
          "Model returned an empty response.",
          502,
          "LLM_EMPTY_RESPONSE"
        );
      }
      return text;
    } catch (err) {
      if (err instanceof LlmError) throw err;
      const msg = err instanceof Error ? err.message : "Gemini upstream error";
      throw new LlmError(`Gemini API request failed: ${msg}`, 502, "LLM_UPSTREAM");
    }
  }
}

export class AnthropicAdapter implements LlmProviderAdapter {
  readonly providerName = "anthropic";
  readonly modelName: string;
  private readonly apiKey: string;

  constructor(apiKey: string, modelName: string) {
    if (!apiKey) {
      throw new LlmError(
        "ANTHROPIC_API_KEY is not configured on the server.",
        503,
        "MISSING_API_KEY"
      );
    }
    this.apiKey = apiKey;
    this.modelName = modelName;
  }

  async generate(
    systemPrompt: string,
    userPrompt: string,
    timeoutMs: number
  ): Promise<string> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      const res = await fetch("https://api.anthropic.com/v1/messages", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-api-key": this.apiKey,
          "anthropic-version": "2023-06-01",
        },
        body: JSON.stringify({
          model: this.modelName,
          max_tokens: 2048,
          system: systemPrompt,
          messages: [{ role: "user", content: userPrompt }],
        }),
        signal: controller.signal,
      });
      if (!res.ok) {
        const body = await res.text().catch(() => "");
        throw new LlmError(
          `Anthropic API returned HTTP ${res.status}${body ? `: ${body.slice(0, 180)}` : ""}`,
          502,
          "LLM_UPSTREAM"
        );
      }
      const data = (await res.json()) as {
        content?: Array<{ type?: string; text?: string }>;
      };
      const text = data.content?.find((b) => b.type === "text")?.text ?? "";
      if (!text.trim()) {
        throw new LlmError(
          "Anthropic model returned an empty response.",
          502,
          "LLM_EMPTY_RESPONSE"
        );
      }
      return text;
    } catch (err) {
      if (err instanceof LlmError) throw err;
      if (err instanceof Error && err.name === "AbortError") {
        throw new LlmError(
          `LLM request timed out after ${Math.round(timeoutMs / 1000)}s`,
          504,
          "LLM_TIMEOUT"
        );
      }
      const msg = err instanceof Error ? err.message : "Anthropic upstream error";
      throw new LlmError(`Anthropic API request failed: ${msg}`, 502, "LLM_UPSTREAM");
    } finally {
      clearTimeout(timer);
    }
  }
}

export function createLlmAdapter(config: AppConfig): LlmProviderAdapter {
  if (config.llmProvider === "anthropic") {
    return new AnthropicAdapter(config.anthropicApiKey, config.modelName);
  }
  return new GeminiAdapter(config.geminiApiKey, config.modelName);
}

export function stripCodeFences(raw: string): string {
  const trimmed = raw.trim();
  const fenced = trimmed.match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  if (fenced) {
    return fenced[1].trim();
  }
  return trimmed;
}

function parseAndValidateJson(raw: string): AnalysisResult {
  const cleaned = stripCodeFences(raw);
  const parsed: unknown = JSON.parse(cleaned);
  return AnalysisResultSchema.parse(parsed);
}

export async function analyzeWithLlm(
  condensed: CondensedLogSummary,
  adapter: LlmProviderAdapter,
  timeoutMs: number
): Promise<{ result: AnalysisResult; retries: number }> {
  const basePrompt = buildUserPrompt(condensed);
  let lastErrorMsg = "Invalid JSON response";

  for (let attempt = 0; attempt < 2; attempt += 1) {
    const prompt =
      attempt === 0
        ? basePrompt
        : `${basePrompt}\n\nYour previous output failed JSON schema validation (${lastErrorMsg}). Return strictly valid JSON matching the exact schema with no extra text.`;

    const rawText = await adapter.generate(SYSTEM_INSTRUCTION, prompt, timeoutMs);
    try {
      const validated = parseAndValidateJson(rawText);
      return { result: validated, retries: attempt };
    } catch (err) {
      lastErrorMsg =
        err instanceof Error ? err.message.slice(0, 200) : "Schema mismatch";
    }
  }

  throw new LlmError(
    `Model failed to return valid schema-compliant JSON after retry: ${lastErrorMsg}`,
    502,
    "LLM_INVALID_JSON"
  );
}
