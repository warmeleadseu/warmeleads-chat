/**
 * Bouwt de kaartdata voor het tekenen van doelgebieden (zie src/lib/gebied/).
 *
 * Uitvoer (wordt gecommit, dit script hoeft alleen opnieuw bij nieuwe grenzen):
 *   src/data/gemeentenKaart.json  gemeenten NL + BE, vereenvoudigd (kaart + samenstellen)
 *   src/data/postcodeCentra.json  middelpunt per postcode NL (4 cijfers) + BE (Meta-voorstel)
 *
 * Bronnen (open data, naamsvermelding):
 *   - NL gemeenten: CBS/PDOK gebiedsindelingen 2025, gemeente_gegeneraliseerd (CC-BY 4.0)
 *       https://service.pdok.nl/cbs/gebiedsindelingen/2025/wfs/v1_0?request=GetFeature&service=WFS&version=2.0.0&typeName=gebiedsindelingen:gemeente_gegeneraliseerd&outputFormat=application/json&srsName=EPSG:4326
 *   - BE gemeenten: Statbel statistische sectoren, samengevoegd per gemeente
 *       (github.com/mathiasleroy/belgium-geographic-data, be-municip-lamberts.geo.json, MIT; Lambert 72)
 *   - BE gemeentenamen: Wikidata (NIS-code P1567, CC0)
 *   - Postcodes: GeoNames postal codes NL.zip en BE.zip (CC-BY 4.0)
 *
 * Gebruik: npm i --no-save proj4 && node scripts/geo/bouwKaartdata.mjs <map-met-downloads>
 *   verwacht daarin: gem_nl.json, be_mun_lambert.json, nis.json, nl/NL.txt, be/BE.txt
 */
import { readFileSync, writeFileSync } from 'fs';
import { join } from 'path';
import proj4 from 'proj4';

const dir = process.argv[2];
if (!dir) throw new Error('Geef de map met downloads op');
const repo = new URL('../../', import.meta.url);
const lees = f => JSON.parse(readFileSync(join(dir, f), 'utf8'));

const TOLERANTIE = 0.0022; // graden, ~150-250 m
const DECIMALEN = 4;
const rond = v => Math.round(v * 10 ** DECIMALEN) / 10 ** DECIMALEN;

function dp(punten, tol) {
  if (punten.length < 4) return punten;
  const sq = tol * tol;
  const keep = new Uint8Array(punten.length);
  keep[0] = keep[punten.length - 1] = 1;
  const stapel = [[0, punten.length - 1]];
  while (stapel.length) {
    const [a, b] = stapel.pop();
    const [ax, ay] = punten[a], [bx, by] = punten[b];
    let max = 0, idx = -1;
    for (let i = a + 1; i < b; i++) {
      const [px, py] = punten[i];
      const dx = bx - ax, dy = by - ay;
      const l = dx * dx + dy * dy;
      let t = l ? ((px - ax) * dx + (py - ay) * dy) / l : 0;
      t = Math.max(0, Math.min(1, t));
      const ex = ax + t * dx - px, ey = ay + t * dy - py;
      const d = ex * ex + ey * ey;
      if (d > max) { max = d; idx = i; }
    }
    if (max > sq && idx > 0) { keep[idx] = 1; stapel.push([a, idx], [idx, b]); }
  }
  return punten.filter((_, i) => keep[i]);
}

function oppervlakte(ring) {
  let s = 0;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) s += (ring[j][0] + ring[i][0]) * (ring[j][1] - ring[i][1]);
  return Math.abs(s / 2);
}

/*
 * Grenzen die twee gemeenten delen moeten na vereenvoudigen exact gelijk
 * blijven, anders ontstaan er spleten tussen buren (en ligt een lead in zo'n
 * spleet "nergens"). Daarom: eerst alle hoekpunten afronden, dan de ring
 * opknippen op knooppunten (waar de set buren verandert) en elk stuk apart
 * vereenvoudigen. Een gedeeld stuk heeft bij beide buren dezelfde punten en
 * eindpunten, dus Douglas-Peucker geeft bij beide hetzelfde resultaat.
 */
