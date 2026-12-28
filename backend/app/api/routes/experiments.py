import uuid
from datetime import datetime, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session as DBSession

from app.core.auth import require_lab_token
from app.core.iot_eval import (
    LETTERS_24,
    build_ldr_calibration,
    evaluate_distance_group,
    evaluate_light_sample,
    evaluate_output_match,
)
from app.core.network_eval import (
    classify_vs_cloud,
    compute_payload_metrics,
    format_infer_range,
    summarize_latency_decomposition,
    wilson_ci,
)
from app.core.panduan_eval import summarize_ambang_grid, summarize_panduan
from app.crud import translation as crud
from app.db import models
from app.db.database import get_db
from app.db.schemas import (
    BenchmarkRunCreate,
    ExperimentRunCreate,
    ExperimentRunResponse,
    ExperimentSampleCreate,
    LdrCalibrationRequest,
    OutputTargetPatch,
    PanduanSampleCreate,
    PayloadSampleCreate,
)

router = APIRouter(prefix="/experiments", tags=["experiments"])

TELEMETRY_FRESH_SECONDS = 3.0


def _to_naive_utc(dt: datetime) -> datetime:
    if dt.tzinfo is not None:
        return dt.astimezone(timezone.utc).replace(tzinfo=None)
    return dt


def _get_run_or_404(db: DBSession, run_id: uuid.UUID) -> models.ExperimentRun:
    run = db.query(models.ExperimentRun).filter(models.ExperimentRun.id == run_id).first()
    if not run:
        raise HTTPException(status_code=404, detail="Sesi eksperimen tidak ditemukan")
    return run


@router.post("/runs", response_model=ExperimentRunResponse)
def create_experiment_run(
    payload: ExperimentRunCreate,
    db: DBSession = Depends(get_db),
    _: str = Depends(require_lab_token),
):
    """Membuat sesi eksperimen baru (wajib X-Lab-Token)."""
    run = crud.create_experiment_run(
        db,
        kind=payload.kind,
        label=payload.label,
        subject=payload.subject,
        notes=payload.notes,
    )
    return ExperimentRunResponse(
        id=run.id,
        kind=run.kind,
        label=run.label,
        subject=run.subject,
        notes=run.notes,
        started_at=run.started_at,
        ended_at=run.ended_at,
    )


@router.get("/runs", response_model=list[ExperimentRunResponse])
def list_experiment_runs(
    kind: str | None = Query(None),
    limit: int = Query(100, ge=1, le=500),
    db: DBSession = Depends(get_db),
    _: str = Depends(require_lab_token),
):
    runs = crud.list_experiment_runs(db, kind=kind, limit=limit)
    return [
        ExperimentRunResponse(
            id=r.id,
            kind=r.kind,
            label=r.label,
            subject=r.subject,
            notes=r.notes,
            started_at=r.started_at,
            ended_at=r.ended_at,
        )
        for r in runs
    ]


@router.patch("/runs/{run_id}/end", response_model=ExperimentRunResponse)
def end_experiment_run(
    run_id: uuid.UUID,
    db: DBSession = Depends(get_db),
    _: str = Depends(require_lab_token),
):
    """Menutup sesi eksperimen aktif (data tersimpan tetap aman)."""
    run = _get_run_or_404(db, run_id)
    if run.ended_at is None:
        run.ended_at = datetime.utcnow()
        db.commit()
        db.refresh(run)
    return ExperimentRunResponse(
        id=run.id,
        kind=run.kind,
        label=run.label,
        subject=run.subject,
        notes=run.notes,
        started_at=run.started_at,
        ended_at=run.ended_at,
    )


@router.post("/runs/{run_id}/payload-sample")
def record_payload_sample(
    run_id: uuid.UUID,
    body: PayloadSampleCreate,
    db: DBSession = Depends(get_db),
    _: str = Depends(require_lab_token),
):
    """Mencatat ukuran byte JSON & JPEG Tabel 4.15 ke experiment_samples (tanpa menyimpan foto)."""
    _get_run_or_404(db, run_id)
    cnt = db.query(models.ExperimentSample).filter(models.ExperimentSample.run_id == run_id).count()
    payload = {
        "kind": "payload",
        "req_bytes": body.req_bytes,
        "resp_bytes": body.resp_bytes,
        "jpeg_bytes": body.jpeg_bytes,
        "translation_id": body.translation_id,
        "letter": body.letter,
    }
    rec = models.ExperimentSample(run_id=run_id, seq=cnt + 1, payload=payload)
    db.add(rec)
    db.commit()
    db.refresh(rec)
    return {"sample_id": rec.id, "seq": rec.seq, **payload}


