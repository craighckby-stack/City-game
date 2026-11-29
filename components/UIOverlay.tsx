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
  GenomeSnapshot,
} from '../types';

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
  buildings: Record<BuildingType, BuildingConfig>;
  genome: GenomeSnapshot | null;
  isMutating: boolean;
  genomeAuto: boolean;
  onToggleGenomeAuto: (val: boolean) => void;
  onMutateNow: () => void;
  onResetGenome: () => void;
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
  config: BuildingConfig;
}> = ({ type, isSelected, onClick, money, config }) => {
  const canAfford = money >= config.cost;
  const isBulldoze = type === BuildingType.None;
  
  // Use 3D color for preview
  const bgColor = isBulldoze ? config.color : config.color;

  return (
    <button
      onClick={onClick}
      disabled={!isBulldoze && !canAfford}
      className={`
        relative flex flex-col items-center justify-center rounded-lg border-2 transition-all shadow-lg backdrop-blur-sm flex-shrink-0
        w-14 h-14 md:w-16 md:h-16
        ${isSelected ? 'border-white bg-white/20 scale-110 z-10' : 'border-gray-600 bg-gray-900/80 hover:bg-gray-800'}
        ${!isBulldoze && !canAfford ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}
      `}
      title={config.description}
    >
      <div className="w-6 h-6 md:w-8 md:h-8 rounded mb-0.5 md:mb-1 border border-black/30 shadow-inner flex items-center justify-center overflow-hidden" style={{ backgroundColor: isBulldoze ? 'transparent' : bgColor }}>
        {isBulldoze && <div className="w-full h-full bg-red-600 text-white flex justify-center items-center font-bold text-base md:text-lg">✕</div>}
        {type === BuildingType.Road && <div className="w-full h-2 bg-gray-800 transform -rotate-45"></div>}
      </div>
      <span className="text-[8px] md:text-[10px] font-bold text-white uppercase tracking-wider drop-shadow-md leading-none">{config.name}</span>
      {config.cost > 0 && (
        <span className={`text-[8px] md:text-[10px] font-mono leading-none ${canAfford ? 'text-green-300' : 'text-red-400'}`}>${config.cost}</span>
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
  buildings,
  genome,
  isMutating,
  genomeAuto,
  onToggleGenomeAuto,
  onMutateNow,
  onResetGenome
}) => {
  const newsRef = useRef<HTMLDivElement>(null);
  const [cooldownLeft, setCooldownLeft] = useState(0);
  const [showLlmPanel, setShowLlmPanel] = useState(false);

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
  }, [newsFeed]);

  return (
    <div className="absolute inset-0 pointer-events-none flex flex-col justify-between p-2 md:p-4 font-sans z-10">
      
      {/* Top Bar: Stats & Goal */}
      <div className="flex flex-col md:flex-row md:justify-between md:items-start pointer-events-auto gap-2 w-full max-w-full">
        
        {/* Stats */}
        <div className="bg-gray-900/90 text-white p-2 md:p-3 rounded-xl border border-gray-700 shadow-2xl backdrop-blur-md flex gap-3 md:gap-6 items-center justify-between md:justify-start w-full md:w-auto">
          <div className="flex flex-col">
            <span className="text-[8px] md:text-[10px] text-gray-400 uppercase font-bold tracking-widest">Treasury</span>
            <span className="text-lg md:text-2xl font-black text-green-400 font-mono drop-shadow-md">${stats.money.toLocaleString()}</span>
          </div>
          <div className="w-px h-6 md:h-8 bg-gray-700"></div>
          <div className="flex flex-col">
            <span className="text-[8px] md:text-[10px] text-gray-400 uppercase font-bold tracking-widest">Citizens</span>
            <span className="text-base md:text-xl font-bold text-blue-300 font-mono drop-shadow-md">{stats.population.toLocaleString()}</span>
          </div>
          <div className="w-px h-6 md:h-8 bg-gray-700"></div>
          <div className="flex flex-col items-end">
             <span className="text-[8px] md:text-[10px] text-gray-400 uppercase font-bold tracking-widest">Day</span>
             <span className="text-base md:text-lg font-bold text-white font-mono">{stats.day}</span>
          </div>
        </div>

        {/* AI Goal Panel & Autonomous Mayor */}
        <div className="flex flex-col gap-2 w-full md:w-80">
          <div className={`bg-indigo-900/90 text-white rounded-xl border-2 border-indigo-500/50 shadow-[0_0_20px_rgba(99,102,241,0.4)] backdrop-blur-md overflow-hidden transition-all ${!aiEnabled ? 'opacity-80 grayscale-[0.5]' : ''}`}>
            <div className="bg-indigo-800/80 px-3 md:px-4 py-1.5 md:py-2 flex justify-between items-center border-b border-indigo-600">
              <span className="font-bold uppercase text-[10px] md:text-xs tracking-widest flex items-center gap-2 shadow-sm">
                {aiEnabled ? (
                  <>
                    <span className={`w-2 h-2 rounded-full ${isGeneratingGoal ? 'bg-yellow-400 animate-ping' : 'bg-cyan-400 animate-pulse'}`}></span>
                    AI Advisor & Autopilot
                  </>
                ) : (
                  <>
                    <span className="w-2 h-2 rounded-full bg-green-400"></span>
                    Sandbox
                  </>
                )}
              </span>
              <div className="flex items-center gap-2">
                {aiEnabled && (
                  <button
                    onClick={() => setShowLlmPanel((v) => !v)}
                    className="text-[9px] uppercase tracking-wider font-bold px-1.5 py-0.5 rounded bg-indigo-950/80 border border-indigo-500/50 text-cyan-200 hover:text-white"
                    title="Select NVIDIA NIM or Manual Gemini Provider"
                  >
                    {providerMode === 'auto' ? 'Auto' : providerMode === 'nvidia' ? 'NVIDIA' : 'Gemini'} ▾
                  </button>
                )}
                {/* Autopilot Toggle Switch */}
                <div className="flex items-center gap-1.5">
                  <span className="text-[9px] uppercase tracking-wider font-bold text-emerald-300">Autopilot</span>
                  <button
                    onClick={() => onToggleAutonomous(!autonomousMode)}
                    className={`w-8 h-4 rounded-full transition-colors relative flex items-center px-0.5 ${autonomousMode ? 'bg-emerald-500' : 'bg-gray-700'}`}
                    title="Toggle Autonomous AI Mayor"
                  >
                    <div className={`w-3 h-3 rounded-full bg-white transition-transform ${autonomousMode ? 'translate-x-4' : 'translate-x-0'}`}></div>
                  </button>
                </div>
              </div>
            </div>

            {/* V1 Multi-Provider (NVIDIA NIM + Manual Gemini) Controls */}
            {aiEnabled && showLlmPanel && (
              <div className="px-3 py-2.5 bg-indigo-950/90 border-b border-indigo-700/60 space-y-2 text-[10px]">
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
            
            <div className="p-3 md:p-4">
              {aiEnabled ? (
                currentGoal ? (
                  <>
                    <p className="text-xs md:text-sm font-medium text-indigo-100 mb-2 md:mb-3 leading-tight drop-shadow">"{currentGoal.description}"</p>
                    
                    <div className="flex justify-between items-center mt-1 md:mt-2 bg-indigo-950/60 p-1.5 md:p-2 rounded-lg border border-indigo-700/50">
                      <div className="text-[10px] md:text-xs text-gray-300">
                        Goal: <span className="font-mono font-bold text-white">
                          {currentGoal.targetType === 'building_count' ? buildings[currentGoal.buildingType!].name : 
                           currentGoal.targetType === 'money' ? '$' : 'Pop.'} {currentGoal.targetValue}
                        </span>
                      </div>
                      <div className="text-[10px] md:text-xs text-yellow-300 font-bold font-mono bg-yellow-900/50 px-2 py-0.5 rounded border border-yellow-600/50">
                        +${currentGoal.reward}
                      </div>
                    </div>
    
                    {currentGoal.completed && (
                      <button
                        onClick={onClaimReward}
                        className="mt-2 md:mt-3 w-full bg-gradient-to-r from-green-600 to-emerald-600 hover:from-green-500 hover:to-emerald-500 text-white font-bold py-1.5 md:py-2 px-4 rounded shadow-[0_0_15px_rgba(34,197,94,0.6)] transition-all animate-bounce text-xs md:text-sm uppercase tracking-wide border border-green-400/50"
                      >
                        Collect Reward
                      </button>
                    )}
                  </>
                ) : (
                  <div className="text-xs md:text-sm text-gray-400 py-2 italic flex items-center gap-2">
                    <svg className="animate-spin h-3 w-3 md:h-4 md:w-4 text-indigo-400" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                    </svg>
                    Analyzing city data...
                  </div>
                )
              ) : (
                <div className="text-xs md:text-sm text-indigo-200/70 py-1">
                   <p className="mb-1">Free play active.</p>
                </div>
              )}

              {aiEnabled && !autonomousMode && (
                <button
                  onClick={onManualStep}
                  disabled={isManualStepping}
                  className="mt-2.5 w-full bg-cyan-700/80 hover:bg-cyan-600 disabled:opacity-50 text-white font-bold py-1.5 px-3 rounded-lg border border-cyan-400/40 text-[11px] uppercase tracking-wider transition-all"
                >
                  {isManualStepping ? 'Calling AI Mayor...' : 'Manual AI Build Step'}
                </button>
              )}
            </div>
          </div>

          {/* Autonomous AI Mayor Live Thought Stream */}
          {(autonomousMode || lastAiThought) && aiEnabled && (
            <div className="bg-emerald-950/90 text-emerald-200 p-2.5 rounded-xl border border-emerald-600/60 shadow-xl backdrop-blur-md text-[10px] md:text-xs font-mono">
              <div className="flex items-center justify-between mb-1 font-bold uppercase tracking-wider text-emerald-400">
                <span className="flex items-center gap-1.5">
                  <span className={`w-2 h-2 rounded-full ${aiError ? 'bg-amber-400 animate-pulse' : autonomousMode ? 'bg-emerald-400 animate-ping' : 'bg-cyan-400'}`}></span>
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
          )}

          {/* GENOME LOOP — the game mutating its own rules */}
          <div className="bg-fuchsia-950/90 text-fuchsia-100 p-2.5 rounded-xl border border-fuchsia-600/60 shadow-xl backdrop-blur-md text-[10px] md:text-xs">
            <div className="flex items-center justify-between mb-1.5 font-bold uppercase tracking-wider text-fuchsia-300">
              <span className="flex items-center gap-1.5">
                <span className={`w-2 h-2 rounded-full ${isMutating ? 'bg-fuchsia-400 animate-ping' : genomeAuto ? 'bg-fuchsia-400 animate-pulse' : 'bg-gray-500'}`}></span>
                Genome Loop
              </span>
              <span className="flex items-center gap-1.5">
                {genome?.config.llmConfigured ? (
                  <span className="text-[9px] text-cyan-300 font-mono">LLM BRAIN</span>
                ) : (
                  <span className="text-[9px] text-fuchsia-300/80 font-mono">INSTINCT</span>
                )}
                <span className="text-[9px] font-mono bg-fuchsia-900/60 px-1.5 py-0.5 rounded border border-fuchsia-700/50">REV {genome?.state.revision ?? 0}</span>
              </span>
            </div>

            <div className="font-mono text-[9px] text-fuchsia-200/70 mb-1.5 flex gap-2">
              <span>TICK {genome?.state.tickRateMs ?? 2000}ms</span>
              {genome?.history?.[0] && (
                <span className="truncate">
                  LAST: {genome.history[0].providerUsed.toUpperCase()} · {genome.history[0].modelUsed.slice(0, 42)}
                </span>
              )}
            </div>

            {/* Mutation history */}
            <div className="max-h-48 overflow-y-auto space-y-1 pr-1">
              {(genome?.history ?? []).length === 0 && (
                <div className="text-fuchsia-300/50 italic">No mutations yet. The genome is pristine.</div>
              )}
              {(genome?.history ?? []).slice(0, 8).map((rec) => (
                <div
                  key={rec.id}
                  className={`border-l-2 pl-1.5 py-0.5 leading-tight ${
                    rec.status === 'applied'
                      ? 'border-fuchsia-500 text-fuchsia-100'
                      : rec.status === 'rejected'
                        ? 'border-amber-500 text-amber-200/80'
                        : 'border-gray-600 text-gray-400'
                  }`}
                >
                  <span className="font-mono font-bold">
                    {rec.target === 'TICK_RATE_MS' ? 'TICK_RATE_MS' : `${rec.target}.${rec.field}`}
                  </span>
                  <span className="font-mono"> {rec.from} → {rec.to}</span>
                  {rec.status !== 'applied' && <span className="text-[8px] uppercase ml-1">[{rec.status}]</span>}
                  <div className="text-[9px] opacity-70 italic truncate">
                    {rec.status === 'applied' ? rec.reason : rec.rejectReason || rec.reason}
                  </div>
                </div>
              ))}
            </div>

            {/* Controls */}
            <div className="mt-2 flex items-center gap-1.5">
              <button
                onClick={() => onToggleGenomeAuto(!genomeAuto)}
                className={`text-[9px] uppercase tracking-wider font-bold px-2 py-1 rounded border transition-all ${
                  genomeAuto
                    ? 'bg-fuchsia-600/50 border-fuchsia-400 text-white'
                    : 'bg-fuchsia-950/60 border-fuchsia-800 text-fuchsia-400'
                }`}
                title="Toggle the autonomous genome loop"
              >
                {genomeAuto ? 'AUTO' : 'HOLD'}
              </button>
              <button
                onClick={onMutateNow}
                disabled={isMutating}
                className="flex-1 text-[9px] uppercase tracking-wider font-bold px-2 py-1 rounded border border-fuchsia-400/60 bg-fuchsia-700/40 hover:bg-fuchsia-600/60 disabled:opacity-50 text-white transition-all"
                title="Ask the genome sequencer to propose one rule mutation now"
              >
                {isMutating ? 'Sequencing...' : 'Evolve Now'}
              </button>
              <button
                onClick={onResetGenome}
                className="text-[9px] uppercase tracking-wider font-bold px-2 py-1 rounded border border-gray-600 text-gray-400 hover:text-white hover:border-gray-400 transition-all"
                title="Reset genome to seed defaults"
              >
                Reset
              </button>
            </div>
          </div>

          {/* API Quota / Error Banner */}
          {aiEnabled && aiError && (
            <div className="bg-amber-950/95 text-amber-100 p-2.5 rounded-xl border border-amber-500/70 shadow-xl backdrop-blur-md text-[10px] md:text-xs">
              <div className="font-bold uppercase tracking-wider text-amber-300 mb-0.5 flex justify-between items-center">
                <span>{aiError.isRateLimit ? 'API Quota Cooldown' : 'LLM Provider Notice'}</span>
                {cooldownLeft > 0 && <span className="font-mono">{cooldownLeft}s</span>}
              </div>
              <p className="leading-snug text-amber-100/90">{aiError.message}</p>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Bar: Tools & News */}
      <div className="flex flex-col-reverse md:flex-row md:justify-between md:items-end pointer-events-auto mt-auto gap-2 w-full max-w-full">
        
        {/* Toolbar - Reversed on Mobile so it appears below News (in DOM order is News -> Toolbar with col-reverse, but visually we want Toolbar bottom, News Top on mobile. 
            Actually, visually we want:
            Mobile: 
            [News Feed]
            [Toolbar]
            
            Desktop:
            [Toolbar] ... [News Feed]
            
            If container is flex-col-reverse:
            1. Child (Toolbar) -> Bottom
            2. Child (News) -> Top
            
            If container is md:flex-row:
            1. Child (Toolbar) -> Left
            2. Child (News) -> Right
            
            This works perfectly.
        */}
        
        <div className="flex gap-1 md:gap-2 bg-gray-900/80 p-1 md:p-2 rounded-2xl border border-gray-600/50 backdrop-blur-xl shadow-2xl w-full md:w-auto overflow-x-auto no-scrollbar justify-start md:justify-start">
          <div className="flex gap-1 md:gap-2 min-w-max px-1">
            {tools.map((type) => (
              <ToolButton
                key={type}
                type={type}
                config={buildings[type]}
                isSelected={selectedTool === type}
                onClick={() => onSelectTool(type)}
                money={stats.money}
              />
            ))}
          </div>
          <div className="text-[8px] text-gray-500 uppercase writing-mode-vertical flex items-center justify-center font-bold tracking-widest border-l border-gray-700 pl-1 ml-1 select-none">Build</div>
        </div>

        {/* News Feed */}
        <div className="w-full md:w-80 h-32 md:h-48 bg-black/80 text-white rounded-xl border border-gray-700/80 backdrop-blur-xl shadow-2xl flex flex-col overflow-hidden relative">
          <div className="bg-gray-800/90 px-3 py-1.5 text-[10px] font-bold uppercase tracking-widest text-gray-300 border-b border-gray-600 flex justify-between items-center">
            <span>City Feed</span>
            <span className={`w-1.5 h-1.5 rounded-full ${aiEnabled ? 'bg-red-500 animate-pulse' : 'bg-gray-500'}`}></span>
          </div>
          
          {/* Scanline effect */}
          <div className="absolute inset-0 pointer-events-none bg-[linear-gradient(to_bottom,rgba(255,255,255,0)_50%,rgba(0,0,0,0.1)_50%)] bg-[length:100%_4px] opacity-30 z-20"></div>
          
          <div ref={newsRef} className="flex-1 overflow-y-auto p-2 md:p-3 space-y-2 text-[10px] md:text-xs font-mono scroll-smooth mask-image-b z-10">
            {newsFeed.length === 0 && <div className="text-gray-500 italic text-center mt-10">No active news stream.</div>}
            {newsFeed.map((news) => (
              <div key={news.id} className={`
                border-l-2 pl-2 py-1 transition-all animate-fade-in leading-tight relative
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

      </div>
      
      {/* Credits */}
      <div className="absolute bottom-1 right-2 md:right-4 text-[8px] md:text-[9px] text-white/30 font-mono text-right pointer-events-auto hover:text-white/60 transition-colors">
        <a href="https://x.com/ammaar" target="_blank" rel="noreferrer">Created by @ammaar</a>
      </div>
    </div>
  );
};

export default UIOverlay;