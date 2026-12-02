import polygonClipping from 'polygon-clipping';
import {
  cirkelRing,
  oppervlakteKm2,
  puntInMulti,
  vereenvoudigLijn,
  vereenvoudigMulti,
  aantalPunten,
  type MultiPolygoon,
  type Punt,
  type GebiedGeometrie,
} from './geometrie';
import type { KaartIndex } from './kaartData';

/**
 * Een getekend doelgebied wordt bewaard als "bouwstenen" (wat er getekend is)
 * én als samengestelde geometrie (waar de verdeling op rekent). De bouwstenen
 * zijn nodig om later verder te tekenen; de geometrie staat er zelf in zodat
 * een gemeentelijke herindeling een bestaand gebied nooit verandert.
 *
 *   gebied = (alles in `erbij`) min (alles in `eraf`)
 */

export type Bouwsteen =
  | { soort: 'gemeente'; code: string }
  | { soort: 'provincie'; token: string }
  | { soort: 'vorm'; ring: Punt[] }
  | { soort: 'cirkel'; lat: number; lng: number; km: number };

export type GebiedBron = { versie: 1; erbij: Bouwsteen[]; eraf: Bouwsteen[] };

export const LEGE_BRON: GebiedBron = { versie: 1, erbij: [], eraf: [] };

/** Grenzen van wat we accepteren: ruim om NL en BE heen. */
const MIN_LNG = 1.5, MAX_LNG = 8.5, MIN_LAT = 49.0, MAX_LAT = 54.2;
const MAX_BOUWSTENEN = 3000;
const MAX_VORM_PUNTEN = 3000;
/** Opslagnauwkeurigheid: ~60 m. Ruim voldoende, en het houdt de rij klein. */
export const OPSLAG_TOLERANTIE = 0.0006;

const binnenBereik = (lng: number, lat: number) =>
  Number.isFinite(lng) && Number.isFinite(lat) && lng >= MIN_LNG && lng <= MAX_LNG && lat >= MIN_LAT && lat <= MAX_LAT;

function leesBouwsteen(x: unknown): Bouwsteen | string {
  if (!x || typeof x !== 'object') return 'Ongeldig onderdeel';
  const b = x as Record<string, unknown>;
  switch (b.soort) {
    case 'gemeente':
      return typeof b.code === 'string' && /^(GM\d{4}|BE\d{5})$/.test(b.code) ? { soort: 'gemeente', code: b.code } : 'Onbekende gemeentecode';
    case 'provincie':
      return typeof b.token === 'string' && /^(NL|BE):/.test(b.token) ? { soort: 'provincie', token: b.token } : 'Onbekende provincie';
    case 'cirkel': {
      const lat = Number(b.lat), lng = Number(b.lng), km = Number(b.km);
      if (!binnenBereik(lng, lat)) return 'Cirkel ligt buiten Nederland/België';
      if (!(km > 0 && km <= 200)) return 'Straal moet tussen 0 en 200 km liggen';
      return { soort: 'cirkel', lat, lng, km };
    }
    case 'vorm': {
      if (!Array.isArray(b.ring) || b.ring.length < 3) return 'Een getekende vorm heeft minstens 3 punten nodig';
      if (b.ring.length > MAX_VORM_PUNTEN) return 'Getekende vorm heeft te veel punten';
      const ring: Punt[] = [];
      for (const p of b.ring) {
        if (!Array.isArray(p)) return 'Ongeldig punt in vorm';
        const lng = Number(p[0]), lat = Number(p[1]);
        if (!binnenBereik(lng, lat)) return 'Getekende vorm ligt (deels) buiten Nederland/België';
        ring.push([lng, lat]);
      }
      return { soort: 'vorm', ring };
    }
    default:
      return 'Onbekend soort onderdeel';
  }
}

