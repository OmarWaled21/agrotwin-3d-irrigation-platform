import threading
from datetime import datetime, timezone
from typing import Dict, List, Optional

from app.core.config import Settings, get_settings
from app.core.exceptions import (
    EmergencyStopActiveError,
    FertigationSafetyError,
    ZoneNotFoundError,
)
from app.repositories.telemetry_repo import ITelemetryRepository
from app.schemas.farm import (
    AuditEventSchema,
    ControlMode,
    ET0Result,
    FarmSnapshot,
    FertigationRecipeName,
    FertigationSystemState,
    FertigationTank,
    HydraulicState,
    IrrigationCommand,
    PumpState,
    RecipeUpdate,
    SoilType,
    TankStatus,
    ValveState,
    ValveStatus,
    WeatherTelemetry,
    ZoneState,
)
from app.services.hydraulic_fsm import HydraulicSafetyFSM
from app.services.penman_monteith import PenmanMonteithService

RECIPE_PRESETS: Dict[FertigationRecipeName, Dict[str, float]] = {
    FertigationRecipeName.BALANCED: {
        "ec": 1.8,
        "ph": 6.2,
        "ec1_lph": 4.0,
        "ec2_lph": 3.0,
        "ph_lph": 1.2,
    },
    FertigationRecipeName.VEGETATIVE: {
        "ec": 2.1,
        "ph": 6.0,
        "ec1_lph": 6.0,
        "ec2_lph": 2.5,
        "ph_lph": 1.5,
    },
    FertigationRecipeName.FLOWERING: {
        "ec": 2.2,
        "ph": 5.9,
        "ec1_lph": 3.5,
        "ec2_lph": 5.5,
        "ph_lph": 1.6,
    },
    FertigationRecipeName.FRUITING: {
        "ec": 2.4,
        "ph": 5.8,
        "ec1_lph": 5.0,
        "ec2_lph": 6.0,
        "ph_lph": 1.8,
    },
}


