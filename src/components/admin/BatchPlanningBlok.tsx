'use client';

import { useCallback, useEffect, useState } from 'react';
import { CalendarDaysIcon, PlusIcon, TrashIcon } from '@heroicons/react/24/outline';
import { adminFetch } from '@/lib/adminAuth';
import {
  DAGNAMEN_LANG,
  momentTekst,
  planningSamenvatting,
  type Dag,
  type Planning,
  type PlanningUitzondering,
  type PlanningVenster,
} from '@/lib/batchPlanning';

/**
 * Leverschema van een batch (zie src/lib/batchPlanning.ts). Alleen voor
 * superadmin en admin; de klant stelt dit niet zelf in. De API weigert
 * anderen, dan toont dit blok niets.
 */

type Stand = {
  planning: Planning | null;
  laatste_fout: string | null;
  nu: 'open' | 'dicht' | null;
  volgende_wissel: { op: string; naar: 'open' | 'dicht' } | null;
  batch_status: string | null;
  gepauzeerd_reden: string | null;
};

const DAGEN: Dag[] = [1, 2, 3, 4, 5, 6, 7];

const SJABLONEN: { label: string; vensters: PlanningVenster[] }[] = [
  { label: 'Ma 07:00 – do 20:00', vensters: [{ van_dag: 1, van: '07:00', tot_dag: 4, tot: '20:00' }] },
  { label: 'Werkdagen 08:00 – 18:00', vensters: ([1, 2, 3, 4, 5] as Dag[]).map(d => ({ van_dag: d, van: '08:00', tot_dag: d, tot: '18:00' })) },
  { label: 'Ma 00:00 – vr 18:00', vensters: [{ van_dag: 1, van: '00:00', tot_dag: 5, tot: '18:00' }] },
];

