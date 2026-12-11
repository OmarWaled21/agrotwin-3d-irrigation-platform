# AgroTwin 3D Irrigation Platform — ESP32 Edge Hydraulic Controller Firmware

## 1. Firmware Architecture Overview

The edge hydraulic controller (`HYD-NODE-01`) runs on an **ESP32-WROOM-32** (`esp32dev`, Arduino framework over FreeRTOS) and separates deterministic hydraulic safety logic from hardware I/O:

- **`firmware/include/HydraulicEdgeLogic.h`**: Pure, zero-dependency C++17 domain module implementing:
  - `HydraulicEdgeFSM`: 14-state deterministic hydraulic controller enforcing strict valve-before-pump startup, pump-before-valve water-hammer suppression, and `SAFE_STOP` valve-hold invariants.
  - `FertigationInterlock`: Chemical safety interlock blocking acid dosing when the pump is OFF, `pH < 5.0`, sensor reading is invalid/`NaN`, tank level is critical, or carrier flow is below threshold.
  - `OfflineScheduleEngine`: 7-day autonomous irrigation scheduler with canonical FIPS 180-4 **SHA-256** revision verification and a **72-hour** offline expiration safety guard.
- **`firmware/src/main.cpp`**: Hardware Abstraction Layer (HAL) integrating `WiFi`, `PubSubClient` (MQTT), `ArduinoJson`, `RTClib` (DS3231), hardware ISRs (E-STOP & flow turbine), ADC1 transducers, and the external 555 hardware watchdog heartbeat.
- **`firmware/test/test_native/test_hydraulic_edge.cpp`**: Host-side Unity C++17 unit tests verifying all safety invariants without target hardware.

---

## 2. Hardware Pinout Table (ESP32-WROOM-32 DevKit v1)

> **ADC1 Design Rule:** All analog transducers are routed exclusively to **ADC1** (`GPIO 32–39`) because **ADC2** (`GPIO 0, 2, 4, 12–15, 25–27`) cannot be read reliably while the ESP32 Wi-Fi RF subsystem is active.

