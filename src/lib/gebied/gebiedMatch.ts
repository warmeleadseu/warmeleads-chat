import { afstandTotRandKm, leesGeometrie, oppervlakteKm2, puntInGebied } from './geometrie';

/**
 * Eén plek die zegt of een lead in een getekend doelgebied (target_type
 * 'gebied') valt. Elke module die doelgebieden toetst (verdeling, restleads,
 * reclamaties, niche-onderzoek, handmatig toewijzen) gebruikt deze functie,
 * zodat ze nooit uit elkaar lopen.
 *
 * Een lead zonder coördinaten valt erbuiten: zonder punt is er niets te
 * toetsen (in de praktijk ~1 op 3.000 leads).
 */

export const GEBIED_TYPE = 'gebied';

export function isGebiedDoel(t: { target_type?: string | null }): boolean {
  return t.target_type === GEBIED_TYPE;
}

export function gebiedMatch(
  lead: { lat?: number | null; lng?: number | null },
  t: { geometrie?: unknown; marge_km?: number | null },
): { matches: boolean; distance_km: number | null } {
  const marge = Number(t.marge_km);
  const r = puntInGebied(lead.lat ?? null, lead.lng ?? null, t.geometrie, Number.isFinite(marge) && marge > 0 ? Math.min(100, marge) : 0);
  return { matches: r.binnen, distance_km: r.afstandKm };
}

const straalCache = new WeakMap<object, number>();

/**
 * De verdeling geeft bij gelijke klanten voorrang aan het kleinste gebied
 * (kleinste straal). Voor een getekend gebied is dat de straal van een cirkel
 * met dezelfde oppervlakte.
 */
export function gebiedStraalKm(t: { geometrie?: unknown }): number {
  const g = t.geometrie;
  if (!g || typeof g !== 'object') return 999;
  const bekend = straalCache.get(g);
  if (bekend != null) return bekend;
  const mp = leesGeometrie(g);
  const r = mp ? Math.max(1, Math.round(Math.sqrt(oppervlakteKm2(mp) / Math.PI))) : 999;
  straalCache.set(g, r);
  return r;
}

/**
 * Hoe ver ligt de lead buiten het getekende gebied, gemeten vanaf de rand
 * inclusief marge? 0 = erbinnen, null = niet te bepalen (geen punt).
 */
export function gebiedAfstandBuitenKm(
  lead: { lat?: number | null; lng?: number | null },
  t: { geometrie?: unknown; marge_km?: number | null },
): number | null {
  if (lead.lat == null || lead.lng == null) return null;
  const mp = t.geometrie && typeof t.geometrie === 'object' ? leesGeometrie(t.geometrie) : null;
  if (!mp) return null;
  if (puntInGebied(lead.lat, lead.lng, t.geometrie, 0).binnen) return 0;
  const marge = Number(t.marge_km);
  const buiten = afstandTotRandKm(lead.lat, lead.lng, mp) - (Number.isFinite(marge) && marge > 0 ? Math.min(100, marge) : 0);
  return buiten <= 0 ? 0 : Math.round(buiten * 10) / 10;
}
