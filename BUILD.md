# BUILD.md — Build & Run Instructions

SkyMetropolis ("PolyCity AI 3D") is a 3D city builder with an **AI Mayor** (Gemini-driven autonomous play) and a **Genome Loop** (the game mutates its own economy rules live). This guide covers every way to build and run it: in **Google AI Studio**, locally, and in production.

## 1. Architecture in one minute

| Layer | Tech | Entry |
|---|---|---|
| Frontend | React 19 + react-three-fiber + Three.js + Tailwind (CDN) | `index.tsx` → `App.tsx` |
| Backend | Express (Node) — Gemini proxy, LLM cascade, Genome endpoints | `server.ts` |
| LLM cascade | NVIDIA NIM (leg 1) → Gemini Direct (leg 2) → local heuristic (leg 3, genome only) | `server/llmRouter.ts` |
| Genome Loop | 13 mutatable rules (per-building cost / pop / income), bounded, persisted | `server/genome.ts` |

One server does everything. In dev it embeds Vite middleware; in production it serves the prebuilt `dist/` bundle. Default port is **3000**.

---

## 2. Option A — Build in Google AI Studio (zero local setup)

This app originated as a Google AI Studio app (see `metadata.json`: *"Remix Sky Metropolis"*). AI Studio handles install, key injection and hosting for you.

### 2.1 Get a Gemini API key

