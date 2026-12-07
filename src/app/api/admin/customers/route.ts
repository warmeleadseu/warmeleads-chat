import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase';
import { verifyAdmin, unauthorized, forbidden } from '@/lib/adminAuth';
import { adminCanAccessCustomer } from '@/lib/permissions';
import bcrypt from 'bcryptjs';
import { logAudit } from '@/lib/audit';
import { buildPhoneSearchIlikeClauses, sanitizePostgrestIlike } from '@/lib/phoneSearch';
import { sanitizeCustomerWritePayload, customersHaveCountryColumn } from '@/lib/customerCountrySupport';
import { recalcOpenInvoicesForCustomer } from '@/lib/recalcOpenInvoices';
import { enrichCustomersWithCounts } from '@/lib/adminCustomerEnrichment';
import {
  applyCustomerBranchesChange,
  branchesChanged,
  normalizeCustomerBranchSlugs,
  validateCustomerBranchSlugs,
} from '@/lib/customerBranches';
import { validateVatIdForCountry } from '@/lib/invoiceVat';
import { brancheKeuringNodig, btwKeuringNodig } from '@/lib/customerUpdateValidation';

const DEFAULT_LIMIT = 25;
const MAX_LIMIT = 100;

export async function GET(request: NextRequest) {
  const admin = await verifyAdmin(request);
  if (!admin) return unauthorized();

  const supabase = createServerClient();
  const url = request.nextUrl;

  const page = Math.max(1, parseInt(url.searchParams.get('page') || '1'));
  const limit = Math.min(MAX_LIMIT, Math.max(1, parseInt(url.searchParams.get('limit') || String(DEFAULT_LIMIT))));
  const search = (url.searchParams.get('search') || '').trim();
  const status = url.searchParams.get('status') || 'all';
  const sort = url.searchParams.get('sort') || 'name';
  const order = url.searchParams.get('order') || 'asc';

  const now = new Date();
  const sevenDaysAgo = new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000).toISOString();

  let countQuery = supabase.from('customers').select('id', { count: 'exact', head: true });
  let dataQuery = supabase.from('customers').select('*');

  if (admin.role === 'accountmanager') {
    countQuery = countQuery.eq('account_manager_id', admin.id);
    dataQuery = dataQuery.eq('account_manager_id', admin.id);
  }

  if (search) {
    const sanitized = sanitizePostgrestIlike(search);
    const parts = [
      `name.ilike.%${sanitized}%`,
      `contact_person.ilike.%${sanitized}%`,
      `email.ilike.%${sanitized}%`,
      `city.ilike.%${sanitized}%`,
      ...buildPhoneSearchIlikeClauses('phone', search),
    ];
    const searchFilter = parts.join(',');
    countQuery = countQuery.or(searchFilter);
    dataQuery = dataQuery.or(searchFilter);
  }

  if (status === 'active') {
    countQuery = countQuery.eq('portal_active', true).not('password_hash', 'is', null).or(`last_seen_at.gte.${sevenDaysAgo},last_login_at.gte.${sevenDaysAgo}`);
    dataQuery = dataQuery.eq('portal_active', true).not('password_hash', 'is', null).or(`last_seen_at.gte.${sevenDaysAgo},last_login_at.gte.${sevenDaysAgo}`);
  } else if (status === 'never') {
    countQuery = countQuery.eq('portal_active', true).not('password_hash', 'is', null).is('last_login_at', null);
    dataQuery = dataQuery.eq('portal_active', true).not('password_hash', 'is', null).is('last_login_at', null);
  } else if (status === 'inactive') {
    countQuery = countQuery.not('last_login_at', 'is', null).or(`last_seen_at.lte.${thirtyDaysAgo},and(last_seen_at.is.null,last_login_at.lte.${thirtyDaysAgo})`);
    dataQuery = dataQuery.not('last_login_at', 'is', null).or(`last_seen_at.lte.${thirtyDaysAgo},and(last_seen_at.is.null,last_login_at.lte.${thirtyDaysAgo})`);
  }

  const allowedSorts: Record<string, string> = {
    name: 'name',
    created: 'created_at',
    last_login: 'last_seen_at',
    login_count: 'login_count',
  };
  const sortCol = allowedSorts[sort] || 'name';
  const asc = order !== 'desc';

  dataQuery = dataQuery
    .order(sortCol, { ascending: asc, nullsFirst: false })
    .range((page - 1) * limit, page * limit - 1);

  const [{ count: totalCount }, { data: customers, error }] = await Promise.all([
    countQuery,
    dataQuery,
  ]);

  if (error) {
    return NextResponse.json({ error: 'Klanten ophalen mislukt' }, { status: 500 });
  }

  const total = totalCount || 0;

  const enriched = await enrichCustomersWithCounts(
    supabase,
    (customers || []) as Array<Record<string, unknown> & { id: string; password_hash?: string | null }>,
  );

  let kpis = undefined;
  if (page === 1) {
    let kpiBase = supabase.from('customers').select('id, portal_active, password_hash, last_login_at, last_seen_at, login_count, is_active', { count: 'exact' });
    if (admin.role === 'accountmanager') {
      kpiBase = kpiBase.eq('account_manager_id', admin.id);
    }
    const { data: allForKpi } = await kpiBase;
    if (allForKpi) {
      const portalUsers = allForKpi.filter(c => c.portal_active && c.password_hash);
      const active7d = portalUsers.filter(c => {
        const seen = c.last_seen_at ? new Date(c.last_seen_at).getTime() : 0;
        const login = c.last_login_at ? new Date(c.last_login_at).getTime() : 0;
        return Math.max(seen, login) > Date.now() - 7 * 24 * 60 * 60 * 1000;
      });
      const neverLogged = portalUsers.filter(c => !c.last_login_at || !c.login_count);
      const churning = portalUsers.filter(c => {
        if (!c.last_login_at) return false;
        const seen = c.last_seen_at ? new Date(c.last_seen_at).getTime() : 0;
        const login = c.last_login_at ? new Date(c.last_login_at).getTime() : 0;
        return Math.max(seen, login) < Date.now() - 30 * 24 * 60 * 60 * 1000;
      });
      kpis = {
        totalCustomers: allForKpi.length,
        activeCustomers: allForKpi.filter(c => c.is_active).length,
        portalUsers: portalUsers.length,
        active7d: active7d.length,
        neverLoggedIn: neverLogged.length,
        churning: churning.length,
      };
    }
  }

  return NextResponse.json({
    customers: enriched,
    total,
    page,
    totalPages: Math.ceil(total / limit),
    limit,
    kpis,
  });
}

