# AgroTwin 3D Irrigation Platform - REST & WebSocket API Reference

This document specifies the complete HTTP REST and WebSocket API exposed by the FastAPI backend (`backend/app/routes/api.py`, `backend/app/routes/ws.py`).

Interactive OpenAPI documentation is automatically served at:
- **Swagger UI**: `http://localhost:8000/docs`
- **ReDoc**: `http://localhost:8000/redoc`

---

## 1. Base URLs & Conventions

| Protocol | Default Local Endpoint | Description |
| :--- | :--- | :--- |
| REST API | `http://localhost:8000/api` | JSON request/response endpoints |
| WebSocket | `ws://localhost:8000/ws/telemetry` | 1 Hz real-time `FarmSnapshot` telemetry stream & command channel |

### Standard Error Responses

| HTTP Status | Condition |
| :--- | :--- |
| `404 Not Found` | Referenced `zone_id` does not exist (e.g. only `ZONE-A`, `ZONE-B`, `ZONE-C`, `ZONE-D` are registered). |
| `409 Conflict` | `EmergencyStopActiveError`, `HydraulicTransitionError`, or `HydraulicInvariantError` (invalid FSM transition, zero-deadhead, or water-hammer guard). |
| `422 Unprocessable Entity` | Pydantic schema validation failure or `FertigationSafetyError` (e.g. target pH below `ACID_SAFETY_LIMIT_PH = 5.0` or critical/empty tank). |

---

## 2. REST Endpoints

### 2.1 Health Check

`GET /api/health`

Returns service readiness, application version, current 14-state hydraulic FSM state, and Emergency Stop status.

**Example Request**
```bash
curl -s http://localhost:8000/api/health
```

**Response (`200 OK` - `HealthResponse`)**
```json
{
  "status": "ok",
  "app_name": "AgroTwin 3D Irrigation Platform",
  "version": "1.0.0",
  "hydraulic_state": "IDLE",
  "estop_active": false
}
```

---

### 2.2 Get Digital Twin Snapshot

`GET /api/farm/state`

Returns the complete point-in-time `FarmSnapshot` containing pump VFD telemetry, all 4 zones, all 14 motorized/solenoid valves (`MV-01..04`, `SV-01..10`), fertigation dosing & tank state, weather station readings, and FAO-56 ET0 outputs.

**Example Request**
```bash
curl -s http://localhost:8000/api/farm/state
```

**Response (`200 OK` - `FarmSnapshot`)**
```json
{
  "timestamp": "2026-06-21T10:00:00Z",
  "simulation_time_seconds": 12.0,
  "control_mode": "MANUAL",
  "hydraulic_state": "IDLE",
  "estop_active": false,
  "pump": {
    "pump_id": "PUMP-01",
    "is_running": false,
    "rated_power_kw": 15.0,
    "max_rpm": 3000,
    "rpm": 0,
    "frequency_hz": 0.0,
    "power_kw": 0.0,
    "flow_lpm": 0.0,
    "pressure_bar": 0.0,
    "ack_running": false,
    "ack_stopped": true
  },
  "zones": [
    {
      "zone_id": "ZONE-A",
      "name": "Zone A - Open Crops",
      "crop_type": "Open Crops",
      "soil_type": "CLAY",
      "area_hectares": 4.2,
      "kc": 1.05,
      "moisture_pct": 72.0,
      "moisture_low_threshold": 58.0,
      "moisture_high_threshold": 78.0,
      "et0_adjustment_pct": 0.42,
      "effective_low_threshold": 58.42,
      "effective_high_threshold": 78.42,
      "main_valve_id": "MV-01",
      "sub_valve_ids": ["SV-01", "SV-02", "SV-03"],
      "is_irrigating": false,
      "hydraulic_state": "IDLE",
      "flow_lpm": 0.0,
      "target_duration_min": 30,
      "elapsed_seconds": 0.0,
      "fertigation_enabled": false
    }
  ],
  "valves": {
    "MV-01": {
      "valve_id": "MV-01",
      "kind": "MAIN",
      "zone_id": "ZONE-A",
      "status": "CLOSED",
      "ack_received": false
    }
  },
  "fertigation": {
    "active_recipe": "Balanced",
    "dosing_active": false,
    "target_ec_ms_cm": 1.8,
    "actual_ec_ms_cm": 1.8,
    "target_ph": 6.2,
    "actual_ph": 6.2,
    "acid_safety_limit_ph": 5.0,
    "interlock_tripped": false,
    "interlock_reason": null,
    "tanks": [
      {
        "tank_id": "TANK-EC-1",
        "label": "NPK Macro Nutrient Tank",
        "chemical": "NPK 20-20-20",
        "capacity_liters": 500.0,
        "level_liters": 420.0,
        "level_pct": 84.0,
        "status": "OK",
        "dosing_rate_lph": 0.0
      }
    ]
  },
  "weather": {
    "temperature_c": 28.0,
    "temp_min_c": null,
    "temp_max_c": null,
    "humidity_pct": 48.0,
    "wind_speed_ms": 2.4,
    "solar_radiation": 580.0,
    "elevation_m": 120.0,
    "latitude_deg": 30.0,
    "day_of_year": 172,
    "rainfall_mm": 0.0
  },
  "et0": {
    "pressure_kpa": 99.8879,
    "gamma_kpa_c": 0.066425,
    "e_s_kpa": 3.7796,
    "e_a_kpa": 1.8142,
    "vpd_kpa": 1.9654,
    "delta_kpa_c": 0.2202,
    "rs_mj_m2_day": 50.112,
    "r_ns_mj_m2_day": 38.5862,
    "r_nl_mj_m2_day": 4.912,
    "r_n_mj_m2_day": 33.6742,
    "et0_mm_day": 10.6194,
    "etc_mm_day": 10.6194,
    "kc": 1.0,
    "recommended_duration_min": 80
  },
  "last_event": "System initialized in IDLE state"
}
```

