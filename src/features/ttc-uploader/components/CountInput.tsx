import { useState } from 'react';

/**
 * A whole number between `min` and `max`. `onChange` gets only such numbers, as they are typed;
 * anything else stays in the box until it is left, and then becomes the nearest one.
 */
export function CountInput({
  label,
  value,
  min,
  max,
  disabled,
  describedBy,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  disabled: boolean;
  /** Id of the text that says why it is disabled. */
  describedBy?: string;
  onChange: (value: number) => void;
}) {
  /** What is typed, while it cannot be used. */
  const [draft, setDraft] = useState<string | null>(null);
  return (
    <input
      type="number"
      min={min}
      max={max}
      aria-label={label}
      aria-describedby={describedBy}
      disabled={disabled}
      value={draft ?? String(value)}
      onChange={(e) => {
        const typed = e.target.value;
        const count = Number(typed);
        const usable = typed !== '' && Number.isInteger(count) && count >= min && count <= max;
        setDraft(usable ? null : typed);
        if (usable) onChange(count);
      }}
      onBlur={() => {
        if (draft) onChange(Math.min(max, Math.max(min, Math.round(Number(draft)))));
        setDraft(null);
      }}
      onKeyDown={(e) => {
        if (e.key === 'Enter') e.currentTarget.blur();
      }}
      className="w-16 px-1.5 py-1 bg-bg-hover border border-border-main rounded text-xs text-text-primary text-center disabled:opacity-50"
    />
  );
}
