from collections import defaultdict
import csv
import io
import json
from pathlib import Path
import time
from typing import Any
from fastapi import FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse, PlainTextResponse, Response
from backend.config import load_settings
from backend.db import AnalysisRepository
from backend.llm import LlmError, analyze_with_llm, create_llm_adapter
from backend.preprocess import condense_logs
from backend.schemas import AnalyzeRequest
from backend.tokens import measure_compression
from backend.validation import validate_analysis

settings = load_settings()
repo = AnalysisRepository(settings.sqlite_db_path)
SAMPLES_DIR = Path(__file__).resolve().parent.parent / "samples"
EVAL_JSON_PATH = Path(__file__).resolve().parent.parent / "data" / "evaluation_results.json"
ALLOWED_EXTENSIONS = {".log", ".txt"}

app = FastAPI(title="LogLens API", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type"],
)

_rate_buckets: dict[str, list[float]] = defaultdict(list)


@app.middleware("http")
async def rate_limit_middleware(request: Request, call_next: Any) -> Response:
    if request.url.path.startswith("/api/"):
        forwarded = request.headers.get("x-forwarded-for")
        client_ip = (
            forwarded.split(",")[0].strip()
            if forwarded
            else (request.client.host if request.client else "unknown")
        )
        now = time.monotonic()
        cutoff = now - 60.0
        bucket = [t for t in _rate_buckets[client_ip] if t > cutoff]
        if len(bucket) >= settings.rate_limit:
            retry_after = max(1, int(bucket[0] + 60.0 - now))
            return JSONResponse(
                status_code=429,
                content={"error": f"Rate limit exceeded. Retry in {retry_after}s."},
                headers={"Retry-After": str(retry_after)},
            )
        bucket.append(now)
        _rate_buckets[client_ip] = bucket
    return await call_next(request)


def _csv_safe(value: Any) -> str:
    text = str(value if value is not None else "")
    return f"'{text}" if text and text[0] in ("=", "+", "-", "@", "\t", "\r") else text


def _load_ground_truth() -> list[dict[str, Any]]:
    gt_path = SAMPLES_DIR / "ground_truth.json"
    if not gt_path.exists():
        return []
    return json.loads(gt_path.read_text(encoding="utf-8")).get("incidents", [])


def _execute_analysis(
    raw_logs: str,
    service: str,
    window: str,
    top_n: int,
    source_type: str,
    sample_id: str | None = None,
) -> dict[str, Any]:
    raw_bytes = len(raw_logs.encode("utf-8"))
    if raw_bytes > settings.max_input_bytes:
        raise HTTPException(status_code=413, detail="Input exceeds 5 MB limit.")

    started = time.perf_counter()
    condensed = condense_logs(raw_logs, service=service, window=window, top_n=top_n)
    if condensed["matched_lines"] == 0 or not condensed["patterns"]:
        raise HTTPException(
            status_code=400,
            detail=f'No log entries matched service="{service}" in window="{window}".',
        )

    tokens = measure_compression(raw_logs, condensed)
    try:
        adapter = create_llm_adapter(settings)
        result, retries = analyze_with_llm(
            condensed, adapter, timeout_s=settings.llm_timeout_seconds
        )
    except LlmError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    validation = validate_analysis(result, condensed)
    elapsed_ms = int((time.perf_counter() - started) * 1000)

    saved = repo.save(
        {
            "service": service,
            "window": window,
            "top_n": top_n,
            "source_type": source_type,
            "sample_id": sample_id,
            "total_lines": condensed["total_lines"],
            "patterns_kept": len(condensed["patterns"]),
            "tokens": tokens,
            "processing_ms": elapsed_ms,
            "provider": adapter.provider_name,
            "model_name": adapter.model_name,
            "result": result.model_dump(),
            "condensed": condensed,
            "validation": validation.model_dump(),
        }
    )

    return {
        "id": saved["id"],
        "created_at": saved["created_at"],
        "service": saved["service"],
        "window": saved["window"],
        "top_n": saved["top_n"],
        "source_type": saved["source_type"],
        "sample_id": saved["sample_id"],
        "provider": saved["provider"],
        "model_name": saved["model_name"],
        "retries": retries,
        "result": saved["result"],
        "validation": saved["validation"],
        "condensed": saved["condensed"],
        "stats": {
            "total_lines": saved["total_lines"],
            "matched_lines": condensed["matched_lines"],
            "patterns_kept": saved["patterns_kept"],
            "raw_tokens": saved["raw_tokens"],
            "condensed_tokens": saved["condensed_tokens"],
            "reduction_pct": saved["reduction_pct"],
            "tokenizer": saved["tokenizer"],
            "processing_ms": saved["processing_ms"],
        },
    }


