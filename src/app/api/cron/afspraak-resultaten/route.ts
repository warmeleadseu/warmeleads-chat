import { NextRequest, NextResponse } from 'next/server';
import type { SupabaseClient } from '@supabase/supabase-js';
import { verifyCronAuth } from '@/lib/cronAuth';
import { createServerClient } from '@/lib/supabase';
import { EMAIL_BASE_URL, layout, sendEmail } from '@/lib/email';
import { logAudit } from '@/lib/audit';
import { alarmeerSuperadmins, escHtml } from '@/lib/superadminAlarm';
import { haalRompslompToken } from '@/lib/rompslompToken';
import { maakRompslompConcept } from '@/lib/rompslompConcept';
import {
  AFSPRAAK_AFGEROND_ACTIE,
  AFSPRAAK_HERINNERING_MAIL,
  AFSPRAAK_OVERZICHT_MAIL,
  AFSPRAAK_VRIJDAG_MAIL,
  bouwVrijdagMail,
  dezeWeek,
  isVrijdagMoment,
  bepaalActie,
  bouwAfspraakFactuur,
  bouwHerinneringMail,
  bouwOverzichtMail,
  stelOverzichtSamen,
  vorigeWeek,
  nogInTeVullen,
  weekKort,
  type Actie,
  type AfspraakResultatenInstelling,
  type AfspraakRij,
  type Week,
} from '@/lib/afspraakResultaten';
import { laadAfspraakInstelling, laadAfspraken } from '@/lib/afspraakResultatenServer';

/**
 * Afspraakresultaten (src/lib/afspraakResultaten.ts). Draait vrijdag om
 * 14:00 en 15:00 UTC (vooraankondiging om 16:00 NL) en maandag en dinsdag om 18:00 en 19:00 UTC; alleen de run die in Nederland om 20:00 valt
 * doet iets (zo klopt het in zomer- en wintertijd).
 *  - maandag: alles van vorige week ingevuld → overzicht + conceptfactuur,
 *    anders een herinnering;
 *  - dinsdag: overzicht + conceptfactuur met wat er dan staat.
 * Met ?proef=1 komt de inhoud terug zonder dat er iets gebeurt
 * (&actie=herinnering|afronden om een bepaalde stap te bekijken).
 */
export const maxDuration = 120;

async function stuur(supabase: SupabaseClient, type: string, ontvangers: string[], week: Week, mail: { onderwerp: string; html: string }, meta: Record<string, unknown>): Promise<number> {
  /* Niet twee keer dezelfde week naar dezelfde ontvanger, ook als de cron opnieuw draait. */
  const { data: al } = await supabase.from('email_log').select('to_email').eq('type', type).neq('status', 'failed').contains('metadata', { week: week.van });
  const gehad = new Set((al ?? []).map(r => String(r.to_email).toLowerCase()));
  let n = 0;
  for (const aan of ontvangers) {
    if (gehad.has(aan)) continue;
    if (await sendEmail(aan, mail.onderwerp, layout(mail.onderwerp, mail.html), { type, metadata: { week: week.van, ...meta } })) n++;
  }
  return n;
}

async function factureer(supabase: SupabaseClient, inst: AfspraakResultatenInstelling, week: Week, rijen: AfspraakRij[]): Promise<{ status: string; rompslomp_id?: number; aantal: number }> {
  const r = inst.rompslomp;
  const body = r ? bouwAfspraakFactuur(inst, r, week, rijen) : null;
  const ids = rijen.map(x => x.assignment_id);
  if (!r) return { status: 'geen rompslomp-afspraak', aantal: ids.length };
  if (!body) return { status: 'niets te factureren', aantal: 0 };

  const { token } = await haalRompslompToken(supabase);
  const uitkomst = token ? await maakRompslompConcept(token, r.company_id, body) : { ok: false as const, reden: 'Er is geen Rompslomp-token ingesteld' };
  if (!uitkomst.ok) {
    await alarmeerSuperadmins(
      supabase,
      'rompslomp_concept_fout',
      `Conceptfactuur afspraken ${inst.klant_naam} niet aangemaakt`,
      `<p style="font-size:14px;color:#334155;line-height:1.6">De factuur voor ${ids.length} doorgegane afspraken van ${escHtml(inst.klant_naam)} (${weekKort(week)}) kon niet als concept in Rompslomp worden gezet. Ze staan nog als niet gefactureerd en gaan volgende week opnieuw mee, tenzij je ze nu met de hand factureert.</p>
       <p style="font-size:13px;color:#475569">Melding: ${escHtml(uitkomst.reden)}</p>`,
      { week: week.van, fout: uitkomst.reden },
    ).catch(e => console.error('[cron/afspraak-resultaten] alarm mislukt', e));
    return { status: `mislukt: ${uitkomst.reden}`, aantal: ids.length };
  }
  /* Vastleggen dat ze gefactureerd zijn; alleen wat op dat moment nog doorgegaan en open stond. */
  for (let i = 0; i < ids.length; i += 200) {
    const { error } = await supabase
      .from('afspraak_resultaten')
      .update({ gefactureerd_week: week.van, updated_at: new Date().toISOString() })
      .in('assignment_id', ids.slice(i, i + 200))
      .eq('resultaat', 'doorgegaan')
      .is('gefactureerd_week', null);
    if (error) console.error('[cron/afspraak-resultaten] markeren mislukt', error.message);
  }
  return { status: 'concept', rompslomp_id: uitkomst.id, aantal: ids.length };
}

