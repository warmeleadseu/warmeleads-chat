import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase';
import { verifyAdmin, unauthorized, forbidden } from '@/lib/adminAuth';
import { heeftOokInteresse, voorgesteldeBranches } from '@/lib/ookInteresse';
import { branchesVoorAanbod, klantNamen, maakKruisverkoopLead } from '@/lib/kruisverkoopServer';

/**
 * Leads die in het formulier aangaven ook interesse te hebben in andere
 * producten (alleen voor ons, zie src/lib/ookInteresse.ts), en het aanbieden
 * van zo'n lead in een andere branche.
 *
 * GET  ?dagen=60 | ?lead_id=…   lijst (of één lead) met antwoord, voorstel en wat al is aangeboden
 * POST { lead_id, branch }      nieuwe lead in die branche, die de gewone verdeling in gaat
 *                              (de webhook doet dit al automatisch voor de genoemde branches)
 *
 * Alleen superadmin en admin: accountmanagers zien leads alleen via hun eigen klanten.
 */

type LeadRij = {
  id: string; naam_klant: string | null; plaatsnaam: string | null; provincie: string | null; branch: string;
  created_at: string; toestemming_ingetrokken_op: string | null; assigned_customer_ids: string[] | null;
};
type InteresseRij = { lead_id: string; antwoord: string; created_at: string; leads: LeadRij | null };
type KruisRij = { bron_lead_id: string; nieuwe_lead_id: string | null; branch: string; created_at: string };

const LEAD_VELDEN = 'id, naam_klant, plaatsnaam, provincie, branch, created_at, toestemming_ingetrokken_op, assigned_customer_ids';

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
  const r = await maakKruisverkoopLead(supabase, { bronLeadId: leadId, branch, door: { id: admin.id, name: admin.name } });
  if (!r.ok) return NextResponse.json({ error: r.fout }, { status: r.status });
  return NextResponse.json(r);
}
