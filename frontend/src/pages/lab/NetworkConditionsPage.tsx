import React, { useState, useEffect, useRef } from 'react';
import { Play, Square, Trash2, RefreshCw, CheckCircle2, AlertTriangle } from 'lucide-react';
import { LabLayout } from '../../components/lab/LabLayout';
import { useIoTSensors } from '../../hooks/useIoTSensors';
import { API_BASE_URL, startSessionApi } from '../../services/api';
import { downloadCsv, formatIdNumber } from '../../services/labApi';

type NetworkScenarioId =
    | 'wifi_kuat'
    | 'wifi_sedang'
    | 'wifi_lemah'
    | 'jenis_jaringan'
    | 'cloud_mati';

interface ScenarioDef {
    id: NetworkScenarioId;
    num: number;
    title: string;
    hint: string;
}

const SCENARIOS: ScenarioDef[] = [
    {
        id: 'wifi_kuat',
        num: 1,
        title: 'Sinyal WiFi Kuat',
        hint: 'Dekat router/hotspot (±0,5–2 m, sinyal penuh / RSSI > -60 dBm).',
    },
    {
        id: 'wifi_sedang',
        num: 2,
        title: 'Sinyal WiFi Sedang',
        hint: 'Jarak menengah / beda sudut ruangan (RSSI sekitar -65 s.d. -75 dBm).',
    },
    {
        id: 'wifi_lemah',
        num: 3,
        title: 'Sinyal WiFi Lemah',
        hint: 'Jauh / terhalang tembok (sinyal 1 bar / RSSI ≤ -80 dBm).',
    },
    {
        id: 'jenis_jaringan',
        num: 4,
        title: 'Jenis Jaringan',
        hint: 'Bandingkan jenis jaringan (mis. WiFi Rumah/Kampus vs Hotspot 4G/5G) lewat label di bawah.',
    },
    {
        id: 'cloud_mati',
        num: 5,
        title: 'Cloud Tidak Tersedia',
        hint: 'Aktifkan MAINTENANCE_MODE=true di Railway (HTTP 503) atau putus internet, lalu uji pemulihan setelah aktif lagi.',
    },
];

// 21 titik landmark tangan netral yang valid untuk uji RTT + inferensi nyata POST /predict
const SAMPLE_LANDMARKS_21 = [
    { x: 0.5, y: 0.8, z: 0.0 },
    { x: 0.44, y: 0.74, z: -0.02 },
    { x: 0.4, y: 0.66, z: -0.03 },
    { x: 0.37, y: 0.59, z: -0.04 },
    { x: 0.35, y: 0.52, z: -0.05 },
    { x: 0.45, y: 0.56, z: -0.01 },
    { x: 0.44, y: 0.46, z: -0.02 },
    { x: 0.44, y: 0.39, z: -0.03 },
    { x: 0.44, y: 0.33, z: -0.03 },
    { x: 0.5, y: 0.54, z: -0.01 },
    { x: 0.5, y: 0.43, z: -0.02 },
    { x: 0.5, y: 0.36, z: -0.03 },
    { x: 0.5, y: 0.3, z: -0.03 },
    { x: 0.55, y: 0.56, z: -0.01 },
    { x: 0.56, y: 0.46, z: -0.02 },
    { x: 0.56, y: 0.39, z: -0.03 },
    { x: 0.56, y: 0.33, z: -0.03 },
    { x: 0.6, y: 0.6, z: -0.01 },
    { x: 0.62, y: 0.52, z: -0.02 },
    { x: 0.63, y: 0.46, z: -0.03 },
    { x: 0.64, y: 0.41, z: -0.03 },
];

interface RequestTrial {
    seq: number;
    ok: boolean;
    httpStatus: number;
    errorType: 'none' | 'timeout' | 'http_503' | 'network' | 'http_other';
    rttMs: number;
}

