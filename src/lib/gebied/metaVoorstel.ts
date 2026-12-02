import { afstandKm, bboxVan, puntInMulti, type MultiPolygoon } from './geometrie';
import { provincieLabel } from './kaartData';

/**
 * Meta kan geen getekende vlakken targeten; alleen regio's, plaatsen/spelden
 * met een straal, postcodes en uitsluitingen. Dit bestand zoekt bij een
 * klantgebied de instelling in Meta die er het dichtst bij komt.
 *
 * MAATSTAF
 * --------
 * Niet de oppervlakte maar waar leads vandaan komen. Elke postcode krijgt een
 * gewicht uit de leads van het afgelopen jaar (plus een kleine basis, zodat
 * stille postcodes ook meetellen):
 *   binnen(u) = leads uit u die in het gebied liggen  (+ basis als het middelpunt erin ligt)
 *   buiten(u) = leads uit u die erbuiten liggen        (+ basis als het middelpunt erbuiten ligt)
 * - dekking = welk deel van de "binnen"-leads de Meta-instelling raakt
 * - lek     = welk deel van wat de Meta-instelling raakt, buiten het gebied valt
 *
 * VARIANTEN
 * ---------
 * A. Postcodes: precies de postcodes die vooral in het gebied liggen. Het
 *    nauwkeurigst; Meta accepteert lange lijsten.
 * B. Regio's + spelden: hele provincies waar het gebied bijna de hele
 *    provincie is, daarna spelden met een straal voor de rest, en
 *    uitsluitspelden voor stukken van een gekozen provincie die er niet bij
 *    horen. Gekozen met een gulzige zoektocht die per stap de grootste winst
 *    (geraakte binnen-leads min geraakte buiten-leads) neemt, met een kleine
 *    prijs per extra regel zodat het overzichtelijk blijft.
 */

export type PostcodeCentrum = { pc: string; l: 'NL' | 'BE'; plaats: string; lat: number; lng: number; p: string };
export type HistorischeLead = { lat: number; lng: number; pc: string | null };

export type Cirkel = { lat: number; lng: number; km: number; plaats: string };

export type VariantCijfers = {
  /** 0-1: deel van de binnen-leads dat Meta raakt */
  dekking: number;
  /** 0-1: deel van wat Meta raakt dat buiten het gebied valt */
  lek: number;
  /** plaatsen die Meta mist (meeste leads eerst) */
  gemist: string[];
  /** plaatsen buiten het gebied die Meta wel raakt */
  teVeel: string[];
};

export type MetaVoorstel = {
  postcodes: VariantCijfers & { nl: string[]; be: string[] };
  regios: VariantCijfers & {
    regios: { token: string; naam: string; metaNaam: string }[];
    spelden: Cirkel[];
    uitsluiten: Cirkel[];
  };
  basis: { leads: number; leadsInGebied: number; postcodesInGebied: number };
};

const BASIS = 1;
const STRALEN = [1, 2, 3, 4, 5, 7, 10, 13, 17, 20, 25, 30, 40, 50, 65, 80];
const MAX_SPELDEN = 15;
const MAX_UITSLUITEN = 10;
const REGIO_DREMPEL = 0.7;
/**
 * Een lead buiten het gebied weegt iets zwaarder dan een gemiste lead binnen:
 * Meta-budget dat buiten de regio landt is weggegooid, een gemiste rand niet.
 */
const LEK_GEWICHT = 1.5;

export const META_REGIONAAM: Record<string, string> = {
  'NL:Groningen': 'Groningen', 'NL:Friesland': 'Friesland', 'NL:Drenthe': 'Drenthe', 'NL:Overijssel': 'Overijssel',
  'NL:Flevoland': 'Flevoland', 'NL:Gelderland': 'Gelderland', 'NL:Utrecht': 'Utrecht', 'NL:Noord-Holland': 'North Holland',
  'NL:Zuid-Holland': 'South Holland', 'NL:Zeeland': 'Zeeland', 'NL:Noord-Brabant': 'North Brabant', 'NL:Limburg': 'Limburg',
  'BE:Brussels': 'Brussels', 'BE:Oost-Vlaanderen': 'East Flanders', 'BE:Vlaams-Brabant': 'Flemish Brabant',
  'BE:West-Vlaanderen': 'West Flanders', 'BE:Waals-Brabant': 'Walloon Brabant', 'BE:Henegouwen': 'Hainaut', 'BE:Luik': 'Liège',
  'BE:Luxemburg': 'Luxembourg', 'BE:Namen': 'Namur', 'BE:Antwerpen': 'Antwerp', 'BE:Limburg': 'Limburg',
};