@router.get("/runs/{run_id}/payload-summary")
def get_payload_summary(
    run_id: uuid.UUID,
    throughput_mbps: float = Query(0.0, ge=0.0),
    db: DBSession = Depends(get_db),
    _: str = Depends(require_lab_token),
):
    """Ringkasan Tabel 4.15 dari baris mentah experiment_samples."""
    _get_run_or_404(db, run_id)
    samples = (
        db.query(models.ExperimentSample)
        .filter(models.ExperimentSample.run_id == run_id)
        .order_by(models.ExperimentSample.seq.asc())
        .all()
    )
    reqs = [int(s.payload["req_bytes"]) for s in samples if isinstance(s.payload, dict) and s.payload.get("kind") == "payload"]
    resps = [int(s.payload["resp_bytes"]) for s in samples if isinstance(s.payload, dict) and s.payload.get("kind") == "payload"]
    jpegs = [int(s.payload["jpeg_bytes"]) for s in samples if isinstance(s.payload, dict) and s.payload.get("kind") == "payload"]
    return {
        "run_id": str(run_id),
        "n": len(reqs),
        "rows": compute_payload_metrics(reqs, resps, jpegs, throughput_mbps),
    }


# ---------- Tabel 4.8: Kesesuaian Output 24 Huruf ----------

@router.patch("/runs/{run_id}/target")
def link_output_target(
    run_id: uuid.UUID,
    body: OutputTargetPatch,
    db: DBSession = Depends(get_db),
    _: str = Depends(require_lab_token),
):
    """Menghubungkan huruf target (24 huruf) dengan translation_id & mengecek laporan ESP32."""
    _get_run_or_404(db, run_id)
    letter = body.letter.upper()
    if letter not in LETTERS_24:
        raise HTTPException(status_code=422, detail="Huruf harus salah satu dari 24 huruf SIBI (A-Y tanpa J)")

    tr = db.query(models.Translation).filter(models.Translation.id == body.translation_id).first()
    if not tr:
        raise HTTPException(status_code=404, detail="translation_id tidak ditemukan")

    telem = (
        db.query(models.IoTTelemetry)
        .filter(
            models.IoTTelemetry.translation_id == tr.id,
            models.IoTTelemetry.is_simulated.is_(False),
        )
        .order_by(models.IoTTelemetry.created_at.desc())
        .first()
    )

    reported_pattern = telem.vibration_pattern if telem else None
    expected_pattern, is_matched = evaluate_output_match(tr.confidence, reported_pattern)

    # Tandai percobaan sebelumnya untuk huruf ini sebagai tidak aktif (jangan dihapus)
    existing = (
        db.query(models.ExperimentSample)
        .filter(models.ExperimentSample.run_id == run_id)
        .all()
    )
    next_seq = len(existing) + 1
    for s in existing:
        if isinstance(s.payload, dict) and s.payload.get("letter") == letter and s.payload.get("is_active"):
            updated = dict(s.payload)
            updated["is_active"] = False
            s.payload = updated

    sample_payload = {
        "letter": letter,
        "translation_id": tr.id,
        "predicted_letter": tr.predicted_class,
        "confidence": round(float(tr.confidence), 4),
        "expected_pattern": expected_pattern,
        "reported_pattern": reported_pattern,
        "is_matched": is_matched,
        "status": "Dilaporkan" if reported_pattern else "Tidak ada laporan perangkat",
        "telemetry_id": telem.id if telem else None,
        "is_active": True,
    }
    rec = models.ExperimentSample(run_id=run_id, seq=next_seq, payload=sample_payload)
    db.add(rec)
    db.commit()
    db.refresh(rec)
    return {"sample_id": rec.id, "seq": rec.seq, **sample_payload}


