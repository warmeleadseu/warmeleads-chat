import { NextRequest, NextResponse } from 'next/server';
import { verifyAdmin, unauthorized, forbidden } from '@/lib/adminAuth';
import { createServerClient } from '@/lib/supabase';
import { adminCanAccessCustomer } from '@/lib/permissions';
import { leesBron, stelSamenRuw } from '@/lib/gebied/bron';
import { serverKaart } from '@/lib/gebied/kaartDataServer';
import { vereenvoudigMulti } from '@/lib/gebied/geometrie';
import { klantGebiedVlak, metaVoorstelVoor } from '@/lib/gebied/metaVoorstelServer';

/**
 * Hoe zet je het klantgebied het nauwkeurigst in Meta? Zie src/lib/gebied/metaVoorstel.ts.
 *
 * GET  ?customer_id=        voor de actieve gebieden van de klant (getekend, provincies, cirkels)
 * POST { customer_id, bron } voor een tekening die nog niet is opgeslagen
 */

export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const admin = await verifyAdmin(request);
  if (!admin) return unauthorized();
  const customerId = request.nextUrl.searchParams.get('customer_id');
  if (!customerId) return NextResponse.json({ error: 'customer_id ontbreekt' }, { status: 400 });
  if (!(await adminCanAccessCustomer(admin, customerId))) return forbidden();

  const supabase = createServerClient();
  const { data: doelen, error } = await supabase.from('customer_targets').select('*').eq('customer_id', customerId).eq('is_active', true);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });
  const doel = klantGebiedVlak(doelen ?? []);
  if (doel.length === 0) return NextResponse.json({ error: 'Deze klant heeft nog geen actief doelgebied' }, { status: 400 });
  try {
    return NextResponse.json(await metaVoorstelVoor(supabase, doel));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

export async function POST(request: NextRequest) {
  const admin = await verifyAdmin(request);
  if (!admin) return unauthorized();
  const body = await request.json().catch(() => null) as { customer_id?: string; bron?: unknown } | null;
  const customerId = body?.customer_id ? String(body.customer_id) : null;
  if (!customerId) return NextResponse.json({ error: 'customer_id ontbreekt' }, { status: 400 });
  if (!(await adminCanAccessCustomer(admin, customerId))) return forbidden();
  const bron = leesBron(body?.bron);
  if (typeof bron === 'string') return NextResponse.json({ error: bron }, { status: 400 });
  const doel = vereenvoudigMulti(stelSamenRuw(bron, serverKaart()), 0.0015);
  if (doel.length === 0) return NextResponse.json({ error: 'Het gebied is leeg' }, { status: 400 });
  try {
    return NextResponse.json(await metaVoorstelVoor(createServerClient(), doel));
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}