const sleutelVan = ([x, y]) => `${rond(x)},${rond(y)}`;
let eigenaars = new Map();
function registreer(code, polys) {
  for (const poly of polys) for (const ring of poly) for (const p of ring) {
    const k = sleutelVan(p);
    const set = eigenaars.get(k) ?? new Set();
    set.add(code);
    eigenaars.set(k, set);
  }
}
const setSleutel = k => [...(eigenaars.get(k) ?? [])].sort().join('|');
function dpGedeeld(ring) {
  const r = ring.map(p => [rond(p[0]), rond(p[1])]);
  const n = r.length - 1; // laatste = eerste
  if (n < 4) return r;
  const knoop = new Array(n).fill(false);
  for (let i = 0; i < n; i++) {
    const k = sleutelVan(r[i]);
    const eigen = setSleutel(k);
    const vorige = setSleutel(sleutelVan(r[(i - 1 + n) % n]));
    const volgende = setSleutel(sleutelVan(r[(i + 1) % n]));
    if ((eigenaars.get(k)?.size ?? 0) >= 3 || eigen !== vorige || eigen !== volgende) knoop[i] = true;
  }
  const knopen = knoop.map((v, i) => (v ? i : -1)).filter(i => i >= 0);
  if (knopen.length === 0) return dp(r, TOLERANTIE);
  const uit = [];
  for (let j = 0; j < knopen.length; j++) {
    const a = knopen[j], b = knopen[(j + 1) % knopen.length];
    const stuk = [];
    for (let i = a; ; i = (i + 1) % n) { stuk.push(r[i]); if (i === b && stuk.length > 1) break; if (stuk.length > n + 1) break; }
    const v = dp(stuk, TOLERANTIE);
    uit.push(...v.slice(0, -1));
  }
  uit.push([...uit[0]]);
  return uit;
}

function vereenvoudigPolygonen(polys) {
  const uit = [];
  for (const poly of polys) {
    const ringen = [];
    poly.forEach((ring, i) => {
      let r = dpGedeeld(ring);
      r = r.filter((p, k) => k === 0 || p[0] !== r[k - 1][0] || p[1] !== r[k - 1][1]);
      if (r.length < 4) return;
      if (r[0][0] !== r[r.length - 1][0] || r[0][1] !== r[r.length - 1][1]) r.push([...r[0]]);
      /* Snippers (eilandjes van een paar huizen) weglaten. */
      if (i === 0 && oppervlakte(r) < 0.00002) return;
      if (i > 0 && ringen.length === 0) return;
      ringen.push(r);
    });
    if (ringen.length) uit.push(ringen);
  }
  return uit;
}

const alsMulti = g => (g.type === 'Polygon' ? [g.coordinates] : g.coordinates);

function inRingen(x, y, ringen) {
  let binnen = false;
  for (const ring of ringen) {
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const [xi, yi] = ring[i], [xj, yj] = ring[j];
      if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) binnen = !binnen;
    }
  }
  return binnen;
}

const provincies = JSON.parse(readFileSync(new URL('src/data/provincieGrenzen.json', repo), 'utf8'));
function provincieVan(x, y, land) {
  let beste = null, besteD = Infinity;
  for (const [k, p] of Object.entries(provincies)) {
    if (!k.startsWith(land + ':')) continue;
    if (inRingen(x, y, p.ringen)) return k;
    for (const r of p.ringen) for (const [px, py] of r) {
      const d = (px - x) ** 2 + (py - y) ** 2;
      if (d < besteD) { besteD = d; beste = k; }
    }
  }
  return beste;
}

function zwaartepunt(polys) {
  /* Zwaartepunt van de grootste buitenring; valt dat erbuiten (hoefijzer), dan een punt van de ring. */
  let grootste = polys[0][0], max = 0;
  for (const p of polys) { const a = oppervlakte(p[0]); if (a > max) { max = a; grootste = p[0]; } }
  let sx = 0, sy = 0, sa = 0;
  for (let i = 0, j = grootste.length - 1; i < grootste.length; j = i++) {
    const f = grootste[j][0] * grootste[i][1] - grootste[i][0] * grootste[j][1];
    sx += (grootste[j][0] + grootste[i][0]) * f; sy += (grootste[j][1] + grootste[i][1]) * f; sa += f;
  }
  const c = sa ? [sx / (3 * sa), sy / (3 * sa)] : grootste[0];
  return inRingen(c[0], c[1], [grootste]) ? c : grootste[Math.floor(grootste.length / 2)];
}

const gemeenten = [];

/* Nederland */
const ruwNL = lees('gem_nl.json').features.map(f => ({ code: f.properties.statcode, naam: f.properties.statnaam, polys: alsMulti(f.geometry) }));
eigenaars = new Map();
for (const r of ruwNL) registreer(r.code, r.polys);
for (const r of ruwNL) {
  const polys = vereenvoudigPolygonen(r.polys);
  if (!polys.length) continue;
  const [x, y] = zwaartepunt(polys);
  gemeenten.push({ c: r.code, n: r.naam, l: 'NL', p: provincieVan(x, y, 'NL'), m: [rond(x), rond(y)], g: polys });
}

