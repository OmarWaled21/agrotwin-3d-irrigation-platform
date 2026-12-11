#include <unity.h>
#include <limits>
#include "HydraulicEdgeLogic.h"

using namespace agrotwin::firmware;

static HydraulicConfig makeTestConfig() {
    HydraulicConfig cfg{};
    cfg.valve_open_lead_ms = 2500U;
    cfg.pump_ramp_up_ms = 2000U;
    cfg.pump_stop_timeout_ms = 5000U;
    cfg.drainage_fallback_ms = 3000U;
    cfg.valve_close_settle_ms = 1500U;
    cfg.post_fertigation_flush_ms = 10000U;
    cfg.safe_valve_close_pressure_bar = 0.5f;
    cfg.max_operating_pressure_bar = 8.5f;
    return cfg;
}

static SensorSnapshot makeNominalSensors(uint32_t now_ms) {
    SensorSnapshot s{};
    s.now_ms = now_ms;
    s.pressure_bar = 0.0f;
    s.pressure_sensor_valid = true;
    s.flow_lpm = 25.0f;
    s.ph_value = 6.2f;
    s.ph_sensor_valid = true;
    s.tank_level_critical = false;
    s.pump_running_feedback = false;
    s.estop_active = false;
    return s;
}

void setUp() {}
void tearDown() {}

// -----------------------------------------------------------------------------
// 1. Valid Startup Sequence (Strict Valve-Before-Pump Ordering)
// -----------------------------------------------------------------------------
void test_valid_valve_before_pump_startup() {
    HydraulicEdgeFSM fsm(makeTestConfig());
    FertigationInterlock interlock;

    fsm.begin(0, true, false);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(HydraulicState::IDLE_SAFE),
                            static_cast<uint8_t>(fsm.state()));

    // Zero zone mask must be rejected
    TEST_ASSERT_FALSE(fsm.requestStart(0x00, false, 100));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(HydraulicState::IDLE_SAFE),
                            static_cast<uint8_t>(fsm.state()));

    // Request start on Zone 1 + Zone 2 (0x03)
    TEST_ASSERT_TRUE(fsm.requestStart(0x03, false, 100));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(HydraulicState::PRE_START_VALVE_OPEN),
                            static_cast<uint8_t>(fsm.state()));
    TEST_ASSERT_EQUAL_HEX8(0x03, fsm.outputs().valve_mask);
    TEST_ASSERT_FALSE(fsm.outputs().pump_relay);
    TEST_ASSERT_FALSE(fsm.outputs().acid_dosing_relay);

    // Advance to VALVE_SETTLE_WAIT; pump must remain OFF before 2500ms lead
    SensorSnapshot s = makeNominalSensors(150);
    fsm.step(s, interlock);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(HydraulicState::VALVE_SETTLE_WAIT),
                            static_cast<uint8_t>(fsm.state()));
    TEST_ASSERT_FALSE(fsm.outputs().pump_relay);

    s.now_ms = 2649; // 2499ms elapsed in VALVE_SETTLE_WAIT
    fsm.step(s, interlock);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(HydraulicState::VALVE_SETTLE_WAIT),
                            static_cast<uint8_t>(fsm.state()));
    TEST_ASSERT_FALSE(fsm.outputs().pump_relay);

    // At 2500ms elapsed, pump turns ON into PUMP_RAMP_UP
    s.now_ms = 2650;
    fsm.step(s, interlock);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(HydraulicState::PUMP_RAMP_UP),
                            static_cast<uint8_t>(fsm.state()));
    TEST_ASSERT_EQUAL_HEX8(0x03, fsm.outputs().valve_mask);
    TEST_ASSERT_TRUE(fsm.outputs().pump_relay);
    TEST_ASSERT_FALSE(fsm.outputs().acid_dosing_relay);

    // After pump ramp-up (2000ms), transition to IRRIGATING
    s.now_ms = 4650;
    s.pump_running_feedback = true;
    s.pressure_bar = 3.2f;
    fsm.step(s, interlock);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(HydraulicState::IRRIGATING),
                            static_cast<uint8_t>(fsm.state()));
    TEST_ASSERT_TRUE(fsm.outputs().pump_relay);
    TEST_ASSERT_EQUAL_HEX8(0x03, fsm.outputs().valve_mask);
}