export async function POST(request: NextRequest) {
  const admin = await verifyAdmin(request);
  if (!admin) return unauthorized();

  try {
    const body = await request.json();
    if (!body.name) {
      return NextResponse.json({ error: 'Bedrijfsnaam is verplicht' }, { status: 400 });
    }

    const { password, ...rest } = body;

    if (typeof rest.email === 'string') {
      rest.email = rest.email.toLowerCase().trim();
    }

    if (password) {
      rest.password_hash = await bcrypt.hash(password, 12);
    }

    if (admin.role === 'accountmanager' && !rest.account_manager_id) {
      rest.account_manager_id = admin.id;
    }

    /* Alleen een superadmin maakt een interne klant aan. */
    if ('intern' in rest) {
      if (admin.role !== 'superadmin') delete rest.intern;
      else rest.intern = rest.intern === true;
    }

    /* Direct leveren bij aanmaken: alleen superadmin en admin. */
    delete rest.direct_leveren_sinds;
    if (admin.role === 'accountmanager' || typeof rest.leadbevestiging !== 'boolean') delete rest.leadbevestiging;
    let directBijAanmaken = false;
    if ('direct_leveren' in rest) {
      if (admin.role !== 'accountmanager' && rest.direct_leveren !== true && rest.direct_leveren !== false) {
        return NextResponse.json({ error: 'Direct leveren moet aan of uit staan' }, { status: 400 });
      }
      if (admin.role === 'accountmanager' || rest.direct_leveren !== true) delete rest.direct_leveren;
      else { rest.direct_leveren = true; rest.direct_leveren_sinds = new Date().toISOString(); directBijAanmaken = true; }
    }

    const supabase = createServerClient();

    if ('branches' in rest) {
      const validated = await validateCustomerBranchSlugs(
        supabase,
        normalizeCustomerBranchSlugs(rest.branches),
      );
      if (!validated.ok) {
        return NextResponse.json({ error: validated.error }, { status: 400 });
      }
      rest.branches = validated.slugs;
    } else {
      return NextResponse.json({ error: 'Selecteer minimaal één branche' }, { status: 400 });
    }

    if ('vat_id' in rest) {
      const v = validateVatIdForCountry(rest.country as string | null | undefined, rest.vat_id as string | null | undefined);
      if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
      rest.vat_id = v.vat_id;
    }

    const insertPayload = await sanitizeCustomerWritePayload(supabase, rest);
    const { data, error } = await supabase.from('customers').insert(insertPayload).select().single();

    if (error) {
      return NextResponse.json({ error: 'Klant aanmaken mislukt', details: error.message }, { status: 500 });
    }
    logAudit({ adminId: admin.id, adminName: admin.name, action: 'create_customer', entityType: 'customer', entityId: data.id, details: { name: data.name } });
    if (directBijAanmaken) {
      await logAudit({
        adminId: admin.id, adminName: admin.name ?? null, action: 'direct_leveren_klant', entityType: 'customer', entityId: data.id,
        details: { van: 'uit', naar: 'aan', customer_name: data.name ?? null },
      });
    }
    return NextResponse.json({ success: true, customer: { ...data, password_hash: undefined, portal_password: undefined } });
  } catch {
    return NextResponse.json({ error: 'Ongeldige data' }, { status: 400 });
  }
}

