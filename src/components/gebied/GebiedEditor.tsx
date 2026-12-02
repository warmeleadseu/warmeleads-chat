'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowPathIcon,
  ArrowUturnLeftIcon,
  ArrowUturnRightIcon,
  HandRaisedIcon,
  PencilIcon,
  XMarkIcon,
} from '@heroicons/react/24/outline';
import { adminFetch } from '@/lib/adminAuth';
import { gemeentenIn, gemeentenInVorm, maakVorm, stelSamenRuw, type Bouwsteen, type GebiedBron } from '@/lib/gebied/bron';
import { afstandKm, bboxVan, oppervlakteKm2, puntInGebied, puntInPolygoon, type MultiPolygoon, type Punt } from '@/lib/gebied/geometrie';
import { provincieLabel, provincieTokens } from '@/lib/gebied/kaartData';
import type { MetaVoorstel } from '@/lib/gebied/metaVoorstel';
import { GebiedKaart, type Gereedschap, type KaartCirkel } from './GebiedKaart';
import { MetaVoorstelPaneel } from './MetaVoorstelPaneel';
import { useKaart } from './useKaart';

/**
 * Doelgebied tekenen op de kaart (klantkaart → Targetgebieden → Tekenen).
 *
 * Werkt met "bouwstenen" (gemeenten, provincies, vormen, cirkels; erbij of
 * eraf). De kaart stelt ze direct samen; bij opslaan doet de server dat
 * opnieuw met dezelfde code, zodat wat je ziet is wat de verdeling gebruikt.
 */

type BestaandDoel = { target_type?: string | null; label?: string | null; lat?: number | null; lng?: number | null; radius_km?: number | null; provinces?: string[] | null; is_active?: boolean | null };

type Props = {
  customerId: string;
  klantNaam: string;
  /** Opgeslagen bouwstenen van het bestaande getekende gebied. */
  beginBron?: GebiedBron | null;
  beginMarge?: number;
  /** Actieve provincies/cirkels: startpunt als er nog niets getekend is. */
  bestaandeDoelen?: BestaandDoel[];
  onSluit: () => void;
  onOpgeslagen: () => void;
};

const NL_PROVINCIES = () => provincieTokens().filter(t => t.startsWith('NL:'));
const BE_PROVINCIES = () => provincieTokens().filter(t => t.startsWith('BE:'));

/** Bestaande provincies en cirkels omzetten naar bouwstenen. */
export function bronUitDoelen(doelen: BestaandDoel[]): GebiedBron {
  const erbij: Bouwsteen[] = [];
  for (const d of doelen) {
    if (d.is_active === false || d.target_type === 'gebied') continue;
    if (d.target_type === 'province') {
      for (const t of d.provinces ?? []) erbij.push({ soort: 'provincie', token: t });
    } else if (/heel\s+nederland/i.test(d.label ?? '')) {
      for (const t of NL_PROVINCIES()) erbij.push({ soort: 'provincie', token: t });
    } else if (/heel\s+belgi/i.test(d.label ?? '')) {
      for (const t of BE_PROVINCIES()) erbij.push({ soort: 'provincie', token: t });
    } else if (d.lat != null && d.lng != null && Number(d.radius_km) > 0) {
      erbij.push({ soort: 'cirkel', lat: d.lat, lng: d.lng, km: Number(d.radius_km) });
    }
  }
  return { versie: 1, erbij, eraf: [] };
}

const zelfde = (a: Bouwsteen, b: Bouwsteen) => JSON.stringify(a) === JSON.stringify(b);

const GEREEDSCHAP: { id: Gereedschap; label: string; uitleg: string }[] = [
  { id: 'gemeente', label: 'Gemeenten', uitleg: 'Klik of sleep over gemeenten om ze aan of uit te zetten' },
  { id: 'potlood', label: 'Potlood', uitleg: 'Teken vrij een gebied (muis ingedrukt houden)' },
  { id: 'lijn', label: 'Lijnen', uitleg: 'Klik punt voor punt; klik op het eerste punt om te sluiten' },
  { id: 'cirkel', label: 'Cirkel', uitleg: 'Klik op het midden en sleep naar de gewenste straal' },
  { id: 'hand', label: 'Schuiven', uitleg: 'Kaart verschuiven (zoomen met het muiswiel of + en −)' },
];

