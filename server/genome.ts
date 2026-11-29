/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * Genome Loop: rules-level mutation engine for SkyMetropolis.
 *
 * The game's economic constants (the "genome" — build costs, pop/day,
 * income/day per building type) are exposed as a live, bounded substrate.
 * Each evolution cycle asks the game's own LLM chain to propose 1-3 integer
 * mutations given city stats + mutation history; the server validates every
 * proposal against hard bounds, applies the valid ones, persists them to
 * genome-state.json, and records a ledger entry. A heuristic leg guarantees
 * the loop still runs when no LLM keys are configured (provenance says so).
 */
import fs from "fs";
import path from "path";
import { completeWithLlmChain } from "./llmRouter";
import type { GenomeMutationEntry, GenomeSnapshot } from "../types";

interface GenomeRuleDef {
  key: string;
  label: string;
  min: number;
  max: number;
  unit: string; // "$" for costs/income, "ppl" for popGen
}

interface ProposalMutation {
  key: string;
  value: number;
  note?: string;
}

const STATE_PATH = path.join(process.cwd(), "genome-state.json");
const LEDGER_CAP = 40;
const MIN_EVOLVE_INTERVAL_MS = 15_000;

// Defaults mirror constants.tsx (kept inline so the server never imports UI code)
const DEFAULT_GENOME: Record<string, number> = {
  "buildings.Road.cost": 10,
  "buildings.Residential.cost": 100,
  "buildings.Residential.popGen": 5,
  "buildings.Residential.incomeGen": 0,
  "buildings.Commercial.cost": 200,
  "buildings.Commercial.popGen": 0,
  "buildings.Commercial.incomeGen": 15,
  "buildings.Industrial.cost": 400,
  "buildings.Industrial.popGen": 0,
  "buildings.Industrial.incomeGen": 40,
  "buildings.Park.cost": 50,
  "buildings.Park.popGen": 1,
  "buildings.Park.incomeGen": 0,
};

const RULES: GenomeRuleDef[] = [
  { key: "buildings.Road.cost", label: "Road cost", min: 5, max: 60, unit: "$" },
  { key: "buildings.Residential.cost", label: "House cost", min: 40, max: 400, unit: "$" },
  { key: "buildings.Residential.popGen", label: "House pop/day", min: 1, max: 20, unit: "ppl" },
  { key: "buildings.Residential.incomeGen", label: "House income/day", min: 0, max: 20, unit: "$" },
  { key: "buildings.Commercial.cost", label: "Shop cost", min: 80, max: 800, unit: "$" },
  { key: "buildings.Commercial.popGen", label: "Shop pop/day", min: 0, max: 10, unit: "ppl" },
  { key: "buildings.Commercial.incomeGen", label: "Shop income/day", min: 1, max: 80, unit: "$" },
  { key: "buildings.Industrial.cost", label: "Factory cost", min: 100, max: 1200, unit: "$" },
  { key: "buildings.Industrial.popGen", label: "Factory pop/day", min: 0, max: 10, unit: "ppl" },
  { key: "buildings.Industrial.incomeGen", label: "Factory income/day", min: 5, max: 150, unit: "$" },
  { key: "buildings.Park.cost", label: "Park cost", min: 10, max: 200, unit: "$" },
  { key: "buildings.Park.popGen", label: "Park pop/day", min: 0, max: 10, unit: "ppl" },
  { key: "buildings.Park.incomeGen", label: "Park income/day", min: 0, max: 20, unit: "$" },
];

// Gemini-style schema (uppercase Type literals). The NVIDIA leg converts via
// toStandardJsonSchema; the Gemini leg consumes this shape directly.
const GENOME_PROPOSAL_SCHEMA = {
  type: "OBJECT",
  properties: {
    reasoning: { type: "STRING", description: "One or two sentences: why these mutations, what behaviour you expect from the AI Mayor." },
    mutations: {
      type: "ARRAY",
      description: "1 to 3 mutations. Each key must be copied exactly from the genome table.",
      items: {
        type: "OBJECT",
        properties: {
          key: { type: "STRING" },
          value: { type: "INTEGER", description: "New integer value, strictly inside the allowed [min..max] range." },
          note: { type: "STRING", description: "Short note for this specific mutation." },
        },
        required: ["key", "value"],
      },
    },
  },
  required: ["reasoning", "mutations"],
};

