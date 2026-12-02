'use client';

import { useState } from 'react';
import { CheckIcon, ClipboardDocumentIcon } from '@heroicons/react/24/outline';
import { regiosAlsTekst, type MetaVoorstel } from '@/lib/gebied/metaVoorstel';

/**
 * Hoe zet je dit gebied in Meta? Twee varianten met cijfers (zie
 * src/lib/gebied/metaVoorstel.ts voor hoe dekking en lek berekend worden).
 */

const pct = (n: number) => `${Math.round(n * 1000) / 10}%`.replace('.', ',');

function Kopieer({ tekst, label }: { tekst: string; label: string }) {
  const [klaar, setKlaar] = useState(false);
  return (
    <button
      type="button"
      onClick={async () => {
        try { await navigator.clipboard.writeText(tekst); setKlaar(true); setTimeout(() => setKlaar(false), 1800); } catch { /* geen klembord */ }
      }}
      className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:border-brand-purple hover:text-brand-purple"
    >
      {klaar ? <CheckIcon className="h-3.5 w-3.5 text-emerald-600" /> : <ClipboardDocumentIcon className="h-3.5 w-3.5" />}
      {klaar ? 'Gekopieerd' : label}
    </button>
  );
}

function Cijfers({ dekking, lek }: { dekking: number; lek: number }) {
  const kleur = (goed: boolean) => (goed ? 'text-emerald-700' : 'text-amber-700');
  return (
    <div className="mt-2 flex gap-4 text-xs">
      <span>Dekking <strong className={kleur(dekking >= 0.95)}>{pct(dekking)}</strong></span>
      <span>Lek <strong className={kleur(lek <= 0.05)}>{pct(lek)}</strong></span>
    </div>
  );
}

function Plaatsen({ gemist, teVeel }: { gemist: string[]; teVeel: string[] }) {
  if (!gemist.length && !teVeel.length) return null;
  return (
    <div className="mt-1.5 space-y-0.5 text-[11px] text-slate-500">
      {gemist.length > 0 && <p>Mist vooral: {gemist.join(', ')}</p>}
      {teVeel.length > 0 && <p>Raakt ook: {teVeel.join(', ')}</p>}
    </div>
  );
}

export function MetaVoorstelPaneel({ voorstel, toonOpKaart, onToonOpKaart }: {
  voorstel: MetaVoorstel;
  toonOpKaart?: boolean;
  onToonOpKaart?: (aan: boolean) => void;
}) {
  const a = voorstel.postcodes;
  const b = voorstel.regios;
  const aantalA = a.nl.length + a.be.length;
  const regelsB = b.regios.length + b.spelden.length + b.uitsluiten.length;

  return (
    <div className="space-y-3">
      <p className="text-[11px] leading-relaxed text-slate-500">
        Gemeten aan de herkomst van {voorstel.basis.leads.toLocaleString('nl-NL')} leads van het afgelopen jaar
        ({voorstel.basis.leadsInGebied.toLocaleString('nl-NL')} uit dit gebied). <strong>Dekking</strong> = deel van de leads uit het gebied
        dat Meta bereikt; <strong>lek</strong> = deel van wat Meta bereikt dat buiten het gebied valt.
      </p>

      <div className="rounded-xl border border-slate-200 p-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-sm font-bold text-slate-900">A · Postcodes <span className="font-normal text-slate-500">(meest precies)</span></p>
            <p className="text-xs text-slate-500">{aantalA} postcodes{a.be.length ? ` (${a.nl.length} NL, ${a.be.length} BE)` : ''}</p>
          </div>
        </div>
        <Cijfers dekking={a.dekking} lek={a.lek} />
        <Plaatsen gemist={a.gemist} teVeel={a.teVeel} />
        <div className="mt-2 flex flex-wrap gap-1.5">
          {a.nl.length > 0 && <Kopieer tekst={a.nl.join('\n')} label={`Postcodes NL (${a.nl.length})`} />}
          {a.be.length > 0 && <Kopieer tekst={a.be.join('\n')} label={`Postcodes BE (${a.be.length})`} />}
        </div>
        <p className="mt-2 text-[11px] text-slate-500">
          In Meta: Locaties → <em>Meerdere locaties tegelijk toevoegen</em> → kies <em>Postcodes</em> en het land, plak de lijst.
        </p>
      </div>

      <div className="rounded-xl border border-slate-200 p-3">
        <div className="flex items-start justify-between gap-2">
          <div>
            <p className="text-sm font-bold text-slate-900">B · Regio&apos;s + spelden <span className="font-normal text-slate-500">(overzichtelijk)</span></p>
            <p className="text-xs text-slate-500">{regelsB} {regelsB === 1 ? 'regel' : 'regels'} in Meta</p>
          </div>
          {onToonOpKaart && (
            <label className="flex shrink-0 items-center gap-1.5 text-[11px] font-medium text-slate-600">
              <input type="checkbox" checked={!!toonOpKaart} onChange={e => onToonOpKaart(e.target.checked)} className="rounded border-slate-300" />
              Op kaart
            </label>
          )}
        </div>
        <Cijfers dekking={b.dekking} lek={b.lek} />
        <Plaatsen gemist={b.gemist} teVeel={b.teVeel} />
        <ul className="mt-2 space-y-1 text-xs text-slate-700">
          {b.regios.map(r => (
            <li key={r.token}>• Regio <strong>{r.naam}</strong>{r.metaNaam !== r.naam && <span className="text-slate-500"> (in Meta: {r.metaNaam})</span>}</li>
          ))}
          {b.spelden.map((s, i) => (
            <li key={`s${i}`}>• Speld bij <strong>{s.plaats}</strong> +{s.km} km <span className="font-mono text-[10px] text-slate-400">{s.lat.toFixed(4)}, {s.lng.toFixed(4)}</span></li>
          ))}
          {b.uitsluiten.map((s, i) => (
            <li key={`u${i}`} className="text-rose-700">• Uitsluiten: speld bij <strong>{s.plaats}</strong> +{s.km} km <span className="font-mono text-[10px] text-rose-400">{s.lat.toFixed(4)}, {s.lng.toFixed(4)}</span></li>
          ))}
        </ul>
        <div className="mt-2"><Kopieer tekst={regiosAlsTekst(b)} label="Kopieer instructie" /></div>
        <p className="mt-2 text-[11px] text-slate-500">
          Speld: in Meta via <em>Speld neerzetten</em> (of de coördinaten in het zoekveld plakken) en de straal instellen. Spelden kunnen tot 1 km
          klein, plaatsen pas vanaf 17 km; daarom spelden.
        </p>
      </div>

      <div className="rounded-xl bg-amber-50 p-3 text-[11px] leading-relaxed text-amber-900">
        <strong>Altijd:</strong> Advantage+ doelgroep <strong>uit</strong> (oorspronkelijke doelgroepopties), geen los land
        (&ldquo;Nederland&rdquo;) in de lijst laten staan, en één advertentieset per klantgebied.
      </div>
    </div>
  );
}