export function GebiedEditor({ customerId, klantNaam, beginBron, beginMarge = 3, bestaandeDoelen = [], onSluit, onOpgeslagen }: Props) {
  const { kaart, fout: kaartFout } = useKaart();
  const startBron = useMemo<GebiedBron>(
    () => (beginBron && beginBron.erbij?.length ? { versie: 1, erbij: beginBron.erbij, eraf: beginBron.eraf ?? [] } : bronUitDoelen(bestaandeDoelen)),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [],
  );
  const vanBestaand = !(beginBron && beginBron.erbij?.length) && startBron.erbij.length > 0;

  const [bron, setBron] = useState<GebiedBron>(startBron);
  const verleden = useRef<GebiedBron[]>([]);
  const toekomst = useRef<GebiedBron[]>([]);
  const laatsteStap = useRef(0);
  const [, ververs] = useState(0);

  const [gereedschap, setGereedschap] = useState<Gereedschap>('gemeente');
  const [gum, setGum] = useState(false);
  const [marge, setMarge] = useState(beginMarge);
  const [samen, setSamen] = useState<MultiPolygoon>([]);
  const [rekenen, setRekenen] = useState(false);
  const [leads, setLeads] = useState<{ branches: string[]; punten: [number, number, number][]; dagen: number } | null>(null);
  const [toonLeads, setToonLeads] = useState(true);
  const [voorstel, setVoorstel] = useState<MetaVoorstel | null>(null);
  const [voorstelBron, setVoorstelBron] = useState<string>('');
  const [voorstelLaden, setVoorstelLaden] = useState(false);
  const [voorstelFout, setVoorstelFout] = useState<string | null>(null);
  const [toonMeta, setToonMeta] = useState(false);
  const [opslaan, setOpslaan] = useState(false);
  const [melding, setMelding] = useState<{ soort: 'fout' | 'ok'; tekst: string } | null>(null);
  const [provKeuze, setProvKeuze] = useState('');
  const [migratieOk, setMigratieOk] = useState(true);

  useEffect(() => {
    adminFetch(`/api/admin/targets/gebied?customer_id=${customerId}`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => { if (d && d.migratie === false) setMigratieOk(false); })
      .catch(() => {});
  }, [customerId]);

  /* Wijzigen met geschiedenis. Snel achter elkaar (slepen over gemeenten) is één stap. */
  const wijzig = useCallback((f: (b: GebiedBron) => GebiedBron) => {
    setBron(oud => {
      const nieuw = f(oud);
      if (nieuw === oud) return oud;
      const nu = Date.now();
      if (nu - laatsteStap.current > 700) { verleden.current.push(oud); if (verleden.current.length > 100) verleden.current.shift(); }
      laatsteStap.current = nu;
      toekomst.current = [];
      return nieuw;
    });
  }, []);

  const ongedaan = useCallback(() => {
    const vorige = verleden.current.pop();
    if (!vorige) return;
    setBron(huidig => { toekomst.current.push(huidig); return vorige; });
    laatsteStap.current = 0;
    ververs(n => n + 1);
  }, []);
  const opnieuw = useCallback(() => {
    const volgende = toekomst.current.pop();
    if (!volgende) return;
    setBron(huidig => { verleden.current.push(huidig); return volgende; });
    laatsteStap.current = 0;
    ververs(n => n + 1);
  }, []);

  useEffect(() => {
    const toets = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      if (e.key.toLowerCase() === 'z' && !e.shiftKey) { e.preventDefault(); ongedaan(); }
      else if ((e.key.toLowerCase() === 'z' && e.shiftKey) || e.key.toLowerCase() === 'y') { e.preventDefault(); opnieuw(); }
    };
    window.addEventListener('keydown', toets);
    return () => window.removeEventListener('keydown', toets);
  }, [ongedaan, opnieuw]);

  /* Samenstellen (iets vertraagd, zodat slepen over gemeenten vloeiend blijft). */
  useEffect(() => {
    if (!kaart) return;
    setRekenen(true);
    const t = setTimeout(() => {
      setSamen(stelSamenRuw(bron, kaart));
      setRekenen(false);
    }, 120);
    return () => clearTimeout(t);
  }, [bron, kaart]);

  useEffect(() => {
    adminFetch('/api/admin/targets/leadpunten').then(r => (r.ok ? r.json() : null)).then(d => { if (d) setLeads(d); }).catch(() => {});
  }, []);

  const geo = useMemo(() => ({ type: 'MultiPolygon' as const, coordinates: samen }), [samen]);
  const opp = useMemo(() => Math.round(oppervlakteKm2(samen)), [samen]);
  const gemeenten = useMemo(() => (kaart && samen.length ? gemeentenIn(samen, kaart) : []), [kaart, samen]);
  const inGebied = useMemo(() => new Set(gemeenten.map(g => g.code)), [gemeenten]);
  const focus = useMemo(() => (startBron.erbij.length && kaart ? bboxVan(stelSamenRuw(startBron, kaart)) : null), [kaart, startBron]);

  const leadStats = useMemo(() => {
    if (!leads) return null;
    const perBranche = leads.branches.map(() => ({ binnen: 0, marge: 0 }));
    const punten: { lat: number; lng: number; binnen: boolean }[] = [];
    for (const [lat, lng, bi] of leads.punten) {
      const r = puntInGebied(lat, lng, geo, marge);
      if (r.binnen) { if (r.afstandKm === 0) perBranche[bi].binnen++; else perBranche[bi].marge++; }
      punten.push({ lat, lng, binnen: r.binnen });
    }
    const rijen = leads.branches.map((b, i) => ({ branche: b, ...perBranche[i] })).filter(r => r.binnen + r.marge > 0).sort((x, y) => y.binnen - x.binnen);
    return { rijen, punten };
  }, [leads, geo, marge]);

  /* --- Bewerkingen --- */
  const gedektDoorAnder = (code: string, b: GebiedBron): boolean => {
    const g = kaart?.perCode.get(code);
    if (!g) return false;
    const [x, y] = g.m;
    return b.erbij.some(s => {
      if (s.soort === 'provincie') return s.token === g.p;
      if (s.soort === 'cirkel') return afstandKm(s.lat, s.lng, y, x) <= s.km;
      if (s.soort === 'vorm') return puntInPolygoon(x, y, [s.ring]);
      return false;
    });
  };

  const opGemeenten = (codes: string[], actie: 'erbij' | 'eraf') => {
    wijzig(b => {
      let erbij = b.erbij, eraf = b.eraf;
      for (const code of codes) {
        const steen: Bouwsteen = { soort: 'gemeente', code };
        if (actie === 'erbij') {
          /* Uit de gum halen; ligt hij dan nog niet in een provincie, vorm of cirkel, dan los erbij. */
          eraf = eraf.filter(s => !zelfde(s, steen));
          if (!erbij.some(s => zelfde(s, steen)) && !gedektDoorAnder(code, { versie: 1, erbij, eraf })) erbij = [...erbij, steen];
        } else {
          erbij = erbij.filter(s => !zelfde(s, steen));
          if (gedektDoorAnder(code, { ...b, erbij }) && !eraf.some(s => zelfde(s, steen))) eraf = [...eraf, steen];
        }
      }
      return erbij === b.erbij && eraf === b.eraf ? b : { versie: 1, erbij, eraf };
    });
  };

  const opVorm = (ring: Punt[]) => {
    const vorm = maakVorm(ring);
    if (!vorm) return;
    wijzig(b => (gum ? { ...b, eraf: [...b.eraf, { soort: 'vorm', ring: vorm }] } : { ...b, erbij: [...b.erbij, { soort: 'vorm', ring: vorm }] }));
  };

  const opCirkel = (c: { lat: number; lng: number; km: number }) => {
    const steen: Bouwsteen = { soort: 'cirkel', lat: Math.round(c.lat * 1e5) / 1e5, lng: Math.round(c.lng * 1e5) / 1e5, km: c.km };
    wijzig(b => (gum ? { ...b, eraf: [...b.eraf, steen] } : { ...b, erbij: [...b.erbij, steen] }));
  };

  const voegProvincieToe = (token: string) => {
    if (!token) return;
    const steen: Bouwsteen = { soort: 'provincie', token };
    wijzig(b => (gum
      ? { ...b, erbij: b.erbij.filter(s => !zelfde(s, steen)), eraf: b.eraf.some(s => zelfde(s, steen)) ? b.eraf : [...b.eraf, steen] }
      : { ...b, eraf: b.eraf.filter(s => !zelfde(s, steen)), erbij: b.erbij.some(s => zelfde(s, steen)) ? b.erbij : [...b.erbij, steen] }));
    setProvKeuze('');
  };

  const vrijeVormen = bron.erbij.concat(bron.eraf).filter(s => s.soort === 'vorm' || s.soort === 'cirkel').length;
  const naarGemeenten = () => {
    if (!kaart) return;
    const omzetten = (lijst: Bouwsteen[]): Bouwsteen[] => {
      const blijft = lijst.filter(s => s.soort !== 'vorm' && s.soort !== 'cirkel');
      const vrij = lijst.filter(s => s.soort === 'vorm' || s.soort === 'cirkel');
      if (vrij.length === 0) return lijst;
      const vlak = stelSamenRuw({ versie: 1, erbij: vrij, eraf: [] }, kaart);
      const codes = new Set(blijft.filter(s => s.soort === 'gemeente').map(s => (s as { code: string }).code));
      const extra = gemeentenInVorm(vlak, kaart).filter(c => !codes.has(c)).map(code => ({ soort: 'gemeente' as const, code }));
      return [...blijft, ...extra];
    };
    wijzig(b => ({ versie: 1, erbij: omzetten(b.erbij), eraf: omzetten(b.eraf) }));
  };

  /* --- Meta-voorstel --- */
  const bronSleutel = JSON.stringify(bron);
  const berekenVoorstel = async () => {
    setVoorstelLaden(true);
    setVoorstelFout(null);
    try {
      const res = await adminFetch('/api/admin/targets/meta-voorstel', { method: 'POST', body: JSON.stringify({ customer_id: customerId, bron }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Voorstel berekenen mislukt');
      setVoorstel(d as MetaVoorstel);
      setVoorstelBron(bronSleutel);
    } catch (e) {
      setVoorstelFout((e as Error).message);
    } finally {
      setVoorstelLaden(false);
    }
  };
  const voorstelVerouderd = !!voorstel && voorstelBron !== bronSleutel;

  const metaCirkels: KaartCirkel[] = toonMeta && voorstel && !voorstelVerouderd
    ? [...voorstel.regios.spelden.map(s => ({ ...s, soort: 'speld' as const })), ...voorstel.regios.uitsluiten.map(s => ({ ...s, soort: 'uitsluiten' as const }))]
    : [];

  /* --- Opslaan --- */
  const bewaar = async () => {
    setOpslaan(true);
    setMelding(null);
    try {
      const res = await adminFetch('/api/admin/targets/gebied', { method: 'PUT', body: JSON.stringify({ customer_id: customerId, bron, marge_km: marge }) });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Opslaan mislukt');
      onOpgeslagen();
    } catch (e) {
      setMelding({ soort: 'fout', tekst: (e as Error).message });
    } finally {
      setOpslaan(false);
    }
  };

  const uitleg = GEREEDSCHAP.find(g => g.id === gereedschap)?.uitleg;
  const leeg = bron.erbij.length === 0;

  return (
    <div className="fixed inset-0 z-[80] flex flex-col bg-white" role="dialog" aria-modal="true" aria-label="Doelgebied tekenen">
      <div className="flex items-center justify-between gap-3 border-b border-slate-200 px-4 py-3">
        <div className="min-w-0">
          <h2 className="truncate text-base font-bold text-slate-900">Doelgebied tekenen</h2>
          <p className="truncate text-xs text-slate-500">{klantNaam}</p>
        </div>
        <button type="button" onClick={onSluit} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100" aria-label="Sluiten"><XMarkIcon className="h-5 w-5" /></button>
      </div>

      <div className="grid min-h-0 flex-1 grid-cols-1 lg:grid-cols-[1fr_380px]">
        {/* Kaart */}
        <div className="flex min-h-0 flex-col gap-2 p-3">
          <div className="flex flex-wrap items-center gap-1.5">
            {GEREEDSCHAP.map(g => (
              <button
                key={g.id}
                type="button"
                onClick={() => setGereedschap(g.id)}
                className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${gereedschap === g.id ? 'border-brand-purple bg-brand-purple text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-brand-purple/50'}`}
              >
                {g.id === 'hand' ? <HandRaisedIcon className="h-3.5 w-3.5" /> : g.id === 'potlood' ? <PencilIcon className="h-3.5 w-3.5" /> : null}
                {g.label}
              </button>
            ))}
            <span className="mx-1 h-5 w-px bg-slate-200" />
            <button
              type="button"
              onClick={() => setGum(v => !v)}
              className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition ${gum ? 'border-rose-500 bg-rose-500 text-white' : 'border-slate-200 bg-white text-slate-600 hover:border-rose-300'}`}
              title="Alles wat je tekent haalt nu stukken weg (uitsluiten)"
            >
              Gum {gum ? 'aan' : 'uit'}
            </button>
            <select
              value={provKeuze}
              onChange={e => voegProvincieToe(e.target.value)}
              className="rounded-lg border border-slate-200 bg-white px-2 py-1.5 text-xs font-semibold text-slate-600"
              aria-label={gum ? 'Provincie weghalen' : 'Provincie toevoegen'}
            >
              <option value="">{gum ? '− Provincie weghalen' : '+ Hele provincie'}</option>
              <optgroup label="Nederland">{NL_PROVINCIES().map(t => <option key={t} value={t}>{provincieLabel(t)}</option>)}</optgroup>
              <optgroup label="België">{BE_PROVINCIES().map(t => <option key={t} value={t}>{provincieLabel(t)}</option>)}</optgroup>
            </select>
            <span className="mx-1 h-5 w-px bg-slate-200" />
            <button type="button" onClick={ongedaan} disabled={verleden.current.length === 0} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-30" title="Ongedaan maken (Ctrl+Z)"><ArrowUturnLeftIcon className="h-4 w-4" /></button>
            <button type="button" onClick={opnieuw} disabled={toekomst.current.length === 0} className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100 disabled:opacity-30" title="Opnieuw (Ctrl+Y)"><ArrowUturnRightIcon className="h-4 w-4" /></button>
            {vrijeVormen > 0 && (
              <button type="button" onClick={naarGemeenten} disabled={!kaart} className="rounded-lg border border-emerald-300 bg-emerald-50 px-2.5 py-1.5 text-xs font-semibold text-emerald-800 hover:bg-emerald-100" title="Vrije vormen en cirkels omzetten naar de gemeenten die er voor minstens de helft in liggen">
                Maak er gemeenten van
              </button>
            )}
            <button type="button" onClick={() => wijzig(() => ({ versie: 1, erbij: [], eraf: [] }))} disabled={leeg && bron.eraf.length === 0} className="rounded-lg px-2 py-1.5 text-xs font-medium text-slate-500 hover:bg-slate-100 disabled:opacity-30">Alles wissen</button>
          </div>
          <p className="text-[11px] text-slate-500">{gum ? <span className="font-semibold text-rose-600">Gum: </span> : null}{uitleg}</p>

          {kaartFout ? (
            <div className="flex flex-1 items-center justify-center rounded-xl border border-rose-200 bg-rose-50 text-sm text-rose-700">{kaartFout}</div>
          ) : !kaart ? (
            <div className="flex flex-1 items-center justify-center rounded-xl border border-slate-200 bg-slate-50 text-sm text-slate-500"><ArrowPathIcon className="mr-2 h-4 w-4 animate-spin" />Kaart laden…</div>
          ) : (
            <GebiedKaart
              kaart={kaart}
              gebied={samen}
              cirkels={metaCirkels}
              regios={toonMeta && voorstel && !voorstelVerouderd ? voorstel.regios.regios.map(r => r.token) : []}
              leads={toonLeads ? leadStats?.punten : undefined}
              gereedschap={gereedschap}
              gum={gum}
              gemeenteInGebied={code => inGebied.has(code)}
              onGemeenten={opGemeenten}
              onVorm={opVorm}
              onCirkel={opCirkel}
              focus={focus}
              className="min-h-[50dvh] flex-1"
            />
          )}
        </div>

        {/* Zijpaneel */}
        <div className="flex min-h-0 flex-col border-t border-slate-200 lg:border-l lg:border-t-0">
          <div className="flex-1 space-y-4 overflow-y-auto p-4">
            {!migratieOk && (
              <p className="rounded-lg bg-amber-50 p-2.5 text-xs text-amber-900">
                Opslaan kan nog niet: de database-aanpassing (migratie 206) moet eerst worden uitgevoerd. Tekenen en het Meta-voorstel werken al wel.
              </p>
            )}
            {vanBestaand && (
              <p className="rounded-lg bg-sky-50 p-2.5 text-xs text-sky-900">
                De huidige provincies en cirkels van deze klant staan er als startpunt in. Teken erbij, gum weg wat er niet bij hoort.
              </p>
            )}

            <section>
              <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">Gebied</h3>
              {leeg ? (
                <p className="mt-1 text-sm text-slate-500">Nog niets getekend. Klik op gemeenten of teken met het potlood.</p>
              ) : (
                <div className="mt-1 text-sm text-slate-800">
                  <p><strong>{gemeenten.length}</strong> {gemeenten.length === 1 ? 'gemeente' : 'gemeenten'} · ≈ {opp.toLocaleString('nl-NL')} km² {rekenen && <ArrowPathIcon className="ml-1 inline h-3.5 w-3.5 animate-spin text-slate-400" />}</p>
                  {gemeenten.length > 0 && (
                    <details className="mt-1">
                      <summary className="cursor-pointer text-xs text-slate-500">Toon gemeenten</summary>
                      <p className="mt-1 max-h-32 overflow-y-auto text-xs leading-relaxed text-slate-600">{gemeenten.map(g => g.naam).sort((a, b) => a.localeCompare(b, 'nl')).join(', ')}</p>
                    </details>
                  )}
                </div>
              )}
              <label className="mt-3 flex items-center gap-2 text-xs text-slate-600">
                Marge
                <input type="number" min={0} max={100} value={marge} onChange={e => setMarge(Math.max(0, Math.min(100, Math.round(Number(e.target.value) || 0))))} className="w-16 rounded-lg border border-slate-200 px-2 py-1 text-sm" />
                km buiten de rand telt ook mee
              </label>
            </section>

            <section>
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">Leads afgelopen {leads?.dagen ?? 90} dagen</h3>
                <label className="flex items-center gap-1 text-[11px] text-slate-500">
                  <input type="checkbox" checked={toonLeads} onChange={e => setToonLeads(e.target.checked)} className="rounded border-slate-300" /> op kaart
                </label>
              </div>
              {!leadStats ? (
                <p className="mt-1 text-xs text-slate-400">Laden…</p>
              ) : leadStats.rijen.length === 0 ? (
                <p className="mt-1 text-xs text-slate-500">Geen leads in dit gebied.</p>
              ) : (
                <table className="mt-1 w-full text-xs">
                  <tbody>
                    {leadStats.rijen.map(r => (
                      <tr key={r.branche} className="border-b border-slate-100 last:border-0">
                        <td className="py-1 capitalize text-slate-700">{r.branche.replace(/_/g, ' ')}</td>
                        <td className="py-1 text-right font-semibold tabular-nums text-slate-900">{r.binnen}</td>
                        <td className="py-1 pl-2 text-right tabular-nums text-slate-400">{r.marge > 0 ? `+${r.marge} marge` : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </section>

            <section>
              <div className="flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wide text-slate-400">Zo zet je dit in Meta</h3>
                <button type="button" onClick={berekenVoorstel} disabled={leeg || voorstelLaden} className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-semibold text-slate-700 hover:border-brand-purple hover:text-brand-purple disabled:opacity-40">
                  {voorstelLaden ? 'Rekenen…' : voorstel ? 'Opnieuw berekenen' : 'Bereken'}
                </button>
              </div>
              {voorstelFout && <p className="mt-1 text-xs text-rose-600">{voorstelFout}</p>}
              {voorstelVerouderd && <p className="mt-1 text-xs text-amber-700">Het gebied is gewijzigd; bereken opnieuw.</p>}
              {voorstel && <div className={`mt-2 ${voorstelVerouderd ? 'opacity-50' : ''}`}><MetaVoorstelPaneel voorstel={voorstel} toonOpKaart={toonMeta} onToonOpKaart={setToonMeta} /></div>}
              {!voorstel && !voorstelLaden && <p className="mt-1 text-xs text-slate-500">Rekent uit welke postcodes of regio&apos;s en spelden het gebied het best benaderen.</p>}
            </section>
          </div>

          <div className="border-t border-slate-200 bg-slate-50 p-4">
            {melding && <p className={`mb-2 text-xs ${melding.soort === 'fout' ? 'text-rose-600' : 'text-emerald-700'}`}>{melding.tekst}</p>}
            <p className="mb-2 text-[11px] text-slate-500">Bij opslaan bepaalt de tekening het gebied van deze klant. Losse provincies en cirkels gaan uit (en komen terug als je later teruggaat naar provincies &amp; cirkels).</p>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={onSluit} className="rounded-lg px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100">Annuleren</button>
              <button type="button" onClick={bewaar} disabled={leeg || opslaan || rekenen || !migratieOk} className="rounded-lg bg-brand-purple px-4 py-2 text-sm font-semibold text-white hover:opacity-90 disabled:opacity-40">
                {opslaan ? 'Opslaan…' : 'Opslaan als doelgebied'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
