import { NextRequest, NextResponse } from 'next/server';
import { verifyAdmin, unauthorized, forbidden } from '@/lib/adminAuth';
import { logAudit } from '@/lib/audit';
import { leesMarge, STANDAARD_STRAAL_MARGE_KM } from '@/lib/provincieDoelMarge';
import { createServerClient } from '@/lib/supabase';
import { adminCanAccessCustomer, getCustomerScope } from '@/lib/permissions';
import { distributeUnassignedLeads } from '@/lib/distribution';
import { resolveCity } from '@/lib/pdok';
import {
  formatProvinceTargetLabel,
  normalizeProvinceTargetTokens,
  type ProvinceLand,
} from '@/lib/provinceTargetMatch';

async function provinceTokensForCustomer(
  supabase: ReturnType<typeof createServerClient>,
  customerId: string,
  provinces: string[],
): Promise<string[]> {
  const { data: customer } = await supabase
    .from('customers')
    .select('country')
    .eq('id', customerId)
    .single();
  const defaultLand: ProvinceLand = customer?.country === 'BE' ? 'BE' : 'NL';
  return normalizeProvinceTargetTokens(provinces, defaultLand);
}

const KNOWN_PRESETS = ['Heel Nederland', 'Heel België'];

/** Normaliseer een binnenkomende `country`-waarde naar 'NL' | 'BE' | null. */
function sanitizeCountry(raw: unknown): 'NL' | 'BE' | null {
  if (raw === null || raw === undefined || raw === '') return null;
  const v = String(raw).trim().toUpperCase();
  return v === 'NL' || v === 'BE' ? v : null;
}

/**
 * Default land-restrictie afleiden voor radius-targets:
 *   "Heel Nederland" → 'NL'
 *   "Heel België"    → 'BE'
 *   andere labels    → null (bewust over de grens — radius rond Eindhoven
 *                       mag bv. ook BE-leads pakken).
 */
function deriveRadiusCountryDefault(label: string): 'NL' | 'BE' | null {
  const lower = (label || '').toLowerCase();
  if (/(heel\s+nederland|hele\s+nederland|geheel\s+nederland|heel\s+nl\b)/.test(lower)) return 'NL';
  if (/(heel\s+belg|hele\s+belg|geheel\s+belg|heel\s+be\b)/.test(lower)) return 'BE';
  return null;
}

/**
 * Default land-restrictie afleiden voor province-targets:
 *   alle provs `NL:` → 'NL'
 *   alle provs `BE:` → 'BE'
 *   gemengd          → null
 */
function deriveProvinceCountryDefault(tokens: string[]): 'NL' | 'BE' | null {
  if (!tokens.length) return null;
  const lands = new Set(tokens.map(t => (t.startsWith('NL:') ? 'NL' : t.startsWith('BE:') ? 'BE' : '?')));
  if (lands.size === 1 && lands.has('NL')) return 'NL';
  if (lands.size === 1 && lands.has('BE')) return 'BE';
  return null;
}

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLng = (lng2 - lng1) * Math.PI / 180;
  const a =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLng / 2) ** 2;
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

async function verifyAndResolveCoords(
  label: string,
  clientLat: number,
  clientLng: number
): Promise<{ lat: number; lng: number; resolvedLabel: string }> {
  if (KNOWN_PRESETS.includes(label)) {
    return { lat: clientLat, lng: clientLng, resolvedLabel: label };
  }

  const resolved = await resolveCity(label);
  if (!resolved) {
    return { lat: clientLat, lng: clientLng, resolvedLabel: label };
  }

  const drift = haversineKm(clientLat, clientLng, resolved.lat, resolved.lng);
  if (drift > 5) {
    return { lat: resolved.lat, lng: resolved.lng, resolvedLabel: resolved.naam };
  }

  return { lat: clientLat, lng: clientLng, resolvedLabel: label };
}

/** Klantgebied gewijzigd: vastleggen wie wat deed (zie ook batch-targets). */
function logKlantGebied(
  admin: { id: string; name?: string | null },
  actie: 'klant_target_toegevoegd' | 'klant_target_gewijzigd' | 'klant_target_verwijderd',
  customerId: string,
  details: Record<string, unknown>,
): void {
  void logAudit({ adminId: admin.id, adminName: admin.name ?? null, action: actie, entityType: 'customer', entityId: customerId, details });
}

