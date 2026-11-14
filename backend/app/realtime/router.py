import uuid
from fastapi import APIRouter, Cookie, Query, WebSocket, WebSocketDisconnect
from app.core.security import decode_access_token
from app.realtime.connection_manager import manager

router = APIRouter(tags=["Realtime"])


@router.websocket("/ws")
async def websocket_endpoint(
    websocket: WebSocket,
    token: str = Query(None),
    sentrix_access_token: str = Cookie(None)
):
    """Authenticated WebSocket stream endpoint for live SOC telemetry."""
    # 1. Resolve token from query param or HttpOnly cookie
    auth_token = token or sentrix_access_token

    if not auth_token:
        await websocket.close(code=4401, reason="Authentication required")
        return

    # 2. Decode & validate JWT
    payload = decode_access_token(auth_token)
    if not payload:
        await websocket.close(code=4403, reason="Invalid authentication token")
        return

    user_id = payload.get("user_id")
    connection_id = f"conn_{uuid.uuid4().hex[:12]}"

    # 3. Accept connection
    await manager.connect(websocket, connection_id=connection_id, user_id=str(user_id))

    try:
        while True:
            data = await websocket.receive_text()
            await manager.handle_client_message(websocket, data)
    except WebSocketDisconnect:
        manager.disconnect(connection_id, str(user_id))
    except Exception:
        manager.disconnect(connection_id, str(user_id))

