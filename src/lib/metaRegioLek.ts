/**
 * Regiolek per Meta-campagne: hoeveel leads komen van buiten het gebied waar
 * de campagne in Meta op gericht is? Meta toont advertenties ook aan mensen
 * die er "onlangs waren", en met Advantage+ doelgroep of een ruime locatie
 * lekt een campagne soms flink naar andere provincies. Die leads kunnen we
 * vaak niet kwijt.
 *
 * Dit bestand is puur (testbaar): het doelgebied uit de targeting van de
 * advertentiesets halen en een lead daartegen toetsen. Het ophalen bij Meta
 * staat in metaRegioLekServer.ts.
 */

export const LEK_VENSTER_DAGEN = 7;
/** Pas melden vanaf zoveel leads buiten het gebied in het venster ... */
export const LEK_MIN_BUITEN = 5;
/** ... en als dat minstens dit deel van de leads van de campagne is. */
export const LEK_MIN_AANDEEL = 0.15;
/** Speling bij een straal: een paar kilometer erbuiten is geen lek. */
export const STRAAL_SPELING_KM = 5;

export type Cirkel = { lat: number; lng: number; km: number };

export type Doelgebied = {
  landen: string[];
  /** 'NL:Noord-Brabant' */
  provincies: string[];
  /** Postcodes (4 cijfers) per land: 'NL:5611' */
  postcodes: string[];
  cirkels: Cirkel[];
  /** Plaatsen die (nog) niet op de kaart staan: dan telt hun provincie. */
  plaatsProvincies: string[];
  uitgeslotenProvincies: string[];
  uitgeslotenLanden: string[];
  /** Leesbare samenvatting voor in de melding. */
  omschrijving: string[];
};

export type MetaGeoLocatie = {
  countries?: string[];
  regions?: { key?: string; name?: string; country?: string }[];
  cities?: { key?: string; name?: string; region?: string; country?: string; radius?: number; distance_unit?: string }[];
  zips?: { key?: string; name?: string; country?: string }[];
  custom_locations?: { latitude?: number; longitude?: number; radius?: number; distance_unit?: string; name?: string; address_string?: string; country?: string }[];
};

/** Meta noemt regio's in het Engels (soms Nederlands); de leads hebben Nederlandse namen. */
const REGIO_NAMEN: Record<string, string> = {
  'drenthe': 'Drenthe',
  'flevoland': 'Flevoland',
  'friesland': 'Friesland',
  'fryslan': 'Friesland',
  'gelderland': 'Gelderland',
  'groningen': 'Groningen',
  'limburg': 'Limburg',
  'north brabant': 'Noord-Brabant',
  'noord-brabant': 'Noord-Brabant',
  'noord brabant': 'Noord-Brabant',
  'north holland': 'Noord-Holland',
  'noord-holland': 'Noord-Holland',
  'noord holland': 'Noord-Holland',
  'overijssel': 'Overijssel',
  'south holland': 'Zuid-Holland',
  'zuid-holland': 'Zuid-Holland',
  'zuid holland': 'Zuid-Holland',
  'utrecht': 'Utrecht',
  'zeeland': 'Zeeland',
  'antwerp': 'Antwerpen',
  'antwerpen': 'Antwerpen',
  'east flanders': 'Oost-Vlaanderen',
  'oost-vlaanderen': 'Oost-Vlaanderen',
  'west flanders': 'West-Vlaanderen',
  'west-vlaanderen': 'West-Vlaanderen',
  'flemish brabant': 'Vlaams-Brabant',
  'vlaams-brabant': 'Vlaams-Brabant',
  'walloon brabant': 'Waals-Brabant',
  'waals-brabant': 'Waals-Brabant',
  'hainaut': 'Henegouwen',
  'henegouwen': 'Henegouwen',
  'liege': 'Luik',
  'luik': 'Luik',
  'luxembourg': 'Luxemburg',
  'luxemburg': 'Luxemburg',
  'namur': 'Namen',
  'namen': 'Namen',
  'brussels': 'Brussels',
  'brussel': 'Brussels',
  'brussels-capital region': 'Brussels',
  'brussels capital region': 'Brussels',
  'bruxelles': 'Brussels',
};

