import { NextRequest, NextResponse } from 'next/server';
import { verifyAdmin, unauthorized } from '@/lib/adminAuth';
import { createServerClient } from '@/lib/supabase';
import { adminCanAccessCustomer } from '@/lib/permissions';

/**
 * GET — het dossier van één klant voor de klantkaart: facturen en betaalstatus,
 * reclamaties (met hetzelfde percentage als Klanten terugwinnen), het
 * contactlog en de taken. Zo hoef je niet in te loggen als de klant of vier
 * pagina's af om te zien hoe het met een klant staat.
 */
export async function GET(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const admin = await verifyAdmin(request);
  if (!admin) return unauthorized();
  if (!(await adminCanAccessCustomer(admin, id))) return NextResponse.json({ error: 'Geen toegang tot deze klant' }, { status: 403 });

  const supabase = createServerClient();
  const [facturen, reclamaties, batches, opvolging, openTaken, klaarTaken] = await Promise.all([
    supabase
      .from('invoices')
      .select('id, invoice_number, description, total_incl_btw, status, due_date, paid_at, created_at')
      .eq('customer_id', id)
      .order('created_at', { ascending: false })
      .limit(100),
    supabase
      .from('lead_reclamations')
      .select('id, reason, status, description, created_at, resolved_at, leads(naam_klant, plaatsnaam)')
      .eq('customer_id', id)
      .order('created_at', { ascending: false })
      .limit(500),
    supabase.from('customer_batches').select('leads_delivered, is_paid').eq('customer_id', id),
    supabase
      .from('klant_opvolging')
      .select('id, status, notitie, terugbellen_op, admin_naam, created_at')
      .eq('customer_id', id)
      .order('created_at', { ascending: false })
      .limit(50),
    supabase
      .from('prospect_tasks')
      .select('id, title, description, due_at, completed_at, bron, assigned_to_admin_id')
      .eq('customer_id', id)
      .is('completed_at', null)
      .order('due_at', { ascending: true, nullsFirst: false })
      .limit(50),
    supabase
      .from('prospect_tasks')
      .select('id, title, description, due_at, completed_at, bron, assigned_to_admin_id')
      .eq('customer_id', id)
      .not('completed_at', 'is', null)
      .order('completed_at', { ascending: false })
      .limit(10),
  ]);

  if (facturen.error || reclamaties.error || batches.error) {
    console.error('[dossier] laden mislukt', facturen.error?.message, reclamaties.error?.message, batches.error?.message);
    return NextResponse.json({ error: 'Dossier laden mislukt' }, { status: 500 });
  }

  const nu = Date.now();
  const f = facturen.data ?? [];
  const open = f.filter(x => x.status === 'open');
  const teLaat = open.filter(x => x.due_date && Date.parse(x.due_date as string) < nu);
  const som = (rijen: typeof f) => Math.round(rijen.reduce((s, x) => s + (Number(x.total_incl_btw) || 0), 0) * 100) / 100;

  const r = reclamaties.data ?? [];
  const goedgekeurd = r.filter(x => x.status === 'approved').length;
  const geleverd = (batches.data ?? []).filter(b => b.is_paid).reduce((s, b) => s + (Number(b.leads_delivered) || 0), 0);

  /* Taken en contactlog bestaan pas na migratie 207 / de terugwin-functie; ontbreken mag. */
  const naamVan = new Map<string, string>();
  const takenRijen = [...(openTaken.data ?? []), ...(klaarTaken.data ?? [])];
  const amIds = [...new Set(takenRijen.map(t => t.assigned_to_admin_id as string | null).filter(Boolean))] as string[];
  if (amIds.length) {
    const { data } = await supabase.from('admin_users').select('id, name').in('id', amIds);
    for (const a of data ?? []) naamVan.set(a.id as string, a.name as string);
  }
  const metNaam = (t: (typeof takenRijen)[number]) => ({ ...t, uitvoerder: t.assigned_to_admin_id ? naamVan.get(t.assigned_to_admin_id as string) ?? null : null });

  return NextResponse.json(
    {
      facturen: f,
      facturen_samenvatting: { open_aantal: open.length, open_bedrag: som(open), te_laat_aantal: teLaat.length, te_laat_bedrag: som(teLaat) },
      reclamaties: r.slice(0, 25),
      reclamaties_samenvatting: {
        totaal: r.length,
        goedgekeurd,
        afgewezen: r.filter(x => x.status === 'rejected').length,
        openstaand: r.filter(x => x.status === 'pending').length,
        geleverd,
        pct: geleverd > 0 ? Math.round((goedgekeurd / geleverd) * 1000) / 10 : null,
      },
      opvolging: opvolging.error ? [] : opvolging.data ?? [],
      taken_open: openTaken.error ? [] : (openTaken.data ?? []).map(metNaam),
      taken_klaar: klaarTaken.error ? [] : (klaarTaken.data ?? []).map(metNaam),
    },
    { headers: { 'Cache-Control': 'no-store' } },
  );
}
