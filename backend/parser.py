from dataclasses import dataclass
from datetime import datetime, timezone
import re

MONTHS: dict[str, str] = {
    "Jan": "01",
    "Feb": "02",
    "Mar": "03",
    "Apr": "04",
    "May": "05",
    "Jun": "06",
    "Jul": "07",
    "Aug": "08",
    "Sep": "09",
    "Oct": "10",
    "Nov": "11",
    "Dec": "12",
}

NGINX_ACCESS_RE = re.compile(
    r'^(\S+)\s+\S+\s+\S+\s+\[(\d{2})/([A-Za-z]{3})/(\d{4}):(\d{2}:\d{2}:\d{2})\s+([+-]\d{4})\]\s+"([A-Z]+)\s+(\S+)\s+HTTP/[\d.]+"\s+(\d{3})\s+(\d+)(.*)$'
)
NGINX_ERROR_RE = re.compile(
    r"^(\d{4})/(\d{2})/(\d{2})\s+(\d{2}:\d{2}:\d{2})\s+\[(\w+)\]\s+\d+#\d+:\s+(?:\*\d+\s+)?(.*)$"
)
PYTHON_LOG_RE = re.compile(
    r"^(\d{4}-\d{2}-\d{2})[T\s](\d{2}:\d{2}:\d{2})(?:[.,](\d{3,6}))?(?:Z|[+-]\d{2}:?\d{2})?\s+(CRITICAL|FATAL|ERROR|WARN|WARNING|INFO|DEBUG)\s+(?:\[([^\]]+)\]\s+)?(.*)$",
    re.IGNORECASE,
)
PG_LOG_RE = re.compile(
    r"^(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2}:\d{2})(?:\.(\d{3,6}))?\s+(?:UTC|GMT|[+-]\d{2}:?\d{2})?\s*\[\d+\]\s+(PANIC|FATAL|ERROR|WARN|WARNING|LOG|INFO|NOTICE|DETAIL|HINT):\s*(.*)$",
    re.IGNORECASE,
)
GENERIC_TS_RE = re.compile(
    r"^(\d{4}-\d{2}-\d{2})[T\s](\d{2}:\d{2}:\d{2})(?:[.,]\d+)?(?:Z|\s*UTC)?\s+(.*)$"
)
TRACEBACK_START_RE = re.compile(r"^Traceback \(most recent call last\):")
TRACEBACK_FRAME_RE = re.compile(r"^\s+.+")
EXCEPTION_LINE_RE = re.compile(
    r"^[A-Za-z_][A-Za-z0-9_.]*(?:Error|Exception|Warning|Panic|Fault|Canceled|Timeout|Exit|Interrupt)(?::|\s|$)"
)
SERVICE_TAG_RE = re.compile(r"\b(?:service|server)[:=]\s*([a-zA-Z0-9._-]+)", re.IGNORECASE)
RT_RE = re.compile(r"\brt=([\d.]+)")
ERR_HINT_RE = re.compile(
    r"\b(PANIC|FATAL|ERROR|CRITICAL|OOMKilled|Traceback|Exception|Timeout|50[0-9])\b",
    re.IGNORECASE,
)
WARN_HINT_RE = re.compile(r"\b(WARN|WARNING|DEPRECATED|SLOW|4[0-9]{2})\b", re.IGNORECASE)

MAX_LINE_LENGTH = 4000


@dataclass
class ParsedLogEntry:
    timestamp: str | None
    epoch_ms: int | None
    level: str
    service: str
    message: str
    stack_trace: str | None
    log_format: str


def normalize_level(raw: str) -> str:
    upper = raw.upper()
    if upper in {"ERROR", "ERR", "CRITICAL", "CRIT", "FATAL", "PANIC", "EMERG", "ALERT"}:
        return "ERROR"
    if upper in {"WARN", "WARNING"}:
        return "WARN"
    return "INFO"