@router.get("/runs/{run_id}/output-summary")
def get_output_summary(
    run_id: uuid.UUID,
    db: DBSession = Depends(get_db),
    _: str = Depends(require_lab_token),
):
    """Ringkasan Tabel 4.8 (24 huruf) sekaligus menyegarkan status laporan ESP32 bila baru masuk."""
    _get_run_or_404(db, run_id)
    samples = (
        db.query(models.ExperimentSample)
        .filter(models.ExperimentSample.run_id == run_id)
        .order_by(models.ExperimentSample.seq.asc())
        .all()
    )

    active_by_letter: dict[str, dict] = {}
    dirty = False
    for s in samples:
        p = dict(s.payload or {})
        if not p.get("reported_pattern") and p.get("translation_id"):
            telem = (
                db.query(models.IoTTelemetry)
                .filter(
                    models.IoTTelemetry.translation_id == p["translation_id"],
                    models.IoTTelemetry.is_simulated.is_(False),
                )
                .order_by(models.IoTTelemetry.created_at.desc())
                .first()
            )
            if telem and telem.vibration_pattern:
                exp, matched = evaluate_output_match(float(p["confidence"]), telem.vibration_pattern)
                p["expected_pattern"] = exp
                p["reported_pattern"] = telem.vibration_pattern
                p["is_matched"] = matched
                p["status"] = "Dilaporkan"
                p["telemetry_id"] = telem.id
                s.payload = p
                dirty = True
        if p.get("is_active") and p.get("letter"):
            active_by_letter[p["letter"]] = {"sample_id": s.id, "seq": s.seq, **p}

    if dirty:
        db.commit()

    rows = []
    matched_count = 0
    completed_count = 0
    for idx, letter in enumerate(LETTERS_24, start=1):
        entry = active_by_letter.get(letter)
        if entry:
            completed_count += 1
            if entry.get("is_matched") is True:
                matched_count += 1
            rows.append({"no": idx, "letter": letter, **entry})
        else:
            rows.append(
                {
                    "no": idx,
                    "letter": letter,
                    "predicted_letter": None,
                    "confidence": None,
                    "expected_pattern": None,
                    "reported_pattern": None,
                    "is_matched": None,
                    "status": "belum ada data",
                }
            )

    return {
        "run_id": str(run_id),
        "target_total": len(LETTERS_24),
        "completed_count": completed_count,
        "matched_count": matched_count,
        "rows": rows,
        "total_attempts": len(samples),
    }


# ---------- Tabel 4.9 (Jarak) & 4.10 (Cahaya) & Kalibrasi LDR ----------

@router.post("/runs/{run_id}/sample")
def record_sensor_sample(
    run_id: uuid.UUID,
    body: ExperimentSampleCreate,
    db: DBSession = Depends(get_db),
    _: str = Depends(require_lab_token),
):
    """Mencatat satu sampel sensor nyata dari heartbeat ESP32 segar (<= 3 dtk, setelah klik)."""
    _get_run_or_404(db, run_id)
    clicked_utc = _to_naive_utc(body.clicked_at)
    now_utc = datetime.utcnow()

    latest = (
        db.query(models.IoTTelemetry)
        .filter(models.IoTTelemetry.is_simulated.is_(False))
        .order_by(models.IoTTelemetry.created_at.desc())
        .first()
    )
    if not latest or latest.created_at is None:
        raise HTTPException(
            status_code=409,
            detail="Belum ada data telemetri ESP32. Pastikan modul ESP32 online.",
        )

    age_s = (now_utc - latest.created_at).total_seconds()
    if age_s > TELEMETRY_FRESH_SECONDS:
        raise HTTPException(
            status_code=409,
            detail=f"Data telemetri basi ({age_s:.1f} detik > {TELEMETRY_FRESH_SECONDS:.0f} detik).",
        )
    if latest.created_at < clicked_utc:
        raise HTTPException(
            status_code=409,
            detail="Belum ada heartbeat ESP32 baru setelah tombol ditekan.",
        )

    existing_count = (
        db.query(models.ExperimentSample)
        .filter(models.ExperimentSample.run_id == run_id)
        .count()
    )

    if body.kind == "jarak":
        if body.actual_distance_cm is None or body.actual_distance_cm <= 0:
            raise HTTPException(status_code=422, detail="actual_distance_cm wajib > 0")
        sample_payload = {
            "kind": "jarak",
            "actual_distance_cm": body.actual_distance_cm,
            "measured_distance_cm": latest.measured_distance_cm,
            "led_indicator_status": latest.led_indicator_status,
            "telemetry_id": latest.id,
            "telemetry_created_at": latest.created_at.isoformat(),
        }
    elif body.kind == "cahaya":
        if not body.condition or body.lux_phone is None:
            raise HTTPException(status_code=422, detail="condition dan lux_phone wajib diisi")
        sample_payload = {
            "kind": "cahaya",
            "condition": body.condition,
            "lux_phone": body.lux_phone,
            "measured_lux": latest.measured_lux,
            "adc_raw": latest.adc_raw,
            "helper_led_status": latest.helper_led_status,
            "telemetry_id": latest.id,
            "telemetry_created_at": latest.created_at.isoformat(),
        }
    else:  # kalibrasi
        if body.lux_phone is None:
            raise HTTPException(status_code=422, detail="lux_phone wajib diisi")
        if latest.adc_raw is None:
            raise HTTPException(
                status_code=409,
                detail="Heartbeat ESP32 tidak menyertakan adc_raw (flash firmware terbaru).",
            )
        sample_payload = {
            "kind": "kalibrasi",
            "lux_phone": body.lux_phone,
            "adc_raw": latest.adc_raw,
            "measured_lux": latest.measured_lux,
            "telemetry_id": latest.id,
            "telemetry_created_at": latest.created_at.isoformat(),
        }

    rec = models.ExperimentSample(run_id=run_id, seq=existing_count + 1, payload=sample_payload)
    db.add(rec)
    db.commit()
    db.refresh(rec)
    return {"sample_id": rec.id, "seq": rec.seq, **sample_payload}