export async function GET(request: NextRequest) {
  const admin = await verifyAdmin(request);
  if (!admin) return unauthorized();

  const supabase = createServerClient();
  const customerId = request.nextUrl.searchParams.get('customer_id');

  let query = supabase.from('customer_targets').select('*').order('created_at', { ascending: false });

  // AM-scoping: een accountmanager mag alleen targets van eigen klanten zien.
  if (customerId) {
    if (!(await adminCanAccessCustomer(admin, customerId))) return forbidden();
    query = query.eq('customer_id', customerId);
  } else if (admin.role === 'accountmanager') {
    const scope = await getCustomerScope(admin);
    query = query.in('customer_id', scope.scoped ? scope.customerIds : []);
  }

  const { data, error } = await query;
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  return NextResponse.json(data);
}

export async function POST(request: NextRequest) {
  const admin = await verifyAdmin(request);
  if (!admin) return unauthorized();

  const supabase = createServerClient();
  const body = await request.json();

  const { customer_id, label, target_type, lat, lng, radius_km, provinces } = body;
  if (!customer_id || !label) {
    return NextResponse.json({ error: 'Vereiste velden ontbreken' }, { status: 400 });
  }

  // AM-scoping: alleen targets voor eigen klanten aanmaken.
  if (!(await adminCanAccessCustomer(admin, customer_id))) return forbidden();

  const type = target_type || 'radius';
  const explicitCountry = 'country' in body ? sanitizeCountry((body as { country?: unknown }).country) : undefined;

  if (type === 'province') {
    if (!Array.isArray(provinces) || provinces.length === 0) {
      return NextResponse.json({ error: 'Selecteer minimaal 1 provincie' }, { status: 400 });
    }
    const normalized = await provinceTokensForCustomer(supabase, customer_id, provinces);
    if (normalized.length === 0) {
      return NextResponse.json({ error: 'Selecteer minimaal 1 provincie' }, { status: 400 });
    }
    const resolvedLabel =
      label && String(label).trim()
        ? String(label).trim()
        : normalized.map(formatProvinceTargetLabel).join(', ');
    const country = explicitCountry !== undefined ? explicitCountry : deriveProvinceCountryDefault(normalized);
    const { data, error } = await supabase
      .from('customer_targets')
      .insert({
        customer_id,
        label: resolvedLabel,
        target_type: 'province',
        provinces: normalized,
        lat: null,
        lng: null,
        radius_km: 0,
        country,
      })
      .select()
      .single();
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    logKlantGebied(admin, 'klant_target_toegevoegd', customer_id, { target_id: data.id, label: data.label, target_type: 'province', provinces: data.provinces });
    try { distributeUnassignedLeads(); } catch { /* non-blocking */ }
    return NextResponse.json(data, { status: 201 });
  }

  if (lat == null || lng == null) {
    return NextResponse.json({ error: 'Lat/lng is verplicht voor radius-targets' }, { status: 400 });
  }

  const verified = await verifyAndResolveCoords(label, lat, lng);
  const country = explicitCountry !== undefined ? explicitCountry : deriveRadiusCountryDefault(verified.resolvedLabel);

  const { data, error } = await supabase
    .from('customer_targets')
    .insert({
      customer_id,
      label: verified.resolvedLabel,
      target_type: 'radius',
      lat: verified.lat,
      lng: verified.lng,
      radius_km: radius_km || 25,
      /* Elk nieuw cirkeldoel krijgt de standaardmarge, apart van de straal. */
      marge_km: leesMarge((body as { marge_km?: unknown }).marge_km) ?? STANDAARD_STRAAL_MARGE_KM,
      country,
    })
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  logKlantGebied(admin, 'klant_target_toegevoegd', customer_id, { target_id: data.id, label: data.label, target_type: 'radius', radius_km: data.radius_km });
  try { distributeUnassignedLeads(); } catch { /* non-blocking */ }

  return NextResponse.json(data, { status: 201 });
}

