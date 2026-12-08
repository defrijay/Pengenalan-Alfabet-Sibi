import React, { useEffect, useState, useCallback } from 'react';
import { Camera, Plus } from 'lucide-react';
import { LabLayout } from '../../components/lab/LabLayout';
import { useIoTSensors } from '../../hooks/useIoTSensors';
import { useCamera } from '../../hooks/useCamera';
import { useMediaPipeHands } from '../../hooks/useMediaPipeHands';
import { useMode } from '../../contexts/ModeContext';
import { predictSignApi, startSessionApi } from '../../services/api';
import {
    createExperimentRunApi,
    listExperimentRunsApi,
    createPanduanSampleApi,
    listPanduanSamplesApi,
    getAmbangGridApi,
    formatIdNumber,
    downloadCsv,
    type ExperimentRunItem,
    type PanduanSampleItem,
    type AmbangGridResponse,
} from '../../services/labApi';

const DISTANCES = [15, 25, 35, 50, 75];
const LUX_LEVELS = ['460', '250', '120', '28'];
// 10 huruf pilihan tetap (seed=42)
const LETTERS_10 = ['A', 'C', 'E', 'H', 'L', 'M', 'O', 'R', 'S', 'Y'];

export const ThresholdGridPage: React.FC = () => {
    const iot = useIoTSensors();
    const { setActiveRunId } = useMode();
    const { videoRef, isCameraActive, toggleCamera } = useCamera();
    const { isHandInArea, activeLandmarksRef } = useMediaPipeHands({ isCameraActive, videoRef });

    const [runs, setRuns] = useState<ExperimentRunItem[]>([]);
    const [selectedRunId, setSelectedRunId] = useState('');
    const [selectedDist, setSelectedDist] = useState<number>(35);
    const [selectedLux, setSelectedLux] = useState<string>('250');
    const [samples, setSamples] = useState<PanduanSampleItem[]>([]);
    const [grid, setGrid] = useState<AmbangGridResponse | null>(null);
    const [sessionId, setSessionId] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const loadRuns = useCallback(async () => {
        try {
            const list = await listExperimentRunsApi('ambang');
            setRuns(list);
            if (!selectedRunId && list.length > 0) setSelectedRunId(list[0].id);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal memuat sesi');
        }
    }, [selectedRunId]);

    const loadData = useCallback(async (runId: string) => {
        if (!runId) return;
        try {
            const [sList, g] = await Promise.all([
                listPanduanSamplesApi(runId, 'ambang'),
                getAmbangGridApi(runId),
            ]);
            setSamples(sList);
            setGrid(g);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal memuat grid ambang');
        }
    }, []);

    useEffect(() => {
        loadRuns();
    }, [loadRuns]);

    useEffect(() => {
        setActiveRunId(selectedRunId || null);
        if (selectedRunId) loadData(selectedRunId);
    }, [selectedRunId, setActiveRunId, loadData]);

    const cellSamples = samples.filter(
        (s) => s.distance_ref_cm === selectedDist && s.lux_level === selectedLux
    );
    const takenLetters = new Set(cellSamples.map((s) => s.letter));
    const nextLetter = LETTERS_10.find((l) => !takenLetters.has(l)) ?? null;

    const handleCreateRun = async () => {
        setError(null);
        try {
            const created = await createExperimentRunApi(
                'ambang',
                `Karakterisasi Ambang 5x4 ${new Date().toLocaleString('id-ID')}`,
                'subjek-1',
                `letters=${LETTERS_10.join(',')}; modul pasif (kedua LED mati); MediaPipe 1x tanpa cascade`
            );
            setRuns((prev) => [created, ...prev]);
            setSelectedRunId(created.id);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal membuat sesi');
        }
    };

    const handleTakePhoto = async () => {
        if (!selectedRunId || !nextLetter || !isCameraActive) return;
        setBusy(true);
        setError(null);
        try {
            const landmarks = activeLandmarksRef.current;
            let detected = false;
            let predicted: string | null = null;
            let confidence: number | null = null;
            let translationId: number | null = null;

            if (landmarks && landmarks.length === 21) {
                detected = true;
                let sid = sessionId;
                if (!sid) {
                    const s = await startSessionApi();
                    sid = s.session_id;
                    setSessionId(sid);
                }
                const pred = await predictSignApi({ session_id: sid, landmarks });
                predicted = pred.predicted_class;
                confidence = pred.confidence;
                translationId = pred.translation_id;
            }

            await createPanduanSampleApi({
                run_id: selectedRunId,
                condition: 'ambang',
                letter: nextLetter,
                rep: 1,
                distance_ref_cm: selectedDist,
                lux_level: selectedLux,
                lux_ref: Number(selectedLux),
                detected,
                predicted,
                confidence,
                translation_id: translationId,
            });
            await loadData(selectedRunId);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal mencatat sampel ambang');
        } finally {
            setBusy(false);
        }
    };

    const handleExportCsv = () => {
        if (!grid) return;
        downloadCsv(
            `tabel_4_19_ambang_5x4_${selectedRunId.slice(0, 8)}.csv`,
            ['Jarak (cm)', 'Cahaya (lx)', 'Terdeteksi', 'n', 'Persen (%)', 'Wilson CI Bawah (%)', 'Wilson CI Atas (%)', 'Dalam Rentang Ideal'],
            grid.cells.map((c) => [
                c.distance_ref_cm,
                c.lux_level,
                c.detected,
                c.n,
                c.rate_pct != null ? formatIdNumber(c.rate_pct, 2) : 'belum ada data',
                c.ci_low != null ? formatIdNumber(c.ci_low, 2) : '-',
                c.ci_high != null ? formatIdNumber(c.ci_high, 2) : '-',
                c.in_ideal_range ? 'Ya' : 'Tidak',
            ])
        );
    };

    return (
        <LabLayout
            title="Karakterisasi Ambang 5×4 (Tabel 4.19)"
            subtitle="Modul pasif (LED indikator & bantu mati), 5 jarak × 4 cahaya, 10 huruf pilihan, MediaPipe SEKALI tanpa cascade."
            esp32Online={iot.online}
            lastSeen={iot.lastSeenAt}
            sessions={runs.map((r) => ({ id: r.id, label: r.label }))}
            selectedSessionId={selectedRunId}
            onSessionChange={setSelectedRunId}
            onExportCsv={handleExportCsv}
            exportDisabled={!grid || samples.length === 0}
        >
            <div className="space-y-4">
                <div className="flex flex-wrap items-center gap-2 bg-white dark:bg-[#111113] p-4 rounded-xl border border-zinc-200 dark:border-zinc-800">
                    <button
                        type="button"
                        onClick={handleCreateRun}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 cursor-pointer"
                    >
                        <Plus className="w-3.5 h-3.5" /> Sesi Baru
                    </button>
                    <button
                        type="button"
                        onClick={toggleCamera}
                        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 cursor-pointer"
                    >
                        <Camera className="w-3.5 h-3.5" /> {isCameraActive ? 'Matikan Kamera' : 'Nyalakan Kamera'}
                    </button>
                    <span className="text-xs font-mono px-2">
                        Sel aktif: <strong>{selectedDist} cm / ±{selectedLux} lx</strong>
                    </span>
                    <button
                        type="button"
                        disabled={!selectedRunId || !isCameraActive || !nextLetter || busy}
                        onClick={handleTakePhoto}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-40 cursor-pointer"
                    >
                        Ambil Foto {nextLetter ? `(Huruf ${nextLetter})` : '(Sel Lengkap)'}
                    </button>
                </div>

                {error && (
                    <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 text-xs text-red-700">
                        {error}
                    </div>
                )}

                {isCameraActive && (
                    <div className="max-w-md rounded-xl overflow-hidden border border-zinc-200 dark:border-zinc-800 bg-black">
                        <video ref={videoRef} autoPlay playsInline muted className="w-full aspect-video object-cover scale-x-[-1]" />
                        <div className="px-3 py-1.5 text-[11px] font-mono text-zinc-300 bg-zinc-900">
                            Tangan: {isHandInArea ? 'TERDETEKSI' : 'TIDAK TERDETEKSI'} | Sel: {cellSamples.length}/{LETTERS_10.length}
                        </div>
                    </div>
                )}

                {/* Heatmap 5 x 4 (klik sel untuk memilih) */}
                <div className="overflow-x-auto bg-white dark:bg-[#111113] rounded-xl border border-zinc-200 dark:border-zinc-800">
                    <table className="w-full text-xs text-center">
                        <thead className="bg-zinc-50 dark:bg-zinc-900/60 border-b border-zinc-200 dark:border-zinc-800 text-zinc-500">
                            <tr>
                                <th className="px-3 py-2 text-left">Jarak \ Cahaya</th>
                                {LUX_LEVELS.map((lx) => (
                                    <th key={lx} className="px-3 py-2">±{lx} lx</th>
                                ))}
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                            {DISTANCES.map((d) => (
                                <tr key={d}>
                                    <td className="px-3 py-2 font-mono font-semibold text-left">{d} cm</td>
                                    {LUX_LEVELS.map((lx) => {
                                        const cell = grid?.cells.find(
                                            (c) => c.distance_ref_cm === d && c.lux_level === lx
                                        );
                                        const active = selectedDist === d && selectedLux === lx;
                                        const rate = cell?.rate_pct;
                                        const bg =
                                            rate == null
                                                ? 'bg-zinc-50 dark:bg-zinc-900/40'
                                                : rate >= 80
                                                ? 'bg-emerald-100 dark:bg-emerald-950/50 text-emerald-900 dark:text-emerald-200'
                                                : rate >= 50
                                                ? 'bg-amber-100 dark:bg-amber-950/50 text-amber-900 dark:text-amber-200'
                                                : 'bg-red-100 dark:bg-red-950/50 text-red-900 dark:text-red-200';
                                        const tooltip =
                                            cell && cell.n > 0
                                                ? `Wilson 95% CI: ${formatIdNumber(cell.ci_low, 2)}% – ${formatIdNumber(cell.ci_high, 2)}%`
                                                : 'belum ada data';
                                        return (
                                            <td key={lx} className="p-1.5">
                                                <button
                                                    type="button"
                                                    title={tooltip}
                                                    onClick={() => {
                                                        setSelectedDist(d);
                                                        setSelectedLux(lx);
                                                    }}
                                                    className={`w-full px-2 py-2.5 rounded-lg font-mono text-xs border transition-colors cursor-pointer ${bg} ${
                                                        active ? 'ring-2 ring-zinc-900 dark:ring-zinc-100' : 'border-zinc-200 dark:border-zinc-800'
                                                    }`}
                                                >
                                                    {cell && cell.n > 0
                                                        ? `${cell.detected}/${cell.n} (${formatIdNumber(cell.rate_pct, 1)}%)`
                                                        : 'belum ada data'}
                                                </button>
                                            </td>
                                        );
                                    })}
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>

                {grid && (
                    <div className="text-xs text-zinc-600 dark:text-zinc-300 bg-white dark:bg-[#111113] p-3 rounded-xl border border-zinc-200 dark:border-zinc-800">
                        Rerata di dalam rentang (20–60 cm, &gt;= 150 lx):{' '}
                        <strong>
                            {grid.mean_in_range_pct != null ? `${formatIdNumber(grid.mean_in_range_pct, 2)}%` : 'belum ada data'}
                        </strong>{' '}
                        | Rerata di luar rentang:{' '}
                        <strong>
                            {grid.mean_out_range_pct != null ? `${formatIdNumber(grid.mean_out_range_pct, 2)}%` : 'belum ada data'}
                        </strong>
                    </div>
                )}
            </div>
        </LabLayout>
    );
};

export default ThresholdGridPage;
