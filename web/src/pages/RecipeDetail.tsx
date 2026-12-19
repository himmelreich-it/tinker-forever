import { type ReactNode, useEffect } from 'react';
import { Link, useParams } from 'react-router';
import type { Ingredient, IngredientVendor, RecipeResponse, RecipeSource } from '../../../src/shared/api.ts';
import { formatChance } from '../../../src/shared/gathering.ts';
import { useApi } from '../api.ts';
import { useSkill } from '../skill.ts';
import { approxPerDay, ClassicTag, DataBanner, Failed, Loading, Money, perDay, SkillBar, SnapshotLine, soldColour } from '../ui.tsx';
import { Effect } from './Effect.tsx';
import { ItemLink } from './ItemLink.tsx';
import { RecipeLink } from './RecipeLink.tsx';
import { LEARN_LABEL, stateText } from './recipes-logic.ts';

/** How many zones to name per ingredient. */
const ZONES_SHOWN = 4;

export function RecipeDetail() {
  const { slug = '', id = '' } = useParams();
  // Keyed, so going from one recipe to another never shows the old one's data.
  return <RecipePage key={`${slug}/${id}`} slug={slug} id={id} />;
}

function RecipePage({ slug, id }: { slug: string; id: string }) {
  const [res] = useApi<RecipeResponse>(`/api/professions/${encodeURIComponent(slug)}/recipes/${encodeURIComponent(id)}`);
  const [skill] = useSkill(slug);
  // Braces matter: scrollTo can return a promise, which React would call as the cleanup.
  useEffect(() => {
    window.scrollTo(0, 0);
  }, []);
  if (res.state === 'loading') return <Loading />;
  if (res.state === 'error') return <Failed message={res.message} />;

  const { recipe: r, ingredients, profession, data } = res.data;
  const makes = r.makes.min === r.makes.max ? `${r.makes.min}` : `${r.makes.min}–${r.makes.max}`;
  const sources = r.sources.filter((s) => s.faction === null || s.faction === data.faction);

  return (
    <>
      <header className="page-head">
        <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
          <SnapshotLine data={data} prefix={`${profession.name} recipe`} />
          <h1 className={`q${r.quality ?? 1}`}>{r.name}</h1>
          <Effect r={r} />
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 16 }}>
            <Link to={`/recipes/${slug}`}>All {profession.name} recipes</Link>
            <Link to={`/skills/${slug}`}>By skill level</Link>
          </div>
        </div>
      </header>
      <DataBanner data={data} />

      <section className="cards" aria-label="Summary">
        <Card label="Profit on the AH">
          <div style={{ fontSize: 22 }}>
            <Money copper={r.profitAh} signed />
          </div>
          <div className="muted" style={{ fontSize: 13 }}>
            per craft, after the {data.ahCutPct}% cut
          </div>
        </Card>
        <Card label="Materials cost">
          <div style={{ fontSize: 22 }}>
            <Money copper={r.cost} />
          </div>
          <div className="muted" style={{ fontSize: 13 }}>
            {r.cost === null ? 'Not every ingredient has a price' : `makes ${makes}`}
          </div>
        </Card>
        <Card label="Sold per day">
          <div style={{ fontSize: 22, fontWeight: 700, color: soldColour(r.soldPerDay) }}>{approxPerDay(r.soldPerDay)}</div>
          <div className="muted" style={{ fontSize: 13 }}>
            {r.surePerDay === null ? '' : `${perDay(r.surePerDay)} sure · `}
            {approxPerDay(r.postedPerDay)} posted · {r.listed ?? '?'} listed now
          </div>
        </Card>
        <Card label="Skill">
          <SkillBar skill={r.skill} />
          <div className="muted" style={{ fontSize: 13 }}>
            {stateText(r, skill)}
          </div>
        </Card>
      </section>

      <div className="split">
        <section className="panel pad" aria-labelledby="h-ingredients">
          <h2 id="h-ingredients" className="h">
            Where to get the ingredients
          </h2>
          <ul className="plain">
            {ingredients.map((g) => (
              <IngredientItem key={g.itemId} g={g} hasSnapshot={data.snapshotAt !== null} />
            ))}
          </ul>
          {ingredients.length === 0 ? <p className="muted">No ingredients known.</p> : null}
        </section>

        <div style={{ display: 'flex', flexDirection: 'column', gap: 16, minWidth: 0 }}>
          <section className="panel pad" aria-labelledby="h-learn">
            <h2 id="h-learn" className="h">
              How to learn it
            </h2>
            <ul className="plain">
              {sources.map((s) => (
                <li className="line" key={`${s.kind}-${s.faction}-${s.note}`} style={{ flexWrap: 'wrap' }}>
                  <LearnWay s={s} />
                </li>
              ))}
            </ul>
            {sources.length === 0 ? (
              <p className="muted">{r.sources.length ? 'Other faction only' : 'No source known for this recipe.'}</p>
            ) : null}
          </section>

          <section className="panel pad" aria-labelledby="h-sell">
            <h2 id="h-sell" className="h">
              What it sells for
            </h2>
            <Fact label="Cheapest on the AH, each">
              <Money copper={r.ahPrice} />
            </Fact>
            <Fact label="AH per craft, after cut">
              <Money copper={r.ahNet} />
            </Fact>
            <Fact label="Vendor per craft">
              <Money copper={r.vendorSell} />
            </Fact>
            <Fact label="Profit at a vendor">
              <Money copper={r.profitVendor} signed />
            </Fact>
            {r.itemId === null ? null : (
              <p style={{ marginBottom: 0 }}>
                <ItemLink id={r.itemId} className="underlined">
                  Price history
                </ItemLink>
              </p>
            )}
          </section>
        </div>
      </div>
    </>
  );
}

