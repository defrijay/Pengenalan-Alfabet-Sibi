import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.core.network_eval import (
    compute_payload_metrics,
    compute_throughput_and_error_rate,
    summarize_latency_decomposition,
    wilson_ci,
)
from app.main import app


def test_latency_decomposition_percentiles_contribution_and_rejection():
    # 5 warm-up + 5 valid + 2 invalid (incomplete & negative T_jaringan)
    rows = []
    for i in range(10):
        rows.append(
            {
                "t0_ms": 1000.0 + i * 100,
                "t1_ms": 1010.0 + i * 100,  # T_koneksi = 10
                "t2_ms": 1110.0 + i * 100,  # t2 - t1 = 100 -> T_jaringan = 80
                "t3_ms": 1120.0 + i * 100,  # T_aktuasi = 10, T_total = 120
                "inference_ms": 20.0,
            }
        )
    # Baris tidak lengkap
    rows.append({"t0_ms": 5000.0, "t1_ms": None, "t2_ms": 5100.0, "t3_ms": 5110.0, "inference_ms": 20.0})
    # Baris T_jaringan negatif (inference_ms > t2 - t1)
    rows.append({"t0_ms": 6000.0, "t1_ms": 6010.0, "t2_ms": 6020.0, "t3_ms": 6030.0, "inference_ms": 50.0})

    s = summarize_latency_decomposition(rows, drop_first=5)
    assert s["n_valid"] == 5
    assert s["dropped_warmup"] == 5
    assert s["rejected_count"] == 2
    comps = s["components"]
    assert comps["t_koneksi"]["mean"] == pytest.approx(10.0)
    assert comps["t_jaringan"]["mean"] == pytest.approx(80.0)
    assert comps["t_infer"]["mean"] == pytest.approx(20.0)
    assert comps["t_aktuasi"]["mean"] == pytest.approx(10.0)
    assert comps["t_total"]["mean"] == pytest.approx(120.0)
    contrib_sum = sum(
        comps[k]["contribution_pct"] for k in ("t_koneksi", "t_jaringan", "t_infer", "t_aktuasi")
    )
    assert contrib_sum == pytest.approx(100.0, abs=0.01)


def test_throughput_error_rate_and_payload_metrics():
    tp, err = compute_throughput_and_error_rate(total_requests=100, failures=5, duration_s=4.0)
    assert tp == 25.0
    assert err == 5.0

    rows = compute_payload_metrics(
        req_bytes=[1000, 1000],
        resp_bytes=[200, 200],
        jpeg_bytes=[50000, 50000],
        throughput_mbps=10.0,
    )
    assert rows[0]["ratio_to_json"] == 1.0
    assert rows[2]["ratio_to_json"] == 50.0
    # 50000 bytes * 8 / (10 Mbps * 1000) = 40.0 ms
    assert rows[2]["est_tx_ms"] == pytest.approx(40.0, abs=0.01)


def test_wilson_ci_reference_cases():
    lo50, hi50 = wilson_ci(50, 50)
    assert lo50 == pytest.approx(92.87, abs=0.1)
    assert hi50 == 100.0

    lo44, hi44 = wilson_ci(44, 50)
    assert lo44 == pytest.approx(76.20, abs=0.15)
    assert hi44 == pytest.approx(94.38, abs=0.15)

    lo0, hi0 = wilson_ci(0, 50)
    assert lo0 == 0.0
    assert hi0 == pytest.approx(7.13, abs=0.1)


def test_diag_endpoints_and_maintenance_mode(monkeypatch):
    monkeypatch.setattr(settings, "lab_token", "lab-tok")
    monkeypatch.setattr(settings, "device_token", "dev-tok")
    hdr_lab = {"X-Lab-Token": "lab-tok"}
    hdr_dev = {"X-Device-Token": "dev-tok"}

    with TestClient(app) as client:
        assert client.get("/diag/ping", headers=hdr_lab).status_code == 200
        mem = client.get("/diag/memory", headers=hdr_lab)
        assert mem.status_code == 200 and mem.json()["rss_mb"] > 0

        echo = client.post("/diag/echo", content=b"x" * 1024, headers=hdr_lab)
        assert echo.status_code == 200 and echo.json()["received_bytes"] == 1024

        too_big = client.post("/diag/echo", content=b"x" * (2 * 1024 * 1024 + 1), headers=hdr_lab)
        assert too_big.status_code == 413

        # MAINTENANCE_MODE=true -> /predict/latest 503
        monkeypatch.setattr(settings, "maintenance_mode", True)
        assert client.get("/predict/latest").status_code == 503
        monkeypatch.setattr(settings, "maintenance_mode", False)

        # Reliability batch + summary
        batch = [
            {"scenario": "S3", "seq": 1, "outcome": "http_error", "http_code": 503, "error_pattern_played": True, "ready_after_ms": 120},
            {"scenario": "S1", "seq": 1, "outcome": "ok", "http_code": 200, "rssi_dbm": -55, "ready_after_ms": 40},
        ]
        ev_res = client.post("/iot/reliability-events", json=batch, headers=hdr_dev)
        assert ev_res.status_code == 200 and ev_res.json()["saved_count"] == 2
        rel_sum = client.get("/experiments/reliability-summary", headers=hdr_lab).json()
        assert len(rel_sum["rows"]) == 3

        # Path comparison: lokal E2E harus "menunggu ESP32" bila belum ada telemetri ESP32 lokal
        cmp_res = client.get("/experiments/path-comparison", headers=hdr_lab).json()
        lokal_row = next(r for r in cmp_res["rows"] if "Lokal" in r["jalur"])
        assert lokal_row["e2e_label"] == "menunggu ESP32"
