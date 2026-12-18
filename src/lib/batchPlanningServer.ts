import type { SupabaseClient } from '@supabase/supabase-js';
import { logAudit } from './audit';
import { batchMagLeveren } from './doorlopenRegels';
import { reconcileBatchMetaCampaigns } from './metaBatchCampaignSync';
import { zetInWachtrij } from './wachtrijPlannen';
import {
  BEWAAR_MAX_UUR,
  momentTekst,
  planningActie,
  planningUitRij,
  toestandOp,
  volgendeOpening,
  volgendeWissel,
  type Planning,
  type Toestand,
} from './batchPlanning';

/**
 * Leverschema per batch: alles wat de database raakt. De regels zelf staan in
 * batchPlanning.ts.
 */

export const PLANNING_ADMIN_NAAM = 'Planning';

type PlanningRij = {
  batch_id: string;
  actief: boolean;
  vensters: unknown;
  uitzonderingen: unknown;
  laatste_toestand: Toestand | null;
  laatste_wissel_op: string | null;
};

type BatchRij = {
  id: string;
  customer_id: string;
  branch: string;
  status: string | null;
  gepauzeerd_reden: string | null;
  is_paid: boolean | null;
  op_factuur: boolean | null;
};

/** Ontbreekt de tabel (migratie 214 nog niet gedraaid)? Dan doet de planning niets. */
function tabelOntbreekt(err: { message?: string; code?: string } | null | undefined): boolean {
  if (!err) return false;
  return err.code === '42P01' || /batch_planning/.test(err.message ?? '') && /does not exist|schema cache/.test(err.message ?? '');
}

export async function laadPlanningen(supabase: SupabaseClient, batchIds: string[]): Promise<Map<string, Planning>> {
  const uit = new Map<string, Planning>();
  if (batchIds.length === 0) return uit;
  for (let i = 0; i < batchIds.length; i += 200) {
    const { data, error } = await supabase
      .from('batch_planning')
      .select('batch_id, actief, vensters, uitzonderingen')
      .in('batch_id', batchIds.slice(i, i + 200));
    if (error) {
      if (!tabelOntbreekt(error)) console.error('[batchPlanning] laden mislukt:', error.message);
      return uit;
    }
    for (const r of data ?? []) {
      const p = planningUitRij(r as PlanningRij);
      if (p && p.actief) uit.set(r.batch_id as string, p);
    }
  }
  return uit;
}

/** Heeft een admin de status ná de laatste wissel van de planning met de hand gewijzigd? */
async function handmatigGewijzigdNa(supabase: SupabaseClient, batchId: string, sinds: string | null): Promise<boolean> {
  if (!sinds) return false;
  const { data } = await supabase
    .from('audit_log')
    .select('id')
    .eq('action', 'batch_status')
    .eq('entity_id', batchId)
    .neq('admin_name', PLANNING_ADMIN_NAAM)
    .gt('created_at', sinds)
    .limit(1);
  return (data?.length ?? 0) > 0;
}

export type PlanningRondeResultaat = { bekeken: number; gepauzeerd: number; hervat: number; fouten: string[] };

