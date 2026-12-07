import { describe, expect, it, beforeAll } from 'vitest';
import {
  bedrijvenTekst, bevestigingsMail, binnenVerzendvenster, bruikbaarAdres, controleerBevestigToken,
  keuzeDagen, leesMoment, leesNieuwNummer, maakBevestigToken, toonNummer, voornaam, zelfdeNummer,
} from '../leadbevestiging';

beforeAll(() => {
  process.env.AGENDA_TOKEN_SECRET = 'test-geheim';
});

/* Dinsdag 8 december 2026, 10:30 Nederlandse tijd (wintertijd, UTC+1). */
const DINSDAG_1030 = new Date('2026-12-08T09:30:00Z');
const ID = '11111111-2222-4333-8444-555555555555';

describe('token', () => {
  it('klopt voor dezelfde lead en niet voor een andere', () => {
    const t = maakBevestigToken(ID);
    expect(controleerBevestigToken(ID, t)).toBe(true);
    expect(controleerBevestigToken('11111111-2222-4333-8444-555555555556', t)).toBe(false);
    expect(controleerBevestigToken(ID, 'x')).toBe(false);
    expect(controleerBevestigToken(ID, null)).toBe(false);
  });
});

describe('verzendvenster', () => {
  it('alleen tussen 8 en 21 uur Nederlandse tijd', () => {
    expect(binnenVerzendvenster(DINSDAG_1030)).toBe(true);
    expect(binnenVerzendvenster(new Date('2026-12-08T06:59:00Z'))).toBe(false); // 07:59
    expect(binnenVerzendvenster(new Date('2026-12-08T07:00:00Z'))).toBe(true); // 08:00
    expect(binnenVerzendvenster(new Date('2026-12-08T20:00:00Z'))).toBe(false); // 21:00
  });
});

describe('belmomenten', () => {
  it('vandaag alleen wat nog minstens een uur open is, zondag nooit', () => {
    const dagen = keuzeDagen(DINSDAG_1030);
    expect(dagen[0].datum).toBe('2026-12-08');
    expect(dagen[0].label.startsWith('Vandaag')).toBe(true);
    expect(dagen[0].dagdelen).toEqual(['ochtend', 'middag', 'avond']); // ochtend loopt tot 12:00, nog 1,5 uur
    expect(dagen[1].label.startsWith('Morgen')).toBe(true);
    expect(dagen).toHaveLength(4);
    /* Zaterdag 12 december: geen avond. Zondag 13: niet. */
    const zaterdag = keuzeDagen(new Date('2026-12-12T08:00:00Z'));
    expect(zaterdag[0].dagdelen).toEqual(['ochtend', 'middag']);
    expect(zaterdag.map(d => d.datum)).not.toContain('2026-12-13');
  });

  it('om 19:30 is vandaag weg', () => {
    const dagen = keuzeDagen(new Date('2026-12-08T18:30:00Z'));
    expect(dagen[0].datum).toBe('2026-12-09');
  });

  it('een gekozen moment wordt het begin van het dagdeel, of nu als het al loopt', () => {
    const m = leesMoment('2026-12-09', 'middag', DINSDAG_1030);
    expect(m).toEqual({ ok: true, iso: '2026-12-09T11:00:00.000Z', tekst: 'morgen in de middag (12–17 uur)' });
    const nu = leesMoment('2026-12-08', 'ochtend', DINSDAG_1030);
    expect(nu.ok && nu.iso).toBe('2026-12-08T09:30:00.000Z');
    expect(leesMoment('2026-12-13', 'ochtend', DINSDAG_1030).ok).toBe(false);
    expect(leesMoment('2026-12-09', 'nacht', DINSDAG_1030).ok).toBe(false);
  });
});

describe('nummer', () => {
  it('accepteert NL en BE, normaliseert', () => {
    expect(leesNieuwNummer('+31 6 3184 7592')).toEqual({ ok: true, nummer: '0631847592' });
    expect(leesNieuwNummer('0478 31 84 75')).toEqual({ ok: true, nummer: '0478318475' });
    expect(leesNieuwNummer('020-3184759')).toEqual({ ok: true, nummer: '0203184759' });
  });
  it('weigert onzin', () => {
    expect(leesNieuwNummer('').ok).toBe(false);
    expect(leesNieuwNummer('bel me maar').ok).toBe(false);
    expect(leesNieuwNummer('0612345678').ok).toBe(false); // bekend testnummer
    expect(leesNieuwNummer('06123').ok).toBe(false);
  });
  it('herkent hetzelfde nummer in een andere schrijfwijze', () => {
    expect(zelfdeNummer('+31612345679', '06-12345679')).toBe(true);
    expect(zelfdeNummer('0612345679', '0612345670')).toBe(false);
    expect(zelfdeNummer(null, '0612345679')).toBe(false);
  });
  it('toont leesbaar', () => {
    expect(toonNummer('+31612345679')).toBe('06 12 34 56 79');
    expect(toonNummer('0201234567')).toBe('020 123 4567');
  });
});

describe('mail', () => {
  it('noemt alle bedrijven en het product, met drie knoppen', () => {
    const m = bevestigingsMail({
      leadId: ID, naam: 'jan de vries', branch: 'thuisbatterij', bedrijven: ['Zon Optimaal', 'EGS Projects'],
      nummer: '0612345679', siteUrl: 'https://test.nl',
    });
    expect(m.subject).toBe('Zon Optimaal en EGS Projects nemen contact met je op');
    expect(m.html).toContain('Hoi Jan,');
    expect(m.html).toContain('een thuisbatterij');
    expect(m.html).toContain('06 12 34 56 79');
    expect(m.html).toContain(`https://test.nl/bevestig/${ID}?t=`);
    expect(m.html).toContain('&k=ja');
    expect(m.text).toContain('Kies wanneer het jou uitkomt');
  });
  it('zonder nummer: alleen "geef je nummer door"', () => {
    const m = bevestigingsMail({ leadId: ID, naam: null, branch: 'iets_anders', bedrijven: ['A'], nummer: null });
    expect(m.subject).toBe('A neemt contact met je op');
    expect(m.html).not.toContain('Ja, dit klopt');
    expect(m.html).toContain('Geef je telefoonnummer door');
    expect(m.html).toContain('Hoi,');
  });
  it('ontsnapt html in namen', () => {
    const m = bevestigingsMail({ leadId: ID, naam: '<b>x</b>', branch: null, bedrijven: ['A&B <script>'], nummer: null });
    expect(m.html).not.toContain('<script>');
    expect(m.html).toContain('A&amp;B &lt;script&gt;');
  });
});

describe('hulpjes', () => {
  it('bedrijvenTekst', () => {
    expect(bedrijvenTekst(['A'])).toBe('A');
    expect(bedrijvenTekst(['A', 'B', 'C'])).toBe('A, B en C');
  });
  it('voornaam', () => {
    expect(voornaam('piet jansen')).toBe('Piet');
    expect(voornaam('x')).toBeNull();
    expect(voornaam('06123')).toBeNull();
  });
  it('bruikbaarAdres', () => {
    expect(bruikbaarAdres(' Jan@Voorbeeld.NL ')).toBe('jan@voorbeeld.nl');
    expect(bruikbaarAdres('geen')).toBeNull();
  });
});
