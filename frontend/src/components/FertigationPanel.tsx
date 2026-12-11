'use client';

import React from 'react';
import {
  AlertTriangle,
  Beaker,
  CheckCircle2,
  FlaskConical,
  RefreshCw,
} from 'lucide-react';
import type { FertigationRecipe, FertigationTank, TankId } from '@/types/farm';
import { RECIPE_PRESETS } from '@/utils/penmanMonteith';

interface FertigationPanelProps {
  tanks: FertigationTank[];
  activeRecipe: FertigationRecipe;
  targetEcMsCm: number;
  targetPh: number;
  acidPhSafeOk: boolean;
  tankLevelsOk: boolean;
  isBusy: boolean;
  onSelectRecipe: (recipe: FertigationRecipe) => void;
  onRefillTank: (tankId: TankId) => void;
}

const RECIPES: FertigationRecipe[] = ['Balanced', 'Vegetative', 'Flowering', 'Fruiting'];

function tankAccent(id: TankId): string {
  switch (id) {
    case 'TANK-EC-1':
      return 'bg-emerald-500';
    case 'TANK-EC-2':
      return 'bg-sky-500';
    case 'TANK-PH-1':
      return 'bg-amber-500';
  }
}

export function FertigationPanel({
  tanks,
  activeRecipe,
  targetEcMsCm,
  targetPh,
  acidPhSafeOk,
  tankLevelsOk,
  isBusy,
  onSelectRecipe,
  onRefillTank,
}: FertigationPanelProps) {
  const activePreset = RECIPE_PRESETS[activeRecipe];

  return (
    <section
      aria-label="Fertigation Control & Stock Tanks"
      className="flex flex-col gap-4 rounded-xl border border-slate-800 bg-slate-950 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
        <div className="flex items-center gap-2">
          <FlaskConical className="h-5 w-5 text-emerald-400" />
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              Fertigation Dosing &amp; Stock Tanks
            </h2>
            <p className="text-[11px] text-slate-400">
              EC/pH closed-loop injection manifold &amp; chemical tank telemetry
            </p>
          </div>
        </div>

        <div className="flex items-center gap-2 text-xs tabular-nums">
          <span className="rounded-md border border-emerald-500/40 bg-emerald-950/50 px-2 py-0.5 font-semibold text-emerald-300">
            Target EC {targetEcMsCm.toFixed(2)} mS/cm
          </span>
          <span className="rounded-md border border-sky-500/40 bg-sky-950/50 px-2 py-0.5 font-semibold text-sky-300">
            Target pH {targetPh.toFixed(1)}
          </span>
        </div>
      </div>

      {/* Recipe Selector */}
      <div>
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
            Nutrient Recipe Profile
          </span>
          <span className="text-[11px] font-medium text-slate-300">
            NPK {activePreset.npkRatio}
          </span>
        </div>
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
          {RECIPES.map((recipe) => {
            const selected = recipe === activeRecipe;
            const preset = RECIPE_PRESETS[recipe];
            return (
              <button
                key={recipe}
                type="button"
                aria-pressed={selected}
                onClick={() => onSelectRecipe(recipe)}
                disabled={isBusy}
                className={`flex flex-col items-start rounded-lg border px-3 py-2 text-left transition ${
                  selected
                    ? 'border-emerald-400 bg-emerald-950/60 text-emerald-100'
                    : 'border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700'
                }`}
              >
                <span className="text-xs font-semibold">{recipe}</span>
                <span className="mt-0.5 text-[10px] tabular-nums text-slate-400">
                  EC {preset.targetEcMsCm.toFixed(2)} | pH {preset.targetPh.toFixed(1)}
                </span>
              </button>
            );
          })}
        </div>
        <p className="mt-2 text-xs text-slate-400">{activePreset.description}</p>
      </div>

      {/* Stock Tanks */}
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
        {tanks.map((tank) => (
          <div
            key={tank.id}
            data-testid={`tank-card-${tank.id}`}
            className={`flex flex-col justify-between rounded-lg border p-3 ${
              tank.lowLevelAlarm
                ? 'border-rose-500/60 bg-rose-950/30'
                : 'border-slate-800 bg-slate-900/60'
            }`}
          >
            <div className="flex items-start justify-between gap-2">
              <div>
                <div className="flex items-center gap-1.5 text-xs font-bold text-slate-100">
                  <Beaker className="h-3.5 w-3.5 text-slate-400" />
                  {tank.id}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-400">{tank.label}</div>
              </div>
              <button
                type="button"
                onClick={() => onRefillTank(tank.id)}
                disabled={isBusy}
                title={`Refill ${tank.id}`}
                className="inline-flex items-center gap-1 rounded border border-slate-700 bg-slate-800/80 px-2 py-0.5 text-[10px] font-medium text-slate-200 transition hover:bg-slate-700"
              >
                <RefreshCw className="h-3 w-3" />
                Refill
              </button>
            </div>

            <div className="mt-3">
              <div className="mb-1 flex items-center justify-between text-xs tabular-nums">
                <span className="font-semibold text-slate-200">
                  {tank.levelPct.toFixed(1)}%
                </span>
                <span className="text-slate-400">
                  {tank.volumeLiters.toFixed(0)} / {tank.capacityLiters} L
                </span>
              </div>
              <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
                <div
                  className={`h-full transition-all duration-300 ${
                    tank.lowLevelAlarm ? 'bg-rose-500' : tankAccent(tank.id)
                  }`}
                  style={{ width: `${Math.min(100, Math.max(0, tank.levelPct))}%` }}
                />
              </div>
            </div>

            <div className="mt-2.5 flex items-center justify-between text-[11px] tabular-nums text-slate-400">
              <span>Dosing: {tank.dosingRateMlMin} mL/min</span>
              {tank.lowLevelAlarm ? (
                <span className="font-semibold text-rose-400">LOW LEVEL</span>
              ) : (
                <span className="text-emerald-400">NOMINAL</span>
              )}
            </div>
          </div>
        ))}
      </div>

      {/* Interlock Footer */}
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-slate-800/80 bg-slate-900/50 px-3 py-2 text-xs">
        <span
          className={`inline-flex items-center gap-1.5 font-medium ${
            tankLevelsOk ? 'text-emerald-300' : 'text-rose-300'
          }`}
        >
          {tankLevelsOk ? (
            <CheckCircle2 className="h-3.5 w-3.5" />
          ) : (
            <AlertTriangle className="h-3.5 w-3.5" />
          )}
          Tank Levels Interlock: {tankLevelsOk ? 'OK' : 'LOW ALARM'}
        </span>
        <span className="text-slate-600">|</span>
        <span
          className={`inline-flex items-center gap-1.5 font-medium ${
            acidPhSafeOk ? 'text-emerald-300' : 'text-rose-300'
          }`}
        >
          {acidPhSafeOk ? (
            <CheckCircle2 className="h-3.5 w-3.5" />
          ) : (
            <AlertTriangle className="h-3.5 w-3.5" />
          )}
          Acid pH Safety (&gt;= 5.0): {acidPhSafeOk ? 'SAFE' : 'LOCKED'}
        </span>
      </div>
    </section>
  );
}
