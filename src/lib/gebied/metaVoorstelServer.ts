import polygonClipping from 'polygon-clipping';
import type { SupabaseClient } from '@supabase/supabase-js';
import postcodeBestand from '@/data/postcodeCentra.json';
import { cirkelRing, leesGeometrie, vereenvoudigMulti, type MultiPolygoon } from './geometrie';
import { serverKaart } from './kaartDataServer';
import { maakMetaVoorstel, type HistorischeLead, type MetaVoorstel, type PostcodeCentrum } from './metaVoorstel';
import { GEBIED_TYPE } from './gebiedMatch';

const POSTCODES = (postcodeBestand as unknown as { postcodes: PostcodeCentrum[] }).postcodes;
const LEADS_DAGEN = 365;
const BEWAAR_MS = 60 * 60 * 1000;

let leadCache: { tot: number; leads: HistorischeLead[] } | null = null;

/** Leads van het afgelopen jaar (alle branches), alleen punt en postcode. Een uur bewaard. */
export async function laadHistorischeLeads(supabase: SupabaseClient): Promise<HistorischeLead[]> {
  if (leadCache && leadCache.tot > Date.now()) return leadCache.leads;
  const vanaf = new Date(Date.now() - LEADS_DAGEN * 86_400_000).toISOString();
  const uit: HistorischeLead[] = [];
  const pagina = 1000;
  for (let p = 0; p < 200; p++) {
    const { data, error } = await supabase
      .from('leads')
      .select('lat, lng, postcode, land')
      .gte('created_at', vanaf)
      .neq('bron', 'demo')
      .not('lat', 'is', null)
      .not('lng', 'is', null)
      .order('id')
      .range(p * pagina, p * pagina + pagina - 1);
    if (error) throw new Error(error.message);
    for (const l of data ?? []) {
      const lat = Number(l.lat), lng = Number(l.lng);
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) continue;
      const cijfers = String(l.postcode ?? '').replace(/\D/g, '').slice(0, 4);
      const land = String(l.land ?? 'NL').toUpperCase() === 'BE' ? 'BE' : 'NL';
      uit.push({ lat, lng, pc: cijfers.length === 4 ? `${land}:${cijfers}` : null });
    }
    if (!data || data.length < pagina) break;
  }
  leadCache = { tot: Date.now() + BEWAAR_MS, leads: uit };
  return uit;
}

type Doel = {
  target_type?: string | null;
  lat?: number | null;
  lng?: number | null;
  radius_km?: number | null;
  provinces?: string[] | null;
  geometrie?: unknown;
};

type PC = Parameters<typeof polygonClipping.union>[0];

/**
 * Het afgesproken gebied van de klant als één vlak: getekend gebied,
 * provincies en cirkels samen. Zonder marge: Meta moet op het gebied zelf
 * mikken, de marge is onze speling achteraf.
 */
export function klantGebiedVlak(doelen: Doel[]): MultiPolygoon {
  const vlakken: MultiPolygoon[] = [];
  for (const d of doelen) {
    if (d.target_type === GEBIED_TYPE) {
      const g = leesGeometrie(d.geometrie);
      if (g) vlakken.push(g);
    } else if ((d.target_type || 'radius') === 'province') {
      for (const t of d.provinces ?? []) { const v = serverKaart().provincie(t); if (v) vlakken.push(v); }
    } else if (d.lat != null && d.lng != null && Number(d.radius_km) > 0) {
      vlakken.push([[cirkelRing(d.lat, d.lng, Number(d.radius_km))]]);
    }
  }
  if (vlakken.length === 0) return [];
  let mp: MultiPolygoon;
  try {
    mp = polygonClipping.union(vlakken[0] as unknown as PC, ...(vlakken.slice(1) as unknown as PC[])) as unknown as MultiPolygoon;
  } catch {
    mp = vlakken.flat();
  }
  /* Voor het voorstel is ~150 m nauwkeurig genoeg en het rekent veel sneller. */
  return vereenvoudigMulti(mp, 0.0015);
}

export async function metaVoorstelVoor(supabase: SupabaseClient, doel: MultiPolygoon): Promise<MetaVoorstel> {
  const leads = await laadHistorischeLeads(supabase);
  return maakMetaVoorstel(doel, POSTCODES, leads);
}
