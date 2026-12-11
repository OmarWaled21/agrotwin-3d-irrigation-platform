from typing import Dict

import pytest

from app.core.exceptions import (
    FertigationSafetyError,
    HydraulicInvariantError,
    HydraulicTransitionError,
)
from app.schemas.farm import (
    FertigationTank,
    HydraulicState,
    TankStatus,
    ValveState,
    ValveStatus,
)
from app.services.hydraulic_fsm import VALID_TRANSITIONS, HydraulicSafetyFSM


def _build_valves() -> Dict[str, ValveState]:
    return {
        "MV-01": ValveState(valve_id="MV-01", kind="MAIN", zone_id="ZONE-A"),
        "SV-01": ValveState(valve_id="SV-01", kind="SUB", zone_id="ZONE-A"),
        "SV-02": ValveState(valve_id="SV-02", kind="SUB", zone_id="ZONE-A"),
    }


def _build_tanks(status: TankStatus = TankStatus.OK) -> list[FertigationTank]:
    return [
        FertigationTank(
            tank_id="TANK-EC-1",
            label="NPK",
            chemical="NPK",
            capacity_liters=500.0,
            level_liters=400.0 if status == TankStatus.OK else 20.0,
            level_pct=80.0 if status == TankStatus.OK else 4.0,
            status=status,
            dosing_rate_lph=4.0,
        ),
        FertigationTank(
            tank_id="TANK-PH-1",
            label="Acid",
            chemical="H3PO4",
            capacity_liters=250.0,
            level_liters=200.0,
            level_pct=80.0,
            status=TankStatus.OK,
            dosing_rate_lph=1.2,
        ),
    ]


def test_all_14_states_present_in_valid_transitions_matrix() -> None:
    assert len(HydraulicState) == 14
    assert set(VALID_TRANSITIONS.keys()) == set(HydraulicState)


def test_valid_14_state_transitions_and_startup_shutdown_cycle() -> None:
    fsm = HydraulicSafetyFSM(acid_safety_limit_ph=5.0)
    valves = _build_valves()

    ops = fsm.startup_sequence(
        valves=valves,
        main_valve_id="MV-01",
        sub_valve_ids=["SV-01", "SV-02"],
        zone_id="ZONE-A",
    )
    assert fsm.state == HydraulicState.RUNNING
    assert ops == [
        "OPEN_SUB:SV-01",
        "OPEN_SUB:SV-02",
        "OPEN_MAIN:MV-01",
        "START_PUMP:PUMP-01",
    ]
    assert all(v.status == ValveStatus.OPEN for v in valves.values())

    stop_ops = fsm.shutdown_sequence(
        valves=valves,
        valve_ids_to_close=["MV-01", "SV-01", "SV-02"],
        zone_id="ZONE-A",
    )
    assert fsm.state == HydraulicState.IDLE
    assert stop_ops[0] == "STOP_PUMP:PUMP-01"
    assert stop_ops[1] == "DRAIN_LINE"
    assert all(v.status == ValveStatus.CLOSED for v in valves.values())

    # Verify FAILED -> SAFE_STOP -> DRAINING -> CLOSING_VALVE -> WAITING_VALVE_CLOSE_ACK -> IDLE
    fsm_recover = HydraulicSafetyFSM()
    fsm_recover.transition(HydraulicState.PREPARING_VALVE)
    fsm_recover.transition(HydraulicState.FAILED)
    fsm_recover.transition(HydraulicState.SAFE_STOP)
    fsm_recover.transition(HydraulicState.DRAINING)
    fsm_recover.transition(HydraulicState.CLOSING_VALVE)
    fsm_recover.transition(HydraulicState.WAITING_VALVE_CLOSE_ACK)
    fsm_recover.transition(HydraulicState.IDLE)
    assert fsm_recover.state == HydraulicState.IDLE


def test_invalid_transition_raises_hydraulic_transition_error() -> None:
    fsm = HydraulicSafetyFSM()
    with pytest.raises(HydraulicTransitionError):
        fsm.transition(HydraulicState.RUNNING)

    with pytest.raises(HydraulicTransitionError):
        fsm.transition(HydraulicState.CLOSING_VALVE)


