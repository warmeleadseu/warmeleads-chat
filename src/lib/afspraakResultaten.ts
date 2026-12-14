/**
 * Afspraakresultaten (op verzoek van Don, 14 dec 2026; eerst voor Infinite
 * Scale, dat afspraken plant voor Thuisbatterijprijzen).
 *
 * De agent van de afspraakpartner zet een lead op status "afspraak" en vult
 * daarbij de datum van de afspraak in. Na afloop zet hij bij de lead het
 * resultaat: doorgegaan, geannuleerd of verplaatst. Een verplaatsing met een
 * nieuwe datum telt gewoon mee in de week van die nieuwe datum.
 *
 * Elke maandag om 20:00 (Nederlandse tijd) kijken we naar de week ervoor
 * (maandag t/m zondag):
 *  - alles ingevuld: overzicht naar de ontvangers (zonder bedragen) en een
 *    conceptfactuur in Rompslomp voor alle doorgegane afspraken die nog niet
 *    gefactureerd zijn;
 *  - nog niet alles: een herinnering aan partner en klant.
 * Dinsdag om 20:00 gaat het overzicht met factuur hoe dan ook. Wat dan nog
 * open staat, komt mee zodra het is ingevuld: elke doorgegane afspraak die
 * nog niet op een factuur stond, gaat op de eerstvolgende.
 *
 * Alles staat in app_settings onder AFSPRAAK_RESULTATEN_SLEUTEL; zonder die
 * instelling staat de functie voor iedereen uit.
 */

export const AFSPRAAK_RESULTATEN_SLEUTEL = 'afspraak_resultaten';
export const AFSPRAAK_OVERZICHT_MAIL = 'afspraak_resultaten_overzicht';
export const AFSPRAAK_HERINNERING_MAIL = 'afspraak_resultaten_herinnering';
export const AFSPRAAK_VRIJDAG_MAIL = 'afspraak_resultaten_vrijdag';
/** Uur (Nederlandse tijd) van de vooraankondiging op vrijdag. */
export const VRIJDAG_UUR = 16;
export const AFSPRAAK_AFGEROND_ACTIE = 'afspraak_resultaten_afgerond';

export const RESULTATEN = ['doorgegaan', 'geannuleerd', 'verplaatst'] as const;
export type Resultaat = (typeof RESULTATEN)[number];

export const RESULTAAT_LABEL: Record<Resultaat, string> = {
  doorgegaan: 'Doorgegaan',
  geannuleerd: 'Geannuleerd',
  verplaatst: 'Verplaatst',
};

export type RompslompAfspraakFactuur = {
  company_id: number;
  contact_id: number;
  vat_type_id?: number;
  template_id?: number;
};

export type AfspraakResultatenInstelling = {
  /** De klant wiens agents de afspraken plannen en het resultaat invullen. */
  partner_customer_id: string;
  /** Voor wie de afspraken zijn; staat in mails en op de factuur. */
  klant_naam: string;
  /** Het wekelijkse overzicht. */
  ontvangers: string[];
  /** De herinnering als er maandag nog resultaten ontbreken. */
  herinnering_ontvangers: string[];
  /** Prijs per doorgegane afspraak per branche. Andere branches doen niet mee. */
  prijzen: Record<string, number>;
  rompslomp?: RompslompAfspraakFactuur;
  /** Maandag (YYYY-MM-DD) van de eerste week met een overzicht. */
  start_week: string;
  /**
   * Alleen afspraken die op of na deze dag (YYYY-MM-DD, Nederlandse tijd) op
   * status "afspraak" zijn gezet. Wat daarvoor viel, is al met de hand afgerekend.
   */
  vanaf?: string;
};

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const DATUM = /^\d{4}-\d{2}-\d{2}$/;

function adressen(v: unknown): string[] {
  return Array.isArray(v) ? [...new Set(v.map(o => String(o ?? '').trim().toLowerCase()).filter(o => EMAIL.test(o)))] : [];
}

