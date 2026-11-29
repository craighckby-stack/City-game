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
const MIN_EVOLVE_INTERVAL_MS = 8_000;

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
  "world.tickRateMs": 2000,
  "world.maxPopPerHouse": 50,
  "world.taxPerPop": 0,
  "world.buildingScale": 100,
  "world.buildingTwist": 0,
  "world.archStyle": 0,
  "world.sunHour": 13,
  "world.biomeHue": 0,
  "world.buildingHue": 0,
  "world.neonGlow": 20,
  "world.terrainRelief": 100,
  "world.citizenScale": 100,
  "world.citizenSpeed": 100,
  "world.citizenShape": 0,
  "world.carScale": 100,
  "world.birdScale": 100,
  "world.cloudScale": 100,
  "world.densityBoost": 100,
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
  { key: "world.tickRateMs", label: "Simulation tick interval", min: 600, max: 3500, unit: "ms" },
  { key: "world.maxPopPerHouse", label: "House population cap", min: 15, max: 150, unit: "ppl" },
  { key: "world.taxPerPop", label: "Civic tax/subsidy per 10 citizens", min: -20, max: 50, unit: "$" },
  { key: "world.buildingScale", label: "3D building height scale", min: 60, max: 200, unit: "%" },
  { key: "world.buildingTwist", label: "3D building twist angle", min: -45, max: 45, unit: "deg" },
  { key: "world.archStyle", label: "Architecture shape (0=Classic, 1=Sci-Fi Domes, 2=Crystal Pyramids, 3=Floating Islands)", min: 0, max: 3, unit: "" },
  { key: "world.sunHour", label: "Sky sun hour (5=dawn, 13=noon, 18=sunset, 20=night)", min: 5, max: 21, unit: "hr" },
  { key: "world.biomeHue", label: "Terrain, grass, trees & ocean hue shift", min: -180, max: 180, unit: "deg" },
  { key: "world.buildingHue", label: "Building, car & citizen color hue shift", min: -180, max: 180, unit: "deg" },
  { key: "world.neonGlow", label: "Window & neon emissive glow", min: 0, max: 200, unit: "%" },
  { key: "world.terrainRelief", label: "Terrain elevation relief", min: 0, max: 300, unit: "%" },
  { key: "world.citizenScale", label: "Citizen character size", min: 50, max: 350, unit: "%" },
  { key: "world.citizenSpeed", label: "Citizen & vehicle movement speed", min: 50, max: 300, unit: "%" },
  { key: "world.citizenShape", label: "Citizen character shape (0=Blocky, 1=Spheres, 2=Cones)", min: 0, max: 2, unit: "" },
  { key: "world.carScale", label: "Vehicle size", min: 50, max: 250, unit: "%" },
  { key: "world.birdScale", label: "Bird size", min: 50, max: 300, unit: "%" },
  { key: "world.cloudScale", label: "Cloud size", min: 40, max: 250, unit: "%" },
  { key: "world.densityBoost", label: "Traffic & citizen spawn density", min: 50, max: 200, unit: "%" },
];

