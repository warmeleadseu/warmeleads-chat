import { describe, expect, it } from 'vitest';
import {
  factuurItem,
  factuurTerm,
  klantFilter,
  leadFilter,
  leadItem,
  lijktPostcode,
  lijktTelefoon,
  normaliseer,
  prospectFilter,
  veiligeTerm,
} from '../zoeken';

describe('zoeken door het CRM', () => {
  it('maakt de zoekterm veilig voor een PostgREST-filter', () => {
    expect(veiligeTerm('Jansen, (B.V.)')).toBe('Jansen B.V.');
    expect(veiligeTerm('50%_korting')).toBe('50\\%\\_korting');
  });

  it('herkent telefoonnummers en postcodes', () => {
    expect(lijktTelefoon('06-12 34 56 78')).toBe(true);
    expect(lijktTelefoon('+31 6 1234 5678')).toBe(true);
    expect(lijktTelefoon('1234')).toBe(false);
    expect(lijktTelefoon('Jansen 06')).toBe(false);
    expect(lijktPostcode('1566 sc')).toBe(true);
    expect(lijktPostcode('1566SC')).toBe(true);
    expect(lijktPostcode('15666')).toBe(false);
  });

  it('zoekt leads op telefoon in alle varianten, en op postcode met en zonder spatie', () => {
    const tel = leadFilter('0612345678');
    expect(tel).toContain('telefoonnummer.ilike.%0612345678%');
    expect(tel).toContain('telefoonnummer.ilike.%31612345678%');
    const pc = leadFilter('1566sc');
    expect(pc).toContain('postcode.ilike.%1566sc%');
    expect(pc).toContain('postcode.ilike.%1566 sc%');
    expect(leadFilter('Jansen')).toBe('naam_klant.ilike.%Jansen%,email.ilike.%Jansen%');
  });

  it('zoekt klanten en prospects op naam, contactpersoon, e-mail en telefoon', () => {
    expect(klantFilter('vdz')).toBe('name.ilike.%vdz%,contact_person.ilike.%vdz%,email.ilike.%vdz%');
    expect(prospectFilter('0201234567')).toContain('phone.ilike.%0201234567%');
  });

  it('zoekt facturen alleen op een nummer', () => {
    expect(factuurTerm('2026110130')).toBe('2026110130');
    expect(factuurTerm('123')).toBeNull();
    expect(factuurTerm('Factuur 12')).toBeNull();
  });

  it('linkt naar de juiste plek', () => {
    expect(leadItem({ id: 'l1', naam_klant: 'Piet', telefoonnummer: '0612345678', plaatsnaam: 'Assendelft' }).href).toBe('/admin/leads?search=0612345678');
    expect(factuurItem({ id: 'f1', invoice_number: '2026110130', customer_id: 'k1', customer_name: 'VDZ', total_incl_btw: 1210, status: 'open' }))
      .toMatchObject({ titel: 'Factuur 2026110130', href: '/admin/customers?open=k1' });
    expect(factuurItem({ id: 'f1', invoice_number: '1', customer_id: 'k1', total_incl_btw: 1210, status: 'open' }).sub).toContain('Open');
  });

  it('vergelijkt paginanamen zonder accenten en hoofdletters', () => {
    expect(normaliseer('Bédrijfsgegevens ')).toBe('bedrijfsgegevens');
  });
});
