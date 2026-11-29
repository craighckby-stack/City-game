/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
*/
import React, { useState, useEffect, useCallback, useRef } from 'react';
import {
  Grid,
  TileData,
  BuildingType,
  BuildingConfig,
  CityStats,
  AIGoal,
  NewsItem,
  AutonomousAction,
  AIErrorState,
  LlmProviderMode,
  LlmProvenance,
  LlmStatusSnapshot,
  GenomeMutation,
  GenomeMutationEntry,
  GenomeSnapshot,
  WorldRules,
  CodeMutatorSnapshot,
} from './types';
import { GRID_SIZE, BUILDINGS, TICK_RATE_MS, INITIAL_MONEY, DEFAULT_WORLD_RULES, HUMAN_ERAS } from './constants';
import IsoMap from './components/IsoMap';
import UIOverlay from './components/UIOverlay';
import StartScreen from './components/StartScreen';
import {
  generateCityGoal,
  generateNewsEvent,
  decideAutonomousPlan,
  GeminiServiceError,
  getRateLimitRemainingSeconds,
  clearRateLimitCooldown,
  fetchLlmStatus,
  LlmConfigSelection,
} from './services/geminiService';

class SceneErrorBoundary extends React.Component<
  { children: React.ReactNode },
  { error: Error | null }
> {
  state: { error: Error | null } = { error: null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error) {
    console.error('[3D Scene Error]', error);
  }

  render() {
    if (this.state.error) {
      return (
        <div className="absolute inset-0 flex flex-col items-center justify-center bg-slate-950 text-white p-6 text-center z-0">
          <p className="text-sm font-bold text-amber-300 mb-2">3D Planet Renderer Hit an Error</p>
          <p className="text-xs text-slate-300 mb-4 max-w-md font-mono break-words">{this.state.error.message}</p>
          <button
            onClick={() => this.setState({ error: null })}
            className="px-4 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-xs font-bold uppercase tracking-wider"
          >
            Reload 3D World
          </button>
        </div>
      );
    }
    return this.props.children;
  }
}

// Initialize empty grid with island shape generation for 3D visual interest
const createInitialGrid = (): Grid => {
  const grid: Grid = [];
  const center = GRID_SIZE / 2;
  // const radius = GRID_SIZE / 2 - 1;

  for (let y = 0; y < GRID_SIZE; y++) {
    const row: TileData[] = [];
    for (let x = 0; x < GRID_SIZE; x++) {
      // Simple circle crop for island look
      const dist = Math.sqrt((x-center)*(x-center) + (y-center)*(y-center));
      
      row.push({ x, y, buildingType: BuildingType.None });
    }
    grid.push(row);
  }
  return grid;
};

// --- Genome Loop helpers (rules-level mutation engine) ---

// Merge server-side genome values into a live BUILDINGS table
const mergeGenomeIntoBuildings = (
  genome: Record<string, number>
): Record<BuildingType, BuildingConfig> => {
  const out = { ...BUILDINGS };
  (Object.keys(out) as BuildingType[]).forEach((t) => {
    const cost = genome[`buildings.${t}.cost`];
    const popGen = genome[`buildings.${t}.popGen`];
    const incomeGen = genome[`buildings.${t}.incomeGen`];
    const nextPop = typeof popGen === 'number' ? popGen : out[t].popGen;
    const nextInc = typeof incomeGen === 'number' ? incomeGen : out[t].incomeGen;
    const descParts: string[] = [];
    if (nextPop > 0) descParts.push(`+${nextPop} Pop/day`);
    if (nextInc > 0) descParts.push(`+$${nextInc}/day`);
    out[t] = {
      ...out[t],
      cost: typeof cost === 'number' ? cost : out[t].cost,
      popGen: nextPop,
      incomeGen: nextInc,
      description: t !== BuildingType.None && t !== BuildingType.Road && descParts.length > 0
        ? descParts.join(' · ')
        : out[t].description,
    };
  });
  return out;
};

const ARCH_STYLE_LABELS = ['Classic', 'Sci-Fi Domes', 'Crystal Pyramids', 'Floating Islands'];
const CITIZEN_SHAPE_LABELS = ['Blocky', 'Orbs', 'Cones'];

const getWorldVal = (genome: Record<string, number>, key: keyof WorldRules): number => {
  const v = genome[`world.${key}`];
  return typeof v === 'number' ? v : DEFAULT_WORLD_RULES[key];
};

const mergeGenomeIntoWorldRules = (genome: Record<string, number>): WorldRules => ({
  tickRateMs: getWorldVal(genome, 'tickRateMs'),
  maxPopPerHouse: getWorldVal(genome, 'maxPopPerHouse'),
  taxPerPop: getWorldVal(genome, 'taxPerPop'),
  buildingScale: getWorldVal(genome, 'buildingScale'),
  buildingTwist: getWorldVal(genome, 'buildingTwist'),
  archStyle: getWorldVal(genome, 'archStyle'),
  sunHour: getWorldVal(genome, 'sunHour'),
  biomeHue: getWorldVal(genome, 'biomeHue'),
  buildingHue: getWorldVal(genome, 'buildingHue'),
  neonGlow: getWorldVal(genome, 'neonGlow'),
  terrainRelief: getWorldVal(genome, 'terrainRelief'),
  citizenScale: getWorldVal(genome, 'citizenScale'),
  citizenSpeed: getWorldVal(genome, 'citizenSpeed'),
  citizenShape: getWorldVal(genome, 'citizenShape'),
  carScale: getWorldVal(genome, 'carScale'),
  birdScale: getWorldVal(genome, 'birdScale'),
  cloudScale: getWorldVal(genome, 'cloudScale'),
  densityBoost: getWorldVal(genome, 'densityBoost'),
});

