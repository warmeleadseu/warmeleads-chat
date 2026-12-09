import { describe, expect, it } from 'vitest';
import { beoordeelDomogo, bouwDomogoPayload, bouwDomogoTestPayload, domogoTelefoon, leesDomogoSleutel } from '../integrations/partners/domogo';
import { partnerOpId, partnerOpProvider } from '../integrations/partners/registry';

/* Verzonnen sleutel; nooit een echte sleutel van een klant in de code. */
const NEP = 'dfk_abcDEF123_ghiJKL456-mnoPQR789stuVWX0';

const lead = {
  id: 'lead-1', branch: 'domogo_thuisbatterij', naam_klant: 'Ron van Wielink', email: 'ron@example.com', telefoonnummer: '+31612345678',
  postcode: '3542 aw', huisnummer: '66b', plaatsnaam: 'Utrecht', provincie: 'Utrecht', land: 'NL', created_at: '2026-12-09T13:00:00Z',
  custom_fields: {
    zonnepanelen: 'Ja', koophuis: 'Ja', reden_thuisbatterij: 'Kostenbesparing', termijn: 'Binnen 3 maanden',
    meta_lead_form_id: '123456789', max_customer_assignments: 1,
  },
};
const ctx = { straat: 'Savannahweg', brancheNaam: 'Domogo: Thuisbatterij', toegestaneVelden: [] };
const antwoord = (status: number, body = '') => ({ status, body, timeout: false, netwerkfout: false, retryAfter: null });

describe('Domogo', () => {
  it('leest de sleutel, ook met "Bearer " of aanhalingstekens, en weigert al het andere', () => {
    expect(leesDomogoSleutel(NEP)).toBe(NEP);
    expect(leesDomogoSleutel(` "Bearer ${NEP}" `)).toBe(NEP);
    expect(leesDomogoSleutel('abc_' + NEP.slice(4))).toBeNull();
    expect(leesDomogoSleutel('dfk_kort')).toBeNull();
    expect(leesDomogoSleutel('https://evil.example/x')).toBeNull();
  });

  it('is geregistreerd als partner', () => {
    expect(partnerOpId('domogo')?.naam).toBe('Domogo');
    expect(partnerOpProvider('partner_domogo')?.id).toBe('domogo');
  });

  it('zet telefoonnummers om naar 06-notatie', () => {
    expect(domogoTelefoon('+31612345678')).toBe('0612345678');
    expect(domogoTelefoon('0031 6 1234 5678')).toBe('0612345678');
    expect(domogoTelefoon('06-12345678')).toBe('0612345678');
    expect(domogoTelefoon('+32471234567')).toBe('+32471234567');
    expect(domogoTelefoon(null)).toBe('');
  });

  it('bouwt de payload met exact de velden van Domogo en zonder interne velden', () => {
    const p = bouwDomogoPayload(lead, ctx) as { payload: Record<string, string> };
    expect(Object.keys(p)).toEqual(['payload']);
    expect(Object.keys(p.payload).sort()).toEqual([
      'achternaam', 'email', 'externe_id', 'externe_verzameling', 'huisnummer', 'koophuis', 'land', 'plaats',
      'postcode', 'reden_thuisbatterij', 'straat', 'telefoon', 'termijn', 'toevoeging', 'voornaam', 'zonnepanelen',
    ]);
    expect(p.payload).toMatchObject({
      voornaam: 'Ron', achternaam: 'van Wielink', email: 'ron@example.com', telefoon: '0612345678',
      straat: 'Savannahweg', huisnummer: '66', toevoeging: 'b', postcode: '3542AW', plaats: 'Utrecht', land: 'Nederland',
      zonnepanelen: 'Ja', koophuis: 'Ja', reden_thuisbatterij: 'Kostenbesparing', termijn: 'Binnen 3 maanden',
      externe_id: 'lead-1', externe_verzameling: 'WarmeLeads - Domogo: Thuisbatterij',
    });
    for (const v of Object.values(p.payload)) expect(typeof v).toBe('string');
    expect(JSON.stringify(p)).not.toContain('meta_lead_form_id');
    expect(JSON.stringify(p)).not.toContain('max_customer_assignments');
  });

  it('laat ontbrekende vragen leeg en valt voor de straat terug op het formulier', () => {
    const p = bouwDomogoPayload(
      { ...lead, branch: 'thuisbatterij', custom_fields: { zonnepanelen: 'Nee', straat: 'Kattegat' } },
      { ...ctx, straat: null, brancheNaam: null },
    ) as { payload: Record<string, string> };
    expect(p.payload.koophuis).toBe('');
    expect(p.payload.termijn).toBe('');
    expect(p.payload.straat).toBe('Kattegat');
    expect(p.payload.externe_verzameling).toBe('WarmeLeads');
  });

  it('testlead is herkenbaar als test', () => {
    const p = bouwDomogoTestPayload() as { payload: Record<string, string> };
    expect(p.payload.voornaam).toBe('TEST');
    expect(p.payload.externe_id).toBe('warmeleads-testlevering');
    expect(p.payload.email).toBe('test@warmeleads.eu');
  });

  it('beoordeelt antwoorden', () => {
    expect(beoordeelDomogo(antwoord(201)).soort).toBe('gelukt');
    expect(beoordeelDomogo(antwoord(401)).soort).toBe('blijvend');
    expect(beoordeelDomogo(antwoord(422, '{"error":"telefoon ongeldig"}'))).toMatchObject({ soort: 'blijvend' });
    expect(beoordeelDomogo(antwoord(503)).soort).toBe('tijdelijk');
    expect(beoordeelDomogo(antwoord(429)).soort).toBe('tijdelijk');
    expect(beoordeelDomogo({ ...antwoord(0), timeout: true }).soort).toBe('tijdelijk');
  });
});
