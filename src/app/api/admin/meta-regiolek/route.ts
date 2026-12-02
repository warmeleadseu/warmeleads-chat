import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/lib/adminAuth';
import { createServerClient } from '@/lib/supabase';
import { berekenRegioLek } from '@/lib/metaRegioLekServer';

/**
 * Meta-campagnes die de afgelopen week veel leads van buiten hun doelgebied
 * kregen (zie src/lib/metaRegioLek.ts). Voor de pop-up in de admin; alleen
 * superadmin. ?opnieuw=1 rekent direct opnieuw in plaats van het laatste uur.
 */

export const dynamic = 'force-dynamic';
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const { error: geenToegang } = await requireSuperAdmin(request);
  if (geenToegang) return geenToegang;
  try {
    const uitslag = await berekenRegioLek(createServerClient(), request.nextUrl.searchParams.get('opnieuw') === '1');
    return NextResponse.json(uitslag, { headers: { 'Cache-Control': 'no-store' } });
  } catch (e) {
    console.error('[admin/meta-regiolek]', e);
    return NextResponse.json({ lekken: [], gecontroleerd: 0, fout: (e as Error).message }, { status: 200 });
  }
}
