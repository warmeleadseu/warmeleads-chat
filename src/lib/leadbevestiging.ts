import { createHmac, timingSafeEqual } from 'node:crypto';
import { nlTijdstip } from './klantTaken';
import { validatePhone } from './phoneValidation';

/**
 * Leadbevestiging: de aanvrager hoort meteen wie hem gaat bellen, controleert
 * zijn nummer en kiest eventueel een belmoment.
 *
 * Waarom: een fout nummer kost ons een creditering en de klant een lead, en
 * wie het telefoontje verwacht, neemt vaker op. Hier staan de regels; de
 * server (leadbevestigingServer.ts) voert ze uit.
 */

/* ---------- Persoonlijke link ---------- */

function sleutel(): string {
  const s = process.env.AGENDA_TOKEN_SECRET || process.env.CRON_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!s) throw new Error('Geen servergeheim beschikbaar voor bevestigingslinks');
  return s;
}

export function maakBevestigToken(leadId: string): string {
  return createHmac('sha256', sleutel()).update(`lead-bevestiging:${leadId}`).digest('hex').slice(0, 32);
}

export function controleerBevestigToken(leadId: string, token: unknown): boolean {
  if (typeof token !== 'string' || !token) return false;
  const verwacht = maakBevestigToken(leadId);
  if (token.length !== verwacht.length) return false;
  return timingSafeEqual(Buffer.from(token), Buffer.from(verwacht));
}

export type BevestigKeuze = 'ja' | 'nummer' | 'moment';

export function bevestigUrl(leadId: string, keuze?: BevestigKeuze, siteUrl?: string): string {
  const basis = siteUrl || process.env.NEXT_PUBLIC_SITE_URL || 'https://www.warmeleads.eu';
  return `${basis}/bevestig/${leadId}?t=${maakBevestigToken(leadId)}${keuze ? `&k=${keuze}` : ''}`;
}

/* ---------- Wanneer en aan wie ---------- */

/** Mails gaan tussen 8 en 21 uur Nederlandse tijd; daarbuiten wachten ze. */
export const VERZEND_VAN = 8;
export const VERZEND_TOT = 21;
/** Wacht even na de eerste levering, zodat alle bedrijven die de lead krijgen in één mail staan. */
export const WACHT_MINUTEN = 3;
/** Na deze tijd sinds de levering heeft een "wij bellen je binnenkort"-mail geen zin meer. */
export const MAX_UREN_NA_LEVERING = 16;
/** Oudere aanvragen (bijvoorbeeld uit een terugkijkperiode) krijgen geen mail. */
export const MAX_DAGEN_OUD = 10;
/** Hoe vaak een aanvrager zijn antwoord mag aanpassen. */
export const MAX_REACTIES = 12;

function nlDelen(nu: Date): { datum: string; uur: number; minuut: number; weekdag: number } {
  const f = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit',
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23', weekday: 'short',
  });
  const d: Record<string, string> = {};
  for (const p of f.formatToParts(nu)) d[p.type] = p.value;
  const weekdagen = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
  return {
    datum: `${d.year}-${d.month}-${d.day}`,
    uur: Number(d.hour),
    minuut: Number(d.minute),
    weekdag: weekdagen.indexOf(d.weekday),
  };
}

export function binnenVerzendvenster(nu: Date = new Date()): boolean {
  const { uur } = nlDelen(nu);
  return uur >= VERZEND_VAN && uur < VERZEND_TOT;
}

/** Een e-mailadres waar we iets heen kunnen sturen. */
export function bruikbaarAdres(email: unknown): string | null {
  if (typeof email !== 'string') return null;
  const e = email.trim().toLowerCase();
  return /^[^\s@]+@[^\s@]+\.[a-z]{2,}$/.test(e) ? e : null;
}

/* ---------- Belmomenten ---------- */

