import { describe, expect, it } from 'vitest';
import { berekenWeekBatch, bouwWeekWinstMail, weekVanDag, WEEKWINST_ONTVANGER, type WeekWinst } from '../weekWinstIntern';
import { berekenBatchWinst } from '../batchWinst';
import type { PeriodeResultaat } from '../resultaatPerPeriode';

const week = (van: string, tot: string, extra: Partial<PeriodeResultaat> = {}): PeriodeResultaat => ({
  sleutel: van, van, tot, lopend: true, verdiend: 7275.99, gefactureerd: 0, advertentie: 4321.22, brutowinst: 2954.77, winstdeling: 0,
  personeel: 2370.97, netto: 583.8, marge: null, breakEven: 0, leveringen: 345, personeelPerLead: null, kostenPerLead: null, prognose: null, ...extra,
});

/* Batch van 54 leads voor € 1.875 excl.: € 34,72 per lead. 46 geleverd, € 1.116,15 kosten in totaal. */
const zonBatch = () => berekenBatchWinst({ batch_size: 54, total_price: 1987.5, is_paid: true, status: 'active' }, [{ subtotal: 1875 }], { geleverd: 46, kosten: 1116.15, gedeeld_gemiddeld: 1.78 });

describe('intern weekoverzicht winst', () => {
  it('kiest de week waarin de dag valt', () => {
    const p = [week('2026-11-30', '2026-12-06'), week('2026-12-07', '2026-12-13')];
    expect(weekVanDag(p, '2026-12-13')?.van).toBe('2026-12-07');
    expect(weekVanDag(p, '2026-12-14')).toBeNull();
  });

  it('rekent per batch alleen met de leads van deze week', () => {
    const w = berekenWeekBatch(zonBatch(), [
      { kosten: 30, klanten: 1, betaalt: true },
      { kosten: 30, klanten: 2, betaalt: true },
      { kosten: 30, klanten: 3, betaalt: true },
      { kosten: null, klanten: 1, betaalt: true },
    ]);
    expect(w.leads).toBe(4);
    expect(w.omzet).toBe(138.89); // 4 × 1875/54
    expect(w.kosten).toBe(55); // 30 + 15 + 10 + 0
    expect(w.winst).toBe(83.89);
    expect(w.kostenPerLead).toBe(13.75);
    expect(w.gedeeldGemiddeld).toBe(1.75);
    expect(w.nogNietBerekend).toBe(1);
  });

  it('trekt de winstdeling af van de weekwinst, niet bij verlies', () => {
    expect(berekenWeekBatch(zonBatch(), [{ kosten: 10, klanten: 1, betaalt: true }], 0.5).winst).toBe(12.36);
    expect(berekenWeekBatch(zonBatch(), [{ kosten: 50, klanten: 1, betaalt: true }], 0.5).winst).toBe(-15.28);
  });

  it('een afspraakpartner draagt geen kosten', () => {
    const b = berekenBatchWinst({ batch_size: 20, total_price: 0, is_paid: true, status: 'active' }, [], { geleverd: 5, kosten: 0 });
    const w = berekenWeekBatch(b, [{ kosten: 40, klanten: 1, betaalt: false }]);
    expect(w.kosten).toBe(0);
    expect(w.omzet).toBe(0);
    expect(w.gedeeldGemiddeld).toBeNull();
  });

  it('toont per batch omzet, kosten en winst van deze week plus een totaal', () => {
    const winst = zonBatch();
    const w: WeekWinst = {
      week: week('2026-12-07', '2026-12-13', { winstdeling: 100 }),
      batches: [{
        batch_id: 'b1', klant: 'Zon <Optimaal>', branche: 'thuisbatterij', soort: 'leads', winst,
        week: berekenWeekBatch(winst, [{ kosten: 30, klanten: 1, betaalt: true }, { kosten: 30, klanten: 2, betaalt: true }]),
      }],
    };
    const { onderwerp, html } = bouwWeekWinstMail({ van: '2026-12-06T22:00:00.000Z', tot: '2026-12-13T22:00:00.000Z' }, w);
    expect(onderwerp).toBe('Intern: winst week 7 t/m 13 december');
    expect(html).toContain('Winst zonder personeelskosten');
    expect(html).toContain('€ 2.854,77'); // 2954,77 − 100 winstdeling
    expect(html).toContain('€ 583,80');
    expect(html).toContain('Zon &lt;Optimaal&gt;');
    expect(html).toContain('stand 46/54');
    expect(html).toContain('Winst deze week');
    expect(html).toContain('€ 69,44'); // omzet 2 × 34,72
    expect(html).toContain('−€ 45,00'); // kosten 30 + 15
    expect(html).toContain('€ 24,44'); // winst
    expect(html).toContain('1,5×');
    expect(html).toContain('Totaal');
    expect(html).not.toContain('Winst batch');
    expect(html).toContain(WEEKWINST_ONTVANGER);
  });

  it('meldt het als het weekresultaat ontbreekt of er geen batches zijn', () => {
    const { html } = bouwWeekWinstMail({ van: '2026-12-06T22:00:00.000Z', tot: '2026-12-13T22:00:00.000Z' }, { week: null, batches: [] });
    expect(html).toContain('kon niet worden bepaald');
    expect(html).toContain('Geen batches met leads deze week');
  });
});