interface NetworkRunResult {
    id: string;
    scenarioId: NetworkScenarioId;
    scenarioTitle: string;
    networkLabel: string;
    rssiDbm: number | null;
    startedAt: string;
    totalRequests: number;
    successCount: number;
    timeoutCount: number;
    http503Count: number;
    otherErrorCount: number;
    meanRttMs: number | null;
    stdRttMs: number | null;
    p50RttMs: number | null;
    p95RttMs: number | null;
    maxRttMs: number | null;
    wilsonLowPct: number;
    wilsonHighPct: number;
    recovered: boolean | null;
    recoveryMs: number | null;
    trials: RequestTrial[];
}

const STORAGE_KEY = 'sibi_lab_network_runs_v1';

function wilson95(k: number, n: number): [number, number] {
    if (n <= 0) return [0, 0];
    const z = 1.959963984540054;
    const p = k / n;
    const denom = 1 + (z * z) / n;
    const center = (p + (z * z) / (2 * n)) / denom;
    const margin = (z * Math.sqrt((p * (1 - p) + (z * z) / (4 * n)) / n)) / denom;
    return [Math.max(0, (center - margin) * 100), Math.min(100, (center + margin) * 100)];
}

function percentile(sorted: number[], p: number): number | null {
    if (sorted.length === 0) return null;
    const idx = (p / 100) * (sorted.length - 1);
    const lo = Math.floor(idx);
    const hi = Math.ceil(idx);
    if (lo === hi) return sorted[lo];
    return sorted[lo] + (sorted[hi] - sorted[lo]) * (idx - lo);
}

function computeStats(rtts: number[]) {
    if (rtts.length === 0) {
        return { mean: null, std: null, p50: null, p95: null, max: null };
    }
    const sorted = [...rtts].sort((a, b) => a - b);
    const mean = sorted.reduce((acc, v) => acc + v, 0) / sorted.length;
    const variance =
        sorted.length > 1
            ? sorted.reduce((acc, v) => acc + (v - mean) ** 2, 0) / (sorted.length - 1)
            : 0;
    return {
        mean,
        std: Math.sqrt(variance),
        p50: percentile(sorted, 50),
        p95: percentile(sorted, 95),
        max: sorted[sorted.length - 1],
    };
}

