'use client';

import { useMemo, useState } from 'react';
import { MapIcon, PencilSquareIcon } from '@heroicons/react/24/outline';
import { adminFetch } from '@/lib/adminAuth';
import { bboxVan, leesGeometrie } from '@/lib/gebied/geometrie';
import type { GebiedBron } from '@/lib/gebied/bron';
import type { MetaVoorstel } from '@/lib/gebied/metaVoorstel';
import { GebiedEditor } from './GebiedEditor';
import { GebiedKaart } from './GebiedKaart';
import { MetaVoorstelPaneel } from './MetaVoorstelPaneel';
import { useKaart } from './useKaart';

/**
 * Bovenaan "Targetgebieden" in de klantkaart: kiezen tussen provincies &
 * cirkels (zoals altijd) of een getekend gebied, plus het Meta-voorstel voor
 * wat er nu actief is.
 */

export type DoelRij = {
  id: string;
  label: string | null;
  target_type?: string | null;
  is_active: boolean;
  lat?: number | null;
  lng?: number | null;
  radius_km?: number | null;
  provinces?: string[] | null;
  marge_km?: number | null;
  geometrie?: unknown;
  gebied_bron?: unknown;
};

function KleineKaart({ geometrie }: { geometrie: unknown }) {
  const { kaart, fout } = useKaart();
  const mp = useMemo(() => leesGeometrie(geometrie) ?? [], [geometrie]);
  const focus = useMemo(() => (mp.length ? bboxVan(mp) : null), [mp]);
  if (fout) return <p className="text-xs text-rose-600">{fout}</p>;
  if (!kaart) return <div className="h-56 animate-pulse rounded-xl bg-slate-100" />;
  return <GebiedKaart kaart={kaart} gebied={mp} focus={focus} className="h-56" />;
}

export function DoelgebiedMethode({ customerId, klantNaam, doelen, onVernieuw }: {
  customerId: string;
  klantNaam: string;
  doelen: DoelRij[];
  onVernieuw: () => void;
}) {
  const gebied = doelen.find(d => d.target_type === 'gebied') ?? null;
  const tekenen = !!gebied?.is_active;
  const [editor, setEditor] = useState(false);
  const [bezig, setBezig] = useState(false);
  const [voorstel, setVoorstel] = useState<MetaVoorstel | null>(null);
  const [voorstelOpen, setVoorstelOpen] = useState(false);
  const [voorstelFout, setVoorstelFout] = useState<string | null>(null);
  const [voorstelLaden, setVoorstelLaden] = useState(false);

  const actief = doelen.filter(d => d.is_active);

  const naarProvincies = async () => {
    if (!confirm('Terug naar provincies & cirkels? Het getekende gebied gaat uit (het blijft bewaard) en de eerdere provincies en cirkels gaan weer aan.')) return;
    setBezig(true);
    try {
      const res = await adminFetch(`/api/admin/targets/gebied?customer_id=${customerId}`, { method: 'DELETE' });
      if (!res.ok) { const d = await res.json().catch(() => ({})); alert(d.error || 'Omzetten mislukt'); }
      setVoorstel(null);
      onVernieuw();
    } finally {
      setBezig(false);
    }
  };

  const laadVoorstel = async () => {
    setVoorstelOpen(true);
    setVoorstelLaden(true);
    setVoorstelFout(null);
    try {
      const res = await adminFetch(`/api/admin/targets/meta-voorstel?customer_id=${customerId}`);
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Voorstel berekenen mislukt');
      setVoorstel(d as MetaVoorstel);
    } catch (e) {
      setVoorstelFout((e as Error).message);
    } finally {
      setVoorstelLaden(false);
    }
  };

  const bron = gebied?.gebied_bron && typeof gebied.gebied_bron === 'object' ? (gebied.gebied_bron as GebiedBron) : null;

  return (
    <div className="mb-5 space-y-3">
      <div className="grid grid-cols-2 gap-1 rounded-xl bg-slate-100 p-1">
        <button
          type="button"
          onClick={() => { if (tekenen) void naarProvincies(); }}
          disabled={bezig}
          className={`rounded-lg px-3 py-2 text-xs font-semibold transition ${!tekenen ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
        >
          Provincies &amp; cirkels
        </button>
        <button
          type="button"
          onClick={() => setEditor(true)}
          className={`inline-flex items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold transition ${tekenen ? 'bg-white text-slate-900 shadow-sm' : 'text-slate-500 hover:text-slate-700'}`}
        >
          <PencilSquareIcon className="h-3.5 w-3.5" /> Tekenen op kaart
        </button>
      </div>

      {tekenen && gebied && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3">
          <div className="mb-2 flex items-start justify-between gap-2">
            <div className="min-w-0">
              <p className="text-sm font-semibold text-slate-900">{gebied.label}</p>
              <p className="text-xs text-slate-500">
                {bron && 'oppervlakte_km2' in bron ? `≈ ${Number((bron as { oppervlakte_km2?: number }).oppervlakte_km2).toLocaleString('nl-NL')} km² · ` : ''}
                marge {gebied.marge_km ?? 0} km · de tekening bepaalt het gebied
              </p>
            </div>
            <button type="button" onClick={() => setEditor(true)} className="shrink-0 rounded-lg bg-brand-purple px-3 py-1.5 text-xs font-semibold text-white hover:opacity-90">Bewerken</button>
          </div>
          <KleineKaart geometrie={gebied.geometrie} />
        </div>
      )}

      {actief.length > 0 && (
        <div>
          <button type="button" onClick={() => (voorstelOpen ? setVoorstelOpen(false) : void laadVoorstel())} className="inline-flex items-center gap-1.5 text-xs font-semibold text-brand-purple hover:underline">
            <MapIcon className="h-4 w-4" /> {voorstelOpen ? 'Meta-voorstel verbergen' : 'Hoe zet ik dit gebied in Meta?'}
          </button>
          {voorstelOpen && (
            <div className="mt-2">
              {voorstelLaden && <p className="text-xs text-slate-500">Rekenen…</p>}
              {voorstelFout && <p className="text-xs text-rose-600">{voorstelFout}</p>}
              {voorstel && !voorstelLaden && <MetaVoorstelPaneel voorstel={voorstel} />}
            </div>
          )}
        </div>
      )}

      {editor && (
        <GebiedEditor
          customerId={customerId}
          klantNaam={klantNaam}
          beginBron={bron}
          beginMarge={gebied?.marge_km ?? 3}
          bestaandeDoelen={tekenen ? [] : actief}
          onSluit={() => setEditor(false)}
          onOpgeslagen={() => { setEditor(false); setVoorstel(null); setVoorstelOpen(false); onVernieuw(); }}
        />
      )}
    </div>
  );
}