const sleutel = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+(province|provincie)$/, '').trim();

/** Nederlandse provincienaam zoals in de leads, of null als onbekend. */
export function provincieNaam(metaNaam: string | null | undefined): string | null {
  if (!metaNaam) return null;
  return REGIO_NAMEN[sleutel(metaNaam)] ?? null;
}

const naarKm = (r: number | undefined, eenheid: string | undefined) =>
  (Number(r) || 0) * (String(eenheid ?? '').startsWith('mile') ? 1.609 : 1);

export function leegDoelgebied(): Doelgebied {
  return { landen: [], provincies: [], postcodes: [], cirkels: [], plaatsProvincies: [], uitgeslotenProvincies: [], uitgeslotenLanden: [], omschrijving: [] };
}

/**
 * Voegt de locatie-targeting van één advertentieset toe aan het doelgebied
 * van de campagne. Plaatsen met een straal worden later op de kaart gezet
 * (zie de server-kant); `plaatsCoord` geeft de al bekende coördinaten.
 */
export function voegTargetingToe(
  d: Doelgebied,
  geo: MetaGeoLocatie | null | undefined,
  uitgesloten: MetaGeoLocatie | null | undefined,
  plaatsCoord: (naam: string, land: string) => { lat: number; lng: number } | null,
): Doelgebied {
  const om = new Set(d.omschrijving);
  const voeg = <T>(lijst: T[], v: T) => { if (!lijst.includes(v)) lijst.push(v); };
  for (const c of geo?.countries ?? []) { voeg(d.landen, c); om.add(c === 'NL' ? 'heel Nederland' : c === 'BE' ? 'heel België' : c); }
  for (const r of geo?.regions ?? []) {
    const p = provincieNaam(r.name);
    if (!p) continue;
    voeg(d.provincies, `${r.country ?? 'NL'}:${p}`);
    om.add(p);
  }
  for (const z of geo?.zips ?? []) {
    const [land, pc] = String(z.key ?? '').split(':');
    const cijfers = (pc ?? '').replace(/\D/g, '').slice(0, 4);
    if (land && cijfers.length === 4) { voeg(d.postcodes, `${land}:${cijfers}`); om.add(`postcode ${cijfers}`); }
  }
  for (const c of geo?.cities ?? []) {
    const land = c.country ?? 'NL';
    const km = naarKm(c.radius, c.distance_unit);
    const punt = c.name ? plaatsCoord(c.name, land) : null;
    if (punt) d.cirkels.push({ ...punt, km: Math.max(km, 10) });
    else {
      const p = provincieNaam(c.region);
      if (p) voeg(d.plaatsProvincies, `${land}:${p}`);
    }
    om.add(`${c.name ?? 'plaats'}${km ? ` +${Math.round(km)} km` : ''}`);
  }
  for (const c of geo?.custom_locations ?? []) {
    if (typeof c.latitude !== 'number' || typeof c.longitude !== 'number') continue;
    const km = naarKm(c.radius, c.distance_unit) || 1;
    d.cirkels.push({ lat: c.latitude, lng: c.longitude, km });
    om.add(`${c.name || c.address_string || 'pin'} +${Math.round(km)} km`);
  }
  for (const r of uitgesloten?.regions ?? []) {
    const p = provincieNaam(r.name);
    if (p) voeg(d.uitgeslotenProvincies, `${r.country ?? 'NL'}:${p}`);
  }
  for (const c of uitgesloten?.countries ?? []) voeg(d.uitgeslotenLanden, c);
  d.omschrijving = [...om];
  return d;
}

export function heeftGebied(d: Doelgebied): boolean {
  return d.landen.length + d.provincies.length + d.postcodes.length + d.cirkels.length + d.plaatsProvincies.length > 0;
}

export type LekLead = {
  land: string | null;
  provincie: string | null;
  postcode: string | null;
  lat: number | null;
  lng: number | null;
};

