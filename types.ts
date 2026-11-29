/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
*/
export enum BuildingType {
  None = 'None',
  Road = 'Road',
  Residential = 'Residential',
  Commercial = 'Commercial',
  Industrial = 'Industrial',
  Park = 'Park',
}

export interface BuildingConfig {
  type: BuildingType;
  cost: number;
  name: string;
  description: string;
  color: string; // Main color for 3D material
  popGen: number; // Population generation per tick
  incomeGen: number; // Money generation per tick
}

export interface TileData {
  x: number;
  y: number;
  buildingType: BuildingType;
  // Suggested by AI for visual variety later
  variant?: number;
}

export type Grid = TileData[][];

export interface CityStats {
  money: number;
  population: number;
  day: number;
}

export type AgentStage = 'founder' | 'baby' | 'adult';

export type Archetype = 'PROPHET' | 'SCHOLAR' | 'ARTISAN' | 'SAGE' | 'EXPLORER' | 'ARCHITECT';

export type Ideology = 'THEOCRACY' | 'TECHNOCRACY' | 'DEMOCRACY' | 'HARMONY' | 'ANARCHY';

export type CosmicPhase =
  | 'GENESIS'
  | 'STELLAR_AWAKENING'
  | 'RECONSTRUCTION'
  | 'TRANSCENDENCE'
  | 'SINGULARITY';

export interface CitizenAgent {
  id: string;
  name: string;
  stage: AgentStage;
  archetype: Archetype;
  worldId: number; // 0 = Agent #0 Origin (SkyMetropolis)
  x: number;
  y: number;
  tx: number;
  ty: number;
  color: string;
  ageDays: number;
  babiesHad: number;
  awareness: number; // 0..1 (Architect threshold >= 0.85)
  faith: number;     // 0..100
  generation: number;
  parentNames?: [string, string];
  bornDay: number;
}

export interface SpawnedWorld {
  id: number;
  name: string;
  parentWorldId: number;
  founderName: string;
  creatorArchetype: Archetype;
  manifesto: string;
  ideology: Ideology;
  cosmicPhase: CosmicPhase;
  parentNames?: [string, string];
  orbitRadius: number;
  orbitAngle: number;
  orbitInclination: number;
  orbitSpeed: number;
  biomeHue: number;
  radius: number;
  seed: number;
  eraIndex: number;
  settlements: number;
  population: number;
  babies: number;
  complexity: number;
  integrity: number;
  bornDay: number;
}

export interface PrayerEmail {
  id: string;
  agentId: string;
  agentName: string;
  archetype: Archetype;
  subject: string;
  body: string;
  status: 'pending' | 'answered' | 'ignored';
  receivedDay: number;
  response?: string;
}

export interface AetherForgeState {
  originAgentLabel: string;
  cosmicPhase: CosmicPhase;
  complexity: number;
  integrity: number;
  faithPoints: number;
  entropy: number;
  globalAwareness: number;
  activeMiracle: string | null;
}

export interface HumanEra {
  id: number;
  name: string;
  period: string;
  humaneFocus: string;
  fallbackGoal: Omit<AIGoal, 'completed'>;
  buildingLabels: Record<BuildingType, string>;
}

export interface AIGoal {
  description: string;
  targetType: 'population' | 'money' | 'building_count';
  targetValue: number;
  buildingType?: BuildingType; // If target is building_count
  reward: number;
  completed: boolean;
  eraName?: string;
  humaneFocus?: string;
}

export interface NewsItem {
  id: string;
  text: string;
  type: 'positive' | 'negative' | 'neutral';
}

export interface AutonomousAction {
  action: 'build' | 'bulldoze' | 'claim' | 'wait';
  x?: number;
  y?: number;
  buildingType?: BuildingType;
  reasoning?: string;
}

export interface AutonomousPlan {
  reasoning: string;
  actions: AutonomousAction[];
}

