import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../audit', () => ({ logAudit: vi.fn() }));
vi.mock('../metaBatchCampaignSync', () => ({ reconcileBatchMetaCampaigns: vi.fn() }));

import { _legeDichtCache, bewaarVoorGeslotenBatch } from '../batchPlanningServer';
import { amsMoment } from '../batchPlanning';

type Rij = Record<string, unknown>;

/** Minimale nep-Supabase: per tabel rijen, filters op eq/in, en upserts vastleggen. */
function nepSupabase(tabellen: Record<string, Rij[]>) {
  const ingevoegd: Rij[] = [];
  const from = (tabel: string) => {
    const filters: ((r: Rij) => boolean)[] = [];
    const b: Record<string, unknown> = {};
    const chain = () => b;
    b.select = chain;
    b.eq = (k: string, v: unknown) => { filters.push(r => r[k] === v); return b; };
    b.in = (k: string, v: unknown[]) => { filters.push(r => v.includes(r[k])); return b; };
    b.not = chain;
    b.upsert = (rows: Rij[]) => { ingevoegd.push(...rows); return { select: () => Promise.resolve({ data: rows.map((_, i) => ({ id: `n${i}` })), error: null }) }; };
    b.then = (ok: (v: unknown) => unknown) => ok({ data: (tabellen[tabel] ?? []).filter(r => filters.every(f => f(r))), error: null });
    return b;
  };
  return { client: { from } as never, ingevoegd };
}

const BATCH = 'b1';
const planning = { batch_id: BATCH, actief: true, vensters: [{ van_dag: 1, van: '07:00', tot_dag: 4, tot: '20:00' }], uitzonderingen: [] };

describe('lead bewaren voor een batch die volgens planning dicht is', () => {
  beforeEach(() => _legeDichtCache());

  it('bewaart een lead uit de campagne als de batch binnen 48 uur opengaat', async () => {
    const { client, ingevoegd } = nepSupabase({
      customer_batches: [{ id: BATCH, customer_id: 'k1', meta_campaign_ids: ['c1'], status: 'paused', gepauzeerd_reden: 'planning' }],
      batch_planning: [planning],
      geplande_leadleveringen: [],
    });
    /* Zaterdag 12:00: opening maandag 07:00 is 43 uur later. */
    const ok = await bewaarVoorGeslotenBatch(client, { id: 'l1', meta_campaign_id: 'c1' }, amsMoment('2026-12-26', '12:00'));
    expect(ok).toBe(true);
    expect(ingevoegd).toHaveLength(1);
    expect(ingevoegd[0]).toMatchObject({ lead_id: 'l1', customer_id: 'k1', batch_id: BATCH, soort: 'planning', negeer_geo: false });
    const moment = new Date(String(ingevoegd[0].gepland_voor)).getTime();
    expect(moment).toBeGreaterThan(amsMoment('2026-12-28', '07:00').getTime());
    expect(moment).toBeLessThan(amsMoment('2026-12-28', '07:30').getTime());
  });

  it('niet bewaren als de opening verder dan 48 uur weg is', async () => {
    const { client, ingevoegd } = nepSupabase({
      customer_batches: [{ id: BATCH, customer_id: 'k1', meta_campaign_ids: ['c1'], status: 'paused', gepauzeerd_reden: 'planning' }],
      batch_planning: [planning],
    });
    /* Donderdag 21:00: opening pas maandag 07:00. */
    const ok = await bewaarVoorGeslotenBatch(client, { id: 'l1', meta_campaign_id: 'c1' }, amsMoment('2026-12-24', '21:00'));
    expect(ok).toBe(false);
    expect(ingevoegd).toHaveLength(0);
  });

  it('niet bewaren als de campagne ook bij een open batch hoort', async () => {
    const { client } = nepSupabase({
      customer_batches: [
        { id: BATCH, customer_id: 'k1', meta_campaign_ids: ['c1'], status: 'paused', gepauzeerd_reden: 'planning' },
        { id: 'b2', customer_id: 'k2', meta_campaign_ids: ['c1'], status: 'active', gepauzeerd_reden: null },
      ],
      batch_planning: [planning],
    });
    expect(await bewaarVoorGeslotenBatch(client, { id: 'l1', meta_campaign_id: 'c1' }, amsMoment('2026-12-26', '12:00'))).toBe(false);
  });

  it('een lead zonder of met een andere campagne gaat gewoon de verdeling in', async () => {
    const { client } = nepSupabase({
      customer_batches: [{ id: BATCH, customer_id: 'k1', meta_campaign_ids: ['c1'], status: 'paused', gepauzeerd_reden: 'planning' }],
      batch_planning: [planning],
    });
    expect(await bewaarVoorGeslotenBatch(client, { id: 'l1', meta_campaign_id: null }, amsMoment('2026-12-26', '12:00'))).toBe(false);
    expect(await bewaarVoorGeslotenBatch(client, { id: 'l2', meta_campaign_id: 'c9' }, amsMoment('2026-12-26', '12:00'))).toBe(false);
  });
});
