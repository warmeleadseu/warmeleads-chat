import kaartBestand from '@/data/gemeentenKaart.json';
import { bouwKaartIndex, type KaartBestand, type KaartIndex } from './kaartData';

/** Alleen op de server importeren: het bestand is ~640 KB. De browser haalt het los op (/api/kaart/gemeenten). */
let index: KaartIndex | null = null;
export function serverKaart(): KaartIndex {
  return (index ??= bouwKaartIndex(kaartBestand as unknown as KaartBestand));
}
export function serverKaartBestand(): KaartBestand {
  return kaartBestand as unknown as KaartBestand;
}
