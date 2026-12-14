'use client';

import { useMemo, useState } from 'react';
import { CalendarDaysIcon } from '@heroicons/react/24/outline';
import { datumKort, nlMoment, weekLabel, type AfspraakRij } from '@/lib/afspraakResultaten';
import { SheetModal } from '../_ui';
import { useAfspraakResultaten } from './context';
import ResultaatBediening from './ResultaatBediening';

const vandaag = () => nlMoment(new Date()).datum;
const brancheNaam = (b: string) => b.charAt(0).toUpperCase() + b.slice(1);

type Groep = { sleutel: string; titel: string; uitleg?: string; rijen: AfspraakRij[]; dicht?: boolean };

export function verdeel(afspraken: AfspraakRij[], dag: string): Groep[] {
  const opDatum = (a: AfspraakRij, b: AfspraakRij) => (a.afspraak_op ?? '').localeCompare(b.afspraak_op ?? '') || a.naam.localeCompare(b.naam, 'nl');
  const open = afspraken.filter(a => !a.gefactureerd_week);
  return [
    { sleutel: 'wacht', titel: 'Wacht op resultaat', uitleg: 'De afspraak is geweest of vandaag. Was hij doorgegaan, geannuleerd of verplaatst?', rijen: open.filter(a => a.afspraak_op && a.afspraak_op <= dag && !a.resultaat).sort(opDatum) },
    { sleutel: 'verplaatst', titel: 'Verplaatst, nieuwe datum nog onbekend', rijen: open.filter(a => a.resultaat === 'verplaatst').sort(opDatum) },
    { sleutel: 'zonder', titel: 'Nog zonder datum', uitleg: 'Vul de datum van de afspraak in, of meteen het resultaat als hij al geweest is.', rijen: open.filter(a => !a.afspraak_op && !a.resultaat).sort(opDatum) },
    { sleutel: 'gepland', titel: 'Gepland', rijen: open.filter(a => a.afspraak_op && a.afspraak_op > dag && !a.resultaat).sort(opDatum) },
    { sleutel: 'klaar', titel: 'Ingevuld, nog niet gefactureerd', rijen: open.filter(a => a.resultaat === 'doorgegaan' || a.resultaat === 'geannuleerd').sort(opDatum), dicht: true },
  ].filter(g => g.rijen.length > 0);
}

const PER_KEER = 25;

function GroepBlok({ g }: { g: Groep }) {
  const [dicht, setDicht] = useState(Boolean(g.dicht));
  const [aantal, setAantal] = useState(PER_KEER);
  return (
    <section>
      <button type="button" onClick={() => setDicht(d => !d)} className="flex w-full items-center justify-between py-1 text-left">
        <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-500">{g.titel} <span className="text-slate-400">({g.rijen.length})</span></h3>
        <span className="text-xs text-slate-400">{dicht ? 'Tonen' : 'Verbergen'}</span>
      </button>
      {!dicht && (
        <>
          {g.uitleg && <p className="mb-2 text-xs text-slate-400">{g.uitleg}</p>}
          <ul className="space-y-2">
            {g.rijen.slice(0, aantal).map(a => (
              <li key={a.assignment_id} className="rounded-xl border border-slate-100 bg-white p-3">
                <div className="mb-2 flex items-start justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold text-slate-800">{a.naam}</p>
                    <p className="truncate text-xs text-slate-400">{[a.plaats, brancheNaam(a.branch)].filter(Boolean).join(' · ')}</p>
                  </div>
                  {a.afspraak_op && <span className="shrink-0 rounded-md bg-slate-100 px-2 py-0.5 text-xs font-medium text-slate-600">{datumKort(a.afspraak_op)}</span>}
                </div>
                <ResultaatBediening leadId={a.lead_id} rij={a} />
              </li>
            ))}
          </ul>
          {g.rijen.length > aantal && (
            <button type="button" onClick={() => setAantal(n => n + PER_KEER)} className="mt-2 w-full rounded-lg border border-slate-200 py-2 text-xs font-medium text-slate-600 hover:bg-slate-50">
              Toon meer ({g.rijen.length - aantal})
            </button>
          )}
        </>
      )}
    </section>
  );
}

/** Alle afspraken op een rij, voor het invullen op maandag. */
export default function AfspraakLijst({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { afspraken, klant, week } = useAfspraakResultaten();
  const groepen = useMemo(() => verdeel(afspraken, vandaag()), [afspraken]);
  return (
    <SheetModal
      open={open}
      onClose={onClose}
      size="lg"
      title="Afspraakresultaten"
      description={`Afspraken voor ${klant || 'de klant'}. Elke maandag om 20:00 gaat het overzicht${week ? ` van ${weekLabel(week)}` : ''} rond.`}
    >
      {groepen.length === 0
        ? <p className="py-6 text-center text-sm text-slate-400">Er staan geen afspraken open.</p>
        : <div className="space-y-5">{groepen.map(g => <GroepBlok key={g.sleutel} g={g} />)}</div>}
    </SheetModal>
  );
}

/** Kaart boven de leadlijst: hoeveel afspraken op een resultaat of datum wachten. */
export function AfspraakResultatenKaart() {
  const { aan, afspraken, openLijst } = useAfspraakResultaten();
  const tel = useMemo(() => {
    const dag = vandaag();
    const open = afspraken.filter(a => !a.gefactureerd_week);
    return {
      wacht: open.filter(a => a.afspraak_op && a.afspraak_op <= dag && !a.resultaat).length,
      zonder: open.filter(a => !a.afspraak_op && !a.resultaat).length,
      verplaatst: open.filter(a => a.resultaat === 'verplaatst').length,
    };
  }, [afspraken]);
  if (!aan || afspraken.length === 0) return null;
  const delen = [
    tel.wacht > 0 ? `${tel.wacht} wachten op een resultaat` : null,
    tel.verplaatst > 0 ? `${tel.verplaatst} verplaatst zonder nieuwe datum` : null,
    tel.zonder > 0 ? `${tel.zonder} nog zonder datum` : null,
  ].filter(Boolean);
  return (
    <div className={`mb-4 flex flex-col gap-3 rounded-xl border p-4 sm:flex-row sm:items-center sm:justify-between ${tel.wacht > 0 ? 'border-amber-200 bg-amber-50' : 'border-slate-200 bg-white'}`}>
      <div className="flex min-w-0 items-start gap-3">
        <CalendarDaysIcon className={`h-5 w-5 shrink-0 ${tel.wacht > 0 ? 'text-amber-600' : 'text-slate-400'}`} />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-slate-800">Afspraakresultaten</p>
          <p className="text-xs text-slate-500">{delen.length > 0 ? `Afspraken: ${delen.join(', ')}.` : 'Alles is ingevuld.'}</p>
        </div>
      </div>
      <button type="button" onClick={openLijst} className="shrink-0 rounded-lg bg-indigo-600 px-4 py-2 text-sm font-semibold text-white hover:bg-indigo-700">
        Resultaten invullen
      </button>
    </div>
  );
}
