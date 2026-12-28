import React from 'react';
import { NavLink } from 'react-router-dom';
import {
    LayoutDashboard,
    Gauge,
    ShieldCheck,
    Compass,
    Database,
    ArrowLeft,
} from 'lucide-react';
import {
    Esp32StatusBadge,
    SessionSelector,
    CsvExportButton,
    type SessionOption,
} from './LabShared';

export const LAB_NAV_ITEMS = [
    {
        to: '/lab',
        label: 'Beranda Lab',
        desc: 'Ringkasan seluruh pengujian Bab IV sesuai skripsi (RM3 & RM4)',
        icon: LayoutDashboard,
        end: true,
    },
    {
        to: '/lab/panduan',
        label: '1. Uji Foto & IoT (Uji 1–6)',
        desc: '192 foto primer (K1–K6, K5b*, K6a*) — Tabel 4.10, 4.11, 4.12',
        icon: Compass,
    },
    {
        to: '/lab/benchmark',
        label: '2. Uji Jaringan & Cloud (Uji 7–10)',
        desc: 'WiFi Kuat, Sedang, Lemah & Hotspot (Laptop & ESP32) — Tabel 4.13 & 4.13b',
        icon: Gauge,
    },
    {
        to: '/lab/keandalan',
        label: '3. Cloud Tidak Tersedia (Uji 11)',
        desc: '150 event keandalan ESP32 fisik & pola 3 getar pendek — Tabel 4.14',
        icon: ShieldCheck,
    },
    {
        to: '/lab/data',
        label: '4. Log Telemetri ESP32',
        desc: 'Rekaman mentah telemetri ESP32 (RSSI, latensi t0–t3, motor getar GPIO 23)',
        icon: Database,
    },
];

interface LabLayoutProps {
    title: string;
    subtitle?: string;
    esp32Online: boolean;
    lastSeen?: string | null;
    sessions?: SessionOption[];
    selectedSessionId?: string;
    onSessionChange?: (id: string) => void;
    onExportCsv?: () => void;
    exportDisabled?: boolean;
    children: React.ReactNode;
}

export const LabLayout: React.FC<LabLayoutProps> = ({
    title,
    subtitle,
    esp32Online,
    lastSeen,
    sessions = [],
    selectedSessionId = '',
    onSessionChange,
    onExportCsv,
    exportDisabled = false,
    children,
}) => {
    return (
        <div className="flex flex-col lg:flex-row gap-4 min-h-0 flex-1">
            {/* Sidebar Lab Pengujian */}
            <aside className="lg:w-60 shrink-0 bg-white dark:bg-[#111113] rounded-xl border border-zinc-200 dark:border-zinc-800 p-3 flex flex-col gap-1">
                <div className="flex items-center justify-between px-2 py-1.5 mb-1 border-b border-zinc-100 dark:border-zinc-800">
                    <span className="text-xs font-semibold uppercase tracking-wider text-zinc-500 dark:text-zinc-400">
                        Lab Pengujian Bab 4
                    </span>
                    <NavLink
                        to="/"
                        className="inline-flex items-center gap-1 text-[11px] text-zinc-500 hover:text-zinc-900 dark:hover:text-zinc-100"
                    >
                        <ArrowLeft className="w-3 h-3" />
                        Translator
                    </NavLink>
                </div>
                <nav className="flex flex-row lg:flex-col gap-1 overflow-x-auto lg:overflow-visible pb-1 lg:pb-0">
                    {LAB_NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
                        <NavLink
                            key={to}
                            to={to}
                            end={end}
                            className={({ isActive }) =>
                                `flex items-center gap-2 px-2.5 py-2 rounded-lg text-xs font-medium whitespace-nowrap transition-colors ${
                                    isActive
                                        ? 'bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900'
                                        : 'text-zinc-600 dark:text-zinc-400 hover:bg-zinc-100 dark:hover:bg-zinc-800/70 hover:text-zinc-900 dark:hover:text-zinc-100'
                                }`
                            }
                        >
                            <Icon className="w-3.5 h-3.5 shrink-0" />
                            <span>{label}</span>
                        </NavLink>
                    ))}
                </nav>
            </aside>

            {/* Area Konten Utama Lab */}
            <section className="flex-1 min-w-0 flex flex-col gap-4">
                <div className="bg-white dark:bg-[#111113] rounded-xl border border-zinc-200 dark:border-zinc-800 px-4 py-3 flex flex-wrap items-center justify-between gap-3">
                    <div>
                        <h2 className="text-base font-semibold text-zinc-900 dark:text-zinc-100">
                            {title}
                        </h2>
                        {subtitle && (
                            <p className="text-xs text-zinc-500 dark:text-zinc-400">{subtitle}</p>
                        )}
                    </div>
                    <div className="flex flex-wrap items-center gap-2">
                        <Esp32StatusBadge online={esp32Online} lastSeen={lastSeen} />
                        {onSessionChange && (
                            <SessionSelector
                                sessions={sessions}
                                value={selectedSessionId}
                                onChange={onSessionChange}
                            />
                        )}
                        {onExportCsv && (
                            <CsvExportButton onClick={onExportCsv} disabled={exportDisabled} />
                        )}
                    </div>
                </div>

                <div className="flex-1 min-w-0">{children}</div>
            </section>
        </div>
    );
};
