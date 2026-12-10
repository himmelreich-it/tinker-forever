import { useId } from 'react';
import { formatMoney } from '../../../../src/shared/money.ts';
import { PRESETS, type RuleKnobs } from '../../../../src/shared/trading.ts';
import { Switch } from '../../ui.tsx';

export type Knobs = RuleKnobs & { loginsDay: number };

export function knobsOf(k: Knobs): Knobs {
  const { maxPerItemPct, minDropPct, minProfitPct, minSalesDay, maxHoldDays, skipFalling, loginsDay } = k;
  return { maxPerItemPct, minDropPct, minProfitPct, minSalesDay, maxHoldDays, skipFalling, loginsDay };
}

const matches = (k: Knobs, preset: RuleKnobs) => (Object.keys(preset) as (keyof RuleKnobs)[]).every((key) => k[key] === preset[key]);

function Slider(props: {
  label: string;
  hint: string;
  value: number;
  shown: string;
  min: number;
  max: number;
  step?: number;
  onChange: (n: number) => void;
}) {
  const id = useId();
  return (
    <div className="knob">
      <label htmlFor={id}>{props.label}</label>
      <output htmlFor={id}>{props.shown}</output>
      <input
        id={id}
        type="range"
        min={props.min}
        max={props.max}
        step={props.step ?? 1}
        value={props.value}
        aria-valuetext={props.shown}
        onChange={(e) => props.onChange(Number(e.target.value))}
      />
      <span className="muted">{props.hint}</span>
    </div>
  );
}

/** The sliders and presets that make up a set of trading rules. */
export function RuleFields({ value, gold, onChange }: { value: Knobs; gold: number; onChange: (next: Knobs) => void }) {
  const set = (change: Partial<Knobs>) => onChange({ ...value, ...change });
  const switchId = useId();
  return (
    <>
      <fieldset className="group">
        <legend className="sr-only">Ready-made rules</legend>
        {PRESETS.map((p) => (
          <button key={p.name} type="button" className="btn" aria-pressed={matches(value, p.knobs)} onClick={() => set(p.knobs)}>
            {p.name}
          </button>
        ))}
      </fieldset>
      <Slider
        label="Price drop"
        hint="How far under its usual price an item must be"
        value={value.minDropPct}
        shown={`at least ${value.minDropPct}%`}
        min={1}
        max={40}
        onChange={(minDropPct) => set({ minDropPct })}
      />
      <Slider
        label="Profit"
        hint="After the AH cut"
        value={value.minProfitPct}
        shown={`at least ${value.minProfitPct}%`}
        min={0}
        max={40}
        onChange={(minProfitPct) => set({ minProfitPct })}
      />
      <Slider
        label="Per item"
        hint="The most to put into one item"
        value={value.maxPerItemPct}
        shown={`${value.maxPerItemPct}% (${formatMoney(Math.round((gold * value.maxPerItemPct) / 100))})`}
        min={1}
        max={100}
        onChange={(maxPerItemPct) => set({ maxPerItemPct })}
      />
      <Slider
        label="Sales a day"
        hint="How well an item must sell"
        value={value.minSalesDay}
        shown={`at least ${value.minSalesDay}`}
        min={5}
        max={500}
        step={5}
        onChange={(minSalesDay) => set({ minSalesDay })}
      />
      <Slider
        label="Hold"
        hint="After this, sell at the going price"
        value={value.maxHoldDays}
        shown={`up to ${value.maxHoldDays} ${value.maxHoldDays === 1 ? 'day' : 'days'}`}
        min={1}
        max={14}
        onChange={(maxHoldDays) => set({ maxHoldDays })}
      />
      <Slider
        label="Logins a day"
        hint="How often you're at the AH, for simulations"
        value={value.loginsDay}
        shown={String(value.loginsDay)}
        min={1}
        max={4}
        onChange={(loginsDay) => set({ loginsDay })}
      />
      <div className="knob-switch">
        <Switch checked={value.skipFalling} label="Skip falling items" onChange={(skipFalling) => set({ skipFalling })} />
        <span id={switchId}>Skip items whose price has been falling all week</span>
      </div>
    </>
  );
}
