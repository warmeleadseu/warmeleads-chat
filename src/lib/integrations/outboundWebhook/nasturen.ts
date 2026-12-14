import type { OutboundWebhookSettings, WebhookNasturen } from './types';

/**
 * Gefaseerd nasturen via de webhook (op verzoek van Don, 14 dec 2026, eerst
 * voor Groene Vrienden: 73 leads, 23 per dag, verspreid over de dag). Gaat
 * een koppeling aan voor een klant die al leads had, dan wil je die niet in
 * één keer over de ontvanger uitstorten. Toewijzingen van vóór `tot` zijn
 * achterstand: de herhaalronde (integration-sync-retry) slaat ze over en
 * /api/cron/webhook-nasturen stuurt ze elk uur tussen EERSTE_UUR en
 * LAATSTE_UUR (Nederlandse tijd) in kleine porties door, oudste eerst, tot
 * `per_dag` voor die dag is bereikt. Nieuwe leads gaan gewoon direct.
 */

export const EERSTE_UUR = 9;
export const LAATSTE_UUR = 20;

/** Een geldige nasturen-instelling die nog loopt, anders null. */
export function lopendNasturen(settings: Pick<OutboundWebhookSettings, 'nasturen'> | null | undefined): WebhookNasturen | null {
  const n = settings?.nasturen;
  if (!n || n.klaar_op) return null;
  if (!Number.isInteger(n.per_dag) || n.per_dag < 1 || n.per_dag > 500) return null;
  if (!Number.isFinite(Date.parse(n.tot))) return null;
  return n;
}

/** Hoort deze toewijzing bij de achterstand die gefaseerd wordt nagestuurd? */
export function inAchterstand(settings: Pick<OutboundWebhookSettings, 'nasturen'> | null | undefined, assignedAt: string | null | undefined): boolean {
  const n = lopendNasturen(settings);
  if (!n || !assignedAt) return false;
  return Date.parse(assignedAt) < Date.parse(n.tot);
}

/** Hoeveel er vandaag al zijn verstuurd (0 als de teller van een andere dag is). */
export function vandaagVerstuurd(n: WebhookNasturen, vandaag: string): number {
  return n.laatste_dag === vandaag ? Math.max(0, Number(n.vandaag_verstuurd) || 0) : 0;
}

/**
 * Hoeveel er in deze ronde (dit uur) mogen: wat er vandaag nog over is,
 * gelijk verdeeld over de rondes die vandaag nog komen. Buiten het venster 0.
 */
export function portieNu(n: WebhookNasturen, vandaag: string, uur: number): number {
  if (uur < EERSTE_UUR || uur > LAATSTE_UUR) return 0;
  const over = n.per_dag - vandaagVerstuurd(n, vandaag);
  if (over <= 0) return 0;
  const rondesOver = LAATSTE_UUR - uur + 1;
  return Math.ceil(over / rondesOver);
}
