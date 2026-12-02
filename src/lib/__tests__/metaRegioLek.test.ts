import { describe, expect, it } from 'vitest';
import { beoordeelCampagne, leegDoelgebied, lekSleutel, provincieNaam, valtBinnen, voegTargetingToe } from '../metaRegioLek';

const geen = () => null;
const lead = (provincie: string, land = 'NL', extra: Partial<{ postcode: string; lat: number; lng: number }> = {}) =>
  ({ provincie, land, postcode: extra.postcode ?? null, lat: extra.lat ?? null, lng: extra.lng ?? null });

describe('provincieNaam', () => {
  it('vertaalt de Engelse Meta-namen naar die in de leads', () => {
    expect(provincieNaam('North Brabant')).toBe('Noord-Brabant');
    expect(provincieNaam('South Holland')).toBe('Zuid-Holland');
    expect(provincieNaam('East Flanders')).toBe('Oost-Vlaanderen');
    expect(provincieNaam('Liège')).toBe('Luik');
    expect(provincieNaam('Fryslân')).toBe('Friesland');
    expect(provincieNaam('Atlantis')).toBeNull();
  });
});

describe('valtBinnen', () => {
  const infinite = voegTargetingToe(leegDoelgebied(), {
    regions: ['Utrecht', 'South Holland', 'North Brabant', 'Gelderland', 'Flevoland', 'Overijssel'].map(name => ({ name, country: 'NL' })),
  }, null, geen);

  it('provincies: Limburg valt buiten een campagne op Ut, ZH, NB, Ge, Fl, Ov', () => {
    expect(valtBinnen(lead('Noord-Brabant'), infinite)).toBe(true);
    expect(valtBinnen(lead('Limburg'), infinite)).toBe(false);
  });

  it('Limburg in België is niet Limburg in Nederland', () => {
    const be = voegTargetingToe(leegDoelgebied(), { regions: [{ name: 'Limburg', country: 'BE' }] }, null, geen);
    expect(valtBinnen(lead('Limburg', 'BE'), be)).toBe(true);
    expect(valtBinnen(lead('Limburg', 'NL'), be)).toBe(false);
  });

  it('heel het land', () => {
    const nl = voegTargetingToe(leegDoelgebied(), { countries: ['NL'] }, null, geen);
    expect(valtBinnen(lead('Groningen'), nl)).toBe(true);
    expect(valtBinnen(lead('Antwerpen', 'BE'), nl)).toBe(false);
  });

  it('plaats met straal, met speling', () => {
    const d = voegTargetingToe(leegDoelgebied(), { cities: [{ name: 'Enschede', country: 'NL', radius: 25, distance_unit: 'kilometer' }] }, null,
      () => ({ lat: 52.22, lng: 6.89 }));
    expect(valtBinnen(lead('Overijssel', 'NL', { lat: 52.26, lng: 6.79 }), d)).toBe(true); // Hengelo
    expect(valtBinnen(lead('Drenthe', 'NL', { lat: 52.78, lng: 6.9 }), d)).toBe(false); // Emmen
    expect(valtBinnen(lead('Overijssel'), d)).toBeNull(); // geen coördinaten
  });

  it('plaats die niet op de kaart staat: de provincie telt', () => {
    const d = voegTargetingToe(leegDoelgebied(), { cities: [{ name: 'Dorpje', region: 'Gelderland', country: 'NL', radius: 10 }] }, null, geen);
    expect(valtBinnen(lead('Gelderland'), d)).toBe(true);
    expect(valtBinnen(lead('Utrecht'), d)).toBe(false);
  });

  it('postcodes en uitgesloten provincies', () => {
    const d = voegTargetingToe(leegDoelgebied(), { countries: ['NL'], zips: [{ key: 'BE:2000' }] }, { regions: [{ name: 'Limburg', country: 'NL' }] }, geen);
    expect(valtBinnen(lead('Antwerpen', 'BE', { postcode: '2000' }), d)).toBe(true);
    expect(valtBinnen(lead('Limburg'), d)).toBe(false);
  });
});

describe('beoordeelCampagne', () => {
  const d = voegTargetingToe(leegDoelgebied(), { regions: [{ name: 'Utrecht', country: 'NL' }] }, null, geen);

  it('meldt een lek vanaf 5 leads en 15% buiten het gebied', () => {
    const leads = [...Array(20)].map(() => lead('Utrecht')).concat([...Array(6)].map(() => lead('Limburg')));
    const r = beoordeelCampagne('c1', 'Test', leads, d);
    expect(r).toMatchObject({ leads: 26, buiten: 6, lekt: true });
    expect(r.buitenPer).toEqual([{ regio: 'Limburg', aantal: 6 }]);
  });

  it('een paar leads erbuiten is geen lek', () => {
    const leads = [...Array(40)].map(() => lead('Utrecht')).concat([...Array(5)].map(() => lead('Limburg')));
    expect(beoordeelCampagne('c1', 'Test', leads, d).lekt).toBe(false);
  });
});

describe('lekSleutel', () => {
  it('is per dag en onafhankelijk van de volgorde', () => {
    expect(lekSleutel([{ campaign_id: 'b' }, { campaign_id: 'a' }], '2026-12-02')).toBe('2026-12-02:a,b');
  });
});

describe('valtBinnen zonder provincie', () => {
  it('geen oordeel als de lead geen provincie heeft en het doel op provincies is', () => {
    const d = voegTargetingToe(leegDoelgebied(), { regions: [{ name: 'Utrecht', country: 'NL' }] }, null, () => null);
    expect(valtBinnen({ provincie: null, land: 'NL', postcode: null, lat: 52, lng: 5 }, d)).toBeNull();
  });
});
