import { createServerClient } from './supabase';
import { sendLeadNotification } from './email';
import { sendNewLeadPush } from './pushNotification';
import { syncBatchDelivered } from './batchSync';
import { countDeliveredForBatch } from './batchDelivered';
import { isPipelineBatchKind } from './batchKind';
import { batchIsAtCapacity, isCappedDeliveryModel } from './batchDeliveryModel';
import { getLeadLimitPeriodAnchors } from './batchAssignmentCaps';
import { leadMatchesAnyProvinceTarget } from './provinceTargetMatch';
import { targetCountryAllowsLead } from './targetCountryMatch';
import { kiesMedewerker, type Keuze, type Medewerker, type Tellingen, type ToewijsRegels } from './agentKeuze';
import { binnenProvincieMarge, effectieveStraal, margeVan } from './provincieDoelMarge';
import { gebiedMatch, gebiedStraalKm, isGebiedDoel } from './gebied/gebiedMatch';
import { isPipelineFifoHeadBatch, orderPipelineBatchesFifo } from './pipelineBatchFifo';
import {
  TARGET_AVG_ASSIGNMENTS,
  REASSIGNMENT_COOLDOWN_DAYS,
  effectiveMaxAssignments,
  recentDistinctCustomerIds,
  canAssignWithinCap,
} from './assignmentCap';
import { mirrorLeadToMasterPortal, MIRROR_ASSIGNMENT_SOURCE } from './masterPortalMirror';
import { fetchActiveBatchTargetsByBatch, type GeoTargetRow } from './batchTargets';
import { inhaalslagWeigering, kiesDerdeKlantLeads, leadPastInBatchVenster } from './verdeelGrenzen';
import { INHAALSLAG_VENSTER_UREN, planInhaalslag, planInhaalslagSpoed, vroegsteMoment } from './inhaalslagPlanning';
import { isVers, kiesLevering, kiesMoment } from './leverSpreiding';
import { zetInWachtrij } from './wachtrijPlannen';
import { bewaarVoorGeslotenBatch } from './batchPlanningServer';
import { wachttijdUren } from './wachttijdKlanten';
import { laadInterneKlantIds, zonderInterneKlanten } from './interneKlanten';
import { teLangGewacht, toegestaanTotNu } from './dagDosering';
import { GEEN_REGELS, campagneStaatToe, laadCampagneRegels, type CampagneRegels } from './campagneExclusiviteit';
import { effectiefDirect, vergelijkKandidaten } from './directLeveren';

const MAX_LEAD_AGE_DAYS = 3;
const COOLDOWN_HOURS = 12;

/**
 * Hoe ver de verdeling terugkijkt naar leads die nog niet vol zitten.
 *
 * Ruimer dan de drie dagen van de verrijking: een lead die op dag vier alsnog
 * bij een klant past hoort gewoon geleverd te worden, niet stil te blijven
 * liggen tot iemand hem met de hand oppakt.
 */
const HERVERDEEL_DAGEN = 7;
const FAIRNESS_WINDOW_HOURS = 24;

const ASSIGNMENT_PAGE_SIZE = 1000;

/**
 * Max leads per cron-run: voorkomt full-table scans en Nano overload.
 *
 * Stond op 400, terwijl er in zeven dagen al ruim 360 binnenkomen. Deze grens
 * telt ook leads die al vol zitten, en de nieuwste gaan voor: bij een drukke
 * week vielen de oudste leads er stil buiten en werden ze nooit meer bekeken.
 * Alleen de leads die echt aan bod komen kosten per stuk queries; de rest is
 * één ophaalronde.
 */
const DISTRIBUTE_CRON_LEAD_LIMIT = 1500;

/** PostgREST veilige chunk voor .in('lead_id', …). 400 uuids gaf "fetch failed" (URL te
 *  lang, getest 18 dec 2026: 300 gaat nog goed); daardoor faalde elke inhaalslag
 *  met meer dan ~300 kandidaat-leads stil. */
const LEAD_ID_IN_CHUNK = 200;

/** Max leads uit DB voor één backfill-scan (voorkomt gigantische arrays op Nano). */
const BACKFILL_LEAD_SCAN_LIMIT = 2000;

type SupabaseClient = ReturnType<typeof createServerClient>;

async function fetchAssignmentsForLeadIds(
  supabase: SupabaseClient,
  leadIds: string[],
): Promise<{ lead_id: string; customer_id: string | null; assigned_at: string }[]> {
  if (leadIds.length === 0) return [];
  const out: { lead_id: string; customer_id: string | null; assigned_at: string }[] = [];
  for (let i = 0; i < leadIds.length; i += LEAD_ID_IN_CHUNK) {
    const chunk = leadIds.slice(i, i + LEAD_ID_IN_CHUNK);
    const { data, error } = await supabase
      .from('lead_assignments')
      .select('lead_id, customer_id, assigned_at')
      .neq('source', MIRROR_ASSIGNMENT_SOURCE)
      .in('lead_id', chunk);
    if (error) {
      console.error('[distribution] fetchAssignmentsForLeadIds:', error.message);
      continue;
    }
    for (const row of data || []) {
      if (row.lead_id && row.assigned_at) {
        out.push({ lead_id: row.lead_id, customer_id: row.customer_id ?? null, assigned_at: row.assigned_at });
      }
    }
  }
  return out;
}

/**
 * Per lead-id de toewijzingen (customer_id + assigned_at) over alle klanten/batches.
 * Nodig om de globale max-toewijzingen-cap te bewaken bij backfill.
 */
async function fetchAssignmentCustomersForLeadIds(
  supabase: SupabaseClient,
  leadIds: string[],
): Promise<Map<string, { customer_id: string | null; assigned_at: string | null }[]>> {
  const map = new Map<string, { customer_id: string | null; assigned_at: string | null }[]>();
  if (leadIds.length === 0) return map;
  for (let i = 0; i < leadIds.length; i += LEAD_ID_IN_CHUNK) {
    const chunk = leadIds.slice(i, i + LEAD_ID_IN_CHUNK);
    const { data, error } = await supabase
      .from('lead_assignments')
      .select('lead_id, customer_id, assigned_at')
      .neq('source', MIRROR_ASSIGNMENT_SOURCE)
      .in('lead_id', chunk);
    if (error) {
      console.error('[distribution] fetchAssignmentCustomersForLeadIds:', error.message);
      continue;
    }
    for (const row of data || []) {
      if (!row.lead_id) continue;
      const arr = map.get(row.lead_id) || [];
      arr.push({ customer_id: row.customer_id ?? null, assigned_at: row.assigned_at ?? null });
      map.set(row.lead_id, arr);
    }
  }
  return map;
}

/**
 * Alle lead_id's die ooit aan deze klant zijn gekoppeld (alle batches).
 * Gepagineerd: zonder dit mist backfill rijen na de PostgREST-default (meestal 1000)
 * en kunnen dezelfde leads opnieuw aan een nieuwe batch worden toegevoegd.
 */
async function fetchAllLeadIdsAssignedToCustomer(
  supabase: SupabaseClient,
  customerId: string,
): Promise<Set<string>> {
  const ids = new Set<string>();
  let offset = 0;
  while (true) {
    const { data } = await supabase
      .from('lead_assignments')
      .select('lead_id')
      .eq('customer_id', customerId)
      .range(offset, offset + ASSIGNMENT_PAGE_SIZE - 1);
    if (!data || data.length === 0) break;
    for (const row of data) ids.add(row.lead_id);
    if (data.length < ASSIGNMENT_PAGE_SIZE) break;
    offset += ASSIGNMENT_PAGE_SIZE;
  }
  return ids;
}

/**
 * Pipeline (FIFO): per klant + branche maximaal één actieve batch ontvangt nieuwe toewijzingen —
 * de oudste batch die nog niet vol is en waarvan starts_at al bereikt is.
 * `isPipelineBatchOpenForInbound`: deze batch mag nog leads ontvangen (niet vol, start bereikt).
 */
