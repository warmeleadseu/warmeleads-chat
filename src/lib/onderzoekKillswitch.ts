import type { SupabaseClient } from '@supabase/supabase-js';
import { isNicheResearchBatchKind, isPipelineBatchKind } from './batchKind';
import { batchMagLeveren } from './doorlopenRegels';
import { reconcileBatchMetaCampaigns } from './metaBatchCampaignSync';
import { logAudit } from './audit';
import { getMetaCredentials, META_GRAPH_URL } from './meta';
import { normalizeCampaignIds } from './metaBatchCampaignSync';

/**
 * Killswitch voor onderzoeksbatches (migraties 209 en 210).
 *
 * Een onderzoeksbatch loopt standaard door. Met `stop_na_leads` stopt hij bij
 * dat aantal geleverde leads: status voltooid, waardoor de verdeling hem
 * overslaat en de Meta-sync zijn campagnes op pauze zet (behalve campagnes die
 * een andere actieve batch nog gebruikt). Is er een `vervolg_batch_id`, dan
 * gaat die vooraf klaargezette gewone batch op hetzelfde moment live.
 *
 * Daarnaast kan `stop_bij_besteding` (euro) gelden: de uitgaven van de
 * gekoppelde campagnes sinds de start van de batch, plus (met
 * `besteding_campagne_naam`) die van alle campagnes met dat naamdeel, ook als
 * ze nu uit staan. Beide grenzen gelden tegelijk; welke het eerst gehaald
 * wordt, laat de killswitch afgaan.
 */

const SYSTEEM_NAAM = 'Systeem (killswitch onderzoeksbatch)';
/** Statussen waarin een vervolgbatch klaar kan staan. */
export const VERVOLG_STATUSSEN = ['paused', 'pending_payment'] as const;

export type KillswitchBatch = {
  batch_kind?: string | null;
  status?: string | null;
  stop_na_leads?: number | null;
  leads_delivered?: number | null;
  stop_bij_besteding?: number | string | null;
  besteding_stand?: number | string | null;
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

/** Leest een ingevuld bedrag: leeg → null, anders euro's > 0 (afgerond op centen). */
export function leesStopBijBesteding(raw: unknown): { ok: true; waarde: number | null } | { ok: false; fout: string } {
  if (raw === null || raw === undefined || raw === '') return { ok: true, waarde: null };
  const n = typeof raw === 'number' ? raw : Number(String(raw).trim().replace(',', '.'));
  if (!Number.isFinite(n) || n <= 0 || n > 1_000_000) {
    return { ok: false, fout: 'Het stopbedrag moet een bedrag boven € 0 zijn (of leeg voor geen bedraggrens).' };
  }
  return { ok: true, waarde: Math.round(n * 100) / 100 };
}

/** Is het stopbedrag gehaald volgens de laatst opgehaalde besteding? (los van de status) */
export function bestedingGrensBereikt(b: Pick<KillswitchBatch, 'batch_kind' | 'stop_bij_besteding' | 'besteding_stand'>): boolean {
  if (!isNicheResearchBatchKind(b.batch_kind)) return false;
  const grens = Number(b.stop_bij_besteding);
  if (!Number.isFinite(grens) || grens <= 0) return false;
  if (b.besteding_stand === null || b.besteding_stand === undefined) return false;
  const stand = Number(b.besteding_stand);
  return Number.isFinite(stand) && stand >= grens;
}

/** Leads- óf bedraggrens gehaald. */
export function killswitchGrensBereikt(b: KillswitchBatch): boolean {
  return stopAantalBereikt(b) || bestedingGrensBereikt(b);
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
  return b.status === 'active' && !b.killswitch_op && killswitchGrensBereikt(b);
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
    .select('id, customer_id, branch, batch_kind, status, stop_na_leads, leads_delivered, stop_bij_besteding, besteding_stand, killswitch_op, vervolg_batch_id')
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
      stop_bij_besteding: batch.stop_bij_besteding ?? null,
      besteding_stand: batch.besteding_stand ?? null,
      grens: stopAantalBereikt(batch) ? 'leads' : 'besteding',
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

/** Datum (Europe/Amsterdam, YYYY-MM-DD) vanaf wanneer de besteding meetelt: start of aanmaak van de batch. */
export function bestedingVanaf(b: { created_at: string; starts_at?: string | null }): string {
  const start = b.starts_at && new Date(b.starts_at) > new Date(b.created_at) ? b.starts_at : b.created_at;
  return new Date(start).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });
}

/** Naamdeel voor de besteding: 3–100 tekens, leeg = geen. */
export function leesBestedingCampagneNaam(raw: unknown): { ok: true; waarde: string | null } | { ok: false; fout: string } {
  if (raw === null || raw === undefined) return { ok: true, waarde: null };
  if (typeof raw !== 'string') return { ok: false, fout: 'Campagnenaam moet tekst zijn' };
  const t = raw.trim().replace(/\s+/g, ' ');
  if (!t) return { ok: true, waarde: null };
  if (t.length < 3) return { ok: false, fout: 'Vul bij de campagnenaam minimaal 3 tekens in, anders telt bijna elke campagne mee' };
  if (t.length > 100) return { ok: false, fout: 'Campagnenaam mag hooguit 100 tekens zijn' };
  return { ok: true, waarde: t };
}

