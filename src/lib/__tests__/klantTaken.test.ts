import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { klantTaakTekst, maakKlantTaak, nlTijdstip, sluitHerbestelTaken, sluitKlantTaken } from '../klantTaken';

type Rij = Record<string, unknown>;

/* Nep-Supabase met precies wat klantTaken gebruikt, inclusief de unieke index op open (bron, bron_ref). */
function nepDb(tabellen: Record<string, Rij[]>, opties: { migratieOntbreekt?: boolean } = {}) {
  const from = (tabel: string) => {
    const filters: Array<(r: Rij) => boolean> = [];
    let soort: 'select' | 'update' = 'select';
    let patch: Rij = {};
    const rijen = () => (tabellen[tabel] ??= []);
    const uitvoeren = () => {
      const treffers = rijen().filter(r => filters.every(f => f(r)));
      if (soort === 'update') treffers.forEach(r => Object.assign(r, patch));
      return { data: treffers.map(r => ({ ...r })), error: null };
    };
    const q: Record<string, unknown> = {
      select: () => q,
      update: (p: Rij) => { soort = 'update'; patch = p; return q; },
      insert: async (r: Rij) => {
        if (opties.migratieOntbreekt) return { error: { code: '42703', message: 'column "customer_id" does not exist' } };
        const dubbel = rijen().some(x => x.bron === r.bron && x.bron_ref === r.bron_ref && x.completed_at == null);
        if (dubbel) return { error: { code: '23505', message: 'duplicate key' } };
        rijen().push({ id: `t${rijen().length + 1}`, completed_at: null, ...r });
        return { error: null };
      },
      eq: (k: string, v: unknown) => { filters.push(r => r[k] === v); return q; },
      in: (k: string, v: unknown[]) => { filters.push(r => v.includes(r[k])); return q; },
      is: (k: string, v: unknown) => { filters.push(r => (r[k] ?? null) === v); return q; },
      limit: () => q,
      maybeSingle: async () => ({ data: uitvoeren().data[0] ?? null, error: null }),
      then: (ok: (x: unknown) => unknown, nok?: (e: unknown) => unknown) => Promise.resolve(uitvoeren()).then(ok, nok),
    };
    return q;
  };
  return { from } as unknown as SupabaseClient;
}

const info = {
  bron: 'herbestel_klaar' as const, klant: 'VDZ Brigade', branche: 'Warmtepomp', geleverd: 50, grootte: 50,
  contactpersoon: 'Jan', telefoon: '0612345678',
};

describe('klanttaken', () => {
  it('maakt een beltaak bij de accountmanager van de batch', async () => {
    const t = { admin_users: [{ id: 'am1', is_active: true }, { id: 'don', title: 'Eigenaar', is_active: true }], prospect_tasks: [] as Rij[] };
    const db = nepDb(t);
    expect(await maakKlantTaak(db, { customerId: 'k1', bronRef: 'b1', info, am: { batchAm: 'am1' } })).toBe('gemaakt');
    expect(t.prospect_tasks[0]).toMatchObject({
      customer_id: 'k1', prospect_id: null, type: 'call', bron: 'herbestel_klaar', bron_ref: 'b1', assigned_to_admin_id: 'am1',
      title: 'Bel VDZ Brigade: batch Warmtepomp klaar, niets nabesteld',
    });
    expect(t.prospect_tasks[0].description).toContain('Contact: Jan · 0612345678.');
  });

  it('valt terug op de eigenaar als de accountmanager weg is', async () => {
    const t = { admin_users: [{ id: 'am1', is_active: false }, { id: 'don', title: 'Eigenaar', is_active: true }], prospect_tasks: [] as Rij[] };
    await maakKlantTaak(nepDb(t), { customerId: 'k1', bronRef: 'b1', info, am: { batchAm: 'am1' } });
    expect(t.prospect_tasks[0].assigned_to_admin_id).toBe('don');
  });

  it('maakt voor hetzelfde signaal geen tweede taak, maar werkt de open taak bij', async () => {
    const t = { admin_users: [], prospect_tasks: [] as Rij[] };
    const db = nepDb(t);
    await maakKlantTaak(db, { customerId: 'k1', bronRef: 'k1', uitvoerder: 'am1', dueAt: new Date('2026-12-10T08:00:00Z'), info: { bron: 'terugwinnen', klant: 'X' } });
    expect(await maakKlantTaak(db, {
      customerId: 'k1', bronRef: 'k1', uitvoerder: 'am1', dueAt: new Date('2026-12-14T08:00:00Z'), verzetDatum: true,
      info: { bron: 'terugwinnen', klant: 'X', notitie: 'na de feestdagen' },
    })).toBe('bijgewerkt');
    expect(t.prospect_tasks).toHaveLength(1);
    expect(t.prospect_tasks[0].due_at).toBe('2026-12-14T08:00:00.000Z');
    expect(t.prospect_tasks[0].description).toContain('na de feestdagen');
  });

  it('doet niets zolang migratie 207 er niet is', async () => {
    const db = nepDb({ admin_users: [], prospect_tasks: [] }, { migratieOntbreekt: true });
    expect(await maakKlantTaak(db, { customerId: 'k1', bronRef: 'b1', uitvoerder: null, info })).toBe('overgeslagen');
  });

  it('sluit betaaltaken en alleen herbestel-taken van dezelfde branche', async () => {
    const t = {
      customer_batches: [{ id: 'bWP', branch: 'warmtepomp' }, { id: 'bTB', branch: 'thuisbatterij' }],
      prospect_tasks: [
        { id: '1', customer_id: 'k1', bron: 'herbestel_klaar', bron_ref: 'bWP', completed_at: null },
        { id: '2', customer_id: 'k1', bron: 'herbestel_bijna_op', bron_ref: 'bTB', completed_at: null },
        { id: '3', customer_id: 'k1', bron: 'betaling_bellen', bron_ref: 'bNieuw', completed_at: null },
      ] as Rij[],
    };
    const db = nepDb(t);
    expect(await sluitHerbestelTaken(db, 'k1', 'warmtepomp')).toBe(1);
    expect(await sluitKlantTaken(db, { bronnen: ['betaling_bellen'], bronRef: 'bNieuw' })).toBe(1);
    expect(t.prospect_tasks.map(r => [r.id, r.completed_at != null])).toEqual([['1', true], ['2', false], ['3', true]]);
  });
});

describe('teksten en tijden', () => {
  it('beschrijft een doorloopfactuur, met of zonder pauze', () => {
    expect(klantTaakTekst({ bron: 'doorloop_bellen', klant: 'A', branche: 'Airco', factuur: '2026120001', gepauzeerd: true }).title)
      .toBe('Bel A: doorlopende levering gepauzeerd, factuur onbetaald');
    expect(klantTaakTekst({ bron: 'doorloop_bellen', klant: 'A', branche: 'Airco', gepauzeerd: false }).description)
      .toContain('zonder betaling pauzeert hij straks');
  });

  it('zet een terugbeldatum op 09:00 Nederlandse tijd, ook in de zomer', () => {
    expect(nlTijdstip('2026-12-14', 9).toISOString()).toBe('2026-12-14T08:00:00.000Z');
    expect(nlTijdstip('2027-06-14', 9).toISOString()).toBe('2027-06-14T07:00:00.000Z');
  });
});
