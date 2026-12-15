import { useId, useMemo, useState } from 'react';
import { Link, NavLink, useParams } from 'react-router';
import type { RecipeRow, RecipesResponse } from '../../../src/shared/api.ts';
import { aboveSkill } from '../../../src/shared/skill.ts';
import { useApi } from '../api.ts';
import { useProfessions } from '../Layout.tsx';
import { useSkill } from '../skill.ts';
import {
  approxPerDay,
  ClassicTag,
  DataBanner,
  Failed,
  Icon,
  Loading,
  Money,
  perDay,
  ScrollBox,
  SkillBar,
  SnapshotLine,
  soldColour,
} from '../ui.tsx';
import { Effect } from './Effect.tsx';
import { RecipeLink } from './RecipeLink.tsx';
import {
  filterRecipes,
  LEARN_LABEL,
  SELLS_PER_DAY,
  type SortKey,
  type SourceFilter,
  sortRecipes,
  stateText,
  summarize,
} from './recipes-logic.ts';
import { SkillInput } from './SkillInput.tsx';

const SOURCES: [SourceFilter, string][] = [
  ['trainer', 'Trainer'],
  ['vendor', 'Vendor'],
  ['hard', 'Quest / drop'],
];

export function Recipes() {
  const { slug = 'alchemy' } = useParams();
  const [res] = useApi<RecipesResponse>(`/api/professions/${slug}/recipes`);
  const { crafting } = useProfessions();
  const [skill, setSkill] = useSkill(slug);

  return (
    <>
      {crafting.length > 1 ? (
        <nav aria-label="Profession" className="group">
          {crafting.map((p) => (
            <NavLink
              key={p.slug}
              to={`/recipes/${p.slug}`}
              className="btn"
              style={{ display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}
            >
              {p.name}
            </NavLink>
          ))}
        </nav>
      ) : null}
      {res.state === 'loading' ? <Loading /> : null}
      {res.state === 'error' ? <Failed message={res.message} /> : null}
      {res.state === 'ok' ? <RecipesView body={res.data} skill={skill} setSkill={setSkill} /> : null}
    </>
  );
}

function RecipesView({ body, skill, setSkill }: { body: RecipesResponse; skill: number; setSkill: (n: number) => void }) {
  const [query, setQuery] = useState('');
  const [sources, setSources] = useState<ReadonlySet<SourceFilter>>(new Set());
  // "Skill up to" filters by default; switch this off to look at what opens later.
  const [onlyLearnable, setOnlyLearnable] = useState(true);
  const [onlySelling, setOnlySelling] = useState(false);
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'profit', dir: -1 });
  const searchId = useId();

  const summary = useMemo(() => summarize(body.rows, skill), [body.rows, skill]);
  const rows = useMemo(
    () => sortRecipes(filterRecipes(body.rows, { query, skill, sources, onlyLearnable, onlySelling }), sort.key, sort.dir),
    [body.rows, query, skill, sources, onlyLearnable, onlySelling, sort],
  );
  const partner = body.profession.fedBy[0];

  const sorter = (key: SortKey, first: 1 | -1) => () => setSort((s) => ({ key, dir: s.key === key ? (s.dir === 1 ? -1 : 1) : first }));
  const ariaSort = (key: SortKey) => (sort.key === key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined);
  const arrow = (key: SortKey) => (sort.key === key ? (sort.dir === 1 ? '▲' : '▼') : '');

  return (
    <>
      <header className="page-head">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <SnapshotLine data={body.data} prefix="Recipes" />
          <h1>{body.profession.name}</h1>
        </div>
      </header>
      <DataBanner data={body.data} />

      <section className="cards" aria-label="Summary">
        <div className="panel card">
          <div className="cz muted card-label">Profitable up to skill {skill}</div>
          <div className="cz" style={{ fontSize: 30, fontWeight: 700, color: 'var(--pos)' }}>
            {summary.profitable}
          </div>
          <div className="muted" style={{ fontSize: 13 }}>
            of {summary.learnable} recipes learnable by then
          </div>
        </div>
        <div className="panel card">
          <div className="cz muted card-label">Best AH profit now</div>
          {summary.best ? (
            <>
              <div style={{ fontSize: 22 }}>
                <Money copper={summary.best.profitAh} signed />
              </div>
              <div className="muted" style={{ fontSize: 13 }}>
                {summary.best.name} · sells {perDay(summary.best.soldPerDay)}/day
              </div>
            </>
          ) : (
            <div className="muted">Nothing profitable at this skill yet</div>
          )}
        </div>
        <div className="panel card">
          <div className="cz muted card-label">Next worthwhile step</div>
          {summary.next ? (
            <>
              <div className="card-value" style={{ color: 'var(--title)' }}>
                {summary.next.name}
              </div>
              <div className="muted" style={{ fontSize: 13 }}>
                Learn at {summary.next.skill.orange} · {summary.next.learn?.kind ?? 'unknown source'}
                {summary.next.learn?.cost ? (
                  <>
                    {' · '}
                    <Money copper={summary.next.learn.cost} />
                  </>
                ) : null}
              </div>
            </>
          ) : (
            <div className="muted">Nothing better above your skill</div>
          )}
        </div>
        {partner ? (
          <div className="panel card">
            <div className="cz muted card-label">Gathering partner</div>
            <div className="card-value" style={{ textTransform: 'capitalize' }}>
              {partner}
            </div>
            <div style={{ fontSize: 13 }}>
              <Link to={`/gathering/${partner}`}>Sell raw or craft?</Link>
            </div>
          </div>
        ) : null}
      </section>

      <section className="panel" aria-label="Recipe list">
        <div className="toolbar">
          <label htmlFor={searchId} className="sr-only">
            Search recipes
          </label>
          <input
            id={searchId}
            className="in"
            type="search"
            placeholder="Search recipe, material or effect"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            style={{ flex: '1 1 220px', maxWidth: 320 }}
          />
          <SkillInput label="Skill up to" value={skill} onChange={setSkill} />
          <fieldset className="group">
            <legend className="sr-only">How the recipe is learned</legend>
            <button type="button" className="btn" aria-pressed={sources.size === 0} onClick={() => setSources(new Set())}>
              All
            </button>
            {SOURCES.map(([key, label]) => (
              <button
                key={key}
                type="button"
                className="btn"
                aria-pressed={sources.has(key)}
                onClick={() => setSources(toggled(sources, key))}
              >
                {label}
              </button>
            ))}
          </fieldset>
          <button type="button" className="btn" aria-pressed={onlyLearnable} onClick={() => setOnlyLearnable(!onlyLearnable)}>
            Hide above skill
          </button>
          <button type="button" className="btn" aria-pressed={onlySelling} onClick={() => setOnlySelling(!onlySelling)}>
            Sells {SELLS_PER_DAY}+/day
          </button>
          <div className="muted" style={{ marginLeft: 'auto', fontSize: 13 }} aria-live="polite">
            {rows.length} recipes
          </div>
        </div>
        <ScrollBox label="Recipes table">
          <table className="t sticky-first">
            <thead>
              <tr>
                <th scope="col" aria-sort={ariaSort('name')}>
                  <button type="button" onClick={sorter('name', 1)}>
                    Recipe {arrow('name')}
                  </button>
                </th>
                <th scope="col" className="num" aria-sort={ariaSort('sold')}>
                  <button type="button" onClick={sorter('sold', -1)}>
                    Sold / day {arrow('sold')}
                  </button>
                </th>
                <th scope="col" aria-sort={ariaSort('skill')}>
                  <button type="button" onClick={sorter('skill', 1)}>
                    Skill {arrow('skill')}
                  </button>
                </th>
                <th scope="col">Materials</th>
                <th scope="col" className="num">
                  Cost
                </th>
                <th scope="col" className="num">
                  Vendor
                </th>
                <th scope="col" className="num">
                  AH after cut
                </th>
                <th scope="col" className="num" aria-sort={ariaSort('profit')}>
                  <button type="button" onClick={sorter('profit', -1)}>
                    Profit AH {arrow('profit')}
                  </button>
                </th>
                <th scope="col" className="num">
                  Profit vendor
                </th>
                <th scope="col">Recipe from</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <RecipeLine key={r.id} r={r} skill={skill} profession={body.profession.slug} />
              ))}
            </tbody>
          </table>
          {rows.length === 0 ? <p className="empty muted">No recipes match these filters.</p> : null}
        </ScrollBox>
        <div className="legend muted">
          <span>
            <ClassicTag /> Classic-derived value, not yet confirmed in Forever
          </span>
          <span>Posted: units newly put up for sale per day</span>
          <span>
            Sold / day: estimated from listings that vanish early, some of which were cancelled. &quot;Sure&quot; is the part certainly
            bought
          </span>
          <span>Materials priced at the cheaper of AH and vendor</span>
          <span style={{ color: 'var(--warn)' }}>Cheap AH sales: 1s minimum deposit may still apply</span>
        </div>
      </section>
    </>
  );
}

