import asyncio
from datetime import datetime, timezone
import json
import logging
from typing import Any, Dict, Optional
import redis.asyncio as aioredis
from app.core.config import settings

logger = logging.getLogger(__name__)


class RealtimePublisher:
    _redis_client: Optional[aioredis.Redis] = None
    _in_memory_subscribers: set = set()

    @classmethod
    async def get_redis(cls) -> Optional[aioredis.Redis]:
        if cls._redis_client is None:
            try:
                cls._redis_client = aioredis.from_url(
                    settings.REDIS_URL,
                    encoding="utf-8",
                    decode_responses=True,
                    socket_connect_timeout=2
                )
                await cls._redis_client.ping()
            except Exception as e:
                logger.warning(f"Redis unavailable for realtime pub/sub, using in-memory bus: {e}")
                cls._redis_client = None
        return cls._redis_client

    @classmethod
    async def publish(cls, channel: str, message_type: str, data: Dict[str, Any]) -> None:
        """Publish structured event to Redis channel and direct WebSocket subscribers."""
        payload = {
            "type": message_type,
            "channel": channel,
            "timestamp": datetime.now(timezone.utc).isoformat(),
            "data": data
        }
        json_str = json.dumps(payload)

        # 1. Publish to Redis if connected
        try:
            r = await cls.get_redis()
            if r:
                await r.publish(f"sentrix:{channel}", json_str)
        except Exception as e:
            logger.debug(f"Redis publish failed: {e}")

        # 2. In-memory delivery to local WebSocket connections
        dead_connections = set()
        for ws in list(cls._in_memory_subscribers):
            try:
                if ws.client_state.name == "CONNECTED":
                    # Check subscription channels if specified on ws
                    channels = getattr(ws, "subscriptions", {"*"})
                    if "*" in channels or channel in channels:
                        await ws.send_text(json_str)
            except Exception:
                dead_connections.add(ws)

        for dead in dead_connections:
            cls._in_memory_subscribers.discard(dead)

    @classmethod
    def register_client(cls, ws: Any) -> None:
        cls._in_memory_subscribers.add(ws)

    @classmethod
    def unregister_client(cls, ws: Any) -> None:
        cls._in_memory_subscribers.discard(ws)

