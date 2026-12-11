'use client';

import React, { useState } from 'react';
import dynamic from 'next/dynamic';
import {
  Activity,
  Box,
  Cpu,
  Droplets,
  Gauge,
  Pause,
  Play,
  Radio,
  SkipForward,
  SlidersHorizontal,
  Zap,
} from 'lucide-react';
import type { FarmMode, ZoneId } from '@/types/farm';
import type { IFarmTwinClient } from '@/services/farmApi';
import { useFarmTwin } from '@/hooks/useFarmTwin';
import { HydraulicCadView } from './HydraulicCadView';
import { SafetyFsmPanel } from './SafetyFsmPanel';
import { ZoneControlGrid } from './ZoneControlGrid';
import { ET0CalculatorPanel } from './ET0CalculatorPanel';
import { FertigationPanel } from './FertigationPanel';

const Farm3DCanvas = dynamic(() => import('./Farm3DCanvas'), {
  ssr: false,
  loading: () => (
    <div className="flex h-[460px] w-full items-center justify-center rounded-xl border border-slate-800 bg-slate-950 text-xs text-slate-400">
      Initializing 3D Digital Twin Renderer...
    </div>
  ),
});

interface AgroTwinDashboardProps {
  client?: IFarmTwinClient;
}

const MODES: { id: FarmMode; label: string }[] = [
  { id: 'MANUAL', label: 'MANUAL' },
  { id: 'AUTO_SMART', label: 'AUTO_SMART' },
  { id: 'TIMER', label: 'TIMER' },
];

