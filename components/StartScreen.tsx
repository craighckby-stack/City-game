/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
*/
import React, { useState } from 'react';
import { LlmProviderMode } from '../types';

interface StartScreenProps {
  onStart: (aiEnabled: boolean, autonomousMode: boolean, provider: LlmProviderMode) => void;
}

const StartScreen: React.FC<StartScreenProps> = ({ onStart }) => {
  const [aiEnabled, setAiEnabled] = useState(true);
  const [autonomousMode, setAutonomousMode] = useState(true);
  const [provider, setProvider] = useState<LlmProviderMode>('auto');

  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center z-50 text-white font-sans p-4 sm:p-6 bg-black/35 transition-all duration-1000">
      <div className="max-w-md w-full max-h-[92vh] overflow-y-auto bg-slate-900/95 p-6 sm:p-8 rounded-2xl border border-slate-700 shadow-2xl relative animate-fade-in">
        {/* Decorative background glow */}
        <div className="absolute -top-24 -right-24 w-48 h-48 bg-cyan-500/20 rounded-full blur-3xl pointer-events-none"></div>
        <div className="absolute -bottom-24 -left-24 w-48 h-48 bg-indigo-500/20 rounded-full blur-3xl pointer-events-none"></div>
        
        <div className="relative z-10">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-0.5 mb-2 rounded-full bg-amber-500/15 border border-amber-400/40 text-[10px] font-mono font-bold uppercase tracking-widest text-amber-300">
              <span>AetherForge Ω</span>
              <span>·</span>
              <span>Agent #0 Origin</span>
            </div>
            <h1 className="text-4xl sm:text-5xl font-black mb-2 bg-gradient-to-br from-white via-cyan-200 to-blue-400 bg-clip-text text-transparent tracking-tight">
            SkyMetropolis
            </h1>
            <p className="text-slate-400 mb-6 text-xs font-medium uppercase tracking-widest leading-relaxed">
            4 Founders · Create Babes · Spawn New Worlds · Stone Age to Now
            </p>

            <div className="space-y-3 mb-6">
              <div className="bg-slate-800/50 p-4 rounded-xl border border-slate-700/50 hover:border-slate-600 transition-colors shadow-inner">
                <label className="flex items-center justify-between cursor-pointer group">
                    <div className="flex flex-col gap-0.5">
                    <span className="font-bold text-sm text-slate-200 group-hover:text-white transition-colors flex items-center gap-2">
                        Humane Era &amp; Aether Advisor
                        {aiEnabled && <span className="flex h-2 w-2 rounded-full bg-cyan-400"></span>}
                    </span>
                    <span className="text-[11px] text-slate-400">
                        4 Founders rebuild humanity through babes &amp; orbiting child worlds
                    </span>
                    </div>
                    
                    <div className="relative flex-shrink-0 ml-4">
                    <input 
                        type="checkbox" 
                        className="sr-only peer"
                        checked={aiEnabled}
                        onChange={(e) => setAiEnabled(e.target.checked)}
                    />
                    <div className="w-11 h-6 bg-slate-700 rounded-full peer peer-focus:ring-2 peer-focus:ring-cyan-500/40 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-slate-300 after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-cyan-600 peer-checked:after:bg-white"></div>
                    </div>
                </label>
              </div>

              <div className="bg-slate-800/50 p-4 rounded-xl border border-slate-700/50 hover:border-slate-600 transition-colors shadow-inner">
                <label className="flex items-center justify-between cursor-pointer group">
                    <div className="flex flex-col gap-0.5">
                    <span className="font-bold text-sm text-slate-200 group-hover:text-white transition-colors flex items-center gap-2">
                        Autonomous World Steward
                        {autonomousMode && <span className="flex h-2 w-2 rounded-full bg-emerald-400"></span>}
                    </span>
                    <span className="text-[11px] text-slate-400">
                        AI autonomously builds &amp; connects communities across the globe
                    </span>
                    </div>
                    
                    <div className="relative flex-shrink-0 ml-4">
                    <input 
                        type="checkbox" 
                        className="sr-only peer"
                        checked={autonomousMode}
                        onChange={(e) => setAutonomousMode(e.target.checked)}
                    />
                    <div className="w-11 h-6 bg-slate-700 rounded-full peer peer-focus:ring-2 peer-focus:ring-emerald-500/40 peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-slate-300 after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-emerald-600 peer-checked:after:bg-white"></div>
                    </div>
                </label>
              </div>

              {aiEnabled && (
                <div className="bg-slate-800/50 p-3.5 rounded-xl border border-slate-700/50 shadow-inner">
                  <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400 mb-2">
                    V1 LLM Provider Chain
                  </div>
                  <div className="grid grid-cols-3 gap-1.5">
                    {(
                      [
                        { id: 'auto', label: 'Auto Chain' },
                        { id: 'nvidia', label: 'NVIDIA NIM' },
                        { id: 'gemini', label: 'Gemini' },
                      ] as const
                    ).map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setProvider(opt.id)}
                        className={`py-1.5 px-2 rounded-lg text-xs font-bold border transition-all ${
                          provider === opt.id
                            ? 'bg-cyan-600/30 border-cyan-400 text-white'
                            : 'bg-slate-900/60 border-slate-700 text-slate-400 hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <button 
            onClick={() => onStart(aiEnabled, autonomousMode, provider)}
            className="w-full py-3.5 bg-gradient-to-r from-cyan-600 via-blue-600 to-emerald-600 hover:from-cyan-500 hover:to-emerald-500 text-white font-bold rounded-xl shadow-lg shadow-cyan-900/20 transform transition-all hover:scale-[1.02] active:scale-[0.98] text-base tracking-wide"
            >
            Launch Living World
            </button>

            <div className="mt-8 text-center">
                <a 
                    href="https://github.com/craighckby-stack/City-game" 
                    target="_blank" 
                    rel="noreferrer" 
                    className="inline-flex items-center gap-2 text-xs text-slate-400 hover:text-cyan-400 transition-colors font-mono group"
                >
                    <span>Mutated by</span>
                    <span className="font-bold text-cyan-300 group-hover:underline decoration-cyan-500/50 underline-offset-2">craighckby-stack lolz</span>
                </a>
            </div>
        </div>
      </div>
    </div>
  );
};

export default StartScreen;