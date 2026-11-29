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
} from './types';
import { GRID_SIZE, BUILDINGS, TICK_RATE_MS, INITIAL_MONEY } from './constants';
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
    out[t] = {
      ...out[t],
      cost: typeof cost === 'number' ? cost : out[t].cost,
      popGen: typeof popGen === 'number' ? popGen : out[t].popGen,
      incomeGen: typeof incomeGen === 'number' ? incomeGen : out[t].incomeGen,
    };
  });
  return out;
};

// "buildings.Industrial.cost" -> "Industrial cost 400->350"
const formatGenomeMutation = (m: GenomeMutation): string => {
  const [, building, field] = m.key.split('.');
  const fieldLabel = field === 'cost' ? 'cost' : field === 'popGen' ? 'pop/day' : 'income/day';
  return `${building} ${fieldLabel} ${m.from}\u2192${m.to}`;
};

function App() {
  // --- Game State ---
  const [gameStarted, setGameStarted] = useState(false);
  const [aiEnabled, setAiEnabled] = useState(true);
  const [autonomousMode, setAutonomousMode] = useState(true);
  const [lastAiThought, setLastAiThought] = useState<string | null>(null);

  const [grid, setGrid] = useState<Grid>(createInitialGrid);
  const [stats, setStats] = useState<CityStats>({ money: INITIAL_MONEY, population: 0, day: 1 });
  const [selectedTool, setSelectedTool] = useState<BuildingType>(BuildingType.Road);
  
  // --- AI State ---
  const [currentGoal, setCurrentGoal] = useState<AIGoal | null>(null);
  const [isGeneratingGoal, setIsGeneratingGoal] = useState(false);
  const [newsFeed, setNewsFeed] = useState<NewsItem[]>([]);
  const [aiError, setAiError] = useState<AIErrorState | null>(null);
  const [providerMode, setProviderMode] = useState<LlmProviderMode>('auto');
  const [nvidiaModel, setNvidiaModel] = useState<string>('nvidia/nemotron-3.5-bolt-e4b');
  const [geminiModel, setGeminiModel] = useState<string>('gemini-3-flash-preview');
  const [llmStatus, setLlmStatus] = useState<LlmStatusSnapshot | null>(null);
  const [lastProvenance, setLastProvenance] = useState<LlmProvenance | null>(null);
  const [isManualStepping, setIsManualStepping] = useState<boolean>(false);

  // --- Genome Loop State (live rules mutated by the loop) ---
  const [liveBuildings, setLiveBuildings] = useState<Record<BuildingType, BuildingConfig>>(BUILDINGS);
  const [genomeMode, setGenomeMode] = useState(true);
  const [lastGenome, setLastGenome] = useState<GenomeMutationEntry | null>(null);
  
  // Refs for accessing state inside intervals without dependencies
  const gridRef = useRef(grid);
  const statsRef = useRef(stats);
  const goalRef = useRef(currentGoal);
  const aiEnabledRef = useRef(aiEnabled);
  const autonomousModeRef = useRef(autonomousMode);
  const llmConfigRef = useRef<LlmConfigSelection>({
    provider: 'auto',
    nvidiaModel: 'nvidia/nemotron-3.5-bolt-e4b',
    geminiModel: 'gemini-3-flash-preview',
  });
  const isGeneratingGoalRef = useRef(false);
  const lastNewsFetchRef = useRef(0);
  const lastPlanFetchRef = useRef(0);
  const actionQueueRef = useRef<AutonomousAction[]>([]);
  const gameStartTimeRef = useRef(0);
  const liveBuildingsRef = useRef(liveBuildings);
  const genomeModeRef = useRef(genomeMode);

  // Sync refs
  useEffect(() => { gridRef.current = grid; }, [grid]);
  useEffect(() => { statsRef.current = stats; }, [stats]);
  useEffect(() => { goalRef.current = currentGoal; }, [currentGoal]);
  useEffect(() => { aiEnabledRef.current = aiEnabled; }, [aiEnabled]);
  useEffect(() => { autonomousModeRef.current = autonomousMode; }, [autonomousMode]);
  useEffect(() => { liveBuildingsRef.current = liveBuildings; }, [liveBuildings]);
  useEffect(() => { genomeModeRef.current = genomeMode; }, [genomeMode]);
  useEffect(() => {
    llmConfigRef.current = { provider: providerMode, nvidiaModel, geminiModel };
  }, [providerMode, nvidiaModel, geminiModel]);

  const refreshLlmStatus = useCallback(async () => {
    const status = await fetchLlmStatus();
    if (status) setLlmStatus(status);
  }, []);

  useEffect(() => {
    refreshLlmStatus();
  }, [refreshLlmStatus]);

  const handleChangeProvider = useCallback((mode: LlmProviderMode) => {
    setProviderMode(mode);
    llmConfigRef.current = { ...llmConfigRef.current, provider: mode };
    clearRateLimitCooldown();
    if (mode === 'nvidia') {
      setAiError(null);
    }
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
      const last = snap.ledger[snap.ledger.length - 1];
      if (last) setLastGenome(last);
    } catch {
      // Genome server unavailable - static rules from constants.tsx stay in effect.
    }
  }, []);

  useEffect(() => {
    refreshGenome();
  }, [refreshGenome]);

  const runGenomeCycle = useCallback(async () => {
    if (!genomeModeRef.current) return;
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
        setLastGenome(entry);
        addNewsItem({
          id: Date.now().toString() + Math.random(),
          text: `GENOME #${entry.run} (${entry.leg}): ${entry.mutations.map(formatGenomeMutation).join(', ')}. ${entry.reasoning}`,
          type: 'neutral',
        });
      }
    } catch {
      // Genome errors are non-fatal - the game keeps running on current rules.
    }
  }, [addNewsItem]);

  useEffect(() => {
    if (!gameStarted || !genomeMode) return;
    const warmup = setTimeout(() => { runGenomeCycle(); }, 6000);
    const timer = setInterval(() => { runGenomeCycle(); }, 45000);
    return () => { clearTimeout(warmup); clearInterval(timer); };
  }, [gameStarted, genomeMode, runGenomeCycle]);

  const fetchNewGoal = useCallback(async () => {
    if (isGeneratingGoalRef.current || !aiEnabledRef.current) return;
    if (llmConfigRef.current.provider !== 'nvidia') {
      const rateRem = getRateLimitRemainingSeconds();
      if (rateRem > 0) {
        setTimeout(fetchNewGoal, (rateRem + 1) * 1000);
        return;
      }
    }

    isGeneratingGoalRef.current = true;
    setIsGeneratingGoal(true);
    await new Promise(r => setTimeout(r, 400));

    try {
      const res = await generateCityGoal(statsRef.current, gridRef.current, llmConfigRef.current);
      if (res?.goal) {
        setCurrentGoal(res.goal);
        setLastProvenance(res.provenance);
        setAiError(null);
      } else if (aiEnabledRef.current) {
        setTimeout(fetchNewGoal, 15000);
      }
    } catch (err) {
      const retrySec = handleGeminiFailure(err);
      if (aiEnabledRef.current) {
        setTimeout(fetchNewGoal, (retrySec > 0 ? retrySec + 1 : 15) * 1000);
      }
    } finally {
      isGeneratingGoalRef.current = false;
      setIsGeneratingGoal(false);
    }
  }, [handleGeminiFailure]);

  const fetchNews = useCallback(async () => {
    const now = Date.now();
    // Limit news generation to at most once every 45 seconds to stay well within free-tier RPM limits
    if (!aiEnabledRef.current) return;
    if (llmConfigRef.current.provider !== 'nvidia' && getRateLimitRemainingSeconds() > 0) return;
    if (now - lastNewsFetchRef.current < 45000) return;
    if (Math.random() > 0.35) return;

    lastNewsFetchRef.current = now;
    try {
      const res = await generateNewsEvent(statsRef.current, null, llmConfigRef.current);
      if (res?.news) {
        addNewsItem(res.news);
        setLastProvenance(res.provenance);
        setAiError(null);
      }
    } catch (err) {
      handleGeminiFailure(err);
    }
  }, [addNewsItem, handleGeminiFailure]);


  // --- Initial Setup ---
  useEffect(() => {
    if (!gameStarted) return;

    addNewsItem({ id: Date.now().toString(), text: "Welcome to SkyMetropolis. Terrain generation complete.", type: 'positive' });
    refreshLlmStatus();
    
    if (aiEnabled) {
      fetchNewGoal();
    }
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

      // Cap population growth by residential count just for some logic
      const resCount = buildingCounts[BuildingType.Residential] || 0;
      const maxPop = resCount * 50; // 50 people per house max

      // 2. Update Stats
      setStats(prev => {
        let newPop = prev.population + dailyPopGrowth;
        if (newPop > maxPop) newPop = maxPop; // limit
        if (resCount === 0 && prev.population > 0) newPop = Math.max(0, prev.population - 5); // people leave if no homes

        const newStats = {
          money: prev.money + dailyIncome,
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

    }, TICK_RATE_MS);

    return () => clearInterval(intervalId);
  }, [fetchNews, gameStarted]);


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
      addNewsItem({id: Date.now().toString(), text: `Goal achieved! $${goal.reward} deposited to treasury.`, type: 'positive'});
      setCurrentGoal(null);
      fetchNewGoal();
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
      const x = decision.x;
      const y = decision.y;
      const bType = decision.buildingType;
      if (x >= 0 && x < GRID_SIZE && y >= 0 && y < GRID_SIZE) {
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
      const now = Date.now();
      if (now - gameStartTimeRef.current < 4000) return;
      if (llmConfigRef.current.provider !== 'nvidia' && getRateLimitRemainingSeconds() > 0) return;
      if (now - lastPlanFetchRef.current < 20000) return;

      lastPlanFetchRef.current = now;
      const res = await decideAutonomousPlan(statsRef.current, gridRef.current, goalRef.current, llmConfigRef.current);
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
      handleGeminiFailure(err);
    } finally {
      isExecutingAutoActionRef.current = false;
    }
  }, [addNewsItem, executeSingleAction, handleClaimReward, handleGeminiFailure]);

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

      const res = await decideAutonomousPlan(statsRef.current, gridRef.current, goalRef.current, llmConfigRef.current);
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
      <IsoMap 
        grid={grid} 
        onTileClick={handleTileClick} 
        hoveredTool={selectedTool}
        population={stats.population}
      />
      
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
          genomeMode={genomeMode}
          onToggleGenome={setGenomeMode}
          lastGenome={lastGenome}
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