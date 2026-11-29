/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GENOME LOOP — rules-level self-modification substrate for SkyMetropolis.
 *
 * The "loop" concept, embedded in the game itself:
 *   1. PLAY   — the AI Mayor autonomously builds the city (client-side, via /api/llm/generate).
 *   2. OBSERVE — the genome sequencer watches treasury, population, income and
 *                building counts every cycle.
 *   3. MUTATE — an intelligence (LLM mayor, or the keyless "instinct" engine)
 *                proposes ONE bounded tweak to the game's own rules
 *                (the economy genome: building costs, yields, tick rate).
 *   4. GATE   — every proposal passes a whitelist + bounds + delta-cap validator
 *                before it can touch the genome. Rejections are recorded too.
 *   5. APPLY  — accepted mutations go live immediately (clients poll and
 *                overlay them onto the base BUILDINGS table) and are persisted
 *                atomically to server/genome-state.json, i.e. the game edits
 *                its own rules file on disk while it runs.
 *
 * constants.tsx remains the immutable seed genome; this module is the mutable
 * overlay layer that sits on top of it.
 */
import fs from "fs";
import path from "path";
import { completeWithLlmChain, getLlmStatusSnapshot } from "./llmRouter";

// ---------------------------------------------------------------------------
// Types
// ---------------------------------------------------------------------------

export type GenomeBuildingKey = "Road" | "Residential" | "Commercial" | "Industrial" | "Park";

export interface GenomeBuildingValues {
  cost: number;
  popGen: number;
  incomeGen: number;
}

export interface GenomeState {
  version: 1;
  revision: number;
  updatedAt: string;
  tickRateMs: number;
  buildings: Record<GenomeBuildingKey, GenomeBuildingValues>;
}

export interface GenomeMutationRecord {
  id: string;
  ts: string;
  target: string;
  field: string;
  from: number;
  to: number;
  reason: string;
  status: "applied" | "rejected" | "skipped";
  rejectReason?: string;
  providerUsed: string;
  modelUsed: string;
  latencyMs: number;
}

export interface GenomeStatsInput {
  money: number;
  population: number;
  day: number;
  buildingCounts: Record<string, number>;
  dailyIncome: number;
}

export type GenomeProposalResult =
  | { status: "cooldown"; error: string; retryAfterSeconds: number }
  | {
      status: "applied" | "rejected" | "skipped";
      record: GenomeMutationRecord;
      state: GenomeState;
      history: GenomeMutationRecord[];
      fileWritten: boolean;
    };

// ---------------------------------------------------------------------------
// Whitelist, bounds and delta caps — the gate that mutations cannot bypass.
// ---------------------------------------------------------------------------

const TICK_MIN = 800;
const TICK_MAX = 6000;

const FIELD_BOUNDS: Record<string, { min: number; max: number }> = {
  "TICK_RATE_MS": { min: TICK_MIN, max: TICK_MAX },
  "Road.cost": { min: 5, max: 50 },
  "Residential.cost": { min: 40, max: 400 },
  "Residential.popGen": { min: 0, max: 20 },
  "Commercial.cost": { min: 80, max: 800 },
  "Commercial.incomeGen": { min: 0, max: 80 },
  "Industrial.cost": { min: 150, max: 1600 },
  "Industrial.incomeGen": { min: 0, max: 200 },
  "Park.cost": { min: 10, max: 200 },
  "Park.popGen": { min: 0, max: 5 },
};

const RELATIVE_DELTA_CAPS: Record<string, number> = {
  "TICK_RATE_MS": 0.25,
  "cost": 0.5,
  "popGen": 0.5,
  "incomeGen": 0.5,
};

const MUTABLE_FIELDS: Record<GenomeBuildingKey, string[]> = {
  Road: ["cost"],
  Residential: ["cost", "popGen"],
  Commercial: ["cost", "incomeGen"],
  Industrial: ["cost", "incomeGen"],
  Park: ["cost", "popGen"],
};

const BUILDING_KEYS: GenomeBuildingKey[] = ["Road", "Residential", "Commercial", "Industrial", "Park"];

// ---------------------------------------------------------------------------
// Seed genome — mirrors constants.tsx (kept in sync manually by design:
// constants.tsx is the immutable seed, this file is the mutable overlay).
// ---------------------------------------------------------------------------

