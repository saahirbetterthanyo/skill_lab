from datetime import datetime, timezone
import re
from typing import Any
from backend.schemas import AnalysisResult, ValidationReport

TS_RE = re.compile(
    r"^(\d{4}-\d{2}-\d{2})[T\s](\d{2}:\d{2}:\d{2})(?:[.,]\d+)?(?:Z|\s*UTC)?$",
    re.IGNORECASE,
)
TOKEN_SPLIT_RE = re.compile(r"[^a-z0-9_./:-]+")


def _parse_ts(ts: str) -> int | None:
    match = TS_RE.match(ts.strip())
    if not match:
        return None
    try:
        dt = datetime.strptime(
            f"{match.group(1)} {match.group(2)}", "%Y-%m-%d %H:%M:%S"
        ).replace(tzinfo=timezone.utc)
        return int(dt.timestamp() * 1000)
    except ValueError:
        return None


def _tokenize(text: str) -> list[str]:
    return [tok for tok in TOKEN_SPLIT_RE.split(text.lower()) if len(tok) >= 3]


def _is_grounded(evidence: str, chunks: list[str], token_sets: list[set[str]]) -> bool:
    ev = evidence.strip().lower()
    if not ev:
        return False
    if any(ev in chunk for chunk in chunks):
        return True
    ev_tokens = _tokenize(ev)
    if not ev_tokens:
        return False
    for tset in token_sets:
        overlap = sum(1 for tok in ev_tokens if tok in tset)
        if len(ev_tokens) == 1 and overlap == 1:
            return True
        if overlap >= 2 and (overlap / len(ev_tokens)) >= 0.4:
            return True
    return False


def validate_analysis(
    result: AnalysisResult | dict[str, Any],
    condensed: dict[str, Any],
) -> ValidationReport:
    if isinstance(result, dict):
        result = AnalysisResult.model_validate(result)

    errors: list[str] = []
    warnings: list[str] = []

    known_ts: set[str] = set()
    epochs: list[int] = []

    for pat in condensed.get("patterns", []):
        for key in ("first_seen", "last_seen"):
            ts = pat.get(key)
            if ts:
                known_ts.add(ts)
                ep = _parse_ts(ts)
                if ep is not None:
                    epochs.append(ep)

    for hint in condensed.get("timeline_hints", []):
        ts = hint.get("time")
        if ts:
            known_ts.add(ts)
            ep = _parse_ts(ts)
            if ep is not None:
                epochs.append(ep)

    time_range = condensed.get("time_range", {})
    for key in ("start", "end"):
        ts = time_range.get(key)
        if ts:
            ep = _parse_ts(ts)
            if ep is not None:
                epochs.append(ep)

    min_ep = min(epochs) if epochs else None
    max_ep = max(epochs) if epochs else None

    prev_ep: int | None = None
    for idx, item in enumerate(result.timeline, start=1):
        ep = _parse_ts(item.time)
        if min_ep is not None and max_ep is not None:
            if ep is None:
                if item.time not in known_ts:
                    errors.append(
                        f'Timeline entry #{idx} has unparseable or fabricated timestamp "{item.time}".'
                    )
            elif ep < min_ep or ep > max_ep:
                errors.append(
                    f'Timeline entry #{idx} timestamp "{item.time}" falls outside log time range.'
                )
        if ep is not None and prev_ep is not None and ep < prev_ep:
            errors.append(
                f'Timeline is not chronologically ordered at entry #{idx} ("{item.time}").'
            )
        if ep is not None:
            prev_ep = ep

    chunks: list[str] = []
    token_sets: list[set[str]] = []
    for pat in condensed.get("patterns", []):
        combined = " ".join(
            [
                str(pat.get("signature", "")),
                str(pat.get("example", "")),
                str(pat.get("stack_trace", "")),
                str(pat.get("service", "")),
                str(pat.get("level", "")),
            ]
        ).lower()
        chunks.append(combined)
        token_sets.append(set(_tokenize(combined)))

    for rc in result.root_causes:
        if rc.confidence == "High" and not rc.evidence:
            warnings.append(
                f"Root cause #{rc.rank} has High confidence without any cited evidence."
            )
        for ev in rc.evidence:
            if not _is_grounded(ev, chunks, token_sets):
                warnings.append(
                    f'Ungrounded evidence in root cause #{rc.rank}: "{ev[:120]}"'
                )

    status = "GROUNDED" if (not errors and not warnings) else "REVIEW_REQUIRED"
    return ValidationReport(
        is_valid=len(errors) == 0,
        status=status,
        errors=errors,
        warnings=warnings,
    )
