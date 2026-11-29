/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 *
 * GENOME LOOP client service — polls the server's self-modification state,
 * triggers mutation proposals, and overlays the live genome onto the seed
 * BUILDINGS table so rule changes take effect in the running game.
 */
import {
  BuildingConfig,
  BuildingType,
  CityStats,
  GenomeBuildingKey,
  GenomeSnapshot,
  GenomeState,
  GenomeProposalResponse,
} from '../types';

export async function fetchGenome(): Promise<GenomeSnapshot | null> {
  try {
    const res = await fetch('/api/genome');
    if (!res.ok) return null;
    return (await res.json()) as GenomeSnapshot;
  } catch {
    return null;
  }
}

export async function proposeGenomeMutation(payload: {
  stats: CityStats;
  buildingCounts: Record<string, number>;
  dailyIncome: number;
}): Promise<GenomeProposalResponse | null> {
  try {
    const res = await fetch('/api/genome/propose', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    const json = await res.json().catch(() => null);
    if (!json) return null;
    return json as GenomeProposalResponse;
  } catch {
    return null;
  }
}

export async function resetGenome(): Promise<GenomeSnapshot | null> {
  try {
    const res = await fetch('/api/genome/reset', { method: 'POST' });
    if (!res.ok) return null;
    return (await res.json()) as GenomeSnapshot;
  } catch {
    return null;
  }
}

/**
 * Merge the server-authoritative genome overlay onto the immutable seed
 * BUILDINGS table. Descriptions are regenerated so mutating the economy
 * visibly rewrites the build menu (e.g. "Shop: +$22/day").
 */
export function applyGenomeOverlay(
  base: Record<BuildingType, BuildingConfig>,
  state: GenomeState | null
): Record<BuildingType, BuildingConfig> {
  if (!state) return base;
  const out = {} as Record<BuildingType, BuildingConfig>;
  (Object.keys(base) as BuildingType[]).forEach((key) => {
    const b = base[key];
    const g = state.buildings[key as GenomeBuildingKey];
    if (!g) {
      out[key] = b;
      return;
    }
    const cost = typeof g.cost === 'number' ? g.cost : b.cost;
    const popGen = typeof g.popGen === 'number' ? g.popGen : b.popGen;
    const incomeGen = typeof g.incomeGen === 'number' ? g.incomeGen : b.incomeGen;
    const parts: string[] = [];
    if (popGen > 0) parts.push(`+${popGen} Pop/day`);
    if (incomeGen > 0) parts.push(`+$${incomeGen}/day`);
    out[key] = {
      ...b,
      cost,
      popGen,
      incomeGen,
      description: parts.length > 0 ? parts.join(' · ') : b.description,
    };
  });
  return out;
}
