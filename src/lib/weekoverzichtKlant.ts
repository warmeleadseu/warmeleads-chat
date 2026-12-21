import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Wekelijks leadoverzicht voor een klant (op verzoek van Don, 13 dec 2026,
 * eerst voor Domogo). Elke zondagavond: hoeveel leads de klant die week van
 * ons kreeg, per provincie. Bewust zonder bedragen of omzet.
 *
 * Welke klanten, naar wie en welke batches staat in app_settings onder
 * WEEKOVERZICHT_SLEUTEL (JSON-lijst, zie leesWeekoverzichtAfspraken). Een
 * afspraak doet pas mee zodra een van zijn batches de eerste lead kreeg.
 *
 * Een week loopt van zondag 23:00 tot zondag 23:00 (Nederlandse tijd), zodat
 * de weken precies op elkaar aansluiten en elke lead in één overzicht valt.
 */

export const WEEKOVERZICHT_SLEUTEL = 'weekoverzicht_klanten';
export const WEEKOVERZICHT_MAIL_TYPE = 'weekoverzicht_klant';

/** Optioneel: elke week een conceptfactuur in Rompslomp (aantal leads × prijs). */
export type RompslompFactuurAfspraak = {
  company_id: number;
  contact_id: number;
  prijs_per_lead: number;
  /** Bijv. "Thuisbatterijleads"; komt in de omschrijving en de factuurregel. */
  product: string;
  vat_type_id?: number;
  template_id?: number;
  /**
   * true = niet als concept, maar meteen definitief en door Rompslomp gemaild
   * naar de contactpersoon (Don, 21 dec 2026, eerst voor Domogo). Standaard uit.
   */
  automatisch_versturen?: boolean;
};

export type WeekoverzichtAfspraak = {
  customer_id: string;
  ontvangers: string[];
  batch_ids: string[];
  rompslomp?: RompslompFactuurAfspraak;
  /**
   * Einde (ISO) van het eerste overzicht. Weken die eerder eindigen slaan we
   * over; het eerste overzicht telt alles vanaf de eerste lead van de batch.
   * Zo valt een start vlak voor zondag 23:00 in het overzicht van een week later.
   */
  eerste_tot?: string;
};

export type Venster = { van: string; tot: string };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Leest de afspraken; ongeldige regels en adressen vallen weg. */
export function leesWeekoverzichtAfspraken(raw: string | null | undefined): WeekoverzichtAfspraak[] {
  if (!raw) return [];
  let lijst: unknown;
  try { lijst = JSON.parse(raw); } catch { return []; }
  if (!Array.isArray(lijst)) return [];
  const uit: WeekoverzichtAfspraak[] = [];
  for (const x of lijst) {
    if (!x || typeof x !== 'object') continue;
    const a = x as Record<string, unknown>;
    const customer_id = typeof a.customer_id === 'string' && UUID.test(a.customer_id) ? a.customer_id : null;
    const ontvangers = Array.isArray(a.ontvangers)
      ? [...new Set(a.ontvangers.map(o => String(o ?? '').trim().toLowerCase()).filter(o => EMAIL.test(o)))]
      : [];
    const batch_ids = Array.isArray(a.batch_ids) ? a.batch_ids.map(String).filter(b => UUID.test(b)) : [];
    if (!customer_id || ontvangers.length === 0 || batch_ids.length === 0) continue;
    const rompslomp = leesRompslompFactuurAfspraak(a.rompslomp);
    const afspraak: WeekoverzichtAfspraak = { customer_id, ontvangers, batch_ids };
    if (rompslomp) afspraak.rompslomp = rompslomp;
    const eersteTot = typeof a.eerste_tot === 'string' ? Date.parse(a.eerste_tot) : NaN;
    if (Number.isFinite(eersteTot)) afspraak.eerste_tot = new Date(eersteTot).toISOString();
    uit.push(afspraak);
  }
  return uit;
}

