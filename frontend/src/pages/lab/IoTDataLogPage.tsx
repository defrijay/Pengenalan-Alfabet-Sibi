import React, { useEffect, useState, useCallback } from 'react';
import { RefreshCw, Trash2 } from 'lucide-react';
import { LabLayout } from '../../components/lab/LabLayout';
import { SimpleLineChart } from '../../components/lab/LabCharts';
import { IncompleteDataBanner } from '../../components/lab/LabShared';
import { getIoTTelemetryApi, clearIoTTelemetryApi } from '../../services/api';
import type { IoTDashboardResponse } from '../../types';

function formatId(n: number | null | undefined, digits = 2): string {
    if (n == null || Number.isNaN(n)) return 'belum ada data';
    return n.toLocaleString('id-ID', {
        minimumFractionDigits: digits,
        maximumFractionDigits: digits,
    });
}

export const IoTDataLogPage: React.FC = () => {
    const [data, setData] = useState<IoTDashboardResponse | null>(null);
    const [hideSimulated, setHideSimulated] = useState(true);
    const [loading, setLoading] = useState(true);
    const [error, setError] = useState<string | null>(null);

    const load = useCallback(async () => {
        setLoading(true);
        setError(null);
        try {
            const res = await getIoTTelemetryApi(200, hideSimulated);
            setData(res);
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal memuat telemetri IoT');
        } finally {
            setLoading(false);
        }
    }, [hideSimulated]);

    useEffect(() => {
        load();
    }, [load]);

    const handleExportCsv = () => {
        if (!data || data.records.length === 0) return;
        const headers = [
            'id',
            'created_at',
            'device_id',
            'measured_distance_cm',
            'led_indicator_status',
            'measured_lux',
            'helper_led_status',
            'predicted_letter',
            'confidence',
            'vibration_pattern',
            'total_e2e_ms',
        ];
        const rows = data.records.map((r) =>
            [
                r.id,
                r.created_at,
                r.device_id ?? '',
                r.measured_distance_cm ?? '',
                r.led_indicator_status ?? '',
                r.measured_lux ?? '',
                r.helper_led_status ?? '',
                r.predicted_letter ?? '',
                r.confidence ?? '',
                r.vibration_pattern ?? '',
                r.total_e2e_ms ?? '',
            ].join(',')
        );
        const blob = new Blob([[headers.join(','), ...rows].join('\n')], {
            type: 'text/csv;charset=utf-8;',
        });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `iot_telemetry_${new Date().toISOString().slice(0, 10)}.csv`;
        a.click();
        URL.revokeObjectURL(url);
    };

    const handleClear = async () => {
        if (!window.confirm('Hapus seluruh rekaman telemetri IoT? (Memerlukan X-Lab-Token valid)')) {
            return;
        }
        try {
            await clearIoTTelemetryApi();
            await load();
        } catch (err) {
            setError(err instanceof Error ? err.message : 'Gagal menghapus telemetri');
        }
    };

    const records = data?.records ?? [];

    return (
        <LabLayout
            title="Log & Data Telemetri IoT"
            subtitle="Rekaman telemetri nyata dari ESP32 (HC-SR04, LDR, motor getar, LED). Tanpa simulasi."
            esp32Online={Boolean(data?.esp32_online)}
            lastSeen={data?.last_seen_at}
            onExportCsv={handleExportCsv}
            exportDisabled={records.length === 0}
        >
            <div className="space-y-4">
                {error && (
                    <div className="p-3 rounded-lg bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-800 text-xs text-red-700 dark:text-red-300">
                        {error}
                    </div>
                )}

                <div className="flex items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-3">
                        <span className="text-xs text-zinc-500 dark:text-zinc-400">
                            Total rekaman: <strong>{records.length}</strong>
                        </span>
                        <label className="inline-flex items-center gap-1.5 text-xs text-zinc-600 dark:text-zinc-300 cursor-pointer">
                            <input
                                type="checkbox"
                                checked={hideSimulated}
                                onChange={(e) => setHideSimulated(e.target.checked)}
                                className="rounded border-zinc-300 dark:border-zinc-700"
                            />
                            Sembunyikan data simulasi
                        </label>
                    </div>
                    <div className="flex items-center gap-2">
                        <button
                            type="button"
                            onClick={load}
                            disabled={loading}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-100 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-800 cursor-pointer"
                        >
                            <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
                            Muat Ulang
                        </button>
                        <button
                            type="button"
                            onClick={handleClear}
                            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-800 hover:bg-red-100 cursor-pointer"
                        >
                            <Trash2 className="w-3.5 h-3.5" />
                            Hapus Log
                        </button>
                    </div>
                </div>

                {records.length > 0 && (
                    <SimpleLineChart
                        title="Grafik Sebaran Latensi End-to-End ESP32 (ms)"
                        subtitle="50 rekaman telemetri ESP32 terbaru dari database Railway (termasuk TLS + jaringan + inferensi + motor getar)"
                        unit="ms"
                        color="#3b82f6"
                        threshold={{ value: 2000, label: 'Ambang 2000 ms', color: '#ef4444' }}
                        points={records
                            .slice(0, 50)
                            .reverse()
                            .filter((r) => r.total_e2e_ms != null)
                            .map((r, idx) => ({
                                label: `#${idx + 1} (${r.device_id})`,
                                value: Number(r.total_e2e_ms),
                            }))}
                    />
                )}

                {records.length === 0 ? (
                    <IncompleteDataBanner message="Belum ada data telemetri ESP32. Nyalakan modul ESP32 dengan DEVICE_TOKEN yang sesuai." />
                ) : (
                    <div className="overflow-x-auto bg-white dark:bg-[#111113] rounded-xl border border-zinc-200 dark:border-zinc-800">
                        <table className="w-full text-xs text-left">
                            <thead className="bg-zinc-50 dark:bg-zinc-900/60 border-b border-zinc-200 dark:border-zinc-800 text-zinc-500">
                                <tr>
                                    <th className="px-3 py-2">Waktu</th>
                                    <th className="px-3 py-2">Device</th>
                                    <th className="px-3 py-2">Jarak (cm)</th>
                                    <th className="px-3 py-2">LED Jarak</th>
                                    <th className="px-3 py-2">Lux</th>
                                    <th className="px-3 py-2">LED Bantu</th>
                                    <th className="px-3 py-2">Huruf</th>
                                    <th className="px-3 py-2">Pola Getar</th>
                                    <th className="px-3 py-2">E2E (ms)</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                                {records.map((r) => (
                                    <tr key={r.id}>
                                        <td className="px-3 py-2 font-mono whitespace-nowrap">
                                            {new Date(r.created_at).toLocaleString('id-ID')}
                                        </td>
                                        <td className="px-3 py-2 font-mono">{r.device_id ?? '-'}</td>
                                        <td className="px-3 py-2 font-mono">
                                            {r.measured_distance_cm != null
                                                ? formatId(r.measured_distance_cm, 1)
                                                : '-'}
                                        </td>
                                        <td className="px-3 py-2">{r.led_indicator_status ?? '-'}</td>
                                        <td className="px-3 py-2 font-mono">
                                            {r.measured_lux != null ? formatId(r.measured_lux, 1) : '-'}
                                        </td>
                                        <td className="px-3 py-2">{r.helper_led_status ?? '-'}</td>
                                        <td className="px-3 py-2 font-semibold">
                                            {r.predicted_letter ?? '-'}
                                        </td>
                                        <td className="px-3 py-2">{r.vibration_pattern ?? '-'}</td>
                                        <td className="px-3 py-2 font-mono">
                                            {r.total_e2e_ms != null ? formatId(r.total_e2e_ms, 2) : '-'}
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

export default IoTDataLogPage;