// -----------------------------------------------------------------------------
// 2. Water-Hammer Shutdown (Pump-Before-Valve + Pressure Decay <= 0.5 bar)
// -----------------------------------------------------------------------------
void test_water_hammer_shutdown_pressure_decay() {
    HydraulicEdgeFSM fsm(makeTestConfig());
    FertigationInterlock interlock;

    fsm.begin(0, true, false);
    TEST_ASSERT_TRUE(fsm.requestStart(0x01, false, 100));
    SensorSnapshot s = makeNominalSensors(150);
    fsm.step(s, interlock); // -> VALVE_SETTLE_WAIT
    s.now_ms = 2650;
    fsm.step(s, interlock); // -> PUMP_RAMP_UP
    s.now_ms = 4650;
    s.pump_running_feedback = true;
    s.pressure_bar = 3.5f;
    fsm.step(s, interlock); // -> IRRIGATING

    // Command stop: pump cuts OFF immediately, valves MUST stay OPEN
    TEST_ASSERT_TRUE(fsm.requestStop(5000));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(HydraulicState::PRE_STOP_PUMP_SHUTDOWN),
                            static_cast<uint8_t>(fsm.state()));
    TEST_ASSERT_FALSE(fsm.outputs().pump_relay);
    TEST_ASSERT_EQUAL_HEX8(0x01, fsm.outputs().valve_mask);

    // Pump contactor drops, but line pressure is still 2.1 bar (> 0.5 bar)
    s.now_ms = 5300;
    s.pump_running_feedback = false;
    s.pressure_bar = 2.1f;
    fsm.step(s, interlock);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(HydraulicState::DEPRESSURIZE_DRAIN_WAIT),
                            static_cast<uint8_t>(fsm.state()));
    TEST_ASSERT_EQUAL_HEX8(0x01, fsm.outputs().valve_mask);
    TEST_ASSERT_FALSE(fsm.outputs().pump_relay);

    // Pressure still 0.6 bar -> valves must remain open
    s.now_ms = 6000;
    s.pressure_bar = 0.6f;
    fsm.step(s, interlock);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(HydraulicState::DEPRESSURIZE_DRAIN_WAIT),
                            static_cast<uint8_t>(fsm.state()));
    TEST_ASSERT_EQUAL_HEX8(0x01, fsm.outputs().valve_mask);

    // Pressure drops to <= 0.5 bar -> valves now allowed to close
    s.now_ms = 6200;
    s.pressure_bar = 0.45f;
    fsm.step(s, interlock);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(HydraulicState::VALVE_CLOSE_WAIT),
                            static_cast<uint8_t>(fsm.state()));
    TEST_ASSERT_EQUAL_HEX8(0x00, fsm.outputs().valve_mask);

    // Settle complete -> IDLE_SAFE
    s.now_ms = 7700;
    fsm.step(s, interlock);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(HydraulicState::IDLE_SAFE),
                            static_cast<uint8_t>(fsm.state()));
}

