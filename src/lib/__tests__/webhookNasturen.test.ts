import { describe, expect, it } from 'vitest';
import { inAchterstand, lopendNasturen, portieNu, vandaagVerstuurd } from '../integrations/outboundWebhook/nasturen';

const N = { per_dag: 23, tot: '2026-12-14T11:00:00.000Z' };

describe('webhook nasturen', () => {
  it('alleen toewijzingen van vóór het startmoment zijn achterstand', () => {
    expect(inAchterstand({ nasturen: N }, '2026-12-02T15:34:22Z')).toBe(true);
    expect(inAchterstand({ nasturen: N }, '2026-12-14T12:00:00Z')).toBe(false);
    expect(inAchterstand({}, '2026-12-02T15:34:22Z')).toBe(false);
    expect(inAchterstand({ nasturen: N }, null)).toBe(false);
  });

  it('een afgeronde of ongeldige instelling loopt niet meer', () => {
    expect(lopendNasturen({ nasturen: { ...N, klaar_op: '2026-12-17T08:00:00Z' } })).toBeNull();
    expect(lopendNasturen({ nasturen: { ...N, per_dag: 0 } })).toBeNull();
    expect(lopendNasturen({ nasturen: { ...N, tot: 'gisteren' } })).toBeNull();
    expect(inAchterstand({ nasturen: { ...N, klaar_op: '2026-12-17T08:00:00Z' } }, '2026-12-02T15:34:22Z')).toBe(false);
  });

  it('verspreidt per_dag gelijkmatig over 09:00 t/m 20:00', () => {
    let n = { ...N, laatste_dag: '2026-12-14', vandaag_verstuurd: 23 };
    const porties: number[] = [];
    for (let uur = 0; uur < 24; uur++) {
      const p = portieNu(n, '2026-12-15', uur);
      porties.push(p);
      n = { ...n, laatste_dag: '2026-12-15', vandaag_verstuurd: vandaagVerstuurd(n, '2026-12-15') + p };
    }
    expect(porties.slice(0, 9).every(p => p === 0)).toBe(true);
    expect(porties.slice(21).every(p => p === 0)).toBe(true);
    expect(porties.reduce((a, b) => a + b, 0)).toBe(23);
    expect(Math.max(...porties)).toBe(2);
  });

  it('niets meer als het dagaantal al is gehaald', () => {
    expect(portieNu({ ...N, laatste_dag: '2026-12-14', vandaag_verstuurd: 23 }, '2026-12-14', 15)).toBe(0);
    expect(vandaagVerstuurd({ ...N, laatste_dag: '2026-12-14', vandaag_verstuurd: 23 }, '2026-12-15')).toBe(0);
  });
});
