'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { MagnifyingGlassIcon } from '@heroicons/react/24/outline';
import { adminFetch } from '@/lib/adminAuth';
import { MIN_TEKENS, normaliseer, type ZoekItem, type ZoekSoort } from '@/lib/zoeken';

/**
 * Zoeken door het hele CRM. Opent met Ctrl+K / Cmd+K, of via de zoekknop in
 * het menu (event ZOEK_OPEN_EVENT). Eerst passende menupagina's, dan klanten,
 * leads, prospects en facturen.
 */

export const ZOEK_OPEN_EVENT = 'wl-admin-zoeken-open';
export const openZoekpalet = () => window.dispatchEvent(new Event(ZOEK_OPEN_EVENT));

type Regel = { soort: ZoekSoort | 'pagina'; id: string; titel: string; sub: string | null; href: string };

const KOPPEN: Record<Regel['soort'], string> = {
  pagina: "Pagina's",
  klant: 'Klanten',
  lead: 'Leads',
  prospect: 'Prospects',
  factuur: 'Facturen',
};

export const isMac = () => typeof navigator !== 'undefined' && /Mac|iPhone|iPad/.test(navigator.platform || navigator.userAgent);

export function Zoekpalet({ paginas }: { paginas: { label: string; href: string }[] }) {
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState('');
  const [items, setItems] = useState<ZoekItem[]>([]);
  const [laden, setLaden] = useState(false);
  const [fout, setFout] = useState(false);
  const [actief, setActief] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const lijstRef = useRef<HTMLUListElement>(null);
  const volgnr = useRef(0);

  const sluit = useCallback(() => { setOpen(false); setQ(''); setItems([]); setActief(0); setFout(false); }, []);

  /* Sneltoets en de knop in het menu. */
  useEffect(() => {
    const toets = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && !e.altKey && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setOpen(o => !o);
      }
    };
    const knop = () => setOpen(true);
    window.addEventListener('keydown', toets);
    window.addEventListener(ZOEK_OPEN_EVENT, knop);
    return () => { window.removeEventListener('keydown', toets); window.removeEventListener(ZOEK_OPEN_EVENT, knop); };
  }, []);

  useEffect(() => {
    if (!open) return;
    const t = window.setTimeout(() => inputRef.current?.focus(), 10);
    document.body.style.overflow = 'hidden';
    return () => { window.clearTimeout(t); document.body.style.overflow = ''; };
  }, [open]);

  /* Zoeken met een korte pauze; een trager oud antwoord overschrijft geen nieuw. */
  useEffect(() => {
    if (!open) return;
    const term = q.trim();
    if (term.length < MIN_TEKENS) { setItems([]); setLaden(false); setFout(false); return; }
    const nr = ++volgnr.current;
    setLaden(true);
    const t = window.setTimeout(async () => {
      try {
        const res = await adminFetch(`/api/admin/zoeken?q=${encodeURIComponent(term)}`);
        if (nr !== volgnr.current) return;
        if (!res.ok) { setFout(true); setItems([]); return; }
        const d = (await res.json()) as { items?: ZoekItem[] };
        if (nr !== volgnr.current) return;
        setFout(false);
        setItems(d.items ?? []);
      } catch {
        if (nr === volgnr.current) { setFout(true); setItems([]); }
      } finally {
        if (nr === volgnr.current) setLaden(false);
      }
    }, 200);
    return () => window.clearTimeout(t);
  }, [q, open]);

  const regels: Regel[] = useMemo(() => {
    const term = normaliseer(q);
    const pag: Regel[] = term
      ? paginas
          .filter(p => normaliseer(p.label).includes(term))
          .slice(0, 5)
          .map(p => ({ soort: 'pagina', id: p.href, titel: p.label, sub: null, href: p.href }))
      : [];
    return [...pag, ...items];
  }, [q, items, paginas]);

  useEffect(() => { setActief(0); }, [regels.length, q]);

  useEffect(() => {
    lijstRef.current?.querySelector<HTMLElement>(`[data-index="${actief}"]`)?.scrollIntoView({ block: 'nearest' });
  }, [actief]);

  const ga = (r: Regel | undefined) => {
    if (!r) return;
    sluit();
    router.push(r.href);
  };

  const opToets = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') { e.preventDefault(); sluit(); }
    else if (e.key === 'ArrowDown') { e.preventDefault(); setActief(i => Math.min(regels.length - 1, i + 1)); }
    else if (e.key === 'ArrowUp') { e.preventDefault(); setActief(i => Math.max(0, i - 1)); }
    else if (e.key === 'Enter') { e.preventDefault(); ga(regels[actief]); }
  };

  if (!open) return null;

  const term = q.trim();
  let vorigeSoort: Regel['soort'] | null = null;

  return (
    <div className="fixed inset-0 z-[80] flex items-start justify-center bg-black/40 px-3 pt-[10vh] backdrop-blur-sm" onMouseDown={sluit}>
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Zoeken in het CRM"
        className="w-full max-w-xl overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-2xl"
        onMouseDown={e => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-slate-100 px-4">
          <MagnifyingGlassIcon className="h-5 w-5 shrink-0 text-slate-400" />
          <input
            ref={inputRef}
            value={q}
            onChange={e => setQ(e.target.value)}
            onKeyDown={opToets}
            placeholder="Zoek een klant, lead, prospect, factuur of pagina…"
            aria-label="Zoekterm"
            role="combobox"
            aria-expanded={regels.length > 0}
            aria-controls="zoekpalet-lijst"
            aria-activedescendant={regels[actief] ? `zoekpalet-${actief}` : undefined}
            className="h-14 min-w-0 flex-1 bg-transparent text-base text-slate-900 outline-none placeholder:text-slate-400"
          />
          {laden && <span className="h-4 w-4 shrink-0 animate-spin rounded-full border-2 border-slate-200 border-t-brand-purple" aria-hidden />}
          <kbd className="hidden shrink-0 rounded border border-slate-200 px-1.5 py-0.5 text-[10px] font-medium text-slate-400 sm:inline">Esc</kbd>
        </div>

        <div className="max-h-[60vh] overflow-y-auto">
          {term.length < MIN_TEKENS ? (
            <p className="px-4 py-6 text-sm text-slate-500">
              Typ een naam, telefoonnummer, e-mailadres, postcode of factuurnummer. Ook een pagina, zoals &quot;batches&quot;.
            </p>
          ) : fout ? (
            <p className="px-4 py-6 text-sm text-red-600">Zoeken lukte niet. Probeer het nog eens.</p>
          ) : regels.length === 0 && !laden ? (
            <p className="px-4 py-6 text-sm text-slate-500">Niets gevonden voor &quot;{term}&quot;.</p>
          ) : (
            <ul id="zoekpalet-lijst" ref={lijstRef} role="listbox" className="py-2">
              {regels.map((r, i) => {
                const kop = r.soort !== vorigeSoort ? KOPPEN[r.soort] : null;
                vorigeSoort = r.soort;
                return (
                  <li key={`${r.soort}-${r.id}`} role="presentation">
                    {kop && <p className="px-4 pb-1 pt-3 text-[10px] font-semibold uppercase tracking-wider text-slate-400">{kop}</p>}
                    <button
                      type="button"
                      id={`zoekpalet-${i}`}
                      data-index={i}
                      role="option"
                      aria-selected={i === actief}
                      onMouseMove={() => setActief(i)}
                      onClick={() => ga(r)}
                      className={`flex w-full flex-col items-start px-4 py-2 text-left ${i === actief ? 'bg-brand-purple/10' : ''}`}
                    >
                      <span className="text-sm font-medium text-slate-900">{r.titel}</span>
                      {r.sub && <span className="text-xs text-slate-500">{r.sub}</span>}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>
        <div className="hidden items-center gap-3 border-t border-slate-100 px-4 py-2 text-[10px] text-slate-400 sm:flex">
          <span>↑↓ kiezen</span><span>Enter openen</span><span>{isMac() ? '⌘K' : 'Ctrl+K'} openen of sluiten</span>
        </div>
      </div>
    </div>
  );
}
