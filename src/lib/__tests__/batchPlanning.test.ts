import { describe, expect, it } from 'vitest';
import {
  amsMoment,
  isOpenOp,
  minuutVanWeek,
  normaliseerPlanning,
  planningActie,
  planningSamenvatting,
  volgendeOpening,
  volgendeWissel,
  type Planning,
} from '../batchPlanning';

const nl = (ymd: string, tijd: string) => amsMoment(ymd, tijd);

/* 21 dec 2026 is een maandag. */
const maTotDo: Planning = {
  actief: true,
  vensters: [{ van_dag: 1, van: '07:00', tot_dag: 4, tot: '20:00' }],
  uitzonderingen: [],
};

describe('batchPlanning – tijd', () => {
  it('rekent Nederlandse tijd om, ook bij zomertijd', () => {
    expect(nl('2026-12-21', '07:00').toISOString()).toBe('2026-12-21T06:00:00.000Z');
    expect(nl('2027-03-29', '07:00').toISOString()).toBe('2027-03-29T05:00:00.000Z');
    expect(minuutVanWeek(nl('2026-12-21', '00:00'))).toBe(0);
    expect(minuutVanWeek(nl('2026-12-27', '23:59'))).toBe(7 * 1440 - 1);
  });
});

describe('batchPlanning – open of dicht', () => {
  it('ma 07:00 tot do 20:00', () => {
    expect(isOpenOp(maTotDo, nl('2026-12-21', '06:59'))).toBe(false);
    expect(isOpenOp(maTotDo, nl('2026-12-21', '07:00'))).toBe(true);
    expect(isOpenOp(maTotDo, nl('2026-12-23', '03:00'))).toBe(true);
    expect(isOpenOp(maTotDo, nl('2026-12-24', '19:59'))).toBe(true);
    expect(isOpenOp(maTotDo, nl('2026-12-24', '20:00'))).toBe(false);
    expect(isOpenOp(maTotDo, nl('2026-12-26', '12:00'))).toBe(false);
  });

  it('een venster over het weekend heen (vr 18:00 tot ma 07:00)', () => {
    const p: Planning = { actief: true, vensters: [{ van_dag: 5, van: '18:00', tot_dag: 1, tot: '07:00' }], uitzonderingen: [] };
    expect(isOpenOp(p, nl('2026-12-25', '17:59'))).toBe(false);
    expect(isOpenOp(p, nl('2026-12-26', '12:00'))).toBe(true);
    expect(isOpenOp(p, nl('2026-12-28', '06:59'))).toBe(true);
    expect(isOpenOp(p, nl('2026-12-28', '07:00'))).toBe(false);
  });

  it('per dag, werkdagen 08–18', () => {
    const p: Planning = {
      actief: true,
      vensters: ([1, 2, 3, 4, 5] as const).map(d => ({ van_dag: d, van: '08:00', tot_dag: d, tot: '18:00' })),
      uitzonderingen: [],
    };
    expect(isOpenOp(p, nl('2026-12-22', '12:00'))).toBe(true);
    expect(isOpenOp(p, nl('2026-12-22', '19:00'))).toBe(false);
    expect(isOpenOp(p, nl('2026-12-27', '12:00'))).toBe(false);
  });

  it('uitzonderingen: dicht gaat voor, open opent buiten de tijden', () => {
    const p: Planning = {
      ...maTotDo,
      uitzonderingen: [
        { soort: 'dicht', van: nl('2026-12-22', '00:00').toISOString(), tot: nl('2026-12-23', '00:00').toISOString() },
        { soort: 'open', van: nl('2026-12-26', '09:00').toISOString(), tot: nl('2026-12-26', '17:00').toISOString() },
      ],
    };
    expect(isOpenOp(p, nl('2026-12-22', '12:00'))).toBe(false);
    expect(isOpenOp(p, nl('2026-12-23', '12:00'))).toBe(true);
    expect(isOpenOp(p, nl('2026-12-26', '10:00'))).toBe(true);
    expect(isOpenOp(p, nl('2026-12-26', '18:00'))).toBe(false);
  });

  it('zonder vensters: altijd open, behalve een dichte uitzondering', () => {
    const p: Planning = {
      actief: true,
      vensters: [],
      uitzonderingen: [{ soort: 'dicht', van: nl('2026-12-24', '17:00').toISOString(), tot: nl('2027-01-04', '07:00').toISOString() }],
    };
    expect(isOpenOp(p, nl('2026-12-24', '16:59'))).toBe(true);
    expect(isOpenOp(p, nl('2026-12-31', '12:00'))).toBe(false);
    expect(volgendeOpening(p, nl('2026-12-31', '12:00'))?.toISOString()).toBe(nl('2027-01-04', '07:00').toISOString());
  });

  it('een planning die uit staat houdt niets tegen', () => {
    expect(isOpenOp({ ...maTotDo, actief: false }, nl('2026-12-26', '12:00'))).toBe(true);
    expect(volgendeWissel({ ...maTotDo, actief: false }, nl('2026-12-26', '12:00'))).toBeNull();
  });
});

