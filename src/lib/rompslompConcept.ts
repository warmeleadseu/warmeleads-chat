import { ROMPSLOMP_API } from './rompslompToken';

/**
 * Een factuur aanmaken in Rompslomp (13 dec 2026, eerst voor de weekfactuur
 * van Domogo).
 *
 * - maakRompslompConcept: zonder `_publish` blijft het een concept; er gaat
 *   niets naar de klant tot iemand hem in Rompslomp definitief maakt.
 * - maakEnVerstuurRompslompFactuur (21 dec 2026, op verzoek van Don): maakt
 *   hem meteen definitief en Rompslomp mailt hem naar de contactpersoon van
 *   het contact. Alleen gebruiken als de afspraak dat uitdrukkelijk zegt.
 *
 * De nachtelijke Rompslomp-sync slaat concepten over; pas na publiceren komt
 * een factuur als externe omzet binnen.
 */

export type ConceptUitkomst =
  | { ok: true; id: number; factuurnummer?: string }
  | { ok: false; reden: string; status?: number };

async function plaatsFactuur(
  token: string,
  companyId: number,
  factuur: Record<string, unknown>,
  doeFetch: typeof fetch,
): Promise<ConceptUitkomst> {
  let res: Response;
  try {
    res = await doeFetch(`${ROMPSLOMP_API}/companies/${companyId}/sales_invoices`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, Accept: 'application/json', 'Content-Type': 'application/json' },
      body: JSON.stringify({ sales_invoice: factuur }),
      cache: 'no-store',
    });
  } catch {
    return { ok: false, reden: 'Rompslomp is niet bereikbaar' };
  }
  const json = (await res.json().catch(() => null)) as {
    sales_invoice?: { id?: number; invoice_number?: string | null };
    error?: { message?: string } | string;
  } | null;
  if (res.ok && json?.sales_invoice?.id) {
    const nr = json.sales_invoice.invoice_number;
    return nr ? { ok: true, id: json.sales_invoice.id, factuurnummer: String(nr) } : { ok: true, id: json.sales_invoice.id };
  }
  const melding = typeof json?.error === 'string' ? json.error : json?.error?.message;
  if (res.status === 401) return { ok: false, status: 401, reden: 'Rompslomp weigert de token' };
  if (res.status === 403) return { ok: false, status: 403, reden: 'De token mag geen facturen aanmaken' };
  return { ok: false, status: res.status, reden: melding ? String(melding).slice(0, 300) : `Rompslomp gaf ${res.status}` };
}

function factuurUit(body: Record<string, unknown>): Record<string, unknown> {
  return { ...((body.sales_invoice as Record<string, unknown> | undefined) ?? {}) };
}

export async function maakRompslompConcept(
  token: string,
  companyId: number,
  body: Record<string, unknown>,
  doeFetch: typeof fetch = fetch,
): Promise<ConceptUitkomst> {
  /* Nooit publiceren vanuit hier, ook niet als de body het vraagt. */
  const factuur = factuurUit(body);
  delete factuur._publish;
  delete factuur.sends_copy_by_email_on_publish;
  return plaatsFactuur(token, companyId, factuur, doeFetch);
}

/** Definitief maken en door Rompslomp laten mailen naar de contactpersoon. */
export async function maakEnVerstuurRompslompFactuur(
  token: string,
  companyId: number,
  body: Record<string, unknown>,
  doeFetch: typeof fetch = fetch,
): Promise<ConceptUitkomst> {
  const factuur = { ...factuurUit(body), _publish: true, sends_copy_by_email_on_publish: true };
  return plaatsFactuur(token, companyId, factuur, doeFetch);
}
