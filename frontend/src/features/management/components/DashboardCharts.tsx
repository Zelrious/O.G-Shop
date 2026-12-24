import React, { useId, useMemo, useState } from 'react';
import { formatNumber } from '../../../shared/utils/currency';
import { formatPeriodAxisLabel, formatPeriodFullLabel } from './dashboardFormatters';

export interface AreaChartPoint {
  label: string;
  value: number;
  secondaryText?: string;
}

export interface AreaLineChartProps {
  points: AreaChartPoint[];
  ariaLabel: string;
  /** `bar` cho tổng phát sinh trong từng kỳ, `line` cho số dư cuối kỳ. */
  variant?: 'line' | 'bar';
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
  variant = 'line',
  strokeColor = 'var(--og-dash-chart-primary)',
  formatValue,
  formatAxisValue = defaultCompactAxis,
  height = 220,
}) => {
  const gradientId = useId();
  const isBar = variant === 'bar';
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
      const ratioX = isBar ? (idx + 0.5) / points.length : points.length <= 1 ? 0.5 : idx / (points.length - 1);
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
  }, [points, height, isBar]);

  if (points.length === 0) return null;

  const activePoint = activeIndex !== null ? layout.coords[activeIndex] ?? null : null;
  const prevPoint = activeIndex !== null && activeIndex > 0 ? layout.coords[activeIndex - 1] : null;
  const deltaPct =
    activePoint && prevPoint && prevPoint.value > 0
      ? ((activePoint.value - prevPoint.value) / prevPoint.value) * 100
      : null;

  const tooltipLeftPct = activePoint ? Math.min(82, Math.max(18, (activePoint.x / layout.W) * 100)) : 50;
  const band = layout.uw / layout.coords.length;
  const barWidth = Math.min(36, Math.max(3, band * 0.6));
  const centerTicks = isBar && band >= 72;
  const hitWidth = isBar ? band : layout.coords.length > 1 ? layout.uw / (layout.coords.length - 1) : layout.uw;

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

          {(layout.maxVal < 4 ? [0, 1] : [0, 0.25, 0.5, 0.75, 1]).map((ratio, idx) => {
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

          {!isBar && layout.areaD && <path d={layout.areaD} fill={`url(#${gradientId})`} />}
          {!isBar && <path d={layout.lineD} fill="none" stroke={strokeColor} strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />}

          {!isBar && activePoint && (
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
            const showDot = !isBar && (isHovered || layout.coords.length <= 14);
            const barHeight = layout.bottomY - c.y;
            const radius = Math.min(4, barWidth / 2, barHeight);
            return (
              <g key={`${c.label}-${idx}`}>
                {isBar && barHeight > 0 && (
                  <path
                    d={`M ${c.x - barWidth / 2} ${layout.bottomY} V ${c.y + radius} q 0 ${-radius} ${radius} ${-radius} h ${barWidth - 2 * radius} q ${radius} 0 ${radius} ${radius} V ${layout.bottomY} Z`}
                    fill={strokeColor}
                    opacity={activeIndex === null || isHovered ? 1 : 0.45}
                  />
                )}
                <rect
                  x={Math.max(layout.PL, c.x - hitWidth / 2)}
                  y={layout.PT}
                  width={isBar ? hitWidth : Math.max(12, hitWidth)}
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
                    textAnchor={centerTicks ? 'middle' : idx === 0 ? 'start' : idx === layout.coords.length - 1 ? 'end' : 'middle'}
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

export interface ShareSlice {
  id: string;
  label: string;
  value: number;
  percentage: number;
  color: string;
}

/** Thanh tỷ trọng; chú giải luôn ghi rõ tên và số nên không phụ thuộc vào màu. */
export function ShareBar({ slices, ariaLabel }: { slices: ShareSlice[]; ariaLabel: string }) {
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const stateClass = (id: string) => (hoveredId === null ? '' : hoveredId === id ? ' is-active' : ' is-dimmed');
  return (
    <div className="og-dash-share">
      <div className="og-dash-stackbar" role="img" aria-label={ariaLabel}>
        {slices.filter((slice) => slice.value > 0).map((slice) => (
          <div
            key={slice.id}
            className={`og-dash-stackbar__seg${stateClass(slice.id)}`}
            style={{ flexGrow: slice.value, background: slice.color }}
            title={`${slice.label}: ${formatNumber(slice.value)} (${slice.percentage.toFixed(1)}%)`}
            onMouseEnter={() => setHoveredId(slice.id)}
            onMouseLeave={() => setHoveredId(null)}
          />
        ))}
      </div>
      <ul>
        {slices.map((slice) => (
          <li key={slice.id} className={stateClass(slice.id).trim() || undefined} onMouseEnter={() => setHoveredId(slice.id)} onMouseLeave={() => setHoveredId(null)}>
            <span className="og-dash-share__dot" style={{ background: slice.color }} />
            <span>{slice.label}</span>
            <strong>{formatNumber(slice.value)} · {slice.percentage.toFixed(1)}%</strong>
          </li>
        ))}
      </ul>
    </div>
  );
}