function Card({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="panel card">
      <div className="cz muted card-label">{label}</div>
      {children}
    </div>
  );
}

function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="line" style={{ justifyContent: 'space-between' }}>
      <span className="muted">{label}</span>
      {children}
    </div>
  );
}

function LearnWay({ s }: { s: RecipeSource }) {
  const [label, colour] = LEARN_LABEL[s.kind] ?? [s.kind, 'var(--muted)'];
  return (
    <>
      <span className="chip" style={{ color: colour, borderColor: colour }}>
        {label}
      </span>
      {s.note ? <span>{s.note}</span> : null}
      {s.cost === null ? null : s.cost === 0 ? (
        <span>Free</span>
      ) : (
        <span>
          <Money copper={s.cost} />
          {s.costSource === 'classic' ? <ClassicTag /> : null}
        </span>
      )}
      {s.limitedStock ? <span className="muted">limited stock</span> : null}
    </>
  );
}

function IngredientItem({ g, hasSnapshot }: { g: Ingredient; hasSnapshot: boolean }) {
  const name = g.name ?? `Item ${g.itemId}`;
  const known = g.ahPrice !== null || g.gathered.length + g.craftedBy.length + g.vendorCount > 0;
  return (
    <li className="ingredient" aria-label={name}>
      <div className="ingredient-head">
        <span className={`q${g.quality ?? 1}`} style={{ fontWeight: 700, fontSize: 17 }}>
          {g.quantity}× {name}
        </span>
        <span>
          <Money copper={g.unitPrice === null ? null : g.unitPrice * g.quantity} />
        </span>
      </div>
      <dl className="ways">
        {g.gathered.map((n) => (
          <Way key={n.node} label={n.professionName}>
            <Link to={`/gathering/${n.profession}`}>{n.byproduct ? `Sometimes from ${n.node}` : 'Gather'}</Link>
            <span className="muted"> at skill {n.skill}</span>
            {n.zones.length ? (
              <div>
                {n.zones.slice(0, ZONES_SHOWN).map((z, i) => (
                  <span key={z.zoneName}>
                    {i ? ', ' : ''}
                    {z.zoneName}{' '}
                    <span className="muted">
                      {z.chance === null ? (
                        <>
                          ({z.count}
                          {z.source === 'classic' ? <ClassicTag /> : null})
                        </>
                      ) : (
                        <>
                          ({formatChance(z.chance)}
                          <ClassicTag />)
                        </>
                      )}
                    </span>
                  </span>
                ))}
                {n.zones.length > ZONES_SHOWN ? <span className="muted"> and {n.zones.length - ZONES_SHOWN} more</span> : null}
              </div>
            ) : null}
          </Way>
        ))}
        {g.craftedBy.map((c) => (
          <Way key={c.recipeId} label="Craft">
            <RecipeLink profession={c.profession} id={c.recipeId} className="underlined">
              {c.name}
            </RecipeLink>
            <span className="muted">
              {' '}
              · {c.professionName} {c.skill ?? '?'}
            </span>
          </Way>
        ))}
        {g.vendorCount > 0 ? (
          <Way label="Vendor">
            {g.vendors.map((v) => (
              <VendorText key={`${v.name}-${v.zone}`} v={v} />
            ))}
            {g.vendorCount > g.vendors.length ? <div className="muted">and {g.vendorCount - g.vendors.length} more</div> : null}
          </Way>
        ) : null}
        <Way label="Auction house">
          {g.ahPrice !== null ? (
            <>
              <Money copper={g.ahPrice} /> <span className="muted">each · {g.listed} listed · </span>
              <ItemLink id={g.itemId} className="underlined">
                history
              </ItemLink>
            </>
          ) : (
            <>
              <span className="muted">{hasSnapshot ? 'none listed now · ' : 'no snapshot yet · '}</span>
              <ItemLink id={g.itemId} className="underlined">
                history
              </ItemLink>
            </>
          )}
        </Way>
      </dl>
      {known ? null : <p className="muted">No source known. It may drop from creatures, which we don't have data for.</p>}
    </li>
  );
}

function Way({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="muted">{label}</dt>
      <dd>{children}</dd>
    </div>
  );
}

function VendorText({ v }: { v: IngredientVendor }) {
  return (
    <div>
      {v.name}
      {v.zone ? <span className="muted">, {v.zone}</span> : null}{' '}
      {v.price !== null ? <Money copper={v.price} /> : v.otherCost ? null : <span className="muted">price unknown</span>}
      {v.otherCost ? (
        <span>
          {v.price !== null ? ' + ' : ''}
          {v.otherCost}
        </span>
      ) : null}
      {v.stack > 1 ? <span className="muted"> for {v.stack}</span> : null}
      {v.limitedStock ? <span className="muted"> · limited stock</span> : null}
      {v.source === 'classic' ? <ClassicTag /> : null}
    </div>
  );
}
