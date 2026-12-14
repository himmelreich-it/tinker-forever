import { useState } from 'react';
import { Link, NavLink, useParams } from 'react-router';
import type { GatheringResponse, GatherNode, GatherZone } from '../../../src/shared/api.ts';
import { formatChance } from '../../../src/shared/gathering.ts';
import { useApi } from '../api.ts';
import { useProfessions } from '../Layout.tsx';
import { useSkill } from '../skill.ts';
import { approxPerDay, ClassicTag, DataBanner, Failed, Icon, Loading, Money, ScrollBox, SnapshotLine } from '../ui.tsx';
import { RecipeLink } from './RecipeLink.tsx';
import { SkillInput } from './SkillInput.tsx';

/** Gathering difficulty: orange for 25 points after the node opens, then yellow, green, grey. */
function nodeColour(nodeSkill: number, skill: number): [string, string] {
  if (skill < nodeSkill) return ['#a08c6c', 'not yet'];
  if (skill < nodeSkill + 25) return ['var(--orange-text)', 'orange'];
  if (skill < nodeSkill + 50) return ['var(--yellow)', 'yellow'];
  if (skill < nodeSkill + 100) return ['var(--green-text)', 'green'];
  return ['var(--grey-text)', 'grey'];
}

const VERDICT: Record<NonNullable<GatherNode['verdict']>, [string, string]> = {
  craft: ['Craft it', 'var(--pos)'],
  sell: ['Sell raw', '#f2d43a'],
  even: ['About even', '#cdbd99'],
};

/** What a zone has of it: spawn points of a node, or a fish's catch chance. */
const amount = (z: GatherZone) => z.chance ?? z.count;

export function Gathering() {
  const { slug = 'herbalism' } = useParams();
  const { gathering } = useProfessions();
  return (
    <>
      {gathering.length > 1 ? (
        <nav aria-label="Profession" className="group">
          {gathering.map((p) => (
            <NavLink
              key={p.slug}
              to={`/gathering/${p.slug}`}
              className="btn"
              style={{ display: 'inline-flex', alignItems: 'center', textDecoration: 'none' }}
            >
              {p.name}
            </NavLink>
          ))}
        </nav>
      ) : null}
      <GatheringView key={slug} slug={slug} />
    </>
  );
}

