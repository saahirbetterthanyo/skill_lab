# Student Improvements Roadmap

> **Transparency Note:** Every item in the core repository (`backend/`, `frontend/`, `server/`, `src/`, `samples/`, `tests/`, docs, and deployment configs) was **generated as the project baseline**. None of the suggested student modifications below have been implemented yet — they are intentionally scoped as concrete, defensible improvements a student can build, test, and demonstrate independently before submission or during the viva.

---

## 1. Pattern-ID Citation for Deterministic Grounding (Suggested Student Modification)

- **Status:** Suggested for student implementation (not yet built).
- **Current Generated Baseline:** `validation.py` matches free-text LLM evidence strings against condensed patterns using substring and >=40% token overlap checks.
- **Proposed Improvement:** Assign each condensed pattern an explicit `pattern_id` (`P1`, `P2`, ...) in `condense_logs()`, update `RootCauseItem` to require `evidence_pattern_ids: list[str]`, and verify in `validation.py` that every cited `pattern_id` actually exists in the condensed input.
- **Why It Matters:** Eliminates false-positive grounding warnings when the LLM paraphrases an error accurately, while making hallucinated citations 100% detectable.

## 2. Structured JSON-Log Parser & Timezone Normalization (Suggested Student Modification)

- **Status:** Suggested for student implementation (not yet built).
- **Current Generated Baseline:** `parser.py` handles nginx access/error, Python text logs with tracebacks, PostgreSQL logs, and a generic fallback assuming UTC timestamps.
- **Proposed Improvement:** Add a `parse_json_line()` detector for structured JSON logs (e.g., `{"ts": "...", "level": "error", "service": "...", "msg": "..."}`) and parse explicit ISO-8601 timezone offsets (`+05:30`, `-08:00`) into canonical UTC before window filtering and timeline sorting.
- **Why It Matters:** Modern cloud-native services (Kubernetes, Go `zap`, Node `pino`, Python `structlog`) emit JSON logs by default, and mixed-timezone clusters otherwise produce misleading causal order.

## 3. Sensitive PII & Secret Redaction Before LLM Transmission (Suggested Student Modification)

- **Status:** Suggested for student implementation (not yet built).
- **Current Generated Baseline:** `normalize_signature()` masks IPs, UUIDs, and hex hashes, while `example` keeps a raw snippet up to 320 characters.
- **Proposed Improvement:** Add a dedicated `redact_pii()` pass on both `signature` and `example` (and `stack_trace`) to scrub emails, Bearer JWT tokens, credit-card Luhn numbers, and `password=` / `api_key=` query parameters before sending condensed JSON to external LLM providers.
- **Why It Matters:** Prevents accidental leakage of customer PII or leaked auth headers in raw logs to third-party LLM APIs.

## 4. Two-Tier Provider Failover & Rate-Limit Backoff (Suggested Student Modification)

- **Status:** Suggested for student implementation (not yet built).
- **Current Generated Baseline:** `llm.py` selects a single provider via `LLM_PROVIDER` and fails cleanly with HTTP `502`/`504` on upstream errors.
- **Proposed Improvement:** Implement bounded exponential backoff for upstream HTTP `429` responses (respecting `retryDelay` headers) and optional fallback from the primary provider (`gemini`) to the secondary adapter (`anthropic`) when both keys are present.
- **Why It Matters:** Directly addresses the free-tier `429 RESOURCE_EXHAUSTED` quota failure observed during benchmark evaluation runs.

## 5. Multi-Incident Regression Diffing & Prompt A/B Harness (Suggested Student Modification)

- **Status:** Suggested for student implementation (not yet built).
- **Current Generated Baseline:** `evaluate.py` overwrites `results.md` and `data/evaluation_results.json` with the latest benchmark run.
- **Proposed Improvement:** Store timestamped evaluation runs in a dedicated `evaluations` SQLite table so the Evaluation UI can compare accuracy (Y/Z), token reduction (X%), and latency across different `top_n` values (e.g., `top_n=5` vs `15` vs `25`) or different models side by side.
- **Why It Matters:** Turns `top_n` and model selection from guesswork into a quantitative ablation study that stands out during grading.

## 6. Automated Secret Scanning (`gitleaks`) in GitHub Actions CI (Suggested Student Modification)

- **Status:** Suggested for student implementation (not yet built).
- **Current Generated Baseline:** `.github/workflows/ci.yml` runs `pytest` on every push, and `SECURITY.md` documents manual `gitleaks` commands.
- **Proposed Improvement:** Add a second job in `.github/workflows/ci.yml` running `gitleaks/gitleaks-action@v2` and `pip-audit` on `requirements.txt` to fail PRs automatically if a secret or known vulnerable dependency is introduced.
- **Why It Matters:** Enforces security controls continuously in CI instead of relying solely on developer discipline before `git push`.
