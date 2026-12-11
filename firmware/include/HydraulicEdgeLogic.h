/**
 * @file HydraulicEdgeLogic.h
 * @brief Pure C++17 hydraulic domain logic for the AgroTwin ESP32 Edge Controller.
 *
 * Intentionally free of Arduino, FreeRTOS, and OS-specific headers so every
 * state transition, water-hammer interlock, offline schedule expiration guard,
 * and fertigation pH cutoff can be deterministically unit-tested on host.
 */

#ifndef AGROTWIN_HYDRAULIC_EDGE_LOGIC_H
#define AGROTWIN_HYDRAULIC_EDGE_LOGIC_H

#include <algorithm>
#include <array>
#include <cmath>
#include <cstddef>
#include <cstdint>
#include <cstring>

namespace agrotwin {
namespace firmware {

// =============================================================================
// 1. 14-State Hydraulic Edge FSM Definitions
// =============================================================================

enum class HydraulicState : uint8_t {
    BOOT_SELF_TEST = 0,
    IDLE_SAFE = 1,
    PRE_START_VALVE_OPEN = 2,
    VALVE_SETTLE_WAIT = 3,
    PUMP_RAMP_UP = 4,
    IRRIGATING = 5,
    FERTIGATING = 6,
    FLUSH_POST_FERTIGATION = 7,
    PRE_STOP_PUMP_SHUTDOWN = 8,
    DEPRESSURIZE_DRAIN_WAIT = 9,
    VALVE_CLOSE_WAIT = 10,
    MANUAL_HOLD = 11,
    SAFE_STOP = 12,
    E_STOP_LATCHED = 13
};

constexpr size_t HYDRAULIC_STATE_COUNT = 14;

inline const char* hydraulicStateName(HydraulicState state) {
    switch (state) {
        case HydraulicState::BOOT_SELF_TEST:         return "BOOT_SELF_TEST";
        case HydraulicState::IDLE_SAFE:              return "IDLE_SAFE";
        case HydraulicState::PRE_START_VALVE_OPEN:   return "PRE_START_VALVE_OPEN";
        case HydraulicState::VALVE_SETTLE_WAIT:      return "VALVE_SETTLE_WAIT";
        case HydraulicState::PUMP_RAMP_UP:           return "PUMP_RAMP_UP";
        case HydraulicState::IRRIGATING:             return "IRRIGATING";
        case HydraulicState::FERTIGATING:            return "FERTIGATING";
        case HydraulicState::FLUSH_POST_FERTIGATION: return "FLUSH_POST_FERTIGATION";
        case HydraulicState::PRE_STOP_PUMP_SHUTDOWN: return "PRE_STOP_PUMP_SHUTDOWN";
        case HydraulicState::DEPRESSURIZE_DRAIN_WAIT:return "DEPRESSURIZE_DRAIN_WAIT";
        case HydraulicState::VALVE_CLOSE_WAIT:       return "VALVE_CLOSE_WAIT";
        case HydraulicState::MANUAL_HOLD:            return "MANUAL_HOLD";
        case HydraulicState::SAFE_STOP:              return "SAFE_STOP";
        case HydraulicState::E_STOP_LATCHED:         return "E_STOP_LATCHED";
    }
    return "UNKNOWN";
}

enum class FaultCode : uint8_t {
    NONE = 0,
    ESTOP_TRIGGERED = 1,
    PUMP_STOP_TIMEOUT = 2,
    OVERPRESSURE = 3,
    INVALID_COMMAND = 4,
    SELF_TEST_FAILED = 5,
    FERTIGATION_INTERLOCK_TRIP = 6,
    SCHEDULE_EXPIRED = 7
};

inline const char* faultCodeName(FaultCode code) {
    switch (code) {
        case FaultCode::NONE:                       return "NONE";
        case FaultCode::ESTOP_TRIGGERED:            return "ESTOP_TRIGGERED";
        case FaultCode::PUMP_STOP_TIMEOUT:          return "PUMP_STOP_TIMEOUT";
        case FaultCode::OVERPRESSURE:               return "OVERPRESSURE";
        case FaultCode::INVALID_COMMAND:            return "INVALID_COMMAND";
        case FaultCode::SELF_TEST_FAILED:           return "SELF_TEST_FAILED";
        case FaultCode::FERTIGATION_INTERLOCK_TRIP: return "FERTIGATION_INTERLOCK_TRIP";
        case FaultCode::SCHEDULE_EXPIRED:           return "SCHEDULE_EXPIRED";
    }
    return "UNKNOWN";
}

// =============================================================================
// 2. Fertigation Chemical & Hydraulic Safety Interlock
// =============================================================================

struct FertigationConfig {
    float min_safe_ph = 5.0f;
    float min_valid_ph = 0.0f;
    float max_valid_ph = 14.0f;
    float min_flow_lpm = 2.0f;
};

enum class InterlockBlockReason : uint8_t {
    ALLOWED = 0,
    ESTOP_ACTIVE = 1,
    PUMP_OFF = 2,
    PH_TOO_LOW = 3,
    PH_SENSOR_INVALID = 4,
    TANK_LEVEL_CRITICAL = 5,
    INSUFFICIENT_FLOW = 6
};

struct InterlockResult {
    bool allowed = false;
    InterlockBlockReason reason = InterlockBlockReason::PUMP_OFF;
};

class FertigationInterlock {
public:
    explicit FertigationInterlock(const FertigationConfig& cfg = FertigationConfig{})
        : config_(cfg) {}

