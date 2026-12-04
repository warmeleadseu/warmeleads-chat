import type { SupabaseClient } from '@supabase/supabase-js';
import { syncBatchDelivered } from './batchSync';
import { logAudit } from './audit';

/**
 * Haalt toewijzingen bij één klant weg en ruimt alles op wat daarbij hoort:
 * - per lead een activiteit "bulk_unassign", zodat de historie klopt;
 * - leads.customer_id terug naar de klant van de laatst overgebleven
 *   toewijzing (of leeg). Een bulktoewijzing overschrijft dat veld, en
 *   gewoon leegmaken liet leads die ook bij een andere klant liggen "zonder
 *   klant" achter;
 * - bulk_export_count weer omlaag voor bulkexports;
 * - de geraakte batches opnieuw tellen, en één auditregel.
 */
export type LosgekoppeldResultaat = {
  deleted: number;
  batches_synced: number;
  klant_hersteld: number;
};

type Rij = { id: string; lead_id: string; batch_id: string | null; source: string | null };

const CHUNK = 100;

export async function koppelToewijzingenLos(
  supabase: SupabaseClient,
  input: {
    customerId: string;
    customerName?: string | null;
    assignmentIds?: string[];
    leadIds?: string[];
    admin: { id: string | null; name: string | null };
    reden?: string | null;
    auditActie?: string;
  },
): Promise<LosgekoppeldResultaat> {
  const { customerId } = input;
  const rijen: Rij[] = [];
  const sleutels = input.assignmentIds?.length ? input.assignmentIds : input.leadIds ?? [];
  const kolom = input.assignmentIds?.length ? 'id' : 'lead_id';
  for (let i = 0; i < sleutels.length; i += CHUNK) {
    const { data, error } = await supabase
      .from('lead_assignments')
      .select('id, lead_id, batch_id, source')
      .eq('customer_id', customerId)
      .in(kolom, sleutels.slice(i, i + CHUNK));
    if (error) throw new Error(error.message);
    rijen.push(...((data ?? []) as Rij[]));
  }
  if (!rijen.length) return { deleted: 0, batches_synced: 0, klant_hersteld: 0 };

  const activiteiten = rijen.map(r => ({
    lead_id: r.lead_id,
    customer_id: customerId,
    actor_type: 'admin',
    actor_id: input.admin.id,
    actor_name: input.admin.name,
    action: 'bulk_unassign',
    details: { assignment_id: r.id, source: r.source, batch_id: r.batch_id, reden: input.reden ?? null },
  }));
  for (let i = 0; i < activiteiten.length; i += CHUNK) {
    const { error } = await supabase.from('lead_activities').insert(activiteiten.slice(i, i + CHUNK));
    if (error) console.error('[loskoppelen] activiteiten loggen mislukt', error);
  }

  let deleted = 0;
  for (let i = 0; i < rijen.length; i += CHUNK) {
    const chunk = rijen.slice(i, i + CHUNK);
    const { error } = await supabase.from('lead_assignments').delete().in('id', chunk.map(r => r.id));
    if (error) throw new Error(`Verwijderen mislukt na ${deleted} leads: ${error.message}`);
    deleted += chunk.length;
  }

  /* Klant op de lead terugzetten naar de laatst overgebleven toewijzing. */
  const leadIds = [...new Set(rijen.map(r => r.lead_id))];
  const vorige = new Map<string, string>();
  for (let i = 0; i < leadIds.length; i += CHUNK) {
    const { data } = await supabase
      .from('lead_assignments')
      .select('lead_id, customer_id, assigned_at')
      .in('lead_id', leadIds.slice(i, i + CHUNK))
      .order('assigned_at', { ascending: false });
    for (const r of (data ?? []) as { lead_id: string; customer_id: string }[]) {
      if (!vorige.has(r.lead_id)) vorige.set(r.lead_id, r.customer_id);
    }
  }
  const perKlant = new Map<string | null, string[]>();
  for (const id of leadIds) {
    const k = vorige.get(id) ?? null;
    perKlant.set(k, [...(perKlant.get(k) ?? []), id]);
  }
  let klantHersteld = 0;
  for (const [klant, ids] of perKlant) {
    for (let i = 0; i < ids.length; i += CHUNK) {
      const { error } = await supabase
        .from('leads')
        .update({ customer_id: klant })
        .eq('customer_id', customerId)
        .in('id', ids.slice(i, i + CHUNK));
      if (error) console.error('[loskoppelen] leads.customer_id herstellen mislukt', error);
      else if (klant) klantHersteld += Math.min(CHUNK, ids.length - i);
    }
  }

  const exportLeads = rijen.filter(r => r.source === 'bulk_export').map(r => r.lead_id);
  for (let i = 0; i < exportLeads.length; i += 500) {
    await supabase.rpc('decrement_bulk_export_count', { lead_ids: exportLeads.slice(i, i + 500) });
  }

  const batchIds = [...new Set(rijen.map(r => r.batch_id).filter((b): b is string => !!b))];
  for (const b of batchIds) {
    try {
      await syncBatchDelivered(supabase, b);
    } catch (err) {
      console.error('[loskoppelen] batch tellen mislukt', { b, err });
    }
  }

  await logAudit({
    adminId: input.admin.id,
    adminName: input.admin.name,
    action: input.auditActie ?? 'bulk_unassign_leads',
    entityType: 'customer',
    entityId: customerId,
    details: {
      customer_name: input.customerName ?? null,
      deleted,
      reden: input.reden ?? null,
      lead_ids: leadIds,
      batch_ids: batchIds,
    },
  });

  return { deleted, batches_synced: batchIds.length, klant_hersteld: klantHersteld };
}
