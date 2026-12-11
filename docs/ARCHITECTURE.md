# AgroTwin 3D Irrigation Platform - System Architecture

## 1. High-Level Multi-Tier Architecture

AgroTwin is a deterministic, safety-critical **Cyber-Physical Digital Twin** for precision open-field irrigation and fertigation. It spans three synchronized layers:

1. **Presentation & 3D Digital Twin (`frontend/`)**: Next.js + TypeScript + React Three Fiber (`Farm3DCanvas`), 2D SVG Hydraulic CAD (`HydraulicCadView`), FAO-56 ET0 Calculator (`ET0CalculatorPanel`), Fertigation Safety Panel (`FertigationPanel`), and an offline-capable `HybridFarmApiClient` that falls back transparently to a client-side `FarmSimulator` when no backend is reachable.
2. **Backend Domain & Simulation Engine (`backend/`)**: FastAPI + Pydantic v2 + SQLAlchemy 2.0 (SQLite / PostgreSQL compatible) executing the 14-state `HydraulicSafetyFSM`, `PenmanMonteithService`, `FarmSimulatorService`, and 1 Hz WebSocket telemetry streaming.
3. **ESP32 Edge Hydraulic Controller (`firmware/`)**: Pure C++17 deterministic safety core (`HydraulicEdgeLogic.h`) paired with Arduino/FreeRTOS hardware bindings (`main.cpp`) featuring IRAM ISRs for Hardware E-STOP and Hall-effect flow pulses, external 555 hardware watchdog heartbeat (GPIO 4), DS3231 RTC, and a SHA-256 verified 7-day offline schedule engine with a 72-hour expiration guard.

```mermaid
flowchart TD
    subgraph UI["Frontend Digital Twin (Next.js + Three.js)"]
        Canvas3D["Farm3DCanvas (R3F 3D Scene)"]
        Cad2D["HydraulicCadView (2D P&ID CAD)"]
        Panels["ZoneControlGrid / FertigationPanel / ET0CalculatorPanel"]
        Hook["useFarmTwin Hook"]
        ApiClient["HybridFarmApiClient (IFarmTwinClient)"]
        LocalSim["Client-Side FarmSimulator (Offline Fallback)"]
        Hook --> ApiClient
        ApiClient -->|Backend Offline| LocalSim
        Canvas3D --> Hook
        Cad2D --> Hook
        Panels --> Hook
    end

    subgraph Backend["FastAPI Backend (Python 3.12)"]
        Routes["REST Routes (/api/*) & WS (/ws/telemetry)"]
        SimSvc["FarmSimulatorService"]
        FSM["HydraulicSafetyFSM (14-State)"]
        PM["PenmanMonteithService (FAO-56)"]
        Repo["ITelemetryRepository (SQLiteTelemetryRepository)"]
        DB[("SQLite / SQLAlchemy DB")]
        Routes --> SimSvc
        Routes --> PM
        SimSvc --> FSM
        SimSvc --> PM
        SimSvc --> Repo
        Repo --> DB
    end

    subgraph Edge["ESP32 Edge Controller (C++17)"]
        EdgeMain["main.cpp (Wi-Fi / MQTT / ADC1 / Relays)"]
        EdgeLogic["HydraulicEdgeLogic.h (14-State Edge FSM)"]
        Interlock["FertigationInterlock (pH >= 5.0, Flow >= 2 L/min)"]
        Sched["OfflineScheduleEngine (SHA-256 + 72h Guard)"]
        HW["Field Hardware (4 Valves, Pump Contactor, Acid Pump, 555 WDT, DS3231 RTC)"]
        EdgeMain --> EdgeLogic
        EdgeMain --> Interlock
        EdgeMain --> Sched
        EdgeMain --> HW
    end

    ApiClient <-->|REST JSON + 1Hz WebSocket| Routes
    Backend <-->|MQTT Telemetry & Schedules| EdgeMain
```

---

## 2. Startup Sequence: Valve-Before-Pump (Zero-Deadhead Invariant)

Starting a centrifugal or booster pump against closed downstream valves creates destructive deadhead pressure spikes and motor overload. Both the Python `HydraulicSafetyFSM` and the C++17 `HydraulicEdgeFSM` strictly enforce **leaf-to-root valve opening** before energizing the main pump.

