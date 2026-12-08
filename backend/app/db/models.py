import uuid
from datetime import datetime

from sqlalchemy import (
    Boolean,
    Column,
    DateTime,
    Float,
    ForeignKey,
    Index,
    Integer,
    JSON,
    String,
    Text,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.orm import relationship

from app.db.database import Base

JSONType = JSON().with_variant(JSONB(), "postgresql")


class Session(Base):
    """Satu sesi penerjemahan: dari kamera dinyalakan sampai dimatikan."""

    __tablename__ = "sessions"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    started_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    ended_at = Column(DateTime, nullable=True)
    device_info = Column(String, nullable=True)

    translations = relationship(
        "Translation", back_populates="session", cascade="all, delete-orphan"
    )


class ModelRegistry(Base):
    """Riwayat/versi model yang pernah di-deploy (model registry sederhana)."""

    __tablename__ = "model_registry"

    id = Column(Integer, primary_key=True, autoincrement=True)
    model_name = Column(String, nullable=False)  # mis. "LightweightGCN"
    version = Column(String, nullable=False)
    file_path = Column(String, nullable=False)

    test_acc = Column(Float, nullable=True)
    cross_domain_acc = Column(Float, nullable=True)
    stress_acc = Column(Float, nullable=True)
    framework_versions = Column(JSONB, nullable=True)

    deployed_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    is_active = Column(Boolean, default=True, nullable=False)

    translations = relationship("Translation", back_populates="model_version")


class Translation(Base):
    """Log satu hasil deteksi tanda (satu huruf), sesuai metrik yang tampil di dashboard frontend."""

    __tablename__ = "translations"

    id = Column(Integer, primary_key=True, autoincrement=True)
    session_id = Column(UUID(as_uuid=True), ForeignKey("sessions.id"), nullable=False)
    model_version_id = Column(
        Integer, ForeignKey("model_registry.id"), nullable=True
    )

    predicted_class = Column(String(1), nullable=False)  # A-Z
    confidence = Column(Float, nullable=False)

    latency_ms = Column(Integer, nullable=True)
    fps = Column(Integer, nullable=True)
    memory_mb = Column(Integer, nullable=True)
    lux = Column(Integer, nullable=True)
    hand_scale = Column(String(10), nullable=True)  # "Jauh" | "Ideal" | "Dekat"
    inference_ms = Column(Float, nullable=True)
    req_bytes = Column(Integer, nullable=True)
    resp_bytes = Column(Integer, nullable=True)

    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    session = relationship("Session", back_populates="translations")
    model_version = relationship("ModelRegistry", back_populates="translations")
    feedback = relationship(
        "Feedback", back_populates="translation", uselist=False, cascade="all, delete-orphan"
    )


class Feedback(Base):
    """Koreksi manual atas satu hasil translasi (opsional, buat evaluasi/BAB IV skripsi)."""

    __tablename__ = "feedback"

    id = Column(Integer, primary_key=True, autoincrement=True)
    translation_id = Column(
        Integer, ForeignKey("translations.id"), nullable=False, unique=True
    )
    is_correct = Column(Boolean, nullable=False)
    corrected_label = Column(String(1), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    translation = relationship("Translation", back_populates="feedback")


class IoTTelemetry(Base):
    """Rekaman pengujian modul IoT ESP32 (sensor jarak, cahaya, LED, motor getar, dan latensi fisik)."""

    __tablename__ = "iot_telemetry"

    id = Column(Integer, primary_key=True, autoincrement=True)
    translation_id = Column(Integer, ForeignKey("translations.id"), nullable=True)
    device_id = Column(String(64), default="esp32-sibi-01", nullable=False)

    # Sensor Input (Tabel 4.18)
    actual_distance_cm = Column(Float, nullable=True)
    measured_distance_cm = Column(Float, nullable=True)
    distance_in_range = Column(Boolean, nullable=True)
    led_indicator_status = Column(String(32), nullable=True)

    light_condition = Column(String(32), nullable=True)  # Terang / Redup / Gelap
    measured_lux = Column(Float, nullable=True)
    lux_threshold = Column(Float, default=150.0, nullable=True)
    helper_led_status = Column(String(32), nullable=True)  # Mati / Menyala

    # Aktuator Output & Latensi End-to-End (Tabel 4.16 & 4.17)
    target_letter = Column(String(1), nullable=True)
    predicted_letter = Column(String(1), nullable=True)
    confidence = Column(Float, nullable=True)
    speaker_output = Column(String(64), nullable=True)
    vibration_pattern = Column(String(32), nullable=True)  # Pendek / Panjang
    is_output_matched = Column(Boolean, nullable=True)

    api_latency_ms = Column(Float, nullable=True)
    wifi_latency_ms = Column(Float, nullable=True)
    actuation_latency_ms = Column(Float, nullable=True)
    total_e2e_ms = Column(Float, nullable=True)

    # FASE 0: penanda simulasi & telemetri rinci ESP32
    is_simulated = Column(Boolean, default=False, nullable=False)
    adc_raw = Column(Integer, nullable=True)
    rssi_dbm = Column(Integer, nullable=True)
    t0_ms = Column(Float, nullable=True)
    t1_ms = Column(Float, nullable=True)
    t2_ms = Column(Float, nullable=True)
    t3_ms = Column(Float, nullable=True)
    route = Column(String(16), nullable=True)  # 'cloud' | 'lokal'
    run_id = Column(UUID(as_uuid=True), nullable=True)

    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class ExperimentRun(Base):
    """Sesi eksperimen Bab 4 yang dibuat dari Lab Pengujian."""

    __tablename__ = "experiment_runs"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    kind = Column(String(32), nullable=False)  # output,jarak,cahaya,latensi,keandalan,payload,panduan,ambang
    label = Column(String(128), nullable=False)
    subject = Column(String(64), nullable=True)
    notes = Column(Text, nullable=True)
    started_at = Column(DateTime, default=datetime.utcnow, nullable=False)
    ended_at = Column(DateTime, nullable=True)

    samples = relationship(
        "ExperimentSample", back_populates="run", cascade="all, delete-orphan"
    )


class ExperimentSample(Base):
    """Satu baris sampel mentah untuk sesi eksperimen."""

    __tablename__ = "experiment_samples"

    id = Column(Integer, primary_key=True, autoincrement=True)
    run_id = Column(UUID(as_uuid=True), ForeignKey("experiment_runs.id"), nullable=False)
    seq = Column(Integer, nullable=False)
    payload = Column(JSONType, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)

    run = relationship("ExperimentRun", back_populates="samples")


class BenchmarkRun(Base):
    """Ringkasan hasil benchmark jalur (script, esp32, browser) untuk Tabel 4.11, 4.13, 4.14."""

    __tablename__ = "benchmark_runs"

    id = Column(Integer, primary_key=True, autoincrement=True)
    route = Column(String(32), nullable=False)
    n = Column(Integer, nullable=False)
    mean_e2e_ms = Column(Float, nullable=True)
    p50_ms = Column(Float, nullable=True)
    p95_ms = Column(Float, nullable=True)
    mean_infer_ms = Column(Float, nullable=True)
    p5_infer_ms = Column(Float, nullable=True)
    p95_infer_ms = Column(Float, nullable=True)
    source = Column(String(16), nullable=False)  # script | esp32 | browser
    raw_csv_path = Column(String(255), nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class ReliabilityEvent(Base):
    """Peristiwa uji keandalan ESP32 (S1, S2, S3) untuk Tabel 4.16."""

    __tablename__ = "reliability_events"

    id = Column(Integer, primary_key=True, autoincrement=True)
    run_id = Column(UUID(as_uuid=True), nullable=True)
    scenario = Column(String(8), nullable=False)  # S1 | S2 | S3
    seq = Column(Integer, nullable=False)
    outcome = Column(String(16), nullable=False)  # ok|timeout|http_error|json_error|wifi_down
    http_code = Column(Integer, nullable=True)
    rssi_dbm = Column(Integer, nullable=True)
    error_pattern_played = Column(Boolean, nullable=True)
    ready_after_ms = Column(Integer, nullable=True)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)


class PanduanSample(Base):
    """Sampel eksperimen pengaruh panduan (Tabel 4.17-4.18) dan karakterisasi ambang (Tabel 4.19)."""

    __tablename__ = "panduan_samples"
    __table_args__ = (
        Index(
            "uq_panduan_non_ambang",
            "run_id",
            "condition",
            "letter",
            "rep",
            unique=True,
            postgresql_where=text("condition != 'ambang' AND is_deleted = false"),
            sqlite_where=text("condition != 'ambang' AND is_deleted = 0"),
        ),
        Index(
            "uq_panduan_ambang",
            "run_id",
            "distance_ref_cm",
            "lux_level",
            "letter",
            "rep",
            unique=True,
            postgresql_where=text("condition = 'ambang' AND is_deleted = false"),
            sqlite_where=text("condition = 'ambang' AND is_deleted = 0"),
        ),
    )

    id = Column(Integer, primary_key=True, autoincrement=True)
    run_id = Column(UUID(as_uuid=True), nullable=False)
    condition = Column(String(16), nullable=False)  # tanpa | layar | iot | ambang
    letter = Column(String(1), nullable=False)
    rep = Column(Integer, nullable=False)
    lux_ref = Column(Float, nullable=True)
    distance_sensor_cm = Column(Float, nullable=True)
    distance_ref_cm = Column(Float, nullable=True)
    lux_level = Column(String(32), nullable=True)
    detected = Column(Boolean, nullable=False)
    predicted = Column(String(1), nullable=True)
    confidence = Column(Float, nullable=True)
    translation_id = Column(Integer, ForeignKey("translations.id"), nullable=True)
    is_deleted = Column(Boolean, default=False, nullable=False)
    created_at = Column(DateTime, default=datetime.utcnow, nullable=False)