function leesRompslompFactuurAfspraak(raw: unknown): RompslompFactuurAfspraak | null {
  if (!raw || typeof raw !== 'object') return null;
  const r = raw as Record<string, unknown>;
  const geheel = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null);
  const company_id = geheel(r.company_id);
  const contact_id = geheel(r.contact_id);
  const prijs = typeof r.prijs_per_lead === 'number' && r.prijs_per_lead > 0 && r.prijs_per_lead < 10000 ? Math.round(r.prijs_per_lead * 100) / 100 : null;
  const product = typeof r.product === 'string' && r.product.trim() ? r.product.trim().slice(0, 80) : null;
  if (!company_id || !contact_id || !prijs || !product) return null;
  const uit: RompslompFactuurAfspraak = { company_id, contact_id, prijs_per_lead: prijs, product };
  const vat = geheel(r.vat_type_id); if (vat) uit.vat_type_id = vat;
  const tpl = geheel(r.template_id); if (tpl) uit.template_id = tpl;
  if (r.automatisch_versturen === true) uit.automatisch_versturen = true;
  return uit;
}

/** "14-12 t/m 20-12" (maandag t/m zondag), zoals op eerdere facturen. */
export function vensterKort(v: Venster): string {
  const fmt = (ms: number) => new Date(ms).toLocaleDateString('nl-NL', { timeZone: 'Europe/Amsterdam', day: '2-digit', month: '2-digit' });
  return `${fmt(Date.parse(v.van) + 3600000)} t/m ${fmt(Date.parse(v.tot) - 3600000)}`;
}

/**
 * De weekfactuur voor Rompslomp. Zonder _publish: Rompslomp maakt er een
 * concept van, Don controleert en verstuurt hem zelf. Bij automatisch_versturen
 * voegt maakEnVerstuurRompslompFactuur _publish toe (route weekoverzicht-klant).
 * api_reference is per administratie uniek, zodat dezelfde week nooit twee
 * keer een factuur krijgt.
 */
export function bouwConceptFactuur(
  klantNaam: string,
  r: RompslompFactuurAfspraak,
  customerId: string,
  v: Venster,
  aantal: number,
): Record<string, unknown> {
  const week = vensterKort(v);
  const regel: Record<string, unknown> = {
    description: `${r.product} ${week}`.slice(0, 255),
    price_per_unit: r.prijs_per_lead.toFixed(2),
    quantity: aantal.toFixed(1),
  };
  if (r.vat_type_id) regel.vat_type_id = r.vat_type_id;
  const factuur: Record<string, unknown> = {
    contact_id: r.contact_id,
    description: `Factuur Warme Leads - ${klantNaam} - ${r.product} ${aantal} stuks (${week})`.slice(0, 255),
    payment_method: 'pay_transfer',
    api_reference: `wl-week-${customerId.slice(0, 8)}-${v.van.slice(0, 10)}`,
    invoice_lines: [regel],
  };
  if (r.template_id) factuur.template_id = r.template_id;
  return { sales_invoice: factuur };
}

/** Hoeveel minuten Amsterdam voorloopt op UTC op dat moment. */
function amsterdamOffsetMin(ms: number): number {
  const p = new Intl.DateTimeFormat('en-US', {
    timeZone: 'Europe/Amsterdam', hourCycle: 'h23',
    year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  }).formatToParts(new Date(ms));
  const g = (t: string) => Number(p.find(x => x.type === t)?.value);
  return Math.round((Date.UTC(g('year'), g('month') - 1, g('day'), g('hour'), g('minute'), g('second')) - ms) / 60000);
}

/** Een Nederlandse kloktijd als UTC-tijdstip. */
function amsterdamNaarUtc(j: number, m: number, d: number, uur: number): number {
  const gok = Date.UTC(j, m - 1, d, uur);
  const eerst = gok - amsterdamOffsetMin(gok) * 60000;
  return gok - amsterdamOffsetMin(eerst) * 60000;
}

/** De laatste volledige week tot en met nu: van de zondag 23:00 daarvoor tot de meest recente zondag 23:00. */
export function weekVenster(nu: Date = new Date()): Venster {
  const nl = new Date(nu.getTime() + amsterdamOffsetMin(nu.getTime()) * 60000);
  const zondag = new Date(Date.UTC(nl.getUTCFullYear(), nl.getUTCMonth(), nl.getUTCDate() - nl.getUTCDay()));
  let tot = amsterdamNaarUtc(zondag.getUTCFullYear(), zondag.getUTCMonth() + 1, zondag.getUTCDate(), 23);
  if (tot > nu.getTime()) zondag.setUTCDate(zondag.getUTCDate() - 7);
  tot = amsterdamNaarUtc(zondag.getUTCFullYear(), zondag.getUTCMonth() + 1, zondag.getUTCDate(), 23);
  const vorige = new Date(zondag); vorige.setUTCDate(vorige.getUTCDate() - 7);
  const van = amsterdamNaarUtc(vorige.getUTCFullYear(), vorige.getUTCMonth() + 1, vorige.getUTCDate(), 23);
  return { van: new Date(van).toISOString(), tot: new Date(tot).toISOString() };
}