function afstandKm(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const R = 6371;
  const dLat = ((b.lat - a.lat) * Math.PI) / 180;
  const dLng = ((b.lng - a.lng) * Math.PI) / 180;
  const x = Math.sin(dLat / 2) ** 2 + Math.cos((a.lat * Math.PI) / 180) * Math.cos((b.lat * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(x));
}

/**
 * true = binnen het doelgebied, false = erbuiten, null = niet te zeggen
 * (bijv. alleen een straal als doel en de lead heeft geen coördinaten).
 */
export function valtBinnen(lead: LekLead, d: Doelgebied): boolean | null {
  const land = (lead.land || 'NL').toUpperCase();
  const prov = lead.provincie ? `${land}:${provincieNaam(lead.provincie) ?? lead.provincie}` : null;
  if (d.uitgeslotenLanden.includes(land)) return false;
  if (prov && d.uitgeslotenProvincies.includes(prov)) return false;

  if (d.landen.includes(land)) return true;
  if (prov && (d.provincies.includes(prov) || d.plaatsProvincies.includes(prov))) return true;
  const pc = (lead.postcode ?? '').replace(/\D/g, '').slice(0, 4);
  if (pc.length === 4 && d.postcodes.includes(`${land}:${pc}`)) return true;
  const heeftPunt = typeof lead.lat === 'number' && typeof lead.lng === 'number';
  if (heeftPunt && d.cirkels.some(c => afstandKm(c, { lat: lead.lat!, lng: lead.lng! }) <= c.km + STRAAL_SPELING_KM)) return true;

  /* Kunnen we het niet toetsen, dan geen oordeel. */
  const alleenCirkels = d.landen.length + d.provincies.length + d.plaatsProvincies.length === 0 && d.postcodes.length === 0;
  if (alleenCirkels && !heeftPunt) return null;
  if (!prov && d.provincies.length + d.plaatsProvincies.length > 0) return null;
  if (d.postcodes.length > 0 && pc.length !== 4 && d.provincies.length + d.landen.length + d.cirkels.length === 0) return null;
  return false;
}

export type CampagneLek = {
  campaign_id: string;
  naam: string;
  leads: number;
  buiten: number;
  onbekend: number;
  aandeel: number;
  /** Waar de leads buiten het gebied vandaan kwamen, meeste eerst. */
  buitenPer: { regio: string; aantal: number }[];
  gerichtOp: string[];
  lekt: boolean;
};

/** Puur: tel per campagne binnen/buiten en beslis of het een lek is. */
export function beoordeelCampagne(
  campaignId: string,
  naam: string,
  leads: LekLead[],
  d: Doelgebied,
): CampagneLek {
  let buiten = 0;
  let onbekend = 0;
  const per = new Map<string, number>();
  for (const l of leads) {
    const b = valtBinnen(l, d);
    if (b === null) { onbekend++; continue; }
    if (b) continue;
    buiten++;
    const regio = l.provincie ? `${provincieNaam(l.provincie) ?? l.provincie}${(l.land ?? 'NL').toUpperCase() === 'BE' ? ' (BE)' : ''}` : 'Onbekend';
    per.set(regio, (per.get(regio) ?? 0) + 1);
  }
  const getoetst = leads.length - onbekend;
  const aandeel = getoetst > 0 ? buiten / getoetst : 0;
  return {
    campaign_id: campaignId,
    naam,
    leads: leads.length,
    buiten,
    onbekend,
    aandeel,
    buitenPer: [...per.entries()].map(([regio, aantal]) => ({ regio, aantal })).sort((a, b) => b.aantal - a.aantal || a.regio.localeCompare(b.regio)),
    gerichtOp: d.omschrijving,
    lekt: buiten >= LEK_MIN_BUITEN && aandeel >= LEK_MIN_AANDEEL,
  };
}

/** Sleutel van een set meldingen: verandert er iets, dan komt de pop-up opnieuw. */
export function lekSleutel(lekken: Pick<CampagneLek, 'campaign_id'>[], dag: string): string {
  return `${dag}:${lekken.map(l => l.campaign_id).sort().join(',')}`;
}
