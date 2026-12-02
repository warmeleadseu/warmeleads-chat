import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase';
import { requireSuperAdmin } from '@/lib/adminAuth';
import { leadMatchesAnyProvinceTarget } from '@/lib/provinceTargetMatch';
import { effectieveStraal } from '@/lib/provincieDoelMarge';
import { gebiedMatch, isGebiedDoel } from '@/lib/gebied/gebiedMatch';

function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = (lat2 - lat1) * Math.PI / 180;
  const dLng = (lng2 - lng1) * Math.PI / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(lat1 * Math.PI / 180) * Math.cos(lat2 * Math.PI / 180) *
    Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export async function GET(request: NextRequest) {
  const { error } = await requireSuperAdmin(request);
  if (error) return error;

  const supabase = createServerClient();

  /** Safety caps voor debug-tool. Voorkomt dat een per-ongeluk-geklikte refresh de DB plat trekt. */
  const DEBUG_LIMIT = 2000;

  /* Per pagina van 1000: de database geeft nooit meer dan 1000 rijen per
     vraag. Met één .limit(2000) kwamen er stilletjes 1000 terug, en vielen de
     toewijzingen van de oudere leads weg: 321 leads stonden hier onterecht
     als "niet toegewezen". */
  async function alle<T>(haal: (van: number, tot: number) => PromiseLike<{ data: unknown[] | null; error: { message: string } | null }>): Promise<{ rijen: T[]; fout: boolean }> {
    const rijen: T[] = [];
    for (let van = 0; van < DEBUG_LIMIT; van += 1000) {
      const { data, error: f } = await haal(van, Math.min(van + 999, DEBUG_LIMIT - 1));
      if (f) return { rijen, fout: true };
      rijen.push(...((data ?? []) as T[]));
      if (!data || data.length < 1000) break;
    }
    return { rijen, fout: false };
  }

  type LeadRij = { id: string; naam_klant: string | null; email: string | null; branch: string; postcode: string | null; plaatsnaam: string | null; lat: number | null; lng: number | null; land: string | null; provincie: string | null; created_at: string };
  const [leadsRes, batchRes, targetRes, custRes, batchTargetRes] = await Promise.all([
    alle<LeadRij>((van, tot) => supabase
      .from('leads')
      .select('id, naam_klant, email, branch, postcode, plaatsnaam, lat, lng, land, provincie, created_at')
      .order('created_at', { ascending: false })
      .order('id')
      .range(van, tot)),
    alle<{ id: string; customer_id: string; branch: string; batch_size: number; leads_delivered: number; leads_per_day: number | null; leads_per_week: number | null; status: string; is_paid: boolean | null; customers: unknown }>((van, tot) => supabase
      .from('customer_batches')
      .select('id, customer_id, branch, batch_size, leads_delivered, leads_per_day, leads_per_week, status, is_paid, customers(name)')
      .order('id')
      .range(van, tot)),
    alle<{ id: string; customer_id: string; label: string; lat: number; lng: number; radius_km: number; marge_km: number | null; is_active: boolean; target_type: string | null; provinces: string[] | null }>((van, tot) => supabase
      .from('customer_targets')
      .select('*')
      .order('id')
      .range(van, tot)),
    alle<{ id: string; name: string; is_active: boolean | null; portal_active: boolean | null }>((van, tot) => supabase
      .from('customers')
      .select('id, name, is_active, portal_active')
      .order('id')
      .range(van, tot)),
    supabase
      .from('batch_targets')
      .select('id, batch_id, label, lat, lng, radius_km, is_active, target_type, provinces')
      .eq('is_active', true)
      .limit(1000),
  ]);

  const leads = leadsRes.rijen;
  /* De toewijzingen van precies deze leads, niet de laatste 1000 van allemaal. */
  type ToewijzingRij = { id: string; lead_id: string; customer_id: string; batch_id: string | null; distance_km: number | null; assigned_at: string; customers: unknown };
  const assignments: ToewijzingRij[] = [];
  let assignFout = false;
  for (let i = 0; i < leads.length; i += 200) {
    const { data, error: f } = await supabase
      .from('lead_assignments')
      .select('id, lead_id, customer_id, batch_id, distance_km, assigned_at, customers(name)')
      .in('lead_id', leads.slice(i, i + 200).map(l => l.id));
    if (f) { assignFout = true; break; }
    assignments.push(...((data ?? []) as ToewijzingRij[]));
  }
  if (leadsRes.fout || assignFout) {
    return NextResponse.json({ error: 'Leads of toewijzingen konden niet volledig worden geladen; probeer het opnieuw' }, { status: 500 });
  }
  const batches = batchRes.rijen;
  const targets = targetRes.rijen;
  const customers = custRes.rijen;
  // batch_targets kan ontbreken vóór migratie 144 → dan gewoon lege lijst.
  const batchTargets = batchTargetRes.error ? [] : (batchTargetRes.data || []);

  const batchTargetsByBatch: Record<string, typeof batchTargets> = {};
  for (const t of batchTargets) {
    if (!batchTargetsByBatch[t.batch_id]) batchTargetsByBatch[t.batch_id] = [];
    batchTargetsByBatch[t.batch_id].push(t);
  }

  const _debugScope = {
    limitPerTable: DEBUG_LIMIT,
    leadsTruncated: leads.length >= DEBUG_LIMIT,
    assignmentsTruncated: assignments.length >= DEBUG_LIMIT,
    batchesTruncated: batches.length >= DEBUG_LIMIT,
    targetsTruncated: targets.length >= DEBUG_LIMIT,
    customersTruncated: customers.length >= DEBUG_LIMIT,
    note: 'Debug-tool: voor volledige analyses gebruik specifieke routes met filters.',
  };

  const assignmentsByLead: Record<string, typeof assignments> = {};
  for (const a of assignments) {
    if (!assignmentsByLead[a.lead_id]) assignmentsByLead[a.lead_id] = [];
    assignmentsByLead[a.lead_id].push(a);
  }

  const activeBatchesByBranch: Record<string, typeof batches> = {};
  for (const b of batches) {
    if (b.status !== 'active') continue;
    if (b.is_paid === false) continue;
    if (!activeBatchesByBranch[b.branch]) activeBatchesByBranch[b.branch] = [];
    activeBatchesByBranch[b.branch].push(b);
  }

  const targetsByCustomer: Record<string, typeof targets> = {};
  for (const t of targets) {
    if (!targetsByCustomer[t.customer_id]) targetsByCustomer[t.customer_id] = [];
    targetsByCustomer[t.customer_id].push(t);
  }

  const customerMap: Record<string, (typeof customers)[0]> = {};
  for (const c of customers) customerMap[c.id] = c;

  const leadDetails = leads.map(lead => {
    const leadAssignments = assignmentsByLead[lead.id] || [];
    const assignedCustomerIds = new Set(leadAssignments.map(a => a.customer_id));
    const hasCoords = lead.lat != null && lead.lng != null;

    const potentialMatches: {
      customer_id: string;
      customer_name: string;
      assigned: boolean;
      reason_not_assigned?: string;
      distance_km?: number;
      target_label?: string;
    }[] = [];

    const branchBatches = activeBatchesByBranch[lead.branch] || [];
    const allBranchBatches = batches.filter(b => b.branch === lead.branch);

    const relevantCustomerIds = new Set([
      ...branchBatches.map(b => b.customer_id),
      ...allBranchBatches.map(b => b.customer_id),
    ]);

    for (const custId of relevantCustomerIds) {
      const cust = customerMap[custId];
      if (!cust) continue;

      const isAssigned = assignedCustomerIds.has(custId);
      if (isAssigned) {
        const a = leadAssignments.find(x => x.customer_id === custId);
        potentialMatches.push({
          customer_id: custId,
          customer_name: cust.name,
          assigned: true,
          distance_km: a?.distance_km ?? undefined,
        });
        continue;
      }

      const leadProv = (lead as any).provincie as string | undefined;

      if (!hasCoords && !leadProv) {
        potentialMatches.push({
          customer_id: custId,
          customer_name: cust.name,
          assigned: false,
          reason_not_assigned: 'Lead heeft geen coördinaten en geen provincie',
        });
        continue;
      }

      if (!cust.is_active) {
        potentialMatches.push({
          customer_id: custId,
          customer_name: cust.name,
          assigned: false,
          reason_not_assigned: 'Klant is inactief',
        });
        continue;
      }

      const custBatch = branchBatches.find(b => b.customer_id === custId);
      if (!custBatch) {
        const completedBatch = allBranchBatches.find(b => b.customer_id === custId && b.status === 'completed');
        potentialMatches.push({
          customer_id: custId,
          customer_name: cust.name,
          assigned: false,
          reason_not_assigned: completedBatch
            ? `Batch is vol (${completedBatch.leads_delivered}/${completedBatch.batch_size})`
            : 'Geen actieve batch voor deze branche',
        });
        continue;
      }

      if (custBatch.leads_delivered >= custBatch.batch_size) {
        potentialMatches.push({
          customer_id: custId,
          customer_name: cust.name,
          assigned: false,
          reason_not_assigned: `Batch zit vol (${custBatch.leads_delivered}/${custBatch.batch_size})`,
        });
        continue;
      }

      // Batch-target-override: eigen targetgebieden van de batch overrulen de klant.
      const overrideTargets = (batchTargetsByBatch[custBatch.id] || []).filter(t => t.is_active !== false);
      const custTargets = overrideTargets.length > 0
        ? overrideTargets
        : (targetsByCustomer[custId] || []).filter(t => t.is_active);
      if (custTargets.length === 0) {
        potentialMatches.push({
          customer_id: custId,
          customer_name: cust.name,
          assigned: false,
          reason_not_assigned: 'Geen actieve targetgebieden',
        });
        continue;
      }

      let provinceMatch: { label: string } | null = null;
      let closestTarget: { label: string; distance: number; radius: number } | null = null;

      for (const t of custTargets) {
        if (isGebiedDoel(t)) {
          if (gebiedMatch(lead, t as { geometrie?: unknown; marge_km?: number | null }).matches) provinceMatch = { label: t.label };
          continue;
        }
        if ((t.target_type || 'radius') === 'province') {
          const provs: string[] = Array.isArray(t.provinces) ? t.provinces : [];
          if (leadMatchesAnyProvinceTarget(lead, provs)) {
            provinceMatch = { label: t.label };
          }
        } else if (hasCoords) {
          const dist = haversineKm(lead.lat!, lead.lng!, t.lat, t.lng);
          if (!closestTarget || dist < closestTarget.distance) {
            /* Inclusief de marge van het doel: daarmee rekent de verdeling. */
            closestTarget = { label: t.label, distance: Math.round(dist * 10) / 10, radius: effectieveStraal(t) };
          }
        }
      }

      const radiusInRange = closestTarget && closestTarget.distance <= closestTarget.radius;
      const inRange = provinceMatch || radiusInRange;

      if (inRange) {
        const leadAssignCount = leadAssignments.length;
        const matchLabel = provinceMatch
          ? `Binnen bereik (${leadProv ? `provincie "${leadProv}" in ` : ''}target "${provinceMatch.label}")`
          : `Binnen bereik (${closestTarget!.distance}km)`;
        let reason: string;
        if (leadAssignCount >= 3) {
          reason = `${matchLabel} maar lead heeft al max 3 toewijzingen`;
        } else {
          reason = `${matchLabel}. Wacht op verdeling (klik "Verdeel leads" of wacht op cron).`;
        }
        potentialMatches.push({
          customer_id: custId,
          customer_name: cust.name,
          assigned: false,
          reason_not_assigned: reason,
          distance_km: provinceMatch ? 0 : closestTarget!.distance,
          target_label: provinceMatch ? provinceMatch.label : closestTarget!.label,
        });
      } else if (closestTarget) {
        potentialMatches.push({
          customer_id: custId,
          customer_name: cust.name,
          assigned: false,
          reason_not_assigned: `Buiten bereik: ${closestTarget.distance}km (max ${closestTarget.radius}km voor "${closestTarget.label}")`,
          distance_km: closestTarget.distance,
          target_label: closestTarget.label,
        });
      } else {
        const provTargets = custTargets.filter(t => (t.target_type || 'radius') === 'province');
        const radiusTargets = custTargets.filter(t => (t.target_type || 'radius') === 'radius');
        let reason: string;
        if (provTargets.length > 0 && radiusTargets.length > 0) {
          reason = hasCoords
            ? `Buiten bereik radius-targets en provincie "${leadProv || '(leeg)'}" niet in provincie-targets`
            : `Geen coördinaten voor radius-targets en provincie "${leadProv || '(leeg)'}" niet in provincie-targets`;
        } else if (provTargets.length > 0) {
          reason = `Provincie "${leadProv || '(leeg)'}" niet in targets`;
        } else {
          reason = 'Lead heeft geen coördinaten voor radius-targets';
        }
        potentialMatches.push({
          customer_id: custId,
          customer_name: cust.name,
          assigned: false,
          reason_not_assigned: reason,
        });
      }
    }

    return {
      id: lead.id,
      naam_klant: lead.naam_klant,
      email: lead.email,
      branch: lead.branch,
      postcode: lead.postcode,
      plaatsnaam: lead.plaatsnaam,
      has_coords: hasCoords,
      lat: lead.lat,
      lng: lead.lng,
      land: lead.land,
      created_at: lead.created_at,
      assignment_count: leadAssignments.length,
      assignments: leadAssignments.map(a => ({
        id: a.id,
        customer_name: (a.customers as any)?.name || 'Onbekend',
        customer_id: a.customer_id,
        distance_km: a.distance_km,
        assigned_at: a.assigned_at,
      })),
      potential_matches: potentialMatches,
    };
  });

  const summary = {
    total_leads: leads.length,
    leads_with_coords: leads.filter(l => l.lat != null && l.lng != null).length,
    leads_without_coords: leads.filter(l => l.lat == null || l.lng == null).length,
    total_assignments: assignments.length,
    active_batches: batches.filter(b => b.status === 'active').length,
    completed_batches: batches.filter(b => b.status === 'completed').length,
  };

  return NextResponse.json({ summary, leads: leadDetails, _debugScope });
}
