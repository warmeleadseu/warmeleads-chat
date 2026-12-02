/**
 * Rekenwerk voor getekende doelgebieden. Puur en zonder afhankelijkheden, zodat
 * de verdeling, de kaart en het Meta-voorstel precies hetzelfde rekenen.
 *
 * Coördinaten zijn [lng, lat] (GeoJSON-volgorde). Een gebied is een
 * MultiPolygon: een lijst vlakken, elk een buitenring met eventueel gaten.
 * Of een punt erin ligt wordt met de even-oneven-regel bepaald, dus een gat
 * (een uitgegumd stuk) telt vanzelf als "erbuiten".
 */

export type Punt = [number, number];
export type Ring = Punt[];
export type Polygoon = Ring[];
export type MultiPolygoon = Polygoon[];
export type BBox = [number, number, number, number];

export type GebiedGeometrie = { type: 'MultiPolygon'; coordinates: MultiPolygoon };

const KM_PER_GRAAD_LAT = 110.574;
const kmPerGraadLng = (lat: number) => 111.32 * Math.cos((lat * Math.PI) / 180);

export function bboxVan(mp: MultiPolygoon): BBox {
  let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity;
  for (const poly of mp) for (const [x, y] of poly[0] ?? []) {
    if (x < a) a = x;
    if (y < b) b = y;
    if (x > c) c = x;
    if (y > d) d = y;
  }
  return [a, b, c, d];
}

export function puntInPolygoon(x: number, y: number, poly: Polygoon): boolean {
  let binnen = false;
  for (const ring of poly) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0], yi = ring[i][1], xj = ring[j][0], yj = ring[j][1];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) binnen = !binnen;
    }
  }
  return binnen;
}

export function puntInMulti(x: number, y: number, mp: MultiPolygoon): boolean {
  for (const poly of mp) if (puntInPolygoon(x, y, poly)) return true;
  return false;
}

/** Kortste afstand (km) van een punt tot de rand van het gebied. */
export function afstandTotRandKm(lat: number, lng: number, mp: MultiPolygoon): number {
  const kx = kmPerGraadLng(lat);
  let min = Infinity;
  for (const poly of mp) for (const ring of poly) {
    for (let i = 1; i < ring.length; i++) {
      const ax = (ring[i - 1][0] - lng) * kx, ay = (ring[i - 1][1] - lat) * KM_PER_GRAAD_LAT;
      const bx = (ring[i][0] - lng) * kx, by = (ring[i][1] - lat) * KM_PER_GRAAD_LAT;
      const dx = bx - ax, dy = by - ay;
      const l = dx * dx + dy * dy;
      let t = l ? -(ax * dx + ay * dy) / l : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = ax + t * dx, ey = ay + t * dy;
      const d = ex * ex + ey * ey;
      if (d < min) min = d;
    }
  }
  return Math.sqrt(min);
}

function ringOppervlakteKm2(ring: Ring): number {
  if (ring.length < 3) return 0;
  const lat0 = ring[0][1];
  const kx = kmPerGraadLng(lat0);
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    s += (ring[j][0] * kx + ring[i][0] * kx) * (ring[j][1] - ring[i][1]) * KM_PER_GRAAD_LAT;
  }
  return Math.abs(s / 2);
}

export function oppervlakteKm2(mp: MultiPolygoon): number {
  let tot = 0;
  for (const poly of mp) poly.forEach((ring, i) => { tot += i === 0 ? ringOppervlakteKm2(ring) : -ringOppervlakteKm2(ring); });
  return Math.max(0, tot);
}

export function afstandKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLng = ((lng2 - lng1) * Math.PI) / 180;
  const a = Math.sin(dLat / 2) ** 2 + Math.cos((lat1 * Math.PI) / 180) * Math.cos((lat2 * Math.PI) / 180) * Math.sin(dLng / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(a));
}

/** Een cirkel als ring (voor samenvoegen met getekende vlakken). */
export function cirkelRing(lat: number, lng: number, km: number, stappen = 48): Ring {
  const ring: Ring = [];
  const kx = kmPerGraadLng(lat);
  for (let i = 0; i < stappen; i++) {
    const h = (2 * Math.PI * i) / stappen;
    ring.push([lng + (Math.cos(h) * km) / kx, lat + (Math.sin(h) * km) / KM_PER_GRAAD_LAT]);
  }
  ring.push([...ring[0]] as Punt);
  return ring;
}

/** Douglas-Peucker; tolerantie in graden. Begin- en eindpunt blijven staan. */
export function vereenvoudigLijn(punten: Punt[], tol: number): Punt[] {
  if (punten.length < 4 || tol <= 0) return punten.slice();
  const sq = tol * tol;
  const houd = new Uint8Array(punten.length);
  houd[0] = houd[punten.length - 1] = 1;
  const stapel: [number, number][] = [[0, punten.length - 1]];
  while (stapel.length) {
    const [a, b] = stapel.pop()!;
    const ax = punten[a][0], ay = punten[a][1], bx = punten[b][0], by = punten[b][1];
    let max = 0, idx = -1;
    for (let i = a + 1; i < b; i++) {
      const dx = bx - ax, dy = by - ay;
      const l = dx * dx + dy * dy;
      let t = l ? ((punten[i][0] - ax) * dx + (punten[i][1] - ay) * dy) / l : 0;
      t = t < 0 ? 0 : t > 1 ? 1 : t;
      const ex = ax + t * dx - punten[i][0], ey = ay + t * dy - punten[i][1];
      const d = ex * ex + ey * ey;
      if (d > max) { max = d; idx = i; }
    }
    if (max > sq && idx > 0) { houd[idx] = 1; stapel.push([a, idx], [idx, b]); }
  }
  return punten.filter((_, i) => houd[i]);
}

