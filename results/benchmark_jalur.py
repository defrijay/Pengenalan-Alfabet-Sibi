"""
benchmark_jalur.py
Benchmark latensi untuk Bagian A (RM4 / Tabel 4.19):
  1. Cloud (Railway) — sanity check terhadap 873,90 ms (Tabel 4.13)
  2. Lokal (FastAPI di localhost:8000) — latensi API lokal + waktu inferensi S-GCN
     (catatan: latensi WiFi ESP32 & aktivasi output diukur terpisah saat ESP32 terhubung)
  3. Laptop saja (in-process Python, tanpa jaringan & tanpa ESP32) —
     dari 21 landmark siap sampai label & confidence tersedia

Protokol:
  - 24 huruf statis SIBI (A-Y tanpa J dan Z) dari backend/tests/sample_landmarks.json
  - 5 request warm-up dibuang per jalur
  - 24 huruf x 5 ulangan = 120 pengukuran per jalur
  - Jalankan Cloud dan Lokal berurutan di laptop dan WiFi yang sama
  - Simpan data mentah ke results/benchmark_jalur_raw.csv
  - Simpan ringkasan statistik ke results/benchmark_jalur_summary.json
"""

import csv
import json
import os
import sys
import time
import uuid
from datetime import datetime
from pathlib import Path

import httpx
import numpy as np

# Tambahkan backend ke sys.path untuk jalur "Laptop saja" (in-process)
ROOT_DIR = Path(__file__).resolve().parent.parent
BACKEND_DIR = ROOT_DIR / "backend"
sys.path.insert(0, str(BACKEND_DIR))

CLOUD_URL = "https://pengenalan-alfabet-sibi-production.up.railway.app"
LOCAL_URL = "http://127.0.0.1:8000"
SAMPLE_JSON = BACKEND_DIR / "tests" / "sample_landmarks.json"
RESULTS_DIR = ROOT_DIR / "results"
RESULTS_DIR.mkdir(parents=True, exist_ok=True)

WARMUP_COUNT = 5
REPS = 5


def load_samples() -> tuple[list[str], dict[str, list[dict]]]:
    with open(SAMPLE_JSON, "r", encoding="utf-8") as f:
        samples = json.load(f)
    letters = sorted(samples.keys())
    assert len(letters) == 24, f"Expected 24 letters, got {len(letters)}"
    return letters, samples


def start_session(client: httpx.Client, base_url: str, tag: str) -> str:
    try:
        r = client.post(
            f"{base_url}/sessions/start",
            json={"device_info": tag},
            timeout=15.0,
        )
        if r.status_code == 200:
            return r.json()["session_id"]
    except Exception as e:
        print(f"  [Warning] /sessions/start gagal ({e}), fallback UUID", flush=True)
    return str(uuid.uuid4())


def benchmark_http_path(
    path_name: str,
    base_url: str,
    letters: list[str],
    samples: dict[str, list[dict]],
) -> list[dict]:
    print(f"\n=== Menjalankan benchmark HTTP: {path_name} ({base_url}) ===", flush=True)
    rows: list[dict] = []

    with httpx.Client(timeout=20.0) as client:
        h = client.get(f"{base_url}/health")
        print(f"  /health -> {h.status_code} {h.text[:120]}", flush=True)
        session_id = start_session(client, base_url, f"benchmark_{path_name}")
        print(f"  session_id: {session_id}", flush=True)

        # Warm-up (dibuang)
        print(f"  Warm-up {WARMUP_COUNT} request...", flush=True)
        for w in range(WARMUP_COUNT):
            letter = letters[w % len(letters)]
            payload = {
                "session_id": session_id,
                "landmarks": samples[letter],
                "fps": 30,
                "lux": 410,
                "hand_scale": "Ideal",
            }
            resp = client.post(f"{base_url}/predict", json=payload)
            if resp.status_code != 200:
                raise RuntimeError(f"Warmup failed on {path_name}: {resp.status_code} {resp.text}")

        # Pengukuran utama: 5 ulangan x 24 huruf = 120 request
        last_rtt_ms = None
        seq = 0
        for rep in range(1, REPS + 1):
            for letter in letters:
                seq += 1
                payload = {
                    "session_id": session_id,
                    "landmarks": samples[letter],
                    "fps": 30,
                    "lux": 410 + (seq % 8) * 12,
                    "hand_scale": "Ideal",
                }
                if last_rtt_ms is not None:
                    payload["latency_ms"] = last_rtt_ms

                t0 = time.perf_counter()
                resp = client.post(f"{base_url}/predict", json=payload)
                rtt_ms = (time.perf_counter() - t0) * 1000.0

                if resp.status_code != 200:
                    rows.append({
                        "jalur": path_name,
                        "ulangan": rep,
                        "huruf_uji": letter,
                        "huruf_prediksi": "",
                        "confidence": "",
                        "status_code": resp.status_code,
                        "api_rtt_ms": round(rtt_ms, 4),
                        "inference_ms": "",
                        "e2e_ms": "",
                        "server_memory_mb": "",
                    })
                    continue

                data = resp.json()
                last_rtt_ms = int(round(rtt_ms))
                inf_ms = data.get("inference_ms")
                rows.append({
                    "jalur": path_name,
                    "ulangan": rep,
                    "huruf_uji": letter,
                    "huruf_prediksi": data.get("predicted_class", ""),
                    "confidence": round(float(data.get("confidence", 0.0)), 6),
                    "status_code": resp.status_code,
                    "api_rtt_ms": round(rtt_ms, 4),
                    "inference_ms": round(float(inf_ms), 4) if inf_ms is not None else "",
                    "e2e_ms": "",  # Untuk cloud/lokal butuh ESP32 WiFi + aktivasi output
                    "server_memory_mb": data.get("server_memory_mb", ""),
                })
            print(f"  Ulangan {rep}/{REPS} selesai ({seq}/{REPS * len(letters)} request)", flush=True)

    return rows


