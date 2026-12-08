from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

from app.api.routes import diag, experiments, health, inference, lab, sessions
from app.config import settings
from app.core.model_loader import load_model
from app.db.database import Base, engine, get_db
from app.db import models


@asynccontextmanager
async def lifespan(app: FastAPI):
    # Buat tabel otomatis jika belum ada di database
    try:
        Base.metadata.create_all(bind=engine)
    except Exception as e:
        print(f"[Warning] Gagal create_all database: {e}")

    # Muat model sekali saja saat server nyala, bukan setiap request.
    load_model()
    yield


app = FastAPI(title=settings.app_name, lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origin_regex=r"https?://.*",
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.middleware("http")
async def record_predict_payload_bytes(request: Request, call_next):
    """Middleware ringan: mencatat req_bytes dan resp_bytes untuk POST /predict."""
    if request.method == "POST" and request.url.path == "/predict":
        body = await request.body()
        request.state.req_bytes = len(body)
        response = await call_next(request)
        tid = getattr(request.state, "translation_id", None)
        cl = response.headers.get("content-length")
        if tid and cl and cl.isdigit():
            resp_bytes = int(cl)
            db_dep = app.dependency_overrides.get(get_db, get_db)
            db_gen = db_dep()
            try:
                db = next(db_gen)
                rec = db.query(models.Translation).filter(models.Translation.id == tid).first()
                if rec is not None:
                    rec.resp_bytes = resp_bytes
                    db.commit()
            except Exception:
                pass
            finally:
                try:
                    next(db_gen)
                except StopIteration:
                    pass
        return response
    return await call_next(request)


@app.get("/")
def root():
    return {
        "app": settings.app_name,
        "status": "online",
        "docs_url": "/docs",
        "health_url": "/health",
    }


app.include_router(health.router)
app.include_router(sessions.router)
app.include_router(inference.router)
app.include_router(lab.router)
app.include_router(experiments.router)
app.include_router(diag.router)