/** Een geldige kalenderdatum als YYYY-MM-DD, anders null. */
export function geldigeDatum(v: unknown): string | null {
  if (typeof v !== 'string' || !DATUM.test(v)) return null;
  const [j, m, d] = v.split('-').map(Number);
  if (j < 2024 || j > 2100) return null;
  const t = new Date(Date.UTC(j, m - 1, d));
  return t.getUTCFullYear() === j && t.getUTCMonth() === m - 1 && t.getUTCDate() === d ? v : null;
}

/** Leest de instelling; bij iets onbruikbaars staat de functie uit (null). */
export function leesAfspraakInstelling(raw: string | null | undefined): AfspraakResultatenInstelling | null {
  if (!raw) return null;
  let x: unknown;
  try { x = JSON.parse(raw); } catch { return null; }
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const a = x as Record<string, unknown>;
  const partner = typeof a.partner_customer_id === 'string' && UUID.test(a.partner_customer_id) ? a.partner_customer_id : null;
  const klant = typeof a.klant_naam === 'string' && a.klant_naam.trim() ? a.klant_naam.trim().slice(0, 80) : null;
  const start = geldigeDatum(a.start_week);
  const prijzen: Record<string, number> = {};
  if (a.prijzen && typeof a.prijzen === 'object') {
    for (const [branch, p] of Object.entries(a.prijzen as Record<string, unknown>)) {
      if (/^[a-z0-9_-]{2,40}$/.test(branch) && typeof p === 'number' && p > 0 && p < 10000) prijzen[branch] = Math.round(p * 100) / 100;
    }
  }
  if (!partner || !klant || !start || Object.keys(prijzen).length === 0) return null;
  const uit: AfspraakResultatenInstelling = {
    partner_customer_id: partner,
    klant_naam: klant,
    ontvangers: adressen(a.ontvangers),
    herinnering_ontvangers: adressen(a.herinnering_ontvangers),
    prijzen,
    start_week: start,
  };
  const vanaf = geldigeDatum(a.vanaf);
  if (vanaf) uit.vanaf = vanaf;
  const r = a.rompslomp as Record<string, unknown> | undefined;
  const geheel = (v: unknown) => (typeof v === 'number' && Number.isInteger(v) && v > 0 ? v : null);
  if (r && typeof r === 'object' && geheel(r.company_id) && geheel(r.contact_id)) {
    uit.rompslomp = { company_id: geheel(r.company_id)!, contact_id: geheel(r.contact_id)! };
    if (geheel(r.vat_type_id)) uit.rompslomp.vat_type_id = geheel(r.vat_type_id)!;
    if (geheel(r.template_id)) uit.rompslomp.template_id = geheel(r.template_id)!;
  }
  return uit;
}

/* ── Datums ──────────────────────────────────────────────────────────── */

/** Nederlandse datum, weekdag (1 = maandag … 7 = zondag) en uur op dat moment. */
export function nlMoment(nu: Date): { datum: string; weekdag: number; uur: number } {
  const p = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Amsterdam', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', weekday: 'short',
  }).formatToParts(nu);
  const g = (t: string) => p.find(x => x.type === t)?.value ?? '';
  const dagen = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
  return { datum: `${g('year')}-${g('month')}-${g('day')}`, weekdag: dagen.indexOf(g('weekday')) + 1, uur: Number(g('hour')) };
}

/** 00:00 Nederlandse tijd op die dag, als ISO-tijdstip (UTC). */
export function nlMiddernacht(datum: string): string {
  const [j, m, d] = datum.split('-').map(Number);
  const gok = Date.UTC(j, m - 1, d);
  return new Date(gok - nlMoment(new Date(gok)).uur * 3600000).toISOString();
}

