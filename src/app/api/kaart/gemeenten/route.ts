import { NextResponse } from 'next/server';
import { serverKaartBestand } from '@/lib/gebied/kaartDataServer';

/**
 * Gemeentegrenzen NL + BE voor de tekenkaart (admin en klantportaal). Open
 * data (CBS/PDOK, Statbel), dus zonder inlog; lang cachebaar omdat het
 * bestand alleen bij een deploy verandert.
 */
export const dynamic = 'force-static';

export function GET() {
  return NextResponse.json(serverKaartBestand(), {
    headers: { 'Cache-Control': 'public, max-age=86400, s-maxage=604800, stale-while-revalidate=86400' },
  });
}
