import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase';
import { verifyAdmin, unauthorized, forbidden } from '@/lib/adminAuth';
import { logAudit } from '@/lib/audit';
import { distributeLead } from '@/lib/distribution';
import { calculateQualityScore } from '@/lib/leadQuality';
import { heeftOokInteresse, kruisverkoopLead, voorgesteldeBranches } from '@/lib/ookInteresse';

/**
 * Leads die in het formulier aangaven ook interesse te hebben in andere
 * producten (alleen voor ons, zie src/lib/ookInteresse.ts), en het aanbieden
 * van zo'n lead in een andere branche.
 *
 * GET  ?dagen=60 | ?lead_id=…   lijst (of één lead) met antwoord, voorstel en wat al is aangeboden
 * POST { lead_id, branch }      nieuwe lead in die branche, die de gewone verdeling in gaat
 *
 * Alleen superadmin en admin: accountmanagers zien leads alleen via hun eigen klanten.
 */

type Supa = ReturnType<typeof createServerClient>;
type LeadRij = {
  id: string; naam_klant: string | null; plaatsnaam: string | null; provincie: string | null; branch: string;
  created_at: string; toestemming_ingetrokken_op: string | null; assigned_customer_ids: string[] | null;
};
type InteresseRij = { lead_id: string; antwoord: string; created_at: string; leads: LeadRij | null };
type KruisRij = { bron_lead_id: string; nieuwe_lead_id: string | null; branch: string; created_at: string };

const LEAD_VELDEN = 'id, naam_klant, plaatsnaam, provincie, branch, created_at, toestemming_ingetrokken_op, assigned_customer_ids';

async function branchesVoorAanbod(supabase: Supa): Promise<{ slug: string; name: string }[]> {
  const { data } = await supabase.from('branches').select('slug, name, is_partner_branch, is_active').eq('is_active', true).order('name');
  return (data ?? [])
    .filter(b => b.is_partner_branch !== true && !['bulk', 'onderzoeksbatch', 'niche_research'].includes(String(b.slug)))
    .map(b => ({ slug: String(b.slug), name: String(b.name) }));
}

async function klantNamen(supabase: Supa, ids: string[]): Promise<Map<string, string>> {
  if (!ids.length) return new Map();
  const { data } = await supabase.from('customers').select('id, name').in('id', [...new Set(ids)]);
  return new Map((data ?? []).map(c => [String(c.id), String(c.name)]));
}

function magHet(role: string) {
  return role === 'superadmin' || role === 'admin';
}

export async function GET(request: NextRequest) {
  const admin = await verifyAdmin(request);
  if (!admin) return unauthorized();
  if (!magHet(admin.role)) return forbidden();
  const supabase = createServerClient();
  const url = request.nextUrl.searchParams;
  const leadId = url.get('lead_id');
  const dagen = Math.min(Math.max(parseInt(url.get('dagen') || '60', 10) || 60, 1), 365);

  let q = supabase.from('lead_ook_interesse').select(`lead_id, antwoord, created_at, leads(${LEAD_VELDEN})`);
  if (leadId) q = q.eq('lead_id', leadId);
  else q = q.gte('created_at', new Date(Date.now() - dagen * 86_400_000).toISOString()).order('created_at', { ascending: false }).limit(500);
  const { data, error } = await q;
  if (error) return NextResponse.json({ error: 'Ophalen mislukt' }, { status: 500 });
  const rijen = (data ?? []) as unknown as InteresseRij[];

  const ids = rijen.map(r => r.lead_id);
  const kruis: KruisRij[] = [];
  for (let i = 0; i < ids.length; i += 200) {
    const { data: k } = await supabase.from('lead_kruisverkoop').select('bron_lead_id, nieuwe_lead_id, branch, created_at').in('bron_lead_id', ids.slice(i, i + 200));
    kruis.push(...((k ?? []) as KruisRij[]));
  }
  const nieuweIds = kruis.map(k => k.nieuwe_lead_id).filter((x): x is string => !!x);
  const nieuweKlanten = new Map<string, string[]>();
  for (let i = 0; i < nieuweIds.length; i += 200) {
    const { data: n } = await supabase.from('leads').select('id, assigned_customer_ids').in('id', nieuweIds.slice(i, i + 200));
    for (const r of n ?? []) nieuweKlanten.set(String(r.id), (r.assigned_customer_ids as string[] | null) ?? []);
  }
  const alleKlantIds = [...rijen.flatMap(r => r.leads?.assigned_customer_ids ?? []), ...[...nieuweKlanten.values()].flat()];
  const namen = await klantNamen(supabase, alleKlantIds);
  const branches = await branchesVoorAanbod(supabase);
  const slugs = branches.map(b => b.slug);

  const leads = rijen.filter(r => r.leads).map(r => {
    const l = r.leads as LeadRij;
    return {
      lead_id: r.lead_id,
      antwoord: r.antwoord,
      interesse: heeftOokInteresse(r.antwoord),
      voorstel: voorgesteldeBranches(r.antwoord, l.branch, slugs),
      naam: l.naam_klant,
      plaats: l.plaatsnaam,
      provincie: l.provincie,
      branch: l.branch,
      binnen_op: l.created_at,
      toestemming_ingetrokken: !!l.toestemming_ingetrokken_op,
      klanten: (l.assigned_customer_ids ?? []).map(id => namen.get(id) ?? 'Onbekende klant'),
      aangeboden: kruis.filter(k => k.bron_lead_id === r.lead_id).map(k => ({
        branch: k.branch,
        op: k.created_at,
        nieuwe_lead_id: k.nieuwe_lead_id,
        klanten: (k.nieuwe_lead_id ? nieuweKlanten.get(k.nieuwe_lead_id) ?? [] : []).map(id => namen.get(id) ?? 'Onbekende klant'),
      })),
    };
  });
  return NextResponse.json({ leads, branches });
}

