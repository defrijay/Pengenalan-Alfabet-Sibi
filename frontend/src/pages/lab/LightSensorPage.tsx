import React, { useEffect, useState, useCallback } from 'react';
import { Plus, Sun } from 'lucide-react';
import { LabLayout } from '../../components/lab/LabLayout';
import { IncompleteDataBanner } from '../../components/lab/LabShared';
import { useIoTSensors } from '../../hooks/useIoTSensors';
import { useMode } from '../../contexts/ModeContext';
import {
    createExperimentRunApi,
    listExperimentRunsApi,
    recordSensorSampleApi,
    getLightSummaryApi,
    formatIdNumber,
    downloadCsv,
    type ExperimentRunItem,
    type LightSummaryResponse,
} from '../../services/labApi';

export const LightSensorPage: React.FC = () => {
    const iot = useIoTSensors();
    const { setActiveRunId } = useMode();

    const [runs, setRuns] = useState<ExperimentRunItem[]>([]);
    const [selectedRunId, setSelectedRunId] = useState('');
    const [summary, setSummary] = useState<LightSummaryResponse | null>(null);
    const [condition, setCondition] = useState<'Terang' | 'Redup' | 'Gelap'>('Terang');
    const [luxPhone, setLuxPhone] = useState<string>('460');
    const [busy, setBusy] = useState(false);
    const [error, setError] = useState<string | null>(null);

    const loadRuns = useCallback(async () => {
        try {
            const list = await listExperimentRunsApi('cahaya');
            setRuns(list);
            if (!selectedRunId && list.length > 0) setSelectedRunId(list[0].id);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal memuat sesi');
        }
    }, [selectedRunId]);

    const loadSummary = useCallback(async (runId: string) => {
        if (!runId) return;
        try {
            setSummary(await getLightSummaryApi(runId));
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal memuat ringkasan cahaya');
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
            const created = await createExperimentRunApi('cahaya', `Uji Cahaya ${new Date().toLocaleString('id-ID')}`);
            setRuns((prev) => [created, ...prev]);
            setSelectedRunId(created.id);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal membuat sesi');
        }
    };

    const handleCapture = async () => {
        if (!selectedRunId || !iot.online) return;
        const phoneVal = Number(luxPhone);
        if (Number.isNaN(phoneVal) || phoneVal < 0) {
            setError('Masukkan nilai lux ponsel yang valid.');
            return;
        }
        setBusy(true);
        setError(null);
        try {
            const clickedAt = new Date().toISOString();
            let ok = false;
            let lastErr = '';
            for (let attempt = 0; attempt < 5; attempt++) {
                await new Promise((r) => setTimeout(r, 1100));
                try {
                    await recordSensorSampleApi(selectedRunId, {
                        kind: 'cahaya',
                        condition,
                        lux_phone: phoneVal,
                        clicked_at: clickedAt,
                    });
                    ok = true;
                    break;
                } catch (e) {
                    lastErr = e instanceof Error ? e.message : 'Gagal mengambil sampel';
                }
            }
            if (!ok) throw new Error(lastErr);
            await loadSummary(selectedRunId);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal mencatat sampel cahaya');
        } finally {
            setBusy(false);
        }
    };

    const handleExportCsv = () => {
        if (!summary) return;
        downloadCsv(
            `tabel_4_10_sensor_cahaya_${selectedRunId.slice(0, 8)}.csv`,
            ['Kondisi', 'Lux Ponsel (lx)', 'Lux Terbaca ESP32 (lx)', 'Selisih Lux', 'Ambang (< 150 lx)', 'Status LED Bantu (ESP32)', 'Sesuai Ekspektasi?'],
            summary.rows.map((r) => [
                r.condition,
                formatIdNumber(r.lux_phone, 1),
                r.lux_esp32 != null ? formatIdNumber(r.lux_esp32, 1) : 'belum ada data',
                r.lux_diff != null ? formatIdNumber(r.lux_diff, 1) : '-',
                r.below_threshold_phone ? 'Di bawah ambang' : 'Di atas ambang',
                r.helper_led_status,
                r.is_matched == null ? 'belum ada data' : r.is_matched ? 'Sesuai' : 'Tidak Sesuai',
            ])
        );
    };

    return (
        <LabLayout
            title="Sensor Cahaya LDR & LED Bantu (Tabel 4.10)"
            subtitle="Kesesuaian LED bantu dinilai terhadap lux PONSEL (ambang < 150 lx). Catatan: lux dari LDR hanya perkiraan."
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
                    <select
                        value={condition}
                        onChange={(e) => setCondition(e.target.value as 'Terang' | 'Redup' | 'Gelap')}
                        className="px-2.5 py-1.5 rounded-lg text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700"
                    >
                        <option value="Terang">Terang</option>
                        <option value="Redup">Redup</option>
                        <option value="Gelap">Gelap</option>
                    </select>
                    <label className="inline-flex items-center gap-1.5 text-xs">
                        Lux Ponsel:
                        <input
                            type="number"
                            min={0}
                            step={1}
                            value={luxPhone}
                            onChange={(e) => setLuxPhone(e.target.value)}
                            className="w-24 px-2.5 py-1.5 rounded-lg text-xs font-mono bg-zinc-50 dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700"
                        />
                    </label>
                    <button
                        type="button"
                        disabled={!iot.online || !selectedRunId || busy}
                        onClick={handleCapture}
                        className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-40 cursor-pointer"
                    >
                        <Sun className="w-3.5 h-3.5" />
                        {busy ? 'Menunggu heartbeat...' : 'Ambil Pembacaan ESP32'}
                    </button>
                </div>

                {error && (
                    <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 text-xs text-red-700 dark:text-red-300">
                        {error}
                    </div>
                )}

                <p className="text-[11px] text-zinc-500 dark:text-zinc-400 italic">
                    Catatan: lux dari LDR hanya perkiraan. Evaluasi &ldquo;Sesuai Ekspektasi?&rdquo; dibandingkan terhadap lux meter ponsel.
                </p>

                {!summary || summary.rows.length === 0 ? (
                    <IncompleteDataBanner message="Belum ada data pengujian cahaya." />
                ) : (
                    <div className="overflow-x-auto bg-white dark:bg-[#111113] rounded-xl border border-zinc-200 dark:border-zinc-800">
                        <table className="w-full text-xs text-left">
                            <thead className="bg-zinc-50 dark:bg-zinc-900/60 border-b border-zinc-200 dark:border-zinc-800 text-zinc-500">
                                <tr>
                                    <th className="px-3 py-2">Kondisi</th>
                                    <th className="px-3 py-2">Lux Ponsel (lx)</th>
                                    <th className="px-3 py-2">Lux Terbaca ESP32 (lx)</th>
                                    <th className="px-3 py-2">Selisih Lux</th>
                                    <th className="px-3 py-2">Ambang (&lt; 150 lx)</th>
                                    <th className="px-3 py-2">Status LED Bantu (ESP32)</th>
                                    <th className="px-3 py-2">Sesuai Ekspektasi?</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                                {summary.rows.map((r) => (
                                    <tr key={r.sample_id}>
                                        <td className="px-3 py-2 font-medium">{r.condition}</td>
                                        <td className="px-3 py-2 font-mono">{formatIdNumber(r.lux_phone, 1)}</td>
                                        <td className="px-3 py-2 font-mono">
                                            {r.lux_esp32 != null ? formatIdNumber(r.lux_esp32, 1) : 'belum ada data'}
                                        </td>
                                        <td className="px-3 py-2 font-mono">
                                            {r.lux_diff != null ? formatIdNumber(r.lux_diff, 1) : '-'}
                                        </td>
                                        <td className="px-3 py-2">
                                            {r.below_threshold_phone ? 'Di bawah ambang' : 'Di atas ambang'}
                                        </td>
                                        <td className="px-3 py-2">{r.helper_led_status}</td>
                                        <td className="px-3 py-2">
                                            {r.is_matched == null
                                                ? 'belum ada data'
                                                : r.is_matched
                                                ? 'Sesuai'
                                                : 'Tidak Sesuai'}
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

export default LightSensorPage;