def benchmark_laptop_inprocess(
    letters: list[str],
    samples: dict[str, list[dict]],
) -> list[dict]:
    print("\n=== Menjalankan benchmark In-Process: laptop_saja ===", flush=True)
    from app.core.inference_service import predict
    from app.core.model_loader import ModelBundle

    model_path = BACKEND_DIR / "app" / "models" / "artifacts" / "sibi_gcn_model_standalone.pt"
    t_load0 = time.perf_counter()
    bundle = ModelBundle(str(model_path), device="cpu")
    load_ms = (time.perf_counter() - t_load0) * 1000.0
    print(f"  Model dimuat dari {model_path.name} dalam {load_ms:.2f} ms (device=cpu)", flush=True)

    # Warm-up (dibuang)
    for w in range(WARMUP_COUNT):
        letter = letters[w % len(letters)]
        lms = [(lm["x"], lm["y"], lm["z"]) for lm in samples[letter]]
        predict(bundle, lms)

    rows: list[dict] = []
    for rep in range(1, REPS + 1):
        for letter in letters:
            raw_lms = samples[letter]

            # End-to-end in-process: dari 21 landmark siap (list dict) -> konversi tuple ->
            # normalisasi + konstruksi graf -> forward pass S-GCN -> softmax -> label & confidence siap.
            # (Catatan: aplikasi memakai Web Speech API di browser untuk TTS, bukan Python TTS)
            t_e2e0 = time.perf_counter()
            lms = [(lm["x"], lm["y"], lm["z"]) for lm in raw_lms]

            t_inf0 = time.perf_counter()
            pred_letter, confidence, _top_k = predict(bundle, lms)
            inf_ms = (time.perf_counter() - t_inf0) * 1000.0

            e2e_ms = (time.perf_counter() - t_e2e0) * 1000.0

            rows.append({
                "jalur": "laptop_saja",
                "ulangan": rep,
                "huruf_uji": letter,
                "huruf_prediksi": pred_letter,
                "confidence": round(float(confidence), 6),
                "status_code": 200,
                "api_rtt_ms": "",
                "inference_ms": round(inf_ms, 4),
                "e2e_ms": round(e2e_ms, 4),
                "server_memory_mb": "",
            })
        print(f"  Ulangan {rep}/{REPS} selesai", flush=True)

    return rows


def summarize(values: list[float]) -> dict:
    arr = np.array(values, dtype=np.float64)
    return {
        "n": int(len(arr)),
        "mean": round(float(np.mean(arr)), 4),
        "std": round(float(np.std(arr, ddof=1)), 4) if len(arr) > 1 else 0.0,
        "min": round(float(np.min(arr)), 4),
        "p5": round(float(np.percentile(arr, 5)), 4),
        "p50": round(float(np.percentile(arr, 50)), 4),
        "p95": round(float(np.percentile(arr, 95)), 4),
        "max": round(float(np.max(arr)), 4),
    }


