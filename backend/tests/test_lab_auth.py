from fastapi.testclient import TestClient

from app.config import settings
from app.main import app


def test_lab_verify_open_when_token_empty(monkeypatch):
    monkeypatch.setattr(settings, "lab_token", "")
    with TestClient(app) as client:
        res = client.get("/lab/verify")
        assert res.status_code == 200


def test_lab_verify_and_protected_deletes(monkeypatch):
    monkeypatch.setattr(settings, "lab_token", "secret-lab-123")
    with TestClient(app) as client:
        assert client.get("/lab/verify").status_code == 401
        assert client.get("/lab/verify", headers={"X-Lab-Token": "wrong"}).status_code == 401
        ok = client.get("/lab/verify", headers={"X-Lab-Token": "secret-lab-123"})
        assert ok.status_code == 200
        assert ok.json()["mode"] == "researcher"

        # DELETE /logs dan DELETE /iot/telemetry wajib X-Lab-Token
        assert client.delete("/logs").status_code == 401
        assert client.delete("/iot/telemetry").status_code == 401
        assert client.delete("/logs", headers={"X-Lab-Token": "secret-lab-123"}).status_code == 200
        assert (
            client.delete("/iot/telemetry", headers={"X-Lab-Token": "secret-lab-123"}).status_code
            == 200
        )


def test_device_token_for_iot_telemetry(monkeypatch):
    monkeypatch.setattr(settings, "device_token", "esp32-dev-token")
    payload = {"device_id": "esp32-sibi-01", "measured_distance_cm": 35.0, "measured_lux": 220.0}
    with TestClient(app) as client:
        assert client.post("/iot/telemetry", json=payload).status_code == 401
        assert (
            client.post(
                "/iot/telemetry", json=payload, headers={"X-Device-Token": "wrong"}
            ).status_code
            == 401
        )
        ok = client.post(
            "/iot/telemetry", json=payload, headers={"X-Device-Token": "esp32-dev-token"}
        )
        assert ok.status_code == 200
        assert ok.json()["device_id"] == "esp32-sibi-01"


def test_public_endpoints_remain_open(monkeypatch):
    monkeypatch.setattr(settings, "lab_token", "secret-lab-123")
    monkeypatch.setattr(settings, "device_token", "esp32-dev-token")
    with TestClient(app) as client:
        assert client.get("/health").status_code == 200
        assert client.get("/predict/latest").status_code == 200