@router.get("/runs/{run_id}/distance-summary")
def get_distance_summary(
    run_id: uuid.UUID,
    db: DBSession = Depends(get_db),
    _: str = Depends(require_lab_token),
):
    """Ringkasan Tabel 4.9 (Sensor Jarak HC-SR04)."""
    _get_run_or_404(db, run_id)
    samples = (
        db.query(models.ExperimentSample)
        .filter(models.ExperimentSample.run_id == run_id)
        .order_by(models.ExperimentSample.seq.asc())
        .all()
    )
    grouped: dict[float, list[dict]] = {}
    for s in samples:
        p = s.payload or {}
        if p.get("kind") != "jarak":
            continue
        actual = float(p["actual_distance_cm"])
        grouped.setdefault(actual, []).append(p)

    rows = []
    errors_cm: list[float] = []
    for actual in sorted(grouped.keys()):
        items = grouped[actual]
        row = evaluate_distance_group(
            actual_cm=actual,
            readings=[it.get("measured_distance_cm") for it in items],
            led_reports=[it.get("led_indicator_status") for it in items],
        )
        rows.append(row)
        if row["abs_error_cm"] is not None:
            errors_cm.append(row["abs_error_cm"])

    return {
        "run_id": str(run_id),
        "rows": rows,
        "mean_abs_error_cm": round(sum(errors_cm) / len(errors_cm), 2) if errors_cm else None,
        "min_abs_error_cm": min(errors_cm) if errors_cm else None,
        "max_abs_error_cm": max(errors_cm) if errors_cm else None,
    }


@router.get("/runs/{run_id}/light-summary")
def get_light_summary(
    run_id: uuid.UUID,
    db: DBSession = Depends(get_db),
    _: str = Depends(require_lab_token),
):
    """Ringkasan Tabel 4.10 (Sensor Cahaya LDR & LED Bantu)."""
    _get_run_or_404(db, run_id)
    samples = (
        db.query(models.ExperimentSample)
        .filter(models.ExperimentSample.run_id == run_id)
        .order_by(models.ExperimentSample.seq.asc())
        .all()
    )
    rows = []
    for s in samples:
        p = s.payload or {}
        if p.get("kind") != "cahaya":
            continue
        evaluated = evaluate_light_sample(
            condition=str(p["condition"]),
            lux_phone=float(p["lux_phone"]),
            lux_esp32=float(p["measured_lux"]) if p.get("measured_lux") is not None else None,
            helper_led_status=p.get("helper_led_status"),
        )
        rows.append({"sample_id": s.id, "seq": s.seq, **evaluated})

    return {
        "run_id": str(run_id),
        "note": "lux dari LDR hanya perkiraan",
        "rows": rows,
    }