@app.get("/api/health")
def health() -> dict[str, Any]:
    key_ok = bool(
        settings.anthropic_api_key
        if settings.llm_provider == "anthropic"
        else settings.gemini_api_key
    )
    return {
        "status": "ok",
        "provider": settings.llm_provider,
        "model_name": settings.model_name,
        "api_key_configured": key_ok,
        "max_input_bytes": settings.max_input_bytes,
        "rate_limit_per_minute": settings.rate_limit,
    }


@app.post("/api/preprocess")
def preprocess_endpoint(payload: AnalyzeRequest) -> dict[str, Any]:
    if len(payload.logs.encode("utf-8")) > settings.max_input_bytes:
        raise HTTPException(status_code=413, detail="Input exceeds 5 MB limit.")
    started = time.perf_counter()
    condensed = condense_logs(
        payload.logs,
        service=payload.service,
        window=payload.window,
        top_n=payload.top_n,
    )
    tokens = measure_compression(payload.logs, condensed)
    return {
        "condensed": condensed,
        "tokens": tokens,
        "processing_ms": int((time.perf_counter() - started) * 1000),
    }


@app.post("/api/analyze")
def analyze_endpoint(payload: AnalyzeRequest) -> dict[str, Any]:
    return _execute_analysis(
        raw_logs=payload.logs,
        service=payload.service,
        window=payload.window,
        top_n=payload.top_n,
        source_type=payload.source_type,
        sample_id=payload.sample_id,
    )


@app.post("/api/analyze/upload")
async def analyze_upload_endpoint(
    file: UploadFile = File(...),
    service: str = Form("payments-api"),
    window: str = Form("1h"),
    top_n: int = Form(15),
) -> dict[str, Any]:
    filename = file.filename or ""
    ext = Path(filename).suffix.lower()
    if ext not in ALLOWED_EXTENSIONS:
        raise HTTPException(
            status_code=415, detail="Unsupported file type. Only .log and .txt allowed."
        )
    content_bytes = await file.read()
    if len(content_bytes) > settings.max_input_bytes:
        raise HTTPException(status_code=413, detail="Uploaded file exceeds 5 MB limit.")
    try:
        raw_logs = content_bytes.decode("utf-8")
    except UnicodeDecodeError as exc:
        raise HTTPException(status_code=415, detail="File must be valid UTF-8 text.") from exc
    if not raw_logs.strip():
        raise HTTPException(status_code=422, detail="Uploaded file is empty.")
    safe_window = window if window in {"15m", "1h", "6h", "24h", "all"} else "1h"
    safe_top_n = max(1, min(50, top_n))
    return _execute_analysis(
        raw_logs=raw_logs,
        service=service.strip()[:120] or "all",
        window=safe_window,
        top_n=safe_top_n,
        source_type="upload",
    )


@app.get("/api/analyses")
def list_analyses(
    q: str | None = Query(default=None),
    status: str | None = Query(default=None),
    sort: str = Query(default="newest"),
) -> dict[str, Any]:
    return {"items": repo.list_all(q=q, status=status, sort=sort)}


@app.get("/api/analyses/{analysis_id}")
def get_analysis(analysis_id: str) -> dict[str, Any]:
    record = repo.get_by_id(analysis_id)
    if not record:
        raise HTTPException(status_code=404, detail="Analysis not found.")
    return record


