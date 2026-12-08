import uuid
from datetime import datetime

from pydantic import BaseModel, Field


# ---------- Inference ----------

class Landmark(BaseModel):
    x: float
    y: float
    z: float


class PredictRequest(BaseModel):
    """21 landmark tangan dari MediaPipe Hands (hasil ekstraksi di sisi client)."""

    session_id: uuid.UUID
    landmarks: list[Landmark] = Field(..., min_length=21, max_length=21)

    # metrik opsional dari dashboard frontend, ikut disimpan untuk monitoring
    fps: int | None = None
    latency_ms: int | None = None
    memory_mb: int | None = None
    lux: int | None = None
    hand_scale: str | None = None


class PredictResponse(BaseModel):
    predicted_class: str
    confidence: float
    top_k: list[tuple[str, float]]
    translation_id: int
    inference_ms: float | None = None
    server_memory_mb: float | None = None


class TranslationLogItem(BaseModel):
    id: int
    session_id: uuid.UUID
    predicted_class: str
    confidence: float
    latency_ms: int | None = None
    fps: int | None = None
    memory_mb: int | None = None
    lux: int | None = None
    hand_scale: str | None = None
    created_at: datetime
    is_correct: bool | None = None
    corrected_label: str | None = None


class MonitoringStatsResponse(BaseModel):
    total_logs: int
    avg_latency_ms: float
    p50_latency_ms: float
    p95_latency_ms: float
    avg_confidence: float
    server_memory_mb: float | None = None
    logs: list[TranslationLogItem]


class LatestPredictionResponse(BaseModel):
    """Hasil deteksi translasi paling mutakhir untuk dikonsumsi modul IoT (ESP32)."""

    translation_id: int | None = None
    predicted_class: str | None = None
    # Alias untuk klien sederhana (mis. firmware ESP32 pada panduan perakitan)
    label: str | None = None
    confidence: float | None = None          # skala 0-1
    confidence_pct: float | None = None      # skala 0-100
    created_at: datetime | None = None
    age_seconds: float | None = None         # umur hasil sejak dibuat (detik)


# ---------- Sessions ----------

class SessionStartResponse(BaseModel):
    session_id: uuid.UUID
    started_at: datetime


class SessionEndRequest(BaseModel):
    session_id: uuid.UUID


class SessionEndResponse(BaseModel):
    session_id: uuid.UUID
    ended_at: datetime
    total_translations: int


# ---------- Feedback ----------

class FeedbackRequest(BaseModel):
    translation_id: int
    is_correct: bool
    corrected_label: str | None = None


# ---------- IoT Telemetry & Pengujian (Tabel 4.16, 4.17, 4.18) ----------

class IoTTelemetryRequest(BaseModel):
    translation_id: int | None = None
    device_id: str = "esp32-sibi-01"

    actual_distance_cm: float | None = None
    measured_distance_cm: float | None = None
    distance_in_range: bool | None = None
    led_indicator_status: str | None = None

    light_condition: str | None = None
    measured_lux: float | None = None
    lux_threshold: float | None = 150.0
    helper_led_status: str | None = None

    target_letter: str | None = None
    predicted_letter: str | None = None
    confidence: float | None = None
    speaker_output: str | None = None
    vibration_pattern: str | None = None
    is_output_matched: bool | None = None

    api_latency_ms: float | None = None
    wifi_latency_ms: float | None = None
    actuation_latency_ms: float | None = None
    total_e2e_ms: float | None = None

    is_simulated: bool = False
    adc_raw: int | None = None
    rssi_dbm: int | None = None
    t0_ms: float | None = None
    t1_ms: float | None = None
    t2_ms: float | None = None
    t3_ms: float | None = None
    route: str | None = None
    run_id: uuid.UUID | None = None


class IoTTelemetryItem(IoTTelemetryRequest):
    id: int
    created_at: datetime