export function plusDagen(datum: string, n: number): string {
  const [j, m, d] = datum.split('-').map(Number);
  return new Date(Date.UTC(j, m - 1, d + n)).toISOString().slice(0, 10);
}

export type Week = { van: string; tot: string };

/** De vorige volledige kalenderweek (maandag t/m zondag), gezien vanaf nu in Nederland. */
export function vorigeWeek(nu: Date = new Date()): Week {
  const { datum, weekdag } = nlMoment(nu);
  const dezeMaandag = plusDagen(datum, -(weekdag - 1));
  return { van: plusDagen(dezeMaandag, -7), tot: plusDagen(dezeMaandag, -1) };
}

/** De lopende kalenderweek (maandag t/m zondag). */
export function dezeWeek(nu: Date = new Date()): Week {
  const { datum, weekdag } = nlMoment(nu);
  const maandag = plusDagen(datum, -(weekdag - 1));
  return { van: maandag, tot: plusDagen(maandag, 6) };
}

/** Vrijdag om VRIJDAG_UUR: de vooraankondiging over de lopende week (vanaf de startweek). */
export function isVrijdagMoment(nu: Date, startWeek: string): boolean {
  const { weekdag, uur } = nlMoment(nu);
  return weekdag === 5 && uur === VRIJDAG_UUR && dezeWeek(nu).van >= startWeek;
}

const MAANDEN = ['januari', 'februari', 'maart', 'april', 'mei', 'juni', 'juli', 'augustus', 'september', 'oktober', 'november', 'december'];

/** "14 t/m 20 december" of "29 december t/m 4 januari". */
export function weekLabel(w: Week): string {
  const [, m1, d1] = w.van.split('-').map(Number);
  const [, m2, d2] = w.tot.split('-').map(Number);
  return m1 === m2 ? `${d1} t/m ${d2} ${MAANDEN[m2 - 1]}` : `${d1} ${MAANDEN[m1 - 1]} t/m ${d2} ${MAANDEN[m2 - 1]}`;
}

/** "14-12 t/m 20-12", zoals op eerdere facturen. */
export function weekKort(w: Week): string {
  const k = (d: string) => `${d.slice(8, 10)}-${d.slice(5, 7)}`;
  return `${k(w.van)} t/m ${k(w.tot)}`;
}

/** "ma 14 dec" */
export function datumKort(d: string): string {
  const [j, m, dag] = d.split('-').map(Number);
  const wd = ['zo', 'ma', 'di', 'wo', 'do', 'vr', 'za'][new Date(Date.UTC(j, m - 1, dag)).getUTCDay()];
  return `${wd} ${dag} ${MAANDEN[m - 1].slice(0, 3)}`;
}

/* ── Afspraken ───────────────────────────────────────────────────────── */

export type AfspraakRij = {
  assignment_id: string;
  lead_id: string;
  naam: string;
  plaats: string | null;
  branch: string;
  afspraak_op: string | null;
  resultaat: Resultaat | null;
  verplaatst_van: string | null;
  gefactureerd_week: string | null;
};

export type Wijziging = {
  /** Datum van de afspraak zetten of wissen. */
  afspraak_op?: string | null;
  /** Resultaat zetten; null maakt het ongedaan. */
  resultaat?: Resultaat | null;
  /** Alleen bij 'verplaatst': de nieuwe datum, als die bekend is. */
  nieuwe_datum?: string | null;
};

export type Stand = Pick<AfspraakRij, 'afspraak_op' | 'resultaat' | 'verplaatst_van' | 'gefactureerd_week'>;

/**
 * Past een wijziging van de agent toe. Een gefactureerde afspraak ligt vast.
 * Verplaatst met een nieuwe datum = gewoon weer een geplande afspraak op die
 * datum; zonder datum blijft "verplaatst" staan tot er meer bekend is.
 */
