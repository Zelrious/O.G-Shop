import React, { useId, useMemo, useState } from 'react';
import { formatPeriodAxisLabel, formatPeriodFullLabel } from './dashboardFormatters';

export interface AreaChartPoint {
  label: string;
  value: number;
  secondaryText?: string;
}

export interface AreaLineChartProps {
  points: AreaChartPoint[];
  ariaLabel: string;
  strokeColor?: string;
  formatValue: (value: number) => string;
  formatAxisValue?: (value: number) => string;
  height?: number;
}

const defaultCompactAxis = (value: number): string => {
  if (value === 0) return '0';
  const abs = Math.abs(value);
  if (abs >= 1_000_000_000) return `${(value / 1_000_000_000).toFixed(1).replace(/\.0$/, '')}tỷ`;
  if (abs >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}tr`;
  if (abs >= 1_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}k`;
  return String(Math.round(value));
};

const computeNiceMax = (rawMax: number): number => {
  if (rawMax <= 0) return 4;
  const magnitude = Math.pow(10, Math.floor(Math.log10(rawMax)));
  const normalized = rawMax / magnitude;
  let niceNormalized: number;
  if (normalized <= 1) niceNormalized = 1;
  else if (normalized <= 1.2) niceNormalized = 1.2;
  else if (normalized <= 1.5) niceNormalized = 1.5;
  else if (normalized <= 2) niceNormalized = 2;
  else if (normalized <= 3) niceNormalized = 3;
  else if (normalized <= 4) niceNormalized = 4;
  else if (normalized <= 5) niceNormalized = 5;
  else if (normalized <= 6) niceNormalized = 6;
  else if (normalized <= 8) niceNormalized = 8;
  else niceNormalized = 10;
  return niceNormalized * magnitude;
};

