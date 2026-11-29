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

export interface AIGoal {
  description: string;
  targetType: 'population' | 'money' | 'building_count';
  targetValue: number;
  buildingType?: BuildingType; // If target is building_count
  reward: number;
  completed: boolean;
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