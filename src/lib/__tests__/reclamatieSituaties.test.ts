import { describe, expect, it } from 'vitest';
import { SITUATIES, kanIndienen, leesSituatie, maakToelichting, vindSituatie } from '../reclamatieSituaties';

const sit = (k: string) => vindSituatie(k)!;

describe('reclamatiehulp', () => {
  it('slaat alleen bestaande AV-redenen op', () => {
    for (const s of SITUATIES) expect(['foutief_telefoonnummer', 'dubbele_lead', 'buiten_doelgebied']).toContain(s.reden);
  });

  it('zet de situatie als eerste regel in de toelichting en leest hem terug', () => {
    const t = maakToelichting(sit('geen_gehoor'), { pogingen: '3 keer of vaker', toelichting: '  ma, di en wo gebeld  ' });
    expect(t).toBe('Situatie: Ik krijg de lead na meerdere pogingen niet te pakken. Gebeld: 3 keer of vaker\nma, di en wo gebeld');
    expect(leesSituatie(t)).toEqual({ situatie: 'Ik krijg de lead na meerdere pogingen niet te pakken. Gebeld: 3 keer of vaker', binnenVoorwaarden: true });
  });

  it('markeert situaties buiten de voorwaarden', () => {
    const t = maakToelichting(sit('geen_interesse'), { toelichting: 'Belde binnen 5 minuten, al voorzien' });
    expect(t.split('\n')[0]).toContain('(valt buiten de reclamatievoorwaarden)');
    expect(leesSituatie(t)).toEqual({ situatie: sit('geen_interesse').label, binnenVoorwaarden: false });
  });

  it('herkent oude reclamaties zonder situatie niet als gemarkeerd', () => {
    expect(leesSituatie('Deze wilde niks')).toBeNull();
    expect(leesSituatie(null)).toBeNull();
  });

  it('vraagt het juiste voordat je kunt indienen', () => {
    expect(kanIndienen(null, {})).toBe(false);
    expect(kanIndienen(sit('nummer_bestaat_niet'), {})).toBe(true);
    expect(kanIndienen(sit('geen_gehoor'), {})).toBe(false);
    expect(kanIndienen(sit('geen_gehoor'), { pogingen: '1 keer' })).toBe(true);
    expect(kanIndienen(sit('al_geholpen'), { toelichting: 'kort' })).toBe(false);
    expect(kanIndienen(sit('al_geholpen'), { toelichting: 'Binnen 5 minuten gebeld, al voorzien' })).toBe(true);
  });
});
