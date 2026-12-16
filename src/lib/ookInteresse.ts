/**
 * "Ook interesse in andere producten?" uit het Meta-formulier (vanaf
 * december 2026). Het antwoord is alleen voor ons: het staat in een eigen
 * tabel (lead_ook_interesse, migratie 213) en nooit in custom_fields, zodat
 * het niet in het portaal, de koppelingen of de samenvatting belandt.
 *
 * Noemt het antwoord een andere branche (bv. warmtepomp), dan maakt de
 * webhook automatisch een lead in die branche (lead_kruisverkoop): een nieuwe
 * lead met dezelfde contactgegevens die de gewone verdeling in gaat. Met de
 * hand kan dat ook, voor een branche die het antwoord niet noemt.
 */
import { veldSleutel } from './webhookVelden';

/** Naam waaraan Zapier de vraag koppelt; varianten met extra tekst tellen ook. */
export const OOK_INTERESSE_SLEUTEL = 'ook_interesse';

function alsTekst(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) return v.map(alsTekst).filter(Boolean).join(', ');
  if (typeof v === 'object') return '';
  return String(v).trim();
}

/** Het antwoord uit de webhook-body, of null. */
export function ookInteresseUitBody(body: Record<string, unknown>): string | null {
  for (const [k, v] of Object.entries(body)) {
    if (!veldSleutel(k).startsWith(OOK_INTERESSE_SLEUTEL)) continue;
    const t = alsTekst(v).replace(/_/g, ' ').replace(/\s+/g, ' ').trim();
    if (t) return t.slice(0, 500);
  }
  return null;
}

/** Is er echt interesse (niet "nee", "geen" of "alleen thuisbatterij")? */
export function heeftOokInteresse(antwoord: string | null | undefined): boolean {
  const t = veldSleutel(antwoord ?? '');
  if (!t) return false;
  if (/^(nee|neen|no|geen|niet|nvt|n_v_t|alleen|enkel|niks|nope)(_|$)/.test(t)) return false;
  return true;
}

/**
 * Trefwoorden per branche om uit het antwoord een branche te maken.
 * Antwoordopties in het thuisbatterijformulier (dec 2026): Alleen
 * thuisbatterij, Zonnepanelen, Airconditioning, Warmtepomp, Isolatie,
 * Kozijnen, Laadpaal, (Groot)zakelijke batterij.
 */
const TREFWOORDEN: Record<string, string[]> = {
  warmtepomp: ['warmtepomp', 'warmte_pomp', 'hybride'],
  zonnepanelen: ['zonnepaneel', 'zonnepanelen', 'zon_op', 'pv'],
  zakelijke_batterij: ['groot_zakelijke', 'grootzakelijke', 'zakelijke_batterij', 'zakelijke_accu', 'bedrijfsbatterij'],
  thuisbatterij: ['thuisbatterij', 'thuis_batterij', 'thuisaccu'],
  airco: ['airco', 'airconditioning', 'koelen'],
  laadpaal: ['laadpaal', 'laadpalen', 'laden'],
  isolatie: ['isolatie', 'isoleren', 'spouw', 'vloerisolatie', 'dakisolatie'],
  kozijnen: ['kozijn', 'kozijnen'],
  dakrenovatie: ['dakrenovatie', 'dak'],
  badkamer: ['badkamer'],
  glas: ['glas', 'beglazing', 'hr'],
};

/**
 * Branches die het antwoord noemt, in de volgorde van de lijst. De eigen
 * branche (en zijn varianten, bv. domogo_thuisbatterij) valt af.
 */
export function voorgesteldeBranches(antwoord: string | null | undefined, eigenBranch: string, bestaand: readonly string[]): string[] {
  const t = `_${veldSleutel(antwoord ?? '')}_`;
  if (!heeftOokInteresse(antwoord)) return [];
  const eigen = eigenBranch.includes('thuisbatterij') ? 'thuisbatterij' : eigenBranch;
  const uit: string[] = [];
  for (const [slug, woorden] of Object.entries(TREFWOORDEN)) {
    if (slug === eigen || !bestaand.includes(slug)) continue;
    if (woorden.some(w => t.includes(`_${w}`))) uit.push(slug);
  }
  return uit;
}

/** Velden die een kruisverkoop-lead overneemt van de oorspronkelijke lead. */
export const OVERNEMEN = [
  'naam_klant', 'email', 'telefoonnummer', 'phone_valid', 'postcode', 'huisnummer',
  'plaatsnaam', 'provincie', 'land', 'lat', 'lng',
] as const;

export function kruisverkoopLead(bron: Record<string, unknown>, branch: string, vandaag: string): Record<string, unknown> {
  const uit: Record<string, unknown> = {};
  for (const k of OVERNEMEN) uit[k] = bron[k] ?? null;
  return {
    ...uit,
    branch,
    wervingsdatum: vandaag,
    status: 'nieuw',
    /* Zelfde bron als de oorspronkelijke lead: klanten zien de bron in hun
       export, en mogen niet zien dat hij uit een ander formulier komt. Wat
       kruisverkoop is, staat in lead_kruisverkoop. */
    bron: bron.bron ?? 'zapier',
    notities: '',
    custom_fields: {},
  };
}