/** Controleert invoer van buiten (API). Geeft de schone bron of een foutmelding. */
export function leesBron(x: unknown): GebiedBron | string {
  if (!x || typeof x !== 'object') return 'Geen gebied meegestuurd';
  const b = x as { erbij?: unknown; eraf?: unknown };
  const erbij: Bouwsteen[] = [], eraf: Bouwsteen[] = [];
  for (const [bron, doel] of [[b.erbij, erbij], [b.eraf ?? [], eraf]] as const) {
    if (!Array.isArray(bron)) return 'Ongeldig gebied';
    for (const s of bron) {
      const r = leesBouwsteen(s);
      if (typeof r === 'string') return r;
      doel.push(r);
    }
  }
  if (erbij.length + eraf.length > MAX_BOUWSTENEN) return 'Te veel onderdelen in het gebied';
  if (erbij.length === 0) return 'Teken eerst een gebied (er is nog niets geselecteerd)';
  return { versie: 1, erbij, eraf };
}

type PC = Parameters<typeof polygonClipping.union>[0];

function vlakVan(s: Bouwsteen, kaart: KaartIndex): MultiPolygoon | null {
  switch (s.soort) {
    case 'gemeente': return kaart.perCode.get(s.code)?.g ?? null;
    case 'provincie': return kaart.provincie(s.token);
    case 'cirkel': return [[cirkelRing(s.lat, s.lng, s.km)]];
    case 'vorm': {
      const r = s.ring.slice();
      if (r[0][0] !== r[r.length - 1][0] || r[0][1] !== r[r.length - 1][1]) r.push([...r[0]] as Punt);
      return [[r]];
    }
  }
}

function vereniging(vlakken: MultiPolygoon[]): MultiPolygoon {
  if (vlakken.length === 0) return [];
  /* Per stuk samenvoegen houdt een fout (zelfdoorsnijdende vorm) beperkt tot dat stuk. */
  let uit: MultiPolygoon = [];
  const groep = 64;
  for (let i = 0; i < vlakken.length; i += groep) {
    const deel = vlakken.slice(i, i + groep) as unknown as PC[];
    try {
      uit = polygonClipping.union(uit as unknown as PC, ...deel) as unknown as MultiPolygoon;
    } catch {
      for (const v of deel) {
        try { uit = polygonClipping.union(uit as unknown as PC, v) as unknown as MultiPolygoon; } catch { /* onbruikbare vorm overslaan */ }
      }
    }
  }
  return uit;
}

/** Snippers die bij samenvoegen kunnen ontstaan (kleiner dan ~een paar huizenblokken). */
const SNIPPER_KM2 = 0.005;
function zonderSnippers(mp: MultiPolygoon): MultiPolygoon {
  const uit: MultiPolygoon = [];
  for (const poly of mp) {
    if (oppervlakteKm2([[poly[0]]]) < SNIPPER_KM2) continue;
    uit.push([poly[0], ...poly.slice(1).filter(gat => oppervlakteKm2([[gat]]) >= SNIPPER_KM2)]);
  }
  return uit;
}

/** Ruwe samenstelling (zonder vereenvoudigen): voor de kaart tijdens het tekenen. */
export function stelSamenRuw(bron: GebiedBron, kaart: KaartIndex): MultiPolygoon {
  return zonderSnippers(stelSamenOnbewerkt(bron, kaart));
}

function stelSamenOnbewerkt(bron: GebiedBron, kaart: KaartIndex): MultiPolygoon {
  const plus = vereniging(bron.erbij.map(s => vlakVan(s, kaart)).filter((v): v is MultiPolygoon => !!v && v.length > 0));
  if (plus.length === 0 || bron.eraf.length === 0) return plus;
  const min = vereniging(bron.eraf.map(s => vlakVan(s, kaart)).filter((v): v is MultiPolygoon => !!v && v.length > 0));
  if (min.length === 0) return plus;
  try {
    return polygonClipping.difference(plus as unknown as PC, min as unknown as PC) as unknown as MultiPolygoon;
  } catch {
    return plus;
  }
}

export type Samenstelling = {
  geometrie: GebiedGeometrie;
  oppervlakteKm2: number;
  /** Gemeenten waarvan het middelpunt in het gebied ligt. */
  gemeenten: { code: string; naam: string; provincie: string }[];
  label: string;
};

