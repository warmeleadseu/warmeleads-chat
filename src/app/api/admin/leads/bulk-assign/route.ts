import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase';
import { verifyAdmin, unauthorized } from '@/lib/adminAuth';
import { logAudit } from '@/lib/audit';
import { normalizeBatchKind } from '@/lib/batchKind';
import { applyAccountManagerScope, applyLeadFilters, type LeadFilterParams } from '@/lib/leadFilters';
import {
  filterRijenOpProvincieMarge,
  resolveProvincieMarge,
  scanRijenGepagineerd,
} from '@/lib/provincieMarge';
import { assignLeadToBatch } from '@/lib/assignLeadToBatch';
import { preflightManualAssignments } from '@/lib/manualAssignmentGuardrails';
import { logLeadActivity } from '@/lib/leadActivities';
import { validateExportBranchFilter } from '@/lib/exportBranchValidation';
import {
  filterQueryRowsByPlaatsRadius,
  resolvePlaatsRadiusOrigin,
} from '@/lib/leadPlaatsRadius';

/**
 * POST /api/admin/leads/bulk-assign
 *
 * Wijst meerdere leads in één keer toe aan een klant zonder export. Kent
 * twee scopes:
 *   • `selected` — admin levert expliciete `lead_ids` aan (bv. via de
 *     bulk-checkboxen in de leads-CRM).
 *   • `all_filtered` — admin gebruikt de huidige filters; we resolven dat
 *     server-side via dezelfde helper als list/count/export, met optionele
 *     `max_leads`-cap.
 *
 * Gedrag is verder consistent met `bulk_export` (zie
 * `src/app/api/admin/leads/export/route.ts`):
 *   • 30-dagen dedup op bestaande `lead_assignments` voor deze klant
 *   • Automatische koppeling aan een actieve betaalde `leads`-pipeline-batch
 *   • `onLeadAssignedToCustomer` voor Teamleader/Google Sheets sync
 *   • `syncBatchDelivered` zodat de batch-progress meteen klopt
 *   • Audit-log
 */
