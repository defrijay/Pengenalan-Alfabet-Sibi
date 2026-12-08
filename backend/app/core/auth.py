import secrets

from fastapi import Header, HTTPException

from app.config import settings


def require_lab_token(
    x_lab_token: str | None = Header(default=None, alias="X-Lab-Token"),
) -> str:
    """Bila LAB_TOKEN kosong, izinkan langsung masuk; bila diisi, wajib cocok."""
    expected = settings.lab_token.strip()
    if not expected:
        return ""
    if not x_lab_token or not secrets.compare_digest(x_lab_token, expected):
        raise HTTPException(status_code=401, detail="Token tidak valid")
    return x_lab_token


def require_device_token(
    x_device_token: str | None = Header(default=None, alias="X-Device-Token"),
) -> str:
    """Bila DEVICE_TOKEN kosong, izinkan langsung; bila diisi, wajib cocok."""
    expected = settings.device_token.strip()
    if not expected:
        return ""
    if not x_device_token or not secrets.compare_digest(x_device_token, expected):
        raise HTTPException(status_code=401, detail="Device token tidak valid")
    return x_device_token