/** Elke minuut (cron): batches openen en sluiten volgens hun planning. */
export async function voerPlanningenUit(supabase: SupabaseClient, nu: Date = new Date()): Promise<PlanningRondeResultaat> {
  const res: PlanningRondeResultaat = { bekeken: 0, gepauzeerd: 0, hervat: 0, fouten: [] };
  const { data: rijen, error } = await supabase
    .from('batch_planning')
    .select('batch_id, actief, vensters, uitzonderingen, laatste_toestand, laatste_wissel_op')
    .eq('actief', true);
  if (error) {
    if (!tabelOntbreekt(error)) res.fouten.push(error.message);
    return res;
  }
  if (!rijen?.length) return res;

  const batchIds = rijen.map(r => r.batch_id as string);
  const { data: batches, error: bErr } = await supabase
    .from('customer_batches')
    .select('id, customer_id, branch, status, gepauzeerd_reden, is_paid, op_factuur')
    .in('id', batchIds);
  if (bErr) { res.fouten.push(bErr.message); return res; }
  const perId = new Map((batches ?? []).map(b => [b.id as string, b as BatchRij]));

  for (const rij of rijen as PlanningRij[]) {
    const batch = perId.get(rij.batch_id);
    const planning = planningUitRij(rij);
    if (!batch || !planning) continue;
    /* Alleen lopende batches; een voltooide of onbetaalde batch laat de planning met rust. */
    if (batch.status !== 'active' && batch.status !== 'paused') continue;
    res.bekeken++;

    const gewenst = toestandOp(planning, nu);
    const isWissel = rij.laatste_toestand !== gewenst;
    const handmatig = !isWissel && gewenst === 'dicht' && batch.status === 'active'
      ? await handmatigGewijzigdNa(supabase, batch.id, rij.laatste_wissel_op)
      : false;
    const actie = planningActie({
      gewenst,
      status: batch.status,
      gepauzeerdReden: batch.gepauzeerd_reden,
      magLeveren: batchMagLeveren(batch),
      handmatigNaWissel: handmatig,
    });

    try {
      if (actie !== 'niets') {
        await zetStatus(supabase, batch, actie, planning, nu);
        if (actie === 'pauzeren') res.gepauzeerd++;
        else res.hervat++;
      }
      if (isWissel) {
        await supabase
          .from('batch_planning')
          .update({ laatste_toestand: gewenst, laatste_wissel_op: nu.toISOString(), laatste_fout: null })
          .eq('batch_id', batch.id);
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      res.fouten.push(`${batch.id}: ${msg}`);
      await supabase.from('batch_planning').update({ laatste_fout: msg.slice(0, 480) }).eq('batch_id', batch.id);
    }
  }
  return res;
}

async function zetStatus(supabase: SupabaseClient, batch: BatchRij, actie: 'pauzeren' | 'hervatten', planning: Planning, nu: Date) {
  const naar = actie === 'pauzeren'
    ? { status: 'paused', gepauzeerd_reden: 'planning' }
    : { status: 'active', gepauzeerd_reden: null };
  let q = supabase.from('customer_batches').update(naar).eq('id', batch.id);
  /* Alleen omzetten als niemand er intussen aan zat. */
  q = actie === 'pauzeren' ? q.eq('status', 'active') : q.eq('status', 'paused').eq('gepauzeerd_reden', 'planning');
  const { data, error } = await q.select('id');
  if (error) throw new Error(error.message);
  if (!data?.length) return;

  const wissel = volgendeWissel(planning, nu);
  const { data: klant } = await supabase.from('customers').select('name').eq('id', batch.customer_id).maybeSingle();
  await logAudit({
    adminId: null,
    adminName: PLANNING_ADMIN_NAAM,
    action: 'batch_status',
    entityType: 'customer_batch',
    entityId: batch.id,
    details: {
      customer_id: batch.customer_id,
      customer_name: klant?.name ?? null,
      branch: batch.branch,
      status_before: batch.status,
      status_after: naar.status,
      door: 'planning',
      volgende_wissel: wissel ? { op: wissel.op.toISOString(), naar: wissel.naar } : null,
    },
  });

  /* Meta-campagnes mee: gepauzeerd = campagnes die alleen bij deze batch horen uit. */
  await reconcileBatchMetaCampaigns(supabase, batch.id, 'cron').catch(err =>
    console.error('[batchPlanning] Meta bijwerken mislukt', { batchId: batch.id, err: err instanceof Error ? err.message : err }),
  );
}

/* ------------------------------------------------------------------------ */
/* Leads die binnenkomen terwijl een batch volgens planning dicht is         */
/* ------------------------------------------------------------------------ */

type DichteBatch = { id: string; customer_id: string; campagnes: string[]; planning: Planning };
let dichtCache: { tot: number; batches: DichteBatch[] } | null = null;

/** Alleen voor tests. */
export function _legeDichtCache() { dichtCache = null; }

async function dichteBatches(supabase: SupabaseClient): Promise<DichteBatch[]> {
  if (dichtCache && dichtCache.tot > Date.now()) return dichtCache.batches;
  const { data, error } = await supabase
    .from('customer_batches')
    .select('id, customer_id, meta_campaign_ids')
    .eq('status', 'paused')
    .eq('gepauzeerd_reden', 'planning');
  if (error) {
    /* Kolomwaarde onbekend of storing: gewoon verdelen zoals altijd. */
    dichtCache = { tot: Date.now() + 60_000, batches: [] };
    return [];
  }
  const rows = (data ?? []).filter(b => Array.isArray(b.meta_campaign_ids) && b.meta_campaign_ids.length > 0);
  if (rows.length === 0) {
    dichtCache = { tot: Date.now() + 60_000, batches: [] };
    return [];
  }
  /* Een campagne die ook bij een open batch hoort, loopt gewoon door; zo'n
     lead is voor die open batch, niet om te bewaren. */
  const { data: open } = await supabase
    .from('customer_batches')
    .select('meta_campaign_ids')
    .eq('status', 'active')
    .not('meta_campaign_ids', 'eq', '{}');
  const openCampagnes = new Set((open ?? []).flatMap(b => (Array.isArray(b.meta_campaign_ids) ? b.meta_campaign_ids : []).map(String)));
  const planningen = await laadPlanningen(supabase, rows.map(b => b.id as string));
  const batches = rows
    .filter(b => planningen.has(b.id as string))
    .map(b => ({
      id: b.id as string,
      customer_id: b.customer_id as string,
      campagnes: (b.meta_campaign_ids as unknown[]).map(String).filter(c => !openCampagnes.has(c)),
      planning: planningen.get(b.id as string)!,
    }));
  dichtCache = { tot: Date.now() + 60_000, batches };
  return batches;
}

/**
 * Een verse lead uit de campagne van een batch die volgens planning dicht is.
 * Gaat die batch binnen 48 uur weer open, dan wordt de lead voor die batch
 * bewaard (wachtrij, kort na de opening). Anders gewoon verdelen: een andere
 * geschikte klant, of Restleads.
 *
 * Geeft true als de lead is bewaard.
 */
export async function bewaarVoorGeslotenBatch(
  supabase: SupabaseClient,
  lead: { id: string; meta_campaign_id?: string | null },
  nu: Date = new Date(),
): Promise<boolean> {
  const campagne = lead.meta_campaign_id ? String(lead.meta_campaign_id) : '';
  if (!campagne) return false;
  const batches = await dichteBatches(supabase);
  const grens = nu.getTime() + BEWAAR_MAX_UUR * 3_600_000;
  const kandidaten = batches
    .filter(b => b.campagnes.includes(campagne))
    .map(b => ({ b, opening: volgendeOpening(b.planning, nu) }))
    .filter((k): k is { b: DichteBatch; opening: Date } => !!k.opening && k.opening.getTime() <= grens)
    .sort((x, y) => x.opening.getTime() - y.opening.getTime());
  const keuze = kandidaten[0];
  if (!keuze) return false;

  /* Een paar minuten na de opening: dan heeft de cron de batch weer op actief gezet. */
  const moment = new Date(keuze.opening.getTime() + (3 + Math.floor(Math.random() * 15)) * 60_000);
  const { gepland, fout } = await zetInWachtrij(supabase, [{
    lead_id: lead.id,
    customer_id: keuze.b.customer_id,
    batch_id: keuze.b.id,
    gepland_voor: moment.toISOString(),
    soort: 'planning',
    reden: `Batch volgens planning dicht; bewaard tot de opening (${momentTekst(keuze.opening)}).`,
    aangemaakt_door: 'planning',
    negeer_geo: false,
  }]);
  if (fout) console.error('[batchPlanning] bewaren mislukt, gewoon verdelen', { leadId: lead.id, fout });
  return gepland > 0;
}

/** Voor de wachtrij: wanneer gaat deze (volgens planning gesloten) batch weer open? */
export async function openingVanBatch(supabase: SupabaseClient, batchId: string, nu: Date = new Date()): Promise<Date | null> {
  const p = (await laadPlanningen(supabase, [batchId])).get(batchId);
  return p ? volgendeOpening(p, nu) : null;
}

/* ------------------------------------------------------------------------ */
/* Portaal                                                                    */
/* ------------------------------------------------------------------------ */

export type PortaalPlanning = {
  /** Levering loopt volgens een vaste planning. */
  actief: true;
  /** Nu gepauzeerd door de planning. */
  dicht: boolean;
  /** Dicht: wanneer de levering hervat. Open: wanneer de volgende pauze begint. */
  volgende_wissel: string | null;
};

/** Alleen wat de klant mag zien: dat er een planning is en wanneer het wisselt. */
export async function portaalPlanningen(
  supabase: SupabaseClient,
  batches: { id: string; status?: string | null; gepauzeerd_reden?: string | null }[],
  nu: Date = new Date(),
): Promise<Map<string, PortaalPlanning>> {
  const planningen = await laadPlanningen(supabase, batches.map(b => b.id));
  const uit = new Map<string, PortaalPlanning>();
  for (const b of batches) {
    const p = planningen.get(b.id);
    if (!p) continue;
    /* De werkelijke stand van de batch telt, niet alleen het schema: een
       admin kan hem tussendoor met de hand open of dicht hebben gezet. */
    const dicht = b.status === 'paused' && b.gepauzeerd_reden === 'planning';
    let volgende: Date | null;
    if (dicht) {
      volgende = volgendeOpening(p, nu);
      if (volgende && volgende.getTime() <= nu.getTime()) volgende = null; // gaat zo open
    } else {
      const w = volgendeWissel(p, nu);
      volgende = w && w.naar === 'dicht' ? w.op : null;
    }
    uit.set(b.id, { actief: true, dicht, volgende_wissel: volgende ? volgende.toISOString() : null });
  }
  return uit;
}

/** Vervolgbatch (doorlopen): dezelfde planning, opnieuw toe te passen. */
export async function kopieerPlanning(supabase: SupabaseClient, vanBatchId: string, naarBatchId: string): Promise<void> {
  const { data, error } = await supabase
    .from('batch_planning')
    .select('actief, vensters, uitzonderingen, bijgewerkt_door')
    .eq('batch_id', vanBatchId)
    .maybeSingle();
  if (error || !data) return;
  const { error: insErr } = await supabase.from('batch_planning').insert({ ...data, batch_id: naarBatchId });
  if (insErr) throw new Error(insErr.message);
}
