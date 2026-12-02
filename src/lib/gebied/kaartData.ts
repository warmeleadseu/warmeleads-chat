import polygonClipping from 'polygon-clipping';
import type { MultiPolygoon, Punt } from './geometrie';
import { bboxVan, ringenNaarMulti, type BBox, type Ring } from './geometrie';
import provincieGrenzen from '@/data/provincieGrenzen.json';

/**
 * De gemeentekaart (src/data/gemeentenKaart.json, gebouwd door
 * scripts/geo/bouwKaartdata.mjs) als index. De kaart in de browser laadt het
 * JSON-bestand pas als hij opent; de server importeert het direct.
 */

export type KaartGemeente = {
  /** 'GM0753' (NL, CBS) of 'BE12007' (BE, NIS) */
  c: string;
  n: string;
  l: 'NL' | 'BE';
  /** provincietoken, bijv. 'NL:Noord-Brabant' */
  p: string;
  /** punt binnen de gemeente, voor labels en "ligt deze gemeente in het gebied?" */
  m: Punt;
  g: MultiPolygoon;
};

export type KaartBestand = { bron: string; gemeenten: KaartGemeente[] };

export type KaartIndex = {
  gemeenten: KaartGemeente[];
  perCode: Map<string, KaartGemeente & { bbox: BBox }>;
  provincie: (token: string) => MultiPolygoon | null;
};

let provincieCache: Map<string, MultiPolygoon> | null = null;
export function provincieVlak(token: string): MultiPolygoon | null {
  if (!provincieCache) {
    provincieCache = new Map();
    for (const [k, v] of Object.entries(provincieGrenzen as unknown as Record<string, { ringen: Ring[] }>)) {
      provincieCache.set(k, ringenNaarMulti(v.ringen));
    }
  }
  return provincieCache.get(token) ?? null;
}

export function provincieTokens(): string[] {
  return Object.keys(provincieGrenzen as Record<string, unknown>);
}

type PC = Parameters<typeof polygonClipping.union>[0];

export function bouwKaartIndex(bestand: KaartBestand): KaartIndex {
  const perCode = new Map<string, KaartGemeente & { bbox: BBox }>();
  for (const g of bestand.gemeenten) perCode.set(g.c, { ...g, bbox: bboxVan(g.g) });
  /* Een provincie = de som van haar gemeenten: sluit precies aan op de kaart
     en is nauwkeuriger dan de grove provinciecontour. */
  const provCache = new Map<string, MultiPolygoon | null>();
  const provincie = (token: string): MultiPolygoon | null => {
    if (provCache.has(token)) return provCache.get(token)!;
    const delen = bestand.gemeenten.filter(g => g.p === token).map(g => g.g);
    let mp: MultiPolygoon | null = null;
    if (delen.length > 0) {
      try {
        mp = polygonClipping.union(delen[0] as unknown as PC, ...(delen.slice(1) as unknown as PC[])) as unknown as MultiPolygoon;
      } catch {
        mp = provincieVlak(token);
      }
    } else {
      mp = provincieVlak(token);
    }
    provCache.set(token, mp);
    return mp;
  };
  return { gemeenten: bestand.gemeenten, perCode, provincie };
}

/** 'NL:Noord-Brabant' -> 'Noord-Brabant', 'BE:Limburg' -> 'Limburg (BE)' */
export function provincieLabel(token: string): string {
  const [land, naam] = token.split(':');
  return land === 'BE' && (naam === 'Limburg' || naam === 'Luxemburg') ? `${naam} (BE)` : naam ?? token;
}