export const AreaLineChart: React.FC<AreaLineChartProps> = ({
  points,
  ariaLabel,
  strokeColor = 'var(--og-dash-chart-primary)',
  formatValue,
  formatAxisValue = defaultCompactAxis,
  height = 220,
}) => {
  const gradientId = useId();
  const [activeIndex, setActiveIndex] = useState<number | null>(null);

  const layout = useMemo(() => {
    const W = 680;
    const H = height;
    const PL = 54;
    const PR = 20;
    const PT = 18;
    const PB = 32;
    const uw = W - PL - PR;
    const uh = H - PT - PB;
    const bottomY = H - PB;

    const rawMax = Math.max(...points.map((p) => p.value), 0);
    const maxVal = computeNiceMax(rawMax);

    const coords = points.map((p, idx) => {
      const ratioX = points.length <= 1 ? 0.5 : idx / (points.length - 1);
      const x = PL + ratioX * uw;
      const y = PT + (1 - Math.max(0, p.value) / maxVal) * uh;
      const axisLabel = formatPeriodAxisLabel(p.label);
      const fullLabel = formatPeriodFullLabel(p.label);
      return { x, y, idx, axisLabel, fullLabel, ...p };
    });

    const lineD =
      coords.length === 1
        ? `M ${PL} ${coords[0].y.toFixed(1)} L ${W - PR} ${coords[0].y.toFixed(1)}`
        : coords.map((c, i) => `${i === 0 ? 'M' : 'L'} ${c.x.toFixed(1)} ${c.y.toFixed(1)}`).join(' ');

    const areaD =
      coords.length >= 2
        ? `${lineD} L ${coords[coords.length - 1].x.toFixed(1)} ${bottomY} L ${coords[0].x.toFixed(1)} ${bottomY} Z`
        : coords.length === 1
          ? `M ${PL} ${coords[0].y.toFixed(1)} L ${W - PR} ${coords[0].y.toFixed(1)} L ${W - PR} ${bottomY} L ${PL} ${bottomY} Z`
          : '';

    // Pixel-width-aware tick selection to guarantee zero overlapping X-axis labels
    const visibleTickIndices = new Set<number>();
    if (coords.length > 0) {
      const estimateWidth = (text: string) => Math.max(36, text.length * 6.8 + 14);
      const minGap = 14;
      const firstIdx = 0;
      const lastIdx = coords.length - 1;

      visibleTickIndices.add(firstIdx);
      const firstRightEdge = coords[firstIdx].x + estimateWidth(coords[firstIdx].axisLabel);

      if (lastIdx > firstIdx) {
        const lastWidth = estimateWidth(coords[lastIdx].axisLabel);
        const lastLeftEdge = coords[lastIdx].x - lastWidth;

        // Only add last label if it doesn't collide with first label
        const canShowLast = lastLeftEdge >= firstRightEdge + minGap;
        if (canShowLast) {
          visibleTickIndices.add(lastIdx);
        }

        const maxLabelWidth = Math.max(...coords.map((c) => estimateWidth(c.axisLabel)), 44);
        const targetTicks = Math.max(2, Math.floor(uw / (maxLabelWidth + minGap)));
        const step = Math.max(1, Math.ceil((coords.length - 1) / Math.max(1, targetTicks - 1)));

        let prevRight = firstRightEdge;
        for (let idx = step; idx < lastIdx; idx += step) {
          const w = estimateWidth(coords[idx].axisLabel);
          const left = coords[idx].x - w / 2;
          const right = coords[idx].x + w / 2;
          const fitsAfterPrev = left >= prevRight + minGap;
          const fitsBeforeLast = !canShowLast || right <= lastLeftEdge - minGap;
          if (fitsAfterPrev && fitsBeforeLast) {
            visibleTickIndices.add(idx);
            prevRight = right;
          }
        }
      }
    }

    return { W, H, PL, PR, PT, PB, uw, uh, bottomY, maxVal, coords, lineD, areaD, visibleTickIndices };
  }, [points, height]);

  if (points.length === 0) return null;

  const activePoint = activeIndex !== null ? layout.coords[activeIndex] ?? null : null;
  const prevPoint = activeIndex !== null && activeIndex > 0 ? layout.coords[activeIndex - 1] : null;
  const deltaPct =
    activePoint && prevPoint && prevPoint.value > 0
      ? ((activePoint.value - prevPoint.value) / prevPoint.value) * 100
      : null;

  const tooltipLeftPct = activePoint ? Math.min(82, Math.max(18, (activePoint.x / layout.W) * 100)) : 50;
  const hitWidth = layout.coords.length > 1 ? layout.uw / (layout.coords.length - 1) : layout.uw;

  return (
    <figure className="og-dash-chart" aria-label={ariaLabel}>
      <div className="og-dash-chart__canvas" onMouseLeave={() => setActiveIndex(null)}>
        <svg viewBox={`0 0 ${layout.W} ${layout.H}`} className="og-dash-chart__svg" role="img" aria-label={ariaLabel}>
          <defs>
            <linearGradient id={gradientId} x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={strokeColor} stopOpacity="0.22" />
              <stop offset="100%" stopColor={strokeColor} stopOpacity="0.01" />
            </linearGradient>
          </defs>

          {[0, 0.33, 0.66, 1].map((ratio, idx) => {
            const yVal = layout.PT + (1 - ratio) * layout.uh;
            const tickVal = Math.round(ratio * layout.maxVal);
            return (
              <g key={idx}>
                <line
                  x1={layout.PL}
                  y1={yVal}
                  x2={layout.W - layout.PR}
                  y2={yVal}
                  className={idx === 0 ? 'og-dash-chart__baseline' : 'og-dash-chart__gridline'}
                />
                <text x={layout.PL - 10} y={yVal + 3.5} textAnchor="end" className="og-dash-chart__axis-text">
                  {formatAxisValue(tickVal)}
                </text>
              </g>
            );
          })}

          {layout.areaD && <path d={layout.areaD} fill={`url(#${gradientId})`} />}
          <path d={layout.lineD} fill="none" stroke={strokeColor} strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" />

          {activePoint && (
            <line
              x1={activePoint.x}
              y1={layout.PT}
              x2={activePoint.x}
              y2={layout.bottomY}
              className="og-dash-chart__crosshair"
            />
          )}

          {layout.coords.map((c, idx) => {
            const isHovered = activeIndex === idx;
            const showLabel = layout.visibleTickIndices.has(idx);
            const showDot = isHovered || layout.coords.length <= 14;
            return (
              <g key={`${c.label}-${idx}`}>
                <rect
                  x={Math.max(layout.PL, c.x - hitWidth / 2)}
                  y={layout.PT}
                  width={Math.max(12, hitWidth)}
                  height={layout.uh + 8}
                  fill="transparent"
                  tabIndex={0}
                  aria-label={`${c.fullLabel}: ${formatValue(c.value)}`}
                  onMouseEnter={() => setActiveIndex(idx)}
                  onFocus={() => setActiveIndex(idx)}
                  onBlur={() => setActiveIndex(null)}
                  style={{ cursor: 'pointer', outline: 'none' }}
                />
                {showDot && (
                  <circle
                    cx={c.x}
                    cy={c.y}
                    r={isHovered ? 5.5 : 3.2}
                    fill={strokeColor}
                    stroke="var(--og-color-surface)"
                    strokeWidth={isHovered ? 2.5 : 1.5}
                    pointerEvents="none"
                  />
                )}
                {showLabel && (
                  <text
                    x={c.x}
                    y={layout.H - 9}
                    textAnchor={idx === 0 ? 'start' : idx === layout.coords.length - 1 ? 'end' : 'middle'}
                    className={`og-dash-chart__axis-text ${isHovered ? 'og-dash-chart__axis-text--active' : ''}`}
                  >
                    {c.axisLabel}
                  </text>
                )}
              </g>
            );
          })}
        </svg>

        {activePoint && (
          <div
            className="og-dash-chart__tooltip"
            style={{ left: `${tooltipLeftPct}%` }}
            role="status"
            aria-live="polite"
          >
            <div className="og-dash-chart__tooltip-head">
              <span>{activePoint.fullLabel}</span>
              {deltaPct !== null && (
                <span
                  className={
                    deltaPct < 0
                      ? 'og-dash-chart__delta og-dash-chart__delta--down'
                      : 'og-dash-chart__delta og-dash-chart__delta--up'
                  }
                >
                  {deltaPct >= 0 ? '+' : ''}
                  {deltaPct.toFixed(1)}%
                </span>
              )}
            </div>
            <strong className="og-dash-chart__tooltip-val">{formatValue(activePoint.value)}</strong>
            {activePoint.secondaryText && (
              <div className="og-dash-chart__tooltip-sub">{activePoint.secondaryText}</div>
            )}
          </div>
        )}
      </div>
    </figure>
  );
};

