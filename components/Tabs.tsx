import Link from 'next/link';

/**
 * Tab berbasis URL (?tab=...): setiap tab adalah rute server biasa, jadi bisa di-bookmark, tombol Kembali berfungsi,
 * dan tidak perlu JavaScript klien. Filter yang relevan ikut terbawa saat pindah tab.
 */
export function Tabs({ tabs, active, basePath, params = {}, label = 'Tab halaman' }: {
  tabs: readonly (readonly [string, string])[]; active: string; basePath: string; params?: Record<string, string | undefined>; label?: string;
}) {
  const href = (key: string) => {
    const sp = new URLSearchParams();
    Object.entries(params).forEach(([k, v]) => { if (v && k !== 'tab' && k !== 'page') sp.set(k, v); });
    sp.set('tab', key);
    return `${basePath}?${sp.toString()}`;
  };
  return (
    <nav aria-label={label} className="no-print mb-4 flex gap-1 overflow-x-auto whitespace-nowrap border-b border-ink-300/50">
      {tabs.map(([key, text]) => (
        <Link key={key} href={href(key)} aria-current={active === key ? 'page' : undefined}
          className={`-mb-px shrink-0 border-b-2 px-3 py-2 text-sm ${active === key ? 'border-brand font-medium text-brand' : 'border-transparent text-ink-500 hover:text-ink'}`}>{text}</Link>
      ))}
    </nav>
  );
}
