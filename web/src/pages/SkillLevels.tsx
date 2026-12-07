import { useEffect, useId, useRef, useState } from 'react';
import { Link, useParams } from 'react-router';
import type { RanksResponse, RecipeRow, RecipesResponse } from '../../../src/shared/api.ts';
import { skillColour } from '../../../src/shared/skill.ts';
import { useApi } from '../api.ts';
import { MAX_SKILL, useSkill } from '../skill.ts';
import { approxPerDay, ClassicTag, DataBanner, Failed, Loading, Money } from '../ui.tsx';
import { LEARN_LABEL, makeNow, nextStep, opensSoon, SOON_POINTS } from './recipes-logic.ts';

const COLOUR = {
  orange: 'var(--orange)',
  yellow: 'var(--yellow)',
  green: 'var(--green)',
  grey: '#8c8c8c',
  unlearnable: '#8c8c8c',
  unknown: '#8c8c8c',
} as const;

/** Pin colour: clearly profitable, about break-even (fine for skill-ups), or losing gold. */
function profitColour(p: number | null): string {
  if (p === null) return '#8c8c8c';
  return p > 5000 ? 'var(--pos)' : p > 0 ? '#f2d43a' : 'var(--neg)';
}

function learnText(r: RecipeRow): string {
  if (!r.learn) return r.sources.length ? 'Other faction only' : 'Source unknown';
  const label = LEARN_LABEL[r.learn.kind]?.[0].split(' · ')[0] ?? r.learn.kind;
  return r.learn.note ? `${label} · ${r.learn.note}` : label;
}

export function SkillLevels() {
  const { slug = 'alchemy' } = useParams();
  const [recipes] = useApi<RecipesResponse>(`/api/professions/${slug}/recipes`);
  const [ranks] = useApi<RanksResponse>(`/api/professions/${slug}/ranks`);
  const [skill, setSkill] = useSkill(slug);
  const sliderId = useId();

  if (recipes.state === 'error') return <Failed message={recipes.message} />;
  if (ranks.state === 'error') return <Failed message={ranks.message} />;
  if (recipes.state !== 'ok' || ranks.state !== 'ok') return <Loading />;

  const rows = recipes.data.rows;
  const now = makeNow(rows, skill);
  const soon = opensSoon(rows, skill);
  const next = nextStep(rows, skill);

  return (
    <>
      <header className="page-head">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <div className="muted kicker">{recipes.data.profession.name} · by skill level</div>
          <h1>The road to {MAX_SKILL}</h1>
        </div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 12, minWidth: 'min(360px, 100%)', flex: '0 1 360px' }}>
          <label htmlFor={sliderId} className="muted" style={{ whiteSpace: 'nowrap' }}>
            Your skill
          </label>
          <input id={sliderId} type="range" min={1} max={MAX_SKILL} value={skill} onChange={(e) => setSkill(Number(e.target.value))} />
          <span className="cz" style={{ fontSize: 22, color: 'var(--title)', minWidth: 44, textAlign: 'right' }}>
            {skill}
          </span>
        </div>
      </header>
      <DataBanner data={recipes.data.data} />

      <section className="panel pad" aria-label="Skill track" style={{ display: 'flex', flexDirection: 'column', gap: 18 }}>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(170px, 1fr))', gap: 10 }}>
          {ranks.data.ranks.map((k) => {
            const current =
              skill >= k.minSkill && skill <= k.maxSkill && !ranks.data.ranks.some((o) => o.rank > k.rank && skill >= o.minSkill);
            return (
              <div
                key={k.rank}
                aria-current={current ? 'step' : undefined}
                style={{
                  border: `1px solid ${current ? '#d4a843' : 'var(--line-strong)'}`,
                  background: current ? '#2b1f10' : 'var(--side)',
                  borderRadius: 4,
                  padding: '10px 12px',
                }}
              >
                <div className="cz" style={{ fontWeight: 700, color: current ? 'var(--title)' : '#cdbd99' }}>
                  {k.name}
                </div>
                <div className="muted" style={{ fontSize: 13 }}>
                  Skill {k.minSkill}–{k.maxSkill}
                  {k.charLevel ? ` · char. level ${k.charLevel}` : ''}
                </div>
                <div style={{ fontSize: 13 }}>
                  Training <Money copper={k.cost} />
                  {k.costSource === 'classic' ? <ClassicTag /> : null}
                </div>
              </div>
            );
          })}
          {ranks.data.ranks.length === 0 ? <p className="muted">No rank data yet.</p> : null}
        </div>

        <PinChart rows={rows} skill={skill} />
        <div className="muted" style={{ display: 'flex', flexWrap: 'wrap', gap: 18, fontSize: 12 }}>
          <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
            <span className="dot" style={{ background: 'var(--pos)' }} />
            Profitable on the AH
          </span>
          <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
            <span className="dot" style={{ background: '#f2d43a' }} />
            Break-even, good for skill-ups
          </span>
          <span style={{ display: 'inline-flex', gap: 6, alignItems: 'center' }}>
            <span className="dot" style={{ background: 'var(--neg)' }} />
            Loses gold
          </span>
        </div>
      </section>

      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(300px, 1fr))', gap: 16 }}>
        <section className="panel pad" aria-labelledby="h-now">
          <h2 id="h-now" className="h">
            Make now for profit
          </h2>
          <div className="muted" style={{ fontSize: 13, marginBottom: 6 }}>
            Learnable at {skill} · profit per craft after {recipes.data.data.ahCutPct}% cut
          </div>
          {now.map((r) => {
            const c = skillColour(r.skill, skill);
            return (
              <div className="row" key={r.id}>
                <span className="dot" style={{ background: COLOUR[c] }} title={`${c} at your skill`} />
                <div style={{ flex: 1, minWidth: 0 }}>
                  <div style={{ fontWeight: 700 }}>{r.name}</div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {approxPerDay(r.soldPerDay)}/day · {c} skill-ups
                  </div>
                </div>
                <Money copper={r.profitAh} signed />
              </div>
            );
          })}
          {now.length === 0 ? <p className="muted">Nothing profitable that still gives skill-ups at {skill}.</p> : null}
        </section>

        <section className="panel pad" aria-labelledby="h-soon">
          <h2 id="h-soon" className="h">
            Opens in the next {SOON_POINTS} points
          </h2>
          <div className="muted" style={{ fontSize: 13, marginBottom: 6 }}>
            What to aim for while levelling
          </div>
          {soon.map((r) => (
            <div className="row" key={r.id}>
              <span className="cz" style={{ minWidth: 34, color: 'var(--orange-text)', fontWeight: 700 }}>
                {r.skill.orange}
              </span>
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 700 }}>{r.name}</div>
                <div className="muted" style={{ fontSize: 12 }}>
                  {learnText(r)}
                </div>
              </div>
              <Money copper={r.profitAh} signed />
            </div>
          ))}
          {soon.length === 0 ? <p className="muted">Nothing new in the next {SOON_POINTS} points.</p> : null}
        </section>

        <section className="panel pad" aria-labelledby="h-next" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          <h2 id="h-next" className="h">
            Next worthwhile step
          </h2>
          {next ? (
            <>
              <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--title)' }}>{next.name}</div>
              <div className="muted" style={{ fontSize: 13 }}>
                Best profit × daily sales among recipes you reach within {SOON_POINTS} points.
              </div>
              <dl style={{ display: 'grid', gridTemplateColumns: 'auto 1fr', gap: '6px 16px', margin: 0 }}>
                <dt className="muted">Learn at</dt>
                <dd style={{ margin: 0 }}>{next.skill.orange}</dd>
                <dt className="muted">Profit per craft</dt>
                <dd style={{ margin: 0 }}>
                  <Money copper={next.profitAh} signed />
                </dd>
                <dt className="muted">Sells</dt>
                <dd style={{ margin: 0 }}>{approxPerDay(next.soldPerDay)} per day</dd>
                <dt className="muted">Recipe</dt>
                <dd style={{ margin: 0 }}>{learnText(next)}</dd>
              </dl>
              <Link to={`/recipes/${slug}`}>See it in the recipe list</Link>
            </>
          ) : (
            <p className="muted">You're past every recipe we know of.</p>
          )}
        </section>
      </div>
    </>
  );
}

