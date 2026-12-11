import asyncio
import json

from fastapi import APIRouter, Depends, WebSocket, WebSocketDisconnect

from app.core.config import Settings, get_settings
from app.core.dependencies import get_simulator_service
from app.services.simulator import FarmSimulatorService

ws_router = APIRouter(tags=["AgroTwin Telemetry WebSocket"])


@ws_router.websocket("/ws/telemetry")
async def telemetry_websocket(
    websocket: WebSocket,
    simulator: FarmSimulatorService = Depends(get_simulator_service),
    settings: Settings = Depends(get_settings),
) -> None:
    """
    Stream live FarmSnapshot JSON payloads every 1s or immediately on client command.

    Supported JSON commands from client:
    - {"action": "snapshot"}
    - {"action": "tick", "seconds": 1.0}
    - {"action": "ping"}
    """
    await websocket.accept()
    interval = settings.ws_broadcast_interval_seconds

    async def send_snapshot(event_kind: str = "telemetry") -> None:
        snapshot = simulator.get_snapshot()
        payload = {
            "type": event_kind,
            "data": json.loads(snapshot.model_dump_json()),
        }
        await websocket.send_json(payload)

    await send_snapshot("telemetry")

    async def periodic_push() -> None:
        while True:
            await asyncio.sleep(interval)
            await send_snapshot("telemetry")

    push_task = asyncio.create_task(periodic_push())
    try:
        while True:
            raw_text = await websocket.receive_text()
            try:
                msg = json.loads(raw_text)
            except json.JSONDecodeError:
                await websocket.send_json(
                    {"type": "error", "detail": "Invalid JSON command"}
                )
                continue

            action = msg.get("action")
            if action == "ping":
                await websocket.send_json({"type": "pong"})
            elif action == "snapshot":
                await send_snapshot("telemetry")
            elif action == "tick":
                seconds = float(msg.get("seconds", 1.0))
                if seconds <= 0.0 or seconds > 3600.0:
                    await websocket.send_json(
                        {"type": "error", "detail": "Tick seconds must be in (0, 3600]"}
                    )
                    continue
                simulator.step_simulation(seconds=seconds)
                await send_snapshot("telemetry")
            else:
                await websocket.send_json(
                    {"type": "error", "detail": f"Unsupported action: {action}"}
                )
    except WebSocketDisconnect:
        pass
    finally:
        push_task.cancel()
        try:
            await push_task
        except asyncio.CancelledError:
            pass
