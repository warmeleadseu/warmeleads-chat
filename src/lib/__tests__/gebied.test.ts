import { describe, expect, it } from 'vitest';
import {
  afstandTotRandKm,
  cirkelRing,
  leesGeometrie,
  oppervlakteKm2,
  puntInGebied,
  puntInMulti,
  ringenNaarMulti,
  vereenvoudigLijn,
  type MultiPolygoon,
  type Punt,
} from '../gebied/geometrie';
import { gemeentenInVorm, leesBron, maakLabel, stelSamen, stelSamenRuw, type GebiedBron } from '../gebied/bron';
import { bouwKaartIndex, type KaartBestand } from '../gebied/kaartData';
import { gebiedAfstandBuitenKm, gebiedMatch, gebiedStraalKm, isGebiedDoel } from '../gebied/gebiedMatch';
import { matchLeadToTargets } from '../matchLeadToTargets';
import { beoordeelGebied, gebiedTekst } from '../reclamatieGebied';
import { maakMetaVoorstel, regiosAlsTekst, type PostcodeCentrum } from '../gebied/metaVoorstel';

/** Vierkant [lng0,lat0]-[lng1,lat1] als ring. */
const vierkant = (x0: number, y0: number, x1: number, y1: number): Punt[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1], [x0, y0]];

/* Een nepkaart: twee gemeenten naast elkaar in "NL:Test", één in "NL:Anders". */
const KAART: KaartBestand = {
  bron: 'test',
  gemeenten: [
    { c: 'GM0001', n: 'Westdorp', l: 'NL', p: 'NL:Test', m: [5.05, 51.55], g: [[vierkant(5.0, 51.5, 5.1, 51.6)]] },
    { c: 'GM0002', n: 'Oostdorp', l: 'NL', p: 'NL:Test', m: [5.15, 51.55], g: [[vierkant(5.1, 51.5, 5.2, 51.6)]] },
    { c: 'GM0003', n: 'Verweg', l: 'NL', p: 'NL:Anders', m: [5.35, 51.55], g: [[vierkant(5.3, 51.5, 5.4, 51.6)]] },
  ],
};
const kaart = bouwKaartIndex(KAART);

describe('geometrie', () => {
  const metGat: MultiPolygoon = [[vierkant(5, 51, 6, 52), vierkant(5.4, 51.4, 5.6, 51.6)]];

  it('punt in vlak, gat telt als erbuiten', () => {
    expect(puntInMulti(5.2, 51.2, metGat)).toBe(true);
    expect(puntInMulti(5.5, 51.5, metGat)).toBe(false);
    expect(puntInMulti(6.5, 51.5, metGat)).toBe(false);
  });

  it('marge: net buiten de rand telt mee, verder niet', () => {
    const geo = { type: 'MultiPolygon', coordinates: [[vierkant(5, 51, 6, 52)]] };
    /* 6.02 graden lengte ligt ~1,4 km buiten de oostrand op 51.5 */
    expect(puntInGebied(51.5, 6.02, geo, 0).binnen).toBe(false);
    const r = puntInGebied(51.5, 6.02, geo, 3);
    expect(r.binnen).toBe(true);
    expect(r.afstandKm).toBeGreaterThan(1);
    expect(r.afstandKm).toBeLessThan(2);
    expect(puntInGebied(51.5, 6.2, geo, 3).binnen).toBe(false);
    expect(puntInGebied(51.5, 5.5, geo, 0)).toEqual({ binnen: true, afstandKm: 0 });
  });

  it('zonder punt of met kapotte geometrie: nooit binnen', () => {
    expect(puntInGebied(null, 5, { type: 'MultiPolygon', coordinates: [[vierkant(5, 51, 6, 52)]] }).binnen).toBe(false);
    expect(puntInGebied(51.5, 5.5, { type: 'MultiPolygon', coordinates: 'kapot' }).binnen).toBe(false);
    expect(puntInGebied(51.5, 5.5, null).binnen).toBe(false);
    expect(leesGeometrie({ type: 'Polygon', coordinates: [vierkant(5, 51, 6, 52)] })).toHaveLength(1);
  });

  it('oppervlakte en afstand kloppen ongeveer', () => {
    /* 0,1 x 0,1 graad op 51,5: ~6,9 x 11,1 km */
    const opp = oppervlakteKm2([[vierkant(5.0, 51.5, 5.1, 51.6)]]);
    expect(opp).toBeGreaterThan(70);
    expect(opp).toBeLessThan(80);
    expect(afstandTotRandKm(51.55, 5.05, [[vierkant(5.0, 51.5, 5.1, 51.6)]])).toBeCloseTo(3.46, 1);
    const cirkel = oppervlakteKm2([[cirkelRing(51.5, 5.5, 10)]]);
    expect(cirkel).toBeGreaterThan(300);
    expect(cirkel).toBeLessThan(320);
  });

  it('losse ringen: binnenste ring wordt een gat (Brussel in Vlaams-Brabant)', () => {
    const mp = ringenNaarMulti([vierkant(5.4, 51.4, 5.6, 51.6), vierkant(5, 51, 6, 52), vierkant(7, 51, 7.5, 51.5)]);
    expect(mp).toHaveLength(2);
    expect(puntInMulti(5.5, 51.5, mp)).toBe(false);
    expect(puntInMulti(7.2, 51.2, mp)).toBe(true);
  });

  it('vereenvoudigen houdt hoeken en laat rechte stukken weg', () => {
    const lijn: Punt[] = [[0, 0], [1, 0.0001], [2, 0], [2, 1]];
    expect(vereenvoudigLijn(lijn, 0.01)).toEqual([[0, 0], [2, 0], [2, 1]]);
  });
});

