import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { ArrowRight, Lightbulb, TriangleAlert } from 'lucide-react';

/**
 * One colour per place, the same in every picture: gold = this computer, purple = the update-board
 * server, jade = TTC. Crimson is for what goes wrong, plain for the rest.
 */
export type Tone = 'gold' | 'purple' | 'jade' | 'crimson' | 'plain';

const BOX: Record<Tone, string> = {
  gold: 'border-gold/40 bg-gold/10',
  purple: 'border-purple/40 bg-purple/10',
  jade: 'border-jade/40 bg-jade/10',
  crimson: 'border-crimson/40 bg-crimson/10',
  plain: 'border-border-main bg-bg-card-hover',
};
const TEXT: Record<Tone, string> = {
  gold: 'text-gold',
  purple: 'text-purple',
  jade: 'text-jade',
  crimson: 'text-crimson',
  plain: 'text-text-secondary',
};

export function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="mt-10 first:mt-0">
      <h2 className="text-lg font-semibold text-text-primary mb-3">{title}</h2>
      <div className="flex flex-col gap-4 text-[15px] leading-relaxed text-text-secondary">{children}</div>
    </section>
  );
}

/** A picture with the sentence that says what to see in it. */
export function Figure({ caption, children }: { caption: ReactNode; children: ReactNode }) {
  return (
    <figure className="rounded-xl border border-border-main bg-bg-card p-4 md:p-5">
      {children}
      <figcaption className="mt-4 pt-3 border-t border-border-main text-sm text-text-secondary">{caption}</figcaption>
    </figure>
  );
}

/** Boxes and arrows in reading order: side by side when there is room, else one under the other. */
export function Flow({ children }: { children: ReactNode }) {
  return <div className="flex flex-col lg:flex-row items-stretch justify-center gap-2">{children}</div>;
}

export function Actor({ tone, icon, title, children }: { tone: Tone; icon: ReactNode; title: string; children?: ReactNode }) {
  return (
    <div className={`flex flex-1 flex-col justify-center min-w-0 lg:min-w-28 rounded-lg border px-3 py-3 text-center ${BOX[tone]}`}>
      <div className={`flex justify-center mb-1.5 ${TEXT[tone]}`}>{icon}</div>
      <p className="text-sm font-semibold text-text-primary">{title}</p>
      {children && <p className="mt-0.5 text-xs leading-snug text-text-secondary">{children}</p>}
    </div>
  );
}

export function Arrow({ children }: { children?: ReactNode }) {
  return (
    <div className="flex lg:flex-col items-center justify-center gap-1.5 lg:w-24 shrink-0 text-center">
      {children && <span className="text-xs leading-snug text-text-secondary">{children}</span>}
      <ArrowRight size={18} className="text-text-dim rotate-90 lg:rotate-0 shrink-0" />
    </div>
  );
}

/** The name of something to press or look for, written exactly as the app shows it (a test checks that). */
export function Ui({ children }: { children: string }) {
  return (
    <span className="inline-block rounded-md border border-gold/30 bg-gold/10 px-1.5 text-[0.92em] font-medium text-gold whitespace-nowrap">
      {children}
    </span>
  );
}

/** Round number that ties a spot of a picture to its explanation. */
export function Callout({ n }: { n: number }) {
  return (
    <span className="inline-flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-crimson text-[11px] font-bold text-white">
      {n}
    </span>
  );
}

export function Steps({ children }: { children: ReactNode }) {
  return <ol className="flex flex-col gap-4 [counter-reset:step]">{children}</ol>;
}

export function Step({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <li className="flex gap-3 [counter-increment:step]">
      <span className="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-gold text-sm font-bold text-bg-primary before:content-[counter(step)]" />
      <div className="min-w-0">
        <p className="font-semibold text-text-primary">{title}</p>
        {children && <div className="mt-0.5">{children}</div>}
      </div>
    </li>
  );
}

export function Example({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="rounded-xl border border-border-main bg-bg-card-hover/50 p-4">
      <p className="mb-2 text-sm font-semibold text-gold">Ví dụ: {title}</p>
      <div className="flex flex-col gap-3 text-sm leading-relaxed">{children}</div>
    </div>
  );
}

export function Note({ kind = 'tip', children }: { kind?: 'tip' | 'warn'; children: ReactNode }) {
  const warn = kind === 'warn';
  return (
    <div className={`flex gap-3 rounded-xl border p-4 text-sm leading-relaxed ${warn ? BOX.crimson : BOX.jade}`}>
      {warn ? <TriangleAlert size={18} className="mt-0.5 shrink-0 text-crimson" /> : <Lightbulb size={18} className="mt-0.5 shrink-0 text-jade" />}
      <div className="min-w-0">{children}</div>
    </div>
  );
}

export interface ChapterBox {
  label: string;
  tone: Tone;
  /** Under the number: "VIP", "sửa"... */
  note?: string;
}

/** Chapters as a row of small boxes. */
export function Chapters({ name, items }: { name: string; items: ChapterBox[] }) {
  return (
    <div className="flex flex-col sm:flex-row sm:items-center gap-2">
      <span className="w-28 shrink-0 text-xs text-text-secondary">{name}</span>
      <ul aria-label={name} className="flex flex-wrap gap-1.5">
        {items.map((item) => (
          <li key={item.label} className={`min-w-12 rounded-md border px-2 py-1 text-center ${BOX[item.tone]}`}>
            <span className="block text-sm font-semibold tabular-nums text-text-primary">{item.label}</span>
            {item.note && <span className={`block text-[11px] leading-tight ${TEXT[item.tone]}`}>{item.note}</span>}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function Legend({ items }: { items: { tone: Tone; text: string }[] }) {
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-xs text-text-secondary">
      {items.map((item) => (
        <li key={item.text} className="flex items-center gap-2">
          <span className={`h-3 w-3 rounded-sm border ${BOX[item.tone]}`} /> {item.text}
        </li>
      ))}
    </ul>
  );
}

/** A status label, as it looks in the app. */
export function Badge({ tone, children }: { tone: Tone; children: string }) {
  return <span className={`inline-block rounded-full border px-2 py-0.5 text-[11px] font-semibold whitespace-nowrap ${BOX[tone]} ${TEXT[tone]}`}>{children}</span>;
}

export function Table({ head, rows }: { head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="overflow-x-auto rounded-xl border border-border-main">
      <table className="w-full min-w-[30rem] text-left text-sm">
        <thead className="bg-bg-card-hover text-text-primary">
          <tr>
            {head.map((text) => (
              <th key={text} className="px-4 py-2.5 font-semibold">
                {text}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border-main">
          {rows.map((row, i) => (
            <tr key={i} className="align-top">
              {row.map((cell, j) => (
                <td key={j} className={`px-4 py-2.5 ${j === 0 ? 'font-medium text-text-primary' : ''}`}>
                  {cell}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** To another topic of the guide. */
export function TopicLink({ to, children }: { to: string; children: ReactNode }) {
  return (
    <Link to={`/huong-dan/${to}`} className="font-medium underline decoration-gold/40 underline-offset-4">
      {children}
    </Link>
  );
}
