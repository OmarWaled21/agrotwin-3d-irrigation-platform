import type {
  FarmMode,
  FarmSnapshot,
  FertigationRecipe,
  HydraulicState,
  TankId,
  ValveState,
  ZoneId,
  ZoneState,
} from '@/types/farm';
import { calculatePenmanMonteithET0, RECIPE_PRESETS } from '@/utils/penmanMonteith';

const INITIAL_ZONES: ZoneState[] = [
  {
    id: 'ZONE-A',
    name: 'North Greenhouse Alpha',
    cropType: 'Roma Tomatoes',
    kc: 1.15,
    areaHectares: 1.4,
    soilMoisturePct: 48.2,
    targetMoisturePct: 68.0,
    ecMsCm: 1.82,
    ph: 6.1,
    isIrrigating: false,
    flowRateLpm: 0,
    pressureBar: 0,
    mainValveId: 'MV-01',
    subValveIds: ['SV-01', 'SV-02', 'SV-03'],
    colorHex: '#22c55e',
  },
  {
    id: 'ZONE-B',
    name: 'East Hydro Block Beta',
    cropType: 'Sweet Bell Peppers',
    kc: 1.05,
    areaHectares: 1.1,
    soilMoisturePct: 54.6,
    targetMoisturePct: 65.0,
    ecMsCm: 1.78,
    ph: 6.0,
    isIrrigating: false,
    flowRateLpm: 0,
    pressureBar: 0,
    mainValveId: 'MV-02',
    subValveIds: ['SV-04', 'SV-05'],
    colorHex: '#38bdf8',
  },
  {
    id: 'ZONE-C',
    name: 'South Tunnel Gamma',
    cropType: 'Beit Alpha Cucumbers',
    kc: 1.0,
    areaHectares: 1.25,
    soilMoisturePct: 41.5,
    targetMoisturePct: 70.0,
    ecMsCm: 1.9,
    ph: 5.9,
    isIrrigating: false,
    flowRateLpm: 0,
    pressureBar: 0,
    mainValveId: 'MV-03',
    subValveIds: ['SV-06', 'SV-07', 'SV-08'],
    colorHex: '#f59e0b',
  },
  {
    id: 'ZONE-D',
    name: 'West Drip Delta',
    cropType: 'Albion Strawberries',
    kc: 0.85,
    areaHectares: 0.9,
    soilMoisturePct: 61.8,
    targetMoisturePct: 64.0,
    ecMsCm: 1.64,
    ph: 6.2,
    isIrrigating: false,
    flowRateLpm: 0,
    pressureBar: 0,
    mainValveId: 'MV-04',
    subValveIds: ['SV-09', 'SV-10'],
    colorHex: '#a855f7',
  },
];

const INITIAL_MAIN_VALVES: ValveState[] = [
  { id: 'MV-01', label: 'Main Manifold Alpha', kind: 'MAIN', status: 'CLOSED', flowLpm: 0, zoneId: 'ZONE-A' },
  { id: 'MV-02', label: 'Main Manifold Beta', kind: 'MAIN', status: 'CLOSED', flowLpm: 0, zoneId: 'ZONE-B' },
  { id: 'MV-03', label: 'Main Manifold Gamma', kind: 'MAIN', status: 'CLOSED', flowLpm: 0, zoneId: 'ZONE-C' },
  { id: 'MV-04', label: 'Main Manifold Delta', kind: 'MAIN', status: 'CLOSED', flowLpm: 0, zoneId: 'ZONE-D' },
];