    InterlockResult evaluate(bool pump_active,
                             float ph_value,
                             bool ph_sensor_valid,
                             bool tank_level_critical,
                             float flow_lpm,
                             bool estop_active) const {
        if (estop_active) {
            return {false, InterlockBlockReason::ESTOP_ACTIVE};
        }
        if (!pump_active) {
            return {false, InterlockBlockReason::PUMP_OFF};
        }
        if (tank_level_critical) {
            return {false, InterlockBlockReason::TANK_LEVEL_CRITICAL};
        }
        if (!ph_sensor_valid || std::isnan(ph_value) ||
            ph_value < config_.min_valid_ph || ph_value > config_.max_valid_ph) {
            return {false, InterlockBlockReason::PH_SENSOR_INVALID};
        }
        if (ph_value < config_.min_safe_ph) {
            return {false, InterlockBlockReason::PH_TOO_LOW};
        }
        if (std::isnan(flow_lpm) || flow_lpm < config_.min_flow_lpm) {
            return {false, InterlockBlockReason::INSUFFICIENT_FLOW};
        }
        return {true, InterlockBlockReason::ALLOWED};
    }

    const FertigationConfig& config() const { return config_; }

private:
    FertigationConfig config_;
};

// =============================================================================
// 3. Hydraulic Edge State Machine (Water-Hammer & Fail-Safe Enforcer)
// =============================================================================

struct HydraulicConfig {
    uint32_t valve_open_lead_ms = 2500U;
    uint32_t pump_ramp_up_ms = 2000U;
    uint32_t pump_stop_timeout_ms = 5000U;
    uint32_t drainage_fallback_ms = 3000U;
    uint32_t valve_close_settle_ms = 1500U;
    uint32_t post_fertigation_flush_ms = 10000U;
    float safe_valve_close_pressure_bar = 0.5f;
    float max_operating_pressure_bar = 8.5f;
};

struct SensorSnapshot {
    uint32_t now_ms = 0;
    float pressure_bar = 0.0f;
    bool pressure_sensor_valid = true;
    float flow_lpm = 0.0f;
    float ph_value = 7.0f;
    bool ph_sensor_valid = true;
    bool tank_level_critical = false;
    bool pump_running_feedback = false;
    bool estop_active = false;
};

struct ActuatorOutputs {
    uint8_t valve_mask = 0;
    bool pump_relay = false;
    bool acid_dosing_relay = false;
    bool alarm_active = false;
};

class HydraulicEdgeFSM {
public:
    explicit HydraulicEdgeFSM(const HydraulicConfig& cfg = HydraulicConfig{})
        : config_(cfg) {}

    void begin(uint32_t now_ms, bool self_test_ok, bool estop_active) {
        if (estop_active) {
            enterEStop(now_ms);
            return;
        }
        if (!self_test_ok) {
            outputs_.pump_relay = false;
            outputs_.acid_dosing_relay = false;
            outputs_.valve_mask = 0;
            outputs_.alarm_active = true;
            fault_ = FaultCode::SELF_TEST_FAILED;
            transitionTo(HydraulicState::SAFE_STOP, now_ms);
            return;
        }
        outputs_ = ActuatorOutputs{};
        target_valve_mask_ = 0;
        fertigation_requested_ = false;
        fault_ = FaultCode::NONE;
        transitionTo(HydraulicState::IDLE_SAFE, now_ms);
    }

