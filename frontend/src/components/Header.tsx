/**
 * components/Header.tsx
 * Top-bar aplikasi dengan toggle Mode Pengguna / Mode Peneliti (terverifikasi backend),
 * indikator status kamera (khusus Mode Peneliti), dan pengalih tema.
 */

import React from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
    Hand,
    Sun,
    Moon,
    User,
    FlaskConical,
    Wifi,
    WifiOff,
} from 'lucide-react';
import { useMode } from '../contexts/ModeContext';
import { endExperimentRunApi } from '../services/labApi';

interface HeaderProps {
    isCameraActive: boolean;
    isDarkMode: boolean;
    onToggleDarkMode: () => void;
    esp32Online?: boolean;
    showResearcherToggle?: boolean;
}

export const Header: React.FC<HeaderProps> = ({
    isCameraActive,
    isDarkMode,
    onToggleDarkMode,
    esp32Online = false,
    showResearcherToggle = false,
}) => {
    const {
        isResearcher,
        isLabEnabled,
        activeRunId,
        enterResearcherMode,
        exitResearcherMode,
    } = useMode();
    const navigate = useNavigate();
    const location = useLocation();

    const handleSelectUserMode = async () => {
        if (!isResearcher) return;
        if (activeRunId) {
            const ok = window.confirm(
                'Sesi eksperimen sedang berjalan. Tutup sesi aktif (data yang sudah tersimpan tetap aman) dan kembali ke Mode Pengguna?'
            );
            if (!ok) return;
            try {
                await endExperimentRunApi(activeRunId);
            } catch {
                // tetap lanjut keluar mode peneliti meski jaringan gagal
            }
        }
        exitResearcherMode();
        navigate('/');
    };

    const handleSelectResearcherMode = () => {
        if (isResearcher) return;
        enterResearcherMode();
    };

    const isOnLabRoute = location.pathname.startsWith('/lab');

    return (
        <>
            {isResearcher && (
                <div
                    role="status"
                    className="flex items-center justify-between px-4 py-1.5 rounded-lg bg-amber-500/15 dark:bg-amber-500/20 border border-amber-400/50 text-amber-900 dark:text-amber-200 text-xs font-semibold tracking-wide"
                >
                    <span className="inline-flex items-center gap-1.5">
                        <FlaskConical className="w-3.5 h-3.5" />
                        MODE PENELITI — Fitur pengujian Bab 4 &amp; HUD teknis aktif
                    </span>
                    {isLabEnabled && (
                        <button
                            type="button"
                            onClick={() => navigate(isOnLabRoute ? '/' : '/lab')}
                            className="underline hover:opacity-80 cursor-pointer"
                        >
                            {isOnLabRoute ? 'Kembali ke Translator' : 'Buka Lab Pengujian'}
                        </button>
                    )}
                </div>
            )}

            <header className="flex-none flex flex-col md:flex-row justify-between items-start md:items-center bg-white dark:bg-[#111113] px-4 py-3 sm:px-5 sm:py-3.5 rounded-xl border border-zinc-200 dark:border-zinc-800 shadow-[0_1px_2px_rgba(0,0,0,0.04)] gap-3 md:gap-4">
                {/* Identitas Sistem */}
                <div className="flex items-center gap-3">
                    <div className="w-9 h-9 rounded-lg bg-zinc-900 dark:bg-zinc-100 flex items-center justify-center border border-zinc-800 dark:border-zinc-200 shrink-0">
                        <Hand className="w-4 h-4 text-zinc-100 dark:text-zinc-900" strokeWidth={2} />
                    </div>
                    <div>
                        <div className="flex items-center gap-2">
                            <h1 className="text-base sm:text-lg font-semibold tracking-tight text-zinc-900 dark:text-zinc-100">
                                SIBI Translator
                            </h1>
                            {isResearcher && (
                                <span className="inline-flex items-center px-1.5 py-0.5 rounded text-[10px] font-mono font-semibold bg-amber-100 dark:bg-amber-900/50 text-amber-800 dark:text-amber-200 border border-amber-300 dark:border-amber-700">
                                    MODE PENELITI
                                </span>
                            )}
                        </div>
                        <p className="text-[11px] text-zinc-500 dark:text-zinc-400 font-normal tracking-tight">
                            Penerjemah Alfabet SIBI (S-GCN)
                        </p>
                    </div>
                </div>

                {/* Kontrol Mode, Status & Tema */}
                <div className="flex flex-wrap items-center gap-2.5 w-full md:w-auto justify-between md:justify-end">
                    {/* Toggle 2 posisi: Pengguna / Peneliti (disembunyikan sementara) */}
                    {showResearcherToggle && (
                        <div
                            role="group"
                            aria-label="Mode Aplikasi"
                            className="flex items-center bg-zinc-100/90 dark:bg-[#18181B] p-1 rounded-lg border border-zinc-200/80 dark:border-zinc-800 gap-0.5"
                        >
                            <button
                                type="button"
                                onClick={handleSelectUserMode}
                                aria-pressed={!isResearcher}
                                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                                    !isResearcher
                                        ? 'bg-emerald-600 text-white shadow-sm'
                                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                                }`}
                            >
                                <User className="w-3.5 h-3.5" />
                                <span>Pengguna</span>
                            </button>
                            <button
                                type="button"
                                onClick={handleSelectResearcherMode}
                                aria-pressed={isResearcher}
                                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-md text-xs font-medium transition-colors cursor-pointer ${
                                    isResearcher
                                        ? 'bg-amber-600 text-white shadow-sm'
                                        : 'text-zinc-600 dark:text-zinc-400 hover:text-zinc-900 dark:hover:text-zinc-100'
                                }`}
                            >
                                <FlaskConical className="w-3.5 h-3.5" />
                                <span>Peneliti</span>
                            </button>
                        </div>
                    )}

                    <div className="flex items-center gap-2">
                        {/* Badge teknis hanya muncul di Mode Peneliti */}
                        {isResearcher && (
                            <>
                                <div
                                    className={`hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-md text-[11px] font-mono font-medium border ${
                                        esp32Online
                                            ? 'bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800/60'
                                            : 'bg-zinc-100/80 dark:bg-[#18181B] text-zinc-500 dark:text-zinc-400 border-zinc-200 dark:border-zinc-800'
                                    }`}
                                >
                                    {esp32Online ? (
                                        <Wifi className="w-3 h-3" />
                                    ) : (
                                        <WifiOff className="w-3 h-3" />
                                    )}
                                    <span>{esp32Online ? 'ESP32:ONLINE' : 'ESP32:OFFLINE'}</span>
                                </div>
                                <div
                                    className={`hidden sm:inline-flex items-center gap-2 px-2.5 py-1.5 rounded-md text-[11px] font-mono font-medium border ${
                                        isCameraActive
                                            ? 'bg-emerald-50/70 dark:bg-emerald-950/30 text-emerald-700 dark:text-emerald-400 border-emerald-200 dark:border-emerald-800/60'
                                            : 'bg-zinc-100/80 dark:bg-[#18181B] text-zinc-500 dark:text-zinc-400 border-zinc-200 dark:border-zinc-800'
                                    }`}
                                >
                                    <span
                                        className={`w-1.5 h-1.5 rounded-full ${
                                            isCameraActive
                                                ? 'bg-emerald-500 animate-pulse'
                                                : 'bg-zinc-400 dark:bg-zinc-600'
                                        }`}
                                    />
                                    {isCameraActive ? 'CAM:ONLINE' : 'CAM:STANDBY'}
                                </div>
                            </>
                        )}

                        <button
                            type="button"
                            onClick={onToggleDarkMode}
                            aria-label="Ganti Tema Terang / Gelap"
                            title={isDarkMode ? 'Beralih ke Mode Terang' : 'Beralih ke Mode Gelap'}
                            className="inline-flex items-center justify-center w-8 h-8 rounded-md bg-zinc-100/80 dark:bg-[#18181B] hover:bg-zinc-200/70 dark:hover:bg-zinc-800 text-zinc-700 dark:text-zinc-300 border border-zinc-200 dark:border-zinc-800 transition-colors cursor-pointer"
                        >
                            {isDarkMode ? (
                                <Sun className="w-4 h-4 text-zinc-200" />
                            ) : (
                                <Moon className="w-4 h-4 text-zinc-700" />
                            )}
                        </button>
                    </div>
                </div>
            </header>
        </>
    );
};
