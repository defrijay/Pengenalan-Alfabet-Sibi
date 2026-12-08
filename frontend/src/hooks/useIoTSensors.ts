/**
 * hooks/useIoTSensors.ts
 * Mengambil jarak (HC-SR04) dan cahaya (LDR) NYATA dari modul ESP32 lewat dua jalur otomatis:
 * 1. WiFi / Backend (GET /iot/telemetry) — otomatis bila ESP32 tersambung WiFi.
 * 2. USB Web Serial (115200 baud di Chrome/Edge) — otomatis reconnect saat ESP32 dicolok ke USB
 *    setelah 1x izin port COM pertama kali.
 * Bila keduanya offline, nilai sensor dikosongkan (null), bukan disimulasikan.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { getIoTTelemetryApi } from '../services/api';

// Ambang yang sama dengan firmware (SIBI_IoT_ESP32.ino).
export const DISTANCE_MIN_CM = 20;
export const DISTANCE_MAX_CM = 60;
export const LUX_THRESHOLD = 50;

export type LedControlMode = 'auto' | 'on' | 'off';

export interface IoTSensorState {
    online: boolean;
    source: 'wifi' | 'usb' | 'none';
    distanceCm: number | null;
    lux: number | null;
    rssiDbm: number | null;
    helperLedOn: boolean | null;
    lastSeenAt: string | null;
    backendError: boolean;
    usbSupported: boolean;
    ledMode: LedControlMode;
    connectUsb: () => Promise<void>;
    triggerUsbVibration: (confidence: number) => Promise<void>;
    setUsbLedMode: (mode: LedControlMode) => Promise<void>;
}

export type DistanceStatus = 'ideal' | 'dekat' | 'jauh' | 'tidak-ada';

export function classifyDistance(distanceCm: number | null): DistanceStatus {
    if (distanceCm == null || distanceCm < 0) return 'tidak-ada';
    if (distanceCm < DISTANCE_MIN_CM) return 'dekat';
    if (distanceCm > DISTANCE_MAX_CM) return 'jauh';
    return 'ideal';
}

interface SerialPortLike {
    open(options: { baudRate: number }): Promise<void>;
    close(): Promise<void>;
    readable: ReadableStream<Uint8Array> | null;
    writable: WritableStream<Uint8Array> | null;
}

interface NavigatorSerialLike {
    getPorts(): Promise<SerialPortLike[]>;
    requestPort(): Promise<SerialPortLike>;
    addEventListener(type: 'connect' | 'disconnect', listener: () => void): void;
    removeEventListener(type: 'connect' | 'disconnect', listener: () => void): void;
}

function getWebSerial(): NavigatorSerialLike | null {
    if (typeof navigator === 'undefined') return null;
    const nav = navigator as unknown as { serial?: NavigatorSerialLike };
    return nav.serial ?? null;
}

interface ParsedSerialReading {
    distanceCm?: number | null;
    lux?: number | null;
    helperLedOn?: boolean | null;
    rssiDbm?: number | null;
}

function parseEsp32SerialLine(line: string): ParsedSerialReading | null {
    const trimmed = line.trim();
    if (!trimmed) return null;

    // Format 1: [Sensor] Jarak: 35.4 cm (Ideal) | Lux: 220 | LED bantu: OFF
    if (trimmed.startsWith('[Sensor]')) {
        const mDist = trimmed.match(/Jarak:\s*(-?\d+(?:\.\d+)?)\s*cm/i);
        const mLux = trimmed.match(/Lux:\s*(-?\d+(?:\.\d+)?)/i);
        const mLed = trimmed.match(/LED bantu:\s*(ON|OFF|Menyala|Mati)/i);
        if (!mDist && !mLux) return null;
        const dVal = mDist ? parseFloat(mDist[1]) : null;
        return {
            distanceCm: dVal != null && dVal >= 0 ? dVal : null,
            lux: mLux ? parseFloat(mLux[1]) : null,
            helperLedOn: mLed ? /on|menyala/i.test(mLed[1]) : null,
        };
    }

    // Format 2: CSV t0,t1,t2,t3,http,jarak_cm,lux,id,label,conf_pct,rssi
    const parts = trimmed.split(',');
    if (parts.length === 11 && !Number.isNaN(Number(parts[0])) && !Number.isNaN(Number(parts[5]))) {
        const dVal = parseFloat(parts[5]);
        const lVal = parseFloat(parts[6]);
        const rssiVal = parseInt(parts[10], 10);
        return {
            distanceCm: !Number.isNaN(dVal) && dVal >= 0 ? dVal : null,
            lux: !Number.isNaN(lVal) ? lVal : null,
            helperLedOn: !Number.isNaN(lVal) ? lVal < LUX_THRESHOLD : null,
            rssiDbm: !Number.isNaN(rssiVal) ? rssiVal : null,
        };
    }

    return null;
}

interface RawSensorSnapshot {
    online: boolean;
    distanceCm: number | null;
    lux: number | null;
    rssiDbm: number | null;
    helperLedOn: boolean | null;
    lastSeenAt: string | null;
    backendError: boolean;
}

const EMPTY_SNAP: RawSensorSnapshot = {
    online: false,
    distanceCm: null,
    lux: null,
    rssiDbm: null,
    helperLedOn: null,
    lastSeenAt: null,
    backendError: false,
};

export function useIoTSensors(pollMs: number = 2000): IoTSensorState {
    const [wifiState, setWifiState] = useState<RawSensorSnapshot>(EMPTY_SNAP);
    const [usbState, setUsbState] = useState<RawSensorSnapshot>(EMPTY_SNAP);
    const [ledMode, setLedMode] = useState<LedControlMode>('auto');
    const activePortRef = useRef<SerialPortLike | null>(null);
    const readerRef = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);
    const usbSupported = getWebSerial() !== null;

    // 1. Polling WiFi / Backend (Railway atau lokal)
    useEffect(() => {
        let cancelled = false;
        const tick = async () => {
            try {
                const d = await getIoTTelemetryApi(1);
                if (cancelled) return;
                const online = d.esp32_online;
                setWifiState({
                    online,
                    distanceCm: online ? d.latest_distance_cm ?? null : null,
                    lux: online ? d.latest_lux ?? null : null,
                    rssiDbm: online ? d.latest_rssi_dbm ?? null : null,
                    helperLedOn: online ? d.helper_led_status === 'Menyala' : null,
                    lastSeenAt: d.last_seen_at ?? null,
                    backendError: false,
                });
            } catch {
                if (!cancelled) setWifiState({ ...EMPTY_SNAP, backendError: true });
            }
        };
        tick();
        const id = setInterval(tick, pollMs);
        return () => {
            cancelled = true;
            clearInterval(id);
        };
    }, [pollMs]);

    // 2. Pembaca USB Web Serial (otomatis jalan saat dicolok jika port sudah pernah diizinkan)
    const openAndReadPort = useCallback(async (port: SerialPortLike) => {
        if (activePortRef.current === port) return;
        activePortRef.current = port;
        try {
            await port.open({ baudRate: 115200 });
            setUsbState((prev) => ({ ...prev, online: true, lastSeenAt: new Date().toISOString() }));
            const readable = port.readable;
            if (!readable) return;
            const reader = readable.getReader();
            readerRef.current = reader;
            const decoder = new TextDecoder();
            let buffer = '';

            while (true) {
                const { value, done } = await reader.read();
                if (done) break;
                if (value) {
                    buffer += decoder.decode(value, { stream: true });
                    const lines = buffer.split(/\r?\n/);
                    buffer = lines.pop() ?? '';
                    for (const line of lines) {
                        const parsed = parseEsp32SerialLine(line);
                        if (parsed) {
                            setUsbState((prev) => ({
                                online: true,
                                distanceCm:
                                    parsed.distanceCm !== undefined ? parsed.distanceCm : prev.distanceCm,
                                lux: parsed.lux !== undefined ? parsed.lux : prev.lux,
                                rssiDbm: parsed.rssiDbm !== undefined ? parsed.rssiDbm : prev.rssiDbm,
                                helperLedOn:
                                    parsed.helperLedOn !== undefined ? parsed.helperLedOn : prev.helperLedOn,
                                lastSeenAt: new Date().toISOString(),
                                backendError: false,
                            }));
                        }
                    }
                }
            }
        } catch {
            // port dicabut atau sedang dipakai aplikasi lain (mis. Serial Monitor)
        } finally {
            try {
                readerRef.current?.releaseLock();
            } catch {
                // abaikan
            }
            readerRef.current = null;
            if (activePortRef.current === port) {
                activePortRef.current = null;
                setUsbState(EMPTY_SNAP);
            }
        }
    }, []);

    // Auto-connect ke port ESP32 yang sudah pernah diizinkan saat halaman dibuka atau USB dicolok
    useEffect(() => {
        const serial = getWebSerial();
        if (!serial) return;

        const tryAutoConnect = async () => {
            if (activePortRef.current) return;
            try {
                const ports = await serial.getPorts();
                if (ports.length > 0) {
                    openAndReadPort(ports[0]);
                }
            } catch {
                // abaikan
            }
        };

        const handleDisconnect = () => {
            activePortRef.current = null;
            setUsbState(EMPTY_SNAP);
        };

        tryAutoConnect();
        serial.addEventListener('connect', tryAutoConnect);
        serial.addEventListener('disconnect', handleDisconnect);
        return () => {
            serial.removeEventListener('connect', tryAutoConnect);
            serial.removeEventListener('disconnect', handleDisconnect);
            readerRef.current?.cancel().catch(() => {});
        };
    }, [openAndReadPort]);

    const connectUsb = useCallback(async () => {
        const serial = getWebSerial();
        if (!serial) return;
        try {
            const port = await serial.requestPort();
            await openAndReadPort(port);
        } catch {
            // pengguna membatalkan pilihan port
        }
    }, [openAndReadPort]);

    const triggerUsbVibration = useCallback(
        async (confidence: number) => {
            // Hanya kirim lewat USB bila WiFi tidak aktif (hindari getar ganda)
            if (wifiState.online || !usbState.online) return;
            const port = activePortRef.current;
            if (!port?.writable) return;
            const writer = port.writable.getWriter();
            try {
                const cmd = confidence >= 0.7 ? 'VIB:SHORT\n' : 'VIB:LONG\n';
                await writer.write(new TextEncoder().encode(cmd));
            } catch {
                // abaikan bila port dicabut
            } finally {
                writer.releaseLock();
            }
        },
        [wifiState.online, usbState.online]
    );

    const setUsbLedMode = useCallback(async (mode: LedControlMode) => {
        setLedMode(mode);
        const port = activePortRef.current;
        if (!port?.writable) return;
        const writer = port.writable.getWriter();
        try {
            const cmd = mode === 'on' ? 'LED:ON\n' : mode === 'off' ? 'LED:OFF\n' : 'LED:AUTO\n';
            await writer.write(new TextEncoder().encode(cmd));
        } catch {
            // abaikan bila port dicabut
        } finally {
            writer.releaseLock();
        }
    }, []);

    // Prioritas: WiFi/Backend bila online, fallback otomatis ke USB Web Serial bila dicolok
    if (wifiState.online) {
        return {
            ...wifiState,
            source: 'wifi',
            usbSupported,
            ledMode,
            connectUsb,
            triggerUsbVibration,
            setUsbLedMode,
        };
    }
    if (usbState.online) {
        return {
            ...usbState,
            source: 'usb',
            usbSupported,
            ledMode,
            connectUsb,
            triggerUsbVibration,
            setUsbLedMode,
        };
    }
    return {
        ...wifiState,
        source: 'none',
        usbSupported,
        ledMode,
        connectUsb,
        triggerUsbVibration,
        setUsbLedMode,
    };
}
