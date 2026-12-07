import { describe, expect, it } from 'vitest';
import { LEGE_TELLING, STATUS_BIJ_UITKOMST, opnieuwProberenOm, samenvatting } from '../belronde';

/* Nederlandse wintertijd: UTC+1. */
describe('opnieuwProberenOm', () => {
  it('overdag: over twee uur, afgerond op het kwartier', () => {
    expect(opnieuwProberenOm(new Date('2026-12-08T09:07:00Z'))).toBe('2026-12-08T11:15:00.000Z'); // 10:07 → 12:15
  });
  it('tot en met 20:00 nog dezelfde dag', () => {
    expect(opnieuwProberenOm(new Date('2026-12-08T17:00:00Z'))).toBe('2026-12-08T19:00:00.000Z'); // 18:00 → 20:00
  });
  it('later: volgende dag om 10:00', () => {
    expect(opnieuwProberenOm(new Date('2026-12-08T18:30:00Z'))).toBe('2026-12-09T09:00:00.000Z'); // 19:30 → wo 10:00
  });
  it('zaterdagavond: maandag 10:00, nooit zondag', () => {
    expect(opnieuwProberenOm(new Date('2026-12-12T19:00:00Z'))).toBe('2026-12-14T09:00:00.000Z');
    expect(opnieuwProberenOm(new Date('2026-12-13T12:00:00Z'))).toBe('2026-12-14T09:00:00.000Z');
  });
  it('vroeg in de ochtend: diezelfde dag 10:00', () => {
    expect(opnieuwProberenOm(new Date('2026-12-08T04:00:00Z'))).toBe('2026-12-08T09:00:00.000Z'); // 05:00 → 07:00 → 10:00
  });
  it('zomertijd klopt ook', () => {
    expect(opnieuwProberenOm(new Date('2026-07-08T19:00:00Z'))).toBe('2026-07-09T08:00:00.000Z'); // 21:00 → do 10:00 (UTC+2)
  });
});

describe('uitkomsten', () => {
  it('fout nummer en overslaan veranderen geen status', () => {
    expect(STATUS_BIJ_UITKOMST.fout_nummer).toBeUndefined();
    expect(STATUS_BIJ_UITKOMST.overgeslagen).toBeUndefined();
    expect(STATUS_BIJ_UITKOMST.geen_interesse).toBe('afgewezen');
  });
  it('samenvatting telt overslaan niet als gebeld', () => {
    expect(samenvatting({ ...LEGE_TELLING, gesproken: 3, afspraak: 1, geen_gehoor: 4, overgeslagen: 2 }))
      .toBe('8 leads gebeld: 3 gesproken, 1 afspraak, 4 geen gehoor');
    expect(samenvatting({ ...LEGE_TELLING, overgeslagen: 1 })).toBe('0 leads gebeld');
  });
});
