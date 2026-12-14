import type { OutboundWebhookSettings, WebhookNasturen } from './types';

/**
 * Gefaseerd nasturen via de webhook (op verzoek van Don, 14 dec 2026, eerst
 * voor Groene Vrienden: 73 leads, 23 per dag). Gaat een koppeling aan voor
 * een klant die al leads had, dan wil je die niet in één keer over de
 * ontvanger uitstorten. Toewijzingen van vóór `tot` zijn achterstand: de
 * herhaalronde (integration-sync-retry) slaat ze over en de ochtendronde
 * (/api/cron/webhook-nasturen) stuurt er elke dag `per_dag` door, oudste
 * eerst. Nieuwe leads gaan gewoon direct.
 */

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

/** Mag er vandaag (Nederlandse datum) nog een ronde? Hooguit één per dag. */
export function rondeVandaag(n: WebhookNasturen, vandaag: string): boolean {
  return n.laatste_dag !== vandaag;
}
