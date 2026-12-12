import { parseLogs } from "./parser.ts";
import type {
  CondensedLogSummary,
  CondensedPattern,
  ParsedLogEntry,
  Severity,
  TimeWindow,
  TimelineHint,
} from "./schemas.ts";

const WINDOW_MS: Record<TimeWindow, number | null> = {
  "15m": 15 * 60 * 1000,
  "1h": 60 * 60 * 1000,
  "6h": 6 * 60 * 60 * 1000,
  "24h": 24 * 60 * 60 * 1000,
  all: null,
};

const SEVERITY_WEIGHT: Record<Severity, number> = {
  ERROR: 100,
  WARN: 25,
  INFO: 1,
};

export function normalizeSignature(message: string): string {
  let s = message;

  s = s.replace(
    /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi,
    "<UUID>"
  );
  s = s.replace(/\b\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?Z?\b/g, "<TS>");
  s = s.replace(/\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b/g, "<IP>");
  s = s.replace(/\/[a-f0-9]{16,}\b/gi, "/<HEX>");
  s = s.replace(/(\/[a-zA-Z_-]+)\/\d+(?=\/|\s|$)/g, "$1/<ID>");
  s = s.replace(/\b0x[0-9a-f]+\b/gi, "<HEX>");
  s = s.replace(/\b[0-9a-f]{12,}\b/gi, "<HEX>");
  s = s.replace(
    /\b(?:rt|latency|elapsed|wait|duration|write)[=:]\s*\d+(?:\.\d+)?\s*(?:ms|s|us|ns)?\b/gi,
    (m) => `${m.split(/[=:]/)[0]}=<DUR>`
  );
  s = s.replace(/\b\d+(?:\.\d+)?\s*(?:ms|us|ns|s|sec|kB|MB|MiB|GB)\b/g, "<DUR>");
  s = s.replace(
    /\b(req_id|request_id|user_id|order_id|customer_id|invoice_id|sku|pid|worker|cached_objects|rss_mb|active_queries|waiting|rows|size|token_hash|commit|config_sha|pg_wal\/)[=:\- ]?[A-Za-z0-9._-]+\b/gi,
    (match, key: string) => {
      if (key.toLowerCase() === "pg_wal/") return "pg_wal/<WAL>";
      return `${key}=<VAL>`;
    }
  );
  s = s.replace(/\b(status=)(\d{3})\b/g, "$1__STATUS_$2__");
  s = s.replace(/\b(Errno\s+)(\d+)\b/gi, "$1__ERRNO_$2__");
  s = s.replace(/\b(exit code\s+)(\d+)\b/gi, "$1__EXIT_$2__");
  s = s.replace(/\b(Error\s+)(\d+)\b/g, "$1__ERR_$2__");
  s = s.replace(/\b\d+(?:\.\d+)?\b/g, "<NUM>");
  s = s.replace(/__STATUS_(\d{3})__/g, "$1");
  s = s.replace(/__ERRNO_(\d+)__/g, "$1");
  s = s.replace(/__EXIT_(\d+)__/g, "$1");
  s = s.replace(/__ERR_(\d+)__/g, "$1");
  s = s.replace(/\s+/g, " ").trim();

  return s.length > 260 ? s.slice(0, 260) : s;
}

function dedupeStackTrace(trace: string): string {
  const lines = trace
    .split("\n")
    .map((l) => l.trimEnd())
    .filter(Boolean);
  if (lines.length <= 8) {
    return lines.join("\n");
  }
  return [lines[0], "  ...", ...lines.slice(-6)].join("\n");
}

function filterByService(
  entries: ParsedLogEntry[],
  service: string
): ParsedLogEntry[] {
  const target = service.trim().toLowerCase();
  if (!target || target === "all" || target === "*") {
    return entries;
  }
  const hasExplicitMatch = entries.some(
    (e) => e.service.toLowerCase() === target
  );
  if (!hasExplicitMatch) {
    return [];
  }
  return entries.filter((e) => {
    const svc = e.service.toLowerCase();
    return svc === target || svc === "database" || svc === "unknown";
  });
}

function filterByWindow(
  entries: ParsedLogEntry[],
  window: TimeWindow
): ParsedLogEntry[] {
  const span = WINDOW_MS[window];
  if (span === null) {
    return entries;
  }
  let maxEpoch: number | null = null;
  for (const e of entries) {
    if (e.epochMs !== null && (maxEpoch === null || e.epochMs > maxEpoch)) {
      maxEpoch = e.epochMs;
    }
  }
  if (maxEpoch === null) {
    return entries;
  }
  const cutoff = maxEpoch - span;
  return entries.filter((e) => e.epochMs !== null && e.epochMs >= cutoff);
}

