import { describe, expect, it } from 'vitest';
import { heeftOokInteresse, kruisverkoopLead, ookInteresseUitBody, voorgesteldeBranches } from '../ookInteresse';

const BESTAAND = ['warmtepomp', 'zonnepanelen', 'thuisbatterij', 'airco', 'laadpaal', 'isolatie'];

describe('ook interesse uit het formulier', () => {
  it('leest het antwoord, ook onder een net andere naam, en negeert lege waarden', () => {
    expect(ookInteresseUitBody({ ook_interesse: 'Warmtepomp' })).toBe('Warmtepomp');
    expect(ookInteresseUitBody({ 'Ook interesse in?': ['warmtepomp', 'airco'] })).toBe('warmtepomp, airco');
    expect(ookInteresseUitBody({ ook_interesse_andere_producten: 'ja,_een_warmtepomp' })).toBe('ja, een warmtepomp');
    expect(ookInteresseUitBody({ ook_interesse: '  ' })).toBeNull();
    expect(ookInteresseUitBody({ reden_thuisbatterij: 'x' })).toBeNull();
  });
  it('nee, geen en alleen tellen niet als interesse', () => {
    for (const a of ['Nee', 'nee, alleen een thuisbatterij', 'Geen', 'Alleen thuisbatterij', 'n.v.t.', '', null]) {
      expect(heeftOokInteresse(a)).toBe(false);
    }
    for (const a of ['Warmtepomp', 'Ja, zonnepanelen', 'airco en laadpaal']) expect(heeftOokInteresse(a)).toBe(true);
  });
  it('stelt branches voor, zonder de eigen branche', () => {
    expect(voorgesteldeBranches('Ja, een warmtepomp en zonnepanelen', 'thuisbatterij', BESTAAND)).toEqual(['warmtepomp', 'zonnepanelen']);
    expect(voorgesteldeBranches('thuisbatterij en airco', 'domogo_thuisbatterij', BESTAAND)).toEqual(['airco']);
    expect(voorgesteldeBranches('Nee', 'thuisbatterij', BESTAAND)).toEqual([]);
    expect(voorgesteldeBranches('kozijnen', 'thuisbatterij', BESTAAND)).toEqual([]);
  });
  it('kruisverkoop-lead neemt alleen contact en adres over', () => {
    const l = kruisverkoopLead({ bron: 'zapier', naam_klant: 'Piet', email: 'p@x.nl', lat: 52, lng: 5, custom_fields: { termijn: 'zsm' }, meta_campaign_id: '1', notities: 'x' }, 'warmtepomp', '2026-12-16');
    expect(l).toMatchObject({ naam_klant: 'Piet', email: 'p@x.nl', lat: 52, lng: 5, branch: 'warmtepomp', bron: 'zapier', custom_fields: {}, notities: '', wervingsdatum: '2026-12-16' });
    expect(l).not.toHaveProperty('meta_campaign_id');
  });
});
