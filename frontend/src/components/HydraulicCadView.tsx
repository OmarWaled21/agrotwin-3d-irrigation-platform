'use client';

import React from 'react';
import { Activity, Cpu, Droplets, Gauge } from 'lucide-react';
import type { FarmSnapshot, ValveState, ZoneId } from '@/types/farm';

interface HydraulicCadViewProps {
  snapshot: FarmSnapshot;
  selectedZoneId: ZoneId | null;
  onSelectZone: (zoneId: ZoneId) => void;
}

function valveStroke(status: ValveState['status']): string {
  switch (status) {
    case 'OPEN':
      return '#38bdf8';
    case 'OPENING':
    case 'CLOSING':
      return '#f59e0b';
    case 'FAULT':
      return '#ef4444';
    default:
      return '#475569';
  }
}

function valveBadgeClass(status: ValveState['status']): string {
  switch (status) {
    case 'OPEN':
      return 'fill-sky-950 stroke-sky-400 text-sky-300';
    case 'OPENING':
    case 'CLOSING':
      return 'fill-amber-950 stroke-amber-400 text-amber-300';
    case 'FAULT':
      return 'fill-rose-950 stroke-rose-400 text-rose-300';
    default:
      return 'fill-slate-900 stroke-slate-600 text-slate-400';
  }
}