export function isPipelineBatchOpenForInbound<T extends {
  leads_delivered: number | null;
  batch_size: number;
  starts_at?: string | null;
  delivery_model?: string | null;
  batch_kind?: string | null;
}>(b: T, now: Date): boolean {
  if (b.starts_at && new Date(b.starts_at) > now) return false;
  if (batchIsAtCapacity(b)) return false;
  return true;
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLng = (lng2 - lng1) * Math.PI / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

interface LeadForDistribution {
  id: string;
  branch: string;
  lat: number;
  lng: number;
  provincie?: string | null;
  land?: string | null;
  postcode?: string | null;
  bron?: string | null;
  custom_fields?: Record<string, string>;
  quality_score?: number | null;
  phone_valid?: boolean | null;
  budget?: string | null;
  zonnepanelen?: string | null;
  dynamisch_contract?: string | null;
  stroomverbruik?: string | null;
  [key: string]: unknown;
}

interface LeadFilter {
  field: string;
  operator: string;
  value: string;
  values?: string[];
}

function getLeadFieldValue(lead: LeadForDistribution, fieldKey: string): string | null {
  if (fieldKey === 'quality_score') return lead.quality_score != null ? String(lead.quality_score) : null;
  if (fieldKey === 'phone_valid') return lead.phone_valid != null ? String(lead.phone_valid) : null;

  const directVal = lead[fieldKey];
  if (directVal != null && directVal !== '') return String(directVal);

  if (lead.custom_fields && lead.custom_fields[fieldKey] != null && lead.custom_fields[fieldKey] !== '') {
    return String(lead.custom_fields[fieldKey]);
  }

  return null;
}

function matchesFilter(lead: LeadForDistribution, filter: LeadFilter): boolean {
  const raw = getLeadFieldValue(lead, filter.field);
  if (raw === null) return false;

  if (filter.operator === 'in' && filter.values && filter.values.length > 0) {
    const lower = raw.toLowerCase();
    return filter.values.some(v => v.toLowerCase() === lower);
  }

  const numA = parseFloat(raw.replace(/[^0-9.,\-]/g, '').replace(',', '.'));
  const numB = parseFloat((filter.value || '').replace(/[^0-9.,\-]/g, '').replace(',', '.'));
  const bothNumeric = !isNaN(numA) && !isNaN(numB);

  switch (filter.operator) {
    case 'eq': return raw.toLowerCase() === (filter.value || '').toLowerCase();
    case 'neq': return raw.toLowerCase() !== (filter.value || '').toLowerCase();
    case 'gt': return bothNumeric ? numA > numB : raw > (filter.value || '');
    case 'gte': return bothNumeric ? numA >= numB : raw >= (filter.value || '');
    case 'lt': return bothNumeric ? numA < numB : raw < (filter.value || '');
    case 'lte': return bothNumeric ? numA <= numB : raw <= (filter.value || '');
    case 'contains': return raw.toLowerCase().includes((filter.value || '').toLowerCase());
    case 'not_contains': return !raw.toLowerCase().includes((filter.value || '').toLowerCase());
    default: return true;
  }
}

/**
 * Of een lead aan alle batchfilters voldoet.
 *
 * Geëxporteerd omdat het Restleads-overzicht dezelfde vraag stelt: welke
 * klanten zouden deze lead accepteren? Twee eigen implementaties zouden
 * onvermijdelijk uit elkaar lopen.
 */
export function matchesAllFilters(lead: LeadForDistribution, filters: LeadFilter[]): boolean {
  if (!filters || filters.length === 0) return true;
  return filters.every(f => matchesFilter(lead, f));
}

interface DistributionResult {
  lead_id: string;
  assignments: { customer_id: string; batch_id: string; distance_km: number | null }[];
  /** In de wachtrij gezet in plaats van meteen geleverd (zie leverSpreiding.ts). */
  gepland?: { customer_id: string; batch_id: string; gepland_voor: string };
}

/**
 * Wat een verdeelronde onderweg bijhoudt, zodat leads niet in groepen
 * tegelijk bij een klant aankomen (zie leverSpreiding.ts).
 */
export type VerdeelRonde = {
  /** Leads die al in de wachtrij staan: die verdeelt de ronde niet opnieuw. */
  geplandeLeadIds: Set<string>;
  /** Per batch wat er in de wachtrij klaarstaat: telt mee voor ruimte en maxima. */
  geplandPerBatch: Map<string, GeplandTelling>;
  /** Batches die deze ronde al een lead meteen kregen. */
  batchKreegLead: Set<string>;
  /** Aantal leads dat deze ronde in de wachtrij is gezet. */
  gepland: number;
};

type GeplandTelling = { totaal: number; vandaag: number; week: number; momenten: Date[] };

/** Wat er per batch in de wachtrij klaarstaat, en welke leads daar al in staan. */
export async function laadWachtrijStand(
  supabase: SupabaseClient,
  batchIds?: string[],
): Promise<{ leadIds: Set<string>; perBatch: Map<string, GeplandTelling> }> {
  const leadIds = new Set<string>();
  const perBatch = new Map<string, GeplandTelling>();
  if (batchIds && batchIds.length === 0) return { leadIds, perBatch };
  const { dayStart, weekStart } = getLeadLimitPeriodAnchors(new Date());
  const morgen = dayStart.getTime() + 86_400_000;
  const volgendeWeek = weekStart.getTime() + 7 * 86_400_000;
  for (let p = 0; p < 20; p++) {
    let q = supabase
      .from('geplande_leadleveringen')
      .select('id, lead_id, batch_id, gepland_voor')
      .eq('status', 'gepland');
    if (batchIds) q = q.in('batch_id', batchIds);
    const { data, error } = await q.order('id').range(p * 1000, p * 1000 + 999);
    if (error) {
      console.error('[distribution] wachtrij lezen mislukt:', error.message);
      break;
    }
    for (const g of data || []) {
      leadIds.add(g.lead_id as string);
      if (!g.batch_id) continue;
      const t = new Date(g.gepland_voor as string).getTime();
      const tel = perBatch.get(g.batch_id as string) ?? { totaal: 0, vandaag: 0, week: 0, momenten: [] };
      tel.totaal++;
      if (t < morgen) tel.vandaag++;
      if (t < volgendeWeek) tel.week++;
      tel.momenten.push(new Date(t));
      perBatch.set(g.batch_id as string, tel);
    }
    if (!data || data.length < 1000) break;
  }
  return { leadIds, perBatch };
}

/** Een lege rondestand, gevuld met wat er al in de wachtrij staat. */
export async function nieuweVerdeelRonde(supabase: SupabaseClient): Promise<VerdeelRonde> {
  const stand = await laadWachtrijStand(supabase);
  return { geplandeLeadIds: stand.leadIds, geplandPerBatch: stand.perBatch, batchKreegLead: new Set(), gepland: 0 };
}

/** Uitkomst van één verdeelronde, inclusief de signalen om op te monitoren. */
export type DistributeRunResult = {
  /** Leads die daadwerkelijk minstens één nieuwe toewijzing kregen. */
  distributed: number;
  /** Aantal aangemaakte toewijzingen in deze ronde. */
  assignments: number;
  /** Leads die deze ronde in de wachtrij zijn gezet (verspreid geleverd). */
  gepland?: number;
  /** Gemiddeld aantal toewijzingen per kandidaat-lead (streven is 2). */
  avgAssignments: number;
  /** Aantal leads dat in deze ronde is bekeken (venster van 3 dagen). */
  candidates: number;
  /**
   * Leads zonder enige toewijzing die ook na deze ronde nergens heen konden.
   * Loopt dit getal op terwijl er actieve batches zijn, dan zit de verdeling
   * vast — precies wat tussen 16 aug en 4 sep 2026 onopgemerkt gebeurde.
   */
  undeliveredInWindow: number;
};

/** Row shape from customer_batches select in distribution (PostgREST nested customers). */
type ActiveCustomerBatch = {
  id: string;
  customer_id: string;
  branch: string;
  batch_size: number;
  leads_delivered: number | null;
  leads_delivered_external?: number | null;
  leads_per_week: number | null;
  leads_per_day: number | null;
  lead_filters: unknown;
  created_at: string;
  is_paid: boolean | null;
  starts_at: string | null;
  distribution_priority?: boolean | null;
  delivery_model?: string | null;
  batch_kind?: string | null;
  lookback_days?: number | null;
  /** aan / uit / null (volgt klantkaart); zie directLeveren.ts. */
  direct_leveren?: string | null;
  /** Effectieve stand, berekend bij het ophalen. */
  direct?: boolean;
  /** Dagmaximum gelijkmatig over 08:00-16:00 en maximaal 18 uur wachten (dagDosering.ts). */
  dagdosering?: boolean | null;
  customers: { id: string; is_active: boolean; portal_active: boolean; direct_leveren?: boolean | null };
};

/** Klant-targetgebied: `customer_targets` heeft naast de geo-velden een klant-id. */
type CustomerGeoTargetRow = GeoTargetRow & { customer_id: string };

/** Groepeert klant-targetgebieden per klant-id. */
function groupTargetsByCustomer(
  targets: CustomerGeoTargetRow[] | null,
): Record<string, GeoTargetRow[]> {
  const perKlant: Record<string, GeoTargetRow[]> = {};
  for (const t of targets || []) {
    if (!t?.customer_id) continue;
    if (!perKlant[t.customer_id]) perKlant[t.customer_id] = [];
    perKlant[t.customer_id].push(t);
  }
  return perKlant;
}

async function fetchActiveBatchesForBranch(
  supabase: SupabaseClient,
  branch: string,
): Promise<ActiveCustomerBatch[]> {
  const { data, error } = await supabase
    .from('customer_batches')
    .select('id, customer_id, branch, batch_size, leads_delivered, leads_delivered_external, leads_per_week, leads_per_day, lead_filters, created_at, is_paid, starts_at, distribution_priority, direct_leveren, delivery_model, batch_kind, lookback_days, dagdosering, customers!inner(id, is_active, portal_active, direct_leveren)')
    .eq('branch', branch)
    .eq('status', 'active')
    .eq('batch_kind', 'leads')
    .eq('customers.is_active', true)
    .eq('mag_leveren', true)
    .order('created_at', { ascending: true });
  /* Zonder deze melding zou een mislukte query de verdeling van een hele
     branche stil laten stoppen (geen batches = geen kandidaten). */
  if (error) console.error('[distribution] actieve batches ophalen mislukt:', branch, error.message);
  return ((data || []) as unknown as ActiveCustomerBatch[]).map(b => ({
    ...b,
    direct: effectiefDirect(b.direct_leveren, b.customers?.direct_leveren),
  }));
}

export type DistributeLeadContext = {
  supabase?: SupabaseClient;
  /** When set (e.g. from distributeLeads), avoids one customer_batches query per lead for that branch. */
  activeBatchesByBranch?: Map<string, ActiveCustomerBatch[]>;
  /** Bij meerdere matches eerst deze klant (bv. backfill). */
  preferCustomerId?: string;
  /**
   * Alleen voor admin/backfill: `phone_valid === false` mag tóch verdeeld worden,
   * maar uitsluitend naar deze klant-id's (doorgaans één vaste partij).
   */
  allowInvalidPhoneForCustomerIds?: string[];
  /** Alleen administratieve backfill: negeer leads_per_day (contract / leveringsbelofte — voorzichtig gebruiken). */
  ignoreBatchDailyCap?: boolean;
  /**
   * Per-ronde caches, gevuld door `distributeLeads`. Deze drie verzamelingen
   * veranderen tijdens een ronde niet, maar werden per lead opnieuw opgehaald:
   * bij ~55 leads waren dat ruim 150 overbodige queries en liep één cronronde
   * op tot bijna een minuut. Ontbreken ze (losse aanroep vanuit de webhook of
   * admin), dan haalt `distributeLead` ze gewoon zelf op.
   *
   * Let op: dag-, week- en fairness-tellingen staan hier bewust NIET tussen.
   * Die veranderen wél tijdens een ronde en moeten vers blijven, anders wordt
   * `leads_per_day` overschreden.
   */
  targetsByCustomer?: Record<string, GeoTargetRow[]>;
  batchTargetsByBatch?: Map<string, GeoTargetRow[]>;
  excludeByCustomer?: Record<string, string[]>;
  /**
   * Gezet door de verdeelronde (cron en de rondes na betalen of activeren).
   * Dan gaat alleen een verse lead meteen (de eerste per batch per ronde); de
   * rest krijgt een willekeurig moment in de wachtrij. Ontbreekt dit (bij
   * binnenkomst), dan gaat een lead altijd meteen.
   */
  ronde?: VerdeelRonde;
  /**
   * Exclusieve en uitgesloten Meta-campagnes (zie campagneExclusiviteit.ts).
   * Gevuld door de verdeelronde; ontbreekt het, dan haalt distributeLead ze
   * zelf op als de lead een campagne heeft.
   */
  campagneRegels?: CampagneRegels;
};

/**
 * Distribute a single lead to ONE matching customer (max 1 per run).
 * Respects 12h cooldown: if this lead was assigned to anyone in the last 12 hours, skip.
 */
export async function distributeLead(
  lead: LeadForDistribution,
  ctx?: DistributeLeadContext,
): Promise<DistributionResult> {
  const result: DistributionResult = { lead_id: lead.id, assignments: [] };

  /* Nooit verdelen: demo-leads, en Excel-imports (die zijn al van een klant
     of bewust ingeladen voorraad; de verdeelronde slaat ze ook over). Via
     "Verrijken" en het handmatig toevoegen kwamen er toch 175 bij klanten. */
  const nietVerdelen = (bron: string | null | undefined) => bron === 'demo' || bron === 'excel_import';
  if (nietVerdelen(lead.bron)) return result;

  const supabase = ctx?.supabase ?? createServerClient();

  let fullLead = lead;
  if (!lead.custom_fields) {
    const { data: leadRow } = await supabase.from('leads').select('*').eq('id', lead.id).single();
    if (leadRow) fullLead = { ...leadRow, lat: lead.lat, lng: lead.lng };
  }

  // Double-check after DB fetch in case bron wasn't passed by caller
  if (nietVerdelen(fullLead.bron)) return result;

  /* Toestemming ingetrokken: nooit meer delen, ook niet met het masterportaal.
     De database weigert zo'n toewijzing ook (migratie 196); hier stoppen we
     vóórdat er iets geprobeerd wordt. */
  const { data: toestemming } = await supabase
    .from('leads')
    .select('toestemming_ingetrokken_op')
    .eq('id', fullLead.id)
    .maybeSingle();
  if (toestemming?.toestemming_ingetrokken_op) return result;

  // Master-portaal mirror: bepaalde branches (bv. kozijnen) worden altijd in
  // een overkoepelend portaal getoond. Dit gebeurt vóór alle geo-/cap-checks
  // zodat ook leads zonder coördinaten meteen zichtbaar zijn. De mirror-rij
  // telt niet mee voor de verdeel-cap (zie de `source='mirror'`-filters boven).
  await mirrorLeadToMasterPortal(supabase, {
    id: fullLead.id,
    branch: fullLead.branch,
    bron: fullLead.bron,
  });

  // Niche-onderzoek: geo-targeting via customer_targets (provincies/radius),
  // telt niet mee voor pipeline 12u-cooldown.
  if (fullLead.phone_valid !== false) {
    const { tryAssignLeadToNicheResearchBatch } = await import('./nicheResearchDistribution');
    const nicheHit = await tryAssignLeadToNicheResearchBatch(supabase, fullLead);
    if (nicheHit) {
      result.assignments.push({
        customer_id: nicheHit.customer_id,
        batch_id: nicheHit.batch_id,
        distance_km: null,
      });
    }
  }

  const hasCoords = !!(fullLead.lat && fullLead.lng);
  const hasProv = !!(fullLead as { provincie?: string }).provincie;
  if (!hasCoords && !hasProv) return result;

  if (fullLead.phone_valid === false) {
    const allow = ctx?.allowInvalidPhoneForCustomerIds;
    if (!allow?.length) return result;
  }

  const { data: existingAssignments } = await supabase
    .from('lead_assignments')
    .select('customer_id, assigned_at, batch_id, customer_batches(batch_kind)')
    .neq('source', MIRROR_ASSIGNMENT_SOURCE)
    .eq('lead_id', lead.id);

  /* Interne klanten tellen niet mee voor het maximum en de wachttijd
     (interneKlanten.ts); ze blijven wel meetellen om dezelfde klant geen
     tweede keer te kiezen. */
  const interneKlanten = await laadInterneKlantIds(supabase);
  const externeAssignments = zonderInterneKlanten(existingAssignments || [], interneKlanten);
  const pipelineCooldownAssignments = externeAssignments.filter((a) => {
    const kind = (a as { customer_batches?: { batch_kind?: string } | null }).customer_batches?.batch_kind;
    return kind !== 'niche_research';
  });

  const recentAssignedIds = recentDistinctCustomerIds(existingAssignments || []);
  if (recentDistinctCustomerIds(externeAssignments).size >= effectiveMaxAssignments(fullLead as LeadForDistribution)) return result;

  /* Wachttijd tussen klanten: 12 uur voor de tweede klant, 8 uur voor de
     derde (zie wachttijdKlanten.ts). Alleen pipeline-toewijzingen tellen;
     niche-onderzoek blokkeert andere klanten niet structureel. */
  if (pipelineCooldownAssignments.length > 0) {
    const aantalKlanten = new Set(pipelineCooldownAssignments.map(a => a.customer_id)).size;
    const cooldownCutoff = new Date(Date.now() - wachttijdUren(aantalKlanten) * 60 * 60 * 1000);
    const cooldownHit = pipelineCooldownAssignments.find(a =>
      new Date(a.assigned_at) > cooldownCutoff
    );
    if (cooldownHit) return result;
  }

  const eersteKlant = pipelineCooldownAssignments.length === 0;

  /* Campagneregels: altijd nodig, ook voor een lead zonder campagne (een batch
     met "alleen eigen campagne" mag die niet krijgen). Lukt het ophalen niet,
     dan nu niet verdelen: een exclusieve lead mag niet bij een verkeerde klant
     belanden. Het vangnet en de kwartierronde proberen het opnieuw. */
  let campagneRegels: CampagneRegels = GEEN_REGELS;
  {
    try {
      campagneRegels = ctx?.campagneRegels ?? (await laadCampagneRegels(supabase));
    } catch (err) {
      console.error('[distribution] campagneregels niet beschikbaar, lead later opnieuw', { leadId: lead.id, err: err instanceof Error ? err.message : err });
      return result;
    }
  }

  /* Staat de lead al in de wachtrij (een lookback of een verspreide
     levering), dan is hij al onderweg naar een klant. Niet nog een keer
     verdelen: anders krijgen twee klanten hem kort na elkaar. */
  if (ctx?.ronde) {
    if (ctx.ronde.geplandeLeadIds.has(lead.id)) return result;
  } else {
    const { data: inWachtrij } = await supabase
      .from('geplande_leadleveringen')
      .select('id')
      .eq('lead_id', lead.id)
      .eq('status', 'gepland')
      .limit(1);
    if ((inWachtrij?.length ?? 0) > 0) return result;
  }

  /* Verse lead uit de campagne van een batch die volgens planning dicht is
     (de campagne hoort dan uit te staan, maar er kan er nog één doorkomen).
     Gaat die batch binnen 48 uur open, dan bewaren voor die batch; anders
     gewoon verdelen (andere klant of Restleads). */
  if (eersteKlant && externeAssignments.length === 0) {
    try {
      if (await bewaarVoorGeslotenBatch(supabase, fullLead as { id: string; meta_campaign_id?: string | null })) {
        ctx?.ronde?.geplandeLeadIds.add(lead.id);
        return result;
      }
    } catch (err) {
      console.error('[distribution] planning: bewaren mislukt, gewoon verdelen', { leadId: lead.id, err: err instanceof Error ? err.message : err });
    }
  }

  let activeBatches = ctx?.activeBatchesByBranch?.get(lead.branch);
  if (activeBatches === undefined) {
    activeBatches = await fetchActiveBatchesForBranch(supabase, lead.branch);
    ctx?.activeBatchesByBranch?.set(lead.branch, activeBatches);
  }

  if (!activeBatches || activeBatches.length === 0) return result;

  const now = new Date();
  /* Alle open batches, per klant in FIFO-volgorde. De eerste die past wint
     (zie `existing` hieronder), dus de kop gaat nog steeds voor. */
  const fifoActiveBatches = orderPipelineBatchesFifo(activeBatches, now);
  if (fifoActiveBatches.length === 0) return result;

  const batchesWithWeeklyLimit = fifoActiveBatches.filter(b => b.leads_per_week && b.leads_per_week > 0);
  const batchesWithDailyLimit = fifoActiveBatches.filter(b => b.leads_per_day && b.leads_per_day > 0);
  const weeklyCountByBatch: Record<string, number> = {};
  const dailyCountByBatch: Record<string, number> = {};

  if (batchesWithWeeklyLimit.length > 0 || batchesWithDailyLimit.length > 0) {
    const { dayStart, weekStart } = getLeadLimitPeriodAnchors(now);

    const allLimitBatchIds = [...new Set([
      ...batchesWithWeeklyLimit.map(b => b.id),
      ...batchesWithDailyLimit.map(b => b.id),
    ])];

    const { data: periodAssignments } = await supabase
      .from('lead_assignments')
      .select('batch_id, assigned_at')
      .in('batch_id', allLimitBatchIds)
      .gte('assigned_at', weekStart.toISOString());

    for (const a of periodAssignments || []) {
      if (a.batch_id) {
        weeklyCountByBatch[a.batch_id] = (weeklyCountByBatch[a.batch_id] || 0) + 1;
        if (new Date(a.assigned_at) >= dayStart) {
          dailyCountByBatch[a.batch_id] = (dailyCountByBatch[a.batch_id] || 0) + 1;
        }
      }
    }
  }

  /* Wat al in de wachtrij klaarstaat telt mee: voor het dag- en weekmaximum en
     voor de ruimte in de batch. Anders plant één ronde een batch over zijn
     maximum heen. */
  const geplandPerBatch = ctx?.ronde
    ? ctx.ronde.geplandPerBatch
    : (await laadWachtrijStand(supabase, fifoActiveBatches.map(b => b.id))).perBatch;
  for (const [batchId, tel] of geplandPerBatch) {
    if (weeklyCountByBatch[batchId] !== undefined || batchesWithWeeklyLimit.some(b => b.id === batchId)) {
      weeklyCountByBatch[batchId] = (weeklyCountByBatch[batchId] || 0) + tel.week;
    }
    if (dailyCountByBatch[batchId] !== undefined || batchesWithDailyLimit.some(b => b.id === batchId)) {
      dailyCountByBatch[batchId] = (dailyCountByBatch[batchId] || 0) + tel.vandaag;
    }
  }

  const customerIds = [...new Set(fifoActiveBatches.map(b => b.customer_id))];

  /* Targetgebieden en uitsluitingen veranderen tijdens een ronde niet. Vult
     `distributeLeads` ze vooraf, dan schelen ze drie queries per lead. */
  let targetsByCustomer = ctx?.targetsByCustomer;
  if (!targetsByCustomer) {
    const { data: targets } = await supabase
      .from('customer_targets')
      .select('*')
      .in('customer_id', customerIds)
      .eq('is_active', true);
    targetsByCustomer = groupTargetsByCustomer(targets as CustomerGeoTargetRow[] | null);
  }

  // Batch-specifieke targetgebieden (overrulen de klant-targetgebieden per batch).
  const batchTargetsByBatch =
    ctx?.batchTargetsByBatch ??
    (await fetchActiveBatchTargetsByBatch(supabase, fifoActiveBatches.map(b => b.id)));

  const hasCustomerTargets = Object.keys(targetsByCustomer).length > 0;
  const hasBatchTargets = batchTargetsByBatch.size > 0;
  if (!hasCustomerTargets && !hasBatchTargets) return result;

  // Load exclusion lists for bidirectional lead-exclusion between customers
  let excludeMap = ctx?.excludeByCustomer;
  if (!excludeMap) {
    const allRelevantIds = [...new Set([...customerIds, ...recentAssignedIds])];
    const { data: exclusionData } = await supabase
      .from('customers')
      .select('id, exclude_customers')
      .in('id', allRelevantIds);
    excludeMap = {};
    for (const c of exclusionData || []) {
      excludeMap[c.id] = Array.isArray(c.exclude_customers) ? c.exclude_customers : [];
    }
  }

  interface Match {
    customer_id: string;
    batch_id: string;
    min_radius: number;
    distance_km: number;
    recent_24h: number;
    distribution_priority: boolean;
    direct: boolean;
  }

  const matches: Match[] = [];

  /* Klanten waarvan de batch die aan de beurt is zijn dag- of weekplafond al
     heeft bereikt. Dan ook niet via een latere batch van dezelfde klant: het
     plafond is bedoeld om de klant te doseren, niet één batch. */
  const plafondBereikt = new Set<string>();

  for (const batch of fifoActiveBatches) {
    const inWachtrijVoorBatch = geplandPerBatch.get(batch.id)?.totaal ?? 0;
    if (batchIsAtCapacity({
      ...(batch as { delivery_model?: string; batch_kind?: string; batch_size: number }),
      leads_delivered: (Number(batch.leads_delivered) || 0) + inWachtrijVoorBatch,
    })) {
      continue;
    }
    if (recentAssignedIds.has(batch.customer_id)) continue;
    if (plafondBereikt.has(batch.customer_id)) continue;
    if (matches.some(m => m.customer_id === batch.customer_id)) continue;
    if (batch.starts_at && new Date(batch.starts_at) > now) continue;
    /* Exclusieve of uitgesloten campagne (blok Meta-campagnes van de batch). */
    if (!campagneStaatToe(batch.id, fullLead as { meta_campaign_id?: string | null; created_at?: string | null }, campagneRegels, now)) continue;
    /* De lookback van de batch geldt ook hier, niet alleen bij het aanmaken.
       Anders krijgt een batch zonder lookback via de gewone verdeling alsnog
       leads van vóór zijn start. */
    if (!leadPastInBatchVenster(fullLead as { created_at?: string | null }, batch)) continue;

    if (
      fullLead.phone_valid === false &&
      ctx?.allowInvalidPhoneForCustomerIds?.length &&
      !ctx.allowInvalidPhoneForCustomerIds.includes(batch.customer_id)
    ) {
      continue;
    }

    // Bidirectional exclusion: skip if this lead is already assigned to an excluded customer
    const candidateExcludes = excludeMap[batch.customer_id] || [];
    let excluded = false;
    for (const assignedCustId of recentAssignedIds) {
      if (candidateExcludes.includes(assignedCustId)) { excluded = true; break; }
      const assignedExcludes = excludeMap[assignedCustId] || [];
      if (assignedExcludes.includes(batch.customer_id)) { excluded = true; break; }
    }
    if (excluded) continue;

    if (batch.leads_per_week && batch.leads_per_week > 0) {
      const thisWeekCount = weeklyCountByBatch[batch.id] || 0;
      if (thisWeekCount >= batch.leads_per_week) { plafondBereikt.add(batch.customer_id); continue; }
    }

    if (!ctx?.ignoreBatchDailyCap && batch.leads_per_day && batch.leads_per_day > 0) {
      const todayCount = dailyCountByBatch[batch.id] || 0;
      if (todayCount >= batch.leads_per_day) { plafondBereikt.add(batch.customer_id); continue; }
      /* Dagdosering: het maximum gelijkmatig over 08:00-16:00. En een lead die
         nog geen klant heeft maar al langer dan 18 uur wacht, gaat niet meer
         naar deze batch (die komt in Restleads), zodat er geen achterstand
         ontstaat die de klant elke ochtend als oude leads krijgt. */
      if (batch.dagdosering !== false) {
        if (eersteKlant && teLangGewacht((fullLead as { created_at?: string | null }).created_at, now)) continue;
        if (todayCount >= toegestaanTotNu(batch.leads_per_day, now)) { plafondBereikt.add(batch.customer_id); continue; }
      }
    }

    // Batch-target-override: heeft de batch eigen actieve targetgebieden, dan tellen
    // uitsluitend die (klant-targetgebieden worden voor deze batch genegeerd).
    const overrideTargets = batchTargetsByBatch.get(batch.id);
    const custTargets = (overrideTargets && overrideTargets.length > 0)
      ? overrideTargets
      : targetsByCustomer[batch.customer_id];
    if (!custTargets || custTargets.length === 0) continue;

    let bestMatch: { radius: number; distance: number } | null = null;
    for (const t of custTargets) {
      if (!targetCountryAllowsLead(t as { country?: string | null }, fullLead)) continue;
      if (isGebiedDoel(t)) {
        const g = gebiedMatch(lead, t as { geometrie?: unknown; marge_km?: number | null });
        if (g.matches) {
          const straal = gebiedStraalKm(t as { geometrie?: unknown });
          if (!bestMatch || straal < bestMatch.radius) bestMatch = { radius: straal, distance: g.distance_km ?? 0 };
        }
        continue;
      }
      if ((t.target_type || 'radius') === 'province') {
        const provs: string[] = Array.isArray(t.provinces) ? t.provinces : [];
        const marge = margeVan(t as { marge_km?: number | null });
        /* Binnen de provincie, of net erbuiten binnen de marge. Beide tellen
           als provinciematch; zie provincieDoelMarge voor het waarom. */
        const raak =
          provs.length > 0 &&
          (leadMatchesAnyProvinceTarget(fullLead, provs) ||
            (marge > 0 && binnenProvincieMarge(fullLead, provs, marge)));
        if (raak) {
          if (!bestMatch || 999 < bestMatch.radius) {
            bestMatch = { radius: 999, distance: 0 };
          }
        }
      } else if (hasCoords && t.lat != null && t.lng != null && t.radius_km != null) {
        const dist = haversineKm(lead.lat, lead.lng, t.lat, t.lng);
        if (dist <= effectieveStraal(t as { radius_km: number; marge_km?: number | null })) {
          if (!bestMatch || t.radius_km < bestMatch.radius) {
            bestMatch = { radius: t.radius_km, distance: dist };
          }
        }
      }
    }

    if (bestMatch) {
      const filters: LeadFilter[] = Array.isArray(batch.lead_filters) ? batch.lead_filters : [];
      if (!matchesAllFilters(fullLead, filters)) continue;

      const existing = matches.find(m => m.customer_id === batch.customer_id);
      if (!existing) {
        matches.push({
          customer_id: batch.customer_id,
          batch_id: batch.id,
          min_radius: bestMatch.radius,
          distance_km: Math.round(bestMatch.distance * 10) / 10,
          recent_24h: 0,
          distribution_priority: batch.distribution_priority === true,
          /* Direct leveren bepaalt alleen wie de eerste klant van een lead
             wordt. Een tweede of derde klant (na de 12 uur) volgt de
             gewone volgorde, en telt dus ook niet als directe levering. */
          direct: eersteKlant && batch.direct === true,
        });
      }
    }
  }

  // Fetch recent assignment counts per batch for fairness sorting
  if (matches.length > 1) {
    const fairnessCutoff = new Date(Date.now() - FAIRNESS_WINDOW_HOURS * 60 * 60 * 1000);
    const matchBatchIds = matches.map(m => m.batch_id);

    const { data: recentAssignments } = await supabase
      .from('lead_assignments')
      .select('batch_id')
      .in('batch_id', matchBatchIds)
      .gte('assigned_at', fairnessCutoff.toISOString());

    const recentByBatch: Record<string, number> = {};
    for (const a of recentAssignments || []) {
      if (a.batch_id) recentByBatch[a.batch_id] = (recentByBatch[a.batch_id] || 0) + 1;
    }
    for (const m of matches) {
      m.recent_24h = recentByBatch[m.batch_id] || 0;
    }
  }

  const prefer = ctx?.preferCustomerId;
  /* Direct leveren gaat voor voorrang; zonder direct-kandidaten is de
     volgorde exact zoals voorheen (zie vergelijkKandidaten). */
  matches.sort((a, b) => vergelijkKandidaten(a, b, prefer));

  /**
   * Max 1 toewijzing per lead per run, maar we lopen wél de hele kandidatenlijst
   * af: valt de best passende batch alsnog af (net vol geraakt, of de insert
   * wordt geweigerd), dan gaat de lead naar de volgende kandidaat in plaats van
   * verloren te gaan.
   *
   * Dit was de tweede helft van het incident van 16 aug – 4 sep 2026: alleen
   * `matches[0]` werd geprobeerd, dus één batch die de sortering won en daarna
   * afviel, blokkeerde stilzwijgend élke lead in zijn hele werkgebied.
   */
  for (const m of matches) {
    /* Verse telling tegen race-overlevering, met dezelfde definitie (unieke
       leads) als `leads_delivered`. Tellen we hier rijen en daar distinct, dan
       kan een batch tegelijk "niet vol" en "vol" zijn — precies de patstelling
       die het incident veroorzaakte. Zie src/lib/batchDelivered.ts. */
    const batchForCheck = fifoActiveBatches.find(b => b.id === m.batch_id);
    const externalOffset =
      (batchForCheck as { leads_delivered_external?: number | null } | undefined)
        ?.leads_delivered_external || 0;
    const currentDelivered = await countDeliveredForBatch(supabase, m.batch_id, externalOffset);
    const wachtrijVoorBatch = geplandPerBatch.get(m.batch_id)?.totaal ?? 0;
    if (
      batchForCheck &&
      isCappedDeliveryModel(
        (batchForCheck as { delivery_model?: string }).delivery_model,
        (batchForCheck as { batch_kind?: string }).batch_kind,
      ) &&
      currentDelivered + wachtrijVoorBatch >= batchForCheck.batch_size
    ) {
      if (currentDelivered < batchForCheck.batch_size) continue; /* vol door de wachtrij: niet afsluiten */
      /* Batch is echt vol maar stond nog open: meteen bijwerken en afsluiten,
         anders wint hij bij de volgende lead opnieuw de sortering. */
      console.warn('[distribution] batch vol maar nog open, status wordt bijgewerkt', {
        batchId: m.batch_id,
        delivered: currentDelivered,
        batchSize: batchForCheck.batch_size,
      });
      await syncBatchDelivered(supabase, m.batch_id);
      continue;
    }

    /* In een verdeelronde: alleen een verse lead meteen (de eerste per batch
       per ronde) en direct leveren altijd meteen. De rest krijgt een
       willekeurig, geloofwaardig moment in de wachtrij; die levert elke
       minuut af wat aan de beurt is en toetst de regels dan opnieuw. */
    if (ctx?.ronde) {
      const keuze = kiesLevering({
        vers: isVers((fullLead as { created_at?: string | null }).created_at, now),
        direct: m.direct,
        batchKreegAlLeadDezeRonde: ctx.ronde.batchKreegLead.has(m.batch_id),
      });
      if (keuze.soort === 'spreiden') {
        const tel = geplandPerBatch.get(m.batch_id) ?? { totaal: 0, vandaag: 0, week: 0, momenten: [] };
        const moment = kiesMoment({ nu: now, vensterMs: keuze.vensterMs, bezet: tel.momenten });
        const { gepland, fout } = await zetInWachtrij(supabase, [{
          lead_id: lead.id,
          customer_id: m.customer_id,
          batch_id: m.batch_id,
          gepland_voor: moment.toISOString(),
          soort: 'spreiding',
          negeer_geo: true,
          reden: isVers((fullLead as { created_at?: string | null }).created_at, now)
            ? 'Extra lead voor deze batch in dezelfde ronde: kort verspreid.'
            : 'Geen verse lead: verspreid geleverd.',
          aangemaakt_door: 'verdeling',
        }]);
        if (fout) {
          console.error('[distribution] in de wachtrij zetten mislukt', { leadId: lead.id, batchId: m.batch_id, fout });
          continue;
        }
        /* gepland 0 zonder fout: de lead stond al klaar voor deze klant. */
        if (gepland > 0) {
          tel.totaal++;
          const { dayStart, weekStart } = getLeadLimitPeriodAnchors(now);
          if (moment.getTime() < dayStart.getTime() + 86_400_000) tel.vandaag++;
          if (moment.getTime() < weekStart.getTime() + 7 * 86_400_000) tel.week++;
          tel.momenten.push(moment);
          geplandPerBatch.set(m.batch_id, tel);
          ctx.ronde.gepland++;
          result.gepland = { customer_id: m.customer_id, batch_id: m.batch_id, gepland_voor: moment.toISOString() };
        }
        ctx.ronde.geplandeLeadIds.add(lead.id);
        break;
      }
    }

    const { data: insertedAssignment, error } = await supabase
      .from('lead_assignments')
      .insert({
        lead_id: lead.id,
        customer_id: m.customer_id,
        batch_id: m.batch_id,
        distance_km: m.distance_km,
        via_direct: m.direct,
      })
      .select('id')
      .single();

    if (error || !insertedAssignment) {
      /* Nooit stil falen: zonder deze regel bleef een structureel geweigerde
         insert (constraint, RLS, trigger) volledig onzichtbaar. */
      console.error('[distribution] toewijzing kon niet worden opgeslagen', {
        leadId: lead.id,
        customerId: m.customer_id,
        batchId: m.batch_id,
        error: error?.message ?? 'geen rij teruggekregen',
      });
      /* Dubbele toewijzing (23505) of het plafond van drie klanten (23514):
         mogelijk heeft een gelijktijdige verdeling deze lead net uitgedeeld.
         Heeft hij binnen de cooldown al een klant, dan niet doorschuiven naar
         de volgende kandidaat, anders bellen er twee bedrijven tegelijk. */
      if (error?.code === '23505' || error?.code === '23514') {
        const { data: nuToegewezen } = await supabase
          .from('lead_assignments')
          .select('assigned_at')
          .neq('source', MIRROR_ASSIGNMENT_SOURCE)
          .eq('lead_id', lead.id)
          .gte('assigned_at', new Date(Date.now() - COOLDOWN_HOURS * 60 * 60 * 1000).toISOString())
          .limit(1);
        if ((nuToegewezen?.length ?? 0) > 0) break;
      }
      continue;
    }

    const { onLeadAssignedToCustomer } = await import('@/lib/integrations/onLeadAssigned');
    onLeadAssignedToCustomer({
      customerId: m.customer_id,
      leadId: lead.id,
      assignmentId: insertedAssignment.id,
    });

    await syncBatchDelivered(supabase, m.batch_id);
    ctx?.ronde?.batchKreegLead.add(m.batch_id);

    /* Bij een medewerker van de klant zetten. Afwachten en fouten loggen:
       een stil ingeslikte fout liet de lead op "Niet toegewezen" staan. */
    await assignToPortalUser(supabase, m.customer_id, fullLead).catch(err => {
      console.error('[distribution] lead niet bij een medewerker gezet', {
        leadId: lead.id,
        customerId: m.customer_id,
        error: err instanceof Error ? err.message : String(err),
      });
    });

    result.assignments.push({
      customer_id: m.customer_id,
      batch_id: m.batch_id,
      distance_km: m.distance_km,
    });

    try {
      const { data: custData } = await supabase.from('customers').select('id, name, email, contact_person, email_notifications').eq('id', m.customer_id).single();
      if (custData) {
        const { data: leadData } = await supabase.from('leads').select('*').eq('id', lead.id).single();
        if (leadData) {
          if (custData.email && custData.email_notifications) {
            sendLeadNotification(custData, leadData);
          }
          sendNewLeadPush(custData.id, leadData).catch(() => {});
        }
      }
    } catch { /* notification failure should not block distribution */ }

    /* Geslaagd: één toewijzing per lead per run (de volgende kan pas na de
       12-uurs cooldown, zodat twee klanten nooit tegelijk dezelfde lead bellen). */
    break;
  }

  return result;
}

/**
 * Distribute multiple leads (max 1 assignment per lead per run).
 * Prefetches active batches per distinct branch to cut repeated customer_batches queries.
 */
export async function distributeLeads(
  leads: LeadForDistribution[],
  ronde?: VerdeelRonde,
): Promise<{ distributed: number; assignments: number; gepland: number }> {
  let distributed = 0;
  let assignments = 0;
  let gepland = 0;

  const supabase = createServerClient();
  const verdeelRonde = ronde ?? (await nieuweVerdeelRonde(supabase));
  const branches = [...new Set(leads.map(l => l.branch).filter((b): b is string => !!b))];
  const activeBatchesByBranch = new Map<string, ActiveCustomerBatch[]>();
  await Promise.all(
    branches.map(async b => {
      const rows = await fetchActiveBatchesForBranch(supabase, b);
      activeBatchesByBranch.set(b, rows);
    }),
  );

  /* Eén keer per ronde ophalen wat tijdens de ronde niet verandert. Voorheen
     deed elke lead deze drie queries opnieuw; bij een volle ronde liep dat op
     tot ruim 150 overbodige round-trips en bijna een minuut looptijd. */
  const alleBatchIds = [...activeBatchesByBranch.values()].flat().map(b => b.id);
  const alleKlantIds = [
    ...new Set([...activeBatchesByBranch.values()].flat().map(b => b.customer_id)),
  ];

  const [targetsRes, batchTargetsByBatch, klantenRes] = await Promise.all([
    alleKlantIds.length
      ? supabase.from('customer_targets').select('*').in('customer_id', alleKlantIds).eq('is_active', true)
      : Promise.resolve({ data: [] as unknown[] }),
    alleBatchIds.length
      ? fetchActiveBatchTargetsByBatch(supabase, alleBatchIds)
      : Promise.resolve(new Map<string, GeoTargetRow[]>()),
    /* Alle klanten, niet alleen de kandidaten: de uitsluitingscheck kijkt ook
       naar klanten die de lead al hebben. */
    supabase.from('customers').select('id, exclude_customers'),
  ]);

  const excludeByCustomer: Record<string, string[]> = {};
  for (const c of (klantenRes.data || []) as { id: string; exclude_customers: unknown }[]) {
    excludeByCustomer[c.id] = Array.isArray(c.exclude_customers) ? c.exclude_customers : [];
  }

  const ctx: DistributeLeadContext = {
    supabase,
    activeBatchesByBranch,
    targetsByCustomer: groupTargetsByCustomer(targetsRes.data as CustomerGeoTargetRow[] | null),
    batchTargetsByBatch,
    excludeByCustomer,
    ronde: verdeelRonde,
    campagneRegels: await laadCampagneRegels(supabase),
  };

  for (const lead of leads) {
    const result = await distributeLead(lead, ctx);
    if (result.assignments.length > 0) {
      distributed++;
      assignments += result.assignments.length;
    } else if (result.gepland) {
      /* Onderweg naar een klant: telt als verdeeld (niet als "blijft liggen"). */
      distributed++;
      gepland++;
    }
  }

  return { distributed, assignments, gepland };
}

/**
 * Targeted backfill for a single newly created batch.
 * Only assigns leads from the last `lookbackDays` to this specific batch.
 * If lookbackDays is 0, no backfill is performed (only future leads via cron).
 *
 * Houdt zich aan dezelfde regels als de gewone verdeling:
 * - `leads_per_day` / `leads_per_week` tellen per leverdag (resp. -week),
 *   inclusief wat de batch die dag al kreeg. Voorheen telde het per
 *   aanmaakdag van de lead, waardoor Mediabink (max 28/dag) op 7 okt in één
 *   inhaalslag 44 leads van vier verschillende dagen kreeg, 50 op die dag.
 * - het venster van de batch (start min lookback);
 * - 12 uur pauze tussen twee klanten, en geen derde klant (zie
 *   `inhaalslagWeigering`).
 */
export async function backfillBatch(
  batchId: string,
  lookbackDays: number,
  opties: {
    /** Overschrijft de keuze op de batch (lookback_levering). */
    spoed?: boolean;
    /**
     * Met spoed meteen in deze aanroep afleveren (alleen vanuit het
     * beheerscherm). Vanuit een betaalwebhook niet: die moet snel antwoorden;
     * de wachtrij levert binnen een minuut.
     */
    meteenAfleveren?: boolean;
  } = {},
): Promise<{ assigned: number; gepland: number }> {
  if (lookbackDays <= 0) return { assigned: 0, gepland: 0 };

  const supabase = createServerClient();

  const { data: batch } = await supabase
    .from('customer_batches')
    .select('id, customer_id, branch, batch_size, leads_delivered, leads_delivered_external, leads_per_week, leads_per_day, lead_filters, is_paid, op_factuur, starts_at, created_at, distribution_priority, direct_leveren, batch_kind, delivery_model, lookback_days, lookback_levering, customers!inner(id, is_active, direct_leveren)')
    .eq('id', batchId)
    .eq('status', 'active')
    .single();

  if (!batch || !isPipelineBatchKind((batch as { batch_kind?: string }).batch_kind)) {
    return { assigned: 0, gepland: 0 };
  }
  if (batchIsAtCapacity(batch)) return { assigned: 0, gepland: 0 };
  if (batch.is_paid === false && (batch as { op_factuur?: boolean | null }).op_factuur !== true) return { assigned: 0, gepland: 0 };
  if (batch.starts_at && new Date(batch.starts_at) > new Date()) return { assigned: 0, gepland: 0 };

  const nowBf = new Date();
  const { data: fifoSiblings } = await supabase
    .from('customer_batches')
    .select('id, customer_id, branch, created_at, leads_delivered, batch_size, starts_at, distribution_priority, direct_leveren, delivery_model, batch_kind')
    .eq('customer_id', batch.customer_id)
    .eq('branch', batch.branch)
    .eq('status', 'active')
    .eq('batch_kind', 'leads')
    .eq('mag_leveren', true);

  /* Dezelfde volgorde als de verdeling: batch op direct, voorrang, oudste. */
  if (!isPipelineFifoHeadBatch(batch, fifoSiblings || [], nowBf)) {
    return { assigned: 0, gepland: 0 };
  }

  // Batch-target-override: eigen actieve targetgebieden van de batch overrulen de klant.
  const batchTargetsMap = await fetchActiveBatchTargetsByBatch(supabase, [batch.id]);
  const overrideTargets = batchTargetsMap.get(batch.id) || [];
  let targets: GeoTargetRow[];
  if (overrideTargets.length > 0) {
    targets = overrideTargets;
  } else {
    const { data: custTargets } = await supabase
      .from('customer_targets')
      .select('*')
      .eq('customer_id', batch.customer_id)
      .eq('is_active', true);
    targets = (custTargets || []) as GeoTargetRow[];
  }

  if (targets.length === 0) return { assigned: 0, gepland: 0 };

  /* De lookback loopt nu echt. Met spoed als de batch daarop staat (gekozen
     bij het aanmaken); die keuze geldt één keer en valt daarna terug op
     gefaseerd, zodat een latere lookback weer gefaseerd gaat. */
  const spoed = opties.spoed ?? (batch as { lookback_levering?: string | null }).lookback_levering === 'spoed';
  if ((batch as { lookback_levering?: string | null }).lookback_levering === 'spoed') {
    const { error: terugFout } = await supabase.from('customer_batches').update({ lookback_levering: 'gefaseerd' }).eq('id', batch.id);
    if (terugFout) console.error('[backfillBatch] spoedkeuze terugzetten mislukt:', terugFout.message);
  }

  // Load exclusion list for this customer (bidirectional)
  const { data: custRow } = await supabase
    .from('customers')
    .select('exclude_customers')
    .eq('id', batch.customer_id)
    .single();
  const myExcludes: string[] = Array.isArray(custRow?.exclude_customers) ? custRow.exclude_customers : [];

  // Find customers that exclude *us* (reverse direction)
  const { data: reverseRows } = await supabase
    .from('customers')
    .select('id')
    .neq('id', batch.customer_id)
    .contains('exclude_customers', [batch.customer_id]);
  const reverseIds = (reverseRows || []).map(r => r.id);

  const allExcluded = new Set([...myExcludes, ...reverseIds]);

  // Build set of lead IDs assigned to any excluded customer
  const excludedLeadIds = new Set<string>();
  if (allExcluded.size > 0) {
    const { data: exAssign } = await supabase
      .from('lead_assignments')
      .select('lead_id')
      .in('customer_id', [...allExcluded]);
    for (const a of exAssign || []) excludedLeadIds.add(a.lead_id);
  }

  const refDate = batch.starts_at ? new Date(batch.starts_at) : new Date();
  const cutoff = new Date(refDate);
  cutoff.setDate(cutoff.getDate() - lookbackDays);

  const hasProvinceTargets = targets.some(t => (t.target_type || 'radius') === 'province');

  let leadsQuery = supabase
    .from('leads')
    .select('*')
    .eq('branch', batch.branch)
    .neq('bron', 'excel_import')
    .neq('bron', 'demo')
    .neq('phone_valid', false)
    .gte('created_at', cutoff.toISOString())
    .order('created_at', { ascending: false });

  if (!hasProvinceTargets) {
    leadsQuery = leadsQuery.not('lat', 'is', null).not('lng', 'is', null);
  }

  const { data: leads } = await leadsQuery.limit(BACKFILL_LEAD_SCAN_LIMIT);

  if (!leads || leads.length === 0) return { assigned: 0, gepland: 0 };

  const alreadyAssigned = await fetchAllLeadIdsAssignedToCustomer(supabase, batch.customer_id);

  // Globale cap-bewaking: per kandidaat-lead alle bestaande toewijzingen ophalen
  // zodat backfill een lead nooit aan een (N+1)e klant koppelt.
  const assignmentsByLead = await fetchAssignmentCustomersForLeadIds(
    supabase,
    leads.map((l) => l.id),
  );
  /* Interne klanten tellen niet mee voor het maximum en de wachttijd. */
  const interneKlanten = await laadInterneKlantIds(supabase);
  const nowCap = new Date();

  const filters: LeadFilter[] = Array.isArray(batch.lead_filters) ? batch.lead_filters : [];

  const backfillExternal = Number((batch as { leads_delivered_external?: number | null }).leads_delivered_external) || 0;

  const { count: initialAssignCount } = await supabase
    .from('lead_assignments')
    .select('id', { count: 'exact', head: true })
    .eq('batch_id', batch.id);
  const runningAssignCount = initialAssignCount ?? 0;

  const dailyLimit = batch.leads_per_day && batch.leads_per_day > 0 ? Number(batch.leads_per_day) : null;
  const weeklyLimit = batch.leads_per_week && batch.leads_per_week > 0 ? Number(batch.leads_per_week) : null;

  /* Wat de batch vandaag en deze week al kreeg, op leverdatum: dezelfde
     telling als de gewone verdeling (Amsterdamse dag, week vanaf maandag). */
  let vandaagGeleverd = 0;
  let dezeWeekGeleverd = 0;
  if (dailyLimit !== null || weeklyLimit !== null) {
    const { dayStart, weekStart } = getLeadLimitPeriodAnchors(new Date());
    const { data: periode } = await supabase
      .from('lead_assignments')
      .select('assigned_at')
      .eq('batch_id', batch.id)
      .gte('assigned_at', weekStart.toISOString());
    for (const a of periode || []) {
      dezeWeekGeleverd++;
      if (a.assigned_at && new Date(a.assigned_at) >= dayStart) vandaagGeleverd++;
    }
  }
  /* Wat al in de wachtrij staat voor deze batch telt mee: voor de ruimte in
     de batch, het dagmaximum, en om een lead niet twee keer in te plannen. */
  const { data: alGepland } = await supabase
    .from('geplande_leadleveringen')
    .select('lead_id, gepland_voor')
    .eq('batch_id', batch.id)
    .eq('status', 'gepland');
  const alGeplandIds = new Set((alGepland || []).map(g => g.lead_id as string));
  /* Leads die al voor een andere klant in de wachtrij staan, laten we met rust:
     die zijn al onderweg. */
  /* In stukken: tot 2000 lead-ids in één .in() maakt de URL te lang, de
     vraag faalt en zonder fout-afhandeling leek dan niets elders gepland. */
  const eldersGepland = new Set<string>();
  const leadIdsScan = leads.map(l => l.id);
  for (let i = 0; i < leadIdsScan.length; i += LEAD_ID_IN_CHUNK) {
    const { data: elders, error: eldersFout } = await supabase
      .from('geplande_leadleveringen')
      .select('lead_id')
      .in('lead_id', leadIdsScan.slice(i, i + LEAD_ID_IN_CHUNK))
      .neq('customer_id', batch.customer_id)
      .eq('status', 'gepland');
    if (eldersFout) {
      /* Niet weten wat elders klaarstaat: dan nu niets inplannen. */
      console.error('[distribution] lookback: wachtrij elders niet geladen', { batchId: batch.id, fout: eldersFout.message });
      return { assigned: 0, gepland: 0 };
    }
    for (const g of elders || []) eldersGepland.add(g.lead_id as string);
  }
  const { dayStart: vandaagStart } = getLeadLimitPeriodAnchors(new Date());
  const morgenStart = new Date(vandaagStart.getTime() + 86_400_000);
  const geplandVandaag = (alGepland || []).filter(g => {
    const t = new Date(g.gepland_voor as string);
    return t >= vandaagStart && t < morgenStart;
  }).length;

  let ruimteBatch = isCappedDeliveryModel(batch.delivery_model, batch.batch_kind)
    ? Math.max(0, Number(batch.batch_size) - (runningAssignCount + backfillExternal) - alGeplandIds.size)
    : Infinity;
  /* Ingeplande leads tellen mee voor het dagmaximum (afspraak 12 okt 2026). */
  let ruimteDag = dailyLimit !== null ? Math.max(0, dailyLimit - vandaagGeleverd - geplandVandaag) : Infinity;
  let ruimteWeek = weeklyLimit !== null ? Math.max(0, weeklyLimit - dezeWeekGeleverd - alGeplandIds.size) : Infinity;

  let skippedByDerdeKlant = 0;
  let skippedByCampagne = 0;
  const campagneRegels = await laadCampagneRegels(supabase);
  let skippedByVenster = 0;
  let skippedByDailyLimit = 0;
  let skippedByWeeklyLimit = 0;
  let skippedByCap = 0;

  const kandidaten: { lead_id: string; vroegst: Date | null; created_at?: string | null }[] = [];
  for (const lead of leads) {
    if (ruimteBatch <= 0) break;
    if (ruimteDag <= 0) { skippedByDailyLimit++; break; }
    if (ruimteWeek <= 0) { skippedByWeeklyLimit++; break; }

    if (alreadyAssigned.has(lead.id) || alGeplandIds.has(lead.id) || eldersGepland.has(lead.id)) continue;
    if (excludedLeadIds.has(lead.id)) continue;
    if (!matchesAllFilters(lead as LeadForDistribution, filters)) continue;

    const bestaand = zonderInterneKlanten(assignmentsByLead.get(lead.id) || [], interneKlanten);
    if (!canAssignWithinCap(lead as LeadForDistribution, bestaand, batch.customer_id, nowCap)) { skippedByCap++; continue; }
    if (!leadPastInBatchVenster(lead as { created_at?: string | null }, batch)) { skippedByVenster++; continue; }
    /* Exclusief voor een andere batch, of door deze batch uitgesloten. */
    if (!campagneStaatToe(batch.id, lead as { meta_campaign_id?: string | null; created_at?: string | null }, campagneRegels, nowCap)) { skippedByCampagne++; continue; }
    /* Geen derde klant via een inhaalslag. De 12 uur tussen twee klanten
       wacht de planning af in plaats van de lead over te slaan. */
    if (inhaalslagWeigering(bestaand, batch.customer_id, nowCap) === 'derde_klant') { skippedByDerdeKlant++; continue; }

    let inRange = false;
    for (const t of targets) {
      if (!targetCountryAllowsLead(t as { country?: string | null }, lead)) continue;
      if (isGebiedDoel(t)) {
        if (gebiedMatch(lead, t as { geometrie?: unknown; marge_km?: number | null }).matches) inRange = true;
        continue;
      }
      if ((t.target_type || 'radius') === 'province') {
        const provs: string[] = Array.isArray(t.provinces) ? t.provinces : [];
        if (provs.length > 0 && leadMatchesAnyProvinceTarget(lead, provs)) inRange = true;
      } else if (lead.lat && lead.lng && t.lat != null && t.lng != null && t.radius_km != null) {
        const dist = haversineKm(lead.lat, lead.lng, t.lat, t.lng);
        if (dist <= effectieveStraal(t as { radius_km: number; marge_km?: number | null })) inRange = true;
      }
    }
    if (!inRange) continue;

    kandidaten.push({ lead_id: lead.id, vroegst: vroegsteMoment(bestaand, batch.customer_id, nowCap), created_at: (lead as { created_at?: string | null }).created_at ?? null });
    ruimteBatch--;
    ruimteDag--;
    ruimteWeek--;
  }

  /* Standaard gefaseerd: willekeurige momenten over 8 uur met een dagritme,
     oudste lead eerst. Met spoed (alleen handmatig bij het aanmaken van een
     batch) alles meteen. De wachtrij levert af en controleert de regels
     opnieuw op het moment van leveren. Het gebied is hier al getoetst met de
     batchgebieden erbij, vandaar negeer_geo. */
  const planning = spoed ? planInhaalslagSpoed(kandidaten, nowCap) : planInhaalslag(kandidaten, nowCap);
  let gepland = 0;
  if (planning.length > 0) {
    const reden = spoed
      ? `Terugkijkperiode ${lookbackDays} dag${lookbackDays === 1 ? '' : 'en'}, met spoed (in één keer).`
      : `Terugkijkperiode ${lookbackDays} dag${lookbackDays === 1 ? '' : 'en'}, gefaseerd over ${INHAALSLAG_VENSTER_UREN} uur.`;
    const uitkomst = await zetInWachtrij(supabase, planning.map(p => ({
      lead_id: p.lead_id,
      customer_id: batch.customer_id,
      batch_id: batch.id,
      gepland_voor: p.gepland_voor.toISOString(),
      soort: 'inhaalslag' as const,
      negeer_geo: true,
      reden,
      aangemaakt_door: spoed ? 'inhaalslag-spoed' : 'inhaalslag',
    })));
    gepland = uitkomst.gepland;
    if (uitkomst.fout) console.error('[backfillBatch] inplannen mislukt:', uitkomst.fout);
  }

  /* Met spoed: meteen afleveren wat nu mag. Wat de eerste keer niet past,
     pakt de wachtrij binnen een minuut op. */
  let assigned = 0;
  if (spoed && opties.meteenAfleveren && gepland > 0) {
    const { verwerkGeplandeLeveringen } = await import('./geplandeLeveringen');
    const r = await verwerkGeplandeLeveringen(supabase, { batchId: batch.id, max: 50, tijdBudgetMs: 40_000 });
    assigned = r.geleverd;
  }

  console.info('[backfillBatch] ingepland', {
    batchId: batch.id,
    spoed,
    gepland,
    meteenGeleverd: assigned,
    afgevallenBuitenVenster: kandidaten.length - planning.length,
    skippedByDailyLimit,
    skippedByWeeklyLimit,
    skippedByCap,
    skippedByDerdeKlant,
    skippedByVenster,
    skippedByCampagne,
    leads_per_day: dailyLimit,
    lookbackDays,
  });

  return { assigned, gepland };
}

/**
 * Smart distribution with average-tracking:
 * 1. First pass: assign leads that have 0 assignments (new leads get priority)
 * 2. Second pass: if average assignments per lead < TARGET_AVG, re-assign eligible leads
 *    that already have 1+ assignment but are past their 12h cooldown
 *
 * This ensures new leads always get served first, and re-assignments happen
 * only when needed to maintain the target average of ~2 assignments per lead.
 */
export async function distributeUnassignedLeads(): Promise<DistributeRunResult> {
  const supabase = createServerClient();

  /* Terugkijkvenster voor de verdeling.
     Dit stond op drie dagen, net als de verrijking. Gevolg: een lead die op
     dag vier alsnog in het werkgebied van een klant met ruimte viel, werd
     nooit meer bekeken. Er stonden er 262 zo stil. Zeven dagen sluit aan op
     wat de Restleads-pagina "nog kansrijk" noemt: wat de verdeling zelf nog
     kan plaatsen plaatst ze, wat overblijft is handwerk. */
  const cutoff = new Date();
  cutoff.setDate(cutoff.getDate() - HERVERDEEL_DAGEN);

  // Neem leads mee met coördinaten (radius-targets) OF met een provincie
  // (province-targets matchen op `provincie`+land, zonder lat/lng).
  const { data: leads } = await supabase
    .from('leads')
    .select('*')
    .neq('bron', 'excel_import')
    .neq('bron', 'demo')
    .neq('phone_valid', false)
    .or('and(lat.not.is.null,lng.not.is.null),provincie.not.is.null')
    .gte('created_at', cutoff.toISOString())
    .order('created_at', { ascending: false })
    .limit(DISTRIBUTE_CRON_LEAD_LIMIT);

  if (!leads || leads.length === 0) {
    return { distributed: 0, assignments: 0, avgAssignments: 0, candidates: 0, undeliveredInWindow: 0 };
  }

  const leadIds = leads.map(l => l.id);
  /* Interne klanten tellen niet mee voor het aantal klanten en de wachttijd;
     dezelfde klant twee keer kiezen voorkomt distributeLead zelf. */
  const existingAssignments = zonderInterneKlanten(
    await fetchAssignmentsForLeadIds(supabase, leadIds),
    await laadInterneKlantIds(supabase),
  );

  const reassignWindowCutoff = new Date(Date.now() - REASSIGNMENT_COOLDOWN_DAYS * 24 * 60 * 60 * 1000);

  /* Aantal unieke klanten per lead, niet het aantal rijen. Twee rijen voor
     dezelfde klant (een oude dubbele levering, of niche plus pipeline) lieten
     een lead met één klant eruitzien als een lead met twee; hij kreeg dan pas
     een tweede klant als het streefgemiddelde het toeliet. */
  const recentKlanten: Record<string, Set<string>> = {};
  const lastAssignedAt: Record<string, Date> = {};
  existingAssignments.forEach(a => {
    const d = new Date(a.assigned_at);
    if (d >= reassignWindowCutoff) {
      (recentKlanten[a.lead_id] ??= new Set()).add(a.customer_id ?? `onbekend-${a.assigned_at}`);
    }
    if (!lastAssignedAt[a.lead_id] || d > lastAssignedAt[a.lead_id]) {
      lastAssignedAt[a.lead_id] = d;
    }
  });

  const recentAssignmentCounts: Record<string, number> = {};
  for (const [leadId, klanten] of Object.entries(recentKlanten)) {
    recentAssignmentCounts[leadId] = klanten.size;
  }

  // Pass 1: leads with 0 recent assignments (new or eligible for re-assignment)
  const newLeads = leads.filter(l => (recentAssignmentCounts[l.id] || 0) === 0);

  let totalDistributed = 0;
  let totalAssignments = 0;
  let pass1Distributed = 0;
  /* Eén rondestand voor beide passen: wat in de wachtrij staat en welke
     batches deze ronde al een lead meteen kregen. */
  const ronde = await nieuweVerdeelRonde(supabase);

  if (newLeads.length > 0) {
    const r = await distributeLeads(newLeads as LeadForDistribution[], ronde);
    totalDistributed += r.distributed;
    totalAssignments += r.assignments;
    // `distributed` = aantal leads dat daadwerkelijk ≥1 toewijzing kreeg.
    pass1Distributed = r.distributed;
  }

  // Gemiddelde na pass 1, alleen over deze kandidaat-set:
  // teller = bestaande recente rijen + nieuw toegewezen rijen;
  // noemer = leads met ≥1 toewijzing (bestaand + net toegewezen).
  // Belangrijk: alleen leads die ook echt een toewijzing kregen tellen mee in de
  // noemer (voorheen werd elke nieuwe lead meegeteld, wat het gemiddelde vervuilde).
  let leadsWithAssignments = 0;
  let sumAssignments = 0;
  for (const l of leads) {
    const prior = recentAssignmentCounts[l.id] || 0;
    if (prior > 0) {
      leadsWithAssignments++;
      sumAssignments += prior;
    }
  }
  sumAssignments += totalAssignments;
  leadsWithAssignments += pass1Distributed;

  const currentAvg = leadsWithAssignments > 0 ? sumAssignments / leadsWithAssignments : 0;

  /* Pass 2: leads die nog niet vol zitten alsnog aanbieden.
   *
   * Hier zat de scheve prikkel. Voorheen besliste één gemiddelde over álle
   * leads of déze lead een tweede klant kreeg. Was het gemiddelde gehaald, dan
   * bleef een lead op één klant staan, ook al woonde hij midden in het
   * werkgebied van een klant met ruimte. Twee identieke leads kregen zo een
   * andere behandeling, puur door wat andere leads die dag deden.
   *
   * Nu geldt: een tweede klant is een ondergrens, geen gunst. Alleen de stap
   * naar een derde klant hangt nog van het streefgemiddelde af, zodat de
   * exclusiviteit niet alsnog wegvalt. Wie binnen het gebied past en ruimte
   * heeft, krijgt de lead; de rest blijft handwerk op de Restleads-pagina. */
  /* Wachttijd na de laatste klant: 12 uur voor de tweede, 8 uur voor de derde. */
  const mag = (l: { id: string }) => {
    const last = lastAssignedAt[l.id];
    if (!last) return true;
    const wacht = wachttijdUren(recentAssignmentCounts[l.id] || 0);
    return last.getTime() <= Date.now() - wacht * 60 * 60 * 1000;
  };
  /* Leads die al in de wachtrij staan, tellen niet mee als kandidaat. */
  const nietGepland = (l: { id: string }) => !ronde.geplandeLeadIds.has(l.id);
  const naarTweede = leads.filter(l => {
    const count = recentAssignmentCounts[l.id] || 0;
    return count === 1 && effectiveMaxAssignments(l as LeadForDistribution) > 1 && mag(l) && nietGepland(l);
  });
  const naarDerde = leads.filter(l => {
    const count = recentAssignmentCounts[l.id] || 0;
    return count >= 2 && count < effectiveMaxAssignments(l as LeadForDistribution) && mag(l) && nietGepland(l);
  });

  /* Een derde klant gelijkmatig en alleen op verse leads. Dit was één
     schakelaar: zakte het gemiddelde onder 2, dan gingen álle wachtende leads
     tegelijk weg, tot zeven dagen oud. Zo kreeg Deal Dynasty op 30 sep in één
     minuut 43 leads die al bij twee anderen stonden. Zie verdeelGrenzen.ts. */
  const derdeDezeRonde = currentAvg < TARGET_AVG_ASSIGNMENTS
    ? kiesDerdeKlantLeads(naarDerde, {
        leadsMetKlant: leadsWithAssignments,
        klantenTotaal: sumAssignments,
        streefGemiddelde: TARGET_AVG_ASSIGNMENTS,
      })
    : [];

  const reAssignCandidates = [...naarTweede, ...derdeDezeRonde];

  if (reAssignCandidates.length > 0) {
    reAssignCandidates.sort(
      (a, b) => (recentAssignmentCounts[a.id] || 0) - (recentAssignmentCounts[b.id] || 0),
    );
    const r = await distributeLeads(reAssignCandidates as LeadForDistribution[], ronde);
    totalDistributed += r.distributed;
    totalAssignments += r.assignments;
  }

  const rowsForCandidates = existingAssignments.length + totalAssignments;
  const distinctCandidateLeads = new Set(leads.map(l => l.id)).size;
  const avgAssignments =
    distinctCandidateLeads > 0 ? Math.round((rowsForCandidates / distinctCandidateLeads) * 100) / 100 : 0;

  /* Leads die na deze ronde nog steeds nergens heen zijn. Meestal legitiem
     (geen klant dekt dat gebied), maar een plotselinge stijging betekent dat de
     verdeling ergens vastloopt. Dit getal is het alarm dat er tijdens het
     incident van augustus 2026 niet was. */
  const undeliveredInWindow = newLeads.length - pass1Distributed;

  return {
    distributed: totalDistributed,
    assignments: totalAssignments,
    gepland: ronde.gepland,
    avgAssignments,
    candidates: distinctCandidateLeads,
    undeliveredInWindow: Math.max(0, undeliveredInWindow),
  };
}

/**
 * Zet een geleverde lead bij een medewerker van de klant, volgens de
 * toewijsregels van het team (zie src/lib/agentKeuze.ts). Heeft de klant
 * medewerkers op automatisch, dan wordt de lead altijd verdeeld: binnen een
 * werkgebied eerlijk, daarbuiten naar wie het dichtst bij werkt.
 *
 * Gooit bij een databasefout, zodat de aanroeper die kan loggen in plaats
 * van dat een lead stil op "Niet toegewezen" blijft staan.
 */
export async function assignToPortalUser(
  supabase: ReturnType<typeof createServerClient>,
  customerId: string,
  lead: LeadForDistribution,
): Promise<Keuze | null> {
  const { data: agents, error: agentFout } = await supabase
    .from('portal_users')
    .select('id, assignment_rules')
    .eq('customer_id', customerId)
    .eq('is_active', true);
  if (agentFout) throw new Error(`medewerkers laden: ${agentFout.message}`);

  const medewerkers: Medewerker[] = (agents ?? []).map(a => ({ id: a.id as string, regels: (a.assignment_rules as ToewijsRegels | null) ?? null }));
  if (!medewerkers.some(m => m.regels?.mode && m.regels.mode !== 'manual')) return null;

  /* Tellingen voor limieten en eerlijk verdelen, in Nederlandse dagen en weken. */
  const { dayStart, weekStart } = getLeadLimitPeriodAnchors(new Date());
  const { data: recent, error: telFout } = await supabase
    .from('lead_assignments')
    .select('portal_user_id, assigned_at')
    .eq('customer_id', customerId)
    .in('portal_user_id', medewerkers.map(m => m.id))
    .gte('assigned_at', weekStart.toISOString());
  if (telFout) throw new Error(`tellingen laden: ${telFout.message}`);
  const tellingen: Tellingen = { dag: {}, week: {} };
  for (const a of recent ?? []) {
    if (!a.portal_user_id) continue;
    tellingen.week[a.portal_user_id] = (tellingen.week[a.portal_user_id] || 0) + 1;
    if (new Date(a.assigned_at) >= dayStart) tellingen.dag[a.portal_user_id] = (tellingen.dag[a.portal_user_id] || 0) + 1;
  }

  const keuze = kiesMedewerker(medewerkers, {
    provincie: lead.provincie,
    land: (lead as { land?: string | null }).land,
    postcode: lead.postcode,
    lat: lead.lat,
    lng: lead.lng,
    branch: lead.branch,
  }, tellingen);
  if (!keuze) return null;

  /* Alleen de levering die nog bij niemand staat; een handmatige keuze van de klant blijft staan. */
  const { error } = await supabase
    .from('lead_assignments')
    .update({ portal_user_id: keuze.id })
    .eq('lead_id', lead.id)
    .eq('customer_id', customerId)
    .is('portal_user_id', null);
  if (error) throw new Error(`toewijzen: ${error.message}`);
  return keuze;
}