const MIN_PIN_ROWS = 4;
const ROW_H = 30;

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
 * out greedily over a few rows so neighbours don't overlap, and kept inside the box.
 */
function PinChart({ rows, skill }: { rows: RecipeRow[]; skill: number }) {
  const [ref, width] = useWidth();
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
      return { r, learn, label, at, left, row };
    });
  const track = Math.max(MIN_PIN_ROWS, rowEnd.length) * ROW_H + 10;
  return (
    <div
      ref={ref}
      style={{ position: 'relative', height: track + 36, margin: '0 8px' }}
      role="img"
      aria-label={`Recipes placed by the skill at which they become learnable; you are at ${skill}`}
    >
      <div style={{ position: 'absolute', left: 0, right: 0, top: track, height: 4, background: 'var(--line-strong)', borderRadius: 2 }} />
      <div style={{ position: 'absolute', left: 0, width: x(skill), top: track, height: 4, background: '#d4a843', borderRadius: 2 }} />
      {width > 0
        ? pins.map(({ r, learn, label, at, left, row }) => (
            <div key={r.id} title={`${r.name} · learn at ${learn}`} style={{ opacity: learn > skill ? 0.75 : 1 }}>
              <span style={{ position: 'absolute', left, top: row * ROW_H, fontSize: 11, whiteSpace: 'nowrap', color: 'var(--text)' }}>
                {label}
              </span>
              <span
                style={{
                  position: 'absolute',
                  left: at - 0.5,
                  top: row * ROW_H + 16,
                  width: 1,
                  height: track - row * ROW_H - 16,
                  background: '#3c2c14',
                }}
              />
              <span
                className="dot"
                style={{ position: 'absolute', left: at - 5, top: row * ROW_H + 15, background: profitColour(r.profitAh) }}
              />
            </div>
          ))
        : null}
      <div style={{ position: 'absolute', left: x(skill) - 9, top: track - 20 }}>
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
    </div>
  );
}
