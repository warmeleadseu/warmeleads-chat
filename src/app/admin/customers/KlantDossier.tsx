'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { ArrowDownTrayIcon, ArrowPathIcon } from '@heroicons/react/24/outline';
import { adminFetch, adminHeaders } from '@/lib/adminAuth';
import { reclamationReasonLabel } from '@/app/portal/_constants/reclamaties';
import { FACTUUR_STATUS } from '@/lib/zoeken';
import { KLANT_TAAK_LABELS, type KlantTaakBron } from '@/lib/klantTaken';

/**
 * Dossier op de klantkaart: facturen, reclamaties, contactlog en taken bij
 * elkaar. Wat je anders opzocht door in te loggen als de klant of door vier
 * pagina's te openen.
 */

type Factuur = { id: string; invoice_number: string; description: string | null; total_incl_btw: number; status: string; due_date: string | null; paid_at: string | null; created_at: string };
type Reclamatie = { id: string; reason: string; status: string; description: string | null; created_at: string; leads: { naam_klant: string | null; plaatsnaam: string | null } | null };
type Opvolging = { id: string; status: string; notitie: string | null; terugbellen_op: string | null; admin_naam: string | null; created_at: string };
type Taak = { id: string; title: string; description: string | null; due_at: string | null; completed_at: string | null; bron: string | null; uitvoerder: string | null };
type Dossier = {
  facturen: Factuur[];
  facturen_samenvatting: { open_aantal: number; open_bedrag: number; te_laat_aantal: number; te_laat_bedrag: number };
  reclamaties: Reclamatie[];
  reclamaties_samenvatting: { totaal: number; goedgekeurd: number; afgewezen: number; openstaand: number; geleverd: number; pct: number | null };
  opvolging: Opvolging[];
  taken_open: Taak[];
  taken_klaar: Taak[];
};

