import React from 'react';

export interface BarSeries {
    key: string;
    label: string;
    color: string;
}

export interface BarDatum {
    label: string;
    values: Record<string, number>;
}

interface GroupedBarChartProps {
    title: string;
    subtitle?: string;
    data: BarDatum[];
    series: BarSeries[];
    unit?: string;
    maxVal?: number;
    threshold?: { value: number; label: string; color?: string };
}

export const GroupedBarChart: React.FC<GroupedBarChartProps> = ({
    title,
    subtitle,
    data,
    series,
    unit = '',
    maxVal,
    threshold,
}) => {
    if (data.length === 0) return null;

    const allVals = data.flatMap((d) => series.map((s) => d.values[s.key] ?? 0));
    const rawMax = Math.max(
        1,
        ...allVals,
        threshold ? threshold.value * 1.05 : 0
    );
    const yMax = maxVal ?? Math.ceil(rawMax * 1.15);

    const W = 760;
    const H = 250;
    const padL = 50;
    const padR = 18;
    const padT = 24;
    const padB = 54;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const groupW = plotW / data.length;
    const barGap = 4;
    const maxBarW = 34;
    const barW = Math.min(
        maxBarW,
        Math.max(10, (groupW * 0.72 - barGap * (series.length - 1)) / series.length)
    );
    const yScale = (v: number) => padT + plotH - (Math.min(v, yMax) / yMax) * plotH;
    const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => Math.round(yMax * t));

    return (
        <div className="bg-white dark:bg-[#111113] rounded-xl border border-zinc-200 dark:border-zinc-800 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                <div>
                    <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">{title}</div>
                    {subtitle && <div className="text-[11px] text-zinc-500">{subtitle}</div>}
                </div>
                <div className="flex flex-wrap items-center gap-3 text-[11px] text-zinc-600 dark:text-zinc-300">
                    {series.map((s) => (
                        <span key={s.key} className="inline-flex items-center gap-1.5">
                            <span className="w-2.5 h-2.5 rounded-sm inline-block" style={{ backgroundColor: s.color }} />
                            {s.label}
                        </span>
                    ))}
                    {threshold && (
                        <span className="inline-flex items-center gap-1.5">
                            <span
                                className="w-4 h-0.5 inline-block border-t-2 border-dashed"
                                style={{ borderColor: threshold.color || '#ef4444' }}
                            />
                            {threshold.label}
                        </span>
                    )}
                </div>
            </div>

            <div className="w-full overflow-x-auto">
                <svg viewBox={`0 0 ${W} ${H}`} className="w-full min-w-[520px] h-auto select-none">
                    {ticks.map((tk) => {
                        const y = yScale(tk);
                        return (
                            <g key={tk}>
                                <line
                                    x1={padL}
                                    x2={W - padR}
                                    y1={y}
                                    y2={y}
                                    className="stroke-zinc-200 dark:stroke-zinc-800"
                                    strokeWidth={1}
                                />
                                <text
                                    x={padL - 8}
                                    y={y + 3}
                                    textAnchor="end"
                                    className="fill-zinc-500 text-[10px] font-mono"
                                >
                                    {tk}
                                </text>
                            </g>
                        );
                    })}

                    {threshold && threshold.value <= yMax && (
                        <g>
                            <line
                                x1={padL}
                                x2={W - padR}
                                y1={yScale(threshold.value)}
                                y2={yScale(threshold.value)}
                                stroke={threshold.color || '#ef4444'}
                                strokeWidth={1.5}
                                strokeDasharray="5 4"
                            />
                            <text
                                x={W - padR - 4}
                                y={yScale(threshold.value) - 5}
                                textAnchor="end"
                                fill={threshold.color || '#ef4444'}
                                className="text-[10px] font-semibold"
                            >
                                {threshold.label}
                            </text>
                        </g>
                    )}

                    {data.map((d, gi) => {
                        const totalBarsW = series.length * barW + (series.length - 1) * barGap;
                        const xStart = padL + gi * groupW + (groupW - totalBarsW) / 2;
                        const cx = padL + gi * groupW + groupW / 2;
                        const shortLabel = d.label.length > 22 ? d.label.slice(0, 21) + '…' : d.label;

                        return (
                            <g key={d.label + gi}>
                                {series.map((s, si) => {
                                    const val = d.values[s.key] ?? 0;
                                    const x = xStart + si * (barW + barGap);
                                    const y = yScale(val);
                                    const h = Math.max(1, padT + plotH - y);
                                    const valTxt = unit === '%' ? `${val.toFixed(1)}%` : `${Math.round(val)}`;
                                    return (
                                        <g key={s.key}>
                                            <rect
                                                x={x}
                                                y={y}
                                                width={barW}
                                                height={h}
                                                rx={3}
                                                fill={s.color}
                                                opacity={0.9}
                                            />
                                            <text
                                                x={x + barW / 2}
                                                y={y - 4}
                                                textAnchor="middle"
                                                className="fill-zinc-700 dark:fill-zinc-300 text-[9px] font-mono font-semibold"
                                            >
                                                {valTxt}
                                            </text>
                                        </g>
                                    );
                                })}
                                <text
                                    x={cx}
                                    y={H - padB + 16}
                                    textAnchor="middle"
                                    className="fill-zinc-600 dark:fill-zinc-400 text-[10px]"
                                >
                                    {shortLabel}
                                </text>
                            </g>
                        );
                    })}
                </svg>
            </div>
        </div>
    );
};