```mermaid
sequenceDiagram
    autonumber
    participant Operator as Operator / AUTO_SMART
    participant Sim as FarmSimulatorService
    participant FSM as HydraulicSafetyFSM
    participant Valves as Sub-Valves (SV-*) & Main Valve (MV-*)
    participant Pump as Main VFD Pump (PUMP-01)

    Operator->>Sim: POST /api/farm/zones/{zone_id}/irrigate
    Sim->>FSM: startup_sequence(valves, main_valve_id, sub_valve_ids)
    FSM->>FSM: IDLE -> PREPARING_VALVE
    FSM->>Valves: Open Leaf Sub-Valves (SV-01..SV-03) first
    FSM->>Valves: Open Root Main Valve (MV-01) second
    FSM->>FSM: PREPARING_VALVE -> WAITING_VALVE_ACK

    alt Valve ACK Timeout / Failure
        Valves--xFSM: ACK Timeout
        FSM->>FSM: Transition -> FAILED (Pump stays OFF)
        Sim-->>Operator: 409 Conflict / Fault Logged
    else Valve Open ACKs Confirmed
        Valves-->>FSM: All SV-* & MV-* Status = OPEN
        FSM->>FSM: WAITING_VALVE_ACK -> STABILIZING
        Note over FSM: Edge Firmware waits VALVE_OPEN_LEAD_MS (2500 ms)
        FSM->>FSM: assert_zero_deadhead(valves, main, subs)
        FSM->>FSM: STABILIZING -> STARTING_PUMP
        FSM->>Pump: Energize VFD Pump Contactor (START_PUMP)
        FSM->>FSM: STARTING_PUMP -> WAITING_PUMP_ACK
        alt Pump ACK Confirmed
            Pump-->>FSM: Run Feedback Confirmed
            FSM->>FSM: WAITING_PUMP_ACK -> RUNNING
            Sim-->>Operator: 200 OK (FarmSnapshot RUNNING)
        else Pump ACK Timeout
            Pump--xFSM: Start Feedback Missing
            FSM->>FSM: Transition -> FAILED (Valves remain open safely)
        end
    end
```

---

## 3. Water-Hammer-Safe Shutdown Sequence

Closing motorized or solenoid valves while the main pump is still pushing water generates high-velocity pressure shockwaves (water hammer) capable of bursting PVC/HDPE manifolds. The FSM guarantees **pump-before-valve shutdown** with line depressurization (`DRAINING` / `DEPRESSURIZE_DRAIN_WAIT`).

```mermaid
sequenceDiagram
    autonumber
    participant Operator as Operator / Timer / Sensor
    participant FSM as HydraulicSafetyFSM
    participant Pump as Main VFD Pump (PUMP-01)
    participant Line as Mainline Header Pressure
    participant Valves as Active Zone Valves

    Operator->>FSM: shutdown_sequence(zone_id)
    Note over FSM,Valves: Valves MUST stay OPEN while pump decelerates
    FSM->>FSM: RUNNING -> STOPPING_PUMP
    FSM->>Pump: De-energize Pump Contactor
    FSM->>FSM: STOPPING_PUMP -> WAITING_PUMP_STOP_ACK

    alt Pump Stop ACK Fails (Contactor Welded / Timeout > 5000 ms)
        Pump--xFSM: Auxiliary Feedback Still HIGH/ACTIVE
        FSM->>FSM: WAITING_PUMP_STOP_ACK -> SAFE_STOP
        Note over FSM,Valves: CRITICAL INVARIANT: Hold all active valves OPEN to prevent burst
        FSM-->>Operator: Alarm Latched (SAFE_STOP)
    else Pump Stop Confirmed
        Pump-->>FSM: Pump Stopped (ack_stopped = true)
        FSM->>FSM: WAITING_PUMP_STOP_ACK -> DRAINING
        FSM->>Line: Wait pressure <= 0.5 bar OR 3000 ms fallback bleed
        Line-->>FSM: Header Depressurized
        FSM->>FSM: DRAINING -> CLOSING_VALVE
        FSM->>Valves: Close unshared zone valves (MV-* & SV-*)
        FSM->>FSM: CLOSING_VALVE -> WAITING_VALVE_CLOSE_ACK
        Valves-->>FSM: Valve Close ACK Confirmed
        FSM->>FSM: WAITING_VALVE_CLOSE_ACK -> IDLE
    end
```

---

## 4. FAO-56 Penman-Monteith Closed-Loop Scheduling

Reference evapotranspiration ($ET_0$) drives dynamic irrigation scheduling and soil moisture hysteresis shifting in `AUTO_SMART` mode:

