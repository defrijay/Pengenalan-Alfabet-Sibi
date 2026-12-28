import React from 'react';
import { NavLink } from 'react-router-dom';
import {
    LayoutDashboard,
    Wifi,
    Sparkles,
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
        desc: 'Ringkasan alur pengujian Bab IV (RM3 & RM4)',
        icon: LayoutDashboard,
        end: true,
    },
    {
        to: '/lab/panduan',
        label: '1. Hasil Foto & IoT (Uji 1–6)',
        desc: 'Data 192 foto (K1–K6, K5b*, K6a*) di database Railway',
        icon: Compass,
    },
    {
        to: '/lab/kondisi-citra',
        label: '2. Ambil Foto Live (Uji 1–6)',
        desc: 'Pengambilan foto langsung per kondisi cahaya & latar',
        icon: Sparkles,
    },
    {
        to: '/lab/benchmark',
        label: '3. Hasil Jaringan & Cloud (Uji 7–10)',
        desc: 'Rekap latensi WiFi Kuat/Sedang/Lemah & Hotspot (Laptop & ESP32)',
        icon: Gauge,
    },
    {
        to: '/lab/keandalan',
        label: '4. Keandalan ESP32 (Uji 11)',
        desc: '150 event keandalan ESP32 fisik & uji cloud tidak tersedia (S1–S3)',
        icon: ShieldCheck,
    },
    {
        to: '/lab/jaringan',
        label: '5. Uji Jaringan Live (Uji 7–11)',
        desc: 'Jalankan pengujian jaringan & cloud secara langsung',
        icon: Wifi,
    },
    {
        to: '/lab/data',
        label: '6. Log & Sensor IoT',
        desc: 'Telemetri real-time sensor jarak HC-SR04, LDR, & motor getar',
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
