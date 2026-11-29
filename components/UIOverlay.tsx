/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
*/
import React, { useEffect, useRef, useState } from 'react';
import {
  BuildingType,
  BuildingConfig,
  CityStats,
  AIGoal,
  NewsItem,
  AIErrorState,
  LlmProviderMode,
  LlmProvenance,
  LlmStatusSnapshot,
  GenomeMutationEntry,
  HumanEra,
  WorldRules,
  CodeMutatorSnapshot,
} from '../types';
import { BUILDINGS, HUMAN_ERAS } from '../constants';
import LiveCodeModal from './LiveCodeModal';

interface UIOverlayProps {
  stats: CityStats;
  selectedTool: BuildingType;
  onSelectTool: (type: BuildingType) => void;
  currentGoal: AIGoal | null;
  newsFeed: NewsItem[];
  onClaimReward: () => void;
  isGeneratingGoal: boolean;
  aiEnabled: boolean;
  autonomousMode: boolean;
  onToggleAutonomous: (val: boolean) => void;
  lastAiThought: string | null;
  aiError: AIErrorState | null;
  providerMode: LlmProviderMode;
  onChangeProvider: (mode: LlmProviderMode) => void;
  nvidiaModel: string;
  onChangeNvidiaModel: (model: string) => void;
  geminiModel: string;
  onChangeGeminiModel: (model: string) => void;
  llmStatus: LlmStatusSnapshot | null;
  lastProvenance: LlmProvenance | null;
  onManualStep: () => void;
  isManualStepping: boolean;
  liveBuildings: Record<BuildingType, BuildingConfig>;
  worldRules: WorldRules;
  genomeMode: boolean;
  onToggleGenome: (val: boolean) => void;
  lastGenome: GenomeMutationEntry | null;
  onEvolveNow: () => void;
  isEvolvingGenome: boolean;
  currentEra?: HumanEra;
  totalEras?: number;
  codeLoopMode: boolean;
  onToggleCodeLoop: (val: boolean) => void;
  autoReloadCode: boolean;
  onToggleAutoReloadCode: (val: boolean) => void;
  codeSnapshot: CodeMutatorSnapshot | null;
  isMutatingCode: boolean;
  pendingCodeReload: string | null;
  onMutateCodeNow: () => void;
  onRunPromptedCodeEdit: (opts: { instruction?: string; targetFiles?: string[]; skipVerify?: boolean }) => Promise<any>;
  onRevertCodeMutation: (run?: number) => Promise<any>;
  onRefreshCodeStatus: () => Promise<void>;
  onNotifyClientReload: (files: string[]) => void;
  onReloadNow: () => void;
  onResetWorld: () => void;
}


const tools = [
  BuildingType.None, // Bulldoze
  BuildingType.Road,
  BuildingType.Residential,
  BuildingType.Commercial,
  BuildingType.Industrial,
  BuildingType.Park,
];

const ToolButton: React.FC<{
  type: BuildingType;
  isSelected: boolean;
  onClick: () => void;
  money: number;
  buildings: Record<BuildingType, BuildingConfig>;
  eraLabel?: string;
}> = ({ type, isSelected, onClick, money, buildings, eraLabel }) => {
  const config = buildings[type] || BUILDINGS[type];
  const canAfford = money >= config.cost;
  const isBulldoze = type === BuildingType.None;
  const displayName = eraLabel || config.name;
  
  const bgColor = config.color;

  return (
    <button
      onClick={onClick}
      disabled={!isBulldoze && !canAfford}
      className={`
        relative flex flex-col items-center justify-center rounded-lg border-2 transition-all shadow-lg flex-shrink-0
        w-16 h-14 md:w-[72px] md:h-16 px-1
        ${isSelected ? 'border-white bg-white/20 scale-110 z-10' : 'border-gray-600 bg-gray-900/85 hover:bg-gray-800'}
        ${!isBulldoze && !canAfford ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}
      `}
      title={`${displayName}: ${config.description}`}
    >
      <div className="w-5 h-5 md:w-7 md:h-7 rounded mb-0.5 md:mb-1 border border-black/30 shadow-inner flex items-center justify-center overflow-hidden" style={{ backgroundColor: isBulldoze ? 'transparent' : bgColor }}>
        {isBulldoze && <div className="w-full h-full bg-red-600 text-white flex justify-center items-center font-bold text-sm md:text-base">✕</div>}
        {type === BuildingType.Road && <div className="w-full h-2 bg-gray-800 transform -rotate-45"></div>}
      </div>
      <span className="text-[7.5px] md:text-[9px] font-bold text-white uppercase tracking-tight drop-shadow-md leading-none text-center truncate w-full">{displayName}</span>
      {config.cost > 0 && (
        <span className={`text-[8px] md:text-[10px] font-mono leading-none mt-0.5 ${canAfford ? 'text-green-300' : 'text-red-400'}`}>${config.cost}</span>
      )}
    </button>
  );
};