export function pasToe(huidig: Stand, w: Wijziging): { ok: true; stand: Stand } | { ok: false; fout: string } {
  if (huidig.gefactureerd_week) return { ok: false, fout: 'Deze afspraak is al gefactureerd en kan niet meer worden gewijzigd' };
  const stand: Stand = { ...huidig };
  if (w.afspraak_op !== undefined) {
    if (w.afspraak_op === null) stand.afspraak_op = null;
    else {
      const d = geldigeDatum(w.afspraak_op);
      if (!d) return { ok: false, fout: 'Kies een geldige datum' };
      stand.afspraak_op = d;
    }
  }
  if (w.resultaat !== undefined) {
    if (w.resultaat === null) stand.resultaat = null;
    else if (!(RESULTATEN as readonly string[]).includes(w.resultaat)) return { ok: false, fout: 'Kies een resultaat' };
    else if (w.resultaat === 'verplaatst' && w.nieuwe_datum) {
      const d = geldigeDatum(w.nieuwe_datum);
      if (!d) return { ok: false, fout: 'Kies een geldige nieuwe datum' };
      if (stand.afspraak_op && d === stand.afspraak_op) return { ok: false, fout: 'De nieuwe datum is gelijk aan de oude' };
      stand.verplaatst_van = stand.afspraak_op;
      stand.afspraak_op = d;
      stand.resultaat = null;
    } else stand.resultaat = w.resultaat;
  }
  return { ok: true, stand };
}

/** Wacht nog op een resultaat: de datum is voorbij (t/m `tot`) en er is niets ingevuld. */
export function wachtOpResultaat(r: Pick<AfspraakRij, 'afspraak_op' | 'resultaat'>, tot: string): boolean {
  return r.afspraak_op !== null && r.afspraak_op <= tot && r.resultaat === null;
}

/**
 * Telt mee voor de herinnering op maandag: wacht op een resultaat, of heeft
 * nog geen datum en geen resultaat (dan weten we niet of hij al geweest is).
 */
export function nogInTeVullen(r: Pick<AfspraakRij, 'afspraak_op' | 'resultaat'>, tot: string): boolean {
  return wachtOpResultaat(r, tot) || (r.afspraak_op === null && r.resultaat === null);
}

export function teFactureren<T extends Pick<AfspraakRij, 'resultaat' | 'gefactureerd_week' | 'branch'>>(rijen: T[], prijzen: Record<string, number>): T[] {
  return rijen.filter(r => r.resultaat === 'doorgegaan' && !r.gefactureerd_week && prijzen[r.branch] !== undefined);
}

export type Actie = 'niets' | 'herinnering' | 'afronden';

/** Maandag 20:00: afronden als alles is ingevuld, anders herinneren. Dinsdag 20:00: afronden. */
export function bepaalActie(nu: Date, opties: { afgerond: boolean; open: number; startWeek: string; week: Week }): Actie {
  if (opties.afgerond || opties.week.van < opties.startWeek) return 'niets';
  const { weekdag, uur } = nlMoment(nu);
  if (uur !== 20) return 'niets';
  if (weekdag === 1) return opties.open > 0 ? 'herinnering' : 'afronden';
  if (weekdag === 2) return 'afronden';
  return 'niets';
}

export type Overzicht = {
  /** Afspraken met een datum in de week (of die uit de week zijn verplaatst). */
  week: AfspraakRij[];
  /** Doorgegaan maar niet in deze week: eerder gepland of pas later ingevuld. Gaan mee op de factuur. */
  nagekomen: AfspraakRij[];
  /** Alles wat op de factuur komt. */
  factuur: AfspraakRij[];
};

