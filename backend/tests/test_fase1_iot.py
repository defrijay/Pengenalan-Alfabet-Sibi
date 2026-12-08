from datetime import datetime, timedelta

import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.core.iot_eval import (
    build_ldr_calibration,
    evaluate_distance_group,
    evaluate_light_sample,
    evaluate_output_match,
    interpolate_lux,
)
from app.db import models
from app.db.database import get_db
from app.main import app


def test_output_match_threshold_boundaries():
    assert evaluate_output_match(0.70, "Pendek") == ("Pendek", True)
    assert evaluate_output_match(0.70, "Panjang") == ("Pendek", False)
    assert evaluate_output_match(0.699, "Panjang") == ("Panjang", True)
    assert evaluate_output_match(0.699, "Pendek") == ("Panjang", False)
    assert evaluate_output_match(0.701, "Pendek") == ("Pendek", True)
    assert evaluate_output_match(0.85, None) == ("Pendek", None)


def test_distance_group_error_and_minus_one_no_echo():
    res = evaluate_distance_group(
        actual_cm=35.0,
        readings=[35.5, 36.0, 35.0],
        led_reports=["Tetap (Ideal)", "Tetap (Ideal)", "Tetap (Ideal)"],
    )
    assert res["mean_cm"] == pytest.approx(35.5, abs=0.01)
    assert res["abs_error_cm"] == pytest.approx(0.5, abs=0.01)
    assert res["error_pct"] == pytest.approx(1.43, abs=0.01)
    assert res["in_range"] is True
    assert res["led_indicator_status"] == "Tetap (Ideal)"

    # Nilai -1 = tidak ada gema, BUKAN 0
    no_echo = evaluate_distance_group(
        actual_cm=75.0,
        readings=[-1.0, -1.0, -1.0],
        led_reports=["Kedip (Di Luar Rentang)"],
    )
    assert no_echo["mean_cm"] is None
    assert no_echo["status_text"] == "tidak ada gema"
    assert no_echo["no_echo_count"] == 3
    assert no_echo["led_indicator_status"] == "Kedip (Di Luar Rentang)"


def test_ldr_calibration_monotonicity_and_interpolation():
    good = [(28, 300), (120, 900), (150, 1400), (250, 2200), (460, 3500)]
    cal = build_ldr_calibration(good)
    assert cal["cal_adc"] == [300.0, 900.0, 1400.0, 2200.0, 3500.0]
    assert "LUX_CAL_ADC_LIST" in cal["define_block"]
    assert "LUX_CAL_LUX_LIST" in cal["define_block"]

    # Interpolasi titik tengah & clamping ujung
    assert interpolate_lux(600.0, cal["cal_adc"], cal["cal_lux"]) == pytest.approx(74.0, abs=0.01)
    assert interpolate_lux(100.0, cal["cal_adc"], cal["cal_lux"]) == 28.0
    assert interpolate_lux(4000.0, cal["cal_adc"], cal["cal_lux"]) == 460.0

    # Non-monoton harus ditolak
    bad = [(28, 300), (120, 1200), (150, 900), (250, 2200), (460, 3500)]
    with pytest.raises(ValueError):
        build_ldr_calibration(bad)


def test_light_evaluation_compares_against_phone_lux():
    # Lux ponsel 120 (< 150) -> seharusnya LED Menyala meski lux ESP32 meleset ke 160
    r = evaluate_light_sample("Redup", lux_phone=120.0, lux_esp32=160.0, helper_led_status="Mati")
    assert r["below_threshold_phone"] is True
    assert r["is_matched"] is False
    assert r["lux_diff"] == pytest.approx(40.0, abs=0.01)


def test_stale_telemetry_rejected_and_fresh_accepted(monkeypatch):
    monkeypatch.setattr(settings, "lab_token", "lab-tok")
    monkeypatch.setattr(settings, "device_token", "dev-tok")
    hdr_lab = {"X-Lab-Token": "lab-tok"}
    hdr_dev = {"X-Device-Token": "dev-tok"}

    with TestClient(app) as client:
        client.delete("/iot/telemetry", headers=hdr_lab)
        run = client.post(
            "/experiments/runs", json={"kind": "jarak", "label": "Uji Jarak"}, headers=hdr_lab
        ).json()
        run_id = run["id"]

        # Masukkan telemetri lalu buat created_at basi (10 detik lalu)
        rec = client.post(
            "/iot/telemetry",
            json={"device_id": "esp32-sibi-01", "measured_distance_cm": 35.0, "adc_raw": 1200},
            headers=hdr_dev,
        ).json()
        db_dep = app.dependency_overrides.get(get_db, get_db)
        db = next(db_dep())
        row = db.query(models.IoTTelemetry).filter(models.IoTTelemetry.id == rec["id"]).first()
        row.created_at = datetime.utcnow() - timedelta(seconds=10)
        db.commit()

        # Ditolak karena basi > 3 detik
        stale_res = client.post(
            f"/experiments/runs/{run_id}/sample",
            json={
                "kind": "jarak",
                "actual_distance_cm": 35.0,
                "clicked_at": (datetime.utcnow() - timedelta(seconds=20)).isoformat(),
            },
            headers=hdr_lab,
        )
        assert stale_res.status_code == 409

        # Kirim telemetri segar setelah klik -> diterima
        clicked_at = (datetime.utcnow() - timedelta(milliseconds=100)).isoformat()
        client.post(
            "/iot/telemetry",
            json={
                "device_id": "esp32-sibi-01",
                "measured_distance_cm": 35.4,
                "led_indicator_status": "Tetap (Ideal)",
                "adc_raw": 1250,
            },
            headers=hdr_dev,
        )
        fresh_res = client.post(
            f"/experiments/runs/{run_id}/sample",
            json={"kind": "jarak", "actual_distance_cm": 35.0, "clicked_at": clicked_at},
            headers=hdr_lab,
        )
        assert fresh_res.status_code == 200
        assert fresh_res.json()["measured_distance_cm"] == pytest.approx(35.4, abs=0.01)

        summary = client.get(f"/experiments/runs/{run_id}/distance-summary", headers=hdr_lab).json()
        assert len(summary["rows"]) == 1
        assert summary["rows"][0]["abs_error_cm"] == pytest.approx(0.4, abs=0.01)
