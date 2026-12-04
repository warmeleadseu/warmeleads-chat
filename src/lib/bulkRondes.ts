/**
 * Groepeert handmatige bulktoewijzingen van één klant tot "rondes", zodat een
 * superadmin een hele ronde in één keer kan terugdraaien.
 *
 * Een bulktoewijzing schrijft geen eigen ronde-id weg, maar de rijen van één
 * actie liggen dicht op elkaar (43 leads bij Ecoinstall liepen van 09:48 tot
 * 09:49). Rijen met dezelfde bron en minder dan MAX_GAT_MIN minuten ertussen
 * horen daarom bij dezelfde ronde.
 */

export const BULK_BRONNEN = ['bulk_assign', 'bulk_export'] as const;
export const MAX_GAT_MIN = 10;
export const RONDE_DAGEN = 30;

export type BulkRij = {
  assignment_id: string;
  lead_id: string;
  source: string;
  assigned_at: string;
  status?: string | null;
  wervingsdatum?: string | null;
};

export type BulkRonde = {
  sleutel: string;
  source: string;
  start: string;
  eind: string;
  aantal: number;
  assignment_ids: string[];
  lead_ids: string[];
  /** Leads die de klant al heeft opgepakt (status anders dan "nieuw"). */
  aantalBewerkt: number;
  oudsteWerving: string | null;
  nieuwsteWerving: string | null;
};

export function groepeerBulkRondes(
  rijen: BulkRij[],
  opties: { nu?: Date; dagen?: number; maxGatMin?: number } = {},
): BulkRonde[] {
  const nu = opties.nu ?? new Date();
  const grens = nu.getTime() - (opties.dagen ?? RONDE_DAGEN) * 86_400_000;
  const gatMs = (opties.maxGatMin ?? MAX_GAT_MIN) * 60_000;

  const perBron = new Map<string, Array<BulkRij & { t: number }>>();
  for (const r of rijen) {
    if (!(BULK_BRONNEN as readonly string[]).includes(r.source)) continue;
    const t = Date.parse(r.assigned_at);
    if (!Number.isFinite(t) || t < grens) continue;
    const lijst = perBron.get(r.source) ?? [];
    lijst.push({ ...r, t });
    perBron.set(r.source, lijst);
  }

  const rondes: BulkRonde[] = [];
  for (const [source, lijst] of perBron) {
    lijst.sort((a, b) => a.t - b.t);
    let huidig: Array<BulkRij & { t: number }> = [];
    const sluit = () => {
      if (!huidig.length) return;
      const wervingen = huidig.map(r => r.wervingsdatum).filter((w): w is string => !!w).sort();
      rondes.push({
        sleutel: `${source}:${huidig[0].assignment_id}`,
        source,
        start: huidig[0].assigned_at,
        eind: huidig[huidig.length - 1].assigned_at,
        aantal: huidig.length,
        assignment_ids: huidig.map(r => r.assignment_id),
        lead_ids: huidig.map(r => r.lead_id),
        aantalBewerkt: huidig.filter(r => (r.status || 'nieuw') !== 'nieuw').length,
        oudsteWerving: wervingen[0] ?? null,
        nieuwsteWerving: wervingen[wervingen.length - 1] ?? null,
      });
      huidig = [];
    };
    for (const r of lijst) {
      if (huidig.length && r.t - huidig[huidig.length - 1].t > gatMs) sluit();
      huidig.push(r);
    }
    sluit();
  }

  return rondes.sort((a, b) => Date.parse(b.start) - Date.parse(a.start));
}
