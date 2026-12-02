import { NextRequest, NextResponse } from 'next/server';
import { verifyAdmin, unauthorized, forbidden } from '@/lib/adminAuth';
import { logAudit } from '@/lib/audit';
import { createServerClient } from '@/lib/supabase';
import { adminCanAccessCustomer } from '@/lib/permissions';
import { distributeUnassignedLeads } from '@/lib/distribution';
import { leesMarge } from '@/lib/provincieDoelMarge';
import { leesBron, stelSamen } from '@/lib/gebied/bron';
import { serverKaart } from '@/lib/gebied/kaartDataServer';
import { GEBIED_TYPE } from '@/lib/gebied/gebiedMatch';

/**
 * Het getekende doelgebied van een klant (target_type 'gebied').
 *
 * Een klant heeft hoogstens één getekend gebied. Kies je in de klantkaart voor
 * de methode "Tekenen", dan bepaalt de tekening: de andere actieve gebieden
 * (cirkels, provincies) gaan uit en worden onthouden, zodat ze bij terugzetten
 * naar "Provincies & cirkels" weer aangaan.
 *
 * GET    ?customer_id=   het gebied (ook als het uit staat) + of de migratie er is
 * PUT    { customer_id, bron, marge_km?, label? }   opslaan (server stelt opnieuw samen)
 * DELETE ?customer_id=   terug naar provincies & cirkels (gebied uit, oude gebieden weer aan)
 */

type Rij = {
  id: string;
  customer_id: string;
  label: string | null;
  target_type: string | null;
  is_active: boolean | null;
  marge_km: number | null;
  geometrie?: unknown;
  gebied_bron?: unknown;
  created_at?: string;
};

type OpgeslagenBron = { versie: 1; erbij: unknown[]; eraf: unknown[]; uitgezet?: string[]; oppervlakte_km2?: number; gemeenten?: number };

const MIGRATIE_MELDING = 'Getekende gebieden zijn nog niet beschikbaar: migratie 206 moet eerst worden uitgevoerd.';

function migratieOntbreekt(err: { message?: string; code?: string } | null | undefined): boolean {
  const m = err?.message ?? '';
  return /geometrie|gebied_bron/.test(m) && /(does not exist|schema cache|column)/i.test(m)
    || /customer_targets_target_type_check/.test(m);
}

async function toegang(request: NextRequest, customerId: string | null) {
  const admin = await verifyAdmin(request);
  if (!admin) return { admin: null, fout: unauthorized() };
  if (!customerId) return { admin: null, fout: NextResponse.json({ error: 'customer_id ontbreekt' }, { status: 400 }) };
  if (!(await adminCanAccessCustomer(admin, customerId))) return { admin: null, fout: forbidden() };
  return { admin, fout: null };
}

async function haalGebied(supabase: ReturnType<typeof createServerClient>, customerId: string) {
  const { data, error } = await supabase
    .from('customer_targets')
    .select('*')
    .eq('customer_id', customerId)
    .eq('target_type', GEBIED_TYPE)
    .order('created_at', { ascending: false })
    .limit(1);
  return { rij: ((data ?? [])[0] as Rij | undefined) ?? null, error };
}

export async function GET(request: NextRequest) {
  const customerId = request.nextUrl.searchParams.get('customer_id');
  const { fout } = await toegang(request, customerId);
  if (fout) return fout;
  const supabase = createServerClient();
  const { rij, error } = await haalGebied(supabase, customerId!);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  /* Bestaat de kolom geometrie nog niet, dan staat hij ook niet in de rij. */
  const { error: kolomFout } = await supabase.from('customer_targets').select('geometrie').limit(1);
  return NextResponse.json({ gebied: rij, migratie: !migratieOntbreekt(kolomFout) });
}

