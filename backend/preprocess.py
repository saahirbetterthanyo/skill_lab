from dataclasses import dataclass
import math
import re
from typing import Any
from backend.parser import ParsedLogEntry, parse_logs

WINDOW_MS: dict[str, int | None] = {
    "15m": 15 * 60 * 1000,
    "1h": 60 * 60 * 1000,
    "6h": 6 * 60 * 60 * 1000,
    "24h": 24 * 60 * 60 * 1000,
    "all": None,
}

SEVERITY_WEIGHT: dict[str, int] = {"ERROR": 100, "WARN": 25, "INFO": 1}

UUID_RE = re.compile(
    r"\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b", re.IGNORECASE
)
TS_RE = re.compile(r"\b\d{4}-\d{2}-\d{2}[T\s]\d{2}:\d{2}:\d{2}(?:[.,]\d+)?Z?\b")
IP_RE = re.compile(r"\b(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?\b")
HEX_PATH_RE = re.compile(r"/[a-f0-9]{16,}\b", re.IGNORECASE)
ID_PATH_RE = re.compile(r"(/[a-zA-Z_-]+)/\d+(?=/|\s|$)")
HEX_PREFIX_RE = re.compile(r"\b0x[0-9a-f]+\b", re.IGNORECASE)
HEX_LONG_RE = re.compile(r"\b[0-9a-f]{12,}\b", re.IGNORECASE)
DUR_KV_RE = re.compile(
    r"\b(rt|latency|elapsed|wait|duration|write)[=:]\s*\d+(?:\.\d+)?\s*(?:ms|s|us|ns)?\b",
    re.IGNORECASE,
)
DUR_UNIT_RE = re.compile(r"\b\d+(?:\.\d+)?\s*(?:ms|us|ns|s|sec|kB|MB|MiB|GB)\b")
KV_RE = re.compile(
    r"\b(req_id|request_id|user_id|order_id|customer_id|invoice_id|sku|pid|worker|cached_objects|rss_mb|active_queries|waiting|rows|size|token_hash|commit|config_sha|pg_wal/)[=:\- ]?[A-Za-z0-9._-]+\b",
    re.IGNORECASE,
)
STATUS_RE = re.compile(r"\b(status=)(\d{3})\b")
ERRNO_RE = re.compile(r"\b(Errno\s+)(\d+)\b", re.IGNORECASE)
EXIT_RE = re.compile(r"\b(exit code\s+)(\d+)\b", re.IGNORECASE)
ERRCODE_RE = re.compile(r"\b(Error\s+)(\d+)\b")
NUM_RE = re.compile(r"\b\d+(?:\.\d+)?\b")
DEPLOY_RE = re.compile(r"\b(deploy|release|rollout|config_sha|startup)\b", re.IGNORECASE)


def normalize_signature(message: str) -> str:
    s = UUID_RE.sub("<UUID>", message)
    s = TS_RE.sub("<TS>", s)
    s = IP_RE.sub("<IP>", s)
    s = HEX_PATH_RE.sub("/<HEX>", s)
    s = ID_PATH_RE.sub(r"\1/<ID>", s)
    s = HEX_PREFIX_RE.sub("<HEX>", s)
    s = HEX_LONG_RE.sub("<HEX>", s)
    s = DUR_KV_RE.sub(lambda m: f"{m.group(1)}=<DUR>", s)
    s = DUR_UNIT_RE.sub("<DUR>", s)
    s = KV_RE.sub(
        lambda m: "pg_wal/<WAL>"
        if m.group(1).lower() == "pg_wal/"
        else f"{m.group(1)}=<VAL>",
        s,
    )
    s = STATUS_RE.sub(r"\1__STATUS_\2__", s)
    s = ERRNO_RE.sub(r"\1__ERRNO_\2__", s)
    s = EXIT_RE.sub(r"\1__EXIT_\2__", s)
    s = ERRCODE_RE.sub(r"\1__ERR_\2__", s)
    s = NUM_RE.sub("<NUM>", s)
    s = re.sub(r"__STATUS_(\d{3})__", r"\1", s)
    s = re.sub(r"__ERRNO_(\d+)__", r"\1", s)
    s = re.sub(r"__EXIT_(\d+)__", r"\1", s)
    s = re.sub(r"__ERR_(\d+)__", r"\1", s)
    s = re.sub(r"\s+", " ", s).strip()
    return s[:260]


def dedupe_stack_trace(trace: str) -> str:
    lines = [line.rstrip() for line in trace.split("\n") if line.strip()]
    if len(lines) <= 8:
        return "\n".join(lines)
    return "\n".join([lines[0], "  ...", *lines[-6:]])


