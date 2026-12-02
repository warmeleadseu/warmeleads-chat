import { NextRequest, NextResponse } from 'next/server';
import { verifyAdmin, unauthorized } from '@/lib/adminAuth';
import { createServerClient } from '@/lib/supabase';

/**
 * Waar kwamen de leads van de afgelopen 90 dagen vandaan? Voor de stippen en
 * de teller op de tekenkaart. Alleen een afgerond punt (~100 m) en de
 * branche, geen persoonsgegevens. Een uur bewaard.
 */

const DAGEN = 90;
let cache: { tot: number; body: { branches: string[]; punten: [number, number, number][]; dagen: number } } | null = null;

export async function GET(request: NextRequest) {
  const admin = await verifyAdmin(request);
  if (!admin) return unauthorized();
  if (cache && cache.tot > Date.now()) return NextResponse.json(cache.body);

  const supabase = createServerClient();
  const vanaf = new Date(Date.now() - DAGEN * 86_400_000).toISOString();
  const branches: string[] = [];
  const punten: [number, number, number][] = [];
  for (let p = 0; p < 100; p++) {
    const { data, error } = await supabase
      .from('leads')
      .select('lat, lng, branch')
      .gte('created_at', vanaf)
      .neq('bron', 'demo')
      .not('lat', 'is', null)
      .not('lng', 'is', null)
      .order('id')
      .range(p * 1000, p * 1000 + 999);
    if (error) return NextResponse.json({ error: error.message }, { status: 500 });
    for (const l of data ?? []) {
      const b = String(l.branch ?? 'onbekend');
      let bi = branches.indexOf(b);
      if (bi < 0) { branches.push(b); bi = branches.length - 1; }
      punten.push([Math.round(Number(l.lat) * 1000) / 1000, Math.round(Number(l.lng) * 1000) / 1000, bi]);
    }
    if (!data || data.length < 1000) break;
  }
  const body = { branches, punten, dagen: DAGEN };
  cache = { tot: Date.now() + 60 * 60 * 1000, body };
  return NextResponse.json(body);
}
