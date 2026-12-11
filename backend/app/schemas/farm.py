from datetime import datetime, timezone
from enum import Enum
from typing import Dict, List, Optional

from pydantic import BaseModel, ConfigDict, Field


class HydraulicState(str, Enum):
    """14-state hydraulic safety FSM enumeration."""

    IDLE = "IDLE"
    PREPARING_VALVE = "PREPARING_VALVE"
    WAITING_VALVE_ACK = "WAITING_VALVE_ACK"
    STABILIZING = "STABILIZING"
    DRAINING = "DRAINING"
    STARTING_PUMP = "STARTING_PUMP"
    WAITING_PUMP_ACK = "WAITING_PUMP_ACK"
    RUNNING = "RUNNING"
    STOPPING_PUMP = "STOPPING_PUMP"
    WAITING_PUMP_STOP_ACK = "WAITING_PUMP_STOP_ACK"
    CLOSING_VALVE = "CLOSING_VALVE"
    WAITING_VALVE_CLOSE_ACK = "WAITING_VALVE_CLOSE_ACK"
    FAILED = "FAILED"
    SAFE_STOP = "SAFE_STOP"


class ControlMode(str, Enum):
    """Farm irrigation control mode."""

    MANUAL = "MANUAL"
    AUTO_SMART = "AUTO_SMART"
    TIMER = "TIMER"


class SoilType(str, Enum):
    """Soil classification driving moisture absorption and drainage physics."""

    CLAY = "CLAY"
    SANDY = "SANDY"


class ValveStatus(str, Enum):
    """Physical valve actuator status."""

    CLOSED = "CLOSED"
    OPENING = "OPENING"
    OPEN = "OPEN"
    CLOSING = "CLOSING"
    FAULT = "FAULT"


class TankStatus(str, Enum):
    """Fertigation tank level classification."""

    OK = "OK"
    LOW = "LOW"
    CRITICAL = "CRITICAL"
    EMPTY = "EMPTY"


class FertigationRecipeName(str, Enum):
    """Supported fertigation nutrient recipes."""

    BALANCED = "Balanced"
    VEGETATIVE = "Vegetative"
    FLOWERING = "Flowering"
    FRUITING = "Fruiting"


class ValveState(BaseModel):
    """Individual main or sub-valve status."""

    model_config = ConfigDict(from_attributes=True)

    valve_id: str
    kind: str = Field(description="MAIN or SUB")
    zone_id: str
    status: ValveStatus = ValveStatus.CLOSED
    ack_received: bool = False


class ZoneState(BaseModel):
    """Irrigation zone state including soil physics and valve bindings."""

    model_config = ConfigDict(from_attributes=True)

    zone_id: str
    name: str
    crop_type: str
    soil_type: SoilType
    area_hectares: float = Field(gt=0.0)
    kc: float = Field(gt=0.0, le=2.0)
    moisture_pct: float = Field(ge=0.0, le=100.0)
    moisture_low_threshold: float = Field(ge=0.0, le=100.0)
    moisture_high_threshold: float = Field(ge=0.0, le=100.0)
    et0_adjustment_pct: float = 0.0
    effective_low_threshold: float = Field(ge=0.0, le=100.0)
    effective_high_threshold: float = Field(ge=0.0, le=100.0)
    main_valve_id: str
    sub_valve_ids: List[str]
    is_irrigating: bool = False
    hydraulic_state: HydraulicState = HydraulicState.IDLE
    flow_lpm: float = Field(default=0.0, ge=0.0)
    target_duration_min: int = Field(default=30, ge=0, le=180)
    elapsed_seconds: float = Field(default=0.0, ge=0.0)
    fertigation_enabled: bool = False


class PumpState(BaseModel):
    """Variable Frequency Drive (VFD) main pump telemetry."""

    model_config = ConfigDict(from_attributes=True)

    pump_id: str = "PUMP-01"
    is_running: bool = False
    rated_power_kw: float = 15.0
    max_rpm: int = 3000
    rpm: int = Field(default=0, ge=0, le=3000)
    frequency_hz: float = Field(default=0.0, ge=0.0, le=60.0)
    power_kw: float = Field(default=0.0, ge=0.0)
    flow_lpm: float = Field(default=0.0, ge=0.0)
    pressure_bar: float = Field(default=0.0, ge=0.0)
    ack_running: bool = False
    ack_stopped: bool = True


class FertigationTank(BaseModel):
    """Fertigation chemical/nutrient tank state."""

    model_config = ConfigDict(from_attributes=True)

    tank_id: str
    label: str
    chemical: str
    capacity_liters: float = Field(gt=0.0)
    level_liters: float = Field(ge=0.0)
    level_pct: float = Field(ge=0.0, le=100.0)
    status: TankStatus = TankStatus.OK
    dosing_rate_lph: float = Field(default=0.0, ge=0.0)


class FertigationSystemState(BaseModel):
    """Overall fertigation dosing & safety interlock telemetry."""

    active_recipe: FertigationRecipeName = FertigationRecipeName.BALANCED
    dosing_active: bool = False
    target_ec_ms_cm: float = Field(default=1.8, ge=0.2, le=5.0)
    actual_ec_ms_cm: float = Field(default=1.8, ge=0.0, le=6.0)
    target_ph: float = Field(default=6.2, ge=3.0, le=8.5)
    actual_ph: float = Field(default=6.2, ge=2.0, le=9.0)
    acid_safety_limit_ph: float = 5.0
    interlock_tripped: bool = False
    interlock_reason: Optional[str] = None
    tanks: List[FertigationTank]


