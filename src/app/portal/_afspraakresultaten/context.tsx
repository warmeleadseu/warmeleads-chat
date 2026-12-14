'use client';

import { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { portalFetch } from '@/lib/portalAuth';
import type { AfspraakRij, Week, Wijziging } from '@/lib/afspraakResultaten';
import AfspraakDatumVraag from './AfspraakDatumVraag';
import AfspraakLijst from './AfspraakLijst';

/**
 * Afspraakresultaten in het portaal (src/lib/afspraakResultaten.ts). Alleen
 * de afspraakpartner uit de instelling krijgt { aan: true }; voor iedereen
 * anders blijft het bij één verzoek en verandert er niets.
 */

export type VraagLead = {
  lead_id: string;
  naam: string;
  branch: string;
  /** Als de agent mag inplannen: in plaats van alleen de datum de afspraak in de agenda zetten. */
  naarAgenda?: () => void;
};

type Ctx = {
  aan: boolean;
  klant: string;
  week: Week | null;
  afspraken: AfspraakRij[];
  perLead: Map<string, AfspraakRij>;
  /** Doet deze branche mee? */
  doetMee: (branch: string) => boolean;
  /** Opslaan; geeft een foutmelding terug of null. */
  opslaan: (leadId: string, w: Wijziging) => Promise<string | null>;
  ververs: () => Promise<void>;
  /** Vraag naar de afspraakdatum (na het zetten van de status "afspraak"). */
  vraagDatum: (lead: VraagLead) => void;
  openLijst: () => void;
};

const LEEG: Ctx = {
  aan: false, klant: '', week: null, afspraken: [], perLead: new Map(), doetMee: () => false,
  opslaan: async () => null, ververs: async () => {}, vraagDatum: () => {}, openLijst: () => {},
};
const AfspraakContext = createContext<Ctx>(LEEG);
export const useAfspraakResultaten = () => useContext(AfspraakContext);

export function AfspraakResultatenProvider({ children }: { children: React.ReactNode }) {
  const [aan, setAan] = useState(false);
  const [klant, setKlant] = useState('');
  const [week, setWeek] = useState<Week | null>(null);
  const [branches, setBranches] = useState<string[]>([]);
  const [afspraken, setAfspraken] = useState<AfspraakRij[]>([]);
  const [vraag, setVraag] = useState<VraagLead | null>(null);
  const [lijstOpen, setLijstOpen] = useState(false);

  const ververs = useCallback(async () => {
    try {
      const res = await portalFetch('/api/portal/afspraak-resultaten', { cache: 'no-store' });
      if (!res.ok) return;
      const d = (await res.json()) as { aan: boolean; klant?: string; week?: Week; branches?: string[]; afspraken?: AfspraakRij[] };
      setAan(d.aan);
      if (!d.aan) return;
      setKlant(d.klant ?? '');
      setWeek(d.week ?? null);
      setBranches(d.branches ?? []);
      setAfspraken(d.afspraken ?? []);
    } catch {
      /* geen verbinding: bij de volgende actie opnieuw */
    }
  }, []);

  useEffect(() => { void ververs(); }, [ververs]);

  /* Vanuit de herinneringsmail: /portal?afspraken=1 opent meteen de lijst. */
  useEffect(() => {
    if (aan && new URLSearchParams(window.location.search).get('afspraken') === '1') setLijstOpen(true);
  }, [aan]);

  const opslaan = useCallback<Ctx['opslaan']>(async (leadId, w) => {
    try {
      const res = await portalFetch('/api/portal/afspraak-resultaten', { method: 'PUT', body: JSON.stringify({ lead_id: leadId, ...w }) });
      const d = (await res.json().catch(() => ({}))) as { error?: string; afspraak_op?: string | null; resultaat?: AfspraakRij['resultaat']; verplaatst_van?: string | null };
      if (!res.ok) { void ververs(); return d.error || 'Opslaan mislukt'; }
      setAfspraken(prev => prev.map(a => (a.lead_id === leadId ? { ...a, afspraak_op: d.afspraak_op ?? null, resultaat: d.resultaat ?? null, verplaatst_van: d.verplaatst_van ?? null } : a)));
      void ververs();
      return null;
    } catch {
      return 'Geen verbinding, probeer het opnieuw';
    }
  }, [ververs]);

  const doetMee = useCallback((branch: string) => branches.includes(branch), [branches]);
  const vraagDatum = useCallback((lead: VraagLead) => {
    if (!aan || !branches.includes(lead.branch)) return;
    setVraag(lead);
    /* De lead staat nu op afspraak: opnieuw laden zodat hij in de lijst en bij de lead verschijnt. */
    void ververs();
  }, [aan, branches, ververs]);
  const perLead = useMemo(() => new Map(afspraken.map(a => [a.lead_id, a])), [afspraken]);

  const waarde = useMemo<Ctx>(() => (aan
    ? { aan, klant, week, afspraken, perLead, doetMee, opslaan, ververs, vraagDatum, openLijst: () => setLijstOpen(true) }
    : LEEG), [aan, klant, week, afspraken, perLead, doetMee, opslaan, ververs, vraagDatum]);

  return (
    <AfspraakContext.Provider value={waarde}>
      {children}
      {aan && vraag && <AfspraakDatumVraag lead={vraag} klant={klant} onKlaar={() => setVraag(null)} />}
      {aan && <AfspraakLijst open={lijstOpen} onClose={() => setLijstOpen(false)} />}
    </AfspraakContext.Provider>
  );
}
