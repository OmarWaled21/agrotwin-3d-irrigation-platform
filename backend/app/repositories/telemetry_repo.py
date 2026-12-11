from abc import ABC, abstractmethod
from datetime import datetime, timezone
from typing import List, Optional

from sqlalchemy import create_engine, desc, select
from sqlalchemy.engine import Engine
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool

from app.models.telemetry import Base, HydraulicAuditEvent, TelemetrySnapshotRecord
from app.schemas.farm import AuditEventSchema, FarmSnapshot


class IAuditEventRepository(ABC):
    """ISP-compliant abstraction for hydraulic & safety audit event logging."""

    @abstractmethod
    def log_event(
        self,
        event_type: str,
        message: str,
        severity: str = "INFO",
        zone_id: Optional[str] = None,
        from_state: Optional[str] = None,
        to_state: Optional[str] = None,
    ) -> AuditEventSchema:
        """Persist a hydraulic or safety audit event."""

    @abstractmethod
    def list_events(
        self, limit: int = 100, zone_id: Optional[str] = None
    ) -> List[AuditEventSchema]:
        """Retrieve recent audit events ordered newest-first."""


class ISnapshotRepository(ABC):
    """ISP-compliant abstraction for farm telemetry snapshot persistence."""

    @abstractmethod
    def save_snapshot(self, snapshot: FarmSnapshot) -> None:
        """Persist a point-in-time FarmSnapshot."""

    @abstractmethod
    def get_latest_snapshot(self) -> Optional[FarmSnapshot]:
        """Return the most recently persisted FarmSnapshot, if any."""


class ITelemetryRepository(IAuditEventRepository, ISnapshotRepository, ABC):
    """Combined telemetry repository contract for dependency injection."""


def create_sqlite_engine(sqlite_url: str) -> Engine:
    """Create a SQLAlchemy engine configured safely for SQLite or standard DB URLs."""
    connect_args = {}
    kwargs: dict = {"echo": False, "future": True}
    if sqlite_url.startswith("sqlite"):
        connect_args["check_same_thread"] = False
        if ":memory:" in sqlite_url:
            kwargs["poolclass"] = StaticPool
    return create_engine(sqlite_url, connect_args=connect_args, **kwargs)


class SQLiteTelemetryRepository(ITelemetryRepository):
    """SQLAlchemy-backed repository supporting SQLite local zero-config & PostgreSQL."""

    def __init__(self, database_url: str) -> None:
        self.engine = create_sqlite_engine(database_url)
        Base.metadata.create_all(bind=self.engine)
        self._session_factory = sessionmaker(
            bind=self.engine,
            autoflush=False,
            autocommit=False,
            expire_on_commit=False,
        )

    def _session(self) -> Session:
        return self._session_factory()

    def log_event(
        self,
        event_type: str,
        message: str,
        severity: str = "INFO",
        zone_id: Optional[str] = None,
        from_state: Optional[str] = None,
        to_state: Optional[str] = None,
    ) -> AuditEventSchema:
        with self._session() as session:
            record = HydraulicAuditEvent(
                timestamp=datetime.now(timezone.utc),
                event_type=event_type,
                severity=severity,
                zone_id=zone_id,
                from_state=from_state,
                to_state=to_state,
                message=message,
            )
            session.add(record)
            session.commit()
            session.refresh(record)
            return AuditEventSchema.model_validate(record)

    def list_events(
        self, limit: int = 100, zone_id: Optional[str] = None
    ) -> List[AuditEventSchema]:
        with self._session() as session:
            stmt = select(HydraulicAuditEvent)
            if zone_id is not None:
                stmt = stmt.where(HydraulicAuditEvent.zone_id == zone_id)
            stmt = stmt.order_by(desc(HydraulicAuditEvent.id)).limit(limit)
            rows = session.scalars(stmt).all()
            return [AuditEventSchema.model_validate(row) for row in rows]

    def save_snapshot(self, snapshot: FarmSnapshot) -> None:
        with self._session() as session:
            record = TelemetrySnapshotRecord(
                timestamp=snapshot.timestamp,
                hydraulic_state=snapshot.hydraulic_state.value,
                control_mode=snapshot.control_mode.value,
                et0_mm_day=snapshot.et0.et0_mm_day,
                pump_flow_lpm=snapshot.pump.flow_lpm,
                payload_json=snapshot.model_dump_json(),
            )
            session.add(record)
            session.commit()

    def get_latest_snapshot(self) -> Optional[FarmSnapshot]:
        with self._session() as session:
            stmt = (
                select(TelemetrySnapshotRecord)
                .order_by(desc(TelemetrySnapshotRecord.id))
                .limit(1)
            )
            row = session.scalars(stmt).first()
            if row is None:
                return None
            return FarmSnapshot.model_validate_json(row.payload_json)
