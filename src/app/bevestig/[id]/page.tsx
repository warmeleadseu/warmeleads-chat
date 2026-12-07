import { Suspense } from 'react';
import BevestigClient from './BevestigClient';

export const dynamic = 'force-dynamic';
export const metadata = { title: 'Je aanvraag · WarmeLeads', robots: { index: false, follow: false } };

export default async function BevestigPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <Suspense fallback={<div className="p-8 text-center text-sm text-slate-400">Laden...</div>}>
      <BevestigClient id={id} />
    </Suspense>
  );
}
