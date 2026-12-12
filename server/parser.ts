import type { ParsedLogEntry, Severity } from "./schemas.ts";

const MONTHS: Record<string, string> = {
  Jan: "01",
  Feb: "02",
  Mar: "03",
  Apr: "04",
  May: "05",
  Jun: "06",
  Jul: "07",
  Aug: "08",
  Sep: "09",
  Oct: "10",
  Nov: "11",
  Dec: "12",
};

const NGINX_ACCESS_RE =
  /^(\S+)\s+\S+\s+\S+\s+\[(\d{2})\/([A-Za-z]{3})\/(\d{4}):(\d{2}:\d{2}:\d{2})\s+([+-]\d{4})\]\s+"([A-Z]+)\s+(\S+)\s+HTTP\/[\d.]+"\s+(\d{3})\s+(\d+)(.*)$/;

const NGINX_ERROR_RE =
  /^(\d{4})\/(\d{2})\/(\d{2})\s+(\d{2}:\d{2}:\d{2})\s+\[(\w+)\]\s+\d+#\d+:\s+(?:\*\d+\s+)?(.*)$/;

const PYTHON_LOG_RE =
  /^(\d{4}-\d{2}-\d{2})[T\s](\d{2}:\d{2}:\d{2})(?:[.,](\d{3,6}))?(?:Z|[+-]\d{2}:?\d{2})?\s+(CRITICAL|FATAL|ERROR|WARN|WARNING|INFO|DEBUG)\s+(?:\[([^\]]+)\]\s+)?(.*)$/i;

const PG_LOG_RE =
  /^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})(?:\.(\d{3,6}))?\s+(?:UTC|GMT|[+-]\d{2}:?\d{2})?\s*\[\d+\]\s+(PANIC|FATAL|ERROR|WARN|WARNING|LOG|INFO|NOTICE|DETAIL|HINT):\s*(.*)$/i;

const GENERIC_TS_RE =
  /^(\d{4}-\d{2}-\d{2})[T\s](\d{2}:\d{2}:\d{2})(?:[.,]\d+)?(?:Z|\s*UTC)?\s+(.*)$/;

const TRACEBACK_START_RE = /^Traceback \(most recent call last\):/;
const TRACEBACK_FRAME_RE = /^\s+(?:File\s+"[^"]+",\s+line\s+\d+|.+)/;
const EXCEPTION_LINE_RE =
  /^[A-Za-z_][A-Za-z0-9_.]*(?:Error|Exception|Warning|Panic|Fault|Canceled|Timeout|Exit|Interrupt)(?::|\s|$)/;

const MAX_LINE_LENGTH = 4000;

function normalizeLevel(raw: string): Severity {
  const upper = raw.toUpperCase();
  if (
    upper === "ERROR" ||
    upper === "ERR" ||
    upper === "CRITICAL" ||
    upper === "CRIT" ||
    upper === "FATAL" ||
    upper === "PANIC" ||
    upper === "EMERG" ||
    upper === "ALERT"
  ) {
    return "ERROR";
  }
  if (upper === "WARN" || upper === "WARNING") {
    return "WARN";
  }
  return "INFO";
}

function toEpochMs(ts: string): number | null {
  const iso = ts.replace(" ", "T") + "Z";
  const parsed = Date.parse(iso);
  return Number.isNaN(parsed) ? null : parsed;
}

function inferLevelFromMessage(msg: string): Severity {
  if (/\b(PANIC|FATAL|ERROR|CRITICAL|OOMKilled|Traceback|Exception|Timeout|50[0-9])\b/i.test(msg)) {
    return "ERROR";
  }
  if (/\b(WARN|WARNING|DEPRECATED|SLOW|4[0-9]{2})\b/i.test(msg)) {
    return "WARN";
  }
  return "INFO";
}

function extractServiceTag(text: string): string | null {
  const svcKv = text.match(/\b(?:service|server)[:=]\s*([a-zA-Z0-9._-]+)/i);
  if (svcKv) {
    return svcKv[1].replace(/,$/, "");
  }
  return null;
}