def to_epoch_ms(ts: str) -> int | None:
    try:
        dt = datetime.strptime(ts, "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc)
        return int(dt.timestamp() * 1000)
    except ValueError:
        return None


def infer_level(msg: str) -> str:
    if ERR_HINT_RE.search(msg):
        return "ERROR"
    if WARN_HINT_RE.search(msg):
        return "WARN"
    return "INFO"


def extract_service(text: str) -> str | None:
    match = SERVICE_TAG_RE.search(text)
    if match:
        return match.group(1).rstrip(",")
    return None


def parse_single_line(raw_line: str) -> ParsedLogEntry:
    line = (
        raw_line[:MAX_LINE_LENGTH] + "...[truncated]"
        if len(raw_line) > MAX_LINE_LENGTH
        else raw_line
    )

    m = NGINX_ACCESS_RE.match(line)
    if m:
        ip, day, mon, year, clock, _, method, path, status_str, _, rest = m.groups()
        ts = f"{year}-{MONTHS.get(mon, '01')}-{day} {clock}"
        status = int(status_str)
        level = "ERROR" if status >= 500 else "WARN" if status >= 400 else "INFO"
        service = extract_service(rest) or "nginx"
        rt_m = RT_RE.search(rest)
        rt_part = f" rt={rt_m.group(1)}s" if rt_m else ""
        return ParsedLogEntry(
            timestamp=ts,
            epoch_ms=to_epoch_ms(ts),
            level=level,
            service=service,
            message=f"nginx {method} {path} status={status} client={ip}{rt_part}",
            stack_trace=None,
            log_format="nginx_access",
        )

    m = NGINX_ERROR_RE.match(line)
    if m:
        year, month, day, clock, raw_lvl, msg = m.groups()
        ts = f"{year}-{month}-{day} {clock}"
        service = extract_service(msg) or "nginx"
        return ParsedLogEntry(
            timestamp=ts,
            epoch_ms=to_epoch_ms(ts),
            level=normalize_level(raw_lvl),
            service=service,
            message=f"nginx: {msg.strip()}",
            stack_trace=None,
            log_format="nginx_error",
        )

    m = PYTHON_LOG_RE.match(line)
    if m:
        date_part, clock, _, raw_lvl, bracket_svc, msg = m.groups()
        ts = f"{date_part} {clock}"
        service = (bracket_svc or "").strip() or extract_service(msg) or "app"
        return ParsedLogEntry(
            timestamp=ts,
            epoch_ms=to_epoch_ms(ts),
            level=normalize_level(raw_lvl),
            service=service,
            message=msg.strip(),
            stack_trace=None,
            log_format="python",
        )

    m = PG_LOG_RE.match(line)
    if m:
        date_part, clock, _, raw_lvl, msg = m.groups()
        ts = f"{date_part} {clock}"
        return ParsedLogEntry(
            timestamp=ts,
            epoch_ms=to_epoch_ms(ts),
            level=normalize_level(raw_lvl),
            service="database",
            message=f"db: {msg.strip()}",
            stack_trace=None,
            log_format="postgres",
        )

    m = GENERIC_TS_RE.match(line)
    if m:
        date_part, clock, rest = m.groups()
        ts = f"{date_part} {clock}"
        return ParsedLogEntry(
            timestamp=ts,
            epoch_ms=to_epoch_ms(ts),
            level=infer_level(rest),
            service=extract_service(rest) or "unknown",
            message=rest.strip(),
            stack_trace=None,
            log_format="generic",
        )

    return ParsedLogEntry(
        timestamp=None,
        epoch_ms=None,
        level=infer_level(line),
        service=extract_service(line) or "unknown",
        message=line.strip(),
        stack_trace=None,
        log_format="generic",
    )


def parse_logs(raw_text: str) -> tuple[list[ParsedLogEntry], int]:
    entries: list[ParsedLogEntry] = []
    total_lines = 0
    in_traceback = False
    trace_buffer: list[str] = []

    def flush_trace() -> None:
        nonlocal in_traceback, trace_buffer
        if trace_buffer and entries:
            parent = entries[-1]
            joined = "\n".join(trace_buffer)
            parent.stack_trace = (
                f"{parent.stack_trace}\n{joined}" if parent.stack_trace else joined
            )
            last_line = trace_buffer[-1]
            if last_line and last_line[:40] not in parent.message:
                parent.message = f"{parent.message} | {last_line}"
            parent.level = "ERROR"
        trace_buffer = []
        in_traceback = False

    for raw_line in raw_text.replace("\r\n", "\n").split("\n"):
        if not raw_line.strip():
            if in_traceback:
                flush_trace()
            continue
        total_lines += 1

        if TRACEBACK_START_RE.match(raw_line) and entries:
            in_traceback = True
            trace_buffer = [raw_line.rstrip()]
            continue

        if in_traceback:
            if TRACEBACK_FRAME_RE.match(raw_line):
                trace_buffer.append(raw_line.rstrip())
                continue
            if EXCEPTION_LINE_RE.match(raw_line):
                trace_buffer.append(raw_line.rstrip())
                flush_trace()
                continue
            flush_trace()

        entries.append(parse_single_line(raw_line))

    if in_traceback:
        flush_trace()

    return entries, total_lines
