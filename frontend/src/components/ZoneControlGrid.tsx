'use client';

import React from 'react';
import { Droplets, Gauge, Play, Sprout, Square } from 'lucide-react';
import type { ZoneId, ZoneState } from '@/types/farm';

interface ZoneControlGridProps {
  zones: ZoneState[];
  selectedZoneId: ZoneId | null;
  safetyLocked: boolean;
  isBusy: boolean;
  onSelectZone: (zoneId: ZoneId) => void;
  onIrrigateZone: (zoneId: ZoneId) => void;
  onStopIrrigation: () => void;
}

export function ZoneControlGrid({
  zones,
  selectedZoneId,
  safetyLocked,
  isBusy,
  onSelectZone,
  onIrrigateZone,
  onStopIrrigation,
}: ZoneControlGridProps) {
  return (
    <section aria-label="Crop Zone Controls" className="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-4">
      {zones.map((zone) => {
        const isSelected = selectedZoneId === zone.id;
        return (
          <article
            key={zone.id}
            data-testid={`zone-card-${zone.id}`}
            onClick={() => onSelectZone(zone.id)}
            className={`flex cursor-pointer flex-col justify-between rounded-xl border p-4 transition ${
              zone.isIrrigating
                ? 'border-sky-500/70 bg-sky-950/25'
                : isSelected
                  ? 'border-slate-500 bg-slate-900/90'
                  : 'border-slate-800 bg-slate-950 hover:border-slate-700'
            }`}
          >
            <div>
              <div className="flex items-start justify-between gap-2">
                <div>
                  <div className="flex items-center gap-2">
                    <span
                      className="h-2.5 w-2.5 rounded-full"
                      style={{ backgroundColor: zone.colorHex }}
                    />
                    <span className="text-xs font-bold tracking-wider text-slate-100">
                      {zone.id}
                    </span>
                  </div>
                  <h3 className="mt-0.5 text-sm font-semibold text-slate-200">{zone.name}</h3>
                </div>
                <span
                  data-testid={`zone-status-${zone.id}`}
                  className={`rounded-full border px-2 py-0.5 text-[10px] font-bold tracking-wide uppercase ${
                    zone.isIrrigating
                      ? 'border-sky-400/60 bg-sky-950/80 text-sky-300'
                      : 'border-slate-700 bg-slate-900 text-slate-400'
                  }`}
                >
                  {zone.isIrrigating ? 'IRRIGATING' : 'STANDBY'}
                </span>
              </div>

              <div className="mt-2 flex items-center gap-2 text-xs text-slate-400">
                <Sprout className="h-3.5 w-3.5 text-emerald-400" />
                <span>{zone.cropType}</span>
                <span>|</span>
                <span className="tabular-nums">Kc {zone.kc.toFixed(2)}</span>
                <span>|</span>
                <span className="tabular-nums">{zone.areaHectares} ha</span>
              </div>

              {/* Soil Moisture Bar */}
              <div className="mt-3">
                <div className="mb-1 flex items-center justify-between text-xs tabular-nums">
                  <span className="text-slate-400">Soil Moisture (VWC)</span>
                  <span className="font-semibold text-slate-100">
                    {zone.soilMoisturePct.toFixed(1)}% / {zone.targetMoisturePct.toFixed(0)}%
                  </span>
                </div>
                <div className="h-2 w-full overflow-hidden rounded-full bg-slate-800">
                  <div
                    className={`h-full transition-all duration-300 ${
                      zone.isIrrigating ? 'bg-sky-400' : 'bg-emerald-500'
                    }`}
                    style={{ width: `${Math.min(100, Math.max(0, zone.soilMoisturePct))}%` }}
                  />
                </div>
              </div>

              {/* Hydraulic & Nutrient Telemetry */}
              <div className="mt-3 grid grid-cols-2 gap-2 rounded-lg border border-slate-800/80 bg-slate-900/50 p-2 text-[11px] tabular-nums">
                <div className="flex items-center gap-1.5 text-slate-300">
                  <Droplets className="h-3.5 w-3.5 text-sky-400" />
                  <span>{zone.flowRateLpm.toFixed(1)} L/m</span>
                </div>
                <div className="flex items-center gap-1.5 text-slate-300">
                  <Gauge className="h-3.5 w-3.5 text-emerald-400" />
                  <span>{zone.pressureBar.toFixed(2)} bar</span>
                </div>
                <div className="text-slate-400">EC: {zone.ecMsCm.toFixed(2)} mS/cm</div>
                <div className="text-slate-400">pH: {zone.ph.toFixed(2)}</div>
              </div>

              <div className="mt-2 text-[10px] text-slate-500">
                Valves: {zone.mainValveId} -&gt; {zone.subValveIds.join(', ')}
              </div>
            </div>

            <div className="mt-3 pt-2">
              {zone.isIrrigating ? (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onStopIrrigation();
                  }}
                  disabled={isBusy}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-amber-500/50 bg-amber-950/60 px-3 py-2 text-xs font-semibold text-amber-200 transition hover:bg-amber-900/70 disabled:opacity-50"
                >
                  <Square className="h-3.5 w-3.5" />
                  Stop {zone.id}
                </button>
              ) : (
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onIrrigateZone(zone.id);
                  }}
                  disabled={safetyLocked || isBusy}
                  className="inline-flex w-full items-center justify-center gap-1.5 rounded-lg border border-sky-500/50 bg-sky-600/90 px-3 py-2 text-xs font-semibold text-white transition hover:bg-sky-500 disabled:cursor-not-allowed disabled:border-slate-700 disabled:bg-slate-800 disabled:text-slate-500"
                >
                  <Play className="h-3.5 w-3.5" />
                  Irrigate {zone.id}
                </button>
              )}
            </div>
          </article>
        );
      })}
    </section>
  );
}
