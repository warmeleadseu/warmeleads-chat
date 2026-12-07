import type { SupabaseClient } from '@supabase/supabase-js';
import { dispatchEmail } from './email';
import { logLeadActivity } from './leadActivities';
import { sendPushToCustomer } from './pushNotification';
import { TERUGBELLEN } from './terugbellen';
import {
  MAX_DAGEN_OUD, MAX_REACTIES, MAX_UREN_NA_LEVERING, WACHT_MINUTEN,
  bevestigingsMail, binnenVerzendvenster, bruikbaarAdres, toonNummer, zelfdeNummer,
  type Bevestiging,
} from './leadbevestiging';

/** Migratie 208 nog niet toegepast: tabel of kolom bestaat niet. */
export const migratie208Ontbreekt = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && (e.code === '42P01' || e.code === '42703' || e.code === 'PGRST205' || e.code === 'PGRST204' || /lead_bevestigingen|leadbevestiging/.test(e.message ?? ''));

type Een<T> = T | T[] | null;
const een = <T,>(v: Een<T>): T | null => (Array.isArray(v) ? v[0] ?? null : v);

/** Echte leveringen; demo's en exports voor eigen gebruik niet. */
const ECHTE_BRONNEN = ['distribution', 'bulk_assign'];
/* Statussen waarbij de klant nog moet bellen: alleen dan verandert een gekozen belmoment iets. */
const NOG_TE_BELLEN = new Set(['nieuw', 'gecontacteerd', 'geen_gehoor', 'terugbellen', null as unknown as string]);

type KlantRij = { id: string; name: string | null; intern: boolean | null; is_active: boolean | null };

export type VerzendResultaat = { bekeken: number; verstuurd: number; mislukt: number; overgeslagen: number; buitenVenster?: boolean; migratieOntbreekt?: boolean };

/**
 * Verstuurt de bevestigingsmails die klaarstaan: leads die tussen 3 minuten en
 * 16 uur geleden zijn geleverd uit een batch met leadbevestiging, en nog geen
 * mail kregen. Elke lead wordt vóór het versturen geclaimd (unieke lead_id),
 * dus ook bij twee rondes tegelijk gaat er nooit meer dan één mail uit.
 */
export async function verstuurBevestigingen(
  supabase: SupabaseClient,
  opts: { nu?: Date; max?: number; tijdBudgetMs?: number } = {},
): Promise<VerzendResultaat> {
  const nu = opts.nu ?? new Date();
  const max = opts.max ?? 40;
  const start = Date.now();
  const r: VerzendResultaat = { bekeken: 0, verstuurd: 0, mislukt: 0, overgeslagen: 0 };
  if (!binnenVerzendvenster(nu)) return { ...r, buitenVenster: true };

  const tot = new Date(nu.getTime() - WACHT_MINUTEN * 60_000).toISOString();
  const vanaf = new Date(nu.getTime() - MAX_UREN_NA_LEVERING * 3_600_000).toISOString();

  /* Alleen batches waarbij het handmatig is aangevinkt. Ook een net afgeronde
     batch telt nog mee: zijn laatste leads zijn misschien net geleverd. */
  const { data: batches, error: batchFout } = await supabase
    .from('customer_batches').select('id').eq('leadbevestiging', true);
  if (batchFout) {
    if (migratie208Ontbreekt(batchFout)) return { ...r, migratieOntbreekt: true };
    throw new Error(`batches: ${batchFout.message}`);
  }
  const batchIds = (batches ?? []).map(b => b.id as string);
  if (batchIds.length === 0) return r;

  const { data: toewijzingen, error } = await supabase
    .from('lead_assignments')
    .select('lead_id')
    .in('batch_id', batchIds)
    .in('source', ECHTE_BRONNEN)
    .gte('assigned_at', vanaf)
    .lte('assigned_at', tot)
    .order('assigned_at')
    .limit(500);
  if (error) throw new Error(`toewijzingen: ${error.message}`);
  const kandidaten = [...new Set((toewijzingen ?? []).map(t => t.lead_id as string))];
  if (kandidaten.length === 0) return r;

  const { data: alGedaan, error: bevFout } = await supabase
    .from('lead_bevestigingen').select('lead_id').in('lead_id', kandidaten);
  if (bevFout) {
    if (migratie208Ontbreekt(bevFout)) return { ...r, migratieOntbreekt: true };
    throw new Error(`bevestigingen: ${bevFout.message}`);
  }
  const gedaan = new Set((alGedaan ?? []).map(b => b.lead_id as string));
  const open = kandidaten.filter(id => !gedaan.has(id)).slice(0, max);

  for (const leadId of open) {
    if (opts.tijdBudgetMs && Date.now() - start > opts.tijdBudgetMs) break;
    r.bekeken++;
    const uitkomst = await verstuurEen(supabase, leadId, nu, new Set(batchIds));
    r[uitkomst]++;
  }
  return r;
}

