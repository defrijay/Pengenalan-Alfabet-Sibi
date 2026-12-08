import React, { createContext, useContext, useState, useCallback, useMemo } from 'react';
import { LAB_TOKEN_STORAGE_KEY } from '../services/api';

export type AppMode = 'user' | 'researcher';

const MODE_STORAGE_KEY = 'sibi_app_mode';

interface ModeContextValue {
    mode: AppMode;
    isResearcher: boolean;
    labToken: string | null;
    isLabEnabled: boolean;
    activeRunId: string | null;
    setActiveRunId: (runId: string | null) => void;
    enterResearcherMode: () => void;
    exitResearcherMode: () => void;
}

const ModeContext = createContext<ModeContextValue | null>(null);

export const ModeProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
    const isLabEnabled = import.meta.env.VITE_LAB_MODE !== 'false';

    const [labToken, setLabToken] = useState<string | null>(() => {
        if (typeof window === 'undefined') return null;
        return window.sessionStorage.getItem(LAB_TOKEN_STORAGE_KEY);
    });

    const [mode, setMode] = useState<AppMode>(() => {
        if (typeof window === 'undefined') return 'user';
        return window.sessionStorage.getItem(MODE_STORAGE_KEY) === 'researcher'
            ? 'researcher'
            : 'user';
    });

    const [activeRunId, setActiveRunId] = useState<string | null>(null);

    const enterResearcherMode = useCallback(() => {
        window.sessionStorage.setItem(MODE_STORAGE_KEY, 'researcher');
        setMode('researcher');
    }, []);

    const exitResearcherMode = useCallback(() => {
        window.sessionStorage.removeItem(LAB_TOKEN_STORAGE_KEY);
        window.sessionStorage.removeItem(MODE_STORAGE_KEY);
        setLabToken(null);
        setMode('user');
        setActiveRunId(null);
    }, []);

    const value = useMemo<ModeContextValue>(
        () => ({
            mode,
            isResearcher: mode === 'researcher',
            labToken,
            isLabEnabled,
            activeRunId,
            setActiveRunId,
            enterResearcherMode,
            exitResearcherMode,
        }),
        [mode, labToken, isLabEnabled, activeRunId, enterResearcherMode, exitResearcherMode]
    );

    return <ModeContext.Provider value={value}>{children}</ModeContext.Provider>;
};

export function useMode(): ModeContextValue {
    const ctx = useContext(ModeContext);
    if (!ctx) {
        throw new Error('useMode harus dipanggil di dalam ModeProvider');
    }
    return ctx;
}
