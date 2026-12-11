import type { SupabaseClient } from '@supabase/supabase-js';
import { isNicheResearchBatchKind, isPipelineBatchKind } from './batchKind';
import { batchMagLeveren } from './doorlopenRegels';
import { reconcileBatchMetaCampaigns } from './metaBatchCampaignSync';
import { logAudit } from './audit';

/**
 * Killswitch voor onderzoeksbatches (migratie 209).
 *
 * Een onderzoeksbatch loopt standaard door. Met `stop_na_leads` stopt hij bij
 * dat aantal geleverde leads: status voltooid, waardoor de verdeling hem
 * overslaat en de Meta-sync zijn campagnes op pauze zet (behalve campagnes die
 * een andere actieve batch nog gebruikt). Is er een `vervolg_batch_id`, dan
 * gaat die vooraf klaargezette gewone batch op hetzelfde moment live.
 */

const SYSTEEM_NAAM = 'Systeem (killswitch onderzoeksbatch)';
/** Statussen waarin een vervolgbatch klaar kan staan. */
export const VERVOLG_STATUSSEN = ['paused', 'pending_payment'] as const;

export type KillswitchBatch = {
  batch_kind?: string | null;
  status?: string | null;
  stop_na_leads?: number | null;
  leads_delivered?: number | null;
  killswitch_op?: string | null;
};

/** Leest een ingevuld stopaantal: leeg → null, anders een heel getal ≥ 1. */
export function leesStopNaLeads(raw: unknown): { ok: true; waarde: number | null } | { ok: false; fout: string } {
  if (raw === null || raw === undefined || raw === '') return { ok: true, waarde: null };
  const n = typeof raw === 'number' ? raw : Number(String(raw).trim());
  if (!Number.isInteger(n) || n < 1 || n > 100000) {
    return { ok: false, fout: 'Het stopaantal moet een heel getal van minimaal 1 zijn (of leeg voor doorlopend).' };
  }
  return { ok: true, waarde: n };
}

/** Is het stopaantal gehaald? (los van de status) */
export function stopAantalBereikt(b: Pick<KillswitchBatch, 'batch_kind' | 'stop_na_leads' | 'leads_delivered'>): boolean {
  if (!isNicheResearchBatchKind(b.batch_kind)) return false;
  const stop = Number(b.stop_na_leads);
  if (!Number.isFinite(stop) || stop < 1) return false;
  return (Number(b.leads_delivered) || 0) >= stop;
}

/** Moet de killswitch nu afgaan? Alleen actieve onderzoeksbatches, en maar één keer. */
export function killswitchMoetAfgaan(b: KillswitchBatch): boolean {
  return b.status === 'active' && !b.killswitch_op && stopAantalBereikt(b);
}

export type VervolgKandidaat = {
  id: string;
  customer_id: string;
  batch_kind?: string | null;
  status?: string | null;
};

/** Mag `vervolg` als vervolgbatch van deze onderzoeksbatch dienen? Geeft een foutmelding of null. */
export function vervolgbatchFout(
  onderzoek: { id: string; customer_id: string },
  vervolg: VervolgKandidaat | null,
): string | null {
  if (!vervolg) return 'Vervolgbatch niet gevonden.';
  if (vervolg.id === onderzoek.id) return 'Een batch kan niet zijn eigen vervolgbatch zijn.';
  if (vervolg.customer_id !== onderzoek.customer_id) return 'De vervolgbatch moet van dezelfde klant zijn.';
  if (!isPipelineBatchKind(vervolg.batch_kind)) return 'De vervolgbatch moet een gewone leadbatch zijn.';
  if (!(VERVOLG_STATUSSEN as readonly string[]).includes(String(vervolg.status))) {
    return 'De vervolgbatch moet gepauzeerd zijn of op betaling wachten, zodat hij pas start als de killswitch afgaat.';
  }
  return null;
}

export type KillswitchUitkomst =
  | { afgegaan: false }
  | { afgegaan: true; vervolg: 'geen' | 'gestart' | 'wacht_op_betaling' | 'niet_gestart'; vervolgFout?: string };

/**
 * Controleert de batch en laat de killswitch zo nodig afgaan. Veilig om vaak
 * aan te roepen: de statuswissel is voorwaardelijk, dus hij gaat maar één keer af.
 */