export function stelOverzichtSamen(rijen: AfspraakRij[], w: Week, prijzen: Record<string, number>): Overzicht {
  const inWeek = (d: string | null) => d !== null && d >= w.van && d <= w.tot;
  const week = rijen
    .filter(r => inWeek(r.afspraak_op) || inWeek(r.verplaatst_van))
    .sort((a, b) => (a.verplaatst_van && inWeek(a.verplaatst_van) ? a.verplaatst_van : a.afspraak_op ?? '').localeCompare(b.verplaatst_van && inWeek(b.verplaatst_van) ? b.verplaatst_van : b.afspraak_op ?? '') || a.naam.localeCompare(b.naam, 'nl'));
  const factuur = teFactureren(rijen, prijzen);
  const inWeekIds = new Set(week.map(r => r.assignment_id));
  const nagekomen = factuur.filter(r => !inWeekIds.has(r.assignment_id)).sort((a, b) => (a.afspraak_op ?? '').localeCompare(b.afspraak_op ?? '') || a.naam.localeCompare(b.naam, 'nl'));
  return { week, nagekomen, factuur };
}

/* ── Mails ───────────────────────────────────────────────────────────── */

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
const brancheNaam = (b: string) => (b ? b.charAt(0).toUpperCase() + b.slice(1) : b);

/** De tekst in de resultaatkolom, vanuit de week bekeken. */
export function resultaatTekst(r: AfspraakRij, w: Week): string {
  if (r.verplaatst_van && r.verplaatst_van >= w.van && r.verplaatst_van <= w.tot && r.afspraak_op && (r.afspraak_op < w.van || r.afspraak_op > w.tot)) {
    return `Verplaatst naar ${datumKort(r.afspraak_op)}`;
  }
  if (r.resultaat) return RESULTAAT_LABEL[r.resultaat];
  return 'Nog niet ingevuld';
}

const KOP = 'background-color:#f8fafc;padding:10px 14px;border-bottom:1px solid #e2e8f0;font-size:11px;font-weight:700;color:#64748b;text-transform:uppercase;letter-spacing:1px';
const CEL = 'padding:9px 14px;font-size:13px;color:#334155;border-bottom:1px solid #f1f5f9';

function tabel(rijen: AfspraakRij[], w: Week, metDatum = true): string {
  if (rijen.length === 0) return '';
  const kleur = (t: string) => (t === 'Doorgegaan' ? '#047857' : t === 'Nog niet ingevuld' ? '#b45309' : '#334155');
  const regels = rijen.map(r => {
    const t = resultaatTekst(r, w);
    const datum = r.verplaatst_van && r.verplaatst_van >= w.van && r.verplaatst_van <= w.tot && !(r.afspraak_op && r.afspraak_op >= w.van && r.afspraak_op <= w.tot) ? r.verplaatst_van : r.afspraak_op;
    return `<tr>
      ${metDatum ? `<td style="${CEL};white-space:nowrap">${datum ? esc(datumKort(datum)) : '–'}</td>` : ''}
      <td style="${CEL}">${esc(r.naam)}${r.plaats ? `<br><span style="font-size:12px;color:#94a3b8">${esc(r.plaats)}</span>` : ''}</td>
      <td style="${CEL}">${esc(brancheNaam(r.branch))}</td>
      <td style="${CEL};font-weight:600;color:${kleur(t)}">${esc(t)}</td>
    </tr>`;
  }).join('');
  return `<table width="100%" cellpadding="0" cellspacing="0" role="presentation" style="margin:12px 0 20px;border:1px solid #e2e8f0;border-radius:12px;overflow:hidden">
    <tr>${metDatum ? `<td style="${KOP}">Datum</td>` : ''}<td style="${KOP}">Lead</td><td style="${KOP}">Product</td><td style="${KOP}">Resultaat</td></tr>
    ${regels}
  </table>`;
}

function telling(rijen: AfspraakRij[], w: Week): string {
  const per = new Map<string, number>();
  for (const r of rijen) { const t = resultaatTekst(r, w).startsWith('Verplaatst') ? 'Verplaatst' : resultaatTekst(r, w); per.set(t, (per.get(t) ?? 0) + 1); }
  const volgorde = ['Doorgegaan', 'Geannuleerd', 'Verplaatst', 'Nog niet ingevuld'];
  return volgorde.filter(t => per.has(t)).map(t => `${per.get(t)} ${t.toLowerCase()}`).join(', ');
}

