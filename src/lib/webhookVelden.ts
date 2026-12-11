/**
 * Branchevelden uit wat Zapier naar de lead-webhook stuurt.
 *
 * Voorheen telde alleen een exact gelijke naam. Een veld dat in Zapier net
 * anders heet ("Reden thuisbatterij", "reden_thuisbatterij " of met een
 * vraagteken) viel dan stil weg, terwijl Zapier liet zien dat het verstuurd
 * was (Domogo, december 2026). Nu tellen hoofdletters, spaties, streepjes en
 * leestekens niet mee, en zegt de uitkomst wat er níet is overgenomen, zodat
 * dat in de logs te zien is.
 */

export function veldSleutel(naam: string): string {
  return naam
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
}

function alsTekst(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) return v.map(alsTekst).filter(Boolean).join(', ');
  if (typeof v === 'object') return '';
  return String(v).trim();
}

export type WebhookVelden = {
  velden: Record<string, string>;
  /** Branchevelden die wel genoemd werden maar leeg waren. */
  leeg: string[];
  /** Namen die we niet konden plaatsen (geen vast veld en geen brancheveld). */
  onbekend: string[];
};

export function veldenUitWebhook(
  body: Record<string, unknown>,
  brancheVelden: Iterable<string>,
  vasteSleutels: ReadonlySet<string>,
): WebhookVelden {
  const perSleutel = new Map<string, string>();
  for (const k of brancheVelden) perSleutel.set(veldSleutel(k), k);
  const vast = new Set([...vasteSleutels].map(veldSleutel));

  const velden: Record<string, string> = {};
  const leeg: string[] = [];
  const onbekend: string[] = [];
  /* Exacte namen eerst, zodat een net andere variant een exact veld niet overschrijft. */
  const exact = (k: string) => (perSleutel.get(veldSleutel(k)) === k ? 0 : 1);
  const sleutels = Object.keys(body).sort((a, b) => exact(a) - exact(b));
  for (const k of sleutels) {
    const s = veldSleutel(k);
    if (vasteSleutels.has(k) || vast.has(s)) continue;
    const doel = perSleutel.get(s);
    if (!doel) { onbekend.push(k); continue; }
    const waarde = alsTekst(body[k]);
    if (!waarde) { if (!(doel in velden)) leeg.push(doel); continue; }
    if (!(doel in velden)) velden[doel] = waarde;
  }
  return { velden, leeg: leeg.filter(l => !(l in velden)), onbekend };
}