function RecipeLine({ r, skill, profession }: { r: RecipeRow; skill: number; profession: string }) {
  const dim = aboveSkill(r.skill, skill);
  const q = `q${r.quality ?? 1}`;
  const learn = r.learn ? LEARN_LABEL[r.learn.kind] : null;
  return (
    <tr className={dim ? 'dim' : undefined}>
      <td>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center', minWidth: 210 }}>
          <div className={`icon q ${q}`}>
            <Icon name="flask" />
          </div>
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            <span className={`q ${q}`} style={{ fontWeight: 700 }}>
              <RecipeLink profession={profession} id={r.id}>
                {r.name}
              </RecipeLink>
            </span>
            <span className="muted" style={{ fontSize: 12 }}>
              {stateText(r, skill)}
            </span>
            <Effect r={r} />
          </div>
        </div>
      </td>
      <td className="num">
        <Sales r={r} />
      </td>
      <td>
        <SkillBar skill={r.skill} />
      </td>
      <td style={{ fontSize: 13, minWidth: 190 }}>
        {r.reagents.map((g, i) => (
          <span key={g.itemId}>
            {i ? ', ' : ''}
            {g.quantity > 1 ? `${g.quantity} ` : ''}
            {g.name ?? `Item ${g.itemId}`}
            {g.unitPrice === null ? <span title="No price: not on the AH and no vendor sells it"> (?)</span> : null}
          </span>
        ))}
      </td>
      <td className="num">
        <Money copper={r.cost} />
      </td>
      <td className="num">
        <Money copper={r.vendorSell} />
      </td>
      <td className="num">
        <Money copper={r.ahNet} />
      </td>
      <td className="num">
        <Money copper={r.profitAh} signed />
      </td>
      <td className="num">{r.vendorSell === null ? <span className="muted">missing</span> : <Money copper={r.profitVendor} signed />}</td>
      <td>
        {learn && r.learn ? (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3, alignItems: 'flex-start' }}>
            <span className="chip" style={{ color: learn[1], borderColor: learn[1] }}>
              {learn[0]}
            </span>
            <span className="muted" style={{ fontSize: 12 }}>
              {learnNote(r)}
            </span>
          </div>
        ) : (
          <span className="muted">{r.sources.length ? 'Other faction only' : 'Unknown'}</span>
        )}
      </td>
    </tr>
  );
}

/** What sells against what is put up for sale. */
function Sales({ r }: { r: RecipeRow }) {
  return (
    <div className="sales">
      <span style={{ fontWeight: 700, color: soldColour(r.soldPerDay) }}>{approxPerDay(r.soldPerDay)} sold</span>
      {r.surePerDay === null ? null : <span className="muted">{perDay(r.surePerDay)} sure</span>}
      <span className="muted">{approxPerDay(r.postedPerDay)} posted</span>
      <span className="muted">{r.listed ?? '?'} listed now</span>
    </div>
  );
}

function learnNote(r: RecipeRow) {
  const l = r.learn;
  if (!l) return null;
  if (l.note) return l.note;
  if (l.cost === 0) return 'Free';
  if (l.cost === null) return '';
  return (
    <>
      <Money copper={l.cost} />
      {l.costSource === 'classic' ? <ClassicTag /> : null}
    </>
  );
}

/** `set` with `key` added, or removed when it was there. */
function toggled<T>(set: ReadonlySet<T>, key: T): ReadonlySet<T> {
  const next = new Set(set);
  if (!next.delete(key)) next.add(key);
  return next;
}