export interface DonutSlice {
  id: string;
  label: string;
  value: number;
  percentage: number;
  color: string;
}

export interface DonutChartProps {
  slices: DonutSlice[];
  totalLabel: string;
  totalValue: number;
  ariaLabel: string;
}

export const DonutChart: React.FC<DonutChartProps> = ({
  slices,
  totalLabel,
  totalValue,
  ariaLabel,
}) => {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const size = 156;
  const strokeWidth = 22;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;

  const totalSliceValue = slices.reduce((sum, s) => sum + Math.max(0, s.value), 0);

  const segments = useMemo(() => {
    if (totalSliceValue <= 0) return [];
    let accumulatedRatio = 0;
    return slices
      .filter((s) => s.value > 0)
      .map((slice) => {
        const ratio = slice.value / totalSliceValue;
        const dashLength = Math.max(0, ratio * circumference - (slices.filter((s) => s.value > 0).length > 1 ? 2.5 : 0));
        const dashOffset = -accumulatedRatio * circumference;
        accumulatedRatio += ratio;
        return { ...slice, dashLength, dashOffset };
      });
  }, [slices, totalSliceValue, circumference]);

  const activeSlice = hoveredId ? slices.find((s) => s.id === hoveredId) ?? null : null;

  return (
    <div className="og-dash-donut">
      <div className="og-dash-donut__ring-wrap">
        <svg
          width={size}
          height={size}
          viewBox={`0 0 ${size} ${size}`}
          className="og-dash-donut__svg"
          role="img"
          aria-label={ariaLabel}
        >
          <circle
            cx={size / 2}
            cy={size / 2}
            r={radius}
            fill="none"
            stroke="var(--og-color-surface-subtle)"
            strokeWidth={strokeWidth}
          />
          {segments.map((seg) => {
            const isDimmed = hoveredId !== null && hoveredId !== seg.id;
            return (
              <circle
                key={seg.id}
                cx={size / 2}
                cy={size / 2}
                r={radius}
                fill="none"
                stroke={seg.color}
                strokeWidth={hoveredId === seg.id ? strokeWidth + 3 : strokeWidth}
                strokeDasharray={`${seg.dashLength} ${circumference}`}
                strokeDashoffset={seg.dashOffset}
                transform={`rotate(-90 ${size / 2} ${size / 2})`}
                opacity={isDimmed ? 0.35 : 1}
                style={{
                  cursor: 'pointer',
                  transition: 'opacity 160ms ease, stroke-width 160ms ease, stroke-dasharray 240ms ease, stroke-dashoffset 240ms ease',
                }}
                onMouseEnter={() => setHoveredId(seg.id)}
                onMouseLeave={() => setHoveredId(null)}
              >
                <title>{`${seg.label}: ${seg.value} (${seg.percentage.toFixed(1)}%)`}</title>
              </circle>
            );
          })}
        </svg>
        <div className="og-dash-donut__center" aria-hidden="true">
          <strong>{activeSlice ? activeSlice.value.toLocaleString('vi-VN') : totalValue.toLocaleString('vi-VN')}</strong>
          <span>{activeSlice ? `${activeSlice.percentage.toFixed(1)}%` : totalLabel}</span>
        </div>
      </div>

      <ul className="og-dash-donut__legend">
        {slices.map((slice) => {
          const isActive = hoveredId === slice.id;
          return (
            <li
              key={slice.id}
              className={`og-dash-donut__legend-item ${isActive ? 'is-active' : ''}`}
              onMouseEnter={() => setHoveredId(slice.id)}
              onMouseLeave={() => setHoveredId(null)}
            >
              <span className="og-dash-donut__legend-label">
                <span className="og-dash-donut__dot" style={{ backgroundColor: slice.color }} />
                <span>{slice.label}</span>
              </span>
              <span className="og-dash-donut__legend-val">
                <strong>{slice.value.toLocaleString('vi-VN')}</strong>
                <small>{slice.percentage.toFixed(1)}%</small>
              </span>
            </li>
          );
        })}
      </ul>
    </div>
  );
};
