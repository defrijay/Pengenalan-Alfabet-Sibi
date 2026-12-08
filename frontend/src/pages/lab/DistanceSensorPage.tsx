import React, { useEffect, useState, useCallback } from 'react';
import { Plus, Ruler } from 'lucide-react';
import { LabLayout } from '../../components/lab/LabLayout';
import { IncompleteDataBanner } from '../../components/lab/LabShared';
import { useIoTSensors } from '../../hooks/useIoTSensors';
import { useMode } from '../../contexts/ModeContext';
import {
    createExperimentRunApi,
    listExperimentRunsApi,
    recordSensorSampleApi,
    getDistanceSummaryApi,
    formatIdNumber,
    downloadCsv,
    type ExperimentRunItem,
    type DistanceSummaryResponse,
} from '../../services/labApi';

const PRESET_DISTANCES = [15, 25, 35, 50, 75];

export const DistanceSensorPage: React.FC = () => {
    const iot = useIoTSensors();
    const { setActiveRunId } = useMode();

    const [runs, setRuns] = useState<ExperimentRunItem[]>([]);
    const [selectedRunId, setSelectedRunId] = useState('');
    const [summary, setSummary] = useState<DistanceSummaryResponse | null>(null);
    const [actualCm, setActualCm] = useState<number>(35);
    const [busy, setBusy] = useState(false);
    const [progressText, setProgressText] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    const loadRuns = useCallback(async () => {
        try {
            const list = await listExperimentRunsApi('jarak');
            setRuns(list);
            if (!selectedRunId && list.length > 0) setSelectedRunId(list[0].id);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal memuat sesi');
        }
    }, [selectedRunId]);

    const loadSummary = useCallback(async (runId: string) => {
        if (!runId) return;
        try {
            setSummary(await getDistanceSummaryApi(runId));
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal memuat ringkasan jarak');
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
            const created = await createExperimentRunApi('jarak', `Uji Jarak ${new Date().toLocaleString('id-ID')}`);
            setRuns((prev) => [created, ...prev]);
            setSelectedRunId(created.id);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal membuat sesi');
        }
    };

    const handleTakeThreeReadings = async () => {
        if (!selectedRunId || !iot.online) return;
        setBusy(true);
        setError(null);
        try {
            for (let i = 1; i <= 3; i++) {
                setProgressText(`Mengambil pembacaan ${i} dari 3 untuk ${actualCm} cm...`);
                const clickedAt = new Date().toISOString();
                // Tunggu heartbeat ESP32 segar (minimal 1,2 detik antar pembacaan)
                let recorded = false;
                let lastErr = '';
                for (let attempt = 0; attempt < 5; attempt++) {
                    await new Promise((r) => setTimeout(r, 1100));
                    try {
                        await recordSensorSampleApi(selectedRunId, {
                            kind: 'jarak',
                            actual_distance_cm: actualCm,
                            clicked_at: clickedAt,
                        });
                        recorded = true;
                        break;
                    } catch (e) {
                        lastErr = e instanceof Error ? e.message : 'Gagal mencatat';
                    }
                }
                if (!recorded) throw new Error(lastErr || `Gagal mengambil pembacaan ke-${i}`);
            }
            await loadSummary(selectedRunId);
            setProgressText(null);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal mengambil 3 pembacaan');
            setProgressText(null);
        } finally {
            setBusy(false);
        }
    };

    const handleExportCsv = () => {
        if (!summary) return;
        downloadCsv(
            `tabel_4_9_sensor_jarak_${selectedRunId.slice(0, 8)}.csv`,
            ['Jarak Aktual (cm)', 'n Valid', 'Rerata Terbaca (cm)', 'Galat Mutlak (cm)', 'Galat (%)', 'Status Rentang 20-60 cm', 'LED Indikator (ESP32)'],
            summary.rows.map((r) => [
                formatIdNumber(r.actual_cm, 1),
                r.n_valid,
                r.mean_cm != null ? formatIdNumber(r.mean_cm, 2) : 'tidak ada gema',
                r.abs_error_cm != null ? formatIdNumber(r.abs_error_cm, 2) : '-',
                r.error_pct != null ? formatIdNumber(r.error_pct, 2) : '-',
                r.status_text,
                r.led_indicator_status,
            ])
        );
    };

    return (
        <LabLayout
            title="Sensor Jarak HC-SR04 (Tabel 4.9)"
            subtitle="3 pembacaan nyata berjarak >= 1 detik dari heartbeat ESP32 segar (<= 3 dtk)."
            esp32Online={iot.online}
            lastSeen={iot.lastSeenAt}
            sessions={runs.map((r) => ({ id: r.id, label: r.label }))}
            selectedSessionId={selectedRunId}
            onSessionChange={setSelectedRunId}
            onExportCsv={handleExportCsv}
            exportDisabled={!summary || summary.rows.length === 0}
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
                    {PRESET_DISTANCES.map((d) => (
                        <button
                            key={d}
                            type="button"
                            onClick={() => setActualCm(d)}
                            className={`px-2.5 py-1.5 rounded-lg text-xs font-mono border cursor-pointer ${
                                actualCm === d
                                    ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 border-zinc-900'
                                    : 'bg-zinc-50 dark:bg-zinc-900 border-zinc-200 dark:border-zinc-800'
                            }`}
                        >
                            {d} cm
                        </button>
                    ))}
                    <input
                        type="number"
                        min={1}
                        step={0.5}
                        value={actualCm}
                        onChange={(e) => setActualCm(Number(e.target.value))}
                        className="w-20 px-2.5 py-1.5 rounded-lg text-xs font-mono bg-zinc-50 dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700"
                    />
                    <button
                        type="button"
                        disabled={!iot.online || !selectedRunId || busy}
                        onClick={handleTakeThreeReadings}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-40 cursor-pointer"
                    >
                        <Ruler className="w-3.5 h-3.5" /> Ambil 3 Pembacaan
                    </button>
                </div>

                {progressText && (
                    <div className="p-3 rounded-lg bg-blue-50 dark:bg-blue-950/30 border border-blue-200 text-xs text-blue-800 dark:text-blue-200">
                        {progressText}
                    </div>
                )}
                {error && (
                    <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 text-xs text-red-700 dark:text-red-300">
                        {error}
                    </div>
                )}

                {!summary || summary.rows.length === 0 ? (
                    <IncompleteDataBanner message="Belum ada data pengujian jarak. Pilih jarak aktual (meteran) lalu tekan 'Ambil 3 Pembacaan'." />
                ) : (
                    <>
                        <div className="overflow-x-auto bg-white dark:bg-[#111113] rounded-xl border border-zinc-200 dark:border-zinc-800">
                            <table className="w-full text-xs text-left">
                                <thead className="bg-zinc-50 dark:bg-zinc-900/60 border-b border-zinc-200 dark:border-zinc-800 text-zinc-500">
                                    <tr>
                                        <th className="px-3 py-2">Jarak Aktual (cm)</th>
                                        <th className="px-3 py-2">Rerata Terbaca (cm)</th>
                                        <th className="px-3 py-2">Galat Mutlak (cm)</th>
                                        <th className="px-3 py-2">Galat (%)</th>
                                        <th className="px-3 py-2">Rentang 20-60 cm</th>
                                        <th className="px-3 py-2">LED Indikator (ESP32)</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                                    {summary.rows.map((r) => (
                                        <tr key={r.actual_cm}>
                                            <td className="px-3 py-2 font-mono">{formatIdNumber(r.actual_cm, 1)}</td>
                                            <td className="px-3 py-2 font-mono">
                                                {r.mean_cm != null ? formatIdNumber(r.mean_cm, 2) : 'tidak ada gema'}
                                            </td>
                                            <td className="px-3 py-2 font-mono">
                                                {r.abs_error_cm != null ? formatIdNumber(r.abs_error_cm, 2) : '-'}
                                            </td>
                                            <td className="px-3 py-2 font-mono">
                                                {r.error_pct != null ? `${formatIdNumber(r.error_pct, 2)}%` : '-'}
                                            </td>
                                            <td className="px-3 py-2">{r.status_text}</td>
                                            <td className="px-3 py-2">{r.led_indicator_status}</td>
                                        </tr>
                                    ))}
                                </tbody>
                            </table>
                        </div>
                        <div className="text-xs text-zinc-600 dark:text-zinc-300 bg-white dark:bg-[#111113] p-3 rounded-xl border border-zinc-200 dark:border-zinc-800">
                            Galat rata-rata:{' '}
                            <strong>
                                {summary.mean_abs_error_cm != null
                                    ? `${formatIdNumber(summary.mean_abs_error_cm, 2)} cm`
                                    : 'belum ada data'}
                            </strong>{' '}
                            (rentang:{' '}
                            {summary.min_abs_error_cm != null
                                ? `${formatIdNumber(summary.min_abs_error_cm, 2)} – ${formatIdNumber(summary.max_abs_error_cm, 2)} cm`
                                : '-'}
                            )
                        </div>
                    </>
                )}
            </div>
        </LabLayout>
    );
};

export default DistanceSensorPage;
