import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/lib/adminAuth';
import { createServerClient } from '@/lib/supabase';
import { koppelToewijzingenLos } from '@/lib/loskoppelen';

/**
 * POST /api/admin/assignments/terugdraaien
 * Body: { customer_id, assignment_ids[], reden? }
 *
 * Draait een bulktoewijzing (of een deel ervan) terug. Alleen superadmins:
 * de leads verdwijnen uit het portaal van de klant.
 */
export async function POST(request: NextRequest) {
  const { admin, error } = await requireSuperAdmin(request);
  if (!admin) return error;

  let body: Record<string, unknown>;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Ongeldige JSON' }, { status: 400 });
  }
  const customerId = typeof body.customer_id === 'string' ? body.customer_id : '';
  const ids = Array.isArray(body.assignment_ids)
    ? body.assignment_ids.filter((v): v is string => typeof v === 'string' && v.length > 0).slice(0, 10_000)
    : [];
  if (!customerId || ids.length === 0) {
    return NextResponse.json({ error: 'customer_id en assignment_ids zijn verplicht' }, { status: 400 });
  }

  const supabase = createServerClient();
  const { data: klant } = await supabase.from('customers').select('id, name').eq('id', customerId).maybeSingle();
  if (!klant) return NextResponse.json({ error: 'Klant niet gevonden' }, { status: 404 });

  try {
    const res = await koppelToewijzingenLos(supabase, {
      customerId,
      customerName: klant.name,
      assignmentIds: ids,
      admin: { id: admin.id, name: admin.name },
      reden: typeof body.reden === 'string' ? body.reden.slice(0, 300) : 'Bulktoewijzing teruggedraaid',
      auditActie: 'undo_bulk_assign',
    });
    return NextResponse.json(res);
  } catch (err) {
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Terugdraaien mislukt' }, { status: 500 });
  }
}
