from typing import Optional
import uuid
from fastapi import Depends, Header, Request
from sqlalchemy.ext.asyncio import AsyncSession

from app.core.database import get_db
from app.core.exceptions import ForbiddenException, UnauthorizedException
from app.core.security import decode_access_token
from app.models.user import User


async def get_token_from_header_or_cookie(
    request: Request,
    authorization: Optional[str] = Header(None)
) -> str:
    """Extract token from Authorization header (Bearer ...) or fallback cookie."""
    if authorization and authorization.startswith("Bearer "):
        return authorization.split(" ")[1].strip()
    
    # Cookie fallback for seamless browser interactions
    cookie_token = request.cookies.get("sentrix_access_token")
    if cookie_token:
        return cookie_token

    raise UnauthorizedException("No authentication token provided")


async def get_current_user(
    token: str = Depends(get_token_from_header_or_cookie),
    db: AsyncSession = Depends(get_db)
) -> User:
    """Validate JWT access token and return active User instance."""
    payload = decode_access_token(token)
    if not payload:
        raise UnauthorizedException("Invalid or expired access token")

    user_id_str = payload.get("user_id")
    if not user_id_str:
        raise UnauthorizedException("Token payload missing user identifier")

    try:
        user_uuid = uuid.UUID(user_id_str)
    except ValueError:
        raise UnauthorizedException("Malformed user identifier in token")

    user = await db.get(User, user_uuid)
    if not user:
        raise UnauthorizedException("User associated with token no longer exists")

    if not user.is_active:
        raise ForbiddenException("Account has been deactivated")

    return user


async def get_current_admin(
    current_user: User = Depends(get_current_user)
) -> User:
    """Require administrator privileges."""
    if current_user.role != "admin":
        raise ForbiddenException("Administrator privileges required for this operation")
    return current_user

