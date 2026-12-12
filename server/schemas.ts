import { z } from "zod";

export const VALID_WINDOWS = ["15m", "1h", "6h", "24h", "all"] as const;
export type TimeWindow = (typeof VALID_WINDOWS)[number];

export const SeveritySchema = z.enum(["ERROR", "WARN", "INFO"]);
export type Severity = z.infer<typeof SeveritySchema>;

export const ConfidenceSchema = z.enum(["High", "Medium", "Low"]);
export type Confidence = z.infer<typeof ConfidenceSchema>;

export const TimelineEntrySchema = z.object({
  time: z.string().min(1),
  severity: SeveritySchema,
  event: z.string().min(1),
});

export const RootCauseSchema = z.object({
  rank: z.number().int().min(1),
  hypothesis: z.string().min(1),
  confidence: ConfidenceSchema,
  evidence: z.array(z.string()),
});

export const AnalysisResultSchema = z
  .object({
    timeline: z.array(TimelineEntrySchema),
    root_causes: z.array(RootCauseSchema).min(1),
    next_steps: z.array(z.string().min(1)).min(1),
  })
  .superRefine((data, ctx) => {
    const ranks = data.root_causes.map((r) => r.rank);
    const unique = new Set(ranks);
    if (unique.size !== ranks.length) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        message: "root_causes ranks must be unique",
        path: ["root_causes"],
      });
    }
    const sorted = [...ranks].sort((a, b) => a - b);
    for (let i = 0; i < sorted.length; i += 1) {
      if (sorted[i] !== i + 1) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          message: "root_causes ranks must be contiguous starting at 1",
          path: ["root_causes"],
        });
        break;
      }
    }
  });

export type AnalysisResult = z.infer<typeof AnalysisResultSchema>;

export const AnalyzeRequestSchema = z.object({
  logs: z.string().refine((s) => s.trim().length > 0, {
    message: "Logs input cannot be empty or whitespace-only",
  }),
  service: z.string().trim().max(120).default("payments-api"),
  window: z.enum(VALID_WINDOWS).default("1h"),
  top_n: z.coerce.number().int().min(1).max(50).default(15),
  source_type: z.enum(["pasted", "upload", "sample"]).default("pasted"),
  sample_id: z.string().max(100).optional(),
});

export type AnalyzeRequest = z.infer<typeof AnalyzeRequestSchema>;

export interface ParsedLogEntry {
  timestamp: string | null;
  epochMs: number | null;
  level: Severity;
  service: string;
  message: string;
  stackTrace: string | null;
  format: "nginx_access" | "nginx_error" | "python" | "postgres" | "generic";
}

export interface CondensedPattern {
  signature: string;
  level: Severity;
  service: string;
  count: number;
  first_seen: string | null;
  last_seen: string | null;
  example: string;
  stack_trace?: string;
}

export interface TimelineHint {
  time: string;
  level: Severity;
  service: string;
  count: number;
  signature: string;
}

export interface CondensedLogSummary {
  window: TimeWindow;
  service: string;
  total_lines: number;
  matched_lines: number;
  unique_patterns: number;
  time_range: {
    start: string | null;
    end: string | null;
  };
  patterns: CondensedPattern[];
  timeline_hints: TimelineHint[];
}

export interface ValidationReport {
  is_valid: boolean;
  status: "GROUNDED" | "REVIEW_REQUIRED";
  errors: string[];
  warnings: string[];
}

export interface TokenStats {
  raw_tokens: number;
  condensed_tokens: number;
  reduction_pct: number;
  tokenizer: string;
}