    bool requestStart(uint8_t zone_mask, bool enable_fertigation, uint32_t now_ms) {
        if (state_ != HydraulicState::IDLE_SAFE || zone_mask == 0) {
            return false;
        }
        target_valve_mask_ = zone_mask;
        fertigation_requested_ = enable_fertigation;
        fault_ = FaultCode::NONE;

        // Strict valve-before-pump invariant: energize valve relays first, pump stays OFF.
        outputs_.valve_mask = target_valve_mask_;
        outputs_.pump_relay = false;
        outputs_.acid_dosing_relay = false;
        outputs_.alarm_active = false;
        transitionTo(HydraulicState::PRE_START_VALVE_OPEN, now_ms);
        return true;
    }

    bool requestStop(uint32_t now_ms) {
        switch (state_) {
            case HydraulicState::PRE_START_VALVE_OPEN:
            case HydraulicState::VALVE_SETTLE_WAIT:
            case HydraulicState::MANUAL_HOLD:
                // Pump was not energized; close valves safely.
                outputs_.pump_relay = false;
                outputs_.acid_dosing_relay = false;
                outputs_.valve_mask = 0;
                transitionTo(HydraulicState::VALVE_CLOSE_WAIT, now_ms);
                return true;

            case HydraulicState::PUMP_RAMP_UP:
            case HydraulicState::IRRIGATING:
            case HydraulicState::FERTIGATING:
            case HydraulicState::FLUSH_POST_FERTIGATION:
                // Strict pump-before-valve shutdown: cut dosing & pump, hold valves open.
                fertigation_requested_ = false;
                outputs_.acid_dosing_relay = false;
                outputs_.pump_relay = false;
                outputs_.valve_mask = target_valve_mask_;
                transitionTo(HydraulicState::PRE_STOP_PUMP_SHUTDOWN, now_ms);
                return true;

            default:
                return false;
        }
    }

    bool requestFertigationFlush(uint32_t now_ms) {
        if (state_ != HydraulicState::FERTIGATING) {
            return false;
        }
        fertigation_requested_ = false;
        outputs_.acid_dosing_relay = false;
        transitionTo(HydraulicState::FLUSH_POST_FERTIGATION, now_ms);
        return true;
    }

    bool enterManualHold(uint8_t zone_mask, uint32_t now_ms) {
        if (state_ != HydraulicState::IDLE_SAFE || zone_mask == 0) {
            return false;
        }
        target_valve_mask_ = zone_mask;
        outputs_.valve_mask = zone_mask;
        outputs_.pump_relay = false;
        outputs_.acid_dosing_relay = false;
        transitionTo(HydraulicState::MANUAL_HOLD, now_ms);
        return true;
    }

    void triggerEStop(uint32_t now_ms) {
        enterEStop(now_ms);
    }

    bool clearFaultAndReset(uint32_t now_ms, const SensorSnapshot& sensors) {
        if (state_ != HydraulicState::SAFE_STOP && state_ != HydraulicState::E_STOP_LATCHED) {
            return false;
        }
        if (sensors.estop_active || sensors.pump_running_feedback) {
            return false;
        }
        if (sensors.pressure_sensor_valid &&
            sensors.pressure_bar > config_.safe_valve_close_pressure_bar) {
            return false;
        }
        fault_ = FaultCode::NONE;
        outputs_.pump_relay = false;
        outputs_.acid_dosing_relay = false;
        outputs_.alarm_active = false;
        outputs_.valve_mask = 0;
        target_valve_mask_ = 0;
        transitionTo(HydraulicState::VALVE_CLOSE_WAIT, now_ms);
        return true;
    }

