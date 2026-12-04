import { describe, expect, it, vi } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { groepeerBulkRondes } from '../bulkRondes';

vi.mock('../audit', () => ({ logAudit: vi.fn(async () => undefined) }));
vi.mock('../batchSync', () => ({ syncBatchDelivered: vi.fn(async () => undefined) }));

import { koppelToewijzingenLos } from '../loskoppelen';
import { syncBatchDelivered } from '../batchSync';

const NU = new Date('2026-12-04T12:00:00Z');

describe('groepeerBulkRondes', () => {
  it('voegt rijen die dicht op elkaar liggen samen tot één ronde', () => {
    const rijen = [
      ...Array.from({ length: 9 }, (_, i) => ({ assignment_id: `a${i}`, lead_id: `l${i}`, source: 'bulk_assign', assigned_at: `2026-12-04T08:48:${String(i).padStart(2, '0')}Z`, wervingsdatum: '2026-11-23' })),
      ...Array.from({ length: 34 }, (_, i) => ({ assignment_id: `b${i}`, lead_id: `m${i}`, source: 'bulk_assign', assigned_at: `2026-12-04T08:49:${String(i).padStart(2, '0')}Z`, wervingsdatum: i === 0 ? '2026-11-19' : '2026-12-03', status: i < 2 ? 'gecontacteerd' : 'nieuw' })),
    ];
    const rondes = groepeerBulkRondes(rijen, { nu: NU });
    expect(rondes).toHaveLength(1);
    expect(rondes[0].aantal).toBe(43);
    expect(rondes[0].oudsteWerving).toBe('2026-11-19');
    expect(rondes[0].nieuwsteWerving).toBe('2026-12-03');
    expect(rondes[0].aantalBewerkt).toBe(2);
  });

  it('splitst bij een gat van meer dan tien minuten en per bron, nieuwste eerst', () => {
    const rondes = groepeerBulkRondes([
      { assignment_id: 'a', lead_id: '1', source: 'bulk_assign', assigned_at: '2026-12-04T08:00:00Z' },
      { assignment_id: 'b', lead_id: '2', source: 'bulk_assign', assigned_at: '2026-12-04T08:20:00Z' },
      { assignment_id: 'c', lead_id: '3', source: 'bulk_export', assigned_at: '2026-12-04T08:20:30Z' },
    ], { nu: NU });
    expect(rondes.map(r => r.assignment_ids)).toEqual([['c'], ['b'], ['a']]);
  });

  it('negeert de automatische verdeling en alles ouder dan 30 dagen', () => {
    const rondes = groepeerBulkRondes([
      { assignment_id: 'a', lead_id: '1', source: 'distribution', assigned_at: '2026-12-04T08:00:00Z' },
      { assignment_id: 'b', lead_id: '2', source: 'bulk_assign', assigned_at: '2026-10-01T08:00:00Z' },
    ], { nu: NU });
    expect(rondes).toEqual([]);
  });
});

