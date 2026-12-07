import React, { useEffect, useRef, useState } from 'react';

const MARGIN = { top: 16, right: 16, bottom: 72, left: 56 };
const GRID_LINES = 5;

// Measures the container so the SVG fills the available width
function useContainerWidth(ref) {
    const [width, setWidth] = useState(0);
    useEffect(() => {
        if (!ref.current || typeof ResizeObserver === 'undefined') return;
        const observer = new ResizeObserver(([entry]) => {
            setWidth(Math.floor(entry.contentRect.width));
        });
        observer.observe(ref.current);
        return () => observer.disconnect();
    }, [ref]);
    return width;
}

/**
 * Rounds the axis maximum up to an even number of whole grid steps. Small
 * counts step by the next whole number (12 -> 15, in steps of 3). Larger ones
 * step by 1, 2, 2.5 or 5 times a power of ten (1042 -> 1250, in steps of 250).
 */
export function niceMax(value) {
    if (value <= 0) return GRID_LINES;
    const rawStep = value / GRID_LINES;
    if (rawStep <= 10) return Math.ceil(rawStep) * GRID_LINES;
    const magnitude = Math.pow(10, Math.floor(Math.log10(rawStep)));
    const step = [1, 2, 2.5, 5, 10]
        .map((multiple) => Math.max(1, multiple * magnitude))
        .find((candidate) => Number.isInteger(candidate) && candidate >= rawStep);
    return step * GRID_LINES;
}

/**
 * Grouped (side-by-side) bar chart with one bar per series for each group.
 * @param {Object} props
 * @param {Object[]} props.data rows with a `group` label and one count per series key
 * @param {{ key: string, label: string, color: string }[]} props.series bars drawn per group, in order
 * @param {string} props.yAxisTitle
 * @param {boolean} props.loading
 * @param {Function} props.onBarClick called with (row, seriesKey) when a bar is clicked
 */
export const HistologyGroupedBarChart = ({
    data = [],
    series = [],
    yAxisTitle = '',
    height = 340,
    loading = false,
    onBarClick = null,
}) => {
    const containerRef = useRef(null);
    const width = useContainerWidth(containerRef);
    const [hovered, setHovered] = useState(null);

    const innerWidth = Math.max(0, width - MARGIN.left - MARGIN.right);
    const innerHeight = height - MARGIN.top - MARGIN.bottom;
    const maxValue = niceMax(
        Math.max(0, ...data.flatMap((row) => series.map((s) => row[s.key] || 0)))
    );
    const groupWidth = data.length > 0 ? innerWidth / data.length : 0;
    const barWidth = Math.max(
        2,
        Math.min(18, (groupWidth * 0.7) / Math.max(1, series.length))
    );
    const yFor = (value) => innerHeight - (value / maxValue) * innerHeight;

    return (
        <div className="histology-grouped-chart" ref={containerRef}>
            {loading && (
                <div className="histology-grouped-chart-status">
                    <i className="icon icon-circle-notch icon-spin fas" />
                </div>
            )}
            {!loading && data.length === 0 && (
                <div className="histology-grouped-chart-status">
                    No slides or reports match the current filters
                </div>
            )}
            {!loading && data.length > 0 && width > 0 && (
                <svg width={width} height={height} role="img">
                    <g transform={`translate(${MARGIN.left},${MARGIN.top})`}>
                        {Array.from({ length: GRID_LINES + 1 }, (_, i) => {
                            const value = (maxValue / GRID_LINES) * i;
                            const y = yFor(value);
                            return (
                                <g key={i} className="grid-line">
                                    <line x1={0} x2={innerWidth} y1={y} y2={y} />
                                    <text x={-8} y={y} dy="0.32em" textAnchor="end">
                                        {value}
                                    </text>
                                </g>
                            );
                        })}
                        <text
                            className="axis-title"
                            transform={`translate(${-MARGIN.left + 14},${
                                innerHeight / 2
                            }) rotate(-90)`}
                            textAnchor="middle">
                            {yAxisTitle}
                        </text>
                        {data.map((row, groupIndex) => {
                            const groupCenter = groupWidth * (groupIndex + 0.5);
                            const firstBarX =
                                groupCenter - (barWidth * series.length) / 2;
                            return (
                                <g key={row.group}>
                                    {series.map((s, seriesIndex) => {
                                        const value = row[s.key] || 0;
                                        const y = yFor(value);
                                        const isHovered =
                                            hovered?.group === row.group &&
                                            hovered?.key === s.key;
                                        return (
                                            <rect
                                                key={s.key}
                                                className={
                                                    'bar' +
                                                    (onBarClick ? ' clickable' : '') +
                                                    (isHovered ? ' hovered' : '')
                                                }
                                                x={firstBarX + barWidth * seriesIndex}
                                                y={y}
                                                width={barWidth - 1}
                                                height={innerHeight - y}
                                                rx={2}
                                                fill={s.color}
                                                onMouseEnter={() =>
                                                    setHovered({ group: row.group, key: s.key, value, label: s.label })
                                                }
                                                onMouseLeave={() => setHovered(null)}
                                                onClick={
                                                    onBarClick
                                                        ? () => onBarClick(row, s.key)
                                                        : undefined
                                                }>
                                                <title>{`${row.group}: ${value} ${s.label}`}</title>
                                            </rect>
                                        );
                                    })}
                                    <text
                                        className="group-label"
                                        transform={`translate(${groupCenter},${
                                            innerHeight + 10
                                        }) rotate(-35)`}
                                        textAnchor="end"
                                        dy="0.32em">
                                        {row.group.length > 22
                                            ? row.group.slice(0, 21) + '…'
                                            : row.group}
                                        <title>{row.group}</title>
                                    </text>
                                </g>
                            );
                        })}
                    </g>
                </svg>
            )}
            {hovered && (
                <div className="histology-grouped-chart-hover" aria-live="polite">
                    <strong>{hovered.group}</strong>: {hovered.value} {hovered.label}
                </div>
            )}
        </div>
    );
};
