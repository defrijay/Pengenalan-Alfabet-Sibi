/**
 * components/IoTGuidancePanel.tsx
 * Panduan layar berbasis sensor NYATA modul ESP32: jarak tangan (HC-SR04) dan cahaya (LDR)
 * terhadap ambang 20-60 cm dan 150 lx. Menampilkan status offline bila ESP32 tidak terhubung.
 */

import React from 'react';
import { Radio, Usb } from 'lucide-react';
import {
    classifyDistance,
    DISTANCE_MAX_CM,
    DISTANCE_MIN_CM,
    LUX_THRESHOLD,
    type IoTSensorState,
} from '../hooks/useIoTSensors';

interface IoTGuidancePanelProps {
    iot: IoTSensorState;
}

const DIST_LABEL = {
    ideal: { text: 'Ideal', cls: 'text-emerald-500' },
    dekat: { text: 'Terlalu dekat, mundurkan tangan', cls: 'text-amber-500' },
    jauh: { text: 'Terlalu jauh, dekatkan tangan', cls: 'text-amber-500' },
    'tidak-ada': { text: 'Tidak ada pantulan', cls: 'text-zinc-500' },
} as const;

export const IoTGuidancePanel: React.FC<IoTGuidancePanelProps> = ({ iot }) => {
    const dist = DIST_LABEL[classifyDistance(iot.distanceCm)];
    const luxLow = iot.lux != null && iot.lux < LUX_THRESHOLD;

    return (
        <div className="bg-white dark:bg-zinc-950 border border-zinc-200 dark:border-zinc-800 rounded-xl p-4 shadow-[0_1px_2px_rgba(0,0,0,0.04)]">
            <div className="flex items-center justify-between mb-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500 flex items-center gap-1.5">
                    <Radio className="w-3.5 h-3.5" />
                    Panduan Modul ESP32
                </h3>
                <span
                    className={`text-[10px] font-mono px-2 py-0.5 rounded-full border ${
                        iot.online
                            ? 'text-emerald-500 border-emerald-500/40 bg-emerald-500/10'
                            : 'text-zinc-500 border-zinc-500/40 bg-zinc-500/10'
                    }`}
                >
                    {iot.online
                        ? iot.source === 'usb'
                            ? 'ONLINE (USB)'
                            : 'ONLINE (WiFi)'
                        : iot.backendError
                          ? 'BACKEND ERROR'
                          : 'OFFLINE'}
                </span>
            </div>

            {iot.online ? (
                <dl className="space-y-2 text-sm">
                    <div className="flex justify-between gap-3">
                        <dt className="text-zinc-500">Jarak tangan</dt>
                        <dd className="font-mono tabular-nums text-right">
                            {iot.distanceCm != null ? `${iot.distanceCm.toFixed(1)} cm` : '-'}
                            <span className={`block text-[11px] ${dist.cls}`}>{dist.text}</span>
                        </dd>
                    </div>
                    <div className="flex justify-between gap-3">
                        <dt className="text-zinc-500">Cahaya</dt>
                        <dd className="font-mono tabular-nums text-right">
                            {iot.lux != null ? `${Math.round(iot.lux)} lx` : '-'}
                            <span
                                className={`block text-[11px] ${luxLow ? 'text-amber-500' : 'text-emerald-500'}`}
                            >
                                {iot.lux == null
                                    ? ''
                                    : luxLow
                                      ? 'Redup, LED bantu menyala'
                                      : 'Cukup terang'}
                            </span>
                        </dd>
                    </div>
                    {iot.source === 'usb' && (
                        <div className="flex items-center justify-between gap-3 pt-1">
                            <dt className="text-zinc-500 text-xs">LED Bantu</dt>
                            <dd className="inline-flex rounded-md border border-zinc-200 dark:border-zinc-800 p-0.5 bg-zinc-100 dark:bg-zinc-900">
                                {(['auto', 'on', 'off'] as const).map((mode) => (
                                    <button
                                        key={mode}
                                        type="button"
                                        onClick={() => iot.setUsbLedMode(mode)}
                                        className={`px-2 py-0.5 text-[10px] font-mono uppercase rounded transition-colors cursor-pointer ${
                                            iot.ledMode === mode
                                                ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-semibold'
                                                : 'text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100'
                                        }`}
                                    >
                                        {mode}
                                    </button>
                                ))}
                            </dd>
                        </div>
                    )}
                </dl>
            ) : (
                <div className="space-y-2.5">
                    <p className="text-xs text-zinc-500 leading-relaxed">
                        ESP32 belum terhubung. Colok USB atau nyalakan WiFi modul ESP32 untuk
                        membaca jarak dan cahaya nyata.
                    </p>
                    {iot.usbSupported && (
                        <button
                            type="button"
                            onClick={iot.connectUsb}
                            className="w-full inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:bg-zinc-800 dark:hover:bg-zinc-200 transition-colors cursor-pointer"
                        >
                            <Usb className="w-3.5 h-3.5" />
                            <span>Hubungkan USB ESP32 (Otomatis Setelahnya)</span>
                        </button>
                    )}
                </div>
            )}

            <p className="mt-3 text-[10px] text-zinc-500">
                Rentang ideal: {DISTANCE_MIN_CM}–{DISTANCE_MAX_CM} cm, cahaya ≥ {LUX_THRESHOLD} lx.
            </p>
        </div>
    );
};
