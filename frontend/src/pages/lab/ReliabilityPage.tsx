import React, { useEffect, useState, useCallback } from 'react';
import { RefreshCw } from 'lucide-react';
import { LabLayout } from '../../components/lab/LabLayout';
import { GroupedBarChart } from '../../components/lab/LabCharts';
import { useIoTSensors } from '../../hooks/useIoTSensors';
import {
    getReliabilitySummaryApi,
    formatIdNumber,
    downloadCsv,
    type ReliabilityRow,
} from '../../services/labApi';

export const ReliabilityPage: React.FC = () => {
    const iot = useIoTSensors();
    const [rows, setRows] = useState<ReliabilityRow[]>([]);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const res = await getReliabilitySummaryApi();
            setRows(res.rows);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal memuat ringkasan keandalan');
        } finally {
            setLoading(false);
        }
    }, []);

    useEffect(() => {
        load();
    }, [load]);

    const handleExportCsv = () => {
        downloadCsv(
            'tabel_4_16_keandalan.csv',
            ['Skenario', 'Request', 'Sukses', 'Success Rate (%)', 'Wilson 95% CI', 'Timeout', 'Galat Lain', 'Pola Error Sesuai', 'Siap Kembali'],
            rows.map((r) => [
                r.label,
                r.requests,
                r.success,
                r.success_rate_pct != null ? formatIdNumber(r.success_rate_pct, 2) : 'belum ada data',
                r.wilson_low_pct != null ? `${formatIdNumber(r.wilson_low_pct, 2)}% – ${formatIdNumber(r.wilson_high_pct, 2)}%` : '-',
                r.timeouts,
                r.other_errors,
                `${r.pattern_matched} dari ${r.error_events}`,
                `${r.ready_recovered} dari ${r.requests}`,
            ])
        );
    };

    return (
        <LabLayout
            title="Keandalan & Pemulihan S1–S3 (Tabel 4.16)"
            subtitle="50 request per skenario dari firmware ESP32 (RELIABILITY_TEST_MODE=true) dengan interval Wilson 95%."
            esp32Online={iot.online}
            lastSeen={iot.lastSeenAt}
            onExportCsv={handleExportCsv}
            exportDisabled={rows.every((r) => r.requests === 0)}
        >
            <div className="space-y-4">
                <div className="bg-zinc-50 dark:bg-zinc-900/60 border border-zinc-200 dark:border-zinc-800 rounded-xl p-4 text-xs text-zinc-700 dark:text-zinc-300 space-y-1">
                    <div className="font-semibold text-zinc-900 dark:text-zinc-100">Panduan per skenario (50 request):</div>
                    <p><strong>S1 Normal:</strong> aktifkan <code>RELIABILITY_TEST_MODE=true</code>, <code>RELIABILITY_SCENARIO=&quot;S1&quot;</code> pada WiFi stabil.</p>
                    <p><strong>S2 WiFi Lemah:</strong> jauhkan modul ESP32 hingga RSSI sekitar <strong>-82 dBm</strong> (RSSI hidup saat ini: <strong className="font-mono">{iot.rssiDbm != null ? `${iot.rssiDbm} dBm` : 'belum ada data'}</strong>), set <code>RELIABILITY_SCENARIO=&quot;S2&quot;</code>.</p>
                    <p><strong>S3 Cloud Mati:</strong> set env <code>MAINTENANCE_MODE=true</code> di Railway (<code>/predict/latest</code> balas 503); ESP32 menyimpan maks 60 event di buffer lokal dan mengirim otomatis saat <code>MAINTENANCE_MODE=false</code>.</p>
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

                {rows.some((r) => r.requests > 0) && (
                    <GroupedBarChart
                        title="Grafik Keandalan & Pemulihan ESP32 per Skenario (S1–S3)"
                        subtitle="Success Rate (%) dan Pemulihan Siap Tanpa Restart (%) dari 50 permintaan per skenario"
                        unit="%"
                        maxVal={100}
                        threshold={{ value: 95, label: 'Target 95%', color: '#10b981' }}
                        series={[
                            { key: 'sr', label: 'Success Rate (%)', color: '#3b82f6' },
                            { key: 'rec', label: 'Siap Tanpa Restart (%)', color: '#10b981' },
                        ]}
                        data={rows.map((r) => ({
                            label: r.label,
                            values: {
                                sr: r.success_rate_pct ?? 0,
                                rec: r.requests > 0 ? (r.ready_recovered / r.requests) * 100 : 0,
                            },
                        }))}
                    />
                )}

                <div className="overflow-x-auto bg-white dark:bg-[#111113] rounded-xl border border-zinc-200 dark:border-zinc-800">
                    <table className="w-full text-xs text-left">
                        <thead className="bg-zinc-50 dark:bg-zinc-900/60 border-b border-zinc-200 dark:border-zinc-800 text-zinc-500">
                            <tr>
                                <th className="px-3 py-2">Skenario</th>
                                <th className="px-3 py-2">Request</th>
                                <th className="px-3 py-2">Sukses</th>
                                <th className="px-3 py-2">Success Rate (Wilson 95%)</th>
                                <th className="px-3 py-2">Timeout</th>
                                <th className="px-3 py-2">Galat Lain</th>
                                <th className="px-3 py-2">Pola Error Sesuai</th>
                                <th className="px-3 py-2">Siap Kembali</th>
                            </tr>
                        </thead>
                        <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                            {rows.map((r) => (
                                <tr key={r.scenario}>
                                    <td className="px-3 py-2 font-medium">{r.label}</td>
                                    <td className="px-3 py-2 font-mono">{r.requests}</td>
                                    <td className="px-3 py-2 font-mono">{r.success}</td>
                                    <td className="px-3 py-2 font-mono">
                                        {r.success_rate_pct != null
                                            ? `${formatIdNumber(r.success_rate_pct, 2)}% (${formatIdNumber(r.wilson_low_pct, 2)}–${formatIdNumber(r.wilson_high_pct, 2)}%)`
                                            : 'belum ada data'}
                                    </td>
                                    <td className="px-3 py-2 font-mono">{r.timeouts}</td>
                                    <td className="px-3 py-2 font-mono">{r.other_errors}</td>
                                    <td className="px-3 py-2 font-mono">
                                        {r.error_events > 0 ? `${r.pattern_matched} dari ${r.error_events}` : '-'}
                                    </td>
                                    <td className="px-3 py-2 font-mono">
                                        {r.requests > 0 ? `${r.ready_recovered} dari ${r.requests}` : '-'}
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

export default ReliabilityPage;
