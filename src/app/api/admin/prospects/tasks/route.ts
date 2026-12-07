import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase';
import { verifyAdmin, unauthorized } from '@/lib/adminAuth';
import { isAccountManagerScope, isValidStatus, type ProspectStatus } from '@/lib/prospects';
import { herbestelUrl } from '@/lib/herbestelToken';

type TaskBucket = 'overdue' | 'today' | 'this_week' | 'later' | 'no_date';

function computeBucket(dueAt: string | null, completedAt: string | null): TaskBucket {
  if (completedAt) return 'no_date'; // completed: bucket niet gebruikt voor KPI-chips
  if (!dueAt) return 'no_date';
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const endOfToday = new Date(startOfToday);
  endOfToday.setDate(endOfToday.getDate() + 1);
  const endOfWeek = new Date(startOfToday);
  endOfWeek.setDate(endOfWeek.getDate() + 7);
  const due = new Date(dueAt).getTime();
  if (due < startOfToday.getTime()) return 'overdue';
  if (due < endOfToday.getTime()) return 'today';
  if (due < endOfWeek.getTime()) return 'this_week';
  return 'later';
}

/**
 * GET prospect_tasks met buckets (overdue / today / this_week / later / no_date).
 *
 * Standaard (zonder extra flags): open taken toegewezen aan ingelogde admin (bestaand gedrag).
 *
 * Query:
 * - all=1 — alleen admin/superadmin: open taken van iedereen (portfolio-overzicht team).
 * - portfolio=1 — alleen accountmanager: open taken op eigen prospects (prospect.account_manager_id).
 * - assigned_only=1 — combineert met portfolio=1: alleen taken toegewezen aan jou.
 * - task_status=open|done|all — open (default), afgerond, of beide (limiet hoger bij all).
 * - prospect_status=<ProspectStatus> — filter op pipeline-status van de prospect.
 * - search= — filter op titel of bedrijfsnaam (case-insensitive).
 * - limit= — max 500.
 * - from / to — ISO range filter op due_at (gebruikt door agenda-weergave).
 * - count_only=1 — alleen buckets, geen tasks-array (voor badge in nav).
 */
