import type { SupabaseClient } from '@supabase/supabase-js';
import { berekenBatchWinst, type BatchWinst } from './batchWinst';
import { laadFacturenPerBatch, laadKostenPerBatch } from './batchWinstLaden';
import { laadWinstAfspraken, winstdeelVanBatch } from './winstdelingLaden';
import { afTeStaan } from './winstdeling';
import { laadResultaat } from './resultaatLaden';
import type { PeriodeResultaat } from './resultaatPerPeriode';
import { vensterLabel, type Venster } from './weekoverzichtKlant';

/**
 * Intern weekoverzicht van de winst (op verzoek van Don, 13 dec 2026). Gaat
 * alleen naar WEEKWINST_ONTVANGER, nooit naar klanten. Zelfde cijfers als de
 * winstpagina:
 * - per batch die deze week leads kreeg: de winst op alléén de leads die
 *   deze week aan die batch geleverd zijn (berekenWeekBatch). Dus niet de
 *   winst van de hele batch tot nu toe (aangepast op verzoek van Don,
 *   21 dec 2026): omzet = opbrengst per lead × leads deze week, kosten = het
 *   aandeel van deze batch in de advertentiekosten van die leads;
 * - de week (maandag t/m zondag): resultaat vóór en na personeelskosten, zoals
 *   Resultaat per periode (laadResultaat, zonder filters).
 */

export const WEEKWINST_ONTVANGER = 'info@warmeleads.eu';
export const WEEKWINST_MAIL_TYPE = 'weekwinst_intern';

/** Winst op de leads die deze week aan één batch geleverd zijn. */
export type WeekBatchCijfers = {
  leads: number;
  omzet: number;
  kosten: number;
  winstdeling: number;
  winst: number;
  kostenPerLead: number | null;
  /** Over hoeveel betalende klanten deze leads gemiddeld gingen. */
  gedeeldGemiddeld: number | null;
  /** Leads van deze week waarvan de advertentiekosten nog niet berekend zijn. */
  nogNietBerekend: number;
};

export type WeekBatchRegel = {
  batch_id: string;
  klant: string;
  branche: string;
  soort: string;
  /** De batch als geheel: voor de stand (geleverd/grootte) en de opbrengst per lead. */
  winst: BatchWinst;
  week: WeekBatchCijfers;
};

/** Eén lead die deze week aan de batch geleverd is. */
export type WeekLead = {
  /** Advertentiekosten van de lead (lead_kosten); null = nog niet berekend. */
  kosten: number | null;
  /** Aantal betalende klanten dat de lead kreeg (minimaal 1 als deze batch betaalt). */
  klanten: number;
  /** Of de klant van deze batch betaalt (geen interne klant of afspraakpartner). */
  betaalt: boolean;
};

const euro = (n: number) => Math.round(n * 100) / 100;

/**
 * Winst van één batch over alleen de leads van deze week. Omzet per lead is
 * dezelfde als bij Winst per batch (omzet / grootte); zonder grootte of bij
 * niche-onderzoek de omzet gedeeld door wat er in totaal geleverd is. Kosten:
 * per lead het deel van deze batch, net als batch_winst_kosten (kosten
 * gedeeld door het aantal betalende klanten van die lead).
 */
export function berekenWeekBatch(batch: BatchWinst, leads: WeekLead[], winstdeel = 0): WeekBatchCijfers {
  const totaalGeleverd = batch.geleverd + batch.geleverdExtern;
  /* Onafgerond (opbrengstPerLead is op centen afgerond). */
  const perLead = batch.opbrengstPerLead !== null && batch.grootte > 0
    ? batch.omzet / batch.grootte
    : totaalGeleverd > 0 ? batch.omzet / totaalGeleverd : 0;
  const omzet = perLead * leads.length;
  let kosten = 0;
  let nogNietBerekend = 0;
  let klantenSom = 0;
  let betalend = 0;
  for (const l of leads) {
    if (l.kosten === null) nogNietBerekend++;
    if (!l.betaalt) continue;
    const klanten = Math.max(1, l.klanten);
    kosten += (l.kosten ?? 0) / klanten;
    klantenSom += klanten;
    betalend++;
  }
  const voorDeling = omzet - kosten;
  const winstdeling = afTeStaan(voorDeling, winstdeel);
  return {
    leads: leads.length,
    omzet: euro(omzet),
    kosten: euro(kosten),
    winstdeling,
    winst: euro(voorDeling - winstdeling),
    kostenPerLead: leads.length > 0 ? euro(kosten / leads.length) : null,
    gedeeldGemiddeld: betalend > 0 ? Math.round((klantenSom / betalend) * 100) / 100 : null,
    nogNietBerekend,
  };
}

