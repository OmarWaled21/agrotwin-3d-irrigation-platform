import type {
  ET0ComputeRequest,
  ET0Result,
  FarmMode,
  FarmSnapshot,
  FertigationRecipe,
  TankId,
  WeatherTelemetry,
  ZoneId,
} from '@/types/farm';
import { calculatePenmanMonteithET0 } from '@/utils/penmanMonteith';
import {
  mapBackendET0Result,
  mapBackendSnapshotToFrontend,
  mapFrontendET0RequestToBackend,
  parseBackendWsTelemetry,
  type BackendET0Result,
  type BackendFarmSnapshot,
} from './farmAdapter';
import { FarmSimulator } from './farmSimulator';

export interface IFarmTwinClient {
  getSnapshot(): Promise<FarmSnapshot>;
  stepSimulation(seconds?: number): Promise<FarmSnapshot>;
  startIrrigation(zoneId: ZoneId): Promise<FarmSnapshot>;
  stopIrrigation(zoneId?: ZoneId): Promise<FarmSnapshot>;
  triggerEStop(): Promise<FarmSnapshot>;
  resetSafety(): Promise<FarmSnapshot>;
  setMode(mode: FarmMode): Promise<FarmSnapshot>;
  setRecipe(recipe: FertigationRecipe): Promise<FarmSnapshot>;
  setSimulationRunning(running: boolean): Promise<FarmSnapshot>;
  refillTank(tankId: TankId): Promise<FarmSnapshot>;
  updateWeather(weather: Partial<WeatherTelemetry>, kc?: number): Promise<FarmSnapshot>;
  computeET0(req: ET0ComputeRequest): Promise<ET0Result>;
  getWebSocketUrl(): string | null;
  parseWebSocketMessage?(rawData: string): FarmSnapshot | null;
}

class BackendCommandError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'BackendCommandError';
  }
}

const DEFAULT_API_BASE = 'http://localhost:8000';
const API_TIMEOUT_MS = 1200;

export class HybridFarmApiClient implements IFarmTwinClient {
  private readonly baseUrl: string;
  private readonly simulator: FarmSimulator;
  private readonly preferOffline: boolean;
  private backendReachable = false;
  private lastActiveZoneId: ZoneId | null = null;
  private simulationRunning = true;

  constructor(options?: { baseUrl?: string; simulator?: FarmSimulator; preferOffline?: boolean }) {
    this.baseUrl = (options?.baseUrl ?? process.env.NEXT_PUBLIC_API_URL ?? DEFAULT_API_BASE).replace(/\/$/, '');
    this.simulator = options?.simulator ?? new FarmSimulator();
    this.preferOffline =
      options?.preferOffline ??
      (typeof window === 'undefined' || process.env.NODE_ENV === 'test');
  }

  getWebSocketUrl(): string | null {
    if (this.preferOffline || !this.backendReachable) return null;
    const wsBase = this.baseUrl.replace(/^http/i, 'ws');
    return `${wsBase}/ws/telemetry`;
  }

  parseWebSocketMessage(rawData: string): FarmSnapshot | null {
    const mapped = parseBackendWsTelemetry(rawData);
    if (mapped) {
      this.lastActiveZoneId = mapped.activeZoneId;
      return { ...mapped, simulationRunning: this.simulationRunning };
    }
    return null;
  }

