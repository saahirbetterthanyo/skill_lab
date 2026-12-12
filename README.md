# LogLens — AI-Powered Incident Log Analyzer

LogLens is an on-call SRE incident log triage tool that parses multi-format server logs, clusters and deduplicates noisy error storms deterministically before invoking an LLM, measures exact `cl100k_base` token reduction, validates model claims against source logs via independent rule-based grounding, and persists analysis history in SQLite.

> **Measured Benchmark Finding:** The pipeline cut input tokens by **99.27%** while correctly identifying the root cause in **8 of 8** test incidents (Top-3: **8/8**, Grounded: **8/8**, mean latency: **2.70s**, measured with `gemini-3.5-flash-lite` and `cl100k_base` approximate tokenization; full details in [`results.md`](results.md)).

## Architecture Overview

- **Python FastAPI Backend (`backend/`)**: Production Docker/Render API (`FastAPI`, `Pydantic`, `tiktoken`, `google-genai` / `anthropic`, `sqlite3`, `pytest`).
- **Standalone Vanilla Frontend (`frontend/`)**: Zero-build HTML/CSS/JS ops console for Vercel static hosting (`textContent` rendering only, CSS variables for light/dark themes, configurable `API_BASE`).
- **Integrated Node/Express + React Runtime (`server.ts`, `server/`, `src/`)**: Full-stack single-port (`3000`) runtime mirroring the exact same 12 REST endpoints, `cl100k_base` tokenizer, SQLite store, and ops dashboard UI.
- **Seeded Benchmark Corpus (`samples/`)**: 8 reproducible incidents (3,918–6,550 lines each) mixing nginx access/error logs, Python tracebacks, and PostgreSQL logs, plus `samples/ground_truth.json`.

## Local Setup & Running

### Option A: Python FastAPI Backend + Standalone Vanilla Frontend (Exam Stack)

1. **Create a virtual environment and install pinned dependencies:**
   ```bash
   python3.11 -m venv .venv
   source .venv/bin/activate
   pip install -r requirements.txt
   ```
2. **Configure environment variables:**
   ```bash
   cp .env.example .env
   # Edit .env and set GEMINI_API_KEY (or ANTHROPIC_API_KEY and LLM_PROVIDER=anthropic)
   ```
3. **Start the FastAPI backend (port 8000):**
   ```bash
   uvicorn backend.main:app --reload --host 0.0.0.0 --port 8000
   ```
4. **Serve the vanilla frontend (port 5173):**
   ```bash
   python3 -m http.server 5173 --directory frontend
   ```
   Open `http://localhost:5173`, go to **Settings**, and set `API_BASE` to `http://127.0.0.1:8000`.
5. **Run the offline test suite (no API key required):**
   ```bash
   pytest -v tests/
   ```
6. **Run the 8-incident evaluation benchmark (requires API key):**
   ```bash
   python3 -m backend.evaluate
   ```

### Option B: Integrated Single-Port Runtime (Node 22 + Express + React)

```bash
npm install
npm run dev        # Runs full-stack app on http://localhost:3000
npm run evaluate   # Runs 8-incident evaluation and writes results.md
```

## API Endpoints

| Method | Path | Purpose |
| --- | --- | --- |
| `POST` | `/api/analyze` | Condense raw pasted logs, call LLM, validate grounding, save to SQLite |
| `POST` | `/api/analyze/upload` | Multipart `.log`/`.txt` upload (<= 5 MB) analysis |
| `POST` | `/api/preprocess` | Deterministic parse + cluster + token stats only (no LLM) |
| `GET` | `/api/analyses` | List saved analyses (supports `q`, `status`, `sort`) |
| `GET` | `/api/analyses/{id}` | Retrieve full saved analysis record |
| `DELETE` | `/api/analyses/{id}` | Delete saved analysis record |
| `GET` | `/api/analyses/{id}/export/json` | Download saved analysis as JSON |
| `GET` | `/api/analyses/{id}/export/csv` | Download saved analysis as RFC-4180 CSV |
| `GET` | `/api/samples` | List all 8 synthetic seeded sample incidents |
| `GET` | `/api/samples/{id}` | Fetch sample incident metadata and log content (`?preview=true` for 80 lines) |
| `GET` | `/api/evaluation` | Return measured X/Y/Z benchmark report |
| `GET` | `/api/health` | Runtime health & non-secret config summary |

## Publishing to GitHub

1. Create a new **public** repository on GitHub (do not initialize with a README or `.gitignore`).
2. Run the pre-push security checklist in [`SECURITY.md`](SECURITY.md) to verify no secrets are present.
3. Push your local repository:
   ```bash
   git init
   git add .
   git commit -m "Initial LogLens implementation"
   git branch -M main
   git remote add origin YOUR_GITHUB_REPOSITORY_URL
   git push -u origin main
   ```
4. Confirm the **LogLens CI** workflow under the repository's **Actions** tab runs `pytest` and passes.

## Deployment

### Backend on Render (Docker)
1. Push the repository to GitHub.
2. In Render, click **New + -> Blueprint** and select your GitHub repository (`render.yaml` is detected automatically).
3. In Render **Environment**, set secret variables marked `sync: false`:
   - `GEMINI_API_KEY` (or `ANTHROPIC_API_KEY` with `LLM_PROVIDER=anthropic`)
   - `ALLOWED_ORIGINS` (your Vercel frontend URL, e.g. `https://loglens.vercel.app`)
4. Deploy and verify `https://YOUR_RENDER_SERVICE.onrender.com/api/health`.

### Frontend on Vercel
1. In Vercel, import the same GitHub repository.
2. Vercel reads `vercel.json` and publishes the static `frontend/` directory with zero build step.
3. Open your deployed Vercel URL, open **Settings**, and set `API_BASE` to your Render backend URL (or inject `window.LOGLENS_API_BASE` via a small config script).

## Project Documentation

- [`ENGINEERING_DECISIONS.md`](ENGINEERING_DECISIONS.md) — 11 architectural decisions with alternatives and trade-offs
- [`SECURITY.md`](SECURITY.md) — Security controls, threat mitigations, and pre-push secret scan checklist
- [`VIVA_PREPARATION.md`](VIVA_PREPARATION.md) — Component-by-component viva defense guide and real failure modes
- [`STUDENT_IMPROVEMENTS.md`](STUDENT_IMPROVEMENTS.md) — Suggested student-implemented extensions beyond generated baseline
- [`results.md`](results.md) — Measured 8-incident evaluation report