const INITIAL_SUB_VALVES: ValveState[] = [
  { id: 'SV-01', label: 'Lateral A1', kind: 'SUB', status: 'CLOSED', flowLpm: 0, zoneId: 'ZONE-A' },
  { id: 'SV-02', label: 'Lateral A2', kind: 'SUB', status: 'CLOSED', flowLpm: 0, zoneId: 'ZONE-A' },
  { id: 'SV-03', label: 'Lateral A3', kind: 'SUB', status: 'CLOSED', flowLpm: 0, zoneId: 'ZONE-A' },
  { id: 'SV-04', label: 'Lateral B1', kind: 'SUB', status: 'CLOSED', flowLpm: 0, zoneId: 'ZONE-B' },
  { id: 'SV-05', label: 'Lateral B2', kind: 'SUB', status: 'CLOSED', flowLpm: 0, zoneId: 'ZONE-B' },
  { id: 'SV-06', label: 'Lateral C1', kind: 'SUB', status: 'CLOSED', flowLpm: 0, zoneId: 'ZONE-C' },
  { id: 'SV-07', label: 'Lateral C2', kind: 'SUB', status: 'CLOSED', flowLpm: 0, zoneId: 'ZONE-C' },
  { id: 'SV-08', label: 'Lateral C3', kind: 'SUB', status: 'CLOSED', flowLpm: 0, zoneId: 'ZONE-C' },
  { id: 'SV-09', label: 'Lateral D1', kind: 'SUB', status: 'CLOSED', flowLpm: 0, zoneId: 'ZONE-D' },
  { id: 'SV-10', label: 'Lateral D2', kind: 'SUB', status: 'CLOSED', flowLpm: 0, zoneId: 'ZONE-D' },
];

export const ALL_HYDRAULIC_STATES: HydraulicState[] = [
  'IDLE',
  'PRE_CHECK',
  'OPENING_MAIN_VALVES',
  'OPENING_SUB_VALVES',
  'STABILIZING_VALVES',
  'RAMPING_PUMP',
  'IRRIGATING',
  'FERTIGATING',
  'FLUSHING_LINES',
  'STOPPING_PUMP',
  'DRAINING_LINES',
  'CLOSING_VALVES',
  'SAFE_STOP',
  'FAULT_LOCKOUT',
];

export function createInitialSnapshot(): FarmSnapshot {
  const weather = {
    temperatureC: 28.4,
    relativeHumidityPct: 46.0,
    windSpeedMs: 2.3,
    solarRadiationMjM2Day: 22.8,
    atmosphericPressureKpa: 101.1,
    elevationM: 25,
    latitudeDeg: 30.05,
  };
  const recipe = RECIPE_PRESETS.Balanced;

  return {
    timestamp: new Date().toISOString(),
    tickCount: 0,
    connectedMode: 'OFFLINE_SIM',
    simulationRunning: true,
    mode: 'MANUAL',
    hydraulicState: 'IDLE',
    activeZoneId: null,
    activeRecipe: 'Balanced',
    targetEcMsCm: recipe.targetEcMsCm,
    targetPh: recipe.targetPh,
    pump: {
      running: false,
      frequencyHz: 0,
      targetFrequencyHz: 46.5,
      pressureBar: 0,
      flowLpm: 0,
      powerKw: 0,
      vfdTemperatureC: 34.2,
    },
    mainValves: INITIAL_MAIN_VALVES.map((v) => ({ ...v })),
    subValves: INITIAL_SUB_VALVES.map((v) => ({ ...v })),
    zones: INITIAL_ZONES.map((z) => ({ ...z, subValveIds: [...z.subValveIds] })),
    tanks: [
      {
        id: 'TANK-EC-1',
        label: 'Macro NPK Stock A',
        chemicalType: 'NPK_MACRO',
        levelPct: 78.4,
        volumeLiters: 392,
        capacityLiters: 500,
        dosingRateMlMin: 0,
        lowLevelAlarm: false,
      },
      {
        id: 'TANK-EC-2',
        label: 'Calcium & Micro B',
        chemicalType: 'CALCIUM_MICRO',
        levelPct: 64.2,
        volumeLiters: 321,
        capacityLiters: 500,
        dosingRateMlMin: 0,
        lowLevelAlarm: false,
      },
      {
        id: 'TANK-PH-1',
        label: 'Nitric Acid pH Down',
        chemicalType: 'ACID_PH_DOWN',
        levelPct: 52.0,
        volumeLiters: 104,
        capacityLiters: 200,
        dosingRateMlMin: 0,
        lowLevelAlarm: false,
      },
    ],
    weather,
    safety: {
      valveBeforePumpOk: true,
      drainageStabilizedOk: true,
      acidPhSafeOk: true,
      pressureWithinLimitsOk: true,
      tankLevelsOk: true,
      estopActive: false,
      activeFaultReason: null,
    },
    et0: calculatePenmanMonteithET0(weather, 1.15),
  };
}

