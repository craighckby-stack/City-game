/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import { Type } from "../genaiProxy";
import {
  AIGoal,
  AutonomousPlan,
  BuildingConfig,
  BuildingType,
  CityStats,
  Grid,
  HumanEra,
  LlmProviderMode,
  LlmProvenance,
  LlmStatusSnapshot,
  NewsItem,
} from "../types";
import { BUILDINGS, HUMAN_ERAS } from "../constants";

export interface LlmConfigSelection {
  provider: LlmProviderMode;
  nvidiaModel: string;
  geminiModel: string;
}

export interface CivilizationMeta {
  founders: number;
  babies: number;
  adults: number;
  worlds: number;
}

let rateLimitUntilMs = 0;

export class GeminiServiceError extends Error {
  status: number;
  isRateLimit: boolean;
  retryAfterSeconds?: number;

  constructor(message: string, status = 500, retryAfterSeconds?: number) {
    super(message);
    this.name = "GeminiServiceError";
    this.status = status;
    this.isRateLimit = status === 429;
    this.retryAfterSeconds = retryAfterSeconds;
  }
}

export function getRateLimitRemainingSeconds(): number {
  const remaining = Math.ceil((rateLimitUntilMs - Date.now()) / 1000);
  return remaining > 0 ? remaining : 0;
}

export function clearRateLimitCooldown(): void {
  rateLimitUntilMs = 0;
}

export async function fetchLlmStatus(): Promise<LlmStatusSnapshot | null> {
  try {
    const res = await fetch("/api/llm/status");
    if (!res.ok) return null;
    return (await res.json()) as LlmStatusSnapshot;
  } catch {
    return null;
  }
}

function assertNotRateLimited(provider: LlmProviderMode): void {
  // Only block on Gemini rate limit if Gemini is the active/only target; if NVIDIA is selected, allow immediately.
  if (provider === "nvidia") return;
  const rem = getRateLimitRemainingSeconds();
  if (rem > 0) {
    throw new GeminiServiceError(
      `Rate-limit cooldown active (${rem}s remaining). Switch to NVIDIA NIM or upgrade your Gemini key in Settings > Secrets for higher quota.`,
      429,
      rem
    );
  }
}

async function callUnifiedLlm<T>(opts: {
  llmConfig: LlmConfigSelection;
  systemPrompt: string;
  userPrompt: string;
  responseSchema: Record<string, unknown>;
  temperature?: number;
  contextLabel: string;
}): Promise<{ data: T; provenance: LlmProvenance }> {
  assertNotRateLimited(opts.llmConfig.provider);

  const response = await fetch("/api/llm/generate", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      provider: opts.llmConfig.provider,
      nvidiaModel: opts.llmConfig.nvidiaModel,
      geminiModel: opts.llmConfig.geminiModel,
      systemPrompt: opts.systemPrompt,
      userPrompt: opts.userPrompt,
      responseSchema: opts.responseSchema,
      temperature: opts.temperature,
    }),
  });

  const payload = await response.json().catch(() => ({}));

  if (!response.ok) {
    const status = Number(payload?.status || response.status || 500);
    const msg = String(payload?.error || `Request failed with status ${status}`);

    if (status === 429) {
      let retrySec = Number(payload?.retryAfterSeconds || 0);
      if (!retrySec) {
        const m = msg.match(/retry in\s+([\d.]+)s/i);
        retrySec = m ? Math.ceil(Number(m[1])) : 30;
      }
      retrySec = Math.max(5, retrySec);
      if (opts.llmConfig.provider !== "nvidia") {
        rateLimitUntilMs = Math.max(rateLimitUntilMs, Date.now() + retrySec * 1000);
      }
      throw new GeminiServiceError(
        `Free-tier quota reached. Retrying in ${retrySec}s. You can switch to NVIDIA NIM or upgrade your key in Settings > Secrets.`,
        429,
        retrySec
      );
    }

    if (status === 401 || status === 403 || status === 400 || status === 503) {
      throw new GeminiServiceError(
        `${opts.contextLabel}: ${msg} (Configure keys in Settings > Secrets.)`,
        status
      );
    }

    throw new GeminiServiceError(`${opts.contextLabel}: ${msg}`, status);
  }

  const parsed = JSON.parse(payload.text) as T;
  return {
    data: parsed,
    provenance: {
      providerUsed: payload.providerUsed,
      modelUsed: payload.modelUsed,
      latencyMs: payload.latencyMs,
      fallbackFrom: payload.fallbackFrom,
    },
  };
}