const UIOverlay: React.FC<UIOverlayProps> = ({
  stats,
  selectedTool,
  onSelectTool,
  currentGoal,
  newsFeed,
  onClaimReward,
  isGeneratingGoal,
  aiEnabled,
  autonomousMode,
  onToggleAutonomous,
  lastAiThought,
  aiError,
  providerMode,
  onChangeProvider,
  nvidiaModel,
  onChangeNvidiaModel,
  geminiModel,
  onChangeGeminiModel,
  llmStatus,
  lastProvenance,
  onManualStep,
  isManualStepping,
  liveBuildings,
  worldRules,
  genomeMode,
  onToggleGenome,
  lastGenome,
  onEvolveNow,
  isEvolvingGenome,
  currentEra = HUMAN_ERAS[0],
  totalEras = HUMAN_ERAS.length,
  codeLoopMode,
  onToggleCodeLoop,
  autoReloadCode,
  onToggleAutoReloadCode,
  codeSnapshot,
  isMutatingCode,
  pendingCodeReload,
  onMutateCodeNow,
  onRunPromptedCodeEdit,
  onRevertCodeMutation,
  onRefreshCodeStatus,
  onNotifyClientReload,
  onReloadNow,
  onResetWorld,
}) => {
  const newsRef = useRef<HTMLDivElement>(null);
  const mobileNewsRef = useRef<HTMLDivElement>(null);
  const [cooldownLeft, setCooldownLeft] = useState(0);
  const [showLlmPanel, setShowLlmPanel] = useState(false);
  const [showCodeModal, setShowCodeModal] = useState(false);
  const [mobilePanelsOpen, setMobilePanelsOpen] = useState(false);
  const [desktopPanelsCollapsed, setDesktopPanelsCollapsed] = useState(false);

  useEffect(() => {
    if (!aiError?.retryAt) {
      setCooldownLeft(0);
      return;
    }
    const update = () => {
      const secs = Math.max(0, Math.ceil((aiError.retryAt! - Date.now()) / 1000));
      setCooldownLeft(secs);
    };
    update();
    const t = setInterval(update, 500);
    return () => clearInterval(t);
  }, [aiError]);

  // Auto-scroll news
  useEffect(() => {
    if (newsRef.current) {
      newsRef.current.scrollTop = newsRef.current.scrollHeight;
    }
    if (mobileNewsRef.current) {
      mobileNewsRef.current.scrollTop = mobileNewsRef.current.scrollHeight;
    }
  }, [newsFeed, mobilePanelsOpen]);

  const latestNews = newsFeed[newsFeed.length - 1];
  const mobileTickerText = lastAiThought
    ? `Mayor: ${lastAiThought}`
    : lastGenome
      ? `Genome #${lastGenome.run}: ${lastGenome.reasoning}`
      : latestNews?.text || 'City simulation running...';

  const renderAdvisorCard = (isCompact = false) => (
    <div className={`bg-indigo-950/92 text-white rounded-xl border-2 border-indigo-500/50 shadow-[0_0_20px_rgba(99,102,241,0.35)] overflow-hidden transition-all ${!aiEnabled ? 'opacity-80 grayscale-[0.5]' : ''}`}>
      <div className="bg-indigo-800/80 px-3 md:px-4 py-1.5 md:py-2 flex justify-between items-center border-b border-indigo-600 gap-2">
        <span className="font-bold uppercase text-[10px] md:text-xs tracking-widest flex items-center gap-2 shadow-sm truncate">
          {aiEnabled ? (
            <>
              <span className={`w-2 h-2 rounded-full shrink-0 ${isGeneratingGoal ? 'bg-yellow-400' : 'bg-cyan-400'}`}></span>
              <span className="truncate">Humane Goals · {currentEra.name}</span>
            </>
          ) : (
            <>
              <span className="w-2 h-2 rounded-full bg-green-400 shrink-0"></span>
              <span>Sandbox</span>
            </>
          )}
        </span>
        <div className="flex items-center gap-2 shrink-0">
          {aiEnabled && (
            <button
              onClick={() => setShowLlmPanel((v) => !v)}
              className="text-[9px] uppercase tracking-wider font-bold px-1.5 py-0.5 rounded bg-indigo-950/80 border border-indigo-500/50 text-cyan-200 hover:text-white"
              title="Select NVIDIA NIM or Manual Gemini Provider"
            >
              {providerMode === 'auto' ? 'Auto' : providerMode === 'nvidia' ? 'NVIDIA' : 'Gemini'} ▾
            </button>
          )}
          <div className="flex items-center gap-1">
            <span className="text-[9px] uppercase tracking-wider font-bold text-emerald-300">Auto</span>
            <button
              onClick={() => onToggleAutonomous(!autonomousMode)}
              className={`w-7 h-4 rounded-full transition-colors relative flex items-center px-0.5 ${autonomousMode ? 'bg-emerald-500' : 'bg-gray-700'}`}
              title="Toggle Autonomous AI Mayor"
            >
              <div className={`w-3 h-3 rounded-full bg-white transition-transform ${autonomousMode ? 'translate-x-3' : 'translate-x-0'}`}></div>
            </button>
          </div>
          <div className="flex items-center gap-1">
            <span className="text-[9px] uppercase tracking-wider font-bold text-fuchsia-300">Gen</span>
            <button
              onClick={() => onToggleGenome(!genomeMode)}
              className={`w-7 h-4 rounded-full transition-colors relative flex items-center px-0.5 ${genomeMode ? 'bg-fuchsia-500' : 'bg-gray-700'}`}
              title="Toggle Genome Loop: rules-level mutation"
            >
              <div className={`w-3 h-3 rounded-full bg-white transition-transform ${genomeMode ? 'translate-x-3' : 'translate-x-0'}`}></div>
            </button>
          </div>
          <div className="flex items-center gap-1">
            <span className="text-[9px] uppercase tracking-wider font-bold text-cyan-300">Code</span>
            <button
              onClick={() => onToggleCodeLoop(!codeLoopMode)}
              className={`w-7 h-4 rounded-full transition-colors relative flex items-center px-0.5 ${codeLoopMode ? 'bg-cyan-500' : 'bg-gray-700'}`}
              title="Toggle Live Code Loop: system edits any workspace file live"
            >
              <div className={`w-3 h-3 rounded-full bg-white transition-transform ${codeLoopMode ? 'translate-x-3' : 'translate-x-0'}`}></div>
            </button>
          </div>
          {!isCompact && (
            <button
              onClick={() => setDesktopPanelsCollapsed((v) => !v)}
              className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-950/70 border border-indigo-500/40 text-indigo-200 hover:text-white"
              title={desktopPanelsCollapsed ? 'Expand AI panels' : 'Minimize AI panels'}
            >
              {desktopPanelsCollapsed ? '+' : '−'}
            </button>
          )}
        </div>
      </div>

      {/* V1 Multi-Provider (NVIDIA NIM + Manual Gemini) Controls */}
      {aiEnabled && showLlmPanel && (isCompact || !desktopPanelsCollapsed) && (
        <div className="px-3 py-2 bg-indigo-950/90 border-b border-indigo-700/60 space-y-2 text-[10px]">
          <div className="flex items-center justify-between text-indigo-200">
            <span className="font-bold uppercase tracking-wider">V1 LLM Chain</span>
            <div className="flex items-center gap-2 font-mono">
              <span className={llmStatus?.nvidia.configured ? 'text-emerald-300' : 'text-gray-400'}>
                NV:{llmStatus?.nvidia.configured ? 'ON' : 'OFF'}
              </span>
              <span className={llmStatus?.gemini.configured ? 'text-cyan-300' : 'text-gray-400'}>
                GEM:{llmStatus?.gemini.configured ? 'ON' : 'OFF'}
              </span>
            </div>
          </div>

          <div className="grid grid-cols-3 gap-1">
            {(
              [
                { id: 'auto', label: 'Auto Chain' },
                { id: 'nvidia', label: 'NVIDIA NIM' },
                { id: 'gemini', label: 'Gemini' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                onClick={() => onChangeProvider(opt.id)}
                className={`py-1 px-1.5 rounded font-bold border transition-all ${
                  providerMode === opt.id
                    ? 'bg-cyan-600/40 border-cyan-400 text-white'
                    : 'bg-indigo-900/50 border-indigo-700 text-indigo-300 hover:text-white'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          {(providerMode === 'auto' || providerMode === 'nvidia') && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-indigo-300 shrink-0">NVIDIA:</span>
              <select
                value={nvidiaModel}
                onChange={(e) => onChangeNvidiaModel(e.target.value)}
                className="flex-1 bg-indigo-900/80 border border-indigo-700 rounded px-1.5 py-0.5 text-white font-mono text-[10px]"
              >
                <option value="nvidia/nemotron-3.5-bolt-e4b">nvidia/nemotron-3.5-bolt-e4b</option>
                <option value="meta/llama-3.3-70b-instruct">meta/llama-3.3-70b-instruct</option>
                <option value="qwen/qwen2.5-coder-32b-instruct">qwen/qwen2.5-coder-32b-instruct</option>
              </select>
            </div>
          )}

          {(providerMode === 'auto' || providerMode === 'gemini') && (
            <div className="flex items-center justify-between gap-2">
              <span className="text-indigo-300 shrink-0">Gemini:</span>
              <select
                value={geminiModel}
                onChange={(e) => onChangeGeminiModel(e.target.value)}
                className="flex-1 bg-indigo-900/80 border border-indigo-700 rounded px-1.5 py-0.5 text-white font-mono text-[10px]"
              >
                <option value="gemini-3-flash-preview">gemini-3-flash-preview</option>
                <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite</option>
                <option value="gemini-4-hydrogen">gemini-4-hydrogen</option>
              </select>
            </div>
          )}

          {providerMode === 'nvidia' && llmStatus && !llmStatus.nvidia.configured && (
            <p className="text-amber-300 leading-tight">
              Set <span className="font-mono font-bold">NVIDIA_API_KEY</span> in Settings &gt; Secrets to call NVIDIA NIM directly.
            </p>
          )}
        </div>
      )}

      {(isCompact || !desktopPanelsCollapsed) && (
        <div className="p-2.5 md:p-3.5">
          {aiEnabled ? (
            currentGoal ? (
              <>
                <div className="flex items-center justify-between text-[9px] uppercase tracking-wider text-cyan-300 font-bold mb-1">
                  <span>Era {currentEra.id + 1}/{totalEras} · {currentEra.period}</span>
                  <span className="text-indigo-300 truncate ml-2">{currentGoal.humaneFocus || currentEra.humaneFocus}</span>
                </div>
                <p className="text-xs md:text-sm font-medium text-indigo-100 mb-2 leading-tight drop-shadow">"{currentGoal.description}"</p>

                <div className="flex justify-between items-center bg-indigo-950/60 p-1.5 md:p-2 rounded-lg border border-indigo-700/50">
                  <div className="text-[10px] md:text-xs text-gray-300">
                    Goal: <span className="font-mono font-bold text-white">
                      {currentGoal.targetType === 'building_count'
                        ? (currentGoal.buildingType
                            ? (currentEra.buildingLabels[currentGoal.buildingType] || BUILDINGS[currentGoal.buildingType]?.name || 'Structure')
                            : 'Structure')
                        : currentGoal.targetType === 'money' ? '$' : 'Pop.'} {currentGoal.targetValue}
                    </span>
                  </div>
                  <div className="text-[10px] md:text-xs text-yellow-300 font-bold font-mono bg-yellow-900/50 px-2 py-0.5 rounded border border-yellow-600/50">
                    +${currentGoal.reward}
                  </div>
                </div>

                {currentGoal.completed && (
                  <button
                    onClick={onClaimReward}
                    className="mt-2 w-full bg-gradient-to-r from-green-600 to-emerald-600 hover:from-green-500 hover:to-emerald-500 text-white font-bold py-1.5 px-4 rounded shadow-[0_0_15px_rgba(34,197,94,0.6)] transition-all text-xs uppercase tracking-wide border border-green-400/50"
                  >
                    Advance Era &amp; Collect Reward
                  </button>
                )}
              </>
            ) : (
              <div className="text-xs md:text-sm text-gray-400 py-1 italic flex items-center gap-2">
                <svg className="animate-spin h-3.5 w-3.5 text-indigo-400" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                  <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                  <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                </svg>
                Analyzing city data...
              </div>
            )
          ) : (
            <div className="text-xs md:text-sm text-indigo-200/70 py-1">
              <p>Free play active.</p>
            </div>
          )}

          {aiEnabled && !autonomousMode && (
            <button
              onClick={onManualStep}
              disabled={isManualStepping}
              className="mt-2 w-full bg-cyan-700/80 hover:bg-cyan-600 disabled:opacity-50 text-white font-bold py-1.5 px-3 rounded-lg border border-cyan-400/40 text-[11px] uppercase tracking-wider transition-all"
            >
              {isManualStepping ? 'Calling AI Mayor...' : 'Manual AI Build Step'}
            </button>
          )}
        </div>
      )}
    </div>
  );

  const renderThoughtCard = () => (
    (autonomousMode || lastAiThought) && aiEnabled ? (
      <div className="bg-emerald-950/92 text-emerald-200 p-2.5 rounded-xl border border-emerald-600/60 shadow-xl text-[10px] md:text-xs font-mono">
        <div className="flex items-center justify-between mb-1 font-bold uppercase tracking-wider text-emerald-400">
          <span className="flex items-center gap-1.5">
            <span className={`w-2 h-2 rounded-full ${aiError ? 'bg-amber-400' : autonomousMode ? 'bg-emerald-400' : 'bg-cyan-400'}`}></span>
            AI Mayor Thought Stream
          </span>
          {cooldownLeft > 0 ? (
            <span className="text-[10px] text-amber-300 font-bold">Cooldown {cooldownLeft}s</span>
          ) : lastProvenance ? (
            <span className="text-[9px] text-emerald-300/80">
              {lastProvenance.providerUsed.toUpperCase()} · {lastProvenance.latencyMs}ms
            </span>
          ) : null}
        </div>
        <p className="italic text-emerald-100/90 leading-tight">
          {lastAiThought ? `"${lastAiThought}"` : "AI Mayor analyzing city grids for optimal growth..."}
        </p>
        {lastProvenance && (
          <div className="mt-1 text-[9px] text-emerald-300/70 truncate">
            Model: {lastProvenance.modelUsed}
            {lastProvenance.fallbackFrom ? ` (failover from ${lastProvenance.fallbackFrom})` : ''}
          </div>
        )}
      </div>
    ) : null
  );

  const archNames = ['Classic', 'Sci-Fi', 'Crystal', 'Floating'];
  const shapeNames = ['Blocky', 'Orbs', 'Cones'];

  const renderGenomeCard = () => (
    <div className="bg-fuchsia-950/92 text-fuchsia-100 p-2.5 rounded-xl border border-fuchsia-600/60 shadow-xl text-[10px] md:text-xs font-mono">
      <div className="flex items-center justify-between mb-1 font-bold uppercase tracking-wider text-fuchsia-400 gap-2">
        <span className="flex items-center gap-1.5 shrink-0">
          <span className={`w-2 h-2 rounded-full ${genomeMode ? 'bg-fuchsia-400' : 'bg-gray-500'}`}></span>
          {lastGenome ? `Genome · #${lastGenome.run}` : 'Genome Loop'}
        </span>
        <div className="flex items-center gap-1.5 min-w-0">
          {lastGenome && (
            <span className="text-[9px] text-fuchsia-300/80 truncate">
              {lastGenome.leg === 'heuristic' ? 'HEURISTIC' : lastGenome.leg.toUpperCase()}
              {lastGenome.latencyMs > 0 ? ` · ${lastGenome.latencyMs}ms` : ''}
            </span>
          )}
          <button
            onClick={onEvolveNow}
            disabled={isEvolvingGenome}
            className="px-1.5 py-0.5 rounded bg-fuchsia-700/70 hover:bg-fuchsia-600 disabled:opacity-50 border border-fuchsia-400/50 text-[9px] font-bold text-white uppercase shrink-0"
            title="Trigger a Genome evolution cycle right now"
          >
            {isEvolvingGenome ? 'Mutating...' : 'Mutate'}
          </button>
        </div>
      </div>
      <div className="flex flex-wrap gap-1 mb-1.5 text-[9px] text-fuchsia-200/90">
        <span className="bg-fuchsia-900/60 px-1.5 py-0.5 rounded border border-fuchsia-700/50">Arch {archNames[worldRules.archStyle] || 'Classic'}</span>
        <span className="bg-fuchsia-900/60 px-1.5 py-0.5 rounded border border-fuchsia-700/50">Chars {worldRules.citizenScale}% {shapeNames[worldRules.citizenShape] || 'Blocky'}</span>
        <span className="bg-fuchsia-900/60 px-1.5 py-0.5 rounded border border-fuchsia-700/50">Bld {worldRules.buildingScale}% · {worldRules.buildingHue >= 0 ? `+${worldRules.buildingHue}` : worldRules.buildingHue}°</span>
        <span className="bg-fuchsia-900/60 px-1.5 py-0.5 rounded border border-fuchsia-700/50">Biome {worldRules.biomeHue >= 0 ? `+${worldRules.biomeHue}` : worldRules.biomeHue}°</span>
        <span className="bg-fuchsia-900/60 px-1.5 py-0.5 rounded border border-fuchsia-700/50">Sun {worldRules.sunHour}:00 · Neon {worldRules.neonGlow}%</span>
        <span className="bg-fuchsia-900/60 px-1.5 py-0.5 rounded border border-fuchsia-700/50">Cars {worldRules.carScale}% · Birds {worldRules.birdScale}%</span>
        <span className="bg-fuchsia-900/60 px-1.5 py-0.5 rounded border border-fuchsia-700/50">Tick {(worldRules.tickRateMs / 1000).toFixed(1)}s · Tax {worldRules.taxPerPop >= 0 ? `+${worldRules.taxPerPop}` : worldRules.taxPerPop}$</span>
      </div>
      {lastGenome && (
        <>
          <div className="space-y-0.5">
            {lastGenome.mutations.map((m) => {
              const fromLabel = m.key === 'world.archStyle' ? (archNames[m.from] ?? m.from) : m.key === 'world.citizenShape' ? (shapeNames[m.from] ?? m.from) : m.from;
              const toLabel = m.key === 'world.archStyle' ? (archNames[m.to] ?? m.to) : m.key === 'world.citizenShape' ? (shapeNames[m.to] ?? m.to) : m.to;
              return (
                <div key={m.key} className="text-fuchsia-100/90">
                  <span className="text-fuchsia-300">⟡</span> {m.key.replace('buildings.', '').replace('world.', 'world · ').replace('.', ' → ')}: {fromLabel} → {toLabel}
                </div>
              );
            })}
          </div>
          <p className="italic text-fuchsia-200/80 leading-tight mt-1">"{lastGenome.reasoning}"</p>
        </>
      )}
    </div>
  );

  const latestCodeEntry = codeSnapshot?.ledger?.[codeSnapshot.ledger.length - 1];

  const renderCodeCard = () => (
    <div className="bg-cyan-950/92 text-cyan-100 p-2.5 rounded-xl border border-cyan-600/60 shadow-xl text-[10px] md:text-xs font-mono">
      <div className="flex items-center justify-between mb-1 font-bold uppercase tracking-wider text-cyan-300 gap-1.5">
        <span className="flex items-center gap-1.5 shrink-0">
          <span className={`w-2 h-2 rounded-full ${codeLoopMode ? 'bg-cyan-400' : 'bg-gray-500'}`}></span>
          Code Mutator · #{codeSnapshot?.runCount ?? 0}
        </span>
        <div className="flex items-center gap-1 shrink-0">
          <button
            onClick={onMutateCodeNow}
            disabled={isMutatingCode}
            className="px-1.5 py-0.5 rounded bg-cyan-700/80 hover:bg-cyan-600 disabled:opacity-50 border border-cyan-400/50 text-[9px] font-bold text-white uppercase"
            title="Let AI edit any workspace file live right now"
          >
            {isMutatingCode ? 'Editing...' : 'Mutate Code'}
          </button>
          <button
            onClick={() => setShowCodeModal(true)}
            className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-cyan-500/40 text-[9px] font-bold text-cyan-200 uppercase"
            title="Inspect and edit any file live"
          >
            Files ({codeSnapshot?.fileCount ?? 'All'})
          </button>
        </div>
      </div>

      {pendingCodeReload && (
        <div className="mb-1.5 px-2 py-1 rounded bg-emerald-900/70 border border-emerald-500/50 flex items-center justify-between gap-2 text-[9px] text-emerald-100">
          <span className="truncate">Live edit saved ({pendingCodeReload})</span>
          <button
            onClick={onReloadNow}
            className="px-1.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white font-bold uppercase shrink-0"
          >
            Reload
          </button>
        </div>
      )}

      {latestCodeEntry ? (
        <div className="space-y-0.5">
          <div className="flex items-center justify-between text-[9px] text-cyan-300/85 gap-1">
            <span className="truncate">{latestCodeEntry.files.join(', ')}</span>
            <span className="shrink-0">{latestCodeEntry.verified ? 'tsc ✓' : 'raw'} · {codeSnapshot?.scars.length ?? 0} scars</span>
          </div>
          <p className="italic text-cyan-100/85 leading-tight">"{latestCodeEntry.reasoning}"</p>
        </div>
      ) : (
        <p className="text-[10px] text-cyan-200/75 leading-tight">
          Unrestricted live file access active across all {codeSnapshot?.fileCount ?? ''} project files.
        </p>
      )}

      {codeSnapshot?.github && (
        <div className="mt-1.5 pt-1 border-t border-cyan-800/60 flex items-center justify-between text-[9px]">
          <span className="text-cyan-300/80 truncate">
            {codeSnapshot.github.repo} @ {codeSnapshot.github.branch}
          </span>
          {codeSnapshot.github.configured ? (
            codeSnapshot.github.lastCommitUrl && codeSnapshot.github.lastCommitSha ? (
              <a
                href={codeSnapshot.github.lastCommitUrl}
                target="_blank"
                rel="noreferrer"
                className="text-emerald-300 hover:underline font-bold shrink-0"
                title="View latest commit on GitHub"
              >
                GH: {codeSnapshot.github.branch} ✓ {codeSnapshot.github.lastCommitSha.slice(0, 7)}
              </a>
            ) : codeSnapshot.github.lastError ? (
              <span className="text-amber-300 font-bold shrink-0" title={codeSnapshot.github.lastError}>
                GH sync error
              </span>
            ) : (
              <span className="text-emerald-300 font-bold shrink-0">GH: {codeSnapshot.github.branch} auto ✓</span>
            )
          ) : (
            <span
              className="text-amber-300/90 shrink-0"
              title="Add GITHUB_TOKEN in Settings > Secrets to auto-commit every live edit to main"
            >
              Add GITHUB_TOKEN
            </span>
          )}
        </div>
      )}
    </div>
  );

  const renderErrorCard = () => (
    aiEnabled && aiError ? (
      <div className="bg-amber-950/95 text-amber-100 p-2.5 rounded-xl border border-amber-500/70 shadow-xl text-[10px] md:text-xs">
        <div className="font-bold uppercase tracking-wider text-amber-300 mb-0.5 flex justify-between items-center">
          <span>{aiError.isRateLimit ? 'API Quota Cooldown' : 'LLM Provider Notice'}</span>
          {cooldownLeft > 0 && <span className="font-mono">{cooldownLeft}s</span>}
        </div>
        <p className="leading-snug text-amber-100/90">{aiError.message}</p>
      </div>
    ) : null
  );

  const renderCityFeed = (refObj: React.RefObject<HTMLDivElement | null>, heightClass: string) => (
    <div className={`w-full ${heightClass} bg-black/88 text-white rounded-xl border border-gray-700/80 shadow-2xl flex flex-col overflow-hidden relative`}>
      <div className="bg-gray-800/90 px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest text-gray-300 border-b border-gray-600 flex justify-between items-center">
        <span>City Feed</span>
        <span className={`w-1.5 h-1.5 rounded-full ${aiEnabled ? 'bg-red-500' : 'bg-gray-500'}`}></span>
      </div>
      <div className="absolute inset-0 pointer-events-none bg-[linear-gradient(to_bottom,rgba(255,255,255,0)_50%,rgba(0,0,0,0.1)_50%)] bg-[length:100%_4px] opacity-30 z-20"></div>
      <div ref={refObj} className="flex-1 overflow-y-auto p-2 md:p-3 space-y-1.5 text-[10px] md:text-xs font-mono scroll-smooth mask-image-b z-10">
        {newsFeed.length === 0 && <div className="text-gray-500 italic text-center mt-6">No active news stream.</div>}
        {newsFeed.map((news) => (
          <div key={news.id} className={`
            border-l-2 pl-2 py-1 transition-all animate-fade-in leading-tight relative pr-10
            ${news.type === 'positive' ? 'border-green-500 text-green-200 bg-green-900/20' : ''}
            ${news.type === 'negative' ? 'border-red-500 text-red-200 bg-red-900/20' : ''}
            ${news.type === 'neutral' ? 'border-blue-400 text-blue-100 bg-blue-900/20' : ''}
          `}>
            <span className="opacity-70 text-[8px] absolute top-0.5 right-1">{new Date(Number(news.id.split('.')[0])).toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})}</span>
            {news.text}
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <div className="absolute inset-0 pointer-events-none flex flex-col justify-between p-2 md:p-4 font-sans z-10">

      {/* === MOBILE HUD (< md): Slim top bar + collapsible drawer so 3D planet stays visible === */}
      <div className="flex md:hidden flex-col gap-1.5 pointer-events-auto w-full">
        {/* Compact Stats + Era + Drawer Toggle */}
        <div className="bg-gray-900/92 text-white px-2.5 py-1.5 rounded-xl border border-gray-700 shadow-xl flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="flex flex-col leading-none">
              <span className="text-[7px] text-amber-300 uppercase font-bold tracking-wider">Era {currentEra.id + 1}/{totalEras}</span>
              <span className="text-[11px] font-black text-white truncate max-w-[78px]">{currentEra.name}</span>
            </div>
            <div className="w-px h-5 bg-gray-700"></div>
            <div className="flex flex-col leading-none">
              <span className="text-[7px] text-gray-400 uppercase font-bold tracking-wider">Treasury</span>
              <span className="text-xs font-black text-green-400 font-mono">${stats.money.toLocaleString()}</span>
            </div>
            <div className="w-px h-5 bg-gray-700"></div>
            <div className="flex flex-col leading-none">
              <span className="text-[7px] text-gray-400 uppercase font-bold tracking-wider">Pop</span>
              <span className="text-xs font-bold text-blue-300 font-mono">{stats.population.toLocaleString()}</span>
            </div>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            {currentGoal?.completed && (
              <button
                onClick={onClaimReward}
                className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold px-2 py-1 rounded-lg text-[9px] uppercase tracking-wide border border-emerald-400/50"
              >
                +${currentGoal.reward}
              </button>
            )}
            <button
              onClick={() => setMobilePanelsOpen((v) => !v)}
              className={`px-2 py-1 rounded-lg text-[10px] font-bold uppercase tracking-wider border flex items-center gap-1.5 transition-colors ${
                mobilePanelsOpen
                  ? 'bg-indigo-600 border-indigo-400 text-white'
                  : 'bg-slate-800/90 border-slate-600 text-cyan-200'
              }`}
            >
              <span className={`w-1.5 h-1.5 rounded-full ${aiError ? 'bg-amber-400' : autonomousMode ? 'bg-emerald-400' : 'bg-cyan-400'}`}></span>
              {mobilePanelsOpen ? 'World ▲' : 'HUD ▾'}
            </button>
          </div>
        </div>

        {/* Slim Quick Strip: Autopilot, Genome, and 1-line Live Ticker */}
        {!mobilePanelsOpen && (
          <div className="bg-slate-900/85 text-white px-2.5 py-1 rounded-lg border border-slate-700/70 flex items-center justify-between gap-2 text-[10px]">
            <button
              type="button"
              onClick={() => setMobilePanelsOpen(true)}
              className="flex-1 min-w-0 text-left truncate font-mono text-[10px] text-emerald-200/95"
              title="Tap to open Humane Goals, Genome & World Feed"
            >
              {currentGoal ? `Goal (${currentEra.name}): ${currentGoal.description}` : mobileTickerText}
            </button>
            <div className="flex items-center gap-1.5 shrink-0">
              <button
                onClick={() => setShowCodeModal(true)}
                className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase border bg-cyan-700/60 border-cyan-400 text-white"
                title="Open Live File Editor & AI Code Mutator"
              >
                Files
              </button>
              <button
                onClick={() => onToggleCodeLoop(!codeLoopMode)}
                className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase border ${
                  codeLoopMode
                    ? 'bg-cyan-600/40 border-cyan-400 text-cyan-200'
                    : 'bg-gray-800 border-gray-600 text-gray-400'
                }`}
              >
                Code
              </button>
              <button
                onClick={onEvolveNow}
                disabled={isEvolvingGenome}
                className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase border bg-fuchsia-700/60 border-fuchsia-400 text-white disabled:opacity-50"
                title="Mutate rules & 3D world now"
              >
                {isEvolvingGenome ? '...' : 'Mutate'}
              </button>
              <button
                onClick={() => onToggleAutonomous(!autonomousMode)}
                className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase border ${
                  autonomousMode
                    ? 'bg-emerald-600/40 border-emerald-400 text-emerald-200'
                    : 'bg-gray-800 border-gray-600 text-gray-400'
                }`}
              >
                Auto
              </button>
              <button
                onClick={() => onToggleGenome(!genomeMode)}
                className={`px-1.5 py-0.5 rounded text-[9px] font-bold uppercase border ${
                  genomeMode
                    ? 'bg-fuchsia-600/40 border-fuchsia-400 text-fuchsia-200'
                    : 'bg-gray-800 border-gray-600 text-gray-400'
                }`}
              >
                Gen
              </button>
            </div>
          </div>
        )}

        {/* Expandable Mobile Drawer (capped height so planet remains visible below) */}
        {mobilePanelsOpen && (
          <div className="max-h-[48vh] overflow-y-auto space-y-2 pr-0.5">
            {renderAdvisorCard(true)}
            {renderCodeCard()}
            {renderThoughtCard()}
            {renderGenomeCard()}
            {renderErrorCard()}
            {renderCityFeed(mobileNewsRef, 'h-28')}
          </div>
        )}
      </div>

      {/* === DESKTOP HUD (>= md): Original layout with optional collapse === */}
      <div className="hidden md:flex justify-between items-start pointer-events-auto gap-2 w-full max-w-full">
        {/* Stats + Human Era */}
        <div className="bg-gray-900/92 text-white p-3 rounded-xl border border-gray-700 shadow-2xl flex gap-5 items-center">
          <div className="flex flex-col">
            <span className="text-[10px] text-amber-300 uppercase font-bold tracking-widest">Era {currentEra.id + 1}/{totalEras} · {currentEra.period}</span>
            <span className="text-lg font-black text-white drop-shadow-md">{currentEra.name}</span>
          </div>
          <div className="w-px h-8 bg-gray-700"></div>
          <div className="flex flex-col">
            <span className="text-[10px] text-gray-400 uppercase font-bold tracking-widest">Treasury</span>
            <span className="text-2xl font-black text-green-400 font-mono drop-shadow-md">${stats.money.toLocaleString()}</span>
          </div>
          <div className="w-px h-8 bg-gray-700"></div>
          <div className="flex flex-col">
            <span className="text-[10px] text-gray-400 uppercase font-bold tracking-widest">Citizens</span>
            <span className="text-xl font-bold text-blue-300 font-mono drop-shadow-md">{stats.population.toLocaleString()}</span>
          </div>
          <div className="w-px h-8 bg-gray-700"></div>
          <div className="flex flex-col items-end">
            <span className="text-[10px] text-gray-400 uppercase font-bold tracking-widest">Day</span>
            <span className="text-lg font-bold text-white font-mono">{stats.day}</span>
          </div>
          <div className="w-px h-8 bg-gray-700"></div>
          <button
            onClick={onResetWorld}
            className="text-[10px] font-bold uppercase tracking-wider px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-300 hover:text-white"
            title="Start a fresh Stone Age world"
          >
            New World
          </button>
        </div>

        {/* AI Goal Panel & Autonomous Mayor */}
        <div className="flex flex-col gap-2 w-80 max-h-[calc(100vh-14.5rem)] overflow-y-auto">
          {renderAdvisorCard(false)}
          {!desktopPanelsCollapsed && (
            <>
              {renderCodeCard()}
              {renderThoughtCard()}
              {renderGenomeCard()}
              {renderErrorCard()}
            </>
          )}
        </div>
      </div>

      {/* Bottom Bar: Build Toolbar & Desktop City Feed */}
      <div className="flex justify-between items-end pointer-events-auto mt-auto gap-2 w-full max-w-full pb-1 md:pb-0">
        <div className="flex gap-1 md:gap-2 bg-gray-900/90 p-1.5 md:p-2 rounded-2xl border border-gray-600/50 shadow-2xl w-full md:w-auto overflow-x-auto no-scrollbar justify-center md:justify-start">
          <div className="flex gap-1 md:gap-2 min-w-max px-1">
            {tools.map((type) => (
              <ToolButton
                key={type}
                type={type}
                isSelected={selectedTool === type}
                onClick={() => onSelectTool(type)}
                money={stats.money}
                buildings={liveBuildings}
                eraLabel={currentEra.buildingLabels[type]}
              />
            ))}
          </div>
          <div className="hidden md:flex text-[8px] text-gray-500 uppercase writing-mode-vertical items-center justify-center font-bold tracking-widest border-l border-gray-700 pl-1 ml-1 select-none">Build</div>
        </div>

        {/* Desktop News Feed */}
        <div className="hidden md:block w-80">
          {renderCityFeed(newsRef, 'h-44')}
        </div>
      </div>

      {/* Credits */}
      <div className="hidden md:block absolute bottom-1 right-4 text-[9px] text-white/30 font-mono text-right pointer-events-auto hover:text-white/60 transition-colors">
        <a href="https://x.com/ammaar" target="_blank" rel="noreferrer">Created by @ammaar</a>
      </div>

      <LiveCodeModal
        isOpen={showCodeModal}
        onClose={() => setShowCodeModal(false)}
        codeSnapshot={codeSnapshot}
        isMutatingCode={isMutatingCode}
        autoReloadCode={autoReloadCode}
        onToggleAutoReloadCode={onToggleAutoReloadCode}
        onRunPromptedCodeEdit={onRunPromptedCodeEdit}
        onRevertCodeMutation={onRevertCodeMutation}
        onRefreshCodeStatus={onRefreshCodeStatus}
        onNotifyClientReload={onNotifyClientReload}
      />
    </div>
  );
};

export default UIOverlay;