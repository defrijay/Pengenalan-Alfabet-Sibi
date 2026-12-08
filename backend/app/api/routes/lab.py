from fastapi import APIRouter, Depends

from app.core.auth import require_lab_token

router = APIRouter(prefix="/lab", tags=["lab"])


@router.get("/verify")
def verify_lab_token(_: str = Depends(require_lab_token)):
    """Verifikasi X-Lab-Token sebelum frontend berpindah ke Mode Peneliti."""
    return {"status": "ok", "mode": "researcher"}