interface LinePoint {
    label: string;
    value: number;
}

interface SimpleLineChartProps {
    title: string;
    subtitle?: string;
    points: LinePoint[];
    color?: string;
    unit?: string;
    threshold?: { value: number; label: string; color?: string };
}

export const SimpleLineChart: React.FC<SimpleLineChartProps> = ({
    title,
    subtitle,
    points,
    color = '#3b82f6',
    unit = 'ms',
    threshold,
}) => {
    if (points.length === 0) return null;

    const rawMax = Math.max(1, ...points.map((p) => p.value), threshold ? threshold.value * 1.05 : 0);
    const yMax = Math.ceil(rawMax * 1.12);

    const W = 760;
    const H = 220;
    const padL = 52;
    const padR = 18;
    const padT = 20;
    const padB = 34;
    const plotW = W - padL - padR;
    const plotH = H - padT - padB;

    const xScale = (i: number) =>
        points.length === 1 ? padL + plotW / 2 : padL + (i / (points.length - 1)) * plotW;
    const yScale = (v: number) => padT + plotH - (Math.min(v, yMax) / yMax) * plotH;
    const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => Math.round(yMax * t));

    const pathD = points
        .map((p, i) => `${i === 0 ? 'M' : 'L'} ${xScale(i).toFixed(1)} ${yScale(p.value).toFixed(1)}`)
        .join(' ');

    return (
        <div className="bg-white dark:bg-[#111113] rounded-xl border border-zinc-200 dark:border-zinc-800 p-4">
            <div className="flex flex-wrap items-center justify-between gap-2 mb-2">
                <div>
                    <div className="text-xs font-semibold text-zinc-900 dark:text-zinc-100">{title}</div>
                    {subtitle && <div className="text-[11px] text-zinc-500">{subtitle}</div>}
                </div>
                <div className="text-[11px] font-mono text-zinc-500">
                    n = {points.length} titik ({unit})
                </div>
            </div>
            <div className="w-full overflow-x-auto">
                <svg viewBox={`0 0 ${W} ${H}`} className="w-full min-w-[520px] h-auto select-none">
                    {ticks.map((tk) => {
                        const y = yScale(tk);
                        return (
                            <g key={tk}>
                                <line
                                    x1={padL}
                                    x2={W - padR}
                                    y1={y}
                                    y2={y}
                                    className="stroke-zinc-200 dark:stroke-zinc-800"
                                    strokeWidth={1}
                                />
                                <text x={padL - 8} y={y + 3} textAnchor="end" className="fill-zinc-500 text-[10px] font-mono">
                                    {tk}
                                </text>
                            </g>
                        );
                    })}

                    {threshold && threshold.value <= yMax && (
                        <g>
                            <line
                                x1={padL}
                                x2={W - padR}
                                y1={yScale(threshold.value)}
                                y2={yScale(threshold.value)}
                                stroke={threshold.color || '#ef4444'}
                                strokeWidth={1.5}
                                strokeDasharray="5 4"
                            />
                            <text
                                x={W - padR - 4}
                                y={yScale(threshold.value) - 5}
                                textAnchor="end"
                                fill={threshold.color || '#ef4444'}
                                className="text-[10px] font-semibold"
                            >
                                {threshold.label}
                            </text>
                        </g>
                    )}

                    <path d={pathD} fill="none" stroke={color} strokeWidth={2} />
                    {points.map((p, i) => (
                        <circle key={i} cx={xScale(i)} cy={yScale(p.value)} r={2.5} fill={color}>
                            <title>{`${p.label}: ${p.value} ${unit}`}</title>
                        </circle>
                    ))}
                </svg>
            </div>
        </div>
    );
};
