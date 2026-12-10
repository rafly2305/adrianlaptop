import Link from 'next/link';

/** Tab berbasis tautan (?tab=). Server component: tidak butuh JS di browser. */
export function LinkTabs({ base, current, tabs }: { base: string; current: string; tabs: { key: string; label: string; badge?: string | number }[] }) {
  return (
    <div role="tablist" className="no-print mb-4 flex gap-1 overflow-x-auto border-b border-ink-300/60">
      {tabs.map((t) => (
        <Link key={t.key} role="tab" aria-selected={current === t.key} href={`${base}?tab=${t.key}`} scroll={false}
          className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm ${current === t.key ? 'border-brand font-semibold text-brand' : 'border-transparent text-ink-500 hover:text-ink-900'}`}>
          {t.label}{t.badge ? <span className="ml-1.5 rounded-full bg-warn-soft px-1.5 text-xs text-warn">{t.badge}</span> : null}
        </Link>
      ))}
    </div>
  );
}
