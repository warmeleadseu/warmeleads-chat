import { describe, expect, it } from 'vitest';
import { veldSleutel, veldenUitWebhook } from '../webhookVelden';

const VAST = new Set(['naam_klant', 'email', 'telefoonnummer', 'postcode', 'branch']);
const DOMOGO = ['reden_thuisbatterij', 'termijn', 'zonnepanelen', 'koophuis'];

describe('branchevelden uit de webhook', () => {
  it('herkent een veld dat net anders geschreven is', () => {
    expect(veldSleutel('Reden thuisbatterij?')).toBe('reden_thuisbatterij');
    expect(veldSleutel(' reden_thuisbatterij ')).toBe('reden_thuisbatterij');
    const r = veldenUitWebhook({ naam_klant: 'Jan', 'Reden thuisbatterij': 'Besparen', termijn: 'Binnen 3 maanden' }, DOMOGO, VAST);
    expect(r.velden).toEqual({ reden_thuisbatterij: 'Besparen', termijn: 'Binnen 3 maanden' });
    expect(r.onbekend).toEqual([]);
  });

  it('meldt lege en onbekende velden', () => {
    const r = veldenUitWebhook({ email: 'a@b.nl', reden_thuisbatterij: '', koophuis: 'Ja', 'wat is uw reden': 'x' }, DOMOGO, VAST);
    expect(r.velden).toEqual({ koophuis: 'Ja' });
    expect(r.leeg).toEqual(['reden_thuisbatterij']);
    expect(r.onbekend).toEqual(['wat is uw reden']);
  });

  it('exacte naam gaat voor, lijsten worden tekst', () => {
    const r = veldenUitWebhook({ 'Termijn': 'later', termijn: 'nu', zonnepanelen: ['Ja', '12'] }, DOMOGO, VAST);
    expect(r.velden).toEqual({ termijn: 'nu', zonnepanelen: 'Ja, 12' });
  });
});
