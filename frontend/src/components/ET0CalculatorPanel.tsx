'use client';

import React, { useState } from 'react';
import { Calculator, CloudSun, Droplets, Sun, Thermometer, Wind } from 'lucide-react';
import type { ET0Result, WeatherTelemetry } from '@/types/farm';
import { calculatePenmanMonteithET0 } from '@/utils/penmanMonteith';

interface ET0CalculatorPanelProps {
  weather: WeatherTelemetry;
  et0: ET0Result;
  activeKc: number;
  onUpdateWeather: (weather: Partial<WeatherTelemetry>, kc?: number) => void;
}

export function ET0CalculatorPanel({
  weather,
  et0,
  activeKc,
  onUpdateWeather,
}: ET0CalculatorPanelProps) {
  const [localKc, setLocalKc] = useState<number>(activeKc);
  const preview = calculatePenmanMonteithET0(weather, localKc);

  const handleWeatherChange = (key: keyof WeatherTelemetry, rawValue: string) => {
    const parsed = Number(rawValue);
    if (Number.isNaN(parsed)) return;
    onUpdateWeather({ [key]: parsed }, localKc);
  };

  const handleKcChange = (rawValue: string) => {
    const parsed = Number(rawValue);
    if (Number.isNaN(parsed)) return;
    setLocalKc(parsed);
    onUpdateWeather({}, parsed);
  };

  return (
    <section
      aria-label="FAO-56 Penman-Monteith ET0 Calculator"
      className="flex flex-col gap-4 rounded-xl border border-slate-800 bg-slate-950 p-4"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/80 pb-3">
        <div className="flex items-center gap-2">
          <Calculator className="h-5 w-5 text-amber-400" />
          <div>
            <h2 className="text-sm font-semibold text-slate-100">
              FAO-56 Penman-Monteith ET0 / ETc
            </h2>
            <p className="text-[11px] text-slate-400">
              Live microclimate telemetry &amp; evapotranspiration scheduling
            </p>
          </div>
        </div>
        <span className="inline-flex items-center gap-1 rounded-md border border-amber-500/40 bg-amber-950/40 px-2 py-0.5 text-[11px] font-semibold text-amber-300">
          <CloudSun className="h-3.5 w-3.5" />
          Kc {preview.cropCoefficientKc.toFixed(2)}
        </span>
      </div>

      {/* Weather Telemetry KPI Strip */}
      <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
        <div className="rounded-lg border border-slate-800/80 bg-slate-900/60 p-2.5">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
            <Thermometer className="h-3.5 w-3.5 text-rose-400" />
            Temp
          </div>
          <div className="mt-1 text-base font-bold tabular-nums text-slate-100">
            {weather.temperatureC.toFixed(1)} C
          </div>
        </div>
        <div className="rounded-lg border border-slate-800/80 bg-slate-900/60 p-2.5">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
            <Droplets className="h-3.5 w-3.5 text-sky-400" />
            Humidity
          </div>
          <div className="mt-1 text-base font-bold tabular-nums text-slate-100">
            {weather.relativeHumidityPct.toFixed(0)}%
          </div>
        </div>
        <div className="rounded-lg border border-slate-800/80 bg-slate-900/60 p-2.5">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
            <Wind className="h-3.5 w-3.5 text-emerald-400" />
            Wind u2
          </div>
          <div className="mt-1 text-base font-bold tabular-nums text-slate-100">
            {weather.windSpeedMs.toFixed(1)} m/s
          </div>
        </div>
        <div className="rounded-lg border border-slate-800/80 bg-slate-900/60 p-2.5">
          <div className="flex items-center gap-1.5 text-[11px] text-slate-400">
            <Sun className="h-3.5 w-3.5 text-amber-400" />
            Solar Rs
          </div>
          <div className="mt-1 text-base font-bold tabular-nums text-slate-100">
            {weather.solarRadiationMjM2Day.toFixed(1)} MJ
          </div>
        </div>
      </div>

      {/* Interactive Parameter Inputs */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
        <label className="flex flex-col gap-1 text-[11px] text-slate-400">
          <span>Air Temp (C)</span>
          <input
            aria-label="Air Temp (C)"
            type="number"
            step="0.5"
            min="0"
            max="55"
            value={weather.temperatureC}
            onChange={(e) => handleWeatherChange('temperatureC', e.target.value)}
            className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs tabular-nums text-slate-100 focus:border-sky-500 focus:outline-none"
          />
        </label>
        <label className="flex flex-col gap-1 text-[11px] text-slate-400">
          <span>Rel. Humidity (%)</span>
          <input
            aria-label="Rel. Humidity (%)"
            type="number"
            step="1"
            min="10"
            max="100"
            value={weather.relativeHumidityPct}
            onChange={(e) => handleWeatherChange('relativeHumidityPct', e.target.value)}
            className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs tabular-nums text-slate-100 focus:border-sky-500 focus:outline-none"
          />
        </label>
        <label className="flex flex-col gap-1 text-[11px] text-slate-400">
          <span>Wind Speed (m/s)</span>
          <input
            aria-label="Wind Speed (m/s)"
            type="number"
            step="0.2"
            min="0.1"
            max="15"
            value={weather.windSpeedMs}
            onChange={(e) => handleWeatherChange('windSpeedMs', e.target.value)}
            className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs tabular-nums text-slate-100 focus:border-sky-500 focus:outline-none"
          />
        </label>
        <label className="flex flex-col gap-1 text-[11px] text-slate-400">
          <span>Solar Rad (MJ/m2)</span>
          <input
            aria-label="Solar Rad (MJ/m2)"
            type="number"
            step="0.5"
            min="1"
            max="38"
            value={weather.solarRadiationMjM2Day}
            onChange={(e) => handleWeatherChange('solarRadiationMjM2Day', e.target.value)}
            className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs tabular-nums text-slate-100 focus:border-sky-500 focus:outline-none"
          />
        </label>
        <label className="flex flex-col gap-1 text-[11px] text-slate-400">
          <span>Crop Kc</span>
          <input
            aria-label="Crop Kc"
            type="number"
            step="0.05"
            min="0.3"
            max="1.4"
            value={localKc}
            onChange={(e) => handleKcChange(e.target.value)}
            className="rounded-md border border-slate-700 bg-slate-900 px-2 py-1 text-xs tabular-nums text-slate-100 focus:border-sky-500 focus:outline-none"
          />
        </label>
      </div>

      {/* Computed ET0/ETc Results */}
      <div className="grid grid-cols-2 gap-2.5 rounded-lg border border-slate-800 bg-slate-900/70 p-3 sm:grid-cols-4">
        <div>
          <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
            Reference ET0
          </div>
          <div
            data-testid="et0-value"
            className="mt-0.5 text-lg font-bold tabular-nums text-sky-400"
          >
            {(preview.et0MmDay || et0.et0MmDay).toFixed(2)} mm/d
          </div>
        </div>
        <div>
          <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
            Crop ETc
          </div>
          <div
            data-testid="etc-value"
            className="mt-0.5 text-lg font-bold tabular-nums text-emerald-400"
          >
            {preview.etcMmDay.toFixed(2)} mm/d
          </div>
        </div>
        <div>
          <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
            VPD / Net Rn
          </div>
          <div className="mt-0.5 text-sm font-semibold tabular-nums text-slate-200">
            {preview.vpdKpa.toFixed(2)} kPa | {preview.netRadiationMjM2Day.toFixed(1)} MJ
          </div>
        </div>
        <div>
          <div className="text-[10px] font-semibold tracking-wider text-slate-400 uppercase">
            Daily Target Runtime
          </div>
          <div className="mt-0.5 text-lg font-bold tabular-nums text-amber-300">
            {preview.recommendedIrrigationMin} min
          </div>
        </div>
      </div>
    </section>
  );
}
