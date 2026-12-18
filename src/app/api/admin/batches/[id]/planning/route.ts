import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase';
import { verifyAdmin, unauthorized, forbidden } from '@/lib/adminAuth';
import { logAudit } from '@/lib/audit';
import { normaliseerPlanning, planningSamenvatting, planningUitRij, toestandOp, volgendeWissel } from '@/lib/batchPlanning';
import { voerPlanningenUit } from '@/lib/batchPlanningServer';

/**
 * Leverschema van één batch (zie src/lib/batchPlanning.ts).
 *
 * GET     planning + wat hij nu doet (open/dicht, volgende wissel)
 * PUT     { actief, vensters, uitzonderingen } opslaan; meteen toepassen
 * DELETE  planning weg; een batch die de planning had gepauzeerd gaat weer open
 *
 * Alleen superadmin en admin: de planning stellen we alleen op uitdrukkelijk
 * verzoek van de klant in.
 */

function magHet(role: string) {
  return role === 'superadmin' || role === 'admin';
}

function migratieOntbreekt(err: { message?: string; code?: string } | null): boolean {
  return !!err && (err.code === '42P01' || /batch_planning/.test(err.message ?? ''));
}

async function stand(supabase: ReturnType<typeof createServerClient>, batchId: string) {
  const [{ data: rij, error }, { data: batch }] = await Promise.all([
    supabase.from('batch_planning').select('*').eq('batch_id', batchId).maybeSingle(),
    supabase.from('customer_batches').select('id, status, gepauzeerd_reden').eq('id', batchId).maybeSingle(),
  ]);
  if (error) return { error };
  const planning = planningUitRij(rij);
  const nu = new Date();
  const wissel = planning?.actief ? volgendeWissel(planning, nu) : null;
  return {
    planning,
    laatste_fout: (rij as { laatste_fout?: string | null } | null)?.laatste_fout ?? null,
    bijgewerkt_op: (rij as { updated_at?: string } | null)?.updated_at ?? null,
    nu: planning?.actief ? toestandOp(planning, nu) : null,
    volgende_wissel: wissel ? { op: wissel.op.toISOString(), naar: wissel.naar } : null,
    batch_status: batch?.status ?? null,
    gepauzeerd_reden: batch?.gepauzeerd_reden ?? null,
  };
}

export async function GET(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const admin = await verifyAdmin(request);
  if (!admin) return unauthorized();
  if (!magHet(admin.role)) return forbidden();
  const { id } = await params;
  const supabase = createServerClient();
  const s = await stand(supabase, id);
  if ('error' in s && s.error) {
    if (migratieOntbreekt(s.error)) return NextResponse.json({ error: 'Planning is nog niet beschikbaar (migratie 214).' }, { status: 503 });
    return NextResponse.json({ error: 'Planning ophalen mislukt' }, { status: 500 });
  }
  return NextResponse.json(s);
}

