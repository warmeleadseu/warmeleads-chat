import { NextRequest, NextResponse } from 'next/server';
import { verifyCronAuth } from '@/lib/cronAuth';
import { createServerClient } from '@/lib/supabase';
import { layout, sendEmail } from '@/lib/email';
import { WEEKOVERZICHT_MAIL_TYPE, bouwConceptFactuur, stelWeekoverzichtenSamen, vensterKort, weekVenster, type KlaarOverzicht, type Venster } from '@/lib/weekoverzichtKlant';
import { haalRompslompToken } from '@/lib/rompslompToken';
import { maakEnVerstuurRompslompFactuur, maakRompslompConcept } from '@/lib/rompslompConcept';
import { logAudit } from '@/lib/audit';
import { alarmeerSuperadmins, escHtml } from '@/lib/superadminAlarm';
import type { SupabaseClient } from '@supabase/supabase-js';
import { WEEKWINST_MAIL_TYPE, WEEKWINST_ONTVANGER, bouwWeekWinstMail, laadWeekWinst } from '@/lib/weekWinstIntern';

const CONCEPT_ACTIE = 'rompslomp_conceptfactuur';

/**
 * Na het overzicht: een factuur in Rompslomp (aantal leads × prijs), als de
 * afspraak dat vraagt. Standaard een concept; met automatisch_versturen meteen
 * definitief en gemaild, plus een melding aan info@warmeleads.eu. Hooguit één per klant per week: het auditlog
 * houdt bij welke week al een concept kreeg. Mislukt het, dan krijgen de
 * superadmins een melding; factureren kan dan altijd nog met de hand.
 */
async function maakConcept(supabase: SupabaseClient, o: KlaarOverzicht, v: Venster): Promise<string> {
  const r = o.afspraak.rompslomp;
  if (!r) return 'geen afspraak';
  if (o.totaal === 0) return 'geen leads';
  const { data: al } = await supabase
    .from('audit_log')
    .select('id')
    .eq('action', CONCEPT_ACTIE)
    .eq('entity_id', o.afspraak.customer_id)
    .contains('details', { van: v.van })
    .limit(1);
  if ((al?.length ?? 0) > 0) return 'al gemaakt';

  const versturen = r.automatisch_versturen === true;
  const { token } = await haalRompslompToken(supabase);
  const body = bouwConceptFactuur(o.klant.name, r, o.afspraak.customer_id, o.venster, o.totaal);
  const uitkomst = !token
    ? { ok: false as const, reden: 'Er is geen Rompslomp-token ingesteld' }
    : versturen
      ? await maakEnVerstuurRompslompFactuur(token, r.company_id, body)
      : await maakRompslompConcept(token, r.company_id, body);

  if (uitkomst.ok) {
    await logAudit({
      adminName: 'Systeem (weekoverzicht)',
      action: CONCEPT_ACTIE,
      entityType: 'customer',
      entityId: o.afspraak.customer_id,
      details: {
        van: v.van, tot: v.tot, aantal: o.totaal, prijs_per_lead: r.prijs_per_lead, rompslomp_id: uitkomst.id,
        verstuurd: versturen, factuurnummer: uitkomst.factuurnummer ?? null,
      },
    });
    if (!versturen) return `concept ${uitkomst.id}`;
    /* Don wil weten dat hij weg is, zonder er iets voor te hoeven doen. */
    const excl = (o.totaal * r.prijs_per_lead).toLocaleString('nl-NL', { style: 'currency', currency: 'EUR' });
    const onderwerp = `Weekfactuur ${o.klant.name} verstuurd${uitkomst.factuurnummer ? ` (${uitkomst.factuurnummer})` : ''}`;
    await sendEmail(WEEKWINST_ONTVANGER, onderwerp, layout(onderwerp, `
      <p style="font-size:14px;color:#334155;line-height:1.6">De weekfactuur voor ${escHtml(o.klant.name)} is definitief gemaakt in Rompslomp en naar de contactpersoon gemaild.</p>
      <p style="font-size:14px;color:#334155;line-height:1.6">${o.totaal} leads × ${escHtml(r.prijs_per_lead.toLocaleString('nl-NL', { style: 'currency', currency: 'EUR' }))} = <strong>${escHtml(excl)}</strong> excl. btw (${escHtml(vensterKort(o.venster))}).</p>`), {
      type: 'weekfactuur_verstuurd',
      metadata: { customer_id: o.afspraak.customer_id, van: v.van, rompslomp_id: uitkomst.id },
    }).catch(e => console.error('[cron/weekoverzicht-klant] melding factuur', e));
    return `verstuurd ${uitkomst.factuurnummer ?? uitkomst.id}`;
  }
  await alarmeerSuperadmins(
    supabase,
    'rompslomp_concept_fout',
    versturen ? `Weekfactuur ${o.klant.name} niet verstuurd` : `Conceptfactuur ${o.klant.name} niet aangemaakt`,
    `<p style="font-size:14px;color:#334155;line-height:1.6">De weekfactuur voor ${escHtml(o.klant.name)} (${o.totaal} leads, ${vensterKort(o.venster)}) kon niet ${versturen ? 'in Rompslomp worden gemaakt en verstuurd' : 'als concept in Rompslomp worden gezet'}. Maak hem met de hand aan.</p>
     <p style="font-size:13px;color:#475569">Melding: ${escHtml(uitkomst.reden)}</p>`,
    { customer_id: o.afspraak.customer_id, van: v.van, fout: uitkomst.reden },
  ).catch(e => console.error('[cron/weekoverzicht-klant] alarm mislukt', e));
  return `mislukt: ${uitkomst.reden}`;
}

