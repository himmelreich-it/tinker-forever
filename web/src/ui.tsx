import { type ReactNode, useEffect, useState } from 'react';
import type { DataInfo, SkillRange } from '../../src/shared/api.ts';
import { formatMoney, toCoins } from '../../src/shared/money.ts';

/** Gold, silver and copper with coin dots, like the game. `signed` adds +/− and colours it. */
export function Money({ copper, signed = false }: { copper: number | null | undefined; signed?: boolean }) {
  if (copper === null || copper === undefined) {
    return (
      <span className="muted" title="Unknown">
        ?
      </span>
    );
  }
  const { gold, silver, copper: c, negative } = toCoins(copper);
  const parts: [number, string][] = [];
  if (gold) parts.push([gold, 'g']);
  if (gold || silver) parts.push([silver, 's']);
  parts.push([c, 'c']);
  const cls = signed ? (negative ? 'money neg' : 'money pos') : 'money';
  return (
    <span className={cls}>
      <span className="sr-only">{(signed && !negative ? '+' : '') + formatMoney(copper)}</span>
      <span aria-hidden="true" style={{ display: 'contents' }}>
        {signed ? (negative ? '−' : '+') : null}
        {parts.map(([v, k]) => (
          <span key={k} className={`coin ${k}`}>
            {v}
          </span>
        ))}
      </span>
    </span>
  );
}

export function Icon({ name }: { name: 'flask' | 'steps' | 'leaf' | 'box' | 'swap' | 'coins' | 'pulse' }) {
  const d = {
    flask: 'M9 3h6M10 3v6L5 19a1 1 0 0 0 1 1.5h12A1 1 0 0 0 19 19l-5-10V3',
    steps: 'M4 20h4v-5h4v-5h4V5h4',
    leaf: 'M5 19c0-9 6-14 15-14 0 9-5 15-14 15M5 19l7-7',
    box: 'M3 7l9-4 9 4-9 4-9-4zM3 7v10l9 4 9-4V7M12 11v10',
    swap: 'M4 8h13l-3-3M20 16H7l3 3',
    coins: 'M4 7c0-4 16-4 16 0s-16 4-16 0M4 7v5c0 4 16 4 16 0V7M4 12v5c0 4 16 4 16 0v-5',
    pulse: 'M3 12h4l3-7 4 14 3-7h4',
  }[name];
  return (
    <svg className="ic" viewBox="0 0 24 24" aria-hidden="true">
      <path d={d} />
    </svg>
  );
}

/** The orange → yellow → green → grey band of a recipe, with its four thresholds. */
export function SkillBar({ skill }: { skill: SkillRange }) {
  const { orange, yellow, green, grey } = skill;
  const start = orange ?? yellow ?? 0;
  const span = Math.max(1, (grey ?? start + 40) - start + 15);
  const w = (a: number | null, b: number | null) => (a === null || b === null ? 0 : ((b - a) / span) * 100);
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 4, minWidth: 120 }}>
      <div className="skillbar" aria-hidden="true">
        <div style={{ width: `${w(orange, yellow)}%`, background: 'var(--orange)' }} />
        <div style={{ width: `${w(yellow, green)}%`, background: 'var(--yellow)' }} />
        <div style={{ width: `${w(green, grey)}%`, background: 'var(--green)' }} />
        <div style={{ flex: 1, background: 'var(--grey)' }} />
      </div>
      <span style={{ fontSize: 12, fontVariantNumeric: 'tabular-nums' }}>
        <span className="sk-o">{orange ?? '?'}</span> · <span className="sk-y">{yellow ?? '?'}</span> ·{' '}
        <span className="sk-g">{green ?? '?'}</span> · <span className="sk-x">{grey ?? '?'}</span>
        {skill.source === 'classic' ? <ClassicTag /> : null}
      </span>
    </div>
  );
}

export function ClassicTag() {
  return (
    <abbr className="tag" title="Classic-derived value, not yet confirmed in Forever">
      C
    </abbr>
  );
}

export function Switch({ checked, label, onChange }: { checked: boolean; label: string; onChange: (next: boolean) => void }) {
  return (
    <button type="button" role="switch" className="sw" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}>
      <span />
    </button>
  );
}

/** "12 min ago", kept fresh. */
export function Ago({ iso }: { iso: string | null }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(t);
  }, []);
  if (!iso) return <span>never</span>;
  return (
    <time dateTime={iso} title={new Date(iso).toLocaleString('en-GB')}>
      {ago(now - Date.parse(iso))}
    </time>
  );
}

export function ago(ms: number): string {
  const min = Math.round(ms / 60_000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} h ago`;
  return `${Math.round(h / 24)} days ago`;
}

/** "~12" per day, or "?" when there's no estimate yet. */
export function approxPerDay(n: number | null): string {
  return n === null ? '?' : `~${perDay(n)}`;
}

export function perDay(n: number | null): string {
  if (n === null) return '?';
  if (n > 0 && n < 1) return '<1';
  return String(Math.round(n));
}

export function soldColour(n: number | null): string {
  if (n === null) return 'var(--muted)';
  return n >= 20 ? 'var(--pos)' : n >= 5 ? '#f2d43a' : '#ff8a6b';
}

/** Banner for sample data and a thin AH history, shown on every data page. */
export function DataBanner({ data }: { data: DataInfo }) {
  return (
    <>
      {data.mode === 'sample' ? (
        <div className="banner" role="note">
          Sample data: prices and sales are made up. Live data starts once the worker runs with Battle.net credentials.
        </div>
      ) : null}
      {data.mode === 'live' && data.snapshotAt === null ? (
        <div className="banner" role="note">
          No auction house snapshot yet: prices fill in after the worker's first scan.
        </div>
      ) : null}
    </>
  );
}

export function Loading({ children }: { children?: ReactNode }) {
  return (
    <p className="muted" aria-live="polite">
      {children ?? 'Loading…'}
    </p>
  );
}

export function Failed({ message }: { message: string }) {
  return (
    <div className="banner error" role="alert">
      Couldn't load this page: {message}
    </div>
  );
}

export function SnapshotLine({ data, prefix }: { data: DataInfo; prefix: string }) {
  return (
    <div className="muted kicker">
      {prefix} · AH snapshot <Ago iso={data.snapshotAt} /> · AH cut {data.ahCutPct}%
    </div>
  );
}

/**
 * A wide table's horizontal scroll box. It is focusable so keyboard users can
 * scroll it too (WCAG 2.1.1); axe flags it otherwise on narrow screens.
 */
export function ScrollBox({ label, children }: { label: string; children: ReactNode }) {
  return (
    // biome-ignore lint/a11y/noNoninteractiveTabindex: a scrollable region has to be reachable by keyboard
    <section className="scroll" aria-label={label} tabIndex={0}>
      {children}
    </section>
  );
}