const rond = (v: number, dec: number) => Math.round(v * 10 ** dec) / 10 ** dec;

/** Vereenvoudigen + afronden; vlakken en gaten die daarbij te klein worden vallen weg. */
export function vereenvoudigMulti(mp: MultiPolygoon, tol: number, decimalen = 5): MultiPolygoon {
  const uit: MultiPolygoon = [];
  for (const poly of mp) {
    const ringen: Polygoon = [];
    poly.forEach((ring, i) => {
      let r = vereenvoudigLijn(ring, tol).map(([x, y]) => [rond(x, decimalen), rond(y, decimalen)] as Punt);
      r = r.filter((p, k) => k === 0 || p[0] !== r[k - 1][0] || p[1] !== r[k - 1][1]);
      if (r.length < 4) return;
      if (r[0][0] !== r[r.length - 1][0] || r[0][1] !== r[r.length - 1][1]) r.push([...r[0]] as Punt);
      if (i > 0 && ringen.length === 0) return;
      ringen.push(r);
    });
    if (ringen.length) uit.push(ringen);
  }
  return uit;
}

export function aantalPunten(mp: MultiPolygoon): number {
  let n = 0;
  for (const poly of mp) for (const ring of poly) n += ring.length;
  return n;
}

/**
 * Losse ringen (zoals in provincieGrenzen.json) naar vlakken met gaten: een
 * ring die binnen een andere ring ligt is een gat (Brussel in Vlaams-Brabant).
 */
export function ringenNaarMulti(ringen: Ring[]): MultiPolygoon {
  const buiten: { ring: Ring; gaten: Ring[] }[] = [];
  const gesorteerd = ringen.slice().sort((a, b) => ringOppervlakteKm2(b) - ringOppervlakteKm2(a));
  for (const ring of gesorteerd) {
    const [x, y] = ring[0];
    const ouder = buiten.find(o => puntInPolygoon(x, y, [o.ring]) && !o.gaten.some(g => puntInPolygoon(x, y, [g])));
    if (ouder) ouder.gaten.push(ring);
    else buiten.push({ ring, gaten: [] });
  }
  return buiten.map(o => [o.ring, ...o.gaten]);
}

/** Leest een opgeslagen geometrie; alles wat niet klopt wordt null (en matcht dus niets). */
export function leesGeometrie(waarde: unknown): MultiPolygoon | null {
  if (!waarde || typeof waarde !== 'object') return null;
  const g = waarde as { type?: unknown; coordinates?: unknown };
  const coords = g.type === 'Polygon' ? [g.coordinates] : g.type === 'MultiPolygon' ? g.coordinates : null;
  if (!Array.isArray(coords) || coords.length === 0) return null;
  for (const poly of coords) {
    if (!Array.isArray(poly) || poly.length === 0) return null;
    for (const ring of poly) {
      if (!Array.isArray(ring) || ring.length < 4) return null;
      for (const p of ring) if (!Array.isArray(p) || typeof p[0] !== 'number' || typeof p[1] !== 'number') return null;
    }
  }
  return coords as MultiPolygoon;
}

type Voorbereid = { mp: MultiPolygoon; bbox: BBox };
const cache = new WeakMap<object, Voorbereid | null>();

function voorbereid(geometrie: unknown): Voorbereid | null {
  if (!geometrie || typeof geometrie !== 'object') return null;
  if (cache.has(geometrie)) return cache.get(geometrie)!;
  const mp = leesGeometrie(geometrie);
  const v = mp ? { mp, bbox: bboxVan(mp) } : null;
  cache.set(geometrie, v);
  return v;
}

/**
 * Ligt een punt in het gebied, of binnen `margeKm` van de rand?
 * afstandKm: 0 als het erin ligt, anders de afstand tot de rand (alleen binnen de marge).
 */
export function puntInGebied(
  lat: number | null | undefined,
  lng: number | null | undefined,
  geometrie: unknown,
  margeKm = 0,
): { binnen: boolean; afstandKm: number | null } {
  if (lat == null || lng == null || !Number.isFinite(lat) || !Number.isFinite(lng)) return { binnen: false, afstandKm: null };
  const v = voorbereid(geometrie);
  if (!v) return { binnen: false, afstandKm: null };
  const [a, b, c, d] = v.bbox;
  const mLat = margeKm / KM_PER_GRAAD_LAT, mLng = margeKm / kmPerGraadLng(lat);
  if (lng < a - mLng || lng > c + mLng || lat < b - mLat || lat > d + mLat) return { binnen: false, afstandKm: null };
  if (lng >= a && lng <= c && lat >= b && lat <= d && puntInMulti(lng, lat, v.mp)) return { binnen: true, afstandKm: 0 };
  if (margeKm <= 0) return { binnen: false, afstandKm: null };
  const afstand = afstandTotRandKm(lat, lng, v.mp);
  return afstand <= margeKm ? { binnen: true, afstandKm: Math.round(afstand * 10) / 10 } : { binnen: false, afstandKm: null };
}
