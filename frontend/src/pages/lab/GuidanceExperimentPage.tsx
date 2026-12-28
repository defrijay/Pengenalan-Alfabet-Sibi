import React, { useEffect, useState, useCallback, useMemo } from 'react';
import { Camera, Plus, Trash2 } from 'lucide-react';
import { LabLayout } from '../../components/lab/LabLayout';
import { GroupedBarChart } from '../../components/lab/LabCharts';
import { IncompleteDataBanner, ProgressBadge } from '../../components/lab/LabShared';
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
    deletePanduanSampleApi,
    getPanduanSummaryApi,
    formatIdNumber,
    downloadCsv,
    type ExperimentRunItem,
    type PanduanSampleItem,
    type PanduanSummaryResponse,
} from '../../services/labApi';

const LETTERS_24 = 'ABCDEFGHIKLMNOPQRSTUVWXY'.split('');
const SEED = 42;

function seededShuffle<T>(arr: T[], seed: number): T[] {
    const copy = [...arr];
    let s = seed >>> 0;
    for (let i = copy.length - 1; i > 0; i--) {
        s = (s * 1664525 + 1013904223) >>> 0;
        const j = s % (i + 1);
        [copy[i], copy[j]] = [copy[j], copy[i]];
    }
    return copy;
}

export const GuidanceExperimentPage: React.FC = () => {
    const iot = useIoTSensors();
    const { setActiveRunId } = useMode();
    const { videoRef, isCameraActive, toggleCamera } = useCamera();
    const { isHandInArea, activeLandmarksRef } = useMediaPipeHands({ isCameraActive, videoRef });

    const [runs, setRuns] = useState<ExperimentRunItem[]>([]);
    const [selectedRunId, setSelectedRunId] = useState('');
    const [condition, setCondition] = useState<'tanpa' | 'layar' | 'iot'>('tanpa');
    const [samples, setSamples] = useState<PanduanSampleItem[]>([]);
    const [activeGroupKey, setActiveGroupKey] = useState<string>('');
    const [, setSummary] = useState<PanduanSummaryResponse | null>(null);
    const [sessionId, setSessionId] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [warning, setWarning] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    const schedule = useMemo(() => {
        const items: { letter: string; rep: number }[] = [];
        for (let rep = 1; rep <= 5; rep++) {
            for (const letter of LETTERS_24) items.push({ letter, rep });
        }
        return seededShuffle(items, SEED);
    }, []);

    const loadRuns = useCallback(async () => {
        try {
            const list = await listExperimentRunsApi('panduan');
            setRuns(list);
            if (!selectedRunId && list.length > 0) setSelectedRunId(list[0].id);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal memuat sesi');
        }
    }, [selectedRunId]);

    const loadSamples = useCallback(async (runId: string) => {
        if (!runId) return;
        try {
            const list = await listPanduanSamplesApi(runId);
            setSamples(list);
            const cTanpa = list.filter((s) => s.condition === 'tanpa').length;
            const cLayar = list.filter((s) => s.condition === 'layar').length;
            const cIot = list.filter((s) => s.condition === 'iot').length;
            if (cTanpa === 120 && cLayar === 120 && cIot === 120) {
                setSummary(await getPanduanSummaryApi(runId));
            } else {
                setSummary(null);
            }
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal memuat sampel');
        }
    }, []);

    useEffect(() => {
        loadRuns();
    }, [loadRuns]);

    useEffect(() => {
        setActiveRunId(selectedRunId || null);
        if (selectedRunId) loadSamples(selectedRunId);
    }, [selectedRunId, setActiveRunId, loadSamples]);

    const condSamples = samples.filter((s) => s.condition === condition);
    const takenKeys = new Set(condSamples.map((s) => `${s.letter}-${s.rep}`));
    const nextItem = schedule.find((x) => !takenKeys.has(`${x.letter}-${x.rep}`)) ?? null;

    const handleCreateRun = async () => {
        setError(null);
        try {
            const created = await createExperimentRunApi(
                'panduan',
                `Eksperimen Panduan ${new Date().toLocaleString('id-ID')}`,
                'subjek-1',
                `seed=${SEED}; protokol=MediaPipe 1x tanpa cascade; redup <150 lx; LED IoT diaktifkan manual oleh operator`
            );
            setRuns((prev) => [created, ...prev]);
            setSelectedRunId(created.id);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal membuat sesi');
        }
    };

    const handleTakePhoto = async () => {
        if (!selectedRunId || !nextItem || !isCameraActive) return;
        setBusy(true);
        setError(null);
        setWarning(null);
        try {
            // MediaPipe Hands SEKALI tanpa cascade recovery (ambil landmark frame saat ini saja)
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

            const saved = await createPanduanSampleApi({
                run_id: selectedRunId,
                condition,
                letter: nextItem.letter,
                rep: nextItem.rep,
                detected,
                predicted,
                confidence,
                translation_id: translationId,
            });
            if (!saved.esp32_fresh) {
                setWarning('ESP32 offline/basi (> 3 dtk): jarak & lux disimpan sebagai null.');
            }
            await loadSamples(selectedRunId);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal menyimpan sampel');
        } finally {
            setBusy(false);
        }
    };

    const handleDeleteSample = async (id: number) => {
        if (!window.confirm('Hapus sampel ini dari slot (arsip tetap disimpan di experiment_samples)?')) return;
        try {
            await deletePanduanSampleApi(id);
            await loadSamples(selectedRunId);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal menghapus sampel');
        }
    };

    const handleExportCsv = () => {
        downloadCsv(
            `eksperimen_panduan_${selectedRunId.slice(0, 8)}.csv`,
            ['ID', 'Kondisi', 'Huruf', 'Ulangan', 'Terdeteksi', 'Prediksi', 'Confidence', 'Jarak ESP32 (cm)', 'Lux'],
            samples.map((s) => [
                s.id,
                s.condition,
                s.letter,
                s.rep,
                s.detected ? 'Ya' : 'Tidak',
                s.predicted ?? '-',
                s.confidence != null ? formatIdNumber(s.confidence * 100, 2) : '-',
                s.distance_sensor_cm != null ? formatIdNumber(s.distance_sensor_cm, 1) : '20-60',
                s.lux_ref != null ? formatIdNumber(s.lux_ref, 1) : 'null',
            ])
        );
    };

    const countBy = (c: 'tanpa' | 'layar' | 'iot') => samples.filter((s) => s.condition === c).length;

    const sessionSummaryRows = React.useMemo(() => {
        const groups = new Map<string, { key: string; label: string; n: number; det: number; ok: number; items: PanduanSampleItem[] }>();
        for (const s of samples) {
            const key = `${s.condition}::${s.lux_level || ''}`;
            const pretty = s.lux_level
                ? `${s.lux_level.replace('_', ' ')} (${s.condition === 'tanpa' ? 'Tanpa IoT' : 'Dengan IoT'})`
                : s.condition;
            const g = groups.get(key) || { key, label: pretty, n: 0, det: 0, ok: 0, items: [] };
            g.n += 1;
            if (s.detected) g.det += 1;
            if (s.detected && s.predicted && s.predicted.toUpperCase() === s.letter.toUpperCase()) g.ok += 1;
            g.items.push(s);
            groups.set(key, g);
        }
        return Array.from(groups.values());
    }, [samples]);

    const activeGroup = useMemo(() => {
        if (sessionSummaryRows.length === 0) return null;
        return sessionSummaryRows.find((g) => g.key === activeGroupKey) ?? sessionSummaryRows[0];
    }, [sessionSummaryRows, activeGroupKey]);

    return (
        <LabLayout
            title="1. Hasil Foto & Panduan IoT (Pengujian 1–6)"
            subtitle="Data pengujian 192 foto primer (K1–K6, K5b*, K6a*) tersimpan di database Railway."
            esp32Online={iot.online}
            lastSeen={iot.lastSeenAt}
            sessions={runs.map((r) => ({ id: r.id, label: r.label }))}
            selectedSessionId={selectedRunId}
            onSessionChange={setSelectedRunId}
            onExportCsv={handleExportCsv}
            exportDisabled={samples.length === 0}
        >
            <div className="space-y-4">
                <div className="flex flex-wrap items-center justify-between gap-2 bg-white dark:bg-[#111113] p-4 rounded-xl border border-zinc-200 dark:border-zinc-800">
                    <div className="flex flex-wrap items-center gap-2">
                        <button
                            type="button"
                            onClick={handleCreateRun}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 cursor-pointer"
                        >
                            <Plus className="w-3.5 h-3.5" /> Sesi Baru (seed={SEED})
                        </button>
                        <select
                            value={condition}
                            onChange={(e) => setCondition(e.target.value as 'tanpa' | 'layar' | 'iot')}
                            className="px-2.5 py-1.5 rounded-lg text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700"
                        >
                            <option value="tanpa">Tanpa Panduan ({countBy('tanpa')}/120)</option>
                            <option value="layar">Panduan Layar ({countBy('layar')}/120)</option>
                            <option value="iot">Panduan IoT ({countBy('iot')}/120)</option>
                        </select>
                        <button
                            type="button"
                            onClick={toggleCamera}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 cursor-pointer"
                        >
                            <Camera className="w-3.5 h-3.5" /> {isCameraActive ? 'Matikan Kamera' : 'Nyalakan Kamera'}
                        </button>
                        <button
                            type="button"
                            disabled={!selectedRunId || !isCameraActive || !nextItem || busy}
                            onClick={handleTakePhoto}
                            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-700 text-white disabled:opacity-40 cursor-pointer"
                        >
                            Ambil Foto {nextItem ? `(${nextItem.letter}, ul. ${nextItem.rep})` : '(Lengkap)'}
                        </button>
                    </div>
                    <ProgressBadge current={condSamples.length} target={120} label={condition} />
                </div>

                {/* Petunjuk sesuai kondisi aktif */}
                {condition === 'layar' && (
                    <div className="p-3 rounded-lg bg-blue-50 dark:bg-blue-950/30 border border-blue-200 text-xs text-blue-800 dark:text-blue-200">
                        <strong>Panduan Layar (LED fisik mati):</strong> Jarak ESP32:{' '}
                        {iot.distanceCm != null ? `${formatIdNumber(iot.distanceCm, 1)} cm` : 'belum ada data'} | Cahaya:{' '}
                        {iot.lux != null ? `${formatIdNumber(iot.lux, 0)} lx` : 'belum ada data'}.
                    </div>
                )}
                {condition === 'iot' && (
                    <div className="p-3 rounded-lg bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-200 text-xs text-emerald-800 dark:text-emerald-200">
                        <strong>Panduan IoT:</strong> Pastikan LED indikator jarak (GPIO26) dan LED bantu (GPIO25) aktif pada modul ESP32 (dicatat di notes sesi).
                    </div>
                )}

                {warning && (
                    <div className="p-3 rounded-lg bg-amber-50 dark:bg-amber-950/30 border border-amber-200 text-xs text-amber-800">
                        {warning}
                    </div>
                )}
                {error && (
                    <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 text-xs text-red-700">
                        {error}
                    </div>
                )}

                {isCameraActive && (
                    <div className="max-w-md rounded-xl overflow-hidden border border-zinc-200 dark:border-zinc-800 bg-black">
                        <video ref={videoRef} autoPlay playsInline muted className="w-full aspect-video object-cover scale-x-[-1]" />
                        <div className="px-3 py-1.5 text-[11px] font-mono text-zinc-300 bg-zinc-900">
                            Target: {nextItem ? `${nextItem.letter} (ulangan ${nextItem.rep})` : 'SELESAI'} | Tangan:{' '}
                            {isHandInArea ? 'TERDETEKSI' : 'TIDAK TERDETEKSI'}
                        </div>
                    </div>
                )}

                {sessionSummaryRows.length === 0 ? (
                    <IncompleteDataBanner
                        message="Belum ada data sampel foto pada sesi ini. Pilih sesi dari dropdown di kanan atas atau ambil foto baru."
                    />
                ) : (
                    <div className="space-y-4">
                        <GroupedBarChart
                            title="Grafik Perbandingan Tingkat Deteksi & Akurasi per Kondisi (RM3)"
                            subtitle="Perbandingan Detection Rate, Akurasi Total (End-to-End), dan Akurasi Terdeteksi (%)"
                            unit="%"
                            maxVal={100}
                            series={[
                                { key: 'dr', label: 'Deteksi (%)', color: '#3b82f6' },
                                { key: 'e2e', label: 'Akurasi Total (%)', color: '#10b981' },
                                { key: 'cond', label: 'Akurasi Terdeteksi (%)', color: '#f59e0b' },
                            ]}
                            data={sessionSummaryRows.map((c) => ({
                                label: c.label,
                                values: {
                                    dr: c.n > 0 ? (c.det / c.n) * 100 : 0,
                                    e2e: c.n > 0 ? (c.ok / c.n) * 100 : 0,
                                    cond: c.det > 0 ? (c.ok / c.det) * 100 : 0,
                                },
                            }))}
                        />
                        <div className="overflow-x-auto bg-white dark:bg-[#111113] rounded-xl border border-zinc-200 dark:border-zinc-800">
                            <div className="px-3 py-2 text-xs font-semibold border-b border-zinc-200 dark:border-zinc-800">
                                Ringkasan Hasil Kondisi Foto &amp; Panduan IoT (RM3)
                            </div>
                            <table className="w-full text-xs text-left">
                                <thead className="bg-zinc-50 dark:bg-zinc-900/60 text-zinc-500">
                                    <tr>
                                        <th className="px-3 py-2">Kondisi</th>
                                        <th className="px-3 py-2">n Foto</th>
                                        <th className="px-3 py-2">Terdeteksi</th>
                                        <th className="px-3 py-2">Tingkat Deteksi (%)</th>
                                        <th className="px-3 py-2">Benar</th>
                                        <th className="px-3 py-2">Akurasi Total (%)</th>
                                        <th className="px-3 py-2">Akurasi Terdeteksi (%)</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                                    {sessionSummaryRows.map((c) => {
                                        const dr = c.n > 0 ? (c.det / c.n) * 100 : 0;
                                        const e2e = c.n > 0 ? (c.ok / c.n) * 100 : 0;
                                        const condAcc = c.det > 0 ? (c.ok / c.det) * 100 : 0;
                                        return (
                                            <tr key={c.label}>
                                                <td className="px-3 py-2 font-medium capitalize">{c.label}</td>
                                                <td className="px-3 py-2 font-mono">{c.n}</td>
                                                <td className="px-3 py-2 font-mono">{c.det}</td>
                                                <td className="px-3 py-2 font-mono font-semibold">{formatIdNumber(dr, 2)}%</td>
                                                <td className="px-3 py-2 font-mono">{c.ok}</td>
                                                <td className="px-3 py-2 font-mono font-semibold">{formatIdNumber(e2e, 2)}%</td>
                                                <td className="px-3 py-2 font-mono">{formatIdNumber(condAcc, 2)}%</td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}

                {activeGroup && (
                    <div className="bg-white dark:bg-[#111113] rounded-xl border border-zinc-200 dark:border-zinc-800 overflow-hidden">
                        <div className="p-3 bg-zinc-50/70 dark:bg-zinc-900/50 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                                {sessionSummaryRows.map((grp, gIdx) => {
                                    const isActive = grp.key === activeGroup.key;
                                    return (
                                        <button
                                            key={grp.key}
                                            type="button"
                                            onClick={() => setActiveGroupKey(grp.key)}
                                            className={`px-3 py-1.5 rounded-lg text-xs font-medium capitalize transition cursor-pointer ${
                                                isActive
                                                    ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 shadow-xs'
                                                    : 'bg-white dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-100 dark:hover:bg-zinc-800'
                                            }`}
                                        >
                                            Grup {gIdx + 1}: {grp.label} ({grp.n})
                                        </button>
                                    );
                                })}
                            </div>
                            <select
                                aria-label="Pilih grup kondisi foto"
                                value={activeGroup.key}
                                onChange={(e) => setActiveGroupKey(e.target.value)}
                                className="px-2.5 py-1.5 rounded-lg text-xs bg-white dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 capitalize"
                            >
                                {sessionSummaryRows.map((grp, gIdx) => (
                                    <option key={grp.key} value={grp.key}>
                                        Grup {gIdx + 1}: {grp.label} ({grp.n} foto)
                                    </option>
                                ))}
                            </select>
                        </div>

                        <div className="px-4 py-2 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 text-xs">
                            <span className="font-semibold capitalize text-zinc-900 dark:text-zinc-100">
                                Detail Sampel: {activeGroup.label} ({activeGroup.n} foto)
                            </span>
                            <span className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                                <span className="px-2 py-0.5 rounded bg-blue-500/15 text-blue-500">
                                    Deteksi: {activeGroup.det}/{activeGroup.n} (
                                    {formatIdNumber(activeGroup.n > 0 ? (activeGroup.det / activeGroup.n) * 100 : 0, 2)}%)
                                </span>
                                <span className="px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-500">
                                    Benar: {activeGroup.ok}/{activeGroup.n} (
                                    {formatIdNumber(activeGroup.n > 0 ? (activeGroup.ok / activeGroup.n) * 100 : 0, 2)}%)
                                </span>
                            </span>
                        </div>

                        <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
                            <table className="w-full text-xs text-left">
                                <thead className="sticky top-0 z-10 bg-zinc-50 dark:bg-zinc-900 text-zinc-500 border-b border-zinc-200 dark:border-zinc-800">
                                    <tr>
                                        <th className="px-3 py-2">Huruf</th>
                                        <th className="px-3 py-2">Ul.</th>
                                        <th className="px-3 py-2">Terdeteksi</th>
                                        <th className="px-3 py-2">Prediksi</th>
                                        <th className="px-3 py-2">Status</th>
                                        <th className="px-3 py-2">Jarak / Kecerahan</th>
                                        <th className="px-3 py-2">Aksi</th>
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                                    {activeGroup.items.map((s) => {
                                        const isOk =
                                            s.detected &&
                                            s.predicted &&
                                            s.predicted.toUpperCase() === s.letter.toUpperCase();
                                        return (
                                            <tr key={s.id}>
                                                <td className="px-3 py-1.5 font-semibold">{s.letter}</td>
                                                <td className="px-3 py-1.5 font-mono">{s.rep}</td>
                                                <td className="px-3 py-1.5">{s.detected ? 'Ya' : 'Tidak'}</td>
                                                <td className="px-3 py-1.5 font-mono">{s.predicted ?? '-'}</td>
                                                <td className="px-3 py-1.5">
                                                    <span
                                                        className={`px-1.5 py-0.5 rounded text-[10px] font-medium ${
                                                            isOk
                                                                ? 'bg-emerald-500/15 text-emerald-500'
                                                                : 'bg-red-500/15 text-red-400'
                                                        }`}
                                                    >
                                                        {isOk ? 'Benar' : 'Salah'}
                                                    </span>
                                                </td>
                                                <td className="px-3 py-1.5 font-mono">
                                                    {s.distance_sensor_cm != null
                                                        ? `${formatIdNumber(s.distance_sensor_cm, 1)} cm`
                                                        : '20–60 cm'}{' '}
                                                    / {s.lux_ref != null ? `${formatIdNumber(s.lux_ref, 1)}/255` : '-'}
                                                </td>
                                                <td className="px-3 py-1.5">
                                                    <button
                                                        type="button"
                                                        onClick={() => handleDeleteSample(s.id)}
                                                        className="text-red-600 hover:underline inline-flex items-center gap-1 cursor-pointer"
                                                    >
                                                        <Trash2 className="w-3 h-3" /> Hapus
                                                    </button>
                                                </td>
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </div>
                )}
            </div>
        </LabLayout>
    );
};

export default GuidanceExperimentPage;
