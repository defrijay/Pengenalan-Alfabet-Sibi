import React, { useEffect, useState, useCallback } from 'react';
import { RefreshCw } from 'lucide-react';
import { LabLayout } from '../../components/lab/LabLayout';
import { useIoTSensors } from '../../hooks/useIoTSensors';
import {
    getPathComparisonApi,
    formatIdNumber,
    downloadCsv,
    type PathComparisonRow,
} from '../../services/labApi';

export const PathComparisonPage: React.FC = () => {
    const iot = useIoTSensors();
    const [rows, setRows] = useState<PathComparisonRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const res = await getPathComparisonApi();
            setRows(res.rows);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal memuat perbandingan jalur');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        load();
    }, [load]);

    const handleExportCsv = () => {
        downloadCsv(
            'tabel_4_11_perbandingan_jalur.csv',
            ['Jalur', 'Latensi End-to-End', 'Inferensi S-GCN (p5-p95)', 'Biaya', 'Syarat Perangkat', 'Selisih vs Cloud (ms)', 'Perbandingan', 'Cakupan'],
            rows.map((r) => [
                r.jalur,
                r.mean_e2e_ms != null ? `${formatIdNumber(r.mean_e2e_ms, 2)} ms` : r.e2e_label,
                r.infer_range,
                r.biaya,
                r.syarat_perangkat,
                r.diff_vs_cloud_ms != null ? formatIdNumber(r.diff_vs_cloud_ms, 2) : '-',
                r.comparison,
                r.cakupan,
            ])
        );
    };

    return (
        <LabLayout
            title="Perbandingan Tiga Jalur (Tabel 4.11)"
            subtitle="Cloud (Railway + ESP32) vs Lokal (LAN + ESP32) vs Laptop Saja (in-process). Jalur lokal E2E hanya diisi dari telemetri ESP32 nyata."
            esp32Online={iot.online}
            lastSeen={iot.lastSeenAt}
            onExportCsv={handleExportCsv}
            exportDisabled={rows.length === 0}
        >
            <div className="space-y-4">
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

                <div className="overflow-x-auto bg-white dark:bg-[#111113] rounded-xl border border-zinc-200 dark:border-zinc-800">
                    <table className="w-full text-xs text-left">
                        <thead className="bg-zinc-50 dark:bg-zinc-900/60 border-b border-zinc-200 dark:border-zinc-800 text-zinc-500">
                            <tr>
                                <th className="px-3 py-2">Jalur</th>
                                <th className="px-3 py-2">Latensi End-to-End</th>
                                <th className="px-3 py-2">Inferensi S-GCN</th>
                                <th className="px-3 py-2">Biaya</th>
                                <th className="px-3 py-2">Syarat Perangkat</th>
                                <th className="px-3 py-2">Selisih vs Cloud</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                            {rows.map((r) => (
                                <tr key={r.jalur}>
                                    <td className="px-3 py-2 font-medium">
                                        <div>{r.jalur}</div>
                                        <div className="text-[11px] text-zinc-500 font-normal">{r.cakupan}</div>
                                    </td>
                                    <td className="px-3 py-2 font-mono">
                                        {r.mean_e2e_ms != null ? `${formatIdNumber(r.mean_e2e_ms, 2)} ms` : r.e2e_label}
                                    </td>
                                    <td className="px-3 py-2 font-mono">{r.infer_range}</td>
                                    <td className="px-3 py-2">{r.biaya}</td>
                                    <td className="px-3 py-2">{r.syarat_perangkat}</td>
                                    <td className="px-3 py-2 font-mono">
                                        {r.diff_vs_cloud_ms != null
                                            ? `${formatIdNumber(r.diff_vs_cloud_ms, 2)} ms (${r.comparison})`
                                            : r.comparison}
                                    </td>
                                </tr>
                            ))}
                        </tbody>
                    </table>
                </div>
            </div>
        </LabLayout>
    );
};

export default PathComparisonPage;