@router.post("/ldr-calibration")
def compute_ldr_calibration(
    body: LdrCalibrationRequest,
    _: str = Depends(require_lab_token),
):
    """Hitung tabel kalibrasi 5 titik LDR & hasilkan blok #define untuk config.h."""
    try:
        return build_ldr_calibration([(p.lux_phone, p.adc_raw) for p in body.points])
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))


# ---------- FASE 2: RM3 Jaringan & Cloud (Tabel 4.11, 4.12, 4.16) ----------

@router.get("/latency-summary")
def get_latency_summary(
    route: str | None = Query(None, pattern="^(cloud|lokal)$"),
    run_id: uuid.UUID | None = Query(None),
    drop_first: int = Query(5, ge=0, le=50),
    db: DBSession = Depends(get_db),
    _: str = Depends(require_lab_token),
):
    """Tabel 4.12: Dekomposisi latensi t0..t3 ESP32 digabung dengan translations.inference_ms."""
    q = db.query(models.IoTTelemetry).filter(models.IoTTelemetry.is_simulated.is_(False))
    if route:
        q = q.filter(models.IoTTelemetry.route == route)
    if run_id:
        q = q.filter(models.IoTTelemetry.run_id == run_id)
    telem_rows = q.order_by(models.IoTTelemetry.created_at.asc()).all()

    tids = [r.translation_id for r in telem_rows if r.translation_id is not None]
    infer_map: dict[int, float | None] = {}
    if tids:
        trs = db.query(models.Translation).filter(models.Translation.id.in_(tids)).all()
        infer_map = {t.id: t.inference_ms for t in trs}

    joined = [
        {
            "t0_ms": r.t0_ms,
            "t1_ms": r.t1_ms,
            "t2_ms": r.t2_ms,
            "t3_ms": r.t3_ms,
            "inference_ms": infer_map.get(r.translation_id) if r.translation_id else None,
        }
        for r in telem_rows
        if r.translation_id is not None or r.t0_ms is not None
    ]
    summary = summarize_latency_decomposition(joined, drop_first=drop_first)
    return {"route": route or "semua", "run_id": str(run_id) if run_id else None, **summary}


@router.get("/benchmark-runs")
def list_benchmark_runs(
    limit: int = Query(100, ge=1, le=500),
    db: DBSession = Depends(get_db),
    _: str = Depends(require_lab_token),
):
    """Daftar ringkasan hasil uji jaringan & cloud (Tabel 4.13 & 4.13b)."""
    rows = (
        db.query(models.BenchmarkRun)
        .order_by(models.BenchmarkRun.id.asc())
        .limit(limit)
        .all()
    )
    return [
        {
            "id": r.id,
            "route": r.route,
            "n": r.n,
            "mean_e2e_ms": r.mean_e2e_ms,
            "p50_ms": r.p50_ms,
            "p95_ms": r.p95_ms,
            "mean_infer_ms": r.mean_infer_ms,
            "source": r.source,
            "raw_csv_path": r.raw_csv_path,
            "created_at": r.created_at,
        }
        for r in rows
    ]


@router.post("/benchmark-runs")
def create_benchmark_run(
    body: BenchmarkRunCreate,
    db: DBSession = Depends(get_db),
    _: str = Depends(require_lab_token),
):
    """Simpan ringkasan benchmark dari script, ESP32, atau browser."""
    rec = models.BenchmarkRun(
        route=body.route,
        n=body.n,
        mean_e2e_ms=body.mean_e2e_ms,
        p50_ms=body.p50_ms,
        p95_ms=body.p95_ms,
        mean_infer_ms=body.mean_infer_ms,
        p5_infer_ms=body.p5_infer_ms,
        p95_infer_ms=body.p95_infer_ms,
        source=body.source,
        raw_csv_path=body.raw_csv_path,
    )
    db.add(rec)
    db.commit()
    db.refresh(rec)
    return {"id": rec.id, "route": rec.route, "source": rec.source, "created_at": rec.created_at}


