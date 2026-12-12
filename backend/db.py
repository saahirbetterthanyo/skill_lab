from datetime import datetime, timezone
import json
from pathlib import Path
import sqlite3
from typing import Any
import uuid


class AnalysisRepository:
    def __init__(self, db_path: str) -> None:
        self.db_path = Path(db_path)
        self.db_path.parent.mkdir(parents=True, exist_ok=True)
        self._init_schema()

    def _connect(self) -> sqlite3.Connection:
        conn = sqlite3.connect(self.db_path)
        conn.row_factory = sqlite3.Row
        return conn

    def _init_schema(self) -> None:
        with self._connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS analyses (
                    id TEXT PRIMARY KEY,
                    created_at TEXT NOT NULL,
                    service TEXT NOT NULL,
                    window TEXT NOT NULL,
                    top_n INTEGER NOT NULL,
                    source_type TEXT NOT NULL,
                    sample_id TEXT,
                    total_lines INTEGER NOT NULL,
                    patterns_kept INTEGER NOT NULL,
                    raw_tokens INTEGER NOT NULL,
                    condensed_tokens INTEGER NOT NULL,
                    reduction_pct REAL NOT NULL,
                    tokenizer TEXT NOT NULL,
                    processing_ms INTEGER NOT NULL,
                    provider TEXT NOT NULL,
                    model_name TEXT NOT NULL,
                    validation_status TEXT NOT NULL,
                    top_hypothesis TEXT NOT NULL,
                    top_confidence TEXT NOT NULL,
                    result_json TEXT NOT NULL,
                    condensed_json TEXT NOT NULL,
                    validation_json TEXT NOT NULL
                );
                CREATE INDEX IF NOT EXISTS idx_analyses_created_at ON analyses(created_at DESC);
                CREATE INDEX IF NOT EXISTS idx_analyses_status ON analyses(validation_status);
                """
            )

    def save(self, record: dict[str, Any]) -> dict[str, Any]:
        analysis_id = str(uuid.uuid4())
        created_at = datetime.now(timezone.utc).isoformat()
        root_causes = record["result"]["root_causes"]
        top = root_causes[0] if root_causes else {"hypothesis": "", "confidence": "Low"}
        with self._connect() as conn:
            conn.execute(
                """
                INSERT INTO analyses (
                    id, created_at, service, window, top_n, source_type, sample_id,
                    total_lines, patterns_kept, raw_tokens, condensed_tokens, reduction_pct,
                    tokenizer, processing_ms, provider, model_name, validation_status,
                    top_hypothesis, top_confidence, result_json, condensed_json, validation_json
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    analysis_id,
                    created_at,
                    record["service"],
                    record["window"],
                    record["top_n"],
                    record["source_type"],
                    record.get("sample_id"),
                    record["total_lines"],
                    record["patterns_kept"],
                    record["tokens"]["raw_tokens"],
                    record["tokens"]["condensed_tokens"],
                    record["tokens"]["reduction_pct"],
                    record["tokens"]["tokenizer"],
                    record["processing_ms"],
                    record["provider"],
                    record["model_name"],
                    record["validation"]["status"],
                    top["hypothesis"],
                    top["confidence"],
                    json.dumps(record["result"]),
                    json.dumps(record["condensed"]),
                    json.dumps(record["validation"]),
                ),
            )
        return self.get_by_id(analysis_id) or {}

    def list_all(
        self, q: str | None = None, status: str | None = None, sort: str = "newest"
    ) -> list[dict[str, Any]]:
        clauses: list[str] = []
        params: list[Any] = []
        if status in {"GROUNDED", "REVIEW_REQUIRED"}:
            clauses.append("validation_status = ?")
            params.append(status)
        if q and q.strip():
            like = f"%{q.strip().lower()}%"
            clauses.append(
                "(LOWER(service) LIKE ? OR LOWER(top_hypothesis) LIKE ? OR LOWER(COALESCE(sample_id, '')) LIKE ?)"
            )
            params.extend([like, like, like])
        where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""
        order_map = {
            "oldest": "ORDER BY created_at ASC",
            "reduction_desc": "ORDER BY reduction_pct DESC",
            "tokens_desc": "ORDER BY raw_tokens DESC",
        }
        order_sql = order_map.get(sort, "ORDER BY created_at DESC")
        with self._connect() as conn:
            rows = conn.execute(
                f"""
                SELECT id, created_at, service, window, top_n, source_type, sample_id,
                       total_lines, patterns_kept, raw_tokens, condensed_tokens, reduction_pct,
                       processing_ms, provider, model_name, validation_status,
                       top_hypothesis, top_confidence
                FROM analyses
                {where_sql}
                {order_sql}
                LIMIT 200
                """,
                params,
            ).fetchall()
        return [dict(r) for r in rows]

    def get_by_id(self, analysis_id: str) -> dict[str, Any] | None:
        with self._connect() as conn:
            row = conn.execute(
                "SELECT * FROM analyses WHERE id = ?", (analysis_id,)
            ).fetchone()
        if not row:
            return None
        data = dict(row)
        data["result"] = json.loads(data.pop("result_json"))
        data["condensed"] = json.loads(data.pop("condensed_json"))
        data["validation"] = json.loads(data.pop("validation_json"))
        return data

    def delete_by_id(self, analysis_id: str) -> bool:
        with self._connect() as conn:
            cur = conn.execute("DELETE FROM analyses WHERE id = ?", (analysis_id,))
        return cur.rowcount > 0
