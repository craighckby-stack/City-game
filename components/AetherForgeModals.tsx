/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */
import React, { useState } from 'react';
import { AetherForgeState, CitizenAgent, PrayerEmail, SpawnedWorld } from '../types';

interface PrayerInboxModalProps {
  isOpen: boolean;
  onClose: () => void;
  prayers: PrayerEmail[];
  onResolvePrayer: (id: string, response: string) => void;
  onIgnorePrayer: (id: string) => void;
}

export const PrayerInboxModal: React.FC<PrayerInboxModalProps> = ({
  isOpen,
  onClose,
  prayers,
  onResolvePrayer,
  onIgnorePrayer,
}) => {
  const [replyText, setReplyText] = useState<Record<string, string>>({});

  if (!isOpen) return null;

  const pendingCount = prayers.filter((p) => p.status === 'pending').length;

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/90 flex items-center justify-center p-3 md:p-6 pointer-events-auto">
      <div className="w-full max-w-2xl max-h-[85vh] bg-slate-900 border border-amber-500/40 rounded-2xl shadow-2xl flex flex-col overflow-hidden text-white font-sans">
        <div className="px-4 py-3 bg-slate-800/90 border-b border-slate-700 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="text-sm md:text-base font-black text-amber-300 tracking-tight">
              AetherForge Ω · Prayer &amp; Signal Inbox
            </span>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-amber-950/80 border border-amber-600/50 text-amber-200">
              {pendingCount} Pending
            </span>
          </div>
          <button
            onClick={onClose}
            className="px-3 py-1 rounded-lg bg-slate-700 hover:bg-slate-600 text-xs font-bold uppercase tracking-wider"
          >
            Close
          </button>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-3 font-mono text-xs">
          {prayers.length === 0 && (
            <p className="text-slate-400 italic text-center py-8">
              No transmissions yet from Agent #0&apos;s Founders or Babes.
            </p>
          )}

          {[...prayers].reverse().map((prayer) => (
            <div
              key={prayer.id}
              className={`rounded-xl border p-3 space-y-2 ${
                prayer.status === 'pending'
                  ? 'bg-slate-950/90 border-amber-500/50'
                  : prayer.status === 'answered'
                    ? 'bg-emerald-950/30 border-emerald-700/50 opacity-85'
                    : 'bg-slate-950/40 border-slate-800 opacity-65'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 flex-wrap">
                  <span className="font-bold text-amber-300">{prayer.agentName}</span>
                  <span className="text-[9px] px-1.5 py-0.5 rounded bg-slate-800 border border-slate-700 text-cyan-300">
                    {prayer.archetype}
                  </span>
                  <span className="text-[10px] text-slate-400">Day {prayer.receivedDay}</span>
                </div>
                <span
                  className={`text-[9px] uppercase font-bold px-1.5 py-0.5 rounded ${
                    prayer.status === 'pending'
                      ? 'bg-amber-900/70 text-amber-200'
                      : prayer.status === 'answered'
                        ? 'bg-emerald-900/70 text-emerald-200'
                        : 'bg-slate-800 text-slate-400'
                  }`}
                >
                  {prayer.status}
                </span>
              </div>

              <div className="font-bold text-slate-100">{prayer.subject}</div>
              <p className="text-[11px] text-slate-300 leading-relaxed">{prayer.body}</p>

              {prayer.status === 'pending' ? (
                <div className="pt-1 flex flex-col sm:flex-row gap-2">
                  <input
                    type="text"
                    value={replyText[prayer.id] || ''}
                    onChange={(e) => setReplyText((prev) => ({ ...prev, [prayer.id]: e.target.value }))}
                    placeholder="Send blessing / guidance to this agent..."
                    className="flex-1 bg-slate-900 border border-slate-700 rounded-lg px-2.5 py-1 text-[11px] text-white placeholder-slate-500 focus:outline-none focus:border-amber-500"
                  />
                  <div className="flex gap-1.5 shrink-0">
                    <button
                      onClick={() =>
                        onResolvePrayer(
                          prayer.id,
                          (replyText[prayer.id] || '').trim() || 'Blessing granted: flourish and dream new worlds.'
                        )
                      }
                      className="px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-[10px] font-bold uppercase tracking-wider text-white"
                    >
                      Bless (+Awareness)
                    </button>
                    <button
                      onClick={() => onIgnorePrayer(prayer.id)}
                      className="px-2.5 py-1 rounded-lg bg-slate-700 hover:bg-slate-600 text-[10px] font-bold uppercase tracking-wider text-slate-200"
                    >
                      Silence
                    </button>
                  </div>
                </div>
              ) : prayer.response ? (
                <div className="text-[10px] text-emerald-300 border-t border-slate-800 pt-1.5">
                  Observer Response: &ldquo;{prayer.response}&rdquo;
                </div>
              ) : null}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
};

interface GenealogyViewModalProps {
  isOpen: boolean;
  onClose: () => void;
  aetherState: AetherForgeState;
  agents: CitizenAgent[];
  spawnedWorlds: SpawnedWorld[];
  focusedWorldId: number | null;
  onSelectWorld: (worldId: number | null) => void;
  onSpawnWorldNow: () => void;
  pioneerReadyCount: number;
  eraName: string;
}

export const GenealogyViewModal: React.FC<GenealogyViewModalProps> = ({
  isOpen,
  onClose,
  aetherState,
  agents,
  spawnedWorlds,
  focusedWorldId,
  onSelectWorld,
  onSpawnWorldNow,
  pioneerReadyCount,
  eraName,
}) => {
  if (!isOpen) return null;

  const founders = agents.filter((a) => a.stage === 'founder');
  const offspring = agents.filter((a) => a.stage !== 'founder');

  return (
    <div className="fixed inset-0 z-50 bg-slate-950/90 flex items-center justify-center p-3 md:p-6 pointer-events-auto">
      <div className="w-full max-w-4xl max-h-[88vh] bg-slate-900 border border-cyan-500/40 rounded-2xl shadow-2xl flex flex-col overflow-hidden text-white font-sans">
        <div className="px-4 py-3 bg-slate-800/90 border-b border-slate-700 flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 flex-wrap">
            <span className="text-sm md:text-base font-black text-cyan-300 tracking-tight">
              AetherForge Ω · Multiverse Genealogy Lattice
            </span>
            <span className="text-[10px] font-mono px-2 py-0.5 rounded bg-cyan-950 border border-cyan-600/50 text-cyan-200">
              {1 + spawnedWorlds.length} Worlds · Phase: {aetherState.cosmicPhase}
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              onClick={onSpawnWorldNow}
              disabled={pioneerReadyCount <= 0}
              className="px-3 py-1 rounded-lg bg-indigo-600 hover:bg-indigo-500 disabled:opacity-40 text-xs font-bold uppercase tracking-wider"
            >
              Birth Child World ({pioneerReadyCount})
            </button>
            <button
              onClick={onClose}
              className="px-3 py-1 rounded-lg bg-slate-700 hover:bg-slate-600 text-xs font-bold uppercase tracking-wider"
            >
              Close
            </button>
          </div>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4 font-mono text-xs">
          {/* Root Node: SkyMetropolis IS Agent #0 */}
          <div
            onClick={() => {
              onSelectWorld(null);
              onClose();
            }}
            className={`cursor-pointer rounded-2xl border-2 p-4 transition-colors ${
              !focusedWorldId
                ? 'bg-indigo-950/80 border-amber-400/80 shadow-[0_0_24px_rgba(251,191,36,0.2)]'
                : 'bg-slate-950/80 border-cyan-500/40 hover:border-cyan-400'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
              <div className="flex items-center gap-2">
                <span className="px-2 py-0.5 rounded bg-amber-500/20 border border-amber-400/60 text-amber-300 text-[10px] font-bold">
                  SIM ROOT · AGENT #0
                </span>
                <span className="text-sm font-black text-white">SkyMetropolis (Prime Earth)</span>
              </div>
              <span className="text-[10px] text-cyan-300">
                Era: {eraName} · Awareness {(aetherState.globalAwareness * 100).toFixed(0)}%
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10px] mb-3">
              <div className="bg-slate-900/90 p-2 rounded-lg border border-slate-800">
                <div className="text-slate-400">Founders</div>
                <div className="text-amber-300 font-bold text-sm">{founders.length}</div>
              </div>
              <div className="bg-slate-900/90 p-2 rounded-lg border border-slate-800">
                <div className="text-slate-400">Earth Babes &amp; Offspring</div>
                <div className="text-pink-300 font-bold text-sm">{offspring.length}</div>
              </div>
              <div className="bg-slate-900/90 p-2 rounded-lg border border-slate-800">
                <div className="text-slate-400">Complexity / Faith</div>
                <div className="text-cyan-300 font-bold text-sm">
                  {Math.round(aetherState.complexity)} / {Math.round(aetherState.faithPoints)}
                </div>
              </div>
              <div className="bg-slate-900/90 p-2 rounded-lg border border-slate-800">
                <div className="text-slate-400">Integrity</div>
                <div className="text-emerald-300 font-bold text-sm">{aetherState.integrity.toFixed(1)}%</div>
              </div>
            </div>

            {/* 4 Founders Row */}
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2">
              {founders.map((f) => (
                <div key={f.id} className="bg-slate-900/80 border border-amber-500/30 rounded-lg p-2">
                  <div className="flex items-center justify-between">
                    <span className="font-bold text-white">{f.name}</span>
                    <span className="w-2.5 h-2.5 rounded-full" style={{ backgroundColor: f.color }}></span>
                  </div>
                  <div className="text-[9px] text-amber-300">{f.archetype}</div>
                  <div className="text-[9px] text-slate-400 mt-0.5">
                    Awake {(f.awareness * 100).toFixed(0)}% · {f.babiesHad} babes
                  </div>
                </div>
              ))}
            </div>
          </div>

          {/* Earth Offspring */}
          <div>
            <h3 className="text-pink-300 font-bold uppercase tracking-wider mb-2">
              Earth Offspring &amp; Awakened Candidates ({offspring.length})
            </h3>
            {offspring.length === 0 ? (
              <p className="text-slate-500 italic">Waiting for the 4 Founders to welcome their first babes...</p>
            ) : (
              <div className="grid grid-cols-2 sm:grid-cols-3 md:grid-cols-4 gap-2">
                {offspring.slice(-12).map((ag) => (
                  <div key={ag.id} className="bg-slate-950/80 border border-slate-700 rounded-lg p-2">
                    <div className="flex items-center justify-between">
                      <span className="font-bold text-white">{ag.name}</span>
                      <span
                        className={`text-[9px] px-1.5 rounded ${
                          ag.stage === 'baby'
                            ? 'bg-pink-900/70 text-pink-200'
                            : ag.ageDays >= 4
                              ? 'bg-cyan-900/70 text-cyan-200'
                              : 'bg-slate-800 text-slate-300'
                        }`}
                      >
                        {ag.stage === 'baby' ? 'BABE' : ag.ageDays >= 4 ? 'ARCHITECT READY' : 'GROWN'}
                      </span>
                    </div>
                    <div className="text-[9px] text-cyan-300">{ag.archetype} · Gen {ag.generation}</div>
                    {ag.parentNames && (
                      <div className="text-[9px] text-slate-400 truncate">
                        Parents: {ag.parentNames.join(' & ')}
                      </div>
                    )}
                    <div className="text-[9px] text-slate-400">
                      Age {ag.ageDays}d · Aware {(ag.awareness * 100).toFixed(0)}%
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Spawned Child Worlds */}
          <div>
            <h3 className="text-emerald-300 font-bold uppercase tracking-wider mb-2">
              Spawned Child Worlds ({spawnedWorlds.length})
            </h3>
            {spawnedWorlds.length === 0 ? (
              <p className="text-slate-500 italic">
                No child worlds spawned yet. Once babes grow up (5+ days) and awaken, they birth their own orbiting 3D worlds!
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {spawnedWorlds.map((w) => (
                  <div
                    key={w.id}
                    onClick={() => {
                      onSelectWorld(w.id);
                      onClose();
                    }}
                    className={`cursor-pointer rounded-xl border p-3 space-y-1.5 transition-colors ${
                      focusedWorldId === w.id
                        ? 'bg-cyan-950/80 border-cyan-400'
                        : 'bg-slate-950/80 border-slate-700 hover:border-cyan-500/70'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-black text-sm text-cyan-200">{w.name}</span>
                      <span className="text-[9px] px-1.5 py-0.5 rounded bg-indigo-900/70 text-indigo-200">
                        {w.cosmicPhase} · {w.ideology}
                      </span>
                    </div>
                    <div className="text-[10px] text-amber-300">
                      Architect: {w.founderName} ({w.creatorArchetype})
                      {w.parentNames ? ` · Parents: ${w.parentNames.join(' & ')}` : ''}
                    </div>
                    <p className="text-[10px] text-slate-300 italic">&ldquo;{w.manifesto}&rdquo;</p>
                    <div className="flex items-center justify-between text-[10px] text-slate-400 pt-1 border-t border-slate-800">
                      <span>Pop: {w.population} ({w.babies} babes)</span>
                      <span>{w.settlements} settlements</span>
                      <span className="text-emerald-300 font-bold">Click to Orbit →</span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
