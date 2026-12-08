"""Menjalankan migrasi Alembic secara aman saat container start (termasuk DB Railway yang sebelumnya dibuat via create_all)."""

import traceback
from pathlib import Path

from alembic import command
from alembic.config import Config
from sqlalchemy import create_engine, inspect, text

from app.config import settings


def run_safe_migration() -> None:
    try:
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
                    row = conn.execute(
                        text("SELECT version_num FROM alembic_version LIMIT 1")
                    ).first()
                    stamped = row is not None
        finally:
            engine.dispose()

        if has_sessions and not stamped:
            print("[Migrate] Tabel awal sudah ada tanpa alembic_version -> stamp 0001", flush=True)
            command.stamp(cfg, "0001")

        print("[Migrate] Menjalankan alembic upgrade head...", flush=True)
        command.upgrade(cfg, "head")
        print("[Migrate] Selesai.", flush=True)
    except Exception:
        print("[Migrate] Warning: migrasi otomatis gagal (server tetap dijalankan):", flush=True)
        traceback.print_exc()


if __name__ == "__main__":
    run_safe_migration()
