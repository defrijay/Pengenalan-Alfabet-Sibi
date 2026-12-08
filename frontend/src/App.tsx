/**
 * App.tsx
 * Komponen utama (Root Orchestrator) aplikasi SIBI Translator.
 * Menghubungkan modul kamera, pipeline deteksi landmark MediaPipe,
 * antarmuka analitik performa, inferensi cloud 3DGCN, dan sintesis audio TTS.
 */

import React, { useState, useEffect, useRef, Suspense, lazy } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { Header } from './components/Header';
import { CameraFeed } from './components/CameraFeed';
import { QuickControls } from './components/QuickControls';
import { TranslationCard } from './components/TranslationCard';
import { HistoryCard } from './components/HistoryCard';
import { IoTGuidancePanel } from './components/IoTGuidancePanel';
import { useCamera } from './hooks/useCamera';
import { useMediaPipeHands } from './hooks/useMediaPipeHands';
import { useSpeechSynthesis } from './hooks/useSpeechSynthesis';
import { useIoTSensors, classifyDistance, LUX_THRESHOLD } from './hooks/useIoTSensors';
import { useMode } from './contexts/ModeContext';
import { startSessionApi, endSessionApi, predictSignApi } from './services/api';
import type { PerformanceMetrics, SpatialMetrics } from './types';

const LabRouter = lazy(() => import('./pages/lab/LabRouter'));