    void step(const SensorSnapshot& sensors, const FertigationInterlock& interlock) {
        if (sensors.estop_active && state_ != HydraulicState::E_STOP_LATCHED) {
            enterEStop(sensors.now_ms);
            return;
        }

        const uint32_t elapsed = elapsedMs(sensors.now_ms);

        switch (state_) {
            case HydraulicState::BOOT_SELF_TEST:
                begin(sensors.now_ms, true, sensors.estop_active);
                break;

            case HydraulicState::IDLE_SAFE:
                outputs_.pump_relay = false;
                outputs_.acid_dosing_relay = false;
                outputs_.valve_mask = 0;
                break;

            case HydraulicState::PRE_START_VALVE_OPEN:
                outputs_.pump_relay = false;
                outputs_.acid_dosing_relay = false;
                outputs_.valve_mask = target_valve_mask_;
                if (outputs_.valve_mask != 0) {
                    transitionTo(HydraulicState::VALVE_SETTLE_WAIT, sensors.now_ms);
                }
                break;

            case HydraulicState::VALVE_SETTLE_WAIT:
                outputs_.pump_relay = false;
                outputs_.acid_dosing_relay = false;
                outputs_.valve_mask = target_valve_mask_;
                if (elapsed >= config_.valve_open_lead_ms) {
                    outputs_.pump_relay = true;
                    transitionTo(HydraulicState::PUMP_RAMP_UP, sensors.now_ms);
                }
                break;

            case HydraulicState::PUMP_RAMP_UP:
                outputs_.valve_mask = target_valve_mask_;
                outputs_.pump_relay = true;
                outputs_.acid_dosing_relay = false;
                if (isOverpressure(sensors)) {
                    tripOverpressure(sensors.now_ms);
                } else if (elapsed >= config_.pump_ramp_up_ms) {
                    if (fertigation_requested_) {
                        transitionTo(HydraulicState::FERTIGATING, sensors.now_ms);
                    } else {
                        transitionTo(HydraulicState::IRRIGATING, sensors.now_ms);
                    }
                }
                break;

            case HydraulicState::IRRIGATING:
                outputs_.valve_mask = target_valve_mask_;
                outputs_.pump_relay = true;
                outputs_.acid_dosing_relay = false;
                if (isOverpressure(sensors)) {
                    tripOverpressure(sensors.now_ms);
                } else if (fertigation_requested_) {
                    transitionTo(HydraulicState::FERTIGATING, sensors.now_ms);
                }
                break;

            case HydraulicState::FERTIGATING: {
                outputs_.valve_mask = target_valve_mask_;
                outputs_.pump_relay = true;
                if (isOverpressure(sensors)) {
                    tripOverpressure(sensors.now_ms);
                    break;
                }
                const InterlockResult res = interlock.evaluate(
                    outputs_.pump_relay,
                    sensors.ph_value,
                    sensors.ph_sensor_valid,
                    sensors.tank_level_critical,
                    sensors.flow_lpm,
                    sensors.estop_active);
                outputs_.acid_dosing_relay = res.allowed;
                if (!res.allowed) {
                    last_interlock_reason_ = res.reason;
                }
                break;
            }

            case HydraulicState::FLUSH_POST_FERTIGATION:
                outputs_.valve_mask = target_valve_mask_;
                outputs_.pump_relay = true;
                outputs_.acid_dosing_relay = false;
                if (isOverpressure(sensors)) {
                    tripOverpressure(sensors.now_ms);
                } else if (elapsed >= config_.post_fertigation_flush_ms) {
                    outputs_.pump_relay = false;
                    transitionTo(HydraulicState::PRE_STOP_PUMP_SHUTDOWN, sensors.now_ms);
                }
                break;

            case HydraulicState::PRE_STOP_PUMP_SHUTDOWN:
                // Hold valves OPEN while waiting for pump confirmation and pressure decay.
                outputs_.pump_relay = false;
                outputs_.acid_dosing_relay = false;
                outputs_.valve_mask = target_valve_mask_;

                if (sensors.pump_running_feedback) {
                    if (elapsed >= config_.pump_stop_timeout_ms) {
                        // CRITICAL SAFETY INVARIANT: Pump failed to stop.
                        // Latch SAFE_STOP and hold relief/zone valves OPEN to prevent dead-head burst.
                        fault_ = FaultCode::PUMP_STOP_TIMEOUT;
                        outputs_.pump_relay = false;
                        outputs_.acid_dosing_relay = false;
                        outputs_.valve_mask = (target_valve_mask_ != 0) ? target_valve_mask_ : 0x01;
                        outputs_.alarm_active = true;
                        transitionTo(HydraulicState::SAFE_STOP, sensors.now_ms);
                    }
                } else {
                    if (sensors.pressure_sensor_valid &&
                        sensors.pressure_bar <= config_.safe_valve_close_pressure_bar) {
                        outputs_.valve_mask = 0;
                        transitionTo(HydraulicState::VALVE_CLOSE_WAIT, sensors.now_ms);
                    } else {
                        transitionTo(HydraulicState::DEPRESSURIZE_DRAIN_WAIT, sensors.now_ms);
                    }
                }
                break;

            case HydraulicState::DEPRESSURIZE_DRAIN_WAIT:
                outputs_.pump_relay = false;
                outputs_.acid_dosing_relay = false;
                outputs_.valve_mask = target_valve_mask_;

                if (sensors.pump_running_feedback) {
                    transitionTo(HydraulicState::PRE_STOP_PUMP_SHUTDOWN, sensors.now_ms);
                    break;
                }
                if ((sensors.pressure_sensor_valid &&
                     sensors.pressure_bar <= config_.safe_valve_close_pressure_bar) ||
                    (elapsed >= config_.drainage_fallback_ms)) {
                    outputs_.valve_mask = 0;
                    transitionTo(HydraulicState::VALVE_CLOSE_WAIT, sensors.now_ms);
                }
                break;

            case HydraulicState::VALVE_CLOSE_WAIT:
                outputs_.pump_relay = false;
                outputs_.acid_dosing_relay = false;
                outputs_.valve_mask = 0;
                if (elapsed >= config_.valve_close_settle_ms) {
                    target_valve_mask_ = 0;
                    transitionTo(HydraulicState::IDLE_SAFE, sensors.now_ms);
                }
                break;

            case HydraulicState::MANUAL_HOLD:
                outputs_.pump_relay = false;
                outputs_.acid_dosing_relay = false;
                outputs_.valve_mask = target_valve_mask_;
                break;

            case HydraulicState::SAFE_STOP:
                outputs_.pump_relay = false;
                outputs_.acid_dosing_relay = false;
                outputs_.alarm_active = true;
                // Preserve valve_mask held open if entered from pump-stop timeout or overpressure.
                break;

            case HydraulicState::E_STOP_LATCHED:
                outputs_.pump_relay = false;
                outputs_.acid_dosing_relay = false;
                outputs_.alarm_active = true;
                break;
        }
    }

