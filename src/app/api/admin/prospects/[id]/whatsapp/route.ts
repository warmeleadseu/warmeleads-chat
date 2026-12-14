import { NextRequest, NextResponse } from 'next/server';
import { createServerClient } from '@/lib/supabase';
import { verifyAdmin, unauthorized, forbidden } from '@/lib/adminAuth';
import { logAudit } from '@/lib/audit';
import { loadAccessibleProspect } from '@/lib/prospects';
import { pickFirstName } from '@/lib/email/templates/_helpers';
import { contactUrl } from '@/lib/contactverzoekServer';
import { isMobielNummer, whatsappLink, whatsappNummer, whatsappTekst, WHATSAPP_SOORT } from '@/lib/contactverzoek';

/**
 * WhatsApp na 3× voicemail. GET geeft de wa.me-link met het bericht al
 * ingevuld (namens de accountmanager van de prospect, anders wie kijkt).
 * De accountmanager verstuurt hem zelf vanaf zijn eigen telefoon; POST legt
 * alleen vast dat hij op de knop drukte.
 */

type Supa = ReturnType<typeof createServerClient>;

async function amNaam(supabase: Supa, amId: string | null, kijker: { id: string; name?: string | null }): Promise<string> {
  if (amId && amId !== kijker.id) {
    const { data } = await supabase.from('admin_users').select('name, is_active').eq('id', amId).maybeSingle();
    if (data && data.is_active !== false && data.name) return pickFirstName(String(data.name)) || String(data.name);
  }
  const naam = kijker.name || '';
  return pickFirstName(naam) || naam || 'WarmeLeads';
}

async function laatsteKeer(supabase: Supa, id: string): Promise<{ op: string; door: string | null } | null> {
  const { data } = await supabase
    .from('prospect_activities')
    .select('created_at, metadata')
    .eq('prospect_id', id)
    .eq('type', 'note')
    .contains('metadata', { soort: WHATSAPP_SOORT })
    .order('created_at', { ascending: false })
    .limit(1);
  const r = data?.[0];
  if (!r) return null;
  return { op: r.created_at as string, door: ((r.metadata as { door?: string } | null)?.door) ?? null };
}

async function laad(request: NextRequest, id: string) {
  const admin = await verifyAdmin(request);
  if (!admin) return { fout: unauthorized() } as const;
  const supabase = createServerClient();
  const access = await loadAccessibleProspect(supabase, admin, id);
  if (!access.ok || !access.prospect) {
    if (access.reason === 'forbidden') return { fout: forbidden() } as const;
    return { fout: NextResponse.json({ error: 'Prospect niet gevonden' }, { status: 404 }) } as const;
  }
  return { admin, supabase, prospect: access.prospect } as const;
}

export async function GET(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const r = await laad(request, id);
  if ('fout' in r) return r.fout;
  const { admin, supabase, prospect } = r;

  const nummer = whatsappNummer(prospect.phone as string | null);
  const verstuurd = await laatsteKeer(supabase, id);
  if (!nummer) return NextResponse.json({ nummer: null, mobiel: false, url: null, tekst: null, verstuurd });

  const tekst = whatsappTekst({
    voornaam: pickFirstName(String(prospect.contact_person ?? '')) || null,
    am: await amNaam(supabase, (prospect.account_manager_id as string | null) ?? null, admin),
    bedrijf: (prospect.company_name as string | null) ?? null,
    link: contactUrl(id),
  });
  return NextResponse.json({ nummer, mobiel: isMobielNummer(nummer), url: whatsappLink(nummer, tekst), tekst, verstuurd });
}

export async function POST(request: NextRequest, props: { params: Promise<{ id: string }> }) {
  const { id } = await props.params;
  const r = await laad(request, id);
  if ('fout' in r) return r.fout;
  const { admin, supabase, prospect } = r;

  const nummer = whatsappNummer(prospect.phone as string | null);
  if (!nummer) return NextResponse.json({ error: 'Geen bruikbaar telefoonnummer' }, { status: 400 });

  const { error } = await supabase.from('prospect_activities').insert({
    prospect_id: id,
    admin_user_id: admin.id,
    type: 'note',
    title: 'WhatsApp na 3× voicemail',
    body: `WhatsApp geopend naar +${nummer} met het contactverzoek (verstuurd vanaf de telefoon van ${admin.name || 'de accountmanager'}).`,
    metadata: { soort: WHATSAPP_SOORT, nummer, door: admin.name ?? null },
  });
  if (error) return NextResponse.json({ error: 'Vastleggen mislukt' }, { status: 500 });
  await supabase.from('prospects').update({ last_contacted_at: new Date().toISOString() }).eq('id', id);

  logAudit({ adminId: admin.id, adminName: admin.name, action: 'prospect.whatsapp', entityType: 'prospect', entityId: id, details: { soort: WHATSAPP_SOORT } });
  return NextResponse.json({ success: true, verstuurd: await laatsteKeer(supabase, id) });
}
