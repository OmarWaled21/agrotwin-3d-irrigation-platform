from datetime import datetime, timezone

from sqlalchemy import DateTime, Float, Integer, String, Text
from sqlalchemy.orm import DeclarativeBase, Mapped, mapped_column


class Base(DeclarativeBase):
    """Declarative base for AgroTwin ORM models."""


class HydraulicAuditEvent(Base):
    """Persisted audit log entry for hydraulic FSM transitions and safety interlocks."""

    __tablename__ = "hydraulic_audit_events"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    timestamp: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        index=True,
    )
    event_type: Mapped[str] = mapped_column(String(64), index=True)
    severity: Mapped[str] = mapped_column(String(16), default="INFO")
    zone_id: Mapped[str | None] = mapped_column(String(32), nullable=True, index=True)
    from_state: Mapped[str | None] = mapped_column(String(32), nullable=True)
    to_state: Mapped[str | None] = mapped_column(String(32), nullable=True)
    message: Mapped[str] = mapped_column(Text)


class TelemetrySnapshotRecord(Base):
    """Persisted JSON snapshot of farm digital twin state for historical replay."""

    __tablename__ = "telemetry_snapshots"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    timestamp: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        index=True,
    )
    hydraulic_state: Mapped[str] = mapped_column(String(32), index=True)
    control_mode: Mapped[str] = mapped_column(String(32))
    et0_mm_day: Mapped[float] = mapped_column(Float)
    pump_flow_lpm: Mapped[float] = mapped_column(Float)
    payload_json: Mapped[str] = mapped_column(Text)
