import React, { useState, useEffect, useCallback } from 'react';
import { Play, RefreshCw } from 'lucide-react';
import { LabLayout } from '../../components/lab/LabLayout';
import { GroupedBarChart } from '../../components/lab/LabCharts';
import { useIoTSensors } from '../../hooks/useIoTSensors';
import { API_BASE_URL, LAB_TOKEN_STORAGE_KEY, startSessionApi } from '../../services/api';
import {
    getDiagMemoryApi,
    getDiagSampleLandmarksApi,
    postBenchmarkRunApi,
    formatIdNumber,
    downloadCsv,
} from '../../services/labApi';

interface SavedBenchmarkRow {
    id: number;
    route: string;
    n: number;
    mean_e2e_ms: number | null;
    p50_ms: number | null;
    p95_ms: number | null;
    mean_infer_ms: number | null;
    source: string;
    raw_csv_path: string | null;
    created_at: string;
}

const ROUTE_LABELS: Record<string, string> = {
    p7_wifi_kuat_laptop: 'Pengujian 7 — WiFi Kuat (Laptop → Cloud)',
    p8_wifi_sedang_laptop: 'Pengujian 8 — WiFi Sedang (Laptop → Cloud)',
    p9_wifi_lemah_laptop: 'Pengujian 9 — WiFi Lemah (Laptop → Cloud)',
    p10_hotspot_laptop: 'Pengujian 10 — Hotspot Ponsel (Laptop → Cloud)',
    p7_wifi_kuat_esp32: 'Pengujian 7 — WiFi Kuat (ESP32 Fisik + Motor Getar)',
    p8_wifi_sedang_esp32: 'Pengujian 8 — WiFi Sedang (ESP32 Fisik + Motor Getar)',
    p9_wifi_lemah_esp32: 'Pengujian 9 — WiFi Lemah (ESP32 Fisik + Motor Getar)',
    p10_hotspot_esp32: 'Pengujian 10 — Hotspot Ponsel (ESP32 Fisik + Motor Getar)',
};

interface ConcurrencyRow {
    concurrency: number;
    totalRequests: number;
    throughput: number;
    p50Ms: number;
    p95Ms: number;
    errorRatePct: number;
}

function pct(sorted: number[], p: number): number {
    if (sorted.length === 0) return 0;
    const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
    return sorted[idx];
}

