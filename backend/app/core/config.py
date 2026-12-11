from functools import lru_cache
from typing import List

from pydantic import Field
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings loaded from environment variables with safe demo defaults."""

    app_name: str = "AgroTwin 3D Irrigation Platform"
    app_version: str = "1.0.0"
    environment: str = "demo"
    cors_origins: List[str] = Field(
        default_factory=lambda: ["http://localhost:3000", "http://localhost:5173"]
    )
    sqlite_url: str = "sqlite:///./agrotwin_demo.db"
    acid_safety_limit_ph: float = Field(default=5.0, ge=2.0, le=7.0)
    simulation_tick_seconds: float = Field(default=1.0, gt=0.0, le=3600.0)
    ws_broadcast_interval_seconds: float = Field(default=1.0, ge=0.1, le=60.0)

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings instance."""
    return Settings()
