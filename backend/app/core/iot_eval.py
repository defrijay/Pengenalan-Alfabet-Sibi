"""Logika evaluasi FASE 1 (RM2 — Tabel 4.8, 4.9, 4.10, Kalibrasi LDR 5 titik)."""

from __future__ import annotations

LETTERS_24: list[str] = [c for c in "ABCDEFGHIKLMNOPQRSTUVWXY"]
CONFIDENCE_THRESHOLD: float = 0.70
DISTANCE_MIN_CM: float = 20.0
DISTANCE_MAX_CM: float = 60.0
LUX_THRESHOLD: float = 150.0


def expected_vibration_pattern(confidence: float) -> str:
    """Pendek bila confidence >= 0,70; Panjang bila < 0,70."""
    return "Pendek" if confidence >= CONFIDENCE_THRESHOLD else "Panjang"


def evaluate_output_match(
    confidence: float, reported_pattern: str | None
) -> tuple[str, bool | None]:
    """Bandingkan pola getar yang DILAPORKAN ESP32 dengan pola harapan."""
    expected = expected_vibration_pattern(confidence)
    if not reported_pattern or not reported_pattern.strip():
        return expected, None
    return expected, reported_pattern.strip().lower() == expected.lower()


def evaluate_distance_group(
    actual_cm: float,
    readings: list[float | None],
    led_reports: list[str | None],
) -> dict:
    """Hitung rerata, galat mutlak & %, rentang 20-60 cm; nilai -1 berarti tidak ada gema."""
    valid = [float(v) for v in readings if v is not None and float(v) >= 0.0]
    no_echo_count = sum(1 for v in readings if v is None or float(v) < 0.0)
    reported_led = next((s for s in reversed(led_reports) if s and s.strip()), None)

    if not valid:
        return {
            "actual_cm": actual_cm,
            "n_readings": len(readings),
            "n_valid": 0,
            "no_echo_count": no_echo_count,
            "mean_cm": None,
            "abs_error_cm": None,
            "error_pct": None,
            "in_range": False,
            "status_text": "tidak ada gema",
            "led_indicator_status": reported_led or "belum ada data",
        }

    mean_cm = round(sum(valid) / len(valid), 2)
    abs_err = round(abs(mean_cm - actual_cm), 2)
    err_pct = round((abs_err / actual_cm) * 100.0, 2) if actual_cm > 0 else None
    in_range = DISTANCE_MIN_CM <= mean_cm <= DISTANCE_MAX_CM
    return {
        "actual_cm": actual_cm,
        "n_readings": len(readings),
        "n_valid": len(valid),
        "no_echo_count": no_echo_count,
        "mean_cm": mean_cm,
        "abs_error_cm": abs_err,
        "error_pct": err_pct,
        "in_range": in_range,
        "status_text": "Ideal (20-60 cm)" if in_range else "Di luar rentang",
        "led_indicator_status": reported_led or "belum ada data",
    }


def build_ldr_calibration(points: list[tuple[float, float]]) -> dict:
    """Susun tabel kalibrasi 5 titik (lux_phone, adc_raw) urut ADC naik; tolak bila tidak monoton."""
    if len(points) != 5:
        raise ValueError("Kalibrasi LDR membutuhkan tepat 5 titik pengukuran")

    ordered = sorted(points, key=lambda p: p[0])
    cal_lux = [round(float(p[0]), 2) for p in ordered]
    cal_adc = [round(float(p[1]), 2) for p in ordered]

    for i in range(len(ordered) - 1):
        if cal_lux[i] >= cal_lux[i + 1]:
            raise ValueError("Nilai lux ponsel harus berbeda dan naik ketat pada 5 kondisi")
        if cal_adc[i] >= cal_adc[i + 1]:
            raise ValueError(
                f"ADC tidak naik monoton (lux {cal_lux[i]}->{cal_lux[i+1]}, "
                f"ADC {cal_adc[i]}->{cal_adc[i+1]})"
            )

    adc_str = ", ".join(f"{v:.1f}f" for v in cal_adc)
    lux_str = ", ".join(f"{v:.1f}f" for v in cal_lux)
    define_block = (
        f"#define LUX_CAL_N              {len(cal_adc)}\n"
        f"#define LUX_CAL_ADC_LIST       {{ {adc_str} }}\n"
        f"#define LUX_CAL_LUX_LIST       {{ {lux_str} }}"
    )
    return {
        "cal_adc": cal_adc,
        "cal_lux": cal_lux,
        "define_block": define_block,
    }


def interpolate_lux(adc: float, cal_adc: list[float], cal_lux: list[float]) -> float:
    """Interpolasi linear ADC -> lux (sama dengan light_sensor.cpp di firmware ESP32)."""
    if not cal_adc or len(cal_adc) != len(cal_lux):
        raise ValueError("Tabel kalibrasi tidak valid")
    if adc <= cal_adc[0]:
        return float(cal_lux[0])
    for i in range(1, len(cal_adc)):
        if adc <= cal_adc[i]:
            span = cal_adc[i] - cal_adc[i - 1]
            if span <= 0:
                raise ValueError("Tabel kalibrasi ADC tidak monoton")
            ratio = (adc - cal_adc[i - 1]) / span
            return round(cal_lux[i - 1] + ratio * (cal_lux[i] - cal_lux[i - 1]), 2)
    return float(cal_lux[-1])


def evaluate_light_sample(
    condition: str,
    lux_phone: float,
    lux_esp32: float | None,
    helper_led_status: str | None,
    threshold: float = LUX_THRESHOLD,
) -> dict:
    """Evaluasi Tabel 4.10: kesesuaian LED bantu dibandingkan terhadap lux PONSEL."""
    expected_on = lux_phone < threshold
    led_text = (helper_led_status or "").strip()
    if not led_text:
        matched = None
    else:
        actual_on = led_text.lower() in ("menyala", "on", "nyala", "true", "1")
        matched = actual_on == expected_on
    lux_diff = round(lux_esp32 - lux_phone, 2) if lux_esp32 is not None else None
    return {
        "condition": condition,
        "lux_phone": round(lux_phone, 2),
        "lux_esp32": round(lux_esp32, 2) if lux_esp32 is not None else None,
        "lux_diff": lux_diff,
        "threshold": threshold,
        "below_threshold_phone": expected_on,
        "helper_led_status": led_text or "belum ada data",
        "is_matched": matched,
    }
