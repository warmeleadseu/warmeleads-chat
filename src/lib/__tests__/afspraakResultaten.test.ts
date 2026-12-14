import { describe, expect, it } from 'vitest';
import {
  bepaalActie,
  bouwAfspraakFactuur,
  bouwHerinneringMail,
  bouwOverzichtMail,
  bouwVrijdagMail,
  dezeWeek,
  isVrijdagMoment,
  leesAfspraakInstelling,
  nogInTeVullen,
  nlMiddernacht,
  pasToe,
  resultaatTekst,
  stelOverzichtSamen,
  vorigeWeek,
  wachtOpResultaat,
  weekLabel,
  type AfspraakResultatenInstelling,
  type AfspraakRij,
} from '../afspraakResultaten';

const PARTNER = '5bb1dfc6-def7-4067-9723-e0713cc08c74';
const INST: AfspraakResultatenInstelling = {
  partner_customer_id: PARTNER,
  klant_naam: 'Thuisbatterijprijzen.com',
  ontvangers: ['info@warmeleads.eu'],
  herinnering_ontvangers: ['quinten@infinite-scale.be'],
  prijzen: { thuisbatterij: 115, warmtepomp: 125 },
  rompslomp: { company_id: 99334194, contact_id: 587405152, vat_type_id: 701184043, template_id: 933809139 },
  start_week: '2026-12-14',
};

let n = 0;
function rij(r: Partial<AfspraakRij>): AfspraakRij {
  n++;
  return {
    assignment_id: `a${n}`, lead_id: `l${n}`, naam: `Lead ${n}`, plaats: 'Arnhem', branch: 'thuisbatterij',
    afspraak_op: null, resultaat: null, verplaatst_van: null, gefactureerd_week: null, ...r,
  };
}
const WEEK = { van: '2026-12-14', tot: '2026-12-20' };

describe('leesAfspraakInstelling', () => {
  it('leest een geldige instelling', () => {
    const i = leesAfspraakInstelling(JSON.stringify({ ...INST, ontvangers: ['Info@WarmeLeads.eu', 'geen-adres'], prijzen: { thuisbatterij: 115, fout: -1 } }));
    expect(i?.ontvangers).toEqual(['info@warmeleads.eu']);
    expect(i?.prijzen).toEqual({ thuisbatterij: 115 });
    expect(i?.rompslomp?.contact_id).toBe(587405152);
  });
  it('leest de grens (vanaf) als die geldig is', () => {
    expect(leesAfspraakInstelling(JSON.stringify({ ...INST, vanaf: '2026-12-06' }))?.vanaf).toBe('2026-12-06');
    expect(leesAfspraakInstelling(JSON.stringify({ ...INST, vanaf: 'gisteren' }))?.vanaf).toBeUndefined();
  });
  it('staat uit zonder partner, prijzen of startweek', () => {
    expect(leesAfspraakInstelling(null)).toBeNull();
    expect(leesAfspraakInstelling('{kapot')).toBeNull();
    expect(leesAfspraakInstelling(JSON.stringify({ ...INST, partner_customer_id: 'x' }))).toBeNull();
    expect(leesAfspraakInstelling(JSON.stringify({ ...INST, prijzen: {} }))).toBeNull();
    expect(leesAfspraakInstelling(JSON.stringify({ ...INST, start_week: '2026-02-30' }))).toBeNull();
  });
});

describe('weken en momenten', () => {
  it('vorige week is maandag t/m zondag van de week ervoor (Nederlandse tijd)', () => {
    expect(vorigeWeek(new Date('2026-12-21T19:00:00Z'))).toEqual(WEEK);
    expect(vorigeWeek(new Date('2026-12-22T19:00:00Z'))).toEqual(WEEK);
    /* Zondag 23:30 in Nederland is nog dezelfde week. */
    expect(vorigeWeek(new Date('2026-12-20T22:30:00Z'))).toEqual({ van: '2026-12-07', tot: '2026-12-13' });
    /* Maandag 00:30 in Nederland is al de volgende. */
    expect(vorigeWeek(new Date('2026-12-20T23:30:00Z'))).toEqual(WEEK);
  });
  it('middernacht in Nederland, winter en zomer', () => {
    expect(nlMiddernacht('2026-12-06')).toBe('2026-12-05T23:00:00.000Z');
    expect(nlMiddernacht('2027-06-14')).toBe('2027-06-13T22:00:00.000Z');
  });
  it('labels', () => {
    expect(weekLabel(WEEK)).toBe('14 t/m 20 december');
    expect(weekLabel({ van: '2026-12-28', tot: '2027-01-03' })).toBe('28 december t/m 3 januari');
  });
});

