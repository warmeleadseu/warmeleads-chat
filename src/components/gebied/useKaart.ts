'use client';

import { useEffect, useState } from 'react';
import { bouwKaartIndex, type KaartBestand, type KaartIndex } from '@/lib/gebied/kaartData';

/** De gemeentekaart één keer per sessie ophalen (~640 KB, door de browser gecachet). */
let gedeeld: Promise<KaartIndex> | null = null;

export function laadKaart(): Promise<KaartIndex> {
  if (!gedeeld) {
    gedeeld = fetch('/api/kaart/gemeenten')
      .then(r => {
        if (!r.ok) throw new Error('Kaart kon niet worden geladen');
        return r.json() as Promise<KaartBestand>;
      })
      .then(bouwKaartIndex)
      .catch(e => {
        gedeeld = null;
        throw e;
      });
  }
  return gedeeld;
}

export function useKaart(): { kaart: KaartIndex | null; fout: string | null } {
  const [kaart, setKaart] = useState<KaartIndex | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  useEffect(() => {
    let weg = false;
    laadKaart().then(k => { if (!weg) setKaart(k); }).catch(e => { if (!weg) setFout((e as Error).message); });
    return () => { weg = true; };
  }, []);
  return { kaart, fout };
}
