import React, { useState, useEffect, useCallback } from 'react';
import { Camera, Upload, Play, Plus } from 'lucide-react';
import { LabLayout } from '../../components/lab/LabLayout';
import { ProgressBadge } from '../../components/lab/LabShared';
import { useIoTSensors } from '../../hooks/useIoTSensors';
import { useCamera } from '../../hooks/useCamera';
import { useMediaPipeHands } from '../../hooks/useMediaPipeHands';
import { useMode } from '../../contexts/ModeContext';
import { API_BASE_URL, startSessionApi } from '../../services/api';
import {
    createExperimentRunApi,
    listExperimentRunsApi,
    postDiagEchoApi,
    recordPayloadSampleApi,
    getPayloadSummaryApi,
    formatIdNumber,
    downloadCsv,
    type ExperimentRunItem,
    type PayloadSummaryRow,
} from '../../services/labApi';

export const PayloadPage: React.FC = () => {
    const iot = useIoTSensors();
    const { setActiveRunId } = useMode();
    const { videoRef, isCameraActive, toggleCamera } = useCamera();
    const { isHandInArea, activeLandmarksRef } = useMediaPipeHands({ isCameraActive, videoRef });

    const [runs, setRuns] = useState<ExperimentRunItem[]>([]);
    const [selectedRunId, setSelectedRunId] = useState('');
    const [throughputMbps, setThroughputMbps] = useState<number | null>(null);
    const [rows, setRows] = useState<PayloadSummaryRow[]>([]);
    const [sampleCount, setSampleCount] = useState(0);
    const [sessionId, setSessionId] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const loadRuns = useCallback(async () => {
        try {
            const list = await listExperimentRunsApi('payload');
            setRuns(list);
            if (!selectedRunId && list.length > 0) setSelectedRunId(list[0].id);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal memuat sesi payload');
        }
    }, [selectedRunId]);

    const loadSummary = useCallback(async (runId: string, mbps: number) => {
        if (!runId) return;
        try {
            const res = await getPayloadSummaryApi(runId, mbps);
            setRows(res.rows);
            setSampleCount(res.n);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal memuat ringkasan payload');
        }
    }, []);

    useEffect(() => {
        loadRuns();
    }, [loadRuns]);

    useEffect(() => {
        setActiveRunId(selectedRunId || null);
        if (selectedRunId) loadSummary(selectedRunId, throughputMbps ?? 0);
    }, [selectedRunId, throughputMbps, setActiveRunId, loadSummary]);

    const handleCreateRun = async () => {
        setError(null);
        try {
            const created = await createExperimentRunApi('payload', `Uji Payload ${new Date().toLocaleString('id-ID')}`);
            setRuns((prev) => [created, ...prev]);
            setSelectedRunId(created.id);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal membuat sesi');
        }
    };

    const handleMeasureUpload = async () => {
        setBusy(true);
        setError(null);
        try {
            const oneMb = new Blob([new Uint8Array(1024 * 1024)]);
            const speeds: number[] = [];
            for (let i = 0; i < 3; i++) {
                const t0 = performance.now();
                const res = await postDiagEchoApi(oneMb);
                const sec = (performance.now() - t0) / 1000;
                if (sec > 0) speeds.push((res.received_bytes * 8) / (sec * 1_000_000));
            }
            const avg = speeds.reduce((a, b) => a + b, 0) / speeds.length;
            setThroughputMbps(avg);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal mengukur throughput unggah');
        } finally {
            setBusy(false);
        }
    };

    const handleCaptureSample = async () => {
        if (!selectedRunId) {
            setError('Buat atau pilih sesi eksperimen payload terlebih dahulu.');
            return;
        }
        if (!videoRef.current || !activeLandmarksRef.current) {
            setError('Nyalakan kamera dan pastikan tangan terdeteksi.');
            return;
        }
        setBusy(true);
        setError(null);
        try {
            let sid = sessionId;
            if (!sid) {
                const s = await startSessionApi();
                sid = s.session_id;
                setSessionId(sid);
            }
            // Tangkap frame 720p -> JPEG Q=0.80 di browser saja (TIDAK disimpan di server)
            const canvas = document.createElement('canvas');
            canvas.width = 1280;
            canvas.height = 720;
            const ctx = canvas.getContext('2d');
            if (!ctx) throw new Error('Canvas tidak tersedia');
            ctx.drawImage(videoRef.current, 0, 0, 1280, 720);
            const jpegBlob = await new Promise<Blob | null>((resolve) =>
                canvas.toBlob(resolve, 'image/jpeg', 0.8)
            );
            if (!jpegBlob) throw new Error('Gagal encode JPEG');

            const bodyStr = JSON.stringify({
                session_id: sid,
                landmarks: activeLandmarksRef.current,
            });
            const reqByteLen = new TextEncoder().encode(bodyStr).length;
            const res = await fetch(`${API_BASE_URL}/predict`, {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: bodyStr,
            });
            const respText = await res.text();
            const respByteLen = new TextEncoder().encode(respText).length;
            let translationId: number | null = null;
            try {
                const parsed = JSON.parse(respText);
                if (typeof parsed.translation_id === 'number') translationId = parsed.translation_id;
            } catch {
                // abaikan
            }

            await recordPayloadSampleApi(selectedRunId, {
                req_bytes: reqByteLen,
                resp_bytes: respByteLen,
                jpeg_bytes: jpegBlob.size,
                translation_id: translationId,
            });
            await loadSummary(selectedRunId, throughputMbps ?? 0);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal mengambil sampel payload');
        } finally {
            setBusy(false);
        }
    };

    const handleExportCsv = () => {
        downloadCsv(
            `tabel_4_15_ukuran_payload_${selectedRunId.slice(0, 8)}.csv`,
            ['Data', 'n', 'Rerata (byte)', 'Minimum (byte)', 'Maksimum (byte)', 'Rasio terhadap JSON', 'Estimasi Waktu Kirim (ms)'],
            rows.map((r) => [
                r.data,
                r.n,
                r.mean_bytes != null ? formatIdNumber(r.mean_bytes, 2) : 'belum ada data',
                r.min_bytes ?? 'belum ada data',
                r.max_bytes ?? 'belum ada data',
                r.ratio_to_json != null ? formatIdNumber(r.ratio_to_json, 2) : '-',
                r.est_tx_ms != null ? formatIdNumber(r.est_tx_ms, 2) : 'belum ada data',
            ])
        );
    };

    return (
        <LabLayout
            title="Ukuran Payload & Efisiensi Transmisi (Tabel 4.15)"
            subtitle="Perbandingan body JSON 21 landmark vs foto JPEG 720p (Q=0,80) pada frame yang sama. Hanya ukuran byte dicatat di DB; foto tidak disimpan."
            esp32Online={iot.online}
            lastSeen={iot.lastSeenAt}
            sessions={runs.map((r) => ({ id: r.id, label: r.label }))}
            selectedSessionId={selectedRunId}
            onSessionChange={setSelectedRunId}
            onExportCsv={handleExportCsv}
            exportDisabled={sampleCount === 0}
        >
            <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-[#111113] p-4 rounded-xl border border-zinc-200 dark:border-zinc-800">
                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            type="button"
                            onClick={handleCreateRun}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 cursor-pointer"
                        >
                            <Plus className="w-3.5 h-3.5" /> Sesi Baru
                        </button>
                        <button
                            type="button"
                            disabled={busy}
                            onClick={handleMeasureUpload}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 disabled:opacity-40 cursor-pointer"
                        >
                            <Upload className="w-3.5 h-3.5" /> Ukur Throughput Unggah (1 MB × 3)
                        </button>
                        <button
                            type="button"
                            onClick={toggleCamera}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 cursor-pointer"
                        >
                            <Camera className="w-3.5 h-3.5" /> {isCameraActive ? 'Matikan Kamera' : 'Nyalakan Kamera'}
                        </button>
                        <button
                            type="button"
                            disabled={!selectedRunId || !isCameraActive || !isHandInArea || busy}
                            onClick={handleCaptureSample}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-40 cursor-pointer"
                        >
                            <Play className="w-3.5 h-3.5" /> Ambil 1 Sampel (JPEG + JSON)
                        </button>
                    </div>
                    <ProgressBadge current={sampleCount} target={120} label="Sampel" />
                </div>

                <div className="text-xs text-zinc-600 dark:text-zinc-400">
                    Throughput unggah terukur:{' '}
                    <strong>{throughputMbps != null ? `${formatIdNumber(throughputMbps, 2)} Mbps` : 'belum ada data'}</strong>
                </div>

                {error && (
                    <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 text-xs text-red-700">
                        {error}
                    </div>
                )}

                {isCameraActive && (
                    <div className="max-w-md rounded-xl overflow-hidden border border-zinc-200 dark:border-zinc-800 bg-black">
                        <video ref={videoRef} autoPlay playsInline muted className="w-full aspect-video object-cover scale-x-[-1]" />
                    </div>
                )}

                <div className="overflow-x-auto bg-white dark:bg-[#111113] rounded-xl border border-zinc-200 dark:border-zinc-800">
                    <table className="w-full text-xs text-left">
                        <thead className="bg-zinc-50 dark:bg-zinc-900/60 border-b border-zinc-200 dark:border-zinc-800 text-zinc-500">
                            <tr>
                                <th className="px-3 py-2">Data</th>
                                <th className="px-3 py-2">n</th>
                                <th className="px-3 py-2">Rerata (byte)</th>
                                <th className="px-3 py-2">Minimum (byte)</th>
                                <th className="px-3 py-2">Maksimum (byte)</th>
                                <th className="px-3 py-2">Rasio vs JSON</th>
                                <th className="px-3 py-2">Estimasi Kirim (ms)</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                            {rows.map((r) => (
                                <tr key={r.data}>
                                    <td className="px-3 py-2 font-medium">{r.data}</td>
                                    <td className="px-3 py-2 font-mono">{r.n}</td>
                                    <td className="px-3 py-2 font-mono">{formatIdNumber(r.mean_bytes, 2)}</td>
                                    <td className="px-3 py-2 font-mono">{r.min_bytes != null ? r.min_bytes.toLocaleString('id-ID') : 'belum ada data'}</td>
                                    <td className="px-3 py-2 font-mono">{r.max_bytes != null ? r.max_bytes.toLocaleString('id-ID') : 'belum ada data'}</td>
                                    <td className="px-3 py-2 font-mono">{r.ratio_to_json != null ? `${formatIdNumber(r.ratio_to_json, 2)}×` : '-'}</td>
                                    <td className="px-3 py-2 font-mono">{formatIdNumber(r.est_tx_ms, 2)}</td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>

                <p className="text-[11px] text-zinc-500 dark:text-zinc-400">
                    Pernyataan privasi: layanan backend tidak menyimpan koordinat landmark maupun citra wajah/tangan (sesuai skema <code>models.py</code>; hanya label huruf, confidence, dan metrik ukuran byte yang dicatat).
                </p>
            </div>
        </LabLayout>
    );
};

export default PayloadPage;
