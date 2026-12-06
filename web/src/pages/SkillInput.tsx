import { useEffect, useId, useState } from 'react';
import { MAX_SKILL } from '../skill.ts';

/** A number field for your skill that lets you clear it while typing. */
export function SkillInput({ label, value, onChange }: { label: string; value: number; onChange: (n: number) => void }) {
  const id = useId();
  const [draft, setDraft] = useState(String(value));
  useEffect(() => setDraft(String(value)), [value]);
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
      <label htmlFor={id} className="muted" style={{ fontSize: 14 }}>
        {label}
      </label>
      <input
        id={id}
        className="in"
        type="number"
        min={1}
        max={MAX_SKILL}
        value={draft}
        onChange={(e) => {
          setDraft(e.target.value);
          const n = Number(e.target.value);
          if (e.target.value !== '' && Number.isFinite(n) && n >= 1 && n <= MAX_SKILL) onChange(n);
        }}
        onBlur={() => setDraft(String(value))}
        style={{ width: 84, fontVariantNumeric: 'tabular-nums' }}
      />
    </div>
  );
}
