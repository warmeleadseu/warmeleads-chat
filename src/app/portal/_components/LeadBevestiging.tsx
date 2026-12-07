'use client';

import type { Bevestiging } from '@/lib/leadbevestiging';

/**
 * Wat de aanvrager zelf antwoordde op de bevestigingsmail: nummer klopt,
 * ander nummer, of een gekozen belmoment. Alleen zichtbaar bij leads die
 * zo'n mail kregen (klanten met leadbevestiging).
 */

const DAGDEEL = /(ochtend|middag|avond)\s*\(([^)]+)\)/;

/** "do 10 dec · middag (12–17 uur)", los van wanneer de lead koos. */
export function voorkeurKort(b: Pick<Bevestiging, 'voorkeur_op' | 'voorkeur_tekst'>): string | null {
  if (!b.voorkeur_op) return null;
  const d = new Date(b.voorkeur_op);
  if (Number.isNaN(d.getTime())) return b.voorkeur_tekst;
  const nu = new Date();
  const zelfdeDag = (x: Date, y: Date) => x.toDateString() === y.toDateString();
  const morgen = new Date(nu.getTime() + 86_400_000);
  const dag = zelfdeDag(d, nu) ? 'vandaag' : zelfdeDag(d, morgen) ? 'morgen'
    : d.toLocaleDateString('nl-NL', { weekday: 'short', day: 'numeric', month: 'short' });
  const m = b.voorkeur_tekst?.match(DAGDEEL);
  return m ? `${dag} · ${m[1]} (${m[2]})` : dag;
}

export function BevestigingBadges({ b }: { b: Bevestiging | null | undefined }) {
  if (!b || (!b.nummer && !b.voorkeur_op)) return null;
  const moment = voorkeurKort(b);
  return (
    <>
      {b.nummer === 'bevestigd' && (
        <span className="inline-flex items-center rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 ring-1 ring-emerald-200"
          title="De lead heeft zelf bevestigd dat dit nummer klopt">
          ✓ Nummer bevestigd
        </span>
      )}
      {b.nummer === 'ander_nummer' && (
        <span className="inline-flex items-center rounded-full bg-amber-50 px-2 py-0.5 text-[10px] font-semibold text-amber-800 ring-1 ring-amber-200"
          title={b.oud_nummer ? `De lead gaf zelf een nieuw nummer door (was ${b.oud_nummer})` : 'De lead gaf zelf een nieuw nummer door'}>
          ✓ Nieuw nummer van lead
        </span>
      )}
      {moment && (
        <span className="inline-flex items-center rounded-full bg-sky-50 px-2 py-0.5 text-[10px] font-semibold text-sky-700 ring-1 ring-sky-200"
          title="Door de lead zelf gekozen belmoment">
          📅 {moment}
        </span>
      )}
    </>
  );
}

export function BevestigingBlok({ b }: { b: Bevestiging | null | undefined }) {
  if (!b) return null;
  const moment = voorkeurKort(b);
  const verstuurd = b.verstuurd_op
    ? new Date(b.verstuurd_op).toLocaleString('nl-NL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    : null;
  const geantwoord = !!(b.nummer || b.voorkeur_op);
  return (
    <div className={`rounded-xl border px-4 py-3 text-sm ${geantwoord ? 'border-emerald-200 bg-emerald-50/60' : 'border-slate-100 bg-slate-50'}`}>
      <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">Bevestiging door de lead</p>
      {!geantwoord ? (
        <p className="mt-1 text-slate-600">
          De lead kreeg {verstuurd ? `op ${verstuurd} ` : ''}een mail met jouw bedrijfsnaam, en kan daarin zijn nummer bevestigen en een belmoment kiezen. Nog geen antwoord.
        </p>
      ) : (
        <ul className="mt-1.5 space-y-1 text-slate-700">
          {b.nummer === 'bevestigd' && <li>✓ Heeft bevestigd dat het nummer klopt.</li>}
          {b.nummer === 'ander_nummer' && (
            <li>
              ✓ Gaf zelf een nieuw nummer door; dat staat nu bij de contactgegevens.
              {b.oud_nummer && <> Oud nummer: <span className="text-slate-400 line-through">{b.oud_nummer}</span></>}
            </li>
          )}
          {moment && <li>📅 Bel bij voorkeur <strong>{moment}</strong>.</li>}
        </ul>
      )}
    </div>
  );
}