async function verstuurEen(supabase: SupabaseClient, leadId: string, nu: Date, metBevestiging: Set<string>): Promise<'verstuurd' | 'mislukt' | 'overgeslagen'> {
  const { data: lead } = await supabase
    .from('leads')
    .select('id, naam_klant, email, telefoonnummer, branch, created_at, toestemming_ingetrokken_op')
    .eq('id', leadId)
    .maybeSingle();
  const { data: rijen } = await supabase
    .from('lead_assignments')
    .select('customer_id, source, batch_id, customers!inner(id, name, intern, is_active)')
    .eq('lead_id', leadId);

  const genoemd = new Map<string, string>();
  for (const rij of rijen ?? []) {
    const k = een(rij.customers as Een<KlantRij>);
    if (!k || !ECHTE_BRONNEN.includes(rij.source as string)) continue;
    /* Alleen bedrijven die de lead uit een aangevinkte batch kregen, worden genoemd. */
    if (!metBevestiging.has(rij.batch_id as string) || k.intern === true || k.is_active === false) continue;
    const naam = (k.name ?? '').trim();
    if (naam) genoemd.set(k.id, naam);
  }

  const email = bruikbaarAdres(lead?.email);
  const oud = lead?.created_at ? nu.getTime() - new Date(lead.created_at as string).getTime() > MAX_DAGEN_OUD * 86_400_000 : true;
  const reden =
    !lead ? 'lead niet gevonden'
      : lead.toestemming_ingetrokken_op ? 'toestemming ingetrokken'
        : !email ? 'geen bruikbaar e-mailadres'
          : oud ? 'aanvraag te oud'
            : genoemd.size === 0 ? 'geen batch met leadbevestiging'
              : null;

  /* Claimen: wie de rij niet kan invoegen, was te laat (of de lead is al gedaan). */
  const { error: claimFout } = await supabase.from('lead_bevestigingen').insert({
    lead_id: leadId, email, klant_ids: [...genoemd.keys()],
    status: reden ? 'mislukt' : 'verzenden', fout: reden,
  });
  if (claimFout) return 'overgeslagen';
  if (reden) return 'overgeslagen';

  const mail = bevestigingsMail({
    leadId, naam: lead!.naam_klant as string | null, branch: lead!.branch as string | null,
    bedrijven: [...genoemd.values()], nummer: lead!.telefoonnummer as string | null,
  });
  const res = await dispatchEmail(email!, mail.subject, mail.html, {
    type: 'leadbevestiging', toName: (lead!.naam_klant as string | null) ?? undefined,
    replyTo: 'info@warmeleads.eu', bodyText: mail.text,
    metadata: { lead_id: leadId, klant_ids: [...genoemd.keys()] },
  });
  await supabase.from('lead_bevestigingen').update({
    status: res.ok ? 'verstuurd' : 'mislukt',
    verstuurd_op: res.ok ? new Date().toISOString() : null,
    fout: res.ok ? null : (res.error ?? 'versturen mislukt').slice(0, 300),
    updated_at: new Date().toISOString(),
  }).eq('lead_id', leadId);
  return res.ok ? 'verstuurd' : 'mislukt';
}

/* ---------- Antwoord van de aanvrager ---------- */

export type PubliekeStand = {
  voornaam: string | null;
  bedrijven: string[];
  branch: string | null;
  nummer: string;
  nummerStatus: 'bevestigd' | 'ander_nummer' | null;
  voorkeurTekst: string | null;
  ingetrokken: boolean;
};

type BevRij = {
  lead_id: string; klant_ids: string[] | null; status: string; nummer: string | null; oud_nummer: string | null;
  nieuw_nummer: string | null; voorkeur_op: string | null; voorkeur_tekst: string | null; reacties: number | null;
};

