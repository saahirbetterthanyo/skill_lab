import json
from pathlib import Path
from typing import Any
import pytest
from fastapi.testclient import TestClient
from backend.llm import LlmAdapter, LlmError, analyze_with_llm
from backend.main import app
from backend.parser import parse_logs
from backend.preprocess import condense_logs, dedupe_stack_trace, normalize_signature
from backend.schemas import AnalysisResult
from backend.validation import validate_analysis

SAMPLES_DIR = Path(__file__).resolve().parent.parent / "samples"
client = TestClient(app)


class StubAdapter(LlmAdapter):
    provider_name = "stub"
    model_name = "stub-model"

    def __init__(self, responses: list[str | Exception]) -> None:
        self._responses = list(responses)
        self.calls = 0

    def generate(self, system_prompt: str, user_prompt: str, timeout_s: float) -> str:
        item = self._responses[min(self.calls, len(self._responses) - 1)]
        self.calls += 1
        if isinstance(item, Exception):
            raise item
        return item


def test_parse_all_log_formats() -> None:
    raw = "\n".join([
        '10.20.1.5 - - [02/Dec/2026:10:00:01 +0000] "POST /api/v1/payments/123 HTTP/1.1" 504 167 "-" "client/1" rt=30.01 service=payments-api',
        '2026/12/02 10:00:02 [error] 412#412: *991 upstream timed out, server: payments-api',
        '2026-12-02 10:00:03,100 ERROR [payments-api] app.db: Failed query',
        'Traceback (most recent call last):',
        '  File "/app/db.py", line 10, in run',
        '    pool.getconn()',
        'psycopg2.pool.PoolError: connection pool exhausted',
        '2026-12-02 10:00:04.100 UTC [4412] FATAL: remaining connection slots are reserved',
        'unstructured line without timestamp',
    ])
    entries, total = parse_logs(raw)
    assert total == 9
    assert len(entries) == 5
    assert entries[0].log_format == "nginx_access" and entries[0].level == "ERROR"
    assert entries[1].log_format == "nginx_error" and entries[1].level == "ERROR"
    assert entries[2].log_format == "python" and entries[2].stack_trace is not None
    assert entries[3].log_format == "postgres" and entries[3].level == "ERROR"
    assert entries[4].log_format == "generic" and entries[4].timestamp is None


def test_signature_normalization() -> None:
    a = "Failed req_id=550e8400-e29b-41d4-a716-446655440000 from 10.12.4.9 on /api/v1/orders/98412 wait=2310ms"
    b = "Failed req_id=111e8400-e29b-41d4-a716-446655440999 from 10.99.8.1 on /api/v1/orders/11223 wait=2490ms"
    assert normalize_signature(a) == normalize_signature(b)


def test_grouping_and_first_last_occurrence() -> None:
    raw = "\n".join([
        "2026-12-02 10:00:01,000 ERROR [payments-api] db: PoolError order_id=101",
        "2026-12-02 10:05:10,000 ERROR [payments-api] db: PoolError order_id=202",
        "2026-12-02 10:12:45,000 ERROR [payments-api] db: PoolError order_id=303",
    ])
    summary = condense_logs(raw, service="payments-api", window="1h", top_n=10)
    assert len(summary["patterns"]) == 1
    p = summary["patterns"][0]
    assert p["count"] == 3
    assert p["first_seen"] == "2026-12-02 10:00:01"
    assert p["last_seen"] == "2026-12-02 10:12:45"


def test_stack_trace_dedupe() -> None:
    long_trace = "\n".join(
        ["Traceback (most recent call last):"]
        + [f'  File "/app/f{i}.py", line {i}, in fn{i}\n    call()' for i in range(10)]
        + ["RuntimeError: boom"]
    )
    deduped = dedupe_stack_trace(long_trace)
    assert "Traceback (most recent call last):" in deduped
    assert "RuntimeError: boom" in deduped
    assert len(deduped.splitlines()) <= 8


def test_empty_and_whitespace_rejected() -> None:
    res_empty = client.post("/api/preprocess", json={"logs": "", "service": "payments-api"})
    res_ws = client.post("/api/preprocess", json={"logs": "   \n\t  ", "service": "payments-api"})
    assert res_empty.status_code == 422
    assert res_ws.status_code == 422


def test_edge_lines_and_mixed_timestamps() -> None:
    long_line = "2026-12-02 10:00:00 ERROR [svc] " + ("A" * 6000)
    mixed = "\n".join([
        long_line,
        "bare line with no timestamp",
        "2026-12-02T10:01:00Z WARN [svc] ISO timestamp format",
        "!!! malformed ### line",
    ])
    summary = condense_logs(mixed, service="all", window="all", top_n=15)
    assert summary["total_lines"] == 4
    assert summary["matched_lines"] == 4


