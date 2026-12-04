/**
 * Reclamatiehulp: de klant kiest wat er aan de hand is, niet een AV-reden.
 *
 * Waarom: van de reclamaties "foutief telefoonnummer" ging een groot deel
 * helemaal niet over het nummer, maar over "geen interesse", "wil alleen een
 * prijs" of "al voorzien". Die vallen buiten artikel 4.6 van de algemene
 * voorwaarden en werden één voor één met de hand afgewezen, gemiddeld na
 * ruim 2,5 dag. Nu ziet de klant meteen of zijn situatie onder de
 * voorwaarden valt en wat hij in plaats daarvan kan doen. Indienen blijft
 * mogelijk (coulance blijft een keuze van de admin), maar zo'n reclamatie
 * is dan herkenbaar gemarkeerd.
 *
 * De situatie gaat als eerste regel mee in de toelichting
 * ("Situatie: …"), zodat er geen databasewijziging nodig is en ook oude
 * reclamaties gewoon blijven werken.
 */

export type ReclamatieReden = 'foutief_telefoonnummer' | 'dubbele_lead' | 'buiten_doelgebied';

export type Situatie = {
  key: string;
  label: string;
  /** De reden waaronder hij wordt opgeslagen. */
  reden: ReclamatieReden;
  /** Valt onder artikel 4.6 / 4.9.3 van de algemene voorwaarden. */
  binnenVoorwaarden: boolean;
  /** Korte uitleg of tip onder de keuze. */
  hint?: string;
  /** Vraag naar het aantal belpogingen. */
  vraagPogingen?: boolean;
};

export const SITUATIES: Situatie[] = [
  {
    key: 'nummer_bestaat_niet',
    label: 'Het nummer bestaat niet of is buiten gebruik',
    reden: 'foutief_telefoonnummer',
    binnenVoorwaarden: true,
  },
  {
    key: 'andere_persoon',
    label: 'Ik krijg iemand anders aan de lijn, die niets heeft aangevraagd',
    reden: 'foutief_telefoonnummer',
    binnenVoorwaarden: true,
    hint: 'Noteer kort wie je sprak en wat diegene zei; dan kunnen we het snel controleren.',
  },
  {
    key: 'geen_gehoor',
    label: 'Ik krijg de lead na meerdere pogingen niet te pakken',
    reden: 'foutief_telefoonnummer',
    binnenVoorwaarden: true,
    vraagPogingen: true,
  },
  {
    key: 'dubbel',
    label: 'Ik heb deze lead binnen een maand al eerder van jullie gekregen',
    reden: 'dubbele_lead',
    binnenVoorwaarden: true,
  },
  {
    key: 'buiten_gebied',
    label: 'De lead woont buiten mijn afgesproken gebied',
    reden: 'buiten_doelgebied',
    binnenVoorwaarden: true,
  },
  {
    key: 'geen_interesse',
    label: 'De lead heeft geen interesse, ziet af of wil alleen een prijs',
    reden: 'foutief_telefoonnummer',
    binnenVoorwaarden: false,
  },
  {
    key: 'al_geholpen',
    label: 'De lead is al geholpen of in gesprek met een ander bedrijf',
    reden: 'foutief_telefoonnummer',
    binnenVoorwaarden: false,
  },
  {
    key: 'past_niet',
    label: 'De lead past niet bij ons aanbod (bijv. huurwoning of heeft het al)',
    reden: 'foutief_telefoonnummer',
    binnenVoorwaarden: false,
  },
];

export const POGINGEN = ['1 keer', '2 keer', '3 keer of vaker'] as const;
export type Pogingen = (typeof POGINGEN)[number];

/** Onder deze grens vragen we de klant het nog eens te proberen. */
export const genoegPogingen = (p: Pogingen | null | undefined) => p === '3 keer of vaker';

export const TIPS_BUITEN_VOORWAARDEN = [
  'Zet de lead op status "Afgewezen", dan klopt je overzicht en tellen je resultaten eerlijk.',
  'Wil de lead later? Plan een terugbelmoment; veel leads die nu twijfelen, besluiten binnen een paar weken.',
  'Wil de lead alleen een prijs? Stuur een prijsindicatie per mail of WhatsApp en bel daarna nog eens.',
];

export const MIN_TOELICHTING_BUITEN_VOORWAARDEN = 15;

export function vindSituatie(key: string | null | undefined): Situatie | null {
  return SITUATIES.find(s => s.key === key) ?? null;
}

const PREFIX = 'Situatie: ';
const MARKERING = ' (valt buiten de reclamatievoorwaarden)';

/** De toelichting zoals die wordt opgeslagen. */
export function maakToelichting(situatie: Situatie, opties: { pogingen?: Pogingen | null; toelichting?: string }): string {
  let kop = `${PREFIX}${situatie.label}`;
  if (situatie.vraagPogingen && opties.pogingen) kop += `. Gebeld: ${opties.pogingen}`;
  if (!situatie.binnenVoorwaarden) kop += MARKERING;
  const rest = (opties.toelichting ?? '').trim();
  return rest ? `${kop}\n${rest}` : kop;
}

/** Leest de situatie terug uit een opgeslagen toelichting (voor de admin). */
export function leesSituatie(description: string | null | undefined): { situatie: string; binnenVoorwaarden: boolean } | null {
  if (!description?.startsWith(PREFIX)) return null;
  const eersteRegel = description.split('\n', 1)[0].slice(PREFIX.length);
  const binnen = !eersteRegel.endsWith(MARKERING);
  return { situatie: binnen ? eersteRegel : eersteRegel.slice(0, -MARKERING.length), binnenVoorwaarden: binnen };
}

/** Of de klant mag indienen met wat er nu is ingevuld. */
export function kanIndienen(situatie: Situatie | null, opties: { pogingen?: Pogingen | null; toelichting?: string }): boolean {
  if (!situatie) return false;
  if (situatie.vraagPogingen && !opties.pogingen) return false;
  if (!situatie.binnenVoorwaarden) return (opties.toelichting ?? '').trim().length >= MIN_TOELICHTING_BUITEN_VOORWAARDEN;
  return true;
}