```mermaid
flowchart LR
    Weather["Weather Telemetry<br/>(T, Tmin, Tmax, RH, u2, Rs, Elev, Lat, DOY)"] --> Calc["PenmanMonteithService<br/>(FAO-56 Eq. 7, 8, 11, 13, 21-25)"]
    Calc --> Interm["Psychrometric & Radiation Terms<br/>(P, gamma, es, ea, VPD, Delta, Rns, Rnl, Rn)"]
    Interm --> ET0["ET0 (mm/day)"]
    ET0 --> ETc["Crop ETc = Kc * ET0"]
    ETc --> Dur["Recommended Duration<br/>clamp(round(ETc / AppRate * 60), 10, 180) min"]
    ET0 --> Adj["et0_adjustment_pct<br/>Shifts AUTO_SMART Hysteresis Bounds"]
    Adj --> AutoSmart["Zone Effective Thresholds<br/>(effective_low, effective_high)"]
    AutoSmart -->|moisture <= effective_low| Start["Trigger Zone Startup Sequence"]
    AutoSmart -->|moisture >= effective_high| Stop["Trigger Water-Hammer-Safe Stop"]
```

---

## 5. Fertigation Safety Interlocks

Acid and nutrient injection (`TANK-EC-1`, `TANK-EC-2`, `TANK-PH-1`) is gated by multi-layer interlocks in both the backend (`HydraulicSafetyFSM.evaluate_fertigation_safety`) and the ESP32 firmware (`FertigationInterlock::evaluate`):

1. **Hard E-STOP Override**: Any active hardware/software E-STOP immediately cuts the acid dosing relay inside `onEStopISR()` (`IRAM_ATTR`).
2. **Carrier Flow & Pump Verification**: Dosing is blocked whenever `pump_relay == false`, FSM state is not `RUNNING`/`FERTIGATING`, or flow is below `2.0 L/min`.
3. **Acid Floor Cutoff (`pH >= 5.0`)**: Target pH values below `5.0` are rejected (`422 Unprocessable Entity`), and actual inline pH falling below `4.5` trips the emergency acid safety interlock.
4. **Tank Level Protection**: `CRITICAL` or `EMPTY` tank float/level status immediately halts chemical injection to prevent air-locking and dry-running peristaltic pumps.
5. **Post-Fertigation Clean Flush**: Firmware transitions through `FLUSH_POST_FERTIGATION` (`10,000 ms`) before pump shutdown to purge residual acid from emitters.

---

## 6. SOLID Architecture Principles Across the Stack

| Principle | Backend Implementation | Frontend & Firmware Implementation |
| :--- | :--- | :--- |
| **Single Responsibility (SRP)** | `PenmanMonteithService` computes agronomy math; `HydraulicSafetyFSM` enforces state invariants; `FarmSimulatorService` orchestrates simulation ticks; `SQLiteTelemetryRepository` handles persistence. | `penmanMonteith.ts` isolates math; `farmSimulator.ts` isolates physics; `Farm3DCanvas.tsx` and `HydraulicCadView.tsx` are pure UI views. `HydraulicEdgeLogic.h` isolates pure C++17 logic from Arduino hardware I/O in `main.cpp`. |
| **Open/Closed (OCP)** | `VALID_TRANSITIONS` table and `RECIPE_PRESETS` allow adding states/recipes without rewriting core transition guards. | `HybridFarmApiClient` and `ZoneControlGrid` drive behavior from typed `ZoneState` and `FertigationRecipe` models. |
| **Liskov Substitution (LSP)** | Any `ITelemetryRepository` implementation (SQLite in-memory, SQLite file, PostgreSQL) is interchangeable at runtime. | `IFarmTwinClient` allows `HybridFarmApiClient`, `FarmSimulator`, or mock clients in Vitest to substitute seamlessly in `useFarmTwin`. |
| **Interface Segregation (ISP)** | `ITelemetryRepository` composes focused `IAuditEventRepository` and `ISnapshotRepository` ABCs. | Component props and `UseFarmTwinReturn` expose only the minimal domain actions needed per panel. |
| **Dependency Inversion (DIP)** | `FarmSimulatorService` depends on the `ITelemetryRepository` abstraction injected via `app/core/dependencies.py`, never concrete SQLAlchemy sessions. | `useFarmTwin` depends on the `IFarmTwinClient` interface; `HydraulicEdgeFSM::step()` accepts abstract `SensorSnapshot` structs instead of reading GPIO pins directly. |