    HydraulicState state() const { return state_; }
    const ActuatorOutputs& outputs() const { return outputs_; }
    FaultCode fault() const { return fault_; }
    InterlockBlockReason lastInterlockReason() const { return last_interlock_reason_; }
    uint8_t targetValveMask() const { return target_valve_mask_; }
    uint32_t stateEnteredAtMs() const { return state_entered_ms_; }
    const HydraulicConfig& config() const { return config_; }

private:
    void transitionTo(HydraulicState next, uint32_t now_ms) {
        state_ = next;
        state_entered_ms_ = now_ms;
    }

    uint32_t elapsedMs(uint32_t now_ms) const {
        return static_cast<uint32_t>(now_ms - state_entered_ms_);
    }

    bool isOverpressure(const SensorSnapshot& sensors) const {
        return sensors.pressure_sensor_valid &&
               sensors.pressure_bar > config_.max_operating_pressure_bar;
    }

    void tripOverpressure(uint32_t now_ms) {
        fault_ = FaultCode::OVERPRESSURE;
        outputs_.acid_dosing_relay = false;
        outputs_.pump_relay = false;
        outputs_.alarm_active = true;
        outputs_.valve_mask = (target_valve_mask_ != 0) ? target_valve_mask_ : 0x01;
        transitionTo(HydraulicState::PRE_STOP_PUMP_SHUTDOWN, now_ms);
    }

    void enterEStop(uint32_t now_ms) {
        const bool was_pressurized = outputs_.pump_relay || (outputs_.valve_mask != 0);
        outputs_.pump_relay = false;
        outputs_.acid_dosing_relay = false;
        outputs_.alarm_active = true;
        // If pump was running, hold active valves open to avoid hydraulic hammer; otherwise close.
        outputs_.valve_mask = was_pressurized ? target_valve_mask_ : 0;
        fault_ = FaultCode::ESTOP_TRIGGERED;
        fertigation_requested_ = false;
        transitionTo(HydraulicState::E_STOP_LATCHED, now_ms);
    }

    HydraulicConfig config_;
    HydraulicState state_ = HydraulicState::BOOT_SELF_TEST;
    ActuatorOutputs outputs_{};
    FaultCode fault_ = FaultCode::NONE;
    InterlockBlockReason last_interlock_reason_ = InterlockBlockReason::ALLOWED;
    uint8_t target_valve_mask_ = 0;
    bool fertigation_requested_ = false;
    uint32_t state_entered_ms_ = 0;
};

// =============================================================================
// 4. Compact Pure C++17 SHA-256 Digest & 7-Day Offline Schedule Engine
// =============================================================================

namespace detail {

class DigestSha256 {
public:
    DigestSha256() { reset(); }

