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

// --- GENOME LOOP: the game's self-modifiable rules layer ---

export type GenomeBuildingKey = 'Road' | 'Residential' | 'Commercial' | 'Industrial' | 'Park';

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
  status: 'applied' | 'rejected' | 'skipped';
  rejectReason?: string;
  providerUsed: string;
  modelUsed: string;
  latencyMs: number;
}

export interface GenomeSnapshot {
  state: GenomeState;
  history: GenomeMutationRecord[];
  config: {
    llmConfigured: boolean;
    cooldownRemainingMs: number;
    stateFile: string;
  };
}

export interface GenomeProposalResponse {
  status: 'applied' | 'rejected' | 'skipped' | 'error' | 'cooldown';
  record: GenomeMutationRecord | null;
  state: GenomeState;
  history: GenomeMutationRecord[];
  fileWritten?: boolean;
  error?: string;
  retryAfterSeconds?: number;
}