export function HydraulicCadView({
  snapshot,
  selectedZoneId,
  onSelectZone,
}: HydraulicCadViewProps) {
  const { pump, mainValves, subValves, zones, safety } = snapshot;

  const zoneRows = zones.map((zone, index) => {
    const mainValve = mainValves.find((v) => v.id === zone.mainValveId);
    const zoneSubValves = subValves.filter((v) => zone.subValveIds.includes(v.id));
    const yCenter = 78 + index * 96;
    return { zone, mainValve, zoneSubValves, yCenter };
  });

  return (
    <div
      data-testid="hydraulic-cad-view"
      className="flex h-[460px] flex-col justify-between rounded-xl border border-slate-800 bg-slate-950 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
        <div className="flex items-center gap-2">
          <Cpu className="h-4 w-4 text-sky-400" />
          <h3 className="text-sm font-semibold tracking-wide text-slate-100">
            2D Hydraulic Topology &amp; P&amp;ID CAD Schematic
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-3 text-xs tabular-nums text-slate-300">
          <span className="inline-flex items-center gap-1">
            <Gauge className="h-3.5 w-3.5 text-emerald-400" />
            Header: {pump.pressureBar.toFixed(2)} bar
          </span>
          <span className="inline-flex items-center gap-1">
            <Droplets className="h-3.5 w-3.5 text-sky-400" />
            Flow: {pump.flowLpm.toFixed(1)} L/min
          </span>
          <span className="inline-flex items-center gap-1">
            <Activity className="h-3.5 w-3.5 text-amber-400" />
            VFD: {pump.frequencyHz.toFixed(1)} Hz
          </span>
        </div>
      </div>

      <div className="relative flex-1 overflow-x-auto overflow-y-hidden py-2">
        <svg
          viewBox="0 0 960 400"
          className="h-full w-full min-w-[760px]"
          role="img"
          aria-label="Hydraulic P&ID CAD Schematic from VFD Pump through Main Valves MV-01..04 and Sub-Valves SV-01..10 to Zones A..D"
        >
          {/* CAD engineering grid pattern */}
          <defs>
            <pattern id="cad-grid" width="24" height="24" patternUnits="userSpaceOnUse">
              <path
                d="M 24 0 L 0 0 0 24"
                fill="none"
                stroke="#0f172a"
                strokeWidth="1"
              />
            </pattern>
          </defs>
          <rect width="960" height="400" fill="url(#cad-grid)" rx="8" />

          {/* VFD Pump Node */}
          <g transform="translate(24, 145)">
            <rect
              width="148"
              height="110"
              rx="10"
              fill="#0b1220"
              stroke={safety.estopActive ? '#ef4444' : pump.running ? '#38bdf8' : '#334155'}
              strokeWidth="2"
            />
            <circle
              cx="42"
              cy="46"
              r="22"
              fill="#0f172a"
              stroke={pump.running ? '#38bdf8' : '#64748b'}
              strokeWidth="2.5"
            />
            <path d="M 32 36 L 56 46 L 32 56 Z" fill={pump.running ? '#38bdf8' : '#64748b'} />
            <text x="74" y="40" className="fill-slate-100 text-[11px] font-bold">
              PUMP-VFD-01
            </text>
            <text x="74" y="57" className="fill-sky-400 text-[10px] font-semibold">
              {pump.running ? 'RUNNING' : safety.estopActive ? 'E-STOP' : 'STANDBY'}
            </text>
            <text x="14" y="88" className="fill-slate-300 text-[10px]">
              {pump.frequencyHz.toFixed(1)} Hz | {pump.pressureBar.toFixed(2)} bar
            </text>
            <text x="14" y="102" className="fill-slate-400 text-[10px]">
              {pump.flowLpm.toFixed(1)} L/min | {pump.powerKw.toFixed(2)} kW
            </text>
          </g>

          {/* Main Trunk Header Bus */}
          <line
            x1="172"
            y1="200"
            x2="235"
            y2="200"
            stroke={pump.running ? '#38bdf8' : '#334155'}
            strokeWidth="5"
          />
          <line
            x1="235"
            y1="78"
            x2="235"
            y2="366"
            stroke={pump.running ? '#38bdf8' : '#334155'}
            strokeWidth="4"
          />

          {/* Fertigation Injection Tap Label */}
          <g transform="translate(178, 22)">
            <rect
              width="145"
              height="38"
              rx="6"
              fill="#0f172a"
              stroke={snapshot.hydraulicState === 'FERTIGATING' ? '#22c55e' : '#334155'}
              strokeWidth="1.5"
            />
            <text x="10" y="16" className="fill-slate-300 text-[9px] font-semibold uppercase">
              DOSING MANIFOLD
            </text>
            <text x="10" y="30" className="fill-emerald-400 text-[10px]">
              EC {snapshot.targetEcMsCm.toFixed(2)} | pH {snapshot.targetPh.toFixed(1)}
            </text>
          </g>
          <line
            x1="235"
            y1="60"
            x2="235"
            y2="78"
            stroke={snapshot.hydraulicState === 'FERTIGATING' ? '#22c55e' : '#334155'}
            strokeWidth="2.5"
            strokeDasharray="4 3"
          />

          {/* Zone Branches */}
          {zoneRows.map(({ zone, mainValve, zoneSubValves, yCenter }) => {
            const mvColor = mainValve ? valveStroke(mainValve.status) : '#475569';
            const isFlowing = zone.isIrrigating && pump.running;
            const isSelected = selectedZoneId === zone.id;

            return (
              <g key={zone.id}>
                {/* Header -> Main Valve pipe */}
                <line
                  x1="235"
                  y1={yCenter}
                  x2="295"
                  y2={yCenter}
                  stroke={isFlowing ? '#38bdf8' : mvColor}
                  strokeWidth="3.5"
                  strokeDasharray={isFlowing ? '8 4' : undefined}
                />

                {/* Main Valve Node (MV-01..04) */}
                {mainValve && (
                  <g transform={`translate(295, ${yCenter - 22})`}>
                    <rect
                      width="112"
                      height="44"
                      rx="6"
                      className={valveBadgeClass(mainValve.status)}
                      strokeWidth="1.75"
                    />
                    <text x="10" y="17" className="fill-slate-100 text-[11px] font-bold">
                      {mainValve.id}
                    </text>
                    <text x="58" y="17" className="fill-slate-300 text-[9px] font-semibold">
                      {mainValve.status}
                    </text>
                    <text x="10" y="34" className="fill-slate-400 text-[10px]">
                      {mainValve.flowLpm.toFixed(1)} L/min
                    </text>
                  </g>
                )}

                {/* Main Valve -> Sub-Valves Bus */}
                <line
                  x1="407"
                  y1={yCenter}
                  x2="462"
                  y2={yCenter}
                  stroke={isFlowing ? '#38bdf8' : mvColor}
                  strokeWidth="3"
                />

                {/* Sub-Valves (SV-01..10) */}
                <g transform={`translate(462, ${yCenter - 34})`}>
                  <rect
                    width="226"
                    height="68"
                    rx="7"
                    fill="#0b1220"
                    stroke={isFlowing ? '#0284c7' : '#1e293b'}
                    strokeWidth="1.5"
                  />
                  <text x="10" y="15" className="fill-slate-400 text-[9px] font-semibold uppercase">
                    Sub-Valves ({zoneSubValves.length})
                  </text>
                  {zoneSubValves.map((sv, svIdx) => (
                    <g key={sv.id} transform={`translate(${10 + svIdx * 71}, 23)`}>
                      <rect
                        width="65"
                        height="36"
                        rx="5"
                        fill={sv.status === 'OPEN' ? '#082f49' : '#0f172a'}
                        stroke={valveStroke(sv.status)}
                        strokeWidth="1.25"
                      />
                      <text x="7" y="14" className="fill-slate-100 text-[10px] font-bold">
                        {sv.id}
                      </text>
                      <text x="7" y="28" className="fill-slate-400 text-[9px]">
                        {sv.flowLpm.toFixed(1)} L/m
                      </text>
                    </g>
                  ))}
                </g>

                {/* Sub-Valves -> Zone Node */}
                <line
                  x1="688"
                  y1={yCenter}
                  x2="736"
                  y2={yCenter}
                  stroke={isFlowing ? '#38bdf8' : '#334155'}
                  strokeWidth="3.5"
                  strokeDasharray={isFlowing ? '6 4' : undefined}
                />

                {/* Zone Telemetry Block (ZONE-A..D) */}
                <g
                  transform={`translate(736, ${yCenter - 36})`}
                  onClick={() => onSelectZone(zone.id)}
                  className="cursor-pointer"
                >
                  <rect
                    width="202"
                    height="72"
                    rx="8"
                    fill={zone.isIrrigating ? '#082f49' : '#0f172a'}
                    stroke={
                      isSelected
                        ? '#f8fafc'
                        : zone.isIrrigating
                          ? '#38bdf8'
                          : zone.colorHex
                    }
                    strokeWidth={isSelected || zone.isIrrigating ? '2.2' : '1.5'}
                  />
                  <text x="12" y="18" className="fill-slate-100 text-[11px] font-bold">
                    {zone.id} - {zone.cropType}
                  </text>
                  <text
                    x="12"
                    y="35"
                    className={
                      zone.isIrrigating
                        ? 'fill-sky-300 text-[10px] font-semibold'
                        : 'fill-emerald-400 text-[10px] font-semibold'
                    }
                  >
                    {zone.isIrrigating ? 'ACTIVE IRRIGATION' : 'IDLE / STANDBY'}
                  </text>
                  <text x="12" y="52" className="fill-slate-300 text-[10px]">
                    VWC: {zone.soilMoisturePct.toFixed(1)}% | {zone.pressureBar.toFixed(2)} bar
                  </text>
                  <text x="12" y="65" className="fill-slate-400 text-[9px]">
                    EC: {zone.ecMsCm.toFixed(2)} mS/cm | pH: {zone.ph.toFixed(2)}
                  </text>
                </g>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
