import type {
  ET0ComputeRequest,
  ET0Result,
  FarmMode,
  FarmSnapshot,
  FertigationRecipe,
  FertigationTank,
  HydraulicState,
  TankId,
  ValveState,
  ValveStatus,
  ZoneId,
  ZoneState,
} from '@/types/farm';

export type BackendHydraulicState =
  | 'IDLE'
  | 'PREPARING_VALVE'
  | 'WAITING_VALVE_ACK'
  | 'STABILIZING'
  | 'DRAINING'
  | 'STARTING_PUMP'
  | 'WAITING_PUMP_ACK'
  | 'RUNNING'
  | 'STOPPING_PUMP'
  | 'WAITING_PUMP_STOP_ACK'
  | 'CLOSING_VALVE'
  | 'WAITING_VALVE_CLOSE_ACK'
  | 'FAILED'
  | 'SAFE_STOP';

export interface BackendValveState {
  valve_id: string;
  kind: 'MAIN' | 'SUB' | string;
  zone_id: string;
  status: ValveStatus;
  ack_received: boolean;
}

export interface BackendZoneState {
  zone_id: string;
  name: string;
  crop_type: string;
  soil_type: string;
  area_hectares: number;
  kc: number;
  moisture_pct: number;
  moisture_low_threshold: number;
  moisture_high_threshold: number;
  et0_adjustment_pct: number;
  effective_low_threshold: number;
  effective_high_threshold: number;
  main_valve_id: string;
  sub_valve_ids: string[];
  is_irrigating: boolean;
  hydraulic_state: BackendHydraulicState;
  flow_lpm: number;
  target_duration_min: number;
  elapsed_seconds: number;
  fertigation_enabled: boolean;
}

export interface BackendPumpState {
  pump_id: string;
  is_running: boolean;
  rated_power_kw: number;
  max_rpm: number;
  rpm: number;
  frequency_hz: number;
  power_kw: number;
  flow_lpm: number;
  pressure_bar: number;
  ack_running: boolean;
  ack_stopped: boolean;
}

export interface BackendFertigationTank {
  tank_id: string;
  label: string;
  chemical: string;
  capacity_liters: number;
  level_liters: number;
  level_pct: number;
  status: 'OK' | 'LOW' | 'CRITICAL' | 'EMPTY';
  dosing_rate_lph: number;
}

export interface BackendFertigationSystemState {
  active_recipe: FertigationRecipe;
  dosing_active: boolean;
  target_ec_ms_cm: number;
  actual_ec_ms_cm: number;
  target_ph: number;
  actual_ph: number;
  acid_safety_limit_ph: number;
  interlock_tripped: boolean;
  interlock_reason: string | null;
  tanks: BackendFertigationTank[];
}

export interface BackendWeatherTelemetry {
  temperature_c: number;
  temp_min_c?: number | null;
  temp_max_c?: number | null;
  humidity_pct: number;
  wind_speed_ms: number;
  solar_radiation: number;
  elevation_m: number;
  latitude_deg: number;
  day_of_year: number;
  rainfall_mm: number;
}

export interface BackendET0Request {
  temperature_c: number;
  humidity_pct: number;
  wind_speed_ms: number;
  solar_radiation: number;
  elevation_m: number;
  latitude_deg: number;
  day_of_year: number;
  kc: number;
  application_rate_mm_hr: number;
}

export interface BackendET0Result {
  pressure_kpa: number;
  gamma_kpa_c: number;
  e_s_kpa: number;
  e_a_kpa: number;
  vpd_kpa: number;
  delta_kpa_c: number;
  rs_mj_m2_day: number;
  r_ns_mj_m2_day: number;
  r_nl_mj_m2_day: number;
  r_n_mj_m2_day: number;
  et0_mm_day: number;
  etc_mm_day: number;
  kc: number;
  recommended_duration_min: number;
}

export interface BackendFarmSnapshot {
  timestamp: string;
  simulation_time_seconds: number;
  control_mode: FarmMode;
  hydraulic_state: BackendHydraulicState;
  estop_active: boolean;
  pump: BackendPumpState;
  zones: BackendZoneState[];
  valves: Record<string, BackendValveState>;
  fertigation: BackendFertigationSystemState;
  weather: BackendWeatherTelemetry;
  et0: BackendET0Result;
  last_event: string | null;
}

export interface BackendWsTelemetryEnvelope {
  type: 'telemetry' | 'pong' | 'error' | string;
  data?: BackendFarmSnapshot;
  detail?: string;
}

const ZONE_COLOR_MAP: Record<string, string> = {
  'ZONE-A': '#22c55e',
  'ZONE-B': '#38bdf8',
  'ZONE-C': '#f59e0b',
  'ZONE-D': '#a855f7',
};