export type WeekWinst = {
  week: PeriodeResultaat | null;
  batches: WeekBatchRegel[];
};

const nlDag = (iso: string) => new Date(iso).toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });

/** De week (maandag t/m zondag) waarin `dag` valt. */
export function weekVanDag(perioden: PeriodeResultaat[], dag: string): PeriodeResultaat | null {
  return perioden.find(p => p.van <= dag && dag <= p.tot) ?? null;
}

export async function laadWeekWinst(supabase: SupabaseClient, v: Venster): Promise<WeekWinst> {
  /* Leads per batch in het venster (geen demo- of spiegeltoewijzingen). */
  const perBatch = new Map<string, Set<string>>();
  for (let p = 0; p < 100; p++) {
    const { data, error } = await supabase
      .from('lead_assignments')
      .select('batch_id, lead_id')
      .gte('assigned_at', v.van)
      .lt('assigned_at', v.tot)
      .not('batch_id', 'is', null)
      .not('source', 'in', '(mirror,demo)')
      .order('id')
      .range(p * 1000, p * 1000 + 999);
    if (error) throw new Error(`toewijzingen: ${error.message}`);
    for (const a of data ?? []) {
      const set = perBatch.get(a.batch_id as string) ?? new Set<string>();
      set.add(a.lead_id as string);
      perBatch.set(a.batch_id as string, set);
    }
    if (!data || data.length < 1000) break;
  }

  type Rij = {
    id: string; customer_id: string; batch_kind: string; status: string; branch: string | null; lead_branch_slug: string | null;
    batch_size: number; total_price: number | string | null; is_paid: boolean | null; mollie_payment_id: string | null;
    leads_delivered_external: number | null; extern_bedrag_excl: number | string | null; created_at: string;
    customers: { name?: string; intern?: boolean; afspraakpartner?: boolean } | { name?: string; intern?: boolean; afspraakpartner?: boolean }[] | null;
  };
  const ids = [...perBatch.keys()];
  const rijen: Rij[] = [];
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await supabase
      .from('customer_batches')
      .select('id, customer_id, batch_kind, status, branch, lead_branch_slug, batch_size, total_price, is_paid, mollie_payment_id, leads_delivered_external, extern_bedrag_excl, created_at, customers(name, intern, afspraakpartner)')
      .in('id', ids.slice(i, i + 150));
    if (error) throw new Error(`batches: ${error.message}`);
    rijen.push(...((data ?? []) as Rij[]));
  }
  const klantVan = (r: Rij) => (Array.isArray(r.customers) ? r.customers[0] : r.customers) ?? null;
  const extern = rijen.filter(r => !klantVan(r)?.intern);
  const externIds = extern.map(r => r.id);

  const [facturen, kosten, afspraken] = await Promise.all([
    laadFacturenPerBatch(supabase, externIds),
    laadKostenPerBatch(supabase, externIds),
    laadWinstAfspraken(supabase),
  ]);

  /* Per lead van deze week: de advertentiekosten en bij hoeveel betalende
     klanten hij terechtkwam (alle toewijzingen, ook buiten deze week). */
  const weekLeadIds = [...new Set(extern.flatMap(r => [...(perBatch.get(r.id) ?? [])]))];
  const leadKosten = new Map<string, number>();
  const betalendeKlanten = new Map<string, Set<string>>();
  type ToewijzingRij = { lead_id: string; customer_id: string | null; customers: { intern?: boolean; afspraakpartner?: boolean } | { intern?: boolean; afspraakpartner?: boolean }[] | null };
  for (let i = 0; i < weekLeadIds.length; i += 200) {
    const stuk = weekLeadIds.slice(i, i + 200);
    const [lk, la] = await Promise.all([
      supabase.from('lead_kosten').select('lead_id, kosten').in('lead_id', stuk),
      supabase.from('lead_assignments').select('lead_id, customer_id, customers(intern, afspraakpartner)').in('lead_id', stuk).not('source', 'in', '(mirror,demo)').limit(5000),
    ]);
    if (lk.error) throw new Error(`leadkosten: ${lk.error.message}`);
    if (la.error) throw new Error(`toewijzingen per lead: ${la.error.message}`);
    for (const r of lk.data ?? []) leadKosten.set(r.lead_id as string, Number(r.kosten) || 0);
    for (const r of (la.data ?? []) as unknown as ToewijzingRij[]) {
      const c = Array.isArray(r.customers) ? r.customers[0] : r.customers;
      if (!r.customer_id || c?.intern || c?.afspraakpartner) continue;
      const set = betalendeKlanten.get(r.lead_id) ?? new Set<string>();
      set.add(r.customer_id);
      betalendeKlanten.set(r.lead_id, set);
    }
  }

  const batches: WeekBatchRegel[] = extern
    .map(r => {
      const deel = winstdeelVanBatch(afspraken, r);
      const winst = berekenBatchWinst(r, facturen.get(r.id) ?? [], kosten.get(r.id) ?? null, deel);
      const betaalt = !klantVan(r)?.afspraakpartner;
      const leads: WeekLead[] = [...(perBatch.get(r.id) ?? [])].map(id => ({
        kosten: leadKosten.has(id) ? leadKosten.get(id)! : null,
        klanten: betalendeKlanten.get(id)?.size ?? 1,
        betaalt,
      }));
      return {
        batch_id: r.id,
        klant: klantVan(r)?.name ?? 'Onbekend',
        branche: r.lead_branch_slug || r.branch || r.batch_kind,
        soort: r.batch_kind,
        winst,
        week: berekenWeekBatch(winst, leads, deel),
      };
    })
    .sort((a, b) => b.week.winst - a.week.winst || a.klant.localeCompare(b.klant, 'nl'));

  const resultaat = await laadResultaat(supabase, { soort: 'week' });
  /* De week van maandag t/m de zondag waarop het venster eindigt. */
  const week = weekVanDag(resultaat.perioden, nlDag(new Date(Date.parse(v.tot) - 3600000).toISOString()));
  return { week, batches };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
