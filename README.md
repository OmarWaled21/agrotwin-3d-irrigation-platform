# AgroTwin 3D Irrigation Platform

[![CI](https://img.shields.io/badge/CI-GitHub_Actions-2088FF?style=flat-square&logo=githubactions&logoColor=white)](.github/workflows/ci.yml)
[![Python](https://img.shields.io/badge/Python-3.12-3776AB?style=flat-square&logo=python&logoColor=white)](backend/requirements.txt)
[![FastAPI](https://img.shields.io/badge/FastAPI-0.115+-009688?style=flat-square&logo=fastapi&logoColor=white)](backend/app/main.py)
[![Next.js](https://img.shields.io/badge/Next.js-16-000000?style=flat-square&logo=nextdotjs&logoColor=white)](frontend/package.json)
[![Three.js](https://img.shields.io/badge/Three.js-R3F_3D_Twin-049EF4?style=flat-square&logo=threedotjs&logoColor=white)](frontend/src/components/Farm3DCanvas.tsx)
[![ESP32](https://img.shields.io/badge/ESP32-C%2B%2B17_Firmware-E7352C?style=flat-square&logo=espressif&logoColor=white)](firmware/platformio.ini)
[![License: MIT](https://img.shields.io/badge/License-MIT-yellow.svg?style=flat-square)](LICENSE)

**AgroTwin 3D** is a deterministic, safety-critical **Cyber-Physical Digital Twin** for precision open-field irrigation and fertigation. It unifies an interactive **3D Three.js / React Three Fiber farm twin**, a **2D Hydraulic P&ID CAD schematic**, a **FastAPI + SQLAlchemy simulation & FAO-56 agronomy backend**, and **ESP32-WROOM-32 C++17 edge safety firmware**.

---

## Key Engineering Highlights

- **14-State Hydraulic Safety FSM (Zero-Deadhead & Water-Hammer Prevention)**
  - **Leaf-to-Root Zero-Deadhead Startup**: Sub-valves (`SV-01..SV-10`) and main zone valves (`MV-01..MV-04`) must open and confirm ACK before the 15 kW VFD main pump (`PUMP-01`) can start.
  - **Pump-Before-Valve Water-Hammer Shutdown**: The VFD pump de-energizes and the header drains (`DRAINING`) before unshared valves close. If pump stop feedback times out or fails ACK, the FSM latches `SAFE_STOP` and **holds active valves OPEN** to prevent pipe rupture.
- **FAO-56 Penman-Monteith Evapotranspiration Closed Loop**
  - Computes atmospheric pressure, psychrometric constant, saturation/actual vapor pressure, VPD, net radiation ($R_n$), reference $ET_0$ (mm/day), crop $ET_c = K_c \cdot ET_0$, and recommended irrigation runtime clamped to `[10, 180]` minutes.
  - Dynamically shifts `AUTO_SMART` soil-moisture hysteresis bounds (`et0_adjustment_pct`) across Clay and Sandy soil zones.
- **Interactive 3D Digital Twin & 2D Hydraulic CAD Map**
  - **3D Canvas (`Farm3DCanvas.tsx`)**: Real-time Three.js visualization of 4 agricultural zones (`ZONE-A..D`), rotating pump impeller, animated valve actuators, color-mapped soil moisture, and active spray/drip flow particles.
  - **2D CAD View (`HydraulicCadView.tsx`)**: Live SVG P&ID showing header pressure, flow rate (LPM), VFD frequency/RPM, valve states, and fertigation tank levels (`TANK-EC-1`, `TANK-EC-2`, `TANK-PH-1`).
  - **Hybrid Offline-Resilient Client (`HybridFarmApiClient`)**: Streams 1 Hz WebSocket updates from FastAPI when online and seamlessly switches to an identical client-side TypeScript `FarmSimulator` when hosted as a static demo or offline.
- **Fertigation Acid Safety Interlocks**
  - Enforces a hard chemical floor (`pH >= 5.0`), carrier flow minimum (`>= 2.0 L/min`), pump-running verification, and tank critical-level cutoffs (`TANK-EC-1`, `TANK-EC-2`, `TANK-PH-1`).
- **ESP32-WROOM-32 C++17 Edge Failsafe Controller**
  - Hardware-independent `HydraulicEdgeLogic.h` domain core tested natively on host with Unity.
  - IRAM ISRs for NC fail-safe hardware E-STOP (`GPIO 33`) and Hall-effect flow pulses (`GPIO 32`), external 555 hardware watchdog heartbeat (`GPIO 4`), DS3231 RTC (`I2C`), and a FIPS 180-4 SHA-256 verified 7-day offline schedule engine with a 72-hour expiration guard.

---

## System Architecture

```mermaid
flowchart TD
    subgraph UI["Frontend Digital Twin (Next.js + Three.js)"]
        Canvas3D["Farm3DCanvas (R3F 3D Scene)"]
        Cad2D["HydraulicCadView (2D P&ID CAD)"]
        Panels["ZoneControlGrid / FertigationPanel / ET0CalculatorPanel"]
        Hook["useFarmTwin Hook"]
        ApiClient["HybridFarmApiClient (Offline Fallback)"]
        Canvas3D --> Hook
        Cad2D --> Hook
        Panels --> Hook
        Hook --> ApiClient
    end

    subgraph Backend["FastAPI Backend (Python 3.12)"]
        Routes["REST (/api/*) & WS (/ws/telemetry)"]
        SimSvc["FarmSimulatorService"]
        FSM["HydraulicSafetyFSM (14-State)"]
        PM["PenmanMonteithService (FAO-56)"]
        Repo["SQLiteTelemetryRepository"]
        Routes --> SimSvc
        Routes --> PM
        SimSvc --> FSM
        SimSvc --> PM
        SimSvc --> Repo
    end

    subgraph Edge["ESP32 Edge Controller (C++17)"]
        EdgeMain["main.cpp (Wi-Fi / MQTT / ADC1 / Relays)"]
        EdgeLogic["HydraulicEdgeLogic.h (14-State Edge FSM)"]
        Sched["OfflineScheduleEngine (SHA-256 + 72h Guard)"]
        EdgeMain --> EdgeLogic
        EdgeMain --> Sched
    end

    ApiClient <-->|REST + 1Hz WebSocket| Routes
    Backend <-->|MQTT Telemetry & Schedules| EdgeMain
```

For detailed sequence diagrams (Startup Valve-Before-Pump, Water-Hammer Shutdown, FAO-56 Closed Loop, and SOLID layering), see [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md).

---

## Quick Start

### Option 1: Docker Compose (Recommended)

```bash
cp .env.example .env
docker compose up --build
```

- **3D Digital Twin UI**: `http://localhost:3000`
- **FastAPI Backend & OpenAPI Swagger**: `http://localhost:8000/docs`
- **Health Endpoint**: `http://localhost:8000/api/health`

### Option 2: Local Development

#### 1. Backend (Python 3.12 + FastAPI)
```bash
cd backend
python -m venv .venv
# Linux/macOS: source .venv/bin/activate
# Windows PowerShell: .\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
uvicorn app.main:app --reload --host 0.0.0.0 --port 8000
```

#### 2. Frontend (Node.js 22 + Next.js)
```bash
cd frontend
cp .env.example .env.local
npm install
npm run dev
```

#### 3. Edge Firmware (PlatformIO)
```bash
cd firmware
cp include/Config.h.example include/Config.h
# Update Wi-Fi/MQTT placeholders in include/Config.h (never commit Config.h)
pio run -e esp32dev
```

---

## API & Firmware Overview

- **REST & WebSocket Specification**: See [docs/API.md](docs/API.md) for full schemas, status codes, and `curl` examples (`/api/health`, `/api/farm/state`, `/api/farm/et0`, `/api/farm/zones/{zone_id}/irrigate`, `/api/farm/zones/{zone_id}/stop`, `/api/farm/estop`, `/api/farm/estop/reset`, `/api/farm/mode`, `/api/farm/fertigation/recipe`, `/api/farm/simulation/tick`, `/api/farm/events`, and `ws://localhost:8000/ws/telemetry`).
- **ESP32 Firmware & Hardware Pinout**: See [docs/FIRMWARE.md](docs/FIRMWARE.md) for GPIO assignments, ADC1 vs. ADC2 rules, 555 hardware watchdog timing, and the SHA-256 offline schedule protocol.

---

## Testing & CI Pipeline

GitHub Actions (`.github/workflows/ci.yml`) runs three automated verification jobs on every push and pull request:

### Backend Unit & Integration Tests
```bash
cd backend
pytest --cov=app tests/unit tests/integration
```

### Frontend Typecheck, Vitest & Production Build
```bash
cd frontend
npx tsc --noEmit
npm test
npm run build
```

### Firmware Native C++17 Unity Tests
```bash
cd firmware
pio test -e native -v
```

---

## Repository Structure

```text
agrotwin-3d-irrigation-platform/
├── .github/workflows/
│   └── ci.yml                       # 3-job CI (backend-tests, frontend-tests, firmware-native-tests)
├── backend/
│   ├── app/
│   │   ├── core/                    # Settings, DI factories, domain exceptions
│   │   ├── models/                  # SQLAlchemy telemetry & audit models
│   │   ├── repositories/            # ISP/DIP repository contracts & SQLite adapter
│   │   ├── routes/                  # FastAPI REST endpoints & 1Hz WebSocket stream
│   │   ├── schemas/                 # Pydantic v2 domain models & FSM enums
│   │   ├── services/                # HydraulicSafetyFSM, PenmanMonteithService, FarmSimulatorService
│   │   └── main.py                  # FastAPI app factory & lifespan
│   ├── tests/
│   │   ├── unit/                    # FSM & FAO-56 Penman-Monteith unit tests
│   │   └── integration/             # FastAPI REST & WebSocket integration tests
│   ├── Dockerfile
│   ├── pytest.ini
│   └── requirements.txt
├── frontend/
│   ├── src/
│   │   ├── app/                     # Next.js App Router pages & layout
│   │   ├── components/              # Farm3DCanvas, HydraulicCadView, ET0CalculatorPanel, SafetyFsmPanel, etc.
│   │   ├── hooks/                   # useFarmTwin state & WebSocket hook
│   │   ├── services/                # HybridFarmApiClient & client-side FarmSimulator
│   │   ├── types/                   # TypeScript domain contracts
│   │   ├── utils/                   # Penman-Monteith TypeScript implementation
│   │   └── __tests__/               # Vitest unit & component tests
│   ├── Dockerfile
│   ├── next.config.ts
│   ├── package.json
│   ├── tsconfig.json
│   └── vitest.config.ts
├── firmware/
│   ├── include/
│   │   ├── Config.h.example         # Sanitized ESP32 GPIO, ADC & safety timing constants
│   │   └── HydraulicEdgeLogic.h     # Pure C++17 14-state FSM, interlocks & SHA-256 scheduler
│   ├── src/
│   │   └── main.cpp                 # ESP32 FreeRTOS/Arduino HAL, ISRs, MQTT & 555 WDT
│   ├── test/test_native/
│   │   └── test_hydraulic_edge.cpp  # Host-side Unity C++17 safety invariant tests
│   └── platformio.ini
├── docs/
│   ├── API.md                       # Complete REST & WebSocket API reference
│   ├── ARCHITECTURE.md              # System architecture, sequence diagrams & SOLID layering
│   └── FIRMWARE.md                  # ESP32 pinout, edge FSM & offline scheduler specification
├── .env.example
├── .gitignore
├── docker-compose.yml
└── LICENSE
```

---

## License

Released under the [MIT License](LICENSE) — Copyright (c) 2026 Omar Waled.
