'use client';

import { useEffect, useState } from 'react';
import { EnvelopeOpenIcon } from '@heroicons/react/24/outline';
import { adminFetch } from '@/lib/adminAuth';
import { useAdmin } from '../adminContext';
import { useAdminConfirm } from '@/components/admin/ui/AdminConfirmProvider';

/**
 * Leadbevestiging in de klantkaart (proef). Staat hij aan, dan krijgt de
 * aanvrager van elke lead voor deze klant een mail: wie hem gaat bellen,
 * klopt zijn nummer en wanneer komt het hem uit. Alleen superadmin en admin
 * schakelen; accountmanagers zien de stand.
 *
 * `aan` is undefined zolang migratie 208 niet is toegepast: dan valt er nog
 * niets te schakelen.
 */
export default function LeadbevestigingBlok({
  customerId,
  klantNaam,
  aan,
  onGewijzigd,
}: {
  customerId: string;
  klantNaam: string;
  aan: boolean | undefined;
  onGewijzigd: () => void | Promise<void>;
}) {
  const { user } = useAdmin();
  const { confirm } = useAdminConfirm();
  const magWijzigen = user.role === 'superadmin' || user.role === 'admin';
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState<string | null>(null);
  const [lokaal, setLokaal] = useState<boolean | null>(null);
  useEffect(() => { setLokaal(null); }, [aan, customerId]);

  if (aan === undefined) return null;
  const huidig = lokaal ?? aan;

  const wissel = async () => {
    if (bezig) return;
    const nieuw = !huidig;
    const zeker = await confirm({
      title: nieuw ? `Leadbevestiging voor ${klantNaam} aanzetten?` : 'Leadbevestiging uitzetten?',
      message: nieuw
        ? `Aanvragers van nieuwe leads voor deze klant krijgen binnen een paar minuten een mail van WarmeLeads (tussen 8 en 21 uur): "${klantNaam} neemt contact met je op", met de vraag of hun nummer klopt en wanneer bellen uitkomt. De klantnaam staat precies zo in de mail, dus controleer de schrijfwijze. Een ander nummer komt direct op de lead, een gekozen moment in de terugbellijst van de klant.`
        : 'Nieuwe leads voor deze klant krijgen geen bevestigingsmail meer. Antwoorden op al verstuurde mails blijven gewoon binnenkomen.',
      confirmLabel: nieuw ? 'Aanzetten' : 'Uitzetten',
      destructive: !nieuw,
    });
    if (!zeker) return;
    setBezig(true);
    setFout(null);
    try {
      const res = await adminFetch('/api/admin/customers', { method: 'PUT', body: JSON.stringify({ id: customerId, leadbevestiging: nieuw }) });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        setFout(d.error || 'Opslaan mislukt');
        return;
      }
      setLokaal(nieuw);
      await onGewijzigd();
    } catch {
      setFout('Netwerkfout bij opslaan');
    } finally {
      setBezig(false);
    }
  };

  return (
    <div className={`rounded-lg border p-4 ${huidig ? 'border-emerald-200 bg-emerald-50/40' : 'border-slate-100 bg-slate-50/70'}`}>
      <div className="flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2.5">
          <span className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-lg ${huidig ? 'bg-emerald-500 text-white' : 'bg-slate-200 text-slate-500'}`}>
            <EnvelopeOpenIcon className="h-4 w-4" />
          </span>
          <div className="min-w-0">
            <p className="text-sm font-semibold text-slate-700">Leadbevestiging <span className="ml-1 rounded bg-amber-100 px-1.5 py-0.5 text-[10px] font-semibold uppercase text-amber-700">proef</span></p>
            <p className="text-[11px] text-slate-400">
              {huidig ? 'Aan: aanvragers bevestigen zelf hun nummer en kiezen een belmoment' : 'Uit: aanvragers krijgen geen bevestigingsmail'}
            </p>
          </div>
        </div>
        {magWijzigen ? (
          <button
            type="button"
            role="switch"
            aria-checked={huidig}
            aria-label={huidig ? 'Leadbevestiging uitzetten' : 'Leadbevestiging aanzetten'}
            onClick={() => void wissel()}
            disabled={bezig}
            className={`relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors duration-200 focus:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500 focus-visible:ring-offset-2 disabled:cursor-wait disabled:opacity-60 ${huidig ? 'bg-emerald-500' : 'bg-slate-300'}`}
          >
            <span className={`inline-block h-5 w-5 rounded-full bg-white shadow transition-transform duration-200 ${huidig ? 'translate-x-[22px]' : 'translate-x-0.5'}`} />
          </button>
        ) : (
          <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${huidig ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-500'}`}>{huidig ? 'Aan' : 'Uit'}</span>
        )}
      </div>
      {fout && <p className="mt-2 text-xs text-red-600">{fout}</p>}
    </div>
  );
}
