import React, { useState } from 'react';
import { Sliders, Copy, Check } from 'lucide-react';
import { LabLayout } from '../../components/lab/LabLayout';
import { useIoTSensors } from '../../hooks/useIoTSensors';
import {
    createExperimentRunApi,
    recordSensorSampleApi,
    computeLdrCalibrationApi,
    type LdrCalibrationResponse,
} from '../../services/labApi';

interface CalPointRow {
    label: string;
    luxPhone: string;
    adcRaw: number | null;
}

const INITIAL_POINTS: CalPointRow[] = [
    { label: 'Gelap (±28 lx)', luxPhone: '28', adcRaw: null },
    { label: 'Redup (±120 lx)', luxPhone: '120', adcRaw: null },
    { label: 'Ambang (±150 lx)', luxPhone: '150', adcRaw: null },
    { label: 'Cukup (±250 lx)', luxPhone: '250', adcRaw: null },
    { label: 'Terang (±460 lx)', luxPhone: '460', adcRaw: null },
];

export const LdrCalibrationPage: React.FC = () => {
    const iot = useIoTSensors();
    const [points, setPoints] = useState<CalPointRow[]>(INITIAL_POINTS);
    const [runId, setRunId] = useState<string | null>(null);
    const [result, setResult] = useState<LdrCalibrationResponse | null>(null);
    const [busyIdx, setBusyIdx] = useState<number | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);

    const handleCaptureAdc = async (idx: number) => {
        if (!iot.online) return;
        setBusyIdx(idx);
        setError(null);
        try {
            let activeRun = runId;
            if (!activeRun) {
                const created = await createExperimentRunApi(
                    'cahaya',
                    `Kalibrasi LDR ${new Date().toLocaleString('id-ID')}`
                );
                activeRun = created.id;
                setRunId(activeRun);
            }
            const clickedAt = new Date().toISOString();
            let sample: Record<string, unknown> | null = null;
            let lastErr = '';
            for (let attempt = 0; attempt < 5; attempt++) {
                await new Promise((r) => setTimeout(r, 1100));
                try {
                    sample = await recordSensorSampleApi(activeRun, {
                        kind: 'kalibrasi',
                        lux_phone: Number(points[idx].luxPhone),
                        clicked_at: clickedAt,
                    });
                    break;
                } catch (e) {
                    lastErr = e instanceof Error ? e.message : 'Gagal mengambil ADC';
                }
            }
            if (!sample || typeof sample.adc_raw !== 'number') {
                throw new Error(lastErr || 'Heartbeat ESP32 belum menyertakan adc_raw');
            }
            const adcVal = sample.adc_raw;
            setPoints((prev) => prev.map((p, i) => (i === idx ? { ...p, adcRaw: adcVal } : p)));
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal mengambil ADC');
        } finally {
            setBusyIdx(null);
        }
    };

    const handleCompute = async () => {
        setError(null);
        setResult(null);
        if (points.some((p) => p.adcRaw == null)) {
            setError('Ambil nilai ADC untuk kelima kondisi terlebih dahulu.');
            return;
        }
        try {
            const res = await computeLdrCalibrationApi(
                points.map((p) => ({ lux_phone: Number(p.luxPhone), adc_raw: Number(p.adcRaw) }))
            );
            setResult(res);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Kalibrasi ditolak');
        }
    };

    const handleCopy = () => {
        if (!result) return;
        navigator.clipboard.writeText(result.define_block);
        setCopied(true);
        setTimeout(() => setCopied(false), 1500);
    };

    return (
        <LabLayout
            title="Kalibrasi LDR 5 Titik"
            subtitle="Ukur lux dengan aplikasi lux meter ponsel, ambil ADC rata-rata 16 bacaan dari ESP32, lalu tempel #define ke iot/include/config.h."
            esp32Online={iot.online}
            lastSeen={iot.lastSeenAt}
        >
            <div className="space-y-4">
                {error && (
                    <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 text-xs text-red-700 dark:text-red-300">
                        {error}
                    </div>
                )}

                <div className="bg-white dark:bg-[#111113] rounded-xl border border-zinc-200 dark:border-zinc-800 overflow-hidden">
                    <table className="w-full text-xs text-left">
                        <thead className="bg-zinc-50 dark:bg-zinc-900/60 border-b border-zinc-200 dark:border-zinc-800 text-zinc-500">
                            <tr>
                                <th className="px-3 py-2">Kondisi</th>
                                <th className="px-3 py-2">Lux Ponsel (lx)</th>
                                <th className="px-3 py-2">ADC ESP32 (rata-rata 16)</th>
                                <th className="px-3 py-2">Aksi</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                            {points.map((p, idx) => (
                                <tr key={p.label}>
                                    <td className="px-3 py-2 font-medium">{p.label}</td>
                                    <td className="px-3 py-2">
                                        <input
                                            type="number"
                                            min={0}
                                            step={1}
                                            value={p.luxPhone}
                                            onChange={(e) =>
                                                setPoints((prev) =>
                                                    prev.map((row, i) =>
                                                        i === idx ? { ...row, luxPhone: e.target.value } : row
                                                    )
                                                )
                                            }
                                            className="w-24 px-2 py-1 rounded bg-zinc-50 dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700 font-mono"
                                        />
                                    </td>
                                    <td className="px-3 py-2 font-mono">
                                        {p.adcRaw != null ? p.adcRaw : 'belum ada data'}
                                    </td>
                                    <td className="px-3 py-2">
                                        <button
                                            type="button"
                                            disabled={!iot.online || busyIdx !== null}
                                            onClick={() => handleCaptureAdc(idx)}
                                            className="px-2.5 py-1 rounded-md bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 disabled:opacity-40 cursor-pointer"
                                        >
                                            {busyIdx === idx ? 'Mengambil...' : 'Ambil ADC'}
                                        </button>
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>

                <button
                    type="button"
                    onClick={handleCompute}
                    className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg text-xs font-medium bg-emerald-600 hover:bg-emerald-700 text-white cursor-pointer"
                >
                    <Sliders className="w-3.5 h-3.5" /> Hasilkan Blok #define config.h
                </button>

                {result && (
                    <div className="bg-zinc-950 text-emerald-300 p-4 rounded-xl border border-zinc-800 space-y-2">
                        <div className="flex items-center justify-between">
                            <span className="text-xs font-mono text-zinc-400">
                                Tempel ke iot/include/config.h:
                            </span>
                            <button
                                type="button"
                                onClick={handleCopy}
                                className="inline-flex items-center gap-1 px-2.5 py-1 rounded text-xs bg-zinc-800 text-zinc-100 hover:bg-zinc-700 cursor-pointer"
                            >
                                {copied ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
                                {copied ? 'Tersalin' : 'Salin'}
                            </button>
                        </div>
                        <pre className="text-xs font-mono overflow-x-auto">{result.define_block}</pre>
                    </div>
                )}
            </div>
        </LabLayout>
    );
};

export default LdrCalibrationPage;