function GatheringView({ slug }: { slug: string }) {
  const [res] = useApi<GatheringResponse>(`/api/gathering/${slug}`);
  const [skill, setSkill] = useSkill(slug);
  const [picked, setPicked] = useState<string | null>(null);

  if (res.state === 'loading') return <Loading />;
  if (res.state === 'error') return <Failed message={res.message} />;
  const { profession, nodes, bestZones, data } = res.data;
  const fishing = profession.slug === 'fishing';
  const current = nodes.find((n) => n.name === picked) ?? nodes.find((n) => skill >= n.skill && n.verdict === 'craft') ?? nodes[0];
  const maxAmount = Math.max(1, ...(current?.zones.map(amount) ?? []));

  return (
    <>
      <header className="page-head">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <SnapshotLine
            data={data}
            prefix={`Gathering${profession.feeds.length ? ` · feeds ${profession.feeds.map((p) => p[0]?.toUpperCase() + p.slice(1)).join(', ')}` : ''}`}
          />
          <h1>{profession.name}</h1>
        </div>
        <SkillInput label="Skill level" value={skill} onChange={setSkill} />
      </header>
      <DataBanner data={data} />

      <div className="split">
        <section className="panel" aria-label="Gathered items">
          <ScrollBox label="Gathered items table">
            <table className="t sticky-first">
              <thead>
                <tr>
                  <th scope="col">{profession.slug === 'herbalism' ? 'Herb' : fishing ? 'Fish' : 'Node'}</th>
                  <th scope="col">Skill</th>
                  <th scope="col" className="num">
                    AH raw
                  </th>
                  <th scope="col" className="num">
                    Sold / day
                  </th>
                  <th scope="col">Best crafted use</th>
                  <th scope="col" className="num">
                    Per item, crafted
                  </th>
                  <th scope="col">Verdict</th>
                </tr>
              </thead>
              <tbody>
                {nodes.map((n) => {
                  // A fish's skill is where it's caught; it says nothing about skill-ups.
                  const [colour, label] = fishing ? ['var(--text)', 'lowest zone skill'] : nodeColour(n.skill, skill);
                  const selected = n === current;
                  return (
                    <tr key={n.name} className={selected ? 'sel' : skill < n.skill ? 'dim' : undefined}>
                      <td>
                        <button
                          type="button"
                          className="pick"
                          aria-pressed={selected}
                          onClick={() => setPicked(n.name)}
                          style={{
                            font: 'inherit',
                            color: 'var(--text)',
                            background: 'none',
                            border: 0,
                            padding: 0,
                            cursor: 'pointer',
                            display: 'flex',
                            gap: 10,
                            alignItems: 'center',
                            minHeight: 36,
                            textAlign: 'left',
                          }}
                        >
                          <span className="icon q1" style={{ width: 30, height: 30, color: '#9fd08a' }}>
                            <Icon name="leaf" />
                          </span>
                          <span style={{ fontWeight: 700 }}>{n.name}</span>
                        </button>
                      </td>
                      <td style={{ color: colour, fontVariantNumeric: 'tabular-nums' }} title={label}>
                        {n.skill}
                      </td>
                      <td className="num">
                        <Money copper={n.ahNet} />
                      </td>
                      <td className="num">{approxPerDay(n.soldPerDay)}</td>
                      <td>
                        {n.bestUse ? (
                          <RecipeLink profession={n.bestUse.profession} id={n.bestUse.recipeId}>
                            {n.bestUse.recipeName}
                          </RecipeLink>
                        ) : (
                          <span className="muted">none known</span>
                        )}
                      </td>
                      <td className="num">
                        <Money copper={n.bestUse?.perItem ?? null} />
                      </td>
                      <td>
                        {n.verdict ? (
                          <span style={{ color: VERDICT[n.verdict][1], fontWeight: 700 }}>{VERDICT[n.verdict][0]}</span>
                        ) : (
                          <span className="muted">?</span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {nodes.length === 0 ? <p className="empty muted">No gathering data yet.</p> : null}
          </ScrollBox>
          <div className="legend muted">
            {fishing ? (
              <span>Skill: the lowest zone skill it's caught at</span>
            ) : (
              <span>
                Skill colour at your level: <span className="sk-o">orange</span> · <span className="sk-y">yellow</span> ·{' '}
                <span className="sk-g">green</span> · <span className="sk-x">grey</span> no skill-ups
              </span>
            )}
            <span>
              AH raw and crafted values are after the {data.ahCutPct}% cut; crafted = product minus the other materials, per item used
            </span>
          </div>
        </section>

        {current ? (
          <section className="panel pad" aria-labelledby="h-sel" style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
            <div>
              <div className="muted cz" style={{ fontSize: 12 }}>
                Where to find
              </div>
              <h2 id="h-sel" className="h">
                {current.name}
              </h2>
            </div>
            <ul style={{ listStyle: 'none', margin: 0, padding: 0, display: 'flex', flexDirection: 'column', gap: 10 }}>
              {current.zones.map((z) => (
                <li key={z.zoneName}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 14 }}>
                    <span>{z.zoneName}</span>
                    {z.chance === null ? (
                      <span className="muted">
                        {z.count} nodes{z.source === 'classic' ? <ClassicTag /> : null}
                      </span>
                    ) : (
                      <span className="muted">
                        {formatChance(z.chance)} of catches
                        <ClassicTag />
                        {z.count ? ` · ${z.count} caught` : ''}
                      </span>
                    )}
                  </div>
                  <div style={{ height: 8, background: '#0b0704', borderRadius: 2, marginTop: 4 }}>
                    <div style={{ height: 8, borderRadius: 2, background: '#4e8a35', width: `${(amount(z) / maxAmount) * 100}%` }} />
                  </div>
                </li>
              ))}
            </ul>
            {current.zones.length === 0 ? <p className="muted">No zone data.</p> : null}
            <div className="muted" style={{ fontSize: 12 }}>
              {fishing ? (
                <>
                  <ClassicTag /> Catch chances are Classic data; caught is what players' addons recorded in Forever.
                </>
              ) : (
                <>
                  <ClassicTag /> Spawn counts are Classic data until addons have seen them in Forever. No coordinates or faction.
                </>
              )}
            </div>
            <div style={{ borderTop: '1px solid var(--line-strong)', paddingTop: 12, display: 'flex', flexDirection: 'column', gap: 6 }}>
              <div className="cz" style={{ color: 'var(--gold)' }}>
                Raw or crafted?
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span className="muted">Sell raw (after cut)</span>
                <Money copper={current.ahNet} />
              </div>
              <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                <span className="muted">As {current.bestUse?.recipeName ?? '…'}</span>
                <Money copper={current.bestUse?.perItem ?? null} />
              </div>
              {current.verdict ? (
                <div style={{ fontWeight: 700, color: VERDICT[current.verdict][1] }}>
                  {VERDICT[current.verdict][0]}
                  {current.bestUse ? (
                    <>
                      {' · '}
                      <Link to={`/recipes/${current.bestUse.profession}`}>see the recipes</Link>
                    </>
                  ) : null}
                </div>
              ) : null}
            </div>
          </section>
        ) : null}
      </div>

      {bestZones.length ? (
        <section className="panel pad" aria-labelledby="h-z">
          <h2 id="h-z" className="h">
            Best zones by skill range
          </h2>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))', gap: 10, marginTop: 8 }}>
            {bestZones.map((b) => {
              const here = skill >= b.minSkill && skill < b.maxSkill;
              return (
                <div
                  key={b.minSkill}
                  aria-current={here ? 'true' : undefined}
                  style={{
                    border: `1px solid ${here ? '#d4a843' : 'var(--line-strong)'}`,
                    background: here ? '#2b1f10' : 'var(--side)',
                    borderRadius: 4,
                    padding: '10px 12px',
                    display: 'flex',
                    flexDirection: 'column',
                    gap: 2,
                  }}
                >
                  <span className="cz" style={{ color: here ? 'var(--title)' : '#cdbd99', fontWeight: 700 }}>
                    {b.minSkill} – {b.maxSkill}
                    {here ? ' · your level' : ''}
                  </span>
                  <span>{b.zones.join(', ')}</span>
                  <span className="muted" style={{ fontSize: 13 }}>
                    {b.nodes.join(', ')}
                  </span>
                </div>
              );
            })}
          </div>
        </section>
      ) : null}
    </>
  );
}