export async function PUT(request: NextRequest) {
  const admin = await verifyAdmin(request);
  if (!admin) return unauthorized();

  try {
    const { id, password, ...rawUpdates } = await request.json();
    if (!id) return NextResponse.json({ error: 'ID is verplicht' }, { status: 400 });

    // AM-scoping: een accountmanager mag alleen eigen klanten bewerken.
    if (!(await adminCanAccessCustomer(admin, id))) return forbidden();

    // demo_mode kantelt alleen via de Mollie-webhook (eerste betaalde batch) of het registratie-endpoint.
    // Voorkom dat een admin-PUT per ongeluk een demo-portaal ontdoet van zijn demo-status.
    const { demo_mode: _ignoredDemoMode, ...updates } = rawUpdates as Record<string, unknown>;
    void _ignoredDemoMode;

    /* "Interne klant" bepaalt of batches als omzet tellen in de winst per
       batch; alleen een superadmin mag dat wijzigen. */
    if ('intern' in updates) {
      if (admin.role !== 'superadmin') delete updates.intern;
      else updates.intern = updates.intern === true;
    }

    /* Doorlopend op factuur gaat alleen via de eigen route (met bevestigingsmail
       aan de klant), nooit mee met het opslaan van de klantkaart. */
    delete updates.doorlopend;
    delete updates.doorlopend_sinds;
    delete updates.doorlopend_door;

    /* Direct leveren: alleen superadmin en admin. De datum van aanzetten is
       het begin van de "na"-periode in de vergelijking. */
    delete updates.direct_leveren_sinds;
    let directWijziging: boolean | null = null;
    if ('direct_leveren' in updates) {
      if (admin.role === 'accountmanager') delete updates.direct_leveren;
      else if (typeof updates.direct_leveren !== 'boolean') {
        return NextResponse.json({ error: 'Direct leveren moet aan of uit staan' }, { status: 400 });
      } else {
        directWijziging = updates.direct_leveren;
      }
    }

    /* Leadbevestiging (proef): alleen superadmin en admin. De klantnaam komt in
       een mail aan de aanvrager, dus dit is bewust geen accountmanagerknop. */
    let bevestigingWijziging: boolean | null = null;
    if ('leadbevestiging' in updates) {
      if (admin.role === 'accountmanager') delete updates.leadbevestiging;
      else if (typeof updates.leadbevestiging !== 'boolean') {
        return NextResponse.json({ error: 'Leadbevestiging moet aan of uit staan' }, { status: 400 });
      } else {
        bevestigingWijziging = updates.leadbevestiging;
      }
    }

    if (password) {
      updates.password_hash = await bcrypt.hash(password as string, 12);
    }

    if (typeof updates.email === 'string') {
      updates.email = updates.email.toLowerCase().trim();
    }

    const supabase = createServerClient();

    const hasCountryColumn = await customersHaveCountryColumn(supabase);
    const beforeSelect = hasCountryColumn ? 'country, vat_id, branches, direct_leveren' : 'vat_id, branches, direct_leveren';
    const { data: before } = await supabase
      .from('customers')
      .select(beforeSelect)
      .eq('id', id)
      .maybeSingle<{ country?: string | null; vat_id?: string | null; branches?: string[] | null; direct_leveren?: boolean | null }>();

    if (directWijziging !== null) {
      if (directWijziging === (before?.direct_leveren === true)) {
        /* Ongewijzigd (het formulier stuurt alles mee): datum laten staan. */
        delete updates.direct_leveren;
        directWijziging = null;
      } else {
        updates.direct_leveren_sinds = directWijziging ? new Date().toISOString() : null;
      }
    }

    /**
     * Valideer alleen wat de bewerker daadwerkelijk verandert.
     *
     * Het bewerkformulier stuurt altijd het complete klantobject mee, ook de
     * velden die niemand heeft aangeraakt. Zonder deze vergelijking wordt
     * bestaande, historisch foute data bij elke opslag opnieuw gekeurd, en
     * blokkeert die dus ook het wijzigen van een e-mailadres of telefoonnummer.
     * Een klant met een oude partner-branche of met rommel in vat_id was
     * daardoor helemaal niet meer te bewerken.
     *
     * Wie de waarde wél wijzigt, krijgt onverkort dezelfde controle.
     */
    if ('branches' in updates) {
      const ingediend = normalizeCustomerBranchSlugs(updates.branches);
      const opgeslagen = normalizeCustomerBranchSlugs(before?.branches);
      if (brancheKeuringNodig(opgeslagen, ingediend)) {
        const validated = await validateCustomerBranchSlugs(supabase, ingediend);
        if (!validated.ok) {
          return NextResponse.json({ error: validated.error }, { status: 400 });
        }
        updates.branches = validated.slugs;
      } else {
        // Ongewijzigd: laat staan zoals het in de database staat.
        updates.branches = opgeslagen;
      }
    }

    if ('vat_id' in updates) {
      const nextCountry = 'country' in updates
        ? (updates.country as string | null | undefined)
        : (before?.country ?? null);
      const moetKeuren = btwKeuringNodig({
        vatOpgeslagen: before?.vat_id ?? null,
        vatIngediend: updates.vat_id as string | null | undefined,
        landOpgeslagen: before?.country ?? null,
        landIngediend: updates.country as string | null | undefined,
        landMeegestuurd: 'country' in updates,
      });

      if (moetKeuren) {
        const v = validateVatIdForCountry(
          nextCountry,
          updates.vat_id as string | null | undefined,
        );
        if (!v.ok) return NextResponse.json({ error: v.error }, { status: 400 });
        updates.vat_id = v.vat_id;
      } else {
        updates.vat_id = before?.vat_id ?? null;
      }
    }

    const updatePayload = await sanitizeCustomerWritePayload(supabase, updates);
    /* Niets te wijzigen (bijvoorbeeld twee keer dezelfde schakelaar): een lege
       update geeft in PostgREST geen rij terug en zou als fout eindigen. */
    if (Object.keys(updatePayload).length === 0) {
      const { data: huidig, error: leesFout } = await supabase.from('customers').select().eq('id', id).maybeSingle();
      if (leesFout || !huidig) return NextResponse.json({ error: 'Klant niet gevonden' }, { status: 404 });
      return NextResponse.json({ success: true, customer: { ...huidig, password_hash: undefined, portal_password: undefined }, recalced_invoices: [], branch_change: null });
    }
    const { data, error } = await supabase.from('customers').update(updatePayload).eq('id', id).select().single();
    if (!error && bevestigingWijziging !== null) {
      await logAudit({
        adminId: admin.id,
        adminName: admin.name ?? null,
        action: 'leadbevestiging_klant',
        entityType: 'customer',
        entityId: id,
        details: { naar: bevestigingWijziging ? 'aan' : 'uit', customer_name: (data as { name?: string } | null)?.name ?? null },
      });
    }
    if (!error && directWijziging !== null) {
      await logAudit({
        adminId: admin.id,
        adminName: admin.name ?? null,
        action: 'direct_leveren_klant',
        entityType: 'customer',
        entityId: id,
        details: { van: directWijziging ? 'uit' : 'aan', naar: directWijziging ? 'aan' : 'uit', customer_name: (data as { name?: string } | null)?.name ?? null },
      });
    }

    if (error) {
      /* De oorzaak werd hier weggegooid, waardoor "Bijwerken mislukt" jarenlang
         niet te herleiden was. Log hem met context en geef de melding van
         Postgres mee; die is voor een beheerder bruikbaar en bevat geen
         gegevens van derden. */
      console.error('[admin/customers PUT] update mislukt', {
        customerId: id,
        adminId: admin.id,
        velden: Object.keys(updatePayload),
        code: error.code,
        message: error.message,
        details: error.details,
        hint: error.hint,
      });
      return NextResponse.json(
        { error: `Bijwerken mislukt: ${error.message}` },
        { status: 500 },
      );
    }

    let branchChangeMeta: Awaited<ReturnType<typeof applyCustomerBranchesChange>> | null = null;
    if ('branches' in updates) {
      const prevBranches = normalizeCustomerBranchSlugs(before?.branches);
      const nextBranches = normalizeCustomerBranchSlugs(data.branches);
      if (branchesChanged(prevBranches, nextBranches)) {
        try {
          branchChangeMeta = await applyCustomerBranchesChange(
            supabase,
            id,
            prevBranches,
            nextBranches,
          );
          logAudit({
            adminId: admin.id,
            adminName: admin.name,
            action: 'customer.branches_updated',
            entityType: 'customer',
            entityId: id,
            details: {
              from: prevBranches,
              to: nextBranches,
              warnings: branchChangeMeta.warnings,
            },
          });
        } catch (e) {
          console.error('[admin/customers PUT] branch sync failed:', e);
        }
      }
    }

    let recalcedInvoices: Awaited<ReturnType<typeof recalcOpenInvoicesForCustomer>> = [];
    // Vergelijk de feitelijke kolomwaarden vóór/na de update om strikte tekst-mismatches
    // (case, whitespace, undefined-vs-null) te omzeilen. Recalc is goedkoop en idempotent.
    const after = data as { country?: string | null; vat_id?: string | null } | null;
    const normCountry = (v: unknown) => {
      const s = typeof v === 'string' ? v.trim().toUpperCase() : '';
      return s === 'BE' ? 'BE' : 'NL';
    };
    const normVatId = (v: unknown) => {
      const s = typeof v === 'string' ? v.trim() : '';
      return s.length > 0 ? s.toUpperCase() : null;
    };
    const countryChanged = hasCountryColumn
      && normCountry(before?.country) !== normCountry(after?.country);
    const vatIdChanged = normVatId(before?.vat_id) !== normVatId(after?.vat_id);
    if (countryChanged || vatIdChanged) {
      try {
        recalcedInvoices = await recalcOpenInvoicesForCustomer(supabase, id);
        if (recalcedInvoices.length > 0) {
          await logAudit({
            adminId: admin.id ?? null,
            adminName: admin.name ?? admin.email ?? null,
            action: 'invoices.recalc_after_customer_country_change',
            entityType: 'customer',
            entityId: id,
            details: {
              count: recalcedInvoices.length,
              invoices: recalcedInvoices,
              changed: { country: countryChanged, vat_id: vatIdChanged },
            },
          });
        }
      } catch (e) {
        console.error('[admin/customers PUT] recalc open invoices failed:', e);
      }
    }

    return NextResponse.json({
      success: true,
      customer: { ...data, password_hash: undefined, portal_password: undefined },
      recalced_invoices: recalcedInvoices,
      branch_change: branchChangeMeta,
    });
  } catch (e) {
    /* Ving eerder elke uitzondering af als "Ongeldige data" zonder spoor. */
    console.error('[admin/customers PUT] onverwachte fout', e);
    const message = e instanceof Error ? e.message : 'Ongeldige data';
    return NextResponse.json({ error: `Opslaan mislukt: ${message}` }, { status: 400 });
  }
}

export async function DELETE(request: NextRequest) {
  const admin = await verifyAdmin(request);
  if (!admin) return unauthorized();
  // Klanten verwijderen is een onomkeerbare actie: alleen superadmin.
  if (admin.role !== 'superadmin') return forbidden();

  try {
    const { id } = await request.json();
    if (!id) return NextResponse.json({ error: 'ID is verplicht' }, { status: 400 });

    const supabase = createServerClient();
    const { error } = await supabase.from('customers').delete().eq('id', id);

    if (error) {
      return NextResponse.json({ error: 'Verwijderen mislukt' }, { status: 500 });
    }
    logAudit({ adminId: admin.id, adminName: admin.name, action: 'delete_customer', entityType: 'customer', entityId: id });
    return NextResponse.json({ success: true });
  } catch {
    return NextResponse.json({ error: 'Ongeldige data' }, { status: 400 });
  }
}