| Subsystem | Signal Name | ESP32 GPIO | Direction / Mode | Active Logic / Range | Electrical Interface & Protection Notes |
| :--- | :--- | :--- | :--- | :--- | :--- |
| **Valve 1** | `PIN_RELAY_VALVE_1` | `GPIO 16` | Output (Digital) | Active-LOW (`LOW` = Open) | Opto-isolated 5V relay module + flyback diode across 24VAC/DC solenoid |
| **Valve 2** | `PIN_RELAY_VALVE_2` | `GPIO 17` | Output (Digital) | Active-LOW (`LOW` = Open) | Opto-isolated relay; keep `GPIO 16/17` free of PSRAM on WROOM-32 |
| **Valve 3** | `PIN_RELAY_VALVE_3` | `GPIO 18` | Output (Digital) | Active-LOW (`LOW` = Open) | Opto-isolated relay driver |
| **Valve 4** | `PIN_RELAY_VALVE_4` | `GPIO 19` | Output (Digital) | Active-LOW (`LOW` = Open) | Opto-isolated relay driver |
| **Main Pump** | `PIN_RELAY_PUMP` | `GPIO 26` | Output (Digital) | Active-LOW (`LOW` = Run) | Drives booster pump contactor coil via opto-isolator + RC snubber |
| **Acid Dosing** | `PIN_RELAY_ACID_DOSING` | `GPIO 27` | Output (Digital) | Active-LOW (`LOW` = Dose) | Peristaltic dosing pump; hardware-cut inside `onEStopISR()` |
| **Pump Aux FB** | `PIN_PUMP_FEEDBACK` | `GPIO 25` | Input (`INPUT_PULLUP`) | Active-LOW (`LOW` = Running) | Contactor auxiliary NO dry contact; detects welded contactor fault |
| **Flow Meter** | `PIN_FLOW_PULSE_IRQ` | `GPIO 32` | Input (`RISING` ISR) | 5V->3.3V level shifted pulses | Hall-effect turbine (450 pulses/L); 10k pull-up + 100nF RC debounce |
| **E-STOP** | `PIN_ESTOP_IN` | `GPIO 33` | Input (`RISING` ISR) | **Fail-Safe NC loop** (`HIGH` = Tripped) | Normally-Closed mushroom switch to GND + 4.7k pull-up to 3.3V; wire break = trip |
| **Pressure** | `PIN_PRESSURE_ADC` | `GPIO 34` | Input-Only (ADC1_CH6) | `0.33V–3.30V` (`0–10 bar`) | Precision 2:3 resistor divider + 3.3V Zener clamp from 0.5–4.5V transducer |
| **Inline pH** | `PIN_PH_ADC` | `GPIO 35` | Input-Only (ADC1_CH7) | `0.00V–3.30V` (`0–14 pH`) | Isolated 4–20mA/0–3.3V pH transmitter; blocks dosing if `< 5.0 pH` |
| **Acid Tank** | `PIN_TANK_LEVEL_CRIT` | `GPIO 36` (`VP`) | Input-Only (Digital) | `HIGH` = Tank Critical Empty | External 10k pull-down (`GPIO 36` lacks internal pull resistors) |
| **555 Watchdog** | `PIN_WDT_HEARTBEAT` | `GPIO 4` | Output (Heartbeat) | Toggle every `500 ms` | AC-coupled pulse keeps 555 capacitor discharged; stall > `2.2 s` resets `EN` |
| **Status LED** | `PIN_STATUS_LED` | `GPIO 2` | Output (Digital) | `HIGH` = Fault / Alarm | On-board diagnostics LED |
| **RTC SDA** | `PIN_I2C_SDA` | `GPIO 21` | Bidirectional (I2C) | 3.3V I2C (`4.7k` pull-up) | DS3231 precision temperature-compensated RTC |
| **RTC SCL** | `PIN_I2C_SCL` | `GPIO 22` | Output (I2C) | 3.3V I2C (`4.7k` pull-up) | DS3231 precision RTC clock line (CR2032 backup battery) |

---

## 3. Hydraulic Edge State Machine (14 States)

The FSM enforces two core hydraulic safety invariants:
1. **Strict Valve-Before-Pump Startup:** Pump relay cannot energize until target valve(s) have opened and settled for `VALVE_OPEN_LEAD_MS` (`2500 ms`).
2. **Pump-Before-Valve Shutdown & `SAFE_STOP` Valve Hold:** On stop, the pump is de-energized first while valves remain open until pressure decays `<= 0.5 bar` or `DRAINAGE_FALLBACK_MS` (`3000 ms`) elapses. If `pump_running_feedback` remains active past `PUMP_STOP_TIMEOUT_MS` (`5000 ms`), the node latches `SAFE_STOP` and **holds active valves open** to prevent dead-head overpressure or pipe rupture.