def filter_by_service(entries: list[ParsedLogEntry], service: str) -> list[ParsedLogEntry]:
    target = service.strip().lower()
    if not target or target in {"all", "*"}:
        return entries
    if not any(e.service.lower() == target for e in entries):
        return []
    return [
        e
        for e in entries
        if e.service.lower() in {target, "database", "unknown"}
    ]


def filter_by_window(entries: list[ParsedLogEntry], window: str) -> list[ParsedLogEntry]:
    span = WINDOW_MS.get(window)
    if span is None:
        return entries
    epochs = [e.epoch_ms for e in entries if e.epoch_ms is not None]
    if not epochs:
        return entries
    cutoff = max(epochs) - span
    return [e for e in entries if e.epoch_ms is not None and e.epoch_ms >= cutoff]


@dataclass
class _PatternGroup:
    signature: str
    level: str
    service: str
    count: int
    first_seen: str | None
    first_epoch: int | None
    last_seen: str | None
    last_epoch: int | None
    example: str
    stack_trace: str | None
    has_deploy_hint: bool


def condense_logs(
    raw_text: str,
    service: str = "payments-api",
    window: str = "1h",
    top_n: int = 15,
) -> dict[str, Any]:
    svc = service.strip() or "all"
    limit = max(1, min(50, top_n))
    entries, total_lines = parse_logs(raw_text)
    scoped = filter_by_window(filter_by_service(entries, svc), window)

    groups: dict[str, _PatternGroup] = {}
    min_ts: str | None = None
    min_epoch: int | None = None
    max_ts: str | None = None
    max_epoch: int | None = None

    for entry in scoped:
        if entry.timestamp and entry.epoch_ms is not None:
            if min_epoch is None or entry.epoch_ms < min_epoch:
                min_epoch = entry.epoch_ms
                min_ts = entry.timestamp
            if max_epoch is None or entry.epoch_ms > max_epoch:
                max_epoch = entry.epoch_ms
                max_ts = entry.timestamp

        sig = normalize_signature(entry.message)
        key = f"{entry.level}::{entry.service}::{sig}"
        is_deploy = bool(DEPLOY_RE.search(entry.message))
        group = groups.get(key)
        if group is None:
            groups[key] = _PatternGroup(
                signature=sig,
                level=entry.level,
                service=entry.service,
                count=1,
                first_seen=entry.timestamp,
                first_epoch=entry.epoch_ms,
                last_seen=entry.timestamp,
                last_epoch=entry.epoch_ms,
                example=entry.message[:320] + ("..." if len(entry.message) > 320 else ""),
                stack_trace=dedupe_stack_trace(entry.stack_trace) if entry.stack_trace else None,
                has_deploy_hint=is_deploy,
            )
        else:
            group.count += 1
            if entry.timestamp and entry.epoch_ms is not None:
                if group.first_epoch is None or entry.epoch_ms < group.first_epoch:
                    group.first_epoch = entry.epoch_ms
                    group.first_seen = entry.timestamp
                if group.last_epoch is None or entry.epoch_ms > group.last_epoch:
                    group.last_epoch = entry.epoch_ms
                    group.last_seen = entry.timestamp
            if group.stack_trace is None and entry.stack_trace:
                group.stack_trace = dedupe_stack_trace(entry.stack_trace)
            if is_deploy:
                group.has_deploy_hint = True

    def score(g: _PatternGroup) -> float:
        base = SEVERITY_WEIGHT.get(g.level, 1) * (1.0 + math.log1p(g.count))
        trace_bonus = 35.0 if g.stack_trace else 0.0
        deploy_bonus = 40.0 if g.has_deploy_hint else 0.0
        db_bonus = 30.0 if g.service == "database" and g.level != "INFO" else 0.0
        return base + trace_bonus + deploy_bonus + db_bonus

    ranked = sorted(groups.values(), key=score, reverse=True)[:limit]

    patterns: list[dict[str, Any]] = []
    for g in ranked:
        item: dict[str, Any] = {
            "signature": g.signature,
            "level": g.level,
            "service": g.service,
            "count": g.count,
            "first_seen": g.first_seen,
            "last_seen": g.last_seen,
            "example": g.example,
        }
        if g.stack_trace:
            item["stack_trace"] = g.stack_trace
        patterns.append(item)

    timeline_hints = [
        {
            "time": g.first_seen,
            "level": g.level,
            "service": g.service,
            "count": g.count,
            "signature": g.signature,
        }
        for g in sorted(
            [p for p in ranked if p.first_seen and (p.level != "INFO" or p.has_deploy_hint)],
            key=lambda p: p.first_epoch or 0,
        )
    ]

    return {
        "window": window,
        "service": svc,
        "total_lines": total_lines,
        "matched_lines": len(scoped),
        "unique_patterns": len(groups),
        "time_range": {"start": min_ts, "end": max_ts},
        "patterns": patterns,
        "timeline_hints": timeline_hints,
    }
