from pathlib import Path
from typing import Generator

import pytest
from fastapi.testclient import TestClient

from app.core.config import Settings, get_settings
from app.core.dependencies import get_simulator_service
from app.main import create_app
from app.repositories.telemetry_repo import SQLiteTelemetryRepository
from app.services.simulator import FarmSimulatorService


@pytest.fixture
def client(tmp_path: Path) -> Generator[TestClient, None, None]:
    db_file = tmp_path / "test_agrotwin.db"
    test_settings = Settings(
        sqlite_url=f"sqlite:///{db_file.as_posix()}",
        acid_safety_limit_ph=5.0,
        ws_broadcast_interval_seconds=0.1,
    )
    repo = SQLiteTelemetryRepository(test_settings.sqlite_url)
    simulator = FarmSimulatorService(repository=repo, settings=test_settings)

    app = create_app()
    app.dependency_overrides[get_settings] = lambda: test_settings
    app.dependency_overrides[get_simulator_service] = lambda: simulator

    with TestClient(app) as test_client:
        yield test_client


def test_health_and_initial_farm_state(client: TestClient) -> None:
    health = client.get("/api/health")
    assert health.status_code == 200
    h_data = health.json()
    assert h_data["status"] == "ok"
    assert h_data["hydraulic_state"] == "IDLE"
    assert h_data["estop_active"] is False

    state = client.get("/api/farm/state")
    assert state.status_code == 200
    s_data = state.json()
    assert len(s_data["zones"]) == 4
    zone_map = {z["zone_id"]: z for z in s_data["zones"]}
    assert zone_map["ZONE-A"]["moisture_pct"] == 72.0
    assert zone_map["ZONE-B"]["moisture_pct"] == 65.0
    assert zone_map["ZONE-C"]["moisture_pct"] == 60.0
    assert zone_map["ZONE-D"]["moisture_pct"] == 75.0
    assert len(s_data["valves"]) == 14  # 4 main valves + 10 sub valves
    assert len(s_data["fertigation"]["tanks"]) == 3


def test_et0_endpoint(client: TestClient) -> None:
    resp = client.post(
        "/api/farm/et0",
        json={
            "temperature_c": 31.0,
            "humidity_pct": 42.0,
            "wind_speed_ms": 2.8,
            "solar_radiation": 620.0,
            "kc": 1.05,
        },
    )
    assert resp.status_code == 200
    data = resp.json()
    assert data["et0_mm_day"] > 0
    assert data["etc_mm_day"] > data["et0_mm_day"]
    assert 10 <= data["recommended_duration_min"] <= 180


def test_manual_irrigate_stop_and_audit_events(client: TestClient) -> None:
    start_resp = client.post(
        "/api/farm/zones/ZONE-A/irrigate",
        json={"duration_min": 45, "enable_fertigation": True},
    )
    assert start_resp.status_code == 200
    s_data = start_resp.json()
    assert s_data["hydraulic_state"] == "RUNNING"
    assert s_data["pump"]["is_running"] is True
    assert s_data["pump"]["rpm"] > 0
    assert s_data["valves"]["MV-01"]["status"] == "OPEN"
    assert s_data["valves"]["SV-01"]["status"] == "OPEN"
    assert s_data["fertigation"]["dosing_active"] is True

    # Tick simulation 10 seconds -> moisture rises & tanks deplete slightly
    tick_resp = client.post("/api/farm/simulation/tick", json={"seconds": 10.0})
    assert tick_resp.status_code == 200
    t_data = tick_resp.json()
    zone_a = next(z for z in t_data["zones"] if z["zone_id"] == "ZONE-A")
    assert zone_a["moisture_pct"] > 72.0
    ec1 = next(t for t in t_data["fertigation"]["tanks"] if t["tank_id"] == "TANK-EC-1")
    assert ec1["level_liters"] < 420.0

    # Stop zone cleanly
    stop_resp = client.post("/api/farm/zones/ZONE-A/stop")
    assert stop_resp.status_code == 200
    stop_data = stop_resp.json()
    assert stop_data["hydraulic_state"] == "IDLE"
    assert stop_data["pump"]["is_running"] is False
    assert stop_data["valves"]["MV-01"]["status"] == "CLOSED"

    # Verify SQLite audit log persisted events
    events_resp = client.get("/api/farm/events?limit=50")
    assert events_resp.status_code == 200
    events = events_resp.json()
    assert len(events) >= 5
    event_types = {e["event_type"] for e in events}
    assert "HYDRAULIC_TRANSITION" in event_types
    assert "ZONE_IRRIGATION_STARTED" in event_types


