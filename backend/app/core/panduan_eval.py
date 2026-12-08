"""Logika statistik & evaluasi FASE 3 (RM4 — Tabel 4.17, 4.18, 4.19)."""

from __future__ import annotations

import math

from app.core.network_eval import wilson_ci

DISTANCES_5 = [15.0, 25.0, 35.0, 50.0, 75.0]
LUX_LEVELS_4 = ["460", "250", "120", "28"]
LUX_NUMERIC = {"460": 460.0, "250": 250.0, "120": 120.0, "28": 28.0}


def exact_mcnemar_two_sided(b: int, c: int, n_pairs: int, is_vs_screen: bool = False) -> dict:
    """
    Uji McNemar eksak dua sisi memakai distribusi binomial (p = 0,5).
    b = IoT berhasil, pembanding gagal
    c = IoT gagal, pembanding berhasil
    """
    if n_pairs <= 0:
        raise ValueError("Jumlah pasangan harus > 0")

    m = b + c
    if m == 0:
        p_val = 1.0
    else:
        k = min(b, c)
        # 2 * sum_{i=0..k} C(m, i) * 0.5^m, dibatasi maks 1.0
        tail = sum(math.comb(m, i) for i in range(k + 1)) * (0.5 ** m)
        p_val = min(1.0, 2.0 * tail)

    diff_pp = round(((b - c) / n_pairs) * 100.0, 2)
    p_label = "p < 0,001" if p_val < 0.001 else f"{p_val:.4f}".replace(".", ",")
    significant = p_val < 0.05

    comparison = None
    if is_vs_screen:
        eq_band = 100.0 / n_pairs
        if abs(diff_pp) <= eq_band:
            comparison = "setara"
        elif diff_pp > 0:
            comparison = "unggul"
        else:
            comparison = "di bawah"

    return {
        "n_pairs": n_pairs,
        "b": b,
        "c": c,
        "diff_pp": diff_pp,
        "p_exact": round(p_val, 6),
        "p_label": p_label,
        "significant": significant,
        "decision": "Signifikan (p < 0,05)" if significant else "Tidak signifikan",
        "comparison": comparison,
    }