@router.get("/path-comparison")
def get_path_comparison(
    db: DBSession = Depends(get_db),
    _: str = Depends(require_lab_token),
):
    """Tabel 4.11: Perbandingan 3 jalur (Cloud, Lokal ESP32, Laptop Saja)."""
    def _latest_bm(route_name: str, source_filter: str | None = None):
        q = db.query(models.BenchmarkRun).filter(models.BenchmarkRun.route == route_name)
        if source_filter:
            q = q.filter(models.BenchmarkRun.source == source_filter)
        return q.order_by(models.BenchmarkRun.created_at.desc()).first()

    # E2E cloud & lokal dari telemetri ESP32 nyata bila ada
    def _esp32_e2e(route_name: str) -> float | None:
        telem = (
            db.query(models.IoTTelemetry)
            .filter(
                models.IoTTelemetry.is_simulated.is_(False),
                models.IoTTelemetry.route == route_name,
            )
            .order_by(models.IoTTelemetry.created_at.asc())
            .all()
        )
        tids = [r.translation_id for r in telem if r.translation_id is not None]
        infer_map = {}
        if tids:
            trs = db.query(models.Translation).filter(models.Translation.id.in_(tids)).all()
            infer_map = {t.id: t.inference_ms for t in trs}
        joined = [
            {
                "t0_ms": r.t0_ms,
                "t1_ms": r.t1_ms,
                "t2_ms": r.t2_ms,
                "t3_ms": r.t3_ms,
                "inference_ms": infer_map.get(r.translation_id) if r.translation_id else None,
            }
            for r in telem
        ]
        s = summarize_latency_decomposition(joined, drop_first=5)
        return s["components"]["t_total"]["mean"]

    bm_cloud = _latest_bm("cloud")
    bm_lokal = _latest_bm("lokal")
    bm_laptop = _latest_bm("laptop")

    cloud_e2e = _esp32_e2e("cloud")
    if cloud_e2e is None and bm_cloud:
        cloud_e2e = bm_cloud.mean_e2e_ms

    # ATURAN KERAS: E2E jalur lokal HANYA dari telemetri ESP32 (jangan dari HTTP laptop)
    lokal_e2e = _esp32_e2e("lokal")
    if lokal_e2e is None:
        bm_lokal_esp = _latest_bm("lokal", source_filter="esp32")
        if bm_lokal_esp:
            lokal_e2e = bm_lokal_esp.mean_e2e_ms

    laptop_e2e = bm_laptop.mean_e2e_ms if bm_laptop else None

    lokal_diff, lokal_cmp = classify_vs_cloud(lokal_e2e, cloud_e2e)
    laptop_diff, laptop_cmp = classify_vs_cloud(laptop_e2e, cloud_e2e)

    rows = [
        {
            "jalur": "Cloud (Railway + ESP32)",
            "mean_e2e_ms": cloud_e2e,
            "e2e_label": f"{cloud_e2e:.2f} ms" if cloud_e2e is not None else "belum ada data",
            "infer_range": format_infer_range(
                bm_cloud.p5_infer_ms if bm_cloud else None,
                bm_cloud.p95_infer_ms if bm_cloud else None,
            ),
            "biaya": "Gratis / Hobby Tier Railway",
            "syarat_perangkat": "Laptop + Internet + ESP32",
            "diff_vs_cloud_ms": 0.0 if cloud_e2e is not None else None,
            "comparison": "acuan",
            "cakupan": "Polling ESP32 -> jaringan internet -> inferensi S-GCN cloud -> aktuasi ESP32",
        },
        {
            "jalur": "Lokal (LAN FastAPI + ESP32)",
            "mean_e2e_ms": lokal_e2e,
            "e2e_label": f"{lokal_e2e:.2f} ms" if lokal_e2e is not None else "menunggu ESP32",
            "infer_range": format_infer_range(
                bm_lokal.p5_infer_ms if bm_lokal else None,
                bm_lokal.p95_infer_ms if bm_lokal else None,
            ),
            "biaya": "Rp 0 (WiFi LAN)",
            "syarat_perangkat": "Laptop + WiFi LAN + ESP32",
            "diff_vs_cloud_ms": lokal_diff,
            "comparison": lokal_cmp if lokal_e2e is not None else "menunggu ESP32",
            "cakupan": "Polling ESP32 -> jaringan WiFi LAN -> inferensi S-GCN laptop -> aktuasi ESP32",
        },
        {
            "jalur": "Laptop Saja (In-Process)",
            "mean_e2e_ms": laptop_e2e,
            "e2e_label": f"{laptop_e2e:.2f} ms" if laptop_e2e is not None else "belum ada data",
            "infer_range": format_infer_range(
                bm_laptop.p5_infer_ms if bm_laptop else None,
                bm_laptop.p95_infer_ms if bm_laptop else None,
            ),
            "biaya": "Rp 0",
            "syarat_perangkat": "Laptop saja (tanpa ESP32)",
            "diff_vs_cloud_ms": laptop_diff,
            "comparison": laptop_cmp,
            "cakupan": "21 landmark siap -> inferensi S-GCN in-process (tanpa HTTP & tanpa aktuator)",
        },
    ]
    return {"rows": rows}


