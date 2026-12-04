/**
 * Volgorde van het admin-menu op basis van gebruik.
 *
 * Per gebruiker houden we in de browser bij hoe vaak elk menu-item wordt
 * geopend. Een paar vaste items staan altijd bovenaan; de rest volgt op
 * gebruik, met de oorspronkelijke volgorde als tiebreak (dus zonder
 * gegevens blijft het menu zoals het was).
 */

export const VAST_BOVENAAN = ['/admin', '/admin/leads', '/admin/reclamaties', '/admin/restleads'];

export type NavTellingen = Record<string, number>;

const opslagSleutel = (userId: string) => `wl-admin-nav-gebruik:${userId}`;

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

export function leesNavTellingen(userId: string): NavTellingen {
  try {
    const ruw = localStorage.getItem(opslagSleutel(userId));
    const data = ruw ? (JSON.parse(ruw) as unknown) : null;
    if (!data || typeof data !== 'object') return {};
    const uit: NavTellingen = {};
    for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
      if (typeof v === 'number' && Number.isFinite(v) && v > 0) uit[k] = v;
    }
    return uit;
  } catch {
    return {};
  }
}

export function telNavBezoek(userId: string, href: string): void {
  try {
    const t = leesNavTellingen(userId);
    t[href] = (t[href] ?? 0) + 1;
    localStorage.setItem(opslagSleutel(userId), JSON.stringify(t));
  } catch {
    /* geen opslag beschikbaar: dan blijft de standaardvolgorde */
  }
}
