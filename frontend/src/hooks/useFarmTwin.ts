'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
import { createFarmApiClient, type IFarmTwinClient } from '@/services/farmApi';
import { parseBackendWsTelemetry } from '@/services/farmAdapter';
import { createInitialSnapshot } from '@/services/farmSimulator';

export interface UseFarmTwinReturn {
  snapshot: FarmSnapshot;
  isBusy: boolean;
  lastError: string | null;
  irrigateZone: (zoneId: ZoneId) => Promise<void>;
  stopIrrigation: () => Promise<void>;
  triggerEStop: () => Promise<void>;
  resetSafety: () => Promise<void>;
  changeMode: (mode: FarmMode) => Promise<void>;
  changeRecipe: (recipe: FertigationRecipe) => Promise<void>;
  toggleSimulation: () => Promise<void>;
  stepOnce: () => Promise<void>;
  refillTank: (tankId: TankId) => Promise<void>;
  updateWeather: (weather: Partial<WeatherTelemetry>, kc?: number) => Promise<void>;
  computeET0: (req: ET0ComputeRequest) => Promise<ET0Result>;
}

export function useFarmTwin(injectedClient?: IFarmTwinClient): UseFarmTwinReturn {
  const client = useMemo(
    () => injectedClient ?? createFarmApiClient(),
    [injectedClient],
  );
  const [snapshot, setSnapshot] = useState<FarmSnapshot>(() => createInitialSnapshot());
  const [isBusy, setIsBusy] = useState(false);
  const [lastError, setLastError] = useState<string | null>(null);
  const simRunningRef = useRef(snapshot.simulationRunning);

  useEffect(() => {
    simRunningRef.current = snapshot.simulationRunning;
  }, [snapshot.simulationRunning]);

  // Initial sync & optional WebSocket upgrade
  useEffect(() => {
    let active = true;
    let ws: WebSocket | null = null;

    client
      .getSnapshot()
      .then((initial) => {
        if (!active) return;
        setSnapshot(initial);
        const wsUrl = client.getWebSocketUrl();
        if (wsUrl && typeof WebSocket !== 'undefined') {
          try {
            ws = new WebSocket(wsUrl);
            ws.onmessage = (event) => {
              if (!active) return;
              const raw = String(event.data);
              const adapted = client.parseWebSocketMessage
                ? client.parseWebSocketMessage(raw)
                : parseBackendWsTelemetry(raw);
              if (adapted) {
                setSnapshot({
                  ...adapted,
                  connectedMode: 'LIVE_API',
                  simulationRunning: simRunningRef.current,
                });
              }
            };
          } catch {
            // Fall back silently to polling/local simulator
          }
        }
      })
      .catch((err: unknown) => {
        if (!active) return;
        setLastError(err instanceof Error ? err.message : 'Telemetry sync failed');
      });

    return () => {
      active = false;
      if (ws) {
        ws.close();
      }
    };
  }, [client]);

  // Simulation tick loop
  useEffect(() => {
    const interval = setInterval(() => {
      if (!simRunningRef.current) return;
      client
        .stepSimulation()
        .then((next) => {
          setSnapshot((prev) => ({
            ...next,
            simulationRunning: prev.simulationRunning,
          }));
        })
        .catch(() => {
          // Keep last valid snapshot on transient error
        });
    }, 1200);

    return () => clearInterval(interval);
  }, [client]);

  const runAction = useCallback(async (action: () => Promise<FarmSnapshot>) => {
    setIsBusy(true);
    setLastError(null);
    try {
      const next = await action();
      setSnapshot(next);
    } catch (err: unknown) {
      setLastError(err instanceof Error ? err.message : 'Command failed');
    } finally {
      setIsBusy(false);
    }
  }, []);

  const irrigateZone = useCallback(
    (zoneId: ZoneId) => runAction(() => client.startIrrigation(zoneId)),
    [client, runAction],
  );

  const stopIrrigation = useCallback(
    () => runAction(() => client.stopIrrigation()),
    [client, runAction],
  );

  const triggerEStop = useCallback(
    () => runAction(() => client.triggerEStop()),
    [client, runAction],
  );

  const resetSafety = useCallback(
    () => runAction(() => client.resetSafety()),
    [client, runAction],
  );

  const changeMode = useCallback(
    (mode: FarmMode) => runAction(() => client.setMode(mode)),
    [client, runAction],
  );

  const changeRecipe = useCallback(
    (recipe: FertigationRecipe) => runAction(() => client.setRecipe(recipe)),
    [client, runAction],
  );

  const toggleSimulation = useCallback(async () => {
    const nextRunning = !simRunningRef.current;
    simRunningRef.current = nextRunning;
    const next = await client.setSimulationRunning(nextRunning);
    setSnapshot({ ...next, simulationRunning: nextRunning });
  }, [client]);

  const stepOnce = useCallback(
    () => runAction(() => client.stepSimulation()),
    [client, runAction],
  );

  const refillTank = useCallback(
    (tankId: TankId) => runAction(() => client.refillTank(tankId)),
    [client, runAction],
  );

  const updateWeather = useCallback(
    (weather: Partial<WeatherTelemetry>, kc?: number) =>
      runAction(() => client.updateWeather(weather, kc)),
    [client, runAction],
  );

  const computeET0 = useCallback(
    (req: ET0ComputeRequest) => client.computeET0(req),
    [client],
  );

  return {
    snapshot,
    isBusy,
    lastError,
    irrigateZone,
    stopIrrigation,
    triggerEStop,
    resetSafety,
    changeMode,
    changeRecipe,
    toggleSimulation,
    stepOnce,
    refillTank,
    updateWeather,
    computeET0,
  };
}
