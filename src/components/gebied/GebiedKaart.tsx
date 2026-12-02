'use client';

import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { BBox, MultiPolygoon, Punt } from '@/lib/gebied/geometrie';
import { bboxVan } from '@/lib/gebied/geometrie';
import { provincieVlak, type KaartIndex } from '@/lib/gebied/kaartData';
import { provincieTokens } from '@/lib/gebied/kaartData';

/**
 * Kaart van Nederland en België als SVG, met de gemeentegrenzen. Zonder
 * kaartdienst of sleutel: de grenzen komen uit /api/kaart/gemeenten.
 *
 * Zonder `gereedschap` is de kaart alleen om te bekijken (zoomen en schuiven).
 */

export type Gereedschap = 'gemeente' | 'potlood' | 'lijn' | 'cirkel' | 'hand';

export type KaartCirkel = { lat: number; lng: number; km: number; soort: 'speld' | 'uitsluiten' | 'doel' };

type Props = {
  kaart: KaartIndex;
  gebied: MultiPolygoon;
  /** Extra lagen, bijv. het Meta-voorstel of de bestaande cirkels. */
  cirkels?: KaartCirkel[];
  regios?: string[];
  leads?: { lat: number; lng: number; binnen: boolean }[];
  gereedschap?: Gereedschap;
  /** Gummen: alles wat je tekent gaat eraf. */
  gum?: boolean;
  gemeenteInGebied?: (code: string) => boolean;
  onGemeenten?: (codes: string[], actie: 'erbij' | 'eraf') => void;
  onVorm?: (ring: Punt[]) => void;
  onCirkel?: (c: { lat: number; lng: number; km: number }) => void;
  className?: string;
  /** Hierop inzoomen bij openen (anders heel NL + BE). */
  focus?: BBox | null;
};

/* Projectie: lengtegraad samengedrukt met cos(52°), 100 eenheden per breedtegraad. */
const K = 100;
const COS = Math.cos((52 * Math.PI) / 180);
const LNG0 = 2.4;
const LAT0 = 53.7;
const px = (lng: number) => (lng - LNG0) * COS * K;
const py = (lat: number) => (LAT0 - lat) * K;
const naarLngLat = (x: number, y: number): Punt => [x / (COS * K) + LNG0, LAT0 - y / K];

const HEEL: View = { x: 0, y: 5, w: 305, h: 430 };
type View = { x: number; y: number; w: number; h: number };

function padVan(mp: MultiPolygoon): string {
  let d = '';
  for (const poly of mp) for (const ring of poly) {
    ring.forEach(([lng, lat], i) => { d += `${i ? 'L' : 'M'}${px(lng).toFixed(2)} ${py(lat).toFixed(2)}`; });
    d += 'Z';
  }
  return d;
}

const STEDEN: [string, number, number][] = [
  ['Amsterdam', 52.37, 4.9], ['Rotterdam', 51.92, 4.48], ['Den Haag', 52.08, 4.31], ['Utrecht', 52.09, 5.12],
  ['Eindhoven', 51.44, 5.48], ['Groningen', 53.22, 6.57], ['Tilburg', 51.56, 5.09], ['Breda', 51.59, 4.78],
  ['Nijmegen', 51.84, 5.86], ['Arnhem', 51.98, 5.91], ['Zwolle', 52.52, 6.09], ['Enschede', 52.22, 6.89],
  ['Maastricht', 50.85, 5.69], ['Den Bosch', 51.69, 5.3], ['Leeuwarden', 53.2, 5.8], ['Middelburg', 51.5, 3.61],
  ['Venlo', 51.37, 6.17], ['Apeldoorn', 52.21, 5.97], ['Alkmaar', 52.63, 4.75], ['Lelystad', 52.52, 5.47],
  ['Antwerpen', 51.22, 4.4], ['Gent', 51.05, 3.72], ['Brussel', 50.85, 4.35], ['Brugge', 51.21, 3.22],
  ['Hasselt', 50.93, 5.34], ['Leuven', 50.88, 4.7], ['Luik', 50.63, 5.57], ['Namen', 50.47, 4.87], ['Charleroi', 50.41, 4.44],
];