// --- Goal Generation ---

const VALID_BUILDING_TYPES = new Set<BuildingType>([
  BuildingType.Road,
  BuildingType.Residential,
  BuildingType.Commercial,
  BuildingType.Industrial,
  BuildingType.Park,
]);

function normalizeBuildingType(raw: unknown): BuildingType | undefined {
  if (typeof raw !== "string") return undefined;
  const trimmed = raw.trim();
  if (!trimmed) return undefined;
  if (VALID_BUILDING_TYPES.has(trimmed as BuildingType)) {
    return trimmed as BuildingType;
  }
  const lower = trimmed.toLowerCase();
  for (const bType of VALID_BUILDING_TYPES) {
    if (bType.toLowerCase() === lower || BUILDINGS[bType].name.toLowerCase() === lower) {
      return bType;
    }
  }
  for (const era of HUMAN_ERAS) {
    for (const bType of VALID_BUILDING_TYPES) {
      const label = era.buildingLabels[bType];
      if (label && label.toLowerCase() === lower) {
        return bType;
      }
    }
  }
  if (/house|hut|home|cottage|villa|apartment|residence|shelter|hearth/.test(lower)) return BuildingType.Residential;
  if (/shop|market|camp|granary|agora|guild|plaza|hub|commerce/.test(lower)) return BuildingType.Commercial;
  if (/factory|forge|mill|foundry|works|plant|solar|flint|industr/.test(lower)) return BuildingType.Industrial;
  if (/park|grove|garden|orchard|square|sanctuary/.test(lower)) return BuildingType.Park;
  if (/road|path|trail|street|avenue|highway|transit|link/.test(lower)) return BuildingType.Road;
  return undefined;
}

const goalSchema = {
  type: Type.OBJECT,
  properties: {
    description: {
      type: Type.STRING,
      description: "A short, creative description of the goal from the perspective of city council or citizens.",
    },
    targetType: {
      type: Type.STRING,
      enum: ["population", "money", "building_count"],
      description: "The metric to track.",
    },
    targetValue: {
      type: Type.INTEGER,
      description: "The target numeric value to reach.",
    },
    buildingType: {
      type: Type.STRING,
      enum: [
        BuildingType.Residential,
        BuildingType.Commercial,
        BuildingType.Industrial,
        BuildingType.Park,
        BuildingType.Road,
      ],
      description: "Required if targetType is building_count.",
    },
    reward: {
      type: Type.INTEGER,
      description: "Monetary reward for completion.",
    },
  },
  required: ["description", "targetType", "targetValue", "reward"],
};

export const generateCityGoal = async (
  stats: CityStats,
  grid: Grid,
  llmConfig: LlmConfigSelection,
  liveBuildings: Record<BuildingType, BuildingConfig> = BUILDINGS,
  era: HumanEra = HUMAN_ERAS[0],
  civMeta?: CivilizationMeta
): Promise<{ goal: AIGoal; provenance: LlmProvenance } | null> => {
  const counts: Record<string, number> = {};
  grid.flat().forEach((tile) => {
    counts[tile.buildingType] = (counts[tile.buildingType] || 0) + 1;
  });

  const context = `
    Human Civilization Era: ${era.name} (${era.period})
    Humane Goal Theme: ${era.humaneFocus}
    Era Building Names: ${JSON.stringify(era.buildingLabels)}
    Current World Stats:
    Day: ${stats.day}
    Money: $${stats.money}
    Total Civilization Population: ${stats.population} (started from ONLY 4 Founders who recreate humanity by having babes that grow up and spawn their own orbiting worlds)
    ${civMeta ? `Lineage Breakdown: ${civMeta.founders} Founders, ${civMeta.babies} Babes, ${civMeta.adults} Grown Offspring, ${civMeta.worlds} Spawned Daughter Worlds` : ""}
    Buildings: ${JSON.stringify(counts)}
    Building Costs/Stats: ${JSON.stringify(
      Object.values(liveBuildings)
        .filter((b) => b.type !== BuildingType.None)
        .map((b) => ({ type: b.type, eraName: era.buildingLabels[b.type], cost: b.cost, pop: b.popGen, income: b.incomeGen }))
    )}
  `;

  const { data, provenance } = await callUnifiedLlm<Omit<AIGoal, "completed">>({
    llmConfig,
    systemPrompt:
      "You are the Humane Civilization Advisor guiding humanity on a 3D planet from the Stone Age until the Present Day. " +
      "Civilization starts with only 4 Founders who recreate humanity by having babes (new agents) that grow up and spawn their own orbiting daughter worlds. " +
      "Generate a short, inspiring, achievable HUMANE goal appropriate for the current Human Era (shelter & hearths for the 4 Founders and their babes in Stone Age, shared harvests & trails in Agricultural Age, growing families & sister worlds in later eras). " +
      "Keep targetValue realistic and achievable soon relative to current stats (if building_count, targetValue = current count + 2 to 4; if population, targetValue = current population + 4 to 12; if money, moderately above current money). " +
      "Always use canonical BuildingType enum values (Residential, Commercial, Industrial, Park, Road) for buildingType, while using the era's evocative building names in description. Return JSON only.",
    userPrompt: context,
    responseSchema: goalSchema,
    temperature: 0.7,
    contextLabel: "Goal advisor",
  });

  if (!data || typeof data.description !== "string" || !data.description.trim()) return null;

  const targetType =
    data.targetType === "population" || data.targetType === "money" || data.targetType === "building_count"
      ? data.targetType
      : "population";

  const normalizedBType = targetType === "building_count" ? normalizeBuildingType(data.buildingType) : undefined;
  if (targetType === "building_count" && !normalizedBType) {
    return null;
  }

  const parsedTargetValue = Math.max(1, Math.round(Number(data.targetValue) || 10));
  const parsedReward = Math.max(50, Math.round(Number(data.reward) || 200));

  return {
    goal: {
      description: data.description.trim(),
      targetType,
      targetValue: parsedTargetValue,
      buildingType: normalizedBType,
      reward: parsedReward,
      eraName: era.name,
      humaneFocus: era.humaneFocus,
      completed: false,
    },
    provenance,
  };
};

