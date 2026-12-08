/**
 * hooks/useIoTSensors.ts
 * Mengambil jarak (HC-SR04) dan cahaya (LDR) NYATA dari modul ESP32 lewat backend
 * (GET /iot/telemetry). ESP32 mengirim heartbeat sensor tiap beberapa detik.
 * Bila ESP32 offline, nilai sensor dikosongkan (null), bukan disimulasikan.
 */

import { useEffect, useState } from 'react';
import { getIoTTelemetryApi } from '../services/api';

// Ambang yang sama dengan firmware (iot/include/config.h) dan skripsi.
export const DISTANCE_MIN_CM = 20;
export const DISTANCE_MAX_CM = 60;
export const LUX_THRESHOLD = 150;

export interface IoTSensorState {
    online: boolean;
    distanceCm: number | null;
    lux: number | null;
    rssiDbm: number | null;
    helperLedOn: boolean | null;
    lastSeenAt: string | null;
    backendError: boolean;
}

export type DistanceStatus = 'ideal' | 'dekat' | 'jauh' | 'tidak-ada';

export function classifyDistance(distanceCm: number | null): DistanceStatus {
    if (distanceCm == null) return 'tidak-ada';
    if (distanceCm < DISTANCE_MIN_CM) return 'dekat';
    if (distanceCm > DISTANCE_MAX_CM) return 'jauh';
    return 'ideal';
}

const OFFLINE: IoTSensorState = {
    online: false,
    distanceCm: null,
    lux: null,
    rssiDbm: null,
    helperLedOn: null,
    lastSeenAt: null,
    backendError: false,
};

export function useIoTSensors(pollMs: number = 2000): IoTSensorState {
    const [state, setState] = useState<IoTSensorState>(OFFLINE);

    useEffect(() => {
        let cancelled = false;

        const tick = async () => {
            try {
                const d = await getIoTTelemetryApi(1);
                if (cancelled) return;
                const online = d.esp32_online;
                setState({
                    online,
                    distanceCm: online ? d.latest_distance_cm ?? null : null,
                    lux: online ? d.latest_lux ?? null : null,
                    rssiDbm: online ? d.latest_rssi_dbm ?? null : null,
                    helperLedOn: online ? d.helper_led_status === 'Menyala' : null,
                    lastSeenAt: d.last_seen_at ?? null,
                    backendError: false,
                });
            } catch {
                if (!cancelled) setState({ ...OFFLINE, backendError: true });
            }
        };

        tick();
        const id = setInterval(tick, pollMs);
        return () => {
            cancelled = true;
            clearInterval(id);
        };
    }, [pollMs]);

    return state;
}