def test_zero_deadhead_enforces_valve_before_pump_order() -> None:
    fsm = HydraulicSafetyFSM()
    valves = _build_valves()

    # Attempting to verify zero-deadhead with closed valves must fail
    with pytest.raises(HydraulicInvariantError):
        fsm.assert_zero_deadhead(valves, "MV-01", ["SV-01", "SV-02"])

    # If valve ACK fails, pump must NEVER start and FSM lands in FAILED
    pump_started = False

    def mark_pump() -> None:
        nonlocal pump_started
        pump_started = True

    ops = fsm.startup_sequence(
        valves=valves,
        main_valve_id="MV-01",
        sub_valve_ids=["SV-01", "SV-02"],
        zone_id="ZONE-A",
        valve_ack_ok=False,
        on_start_pump=mark_pump,
    )
    assert not pump_started
    assert fsm.state == HydraulicState.FAILED
    assert "START_PUMP:PUMP-01" not in ops


def test_pump_stop_timeout_transitions_to_safe_stop_and_holds_valves_open() -> None:
    fsm = HydraulicSafetyFSM()
    valves = _build_valves()

    fsm.startup_sequence(
        valves=valves,
        main_valve_id="MV-01",
        sub_valve_ids=["SV-01", "SV-02"],
        zone_id="ZONE-A",
    )
    assert fsm.state == HydraulicState.RUNNING

    # Guard prevents closing valves while pump is running
    with pytest.raises(HydraulicInvariantError):
        fsm.assert_safe_to_close_valves(pump_running=True)

    ops = fsm.shutdown_sequence(
        valves=valves,
        valve_ids_to_close=["MV-01", "SV-01", "SV-02"],
        zone_id="ZONE-A",
        pump_stop_ack_ok=False,
        on_stop_pump=lambda: False,
    )
    assert fsm.state == HydraulicState.SAFE_STOP
    assert "HOLD_VALVES_OPEN:SAFE_STOP" in ops
    assert all(v.status == ValveStatus.OPEN for v in valves.values())


def test_fertigation_safety_interlocks() -> None:
    fsm = HydraulicSafetyFSM(acid_safety_limit_ph=5.0)
    valves = _build_valves()
    tanks_ok = _build_tanks(TankStatus.OK)

    # Blocked when pump is OFF
    with pytest.raises(FertigationSafetyError, match="pump is OFF"):
        fsm.enforce_fertigation_safety(
            pump_running=False,
            tanks=tanks_ok,
            target_ph=6.0,
            ph_actual=6.0,
        )

    # Transition FSM to RUNNING
    fsm.startup_sequence(valves, "MV-01", ["SV-01", "SV-02"], "ZONE-A")

    # Blocked when target_ph < 5.0
    with pytest.raises(FertigationSafetyError, match="acid safety limit"):
        fsm.enforce_fertigation_safety(
            pump_running=True,
            tanks=tanks_ok,
            target_ph=4.8,
            ph_actual=5.8,
        )

    # Auto-trips interlock when actual pH < 5.0 - 0.5 (4.5)
    decision = fsm.evaluate_fertigation_safety(
        pump_running=True,
        tanks=tanks_ok,
        target_ph=5.8,
        ph_actual=4.3,
    )
    assert not decision.allowed
    assert decision.interlock_tripped is True

    # Blocked when tank is CRITICAL or EMPTY
    tanks_crit = _build_tanks(TankStatus.CRITICAL)
    with pytest.raises(FertigationSafetyError, match="CRITICAL"):
        fsm.enforce_fertigation_safety(
            pump_running=True,
            tanks=tanks_crit,
            target_ph=6.0,
            ph_actual=6.0,
        )

    tanks_empty = _build_tanks(TankStatus.EMPTY)
    with pytest.raises(FertigationSafetyError, match="EMPTY"):
        fsm.enforce_fertigation_safety(
            pump_running=True,
            tanks=tanks_empty,
            target_ph=6.0,
            ph_actual=6.0,
        )

    # Allowed when pump ON, FSM RUNNING, tanks OK, pH safe
    valid = fsm.evaluate_fertigation_safety(
        pump_running=True,
        tanks=tanks_ok,
        target_ph=5.8,
        ph_actual=5.8,
    )
    assert valid.allowed is True
    assert valid.interlock_tripped is False