const geld = (n: number | null | undefined) =>
  n === null || n === undefined ? '–' : `${n < 0 ? '−' : ''}€ ${Math.abs(n).toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const kleur = (n: number) => (n < 0 ? '#b91c1c' : '#047857');

/** Onderwerp en inhoud (voor layout()). Alleen voor intern gebruik. */
export function bouwWeekWinstMail(v: Venster, w: WeekWinst): { onderwerp: string; html: string } {
  const label = vensterLabel(v);
  const onderwerp = `Intern: winst week ${label}`;
  const td = 'padding:8px 10px;font-size:13px;border-bottom:1px solid #f1f5f9;vertical-align:top';
  const th = 'padding:8px 10px;font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:0.5px;background:#f8fafc;border-bottom:1px solid #e2e8f0;text-align:left';

  const wk = w.week;
  const voorPersoneel = wk ? Math.round((wk.brutowinst - wk.winstdeling) * 100) / 100 : null;
  const regel = (label: string, waarde: string, vet = false) =>
    `<tr><td style="${td};color:#475569">${label}</td><td style="${td};text-align:right;${vet ? 'font-weight:700;color:#0f172a' : 'color:#0f172a'}">${waarde}</td></tr>`;
  const weekBlok = wk
    ? `<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin:12px 0 24px;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden">
        ${regel('Verdiende omzet', geld(wk.verdiend))}
        ${regel('Advertentiekosten', geld(-wk.advertentie))}
        ${wk.winstdeling ? regel('Winstdeling', geld(-wk.winstdeling)) : ''}
        ${regel('<strong>Winst zonder personeelskosten</strong>', `<span style="color:${kleur(voorPersoneel ?? 0)}">${geld(voorPersoneel)}</span>`, true)}
        ${regel('Personeelskosten', geld(-wk.personeel))}
        ${regel('<strong>Winst met personeelskosten</strong>', `<span style="color:${kleur(wk.netto)}">${geld(wk.netto)}</span>`, true)}
        ${regel('Geleverde leads', String(wk.leveringen))}
      </table>
      <p style="margin:-14px 0 24px;font-size:11px;color:#94a3b8">Maandag t/m zondag (${esc(wk.van)} t/m ${esc(wk.tot)}), zoals Winst en verlies → Resultaat per periode zonder filters. De advertentiekosten van zondagavond na de laatste Meta-sync komen er nog bij.</p>`
    : '<p style="font-size:13px;color:#b91c1c">Het weekresultaat kon niet worden bepaald.</p>';

  const batchRegels = w.batches.map(b => {
    const x = b.winst;
    const y = b.week;
    const stand = x.grootte > 0 && b.soort !== 'niche_research' ? `${x.geleverd + x.geleverdExtern}/${x.grootte}` : String(x.geleverd + x.geleverdExtern);
    const omzetNul = y.omzet === 0 ? '<br><span style="color:#94a3b8;font-size:11px">geen omzet op de batch</span>' : '';
    const open = y.nogNietBerekend > 0 ? `<br><span style="color:#94a3b8;font-size:11px">${y.nogNietBerekend} nog zonder kosten</span>` : '';
    return `<tr>
      <td style="${td}"><strong style="color:#0f172a">${esc(b.klant)}</strong><br><span style="color:#94a3b8;font-size:11px">${esc(b.branche)} · stand ${stand}</span></td>
      <td style="${td};text-align:right">${y.leads}</td>
      <td style="${td};text-align:right">${geld(y.omzet)}${omzetNul}</td>
      <td style="${td};text-align:right">${geld(-y.kosten)}${open}</td>
      <td style="${td};text-align:right;color:${kleur(y.winst)};font-weight:600">${geld(y.winst)}</td>
      <td style="${td};text-align:right">${geld(y.kostenPerLead)}</td>
      <td style="${td};text-align:right">${y.gedeeldGemiddeld === null ? '–' : `${y.gedeeldGemiddeld.toLocaleString('nl-NL', { maximumFractionDigits: 2 })}×`}</td>
    </tr>`;
  }).join('');
  const som = w.batches.reduce((t, b) => ({ leads: t.leads + b.week.leads, omzet: t.omzet + b.week.omzet, kosten: t.kosten + b.week.kosten, winst: t.winst + b.week.winst }), { leads: 0, omzet: 0, kosten: 0, winst: 0 });
  const totaalRegel = `<tr>
      <td style="${td};font-weight:700;color:#0f172a">Totaal</td>
      <td style="${td};text-align:right;font-weight:700">${som.leads}</td>
      <td style="${td};text-align:right;font-weight:700">${geld(som.omzet)}</td>
      <td style="${td};text-align:right;font-weight:700">${geld(-som.kosten)}</td>
      <td style="${td};text-align:right;font-weight:700;color:${kleur(som.winst)}">${geld(som.winst)}</td>
      <td style="${td}"></td><td style="${td}"></td>
    </tr>`;
  const batchTabel = w.batches.length
    ? `<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin:12px 0 8px;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden">
        <tr><td style="${th}">Batch</td><td style="${th};text-align:right">Leads deze week</td><td style="${th};text-align:right">Omzet</td><td style="${th};text-align:right">Advertentie&shy;kosten</td><td style="${th};text-align:right">Winst deze week</td><td style="${th};text-align:right">Kosten per lead</td><td style="${th};text-align:right">Gem. verdeeld</td></tr>
        ${batchRegels}
        ${totaalRegel}
      </table>
      <p style="margin:0 0 8px;font-size:11px;color:#94a3b8">Alleen de leads die deze week aan de batch geleverd zijn, niet de hele batch. Omzet = opbrengst per lead van de batch × leads deze week. Advertentiekosten = het deel van de kosten van die leads dat deze batch draagt (een lead die naar drie klanten ging, telt voor een derde). Winst deze week = omzet min advertentiekosten${w.batches.some(b => b.week.winstdeling > 0) ? ' en winstdeling' : ''}. Stand = geleverd/grootte van de hele batch. Het totaal kan afwijken van "Deze week" hierboven: daar tellen ook kosten van leads die (nog) niet verkocht zijn.</p>`
    : '<p style="font-size:13px;color:#475569">Geen batches met leads deze week.</p>';

  const html = `
    <p style="margin:0 0 4px;font-size:16px;font-weight:600;color:#0f172a">Winst week ${esc(label)}</p>
    <p style="margin:0 0 16px;font-size:12px;color:#94a3b8">Intern overzicht, alleen voor ${WEEKWINST_ONTVANGER}.</p>
    <p style="margin:0;font-size:14px;font-weight:600;color:#0f172a">Deze week</p>
    ${weekBlok}
    <p style="margin:0;font-size:14px;font-weight:600;color:#0f172a">Per batch: alleen de leads van deze week</p>
    ${batchTabel}`;
  return { onderwerp, html };
}
