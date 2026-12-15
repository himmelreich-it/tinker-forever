import { useEffect, useId, useRef, useState } from 'react';
import { Link } from 'react-router';
import type { RecipeRow } from '../../../src/shared/api.ts';
import { MAX_SKILL } from '../skill.ts';
import { approxPerDay, Money, SkillBar } from '../ui.tsx';
import { Effect } from './Effect.tsx';
import { recipePath } from './RecipeLink.tsx';
import { learnText } from './recipes-logic.ts';

const MIN_PIN_ROWS = 4;
const ROW_H = 30;
const CARD_W = 280;
/** Room a card needs below its pin; with less, it opens above. */
const CARD_SPACE = 260;

/** Pin colour: clearly profitable, about break-even (fine for skill-ups), or losing gold. */
function profitColour(p: number | null): string {
  if (p === null) return '#8c8c8c';
  return p > 5000 ? 'var(--pos)' : p > 0 ? '#f2d43a' : 'var(--neg)';
}

/** Width of an element, following resizes. */
function useWidth(): [React.RefObject<HTMLDivElement | null>, number] {
  const ref = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const ro = new ResizeObserver(([entry]) => setWidth(entry?.contentRect.width ?? 0));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  return [ref, width];
}

/**
 * Recipes on a 1–300 line at the skill they become learnable. Labels are laid
 * out greedily over a few rows so neighbours don't overlap, and kept inside the
 * box. Each pin links to its recipe and shows a card on hover or focus.
 */
export function PinChart({ rows, skill, profession }: { rows: RecipeRow[]; skill: number; profession: string }) {
  const [ref, width] = useWidth();
  const [shown, setShown] = useState<{ id: number; above: boolean } | null>(null);
  const cardId = useId();
  useEffect(() => {
    if (!shown) return;
    const close = (e: KeyboardEvent) => e.key === 'Escape' && setShown(null);
    window.addEventListener('keydown', close);
    return () => window.removeEventListener('keydown', close);
  }, [shown]);

  const x = (s: number) => (Math.max(1, Math.min(MAX_SKILL, s)) / MAX_SKILL) * width;
  const rowEnd: number[] = [];
  const pins = rows
    .flatMap((r) => (r.skill.orange === null ? [] : [{ r, learn: r.skill.orange }]))
    .sort((a, b) => a.learn - b.learn)
    .map(({ r, learn }) => {
      const label = r.name.replace(/ Potion$/, '');
      const labelW = label.length * 6.6 + 8;
      const at = x(learn);
      const left = Math.max(0, Math.min(width - labelW, at - labelW / 2));
      // First row with room; a new row when none has (narrow screens get a taller chart).
      let row = rowEnd.findIndex((end) => left > end + 8);
      if (row < 0) row = rowEnd.push(Number.NEGATIVE_INFINITY) - 1;
      rowEnd[row] = left + labelW;
      return { r, learn, label, labelW, at, left, row };
    });
  const track = Math.max(MIN_PIN_ROWS, rowEnd.length) * ROW_H + 10;
  const height = track + 36;
  const active = shown ? pins.find((p) => p.r.id === shown.id) : undefined;

  const show = (id: number, el: HTMLElement) => {
    const box = el.getBoundingClientRect();
    setShown({ id, above: box.bottom + CARD_SPACE > window.innerHeight && box.top > CARD_SPACE });
  };
  const hide = (id: number) => setShown((s) => (s?.id === id ? null : s));

  return (
    <div ref={ref} style={{ position: 'relative', height, margin: '0 8px' }}>
      <div style={{ position: 'absolute', left: 0, right: 0, top: track, height: 4, background: 'var(--line-strong)', borderRadius: 2 }} />
      <div style={{ position: 'absolute', left: 0, width: x(skill), top: track, height: 4, background: '#d4a843', borderRadius: 2 }} />
      {width > 0
        ? pins.map(({ r, at, row }) => (
            <span
              key={r.id}
              style={{
                position: 'absolute',
                left: at - 0.5,
                top: row * ROW_H + 16,
                width: 1,
                height: track - row * ROW_H - 16,
                background: active?.r.id === r.id ? '#d4a843' : '#3c2c14',
                pointerEvents: 'none',
              }}
            />
          ))
        : null}
      <ul className="plain" aria-label={`Recipes by the skill at which they become learnable; you are at ${skill}`}>
        {width > 0
          ? pins.map(({ r, learn, label, labelW, at, left, row }) => (
              <li key={r.id}>
                <Link
                  to={recipePath(profession, r.id)}
                  className="pin"
                  aria-label={`${r.name}, learnable at ${learn}`}
                  aria-describedby={active?.r.id === r.id ? cardId : undefined}
                  style={{ left, top: row * ROW_H, width: labelW, height: ROW_H - 2, opacity: learn > skill ? 0.75 : 1 }}
                  onMouseEnter={(e) => show(r.id, e.currentTarget)}
                  onMouseLeave={() => hide(r.id)}
                  onFocus={(e) => show(r.id, e.currentTarget)}
                  onBlur={() => hide(r.id)}
                >
                  {label}
                  <span
                    className="dot"
                    style={{ position: 'absolute', left: at - left - 5, top: 15, background: profitColour(r.profitAh) }}
                  />
                </Link>
              </li>
            ))
          : null}
      </ul>
      <div style={{ position: 'absolute', left: x(skill) - 9, top: track - 20, pointerEvents: 'none' }}>
        <svg width="18" height="32" viewBox="0 0 18 32" aria-hidden="true">
          <path d="M9 2l7 9-7 9-7-9z" fill="#ffd75e" stroke="#000" />
          <path d="M9 20v12" stroke="#ffd75e" strokeWidth="2" />
        </svg>
      </div>
      <div
        className="muted"
        style={{ position: 'absolute', left: 0, right: 0, top: track + 14, display: 'flex', justifyContent: 'space-between', fontSize: 12 }}
      >
        <span>1</span>
        <span>75</span>
        <span>150</span>
        <span>225</span>
        <span>300</span>
      </div>
      {active && shown ? (
        <div
          id={cardId}
          role="tooltip"
          className="pin-card"
          style={{
            width: Math.min(CARD_W, width),
            left: Math.max(0, Math.min(width - CARD_W, active.at - CARD_W / 2)),
            ...(shown.above ? { bottom: height - active.row * ROW_H + 4 } : { top: (active.row + 1) * ROW_H + 2 }),
          }}
        >
          <RecipeCard r={active.r} />
        </div>
      ) : null}
    </div>
  );
}

function RecipeCard({ r }: { r: RecipeRow }) {
  return (
    <>
      <div className={`q${r.quality ?? 1}`} style={{ fontWeight: 700, fontSize: 16 }}>
        {r.name}
      </div>
      <Effect r={r} />
      <SkillBar skill={r.skill} />
      <div style={{ fontSize: 13 }}>
        {r.reagents.map((g) => `${g.quantity > 1 ? `${g.quantity} ` : ''}${g.name ?? `Item ${g.itemId}`}`).join(', ')}
      </div>
      <div className="pin-card-facts">
        <span className="muted">Profit on the AH</span>
        <Money copper={r.profitAh} signed />
        <span className="muted">Materials</span>
        <Money copper={r.cost} />
        <span className="muted">Sold per day</span>
        <span>{approxPerDay(r.soldPerDay)}</span>
        <span className="muted">Posted per day</span>
        <span>{approxPerDay(r.postedPerDay)}</span>
      </div>
      <div className="muted" style={{ fontSize: 13 }}>
        {learnText(r)}
      </div>
    </>
  );
}
