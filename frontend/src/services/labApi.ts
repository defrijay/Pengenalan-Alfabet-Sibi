import { API_BASE_URL, LAB_TOKEN_STORAGE_KEY } from './api';

function labHeaders(): Record<string, string> {
    const token =
        typeof window !== 'undefined' ? window.sessionStorage.getItem(LAB_TOKEN_STORAGE_KEY) : null;
    const h: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) h['X-Lab-Token'] = token;
    return h;
}

async function parseOrThrow<T>(res: Response): Promise<T> {
    if (res.ok) return res.json();
    let msg = `HTTP ${res.status}`;
    try {
        const body = await res.json();
        if (typeof body?.detail === 'string') msg = body.detail;
    } catch {
        // abaikan
    }
    throw new Error(msg);
}

export function formatIdNumber(val: number | null | undefined, digits = 2): string {
    if (val == null || Number.isNaN(val)) return 'belum ada data';
    return val.toLocaleString('id-ID', {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
    });
}

export function downloadCsv(filename: string, headers: string[], rows: (string | number | null | undefined)[][]): void {
    const escapeCell = (v: string | number | null | undefined) => {
        const s = v == null ? '' : String(v);
        return s.includes(';') || s.includes('"') || s.includes('\n')
            ? `"${s.replace(/"/g, '""')}"`
            : s;
    };
    const csv = [headers.join(';'), ...rows.map((r) => r.map(escapeCell).join(';'))].join('\n');
    const blob = new Blob([`\uFEFF${csv}`], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    a.click();
    URL.revokeObjectURL(url);
}

export interface ExperimentRunItem {
    id: string;
    kind: string;
    label: string;
    subject?: string | null;
    notes?: string | null;
    started_at: string;
    ended_at?: string | null;
}

export async function createExperimentRunApi(
    kind: string,
    label: string,
    subject?: string,
    notes?: string
): Promise<ExperimentRunItem> {
    const res = await fetch(`${API_BASE_URL}/experiments/runs`, {
        method: 'POST',
        headers: labHeaders(),
        body: JSON.stringify({ kind, label, subject, notes }),
    });
    return parseOrThrow(res);
}

export async function listExperimentRunsApi(kind?: string): Promise<ExperimentRunItem[]> {
    const q = kind ? `?kind=${encodeURIComponent(kind)}` : '';
    const res = await fetch(`${API_BASE_URL}/experiments/runs${q}`, {
        headers: labHeaders(),
    });
    return parseOrThrow(res);
}

export interface OutputRow {
    no: number;
    letter: string;
    predicted_letter: string | null;
    confidence: number | null;
    expected_pattern: string | null;
    reported_pattern: string | null;
    is_matched: boolean | null;
    status: string;
}

export interface OutputSummaryResponse {
    run_id: string;
    target_total: number;
    completed_count: number;
    matched_count: number;
    total_attempts: number;
    rows: OutputRow[];
}

export async function linkOutputTargetApi(
    runId: string,
    letter: string,
    translationId: number
): Promise<unknown> {
    const res = await fetch(`${API_BASE_URL}/experiments/runs/${runId}/target`, {
        method: 'PATCH',
        headers: labHeaders(),
        body: JSON.stringify({ letter, translation_id: translationId }),
    });
    return parseOrThrow(res);
}

export async function getOutputSummaryApi(runId: string): Promise<OutputSummaryResponse> {
    const res = await fetch(`${API_BASE_URL}/experiments/runs/${runId}/output-summary`, {
        headers: labHeaders(),
    });
    return parseOrThrow(res);
}

export async function recordSensorSampleApi(
    runId: string,
    payload: {
        kind: 'jarak' | 'cahaya' | 'kalibrasi';
        clicked_at: string;
        actual_distance_cm?: number;
        condition?: string;
        lux_phone?: number;
    }
): Promise<Record<string, unknown>> {
    const res = await fetch(`${API_BASE_URL}/experiments/runs/${runId}/sample`, {
        method: 'POST',
        headers: labHeaders(),
        body: JSON.stringify(payload),
    });
    return parseOrThrow(res);
}

export interface DistanceRow {
    actual_cm: number;
    n_readings: number;
    n_valid: number;
    no_echo_count: number;
    mean_cm: number | null;
    abs_error_cm: number | null;
    error_pct: number | null;
    in_range: boolean;
    status_text: string;
    led_indicator_status: string;
}

export interface DistanceSummaryResponse {
    run_id: string;
    rows: DistanceRow[];
    mean_abs_error_cm: number | null;
    min_abs_error_cm: number | null;
    max_abs_error_cm: number | null;
}

export async function getDistanceSummaryApi(runId: string): Promise<DistanceSummaryResponse> {
    const res = await fetch(`${API_BASE_URL}/experiments/runs/${runId}/distance-summary`, {
        headers: labHeaders(),
    });
    return parseOrThrow(res);
}

export interface LightRow {
    sample_id: number;
    seq: number;
    condition: string;
    lux_phone: number;
    lux_esp32: number | null;
    lux_diff: number | null;
    threshold: number;
    below_threshold_phone: boolean;
    helper_led_status: string;
    is_matched: boolean | null;
}

export interface LightSummaryResponse {
    run_id: string;
    note: string;
    rows: LightRow[];
}

export async function getLightSummaryApi(runId: string): Promise<LightSummaryResponse> {
    const res = await fetch(`${API_BASE_URL}/experiments/runs/${runId}/light-summary`, {
        headers: labHeaders(),
    });
    return parseOrThrow(res);
}

export interface LdrCalibrationResponse {
    cal_adc: number[];
    cal_lux: number[];
    define_block: string;
}

export async function computeLdrCalibrationApi(
    points: { lux_phone: number; adc_raw: number }[]
): Promise<LdrCalibrationResponse> {
    const res = await fetch(`${API_BASE_URL}/experiments/ldr-calibration`, {
        method: 'POST',
        headers: labHeaders(),
        body: JSON.stringify({ points }),
    });
    return parseOrThrow(res);
}

// ---------- FASE 2: RM3 Jaringan & Cloud ----------

export interface LatencyComponentStat {
    n: number;
    mean: number | null;
    p50: number | null;
    p95: number | null;
    contribution_pct: number | null;
}

export interface LatencySummaryResponse {
    route: string;
    run_id: string | null;
    n_valid: number;
    dropped_warmup: number;
    rejected_count: number;
    components: Record<string, LatencyComponentStat>;
}

export async function getLatencySummaryApi(
    route?: 'cloud' | 'lokal',
    dropFirst = 5
): Promise<LatencySummaryResponse> {
    const p = new URLSearchParams({ drop_first: String(dropFirst) });
    if (route) p.set('route', route);
    const res = await fetch(`${API_BASE_URL}/experiments/latency-summary?${p.toString()}`, {
        headers: labHeaders(),
    });
    return parseOrThrow(res);
}

export interface PathComparisonRow {
    jalur: string;
    mean_e2e_ms: number | null;
    e2e_label: string;
    infer_range: string;
    biaya: string;
    syarat_perangkat: string;
    diff_vs_cloud_ms: number | null;
    comparison: string;
    cakupan: string;
}

export async function getPathComparisonApi(): Promise<{ rows: PathComparisonRow[] }> {
    const res = await fetch(`${API_BASE_URL}/experiments/path-comparison`, {
        headers: labHeaders(),
    });
    return parseOrThrow(res);
}

export async function postBenchmarkRunApi(payload: {
    route: string;
    n: number;
    mean_e2e_ms?: number | null;
    p50_ms?: number | null;
    p95_ms?: number | null;
    mean_infer_ms?: number | null;
    p5_infer_ms?: number | null;
    p95_infer_ms?: number | null;
    source: 'script' | 'esp32' | 'browser';
    raw_csv_path?: string | null;
}): Promise<unknown> {
    const res = await fetch(`${API_BASE_URL}/experiments/benchmark-runs`, {
        method: 'POST',
        headers: labHeaders(),
        body: JSON.stringify(payload),
    });
    return parseOrThrow(res);
}

export async function getDiagMemoryApi(): Promise<{ rss_mb: number }> {
    const res = await fetch(`${API_BASE_URL}/diag/memory`, { headers: labHeaders() });
    return parseOrThrow(res);
}

export async function getDiagSampleLandmarksApi(): Promise<Record<string, { x: number; y: number; z: number }[]>> {
    const res = await fetch(`${API_BASE_URL}/diag/sample-landmarks`, { headers: labHeaders() });
    return parseOrThrow(res);
}

export async function postDiagEchoApi(blob: Blob): Promise<{ received_bytes: number }> {
    const token =
        typeof window !== 'undefined' ? window.sessionStorage.getItem(LAB_TOKEN_STORAGE_KEY) : null;
    const headers: Record<string, string> = {};
    if (token) headers['X-Lab-Token'] = token;
    const res = await fetch(`${API_BASE_URL}/diag/echo`, {
        method: 'POST',
        headers,
        body: blob,
    });
    return parseOrThrow(res);
}

export interface ReliabilityRow {
    scenario: string;
    label: string;
    requests: number;
    success: number;
    success_rate_pct: number | null;
    wilson_low_pct: number | null;
    wilson_high_pct: number | null;
    timeouts: number;
    other_errors: number;
    error_events: number;
    pattern_matched: number;
    ready_recovered: number;
}

export async function getReliabilitySummaryApi(): Promise<{ rows: ReliabilityRow[] }> {
    const res = await fetch(`${API_BASE_URL}/experiments/reliability-summary`, {
        headers: labHeaders(),
    });
    return parseOrThrow(res);
}

// ---------- FASE 3: RM4 Panduan & Ambang ----------

export interface PanduanSampleItem {
    id: number;
    condition: 'tanpa' | 'layar' | 'iot' | 'ambang';
    letter: string;
    rep: number;
    distance_ref_cm: number | null;
    lux_level: string | null;
    distance_sensor_cm: number | null;
    lux_ref: number | null;
    detected: boolean;
    predicted: string | null;
    confidence: number | null;
    translation_id: number | null;
    created_at: string;
}

export async function createPanduanSampleApi(payload: {
    run_id: string;
    condition: 'tanpa' | 'layar' | 'iot' | 'ambang';
    letter: string;
    rep: number;
    lux_ref?: number | null;
    distance_ref_cm?: number | null;
    lux_level?: string | null;
    detected: boolean;
    predicted?: string | null;
    confidence?: number | null;
    translation_id?: number | null;
}): Promise<PanduanSampleItem & { esp32_fresh: boolean }> {
    const res = await fetch(`${API_BASE_URL}/experiments/panduan/samples`, {
        method: 'POST',
        headers: labHeaders(),
        body: JSON.stringify(payload),
    });
    return parseOrThrow(res);
}

export async function listPanduanSamplesApi(
    runId: string,
    condition?: string
): Promise<PanduanSampleItem[]> {
    const p = new URLSearchParams({ run_id: runId });
    if (condition) p.set('condition', condition);
    const res = await fetch(`${API_BASE_URL}/experiments/panduan/samples?${p.toString()}`, {
        headers: labHeaders(),
    });
    return parseOrThrow(res);
}

export async function deletePanduanSampleApi(sampleId: number): Promise<unknown> {
    const res = await fetch(`${API_BASE_URL}/experiments/panduan/samples/${sampleId}`, {
        method: 'DELETE',
        headers: labHeaders(),
    });
    return parseOrThrow(res);
}

export interface PanduanSummaryResponse {
    run_id: string;
    n_per_condition: number;
    conditions: {
        condition: string;
        label: string;
        n: number;
        detected: number;
        detection_rate_pct: number;
        detection_ci_low: number;
        detection_ci_high: number;
        e2e_correct: number;
        e2e_accuracy_pct: number;
        e2e_ci_low: number;
        e2e_ci_high: number;
    }[];
    mcnemar: {
        pair: string;
        metric: string;
        n_pairs: number;
        b: number;
        c: number;
        diff_pp: number;
        p_exact: number;
        p_label: string;
        significant: boolean;
        decision: string;
        comparison: string | null;
    }[];
}

export async function getPanduanSummaryApi(runId: string): Promise<PanduanSummaryResponse> {
    const res = await fetch(`${API_BASE_URL}/experiments/panduan/summary?run_id=${runId}`, {
        headers: labHeaders(),
    });
    return parseOrThrow(res);
}

export interface AmbangCell {
    distance_ref_cm: number;
    lux_level: string;
    detected: number;
    n: number;
    rate_pct: number | null;
    ci_low: number | null;
    ci_high: number | null;
    in_ideal_range: boolean;
}

export interface AmbangGridResponse {
    run_id: string;
    distances: number[];
    lux_levels: string[];
    cells: AmbangCell[];
    mean_in_range_pct: number | null;
    mean_out_range_pct: number | null;
}

export async function getAmbangGridApi(runId: string): Promise<AmbangGridResponse> {
    const res = await fetch(`${API_BASE_URL}/experiments/ambang/grid?run_id=${runId}`, {
        headers: labHeaders(),
    });
    return parseOrThrow(res);
}

export async function endExperimentRunApi(runId: string): Promise<ExperimentRunItem> {
    const res = await fetch(`${API_BASE_URL}/experiments/runs/${runId}/end`, {
        method: 'PATCH',
        headers: labHeaders(),
    });
    return parseOrThrow(res);
}

export async function recordPayloadSampleApi(
    runId: string,
    payload: {
        req_bytes: number;
        resp_bytes: number;
        jpeg_bytes: number;
        translation_id?: number | null;
        letter?: string | null;
    }
): Promise<unknown> {
    const res = await fetch(`${API_BASE_URL}/experiments/runs/${runId}/payload-sample`, {
        method: 'POST',
        headers: labHeaders(),
        body: JSON.stringify(payload),
    });
    return parseOrThrow(res);
}

export interface PayloadSummaryRow {
    data: string;
    n: number;
    mean_bytes: number | null;
    min_bytes: number | null;
    max_bytes: number | null;
    ratio_to_json: number | null;
    est_tx_ms: number | null;
}

export async function getPayloadSummaryApi(
    runId: string,
    throughputMbps: number
): Promise<{ run_id: string; n: number; rows: PayloadSummaryRow[] }> {
    const res = await fetch(
        `${API_BASE_URL}/experiments/runs/${runId}/payload-summary?throughput_mbps=${throughputMbps}`,
        { headers: labHeaders() }
    );
    return parseOrThrow(res);
}
