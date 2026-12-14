'use client';

import { useState } from 'react';
import { RESULTATEN, RESULTAAT_LABEL, datumKort, type AfspraakRij, type Resultaat } from '@/lib/afspraakResultaten';
import { useAfspraakResultaten } from './context';

const KLEUR: Record<Resultaat, string> = {
  doorgegaan: 'border-emerald-600 bg-emerald-600 text-white',
  geannuleerd: 'border-red-500 bg-red-500 text-white',
  verplaatst: 'border-amber-500 bg-amber-500 text-white',
};

/**
 * Datum en resultaat van één afspraak. Nogmaals op het gekozen resultaat
 * klikken maakt het ongedaan. Verplaatst vraagt (optioneel) de nieuwe datum.
 */
export default function ResultaatBediening({ leadId, rij }: { leadId: string; rij: AfspraakRij | undefined }) {
  const { opslaan } = useAfspraakResultaten();
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState<string | null>(null);
  const [verplaatsen, setVerplaatsen] = useState(false);
  const [nieuw, setNieuw] = useState('');

  const gefactureerd = Boolean(rij?.gefactureerd_week);
  const resultaat = rij?.resultaat ?? null;

  const doe = async (w: Parameters<typeof opslaan>[1]) => {
    setBezig(true);
    setFout(null);
    const f = await opslaan(leadId, w);
    setBezig(false);
    if (f) setFout(f);
    return !f;
  };

  const kies = async (r: Resultaat) => {
    if (r === 'verplaatst' && resultaat !== 'verplaatst') { setVerplaatsen(true); setNieuw(''); return; }
    setVerplaatsen(false);
    await doe({ resultaat: resultaat === r ? null : r });
  };

  if (gefactureerd) {
    return (
      <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
        Doorgegaan{rij?.afspraak_op ? ` op ${datumKort(rij.afspraak_op)}` : ''}, gefactureerd
      </p>
    );
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center gap-2">
        <label className="shrink-0 text-xs text-slate-500" htmlFor={`afspraak-op-${leadId}`}>Datum</label>
        <input
          id={`afspraak-op-${leadId}`}
          type="date"
          value={rij?.afspraak_op ?? ''}
          disabled={bezig}
          onChange={(e) => {
            /* Tijdens het typen van een jaartal komen er tussenwaarden als 0002-12-14 voorbij. */
            const v = e.target.value;
            if (v && v < '2024-01-01') return;
            void doe({ afspraak_op: v || null });
          }}
          className="min-w-0 flex-1 rounded-lg border border-slate-200 px-2.5 py-1.5 text-sm text-slate-700 outline-none focus:border-indigo-400 disabled:opacity-50"
        />
      </div>
      <div className="grid grid-cols-3 gap-1.5">
        {RESULTATEN.map(r => (
          <button
            key={r}
            type="button"
            disabled={bezig}
            onClick={() => void kies(r)}
            className={`rounded-lg border px-2 py-2 text-xs font-semibold transition disabled:opacity-50 ${resultaat === r || (r === 'verplaatst' && verplaatsen) ? KLEUR[r] : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'}`}
          >
            {RESULTAAT_LABEL[r]}
          </button>
        ))}
      </div>
      {verplaatsen && (
        <div className="rounded-lg bg-amber-50 p-2.5">
          <label className="mb-1 block text-xs font-medium text-amber-800" htmlFor={`nieuw-${leadId}`}>Nieuwe datum (als die bekend is)</label>
          <div className="flex gap-2">
            <input
              id={`nieuw-${leadId}`}
              type="date"
              value={nieuw}
              onChange={(e) => setNieuw(e.target.value)}
              className="min-w-0 flex-1 rounded-lg border border-amber-200 bg-white px-2.5 py-1.5 text-sm text-slate-700 outline-none focus:border-amber-400"
            />
            <button
              type="button"
              disabled={bezig}
              onClick={async () => { if (await doe({ resultaat: 'verplaatst', nieuwe_datum: nieuw || null })) setVerplaatsen(false); }}
              className="shrink-0 rounded-lg bg-amber-500 px-3 py-1.5 text-xs font-semibold text-white hover:bg-amber-600 disabled:opacity-50"
            >
              Opslaan
            </button>
          </div>
          <button type="button" onClick={() => setVerplaatsen(false)} className="mt-1 text-xs text-amber-800 hover:underline">Annuleren</button>
        </div>
      )}
      {rij?.verplaatst_van && !resultaat && (
        <p className="text-xs text-slate-400">Verplaatst van {datumKort(rij.verplaatst_van)}</p>
      )}
      {fout && <p className="text-sm text-red-600">{fout}</p>}
    </div>
  );
}
