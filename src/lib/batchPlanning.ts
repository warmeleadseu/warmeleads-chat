
/**
 * Leverschema per batch ("planning"): de regels, puur en te testen.
 *
 * Afspraak (18 dec 2026, Don): alleen admins stellen dit in, op uitdrukkelijk
 * verzoek van de klant. Een planning beschrijft wanneer een batch open is; de
 * cron (/api/cron/batch-planning) rekent elke minuut uit of de batch open of
 * dicht hoort te zijn en zet hem om. De Meta-campagnes gaan mee.
 *
 * - vensters: wekelijkse open tijden, "van [dag] [tijd] tot [dag] [tijd]". Een
 *   venster mag over middernacht en over het weekend heen lopen (vr 18:00 tot
 *   ma 07:00). Geen vensters = altijd open, dan tellen alleen uitzonderingen.
 * - uitzonderingen: een vaste periode dicht (vakantie) of juist open. Dicht
 *   gaat voor open als ze overlappen.
 * Alle tijden zijn Nederlandse tijd, ook rond zomer- en wintertijd.
 */

/** 1 = maandag … 7 = zondag. */
export type Dag = 1 | 2 | 3 | 4 | 5 | 6 | 7;

export type PlanningVenster = { van_dag: Dag; van: string; tot_dag: Dag; tot: string };
export type PlanningUitzondering = { van: string; tot: string; soort: 'dicht' | 'open'; notitie?: string | null };

export type Planning = {
  actief: boolean;
  vensters: PlanningVenster[];
  uitzonderingen: PlanningUitzondering[];
};

export type Toestand = 'open' | 'dicht';

export const DAGNAMEN: Record<Dag, string> = { 1: 'ma', 2: 'di', 3: 'wo', 4: 'do', 5: 'vr', 6: 'za', 7: 'zo' };
export const DAGNAMEN_LANG: Record<Dag, string> = {
  1: 'maandag', 2: 'dinsdag', 3: 'woensdag', 4: 'donderdag', 5: 'vrijdag', 6: 'zaterdag', 7: 'zondag',
};

/** Een lead die binnenkomt terwijl de batch dicht is, wacht zo lang op de opening. */
export const BEWAAR_MAX_UUR = 48;
/** Zo ver vooruit zoekt de planning naar de volgende wissel. */
const ZOEK_DAGEN = 21;
const WEEK_MIN = 7 * 1440;

const TIJD_RE = /^([01]?\d|2[0-3]):([0-5]\d)$/;

/* Tijdhelpers, Nederlandse tijd. Bewust hier en niet uit appointmentSlots:
   dit bestand draait ook in de browser (beheerscherm). */
const TZ = 'Europe/Amsterdam';
const DELEN = new Intl.DateTimeFormat('en-US', {
  timeZone: TZ, hour12: false, weekday: 'short', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
});
const WEEKDAG: Record<string, number> = { Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6, Sun: 7 };

function amsDelen(t: Date) {
  const p = DELEN.formatToParts(t);
  const get = (k: string) => p.find(x => x.type === k)?.value ?? '0';
  const uur = Number(get('hour')) % 24;
  return {
    jaar: Number(get('year')), maand: Number(get('month')), dag: Number(get('day')),
    uur, minuut: Number(get('minute')), seconde: Number(get('second')),
    weekdag: (WEEKDAG[get('weekday')] ?? 1) as Dag,
  };
}

function amsYmd(t: Date): string {
  const d = amsDelen(t);
  return `${d.jaar}-${String(d.maand).padStart(2, '0')}-${String(d.dag).padStart(2, '0')}`;
}

function plusDagen(ymd: string, n: number): string {
  const [y, m, d] = ymd.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n, 12)).toISOString().slice(0, 10);
}

/** Wandkloktijd op een Nederlandse kalenderdag als echt moment (CET/CEST). */
export function amsMoment(ymd: string, tijd: string): Date {
  const [y, m, d] = ymd.split('-').map(Number);
  const [u, mi] = tijd.split(':').map(Number);
  const gok = Date.UTC(y, m - 1, d, u || 0, mi || 0);
  const a = amsDelen(new Date(gok));
  const alsZone = Date.UTC(a.jaar, a.maand - 1, a.dag, a.uur, a.minuut, a.seconde);
  return new Date(gok - (alsZone - gok));
}

function minuten(tijd: string): number {
  const m = TIJD_RE.exec(tijd);
  if (!m) return 0;
  return Number(m[1]) * 60 + Number(m[2]);
}