/** Telt de besteding per campagne op; een campagne die op beide manieren gevonden is, telt één keer. */
export function somBestedingPerCampagne(rijen: { campaign_id?: string; spend?: string | number }[]): number {
  const perCampagne = new Map<string, number>();
  let zonderId = 0;
  for (const r of rijen) {
    const bedrag = Number(r.spend) || 0;
    if (r.campaign_id) perCampagne.set(r.campaign_id, bedrag);
    else zonderId += bedrag;
  }
  let totaal = zonderId;
  for (const v of perCampagne.values()) totaal += v;
  return Math.round(totaal * 100) / 100;
}

/**
 * Totale besteding (euro) van `sinds` t/m vandaag, live uit Meta: de gekoppelde
 * campagnes plus, als `naamDeel` gezet is, alle campagnes met die tekst in de
 * naam (ook als ze nu uit staan).
 */
export async function haalCampagneBestedingOp(campaignIds: string[], sinds: string, naamDeel?: string | null): Promise<number> {
  const ids = normalizeCampaignIds(campaignIds);
  const naam = naamDeel?.trim() || null;
  if (ids.length === 0 && !naam) return 0;
  const cred = await getMetaCredentials();
  if (!cred?.accessToken || !cred.adAccountId) throw new Error('Meta API niet geconfigureerd (token / ad account)');
  const account = cred.adAccountId.trim().startsWith('act_') ? cred.adAccountId.trim() : `act_${cred.adAccountId.trim()}`;
  const vandaag = new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });
  const filters: unknown[] = [];
  if (ids.length > 0) filters.push([{ field: 'campaign.id', operator: 'IN', value: ids }]);
  if (naam) filters.push([{ field: 'campaign.name', operator: 'CONTAIN', value: naam }]);
  const rijen: { campaign_id?: string; spend?: string }[] = [];
  for (const filtering of filters) {
    let url: string | null =
      `${META_GRAPH_URL}/${account}/insights?` +
      new URLSearchParams({
        fields: 'campaign_id,spend',
        level: 'campaign',
        time_range: JSON.stringify({ since: sinds, until: vandaag < sinds ? sinds : vandaag }),
        filtering: JSON.stringify(filtering),
        limit: '100',
        access_token: cred.accessToken,
      }).toString();
    while (url) {
      const res: Response = await fetch(url);
      const json = (await res.json().catch(() => ({}))) as { data?: { campaign_id?: string; spend?: string }[]; paging?: { next?: string }; error?: { message?: string } };
      if (!res.ok || json.error) throw new Error(`Meta insights: ${json.error?.message || `HTTP ${res.status}`}`);
      rijen.push(...(json.data ?? []));
      url = json.paging?.next ?? null;
    }
  }
  return somBestedingPerCampagne(rijen);
}

/** Haalt de besteding van een onderzoeksbatch op en slaat hem op. Geeft de nieuwe stand terug. */
export async function werkBestedingBij(
  supabase: SupabaseClient,
  b: { id: string; created_at: string; starts_at?: string | null; meta_campaign_ids?: unknown; besteding_campagne_naam?: string | null },
): Promise<number> {
  const stand = await haalCampagneBestedingOp(normalizeCampaignIds(b.meta_campaign_ids), bestedingVanaf(b), b.besteding_campagne_naam);
  await supabase
    .from('customer_batches')
    .update({ besteding_stand: stand, besteding_bijgewerkt_op: new Date().toISOString() })
    .eq('id', b.id);
  return stand;
}

/**
 * Cron (elk kwartier): werkt de besteding bij van actieve onderzoeksbatches met
 * een bedraggrens en laat de killswitch afgaan bij batches die een grens haalden.
 */
export async function controleerKillswitches(supabase: SupabaseClient): Promise<{ afgegaan: string[]; fouten: string[] }> {
  const afgegaan: string[] = [];
  const fouten: string[] = [];
  const { data, error } = await supabase
    .from('customer_batches')
    .select('id, batch_kind, status, stop_na_leads, leads_delivered, stop_bij_besteding, besteding_stand, killswitch_op, created_at, starts_at, meta_campaign_ids, besteding_campagne_naam')
    .eq('batch_kind', 'niche_research')
    .eq('status', 'active')
    .or('stop_na_leads.not.is.null,stop_bij_besteding.not.is.null')
    .limit(100);
  if (error) return { afgegaan, fouten: [error.message] };
  for (const b of data ?? []) {
    try {
      let rij: KillswitchBatch = b;
      if (b.stop_bij_besteding !== null && !b.killswitch_op) {
        const stand = await werkBestedingBij(supabase, b);
        rij = { ...b, besteding_stand: stand };
      }
      if (!killswitchMoetAfgaan(rij)) continue;
      const u = await voerKillswitchUit(supabase, b.id, 'cron');
      if (u.afgegaan) afgegaan.push(b.id);
    } catch (e) {
      fouten.push(`${b.id}: ${(e as Error).message}`);
    }
  }
  return { afgegaan, fouten };
}
