from datetime import datetime
from typing import Optional
import uuid
from typing import Literal
from pydantic import BaseModel, ConfigDict, EmailStr, Field


class LoginRequest(BaseModel):
    username_or_email: str = Field(..., min_length=3, max_length=255)
    password: str = Field(..., min_length=8, max_length=128)
    remember_me: bool = False


class TokenResponse(BaseModel):
    access_token: str
    token_type: str = "Bearer"
    expires_in_seconds: int


class UserResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: uuid.UUID
    username: str
    email: str
    role: str
    is_active: bool
    require_password_change: bool
    theme: str = "system"
    created_at: datetime


class PreferencesRequest(BaseModel):
    theme: Literal["system", "light", "dark"]



class LoginResponse(BaseModel):
    user: UserResponse
    tokens: TokenResponse
    is_persistent_session: bool


class ChangePasswordRequest(BaseModel):
    current_password: str = Field(..., min_length=8)
    new_password: str = Field(..., min_length=10)


class MessageResponse(BaseModel):
    message: str
    status: str = "success"

