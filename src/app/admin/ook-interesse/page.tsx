'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { SparklesIcon } from '@heroicons/react/24/outline';
import { adminFetch } from '@/lib/adminAuth';

/**
 * Leads die in het formulier aangaven ook interesse te hebben in andere
 * producten. Dit antwoord is alleen voor ons (niet in het portaal of de
 * koppelingen). Noemt het antwoord een andere branche, dan maakt het systeem
 * daar automatisch een lead van die gewoon verdeeld wordt; met "Aanbieden
 * als …" kan dat ook met de hand, voor een andere branche.
 */

type Aangeboden = { branch: string; op: string; nieuwe_lead_id: string | null; klanten: string[] };
type Rij = {
  lead_id: string; antwoord: string; interesse: boolean; voorstel: string[];
  naam: string | null; plaats: string | null; provincie: string | null; branch: string; binnen_op: string;
  toestemming_ingetrokken: boolean; klanten: string[]; aangeboden: Aangeboden[];
};
type Branche = { slug: string; name: string };

const datum = (iso: string) => new Date(iso).toLocaleString('nl-NL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Europe/Amsterdam' });

export default function OokInteressePage() {
  const [rijen, setRijen] = useState<Rij[] | null>(null);
  const [branches, setBranches] = useState<Branche[]>([]);
  const [dagen, setDagen] = useState(60);
  const [alleenJa, setAlleenJa] = useState(true);
  const [fout, setFout] = useState<string | null>(null);

  const laad = useCallback(async () => {
    setFout(null);
    try {
      const res = await adminFetch(`/api/admin/ook-interesse?dagen=${dagen}`);
      const d = await res.json();
      if (!res.ok) { setFout(d.error || 'Ophalen mislukt'); setRijen([]); return; }
      setRijen(d.leads);
      setBranches(d.branches);
    } catch {
      setFout('Ophalen mislukt');
      setRijen([]);
    }
  }, [dagen]);
  useEffect(() => { void laad(); }, [laad]);

  const naam = useCallback((slug: string) => branches.find(b => b.slug === slug)?.name ?? slug, [branches]);
  const zichtbaar = useMemo(() => (rijen ?? []).filter(r => !alleenJa || r.interesse), [rijen, alleenJa]);
  const open = zichtbaar.filter(r => r.interesse && r.aangeboden.length === 0 && !r.toestemming_ingetrokken).length;

  return (
    <div className="space-y-5">
      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
        <div>
          <h1 className="flex items-center gap-2 text-xl font-bold text-slate-900 sm:text-2xl">
            <SparklesIcon className="h-6 w-6 text-brand-purple" />
            Ook interesse
          </h1>
          <p className="mt-0.5 max-w-2xl text-sm text-slate-500">
            Leads die in het formulier aangaven ook interesse te hebben in andere producten. Dit antwoord ziet alleen WarmeLeads;
            klanten krijgen het niet. Noemt het antwoord een andere branche (bijvoorbeeld warmtepomp), dan zet het systeem de lead
            automatisch ook in die branche en verdeelt hem daar. Voor een branche die niet genoemd wordt, kun je hem hier met de hand aanbieden.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          <select value={dagen} onChange={e => setDagen(Number(e.target.value))} className="rounded-lg border border-slate-200 px-2 py-1.5">
            {[14, 30, 60, 90, 180].map(d => <option key={d} value={d}>Laatste {d} dagen</option>)}
          </select>
          <label className="flex items-center gap-1.5 text-slate-600">
            <input type="checkbox" checked={alleenJa} onChange={e => setAlleenJa(e.target.checked)} />
            Alleen met interesse
          </label>
        </div>
      </div>

      {fout && <p className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{fout}</p>}
      {rijen === null && <p className="text-sm text-slate-500">Laden…</p>}
      {rijen !== null && zichtbaar.length === 0 && !fout && (
        <div className="rounded-xl border border-dashed border-slate-200 bg-white p-8 text-center text-sm text-slate-500">
          Nog geen leads met interesse in andere producten in deze periode. Ze komen hier zodra het nieuwe formulier
          het antwoord meestuurt (Zapier-veld <code className="rounded bg-slate-100 px-1">ook_interesse</code>).
        </div>
      )}
      {zichtbaar.length > 0 && (
        <p className="text-sm text-slate-600"><strong>{zichtbaar.length}</strong> leads, waarvan <strong>{open}</strong> nog niet aangeboden.</p>
      )}

      <div className="space-y-3">
        {zichtbaar.map(r => (
          <LeadKaart key={r.lead_id} rij={r} branches={branches} naam={naam} onGedaan={laad} />
        ))}
      </div>
    </div>
  );
}

