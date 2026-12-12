# Security Architecture & Pre-Push Checklist

LogLens treats all uploaded and pasted logs as **untrusted input** and enforces defense-in-depth across configuration, transport, API boundaries, LLM prompting, frontend rendering, and container deployment.

## Implemented Security Controls

1. **Environment-Driven Configuration:** All secrets and operational limits (`LLM_PROVIDER`, `GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `MODEL_NAME`, `ALLOWED_ORIGINS`, `MAX_INPUT_BYTES`, `RATE_LIMIT`, `SQLITE_DB_PATH`) are loaded exclusively from environment variables.
2. **Placeholder-Only `.env.example`:** `.env.example` documents every variable using non-secret placeholders only.
3. **Secret & Artifact Exclusion:** `.gitignore` and `.dockerignore` exclude `.env`, `.env.*` (except `.env.example`), private keys (`*.pem`, `*.key`), credential JSONs, SQLite databases (`*.db`, `*.sqlite*`), caches, and runtime `.log` files (explicitly allowing only synthetic `samples/*.log`).
4. **Backend-Only LLM Calls:** API keys are read strictly on the backend server. Keys never appear in frontend code, browser bundles, settings UI inputs, or API responses.
5. **Restricted CORS:** API cross-origin access is limited to origins explicitly listed in `ALLOWED_ORIGINS` (plus same-host requests). Wildcard `*` CORS is never used.
6. **Per-IP Rate Limiting:** Sliding-window per-IP rate limiting enforces `RATE_LIMIT` requests per 60 seconds on `/api/*` and returns HTTP `429` with a `Retry-After` header.
7. **Payload Size & File Type Validation:** Requests larger than `MAX_INPUT_BYTES` (default 5 MB) are rejected with HTTP `413`. File uploads accept only `.log` and `.txt` UTF-8 plain text; invalid types return HTTP `415`.
8. **Strict Input & Output Validation:** Every API request is validated with Pydantic (Python) / Zod (TypeScript), rejecting empty/whitespace payloads (`422`). Every LLM output is validated against a strict JSON schema before storage or display.
9. **Sanitized Application Logging:** Raw user logs and API keys are never written to stdout, stderr, or SQLite raw-log columns. SQLite persists only condensed summaries, token statistics, and structured results by default.
10. **Prompt-Injection Defense:** Condensed log JSON is wrapped inside explicit `<untrusted_logs>...</untrusted_logs>` delimiters, paired with system rule #7 instructing the model to treat everything inside those tags strictly as data and ignore embedded instructions.
11. **XSS-Safe Frontend Rendering:** The vanilla frontend (`frontend/app.js`) constructs DOM nodes exclusively via `document.createElement` and `textContent` — never `innerHTML` or `outerHTML`. The React frontend renders text nodes via JSX with zero `dangerouslySetInnerHTML`. CSV exports neutralize spreadsheet formula injection (`=`, `+`, `-`, `@`).
12. **Hardened Container & Pinned Dependencies:** `Dockerfile` installs pinned package versions from `requirements.txt` and drops privileges to a dedicated non-root user (`appuser`).
13. **Secret-Safe Deployment Manifests:** `render.yaml` declares secret environment variables (`GEMINI_API_KEY`, `ANTHROPIC_API_KEY`, `ALLOWED_ORIGINS`) with `sync: false` so values are entered only in Render's encrypted dashboard. Vercel environment settings are managed in the Vercel dashboard.

## Pre-Push Security Checklist

Run these commands before pushing to a public GitHub repository:

```bash
# 1. Confirm .env and database files are not tracked
git status --ignored

# 2. Search tracked files for common API key prefixes
git grep -nE "AIza[0-9A-Za-z_-]{20,}|sk-ant-[0-9A-Za-z_-]{20,}|sk-[0-9A-Za-z]{20,}|ghp_[0-9A-Za-z]{20,}" || echo "No key prefixes found"

# 3. Verify no innerHTML or dangerouslySetInnerHTML exists in frontend code
git grep -nE "innerHTML|outerHTML|dangerouslySetInnerHTML" frontend/ src/ || echo "Safe rendering verified"

# 4. Scan full git history with gitleaks (install: https://github.com/gitleaks/gitleaks)
gitleaks detect --source . --verbose
```

If a secret is ever committed accidentally, **revoke and rotate the key immediately** in Google AI Studio / Anthropic before rewriting git history (`git filter-repo`).
