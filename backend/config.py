import os
from dataclasses import dataclass
from dotenv import load_dotenv

load_dotenv()


@dataclass(frozen=True)
class Settings:
    llm_provider: str
    model_name: str
    gemini_api_key: str
    anthropic_api_key: str
    allowed_origins: list[str]
    max_input_bytes: int
    rate_limit: int
    sqlite_db_path: str
    llm_timeout_seconds: float


def load_settings() -> Settings:
    provider = os.getenv("LLM_PROVIDER", "gemini").strip().lower()
    if provider not in {"gemini", "anthropic"}:
        provider = "gemini"
    default_model = (
        "claude-sonnet-4-20250514" if provider == "anthropic" else "gemini-3.5-flash-lite"
    )
    raw_model = os.getenv("MODEL_NAME", "").strip()
    valid_prefix = "claude-" if provider == "anthropic" else "gemini-"
    model_name = raw_model if raw_model.lower().startswith(valid_prefix) else default_model
    raw_origins = os.getenv(
        "ALLOWED_ORIGINS",
        "http://localhost:3000,http://localhost:5173,http://127.0.0.1:8000",
    )
    origins = [o.strip() for o in raw_origins.split(",") if o.strip()]
    try:
        parsed_bytes = int(os.getenv("MAX_INPUT_BYTES", "10485760"))
    except ValueError:
        parsed_bytes = 10485760
    max_input_bytes = parsed_bytes if parsed_bytes >= 5 * 1024 * 1024 else 10485760
    return Settings(
        llm_provider=provider,
        model_name=model_name,
        gemini_api_key=os.getenv("GEMINI_API_KEY", "").strip(),
        anthropic_api_key=os.getenv("ANTHROPIC_API_KEY", "").strip(),
        allowed_origins=origins,
        max_input_bytes=max_input_bytes,
        rate_limit=max(1, int(os.getenv("RATE_LIMIT", "30"))),
        sqlite_db_path=os.getenv("SQLITE_DB_PATH", "data/loglens.db"),
        llm_timeout_seconds=max(5.0, float(os.getenv("LLM_TIMEOUT_SECONDS", "60"))),
    )