1. Sign in at **[aistudio.google.com](https://aistudio.google.com)** with any Google account.
2. Open **Get API key** (aistudio.google.com/apikey) → **Create API key**.
3. Copy the key (starts with `AIza...`).

### 2.2 Open the project in AI Studio

1. Go to **AI Studio → Build** ([aistudio.google.com/apps](https://aistudio.google.com/apps)).
2. Choose **Import from GitHub** and select `craighckby-stack/City-game` (AI Studio will ask for GitHub access the first time).
3. AI Studio scaffolds and previews the app automatically — no terminal needed.

### 2.3 Configure the Gemini key via the Secrets panel

1. In the AI Studio workspace open the **Secrets** panel.
2. Add a secret named exactly `GEMINI_API_KEY` with the value from 2.1.
3. AI Studio injects it into the server runtime automatically — nothing to commit, and the key never lands in the repository.

Optional failover leg:

| Secret | Value | Purpose |
|---|---|---|
| `NVIDIA_API_KEY` | your NVIDIA NIM key | Leg-1 provider alongside Gemini |
| `NVIDIA_MODEL` | `nvidia/nemotron-3.5-bolt-e4b` (default) | Override the NIM model |

> Note: the **Genome Loop** keeps working with *no* keys at all — it falls back to a built-in state-aware heuristic leg (anti-snowball / anti-starvation / housing-stall). Gemini just makes the mutations smarter and gives them reasoning text.

### 2.4 Run and deploy

- **Run**: the AI Studio preview is live-editing — save a file and the preview reloads.
- **Deploy**: use AI Studio's **Deploy** button to push the app to Google Cloud Run (it builds the Vite frontend and runs the Express server in one container).

---

## 3. Option B — Local development

### 3.1 Prerequisites

- **Node.js 20+** and npm (or **[Bun](https://bun.sh)** ≥ 1.1 — both work; swap `npm run x` for `bun run x`)
- **git**
- A **Gemini API key** (see 2.1 — same key works locally)

### 3.2 Clone and configure

```bash
git clone https://github.com/craighckby-stack/City-game.git
cd City-game
cp .env.example .env
```

Edit `.env`:

```ini
GEMINI_API_KEY="AIza...your-key-here"
# Optional:
NVIDIA_API_KEY=
NVIDIA_MODEL=nvidia/nemotron-3.5-bolt-e4b
```

> `.env` is git-ignored. Never commit real keys.

### 3.3 Install and run

```bash
npm install
npm run dev
```

Open **http://localhost:3000**. `npm run dev` starts a single Express server (`tsx server.ts`) that mounts Vite in middleware mode — frontend and API share one port, so no CORS setup is needed.

### 3.4 Verify the AI stack is live

```bash
curl http://localhost:3000/api/health        # {"status":"ok"}
curl http://localhost:3000/api/llm/status    # shows gemini/nvidia availability + cooldowns
curl http://localhost:3000/api/genome        # current genome + rejection ledger
```

Then in the UI: toggle **Autopilot** (AI Mayor starts building) and toggle **Genome** (fuchsia button; every ~45s the game proposes, validates and applies a mutation to its own economy rules, announced as a `GENOME #n` news item).

---

## 4. Option C — Production build

```bash
npm run build      # vite build  +  esbuild server.ts → dist/server.cjs
```

Run it:

```bash
NODE_ENV=production PORT=3000 node dist/server.cjs
```

**`NODE_ENV=production` is required** in prod: in dev mode the server tries to mount Vite middleware, which is not bundled into `dist/server.cjs`. In production mode it statically serves `dist/` and falls back to `index.html` for SPA routing.

### Deploy targets

| Target | Command / notes |
|---|---|
| Any Node host / VM | `NODE_ENV=production PORT=3000 node dist/server.cjs` behind a reverse proxy |
| Cloud Run (from AI Studio) | Deploy button in AI Studio — builds and ships the same container |
| Docker (sketch) | `node:20-slim`, copy repo, `npm ci`, `npm run build`, `CMD ["node","dist/server.cjs"]`, `ENV NODE_ENV=production PORT=3000` |

---

## 5. Environment variable reference

| Variable | Required | Default | Description |
|---|---|---|---|
| `GEMINI_API_KEY` | for AI features | — | Gemini key. `API_KEY` is accepted as a fallback name (AI Studio convention) |
| `NVIDIA_API_KEY` | no | — | Enables NVIDIA NIM leg-1 failover |
| `NVIDIA_MODEL` | no | `nvidia/nemotron-3.5-bolt-e4b` | NIM model id |
| `NVIDIA_DISABLED` | no | — | `true` disables the NVIDIA leg |
| `GEMINI_DISABLED` | no | — | `true` disables the Gemini leg |
| `GEMINI_MODEL` | no | `gemini-3-flash-preview` | Override the Gemini model (cascade still applies) |
| `GEMINI_PROXY_BASE_URL` | no | — | Optional direct-REST geo-bypass proxy for Gemini |
| `PORT` | no | `3000` | Server port |
| `NODE_ENV` | prod only | — | Must be `production` when running `dist/server.cjs` |

Behavior without any key: the game plays normally; Autopilot's structured LLM calls and Genome's LLM leg report as unavailable, and Genome falls back to its heuristic leg.

---

## 6. API surface (quick reference)

| Endpoint | Method | Purpose |
|---|---|---|
| `/api/health` | GET | Liveness |
| `/api/llm/status` | GET | Provider availability, model cascade, cooldowns |
| `/api/genome` | GET | Genome snapshot: 13 rules, generation, rejection ledger |
| `/api/genome/evolve` | POST | Force one evolution cycle (body: `{ day, money, population }` stats) |
| `/api/genome/reset` | POST | Restore built-in rules, wipe `genome-state.json` |
| `/api/llm/generate` | POST | Guided-JSON generation through the cascade |
| `/api/generate-content`, `/api/generate-content-stream` | POST | Gemini passthrough (key injected server-side) |
| `/api/chat-message`, `/api/chat-stream` | POST | Chat (LRU-bounded history) |
| `/api/generate-images`, `/api/generate-videos`, `/api/videos-operation` | POST | Media generation (bounded op map) |

All request bodies pass through `stripHttpOptions` hardening before reaching the Gemini SDK.

---

## 7. Type-check and troubleshooting

```bash
npx tsc --noEmit     # expected: clean (0 errors)
```

| Symptom | Cause | Fix |
|---|---|---|
| Autopilot plans but never builds / "no model" in news | No `GEMINI_API_KEY` and no `NVIDIA_API_KEY` | Add the key (Secrets panel in AI Studio, `.env` locally) |
| `/api/llm/status` shows NVIDIA in cooldown | Model EOL or 429/503 circuit breaker | Wait out the cooldown or set another `NVIDIA_MODEL` |
| `dist/server.cjs` crashes on start | Ran prod bundle without `NODE_ENV=production` | Add the env var (see §4) |
| Port 3000 busy | Another dev server | `PORT=3100 npm run dev` |
| Genome mutations gone after restart | Expected only if `genome-state.json` was deleted | It persists across restarts; `/api/genome/reset` clears it deliberately |
| Strange Gemini model ids in status | Model ids are sanitized before display | Harmless; cascade falls through on failure |

## 8. Repository docs map

- `LOOP_INJECTION.md` — how the loop concept (play loop + mutation loop) was injected into this game, what landed, what failed first, and the Path A/B designs
- `.env.example` — canonical list of injectable secrets
- `server/genome.ts` — genome engine: bound validation, rejection ledger, heuristic fallback, 15s cooldown, persistence