describe('bepaalActie', () => {
  const basis = { afgerond: false, open: 0, startWeek: '2026-12-14', week: WEEK };
  it('maandag 20:00: afronden als alles is ingevuld, anders herinneren', () => {
    expect(bepaalActie(new Date('2026-12-21T19:00:00Z'), basis)).toBe('afronden');
    expect(bepaalActie(new Date('2026-12-21T19:00:00Z'), { ...basis, open: 2 })).toBe('herinnering');
  });
  it('dinsdag 20:00: altijd afronden', () => {
    expect(bepaalActie(new Date('2026-12-22T19:00:00Z'), { ...basis, open: 2 })).toBe('afronden');
  });
  it('andere uren, dagen, afgeronde weken en weken vóór de start doen niets', () => {
    expect(bepaalActie(new Date('2026-12-21T18:00:00Z'), basis)).toBe('niets'); // 19:00 NL
    expect(bepaalActie(new Date('2026-12-23T19:00:00Z'), basis)).toBe('niets');
    expect(bepaalActie(new Date('2026-12-21T19:00:00Z'), { ...basis, afgerond: true })).toBe('niets');
    expect(bepaalActie(new Date('2026-12-14T19:00:00Z'), { ...basis, week: { van: '2026-12-07', tot: '2026-12-13' } })).toBe('niets');
  });
  it('zomertijd: 18:00 UTC is 20:00 in Nederland', () => {
    expect(bepaalActie(new Date('2027-06-14T18:00:00Z'), { ...basis, week: { van: '2027-06-07', tot: '2027-06-13' } })).toBe('afronden');
    expect(bepaalActie(new Date('2027-06-14T19:00:00Z'), { ...basis, week: { van: '2027-06-07', tot: '2027-06-13' } })).toBe('niets');
  });
});

describe('vrijdag', () => {
  it('vrijdag 16:00 NL over de lopende week, vanaf de startweek', () => {
    expect(dezeWeek(new Date('2026-12-18T15:00:00Z'))).toEqual(WEEK);
    expect(isVrijdagMoment(new Date('2026-12-18T15:00:00Z'), '2026-12-14')).toBe(true);
    expect(isVrijdagMoment(new Date('2026-12-18T14:00:00Z'), '2026-12-14')).toBe(false);
    expect(isVrijdagMoment(new Date('2026-12-19T15:00:00Z'), '2026-12-14')).toBe(false);
    expect(isVrijdagMoment(new Date('2026-12-11T15:00:00Z'), '2026-12-14')).toBe(false);
    expect(isVrijdagMoment(new Date('2027-06-18T14:00:00Z'), '2026-12-14')).toBe(true); // zomertijd
  });
  it('noemt de deadline en de open afspraken, zonder bedragen', () => {
    const m = bouwVrijdagMail(INST, WEEK, [rij({ afspraak_op: '2026-12-19' }), rij({})], 'https://www.warmeleads.eu/portal?afspraken=1');
    expect(m.onderwerp).toBe('Afspraakresultaten 14 t/m 20 december bijwerken vóór maandag 20:00');
    expect(m.html).toContain('Maandag om 20:00');
    expect(m.html).toContain('2 afspraken');
    expect(m.html).not.toMatch(/€/);
    expect(bouwVrijdagMail(INST, WEEK, [], 'x').html).toContain('staat alles al bij');
  });
});

describe('pasToe', () => {
  const leeg = { afspraak_op: null, resultaat: null, verplaatst_van: null, gefactureerd_week: null };
  it('datum en resultaat zetten en ongedaan maken', () => {
    const a = pasToe(leeg, { afspraak_op: '2026-12-16' });
    expect(a).toEqual({ ok: true, stand: { ...leeg, afspraak_op: '2026-12-16' } });
    const b = pasToe({ ...leeg, afspraak_op: '2026-12-16' }, { resultaat: 'doorgegaan' });
    expect(b.ok && b.stand.resultaat).toBe('doorgegaan');
    const c = pasToe({ ...leeg, resultaat: 'doorgegaan' }, { resultaat: null });
    expect(c.ok && c.stand.resultaat).toBeNull();
  });
  it('verplaatst met nieuwe datum wordt weer een geplande afspraak', () => {
    const r = pasToe({ ...leeg, afspraak_op: '2026-12-16' }, { resultaat: 'verplaatst', nieuwe_datum: '2026-12-23' });
    expect(r).toEqual({ ok: true, stand: { ...leeg, afspraak_op: '2026-12-23', verplaatst_van: '2026-12-16', resultaat: null } });
  });
  it('verplaatst zonder datum blijft verplaatst', () => {
    const r = pasToe({ ...leeg, afspraak_op: '2026-12-16' }, { resultaat: 'verplaatst' });
    expect(r.ok && r.stand).toEqual({ ...leeg, afspraak_op: '2026-12-16', resultaat: 'verplaatst' });
  });
  it('weigert ongeldige datums en gefactureerde afspraken', () => {
    expect(pasToe(leeg, { afspraak_op: '2026-13-01' }).ok).toBe(false);
    expect(pasToe(leeg, { afspraak_op: '0002-12-14' }).ok).toBe(false);
    expect(pasToe({ ...leeg, afspraak_op: '2026-12-16' }, { resultaat: 'verplaatst', nieuwe_datum: '2026-12-16' }).ok).toBe(false);
    expect(pasToe({ ...leeg, resultaat: 'doorgegaan', gefactureerd_week: '2026-12-14' }, { resultaat: 'geannuleerd' }).ok).toBe(false);
  });
});

