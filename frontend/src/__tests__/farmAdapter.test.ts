import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  mapBackendET0Result,
  mapBackendHydraulicState,
  mapBackendSnapshotToFrontend,
  mapFrontendET0RequestToBackend,
  parseBackendWsTelemetry,
  type BackendET0Result,
  type BackendFarmSnapshot,
} from '@/services/farmAdapter';
import { createFarmApiClient } from '@/services/farmApi';

function createSampleBackendSnapshot(
  overrides?: Partial<BackendFarmSnapshot>,
): BackendFarmSnapshot {
  return {
    timestamp: '2026-12-10T19:50:00Z',
    simulation_time_seconds: 12,
    control_mode: 'MANUAL',
    hydraulic_state: 'RUNNING',
    estop_active: false,
    pump: {
      pump_id: 'PUMP-01',
      is_running: true,
      rated_power_kw: 15.0,
      max_rpm: 3000,
      rpm: 2700,
      frequency_hz: 45.0,
      power_kw: 11.2,
      flow_lpm: 84.5,
      pressure_bar: 2.75,
      ack_running: true,
      ack_stopped: false,
    },
    zones: [
      {
        zone_id: 'ZONE-A',
        name: 'Zone A - Open Crops',
        crop_type: 'Open Crops',
        soil_type: 'CLAY',
        area_hectares: 4.2,
        kc: 1.05,
        moisture_pct: 52.4,
        moisture_low_threshold: 45.0,
        moisture_high_threshold: 70.0,
        et0_adjustment_pct: 2.0,
        effective_low_threshold: 47.0,
        effective_high_threshold: 72.0,
        main_valve_id: 'MV-01',
        sub_valve_ids: ['SV-01', 'SV-02', 'SV-03'],
        is_irrigating: true,
        hydraulic_state: 'RUNNING',
        flow_lpm: 84.5,
        target_duration_min: 35,
        elapsed_seconds: 12,
        fertigation_enabled: true,
      },
      {
        zone_id: 'ZONE-B',
        name: 'Zone B - Tomatoes',
        crop_type: 'Tomatoes',
        soil_type: 'SANDY',
        area_hectares: 2.5,
        kc: 1.15,
        moisture_pct: 48.0,
        moisture_low_threshold: 42.0,
        moisture_high_threshold: 68.0,
        et0_adjustment_pct: 2.0,
        effective_low_threshold: 44.0,
        effective_high_threshold: 70.0,
        main_valve_id: 'MV-02',
        sub_valve_ids: ['SV-04', 'SV-05'],
        is_irrigating: false,
        hydraulic_state: 'IDLE',
        flow_lpm: 0,
        target_duration_min: 30,
        elapsed_seconds: 0,
        fertigation_enabled: false,
      },
    ],
    valves: {
      'MV-01': { valve_id: 'MV-01', kind: 'MAIN', zone_id: 'ZONE-A', status: 'OPEN', ack_received: true },
      'SV-01': { valve_id: 'SV-01', kind: 'SUB', zone_id: 'ZONE-A', status: 'OPEN', ack_received: true },
      'SV-02': { valve_id: 'SV-02', kind: 'SUB', zone_id: 'ZONE-A', status: 'OPEN', ack_received: true },
      'SV-03': { valve_id: 'SV-03', kind: 'SUB', zone_id: 'ZONE-A', status: 'OPEN', ack_received: true },
      'MV-02': { valve_id: 'MV-02', kind: 'MAIN', zone_id: 'ZONE-B', status: 'CLOSED', ack_received: true },
      'SV-04': { valve_id: 'SV-04', kind: 'SUB', zone_id: 'ZONE-B', status: 'CLOSED', ack_received: true },
      'SV-05': { valve_id: 'SV-05', kind: 'SUB', zone_id: 'ZONE-B', status: 'CLOSED', ack_received: true },
    },
    fertigation: {
      active_recipe: 'Balanced',
      dosing_active: true,
      target_ec_ms_cm: 1.8,
      actual_ec_ms_cm: 1.79,
      target_ph: 6.2,
      actual_ph: 6.15,
      acid_safety_limit_ph: 5.0,
      interlock_tripped: false,
      interlock_reason: null,
      tanks: [
        {
          tank_id: 'TANK-EC-1',
          label: 'Macro NPK Stock',
          chemical: 'NPK 20-20-20',
          capacity_liters: 500,
          level_liters: 400,
          level_pct: 80.0,
          status: 'OK',
          dosing_rate_lph: 4.0,
        },
        {
          tank_id: 'TANK-EC-2',
          label: 'Calcium Nitrate',
          chemical: 'Ca(NO3)2',
          capacity_liters: 500,
          level_liters: 350,
          level_pct: 70.0,
          status: 'OK',
          dosing_rate_lph: 3.0,
        },
        {
          tank_id: 'TANK-PH-1',
          label: 'Nitric Acid',
          chemical: 'HNO3',
          capacity_liters: 200,
          level_liters: 120,
          level_pct: 60.0,
          status: 'OK',
          dosing_rate_lph: 1.2,
        },
      ],
    },
    weather: {
      temperature_c: 29.0,
      humidity_pct: 44.0,
      wind_speed_ms: 2.4,
      solar_radiation: 580.0,
      elevation_m: 120.0,
      latitude_deg: 30.0,
      day_of_year: 172,
      rainfall_mm: 0.0,
    },
    et0: {
      pressure_kpa: 99.9,
      gamma_kpa_c: 0.066,
      e_s_kpa: 4.0,
      e_a_kpa: 1.76,
      vpd_kpa: 2.24,
      delta_kpa_c: 0.23,
      rs_mj_m2_day: 21.5,
      r_ns_mj_m2_day: 16.55,
      r_nl_mj_m2_day: 4.2,
      r_n_mj_m2_day: 12.35,
      et0_mm_day: 5.42,
      etc_mm_day: 5.69,
      kc: 1.05,
      recommended_duration_min: 43,
    },
    last_event: 'Zone ZONE-A running',
    ...overrides,
  };
}