const __genomeSlot = globalThis as unknown as {
  __genomeLoopShared?: {
    genome: Record<string, number>;
    ledger: GenomeMutationEntry[];
    runCount: number;
    lastError: string | null;
    lastEvolveAt: number;
    evolving: boolean;
  };
};

if (!__genomeSlot.__genomeLoopShared) {
  const slot = {
    genome: { ...DEFAULT_GENOME },
    ledger: [] as GenomeMutationEntry[],
    runCount: 0,
    lastError: null as string | null,
    lastEvolveAt: 0,
    evolving: false,
  };

  // Restore persisted mutations from a previous run (best-effort)
  try {
    const raw = fs.readFileSync(STATE_PATH, "utf8");
    const parsed = JSON.parse(raw);
    if (parsed && typeof parsed === "object") {
      if (parsed.genome && typeof parsed.genome === "object") {
        for (const [k, v] of Object.entries(parsed.genome)) {
          if (k in slot.genome && typeof v === "number" && Number.isFinite(v)) {
            slot.genome[k] = Math.round(v);
          }
        }
      }
      if (Array.isArray(parsed.ledger)) {
        slot.ledger = parsed.ledger.slice(-LEDGER_CAP);
      }
      if (typeof parsed.runCount === "number" && parsed.runCount > 0) {
        slot.runCount = Math.floor(parsed.runCount);
      }
    }
  } catch {
    // No state file yet — defaults apply.
  }

  __genomeSlot.__genomeLoopShared = slot;
}

const slot = __genomeSlot.__genomeLoopShared!;

function clampToRule(key: string, value: number): number | null {
  const rule = RULES.find((r) => r.key === key);
  if (!rule) return null;
  const v = Math.round(value);
  if (!Number.isFinite(v) || v < rule.min || v > rule.max) return null;
  return v;
}

function persistState(): void {
  try {
    fs.writeFileSync(
      STATE_PATH,
      JSON.stringify({ genome: slot.genome, ledger: slot.ledger, runCount: slot.runCount }, null, 2)
    );
  } catch {
    // Read-only filesystem — the loop still works, just loses cross-restart persistence.
  }
}

function clampInt(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(v)));
}

function pickRandom<T>(arr: T[]): T {
  return arr[Math.floor(Math.random() * arr.length)];
}

function nudge(value: number, min: number, max: number, magnitude: number, dir?: -1 | 1): number {
  const d = dir ?? (Math.random() < 0.5 ? -1 : 1);
  const delta = Math.max(1, Math.round(value * magnitude)) * d;
  return clampInt(value + delta, min, max);
}

function economyContext(buildingCounts: Record<string, number>): {
  incomePerDay: number;
  popPerDay: number;
} {
  let incomePerDay = 0;
  let popPerDay = 0;
  for (const [type, count] of Object.entries(buildingCounts)) {
    const inc = slot.genome[`buildings.${type}.incomeGen`];
    const pop = slot.genome[`buildings.${type}.popGen`];
    if (typeof inc === "number") incomePerDay += inc * count;
    if (typeof pop === "number") popPerDay += pop * count;
  }
  return { incomePerDay, popPerDay };
}

