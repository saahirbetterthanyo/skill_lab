from abc import ABC, abstractmethod
from concurrent.futures import ThreadPoolExecutor, TimeoutError as FuturesTimeoutError
import json
import re
from typing import Any
from pydantic import ValidationError
from backend.config import Settings
from backend.prompt import SYSTEM_INSTRUCTION, build_user_prompt
from backend.schemas import AnalysisResult


class LlmError(Exception):
    def __init__(self, message: str, status_code: int = 502, code: str = "LLM_ERROR") -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code = code


class LlmAdapter(ABC):
    provider_name: str
    model_name: str

    @abstractmethod
    def generate(self, system_prompt: str, user_prompt: str, timeout_s: float) -> str:
        raise NotImplementedError


class GeminiAdapter(LlmAdapter):
    provider_name = "gemini"

    def __init__(self, api_key: str, model_name: str) -> None:
        if not api_key:
            raise LlmError("GEMINI_API_KEY is not configured.", 503, "MISSING_API_KEY")
        from google import genai
        from google.genai import types

        self.model_name = model_name
        self._client = genai.Client(api_key=api_key)
        self._types = types

    def generate(self, system_prompt: str, user_prompt: str, timeout_s: float) -> str:
        def _call() -> str:
            response = self._client.models.generate_content(
                model=self.model_name,
                contents=user_prompt,
                config=self._types.GenerateContentConfig(
                    system_instruction=system_prompt,
                    response_mime_type="application/json",
                ),
            )
            return response.text or ""

        with ThreadPoolExecutor(max_workers=1) as pool:
            future = pool.submit(_call)
            try:
                text = future.result(timeout=timeout_s)
            except FuturesTimeoutError as exc:
                raise LlmError(
                    f"LLM request timed out after {int(timeout_s)}s", 504, "LLM_TIMEOUT"
                ) from exc
            except Exception as exc:
                raise LlmError(f"Gemini API error: {exc}", 502, "LLM_UPSTREAM") from exc
        if not text.strip():
            raise LlmError("Model returned an empty response.", 502, "LLM_EMPTY")
        return text


class AnthropicAdapter(LlmAdapter):
    provider_name = "anthropic"

    def __init__(self, api_key: str, model_name: str) -> None:
        if not api_key:
            raise LlmError("ANTHROPIC_API_KEY is not configured.", 503, "MISSING_API_KEY")
        import anthropic

        self.model_name = model_name
        self._client = anthropic.Anthropic(api_key=api_key)

    def generate(self, system_prompt: str, user_prompt: str, timeout_s: float) -> str:
        try:
            message = self._client.messages.create(
                model=self.model_name,
                max_tokens=2048,
                system=system_prompt,
                messages=[{"role": "user", "content": user_prompt}],
                timeout=timeout_s,
            )
        except Exception as exc:
            if "timeout" in str(exc).lower():
                raise LlmError(
                    f"LLM request timed out after {int(timeout_s)}s", 504, "LLM_TIMEOUT"
                ) from exc
            raise LlmError(f"Anthropic API error: {exc}", 502, "LLM_UPSTREAM") from exc

        chunks = [b.text for b in message.content if getattr(b, "type", "") == "text"]
        text = "".join(chunks)
        if not text.strip():
            raise LlmError("Anthropic model returned an empty response.", 502, "LLM_EMPTY")
        return text


def create_llm_adapter(settings: Settings) -> LlmAdapter:
    if settings.llm_provider == "anthropic":
        return AnthropicAdapter(settings.anthropic_api_key, settings.model_name)
    return GeminiAdapter(settings.gemini_api_key, settings.model_name)


FENCE_RE = re.compile(r"^```(?:json)?\s*([\s\S]*?)\s*```$", re.IGNORECASE)


def strip_code_fences(raw: str) -> str:
    trimmed = raw.strip()
    match = FENCE_RE.match(trimmed)
    return match.group(1).strip() if match else trimmed


def analyze_with_llm(
    condensed: dict[str, Any],
    adapter: LlmAdapter,
    timeout_s: float = 60.0,
) -> tuple[AnalysisResult, int]:
    base_prompt = build_user_prompt(condensed)
    last_error = "Invalid JSON"

    for attempt in range(2):
        prompt = (
            base_prompt
            if attempt == 0
            else f"{base_prompt}\n\nPrevious response failed validation ({last_error}). Return strictly valid JSON."
        )
        raw_text = adapter.generate(SYSTEM_INSTRUCTION, prompt, timeout_s)
        try:
            cleaned = strip_code_fences(raw_text)
            parsed = json.loads(cleaned)
            return AnalysisResult.model_validate(parsed), attempt
        except (json.JSONDecodeError, ValidationError, ValueError) as exc:
            last_error = str(exc)[:200]

    raise LlmError(
        f"Model failed to return valid schema-compliant JSON after retry: {last_error}",
        502,
        "LLM_INVALID_JSON",
    )
