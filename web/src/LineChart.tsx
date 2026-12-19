import { useEffect, useRef, useState } from 'react';
import { formatMoney } from '../../src/shared/money.ts';
import { yRange } from './chart-scale.ts';

export interface Series {
  name: string;
  colour: string;
  /** [epoch ms, copper or null for unknown], oldest first; every series at the same times. */
  points: [number, number | null][];
  /** Dashed, for a series that is a different kind of figure from the rest. */
  dashed?: boolean;
}

/** Chart heights the handle allows, and the step for an arrow key. Remembered across pages. */
const SIZE = { start: 240, min: 160, max: 900, step: 40 };
const HEIGHT_KEY = 'chart-height';
const clampHeight = (h: number) => Math.round(Math.min(SIZE.max, Math.max(SIZE.min, h)));
function savedHeight(): number {
  const v = Number(localStorage.getItem(HEIGHT_KEY));
  return Number.isFinite(v) && v > 0 ? clampHeight(v) : SIZE.start;
}
const M = { top: 12, right: 14, bottom: 26, left: 52 };
const when = (t: number) =>
  new Date(t).toLocaleString('en-GB', { weekday: 'short', day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });

/** Short axis label: gold to two decimals, or silver or copper below a gold. */
function axisLabel(v: number): string {
  if (v >= 10_000) return `${Number((v / 10_000).toFixed(2))}g`;
  if (v >= 100) return `${Number((v / 100).toFixed(2))}s`;
  return `${Number(v.toFixed(1))}c`;
}

/** Round amounts from `lo` to `hi`, about four of them. */
function ticks(lo: number, hi: number): number[] {
  const raw = (hi - lo) / 4;
  const base = 10 ** Math.floor(Math.log10(raw));
  const size = [1, 2, 5, 10].map((m) => m * base).find((s) => s >= raw) ?? raw;
  const out: number[] = [];
  for (let v = Math.ceil(lo / size) * size; v <= hi; v += size) out.push(v);
  return out;
}

/** The runs of known values: a line breaks where a value is unknown. */
function runs(points: [number, number | null][]): [number, number][][] {
  const out: [number, number][][] = [];
  let run: [number, number][] = [];
  for (const [t, v] of points) {
    if (v === null) {
      if (run.length) out.push(run);
      run = [];
    } else run.push([t, v]);
  }
  if (run.length) out.push(run);
  return out;
}

/**
 * Money over time. `start` draws a reference line: what doing nothing leaves.
 * `cap` cuts the scale off there, so one far-off series doesn't flatten the rest.
 */
