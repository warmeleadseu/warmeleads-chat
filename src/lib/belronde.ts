
/**
 * Belronde in het portaal: alle nieuwe leads achter elkaar afbellen, met één
 * tik per uitkomst. Hier de regels die niet aan het scherm hangen.
 */

export type BelUitkomst = 'gesproken' | 'afspraak' | 'offerte' | 'geen_gehoor' | 'geen_interesse' | 'fout_nummer' | 'overgeslagen';

/** Welke leadstatus bij een uitkomst hoort (fout nummer en overslaan veranderen niets). */
export const STATUS_BIJ_UITKOMST: Partial<Record<BelUitkomst, string>> = {
  gesproken: 'gecontacteerd',
  afspraak: 'afspraak',
  offerte: 'offerte',
  geen_gehoor: 'geen_gehoor',
  geen_interesse: 'afgewezen',
};

/** Na geen gehoor: opnieuw proberen. */
export const OPNIEUW_NA_UUR = 2;
const BELLEN_VAN = { uur: 9, minuut: 0 };
const BELLEN_TOT = { uur: 20, minuut: 0 };

function nl(nu: Date): { datum: string; minuten: number } {
  const f = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Amsterdam', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  });
  const d: Record<string, string> = {};
  for (const p of f.formatToParts(nu)) d[p.type] = p.value;
  return { datum: `${d.year}-${d.month}-${d.day}`, minuten: Number(d.hour) * 60 + Number(d.minute) };
}

/** Een hele uur op een Nederlandse kalenderdag als echt tijdstip (zomer- en wintertijd). */
function nlUur(datum: string, uur: number): string {
  const gok = new Date(`${datum}T${String(uur).padStart(2, '0')}:00:00Z`);
  const nlU = Number(new Intl.DateTimeFormat('en-GB', { hour: '2-digit', hourCycle: 'h23', timeZone: 'Europe/Amsterdam' }).format(gok));
  return new Date(gok.getTime() - (nlU - uur) * 3_600_000).toISOString();
}

function volgendeBeldag(datum: string): string {
  const d = new Date(`${datum}T12:00:00Z`);
  do d.setUTCDate(d.getUTCDate() + 1); while (d.getUTCDay() === 0);
  return d.toISOString().slice(0, 10);
}

/**
 * Wanneer we het na "geen gehoor" opnieuw proberen: over twee uur, afgerond op
 * het kwartier. Valt dat vóór 9:00, dan diezelfde dag om 10:00; na 20:00 of
 * op zondag de volgende beldag om 10:00.
 */
export function opnieuwProberenOm(nu: Date = new Date()): string {
  const doel = new Date(Math.ceil((nu.getTime() + OPNIEUW_NA_UUR * 3_600_000) / 900_000) * 900_000);
  const { datum, minuten } = nl(doel);
  const zondag = new Date(`${datum}T12:00:00Z`).getUTCDay() === 0;
  const van = BELLEN_VAN.uur * 60 + BELLEN_VAN.minuut;
  const tot = BELLEN_TOT.uur * 60 + BELLEN_TOT.minuut;
  if (!zondag && minuten >= van && minuten <= tot) return doel.toISOString();
  if (!zondag && minuten < van) return nlUur(datum, 10);
  return nlUur(volgendeBeldag(datum), 10);
}

export type Telling = Record<BelUitkomst, number>;
export const LEGE_TELLING: Telling = { gesproken: 0, afspraak: 0, offerte: 0, geen_gehoor: 0, geen_interesse: 0, fout_nummer: 0, overgeslagen: 0 };

/** "8 gebeld: 3 gesproken, 1 afspraak, 4 geen gehoor". */
export function samenvatting(t: Telling): string {
  const gebeld = t.gesproken + t.afspraak + t.offerte + t.geen_gehoor + t.geen_interesse + t.fout_nummer;
  const delen: string[] = [];
  const zet = (n: number, tekst: string) => { if (n > 0) delen.push(`${n} ${tekst}`); };
  zet(t.gesproken, 'gesproken');
  zet(t.afspraak, t.afspraak === 1 ? 'afspraak' : 'afspraken');
  zet(t.offerte, t.offerte === 1 ? 'offerte' : 'offertes');
  zet(t.geen_gehoor, 'geen gehoor');
  zet(t.geen_interesse, 'geen interesse');
  zet(t.fout_nummer, 'fout nummer');
  const kop = `${gebeld} ${gebeld === 1 ? 'lead' : 'leads'} gebeld`;
  return delen.length ? `${kop}: ${delen.join(', ')}` : kop;
}