class IoTDashboardResponse(BaseModel):
    esp32_online: bool
    last_seen_at: datetime | None = None
    latest_distance_cm: float | None = None
    latest_lux: float | None = None
    latest_rssi_dbm: int | None = None
    helper_led_status: str | None = None
    avg_api_latency_ms: float
    avg_wifi_latency_ms: float
    avg_actuation_latency_ms: float
    avg_total_e2e_ms: float
    records: list[IoTTelemetryItem]


# ---------- Experiment Runs (FASE 0) ----------

class ExperimentRunCreate(BaseModel):
    kind: str = Field(..., pattern="^(output|jarak|cahaya|latensi|keandalan|payload|panduan|ambang)$")
    label: str = Field(..., min_length=1, max_length=128)
    subject: str | None = Field(default=None, max_length=64)
    notes: str | None = None


class ExperimentRunResponse(BaseModel):
    id: uuid.UUID
    kind: str
    label: str
    subject: str | None = None
    notes: str | None = None
    started_at: datetime
    ended_at: datetime | None = None


# ---------- FASE 1: RM2 IoT (Tabel 4.8, 4.9, 4.10, Kalibrasi LDR) ----------

class OutputTargetPatch(BaseModel):
    letter: str = Field(..., min_length=1, max_length=1)
    translation_id: int


class ExperimentSampleCreate(BaseModel):
    kind: str = Field(..., pattern="^(jarak|cahaya|kalibrasi)$")
    clicked_at: datetime
    actual_distance_cm: float | None = None
    condition: str | None = None  # Terang | Redup | Gelap
    lux_phone: float | None = None


class LdrCalibrationPoint(BaseModel):
    lux_phone: float = Field(..., ge=0)
    adc_raw: float = Field(..., ge=0, le=4095)


class LdrCalibrationRequest(BaseModel):
    points: list[LdrCalibrationPoint] = Field(..., min_length=5, max_length=5)


# ---------- FASE 2: RM3 Jaringan & Cloud (Tabel 4.11-4.16) ----------

class BenchmarkRunCreate(BaseModel):
    route: str = Field(..., min_length=1, max_length=32)
    n: int = Field(..., ge=1)
    mean_e2e_ms: float | None = None
    p50_ms: float | None = None
    p95_ms: float | None = None
    mean_infer_ms: float | None = None
    p5_infer_ms: float | None = None
    p95_infer_ms: float | None = None
    source: str = Field(..., pattern="^(script|esp32|browser)$")
    raw_csv_path: str | None = None


class ReliabilityEventCreate(BaseModel):
    run_id: uuid.UUID | None = None
    scenario: str = Field(..., pattern="^(S1|S2|S3)$")
    seq: int = Field(..., ge=1)
    outcome: str = Field(..., pattern="^(ok|timeout|http_error|json_error|wifi_down)$")
    http_code: int | None = None
    rssi_dbm: int | None = None
    error_pattern_played: bool | None = None
    ready_after_ms: int | None = None


class PayloadSampleCreate(BaseModel):
    req_bytes: int = Field(..., ge=1)
    resp_bytes: int = Field(..., ge=1)
    jpeg_bytes: int = Field(..., ge=1)
    translation_id: int | None = None
    letter: str | None = Field(default=None, max_length=1)


# ---------- FASE 3: RM4 Panduan & Ambang (Tabel 4.17-4.19) ----------

class PanduanSampleCreate(BaseModel):
    run_id: uuid.UUID
    condition: str = Field(..., pattern="^(tanpa|layar|iot|ambang)$")
    letter: str = Field(..., min_length=1, max_length=1)
    rep: int = Field(..., ge=1, le=5)
    lux_ref: float | None = None
    distance_ref_cm: float | None = None
    lux_level: str | None = None
    detected: bool
    predicted: str | None = Field(default=None, max_length=1)
    confidence: float | None = None
    translation_id: int | None = None