async function laadRij(supabase: SupabaseClient, leadId: string) {
  const { data: bev, error } = await supabase
    .from('lead_bevestigingen')
    .select('lead_id, klant_ids, status, nummer, oud_nummer, nieuw_nummer, voorkeur_op, voorkeur_tekst, reacties')
    .eq('lead_id', leadId)
    .maybeSingle();
  if (error || !bev || bev.status !== 'verstuurd') return null;
  const { data: lead } = await supabase
    .from('leads').select('id, naam_klant, telefoonnummer, branch, toestemming_ingetrokken_op').eq('id', leadId).maybeSingle();
  if (!lead) return null;
  const ids = (bev.klant_ids as string[] | null) ?? [];
  const { data: klanten } = ids.length
    ? await supabase.from('customers').select('id, name').in('id', ids)
    : { data: [] as { id: string; name: string | null }[] };
  const namen = ids.map(id => (klanten ?? []).find(k => k.id === id)?.name?.trim()).filter((n): n is string => !!n);
  return { bev: bev as BevRij, lead, namen };
}

export async function publiekeStand(supabase: SupabaseClient, leadId: string): Promise<PubliekeStand | null> {
  const r = await laadRij(supabase, leadId);
  if (!r) return null;
  const vn = ((r.lead.naam_klant as string | null) ?? '').trim().split(/\s+/)[0] || null;
  return {
    voornaam: vn,
    bedrijven: r.namen,
    branch: (r.lead.branch as string | null) ?? null,
    nummer: toonNummer(r.lead.telefoonnummer as string | null),
    nummerStatus: (r.bev.nummer as PubliekeStand['nummerStatus']) ?? null,
    voorkeurTekst: r.bev.voorkeur_tekst,
    ingetrokken: !!r.lead.toestemming_ingetrokken_op,
  };
}

export type Reactie =
  | { soort: 'ja' }
  | { soort: 'nummer'; nummer: string }
  | { soort: 'moment'; iso: string; tekst: string };

/**
 * Legt het antwoord vast en laat het de klanten weten: een ander nummer komt
 * direct op de lead (het oude blijft bewaard), een belmoment wordt een
 * terugbelmoment in het portaal. Push alleen bij nieuws, niet bij "klopt".
 */
export async function verwerkReactie(
  supabase: SupabaseClient,
  leadId: string,
  reactie: Reactie,
): Promise<{ ok: true; stand: PubliekeStand } | { ok: false; fout: string; status: number }> {
  const r = await laadRij(supabase, leadId);
  if (!r) return { ok: false, fout: 'Deze link werkt niet meer', status: 404 };
  if (r.lead.toestemming_ingetrokken_op) return { ok: false, fout: 'Je gegevens worden niet meer doorgegeven', status: 409 };
  if ((r.bev.reacties ?? 0) >= MAX_REACTIES) return { ok: false, fout: 'Je hebt dit al vaak aangepast. Mail ons gerust via info@warmeleads.eu.', status: 429 };

  const nu = new Date().toISOString();
  const bijwerken: Record<string, unknown> = { reacties: (r.bev.reacties ?? 0) + 1, gereageerd_op: nu, updated_at: nu };
  const klantIds = r.bev.klant_ids ?? [];
  const naam = (r.lead.naam_klant as string | null) ?? 'De lead';
  const huidig = r.lead.telefoonnummer as string | null;

  if (reactie.soort === 'ja') {
    bijwerken.nummer = 'bevestigd';
  } else if (reactie.soort === 'nummer') {
    if (zelfdeNummer(reactie.nummer, huidig)) {
      bijwerken.nummer = 'bevestigd';
    } else {
      bijwerken.nummer = 'ander_nummer';
      bijwerken.nieuw_nummer = reactie.nummer;
      /* Het allereerste nummer bewaren, ook als iemand twee keer verbetert. */
      bijwerken.oud_nummer = r.bev.oud_nummer ?? huidig;
      const { error } = await supabase.from('leads').update({ telefoonnummer: reactie.nummer, phone_valid: true }).eq('id', leadId);
      if (error) return { ok: false, fout: 'Opslaan mislukt, probeer het nog eens', status: 500 };
    }
  } else {
    bijwerken.voorkeur_op = reactie.iso;
    bijwerken.voorkeur_tekst = reactie.tekst;
  }

  const { error } = await supabase.from('lead_bevestigingen').update(bijwerken).eq('lead_id', leadId);
  if (error) return { ok: false, fout: 'Opslaan mislukt, probeer het nog eens', status: 500 };

  for (const customerId of klantIds) {
    const details =
      reactie.soort === 'nummer' && bijwerken.nummer === 'ander_nummer' ? { oud: huidig, nieuw: reactie.nummer }
        : reactie.soort === 'moment' ? { voorkeur_op: reactie.iso, voorkeur: reactie.tekst }
          : {};
    await logLeadActivity(supabase, {
      leadId, customerId, actorType: 'system', actorName: 'Leadbevestiging',
      action: reactie.soort === 'moment' ? 'lead_koos_belmoment' : bijwerken.nummer === 'ander_nummer' ? 'lead_gaf_ander_nummer' : 'lead_bevestigde_nummer',
      details,
    });
    if (reactie.soort === 'moment') await zetTerugbelmoment(supabase, leadId, customerId, reactie);
    if (reactie.soort === 'nummer' && bijwerken.nummer === 'ander_nummer') {
      await sendPushToCustomer(customerId, {
        title: `Nieuw nummer van ${naam}`,
        body: `${naam} gaf zelf een ander nummer door: ${toonNummer(reactie.nummer)}`,
        url: '/portal', tag: `leadbevestiging-${leadId}`,
      }).catch(() => undefined);
    }
  }

  const stand = await publiekeStand(supabase, leadId);
  return stand ? { ok: true, stand } : { ok: false, fout: 'Opgeslagen, maar laden mislukt', status: 500 };
}