const GROET = '<p style="margin:16px 0 0;font-size:14px;color:#334155;line-height:1.6">Met vriendelijke groet,<br>Don Keupink<br>Eigenaar, WarmeLeads</p>';

/** Het wekelijkse overzicht. Bewust zonder bedragen. */
export function bouwOverzichtMail(inst: AfspraakResultatenInstelling, w: Week, o: Overzicht): { onderwerp: string; html: string } {
  const label = weekLabel(w);
  const onderwerp = `Afspraakresultaten ${inst.klant_naam}: ${label}`;
  const samenvatting = o.week.length > 0
    ? `In de week van ${esc(label)} stonden <strong>${o.week.length} ${o.week.length === 1 ? 'afspraak' : 'afspraken'}</strong> gepland: ${esc(telling(o.week, w))}.`
    : `In de week van ${esc(label)} stonden er geen afspraken gepland.`;
  const nagekomen = o.nagekomen.length > 0
    ? `<p style="margin:8px 0 0;font-size:14px;color:#334155;line-height:1.6">Daarnaast ${o.nagekomen.length === 1 ? 'is 1 afspraak' : `zijn ${o.nagekomen.length} afspraken`} uit een eerdere periode alsnog als doorgegaan gemeld:</p>${tabel(o.nagekomen, w)}`
    : '';
  const open = o.week.filter(r => resultaatTekst(r, w) === 'Nog niet ingevuld').length;
  const openTekst = open > 0
    ? `<p style="margin:0;font-size:13px;color:#b45309;line-height:1.6">${open === 1 ? 'Van 1 afspraak is' : `Van ${open} afspraken is`} het resultaat nog niet ingevuld. Als ${open === 1 ? 'die doorgegaan blijkt' : 'die doorgegaan blijken'}, ${open === 1 ? 'komt hij' : 'komen ze'} in een volgend overzicht.</p>`
    : '';
  const html = `
    <p style="margin:0 0 16px;font-size:16px;font-weight:600;color:#0f172a">Beste allemaal,</p>
    <p style="margin:0;font-size:14px;color:#334155;line-height:1.6">Hierbij het overzicht van de afspraken voor ${esc(inst.klant_naam)}. ${samenvatting}</p>
    ${tabel(o.week, w)}
    ${nagekomen}
    ${openTekst}
    ${GROET}`;
  return { onderwerp, html };
}

/**
 * Vooraankondiging op vrijdag: werk de afspraken van deze week bij, uiterlijk
 * maandag 20:00. De lijst toont wat nu nog open staat (ook afspraken in het weekend).
 */
export function bouwVrijdagMail(inst: AfspraakResultatenInstelling, w: Week, open: AfspraakRij[], portaalUrl: string): { onderwerp: string; html: string } {
  const label = weekLabel(w);
  const onderwerp = `Afspraakresultaten ${label} bijwerken vóór maandag 20:00`;
  const lijst = open.length > 0
    ? `<p style="margin:12px 0 0;font-size:14px;color:#334155;line-height:1.6">Van deze ${open.length === 1 ? 'afspraak' : `${open.length} afspraken`} staat het resultaat nog open:</p>${tabel(open, w)}`
    : '<p style="margin:12px 0 0;font-size:14px;color:#334155;line-height:1.6">Op dit moment staat alles al bij. Komen er dit weekend nog afspraken bij, vergeet die dan niet.</p>';
  const html = `
    <p style="margin:0 0 16px;font-size:16px;font-weight:600;color:#0f172a">Beste allemaal,</p>
    <p style="margin:0;font-size:14px;color:#334155;line-height:1.6">
      Maandag om 20:00 maken we het overzicht op van de afspraken voor ${esc(inst.klant_naam)} in de week van ${esc(label)}.
      Willen jullie vóór die tijd per afspraak bijwerken of hij is <strong>doorgegaan</strong>, <strong>geannuleerd</strong> of <strong>verplaatst</strong>? Dat kan bij de lead in het WarmeLeads-portaal.
    </p>
    ${lijst}
    <p style="margin:16px 0"><a href="${esc(portaalUrl)}" style="display:inline-block;background-color:#4f46e5;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:10px 18px;border-radius:8px">Resultaten bijwerken</a></p>
    ${GROET}`;
  return { onderwerp, html };
}