---

### 2.3 Compute FAO-56 Penman-Monteith ET0 & ETc

`POST /api/farm/et0`

Computes reference evapotranspiration ($ET_0$), crop evapotranspiration ($ET_c = K_c \times ET_0$), vapor pressure deficit ($VPD$), and recommended irrigation duration (clamped to `[10, 180]` minutes).

**Request Body (`ET0Request`)**
| Field | Type | Constraints | Default | Description |
| :--- | :--- | :--- | :--- | :--- |
| `temperature_c` | `float` | `[-20.0, 60.0]` | required | Mean air temperature in Celsius |
| `temp_min_c` | `float \| null` | `[-20.0, 60.0]` | `null` | Optional daily minimum temperature (C) |
| `temp_max_c` | `float \| null` | `[-20.0, 60.0]` | `null` | Optional daily maximum temperature (C) |
| `humidity_pct` | `float` | `[1.0, 100.0]` | required | Relative humidity (%) |
| `wind_speed_ms` | `float` | `[0.0, 40.0]` | required | 2 m wind speed ($u_2$, m/s) |
| `solar_radiation` | `float` | `>= 0.0` | required | W/m^2 if `> 45`, or MJ/m^2/day if `<= 45` |
| `elevation_m` | `float` | `[-100.0, 5000.0]` | `120.0` | Site elevation above sea level (m) |
| `latitude_deg` | `float` | `[-66.0, 66.0]` | `30.0` | Site latitude (degrees) |
| `day_of_year` | `int` | `[1, 366]` | `172` | Julian day of year |
| `kc` | `float` | `(0.0, 2.0]` | `1.0` | Crop coefficient ($K_c$) |
| `application_rate_mm_hr` | `float` | `(0.5, 50.0]` | `8.0` | Emitter precipitation rate (mm/hr) |

**Example Request**
```bash
curl -s -X POST http://localhost:8000/api/farm/et0 \
  -H "Content-Type: application/json" \
  -d '{
    "temperature_c": 32.0,
    "humidity_pct": 42.0,
    "wind_speed_ms": 2.5,
    "solar_radiation": 24.5,
    "elevation_m": 120.0,
    "latitude_deg": 30.0,
    "day_of_year": 172,
    "kc": 1.05,
    "application_rate_mm_hr": 8.0
  }'
```

**Response (`200 OK` - `ET0Result`)**
Returns `pressure_kpa`, `gamma_kpa_c`, `e_s_kpa`, `e_a_kpa`, `vpd_kpa`, `delta_kpa_c`, `rs_mj_m2_day`, `r_ns_mj_m2_day`, `r_nl_mj_m2_day`, `r_n_mj_m2_day`, `et0_mm_day`, `etc_mm_day`, `kc`, and `recommended_duration_min`.

---

### 2.4 Start Zone Irrigation (Zero-Deadhead Sequence)

`POST /api/farm/zones/{zone_id}/irrigate`

Starts irrigation on `ZONE-A`, `ZONE-B`, `ZONE-C`, or `ZONE-D` using the **leaf-to-root zero-deadhead startup sequence** (`SV-*` -> `MV-*` -> `STABILIZING` -> `STARTING_PUMP` -> `RUNNING`).

**Request Body (`IrrigationCommand`, optional)**
| Field | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `duration_min` | `int \| null` | `null` | Target duration in minutes (`[10, 180]`) |
| `enable_fertigation` | `bool` | `false` | Enable acid/nutrient dosing when running |
| `target_ph` | `float \| null` | `null` | Override target pH (`[2.0, 8.5]`; blocked if `< 5.0`) |
| `simulate_valve_ack_failure` | `bool` | `false` | Fault injection: simulate valve open ACK timeout -> `FAILED` |
| `simulate_pump_ack_failure` | `bool` | `false` | Fault injection: simulate pump start ACK timeout -> `FAILED` |
| `simulate_pump_stop_ack_failure` | `bool` | `false` | Reserved fault injection flag |