interface PatternAccumulator {
  signature: string;
  level: Severity;
  service: string;
  count: number;
  firstSeen: string | null;
  firstEpoch: number | null;
  lastSeen: string | null;
  lastEpoch: number | null;
  example: string;
  stackTrace: string | null;
  hasDeployHint: boolean;
}

export function condenseLogs(
  rawText: string,
  options: { service?: string; window?: TimeWindow; topN?: number } = {}
): CondensedLogSummary {
  const service = (options.service ?? "payments-api").trim() || "all";
  const window: TimeWindow = options.window ?? "1h";
  const topN = Math.max(1, Math.min(50, options.topN ?? 15));

  const { entries, totalLines } = parseLogs(rawText);
  const byService = filterByService(entries, service);
  const filtered = filterByWindow(byService, window);

  const groups = new Map<string, PatternAccumulator>();
  let minTs: string | null = null;
  let minEpoch: number | null = null;
  let maxTs: string | null = null;
  let maxEpoch: number | null = null;

  for (const entry of filtered) {
    if (entry.timestamp && entry.epochMs !== null) {
      if (minEpoch === null || entry.epochMs < minEpoch) {
        minEpoch = entry.epochMs;
        minTs = entry.timestamp;
      }
      if (maxEpoch === null || entry.epochMs > maxEpoch) {
        maxEpoch = entry.epochMs;
        maxTs = entry.timestamp;
      }
    }

    const sig = normalizeSignature(entry.message);
    const key = `${entry.level}::${entry.service}::${sig}`;
    const existing = groups.get(key);
    const isDeploy = /\b(deploy|release|rollout|config_sha|startup)\b/i.test(
      entry.message
    );

    if (!existing) {
      groups.set(key, {
        signature: sig,
        level: entry.level,
        service: entry.service,
        count: 1,
        firstSeen: entry.timestamp,
        firstEpoch: entry.epochMs,
        lastSeen: entry.timestamp,
        lastEpoch: entry.epochMs,
        example:
          entry.message.length > 320
            ? entry.message.slice(0, 320) + "..."
            : entry.message,
        stackTrace: entry.stackTrace ? dedupeStackTrace(entry.stackTrace) : null,
        hasDeployHint: isDeploy,
      });
    } else {
      existing.count += 1;
      if (entry.timestamp && entry.epochMs !== null) {
        if (existing.firstEpoch === null || entry.epochMs < existing.firstEpoch) {
          existing.firstEpoch = entry.epochMs;
          existing.firstSeen = entry.timestamp;
        }
        if (existing.lastEpoch === null || entry.epochMs > existing.lastEpoch) {
          existing.lastEpoch = entry.epochMs;
          existing.lastSeen = entry.timestamp;
        }
      }
      if (!existing.stackTrace && entry.stackTrace) {
        existing.stackTrace = dedupeStackTrace(entry.stackTrace);
      }
      if (isDeploy) {
        existing.hasDeployHint = true;
      }
    }
  }

  const score = (p: PatternAccumulator): number => {
    const base = SEVERITY_WEIGHT[p.level] * (1 + Math.log1p(p.count));
    const traceBonus = p.stackTrace ? 35 : 0;
    const deployBonus = p.hasDeployHint ? 40 : 0;
    const dbBonus = p.service === "database" && p.level !== "INFO" ? 30 : 0;
    return base + traceBonus + deployBonus + dbBonus;
  };

  const ranked = Array.from(groups.values())
    .sort((a, b) => score(b) - score(a))
    .slice(0, topN);

  const patterns: CondensedPattern[] = ranked.map((p) => {
    const out: CondensedPattern = {
      signature: p.signature,
      level: p.level,
      service: p.service,
      count: p.count,
      first_seen: p.firstSeen,
      last_seen: p.lastSeen,
      example: p.example,
    };
    if (p.stackTrace) {
      out.stack_trace = p.stackTrace;
    }
    return out;
  });

  const timelineHints: TimelineHint[] = ranked
    .filter((p) => p.firstSeen !== null && (p.level !== "INFO" || p.hasDeployHint))
    .sort((a, b) => (a.firstEpoch ?? 0) - (b.firstEpoch ?? 0))
    .map((p) => ({
      time: p.firstSeen as string,
      level: p.level,
      service: p.service,
      count: p.count,
      signature: p.signature,
    }));

  return {
    window,
    service,
    total_lines: totalLines,
    matched_lines: filtered.length,
    unique_patterns: groups.size,
    time_range: {
      start: minTs,
      end: maxTs,
    },
    patterns,
    timeline_hints: timelineHints,
  };
}
