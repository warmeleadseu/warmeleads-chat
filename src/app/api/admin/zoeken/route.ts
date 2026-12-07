import { NextRequest, NextResponse } from 'next/server';
import { verifyAdmin, unauthorized } from '@/lib/adminAuth';
import { createServerClient } from '@/lib/supabase';
import { isAccountManagerScope } from '@/lib/prospects';
import {
  MIN_TEKENS,
  PER_SOORT,
  factuurItem,
  factuurTerm,
  klantFilter,
  klantItem,
  leadFilter,
  leadItem,
  prospectFilter,
  prospectItem,
  type ZoekItem,
} from '@/lib/zoeken';

/**
 * GET ?q= — zoekt in klanten, leads, prospects en facturen (Ctrl+K in het CRM).
 * Een accountmanager ziet alleen eigen klanten, de leads van die klanten,
 * eigen prospects en facturen van eigen klanten; net als op de losse pagina's.
 */
export async function GET(request: NextRequest) {
  const admin = await verifyAdmin(request);
  if (!admin) return unauthorized();

  const q = (request.nextUrl.searchParams.get('q') ?? '').trim().slice(0, 100);
  if (q.length < MIN_TEKENS) return NextResponse.json({ items: [] });

  const supabase = createServerClient();
  const am = isAccountManagerScope(admin);

  let mijnKlanten: string[] | null = null;
  if (am) {
    const { data } = await supabase.from('customers').select('id').eq('account_manager_id', admin.id);
    mijnKlanten = (data ?? []).map(r => r.id as string);
  }

  const klanten = async (): Promise<ZoekItem[]> => {
    let qy = supabase.from('customers').select('id, name, contact_person, email, is_active').or(klantFilter(q));
    if (am) qy = qy.eq('account_manager_id', admin.id);
    const { data, error } = await qy.order('name').limit(PER_SOORT);
    if (error) console.error('[zoeken] klanten', error.message);
    return (data ?? []).map(klantItem);
  };

  const leads = async (): Promise<ZoekItem[]> => {
    if (am && mijnKlanten?.length === 0) return [];
    /* Voor een accountmanager ruimer ophalen en daarna filteren op eigen klanten. */
    const { data, error } = await supabase
      .from('leads')
      .select('id, naam_klant, email, telefoonnummer, plaatsnaam, branch, created_at')
      .or(leadFilter(q))
      .order('created_at', { ascending: false })
      .limit(am ? 40 : PER_SOORT);
    if (error) console.error('[zoeken] leads', error.message);
    let rijen = data ?? [];
    if (am && rijen.length > 0) {
      const { data: toew } = await supabase
        .from('lead_assignments').select('lead_id')
        .in('lead_id', rijen.map(r => r.id)).in('customer_id', mijnKlanten ?? []);
      const mag = new Set((toew ?? []).map(t => t.lead_id as string));
      rijen = rijen.filter(r => mag.has(r.id as string));
    }
    return rijen.slice(0, PER_SOORT).map(leadItem);
  };

  const prospects = async (): Promise<ZoekItem[]> => {
    let qy = supabase.from('prospects').select('id, company_name, contact_person, city').or(prospectFilter(q));
    if (am) qy = qy.eq('account_manager_id', admin.id);
    const { data, error } = await qy.order('company_name').limit(PER_SOORT);
    if (error) console.error('[zoeken] prospects', error.message);
    return (data ?? []).map(prospectItem);
  };

  const facturen = async (): Promise<ZoekItem[]> => {
    const nr = factuurTerm(q);
    if (!nr) return [];
    if (am && mijnKlanten?.length === 0) return [];
    let qy = supabase
      .from('invoices').select('id, invoice_number, customer_id, customer_name, total_incl_btw, status')
      .ilike('invoice_number', `%${nr}%`);
    if (am) qy = qy.in('customer_id', mijnKlanten ?? []);
    const { data, error } = await qy.order('created_at', { ascending: false }).limit(PER_SOORT);
    if (error) console.error('[zoeken] facturen', error.message);
    return (data ?? []).map(factuurItem);
  };

  const [k, l, p, f] = await Promise.all([klanten(), leads(), prospects(), facturen()]);
  return NextResponse.json({ items: [...k, ...l, ...p, ...f] }, { headers: { 'Cache-Control': 'no-store' } });
}
