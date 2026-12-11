from dataclasses import dataclass
from typing import Callable, Dict, FrozenSet, List, Optional, Sequence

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

VALID_TRANSITIONS: Dict[HydraulicState, FrozenSet[HydraulicState]] = {
    HydraulicState.IDLE: frozenset(
        {HydraulicState.PREPARING_VALVE, HydraulicState.SAFE_STOP}
    ),
    HydraulicState.PREPARING_VALVE: frozenset(
        {
            HydraulicState.WAITING_VALVE_ACK,
            HydraulicState.FAILED,
            HydraulicState.SAFE_STOP,
        }
    ),
    HydraulicState.WAITING_VALVE_ACK: frozenset(
        {
            HydraulicState.STABILIZING,
            HydraulicState.FAILED,
            HydraulicState.SAFE_STOP,
        }
    ),
    HydraulicState.STABILIZING: frozenset(
        {
            HydraulicState.STARTING_PUMP,
            HydraulicState.DRAINING,
            HydraulicState.CLOSING_VALVE,
            HydraulicState.FAILED,
            HydraulicState.SAFE_STOP,
        }
    ),
    HydraulicState.STARTING_PUMP: frozenset(
        {
            HydraulicState.WAITING_PUMP_ACK,
            HydraulicState.STOPPING_PUMP,
            HydraulicState.FAILED,
            HydraulicState.SAFE_STOP,
        }
    ),
    HydraulicState.WAITING_PUMP_ACK: frozenset(
        {
            HydraulicState.RUNNING,
            HydraulicState.STOPPING_PUMP,
            HydraulicState.FAILED,
            HydraulicState.SAFE_STOP,
        }
    ),
    HydraulicState.RUNNING: frozenset(
        {
            HydraulicState.STOPPING_PUMP,
            HydraulicState.FAILED,
            HydraulicState.SAFE_STOP,
        }
    ),
    HydraulicState.STOPPING_PUMP: frozenset(
        {
            HydraulicState.WAITING_PUMP_STOP_ACK,
            HydraulicState.SAFE_STOP,
            HydraulicState.FAILED,
        }
    ),
    HydraulicState.WAITING_PUMP_STOP_ACK: frozenset(
        {
            HydraulicState.DRAINING,
            HydraulicState.SAFE_STOP,
            HydraulicState.FAILED,
        }
    ),
    HydraulicState.DRAINING: frozenset(
        {
            HydraulicState.CLOSING_VALVE,
            HydraulicState.STARTING_PUMP,
            HydraulicState.SAFE_STOP,
            HydraulicState.FAILED,
        }
    ),
    HydraulicState.CLOSING_VALVE: frozenset(
        {
            HydraulicState.WAITING_VALVE_CLOSE_ACK,
            HydraulicState.SAFE_STOP,
            HydraulicState.FAILED,
        }
    ),
    HydraulicState.WAITING_VALVE_CLOSE_ACK: frozenset(
        {
            HydraulicState.IDLE,
            HydraulicState.SAFE_STOP,
            HydraulicState.FAILED,
        }
    ),
    HydraulicState.FAILED: frozenset(
        {
            HydraulicState.SAFE_STOP,
            HydraulicState.DRAINING,
            HydraulicState.CLOSING_VALVE,
            HydraulicState.IDLE,
        }
    ),
    HydraulicState.SAFE_STOP: frozenset(
        {
            HydraulicState.DRAINING,
            HydraulicState.CLOSING_VALVE,
            HydraulicState.IDLE,
        }
    ),
}


@dataclass(frozen=True)
class FertigationSafetyCheck:
    """Result of evaluating fertigation safety interlocks."""

    allowed: bool
    interlock_tripped: bool
    reason: Optional[str] = None


EventCallback = Callable[[str, str, Optional[str], Optional[str], Optional[str]], None]


