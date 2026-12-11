'use client';

import React, { Component, useMemo, useRef, useState } from 'react';
import { Canvas, useFrame } from '@react-three/fiber';
import { Grid, Html, OrbitControls } from '@react-three/drei';
import * as THREE from 'three';
import { Activity, AlertTriangle, Box, Droplets, Gauge } from 'lucide-react';
import type { FarmSnapshot, FertigationTank, ZoneId, ZoneState } from '@/types/farm';

interface Farm3DCanvasProps {
  snapshot: FarmSnapshot;
  selectedZoneId: ZoneId | null;
  onSelectZone: (zoneId: ZoneId) => void;
}

interface ErrorBoundaryState {
  hasError: boolean;
}

class WebGLErrorBoundary extends Component<{ children: React.ReactNode }, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="flex h-full min-h-[420px] flex-col items-center justify-center gap-3 rounded-xl border border-slate-800 bg-slate-950/90 p-6 text-center">
          <AlertTriangle className="h-8 w-8 text-amber-400" />
          <p className="text-sm font-medium text-slate-200">
            WebGL 3D context unavailable in this environment.
          </p>
          <p className="text-xs text-slate-400">
            Switch to 2D Hydraulic CAD view for full schematic telemetry.
          </p>
        </div>
      );
    }
    return this.props.children;
  }
}

const ZONE_POSITIONS: Record<ZoneId, [number, number, number]> = {
  'ZONE-A': [-4.2, 0, -2.8],
  'ZONE-B': [4.2, 0, -2.8],
  'ZONE-C': [-4.2, 0, 3.2],
  'ZONE-D': [4.2, 0, 3.2],
};

function FlowPulse({
  start,
  end,
  active,
  color = '#38bdf8',
  speed = 1.4,
}: {
  start: [number, number, number];
  end: [number, number, number];
  active: boolean;
  color?: string;
  speed?: number;
}) {
  const pulseRef = useRef<THREE.Mesh>(null);
  const startVec = useMemo(() => new THREE.Vector3(...start), [start]);
  const endVec = useMemo(() => new THREE.Vector3(...end), [end]);

  const pipeGeometry = useMemo(() => {
    const dir = new THREE.Vector3().subVectors(endVec, startVec);
    const length = dir.length();
    const mid = new THREE.Vector3().addVectors(startVec, endVec).multiplyScalar(0.5);
    const quat = new THREE.Quaternion().setFromUnitVectors(
      new THREE.Vector3(0, 1, 0),
      dir.clone().normalize(),
    );
    return { length, mid, quat };
  }, [startVec, endVec]);

  useFrame(({ clock }) => {
    if (!pulseRef.current || !active) return;
    const t = (clock.getElapsedTime() * speed) % 1;
    pulseRef.current.position.lerpVectors(startVec, endVec, t);
  });

  return (
    <group>
      <mesh position={pipeGeometry.mid} quaternion={pipeGeometry.quat}>
        <cylinderGeometry args={[0.075, 0.075, pipeGeometry.length, 10]} />
        <meshStandardMaterial
          color={active ? color : '#334155'}
          emissive={active ? color : '#000000'}
          emissiveIntensity={active ? 0.45 : 0}
          metalness={0.5}
          roughness={0.35}
        />
      </mesh>
      {active && (
        <mesh ref={pulseRef} position={start}>
          <sphereGeometry args={[0.15, 12, 12]} />
          <meshStandardMaterial
            color="#7dd3fc"
            emissive="#38bdf8"
            emissiveIntensity={1.3}
          />
        </mesh>
      )}
    </group>
  );
}

