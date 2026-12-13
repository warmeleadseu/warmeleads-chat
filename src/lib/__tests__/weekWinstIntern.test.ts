import { describe, expect, it } from 'vitest';
import { bouwWeekWinstMail, weekVanDag, WEEKWINST_ONTVANGER, type WeekWinst } from '../weekWinstIntern';
import { berekenBatchWinst } from '../batchWinst';
import type { PeriodeResultaat } from '../resultaatPerPeriode';

const week = (van: string, tot: string, extra: Partial<PeriodeResultaat> = {}): PeriodeResultaat => ({
  sleutel: van, van, tot, lopend: true, verdiend: 7275.99, gefactureerd: 0, advertentie: 4321.22, brutowinst: 2954.77, winstdeling: 0,
  personeel: 2370.97, netto: 583.8, marge: null, breakEven: 0, leveringen: 345, personeelPerLead: null, kostenPerLead: null, prognose: null, ...extra,
});

describe('intern weekoverzicht winst', () => {
  it('kiest de week waarin de dag valt', () => {
    const p = [week('2026-11-30', '2026-12-06'), week('2026-12-07', '2026-12-13')];
    expect(weekVanDag(p, '2026-12-13')?.van).toBe('2026-12-07');
    expect(weekVanDag(p, '2026-12-14')).toBeNull();
  });

  it('noemt winst voor en na personeel, en per batch winst, kosten per lead en verdeling', () => {
    const w: WeekWinst = {
      week: week('2026-12-07', '2026-12-13', { winstdeling: 100 }),
      batches: [{
        batch_id: 'b1', klant: 'Zon <Optimaal>', branche: 'thuisbatterij', soort: 'leads', dezeWeek: 17,
        winst: berekenBatchWinst({ batch_size: 54, total_price: 1987.5, is_paid: true, status: 'active' }, [{ subtotal: 1875 }], { geleverd: 46, kosten: 1116.15, gedeeld_gemiddeld: 1.78 }),
      }],
    };
    const { onderwerp, html } = bouwWeekWinstMail({ van: '2026-12-06T22:00:00.000Z', tot: '2026-12-13T22:00:00.000Z' }, w);
    expect(onderwerp).toBe('Intern: winst week 7 t/m 13 december');
    expect(html).toContain('Winst zonder personeelskosten');
    expect(html).toContain('€\u00a02.854,77'); // 2954,77 − 100 winstdeling
    expect(html).toContain('Winst met personeelskosten');
    expect(html).toContain('€\u00a0583,80');
    expect(html).toContain('Zon &lt;Optimaal&gt;');
    expect(html).toContain('46/54');
    expect(html).toContain('€\u00a024,26');
    expect(html).toContain('1,78×');
    expect(html).toContain(WEEKWINST_ONTVANGER);
  });

  it('meldt het als het weekresultaat ontbreekt of er geen batches zijn', () => {
    const { html } = bouwWeekWinstMail({ van: '2026-12-06T22:00:00.000Z', tot: '2026-12-13T22:00:00.000Z' }, { week: null, batches: [] });
    expect(html).toContain('kon niet worden bepaald');
    expect(html).toContain('Geen batches met leads deze week');
  });
});
