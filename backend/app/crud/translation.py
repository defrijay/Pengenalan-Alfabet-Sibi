import uuid
from datetime import datetime

from sqlalchemy.orm import Session as DBSession

from app.db import models


def create_session(db: DBSession, device_info: str | None = None) -> models.Session:
    session = models.Session(device_info=device_info)
    db.add(session)
    db.commit()
    db.refresh(session)
    return session


def end_session(db: DBSession, session_id: uuid.UUID) -> models.Session | None:
    session = db.query(models.Session).filter(models.Session.id == session_id).first()
    if session is None:
        return None
    session.ended_at = datetime.utcnow()
    db.commit()
    db.refresh(session)
    return session


def count_translations(db: DBSession, session_id: uuid.UUID) -> int:
    return (
        db.query(models.Translation)
        .filter(models.Translation.session_id == session_id)
        .count()
    )


def log_translation(
    db: DBSession,
    session_id: uuid.UUID,
    predicted_class: str,
    confidence: float,
    model_version_id: int | None = None,
    fps: int | None = None,
    latency_ms: int | None = None,
    memory_mb: int | None = None,
    lux: int | None = None,
    hand_scale: str | None = None,
    inference_ms: float | None = None,
    req_bytes: int | None = None,
    resp_bytes: int | None = None,
) -> models.Translation:
    # Jamin session_id sudah terdaftar agar tidak terjadi pelanggaran Foreign Key
    session = db.query(models.Session).filter(models.Session.id == session_id).first()
    if not session:
        session = models.Session(id=session_id, device_info="auto_created_on_predict")
        db.add(session)
        db.commit()

    translation = models.Translation(
        session_id=session_id,
        model_version_id=model_version_id,
        predicted_class=predicted_class,
        confidence=confidence,
        fps=fps,
        latency_ms=latency_ms,
        memory_mb=memory_mb,
        lux=lux,
        hand_scale=hand_scale,
        inference_ms=inference_ms,
        req_bytes=req_bytes,
        resp_bytes=resp_bytes,
    )
    db.add(translation)
    db.commit()
    db.refresh(translation)
    return translation


def get_active_model(db: DBSession) -> models.ModelRegistry | None:
    return (
        db.query(models.ModelRegistry)
        .filter(models.ModelRegistry.is_active.is_(True))
        .order_by(models.ModelRegistry.deployed_at.desc())
        .first()
    )


def get_latest_translation(
    db: DBSession, session_id: uuid.UUID | None = None
) -> models.Translation | None:
    """Mengambil record prediksi translasi paling baru (digunakan oleh ESP32 atau polling client)."""
    query = db.query(models.Translation)
    if session_id:
        query = query.filter(models.Translation.session_id == session_id)
    return query.order_by(models.Translation.created_at.desc()).first()



def save_feedback(
    db: DBSession, translation_id: int, is_correct: bool, corrected_label: str | None
) -> models.Feedback:
    existing = (
        db.query(models.Feedback)
        .filter(models.Feedback.translation_id == translation_id)
        .first()
    )
    if existing:
        existing.is_correct = is_correct
        existing.corrected_label = corrected_label
        db.commit()
        db.refresh(existing)
        return existing

    feedback = models.Feedback(
        translation_id=translation_id,
        is_correct=is_correct,
        corrected_label=corrected_label,
    )
    db.add(feedback)
    db.commit()
    db.refresh(feedback)
    return feedback


def get_translation_logs(
    db: DBSession, session_id: uuid.UUID | None = None, limit: int = 100
) -> list[models.Translation]:
    query = db.query(models.Translation)
    if session_id:
        query = query.filter(models.Translation.session_id == session_id)
    return query.order_by(models.Translation.created_at.desc()).limit(limit).all()


def clear_translation_logs(
    db: DBSession, session_id: uuid.UUID | None = None
) -> int:
    query = db.query(models.Translation)
    if session_id:
        query = query.filter(models.Translation.session_id == session_id)
    deleted = query.delete(synchronize_session=False)
    db.commit()
    return deleted


def log_iot_telemetry(
    db: DBSession, payload_dict: dict
) -> models.IoTTelemetry:
    record = models.IoTTelemetry(**payload_dict)
    db.add(record)
    db.commit()
    db.refresh(record)
    return record


def get_iot_telemetry_logs(
    db: DBSession, limit: int = 100, hide_simulated: bool = True
) -> list[models.IoTTelemetry]:
    query = db.query(models.IoTTelemetry)
    if hide_simulated:
        query = query.filter(models.IoTTelemetry.is_simulated.is_(False))
    return (
        query.order_by(models.IoTTelemetry.created_at.desc())
        .limit(limit)
        .all()
    )


def create_experiment_run(
    db: DBSession,
    kind: str,
    label: str,
    subject: str | None = None,
    notes: str | None = None,
) -> models.ExperimentRun:
    run = models.ExperimentRun(kind=kind, label=label, subject=subject, notes=notes)
    db.add(run)
    db.commit()
    db.refresh(run)
    return run


def list_experiment_runs(
    db: DBSession, kind: str | None = None, limit: int = 100
) -> list[models.ExperimentRun]:
    query = db.query(models.ExperimentRun)
    if kind:
        query = query.filter(models.ExperimentRun.kind == kind)
    return query.order_by(models.ExperimentRun.started_at.desc()).limit(limit).all()


def clear_iot_telemetry_logs(db: DBSession) -> int:
    deleted = db.query(models.IoTTelemetry).delete(synchronize_session=False)
    db.commit()
    return deleted
