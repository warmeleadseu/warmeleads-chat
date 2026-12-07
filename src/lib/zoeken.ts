import { buildPhoneSearchIlikeClauses, digitsOnlyPhone, sanitizePostgrestIlike } from './phoneSearch';

/**
 * Zoeken door het hele CRM (Ctrl+K): klanten, leads, prospects en facturen in
 * één keer. Hier staan de regels; de route voert ze uit.
 */

export type ZoekSoort = 'klant' | 'lead' | 'prospect' | 'factuur';

export type ZoekItem = {
  soort: ZoekSoort;
  id: string;
  titel: string;
  sub: string | null;
  href: string;
};

export const MIN_TEKENS = 2;
export const PER_SOORT = 6;

/**
 * Zoekterm die veilig in een PostgREST or()-filter past: komma's en haakjes
 * breken de filterlijst, % en _ zijn jokertekens.
 */
export function veiligeTerm(q: string): string {
  return sanitizePostgrestIlike(q.replace(/[,()"]/g, ' ').replace(/\s+/g, ' ').trim()).slice(0, 80);
}

/** Lijkt op een telefoonnummer: alleen cijfers en opmaak, minstens 6 cijfers. */
export function lijktTelefoon(q: string): boolean {
  return /^[+\d\s().-]+$/.test(q.trim()) && digitsOnlyPhone(q).length >= 6;
}

/** Een Nederlandse postcode, met of zonder spatie. */
export function lijktPostcode(q: string): boolean {
  return /^\d{4}\s?[a-z]{2}$/i.test(q.trim());
}

/** Filterregels voor customers. */
export function klantFilter(q: string): string {
  const t = veiligeTerm(q);
  const delen = [`name.ilike.%${t}%`, `contact_person.ilike.%${t}%`, `email.ilike.%${t}%`];
  if (lijktTelefoon(q)) delen.push(...buildPhoneSearchIlikeClauses('phone', q));
  return delen.join(',');
}

/** Filterregels voor leads: naam, e-mail, telefoon en postcode, zoals in de Leads CRM. */
export function leadFilter(q: string): string {
  const t = veiligeTerm(q);
  const delen = [`naam_klant.ilike.%${t}%`, `email.ilike.%${t}%`];
  if (lijktTelefoon(q)) delen.push(...buildPhoneSearchIlikeClauses('telefoonnummer', q));
  if (lijktPostcode(q)) {
    const compact = veiligeTerm(q.replace(/\s+/g, ''));
    const metSpatie = `${compact.slice(0, 4)} ${compact.slice(4)}`;
    delen.push(`postcode.ilike.%${compact}%`, `postcode.ilike.%${metSpatie}%`);
  }
  return delen.join(',');
}

/** Filterregels voor prospects. */
export function prospectFilter(q: string): string {
  const t = veiligeTerm(q);
  const delen = [`company_name.ilike.%${t}%`, `contact_person.ilike.%${t}%`, `email.ilike.%${t}%`];
  if (lijktTelefoon(q)) delen.push(...buildPhoneSearchIlikeClauses('phone', q));
  return delen.join(',');
}

/** Facturen zoeken we alleen op nummer (minstens 4 cijfers). */
export function factuurTerm(q: string): string | null {
  const cijfers = q.trim();
  return /^\d{4,}$/.test(cijfers) ? cijfers : null;
}

const euro = (n: unknown) =>
  typeof n === 'number' || typeof n === 'string'
    ? `€${Number(n).toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
    : null;
const samen = (...d: (string | null | undefined | false)[]) => d.filter(Boolean).join(' · ') || null;

export const FACTUUR_STATUS: Record<string, string> = { open: 'Open', paid: 'Betaald', expired: 'Vervallen', credit_note: 'Creditnota' };

type R = Record<string, unknown>;
const s = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : null);

export function klantItem(r: R): ZoekItem {
  return {
    soort: 'klant', id: String(r.id), titel: s(r.name) ?? 'Klant',
    sub: samen(s(r.contact_person), s(r.email), r.is_active === false && 'inactief'),
    href: `/admin/customers?open=${r.id}`,
  };
}

export function leadItem(r: R): ZoekItem {
  const zoek = s(r.telefoonnummer) ?? s(r.email) ?? s(r.naam_klant) ?? '';
  return {
    soort: 'lead', id: String(r.id), titel: s(r.naam_klant) ?? 'Lead zonder naam',
    sub: samen(s(r.plaatsnaam), s(r.branch), typeof r.created_at === 'string' && new Date(r.created_at).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' })),
    href: `/admin/leads?search=${encodeURIComponent(zoek)}`,
  };
}

export function prospectItem(r: R): ZoekItem {
  return {
    soort: 'prospect', id: String(r.id), titel: s(r.company_name) ?? 'Prospect',
    sub: samen(s(r.contact_person), s(r.city)),
    href: `/admin/prospects?id=${r.id}`,
  };
}

export function factuurItem(r: R): ZoekItem {
  return {
    soort: 'factuur', id: String(r.id), titel: `Factuur ${s(r.invoice_number) ?? ''}`.trim(),
    sub: samen(s(r.customer_name), euro(r.total_incl_btw), FACTUUR_STATUS[String(r.status)] ?? s(r.status)),
    href: r.customer_id ? `/admin/customers?open=${r.customer_id}` : '/admin/invoices',
  };
}

/** Accent- en hoofdletterongevoelig, voor de menupagina's in het palet. */
export function normaliseer(t: string): string {
  return t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}
