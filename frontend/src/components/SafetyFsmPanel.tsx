'use client';

import React from 'react';
import {
  AlertOctagon,
  CheckCircle2,
  OctagonX,
  RotateCcw,
  ShieldAlert,
  ShieldCheck,
  Square,
} from 'lucide-react';
import type { HydraulicState, SafetyInterlockStatus } from '@/types/farm';
import { ALL_HYDRAULIC_STATES } from '@/services/farmSimulator';

interface SafetyFsmPanelProps {
  hydraulicState: HydraulicState;
  safety: SafetyInterlockStatus;
  canStop: boolean;
  isBusy: boolean;
  onTriggerEStop: () => void;
  onResetSafety: () => void;
  onStopIrrigation: () => void;
}

function InterlockRow({
  label,
  detail,
  ok,
}: {
  label: string;
  detail: string;
  ok: boolean;
}) {
  return (
    <div className="flex items-center justify-between rounded-lg border border-slate-800/80 bg-slate-900/60 px-3 py-2">
      <div>
        <div className="text-xs font-medium text-slate-200">{label}</div>
        <div className="text-[11px] text-slate-400">{detail}</div>
      </div>
      <span
        className={`inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold ${
          ok
            ? 'border border-emerald-500/40 bg-emerald-950/60 text-emerald-300'
            : 'border border-rose-500/50 bg-rose-950/70 text-rose-300'
        }`}
      >
        {ok ? (
          <>
            <CheckCircle2 className="h-3 w-3" />
            PASS
          </>
        ) : (
          <>
            <AlertOctagon className="h-3 w-3" />
            TRIPPED
          </>
        )}
      </span>
    </div>
  );
}

export function SafetyFsmPanel({
  hydraulicState,
  safety,
  canStop,
  isBusy,
  onTriggerEStop,
  onResetSafety,
  onStopIrrigation,
}: SafetyFsmPanelProps) {
  const isFaulted =
    safety.estopActive ||
    hydraulicState === 'SAFE_STOP' ||
    hydraulicState === 'FAULT_LOCKOUT';

  return (
    <section
      aria-label="Hydraulic Safety FSM"
      className="flex flex-col gap-4 rounded-xl border border-slate-800 bg-slate-950 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
        <div className="flex items-center gap-2">
          {isFaulted ? (
            <ShieldAlert className="h-5 w-5 text-rose-400" />
          ) : (
            <ShieldCheck className="h-5 w-5 text-emerald-400" />
          )}
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              14-State Hydraulic Safety FSM
            </h2>
            <p className="text-[11px] text-slate-400">
              Deterministic interlock state machine &amp; hardware E-STOP protection
            </p>
          </div>
        </div>

        <span
          data-testid="fsm-active-state"
          className={`rounded-md border px-2.5 py-1 text-xs font-bold tracking-wide ${
            isFaulted
              ? 'border-rose-500/60 bg-rose-950/80 text-rose-300'
              : hydraulicState === 'IDLE'
                ? 'border-slate-700 bg-slate-900 text-slate-300'
                : 'border-sky-500/50 bg-sky-950/70 text-sky-300'
          }`}
        >
          {hydraulicState}
        </span>
      </div>

      {isFaulted && (
        <div
          role="alert"
          data-testid="safety-estop-banner"
          className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-rose-500/60 bg-rose-950/60 px-3.5 py-2.5 text-rose-100"
        >
          <div className="flex items-center gap-2.5">
            <OctagonX className="h-5 w-5 shrink-0 text-rose-400" />
            <div>
              <div className="text-xs font-bold tracking-wide uppercase">
                {hydraulicState === 'SAFE_STOP' ? 'SAFE_STOP / E-STOP ENGAGED' : 'FAULT_LOCKOUT ACTIVE'}
              </div>
              <div className="text-xs text-rose-200/90">
                {safety.activeFaultReason ?? 'Pump halted and all hydraulic valves closed.'}
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onResetSafety}
            disabled={isBusy}
            className="inline-flex items-center gap-1.5 rounded-md border border-rose-400/50 bg-rose-900/70 px-3 py-1.5 text-xs font-semibold text-white transition hover:bg-rose-800 disabled:opacity-50"
          >
            <RotateCcw className="h-3.5 w-3.5" />
            Reset Safety
          </button>
        </div>
      )}

      {/* 14-State Matrix */}
      <div>
        <div className="mb-2 text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
          FSM State Matrix (14 States)
        </div>
        <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3">
          {ALL_HYDRAULIC_STATES.map((stateName) => {
            const active = stateName === hydraulicState;
            const isDanger = stateName === 'SAFE_STOP' || stateName === 'FAULT_LOCKOUT';
            return (
              <div
                key={stateName}
                className={`truncate rounded border px-2 py-1 text-[10px] font-medium tracking-tight transition ${
                  active
                    ? isDanger
                      ? 'border-rose-400 bg-rose-950/90 font-bold text-rose-200'
                      : 'border-sky-400 bg-sky-950/90 font-bold text-sky-200'
                    : 'border-slate-800/80 bg-slate-900/50 text-slate-500'
                }`}
                title={stateName}
              >
                {stateName}
              </div>
            );
          })}
        </div>
      </div>

      {/* Interlock Checks */}
      <div className="flex flex-col gap-2">
        <div className="text-[11px] font-semibold tracking-wider text-slate-400 uppercase">
          Safety Interlocks
        </div>
        <InterlockRow
          label="Valve-before-Pump Interlock"
          detail="Main & sub-valves verified OPEN prior to VFD ramp"
          ok={safety.valveBeforePumpOk}
        />
        <InterlockRow
          label="Drainage Stabilization"
          detail="Residual line pressure dissipated before valve seal"
          ok={safety.drainageStabilizedOk}
        />
        <InterlockRow
          label="Acid pH Safety (>= 5.0)"
          detail="Prevents emitter corrosion & root burn during dosing"
          ok={safety.acidPhSafeOk}
        />
      </div>

      {/* Safety Action Controls */}
      <div className="mt-auto grid grid-cols-2 gap-2.5 pt-1">
        <button
          type="button"
          onClick={onStopIrrigation}
          disabled={!canStop || isBusy || isFaulted}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-amber-500/40 bg-amber-950/50 px-3 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-900/60 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Square className="h-3.5 w-3.5" />
          Flush &amp; Stop
        </button>
        <button
          type="button"
          onClick={onTriggerEStop}
          disabled={isBusy}
          className="inline-flex items-center justify-center gap-1.5 rounded-lg border border-rose-500 bg-rose-600 px-3 py-2 text-xs font-bold tracking-wide text-white uppercase shadow-sm transition hover:bg-rose-500 disabled:opacity-50"
        >
          <OctagonX className="h-4 w-4" />
          E-STOP
        </button>
      </div>
    </section>
  );
}
