import { NextRequest, NextResponse } from 'next/server';
import { verifyCustomer, portalUnauthorized, logImpersonatedWrite } from '@/lib/portalAuth';
import { createServerClient } from '@/lib/supabase';
import { hasPermission, PERMISSIONS, forbidden } from '@/lib/portalPermissions';
import { agentMayAccessAssignment } from '@/lib/portalAgentLeadScope';
import { logLeadActivity } from '@/lib/leadActivities';
import { scopeVan } from '@/lib/terugbellenServer';
import { RESULTATEN, pasToe, vorigeWeek, type Resultaat, type Stand, type Wijziging } from '@/lib/afspraakResultaten';
import { laadAfspraakInstelling, laadAfspraken, opAfspraakSinds } from '@/lib/afspraakResultatenServer';

/**
 * Afspraakresultaten in het portaal (src/lib/afspraakResultaten.ts). Alleen
 * voor de afspraakpartner uit de instelling; voor iedereen anders { aan: false }.
 * GET: alle afspraken die deze gebruiker mag zien. PUT: datum of resultaat van één lead.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_STORE = { headers: { 'Cache-Control': 'no-store' } };

export async function GET(request: NextRequest) {
  const session = await verifyCustomer(request);
  if (!session) return portalUnauthorized();
  if (!hasPermission(session, PERMISSIONS.LEADS_VIEW)) return NextResponse.json({ aan: false }, NO_STORE);

  const supabase = createServerClient();
  const inst = await laadAfspraakInstelling(supabase);
  if (!inst || inst.partner_customer_id !== session.customer.id) return NextResponse.json({ aan: false }, NO_STORE);
  try {
    const scope = scopeVan(session);
    const afspraken = (await laadAfspraken(supabase, inst))
      .filter(a => agentMayAccessAssignment({ portal_user_id: a.portal_user_id }, scope))
      .map(a => ({ assignment_id: a.assignment_id, lead_id: a.lead_id, naam: a.naam, plaats: a.plaats, branch: a.branch, afspraak_op: a.afspraak_op, resultaat: a.resultaat, verplaatst_van: a.verplaatst_van, gefactureerd_week: a.gefactureerd_week }));
    return NextResponse.json({ aan: true, klant: inst.klant_naam, branches: Object.keys(inst.prijzen), week: vorigeWeek(), afspraken }, NO_STORE);
  } catch (err) {
    console.error('[portal/afspraak-resultaten]', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Afspraken konden niet worden geladen' }, { status: 500 });
  }
}

function leesWijziging(body: Record<string, unknown>): Wijziging | null {
  const w: Wijziging = {};
  if ('afspraak_op' in body) {
    if (body.afspraak_op !== null && typeof body.afspraak_op !== 'string') return null;
    w.afspraak_op = (body.afspraak_op as string | null) || null;
  }
  if ('resultaat' in body) {
    if (body.resultaat !== null && !(RESULTATEN as readonly unknown[]).includes(body.resultaat)) return null;
    w.resultaat = body.resultaat as Resultaat | null;
  }
  if ('nieuwe_datum' in body) {
    if (body.nieuwe_datum !== null && typeof body.nieuwe_datum !== 'string') return null;
    w.nieuwe_datum = (body.nieuwe_datum as string | null) || null;
  }
  return Object.keys(w).length > 0 ? w : null;
}

export async function PUT(request: NextRequest) {
  const session = await verifyCustomer(request);
  if (!session) return portalUnauthorized();
  if (!hasPermission(session, PERMISSIONS.LEADS_EDIT)) return forbidden('Je mag leads niet bijwerken');

  const supabase = createServerClient();
  const inst = await laadAfspraakInstelling(supabase);
  if (!inst || inst.partner_customer_id !== session.customer.id) return forbidden('Afspraakresultaten staan voor dit account niet aan');

  const body = (await request.json().catch(() => ({}))) as Record<string, unknown>;
  const leadId = typeof body.lead_id === 'string' && UUID.test(body.lead_id) ? body.lead_id : null;
  const wijziging = leesWijziging(body);
  if (!leadId || !wijziging) return NextResponse.json({ error: 'Ongeldige invoer' }, { status: 400 });

  const { data: toewijzing, error: tFout } = await supabase
    .from('lead_assignments')
    .select('id, portal_user_id, leads!inner(branch)')
    .eq('lead_id', leadId)
    .eq('customer_id', session.customer.id)
    .neq('source', 'mirror')
    .limit(1)
    .maybeSingle();
  if (tFout) return NextResponse.json({ error: 'Lead kon niet worden geladen' }, { status: 500 });
  if (!toewijzing) return NextResponse.json({ error: 'Lead niet gevonden' }, { status: 404 });
  if (!agentMayAccessAssignment({ portal_user_id: toewijzing.portal_user_id as string | null }, scopeVan(session))) return forbidden('Geen toegang tot deze lead');
  const leadRij = toewijzing.leads as unknown as { branch: string } | { branch: string }[];
  const branch = Array.isArray(leadRij) ? leadRij[0]?.branch : leadRij?.branch;
  if (!branch || inst.prijzen[branch] === undefined) return NextResponse.json({ error: 'Voor deze branche worden geen afspraakresultaten bijgehouden' }, { status: 400 });

  const { data: bestaand, error: bFout } = await supabase
    .from('afspraak_resultaten')
    .select('afspraak_op, resultaat, verplaatst_van, gefactureerd_week')
    .eq('assignment_id', toewijzing.id)
    .maybeSingle();
  if (bFout) return NextResponse.json({ error: 'Afspraak kon niet worden geladen' }, { status: 500 });
  const huidig: Stand = (bestaand as Stand | null) ?? { afspraak_op: null, resultaat: null, verplaatst_van: null, gefactureerd_week: null };

  /* Afspraken van vóór de grens zijn al afgerekend; die nemen we niet (opnieuw) op. */
  if (!bestaand && inst.vanaf) {
    const sinds = await opAfspraakSinds(supabase, inst, toewijzing.id as string).catch(() => null);
    if (!sinds || !sinds.has(toewijzing.id as string)) {
      const [j, m, d] = inst.vanaf.split('-').map(Number);
      return NextResponse.json({ error: `Deze lead staat al van vóór ${d}-${m}-${j} op afspraak en is al afgerekend` }, { status: 400 });
    }
  }

  const uitkomst = pasToe(huidig, wijziging);
  if (!uitkomst.ok) return NextResponse.json({ error: uitkomst.fout }, { status: huidig.gefactureerd_week ? 409 : 400 });

  const door = session.impersonatedByAdminId ? 'WarmeLeads (beheer)' : session.portalUser?.name || session.customer.name;
  const nu = new Date().toISOString();
  const { error: fout } = await supabase.from('afspraak_resultaten').upsert({
    assignment_id: toewijzing.id,
    lead_id: leadId,
    customer_id: session.customer.id,
    ...uitkomst.stand,
    resultaat_op: uitkomst.stand.resultaat !== huidig.resultaat ? (uitkomst.stand.resultaat ? nu : null) : undefined,
    ingevuld_door: door,
    updated_at: nu,
  }, { onConflict: 'assignment_id' });
  if (fout) {
    console.error('[portal/afspraak-resultaten] opslaan', fout.message);
    return NextResponse.json({ error: 'Opslaan mislukt' }, { status: 500 });
  }

  await logLeadActivity(supabase, {
    leadId,
    customerId: session.customer.id,
    actorType: session.impersonatedByAdminId ? 'admin' : 'portal_user',
    actorId: session.impersonatedByAdminId || session.portalUser?.id || session.customer.id,
    actorName: door,
    action: 'afspraak_resultaat',
    details: { ...wijziging, stand: uitkomst.stand },
  });
  await logImpersonatedWrite(session, 'afspraak_resultaat', 'lead', leadId, { ...wijziging });
  return NextResponse.json({ ok: true, lead_id: leadId, ...uitkomst.stand });
}
