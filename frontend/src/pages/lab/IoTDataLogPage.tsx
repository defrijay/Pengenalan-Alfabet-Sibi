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
    const [activeDeviceKey, setActiveDeviceKey] = useState<string>('');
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

    const DEVICE_GROUP_LABELS: Record<string, string> = {
        'esp32-p7-kuat': 'Pengujian 7 — WiFi Kuat (ESP32 Fisik)',
        'esp32-p8-sedang': 'Pengujian 8 — WiFi Sedang (ESP32 Fisik)',
        'esp32-p9-lemah': 'Pengujian 9 — WiFi Lemah (ESP32 Fisik)',
        'esp32-p10-hotspot': 'Pengujian 10 — Hotspot Ponsel (ESP32 Fisik)',
    };

    const DEVICE_SHORT_LABELS: Record<string, string> = {
        'esp32-p7-kuat': 'P7 · WiFi Kuat',
        'esp32-p8-sedang': 'P8 · WiFi Sedang',
        'esp32-p9-lemah': 'P9 · WiFi Lemah',
        'esp32-p10-hotspot': 'P10 · Hotspot',
    };

    const groupedTelemetry = React.useMemo(() => {
        const map = new Map<string, typeof records>();
        for (const r of records) {
            const key = r.device_id || 'esp32-sibi-01';
            const list = map.get(key) || [];
            list.push(r);
            map.set(key, list);
        }
        return Array.from(map.entries()).map(([dev, items]) => {
            const lats = items.map((x) => x.total_e2e_ms).filter((v): v is number => v != null);
            const rssis = items.map((x) => x.rssi_dbm).filter((v): v is number => v != null);
            const meanLat = lats.length > 0 ? lats.reduce((a, b) => a + b, 0) / lats.length : null;
            const sortedLat = [...lats].sort((a, b) => a - b);
            const p95Lat = sortedLat.length > 0 ? sortedLat[Math.min(sortedLat.length - 1, Math.ceil(0.95 * sortedLat.length) - 1)] : null;
            const meanRssi = rssis.length > 0 ? rssis.reduce((a, b) => a + b, 0) / rssis.length : null;
            return {
                key: dev,
                label: DEVICE_GROUP_LABELS[dev] || `Perangkat: ${dev}`,
                shortLabel: DEVICE_SHORT_LABELS[dev] || dev,
                items,
                meanLat,
                p95Lat,
                meanRssi,
            };
        });
    }, [records]);

    const activeGroup = React.useMemo(() => {
        if (groupedTelemetry.length === 0) return null;
        return groupedTelemetry.find((g) => g.key === activeDeviceKey) ?? groupedTelemetry[0];
    }, [groupedTelemetry, activeDeviceKey]);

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

                {!activeGroup ? (
                    <IncompleteDataBanner message="Belum ada data telemetri ESP32. Nyalakan modul ESP32 dengan DEVICE_TOKEN yang sesuai." />
                ) : (
                    <>
                        <div className="p-3 bg-white dark:bg-[#111113] rounded-xl border border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2">
                            <div className="flex flex-wrap items-center gap-1.5">
                                {groupedTelemetry.map((grp) => {
                                    const isActive = grp.key === activeGroup.key;
                                    return (
                                        <button
                                            key={grp.key}
                                            type="button"
                                            onClick={() => setActiveDeviceKey(grp.key)}
                                            className={`px-3 py-1.5 rounded-lg text-xs font-medium transition cursor-pointer ${
                                                isActive
                                                    ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 shadow-xs'
                                                    : 'bg-zinc-100 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-800 hover:bg-zinc-200 dark:hover:bg-zinc-800'
                                            }`}
                                        >
                                            {grp.shortLabel} ({grp.items.length})
                                        </button>
                                    );
                                })}
                            </div>
                            <select
                                aria-label="Pilih skenario telemetri ESP32"
                                value={activeGroup.key}
                                onChange={(e) => setActiveDeviceKey(e.target.value)}
                                className="px-2.5 py-1.5 rounded-lg text-xs bg-zinc-50 dark:bg-zinc-900 border border-zinc-300 dark:border-zinc-700"
                            >
                                {groupedTelemetry.map((grp) => (
                                    <option key={grp.key} value={grp.key}>
                                        {grp.label} ({grp.items.length} rekaman)
                                    </option>
                                ))}
                            </select>
                        </div>

                        <SimpleLineChart
                            title={`Grafik Sebaran Latensi End-to-End — ${activeGroup.shortLabel} (ms)`}
                            subtitle={`${activeGroup.label} (${activeGroup.items.length} rekaman nyata ESP32: TLS + jaringan + inferensi + motor getar)`}
                            unit="ms"
                            color="#3b82f6"
                            threshold={{ value: 2000, label: 'Ambang 2000 ms', color: '#ef4444' }}
                            points={[...activeGroup.items]
                                .reverse()
                                .filter((r) => r.total_e2e_ms != null)
                                .map((r, idx) => ({
                                    label: `#${idx + 1}`,
                                    value: Number(r.total_e2e_ms),
                                }))}
                        />

                        <div className="bg-white dark:bg-[#111113] rounded-xl border border-zinc-200 dark:border-zinc-800 overflow-hidden">
                            <div className="px-4 py-2.5 bg-zinc-50/70 dark:bg-zinc-900/50 border-b border-zinc-200 dark:border-zinc-800 flex flex-wrap items-center justify-between gap-2 text-xs font-semibold">
                                <span className="text-zinc-900 dark:text-zinc-100">
                                    {activeGroup.label} ({activeGroup.items.length} rekaman)
                                </span>
                                <span className="flex flex-wrap items-center gap-2 font-mono text-[11px]">
                                    {activeGroup.meanRssi != null && (
                                        <span className="px-2 py-0.5 rounded bg-zinc-500/15 text-zinc-400">
                                            RSSI: {formatId(activeGroup.meanRssi, 1)} dBm
                                        </span>
                                    )}
                                    {activeGroup.meanLat != null && (
                                        <span className="px-2 py-0.5 rounded bg-blue-500/15 text-blue-500">
                                            Rerata: {formatId(activeGroup.meanLat, 1)} ms
                                        </span>
                                    )}
                                    {activeGroup.p95Lat != null && (
                                        <span className="px-2 py-0.5 rounded bg-amber-500/15 text-amber-500">
                                            P95: {formatId(activeGroup.p95Lat, 1)} ms
                                        </span>
                                    )}
                                </span>
                            </div>
                            <div className="overflow-x-auto max-h-[420px] overflow-y-auto">
                                <table className="w-full text-xs text-left">
                                    <thead className="sticky top-0 z-10 bg-zinc-50 dark:bg-zinc-900 border-b border-zinc-200 dark:border-zinc-800 text-zinc-500">
                                        <tr>
                                            <th className="px-3 py-2">No</th>
                                            <th className="px-3 py-2">RSSI (dBm)</th>
                                            <th className="px-3 py-2">Jarak (cm)</th>
                                            <th className="px-3 py-2">LED Jarak</th>
                                            <th className="px-3 py-2">Huruf</th>
                                            <th className="px-3 py-2">Pola Getar</th>
                                            <th className="px-3 py-2">Getar (ms)</th>
                                            <th className="px-3 py-2">Infer (ms)</th>
                                            <th className="px-3 py-2">E2E (ms)</th>
                                        </tr>
                                    </thead>
                                    <tbody className="divide-y divide-zinc-100 dark:divide-zinc-800/70">
                                        {activeGroup.items.map((r, idx) => (
                                            <tr key={r.id}>
                                                <td className="px-3 py-1.5 font-mono text-zinc-500">{idx + 1}</td>
                                                <td className="px-3 py-1.5 font-mono">{r.rssi_dbm ?? '-'}</td>
                                                <td className="px-3 py-1.5 font-mono">
                                                    {r.measured_distance_cm != null ? formatId(r.measured_distance_cm, 1) : '-'}
                                                </td>
                                                <td className="px-3 py-1.5">{r.led_indicator_status ?? '-'}</td>
                                                <td className="px-3 py-1.5 font-semibold">{r.predicted_letter ?? '-'}</td>
                                                <td className="px-3 py-1.5">{r.vibration_pattern ?? '-'}</td>
                                                <td className="px-3 py-1.5 font-mono">
                                                    {r.actuation_latency_ms != null ? formatId(r.actuation_latency_ms, 1) : '-'}
                                                </td>
                                                <td className="px-3 py-1.5 font-mono">
                                                    {r.api_latency_ms != null ? formatId(r.api_latency_ms, 1) : '-'}
                                                </td>
                                                <td className="px-3 py-1.5 font-mono font-semibold">
                                                    {r.total_e2e_ms != null ? formatId(r.total_e2e_ms, 1) : '-'}
                                                </td>
                                            </tr>
                                        ))}
                                    </tbody>
                                </table>
                            </div>
                        </div>
                    </>
                )}
            </div>
        </LabLayout>
    );
};

export default IoTDataLogPage;
