import { getEncoding } from "js-tiktoken";
import type { CondensedLogSummary, TokenStats } from "./schemas.ts";

const encoder = getEncoding("cl100k_base");

export function countTokens(text: string): number {
  if (!text) return 0;
  return encoder.encode(text).length;
}

export function measureCompression(
  rawLogs: string,
  condensed: CondensedLogSummary
): TokenStats {
  const rawTokens = countTokens(rawLogs);
  const condensedJson = JSON.stringify(condensed);
  const condensedTokens = countTokens(condensedJson);
  const reductionPct =
    rawTokens > 0
      ? Number((((rawTokens - condensedTokens) / rawTokens) * 100).toFixed(2))
      : 0;

  return {
    raw_tokens: rawTokens,
    condensed_tokens: condensedTokens,
    reduction_pct: reductionPct,
    tokenizer: "cl100k_base (approx)",
  };
}