export async function GET(request: NextRequest) {
  const admin = await verifyAdmin(request);
  if (!admin) return unauthorized();

  const url = request.nextUrl;
  const allOrg = url.searchParams.get('all') === '1' && !isAccountManagerScope(admin);
  const portfolio = url.searchParams.get('portfolio') === '1' && isAccountManagerScope(admin);
  const assignedOnly = url.searchParams.get('assigned_only') === '1';
  const taskStatus = url.searchParams.get('task_status') || 'open';
  const prospectStatusParam = url.searchParams.get('prospect_status')?.trim() || '';
  const searchRaw = url.searchParams.get('search')?.trim().toLowerCase() || '';
  const bucketFilter = url.searchParams.get('bucket') as TaskBucket | 'all' | null;

  const limit = Math.min(500, Math.max(1, parseInt(url.searchParams.get('limit') || '200', 10)));
  const countOnly = url.searchParams.get('count_only') === '1';
  const fromParam = url.searchParams.get('from');
  const toParam = url.searchParams.get('to');

  const supabase = createServerClient();

  let portfolioProspectIds: string[] | null = null;
  let mijnKlantIds: string[] = [];
  if (portfolio) {
    const [{ data: rows }, { data: klanten }] = await Promise.all([
      supabase.from('prospects').select('id').eq('account_manager_id', admin.id),
      supabase.from('customers').select('id').eq('account_manager_id', admin.id),
    ]);
    portfolioProspectIds = (rows || []).map(r => r.id);
    mijnKlantIds = (klanten || []).map(r => r.id as string);
  }

  /* Klanttaken (migratie 207) staan in dezelfde tabel, met customer_id in plaats
     van prospect_id. Met een filter op prospect-status gaat het alleen om
     prospects. */
  const alleenProspects = !!(prospectStatusParam && isValidStatus(prospectStatusParam));
  const BASIS = 'id, prospect_id, type, title, description, due_at, completed_at, assigned_to_admin_id, created_at';
  const KLANT_VELDEN = 'customer_id, bron, bron_ref, customer:customers(id, name, contact_person, phone, email)';

  /* eslint-disable @typescript-eslint/no-explicit-any -- querybouwer van supabase-js */
  const metStatusEnDatum = (q: any) => {
    if (taskStatus === 'open') q = q.is('completed_at', null);
    else if (taskStatus === 'done') q = q.not('completed_at', 'is', null);
    if (fromParam) q = q.gte('due_at', fromParam);
    if (toParam) q = q.lt('due_at', toParam);
    if (taskStatus === 'done') return q.order('completed_at', { ascending: false }).limit(limit);
    if (taskStatus === 'all') {
      return q.order('completed_at', { ascending: true, nullsFirst: true }).order('due_at', { ascending: true, nullsFirst: false }).limit(limit);
    }
    return q.order('due_at', { ascending: true, nullsFirst: false }).order('created_at', { ascending: false }).limit(limit);
  };

  const prospectTaken = async (metKlantVelden: boolean) => {
    if (portfolio && portfolioProspectIds?.length === 0) return { data: [] as any[], error: null };
    const sel = `${BASIS}, ${metKlantVelden ? `${KLANT_VELDEN}, ` : ''}prospect:prospects!inner(id, company_name, account_manager_id, status)`;
    let q: any = supabase.from('prospect_tasks').select(sel);
    if (alleenProspects) q = q.eq('prospect.status', prospectStatusParam as ProspectStatus);
    if (portfolio && portfolioProspectIds) {
      q = q.in('prospect_id', portfolioProspectIds);
      if (assignedOnly) q = q.eq('assigned_to_admin_id', admin.id);
    } else if (!allOrg) {
      q = q.eq('assigned_to_admin_id', admin.id);
    }
    return (await metStatusEnDatum(q)) as { data: any[] | null; error: { code?: string; message: string } | null };
  };

  const klantTaken = async () => {
    let q: any = supabase.from('prospect_tasks').select(`${BASIS}, ${KLANT_VELDEN}`).not('customer_id', 'is', null);
    if (portfolio) {
      q = assignedOnly || mijnKlantIds.length === 0
        ? q.eq('assigned_to_admin_id', admin.id)
        : q.or(`assigned_to_admin_id.eq.${admin.id},customer_id.in.(${mijnKlantIds.join(',')})`);
    } else if (!allOrg) {
      q = q.eq('assigned_to_admin_id', admin.id);
    }
    return (await metStatusEnDatum(q)) as { data: any[] | null; error: { code?: string; message: string } | null };
  };
  /* eslint-enable @typescript-eslint/no-explicit-any */

  let [pRes, kRes] = await Promise.all([prospectTaken(true), alleenProspects ? Promise.resolve({ data: [], error: null }) : klantTaken()]);
  /* Migratie 207 nog niet toegepast: dan zoals vroeger, alleen prospects. */
  if (pRes.error && /customer_id|bron/.test(pRes.error.message)) {
    pRes = await prospectTaken(false);
    kRes = { data: [], error: null };
  } else if (kRes.error && /customer_id|bron/.test(kRes.error.message)) {
    kRes = { data: [], error: null };
  }

  if (pRes.error || kRes.error) {
    return NextResponse.json({ error: 'Taken ophalen mislukt' }, { status: 500 });
  }

  const tijd = (v: unknown) => (typeof v === 'string' ? Date.parse(v) : NaN);
  const volgorde = (a: Record<string, unknown>, b: Record<string, unknown>) => {
    if (taskStatus === 'done') return (tijd(b.completed_at) || 0) - (tijd(a.completed_at) || 0);
    if (taskStatus === 'all' && !!a.completed_at !== !!b.completed_at) return a.completed_at ? 1 : -1;
    const da = tijd(a.due_at), db = tijd(b.due_at);
    if (Number.isNaN(da) !== Number.isNaN(db)) return Number.isNaN(da) ? 1 : -1;
    return (da || 0) - (db || 0) || (tijd(b.created_at) || 0) - (tijd(a.created_at) || 0);
  };
  const gezien = new Set<string>();
  let tasks = [...(pRes.data || []), ...(kRes.data || [])]
    .filter(t => (gezien.has(t.id) ? false : (gezien.add(t.id), true)))
    .sort(volgorde)
    .slice(0, limit)
    .map(t => ({
      ...t,
      herbestel_url:
        (t.bron === 'herbestel_bijna_op' || t.bron === 'herbestel_klaar') && t.bron_ref
          ? herbestelUrl(t.bron_ref as string, t.bron === 'herbestel_bijna_op' ? '80' : '100')
          : null,
    }));

  if (searchRaw) {
    tasks = tasks.filter(t => {
      const title = (t.title as string).toLowerCase();
      const company = (t.prospect as { company_name?: string } | null)?.company_name?.toLowerCase() || '';
      const klant = (Array.isArray(t.customer) ? t.customer[0] : t.customer as { name?: string } | null)?.name?.toLowerCase() || '';
      return title.includes(searchRaw) || company.includes(searchRaw) || klant.includes(searchRaw);
    });
  }

  const assigneeIds = [...new Set(tasks.map(t => t.assigned_to_admin_id).filter(Boolean))] as string[];
  let assigneeMap = new Map<string, string>();
  if (assigneeIds.length > 0) {
    const { data: admins } = await supabase.from('admin_users').select('id, name').in('id', assigneeIds);
    assigneeMap = new Map((admins || []).map(a => [a.id, a.name]));
  }

  const now = Date.now();
  const startOfToday = new Date();
  startOfToday.setHours(0, 0, 0, 0);
  const endOfToday = new Date(startOfToday);
  endOfToday.setDate(endOfToday.getDate() + 1);
  const endOfWeek = new Date(startOfToday);
  endOfWeek.setDate(endOfWeek.getDate() + 7);

  const buckets = { overdue: 0, today: 0, this_week: 0, later: 0, no_date: 0 };
  const withMeta = tasks.map(t => {
    const completedAt = t.completed_at as string | null;
    const dueAt = t.due_at as string | null;
    const bucket = computeBucket(dueAt, completedAt);
    if (!completedAt) {
      if (dueAt) {
        const due = new Date(dueAt).getTime();
        if (due < startOfToday.getTime()) buckets.overdue += 1;
        else if (due < endOfToday.getTime()) buckets.today += 1;
        else if (due < endOfWeek.getTime()) buckets.this_week += 1;
        else buckets.later += 1;
      } else {
        buckets.no_date += 1;
      }
    }
    const aid = t.assigned_to_admin_id as string | null;
    return {
      ...t,
      bucket,
      assignee_name: aid ? assigneeMap.get(aid) || null : null,
    };
  });

  let filtered = withMeta;
  if (bucketFilter && bucketFilter !== 'all' && taskStatus !== 'done') {
    filtered = withMeta.filter(t => t.bucket === bucketFilter);
  }

  if (countOnly) {
    return NextResponse.json({
      buckets,
      fetched_at: new Date(now).toISOString(),
    });
  }

  return NextResponse.json({
    tasks: filtered,
    buckets,
    fetched_at: new Date(now).toISOString(),
    meta: {
      portfolio: !!portfolio,
      assigned_only: !!assignedOnly,
      all_org: !!allOrg,
      task_status: taskStatus,
    },
  });
}
