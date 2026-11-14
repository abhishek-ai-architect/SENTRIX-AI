from datetime import datetime, timezone
import json
import logging
from typing import Dict, List, Set
from fastapi import WebSocket

from app.realtime.publisher import RealtimePublisher

logger = logging.getLogger(__name__)


class ConnectionManager:
    def __init__(self):
        # Maps connection_id -> WebSocket
        self.active_connections: Dict[str, WebSocket] = {}
        # Maps user_id -> Set[connection_id]
        self.user_connections: Dict[str, Set[str]] = {}

    async def connect(self, websocket: WebSocket, connection_id: str, user_id: str) -> None:
        await websocket.accept()
        websocket.subscriptions = {"dashboard", "incidents", "events", "agents", "simulator"}
        self.active_connections[connection_id] = websocket
        
        if user_id not in self.user_connections:
            self.user_connections[user_id] = set()
        self.user_connections[user_id].add(connection_id)

        RealtimePublisher.register_client(websocket)

        # Transmit connection established handshake
        await websocket.send_text(json.dumps({
            "type": "CONNECTION_ESTABLISHED",
            "connection_id": connection_id,
            "server_time": datetime.now(timezone.utc).isoformat(),
            "subscriptions": list(websocket.subscriptions)
        }))
        logger.info(f"WebSocket client connected: {connection_id} (user {user_id})")

    def disconnect(self, connection_id: str, user_id: str) -> None:
        ws = self.active_connections.pop(connection_id, None)
        if ws:
            RealtimePublisher.unregister_client(ws)

        if user_id in self.user_connections:
            self.user_connections[user_id].discard(connection_id)
            if not self.user_connections[user_id]:
                del self.user_connections[user_id]
        logger.info(f"WebSocket client disconnected: {connection_id}")

    async def handle_client_message(self, websocket: WebSocket, message_text: str) -> None:
        try:
            data = json.loads(message_text)
            msg_type = data.get("type")

            if msg_type == "PING":
                await websocket.send_text(json.dumps({
                    "type": "PONG",
                    "timestamp": datetime.now(timezone.utc).isoformat(),
                    "client_ts": data.get("timestamp")
                }))
            elif msg_type == "SUBSCRIBE":
                channels = data.get("channels", [])
                if isinstance(channels, list):
                    websocket.subscriptions.update(channels)
                    await websocket.send_text(json.dumps({
                        "type": "SUBSCRIPTION_UPDATED",
                        "subscriptions": list(websocket.subscriptions)
                    }))
        except json.JSONDecodeError:
            pass


manager = ConnectionManager()

