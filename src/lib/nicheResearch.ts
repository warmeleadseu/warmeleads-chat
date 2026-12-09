import type { SupabaseClient } from '@supabase/supabase-js';
import { normalizeBatchKind } from './batchKind';

/** Systeem-branche voor facturatie-FK; geen inbound Zapier-leads. */
export const NICHE_RESEARCH_SYSTEM_BRANCH = 'niche_research';

/** Standaardbedrag onderzoeksbatch (excl. btw), zoals in het klantportaal. */
export const NICHE_RESEARCH_STANDAARD_BEDRAG = 1000;
/** Bovengrens voor een vrij ingevuld onderzoeksbedrag (vangt typefouten als 100000 i.p.v. 10000 af). */
export const NICHE_RESEARCH_MAX_BEDRAG = 50000;

/**
 * Leest het onderzoeksbedrag (excl. btw) dat admin/AM bij een onderzoeksbatch invult.
 * Leeg of ontbrekend = standaardbedrag (oude clients sturen niets mee).
 * Accepteert getallen en tekst met komma of punt als decimaalteken; rondt af op centen.
 */
export function leesNicheBedrag(
  invoer: unknown,
): { ok: true; bedrag: number } | { ok: false; error: string } {
  if (invoer === undefined || invoer === null || (typeof invoer === 'string' && invoer.trim() === '')) {
    return { ok: true, bedrag: NICHE_RESEARCH_STANDAARD_BEDRAG };
  }
  let getal: number;
  if (typeof invoer === 'number') {
    getal = invoer;
  } else if (typeof invoer === 'string') {
    const schoon = invoer.trim().replace(/[€\s]/g, '');
    // "1.250,50" → 1250.50; "1250,5" → 1250.5; "1250.50" → 1250.50
    // "1.500" (punt als duizendtal, zonder komma) → 1500, niet €1,50.
    const genormaliseerd = schoon.includes(',')
      ? schoon.replace(/\./g, '').replace(',', '.')
      : /^\d{1,3}(\.\d{3})+$/.test(schoon)
        ? schoon.replace(/\./g, '')
        : schoon;
    if (!/^\d+(\.\d+)?$/.test(genormaliseerd)) {
      return { ok: false, error: 'Vul een geldig bedrag in (bijv. 1500 of 1250,50).' };
    }
    getal = Number(genormaliseerd);
  } else {
    return { ok: false, error: 'Vul een geldig bedrag in.' };
  }
  if (!Number.isFinite(getal) || getal <= 0) {
    return { ok: false, error: 'Het onderzoeksbedrag moet hoger zijn dan €0.' };
  }
  if (getal > NICHE_RESEARCH_MAX_BEDRAG) {
    return { ok: false, error: `Het onderzoeksbedrag mag maximaal €${NICHE_RESEARCH_MAX_BEDRAG.toLocaleString('nl-NL')} zijn.` };
  }
  return { ok: true, bedrag: Math.round(getal * 100) / 100 };
}

export function isNicheResearchBatchKind(kind: string | null | undefined): boolean {
  return normalizeBatchKind(kind) === 'niche_research';
}

/** Branches waar inbound leads vandaan komen (niet de systeem-branche). */
export function isInboundLeadBranchSlug(slug: string | null | undefined): boolean {
  if (!slug || slug === NICHE_RESEARCH_SYSTEM_BRANCH) return false;
  return true;
}

export async function ensureCustomerHasBranch(
  supabase: SupabaseClient,
  customerId: string,
  branchSlug: string,
): Promise<void> {
  const { data } = await supabase.from('customers').select('branches').eq('id', customerId).single();
  const current = (data?.branches as string[] | null) ?? [];
  if (current.includes(branchSlug)) return;
  const next = [...current, branchSlug];
  await supabase.from('customers').update({ branches: next }).eq('id', customerId);
}

export async function validateLeadBranchSlug(
  supabase: SupabaseClient,
  slug: string,
): Promise<{ ok: true; name: string } | { ok: false; error: string }> {
  const trimmed = slug.trim();
  if (!trimmed) {
    return { ok: false, error: 'Kies een inbound-branche voor deze onderzoeksbatch.' };
  }
  if (trimmed === NICHE_RESEARCH_SYSTEM_BRANCH) {
    return { ok: false, error: 'Kies de echte lead-branche (niet Niche-onderzoek).' };
  }
  const { data, error } = await supabase
    .from('branches')
    .select('slug, name, is_active, is_partner_branch')
    .eq('slug', trimmed)
    .maybeSingle();
  if (error || !data) {
    return { ok: false, error: 'Branche bestaat niet. Maak de branche eerst aan in Beheer → Branches.' };
  }
  if (!data.is_active) {
    return { ok: false, error: 'De gekozen branche is niet actief.' };
  }
  if ((data as { is_partner_branch?: boolean | null }).is_partner_branch === true) {
    return { ok: false, error: 'Partner-branches kunnen niet als inbound lead-branche worden gekozen.' };
  }
  return { ok: true, name: data.name };
}