type Eenheid = {
  pc: PostcodeCentrum;
  binnen: number;
  buiten: number;
  /** binnen - LEK_GEWICHT * buiten: wat het oplevert als Meta deze postcode raakt */
  netto: number;
  inDoel: boolean;
};

function bouwEenheden(doel: MultiPolygoon, postcodes: PostcodeCentrum[], leads: HistorischeLead[]): { eenheden: Eenheid[]; leadsIn: number } {
  const [a, b, c, d] = bboxVan(doel);
  const erin = (lng: number, lat: number) => lng >= a && lng <= c && lat >= b && lat <= d && puntInMulti(lng, lat, doel);
  const telling = new Map<string, { tot: number; in: number }>();
  let leadsIn = 0;
  for (const l of leads) {
    const binnen = erin(l.lng, l.lat);
    if (binnen) leadsIn++;
    if (!l.pc) continue;
    const t = telling.get(l.pc) ?? { tot: 0, in: 0 };
    t.tot++;
    if (binnen) t.in++;
    telling.set(l.pc, t);
  }
  const eenheden = postcodes.map(pc => {
    const t = telling.get(`${pc.l}:${pc.pc}`) ?? { tot: 0, in: 0 };
    const midden = erin(pc.lng, pc.lat);
    const binnen = t.in + (midden ? BASIS : 0);
    const buiten = t.tot - t.in + (midden ? 0 : BASIS);
    return { pc, binnen, buiten, netto: binnen - LEK_GEWICHT * buiten, inDoel: binnen > buiten };
  });
  return { eenheden, leadsIn };
}

function cijfers(eenheden: Eenheid[], geraakt: (i: number) => boolean): VariantCijfers {
  let binnenTot = 0, binnenGeraakt = 0, geraaktTot = 0, buitenGeraakt = 0;
  const gemist = new Map<string, number>(), teVeel = new Map<string, number>();
  eenheden.forEach((e, i) => {
    binnenTot += e.binnen;
    if (geraakt(i)) {
      binnenGeraakt += e.binnen;
      buitenGeraakt += e.buiten;
      geraaktTot += e.binnen + e.buiten;
      if (e.buiten > e.binnen && e.buiten >= 2) teVeel.set(e.pc.plaats, (teVeel.get(e.pc.plaats) ?? 0) + e.buiten);
    } else if (e.inDoel && e.binnen >= 2) {
      gemist.set(e.pc.plaats, (gemist.get(e.pc.plaats) ?? 0) + e.binnen);
    }
  });
  const top = (m: Map<string, number>) => [...m.entries()].sort((x, y) => y[1] - x[1]).slice(0, 5).map(([n]) => n);
  return {
    dekking: binnenTot > 0 ? binnenGeraakt / binnenTot : 0,
    lek: geraaktTot > 0 ? buitenGeraakt / geraaktTot : 0,
    gemist: top(gemist),
    teVeel: top(teVeel),
  };
}