const euro = (n: number) => `€${n.toLocaleString('nl-NL', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const datum = (iso: string | null) => (iso ? new Date(iso).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' }) : '—');
const datumTijd = (iso: string | null) =>
  iso ? new Date(iso).toLocaleString('nl-NL', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : 'zonder datum';

const FACTUUR_KLEUR: Record<string, string> = {
  open: 'bg-red-50 text-red-700',
  paid: 'bg-emerald-50 text-emerald-700',
  expired: 'bg-slate-100 text-slate-500',
  credit_note: 'bg-amber-50 text-amber-700',
};
const RECLAMATIE_STATUS: Record<string, [string, string]> = {
  pending: ['In behandeling', 'bg-amber-50 text-amber-700'],
  approved: ['Goedgekeurd', 'bg-emerald-50 text-emerald-700'],
  rejected: ['Afgewezen', 'bg-red-50 text-red-600'],
};
const OPVOLG_STATUS: Record<string, string> = {
  gebeld: 'Gebeld', terugbellen: 'Terugbellen', offerte: 'Offerte gestuurd', niet_bereikbaar: 'Niet bereikbaar', geen_interesse: 'Geen interesse',
};

function Kop({ children, rechts }: { children: React.ReactNode; rechts?: React.ReactNode }) {
  return (
    <div className="mb-2 flex items-center justify-between">
      <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">{children}</h3>
      {rechts}
    </div>
  );
}

function Tegel({ label, waarde, sub, rood }: { label: string; waarde: string; sub?: string; rood?: boolean }) {
  return (
    <div className={`rounded-xl border p-3 ${rood ? 'border-red-200 bg-red-50' : 'border-slate-200 bg-white'}`}>
      <p className="text-[11px] text-slate-500">{label}</p>
      <p className={`text-lg font-bold ${rood ? 'text-red-700' : 'text-slate-900'}`}>{waarde}</p>
      {sub && <p className="text-[11px] text-slate-500">{sub}</p>}
    </div>
  );
}

export function KlantDossier({ customerId }: { customerId: string }) {
  const [d, setD] = useState<Dossier | null>(null);
  const [fout, setFout] = useState<string | null>(null);
  const [laden, setLaden] = useState(true);
  const [alleFacturen, setAlleFacturen] = useState(false);
  const [pdfBezig, setPdfBezig] = useState<string | null>(null);

  const laad = useCallback(async () => {
    setLaden(true);
    setFout(null);
    try {
      const res = await adminFetch(`/api/admin/customers/${customerId}/dossier`);
      const j = await res.json().catch(() => ({}));
      if (!res.ok) { setFout((j as { error?: string }).error ?? 'Dossier laden mislukt'); return; }
      setD(j as Dossier);
    } catch {
      setFout('Dossier laden mislukt');
    } finally {
      setLaden(false);
    }
  }, [customerId]);

  useEffect(() => { setD(null); setAlleFacturen(false); void laad(); }, [laad]);

  const downloadPdf = async (f: Factuur) => {
    setPdfBezig(f.id);
    try {
      const res = await fetch(`/api/invoices/${f.id}/pdf`, { headers: adminHeaders() });
      if (!res.ok) throw new Error();
      const url = URL.createObjectURL(await res.blob());
      const a = document.createElement('a');
      a.href = url;
      a.download = `${f.invoice_number}.pdf`;
      a.click();
      URL.revokeObjectURL(url);
    } catch {
      setFout('PDF downloaden mislukt');
    } finally {
      setPdfBezig(null);
    }
  };

  if (laden && !d) {
    return <div className="space-y-3 p-5">{[0, 1, 2].map(i => <div key={i} className="h-20 animate-pulse rounded-xl bg-slate-100" />)}</div>;
  }
  if (fout && !d) {
    return (
      <div className="p-5 text-sm text-red-600">
        {fout}{' '}
        <button type="button" onClick={() => void laad()} className="font-medium underline">Opnieuw</button>
      </div>
    );
  }
  if (!d) return null;

  const fs = d.facturen_samenvatting;
  const rs = d.reclamaties_samenvatting;
  const facturen = alleFacturen ? d.facturen : d.facturen.slice(0, 8);

  return (
    <div className="space-y-6 p-5">
      <div className="flex justify-end">
        <button type="button" onClick={() => void laad()} className="inline-flex items-center gap-1 text-xs text-slate-500 hover:text-slate-700">
          <ArrowPathIcon className={`h-3.5 w-3.5 ${laden ? 'animate-spin' : ''}`} /> Vernieuwen
        </button>
      </div>
      {fout && <p className="text-sm text-red-600">{fout}</p>}

      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <Tegel
          label="Openstaand"
          waarde={euro(fs.open_bedrag)}
          sub={fs.open_aantal === 0 ? 'Alles betaald' : `${fs.open_aantal} factu${fs.open_aantal === 1 ? 'ur' : 'ren'}${fs.te_laat_aantal ? `, ${fs.te_laat_aantal} te laat (${euro(fs.te_laat_bedrag)})` : ''}`}
          rood={fs.te_laat_aantal > 0}
        />
        <Tegel
          label="Reclamaties goedgekeurd"
          waarde={rs.pct == null ? '—' : `${rs.pct.toLocaleString('nl-NL')}%`}
          sub={`${rs.goedgekeurd} van ${rs.geleverd} geleverde leads · ${rs.afgewezen} afgewezen${rs.openstaand ? ` · ${rs.openstaand} open` : ''}`}
          rood={(rs.pct ?? 0) >= 15}
        />
        <Tegel label="Open taken" waarde={String(d.taken_open.length)} sub={d.taken_open[0] ? `Eerstvolgende: ${datumTijd(d.taken_open[0].due_at)}` : 'Niets openstaand'} />
      </div>

      <section>
        <Kop rechts={<Link href="/admin/prospects/taken" className="text-xs font-medium text-brand-purple hover:underline">Mijn taken</Link>}>Taken</Kop>
        {d.taken_open.length === 0 && d.taken_klaar.length === 0 ? (
          <p className="text-sm text-slate-500">Nog geen taken voor deze klant.</p>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
            {[...d.taken_open, ...d.taken_klaar].map(t => (
              <li key={t.id} className="px-3 py-2">
                <div className="flex items-start justify-between gap-2">
                  <p className={`text-sm font-medium ${t.completed_at ? 'text-slate-400 line-through' : 'text-slate-900'}`}>{t.title}</p>
                  {t.bron && (
                    <span className="shrink-0 rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600">
                      {KLANT_TAAK_LABELS[t.bron as KlantTaakBron] ?? t.bron}
                    </span>
                  )}
                </div>
                <p className="text-xs text-slate-500">
                  {t.completed_at ? `Afgerond ${datumTijd(t.completed_at)}` : datumTijd(t.due_at)}
                  {t.uitvoerder && ` · ${t.uitvoerder}`}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section>
        <Kop>Facturen</Kop>
        {d.facturen.length === 0 ? (
          <p className="text-sm text-slate-500">Nog geen facturen.</p>
        ) : (
          <div className="overflow-x-auto rounded-xl border border-slate-200 bg-white">
            <table className="w-full text-sm">
              <thead>
                <tr className="border-b border-slate-100 text-left text-[11px] uppercase tracking-wider text-slate-400">
                  <th className="px-3 py-2">Factuur</th>
                  <th className="px-3 py-2">Datum</th>
                  <th className="px-3 py-2 text-right">Bedrag</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2" />
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {facturen.map(f => {
                  const teLaat = f.status === 'open' && f.due_date && Date.parse(f.due_date) < Date.now();
                  return (
                    <tr key={f.id}>
                      <td className="px-3 py-2">
                        <p className="font-medium text-slate-900">{f.invoice_number}</p>
                        {f.description && <p className="line-clamp-1 max-w-[16rem] text-xs text-slate-500">{f.description}</p>}
                      </td>
                      <td className="whitespace-nowrap px-3 py-2 text-slate-600">{datum(f.created_at)}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-right text-slate-900">{euro(Number(f.total_incl_btw) || 0)}</td>
                      <td className="whitespace-nowrap px-3 py-2">
                        <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${FACTUUR_KLEUR[f.status] ?? 'bg-slate-100 text-slate-600'}`}>
                          {FACTUUR_STATUS[f.status] ?? f.status}
                        </span>
                        <p className="mt-0.5 text-[11px] text-slate-500">
                          {f.status === 'paid' ? `betaald ${datum(f.paid_at)}` : f.status === 'open' && f.due_date ? `${teLaat ? 'was ' : ''}uiterlijk ${datum(f.due_date)}` : ''}
                        </p>
                      </td>
                      <td className="px-3 py-2 text-right">
                        <button
                          type="button"
                          onClick={() => void downloadPdf(f)}
                          disabled={pdfBezig === f.id}
                          aria-label={`PDF van factuur ${f.invoice_number}`}
                          className="inline-flex h-8 w-8 items-center justify-center rounded-lg text-slate-400 hover:bg-slate-50 hover:text-slate-700 disabled:opacity-50"
                        >
                          <ArrowDownTrayIcon className="h-4 w-4" />
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            {d.facturen.length > 8 && (
              <button type="button" onClick={() => setAlleFacturen(a => !a)} className="w-full border-t border-slate-100 py-2 text-xs font-medium text-brand-purple hover:bg-slate-50">
                {alleFacturen ? 'Minder tonen' : `Alle ${d.facturen.length} facturen tonen`}
              </button>
            )}
          </div>
        )}
      </section>

      <section>
        <Kop rechts={<Link href="/admin/reclamaties" className="text-xs font-medium text-brand-purple hover:underline">Reclamaties</Link>}>Reclamaties</Kop>
        {d.reclamaties.length === 0 ? (
          <p className="text-sm text-slate-500">Geen reclamaties.</p>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
            {d.reclamaties.slice(0, 10).map(r => {
              const [label, kleur] = RECLAMATIE_STATUS[r.status] ?? [r.status, 'bg-slate-100 text-slate-600'];
              return (
                <li key={r.id} className="px-3 py-2">
                  <div className="flex items-start justify-between gap-2">
                    <p className="text-sm text-slate-900">
                      {r.leads?.naam_klant ?? 'Lead'}
                      {r.leads?.plaatsnaam && <span className="text-slate-500"> · {r.leads.plaatsnaam}</span>}
                    </p>
                    <span className={`shrink-0 rounded-full px-2 py-0.5 text-[10px] font-semibold ${kleur}`}>{label}</span>
                  </div>
                  <p className="text-xs text-slate-500">{reclamationReasonLabel(r.reason)} · {datum(r.created_at)}</p>
                </li>
              );
            })}
          </ul>
        )}
      </section>

      <section>
        <Kop rechts={<Link href="/admin/terugwinnen" className="text-xs font-medium text-brand-purple hover:underline">Klanten terugwinnen</Link>}>Contactlog</Kop>
        {d.opvolging.length === 0 ? (
          <p className="text-sm text-slate-500">Nog geen contact vastgelegd.</p>
        ) : (
          <ul className="divide-y divide-slate-100 rounded-xl border border-slate-200 bg-white">
            {d.opvolging.map(o => (
              <li key={o.id} className="px-3 py-2">
                <p className="text-sm font-medium text-slate-900">
                  {OPVOLG_STATUS[o.status] ?? o.status}
                  {o.terugbellen_op && <span className="font-normal text-slate-500"> · terugbellen {datum(o.terugbellen_op)}</span>}
                </p>
                {o.notitie && <p className="whitespace-pre-wrap text-xs text-slate-600">{o.notitie}</p>}
                <p className="text-[11px] text-slate-400">{datumTijd(o.created_at)}{o.admin_naam && ` · ${o.admin_naam}`}</p>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  );
}