// --- News Feed Generation ---

const newsSchema = {
  type: Type.OBJECT,
  properties: {
    text: { type: Type.STRING, description: "A one-sentence world chronicle headline representing human life in the current era." },
    type: { type: Type.STRING, enum: ["positive", "negative", "neutral"] },
  },
  required: ["text", "type"],
};

export const generateNewsEvent = async (
  stats: CityStats,
  recentAction: string | null,
  llmConfig: LlmConfigSelection,
  era: HumanEra = HUMAN_ERAS[0],
  civMeta?: CivilizationMeta
): Promise<{ news: NewsItem; provenance: LlmProvenance } | null> => {
  const lineage = civMeta
    ? ` (${civMeta.founders} Founders, ${civMeta.babies} Babes, ${civMeta.adults} Adults, ${civMeta.worlds} Spawned Worlds)`
    : "";
  const context = `Era: ${era.name} (${era.period}) - World Stats - Pop: ${stats.population}${lineage}, Money: ${stats.money}, Day: ${stats.day}. ${recentAction ? `Recent Action: ${recentAction}` : ""}`;

  const { data, provenance } = await callUnifiedLlm<{ text: string; type: "positive" | "negative" | "neutral" }>({
    llmConfig,
    systemPrompt:
      "Generate a very short, warm, witty world-chronicle headline based on humanity's current era, the 4 Founders, their newborn babes, and any spawned sister worlds. Return JSON only.",
    userPrompt: context,
    responseSchema: newsSchema,
    temperature: 0.9,
    contextLabel: "News feed",
  });

  if (!data || !data.text) return null;
  return {
    news: {
      id: Date.now().toString() + Math.random(),
      text: data.text,
      type: data.type || "neutral",
    },
    provenance,
  };
};

// --- Autonomous Mayor Decision Engine (Multi-Step Planning) ---

const autonomousPlanSchema = {
  type: Type.OBJECT,
  properties: {
    reasoning: {
      type: Type.STRING,
      description: "A concise strategic summary of the AI Mayor's multi-step urban development plan.",
    },
    actions: {
      type: Type.ARRAY,
      description: "A sequence of 3 to 5 concrete actions within the current treasury budget.",
      items: {
        type: Type.OBJECT,
        properties: {
          action: {
            type: Type.STRING,
            enum: ["build", "bulldoze", "claim", "wait"],
          },
          x: {
            type: Type.INTEGER,
            description: "X coordinate (0 to 14) from the available empty tiles list.",
          },
          y: {
            type: Type.INTEGER,
            description: "Y coordinate (0 to 14) from the available empty tiles list.",
          },
          buildingType: {
            type: Type.STRING,
            enum: [
              BuildingType.Road,
              BuildingType.Residential,
              BuildingType.Commercial,
              BuildingType.Industrial,
              BuildingType.Park,
            ],
            description: "Required when action is 'build'.",
          },
          reasoning: {
            type: Type.STRING,
            description: "Brief note for this specific action.",
          },
        },
        required: ["action"],
      },
    },
  },
  required: ["reasoning", "actions"],
};