    void reset() {
        state_[0] = 0x6a09e667U;
        state_[1] = 0xbb67ae85U;
        state_[2] = 0x3c6ef372U;
        state_[3] = 0xa54ff53aU;
        state_[4] = 0x510e527fU;
        state_[5] = 0x9b05688cU;
        state_[6] = 0x1f83d9abU;
        state_[7] = 0x5be0cd19U;
        bit_count_ = 0;
        buf_len_ = 0;
    }

    void update(const uint8_t* data, size_t len) {
        for (size_t i = 0; i < len; ++i) {
            buffer_[buf_len_++] = data[i];
            if (buf_len_ == 64) {
                compressBlock(buffer_.data());
                bit_count_ += 512;
                buf_len_ = 0;
            }
        }
    }

    void finalizeHex(char out_hex[65]) {
        uint64_t total_bits = bit_count_ + static_cast<uint64_t>(buf_len_) * 8ULL;
        buffer_[buf_len_++] = 0x80U;
        if (buf_len_ > 56) {
            while (buf_len_ < 64) {
                buffer_[buf_len_++] = 0x00U;
            }
            compressBlock(buffer_.data());
            buf_len_ = 0;
        }
        while (buf_len_ < 56) {
            buffer_[buf_len_++] = 0x00U;
        }
        for (int i = 7; i >= 0; --i) {
            buffer_[56 + (7 - i)] = static_cast<uint8_t>((total_bits >> (i * 8)) & 0xFFU);
        }
        compressBlock(buffer_.data());

        static constexpr char HEX_DIGITS[] = "0123456789abcdef";
        for (size_t i = 0; i < 8; ++i) {
            for (int shift = 28; shift >= 0; shift -= 4) {
                *out_hex++ = HEX_DIGITS[(state_[i] >> shift) & 0x0FU];
            }
        }
        *out_hex = '\0';
    }

private:
    static inline uint32_t rotr(uint32_t x, uint32_t n) {
        return (x >> n) | (x << (32U - n));
    }

    void compressBlock(const uint8_t* block) {
        static constexpr std::array<uint32_t, 64> K = {
            0x428a2f98U, 0x71374491U, 0xb5c0fbcfU, 0xe9b5dba5U,
            0x3956c25bU, 0x59f111f1U, 0x923f82a4U, 0xab1c5ed5U,
            0xd807aa98U, 0x12835b01U, 0x243185beU, 0x550c7dc3U,
            0x72be5d74U, 0x80deb1feU, 0x9bdc06a7U, 0xc19bf174U,
            0xe49b69c1U, 0xefbe4786U, 0x0fc19dc6U, 0x240ca1ccU,
            0x2de92c6fU, 0x4a7484aaU, 0x5cb0a9dcU, 0x76f988daU,
            0x983e5152U, 0xa831c66dU, 0xb00327c8U, 0xbf597fc7U,
            0xc6e00bf3U, 0xd5a79147U, 0x06ca6351U, 0x14292967U,
            0x27b70a85U, 0x2e1b2138U, 0x4d2c6dfcU, 0x53380d13U,
            0x650a7354U, 0x766a0abbU, 0x81c2c92eU, 0x92722c85U,
            0xa2bfe8a1U, 0xa81a664bU, 0xc24b8b70U, 0xc76c51a3U,
            0xd192e819U, 0xd6990624U, 0xf40e3585U, 0x106aa070U,
            0x19a4c116U, 0x1e376c08U, 0x2748774cU, 0x34b0bcb5U,
            0x391c0cb3U, 0x4ed8aa4aU, 0x5b9cca4fU, 0x682e6ff3U,
            0x748f82eeU, 0x78a5636fU, 0x84c87814U, 0x8cc70208U,
            0x90befffaU, 0xa4506cebU, 0xbef9a3f7U, 0xc67178f2U
        };

        std::array<uint32_t, 64> w{};
        for (size_t i = 0; i < 16; ++i) {
            const size_t idx = i * 4;
            w[i] = (static_cast<uint32_t>(block[idx]) << 24) |
                   (static_cast<uint32_t>(block[idx + 1]) << 16) |
                   (static_cast<uint32_t>(block[idx + 2]) << 8) |
                   (static_cast<uint32_t>(block[idx + 3]));
        }
        for (size_t i = 16; i < 64; ++i) {
            const uint32_t s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >> 3);
            const uint32_t s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >> 10);
            w[i] = w[i - 16] + s0 + w[i - 7] + s1;
        }

