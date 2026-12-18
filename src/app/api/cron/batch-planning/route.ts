import { NextRequest, NextResponse } from 'next/server';
import { verifyCronAuth } from '@/lib/cronAuth';
import { createServerClient } from '@/lib/supabase';
import { voerPlanningenUit } from '@/lib/batchPlanningServer';

/**
 * Elke minuut: batches met een leverschema openen en sluiten (zie
 * src/lib/batchPlanning.ts). Idempotent: de gewenste stand wordt elke keer
 * opnieuw uitgerekend, dus een gemiste minuut herstelt zich vanzelf.
 */
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const cronError = verifyCronAuth(request);
  if (cronError) return cronError;
  const supabase = createServerClient();
  try {
    const r = await voerPlanningenUit(supabase);
    if (r.gepauzeerd || r.hervat || r.fouten.length) console.info('[cron/batch-planning]', r);
    return NextResponse.json({ ok: true, ...r });
  } catch (err) {
    console.error('[cron/batch-planning] mislukt:', err instanceof Error ? err.message : err);
    return NextResponse.json({ ok: false, error: 'Planning uitvoeren mislukt' }, { status: 500 });
  }
}