**Example Request**
```bash
curl -s -X POST http://localhost:8000/api/farm/zones/ZONE-A/irrigate \
  -H "Content-Type: application/json" \
  -d '{"duration_min": 35, "enable_fertigation": true, "target_ph": 6.1}'
```

**Response**: `200 OK` (`FarmSnapshot`), `404`, `409`, or `422`.

---

### 2.5 Stop Zone Irrigation (Water-Hammer-Safe Sequence)

`POST /api/farm/zones/{zone_id}/stop`

Stops irrigation on a zone using the **pump-before-valve water-hammer prevention sequence**. If other zones remain active, only unshared valves for the stopped zone are closed while the pump continues running. If this is the last active zone, the pump stops and drains BEFORE valves close.

If `simulate_pump_stop_ack_failure=true` is passed, the FSM transitions to `SAFE_STOP` and **keeps all open valves OPEN** to prevent pipe burst.

**Request Body (`StopCommand`, optional)**
```json
{
  "simulate_pump_stop_ack_failure": false
}
```

**Example Request**
```bash
curl -s -X POST http://localhost:8000/api/farm/zones/ZONE-A/stop \
  -H "Content-Type: application/json" \
  -d '{"simulate_pump_stop_ack_failure": false}'
```

---

### 2.6 Emergency Stop (E-STOP) & Reset

- `POST /api/farm/estop`: Immediately halts pump and fertigation dosing, enters `SAFE_STOP`, and sets `estop_active: true`.
- `POST /api/farm/estop/reset`: Clears E-STOP interlock, drains/closes open valves safely, and returns FSM to `IDLE`.

```bash
curl -s -X POST http://localhost:8000/api/farm/estop
curl -s -X POST http://localhost:8000/api/farm/estop/reset
```

---

### 2.7 Switch Control Mode

`POST /api/farm/mode`

Switches farm automation mode between `MANUAL`, `AUTO_SMART` (ET0-adjusted soil moisture hysteresis), and `TIMER`.

```bash
curl -s -X POST http://localhost:8000/api/farm/mode \
  -H "Content-Type: application/json" \
  -d '{"mode": "AUTO_SMART"}'
```

---

### 2.8 Update Fertigation Recipe

`POST /api/farm/fertigation/recipe`

Updates active nutrient recipe (`Balanced`, `Vegetative`, `Flowering`, `Fruiting`) and optional `target_ph` / `target_ec_ms_cm`. Rejects with `422` if `target_ph < acid_safety_limit_ph` (`5.0`).

```bash
curl -s -X POST http://localhost:8000/api/farm/fertigation/recipe \
  -H "Content-Type: application/json" \
  -d '{"recipe": "Flowering", "target_ph": 5.9, "target_ec_ms_cm": 2.2}'
```

---

### 2.9 Advance Simulation Physics

`POST /api/farm/simulation/tick`

Advances soil moisture evaporation/absorption, tank dosing consumption, VFD pump hydraulics, and `AUTO_SMART` hysteresis triggers by `seconds` (`(0.0, 3600.0]`, default `1.0`).

```bash
curl -s -X POST http://localhost:8000/api/farm/simulation/tick \
  -H "Content-Type: application/json" \
  -d '{"seconds": 60.0}'
```

---

### 2.10 Query Persisted Audit Events

`GET /api/farm/events?limit=100&zone_id=ZONE-A`

Returns newest-first hydraulic transitions, fertigation safety interlock events, and E-STOP audit records persisted in SQLite.

```bash
curl -s "http://localhost:8000/api/farm/events?limit=25&zone_id=ZONE-A"
```

---

## 3. WebSocket Telemetry & Command Stream

**Endpoint**: `ws://localhost:8000/ws/telemetry`

### Server -> Client Messages
Upon connection and every `WS_BROADCAST_INTERVAL_SECONDS` (default `1.0s`), the backend pushes:
```json
{
  "type": "telemetry",
  "data": { "...": "Full FarmSnapshot JSON payload" }
}
```
Other server message types:
- `{"type": "pong"}` (response to `ping`)
- `{"type": "error", "detail": "<error message>"}` (malformed JSON or invalid command)

### Client -> Server Commands
| Payload | Action |
| :--- | :--- |
| `{"action": "ping"}` | Heartbeat check; replies with `{"type": "pong"}`. |
| `{"action": "snapshot"}` | Immediately pushes the latest `FarmSnapshot`. |
| `{"action": "tick", "seconds": 5.0}` | Advances simulation by `seconds` (`(0, 3600]`) and pushes updated `FarmSnapshot`. |