const TANK_CHEMICAL_MAP: Record<string, FertigationTank['chemicalType']> = {
  'TANK-EC-1': 'NPK_MACRO',
  'TANK-EC-2': 'CALCIUM_MICRO',
  'TANK-PH-1': 'ACID_PH_DOWN',
};

export function mapBackendHydraulicState(
  state: BackendHydraulicState,
  dosingActive = false,
): HydraulicState {
  switch (state) {
    case 'IDLE':
      return 'IDLE';
    case 'PREPARING_VALVE':
      return 'OPENING_MAIN_VALVES';
    case 'WAITING_VALVE_ACK':
      return 'OPENING_SUB_VALVES';
    case 'STABILIZING':
      return 'STABILIZING_VALVES';
    case 'DRAINING':
      return 'DRAINING_LINES';
    case 'STARTING_PUMP':
    case 'WAITING_PUMP_ACK':
      return 'RAMPING_PUMP';
    case 'RUNNING':
      return dosingActive ? 'FERTIGATING' : 'IRRIGATING';
    case 'STOPPING_PUMP':
      return 'STOPPING_PUMP';
    case 'WAITING_PUMP_STOP_ACK':
      return 'FLUSHING_LINES';
    case 'CLOSING_VALVE':
    case 'WAITING_VALVE_CLOSE_ACK':
      return 'CLOSING_VALVES';
    case 'FAILED':
      return 'FAULT_LOCKOUT';
    case 'SAFE_STOP':
      return 'SAFE_STOP';
  }
}

export function mapBackendET0Result(dto: BackendET0Result): ET0Result {
  return {
    et0MmDay: Number(dto.et0_mm_day.toFixed(2)),
    etcMmDay: Number(dto.etc_mm_day.toFixed(2)),
    cropCoefficientKc: Number(dto.kc.toFixed(2)),
    vpdKpa: Number(dto.vpd_kpa.toFixed(2)),
    netRadiationMjM2Day: Number(dto.r_n_mj_m2_day.toFixed(2)),
    recommendedIrrigationMin: dto.recommended_duration_min,
  };
}

export function mapFrontendET0RequestToBackend(req: ET0ComputeRequest): BackendET0Request {
  return {
    temperature_c: req.weather.temperatureC,
    humidity_pct: req.weather.relativeHumidityPct,
    wind_speed_ms: req.weather.windSpeedMs,
    solar_radiation: req.weather.solarRadiationMjM2Day,
    elevation_m: req.weather.elevationM,
    latitude_deg: req.weather.latitudeDeg,
    day_of_year: 172,
    kc: req.kc,
    application_rate_mm_hr: req.applicationRateMmHr ?? 8.5,
  };
}