export async function PUT(request: NextRequest) {
  const admin = await verifyAdmin(request);
  if (!admin) return unauthorized();

  const supabase = createServerClient();
  const body = await request.json();
  const { id, ...updates } = body;

  if (!id) return NextResponse.json({ error: 'ID ontbreekt' }, { status: 400 });

  // AM-scoping: verifieer dat dit target bij een eigen klant hoort.
  {
    const { data: owner } = await supabase
      .from('customer_targets')
      .select('customer_id')
      .eq('id', id)
      .maybeSingle<{ customer_id: string }>();
    if (!owner) return NextResponse.json({ error: 'Target niet gevonden' }, { status: 404 });
    if (!(await adminCanAccessCustomer(admin, owner.customer_id))) return forbidden();
  }

  /* Een getekend gebied gaat alleen via /api/admin/targets/gebied (die stelt het op de server samen). */
  delete updates.geometrie;
  delete updates.gebied_bron;
  delete updates.target_type;
  delete updates.customer_id;

  if ('country' in updates) {
    updates.country = sanitizeCountry(updates.country);
  }

  if ('marge_km' in updates) {
    const m = leesMarge(updates.marge_km);
    if (m === null) return NextResponse.json({ error: 'Marge moet tussen 0 en 100 km liggen' }, { status: 400 });
    updates.marge_km = m;
  }

  if ('provinces' in updates && Array.isArray(updates.provinces)) {
    const { data: existing } = await supabase
      .from('customer_targets')
      .select('customer_id')
      .eq('id', id)
      .single();
    if (existing?.customer_id) {
      updates.provinces = await provinceTokensForCustomer(
        supabase,
        existing.customer_id,
        updates.provinces as string[],
      );
    }
  }

  if ('label' in updates && 'lat' in updates && 'lng' in updates) {
    const verified = await verifyAndResolveCoords(updates.label, updates.lat, updates.lng);
    updates.label = verified.resolvedLabel;
    updates.lat = verified.lat;
    updates.lng = verified.lng;
  } else if ('label' in updates && !('lat' in updates)) {
    const { data: existing } = await supabase
      .from('customer_targets')
      .select('target_type, lat, lng')
      .eq('id', id)
      .single();
    if (existing && (existing.target_type || 'radius') === 'radius' && existing.lat != null) {
      const verified = await verifyAndResolveCoords(updates.label, existing.lat, existing.lng);
      updates.label = verified.resolvedLabel;
      updates.lat = verified.lat;
      updates.lng = verified.lng;
    }
  }

  const { data, error } = await supabase
    .from('customer_targets')
    .update(updates)
    .eq('id', id)
    .select()
    .single();

  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  logKlantGebied(admin, 'klant_target_gewijzigd', data.customer_id, { target_id: id, label: data.label, wijzigingen: updates });
  const geoFieldChanged = 'lat' in updates || 'lng' in updates || 'radius_km' in updates || 'marge_km' in updates || 'provinces' in updates || 'is_active' in updates;
  if (geoFieldChanged) {
    try { distributeUnassignedLeads(); } catch { /* non-blocking */ }
  }

  return NextResponse.json(data);
}

export async function DELETE(request: NextRequest) {
  const admin = await verifyAdmin(request);
  if (!admin) return unauthorized();

  const supabase = createServerClient();
  const id = request.nextUrl.searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'ID ontbreekt' }, { status: 400 });

  // AM-scoping: verifieer dat dit target bij een eigen klant hoort.
  {
    const { data: owner } = await supabase
      .from('customer_targets')
      .select('customer_id')
      .eq('id', id)
      .maybeSingle<{ customer_id: string }>();
    if (!owner) return NextResponse.json({ error: 'Target niet gevonden' }, { status: 404 });
    if (!(await adminCanAccessCustomer(admin, owner.customer_id))) return forbidden();
  }

  const { data: oud } = await supabase.from('customer_targets').select('customer_id, label, target_type, radius_km, provinces').eq('id', id).maybeSingle();
  const { error } = await supabase.from('customer_targets').delete().eq('id', id);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (oud) logKlantGebied(admin, 'klant_target_verwijderd', oud.customer_id as string, { target_id: id, label: oud.label, target_type: oud.target_type, radius_km: oud.radius_km, provinces: oud.provinces });

  return NextResponse.json({ ok: true });
}