function parseSingleLine(rawLine: string): ParsedLogEntry {
  const line =
    rawLine.length > MAX_LINE_LENGTH
      ? rawLine.slice(0, MAX_LINE_LENGTH) + "...[truncated]"
      : rawLine;

  const nginxAccess = line.match(NGINX_ACCESS_RE);
  if (nginxAccess) {
    const [, ip, day, mon, year, time, , method, path, statusStr, , rest] =
      nginxAccess;
    const monthNum = MONTHS[mon] ?? "01";
    const timestamp = `${year}-${monthNum}-${day} ${time}`;
    const status = Number.parseInt(statusStr, 10);
    const level: Severity =
      status >= 500 ? "ERROR" : status >= 400 ? "WARN" : "INFO";
    const service = extractServiceTag(rest) ?? "nginx";
    const rtMatch = rest.match(/\brt=([\d.]+)/);
    const rtPart = rtMatch ? ` rt=${rtMatch[1]}s` : "";
    return {
      timestamp,
      epochMs: toEpochMs(timestamp),
      level,
      service,
      message: `nginx ${method} ${path} status=${status} client=${ip}${rtPart}`,
      stackTrace: null,
      format: "nginx_access",
    };
  }

  const nginxErr = line.match(NGINX_ERROR_RE);
  if (nginxErr) {
    const [, year, month, day, time, rawLvl, msg] = nginxErr;
    const timestamp = `${year}-${month}-${day} ${time}`;
    const service = extractServiceTag(msg) ?? "nginx";
    return {
      timestamp,
      epochMs: toEpochMs(timestamp),
      level: normalizeLevel(rawLvl),
      service,
      message: `nginx: ${msg.trim()}`,
      stackTrace: null,
      format: "nginx_error",
    };
  }

  const pyMatch = line.match(PYTHON_LOG_RE);
  if (pyMatch) {
    const [, date, time, , rawLvl, bracketSvc, msg] = pyMatch;
    const timestamp = `${date} ${time}`;
    const service = bracketSvc?.trim() || extractServiceTag(msg) || "app";
    return {
      timestamp,
      epochMs: toEpochMs(timestamp),
      level: normalizeLevel(rawLvl),
      service,
      message: msg.trim(),
      stackTrace: null,
      format: "python",
    };
  }

  const pgMatch = line.match(PG_LOG_RE);
  if (pgMatch) {
    const [, date, time, , rawLvl, msg] = pgMatch;
    const timestamp = `${date} ${time}`;
    return {
      timestamp,
      epochMs: toEpochMs(timestamp),
      level: normalizeLevel(rawLvl),
      service: "database",
      message: `db: ${msg.trim()}`,
      stackTrace: null,
      format: "postgres",
    };
  }

  const genericTs = line.match(GENERIC_TS_RE);
  if (genericTs) {
    const [, date, time, rest] = genericTs;
    const timestamp = `${date} ${time}`;
    return {
      timestamp,
      epochMs: toEpochMs(timestamp),
      level: inferLevelFromMessage(rest),
      service: extractServiceTag(rest) ?? "unknown",
      message: rest.trim(),
      stackTrace: null,
      format: "generic",
    };
  }

  return {
    timestamp: null,
    epochMs: null,
    level: inferLevelFromMessage(line),
    service: extractServiceTag(line) ?? "unknown",
    message: line.trim(),
    stackTrace: null,
    format: "generic",
  };
}

export function parseLogs(rawText: string): {
  entries: ParsedLogEntry[];
  totalLines: number;
} {
  const rawLines = rawText.replace(/\r\n/g, "\n").split("\n");
  const entries: ParsedLogEntry[] = [];
  let totalLines = 0;
  let inTraceback = false;
  let traceBuffer: string[] = [];

  const flushTrace = () => {
    if (traceBuffer.length > 0 && entries.length > 0) {
      const parent = entries[entries.length - 1];
      parent.stackTrace = parent.stackTrace
        ? `${parent.stackTrace}\n${traceBuffer.join("\n")}`
        : traceBuffer.join("\n");
      const lastLine = traceBuffer[traceBuffer.length - 1];
      if (lastLine && !parent.message.includes(lastLine.slice(0, 40))) {
        parent.message = `${parent.message} | ${lastLine}`;
      }
      parent.level = "ERROR";
    }
    traceBuffer = [];
    inTraceback = false;
  };

  for (const rawLine of rawLines) {
    if (!rawLine.trim()) {
      if (inTraceback) {
        flushTrace();
      }
      continue;
    }
    totalLines += 1;

    if (TRACEBACK_START_RE.test(rawLine) && entries.length > 0) {
      inTraceback = true;
      traceBuffer = [rawLine.trimEnd()];
      continue;
    }

    if (inTraceback) {
      if (TRACEBACK_FRAME_RE.test(rawLine)) {
        traceBuffer.push(rawLine.trimEnd());
        continue;
      }
      if (EXCEPTION_LINE_RE.test(rawLine)) {
        traceBuffer.push(rawLine.trimEnd());
        flushTrace();
        continue;
      }
      flushTrace();
    }

    entries.push(parseSingleLine(rawLine));
  }

  if (inTraceback) {
    flushTrace();
  }

  return { entries, totalLines };
}