// Deterministic-ish fallback so the loop runs even with zero API keys.
// Every branch pairs an intent with a matching mutation direction, so the
// recorded reasoning always matches the applied change.
function heuristicProposal(ctx: {
  stats: { day: number; money: number; population: number };
  buildingCounts: Record<string, number>;
}): { reasoning: string; mutations: ProposalMutation[] } {
  const { incomePerDay, popPerDay } = economyContext(ctx.buildingCounts);
  type Candidate = { rule: GenomeRuleDef; dir: -1 | 1; why: string };
  let candidates: Candidate[];
  let magnitude: number;

  if (ctx.stats.money < 200 && ctx.stats.day > 5) {
    magnitude = 0.15 + Math.random() * 0.15;
    candidates = [
      {
        rule: RULES.find((r) => r.key === "buildings.Commercial.incomeGen")!,
        dir: 1,
        why: "treasury is starved, so the loop boosts shop income",
      },
      {
        rule: RULES.find((r) => r.key === "buildings.Residential.cost")!,
        dir: -1,
        why: "treasury is starved, so the loop cheapens housing",
      },
    ];
  } else if (incomePerDay > 120) {
    magnitude = 0.1 + Math.random() * 0.15;
    candidates = [
      {
        rule: RULES.find((r) => r.key === "buildings.Industrial.cost")!,
        dir: 1,
        why: "income is snowballing, so the loop taxes growth by raising factory costs",
      },
      {
        rule: RULES.find((r) => r.key === "buildings.Commercial.cost")!,
        dir: 1,
        why: "income is snowballing, so the loop taxes growth by raising shop costs",
      },
    ];
  } else if (popPerDay < 2 && ctx.stats.day > 5) {
    magnitude = 0.15 + Math.random() * 0.2;
    candidates = [
      {
        rule: RULES.find((r) => r.key === "buildings.Residential.popGen")!,
        dir: 1,
        why: "population growth is stalling, so the loop boosts housing throughput",
      },
      {
        rule: RULES.find((r) => r.key === "buildings.Residential.cost")!,
        dir: -1,
        why: "population growth is stalling, so the loop cheapens housing",
      },
    ];
  } else {
    magnitude = 0.1 + Math.random() * 0.2;
    candidates = RULES.filter((r) => r.key !== "buildings.Residential.incomeGen").map((rule) => ({
      rule,
      dir: (Math.random() < 0.5 ? -1 : 1) as -1 | 1,
      why: "open-ended probe to keep the simulation unpredictable",
    }));
  }

  const pick = pickRandom(candidates);
  const current = slot.genome[pick.rule.key];
  const proposed = nudge(current, pick.rule.min, pick.rule.max, magnitude, pick.dir);
  const verb = proposed > current ? "raised" : proposed < current ? "lowered" : "held";
  return {
    reasoning: `Heuristic probe (run ${slot.runCount + 1}): ${pick.why}. ${pick.rule.label} ${verb} ${current} -> ${proposed}.`,
    mutations: [{ key: pick.rule.key, value: proposed }],
  };
}

function parseProposal(raw: string): { reasoning?: string; mutations?: ProposalMutation[] } | null {
  const t = raw.trim();
  const fence = t.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const body = fence && fence[1] ? fence[1].trim() : t;
  const objMatch = body.match(/\{[\s\S]*\}/);
  if (!objMatch) return null;
  try {
    return JSON.parse(objMatch[0]);
  } catch {
    return null;
  }
}

function buildUserPrompt(ctx: {
  stats: { day: number; money: number; population: number };
  buildingCounts: Record<string, number>;
}): string {
  const genomeLines = RULES.map(
    (r) => `  ${r.key} = ${slot.genome[r.key]} [${r.min}..${r.max}] (${r.label})`
  ).join("\n");
  const recent = slot.ledger
    .slice(-5)
    .map((e) => `  run#${e.run} (${e.leg}): ${e.mutations.map((m) => `${m.key} ${m.from}->${m.to}`).join(", ")} -- ${e.reasoning.slice(0, 120)}`)
    .join("\n");

  return `
Genome table (key = current value [allowed min..max] (label)):
${genomeLines || "  (defaults)"}

City status:
  Day: ${ctx.stats.day}
  Treasury: $${ctx.stats.money}
  Population: ${ctx.stats.population}
  Building counts: ${JSON.stringify(ctx.buildingCounts)}

Recent mutation history (oldest first):
${recent || "  (none yet)"}

Propose 1-3 integer mutations from the genome table that make the city simulation
more interesting for the AI Mayor playing it (e.g. cheaper houses -> housing boom,
pricier factories -> the Mayor diversifies). Respect hard bounds exactly. Do not
repeat your last mutation. Respond ONLY with JSON matching the schema.`;
}

export function getGenomeSnapshot(): GenomeSnapshot {
  const bounds: GenomeSnapshot["bounds"] = {};
  for (const r of RULES) {
    bounds[r.key] = { min: r.min, max: r.max, label: r.label, unit: r.unit };
  }
  return {
    genome: { ...slot.genome },
    bounds,
    ledger: [...slot.ledger],
    runCount: slot.runCount,
    lastError: slot.lastError,
  };
}

export function resetGenome(): GenomeSnapshot {
  slot.genome = { ...DEFAULT_GENOME };
  slot.ledger = [];
  slot.runCount = 0;
  slot.lastError = null;
  persistState();
  return getGenomeSnapshot();
}

