import { NextRequest, NextResponse } from 'next/server';
import { verifyCronAuth } from '@/lib/cronAuth';
import { createServerClient } from '@/lib/supabase';
import { layout, sendEmail } from '@/lib/email';
import { WEEKOVERZICHT_MAIL_TYPE, stelWeekoverzichtenSamen, weekVenster } from '@/lib/weekoverzichtKlant';

/**
 * Zondagavond 23:05: per klant met een afspraak (app_settings
 * weekoverzicht_klanten) het aantal leads van die week per provincie, naar de
 * afgesproken ontvangers. Zie src/lib/weekoverzichtKlant.ts. Met ?proef=1 komt
 * de inhoud terug zonder dat er iets wordt verstuurd.
 */
export const maxDuration = 60;

export async function GET(request: NextRequest) {
  const cronError = verifyCronAuth(request);
  if (cronError) return cronError;

  const supabase = createServerClient();
  const venster = weekVenster();
  const overzichten = await stelWeekoverzichtenSamen(supabase, venster);

  if (request.nextUrl.searchParams.get('proef') === '1') {
    return NextResponse.json({
      venster,
      overzichten: overzichten.map(o => ({ klant: o.klant.name, ontvangers: o.afspraak.ontvangers, totaal: o.totaal, perProvincie: o.perProvincie, onderwerp: o.onderwerp })),
    });
  }

  let verstuurd = 0;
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
  }

  return NextResponse.json({ ok: true, venster, klanten: overzichten.length, verstuurd });
}