export const CloudBenchmarkPage: React.FC = () => {
    const iot = useIoTSensors();
    const [running, setRunning] = useState(false);
    const [loadingSaved, setLoadingSaved] = useState(true);
    const [savedRuns, setSavedRuns] = useState<SavedBenchmarkRow[]>([]);
    const [status, setStatus] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    const loadSavedRuns = useCallback(async () => {
        setLoadingSaved(true);
        try {
            const token = typeof window !== 'undefined' ? window.sessionStorage.getItem(LAB_TOKEN_STORAGE_KEY) : null;
            const res = await fetch(`${API_BASE_URL}/experiments/benchmark-runs`, {
                headers: token ? { 'X-Lab-Token': token } : {},
            });
            if (res.ok) {
                const data = (await res.json()) as SavedBenchmarkRow[];
                setSavedRuns(data);
            }
        } catch {
            // abaikan bila backend belum selesai deploy
        } finally {
            setLoadingSaved(false);
        }
    }, []);

    useEffect(() => {
        loadSavedRuns();
    }, [loadSavedRuns]);

    const [idleMemMb, setIdleMemMb] = useState<number | null>(null);
    const [peakMemMb, setPeakMemMb] = useState<number | null>(null);
    const [singleStats, setSingleStats] = useState<{
        n: number;
        meanE2e: number;
        p50: number;
        p95: number;
        meanInfer: number;
        p5Infer: number;
        p95Infer: number;
    } | null>(null);
    const [tiers, setTiers] = useState<ConcurrencyRow[]>([]);

    const timedPredict = async (sessionId: string, landmarks: { x: number; y: number; z: number }[]) => {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 15000);
        const t0 = performance.now();
        try {
            const res = await fetch(`${API_BASE_URL}/predict`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({ session_id: sessionId, landmarks }),
                signal: controller.signal,
            });
            const ms = performance.now() - t0;
            if (!res.ok) return { ok: false, ms, inferMs: null, memMb: null };
            const data = await res.json();
            return {
                ok: true,
                ms,
                inferMs: typeof data.inference_ms === 'number' ? data.inference_ms : null,
                memMb: typeof data.server_memory_mb === 'number' ? data.server_memory_mb : null,
            };
        } catch {
            return { ok: false, ms: performance.now() - t0, inferMs: null, memMb: null };
        } finally {
            clearTimeout(timer);
        }
    };

    const runCloudBenchmark = async () => {
        setRunning(true);
        setError(null);
        try {
            setStatus('Mengukur memori idle nyata (GET /diag/memory)...');
            const memBefore = await getDiagMemoryApi();
            setIdleMemMb(memBefore.rss_mb);

            setStatus('Memuat 24 huruf landmark nyata (GET /diag/sample-landmarks)...');
            const samples = await getDiagSampleLandmarksApi();
            const letters = Object.keys(samples).sort();
            const sess = await startSessionApi();

            // 5 warm-up dibuang
            setStatus('Warm-up 5 request (dibuang)...');
            for (let w = 0; w < 5; w++) {
                await timedPredict(sess.session_id, samples[letters[w % letters.length]]);
            }

            // Tabel 4.13: 120 request tunggal berurutan (24 huruf x 5 ulangan)
            const singleMs: number[] = [];
            const inferMs: number[] = [];
            let maxMem = memBefore.rss_mb;
            let count = 0;
            for (let rep = 0; rep < 5; rep++) {
                for (const letter of letters) {
                    count++;
                    if (count % 10 === 0) setStatus(`Permintaan tunggal ${count}/120...`);
                    const r = await timedPredict(sess.session_id, samples[letter]);
                    if (r.ok) {
                        singleMs.push(r.ms);
                        if (r.inferMs != null) inferMs.push(r.inferMs);
                        if (r.memMb != null && r.memMb > maxMem) maxMem = r.memMb;
                    }
                }
            }
            const sortedSingle = [...singleMs].sort((a, b) => a - b);
            const sortedInfer = [...inferMs].sort((a, b) => a - b);
            const singleSummary = {
                n: singleMs.length,
                meanE2e: singleMs.reduce((a, b) => a + b, 0) / Math.max(1, singleMs.length),
                p50: pct(sortedSingle, 50),
                p95: pct(sortedSingle, 95),
                meanInfer: inferMs.reduce((a, b) => a + b, 0) / Math.max(1, inferMs.length),
                p5Infer: pct(sortedInfer, 5),
                p95Infer: pct(sortedInfer, 95),
            };
            setSingleStats(singleSummary);

            await postBenchmarkRunApi({
                route: 'cloud',
                n: singleSummary.n,
                mean_e2e_ms: Number(singleSummary.meanE2e.toFixed(2)),
                p50_ms: Number(singleSummary.p50.toFixed(2)),
                p95_ms: Number(singleSummary.p95.toFixed(2)),
                mean_infer_ms: Number(singleSummary.meanInfer.toFixed(2)),
                p5_infer_ms: Number(singleSummary.p5Infer.toFixed(2)),
                p95_infer_ms: Number(singleSummary.p95Infer.toFixed(2)),
                source: 'browser',
                raw_csv_path: 'diukur dari browser',
            });

            // Tabel 4.14: Konkurensi 1/10/50 = 30/100/150 request (timeout 15 dtk)
            const tierSpec = [
                { concurrency: 1, totalRequests: 30 },
                { concurrency: 10, totalRequests: 100 },
                { concurrency: 50, totalRequests: 150 },
            ];
            const tierOut: ConcurrencyRow[] = [];
            for (const t of tierSpec) {
                setStatus(`Konkurensi ${t.concurrency} (${t.totalRequests} request)...`);
                const lats: number[] = [];
                let failures = 0;
                const tStart = performance.now();
                for (let i = 0; i < t.totalRequests; i += t.concurrency) {
                    const batch = Math.min(t.concurrency, t.totalRequests - i);
                    const proms = Array.from({ length: batch }, (_, k) => {
                        const letter = letters[(i + k) % letters.length];
                        return timedPredict(sess.session_id, samples[letter]);
                    });
                    const resBatch = await Promise.all(proms);
                    for (const r of resBatch) {
                        if (r.ok) {
                            lats.push(r.ms);
                            if (r.memMb != null && r.memMb > maxMem) maxMem = r.memMb;
                        } else {
                            failures++;
                        }
                    }
                }
                const durSec = (performance.now() - tStart) / 1000;
                const sLats = [...lats].sort((a, b) => a - b);
                tierOut.push({
                    concurrency: t.concurrency,
                    totalRequests: t.totalRequests,
                    throughput: durSec > 0 ? t.totalRequests / durSec : 0,
                    p50Ms: pct(sLats, 50),
                    p95Ms: pct(sLats, 95),
                    errorRatePct: (failures / t.totalRequests) * 100,
                });
                await postBenchmarkRunApi({
                    route: `cloud-c${t.concurrency}`,
                    n: t.totalRequests,
                    mean_e2e_ms: lats.length > 0 ? Number((lats.reduce((a, b) => a + b, 0) / lats.length).toFixed(2)) : null,
                    p50_ms: Number(pct(sLats, 50).toFixed(2)),
                    p95_ms: Number(pct(sLats, 95).toFixed(2)),
                    source: 'browser',
                    raw_csv_path: 'diukur dari browser',
                });
            }
            setTiers(tierOut);
            setPeakMemMb(maxMem);
            setStatus('Selesai (tersimpan ke benchmark_runs dengan label "diukur dari browser").');
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal menjalankan benchmark cloud');
            setStatus(null);
        } finally {
            setRunning(false);
        }
    };

    const handleExportCsv = () => {
        downloadCsv(
            'tabel_4_13_uji_jaringan_cloud.csv',
            ['Pengujian', 'Sumber', 'n', 'Rerata (ms)', 'P50 (ms)', 'P95 (ms)', 'Inferensi (ms)', 'Keputusan (<=2000ms)'],
            savedRuns.map((r) => [
                ROUTE_LABELS[r.route] || r.route,
                r.source,
                r.n,
                r.mean_e2e_ms != null ? formatIdNumber(r.mean_e2e_ms, 2) : '-',
                r.p50_ms != null ? formatIdNumber(r.p50_ms, 2) : '-',
                r.p95_ms != null ? formatIdNumber(r.p95_ms, 2) : '-',
                r.mean_infer_ms != null ? formatIdNumber(r.mean_infer_ms, 2) : '-',
                r.p95_ms != null && r.p95_ms <= 2000 ? 'Lulus' : 'Interaktif',
            ])
        );
    };

    return (
        <LabLayout
            title="2. Uji Jaringan & Cloud (Pengujian 7–10)"
            subtitle="Rekap hasil pengujian jaringan nyata (Tabel 4.13 jalur Laptop & Tabel 4.13b jalur ESP32 Fisik) tersimpan di database Railway."
            esp32Online={iot.online}
            lastSeen={iot.lastSeenAt}
            onExportCsv={handleExportCsv}
            exportDisabled={savedRuns.length === 0}
        >
            <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-3 bg-white dark:bg-[#111113] p-4 rounded-xl border border-zinc-200 dark:border-zinc-800">
                    <button
                        type="button"
                        onClick={loadSavedRuns}
                        disabled={loadingSaved}
                        className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-medium bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 cursor-pointer"
                    >
                        <RefreshCw className={`w-3.5 h-3.5 ${loadingSaved ? 'animate-spin' : ''}`} />
                        Muat Ulang Data DB ({savedRuns.length})
                    </button>
                    <button
                        type="button"
                        disabled={running}
                        onClick={runCloudBenchmark}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-40 cursor-pointer"
                    >
                        <Play className="w-3.5 h-3.5" />
                        {running ? 'Menjalankan Benchmark...' : 'Jalankan Benchmark Baru'}
                    </button>
                    <span className="text-xs text-zinc-500">
                        Memori idle: <strong>{idleMemMb != null ? `${formatIdNumber(idleMemMb, 2)} MB` : '-'}</strong> | Puncak:{' '}
                        <strong>{peakMemMb != null ? `${formatIdNumber(peakMemMb, 2)} MB` : '-'}</strong>
                    </span>
                </div>

                {savedRuns.length > 0 && (
                    <>
                        <GroupedBarChart
                            title="Grafik Latensi Rerata vs P95 per Kondisi Jaringan (Pengujian 7–10)"
                            subtitle="Perbandingan jalur Laptop vs ESP32 Fisik terhadap ambang real-time 2000 ms"
                            unit="ms"
                            threshold={{ value: 2000, label: 'Ambang 2000 ms', color: '#ef4444' }}
                            series={[
                                { key: 'mean', label: 'Rerata (ms)', color: '#3b82f6' },
                                { key: 'p95', label: 'P95 (ms)', color: '#f59e0b' },
                            ]}
                            data={savedRuns.map((r) => ({
                                label: r.route
                                    .replace('p7_wifi_kuat_', 'P7 Kuat ')
                                    .replace('p8_wifi_sedang_', 'P8 Sedang ')
                                    .replace('p9_wifi_lemah_', 'P9 Lemah ')
                                    .replace('p10_hotspot_', 'P10 Hotspot ')
                                    .replace('laptop', '(PC)')
                                    .replace('esp32', '(ESP32)'),
                                values: {
                                    mean: r.mean_e2e_ms ?? 0,
                                    p95: r.p95_ms ?? 0,
                                },
                            }))}
                        />
                        <div className="overflow-x-auto bg-white dark:bg-[#111113] rounded-xl border border-zinc-200 dark:border-zinc-800">
                        <div className="px-3 py-2 text-xs font-semibold border-b border-zinc-200 dark:border-zinc-800">
                            Rekap Hasil Pengujian 7–10 di Database Railway (Tabel 4.13 &amp; 4.13b)
                        </div>
                        <table className="w-full text-xs text-left">
                            <thead className="bg-zinc-50 dark:bg-zinc-900/60 border-b border-zinc-200 dark:border-zinc-800 text-zinc-500">
                                <tr>
                                    <th className="px-3 py-2">Pengujian</th>
                                    <th className="px-3 py-2">Sumber</th>
                                    <th className="px-3 py-2">n</th>
                                    <th className="px-3 py-2">Rerata (ms)</th>
                                    <th className="px-3 py-2">P95 (ms)</th>
                                    <th className="px-3 py-2">Inferensi (ms)</th>
                                    <th className="px-3 py-2">Kategori</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                                {savedRuns.map((r) => {
                                    const pass = r.p95_ms != null && r.p95_ms <= 2000;
                                    return (
                                        <tr key={r.id}>
                                            <td className="px-3 py-2 font-medium">{ROUTE_LABELS[r.route] || r.route}</td>
                                            <td className="px-3 py-2 font-mono uppercase">{r.source}</td>
                                            <td className="px-3 py-2 font-mono">{r.n}</td>
                                            <td className="px-3 py-2 font-mono">{r.mean_e2e_ms != null ? formatIdNumber(r.mean_e2e_ms, 2) : '-'}</td>
                                            <td className="px-3 py-2 font-mono font-semibold">{r.p95_ms != null ? formatIdNumber(r.p95_ms, 2) : '-'}</td>
                                            <td className="px-3 py-2 font-mono">{r.mean_infer_ms != null ? formatIdNumber(r.mean_infer_ms, 2) : '-'}</td>
                                            <td className="px-3 py-2">
                                                <span className={`px-2 py-0.5 rounded text-[11px] font-medium ${pass ? 'bg-emerald-500/15 text-emerald-400' : 'bg-amber-500/15 text-amber-400'}`}>
                                                    {pass ? 'Lulus (<=2000ms)' : 'Interaktif'}
                                                </span>
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                    </>
                )}

                {status && (
                    <div className="p-3 rounded-lg bg-blue-50 dark:bg-blue-950/30 border border-blue-200 text-xs text-blue-800 dark:text-blue-200">
                        {status}
                    </div>
                )}
                {error && (
                    <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 text-xs text-red-700">
                        {error}
                    </div>
                )}

                {singleStats && (
                    <div className="bg-white dark:bg-[#111113] p-4 rounded-xl border border-zinc-200 dark:border-zinc-800 text-xs space-y-1">
                        <div className="font-semibold">Tabel 4.13 — Permintaan Tunggal (n = {singleStats.n}, diukur dari browser)</div>
                        <p className="font-mono">
                            Rerata RTT: {formatIdNumber(singleStats.meanE2e, 2)} ms | P50: {formatIdNumber(singleStats.p50, 2)} ms | P95: {formatIdNumber(singleStats.p95, 2)} ms | Inferensi S-GCN: {formatIdNumber(singleStats.meanInfer, 2)} ms ({Math.round(singleStats.p5Infer)}–{Math.round(singleStats.p95Infer)} ms)
                        </p>
                    </div>
                )}

                {tiers.length > 0 && (
                    <div className="overflow-x-auto bg-white dark:bg-[#111113] rounded-xl border border-zinc-200 dark:border-zinc-800">
                        <table className="w-full text-xs text-left">
                            <thead className="bg-zinc-50 dark:bg-zinc-900/60 border-b border-zinc-200 dark:border-zinc-800 text-zinc-500">
                                <tr>
                                    <th className="px-3 py-2">Konkurensi</th>
                                    <th className="px-3 py-2">Total Request</th>
                                    <th className="px-3 py-2">Throughput (req/s)</th>
                                    <th className="px-3 py-2">P50 (ms)</th>
                                    <th className="px-3 py-2">P95 (ms)</th>
                                    <th className="px-3 py-2">Error Rate (%)</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                                {tiers.map((r) => (
                                    <tr key={r.concurrency}>
                                        <td className="px-3 py-2 font-semibold">{r.concurrency}</td>
                                        <td className="px-3 py-2 font-mono">{r.totalRequests}</td>
                                        <td className="px-3 py-2 font-mono">{formatIdNumber(r.throughput, 2)}</td>
                                        <td className="px-3 py-2 font-mono">{formatIdNumber(r.p50Ms, 2)}</td>
                                        <td className="px-3 py-2 font-mono">{formatIdNumber(r.p95Ms, 2)}</td>
                                        <td className="px-3 py-2 font-mono">{formatIdNumber(r.errorRatePct, 2)}%</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </LabLayout>
    );
};

export default CloudBenchmarkPage;
