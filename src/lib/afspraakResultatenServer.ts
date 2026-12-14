import type { SupabaseClient } from '@supabase/supabase-js';
import {
  AFSPRAAK_RESULTATEN_SLEUTEL,
  leesAfspraakInstelling,
  nlMiddernacht,
  type AfspraakResultatenInstelling,
  type AfspraakRij,
  type Resultaat,
} from './afspraakResultaten';

/** De instelling uit app_settings; null = functie staat uit. */
export async function laadAfspraakInstelling(supabase: SupabaseClient): Promise<AfspraakResultatenInstelling | null> {
  const { data, error } = await supabase.from('app_settings').select('value').eq('key', AFSPRAAK_RESULTATEN_SLEUTEL).maybeSingle();
  if (error) return null;
  return leesAfspraakInstelling(data?.value as string | null | undefined);
}

type Een<T> = T | T[] | null;
const een = <T,>(v: Een<T>): T | null => (Array.isArray(v) ? v[0] ?? null : v);

type LeadVeld = { naam_klant: string | null; plaatsnaam: string | null; branch: string; toestemming_ingetrokken_op: string | null };
type ToewijzingRij = { id: string; lead_id: string; status: string | null; portal_user_id: string | null; leads: Een<LeadVeld> };
type ResultaatRij = {
  assignment_id: string; lead_id: string; afspraak_op: string | null; resultaat: Resultaat | null;
  verplaatst_van: string | null; gefactureerd_week: string | null;
};

export type AfspraakMetScope = AfspraakRij & { portal_user_id: string | null; status: string | null };

const PAGINA = 1000;

/**
 * Toewijzingen die op of na inst.vanaf op status "afspraak" zijn gezet
 * (lead_status_wijzigingen). null = geen grens ingesteld, alles telt.
 */
export async function opAfspraakSinds(supabase: SupabaseClient, inst: AfspraakResultatenInstelling, assignmentId?: string): Promise<Set<string> | null> {
  if (!inst.vanaf) return null;
  const uit = new Set<string>();
  for (let p = 0; p < 20; p++) {
    let q = supabase
      .from('lead_status_wijzigingen')
      .select('assignment_id')
      .eq('customer_id', inst.partner_customer_id)
      .eq('naar', 'afspraak')
      .gte('gewijzigd_op', nlMiddernacht(inst.vanaf));
    if (assignmentId) q = q.eq('assignment_id', assignmentId);
    const { data, error } = await q.order('id').range(p * PAGINA, p * PAGINA + PAGINA - 1);
    if (error) throw new Error(`statuswijzigingen: ${error.message}`);
    for (const r of data ?? []) if (r.assignment_id) uit.add(r.assignment_id as string);
    if (!data || data.length < PAGINA) break;
  }
  return uit;
}

/**
 * Alle afspraken van de partner: toewijzingen op status "afspraak", plus alles
 * waar al een datum of resultaat bij staat (ook als de status later veranderde).
 * Alleen branches met een prijs doen mee.
 */
export async function laadAfspraken(supabase: SupabaseClient, inst: AfspraakResultatenInstelling): Promise<AfspraakMetScope[]> {
  const partner = inst.partner_customer_id;
  const resultaten = new Map<string, ResultaatRij>();
  for (let p = 0; p < 20; p++) {
    const { data, error } = await supabase
      .from('afspraak_resultaten')
      .select('assignment_id, lead_id, afspraak_op, resultaat, verplaatst_van, gefactureerd_week')
      .eq('customer_id', partner)
      .order('assignment_id')
      .range(p * PAGINA, p * PAGINA + PAGINA - 1);
    if (error) throw new Error(`afspraak_resultaten: ${error.message}`);
    for (const r of (data ?? []) as ResultaatRij[]) resultaten.set(r.assignment_id, r);
    if (!data || data.length < PAGINA) break;
  }

  const VELDEN = 'id, lead_id, status, portal_user_id, leads!inner(naam_klant, plaatsnaam, branch, toestemming_ingetrokken_op)';
  const toewijzingen = new Map<string, ToewijzingRij>();
  for (let p = 0; p < 20; p++) {
    const { data, error } = await supabase
      .from('lead_assignments')
      .select(VELDEN)
      .eq('customer_id', partner)
      .eq('status', 'afspraak')
      .neq('source', 'mirror')
      .order('id')
      .range(p * PAGINA, p * PAGINA + PAGINA - 1);
    if (error) throw new Error(`afspraken: ${error.message}`);
    for (const r of (data ?? []) as unknown as ToewijzingRij[]) toewijzingen.set(r.id, r);
    if (!data || data.length < PAGINA) break;
  }
  /* Wat vóór de grens op afspraak kwam, is al afgerekend; tenzij er al een datum of resultaat bij staat. */
  const sinds = await opAfspraakSinds(supabase, inst);
  if (sinds) for (const id of [...toewijzingen.keys()]) if (!sinds.has(id) && !resultaten.has(id)) toewijzingen.delete(id);
  const ontbrekend = [...resultaten.keys()].filter(id => !toewijzingen.has(id));
  for (let i = 0; i < ontbrekend.length; i += 200) {
    const { data, error } = await supabase.from('lead_assignments').select(VELDEN).in('id', ontbrekend.slice(i, i + 200));
    if (error) throw new Error(`afspraken (resultaten): ${error.message}`);
    for (const r of (data ?? []) as unknown as ToewijzingRij[]) toewijzingen.set(r.id, r);
  }

  const uit: AfspraakMetScope[] = [];
  for (const t of toewijzingen.values()) {
    const lead = een(t.leads);
    if (!lead || inst.prijzen[lead.branch] === undefined) continue;
    const r = resultaten.get(t.id);
    /* Wie zijn toestemming introk, laten we weg; tenzij er al een resultaat staat (dat moet gefactureerd kunnen worden). */
    if (lead.toestemming_ingetrokken_op && !r?.resultaat) continue;
    uit.push({
      assignment_id: t.id,
      lead_id: t.lead_id,
      naam: lead.naam_klant?.trim() || 'Onbekend',
      plaats: lead.plaatsnaam,
      branch: lead.branch,
      afspraak_op: r?.afspraak_op ?? null,
      resultaat: r?.resultaat ?? null,
      verplaatst_van: r?.verplaatst_van ?? null,
      gefactureerd_week: r?.gefactureerd_week ?? null,
      portal_user_id: t.portal_user_id,
      status: t.status,
    });
  }
  return uit;
}
