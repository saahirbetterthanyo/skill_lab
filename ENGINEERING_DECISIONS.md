# Engineering Decisions

This document explains the key design choices behind LogLens in plain language, including one realistic alternative considered for each decision and the trade-offs involved.

---

## 1. Why Python for Log Parsing and LLM Integration

- **Decision:** Use Python 3.11 for the primary FastAPI backend (`backend/`).
- **Alternative Considered:** Go or Node.js/TypeScript.
- **Trade-Off:** Go offers faster raw string-parsing throughput and single-binary deployment, but Python has first-class official SDKs for both Gemini (`google-genai`) and Anthropic (`anthropic`), mature BPE tokenization (`tiktoken`), concise regex/data tooling, and high readability for a student defending code in a viva. Parsing 5,000 log lines takes under 40 ms in Python, so CPU throughput is not the bottleneck compared to LLM network latency (~2.7s).

## 2. Why FastAPI over Flask or Django

- **Decision:** Build the Python HTTP API with FastAPI.
- **Alternative Considered:** Flask or Django REST Framework.
- **Trade-Off:** Flask is slightly simpler for trivial routes but requires manual request/response schema validation and manual OpenAPI documentation. Django includes an ORM and admin panel that add unnecessary weight for a single-purpose API with one SQLite table. FastAPI integrates directly with Pydantic v2 for automatic input validation (`422` errors), explicit type hints, and self-documenting `/docs`.

## 3. Why Pydantic for Validating LLM Output

- **Decision:** Validate every LLM response against strict Pydantic models (`AnalysisResult`) enforcing allowed enums (`ERROR`/`WARN`/`INFO`, `High`/`Medium`/`Low`), contiguous unique ranks starting at 1, and non-empty root causes.
- **Alternative Considered:** Plain `json.loads()` with ad-hoc `dict.get()` checks.
- **Trade-Off:** Ad-hoc dictionary access silently tolerates missing fields, invalid severity strings, or duplicate ranks until the frontend crashes. Pydantic fails loudly at the trust boundary, triggers our single structured retry, and guarantees downstream consumers (UI, SQLite, CSV/JSON exporters) receive a consistent shape.

## 4. Why Vanilla HTML/CSS/JS with No Build Step

- **Decision:** Provide a standalone zero-build frontend (`frontend/index.html`, `styles.css`, `app.js`) for Vercel deployment (alongside the integrated React/Vite workspace used by the single-port preview).
- **Alternative Considered:** Next.js or Angular with a multi-stage frontend build pipeline.
- **Trade-Off:** Frameworks make large stateful apps easier to scale, but add bundler configuration, `node_modules` bloat, and indirection during a viva. A zero-build vanilla frontend makes DOM rendering (`textContent` vs `innerHTML`), `fetch` calls, and CSS variables immediately inspectable in three small files.

## 5. Why Pre-Process Before the LLM Instead of Sending Raw Logs

- **Decision:** Parse, filter, deduplicate, and rank logs deterministically on the backend before calling the LLM.
- **Alternative Considered:** Sending raw 4,000–6,500 line log dumps directly into a large-context LLM window.
- **Trade-Off:** Raw ingestion risks hitting context limits, inflates API cost by ~130x (237k–403k tokens vs ~2k tokens), increases latency, and degrades reasoning ("lost in the middle") because 80%+ of production logs are healthy HTTP 200 traffic. Pre-processing cut input tokens by **99.27%** across our 8 benchmark incidents, though overly aggressive regex normalization can occasionally merge two distinct errors if a differentiating numeric code is stripped.

## 6. Why Signature Normalization for Clustering

- **Decision:** Replace high-cardinality variables (UUIDs, IP addresses, timestamps, hex hashes, durations, path IDs, generic numbers) with typed placeholders (`<UUID>`, `<IP>`, `<DUR>`, `<ID>`, `<NUM>`) while preserving meaningful status codes (`502`, `504`, `Errno 28`, `exit code 137`).
- **Alternative Considered:** Embedding-based semantic clustering (vectorizing every log line) or Drain3.
- **Trade-Off:** Embedding every line requires thousands of API/GPU calls and adds seconds of latency; regex signature normalization runs in milliseconds with zero external dependencies and produces deterministic, human-readable cluster keys. The trade-off is that unusual log formats require adding new regex rules.

## 7. Why Keep First and Last Occurrence of Every Pattern

- **Decision:** Track `first_seen` and `last_seen` timestamps for every deduplicated cluster and pass chronologically ordered `timeline_hints`.
- **Alternative Considered:** Sending only pattern counts without timestamps.
- **Trade-Off:** Counts alone cannot separate cause from symptom: a downstream `504 Gateway Timeout` often occurs 3x more frequently than the initial `FATAL: remaining connection slots` or `release=v3.8.1` boot error that started 15 seconds earlier. Preserving `first_seen` and `last_seen` lets the LLM trace causality and cascade duration with minimal extra tokens.

## 8. Why Top-N Unique Patterns

- **Decision:** Rank clusters by `severity_weight * (1 + log1p(count))` plus bonuses for stack traces, database errors, and deploy hooks, keeping only the top N (default 15).
- **Alternative Considered:** Sending all unique clusters or filtering strictly to `ERROR` lines only.
- **Trade-Off:** Dropping all `INFO`/`WARN` lines would hide crucial pre-failure context such as a deploy rollout (`INFO release=v2.14.0`) or gradual memory growth warnings (`WARN Unbounded InvoicePDFCache growth`). Keeping top-N weighted patterns caps prompt size deterministically while retaining high-signal anomalies; the risk is that a subtle rare warning in a very noisy incident could fall below rank N.

## 9. Why JSON-Only LLM Output

- **Decision:** Require strict JSON output matching a fixed schema (enforced via system prompt, Gemini `responseMimeType: "application/json"`, defensive fence stripping, and Pydantic validation).
- **Alternative Considered:** Free-form Markdown prose rendered directly in the browser.
- **Trade-Off:** Free-form Markdown is slightly easier for an LLM to generate but impossible to validate programmatically, cannot be exported cleanly to CSV, and introduces XSS risks if converted to HTML. Structured JSON enables independent grounding validation, interactive checklists, sortable history, and deterministic JSON/CSV exports.

## 10. Why SQLite, Render, and Vercel

- **Decision:** Persist analysis history in SQLite, deploy the Dockerized Python API on Render, and host the static frontend on Vercel.
- **Alternative Considered:** Managed PostgreSQL (RDS/Cloud SQL) + Kubernetes (GKE/EKS).
- **Trade-Off:** Managed Postgres and Kubernetes provide horizontal scaling and multi-replica persistence, but introduce high operational complexity, IAM boilerplate, and cost for a single-service student project. SQLite requires zero database server setup and ships in Python's standard library; the trade-off is that Render's free tier uses an ephemeral filesystem unless a persistent disk is attached, so history resets on container rebuilds.

## 11. Why Rule-Based Validation Is Still Needed After the LLM Responds

- **Decision:** Run an independent deterministic validator (`validation.py`) after Pydantic schema validation to check timestamp range/chronology, evidence grounding against condensed patterns, and unsupported `High` confidence claims.
- **Alternative Considered:** Treating valid JSON / Pydantic acceptance as sufficient proof of accuracy.
- **Trade-Off:** Schema validation proves *syntax*, not *truth*. An LLM can return perfectly formatted JSON containing hallucinated timestamps outside the log window, out-of-order timelines, or invented evidence strings. Rule-based validation catches these failures deterministically and marks the analysis `REVIEW_REQUIRED` without silently hiding or mutating model mistakes.