/** Buren per kandidaat-middelpunt, op afstand gesorteerd (tot 80 km). */
function burenVan(eenheden: Eenheid[], middens: number[]): { idx: Int32Array; km: Float32Array }[] {
  const cel = 0.25;
  const raster = new Map<string, number[]>();
  eenheden.forEach((e, i) => {
    const k = `${Math.floor(e.pc.lng / cel)}:${Math.floor(e.pc.lat / cel)}`;
    (raster.get(k) ?? raster.set(k, []).get(k)!).push(i);
  });
  const maxKm = STRALEN[STRALEN.length - 1];
  return middens.map(m => {
    const c = eenheden[m].pc;
    const dx = Math.ceil(maxKm / (111 * Math.cos((c.lat * Math.PI) / 180) * cel)), dy = Math.ceil(maxKm / (111 * cel));
    const cx = Math.floor(c.lng / cel), cy = Math.floor(c.lat / cel);
    const lijst: [number, number][] = [];
    for (let x = cx - dx; x <= cx + dx; x++) for (let y = cy - dy; y <= cy + dy; y++) {
      for (const i of raster.get(`${x}:${y}`) ?? []) {
        const d = afstandKm(c.lat, c.lng, eenheden[i].pc.lat, eenheden[i].pc.lng);
        if (d <= maxKm) lijst.push([i, d]);
      }
    }
    lijst.sort((p, q) => p[1] - q[1]);
    return { idx: Int32Array.from(lijst.map(p => p[0])), km: Float32Array.from(lijst.map(p => p[1])) };
  });
}

/** Hooguit `max` middelpunten, verspreid over het gebied (één per rastercel). */
function dunUit(kandidaten: number[], eenheden: Eenheid[], max: number): number[] {
  if (kandidaten.length <= max) return kandidaten;
  let cel = 0.02;
  for (;;) {
    const gezien = new Map<string, number>();
    for (const i of kandidaten) {
      const k = `${Math.floor(eenheden[i].pc.lng / cel)}:${Math.floor(eenheden[i].pc.lat / cel)}`;
      const huidig = gezien.get(k);
      /* Per cel de postcode met de meeste waarde houden. */
      if (huidig === undefined || Math.abs(eenheden[i].netto) > Math.abs(eenheden[huidig].netto)) gezien.set(k, i);
    }
    if (gezien.size <= max) return [...gezien.values()];
    cel *= 1.4;
  }
}

/**
 * Gulzig cirkels kiezen. `waarde(i)` is wat het oplevert als cirkel eenheid i
 * (nieuw) raakt; `telt(i)` of eenheid i nog meedoet. Na elke keuze wordt
 * `pak(i)` aangeroepen voor de eenheden in de cirkel.
 */
function kiesCirkels(
  eenheden: Eenheid[],
  middens: number[],
  maxStraal: number,
  max: number,
  drempel: number,
  waarde: (i: number) => number,
  pak: (i: number) => void,
): Cirkel[] {
  if (middens.length === 0) return [];
  const buren = burenVan(eenheden, middens);
  const gekozen: Cirkel[] = [];
  while (gekozen.length < max) {
    let beste = { winst: drempel, m: -1, km: 0, tot: 0 };
    buren.forEach((b, mi) => {
      let som = 0, s = 0;
      for (let k = 0; k < b.idx.length; k++) {
        const d = b.km[k];
        while (s < STRALEN.length && STRALEN[s] < d) {
          if (STRALEN[s] <= maxStraal && som > beste.winst) beste = { winst: som, m: mi, km: STRALEN[s], tot: k };
          s++;
        }
        if (s >= STRALEN.length || STRALEN[s] > maxStraal) break;
        som += waarde(b.idx[k]);
      }
      while (s < STRALEN.length && STRALEN[s] <= maxStraal) {
        if (som > beste.winst) beste = { winst: som, m: mi, km: STRALEN[s], tot: b.idx.length };
        s++;
      }
    });
    if (beste.m < 0) break;
    const b = buren[beste.m];
    for (let k = 0; k < beste.tot; k++) pak(b.idx[k]);
    const c = eenheden[middens[beste.m]].pc;
    gekozen.push({ lat: c.lat, lng: c.lng, km: beste.km, plaats: c.plaats });
  }
  return gekozen;
}