        uint32_t a = state_[0];
        uint32_t b = state_[1];
        uint32_t c = state_[2];
        uint32_t d = state_[3];
        uint32_t e = state_[4];
        uint32_t f = state_[5];
        uint32_t g = state_[6];
        uint32_t h = state_[7];

        for (size_t i = 0; i < 64; ++i) {
            const uint32_t S1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
            const uint32_t ch = (e & f) ^ ((~e) & g);
            const uint32_t temp1 = h + S1 + ch + K[i] + w[i];
            const uint32_t S0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
            const uint32_t maj = (a & b) ^ (a & c) ^ (b & c);
            const uint32_t temp2 = S0 + maj;

            h = g;
            g = f;
            f = e;
            e = d + temp1;
            d = c;
            c = b;
            b = a;
            a = temp1 + temp2;
        }

        state_[0] += a;
        state_[1] += b;
        state_[2] += c;
        state_[3] += d;
        state_[4] += e;
        state_[5] += f;
        state_[6] += g;
        state_[7] += h;
    }

    std::array<uint32_t, 8> state_{};
    std::array<uint8_t, 64> buffer_{};
    uint64_t bit_count_ = 0;
    size_t buf_len_ = 0;
};

} // namespace detail

struct ScheduleEntry {
    uint16_t id = 0;
    uint8_t day_mask = 0;            // Bit 0 = Sunday .. Bit 6 = Saturday
    uint16_t start_minute = 0;       // 0..1439
    uint32_t duration_sec = 0;
    uint8_t zone_mask = 0;
    bool fertigation_enabled = false;
    bool enabled = false;
};

enum class ScheduleStatus : uint8_t {
    OK = 0,
    NO_SCHEDULE = 1,
    INVALID_REVISION_TAG = 2,
    SHA256_MISMATCH = 3,
    EXPIRED_72H = 4,
    CLOCK_FAULT = 5,
    CAPACITY_EXCEEDED = 6
};

struct ScheduleDecision {
    bool should_run = false;
    bool expired = false;
    uint8_t zone_mask = 0;
    bool fertigation_enabled = false;
    uint16_t entry_id = 0;
    ScheduleStatus status = ScheduleStatus::NO_SCHEDULE;
};

class OfflineScheduleEngine {
public:
    static constexpr size_t MAX_ENTRIES = 16;
    static constexpr uint64_t MAX_OFFLINE_AGE_SEC = 72ULL * 3600ULL;

    static bool isValidSha256Hex(const char* hex) {
        if (hex == nullptr) {
            return false;
        }
        size_t len = 0;
        while (hex[len] != '\0') {
            const char ch = hex[len];
            const bool is_hex = (ch >= '0' && ch <= '9') ||
                                (ch >= 'a' && ch <= 'f') ||
                                (ch >= 'A' && ch <= 'F');
            if (!is_hex || len >= 64) {
                return false;
            }
            ++len;
        }
        return len == 64;
    }

    static void computeEntriesSha256(const ScheduleEntry* entries,
                                     size_t count,
                                     char out_hex[65]) {
        detail::DigestSha256 sha;
        const uint8_t count_bytes[2] = {
            static_cast<uint8_t>((count >> 8) & 0xFFU),
            static_cast<uint8_t>(count & 0xFFU)
        };
        sha.update(count_bytes, 2);
        for (size_t i = 0; i < count; ++i) {
            const ScheduleEntry& e = entries[i];
            const uint8_t serialized[12] = {
                static_cast<uint8_t>((e.id >> 8) & 0xFFU),
                static_cast<uint8_t>(e.id & 0xFFU),
                e.day_mask,
                static_cast<uint8_t>((e.start_minute >> 8) & 0xFFU),
                static_cast<uint8_t>(e.start_minute & 0xFFU),
                static_cast<uint8_t>((e.duration_sec >> 24) & 0xFFU),
                static_cast<uint8_t>((e.duration_sec >> 16) & 0xFFU),
                static_cast<uint8_t>((e.duration_sec >> 8) & 0xFFU),
                static_cast<uint8_t>(e.duration_sec & 0xFFU),
                e.zone_mask,
                static_cast<uint8_t>(e.fertigation_enabled ? 1U : 0U),
                static_cast<uint8_t>(e.enabled ? 1U : 0U)
            };
            sha.update(serialized, sizeof(serialized));
        }
        sha.finalizeHex(out_hex);
    }