// -----------------------------------------------------------------------------
// 3. Water-Hammer Shutdown Fallback (Drainage Delay When Sensor Invalid)
// -----------------------------------------------------------------------------
void test_water_hammer_shutdown_drainage_fallback() {
    HydraulicEdgeFSM fsm(makeTestConfig());
    FertigationInterlock interlock;

    fsm.begin(0, true, false);
    TEST_ASSERT_TRUE(fsm.requestStart(0x04, false, 0));
    SensorSnapshot s = makeNominalSensors(10);
    fsm.step(s, interlock);
    s.now_ms = 2510;
    fsm.step(s, interlock);
    s.now_ms = 4510;
    s.pump_running_feedback = true;
    fsm.step(s, interlock);

    TEST_ASSERT_TRUE(fsm.requestStop(5000));
    s.now_ms = 5200;
    s.pump_running_feedback = false;
    s.pressure_sensor_valid = false; // Sensor offline -> must fall back to drainage delay
    fsm.step(s, interlock);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(HydraulicState::DEPRESSURIZE_DRAIN_WAIT),
                            static_cast<uint8_t>(fsm.state()));
    TEST_ASSERT_EQUAL_HEX8(0x04, fsm.outputs().valve_mask);

    // Before 3000ms fallback elapsed, valve stays open
    s.now_ms = 8199;
    fsm.step(s, interlock);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(HydraulicState::DEPRESSURIZE_DRAIN_WAIT),
                            static_cast<uint8_t>(fsm.state()));
    TEST_ASSERT_EQUAL_HEX8(0x04, fsm.outputs().valve_mask);

    // At 3000ms fallback elapsed, transition to VALVE_CLOSE_WAIT
    s.now_ms = 8200;
    fsm.step(s, interlock);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(HydraulicState::VALVE_CLOSE_WAIT),
                            static_cast<uint8_t>(fsm.state()));
    TEST_ASSERT_EQUAL_HEX8(0x00, fsm.outputs().valve_mask);
}

// -----------------------------------------------------------------------------
// 4. SAFE_STOP Invariant on Pump Stop Timeout (Valves Held Open!)
// -----------------------------------------------------------------------------
void test_safe_stop_invariant_on_pump_fault() {
    HydraulicEdgeFSM fsm(makeTestConfig());
    FertigationInterlock interlock;

    fsm.begin(0, true, false);
    TEST_ASSERT_TRUE(fsm.requestStart(0x03, false, 100));
    SensorSnapshot s = makeNominalSensors(150);
    fsm.step(s, interlock);
    s.now_ms = 2650;
    fsm.step(s, interlock);
    s.now_ms = 4650;
    s.pump_running_feedback = true;
    s.pressure_bar = 4.0f;
    fsm.step(s, interlock);

    // Request stop at t=5000, but pump contactor welds closed (feedback remains true)
    TEST_ASSERT_TRUE(fsm.requestStop(5000));
    s.now_ms = 9999;
    s.pump_running_feedback = true;
    fsm.step(s, interlock);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(HydraulicState::PRE_STOP_PUMP_SHUTDOWN),
                            static_cast<uint8_t>(fsm.state()));

    // At pump_stop_timeout_ms (5000ms -> t=10000), must latch SAFE_STOP & hold valves OPEN
    s.now_ms = 10000;
    fsm.step(s, interlock);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(HydraulicState::SAFE_STOP),
                            static_cast<uint8_t>(fsm.state()));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(FaultCode::PUMP_STOP_TIMEOUT),
                            static_cast<uint8_t>(fsm.fault()));
    TEST_ASSERT_FALSE(fsm.outputs().pump_relay);
    TEST_ASSERT_FALSE(fsm.outputs().acid_dosing_relay);
    TEST_ASSERT_TRUE(fsm.outputs().alarm_active);
    TEST_ASSERT_EQUAL_HEX8(0x03, fsm.outputs().valve_mask); // Valves HELD OPEN

    // Cannot start while latched in SAFE_STOP
    TEST_ASSERT_FALSE(fsm.requestStart(0x01, false, 10500));

    // Cannot reset while pump feedback is still active
    TEST_ASSERT_FALSE(fsm.clearFaultAndReset(11000, s));

    // Once pump physically isolated and pressure decayed, operator reset succeeds
    s.pump_running_feedback = false;
    s.pressure_bar = 0.2f;
    TEST_ASSERT_TRUE(fsm.clearFaultAndReset(12000, s));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(HydraulicState::VALVE_CLOSE_WAIT),
                            static_cast<uint8_t>(fsm.state()));
}

