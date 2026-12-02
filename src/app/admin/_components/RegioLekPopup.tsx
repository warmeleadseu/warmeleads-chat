'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { MapPinIcon, XMarkIcon } from '@heroicons/react/24/outline';
import { adminFetch } from '@/lib/adminAuth';
import { lekSleutel, LEK_MIN_AANDEEL, type CampagneLek } from '@/lib/metaRegioLek';

/**
 * Pop-up voor superadmins: Meta-campagnes die de afgelopen week veel leads
 * van buiten hun doelgebied kregen. Eén keer per dag per set campagnes; komt
 * er een nieuwe lekkende campagne bij, dan verschijnt hij opnieuw.
 */

const GEZIEN = 'wl-regiolek-gezien';
const LAATST_OPGEHAALD = 'wl-regiolek-opgehaald';
const OPHAAL_INTERVAL_MS = 3 * 60 * 60 * 1000;

const vandaag = () => new Date().toLocaleDateString('sv-SE', { timeZone: 'Europe/Amsterdam' });
const pct = (n: number) => `${Math.round(n * 100)}%`;

export function RegioLekPopup({ role }: { role: string }) {
  const [lekken, setLekken] = useState<CampagneLek[] | null>(null);
  const [dagen, setDagen] = useState(7);

  useEffect(() => {
    if (role !== 'superadmin') return;
    let weg = false;
    const kijk = async () => {
      try {
        const laatst = Number(sessionStorage.getItem(LAATST_OPGEHAALD) || 0);
        if (Date.now() - laatst < OPHAAL_INTERVAL_MS) return;
        sessionStorage.setItem(LAATST_OPGEHAALD, String(Date.now()));
        const res = await adminFetch('/api/admin/meta-regiolek');
        if (!res.ok) return;
        const d = (await res.json()) as { lekken?: CampagneLek[]; venster_dagen?: number };
        const l = d.lekken ?? [];
        if (weg || l.length === 0) return;
        if (localStorage.getItem(GEZIEN) === lekSleutel(l, vandaag())) return;
        setDagen(d.venster_dagen ?? 7);
        setLekken(l);
      } catch {
        /* Stil: de pop-up is een extraatje, de admin moet gewoon werken. */
      }
    };
    void kijk();
    const t = setInterval(() => void kijk(), 30 * 60 * 1000);
    return () => { weg = true; clearInterval(t); };
  }, [role]);

  if (!lekken?.length) return null;

  const sluit = () => {
    try { localStorage.setItem(GEZIEN, lekSleutel(lekken, vandaag())); } catch { /* niets */ }
    setLekken(null);
  };

  return (
    <div className="fixed inset-0 z-[70] flex items-end justify-center bg-slate-900/40 p-3 sm:items-center" role="dialog" aria-modal="true" aria-labelledby="regiolek-titel">
      <div className="flex max-h-[90dvh] w-full max-w-lg flex-col overflow-hidden rounded-2xl bg-white shadow-xl">
        <div className="flex items-start gap-3 border-b border-slate-100 p-5">
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-amber-100 text-amber-700">
            <MapPinIcon className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <h2 id="regiolek-titel" className="text-base font-bold text-slate-900">
              {lekken.length === 1 ? 'Een campagne lekt buiten de regio' : `${lekken.length} campagnes lekken buiten de regio`}
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Afgelopen {dagen} dagen kwam {lekken.length === 1 ? 'bij deze campagne' : 'bij deze campagnes'} meer dan {pct(LEK_MIN_AANDEEL)} van de leads van buiten het gebied dat in Meta is ingesteld.
            </p>
          </div>
          <button type="button" onClick={sluit} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600" aria-label="Sluiten">
            <XMarkIcon className="h-5 w-5" />
          </button>
        </div>

        <ul className="flex-1 space-y-3 overflow-y-auto p-5">
          {lekken.map(l => (
            <li key={l.campaign_id} className="rounded-xl border border-slate-200 p-3">
              <p className="text-sm font-semibold text-slate-900">{l.naam}</p>
              <p className="mt-1 text-sm text-slate-700">
                <strong className="text-rose-600">{l.buiten}</strong> van de {l.leads - l.onbekend} leads buiten het gebied ({pct(l.aandeel)})
              </p>
              {l.buitenPer.length > 0 && (
                <p className="mt-1 text-xs text-slate-500">
                  Vooral uit: {l.buitenPer.slice(0, 4).map(b => `${b.regio} ${b.aantal}`).join(' · ')}
                </p>
              )}
              {l.gerichtOp.length > 0 && (
                <p className="mt-1 text-xs text-slate-400">Gericht op: {l.gerichtOp.slice(0, 8).join(', ')}{l.gerichtOp.length > 8 ? ', …' : ''}</p>
              )}
              <a
                href={`https://adsmanager.facebook.com/adsmanager/manage/adsets?selected_campaign_ids=${l.campaign_id}`}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-2 inline-block text-xs font-semibold text-brand-purple hover:underline"
              >
                Open in Ads Manager →
              </a>
            </li>
          ))}
        </ul>

        <div className="border-t border-slate-100 bg-slate-50 p-4">
          <p className="text-xs text-slate-500">
            Check in de advertentieset of <strong>Advantage+ doelgroep</strong> uit staat (Overschakelen naar oorspronkelijke doelgroepopties) en of de locatie klopt.
          </p>
          <div className="mt-3 flex flex-wrap justify-end gap-2">
            <Link href="/admin/campagnes" onClick={sluit} className="rounded-lg px-3 py-2 text-sm font-semibold text-slate-600 hover:bg-slate-100">
              Naar Campagnes
            </Link>
            <button type="button" onClick={sluit} className="rounded-lg bg-brand-purple px-4 py-2 text-sm font-semibold text-white hover:opacity-90">
              Begrepen
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
