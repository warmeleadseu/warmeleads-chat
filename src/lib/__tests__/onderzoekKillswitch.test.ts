import { describe, expect, it } from 'vitest';
import { killswitchMoetAfgaan, leesStopNaLeads, stopAantalBereikt, vervolgbatchFout } from '../onderzoekKillswitch';
import { getBatchProgressView } from '../batchDeliveryModel';

const onderzoek = { batch_kind: 'niche_research', status: 'active', stop_na_leads: 50, leads_delivered: 49, killswitch_op: null };

describe('killswitch onderzoeksbatch', () => {
  it('gaat pas af bij het stopaantal', () => {
    expect(killswitchMoetAfgaan(onderzoek)).toBe(false);
    expect(killswitchMoetAfgaan({ ...onderzoek, leads_delivered: 50 })).toBe(true);
    expect(killswitchMoetAfgaan({ ...onderzoek, leads_delivered: 61 })).toBe(true);
  });

  it('gaat niet af zonder stopaantal, bij andere batches, niet-actief of als hij al afging', () => {
    expect(killswitchMoetAfgaan({ ...onderzoek, stop_na_leads: null, leads_delivered: 500 })).toBe(false);
    expect(killswitchMoetAfgaan({ ...onderzoek, batch_kind: 'leads', leads_delivered: 50 })).toBe(false);
    expect(killswitchMoetAfgaan({ ...onderzoek, status: 'paused', leads_delivered: 50 })).toBe(false);
    expect(killswitchMoetAfgaan({ ...onderzoek, leads_delivered: 50, killswitch_op: '2026-12-11T10:00:00Z' })).toBe(false);
  });

  it('stopAantalBereikt kijkt niet naar de status', () => {
    expect(stopAantalBereikt({ batch_kind: 'niche_research', stop_na_leads: 10, leads_delivered: 10 })).toBe(true);
    expect(stopAantalBereikt({ batch_kind: 'niche_research', stop_na_leads: 10, leads_delivered: 9 })).toBe(false);
  });

  it('leest het stopaantal', () => {
    expect(leesStopNaLeads('')).toEqual({ ok: true, waarde: null });
    expect(leesStopNaLeads(null)).toEqual({ ok: true, waarde: null });
    expect(leesStopNaLeads('75')).toEqual({ ok: true, waarde: 75 });
    expect(leesStopNaLeads(0).ok).toBe(false);
    expect(leesStopNaLeads('2.5').ok).toBe(false);
    expect(leesStopNaLeads('abc').ok).toBe(false);
  });
});

describe('vervolgbatch', () => {
  const o = { id: 'o', customer_id: 'k1' };
  const goed = { id: 'v', customer_id: 'k1', batch_kind: 'leads', status: 'paused' };

  it('accepteert een gepauzeerde of onbetaalde gewone batch van dezelfde klant', () => {
    expect(vervolgbatchFout(o, goed)).toBeNull();
    expect(vervolgbatchFout(o, { ...goed, status: 'pending_payment' })).toBeNull();
  });

  it('weigert al het andere', () => {
    expect(vervolgbatchFout(o, null)).not.toBeNull();
    expect(vervolgbatchFout(o, { ...goed, id: 'o' })).not.toBeNull();
    expect(vervolgbatchFout(o, { ...goed, customer_id: 'k2' })).not.toBeNull();
    expect(vervolgbatchFout(o, { ...goed, batch_kind: 'niche_research' })).not.toBeNull();
    expect(vervolgbatchFout(o, { ...goed, status: 'active' })).not.toBeNull();
    expect(vervolgbatchFout(o, { ...goed, status: 'completed' })).not.toBeNull();
  });
});

describe('voortgang onderzoeksbatch', () => {
  it('toont het stopaantal als het is ingesteld', () => {
    const v = getBatchProgressView({ batch_kind: 'niche_research', batch_size: 1, leads_delivered: 33, stop_na_leads: 50 });
    expect(v.primaryLabel).toBe('33 / 50 onderzoeksleads');
    expect(v.secondaryLabel).toBe('Stopt bij 50');
    expect(v.remaining).toBe(17);
  });

  it('blijft doorlopend zonder stopaantal', () => {
    const v = getBatchProgressView({ batch_kind: 'niche_research', batch_size: 1, leads_delivered: 33 });
    expect(v.primaryLabel).toBe('33 onderzoeksleads');
    expect(v.secondaryLabel).toBeNull();
  });
});