function tijdTekst(tijd: string): string {
  const m = TIJD_RE.exec(tijd.trim());
  if (!m) return tijd;
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

/** Minuut van de week, Nederlandse tijd: maandag 00:00 = 0. */
export function minuutVanWeek(t: Date): number {
  const d = amsDelen(t);
  return (d.weekdag - 1) * 1440 + d.uur * 60 + d.minuut;
}

function vensterOpen(v: PlanningVenster, mvw: number): boolean {
  const s = (v.van_dag - 1) * 1440 + minuten(v.van);
  const e = (v.tot_dag - 1) * 1440 + minuten(v.tot);
  if (s === e) return true; // de hele week
  if (e > s) return mvw >= s && mvw < e;
  return mvw >= s || mvw < e; // loopt over zondagnacht heen
}

/** Hoort de batch op moment `t` open te zijn? Een inactieve planning: altijd open. */
export function isOpenOp(p: Planning, t: Date): boolean {
  if (!p.actief) return true;
  const ms = t.getTime();
  const geraakt = p.uitzonderingen.filter(u => new Date(u.van).getTime() <= ms && ms < new Date(u.tot).getTime());
  if (geraakt.some(u => u.soort === 'dicht')) return false;
  if (geraakt.some(u => u.soort === 'open')) return true;
  if (p.vensters.length === 0) return true;
  const mvw = minuutVanWeek(t);
  return p.vensters.some(v => vensterOpen(v, mvw));
}

export function toestandOp(p: Planning, t: Date): Toestand {
  return isOpenOp(p, t) ? 'open' : 'dicht';
}

/** De eerstvolgende wissel na `t`, of null als er de komende drie weken niets verandert. */
export function volgendeWissel(p: Planning, t: Date): { op: Date; naar: Toestand } | null {
  if (!p.actief) return null;
  const nu = toestandOp(p, t);
  const kandidaten: number[] = [];
  const vandaag = amsYmd(t);
  for (let d = 0; d <= ZOEK_DAGEN; d++) {
    const ymd = plusDagen(vandaag, d);
    const dow = new Date(`${ymd}T12:00:00Z`).getUTCDay();
    const dag = (dow === 0 ? 7 : dow) as Dag;
    for (const v of p.vensters) {
      if (v.van_dag === dag) kandidaten.push(amsMoment(ymd, tijdTekst(v.van)).getTime());
      if (v.tot_dag === dag) kandidaten.push(amsMoment(ymd, tijdTekst(v.tot)).getTime());
    }
  }
  for (const u of p.uitzonderingen) {
    kandidaten.push(new Date(u.van).getTime(), new Date(u.tot).getTime());
  }
  const ms = t.getTime();
  const gesorteerd = [...new Set(kandidaten.filter(k => Number.isFinite(k) && k > ms))].sort((a, b) => a - b);
  for (const k of gesorteerd) {
    const toestand = toestandOp(p, new Date(k));
    if (toestand !== nu) return { op: new Date(k), naar: toestand };
  }
  return null;
}

/** Eerstvolgende moment dat de batch open is: nu als hij open is, anders de volgende opening. */
export function volgendeOpening(p: Planning, t: Date): Date | null {
  if (isOpenOp(p, t)) return t;
  const w = volgendeWissel(p, t);
  return w && w.naar === 'open' ? w.op : null;
}

/** "ma 22 dec 07:00", Nederlandse tijd. */
export function momentTekst(d: Date): string {
  const dag = new Intl.DateTimeFormat('nl-NL', { timeZone: 'Europe/Amsterdam', weekday: 'short', day: 'numeric', month: 'short' })
    .format(d).replace(/\./g, '');
  const tijd = new Intl.DateTimeFormat('nl-NL', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(d);
  return `${dag} ${tijd}`;
}

export function vensterTekst(v: PlanningVenster): string {
  return `${DAGNAMEN[v.van_dag]} ${tijdTekst(v.van)} – ${DAGNAMEN[v.tot_dag]} ${tijdTekst(v.tot)}`;
}

/** Korte omschrijving voor in lijsten: "ma 07:00 – do 20:00; vakantie 24 dec – 5 jan dicht". */
export function planningSamenvatting(p: Planning): string {
  if (!p.actief) return 'Planning uit';
  const delen: string[] = [];
  delen.push(p.vensters.length ? p.vensters.map(vensterTekst).join(', ') : 'altijd open');
  const toekomst = p.uitzonderingen.filter(u => new Date(u.tot).getTime() > Date.now());
  if (toekomst.length) delen.push(`${toekomst.length} uitzondering${toekomst.length === 1 ? '' : 'en'}`);
  return delen.join(' · ');
}

/**
 * Invoer uit het beheerscherm controleren en opschonen. Geeft de fouten terug
 * in gewone taal; bij fouten wordt er niets opgeslagen.
 */
export function normaliseerPlanning(raw: unknown): { planning: Planning; fouten: string[] } {
  const fouten: string[] = [];
  const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const actief = r.actief !== false;

  const vensters: PlanningVenster[] = [];
  const vIn = Array.isArray(r.vensters) ? r.vensters : [];
  vIn.forEach((v, i) => {
    const o = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>;
    const vanDag = Number(o.van_dag);
    const totDag = Number(o.tot_dag);
    const van = String(o.van ?? '').trim();
    const tot = String(o.tot ?? '').trim();
    const regel = `Levertijd ${i + 1}`;
    if (!(vanDag >= 1 && vanDag <= 7) || !(totDag >= 1 && totDag <= 7)) { fouten.push(`${regel}: kies een dag.`); return; }
    if (!TIJD_RE.test(van) || !TIJD_RE.test(tot)) { fouten.push(`${regel}: tijd als uu:mm (bijv. 07:00).`); return; }
    vensters.push({ van_dag: vanDag as Dag, van: tijdTekst(van), tot_dag: totDag as Dag, tot: tijdTekst(tot) });
  });

  const uitzonderingen: PlanningUitzondering[] = [];
  const uIn = Array.isArray(r.uitzonderingen) ? r.uitzonderingen : [];
  uIn.forEach((u, i) => {
    const o = (u && typeof u === 'object' ? u : {}) as Record<string, unknown>;
    const regel = `Uitzondering ${i + 1}`;
    const van = new Date(String(o.van ?? ''));
    const tot = new Date(String(o.tot ?? ''));
    if (Number.isNaN(van.getTime()) || Number.isNaN(tot.getTime())) { fouten.push(`${regel}: vul begin en einde in.`); return; }
    if (tot <= van) { fouten.push(`${regel}: het einde moet na het begin liggen.`); return; }
    const soort = o.soort === 'open' ? 'open' : 'dicht';
    const notitie = typeof o.notitie === 'string' && o.notitie.trim() ? o.notitie.trim().slice(0, 200) : null;
    uitzonderingen.push({ van: van.toISOString(), tot: tot.toISOString(), soort, notitie });
  });

  if (actief && fouten.length === 0 && vensters.length === 0 && uitzonderingen.length === 0) {
    fouten.push('Voeg minstens één levertijd of uitzondering toe, of zet de planning uit.');
  }
  return { planning: { actief, vensters, uitzonderingen }, fouten };
}

/** Een rij uit de database als Planning (onbekende velden negeren). */
export function planningUitRij(rij: { actief?: boolean | null; vensters?: unknown; uitzonderingen?: unknown } | null | undefined): Planning | null {
  if (!rij) return null;
  const { planning } = normaliseerPlanning({ actief: rij.actief !== false, vensters: rij.vensters, uitzonderingen: rij.uitzonderingen });
  return planning;
}

export type PlanningActie = 'pauzeren' | 'hervatten' | 'niets';

/**
 * Wat de cron met een batch moet doen.
 *
 * - Dicht: een actieve batch pauzeren (reden 'planning'), tenzij een admin
 *   hem ná de laatste wissel van de planning met de hand op actief zette; dat
 *   geldt tot de volgende wissel.
 * - Open: alleen een batch heropenen die de planning zelf pauzeerde. Een
 *   handmatige pauze, onbetaald of de killswitch blijven staan.
 */
export function planningActie(o: {
  gewenst: Toestand;
  status: string | null;
  gepauzeerdReden: string | null;
  magLeveren: boolean;
  handmatigNaWissel: boolean;
}): PlanningActie {
  if (o.gewenst === 'dicht') {
    if (o.status === 'active' && !o.handmatigNaWissel) return 'pauzeren';
    return 'niets';
  }
  if (o.status === 'paused' && o.gepauzeerdReden === 'planning' && o.magLeveren) return 'hervatten';
  return 'niets';
}

/** Minuut van de week als getal, voor tests. */
export const _intern = { minuten, vensterOpen, WEEK_MIN };