function defaultGenome(): GenomeState {
  return {
    version: 1,
    revision: 0,
    updatedAt: new Date().toISOString(),
    tickRateMs: 2000,
    buildings: {
      Road: { cost: 10, popGen: 0, incomeGen: 0 },
      Residential: { cost: 100, popGen: 5, incomeGen: 0 },
      Commercial: { cost: 200, popGen: 0, incomeGen: 15 },
      Industrial: { cost: 400, popGen: 0, incomeGen: 40 },
      Park: { cost: 50, popGen: 1, incomeGen: 0 },
    },
  };
}

function clampToBound(key: string, value: number): number {
  const b = FIELD_BOUNDS[key];
  if (!b) return value;
  return Math.min(b.max, Math.max(b.min, value));
}

function sanitizeGenome(raw: any): GenomeState | null {
  try {
    if (!raw || typeof raw !== "object" || raw.version !== 1) return null;
    const base = defaultGenome();
    const tick = Number(raw.tickRateMs);
    const state: GenomeState = {
      version: 1,
      revision: Number.isFinite(raw.revision) ? Math.max(0, Math.floor(raw.revision)) : 0,
      updatedAt: typeof raw.updatedAt === "string" ? raw.updatedAt : new Date().toISOString(),
      tickRateMs: Number.isFinite(tick) ? clampToBound("TICK_RATE_MS", Math.round(tick)) : base.tickRateMs,
      buildings: {} as Record<GenomeBuildingKey, GenomeBuildingValues>,
    };
    for (const key of BUILDING_KEYS) {
      const rawB = raw.buildings?.[key] || {};
      const def = base.buildings[key];
      const values: GenomeBuildingValues = {
        cost: Number.isFinite(Number(rawB.cost)) ? Math.round(Number(rawB.cost)) : def.cost,
        popGen: Number.isFinite(Number(rawB.popGen)) ? Math.round(Number(rawB.popGen)) : def.popGen,
        incomeGen: Number.isFinite(Number(rawB.incomeGen)) ? Math.round(Number(rawB.incomeGen)) : def.incomeGen,
      };
      for (const field of MUTABLE_FIELDS[key]) {
        const k = `${key}.${field}`;
        values[field as keyof GenomeBuildingValues] = clampToBound(k, values[field as keyof GenomeBuildingValues]) as never;
      }
      state.buildings[key] = values;
    }
    return state;
  } catch {
    return null;
  }
}

// ---------------------------------------------------------------------------
// Persistence — the game edits its own rules file on disk, atomically.
// ---------------------------------------------------------------------------

const GENOME_STATE_FILE = path.join(process.cwd(), "server", "genome-state.json");
const HISTORY_LIMIT = 100;
const PROPOSAL_COOLDOWN_MS = 45_000;

let genomeState: GenomeState = loadGenomeState() ?? defaultGenome();
let genomeHistory: GenomeMutationRecord[] = [];
let lastProposalAt = 0;

function loadGenomeState(): GenomeState | null {
  try {
    if (!fs.existsSync(GENOME_STATE_FILE)) return null;
    const raw = JSON.parse(fs.readFileSync(GENOME_STATE_FILE, "utf8"));
    const state = sanitizeGenome(raw);
    if (state) {
      console.log(`[Genome] Loaded genome state rev ${state.revision} from ${GENOME_STATE_FILE}`);
    }
    return state;
  } catch (err) {
    console.warn("[Genome] Failed to load genome state, using seed genome:", err);
    return null;
  }
}

