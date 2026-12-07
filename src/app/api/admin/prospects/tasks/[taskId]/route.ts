import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase';
import { verifyAdmin, unauthorized, forbidden } from '@/lib/adminAuth';
import { logAudit } from '@/lib/audit';
import { isAccountManagerScope } from '@/lib/prospects';
import { seintjeKolomOntbreekt, taakWijzigingen, zonderSeintje } from '@/lib/prospectTerugbellen';

type GeladenTaak = Record<string, unknown> & {
  prospect: { id: string; account_manager_id: string | null } | null;
  customer?: { id: string; account_manager_id: string | null } | null;
  prospect_id: string | null;
  customer_id?: string | null;
  assigned_to_admin_id?: string | null;
};

/* Een taak hoort bij een prospect of (migratie 207) bij een klant. */
async function loadTask(supabase: ReturnType<typeof createServerClient>, taskId: string) {
  const { data, error } = await supabase
    .from('prospect_tasks')
    .select('*, prospect:prospects(id, account_manager_id), customer:customers(id, account_manager_id)')
    .eq('id', taskId)
    .maybeSingle();
  if (!error) return data as GeladenTaak | null;
  /* Zonder migratie 207 bestaat de koppeling met klanten nog niet. */
  const { data: oud } = await supabase
    .from('prospect_tasks')
    .select('*, prospect:prospects(id, account_manager_id)')
    .eq('id', taskId)
    .maybeSingle();
  return oud as GeladenTaak | null;
}

/** Een accountmanager mag taken van eigen prospects en klanten, en wat aan hem is toegewezen. */
function magTaak(adminId: string, task: GeladenTaak): boolean {
  return task.prospect?.account_manager_id === adminId
    || task.customer?.account_manager_id === adminId
    || task.assigned_to_admin_id === adminId;
}

export async function PATCH(request: NextRequest, props: { params: Promise<{ taskId: string }> }) {
  const params = await props.params;
  const admin = await verifyAdmin(request);
  if (!admin) return unauthorized();

  let body: {
    title?: unknown;
    description?: unknown;
    due_at?: unknown;
    completed?: unknown;
    assigned_to_admin_id?: unknown;
    seintje_min?: unknown;
  };
  try {
    body = await request.json();
  } catch {
    return NextResponse.json({ error: 'Ongeldige data' }, { status: 400 });
  }

  const supabase = createServerClient();
  const task = await loadTask(supabase, params.taskId);
  if (!task) return NextResponse.json({ error: 'Taak niet gevonden' }, { status: 404 });

  if (isAccountManagerScope(admin) && !magTaak(admin.id, task)) {
    return forbidden();
  }

  const updates: Record<string, unknown> = {};
  if (typeof body.title === 'string') updates.title = body.title.trim();
  if ('description' in body) updates.description = typeof body.description === 'string' ? body.description : null;
  if ('due_at' in body) updates.due_at = typeof body.due_at === 'string' && body.due_at ? body.due_at : null;
  if (typeof updates.due_at === 'string' && !Number.isFinite(Date.parse(updates.due_at))) {
    return NextResponse.json({ error: 'Ongeldige datum' }, { status: 400 });
  }
  /* Seintje vooraf en, na verzetten, opnieuw een seintje (migratie 203). */
  Object.assign(updates, taakWijzigingen(body, { due_at: (task.due_at as string | null) ?? null }));
  if ('assigned_to_admin_id' in body) {
    updates.assigned_to_admin_id =
      typeof body.assigned_to_admin_id === 'string' && body.assigned_to_admin_id ? body.assigned_to_admin_id : null;
  }

  if ('completed' in body) {
    if (body.completed === true) {
      updates.completed_at = new Date().toISOString();
    } else if (body.completed === false) {
      updates.completed_at = null;
    }
  }

  let { data, error } = await supabase
    .from('prospect_tasks')
    .update(updates)
    .eq('id', params.taskId)
    .select()
    .single();
  if (seintjeKolomOntbreekt(error)) {
    ({ data, error } = await supabase.from('prospect_tasks').update(zonderSeintje(updates)).eq('id', params.taskId).select().single());
  }

  if (error) {
    return NextResponse.json({ error: 'Taak bijwerken mislukt' }, { status: 500 });
  }

  if (body.completed === true) {
    if (task.prospect_id) await supabase.from('prospect_activities').insert({
      prospect_id: task.prospect_id,
      admin_user_id: admin.id,
      type: 'task_completed',
      title: `Taak afgerond: ${task.title as string}`,
      metadata: { task_id: data.id },
    });

    logAudit({
      adminId: admin.id,
      adminName: admin.name,
      action: 'prospect_task.completed',
      entityType: 'prospect_task',
      entityId: data.id,
      details: { prospect_id: task.prospect_id, customer_id: task.customer_id ?? null, title: task.title },
    });
  } else if (Object.keys(updates).length > 0) {
    logAudit({
      adminId: admin.id,
      adminName: admin.name,
      action: 'prospect_task.updated',
      entityType: 'prospect_task',
      entityId: data.id,
      details: { prospect_id: task.prospect_id, fields: Object.keys(updates) },
    });
  }

  return NextResponse.json({ success: true, task: data });
}

export async function DELETE(request: NextRequest, props: { params: Promise<{ taskId: string }> }) {
  const params = await props.params;
  const admin = await verifyAdmin(request);
  if (!admin) return unauthorized();

  const supabase = createServerClient();
  const task = await loadTask(supabase, params.taskId);
  if (!task) return NextResponse.json({ error: 'Taak niet gevonden' }, { status: 404 });

  if (isAccountManagerScope(admin) && !magTaak(admin.id, task)) {
    return forbidden();
  }

  const { error } = await supabase.from('prospect_tasks').delete().eq('id', params.taskId);
  if (error) {
    return NextResponse.json({ error: 'Verwijderen mislukt' }, { status: 500 });
  }

  logAudit({
    adminId: admin.id,
    adminName: admin.name,
    action: 'prospect_task.deleted',
    entityType: 'prospect_task',
    entityId: params.taskId,
    details: { prospect_id: task.prospect_id, title: task.title },
  });

  return NextResponse.json({ success: true });
}