export async function GET(request: NextRequest) {
  const cronError = verifyCronAuth(request);
  if (cronError) return cronError;

  const supabase = createServerClient();
  const inst = await laadAfspraakInstelling(supabase);
  if (!inst) return NextResponse.json({ ok: true, uit: true });

  const nu = new Date();
  const week = vorigeWeek(nu);
  const { data: al } = await supabase
    .from('audit_log')
    .select('id')
    .eq('action', AFSPRAAK_AFGEROND_ACTIE)
    .eq('entity_id', inst.partner_customer_id)
    .contains('details', { week: week.van })
    .limit(1);
  const afgerond = (al?.length ?? 0) > 0;

  const rijen = await laadAfspraken(supabase, inst);
  /* Zonder datum achteraan in de herinnering. */
  const open = rijen.filter(r => nogInTeVullen(r, week.tot)).sort((a, b) => (a.afspraak_op ?? '9999').localeCompare(b.afspraak_op ?? '9999') || a.naam.localeCompare(b.naam, 'nl'));
  const portaalUrl = `${EMAIL_BASE_URL}/portal?afspraken=1`;

  const sp = request.nextUrl.searchParams;

  /* Vrijdag: vooraankondiging over de lopende week, met de deadline maandag 20:00. */
  const lopend = dezeWeek(nu);
  const openLopend = rijen.filter(r => nogInTeVullen(r, lopend.tot)).sort((a, b) => (a.afspraak_op ?? '9999').localeCompare(b.afspraak_op ?? '9999') || a.naam.localeCompare(b.naam, 'nl'));
  if (sp.get('proef') === '1' && sp.get('actie') === 'vrijdag') {
    return NextResponse.json({ week: lopend, open: openLopend.length, vrijdag: bouwVrijdagMail(inst, lopend, openLopend, portaalUrl) });
  }
  if (sp.get('proef') !== '1' && isVrijdagMoment(nu, inst.start_week)) {
    const verstuurd = await stuur(supabase, AFSPRAAK_VRIJDAG_MAIL, inst.herinnering_ontvangers, lopend, bouwVrijdagMail(inst, lopend, openLopend, portaalUrl), { open: openLopend.length });
    return NextResponse.json({ ok: true, week: lopend, actie: 'vrijdag', open: openLopend.length, verstuurd });
  }

  if (sp.get('proef') === '1') {
    const gevraagd = sp.get('actie');
    const actie: Actie = gevraagd === 'herinnering' || gevraagd === 'afronden' ? gevraagd : bepaalActie(nu, { afgerond, open: open.length, startWeek: inst.start_week, week });
    const o = stelOverzichtSamen(rijen, week, inst.prijzen);
    return NextResponse.json({
      week, afgerond, actie, open: open.length,
      herinnering: bouwHerinneringMail(inst, week, open, portaalUrl),
      overzicht: bouwOverzichtMail(inst, week, o),
      factuur: inst.rompslomp ? bouwAfspraakFactuur(inst, inst.rompslomp, week, o.factuur) : null,
    });
  }

  const actie = bepaalActie(nu, { afgerond, open: open.length, startWeek: inst.start_week, week });
  if (actie === 'niets') return NextResponse.json({ ok: true, week, actie, afgerond, open: open.length });

  if (actie === 'herinnering') {
    const verstuurd = await stuur(supabase, AFSPRAAK_HERINNERING_MAIL, inst.herinnering_ontvangers, week, bouwHerinneringMail(inst, week, open, portaalUrl), { open: open.length });
    return NextResponse.json({ ok: true, week, actie, open: open.length, verstuurd });
  }

  const o = stelOverzichtSamen(rijen, week, inst.prijzen);
  /* Eerst vastleggen dat deze week is afgerond: zo kan een tweede run nooit een tweede factuur maken. */
  await logAudit({
    adminName: 'Systeem (afspraakresultaten)',
    action: AFSPRAAK_AFGEROND_ACTIE,
    entityType: 'customer',
    entityId: inst.partner_customer_id,
    details: { week: week.van, tot: week.tot, in_week: o.week.length, nagekomen: o.nagekomen.length, te_factureren: o.factuur.length, nog_open: open.length },
  });
  const verstuurd = await stuur(supabase, AFSPRAAK_OVERZICHT_MAIL, inst.ontvangers, week, bouwOverzichtMail(inst, week, o), { in_week: o.week.length, doorgegaan: o.factuur.length });
  const factuur = await factureer(supabase, inst, week, o.factuur).catch(e => ({ status: `mislukt: ${e instanceof Error ? e.message : String(e)}`, aantal: o.factuur.length }));
  await logAudit({
    adminName: 'Systeem (afspraakresultaten)',
    action: 'rompslomp_conceptfactuur',
    entityType: 'customer',
    entityId: inst.partner_customer_id,
    details: { week: week.van, soort: 'afspraken', ...factuur },
  });
  return NextResponse.json({ ok: true, week, actie, verstuurd, factuur });
}
