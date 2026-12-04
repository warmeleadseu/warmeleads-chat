import { NextRequest, NextResponse } from 'next/server';
import { verifyAdmin, unauthorized } from '@/lib/adminAuth';
import { createServerClient } from '@/lib/supabase';
import { isGeldigNavPad, leesNavTellingenDb, verhoogNavTelling } from '@/lib/navGebruik';

/**
 * Gezamenlijke telling van geopende menu-onderdelen, voor de volgorde van
 * het admin-menu. GET geeft de tellingen; POST { href } telt één bezoek.
 * Elke ingelogde admin, AM of superadmin.
 */

export async function GET(request: NextRequest) {
  const admin = await verifyAdmin(request);
  if (!admin) return unauthorized();
  const { tellingen } = await leesNavTellingenDb(createServerClient());
  return NextResponse.json({ tellingen }, { headers: { 'Cache-Control': 'no-store' } });
}

export async function POST(request: NextRequest) {
  const admin = await verifyAdmin(request);
  if (!admin) return unauthorized();
  let body: { href?: unknown };
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Ongeldige invoer' }, { status: 400 });
  }
  if (!isGeldigNavPad(body.href)) return NextResponse.json({ error: 'Ongeldig pad' }, { status: 400 });
  const ok = await verhoogNavTelling(createServerClient(), body.href);
  return NextResponse.json({ ok });
}
