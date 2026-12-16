import type { SupabaseClient } from '@supabase/supabase-js';
import { logAudit } from './audit';
import { distributeLead } from './distribution';
import { calculateQualityScore } from './leadQuality';
import { heeftOokInteresse, kruisverkoopLead, voorgesteldeBranches } from './ookInteresse';

/**
 * Serverkant van "ook interesse": een lead ook als lead in een andere branche
 * zetten en verdelen. Gebruikt door de knop in /admin/ook-interesse en
 * automatisch door de lead-webhook. Zie src/lib/ookInteresse.ts.
 */

/** Branches waarin een lead aangeboden kan worden (geen partner-, bulk- of onderzoeksbranches). */
export async function branchesVoorAanbod(supabase: SupabaseClient): Promise<{ slug: string; name: string }[]> {
  const { data } = await supabase.from('branches').select('slug, name, is_partner_branch, is_active').eq('is_active', true).order('name');
  return (data ?? [])
    .filter(b => b.is_partner_branch !== true && !['bulk', 'onderzoeksbatch', 'niche_research'].includes(String(b.slug)))
    .map(b => ({ slug: String(b.slug), name: String(b.name) }));
}

export async function klantNamen(supabase: SupabaseClient, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const { data } = await supabase.from('customers').select('id, name').in('id', [...new Set(ids)]);
  return new Map((data ?? []).map(c => [String(c.id), String(c.name)]));
}

export type KruisverkoopUitslag =
  | { ok: true; nieuwe_lead_id: string; klanten: string[]; gepland: boolean; zonder_locatie: boolean }
  | { ok: false; status: number; fout: string };

/**
 * Nieuwe lead in `branch` met de contactgegevens van `bronLeadId`, en meteen
 * verdelen. Eén keer per lead en branche; niet als de persoon de toestemming
 * introk of de afgelopen 30 dagen al als lead in die branche staat.
 */
export async function maakKruisverkoopLead(
  supabase: SupabaseClient,
  o: { bronLeadId: string; branch: string; door: { id: string; name?: string | null } | null; branches?: { slug: string }[] },
): Promise<KruisverkoopUitslag> {
  const branches = o.branches ?? await branchesVoorAanbod(supabase);
  if (!branches.some(b => b.slug === o.branch)) return { ok: false, status: 400, fout: 'Onbekende branche' };

  const { data: bron } = await supabase.from('leads').select('*').eq('id', o.bronLeadId).maybeSingle();
  if (!bron) return { ok: false, status: 404, fout: 'Lead niet gevonden' };
  if (bron.branch === o.branch) return { ok: false, status: 400, fout: 'De lead staat al in deze branche' };
  if (bron.toestemming_ingetrokken_op) return { ok: false, status: 400, fout: 'Deze persoon heeft de toestemming ingetrokken; niet meer delen' };

  const { data: eerder } = await supabase.from('lead_kruisverkoop').select('id').eq('bron_lead_id', o.bronLeadId).eq('branch', o.branch).maybeSingle();
  if (eerder) return { ok: false, status: 409, fout: 'Deze lead is al in deze branche aangeboden' };

  if (bron.email) {
    const { data: dubbel } = await supabase.from('leads').select('id').eq('email', bron.email).eq('branch', o.branch)
      .gte('created_at', new Date(Date.now() - 30 * 86_400_000).toISOString()).limit(1);
    if (dubbel?.length) return { ok: false, status: 409, fout: 'Deze persoon staat de afgelopen 30 dagen al als lead in die branche' };
  }

  const vandaag = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(new Date());
  const nieuw = kruisverkoopLead(bron as Record<string, unknown>, o.branch, vandaag);
  const quality_score = calculateQualityScore(nieuw as Parameters<typeof calculateQualityScore>[0]);
  const { data: lead, error } = await supabase.from('leads').insert({ ...nieuw, quality_score }).select('id, branch, lat, lng').single();
  if (error || !lead) return { ok: false, status: 500, fout: 'Lead aanmaken mislukt' };

  const { error: kErr } = await supabase.from('lead_kruisverkoop').insert({ bron_lead_id: o.bronLeadId, nieuwe_lead_id: lead.id, branch: o.branch, aangemaakt_door: o.door?.id ?? null });
  if (kErr) {
    /* Tegelijk aangemaakt (knop en webhook): de andere was eerder. Deze weer weg. */
    await supabase.from('leads').delete().eq('id', lead.id);
    return { ok: false, status: 409, fout: 'Deze lead is al in deze branche aangeboden' };
  }

  let klanten: string[] = [];
  let gepland = false;
  if (lead.lat && lead.lng) {
    try {
      const r = await distributeLead({ id: lead.id, branch: lead.branch, lat: lead.lat, lng: lead.lng });
      const namen = await klantNamen(supabase, [...r.assignments.map(a => a.customer_id), ...(r.gepland ? [r.gepland.customer_id] : [])]);
      klanten = [...namen.values()];
      gepland = !!r.gepland;
    } catch (e) {
      console.error('[kruisverkoop] verdelen mislukt', lead.id, e);
    }
  }

  await logAudit({
    adminId: o.door?.id ?? null, adminName: o.door?.name ?? 'automatisch (ook interesse)', action: 'lead_kruisverkoop', entityType: 'lead', entityId: lead.id,
    details: { bron_lead_id: o.bronLeadId, van_branch: bron.branch, naar_branch: o.branch, klanten, gepland, automatisch: !o.door },
  });
  return { ok: true, nieuwe_lead_id: lead.id, klanten, gepland, zonder_locatie: !(lead.lat && lead.lng) };
}

/**
 * Automatisch vanuit de webhook: voor elke branche die het antwoord noemt een
 * lead aanmaken en verdelen. Wat niet kan (al gedaan, dubbel, ingetrokken)
 * wordt stil overgeslagen.
 */
export async function verwerkOokInteresse(supabase: SupabaseClient, leadId: string, antwoord: string): Promise<string[]> {
  if (!heeftOokInteresse(antwoord)) return [];
  const { data: lead } = await supabase.from('leads').select('branch').eq('id', leadId).maybeSingle();
  if (!lead) return [];
  const branches = await branchesVoorAanbod(supabase);
  const doelen = voorgesteldeBranches(antwoord, String(lead.branch), branches.map(b => b.slug));
  const gemaakt: string[] = [];
  for (const branch of doelen) {
    const r = await maakKruisverkoopLead(supabase, { bronLeadId: leadId, branch, door: null, branches });
    if (r.ok) gemaakt.push(branch);
  }
  return gemaakt;
}
