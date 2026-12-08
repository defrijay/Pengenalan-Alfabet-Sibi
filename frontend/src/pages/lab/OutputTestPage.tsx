import React, { useEffect, useState, useCallback } from 'react';
import { Play, RotateCcw, Camera, Plus } from 'lucide-react';
import { LabLayout } from '../../components/lab/LabLayout';
import { IncompleteDataBanner, ProgressBadge } from '../../components/lab/LabShared';
import { useIoTSensors } from '../../hooks/useIoTSensors';
import { useCamera } from '../../hooks/useCamera';
import { useMediaPipeHands } from '../../hooks/useMediaPipeHands';
import { useMode } from '../../contexts/ModeContext';
import { predictSignApi, startSessionApi } from '../../services/api';
import {
    createExperimentRunApi,
    listExperimentRunsApi,
    linkOutputTargetApi,
    getOutputSummaryApi,
    formatIdNumber,
    downloadCsv,
    type ExperimentRunItem,
    type OutputSummaryResponse,
} from '../../services/labApi';

const LETTERS_24 = 'ABCDEFGHIKLMNOPQRSTUVWXY'.split('');

export const OutputTestPage: React.FC = () => {
    const iot = useIoTSensors();
    const { setActiveRunId } = useMode();
    const { videoRef, isCameraActive, toggleCamera } = useCamera();
    const { isHandInArea, activeLandmarksRef } = useMediaPipeHands({ isCameraActive, videoRef });

    const [runs, setRuns] = useState<ExperimentRunItem[]>([]);
    const [selectedRunId, setSelectedRunId] = useState('');
    const [summary, setSummary] = useState<OutputSummaryResponse | null>(null);
    const [targetLetter, setTargetLetter] = useState('A');
    const [sessionId, setSessionId] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [statusMsg, setStatusMsg] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    const loadRuns = useCallback(async () => {
        try {
            const list = await listExperimentRunsApi('output');
            setRuns(list);
            if (!selectedRunId && list.length > 0) {
                setSelectedRunId(list[0].id);
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal memuat sesi');
        }
    }, [selectedRunId]);

    const loadSummary = useCallback(async (runId: string) => {
        if (!runId) return;
        try {
            const res = await getOutputSummaryApi(runId);
            setSummary(res);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal memuat ringkasan');
        }
    }, []);

    useEffect(() => {
        loadRuns();
    }, [loadRuns]);

    useEffect(() => {
        setActiveRunId(selectedRunId || null);
        if (selectedRunId) loadSummary(selectedRunId);
    }, [selectedRunId, setActiveRunId, loadSummary]);

    const handleCreateRun = async () => {
        setError(null);
        try {
            const label = `Uji Output ${new Date().toLocaleString('id-ID')}`;
            const created = await createExperimentRunApi('output', label);
            setRuns((prev) => [created, ...prev]);
            setSelectedRunId(created.id);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal membuat sesi');
        }
    };

    const handleRunLetter = async (letterToTest: string) => {
        if (!selectedRunId) {
            setError('Buat atau pilih sesi eksperimen terlebih dahulu.');
            return;
        }
        if (!iot.online) {
            setError('ESP32 offline. Nyalakan modul ESP32 sebelum menguji.');
            return;
        }
        if (!activeLandmarksRef.current) {
            setError('Tangan belum terdeteksi di kamera. Nyalakan kamera dan bentuk isyarat.');
            return;
        }

        setBusy(true);
        setError(null);
        setStatusMsg(`Mengirim prediksi huruf ${letterToTest} dan menunggu laporan ESP32 (maks 5 dtk)...`);
        try {
            let sid = sessionId;
            if (!sid) {
                const s = await startSessionApi();
                sid = s.session_id;
                setSessionId(sid);
            }
            const pred = await predictSignApi({
                session_id: sid,
                landmarks: activeLandmarksRef.current,
            });
            await linkOutputTargetApi(selectedRunId, letterToTest, pred.translation_id);

            // Polling laporan ESP32 hingga 5 detik
            let latestSummary: OutputSummaryResponse | null = null;
            for (let i = 0; i < 5; i++) {
                await new Promise((r) => setTimeout(r, 1000));
                latestSummary = await getOutputSummaryApi(selectedRunId);
                const row = latestSummary.rows.find((x) => x.letter === letterToTest);
                if (row?.reported_pattern) break;
            }
            if (latestSummary) setSummary(latestSummary);

            const idx = LETTERS_24.indexOf(letterToTest);
            if (idx >= 0 && idx + 1 < LETTERS_24.length) {
                setTargetLetter(LETTERS_24[idx + 1]);
            }
            setStatusMsg(null);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal menjalankan uji huruf');
            setStatusMsg(null);
        } finally {
            setBusy(false);
        }
    };

    const handleExportCsv = () => {
        if (!summary) return;
        downloadCsv(
            `tabel_4_8_uji_output_${selectedRunId.slice(0, 8)}.csv`,
            ['No.', 'Huruf Uji', 'Huruf Prediksi', 'Confidence (%)', 'Pola Getar Motor', 'Sesuai?', 'Status'],
            summary.rows.map((r) => [
                r.no,
                r.letter,
                r.predicted_letter ?? 'belum ada data',
                r.confidence != null ? formatIdNumber(r.confidence * 100, 2) : 'belum ada data',
                r.reported_pattern ?? r.status,
                r.is_matched == null ? 'belum ada data' : r.is_matched ? 'Sesuai' : 'Tidak Sesuai',
                r.status,
            ])
        );
    };

    return (
        <LabLayout
            title="Uji Output 24 Huruf (Tabel 4.8)"
            subtitle="Kesesuaian pola getar motor ESP32 nyata (Pendek >= 70%, Panjang < 70%)."
            esp32Online={iot.online}
            lastSeen={iot.lastSeenAt}
            sessions={runs.map((r) => ({ id: r.id, label: r.label }))}
            selectedSessionId={selectedRunId}
            onSessionChange={setSelectedRunId}
            onExportCsv={handleExportCsv}
            exportDisabled={!summary || summary.completed_count === 0}
        >
            <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-[#111113] p-4 rounded-xl border border-zinc-200 dark:border-zinc-800">
                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            type="button"
                            onClick={handleCreateRun}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-200 cursor-pointer"
                        >
                            <Plus className="w-3.5 h-3.5" /> Sesi Baru
                        </button>
                        <button
                            type="button"
                            onClick={toggleCamera}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 cursor-pointer"
                        >
                            <Camera className="w-3.5 h-3.5" />
                            {isCameraActive ? 'Matikan Kamera' : 'Nyalakan Kamera'}
                        </button>
                        <select
                            value={targetLetter}
                            onChange={(e) => setTargetLetter(e.target.value)}
                            className="px-2.5 py-1.5 rounded-lg text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700"
                        >
                            {LETTERS_24.map((l) => (
                                <option key={l} value={l}>
                                    Huruf {l}
                                </option>
                            ))}
                        </select>
                        <button
                            type="button"
                            disabled={!iot.online || !selectedRunId || busy}
                            onClick={() => handleRunLetter(targetLetter)}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-40 cursor-pointer"
                        >
                            <Play className="w-3.5 h-3.5" />
                            Uji Huruf {targetLetter}
                        </button>
                    </div>
                    {summary && (
                        <ProgressBadge
                            current={summary.matched_count}
                            target={summary.target_total}
                            label="Sesuai"
                        />
                    )}
                </div>

                {!iot.online && (
                    <IncompleteDataBanner message="ESP32 offline — tombol uji dinonaktifkan. Hubungkan ESP32 terlebih dahulu." />
                )}
                {statusMsg && (
                    <div className="p-3 rounded-lg bg-blue-50 dark:bg-blue-950/30 border border-blue-200 text-xs text-blue-800 dark:text-blue-200">
                        {statusMsg}
                    </div>
                )}
                {error && (
                    <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 text-xs text-red-700 dark:text-red-300">
                        {error}
                    </div>
                )}

                {isCameraActive && (
                    <div className="max-w-md rounded-xl overflow-hidden border border-zinc-200 dark:border-zinc-800 bg-black">
                        <video ref={videoRef} autoPlay playsInline muted className="w-full aspect-video object-cover scale-x-[-1]" />
                        <div className="px-3 py-1.5 text-[11px] font-mono text-zinc-300 bg-zinc-900">
                            Status tangan: {isHandInArea ? 'TERDETEKSI' : 'BELUM TERDETEKSI'}
                        </div>
                    </div>
                )}

                {summary && (
                    <div className="overflow-x-auto bg-white dark:bg-[#111113] rounded-xl border border-zinc-200 dark:border-zinc-800">
                        <table className="w-full text-xs text-left">
                            <thead className="bg-zinc-50 dark:bg-zinc-900/60 border-b border-zinc-200 dark:border-zinc-800 text-zinc-500">
                                <tr>
                                    <th className="px-3 py-2">No.</th>
                                    <th className="px-3 py-2">Huruf Uji</th>
                                    <th className="px-3 py-2">Huruf Prediksi</th>
                                    <th className="px-3 py-2">Confidence (%)</th>
                                    <th className="px-3 py-2">Pola Getar Motor</th>
                                    <th className="px-3 py-2">Sesuai?</th>
                                    <th className="px-3 py-2">Aksi</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                                {summary.rows.map((r) => (
                                    <tr key={r.letter}>
                                        <td className="px-3 py-2 font-mono">{r.no}</td>
                                        <td className="px-3 py-2 font-semibold">{r.letter}</td>
                                        <td className="px-3 py-2">{r.predicted_letter ?? 'belum ada data'}</td>
                                        <td className="px-3 py-2 font-mono">
                                            {r.confidence != null
                                                ? `${formatIdNumber(r.confidence * 100, 2)}%`
                                                : 'belum ada data'}
                                        </td>
                                        <td className="px-3 py-2">{r.reported_pattern ?? r.status}</td>
                                        <td className="px-3 py-2">
                                            {r.is_matched == null
                                                ? r.status
                                                : r.is_matched
                                                ? 'Sesuai'
                                                : 'Tidak Sesuai'}
                                        </td>
                                        <td className="px-3 py-2">
                                            <button
                                                type="button"
                                                disabled={!iot.online || busy}
                                                onClick={() => handleRunLetter(r.letter)}
                                                className="inline-flex items-center gap-1 px-2 py-1 rounded text-[11px] bg-zinc-100 dark:bg-zinc-800 hover:bg-zinc-200 disabled:opacity-40 cursor-pointer"
                                            >
                                                <RotateCcw className="w-3 h-3" /> Ulangi
                                            </button>
                                        </td>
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

export default OutputTestPage;