export async function POST(request: NextRequest) {
  const admin = await verifyAdmin(request);
  if (!admin) return unauthorized();
  if (!magHet(admin.role)) return forbidden();
  let body: Record<string, unknown>;
  try { body = await request.json(); } catch { return NextResponse.json({ error: 'Ongeldige JSON' }, { status: 400 }); }
  const leadId = typeof body.lead_id === 'string' ? body.lead_id : '';
  const branch = typeof body.branch === 'string' ? body.branch : '';
  if (!leadId || !branch) return NextResponse.json({ error: 'lead_id en branch zijn verplicht' }, { status: 400 });

  const supabase = createServerClient();
  const branches = await branchesVoorAanbod(supabase);
  if (!branches.some(b => b.slug === branch)) return NextResponse.json({ error: 'Onbekende branche' }, { status: 400 });

  const { data: bron } = await supabase.from('leads').select('*').eq('id', leadId).maybeSingle();
  if (!bron) return NextResponse.json({ error: 'Lead niet gevonden' }, { status: 404 });
  if (bron.branch === branch) return NextResponse.json({ error: 'De lead staat al in deze branche' }, { status: 400 });
  if (bron.toestemming_ingetrokken_op) return NextResponse.json({ error: 'Deze persoon heeft de toestemming ingetrokken; niet meer delen' }, { status: 400 });

  const { data: eerder } = await supabase.from('lead_kruisverkoop').select('nieuwe_lead_id').eq('bron_lead_id', leadId).eq('branch', branch).maybeSingle();
  if (eerder) return NextResponse.json({ error: 'Deze lead is al in deze branche aangeboden' }, { status: 409 });

  /* Zelfde e-mail al als lead in die branche (laatste 30 dagen)? Dan niet nog een. */
  if (bron.email) {
    const { data: dubbel } = await supabase.from('leads').select('id').eq('email', bron.email).eq('branch', branch)
      .gte('created_at', new Date(Date.now() - 30 * 86_400_000).toISOString()).limit(1);
    if (dubbel?.length) return NextResponse.json({ error: 'Deze persoon staat de afgelopen 30 dagen al als lead in die branche' }, { status: 409 });
  }

  const vandaag = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Amsterdam' }).format(new Date());
  const nieuw = kruisverkoopLead(bron as Record<string, unknown>, branch, vandaag);
  const quality_score = calculateQualityScore(nieuw as Parameters<typeof calculateQualityScore>[0]);
  const { data: lead, error } = await supabase.from('leads').insert({ ...nieuw, quality_score }).select('id, branch, lat, lng').single();
  if (error || !lead) return NextResponse.json({ error: 'Lead aanmaken mislukt' }, { status: 500 });

  const { error: kErr } = await supabase.from('lead_kruisverkoop').insert({ bron_lead_id: leadId, nieuwe_lead_id: lead.id, branch, aangemaakt_door: admin.id });
  if (kErr) {
    /* Tegelijk aangeklikt: de andere was eerder. Deze lead weer weg. */
    await supabase.from('leads').delete().eq('id', lead.id);
    return NextResponse.json({ error: 'Deze lead is al in deze branche aangeboden' }, { status: 409 });
  }

  let klanten: string[] = [];
  let gepland = false;
  if (lead.lat && lead.lng) {
    try {
      const r = await distributeLead({ id: lead.id, branch: lead.branch, lat: lead.lat, lng: lead.lng });
      const namen = await klantNamen(supabase, [...r.assignments.map(a => a.customer_id), ...(r.gepland ? [r.gepland.customer_id] : [])]);
      klanten = [...namen.values()];
      gepland = !!r.gepland;
    } catch (e) {
      console.error('[ook-interesse] verdelen mislukt', lead.id, e);
    }
  }

  await logAudit({
    adminId: admin.id, adminName: admin.name, action: 'lead_kruisverkoop', entityType: 'lead', entityId: lead.id,
    details: { bron_lead_id: leadId, van_branch: bron.branch, naar_branch: branch, klanten, gepland },
  });
  return NextResponse.json({ ok: true, nieuwe_lead_id: lead.id, klanten, gepland, zonder_locatie: !(lead.lat && lead.lng) });
}
