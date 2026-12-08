import React, { useEffect, useState, useCallback } from 'react';
import { RefreshCw } from 'lucide-react';
import { LabLayout } from '../../components/lab/LabLayout';
import { IncompleteDataBanner } from '../../components/lab/LabShared';
import { useIoTSensors } from '../../hooks/useIoTSensors';
import {
    getLatencySummaryApi,
    formatIdNumber,
    downloadCsv,
    type LatencySummaryResponse,
} from '../../services/labApi';

const COMP_LABELS: [string, string][] = [
    ['t_koneksi', 'T_koneksi (t1 - t0)'],
    ['t_jaringan', 'T_jaringan ((t2 - t1) - T_infer)'],
    ['t_infer', 'T_infer (inference_ms server)'],
    ['t_aktuasi', 'T_aktuasi (t3 - t2)'],
    ['t_total', 'T_total (t3 - t0)'],
];

export const LatencyPage: React.FC = () => {
    const iot = useIoTSensors();
    const [cloud, setCloud] = useState<LatencySummaryResponse | null>(null);
    const [lokal, setLokal] = useState<LatencySummaryResponse | null>(null);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const [c, l] = await Promise.all([
                getLatencySummaryApi('cloud', 5),
                getLatencySummaryApi('lokal', 5),
            ]);
            setCloud(c);
            setLokal(l);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal memuat ringkasan latensi');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        load();
    }, [load]);

    const handleExportCsv = () => {
        downloadCsv(
            `tabel_4_12_dekomposisi_latensi.csv`,
            [
                'Komponen',
                'Cloud Mean (ms)',
                'Cloud P50 (ms)',
                'Cloud P95 (ms)',
                'Cloud Kontribusi (%)',
                'Lokal Mean (ms)',
                'Lokal P50 (ms)',
                'Lokal P95 (ms)',
                'Lokal Kontribusi (%)',
            ],
            COMP_LABELS.map(([key, label]) => {
                const c = cloud?.components[key];
                const l = lokal?.components[key];
                return [
                    label,
                    c?.mean != null ? formatIdNumber(c.mean, 2) : 'belum ada data',
                    c?.p50 != null ? formatIdNumber(c.p50, 2) : 'belum ada data',
                    c?.p95 != null ? formatIdNumber(c.p95, 2) : 'belum ada data',
                    c?.contribution_pct != null ? formatIdNumber(c.contribution_pct, 2) : '-',
                    l?.mean != null ? formatIdNumber(l.mean, 2) : 'belum ada data',
                    l?.p50 != null ? formatIdNumber(l.p50, 2) : 'belum ada data',
                    l?.p95 != null ? formatIdNumber(l.p95, 2) : 'belum ada data',
                    l?.contribution_pct != null ? formatIdNumber(l.contribution_pct, 2) : '-',
                ];
            })
        );
    };

    const hasAny = (cloud?.n_valid ?? 0) > 0 || (lokal?.n_valid ?? 0) > 0;

    return (
        <LabLayout
            title="Dekomposisi Latensi t0–t3 (Tabel 4.12)"
            subtitle="Pengukuran nyata dari timestamp micros()/1000.0 ESP32 + inference_ms server (5 warm-up dibuang)."
            esp32Online={iot.online}
            lastSeen={iot.lastSeenAt}
            onExportCsv={handleExportCsv}
            exportDisabled={!hasAny}
        >
            <div className="space-y-4">
                <div className="bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800 rounded-xl p-4 text-xs text-zinc-700 dark:text-zinc-300 space-y-1">
                    <div className="font-semibold text-zinc-900 dark:text-zinc-100">Cara mengukur:</div>
                    <p>
                        1) Jalankan 24 huruf × 5 ulangan = 120 aktuasi (5 warm-up pertama dibuang otomatis) pada laptop &amp; WiFi yang sama.
                    </p>
                    <p>
                        2) Uji jalur <code>cloud</code> dulu (<code>ROUTE_LABEL=&quot;cloud&quot;</code> di <code>config.h</code>), lalu ubah ke <code>lokal</code> berurutan.
                    </p>
                    <p className="text-zinc-500">
                        Cloud valid: <strong>{cloud?.n_valid ?? 0}</strong> (ditolak: {cloud?.rejected_count ?? 0}) | Lokal valid:{' '}
                        <strong>{lokal?.n_valid ?? 0}</strong> (ditolak: {lokal?.rejected_count ?? 0})
                    </p>
                </div>

                <button
                    type="button"
                    onClick={load}
                    disabled={loading}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 cursor-pointer"
                >
                    <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} /> Muat Ulang
                </button>

                {error && (
                    <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 text-xs text-red-700">
                        {error}
                    </div>
                )}

                {!hasAny ? (
                    <IncompleteDataBanner message="Belum ada data latensi t0–t3 dari ESP32. Flash firmware terbaru dengan ROUTE_LABEL dan lakukan aktuasi nyata." />
                ) : (
                    <div className="overflow-x-auto bg-white dark:bg-[#111113] rounded-xl border border-zinc-200 dark:border-zinc-800">
                        <table className="w-full text-xs text-left">
                            <thead className="bg-zinc-50 dark:bg-zinc-900/60 border-b border-zinc-200 dark:border-zinc-800 text-zinc-500">
                                <tr>
                                    <th className="px-3 py-2">Komponen</th>
                                    <th className="px-3 py-2">Cloud Rerata (ms)</th>
                                    <th className="px-3 py-2">Cloud P50 / P95</th>
                                    <th className="px-3 py-2">Cloud (%)</th>
                                    <th className="px-3 py-2">Lokal Rerata (ms)</th>
                                    <th className="px-3 py-2">Lokal P50 / P95</th>
                                    <th className="px-3 py-2">Lokal (%)</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                                {COMP_LABELS.map(([key, label]) => {
                                    const c = cloud?.components[key];
                                    const l = lokal?.components[key];
                                    return (
                                        <tr key={key} className={key === 't_total' ? 'font-semibold bg-zinc-50/50 dark:bg-zinc-900/30' : ''}>
                                            <td className="px-3 py-2">{label}</td>
                                            <td className="px-3 py-2 font-mono">{formatIdNumber(c?.mean, 2)}</td>
                                            <td className="px-3 py-2 font-mono">
                                                {c?.p50 != null ? `${formatIdNumber(c.p50, 2)} / ${formatIdNumber(c.p95, 2)}` : 'belum ada data'}
                                            </td>
                                            <td className="px-3 py-2 font-mono">
                                                {c?.contribution_pct != null ? `${formatIdNumber(c.contribution_pct, 2)}%` : '-'}
                                            </td>
                                            <td className="px-3 py-2 font-mono">{formatIdNumber(l?.mean, 2)}</td>
                                            <td className="px-3 py-2 font-mono">
                                                {l?.p50 != null ? `${formatIdNumber(l.p50, 2)} / ${formatIdNumber(l.p95, 2)}` : 'belum ada data'}
                                            </td>
                                            <td className="px-3 py-2 font-mono">
                                                {l?.contribution_pct != null ? `${formatIdNumber(l.contribution_pct, 2)}%` : '-'}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </LabLayout>
    );
};

export default LatencyPage;
