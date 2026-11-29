# LOOP.md — How the Loop Was Injected into SkyMetropolis

This document records, honestly and in order, how the "loop" concept was
embedded into this game: what was tried first, why it failed, what actually
worked, and how to watch it happen.

SkyMetropolis is an isometric AI city builder (react-three-fiber, client-side
simulation) whose AI Mayor plans construction via an LLM cascade
(`server/llmRouter.ts`: NVIDIA NIM -> Gemini failover). Three layers of
"loop" now exist:

| Layer | Name | What it does | Status |
|---|---|---|---|
| 1 | AI Mayor | Autonomously plays the game (plans 3-5 builds per cycle) | pre-existing |
| 2 | Genome Loop | The game mutates **its own rules** while it runs | built here (rules-level) |
| 3 | V2-Loop Gauntlet | An external pipeline mutates the game's **source code** | wired via `main-evolution` branch (code-level) |

---

## 1. Attempt 1 — One-shot Gemini injection (failed, and why)

The first attempt asked Gemini to "input the concept of loop" into the game
in a single prompt. Result: nothing changed. The diagnosis mattered more
than the failure:

- `server.ts` was a **pure API proxy** (express -> Gemini/NVIDIA). It held
  zero game state, had no test runner, no git pipeline, and never touched
  the filesystem.
- The simulation lives entirely in the **browser** (`App.tsx`). A server-side
  prompt, however good, had nowhere to land: nothing to validate a change,
  nothing to persist it, nothing to restart the loop.
- There was no trace of the attempt afterwards: no branch, no commit, no
  scar, no log line.

**Lesson: an AI cannot loop inside a system that has no substrate to loop
in.** One-shot prompt injection mutates nothing because mutation requires
persistence, and persistence requires architecture. So we built the
substrate (Attempt 2) and pointed a real mutation pipeline at it
(Attempt 3).

## 2. Attempt 2 — The Genome Loop (rules-level, works)

The game's rules live in `constants.tsx` — the "genome":
`TICK_RATE_MS`, and the `BUILDINGS` economy table (`cost`, `popGen`,
`incomeGen` per building type). The genome loop lets the running game
propose, gate, apply, persist and display mutations to that genome —
a full self-modification cycle, every cycle:

```
PLAY -> OBSERVE -> PROPOSE -> GATE -> APPLY -> PERSIST -> OBSERVE
 ^                                                              |
 +--------------------------------------------------------------+
```

### The cycle, step by step

1. **PLAY** — the AI Mayor autonomously builds the city (client-side game
   tick, plans via `/api/llm/generate`).
2. **OBSERVE** — the client sends the sequencer a snapshot: treasury,
   population, day, building counts, computed daily income.
3. **PROPOSE** — one mutation is proposed by an "intelligence":
   - If `GEMINI_API_KEY` or `NVIDIA_API_KEY` is configured, the LLM Genome
     Sequencer proposes one bounded tweak (JSON-schema constrained), with
     full provenance (provider, model, latency).
   - If no key is configured, the built-in **instinct engine**
     (`local-heuristic-v1`) proposes policy-driven tweaks instead — housing
     subsidies when no homes stand, business stimulus when income is
     stagnant, bond-funded expansion when the treasury is rich. The game
     loops with or without API keys.
4. **GATE** — every proposal (LLM or instinct) must pass the validator:
   - **Whitelist**: only `Road.cost`, `Residential.cost/popGen`,
     `Commercial.cost/incomeGen`, `Industrial.cost/incomeGen`,
     `Park.cost/popGen`, and `TICK_RATE_MS`. Nothing else is mutable.
     (`GRID_SIZE` and `INITIAL_MONEY` are immutable — changing them would
     corrupt running saves and break the grid.)
   - **Bounds**: every field has hard min/max (e.g. `Commercial.incomeGen`
     0-80, `TICK_RATE_MS` 800-6000ms). Out-of-range values are clamped.
   - **Delta caps**: max 50% change per mutation (25% for tick rate), so
     no single proposal can wreck the economy.
   - **No-ops rejected**: proposing the current value is recorded and refused.
   - **Oscillation guard**: the instinct engine will not re-touch the same
     field twice in a row.
5. **APPLY** — accepted mutations bump the genome **revision** and go live
   immediately: clients poll `/api/genome` every 5s and overlay the genome
   onto the seed `BUILDINGS` table (`applyGenomeOverlay`). The build menu
   rewrites itself (a mutated Shop shows "+$22/day"), costs change, the
   mayor's decisions change, the tick rate can speed up or slow down mid-game.
6. **PERSIST** — the new genome is written atomically (tmp + rename) to
   `server/genome-state.json`. **The game edits its own rules file on disk
   while it runs**, and reloads it on the next boot. This file is
   gitignored: it is runtime state, not source.
7. **OBSERVE** — everything is visible: the GENOME LOOP panel in-game, a
   "GENOME SHIFT revN: ..." line in the City Feed, the server log
   (`[Genome] REV n: ...`), and the JSON file itself. Rejected proposals
   are recorded too — the gate is as observable as the mutations.

### API surface

