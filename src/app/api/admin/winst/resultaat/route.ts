import { NextRequest, NextResponse } from 'next/server';
import { requireSuperAdmin } from '@/lib/adminAuth';
import { createServerClient } from '@/lib/supabase';
import type { PeriodeSoort } from '@/lib/resultaatPerPeriode';
import { RESULTAAT_START, laadResultaat } from '@/lib/resultaatLaden';

/**
 * Resultaat per periode: verdiende omzet min advertentiekosten, min
 * winstdeling (src/lib/winstdeling.ts), min personeelskosten. Gefactureerd volgt dezelfde definitie als het
 * live-dashboard (src/lib/omzetPerMaand.ts); externe facturen (Rompslomp)
 * tellen als verdiend én gefactureerd op hun factuurdatum. Vanaf 1 mei 2026 (sinds dan zijn de advertentiekosten
 * bekend). Alleen superadmin. Zie src/lib/resultaatPerPeriode.ts.
 *
 * Filters:
 * - uitsluiten: klant-id's die niet meetellen. Hun omzet, hun leveringen en
 *   hun deel van de advertentiekosten (de kosten van de leads die zij kregen,
 *   gedeeld door het aantal klanten van die lead) gaan eruit. Bijvoorbeeld een
 *   partij die afspraken voor ons belt.
 * - afspraken=1: de afsprakenbatches tellen mee, per geleverde afspraak op de
 *   dag dat hij werd ingepland (geannuleerd of verzet telt niet).
 */

export const maxDuration = 60;

const PERIODES: PeriodeSoort[] = ['dag', 'week', 'maand', 'kwartaal', 'jaar'];
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export async function GET(request: NextRequest) {
  const { error: geenToegang } = await requireSuperAdmin(request);
  if (geenToegang) return geenToegang;

  const soortIn = request.nextUrl.searchParams.get('soort') as PeriodeSoort | null;
  const soort: PeriodeSoort = soortIn && PERIODES.includes(soortIn) ? soortIn : 'maand';
  const uitgesloten = new Set((request.nextUrl.searchParams.get('uitsluiten') ?? '').split(',').map(x => x.trim()).filter(x => UUID.test(x)));
  const metAfspraken = request.nextUrl.searchParams.get('afspraken') === '1';

  try {
    const r = await laadResultaat(createServerClient(), { soort, uitgesloten, metAfspraken });
    return NextResponse.json(
      { soort, start: RESULTAAT_START, vandaag: r.vandaag, perioden: r.perioden, personeel: r.personeel, externeOmzetOntbreekt: r.externeOmzetOntbreekt, filter: { uitgesloten: [...uitgesloten], afspraken: metAfspraken, uitgeslotenKosten: r.uitgeslotenKosten } },
      { headers: { 'Cache-Control': 'no-store' } },
    );
  } catch (err) {
    console.error('[admin/winst/resultaat]', err instanceof Error ? err.message : err);
    return NextResponse.json({ error: 'Het resultaat kon niet volledig worden berekend; probeer het opnieuw' }, { status: 500 });
  }
}
