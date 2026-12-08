import React from 'react';
import { Wifi, WifiOff, Download, AlertTriangle, FolderKanban } from 'lucide-react';

export const Esp32StatusBadge: React.FC<{ online: boolean; lastSeen?: string | null }> = ({
    online,
    lastSeen,
}) => (
    <span
        title={lastSeen ? `Terakhir terlihat: ${lastSeen}` : 'Belum ada heartbeat ESP32'}
        className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-[11px] font-mono font-medium border ${
            online
                ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800/70'
                : 'bg-zinc-100 dark:bg-zinc-900 text-zinc-500 dark:text-zinc-400 border-zinc-200 dark:border-zinc-800'
        }`}
    >
        {online ? <Wifi className="w-3.5 h-3.5" /> : <WifiOff className="w-3.5 h-3.5" />}
        <span>{online ? 'ESP32: ONLINE' : 'ESP32: OFFLINE'}</span>
    </span>
);

export const ProgressBadge: React.FC<{ current: number; target: number; label?: string }> = ({
    current,
    target,
    label,
}) => {
    const done = target > 0 && current >= target;
    return (
        <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md text-xs font-mono font-medium border ${
                done
                    ? 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800'
                    : 'bg-amber-50 dark:bg-amber-950/30 text-amber-700 dark:text-amber-300 border-amber-200 dark:border-amber-800/70'
            }`}
        >
            {label ? `${label}: ` : ''}
            {current} dari {target}
        </span>
    );
};

export const CsvExportButton: React.FC<{
    onClick: () => void;
    disabled?: boolean;
    label?: string;
}> = ({ onClick, disabled = false, label = 'Ekspor CSV' }) => (
    <button
        type="button"
        onClick={onClick}
        disabled={disabled}
        className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium bg-zinc-900 dark:bg-zinc-100 text-white dark:text-zinc-900 hover:bg-zinc-800 dark:hover:bg-zinc-200 disabled:opacity-40 disabled:cursor-not-allowed transition-colors cursor-pointer"
    >
        <Download className="w-3.5 h-3.5" />
        <span>{label}</span>
    </button>
);

export const IncompleteDataBanner: React.FC<{ message?: string }> = ({
    message = 'Data belum lengkap. Lakukan pengukuran nyata terlebih dahulu; tidak ada nilai simulasi atau default.',
}) => (
    <div className="flex items-start gap-2.5 px-3.5 py-2.5 rounded-lg bg-amber-50/90 dark:bg-amber-950/30 border border-amber-200 dark:border-amber-800/60 text-amber-800 dark:text-amber-200 text-xs">
        <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
        <span>{message}</span>
    </div>
);

export interface SessionOption {
    id: string;
    label: string;
}

export const SessionSelector: React.FC<{
    sessions: SessionOption[];
    value: string;
    onChange: (id: string) => void;
    disabled?: boolean;
}> = ({ sessions, value, onChange, disabled = false }) => (
    <div className="inline-flex items-center gap-1.5">
        <FolderKanban className="w-3.5 h-3.5 text-zinc-400" />
        <select
            aria-label="Pilih sesi eksperimen"
            value={value}
            disabled={disabled}
            onChange={(e) => onChange(e.target.value)}
            className="text-xs px-2.5 py-1.5 rounded-lg bg-zinc-50 dark:bg-zinc-900 border border-zinc-200 dark:border-zinc-800 text-zinc-800 dark:text-zinc-200 focus:outline-none"
        >
            <option value="">Semua / Belum ada sesi</option>
            {sessions.map((s) => (
                <option key={s.id} value={s.id}>
                    {s.label}
                </option>
            ))}
        </select>
    </div>
);