/* Minimale nep-Supabase met precies wat koppelToewijzingenLos gebruikt. */
type Rij = Record<string, unknown>;
function nepDb(tabellen: Record<string, Rij[]>) {
  const rpc: Array<{ naam: string; args: unknown }> = [];
  const from = (tabel: string) => {
    let filters: Array<(r: Rij) => boolean> = [];
    let soort: 'select' | 'delete' | 'update' = 'select';
    let patch: Rij = {};
    let volgorde: { kol: string; op: boolean } | null = null;
    const rijen = () => (tabellen[tabel] ??= []);
    const uitvoeren = () => {
      const treffers = rijen().filter(r => filters.every(f => f(r)));
      if (soort === 'delete') tabellen[tabel] = rijen().filter(r => !treffers.includes(r));
      if (soort === 'update') treffers.forEach(r => Object.assign(r, patch));
      if (volgorde) {
        const { kol, op } = volgorde;
        treffers.sort((a, b) => (String(a[kol]) < String(b[kol]) ? -1 : 1) * (op ? 1 : -1));
      }
      return { data: treffers.map(r => ({ ...r })), error: null };
    };
    const q = {
      select: () => q,
      delete: () => { soort = 'delete'; return q; },
      update: (p: Rij) => { soort = 'update'; patch = p; return q; },
      insert: async (r: Rij | Rij[]) => { rijen().push(...(Array.isArray(r) ? r : [r])); return { error: null }; },
      eq: (k: string, v: unknown) => { filters.push(r => r[k] === v); return q; },
      in: (k: string, v: unknown[]) => { filters.push(r => v.includes(r[k])); return q; },
      order: (kol: string, o?: { ascending?: boolean }) => { volgorde = { kol, op: o?.ascending !== false }; return q; },
      then: (ok: (x: unknown) => unknown, nok?: (e: unknown) => unknown) => Promise.resolve(uitvoeren()).then(ok, nok),
    };
    filters = [];
    return q;
  };
  return {
    db: { from, rpc: async (naam: string, args: unknown) => { rpc.push({ naam, args }); return { error: null }; } } as unknown as SupabaseClient,
    tabellen,
    rpc,
  };
}

describe('koppelToewijzingenLos', () => {
  it('haalt toewijzingen weg en zet de lead terug op de vorige klant', async () => {
    const { db, tabellen, rpc } = nepDb({
      lead_assignments: [
        { id: 'oud', lead_id: 'L1', customer_id: 'andere', batch_id: null, source: 'distribution', assigned_at: '2026-11-20' },
        { id: 'x1', lead_id: 'L1', customer_id: 'eco', batch_id: null, source: 'bulk_assign', assigned_at: '2026-12-04' },
        { id: 'x2', lead_id: 'L2', customer_id: 'eco', batch_id: 'B1', source: 'bulk_export', assigned_at: '2026-12-04' },
        { id: 'blijft', lead_id: 'L3', customer_id: 'eco', batch_id: null, source: 'bulk_assign', assigned_at: '2026-12-04' },
      ],
      leads: [
        { id: 'L1', customer_id: 'eco' },
        { id: 'L2', customer_id: 'eco' },
        { id: 'L3', customer_id: 'eco' },
      ],
      lead_activities: [],
    });

    const res = await koppelToewijzingenLos(db, {
      customerId: 'eco',
      assignmentIds: ['x1', 'x2', 'oud'],
      admin: { id: 'adm', name: 'Don' },
    });

    expect(res.deleted).toBe(2);
    expect(res.klant_hersteld).toBe(1);
    expect(tabellen.lead_assignments.map(r => r.id)).toEqual(['oud', 'blijft']);
    expect(tabellen.leads).toEqual([
      { id: 'L1', customer_id: 'andere' },
      { id: 'L2', customer_id: null },
      { id: 'L3', customer_id: 'eco' },
    ]);
    expect(tabellen.lead_activities.map(r => [r.lead_id, r.action])).toEqual([['L1', 'bulk_unassign'], ['L2', 'bulk_unassign']]);
    expect(rpc).toEqual([{ naam: 'decrement_bulk_export_count', args: { lead_ids: ['L2'] } }]);
    expect(syncBatchDelivered).toHaveBeenCalledWith(db, 'B1');
  });

  it('doet niets bij toewijzingen van een andere klant', async () => {
    const { db, tabellen } = nepDb({
      lead_assignments: [{ id: 'z', lead_id: 'L9', customer_id: 'andere', batch_id: null, source: 'bulk_assign', assigned_at: '2026-12-04' }],
      leads: [{ id: 'L9', customer_id: 'andere' }],
    });
    const res = await koppelToewijzingenLos(db, { customerId: 'eco', assignmentIds: ['z'], admin: { id: null, name: null } });
    expect(res.deleted).toBe(0);
    expect(tabellen.lead_assignments).toHaveLength(1);
  });
});