// -----------------------------------------------------------------------------
// 5. Offline Schedule Engine: SHA-256 Tag Check & 72-Hour Expiration Guard
// -----------------------------------------------------------------------------
void test_offline_schedule_sha256_and_72h_expiration() {
    OfflineScheduleEngine engine;

    ScheduleEntry entries[1]{};
    entries[0].id = 42;
    entries[0].day_mask = 0x7F;        // All 7 days
    entries[0].start_minute = 360;     // 06:00 UTC
    entries[0].duration_sec = 900;     // 15 minutes
    entries[0].zone_mask = 0x02;       // Zone 2
    entries[0].fertigation_enabled = true;
    entries[0].enabled = true;

    char valid_sha[65]{};
    OfflineScheduleEngine::computeEntriesSha256(entries, 1, valid_sha);

    const uint64_t sync_epoch = 1760000000ULL;

    // Invalid / mismatched SHA-256 must be rejected
    const char* bad_sha = "0000000000000000000000000000000000000000000000000000000000000000";
    TEST_ASSERT_EQUAL_UINT8(
        static_cast<uint8_t>(ScheduleStatus::SHA256_MISMATCH),
        static_cast<uint8_t>(engine.loadSchedule(entries, 1, bad_sha, sync_epoch)));
    TEST_ASSERT_FALSE(engine.hasValidSchedule());

    // Valid SHA-256 accepted
    TEST_ASSERT_EQUAL_UINT8(
        static_cast<uint8_t>(ScheduleStatus::OK),
        static_cast<uint8_t>(engine.loadSchedule(entries, 1, valid_sha, sync_epoch)));
    TEST_ASSERT_TRUE(engine.hasValidSchedule());

    // 1 hour after sync, inside 06:00-06:15 window -> should run
    ScheduleDecision d1 = engine.evaluate(sync_epoch + 3600ULL, 2, 360U * 60U + 120U);
    TEST_ASSERT_TRUE(d1.should_run);
    TEST_ASSERT_FALSE(d1.expired);
    TEST_ASSERT_EQUAL_HEX8(0x02, d1.zone_mask);
    TEST_ASSERT_TRUE(d1.fertigation_enabled);
    TEST_ASSERT_EQUAL_UINT16(42, d1.entry_id);

    // Exact 72h boundary (259200s) is still valid
    ScheduleDecision d_boundary = engine.evaluate(sync_epoch + 72ULL * 3600ULL, 2, 360U * 60U);
    TEST_ASSERT_TRUE(d_boundary.should_run);
    TEST_ASSERT_FALSE(d_boundary.expired);

    // >72h offline (259201s) MUST expire and block execution
    ScheduleDecision d_expired = engine.evaluate(sync_epoch + 72ULL * 3600ULL + 1ULL, 2, 360U * 60U);
    TEST_ASSERT_FALSE(d_expired.should_run);
    TEST_ASSERT_TRUE(d_expired.expired);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(ScheduleStatus::EXPIRED_72H),
                            static_cast<uint8_t>(d_expired.status));
}