describe('overzicht en factuur', () => {
  const inWeek = rij({ naam: 'Jan <b>', afspraak_op: '2026-12-15', resultaat: 'doorgegaan' });
  const geannuleerd = rij({ afspraak_op: '2026-12-16', resultaat: 'geannuleerd' });
  const open = rij({ afspraak_op: '2026-12-19' });
  const verplaatst = rij({ afspraak_op: '2026-12-29', verplaatst_van: '2026-12-17' });
  const wp = rij({ branch: 'warmtepomp', afspraak_op: '2026-12-18', resultaat: 'doorgegaan' });
  const oudZonderDatum = rij({ resultaat: 'doorgegaan' });
  const eerdereWeekLaat = rij({ afspraak_op: '2026-12-02', resultaat: 'doorgegaan' });
  const alGefactureerd = rij({ afspraak_op: '2026-12-03', resultaat: 'doorgegaan', gefactureerd_week: '2026-12-07' });
  const andereBranche = rij({ branch: 'airco', afspraak_op: '2026-12-15', resultaat: 'doorgegaan' });
  const toekomst = rij({ afspraak_op: '2026-12-23' });
  const alle = [inWeek, geannuleerd, open, verplaatst, wp, oudZonderDatum, eerdereWeekLaat, alGefactureerd, andereBranche, toekomst];

  it('verdeelt over de week, nagekomen en de factuur', () => {
    const o = stelOverzichtSamen(alle, WEEK, INST.prijzen);
    expect(o.week.map(r => r.assignment_id)).toEqual([inWeek, andereBranche, geannuleerd, verplaatst, wp, open].map(r => r.assignment_id));
    expect(o.nagekomen.map(r => r.assignment_id)).toEqual([oudZonderDatum, eerdereWeekLaat].map(r => r.assignment_id));
    expect(o.factuur.map(r => r.assignment_id).sort()).toEqual([inWeek, wp, oudZonderDatum, eerdereWeekLaat].map(r => r.assignment_id).sort());
    expect(resultaatTekst(verplaatst, WEEK)).toBe('Verplaatst naar di 29 dec');
    expect(resultaatTekst(open, WEEK)).toBe('Nog niet ingevuld');
  });

  it('wacht op resultaat: datum voorbij en niets ingevuld', () => {
    expect(alle.filter(r => wachtOpResultaat(r, WEEK.tot)).map(r => r.assignment_id)).toEqual([open.assignment_id]);
    const zonderDatum = rij({});
    expect(nogInTeVullen(zonderDatum, WEEK.tot)).toBe(true);
    expect(nogInTeVullen(oudZonderDatum, WEEK.tot)).toBe(false);
    expect(nogInTeVullen(toekomst, WEEK.tot)).toBe(false);
  });

  it('de mails bevatten geen bedragen en ontsnappen namen', () => {
    const o = stelOverzichtSamen(alle, WEEK, INST.prijzen);
    const m = bouwOverzichtMail(INST, WEEK, o);
    expect(m.onderwerp).toBe('Afspraakresultaten Thuisbatterijprijzen.com: 14 t/m 20 december');
    expect(m.html).not.toMatch(/€|115|125/);
    expect(m.html).toContain('Jan &lt;b&gt;');
    expect(m.html).toContain('Nog niet ingevuld');
    const h = bouwHerinneringMail(INST, WEEK, [open], 'https://www.warmeleads.eu/portal?afspraken=1');
    expect(h.html).toContain('afspraken=1');
    expect(h.html).not.toMatch(/€/);
  });

  it('conceptfactuur: één regel per branche, zonder publiceren', () => {
    const o = stelOverzichtSamen(alle, WEEK, INST.prijzen);
    const f = bouwAfspraakFactuur(INST, INST.rompslomp!, WEEK, o.factuur) as { sales_invoice: Record<string, unknown> };
    const s = f.sales_invoice;
    expect(s.contact_id).toBe(587405152);
    expect(s.template_id).toBe(933809139);
    expect(s.api_reference).toBe('wl-afspr-5bb1dfc6-2026-12-14');
    expect(s.description).toBe('Factuur WarmeLeads - Thuisbatterijprijzen.com - 4 afspraken (14-12 t/m 20-12)');
    expect(s).not.toHaveProperty('_publish');
    expect(s.invoice_lines).toEqual([
      { description: 'Thuisbatterij-afspraken (doorgegaan) 14-12 t/m 20-12', price_per_unit: '115.00', quantity: '3.0', vat_type_id: 701184043 },
      { description: 'Warmtepomp-afspraken (doorgegaan) 14-12 t/m 20-12', price_per_unit: '125.00', quantity: '1.0', vat_type_id: 701184043 },
    ]);
    expect(bouwAfspraakFactuur(INST, INST.rompslomp!, WEEK, [open, alGefactureerd])).toBeNull();
  });
});