export const DAGDELEN = {
  ochtend: { van: 9, tot: 12, tekst: 'in de ochtend (9–12 uur)' },
  middag: { van: 12, tot: 17, tekst: 'in de middag (12–17 uur)' },
  avond: { van: 17, tot: 20, tekst: 'in de avond (17–20 uur)' },
} as const;
export type Dagdeel = keyof typeof DAGDELEN;
export const DAGDEEL_VOLGORDE: Dagdeel[] = ['ochtend', 'middag', 'avond'];

export type KeuzeDag = { datum: string; label: string; dagdelen: Dagdeel[] };

function plusDagen(datum: string, n: number): string {
  const d = new Date(`${datum}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

function dagLabel(datum: string, index: number, vandaag: string): string {
  const d = new Date(`${datum}T12:00:00Z`);
  const lang = d.toLocaleDateString('nl-NL', { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  if (datum === vandaag) return `Vandaag (${lang})`;
  if (index <= 1 && datum === plusDagen(vandaag, 1)) return `Morgen (${lang})`;
  return lang.charAt(0).toUpperCase() + lang.slice(1);
}

/**
 * De dagen en dagdelen waaruit de aanvrager kan kiezen: vandaag (wat er nog
 * over is) en de eerstvolgende werkdagen plus zaterdag, zondag niet. Een
 * dagdeel moet nog minstens een uur open zijn.
 */
export function keuzeDagen(nu: Date = new Date(), aantal = 4): KeuzeDag[] {
  const { datum: vandaag } = nlDelen(nu);
  const uit: KeuzeDag[] = [];
  for (let i = 0; uit.length < aantal && i < 10; i++) {
    const datum = plusDagen(vandaag, i);
    const weekdag = new Date(`${datum}T12:00:00Z`).getUTCDay();
    if (weekdag === 0) continue;
    const dagdelen = DAGDEEL_VOLGORDE.filter(dd => {
      if (weekdag === 6 && dd === 'avond') return false;
      return nlTijdstip(datum, DAGDELEN[dd].tot).getTime() - nu.getTime() >= 60 * 60_000;
    });
    if (dagdelen.length === 0) continue;
    uit.push({ datum, label: dagLabel(datum, i, vandaag), dagdelen });
  }
  return uit;
}

/** Een gekozen moment controleren en omzetten naar het begin van het dagdeel. */
export function leesMoment(
  datum: unknown,
  dagdeel: unknown,
  nu: Date = new Date(),
): { ok: true; iso: string; tekst: string } | { ok: false; fout: string } {
  if (typeof datum !== 'string' || typeof dagdeel !== 'string' || !(dagdeel in DAGDELEN)) {
    return { ok: false, fout: 'Kies een dag en een dagdeel' };
  }
  const dag = keuzeDagen(nu).find(d => d.datum === datum);
  if (!dag || !dag.dagdelen.includes(dagdeel as Dagdeel)) return { ok: false, fout: 'Dit moment is niet meer te kiezen' };
  const dd = DAGDELEN[dagdeel as Dagdeel];
  /* Vandaag al begonnen: dan vanaf nu, afgerond op het volgende kwartier. */
  let start = nlTijdstip(datum, dd.van);
  if (start.getTime() < nu.getTime()) {
    start = new Date(Math.ceil(nu.getTime() / (15 * 60_000)) * 15 * 60_000);
  }
  const dagTekst = dag.label.startsWith('Vandaag') ? 'vandaag' : dag.label.startsWith('Morgen') ? 'morgen' : dag.label.toLowerCase();
  return { ok: true, iso: start.toISOString(), tekst: `${dagTekst} ${dd.tekst}` };
}

/* ---------- Nummer ---------- */

/** Een nieuw nummer van de aanvrager, genormaliseerd naar 06… of 0…; anders een foutmelding. */
export function leesNieuwNummer(raw: unknown): { ok: true; nummer: string } | { ok: false; fout: string } {
  if (typeof raw !== 'string' || !raw.trim()) return { ok: false, fout: 'Vul je telefoonnummer in' };
  if (raw.length > 30 || !/^[+\d\s().-]+$/.test(raw.trim())) return { ok: false, fout: 'Dit lijkt geen telefoonnummer' };
  const v = validatePhone(raw);
  if (!v.valid || !v.normalized || !/^0\d{8,9}$/.test(v.normalized)) {
    return { ok: false, fout: 'Dit nummer klopt niet. Gebruik een Nederlands of Belgisch nummer, bijvoorbeeld 06 12 34 56 78.' };
  }
  return { ok: true, nummer: v.normalized };
}

/** Gelijk nummer, ongeacht schrijfwijze (+31, spaties, streepjes). */
export function zelfdeNummer(a: string | null | undefined, b: string | null | undefined): boolean {
  if (!a || !b) return false;
  const na = validatePhone(a).normalized.replace(/\D/g, '');
  const nb = validatePhone(b).normalized.replace(/\D/g, '');
  return na.length > 0 && na === nb;
}

/** 0612345678 → 06 12 34 56 78; vaste nummers in blokjes van drie/twee. */
export function toonNummer(raw: string | null | undefined): string {
  if (!raw) return '';
  const n = validatePhone(raw).normalized;
  if (/^0[46]\d{8}$/.test(n)) return `${n.slice(0, 2)} ${n.slice(2, 4)} ${n.slice(4, 6)} ${n.slice(6, 8)} ${n.slice(8)}`;
  if (/^0\d{9}$/.test(n)) return `${n.slice(0, 3)} ${n.slice(3, 6)} ${n.slice(6)}`;
  return raw.trim();
}

/* ---------- Mail ---------- */

const PRODUCT: Record<string, string> = {
  thuisbatterij: 'een thuisbatterij',
  thuisbatterijen: 'een thuisbatterij',
  warmtepomp: 'een warmtepomp',
  warmtepompen: 'een warmtepomp',
  zonnepanelen: 'zonnepanelen',
  airco: 'een airco',
  aircos: 'een airco',
  financial_lease: 'financial lease',
  kozijnen: 'kozijnen',
  isolatie: 'isolatie',
  laadpaal: 'een laadpaal',
  dakkapel: 'een dakkapel',
};

export function productTekst(branch: string | null | undefined): string | null {
  if (!branch) return null;
  const slug = branch.toLowerCase().trim().replace(/[\s-]+/g, '_');
  return PRODUCT[slug] ?? null;
}

export function bedrijvenTekst(namen: string[]): string {
  const n = namen.map(s => s.trim()).filter(Boolean);
  if (n.length <= 1) return n[0] ?? '';
  return `${n.slice(0, -1).join(', ')} en ${n[n.length - 1]}`;
}

export function voornaam(naam: string | null | undefined): string | null {
  const v = (naam ?? '').trim().split(/\s+/)[0] ?? '';
  if (v.length < 2 || /\d|@/.test(v)) return null;
  return v.charAt(0).toUpperCase() + v.slice(1);
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export type MailGegevens = {
  leadId: string;
  naam: string | null;
  branch: string | null;
  bedrijven: string[];
  nummer: string | null;
  siteUrl?: string;
};

export function bevestigingsMail(g: MailGegevens): { subject: string; html: string; text: string } {
  const wie = bedrijvenTekst(g.bedrijven) || 'Een specialist uit je regio';
  const meer = g.bedrijven.length > 1;
  const product = productTekst(g.branch);
  const aanvraag = product ? `je aanvraag voor ${product}` : 'je aanvraag';
  const groet = voornaam(g.naam);
  const nummer = toonNummer(g.nummer);
  const url = (k?: BevestigKeuze) => bevestigUrl(g.leadId, k, g.siteUrl);

  const subject = `${wie} ${meer ? 'nemen' : 'neemt'} contact met je op`;
  const knop = (href: string, tekst: string, hoofd: boolean) =>
    `<a href="${href}" style="display:block;margin:0 0 10px;padding:13px 18px;border-radius:10px;text-align:center;font-weight:700;font-size:15px;text-decoration:none;${hoofd ? 'background:#16a34a;color:#ffffff' : 'background:#ffffff;color:#3B2F75;border:2px solid #e2e8f0'}">${tekst}</a>`;

  const html = `<!DOCTYPE html><html lang="nl"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"></head>
<body style="margin:0;padding:0;background:#f1f5f9;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif">
<table width="100%" cellpadding="0" cellspacing="0" role="presentation"><tr><td align="center" style="padding:32px 14px">
<table width="520" cellpadding="0" cellspacing="0" role="presentation" style="max-width:520px;width:100%;background:#ffffff;border-radius:14px;overflow:hidden;border:1px solid #e2e8f0">
<tr><td style="height:5px;background:linear-gradient(90deg,#3B2F75,#E04E9A,#F59E42)"></td></tr>
<tr><td style="padding:30px 30px 8px;font-size:16px;line-height:1.6;color:#334155">
  <p style="margin:0 0 14px">${groet ? `Hoi ${esc(groet)},` : 'Hoi,'}</p>
  <p style="margin:0 0 14px">Bedankt voor ${esc(aanvraag)}. We hebben je aanvraag doorgegeven aan <strong style="color:#0f172a">${esc(wie)}</strong>. ${meer ? 'Zij bellen' : 'Zij belt'} je binnenkort om je verder te helpen.</p>
  ${nummer ? `<p style="margin:0 0 6px">Klopt dit nummer?</p>
  <p style="margin:0 0 20px;font-size:24px;font-weight:800;letter-spacing:0.02em;color:#0f172a">${esc(nummer)}</p>` : ''}
  ${nummer ? knop(url('ja'), '✓ Ja, dit klopt', true) : ''}
  ${knop(url('nummer'), nummer ? 'Nee, mijn nummer is anders' : 'Geef je telefoonnummer door', !nummer)}
  ${knop(url('moment'), '📅 Kies wanneer het jou uitkomt', false)}
  <p style="margin:16px 0 0;font-size:13px;color:#64748b">Zo weet ${meer ? 'iedereen' : esc(wie)} meteen op welk nummer en wanneer je het best bereikbaar bent.</p>
</td></tr>
<tr><td style="padding:22px 30px 26px;font-size:12px;line-height:1.6;color:#94a3b8">
  Je ontvangt deze e-mail omdat je via een formulier van WarmeLeads een aanvraag deed. Geen aanvraag gedaan of geen interesse meer? Mail naar <a href="mailto:info@warmeleads.eu" style="color:#94a3b8">info@warmeleads.eu</a>, dan geven wij je gegevens niet meer door. Lees meer in onze <a href="https://www.warmeleads.eu/privacyverklaring#aanvragers" style="color:#94a3b8">privacyverklaring</a>.
</td></tr>
</table>
</td></tr></table>
</body></html>`;

  const text = [
    groet ? `Hoi ${groet},` : 'Hoi,',
    '',
    `Bedankt voor ${aanvraag}. We hebben je aanvraag doorgegeven aan ${wie}. ${meer ? 'Zij bellen' : 'Zij belt'} je binnenkort om je verder te helpen.`,
    '',
    ...(nummer ? [`Klopt dit nummer? ${nummer}`, `Ja: ${url('ja')}`, `Nee, mijn nummer is anders: ${url('nummer')}`] : [`Geef je telefoonnummer door: ${url('nummer')}`]),
    `Kies wanneer het jou uitkomt: ${url('moment')}`,
    '',
    'Geen aanvraag gedaan of geen interesse meer? Mail naar info@warmeleads.eu, dan geven wij je gegevens niet meer door.',
  ].join('\n');

  return { subject, html, text };
}

/* ---------- Wat de klant ziet ---------- */

export type Bevestiging = {
  verstuurd_op: string | null;
  nummer: 'bevestigd' | 'ander_nummer' | null;
  oud_nummer: string | null;
  voorkeur_op: string | null;
  voorkeur_tekst: string | null;
  gereageerd_op: string | null;
};
