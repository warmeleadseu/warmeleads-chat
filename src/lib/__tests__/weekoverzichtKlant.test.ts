import { describe, expect, it } from 'vitest';
import { afspraakVenster, bouwConceptFactuur, bouwWeekoverzichtMail, leesWeekoverzichtAfspraken, telPerProvincie, vensterKort, vensterLabel, weekVenster } from '../weekoverzichtKlant';
import { maakEnVerstuurRompslompFactuur, maakRompslompConcept } from '../rompslompConcept';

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

  it('leest de Rompslomp-afspraak alleen als hij volledig is', () => {
    const basis = { customer_id: KLANT, ontvangers: ['a@b.nl'], batch_ids: [BATCH] };
    const goed = leesWeekoverzichtAfspraken(JSON.stringify([{ ...basis, rompslomp: { company_id: 99334194, contact_id: 1574506444, prijs_per_lead: 25, product: 'Thuisbatterijleads', vat_type_id: 701184043 } }]));
    expect(goed[0].rompslomp).toEqual({ company_id: 99334194, contact_id: 1574506444, prijs_per_lead: 25, product: 'Thuisbatterijleads', vat_type_id: 701184043 });
    const zonderPrijs = leesWeekoverzichtAfspraken(JSON.stringify([{ ...basis, rompslomp: { company_id: 1, contact_id: 2, product: 'x' } }]));
    expect(zonderPrijs[0].rompslomp).toBeUndefined();
  });

  it('bouwt de conceptfactuur: aantal x prijs, week in de omschrijving, nooit publiceren', () => {
    const v = { van: '2026-12-13T22:00:00.000Z', tot: '2026-12-20T22:00:00.000Z' };
    expect(vensterKort(v)).toBe('14-12 t/m 20-12');
    const b = bouwConceptFactuur('Domogo', { company_id: 99334194, contact_id: 1574506444, prijs_per_lead: 25, product: 'Thuisbatterijleads', vat_type_id: 701184043, template_id: 933809139 }, KLANT, v, 412);
    expect(b).toEqual({ sales_invoice: {
      contact_id: 1574506444,
      description: 'Factuur Warme Leads - Domogo - Thuisbatterijleads 412 stuks (14-12 t/m 20-12)',
      payment_method: 'pay_transfer',
      api_reference: 'wl-week-47517cc8-2026-12-13',
      template_id: 933809139,
      invoice_lines: [{ description: 'Thuisbatterijleads 14-12 t/m 20-12', price_per_unit: '25.00', quantity: '412.0', vat_type_id: 701184043 }],
    } });
    expect(JSON.stringify(b)).not.toContain('_publish');
  });

  it('stuurt nooit _publish mee naar Rompslomp en leest de uitkomst', async () => {
    let verstuurd = '';
    const nep = (async (_url: string, init?: RequestInit) => {
      verstuurd = String(init?.body);
      return new Response(JSON.stringify({ sales_invoice: { id: 42, status: 'concept' } }), { status: 201 });
    }) as unknown as typeof fetch;
    const u = await maakRompslompConcept('t', 1, { sales_invoice: { contact_id: 2, _publish: true, sends_copy_by_email_on_publish: true } }, nep);
    expect(u).toEqual({ ok: true, id: 42 });
    expect(verstuurd).not.toContain('_publish');
    expect(verstuurd).not.toContain('sends_copy');
    const fout = (async () => new Response(JSON.stringify({ error: { message: 'Factuur is invalid' } }), { status: 422 })) as unknown as typeof fetch;
    expect(await maakRompslompConcept('t', 1, { sales_invoice: {} }, fout)).toEqual({ ok: false, status: 422, reden: 'Factuur is invalid' });
  });

  it('automatisch versturen staat alleen aan als de afspraak het uitdrukkelijk zegt', () => {
    const basis = { customer_id: KLANT, ontvangers: ['a@b.nl'], batch_ids: [BATCH] };
    const r = { company_id: 99334194, contact_id: 1574506444, prijs_per_lead: 25, product: 'Thuisbatterijleads' };
    const lees = (extra: Record<string, unknown>) => leesWeekoverzichtAfspraken(JSON.stringify([{ ...basis, rompslomp: { ...r, ...extra } }]))[0].rompslomp;
    expect(lees({ automatisch_versturen: true })?.automatisch_versturen).toBe(true);
    expect(lees({ automatisch_versturen: 'ja' })?.automatisch_versturen).toBeUndefined();
    expect(lees({})?.automatisch_versturen).toBeUndefined();
  });

  it('versturen: publiceert en laat Rompslomp mailen, geeft het factuurnummer terug', async () => {
    let verstuurd = '';
    const nep = (async (_url: string, init?: RequestInit) => {
      verstuurd = String(init?.body);
      return new Response(JSON.stringify({ sales_invoice: { id: 43, status: 'published', invoice_number: '2026120150' } }), { status: 201 });
    }) as unknown as typeof fetch;
    const u = await maakEnVerstuurRompslompFactuur('t', 1, { sales_invoice: { contact_id: 2 } }, nep);
    expect(u).toEqual({ ok: true, id: 43, factuurnummer: '2026120150' });
    expect(JSON.parse(verstuurd)).toEqual({ sales_invoice: { contact_id: 2, _publish: true, sends_copy_by_email_on_publish: true } });
  });

  it('eerste overzicht: eerdere weken overslaan, vanaf de eerste lead tellen', () => {
    const a = { eerste_tot: '2026-12-20T22:00:00.000Z' };
    const dezeWeek = { van: '2026-12-06T22:00:00.000Z', tot: '2026-12-13T22:00:00.000Z' };
    const volgende = { van: '2026-12-13T22:00:00.000Z', tot: '2026-12-20T22:00:00.000Z' };
    const daarna = { van: '2026-12-20T22:00:00.000Z', tot: '2026-12-27T22:00:00.000Z' };
    const eerste = '2026-12-13T19:50:21.402Z';
    expect(afspraakVenster(a, dezeWeek, eerste)).toBeNull();
    expect(afspraakVenster(a, volgende, eerste)).toEqual({ van: eerste, tot: volgende.tot });
    expect(afspraakVenster(a, daarna, eerste)).toEqual(daarna);
    expect(vensterLabel({ van: eerste, tot: volgende.tot })).toBe('13 t/m 20 december');
    expect(vensterKort({ van: eerste, tot: volgende.tot })).toBe('13-12 t/m 20-12');
    // zonder eerste_tot: gewoon de week, mits gestart
    expect(afspraakVenster({}, dezeWeek, eerste)).toEqual(dezeWeek);
    expect(afspraakVenster({}, dezeWeek, null)).toBeNull();
    expect(afspraakVenster({}, dezeWeek, '2026-12-14T08:00:00.000Z')).toBeNull();
  });
});
