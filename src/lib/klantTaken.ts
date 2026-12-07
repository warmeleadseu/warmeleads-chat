import type { SupabaseClient } from '@supabase/supabase-js';

/**
 * Klanttaken in "Mijn taken" (migratie 207).
 *
 * Signalen over klanten kwamen alleen als e-mail binnen bij de accountmanager.
 * Nu wordt elk signaal ook een beltaak, bij de juiste persoon, en de taak sluit
 * vanzelf zodra het probleem weg is (de klant betaalt of bestelt na).
 *
 * Alles hier is best effort: een taak die niet lukt, mag een cron, betaling of
 * mail nooit laten mislukken. Is migratie 207 nog niet toegepast, dan gebeurt
 * er niets.
 */

export type KlantTaakBron = 'herbestel_bijna_op' | 'herbestel_klaar' | 'betaling_bellen' | 'doorloop_bellen' | 'terugwinnen';
export const HERBESTEL_BRONNEN: KlantTaakBron[] = ['herbestel_bijna_op', 'herbestel_klaar'];

export const KLANT_TAAK_LABELS: Record<KlantTaakBron, string> = {
  herbestel_bijna_op: 'Batch bijna op',
  herbestel_klaar: 'Batch klaar, geen vervolg',
  betaling_bellen: 'Betaling',
  doorloop_bellen: 'Doorlopende factuur',
  terugwinnen: 'Terugwinnen',
};

type Contact = { contactpersoon?: string | null; telefoon?: string | null };

const contactRegel = (c: Contact) => {
  const delen = [c.contactpersoon, c.telefoon].filter(Boolean);
  return delen.length ? `Contact: ${delen.join(' · ')}.` : '';
};
const zin = (...delen: (string | false | null | undefined)[]) => delen.filter(Boolean).join(' ');
const euro = (n: number) => `€${n.toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

export type KlantTaakInfo =
  | ({ bron: 'herbestel_bijna_op' | 'herbestel_klaar'; klant: string; branche: string; geleverd: number; grootte: number } & Contact)
  | ({ bron: 'betaling_bellen'; klant: string; branche: string; aantal: number; bedragExcl: number; dagen: number; verlooptOp: Date } & Contact)
  | ({ bron: 'doorloop_bellen'; klant: string; branche: string; factuur?: string | null; gepauzeerd: boolean } & Contact)
  | ({ bron: 'terugwinnen'; klant: string; notitie?: string | null } & Contact);

/** Titel en omschrijving van een klanttaak. */
export function klantTaakTekst(info: KlantTaakInfo): { title: string; description: string } {
  switch (info.bron) {
    case 'herbestel_bijna_op':
      return {
        title: `Bel ${info.klant}: batch ${info.branche} bijna op`,
        description: zin(`${info.geleverd} van ${info.grootte} geleverd en nog geen vervolg besteld. Een belletje nu voorkomt dat de levering stilvalt.`, contactRegel(info)),
      };
    case 'herbestel_klaar':
      return {
        title: `Bel ${info.klant}: batch ${info.branche} klaar, niets nabesteld`,
        description: zin(`${info.geleverd} van ${info.grootte} geleverd. De klant krijgt nu geen leads meer. Vraag hoe het ging en of er een vervolg komt.`, contactRegel(info)),
      };
    case 'betaling_bellen':
      return {
        title: `Bel ${info.klant}: batch wacht ${info.dagen} dagen op betaling`,
        description: zin(
          `${info.aantal} ${info.branche}-leads, ${euro(info.bedragExcl)} excl. btw, na drie herinneringen nog niet betaald. Verloopt op ${info.verlooptOp.toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', timeZone: 'Europe/Amsterdam' })}.`,
          contactRegel(info),
        ),
      };
    case 'doorloop_bellen':
      return {
        title: info.gepauzeerd
          ? `Bel ${info.klant}: doorlopende levering gepauzeerd, factuur onbetaald`
          : `Bel ${info.klant}: doorlopende factuur nog niet betaald`,
        description: zin(
          `Batch ${info.branche}${info.factuur ? `, factuur ${info.factuur}` : ''}.`,
          info.gepauzeerd ? 'De levering staat stil tot er betaald is.' : 'De levering loopt nog; zonder betaling pauzeert hij straks.',
          contactRegel(info),
        ),
      };
    case 'terugwinnen':
      return {
        title: `Terugbellen: ${info.klant}`,
        description: zin('Afgesproken bij Klanten terugwinnen.', info.notitie ? `Notitie: ${info.notitie}` : '', contactRegel(info)),
      };
  }
}

/** Een datum (jjjj-mm-dd) om hh:00 Nederlandse tijd, ook rond zomer- en wintertijd. */
export function nlTijdstip(datum: string, uur: number): Date {
  const gok = new Date(`${datum}T${String(uur).padStart(2, '0')}:00:00Z`);
  const nlUur = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Amsterdam' }).format(gok));
  return new Date(gok.getTime() - (nlUur - uur) * 3_600_000);
}

/** Migratie 207 nog niet toegepast: kolom ontbreekt of prospect_id is nog verplicht. */
const migratieOntbreekt = (e: { code?: string; message?: string } | null) =>
  !!e && (e.code === '42703' || e.code === '23502' || e.code === 'PGRST204' || /customer_id|bron/.test(e.message ?? ''));