describe('gebied samenstellen', () => {
  it('gemeenten erbij, een vorm eraf', () => {
    const bron: GebiedBron = {
      versie: 1,
      erbij: [{ soort: 'gemeente', code: 'GM0001' }, { soort: 'gemeente', code: 'GM0002' }],
      eraf: [{ soort: 'vorm', ring: vierkant(5.15, 51.5, 5.25, 51.6) }],
    };
    const s = stelSamen(bron, kaart);
    if (typeof s === 'string') throw new Error(s);
    const mp = s.geometrie.coordinates;
    expect(puntInMulti(5.05, 51.55, mp)).toBe(true);
    expect(puntInMulti(5.12, 51.55, mp)).toBe(true);
    expect(puntInMulti(5.18, 51.55, mp)).toBe(false);
    /* Oostdorp's middelpunt (5.15) ligt op de gumrand: alleen Westdorp telt zeker. */
    expect(s.gemeenten.map(g => g.naam)).toContain('Westdorp');
    expect(s.label).toMatch(/^Getekend gebied: \d gemeente/);
  });

  it('provincie als bouwsteen = som van haar gemeenten', () => {
    const mp = stelSamenRuw({ versie: 1, erbij: [{ soort: 'provincie', token: 'NL:Test' }], eraf: [] }, kaart);
    expect(puntInMulti(5.05, 51.55, mp)).toBe(true);
    expect(puntInMulti(5.15, 51.55, mp)).toBe(true);
    expect(puntInMulti(5.35, 51.55, mp)).toBe(false);
  });

  it('cirkel erbij en alles weggegumd geeft een melding', () => {
    const cirkel = { soort: 'cirkel' as const, lat: 51.55, lng: 5.35, km: 2 };
    const s = stelSamen({ versie: 1, erbij: [cirkel], eraf: [{ soort: 'gemeente', code: 'GM0003' }] }, kaart);
    expect(s).toBe('Het gebied is leeg (alles is weer uitgegumd)');
  });

  it('invoer wordt gecontroleerd', () => {
    expect(leesBron(null)).toMatch(/Geen gebied/);
    expect(leesBron({ erbij: [] })).toMatch(/Teken eerst/);
    expect(leesBron({ erbij: [{ soort: 'gemeente', code: 'X' }] })).toMatch(/gemeentecode/);
    expect(leesBron({ erbij: [{ soort: 'vorm', ring: [[0, 0], [1, 1], [2, 0]] }] })).toMatch(/buiten Nederland/);
    expect(leesBron({ erbij: [{ soort: 'cirkel', lat: 51.5, lng: 5, km: 500 }] })).toMatch(/Straal/);
    const ok = leesBron({ erbij: [{ soort: 'gemeente', code: 'GM0753' }, { soort: 'gemeente', code: 'BE12007' }] });
    expect(typeof ok).toBe('object');
  });

  it('"maak er gemeenten van": alleen gemeenten die voor de helft in de vorm liggen', () => {
    const vorm: MultiPolygoon = [[vierkant(5.0, 51.5, 5.17, 51.6)]];
    expect(gemeentenInVorm(vorm, kaart).sort()).toEqual(['GM0001', 'GM0002']);
    const smal: MultiPolygoon = [[vierkant(5.0, 51.5, 5.13, 51.6)]];
    expect(gemeentenInVorm(smal, kaart)).toEqual(['GM0001']);
  });

  it('label noemt grote plaatsen eerst', () => {
    expect(maakLabel([{ naam: 'Best' }, { naam: 'Eindhoven' }, { naam: 'Aalst' }, { naam: 'Breda' }], 100))
      .toBe('Getekend gebied: 4 gemeenten (o.a. Eindhoven, Breda, Aalst)');
  });
});