export async function PUT(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const admin = await verifyAdmin(request);
  if (!admin) return unauthorized();
  if (!magHet(admin.role)) return forbidden();
  const { id } = await params;
  const body = await request.json().catch(() => null);
  const { planning, fouten } = normaliseerPlanning(body);
  if (fouten.length) return NextResponse.json({ error: fouten.join(' '), fouten }, { status: 400 });

  const supabase = createServerClient();
  const { data: batch } = await supabase
    .from('customer_batches')
    .select('id, customer_id, branch, batch_kind, status')
    .eq('id', id)
    .maybeSingle();
  if (!batch) return NextResponse.json({ error: 'Batch niet gevonden' }, { status: 404 });
  if ((batch.batch_kind ?? 'leads') !== 'leads') {
    return NextResponse.json({ error: 'Een planning kan alleen op een gewone leadbatch.' }, { status: 400 });
  }

  const { data: oud } = await supabase.from('batch_planning').select('*').eq('batch_id', id).maybeSingle();
  const { error } = await supabase.from('batch_planning').upsert({
    batch_id: id,
    actief: planning.actief,
    vensters: planning.vensters,
    uitzonderingen: planning.uitzonderingen,
    /* Opnieuw toepassen: de volgende ronde zet de batch meteen goed. */
    laatste_toestand: null,
    laatste_wissel_op: null,
    laatste_fout: null,
    bijgewerkt_door: admin.id,
    updated_at: new Date().toISOString(),
  }, { onConflict: 'batch_id' });
  if (error) {
    if (migratieOntbreekt(error)) return NextResponse.json({ error: 'Planning is nog niet beschikbaar (migratie 214).' }, { status: 503 });
    return NextResponse.json({ error: 'Opslaan mislukt' }, { status: 500 });
  }

  /* Planning uitgezet terwijl hij de batch dicht had: weer open. */
  if (!planning.actief && batch.status === 'paused') await heropenNaPlanning(supabase, id, admin);

  const { data: klant } = await supabase.from('customers').select('name').eq('id', batch.customer_id).maybeSingle();
  await logAudit({
    adminId: admin.id,
    adminName: (admin as { name?: string | null }).name ?? null,
    action: oud ? 'batch_planning_gewijzigd' : 'batch_planning_ingesteld',
    entityType: 'customer_batch',
    entityId: id,
    details: {
      customer_id: batch.customer_id,
      customer_name: klant?.name ?? null,
      branch: batch.branch,
      samenvatting: planningSamenvatting(planning),
      planning,
      vorige: oud ? planningUitRij(oud) : null,
    },
  });

  /* Meteen toepassen in plaats van op de volgende minuut wachten. */
  if (planning.actief) await voerPlanningenUit(supabase).catch(() => {});

  return NextResponse.json(await stand(supabase, id));
}

export async function DELETE(request: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const admin = await verifyAdmin(request);
  if (!admin) return unauthorized();
  if (!magHet(admin.role)) return forbidden();
  const { id } = await params;
  const supabase = createServerClient();
  const { data: oud, error } = await supabase.from('batch_planning').delete().eq('batch_id', id).select('*');
  if (error) {
    if (migratieOntbreekt(error)) return NextResponse.json({ error: 'Planning is nog niet beschikbaar (migratie 214).' }, { status: 503 });
    return NextResponse.json({ error: 'Verwijderen mislukt' }, { status: 500 });
  }
  await heropenNaPlanning(supabase, id, admin);
  if (oud?.length) {
    await logAudit({
      adminId: admin.id,
      adminName: (admin as { name?: string | null }).name ?? null,
      action: 'batch_planning_verwijderd',
      entityType: 'customer_batch',
      entityId: id,
      details: { vorige: planningUitRij(oud[0]) },
    });
  }
  return NextResponse.json({ ok: true });
}

/** Een batch die door de planning dicht stond weer openen (planning uit of weg). */
async function heropenNaPlanning(
  supabase: ReturnType<typeof createServerClient>,
  batchId: string,
  admin: { id: string; name?: string | null },
) {
  const { data } = await supabase
    .from('customer_batches')
    .update({ status: 'active', gepauzeerd_reden: null })
    .eq('id', batchId)
    .eq('status', 'paused')
    .eq('gepauzeerd_reden', 'planning')
    .select('id, customer_id, branch');
  if (!data?.length) return;
  await logAudit({
    adminId: admin.id,
    adminName: admin.name ?? null,
    action: 'batch_status',
    entityType: 'customer_batch',
    entityId: batchId,
    details: { status_before: 'paused', status_after: 'active', reden: 'planning uitgezet', branch: data[0].branch, customer_id: data[0].customer_id },
  });
  const { reconcileBatchMetaCampaigns } = await import('@/lib/metaBatchCampaignSync');
  await reconcileBatchMetaCampaigns(supabase, batchId, 'admin').catch(() => {});
}
