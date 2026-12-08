import json
import os
from pathlib import Path

from fastapi import APIRouter, Depends, HTTPException, Request

try:
    import psutil
except ImportError:
    psutil = None

from app.core.auth import require_lab_token

router = APIRouter(prefix="/diag", tags=["diagnostics"])

MAX_ECHO_BYTES = 2 * 1024 * 1024  # 2 MB


@router.get("/ping")
def diag_ping(_: str = Depends(require_lab_token)):
    return {"status": "ok"}


@router.get("/memory")
def diag_memory(_: str = Depends(require_lab_token)):
    """Mengukur RSS memori server NYATA lewat psutil (tanpa rumus perkiraan)."""
    if psutil is None:
        raise HTTPException(status_code=503, detail="psutil tidak tersedia di server")
    proc = psutil.Process(os.getpid())
    rss_mb = round(proc.memory_info().rss / (1024 * 1024), 2)
    return {"rss_mb": rss_mb}


@router.post("/echo")
async def diag_echo(request: Request, _: str = Depends(require_lab_token)):
    """Menerima blob hingga 2 MB untuk uji throughput unggah (Tabel 4.15), tanpa menyimpan."""
    body = await request.body()
    if len(body) > MAX_ECHO_BYTES:
        raise HTTPException(status_code=413, detail="Payload melebihi batas 2 MB")
    return {"received_bytes": len(body)}


@router.get("/sample-landmarks")
def diag_sample_landmarks(_: str = Depends(require_lab_token)):
    """Mengembalikan 24 huruf landmark nyata dari backend/tests/sample_landmarks.json."""
    sample_path = Path(__file__).resolve().parents[3] / "tests" / "sample_landmarks.json"
    if not sample_path.exists():
        raise HTTPException(status_code=404, detail="sample_landmarks.json tidak ditemukan")
    with open(sample_path, "r", encoding="utf-8") as f:
        return json.load(f)
