import { describe, expect, it } from 'vitest';
import { bouwWeekoverzichtMail, leesWeekoverzichtAfspraken, telPerProvincie, vensterLabel, weekVenster } from '../weekoverzichtKlant';

const KLANT = '47517cc8-6635-4581-9c94-ff9e9edc77c9';
const BATCH = 'bdfa52cc-36aa-4ef6-9684-8aa007c8db92';

describe('weekoverzicht klant', () => {
  it('leest alleen geldige afspraken en adressen', () => {
    const a = leesWeekoverzichtAfspraken(JSON.stringify([
      { customer_id: KLANT, ontvangers: ['Info@WarmeLeads.eu', 'geen-adres', 'info@warmeleads.eu', 'x@domogo.nl'], batch_ids: [BATCH, 'nee'] },
      { customer_id: 'nee', ontvangers: ['a@b.nl'], batch_ids: [BATCH] },
      { customer_id: KLANT, ontvangers: [], batch_ids: [BATCH] },
    ]));
    expect(a).toEqual([{ customer_id: KLANT, ontvangers: ['info@warmeleads.eu', 'x@domogo.nl'], batch_ids: [BATCH] }]);
    expect(leesWeekoverzichtAfspraken('kapot')).toEqual([]);
    expect(leesWeekoverzichtAfspraken(null)).toEqual([]);
  });

  it('venster loopt van zondag 23:00 tot zondag 23:00 Nederlandse tijd (winter)', () => {
    // zondag 20 dec 2026 23:05 CET = 22:05 UTC
    expect(weekVenster(new Date('2026-12-20T22:05:00Z'))).toEqual({ van: '2026-12-13T22:00:00.000Z', tot: '2026-12-20T22:00:00.000Z' });
    // midden in de week: de vorige volledige week
    expect(weekVenster(new Date('2026-12-16T12:00:00Z'))).toEqual({ van: '2026-12-06T22:00:00.000Z', tot: '2026-12-13T22:00:00.000Z' });
  });

  it('venster in de zomer en over de klokwissel', () => {
    // zondag 5 juli 2026 23:05 CEST = 21:05 UTC
    expect(weekVenster(new Date('2026-07-05T21:05:00Z'))).toEqual({ van: '2026-06-28T21:00:00.000Z', tot: '2026-07-05T21:00:00.000Z' });
    // week met de wintertijdwissel (25 okt 2026)
    expect(weekVenster(new Date('2026-11-01T22:05:00Z'))).toEqual({ van: '2026-10-25T22:00:00.000Z', tot: '2026-11-01T22:00:00.000Z' });
    expect(weekVenster(new Date('2026-10-25T22:05:00Z'))).toEqual({ van: '2026-10-18T21:00:00.000Z', tot: '2026-10-25T22:00:00.000Z' });
  });

  it('label van maandag t/m zondag', () => {
    expect(vensterLabel({ van: '2026-12-13T22:00:00.000Z', tot: '2026-12-20T22:00:00.000Z' })).toBe('14 t/m 20 december');
    expect(vensterLabel({ van: '2026-11-29T22:00:00.000Z', tot: '2026-12-06T22:00:00.000Z' })).toBe('30 november t/m 6 december');
  });

  it('telt unieke leads per provincie, onbekend achteraan', () => {
    const t = telPerProvincie([
      { lead_id: '1', provincie: 'Utrecht' },
      { lead_id: '2', provincie: 'Zuid-Holland' },
      { lead_id: '2', provincie: 'Zuid-Holland' },
      { lead_id: '3', provincie: 'Zuid-Holland' },
      { lead_id: '4', provincie: null },
      { lead_id: '5', provincie: 'Friesland' },
    ]);
    expect(t.totaal).toBe(5);
    expect(t.perProvincie).toEqual([
      { provincie: 'Zuid-Holland', aantal: 2 },
      { provincie: 'Friesland', aantal: 1 },
      { provincie: 'Utrecht', aantal: 1 },
      { provincie: 'Onbekend', aantal: 1 },
    ]);
  });

  it('mail noemt aantallen en geen bedragen', () => {
    const { onderwerp, html } = bouwWeekoverzichtMail(
      { name: 'Domogo', contact_person: 'Ronald Bogaerds' },
      { van: '2026-12-13T22:00:00.000Z', tot: '2026-12-20T22:00:00.000Z' },
      { totaal: 3, perProvincie: [{ provincie: 'Utrecht', aantal: 2 }, { provincie: 'Friesland', aantal: 1 }] },
    );
    expect(onderwerp).toBe('Weekoverzicht leads Domogo: 14 t/m 20 december');
    expect(html).toContain('Beste Ronald,');
    expect(html).toContain('<strong>3 leads</strong>');
    expect(html).toContain('Utrecht');
    expect(html).toContain('Eigenaar');
    expect(html).not.toMatch(/€|euro|omzet|prijs/i);
  });
});
