import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase';
import { rateLimitShared, getClientIp } from '@/lib/rateLimit';
import { controleerBevestigToken, keuzeDagen, leesMoment, leesNieuwNummer } from '@/lib/leadbevestiging';
import { publiekeStand, verwerkReactie } from '@/lib/leadbevestigingServer';

/**
 * Publieke route voor de aanvrager: zijn nummer bevestigen of verbeteren en
 * een belmoment kiezen. Geen sessie, alleen het token uit de mail. Er staat
 * hier niets wat de aanvrager niet al weet: zijn voornaam, zijn eigen nummer
 * en de bedrijven die we in de mail noemden.
 */

export const dynamic = 'force-dynamic';

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function geldig(id: string, request: NextRequest): boolean {
  return UUID.test(id) && controleerBevestigToken(id, request.nextUrl.searchParams.get('t'));
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!geldig(id, request)) return NextResponse.json({ error: 'Deze link werkt niet' }, { status: 404 });
  const stand = await publiekeStand(createServerClient(), id);
  if (!stand) return NextResponse.json({ error: 'Deze link werkt niet meer' }, { status: 404 });
  return NextResponse.json({ stand, dagen: keuzeDagen() });
}

export async function POST(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const rl = await rateLimitShared(`bevestig:${getClientIp(request)}`, 'bevestig', 20, 10 * 60_000);
  if (rl.limited) return rl.response!;
  if (!geldig(id, request)) return NextResponse.json({ error: 'Deze link werkt niet' }, { status: 404 });

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const supabase = createServerClient();

  let uitkomst: Awaited<ReturnType<typeof verwerkReactie>>;
  if (body.actie === 'ja') {
    uitkomst = await verwerkReactie(supabase, id, { soort: 'ja' });
  } else if (body.actie === 'nummer') {
    const n = leesNieuwNummer(body.nummer);
    if (!n.ok) return NextResponse.json({ error: n.fout }, { status: 400 });
    uitkomst = await verwerkReactie(supabase, id, { soort: 'nummer', nummer: n.nummer });
  } else if (body.actie === 'moment') {
    const m = leesMoment(body.datum, body.dagdeel);
    if (!m.ok) return NextResponse.json({ error: m.fout }, { status: 400 });
    uitkomst = await verwerkReactie(supabase, id, { soort: 'moment', iso: m.iso, tekst: m.tekst });
  } else {
    return NextResponse.json({ error: 'Onbekende keuze' }, { status: 400 });
  }

  if (!uitkomst.ok) return NextResponse.json({ error: uitkomst.fout }, { status: uitkomst.status });
  return NextResponse.json({ ok: true, stand: uitkomst.stand });
}