def test_service_filter_matching_nothing_and_narrow_window() -> None:
    raw = "\n".join([
        "2026-12-02 08:00:00,000 ERROR [payments-api] early error",
        "2026-12-02 10:00:00,000 INFO [payments-api] later healthy log",
    ])
    missing_svc = condense_logs(raw, service="nonexistent-svc", window="all")
    assert missing_svc["matched_lines"] == 0
    narrow = condense_logs(raw, service="payments-api", window="15m")
    assert narrow["matched_lines"] == 1


def test_oversize_input_and_wrong_file_type() -> None:
    from backend.main import settings

    oversized = "a" * (settings.max_input_bytes + 1024)
    res_big = client.post("/api/preprocess", json={"logs": oversized, "service": "all"})
    assert res_big.status_code == 413

    res_wrong = client.post(
        "/api/analyze/upload",
        files={"file": ("malware.exe", b"binary", "application/octet-stream")},
    )
    assert res_wrong.status_code == 415


def test_llm_retry_once_and_timeout() -> None:
    condensed = condense_logs(
        "2026-12-02 10:00:00,000 ERROR [payments-api] PoolError: connection pool exhausted",
        service="payments-api",
        window="all",
    )
    valid_json = json.dumps({
        "timeline": [{"time": "2026-12-02 10:00:00", "severity": "ERROR", "event": "Pool exhausted"}],
        "root_causes": [{"rank": 1, "hypothesis": "DB pool exhausted", "confidence": "High", "evidence": ["PoolError: connection pool exhausted"]}],
        "next_steps": ["Inspect active DB connections"],
    })
    retry_adapter = StubAdapter(["not json at all", f"```json\n{valid_json}\n```"])
    result, retries = analyze_with_llm(condensed, retry_adapter)
    assert retries == 1
    assert retry_adapter.calls == 2
    assert result.root_causes[0].confidence == "High"

    fail_adapter = StubAdapter(["bad1", "bad2"])
    with pytest.raises(LlmError) as exc_info:
        analyze_with_llm(condensed, fail_adapter)
    assert exc_info.value.status_code == 502
    assert fail_adapter.calls == 2

    timeout_adapter = StubAdapter([LlmError("timeout", 504, "LLM_TIMEOUT")])
    with pytest.raises(LlmError) as t_exc:
        analyze_with_llm(condensed, timeout_adapter)
    assert t_exc.value.status_code == 504


def test_rule_based_validation_catches_fabrication_and_order() -> None:
    condensed = condense_logs(
        "\n".join([
            "2026-12-02 10:00:00,000 ERROR [payments-api] PoolError: connection pool exhausted",
            "2026-12-02 10:05:00,000 ERROR [payments-api] upstream timed out",
        ]),
        service="payments-api",
        window="all",
    )
    bad_result = AnalysisResult.model_validate({
        "timeline": [
            {"time": "2026-12-02 10:05:00", "severity": "ERROR", "event": "Later event first"},
            {"time": "2026-12-02 10:00:00", "severity": "ERROR", "event": "Earlier event second"},
            {"time": "2026-12-02 12:00:00", "severity": "ERROR", "event": "Fabricated timestamp"},
        ],
        "root_causes": [
            {"rank": 1, "hypothesis": "No evidence cause", "confidence": "High", "evidence": []},
            {"rank": 2, "hypothesis": "Hallucinated evidence", "confidence": "Medium", "evidence": ["completely nonexistent kubernetes etcd failure"]},
        ],
        "next_steps": ["Check DB pool"],
    })
    report = validate_analysis(bad_result, condensed)
    assert report.is_valid is False
    assert report.status == "REVIEW_REQUIRED"
    assert len(report.errors) >= 2
    assert len(report.warnings) >= 2


def test_all_8_planted_signals_survive_condensing() -> None:
    gt = json.loads((SAMPLES_DIR / "ground_truth.json").read_text(encoding="utf-8"))
    assert len(gt["incidents"]) == 8
    for inc in gt["incidents"]:
        raw = (SAMPLES_DIR / inc["filename"]).read_text(encoding="utf-8")
        condensed = condense_logs(raw, service=inc["service"], window="1h", top_n=15)
        corpus = json.dumps(condensed).lower()
        assert any(kw.lower() in corpus for kw in inc["keywords"]), (
            f"Root cause signal lost after condensing for {inc['id']}"
        )
