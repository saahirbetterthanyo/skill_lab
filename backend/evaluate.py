from datetime import datetime, timezone
import json
from pathlib import Path
import time
from typing import Any
from backend.config import load_settings
from backend.llm import analyze_with_llm, create_llm_adapter
from backend.preprocess import condense_logs
from backend.tokens import measure_compression
from backend.validation import validate_analysis

ROOT = Path(__file__).resolve().parent.parent
SAMPLES_DIR = ROOT / "samples"
DATA_DIR = ROOT / "data"


def matches_keywords(text: str, keywords: list[str]) -> bool:
    lower = text.lower()
    return any(kw.lower() in lower for kw in keywords)


def run_evaluation() -> dict[str, Any]:
    settings = load_settings()
    has_key = bool(
        settings.anthropic_api_key
        if settings.llm_provider == "anthropic"
        else settings.gemini_api_key
    )
    if not has_key:
        raise RuntimeError(
            f"Evaluation was not run because no API key is configured for provider '{settings.llm_provider}'."
        )

    gt = json.loads((SAMPLES_DIR / "ground_truth.json").read_text(encoding="utf-8"))
    adapter = create_llm_adapter(settings)
    records: list[dict[str, Any]] = []

    for item in gt["incidents"]:
        raw_logs = (SAMPLES_DIR / item["filename"]).read_text(encoding="utf-8")
        condensed = condense_logs(raw_logs, service=item["service"], window="1h", top_n=15)
        tokens = measure_compression(raw_logs, condensed)

        started = time.perf_counter()
        predicted_top = "ERROR"
        top1_correct = False
        top3_correct = False
        validation_status = "REVIEW_REQUIRED"
        miss_reason: str | None = None

        try:
            result, _ = analyze_with_llm(
                condensed, adapter, timeout_s=settings.llm_timeout_seconds
            )
            validation = validate_analysis(result, condensed)
            validation_status = validation.status
            ordered = sorted(result.root_causes, key=lambda c: c.rank)
            top1 = ordered[0]
            predicted_top = top1.hypothesis
            top1_corpus = f"{top1.hypothesis} {' '.join(top1.evidence)}"
            top1_correct = matches_keywords(top1_corpus, item["keywords"])
            top3_corpus = " ".join(
                f"{c.hypothesis} {' '.join(c.evidence)}" for c in ordered[:3]
            )
            top3_correct = matches_keywords(top3_corpus, item["keywords"])
            if not top1_correct:
                miss_reason = (
                    "Root cause appeared in ranks 2-3 rather than rank 1."
                    if top3_correct
                    else f'Top hypothesis "{predicted_top}" did not match ground-truth keywords.'
                )
        except Exception as exc:
            miss_reason = str(exc)

        latency_ms = int((time.perf_counter() - started) * 1000)
        records.append(
            {
                "id": item["id"],
                "title": item["title"],
                "service": item["service"],
                "planted_cause": item["root_cause_label"],
                "predicted_top_cause": predicted_top,
                "top1_correct": top1_correct,
                "top3_correct": top3_correct,
                "validation_status": validation_status,
                "raw_tokens": tokens["raw_tokens"],
                "condensed_tokens": tokens["condensed_tokens"],
                "reduction_pct": tokens["reduction_pct"],
                "latency_ms": latency_ms,
                "miss_reason": miss_reason,
            }
        )

    z = len(records)
    y = sum(1 for r in records if r["top1_correct"])
    top3 = sum(1 for r in records if r["top3_correct"])
    grounded = sum(1 for r in records if r["validation_status"] == "GROUNDED")
    mean_reduction = round(sum(r["reduction_pct"] for r in records) / z, 2) if z else 0.0
    mean_latency = round(sum(r["latency_ms"] for r in records) / z) if z else 0
    headline = (
        f"The pipeline cut input tokens by {mean_reduction}% while correctly "
        f"identifying the root cause in {y} of {z} test incidents"
    )

    report = {
        "executed": True,
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "provider": adapter.provider_name,
        "model_name": adapter.model_name,
        "tokenizer": "cl100k_base (approx)",
        "headline": headline,
        "summary": {
            "x_mean_reduction_pct": mean_reduction,
            "y_top1_correct": y,
            "z_total_incidents": z,
            "top3_correct": top3,
            "top3_accuracy_pct": round((top3 / z) * 100, 1) if z else 0.0,
            "mean_latency_ms": mean_latency,
            "grounded_count": grounded,
        },
        "incidents": records,
    }

    DATA_DIR.mkdir(parents=True, exist_ok=True)
    (DATA_DIR / "evaluation_results.json").write_text(
        json.dumps(report, indent=2) + "\n", encoding="utf-8"
    )
    return report


if __name__ == "__main__":
    out = run_evaluation()
    print(out["headline"])