export interface AIErrorState {
  message: string;
  isRateLimit: boolean;
  retryAt?: number;
}

export type LlmProviderMode = 'auto' | 'nvidia' | 'gemini';

export interface LlmProvenance {
  providerUsed: 'nvidia' | 'gemini';
  modelUsed: string;
  latencyMs: number;
  fallbackFrom?: string;
}

export interface LlmStatusSnapshot {
  nvidia: {
    configured: boolean;
    disabled: boolean;
    model: string;
    breakers: Record<string, number>;
    lastUsedAt: string | null;
    lastError: string | null;
  };
  gemini: {
    configured: boolean;
    disabled: boolean;
    proxyConfigured: boolean;
    model: string;
    breakers: Record<string, number>;
    lastUsedAt: string | null;
    lastError: string | null;
  };
}

// --- Genome Loop (rules-level mutation engine) ---
// The game's economic constants ("genome") as a live, mutable substrate.
// The server validates every mutation against hard bounds before applying.

export interface GenomeMutation {
  key: string; // e.g. "buildings.Industrial.cost"
  from: number;
  to: number;
  note?: string;
}

export interface GenomeMutationEntry {
  run: number;
  ts: string;
  leg: 'nvidia' | 'gemini' | 'heuristic';
  model: string;
  latencyMs: number;
  reasoning: string;
  mutations: GenomeMutation[];
  rejected?: string[];
}

export interface GenomeSnapshot {
  genome: Record<string, number>;
  bounds: Record<string, { min: number; max: number; label: string; unit: string }>;
  ledger: GenomeMutationEntry[];
  runCount: number;
  lastError: string | null;
}

export interface WorldRules {
  tickRateMs: number;
  maxPopPerHouse: number;
  taxPerPop: number;      // % civic tax bonus (-20..50)
  buildingScale: number;  // % (60..200)
  buildingTwist: number;  // deg (-45..45)
  archStyle: number;      // 0=Classic, 1=Sci-Fi Domes, 2=Crystal Pyramids, 3=Floating
  sunHour: number;        // 5..21
  biomeHue: number;       // -180..180 deg
  buildingHue: number;    // -180..180 deg
  neonGlow: number;       // % (0..200)
  terrainRelief: number;  // % (0..300)
  citizenScale: number;   // % (50..350)
  citizenSpeed: number;   // % (50..300)
  citizenShape: number;   // 0=Blocky, 1=Spheres, 2=Cones
  carScale: number;       // % (50..250)
  birdScale: number;      // % (50..300)
  cloudScale: number;     // % (40..250)
  densityBoost: number;   // % (50..200)
}

// --- Live Code Mutator (unrestricted file-level self-modification) ---

export interface LiveFileEntry {
  path: string;
  size: number;
  modifiedAt: string;
}

export interface GithubSyncStatus {
  configured: boolean;
  repo: string;
  branch: string;
  lastCommitSha: string | null;
  lastCommitUrl: string | null;
  lastSyncedAt: string | null;
  lastError: string | null;
}

export interface CodeMutationEntry {
  run: number;
  ts: string;
  leg: 'nvidia' | 'gemini' | 'manual';
  model: string;
  latencyMs: number;
  reasoning: string;
  files: string[];
  verified: boolean;
  diffPreview: string;
  canRevert: boolean;
  reverted?: boolean;
  clientReloadRecommended?: boolean;
  githubCommitSha?: string;
  githubCommitUrl?: string;
  githubSyncError?: string;
}

export interface CodeMutationScar {
  run: number;
  ts: string;
  leg: 'nvidia' | 'gemini' | 'manual';
  model: string;
  reasoning: string;
  files: string[];
  error: string;
}

export interface CodeMutatorSnapshot {
  ledger: CodeMutationEntry[];
  scars: CodeMutationScar[];
  runCount: number;
  lastError: string | null;
  fileCount: number;
  github?: GithubSyncStatus;
}