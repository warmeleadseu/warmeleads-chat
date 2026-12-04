import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Volgorde van het admin-menu op basis van gebruik.
 *
 * Eén gezamenlijke telling voor alle gebruikers en apparaten: elke keer dat
 * iemand een menu-onderdeel opent, telt dat mee (app_settings, sleutel
 * NAV_SLEUTEL; alleen de server kan die tabel lezen). Dashboard, Leads CRM,
 * Reclamaties en Restleads staan altijd bovenaan; de rest volgt op gebruik,
 * met de oorspronkelijke volgorde als tiebreak.
 */

export const VAST_BOVENAAN = ['/admin', '/admin/leads', '/admin/reclamaties', '/admin/restleads'];
export const NAV_SLEUTEL = 'admin_nav_gebruik';

export type NavTellingen = Record<string, number>;

/** Alleen echte admin-paden, en niet onbeperkt veel. */
const GELDIG_PAD = /^\/admin(\/[a-z0-9-]+){0,3}$/;
const MAX_ITEMS = 150;
export const isGeldigNavPad = (pad: unknown): pad is string => typeof pad === 'string' && pad.length <= 80 && GELDIG_PAD.test(pad);

/** Het menu-item dat bij een pad hoort: het langste passende href. */
export function navItemVoorPad(hrefs: string[], pad: string): string | null {
  let beste: string | null = null;
  for (const h of hrefs) {
    const past = h === '/admin' ? pad === '/admin' : pad === h || pad.startsWith(`${h}/`);
    if (past && (!beste || h.length > beste.length)) beste = h;
  }
  return beste;
}

export function sorteerNav<T extends { href: string }>(items: T[], tellingen: NavTellingen, vast: string[] = VAST_BOVENAAN): T[] {
  const index = new Map(items.map((it, i) => [it.href, i]));
  const vasteItems = vast.map(h => items.find(it => it.href === h)).filter((it): it is T => !!it);
  const rest = items
    .filter(it => !vast.includes(it.href))
    .sort((a, b) => (tellingen[b.href] ?? 0) - (tellingen[a.href] ?? 0) || index.get(a.href)! - index.get(b.href)!);
  return [...vasteItems, ...rest];
}

export function parseTellingen(ruw: unknown): NavTellingen {
  let data: unknown = ruw;
  if (typeof ruw === 'string') {
    try { data = JSON.parse(ruw); } catch { return {}; }
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {};
  const uit: NavTellingen = {};
  for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
    if (isGeldigNavPad(k) && typeof v === 'number' && Number.isFinite(v) && v > 0) uit[k] = Math.floor(v);
  }
  return uit;
}

/* ---------- server ---------- */

export async function leesNavTellingenDb(supabase: SupabaseClient): Promise<{ tellingen: NavTellingen; ruw: string | null }> {
  const { data } = await supabase.from('app_settings').select('value').eq('key', NAV_SLEUTEL).maybeSingle();
  const ruw = data?.value == null ? null : String(data.value);
  return { tellingen: parseTellingen(ruw), ruw };
}

/**
 * Telt één bezoek. Lezen en terugschrijven gebeurt met een controle op de
 * oude waarde, zodat twee gelijktijdige kliks elkaar niet overschrijven; bij
 * een botsing proberen we het opnieuw.
 */
export async function verhoogNavTelling(supabase: SupabaseClient, href: string, pogingen = 4): Promise<boolean> {
  if (!isGeldigNavPad(href)) return false;
  for (let i = 0; i < pogingen; i++) {
    const { tellingen, ruw } = await leesNavTellingenDb(supabase);
    if (!(href in tellingen) && Object.keys(tellingen).length >= MAX_ITEMS) return false;
    tellingen[href] = (tellingen[href] ?? 0) + 1;
    const nieuw = JSON.stringify(tellingen);
    const nu = new Date().toISOString();

    if (ruw === null) {
      const { error } = await supabase.from('app_settings').insert({ key: NAV_SLEUTEL, value: nieuw, updated_at: nu });
      if (!error) return true;
      continue; // iemand anders maakte de rij net aan
    }
    const { data, error } = await supabase
      .from('app_settings')
      .update({ value: nieuw, updated_at: nu })
      .eq('key', NAV_SLEUTEL)
      .eq('value', ruw)
      .select('key');
    if (!error && data && data.length > 0) return true;
  }
  return false;
}
