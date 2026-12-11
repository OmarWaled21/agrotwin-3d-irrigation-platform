/**
 * Domain types & Interface Segregation Principle (ISP) contracts
 * for the AgroTwin 3D Smart Irrigation & Fertigation Digital Twin.
 */

export type HydraulicState =
  | 'IDLE'
  | 'PRE_CHECK'
  | 'OPENING_MAIN_VALVES'
  | 'OPENING_SUB_VALVES'
  | 'STABILIZING_VALVES'
  | 'RAMPING_PUMP'
  | 'IRRIGATING'
  | 'FERTIGATING'
  | 'FLUSHING_LINES'
  | 'STOPPING_PUMP'
  | 'DRAINING_LINES'
  | 'CLOSING_VALVES'
  | 'SAFE_STOP'
  | 'FAULT_LOCKOUT';

export type FarmMode = 'MANUAL' | 'AUTO_SMART' | 'TIMER';

export type FertigationRecipe = 'Balanced' | 'Vegetative' | 'Flowering' | 'Fruiting';

export type ZoneId = 'ZONE-A' | 'ZONE-B' | 'ZONE-C' | 'ZONE-D';

export type ValveStatus = 'CLOSED' | 'OPENING' | 'OPEN' | 'CLOSING' | 'FAULT';

export type TankId = 'TANK-EC-1' | 'TANK-EC-2' | 'TANK-PH-1';

export interface ValveState {
  id: string;
  label: string;
  kind: 'MAIN' | 'SUB';
  status: ValveStatus;
  flowLpm: number;
  zoneId: ZoneId | null;
}

export interface ZoneState {
  id: ZoneId;
  name: string;
  cropType: string;
  kc: number;
  areaHectares: number;
  soilMoisturePct: number;
  targetMoisturePct: number;
  ecMsCm: number;
  ph: number;
  isIrrigating: boolean;
  flowRateLpm: number;
  pressureBar: number;
  mainValveId: string;
  subValveIds: string[];
  colorHex: string;
}

export interface PumpState {
  running: boolean;
  frequencyHz: number;
  targetFrequencyHz: number;
  pressureBar: number;
  flowLpm: number;
  powerKw: number;
  vfdTemperatureC: number;
}

export interface FertigationTank {
  id: TankId;
  label: string;
  chemicalType: 'NPK_MACRO' | 'CALCIUM_MICRO' | 'ACID_PH_DOWN';
  levelPct: number;
  volumeLiters: number;
  capacityLiters: number;
  dosingRateMlMin: number;
  lowLevelAlarm: boolean;
}

export interface WeatherTelemetry {
  temperatureC: number;
  relativeHumidityPct: number;
  windSpeedMs: number;
  solarRadiationMjM2Day: number;
  atmosphericPressureKpa: number;
  elevationM: number;
  latitudeDeg: number;
}

export interface ET0Result {
  et0MmDay: number;
  etcMmDay: number;
  cropCoefficientKc: number;
  vpdKpa: number;
  netRadiationMjM2Day: number;
  recommendedIrrigationMin: number;
}

export interface SafetyInterlockStatus {
  valveBeforePumpOk: boolean;
  drainageStabilizedOk: boolean;
  acidPhSafeOk: boolean;
  pressureWithinLimitsOk: boolean;
  tankLevelsOk: boolean;
  estopActive: boolean;
  activeFaultReason: string | null;
}

export interface FarmSnapshot {
  timestamp: string;
  tickCount: number;
  connectedMode: 'LIVE_API' | 'OFFLINE_SIM';
  simulationRunning: boolean;
  mode: FarmMode;
  hydraulicState: HydraulicState;
  activeZoneId: ZoneId | null;
  activeRecipe: FertigationRecipe;
  targetEcMsCm: number;
  targetPh: number;
  pump: PumpState;
  mainValves: ValveState[];
  subValves: ValveState[];
  zones: ZoneState[];
  tanks: FertigationTank[];
  weather: WeatherTelemetry;
  safety: SafetyInterlockStatus;
  et0: ET0Result;
}

export interface RecipePreset {
  name: FertigationRecipe;
  targetEcMsCm: number;
  targetPh: number;
  npkRatio: string;
  ec1DosingMlMin: number;
  ec2DosingMlMin: number;
  phDosingMlMin: number;
  description: string;
}

export interface ET0ComputeRequest {
  weather: WeatherTelemetry;
  kc: number;
  applicationRateMmHr?: number;
}