/** Wie de taak krijgt: de accountmanager van batch of klant, anders de eigenaar. */
export async function kiesUitvoerder(
  supabase: SupabaseClient,
  ids: { batchAm?: string | null; klantAm?: string | null },
): Promise<string | null> {
  for (const id of [ids.batchAm, ids.klantAm]) {
    if (!id) continue;
    const { data } = await supabase.from('admin_users').select('id, is_active').eq('id', id).maybeSingle();
    if (data && data.is_active !== false) return data.id as string;
  }
  const { data: eigenaar } = await supabase
    .from('admin_users').select('id').eq('title', 'Eigenaar').eq('is_active', true).limit(1).maybeSingle();
  return (eigenaar?.id as string | undefined) ?? null;
}

/**
 * Maakt een beltaak voor een klant. Staat er voor hetzelfde signaal al een open
 * taak, dan wordt die bijgewerkt in plaats van een tweede aangemaakt.
 */
export async function maakKlantTaak(
  supabase: SupabaseClient,
  taak: {
    customerId: string;
    bronRef: string;
    info: KlantTaakInfo;
    dueAt?: Date;
    /** Vaste uitvoerder; anders de accountmanager (zie kiesUitvoerder). */
    uitvoerder?: string | null;
    am?: { batchAm?: string | null; klantAm?: string | null };
    /** Bij een bestaande open taak ook de datum verzetten. */
    verzetDatum?: boolean;
  },
): Promise<'gemaakt' | 'bijgewerkt' | 'overgeslagen'> {
  try {
    const { title, description } = klantTaakTekst(taak.info);
    const bron = taak.info.bron;
    const due = (taak.dueAt ?? new Date()).toISOString();
    const uitvoerder = taak.uitvoerder !== undefined ? taak.uitvoerder : await kiesUitvoerder(supabase, taak.am ?? {});

    const { error } = await supabase.from('prospect_tasks').insert({
      customer_id: taak.customerId,
      prospect_id: null,
      type: 'call',
      title,
      description,
      due_at: due,
      assigned_to_admin_id: uitvoerder,
      created_by_admin_id: null,
      bron,
      bron_ref: taak.bronRef,
    });
    if (!error) return 'gemaakt';
    if (migratieOntbreekt(error)) return 'overgeslagen';
    if (error.code !== '23505') {
      console.error('[klantTaken] aanmaken mislukt', { bron, ref: taak.bronRef, fout: error.message });
      return 'overgeslagen';
    }

    const wijziging: Record<string, unknown> = { title, description };
    if (taak.verzetDatum) { wijziging.due_at = due; wijziging.herinnerd_op = null; }
    if (taak.uitvoerder) wijziging.assigned_to_admin_id = taak.uitvoerder;
    const { error: updFout } = await supabase
      .from('prospect_tasks').update(wijziging)
      .eq('bron', bron).eq('bron_ref', taak.bronRef).is('completed_at', null);
    if (updFout) {
      console.error('[klantTaken] bijwerken mislukt', { bron, ref: taak.bronRef, fout: updFout.message });
      return 'overgeslagen';
    }
    return 'bijgewerkt';
  } catch (e) {
    console.error('[klantTaken] onverwachte fout', e);
    return 'overgeslagen';
  }
}

/** Rondt open klanttaken af, bijvoorbeeld omdat er betaald is. */
export async function sluitKlantTaken(
  supabase: SupabaseClient,
  filter: { bronnen: KlantTaakBron[]; bronRef?: string; customerId?: string },
): Promise<number> {
  try {
    let q = supabase
      .from('prospect_tasks')
      .update({ completed_at: new Date().toISOString() })
      .in('bron', filter.bronnen)
      .is('completed_at', null);
    if (filter.bronRef) q = q.eq('bron_ref', filter.bronRef);
    if (filter.customerId) q = q.eq('customer_id', filter.customerId);
    const { data, error } = await q.select('id');
    if (error) {
      if (!migratieOntbreekt(error)) console.error('[klantTaken] sluiten mislukt', error.message);
      return 0;
    }
    return data?.length ?? 0;
  } catch (e) {
    console.error('[klantTaken] sluiten onverwacht mislukt', e);
    return 0;
  }
}

/**
 * De klant heeft een nieuwe batch betaald: de herbestel-taken voor die branche
 * zijn dan klaar. Taken over een andere branche blijven staan.
 */
export async function sluitHerbestelTaken(supabase: SupabaseClient, customerId: string, branch: string): Promise<number> {
  try {
    const { data: open, error } = await supabase
      .from('prospect_tasks')
      .select('id, bron_ref')
      .eq('customer_id', customerId)
      .in('bron', HERBESTEL_BRONNEN)
      .is('completed_at', null);
    if (error || !open?.length) return 0;
    const refs = [...new Set(open.map(t => t.bron_ref as string).filter(Boolean))];
    const { data: batches } = await supabase.from('customer_batches').select('id, branch').in('id', refs);
    const zelfdeBranche = new Set((batches ?? []).filter(b => b.branch === branch).map(b => b.id as string));
    const ids = open.filter(t => zelfdeBranche.has(t.bron_ref as string)).map(t => t.id as string);
    if (ids.length === 0) return 0;
    const { data } = await supabase
      .from('prospect_tasks').update({ completed_at: new Date().toISOString() }).in('id', ids).is('completed_at', null).select('id');
    return data?.length ?? 0;
  } catch (e) {
    console.error('[klantTaken] herbestel-taken sluiten mislukt', e);
    return 0;
  }
}