def summarize_panduan(samples: list[dict]) -> dict:
    """
    Tabel 4.17 & 4.18.
    Wajib memiliki n sama dan pasangan (letter, rep) lengkap untuk tanpa, layar, dan iot.
    """
    conds = ("tanpa", "layar", "iot")
    by_cond: dict[str, dict[tuple[str, int], dict]] = {c: {} for c in conds}
    for s in samples:
        c = s.get("condition")
        if c in by_cond:
            by_cond[c][(str(s["letter"]), int(s["rep"]))] = s

    counts = {c: len(by_cond[c]) for c in conds}
    if any(v == 0 for v in counts.values()):
        raise ValueError(
            f"Data belum lengkap untuk semua kondisi (tanpa={counts['tanpa']}, "
            f"layar={counts['layar']}, iot={counts['iot']})."
        )

    keys_tanpa = set(by_cond["tanpa"].keys())
    keys_layar = set(by_cond["layar"].keys())
    keys_iot = set(by_cond["iot"].keys())
    if not (keys_tanpa == keys_layar == keys_iot):
        raise ValueError(
            f"Pasangan (huruf, ulangan) antar kondisi tidak sama atau belum lengkap "
            f"(tanpa={counts['tanpa']}, layar={counts['layar']}, iot={counts['iot']})."
        )

    n = len(keys_iot)
    cond_rows = []
    for c, label in (
        ("tanpa", "Tanpa Panduan"),
        ("layar", "Panduan Layar"),
        ("iot", "Panduan IoT"),
    ):
        items = list(by_cond[c].values())
        det = sum(1 for x in items if x["detected"])
        e2e = sum(1 for x in items if x["detected"] and x.get("predicted") == x["letter"])
        det_lo, det_hi = wilson_ci(det, n)
        e2e_lo, e2e_hi = wilson_ci(e2e, n)
        cond_rows.append(
            {
                "condition": c,
                "label": label,
                "n": n,
                "detected": det,
                "detection_rate_pct": round((det / n) * 100.0, 2),
                "detection_ci_low": det_lo,
                "detection_ci_high": det_hi,
                "e2e_correct": e2e,
                "e2e_accuracy_pct": round((e2e / n) * 100.0, 2),
                "e2e_ci_low": e2e_lo,
                "e2e_ci_high": e2e_hi,
            }
        )

    def _mcnemar_pair(ref_cond: str, metric: str) -> dict:
        b = 0
        c_cnt = 0
        for k in keys_iot:
            s_iot = by_cond["iot"][k]
            s_ref = by_cond[ref_cond][k]
            if metric == "detection":
                ok_iot = bool(s_iot["detected"])
                ok_ref = bool(s_ref["detected"])
            else:
                ok_iot = bool(s_iot["detected"] and s_iot.get("predicted") == s_iot["letter"])
                ok_ref = bool(s_ref["detected"] and s_ref.get("predicted") == s_ref["letter"])
            if ok_iot and not ok_ref:
                b += 1
            elif not ok_iot and ok_ref:
                c_cnt += 1
        return exact_mcnemar_two_sided(b, c_cnt, n, is_vs_screen=(ref_cond == "layar"))

    mcnemar = [
        {"pair": "IoT vs Tanpa Panduan", "metric": "Detection Rate (Utama)", **_mcnemar_pair("tanpa", "detection")},
        {"pair": "IoT vs Panduan Layar", "metric": "Detection Rate (Utama)", **_mcnemar_pair("layar", "detection")},
        {"pair": "IoT vs Tanpa Panduan", "metric": "Akurasi End-to-End (Pendukung)", **_mcnemar_pair("tanpa", "e2e")},
        {"pair": "IoT vs Panduan Layar", "metric": "Akurasi End-to-End (Pendukung)", **_mcnemar_pair("layar", "e2e")},
    ]

    return {"n_per_condition": n, "conditions": cond_rows, "mcnemar": mcnemar}


def summarize_ambang_grid(samples: list[dict]) -> dict:
    """Tabel 4.19: Agregasi heatmap 5 jarak x 4 cahaya, tanpa kesimpulan teks."""
    cell_map: dict[tuple[float, str], list[dict]] = {}
    for d in DISTANCES_5:
        for lx in LUX_LEVELS_4:
            cell_map[(d, lx)] = []

    for s in samples:
        if s.get("condition") != "ambang":
            continue
        d = float(s["distance_ref_cm"])
        lx = str(s["lux_level"])
        if (d, lx) in cell_map:
            cell_map[(d, lx)].append(s)

    cells = []
    in_rates: list[float] = []
    out_rates: list[float] = []
    for d in DISTANCES_5:
        for lx in LUX_LEVELS_4:
            items = cell_map[(d, lx)]
            n = len(items)
            x = sum(1 for it in items if it["detected"])
            rate = round((x / n) * 100.0, 2) if n > 0 else None
            lo, hi = wilson_ci(x, n) if n > 0 else (None, None)
            in_range = (20.0 <= d <= 60.0) and (LUX_NUMERIC[lx] >= 150.0)
            if rate is not None:
                (in_rates if in_range else out_rates).append(rate)
            cells.append(
                {
                    "distance_ref_cm": d,
                    "lux_level": lx,
                    "detected": x,
                    "n": n,
                    "rate_pct": rate,
                    "ci_low": lo,
                    "ci_high": hi,
                    "in_ideal_range": in_range,
                }
            )

    return {
        "distances": DISTANCES_5,
        "lux_levels": LUX_LEVELS_4,
        "cells": cells,
        "mean_in_range_pct": round(sum(in_rates) / len(in_rates), 2) if in_rates else None,
        "mean_out_range_pct": round(sum(out_rates) / len(out_rates), 2) if out_rates else None,
    }