/* België */
proj4.defs('EPSG:31370', '+proj=lcc +lat_1=51.16666723333333 +lat_2=49.8333339 +lat_0=90 +lon_0=4.367486666666666 +x_0=150000.013 +y_0=5400088.438 +ellps=intl +towgs84=-106.869,52.2978,-103.724,0.3366,-0.457,1.8422,-1.2747 +units=m +no_defs');
const naarWgs = proj4('EPSG:31370', 'EPSG:4326');
/* NIS-codes die Wikidata (niet meer) kent: officiële naam met de hand. */
const NAAM_FIX = {
  BE12007: 'Bornem', BE21011: 'Koekelberg', BE37015: 'Tielt', BE37018: 'Wingene', BE41081: 'Zottegem', BE44001: 'Aalter',
  BE44011: 'Deinze', BE44029: 'Knesselare', BE44034: 'Lochristi', BE46014: 'Lokeren', BE52011: 'Charleroi', BE52043: 'Manage',
  BE52063: 'Seneffe', BE53070: 'Saint-Ghislain', BE54007: 'Mouscron', BE54010: 'Komen-Waasten', BE55010: 'Edingen',
  BE55022: 'La Louvière', BE55023: 'Lessines', BE55039: 'Silly', BE56011: 'Binche', BE56085: 'Estinnes', BE56087: 'Morlanwelz',
  BE71022: 'Hasselt', BE71047: 'Nieuwerkerken', BE72025: 'Neerpelt', BE72029: 'Overpelt', BE73032: 'Hoeselt', BE84010: 'Bouillon',
};
const namen = new Map();
for (const b of lees('nis.json').results.bindings) {
  const nis = b.nis.value;
  if (!/^\d{5}$/.test(nis) || namen.has(nis)) continue;
  const n = b.nl?.value || b.fr?.value;
  if (n) namen.set(nis, n);
}
const ruwBE = lees('be_mun_lambert.json').features.map(f => ({
  nis: String(f.properties.NIS5).padStart(5, '0'),
  polys: alsMulti(f.geometry).map(poly => poly.map(ring => ring.map(([x, y]) => naarWgs.forward([x, y])))),
}));
eigenaars = new Map();
for (const r of ruwBE) registreer(r.nis, r.polys);
for (const { nis, polys: wgs } of ruwBE) {
  const polys = vereenvoudigPolygonen(wgs);
  if (!polys.length) continue;
  const [x, y] = zwaartepunt(polys);
  gemeenten.push({ c: `BE${nis}`, n: NAAM_FIX[`BE${nis}`] ?? namen.get(nis) ?? `Gemeente ${nis}`, l: 'BE', p: provincieVan(x, y, 'BE'), m: [rond(x), rond(y)], g: polys });
}

gemeenten.sort((a, b) => a.c.localeCompare(b.c));
writeFileSync(new URL('src/data/gemeentenKaart.json', repo), JSON.stringify({
  bron: 'CBS/PDOK gebiedsindelingen 2025 (CC-BY 4.0); Statbel via mathiasleroy/belgium-geographic-data (MIT); namen BE: Wikidata (CC0)',
  gemeenten,
}));

/* Postcodes */
const postcodes = new Map();
for (const [bestand, land] of [['nl/NL.txt', 'NL'], ['be/BE.txt', 'BE']]) {
  for (const regel of readFileSync(join(dir, bestand), 'utf8').split('\n')) {
    const k = regel.split('\t');
    if (k.length < 11) continue;
    const pc = k[1].replace(/\D/g, '').slice(0, 4);
    const lat = Number(k[9]), lng = Number(k[10]);
    if (pc.length !== 4 || !Number.isFinite(lat) || !Number.isFinite(lng)) continue;
    const sleutel = `${land}:${pc}`;
    const o = postcodes.get(sleutel) ?? { pc, l: land, plaats: k[2], lat: 0, lng: 0, n: 0 };
    o.lat += lat; o.lng += lng; o.n++;
    postcodes.set(sleutel, o);
  }
}
const pcUit = [...postcodes.values()].map(o => {
  const lat = o.lat / o.n, lng = o.lng / o.n;
  return { pc: o.pc, l: o.l, plaats: o.plaats, lat: rond(lat), lng: rond(lng), p: provincieVan(lng, lat, o.l) };
}).sort((a, b) => (a.l + a.pc).localeCompare(b.l + b.pc));
writeFileSync(new URL('src/data/postcodeCentra.json', repo), JSON.stringify({ bron: 'GeoNames postal codes (CC-BY 4.0)', postcodes: pcUit }));

console.log('gemeenten', gemeenten.length, 'NL', gemeenten.filter(g => g.l === 'NL').length, 'BE', gemeenten.filter(g => g.l === 'BE').length,
  'zonder provincie', gemeenten.filter(g => !g.p).length, 'postcodes', pcUit.length,
  'punten', gemeenten.reduce((s, g) => s + g.g.flat(2).length, 0));