// Gemini-style schema (uppercase Type literals). The NVIDIA leg converts via
// toStandardJsonSchema; the Gemini leg consumes this shape directly.
const GENOME_PROPOSAL_SCHEMA = {
  type: "OBJECT",
  properties: {
    reasoning: { type: "STRING", description: "One or two sentences: why these mutations, what visual + gameplay transformation they create." },
    mutations: {
      type: "ARRAY",
      description: "2 to 4 mutations spanning economy (buildings.*, world.taxPerPop, world.tickRateMs), 3D shapes/characters (world.archStyle, world.buildingScale, world.buildingTwist, world.citizenScale, world.citizenShape, world.carScale, world.birdScale), and colors/lighting (world.buildingHue, world.biomeHue, world.neonGlow, world.sunHour, world.terrainRelief). Each key must be copied exactly from the genome table.",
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

const SHAPE_AND_CHAR_KEYS = new Set([
  "world.archStyle",
  "world.buildingScale",
  "world.buildingTwist",
  "world.citizenScale",
  "world.citizenShape",
  "world.citizenSpeed",
  "world.carScale",
  "world.birdScale",
]);

const COLOR_AND_WORLD_KEYS = new Set([
  "world.buildingHue",
  "world.biomeHue",
  "world.neonGlow",
  "world.sunHour",
  "world.terrainRelief",
  "world.cloudScale",
  "world.densityBoost",
]);

function pickVisualMutation(keyPool: Set<string>): { rule: GenomeRuleDef; next: number; cur: number } | null {
  const pool = RULES.filter((r) => keyPool.has(r.key));
  if (pool.length === 0) return null;
  const rule = pickRandom(pool);
  const cur = slot.genome[rule.key];

  if (rule.key === "world.archStyle" || rule.key === "world.citizenShape") {
    const choices: number[] = [];
    for (let v = rule.min; v <= rule.max; v++) {
      if (v !== cur) choices.push(v);
    }
    const next = choices.length > 0 ? pickRandom(choices) : cur;
    return { rule, next, cur };
  }

  let step: number;
  if (rule.key === "world.sunHour") {
    step = pickRandom([3, 4, 5]);
  } else if (rule.key === "world.biomeHue" || rule.key === "world.buildingHue") {
    step = pickRandom([45, 75, 110]);
  } else if (rule.key === "world.buildingTwist") {
    step = pickRandom([15, 25, 35]);
  } else {
    step = Math.max(15, Math.round((rule.max - rule.min) * (0.25 + Math.random() * 0.25)));
  }

  const dir: -1 | 1 = cur >= rule.max ? -1 : cur <= rule.min ? 1 : (Math.random() < 0.5 ? -1 : 1);
  let next = clampInt(cur + step * dir, rule.min, rule.max);
  if (next === cur) {
    next = clampInt(cur + (cur < rule.max ? step : -step), rule.min, rule.max);
  }
  return { rule, next, cur };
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
      {
        rule: RULES.find((r) => r.key === "world.taxPerPop")!,
        dir: 1,
        why: "treasury is starved, so the loop raises civic taxes",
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
    magnitude = 0.15 + Math.random() * 0.2;
    candidates = RULES.filter(
      (r) =>
        (r.key.startsWith("buildings.") && r.key !== "buildings.Residential.incomeGen") ||
        r.key === "world.taxPerPop" ||
        r.key === "world.tickRateMs"
    ).map((rule) => ({
      rule,
      dir: (Math.random() < 0.5 ? -1 : 1) as -1 | 1,
      why: "open-ended probe to keep the economy shifting",
    }));
  }

  const pick = pickRandom(candidates);
  const current = slot.genome[pick.rule.key];
  let proposed = pick.rule.key === "world.taxPerPop"
    ? clampInt(current + 8 * pick.dir, pick.rule.min, pick.rule.max)
    : nudge(current, pick.rule.min, pick.rule.max, magnitude, pick.dir);
  if (proposed === current) {
    proposed = clampInt(current + (current < pick.rule.max ? 1 : -1), pick.rule.min, pick.rule.max);
  }
  const verb = proposed > current ? "raised" : proposed < current ? "lowered" : "held";

  const mutations: ProposalMutation[] = [{ key: pick.rule.key, value: proposed }];
  const extraNotes: string[] = [];

  // Always mutate at least one shape/character trait AND one color/lighting/terrain trait
  const shapeMut = pickVisualMutation(SHAPE_AND_CHAR_KEYS);
  if (shapeMut && shapeMut.next !== shapeMut.cur) {
    mutations.push({ key: shapeMut.rule.key, value: shapeMut.next });
    extraNotes.push(`${shapeMut.rule.label}: ${shapeMut.cur} -> ${shapeMut.next}`);
  }

  const colorMut = pickVisualMutation(COLOR_AND_WORLD_KEYS);
  if (colorMut && colorMut.next !== colorMut.cur) {
    mutations.push({ key: colorMut.rule.key, value: colorMut.next });
    extraNotes.push(`${colorMut.rule.label}: ${colorMut.cur} -> ${colorMut.next}`);
  }

  return {
    reasoning: `Heuristic evolution (run ${slot.runCount + 1}): ${pick.why}. ${pick.rule.label} ${verb} ${current} -> ${proposed}${extraNotes.length ? `; ${extraNotes.join("; ")}` : ""}.`,
    mutations,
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

Propose 2-4 bold integer mutations from the genome table so the player immediately sees and feels the world evolve:
1) Include at least one 3D SHAPE or CHARACTER/VEHICLE mutation (world.archStyle [0=Classic,1=Sci-Fi Domes,2=Crystal Pyramids,3=Floating Islands], world.buildingScale, world.buildingTwist, world.citizenScale, world.citizenShape [0=Blocky,1=Spheres,2=Cones], world.citizenSpeed, world.carScale, world.birdScale).
2) Include at least one COLOR, LIGHTING, or TERRAIN mutation (world.buildingHue, world.biomeHue, world.neonGlow, world.sunHour, world.terrainRelief, world.cloudScale).
3) Optionally include an economy/pacing rule (buildings.*, world.taxPerPop, world.tickRateMs, world.maxPopPerHouse).
Make visual jumps noticeable (e.g., shift hues by 35-120 deg, switch archStyle or citizenShape, scale characters/buildings by 30%+). Never propose a value equal to the current value. Respect hard bounds exactly and do not repeat your last mutation. Respond ONLY with JSON matching the schema.`;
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
          if (clamped === slot.genome[m.key]) {
            rejected.push(`${m.key}=${clamped} rejected (unchanged no-op)`);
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
