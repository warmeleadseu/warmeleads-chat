'use client';

import { useState } from 'react';
import { SheetModal } from '../_ui';
import { useAfspraakResultaten, type VraagLead } from './context';

/** Na de status "afspraak": één vraag, wanneer is de afspraak? */
export default function AfspraakDatumVraag({ lead, klant, onKlaar }: { lead: VraagLead; klant: string; onKlaar: () => void }) {
  const { opslaan, perLead } = useAfspraakResultaten();
  const [datum, setDatum] = useState(perLead.get(lead.lead_id)?.afspraak_op ?? '');
  const [bezig, setBezig] = useState(false);
  const [fout, setFout] = useState<string | null>(null);

  const bewaar = async () => {
    if (!datum) { setFout('Kies een datum'); return; }
    setBezig(true);
    const f = await opslaan(lead.lead_id, { afspraak_op: datum });
    setBezig(false);
    if (f) setFout(f);
    else onKlaar();
  };

  return (
    <SheetModal
      open
      onClose={onKlaar}
      size="sm"
      title="Wanneer is de afspraak?"
      description={`${lead.naam}${klant ? ` · afspraak voor ${klant}` : ''}`}
      footer={
        <div className="flex gap-2">
          <button type="button" onClick={onKlaar} className="flex-1 rounded-lg border border-slate-200 px-4 py-2.5 text-sm font-medium text-slate-600 hover:bg-slate-50">
            Later
          </button>
          <button type="button" onClick={bewaar} disabled={bezig} className="flex-1 rounded-lg bg-indigo-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-indigo-700 disabled:opacity-50">
            {bezig ? 'Opslaan…' : 'Opslaan'}
          </button>
        </div>
      }
    >
      <label className="mb-1.5 block text-xs font-medium text-slate-500" htmlFor="afspraak-datum">Datum van de afspraak</label>
      <input
        id="afspraak-datum"
        type="date"
        value={datum}
        onChange={(e) => { setDatum(e.target.value); setFout(null); }}
        className="w-full rounded-lg border border-slate-200 px-3 py-2.5 text-sm text-slate-700 outline-none focus:border-indigo-400"
      />
      <p className="mt-2 text-xs text-slate-400">Na de afspraak vul je bij de lead in of hij is doorgegaan, geannuleerd of verplaatst.</p>
      {fout && <p className="mt-2 text-sm text-red-600">{fout}</p>}
    </SheetModal>
  );
}