export async function evolveGenome(input: {
  stats: { day: number; money: number; population: number };
  buildingCounts: Record<string, number>;
  provider?: string;
  nvidiaModel?: string;
  geminiModel?: string;
}): Promise<{
  applied: boolean;
  entry?: GenomeMutationEntry;
  snapshot: GenomeSnapshot;
  message?: string;
}> {
  const now = Date.now();
  if (slot.evolving) {
    return { applied: false, snapshot: getGenomeSnapshot(), message: "Evolution already in progress." };
  }
  if (now - slot.lastEvolveAt < MIN_EVOLVE_INTERVAL_MS) {
    const waitSec = Math.ceil((MIN_EVOLVE_INTERVAL_MS - (now - slot.lastEvolveAt)) / 1000);
    return { applied: false, snapshot: getGenomeSnapshot(), message: `Genome cooldown active (${waitSec}s).` };
  }

  slot.evolving = true;
  slot.lastEvolveAt = now;

  try {
    const userPrompt = buildUserPrompt(input);
    const systemPrompt =
      "You are the Genome Loop of SkyMetropolis: a rule-mutation engine that tweaks the " +
      "game's economic constants to keep the autonomous city simulation evolving and interesting. " +
      "You mutate within hard bounds and never repeat the previous mutation. Respond ONLY with JSON.";

    const providerMode = input.provider === "nvidia" || input.provider === "gemini" ? input.provider : "auto";
    let entry: GenomeMutationEntry | null = null;
    let legError: string | null = null;

    // --- Leg 1: the game's own LLM chain ---
    try {
      const res = await completeWithLlmChain({
        provider: providerMode,
        nvidiaModel: input.nvidiaModel,
        geminiModel: input.geminiModel,
        systemPrompt,
        userPrompt,
        responseSchema: GENOME_PROPOSAL_SCHEMA,
        temperature: 0.7,
      });

      if (res.ok) {
        const proposal = parseProposal(res.data.text);
        const validMutations: ProposalMutation[] = [];
        const rejected: string[] = [];
        const seen = new Set<string>();

        for (const m of Array.isArray(proposal?.mutations) ? proposal!.mutations! : []) {
          if (!m || typeof m.key !== "string") {
            rejected.push(`invalid entry: ${JSON.stringify(m)}`);
            continue;
          }
          if (seen.has(m.key)) {
            rejected.push(`duplicate key: ${m.key}`);
            continue;
          }
          seen.add(m.key);
          const clamped = clampToRule(m.key, Number(m.value));
          if (clamped === null) {
            rejected.push(
              `${m.key}=${String(m.value)} rejected (unknown key or out of bounds)`
            );
            continue;
          }
          validMutations.push({ key: m.key, value: clamped, note: typeof m.note === "string" ? m.note.slice(0, 140) : undefined });
        }

        if (validMutations.length > 0) {
          entry = {
            run: slot.runCount + 1,
            ts: new Date().toISOString(),
            leg: res.data.providerUsed,
            model: res.data.modelUsed,
            latencyMs: res.data.latencyMs,
            reasoning: String(proposal?.reasoning || "LLM genome proposal.").slice(0, 300),
            mutations: validMutations.map((m) => ({
              key: m.key,
              from: slot.genome[m.key],
              to: m.value,
              note: m.note,
            })),
            rejected: rejected.length > 0 ? rejected : undefined,
          };
        } else {
          legError = `LLM proposal fully rejected (${rejected.join("; ").slice(0, 200)})`;
        }
      } else {
        const errRes = res as { ok: false; status: number; error: string; retryAfterSeconds?: number };
        legError = `LLM chain failed: ${errRes.error.slice(0, 160)}`;
      }
    } catch (err: any) {
      legError = `LLM chain threw: ${String(err?.message || err).slice(0, 160)}`;
    }

    // --- Leg 2: heuristic fallback (always available, clearly labeled) ---
    if (!entry) {
      const proposal = heuristicProposal({ stats: input.stats, buildingCounts: input.buildingCounts });
      entry = {
        run: slot.runCount + 1,
        ts: new Date().toISOString(),
        leg: "heuristic",
        model: "builtin-heuristic-v1",
        latencyMs: 0,
        reasoning: proposal.reasoning,
        mutations: proposal.mutations.map((m) => ({
          key: m.key,
          from: slot.genome[m.key],
          to: m.value,
          note: m.note,
        })),
      };
      if (legError) slot.lastError = legError;
    } else {
      slot.lastError = null;
    }

    // --- Apply ---
    for (const m of entry.mutations) {
      slot.genome[m.key] = m.to;
    }
    slot.runCount = entry.run;
    slot.ledger = [...slot.ledger, entry].slice(-LEDGER_CAP);
    persistState();

    return { applied: true, entry, snapshot: getGenomeSnapshot() };
  } finally {
    slot.evolving = false;
  }
}
