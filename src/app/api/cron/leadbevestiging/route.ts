import { NextRequest, NextResponse } from 'next/server';
import { verifyCronAuth } from '@/lib/cronAuth';
import { createServerClient } from '@/lib/supabase';
import { neemCronSlot, geefCronSlotTerug } from '@/lib/cronSlot';
import { verstuurBevestigingen } from '@/lib/leadbevestigingServer';

/**
 * Elke 5 minuten: bevestigingsmails aan aanvragers van leads die net bij een
 * klant met leadbevestiging zijn binnengekomen. Zie src/lib/leadbevestiging.ts.
 */
export const maxDuration = 60;

const SLOT = 'cron:leadbevestiging';

export async function GET(request: NextRequest) {
  const cronError = verifyCronAuth(request);
  if (cronError) return cronError;

  const supabase = createServerClient();
  if (!(await neemCronSlot(supabase, SLOT, 4, { bijFout: 'stoppen' }))) {
    return NextResponse.json({ ok: true, overgeslagen: 'vorige ronde loopt nog' });
  }
  try {
    const r = await verstuurBevestigingen(supabase, { max: 40, tijdBudgetMs: 45_000 });
    if (r.bekeken > 0) console.info('[cron/leadbevestiging]', r);
    return NextResponse.json({ ok: true, ...r });
  } catch (err) {
    console.error('[cron/leadbevestiging] mislukt:', err instanceof Error ? err.message : err);
    return NextResponse.json({ ok: false, error: 'Bevestigingen versturen mislukt' }, { status: 500 });
  } finally {
    await geefCronSlotTerug(supabase, SLOT);
  }
}