export function mapBackendSnapshotToFrontend(
  dto: BackendFarmSnapshot,
  simulationRunning = true,
): FarmSnapshot {
  const activeZone = dto.zones.find((z) => z.is_irrigating) ?? null;
  const activeZoneId = activeZone ? (activeZone.zone_id as ZoneId) : null;

  const zoneFlowById = new Map<string, number>();
  for (const z of dto.zones) {
    zoneFlowById.set(z.zone_id, z.flow_lpm);
  }

  const allValves = Object.values(dto.valves);
  const mainValves: ValveState[] = allValves
    .filter((v) => v.kind === 'MAIN')
    .map((v) => ({
      id: v.valve_id,
      label: `Main Manifold ${v.zone_id}`,
      kind: 'MAIN',
      status: v.status,
      flowLpm: v.status === 'OPEN' ? (zoneFlowById.get(v.zone_id) ?? 0) : 0,
      zoneId: (v.zone_id as ZoneId) ?? null,
    }));

  const subValves: ValveState[] = allValves
    .filter((v) => v.kind === 'SUB')
    .map((v) => {
      const parentZone = dto.zones.find((z) => z.zone_id === v.zone_id);
      const subCount = parentZone?.sub_valve_ids.length ?? 1;
      const perSubFlow =
        v.status === 'OPEN' && parentZone
          ? Number((parentZone.flow_lpm / Math.max(1, subCount)).toFixed(1))
          : 0;
      return {
        id: v.valve_id,
        label: `Lateral ${v.valve_id}`,
        kind: 'SUB',
        status: v.status,
        flowLpm: perSubFlow,
        zoneId: (v.zone_id as ZoneId) ?? null,
      };
    });

  const zones: ZoneState[] = dto.zones.map((z) => ({
    id: z.zone_id as ZoneId,
    name: z.name,
    cropType: z.crop_type,
    kc: z.kc,
    areaHectares: z.area_hectares,
    soilMoisturePct: Number(z.moisture_pct.toFixed(2)),
    targetMoisturePct: Number(z.effective_high_threshold.toFixed(1)),
    ecMsCm: Number(dto.fertigation.actual_ec_ms_cm.toFixed(2)),
    ph: Number(dto.fertigation.actual_ph.toFixed(2)),
    isIrrigating: z.is_irrigating,
    flowRateLpm: Number(z.flow_lpm.toFixed(1)),
    pressureBar: z.is_irrigating ? Number(dto.pump.pressure_bar.toFixed(2)) : 0,
    mainValveId: z.main_valve_id,
    subValveIds: [...z.sub_valve_ids],
    colorHex: ZONE_COLOR_MAP[z.zone_id] ?? '#22c55e',
  }));

  const tanks: FertigationTank[] = dto.fertigation.tanks.map((t) => ({
    id: t.tank_id as TankId,
    label: t.label,
    chemicalType: TANK_CHEMICAL_MAP[t.tank_id] ?? 'NPK_MACRO',
    levelPct: Number(t.level_pct.toFixed(1)),
    volumeLiters: Number(t.level_liters.toFixed(1)),
    capacityLiters: t.capacity_liters,
    dosingRateMlMin: Math.round((t.dosing_rate_lph * 1000) / 60),
    lowLevelAlarm: t.status !== 'OK',
  }));

  const solarMj =
    dto.weather.solar_radiation > 45
      ? dto.et0.rs_mj_m2_day
      : dto.weather.solar_radiation;

  const hydraulicState = mapBackendHydraulicState(
    dto.hydraulic_state,
    dto.fertigation.dosing_active,
  );

  const activeFaultReason = dto.fertigation.interlock_reason
    ? dto.fertigation.interlock_reason
    : dto.estop_active
      ? dto.last_event ?? 'Emergency Stop (E-STOP) active'
      : dto.hydraulic_state === 'FAILED'
        ? dto.last_event ?? 'Hydraulic safety fault'
        : null;

  return {
    timestamp: dto.timestamp,
    tickCount: Math.round(dto.simulation_time_seconds),
    connectedMode: 'LIVE_API',
    simulationRunning,
    mode: dto.control_mode,
    hydraulicState,
    activeZoneId,
    activeRecipe: dto.fertigation.active_recipe,
    targetEcMsCm: dto.fertigation.target_ec_ms_cm,
    targetPh: dto.fertigation.target_ph,
    pump: {
      running: dto.pump.is_running,
      frequencyHz: Number(dto.pump.frequency_hz.toFixed(1)),
      targetFrequencyHz: dto.pump.frequency_hz > 0 ? dto.pump.frequency_hz : 50.0,
      pressureBar: Number(dto.pump.pressure_bar.toFixed(2)),
      flowLpm: Number(dto.pump.flow_lpm.toFixed(1)),
      powerKw: Number(dto.pump.power_kw.toFixed(2)),
      vfdTemperatureC: Number((34.0 + dto.pump.power_kw * 1.1).toFixed(1)),
    },
    mainValves,
    subValves,
    zones,
    tanks,
    weather: {
      temperatureC: dto.weather.temperature_c,
      relativeHumidityPct: dto.weather.humidity_pct,
      windSpeedMs: dto.weather.wind_speed_ms,
      solarRadiationMjM2Day: Number(solarMj.toFixed(2)),
      atmosphericPressureKpa: dto.et0.pressure_kpa,
      elevationM: dto.weather.elevation_m,
      latitudeDeg: dto.weather.latitude_deg,
    },
    safety: {
      valveBeforePumpOk: dto.hydraulic_state !== 'FAILED',
      drainageStabilizedOk: dto.hydraulic_state !== 'DRAINING',
      acidPhSafeOk:
        dto.fertigation.actual_ph >= dto.fertigation.acid_safety_limit_ph &&
        !dto.fertigation.interlock_tripped,
      pressureWithinLimitsOk: dto.pump.pressure_bar <= 6.0,
      tankLevelsOk: dto.fertigation.tanks.every((t) => t.status === 'OK'),
      estopActive: dto.estop_active,
      activeFaultReason,
    },
    et0: mapBackendET0Result(dto.et0),
  };
}

export function parseBackendWsTelemetry(rawData: string): FarmSnapshot | null {
  try {
    const parsed = JSON.parse(rawData) as BackendWsTelemetryEnvelope | FarmSnapshot;
    if ('type' in parsed && parsed.type === 'telemetry' && parsed.data) {
      return mapBackendSnapshotToFrontend(parsed.data);
    }
    if ('hydraulic_state' in parsed && 'pump' in parsed) {
      return mapBackendSnapshotToFrontend(parsed as unknown as BackendFarmSnapshot);
    }
    return null;
  } catch {
    return null;
  }
}