// "buildings.Industrial.cost" -> "Industrial cost 400->350"
const formatGenomeMutation = (m: GenomeMutation): string => {
  const parts = m.key.split('.');
  if (parts[0] === 'world') {
    if (parts[1] === 'archStyle') {
      return `archStyle ${ARCH_STYLE_LABELS[m.from] ?? m.from}\u2192${ARCH_STYLE_LABELS[m.to] ?? m.to}`;
    }
    if (parts[1] === 'citizenShape') {
      return `citizenShape ${CITIZEN_SHAPE_LABELS[m.from] ?? m.from}\u2192${CITIZEN_SHAPE_LABELS[m.to] ?? m.to}`;
    }
    return `${parts[1]} ${m.from}\u2192${m.to}`;
  }
  const [, building, field] = parts;
  const fieldLabel = field === 'cost' ? 'cost' : field === 'popGen' ? 'pop/day' : 'income/day';
  return `${building} ${fieldLabel} ${m.from}\u2192${m.to}`;
};

const PERSIST_KEY = 'skymetropolis_live_state_v1';

interface PersistedCityState {
  gameStarted: boolean;
  aiEnabled: boolean;
  autonomousMode: boolean;
  genomeMode: boolean;
  codeLoopMode: boolean;
  autoReloadCode: boolean;
  providerMode: LlmProviderMode;
  grid: Grid;
  stats: CityStats;
  eraIndex: number;
  currentGoal: AIGoal | null;
  newsFeed: NewsItem[];
}