/** Grote plaatsen eerst in het label; de rest op alfabet. */
const GROTE_PLAATSEN = [
  'Amsterdam', "'s-Gravenhage", 'Rotterdam', 'Utrecht', 'Eindhoven', 'Groningen', 'Tilburg', 'Almere', 'Breda', 'Nijmegen',
  'Apeldoorn', 'Haarlem', 'Arnhem', 'Enschede', 'Amersfoort', 'Zaanstad', "'s-Hertogenbosch", 'Haarlemmermeer', 'Zwolle',
  'Leiden', 'Maastricht', 'Dordrecht', 'Zoetermeer', 'Ede', 'Venlo', 'Deventer', 'Delft', 'Helmond', 'Oss', 'Leeuwarden',
  'Antwerpen', 'Gent', 'Charleroi', 'Luik', 'Liège', 'Brussel', 'Bruxelles', 'Schaarbeek', 'Brugge', 'Namen', 'Namur', 'Leuven',
  'Mechelen', 'Aalst', 'Hasselt', 'Kortrijk', 'Sint-Niklaas', 'Oostende', 'Genk', 'Roeselare',
];

export function maakLabel(gemeenten: { naam: string }[], oppervlakte: number): string {
  if (gemeenten.length === 0) return `Getekend gebied (${Math.round(oppervlakte)} km²)`;
  const rang = (n: string) => { const i = GROTE_PLAATSEN.indexOf(n); return i < 0 ? 999 : i; };
  const top = gemeenten.map(g => g.naam).sort((a, b) => rang(a) - rang(b) || a.localeCompare(b, 'nl')).slice(0, 3);
  return `Getekend gebied: ${gemeenten.length} ${gemeenten.length === 1 ? 'gemeente' : 'gemeenten'} (o.a. ${top.join(', ')})`;
}

export function gemeentenIn(mp: MultiPolygoon, kaart: KaartIndex): Samenstelling['gemeenten'] {
  return kaart.gemeenten
    .filter(g => puntInMulti(g.m[0], g.m[1], mp))
    .map(g => ({ code: g.c, naam: g.n, provincie: g.p }));
}

/** Definitieve samenstelling voor opslag: vereenvoudigd, met label en gemeentelijst. */
export function stelSamen(bron: GebiedBron, kaart: KaartIndex): Samenstelling | string {
  const ruw = stelSamenRuw(bron, kaart);
  let mp = vereenvoudigMulti(ruw, OPSLAG_TOLERANTIE);
  /* Heel grote gebieden (half Nederland met veel losse vormen) iets grover opslaan. */
  if (aantalPunten(mp) > 12000) mp = vereenvoudigMulti(ruw, OPSLAG_TOLERANTIE * 3);
  if (mp.length === 0) return 'Het gebied is leeg (alles is weer uitgegumd)';
  const opp = oppervlakteKm2(mp);
  const gemeenten = gemeentenIn(mp, kaart);
  return { geometrie: { type: 'MultiPolygon', coordinates: mp }, oppervlakteKm2: Math.round(opp), gemeenten, label: maakLabel(gemeenten, opp) };
}

/** Een vrij getekende lijn (schermpunten omgerekend naar lng/lat) netjes maken. */
export function maakVorm(punten: Punt[], tolGraden = 0.0015): Punt[] | null {
  const schoon = vereenvoudigLijn(punten, tolGraden);
  return schoon.length >= 3 ? schoon : null;
}

/**
 * "Maak er gemeenten van": welke gemeenten liggen voor minstens de helft in
 * de vorm? Met echte oppervlakte van de doorsnede, niet alleen het middelpunt.
 */
export function gemeentenInVorm(vorm: MultiPolygoon, kaart: KaartIndex, drempel = 0.5): string[] {
  const [a, b, c, d] = ((): [number, number, number, number] => {
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const poly of vorm) for (const [x, y] of poly[0]) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
    return [x0, y0, x1, y1];
  })();
  const uit: string[] = [];
  for (const g of kaart.perCode.values()) {
    const [ga, gb, gc, gd] = g.bbox;
    if (gc < a || ga > c || gd < b || gb > d) continue;
    const eigen = oppervlakteKm2(g.g);
    if (eigen <= 0) continue;
    try {
      const doorsnede = polygonClipping.intersection(g.g as unknown as PC, vorm as unknown as PC) as unknown as MultiPolygoon;
      if (oppervlakteKm2(doorsnede) / eigen >= drempel) uit.push(g.c);
    } catch { /* overslaan */ }
  }
  return uit;
}