/** Herinnering op maandag: deze afspraken wachten nog op een resultaat. */
export function bouwHerinneringMail(inst: AfspraakResultatenInstelling, w: Week, open: AfspraakRij[], portaalUrl: string): { onderwerp: string; html: string } {
  const onderwerp = `Nog in te vullen: afspraakresultaten ${weekLabel(w)}`;
  const html = `
    <p style="margin:0 0 16px;font-size:16px;font-weight:600;color:#0f172a">Beste allemaal,</p>
    <p style="margin:0;font-size:14px;color:#334155;line-height:1.6">
      Van ${open.length === 1 ? '1 afspraak' : `${open.length} afspraken`} voor ${esc(inst.klant_naam)} is het resultaat nog niet ingevuld.
      Willen jullie per afspraak aangeven of hij is <strong>doorgegaan</strong>, <strong>geannuleerd</strong> of <strong>verplaatst</strong>? Dat kan bij de lead in het WarmeLeads-portaal.
    </p>
    ${tabel(open, w)}
    <p style="margin:0 0 8px;font-size:14px;color:#334155;line-height:1.6">Morgen (dinsdag) om 20:00 maken we het overzicht op met wat er dan staat.</p>
    <p style="margin:16px 0"><a href="${esc(portaalUrl)}" style="display:inline-block;background-color:#4f46e5;color:#ffffff;text-decoration:none;font-weight:600;font-size:14px;padding:10px 18px;border-radius:8px">Resultaten invullen</a></p>
    ${GROET}`;
  return { onderwerp, html };
}

/**
 * Conceptfactuur voor Rompslomp: één regel per branche (aantal × prijs).
 * Zonder _publish, dus een concept dat Don zelf controleert en verstuurt.
 */
export function bouwAfspraakFactuur(inst: AfspraakResultatenInstelling, r: RompslompAfspraakFactuur, w: Week, rijen: AfspraakRij[]): Record<string, unknown> | null {
  const per = new Map<string, number>();
  for (const x of teFactureren(rijen, inst.prijzen)) per.set(x.branch, (per.get(x.branch) ?? 0) + 1);
  if (per.size === 0) return null;
  const kort = weekKort(w);
  const regels = [...per.entries()].sort((a, b) => a[0].localeCompare(b[0])).map(([branch, n]) => {
    const regel: Record<string, unknown> = {
      description: `${brancheNaam(branch)}-afspraken (doorgegaan) ${kort}`.slice(0, 255),
      price_per_unit: inst.prijzen[branch].toFixed(2),
      quantity: n.toFixed(1),
    };
    if (r.vat_type_id) regel.vat_type_id = r.vat_type_id;
    return regel;
  });
  const totaal = [...per.values()].reduce((s, n) => s + n, 0);
  const factuur: Record<string, unknown> = {
    contact_id: r.contact_id,
    description: `Factuur WarmeLeads - ${inst.klant_naam} - ${totaal} ${totaal === 1 ? 'afspraak' : 'afspraken'} (${kort})`.slice(0, 255),
    payment_method: 'pay_transfer',
    api_reference: `wl-afspr-${inst.partner_customer_id.slice(0, 8)}-${w.van}`,
    invoice_lines: regels,
  };
  if (r.template_id) factuur.template_id = r.template_id;
  return { sales_invoice: factuur };
}
