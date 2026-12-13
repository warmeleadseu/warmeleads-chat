import type { SupabaseClient } from '@supabase/supabase-js';
import { berekenBatchWinst, type BatchWinst } from './batchWinst';
import { laadFacturenPerBatch, laadKostenPerBatch } from './batchWinstLaden';
import { laadWinstAfspraken, winstdeelVanBatch } from './winstdelingLaden';
import { laadResultaat } from './resultaatLaden';
import type { PeriodeResultaat } from './resultaatPerPeriode';
import { vensterLabel, type Venster } from './weekoverzichtKlant';

/**
 * Intern weekoverzicht van de winst (op verzoek van Don, 13 dec 2026). Gaat
 * alleen naar WEEKWINST_ONTVANGER, nooit naar klanten. Zelfde cijfers als de
 * winstpagina:
 * - per batch die deze week leads kreeg: de winst per batch (berekenBatchWinst),
 *   de gemiddelde kosten per lead en over hoeveel klanten de leads gemiddeld
 *   verdeeld zijn;
 * - de week (maandag t/m zondag): resultaat vóór en na personeelskosten, zoals
 *   Resultaat per periode (laadResultaat, zonder filters).
 */

export const WEEKWINST_ONTVANGER = 'info@warmeleads.eu';
export const WEEKWINST_MAIL_TYPE = 'weekwinst_intern';

export type WeekBatchRegel = {
  batch_id: string;
  klant: string;
  branche: string;
  soort: string;
  dezeWeek: number;
  winst: BatchWinst;
};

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
    customers: { name?: string; intern?: boolean } | { name?: string; intern?: boolean }[] | null;
  };
  const ids = [...perBatch.keys()];
  const rijen: Rij[] = [];
  for (let i = 0; i < ids.length; i += 150) {
    const { data, error } = await supabase
      .from('customer_batches')
      .select('id, customer_id, batch_kind, status, branch, lead_branch_slug, batch_size, total_price, is_paid, mollie_payment_id, leads_delivered_external, extern_bedrag_excl, created_at, customers(name, intern)')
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

  const batches: WeekBatchRegel[] = extern
    .map(r => ({
      batch_id: r.id,
      klant: klantVan(r)?.name ?? 'Onbekend',
      branche: r.lead_branch_slug || r.branch || r.batch_kind,
      soort: r.batch_kind,
      dezeWeek: perBatch.get(r.id)?.size ?? 0,
      winst: berekenBatchWinst(r, facturen.get(r.id) ?? [], kosten.get(r.id) ?? null, winstdeelVanBatch(afspraken, r)),
    }))
    .sort((a, b) => b.winst.winst - a.winst.winst || a.klant.localeCompare(b.klant, 'nl'));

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
    const stand = x.grootte > 0 && b.soort !== 'niche_research' ? `${x.geleverd + x.geleverdExtern}/${x.grootte}` : String(x.geleverd + x.geleverdExtern);
    const omzetNul = x.omzet === 0 ? ' <span style="color:#94a3b8">(omzet €0 op de batch)</span>' : '';
    return `<tr>
      <td style="${td}"><strong style="color:#0f172a">${esc(b.klant)}</strong><br><span style="color:#94a3b8;font-size:11px">${esc(b.branche)} · ${stand}</span></td>
      <td style="${td};text-align:right">${b.dezeWeek}</td>
      <td style="${td};text-align:right;color:${kleur(x.winst)};font-weight:600">${geld(x.winst)}${omzetNul}</td>
      <td style="${td};text-align:right">${geld(x.kostenPerLead)}</td>
      <td style="${td};text-align:right">${x.gedeeldGemiddeld === null ? '–' : `${x.gedeeldGemiddeld.toLocaleString('nl-NL', { maximumFractionDigits: 2 })}×`}</td>
    </tr>`;
  }).join('');
  const batchTabel = w.batches.length
    ? `<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin:12px 0 8px;border:1px solid #e2e8f0;border-radius:10px;overflow:hidden">
        <tr><td style="${th}">Batch</td><td style="${th};text-align:right">Leads deze week</td><td style="${th};text-align:right">Winst batch</td><td style="${th};text-align:right">Kosten per lead</td><td style="${th};text-align:right">Gem. verdeeld</td></tr>
        ${batchRegels}
      </table>
      <p style="margin:0 0 8px;font-size:11px;color:#94a3b8">Winst batch = verdiende omzet tot nu (naar rato van levering) min de toegerekende advertentiekosten en winstdeling, zoals bij Winst per batch. Kosten per lead = het deel van de advertentiekosten dat deze batch draagt, gedeeld door de geleverde leads. Gem. verdeeld = over hoeveel betalende klanten een lead van deze batch gemiddeld ging.</p>`
    : '<p style="font-size:13px;color:#475569">Geen batches met leads deze week.</p>';

  const html = `
    <p style="margin:0 0 4px;font-size:16px;font-weight:600;color:#0f172a">Winst week ${esc(label)}</p>
    <p style="margin:0 0 16px;font-size:12px;color:#94a3b8">Intern overzicht, alleen voor ${WEEKWINST_ONTVANGER}.</p>
    <p style="margin:0;font-size:14px;font-weight:600;color:#0f172a">Deze week</p>
    ${weekBlok}
    <p style="margin:0;font-size:14px;font-weight:600;color:#0f172a">Per batch (batches die deze week leads kregen)</p>
    ${batchTabel}`;
  return { onderwerp, html };
}
