# Loop Injection: How the Loop Got Into SkyMetropolis (and What Did Not)

An honest record of the attempt to inject the "loop" concept into this game
(`craighckby-stack/City-game`, aka SkyMetropolis). Half of it landed. Half of it
did not, and this document does not pretend otherwise.

---

## 1. What "loop" means here

Two distinct layers were being injected:

| Layer | Meaning | Status |
|---|---|---|
| **Play loop** | The game plays itself: an AI Mayor plans and builds autonomously every cycle | **Landed, working** |
| **Mutation loop** | The loop edits the game's own files/rules live (self-improvement), with results observable in the game | **Failed on first attempt; two paths designed, not yet built** |

## 2. Layer 1 — the play loop (what actually landed)

The "concept of loop" was injected into the game source via a one-shot prompt
drop (Gemini), which landed as commit `d8da661` ("feat: initialize metropolis
management system"). What is verifiably in the tree today:

- **`server/llmRouter.ts`** — unified V1 cascade: NVIDIA NIM (leg 1) -> Gemini
  Direct (leg 2), with `fallbackFrom` provenance, guided JSON schema support,
  prompt size caps (12k system / 24k user), and model-id sanitization.
- **`server/nvidiaDirect.ts`, `server/geminiDirect.ts`** — per-provider health
  snapshots, structured error parsing, 429 retry-after handling.
- **`server.ts`** endpoints — `/api/llm/generate`, `/api/llm/status` wired to
  the cascade; the rest of the file is a hardened AI Studio-style proxy
  (`stripHttpOptions`, model allowlist regex, upstream cooldown on 429,
  `BoundedMap` LRU for chats/videoOps).
- **`services/geminiService.ts`** — `callUnifiedLlm<T>()` returning
  `{ data, provenance }` (provider, model, latency, fallback) for every AI
  artifact: AI goals, news headlines, and the Mayor plan.
- **The AI Mayor** — `decideAutonomousPlan()` builds a context (treasury,
  population, building counts, active goal, 25 nearest-to-center empty tiles,
  full cost table) and asks for a 3-5 action plan (build / bulldoze / claim /
  wait) as strict JSON. `App.tsx` executes plans through an action queue:
  one LLM call -> several cheap, locally validated build steps
  (`executeSingleAction` re-checks bounds, tile emptiness, and budget, so a
  hallucinated move is a no-op, never a corrupt state).
- **Pacing / cost discipline** — 3s autonomous tick, 20s min gap between plans,
  4s warmup after start, 45s news throttle + 35% dice gate on news calls,
  per-action reasoning surfaced in the news feed ("AI Mayor built X at (x, y)").

**Verdict: the play loop is real.** The game plays itself, shows its reasoning,
and every AI artifact carries provenance. This layer was verified by reading
the shipped code and typechecking the repo.

## 3. Layer 2 — the mutation loop (what failed and why)

A one-shot prompt injection was attempted to make the game mutate its own
files. Result: **the mutation never persisted.** Evidence chain:

1. No new branch in this repo.
2. No pipeline-run record anywhere.
3. No "scars" (failed-mutation ledger entries).
4. Zero pipeline requests in server logs.

Not a Gemini failure. Not a gate rejection. The output simply had nowhere to go.

### Structural diagnosis

For a loop to mutate a codebase live, it needs four pieces of substrate:

1. **Filesystem write access** from the process that receives the mutation.
2. **Verification** (tests / typecheck) to reject bad mutations.
3. **Version control** so every mutation is a branch + commit, reviewable and revertible.
4. **Orchestration** (the gauntlet pipeline) to sequence propose -> verify -> commit -> report.

The V1 loop (`craighckby-stack/V2-Loop`) has all four: a 6-stage gauntlet
(mutate -> AST -> tests -> tsc -> gates -> push), per-run git branches,
a `PipelineRun` ledger, and a scars ledger.

This game's server (`server.ts`) is a **pure API proxy**: express routes that
forward to GoogleGenAI. Zero `fs` writes, no test runner, no git pipeline.
One-shot prompt injection cannot cross that gap. That is the whole failure.

## 4. The two designed paths forward (not yet implemented)

### Path A — Rules-level loop (cheap, observable, recommended first)

Treat `constants.tsx` as the game's **genome**:

- `GRID_SIZE = 15`
- `TICK_RATE_MS = 2000`
- `INITIAL_MONEY = 1000`
- `BUILDINGS` economy table (Road $10, House $100/+5 pop, Shop $200/+$15,
  Factory $400/+$40, Park $50/+1 pop)

Add one endpoint: the game's **own** `llmRouter` proposes a bounded patch to
constants (e.g. "Factory cost 400 -> 350"), the server validates it against
hard bounds (schema + min/max ranges), applies it, hot-applies it to the
running game state, and the UI shows provenance ("mutated by loop, run #N").
Consequences become visible in-game within seconds: build costs, income, and
the Mayor's behaviour all shift. This is the "interesting to see what happens
in the game" part, without touching the pipeline.

### Path B — Code-level loop (heavy, real file mutation)

Point the V1 gauntlet's TARGET at this repo:

- Per-file scoped mutation prompts (App.tsx, constants.tsx, services/*).
- Every mutation lands on a branch via the pipeline, with `PipelineRun` rows
  and scars on rejection.
- Prerequisite: this repo gains a minimal verify step (tsc at minimum — the
  repo currently typechecks with exactly one error, see section 5), plus a
  memory-guarded runner (the V1 gauntlet needs ~750MB free; see V2-Loop
  `MIN_GAUNTLET_FREE_BYTES`).

## 5. Known defects (verified `bunx tsc --noEmit` on a fresh clone)

- `server.ts(416,59): error TS2741` — `GenerateVideosOperation` requires
  `_fromAPIResponse`; the `videoOps.set(op.name, { op, ownerKey })` call
  violates the SDK type. Single compile error; cosmetic in dev, blocks strict CI.
- `README.md` was gutted to one line by commit `98625bb` (this file partly
  restores the record).
- No persistence: city state lives in React state; a refresh resets the city.
  The Mayor plays forever and remembers nothing. Persistence (even localStorage
  of grid + stats) is the cheapest big win.

## 6. How to verify the play loop yourself

```bash
bun install
bunx tsc --noEmit        # expect exactly the server.ts:416 error
GEMINI_API_KEY=... bun run server.ts   # or NVIDIA_API_KEY for leg 1
# Start screen -> enable AI + Autonomous -> watch the news feed:
#   "AI Mayor Plan: <reasoning>" then "AI Mayor built <X> at (x, y)"
# Check provider provenance: GET /api/llm/status
```

## 7. Status summary

| Item | State |
|---|---|
| LLM cascade (NVIDIA -> Gemini) in game server | Shipped, verified |
| AI Mayor autonomous planning + action queue | Shipped, verified |
| Provenance on AI artifacts | Shipped, verified |
| Cost/pacing discipline (throttles, dice gate) | Shipped, verified |
| Live file mutation from inside the game | **Not implemented** (structurally impossible without substrate) |
| Rules-level genome endpoint (constants.tsx) | **Designed, not built** |
| TARGET gauntlet against this repo | **Designed, not run** |
| `server.ts:416` type error | Known, unfixed |