@router.get("/reliability-summary")
def get_reliability_summary(
    run_id: uuid.UUID | None = Query(None),
    db: DBSession = Depends(get_db),
    _: str = Depends(require_lab_token),
):
    """Tabel 4.16: Keandalan S1 (normal), S2 (WiFi lemah), S3 (cloud mati) + Wilson 95% CI."""
    q = db.query(models.ReliabilityEvent)
    if run_id:
        q = q.filter(models.ReliabilityEvent.run_id == run_id)
    events = q.order_by(models.ReliabilityEvent.seq.asc()).all()

    rows = []
    for scen, label in (
        ("S1", "S1 — Normal"),
        ("S2", "S2 — WiFi Lemah (±-82 dBm)"),
        ("S3", "S3 — Cloud Tidak Tersedia (503)"),
    ):
        ev = [e for e in events if e.scenario == scen]
        n = len(ev)
        ok = sum(1 for e in ev if e.outcome == "ok")
        timeouts = sum(1 for e in ev if e.outcome == "timeout")
        other_err = n - ok - timeouts
        err_events = [e for e in ev if e.outcome != "ok"]
        pattern_ok = sum(1 for e in err_events if e.error_pattern_played is True)
        ready_ok = sum(1 for e in ev if e.ready_after_ms is not None and e.ready_after_ms >= 0)
        lo, hi = wilson_ci(ok, n)
        rows.append(
            {
                "scenario": scen,
                "label": label,
                "requests": n,
                "success": ok,
                "success_rate_pct": round((ok / n) * 100.0, 2) if n > 0 else None,
                "wilson_low_pct": lo if n > 0 else None,
                "wilson_high_pct": hi if n > 0 else None,
                "timeouts": timeouts,
                "other_errors": other_err,
                "error_events": len(err_events),
                "pattern_matched": pattern_ok,
                "ready_recovered": ready_ok,
            }
        )
    return {"run_id": str(run_id) if run_id else None, "rows": rows}


# ---------- FASE 3: RM4 Panduan (Tabel 4.17-4.18) & Ambang (Tabel 4.19) ----------

@router.post("/panduan/samples")
def create_panduan_sample(
    body: PanduanSampleCreate,
    db: DBSession = Depends(get_db),
    _: str = Depends(require_lab_token),
):
    """Mencatat satu sampel panduan/ambang (validasi 24 huruf, rep 1-5, tolak duplikat 409)."""
    _get_run_or_404(db, body.run_id)
    letter = body.letter.upper()
    if letter not in LETTERS_24:
        raise HTTPException(status_code=422, detail="Huruf harus salah satu dari 24 huruf SIBI (A-Y tanpa J)")
    if body.condition == "ambang" and (body.distance_ref_cm is None or not body.lux_level):
        raise HTTPException(status_code=422, detail="distance_ref_cm dan lux_level wajib untuk condition='ambang'")

    # Ambil jarak & lux dari telemetri ESP32 segar (<= 3 dtk); offline -> None (jangan isi angka)
    latest = (
        db.query(models.IoTTelemetry)
        .filter(models.IoTTelemetry.is_simulated.is_(False))
        .order_by(models.IoTTelemetry.created_at.desc())
        .first()
    )
    esp_fresh = (
        latest is not None
        and latest.created_at is not None
        and (datetime.utcnow() - latest.created_at).total_seconds() <= TELEMETRY_FRESH_SECONDS
    )
    dist_sensor = latest.measured_distance_cm if esp_fresh else None
    lux_sensor = latest.measured_lux if esp_fresh else None

    rec = models.PanduanSample(
        run_id=body.run_id,
        condition=body.condition,
        letter=letter,
        rep=body.rep,
        lux_ref=body.lux_ref if body.lux_ref is not None else lux_sensor,
        distance_sensor_cm=dist_sensor,
        distance_ref_cm=body.distance_ref_cm,
        lux_level=body.lux_level,
        detected=body.detected,
        predicted=body.predicted.upper() if (body.detected and body.predicted) else None,
        confidence=body.confidence if body.detected else None,
        translation_id=body.translation_id if body.detected else None,
    )
    db.add(rec)
    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(status_code=409, detail="Sampel duplikat untuk pasangan (huruf, ulangan) ini")
    db.refresh(rec)
    return {
        "id": rec.id,
        "run_id": str(rec.run_id),
        "condition": rec.condition,
        "letter": rec.letter,
        "rep": rec.rep,
        "detected": rec.detected,
        "predicted": rec.predicted,
        "confidence": rec.confidence,
        "distance_sensor_cm": rec.distance_sensor_cm,
        "lux_ref": rec.lux_ref,
        "esp32_fresh": esp_fresh,
    }