function persistGenomeState(): boolean {
  try {
    const tmp = `${GENOME_STATE_FILE}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ ...genomeState, updatedAt: new Date().toISOString() }, null, 2), "utf8");
    fs.renameSync(tmp, GENOME_STATE_FILE);
    return true;
  } catch (err) {
    console.warn("[Genome] Failed to persist genome state:", err);
    return false;
  }
}

function pushHistory(record: GenomeMutationRecord): void {
  genomeHistory.push(record);
  if (genomeHistory.length > HISTORY_LIMIT) {
    genomeHistory = genomeHistory.slice(-HISTORY_LIMIT);
  }
}

// ---------------------------------------------------------------------------
// Snapshot access
// ---------------------------------------------------------------------------

export function getGenomeSnapshot() {
  const llmSnap = getLlmStatusSnapshot();
  return {
    state: genomeState,
    history: genomeHistory.slice(-20).reverse(),
    config: {
      llmConfigured: Boolean(llmSnap.nvidia.configured || llmSnap.gemini.configured),
      cooldownRemainingMs: Math.max(0, lastProposalAt + PROPOSAL_COOLDOWN_MS - Date.now()),
      stateFile: path.relative(process.cwd(), GENOME_STATE_FILE),
    },
  };
}

export function resetGenome() {
  genomeState = defaultGenome();
  genomeHistory = [];
  const fileWritten = persistGenomeState();
  console.log("[Genome] Genome reset to seed defaults.");
  return {
    state: genomeState,
    history: genomeHistory,
    config: getGenomeSnapshot().config,
    fileWritten,
  };
}

// ---------------------------------------------------------------------------
// Validation gate
// ---------------------------------------------------------------------------

function getValue(target: string, field: string): number | null {
  if (target === "TICK_RATE_MS") return field === "tickRateMs" ? genomeState.tickRateMs : null;
  if (!BUILDING_KEYS.includes(target as GenomeBuildingKey)) return null;
  const values = genomeState.buildings[target as GenomeBuildingKey];
  if (!MUTABLE_FIELDS[target as GenomeBuildingKey].includes(field)) return null;
  return values[field as keyof GenomeBuildingValues];
}

interface ValidationResult {
  ok: boolean;
  key: string;
  from: number;
  to: number;
  rejectReason?: string;
}

function validateProposal(target: string, field: string, value: number): ValidationResult {
  const key = target === "TICK_RATE_MS" ? "TICK_RATE_MS" : `${target}.${field}`;
  if (!FIELD_BOUNDS[key]) {
    return { ok: false, key, from: 0, to: 0, rejectReason: `Field not in mutable whitelist: ${key}` };
  }
  const from = getValue(target, field);
  if (from === null) {
    return { ok: false, key, from: 0, to: 0, rejectReason: `Invalid target/field combination: ${target}.${field}` };
  }
  if (!Number.isFinite(value)) {
    return { ok: false, key, from, to: from, rejectReason: "Proposed value is not a finite number." };
  }
  const to = Math.round(clampToBound(key, value));
  if (to === from) {
    return { ok: false, key, from, to, rejectReason: "No-op: proposed value equals current value." };
  }
  const cap = RELATIVE_DELTA_CAPS[field] ?? RELATIVE_DELTA_CAPS[key] ?? 0.5;
  const maxDelta = Math.max(1, Math.abs(from) * cap);
  let finalTo = to;
  if (Math.abs(to - from) > maxDelta + 0.5) {
    // The gate degrades oversized proposals instead of rejecting them outright.
    finalTo = clampToBound(key, Math.round(from + Math.sign(to - from) * maxDelta));
  }
  return { ok: true, key, from, to: finalTo, rejectReason: undefined };
}

function applyValue(target: string, field: string, to: number): void {
  if (target === "TICK_RATE_MS") {
    genomeState.tickRateMs = to;
    return;
  }
  genomeState.buildings[target as GenomeBuildingKey][field as keyof GenomeBuildingValues] = to as never;
}

// ---------------------------------------------------------------------------
// Proposal prompt + schema (used when an LLM brain is configured)
// ---------------------------------------------------------------------------

const PROPOSAL_SCHEMA = {
  type: "OBJECT",
  properties: {
    target: {
      type: "STRING",
      enum: ["TICK_RATE_MS", ...BUILDING_KEYS],
      description: "Which genome entry to mutate: the global tick rate, or one building type.",
    },
    field: {
      type: "STRING",
      enum: ["tickRateMs", "cost", "popGen", "incomeGen"],
      description: "tickRateMs only for TICK_RATE_MS; cost/popGen/incomeGen for building types.",
    },
    value: { type: "INTEGER", description: "The proposed NEW absolute value (integer)." },
    reason: { type: "STRING", description: "One short in-character sentence explaining the policy change." },
  },
  required: ["target", "field", "value", "reason"],
};

function boundsSummary(): string {
  return Object.entries(FIELD_BOUNDS)
    .map(([k, b]) => `${k}:${b.min}-${b.max}`)
    .join(", ");
}

// ---------------------------------------------------------------------------
// Instinct engine — deterministic-ish fallback brain when no LLM key is set.
// Every instinct proposal still passes the same validation gate.
// ---------------------------------------------------------------------------

function recentAppliedKeys(): Set<string> {
  const applied = genomeHistory.filter((r) => r.status === "applied").slice(-2);
  return new Set(applied.map((r) => (r.target === "TICK_RATE_MS" ? "TICK_RATE_MS" : `${r.target}.${r.field}`)));
}

function instinctCandidates(stats: GenomeStatsInput): { target: string; field: string; value: number; reason: string }[] {
  const candidates: { target: string; field: string; value: number; reason: string }[] = [];
  const cur = genomeState.buildings;
  const blocked = recentAppliedKeys();
  const resCount = stats.buildingCounts?.["Residential"] || 0;
  const comCount = stats.buildingCounts?.["Commercial"] || 0;
  const indCount = stats.buildingCounts?.["Industrial"] || 0;

  const pct = (v: number, p: number) => Math.round(v * (1 + p));

  if (resCount === 0) {
    candidates.push({
      target: "Residential",
      field: "cost",
      value: pct(cur.Residential.cost, -0.12),
      reason: "No homes standing. Housing subsidy enacted.",
    });
  }
  if (stats.dailyIncome < 20 && comCount > 0) {
    candidates.push({
      target: "Commercial",
      field: "incomeGen",
      value: pct(cur.Commercial.incomeGen, 0.15),
      reason: "Treasury running dry. Small-business stimulus signed.",
    });
  }
  if (stats.money > 1200 && indCount > 0) {
    candidates.push({
      target: "Industrial",
      field: "cost",
      value: pct(cur.Industrial.cost, -0.1),
      reason: "Treasury surplus. Bond-funded industrial expansion.",
    });
  }
  if (stats.money < 150) {
    candidates.push({
      target: "Residential",
      field: "cost",
      value: pct(cur.Residential.cost, -0.1),
      reason: "Recession package: affordable housing act.",
    });
  }
  if (stats.population > 60 && cur.Park.popGen < 5) {
    candidates.push({
      target: "Park",
      field: "popGen",
      value: pct(cur.Park.popGen, 0.2) + 1,
      reason: "Quality-of-life referendum passed. Greener city.",
    });
  }
  if (Math.random() < 0.12) {
    candidates.push({
      target: "TICK_RATE_MS",
      field: "tickRateMs",
      value: Math.round(genomeState.tickRateMs * (Math.random() < 0.5 ? 0.88 : 1.12)),
      reason: "Time dilation experiment approved by city council.",
    });
  }

  // Generic fallback: small random tweak on an allowed, non-blocked field.
  const randomPairs: { target: GenomeBuildingKey; field: string }[] = [];
  for (const key of BUILDING_KEYS) {
    for (const field of MUTABLE_FIELDS[key]) randomPairs.push({ target: key, field });
  }
  const shuffled = randomPairs.sort(() => Math.random() - 0.5);
  for (const pair of shuffled) {
    const k = `${pair.target}.${pair.field}`;
    if (blocked.has(k)) continue;
    const from = genomeState.buildings[pair.target][pair.field as keyof GenomeBuildingValues];
    const delta = Math.max(1, Math.round(Math.abs(from) * 0.1)) * (Math.random() < 0.5 ? -1 : 1);
    candidates.push({
      target: pair.target,
      field: pair.field,
      value: from + delta,
      reason: "Routine budget rebalancing by the city planner's office.",
    });
  }

  return candidates.filter((c) => !blocked.has(c.target === "TICK_RATE_MS" ? "TICK_RATE_MS" : `${c.target}.${c.field}`));
}

// ---------------------------------------------------------------------------
// Main entry: propose -> gate -> apply -> persist -> record
// ---------------------------------------------------------------------------

export async function proposeGenomeMutation(stats: GenomeStatsInput): Promise<GenomeProposalResult> {
  const now = Date.now();
  if (now - lastProposalAt < PROPOSAL_COOLDOWN_MS) {
    const retryAfterSeconds = Math.max(1, Math.ceil((lastProposalAt + PROPOSAL_COOLDOWN_MS - now) / 1000));
    return { status: "cooldown", error: `Genome sequencer cooldown active. Retry in ${retryAfterSeconds}s.`, retryAfterSeconds };
  }
  lastProposalAt = now;

  const llmSnap = getLlmStatusSnapshot();
  const llmConfigured = Boolean(llmSnap.nvidia.configured || llmSnap.gemini.configured);

  let providerUsed = "instinct";
  let modelUsed = "local-heuristic-v1";
  let latencyMs = 0;
  let proposal: { target: string; field: string; value: number; reason: string } | null = null;
  let llmFallbackNote: string | null = null;

  if (llmConfigured) {
    const startedAt = Date.now();
    try {
      const recent = genomeHistory.slice(-3).map((r) => `${r.status}:${r.target}.${r.field} ${r.from}->${r.to}`);
      const result = await completeWithLlmChain({
        provider: "auto",
        systemPrompt:
          "You are the Genome Sequencer of SkyMetropolis: an AI city planner that mutates the city's own economic rules to help the AI Mayor succeed. Propose exactly ONE small, strategic tweak to a whitelisted rule. Values are ABSOLUTE integers within the stated bounds. Keep changes modest. Respond with JSON only.",
        userPrompt: [
          `City stats: day=${stats.day}, money=$${Math.round(stats.money)}, population=${stats.population}, dailyIncome=$${stats.dailyIncome}`,
          `Building counts: ${JSON.stringify(stats.buildingCounts || {})}`,
          `Current genome: ${JSON.stringify({ tickRateMs: genomeState.tickRateMs, buildings: genomeState.buildings })}`,
          `Allowed fields and bounds: ${boundsSummary()}`,
          `Recent mutations: ${recent.length ? recent.join("; ") : "none"}`,
          "Propose ONE mutation (target, field, value, reason).",
        ].join("\n"),
        responseSchema: PROPOSAL_SCHEMA,
        temperature: 0.5,
      });

      latencyMs = Date.now() - startedAt;

      if (result.ok) {
        const parsed = JSON.parse(result.data.text);
        if (parsed && typeof parsed === "object") {
          proposal = {
            target: String(parsed.target || ""),
            field: String(parsed.field || ""),
            value: Number(parsed.value),
            reason: String(parsed.reason || "").slice(0, 200) || "No reason given.",
          };
          providerUsed = result.data.providerUsed;
          modelUsed = result.data.modelUsed;
          if (result.data.fallbackFrom) {
            modelUsed = `${modelUsed} (failover from ${result.data.fallbackFrom})`;
          }
        }
      } else {
        llmFallbackNote = `llm ${(result as { error?: string }).error?.slice(0, 80) || "failed"}`;
      }
    } catch (err: any) {
      llmFallbackNote = `llm ${String(err?.message || err).slice(0, 80)}`;
      latencyMs = Date.now() - startedAt;
    }
  }

  // Gate loop: try the LLM proposal first, then instinct candidates until one passes.
  const tried: ValidationResult[] = [];
  const candidates: { target: string; field: string; value: number; reason: string }[] = [];
  if (proposal) candidates.push(proposal);
  candidates.push(...instinctCandidates(stats));

  for (const cand of candidates) {
    const verdict = validateProposal(cand.target, cand.field, cand.value);
    if (verdict.ok) {
      applyValue(cand.target, cand.field, verdict.to);
      genomeState.revision += 1;
      genomeState.updatedAt = new Date().toISOString();
      const fileWritten = persistGenomeState();
      const record: GenomeMutationRecord = {
        id: `${Date.now()}.${Math.floor(Math.random() * 1000)}`,
        ts: new Date().toISOString(),
        target: cand.target,
        field: cand.field,
        from: verdict.from,
        to: verdict.to,
        reason: cand.reason + (llmFallbackNote ? ` [${llmFallbackNote}]` : ""),
        status: "applied",
        providerUsed,
        modelUsed: providerUsed === "instinct" ? `${modelUsed}${llmFallbackNote ? ` after ${llmFallbackNote}` : ""}` : modelUsed,
        latencyMs,
      };
      pushHistory(record);
      console.log(`[Genome] REV ${genomeState.revision}: ${record.target}.${record.field} ${verdict.from} -> ${verdict.to} (${providerUsed})`);
      return { status: "applied", record, state: genomeState, history: genomeHistory.slice(-20).reverse(), fileWritten };
    }
    tried.push(verdict);
  }

  // Nothing passed the gate.
  const rejectReason = tried[0]?.rejectReason || "No valid candidate produced.";
  if (candidates.length === 0) {
    const record: GenomeMutationRecord = {
      id: `${Date.now()}.${Math.floor(Math.random() * 1000)}`,
      ts: new Date().toISOString(),
      target: "none",
      field: "none",
      from: 0,
      to: 0,
      reason: "Genome sequencer idle.",
      status: "skipped",
      providerUsed,
      modelUsed,
      latencyMs,
    };
    pushHistory(record);
    return { status: "skipped", record, state: genomeState, history: genomeHistory.slice(-20).reverse(), fileWritten: false };
  }

  const record: GenomeMutationRecord = {
    id: `${Date.now()}.${Math.floor(Math.random() * 1000)}`,
    ts: new Date().toISOString(),
    target: proposal?.target || "none",
    field: proposal?.field || "none",
    from: tried[0]?.from ?? 0,
    to: tried[0]?.to ?? 0,
    reason: proposal?.reason || "Instinct candidates all rejected.",
    status: "rejected",
    rejectReason,
    providerUsed,
    modelUsed,
    latencyMs,
  };
  pushHistory(record);
  console.log(`[Genome] REJECTED: ${record.rejectReason}`);
  return { status: "rejected", record, state: genomeState, history: genomeHistory.slice(-20).reverse(), fileWritten: false };
}
