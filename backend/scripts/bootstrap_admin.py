import asyncio
import sys
import uuid
from sqlalchemy import select
from app.core.config import settings
from app.core.database import AsyncSessionLocal
from app.core.security import get_password_hash
from app.models.user import User


async def bootstrap_admin() -> None:
    """Idempotently bootstrap initial administrator user if not present."""
    username = settings.INITIAL_ADMIN_USERNAME.strip()
    email = settings.INITIAL_ADMIN_EMAIL.strip().lower()
    password = settings.INITIAL_ADMIN_PASSWORD.strip()

    if not username or not email or not password or password == "CHANGE_ME":
        if settings.APP_ENV == "production":
            print("[SENTRIX AI] FATAL: INITIAL_ADMIN_PASSWORD must be explicitly provided in production.")
            sys.exit(1)
        else:
            print("[SENTRIX AI] Warning: Using default development admin credentials.")

    async with AsyncSessionLocal() as session:
        # Check if user with username or email already exists
        stmt = select(User).where((User.username == username) | (User.email == email))
        result = await session.execute(stmt)
        existing_user = result.scalar_one_or_none()

        if existing_user:
            print(f"[SENTRIX AI] Administrator user '{existing_user.username}' already exists. Skipping bootstrap.")
            return

        print(f"[SENTRIX AI] Creating initial administrator: '{username}' <{email}>...")
        hashed_password = get_password_hash(password)
        admin_user = User(
            id=uuid.uuid4(),
            username=username,
            email=email,
            hashed_password=hashed_password,
            role="admin",
            is_active=True,
            require_password_change=True  # Enforce password change on first login
        )
        session.add(admin_user)
        await session.commit()
        print(f"[SENTRIX AI] Initial administrator created successfully with ID: {admin_user.id}")


if __name__ == "__main__":
    asyncio.run(bootstrap_admin())

