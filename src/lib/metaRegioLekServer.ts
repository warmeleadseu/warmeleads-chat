import type { SupabaseClient } from '@supabase/supabase-js';
import { getMetaCredentials, META_GRAPH_URL, normalizeAdAccountId } from './meta';
import { resolveCity } from './pdok';
import {
  beoordeelCampagne,
  heeftGebied,
  leegDoelgebied,
  LEK_VENSTER_DAGEN,
  voegTargetingToe,
  type CampagneLek,
  type LekLead,
  type MetaGeoLocatie,
} from './metaRegioLek';

/**
 * Serverkant van de regiolek-controle (zie metaRegioLek.ts): haalt in één
 * keer de targeting van alle actieve advertentiesets bij Meta op en toetst
 * de leads van de afgelopen week per campagne.
 *
 * Het resultaat blijft een uur per serverinstantie bewaard, zodat de pop-up
 * in de admin niet bij elke pagina Meta aanroept.
 */

type AdSet = {
  campaign_id?: string;
  effective_status?: string;
  targeting?: { geo_locations?: MetaGeoLocatie; excluded_geo_locations?: MetaGeoLocatie };
};

export type RegioLekUitslag = {
  berekend_op: string;
  venster_dagen: number;
  lekken: CampagneLek[];
  /** Alle beoordeelde campagnes, ook zonder lek (voor wie wil kijken). */
  gecontroleerd: number;
  fout?: string;
};

const BEWAAR_MS = 60 * 60 * 1000;
let bewaard: { op: number; uitslag: RegioLekUitslag } | null = null;
const plaatsCache = new Map<string, { lat: number; lng: number } | null>();

async function haalActieveAdSets(): Promise<AdSet[]> {
  const creds = await getMetaCredentials();
  if (!creds) throw new Error('Meta-koppeling niet ingesteld');
  const filter = encodeURIComponent(JSON.stringify([{ field: 'effective_status', operator: 'IN', value: ['ACTIVE'] }]));
  let url: string | null =
    `${META_GRAPH_URL}/${normalizeAdAccountId(creds.adAccountId)}/adsets?fields=campaign_id,effective_status,targeting&filtering=${filter}&limit=200&access_token=${encodeURIComponent(creds.accessToken)}`;
  const uit: AdSet[] = [];
  for (let pagina = 0; url && pagina < 20; pagina++) {
    const res: Response = await fetch(url, { signal: AbortSignal.timeout(20_000) });
    const json = (await res.json().catch(() => ({}))) as { data?: AdSet[]; paging?: { next?: string }; error?: { message?: string } };
    if (!res.ok || json.error) throw new Error(`Meta: ${json.error?.message || `HTTP ${res.status}`}`);
    uit.push(...(json.data ?? []));
    url = json.paging?.next ?? null;
  }
  return uit;
}

async function zetPlaatsenOpKaart(adsets: AdSet[]): Promise<void> {
  const nodig = new Set<string>();
  for (const a of adsets) {
    for (const c of a.targeting?.geo_locations?.cities ?? []) {
      if (c.name) nodig.add(`${c.country ?? 'NL'}|${c.name}`);
    }
  }
  for (const k of [...nodig].filter(k => !plaatsCache.has(k)).slice(0, 40)) {
    const [land, naam] = k.split('|');
    const r = await resolveCity(naam, land === 'BE' ? 'BE' : 'NL').catch(() => null);
    plaatsCache.set(k, r ? { lat: r.lat, lng: r.lng } : null);
  }
}

export async function berekenRegioLek(supabase: SupabaseClient, opnieuw = false): Promise<RegioLekUitslag> {
  if (!opnieuw && bewaard && Date.now() - bewaard.op < BEWAAR_MS) return bewaard.uitslag;

  const adsets = await haalActieveAdSets();
  await zetPlaatsenOpKaart(adsets);
  const coord = (naam: string, land: string) => plaatsCache.get(`${land}|${naam}`) ?? null;

  const gebieden = new Map<string, ReturnType<typeof leegDoelgebied>>();
  for (const a of adsets) {
    if (!a.campaign_id) continue;
    const d = gebieden.get(a.campaign_id) ?? leegDoelgebied();
    voegTargetingToe(d, a.targeting?.geo_locations, a.targeting?.excluded_geo_locations, coord);
    gebieden.set(a.campaign_id, d);
  }
  const ids = [...gebieden.keys()].filter(id => heeftGebied(gebieden.get(id)!));

  const vanaf = new Date(Date.now() - LEK_VENSTER_DAGEN * 86_400_000).toISOString();
  const perCampagne = new Map<string, LekLead[]>();
  for (let i = 0; i < ids.length; i += 50) {
    for (let p = 0; p < 20; p++) {
      const { data, error } = await supabase
        .from('leads')
        .select('meta_campaign_id, land, provincie, postcode, lat, lng')
        .in('meta_campaign_id', ids.slice(i, i + 50))
        .gte('created_at', vanaf)
        .neq('bron', 'demo')
        .order('id')
        .range(p * 1000, p * 1000 + 999);
      if (error) throw new Error(`leads: ${error.message}`);
      for (const r of data ?? []) {
        const l = perCampagne.get(r.meta_campaign_id as string) ?? [];
        l.push(r as unknown as LekLead);
        perCampagne.set(r.meta_campaign_id as string, l);
      }
      if (!data || data.length < 1000) break;
    }
  }

  const { data: namen } = await supabase
    .from('meta_ad_spend')
    .select('campaign_id, campaign_name, date')
    .in('campaign_id', ids.length ? ids : ['-'])
    .order('date', { ascending: false })
    .limit(5000);
  const naamVan = new Map<string, string>();
  for (const r of namen ?? []) if (!naamVan.has(r.campaign_id as string)) naamVan.set(r.campaign_id as string, r.campaign_name as string);

  const beoordeeld = ids
    .filter(id => (perCampagne.get(id)?.length ?? 0) > 0)
    .map(id => beoordeelCampagne(id, naamVan.get(id) ?? `Campagne ${id}`, perCampagne.get(id)!, gebieden.get(id)!));

  const uitslag: RegioLekUitslag = {
    berekend_op: new Date().toISOString(),
    venster_dagen: LEK_VENSTER_DAGEN,
    lekken: beoordeeld.filter(c => c.lekt).sort((a, b) => b.buiten - a.buiten),
    gecontroleerd: beoordeeld.length,
  };
  bewaard = { op: Date.now(), uitslag };
  return uitslag;
}
