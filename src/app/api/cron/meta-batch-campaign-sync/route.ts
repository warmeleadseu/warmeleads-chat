import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase';
import { reconcileMetaCampaignsForCron } from '@/lib/metaBatchCampaignSync';
import { verifyCronAuth } from '@/lib/cronAuth';
import { controleerKillswitches } from '@/lib/onderzoekKillswitch';

/**
 * Elke 15 min: zet Meta-campagnes op ACTIVE/PAUSED volgens **actieve** batches
 * (voltooide batches met oude koppelingen worden genegeerd).
 */
export async function GET(request: NextRequest) {
  const cronError = verifyCronAuth(request);
  if (cronError) return cronError;

  const supabase = createServerClient();
  /* Vangnet: onderzoeksbatches die hun stopaantal haalden zonder dat de killswitch afging. */
  const killswitch = await controleerKillswitches(supabase);
  const result = await reconcileMetaCampaignsForCron(supabase, 80);

  return NextResponse.json({
    ok: result.errors.length === 0 && killswitch.fouten.length === 0,
    processed: result.processed,
    errors: [...result.errors, ...killswitch.fouten],
    killswitch: killswitch.afgegaan,
    timestamp: new Date().toISOString(),
  });
}
