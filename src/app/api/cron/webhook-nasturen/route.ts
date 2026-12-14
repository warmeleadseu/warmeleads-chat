import { NextRequest, NextResponse } from 'next/server';
import { verifyCronAuth } from '@/lib/cronAuth';
import { createServerClient } from '@/lib/supabase';
import { logAudit } from '@/lib/audit';
import { nlMoment } from '@/lib/afspraakResultaten';
import { getOutboundWebhookConfig, isBranchAllowed, isOutboundWebhookSyncReady } from '@/lib/integrations/outboundWebhook/integrationRepo';
import { syncAssignmentToOutboundWebhook } from '@/lib/integrations/outboundWebhook/syncAssignment';
import { lopendNasturen, portieNu, vandaagVerstuurd } from '@/lib/integrations/outboundWebhook/nasturen';
import { OUTBOUND_WEBHOOK_PROVIDER, type OutboundWebhookSettings } from '@/lib/integrations/outboundWebhook/types';

/**
 * Elk uur: per webhookkoppeling met een lopende nasturen-instelling een
 * portie uit de achterstand doorsturen, oudste eerst, zodat er per dag
 * `per_dag` gelijkmatig verspreid tussen 09:00 en 20:00 doorgaan (zie
 * src/lib/integrations/outboundWebhook/nasturen.ts). Als alles is verstuurd,
 * wordt de instelling afgesloten.
 */
export const maxDuration = 300;

const PAUZE_MS = 150;
const slaap = (ms: number) => new Promise(r => setTimeout(r, ms));

type Rij = { id: string; lead_id: string; assigned_at: string; source: string | null; leads: { branch: string | null; bron: string | null } | { branch: string | null; bron: string | null }[] | null };

export async function GET(request: NextRequest) {
  const cronError = verifyCronAuth(request);
  if (cronError) return cronError;

  const supabase = createServerClient();
  const { datum: vandaag, uur } = nlMoment(new Date());
  const { data: koppelingen, error } = await supabase
    .from('customer_integrations')
    .select('customer_id, settings')
    .eq('provider', OUTBOUND_WEBHOOK_PROVIDER);
  if (error) return NextResponse.json({ error: error.message }, { status: 500 });

  const resultaat: Record<string, unknown>[] = [];
  for (const k of koppelingen ?? []) {
    const settings = (k.settings ?? {}) as OutboundWebhookSettings;
    const n = lopendNasturen(settings);
    const portie = n ? portieNu(n, vandaag, uur) : 0;
    if (!n || portie === 0) continue;
    const config = await getOutboundWebhookConfig(supabase, k.customer_id as string);
    if (!isOutboundWebhookSyncReady(config)) continue;

    /* De achterstand, oudste eerst, zonder wat al met succes is verstuurd. */
    const { data: rijen, error: e } = await supabase
      .from('lead_assignments')
      .select('id, lead_id, assigned_at, source, leads!inner(branch, bron)')
      .eq('customer_id', k.customer_id)
      .neq('source', 'mirror')
      .lt('assigned_at', n.tot)
      .order('assigned_at', { ascending: true })
      .limit(2000);
    if (e) { resultaat.push({ customer_id: k.customer_id, fout: e.message }); continue; }
    const kandidaten = ((rijen ?? []) as unknown as Rij[]).filter(r => {
      const lead = Array.isArray(r.leads) ? r.leads[0] : r.leads;
      return r.source !== 'demo' && lead?.bron !== 'demo' && isBranchAllowed(config.settings, lead?.branch ?? null);
    });
    const verstuurd = new Set<string>();
    for (let i = 0; i < kandidaten.length; i += 200) {
      const { data: logs } = await supabase
        .from('integration_sync_log')
        .select('assignment_id')
        .eq('provider', OUTBOUND_WEBHOOK_PROVIDER)
        .in('status', ['success', 'failed', 'pending'])
        .in('assignment_id', kandidaten.slice(i, i + 200).map(r => r.id));
      for (const l of logs ?? []) verstuurd.add(l.assignment_id as string);
    }
    /* Ook mislukte of hangende pogingen tellen als "aan de beurt geweest": die pakt de herhaalronde op. */
    const open = kandidaten.filter(r => !verstuurd.has(r.id));
    const nu = open.slice(0, portie);

    let gelukt = 0;
    for (const r of nu) {
      if (gelukt > 0) await slaap(PAUZE_MS);
      try {
        await syncAssignmentToOutboundWebhook({ customerId: k.customer_id as string, leadId: r.lead_id, assignmentId: r.id });
        gelukt++;
      } catch {
        /* Gelogd als mislukt; de herhaalronde probeert het opnieuw. */
      }
    }

    const over = open.length - nu.length;
    const nieuw = { ...n, laatste_dag: vandaag, vandaag_verstuurd: vandaagVerstuurd(n, vandaag) + nu.length, ...(over === 0 ? { klaar_op: new Date().toISOString() } : {}) };
    await supabase
      .from('customer_integrations')
      .update({ settings: { ...settings, nasturen: nieuw }, updated_at: new Date().toISOString() })
      .eq('customer_id', k.customer_id)
      .eq('provider', OUTBOUND_WEBHOOK_PROVIDER);
    await logAudit({
      adminName: 'Systeem (webhook nasturen)',
      action: 'webhook_nasturen',
      entityType: 'customer',
      entityId: k.customer_id as string,
      details: { dag: vandaag, uur, geprobeerd: nu.length, gelukt, nog_over: over },
    });
    resultaat.push({ customer_id: k.customer_id, geprobeerd: nu.length, gelukt, nog_over: over });
  }
  return NextResponse.json({ ok: true, dag: vandaag, resultaat });
}