function cloneSnapshot(s: FarmSnapshot): FarmSnapshot {
  return {
    ...s,
    pump: { ...s.pump },
    mainValves: s.mainValves.map((v) => ({ ...v })),
    subValves: s.subValves.map((v) => ({ ...v })),
    zones: s.zones.map((z) => ({ ...z, subValveIds: [...z.subValveIds] })),
    tanks: s.tanks.map((t) => ({ ...t })),
    weather: { ...s.weather },
    safety: { ...s.safety },
    et0: { ...s.et0 },
  };
}

/**
 * Deterministic client-side Digital Twin physics & 14-state Safety FSM simulator.
 * Mirrors the FastAPI backend physics for standalone/offline demonstration.
 */
export class FarmSimulator {
  private state: FarmSnapshot;
  private phaseTick = 0;

  constructor(initial?: FarmSnapshot) {
    this.state = initial ? cloneSnapshot(initial) : createInitialSnapshot();
  }

  getSnapshot(): FarmSnapshot {
    return cloneSnapshot(this.state);
  }

  setMode(mode: FarmMode): FarmSnapshot {
    this.state.mode = mode;
    this.state.timestamp = new Date().toISOString();
    return this.getSnapshot();
  }

  setSimulationRunning(running: boolean): FarmSnapshot {
    this.state.simulationRunning = running;
    this.state.timestamp = new Date().toISOString();
    return this.getSnapshot();
  }

  setRecipe(recipe: FertigationRecipe): FarmSnapshot {
    const preset = RECIPE_PRESETS[recipe];
    this.state.activeRecipe = recipe;
    this.state.targetEcMsCm = preset.targetEcMsCm;
    this.state.targetPh = preset.targetPh;
    this.state.safety.acidPhSafeOk = preset.targetPh >= 5.0;
    this.state.timestamp = new Date().toISOString();
    return this.getSnapshot();
  }

  refillTank(tankId: TankId): FarmSnapshot {
    this.state.tanks = this.state.tanks.map((t) =>
      t.id === tankId
        ? { ...t, levelPct: 95.0, volumeLiters: Number((t.capacityLiters * 0.95).toFixed(1)), lowLevelAlarm: false }
        : t,
    );
    this.state.safety.tankLevelsOk = this.state.tanks.every((t) => !t.lowLevelAlarm);
    this.state.timestamp = new Date().toISOString();
    return this.getSnapshot();
  }

  updateWeather(partial: Partial<FarmSnapshot['weather']>, kcOverride?: number): FarmSnapshot {
    this.state.weather = { ...this.state.weather, ...partial };
    const activeZone = this.state.zones.find((z) => z.id === this.state.activeZoneId) ?? this.state.zones[0];
    const kc = kcOverride ?? activeZone.kc;
    this.state.et0 = calculatePenmanMonteithET0(this.state.weather, kc);
    this.state.timestamp = new Date().toISOString();
    return this.getSnapshot();
  }

  startIrrigation(zoneId: ZoneId): FarmSnapshot {
    if (this.state.safety.estopActive || this.state.hydraulicState === 'SAFE_STOP' || this.state.hydraulicState === 'FAULT_LOCKOUT') {
      return this.getSnapshot();
    }

    const zone = this.state.zones.find((z) => z.id === zoneId);
    if (!zone) return this.getSnapshot();

    // Enforce acid pH >= 5.0 safety check before starting fertigation/irrigation
    if (zone.ph < 5.0 || this.state.targetPh < 5.0) {
      this.state.safety.acidPhSafeOk = false;
      this.state.safety.activeFaultReason = 'Acid pH safety interlock tripped (pH < 5.0)';
      this.state.hydraulicState = 'FAULT_LOCKOUT';
      return this.getSnapshot();
    }

    this.state.activeZoneId = zoneId;
    this.state.hydraulicState = 'PRE_CHECK';
    this.phaseTick = 0;

    // Close other zones safely, mark selected zone active in pipeline
    this.state.zones = this.state.zones.map((z) => ({
      ...z,
      isIrrigating: z.id === zoneId,
      flowRateLpm: z.id === zoneId ? z.flowRateLpm : 0,
      pressureBar: z.id === zoneId ? z.pressureBar : 0,
    }));

    // Reset all valves except the active startup path (opened during step)
    this.state.mainValves = this.state.mainValves.map((v) => ({
      ...v,
      status: v.zoneId === zoneId ? 'OPENING' : 'CLOSED',
      flowLpm: 0,
    }));
    this.state.subValves = this.state.subValves.map((v) => ({
      ...v,
      status: v.zoneId === zoneId ? 'OPENING' : 'CLOSED',
      flowLpm: 0,
    }));

    this.state.et0 = calculatePenmanMonteithET0(this.state.weather, zone.kc);
    this.state.timestamp = new Date().toISOString();
    return this.getSnapshot();
  }

