"""
test_iot_integration.py
Simulasi perilaku ESP32 terhadap backend (tanpa perangkat fisik):
  - polling GET /predict/latest (kunci predicted_class/label, confidence 0-1, confidence_pct, age_seconds)
  - filter max_age_s agar hasil lama tidak memicu getar
  - heartbeat POST /iot/telemetry -> dashboard web melihat ESP32 online + jarak/lux nyata
  - telemetri aktuasi dengan latensi
Memakai database SQLite in-memory seperti test_inference.py.
"""

import time

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.ext.compiler import compiles
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool


@compiles(JSONB, "sqlite")
def compile_jsonb_sqlite(type_, compiler, **kw):
    return "JSON"


from app.config import settings
from app.db.database import Base, get_db
from app.main import app

engine = create_engine(
    "sqlite:///:memory:",
    connect_args={"check_same_thread": False},
    poolclass=StaticPool,
)
TestingSessionLocal = sessionmaker(autocommit=False, autoflush=False, bind=engine)
Base.metadata.create_all(bind=engine)


def override_get_db():
    db = TestingSessionLocal()
    try:
        yield db
    finally:
        db.close()


app.dependency_overrides[get_db] = override_get_db


LAB_HDR = {"X-Lab-Token": "test-lab-token"}
DEV_HDR = {"X-Device-Token": "test-dev-token"}


@pytest.fixture(scope="module")
def client():
    orig_lab, orig_dev = settings.lab_token, settings.device_token
    settings.lab_token = "test-lab-token"
    settings.device_token = "test-dev-token"
    try:
        with TestClient(app) as c:
            yield c
    finally:
        settings.lab_token = orig_lab
        settings.device_token = orig_dev


def _predict(client) -> dict:
    session = client.post("/sessions/start").json()
    payload = {
        "session_id": session["session_id"],
        "landmarks": [{"x": 0.5 + 0.01 * i, "y": 0.5, "z": 0.0} for i in range(21)],
    }
    res = client.post("/predict", json=payload)
    assert res.status_code == 200
    return res.json()


def test_latest_empty_has_null_id(client):
    # Bersihkan log (modul test lain berbagi override DB yang sama)
    assert client.delete("/logs", headers=LAB_HDR).status_code == 200
    res = client.get("/predict/latest")
    assert res.status_code == 200
    assert res.json()["translation_id"] is None


def test_latest_exposes_label_alias_and_percent(client):
    pred = _predict(client)
    data = client.get("/predict/latest").json()
    assert data["translation_id"] == pred["translation_id"]
    assert data["predicted_class"] == pred["predicted_class"]
    assert data["label"] == pred["predicted_class"]
    assert 0.0 <= data["confidence"] <= 1.0
    assert data["confidence_pct"] == pytest.approx(data["confidence"] * 100.0, abs=0.01)
    assert data["age_seconds"] is not None and data["age_seconds"] >= 0


def test_latest_max_age_filters_stale_result(client):
    _predict(client)
    time.sleep(0.3)
    stale = client.get("/predict/latest", params={"max_age_s": 0.1}).json()
    assert stale["translation_id"] is None  # tidak memicu getar
    fresh = client.get("/predict/latest", params={"max_age_s": 60}).json()
    assert fresh["translation_id"] is not None


def test_heartbeat_makes_esp32_online_with_real_sensor_values(client):
    # sebelum heartbeat: belum ada telemetri
    client.delete("/iot/telemetry", headers=LAB_HDR)
    before = client.get("/iot/telemetry", params={"limit": 1}).json()
    assert before["esp32_online"] is False

    hb = {
        "device_id": "esp32-sibi-01",
        "measured_distance_cm": 37.4,
        "distance_in_range": True,
        "led_indicator_status": "Tetap (Ideal)",
        "light_condition": "Redup",
        "measured_lux": 121.0,
        "lux_threshold": 150.0,
        "helper_led_status": "Menyala",
    }
    assert client.post("/iot/telemetry", json=hb, headers=DEV_HDR).status_code == 200

    after = client.get("/iot/telemetry", params={"limit": 1}).json()
    assert after["esp32_online"] is True
    assert after["latest_distance_cm"] == pytest.approx(37.4)
    assert after["latest_lux"] == pytest.approx(121.0)
    assert after["helper_led_status"] == "Menyala"


def test_heartbeat_without_echo_has_null_distance(client):
    hb = {"device_id": "esp32-sibi-01", "distance_in_range": False, "measured_lux": 300.0,
          "helper_led_status": "Mati"}
    assert client.post("/iot/telemetry", json=hb, headers=DEV_HDR).status_code == 200
    data = client.get("/iot/telemetry", params={"limit": 1}).json()
    assert data["latest_distance_cm"] is None
    assert data["latest_lux"] == pytest.approx(300.0)


def test_actuation_telemetry_links_translation_and_total_latency(client):
    pred = _predict(client)
    body = {
        "device_id": "esp32-sibi-01",
        "translation_id": pred["translation_id"],
        "predicted_letter": pred["predicted_class"],
        "target_letter": pred["predicted_class"],
        "confidence": pred["confidence"],
        "vibration_pattern": "Pendek",
        "is_output_matched": True,
        "wifi_latency_ms": 41,
        "actuation_latency_ms": 0.35,
        "measured_distance_cm": 30.0,
        "measured_lux": 200.0,
    }
    res = client.post("/iot/telemetry", json=body, headers=DEV_HDR)
    assert res.status_code == 200
    item = res.json()
    assert item["translation_id"] == pred["translation_id"]
    assert item["total_e2e_ms"] == pytest.approx(41.35, abs=0.01)