const loadPersistedState = (): Partial<PersistedCityState> | null => {
  try {
    const raw = window.localStorage.getItem(PERSIST_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    if (!parsed || typeof parsed !== 'object') return null;
    return parsed as Partial<PersistedCityState>;
  } catch {
    return null;
  }
};

function App() {
  const savedInit = useRef<Partial<PersistedCityState> | null>(null);
  if (savedInit.current === null && typeof window !== 'undefined') {
    savedInit.current = loadPersistedState() || {};
  }
  const initial = savedInit.current || {};

  // --- Game State ---
  const [gameStarted, setGameStarted] = useState<boolean>(Boolean(initial.gameStarted));
  const [aiEnabled, setAiEnabled] = useState<boolean>(initial.aiEnabled ?? true);
  const [autonomousMode, setAutonomousMode] = useState<boolean>(initial.autonomousMode ?? true);
  const [lastAiThought, setLastAiThought] = useState<string | null>(null);

  const [grid, setGrid] = useState<Grid>(() =>
    Array.isArray(initial.grid) && initial.grid.length === GRID_SIZE ? initial.grid : createInitialGrid()
  );
  const [stats, setStats] = useState<CityStats>(() =>
    initial.stats && typeof initial.stats.money === 'number'
      ? initial.stats
      : { money: INITIAL_MONEY, population: 0, day: 1 }
  );
  const [selectedTool, setSelectedTool] = useState<BuildingType>(BuildingType.Road);
  
  // --- AI State ---
  const [currentGoal, setCurrentGoal] = useState<AIGoal | null>(initial.currentGoal ?? null);
  const [isGeneratingGoal, setIsGeneratingGoal] = useState(false);
  const [newsFeed, setNewsFeed] = useState<NewsItem[]>(() =>
    Array.isArray(initial.newsFeed) ? initial.newsFeed.slice(-15) : []
  );
  const [aiError, setAiError] = useState<AIErrorState | null>(null);
  const [providerMode, setProviderMode] = useState<LlmProviderMode>(initial.providerMode ?? 'auto');
  const [nvidiaModel, setNvidiaModel] = useState<string>('nvidia/nemotron-3.5-bolt-e4b');
  const [geminiModel, setGeminiModel] = useState<string>('gemini-3-flash-preview');
  const [llmStatus, setLlmStatus] = useState<LlmStatusSnapshot | null>(null);
  const [lastProvenance, setLastProvenance] = useState<LlmProvenance | null>(null);
  const [isManualStepping, setIsManualStepping] = useState<boolean>(false);

  // --- Genome Loop State (live rules mutated by the loop) ---
  const [liveBuildings, setLiveBuildings] = useState<Record<BuildingType, BuildingConfig>>(BUILDINGS);
  const [worldRules, setWorldRules] = useState<WorldRules>(DEFAULT_WORLD_RULES);
  const [genomeMode, setGenomeMode] = useState<boolean>(initial.genomeMode ?? true);
  const [lastGenome, setLastGenome] = useState<GenomeMutationEntry | null>(null);
  const [isEvolvingGenome, setIsEvolvingGenome] = useState(false);
  const [eraIndex, setEraIndex] = useState<number>(
    typeof initial.eraIndex === 'number' ? Math.max(0, Math.min(HUMAN_ERAS.length - 1, initial.eraIndex)) : 0
  );

  // --- Live Code Mutator State (unrestricted file-level self-modification) ---
  const [codeLoopMode, setCodeLoopMode] = useState<boolean>(initial.codeLoopMode ?? true);
  const [autoReloadCode, setAutoReloadCode] = useState<boolean>(initial.autoReloadCode ?? true);
  const [codeSnapshot, setCodeSnapshot] = useState<CodeMutatorSnapshot | null>(null);
  const [isMutatingCode, setIsMutatingCode] = useState(false);
  const [pendingCodeReload, setPendingCodeReload] = useState<string | null>(null);
  
  // Refs for accessing state inside intervals without dependencies
  const gridRef = useRef(grid);
  const statsRef = useRef(stats);
  const goalRef = useRef(currentGoal);
  const aiEnabledRef = useRef(aiEnabled);
  const autonomousModeRef = useRef(autonomousMode);
  const llmConfigRef = useRef<LlmConfigSelection>({
    provider: providerMode,
    nvidiaModel: 'nvidia/nemotron-3.5-bolt-e4b',
    geminiModel: 'gemini-3-flash-preview',
  });
  const llmStatusRef = useRef<LlmStatusSnapshot | null>(null);
  const isGeneratingGoalRef = useRef(false);
  const lastNewsFetchRef = useRef(0);
  const lastPlanFetchRef = useRef(0);
  const actionQueueRef = useRef<AutonomousAction[]>([]);
  const gameStartTimeRef = useRef(0);
  const liveBuildingsRef = useRef(liveBuildings);
  const worldRulesRef = useRef(worldRules);
  const genomeModeRef = useRef(genomeMode);
  const codeLoopModeRef = useRef(codeLoopMode);
  const autoReloadCodeRef = useRef(autoReloadCode);
  const eraIndexRef = useRef(eraIndex);
  const newsFeedRef = useRef(newsFeed);

  // Sync refs
  useEffect(() => { gridRef.current = grid; }, [grid]);
  useEffect(() => { statsRef.current = stats; }, [stats]);
  useEffect(() => { goalRef.current = currentGoal; }, [currentGoal]);
  useEffect(() => { aiEnabledRef.current = aiEnabled; }, [aiEnabled]);
  useEffect(() => { autonomousModeRef.current = autonomousMode; }, [autonomousMode]);
  useEffect(() => { liveBuildingsRef.current = liveBuildings; }, [liveBuildings]);
  useEffect(() => { worldRulesRef.current = worldRules; }, [worldRules]);
  useEffect(() => { genomeModeRef.current = genomeMode; }, [genomeMode]);
  useEffect(() => { codeLoopModeRef.current = codeLoopMode; }, [codeLoopMode]);
  useEffect(() => { autoReloadCodeRef.current = autoReloadCode; }, [autoReloadCode]);
  useEffect(() => { eraIndexRef.current = eraIndex; }, [eraIndex]);
  useEffect(() => { newsFeedRef.current = newsFeed; }, [newsFeed]);
  useEffect(() => { llmStatusRef.current = llmStatus; }, [llmStatus]);
  useEffect(() => {
    llmConfigRef.current = { provider: providerMode, nvidiaModel, geminiModel };
  }, [providerMode, nvidiaModel, geminiModel]);

  const persistNow = useCallback(() => {
    try {
      const payload: PersistedCityState = {
        gameStarted,
        aiEnabled: aiEnabledRef.current,
        autonomousMode: autonomousModeRef.current,
        genomeMode: genomeModeRef.current,
        codeLoopMode: codeLoopModeRef.current,
        autoReloadCode: autoReloadCodeRef.current,
        providerMode: llmConfigRef.current.provider,
        grid: gridRef.current,
        stats: statsRef.current,
        eraIndex: eraIndexRef.current,
        currentGoal: goalRef.current,
        newsFeed: newsFeedRef.current.slice(-15),
      };
      window.localStorage.setItem(PERSIST_KEY, JSON.stringify(payload));
    } catch {
      // Ignore storage quota errors
    }
  }, [gameStarted]);

  useEffect(() => {
    if (!gameStarted) return;
    persistNow();
  }, [gameStarted, grid, stats, eraIndex, currentGoal, aiEnabled, autonomousMode, genomeMode, codeLoopMode, autoReloadCode, providerMode, persistNow]);

  const isSelectedProviderConfigured = useCallback(
    (provider: LlmProviderMode, status: LlmStatusSnapshot | null): boolean => {
      if (!status) return true; // unknown yet; allow probe
      if (provider === 'nvidia') return status.nvidia.configured && !status.nvidia.disabled;
      if (provider === 'gemini') return status.gemini.configured && !status.gemini.disabled;
      return (
        (status.nvidia.configured && !status.nvidia.disabled) ||
        (status.gemini.configured && !status.gemini.disabled)
      );
    },
    []
  );

  const refreshLlmStatus = useCallback(async () => {
    const status = await fetchLlmStatus();
    if (status) {
      llmStatusRef.current = status;
      setLlmStatus(status);
    }
    return status;
  }, []);

  useEffect(() => {
    refreshLlmStatus();
  }, [refreshLlmStatus]);

  const handleChangeProvider = useCallback((mode: LlmProviderMode) => {
    setProviderMode(mode);
    llmConfigRef.current = { ...llmConfigRef.current, provider: mode };
    clearRateLimitCooldown();
    setAiError(null);
    refreshLlmStatus();
  }, [refreshLlmStatus]);

  // --- AI Logic Wrappers ---

  const addNewsItem = useCallback((item: NewsItem) => {
    setNewsFeed(prev => [...prev.slice(-12), item]); // Keep last few
  }, []);

  const handleGeminiFailure = useCallback((err: unknown): number => {
    if (err instanceof GeminiServiceError) {
      const retrySec = err.retryAfterSeconds ?? (err.isRateLimit ? 30 : 0);
      setAiError({
        message: err.message,
        isRateLimit: err.isRateLimit,
        retryAt: retrySec > 0 ? Date.now() + retrySec * 1000 : undefined,
      });
      if (err.isRateLimit) {
        console.warn(err.message);
        return retrySec;
      }
    }
    const msg = err instanceof Error ? err.message : String(err);
    setAiError({ message: msg, isRateLimit: false });
    return 0;
  }, []);

  // Automatically clear expired rate-limit error banner
  useEffect(() => {
    if (!aiError?.retryAt) return;
    const ms = Math.max(0, aiError.retryAt - Date.now()) + 250;
    const timer = setTimeout(() => {
      setAiError(prev => (prev?.retryAt && prev.retryAt <= Date.now() ? null : prev));
    }, ms);
    return () => clearTimeout(timer);
  }, [aiError]);

  // --- Genome Loop (rules-level mutations of the running game) ---

  const refreshGenome = useCallback(async () => {
    try {
      const res = await fetch('/api/genome');
      if (!res.ok) return;
      const snap = (await res.json()) as GenomeSnapshot;
      setLiveBuildings(mergeGenomeIntoBuildings(snap.genome));
      setWorldRules(mergeGenomeIntoWorldRules(snap.genome));
      const last = snap.ledger[snap.ledger.length - 1];
      if (last) setLastGenome(last);
    } catch {
      // Genome server unavailable - static rules from constants.tsx stay in effect.
    }
  }, []);

  useEffect(() => {
    refreshGenome();
  }, [refreshGenome]);

  const runGenomeCycle = useCallback(async (force = false) => {
    if (!force && !genomeModeRef.current) return;
    setIsEvolvingGenome(true);
    try {
      const counts: Record<string, number> = {};
      gridRef.current.flat().forEach(tile => {
        if (tile.buildingType !== BuildingType.None) {
          counts[tile.buildingType] = (counts[tile.buildingType] || 0) + 1;
        }
      });

      const res = await fetch('/api/genome/evolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          day: statsRef.current.day,
          money: statsRef.current.money,
          population: statsRef.current.population,
          buildingCounts: counts,
          provider: llmConfigRef.current.provider,
          nvidiaModel: llmConfigRef.current.nvidiaModel,
          geminiModel: llmConfigRef.current.geminiModel,
        }),
      });
      if (!res.ok) return;

      const data = await res.json();
      if (data?.applied && data.entry) {
        const entry = data.entry as GenomeMutationEntry;
        setLiveBuildings(mergeGenomeIntoBuildings(data.snapshot.genome));
        setWorldRules(mergeGenomeIntoWorldRules(data.snapshot.genome));
        setLastGenome(entry);
        addNewsItem({
          id: Date.now().toString() + Math.random(),
          text: `GENOME #${entry.run} (${entry.leg}): ${entry.mutations.map(formatGenomeMutation).join(', ')}. ${entry.reasoning}`,
          type: 'neutral',
        });
      } else if (force && data?.message) {
        addNewsItem({
          id: Date.now().toString() + Math.random(),
          text: `GENOME: ${data.message}`,
          type: 'neutral',
        });
      }
    } catch {
      // Genome errors are non-fatal - the game keeps running on current rules.
    } finally {
      setIsEvolvingGenome(false);
    }
  }, [addNewsItem]);

  const handleEvolveNow = useCallback(() => {
    runGenomeCycle(true);
  }, [runGenomeCycle]);

  useEffect(() => {
    if (!gameStarted || !genomeMode) return;
    const warmup = setTimeout(() => { runGenomeCycle(); }, 6000);
    const timer = setInterval(() => { runGenomeCycle(); }, 30000);
    return () => { clearTimeout(warmup); clearInterval(timer); };
  }, [gameStarted, genomeMode, runGenomeCycle]);

  // --- Live Code Mutator (unrestricted live file self-modification) ---

  const refreshCodeStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/code/status');
      if (!res.ok) return;
      const snap = (await res.json()) as CodeMutatorSnapshot;
      setCodeSnapshot(snap);
    } catch {
      // Non-fatal
    }
  }, []);

  useEffect(() => {
    refreshCodeStatus();
  }, [refreshCodeStatus]);

  const scheduleClientReload = useCallback((files: string[]) => {
    persistNow();
    setPendingCodeReload(files.join(', '));
    if (autoReloadCodeRef.current) {
      setTimeout(() => {
        persistNow();
        window.location.reload();
      }, 1600);
    }
  }, [persistNow]);

  const runCodeEvolutionCycle = useCallback(async (opts?: {
    force?: boolean;
    instruction?: string;
    targetFiles?: string[];
    skipVerify?: boolean;
  }) => {
    if (!opts?.force && !codeLoopModeRef.current) return;
    setIsMutatingCode(true);
    try {
      const counts: Record<string, number> = {};
      gridRef.current.flat().forEach(tile => {
        if (tile.buildingType !== BuildingType.None) {
          counts[tile.buildingType] = (counts[tile.buildingType] || 0) + 1;
        }
      });

      const era = HUMAN_ERAS[eraIndexRef.current] || HUMAN_ERAS[0];
      const res = await fetch('/api/code/evolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          day: statsRef.current.day,
          money: statsRef.current.money,
          population: statsRef.current.population,
          eraName: era.name,
          buildingCounts: counts,
          targetFiles: opts?.targetFiles,
          instruction: opts?.instruction,
          skipVerify: Boolean(opts?.skipVerify),
          provider: llmConfigRef.current.provider,
          nvidiaModel: llmConfigRef.current.nvidiaModel,
          geminiModel: llmConfigRef.current.geminiModel,
        }),
      });
      const data = await res.json().catch(() => null);
      if (data?.snapshot) setCodeSnapshot(data.snapshot);

      if (data?.applied && data.entry) {
        const ghTag = data.entry.githubCommitSha
          ? ` → main (${String(data.entry.githubCommitSha).slice(0, 7)})`
          : data.entry.githubSyncError
            ? ` (GH sync skipped: ${data.entry.githubSyncError.slice(0, 60)})`
            : '';
        addNewsItem({
          id: Date.now().toString() + Math.random(),
          text: `CODE #${data.entry.run} [${data.entry.files.join(', ')}]${ghTag}: ${data.entry.reasoning}`,
          type: 'positive',
        });
        if (data.clientReloadRecommended) {
          scheduleClientReload(data.entry.files);
        }
      } else if (data?.scar) {
        addNewsItem({
          id: Date.now().toString() + Math.random(),
          text: `CODE SCAR #${data.scar.run} [${data.scar.files.join(', ')}]: rolled back (${data.scar.error.slice(0, 90)})`,
          type: 'negative',
        });
      } else if (opts?.force && data?.message) {
        addNewsItem({
          id: Date.now().toString() + Math.random(),
          text: `CODE MUTATOR: ${data.message}`,
          type: 'neutral',
        });
      }
      return data;
    } catch {
      return null;
    } finally {
      setIsMutatingCode(false);
    }
  }, [addNewsItem, scheduleClientReload]);

  const handleMutateCodeNow = useCallback(() => {
    runCodeEvolutionCycle({ force: true });
  }, [runCodeEvolutionCycle]);

  const handleRevertCodeMutation = useCallback(async (run?: number) => {
    try {
      const res = await fetch('/api/code/revert', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(run ? { run } : {}),
      });
      const data = await res.json().catch(() => null);
      if (data?.snapshot) setCodeSnapshot(data.snapshot);
      if (data?.reverted) {
        const ghTag = data.github?.synced && data.github?.sha ? ` → main (${String(data.github.sha).slice(0, 7)})` : '';
        addNewsItem({
          id: Date.now().toString() + Math.random(),
          text: `CODE REVERT #${data.run}${ghTag}: restored previous file snapshot.`,
          type: 'neutral',
        });
        if (data.clientReloadRecommended) {
          scheduleClientReload([`Revert #${data.run}`]);
        }
      }
      return data;
    } catch {
      return null;
    }
  }, [addNewsItem, scheduleClientReload]);

  const handleResetWorld = useCallback(() => {
    try {
      window.localStorage.removeItem(PERSIST_KEY);
    } catch {}
    setGrid(createInitialGrid());
    setStats({ money: INITIAL_MONEY, population: 0, day: 1 });
    setEraIndex(0);
    setCurrentGoal(null);
    setNewsFeed([]);
    actionQueueRef.current = [];
    setGameStarted(false);
  }, []);

  useEffect(() => {
    if (!gameStarted || !codeLoopMode) return;
    const warmup = setTimeout(() => { runCodeEvolutionCycle(); }, 16000);
    const timer = setInterval(() => { runCodeEvolutionCycle(); }, 55000);
    return () => { clearTimeout(warmup); clearInterval(timer); };
  }, [gameStarted, codeLoopMode, runCodeEvolutionCycle]);

  const buildEraFallbackGoal = useCallback((idx: number): AIGoal => {
    const era = HUMAN_ERAS[idx] || HUMAN_ERAS[0];
    const fb = era.fallbackGoal;
    let targetValue = fb.targetValue;
    if (fb.targetType === 'building_count' && fb.buildingType) {
      const currentCount = gridRef.current.flat().filter(t => t.buildingType === fb.buildingType).length;
      targetValue = Math.max(fb.targetValue, currentCount + 2);
    } else if (fb.targetType === 'population') {
      targetValue = Math.max(fb.targetValue, statsRef.current.population + 25);
    } else if (fb.targetType === 'money') {
      targetValue = Math.max(fb.targetValue, statsRef.current.money + 500);
    }
    return {
      ...fb,
      targetValue,
      eraName: era.name,
      humaneFocus: era.humaneFocus,
      completed: false,
    };
  }, []);

  const fetchNewGoal = useCallback(async (targetEraIdx?: number) => {
    if (isGeneratingGoalRef.current || !aiEnabledRef.current) return;
    const activeEraIdx = typeof targetEraIdx === 'number' ? targetEraIdx : eraIndexRef.current;
    const era = HUMAN_ERAS[activeEraIdx] || HUMAN_ERAS[0];

    if (!isSelectedProviderConfigured(llmConfigRef.current.provider, llmStatusRef.current)) {
      setCurrentGoal(buildEraFallbackGoal(activeEraIdx));
      setAiError({
        message: 'No LLM API key configured. Using curated Stone Age to Present Day humane goals. Add GEMINI_API_KEY or NVIDIA_API_KEY in Settings > Secrets for dynamic AI generation.',
        isRateLimit: false,
      });
      return;
    }

    if (llmConfigRef.current.provider !== 'nvidia') {
      const rateRem = getRateLimitRemainingSeconds();
      if (rateRem > 0) {
        setCurrentGoal(buildEraFallbackGoal(activeEraIdx));
        setTimeout(() => fetchNewGoal(activeEraIdx), (rateRem + 1) * 1000);
        return;
      }
    }

    isGeneratingGoalRef.current = true;
    setIsGeneratingGoal(true);
    await new Promise(r => setTimeout(r, 300));

    try {
      const res = await generateCityGoal(statsRef.current, gridRef.current, llmConfigRef.current, liveBuildingsRef.current, era);
      if (res?.goal) {
        setCurrentGoal(res.goal);
        setLastProvenance(res.provenance);
        setAiError(null);
      } else {
        setCurrentGoal(buildEraFallbackGoal(activeEraIdx));
      }
    } catch (err) {
      setCurrentGoal(buildEraFallbackGoal(activeEraIdx));
      const retrySec = handleGeminiFailure(err);
      const isNotConfigured = err instanceof GeminiServiceError && err.status === 503;
      if (isNotConfigured) {
        refreshLlmStatus();
      } else if (aiEnabledRef.current && retrySec > 0) {
        setTimeout(() => fetchNewGoal(activeEraIdx), (retrySec + 1) * 1000);
      }
    } finally {
      isGeneratingGoalRef.current = false;
      setIsGeneratingGoal(false);
    }
  }, [buildEraFallbackGoal, handleGeminiFailure, isSelectedProviderConfigured, refreshLlmStatus]);

  const fetchNews = useCallback(async () => {
    const now = Date.now();
    if (!aiEnabledRef.current) return;
    if (!isSelectedProviderConfigured(llmConfigRef.current.provider, llmStatusRef.current)) return;
    if (llmConfigRef.current.provider !== 'nvidia' && getRateLimitRemainingSeconds() > 0) return;
    if (now - lastNewsFetchRef.current < 45000) return;
    if (Math.random() > 0.35) return;

    lastNewsFetchRef.current = now;
    try {
      const era = HUMAN_ERAS[eraIndexRef.current] || HUMAN_ERAS[0];
      const res = await generateNewsEvent(statsRef.current, null, llmConfigRef.current, era);
      if (res?.news) {
        addNewsItem(res.news);
        setLastProvenance(res.provenance);
        setAiError(null);
      }
    } catch (err) {
      if (err instanceof GeminiServiceError && err.status === 503) {
        refreshLlmStatus();
      }
      handleGeminiFailure(err);
    }
  }, [addNewsItem, handleGeminiFailure, isSelectedProviderConfigured, refreshLlmStatus]);


  // --- Initial Setup ---
  useEffect(() => {
    if (!gameStarted) return;

    const startEra = HUMAN_ERAS[eraIndexRef.current] || HUMAN_ERAS[0];
    if (newsFeedRef.current.length === 0) {
      addNewsItem({ id: Date.now().toString(), text: `Dawn of Humanity: ${startEra.name} (${startEra.period}) begins on a new world.`, type: 'positive' });
    }
    (async () => {
      await refreshLlmStatus();
      if (aiEnabledRef.current && !goalRef.current) {
        fetchNewGoal(eraIndexRef.current);
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [gameStarted]);


  // --- Game Loop ---
  useEffect(() => {
    if (!gameStarted) return;

    const intervalId = setInterval(() => {
      // 1. Calculate income/pop gen
      let dailyIncome = 0;
      let dailyPopGrowth = 0;
      let buildingCounts: Record<string, number> = {};

      gridRef.current.flat().forEach(tile => {
        if (tile.buildingType !== BuildingType.None) {
          const config = liveBuildingsRef.current[tile.buildingType] || BUILDINGS[tile.buildingType];
          dailyIncome += config.incomeGen;
          dailyPopGrowth += config.popGen;
          buildingCounts[tile.buildingType] = (buildingCounts[tile.buildingType] || 0) + 1;
        }
      });

      // Cap population growth by residential count using live genome cap
      const resCount = buildingCounts[BuildingType.Residential] || 0;
      const maxPop = resCount * worldRulesRef.current.maxPopPerHouse;

      // 2. Update Stats
      setStats(prev => {
        let newPop = prev.population + dailyPopGrowth;
        if (newPop > maxPop) newPop = maxPop; // limit
        if (resCount === 0 && prev.population > 0) newPop = Math.max(0, prev.population - 5); // people leave if no homes

        const civicTax = Math.round((newPop / 10) * worldRulesRef.current.taxPerPop);
        const newStats = {
          money: Math.max(0, prev.money + dailyIncome + civicTax),
          population: newPop,
          day: prev.day + 1,
        };
        
        // 3. Check Goal Completion
        const goal = goalRef.current;
        if (aiEnabledRef.current && goal && !goal.completed) {
          let isMet = false;
          if (goal.targetType === 'money' && newStats.money >= goal.targetValue) isMet = true;
          if (goal.targetType === 'population' && newStats.population >= goal.targetValue) isMet = true;
          if (goal.targetType === 'building_count' && goal.buildingType) {
            if ((buildingCounts[goal.buildingType] || 0) >= goal.targetValue) isMet = true;
          }

          if (isMet) {
            setCurrentGoal({ ...goal, completed: true });
          }
        }

        return newStats;
      });

      // 4. Trigger news
      fetchNews();

    }, worldRules.tickRateMs);

    return () => clearInterval(intervalId);
  }, [fetchNews, gameStarted, worldRules.tickRateMs]);


  // --- Interaction Logic ---

  const handleTileClick = useCallback((x: number, y: number) => {
    if (!gameStarted) return; // Prevent clicking through start screen

    const currentGrid = gridRef.current;
    const currentStats = statsRef.current;
    const tool = selectedTool; // Capture current tool
    
    if (x < 0 || x >= GRID_SIZE || y < 0 || y >= GRID_SIZE) return;

    const currentTile = currentGrid[y][x];
    const buildingConfig = liveBuildingsRef.current[tool] || BUILDINGS[tool];

    // Bulldoze logic
    if (tool === BuildingType.None) {
      if (currentTile.buildingType !== BuildingType.None) {
        const demolishCost = 5;
        if (currentStats.money >= demolishCost) {
            const newGrid = currentGrid.map(row => [...row]);
            newGrid[y][x] = { ...currentTile, buildingType: BuildingType.None };
            setGrid(newGrid);
            setStats(prev => ({ ...prev, money: prev.money - demolishCost }));
            // Sound effect here
        } else {
            addNewsItem({id: Date.now().toString(), text: "Cannot afford demolition costs.", type: 'negative'});
        }
      }
      return;
    }

    // Placement Logic
    if (currentTile.buildingType === BuildingType.None) {
      if (currentStats.money >= buildingConfig.cost) {
        // Deduct cost
        setStats(prev => ({ ...prev, money: prev.money - buildingConfig.cost }));
        
        // Place building
        const newGrid = currentGrid.map(row => [...row]);
        newGrid[y][x] = { ...currentTile, buildingType: tool };
        setGrid(newGrid);
        // Sound effect here
      } else {
        // Not enough money feedback
        addNewsItem({id: Date.now().toString() + Math.random(), text: `Treasury insufficient for ${buildingConfig.name}.`, type: 'negative'});
      }
    }
  }, [selectedTool, addNewsItem, gameStarted]);

  const handleClaimReward = useCallback(() => {
    const goal = goalRef.current;
    if (goal && goal.completed) {
      setStats(prev => ({ ...prev, money: prev.money + goal.reward }));
      const nextEraIdx = Math.min(HUMAN_ERAS.length - 1, eraIndexRef.current + 1);
      const advanced = nextEraIdx > eraIndexRef.current;
      eraIndexRef.current = nextEraIdx;
      setEraIndex(nextEraIdx);

      const nextEra = HUMAN_ERAS[nextEraIdx];
      addNewsItem({
        id: Date.now().toString(),
        text: advanced
          ? `Humane milestone achieved (+$${goal.reward})! Humanity advances to the ${nextEra.name} (${nextEra.period}).`
          : `Humane milestone achieved! $${goal.reward} deposited to civic reserves.`,
        type: 'positive',
      });
      setCurrentGoal(null);
      fetchNewGoal(nextEraIdx);
    }
  }, [addNewsItem, fetchNewGoal]);

  const isExecutingAutoActionRef = useRef(false);

  const executeSingleAction = useCallback((decision: AutonomousAction): boolean => {
    const goal = goalRef.current;
    const currentGrid = gridRef.current;
    const currentStats = statsRef.current;

    if (decision.action === 'claim' && goal && goal.completed) {
      handleClaimReward();
      return true;
    }

    if (decision.action === 'build' && decision.x !== undefined && decision.y !== undefined && decision.buildingType) {
      const x = Math.round(Number(decision.x));
      const y = Math.round(Number(decision.y));
      const bType = decision.buildingType;
      if (bType !== BuildingType.None && BUILDINGS[bType] && x >= 0 && x < GRID_SIZE && y >= 0 && y < GRID_SIZE) {
        const config = liveBuildingsRef.current[bType] || BUILDINGS[bType];
        if (config && currentGrid[y][x].buildingType === BuildingType.None && currentStats.money >= config.cost) {
          setStats(prev => ({ ...prev, money: prev.money - config.cost }));
          const newGrid = currentGrid.map(row => [...row]);
          newGrid[y][x] = { ...newGrid[y][x], buildingType: bType };
          setGrid(newGrid);
          addNewsItem({
            id: Date.now().toString() + Math.random(),
            text: `AI Mayor built ${config.name} at (${x}, ${y}).`,
            type: 'positive',
          });
          return true;
        }
      }
    }

    if (decision.action === 'bulldoze' && decision.x !== undefined && decision.y !== undefined) {
      const x = decision.x;
      const y = decision.y;
      if (x >= 0 && x < GRID_SIZE && y >= 0 && y < GRID_SIZE) {
        const tile = currentGrid[y][x];
        if (tile.buildingType !== BuildingType.None && currentStats.money >= 5) {
          setStats(prev => ({ ...prev, money: prev.money - 5 }));
          const newGrid = currentGrid.map(row => [...row]);
          newGrid[y][x] = { ...newGrid[y][x], buildingType: BuildingType.None };
          setGrid(newGrid);
          return true;
        }
      }
    }

    return false;
  }, [addNewsItem, handleClaimReward]);

  const runAutonomousStep = useCallback(async () => {
    if (!autonomousModeRef.current || !aiEnabledRef.current || isExecutingAutoActionRef.current) return;
    isExecutingAutoActionRef.current = true;

    try {
      const goal = goalRef.current;
      if (goal && goal.completed) {
        handleClaimReward();
        return;
      }

      // 1. Execute next queued action from the current AI strategic plan (no API call needed)
      while (actionQueueRef.current.length > 0) {
        const nextAction = actionQueueRef.current.shift()!;
        if (nextAction.reasoning) {
          setLastAiThought(nextAction.reasoning);
        }
        if (executeSingleAction(nextAction)) {
          return;
        }
      }

      // 2. Need a new strategic plan from LLM: enforce cooldown & pacing (min 20s between plans, 4s after start)
      if (!isSelectedProviderConfigured(llmConfigRef.current.provider, llmStatusRef.current)) {
        setAiError({
          message: 'No LLM API key configured. Add GEMINI_API_KEY or NVIDIA_API_KEY in Settings > Secrets to enable AI Advisor & Autopilot.',
          isRateLimit: false,
        });
        return;
      }

      const now = Date.now();
      if (now - gameStartTimeRef.current < 4000) return;
      if (llmConfigRef.current.provider !== 'nvidia' && getRateLimitRemainingSeconds() > 0) return;
      if (now - lastPlanFetchRef.current < 20000) return;

      lastPlanFetchRef.current = now;
      const era = HUMAN_ERAS[eraIndexRef.current] || HUMAN_ERAS[0];
      const res = await decideAutonomousPlan(statsRef.current, gridRef.current, goalRef.current, llmConfigRef.current, liveBuildingsRef.current, era);
      setAiError(null);

      if (res?.plan && Array.isArray(res.plan.actions) && res.plan.actions.length > 0) {
        setLastProvenance(res.provenance);
        setLastAiThought(res.plan.reasoning);
        addNewsItem({ id: Date.now().toString(), text: `AI Mayor Plan: ${res.plan.reasoning}`, type: 'neutral' });
        actionQueueRef.current = [...res.plan.actions];

        // Immediately execute the first step of the new plan
        while (actionQueueRef.current.length > 0) {
          const first = actionQueueRef.current.shift()!;
          if (executeSingleAction(first)) break;
        }
      }
    } catch (err) {
      if (err instanceof GeminiServiceError && err.status === 503) {
        refreshLlmStatus();
      }
      handleGeminiFailure(err);
    } finally {
      isExecutingAutoActionRef.current = false;
    }
  }, [addNewsItem, executeSingleAction, handleClaimReward, handleGeminiFailure, isSelectedProviderConfigured, refreshLlmStatus]);

  const handleManualStep = useCallback(async () => {
    if (!aiEnabledRef.current || isExecutingAutoActionRef.current) return;
    isExecutingAutoActionRef.current = true;
    setIsManualStepping(true);

    try {
      const goal = goalRef.current;
      if (goal && goal.completed) {
        handleClaimReward();
        return;
      }

      while (actionQueueRef.current.length > 0) {
        const nextAction = actionQueueRef.current.shift()!;
        if (nextAction.reasoning) {
          setLastAiThought(nextAction.reasoning);
        }
        if (executeSingleAction(nextAction)) {
          return;
        }
      }

      const era = HUMAN_ERAS[eraIndexRef.current] || HUMAN_ERAS[0];
      const res = await decideAutonomousPlan(statsRef.current, gridRef.current, goalRef.current, llmConfigRef.current, liveBuildingsRef.current, era);
      setAiError(null);

      if (res?.plan && Array.isArray(res.plan.actions) && res.plan.actions.length > 0) {
        setLastProvenance(res.provenance);
        setLastAiThought(res.plan.reasoning);
        addNewsItem({ id: Date.now().toString(), text: `AI Mayor Plan: ${res.plan.reasoning}`, type: 'neutral' });
        actionQueueRef.current = [...res.plan.actions];

        while (actionQueueRef.current.length > 0) {
          const first = actionQueueRef.current.shift()!;
          if (executeSingleAction(first)) break;
        }
      }
    } catch (err) {
      handleGeminiFailure(err);
    } finally {
      isExecutingAutoActionRef.current = false;
      setIsManualStepping(false);
      refreshLlmStatus();
    }
  }, [addNewsItem, executeSingleAction, handleClaimReward, handleGeminiFailure, refreshLlmStatus]);

  useEffect(() => {
    if (!gameStarted || !autonomousMode) return;
    const timer = setInterval(() => {
      runAutonomousStep();
    }, 3000);
    return () => clearInterval(timer);
  }, [gameStarted, autonomousMode, runAutonomousStep]);

  const handleStart = (enabled: boolean, auto: boolean, provider: LlmProviderMode) => {
    gameStartTimeRef.current = Date.now();
    lastNewsFetchRef.current = Date.now() - 20000;
    clearRateLimitCooldown();
    setProviderMode(provider);
    llmConfigRef.current = { ...llmConfigRef.current, provider };
    setAiEnabled(enabled);
    setAutonomousMode(auto);
    setGameStarted(true);
  };

  return (
    <div className="relative w-screen h-screen overflow-hidden selection:bg-transparent selection:text-transparent bg-sky-900">
      {/* 3D Rendering Layer - Always visible now, providing background for start screen */}
      <SceneErrorBoundary>
        <IsoMap 
          grid={grid} 
          onTileClick={handleTileClick} 
          hoveredTool={selectedTool}
          population={stats.population}
          worldRules={worldRules}
          eraIndex={eraIndex}
        />
      </SceneErrorBoundary>
      
      {/* Start Screen Overlay */}
      {!gameStarted && (
        <StartScreen onStart={handleStart} />
      )}

      {/* UI Layer */}
      {gameStarted && (
        <UIOverlay
          stats={stats}
          selectedTool={selectedTool}
          onSelectTool={setSelectedTool}
          currentGoal={currentGoal}
          newsFeed={newsFeed}
          onClaimReward={handleClaimReward}
          isGeneratingGoal={isGeneratingGoal}
          aiEnabled={aiEnabled}
          autonomousMode={autonomousMode}
          onToggleAutonomous={setAutonomousMode}
          lastAiThought={lastAiThought}
          aiError={aiError}
          providerMode={providerMode}
          onChangeProvider={handleChangeProvider}
          nvidiaModel={nvidiaModel}
          onChangeNvidiaModel={setNvidiaModel}
          geminiModel={geminiModel}
          onChangeGeminiModel={setGeminiModel}
          llmStatus={llmStatus}
          lastProvenance={lastProvenance}
          onManualStep={handleManualStep}
          isManualStepping={isManualStepping}
          liveBuildings={liveBuildings}
          worldRules={worldRules}
          genomeMode={genomeMode}
          onToggleGenome={setGenomeMode}
          lastGenome={lastGenome}
          onEvolveNow={handleEvolveNow}
          isEvolvingGenome={isEvolvingGenome}
          currentEra={HUMAN_ERAS[eraIndex] || HUMAN_ERAS[0]}
          totalEras={HUMAN_ERAS.length}
          codeLoopMode={codeLoopMode}
          onToggleCodeLoop={setCodeLoopMode}
          autoReloadCode={autoReloadCode}
          onToggleAutoReloadCode={setAutoReloadCode}
          codeSnapshot={codeSnapshot}
          isMutatingCode={isMutatingCode}
          pendingCodeReload={pendingCodeReload}
          onMutateCodeNow={handleMutateCodeNow}
          onRunPromptedCodeEdit={(opts) => runCodeEvolutionCycle({ force: true, ...opts })}
          onRevertCodeMutation={handleRevertCodeMutation}
          onRefreshCodeStatus={refreshCodeStatus}
          onNotifyClientReload={scheduleClientReload}
          onReloadNow={() => { persistNow(); window.location.reload(); }}
          onResetWorld={handleResetWorld}
        />
      )}

      {/* CSS for animations and utility */}
      <style>{`
        @keyframes fade-in { from { opacity: 0; transform: translateX(-10px); } to { opacity: 1; transform: translateX(0); } }
        .animate-fade-in { animation: fade-in 0.4s cubic-bezier(0.16, 1, 0.3, 1) forwards; }
        
        .mask-image-b { -webkit-mask-image: linear-gradient(to bottom, transparent 0%, black 15%); mask-image: linear-gradient(to bottom, transparent 0%, black 15%); }
        
        /* Vertical text for toolbar label */
        .writing-mode-vertical { writing-mode: vertical-rl; text-orientation: mixed; }
        
        /* Custom scrollbar for news */
        ::-webkit-scrollbar { width: 4px; }
        ::-webkit-scrollbar-track { background: rgba(0,0,0,0.2); }
        ::-webkit-scrollbar-thumb { background: rgba(255,255,255,0.2); border-radius: 2px; }
        ::-webkit-scrollbar-thumb:hover { background: rgba(255,255,255,0.3); }
      `}</style>
    </div>
  );
}

export default App;