// -----------------------------------------------------------------------------
// 6. Fertigation Interlock & pH < 5.0 Safety Cutoff
// -----------------------------------------------------------------------------
void test_fertigation_interlock_ph_and_pump_cutoff() {
    FertigationInterlock interlock;

    // Pump OFF -> blocked
    InterlockResult r1 = interlock.evaluate(false, 6.5f, true, false, 15.0f, false);
    TEST_ASSERT_FALSE(r1.allowed);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(InterlockBlockReason::PUMP_OFF),
                            static_cast<uint8_t>(r1.reason));

    // pH < 5.0 -> blocked
    InterlockResult r2 = interlock.evaluate(true, 4.99f, true, false, 15.0f, false);
    TEST_ASSERT_FALSE(r2.allowed);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(InterlockBlockReason::PH_TOO_LOW),
                            static_cast<uint8_t>(r2.reason));

    // Tank critical -> blocked
    InterlockResult r3 = interlock.evaluate(true, 6.2f, true, true, 15.0f, false);
    TEST_ASSERT_FALSE(r3.allowed);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(InterlockBlockReason::TANK_LEVEL_CRITICAL),
                            static_cast<uint8_t>(r3.reason));

    // Invalid / NaN pH sensor -> blocked
    InterlockResult r4 = interlock.evaluate(true, std::numeric_limits<float>::quiet_NaN(), true, false, 15.0f, false);
    TEST_ASSERT_FALSE(r4.allowed);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(InterlockBlockReason::PH_SENSOR_INVALID),
                            static_cast<uint8_t>(r4.reason));

    // Nominal pump ON + pH >= 5.0 + tank OK + sufficient flow -> allowed
    InterlockResult r5 = interlock.evaluate(true, 5.0f, true, false, 12.0f, false);
    TEST_ASSERT_TRUE(r5.allowed);

    // Mid-cycle FSM fertigation pH drop verification
    HydraulicEdgeFSM fsm(makeTestConfig());
    fsm.begin(0, true, false);
    TEST_ASSERT_TRUE(fsm.requestStart(0x01, true, 100));
    SensorSnapshot s = makeNominalSensors(150);
    fsm.step(s, interlock);
    s.now_ms = 2650;
    fsm.step(s, interlock);
    s.now_ms = 4650;
    s.pump_running_feedback = true;
    s.ph_value = 6.0f;
    fsm.step(s, interlock); // -> FERTIGATING
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(HydraulicState::FERTIGATING),
                            static_cast<uint8_t>(fsm.state()));

    s.now_ms = 5000;
    fsm.step(s, interlock);
    TEST_ASSERT_TRUE(fsm.outputs().acid_dosing_relay);

    // Sudden pH drop below 5.0 must immediately disable acid dosing relay
    s.now_ms = 5100;
    s.ph_value = 4.7f;
    fsm.step(s, interlock);
    TEST_ASSERT_FALSE(fsm.outputs().acid_dosing_relay);
    TEST_ASSERT_TRUE(fsm.outputs().pump_relay);
}

// -----------------------------------------------------------------------------
// 7. Hardware E-STOP Immediate Latch & Safe Recovery
// -----------------------------------------------------------------------------
void test_estop_latch_and_recovery() {
    HydraulicEdgeFSM fsm(makeTestConfig());
    FertigationInterlock interlock;

    fsm.begin(0, true, false);
    TEST_ASSERT_TRUE(fsm.requestStart(0x02, true, 100));
    SensorSnapshot s = makeNominalSensors(150);
    fsm.step(s, interlock);
    s.now_ms = 2650;
    fsm.step(s, interlock);
    s.now_ms = 4650;
    s.pump_running_feedback = true;
    fsm.step(s, interlock);

    // Trigger E-STOP
    fsm.triggerEStop(5000);
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(HydraulicState::E_STOP_LATCHED),
                            static_cast<uint8_t>(fsm.state()));
    TEST_ASSERT_FALSE(fsm.outputs().pump_relay);
    TEST_ASSERT_FALSE(fsm.outputs().acid_dosing_relay);
    TEST_ASSERT_TRUE(fsm.outputs().alarm_active);

    // Cannot reset while E-STOP input still active
    s.now_ms = 6000;
    s.estop_active = true;
    s.pump_running_feedback = false;
    TEST_ASSERT_FALSE(fsm.clearFaultAndReset(6000, s));

    // Release E-STOP & confirm zero pressure -> resets cleanly
    s.estop_active = false;
    s.pressure_bar = 0.1f;
    TEST_ASSERT_TRUE(fsm.clearFaultAndReset(7000, s));
    TEST_ASSERT_EQUAL_UINT8(static_cast<uint8_t>(HydraulicState::VALVE_CLOSE_WAIT),
                            static_cast<uint8_t>(fsm.state()));
}

int main(int argc, char** argv) {
    (void)argc;
    (void)argv;
    UNITY_BEGIN();
    RUN_TEST(test_valid_valve_before_pump_startup);
    RUN_TEST(test_water_hammer_shutdown_pressure_decay);
    RUN_TEST(test_water_hammer_shutdown_drainage_fallback);
    RUN_TEST(test_safe_stop_invariant_on_pump_fault);
    RUN_TEST(test_offline_schedule_sha256_and_72h_expiration);
    RUN_TEST(test_fertigation_interlock_ph_and_pump_cutoff);
    RUN_TEST(test_estop_latch_and_recovery);
    return UNITY_END();
}
