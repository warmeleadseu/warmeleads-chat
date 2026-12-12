import { describe, expect, it } from 'vitest';
import { bestedingGrensBereikt, bestedingVanaf, killswitchMoetAfgaan, leesBestedingCampagneNaam, leesStopBijBesteding, leesStopNaLeads, somBestedingPerCampagne, stopAantalBereikt, vervolgbatchFout } from '../onderzoekKillswitch';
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

describe('bedraggrens (of-of met het aantal leads)', () => {
  const b = { batch_kind: 'niche_research', status: 'active', stop_na_leads: 80, leads_delivered: 40, stop_bij_besteding: '1600.00', besteding_stand: '416.22', killswitch_op: null };

  it('gaat af bij welke grens het eerst gehaald wordt', () => {
    expect(killswitchMoetAfgaan(b)).toBe(false);
    expect(killswitchMoetAfgaan({ ...b, besteding_stand: '1600.00' })).toBe(true);
    expect(killswitchMoetAfgaan({ ...b, besteding_stand: 1612.4 })).toBe(true);
    expect(killswitchMoetAfgaan({ ...b, leads_delivered: 80 })).toBe(true);
  });

  it('werkt ook met alleen een bedraggrens', () => {
    expect(killswitchMoetAfgaan({ ...b, stop_na_leads: null, leads_delivered: 500 })).toBe(false);
    expect(killswitchMoetAfgaan({ ...b, stop_na_leads: null, besteding_stand: 1700 })).toBe(true);
  });

  it('gaat niet af zonder opgehaalde stand', () => {
    expect(bestedingGrensBereikt({ batch_kind: 'niche_research', stop_bij_besteding: 1600, besteding_stand: null })).toBe(false);
    expect(bestedingGrensBereikt({ batch_kind: 'leads', stop_bij_besteding: 1600, besteding_stand: 2000 })).toBe(false);
  });

  it('leest het bedrag', () => {
    expect(leesStopBijBesteding('')).toEqual({ ok: true, waarde: null });
    expect(leesStopBijBesteding('1600')).toEqual({ ok: true, waarde: 1600 });
    expect(leesStopBijBesteding('1599,955')).toEqual({ ok: true, waarde: 1599.96 });
    expect(leesStopBijBesteding(0).ok).toBe(false);
    expect(leesStopBijBesteding('veel').ok).toBe(false);
  });

  it('telt vanaf de aanmaakdag in Nederlandse tijd, of de latere startdatum', () => {
    expect(bestedingVanaf({ created_at: '2026-12-09T13:17:38Z' })).toBe('2026-12-09');
    expect(bestedingVanaf({ created_at: '2026-12-09T23:30:00Z' })).toBe('2026-12-10');
    expect(bestedingVanaf({ created_at: '2026-12-09T13:17:38Z', starts_at: '2026-12-12T08:00:00Z' })).toBe('2026-12-12');
  });

  it('toont beide grenzen in de voortgang', () => {
    const v = getBatchProgressView({ batch_kind: 'niche_research', batch_size: 1, leads_delivered: 40, stop_na_leads: 80, stop_bij_besteding: '1600.00', besteding_stand: '416.22' });
    expect(v.primaryLabel).toBe('40 / 80 onderzoeksleads');
    expect(v.secondaryLabel).toBe('Stopt bij 80 leads of €416 / €1.600');
  });

  it('leest het naamdeel voor de besteding', () => {
    expect(leesBestedingCampagneNaam(null)).toEqual({ ok: true, waarde: null });
    expect(leesBestedingCampagneNaam('   ')).toEqual({ ok: true, waarde: null });
    expect(leesBestedingCampagneNaam('  DOMOGO  ')).toEqual({ ok: true, waarde: 'DOMOGO' });
    expect(leesBestedingCampagneNaam('ab').ok).toBe(false);
    expect(leesBestedingCampagneNaam('x'.repeat(101)).ok).toBe(false);
    expect(leesBestedingCampagneNaam(12).ok).toBe(false);
  });

  it('telt een campagne die gekoppeld én op naam gevonden is maar één keer', () => {
    expect(somBestedingPerCampagne([
      { campaign_id: '1', spend: '215.46' },
      { campaign_id: '2', spend: '205.96' },
      { campaign_id: '1', spend: '215.46' },
      { campaign_id: '3', spend: '65.95' },
    ])).toBe(487.37);
    expect(somBestedingPerCampagne([])).toBe(0);
  });
});