class FarmSimulatorService:
    """
    Core digital twin simulator coordinating:
    - 4 agricultural zones (Clay & Sandy soil physics)
    - 4 main valves (MV-01..04) and 10 sub-valves (SV-01..10)
    - 15 kW / 3000 RPM VFD main pump
    - 3 fertigation tanks with acid & level safety interlocks
    - FAO-56 Penman-Monteith ET0 calculation
    - 14-state Hydraulic Safety FSM
    - AUTO_SMART hysteresis with et0Adjustment
    """

    def __init__(
        self,
        repository: ITelemetryRepository,
        settings: Optional[Settings] = None,
    ) -> None:
        self._repo = repository
        self._settings = settings or get_settings()
        self._lock = threading.RLock()

        self._fsm = HydraulicSafetyFSM(
            acid_safety_limit_ph=self._settings.acid_safety_limit_ph,
            on_transition=self._handle_fsm_event,
        )

        self._simulation_time_seconds: float = 0.0
        self._control_mode: ControlMode = ControlMode.MANUAL
        self._estop_active: bool = False
        self._last_event_msg: Optional[str] = "System initialized in IDLE state"

        self._weather = WeatherTelemetry()
        self._et0: ET0Result = PenmanMonteithService.calculate_from_weather(self._weather)
        self._pump = PumpState()

        self._valves: Dict[str, ValveState] = self._build_initial_valves()
        self._zones: Dict[str, ZoneState] = self._build_initial_zones()
        self._fertigation = self._build_initial_fertigation()

        self._recompute_thresholds()
        self._repo.log_event(
            event_type="SYSTEM_INIT",
            message="AgroTwin 3D digital twin simulator initialized",
            severity="INFO",
            to_state=self._fsm.state.value,
        )

    def _build_initial_valves(self) -> Dict[str, ValveState]:
        zone_valve_map = {
            "ZONE-A": ("MV-01", ["SV-01", "SV-02", "SV-03"]),
            "ZONE-B": ("MV-02", ["SV-04", "SV-05"]),
            "ZONE-C": ("MV-03", ["SV-06", "SV-07", "SV-08"]),
            "ZONE-D": ("MV-04", ["SV-09", "SV-10"]),
        }
        valves: Dict[str, ValveState] = {}
        for zone_id, (main_id, sub_ids) in zone_valve_map.items():
            valves[main_id] = ValveState(
                valve_id=main_id, kind="MAIN", zone_id=zone_id, status=ValveStatus.CLOSED
            )
            for sv_id in sub_ids:
                valves[sv_id] = ValveState(
                    valve_id=sv_id, kind="SUB", zone_id=zone_id, status=ValveStatus.CLOSED
                )
        return valves

    def _build_initial_zones(self) -> Dict[str, ZoneState]:
        et0_adj = self._compute_et0_adjustment(self._et0.et0_mm_day)
        configs = [
            (
                "ZONE-A",
                "Zone A - Open Crops",
                "Open Crops",
                SoilType.CLAY,
                4.2,
                1.05,
                72.0,
                58.0,
                78.0,
                "MV-01",
                ["SV-01", "SV-02", "SV-03"],
            ),
            (
                "ZONE-B",
                "Zone B - Palm Orchard",
                "Palm Orchard",
                SoilType.SANDY,
                5.5,
                0.95,
                65.0,
                52.0,
                74.0,
                "MV-02",
                ["SV-04", "SV-05"],
            ),
            (
                "ZONE-C",
                "Zone C - Olive and Citrus",
                "Olive/Citrus",
                SoilType.CLAY,
                6.0,
                0.75,
                60.0,
                55.0,
                76.0,
                "MV-03",
                ["SV-06", "SV-07", "SV-08"],
            ),
            (
                "ZONE-D",
                "Zone D - Forage and Vegetables",
                "Forage/Veg",
                SoilType.SANDY,
                3.8,
                1.10,
                75.0,
                54.0,
                78.0,
                "MV-04",
                ["SV-09", "SV-10"],
            ),
        ]
        zones: Dict[str, ZoneState] = {}
        for (
            zid,
            name,
            crop,
            soil,
            area,
            kc,
            moisture,
            low_t,
            high_t,
            mv,
            svs,
        ) in configs:
            zones[zid] = ZoneState(
                zone_id=zid,
                name=name,
                crop_type=crop,
                soil_type=soil,
                area_hectares=area,
                kc=kc,
                moisture_pct=moisture,
                moisture_low_threshold=low_t,
                moisture_high_threshold=high_t,
                et0_adjustment_pct=et0_adj,
                effective_low_threshold=min(95.0, round(low_t + et0_adj, 2)),
                effective_high_threshold=min(98.0, round(high_t + et0_adj, 2)),
                main_valve_id=mv,
                sub_valve_ids=svs,
            )
        return zones

    def _build_initial_fertigation(self) -> FertigationSystemState:
        preset = RECIPE_PRESETS[FertigationRecipeName.BALANCED]
        tanks = [
            FertigationTank(
                tank_id="TANK-EC-1",
                label="NPK Macro Nutrient Tank",
                chemical="NPK 20-20-20",
                capacity_liters=500.0,
                level_liters=420.0,
                level_pct=84.0,
                status=TankStatus.OK,
                dosing_rate_lph=preset["ec1_lph"],
            ),
            FertigationTank(
                tank_id="TANK-EC-2",
                label="Calcium and Micronutrients Tank",
                chemical="Ca(NO3)2 + Trace",
                capacity_liters=500.0,
                level_liters=390.0,
                level_pct=78.0,
                status=TankStatus.OK,
                dosing_rate_lph=preset["ec2_lph"],
            ),
            FertigationTank(
                tank_id="TANK-PH-1",
                label="pH Acid Buffer Tank",
                chemical="H3PO4 Buffer",
                capacity_liters=250.0,
                level_liters=185.0,
                level_pct=74.0,
                status=TankStatus.OK,
                dosing_rate_lph=preset["ph_lph"],
            ),
        ]
        return FertigationSystemState(
            active_recipe=FertigationRecipeName.BALANCED,
            dosing_active=False,
            target_ec_ms_cm=preset["ec"],
            actual_ec_ms_cm=preset["ec"],
            target_ph=preset["ph"],
            actual_ph=preset["ph"],
            acid_safety_limit_ph=self._settings.acid_safety_limit_ph,
            interlock_tripped=False,
            interlock_reason=None,
            tanks=tanks,
        )

    def _handle_fsm_event(
        self,
        event_type: str,
        message: str,
        zone_id: Optional[str],
        from_state: Optional[str],
        to_state: Optional[str],
    ) -> None:
        self._last_event_msg = message
        severity = "CRITICAL" if to_state in ("FAILED", "SAFE_STOP") else "INFO"
        self._repo.log_event(
            event_type=event_type,
            message=message,
            severity=severity,
            zone_id=zone_id,
            from_state=from_state,
            to_state=to_state,
        )

    @staticmethod
    def _compute_et0_adjustment(et0_mm_day: float) -> float:
        """Compute moisture threshold hysteresis shift (%) based on ET0 demand."""
        raw = (et0_mm_day - 4.0) * 1.5
        return round(max(-5.0, min(10.0, raw)), 2)

    def _recompute_thresholds(self) -> None:
        self._et0 = PenmanMonteithService.calculate_from_weather(self._weather)
        adj = self._compute_et0_adjustment(self._et0.et0_mm_day)
        for zone in self._zones.values():
            zone.et0_adjustment_pct = adj
            zone.effective_low_threshold = round(
                max(10.0, min(90.0, zone.moisture_low_threshold + adj)), 2
            )
            zone.effective_high_threshold = round(
                max(
                    zone.effective_low_threshold + 5.0,
                    min(98.0, zone.moisture_high_threshold + adj),
                ),
                2,
            )

    def _update_pump_hydraulics(self) -> None:
        active_zones = [z for z in self._zones.values() if z.is_irrigating]
        if not active_zones or self._estop_active or not self._pump.is_running:
            self._pump.is_running = False
            self._pump.rpm = 0
            self._pump.frequency_hz = 0.0
            self._pump.power_kw = 0.0
            self._pump.flow_lpm = 0.0
            self._pump.pressure_bar = 0.0
            self._pump.ack_running = False
            self._pump.ack_stopped = True
            for z in self._zones.values():
                z.flow_lpm = 0.0
            return

        total_flow = 0.0
        for z in active_zones:
            zone_flow = 140.0 if z.soil_type == SoilType.SANDY else 110.0
            z.flow_lpm = zone_flow
            total_flow += zone_flow

        load_ratio = min(1.0, len(active_zones) / 4.0)
        self._pump.flow_lpm = round(total_flow, 2)
        self._pump.frequency_hz = round(32.0 + 18.0 * load_ratio, 2)
        self._pump.rpm = int(round((self._pump.frequency_hz / 50.0) * self._pump.max_rpm))
        self._pump.pressure_bar = round(2.4 + 1.4 * load_ratio, 2)
        self._pump.power_kw = round(3.8 + 11.2 * (load_ratio ** 1.2), 2)
        self._pump.ack_running = True
        self._pump.ack_stopped = False

    def _start_pump_callback(self) -> None:
        self._pump.is_running = True
        self._pump.ack_stopped = False
        self._pump.ack_running = True

    def _stop_pump_callback(self) -> bool:
        self._pump.is_running = False
        self._pump.rpm = 0
        self._pump.frequency_hz = 0.0
        self._pump.power_kw = 0.0
        self._pump.flow_lpm = 0.0
        self._pump.pressure_bar = 0.0
        self._pump.ack_running = False
        self._pump.ack_stopped = True
        return True

    @staticmethod
    def _classify_tank_status(level_pct: float) -> TankStatus:
        if level_pct <= 0.0:
            return TankStatus.EMPTY
        if level_pct <= 10.0:
            return TankStatus.CRITICAL
        if level_pct <= 25.0:
            return TankStatus.LOW
        return TankStatus.OK

    def _get_zone_or_raise(self, zone_id: str) -> ZoneState:
        zone = self._zones.get(zone_id)
        if zone is None:
            raise ZoneNotFoundError(f"Irrigation zone {zone_id} does not exist")
        return zone

    def get_snapshot(self) -> FarmSnapshot:
        """Return a consistent snapshot of the entire farm digital twin."""
        with self._lock:
            for z in self._zones.values():
                z.hydraulic_state = self._fsm.state
            return FarmSnapshot(
                timestamp=datetime.now(timezone.utc),
                simulation_time_seconds=round(self._simulation_time_seconds, 2),
                control_mode=self._control_mode,
                hydraulic_state=self._fsm.state,
                estop_active=self._estop_active,
                pump=self._pump.model_copy(deep=True),
                zones=[z.model_copy(deep=True) for z in self._zones.values()],
                valves={k: v.model_copy(deep=True) for k, v in self._valves.items()},
                fertigation=self._fertigation.model_copy(deep=True),
                weather=self._weather.model_copy(deep=True),
                et0=self._et0.model_copy(deep=True),
                last_event=self._last_event_msg,
            )

    def start_zone_irrigation(
        self,
        zone_id: str,
        command: Optional[IrrigationCommand] = None,
    ) -> FarmSnapshot:
        """Start irrigation on a zone following strict leaf-to-root zero-deadhead FSM."""
        cmd = command or IrrigationCommand()
        with self._lock:
            if self._estop_active:
                raise EmergencyStopActiveError(
                    "Cannot start irrigation while Emergency Stop (E-STOP) is active"
                )
            zone = self._get_zone_or_raise(zone_id)
            if zone.is_irrigating:
                return self.get_snapshot()

            if cmd.target_ph is not None:
                self._fertigation.target_ph = cmd.target_ph

            if cmd.enable_fertigation:
                if self._fertigation.target_ph < self._settings.acid_safety_limit_ph:
                    raise FertigationSafetyError(
                        f"Target pH {self._fertigation.target_ph:.2f} violates acid safety limit "
                        f"{self._settings.acid_safety_limit_ph:.2f}"
                    )

            zone_et = PenmanMonteithService.calculate_from_weather(
                self._weather, kc=zone.kc
            )
            zone.target_duration_min = cmd.duration_min or zone_et.recommended_duration_min
            zone.elapsed_seconds = 0.0

            self._fsm.startup_sequence(
                valves=self._valves,
                main_valve_id=zone.main_valve_id,
                sub_valve_ids=zone.sub_valve_ids,
                zone_id=zone.zone_id,
                valve_ack_ok=not cmd.simulate_valve_ack_failure,
                pump_ack_ok=not cmd.simulate_pump_ack_failure,
                on_start_pump=self._start_pump_callback,
            )

            if self._fsm.state == HydraulicState.RUNNING:
                zone.is_irrigating = True
                zone.fertigation_enabled = cmd.enable_fertigation
                self._update_pump_hydraulics()
                if cmd.enable_fertigation:
                    safety = self._fsm.evaluate_fertigation_safety(
                        pump_running=self._pump.is_running,
                        tanks=self._fertigation.tanks,
                        target_ph=self._fertigation.target_ph,
                        ph_actual=self._fertigation.actual_ph,
                    )
                    self._fertigation.dosing_active = safety.allowed
                    self._fertigation.interlock_tripped = safety.interlock_tripped
                    self._fertigation.interlock_reason = safety.reason
                    if not safety.allowed:
                        raise FertigationSafetyError(
                            safety.reason or "Fertigation blocked by safety interlock"
                        )
                self._last_event_msg = f"Zone {zone_id} irrigation started"
                self._repo.log_event(
                    event_type="ZONE_IRRIGATION_STARTED",
                    message=self._last_event_msg,
                    severity="INFO",
                    zone_id=zone_id,
                    to_state=self._fsm.state.value,
                )
            else:
                self._pump.is_running = False
                self._update_pump_hydraulics()

            snapshot = self.get_snapshot()
            self._repo.save_snapshot(snapshot)
            return snapshot

    def stop_zone_irrigation(
        self,
        zone_id: str,
        simulate_pump_stop_ack_failure: bool = False,
    ) -> FarmSnapshot:
        """Stop irrigation on a zone following water-hammer-safe pump-before-valve shutdown."""
        with self._lock:
            zone = self._get_zone_or_raise(zone_id)
            if not zone.is_irrigating and self._fsm.state == HydraulicState.IDLE:
                return self.get_snapshot()

            other_active = [
                z for z in self._zones.values() if z.is_irrigating and z.zone_id != zone_id
            ]
            unshared_valves = [zone.main_valve_id, *zone.sub_valve_ids]

            if other_active:
                # Other zones are still active; only close this zone's unshared valves
                zone.is_irrigating = False
                zone.fertigation_enabled = False
                zone.flow_lpm = 0.0
                for v_id in unshared_valves:
                    self._valves[v_id].status = ValveStatus.CLOSED
                    self._valves[v_id].ack_received = True
                self._update_pump_hydraulics()
                self._last_event_msg = (
                    f"Zone {zone_id} stopped; pump remains running for active zones"
                )
                self._repo.log_event(
                    event_type="ZONE_IRRIGATION_STOPPED",
                    message=self._last_event_msg,
                    severity="INFO",
                    zone_id=zone_id,
                    from_state=self._fsm.state.value,
                    to_state=self._fsm.state.value,
                )
            else:
                # Last active zone: stop pump & drain BEFORE closing valves
                self._fertigation.dosing_active = False
                self._fsm.shutdown_sequence(
                    valves=self._valves,
                    valve_ids_to_close=unshared_valves,
                    zone_id=zone_id,
                    pump_stop_ack_ok=not simulate_pump_stop_ack_failure,
                    on_stop_pump=(
                        (lambda: False)
                        if simulate_pump_stop_ack_failure
                        else self._stop_pump_callback
                    ),
                )
                zone.is_irrigating = False
                zone.fertigation_enabled = False
                zone.flow_lpm = 0.0
                if self._fsm.state == HydraulicState.SAFE_STOP:
                    # Water-hammer prevention: pump stop ACK failed, valves stay OPEN
                    self._last_event_msg = (
                        f"SAFE_STOP active for {zone_id}: valves held OPEN on pump stop ACK failure"
                    )
                else:
                    self._update_pump_hydraulics()
                    self._last_event_msg = f"Zone {zone_id} stopped cleanly"

            snapshot = self.get_snapshot()
            self._repo.save_snapshot(snapshot)
            return snapshot

    def set_control_mode(self, mode: ControlMode) -> FarmSnapshot:
        """Update farm irrigation control mode (MANUAL, AUTO_SMART, TIMER)."""
        with self._lock:
            prev = self._control_mode
            self._control_mode = mode
            self._last_event_msg = f"Control mode changed from {prev.value} to {mode.value}"
            self._repo.log_event(
                event_type="MODE_CHANGED",
                message=self._last_event_msg,
                severity="INFO",
                from_state=prev.value,
                to_state=mode.value,
            )
            return self.get_snapshot()

    def set_fertigation_recipe(self, update: RecipeUpdate) -> FarmSnapshot:
        """Update active fertigation recipe and validate safety pH limit."""
        with self._lock:
            preset = RECIPE_PRESETS[update.recipe]
            new_ph = update.target_ph if update.target_ph is not None else preset["ph"]
            new_ec = (
                update.target_ec_ms_cm
                if update.target_ec_ms_cm is not None
                else preset["ec"]
            )

            if new_ph < self._settings.acid_safety_limit_ph:
                raise FertigationSafetyError(
                    f"Recipe target pH {new_ph:.2f} violates acid safety limit "
                    f"{self._settings.acid_safety_limit_ph:.2f}"
                )

            self._fertigation.active_recipe = update.recipe
            self._fertigation.target_ph = new_ph
            self._fertigation.target_ec_ms_cm = new_ec

            dosing_rates = {
                "TANK-EC-1": preset["ec1_lph"],
                "TANK-EC-2": preset["ec2_lph"],
                "TANK-PH-1": preset["ph_lph"],
            }
            for tank in self._fertigation.tanks:
                if tank.tank_id in dosing_rates:
                    tank.dosing_rate_lph = dosing_rates[tank.tank_id]

            self._last_event_msg = (
                f"Fertigation recipe updated to {update.recipe.value} "
                f"(EC={new_ec:.2f} mS/cm, pH={new_ph:.2f})"
            )
            self._repo.log_event(
                event_type="RECIPE_UPDATED",
                message=self._last_event_msg,
                severity="INFO",
            )
            return self.get_snapshot()

    def trigger_estop(self, reason: str = "Operator triggered Emergency Stop") -> FarmSnapshot:
        """Immediately halt pump, block dosing, and enter SAFE_STOP."""
        with self._lock:
            self._estop_active = True
            self._control_mode = ControlMode.MANUAL
            self._fertigation.dosing_active = False
            self._stop_pump_callback()

            for zone in self._zones.values():
                zone.is_irrigating = False
                zone.fertigation_enabled = False
                zone.flow_lpm = 0.0

            if self._fsm.state != HydraulicState.SAFE_STOP:
                self._fsm.transition(
                    HydraulicState.SAFE_STOP,
                    reason=reason,
                )

            self._last_event_msg = f"E-STOP ACTIVE: {reason}"
            self._repo.log_event(
                event_type="EMERGENCY_STOP",
                message=self._last_event_msg,
                severity="CRITICAL",
                to_state=HydraulicState.SAFE_STOP.value,
            )
            snapshot = self.get_snapshot()
            self._repo.save_snapshot(snapshot)
            return snapshot

    def reset_estop(self) -> FarmSnapshot:
        """Reset active E-STOP, drain/close any open valves safely, and return FSM to IDLE."""
        with self._lock:
            if not self._estop_active and self._fsm.state == HydraulicState.IDLE:
                return self.get_snapshot()

            self._stop_pump_callback()
            open_valve_ids = [
                v_id
                for v_id, v in self._valves.items()
                if v.status != ValveStatus.CLOSED
            ]
            if self._fsm.state in (HydraulicState.SAFE_STOP, HydraulicState.FAILED):
                self._fsm.shutdown_sequence(
                    valves=self._valves,
                    valve_ids_to_close=open_valve_ids,
                    zone_id="ALL",
                    pump_stop_ack_ok=True,
                    on_stop_pump=self._stop_pump_callback,
                )
            for v in self._valves.values():
                v.status = ValveStatus.CLOSED
                v.ack_received = True

            self._estop_active = False
            if self._fertigation.actual_ph >= (self._settings.acid_safety_limit_ph - 0.5):
                self._fertigation.interlock_tripped = False
                self._fertigation.interlock_reason = None

            self._last_event_msg = "E-STOP reset completed; hydraulic system IDLE"
            self._repo.log_event(
                event_type="ESTOP_RESET",
                message=self._last_event_msg,
                severity="INFO",
                to_state=self._fsm.state.value,
            )
            snapshot = self.get_snapshot()
            self._repo.save_snapshot(snapshot)
            return snapshot

    def update_weather(self, weather: WeatherTelemetry) -> FarmSnapshot:
        """Update meteorological telemetry and recompute ET0 & hysteresis thresholds."""
        with self._lock:
            self._weather = weather
            self._recompute_thresholds()
            return self.get_snapshot()

    def step_simulation(self, seconds: float = 1.0) -> FarmSnapshot:
        """Advance physical simulation by `seconds`."""
        with self._lock:
            self._simulation_time_seconds += seconds
            self._recompute_thresholds()

            et_demand_factor = max(0.4, self._et0.et0_mm_day / 5.0)

            for zone in self._zones.values():
                if zone.is_irrigating and self._pump.is_running:
                    zone.elapsed_seconds += seconds
                    absorption_rate = (
                        0.09 if zone.soil_type == SoilType.SANDY else 0.05
                    )
                    zone.moisture_pct = round(
                        min(98.0, zone.moisture_pct + absorption_rate * seconds), 3
                    )
                else:
                    drainage_rate = (
                        0.025 if zone.soil_type == SoilType.SANDY else 0.012
                    ) * et_demand_factor
                    zone.moisture_pct = round(
                        max(5.0, zone.moisture_pct - drainage_rate * seconds), 3
                    )

            # Fertigation tank depletion & pH interlock check
            any_fertigating = any(
                z.is_irrigating and z.fertigation_enabled for z in self._zones.values()
            )
            if any_fertigating and self._pump.is_running and not self._estop_active:
                safety = self._fsm.evaluate_fertigation_safety(
                    pump_running=self._pump.is_running,
                    tanks=self._fertigation.tanks,
                    target_ph=self._fertigation.target_ph,
                    ph_actual=self._fertigation.actual_ph,
                )
                if safety.allowed:
                    self._fertigation.dosing_active = True
                    hours = seconds / 3600.0
                    for tank in self._fertigation.tanks:
                        depleted = tank.dosing_rate_lph * hours
                        tank.level_liters = round(
                            max(0.0, tank.level_liters - depleted), 4
                        )
                        tank.level_pct = round(
                            (tank.level_liters / tank.capacity_liters) * 100.0, 2
                        )
                        tank.status = self._classify_tank_status(tank.level_pct)
                    self._fertigation.actual_ec_ms_cm = self._fertigation.target_ec_ms_cm
                    self._fertigation.actual_ph = self._fertigation.target_ph
                else:
                    self._fertigation.dosing_active = False
                    self._fertigation.interlock_tripped = safety.interlock_tripped
                    self._fertigation.interlock_reason = safety.reason
                    if safety.reason:
                        self._repo.log_event(
                            event_type="FERTIGATION_INTERLOCK",
                            message=safety.reason,
                            severity="WARNING",
                        )
            else:
                self._fertigation.dosing_active = False

            # AUTO_SMART hysteresis control with et0Adjustment
            if (
                self._control_mode == ControlMode.AUTO_SMART
                and not self._estop_active
                and self._fsm.state in (HydraulicState.IDLE, HydraulicState.RUNNING)
            ):
                for zone in self._zones.values():
                    if (
                        not zone.is_irrigating
                        and zone.moisture_pct <= zone.effective_low_threshold
                    ):
                        self.start_zone_irrigation(zone.zone_id)
                    elif (
                        zone.is_irrigating
                        and zone.moisture_pct >= zone.effective_high_threshold
                    ):
                        self.stop_zone_irrigation(zone.zone_id)

            self._update_pump_hydraulics()
            snapshot = self.get_snapshot()
            self._repo.save_snapshot(snapshot)
            return snapshot

    def list_events(
        self, limit: int = 100, zone_id: Optional[str] = None
    ) -> List[AuditEventSchema]:
        """Return recent persisted audit events."""
        return self._repo.list_events(limit=limit, zone_id=zone_id)