@router.get("/panduan/samples")
def list_panduan_samples(
    run_id: uuid.UUID = Query(...),
    condition: str | None = Query(None),
    db: DBSession = Depends(get_db),
    _: str = Depends(require_lab_token),
):
    q = db.query(models.PanduanSample).filter(
        models.PanduanSample.run_id == run_id,
        models.PanduanSample.is_deleted.is_(False),
    )
    if condition:
        q = q.filter(models.PanduanSample.condition == condition)
    rows = q.order_by(models.PanduanSample.created_at.asc()).all()
    return [
        {
            "id": r.id,
            "condition": r.condition,
            "letter": r.letter,
            "rep": r.rep,
            "distance_ref_cm": r.distance_ref_cm,
            "lux_level": r.lux_level,
            "distance_sensor_cm": r.distance_sensor_cm,
            "lux_ref": r.lux_ref,
            "detected": r.detected,
            "predicted": r.predicted,
            "confidence": r.confidence,
            "translation_id": r.translation_id,
            "created_at": r.created_at,
        }
        for r in rows
    ]


@router.delete("/panduan/samples/{sample_id}")
def soft_delete_panduan_sample(
    sample_id: int,
    db: DBSession = Depends(get_db),
    _: str = Depends(require_lab_token),
):
    """Pengecualian #4: hanya menandai is_deleted=True (tidak menghapus baris) dan dikecualikan dari hitungan."""
    rec = db.query(models.PanduanSample).filter(models.PanduanSample.id == sample_id).first()
    if not rec:
        raise HTTPException(status_code=404, detail="Sampel tidak ditemukan")
    rec.is_deleted = True
    db.commit()
    return {"status": "marked_deleted", "id": sample_id}


@router.get("/panduan/summary")
def get_panduan_summary(
    run_id: uuid.UUID = Query(...),
    db: DBSession = Depends(get_db),
    _: str = Depends(require_lab_token),
):
    """Tabel 4.17 & 4.18: Wilson 95% CI + McNemar eksak dua sisi (baris is_deleted diabaikan)."""
    _get_run_or_404(db, run_id)
    rows = (
        db.query(models.PanduanSample)
        .filter(
            models.PanduanSample.run_id == run_id,
            models.PanduanSample.condition != "ambang",
            models.PanduanSample.is_deleted.is_(False),
        )
        .all()
    )
    dicts = [
        {
            "condition": r.condition,
            "letter": r.letter,
            "rep": r.rep,
            "detected": r.detected,
            "predicted": r.predicted,
        }
        for r in rows
    ]
    try:
        return {"run_id": str(run_id), **summarize_panduan(dicts)}
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc))


@router.get("/ambang/grid")
def get_ambang_grid(
    run_id: uuid.UUID = Query(...),
    db: DBSession = Depends(get_db),
    _: str = Depends(require_lab_token),
):
    """Tabel 4.19: Heatmap 5x4 karakterisasi ambang (baris is_deleted diabaikan, tanpa kesimpulan teks)."""
    _get_run_or_404(db, run_id)
    rows = (
        db.query(models.PanduanSample)
        .filter(
            models.PanduanSample.run_id == run_id,
            models.PanduanSample.condition == "ambang",
            models.PanduanSample.is_deleted.is_(False),
        )
        .all()
    )
    dicts = [
        {
            "condition": r.condition,
            "distance_ref_cm": r.distance_ref_cm,
            "lux_level": r.lux_level,
            "detected": r.detected,
        }
        for r in rows
    ]
    return {"run_id": str(run_id), **summarize_ambang_grid(dicts)}
