import json
from typing import Any
import tiktoken

_ENCODING = tiktoken.get_encoding("cl100k_base")


def count_tokens(text: str) -> int:
    if not text:
        return 0
    return len(_ENCODING.encode(text))


def measure_compression(raw_logs: str, condensed: dict[str, Any]) -> dict[str, Any]:
    raw_tokens = count_tokens(raw_logs)
    condensed_tokens = count_tokens(json.dumps(condensed, separators=(",", ":")))
    reduction_pct = (
        round(((raw_tokens - condensed_tokens) / raw_tokens) * 100.0, 2)
        if raw_tokens > 0
        else 0.0
    )
    return {
        "raw_tokens": raw_tokens,
        "condensed_tokens": condensed_tokens,
        "reduction_pct": reduction_pct,
        "tokenizer": "cl100k_base (approx)",
    }