def test_estop_workflow_and_reset(client: TestClient) -> None:
    client.post("/api/farm/zones/ZONE-B/irrigate", json={"duration_min": 30})
    estop_resp = client.post("/api/farm/estop")
    assert estop_resp.status_code == 200
    e_data = estop_resp.json()
    assert e_data["estop_active"] is True
    assert e_data["hydraulic_state"] == "SAFE_STOP"
    assert e_data["pump"]["is_running"] is False

    # Cannot irrigate while E-STOP active
    blocked = client.post("/api/farm/zones/ZONE-A/irrigate", json={"duration_min": 20})
    assert blocked.status_code == 409

    # Reset E-STOP
    reset_resp = client.post("/api/farm/estop/reset")
    assert reset_resp.status_code == 200
    r_data = reset_resp.json()
    assert r_data["estop_active"] is False
    assert r_data["hydraulic_state"] == "IDLE"
    assert all(v["status"] == "CLOSED" for v in r_data["valves"].values())


def test_fertigation_recipe_and_acid_safety_block(client: TestClient) -> None:
    ok_resp = client.post(
        "/api/farm/fertigation/recipe",
        json={"recipe": "Flowering"},
    )
    assert ok_resp.status_code == 200
    assert ok_resp.json()["fertigation"]["active_recipe"] == "Flowering"

    bad_resp = client.post(
        "/api/farm/fertigation/recipe",
        json={"recipe": "Vegetative", "target_ph": 4.2},
    )
    assert bad_resp.status_code == 422


def test_auto_smart_mode_hysteresis_ticks(client: TestClient) -> None:
    mode_resp = client.post("/api/farm/mode", json={"mode": "AUTO_SMART"})
    assert mode_resp.status_code == 200
    assert mode_resp.json()["control_mode"] == "AUTO_SMART"

    # Drain sandy ZONE-B below its effective_low_threshold using large simulation ticks
    for _ in range(10):
        tick = client.post("/api/farm/simulation/tick", json={"seconds": 120.0})
        assert tick.status_code == 200
        zone_b = next(z for z in tick.json()["zones"] if z["zone_id"] == "ZONE-B")
        if zone_b["is_irrigating"]:
            break

    state = client.get("/api/farm/state").json()
    zone_b = next(z for z in state["zones"] if z["zone_id"] == "ZONE-B")
    assert zone_b["is_irrigating"] is True
    assert state["pump"]["is_running"] is True


def test_unknown_zone_returns_404(client: TestClient) -> None:
    resp = client.post("/api/farm/zones/ZONE-Z/irrigate")
    assert resp.status_code == 404


def test_websocket_telemetry_stream_and_commands(client: TestClient) -> None:
    with client.websocket_connect("/ws/telemetry") as ws:
        initial = ws.receive_json()
        assert initial["type"] == "telemetry"
        assert len(initial["data"]["zones"]) == 4

        ws.send_json({"action": "ping"})
        pong = ws.receive_json()
        assert pong["type"] == "pong"

        ws.send_json({"action": "tick", "seconds": 2.0})
        ticked = ws.receive_json()
        assert ticked["type"] == "telemetry"
        assert ticked["data"]["simulation_time_seconds"] >= 2.0


def test_stop_pump_ack_failure_triggers_safe_stop_and_holds_valves_open(
    client: TestClient,
) -> None:
    start_resp = client.post("/api/farm/zones/ZONE-C/irrigate", json={"duration_min": 25})
    assert start_resp.status_code == 200

    stop_resp = client.post(
        "/api/farm/zones/ZONE-C/stop",
        json={"simulate_pump_stop_ack_failure": True},
    )
    assert stop_resp.status_code == 200
    data = stop_resp.json()
    assert data["hydraulic_state"] == "SAFE_STOP"
    assert data["valves"]["MV-03"]["status"] == "OPEN"
    assert data["valves"]["SV-06"]["status"] == "OPEN"


def test_concurrent_multi_zone_partial_shutdown(client: TestClient) -> None:
    start_a = client.post("/api/farm/zones/ZONE-A/irrigate", json={"duration_min": 30})
    assert start_a.status_code == 200
    start_b = client.post("/api/farm/zones/ZONE-B/irrigate", json={"duration_min": 30})
    assert start_b.status_code == 200

    running_state = start_b.json()
    assert running_state["hydraulic_state"] == "RUNNING"
    assert running_state["pump"]["is_running"] is True
    assert running_state["valves"]["MV-01"]["status"] == "OPEN"
    assert running_state["valves"]["MV-02"]["status"] == "OPEN"

    # Stop ZONE-A while ZONE-B continues running
    stop_a = client.post("/api/farm/zones/ZONE-A/stop")
    assert stop_a.status_code == 200
    partial = stop_a.json()

    assert partial["hydraulic_state"] == "RUNNING"
    assert partial["pump"]["pump_id"] == "PUMP-01"
    assert partial["pump"]["is_running"] is True

    # ZONE-A unshared valves closed
    for vid in ("MV-01", "SV-01", "SV-02", "SV-03"):
        assert partial["valves"][vid]["status"] == "CLOSED"

    # ZONE-B valves remain OPEN
    for vid in ("MV-02", "SV-04", "SV-05"):
        assert partial["valves"][vid]["status"] == "OPEN"

    zones = {z["zone_id"]: z for z in partial["zones"]}
    assert zones["ZONE-A"]["is_irrigating"] is False
    assert zones["ZONE-B"]["is_irrigating"] is True


