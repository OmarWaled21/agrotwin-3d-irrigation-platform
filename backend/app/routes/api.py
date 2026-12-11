from typing import List, Optional

from fastapi import APIRouter, Body, Depends, HTTPException, Query, status

from app.core.config import Settings, get_settings
from app.core.dependencies import get_simulator_service
from app.core.exceptions import (
    EmergencyStopActiveError,
    FertigationSafetyError,
    HydraulicInvariantError,
    HydraulicTransitionError,
    ZoneNotFoundError,
)
from app.schemas.farm import (
    AuditEventSchema,
    ET0Request,
    ET0Result,
    FarmSnapshot,
    HealthResponse,
    IrrigationCommand,
    ModeUpdate,
    RecipeUpdate,
    SimulationTickRequest,
    StopCommand,
)
from app.services.penman_monteith import PenmanMonteithService
from app.services.simulator import FarmSimulatorService

router = APIRouter(prefix="/api", tags=["AgroTwin Farm API"])


@router.get("/health", response_model=HealthResponse)
def health_check(
    settings: Settings = Depends(get_settings),
    simulator: FarmSimulatorService = Depends(get_simulator_service),
) -> HealthResponse:
    """Return service health and current hydraulic FSM status."""
    snapshot = simulator.get_snapshot()
    return HealthResponse(
        status="ok",
        app_name=settings.app_name,
        version=settings.app_version,
        hydraulic_state=snapshot.hydraulic_state,
        estop_active=snapshot.estop_active,
    )


@router.get("/farm/state", response_model=FarmSnapshot)
def get_farm_state(
    simulator: FarmSimulatorService = Depends(get_simulator_service),
) -> FarmSnapshot:
    """Return full real-time digital twin snapshot."""
    return simulator.get_snapshot()


@router.post("/farm/et0", response_model=ET0Result)
def compute_et0(payload: ET0Request) -> ET0Result:
    """Compute FAO-56 Penman-Monteith ET0, ETc, and recommended irrigation duration."""
    return PenmanMonteithService.calculate(payload)


@router.post("/farm/zones/{zone_id}/irrigate", response_model=FarmSnapshot)
def irrigate_zone(
    zone_id: str,
    command: Optional[IrrigationCommand] = Body(default=None),
    simulator: FarmSimulatorService = Depends(get_simulator_service),
) -> FarmSnapshot:
    """Start irrigation on a zone using leaf-to-root zero-deadhead startup."""
    try:
        return simulator.start_zone_irrigation(zone_id=zone_id, command=command)
    except ZoneNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except (
        EmergencyStopActiveError,
        HydraulicTransitionError,
        HydraulicInvariantError,
    ) as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except FertigationSafetyError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
        ) from exc


@router.post("/farm/zones/{zone_id}/stop", response_model=FarmSnapshot)
def stop_zone(
    zone_id: str,
    command: Optional[StopCommand] = Body(default=None),
    simulator: FarmSimulatorService = Depends(get_simulator_service),
) -> FarmSnapshot:
    """Stop irrigation on a zone using water-hammer-safe pump-before-valve shutdown."""
    try:
        simulate_fail = (
            command.simulate_pump_stop_ack_failure if command is not None else False
        )
        return simulator.stop_zone_irrigation(
            zone_id=zone_id,
            simulate_pump_stop_ack_failure=simulate_fail,
        )
    except ZoneNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except (HydraulicTransitionError, HydraulicInvariantError) as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc


@router.post("/farm/estop", response_model=FarmSnapshot)
def trigger_estop(
    simulator: FarmSimulatorService = Depends(get_simulator_service),
) -> FarmSnapshot:
    """Trigger immediate Emergency Stop (E-STOP)."""
    return simulator.trigger_estop()


@router.post("/farm/estop/reset", response_model=FarmSnapshot)
def reset_estop(
    simulator: FarmSimulatorService = Depends(get_simulator_service),
) -> FarmSnapshot:
    """Reset active E-STOP and return hydraulic system safely to IDLE."""
    return simulator.reset_estop()


@router.post("/farm/mode", response_model=FarmSnapshot)
def update_mode(
    payload: ModeUpdate,
    simulator: FarmSimulatorService = Depends(get_simulator_service),
) -> FarmSnapshot:
    """Switch control mode between MANUAL, AUTO_SMART, and TIMER."""
    return simulator.set_control_mode(payload.mode)


@router.post("/farm/fertigation/recipe", response_model=FarmSnapshot)
def update_fertigation_recipe(
    payload: RecipeUpdate,
    simulator: FarmSimulatorService = Depends(get_simulator_service),
) -> FarmSnapshot:
    """Update active fertigation recipe and validate safety pH floor."""
    try:
        return simulator.set_fertigation_recipe(payload)
    except FertigationSafetyError as exc:
        raise HTTPException(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT, detail=str(exc)
        ) from exc


@router.post("/farm/simulation/tick", response_model=FarmSnapshot)
def simulation_tick(
    payload: Optional[SimulationTickRequest] = Body(default=None),
    simulator: FarmSimulatorService = Depends(get_simulator_service),
) -> FarmSnapshot:
    """Advance digital twin physics and AUTO_SMART hysteresis by N seconds."""
    seconds = payload.seconds if payload is not None else 1.0
    return simulator.step_simulation(seconds=seconds)


@router.get("/farm/events", response_model=List[AuditEventSchema])
def list_audit_events(
    limit: int = Query(default=100, ge=1, le=500),
    zone_id: Optional[str] = Query(default=None),
    simulator: FarmSimulatorService = Depends(get_simulator_service),
) -> List[AuditEventSchema]:
    """Retrieve persisted hydraulic and safety audit events."""
    return simulator.list_events(limit=limit, zone_id=zone_id)