/** ISO → waarde voor <input type="datetime-local"> (lokale tijd van de browser). */
function naarLokaal(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const p = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}T${p(d.getHours())}:${p(d.getMinutes())}`;
}

function naarIso(lokaal: string): string {
  const d = new Date(lokaal);
  return Number.isNaN(d.getTime()) ? '' : d.toISOString();
}

export default function BatchPlanningBlok({ batchId, onGewijzigd }: { batchId: string; onGewijzigd?: () => void }) {
  const [stand, setStand] = useState<Stand | null>(null);
  const [verborgen, setVerborgen] = useState(false);
  const [melding, setMelding] = useState<string | null>(null);
  const [bewerken, setBewerken] = useState(false);
  const [actief, setActief] = useState(true);
  const [vensters, setVensters] = useState<PlanningVenster[]>([]);
  const [uitz, setUitz] = useState<PlanningUitzondering[]>([]);
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState<string | null>(null);

  const laad = useCallback(async () => {
    setMelding(null);
    try {
      const res = await adminFetch(`/api/admin/batches/${batchId}/planning`, { cache: 'no-store' });
      if (res.status === 401 || res.status === 403) { setVerborgen(true); return; }
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { setMelding(d.error || 'Planning kon niet worden geladen.'); return; }
      setStand(d as Stand);
    } catch {
      setMelding('Planning kon niet worden geladen.');
    }
  }, [batchId]);

  useEffect(() => { setStand(null); setBewerken(false); void laad(); }, [laad]);

  const begin = () => {
    const p = stand?.planning;
    setActief(p ? p.actief : true);
    setVensters(p?.vensters.length ? p.vensters : SJABLONEN[0].vensters);
    setUitz(p?.uitzonderingen ?? []);
    setFout(null);
    setBewerken(true);
  };

  const opslaan = async () => {
    setBezig(true);
    setFout(null);
    try {
      const res = await adminFetch(`/api/admin/batches/${batchId}/planning`, {
        method: 'PUT',
        body: JSON.stringify({ actief, vensters, uitzonderingen: uitz }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { setFout(d.error || 'Opslaan mislukt.'); return; }
      setStand(d as Stand);
      setBewerken(false);
      onGewijzigd?.();
    } catch {
      setFout('Opslaan mislukt.');
    } finally {
      setBezig(false);
    }
  };

  const verwijderen = async () => {
    if (!confirm('Planning verwijderen? Staat de batch door de planning dicht, dan gaat hij meteen weer open.')) return;
    setBezig(true);
    try {
      const res = await adminFetch(`/api/admin/batches/${batchId}/planning`, { method: 'DELETE' });
      if (!res.ok) { const d = await res.json().catch(() => ({})); setFout(d.error || 'Verwijderen mislukt.'); return; }
      setBewerken(false);
      await laad();
      onGewijzigd?.();
    } finally {
      setBezig(false);
    }
  };

  if (verborgen) return null;

  const p = stand?.planning ?? null;
  const zetVenster = (i: number, deel: Partial<PlanningVenster>) =>
    setVensters(v => v.map((x, j) => (j === i ? { ...x, ...deel } : x)));
  const zetUitz = (i: number, deel: Partial<PlanningUitzondering>) =>
    setUitz(v => v.map((x, j) => (j === i ? { ...x, ...deel } : x)));

  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <p className="text-[11px] font-semibold uppercase tracking-wider text-slate-400">Planning</p>
        {!bewerken && stand && (
          <button onClick={begin} className="text-[11px] font-medium text-brand-purple hover:underline">
            {p ? 'Wijzigen' : 'Planning instellen'}
          </button>
        )}
      </div>
      <div className="rounded-xl border border-slate-200 bg-white p-4 text-xs text-slate-600">
        {melding ? (
          <p className="text-slate-500">{melding}</p>
        ) : !stand ? (
          <div className="h-10 animate-pulse rounded-lg bg-slate-50" />
        ) : !bewerken ? (
          p ? (
            <div className="space-y-1.5">
              <p className="flex items-center gap-1.5 font-medium text-slate-700">
                <CalendarDaysIcon className="h-4 w-4 text-brand-purple" />
                {planningSamenvatting(p)}
              </p>
              {p.actief && (
                <p>
                  Nu{' '}
                  <span className={stand.nu === 'open' ? 'font-semibold text-emerald-600' : 'font-semibold text-amber-600'}>
                    {stand.nu === 'open' ? 'open' : 'dicht'}
                  </span>
                  {stand.volgende_wissel && (
                    <> · {stand.volgende_wissel.naar === 'open' ? 'opent' : 'pauzeert'} {momentTekst(new Date(stand.volgende_wissel.op))}</>
                  )}
                </p>
              )}
              {p.actief && stand.nu === 'dicht' && stand.batch_status === 'active' && (
                <p className="text-amber-700">De batch staat met de hand open; de planning pakt het weer op bij de volgende wissel.</p>
              )}
              {p.uitzonderingen.filter(u => new Date(u.tot).getTime() > Date.now()).map((u, i) => (
                <p key={i} className="text-slate-500">
                  {u.soort === 'dicht' ? 'Dicht' : 'Open'} {momentTekst(new Date(u.van))} – {momentTekst(new Date(u.tot))}{u.notitie ? ` (${u.notitie})` : ''}
                </p>
              ))}
              {stand.laatste_fout && <p className="text-red-600">Laatste fout: {stand.laatste_fout}</p>}
            </div>
          ) : (
            <p className="text-slate-500">
              Geen planning: de batch levert doorlopend. Alleen instellen op uitdrukkelijk verzoek van de klant.
            </p>
          )
        ) : (
          <div className="space-y-4">
            <label className="flex items-center gap-2 font-medium text-slate-700">
              <input type="checkbox" checked={actief} onChange={e => setActief(e.target.checked)} className="rounded border-slate-300 text-brand-purple focus:ring-brand-purple" />
              Planning aan
            </label>

            <div>
              <p className="mb-1 font-semibold text-slate-700">Open tijden per week</p>
              <p className="mb-2 text-slate-500">Buiten deze tijden staat de batch op pauze en gaan de gekoppelde campagnes uit. Leeg = altijd open (alleen uitzonderingen).</p>
              <div className="mb-2 flex flex-wrap gap-1.5">
                {SJABLONEN.map(s => (
                  <button key={s.label} type="button" onClick={() => setVensters(s.vensters)}
                    className="rounded-full border border-slate-200 px-2.5 py-1 text-[11px] text-slate-600 hover:border-brand-purple hover:text-brand-purple">
                    {s.label}
                  </button>
                ))}
              </div>
              <div className="space-y-2">
                {vensters.map((v, i) => (
                  <div key={i} className="flex flex-wrap items-center gap-1.5">
                    <span className="w-6 text-slate-400">van</span>
                    <select value={v.van_dag} onChange={e => zetVenster(i, { van_dag: Number(e.target.value) as Dag })} className="rounded-lg border-slate-200 py-1 text-xs">
                      {DAGEN.map(d => <option key={d} value={d}>{DAGNAMEN_LANG[d]}</option>)}
                    </select>
                    <input type="time" value={v.van} onChange={e => zetVenster(i, { van: e.target.value })} className="rounded-lg border-slate-200 py-1 text-xs" />
                    <span className="text-slate-400">tot</span>
                    <select value={v.tot_dag} onChange={e => zetVenster(i, { tot_dag: Number(e.target.value) as Dag })} className="rounded-lg border-slate-200 py-1 text-xs">
                      {DAGEN.map(d => <option key={d} value={d}>{DAGNAMEN_LANG[d]}</option>)}
                    </select>
                    <input type="time" value={v.tot} onChange={e => zetVenster(i, { tot: e.target.value })} className="rounded-lg border-slate-200 py-1 text-xs" />
                    <button type="button" onClick={() => setVensters(x => x.filter((_, j) => j !== i))} title="Weghalen" className="rounded p-1 text-slate-400 hover:text-red-600">
                      <TrashIcon className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
              <button type="button" onClick={() => setVensters(x => [...x, { van_dag: 1, van: '08:00', tot_dag: 1, tot: '18:00' }])}
                className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-brand-purple hover:underline">
                <PlusIcon className="h-3.5 w-3.5" /> Open tijd toevoegen
              </button>
            </div>

            <div>
              <p className="mb-1 font-semibold text-slate-700">Uitzonderingen</p>
              <p className="mb-2 text-slate-500">Een vaste periode dicht (vakantie) of juist open. Dicht gaat voor.</p>
              <div className="space-y-2">
                {uitz.map((u, i) => (
                  <div key={i} className="flex flex-wrap items-center gap-1.5">
                    <select value={u.soort} onChange={e => zetUitz(i, { soort: e.target.value === 'open' ? 'open' : 'dicht' })} className="rounded-lg border-slate-200 py-1 text-xs">
                      <option value="dicht">Dicht</option>
                      <option value="open">Open</option>
                    </select>
                    <input type="datetime-local" value={naarLokaal(u.van)} onChange={e => zetUitz(i, { van: naarIso(e.target.value) })} className="rounded-lg border-slate-200 py-1 text-xs" />
                    <span className="text-slate-400">tot</span>
                    <input type="datetime-local" value={naarLokaal(u.tot)} onChange={e => zetUitz(i, { tot: naarIso(e.target.value) })} className="rounded-lg border-slate-200 py-1 text-xs" />
                    <input type="text" value={u.notitie ?? ''} placeholder="Notitie (bijv. kerstvakantie)" onChange={e => zetUitz(i, { notitie: e.target.value })}
                      className="min-w-[10rem] flex-1 rounded-lg border-slate-200 py-1 text-xs" />
                    <button type="button" onClick={() => setUitz(x => x.filter((_, j) => j !== i))} title="Weghalen" className="rounded p-1 text-slate-400 hover:text-red-600">
                      <TrashIcon className="h-4 w-4" />
                    </button>
                  </div>
                ))}
              </div>
              <button type="button" onClick={() => {
                const van = new Date(); van.setMinutes(0, 0, 0); van.setHours(van.getHours() + 1);
                const tot = new Date(van.getTime() + 24 * 3_600_000);
                setUitz(x => [...x, { soort: 'dicht', van: van.toISOString(), tot: tot.toISOString(), notitie: '' }]);
              }} className="mt-2 inline-flex items-center gap-1 text-[11px] font-medium text-brand-purple hover:underline">
                <PlusIcon className="h-3.5 w-3.5" /> Uitzondering toevoegen
              </button>
            </div>

            <p className="rounded-lg bg-slate-50 px-3 py-2 text-slate-500">
              Komt er toch een lead binnen terwijl de batch dicht is, dan wordt hij voor deze batch bewaard als de batch binnen 48 uur opengaat; anders gaat hij naar een andere klant of Restleads. De klant ziet in het portaal dat de levering volgens planning loopt en wanneer hij hervat.
            </p>

            {fout && <p className="text-red-600">{fout}</p>}
            <div className="flex flex-wrap items-center gap-2">
              <button type="button" onClick={opslaan} disabled={bezig}
                className="rounded-lg bg-brand-purple px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50">
                {bezig ? 'Bezig…' : 'Opslaan'}
              </button>
              <button type="button" onClick={() => setBewerken(false)} disabled={bezig} className="rounded-lg px-3 py-1.5 text-xs text-slate-500 hover:bg-slate-100">
                Annuleren
              </button>
              {p && (
                <button type="button" onClick={verwijderen} disabled={bezig} className="ml-auto rounded-lg px-3 py-1.5 text-xs text-red-600 hover:bg-red-50">
                  Planning verwijderen
                </button>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
