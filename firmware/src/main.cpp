/**
 * @file main.cpp
 * @brief ESP32 Edge Hydraulic Controller Firmware for AgroTwin 3D Irrigation Platform.
 *
 * Integrates:
 *  - Deterministic 14-state hydraulic FSM (HydraulicEdgeLogic.h)
 *  - Hardware E-STOP interrupt (ISR) with immediate pump/dosing cutoff
 *  - External 555 hardware watchdog heartbeat on GPIO 4
 *  - Hall-effect flow pulse ISR, ADC1 pressure & pH sensing, DS3231 RTC
 *  - Non-blocking Wi-Fi + MQTT client with JSON telemetry & offline schedule sync
 */

#include <Arduino.h>
#include <ArduinoJson.h>
#include <PubSubClient.h>
#include <RTClib.h>
#include <WiFi.h>
#include <Wire.h>

#if __has_include("Config.h")
#include "Config.h"
#else
#include "Config.h.example"
#endif

#include "HydraulicEdgeLogic.h"

using namespace agrotwin::firmware;

// -----------------------------------------------------------------------------
// Global Hardware & Domain Instances
// -----------------------------------------------------------------------------
namespace {

WiFiClient g_wifi_client;
PubSubClient g_mqtt_client(g_wifi_client);
RTC_DS3231 g_rtc;

HydraulicEdgeFSM g_fsm(HydraulicConfig{
    VALVE_OPEN_LEAD_MS,
    PUMP_RAMP_UP_MS,
    PUMP_STOP_TIMEOUT_MS,
    DRAINAGE_FALLBACK_MS,
    VALVE_CLOSE_SETTLE_MS,
    POST_FERTIGATION_FLUSH_MS,
    SAFE_VALVE_CLOSE_BAR,
    MAX_OPERATING_PRESSURE_BAR
});

FertigationInterlock g_fertigation_interlock(FertigationConfig{
    FERT_MIN_SAFE_PH,
    0.0f,
    14.0f,
    FERT_MIN_FLOW_LPM
});

OfflineScheduleEngine g_schedule_engine;

// ISR Shared State
portMUX_TYPE g_isr_mux = portMUX_INITIALIZER_UNLOCKED;
volatile uint32_t g_flow_pulse_count = 0;
volatile bool g_estop_isr_latched = false;

// Runtime Timing & Telemetry State
bool g_rtc_available = false;
bool g_wdt_pin_state = false;
uint32_t g_last_wdt_toggle_ms = 0;
uint32_t g_last_flow_calc_ms = 0;
uint32_t g_last_telemetry_ms = 0;
uint32_t g_last_mqtt_attempt_ms = 0;
uint32_t g_mqtt_backoff_ms = MQTT_RECONNECT_BASE_MS;
float g_current_flow_lpm = 0.0f;
uint16_t g_active_schedule_id = 0;
HydraulicState g_prev_reported_state = HydraulicState::BOOT_SELF_TEST;

// MQTT Topic Buffers
char g_topic_telemetry[96];
char g_topic_status[96];
char g_topic_cmd[96];
char g_topic_schedule[96];

inline uint8_t relayLevel(bool energized) {
    if (RELAY_ACTIVE_LOW) {
        return energized ? LOW : HIGH;
    }
    return energized ? HIGH : LOW;
}

// -----------------------------------------------------------------------------
// Interrupt Service Routines (IRAM_ATTR)
// -----------------------------------------------------------------------------
void IRAM_ATTR onFlowPulseISR() {
    portENTER_CRITICAL_ISR(&g_isr_mux);
    g_flow_pulse_count = g_flow_pulse_count + 1;
    portEXIT_CRITICAL_ISR(&g_isr_mux);
}

void IRAM_ATTR onEStopISR() {
    // Immediately hardware-cut pump and acid dosing relays at ISR speed
    digitalWrite(PIN_RELAY_PUMP, relayLevel(false));
    digitalWrite(PIN_RELAY_ACID_DOSING, relayLevel(false));
    portENTER_CRITICAL_ISR(&g_isr_mux);
    g_estop_isr_latched = true;
    portEXIT_CRITICAL_ISR(&g_isr_mux);
}

// -----------------------------------------------------------------------------
// Hardware Abstraction Helpers
// -----------------------------------------------------------------------------
void applyActuators(const ActuatorOutputs& out) {
    digitalWrite(PIN_RELAY_VALVE_1, relayLevel((out.valve_mask & 0x01U) != 0));
    digitalWrite(PIN_RELAY_VALVE_2, relayLevel((out.valve_mask & 0x02U) != 0));
    digitalWrite(PIN_RELAY_VALVE_3, relayLevel((out.valve_mask & 0x04U) != 0));
    digitalWrite(PIN_RELAY_VALVE_4, relayLevel((out.valve_mask & 0x08U) != 0));
    digitalWrite(PIN_RELAY_PUMP, relayLevel(out.pump_relay));
    digitalWrite(PIN_RELAY_ACID_DOSING, relayLevel(out.acid_dosing_relay));
    digitalWrite(PIN_STATUS_LED, out.alarm_active ? HIGH : LOW);
}

float readPressureBar(bool& valid_out) {
    const int raw = analogRead(PIN_PRESSURE_ADC);
    const float volts = (static_cast<float>(raw) / ADC_MAX_COUNTS) * ADC_REF_VOLTAGE;
    if (volts < 0.10f || volts > 3.28f) {
        valid_out = false;
        return 0.0f;
    }
    valid_out = true;
    const float span = PRESSURE_MAX_VOLT - PRESSURE_MIN_VOLT;
    float bar = ((volts - PRESSURE_MIN_VOLT) / span) * PRESSURE_MAX_BAR;
    if (bar < 0.0f) {
        bar = 0.0f;
    }
    return bar;
}

float readPhValue(bool& valid_out) {
    const int raw = analogRead(PIN_PH_ADC);
    const float volts = (static_cast<float>(raw) / ADC_MAX_COUNTS) * ADC_REF_VOLTAGE;
    if (volts < 0.05f || volts > 3.28f) {
        valid_out = false;
        return 7.0f;
    }
    valid_out = true;
    return volts * PH_SCALE_SLOPE;
}

void updateFlowMeasurement(uint32_t now_ms) {
    const uint32_t dt = static_cast<uint32_t>(now_ms - g_last_flow_calc_ms);
    if (dt < 1000UL) {
        return;
    }

    uint32_t pulses = 0;
    portENTER_CRITICAL(&g_isr_mux);
    pulses = g_flow_pulse_count;
    g_flow_pulse_count = 0;
    portEXIT_CRITICAL(&g_isr_mux);

    const float minutes = static_cast<float>(dt) / 60000.0f;
    const float liters = static_cast<float>(pulses) / FLOW_PULSES_PER_LITER;
    g_current_flow_lpm = (minutes > 0.0f) ? (liters / minutes) : 0.0f;
    g_last_flow_calc_ms = now_ms;
}

SensorSnapshot sampleSensors(uint32_t now_ms) {
    SensorSnapshot s{};
    s.now_ms = now_ms;
    s.pressure_bar = readPressureBar(s.pressure_sensor_valid);
    s.ph_value = readPhValue(s.ph_sensor_valid);
    s.flow_lpm = g_current_flow_lpm;
    s.tank_level_critical = (digitalRead(PIN_TANK_LEVEL_CRIT) == HIGH);
    s.pump_running_feedback = (digitalRead(PIN_PUMP_FEEDBACK) == LOW);

    bool isr_estop = false;
    portENTER_CRITICAL(&g_isr_mux);
    isr_estop = g_estop_isr_latched;
    portEXIT_CRITICAL(&g_isr_mux);

    const bool physical_estop = (digitalRead(PIN_ESTOP_IN) == HIGH);
    s.estop_active = physical_estop || isr_estop;
    return s;
}

void pulseExternalWatchdog555(uint32_t now_ms) {
    if (static_cast<uint32_t>(now_ms - g_last_wdt_toggle_ms) >= WDT_PULSE_INTERVAL_MS) {
        g_wdt_pin_state = !g_wdt_pin_state;
        digitalWrite(PIN_WDT_HEARTBEAT, g_wdt_pin_state ? HIGH : LOW);
        g_last_wdt_toggle_ms = now_ms;
    }
}

// -----------------------------------------------------------------------------
// MQTT Telemetry & Command Handling
// -----------------------------------------------------------------------------
void publishTelemetry(const SensorSnapshot& sensors, uint32_t now_ms) {
    if (!g_mqtt_client.connected()) {
        return;
    }

    JsonDocument doc;
    doc["device_id"] = DEVICE_ID;
    doc["firmware_version"] = FIRMWARE_VERSION;
    doc["uptime_ms"] = now_ms;
    doc["state"] = hydraulicStateName(g_fsm.state());
    doc["state_id"] = static_cast<uint8_t>(g_fsm.state());
    doc["fault"] = faultCodeName(g_fsm.fault());

    JsonObject sensors_obj = doc["sensors"].to<JsonObject>();
    sensors_obj["pressure_bar"] = serialized(String(sensors.pressure_bar, 2));
    sensors_obj["pressure_valid"] = sensors.pressure_sensor_valid;
    sensors_obj["flow_lpm"] = serialized(String(sensors.flow_lpm, 2));
    sensors_obj["ph"] = serialized(String(sensors.ph_value, 2));
    sensors_obj["ph_valid"] = sensors.ph_sensor_valid;
    sensors_obj["tank_critical"] = sensors.tank_level_critical;
    sensors_obj["pump_feedback"] = sensors.pump_running_feedback;
    sensors_obj["estop"] = sensors.estop_active;

    const ActuatorOutputs& out = g_fsm.outputs();
    JsonObject act_obj = doc["actuators"].to<JsonObject>();
    act_obj["valve_mask"] = out.valve_mask;
    act_obj["pump_relay"] = out.pump_relay;
    act_obj["acid_dosing_relay"] = out.acid_dosing_relay;
    act_obj["alarm"] = out.alarm_active;

    JsonObject offline_obj = doc["offline_schedule"].to<JsonObject>();
    offline_obj["valid"] = g_schedule_engine.hasValidSchedule();
    offline_obj["revision_sha256"] = g_schedule_engine.revisionSha256();
    offline_obj["active_entry_id"] = g_active_schedule_id;
    if (g_rtc_available) {
        const uint64_t epoch = static_cast<uint64_t>(g_rtc.now().unixtime());
        offline_obj["expired"] = g_schedule_engine.isExpired(epoch);
    }

    char payload[640];
    const size_t len = serializeJson(doc, payload, sizeof(payload));
    if (len > 0 && len < sizeof(payload)) {
        g_mqtt_client.publish(g_topic_telemetry, payload, false);
    }
}

void handleCommandMessage(const JsonDocument& doc, uint32_t now_ms) {
    const char* action = doc["action"] | "";
    if (strcmp(action, "start") == 0) {
        const uint8_t zone_mask = doc["zone_mask"] | 0;
        const bool fert = doc["fertigation"] | false;
        g_fsm.requestStart(zone_mask, fert, now_ms);
    } else if (strcmp(action, "stop") == 0) {
        g_fsm.requestStop(now_ms);
        g_active_schedule_id = 0;
    } else if (strcmp(action, "flush") == 0) {
        g_fsm.requestFertigationFlush(now_ms);
    } else if (strcmp(action, "reset") == 0) {
        // Only clear latched ISR flag if physical E-STOP loop is actually closed (LOW)
        if (digitalRead(PIN_ESTOP_IN) == LOW) {
            portENTER_CRITICAL(&g_isr_mux);
            g_estop_isr_latched = false;
            portEXIT_CRITICAL(&g_isr_mux);
        }
        const SensorSnapshot sensors = sampleSensors(now_ms);
        g_fsm.clearFaultAndReset(now_ms, sensors);
    }
}

void handleScheduleMessage(const JsonDocument& doc) {
    const char* sha_tag = doc["sha256"] | "";
    const uint64_t sync_epoch = doc["sync_epoch"] | 0ULL;
    JsonArrayConst arr = doc["entries"].as<JsonArrayConst>();
    if (arr.isNull()) {
        return;
    }

    ScheduleEntry entries[OfflineScheduleEngine::MAX_ENTRIES]{};
    size_t count = 0;
    for (JsonObjectConst item : arr) {
        if (count >= OfflineScheduleEngine::MAX_ENTRIES) {
            return;
        }
        entries[count].id = item["id"] | 0;
        entries[count].day_mask = item["day_mask"] | 0;
        entries[count].start_minute = item["start_minute"] | 0;
        entries[count].duration_sec = item["duration_sec"] | 0;
        entries[count].zone_mask = item["zone_mask"] | 0;
        entries[count].fertigation_enabled = item["fertigation"] | false;
        entries[count].enabled = item["enabled"] | true;
        ++count;
    }

    g_schedule_engine.loadSchedule(entries, count, sha_tag, sync_epoch);
}

void onMqttMessage(char* topic, uint8_t* payload, unsigned int length) {
    JsonDocument doc;
    const DeserializationError err = deserializeJson(doc, payload, length);
    if (err) {
        return;
    }

    const uint32_t now_ms = millis();
    if (strcmp(topic, g_topic_cmd) == 0) {
        handleCommandMessage(doc, now_ms);
    } else if (strcmp(topic, g_topic_schedule) == 0) {
        handleScheduleMessage(doc);
    }
}

void maintainConnectivity(uint32_t now_ms) {
    if (WiFi.status() != WL_CONNECTED) {
        return;
    }
    if (g_mqtt_client.connected()) {
        g_mqtt_client.loop();
        return;
    }

    if (static_cast<uint32_t>(now_ms - g_last_mqtt_attempt_ms) < g_mqtt_backoff_ms) {
        return;
    }
    g_last_mqtt_attempt_ms = now_ms;

    if (g_mqtt_client.connect(DEVICE_ID,
                              MQTT_USERNAME,
                              MQTT_PASSWORD,
                              g_topic_status,
                              1,
                              true,
                              "{\"status\":\"offline\"}")) {
        g_mqtt_backoff_ms = MQTT_RECONNECT_BASE_MS;
        g_mqtt_client.publish(g_topic_status, "{\"status\":\"online\"}", true);
        g_mqtt_client.subscribe(g_topic_cmd, 1);
        g_mqtt_client.subscribe(g_topic_schedule, 1);
    } else {
        g_mqtt_backoff_ms = std::min(g_mqtt_backoff_ms * 2UL, MQTT_RECONNECT_MAX_MS);
    }
}

void evaluateOfflineSchedule(uint32_t now_ms) {
    // Offline autonomous scheduler only takes control when cloud MQTT link is down.
    if (g_mqtt_client.connected() || !g_rtc_available) {
        return;
    }

    const DateTime dt = g_rtc.now();
    const uint64_t now_epoch = static_cast<uint64_t>(dt.unixtime());
    const uint8_t weekday = dt.dayOfTheWeek();
    const uint32_t sec_of_day =
        static_cast<uint32_t>(dt.hour()) * 3600UL +
        static_cast<uint32_t>(dt.minute()) * 60UL +
        static_cast<uint32_t>(dt.second());

    const ScheduleDecision decision = g_schedule_engine.evaluate(now_epoch, weekday, sec_of_day);
    if (decision.should_run && g_fsm.state() == HydraulicState::IDLE_SAFE) {
        if (g_fsm.requestStart(decision.zone_mask, decision.fertigation_enabled, now_ms)) {
            g_active_schedule_id = decision.entry_id;
        }
    } else if (!decision.should_run && g_active_schedule_id != 0) {
        if (g_fsm.requestStop(now_ms)) {
            g_active_schedule_id = 0;
        }
    }
}

} // namespace

