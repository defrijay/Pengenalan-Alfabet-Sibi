import React from 'react';
import { NavLink } from 'react-router-dom';
import {
    LayoutDashboard,
    Wifi,
    Sparkles,
    Vibrate,
    Ruler,
    Sun,
    Sliders,
    Timer,
    GitCompare,
    Gauge,
    Package,
    ShieldCheck,
    Compass,
    Grid3X3,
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
    { to: '/lab', label: 'Beranda Lab', icon: LayoutDashboard, end: true },
    { to: '/lab/jaringan', label: 'Uji Jaringan & Cloud (1-5)', icon: Wifi },
    { to: '/lab/kondisi-citra', label: 'Uji 6 Kondisi & IoT (6-11)', icon: Sparkles },
    { to: '/lab/output', label: 'Uji Output (4.8)', icon: Vibrate },
    { to: '/lab/jarak', label: 'Sensor Jarak (4.9)', icon: Ruler },
    { to: '/lab/cahaya', label: 'Sensor Cahaya (4.10)', icon: Sun },
    { to: '/lab/kalibrasi', label: 'Kalibrasi LDR', icon: Sliders },
    { to: '/lab/latensi', label: 'Latensi t0-t3 (4.12)', icon: Timer },
    { to: '/lab/perbandingan-jalur', label: 'Banding Jalur (4.11)', icon: GitCompare },
    { to: '/lab/benchmark', label: 'Benchmark Cloud (4.13-14)', icon: Gauge },
    { to: '/lab/payload', label: 'Ukuran Payload (4.15)', icon: Package },
    { to: '/lab/keandalan', label: 'Keandalan S1-S3 (4.16)', icon: ShieldCheck },
    { to: '/lab/panduan', label: 'Uji Panduan (4.17-18)', icon: Compass },
    { to: '/lab/ambang', label: 'Ambang 5x4 (4.19)', icon: Grid3X3 },
    { to: '/lab/data', label: 'Log & Data IoT', icon: Database },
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
