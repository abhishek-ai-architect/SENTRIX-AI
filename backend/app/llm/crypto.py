"""Symmetric encryption for provider API keys at rest (Fernet / AES-128-CBC + HMAC-SHA256)."""
import base64
import hashlib
from typing import Optional

from cryptography.fernet import Fernet, InvalidToken

from app.core.config import settings


def _fernet() -> Fernet:
    """Derive a stable Fernet key from LLM_ENCRYPTION_KEY (preferred) or JWT_SECRET_KEY."""
    secret = settings.LLM_ENCRYPTION_KEY or settings.JWT_SECRET_KEY
    digest = hashlib.sha256(f"sentrix-llm-keys::{secret}".encode("utf-8")).digest()
    return Fernet(base64.urlsafe_b64encode(digest))


def encrypt_secret(plaintext: str) -> str:
    return _fernet().encrypt(plaintext.encode("utf-8")).decode("utf-8")


def decrypt_secret(ciphertext: Optional[str]) -> Optional[str]:
    if not ciphertext:
        return None
    try:
        return _fernet().decrypt(ciphertext.encode("utf-8")).decode("utf-8")
    except (InvalidToken, ValueError):
        # Encryption secret rotated: the stored key can no longer be recovered.
        return None


def mask_secret(secret: Optional[str]) -> Optional[str]:
    """Render a key as `sk-or-v1-••••••••a1b2`: recognisable prefix + last 4 chars only."""
    if not secret:
        return None
    if len(secret) <= 8:
        return "•" * 8
    prefix = ""
    for sep in ("-", "_"):
        idx = secret.find(sep)
        if 0 < idx <= 8:
            # Keep at most two prefix segments (e.g. "sk-or-") but never more than 9 chars.
            second = secret.find(sep, idx + 1)
            end = second + 1 if 0 < second <= 8 else idx + 1
            prefix = secret[:end]
            break
    return f"{prefix}{'•' * 8}{secret[-4:]}"
