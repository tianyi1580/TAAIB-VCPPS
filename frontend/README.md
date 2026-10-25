# vCPPS Intelligence Layer — Vue Frontend

Vue 3 + TypeScript + Vite app that connects to the FastAPI backend in `../backend`.

## Setup (one-time)

```bash
# Backend (from repo root)
cd backend
python -m venv .venv
source .venv/bin/activate   # Windows: .venv\Scripts\activate
pip install -r requirements.txt
cd ..

# Frontend
cd frontend
npm install
cd ..
```

## Run locally

**Option A — Run both with one command (from repo root):**

Ensure the backend venv exists and deps are installed first (see Setup above). Then:

```bash
npm run dev:full
```

This runs the backend via `backend/.venv/bin/python -m uvicorn` (so `uvicorn` does not need to be on your PATH). Starts the backend (http://localhost:8000) and the Vue app (http://localhost:5173). Open http://localhost:5173 in your browser. On Windows, run the backend in a separate terminal with the venv activated, then run `cd frontend && npm run dev`.

**Option B — Run in two terminals:**

1. Terminal 1 — backend: `cd backend && source .venv/bin/activate && uvicorn app.main:app --reload`
2. Terminal 2 — frontend: `cd frontend && npm run dev`

Then open http://localhost:5173. The Vite dev server proxies `/api` and `/health` to `http://localhost:8000` by default.

## Environment

- `VITE_API_BASE_URL` — Backend base URL (e.g. `http://localhost:8000`). Leave unset or empty to use the Vite proxy (recommended for local dev).

Copy `.env.example` to `.env` and adjust if you need a different backend URL.

## Build

```bash
npm run build
npm run preview   # optional: preview production build
```

## Features

- **Dashboard (default)** — App opens straight to Overview: KPIs, zone status, AI insight, and trend chart from `GET /api/dashboard`. No “choose context” step unless you want to change scope.
- **Context selector** — Use the **settings (gear) icon** in the top bar to clear context; you’ll see the context page where you can pick **tenant / vCPPS / stream / time window** before loading the dashboard. That scope is sent to the backend so future APIs can filter by run, facility, and time. For local demo, the default context is enough.
- **Overview** — Trend chart shows actual vs predicted from the backend forecast; metric toggles (Temperature, Humidity, etc.) are for future per-metric series.
- **GenAI Assistant** — Conversation UI with explain/recommend (mock responses; wire to backend when available).
- **Root Cause Analysis** — Static root-cause view for the focused zone.
- **Optimization Studio** — Optimization inputs, RL engine status, recommended actions, and projected outcome.

Backend health is shown in the top bar. If you see **API 500**, the red message now includes the server error detail; ensure the backend is running from the `backend/` directory so it can find `demo_data/`.

## Workbench context and regression checks

The workbench reads the shared `/intelligence/api/session` result and the saved Guided Workflow context. It does not accept editable tenant/vCPPS/time inputs, infer AAS module IDs from stream IDs, or fall back to DemoWorkbenchApi when a live call fails. Incomplete/unverified scope blocks queries; changes to the workflow run, models or selection clear old evidence and invalidate pending responses, and source readiness reloads once the new scope is ready. Replay displays the stored scope without changing the selected workflow. Policy mutation remains disabled.

Run `npm run test:workbench` with Node >=22.15 for the focused session/scope/error tests, and `npm run build` for type checking and production compilation. The existing legacy assistant is covered separately by the [offline legacy-route regression](../scripts/track1-regression/README.md). This frontend gate does not replace backend tenant/vCPPS authorization, which ws-b enforces on every workbench call.
