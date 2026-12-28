import React from 'react';
import { Link } from 'react-router-dom';
import { LabLayout, LAB_NAV_ITEMS } from '../../components/lab/LabLayout';
import { useIoTSensors } from '../../hooks/useIoTSensors';

export const LabHomePage: React.FC = () => {
    const iot = useIoTSensors();

    return (
        <LabLayout
            title="Beranda Lab Pengujian Bab 4"
            subtitle="Pilih modul pengujian nyata (RM2, RM3, RM4). Tidak ada data simulasi."
            esp32Online={iot.online}
            lastSeen={iot.lastSeenAt}
        >
            <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-3 gap-3">
                {LAB_NAV_ITEMS.filter((item) => item.to !== '/lab').map(({ to, label, desc, icon: Icon }) => (
                    <Link
                        key={to}
                        to={to}
                        className="flex items-start gap-3 p-4 rounded-xl bg-white dark:bg-[#111113] border border-zinc-200 dark:border-zinc-800 hover:border-zinc-400 dark:hover:border-zinc-600 transition-colors"
                    >
                        <div className="w-9 h-9 rounded-lg bg-zinc-100 dark:bg-zinc-900 flex items-center justify-center shrink-0 mt-0.5">
                            <Icon className="w-4 h-4 text-zinc-700 dark:text-zinc-300" />
                        </div>
                        <div className="min-w-0">
                            <div className="text-sm font-medium text-zinc-900 dark:text-zinc-100">
                                {label}
                            </div>
                            {desc && (
                                <p className="text-xs text-zinc-500 dark:text-zinc-400 mt-0.5 leading-snug">
                                    {desc}
                                </p>
                            )}
                        </div>
                    </Link>
                ))}
            </div>
        </LabLayout>
    );
};

export default LabHomePage;