    ScheduleStatus loadSchedule(const ScheduleEntry* entries,
                                size_t count,
                                const char* expected_sha256_hex,
                                uint64_t cloud_sync_epoch) {
        if (count > MAX_ENTRIES || (count > 0 && entries == nullptr)) {
            return ScheduleStatus::CAPACITY_EXCEEDED;
        }
        if (!isValidSha256Hex(expected_sha256_hex)) {
            return ScheduleStatus::INVALID_REVISION_TAG;
        }

        char computed[65] = {};
        computeEntriesSha256(entries, count, computed);
        if (!hexEqualsConstantTime(computed, expected_sha256_hex)) {
            return ScheduleStatus::SHA256_MISMATCH;
        }

        for (size_t i = 0; i < count; ++i) {
            entries_[i] = entries[i];
        }
        entry_count_ = count;
        std::memcpy(revision_sha256_, computed, 65);
        last_cloud_sync_epoch_ = cloud_sync_epoch;
        has_valid_schedule_ = true;
        return ScheduleStatus::OK;
    }

    bool refreshCloudSyncEpoch(uint64_t cloud_sync_epoch, const char* remote_sha256_hex) {
        if (!has_valid_schedule_ || !isValidSha256Hex(remote_sha256_hex)) {
            return false;
        }
        if (!hexEqualsConstantTime(revision_sha256_, remote_sha256_hex)) {
            return false;
        }
        last_cloud_sync_epoch_ = cloud_sync_epoch;
        return true;
    }

    bool isExpired(uint64_t now_epoch) const {
        if (!has_valid_schedule_ || now_epoch < last_cloud_sync_epoch_) {
            return true;
        }
        return (now_epoch - last_cloud_sync_epoch_) > MAX_OFFLINE_AGE_SEC;
    }

    ScheduleDecision evaluate(uint64_t now_epoch,
                              uint8_t weekday_0_to_6,
                              uint32_t second_of_day) const {
        if (!has_valid_schedule_) {
            return {false, false, 0, false, 0, ScheduleStatus::NO_SCHEDULE};
        }
        if (now_epoch < last_cloud_sync_epoch_) {
            return {false, true, 0, false, 0, ScheduleStatus::CLOCK_FAULT};
        }
        if ((now_epoch - last_cloud_sync_epoch_) > MAX_OFFLINE_AGE_SEC) {
            return {false, true, 0, false, 0, ScheduleStatus::EXPIRED_72H};
        }
        if (weekday_0_to_6 > 6 || second_of_day >= 86400U) {
            return {false, false, 0, false, 0, ScheduleStatus::CLOCK_FAULT};
        }

        const uint8_t today_bit = static_cast<uint8_t>(1U << weekday_0_to_6);
        for (size_t i = 0; i < entry_count_; ++i) {
            const ScheduleEntry& e = entries_[i];
            if (!e.enabled || e.zone_mask == 0 || e.duration_sec == 0) {
                continue;
            }
            if ((e.day_mask & today_bit) == 0) {
                continue;
            }
            const uint32_t start_sec = static_cast<uint32_t>(e.start_minute) * 60U;
            const uint32_t end_sec = start_sec + e.duration_sec;
            if (second_of_day >= start_sec && second_of_day < end_sec) {
                return {true, false, e.zone_mask, e.fertigation_enabled, e.id, ScheduleStatus::OK};
            }
        }
        return {false, false, 0, false, 0, ScheduleStatus::OK};
    }

    bool hasValidSchedule() const { return has_valid_schedule_; }
    size_t entryCount() const { return entry_count_; }
    uint64_t lastCloudSyncEpoch() const { return last_cloud_sync_epoch_; }
    const char* revisionSha256() const { return revision_sha256_; }

private:
    static char toLowerAscii(char c) {
        return (c >= 'A' && c <= 'F') ? static_cast<char>(c - 'A' + 'a') : c;
    }

    static bool hexEqualsConstantTime(const char* a, const char* b) {
        if (a == nullptr || b == nullptr) {
            return false;
        }
        uint8_t diff = 0;
        for (size_t i = 0; i < 64; ++i) {
            diff |= static_cast<uint8_t>(toLowerAscii(a[i]) ^ toLowerAscii(b[i]));
        }
        return diff == 0;
    }

    std::array<ScheduleEntry, MAX_ENTRIES> entries_{};
    size_t entry_count_ = 0;
    char revision_sha256_[65]{};
    uint64_t last_cloud_sync_epoch_ = 0;
    bool has_valid_schedule_ = false;
};

} // namespace firmware
} // namespace agrotwin

#endif // AGROTWIN_HYDRAULIC_EDGE_LOGIC_H