/** "14 t/m 20 december": van de eerste dag t/m de zondag van het venster. */
export function vensterLabel(v: Venster): string {
  const fmt = (ms: number, o: Intl.DateTimeFormatOptions) => new Date(ms).toLocaleDateString('nl-NL', { timeZone: 'Europe/Amsterdam', ...o });
  const maandag = Date.parse(v.van) + 3600000; // zondag 23:00 + 1 uur = maandag 00:00
  const zondag = Date.parse(v.tot) - 3600000;
  const zelfdeMaand = fmt(maandag, { month: 'long' }) === fmt(zondag, { month: 'long' });
  return zelfdeMaand
    ? `${fmt(maandag, { day: 'numeric' })} t/m ${fmt(zondag, { day: 'numeric', month: 'long' })}`
    : `${fmt(maandag, { day: 'numeric', month: 'long' })} t/m ${fmt(zondag, { day: 'numeric', month: 'long' })}`;
}

export type ProvincieTelling = { provincie: string; aantal: number };

/** Aantal unieke leads per provincie, grootste eerst; zonder provincie = "Onbekend". */
export function telPerProvincie(rijen: { lead_id: string; provincie: string | null }[]): { totaal: number; perProvincie: ProvincieTelling[] } {
  const gezien = new Set<string>();
  const per = new Map<string, number>();
  for (const r of rijen) {
    if (gezien.has(r.lead_id)) continue;
    gezien.add(r.lead_id);
    const p = r.provincie?.trim() || 'Onbekend';
    per.set(p, (per.get(p) ?? 0) + 1);
  }
  const perProvincie = [...per.entries()]
    .map(([provincie, aantal]) => ({ provincie, aantal }))
    .sort((a, b) => (a.provincie === 'Onbekend' ? 1 : 0) - (b.provincie === 'Onbekend' ? 1 : 0) || b.aantal - a.aantal || a.provincie.localeCompare(b.provincie, 'nl'));
  return { totaal: gezien.size, perProvincie };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** Onderwerp en inhoud (voor layout()) van het overzicht. Geen bedragen. */
export function bouwWeekoverzichtMail(
  klant: { name: string; contact_person?: string | null },
  v: Venster,
  telling: { totaal: number; perProvincie: ProvincieTelling[] },
): { onderwerp: string; html: string } {
  const label = vensterLabel(v);
  const onderwerp = `Weekoverzicht leads ${klant.name}: ${label}`;
  const aanhef = klant.contact_person?.trim() ? `Beste ${esc(klant.contact_person.trim().split(/\s+/)[0])},` : 'Beste,';
  const regels = telling.perProvincie
    .map(p => `<tr>
      <td style="padding:10px 20px;font-size:14px;color:#334155;border-bottom:1px solid #f1f5f9">${esc(p.provincie)}</td>
      <td style="padding:10px 20px;font-size:14px;color:#0f172a;font-weight:600;text-align:right;border-bottom:1px solid #f1f5f9">${p.aantal}</td>
    </tr>`)
    .join('');
  const tabel = telling.totaal > 0
    ? `<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin:20px 0;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden">
        <tr><td style="background-color:#f8fafc;padding:12px 20px;border-bottom:1px solid #e2e8f0;font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:1px">Provincie</td>
            <td style="background-color:#f8fafc;padding:12px 20px;border-bottom:1px solid #e2e8f0;font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:1px;text-align:right">Leads</td></tr>
        ${regels}
        <tr><td style="padding:12px 20px;font-size:14px;font-weight:700;color:#0f172a">Totaal</td>
            <td style="padding:12px 20px;font-size:14px;font-weight:700;color:#0f172a;text-align:right">${telling.totaal}</td></tr>
      </table>`
    : '';
  const html = `
    <p style="margin:0 0 16px;font-size:16px;font-weight:600;color:#0f172a">${aanhef}</p>
    <p style="margin:0 0 8px;font-size:14px;color:#334155;line-height:1.6">
      In de week van ${esc(label)} hebben we <strong>${telling.totaal} ${telling.totaal === 1 ? 'lead' : 'leads'}</strong> voor jullie gegenereerd${telling.totaal > 0 ? '. Zo zijn ze over de provincies verdeeld:' : '.'}
    </p>
    ${tabel}
    <p style="margin:16px 0 0;font-size:14px;color:#334155;line-height:1.6">Met vriendelijke groet,<br>Don Keupink<br>Eigenaar, WarmeLeads</p>`;
  return { onderwerp, html };
}

/**
 * Het venster van één afspraak: null = deze week overslaan (vóór het eerste
 * overzicht). Het eerste overzicht begint bij de eerste lead als die eerder lag.
 */
export function afspraakVenster(a: Pick<WeekoverzichtAfspraak, 'eerste_tot'>, v: Venster, eersteLead: string | null): Venster | null {
  if (!eersteLead || Date.parse(eersteLead) >= Date.parse(v.tot)) return null;
  if (!a.eerste_tot) return v;
  const eind = Date.parse(a.eerste_tot);
  if (Date.parse(v.tot) < eind) return null;
  if (Date.parse(v.tot) === eind && Date.parse(eersteLead) < Date.parse(v.van)) return { van: new Date(Date.parse(eersteLead)).toISOString(), tot: v.tot };
  return v;
}

export type KlaarOverzicht = {
  afspraak: WeekoverzichtAfspraak;
  /** Het venster van deze klant (het eerste overzicht kan eerder beginnen). */
  venster: Venster;
  klant: { name: string; contact_person: string | null };
  totaal: number;
  perProvincie: ProvincieTelling[];
  onderwerp: string;
  html: string;
};

/** Stelt per afspraak het overzicht samen. Afspraken waarvan nog geen batch is gestart, slaan we over. */
export async function stelWeekoverzichtenSamen(supabase: SupabaseClient, v: Venster): Promise<KlaarOverzicht[]> {
  const { data: instelling, error } = await supabase.from('app_settings').select('value').eq('key', WEEKOVERZICHT_SLEUTEL).maybeSingle();
  if (error) throw new Error(`weekoverzicht: ${error.message}`);
  const afspraken = leesWeekoverzichtAfspraken(instelling?.value as string | null | undefined);
  const uit: KlaarOverzicht[] = [];
  for (const a of afspraken) {
    /* Gestart = de eerste lead kwam vóór het einde van deze week binnen. */
    const { data: eerste } = await supabase
      .from('lead_assignments')
      .select('assigned_at')
      .in('batch_id', a.batch_ids)
      .order('assigned_at', { ascending: true })
      .limit(1);
    const eigen = afspraakVenster(a, v, (eerste?.[0]?.assigned_at as string | undefined) ?? null);
    if (!eigen) continue;

    const rijen: { lead_id: string; provincie: string | null }[] = [];
    for (let p = 0; p < 50; p++) {
      const { data, error: e } = await supabase
        .from('lead_assignments')
        .select('lead_id, leads(provincie)')
        .in('batch_id', a.batch_ids)
        .gte('assigned_at', eigen.van)
        .lt('assigned_at', eigen.tot)
        .order('id')
        .range(p * 1000, p * 1000 + 999);
      if (e) throw new Error(`weekoverzicht leads: ${e.message}`);
      for (const r of data ?? []) {
        const lead = (Array.isArray(r.leads) ? r.leads[0] : r.leads) as { provincie?: string | null } | null;
        rijen.push({ lead_id: r.lead_id as string, provincie: lead?.provincie ?? null });
      }
      if (!data || data.length < 1000) break;
    }

    const { data: k } = await supabase.from('customers').select('name, contact_person').eq('id', a.customer_id).maybeSingle();
    const klant = { name: (k?.name as string | undefined) ?? 'klant', contact_person: (k?.contact_person as string | null | undefined) ?? null };
    const telling = telPerProvincie(rijen);
    uit.push({ afspraak: a, venster: eigen, klant, ...telling, ...bouwWeekoverzichtMail(klant, eigen, telling) });
  }
  return uit;
}