```mermaid
stateDiagram-v2
    [*] --> BOOT_SELF_TEST
    BOOT_SELF_TEST --> IDLE_SAFE : self_test_ok
    BOOT_SELF_TEST --> SAFE_STOP : self_test_failed
    BOOT_SELF_TEST --> E_STOP_LATCHED : estop_active

    IDLE_SAFE --> PRE_START_VALVE_OPEN : "requestStart(zone_mask != 0)"
    IDLE_SAFE --> MANUAL_HOLD : "enterManualHold(zone_mask)"

    PRE_START_VALVE_OPEN --> VALVE_SETTLE_WAIT : valve_mask_energized
    PRE_START_VALVE_OPEN --> VALVE_CLOSE_WAIT : requestStop

    VALVE_SETTLE_WAIT --> PUMP_RAMP_UP : "elapsed >= 2500ms"
    VALVE_SETTLE_WAIT --> VALVE_CLOSE_WAIT : requestStop

    PUMP_RAMP_UP --> IRRIGATING : "elapsed >= 2000ms & !fert"
    PUMP_RAMP_UP --> FERTIGATING : "elapsed >= 2000ms & fert"
    PUMP_RAMP_UP --> PRE_STOP_PUMP_SHUTDOWN : "requestStop / overpressure"

    IRRIGATING --> FERTIGATING : fertigation_enabled
    IRRIGATING --> PRE_STOP_PUMP_SHUTDOWN : "requestStop / overpressure"

    FERTIGATING --> FLUSH_POST_FERTIGATION : requestFertigationFlush
    FERTIGATING --> PRE_STOP_PUMP_SHUTDOWN : "requestStop / overpressure"

    FLUSH_POST_FERTIGATION --> PRE_STOP_PUMP_SHUTDOWN : "elapsed >= 10000ms / stop"

    MANUAL_HOLD --> VALVE_CLOSE_WAIT : requestStop

    PRE_STOP_PUMP_SHUTDOWN --> VALVE_CLOSE_WAIT : "!pump_fb & P <= 0.5 bar"
    PRE_STOP_PUMP_SHUTDOWN --> DEPRESSURIZE_DRAIN_WAIT : "!pump_fb & (P > 0.5 bar | invalid)"
    PRE_STOP_PUMP_SHUTDOWN --> SAFE_STOP : "pump_fb & elapsed >= 5000ms (HOLD VALVES OPEN)"

    DEPRESSURIZE_DRAIN_WAIT --> VALVE_CLOSE_WAIT : "P <= 0.5 bar | elapsed >= 3000ms"
    DEPRESSURIZE_DRAIN_WAIT --> PRE_STOP_PUMP_SHUTDOWN : pump_fb_returned

    VALVE_CLOSE_WAIT --> IDLE_SAFE : "elapsed >= 1500ms"

    SAFE_STOP --> VALVE_CLOSE_WAIT : "clearFaultAndReset (!pump_fb & P <= 0.5 bar)"
    E_STOP_LATCHED --> VALVE_CLOSE_WAIT : "clearFaultAndReset (!estop & !pump_fb & P <= 0.5 bar)"
```

---

## 4. MQTT Topic & JSON Payload Specification

All topics are scoped under `agrotwin/devices/{DEVICE_ID}` (default `DEVICE_ID = HYD-NODE-01`).

### 4.1 Published Telemetry (`agrotwin/devices/HYD-NODE-01/telemetry`, QoS 0)
Published every `5000 ms` and immediately upon every FSM state transition:

```json
{
  "device_id": "HYD-NODE-01",
  "firmware_version": "1.0.0",
  "uptime_ms": 148200,
  "state": "FERTIGATING",
  "state_id": 6,
  "fault": "NONE",
  "sensors": {
    "pressure_bar": 3.42,
    "pressure_valid": true,
    "flow_lpm": 24.80,
    "ph": 5.85,
    "ph_valid": true,
    "tank_critical": false,
    "pump_feedback": true,
    "estop": false
  },
  "actuators": {
    "valve_mask": 3,
    "pump_relay": true,
    "acid_dosing_relay": true,
    "alarm": false
  },
  "offline_schedule": {
    "valid": true,
    "revision_sha256": "e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855",
    "active_entry_id": 101,
    "expired": false
  }
}
```

### 4.2 Connection LWT Status (`agrotwin/devices/HYD-NODE-01/status`, QoS 1, Retained)
- Online birth message: `{"status":"online"}`
- Broker Last Will & Testament on unexpected disconnect: `{"status":"offline"}`

### 4.3 Subscribed Control Commands (`agrotwin/devices/HYD-NODE-01/cmd`, QoS 1)
```json
{"action": "start", "zone_mask": 3, "fertigation": true}
```
Supported `action` values: `"start"`, `"stop"`, `"flush"`, `"reset"`.