export function LineChart({ title, series, start, cap }: { title: string; series: Series[]; start?: number; cap?: number }) {
  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(640);
  const [at, setAt] = useState<number | null>(null);
  const [height, setHeightState] = useState(savedHeight);
  const setHeight = (h: number) => {
    const next = clampHeight(h);
    setHeightState(next);
    localStorage.setItem(HEIGHT_KEY, String(next));
  };
  const drag = useRef<{ y: number; h: number } | null>(null);
  useEffect(() => {
    if (!box.current) return;
    const watch = new ResizeObserver(([e]) => e && setWidth(Math.max(260, Math.round(e.contentRect.width))));
    watch.observe(box.current);
    return () => watch.disconnect();
  }, []);

  const times = series[0]?.points.map(([t]) => t) ?? [];
  const known = series.flatMap((s) => s.points.flatMap(([, v]) => (v === null ? [] : [v])));
  if (times.length < 2 || known.length === 0) return <p className="muted">Nothing to draw yet: it needs at least two hours.</p>;
  const values = start === undefined ? known : [start, ...known];
  const { lo, hi, cut } = yRange(values, cap);
  const t0 = times[0] ?? 0;
  const t1 = times.at(-1) ?? 1;
  const x = (t: number) => M.left + ((t - t0) / (t1 - t0)) * (width - M.left - M.right);
  const y = (v: number) => M.top + (1 - (v - lo) / (hi - lo)) * (height - M.top - M.bottom);
  const day = (t: number) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });

  const point = (clientX: number, left: number) => {
    const t = t0 + ((clientX - left - M.left) / (width - M.left - M.right)) * (t1 - t0);
    let best = 0;
    times.forEach((v, i) => {
      if (Math.abs(v - t) < Math.abs((times[best] ?? 0) - t)) best = i;
    });
    setAt(best);
  };
  const hovered = at === null ? null : times[at];
  const clipId = `clip-${title.replace(/\W+/g, '-')}`;

  return (
    <div ref={box} className="chart">
      <svg
        width={width}
        height={height}
        role="img"
        aria-label={title}
        onPointerMove={(e) => point(e.clientX, e.currentTarget.getBoundingClientRect().left)}
        onPointerLeave={() => setAt(null)}
      >
        <defs>
          <clipPath id={clipId}>
            <rect x={0} y={M.top - 6} width={width} height={height - M.top - M.bottom + 12} />
          </clipPath>
        </defs>
        {ticks(lo, hi).map((v) => (
          <g key={v}>
            <line x1={M.left} x2={width - M.right} y1={y(v)} y2={y(v)} stroke="var(--line)" />
            <text x={M.left - 8} y={y(v) + 4} textAnchor="end" className="chart-text">
              {axisLabel(v)}
            </text>
          </g>
        ))}
        {start === undefined ? null : <line x1={M.left} x2={width - M.right} y1={y(start)} y2={y(start)} stroke="var(--muted)" />}
        <text x={M.left} y={height - 6} className="chart-text">
          {day(t0)}
        </text>
        <text x={width - M.right} y={height - 6} textAnchor="end" className="chart-text">
          {day(t1)}
        </text>
        {hovered != null ? <line x1={x(hovered)} x2={x(hovered)} y1={M.top} y2={height - M.bottom} stroke="var(--line-strong)" /> : null}
        <g clipPath={`url(#${clipId})`}>
          {series.map((s) =>
            runs(s.points).map((run) =>
              run.length === 1 ? (
                <circle key={`${s.name}-${run[0]?.[0]}`} cx={x(run[0]?.[0] ?? 0)} cy={y(run[0]?.[1] ?? 0)} r="2" fill={s.colour} />
              ) : (
                <polyline
                  key={`${s.name}-${run[0]?.[0]}`}
                  points={run.map(([t, v]) => `${x(t).toFixed(1)},${y(v).toFixed(1)}`).join(' ')}
                  fill="none"
                  stroke={s.colour}
                  strokeWidth="2"
                  strokeDasharray={s.dashed ? '5 4' : undefined}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              ),
            ),
          )}
          {series.map((s) => {
            const p = s.points[at ?? s.points.length - 1];
            return p && p[1] !== null ? (
              <circle key={s.name} cx={x(p[0])} cy={y(p[1])} r="4" fill={s.colour} stroke="var(--panel)" strokeWidth="2" />
            ) : null;
          })}
        </g>
      </svg>
      {/* biome-ignore lint/a11y/useSemanticElements: a focusable separator is a splitter you can move; an <hr> can't be */}
      <div
        className="chart-resize"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Chart height"
        aria-valuemin={SIZE.min}
        aria-valuemax={SIZE.max}
        aria-valuenow={height}
        tabIndex={0}
        title="Drag to make the chart taller or shorter"
        onKeyDown={(e) => {
          const by = { ArrowDown: SIZE.step, ArrowUp: -SIZE.step }[e.key];
          if (by === undefined) return;
          e.preventDefault();
          setHeight(height + by);
        }}
        onPointerDown={(e) => {
          e.currentTarget.setPointerCapture(e.pointerId);
          drag.current = { y: e.clientY, h: height };
        }}
        onPointerMove={(e) => {
          if (drag.current) setHeight(drag.current.h + e.clientY - drag.current.y);
        }}
        onPointerUp={() => {
          drag.current = null;
        }}
        onPointerCancel={() => {
          drag.current = null;
        }}
      />
      {hovered != null && at !== null ? (
        <div className="chart-tip" style={x(hovered) > width / 2 ? { left: M.left + 4 } : { right: M.right + 4 }}>
          <div className="muted">{when(hovered)}</div>
          {series.map((s) => {
            const v = s.points[at]?.[1] ?? null;
            return (
              <div key={s.name}>
                <span className="chart-key" style={{ background: s.colour }} />
                <b>{v === null ? '–' : formatMoney(v)}</b> {s.name}
              </div>
            );
          })}
        </div>
      ) : null}
      <div className="chart-legend">
        {series.map((s) => (
          <span key={s.name}>
            <span className="chart-key" style={{ background: s.colour }} />
            {s.name}
          </span>
        ))}
        {start === undefined ? null : (
          <span>
            <span className="chart-key" style={{ background: 'var(--muted)', height: 1 }} />
            Doing nothing
          </span>
        )}
        {cut ? <span className="muted">Cut off above {formatMoney(cap ?? 0)}</span> : null}
      </div>
    </div>
  );
}
