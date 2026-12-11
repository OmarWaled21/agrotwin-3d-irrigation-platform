import { describe, expect, it } from 'vitest';
import {
  atmosphericPressureFromElevation,
  calculatePenmanMonteithET0,
  psychrometricConstant,
  saturationVaporPressureKpa,
  vaporPressureSlope,
} from '@/utils/penmanMonteith';
import { FarmSimulator } from '@/services/farmSimulator';
import type { WeatherTelemetry } from '@/types/farm';

const BASE_WEATHER: WeatherTelemetry = {
  temperatureC: 28,
  relativeHumidityPct: 45,
  windSpeedMs: 2.2,
  solarRadiationMjM2Day: 22.5,
  atmosphericPressureKpa: 101.3,
  elevationM: 20,
  latitudeDeg: 30,
};

describe('FAO-56 Penman-Monteith calculations', () => {
  it('computes saturation vapor pressure and slope accurately', () => {
    const es20 = saturationVaporPressureKpa(20);
    expect(es20).toBeCloseTo(2.338, 2);

    const delta20 = vaporPressureSlope(20);
    expect(delta20).toBeCloseTo(0.145, 2);
  });

  it('computes elevation atmospheric pressure and psychrometric constant', () => {
    const pSea = atmosphericPressureFromElevation(0);
    expect(pSea).toBeCloseTo(101.3, 1);

    const pHigh = atmosphericPressureFromElevation(1000);
    expect(pHigh).toBeLessThan(pSea);

    const gamma = psychrometricConstant(101.3);
    expect(gamma).toBeCloseTo(0.0674, 3);
  });

  it('increases ET0 with higher temperature, wind, and solar radiation and decreases with humidity', () => {
    const base = calculatePenmanMonteithET0(BASE_WEATHER, 1.0);
    expect(base.et0MmDay).toBeGreaterThan(3.5);
    expect(base.et0MmDay).toBeLessThan(9.0);

    const hotter = calculatePenmanMonteithET0({ ...BASE_WEATHER, temperatureC: 36 }, 1.0);
    expect(hotter.et0MmDay).toBeGreaterThan(base.et0MmDay);

    const humid = calculatePenmanMonteithET0({ ...BASE_WEATHER, relativeHumidityPct: 85 }, 1.0);
    expect(humid.et0MmDay).toBeLessThan(base.et0MmDay);

    const windy = calculatePenmanMonteithET0({ ...BASE_WEATHER, windSpeedMs: 5.0 }, 1.0);
    expect(windy.et0MmDay).toBeGreaterThan(base.et0MmDay);
  });

  it('scales ETc and recommended irrigation duration with crop coefficient Kc', () => {
    const lowKc = calculatePenmanMonteithET0(BASE_WEATHER, 0.7);
    const highKc = calculatePenmanMonteithET0(BASE_WEATHER, 1.2);

    expect(highKc.etcMmDay).toBeGreaterThan(lowKc.etcMmDay);
    expect(highKc.recommendedIrrigationMin).toBeGreaterThan(lowKc.recommendedIrrigationMin);
  });
});

describe('FarmSimulator 14-state Safety FSM & fallback physics', () => {
  it('progresses deterministically from IDLE through valve-before-pump sequence to FERTIGATING and back to IDLE', () => {
    const sim = new FarmSimulator();
    expect(sim.getSnapshot().hydraulicState).toBe('IDLE');

    let snap = sim.startIrrigation('ZONE-A');
    expect(snap.hydraulicState).toBe('PRE_CHECK');
    expect(snap.activeZoneId).toBe('ZONE-A');

    snap = sim.step();
    expect(snap.hydraulicState).toBe('OPENING_MAIN_VALVES');

    snap = sim.step();
    expect(snap.hydraulicState).toBe('OPENING_SUB_VALVES');
    expect(snap.mainValves.find((v) => v.id === 'MV-01')?.status).toBe('OPEN');

    snap = sim.step();
    expect(snap.hydraulicState).toBe('STABILIZING_VALVES');

    snap = sim.step();
    expect(snap.hydraulicState).toBe('RAMPING_PUMP');
    expect(snap.safety.valveBeforePumpOk).toBe(true);
    expect(snap.pump.running).toBe(true);

    // Ramp up to IRRIGATING then FERTIGATING
    for (let i = 0; i < 6; i++) {
      snap = sim.step();
    }
    expect(['IRRIGATING', 'FERTIGATING']).toContain(snap.hydraulicState);
    expect(snap.pump.flowLpm).toBeGreaterThan(60);
    expect(snap.pump.pressureBar).toBeGreaterThan(2.0);

    // Stop sequence: FLUSHING_LINES -> STOPPING_PUMP -> DRAINING_LINES -> CLOSING_VALVES -> IDLE
    snap = sim.stopIrrigation();
    expect(snap.hydraulicState).toBe('FLUSHING_LINES');

    for (let i = 0; i < 5; i++) {
      snap = sim.step();
    }
    expect(snap.hydraulicState).toBe('IDLE');
    expect(snap.pump.running).toBe(false);
    expect(snap.activeZoneId).toBeNull();
  });

  it('enforces E-STOP SAFE_STOP lockout until explicit safety reset', () => {
    const sim = new FarmSimulator();
    sim.startIrrigation('ZONE-B');
    for (let i = 0; i < 6; i++) sim.step();

    let snap = sim.triggerEStop();
    expect(snap.hydraulicState).toBe('SAFE_STOP');
    expect(snap.safety.estopActive).toBe(true);
    expect(snap.pump.running).toBe(false);
    expect(snap.pump.pressureBar).toBe(0);

    // Attempting to start irrigation while E-STOP active must stay SAFE_STOP
    snap = sim.startIrrigation('ZONE-A');
    expect(snap.hydraulicState).toBe('SAFE_STOP');
    expect(snap.activeZoneId).toBeNull();

    // Reset safety restores IDLE
    snap = sim.resetSafety();
    expect(snap.hydraulicState).toBe('IDLE');
    expect(snap.safety.estopActive).toBe(false);
  });

  it('automatically schedules lowest moisture zone in AUTO_SMART mode', () => {
    const sim = new FarmSimulator();
    sim.setMode('AUTO_SMART');
    const snap = sim.step();
    // ZONE-C starts at 41.5% (lowest vs 70% target)
    expect(snap.activeZoneId).toBe('ZONE-C');
    expect(snap.hydraulicState).toBe('OPENING_MAIN_VALVES');
  });
});
