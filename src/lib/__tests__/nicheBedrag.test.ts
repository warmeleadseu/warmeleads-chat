import { describe, expect, it } from 'vitest';
import { leesNicheBedrag, NICHE_RESEARCH_MAX_BEDRAG, NICHE_RESEARCH_STANDAARD_BEDRAG } from '../nicheResearch';

describe('leesNicheBedrag', () => {
  it('valt terug op het standaardbedrag als er niets is ingevuld', () => {
    for (const leeg of [undefined, null, '', '   ']) {
      expect(leesNicheBedrag(leeg)).toEqual({ ok: true, bedrag: NICHE_RESEARCH_STANDAARD_BEDRAG });
    }
  });

  it('accepteert getallen en tekst met komma of punt', () => {
    expect(leesNicheBedrag(1500)).toEqual({ ok: true, bedrag: 1500 });
    expect(leesNicheBedrag('2500')).toEqual({ ok: true, bedrag: 2500 });
    expect(leesNicheBedrag('1250,50')).toEqual({ ok: true, bedrag: 1250.5 });
    expect(leesNicheBedrag('1250.5')).toEqual({ ok: true, bedrag: 1250.5 });
    expect(leesNicheBedrag('1.250,50')).toEqual({ ok: true, bedrag: 1250.5 });
    expect(leesNicheBedrag('€ 750')).toEqual({ ok: true, bedrag: 750 });
    // Punt als duizendtalscheiding (zoals in het Nederlands), geen €1,50
    expect(leesNicheBedrag('1.500')).toEqual({ ok: true, bedrag: 1500 });
    expect(leesNicheBedrag('12.500')).toEqual({ ok: true, bedrag: 12500 });
  });

  it('rondt af op centen', () => {
    expect(leesNicheBedrag(999.999)).toEqual({ ok: true, bedrag: 1000 });
    expect(leesNicheBedrag('100,456')).toEqual({ ok: true, bedrag: 100.46 });
  });

  it('weigert nul, negatief, onzin en te hoge bedragen', () => {
    expect(leesNicheBedrag(0).ok).toBe(false);
    expect(leesNicheBedrag(-50).ok).toBe(false);
    expect(leesNicheBedrag('abc').ok).toBe(false);
    expect(leesNicheBedrag('12-3').ok).toBe(false);
    expect(leesNicheBedrag(Number.NaN).ok).toBe(false);
    expect(leesNicheBedrag({}).ok).toBe(false);
    expect(leesNicheBedrag(NICHE_RESEARCH_MAX_BEDRAG + 1).ok).toBe(false);
    expect(leesNicheBedrag(NICHE_RESEARCH_MAX_BEDRAG)).toEqual({ ok: true, bedrag: NICHE_RESEARCH_MAX_BEDRAG });
  });
});
