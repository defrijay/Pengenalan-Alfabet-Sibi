import React, { useState, useEffect, useCallback, useMemo } from 'react';
import { Camera, CameraOff, RotateCcw, CheckCircle2, XCircle, AlertCircle } from 'lucide-react';
import { LabLayout } from '../../components/lab/LabLayout';
import { useIoTSensors, classifyDistance } from '../../hooks/useIoTSensors';
import { useCamera } from '../../hooks/useCamera';
import { useMediaPipeHands } from '../../hooks/useMediaPipeHands';
import { predictSignApi, startSessionApi } from '../../services/api';
import { downloadCsv, formatIdNumber } from '../../services/labApi';

const LETTERS_24 = 'ABCDEFGHIKLMNOPQRSTUVWXY'.split('');

type ConditionId =
    | 'gelap_tanpa_iot'
    | 'gelap_dengan_iot'
    | 'normal_polos'
    | 'terang_polos'
    | 'normal_ramai'
    | 'stres_ramai_gelap_iot';

interface ConditionDef {
    id: ConditionId;
    num: number;
    shortLabel: string;
    title: string;
    instruction: string;
}

const CONDITIONS: ConditionDef[] = [
    {
        id: 'gelap_tanpa_iot',
        num: 6,
        shortLabel: '6. Gelap tanpa IoT',
        title: 'Gelap tanpa panduan IoT',
        instruction: 'Lampu ruangan dimatikan/redup, LED bantu ESP32 MATI, tanpa panduan jarak.',
    },
    {
        id: 'gelap_dengan_iot',
        num: 7,
        shortLabel: '7. Gelap + IoT',
        title: 'Gelap dengan panduan IoT',
        instruction: 'Lampu ruangan tetap redup, 4 LED bantu ESP32 MENYALA, jaga jarak 20–60 cm.',
    },
    {
        id: 'normal_polos',
        num: 8,
        shortLabel: '8. Normal (polos)',
        title: 'Cahaya normal (latar polos)',
        instruction: 'Lampu ruangan normal di depan dinding polos (baseline untuk banding #9 & #10).',
    },
    {
        id: 'terang_polos',
        num: 9,
        shortLabel: '9. Terang (polos)',
        title: 'Cahaya terang (latar polos)',
        instruction: 'Lampu ruangan + pencahayaan tambahan terang di depan dinding polos.',
    },
    {
        id: 'normal_ramai',
        num: 10,
        shortLabel: '10. Ramai (normal)',
        title: 'Latar ramai pada cahaya normal',
        instruction: 'Cahaya ruangan normal dengan latar belakang ramai (rak/meja/benda), dibanding #8.',
    },
    {
        id: 'stres_ramai_gelap_iot',
        num: 11,
        shortLabel: '11. Stres (ramai+gelap+IoT)',
        title: 'Sel stres: latar ramai + gelap + panduan IoT',
        instruction: 'Latar ramai + lampu redup/gelap + 4 LED bantu ESP32 MENYALA + panduan jarak HC-SR04.',
    },
];

interface SampleRecord {
    conditionId: ConditionId;
    letter: string;
    detected: boolean;
    predicted: string | null;
    correct: boolean;
    confidence: number | null;
    rttMs: number | null;
    distanceCm: number | null;
    lux: number | null;
    timestamp: string;
}

type SampleStore = Record<ConditionId, Record<string, SampleRecord>>;

const EMPTY_STORE: SampleStore = {
    gelap_tanpa_iot: {},
    gelap_dengan_iot: {},
    normal_polos: {},
    terang_polos: {},
    normal_ramai: {},
    stres_ramai_gelap_iot: {},
};

const STORAGE_KEY = 'sibi_lab_six_conditions_v1';

// Uji McNemar eksak dua sisi menggunakan distribusi binomial(n = b + c, p = 0.5)
function exactMcNemarPValue(b: number, c: number): number {
    const n = b + c;
    if (n === 0) return 1.0;
    const kMin = Math.min(b, c);
    // Hitung sum_{i=0}^{kMin} C(n, i) * 0.5^n
    let log2Pow = -n * Math.LN2;
    let sum = 0;
    let logComb = 0;
    for (let i = 0; i <= kMin; i++) {
        if (i > 0) {
            logComb += Math.log(n - i + 1) - Math.log(i);
        }
        sum += Math.exp(logComb + log2Pow);
    }
    return Math.min(1.0, 2 * sum);
}

