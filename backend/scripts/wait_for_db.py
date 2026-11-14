import asyncio
import os
import sys
import time
import asyncpg
from app.core.config import settings


async def wait_for_db(max_retries: int = 40, retry_interval: float = 2.0) -> None:
    """Poll database until connection succeeds or max retries exceeded."""
    db_url = os.environ.get("DATABASE_URL") or settings.DATABASE_URL
    clean_url = db_url.replace("postgresql+asyncpg://", "postgresql://")

    print(f"[SENTRIX AI] Checking database connectivity to: {clean_url.split('@')[-1]}...")
    for attempt in range(1, max_retries + 1):
        try:
            conn = await asyncpg.connect(clean_url, timeout=5)
            await conn.execute("SELECT 1")
            await conn.close()
            print(f"[SENTRIX AI] Database is ready! (Attempt {attempt})")
            return
        except Exception as e:
            print(f"[SENTRIX AI] Waiting for database (attempt {attempt}/{max_retries})... Error: {e}")
            await asyncio.sleep(retry_interval)

    print("[SENTRIX AI] ERROR: Database failed to become ready in time.")
    sys.exit(1)



if __name__ == "__main__":
    asyncio.run(wait_for_db())

