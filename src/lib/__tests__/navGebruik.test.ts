import { describe, expect, it } from 'vitest';
import type { SupabaseClient } from '@supabase/supabase-js';
import { NAV_SLEUTEL, navItemVoorPad, parseTellingen, sorteerNav, verhoogNavTelling } from '../navGebruik';

const items = [
  '/admin', '/admin/leads', '/admin/reclamaties', '/admin/restleads',
  '/admin/verdeling', '/admin/customers', '/admin/prospects/taken', '/admin/prospects', '/admin/batches',
].map(href => ({ href }));

describe('sorteerNav', () => {
  it('houdt zonder gegevens de standaardvolgorde aan', () => {
    expect(sorteerNav(items, {}).map(i => i.href)).toEqual(items.map(i => i.href));
  });

  it('zet de vaste vier bovenaan en sorteert de rest op gebruik', () => {
    const uit = sorteerNav(items, { '/admin/batches': 30, '/admin/customers': 12, '/admin/leads': 1, '/admin': 0, '/admin/verdeling': 12 });
    expect(uit.map(i => i.href)).toEqual([
      '/admin', '/admin/leads', '/admin/reclamaties', '/admin/restleads',
      '/admin/batches', '/admin/verdeling', '/admin/customers', '/admin/prospects/taken', '/admin/prospects',
    ]);
  });

  it('slaat vaste items over die de gebruiker niet mag zien', () => {
    const zonderRestleads = items.filter(i => i.href !== '/admin/restleads');
    expect(sorteerNav(zonderRestleads, {}).slice(0, 4).map(i => i.href)).toEqual(['/admin', '/admin/leads', '/admin/reclamaties', '/admin/verdeling']);
  });
});

describe('navItemVoorPad', () => {
  const hrefs = items.map(i => i.href);
  it('kiest het meest specifieke menu-item', () => {
    expect(navItemVoorPad(hrefs, '/admin/prospects/taken')).toBe('/admin/prospects/taken');
    expect(navItemVoorPad(hrefs, '/admin/prospects/123')).toBe('/admin/prospects');
    expect(navItemVoorPad(hrefs, '/admin')).toBe('/admin');
    expect(navItemVoorPad(hrefs, '/admin/onbekend')).toBeNull();
    expect(navItemVoorPad(hrefs, '/admin/leadsx')).toBeNull();
  });
});

describe('parseTellingen', () => {
  it('neemt alleen geldige paden en getallen over', () => {
    expect(parseTellingen('{"/admin/batches":4,"/admin/x":"veel","https://kwaad":9,"/admin/y":-1}')).toEqual({ '/admin/batches': 4 });
    expect(parseTellingen('geen json')).toEqual({});
    expect(parseTellingen(null)).toEqual({});
    expect(parseTellingen({ '/admin/winst': 2.7 })).toEqual({ '/admin/winst': 2 });
  });
});

/* app_settings met één rij; update slaagt alleen als de oude waarde klopt. */
function nepDb(begin: string | null, botsingen = 0) {
  let waarde = begin;
  let teBotsen = botsingen;
  const db = {
    from: () => ({
      select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: waarde === null ? null : { value: waarde } }) }) }),
      insert: async (r: { value: string }) => {
        if (waarde !== null) return { error: { message: 'bestaat al' } };
        waarde = r.value;
        return { error: null };
      },
      update: (r: { value: string }) => ({
        eq: () => ({
          eq: (_k: string, oud: string) => ({
            select: async () => {
              if (teBotsen > 0) { teBotsen--; waarde = JSON.stringify({ ...JSON.parse(waarde!), '/admin/winst': 1 }); return { data: [], error: null }; }
              if (oud !== waarde) return { data: [], error: null };
              waarde = r.value;
              return { data: [{ key: NAV_SLEUTEL }], error: null };
            },
          }),
        }),
      }),
    }),
  } as unknown as SupabaseClient;
  return { db, waarde: () => (waarde === null ? null : JSON.parse(waarde)) };
}

describe('verhoogNavTelling', () => {
  it('maakt de telling aan en telt op', async () => {
    const n = nepDb(null);
    expect(await verhoogNavTelling(n.db, '/admin/batches')).toBe(true);
    expect(await verhoogNavTelling(n.db, '/admin/batches')).toBe(true);
    expect(n.waarde()).toEqual({ '/admin/batches': 2 });
  });

  it('probeert opnieuw als iemand anders tegelijk telde, zonder diens klik te verliezen', async () => {
    const n = nepDb('{"/admin/batches":1}', 1);
    expect(await verhoogNavTelling(n.db, '/admin/batches')).toBe(true);
    expect(n.waarde()).toEqual({ '/admin/batches': 2, '/admin/winst': 1 });
  });

  it('weigert vreemde paden', async () => {
    const n = nepDb(null);
    expect(await verhoogNavTelling(n.db, '/elders')).toBe(false);
    expect(n.waarde()).toBeNull();
  });
});