function LeadKaart({ rij, branches, naam, onGedaan }: { rij: Rij; branches: Branche[]; naam: (s: string) => string; onGedaan: () => void }) {
  const al = new Set(rij.aangeboden.map(a => a.branch));
  const keuzes = branches.filter(b => b.slug !== rij.branch && !al.has(b.slug));
  const [ander, setAnder] = useState('');
  const [bezig, setBezig] = useState(false);
  const [melding, setMelding] = useState<{ tekst: string; goed: boolean } | null>(null);

  const bied = async (branch: string) => {
    if (!confirm(`${rij.naam ?? 'Deze lead'} ook aanbieden als ${naam(branch)}-lead? Er komt een nieuwe lead in die branche, die meteen verdeeld wordt.`)) return;
    setBezig(true);
    setMelding(null);
    try {
      const res = await adminFetch('/api/admin/ook-interesse', { method: 'POST', body: JSON.stringify({ lead_id: rij.lead_id, branch }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) { setMelding({ tekst: d.error || 'Aanbieden mislukt', goed: false }); return; }
      const wie = d.klanten?.length ? `naar ${d.klanten.join(', ')}${d.gepland ? ' (ingepland)' : ''}` : d.zonder_locatie ? 'maar zonder locatie, dus nog niet verdeeld' : 'maar er was nu geen passende klant; hij staat bij de onverkochte leads';
      setMelding({ tekst: `Aangemaakt als ${naam(branch)}-lead, ${wie}.`, goed: true });
      onGedaan();
    } finally {
      setBezig(false);
    }
  };

  return (
    <div className={`rounded-xl border bg-white p-4 ${rij.interesse ? 'border-slate-200' : 'border-slate-100 opacity-70'}`}>
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <p className="font-semibold text-slate-900">{rij.naam || 'Zonder naam'}</p>
          <p className="text-xs text-slate-500">
            {[rij.plaats, rij.provincie].filter(Boolean).join(', ') || 'Plaats onbekend'} · {naam(rij.branch)} · binnen {datum(rij.binnen_op)}
          </p>
          <p className="mt-0.5 text-xs text-slate-500">{rij.klanten.length ? `Geleverd aan ${rij.klanten.join(', ')}` : 'Nog niet geleverd'}</p>
        </div>
        <span className="rounded-lg bg-violet-50 px-2.5 py-1 text-sm font-medium text-violet-800 ring-1 ring-inset ring-violet-200">
          “{rij.antwoord}”
        </span>
      </div>

      {rij.aangeboden.length > 0 && (
        <ul className="mt-2 space-y-0.5 text-xs text-emerald-700">
          {rij.aangeboden.map(a => (
            <li key={a.branch}>
              ✓ Ook als lead gezet in {naam(a.branch)} op {datum(a.op)}{a.klanten.length ? `, geleverd aan ${a.klanten.join(', ')}` : ', nog niet geleverd'}
            </li>
          ))}
        </ul>
      )}

      {rij.toestemming_ingetrokken ? (
        <p className="mt-2 text-xs text-rose-700">Toestemming ingetrokken: niet meer delen.</p>
      ) : (
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {rij.voorstel.filter(s => !al.has(s)).map(s => (
            <button key={s} type="button" disabled={bezig} onClick={() => void bied(s)}
              className="min-h-9 rounded-lg bg-brand-purple px-3 text-xs font-semibold text-white hover:opacity-90 disabled:opacity-50">
              Aanbieden als {naam(s)}
            </button>
          ))}
          <select value={ander} onChange={e => setAnder(e.target.value)} className="min-h-9 rounded-lg border border-slate-200 px-2 text-xs">
            <option value="">Andere branche…</option>
            {keuzes.map(b => <option key={b.slug} value={b.slug}>{b.name}</option>)}
          </select>
          {ander && (
            <button type="button" disabled={bezig} onClick={() => void bied(ander)}
              className="min-h-9 rounded-lg border border-brand-purple px-3 text-xs font-semibold text-brand-purple hover:bg-violet-50 disabled:opacity-50">
              Aanbieden
            </button>
          )}
        </div>
      )}
      {melding && <p className={`mt-2 text-xs ${melding.goed ? 'text-emerald-700' : 'text-rose-700'}`}>{melding.tekst}</p>}
    </div>
  );
}