export const decideAutonomousPlan = async (
  stats: CityStats,
  grid: Grid,
  currentGoal: AIGoal | null,
  llmConfig: LlmConfigSelection,
  liveBuildings: Record<BuildingType, BuildingConfig> = BUILDINGS,
  era: HumanEra = HUMAN_ERAS[0],
  civMeta?: CivilizationMeta
): Promise<{ plan: AutonomousPlan; provenance: LlmProvenance } | null> => {
  const counts: Record<string, number> = {};
  const emptyTiles: { x: number; y: number }[] = [];

  grid.forEach((row) => {
    row.forEach((tile) => {
      if (tile.buildingType === BuildingType.None) {
        emptyTiles.push({ x: tile.x, y: tile.y });
      } else {
        counts[tile.buildingType] = (counts[tile.buildingType] || 0) + 1;
      }
    });
  });

  const center = Math.floor(grid.length / 2);
  const sortedEmpty = [...emptyTiles].sort((a, b) => {
    const da = Math.abs(a.x - center) + Math.abs(a.y - center);
    const db = Math.abs(b.x - center) + Math.abs(b.y - center);
    return da - db + (Math.random() * 4 - 2);
  });

  const buildingSummary = Object.values(liveBuildings)
    .filter((b) => b.type !== BuildingType.None)
    .map((b) => `${era.buildingLabels[b.type] || b.name}(${b.type})=$${b.cost} (+${b.popGen} pop/day, +$${b.incomeGen}/day)`)
    .join(", ");

  const context = `
    Autonomous World Steward Status (${era.name}, ${era.period}):
    Humane Focus: ${era.humaneFocus}
    Day: ${stats.day}
    Treasury: $${stats.money}
    Population: ${stats.population}${civMeta ? ` (${civMeta.founders} Founders, ${civMeta.babies} Babes, ${civMeta.adults} Grown, ${civMeta.worlds} Spawned Worlds)` : ""}
    Building Counts: ${JSON.stringify(counts)}
    Active Humane Goal: ${
      currentGoal
        ? `${currentGoal.description} (Target: ${currentGoal.targetType}=${currentGoal.targetValue}${currentGoal.buildingType ? ` ${currentGoal.buildingType}` : ""}, Completed: ${currentGoal.completed})`
        : "None"
    }
    Available Empty World Sectors (pick distinct coordinates from this list): ${JSON.stringify(sortedEmpty.slice(0, 25))}
    Current Live Building Costs & Yields: ${buildingSummary}.
  `;

  const { data, provenance } = await callUnifiedLlm<AutonomousPlan>({
    llmConfig,
    systemPrompt:
      "You are the Autonomous World Steward guiding humanity on a 3D globe from the Stone Age to the Present Day, starting from just 4 Founders who recreate civilization by raising babes that spawn their own worlds. Plan the next 3 to 5 distinct building actions that fit within the current treasury budget to shelter the founders, nurture babes, and fulfill the active Humane Goal. Use distinct (x, y) coordinates from Available Empty World Sectors for each 'build' action. Return JSON only.",
    userPrompt: context,
    responseSchema: autonomousPlanSchema,
    temperature: 0.6,
    contextLabel: "Autonomous Mayor",
  });

  if (!data || !Array.isArray(data.actions)) return null;
  const sanitizedActions = data.actions
    .filter((a) => a && typeof a === "object" && (a.action === "build" || a.action === "bulldoze" || a.action === "claim" || a.action === "wait"))
    .map((a) => ({
      ...a,
      x: a.x !== undefined ? Math.round(Number(a.x)) : undefined,
      y: a.y !== undefined ? Math.round(Number(a.y)) : undefined,
      buildingType: a.action === "build" ? normalizeBuildingType(a.buildingType) : a.buildingType,
    }))
    .filter((a) => a.action !== "build" || Boolean(a.buildingType));

  return {
    plan: {
      reasoning: typeof data.reasoning === "string" ? data.reasoning : "Developing settlements across the world.",
      actions: sanitizedActions,
    },
    provenance,
  };
};