  private async requestJson<T>(path: string, init?: RequestInit): Promise<T | null> {
    if (this.preferOffline || typeof fetch === 'undefined') {
      return null;
    }

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), API_TIMEOUT_MS) : null;

    try {
      const response = await fetch(`${this.baseUrl}${path}`, {
        ...init,
        headers: {
          'Content-Type': 'application/json',
          ...(init?.headers ?? {}),
        },
        signal: controller?.signal,
      });

      if (response.status >= 400 && response.status < 500) {
        this.backendReachable = true;
        let detail = `Backend rejected command (${response.status})`;
        try {
          const errBody = (await response.json()) as { detail?: string };
          if (errBody.detail) detail = errBody.detail;
        } catch {
          // Ignore non-JSON error body
        }
        throw new BackendCommandError(detail);
      }

      if (!response.ok) {
        this.backendReachable = false;
        return null;
      }

      this.backendReachable = true;
      return (await response.json()) as T;
    } catch (err) {
      if (err instanceof BackendCommandError) {
        throw err;
      }
      this.backendReachable = false;
      return null;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  private adaptAndTrack(remote: BackendFarmSnapshot): FarmSnapshot {
    const mapped = mapBackendSnapshotToFrontend(remote, this.simulationRunning);
    this.lastActiveZoneId = mapped.activeZoneId;
    return mapped;
  }

  async getSnapshot(): Promise<FarmSnapshot> {
    const remote = await this.requestJson<BackendFarmSnapshot>('/api/farm/state');
    if (remote) {
      return this.adaptAndTrack(remote);
    }
    const local = this.simulator.getSnapshot();
    this.lastActiveZoneId = local.activeZoneId;
    return local;
  }

  async stepSimulation(seconds = 1.0): Promise<FarmSnapshot> {
    const remote = await this.requestJson<BackendFarmSnapshot>('/api/farm/simulation/tick', {
      method: 'POST',
      body: JSON.stringify({ seconds }),
    });
    if (remote) {
      return this.adaptAndTrack(remote);
    }
    const local = this.simulator.step();
    this.lastActiveZoneId = local.activeZoneId;
    return local;
  }

  async startIrrigation(zoneId: ZoneId): Promise<FarmSnapshot> {
    const remote = await this.requestJson<BackendFarmSnapshot>(
      `/api/farm/zones/${encodeURIComponent(zoneId)}/irrigate`,
      {
        method: 'POST',
        body: JSON.stringify({ enable_fertigation: true }),
      },
    );
    if (remote) {
      return this.adaptAndTrack(remote);
    }
    const local = this.simulator.startIrrigation(zoneId);
    this.lastActiveZoneId = local.activeZoneId;
    return local;
  }

  async stopIrrigation(zoneId?: ZoneId): Promise<FarmSnapshot> {
    const targetZone = zoneId ?? this.lastActiveZoneId ?? 'ZONE-A';
    const remote = await this.requestJson<BackendFarmSnapshot>(
      `/api/farm/zones/${encodeURIComponent(targetZone)}/stop`,
      {
        method: 'POST',
        body: JSON.stringify({ simulate_pump_stop_ack_failure: false }),
      },
    );
    if (remote) {
      return this.adaptAndTrack(remote);
    }
    const local = this.simulator.stopIrrigation();
    this.lastActiveZoneId = local.activeZoneId;
    return local;
  }

  async triggerEStop(): Promise<FarmSnapshot> {
    const remote = await this.requestJson<BackendFarmSnapshot>('/api/farm/estop', {
      method: 'POST',
    });
    if (remote) {
      return this.adaptAndTrack(remote);
    }
    const local = this.simulator.triggerEStop();
    this.lastActiveZoneId = local.activeZoneId;
    return local;
  }

  async resetSafety(): Promise<FarmSnapshot> {
    const remote = await this.requestJson<BackendFarmSnapshot>('/api/farm/estop/reset', {
      method: 'POST',
    });
    if (remote) {
      return this.adaptAndTrack(remote);
    }
    const local = this.simulator.resetSafety();
    this.lastActiveZoneId = local.activeZoneId;
    return local;
  }

  async setMode(mode: FarmMode): Promise<FarmSnapshot> {
    const remote = await this.requestJson<BackendFarmSnapshot>('/api/farm/mode', {
      method: 'POST',
      body: JSON.stringify({ mode }),
    });
    if (remote) {
      return this.adaptAndTrack(remote);
    }
    return this.simulator.setMode(mode);
  }

  async setRecipe(recipe: FertigationRecipe): Promise<FarmSnapshot> {
    const remote = await this.requestJson<BackendFarmSnapshot>('/api/farm/fertigation/recipe', {
      method: 'POST',
      body: JSON.stringify({ recipe }),
    });
    if (remote) {
      return this.adaptAndTrack(remote);
    }
    return this.simulator.setRecipe(recipe);
  }

  async setSimulationRunning(running: boolean): Promise<FarmSnapshot> {
    this.simulationRunning = running;
    if (this.backendReachable && !this.preferOffline) {
      const remote = await this.requestJson<BackendFarmSnapshot>('/api/farm/state');
      if (remote) {
        return this.adaptAndTrack(remote);
      }
    }
    return this.simulator.setSimulationRunning(running);
  }

  async refillTank(tankId: TankId): Promise<FarmSnapshot> {
    return this.simulator.refillTank(tankId);
  }

  async updateWeather(weather: Partial<WeatherTelemetry>, kc?: number): Promise<FarmSnapshot> {
    const updatedLocal = this.simulator.updateWeather(weather, kc);
    if (this.backendReachable && !this.preferOffline) {
      try {
        const et0 = await this.computeET0({
          weather: updatedLocal.weather,
          kc: kc ?? updatedLocal.et0.cropCoefficientKc,
        });
        const remote = await this.getSnapshot();
        return {
          ...remote,
          weather: updatedLocal.weather,
          et0,
        };
      } catch {
        // Fall back cleanly if backend ET0 rejects out-of-range input
      }
    }
    return updatedLocal;
  }

  async computeET0(req: ET0ComputeRequest): Promise<ET0Result> {
    const remote = await this.requestJson<BackendET0Result>('/api/farm/et0', {
      method: 'POST',
      body: JSON.stringify(mapFrontendET0RequestToBackend(req)),
    });
    if (remote) {
      return mapBackendET0Result(remote);
    }
    return calculatePenmanMonteithET0(req.weather, req.kc, req.applicationRateMmHr);
  }
}

export function createFarmApiClient(options?: {
  baseUrl?: string;
  simulator?: FarmSimulator;
  preferOffline?: boolean;
}): IFarmTwinClient {
  return new HybridFarmApiClient(options);
}