  stopIrrigation(): FarmSnapshot {
    if (this.state.safety.estopActive || this.state.hydraulicState === 'SAFE_STOP') {
      return this.getSnapshot();
    }
    if (this.state.hydraulicState === 'IDLE') {
      return this.getSnapshot();
    }
    this.state.hydraulicState = 'FLUSHING_LINES';
    this.phaseTick = 0;
    this.state.tanks = this.state.tanks.map((t) => ({ ...t, dosingRateMlMin: 0 }));
    this.state.timestamp = new Date().toISOString();
    return this.getSnapshot();
  }

  triggerEStop(): FarmSnapshot {
    this.state.safety.estopActive = true;
    this.state.safety.activeFaultReason = 'Emergency Stop (E-STOP) actuated by operator';
    this.state.hydraulicState = 'SAFE_STOP';
    this.state.activeZoneId = null;
    this.phaseTick = 0;

    this.state.pump = {
      ...this.state.pump,
      running: false,
      frequencyHz: 0,
      pressureBar: 0,
      flowLpm: 0,
      powerKw: 0,
    };

    this.state.mainValves = this.state.mainValves.map((v) => ({ ...v, status: 'CLOSED', flowLpm: 0 }));
    this.state.subValves = this.state.subValves.map((v) => ({ ...v, status: 'CLOSED', flowLpm: 0 }));
    this.state.zones = this.state.zones.map((z) => ({
      ...z,
      isIrrigating: false,
      flowRateLpm: 0,
      pressureBar: 0,
    }));
    this.state.tanks = this.state.tanks.map((t) => ({ ...t, dosingRateMlMin: 0 }));
    this.state.timestamp = new Date().toISOString();
    return this.getSnapshot();
  }

  resetSafety(): FarmSnapshot {
    this.state.safety = {
      valveBeforePumpOk: true,
      drainageStabilizedOk: true,
      acidPhSafeOk: this.state.targetPh >= 5.0,
      pressureWithinLimitsOk: true,
      tankLevelsOk: this.state.tanks.every((t) => t.levelPct > 10),
      estopActive: false,
      activeFaultReason: null,
    };
    this.state.hydraulicState = 'IDLE';
    this.state.activeZoneId = null;
    this.phaseTick = 0;
    this.state.timestamp = new Date().toISOString();
    return this.getSnapshot();
  }