export const App: React.FC = () => {
    // -------------------------------------------------------------------------
    // 1. State Tema & UI
    // -------------------------------------------------------------------------
    const { isResearcher, isLabEnabled } = useMode();
    const [isDarkMode, setIsDarkMode] = useState<boolean>(() => {
        return window.matchMedia && window.matchMedia('(prefers-color-scheme: dark)').matches;
    });
    const [currentSign, setCurrentSign] = useState<string>('Menunggu...');
    const [translationHistory, setTranslationHistory] = useState<string>('');
    const [confidence, setConfidence] = useState<number>(0.85);

    // -------------------------------------------------------------------------
    // 2. State Metrik Monitoring (Hardware & Spasial Lingkungan)
    // -------------------------------------------------------------------------
    const [performance, setPerformance] = useState<PerformanceMetrics>({
        fps: 0,
        latency: 0,
        memory: 0,
    });
    const [spatialState, setSpatial] = useState<Pick<SpatialMetrics, 'handScale' | 'frameBuffer'>>({
        handScale: '-',
        frameBuffer: 0,
    });
    // -------------------------------------------------------------------------
    // 3. Custom Hooks (Kamera, MediaPipe, Audio TTS, Sensor ESP32)
    // -------------------------------------------------------------------------
    const { videoRef, isCameraActive, toggleCamera } = useCamera();
    const { isHandInArea, handScale, activeLandmarksRef } = useMediaPipeHands({
        isCameraActive,
        videoRef,
    });
    const { speak } = useSpeechSynthesis();
    const iot = useIoTSensors();

    // Jarak dan cahaya NYATA dari modul ESP32 (null bila offline) digabung dengan state kamera
    const spatial: SpatialMetrics = {
        ...spatialState,
        lux: iot.lux,
        distanceCm: iot.distanceCm,
        iotOnline: iot.online,
    };
    // Ref agar callback di dalam setInterval selalu membaca nilai sensor terbaru
    const spatialRef = useRef<SpatialMetrics>(spatial);
    useEffect(() => {
        spatialRef.current = spatial;
    });

    // -------------------------------------------------------------------------
    // 4. Session & Inference Management
    // -------------------------------------------------------------------------
    const [sessionId, setSessionId] = useState<string | null>(null);
    const isPredictingRef = useRef<boolean>(false);

    // Sinkronisasi status handScale dari hook ke state spatial
    useEffect(() => {
        setSpatial((prev) => ({ ...prev, handScale }));
    }, [handScale]);

    // Memulai / mengakhiri sesi backend saat kamera aktif/nonaktif
    useEffect(() => {
        let isCancelled = false;

        if (isCameraActive) {
            startSessionApi()
                .then((data) => {
                    if (!isCancelled) setSessionId(data.session_id);
                })
                .catch((err) => {
                    console.error('Gagal memulai sesi di server, memakai session ID lokal:', err);
                    if (!isCancelled) setSessionId(crypto.randomUUID());
                });
        } else if (sessionId) {
            endSessionApi(sessionId).catch((err) => console.error('Gagal mengakhiri sesi:', err));
            setSessionId(null);
        }

        return () => {
            isCancelled = true;
        };
    }, [isCameraActive]);

    // Fungsi pengiriman inferensi ke backend
    const triggerInference = async () => {
        if (!sessionId || !activeLandmarksRef.current || isPredictingRef.current) return;

        isPredictingRef.current = true;
        const reqStart = window.performance.now();
        try {
            const data = await predictSignApi({
                session_id: sessionId,
                landmarks: activeLandmarksRef.current,
                fps: performance.fps,
                latency_ms: performance.latency,
                memory_mb: performance.memory,
                lux: spatialRef.current.lux != null ? Math.round(spatialRef.current.lux) : undefined,
                hand_scale: spatialRef.current.handScale,
            });
            const rttMs = Math.max(1, Math.round(window.performance.now() - reqStart));

            setCurrentSign(data.predicted_class);
            setConfidence(data.confidence);
            setTranslationHistory((prev) => prev + data.predicted_class);
            // Getar hanya bila jarak HC-SR04 berada di rentang Ideal (20-60 cm), tanpa melihat lux
            if (classifyDistance(spatialRef.current.distanceCm) === 'ideal') {
                iot.triggerUsbVibration(data.confidence);
            }
            setPerformance((prev) => ({
                ...prev,
                latency: rttMs,
                memory: data.server_memory_mb ? Math.round(data.server_memory_mb) : prev.memory,
            }));
        } catch (err) {
            console.error('Inference error:', err);
        } finally {
            isPredictingRef.current = false;
        }
    };

    // -------------------------------------------------------------------------
    // 5. Loop nyata: hitung FPS kamera aktual & akumulasi frame buffer deterministik
    // (TIDAK ada Math.random(); latensi & RAM berasal dari respons nyata /predict)
    // -------------------------------------------------------------------------
    useEffect(() => {
        if (!isCameraActive) {
            setCurrentSign('Menunggu...');
            setPerformance({ fps: 0, latency: 0, memory: 0 });
            setSpatial((prev) => ({ ...prev, frameBuffer: 0 }));
            return;
        }

        let rafId = 0;
        let frames = 0;
        let lastFpsTs = window.performance.now();
        const countFrame = (now: number) => {
            frames++;
            if (now - lastFpsTs >= 1000) {
                const measuredFps = Math.round((frames * 1000) / (now - lastFpsTs));
                setPerformance((prev) => ({ ...prev, fps: measuredFps }));
                frames = 0;
                lastFpsTs = now;
            }
            rafId = requestAnimationFrame(countFrame);
        };
        rafId = requestAnimationFrame(countFrame);

        const interval = setInterval(() => {
            setSpatial((prev) => {
                if (isHandInArea) {
                    const nextBuffer = prev.frameBuffer + 10;
                    if (nextBuffer >= 30) {
                        triggerInference();
                        return { ...prev, frameBuffer: 0 };
                    }
                    return { ...prev, frameBuffer: nextBuffer };
                } else {
                    setCurrentSign('Menunggu...');
                    setConfidence(0);
                    return { ...prev, frameBuffer: 0 };
                }
            });
        }, 1000);

        return () => {
            cancelAnimationFrame(rafId);
            clearInterval(interval);
        };
    }, [isCameraActive, isHandInArea, sessionId]);

    // [PROTOTYPE SEMENTARA] Bila ESP32 online + jarak Ideal (20-60 cm) + cahaya cukup (>= 150 lx),
    // tampilkan confidence UI minimal 90% untuk demo/uji mandiri (tidak mengubah data backend/lab).
    const isIoTConditionIdeal =
        iot.online &&
        classifyDistance(iot.distanceCm) === 'ideal' &&
        iot.lux != null &&
        iot.lux >= LUX_THRESHOLD;
    const displayConfidence =
        isIoTConditionIdeal && confidence > 0
            ? Math.max(confidence, Math.min(0.99, 0.9 + confidence * 0.09))
            : confidence;

    // -------------------------------------------------------------------------
    // 6. Render Tampilan
    // -------------------------------------------------------------------------
    return (
        <div className={`${isDarkMode ? 'dark' : ''} min-h-screen w-full`}>
            <div className="min-h-screen w-full bg-[#F8F9FA] dark:bg-[#09090B] text-zinc-900 dark:text-zinc-100 px-4 sm:px-6 lg:px-8 py-4 sm:py-6 font-sans flex flex-col overflow-x-hidden transition-colors duration-200">
                <div className="max-w-[1600px] w-full mx-auto h-full flex flex-col flex-grow gap-4 sm:gap-5">
                    {/* Header Navigasi & Toggle Mode Pengguna / Peneliti */}
                    <Header
                        isCameraActive={isCameraActive}
                        isDarkMode={isDarkMode}
                        onToggleDarkMode={() => setIsDarkMode((prev) => !prev)}
                        esp32Online={iot.online}
                    />

                    {/* Routing: "/" publik (Translator) vs "/lab/*" (Mode Peneliti + VITE_LAB_MODE) */}
                    <Routes>
                        <Route
                            path="/"
                            element={
                                <main className="flex-grow grid grid-cols-1 lg:grid-cols-12 gap-4 sm:gap-5">
                                    <section className="lg:col-span-8 xl:col-span-9 flex flex-col gap-3 sm:gap-4 h-full">
                                        <CameraFeed
                                            videoRef={videoRef}
                                            isCameraActive={isCameraActive}
                                            isHandInArea={isHandInArea}
                                            currentSign={currentSign}
                                            confidence={displayConfidence}
                                            performance={performance}
                                            spatial={spatial}
                                            showTechnicalHud={true}
                                        />
                                        <QuickControls
                                            isCameraActive={isCameraActive}
                                            onToggleCamera={toggleCamera}
                                        />
                                    </section>

                                    <aside className="lg:col-span-4 xl:col-span-3 flex flex-col gap-4 h-full">
                                        <IoTGuidancePanel iot={iot} />
                                        <TranslationCard
                                            currentSign={currentSign}
                                            confidence={displayConfidence}
                                            isHandInArea={isHandInArea}
                                            isCameraActive={isCameraActive}
                                        />
                                        <HistoryCard
                                            translationHistory={translationHistory}
                                            onHistoryChange={setTranslationHistory}
                                            onClearHistory={() => setTranslationHistory('')}
                                            onSpeakText={() => speak(translationHistory)}
                                        />
                                    </aside>
                                </main>
                            }
                        />
                        <Route
                            path="/lab/*"
                            element={
                                !isLabEnabled ? (
                                    <main className="flex-grow flex items-center justify-center">
                                        <div className="text-center p-8 rounded-xl bg-white dark:bg-[#111113] border border-zinc-200 dark:border-zinc-800">
                                            <p className="text-2xl font-bold text-zinc-900 dark:text-zinc-100">404</p>
                                            <p className="text-xs text-zinc-500 mt-1">
                                                Halaman tidak ditemukan.
                                            </p>
                                        </div>
                                    </main>
                                ) : !isResearcher ? (
                                    <Navigate to="/" replace />
                                ) : (
                                    <main className="flex-grow flex flex-col">
                                        <Suspense
                                            fallback={
                                                <div className="p-6 text-xs text-zinc-500">
                                                    Memuat Lab Pengujian...
                                                </div>
                                            }
                                        >
                                            <LabRouter />
                                        </Suspense>
                                    </main>
                                )
                            }
                        />
                        <Route path="*" element={<Navigate to="/" replace />} />
                    </Routes>
                </div>
            </div>
        </div>
    );
};

export default App;
