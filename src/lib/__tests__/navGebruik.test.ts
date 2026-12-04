import { beforeEach, describe, expect, it } from 'vitest';
import { leesNavTellingen, navItemVoorPad, sorteerNav, telNavBezoek } from '../navGebruik';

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

describe('tellingen in de browser', () => {
  const opslag = new Map<string, string>();
  beforeEach(() => {
    opslag.clear();
    (globalThis as { localStorage?: unknown }).localStorage = {
      getItem: (k: string) => opslag.get(k) ?? null,
      setItem: (k: string, v: string) => { opslag.set(k, v); },
    };
  });

  it('telt per gebruiker en negeert rommel', () => {
    telNavBezoek('u1', '/admin/batches');
    telNavBezoek('u1', '/admin/batches');
    telNavBezoek('u2', '/admin/customers');
    expect(leesNavTellingen('u1')).toEqual({ '/admin/batches': 2 });
    opslag.set('wl-admin-nav-gebruik:u3', '{"/admin/x":"veel","/admin/y":3}');
    expect(leesNavTellingen('u3')).toEqual({ '/admin/y': 3 });
    opslag.set('wl-admin-nav-gebruik:u4', 'geen json');
    expect(leesNavTellingen('u4')).toEqual({});
  });
});
