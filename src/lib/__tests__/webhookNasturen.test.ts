import { describe, expect, it } from 'vitest';
import { inAchterstand, lopendNasturen, rondeVandaag } from '../integrations/outboundWebhook/nasturen';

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
  it('hooguit één ronde per dag', () => {
    expect(rondeVandaag(N, '2026-12-15')).toBe(true);
    expect(rondeVandaag({ ...N, laatste_dag: '2026-12-15' }, '2026-12-15')).toBe(false);
  });
});
