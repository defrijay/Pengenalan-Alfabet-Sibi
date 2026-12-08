"""Menjalankan migrasi Alembic secara aman saat container start (termasuk DB Railway yang sebelumnya dibuat via create_all)."""

from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text

from app.config import settings


def run_safe_migration() -> None:
    backend_dir = Path(__file__).resolve().parents[2]
    cfg = Config(str(backend_dir / "alembic.ini"))
    cfg.set_main_option("script_location", str(backend_dir / "alembic"))

    engine = create_engine(settings.sync_database_url, pool_pre_ping=True)
    try:
        insp = inspect(engine)
        has_sessions = insp.has_table("sessions")
        has_alembic = insp.has_table("alembic_version")
        stamped = False
        if has_alembic:
            with engine.connect() as conn:
                row = conn.execute(text("SELECT version_num FROM alembic_version LIMIT 1")).first()
                stamped = row is not None
    finally:
        engine.dispose()

    # Jika tabel awal sudah dibuat lewat create_all (seperti di Railway), stamp ke 0001 dulu
    if has_sessions and not stamped:
        print("[Migrate] Tabel awal sudah ada tanpa alembic_version -> stamp 0001")
        command.stamp(cfg, "0001")

    print("[Migrate] Menjalankan alembic upgrade head...")
    command.upgrade(cfg, "head")
    print("[Migrate] Selesai.")


if __name__ == "__main__":
    run_safe_migration()