  step(): FarmSnapshot {
    this.state.tickCount += 1;
    this.phaseTick += 1;

    // Ambient soil evaporation per tick when not irrigating
    this.state.zones = this.state.zones.map((z) => {
      if (!z.isIrrigating) {
        const nextMoisture = Math.max(20, Number((z.soilMoisturePct - 0.04).toFixed(2)));
        return { ...z, soilMoisturePct: nextMoisture };
      }
      return z;
    });

    // Auto-Smart mode: automatically pick lowest moisture zone below target when IDLE
    if (this.state.mode === 'AUTO_SMART' && this.state.hydraulicState === 'IDLE' && !this.state.safety.estopActive) {
      const needy = [...this.state.zones]
        .filter((z) => z.soilMoisturePct < z.targetMoisturePct - 4)
        .sort((a, b) => a.soilMoisturePct - b.soilMoisturePct)[0];
      if (needy) {
        this.startIrrigation(needy.id);
      }
    }

    const activeId = this.state.activeZoneId;
    const preset = RECIPE_PRESETS[this.state.activeRecipe];

    switch (this.state.hydraulicState) {
      case 'PRE_CHECK': {
        this.state.safety.valveBeforePumpOk = true;
        this.state.safety.acidPhSafeOk = this.state.targetPh >= 5.0;
        this.state.hydraulicState = 'OPENING_MAIN_VALVES';
        this.phaseTick = 0;
        break;
      }
      case 'OPENING_MAIN_VALVES': {
        this.state.mainValves = this.state.mainValves.map((v) => ({
          ...v,
          status: v.zoneId === activeId ? 'OPEN' : 'CLOSED',
        }));
        this.state.hydraulicState = 'OPENING_SUB_VALVES';
        this.phaseTick = 0;
        break;
      }
      case 'OPENING_SUB_VALVES': {
        this.state.subValves = this.state.subValves.map((v) => ({
          ...v,
          status: v.zoneId === activeId ? 'OPEN' : 'CLOSED',
        }));
        this.state.hydraulicState = 'STABILIZING_VALVES';
        this.phaseTick = 0;
        break;
      }
      case 'STABILIZING_VALVES': {
        const mainOpen = this.state.mainValves.some((v) => v.zoneId === activeId && v.status === 'OPEN');
        const subOpen = this.state.subValves.some((v) => v.zoneId === activeId && v.status === 'OPEN');
        this.state.safety.valveBeforePumpOk = mainOpen && subOpen;
        if (this.state.safety.valveBeforePumpOk) {
          this.state.hydraulicState = 'RAMPING_PUMP';
          this.state.pump.running = true;
          this.phaseTick = 0;
        } else {
          this.state.hydraulicState = 'FAULT_LOCKOUT';
          this.state.safety.activeFaultReason = 'Valve-before-Pump interlock failed';
        }
        break;
      }
      case 'RAMPING_PUMP': {
        const nextHz = Math.min(this.state.pump.targetFrequencyHz, this.state.pump.frequencyHz + 16);
        const ratio = nextHz / this.state.pump.targetFrequencyHz;
        const pressure = Number((2.65 * ratio).toFixed(2));
        const flow = Number((78.0 * ratio).toFixed(1));
        this.state.pump = {
          ...this.state.pump,
          running: true,
          frequencyHz: Number(nextHz.toFixed(1)),
          pressureBar: pressure,
          flowLpm: flow,
          powerKw: Number((3.4 * Math.pow(ratio, 2.2)).toFixed(2)),
          vfdTemperatureC: Number((Math.min(48, this.state.pump.vfdTemperatureC + 0.3)).toFixed(1)),
        };
        this.distributeZoneFlow(activeId, flow, pressure);
        if (nextHz >= this.state.pump.targetFrequencyHz) {
          this.state.hydraulicState = 'IRRIGATING';
          this.phaseTick = 0;
        }
        break;
      }
      case 'IRRIGATING':
      case 'FERTIGATING': {
        // Transition IRRIGATING -> FERTIGATING after 2 ticks if tank levels OK
        const tanksOk = this.state.tanks.every((t) => t.levelPct > 8);
        if (this.state.hydraulicState === 'IRRIGATING' && this.phaseTick >= 2 && tanksOk) {
          this.state.hydraulicState = 'FERTIGATING';
        }

        const isFertigating = this.state.hydraulicState === 'FERTIGATING';
        const jitter = ((this.state.tickCount % 3) - 1) * 0.4;
        const flow = Number((78.0 + jitter).toFixed(1));
        const pressure = Number((2.65 + jitter * 0.03).toFixed(2));

        this.state.pump = {
          ...this.state.pump,
          running: true,
          frequencyHz: this.state.pump.targetFrequencyHz,
          pressureBar: pressure,
          flowLpm: flow,
          powerKw: 3.42,
          vfdTemperatureC: Number((Math.min(51.5, this.state.pump.vfdTemperatureC + 0.08)).toFixed(1)),
        };

        this.distributeZoneFlow(activeId, flow, pressure);

        // Increase soil moisture & converge EC/pH on active zone
        let reachedTarget = false;
        this.state.zones = this.state.zones.map((z) => {
          if (z.id !== activeId) return z;
          const nextMoisture = Math.min(92, Number((z.soilMoisturePct + 0.45).toFixed(2)));
          const nextEc = isFertigating
            ? Number((z.ecMsCm + (preset.targetEcMsCm - z.ecMsCm) * 0.25).toFixed(2))
            : z.ecMsCm;
          const nextPh = isFertigating
            ? Number((z.ph + (preset.targetPh - z.ph) * 0.25).toFixed(2))
            : z.ph;
          if (this.state.mode === 'AUTO_SMART' && nextMoisture >= z.targetMoisturePct) {
            reachedTarget = true;
          }
          return {
            ...z,
            soilMoisturePct: nextMoisture,
            ecMsCm: nextEc,
            ph: nextPh,
          };
        });

        // Update fertigation tanks
        if (isFertigating) {
          this.state.tanks = this.state.tanks.map((t) => {
            const rate =
              t.id === 'TANK-EC-1'
                ? preset.ec1DosingMlMin
                : t.id === 'TANK-EC-2'
                  ? preset.ec2DosingMlMin
                  : preset.phDosingMlMin;
            const consumedL = (rate / 1000) * 0.25;
            const nextVol = Math.max(0, Number((t.volumeLiters - consumedL).toFixed(2)));
            const nextPct = Number(((nextVol / t.capacityLiters) * 100).toFixed(1));
            return {
              ...t,
              dosingRateMlMin: rate,
              volumeLiters: nextVol,
              levelPct: nextPct,
              lowLevelAlarm: nextPct < 15,
            };
          });
          this.state.safety.tankLevelsOk = this.state.tanks.every((t) => !t.lowLevelAlarm);
        }

        if (reachedTarget) {
          this.stopIrrigation();
        }
        break;
      }
      case 'FLUSHING_LINES': {
        this.state.tanks = this.state.tanks.map((t) => ({ ...t, dosingRateMlMin: 0 }));
        if (this.phaseTick >= 1) {
          this.state.hydraulicState = 'STOPPING_PUMP';
          this.phaseTick = 0;
        }
        break;
      }
      case 'STOPPING_PUMP': {
        this.state.pump = {
          ...this.state.pump,
          running: false,
          frequencyHz: 0,
          pressureBar: 0.35,
          flowLpm: 8.5,
          powerKw: 0,
        };
        this.state.hydraulicState = 'DRAINING_LINES';
        this.state.safety.drainageStabilizedOk = false;
        this.phaseTick = 0;
        break;
      }
      case 'DRAINING_LINES': {
        this.state.pump.pressureBar = 0;
        this.state.pump.flowLpm = 0;
        this.state.safety.drainageStabilizedOk = true;
        this.state.hydraulicState = 'CLOSING_VALVES';
        this.phaseTick = 0;
        break;
      }
      case 'CLOSING_VALVES': {
        this.state.subValves = this.state.subValves.map((v) => ({ ...v, status: 'CLOSED', flowLpm: 0 }));
        this.state.mainValves = this.state.mainValves.map((v) => ({ ...v, status: 'CLOSED', flowLpm: 0 }));
        this.state.zones = this.state.zones.map((z) => ({
          ...z,
          isIrrigating: false,
          flowRateLpm: 0,
          pressureBar: 0,
        }));
        this.state.activeZoneId = null;
        this.state.hydraulicState = 'IDLE';
        this.phaseTick = 0;
        break;
      }
      default:
        break;
    }

    this.state.timestamp = new Date().toISOString();
    return this.getSnapshot();
  }

  private distributeZoneFlow(activeId: ZoneId | null, totalFlow: number, pressure: number): void {
    if (!activeId) return;
    const activeSubs = this.state.subValves.filter((v) => v.zoneId === activeId && v.status === 'OPEN');
    const perSubFlow = activeSubs.length > 0 ? Number((totalFlow / activeSubs.length).toFixed(1)) : 0;

    this.state.mainValves = this.state.mainValves.map((v) => ({
      ...v,
      flowLpm: v.zoneId === activeId && v.status === 'OPEN' ? totalFlow : 0,
    }));
    this.state.subValves = this.state.subValves.map((v) => ({
      ...v,
      flowLpm: v.zoneId === activeId && v.status === 'OPEN' ? perSubFlow : 0,
    }));
    this.state.zones = this.state.zones.map((z) => ({
      ...z,
      isIrrigating: z.id === activeId,
      flowRateLpm: z.id === activeId ? totalFlow : 0,
      pressureBar: z.id === activeId ? pressure : 0,
    }));
  }
}