| Endpoint | Method | Purpose |
|---|---|---|
| `/api/genome` | GET | Current genome state + last 20 mutation records + config (LLM brain vs instinct, cooldown, state file path) |
| `/api/genome/propose` | POST | Run one proposal cycle. Body: `{ stats, buildingCounts, dailyIncome }`. 45s server cooldown (429 + `retryAfterSeconds`) |
| `/api/genome/reset` | POST | Reset genome to seed defaults, wipe history, persist |

### Files added/changed

| File | Role |
|---|---|
| `server/genome.ts` (new) | The substrate: whitelist/bounds/caps, LLM proposal path, instinct engine, gate, atomic persistence, history |
| `server.ts` | Genome endpoints wired next to the LLM proxy; also fixes a latent video-operation bug (stored wrapper was passed instead of the operation, which was also the `TS2741 _fromAPIResponse` type error) |
| `services/genomeService.ts` (new) | Client polling/proposal calls + `applyGenomeOverlay` (merges server genome onto seed table, regenerates building descriptions) |
| `types.ts` | Genome types shared client-side |
| `App.tsx` | Genome polling (5s), `liveBuildings` overlay + ref, genome-driven `tickMs`, auto-loop (first proposal ~20s after start, then every 60-80s with jitter), GENOME SHIFT news lines |
| `components/UIOverlay.tsx` | GENOME LOOP panel (rev badge, engine chip, scrollable mutation history, AUTO/HOLD, EVOLVE NOW, RESET); build menu now renders the live genome |

### How to run / watch

```bash
# with keys (LLM brain): set GEMINI_API_KEY or NVIDIA_API_KEY in env
npm run dev            # or: tsx server.ts
```

- Open the game, enable the AI Advisor + Autopilot, launch.
- Watch the fuchsia **GENOME LOOP** panel (right column): first automatic
  mutation ~20s in, then every ~60-80s. Or press **EVOLVE NOW**.
- Watch the **City Feed** for `GENOME SHIFT revN` lines.
- Watch the server log for `[Genome] REV n: Target.field from -> to (brain)`.
- Watch `server/genome-state.json` change on disk — this is the game
  editing its own files, live.
- Press **RESET** any time to return to the seed genome.

Verified end-to-end: `tsc --noEmit` clean; proposal -> gate -> apply ->
persist (rev 1: `Residential.cost 100 -> 88`, "No homes standing. Housing
subsidy enacted."); rapid second proposal correctly 429-cooldown-blocked;
reset restores seed; browser click on EVOLVE NOW renders the mutation
live in the panel and the City Feed.

## 3. Attempt 3 — Code-level evolution (V2-Loop gauntlet)

Layer 2 mutates the game's rules. Layer 3 mutates the game's **code**. The
separate V2-Loop repository runs a 6-stage gauntlet pipeline (pick -> AST
analysis -> scoped mutation -> verify -> tribunal -> AST quality gate) that
would land survivors on this repo's `main-evolution` branch — never on the
target branch.

**Three live runs were fired at this repo (2026-11-29). Honest results:**

| Run | Target | Outcome | Detail |
|---|---|---|---|
| #1 | `components/IsoMap.tsx` (32.7KB, 167 magic numbers) | REJECTED | sanitizer clean, tribunal APPROVED, AST structural score 75 — below the gate |
| #2 | `server/llmRouter.ts` | REJECTED | `AST_STRUCTURAL_DRIFT` — postmortem scar recorded (attempt #1) |
| #3 | `server/geminiDirect.ts` | REJECTED | `AST_SYMBOL_DROPPED` — postmortem scar recorded (attempt #1) |

All three runs are persisted as PipelineRun rows; runs #2 and #3 recorded
postmortem scars keyed to repo+branch+file, so the next generation of
attempts against those files inherits the constraints. No rejected mutation
was pushed anywhere — the gates refused to land them, which is the gates
working correctly, not the loop failing.

**Status: the code-level loop is mechanically proven end-to-end**
(pick ranked 13 files, scanned 8, chose by score; run executed the full
6-stage chain in ~30-45s per file; finish handled push-on-completed and
scar-on-rejection correctly). What has not happened yet is a mutation
clearing the AST quality bar on this codebase. The mutator's refactors of
SkyMetropolis code keep tripping the structural gates (drift, dropped
symbols, magic-number-heavy files scoring low) — the strictest component
of the gauntlet. Until a mutant survives, the source of the game stays
exactly as committed; the rules-level genome loop (Attempt 2) is the layer
that demonstrably changes the running game today.

## 4. Safety rails (summary)

- Whitelist + hard bounds + per-mutation delta caps (gate cannot be
  proposed around — instincts and LLMs pass through the same validator).
- 45s sequencer cooldown; client auto-loop additionally paces itself
  (60-80s, jittered) and only runs when the AI Advisor is enabled and the
  city is past day 1.
- Atomic file writes; malformed state files fall back to the seed genome.
- History is bounded (100) and records every outcome: applied, rejected,
  skipped. Nothing mutates silently.
- RESET endpoint returns the genome to the immutable seed
  (`constants.tsx` values) at any time.

## 5. The one-line answer

The loop was not prompted into the game — it was **architected** into it:
a sequencer that observes the city, proposes bounded mutations to the
game's own rules file, gates them, applies them live, persists them to
disk, and shows every step in the UI. The city now plays itself, and it
now writes itself.