### 4.4 Subscribed Offline Schedule Sync (`agrotwin/devices/HYD-NODE-01/schedule`, QoS 1)
```json
{
  "sha256": "<64-char lowercase hex digest of serialized entries>",
  "sync_epoch": 1760000000,
  "entries": [
    {
      "id": 101,
      "day_mask": 127,
      "start_minute": 360,
      "duration_sec": 900,
      "zone_mask": 3,
      "fertigation": false,
      "enabled": true
    }
  ]
}
```
The firmware verifies `sha256` against `OfflineScheduleEngine::computeEntriesSha256(...)` before accepting the schedule and stores `sync_epoch` for the 72-hour offline expiration guard.

---

## 5. Power, Memory Budget & Failsafe Notes

### 5.1 Memory & Timing Budget (ESP32-WROOM-32: 520 KB SRAM / 4 MB Flash)
- **Zero Dynamic Heap Allocation in Control Domain:** `HydraulicEdgeFSM`, `FertigationInterlock`, and `OfflineScheduleEngine` use fixed-size stack/static buffers (`16` schedule entries max = `~320 bytes` RAM) to eliminate heap fragmentation over multi-month field uptime.
- **JSON Serialization Buffer:** `ArduinoJson` v7 `JsonDocument` + static `640-byte` TX buffer; MQTT client packet buffer sized to `1024 bytes`.
- **Expected Footprint (`esp32dev`):** ~`860 KB` Flash (~65% of default `1.3 MB` OTA app partition), ~`48 KB` static DRAM (~15% of 320 KB usable DRAM), leaving ample headroom for TLS (`WiFiClientSecure`) if upgraded to MQTTS.
- **ISR Latency:** `onEStopISR()` executes in `< 5 µs` from IRAM, cutting pump and acid dosing relays directly before setting the latched critical flag.

### 5.2 Power Budget (Control Board + 24VAC Pilot Relays)
| Rail | Load | Typical Current | Peak Current | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `3.3V` (Buck) | ESP32 Wi-Fi TX + DS3231 + ADC | `140 mA` | `380 mA` | 1000 µF low-ESR bulk cap prevents Wi-Fi brownout resets |
| `5.0V` (Buck) | 6× Relay Coils + 555 WDT + Hall Flow | `180 mA` | `460 mA` | All 6 opto-relay coils energized simultaneously |
| `24V` Field | Pilot Contactors & Solenoid Valves | `~350 mA` / valve | `1.2 A` inrush | Isolated from logic ground via optocouplers |

### 5.3 Hardware & Software Failsafe Mechanisms
1. **External 555 Hardware Watchdog (`GPIO 4`):** An NE555 monostable/astable watchdog circuit monitors `PIN_WDT_HEARTBEAT`. `loop()` toggles `GPIO 4` every `500 ms` via a series coupling capacitor. If firmware stalls or deadlocks for `> 2.2 s`, the 555 output pulls ESP32 `EN` low, forcing a clean hardware reboot with all relays defaulting OFF.
2. **Fail-Safe Normally-Closed (NC) E-STOP Loop (`GPIO 33`):** Pressing the physical mushroom E-STOP—or severing its field cable—opens the loop to GND, pulling `GPIO 33` `HIGH` via the `4.7k` pull-up. `onEStopISR()` immediately drops pump and acid dosing outputs, and `HydraulicEdgeFSM` latches `E_STOP_LATCHED` until physically released and cleared.
3. **72-Hour Offline Expiration Safety Guard:** If cloud connectivity is lost for more than `72 hours` (`259,200 s`) or if the DS3231 reports `lostPower()`, `OfflineScheduleEngine` halts autonomous execution (`EXPIRED_72H`) to prevent unmonitored irrigation based on stale agronomic targets.
4. **Fertigation pH & Flow Interlock:** Acid injection is unconditionally blocked if the booster pump is OFF, inline `pH < 5.0`, pH sensor reading is out of `[0, 14]` / `NaN`, acid tank float is critical, or carrier flow drops below `2.0 L/min`.