const Gemeenten = memo(function Gemeenten({ kaart }: { kaart: KaartIndex }) {
  const paden = useMemo(() => kaart.gemeenten.map(g => ({ c: g.c, n: g.n, d: padVan(g.g) })), [kaart]);
  return (
    <g>
      {paden.map(p => (
        <path key={p.c} d={p.d} data-code={p.c} className="fill-slate-200 stroke-white transition-colors hover:fill-slate-300" strokeWidth={0.6} vectorEffect="non-scaling-stroke" fillRule="evenodd">
          <title>{p.n}</title>
        </path>
      ))}
    </g>
  );
});

const Provinciegrenzen = memo(function Provinciegrenzen() {
  const d = useMemo(() => provincieTokens().map(t => padVan(provincieVlak(t) ?? [])).join(''), []);
  return <path d={d} fill="none" className="stroke-slate-400" strokeWidth={1} vectorEffect="non-scaling-stroke" pointerEvents="none" />;
});

export function GebiedKaart({
  kaart, gebied, cirkels = [], regios = [], leads, gereedschap, gum = false,
  gemeenteInGebied, onGemeenten, onVorm, onCirkel, className, focus,
}: Props) {
  const svgRef = useRef<SVGSVGElement | null>(null);
  const [view, setView] = useState<View>(HEEL);
  const [lijn, setLijnState] = useState<Punt[]>([]);
  const setLijn = useCallback((l: Punt[]) => { lijnRef.current = l; setLijnState(l); }, []);
  const sluitLijn = useCallback(() => {
    const l = lijnRef.current;
    setLijn([]);
    if (l.length >= 3) onVorm?.(l);
  }, [onVorm, setLijn]);
  const [cirkelConcept, setCirkelConceptState] = useState<{ lat: number; lng: number; km: number } | null>(null);
  /* Refs naast de state, zodat we bij loslaten de callbacks van de ouder buiten een state-updater aanroepen. */
  const cirkelRef = useRef<{ lat: number; lng: number; km: number } | null>(null);
  const setCirkelConcept = (c: { lat: number; lng: number; km: number } | null) => { cirkelRef.current = c; setCirkelConceptState(c); };
  const lijnRef = useRef<Punt[]>([]);
  const bezig = useRef<null | { soort: 'gemeente'; actie: 'erbij' | 'eraf'; gezien: Set<string> } | { soort: 'potlood'; punten: Punt[] } | { soort: 'cirkel'; midden: Punt } | { soort: 'schuif'; x: number; y: number; view: View }>(null);
  const [potlood, setPotlood] = useState<Punt[]>([]);

  /* Inzoomen op het gebied bij openen. */
  const focusSleutel = focus ? focus.join(',') : '';
  useEffect(() => {
    if (!focus || !Number.isFinite(focus[0])) { setView(HEEL); return; }
    const [a, b, c, d] = focus;
    const x0 = px(a), x1 = px(c), y0 = py(d), y1 = py(b);
    const w = Math.max(30, (x1 - x0) * 1.3), h = Math.max(30, (y1 - y0) * 1.3);
    setView({ x: (x0 + x1) / 2 - w / 2, y: (y0 + y1) / 2 - h / 2, w, h });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusSleutel]);

  const svgPunt = useCallback((clientX: number, clientY: number): [number, number] | null => {
    const svg = svgRef.current;
    const ctm = svg?.getScreenCTM();
    if (!svg || !ctm) return null;
    const p = svg.createSVGPoint();
    p.x = clientX; p.y = clientY;
    const q = p.matrixTransform(ctm.inverse());
    return [q.x, q.y];
  }, []);

  const zoom = useCallback((factor: number, rond?: [number, number]) => {
    setView(v => {
      const cx = rond ? rond[0] : v.x + v.w / 2, cy = rond ? rond[1] : v.y + v.h / 2;
      const w = Math.min(HEEL.w * 1.5, Math.max(4, v.w * factor)), f = w / v.w, h = v.h * f;
      return { x: cx - (cx - v.x) * f, y: cy - (cy - v.y) * f, w, h };
    });
  }, []);

  /* Wiel: zoomen rond de muis (passive: false om de pagina niet te laten scrollen). */
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const opWiel = (e: WheelEvent) => {
      e.preventDefault();
      const p = svgPunt(e.clientX, e.clientY);
      zoom(e.deltaY > 0 ? 1.2 : 1 / 1.2, p ?? undefined);
    };
    svg.addEventListener('wheel', opWiel, { passive: false });
    return () => svg.removeEventListener('wheel', opWiel);
  }, [svgPunt, zoom]);

  const codeOnder = (e: React.PointerEvent): string | null => {
    const el = document.elementFromPoint(e.clientX, e.clientY);
    return el instanceof SVGPathElement ? el.getAttribute('data-code') : null;
  };

  const schuiven = !gereedschap || gereedschap === 'hand';

  const opDown = (e: React.PointerEvent<SVGSVGElement>) => {
    const p = svgPunt(e.clientX, e.clientY);
    if (!p) return;
    if (schuiven || e.button === 1) {
      bezig.current = { soort: 'schuif', x: e.clientX, y: e.clientY, view };
      (e.target as Element).setPointerCapture?.(e.pointerId);
      return;
    }
    if (e.button !== 0) return;
    if (gereedschap === 'gemeente') {
      const code = codeOnder(e);
      if (!code) return;
      const actie = gum ? 'eraf' : gemeenteInGebied?.(code) ? 'eraf' : 'erbij';
      bezig.current = { soort: 'gemeente', actie, gezien: new Set([code]) };
      onGemeenten?.([code], actie);
    } else if (gereedschap === 'potlood') {
      const ll = naarLngLat(p[0], p[1]);
      bezig.current = { soort: 'potlood', punten: [ll] };
      setPotlood([ll]);
      (e.target as Element).setPointerCapture?.(e.pointerId);
    } else if (gereedschap === 'cirkel') {
      const ll = naarLngLat(p[0], p[1]);
      bezig.current = { soort: 'cirkel', midden: ll };
      setCirkelConcept({ lat: ll[1], lng: ll[0], km: 0 });
      (e.target as Element).setPointerCapture?.(e.pointerId);
    } else if (gereedschap === 'lijn') {
      const ll = naarLngLat(p[0], p[1]);
      const l = lijnRef.current;
      /* Klik bij het eerste punt: vorm sluiten. */
      if (l.length >= 3 && Math.hypot(px(l[0][0]) - p[0], py(l[0][1]) - p[1]) < view.w / 60) sluitLijn();
      else setLijn([...l, ll]);
    }
  };

  const opMove = (e: React.PointerEvent<SVGSVGElement>) => {
    const b = bezig.current;
    if (!b) return;
    if (b.soort === 'schuif') {
      const svg = svgRef.current;
      const ctm = svg?.getScreenCTM();
      if (!ctm) return;
      const dx = (e.clientX - b.x) / ctm.a, dy = (e.clientY - b.y) / ctm.d;
      setView({ ...b.view, x: b.view.x - dx, y: b.view.y - dy });
      return;
    }
    const p = svgPunt(e.clientX, e.clientY);
    if (!p) return;
    if (b.soort === 'gemeente') {
      const code = codeOnder(e);
      if (code && !b.gezien.has(code)) { b.gezien.add(code); onGemeenten?.([code], b.actie); }
    } else if (b.soort === 'potlood') {
      const ll = naarLngLat(p[0], p[1]);
      const laatste = b.punten[b.punten.length - 1];
      if (Math.hypot(px(laatste[0]) - p[0], py(laatste[1]) - p[1]) > view.w / 400) {
        b.punten.push(ll);
        setPotlood([...b.punten]);
      }
    } else if (b.soort === 'cirkel') {
      const [lng, lat] = naarLngLat(p[0], p[1]);
      const km = Math.round(Math.hypot((lng - b.midden[0]) * 111.32 * Math.cos((b.midden[1] * Math.PI) / 180), (lat - b.midden[1]) * 110.574));
      setCirkelConcept({ lat: b.midden[1], lng: b.midden[0], km });
    }
  };

  const opUp = () => {
    const b = bezig.current;
    bezig.current = null;
    if (!b) return;
    if (b.soort === 'potlood') {
      if (b.punten.length >= 3) onVorm?.(b.punten);
      setPotlood([]);
    } else if (b.soort === 'cirkel') {
      const c = cirkelRef.current;
      setCirkelConcept(null);
      if (c && c.km >= 1) onCirkel?.(c);
    }
  };

  /* Lijngereedschap: Esc annuleert, Backspace haalt het laatste punt weg, Enter sluit. */
  useEffect(() => {
    if (gereedschap !== 'lijn') { setLijn([]); return; }
    const toets = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setLijn([]);
      else if (e.key === 'Backspace') setLijn(lijnRef.current.slice(0, -1));
      else if (e.key === 'Enter') sluitLijn();
    };
    window.addEventListener('keydown', toets);
    return () => window.removeEventListener('keydown', toets);
  }, [gereedschap, setLijn, sluitLijn]);

  const gebiedPad = useMemo(() => padVan(gebied), [gebied]);
  const regioPad = useMemo(() => regios.map(t => padVan(provincieVlak(t) ?? [])).join(''), [regios]);
  const stip = view.w / 260;
  const leadPaden = useMemo(() => {
    if (!leads?.length) return null;
    let binnen = '', buiten = '';
    for (const l of leads) {
      const s = `M${(px(l.lng) - stip / 2).toFixed(2)} ${(py(l.lat) - stip / 2).toFixed(2)}h${stip.toFixed(2)}v${stip.toFixed(2)}h${(-stip).toFixed(2)}Z`;
      if (l.binnen) binnen += s; else buiten += s;
    }
    return { binnen, buiten };
  }, [leads, stip]);

  const cirkelR = (c: { lat: number; km: number }) => ({ rx: (c.km / (111.32 * Math.cos((c.lat * Math.PI) / 180))) * COS * K, ry: (c.km / 110.574) * K });
  const tekst = view.w / 55;

  const cursor = schuiven ? 'cursor-grab active:cursor-grabbing' : gereedschap === 'gemeente' ? 'cursor-pointer' : 'cursor-crosshair';

  return (
    <div className={`relative overflow-hidden rounded-xl border border-slate-200 bg-sky-50 ${className ?? ''}`}>
      <svg
        ref={svgRef}
        viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`}
        preserveAspectRatio="xMidYMid meet"
        className={`h-full w-full touch-none select-none ${cursor}`}
        onPointerDown={opDown}
        onPointerMove={opMove}
        onPointerUp={opUp}
        onPointerLeave={() => { if (bezig.current?.soort === 'gemeente') bezig.current = null; }}
        onDoubleClick={() => { if (gereedschap === 'lijn') sluitLijn(); }}
        role="img"
        aria-label="Kaart van Nederland en België"
      >
        <Gemeenten kaart={kaart} />
        <Provinciegrenzen />
        {gebiedPad && (
          <path d={gebiedPad} fillRule="evenodd" className="fill-emerald-500/40 stroke-emerald-700" strokeWidth={1.6} vectorEffect="non-scaling-stroke" pointerEvents="none" />
        )}
        {regioPad && <path d={regioPad} fill="none" className="stroke-sky-600" strokeWidth={2} strokeDasharray="6 4" vectorEffect="non-scaling-stroke" pointerEvents="none" />}
        {cirkels.map((c, i) => {
          const r = cirkelR(c);
          const kleur = c.soort === 'uitsluiten' ? 'stroke-rose-600 fill-rose-500/10' : c.soort === 'speld' ? 'stroke-sky-600 fill-sky-500/10' : 'stroke-slate-500 fill-transparent';
          return <ellipse key={i} cx={px(c.lng)} cy={py(c.lat)} rx={r.rx} ry={r.ry} className={kleur} strokeWidth={1.5} strokeDasharray={c.soort === 'doel' ? undefined : '5 3'} vectorEffect="non-scaling-stroke" pointerEvents="none" />;
        })}
        {leadPaden && (
          <g pointerEvents="none">
            <path d={leadPaden.buiten} className="fill-slate-500/70" />
            <path d={leadPaden.binnen} className="fill-emerald-800" />
          </g>
        )}
        {STEDEN.filter(([, lat, lng]) => px(lng) > view.x && px(lng) < view.x + view.w && py(lat) > view.y && py(lat) < view.y + view.h).map(([n, lat, lng]) => (
          <g key={n} pointerEvents="none">
            <circle cx={px(lng)} cy={py(lat)} r={tekst / 5} className="fill-slate-700" />
            <text x={px(lng) + tekst / 3} y={py(lat) - tekst / 4} fontSize={tekst} className="fill-slate-700 font-semibold" style={{ paintOrder: 'stroke', stroke: 'white', strokeWidth: tekst / 4 }}>{n}</text>
          </g>
        ))}
        {potlood.length > 1 && (
          <polyline points={potlood.map(([lng, lat]) => `${px(lng)},${py(lat)}`).join(' ')} fill="none" className={gum ? 'stroke-rose-600' : 'stroke-emerald-700'} strokeWidth={2.5} vectorEffect="non-scaling-stroke" pointerEvents="none" />
        )}
        {lijn.length > 0 && (
          <g pointerEvents="none">
            <polyline points={lijn.map(([lng, lat]) => `${px(lng)},${py(lat)}`).join(' ')} fill="none" className={gum ? 'stroke-rose-600' : 'stroke-emerald-700'} strokeWidth={2} vectorEffect="non-scaling-stroke" />
            {lijn.map(([lng, lat], i) => <circle key={i} cx={px(lng)} cy={py(lat)} r={view.w / 250} className={i === 0 ? 'fill-amber-500' : 'fill-emerald-700'} />)}
          </g>
        )}
        {cirkelConcept && cirkelConcept.km > 0 && (
          <ellipse cx={px(cirkelConcept.lng)} cy={py(cirkelConcept.lat)} {...cirkelR(cirkelConcept)} className={gum ? 'fill-rose-500/20 stroke-rose-600' : 'fill-emerald-500/20 stroke-emerald-700'} strokeWidth={2} vectorEffect="non-scaling-stroke" pointerEvents="none" />
        )}
      </svg>

      <div className="absolute right-2 top-2 flex flex-col overflow-hidden rounded-lg border border-slate-200 bg-white shadow-sm">
        <button type="button" onClick={() => zoom(1 / 1.5)} className="px-2.5 py-1.5 text-lg font-bold leading-none text-slate-600 hover:bg-slate-50" aria-label="Inzoomen">+</button>
        <button type="button" onClick={() => zoom(1.5)} className="border-t border-slate-100 px-2.5 py-1.5 text-lg font-bold leading-none text-slate-600 hover:bg-slate-50" aria-label="Uitzoomen">−</button>
        <button
          type="button"
          onClick={() => {
            const b = gebied.length ? bboxVan(gebied) : null;
            if (!b) { setView(HEEL); return; }
            const w = Math.max(30, (px(b[2]) - px(b[0])) * 1.3), h = Math.max(30, (py(b[1]) - py(b[3])) * 1.3);
            setView({ x: (px(b[0]) + px(b[2])) / 2 - w / 2, y: (py(b[3]) + py(b[1])) / 2 - h / 2, w, h });
          }}
          className="border-t border-slate-100 px-2 py-1.5 text-[10px] font-semibold text-slate-600 hover:bg-slate-50"
          title="Naar het gebied"
        >
          ⌖
        </button>
      </div>
      {cirkelConcept && cirkelConcept.km > 0 && (
        <div className="pointer-events-none absolute left-2 top-2 rounded-md bg-white/90 px-2 py-1 text-xs font-semibold text-slate-700 shadow">{cirkelConcept.km} km</div>
      )}
      {gereedschap === 'lijn' && lijn.length > 0 && (
        <div className="pointer-events-none absolute bottom-2 left-2 rounded-md bg-white/90 px-2 py-1 text-[11px] text-slate-600 shadow">
          Klik op het eerste punt, dubbelklik of Enter om te sluiten · Backspace = punt terug · Esc = stoppen
        </div>
      )}
    </div>
  );
}