class HydraulicSafetyFSM:
    """
    14-state Hydraulic Safety Finite State Machine.

    Enforces:
    - Strict state transition validation via VALID_TRANSITIONS.
    - Zero-Deadhead startup invariant: leaf (sub) valves -> root (main) valves open before pump starts.
    - Water-Hammer shutdown invariant: pump stops & drains before unshared valves close;
      if pump stop ACK fails, valves remain OPEN and FSM transitions to SAFE_STOP.
    - Fertigation acid/tank/pump safety interlocks.
    """

    def __init__(
        self,
        acid_safety_limit_ph: float = 5.0,
        on_transition: Optional[EventCallback] = None,
    ) -> None:
        self._state: HydraulicState = HydraulicState.IDLE
        self.acid_safety_limit_ph: float = acid_safety_limit_ph
        self._on_transition = on_transition
        self.transition_history: List[str] = [HydraulicState.IDLE.value]

    @property
    def state(self) -> HydraulicState:
        """Current hydraulic FSM state."""
        return self._state

    def transition(
        self,
        to_state: HydraulicState,
        reason: str = "",
        zone_id: Optional[str] = None,
    ) -> HydraulicState:
        """Validate and perform an FSM state transition."""
        if to_state not in VALID_TRANSITIONS[self._state]:
            raise HydraulicTransitionError(
                f"Invalid hydraulic transition from {self._state.value} to {to_state.value}"
            )
        from_state = self._state
        self._state = to_state
        self.transition_history.append(to_state.value)
        if self._on_transition is not None:
            self._on_transition(
                "HYDRAULIC_TRANSITION",
                reason or f"Transitioned {from_state.value} -> {to_state.value}",
                zone_id,
                from_state.value,
                to_state.value,
            )
        return self._state

    @staticmethod
    def assert_zero_deadhead(
        valves: Dict[str, ValveState],
        main_valve_id: str,
        sub_valve_ids: Sequence[str],
    ) -> None:
        """Verify leaf-to-root path is OPEN before allowing pump start."""
        if main_valve_id not in valves:
            raise HydraulicInvariantError(f"Main valve {main_valve_id} not registered")
        main_valve = valves[main_valve_id]
        if main_valve.status != ValveStatus.OPEN:
            raise HydraulicInvariantError(
                f"Zero-deadhead violation: main valve {main_valve_id} is {main_valve.status.value}"
            )
        open_subs = [
            sv_id
            for sv_id in sub_valve_ids
            if sv_id in valves and valves[sv_id].status == ValveStatus.OPEN
        ]
        if len(open_subs) != len(sub_valve_ids) or not open_subs:
            raise HydraulicInvariantError(
                "Zero-deadhead violation: all sub-valves must be OPEN before starting pump"
            )

    @staticmethod
    def assert_safe_to_close_valves(pump_running: bool) -> None:
        """Prevent water hammer by forbidding full valve closure while pump is running."""
        if pump_running:
            raise HydraulicInvariantError(
                "Water-hammer violation: cannot close hydraulic path while pump is running"
            )

    def startup_sequence(
        self,
        valves: Dict[str, ValveState],
        main_valve_id: str,
        sub_valve_ids: Sequence[str],
        zone_id: str,
        valve_ack_ok: bool = True,
        pump_ack_ok: bool = True,
        on_start_pump: Optional[Callable[[], None]] = None,
    ) -> List[str]:
        """
        Execute leaf-to-root valve opening before pump start.

        Returns ordered list of actuator operations performed (for audit/verification).
        """
        operations: List[str] = []

        if self._state == HydraulicState.IDLE:
            self.transition(
                HydraulicState.PREPARING_VALVE,
                f"Preparing leaf-to-root valves for {zone_id}",
                zone_id=zone_id,
            )
            for sv_id in sub_valve_ids:
                valves[sv_id].status = ValveStatus.OPENING
                valves[sv_id].ack_received = False
                operations.append(f"OPEN_SUB:{sv_id}")

            valves[main_valve_id].status = ValveStatus.OPENING
            valves[main_valve_id].ack_received = False
            operations.append(f"OPEN_MAIN:{main_valve_id}")

            self.transition(
                HydraulicState.WAITING_VALVE_ACK,
                f"Awaiting valve open ACK for {zone_id}",
                zone_id=zone_id,
            )

            if not valve_ack_ok:
                for sv_id in sub_valve_ids:
                    valves[sv_id].status = ValveStatus.FAULT
                valves[main_valve_id].status = ValveStatus.FAULT
                self.transition(
                    HydraulicState.FAILED,
                    f"Valve open ACK timeout for {zone_id}",
                    zone_id=zone_id,
                )
                return operations

            for sv_id in sub_valve_ids:
                valves[sv_id].status = ValveStatus.OPEN
                valves[sv_id].ack_received = True
            valves[main_valve_id].status = ValveStatus.OPEN
            valves[main_valve_id].ack_received = True

            self.transition(
                HydraulicState.STABILIZING,
                f"Hydraulic line stabilized for {zone_id}",
                zone_id=zone_id,
            )

            self.assert_zero_deadhead(valves, main_valve_id, sub_valve_ids)

            self.transition(
                HydraulicState.STARTING_PUMP,
                f"Starting VFD pump for {zone_id}",
                zone_id=zone_id,
            )
            operations.append("START_PUMP:PUMP-01")
            if on_start_pump is not None:
                on_start_pump()

            self.transition(
                HydraulicState.WAITING_PUMP_ACK,
                "Awaiting VFD pump run ACK",
                zone_id=zone_id,
            )

            if not pump_ack_ok:
                self.transition(
                    HydraulicState.FAILED,
                    "Pump start ACK timeout; aborting startup with valves open",
                    zone_id=zone_id,
                )
                return operations

            self.transition(
                HydraulicState.RUNNING,
                f"Irrigation running for {zone_id}",
                zone_id=zone_id,
            )
            return operations

        if self._state == HydraulicState.RUNNING:
            # Adding another zone while pump is already running: still open leaf-to-root
            for sv_id in sub_valve_ids:
                valves[sv_id].status = ValveStatus.OPENING
                operations.append(f"OPEN_SUB:{sv_id}")
            valves[main_valve_id].status = ValveStatus.OPENING
            operations.append(f"OPEN_MAIN:{main_valve_id}")
            if not valve_ack_ok:
                for sv_id in sub_valve_ids:
                    valves[sv_id].status = ValveStatus.FAULT
                valves[main_valve_id].status = ValveStatus.FAULT
                self.transition(
                    HydraulicState.SAFE_STOP,
                    f"Concurrent valve open ACK failure on {zone_id}",
                    zone_id=zone_id,
                )
                return operations
            for sv_id in sub_valve_ids:
                valves[sv_id].status = ValveStatus.OPEN
                valves[sv_id].ack_received = True
            valves[main_valve_id].status = ValveStatus.OPEN
            valves[main_valve_id].ack_received = True
            return operations

        raise HydraulicTransitionError(
            f"Cannot start irrigation while FSM is in state {self._state.value}"
        )

    def shutdown_sequence(
        self,
        valves: Dict[str, ValveState],
        valve_ids_to_close: Sequence[str],
        zone_id: str,
        pump_stop_ack_ok: bool = True,
        on_stop_pump: Optional[Callable[[], bool]] = None,
    ) -> List[str]:
        """
        Execute water-hammer-safe shutdown: stop pump & drain BEFORE closing unshared valves.

        If pump stop ACK fails, holds all valves OPEN and enters SAFE_STOP.
        """
        operations: List[str] = []

        if self._state == HydraulicState.IDLE:
            return operations

        if self._state in (
            HydraulicState.RUNNING,
            HydraulicState.STARTING_PUMP,
            HydraulicState.WAITING_PUMP_ACK,
        ):
            self.transition(
                HydraulicState.STOPPING_PUMP,
                f"Stopping pump before closing valves for {zone_id}",
                zone_id=zone_id,
            )
            operations.append("STOP_PUMP:PUMP-01")
            pump_stopped = True
            if on_stop_pump is not None:
                pump_stopped = on_stop_pump()

            self.transition(
                HydraulicState.WAITING_PUMP_STOP_ACK,
                "Awaiting VFD pump stop ACK",
                zone_id=zone_id,
            )

            if not pump_stop_ack_ok or not pump_stopped:
                self.transition(
                    HydraulicState.SAFE_STOP,
                    "Pump stop ACK failed; holding all open valves OPEN to prevent water hammer",
                    zone_id=zone_id,
                )
                operations.append("HOLD_VALVES_OPEN:SAFE_STOP")
                return operations

            self.transition(
                HydraulicState.DRAINING,
                "Draining header line pressure before valve closure",
                zone_id=zone_id,
            )
            operations.append("DRAIN_LINE")

        elif self._state in (
            HydraulicState.STABILIZING,
            HydraulicState.FAILED,
            HydraulicState.SAFE_STOP,
        ):
            if self._state != HydraulicState.DRAINING:
                self.transition(
                    HydraulicState.DRAINING,
                    f"Draining header before closing valves for {zone_id}",
                    zone_id=zone_id,
                )
                operations.append("DRAIN_LINE")

        self.transition(
            HydraulicState.CLOSING_VALVE,
            f"Closing unshared valves for {zone_id}",
            zone_id=zone_id,
        )
        for v_id in valve_ids_to_close:
            if v_id in valves:
                valves[v_id].status = ValveStatus.CLOSING
                operations.append(f"CLOSE_VALVE:{v_id}")

        self.transition(
            HydraulicState.WAITING_VALVE_CLOSE_ACK,
            f"Awaiting valve close ACK for {zone_id}",
            zone_id=zone_id,
        )
        for v_id in valve_ids_to_close:
            if v_id in valves:
                valves[v_id].status = ValveStatus.CLOSED
                valves[v_id].ack_received = True

        self.transition(
            HydraulicState.IDLE,
            f"Hydraulic system returned to IDLE after stopping {zone_id}",
            zone_id=zone_id,
        )
        return operations

    def evaluate_fertigation_safety(
        self,
        pump_running: bool,
        tanks: Sequence[FertigationTank],
        target_ph: float,
        ph_actual: float,
    ) -> FertigationSafetyCheck:
        """Evaluate all fertigation safety interlocks without raising."""
        if ph_actual < (self.acid_safety_limit_ph - 0.5):
            return FertigationSafetyCheck(
                allowed=False,
                interlock_tripped=True,
                reason=(
                    f"Acid safety interlock tripped: actual pH {ph_actual:.2f} "
                    f"is below emergency floor {self.acid_safety_limit_ph - 0.5:.2f}"
                ),
            )

        if target_ph < self.acid_safety_limit_ph:
            return FertigationSafetyCheck(
                allowed=False,
                interlock_tripped=False,
                reason=(
                    f"Target pH {target_ph:.2f} violates acid safety limit "
                    f"{self.acid_safety_limit_ph:.2f}"
                ),
            )

        if not pump_running or self._state != HydraulicState.RUNNING:
            return FertigationSafetyCheck(
                allowed=False,
                interlock_tripped=False,
                reason="Fertigation blocked: main pump is OFF or FSM is not RUNNING",
            )

        for tank in tanks:
            if tank.status in (TankStatus.CRITICAL, TankStatus.EMPTY):
                return FertigationSafetyCheck(
                    allowed=False,
                    interlock_tripped=False,
                    reason=f"Fertigation blocked: {tank.tank_id} status is {tank.status.value}",
                )

        return FertigationSafetyCheck(allowed=True, interlock_tripped=False, reason=None)

    def enforce_fertigation_safety(
        self,
        pump_running: bool,
        tanks: Sequence[FertigationTank],
        target_ph: float,
        ph_actual: float,
    ) -> None:
        """Enforce fertigation safety interlocks, raising FertigationSafetyError if blocked."""
        decision = self.evaluate_fertigation_safety(
            pump_running=pump_running,
            tanks=tanks,
            target_ph=target_ph,
            ph_actual=ph_actual,
        )
        if not decision.allowed:
            raise FertigationSafetyError(decision.reason or "Fertigation blocked by safety interlock")