/**
 * Zondagavond 23:05: per klant met een afspraak (app_settings
 * weekoverzicht_klanten) het aantal leads van die week per provincie, naar de
 * afgesproken ontvangers. Zie src/lib/weekoverzichtKlant.ts. Met ?proef=1 komt
 * de inhoud terug zonder dat er iets wordt verstuurd. Daarna, als de afspraak
 * dat vraagt, een conceptfactuur in Rompslomp (zie maakConcept). Tot slot het
 * interne winstoverzicht, alleen naar info@warmeleads.eu (stuurWeekWinst).
 */
export const maxDuration = 300;

/** Intern winstoverzicht, alleen naar ons eigen adres (src/lib/weekWinstIntern.ts). */
async function stuurWeekWinst(supabase: SupabaseClient, v: Venster): Promise<string> {
  const { data: al } = await supabase
    .from('email_log')
    .select('id')
    .eq('type', WEEKWINST_MAIL_TYPE)
    .neq('status', 'failed')
    .contains('metadata', { van: v.van })
    .limit(1);
  if ((al?.length ?? 0) > 0) return 'al verstuurd';
  const w = await laadWeekWinst(supabase, v);
  const { onderwerp, html } = bouwWeekWinstMail(v, w);
  const ok = await sendEmail(WEEKWINST_ONTVANGER, onderwerp, layout(onderwerp, html), {
    type: WEEKWINST_MAIL_TYPE,
    metadata: { van: v.van, tot: v.tot, netto: w.week?.netto ?? null, batches: w.batches.length },
  });
  return ok ? 'verstuurd' : 'mislukt';
}

export async function GET(request: NextRequest) {
  const cronError = verifyCronAuth(request);
  if (cronError) return cronError;

  const supabase = createServerClient();
  const venster = weekVenster();
  const overzichten = await stelWeekoverzichtenSamen(supabase, venster);

  if (request.nextUrl.searchParams.get('proef') === '1') {
    return NextResponse.json({
      venster,
      overzichten: overzichten.map(o => ({
        klant: o.klant.name, ontvangers: o.afspraak.ontvangers, totaal: o.totaal, perProvincie: o.perProvincie, onderwerp: o.onderwerp,
        automatisch_versturen: o.afspraak.rompslomp?.automatisch_versturen === true,
        conceptfactuur: o.afspraak.rompslomp && o.totaal > 0 ? bouwConceptFactuur(o.klant.name, o.afspraak.rompslomp, o.afspraak.customer_id, o.venster, o.totaal) : null,
      })),
    });
  }

  let verstuurd = 0;
  const concepten: Record<string, string> = {};
  for (const o of overzichten) {
    /* Niet twee keer dezelfde week naar dezelfde ontvanger, ook als de cron opnieuw draait. */
    const { data: al } = await supabase
      .from('email_log')
      .select('to_email')
      .eq('type', WEEKOVERZICHT_MAIL_TYPE)
      .neq('status', 'failed')
      .contains('metadata', { customer_id: o.afspraak.customer_id, van: venster.van });
    const gehad = new Set((al ?? []).map(r => String(r.to_email).toLowerCase()));
    for (const ontvanger of o.afspraak.ontvangers) {
      if (gehad.has(ontvanger)) continue;
      const ok = await sendEmail(ontvanger, o.onderwerp, layout(o.onderwerp, o.html), {
        type: WEEKOVERZICHT_MAIL_TYPE,
        metadata: { customer_id: o.afspraak.customer_id, van: venster.van, tot: venster.tot, totaal: o.totaal },
      });
      if (ok) verstuurd++;
    }
    concepten[o.klant.name] = await maakConcept(supabase, o, venster).catch(e => `mislukt: ${e instanceof Error ? e.message : String(e)}`);
  }

  /* Los van de klantmails: een fout hier mag die niet tegenhouden. */
  const weekwinst = await stuurWeekWinst(supabase, venster).catch(e => {
    console.error('[cron/weekoverzicht-klant] weekwinst', e);
    return `mislukt: ${e instanceof Error ? e.message : String(e)}`;
  });

  return NextResponse.json({ ok: true, venster, klanten: overzichten.length, verstuurd, concepten, weekwinst });
}
