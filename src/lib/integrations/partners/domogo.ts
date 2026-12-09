import { splitsNaam } from '../outboundWebhook/naam';
import { splitsHuisnummer } from './sollit';
import { kortAntwoord } from './verberg';
import type { PartnerAntwoord, PartnerDefinitie, PartnerLead, PartnerPayloadContext, PartnerUitslag } from './types';

/**
 * Domogo: thuisbatterijspecialist uit Utrecht met een eigen formulierensysteem.
 * Eerste levering via deze koppeling: december 2026 (branche domogo_thuisbatterij).
 *
 * API (aangeleverd door Domogo, 9 dec 2026):
 * - POST https://forms.domogo.nl/warme-leads/submissions
 * - Authorization: Bearer <sleutel>, sleutel begint met "dfk_"
 * - JSON: { payload: { voornaam, achternaam, email, telefoon, straat, huisnummer,
 *   toevoeging, postcode, plaats, land, zonnepanelen, koophuis,
 *   reden_thuisbatterij, termijn, externe_id, externe_verzameling } }, alles tekst
 * - externe_id is ons lead-id, zodat Domogo dubbele leveringen herkent.
 */

const ENDPOINT = 'https://forms.domogo.nl/warme-leads/submissions';
const SLEUTEL = /^dfk_[A-Za-z0-9_-]{20,200}$/;

/** De sleutel zoals Domogo hem aanlevert (eventueel met "Bearer " of aanhalingstekens). */
export function leesDomogoSleutel(invoer: string): string | null {
  const s = invoer.trim().replace(/^['"]|['"]$/g, '').trim().replace(/^Bearer\s+/i, '');
  return SLEUTEL.test(s) ? s : null;
}

function tekst(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'boolean') return v ? 'Ja' : 'Nee';
  if (Array.isArray(v)) return v.filter(x => x !== null && x !== undefined && String(x).trim() !== '').map(x => String(x).trim()).join(', ');
  if (typeof v === 'object') return '';
  return String(v).trim();
}

/** +31612345678 of 0031 6 1234 5678 naar 0612345678, zoals Domogo het voorbeeld geeft. België blijft internationaal. */
export function domogoTelefoon(v: string | null): string {
  const kaal = tekst(v).replace(/[\s().-]/g, '');
  if (!kaal) return '';
  const nl = /^(?:\+31|0031)(\d{9})$/.exec(kaal);
  if (nl) return `0${nl[1]}`;
  return kaal;
}

const LAND: Record<string, string> = { NL: 'Nederland', BE: 'België', DE: 'Duitsland' };

export function bouwDomogoPayload(lead: PartnerLead, ctx: PartnerPayloadContext): Record<string, unknown> {
  const naam = splitsNaam(lead.naam_klant);
  const huis = splitsHuisnummer(lead.huisnummer);
  const cf = lead.custom_fields ?? {};
  const landCode = (tekst(lead.land) || 'NL').toUpperCase();
  return {
    payload: {
      voornaam: tekst(naam.voornaam),
      achternaam: tekst(naam.achternaam),
      email: tekst(lead.email),
      telefoon: domogoTelefoon(lead.telefoonnummer),
      straat: tekst(ctx.straat) || tekst(cf.straat),
      huisnummer: tekst(huis.nummer),
      toevoeging: tekst(huis.toevoeging),
      postcode: tekst(lead.postcode).replace(/\s+/g, '').toUpperCase(),
      plaats: tekst(lead.plaatsnaam),
      land: LAND[landCode] ?? landCode,
      /* De vragen uit het formulier; bestaan ze niet in deze branche, dan leeg. */
      zonnepanelen: tekst(cf.zonnepanelen),
      koophuis: tekst(cf.koophuis),
      reden_thuisbatterij: tekst(cf.reden_thuisbatterij),
      termijn: tekst(cf.termijn),
      externe_id: lead.id,
      externe_verzameling: ctx.brancheNaam ? `WarmeLeads - ${ctx.brancheNaam}` : 'WarmeLeads',
    },
  };
}

/** Testlead: herkenbaar als test, met het adres van WarmeLeads. */
export function bouwDomogoTestPayload(opties: { telefoon?: string | null } = {}): Record<string, unknown> {
  return {
    payload: {
      voornaam: 'TEST',
      achternaam: 'WarmeLeads koppeling (niet opvolgen, mag verwijderd worden)',
      email: 'test@warmeleads.eu',
      telefoon: domogoTelefoon(opties.telefoon ?? null) || '0612345678',
      straat: 'Kattegat',
      huisnummer: '50',
      toevoeging: 'a',
      postcode: '9723JP',
      plaats: 'Groningen',
      land: 'Nederland',
      zonnepanelen: 'TEST',
      koophuis: 'TEST',
      reden_thuisbatterij: 'TEST: controle van de koppeling met WarmeLeads, geen echte aanvraag',
      termijn: 'TEST',
      externe_id: 'warmeleads-testlevering',
      externe_verzameling: 'WarmeLeads - TEST',
    },
  };
}

export function beoordeelDomogo(a: PartnerAntwoord): PartnerUitslag {
  if (a.timeout) return { soort: 'tijdelijk', melding: 'Geen antwoord van Domogo binnen de wachttijd' };
  if (a.netwerkfout || a.status === 0) return { soort: 'tijdelijk', melding: 'Domogo was niet bereikbaar' };
  if (a.status >= 200 && a.status < 300) return { soort: 'gelukt' };
  if (a.status === 429) {
    const sec = Number(a.retryAfter);
    return { soort: 'tijdelijk', melding: 'Domogo vraagt om even te wachten (te veel verzoeken)', wachtSeconden: Number.isFinite(sec) && sec > 0 ? sec : 60 };
  }
  if (a.status >= 500) return { soort: 'tijdelijk', melding: `Storing bij Domogo (HTTP ${a.status})` };
  if (a.status === 401 || a.status === 403) {
    return { soort: 'blijvend', melding: `Domogo weigert de API-sleutel (HTTP ${a.status}). Vraag Domogo om een nieuwe sleutel en vul die opnieuw in.` };
  }
  const detail = kortAntwoord(a.body);
  return { soort: 'blijvend', melding: `Domogo weigerde de lead (HTTP ${a.status})${detail ? `: ${detail}` : ''}` };
}

export const DOMOGO: PartnerDefinitie = {
  id: 'domogo',
  provider: 'partner_domogo',
  naam: 'Domogo',
  tagline: 'Leads automatisch in het aanvraagsysteem van Domogo',
  logo: null,
  urlUitleg: 'Plak de API-sleutel die Domogo heeft aangeleverd (begint met dfk_).',
  invoerLabel: 'API-sleutel',
  invoerPlaceholder: 'dfk_…',
  leesToken: leesDomogoSleutel,
  bouwUrl: () => ENDPOINT,
  urlHint: token => `API-sleutel dfk_••••${token.slice(-4)}`,
  authHeader: token => `Bearer ${token}`,
  bouwPayload: bouwDomogoPayload,
  bouwTestPayload: bouwDomogoTestPayload,
  beoordeel: beoordeelDomogo,
  timeoutMs: 15_000,
  pauzeMs: 500,
  maxLeeftijdUren: 72,
};
