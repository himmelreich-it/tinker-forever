import { useId } from 'react';
import { Link, useParams } from 'react-router';
import type { RanksResponse, RecipesResponse } from '../../../src/shared/api.ts';
import { skillColour } from '../../../src/shared/skill.ts';
import { useApi } from '../api.ts';
import { MAX_SKILL, useSkill } from '../skill.ts';
import { approxPerDay, ClassicTag, DataBanner, Failed, Loading, Money } from '../ui.tsx';
import { Effect } from './Effect.tsx';
import { PinChart } from './PinChart.tsx';
import { RecipeLink } from './RecipeLink.tsx';
import { learnText, makeNow, nextStep, opensSoon, SOON_POINTS } from './recipes-logic.ts';

const COLOUR = {
  orange: 'var(--orange)',
  yellow: 'var(--yellow)',
  green: 'var(--green)',
  grey: '#8c8c8c',
  unlearnable: '#8c8c8c',
  unknown: '#8c8c8c',
} as const;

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

        <PinChart rows={rows} skill={skill} profession={slug} />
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
                  <div style={{ fontWeight: 700 }}>
                    <RecipeLink profession={slug} id={r.id}>
                      {r.name}
                    </RecipeLink>
                  </div>
                  <div className="muted" style={{ fontSize: 12 }}>
                    {approxPerDay(r.soldPerDay)} sold/day · {c} skill-ups
                  </div>
                  <Effect r={r} />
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
                <div style={{ fontWeight: 700 }}>
                  <RecipeLink profession={slug} id={r.id}>
                    {r.name}
                  </RecipeLink>
                </div>
                <div className="muted" style={{ fontSize: 12 }}>
                  {learnText(r)}
                </div>
                <Effect r={r} />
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
              <div style={{ fontSize: 22, fontWeight: 700, color: 'var(--title)' }}>
                <RecipeLink profession={slug} id={next.id}>
                  {next.name}
                </RecipeLink>
              </div>
              <Effect r={next} />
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
