import os
from pathlib import Path

from alembic import command
from alembic.config import Config
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect

from app.config import settings
from app.db import models
from app.db.database import get_db
from app.main import app


def test_alembic_0002_upgrade_and_downgrade(tmp_path: Path):
    db_file = tmp_path / "alembic_test.db"
    db_url = f"sqlite:///{db_file.as_posix()}"

    backend_dir = Path(__file__).resolve().parents[1]
    cfg = Config(str(backend_dir / "alembic.ini"))
    cfg.set_main_option("script_location", str(backend_dir / "alembic"))

    old_url = settings.database_url
    settings.database_url = db_url
    try:
        command.upgrade(cfg, "0002")
        engine = create_engine(db_url)
        insp = inspect(engine)
        for tbl in (
            "iot_telemetry",
            "experiment_runs",
            "experiment_samples",
            "benchmark_runs",
            "reliability_events",
            "panduan_samples",
        ):
            assert insp.has_table(tbl), f"Tabel {tbl} tidak ditemukan setelah upgrade 0002"

        iot_cols = {c["name"] for c in insp.get_columns("iot_telemetry")}
        assert {"is_simulated", "adc_raw", "rssi_dbm", "t0_ms", "t3_ms", "route", "run_id"} <= iot_cols
        trans_cols = {c["name"] for c in insp.get_columns("translations")}
        assert {"inference_ms", "req_bytes", "resp_bytes"} <= trans_cols

        command.downgrade(cfg, "0001")
        insp2 = inspect(engine)
        assert not insp2.has_table("experiment_runs")
        assert not insp2.has_table("panduan_samples")
        trans_cols_down = {c["name"] for c in insp2.get_columns("translations")}
        assert "inference_ms" not in trans_cols_down
        engine.dispose()
    finally:
        settings.database_url = old_url


def test_hide_simulated_and_optional_fields(monkeypatch):
    monkeypatch.setattr(settings, "lab_token", "lab-tok")
    monkeypatch.setattr(settings, "device_token", "dev-tok")
    with TestClient(app) as client:
        client.delete("/iot/telemetry", headers={"X-Lab-Token": "lab-tok"})
        # Data simulator lama (device_id ESP32-SIBI-S*) otomatis is_simulated=True
        r_sim = client.post(
            "/iot/telemetry",
            json={"device_id": "ESP32-SIBI-S1", "measured_distance_cm": 25.3},
            headers={"X-Device-Token": "dev-tok"},
        )
        assert r_sim.status_code == 200
        assert r_sim.json()["is_simulated"] is True

        # Data perangkat nyata
        r_real = client.post(
            "/iot/telemetry",
            json={"device_id": "esp32-sibi-01", "measured_distance_cm": 33.0, "adc_raw": 1400},
            headers={"X-Device-Token": "dev-tok"},
        )
        assert r_real.status_code == 200
        assert r_real.json()["is_simulated"] is False
        assert r_real.json()["adc_raw"] == 1400

        # Default hide_simulated=True hanya mengembalikan data nyata
        default_res = client.get("/iot/telemetry").json()
        assert len(default_res["records"]) == 1
        assert default_res["records"][0]["device_id"] == "esp32-sibi-01"

        # hide_simulated=False menampilkan keduanya
        all_res = client.get("/iot/telemetry", params={"hide_simulated": False}).json()
        assert len(all_res["records"]) == 2


def test_predict_records_inference_and_payload_bytes(monkeypatch):
    with TestClient(app) as client:
        sess = client.post("/sessions/start").json()
        payload = {
            "session_id": sess["session_id"],
            "landmarks": [{"x": 0.5 + 0.01 * i, "y": 0.5, "z": 0.0} for i in range(21)],
        }
        res = client.post("/predict", json=payload)
        assert res.status_code == 200
        tid = res.json()["translation_id"]

        db_dep = app.dependency_overrides.get(get_db, get_db)
        db = next(db_dep())
        rec = db.query(models.Translation).filter(models.Translation.id == tid).first()
        assert rec is not None
        assert rec.inference_ms is not None and rec.inference_ms >= 0
        assert rec.req_bytes is not None and rec.req_bytes > 0
        assert rec.resp_bytes is not None and rec.resp_bytes > 0


def test_create_experiment_run_requires_lab_token(monkeypatch):
    monkeypatch.setattr(settings, "lab_token", "lab-tok")
    with TestClient(app) as client:
        body = {"kind": "output", "label": "Sesi Uji 24 Huruf"}
        assert client.post("/experiments/runs", json=body).status_code == 401
        ok = client.post("/experiments/runs", json=body, headers={"X-Lab-Token": "lab-tok"})
        assert ok.status_code == 200
        assert ok.json()["kind"] == "output"
        assert ok.json()["label"] == "Sesi Uji 24 Huruf"