export const NetworkConditionsPage: React.FC = () => {
    const iot = useIoTSensors();
    const [selectedScenario, setSelectedScenario] = useState<NetworkScenarioId>('wifi_kuat');
    const [networkLabel, setNetworkLabel] = useState('WiFi Utama');
    const [manualRssi, setManualRssi] = useState('');
    const [targetRequests, setTargetRequests] = useState<number>(30);
    const [running, setRunning] = useState(false);
    const [progress, setProgress] = useState(0);
    const [statusNote, setStatusNote] = useState<string | null>(null);
    const [results, setResults] = useState<NetworkRunResult[]>(() => {
        try {
            const raw = window.localStorage.getItem(STORAGE_KEY);
            return raw ? (JSON.parse(raw) as NetworkRunResult[]) : [];
        } catch {
            return [];
        }
    });

    const cancelRef = useRef(false);

    useEffect(() => {
        try {
            window.localStorage.setItem(STORAGE_KEY, JSON.stringify(results));
        } catch {
            // abaikan kuota storage
        }
    }, [results]);

    const currentDef = SCENARIOS.find((s) => s.id === selectedScenario) ?? SCENARIOS[0];

    const handleScenarioChange = (id: NetworkScenarioId) => {
        setSelectedScenario(id);
        if (id === 'wifi_kuat') setNetworkLabel('WiFi Kuat (dekat router)');
        else if (id === 'wifi_sedang') setNetworkLabel('WiFi Sedang (jarak menengah)');
        else if (id === 'wifi_lemah') setNetworkLabel('WiFi Lemah (jauh / tembok)');
        else if (id === 'jenis_jaringan') setNetworkLabel('Hotspot Seluler 4G');
        else setNetworkLabel('Cloud 503 / Offline');
    };

    const runTest = async () => {
        setRunning(true);
        cancelRef.current = false;
        setProgress(0);
        setStatusNote('Menyiapkan sesi uji...');

        let sid: string = crypto.randomUUID();
        try {
            const s = await startSessionApi();
            sid = s.session_id;
        } catch {
            // tetap lanjut dengan UUID lokal (penting untuk skenario 5 Cloud Tidak Tersedia)
        }

        const trials: RequestTrial[] = [];
        const okRtts: number[] = [];

        for (let i = 1; i <= targetRequests; i++) {
            if (cancelRef.current) break;
            setStatusNote(`Mengirim request ${i}/${targetRequests} ke ${API_BASE_URL}/predict ...`);

            const controller = new AbortController();
            const timer = window.setTimeout(() => controller.abort(), 5000);
            const t0 = performance.now();
            try {
                const res = await fetch(`${API_BASE_URL}/predict`, {
                    method: 'POST',
                    headers: { 'Content-Type': 'application/json' },
                    body: JSON.stringify({
                        session_id: sid,
                        landmarks: SAMPLE_LANDMARKS_21,
                    }),
                    signal: controller.signal,
                });
                const rttMs = performance.now() - t0;
                if (res.ok) {
                    trials.push({ seq: i, ok: true, httpStatus: res.status, errorType: 'none', rttMs });
                    okRtts.push(rttMs);
                } else {
                    trials.push({
                        seq: i,
                        ok: false,
                        httpStatus: res.status,
                        errorType: res.status === 503 ? 'http_503' : 'http_other',
                        rttMs,
                    });
                }
            } catch (err) {
                const rttMs = performance.now() - t0;
                const isAbort = err instanceof DOMException && err.name === 'AbortError';
                trials.push({
                    seq: i,
                    ok: false,
                    httpStatus: 0,
                    errorType: isAbort ? 'timeout' : 'network',
                    rttMs,
                });
            } finally {
                window.clearTimeout(timer);
            }

            setProgress(i);
            // Jeda ringan 120ms antar request agar tidak membanjiri 1 worker Uvicorn sekaligus
            if (i < targetRequests && !cancelRef.current) {
                await new Promise((r) => window.setTimeout(r, 120));
            }
        }

        if (trials.length > 0) {
            const successCount = trials.filter((t) => t.ok).length;
            const timeoutCount = trials.filter((t) => t.errorType === 'timeout').length;
            const http503Count = trials.filter((t) => t.errorType === 'http_503').length;
            const otherErrorCount = trials.length - successCount - timeoutCount - http503Count;
            const stats = computeStats(okRtts);
            const [wLo, wHi] = wilson95(successCount, trials.length);

            const parsedRssi =
                manualRssi.trim() !== '' && !Number.isNaN(Number(manualRssi))
                    ? Number(manualRssi)
                    : iot.rssiDbm;

            const runRes: NetworkRunResult = {
                id: crypto.randomUUID(),
                scenarioId: currentDef.id,
                scenarioTitle: `${currentDef.num}. ${currentDef.title}`,
                networkLabel: networkLabel.trim() || currentDef.title,
                rssiDbm: parsedRssi ?? null,
                startedAt: new Date().toISOString(),
                totalRequests: trials.length,
                successCount,
                timeoutCount,
                http503Count,
                otherErrorCount,
                meanRttMs: stats.mean,
                stdRttMs: stats.std,
                p50RttMs: stats.p50,
                p95RttMs: stats.p95,
                maxRttMs: stats.max,
                wilsonLowPct: wLo,
                wilsonHighPct: wHi,
                recovered: currentDef.id === 'cloud_mati' ? null : true,
                recoveryMs: null,
                trials,
            };

            setResults((prev) => [runRes, ...prev]);
            setStatusNote(
                `Selesai: ${successCount}/${trials.length} sukses${
                    stats.mean != null ? `, RTT rata-rata ${formatIdNumber(stats.mean)} ms` : ''
                }.`
            );
        } else {
            setStatusNote('Pengujian dibatalkan.');
        }

        setRunning(false);
    };

    const handleTestRecovery = async (runId: string) => {
        setStatusNote('Menguji pemulihan layanan cloud (GET /health)...');
        const t0 = performance.now();
        try {
            const res = await fetch(`${API_BASE_URL}/health`);
            const elapsed = performance.now() - t0;
            const ok = res.ok;
            setResults((prev) =>
                prev.map((r) =>
                    r.id === runId ? { ...r, recovered: ok, recoveryMs: ok ? elapsed : null } : r
                )
            );
            setStatusNote(
                ok
                    ? `Cloud pulih kembali (HTTP 200 dalam ${formatIdNumber(elapsed, 0)} ms).`
                    : `Cloud masih mengembalikan HTTP ${res.status}.`
            );
        } catch {
            setResults((prev) =>
                prev.map((r) => (r.id === runId ? { ...r, recovered: false, recoveryMs: null } : r))
            );
            setStatusNote('Cloud belum dapat dijangkau.');
        }
    };

    const handleExportSummary = () => {
        downloadCsv(
            'bab4_uji_jaringan_cloud_ringkasan.csv',
            [
                'Skenario',
                'Label Jaringan',
                'Waktu',
                'RSSI (dBm)',
                'Total Request',
                'Sukses',
                'Timeout',
                'HTTP 503',
                'Galat Lain',
                'Success Rate (%)',
                'Wilson 95% Low (%)',
                'Wilson 95% High (%)',
                'RTT Mean (ms)',
                'RTT SD (ms)',
                'RTT Median/p50 (ms)',
                'RTT p95 (ms)',
                'RTT Max (ms)',
                'Pemulihan',
                'Waktu Pulih (ms)',
            ],
            results.map((r) => [
                r.scenarioTitle,
                r.networkLabel,
                r.startedAt,
                r.rssiDbm ?? '',
                r.totalRequests,
                r.successCount,
                r.timeoutCount,
                r.http503Count,
                r.otherErrorCount,
                ((r.successCount / r.totalRequests) * 100).toFixed(2),
                r.wilsonLowPct.toFixed(2),
                r.wilsonHighPct.toFixed(2),
                r.meanRttMs != null ? r.meanRttMs.toFixed(2) : '',
                r.stdRttMs != null ? r.stdRttMs.toFixed(2) : '',
                r.p50RttMs != null ? r.p50RttMs.toFixed(2) : '',
                r.p95RttMs != null ? r.p95RttMs.toFixed(2) : '',
                r.maxRttMs != null ? r.maxRttMs.toFixed(2) : '',
                r.recovered == null ? 'Belum diuji' : r.recovered ? 'Pulih' : 'Gagal',
                r.recoveryMs != null ? r.recoveryMs.toFixed(0) : '',
            ])
        );
    };

    return (
        <LabLayout
            title="Uji Jaringan & Keandalan Cloud (Pengujian 1–5)"
            subtitle="Sinyal WiFi kuat, sedang, lemah, perbandingan jenis jaringan, dan cloud tidak tersedia (HTTP 503 + pemulihan)."
            esp32Online={iot.online}
            lastSeen={iot.lastSeenAt}
            onExportCsv={handleExportSummary}
            exportDisabled={results.length === 0}
        >
            <div className="space-y-4">
                {/* Panel Pengaturan Skenario 1-5 */}
                <div className="bg-white dark:bg-[#111113] rounded-xl border border-zinc-200 dark:border-zinc-800 p-4 space-y-4">
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2">
                        {SCENARIOS.map((s) => (
                            <button
                                key={s.id}
                                type="button"
                                disabled={running}
                                onClick={() => handleScenarioChange(s.id)}
                                className={`text-left p-3 rounded-lg border text-xs transition-colors cursor-pointer ${
                                    selectedScenario === s.id
                                        ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 border-zinc-900 dark:border-zinc-100'
                                        : 'bg-zinc-50 dark:bg-zinc-900/60 text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-zinc-800 hover:border-zinc-400'
                                }`}
                            >
                                <div className="font-semibold">
                                    {s.num}. {s.title}
                                </div>
                            </button>
                        ))}
                    </div>

                    <p className="text-xs text-zinc-500 dark:text-zinc-400">{currentDef.hint}</p>

                    <div className="grid grid-cols-1 sm:grid-cols-4 gap-3 items-end">
                        <div className="sm:col-span-2">
                            <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                                Label Kondisi / Jenis Jaringan
                            </label>
                            <input
                                type="text"
                                value={networkLabel}
                                onChange={(e) => setNetworkLabel(e.target.value)}
                                disabled={running}
                                placeholder="mis. WiFi Rumah / Hotspot Telkomsel 4G"
                                className="w-full px-3 py-1.5 rounded-lg text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700"
                            />
                        </div>

                        <div>
                            <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                                RSSI dBm (opsional{iot.rssiDbm != null ? `, ESP32: ${iot.rssiDbm}` : ''})
                            </label>
                            <input
                                type="number"
                                value={manualRssi}
                                onChange={(e) => setManualRssi(e.target.value)}
                                disabled={running}
                                placeholder={iot.rssiDbm != null ? String(iot.rssiDbm) : 'mis. -55'}
                                className="w-full px-3 py-1.5 rounded-lg text-xs font-mono bg-zinc-50 dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700"
                            />
                        </div>

                        <div>
                            <label className="block text-[11px] font-medium text-zinc-500 mb-1">
                                Jumlah Request
                            </label>
                            <select
                                value={targetRequests}
                                onChange={(e) => setTargetRequests(Number(e.target.value))}
                                disabled={running}
                                className="w-full px-3 py-1.5 rounded-lg text-xs font-mono bg-zinc-50 dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700"
                            >
                                <option value={10}>10 request (cepat)</option>
                                <option value={30}>30 request (rekomendasi)</option>
                                <option value={50}>50 request (lengkap)</option>
                            </select>
                        </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-3">
                        {!running ? (
                            <button
                                type="button"
                                onClick={runTest}
                                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
                            >
                                <Play className="w-3.5 h-3.5" />
                                Mulai Uji ({targetRequests} Request ke Cloud)
                            </button>
                        ) : (
                            <button
                                type="button"
                                onClick={() => {
                                    cancelRef.current = true;
                                }}
                                className="inline-flex items-center gap-2 px-4 py-2 rounded-lg text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white cursor-pointer"
                            >
                                <Square className="w-3.5 h-3.5" />
                                Hentikan ({progress}/{targetRequests})
                            </button>
                        )}

                        {statusNote && (
                            <span className="text-xs font-mono text-zinc-500 dark:text-zinc-400">
                                {statusNote}
                            </span>
                        )}
                    </div>
                </div>

                {/* Tabel Rekap Hasil Pengujian 1-5 */}
                <div className="bg-white dark:bg-[#111113] rounded-xl border border-zinc-200 dark:border-zinc-800 overflow-hidden">
                    <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800 flex items-center justify-between">
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                            Rekap Hasil Pengujian Jaringan &amp; Cloud ({results.length} sesi)
                        </h3>
                        {results.length > 0 && (
                            <button
                                type="button"
                                onClick={() => {
                                    if (window.confirm('Hapus seluruh riwayat hasil uji jaringan?')) {
                                        setResults([]);
                                    }
                                }}
                                className="text-[11px] text-rose-500 hover:underline cursor-pointer"
                            >
                                Hapus Semua
                            </button>
                        )}
                    </div>

                    <div className="overflow-x-auto">
                        <table className="w-full text-xs text-left">
                            <thead className="bg-zinc-50 dark:bg-zinc-900/60 text-zinc-500 uppercase text-[10px]">
                                <tr>
                                    <th className="px-3 py-2.5">Skenario &amp; Label</th>
                                    <th className="px-3 py-2.5 text-right">RSSI</th>
                                    <th className="px-3 py-2.5 text-right">Sukses</th>
                                    <th className="px-3 py-2.5 text-right">Success Rate (Wilson 95%)</th>
                                    <th className="px-3 py-2.5 text-right">Timeout / 503</th>
                                    <th className="px-3 py-2.5 text-right">RTT Mean ± SD</th>
                                    <th className="px-3 py-2.5 text-right">p50 / p95 (ms)</th>
                                    <th className="px-3 py-2.5">Pemulihan</th>
                                    <th className="px-3 py-2.5 text-right">Aksi</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 font-mono tabular-nums">
                                {results.length === 0 ? (
                                    <tr>
                                        <td
                                            colSpan={9}
                                            className="px-4 py-8 text-center font-sans text-zinc-500"
                                        >
                                            Belum ada data uji. Pilih salah satu dari 5 skenario di atas lalu klik <strong>Mulai Uji</strong>.
                                        </td>
                                    </tr>
                                ) : (
                                    results.map((r) => {
                                        const pct = (r.successCount / r.totalRequests) * 100;
                                        return (
                                            <tr key={r.id}>
                                                <td className="px-3 py-2.5 font-sans">
                                                    <div className="font-semibold text-zinc-900 dark:text-zinc-100">
                                                        {r.scenarioTitle}
                                                    </div>
                                                    <div className="text-[11px] text-zinc-500">
                                                        {r.networkLabel}
                                                    </div>
                                                </td>
                                                <td className="px-3 py-2.5 text-right">
                                                    {r.rssiDbm != null ? `${r.rssiDbm} dBm` : '-'}
                                                </td>
                                                <td className="px-3 py-2.5 text-right">
                                                    {r.successCount}/{r.totalRequests}
                                                </td>
                                                <td className="px-3 py-2.5 text-right">
                                                    {formatIdNumber(pct, 1)}%{' '}
                                                    <span className="text-[10px] text-zinc-500">
                                                        [{formatIdNumber(r.wilsonLowPct, 1)}–
                                                        {formatIdNumber(r.wilsonHighPct, 1)}%]
                                                    </span>
                                                </td>
                                                <td className="px-3 py-2.5 text-right">
                                                    {r.timeoutCount} / {r.http503Count}
                                                    {r.otherErrorCount > 0 ? ` (+${r.otherErrorCount})` : ''}
                                                </td>
                                                <td className="px-3 py-2.5 text-right">
                                                    {r.meanRttMs != null
                                                        ? `${formatIdNumber(r.meanRttMs, 1)} ± ${formatIdNumber(r.stdRttMs, 1)}`
                                                        : '-'}
                                                </td>
                                                <td className="px-3 py-2.5 text-right">
                                                    {r.p50RttMs != null
                                                        ? `${formatIdNumber(r.p50RttMs, 1)} / ${formatIdNumber(r.p95RttMs, 1)}`
                                                        : '-'}
                                                </td>
                                                <td className="px-3 py-2.5 font-sans">
                                                    {r.scenarioId === 'cloud_mati' ? (
                                                        r.recovered === true ? (
                                                            <span className="inline-flex items-center gap-1 text-emerald-500 text-[11px]">
                                                                <CheckCircle2 className="w-3.5 h-3.5" />
                                                                Pulih ({formatIdNumber(r.recoveryMs, 0)} ms)
                                                            </span>
                                                        ) : (
                                                            <button
                                                                type="button"
                                                                onClick={() => handleTestRecovery(r.id)}
                                                                className="inline-flex items-center gap-1 px-2 py-1 rounded bg-amber-500/15 text-amber-600 dark:text-amber-400 text-[11px] hover:bg-amber-500/25 cursor-pointer"
                                                            >
                                                                <RefreshCw className="w-3 h-3" />
                                                                Uji Pulih
                                                            </button>
                                                        )
                                                    ) : (
                                                        <span className="inline-flex items-center gap-1 text-zinc-400 text-[11px]">
                                                            {r.successCount === r.totalRequests ? (
                                                                <CheckCircle2 className="w-3.5 h-3.5 text-emerald-500" />
                                                            ) : (
                                                                <AlertTriangle className="w-3.5 h-3.5 text-amber-500" />
                                                            )}
                                                            Stabil
                                                        </span>
                                                    )}
                                                </td>
                                                <td className="px-3 py-2.5 text-right">
                                                    <button
                                                        type="button"
                                                        onClick={() =>
                                                            setResults((prev) =>
                                                                prev.filter((item) => item.id !== r.id)
                                                            )
                                                        }
                                                        title="Hapus baris ini"
                                                        className="p-1 text-zinc-400 hover:text-rose-500 cursor-pointer"
                                                    >
                                                        <Trash2 className="w-3.5 h-3.5" />
                                                    </button>
                                                </td>
                                            </tr>
                                        );
                                    })
                                )}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
        </LabLayout>
    );
};

export default NetworkConditionsPage;
