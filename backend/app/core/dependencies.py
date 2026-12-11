from functools import lru_cache

from app.core.config import get_settings
from app.repositories.telemetry_repo import SQLiteTelemetryRepository
from app.services.simulator import FarmSimulatorService


@lru_cache
def get_telemetry_repository() -> SQLiteTelemetryRepository:
    """Return singleton SQLiteTelemetryRepository configured from Settings."""
    settings = get_settings()
    return SQLiteTelemetryRepository(settings.sqlite_url)


@lru_cache
def get_simulator_service() -> FarmSimulatorService:
    """Return singleton FarmSimulatorService injected with ITelemetryRepository."""
    settings = get_settings()
    repo = get_telemetry_repository()
    return FarmSimulatorService(repository=repo, settings=settings)
