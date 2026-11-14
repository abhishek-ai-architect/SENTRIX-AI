from datetime import datetime, timedelta, timezone
from typing import Optional, Tuple
import uuid
from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.config import settings
from app.core.exceptions import ConflictException, ForbiddenException, UnauthorizedException
from app.core.security import (
    create_access_token,
    generate_secure_token,
    get_password_hash,
    hash_token,
    verify_password
)
from app.models.session import RefreshSession
from app.models.user import User


class AuthService:
    @staticmethod
    async def authenticate_user(
        db: AsyncSession,
        username_or_email: str,
        password: str
    ) -> User:
        """Authenticate user by username or email and verify Argon2id hash."""
        clean_input = username_or_email.strip()
        stmt = select(User).where(
            (User.username == clean_input) | (User.email == clean_input.lower())
        )
        result = await db.execute(stmt)
        user = result.scalar_one_or_none()

        if not user or not verify_password(password, user.hashed_password):
            raise UnauthorizedException("Invalid username or password")

        if not user.is_active:
            raise ForbiddenException("Account has been deactivated. Contact SOC administrator.")

        return user

    @staticmethod
    async def create_refresh_session(
        db: AsyncSession,
        user: User,
        is_persistent: bool,
        ip_address: Optional[str] = None,
        user_agent: Optional[str] = None
    ) -> Tuple[str, RefreshSession]:
        """Create a new database-backed refresh session and return raw token."""
        raw_token = generate_secure_token(32)
        token_hash = hash_token(raw_token)

        duration_days = (
            settings.REMEMBER_ME_EXPIRE_DAYS
            if is_persistent
            else settings.REFRESH_TOKEN_EXPIRE_DAYS
        )
        expires_at = datetime.now(timezone.utc) + timedelta(days=duration_days)

        session = RefreshSession(
            id=uuid.uuid4(),
            user_id=user.id,
            token_hash=token_hash,
            ip_address=ip_address,
            user_agent=user_agent,
            is_persistent=is_persistent,
            expires_at=expires_at
        )
        db.add(session)
        await db.commit()
        await db.refresh(session)
        return raw_token, session

    @staticmethod
    async def rotate_refresh_token(
        db: AsyncSession,
        raw_token: str,
        ip_address: Optional[str] = None,
        user_agent: Optional[str] = None
    ) -> Tuple[str, str, User]:
        """Validate current refresh token, detect reuse, rotate token, and issue new access token."""
        current_hash = hash_token(raw_token)
        stmt = select(RefreshSession).where(RefreshSession.token_hash == current_hash)
        result = await db.execute(stmt)
        session = result.scalar_one_or_none()

        if not session:
            raise UnauthorizedException("Invalid refresh session")

        # Potential reuse or tampering detection
        if session.revoked_at is not None:
            # Revoke all active sessions for this user for security
            stmt_revoke_all = (
                update(RefreshSession)
                .where(RefreshSession.user_id == session.user_id)
                .values(revoked_at=datetime.now(timezone.utc))
            )
            await db.execute(stmt_revoke_all)
            await db.commit()
            raise UnauthorizedException("Refresh session was revoked. Security violation detected.")

        now = datetime.now(timezone.utc)
        if session.expires_at <= now:
            session.revoked_at = now
            await db.commit()
            raise UnauthorizedException("Refresh session has expired")

        # Load user
        user = await db.get(User, session.user_id)
        if not user or not user.is_active:
            raise UnauthorizedException("User account is invalid or inactive")

        # Rotate token
        new_raw_token = generate_secure_token(32)
        new_token_hash = hash_token(new_raw_token)
        
        # Extend validity
        duration_days = (
            settings.REMEMBER_ME_EXPIRE_DAYS
            if session.is_persistent
            else settings.REFRESH_TOKEN_EXPIRE_DAYS
        )
        session.token_hash = new_token_hash
        session.expires_at = now + timedelta(days=duration_days)
        session.ip_address = ip_address or session.ip_address
        session.user_agent = user_agent or session.user_agent
        await db.commit()

        # Generate new access token
        access_token = create_access_token(
            subject=user.username,
            user_id=str(user.id),
            role=user.role
        )

        return new_raw_token, access_token, user

    @staticmethod
    async def revoke_session(db: AsyncSession, raw_token: str) -> None:
        """Revoke a refresh session on logout."""
        current_hash = hash_token(raw_token)
        stmt = select(RefreshSession).where(RefreshSession.token_hash == current_hash)
        result = await db.execute(stmt)
        session = result.scalar_one_or_none()
        if session and session.revoked_at is None:
            session.revoked_at = datetime.now(timezone.utc)
            await db.commit()

    @staticmethod
    async def change_password(
        db: AsyncSession,
        user: User,
        current_password: str,
        new_password: str
    ) -> None:
        """Change user password with verification and clear require_password_change flag."""
        if not verify_password(current_password, user.hashed_password):
            raise UnauthorizedException("Current password does not match")

        if current_password == new_password:
            raise ConflictException("New password cannot be identical to current password")

        user.hashed_password = get_password_hash(new_password)
        user.require_password_change = False
        await db.commit()

