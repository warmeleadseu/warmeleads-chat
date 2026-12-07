'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { PhoneIcon, XMarkIcon, MapPinIcon, ForwardIcon, EnvelopeIcon } from '@heroicons/react/24/outline';
import { portalFetch } from '@/lib/portalAuth';
import { formatRelativeLeadDate } from '@/lib/portalLeadDates';
import {
  LEGE_TELLING, STATUS_BIJ_UITKOMST, opnieuwProberenOm, samenvatting,
  type BelUitkomst, type Telling,
} from '@/lib/belronde';
import type { Bevestiging } from '@/lib/leadbevestiging';
import { apparaatKenmerk } from '../_terugbellen/apparaat';
import { useTerugbellen } from '../_terugbellen/context';
import { BevestigingBadges } from './LeadBevestiging';

/**
 * Belronde: alle leads die nog gebeld moeten worden achter elkaar, de nieuwste
 * eerst. Per lead één tik voor de uitkomst, daarna meteen de volgende.
 *
 * Geen gehoor plant zelf een nieuwe poging over twee uur (als de terugbel-
 * functie aan staat), zodat de belronde niet stilvalt op een tijdkiezer.
 * Afspraak en fout nummer geven de lead terug aan de pagina, die daar al een
 * eigen stap voor heeft (afspraak inplannen, reclamatie).
 */

export type BelLead = {
  id: string;
  branch: string;
  naam_klant: string;
  telefoonnummer: string;
  email: string;
  plaatsnaam: string;
  postcode: string;
  status: string;
  notities: string;
  received_at?: string;
  created_at: string;
  distance_km?: number | null;
  custom_fields?: Record<string, string>;
  bevestiging?: Bevestiging | null;
  [key: string]: unknown;
};

type BranchInfo = { name: string; light: string; text: string; fields: { key: string; label: string }[] };
export type BelrondeSoort = 'nieuw' | 'geen_gehoor';

const MAX_LEADS = 100;

function whatsapp(phone: string): string {
  const d = phone.replace(/\D/g, '');
  return `https://wa.me/${d.startsWith('0') ? `31${d.slice(1)}` : d}`;
}

function tijd(iso: string): string {
  const d = new Date(iso);
  const morgen = new Date(Date.now() + 86_400_000).toDateString() === d.toDateString();
  const t = d.toLocaleTimeString('nl-NL', { hour: '2-digit', minute: '2-digit' });
  if (d.toDateString() === new Date().toDateString()) return `vandaag ${t}`;
  if (morgen) return `morgen ${t}`;
  return `${d.toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' })} ${t}`;
}

const KNOPPEN: { uitkomst: BelUitkomst; label: string; toets: string; klasse: string }[] = [
  { uitkomst: 'gesproken', label: 'Gesproken', toets: '1', klasse: 'bg-amber-500 hover:bg-amber-600 text-white' },
  { uitkomst: 'afspraak', label: 'Afspraak', toets: '2', klasse: 'bg-indigo-600 hover:bg-indigo-700 text-white' },
  { uitkomst: 'offerte', label: 'Offerte', toets: '3', klasse: 'bg-purple-600 hover:bg-purple-700 text-white' },
  { uitkomst: 'geen_gehoor', label: 'Geen gehoor', toets: '4', klasse: 'bg-orange-500 hover:bg-orange-600 text-white' },
  { uitkomst: 'geen_interesse', label: 'Geen interesse', toets: '5', klasse: 'bg-slate-600 hover:bg-slate-700 text-white' },
  { uitkomst: 'fout_nummer', label: 'Fout nummer', toets: '6', klasse: 'bg-red-50 hover:bg-red-100 text-red-700 ring-1 ring-red-200' },
];