def main():
    letters, samples = load_samples()
    all_rows: list[dict] = []

    # Jalankan Cloud dan Lokal berurutan, lalu Laptop saja
    cloud_rows = benchmark_http_path("cloud_railway", CLOUD_URL, letters, samples)
    local_rows = benchmark_http_path("lokal_fastapi", LOCAL_URL, letters, samples)
    laptop_rows = benchmark_laptop_inprocess(letters, samples)

    all_rows.extend(cloud_rows)
    all_rows.extend(local_rows)
    all_rows.extend(laptop_rows)

    csv_path = RESULTS_DIR / "benchmark_jalur_raw.csv"
    fieldnames = [
        "jalur", "ulangan", "huruf_uji", "huruf_prediksi", "confidence",
        "status_code", "api_rtt_ms", "inference_ms", "e2e_ms", "server_memory_mb",
    ]
    with open(csv_path, "w", newline="", encoding="utf-8") as f:
        writer = csv.DictWriter(f, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(all_rows)

    summary = {
        "timestamp": datetime.now().isoformat(),
        "protocol": {
            "letters": letters,
            "num_letters": len(letters),
            "reps": REPS,
            "warmup_discarded": WARMUP_COUNT,
            "total_per_path": len(letters) * REPS,
            "cloud_url": CLOUD_URL,
            "local_url": LOCAL_URL,
            "esp32_connected": False,
        },
        "cloud_railway": {
            "api_rtt_ms": summarize([r["api_rtt_ms"] for r in cloud_rows if r["status_code"] == 200]),
            "inference_ms": summarize([r["inference_ms"] for r in cloud_rows if r["status_code"] == 200 and r["inference_ms"] != ""]),
            "errors": sum(1 for r in cloud_rows if r["status_code"] != 200),
        },
        "lokal_fastapi": {
            "api_rtt_ms": summarize([r["api_rtt_ms"] for r in local_rows if r["status_code"] == 200]),
            "inference_ms": summarize([r["inference_ms"] for r in local_rows if r["status_code"] == 200 and r["inference_ms"] != ""]),
            "errors": sum(1 for r in local_rows if r["status_code"] != 200),
            "note": "ESP32 tidak terhubung; latensi WiFi ESP32 & aktivasi output belum diukur, sehingga total end-to-end jalur lokal belum lengkap.",
        },
        "laptop_saja": {
            "e2e_ms": summarize([r["e2e_ms"] for r in laptop_rows]),
            "inference_ms": summarize([r["inference_ms"] for r in laptop_rows]),
            "note": "In-process Python (CPU): konversi 21 landmark dict -> tuple -> build_batch (normalisasi + graf) -> forward pass S-GCN -> softmax -> label & confidence. Tanpa jaringan, tanpa ESP32, tanpa browser TTS.",
        },
    }

    json_path = RESULTS_DIR / "benchmark_jalur_summary.json"
    with open(json_path, "w", encoding="utf-8") as f:
        json.dump(summary, f, indent=2, ensure_ascii=False)

    print("\n=== RINGKASAN BENCHMARK ===")
    print(json.dumps(summary, indent=2, ensure_ascii=False))
    print(f"\nSaved raw CSV: {csv_path}")
    print(f"Saved summary JSON: {json_path}")

    # Kirim ringkasan ke POST /experiments/benchmark-runs bila LAB_TOKEN tersedia
    lab_token = os.environ.get("LAB_TOKEN", "").strip()
    api_target = os.environ.get("API_BASE_URL", CLOUD_URL).rstrip("/")
    if lab_token:
        def _p5_p95(vals: list[float]) -> tuple[float | None, float | None]:
            if not vals:
                return None, None
            arr = np.asarray(vals, dtype=float)
            return round(float(np.percentile(arr, 5)), 2), round(float(np.percentile(arr, 95)), 2)

        def _post_bm(route: str, e2e_vals: list[float] | None, infer_vals: list[float]):
            p5_i, p95_i = _p5_p95(infer_vals)
            body = {
                "route": route,
                "n": len(infer_vals) or len(e2e_vals or []),
                "mean_e2e_ms": round(float(np.mean(e2e_vals)), 2) if e2e_vals else None,
                "p50_ms": round(float(np.percentile(e2e_vals, 50)), 2) if e2e_vals else None,
                "p95_ms": round(float(np.percentile(e2e_vals, 95)), 2) if e2e_vals else None,
                "mean_infer_ms": round(float(np.mean(infer_vals)), 2) if infer_vals else None,
                "p5_infer_ms": p5_i,
                "p95_infer_ms": p95_i,
                "source": "script",
                "raw_csv_path": str(csv_path),
            }
            r = httpx.post(
                f"{api_target}/experiments/benchmark-runs",
                json=body,
                headers={"X-Lab-Token": lab_token},
                timeout=15.0,
            )
            print(f"  POST /experiments/benchmark-runs ({route}) -> HTTP {r.status_code}")

        cloud_inf = [r["inference_ms"] for r in cloud_rows if r["status_code"] == 200 and r["inference_ms"] != ""]
        cloud_e2e = [r["api_rtt_ms"] for r in cloud_rows if r["status_code"] == 200]
        lokal_inf = [r["inference_ms"] for r in local_rows if r["status_code"] == 200 and r["inference_ms"] != ""]
        laptop_inf = [r["inference_ms"] for r in laptop_rows]
        laptop_e2e = [r["e2e_ms"] for r in laptop_rows]

        _post_bm("cloud", cloud_e2e, cloud_inf)
        # ATURAN KERAS: E2E jalur lokal HANYA dari telemetri ESP32, jadi e2e_vals=None di sini
        _post_bm("lokal", None, lokal_inf)
        _post_bm("laptop", laptop_e2e, laptop_inf)
    else:
        print("  [Info] Set env LAB_TOKEN untuk mengirim ringkasan ke POST /experiments/benchmark-runs.")


if __name__ == "__main__":
    main()