const MCNEMAR_PAIRS: { label: string; a: ConditionId; b: ConditionId; aName: string; bName: string }[] = [
    {
        label: 'Pengaruh Panduan IoT di Gelap (#6 vs #7)',
        a: 'gelap_tanpa_iot',
        b: 'gelap_dengan_iot',
        aName: '#6 Gelap tanpa IoT',
        bName: '#7 Gelap + IoT',
    },
    {
        label: 'Pengaruh Latar Ramai (#8 vs #10)',
        a: 'normal_polos',
        b: 'normal_ramai',
        aName: '#8 Normal polos',
        bName: '#10 Normal ramai',
    },
    {
        label: 'Normal vs Terang di Latar Polos (#8 vs #9)',
        a: 'normal_polos',
        b: 'terang_polos',
        aName: '#8 Normal polos',
        bName: '#9 Terang polos',
    },
    {
        label: 'Latar Ramai Normal vs Sel Stres (#10 vs #11)',
        a: 'normal_ramai',
        b: 'stres_ramai_gelap_iot',
        aName: '#10 Normal ramai',
        bName: '#11 Sel stres + IoT',
    },
];

export const SixConditionsPage: React.FC = () => {
    const iot = useIoTSensors();
    const { videoRef, isCameraActive, toggleCamera } = useCamera();
    const { isHandInArea, activeLandmarksRef } = useMediaPipeHands({ isCameraActive, videoRef });

    const [activeCond, setActiveCond] = useState<ConditionId>('gelap_tanpa_iot');
    const [targetLetter, setTargetLetter] = useState<string>('A');
    const [sessionId, setSessionId] = useState<string | null>(null);
    const [busy, setBusy] = useState(false);
    const [lastFeedback, setLastFeedback] = useState<string | null>(null);
    const [store, setStore] = useState<SampleStore>(() => {
        try {
            const raw = window.localStorage.getItem(STORAGE_KEY);
            if (!raw) return EMPTY_STORE;
            return { ...EMPTY_STORE, ...(JSON.parse(raw) as Partial<SampleStore>) };
        } catch {
            return EMPTY_STORE;
        }
    });

    useEffect(() => {
        try {
            window.localStorage.setItem(STORAGE_KEY, JSON.stringify(store));
        } catch {
            // abaikan kuota storage
        }
    }, [store]);

    const currentCondDef = CONDITIONS.find((c) => c.id === activeCond) ?? CONDITIONS[0];
    const condMap = store[activeCond] ?? {};

    // Otomatis pilih huruf pertama yang belum diambil saat pindah tab kondisi
    const handleSelectCondition = (cid: ConditionId) => {
        setActiveCond(cid);
        const existing = store[cid] ?? {};
        const nextMissing = LETTERS_24.find((l) => !existing[l]) ?? 'A';
        setTargetLetter(nextMissing);
        setLastFeedback(null);
    };

    const handleCapture = useCallback(async () => {
        if (!isCameraActive || busy) return;
        setBusy(true);
        setLastFeedback(null);

        try {
            const lm = activeLandmarksRef.current;
            let detected = false;
            let predicted: string | null = null;
            let confidence: number | null = null;
            let rttMs: number | null = null;

            if (lm && lm.length === 21) {
                detected = true;
                let sid = sessionId;
                if (!sid) {
                    try {
                        const s = await startSessionApi();
                        sid = s.session_id;
                    } catch {
                        sid = crypto.randomUUID();
                    }
                    setSessionId(sid);
                }
                const t0 = performance.now();
                const res = await predictSignApi({
                    session_id: sid,
                    landmarks: lm,
                    lux: iot.lux != null ? Math.round(iot.lux) : undefined,
                });
                rttMs = performance.now() - t0;
                predicted = res.predicted_class;
                confidence = res.confidence;
            }

            const correct = detected && predicted === targetLetter;
            const rec: SampleRecord = {
                conditionId: activeCond,
                letter: targetLetter,
                detected,
                predicted,
                correct,
                confidence,
                rttMs,
                distanceCm: iot.online ? iot.distanceCm : null,
                lux: iot.online ? iot.lux : null,
                timestamp: new Date().toISOString(),
            };

            setStore((prev) => {
                const updatedCond = { ...prev[activeCond], [targetLetter]: rec };
                const nextMissing = LETTERS_24.find((l) => !updatedCond[l]);
                if (nextMissing) setTargetLetter(nextMissing);
                return { ...prev, [activeCond]: updatedCond };
            });

            if (!detected) {
                setLastFeedback(`Huruf ${targetLetter}: Tangan TIDAK terdeteksi MediaPipe (dicatat gagal deteksi).`);
            } else if (correct) {
                setLastFeedback(
                    `Huruf ${targetLetter}: BENAR (${predicted}, confidence ${formatIdNumber(
                        (confidence ?? 0) * 100,
                        1
                    )}%).`
                );
            } else {
                setLastFeedback(
                    `Huruf ${targetLetter}: SALAH (terprediksi ${predicted}, confidence ${formatIdNumber(
                        (confidence ?? 0) * 100,
                        1
                    )}%).`
                );
            }
        } catch (err) {
            setLastFeedback(
                `Gagal mengirim ke backend: ${err instanceof Error ? err.message : 'network error'}`
            );
        } finally {
            setBusy(false);
        }
    }, [isCameraActive, busy, activeLandmarksRef, sessionId, iot.lux, iot.online, iot.distanceCm, targetLetter, activeCond]);

    // Shortcut keyboard Spasi untuk ambil sampel cepat
    useEffect(() => {
        const onKeyDown = (e: KeyboardEvent) => {
            if (e.code === 'Space' && isCameraActive && !busy) {
                const tag = (e.target as HTMLElement | null)?.tagName;
                if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || tag === 'BUTTON') {
                    return;
                }
                e.preventDefault();
                handleCapture();
            }
        };
        window.addEventListener('keydown', onKeyDown);
        return () => window.removeEventListener('keydown', onKeyDown);
    }, [isCameraActive, busy, handleCapture]);

    const summaryRows = useMemo(() => {
        return CONDITIONS.map((c) => {
            const recs = Object.values(store[c.id] ?? {});
            const n = recs.length;
            const det = recs.filter((r) => r.detected).length;
            const corr = recs.filter((r) => r.correct).length;
            const confs = recs.filter((r) => r.confidence != null).map((r) => (r.confidence ?? 0) * 100);
            const dists = recs.filter((r) => r.distanceCm != null).map((r) => r.distanceCm as number);
            const luxs = recs.filter((r) => r.lux != null).map((r) => r.lux as number);
            const avg = (arr: number[]) =>
                arr.length ? arr.reduce((a, b) => a + b, 0) / arr.length : null;
            return {
                cond: c,
                n,
                det,
                corr,
                detRatePct: n > 0 ? (det / n) * 100 : null,
                e2eAccPct: n > 0 ? (corr / n) * 100 : null,
                condAccPct: det > 0 ? (corr / det) * 100 : null,
                avgConfPct: avg(confs),
                avgDistCm: avg(dists),
                avgLux: avg(luxs),
            };
        });
    }, [store]);

    const mcnemarRows = useMemo(() => {
        return MCNEMAR_PAIRS.map((pair) => {
            const mapA = store[pair.a] ?? {};
            const mapB = store[pair.b] ?? {};
            let paired = 0;
            let bothCorrect = 0;
            let bOnlyA = 0;
            let cOnlyB = 0;
            let bothWrong = 0;
            for (const l of LETTERS_24) {
                const ra = mapA[l];
                const rb = mapB[l];
                if (!ra || !rb) continue;
                paired++;
                if (ra.correct && rb.correct) bothCorrect++;
                else if (ra.correct && !rb.correct) bOnlyA++;
                else if (!ra.correct && rb.correct) cOnlyB++;
                else bothWrong++;
            }
            const pVal = paired > 0 ? exactMcNemarPValue(bOnlyA, cOnlyB) : null;
            return { ...pair, paired, bothCorrect, bOnlyA, cOnlyB, bothWrong, pVal };
        });
    }, [store]);

    const totalSamples = summaryRows.reduce((acc, r) => acc + r.n, 0);

    const handleExportCsv = () => {
        const rows: (string | number | null | undefined)[][] = [];
        for (const c of CONDITIONS) {
            const map = store[c.id] ?? {};
            for (const l of LETTERS_24) {
                const r = map[l];
                if (!r) continue;
                rows.push([
                    c.num,
                    c.title,
                    r.letter,
                    r.detected ? 1 : 0,
                    r.predicted ?? '',
                    r.correct ? 1 : 0,
                    r.confidence != null ? (r.confidence * 100).toFixed(2) : '',
                    r.rttMs != null ? r.rttMs.toFixed(1) : '',
                    r.distanceCm != null ? r.distanceCm.toFixed(1) : '',
                    r.lux != null ? Math.round(r.lux) : '',
                    r.timestamp,
                ]);
            }
        }
        downloadCsv(
            'bab4_uji_6_kondisi_citra_iot_24huruf.csv',
            [
                'No',
                'Kondisi',
                'Huruf Target',
                'Terdeteksi MediaPipe',
                'Prediksi S-GCN',
                'Benar',
                'Confidence (%)',
                'RTT (ms)',
                'Jarak HC-SR04 (cm)',
                'Cahaya LDR (lx)',
                'Timestamp',
            ],
            rows
        );
    };

    const distStatus = classifyDistance(iot.distanceCm);

    return (
        <LabLayout
            title="Uji 6 Kondisi Pencahayaan, Latar & Panduan IoT (Pengujian 6–11)"
            subtitle="24 huruf SIBI statis (A–Y tanpa J, Z) per kondisi. Tekan Spasi untuk ambil sampel cepat."
            esp32Online={iot.online}
            lastSeen={iot.lastSeenAt}
            onExportCsv={handleExportCsv}
            exportDisabled={totalSamples === 0}
        >
            <div className="space-y-4">
                {/* 6 Tab Kondisi */}
                <div className="grid grid-cols-2 sm:grid-cols-3 xl:grid-cols-6 gap-2">
                    {CONDITIONS.map((c) => {
                        const count = Object.keys(store[c.id] ?? {}).length;
                        const active = activeCond === c.id;
                        return (
                            <button
                                key={c.id}
                                type="button"
                                onClick={() => handleSelectCondition(c.id)}
                                className={`text-left p-2.5 rounded-lg border text-xs transition-colors cursor-pointer ${
                                    active
                                        ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 border-zinc-900 dark:border-zinc-100'
                                        : 'bg-white dark:bg-[#111113] text-zinc-700 dark:text-zinc-300 border-zinc-200 dark:border-zinc-800 hover:border-zinc-400'
                                }`}
                            >
                                <div className="font-semibold leading-tight">{c.shortLabel}</div>
                                <div
                                    className={`mt-1 text-[10px] font-mono ${
                                        count === 24
                                            ? active
                                                ? 'text-emerald-300 dark:text-emerald-700'
                                                : 'text-emerald-500'
                                            : 'opacity-70'
                                    }`}
                                >
                                    {count}/24 huruf
                                </div>
                            </button>
                        );
                    })}
                </div>

                {/* Area Akuisisi Kamera + Kontrol 24 Huruf */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
                    {/* Viewfinder Kamera */}
                    <div className="lg:col-span-7 bg-white dark:bg-[#111113] rounded-xl border border-zinc-200 dark:border-zinc-800 p-4 space-y-3">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                            <div>
                                <h3 className="text-sm font-semibold text-zinc-900 dark:text-zinc-100">
                                    {currentCondDef.num}. {currentCondDef.title}
                                </h3>
                                <p className="text-xs text-zinc-500">{currentCondDef.instruction}</p>
                            </div>
                            <button
                                type="button"
                                onClick={toggleCamera}
                                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium cursor-pointer ${
                                    isCameraActive
                                        ? 'bg-rose-600 hover:bg-rose-700 text-white'
                                        : 'bg-emerald-600 hover:bg-emerald-700 text-white'
                                }`}
                            >
                                {isCameraActive ? (
                                    <>
                                        <CameraOff className="w-3.5 h-3.5" /> Matikan Kamera
                                    </>
                                ) : (
                                    <>
                                        <Camera className="w-3.5 h-3.5" /> Mulai Kamera
                                    </>
                                )}
                            </button>
                        </div>

                        <div className="relative aspect-video bg-zinc-950 rounded-lg overflow-hidden border border-zinc-800 flex items-center justify-center">
                            {isCameraActive ? (
                                <video
                                    ref={videoRef}
                                    autoPlay
                                    playsInline
                                    muted
                                    className="w-full h-full object-cover transform scale-x-[-1]"
                                />
                            ) : (
                                <span className="text-xs text-zinc-500 font-mono">
                                    Klik &quot;Mulai Kamera&quot; untuk mulai pengambilan 24 huruf
                                </span>
                            )}

                            {/* Badge Status MediaPipe & ESP32 */}
                            <div className="absolute top-2.5 left-2.5 flex flex-wrap gap-1.5 text-[10px] font-mono">
                                <span
                                    className={`px-2 py-0.5 rounded bg-zinc-950/85 border ${
                                        isHandInArea
                                            ? 'text-emerald-400 border-emerald-500/40'
                                            : 'text-amber-400 border-amber-500/40'
                                    }`}
                                >
                                    {isHandInArea ? 'TANGAN TERDETEKSI' : 'MENCARI TANGAN'}
                                </span>
                                <span className="px-2 py-0.5 rounded bg-zinc-950/85 border border-zinc-700 text-zinc-200">
                                    DIST:{' '}
                                    {iot.online && iot.distanceCm != null
                                        ? `${iot.distanceCm.toFixed(1)} cm (${distStatus})`
                                        : '-'}
                                </span>
                                <span className="px-2 py-0.5 rounded bg-zinc-950/85 border border-zinc-700 text-zinc-200">
                                    LUX: {iot.online && iot.lux != null ? `${Math.round(iot.lux)} lx` : '-'}
                                </span>
                            </div>
                        </div>

                        {/* Kontrol cepat LED Bantu ESP32 saat USB aktif */}
                        {iot.online && iot.source === 'usb' && (
                            <div className="flex items-center justify-between text-xs bg-zinc-50 dark:bg-zinc-900/60 px-3 py-2 rounded-lg border border-zinc-200 dark:border-zinc-800">
                                <span className="text-zinc-500">Kontrol cepat LED Bantu ESP32 (USB):</span>
                                <div className="inline-flex gap-1">
                                    {(['on', 'off', 'auto'] as const).map((m) => (
                                        <button
                                            key={m}
                                            type="button"
                                            onClick={() => iot.setUsbLedMode(m)}
                                            className={`px-2.5 py-1 rounded text-[10px] font-mono uppercase cursor-pointer ${
                                                iot.ledMode === m
                                                    ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 font-semibold'
                                                    : 'bg-zinc-200 dark:bg-zinc-800 text-zinc-600 dark:text-zinc-300'
                                            }`}
                                        >
                                            {m}
                                        </button>
                                    ))}
                                </div>
                            </div>
                        )}
                    </div>

                    {/* Panel Target Huruf & Grid 24 Huruf */}
                    <div className="lg:col-span-5 bg-white dark:bg-[#111113] rounded-xl border border-zinc-200 dark:border-zinc-800 p-4 flex flex-col justify-between gap-4">
                        <div className="space-y-3">
                            <div className="flex items-center justify-between">
                                <span className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                                    Target Huruf Saat Ini
                                </span>
                                <button
                                    type="button"
                                    onClick={() => {
                                        if (
                                            window.confirm(
                                                `Reset seluruh 24 huruf pada kondisi "${currentCondDef.title}"?`
                                            )
                                        ) {
                                            setStore((prev) => ({ ...prev, [activeCond]: {} }));
                                            setTargetLetter('A');
                                        }
                                    }}
                                    className="inline-flex items-center gap-1 text-[11px] text-zinc-500 hover:text-rose-500 cursor-pointer"
                                >
                                    <RotateCcw className="w-3 h-3" /> Reset Kondisi Ini
                                </button>
                            </div>

                            <div className="flex items-center justify-between bg-zinc-50 dark:bg-zinc-900 rounded-xl p-4 border border-zinc-200 dark:border-zinc-800">
                                <div className="text-5xl font-bold font-mono text-zinc-900 dark:text-zinc-100">
                                    {targetLetter}
                                </div>
                                <button
                                    type="button"
                                    disabled={!isCameraActive || busy}
                                    onClick={handleCapture}
                                    className="px-4 py-2.5 rounded-lg text-xs font-semibold bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 text-white cursor-pointer"
                                >
                                    {busy ? 'Memproses...' : 'Ambil Sampel (Spasi)'}
                                </button>
                            </div>

                            {lastFeedback && (
                                <p className="text-xs font-mono px-3 py-2 rounded-lg bg-zinc-100 dark:bg-zinc-900 text-zinc-700 dark:text-zinc-300">
                                    {lastFeedback}
                                </p>
                            )}

                            {/* Grid 24 Huruf */}
                            <div>
                                <div className="text-[11px] text-zinc-500 mb-1.5">
                                    Klik huruf mana saja untuk memilih / mengulang sampel:
                                </div>
                                <div className="grid grid-cols-6 gap-1.5">
                                    {LETTERS_24.map((l) => {
                                        const rec = condMap[l];
                                        const isTarget = l === targetLetter;
                                        let cls =
                                            'bg-zinc-100 dark:bg-zinc-900 text-zinc-600 dark:text-zinc-400 border-zinc-200 dark:border-zinc-800';
                                        if (rec) {
                                            if (!rec.detected) {
                                                cls =
                                                    'bg-rose-500/15 text-rose-600 dark:text-rose-400 border-rose-500/40';
                                            } else if (rec.correct) {
                                                cls =
                                                    'bg-emerald-500/15 text-emerald-700 dark:text-emerald-400 border-emerald-500/40';
                                            } else {
                                                cls =
                                                    'bg-amber-500/15 text-amber-700 dark:text-amber-400 border-amber-500/40';
                                            }
                                        }
                                        return (
                                            <button
                                                key={l}
                                                type="button"
                                                onClick={() => setTargetLetter(l)}
                                                className={`py-1.5 rounded-md border text-xs font-mono font-semibold cursor-pointer ${cls} ${
                                                    isTarget ? 'ring-2 ring-zinc-900 dark:ring-zinc-100' : ''
                                                }`}
                                            >
                                                {l}
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        </div>

                        <div className="flex flex-wrap gap-3 text-[10px] text-zinc-500 pt-2 border-t border-zinc-200 dark:border-zinc-800">
                            <span className="inline-flex items-center gap-1">
                                <CheckCircle2 className="w-3 h-3 text-emerald-500" /> Benar
                            </span>
                            <span className="inline-flex items-center gap-1">
                                <AlertCircle className="w-3 h-3 text-amber-500" /> Terdeteksi tapi salah
                            </span>
                            <span className="inline-flex items-center gap-1">
                                <XCircle className="w-3 h-3 text-rose-500" /> Gagal deteksi MediaPipe
                            </span>
                        </div>
                    </div>
                </div>

                {/* Tabel Rekap 6 Kondisi */}
                <div className="bg-white dark:bg-[#111113] rounded-xl border border-zinc-200 dark:border-zinc-800 overflow-hidden">
                    <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800">
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                            Rekap Performa 6 Kondisi (Total {totalSamples}/144 sampel)
                        </h3>
                    </div>
                    <div className="overflow-x-auto">
                        <table className="w-full text-xs text-left">
                            <thead className="bg-zinc-50 dark:bg-zinc-900/60 text-zinc-500 uppercase text-[10px]">
                                <tr>
                                    <th className="px-3 py-2.5">Kondisi Pengujian</th>
                                    <th className="px-3 py-2.5 text-right">Sampel</th>
                                    <th className="px-3 py-2.5 text-right">Detection Rate</th>
                                    <th className="px-3 py-2.5 text-right">Akurasi End-to-End</th>
                                    <th className="px-3 py-2.5 text-right">Akurasi Kondisional</th>
                                    <th className="px-3 py-2.5 text-right">Conf. Rata-rata</th>
                                    <th className="px-3 py-2.5 text-right">Jarak / Lux</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 font-mono tabular-nums">
                                {summaryRows.map((r) => (
                                    <tr key={r.cond.id}>
                                        <td className="px-3 py-2.5 font-sans font-medium text-zinc-900 dark:text-zinc-100">
                                            {r.cond.num}. {r.cond.title}
                                        </td>
                                        <td className="px-3 py-2.5 text-right">{r.n}/24</td>
                                        <td className="px-3 py-2.5 text-right">
                                            {r.detRatePct != null
                                                ? `${formatIdNumber(r.detRatePct, 1)}% (${r.det}/${r.n})`
                                                : '-'}
                                        </td>
                                        <td className="px-3 py-2.5 text-right font-semibold">
                                            {r.e2eAccPct != null
                                                ? `${formatIdNumber(r.e2eAccPct, 1)}% (${r.corr}/${r.n})`
                                                : '-'}
                                        </td>
                                        <td className="px-3 py-2.5 text-right">
                                            {r.condAccPct != null
                                                ? `${formatIdNumber(r.condAccPct, 1)}%`
                                                : '-'}
                                        </td>
                                        <td className="px-3 py-2.5 text-right">
                                            {r.avgConfPct != null ? `${formatIdNumber(r.avgConfPct, 1)}%` : '-'}
                                        </td>
                                        <td className="px-3 py-2.5 text-right text-zinc-500">
                                            {r.avgDistCm != null ? `${formatIdNumber(r.avgDistCm, 1)} cm` : '-'} /{' '}
                                            {r.avgLux != null ? `${Math.round(r.avgLux)} lx` : '-'}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>

                {/* Tabel Uji McNemar Eksak */}
                <div className="bg-white dark:bg-[#111113] rounded-xl border border-zinc-200 dark:border-zinc-800 overflow-hidden">
                    <div className="px-4 py-3 border-b border-zinc-200 dark:border-zinc-800">
                        <h3 className="text-xs font-semibold uppercase tracking-wider text-zinc-500">
                            Uji McNemar Eksak (Perbandingan Berpasangan per Huruf)
                        </h3>
                    </div>
                    <div className="overflow-x-auto">
                        <table className="w-full text-xs text-left">
                            <thead className="bg-zinc-50 dark:bg-zinc-900/60 text-zinc-500 uppercase text-[10px]">
                                <tr>
                                    <th className="px-3 py-2.5">Pasangan Uji (A vs B)</th>
                                    <th className="px-3 py-2.5 text-right">Pasangan (n)</th>
                                    <th className="px-3 py-2.5 text-right">b (A benar, B salah)</th>
                                    <th className="px-3 py-2.5 text-right">c (A salah, B benar)</th>
                                    <th className="px-3 py-2.5 text-right">p-value Eksak</th>
                                    <th className="px-3 py-2.5">Kesimpulan (α = 0,05)</th>
                                </tr>
                            </thead>
                            <tbody className="divide-y divide-zinc-200 dark:divide-zinc-800 font-mono tabular-nums">
                                {mcnemarRows.map((m) => (
                                    <tr key={m.label}>
                                        <td className="px-3 py-2.5 font-sans">
                                            <div className="font-medium text-zinc-900 dark:text-zinc-100">
                                                {m.label}
                                            </div>
                                            <div className="text-[10px] text-zinc-500">
                                                A: {m.aName} | B: {m.bName}
                                            </div>
                                        </td>
                                        <td className="px-3 py-2.5 text-right">{m.paired}/24</td>
                                        <td className="px-3 py-2.5 text-right">{m.bOnlyA}</td>
                                        <td className="px-3 py-2.5 text-right">{m.cOnlyB}</td>
                                        <td className="px-3 py-2.5 text-right">
                                            {m.pVal != null ? formatIdNumber(m.pVal, 4) : '-'}
                                        </td>
                                        <td className="px-3 py-2.5 font-sans">
                                            {m.paired === 0 ? (
                                                <span className="text-zinc-400">Belum ada pasangan</span>
                                            ) : m.pVal != null && m.pVal < 0.05 ? (
                                                <span className="text-emerald-600 dark:text-emerald-400 font-semibold">
                                                    Signifikan (p &lt; 0,05)
                                                </span>
                                            ) : (
                                                <span className="text-zinc-500">
                                                    Tidak signifikan (p ≥ 0,05)
                                                </span>
                                            )}
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            </div>
        </LabLayout>
    );
};

export default SixConditionsPage;
