import pytest
from fastapi.testclient import TestClient

from app.config import settings
from app.core.network_eval import wilson_ci
from app.core.panduan_eval import exact_mcnemar_two_sided, summarize_ambang_grid, summarize_panduan
from app.main import app


def test_wilson_10_of_10():
    lo, hi = wilson_ci(10, 10, z=1.96)
    assert lo == pytest.approx(72.25, abs=0.1)  # ~72,2%
    assert hi == 100.0


def test_mcnemar_exact_reference_cases():
    r1 = exact_mcnemar_two_sided(b=25, c=2, n_pairs=120)
    assert r1["p_exact"] < 0.001
    assert r1["p_label"] == "p < 0,001"
    assert r1["significant"] is True

    r2 = exact_mcnemar_two_sided(b=13, c=2, n_pairs=120, is_vs_screen=True)
    assert r2["p_exact"] == pytest.approx(0.007385, abs=0.0001)  # p = 0,0074
    assert r2["significant"] is True
    assert r2["comparison"] == "unggul"

    r_eq = exact_mcnemar_two_sided(b=5, c=5, n_pairs=120, is_vs_screen=True)
    assert r_eq["p_exact"] == pytest.approx(1.0)
    assert r_eq["significant"] is False
    assert r_eq["comparison"] == "setara"

    r_zero = exact_mcnemar_two_sided(b=0, c=0, n_pairs=120, is_vs_screen=True)
    assert r_zero["p_exact"] == 1.0
    assert r_zero["significant"] is False


def test_panduan_duplicate_and_incomplete_and_ambang_grid(monkeypatch):
    monkeypatch.setattr(settings, "lab_token", "lab-tok")
    hdr = {"X-Lab-Token": "lab-tok"}

    with TestClient(app) as client:
        run = client.post(
            "/experiments/runs",
            json={"kind": "panduan", "label": "Uji Panduan"},
            headers=hdr,
        ).json()
        run_id = run["id"]

        sample = {
            "run_id": run_id,
            "condition": "tanpa",
            "letter": "A",
            "rep": 1,
            "detected": True,
            "predicted": "A",
            "confidence": 0.91,
        }
        assert client.post("/experiments/panduan/samples", json=sample, headers=hdr).status_code == 200
        # Duplikat (run_id, condition, letter, rep) wajib ditolak 409
        assert client.post("/experiments/panduan/samples", json=sample, headers=hdr).status_code == 409

        # Ringkasan belum lengkap wajib 422 (jangan menghitung)
        assert client.get(f"/experiments/panduan/summary?run_id={run_id}", headers=hdr).status_code == 422

        # Tambahkan pasangan lengkap untuk layar & iot
        for cond, det in (("layar", False), ("iot", True)):
            r = client.post(
                "/experiments/panduan/samples",
                json={
                    "run_id": run_id,
                    "condition": cond,
                    "letter": "A",
                    "rep": 1,
                    "detected": det,
                    "predicted": "A" if det else None,
                    "confidence": 0.9 if det else None,
                },
                headers=hdr,
            )
            assert r.status_code == 200

        summary = client.get(f"/experiments/panduan/summary?run_id={run_id}", headers=hdr)
        assert summary.status_code == 200
        assert summary.json()["n_per_condition"] == 1

        # Uji agregasi grid ambang 5x4
        run_amb = client.post(
            "/experiments/runs",
            json={"kind": "ambang", "label": "Uji Ambang"},
            headers=hdr,
        ).json()
        amb_id = run_amb["id"]
        # Dalam rentang ideal (35 cm, 460 lx): 1/1 = 100%
        assert (
            client.post(
                "/experiments/panduan/samples",
                json={
                    "run_id": amb_id,
                    "condition": "ambang",
                    "letter": "A",
                    "rep": 1,
                    "distance_ref_cm": 35.0,
                    "lux_level": "460",
                    "detected": True,
                    "predicted": "A",
                },
                headers=hdr,
            ).status_code
            == 200
        )
        # Di luar rentang (15 cm, 28 lx): 0/1 = 0%
        assert (
            client.post(
                "/experiments/panduan/samples",
                json={
                    "run_id": amb_id,
                    "condition": "ambang",
                    "letter": "A",
                    "rep": 1,
                    "distance_ref_cm": 15.0,
                    "lux_level": "28",
                    "detected": False,
                },
                headers=hdr,
            ).status_code
            == 200
        )
        grid = client.get(f"/experiments/ambang/grid?run_id={amb_id}", headers=hdr).json()
        assert grid["mean_in_range_pct"] == 100.0
        assert grid["mean_out_range_pct"] == 0.0


def test_soft_delete_panduan_and_end_run_and_payload_db(monkeypatch):
    monkeypatch.setattr(settings, "lab_token", "lab-tok")
    hdr = {"X-Lab-Token": "lab-tok"}

    with TestClient(app) as client:
        run = client.post(
            "/experiments/runs",
            json={"kind": "panduan", "label": "Soft Delete Test"},
            headers=hdr,
        ).json()
        run_id = run["id"]

        created = client.post(
            "/experiments/panduan/samples",
            json={
                "run_id": run_id,
                "condition": "tanpa",
                "letter": "B",
                "rep": 1,
                "detected": True,
                "predicted": "B",
            },
            headers=hdr,
        ).json()

        # Soft-delete hanya menandai is_deleted=True (tidak menghapus baris) & membuka slot ulang
        del_res = client.delete(f"/experiments/panduan/samples/{created['id']}", headers=hdr)
        assert del_res.status_code == 200
        assert del_res.json()["status"] == "marked_deleted"
        assert len(client.get(f"/experiments/panduan/samples?run_id={run_id}", headers=hdr).json()) == 0

        # Dapat merekam ulang pasangan (B, 1) setelah soft-delete
        re_add = client.post(
            "/experiments/panduan/samples",
            json={
                "run_id": run_id,
                "condition": "tanpa",
                "letter": "B",
                "rep": 1,
                "detected": False,
            },
            headers=hdr,
        )
        assert re_add.status_code == 200

        # Tutup sesi eksperimen (ended_at terisi)
        ended = client.patch(f"/experiments/runs/{run_id}/end", headers=hdr)
        assert ended.status_code == 200
        assert ended.json()["ended_at"] is not None

        # Payload sample tersimpan di DB & diringkas
        prun = client.post(
            "/experiments/runs",
            json={"kind": "payload", "label": "Payload DB"},
            headers=hdr,
        ).json()["id"]
        assert (
            client.post(
                f"/experiments/runs/{prun}/payload-sample",
                json={"req_bytes": 1000, "resp_bytes": 200, "jpeg_bytes": 50000},
                headers=hdr,
            ).status_code
            == 200
        )
        psum = client.get(
            f"/experiments/runs/{prun}/payload-summary?throughput_mbps=10", headers=hdr
        ).json()
        assert psum["n"] == 1
        assert psum["rows"][2]["ratio_to_json"] == 50.0