export function maakMetaVoorstel(doel: MultiPolygoon, postcodes: PostcodeCentrum[], leads: HistorischeLead[]): MetaVoorstel {
  const { eenheden, leadsIn } = bouwEenheden(doel, postcodes, leads);
  const totaalBinnen = eenheden.reduce((s, e) => s + (e.inDoel ? e.binnen : 0), 0);
  /* Prijs per extra regel in Meta: klein, zodat alleen echte verbeteringen erbij komen. */
  const regelPrijs = Math.max(2, totaalBinnen * 0.004);

  /* A. Postcodes */
  const inA = eenheden.map(e => e.inDoel);
  const postcodesA = {
    ...cijfers(eenheden, i => inA[i]),
    nl: eenheden.filter(e => e.inDoel && e.pc.l === 'NL').map(e => e.pc.pc),
    be: eenheden.filter(e => e.inDoel && e.pc.l === 'BE').map(e => e.pc.pc),
  };

  /* B. Regio's */
  const perProvincie = new Map<string, { binnen: number; buiten: number }>();
  for (const e of eenheden) {
    const t = perProvincie.get(e.pc.p) ?? { binnen: 0, buiten: 0 };
    t.binnen += e.binnen; t.buiten += e.buiten;
    perProvincie.set(e.pc.p, t);
  }
  const regioTokens = [...perProvincie.entries()]
    .filter(([, t]) => t.binnen > 0 && t.binnen / (t.binnen + t.buiten) >= REGIO_DREMPEL)
    .map(([k]) => k)
    .sort();
  const inRegio = eenheden.map(e => regioTokens.includes(e.pc.p));
  const uitgesloten = new Array<boolean>(eenheden.length).fill(false);
  const inSpeld = new Array<boolean>(eenheden.length).fill(false);

  /* Uitsluiten: stukken van een gekozen provincie die er niet bij horen. */
  const uitsluitMiddens = dunUit(eenheden.map((e, i) => (inRegio[i] && !e.inDoel ? i : -1)).filter(i => i >= 0), eenheden, 300);
  const uitsluiten = kiesCirkels(eenheden, uitsluitMiddens, 40, MAX_UITSLUITEN, regelPrijs,
    i => (inRegio[i] && !uitgesloten[i] ? -eenheden[i].netto : 0),
    /* Meta sluit alles in de cirkel uit, ook buiten de regio: dat telt straks bij de spelden mee. */
    i => { uitgesloten[i] = true; });

  /* Spelden voor wat de regio's niet dekken. Een uitsluiting wint in Meta van een speld. */
  const speldMiddens = dunUit(eenheden.map((e, i) => (e.inDoel && !inRegio[i] ? i : -1)).filter(i => i >= 0), eenheden, 500);
  const spelden = kiesCirkels(eenheden, speldMiddens, 80, MAX_SPELDEN, regelPrijs,
    i => (!inRegio[i] && !inSpeld[i] && !uitgesloten[i] ? eenheden[i].netto : 0),
    i => { inSpeld[i] = true; });

  const regios = {
    ...cijfers(eenheden, i => (inRegio[i] || inSpeld[i]) && !uitgesloten[i]),
    regios: regioTokens.map(t => ({ token: t, naam: provincieLabel(t), metaNaam: META_REGIONAAM[t] ?? provincieLabel(t) })),
    spelden,
    uitsluiten,
  };

  return {
    postcodes: postcodesA,
    regios,
    basis: { leads: leads.length, leadsInGebied: leadsIn, postcodesInGebied: postcodesA.nl.length + postcodesA.be.length },
  };
}

const nl = (n: number, d = 5) => n.toFixed(d);

/** Tekst om in Meta over te nemen (variant B). */
export function regiosAlsTekst(v: MetaVoorstel['regios']): string {
  const regels: string[] = [];
  if (v.regios.length) regels.push(`Regio's: ${v.regios.map(r => (r.metaNaam !== r.naam ? `${r.naam} (in Meta: ${r.metaNaam})` : r.naam)).join(', ')}`);
  for (const s of v.spelden) regels.push(`Speld ${nl(s.lat)}, ${nl(s.lng)} +${s.km} km (bij ${s.plaats})`);
  for (const s of v.uitsluiten) regels.push(`UITSLUITEN: speld ${nl(s.lat)}, ${nl(s.lng)} +${s.km} km (bij ${s.plaats})`);
  return regels.join('\n');
}
