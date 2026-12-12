import { useEffect, useRef } from 'react';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { Link, useParams } from 'react-router-dom';
import { TOPICS } from './topics';

/** "Hướng dẫn": one topic at a time, with pictures and examples, for people who are not technical. */
export default function GuidePage() {
  const { topic } = useParams();
  const index = Math.max(0, TOPICS.findIndex((t) => t.id === topic));
  const { id, title, summary, Content } = TOPICS[index];
  const previous = TOPICS[index - 1];
  const next = TOPICS[index + 1];

  // Each topic starts at its top, not where the last one was left. On the desktop this column
  // scrolls, on the web the window does (see ScrollToTop).
  const column = useRef<HTMLDivElement>(null);
  useEffect(() => {
    column.current?.scrollTo?.({ top: 0, behavior: 'instant' });
  }, [id]);

  return (
    <div className="flex h-full w-full flex-col md:flex-row">
      <nav
        aria-label="Các bài hướng dẫn"
        className="shrink-0 border-b border-border-main p-3 md:w-64 md:overflow-y-auto md:border-b-0 md:border-r"
      >
        <p className="hidden px-3 pb-2 pt-1 text-lg font-bold text-gold md:block">Hướng dẫn</p>
        <ul className="flex gap-1 overflow-x-auto md:flex-col">
          {TOPICS.map((t) => {
            const active = t.id === id;
            return (
              <li key={t.id}>
                <Link
                  to={`/huong-dan/${t.id}`}
                  aria-current={active ? 'page' : undefined}
                  className={`flex items-center gap-2.5 whitespace-nowrap rounded-lg px-3 py-2 text-sm md:whitespace-normal ${
                    // `!`: the colour of links in index.css wins over a plain utility.
                    active ? 'bg-gold/15 font-semibold' : '!text-text-secondary hover:bg-bg-card-hover hover:!text-text-primary'
                  }`}
                >
                  <t.icon size={16} className="shrink-0" /> {t.title}
                </Link>
              </li>
            );
          })}
        </ul>
      </nav>

      <div ref={column} className="min-h-0 min-w-0 flex-1 overflow-y-auto">
        <article className="mx-auto max-w-4xl px-4 py-6 md:px-8 md:py-8">
          <header className="mb-8">
            <h1 className="text-2xl font-bold text-gold">{title}</h1>
            <p className="mt-1.5 text-text-secondary">{summary}</p>
          </header>
          <Content key={id} />
          <nav
            aria-label="Bài trước và bài sau"
            className="mt-12 flex flex-wrap justify-between gap-3 border-t border-border-main pt-5 text-sm font-medium"
          >
            {previous ? (
              <Link to={`/huong-dan/${previous.id}`} className="flex items-center gap-2">
                <ArrowLeft size={16} /> {previous.title}
              </Link>
            ) : (
              <span />
            )}
            {next && (
              <Link to={`/huong-dan/${next.id}`} className="flex items-center gap-2">
                {next.title} <ArrowRight size={16} />
              </Link>
            )}
          </nav>
        </article>
      </div>
    </div>
  );
}
