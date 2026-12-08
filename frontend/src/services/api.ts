/**
 * services/api.ts
 * Lapisan komunikasi HTTP ke FastAPI backend (Railway / local server).
 * Menyediakan fungsi-fungsi pemanggilan REST API untuk sesi, prediksi GCN, dan feedback.
 */

import type {
    PredictRequestPayload,
    PredictResponse,
    SessionStartResponse,
    SessionEndResponse,
    LatestPredictionResponse,
    MonitoringStatsResponse,
    IoTTelemetryRequestPayload,
    IoTTelemetryItem,
    IoTDashboardResponse,
} from '../types';

export const API_BASE_URL = import.meta.env.VITE_API_BASE_URL || 'http://localhost:8000';
export const LAB_TOKEN_STORAGE_KEY = 'sibi_lab_token';

function getLabAuthHeaders(): Record<string, string> {
    const token = typeof window !== 'undefined' ? window.sessionStorage.getItem(LAB_TOKEN_STORAGE_KEY) : null;
    return token ? { 'X-Lab-Token': token } : {};
}

/**
 * Memverifikasi X-Lab-Token ke backend sebelum masuk Mode Peneliti.
 */
export async function verifyLabTokenApi(token: string): Promise<{ ok: boolean; status: number; message?: string }> {
    const res = await fetch(`${API_BASE_URL}/lab/verify`, {
        method: 'GET',
        headers: { 'X-Lab-Token': token },
    });
    if (res.ok) {
        return { ok: true, status: res.status };
    }
    let detail = res.status === 403 ? 'Mode peneliti belum diaktifkan di server' : 'Token tidak valid';
    try {
        const body = await res.json();
        if (typeof body?.detail === 'string' && body.detail.trim()) {
            detail = body.detail;
        }
    } catch {
        // abaikan bila body bukan JSON
    }
    return { ok: false, status: res.status, message: detail };
}

/**
 * Memulai sesi translasi baru di backend.
 */
export async function startSessionApi(): Promise<SessionStartResponse> {
    const res = await fetch(`${API_BASE_URL}/sessions/start`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
    });
    if (!res.ok) {
        throw new Error(`Gagal memulai sesi: HTTP ${res.status}`);
    }
    return res.json();
}

/**
 * Mengakhiri sesi translasi yang sedang berjalan.
 */
export async function endSessionApi(sessionId: string): Promise<SessionEndResponse> {
    const res = await fetch(`${API_BASE_URL}/sessions/end`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ session_id: sessionId }),
    });
    if (!res.ok) {
        throw new Error(`Gagal mengakhiri sesi: HTTP ${res.status}`);
    }
    return res.json();
}

/**
 * Mengirim 21 titik koordinat landmark tangan ke model GCN untuk inferensi huruf SIBI.
 */
export async function predictSignApi(payload: PredictRequestPayload): Promise<PredictResponse> {
    const res = await fetch(`${API_BASE_URL}/predict`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
    if (!res.ok) {
        throw new Error(`Inference /predict gagal: HTTP ${res.status}`);
    }
    return res.json();
}

/**
 * Mengambil hasil translasi paling mutakhir (berguna untuk sinkronisasi antarmuka / IoT).
 */
export async function getLatestPredictionApi(sessionId?: string): Promise<LatestPredictionResponse> {
    const url = sessionId
        ? `${API_BASE_URL}/predict/latest?session_id=${sessionId}`
        : `${API_BASE_URL}/predict/latest`;
    const res = await fetch(url);
    if (!res.ok) {
        throw new Error(`Gagal memuat latest prediction: HTTP ${res.status}`);
    }
    return res.json();
}

/**
 * Mengirim feedback koreksi hasil prediksi untuk pengujian atau pencatatan evaluasi.
 */
export async function submitFeedbackApi(
    translationId: number,
    isCorrect: boolean,
    correctedLabel?: string
): Promise<{ status: string; feedback_id: number }> {
    const res = await fetch(`${API_BASE_URL}/feedback`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
            translation_id: translationId,
            is_correct: isCorrect,
            corrected_label: correctedLabel,
        }),
    });
    if (!res.ok) {
        throw new Error(`Gagal menyimpan feedback: HTTP ${res.status}`);
    }
    return res.json();
}

/**
 * Mengambil riwayat log inferensi beserta statistik ringkasan untuk Monitoring Pengujian Cloud (RM4).
 */
export async function getMonitoringLogsApi(
    sessionId?: string,
    limit: number = 100
): Promise<MonitoringStatsResponse> {
    const params = new URLSearchParams({ limit: String(limit) });
    if (sessionId) params.set('session_id', sessionId);
    const res = await fetch(`${API_BASE_URL}/logs?${params.toString()}`);
    if (!res.ok) {
        throw new Error(`Gagal memuat log monitoring: HTTP ${res.status}`);
    }
    return res.json();
}

/**
 * Menghapus riwayat log pengujian di database.
 */
export async function clearMonitoringLogsApi(
    sessionId?: string
): Promise<{ status: string; deleted_count: number }> {
    const url = sessionId
        ? `${API_BASE_URL}/logs?session_id=${sessionId}`
        : `${API_BASE_URL}/logs`;
    const res = await fetch(url, {
        method: 'DELETE',
        headers: getLabAuthHeaders(),
    });
    if (!res.ok) {
        throw new Error(`Gagal menghapus log monitoring: HTTP ${res.status}`);
    }
    return res.json();
}

/**
 * Mengambil data telemetri dan pengujian modul IoT ESP32 (Tabel 4.16, 4.17, 4.18).
 */
export async function getIoTTelemetryApi(
    limit: number = 100,
    hideSimulated: boolean = true
): Promise<IoTDashboardResponse> {
    const res = await fetch(
        `${API_BASE_URL}/iot/telemetry?limit=${limit}&hide_simulated=${hideSimulated}`
    );
    if (!res.ok) {
        throw new Error(`Gagal memuat telemetri IoT: HTTP ${res.status}`);
    }
    return res.json();
}

/**
 * Mengirim satu entri pengujian modul IoT (dari ESP32 maupun pencatatan uji sensor/aktuator di Web).
 */
export async function postIoTTelemetryApi(
    payload: IoTTelemetryRequestPayload
): Promise<IoTTelemetryItem> {
    const res = await fetch(`${API_BASE_URL}/iot/telemetry`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
    });
    if (!res.ok) {
        throw new Error(`Gagal menyimpan telemetri IoT: HTTP ${res.status}`);
    }
    return res.json();
}

/**
 * Menghapus seluruh rekaman telemetri pengujian IoT.
 */
export async function clearIoTTelemetryApi(): Promise<{ status: string; deleted_count: number }> {
    const res = await fetch(`${API_BASE_URL}/iot/telemetry`, {
        method: 'DELETE',
        headers: getLabAuthHeaders(),
    });
    if (!res.ok) {
        throw new Error(`Gagal menghapus telemetri IoT: HTTP ${res.status}`);
    }
    return res.json();
}
