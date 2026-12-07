'use client';

import { useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';

/**
 * Wat de aanvrager ziet na een klik in zijn bevestigingsmail: klopt mijn
 * nummer, en wanneer komt bellen het best uit. Geen inlog, geen menu.
 *
 * "Ja, klopt" vraagt bewust nog één tik: mailprogramma's openen links soms
 * vooraf om ze te controleren, en dat mag niet als antwoord tellen.
 */

type Stand = {
  voornaam: string | null;
  bedrijven: string[];
  branch: string | null;
  nummer: string;
  nummerStatus: 'bevestigd' | 'ander_nummer' | null;
  voorkeurTekst: string | null;
  ingetrokken: boolean;
};
type Dag = { datum: string; label: string; dagdelen: ('ochtend' | 'middag' | 'avond')[] };

const DAGDEEL_TEKST = { ochtend: 'Ochtend', middag: 'Middag', avond: 'Avond' } as const;
const DAGDEEL_UREN = { ochtend: '9–12 uur', middag: '12–17 uur', avond: '17–20 uur' } as const;

function namen(n: string[]): string {
  if (n.length <= 1) return n[0] ?? 'de specialist';
  return `${n.slice(0, -1).join(', ')} en ${n[n.length - 1]}`;
}

export default function BevestigClient({ id }: { id: string }) {
  const params = useSearchParams();
  const token = params.get('t') || '';
  const startKeuze = params.get('k');

  const [stand, setStand] = useState<Stand | null>(null);
  const [dagen, setDagen] = useState<Dag[]>([]);
  const [laden, setLaden] = useState(true);
  const [fout, setFout] = useState<string | null>(null);
  const [bezig, setBezig] = useState(false);
  const [melding, setMelding] = useState<string | null>(null);

  const [nummerOpen, setNummerOpen] = useState(startKeuze === 'nummer');
  const [nieuwNummer, setNieuwNummer] = useState('');
  const [momentOpen, setMomentOpen] = useState(startKeuze === 'moment');
  const [dag, setDag] = useState<string | null>(null);

  const laad = useCallback(async () => {
    setLaden(true);
    try {
      const r = await fetch(`/api/bevestig/${id}?t=${encodeURIComponent(token)}`, { cache: 'no-store' });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setFout(d.error || 'Deze link werkt niet (meer).'); return; }
      setStand(d.stand);
      setDagen(d.dagen ?? []);
    } catch {
      setFout('Er ging iets mis bij het laden. Probeer het later nog eens.');
    } finally {
      setLaden(false);
    }
  }, [id, token]);
  useEffect(() => { void laad(); }, [laad]);

  const stuur = async (body: Record<string, unknown>, bedankt: string) => {
    setBezig(true);
    setFout(null);
    setMelding(null);
    try {
      const r = await fetch(`/api/bevestig/${id}?t=${encodeURIComponent(token)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body),
      });
      const d = await r.json().catch(() => ({}));
      if (!r.ok) { setFout(d.error || 'Opslaan mislukt. Probeer het nog eens.'); return false; }
      setStand(d.stand);
      setMelding(bedankt);
      return true;
    } catch {
      setFout('Geen verbinding. Probeer het nog eens.');
      return false;
    } finally {
      setBezig(false);
    }
  };

  const wie = stand ? namen(stand.bedrijven) : '';
  const meer = (stand?.bedrijven.length ?? 0) > 1;

  return (
    <main className="min-h-screen bg-slate-100 px-4 py-8 sm:py-14">
      <div className="mx-auto max-w-md overflow-hidden rounded-2xl border border-slate-200 bg-white shadow-sm">
        <div className="h-1.5 bg-gradient-to-r from-brand-purple via-brand-pink to-brand-orange" />
        <div className="p-6 sm:p-8">
          {laden ? (
            <div className="space-y-3">
              <div className="h-5 w-40 animate-pulse rounded bg-slate-100" />
              <div className="h-4 w-full animate-pulse rounded bg-slate-100" />
              <div className="h-12 w-full animate-pulse rounded-xl bg-slate-100" />
            </div>
          ) : !stand ? (
            <div className="text-center">
              <p className="text-lg font-semibold text-slate-900">Deze link werkt niet (meer)</p>
              <p className="mt-2 text-sm text-slate-500">{fout}</p>
              <p className="mt-4 text-sm text-slate-500">Vragen? Mail naar <a className="font-medium text-brand-purple underline" href="mailto:info@warmeleads.eu">info@warmeleads.eu</a>.</p>
            </div>
          ) : stand.ingetrokken ? (
            <div className="text-center">
              <p className="text-lg font-semibold text-slate-900">We geven je gegevens niet meer door</p>
              <p className="mt-2 text-sm text-slate-500">Je hebt aangegeven dat je niet meer benaderd wilt worden. Daar houden we ons aan.</p>
            </div>
          ) : (
            <>
              <p className="text-lg font-semibold text-slate-900">{stand.voornaam ? `Hoi ${stand.voornaam}` : 'Hoi'} 👋</p>
              <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
                <strong className="text-slate-900">{wie}</strong> {meer ? 'bellen' : 'belt'} je binnenkort over je aanvraag.
              </p>

              {melding && (
                <div role="status" className="mt-4 rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm font-medium text-emerald-800">
                  {melding}
                </div>
              )}
              {fout && (
                <div role="alert" className="mt-4 rounded-xl border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">{fout}</div>
              )}

              {/* Nummer */}
              <section className="mt-6 rounded-xl border border-slate-200 p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Je telefoonnummer</p>
                <p className="mt-1 text-2xl font-extrabold tracking-wide text-slate-900">{stand.nummer || 'Onbekend'}</p>
                {stand.nummerStatus ? (
                  <p className="mt-1 text-sm font-medium text-emerald-700">✓ {stand.nummerStatus === 'ander_nummer' ? 'Nieuw nummer doorgegeven' : 'Bevestigd'}</p>
                ) : null}

                {!nummerOpen ? (
                  <div className="mt-3 grid gap-2">
                    {stand.nummer && stand.nummerStatus === null && (
                      <button type="button" disabled={bezig}
                        onClick={() => void stuur({ actie: 'ja' }, `Dank je! ${wie} ${meer ? 'weten' : 'weet'} nu dat je nummer klopt.`)}
                        className="w-full rounded-xl bg-emerald-600 px-4 py-3.5 text-base font-bold text-white transition hover:bg-emerald-700 disabled:opacity-60">
                        ✓ Ja, dit klopt
                      </button>
                    )}
                    <button type="button" onClick={() => { setNummerOpen(true); setMelding(null); }}
                      className="w-full rounded-xl border-2 border-slate-200 px-4 py-3 text-sm font-semibold text-slate-700 transition hover:border-slate-300">
                      {stand.nummer ? 'Nee, mijn nummer is anders' : 'Geef je nummer door'}
                    </button>
                  </div>
                ) : (
                  <form className="mt-3 space-y-2" onSubmit={async (e) => {
                    e.preventDefault();
                    const ok = await stuur({ actie: 'nummer', nummer: nieuwNummer }, `Dank je! ${wie} ${meer ? 'bellen' : 'belt'} je op het nieuwe nummer.`);
                    if (ok) { setNummerOpen(false); setNieuwNummer(''); }
                  }}>
                    <label htmlFor="nummer" className="block text-sm font-medium text-slate-700">Op welk nummer ben je bereikbaar?</label>
                    <input id="nummer" type="tel" inputMode="tel" autoComplete="tel" autoFocus value={nieuwNummer}
                      onChange={(e) => setNieuwNummer(e.target.value)} placeholder="06 12 34 56 78" maxLength={30}
                      className="w-full rounded-xl border border-slate-300 px-4 py-3 text-lg tracking-wide focus:border-brand-purple focus:outline-none focus:ring-2 focus:ring-brand-purple/20" />
                    <div className="flex gap-2">
                      <button type="submit" disabled={bezig || nieuwNummer.trim().length < 8}
                        className="flex-1 rounded-xl bg-brand-purple px-4 py-3 text-sm font-bold text-white transition hover:opacity-90 disabled:opacity-50">
                        {bezig ? 'Opslaan…' : 'Nummer doorgeven'}
                      </button>
                      <button type="button" onClick={() => setNummerOpen(false)} className="rounded-xl px-4 py-3 text-sm font-medium text-slate-500 hover:bg-slate-50">Annuleren</button>
                    </div>
                  </form>
                )}
              </section>

              {/* Belmoment */}
              <section className="mt-4 rounded-xl border border-slate-200 p-4">
                <p className="text-xs font-semibold uppercase tracking-wide text-slate-400">Wanneer komt het jou uit?</p>
                {stand.voorkeurTekst && (
                  <p className="mt-1 text-sm font-medium text-emerald-700">✓ Gekozen: {stand.voorkeurTekst}</p>
                )}
                {!momentOpen ? (
                  <button type="button" onClick={() => { setMomentOpen(true); setMelding(null); }}
                    className="mt-3 w-full rounded-xl border-2 border-slate-200 px-4 py-3 text-sm font-semibold text-slate-700 transition hover:border-slate-300">
                    📅 {stand.voorkeurTekst ? 'Ander moment kiezen' : 'Kies een moment'}
                  </button>
                ) : dagen.length === 0 ? (
                  <p className="mt-2 text-sm text-slate-500">Er zijn nu geen momenten te kiezen. {wie} {meer ? 'bellen' : 'belt'} je zo snel mogelijk.</p>
                ) : (
                  <div className="mt-3 space-y-2">
                    {dagen.map((d) => (
                      <div key={d.datum} className="rounded-xl border border-slate-200">
                        <button type="button" onClick={() => setDag(dag === d.datum ? null : d.datum)} aria-expanded={dag === d.datum}
                          className="flex w-full items-center justify-between px-4 py-3 text-left text-sm font-semibold text-slate-800">
                          {d.label}
                          <span className="text-slate-400">{dag === d.datum ? '−' : '+'}</span>
                        </button>
                        {dag === d.datum && (
                          <div className="grid grid-cols-3 gap-2 px-3 pb-3">
                            {d.dagdelen.map((dd) => (
                              <button key={dd} type="button" disabled={bezig}
                                onClick={async () => {
                                  const ok = await stuur({ actie: 'moment', datum: d.datum, dagdeel: dd }, `Dank je! We hebben het doorgegeven aan ${wie}.`);
                                  if (ok) { setMomentOpen(false); setDag(null); }
                                }}
                                className="rounded-lg bg-slate-100 px-2 py-2.5 text-center transition hover:bg-brand-purple hover:text-white disabled:opacity-50">
                                <span className="block text-sm font-semibold">{DAGDEEL_TEKST[dd]}</span>
                                <span className="block text-[11px] opacity-70">{DAGDEEL_UREN[dd]}</span>
                              </button>
                            ))}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </section>

              <p className="mt-6 text-center text-xs leading-relaxed text-slate-400">
                Geen interesse meer? Mail naar <a className="underline" href="mailto:info@warmeleads.eu">info@warmeleads.eu</a>, dan geven wij je gegevens niet meer door.
              </p>
            </>
          )}
        </div>
      </div>
    </main>
  );
}