export function AgroTwinDashboard({ client }: AgroTwinDashboardProps) {
  const {
    snapshot,
    isBusy,
    lastError,
    irrigateZone,
    stopIrrigation,
    triggerEStop,
    resetSafety,
    changeMode,
    changeRecipe,
    toggleSimulation,
    stepOnce,
    refillTank,
    updateWeather,
  } = useFarmTwin(client);

  const [activeView, setActiveView] = useState<'3D' | '2D_CAD'>('3D');
  const [selectedZoneId, setSelectedZoneId] = useState<ZoneId | null>('ZONE-A');

  const safetyLocked =
    snapshot.safety.estopActive ||
    snapshot.hydraulicState === 'SAFE_STOP' ||
    snapshot.hydraulicState === 'FAULT_LOCKOUT';

  const canStop =
    snapshot.hydraulicState !== 'IDLE' &&
    snapshot.hydraulicState !== 'SAFE_STOP' &&
    snapshot.hydraulicState !== 'FAULT_LOCKOUT';

  const focusedZone =
    snapshot.zones.find((z) => z.id === (snapshot.activeZoneId ?? selectedZoneId)) ??
    snapshot.zones[0];

  return (
    <div className="min-h-screen bg-[#060a12] text-slate-100">
      {/* Top Engineering Header */}
      <header className="sticky top-0 z-20 border-b border-slate-800/90 bg-slate-950/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-[1480px] flex-wrap items-center justify-between gap-3 px-4 py-3 sm:px-6">
          <div className="flex items-center gap-3">
            <div className="flex h-9 w-9 items-center justify-center rounded-lg border border-sky-500/40 bg-sky-950/60 text-sky-400">
              <Droplets className="h-5 w-5" />
            </div>
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-base font-bold tracking-tight text-slate-50 sm:text-lg">
                  AgroTwin 3D Command Center
                </h1>
                <span
                  data-testid="connection-badge"
                  className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-semibold tracking-wide ${
                    snapshot.connectedMode === 'LIVE_API'
                      ? 'border-emerald-500/50 bg-emerald-950/60 text-emerald-300'
                      : 'border-sky-500/40 bg-sky-950/50 text-sky-300'
                  }`}
                >
                  <Radio className="h-3 w-3" />
                  {snapshot.connectedMode === 'LIVE_API' ? 'LIVE FASTAPI' : 'OFFLINE TWIN SIM'}
                </span>
              </div>
              <p className="text-xs text-slate-400">
                Precision Irrigation, Hydraulic Safety FSM &amp; FAO-56 Fertigation Digital Twin
              </p>
            </div>
          </div>

          {/* Controls Toolbar: View Switch, Mode Switch, Simulation Play/Pause/Step */}
          <div className="flex flex-wrap items-center gap-2.5">
            {/* 3D / 2D CAD Tab Switch */}
            <div
              role="tablist"
              aria-label="Viewport Mode"
              className="inline-flex rounded-lg border border-slate-800 bg-slate-900 p-0.5"
            >
              <button
                type="button"
                role="tab"
                aria-selected={activeView === '3D'}
                onClick={() => setActiveView('3D')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                  activeView === '3D'
                    ? 'bg-sky-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Box className="h-3.5 w-3.5" />
                3D Digital Twin
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={activeView === '2D_CAD'}
                onClick={() => setActiveView('2D_CAD')}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                  activeView === '2D_CAD'
                    ? 'bg-sky-600 text-white shadow-sm'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                <Cpu className="h-3.5 w-3.5" />
                2D Hydraulic CAD
              </button>
            </div>

            {/* Farm Operating Mode Switch */}
            <div
              role="group"
              aria-label="Operating Mode"
              className="inline-flex items-center rounded-lg border border-slate-800 bg-slate-900 p-0.5"
            >
              <SlidersHorizontal className="mx-2 h-3.5 w-3.5 text-slate-400" />
              {MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  aria-pressed={snapshot.mode === m.id}
                  onClick={() => changeMode(m.id)}
                  disabled={isBusy}
                  className={`rounded-md px-2.5 py-1.5 text-[11px] font-semibold transition ${
                    snapshot.mode === m.id
                      ? 'bg-emerald-600 text-white'
                      : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {/* Live Simulation Controls */}
            <div className="inline-flex items-center gap-1 rounded-lg border border-slate-800 bg-slate-900 p-0.5">
              <button
                type="button"
                onClick={toggleSimulation}
                className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-xs font-semibold transition ${
                  snapshot.simulationRunning
                    ? 'bg-slate-800 text-emerald-300'
                    : 'bg-amber-600/80 text-white'
                }`}
              >
                {snapshot.simulationRunning ? (
                  <>
                    <Pause className="h-3.5 w-3.5" />
                    Pause
                  </>
                ) : (
                  <>
                    <Play className="h-3.5 w-3.5" />
                    Run
                  </>
                )}
              </button>
              <button
                type="button"
                onClick={stepOnce}
                disabled={isBusy}
                className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-semibold text-slate-300 transition hover:bg-slate-800"
              >
                <SkipForward className="h-3.5 w-3.5" />
                Step
              </button>
            </div>
          </div>
        </div>
      </header>

      <main className="mx-auto flex max-w-[1480px] flex-col gap-5 px-4 py-5 sm:px-6">
        {lastError && (
          <div
            role="status"
            className="rounded-lg border border-amber-500/40 bg-amber-950/40 px-4 py-2 text-xs text-amber-200"
          >
            Telemetry notice: {lastError}
          </div>
        )}

        {/* Live Hydraulic Telemetry Summary Strip */}
        <section
          aria-label="Live Pump & Telemetry Summary"
          className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6"
        >
          <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <Activity className="h-3.5 w-3.5 text-sky-400" />
              VFD Frequency
            </div>
            <div className="mt-1 text-lg font-bold tabular-nums text-slate-100">
              {snapshot.pump.frequencyHz.toFixed(1)} Hz
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <Gauge className="h-3.5 w-3.5 text-emerald-400" />
              Line Pressure
            </div>
            <div className="mt-1 text-lg font-bold tabular-nums text-slate-100">
              {snapshot.pump.pressureBar.toFixed(2)} bar
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <Droplets className="h-3.5 w-3.5 text-sky-400" />
              Total Flow Rate
            </div>
            <div className="mt-1 text-lg font-bold tabular-nums text-slate-100">
              {snapshot.pump.flowLpm.toFixed(1)} L/min
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
            <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
              <Zap className="h-3.5 w-3.5 text-amber-400" />
              Pump Power
            </div>
            <div className="mt-1 text-lg font-bold tabular-nums text-slate-100">
              {snapshot.pump.powerKw.toFixed(2)} kW
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
            <div className="text-[11px] text-slate-400">Active Zone</div>
            <div className="mt-1 text-lg font-bold text-sky-300">
              {snapshot.activeZoneId ?? 'NONE'}
            </div>
          </div>
          <div className="rounded-xl border border-slate-800 bg-slate-950 p-3">
            <div className="text-[11px] text-slate-400">Twin Sim Tick</div>
            <div className="mt-1 text-lg font-bold tabular-nums text-slate-200">
              #{snapshot.tickCount}
            </div>
          </div>
        </section>

        {/* Primary Split: 3D/2D Viewport + 14-State Safety FSM */}
        <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
          <div className="lg:col-span-8">
            {activeView === '3D' ? (
              <Farm3DCanvas
                snapshot={snapshot}
                selectedZoneId={selectedZoneId}
                onSelectZone={setSelectedZoneId}
              />
            ) : (
              <HydraulicCadView
                snapshot={snapshot}
                selectedZoneId={selectedZoneId}
                onSelectZone={setSelectedZoneId}
              />
            )}
          </div>

          <div className="lg:col-span-4">
            <SafetyFsmPanel
              hydraulicState={snapshot.hydraulicState}
              safety={snapshot.safety}
              canStop={canStop}
              isBusy={isBusy}
              onTriggerEStop={triggerEStop}
              onResetSafety={resetSafety}
              onStopIrrigation={stopIrrigation}
            />
          </div>
        </div>

        {/* 4 Zone Control Cards */}
        <ZoneControlGrid
          zones={snapshot.zones}
          selectedZoneId={selectedZoneId}
          safetyLocked={safetyLocked}
          isBusy={isBusy}
          onSelectZone={setSelectedZoneId}
          onIrrigateZone={irrigateZone}
          onStopIrrigation={stopIrrigation}
        />

        {/* Bottom Analytics & Dosing: ET0 Calculator + Fertigation Tanks */}
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          <ET0CalculatorPanel
            weather={snapshot.weather}
            et0={snapshot.et0}
            activeKc={focusedZone.kc}
            onUpdateWeather={updateWeather}
          />
          <FertigationPanel
            tanks={snapshot.tanks}
            activeRecipe={snapshot.activeRecipe}
            targetEcMsCm={snapshot.targetEcMsCm}
            targetPh={snapshot.targetPh}
            acidPhSafeOk={snapshot.safety.acidPhSafeOk}
            tankLevelsOk={snapshot.safety.tankLevelsOk}
            isBusy={isBusy}
            onSelectRecipe={changeRecipe}
            onRefillTank={refillTank}
          />
        </div>
      </main>
    </div>
  );
}