export default function Belronde({
  soort,
  getBranch,
  onSluit,
  onAfspraak,
  onOpenLead,
}: {
  soort: BelrondeSoort;
  getBranch: (slug: string) => BranchInfo;
  /** Klaar of gestopt: de pagina ververst lijst en tellingen. */
  onSluit: (gewijzigd: boolean) => void;
  /** Afspraak gemaakt: de pagina vraagt of hij meteen in de agenda moet. */
  onAfspraak: (lead: BelLead) => void;
  /** Fout nummer: de lead openen in het detailpaneel (reclamatie). */
  onOpenLead: (lead: BelLead) => void;
}) {
  const terugbel = useTerugbellen();
  const [rij, setRij] = useState<BelLead[] | null>(null);
  const [totaal, setTotaal] = useState(0);
  const [plek, setPlek] = useState(0);
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  const [telling, setTelling] = useState<Telling>(LEGE_TELLING);
  const [notitie, setNotitie] = useState('');
  const [melding, setMelding] = useState<string | null>(null);
  const gewijzigd = useRef(false);

  useEffect(() => {
    let weg = false;
    (async () => {
      try {
        const p = new URLSearchParams({ status: soort, sort: 'received_at', order: 'desc', limit: String(MAX_LEADS), page: '1' });
        const res = await portalFetch(`/api/portal/leads?${p}`, { cache: 'no-store' });
        const d = (await res.json().catch(() => ({}))) as { leads?: BelLead[]; total?: number; error?: string };
        if (weg) return;
        if (!res.ok) { setFout(d.error || 'Leads konden niet geladen worden'); setRij([]); return; }
        setRij(d.leads ?? []);
        setTotaal(d.total ?? (d.leads ?? []).length);
      } catch {
        if (!weg) { setFout('Geen verbinding'); setRij([]); }
      }
    })();
    return () => { weg = true; };
  }, [soort]);

  const lead = rij && plek < rij.length ? rij[plek] : null;
  useEffect(() => { setNotitie(lead?.notities ?? ''); setFout(null); }, [lead?.id, lead?.notities]);

  const sluit = useCallback(() => onSluit(gewijzigd.current), [onSluit]);

  const volgende = useCallback((uitkomst: BelUitkomst, tekst?: string) => {
    setTelling(t => ({ ...t, [uitkomst]: t[uitkomst] + 1 }));
    setMelding(tekst ?? null);
    setPlek(p => p + 1);
  }, []);

  const bewaarNotitie = useCallback(async (l: BelLead): Promise<boolean> => {
    if ((notitie ?? '') === (l.notities ?? '')) return true;
    const res = await portalFetch('/api/portal/leads', { method: 'PUT', body: JSON.stringify({ id: l.id, notities: notitie }) });
    return res.ok;
  }, [notitie]);

  const kies = useCallback(async (uitkomst: BelUitkomst) => {
    if (!lead || bezig) return;
    setBezig(true);
    setFout(null);
    try {
      if (!(await bewaarNotitie(lead))) { setFout('Notitie opslaan mislukt'); return; }
      if (uitkomst === 'overgeslagen') { volgende('overgeslagen'); return; }
      if (uitkomst === 'fout_nummer') {
        gewijzigd.current = true;
        onOpenLead(lead);
        return;
      }
      if (uitkomst === 'geen_gehoor' && terugbel.aan) {
        const om = opnieuwProberenOm();
        const res = await portalFetch('/api/portal/terugbellen', {
          method: 'POST',
          body: JSON.stringify({ lead_id: lead.id, terug_op: om, notitie: 'Geen gehoor tijdens belronde', voor_iedereen: false, apparaat: apparaatKenmerk() }),
        });
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) { setFout(d.error || 'Opnieuw proberen inplannen mislukt'); return; }
        gewijzigd.current = true;
        void terugbel.ververs();
        volgende('geen_gehoor', `${lead.naam_klant || 'Lead'}: opnieuw proberen ${tijd(om)}`);
        return;
      }
      const status = STATUS_BIJ_UITKOMST[uitkomst];
      if (status) {
        const res = await portalFetch('/api/portal/leads', { method: 'PUT', body: JSON.stringify({ id: lead.id, status }) });
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        if (!res.ok) { setFout(d.error || 'Status bijwerken mislukt'); return; }
        gewijzigd.current = true;
      }
      if (uitkomst === 'afspraak') onAfspraak({ ...lead, status: 'afspraak' });
      volgende(uitkomst);
    } catch {
      setFout('Geen verbinding, probeer het opnieuw');
    } finally {
      setBezig(false);
    }
  }, [lead, bezig, bewaarNotitie, volgende, onOpenLead, onAfspraak, terugbel]);

  /* Toetsen op de computer: 1–6 uitkomst, S overslaan, Esc stoppen. */
  useEffect(() => {
    const opToets = (e: KeyboardEvent) => {
      const doel = e.target as HTMLElement | null;
      if (doel && (doel.tagName === 'TEXTAREA' || doel.tagName === 'INPUT')) return;
      if (e.key === 'Escape') { e.preventDefault(); sluit(); return; }
      if (e.key === 's' || e.key === 'S') { e.preventDefault(); void kies('overgeslagen'); return; }
      const knop = KNOPPEN.find(k => k.toets === e.key);
      if (knop) { e.preventDefault(); void kies(knop.uitkomst); }
    };
    window.addEventListener('keydown', opToets);
    return () => window.removeEventListener('keydown', opToets);
  }, [kies, sluit]);

  const info = lead ? getBranch(lead.branch) : null;
  const velden = useMemo(() => {
    if (!lead || !info) return [];
    return info.fields
      .map(f => ({ label: f.label, waarde: lead.custom_fields?.[f.key] || (typeof lead[f.key] === 'string' ? (lead[f.key] as string) : '') }))
      .filter(f => f.waarde);
  }, [lead, info]);

  const klaar = rij !== null && plek >= rij.length;
  const titel = soort === 'nieuw' ? 'Belronde: nieuwe leads' : 'Belronde: geen gehoor opnieuw';

  if (typeof window === 'undefined') return null;
  return createPortal(
    <div className="fixed inset-0 z-[45] flex items-end justify-center bg-slate-900/50 backdrop-blur-sm sm:items-center sm:p-4" role="dialog" aria-modal="true" aria-label={titel}>
      <div className="flex max-h-[100dvh] w-full max-w-lg flex-col overflow-hidden bg-white shadow-2xl sm:max-h-[92vh] sm:rounded-2xl">
        <div className="h-[3px] shrink-0 bg-warmeleads-gradient" />
        <div className="flex shrink-0 items-center justify-between gap-3 border-b border-slate-100 px-5 py-3">
          <div className="min-w-0">
            <p className="text-sm font-bold text-slate-900">{titel}</p>
            <p className="text-xs text-slate-500">
              {rij === null ? 'Laden…' : klaar ? 'Klaar' : `${plek + 1} van ${rij.length}${totaal > rij.length ? ` (eerste ${rij.length} van ${totaal})` : ''} · nieuwste eerst`}
            </p>
          </div>
          <button type="button" onClick={sluit} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 hover:text-slate-600" aria-label="Belronde stoppen">
            <XMarkIcon className="h-5 w-5" />
          </button>
        </div>
        {rij !== null && rij.length > 0 && (
          <div className="h-1 shrink-0 bg-slate-100">
            <div className="h-1 bg-emerald-500 transition-all" style={{ width: `${Math.min(100, (plek / rij.length) * 100)}%` }} />
          </div>
        )}

        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {melding && !klaar && (
            <p role="status" className="mb-3 rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-800">{melding}</p>
          )}
          {fout && <p role="alert" className="mb-3 rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{fout}</p>}

          {rij === null ? (
            <div className="space-y-3">
              <div className="h-6 w-48 animate-pulse rounded bg-slate-100" />
              <div className="h-14 w-full animate-pulse rounded-xl bg-slate-100" />
              <div className="h-24 w-full animate-pulse rounded-xl bg-slate-100" />
            </div>
          ) : klaar ? (
            <div className="py-6 text-center">
              <p className="text-4xl">{rij.length === 0 ? '🎉' : '✅'}</p>
              <p className="mt-3 text-lg font-bold text-slate-900">
                {rij.length === 0 ? (soort === 'nieuw' ? 'Geen nieuwe leads om te bellen' : 'Niemand om opnieuw te proberen') : 'Belronde klaar'}
              </p>
              {rij.length > 0 && <p className="mt-1 text-sm text-slate-600">{samenvatting(telling)}.</p>}
              {telling.geen_gehoor > 0 && terugbel.aan && (
                <p className="mt-2 text-xs text-slate-500">Wie niet opnam, staat over twee uur weer in je terugbellijst; je krijgt dan een seintje.</p>
              )}
              {totaal > rij.length && <p className="mt-2 text-xs text-slate-500">Er staan er nog {totaal - rij.length}; start de belronde opnieuw voor de volgende {Math.min(MAX_LEADS, totaal - rij.length)}.</p>}
              <button type="button" onClick={sluit} className="mt-5 rounded-xl bg-slate-900 px-5 py-2.5 text-sm font-semibold text-white hover:bg-slate-800">Sluiten</button>
            </div>
          ) : lead && info ? (
            <div className="space-y-4">
              <div>
                <div className="flex flex-wrap items-center gap-1.5">
                  <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${info.light} ${info.text}`}>{info.name}</span>
                  <span className="text-xs text-slate-500">{formatRelativeLeadDate(lead.received_at || lead.created_at)}</span>
                  <BevestigingBadges b={lead.bevestiging} />
                </div>
                <h2 className="mt-1.5 text-xl font-bold text-slate-900">{lead.naam_klant || 'Onbekend'}</h2>
                {(lead.plaatsnaam || lead.postcode) && (
                  <p className="mt-0.5 flex items-center gap-1 text-sm text-slate-500">
                    <MapPinIcon className="h-4 w-4 shrink-0" />
                    {[lead.postcode, lead.plaatsnaam].filter(Boolean).join(' ')}
                    {typeof lead.distance_km === 'number' && <span className="text-slate-400"> · {Math.round(lead.distance_km)} km</span>}
                  </p>
                )}
              </div>

              {lead.telefoonnummer ? (
                <div className="flex items-stretch gap-2">
                  <a href={`tel:${lead.telefoonnummer}`}
                    className="flex min-w-0 flex-1 items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-3.5 text-lg font-bold text-white shadow-sm transition hover:bg-emerald-700">
                    <PhoneIcon className="h-5 w-5 shrink-0" />
                    <span className="truncate tabular-nums">{lead.telefoonnummer}</span>
                  </a>
                  <a href={whatsapp(lead.telefoonnummer)} target="_blank" rel="noopener noreferrer"
                    className="flex items-center rounded-xl bg-green-50 px-3.5 text-sm font-semibold text-green-700 ring-1 ring-green-200 hover:bg-green-100" title="WhatsApp">
                    WhatsApp
                  </a>
                </div>
              ) : (
                <p className="rounded-xl bg-amber-50 px-4 py-3 text-sm text-amber-800">Geen telefoonnummer bekend.</p>
              )}
              {lead.email && (
                <a href={`mailto:${lead.email}`} className="flex items-center gap-1.5 text-sm text-slate-500 hover:text-brand-purple">
                  <EnvelopeIcon className="h-4 w-4" /> {lead.email}
                </a>
              )}

              {velden.length > 0 && (
                <div className="space-y-1 rounded-xl border border-slate-100 bg-slate-50 p-3">
                  {velden.map(v => (
                    <div key={v.label} className="flex justify-between gap-3 text-sm">
                      <span className="shrink-0 text-slate-500">{v.label}</span>
                      <span className="min-w-0 break-words text-right font-medium text-slate-700">{v.waarde}</span>
                    </div>
                  ))}
                </div>
              )}

              <div>
                <label htmlFor="belronde-notitie" className="mb-1 block text-xs font-semibold uppercase tracking-wider text-slate-400">Notitie</label>
                <textarea id="belronde-notitie" value={notitie} onChange={e => setNotitie(e.target.value)} rows={2}
                  placeholder="Wordt bewaard bij je volgende keuze"
                  className="w-full resize-none rounded-xl border border-slate-200 px-3 py-2 text-sm focus:border-brand-purple focus:outline-none focus:ring-2 focus:ring-brand-purple/20" />
              </div>
            </div>
          ) : null}
        </div>

        {lead && !klaar && (
          <div className="shrink-0 border-t border-slate-100 bg-white px-5 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
            <p className="mb-2 text-xs font-medium text-slate-500">Hoe ging het?</p>
            <div className="grid grid-cols-3 gap-2">
              {KNOPPEN.map(k => (
                <button key={k.uitkomst} type="button" disabled={bezig} onClick={() => void kies(k.uitkomst)}
                  className={`relative rounded-xl px-2 py-3 text-sm font-semibold transition disabled:opacity-50 ${k.klasse}`}>
                  {k.label}
                  <span className="absolute right-1.5 top-1 hidden text-[10px] opacity-60 sm:inline">{k.toets}</span>
                </button>
              ))}
            </div>
            <div className="mt-2 flex items-center justify-between text-xs text-slate-500">
              <span>{uitleg(terugbel.aan)}</span>
              <button type="button" disabled={bezig} onClick={() => void kies('overgeslagen')}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1.5 font-medium text-slate-600 hover:bg-slate-100">
                Overslaan <ForwardIcon className="h-3.5 w-3.5" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

function uitleg(terugbelAan: boolean): string {
  return terugbelAan ? 'Geen gehoor: over 2 uur opnieuw' : 'Fout nummer: reclamatie indienen';
}