describe('farmAdapter snake_case <-> camelCase mapping', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('maps BackendFarmSnapshot to frontend FarmSnapshot accurately', () => {
    const backend = createSampleBackendSnapshot();
    const mapped = mapBackendSnapshotToFrontend(backend);

    expect(mapped.connectedMode).toBe('LIVE_API');
    expect(mapped.tickCount).toBe(12);
    expect(mapped.mode).toBe('MANUAL');
    expect(mapped.hydraulicState).toBe('FERTIGATING');
    expect(mapped.activeZoneId).toBe('ZONE-A');
    expect(mapped.pump.running).toBe(true);
    expect(mapped.pump.frequencyHz).toBe(45.0);
    expect(mapped.pump.pressureBar).toBe(2.75);
    expect(mapped.pump.flowLpm).toBe(84.5);

    expect(mapped.mainValves).toHaveLength(2);
    expect(mapped.subValves).toHaveLength(5);
    expect(mapped.zones[0].id).toBe('ZONE-A');
    expect(mapped.zones[0].soilMoisturePct).toBe(52.4);
    expect(mapped.zones[0].targetMoisturePct).toBe(72.0);
    expect(mapped.tanks[0].id).toBe('TANK-EC-1');
    expect(mapped.tanks[0].dosingRateMlMin).toBe(67);
    expect(mapped.weather.solarRadiationMjM2Day).toBe(21.5);
    expect(mapped.et0.et0MmDay).toBe(5.42);
    expect(mapped.et0.recommendedIrrigationMin).toBe(43);
  });

  it('maps all 14 backend hydraulic states cleanly', () => {
    expect(mapBackendHydraulicState('IDLE')).toBe('IDLE');
    expect(mapBackendHydraulicState('PREPARING_VALVE')).toBe('OPENING_MAIN_VALVES');
    expect(mapBackendHydraulicState('WAITING_VALVE_ACK')).toBe('OPENING_SUB_VALVES');
    expect(mapBackendHydraulicState('STABILIZING')).toBe('STABILIZING_VALVES');
    expect(mapBackendHydraulicState('DRAINING')).toBe('DRAINING_LINES');
    expect(mapBackendHydraulicState('STARTING_PUMP')).toBe('RAMPING_PUMP');
    expect(mapBackendHydraulicState('WAITING_PUMP_ACK')).toBe('RAMPING_PUMP');
    expect(mapBackendHydraulicState('RUNNING', false)).toBe('IRRIGATING');
    expect(mapBackendHydraulicState('RUNNING', true)).toBe('FERTIGATING');
    expect(mapBackendHydraulicState('STOPPING_PUMP')).toBe('STOPPING_PUMP');
    expect(mapBackendHydraulicState('WAITING_PUMP_STOP_ACK')).toBe('FLUSHING_LINES');
    expect(mapBackendHydraulicState('CLOSING_VALVE')).toBe('CLOSING_VALVES');
    expect(mapBackendHydraulicState('WAITING_VALVE_CLOSE_ACK')).toBe('CLOSING_VALVES');
    expect(mapBackendHydraulicState('FAILED')).toBe('FAULT_LOCKOUT');
    expect(mapBackendHydraulicState('SAFE_STOP')).toBe('SAFE_STOP');
  });

  it('parses /ws/telemetry envelopes and ignores pong/error frames', () => {
    const backend = createSampleBackendSnapshot({ hydraulic_state: 'SAFE_STOP', estop_active: true });
    const parsed = parseBackendWsTelemetry(JSON.stringify({ type: 'telemetry', data: backend }));
    expect(parsed).not.toBeNull();
    expect(parsed?.hydraulicState).toBe('SAFE_STOP');
    expect(parsed?.safety.estopActive).toBe(true);

    expect(parseBackendWsTelemetry(JSON.stringify({ type: 'pong' }))).toBeNull();
    expect(parseBackendWsTelemetry('not-json')).toBeNull();
  });

  it('maps ET0 requests and responses between frontend and FastAPI', () => {
    const req = mapFrontendET0RequestToBackend({
      weather: {
        temperatureC: 30,
        relativeHumidityPct: 40,
        windSpeedMs: 2.5,
        solarRadiationMjM2Day: 24,
        atmosphericPressureKpa: 101,
        elevationM: 50,
        latitudeDeg: 30,
      },
      kc: 1.15,
      applicationRateMmHr: 9.0,
    });
    expect(req.temperature_c).toBe(30);
    expect(req.humidity_pct).toBe(40);
    expect(req.application_rate_mm_hr).toBe(9.0);

    const dto: BackendET0Result = {
      pressure_kpa: 100.7,
      gamma_kpa_c: 0.067,
      e_s_kpa: 4.24,
      e_a_kpa: 1.7,
      vpd_kpa: 2.54,
      delta_kpa_c: 0.24,
      rs_mj_m2_day: 24,
      r_ns_mj_m2_day: 18.48,
      r_nl_mj_m2_day: 4.1,
      r_n_mj_m2_day: 14.38,
      et0_mm_day: 6.12,
      etc_mm_day: 7.04,
      kc: 1.15,
      recommended_duration_min: 47,
    };
    const mapped = mapBackendET0Result(dto);
    expect(mapped.et0MmDay).toBe(6.12);
    expect(mapped.etcMmDay).toBe(7.04);
    expect(mapped.recommendedIrrigationMin).toBe(47);
  });

  it('calls exact FastAPI routes and falls back to offline simulator on network error', async () => {
    const backendSnapshot = createSampleBackendSnapshot();
    const fetchMock = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url.endsWith('/api/farm/et0')) {
        return new Response(JSON.stringify(backendSnapshot.et0), { status: 200 });
      }
      return new Response(JSON.stringify(backendSnapshot), { status: 200 });
    });
    vi.stubGlobal('fetch', fetchMock);

    const client = createFarmApiClient({
      baseUrl: 'http://localhost:8000',
      preferOffline: false,
    });

    await client.getSnapshot();
    expect(fetchMock).toHaveBeenLastCalledWith(
      'http://localhost:8000/api/farm/state',
      expect.any(Object),
    );
    expect(client.getWebSocketUrl()).toBe('ws://localhost:8000/ws/telemetry');

    await client.startIrrigation('ZONE-A');
    expect(fetchMock).toHaveBeenLastCalledWith(
      'http://localhost:8000/api/farm/zones/ZONE-A/irrigate',
      expect.objectContaining({ method: 'POST' }),
    );

    await client.stopIrrigation();
    expect(fetchMock).toHaveBeenLastCalledWith(
      'http://localhost:8000/api/farm/zones/ZONE-A/stop',
      expect.objectContaining({ method: 'POST' }),
    );

    await client.triggerEStop();
    expect(fetchMock).toHaveBeenLastCalledWith(
      'http://localhost:8000/api/farm/estop',
      expect.objectContaining({ method: 'POST' }),
    );

    await client.resetSafety();
    expect(fetchMock).toHaveBeenLastCalledWith(
      'http://localhost:8000/api/farm/estop/reset',
      expect.objectContaining({ method: 'POST' }),
    );

    await client.setMode('AUTO_SMART');
    expect(fetchMock).toHaveBeenLastCalledWith(
      'http://localhost:8000/api/farm/mode',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ mode: 'AUTO_SMART' }) }),
    );

    await client.setRecipe('Fruiting');
    expect(fetchMock).toHaveBeenLastCalledWith(
      'http://localhost:8000/api/farm/fertigation/recipe',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ recipe: 'Fruiting' }) }),
    );

    await client.stepSimulation(2.0);
    expect(fetchMock).toHaveBeenLastCalledWith(
      'http://localhost:8000/api/farm/simulation/tick',
      expect.objectContaining({ method: 'POST', body: JSON.stringify({ seconds: 2.0 }) }),
    );

    await client.computeET0({
      weather: {
        temperatureC: 29,
        relativeHumidityPct: 44,
        windSpeedMs: 2.4,
        solarRadiationMjM2Day: 21.5,
        atmosphericPressureKpa: 99.9,
        elevationM: 120,
        latitudeDeg: 30,
      },
      kc: 1.05,
    });
    expect(fetchMock).toHaveBeenLastCalledWith(
      'http://localhost:8000/api/farm/et0',
      expect.objectContaining({ method: 'POST' }),
    );

    // Network outage falls back smoothly to offline simulator
    fetchMock.mockRejectedValueOnce(new Error('ECONNREFUSED'));
    const fallbackSnap = await client.getSnapshot();
    expect(fallbackSnap.connectedMode).toBe('OFFLINE_SIM');
  });
});