@app.delete("/api/analyses/{analysis_id}")
def delete_analysis(analysis_id: str) -> dict[str, Any]:
    if not repo.delete_by_id(analysis_id):
        raise HTTPException(status_code=404, detail="Analysis not found.")
    return {"deleted": True, "id": analysis_id}


@app.get("/api/analyses/{analysis_id}/export/json")
def export_json(analysis_id: str) -> Response:
    record = repo.get_by_id(analysis_id)
    if not record:
        raise HTTPException(status_code=404, detail="Analysis not found.")
    payload = {
        "timeline": record["result"]["timeline"],
        "root_causes": record["result"]["root_causes"],
        "next_steps": record["result"]["next_steps"],
        "stats": {
            "analysis_id": record["id"],
            "created_at": record["created_at"],
            "service": record["service"],
            "window": record["window"],
            "raw_tokens": record["raw_tokens"],
            "condensed_tokens": record["condensed_tokens"],
            "reduction_pct": record["reduction_pct"],
            "patterns_kept": record["patterns_kept"],
            "processing_ms": record["processing_ms"],
            "validation": record["validation"],
        },
    }
    return Response(
        content=json.dumps(payload, indent=2),
        media_type="application/json",
        headers={"Content-Disposition": f'attachment; filename="loglens-{analysis_id[:8]}.json"'},
    )


@app.get("/api/analyses/{analysis_id}/export/csv")
def export_csv(analysis_id: str) -> PlainTextResponse:
    record = repo.get_by_id(analysis_id)
    if not record:
        raise HTTPException(status_code=404, detail="Analysis not found.")
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["section", "order_or_time", "severity_or_confidence", "detail", "evidence"])
    for item in record["result"]["timeline"]:
        writer.writerow(["timeline", _csv_safe(item["time"]), _csv_safe(item["severity"]), _csv_safe(item["event"]), ""])
    for rc in record["result"]["root_causes"]:
        writer.writerow([
            "root_cause",
            str(rc["rank"]),
            _csv_safe(rc["confidence"]),
            _csv_safe(rc["hypothesis"]),
            _csv_safe(" | ".join(rc.get("evidence", []))),
        ])
    for idx, step in enumerate(record["result"]["next_steps"], start=1):
        writer.writerow(["next_step", str(idx), "", _csv_safe(step), ""])
    return PlainTextResponse(
        content=buf.getvalue(),
        media_type="text/csv",
        headers={"Content-Disposition": f'attachment; filename="loglens-{analysis_id[:8]}.csv"'},
    )


@app.get("/api/samples")
def list_samples() -> dict[str, Any]:
    return {
        "generated": True,
        "notice": "Synthetic seeded sample incidents generated for repeatable testing.",
        "items": _load_ground_truth(),
    }


@app.get("/api/samples/{sample_id}")
def get_sample(sample_id: str, preview: bool = False) -> dict[str, Any]:
    match = next((s for s in _load_ground_truth() if s["id"] == sample_id), None)
    if not match:
        raise HTTPException(status_code=404, detail="Sample incident not found.")
    resolved = (SAMPLES_DIR / match["filename"]).resolve()
    if not str(resolved).startswith(str(SAMPLES_DIR.resolve())) or not resolved.exists():
        raise HTTPException(status_code=404, detail="Sample file missing.")
    text = resolved.read_text(encoding="utf-8")
    content = "\n".join(text.splitlines()[:80]) if preview else text
    return {**match, "content": content}


@app.get("/api/evaluation")
def get_evaluation() -> dict[str, Any]:
    if not EVAL_JSON_PATH.exists():
        return {
            "executed": False,
            "message": "Evaluation not yet run. Execute backend/evaluate.py with an API key set.",
            "summary": None,
            "incidents": [],
        }
    return json.loads(EVAL_JSON_PATH.read_text(encoding="utf-8"))
