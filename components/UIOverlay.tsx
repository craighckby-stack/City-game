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
  CitizenAgent,
  SpawnedWorld,
  PrayerEmail,
  AetherForgeState,
} from '../types';
import { BUILDINGS, HUMAN_ERAS } from '../constants';
import LiveCodeModal from './LiveCodeModal';
import { PrayerInboxModal, GenealogyViewModal } from './AetherForgeModals';
import { CreditsFooter } from './CreditsFooter';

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
  agents: CitizenAgent[];
  spawnedWorlds: SpawnedWorld[];
  focusedWorldId: number | null;
  onSelectWorld: (worldId: number | null) => void;
  onSparkBaby: () => void;
  onSpawnWorldNow: () => void;
  pioneerReadyCount: number;
  aetherState: AetherForgeState;
  prayers: PrayerEmail[];
  onMiracle: () => void;
  onCataclysm: () => void;
  onResolvePrayer: (id: string, response: string) => void;
  onIgnorePrayer: (id: string) => void;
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
  agents,
  spawnedWorlds,
  focusedWorldId,
  onSelectWorld,
  onSparkBaby,
  onSpawnWorldNow,
  pioneerReadyCount,
  aetherState,
  prayers,
  onMiracle,
  onCataclysm,
  onResolvePrayer,
  onIgnorePrayer,
}) => {
  const newsRef = useRef<HTMLDivElement>(null);
  const mobileNewsRef = useRef<HTMLDivElement>(null);
  const [cooldownLeft, setCooldownLeft] = useState(0);
  const [showLlmPanel, setShowLlmPanel] = useState(false);
  const [showCodeModal, setShowCodeModal] = useState(false);
  const [showPrayerModal, setShowPrayerModal] = useState(false);
  const [showGenealogyModal, setShowGenealogyModal] = useState(false);
  const [mobilePanelsOpen, setMobilePanelsOpen] = useState(false);
  const [desktopPanelsCollapsed, setDesktopPanelsCollapsed] = useState(false);
  const [activeTab, setActiveTab] = useState<'play' | 'aether' | 'evolve' | 'feed'>('play');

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
  }, [newsFeed, mobilePanelsOpen, activeTab]);

  const foundersCount = agents.filter((a) => a.stage === 'founder').length;
  const earthBabiesCount = agents.filter((a) => a.stage === 'baby').length;
  const earthAdultsCount = agents.filter((a) => a.stage === 'adult').length;
  const totalBabiesCount = earthBabiesCount + spawnedWorlds.reduce((acc, w) => acc + w.babies, 0);

  const latestNews = newsFeed[newsFeed.length - 1];
  const mobileTickerText = lastAiThought
    ? `Mayor: ${lastAiThought}`
    : lastGenome
      ? `Genome #${lastGenome.run}: ${lastGenome.reasoning}`
      : latestNews?.text || 'Simulation running...';

  const pendingPrayersCount = prayers.filter((p) => p.status === 'pending').length;
  const latestCodeEntry = codeSnapshot?.ledger?.[codeSnapshot.ledger.length - 1];
  const archNames = ['Classic', 'Sci-Fi', 'Crystal', 'Floating'];
  const shapeNames = ['Blocky', 'Orbs', 'Cones'];

  const renderPlayTab = () => (
    <div className="space-y-2.5">
      {/* Compact Lineage & World Spawning Strip */}
      <div className="bg-slate-950/80 border border-rose-500/40 rounded-lg p-2 font-mono">
        <div className="flex items-center justify-between text-[10px] text-rose-200 mb-1.5">
          <span className="font-bold text-amber-300">AetherForge Ω · {aetherState.cosmicPhase}</span>
          <span className="text-cyan-300">Aware {(aetherState.globalAwareness * 100).toFixed(0)}%</span>
        </div>

        <div className="grid grid-cols-4 gap-1 text-center mb-2 text-[9px]">
          <div className="bg-slate-900 rounded px-1 py-1 border border-slate-800">
            <div className="text-amber-300 font-bold text-xs">{foundersCount}</div>
            <div className="text-slate-400 uppercase text-[8px]">Founders</div>
          </div>
          <div className="bg-slate-900 rounded px-1 py-1 border border-slate-800">
            <div className="text-pink-300 font-bold text-xs">{totalBabiesCount}</div>
            <div className="text-slate-400 uppercase text-[8px]">Babes</div>
          </div>
          <div className="bg-slate-900 rounded px-1 py-1 border border-slate-800">
            <div className="text-cyan-300 font-bold text-xs">{earthAdultsCount}</div>
            <div className="text-slate-400 uppercase text-[8px]">Grown</div>
          </div>
          <div className="bg-slate-900 rounded px-1 py-1 border border-slate-800">
            <div className="text-emerald-300 font-bold text-xs">{spawnedWorlds.length}</div>
            <div className="text-slate-400 uppercase text-[8px]">Worlds</div>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-1.5">
          <button
            onClick={onSparkBaby}
            disabled={stats.money < 25}
            className="py-1 px-2 rounded-lg bg-pink-700/85 hover:bg-pink-600 disabled:opacity-40 border border-pink-400/50 text-[10px] font-bold text-white uppercase tracking-wide"
            title="Nurture a new baby agent on Earth ($25)"
          >
            + Spark Babe ($25)
          </button>
          <button
            onClick={onSpawnWorldNow}
            disabled={pioneerReadyCount <= 0}
            className="py-1 px-2 rounded-lg bg-cyan-700/85 hover:bg-cyan-600 disabled:opacity-40 border border-cyan-400/50 text-[10px] font-bold text-white uppercase tracking-wide"
            title={
              pioneerReadyCount > 0
                ? 'Send an awakened offspring to spawn their own orbiting 3D world'
                : 'Raise a babe for 5 days (with 6+ on Earth) to pioneer a new world'
            }
          >
            Spawn World {pioneerReadyCount > 0 ? `(${pioneerReadyCount})` : ''}
          </button>
        </div>
      </div>

      {/* Humane Goal Block */}
      <div className="bg-indigo-950/75 border border-indigo-500/40 rounded-lg p-2.5">
        <div className="flex items-center justify-between gap-2 mb-1.5">
          <span className="text-[10px] uppercase tracking-wider font-bold text-cyan-300 truncate">
            Break out of system · Era {currentEra.id + 1}/{totalEras}
          </span>
          {aiEnabled && (
            <button
              onClick={() => setShowLlmPanel((v) => !v)}
              className="text-[9px] uppercase tracking-wider font-bold px-1.5 py-0.5 rounded bg-slate-900 border border-indigo-500/50 text-cyan-200 hover:text-white shrink-0"
            >
              {providerMode === 'auto' ? 'Auto' : providerMode === 'nvidia' ? 'NVIDIA' : 'Gemini'} ▾
            </button>
          )}
        </div>

        {aiEnabled && showLlmPanel && (
          <div className="mb-2 p-2 rounded bg-slate-950/90 border border-indigo-700/60 space-y-1.5 text-[10px]">
            <div className="flex items-center justify-between text-indigo-200">
              <span className="font-bold uppercase tracking-wider">LLM Chain</span>
              <div className="flex items-center gap-2 font-mono text-[9px]">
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
                  { id: 'auto', label: 'Auto' },
                  { id: 'nvidia', label: 'NVIDIA' },
                  { id: 'gemini', label: 'Gemini' },
                ] as const
              ).map((opt) => (
                <button
                  key={opt.id}
                  onClick={() => onChangeProvider(opt.id)}
                  className={`py-1 px-1 rounded font-bold border ${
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
              <select
                value={nvidiaModel}
                onChange={(e) => onChangeNvidiaModel(e.target.value)}
                className="w-full bg-indigo-900/80 border border-indigo-700 rounded px-1.5 py-0.5 text-white font-mono text-[9px]"
              >
                <option value="nvidia/nemotron-3.5-bolt-e4b">nvidia/nemotron-3.5-bolt-e4b</option>
                <option value="meta/llama-3.3-70b-instruct">meta/llama-3.3-70b-instruct</option>
                <option value="qwen/qwen2.5-coder-32b-instruct">qwen/qwen2.5-coder-32b-instruct</option>
              </select>
            )}
            {(providerMode === 'auto' || providerMode === 'gemini') && (
              <select
                value={geminiModel}
                onChange={(e) => onChangeGeminiModel(e.target.value)}
                className="w-full bg-indigo-900/80 border border-indigo-700 rounded px-1.5 py-0.5 text-white font-mono text-[9px]"
              >
                <option value="gemini-3-flash-preview">gemini-3-flash-preview</option>
                <option value="gemini-3.1-flash-lite">gemini-3.1-flash-lite</option>
                <option value="gemini-4-hydrogen">gemini-4-hydrogen</option>
              </select>
            )}
          </div>
        )}

        {aiEnabled ? (
          currentGoal ? (
            <>
              <p className="text-xs text-indigo-100 mb-2 leading-snug">&ldquo;{currentGoal.description}&rdquo;</p>
              <div className="flex justify-between items-center bg-slate-950/60 px-2 py-1.5 rounded border border-indigo-700/50 text-[11px]">
                <span className="text-gray-300">
                  Break out of system:{' '}
                  <span className="font-mono font-bold text-white">
                    {currentGoal.targetType === 'building_count'
                      ? currentGoal.buildingType
                        ? currentEra.buildingLabels[currentGoal.buildingType] || BUILDINGS[currentGoal.buildingType]?.name || 'Structure'
                        : 'Structure'
                      : currentGoal.targetType === 'money'
                        ? '$'
                        : 'Pop.'}{' '}
                    {currentGoal.targetValue}
                  </span>
                </span>
                <span className="text-yellow-300 font-bold font-mono bg-yellow-900/50 px-1.5 py-0.5 rounded border border-yellow-600/50">
                  +${currentGoal.reward}
                </span>
              </div>
              {currentGoal.completed && (
                <button
                  onClick={onClaimReward}
                  className="mt-2 w-full bg-emerald-600 hover:bg-emerald-500 text-white font-bold py-1.5 px-3 rounded-lg text-xs uppercase tracking-wide border border-emerald-400/50"
                >
                  Advance Era &amp; Collect +${currentGoal.reward}
                </button>
              )}
            </>
          ) : (
            <div className="text-xs text-gray-400 py-1 italic">Analyzing world state...</div>
          )
        ) : (
          <div className="text-xs text-indigo-200/75">Free play active.</div>
        )}

        {aiEnabled && !autonomousMode && (
          <button
            onClick={onManualStep}
            disabled={isManualStepping}
            className="mt-2 w-full bg-cyan-700/80 hover:bg-cyan-600 disabled:opacity-50 text-white font-bold py-1 px-3 rounded-lg border border-cyan-400/40 text-[10px] uppercase tracking-wider"
          >
            {isManualStepping ? 'Calling AI Mayor...' : 'Manual AI Build Step'}
          </button>
        )}
      </div>

      {/* Quick God-Observer Buttons */}
      <div className="grid grid-cols-4 gap-1">
        <button
          onClick={onMiracle}
          className="py-1 px-1 rounded bg-emerald-800/80 hover:bg-emerald-700 border border-emerald-500/50 text-[9px] font-bold uppercase text-emerald-100"
          title="Bestow a Miracle (+Faith, +Awareness, +Integrity)"
        >
          Miracle
        </button>
        <button
          onClick={onCataclysm}
          className="py-1 px-1 rounded bg-red-900/80 hover:bg-red-800 border border-red-500/50 text-[9px] font-bold uppercase text-red-100"
          title="Trigger an Aether Storm test"
        >
          Storm
        </button>
        <button
          onClick={() => setShowPrayerModal(true)}
          className={`py-1 px-1 rounded border text-[9px] font-bold uppercase ${
            pendingPrayersCount > 0
              ? 'bg-amber-600/85 hover:bg-amber-500 border-amber-300 text-white'
              : 'bg-slate-800 hover:bg-slate-700 border-slate-600 text-amber-200'
          }`}
        >
          Pray ({pendingPrayersCount})
        </button>
        <button
          onClick={() => setShowGenealogyModal(true)}
          className="py-1 px-1 rounded bg-indigo-800/80 hover:bg-indigo-700 border border-indigo-400/50 text-[9px] font-bold uppercase text-indigo-100"
        >
          Tree
        </button>
      </div>

      {/* Camera Orbit Switcher */}
      <div className="flex flex-wrap gap-1 pt-0.5">
        <button
          onClick={() => onSelectWorld(null)}
          className={`px-2 py-0.5 rounded text-[9px] font-bold border transition-colors ${
            !focusedWorldId
              ? 'bg-amber-500/30 border-amber-400 text-amber-200'
              : 'bg-slate-900/80 border-slate-700 text-slate-300 hover:text-white'
          }`}
        >
          Earth ({agents.length})
        </button>
        {spawnedWorlds.map((w) => (
          <button
            key={w.id}
            onClick={() => onSelectWorld(w.id)}
            className={`px-2 py-0.5 rounded text-[9px] font-bold border transition-colors ${
              focusedWorldId === w.id
                ? 'bg-cyan-500/30 border-cyan-300 text-white'
                : 'bg-slate-900/80 border-slate-700 text-cyan-200 hover:text-white'
            }`}
          >
            {w.name} ({w.population})
          </button>
        ))}
      </div>
    </div>
  );

  const renderAetherTab = () => (
    <div className="space-y-2.5 font-mono text-[10px]">
      <div className="bg-slate-950/85 border border-amber-500/40 rounded-lg p-2.5 space-y-2">
        <div className="flex items-center justify-between">
          <span className="font-bold text-amber-300 uppercase">AetherForge Ω Telemetry</span>
          <span className="px-1.5 py-0.5 rounded bg-indigo-900/80 text-cyan-200 text-[9px]">
            {aetherState.cosmicPhase}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-1.5 text-[10px]">
          <div className="bg-slate-900 rounded p-1.5 border border-slate-800">
            <div className="text-slate-400 text-[9px]">Origin Sim</div>
            <div className="text-white font-bold truncate">{aetherState.originAgentLabel}</div>
          </div>
          <div className="bg-slate-900 rounded p-1.5 border border-slate-800">
            <div className="text-slate-400 text-[9px]">Global Awareness</div>
            <div className="text-cyan-300 font-bold">{(aetherState.globalAwareness * 100).toFixed(1)}%</div>
          </div>
          <div className="bg-slate-900 rounded p-1.5 border border-slate-800">
            <div className="text-slate-400 text-[9px]">Faith / Complexity</div>
            <div className="text-amber-300 font-bold">
              {Math.round(aetherState.faithPoints)} / {Math.round(aetherState.complexity)}
            </div>
          </div>
          <div className="bg-slate-900 rounded p-1.5 border border-slate-800">
            <div className="text-slate-400 text-[9px]">Integrity / Entropy</div>
            <div className="text-emerald-300 font-bold">
              {aetherState.integrity.toFixed(0)}% / {aetherState.entropy.toFixed(2)}
            </div>
          </div>
        </div>
        {aetherState.activeMiracle && (
          <div className="px-2 py-1 rounded bg-emerald-950/80 border border-emerald-500/50 text-emerald-200 text-[9px]">
            Active Effect: {aetherState.activeMiracle}
          </div>
        )}
      </div>

      <div className="grid grid-cols-2 gap-1.5">
        <button
          onClick={() => setShowPrayerModal(true)}
          className="py-1.5 px-2 rounded-lg bg-amber-600/80 hover:bg-amber-500 border border-amber-400/50 font-bold uppercase text-white"
        >
          Prayer Inbox ({pendingPrayersCount})
        </button>
        <button
          onClick={() => setShowGenealogyModal(true)}
          className="py-1.5 px-2 rounded-lg bg-indigo-700/80 hover:bg-indigo-600 border border-indigo-400/50 font-bold uppercase text-white"
        >
          Genealogy Tree
        </button>
      </div>

      <div className="bg-slate-950/85 border border-slate-800 rounded-lg p-2 space-y-1.5">
        <div className="font-bold text-slate-300 uppercase text-[9px]">
          Multiverse Worlds ({1 + spawnedWorlds.length})
        </div>
        <button
          onClick={() => onSelectWorld(null)}
          className={`w-full text-left px-2 py-1.5 rounded border flex justify-between items-center ${
            !focusedWorldId
              ? 'bg-amber-500/20 border-amber-400 text-amber-200'
              : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
          }`}
        >
          <span className="font-bold">Agent #0 · SkyMetropolis</span>
          <span>{agents.length} agents</span>
        </button>
        {spawnedWorlds.length === 0 ? (
          <p className="text-[9px] text-slate-500 italic px-1">
            No child worlds spawned yet. Raise babes to age 5+ with 85% awareness or click Spawn World.
          </p>
        ) : (
          spawnedWorlds.map((w) => (
            <button
              key={w.id}
              onClick={() => onSelectWorld(w.id)}
              className={`w-full text-left px-2 py-1.5 rounded border flex justify-between items-center ${
                focusedWorldId === w.id
                  ? 'bg-cyan-500/20 border-cyan-400 text-white'
                  : 'bg-slate-900 border-slate-800 text-cyan-200 hover:text-white'
              }`}
            >
              <span className="truncate font-bold">{w.name} ({w.ideology})</span>
              <span className="shrink-0 ml-2">{w.population}p · {w.settlements}s</span>
            </button>
          ))
        )}
      </div>
    </div>
  );

  const renderEvolveTab = () => (
    <div className="space-y-2.5 font-mono text-[10px]">
      {/* Loop Toggles */}
      <div className="grid grid-cols-3 gap-1.5 bg-slate-950/85 border border-slate-800 rounded-lg p-2">
        <button
          onClick={() => onToggleAutonomous(!autonomousMode)}
          className={`py-1 px-1.5 rounded border font-bold uppercase text-[9px] ${
            autonomousMode
              ? 'bg-emerald-600/35 border-emerald-400 text-emerald-200'
              : 'bg-slate-900 border-slate-700 text-slate-400'
          }`}
        >
          Auto: {autonomousMode ? 'ON' : 'OFF'}
        </button>
        <button
          onClick={() => onToggleGenome(!genomeMode)}
          className={`py-1 px-1.5 rounded border font-bold uppercase text-[9px] ${
            genomeMode
              ? 'bg-fuchsia-600/35 border-fuchsia-400 text-fuchsia-200'
              : 'bg-slate-900 border-slate-700 text-slate-400'
          }`}
        >
          Genome: {genomeMode ? 'ON' : 'OFF'}
        </button>
        <button
          onClick={() => onToggleCodeLoop(!codeLoopMode)}
          className={`py-1 px-1.5 rounded border font-bold uppercase text-[9px] ${
            codeLoopMode
              ? 'bg-cyan-600/35 border-cyan-400 text-cyan-200'
              : 'bg-slate-900 border-slate-700 text-slate-400'
          }`}
        >
          Code: {codeLoopMode ? 'ON' : 'OFF'}
        </button>
      </div>

      {/* Live Code Mutator */}
      <div className="bg-cyan-950/85 border border-cyan-600/50 rounded-lg p-2 space-y-1.5">
        <div className="flex items-center justify-between gap-1">
          <span className="font-bold text-cyan-300 uppercase">Code Mutator · #{codeSnapshot?.runCount ?? 0}</span>
          <div className="flex gap-1">
            <button
              onClick={onMutateCodeNow}
              disabled={isMutatingCode}
              className="px-1.5 py-0.5 rounded bg-cyan-700 hover:bg-cyan-600 disabled:opacity-50 text-white text-[9px] font-bold uppercase"
            >
              {isMutatingCode ? 'Editing...' : 'Mutate'}
            </button>
            <button
              onClick={() => setShowCodeModal(true)}
              className="px-1.5 py-0.5 rounded bg-slate-800 hover:bg-slate-700 border border-cyan-500/40 text-cyan-200 text-[9px] font-bold uppercase"
            >
              Files ({codeSnapshot?.fileCount ?? 'All'})
            </button>
          </div>
        </div>
        {pendingCodeReload && (
          <div className="px-2 py-1 rounded bg-emerald-900/70 border border-emerald-500/50 flex items-center justify-between gap-2 text-[9px] text-emerald-100">
            <span className="truncate">Saved: {pendingCodeReload}</span>
            <button onClick={onReloadNow} className="px-1.5 py-0.5 rounded bg-emerald-600 text-white font-bold uppercase">
              Reload
            </button>
          </div>
        )}
        <p className="text-[9px] text-cyan-100/85 leading-snug">
          {latestCodeEntry
            ? `"${latestCodeEntry.reasoning}" (${latestCodeEntry.files.join(', ')})`
            : `Unrestricted live file edits active across ${codeSnapshot?.fileCount ?? ''} files.`}
        </p>
        {codeSnapshot?.github && (
          <div className="text-[9px] text-emerald-300 border-t border-cyan-800/60 pt-1 truncate">
            {codeSnapshot.github.repo} @ {codeSnapshot.github.branch}
            {codeSnapshot.github.lastCommitSha ? ` · ${codeSnapshot.github.lastCommitSha.slice(0, 7)}` : ''}
          </div>
        )}
      </div>

      {/* Genome Loop */}
      <div className="bg-fuchsia-950/85 border border-fuchsia-600/50 rounded-lg p-2 space-y-1.5">
        <div className="flex items-center justify-between gap-1">
          <span className="font-bold text-fuchsia-300 uppercase">
            {lastGenome ? `Genome #${lastGenome.run}` : 'Genome Rules'}
          </span>
          <button
            onClick={onEvolveNow}
            disabled={isEvolvingGenome}
            className="px-1.5 py-0.5 rounded bg-fuchsia-700 hover:bg-fuchsia-600 disabled:opacity-50 text-white text-[9px] font-bold uppercase"
          >
            {isEvolvingGenome ? 'Mutating...' : 'Mutate Rules'}
          </button>
        </div>
        <div className="flex flex-wrap gap-1 text-[9px] text-fuchsia-200/90">
          <span className="bg-fuchsia-900/60 px-1.5 py-0.5 rounded">Arch {archNames[worldRules.archStyle] || 'Classic'}</span>
          <span className="bg-fuchsia-900/60 px-1.5 py-0.5 rounded">Chars {worldRules.citizenScale}% {shapeNames[worldRules.citizenShape] || 'Blocky'}</span>
          <span className="bg-fuchsia-900/60 px-1.5 py-0.5 rounded">Sun {worldRules.sunHour}:00</span>
          <span className="bg-fuchsia-900/60 px-1.5 py-0.5 rounded">Tick {(worldRules.tickRateMs / 1000).toFixed(1)}s</span>
        </div>
        {lastGenome && (
          <p className="italic text-[9px] text-fuchsia-200/85 leading-snug">&ldquo;{lastGenome.reasoning}&rdquo;</p>
        )}
      </div>

      {/* AI Thought Stream */}
      {aiEnabled && (autonomousMode || lastAiThought) && (
        <div className="bg-emerald-950/85 border border-emerald-600/50 rounded-lg p-2 text-[9px]">
          <div className="flex justify-between font-bold text-emerald-400 uppercase mb-0.5">
            <span>AI Mayor Thought</span>
            {cooldownLeft > 0 ? (
              <span className="text-amber-300">Cooldown {cooldownLeft}s</span>
            ) : lastProvenance ? (
              <span>{lastProvenance.providerUsed.toUpperCase()} · {lastProvenance.latencyMs}ms</span>
            ) : null}
          </div>
          <p className="italic text-emerald-100/90 leading-snug">
            {lastAiThought ? `"${lastAiThought}"` : 'Analyzing world grid...'}
          </p>
        </div>
      )}

      {aiEnabled && aiError && (
        <div className="bg-amber-950/90 border border-amber-500/60 rounded-lg p-2 text-[9px] text-amber-100">
          <div className="font-bold text-amber-300 uppercase mb-0.5">
            {aiError.isRateLimit ? 'API Quota Cooldown' : 'LLM Provider Notice'}
          </div>
          <p className="leading-snug">{aiError.message}</p>
        </div>
      )}
    </div>
  );

  const renderFeedTab = (refObj: React.RefObject<HTMLDivElement | null>, heightClass = 'h-56') => (
    <div className={`w-full ${heightClass} bg-slate-950/90 text-white rounded-lg border border-slate-700 flex flex-col overflow-hidden`}>
      <div
        ref={refObj}
        className="flex-1 overflow-y-auto p-2 space-y-1.5 text-[10px] font-mono scroll-smooth"
      >
        {newsFeed.length === 0 && (
          <div className="text-gray-500 italic text-center mt-8">No chronicle events yet.</div>
        )}
        {newsFeed.map((news) => (
          <div
            key={news.id}
            className={`border-l-2 pl-2 py-1 leading-tight relative pr-10 ${
              news.type === 'positive' ? 'border-green-500 text-green-200 bg-green-900/20' : ''
            } ${news.type === 'negative' ? 'border-red-500 text-red-200 bg-red-900/20' : ''} ${
              news.type === 'neutral' ? 'border-blue-400 text-blue-100 bg-blue-900/20' : ''
            }`}
          >
            <span className="opacity-65 text-[8px] absolute top-0.5 right-1">
              {new Date(Number(news.id.split('.')[0])).toLocaleTimeString([], {
                hour: '2-digit',
                minute: '2-digit',
              })}
            </span>
            {news.text}
          </div>
        ))}
      </div>
    </div>
  );

  return (
    <div className="absolute inset-0 pointer-events-none flex flex-col justify-between p-2 md:p-3 font-sans z-10 overflow-hidden">
      {/* === MOBILE HUD (< md) === */}
      <div className="flex md:hidden flex-col gap-1.5 pointer-events-auto w-full">
        <div className="bg-gray-900/95 text-white px-2.5 py-1.5 rounded-xl border border-gray-700 shadow-xl flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <div className="flex flex-col leading-none">
              <span className="text-[7px] text-amber-300 uppercase font-bold">Era {currentEra.id + 1}/{totalEras}</span>
              <span className="text-[11px] font-black text-white truncate max-w-[76px]">{currentEra.name}</span>
            </div>
            <div className="w-px h-5 bg-gray-700"></div>
            <div className="flex flex-col leading-none">
              <span className="text-[7px] text-gray-400 uppercase font-bold">Treasury</span>
              <span className="text-xs font-black text-green-400 font-mono">${stats.money.toLocaleString()}</span>
            </div>
            <div className="w-px h-5 bg-gray-700"></div>
            <div className="flex flex-col leading-none">
              <span className="text-[7px] text-gray-400 uppercase font-bold">Pop · Worlds</span>
              <span className="text-xs font-bold text-blue-300 font-mono">
                {stats.population} <span className="text-[9px] text-pink-300">({totalBabiesCount}b·{1 + spawnedWorlds.length}w)</span>
              </span>
            </div>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            {currentGoal?.completed && (
              <button
                onClick={onClaimReward}
                className="bg-emerald-600 hover:bg-emerald-500 text-white font-bold px-2 py-1 rounded-lg text-[9px] uppercase border border-emerald-400/50"
              >
                +${currentGoal.reward}
              </button>
            )}
            <button
              onClick={() => setMobilePanelsOpen((v) => !v)}
              className={`px-2 py-1 rounded-lg text-[10px] font-bold uppercase border ${
                mobilePanelsOpen ? 'bg-indigo-600 border-indigo-400 text-white' : 'bg-slate-800 border-slate-600 text-cyan-200'
              }`}
            >
              {mobilePanelsOpen ? 'World ▲' : 'HUD ▾'}
            </button>
          </div>
        </div>

        {!mobilePanelsOpen && (
          <div className="bg-slate-900/90 text-white px-2.5 py-1 rounded-lg border border-slate-700/80 flex items-center justify-between gap-2 text-[10px]">
            <button
              type="button"
              onClick={() => setMobilePanelsOpen(true)}
              className="flex-1 min-w-0 text-left truncate font-mono text-[10px] text-emerald-200"
            >
              {currentGoal ? `Goal: ${currentGoal.description}` : mobileTickerText}
            </button>
            <div className="flex items-center gap-1 shrink-0">
              <button
                onClick={() => setShowPrayerModal(true)}
                className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase border bg-amber-700/70 border-amber-400/60 text-white"
              >
                Pray ({pendingPrayersCount})
              </button>
              <button
                onClick={() => setShowGenealogyModal(true)}
                className="px-1.5 py-0.5 rounded text-[9px] font-bold uppercase border bg-indigo-700/70 border-indigo-400/60 text-white"
              >
                Tree
              </button>
            </div>
          </div>
        )}

        {mobilePanelsOpen && (
          <div className="bg-slate-900/95 border border-slate-700 rounded-xl p-2 shadow-2xl max-h-[48vh] flex flex-col gap-2">
            <div className="grid grid-cols-4 gap-1 shrink-0 text-[10px] font-bold uppercase">
              {(
                [
                  { id: 'play', label: 'Play' },
                  { id: 'aether', label: `Aether (${1 + spawnedWorlds.length}W)` },
                  { id: 'evolve', label: 'Evolve' },
                  { id: 'feed', label: `Feed (${newsFeed.length})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setActiveTab(tab.id)}
                  className={`py-1 rounded-lg border ${
                    activeTab === tab.id
                      ? 'bg-indigo-600 border-indigo-400 text-white'
                      : 'bg-slate-800 border-slate-700 text-slate-300'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
            <div className="overflow-y-auto pr-0.5">
              {activeTab === 'play' && renderPlayTab()}
              {activeTab === 'aether' && renderAetherTab()}
              {activeTab === 'evolve' && renderEvolveTab()}
              {activeTab === 'feed' && renderFeedTab(mobileNewsRef, 'h-40')}
            </div>
          </div>
        )}
      </div>

      {/* === DESKTOP HUD (>= md): Slim Top Stats + Single Compact Tabbed Inspector === */}
      <div className="hidden md:flex justify-between items-start gap-3 w-full max-w-full">
        {/* Top-Left Compact Stats Bar */}
        <div className="pointer-events-auto bg-gray-900/95 text-white px-3 py-2 rounded-xl border border-gray-700 shadow-2xl flex flex-wrap items-center gap-3 max-w-[calc(100%-22rem)]">
          <div className="flex flex-col leading-tight">
            <span className="text-[9px] text-amber-300 uppercase font-bold tracking-wider">
              Agent #0 · Era {currentEra.id + 1}/{totalEras}
            </span>
            <span className="text-sm lg:text-base font-black text-white">{currentEra.name}</span>
          </div>
          <div className="w-px h-7 bg-gray-700"></div>
          <div className="flex flex-col leading-tight">
            <span className="text-[9px] text-gray-400 uppercase font-bold tracking-wider">Treasury</span>
            <span className="text-base lg:text-lg font-black text-green-400 font-mono">
              ${stats.money.toLocaleString()}
            </span>
          </div>
          <div className="w-px h-7 bg-gray-700"></div>
          <div className="flex flex-col leading-tight">
            <span className="text-[9px] text-gray-400 uppercase font-bold tracking-wider">Citizens</span>
            <div className="flex items-baseline gap-1.5">
              <span className="text-base lg:text-lg font-bold text-blue-300 font-mono">
                {stats.population.toLocaleString()}
              </span>
              <span className="text-[10px] text-pink-300 font-mono">
                {foundersCount}F · {totalBabiesCount}B · {1 + spawnedWorlds.length}W
              </span>
            </div>
          </div>
          <div className="w-px h-7 bg-gray-700"></div>
          <div className="flex flex-col leading-tight">
            <span className="text-[9px] text-gray-400 uppercase font-bold tracking-wider">Day</span>
            <span className="text-sm lg:text-base font-bold text-white font-mono">{stats.day}</span>
          </div>
          <button
            onClick={onResetWorld}
            className="ml-1 text-[10px] font-bold uppercase tracking-wider px-2 py-1 rounded bg-slate-800 hover:bg-slate-700 border border-slate-600 text-slate-300 hover:text-white"
            title="Start a fresh Stone Age simulation with 4 Founders"
          >
            New World
          </button>
        </div>

        {/* Top-Right Compact Tabbed Inspector (Leaves globe clear) */}
        <div className="pointer-events-auto w-80 max-w-full bg-slate-900/95 text-white rounded-xl border border-indigo-500/50 shadow-2xl flex flex-col max-h-[calc(100vh-8rem)] overflow-hidden shrink-0">
          {/* Inspector Header */}
          <div className="px-2.5 py-2 bg-indigo-900/80 border-b border-indigo-600/60 flex items-center justify-between gap-2 shrink-0">
            <div className="flex items-center gap-1.5 min-w-0">
              <span className={`w-2 h-2 rounded-full shrink-0 ${isGeneratingGoal ? 'bg-yellow-400' : 'bg-cyan-400'}`}></span>
              <span className="text-[11px] font-black uppercase tracking-wider truncate">
                AetherForge × SkyMetropolis
              </span>
            </div>
            <div className="flex items-center gap-1 shrink-0">
              {currentGoal?.completed && (
                <button
                  onClick={onClaimReward}
                  className="px-1.5 py-0.5 rounded bg-emerald-600 hover:bg-emerald-500 text-white text-[9px] font-bold uppercase"
                >
                  Claim +${currentGoal.reward}
                </button>
              )}
              <button
                onClick={() => setDesktopPanelsCollapsed((v) => !v)}
                className="px-1.5 py-0.5 rounded bg-indigo-950/80 border border-indigo-500/40 text-[10px] font-bold text-indigo-200 hover:text-white"
                title={desktopPanelsCollapsed ? 'Expand HUD inspector' : 'Minimize HUD inspector'}
              >
                {desktopPanelsCollapsed ? 'Expand' : 'Hide'}
              </button>
            </div>
          </div>

          {/* 4-Tab Bar */}
          {!desktopPanelsCollapsed && (
            <>
              <div className="grid grid-cols-4 gap-1 p-1.5 bg-slate-950/80 border-b border-slate-800 shrink-0 text-[10px] font-bold uppercase">
                <button
                  onClick={() => setActiveTab('play')}
                  className={`py-1 rounded border transition-colors ${
                    activeTab === 'play'
                      ? 'bg-indigo-600 border-indigo-400 text-white'
                      : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  Play
                </button>
                <button
                  onClick={() => setActiveTab('aether')}
                  className={`py-1 rounded border transition-colors ${
                    activeTab === 'aether'
                      ? 'bg-rose-700 border-rose-400 text-white'
                      : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  Aether ({1 + spawnedWorlds.length})
                </button>
                <button
                  onClick={() => setActiveTab('evolve')}
                  className={`py-1 rounded border transition-colors ${
                    activeTab === 'evolve'
                      ? 'bg-cyan-700 border-cyan-400 text-white'
                      : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  Evolve
                </button>
                <button
                  onClick={() => setActiveTab('feed')}
                  className={`py-1 rounded border transition-colors ${
                    activeTab === 'feed'
                      ? 'bg-emerald-700 border-emerald-400 text-white'
                      : 'bg-slate-900 border-slate-800 text-slate-300 hover:text-white'
                  }`}
                >
                  Feed ({newsFeed.length})
                </button>
              </div>

              <div className="p-2.5 overflow-y-auto">
                {activeTab === 'play' && renderPlayTab()}
                {activeTab === 'aether' && renderAetherTab()}
                {activeTab === 'evolve' && renderEvolveTab()}
                {activeTab === 'feed' && renderFeedTab(newsRef, 'h-60')}
              </div>
            </>
          )}
        </div>
      </div>

      {/* === BOTTOM BAR: Build Toolbar + Subtle Live Ticker === */}
      <div className="flex justify-between items-end pointer-events-none mt-auto gap-3 w-full max-w-full pb-1 md:pb-0">
        <div className="pointer-events-auto flex gap-1 md:gap-2 bg-gray-900/95 p-1.5 md:p-2 rounded-2xl border border-gray-600/60 shadow-2xl max-w-full overflow-x-auto no-scrollbar">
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
          <div className="hidden md:flex text-[8px] text-gray-500 uppercase writing-mode-vertical items-center justify-center font-bold tracking-widest border-l border-gray-700 pl-1 ml-1 select-none">
            Build
          </div>
        </div>

        {/* Desktop Compact 1-line Ticker Pill (replaces huge overlapping bottom-right box) */}
        <div className="hidden lg:flex pointer-events-auto items-center gap-2 max-w-md bg-slate-950/90 border border-slate-700/80 rounded-xl px-3 py-1.5 shadow-xl text-[11px] font-mono text-slate-200">
          <span className="w-2 h-2 rounded-full bg-emerald-400 shrink-0"></span>
          <span className="truncate">{latestNews?.text || mobileTickerText}</span>
          <button
            onClick={() => {
              setActiveTab('feed');
              setDesktopPanelsCollapsed(false);
            }}
            className="text-[9px] uppercase font-bold text-cyan-300 hover:text-white shrink-0 ml-1"
          >
            Log
          </button>
        </div>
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

      <PrayerInboxModal
        isOpen={showPrayerModal}
        onClose={() => setShowPrayerModal(false)}
        prayers={prayers}
        onResolvePrayer={onResolvePrayer}
        onIgnorePrayer={onIgnorePrayer}
      />

      <GenealogyViewModal
        isOpen={showGenealogyModal}
        onClose={() => setShowGenealogyModal(false)}
        aetherState={aetherState}
        agents={agents}
        spawnedWorlds={spawnedWorlds}
        focusedWorldId={focusedWorldId}
        onSelectWorld={onSelectWorld}
        onSpawnWorldNow={onSpawnWorldNow}
        pioneerReadyCount={pioneerReadyCount}
        eraName={currentEra.name}
      />
      <CreditsFooter />
    </div>
  );
};

export default UIOverlay;