export async function voerKillswitchUit(
  supabase: SupabaseClient,
  batchId: string,
  bron: 'levering' | 'cron' | 'admin',
): Promise<KillswitchUitkomst> {
  const { data: batch, error } = await supabase
    .from('customer_batches')
    .select('id, customer_id, branch, batch_kind, status, stop_na_leads, leads_delivered, killswitch_op, vervolg_batch_id')
    .eq('id', batchId)
    .maybeSingle();
  if (error || !batch || !killswitchMoetAfgaan(batch)) return { afgegaan: false };

  const nu = new Date().toISOString();
  const { data: gestopt } = await supabase
    .from('customer_batches')
    .update({ status: 'completed', completed_at: nu, killswitch_op: nu })
    .eq('id', batchId)
    .eq('status', 'active')
    .is('killswitch_op', null)
    .select('id');
  if (!gestopt || gestopt.length === 0) return { afgegaan: false };

  await logAudit({
    adminName: SYSTEEM_NAAM,
    action: 'onderzoek_killswitch',
    entityType: 'customer_batch',
    entityId: batchId,
    details: {
      customer_id: batch.customer_id,
      stop_na_leads: batch.stop_na_leads,
      leads_delivered: batch.leads_delivered,
      bron,
      vervolg_batch_id: batch.vervolg_batch_id ?? null,
    },
  }).catch(() => {});

  /* Eerst de vervolgbatch live, dan pas de campagnes van de onderzoeksbatch
     bijwerken: campagnes die ook aan de vervolgbatch hangen blijven zo gewoon
     doorlopen (geen pauze van een paar seconden). De rest gaat op pauze. */
  const vervolg = batch.vervolg_batch_id
    ? await startVervolgbatch(supabase, { id: batchId, customer_id: batch.customer_id }, batch.vervolg_batch_id)
    : ({ vervolg: 'geen' } as const);

  await reconcileBatchMetaCampaigns(supabase, batchId, 'batch_sync').catch(e =>
    console.error('[killswitch] campagnes pauzeren mislukt:', e),
  );

  return { afgegaan: true, ...vervolg };
}

async function startVervolgbatch(
  supabase: SupabaseClient,
  onderzoek: { id: string; customer_id: string },
  vervolgId: string,
): Promise<{ vervolg: 'gestart' | 'wacht_op_betaling' | 'niet_gestart'; vervolgFout?: string }> {
  const { data: vervolg } = await supabase
    .from('customer_batches')
    .select('id, customer_id, batch_kind, status, is_paid, op_factuur')
    .eq('id', vervolgId)
    .maybeSingle();

  const fout = vervolgbatchFout(onderzoek, vervolg);
  if (fout || !vervolg) {
    await logAudit({
      adminName: SYSTEEM_NAAM,
      action: 'vervolgbatch_niet_gestart',
      entityType: 'customer_batch',
      entityId: vervolgId,
      details: { onderzoek_batch_id: onderzoek.id, customer_id: onderzoek.customer_id, reden: fout },
    }).catch(() => {});
    return { vervolg: 'niet_gestart', vervolgFout: fout ?? undefined };
  }

  const magLeveren = batchMagLeveren(vervolg);
  const nu = new Date().toISOString();
  const { data: gestart } = await supabase
    .from('customer_batches')
    .update({
      status: magLeveren ? 'active' : 'pending_payment',
      starts_at: nu,
      gepauzeerd_reden: null,
    })
    .eq('id', vervolgId)
    .in('status', [...VERVOLG_STATUSSEN])
    .select('id');
  if (!gestart || gestart.length === 0) {
    return { vervolg: 'niet_gestart', vervolgFout: 'Status van de vervolgbatch veranderde tijdens het starten.' };
  }

  await logAudit({
    adminName: SYSTEEM_NAAM,
    action: 'vervolgbatch_gestart',
    entityType: 'customer_batch',
    entityId: vervolgId,
    details: {
      onderzoek_batch_id: onderzoek.id,
      customer_id: onderzoek.customer_id,
      status_before: vervolg.status,
      status_after: magLeveren ? 'active' : 'pending_payment',
    },
  }).catch(() => {});

  await reconcileBatchMetaCampaigns(supabase, vervolgId, 'batch_sync').catch(e =>
    console.error('[killswitch] campagnes vervolgbatch mislukt:', e),
  );

  if (!magLeveren) return { vervolg: 'wacht_op_betaling' };
  try {
    const { distributeUnassignedLeads } = await import('./distribution');
    distributeUnassignedLeads().catch(() => {});
  } catch { /* niet blokkerend */ }
  return { vervolg: 'gestart' };
}

/** Vangnet voor de cron: actieve onderzoeksbatches waarvan het stopaantal al gehaald is. */
export async function controleerKillswitches(supabase: SupabaseClient): Promise<{ afgegaan: string[]; fouten: string[] }> {
  const afgegaan: string[] = [];
  const fouten: string[] = [];
  const { data, error } = await supabase
    .from('customer_batches')
    .select('id, batch_kind, status, stop_na_leads, leads_delivered, killswitch_op')
    .eq('batch_kind', 'niche_research')
    .eq('status', 'active')
    .not('stop_na_leads', 'is', null)
    .limit(100);
  if (error) return { afgegaan, fouten: [error.message] };
  for (const b of data ?? []) {
    if (!killswitchMoetAfgaan(b)) continue;
    try {
      const u = await voerKillswitchUit(supabase, b.id, 'cron');
      if (u.afgegaan) afgegaan.push(b.id);
    } catch (e) {
      fouten.push(`${b.id}: ${(e as Error).message}`);
    }
  }
  return { afgegaan, fouten };
}