export async function PUT(request: NextRequest) {
  const body = await request.json().catch(() => null) as { customer_id?: string; bron?: unknown; marge_km?: unknown; label?: unknown } | null;
  const customerId = body?.customer_id ? String(body.customer_id) : null;
  const { admin, fout } = await toegang(request, customerId);
  if (fout || !admin) return fout!;

  const bron = leesBron(body?.bron);
  if (typeof bron === 'string') return NextResponse.json({ error: bron }, { status: 400 });
  const marge = body?.marge_km === undefined ? 0 : leesMarge(body.marge_km);
  if (marge === null) return NextResponse.json({ error: 'Marge moet tussen 0 en 100 km liggen' }, { status: 400 });

  const samen = stelSamen(bron, serverKaart());
  if (typeof samen === 'string') return NextResponse.json({ error: samen }, { status: 400 });

  const supabase = createServerClient();
  const { rij: bestaand, error: leesFout } = await haalGebied(supabase, customerId!);
  if (leesFout) return NextResponse.json({ error: leesFout.message }, { status: 500 });

  /* De tekening bepaalt: andere actieve gebieden uit, en onthouden welke. */
  const { data: anderen } = await supabase
    .from('customer_targets')
    .select('id, label')
    .eq('customer_id', customerId!)
    .eq('is_active', true)
    .neq('target_type', GEBIED_TYPE);
  const eerderUitgezet = ((bestaand?.gebied_bron as OpgeslagenBron | undefined)?.uitgezet ?? []).filter(id => typeof id === 'string');
  const uitgezet = [...new Set([...eerderUitgezet, ...(anderen ?? []).map(a => a.id as string)])];

  const eigenLabel = typeof body?.label === 'string' && body.label.trim() ? body.label.trim().slice(0, 200) : null;
  const opslag = {
    label: eigenLabel ?? samen.label,
    target_type: GEBIED_TYPE,
    lat: null,
    lng: null,
    radius_km: 0,
    provinces: [],
    country: null,
    marge_km: marge,
    is_active: true,
    geometrie: samen.geometrie,
    gebied_bron: { ...bron, uitgezet, oppervlakte_km2: samen.oppervlakteKm2, gemeenten: samen.gemeenten.length } satisfies OpgeslagenBron,
  };

  const res = bestaand
    ? await supabase.from('customer_targets').update(opslag).eq('id', bestaand.id).select('*').single()
    : await supabase.from('customer_targets').insert({ customer_id: customerId, ...opslag }).select('*').single();
  if (res.error) {
    if (migratieOntbreekt(res.error)) return NextResponse.json({ error: MIGRATIE_MELDING, migratie: false }, { status: 409 });
    return NextResponse.json({ error: res.error.message }, { status: 500 });
  }

  if ((anderen ?? []).length > 0) {
    await supabase.from('customer_targets').update({ is_active: false }).in('id', (anderen ?? []).map(a => a.id as string));
  }

  void logAudit({
    adminId: admin.id,
    adminName: admin.name ?? null,
    action: bestaand ? 'klant_target_gewijzigd' : 'klant_target_toegevoegd',
    entityType: 'customer',
    entityId: customerId!,
    details: {
      target_id: res.data.id,
      target_type: GEBIED_TYPE,
      label: opslag.label,
      oppervlakte_km2: samen.oppervlakteKm2,
      gemeenten: samen.gemeenten.length,
      marge_km: marge,
      uitgezet: (anderen ?? []).map(a => a.label),
    },
  });
  try { distributeUnassignedLeads(); } catch { /* niet blokkerend */ }

  return NextResponse.json({ gebied: res.data, gemeenten: samen.gemeenten, oppervlakte_km2: samen.oppervlakteKm2, uitgezet: (anderen ?? []).length });
}

export async function DELETE(request: NextRequest) {
  const customerId = request.nextUrl.searchParams.get('customer_id');
  const { admin, fout } = await toegang(request, customerId);
  if (fout || !admin) return fout!;
  const supabase = createServerClient();
  const { rij, error } = await haalGebied(supabase, customerId!);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  if (!rij) return NextResponse.json({ ok: true, heraan: 0 });

  const bron = (rij.gebied_bron ?? {}) as OpgeslagenBron;
  const terug = (bron.uitgezet ?? []).filter(id => typeof id === 'string');
  await supabase.from('customer_targets').update({ is_active: false, gebied_bron: { ...bron, uitgezet: [] } }).eq('id', rij.id);
  let heraan = 0;
  if (terug.length > 0) {
    const { data } = await supabase.from('customer_targets').update({ is_active: true }).in('id', terug).eq('customer_id', customerId!).select('id');
    heraan = data?.length ?? 0;
  }
  void logAudit({
    adminId: admin.id, adminName: admin.name ?? null, action: 'klant_target_gewijzigd', entityType: 'customer', entityId: customerId!,
    details: { target_id: rij.id, target_type: GEBIED_TYPE, label: rij.label, wijzigingen: { is_active: false }, heraan },
  });
  try { distributeUnassignedLeads(); } catch { /* niet blokkerend */ }
  return NextResponse.json({ ok: true, heraan });
}
