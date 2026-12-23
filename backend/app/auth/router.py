from fastapi import APIRouter, Cookie, Depends, Request, Response, status
from sqlalchemy.ext.asyncio import AsyncSession

from app.auth.dependencies import get_current_user
from app.auth.schemas import (
    ChangePasswordRequest,
    LoginRequest,
    LoginResponse,
    MessageResponse,
    PreferencesRequest,
    TokenResponse,
    UserResponse
)
from app.auth.service import AuthService
from app.core.config import settings
from app.core.database import get_db
from app.core.exceptions import UnauthorizedException
from app.core.security import create_access_token
from app.models.user import User

router = APIRouter(prefix="/auth", tags=["Authentication"])


@router.post("/login", response_model=LoginResponse)
async def login(
    payload: LoginRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db)
):
    """Authenticate user and issue short-lived JWT access token plus rotating refresh session."""
    user = await AuthService.authenticate_user(
        db,
        username_or_email=payload.username_or_email,
        password=payload.password
    )

    client_ip = request.client.host if request.client else None
    user_agent = request.headers.get("user-agent")

    raw_refresh_token, session = await AuthService.create_refresh_session(
        db=db,
        user=user,
        is_persistent=payload.remember_me,
        ip_address=client_ip,
        user_agent=user_agent
    )

    # Issue access token
    access_token = create_access_token(
        subject=user.username,
        user_id=str(user.id),
        role=user.role
    )

    # Set secure HttpOnly cookie for refresh token
    cookie_max_age = (
        settings.REMEMBER_ME_EXPIRE_DAYS * 86400
        if payload.remember_me
        else None  # Browser-session cookie
    )

    response.set_cookie(
        key="sentrix_refresh_token",
        value=raw_refresh_token,
        httponly=True,
        secure=settings.COOKIE_SECURE,
        samesite=settings.COOKIE_SAMESITE,
        max_age=cookie_max_age,
        path="/api/v1/auth"
    )

    # Also optional access token cookie for WebSocket handshake
    response.set_cookie(
        key="sentrix_access_token",
        value=access_token,
        httponly=True,
        secure=settings.COOKIE_SECURE,
        samesite=settings.COOKIE_SAMESITE,
        max_age=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        path="/"
    )

    return LoginResponse(
        user=UserResponse.model_validate(user),
        tokens=TokenResponse(
            access_token=access_token,
            token_type="Bearer",
            expires_in_seconds=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60
        ),
        is_persistent_session=payload.remember_me
    )


@router.post("/refresh", response_model=TokenResponse)
async def refresh_session(
    request: Request,
    response: Response,
    sentrix_refresh_token: str = Cookie(None),
    db: AsyncSession = Depends(get_db)
):
    """Silent session renewal: validates rotating refresh cookie, generates new pair."""
    if not sentrix_refresh_token:
        raise UnauthorizedException("No refresh session cookie present")

    client_ip = request.client.host if request.client else None
    user_agent = request.headers.get("user-agent")

    new_raw_token, access_token, user = await AuthService.rotate_refresh_token(
        db=db,
        raw_token=sentrix_refresh_token,
        ip_address=client_ip,
        user_agent=user_agent
    )

    # Update refresh cookie
    response.set_cookie(
        key="sentrix_refresh_token",
        value=new_raw_token,
        httponly=True,
        secure=settings.COOKIE_SECURE,
        samesite=settings.COOKIE_SAMESITE,
        path="/api/v1/auth"
    )

    response.set_cookie(
        key="sentrix_access_token",
        value=access_token,
        httponly=True,
        secure=settings.COOKIE_SECURE,
        samesite=settings.COOKIE_SAMESITE,
        max_age=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60,
        path="/"
    )

    return TokenResponse(
        access_token=access_token,
        token_type="Bearer",
        expires_in_seconds=settings.ACCESS_TOKEN_EXPIRE_MINUTES * 60
    )


@router.post("/logout", response_model=MessageResponse)
async def logout(
    response: Response,
    sentrix_refresh_token: str = Cookie(None),
    db: AsyncSession = Depends(get_db)
):
    """Revoke refresh session in database and clear client cookies."""
    if sentrix_refresh_token:
        await AuthService.revoke_session(db, sentrix_refresh_token)

    response.delete_cookie(key="sentrix_refresh_token", path="/api/v1/auth")
    response.delete_cookie(key="sentrix_access_token", path="/")

    return MessageResponse(message="Successfully logged out of SENTRIX AI")


@router.get("/me", response_model=UserResponse)
async def get_current_user_profile(
    current_user: User = Depends(get_current_user)
):
    """Return authenticated user profile and permissions."""
    return UserResponse.model_validate(current_user)


@router.put("/me/preferences", response_model=UserResponse)
async def update_preferences(
    payload: PreferencesRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Save the user's display preferences (colour theme), so they follow them across browsers."""
    user = await db.get(User, current_user.id)
    user.theme = payload.theme
    await db.commit()
    await db.refresh(user)
    return UserResponse.model_validate(user)


@router.post("/change-password", response_model=MessageResponse)
async def change_password(
    payload: ChangePasswordRequest,
    current_user: User = Depends(get_current_user),
    db: AsyncSession = Depends(get_db)
):
    """Change user password and clear initial password change requirement."""
    await AuthService.change_password(
        db=db,
        user=current_user,
        current_password=payload.current_password,
        new_password=payload.new_password
    )
    return MessageResponse(message="Password successfully updated")