// -----------------------------------------------------------------------------
// Arduino Setup & Main Control Loop
// -----------------------------------------------------------------------------
void setup() {
    Serial.begin(115200);

    // Initialize all actuator pins in guaranteed SAFE OFF state before anything else
    pinMode(PIN_RELAY_VALVE_1, OUTPUT);
    pinMode(PIN_RELAY_VALVE_2, OUTPUT);
    pinMode(PIN_RELAY_VALVE_3, OUTPUT);
    pinMode(PIN_RELAY_VALVE_4, OUTPUT);
    pinMode(PIN_RELAY_PUMP, OUTPUT);
    pinMode(PIN_RELAY_ACID_DOSING, OUTPUT);
    pinMode(PIN_WDT_HEARTBEAT, OUTPUT);
    pinMode(PIN_STATUS_LED, OUTPUT);

    applyActuators(ActuatorOutputs{});
    digitalWrite(PIN_WDT_HEARTBEAT, LOW);

    // Safety & sensor inputs
    pinMode(PIN_ESTOP_IN, INPUT);
    pinMode(PIN_PUMP_FEEDBACK, INPUT_PULLUP);
    pinMode(PIN_TANK_LEVEL_CRIT, INPUT);
    pinMode(PIN_FLOW_PULSE_IRQ, INPUT_PULLUP);
    analogReadResolution(12);

    // Attach hardware interrupts
    attachInterrupt(digitalPinToInterrupt(PIN_FLOW_PULSE_IRQ), onFlowPulseISR, RISING);
    attachInterrupt(digitalPinToInterrupt(PIN_ESTOP_IN), onEStopISR, RISING);

    // Initialize I2C DS3231 RTC
    Wire.begin(PIN_I2C_SDA, PIN_I2C_SCL);
    g_rtc_available = g_rtc.begin();
    if (g_rtc_available && g_rtc.lostPower()) {
        g_rtc_available = false; // Require cloud NTP/epoch resync before trusting offline schedules
    }

    // Format MQTT topics
    snprintf(g_topic_telemetry, sizeof(g_topic_telemetry), "%s/telemetry", MQTT_TOPIC_PREFIX);
    snprintf(g_topic_status, sizeof(g_topic_status), "%s/status", MQTT_TOPIC_PREFIX);
    snprintf(g_topic_cmd, sizeof(g_topic_cmd), "%s/cmd", MQTT_TOPIC_PREFIX);
    snprintf(g_topic_schedule, sizeof(g_topic_schedule), "%s/schedule", MQTT_TOPIC_PREFIX);

    // Configure Wi-Fi (non-blocking) & MQTT
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    WiFi.begin(WIFI_SSID, WIFI_PASSWORD);

    g_mqtt_client.setServer(MQTT_BROKER, MQTT_PORT);
    g_mqtt_client.setBufferSize(1024);
    g_mqtt_client.setCallback(onMqttMessage);

    // Complete boot self-test & enter IDLE_SAFE (or E_STOP_LATCHED if E-STOP is open)
    const uint32_t now_ms = millis();
    const bool estop_at_boot = (digitalRead(PIN_ESTOP_IN) == HIGH);
    g_fsm.begin(now_ms, true, estop_at_boot);
    applyActuators(g_fsm.outputs());
}

void loop() {
    const uint32_t now_ms = millis();

    // 1. Service external 555 hardware watchdog pulse on GPIO 4
    pulseExternalWatchdog555(now_ms);

    // 2. Sample physical sensors & flow pulses
    updateFlowMeasurement(now_ms);
    const SensorSnapshot sensors = sampleSensors(now_ms);

    // 3. Evaluate offline schedule when disconnected
    evaluateOfflineSchedule(now_ms);

    // 4. Advance deterministic hydraulic FSM & apply physical relay outputs
    g_fsm.step(sensors, g_fertigation_interlock);
    applyActuators(g_fsm.outputs());

    // 5. Maintain non-blocking Wi-Fi/MQTT connectivity
    maintainConnectivity(now_ms);

    // 6. Publish telemetry on schedule or immediately on state transition
    const bool state_changed = (g_fsm.state() != g_prev_reported_state);
    if (state_changed ||
        static_cast<uint32_t>(now_ms - g_last_telemetry_ms) >= TELEMETRY_PUBLISH_MS) {
        publishTelemetry(sensors, now_ms);
        g_prev_reported_state = g_fsm.state();
        g_last_telemetry_ms = now_ms;
    }
}