/** Het gekozen moment als terugbelmoment voor iedereen bij de klant, als die nog moet bellen. */
async function zetTerugbelmoment(
  supabase: SupabaseClient,
  leadId: string,
  customerId: string,
  moment: { iso: string; tekst: string },
): Promise<void> {
  const naamVan = async () => (await supabase.from('leads').select('naam_klant').eq('id', leadId).maybeSingle()).data?.naam_klant ?? 'De lead';
  const { data: klant } = await supabase.from('customers').select('terugbellen').eq('id', customerId).maybeSingle();
  const { data: toewijzing } = await supabase
    .from('lead_assignments').select('id, status').eq('lead_id', leadId).eq('customer_id', customerId)
    .order('assigned_at', { ascending: false }).limit(1).maybeSingle();
  if (!toewijzing || !NOG_TE_BELLEN.has(toewijzing.status as string)) return;

  const notitie = `Zelf gekozen door de lead: ${moment.tekst}`;
  if ((klant as { terugbellen?: boolean } | null)?.terugbellen === true) {
    const gegevens = { terug_op: moment.iso, notitie, portal_user_id: null, apparaat: null, voor_iedereen: true, herinnerd_op: null, updated_at: new Date().toISOString() };
    const { data: open } = await supabase
      .from('lead_terugbelmomenten').select('id').eq('assignment_id', toewijzing.id).eq('status', 'open').maybeSingle();
    const { error } = open
      ? await supabase.from('lead_terugbelmomenten').update(gegevens).eq('id', open.id)
      : await supabase.from('lead_terugbelmomenten').insert({ ...gegevens, assignment_id: toewijzing.id, lead_id: leadId, customer_id: customerId, gepland_door: 'De lead zelf' });
    if (!error && toewijzing.status !== TERUGBELLEN) {
      await supabase.from('lead_assignments').update({ status: TERUGBELLEN }).eq('id', toewijzing.id);
    }
  }
  const naam = await naamVan();
  await sendPushToCustomer(customerId, {
    title: `${naam} kiest een belmoment`,
    body: `Bel ${moment.tekst}.`,
    url: '/portal', tag: `leadbevestiging-${leadId}`,
  }).catch(() => undefined);
}

/* ---------- Voor het portaal ---------- */

/** Zet `bevestiging` op elke lead die een bevestigingsmail kreeg. Zonder migratie 208: niets. */
export async function voegBevestigingenToe(supabase: SupabaseClient, leads: Record<string, unknown>[]): Promise<void> {
  const ids = leads.map(l => l.id as string).filter(Boolean);
  if (ids.length === 0) return;
  const per = new Map<string, Bevestiging>();
  for (let i = 0; i < ids.length; i += 500) {
    const { data, error } = await supabase
      .from('lead_bevestigingen')
      .select('lead_id, verstuurd_op, nummer, oud_nummer, voorkeur_op, voorkeur_tekst, gereageerd_op')
      .eq('status', 'verstuurd')
      .in('lead_id', ids.slice(i, i + 500));
    if (error) return;
    for (const b of data ?? []) {
      per.set(b.lead_id as string, {
        verstuurd_op: b.verstuurd_op as string | null,
        nummer: (b.nummer as Bevestiging['nummer']) ?? null,
        oud_nummer: b.oud_nummer as string | null,
        voorkeur_op: b.voorkeur_op as string | null,
        voorkeur_tekst: b.voorkeur_tekst as string | null,
        gereageerd_op: b.gereageerd_op as string | null,
      });
    }
  }
  for (const l of leads) {
    const b = per.get(l.id as string);
    if (b) l.bevestiging = b;
  }
}
