import pytest
from app.core.security import (
    create_access_token,
    decode_access_token,
    generate_secure_token,
    get_password_hash,
    hash_token,
    verify_password
)


def test_password_hashing():
    password = "AdminSecurePassword2026!"
    hashed = get_password_hash(password)
    assert hashed != password
    assert verify_password(password, hashed) is True
    assert verify_password("WrongPassword123!", hashed) is False


def test_jwt_lifecycle():
    token = create_access_token(
        subject="admin",
        user_id="d1b1c2d3-0000-4000-8000-000000000001",
        role="admin"
    )
    payload = decode_access_token(token)
    assert payload is not None
    assert payload["sub"] == "admin"
    assert payload["role"] == "admin"
    assert payload["user_id"] == "d1b1c2d3-0000-4000-8000-000000000001"


def test_token_hash_and_entropy():
    raw_token = generate_secure_token(32)
    assert len(raw_token) >= 32
    hashed1 = hash_token(raw_token)
    hashed2 = hash_token(raw_token)
    assert hashed1 == hashed2
    assert len(hashed1) == 64  # SHA-256 hex length