class WeatherTelemetry(BaseModel):
    """Meteorological telemetry inputs for FAO-56 evapotranspiration."""

    model_config = ConfigDict(from_attributes=True)

    temperature_c: float = Field(default=28.0, ge=-20.0, le=60.0)
    temp_min_c: Optional[float] = Field(default=None, ge=-20.0, le=60.0)
    temp_max_c: Optional[float] = Field(default=None, ge=-20.0, le=60.0)
    humidity_pct: float = Field(default=48.0, ge=1.0, le=100.0)
    wind_speed_ms: float = Field(default=2.4, ge=0.0, le=40.0)
    solar_radiation: float = Field(
        default=580.0,
        ge=0.0,
        description="Solar radiation in W/m2 (if > 45) or MJ/m2/day (if <= 45)",
    )
    elevation_m: float = Field(default=120.0, ge=-100.0, le=5000.0)
    latitude_deg: float = Field(default=30.0, ge=-66.0, le=66.0)
    day_of_year: int = Field(default=172, ge=1, le=366)
    rainfall_mm: float = Field(default=0.0, ge=0.0)


class ET0Request(BaseModel):
    """Input payload for FAO-56 Penman-Monteith ET0 and ETc calculation."""

    temperature_c: float = Field(ge=-20.0, le=60.0)
    temp_min_c: Optional[float] = Field(default=None, ge=-20.0, le=60.0)
    temp_max_c: Optional[float] = Field(default=None, ge=-20.0, le=60.0)
    humidity_pct: float = Field(ge=1.0, le=100.0)
    wind_speed_ms: float = Field(ge=0.0, le=40.0)
    solar_radiation: float = Field(
        ge=0.0,
        description="Solar radiation in W/m2 (> 45) or MJ/m2/day (<= 45)",
    )
    elevation_m: float = Field(default=120.0, ge=-100.0, le=5000.0)
    latitude_deg: float = Field(default=30.0, ge=-66.0, le=66.0)
    day_of_year: int = Field(default=172, ge=1, le=366)
    kc: float = Field(default=1.0, gt=0.0, le=2.0)
    application_rate_mm_hr: float = Field(default=8.0, gt=0.5, le=50.0)


class ET0Result(BaseModel):
    """Detailed FAO-56 Penman-Monteith intermediate and final outputs."""

    pressure_kpa: float
    gamma_kpa_c: float
    e_s_kpa: float
    e_a_kpa: float
    vpd_kpa: float
    delta_kpa_c: float
    rs_mj_m2_day: float
    r_ns_mj_m2_day: float
    r_nl_mj_m2_day: float
    r_n_mj_m2_day: float
    et0_mm_day: float
    etc_mm_day: float
    kc: float
    recommended_duration_min: int = Field(ge=10, le=180)


class IrrigationCommand(BaseModel):
    """Command to start or configure irrigation on a specific zone."""

    duration_min: Optional[int] = Field(default=None, ge=10, le=180)
    enable_fertigation: bool = False
    target_ph: Optional[float] = Field(default=None, ge=2.0, le=8.5)
    simulate_valve_ack_failure: bool = False
    simulate_pump_ack_failure: bool = False
    simulate_pump_stop_ack_failure: bool = False


class StopCommand(BaseModel):
    """Optional parameters when stopping a zone (supports fault injection for testing)."""

    simulate_pump_stop_ack_failure: bool = False


class RecipeUpdate(BaseModel):
    """Update active fertigation recipe and optional target setpoints."""

    recipe: FertigationRecipeName
    target_ph: Optional[float] = Field(default=None, ge=2.0, le=8.5)
    target_ec_ms_cm: Optional[float] = Field(default=None, ge=0.2, le=5.0)


class ModeUpdate(BaseModel):
    """Update farm control mode."""

    mode: ControlMode


class SimulationTickRequest(BaseModel):
    """Advance simulation physics by N seconds."""

    seconds: float = Field(default=1.0, gt=0.0, le=3600.0)


class AuditEventSchema(BaseModel):
    """Persisted hydraulic or safety audit event."""

    model_config = ConfigDict(from_attributes=True)

    id: Optional[int] = None
    timestamp: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    event_type: str
    severity: str = "INFO"
    zone_id: Optional[str] = None
    from_state: Optional[str] = None
    to_state: Optional[str] = None
    message: str


class FarmSnapshot(BaseModel):
    """Complete point-in-time digital twin snapshot of the irrigation platform."""

    timestamp: datetime = Field(default_factory=lambda: datetime.now(timezone.utc))
    simulation_time_seconds: float = 0.0
    control_mode: ControlMode = ControlMode.MANUAL
    hydraulic_state: HydraulicState = HydraulicState.IDLE
    estop_active: bool = False
    pump: PumpState
    zones: List[ZoneState]
    valves: Dict[str, ValveState]
    fertigation: FertigationSystemState
    weather: WeatherTelemetry
    et0: ET0Result
    last_event: Optional[str] = None


class HealthResponse(BaseModel):
    """API health check payload."""

    status: str
    app_name: str
    version: str
    hydraulic_state: HydraulicState
    estop_active: bool