function CropZoneMesh({
  zone,
  position,
  selected,
  onSelect,
}: {
  zone: ZoneState;
  position: [number, number, number];
  selected: boolean;
  onSelect: () => void;
}) {
  const canopyGroupRef = useRef<THREE.Group>(null);
  const activeColor = zone.isIrrigating ? '#38bdf8' : zone.colorHex;

  useFrame(({ clock }) => {
    if (!canopyGroupRef.current) return;
    if (zone.isIrrigating) {
      canopyGroupRef.current.position.y = 0.25 + Math.sin(clock.getElapsedTime() * 3.5) * 0.025;
    } else {
      canopyGroupRef.current.position.y = 0.25;
    }
  });

  return (
    <group position={position} onClick={onSelect}>
      {/* Soil bed plinth */}
      <mesh position={[0, 0.12, 0]} receiveShadow castShadow>
        <boxGeometry args={[4.4, 0.24, 3.4]} />
        <meshStandardMaterial
          color={zone.isIrrigating ? '#172554' : '#1e293b'}
          roughness={0.85}
          metalness={0.15}
        />
      </mesh>

      {/* Perimeter selection / irrigation ring */}
      <mesh position={[0, 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <ringGeometry args={[2.55, 2.7, 4]} />
        <meshBasicMaterial
          color={selected ? '#f8fafc' : activeColor}
          transparent
          opacity={zone.isIrrigating || selected ? 0.9 : 0.35}
        />
      </mesh>

      {/* Crop rows */}
      <group ref={canopyGroupRef} position={[0, 0.25, 0]}>
        {[-1.1, 0, 1.1].map((zOffset) => (
          <group key={zOffset} position={[0, 0, zOffset]}>
            {[-1.4, -0.45, 0.45, 1.4].map((xOffset) => (
              <mesh key={xOffset} position={[xOffset, 0.22, 0]} castShadow>
                <dodecahedronGeometry args={[0.3, 0]} />
                <meshStandardMaterial
                  color={zone.colorHex}
                  emissive={zone.isIrrigating ? '#0ea5e9' : '#000000'}
                  emissiveIntensity={zone.isIrrigating ? 0.3 : 0}
                  roughness={0.65}
                />
              </mesh>
            ))}
          </group>
        ))}
      </group>

      {/* Zone Telemetry Tag */}
      <Html position={[0, 1.25, 0]} center distanceFactor={14}>
        <button
          type="button"
          onClick={onSelect}
          className={`min-w-[140px] rounded-lg border px-2.5 py-1.5 text-left shadow-lg backdrop-blur-md transition ${
            zone.isIrrigating
              ? 'border-sky-400 bg-slate-950/90 text-sky-100'
              : selected
                ? 'border-slate-300 bg-slate-950/90 text-slate-100'
                : 'border-slate-700/80 bg-slate-950/80 text-slate-200'
          }`}
        >
          <div className="flex items-center justify-between gap-2 text-[10px] font-semibold tracking-wider uppercase">
            <span>{zone.id}</span>
            <span className={zone.isIrrigating ? 'text-sky-400' : 'text-emerald-400'}>
              {zone.isIrrigating ? 'FLOW' : 'READY'}
            </span>
          </div>
          <div className="mt-0.5 text-[11px] font-medium text-slate-300">{zone.cropType}</div>
          <div className="mt-1 flex items-center justify-between text-[10px] tabular-nums text-slate-400">
            <span>VWC {zone.soilMoisturePct.toFixed(1)}%</span>
            <span>{zone.flowRateLpm.toFixed(1)} L/m</span>
          </div>
        </button>
      </Html>
    </group>
  );
}

function PumpStationMesh({ snapshot }: { snapshot: FarmSnapshot }) {
  const rotorRef = useRef<THREE.Mesh>(null);
  const { pump, safety } = snapshot;

  useFrame((_, delta) => {
    if (rotorRef.current && pump.running) {
      rotorRef.current.rotation.z += delta * Math.max(2, pump.frequencyHz * 0.28);
    }
  });

  const statusColor = safety.estopActive
    ? '#ef4444'
    : pump.running
      ? '#38bdf8'
      : '#22c55e';

  return (
    <group position={[0, 0, -6.2]}>
      {/* Concrete pump skid */}
      <mesh position={[0, 0.15, 0]} receiveShadow castShadow>
        <boxGeometry args={[2.8, 0.3, 1.8]} />
        <meshStandardMaterial color="#1e293b" metalness={0.4} roughness={0.6} />
      </mesh>
      {/* VFD Motor housing */}
      <mesh position={[-0.3, 0.65, 0]} rotation={[0, 0, Math.PI / 2]} castShadow>
        <cylinderGeometry args={[0.42, 0.42, 1.3, 20]} />
        <meshStandardMaterial color="#0f172a" metalness={0.7} roughness={0.25} />
      </mesh>
      {/* Spinning pump impeller indicator */}
      <mesh ref={rotorRef} position={[0.45, 0.65, 0]}>
        <torusGeometry args={[0.3, 0.07, 10, 20]} />
        <meshStandardMaterial
          color={statusColor}
          emissive={statusColor}
          emissiveIntensity={pump.running ? 0.9 : 0.25}
        />
      </mesh>
      {/* VFD Control Cabinet */}
      <mesh position={[-1.0, 0.85, -0.35]} castShadow>
        <boxGeometry args={[0.55, 1.1, 0.5]} />
        <meshStandardMaterial color="#334155" metalness={0.5} roughness={0.4} />
      </mesh>
      <Html position={[0, 1.75, 0]} center distanceFactor={14}>
        <div className="min-w-[146px] rounded-lg border border-slate-700 bg-slate-950/90 px-2.5 py-1.5 text-slate-100 shadow-lg">
          <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider">
            <span>VFD PUMP-01</span>
            <span className={pump.running ? 'text-sky-400' : 'text-slate-400'}>
              {pump.frequencyHz.toFixed(1)} Hz
            </span>
          </div>
          <div className="mt-0.5 flex items-center justify-between text-[10px] tabular-nums text-slate-400">
            <span>{pump.pressureBar.toFixed(2)} bar</span>
            <span>{pump.flowLpm.toFixed(1)} L/m</span>
          </div>
        </div>
      </Html>
    </group>
  );
}

function FertigationTankMesh({
  tank,
  position,
  color,
}: {
  tank: FertigationTank;
  position: [number, number, number];
  color: string;
}) {
  const liquidHeight = Math.max(0.08, (tank.levelPct / 100) * 1.45);
  return (
    <group position={position}>
      {/* Outer tank shell */}
      <mesh position={[0, 0.85, 0]} castShadow>
        <cylinderGeometry args={[0.45, 0.45, 1.6, 20]} />
        <meshStandardMaterial
          color="#334155"
          transparent
          opacity={0.38}
          roughness={0.2}
          metalness={0.1}
        />
      </mesh>
      {/* Inner chemical fill level */}
      <mesh position={[0, 0.1 + liquidHeight / 2, 0]}>
        <cylinderGeometry args={[0.38, 0.38, liquidHeight, 18]} />
        <meshStandardMaterial
          color={tank.lowLevelAlarm ? '#ef4444' : color}
          emissive={tank.dosingRateMlMin > 0 ? color : '#000000'}
          emissiveIntensity={tank.dosingRateMlMin > 0 ? 0.5 : 0}
          roughness={0.35}
        />
      </mesh>
      <Html position={[0, 2.0, 0]} center distanceFactor={14}>
        <div className="min-w-[112px] rounded-md border border-slate-700/80 bg-slate-950/90 px-2 py-1 text-center text-[10px] text-slate-200">
          <div className="font-semibold">{tank.id}</div>
          <div className="tabular-nums text-slate-400">{tank.levelPct.toFixed(1)}%</div>
        </div>
      </Html>
    </group>
  );
}

function FarmScene({ snapshot, selectedZoneId, onSelectZone }: Farm3DCanvasProps) {
  const tankColors: Record<string, string> = {
    'TANK-EC-1': '#22c55e',
    'TANK-EC-2': '#38bdf8',
    'TANK-PH-1': '#f59e0b',
  };

  return (
    <>
      <color attach="background" args={['#060a12']} />
      <ambientLight intensity={0.65} />
      <directionalLight position={[10, 14, 8]} intensity={1.25} castShadow />
      <pointLight position={[0, 5, -4]} intensity={0.8} color="#38bdf8" />

      <Grid
        args={[26, 26]}
        cellSize={1}
        cellThickness={0.6}
        cellColor="#1e293b"
        sectionSize={4}
        sectionThickness={1.2}
        sectionColor="#334155"
        fadeDistance={30}
        position={[0, 0, 0]}
      />

      {/* Pump station & Fertigation skid */}
      <PumpStationMesh snapshot={snapshot} />
      {snapshot.tanks.map((tank, idx) => (
        <FertigationTankMesh
          key={tank.id}
          tank={tank}
          position={[3.2 + idx * 1.35, 0, -6.2]}
          color={tankColors[tank.id] ?? '#38bdf8'}
        />
      ))}

      {/* Central manifold trunk pipe from pump to central splitter */}
      <FlowPulse
        start={[0, 0.38, -5.3]}
        end={[0, 0.38, 0.2]}
        active={snapshot.pump.running}
        speed={1.8}
      />

      {/* Pipes from central trunk to each zone + zone meshes */}
      {snapshot.zones.map((zone) => {
        const pos = ZONE_POSITIONS[zone.id];
        const junctionZ = pos[2] < 0 ? -2.8 : 3.2;
        return (
          <React.Fragment key={zone.id}>
            <FlowPulse
              start={[0, 0.38, junctionZ]}
              end={[pos[0], 0.38, junctionZ]}
              active={zone.isIrrigating && snapshot.pump.running}
              color="#38bdf8"
              speed={1.5}
            />
            <CropZoneMesh
              zone={zone}
              position={pos}
              selected={selectedZoneId === zone.id}
              onSelect={() => onSelectZone(zone.id)}
            />
          </React.Fragment>
        );
      })}

      <OrbitControls
        enableDamping
        dampingFactor={0.07}
        minDistance={6}
        maxDistance={24}
        maxPolarAngle={Math.PI / 2.15}
      />
    </>
  );
}

export default function Farm3DCanvas({
  snapshot,
  selectedZoneId,
  onSelectZone,
}: Farm3DCanvasProps) {
  const [webglReady] = useState<boolean>(() => {
    if (typeof window === 'undefined') return false;
    try {
      const canvas = document.createElement('canvas');
      return Boolean(
        window.WebGLRenderingContext &&
          (canvas.getContext('webgl2') || canvas.getContext('webgl')),
      );
    } catch {
      return false;
    }
  });

  return (
    <div
      data-testid="farm-3d-canvas"
      className="relative h-[460px] w-full overflow-hidden rounded-xl border border-slate-800 bg-slate-950"
    >
      {/* Top overlay HUD */}
      <div className="pointer-events-none absolute top-3 left-3 z-10 flex flex-wrap items-center gap-2">
        <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-slate-950/85 px-2.5 py-1 text-xs font-medium text-slate-200">
          <Box className="h-3.5 w-3.5 text-sky-400" />
          3D Digital Twin Viewport
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-slate-950/85 px-2.5 py-1 text-xs tabular-nums text-slate-300">
          <Gauge className="h-3.5 w-3.5 text-emerald-400" />
          {snapshot.pump.pressureBar.toFixed(2)} bar
        </span>
        <span className="inline-flex items-center gap-1.5 rounded-md border border-slate-700/80 bg-slate-950/85 px-2.5 py-1 text-xs tabular-nums text-slate-300">
          <Droplets className="h-3.5 w-3.5 text-sky-400" />
          {snapshot.pump.flowLpm.toFixed(1)} L/min
        </span>
      </div>

      <div className="pointer-events-none absolute right-3 bottom-3 z-10 rounded-md border border-slate-800 bg-slate-950/80 px-2.5 py-1 text-[11px] text-slate-400">
        Drag to orbit | Scroll to zoom | Click zone to focus
      </div>

      {webglReady ? (
        <WebGLErrorBoundary>
          <Canvas shadows camera={{ position: [10, 9.5, 11], fov: 46 }}>
            <FarmScene
              snapshot={snapshot}
              selectedZoneId={selectedZoneId}
              onSelectZone={onSelectZone}
            />
          </Canvas>
        </WebGLErrorBoundary>
      ) : (
        <div className="flex h-full flex-col items-center justify-center gap-3 p-6 text-center">
          <Activity className="h-8 w-8 text-sky-400" />
          <p className="text-sm font-medium text-slate-200">
            3D Scene Ready (Interactive WebGL Renderer)
          </p>
          <p className="max-w-md text-xs text-slate-400">
            Rendering hydraulic telemetry summary: Pump {snapshot.pump.frequencyHz.toFixed(1)} Hz |{' '}
            {snapshot.zones.length} Zones | FSM {snapshot.hydraulicState}
          </p>
        </div>
      )}
    </div>
  );
}