describe('getekend gebied in de verdeling', () => {
  const doel = {
    target_type: 'gebied',
    marge_km: 2,
    geometrie: { type: 'MultiPolygon', coordinates: [[vierkant(5.0, 51.5, 5.2, 51.6)]] },
  };

  it('herkent het type en matcht op punt + marge', () => {
    expect(isGebiedDoel(doel)).toBe(true);
    expect(gebiedMatch({ lat: 51.55, lng: 5.1 }, doel)).toEqual({ matches: true, distance_km: 0 });
    expect(gebiedMatch({ lat: 51.55, lng: 5.22 }, doel).matches).toBe(true);
    expect(gebiedMatch({ lat: 51.55, lng: 5.3 }, doel).matches).toBe(false);
    expect(gebiedMatch({ lat: null, lng: null }, doel).matches).toBe(false);
    expect(gebiedStraalKm(doel)).toBeGreaterThan(5);
  });

  it('matchLeadToTargets kent het getekende gebied', () => {
    const r = matchLeadToTargets({ lat: 51.55, lng: 5.1, provincie: 'Noord-Brabant', land: 'NL' }, [doel]);
    expect(r).toEqual({ matches: true, distance_km: 0, matched_target_type: 'gebied' });
    expect(matchLeadToTargets({ lat: 52.5, lng: 5.1, provincie: 'Flevoland', land: 'NL' }, [doel]).matches).toBe(false);
  });

  it('afstand buiten het gebied, met en zonder marge', () => {
    expect(gebiedAfstandBuitenKm({ lat: 51.55, lng: 5.1 }, doel)).toBe(0);
    const ver = gebiedAfstandBuitenKm({ lat: 51.55, lng: 5.5 }, doel)!;
    expect(ver).toBeGreaterThan(18);
    expect(ver).toBeLessThan(20);
  });

  it('reclamatie: buiten het getekende gebied, met marge-oordeel', () => {
    const o = beoordeelGebied({ lat: 51.55, lng: 5.22, land: 'NL' }, [{ ...doel, label: 'Getekend' }]);
    expect(o.status).toBe('buiten_getekend');
    expect(gebiedTekst(o)).toMatch(/km buiten het getekende gebied, binnen onze marge/);
    expect(beoordeelGebied({ lat: 51.55, lng: 5.1, land: 'NL' }, [doel]).status).toBe('binnen');
  });
});

describe('Meta-voorstel', () => {
  /* Raster van postcodes over twee provincies; het gebied is provincie A plus een hoekje van B. */
  const postcodes: PostcodeCentrum[] = [];
  let n = 1000;
  for (let x = 0; x < 10; x++) for (let y = 0; y < 10; y++) {
    const lng = 5 + x * 0.05, lat = 51 + y * 0.05;
    postcodes.push({ pc: String(n++), l: 'NL', plaats: `P${x}${y}`, lat, lng, p: x < 5 ? 'NL:A' : 'NL:B' });
  }
  const gebied: MultiPolygoon = [[vierkant(4.97, 50.97, 5.32, 51.47)]];
  /* Elke postcode 3 leads op het middelpunt. */
  const leads = postcodes.flatMap(p => Array.from({ length: 3 }, () => ({ lat: p.lat, lng: p.lng, pc: `NL:${p.pc}` })));

  it('A: precies de postcodes in het gebied', () => {
    const v = maakMetaVoorstel(gebied, postcodes, leads);
    expect(v.postcodes.nl).toHaveLength(70); // 7 kolommen (5,00-5,30) x 10 rijen
    expect(v.postcodes.dekking).toBe(1);
    expect(v.postcodes.lek).toBe(0);
  });

  it('B: provincie A als regio, de rest met spelden, weinig lek', () => {
    const v = maakMetaVoorstel(gebied, postcodes, leads);
    expect(v.regios.regios.map(r => r.token)).toEqual(['NL:A']);
    expect(v.regios.spelden.length).toBeGreaterThan(0);
    expect(v.regios.dekking).toBeGreaterThan(0.9);
    expect(v.regios.lek).toBeLessThan(0.15);
    expect(regiosAlsTekst(v.regios)).toMatch(/^Regio's: A/);
  });
});