describe('batchPlanning – volgende wissel', () => {
  it('vindt de opening en de pauze', () => {
    const vr = nl('2026-12-18', '12:00');
    expect(volgendeWissel(maTotDo, vr)).toEqual({ op: nl('2026-12-21', '07:00'), naar: 'open' });
    expect(volgendeOpening(maTotDo, vr)?.toISOString()).toBe(nl('2026-12-21', '07:00').toISOString());
    const di = nl('2026-12-22', '10:00');
    expect(volgendeWissel(maTotDo, di)).toEqual({ op: nl('2026-12-24', '20:00'), naar: 'dicht' });
    expect(volgendeOpening(maTotDo, di)?.getTime()).toBe(di.getTime());
  });

  it('slaat grenzen over waar niets verandert (aansluitende vensters)', () => {
    const p: Planning = {
      actief: true,
      vensters: [
        { van_dag: 1, van: '08:00', tot_dag: 1, tot: '12:00' },
        { van_dag: 1, van: '12:00', tot_dag: 1, tot: '18:00' },
      ],
      uitzonderingen: [],
    };
    expect(volgendeWissel(p, nl('2026-12-21', '09:00'))).toEqual({ op: nl('2026-12-21', '18:00'), naar: 'dicht' });
  });
});

describe('batchPlanning – invoer', () => {
  it('schoont op en meldt fouten in gewone taal', () => {
    const goed = normaliseerPlanning({ vensters: [{ van_dag: '1', van: '7:00', tot_dag: 4, tot: '20:00' }] });
    expect(goed.fouten).toEqual([]);
    expect(goed.planning.vensters[0]).toEqual({ van_dag: 1, van: '07:00', tot_dag: 4, tot: '20:00' });

    const fout = normaliseerPlanning({
      vensters: [{ van_dag: 9, van: '07:00', tot_dag: 1, tot: '08:00' }, { van_dag: 1, van: '25:00', tot_dag: 1, tot: '08:00' }],
      uitzonderingen: [{ van: '2026-12-24T10:00:00Z', tot: '2026-12-24T09:00:00Z' }],
    });
    expect(fout.fouten).toHaveLength(3);

    expect(normaliseerPlanning({ actief: true, vensters: [], uitzonderingen: [] }).fouten).toHaveLength(1);
    expect(normaliseerPlanning({ actief: false }).fouten).toHaveLength(0);
  });

  it('samenvatting', () => {
    expect(planningSamenvatting(maTotDo)).toBe('ma 07:00 – do 20:00');
    expect(planningSamenvatting({ ...maTotDo, actief: false })).toBe('Planning uit');
  });
});

describe('batchPlanning – wat de cron doet', () => {
  const basis = { magLeveren: true, handmatigNaWissel: false, gepauzeerdReden: null };
  it('pauzeert een actieve batch als hij dicht hoort', () => {
    expect(planningActie({ ...basis, gewenst: 'dicht', status: 'active' })).toBe('pauzeren');
  });
  it('laat een met de hand geopende batch staan tot de volgende wissel', () => {
    expect(planningActie({ ...basis, gewenst: 'dicht', status: 'active', handmatigNaWissel: true })).toBe('niets');
  });
  it('heropent alleen wat de planning zelf pauzeerde', () => {
    expect(planningActie({ ...basis, gewenst: 'open', status: 'paused', gepauzeerdReden: 'planning' })).toBe('hervatten');
    expect(planningActie({ ...basis, gewenst: 'open', status: 'paused', gepauzeerdReden: null })).toBe('niets');
    expect(planningActie({ ...basis, gewenst: 'open', status: 'paused', gepauzeerdReden: 'onbetaald' })).toBe('niets');
    expect(planningActie({ ...basis, gewenst: 'open', status: 'paused', gepauzeerdReden: 'planning', magLeveren: false })).toBe('niets');
  });
  it('raakt voltooide en onbetaalde batches niet aan', () => {
    expect(planningActie({ ...basis, gewenst: 'dicht', status: 'completed' })).toBe('niets');
    expect(planningActie({ ...basis, gewenst: 'dicht', status: 'pending_payment' })).toBe('niets');
  });
});