export async function POST(request: NextRequest) {
  const admin = await verifyAdmin(request);
  if (!admin) return unauthorized();

  let body: Record<string, unknown>;
  try { body = await request.json(); } catch {
    return NextResponse.json({ error: 'Ongeldige JSON' }, { status: 400 });
  }

  const customerId = typeof body.customer_id === 'string' ? body.customer_id.trim() : '';
  const scope = body.scope === 'selected' || body.scope === 'all_filtered' ? body.scope : null;
  const maxLeadsRaw = body.max_leads;

  if (!customerId) {
    return NextResponse.json({ error: 'customer_id is verplicht' }, { status: 400 });
  }
  if (!scope) {
    return NextResponse.json({ error: 'scope moet "selected" of "all_filtered" zijn' }, { status: 400 });
  }

  const supabase = createServerClient();

  const { data: customer, error: custError } = await supabase
    .from('customers')
    .select('id, name, account_manager_id, branches')
    .eq('id', customerId)
    .maybeSingle();
  if (custError || !customer) {
    return NextResponse.json({ error: 'Klant niet gevonden' }, { status: 404 });
  }
  if (admin.role === 'accountmanager' && customer.account_manager_id !== admin.id) {
    return NextResponse.json({ error: 'Geen toegang tot deze klant' }, { status: 403 });
  }

  // Resolveer doelgroep aan lead-IDs.
  const HARD_LIMIT = 50_000;
  let leadIds: string[] = [];

  if (scope === 'selected') {
    const rawIds = Array.isArray(body.lead_ids) ? body.lead_ids : [];
    leadIds = rawIds
      .filter((v): v is string => typeof v === 'string' && v.length > 0)
      .slice(0, HARD_LIMIT);
    if (leadIds.length === 0) {
      return NextResponse.json({ error: 'lead_ids is leeg' }, { status: 400 });
    }
  } else {
    const branchCheck = validateExportBranchFilter(body.branch);
    if (!branchCheck.ok) {
      return NextResponse.json({ error: branchCheck.error }, { status: 400 });
    }

    const filters: LeadFilterParams = {
      branch: typeof body.branch === 'string' ? body.branch : null,
      customer_id: typeof body.filter_customer_id === 'string' ? body.filter_customer_id : null,
      exclude_customer_id: typeof body.exclude_customer_id === 'string' ? body.exclude_customer_id : null,
      assignment: typeof body.assignment === 'string' ? body.assignment : null,
      status: typeof body.status === 'string' ? body.status : null,
      province: typeof body.province === 'string' ? body.province : null,
      source: typeof body.source === 'string' ? body.source : null,
      meta_campaign_id: typeof body.meta_campaign_id === 'string' ? body.meta_campaign_id : null,
      phone_valid: typeof body.phone_valid === 'string' || typeof body.phone_valid === 'boolean' ? body.phone_valid as string | boolean : null,
      date_from: typeof body.date_from === 'string' ? body.date_from : null,
      date_to: typeof body.date_to === 'string' ? body.date_to : null,
      include_unknown_date: typeof body.include_unknown_date === 'string' || typeof body.include_unknown_date === 'boolean'
        ? (body.include_unknown_date as string | boolean) : null,
      search: typeof body.search === 'string' ? body.search : null,
      plaats: typeof body.plaats === 'string' ? body.plaats : null,
      plaats_radius_km:
        typeof body.plaats_radius_km === 'string' || typeof body.plaats_radius_km === 'number'
          ? String(body.plaats_radius_km)
          : null,
      bulk_status: typeof body.bulk_status === 'string' ? body.bulk_status : null,
      postcode_ranges: typeof body.postcode_ranges === 'string' ? body.postcode_ranges : null,
    };

    let plaatsRadius = null;
    try {
      plaatsRadius = await resolvePlaatsRadiusOrigin(filters);
    } catch (err) {
      return NextResponse.json(
        { error: err instanceof Error ? err.message : 'Plaats niet gevonden' },
        { status: 400 },
      );
    }

    const cap = maxLeadsRaw && Number(maxLeadsRaw) > 0
      ? Math.min(Number(maxLeadsRaw), HARD_LIMIT)
      : HARD_LIMIT;

    /* Dezelfde afbakening als lijst, teller en export: bulk toewijzen moet
       exact dezelfde leads pakken als je in het scherm ziet staan. */
    const provincieMarge = resolveProvincieMarge(filters);

    if (plaatsRadius || provincieMarge) {
      let query = supabase
        .from('leads')
        .select('id, lat, lng, provincie')
        .order('bulk_export_count', { ascending: true })
        .order('wervingsdatum', { ascending: false })
        // Stabiele paginering: zonder eenduidige volgorde kan een gepagineerde
        // scan rijen overslaan of dubbel meenemen.
        .order('id', { ascending: true });
      query = applyLeadFilters(query, filters, {
        excludePartnerBranchesWhenNoBranchFilter: true,
        plaatsRadius,
        provincieMargeBox: provincieMarge?.box ?? null,
      });

      if (admin.role === 'accountmanager') {
        const scoped = await applyAccountManagerScope(supabase, query, admin.id);
        if (!scoped.allowed) {
          return NextResponse.json({ assigned: 0, skipped_already: 0, total: 0 });
        }
        query = scoped.query;
      }

      type ScanRij = { id: string; lat: number | null; lng: number | null; provincie?: string | null };
      const haalPagina = async (from: number, to: number) => {
        const { data, error } = await query.range(from, to);
        return { data: (data || null) as ScanRij[] | null, error };
      };
      /* Met een marge ruimer ophalen dan de limiet, want de exacte toets neemt
         daarna nog rijen weg. Anders levert "wijs er 50 toe" er minder op. */
      const scanCap = provincieMarge ? Math.min(cap * 4, 100_000) : cap;
      const scan = plaatsRadius
        ? await filterQueryRowsByPlaatsRadius(haalPagina, plaatsRadius, scanCap)
        : await scanRijenGepagineerd(haalPagina, scanCap);
      if (scan.error) {
        console.error('[admin/leads/bulk-assign] scan fetch error', scan.error);
        return NextResponse.json({ error: 'Leads ophalen mislukt' }, { status: 500 });
      }
      const rows = provincieMarge
        ? filterRijenOpProvincieMarge(scan.rows as ScanRij[], provincieMarge)
        : (scan.rows as ScanRij[]);
      leadIds = rows.slice(0, cap).map((r) => r.id);
    } else {
      let query = supabase
        .from('leads')
        .select('id')
        .order('bulk_export_count', { ascending: true })
        .order('wervingsdatum', { ascending: false });
      query = applyLeadFilters(query, filters, {
        excludePartnerBranchesWhenNoBranchFilter: true,
      });

      if (admin.role === 'accountmanager') {
        const scoped = await applyAccountManagerScope(supabase, query, admin.id);
        if (!scoped.allowed) {
          return NextResponse.json({ assigned: 0, skipped_already: 0, total: 0 });
        }
        query = scoped.query;
      }

      const PAGE_SIZE = 1000;
      let offset = 0;
      while (leadIds.length < cap) {
        const batchSize = Math.min(PAGE_SIZE, cap - leadIds.length);
        const { data: batch, error: fetchErr } = await query.range(offset, offset + batchSize - 1);
        if (fetchErr) {
          console.error('[admin/leads/bulk-assign] fetch error', fetchErr);
          return NextResponse.json({ error: 'Leads ophalen mislukt' }, { status: 500 });
        }
        if (!batch || batch.length === 0) break;
        leadIds.push(...batch.map((r: { id: string }) => r.id));
        if (batch.length < batchSize) break;
        offset += batch.length;
      }
    }
  }

  if (leadIds.length === 0) {
    return NextResponse.json({ assigned: 0, skipped_already: 0, total: 0 });
  }

  const overrideGuardrails = body.override_guardrails === true;

  const { data: leadRows } = await supabase
    .from('leads')
    .select('id, branch, lat, lng, provincie, land, postcode, naam_klant, plaatsnaam')
    .in('id', leadIds.slice(0, HARD_LIMIT));

  /* Toestemming ingetrokken: nooit meer toewijzen (de database weigert het ook).
     Dat zijn er weinig, dus we halen die set apart op. */
  const { data: ingetrokken } = await supabase
    .from('leads')
    .select('id')
    .not('toestemming_ingetrokken_op', 'is', null);
  const nietDelen = new Set((ingetrokken ?? []).map(r => r.id as string));
  const rijen = (leadRows ?? []).filter(r => !nietDelen.has(r.id as string));

  let eligibleIds = leadIds.filter(id => !nietDelen.has(id));
  let blockedCount = 0;
  let blockedSample: Array<{ lead_id: string; reasons: string[] }> = [];

  if (!overrideGuardrails && rijen.length) {
    const preflight = await preflightManualAssignments(
      supabase,
      { id: customer.id, branches: customer.branches as string[] | null },
      rijen,
    );
    eligibleIds = preflight.allowed;
    blockedCount = preflight.blocked.length;
    blockedSample = preflight.blocked.slice(0, 5).map(b => ({
      lead_id: b.lead_id,
      reasons: b.issues.map(i => i.message),
    }));
  }

  if (eligibleIds.length === 0) {
    return NextResponse.json({
      assigned: 0,
      skipped_already: 0,
      blocked_guardrails: blockedCount,
      blocked_sample: blockedSample,
      total: leadIds.length,
      customer_name: customer.name,
      error:
        blockedCount > 0
          ? `${blockedCount} lead${blockedCount === 1 ? '' : 's'} geblokkeerd door guardrails (branche/geo/recente toewijzing). Vink "Guardrails negeren" aan om toch toe te wijzen.`
          : undefined,
    });
  }

  // Actieve betaalde leads-pipeline-batches per branche, zodat dakrenovatie-
  // leads niet per ongeluk op een airco-batch landen.
  const batchByBranch = new Map<string, string>();
  const { data: pipelineBatches } = await supabase
    .from('customer_batches')
    .select('id, batch_kind, branch')
    .eq('customer_id', customerId)
    .eq('status', 'active')
    .eq('batch_kind', 'leads')
    .eq('mag_leveren', true);
  for (const b of pipelineBatches || []) {
    if (normalizeBatchKind(b.batch_kind) !== 'leads') continue;
    const branch = typeof b.branch === 'string' ? b.branch : '';
    if (branch && !batchByBranch.has(branch)) batchByBranch.set(branch, b.id);
  }
  const fallbackBatchId = batchByBranch.values().next().value ?? null;

  // 30-dagen dedup: leads die al recent aan deze klant zijn toegewezen,
  // worden overgeslagen. Identiek aan de export-flow.
  const thirtyDaysAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();
  const alreadyAssigned = new Set<string>();
  const CHECK_CHUNK = 500;
  for (let i = 0; i < eligibleIds.length; i += CHECK_CHUNK) {
    const chunk = eligibleIds.slice(i, i + CHECK_CHUNK);
    const { data: existing } = await supabase
      .from('lead_assignments')
      .select('lead_id')
      .eq('customer_id', customerId)
      .in('lead_id', chunk)
      .gte('assigned_at', thirtyDaysAgo);
    (existing || []).forEach((a: { lead_id: string }) => alreadyAssigned.add(a.lead_id));
  }
  const newLeadIds = eligibleIds.filter(id => !alreadyAssigned.has(id));
  const skippedAlready = eligibleIds.length - newLeadIds.length;

  if (newLeadIds.length === 0) {
    return NextResponse.json({
      assigned: 0,
      skipped_already: skippedAlready,
      blocked_guardrails: blockedCount,
      blocked_sample: blockedSample,
      total: leadIds.length,
      pipeline_batch_id: fallbackBatchId,
      customer_name: customer.name,
    });
  }

  const leadById = new Map((leadRows || []).map(l => [l.id, l]));
  let insertedCount = 0;
  const nieuweAssignmentIds: string[] = [];
  const blockedOnAssign: string[] = [];
  const usedBatchIds = new Set<string>();

  for (const leadId of newLeadIds) {
    const leadRow = leadById.get(leadId);
    if (!leadRow) continue;
    const leadBranch = typeof leadRow.branch === 'string' ? leadRow.branch : '';
    const pipelineBatchId =
      (leadBranch && batchByBranch.get(leadBranch)) || fallbackBatchId;
    if (pipelineBatchId) usedBatchIds.add(pipelineBatchId);
    const result = await assignLeadToBatch({
      supabase,
      lead: leadRow,
      customer: { id: customer.id, branches: customer.branches as string[] | null },
      batchId: pipelineBatchId,
      source: 'bulk_assign',
      skipGuardrails: overrideGuardrails,
    });
    if (result.ok) {
      insertedCount++;
      nieuweAssignmentIds.push(result.assignmentId);
      await logLeadActivity(supabase, {
        leadId,
        customerId: customer.id,
        actorType: 'admin',
        actorId: admin.id,
        actorName: admin.name,
        action: 'bulk_assign',
        details: { assignment_id: result.assignmentId, batch_id: pipelineBatchId },
      });
    } else {
      blockedOnAssign.push(leadId);
    }
  }

  logAudit({
    adminId: admin.id,
    adminName: admin.name,
    action: 'bulk_assign_leads',
    entityType: 'lead',
    details: {
      customer_id: customerId,
      customer_name: customer.name,
      scope,
      assigned: insertedCount,
      skipped_already: skippedAlready,
      blocked_guardrails: blockedCount + blockedOnAssign.length,
      total: leadIds.length,
      pipeline_batch_ids: Array.from(usedBatchIds),
      max_leads: maxLeadsRaw && Number(maxLeadsRaw) > 0 ? Number(maxLeadsRaw) : undefined,
    },
  });

  return NextResponse.json({
    assigned: insertedCount,
    skipped_already: skippedAlready,
    blocked_guardrails: blockedCount + blockedOnAssign.length,
    blocked_sample: blockedSample,
    total: leadIds.length,
    pipeline_batch_id: fallbackBatchId,
    customer_name: customer.name,
    customer_id: customer.id,
    /* Zodat een superadmin deze ronde direct kan terugdraaien. */
    assignment_ids: nieuweAssignmentIds,
  });
}
