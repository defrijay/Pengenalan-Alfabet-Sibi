"""Logika statistik & evaluasi FASE 2 (RM3 — Tabel 4.11 sampai 4.16)."""

from __future__ import annotations

import math
import numpy as np


def wilson_ci(successes: int, n: int, z: float = 1.96) -> tuple[float, float]:
    """Interval kepercayaan Wilson 95% dalam persen (0-100), 2 desimal."""
    if n <= 0:
        return (0.0, 0.0)
    p = successes / n
    denom = 1.0 + (z * z) / n
    center = (p + (z * z) / (2.0 * n)) / denom
    margin = (z / denom) * math.sqrt((p * (1.0 - p)) / n + (z * z) / (4.0 * n * n))
    low = max(0.0, (center - margin) * 100.0)
    high = min(100.0, (center + margin) * 100.0)
    return (round(low, 2), round(high, 2))


def summarize_series(values: list[float]) -> dict:
    if not values:
        return {"n": 0, "mean": None, "p50": None, "p95": None}
    arr = np.asarray(values, dtype=float)
    return {
        "n": int(arr.size),
        "mean": round(float(np.mean(arr)), 2),
        "p50": round(float(np.percentile(arr, 50)), 2),
        "p95": round(float(np.percentile(arr, 95)), 2),
    }


def summarize_latency_decomposition(rows: list[dict], drop_first: int = 5) -> dict:
    """
    Tabel 4.12: Dekomposisi latensi t0..t3 dari ESP32 + inference_ms server.
    T_koneksi = t1 - t0
    T_infer   = inference_ms
    T_jaringan = (t2 - t1) - T_infer
    T_aktuasi = t3 - t2
    T_total   = t3 - t0
    Menolak baris tidak lengkap atau T_jaringan < 0 / komponen negatif.
    """
    valid: list[dict] = []
    rejected = 0

    for r in rows:
        t0, t1, t2, t3 = r.get("t0_ms"), r.get("t1_ms"), r.get("t2_ms"), r.get("t3_ms")
        t_infer = r.get("inference_ms")
        if any(v is None for v in (t0, t1, t2, t3, t_infer)):
            rejected += 1
            continue
        t_conn = float(t1) - float(t0)
        t_inf = float(t_infer)
        t_net = (float(t2) - float(t1)) - t_inf
        t_act = float(t3) - float(t2)
        t_tot = float(t3) - float(t0)
        if t_conn < 0 or t_net < 0 or t_inf < 0 or t_act < 0 or t_tot <= 0:
            rejected += 1
            continue
        valid.append(
            {
                "t_koneksi": t_conn,
                "t_jaringan": t_net,
                "t_infer": t_inf,
                "t_aktuasi": t_act,
                "t_total": t_tot,
            }
        )

    dropped_warmup = min(max(0, drop_first), len(valid))
    kept = valid[dropped_warmup:]

    keys = ("t_koneksi", "t_jaringan", "t_infer", "t_aktuasi", "t_total")
    stats = {k: summarize_series([x[k] for x in kept]) for k in keys}

    mean_total = stats["t_total"]["mean"]
    sub_keys = ("t_koneksi", "t_jaringan", "t_infer", "t_aktuasi")
    if mean_total and mean_total > 0:
        raw_pcts = [
            round((stats[k]["mean"] / mean_total) * 100.0, 2) if stats[k]["mean"] is not None else 0.0
            for k in sub_keys
        ]
        # Pastikan jumlah kontribusi 4 subkomponen tepat 100,00%
        diff = round(100.0 - sum(raw_pcts), 2)
        if raw_pcts:
            max_idx = max(range(len(raw_pcts)), key=lambda i: raw_pcts[i])
            raw_pcts[max_idx] = round(raw_pcts[max_idx] + diff, 2)
        for k, pct in zip(sub_keys, raw_pcts):
            stats[k]["contribution_pct"] = pct
        stats["t_total"]["contribution_pct"] = 100.0
    else:
        for k in keys:
            stats[k]["contribution_pct"] = None

    return {
        "n_valid": len(kept),
        "dropped_warmup": dropped_warmup,
        "rejected_count": rejected,
        "components": stats,
    }


def compute_throughput_and_error_rate(
    total_requests: int, failures: int, duration_s: float
) -> tuple[float, float]:
    throughput = round(total_requests / duration_s, 2) if duration_s > 0 else 0.0
    err_rate = round((failures / total_requests) * 100.0, 2) if total_requests > 0 else 0.0
    return throughput, err_rate


def compute_payload_metrics(
    req_bytes: list[int],
    resp_bytes: list[int],
    jpeg_bytes: list[int],
    throughput_mbps: float,
) -> list[dict]:
    """Tabel 4.15: ukuran payload & estimasi waktu kirim (ms) = byte * 8 / (Mbps * 1000)."""
    mean_req = float(np.mean(req_bytes)) if req_bytes else None

    def _row(label: str, vals: list[int]) -> dict:
        if not vals:
            return {
                "data": label,
                "n": 0,
                "mean_bytes": None,
                "min_bytes": None,
                "max_bytes": None,
                "ratio_to_json": None,
                "est_tx_ms": None,
            }
        m = float(np.mean(vals))
        ratio = round(m / mean_req, 2) if mean_req and mean_req > 0 else None
        est_ms = round((m * 8.0) / (throughput_mbps * 1000.0), 2) if throughput_mbps > 0 else None
        return {
            "data": label,
            "n": len(vals),
            "mean_bytes": round(m, 2),
            "min_bytes": int(min(vals)),
            "max_bytes": int(max(vals)),
            "ratio_to_json": ratio,
            "est_tx_ms": est_ms,
        }

    return [
        _row("Body request JSON", req_bytes),
        _row("Respons JSON", resp_bytes),
        _row("Foto JPEG (720p, Q=0,80)", jpeg_bytes),
    ]


def format_infer_range(p5: float | None, p95: float | None) -> str:
    if p5 is None or p95 is None:
        return "belum ada data"
    return f"{int(round(p5))} hingga {int(round(p95))} ms"


def classify_vs_cloud(value_ms: float | None, cloud_ms: float | None) -> tuple[float | None, str]:
    if value_ms is None or cloud_ms is None:
        return None, "belum ada data"
    diff = round(value_ms - cloud_ms, 2)
    if abs(diff) <= max(5.0, cloud_ms * 0.02):
        return diff, "setara"
    return diff, ("lebih rendah" if diff < 0 else "lebih tinggi")
