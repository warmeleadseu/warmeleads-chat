'use client';

import { useState, useEffect, useCallback, useMemo, useRef } from 'react';
import { createPortal } from 'react-dom';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { usePortal, isDemoPortalExperience } from './portalContext';
import { portalFetch } from '@/lib/portalAuth';
import { portalBtwRate } from '@/lib/invoiceVat';
import { motion, AnimatePresence } from 'framer-motion';
import {
  MagnifyingGlassIcon,
  FunnelIcon,
  ArrowDownTrayIcon,
  XMarkIcon,
  ChevronLeftIcon,
  ChevronRightIcon,
  PhoneIcon,
  EnvelopeIcon,
  MapPinIcon,
  CalendarDaysIcon,
  UserGroupIcon,
  ArrowTrendingUpIcon,
  CheckCircleIcon,
  SparklesIcon,
  ChevronUpDownIcon,
  InboxIcon,
  ClipboardDocumentIcon,
  ChartBarIcon,
  Cog6ToothIcon,
  BellIcon,
  BellSlashIcon,
  StarIcon,
  HandThumbUpIcon,
  HandThumbDownIcon,
  ShoppingCartIcon,
  DevicePhoneMobileIcon,
  ExclamationTriangleIcon,
  CreditCardIcon,
  ClipboardDocumentCheckIcon,
  FlagIcon,
  ChevronDownIcon,
  BoltIcon,
  ClockIcon,
  InformationCircleIcon,
} from '@heroicons/react/24/outline';
import { usePushNotifications, type PushState } from './usePushNotifications';
import ExportWizard, { type ExportFilters, type ExportSelection } from './ExportWizard';
import {
  LeadSelectionBar,
  SelectAllLeadsBanner,
  useCrmBackfillReady,
  useLeadCrmBackfill,
} from './LeadCrmBackfill';
import { PERMISSIONS } from '@/lib/portalPermissions';
import { PageHeader, useToast, ChoicePill } from './_ui';
import { STATUS_COLORS, STATUS_OPTIONS } from './_constants/leadStatus';
import { PROVINCES_NL, PROVINCES_BE } from '@/data/provinces';
import { DISTANCE_PRESETS_KM, parsePostcodeArea } from '@/lib/portalLeadGeoFilters';
import {
  daysAgoAmsterdam,
  formatRelativeLeadDate,
  mapsUrlForLead,
  todayAmsterdam,
} from '@/lib/portalLeadDates';
import { LEAD_STATUS_LABELS } from '@/lib/leadStatuses';
import { getBatchProgressView, isCappedDeliveryModel } from '@/lib/batchDeliveryModel';
import {
  collectPortalBatchesAwaitingPayment,
  pickPortalProgressBatch,
} from '@/lib/portalBatches';
import { PortalPendingBatchesCard } from './_components/PortalPendingBatchesCard';
import { BevestigingBadges, BevestigingBlok } from './_components/LeadBevestiging';
import Belronde, { type BelrondeSoort } from './_components/Belronde';
import type { Bevestiging } from '@/lib/leadbevestiging';
import LeadAppointmentSchedulePrompt from './_components/LeadAppointmentSchedulePrompt';
import { useTerugbellen, LEAD_STATUS_EVENT, OPEN_LEAD_EVENT, type LeadStatusEvent } from './_terugbellen/context';
import TerugbelLijst from './_terugbellen/TerugbelLijst';
import GeenGehoorVraag from './_terugbellen/GeenGehoorVraag';
import { momentLabel } from '@/lib/terugbellen';
import BookAppointmentModal from './agenda/BookAppointmentModal';
import { leadRowToAppointmentPrefill } from '@/lib/leadAppointmentPrefill';
import { RECLAMATION_REASONS, RECLAMATION_STATUS_MAP, reclamationReasonLabel } from './_constants/reclamaties';
import {
  SITUATIES,
  POGINGEN,
  TIPS_BUITEN_VOORWAARDEN,
  MIN_TOELICHTING_BUITEN_VOORWAARDEN,
  genoegPogingen,
  kanIndienen,
  maakToelichting,
  vindSituatie,
  type Pogingen,
} from '@/lib/reclamatieSituaties';
import { ReclamatieUitkomst } from './_components/ReclamatieUitkomst';
import { useAfspraakResultaten } from './_afspraakresultaten/context';
import { AfspraakResultatenKaart } from './_afspraakresultaten/AfspraakLijst';
import ResultaatBediening from './_afspraakresultaten/ResultaatBediening';
import { nlMoment } from '@/lib/afspraakResultaten';

function WhatsAppIcon({ className }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 24 24" fill="currentColor">
      <path d="M17.472 14.382c-.297-.149-1.758-.867-2.03-.967-.273-.099-.471-.148-.67.15-.197.297-.767.966-.94 1.164-.173.199-.347.223-.644.075-.297-.15-1.255-.463-2.39-1.475-.883-.788-1.48-1.761-1.653-2.059-.173-.297-.018-.458.13-.606.134-.133.298-.347.446-.52.149-.174.198-.298.298-.497.099-.198.05-.371-.025-.52-.075-.149-.669-1.612-.916-2.207-.242-.579-.487-.5-.669-.51-.173-.008-.371-.01-.57-.01-.198 0-.52.074-.792.372-.272.297-1.04 1.016-1.04 2.479 0 1.462 1.065 2.875 1.213 3.074.149.198 2.096 3.2 5.077 4.487.709.306 1.262.489 1.694.625.712.227 1.36.195 1.871.118.571-.085 1.758-.719 2.006-1.413.248-.694.248-1.289.173-1.413-.074-.124-.272-.198-.57-.347m-5.421 7.403h-.004a9.87 9.87 0 01-5.031-1.378l-.361-.214-3.741.982.998-3.648-.235-.374a9.86 9.86 0 01-1.51-5.26c.001-5.45 4.436-9.884 9.888-9.884 2.64 0 5.122 1.03 6.988 2.898a9.825 9.825 0 012.893 6.994c-.003 5.45-4.437 9.884-9.885 9.884m8.413-18.297A11.815 11.815 0 0012.05 0C5.495 0 .16 5.335.157 11.892c0 2.096.547 4.142 1.588 5.945L.057 24l6.305-1.654a11.882 11.882 0 005.683 1.448h.005c6.554 0 11.89-5.335 11.893-11.893a11.821 11.821 0 00-3.48-8.413z" />
    </svg>
  );
}

function whatsappUrl(phone: string) {
  const digits = phone.replace(/\D/g, '');
  const intl = digits.startsWith('0') ? '31' + digits.slice(1) : digits;
  return `https://wa.me/${intl}`;
}

interface BranchField { key: string; label: string; field_type: string; options: string[]; is_required: boolean; sort_order: number; }
interface BranchConfig { slug: string; name: string; color: string; branch_fields: BranchField[]; }

const BRANCH_COLOR_MAP: Record<string, { light: string; text: string; dot: string }> = {
  emerald: { light: 'bg-emerald-50', text: 'text-emerald-600', dot: 'bg-emerald-500' },
  sky: { light: 'bg-sky-50', text: 'text-sky-600', dot: 'bg-sky-500' },
  amber: { light: 'bg-amber-50', text: 'text-amber-600', dot: 'bg-amber-500' },
  purple: { light: 'bg-purple-50', text: 'text-purple-600', dot: 'bg-purple-500' },
  rose: { light: 'bg-rose-50', text: 'text-rose-600', dot: 'bg-rose-500' },
  cyan: { light: 'bg-cyan-50', text: 'text-cyan-600', dot: 'bg-cyan-500' },
  lime: { light: 'bg-lime-50', text: 'text-lime-600', dot: 'bg-lime-500' },
  indigo: { light: 'bg-indigo-50', text: 'text-indigo-600', dot: 'bg-indigo-500' },
  teal: { light: 'bg-teal-50', text: 'text-teal-600', dot: 'bg-teal-500' },
  slate: { light: 'bg-slate-50', text: 'text-slate-600', dot: 'bg-slate-400' },
};

interface Lead {
  id: string;
  branch: string;
  naam_klant: string;
  email: string;
  telefoonnummer: string;
  postcode: string;
  huisnummer: string;
  plaatsnaam: string;
  provincie: string;
  status: string;
  notities: string;
  wervingsdatum: string;
  received_at?: string;
  created_at: string;
  bron: string;
  distance_km?: number | null;
  custom_fields?: Record<string, string>;
  reclamation_status?: string | null;
  reclamation_reason?: string | null;
  bevestiging?: Bevestiging | null;
  [key: string]: unknown;
}

interface Stats {
  totalLeads: number;
  newThisWeek: number;
  contacted: number;
  sold: number;
  bulkLeads?: number;
  statusBreakdown?: Record<string, number>;
  /** Globale telling per branche — voedt de pill-tabs en is niet scoped. */
  branchBreakdown?: Record<string, number>;
  /** Globale "laatst binnengekomen lead" per branche — voor default-tab keuze. */
  branchLastLeadAt?: Record<string, string>;
  /** True when API capped rows for DB safety; totals may be approximate. */
  partial?: boolean;
  maxPaginateRows?: number;
  maxLeadDetailRows?: number;
}

interface Batch {
  id: string;
  branch?: string | null;
  branch_name?: string | null;
  batch_size: number;
  leads_delivered: number;
  leads_per_day?: number | null;
  is_paid?: boolean | null;
  status?: string | null;
  total_price?: number | null;
  /** Aanwezig wanneer batch uit appointment_batches komt (parallel aan leads). */
  batch_product?: 'leads' | 'appointments';
  batch_kind?: string | null;
  delivery_model?: string | null;
  /** Levering volgens een vaste planning (alleen door WarmeLeads in te stellen). */
  planning?: { actief: true; dicht: boolean; volgende_wissel: string | null } | null;
}

function planningMoment(iso: string): string {
  const d = new Date(iso);
  const dag = d.toLocaleDateString('nl-NL', { timeZone: 'Europe/Amsterdam', weekday: 'long', day: 'numeric', month: 'long' });
  const tijd = d.toLocaleTimeString('nl-NL', { timeZone: 'Europe/Amsterdam', hour: '2-digit', minute: '2-digit' });
  return `${dag} om ${tijd}`;
}

/** Melding bij een batch die volgens een vaste planning levert. */
function PlanningMelding({ planning }: { planning: Batch['planning'] }) {
  if (!planning) return null;
  return (
    <div className={`mt-2 rounded-lg border px-3 py-2 text-xs ${planning.dicht ? 'border-amber-200 bg-amber-50 text-amber-800' : 'border-slate-200 bg-slate-50 text-slate-600'}`}>
      <p className="font-semibold">Levering volgens planning</p>
      <p>
        {planning.dicht
          ? (planning.volgende_wissel
              ? `Je batch staat volgens de afgesproken planning even stil. De levering hervat op ${planningMoment(planning.volgende_wissel)}.`
              : 'Je batch staat volgens de afgesproken planning even stil en hervat binnenkort.')
          : (planning.volgende_wissel
              ? `Je leads komen binnen volgens de afgesproken planning. Volgende pauze: ${planningMoment(planning.volgende_wissel)}.`
              : 'Je leads komen binnen volgens de afgesproken planning.')}
      </p>
    </div>
  );
}

function StatsSkeleton() {
  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
      {[...Array(4)].map((_, i) => (
        <div key={i} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <div className="h-8 w-8 animate-pulse rounded-lg bg-slate-100" />
          <div className="mt-3 h-7 w-16 animate-pulse rounded bg-slate-100" />
          <div className="mt-1.5 h-3 w-24 animate-pulse rounded bg-slate-50" />
        </div>
      ))}
    </div>
  );
}

function TableSkeleton() {
  return (
    <>
      <div className="hidden overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm md:block">
        <table className="w-full">
          <thead>
            <tr className="border-b border-slate-100 bg-slate-50/50">
              {['Naam', 'Plaats', 'Afstand', 'Branche', 'Status', 'Datum', 'Contact'].map(h => (
                <th key={h} className="px-4 py-3 text-left text-xs font-medium text-slate-400">{h}</th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-slate-100">
            {[...Array(5)].map((_, i) => (
              <tr key={i}>
                <td className="px-4 py-3"><div className="space-y-1"><div className="h-4 w-28 animate-pulse rounded bg-slate-100" /><div className="h-3 w-20 animate-pulse rounded bg-slate-50" /></div></td>
                <td className="px-4 py-3"><div className="h-4 w-20 animate-pulse rounded bg-slate-100" /></td>
                <td className="px-4 py-3"><div className="h-4 w-14 animate-pulse rounded bg-slate-100" /></td>
                <td className="px-4 py-3"><div className="h-5 w-20 animate-pulse rounded-full bg-slate-100" /></td>
                <td className="px-4 py-3"><div className="h-5 w-24 animate-pulse rounded-full bg-slate-100" /></td>
                <td className="px-4 py-3"><div className="h-4 w-24 animate-pulse rounded bg-slate-100" /></td>
                <td className="px-4 py-3"><div className="flex gap-1.5"><div className="h-7 w-7 animate-pulse rounded-lg bg-slate-100" /><div className="h-7 w-7 animate-pulse rounded-lg bg-slate-100" /><div className="h-7 w-7 animate-pulse rounded-lg bg-slate-100" /></div></td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="space-y-3 md:hidden">
        {[...Array(3)].map((_, i) => (
          <div key={i} className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
            <div className="mb-3 flex items-start justify-between">
              <div className="space-y-1.5">
                <div className="h-4 w-32 animate-pulse rounded bg-slate-100" />
                <div className="h-3 w-24 animate-pulse rounded bg-slate-50" />
              </div>
              <div className="h-5 w-16 animate-pulse rounded-full bg-slate-100" />
            </div>
            <div className="mb-3 flex items-center gap-2">
              <div className="h-5 w-20 animate-pulse rounded-full bg-slate-100" />
              <div className="h-3 w-24 animate-pulse rounded bg-slate-50" />
            </div>
            <div className="flex gap-2">
              <div className="h-9 flex-1 animate-pulse rounded-lg bg-slate-100" />
              <div className="h-9 flex-1 animate-pulse rounded-lg bg-slate-100" />
              <div className="h-9 flex-1 animate-pulse rounded-lg bg-slate-100" />
            </div>
          </div>
        ))}
      </div>
    </>
  );
}

function formatDistance(km: number | null | undefined): string {
  if (km == null || km < 0) return '';
  if (km === 0) return '0 km';
  return km < 10
    ? `${km.toLocaleString('nl-NL', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} km`
    : `${Math.round(km)} km`;
}

function formatDistanceLabel(km: number | null | undefined): string {
  const d = formatDistance(km);
  return d || 'Onbekend';
}

function formatDate(d: string) {
  if (!d) return '-';
  return new Date(d).toLocaleDateString('nl-NL', { day: 'numeric', month: 'short', year: 'numeric' });
}

function formatLeadDateCell(iso: string | null | undefined): { relative: string; absolute: string } {
  const absolute = iso ? formatDate(iso) : '-';
  return { relative: formatRelativeLeadDate(iso), absolute };
}

function formatDateLong(d: string) {
  if (!d) return '-';
  return new Date(d).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' });
}

function formatCurrencyEUR(amount: number) {
  return new Intl.NumberFormat('nl-NL', {
    style: 'currency',
    currency: 'EUR',
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(amount);
}

function assigneeSelectOptions(
  team: { id: string; name: string }[],
  currentId: string | null | undefined,
  currentName?: string | null,
) {
  if (!currentId || team.some((m) => m.id === currentId)) return team;
  return [{ id: currentId, name: currentName || 'Onbekend teamlid' }, ...team];
}


function ReclamationListBadge({ status, reason }: { status: string; reason?: string | null }) {
  const st = RECLAMATION_STATUS_MAP[status] || RECLAMATION_STATUS_MAP.pending;
  const reasonLabel = reason
    ? (RECLAMATION_REASONS.find(r => r.value === reason)?.label ?? reason)
    : null;
  return (
    <span
      className={`inline-flex max-w-full shrink-0 items-center gap-1 rounded-full px-2 py-0.5 text-[10px] font-semibold ${st.cls}`}
      title={reasonLabel ? `${st.label} — ${reasonLabel}` : st.label}
    >
      <FlagIcon className="h-3 w-3 shrink-0 opacity-90" />
      <span className="truncate">Reclamatie · {st.label}</span>
    </span>
  );
}

export default function PortalPage() {
  const { customer, isOwner, hasPermission, portalUser } = usePortal();
  const showDemoPortal = isDemoPortalExperience(customer);
  const canExport = isOwner || hasPermission(PERMISSIONS.LEADS_EXPORT);
  const canEditStatus = isOwner || hasPermission(PERMISSIONS.LEADS_EDIT);
  const canAssign =
    isOwner
    || hasPermission(PERMISSIONS.LEADS_ASSIGN)
    || hasPermission(PERMISSIONS.LEADS_VIEW_ALL);
  const canFilterAssignee = canAssign;
  const canScheduleAppointments = hasPermission(PERMISSIONS.APPOINTMENTS_EDIT);
  const canViewAllAppointments = hasPermission(PERMISSIONS.APPOINTMENTS_VIEW_ALL);
  const searchParams = useSearchParams();
  const { crmLabel, crmReady } = useCrmBackfillReady(isOwner);

  const [stats, setStats] = useState<Stats>({ totalLeads: 0, newThisWeek: 0, contacted: 0, sold: 0 });
  const [statsLoading, setStatsLoading] = useState(true);
  const [batches, setBatches] = useState<{
    active: Batch[];
    pending_payment: Batch[];
    completed: Batch[];
  }>({ active: [], pending_payment: [], completed: [] });
  const [batchesLoading, setBatchesLoading] = useState(true);
  const [leads, setLeads] = useState<Lead[]>([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  // Aantal leads per pagina; keuze blijft bewaard per browser.
  const [pageSize, setPageSize] = useState<number>(() => {
    if (typeof window === 'undefined') return 25;
    const stored = parseInt(window.localStorage.getItem('portalLeadsPageSize') || '', 10);
    return [25, 50, 100, 200].includes(stored) ? stored : 25;
  });
  const [loading, setLoading] = useState(true);
  const [branchConfigs, setBranchConfigs] = useState<BranchConfig[]>([]);

  const [search, setSearch] = useState('');
  const [debouncedSearch, setDebouncedSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  // Pill-tab "Alle branches" of een specifieke branch-slug. Vervangt het
  // oude `branchFilter`-dropdown. Init uit URL `?branch=` zodat refresh +
  // delen van een link werken; default wordt later eventueel bijgewerkt
  // naar de branche met de meest recente lead (via stats-response).
  const [activeBranchTab, setActiveBranchTab] = useState<string>(() => {
    if (typeof window === 'undefined') return 'all';
    const param = new URLSearchParams(window.location.search).get('branch');
    if (!param) return 'all';
    if (param === 'all') return 'all';
    if (customer.branches.includes(param)) return param;
    return 'all';
  });
  // Eenmalige default-keuze nadat stats binnen zijn (bij multi-branche +
  // geen URL-param): kies de branche met de laatste lead.
  const branchDefaultAppliedRef = useRef(false);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [sort, setSort] = useState('received_at');
  const [order, setOrder] = useState<'asc' | 'desc'>('desc');
  const [leadSource, setLeadSource] = useState<'all' | 'fresh' | 'bulk'>('all');
  const [assignedToFilter, setAssignedToFilter] = useState('all');
  const [selectedProvinces, setSelectedProvinces] = useState<string[]>([]);
  const [plaatsFilter, setPlaatsFilter] = useState('');
  const [debouncedPlaats, setDebouncedPlaats] = useState('');
  const [postcodeArea, setPostcodeArea] = useState('');
  const [debouncedPostcodeArea, setDebouncedPostcodeArea] = useState('');
  const [maxDistanceKm, setMaxDistanceKm] = useState<number | null>(null);
  const [distanceOriginPlace, setDistanceOriginPlace] = useState('');
  const [debouncedDistanceOriginPlace, setDebouncedDistanceOriginPlace] = useState('');
  const [distanceOriginProvinces, setDistanceOriginProvinces] = useState<string[]>([]);
  const [distanceOriginLabel, setDistanceOriginLabel] = useState<string | null>(null);
  const [bulkCount, setBulkCount] = useState(0);
  const [leadsScopePartial, setLeadsScopePartial] = useState(false);
  const [leadsScopeMaxRows, setLeadsScopeMaxRows] = useState<number | null>(null);

  const [selectedLead, setSelectedLead] = useState<Lead | null>(null);
  const [schedulePromptLead, setSchedulePromptLead] = useState<Lead | null>(null);
  const terugbel = useTerugbellen();
  const afspraakResultaten = useAfspraakResultaten();
  /* Bij een afspraakpartner (afspraakresultaten aan) vragen we de afspraakdatum in plaats van de agenda. */
  const { doetMee: afspraakDoetMee, vraagDatum: vraagAfspraakDatum } = afspraakResultaten;
  /* De agent kiest: alleen de datum, of (als hij mag inplannen) de afspraak in de agenda. */
  const naAfspraak = useCallback((l: Lead) => {
    if (afspraakDoetMee(l.branch)) {
      vraagAfspraakDatum({
        lead_id: l.id,
        naam: l.naam_klant,
        branch: l.branch,
        naarAgenda: canScheduleAppointments ? () => { setSchedulePromptLead(l); setShowBookFromLead(true); } : undefined,
      });
    } else setSchedulePromptLead(l);
  }, [afspraakDoetMee, vraagAfspraakDatum, canScheduleAppointments]);
  const [geenGehoorLead, setGeenGehoorLead] = useState<Lead | null>(null);
  const [belronde, setBelronde] = useState<BelrondeSoort | null>(null);
  /* Zonder de terugbelfunctie staat de status niet in de keuzelijsten. */
  const statusOpties = (huidig?: string) =>
    STATUS_OPTIONS.filter((o) => o.value !== 'all' && (o.value !== 'terugbellen' || terugbel.aan || huidig === 'terugbellen'));
  const [showBookFromLead, setShowBookFromLead] = useState(false);
  const [agendaTeam, setAgendaTeam] = useState<{ id: string; name: string; role: string }[]>([]);
  const [assignTeam, setAssignTeam] = useState<{ id: string; name: string; role: string }[]>([]);
  const [assigning, setAssigning] = useState(false);
  const [statusUpdating, setStatusUpdating] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [showExportWizard, setShowExportWizard] = useState(false);
  const [exportSelection, setExportSelection] = useState<ExportSelection | null>(null);
  const [exportCount, setExportCount] = useState(0);
  const [emailNotifications, setEmailNotifications] = useState(false);
  const [notificationFrequency, setNotificationFrequency] = useState('instant');

  const [payingBatch, setPayingBatch] = useState<string | null>(null);
  const toast = useToast();
  const showToast = useCallback((msg: string, type: 'success' | 'error' | 'info' = 'success') => {
    toast.show(msg, type);
  }, [toast]);

  const {
    selectedIds,
    selectAllFiltered,
    syncing: crmBackfillSyncing,
    isLeadSelected,
    toggleLead,
    togglePage,
    selectAllMatching,
    clearSelection,
    runBackfill,
  } = useLeadCrmBackfill(showToast);

  const [showWelcome, setShowWelcome] = useState(false);
  const [welcomeOffer, setWelcomeOffer] = useState<{ active: boolean; expiresAt: string | null }>({ active: false, expiresAt: null });
  const [welcomeDismissed, setWelcomeDismissed] = useState(false);
  const [showOverviewPanel, setShowOverviewPanel] = useState(false);

  useEffect(() => {
    if (searchParams.get('welcome') === 'true') {
      setShowWelcome(true);
      window.history.replaceState({}, '', '/portal');
    }

    const paidParam = searchParams.get('paid');
    if (!paidParam) return;

    // Toon niet blind "gelukt": verifieer dat de batch daadwerkelijk betaald/actief
    // is (de Mollie-webhook zet dit). We pollen kort; blijft het hangen, dan tonen we
    // een neutrale "wordt verwerkt"-melding i.p.v. een valse succesmelding.
    window.history.replaceState({}, '', '/portal');
    let cancelled = false;
    showToast('Betaling wordt geverifieerd…');

    (async () => {
      for (let attempt = 0; attempt < 10 && !cancelled; attempt++) {
        try {
          const res = await portalFetch('/api/portal/batches');
          if (res.ok) {
            const data = await res.json();
            const settled = [...(data.active || []), ...(data.completed || [])] as { id: string }[];
            const pending = (data.pending_payment || []) as { id: string }[];
            if (settled.some((b) => b.id === paidParam)) {
              if (!cancelled) showToast('Betaling verwerkt! Je batch is nu actief.');
              return;
            }
            // Niet meer pending én niet actief kan duiden op annulering/mislukking.
            if (attempt > 2 && !pending.some((b) => b.id === paidParam)) {
              if (!cancelled) showToast('We konden de betaling nog niet bevestigen. Controleer je batches of probeer opnieuw.', 'error');
              return;
            }
          }
        } catch { /* blijf proberen */ }
        await new Promise((r) => setTimeout(r, 3000));
      }
      if (!cancelled) {
        showToast('Je betaling wordt nog verwerkt. Dit kan even duren — ververs de pagina zo nog eens.');
      }
    })();

    return () => { cancelled = true; };
  }, [searchParams, showToast]);

  useEffect(() => {
    portalFetch('/api/portal/welcome-offer')
      .then(r => r.ok ? r.json() : null)
      .then(data => {
        if (data) setWelcomeOffer({ active: data.active, expiresAt: data.expires_at });
      })
      .catch(() => {});
  }, []);

  const pageLeadIds = useMemo(() => leads.map((l) => l.id), [leads]);
  const allPageSelected =
    pageLeadIds.length > 0 && pageLeadIds.every((id) => isLeadSelected(id));
  const somePageSelected = pageLeadIds.some((id) => isLeadSelected(id));
  const selectedCount = selectAllFiltered ? total : selectedIds.size;
  const showSelectAllBanner =
    allPageSelected && total > pageLeadIds.length && pageLeadIds.length > 0;

  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 350);
    return () => clearTimeout(t);
  }, [search]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedPlaats(plaatsFilter.trim()), 350);
    return () => clearTimeout(t);
  }, [plaatsFilter]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedPostcodeArea(postcodeArea.trim()), 350);
    return () => clearTimeout(t);
  }, [postcodeArea]);

  useEffect(() => {
    const t = setTimeout(() => setDebouncedDistanceOriginPlace(distanceOriginPlace.trim()), 350);
    return () => clearTimeout(t);
  }, [distanceOriginPlace]);

  useEffect(() => {
    clearSelection();
  }, [
    statusFilter,
    activeBranchTab,
    dateFrom,
    dateTo,
    leadSource,
    assignedToFilter,
    selectedProvinces,
    debouncedPlaats,
    debouncedPostcodeArea,
    maxDistanceKm,
    debouncedDistanceOriginPlace,
    distanceOriginProvinces,
    debouncedSearch,
    clearSelection,
  ]);

  const openExportWizard = useCallback((selection: ExportSelection | null, count: number) => {
    setExportSelection(selection);
    setExportCount(count);
    setShowExportWizard(true);
  }, []);

  const handleExportFromSelection = () => {
    if (selectAllFiltered) {
      openExportWizard(null, total);
      return;
    }
    openExportWizard({ mode: 'lead_ids', leadIds: [...selectedIds] }, selectedIds.size);
  };

  const showLeadSelection = !showDemoPortal && ((isOwner && crmReady) || canExport || canAssign || canEditStatus);
  const showBranchTabs = customer.branches.length > 1;
  const conversionRate = stats.totalLeads > 0
    ? Math.round((stats.sold / stats.totalLeads) * 100)
    : 0;

  // Voortgangskaart, openstaande betalingen en "laatste afgeronde batch"
  // moeten allemaal dezelfde branche-scope volgen als de actieve pill-tab.
  const scopedBatches = useMemo(() => {
    if (activeBranchTab === 'all') return batches;
    const filter = (b: Batch) => (b.branch ?? null) === activeBranchTab;
    return {
      active: batches.active.filter(filter),
      pending_payment: batches.pending_payment.filter(filter),
      completed: batches.completed.filter(filter),
    };
  }, [batches, activeBranchTab]);

  const unpaidBatches = useMemo(
    () => collectPortalBatchesAwaitingPayment(scopedBatches) as Batch[],
    [scopedBatches],
  );
  const hasUnpaidBatch = unpaidBatches.length > 0;
  const progressBatch = useMemo(
    () => pickPortalProgressBatch(scopedBatches) as Batch | null,
    [scopedBatches],
  );
  const progressBatchView = useMemo(() => {
    if (!progressBatch) return null;
    return getBatchProgressView({
      delivery_model: progressBatch.delivery_model,
      batch_kind: progressBatch.batch_kind,
      batch_size: Number(progressBatch.batch_size),
      leads_delivered: Number(progressBatch.leads_delivered),
    });
  }, [progressBatch]);
  const progressBatchPct = progressBatchView?.progressPercent ?? 0;
  const progressBatchShouldUpsell =
    !!progressBatch &&
    isCappedDeliveryModel(progressBatch.delivery_model, progressBatch.batch_kind) &&
    progressBatchPct >= 80;
  const latestHistoricalBatchId = useMemo(() => {
    if (scopedBatches.completed.length > 0 && typeof scopedBatches.completed[0].id === 'string') {
      return scopedBatches.completed[0].id;
    }
    return null;
  }, [scopedBatches.completed]);

  useEffect(() => {
    if (!showOverviewPanel) return;
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.body.style.overflow = previousOverflow;
    };
  }, [showOverviewPanel]);

  const fetchStats = useCallback(async (silent = false) => {
    if (!silent) setStatsLoading(true);
    try {
      const params = new URLSearchParams();
      if (activeBranchTab !== 'all') params.set('branch', activeBranchTab);
      const qs = params.toString();
      const res = await portalFetch(`/api/portal/stats${qs ? `?${qs}` : ''}`);
      if (res.ok) {
        const data = await res.json();
        setStats(data);
      } else if (!silent) {
        showToast('Statistieken konden niet geladen worden', 'error');
      }
    } catch {
      if (!silent) showToast('Statistieken konden niet geladen worden', 'error');
    } finally {
      if (!silent) setStatsLoading(false);
    }
  }, [activeBranchTab, showToast]);

  const fetchLeads = useCallback(async () => {
    setLoading(true);
    const params = new URLSearchParams();
    params.set('page', page.toString());
    params.set('limit', pageSize.toString());
    params.set('sort', sort);
    params.set('order', order);
    if (statusFilter !== 'all') params.set('status', statusFilter);
    if (activeBranchTab !== 'all') params.set('branch', activeBranchTab);
    if (debouncedSearch) params.set('search', debouncedSearch);
    if (dateFrom) params.set('from', dateFrom);
    if (dateTo) params.set('to', dateTo);
    if (leadSource !== 'all') params.set('lead_source', leadSource);
    if (canFilterAssignee && assignedToFilter !== 'all') {
      params.set('assigned_to', assignedToFilter);
    }
    if (selectedProvinces.length > 0) params.set('provincie', selectedProvinces.join(','));
    if (debouncedPlaats) params.set('plaats', debouncedPlaats);
    if (debouncedPostcodeArea) params.set('postcode_area', debouncedPostcodeArea);
    if (maxDistanceKm != null) params.set('max_distance_km', String(maxDistanceKm));
    if (debouncedDistanceOriginPlace) {
      params.set('distance_origin_place', debouncedDistanceOriginPlace);
    }
    if (distanceOriginProvinces.length > 0) {
      params.set('distance_origin_province', distanceOriginProvinces.join(','));
    }

    try {
      const res = await portalFetch(`/api/portal/leads?${params}`);
      const data = await res.json().catch(() => ({}));
      if (res.ok) {
        setLeads(data.leads || []);
        setTotal(data.total || 0);
        setTotalPages(data.totalPages || 1);
        if (data.bulkCount !== undefined) setBulkCount(data.bulkCount);
        const partial = !!data.partial;
        setLeadsScopePartial(partial);
        setLeadsScopeMaxRows(partial && typeof data.maxPaginateRows === 'number' ? data.maxPaginateRows : null);
        setDistanceOriginLabel(
          typeof data.distance_origin_label === 'string' ? data.distance_origin_label : null,
        );
      } else {
        setLeadsScopePartial(false);
        setLeadsScopeMaxRows(null);
        setDistanceOriginLabel(null);
        showToast(data.error || 'Leads konden niet geladen worden', 'error');
      }
    } catch {
      setLeadsScopePartial(false);
      setLeadsScopeMaxRows(null);
      setDistanceOriginLabel(null);
      showToast('Leads konden niet geladen worden', 'error');
    }
    setLoading(false);
  }, [
    page,
    pageSize,
    sort,
    order,
    statusFilter,
    activeBranchTab,
    debouncedSearch,
    dateFrom,
    dateTo,
    leadSource,
    assignedToFilter,
    canFilterAssignee,
    selectedProvinces,
    debouncedPlaats,
    debouncedPostcodeArea,
    maxDistanceKm,
    debouncedDistanceOriginPlace,
    distanceOriginProvinces,
    showToast,
  ]);

  const fetchBranches = useCallback(async () => {
    try {
      const res = await portalFetch('/api/portal/branches');
      if (res.ok) { const d = await res.json(); setBranchConfigs(d.branches || []); }
    } catch { /* non-critical */ }
  }, []);

  const fetchBatches = useCallback(async () => {
    setBatchesLoading(true);
    try {
      const res = await portalFetch('/api/portal/batches');
      if (res.ok) {
        const d = await res.json();
        setBatches({
          active: d.active || [],
          pending_payment: d.pending_payment || [],
          completed: d.completed || [],
        });
      } else {
        showToast('Batches konden niet geladen worden', 'error');
      }
    } catch {
      showToast('Batches konden niet geladen worden', 'error');
    }
    setBatchesLoading(false);
  }, [showToast]);

  const fetchNotifPrefs = useCallback(async () => {
    try {
      const res = await portalFetch('/api/portal/notifications');
      if (res.ok) {
        const d = await res.json();
        setEmailNotifications(d.email_notifications ?? false);
        setNotificationFrequency(d.notification_frequency ?? 'instant');
      }
    } catch { /* ignore */ }
  }, []);

  const saveNotifPrefs = useCallback(async (enabled: boolean, freq: string) => {
    setEmailNotifications(enabled);
    setNotificationFrequency(freq);
    try {
      await portalFetch('/api/portal/notifications', {
        method: 'PUT',
        body: JSON.stringify({ email_notifications: enabled, notification_frequency: freq }),
      });
      showToast(enabled ? 'E-mailnotificaties ingeschakeld' : 'E-mailnotificaties uitgeschakeld');
    } catch {
      showToast('Fout bij opslaan voorkeuren');
    }
  }, [showToast]);

  useEffect(() => { fetchStats(); }, [fetchStats]);
  useEffect(() => { fetchLeads(); }, [fetchLeads]);
  useEffect(() => { fetchBranches(); }, [fetchBranches]);
  useEffect(() => { fetchBatches(); }, [fetchBatches]);
  useEffect(() => { fetchNotifPrefs(); }, [fetchNotifPrefs]);

  // Eenmalige default: zodra de eerste stats binnen zijn voor een
  // multi-branche klant zonder URL-`?branch=`, springen we naar de branche
  // met de meest recente lead. Voorkomt dat een Zonnepanelen-customer
  // standaard naar Airco moet zoeken.
  useEffect(() => {
    if (branchDefaultAppliedRef.current) return;
    if (!showBranchTabs) return;
    if (!stats.branchLastLeadAt) return;
    branchDefaultAppliedRef.current = true;

    if (typeof window === 'undefined') return;
    const urlBranch = new URLSearchParams(window.location.search).get('branch');
    if (urlBranch) return;

    const candidates = customer.branches
      .map(slug => ({ slug, ts: stats.branchLastLeadAt?.[slug] || '' }))
      .filter(c => c.ts);
    if (candidates.length === 0) return;
    candidates.sort((a, b) => b.ts.localeCompare(a.ts));
    const target = candidates[0].slug;
    if (target !== activeBranchTab) {
      setActiveBranchTab(target);
    }
  }, [stats.branchLastLeadAt, showBranchTabs, customer.branches, activeBranchTab]);

  useEffect(() => {
    if (!schedulePromptLead && !showBookFromLead) return;
    portalFetch('/api/portal/team-list')
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (data?.members) {
          setAgendaTeam(
            data.members.map((m: { id: string; name: string; role: string }) => ({
              id: m.id,
              name: m.name,
              role: m.role,
            })),
          );
        }
      })
      .catch(() => {});
  }, [schedulePromptLead, showBookFromLead]);

  useEffect(() => {
    if (!canAssign) return;
    portalFetch('/api/portal/team-list')
      .then(r => (r.ok ? r.json() : null))
      .then(data => {
        if (data?.members) {
          setAssignTeam(
            data.members.map((m: { id: string; name: string; role: string }) => ({
              id: m.id,
              name: m.name,
              role: m.role,
            })),
          );
        }
      })
      .catch(() => {});
  }, [canAssign]);

  const branchMap = useMemo(() => {
    const m: Record<string, BranchConfig> = {};
    branchConfigs.forEach(b => { m[b.slug] = b; });
    return m;
  }, [branchConfigs]);

  const getBranch = useCallback((slug: string) => {
    const b = branchMap[slug];
    const c = BRANCH_COLOR_MAP[b?.color || 'slate'] || BRANCH_COLOR_MAP.slate;
    return { name: b?.name || slug, color: b?.color || 'slate', light: c.light, text: c.text, dot: c.dot, fields: b?.branch_fields || [] };
  }, [branchMap]);

  const toggleSort = (col: string) => {
    if (sort === col) {
      setOrder(o => o === 'asc' ? 'desc' : 'asc');
    } else {
      setSort(col);
      setOrder('desc');
    }
    setPage(1);
  };

  const handleStatusUpdate = async (lead: Lead, newStatus: string) => {
    /* Terugbellen vraagt eerst om een datum en tijd; pas daarna verandert de status. */
    if (newStatus === 'terugbellen') {
      terugbel.plan({ lead_id: lead.id, naam: lead.naam_klant });
      return;
    }
    const oldStatus = lead.status;

    setLeads(prev => prev.map(l => l.id === lead.id ? { ...l, status: newStatus } : l));
    if (selectedLead?.id === lead.id) {
      setSelectedLead({ ...lead, status: newStatus });
    }

    try {
      const res = await portalFetch('/api/portal/leads', {
        method: 'PUT',
        body: JSON.stringify({ id: lead.id, status: newStatus }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || 'Status bijwerken mislukt');
      }
      showToast('Status bijgewerkt');
      fetchStats(true);
      if (oldStatus === 'terugbellen') void terugbel.ververs();
      setGeenGehoorLead(newStatus === 'geen_gehoor' && terugbel.aan ? lead : null);
      if (newStatus === 'afspraak') {
        const updated = { ...lead, status: newStatus };
        naAfspraak(updated);
      }
    } catch (err) {
      setLeads(prev => prev.map(l => l.id === lead.id ? { ...l, status: oldStatus } : l));
      if (selectedLead?.id === lead.id) {
        setSelectedLead({ ...lead, status: oldStatus });
      }
      showToast(err instanceof Error ? err.message : 'Fout bij bijwerken status', 'error');
    }
  };

  /* Een status die via het terugbellen veranderde (plannen of afhandelen). */
  useEffect(() => {
    const onStatus = (e: Event) => {
      const { lead_id, status } = (e as CustomEvent<LeadStatusEvent>).detail;
      setLeads((prev) => prev.map((l) => (l.id === lead_id ? { ...l, status } : l)));
      setSelectedLead((prev) => (prev && prev.id === lead_id ? { ...prev, status } : prev));
      void fetchStats(true);
      if (status === 'afspraak') {
        const lead = leads.find((l) => l.id === lead_id);
        if (lead) naAfspraak({ ...lead, status });
      }
    };
    window.addEventListener(LEAD_STATUS_EVENT, onStatus);
    return () => window.removeEventListener(LEAD_STATUS_EVENT, onStatus);
  }, [leads, fetchStats, naAfspraak]);

  /* Een lead openen vanuit de pop-up of de terugbellijst. */
  const openLeadVanMoment = useCallback(async (m: { lead_id: string; naam: string; telefoon: string | null }) => {
    const inLijst = leads.find((l) => l.id === m.lead_id);
    if (inLijst) { setSelectedLead(inLijst); return; }
    try {
      const params = new URLSearchParams({ search: m.telefoon || m.naam, limit: '25', page: '1' });
      const res = await portalFetch(`/api/portal/leads?${params.toString()}`);
      const data = (await res.json().catch(() => ({}))) as { leads?: Lead[] };
      const gevonden = (data.leads ?? []).find((l) => l.id === m.lead_id);
      if (gevonden) setSelectedLead(gevonden);
      else showToast('De lead kon niet worden geopend', 'error');
    } catch {
      showToast('De lead kon niet worden geopend', 'error');
    }
  }, [leads, showToast]);
  useEffect(() => {
    const onOpen = (e: Event) => { void openLeadVanMoment((e as CustomEvent<{ lead_id: string; naam: string; telefoon: string | null }>).detail); };
    window.addEventListener(OPEN_LEAD_EVENT, onOpen);
    return () => window.removeEventListener(OPEN_LEAD_EVENT, onOpen);
  }, [openLeadVanMoment]);
  /* Vanaf een andere pagina: de provider onthoudt welke lead open moet. */
  useEffect(() => {
    const wacht = terugbel.neemTeOpenen();
    if (wacht) void openLeadVanMoment(wacht);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- alleen bij het openen van de pagina
  }, []);

  const dismissSchedulePrompt = () => {
    setShowBookFromLead(false);
    setSchedulePromptLead(null);
  };

  const bookAppointmentInitialStart = useMemo(() => {
    const d = new Date();
    d.setMinutes(0, 0, 0);
    d.setHours(d.getHours() + 1);
    return d;
  }, [schedulePromptLead?.id]);

  const handleNotesUpdate = async (lead: Lead, newNotes: string) => {
    const oldNotes = lead.notities;

    setLeads(prev => prev.map(l => l.id === lead.id ? { ...l, notities: newNotes } : l));
    if (selectedLead?.id === lead.id) {
      setSelectedLead({ ...lead, notities: newNotes });
    }

    try {
      const res = await portalFetch('/api/portal/leads', {
        method: 'PUT',
        body: JSON.stringify({ id: lead.id, notities: newNotes }),
      });
      if (!res.ok) {
        const body = await res.json().catch(() => ({}));
        throw new Error(body.error || 'Notities opslaan mislukt');
      }
      showToast('Notities opgeslagen');
    } catch (err) {
      setLeads(prev => prev.map(l => l.id === lead.id ? { ...l, notities: oldNotes } : l));
      if (selectedLead?.id === lead.id) {
        setSelectedLead({ ...lead, notities: oldNotes });
      }
      showToast(err instanceof Error ? err.message : 'Fout bij opslaan notities', 'error');
    }
  };

  const applyAssigneeLocally = useCallback((
    leadIds: string[],
    portalUserId: string | null,
    portalUserName: string | null,
  ) => {
    const idSet = new Set(leadIds);
    setLeads(prev => prev.map(l => (
      idSet.has(l.id)
        ? { ...l, portal_user_id: portalUserId, portal_user_name: portalUserName }
        : l
    )));
    setSelectedLead(prev => (
      prev && idSet.has(prev.id)
        ? { ...prev, portal_user_id: portalUserId, portal_user_name: portalUserName }
        : prev
    ));
  }, []);

  const resolveSelectedLeadIds = useCallback(async (): Promise<string[] | null> => {
    if (!selectAllFiltered) return [...selectedIds];
    const params = new URLSearchParams();
    params.set('ids_only', '1');
    if (statusFilter !== 'all') params.set('status', statusFilter);
    if (activeBranchTab !== 'all') params.set('branch', activeBranchTab);
    if (dateFrom) params.set('from', dateFrom);
    if (dateTo) params.set('to', dateTo);
    if (leadSource !== 'all') params.set('lead_source', leadSource);
    if (debouncedSearch) params.set('search', debouncedSearch);
    if (canFilterAssignee && assignedToFilter !== 'all') {
      params.set('assigned_to', assignedToFilter);
    }
    if (selectedProvinces.length > 0) params.set('provincie', selectedProvinces.join(','));
    if (debouncedPlaats) params.set('plaats', debouncedPlaats);
    if (debouncedPostcodeArea) params.set('postcode_area', debouncedPostcodeArea);
    if (maxDistanceKm != null) params.set('max_distance_km', String(maxDistanceKm));
    if (debouncedDistanceOriginPlace) {
      params.set('distance_origin_place', debouncedDistanceOriginPlace);
    }
    if (distanceOriginProvinces.length > 0) {
      params.set('distance_origin_province', distanceOriginProvinces.join(','));
    }
    const res = await portalFetch(`/api/portal/leads?${params}`);
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      showToast(data.error || 'Leads ophalen mislukt', 'error');
      return null;
    }
    return Array.isArray(data.ids) ? data.ids : [];
  }, [
    selectAllFiltered,
    selectedIds,
    statusFilter,
    activeBranchTab,
    dateFrom,
    dateTo,
    leadSource,
    debouncedSearch,
    canFilterAssignee,
    assignedToFilter,
    selectedProvinces,
    debouncedPlaats,
    debouncedPostcodeArea,
    maxDistanceKm,
    debouncedDistanceOriginPlace,
    distanceOriginProvinces,
    showToast,
  ]);

  const handleAssignLeads = useCallback(async (
    leadIds: string[],
    portalUserId: string | null,
  ) => {
    if (leadIds.length === 0) return;
    const assigneeName = portalUserId
      ? (assignTeam.find(m => m.id === portalUserId)?.name ?? null)
      : null;
    setAssigning(true);
    try {
      let updatedTotal = 0;
      const CHUNK = 500;
      for (let i = 0; i < leadIds.length; i += CHUNK) {
        const chunk = leadIds.slice(i, i + CHUNK);
        const res = await portalFetch('/api/portal/leads/assign', {
          method: 'POST',
          body: JSON.stringify({ lead_ids: chunk, portal_user_id: portalUserId }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || 'Toewijzen mislukt');
        }
        updatedTotal += typeof data.updated === 'number' ? data.updated : chunk.length;
        applyAssigneeLocally(
          chunk,
          data.portal_user_id ?? portalUserId,
          data.portal_user_name ?? assigneeName,
        );
      }
      showToast(
        portalUserId
          ? `${updatedTotal} lead${updatedTotal === 1 ? '' : 's'} toegewezen aan ${assigneeName || 'teamlid'}`
          : `${updatedTotal} lead${updatedTotal === 1 ? '' : 's'} ontkoppeld`,
      );
      if (selectAllFiltered || leadIds.length > 1) clearSelection();
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Toewijzen mislukt', 'error');
      void fetchLeads();
    } finally {
      setAssigning(false);
    }
  }, [assignTeam, applyAssigneeLocally, showToast, selectAllFiltered, clearSelection, fetchLeads]);

  const handleBulkAssign = useCallback(async (portalUserId: string | null) => {
    const leadIds = await resolveSelectedLeadIds();
    if (!leadIds) return;
    if (leadIds.length === 0) {
      showToast('Geen leads om toe te wijzen', 'error');
      return;
    }
    const label = portalUserId
      ? (assignTeam.find(m => m.id === portalUserId)?.name || 'dit teamlid')
      : 'niemand (niet toegewezen)';
    if (!confirm(`${leadIds.length} lead${leadIds.length === 1 ? '' : 's'} toewijzen aan ${label}?`)) {
      return;
    }
    await handleAssignLeads(leadIds, portalUserId);
  }, [resolveSelectedLeadIds, assignTeam, showToast, handleAssignLeads]);

  const handleSingleAssign = useCallback(async (lead: Lead, portalUserId: string | null) => {
    await handleAssignLeads([lead.id], portalUserId);
  }, [handleAssignLeads]);

  const exportFilters = useMemo<ExportFilters>(() => ({
    statusFilter,
    branchFilter: activeBranchTab,
    dateFrom,
    dateTo,
    leadSource,
    search: debouncedSearch,
    assignedTo: assignedToFilter,
    provinces: selectedProvinces.length > 0 ? selectedProvinces.join(',') : undefined,
    plaats: debouncedPlaats || undefined,
    postcodeArea: debouncedPostcodeArea || undefined,
    maxDistanceKm: maxDistanceKm != null ? String(maxDistanceKm) : undefined,
    distanceOriginPlace: debouncedDistanceOriginPlace || undefined,
    distanceOriginProvince: distanceOriginProvinces.length > 0
      ? distanceOriginProvinces.join(',')
      : undefined,
  }), [
    statusFilter,
    activeBranchTab,
    dateFrom,
    dateTo,
    leadSource,
    debouncedSearch,
    assignedToFilter,
    selectedProvinces,
    debouncedPlaats,
    debouncedPostcodeArea,
    maxDistanceKm,
    debouncedDistanceOriginPlace,
    distanceOriginProvinces,
  ]);

  const toggleProvince = useCallback((province: string) => {
    setSelectedProvinces((prev) => (
      prev.includes(province) ? prev.filter((p) => p !== province) : [...prev, province]
    ));
    setPage(1);
  }, []);

  const toggleDistanceOriginProvince = useCallback((province: string) => {
    setDistanceOriginPlace('');
    setDebouncedDistanceOriginPlace('');
    setDistanceOriginProvinces((prev) => (
      prev.includes(province) ? prev.filter((p) => p !== province) : [...prev, province]
    ));
    setPage(1);
  }, []);

  const clearDistanceOrigin = useCallback(() => {
    setDistanceOriginPlace('');
    setDebouncedDistanceOriginPlace('');
    setDistanceOriginProvinces([]);
    setDistanceOriginLabel(null);
    setPage(1);
  }, []);

  const hasCustomDistanceOrigin =
    !!debouncedDistanceOriginPlace || distanceOriginProvinces.length > 0;

  const handleCrmBackfill = (forceResend: boolean) => {
    if (!crmLabel) return;
    const count = selectedCount;
    const message = forceResend
      ? `${count} lead${count === 1 ? '' : 's'} opnieuw naar ${crmLabel} sturen, inclusief leads die al eerder succesvol zijn gesynchroniseerd? Er worden nieuwe rijen toegevoegd.`
      : `${count} lead${count === 1 ? '' : 's'} naar ${crmLabel} sturen? Leads die al succesvol zijn verstuurd worden overgeslagen.`;
    if (!confirm(message)) {
      return;
    }
    void runBackfill(crmLabel, {
      forceResend,
      selectAllFiltered,
      selectedIds,
      filters: exportFilters,
      total,
    });
  };

  const branchFieldsForExport = useMemo(() => {
    const customerBranchSlugs = new Set(customer.branches);
    const fields: { key: string; label: string }[] = [];
    const seen = new Set<string>();
    branchConfigs
      .filter(b => customerBranchSlugs.has(b.slug))
      .forEach(b => {
        (b.branch_fields || []).forEach(f => {
          if (!seen.has(f.key)) {
            seen.add(f.key);
            fields.push({ key: f.key, label: f.label });
          }
        });
      });
    return fields;
  }, [branchConfigs, customer.branches]);

  // De pill-tabs zijn een view-keuze, geen filter — niet meetellen.
  const activeFilters = useMemo(() => {
    let count = 0;
    if (statusFilter !== 'all') count++;
    if (dateFrom) count++;
    if (dateTo) count++;
    if (canFilterAssignee && assignedToFilter !== 'all') count++;
    if (selectedProvinces.length > 0) count++;
    // Plaats + straal zonder aparte referentie = één geo-filter (plaats is middelpunt)
    if (debouncedPlaats && !(maxDistanceKm != null && !hasCustomDistanceOrigin)) count++;
    if (debouncedPostcodeArea) count++;
    if (maxDistanceKm != null) count++;
    if (hasCustomDistanceOrigin && maxDistanceKm != null) count++;
    return count;
  }, [
    statusFilter,
    dateFrom,
    dateTo,
    canFilterAssignee,
    assignedToFilter,
    selectedProvinces,
    debouncedPlaats,
    debouncedPostcodeArea,
    maxDistanceKm,
    hasCustomDistanceOrigin,
  ]);

  const resetFilters = () => {
    setStatusFilter('all');
    setDateFrom('');
    setDateTo('');
    setAssignedToFilter('all');
    setSelectedProvinces([]);
    setPlaatsFilter('');
    setDebouncedPlaats('');
    setPostcodeArea('');
    setDebouncedPostcodeArea('');
    setMaxDistanceKm(null);
    setDistanceOriginPlace('');
    setDebouncedDistanceOriginPlace('');
    setDistanceOriginProvinces([]);
    setDistanceOriginLabel(null);
    setPage(1);
  };

  const selectBranchTab = useCallback((tab: string) => {
    setActiveBranchTab(tab);
    setPage(1);
    clearSelection();
    if (typeof window !== 'undefined') {
      const url = new URL(window.location.href);
      if (tab === 'all') url.searchParams.delete('branch');
      else url.searchParams.set('branch', tab);
      window.history.replaceState({}, '', url.toString());
    }
  }, [clearSelection]);

  const handlePayBatch = useCallback(async (batchId: string) => {
    setPayingBatch(batchId);
    try {
      const res = await portalFetch('/api/portal/pay-batch', {
        method: 'POST',
        body: JSON.stringify({ batch_id: batchId }),
      });
      const data = await res.json();
      if (!res.ok) {
        showToast(data.error || 'Betaling starten mislukt', 'error');
        return;
      }
      if (data.checkoutUrl) {
        window.location.href = data.checkoutUrl;
      }
    } catch {
      showToast('Er is iets misgegaan', 'error');
    } finally {
      setPayingBatch(null);
    }
  }, [showToast]);

  const viewNewLeads = () => {
    setStatusFilter('nieuw');
    setDateFrom(daysAgoAmsterdam(7));
    setDateTo(todayAmsterdam());
    setPage(1);
    setShowFilters(false);
    setShowOverviewPanel(false);
  };

  const STATUS_QUICK_PILLS = [
    { value: 'all', label: 'Alles' },
    { value: 'nieuw', label: 'Nieuw' },
    { value: 'gecontacteerd', label: 'Gecontacteerd' },
    { value: 'geen_gehoor', label: 'Geen gehoor' },
    ...(terugbel.aan ? [{ value: 'terugbellen', label: 'Terugbellen' }] : []),
    { value: 'offerte', label: 'Offerte' },
  ];

  const handleBulkStatus = useCallback(async (status: string) => {
    const leadIds = await resolveSelectedLeadIds();
    if (!leadIds) return;
    if (leadIds.length === 0) {
      showToast('Geen leads om bij te werken', 'error');
      return;
    }
    const label = LEAD_STATUS_LABELS[status as keyof typeof LEAD_STATUS_LABELS] || status;
    if (!confirm(`${leadIds.length} lead${leadIds.length === 1 ? '' : 's'} op status “${label}” zetten?`)) {
      return;
    }
    setStatusUpdating(true);
    try {
      let updatedTotal = 0;
      const CHUNK = 500;
      for (let i = 0; i < leadIds.length; i += CHUNK) {
        const chunk = leadIds.slice(i, i + CHUNK);
        const res = await portalFetch('/api/portal/leads/bulk-status', {
          method: 'POST',
          body: JSON.stringify({ lead_ids: chunk, status }),
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || 'Status bijwerken mislukt');
        updatedTotal += typeof data.updated === 'number' ? data.updated : chunk.length;
        setLeads((prev) => prev.map((l) => (chunk.includes(l.id) ? { ...l, status } : l)));
        setSelectedLead((prev) => (prev && chunk.includes(prev.id) ? { ...prev, status } : prev));
      }
      showToast(`${updatedTotal} lead${updatedTotal === 1 ? '' : 's'} → ${label}`);
      clearSelection();
      fetchStats(true);
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Status bijwerken mislukt', 'error');
      void fetchLeads();
    } finally {
      setStatusUpdating(false);
    }
  }, [resolveSelectedLeadIds, showToast, clearSelection, fetchStats, fetchLeads]);

  const selectedLeadIndex = selectedLead
    ? leads.findIndex((l) => l.id === selectedLead.id)
    : -1;

  const goToAdjacentLead = useCallback((dir: -1 | 1) => {
    if (!selectedLead) return;
    const idx = leads.findIndex((l) => l.id === selectedLead.id);
    const next = leads[idx + dir];
    if (next) setSelectedLead(next);
  }, [selectedLead, leads]);

  const activeFilterChips = useMemo(() => {
    const chips: { key: string; label: string; clear: () => void }[] = [];
    if (statusFilter !== 'all') {
      chips.push({
        key: 'status',
        label: `Status: ${LEAD_STATUS_LABELS[statusFilter as keyof typeof LEAD_STATUS_LABELS] || statusFilter}`,
        clear: () => { setStatusFilter('all'); setPage(1); },
      });
    }
    if (dateFrom) {
      chips.push({
        key: 'from',
        label: `Vanaf ${dateFrom}`,
        clear: () => { setDateFrom(''); setPage(1); },
      });
    }
    if (dateTo) {
      chips.push({
        key: 'to',
        label: `Tot ${dateTo}`,
        clear: () => { setDateTo(''); setPage(1); },
      });
    }
    if (canFilterAssignee && assignedToFilter !== 'all') {
      const name = assignedToFilter === 'unassigned'
        ? 'Niet toegewezen'
        : (assignTeam.find((m) => m.id === assignedToFilter)?.name || 'Teamlid');
      chips.push({
        key: 'assignee',
        label: `Toegewezen: ${name}`,
        clear: () => { setAssignedToFilter('all'); setPage(1); },
      });
    }
    if (maxDistanceKm != null) {
      const plaatsAsOrigin = !!debouncedPlaats && !hasCustomDistanceOrigin;
      const customOriginPart = hasCustomDistanceOrigin
        ? (distanceOriginLabel
          || debouncedDistanceOriginPlace
          || (distanceOriginProvinces.length === 1
            ? distanceOriginProvinces[0]
            : `${distanceOriginProvinces.length} provincies`))
        : null;
      const originPart = customOriginPart || (plaatsAsOrigin ? debouncedPlaats : null);
      chips.push({
        key: 'distance',
        label: originPart ? `≤ ${maxDistanceKm} km van ${originPart}` : `≤ ${maxDistanceKm} km`,
        clear: () => {
          setMaxDistanceKm(null);
          if (plaatsAsOrigin) {
            setPlaatsFilter('');
            setDebouncedPlaats('');
          }
          setPage(1);
        },
      });
      if (hasCustomDistanceOrigin) {
        chips.push({
          key: 'distance_origin',
          label: 'Afwijkende referentie',
          clear: clearDistanceOrigin,
        });
      }
    }
    if (debouncedPostcodeArea) {
      chips.push({
        key: 'pc',
        label: `Postcode ${debouncedPostcodeArea}`,
        clear: () => { setPostcodeArea(''); setDebouncedPostcodeArea(''); setPage(1); },
      });
    }
    if (debouncedPlaats && !(maxDistanceKm != null && !hasCustomDistanceOrigin)) {
      chips.push({
        key: 'plaats',
        label: `Plaats: ${debouncedPlaats}`,
        clear: () => { setPlaatsFilter(''); setDebouncedPlaats(''); setPage(1); },
      });
    }
    if (selectedProvinces.length > 0) {
      chips.push({
        key: 'prov',
        label: selectedProvinces.length === 1
          ? selectedProvinces[0]
          : `${selectedProvinces.length} provincies`,
        clear: () => { setSelectedProvinces([]); setPage(1); },
      });
    }
    return chips;
  }, [
    statusFilter,
    dateFrom,
    dateTo,
    canFilterAssignee,
    assignedToFilter,
    assignTeam,
    maxDistanceKm,
    distanceOriginLabel,
    debouncedDistanceOriginPlace,
    distanceOriginProvinces,
    hasCustomDistanceOrigin,
    clearDistanceOrigin,
    debouncedPostcodeArea,
    debouncedPlaats,
    selectedProvinces,
  ]);

  const hasActiveListFilters = activeFilterChips.length > 0 || !!debouncedSearch;

  return (
    <div className="space-y-6">
      {/* Welcome overlay for new signups */}
      <AnimatePresence>
        {showWelcome && (
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[200] flex items-center justify-center bg-brand-navy/80 backdrop-blur-md p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="welcome-dialog-title"
            onKeyDown={(e) => {
              if (e.key === 'Escape') setShowWelcome(false);
              if (e.key === 'Tab') {
                const dialog = e.currentTarget.querySelector<HTMLElement>('[data-welcome-panel]');
                if (!dialog) return;
                const focusable = dialog.querySelectorAll<HTMLElement>('button, a[href], [tabindex]:not([tabindex="-1"])');
                if (focusable.length === 0) return;
                const first = focusable[0];
                const last = focusable[focusable.length - 1];
                if (e.shiftKey && document.activeElement === first) { e.preventDefault(); last.focus(); }
                else if (!e.shiftKey && document.activeElement === last) { e.preventDefault(); first.focus(); }
              }
            }}
          >
            <motion.div
              data-welcome-panel
              initial={{ scale: 0.9, opacity: 0 }}
              animate={{ scale: 1, opacity: 1 }}
              exit={{ scale: 0.9, opacity: 0 }}
              transition={{ type: 'spring', damping: 22, stiffness: 300 }}
              className="w-full max-w-md overflow-hidden rounded-2xl bg-white shadow-2xl"
              ref={(el) => { if (el) { const btn = el.querySelector<HTMLElement>('button'); btn?.focus(); } }}
            >
              <div className="h-1 bg-warmeleads-gradient" />
              <div className="p-6 text-center sm:p-8">
                <div className="mx-auto mb-4 text-5xl" aria-hidden="true">🎉</div>
                <h2 id="welcome-dialog-title" className="text-2xl font-bold text-slate-900">
                  Welkom bij WarmeLeads{customer.name ? `, ${customer.name}` : ''}!
                </h2>
                <p className="mt-2 text-sm text-slate-500">
                  {showDemoPortal
                    ? 'Je account is aangemaakt! Je zit nu in demo modus met voorbeeldleads zodat je het portaal kunt ervaren.'
                    : 'Je account is succesvol aangemaakt. Ontdek je persoonlijke leadportaal.'}
                </p>

                {/* Incentive block */}
                <div className="mt-5 rounded-xl border-2 border-brand-purple/20 bg-gradient-to-br from-brand-purple/5 to-brand-pink/5 p-5">
                  <p className="text-xl font-bold text-brand-purple">20% welkomstkorting</p>
                  <p className="mt-1 text-sm text-slate-600">Op je eerste bestelling, automatisch toegepast</p>
                  {welcomeOffer.expiresAt && (
                    <p className="mt-1.5 text-xs font-semibold text-brand-orange">
                      Geldig tot {new Date(welcomeOffer.expiresAt).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' })}
                    </p>
                  )}
                </div>

                {/* Quick start steps */}
                <div className="mt-5 space-y-2 text-left">
                  <div className="flex items-center gap-3 rounded-lg bg-emerald-50 p-3">
                    <CheckCircleIcon className="h-5 w-5 shrink-0 text-emerald-500" />
                    <span className="text-sm font-medium text-emerald-700">Account aangemaakt</span>
                  </div>
                  <div className="flex items-center gap-3 rounded-lg bg-brand-purple/5 p-3 ring-2 ring-brand-purple/20">
                    <SparklesIcon className="h-5 w-5 shrink-0 text-brand-purple" />
                    <span className="text-sm font-medium text-brand-purple">
                      {showDemoPortal ? 'Bekijk demo leads' : 'Bekijk je portaal'}
                    </span>
                  </div>
                  <div className="flex items-center gap-3 rounded-lg bg-slate-50 p-3">
                    <ShoppingCartIcon className="h-5 w-5 shrink-0 text-slate-400" />
                    <span className="text-sm text-slate-500">
                      {showDemoPortal ? 'Bestel je eerste batch voor echte leads' : 'Bestel je eerste leads'}
                    </span>
                  </div>
                </div>

                {/* Buttons */}
                <div className="mt-6 flex flex-col gap-2 sm:flex-row">
                  <button
                    onClick={() => setShowWelcome(false)}
                    className="flex-1 rounded-xl bg-brand-purple px-4 py-3 text-sm font-bold text-white transition hover:bg-brand-purple/90"
                  >
                    {showDemoPortal ? 'Bekijk demo portaal' : 'Bekijk mijn portaal'}
                  </button>
                  <Link
                    href="/portal/bestellen"
                    onClick={() => setShowWelcome(false)}
                    className="flex-1 rounded-xl bg-button-gradient px-4 py-3 text-center text-sm font-bold text-white shadow-lg shadow-brand-orange/20 transition hover:shadow-brand-orange/30"
                  >
                    Direct bestellen
                  </Link>
                </div>
              </div>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Welcome offer banner */}
      {welcomeOffer.active && !welcomeDismissed && !showWelcome && (
        <motion.div
          initial={{ opacity: 0, y: -10 }}
          animate={{ opacity: 1, y: 0 }}
          className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand-purple/20 bg-gradient-to-r from-brand-purple/5 via-brand-pink/5 to-brand-orange/5 p-4"
        >
          <div className="flex items-center gap-3">
            <span className="text-2xl">🎁</span>
            <div>
              <p className="text-sm font-bold text-slate-900">
                Je welkomstkorting van 20% is nog{' '}
                {welcomeOffer.expiresAt
                  ? `${Math.max(0, Math.ceil((new Date(welcomeOffer.expiresAt).getTime() - Date.now()) / (1000 * 60 * 60 * 24)))} dagen`
                  : ''}{' '}
                geldig
              </p>
              <p className="text-xs text-slate-500">Automatisch toegepast bij je eerste bestelling</p>
            </div>
          </div>
          <div className="flex items-center gap-2">
            <Link
              href="/portal/bestellen"
              className="rounded-lg bg-button-gradient px-4 py-2 text-xs font-bold text-white shadow-sm transition hover:shadow-md"
            >
              Bestel nu
            </Link>
            <button
              onClick={() => setWelcomeDismissed(true)}
              className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
            >
              <XMarkIcon className="h-4 w-4" />
            </button>
          </div>
        </motion.div>
      )}

      <PageHeader
        title={`Welkom, ${customer.contact_person || customer.name}`}
        subtitle={`Leadoverzicht voor ${customer.name}`}
      />

      {showBranchTabs && (
        <div className="hide-scrollbar -mx-1 flex gap-2 overflow-x-auto px-1 pb-1.5">
          <ChoicePill
            selected={activeBranchTab === 'all'}
            onClick={() => selectBranchTab('all')}
          >
            <span className="flex items-center gap-2">
              <span>Alle branches</span>
              <span className="rounded-full bg-slate-100 px-1.5 py-0.5 text-[11px] font-semibold tabular-nums text-slate-500">
                {Object.values(stats.branchBreakdown ?? {}).reduce((s, n) => s + n, 0).toLocaleString('nl-NL')}
              </span>
            </span>
          </ChoicePill>
          {customer.branches.map(slug => {
            const b = getBranch(slug);
            const count = stats.branchBreakdown?.[slug] ?? 0;
            const isActive = activeBranchTab === slug;
            return (
              <ChoicePill
                key={slug}
                selected={isActive}
                onClick={() => selectBranchTab(slug)}
              >
                <span className="flex items-center gap-2">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${b.dot}`} />
                  <span>{b.name}</span>
                  <span className={`rounded-full px-1.5 py-0.5 text-[11px] font-semibold tabular-nums ${isActive ? 'bg-brand-purple/10 text-brand-purple' : 'bg-slate-100 text-slate-500'}`}>
                    {count.toLocaleString('nl-NL')}
                  </span>
                </span>
              </ChoicePill>
            );
          })}
        </div>
      )}

      {(stats.partial || leadsScopePartial) && (
        <div
          role="status"
          className="flex gap-3 rounded-xl border border-amber-200/80 bg-amber-50/90 px-4 py-3 text-sm text-amber-950 shadow-sm"
        >
          <ExclamationTriangleIcon className="h-5 w-5 shrink-0 text-amber-600" aria-hidden />
          <div className="min-w-0 space-y-1">
            <p className="font-semibold leading-tight">Weergave beperkt voor snelheid</p>
            <ul className="list-inside list-disc space-y-0.5 text-xs leading-relaxed text-amber-900/90">
              {leadsScopePartial && (
                <li>
                  De leadlijst is afgekapt (max.{' '}
                  {leadsScopeMaxRows != null ? leadsScopeMaxRows.toLocaleString('nl-NL') : 'veel'}{' '}
                  leads). Gebruik filters (zoeken, datum, status, branche) om een kleinere set te tonen.
                </li>
              )}
              {stats.partial && (
                <li>
                  Statistieken en grafieken zijn gebaseerd op een steekproef
                  {typeof stats.maxLeadDetailRows === 'number'
                    ? ` (max. ${stats.maxLeadDetailRows.toLocaleString('nl-NL')} leads)`
                    : ''}
                  . Cijfers kunnen afwijken van het totaal in de database.
                </li>
              )}
            </ul>
          </div>
        </div>
      )}

      <BatchConversionCard
        showDemoPortal={showDemoPortal}
        batchesLoading={batchesLoading}
        unpaidBatches={unpaidBatches}
        progressBatch={progressBatch}
        latestHistoricalBatchId={latestHistoricalBatchId}
        progressPct={progressBatchPct}
        shouldUpsell={progressBatchShouldUpsell}
        payingBatch={payingBatch}
        onPayBatch={handlePayBatch}
        onOpenOverview={() => setShowOverviewPanel(true)}
        customer={customer}
        btwRate={portalBtwRate(customer)}
      />

      <div className="overflow-x-auto hide-scrollbar">
        <div className="flex min-w-max snap-x snap-mandatory items-stretch gap-2 pb-0.5">
          <button
            onClick={viewNewLeads}
            className="inline-flex min-h-11 snap-start items-center gap-1.5 rounded-xl border border-blue-100 bg-blue-50 px-3.5 py-2 text-xs font-semibold text-blue-700 transition hover:bg-blue-100"
          >
            <SparklesIcon className="h-4 w-4" />
            {stats.newThisWeek} nieuw deze week
          </button>
          <button
            onClick={() => setShowOverviewPanel(true)}
            className="inline-flex min-h-11 snap-start items-center gap-1.5 rounded-xl border border-brand-purple/20 bg-brand-purple/5 px-3.5 py-2 text-xs font-semibold text-brand-purple transition hover:bg-brand-purple/10"
          >
            <ChartBarIcon className="h-4 w-4" />
            Conversie {conversionRate}%
          </button>
          <button
            onClick={() => openExportWizard(null, total)}
            disabled={total === 0 || !canExport}
            className="inline-flex min-h-11 snap-start items-center gap-1.5 rounded-xl border border-brand-purple/30 bg-brand-purple/5 px-3.5 py-2 text-xs font-semibold text-brand-purple transition hover:bg-brand-purple/10 disabled:opacity-40"
          >
            <ArrowDownTrayIcon className="h-4 w-4" />
            Exporteer
          </button>
          <button
            onClick={() => setShowOverviewPanel(true)}
            className="inline-flex min-h-11 snap-start items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-semibold text-slate-600 transition hover:bg-slate-50"
          >
            Overzicht
            <ChevronRightIcon className="h-4 w-4" />
          </button>
        </div>
      </div>

      <OverviewDetailPanel
        open={showOverviewPanel}
        onClose={() => setShowOverviewPanel(false)}
        customer={customer}
        showDemoPortal={showDemoPortal}
        unpaidBatches={unpaidBatches}
        progressBatch={progressBatch}
        batchesLoading={batchesLoading}
        stats={stats}
        statsLoading={statsLoading}
        conversionRate={conversionRate}
        hasUnpaidBatch={hasUnpaidBatch}
        onPayBatch={handlePayBatch}
        payingBatch={payingBatch}
        onViewNewLeads={viewNewLeads}
        getBranch={getBranch}
        btwRate={portalBtwRate(customer)}
      />

      {/* Toolbar */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-1 items-center gap-2">
          <div className="relative flex-1 sm:max-w-xs">
            <MagnifyingGlassIcon className="absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
            <input
              type="text"
              placeholder="Zoeken op naam, e-mail, telefoon..."
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1); }}
              className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 outline-none transition focus:border-brand-purple/50 focus:ring-1 focus:ring-brand-purple/20"
            />
          </div>
          <button
            onClick={() => setShowFilters(!showFilters)}
            className={`relative inline-flex items-center gap-1.5 rounded-lg border px-3 py-2 text-sm font-medium transition ${
              showFilters || activeFilters > 0
                ? 'border-brand-purple/30 bg-brand-purple/5 text-brand-purple'
                : 'border-slate-200 text-slate-600 hover:bg-slate-50'
            }`}
          >
            <FunnelIcon className="h-4 w-4" />
            <span className="hidden sm:inline">Filters</span>
            {activeFilters > 0 && (
              <span className="flex h-4 w-4 items-center justify-center rounded-full bg-brand-purple text-[10px] font-bold text-white">
                {activeFilters}
              </span>
            )}
          </button>
        </div>
        <div className="flex items-center gap-2">
          <button
            onClick={() => openExportWizard(null, total)}
            disabled={total === 0 || !canExport}
            className="inline-flex items-center gap-1.5 rounded-lg border border-brand-purple/30 bg-brand-purple/5 px-3 py-2 text-sm font-medium text-brand-purple transition hover:bg-brand-purple/10 disabled:opacity-40"
          >
            <ArrowDownTrayIcon className="h-4 w-4" />
            <span className="hidden sm:inline">Exporteer</span>
          </button>
          <button
            onClick={() => setShowSettings(true)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 px-3 py-2 text-sm font-medium text-slate-600 transition hover:bg-slate-50"
            title="Instellingen"
          >
            <Cog6ToothIcon className="h-4 w-4" />
          </button>
        </div>
      </div>

      {/* Filters panel */}
      <AnimatePresence>
        {showFilters && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden"
          >
            <div className="space-y-4 rounded-xl border border-slate-200 bg-white p-4">
              <div className="flex flex-wrap items-end gap-3">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-500">Status</label>
                  <select
                    value={statusFilter}
                    onChange={(e) => { setStatusFilter(e.target.value); setPage(1); }}
                    className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-700 outline-none focus:border-brand-purple/50"
                  >
                    {STATUS_OPTIONS.filter(o => o.value !== 'terugbellen' || terugbel.aan).map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-500">Datum vanaf</label>
                  <input
                    type="date"
                    value={dateFrom}
                    onChange={(e) => { setDateFrom(e.target.value); setPage(1); }}
                    className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-700 outline-none focus:border-brand-purple/50"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-500">Datum tot</label>
                  <input
                    type="date"
                    value={dateTo}
                    onChange={(e) => { setDateTo(e.target.value); setPage(1); }}
                    className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-700 outline-none focus:border-brand-purple/50"
                  />
                </div>
                {canFilterAssignee && (
                  <div>
                    <label className="mb-1 block text-xs font-medium text-slate-500">Toegewezen aan</label>
                    <select
                      value={assignedToFilter}
                      onChange={(e) => { setAssignedToFilter(e.target.value); setPage(1); }}
                      className="rounded-lg border border-slate-200 px-3 py-1.5 text-sm text-slate-700 outline-none focus:border-brand-purple/50"
                    >
                      <option value="all">Iedereen</option>
                      <option value="unassigned">Niet toegewezen</option>
                      {assignTeam.map(m => (
                        <option key={m.id} value={m.id}>{m.name}</option>
                      ))}
                    </select>
                  </div>
                )}
                {activeFilters > 0 && (
                  <button
                    onClick={resetFilters}
                    className="rounded-lg px-3 py-1.5 text-xs font-medium text-red-500 hover:bg-red-50"
                  >
                    Wis filters
                  </button>
                )}
              </div>

              <div className="border-t border-slate-100 pt-3">
                <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">Gebied</p>
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <ChoicePill
                    selected={maxDistanceKm == null}
                    onClick={() => { setMaxDistanceKm(null); setPage(1); }}
                    className="!min-h-9 !px-3 !py-1.5 !text-xs"
                  >
                    Alle afstanden
                  </ChoicePill>
                  {DISTANCE_PRESETS_KM.map((km) => (
                    <ChoicePill
                      key={km}
                      selected={maxDistanceKm === km}
                      onClick={() => { setMaxDistanceKm(km); setPage(1); }}
                      className="!min-h-9 !px-3 !py-1.5 !text-xs"
                    >
                      ≤ {km} km
                    </ChoicePill>
                  ))}
                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      inputMode="numeric"
                      min={1}
                      max={500}
                      step={1}
                      list="portal-leads-radius-presets"
                      value={maxDistanceKm == null ? '' : String(maxDistanceKm)}
                      onChange={(e) => {
                        const raw = e.target.value.trim();
                        if (!raw) {
                          setMaxDistanceKm(null);
                          setPage(1);
                          return;
                        }
                        const n = Number(raw);
                        if (!Number.isFinite(n) || n <= 0) {
                          setMaxDistanceKm(null);
                          setPage(1);
                          return;
                        }
                        setMaxDistanceKm(Math.min(Math.round(n), 500));
                        setPage(1);
                      }}
                      placeholder="km"
                      title="Straal in km (1–500). Kies een preset of typ zelf."
                      className={`w-[4.5rem] rounded-lg border px-2 py-1.5 text-xs tabular-nums outline-none focus:border-brand-purple/50 ${maxDistanceKm != null && !(DISTANCE_PRESETS_KM as readonly number[]).includes(maxDistanceKm) ? 'border-sky-300 bg-sky-50 text-sky-900' : 'border-slate-200 bg-white text-slate-700'}`}
                    />
                    <datalist id="portal-leads-radius-presets">
                      {DISTANCE_PRESETS_KM.map((km) => (
                        <option key={km} value={km} />
                      ))}
                    </datalist>
                    <span className="text-[11px] text-slate-400">km</span>
                  </div>
                </div>
                <p className="mb-3 text-[11px] text-slate-400">
                  {hasCustomDistanceOrigin
                    ? `Straal t.o.v. ${distanceOriginLabel || debouncedDistanceOriginPlace || (distanceOriginProvinces.length === 1 ? distanceOriginProvinces[0] : `${distanceOriginProvinces.length} provincies`)}. Leads zonder coördinaten vallen buiten deze filter.`
                    : debouncedPlaats && maxDistanceKm != null
                      ? `Straal rondom ${debouncedPlaats} (geocode). Leads zonder coördinaten vallen buiten deze filter.`
                      : 'Straal t.o.v. jouw vestiging / doelgebied. Vul eventueel een plaats in als middelpunt. Leads zonder afstand vallen buiten deze filter.'}
                </p>

                <div className="mb-3 rounded-lg border border-slate-100 bg-slate-50/80 p-3">
                  <div className="mb-2 flex items-center justify-between gap-2">
                    <label className="text-xs font-medium text-slate-600">
                      Afwijkende referentie (optioneel)
                    </label>
                    {hasCustomDistanceOrigin && (
                      <button
                        type="button"
                        onClick={clearDistanceOrigin}
                        className="text-[11px] font-medium text-slate-400 hover:text-slate-600"
                      >
                        Wis referentie
                      </button>
                    )}
                  </div>
                  <input
                    type="text"
                    value={distanceOriginPlace}
                    onChange={(e) => {
                      setDistanceOriginPlace(e.target.value);
                      if (e.target.value.trim()) setDistanceOriginProvinces([]);
                      setPage(1);
                    }}
                    placeholder="bijv. Utrecht of Antwerpen"
                    className="mb-2 w-full rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm text-slate-700 outline-none focus:border-brand-purple/50"
                  />
                  <p className="mb-2 text-[11px] text-slate-400">
                    Of kies provincie(s) als middelpunt — plaats gaat voor als beide zijn ingevuld.
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    {PROVINCES_NL.map((p) => (
                      <ChoicePill
                        key={`origin-${p}`}
                        selected={distanceOriginProvinces.includes(p)}
                        onClick={() => toggleDistanceOriginProvince(p)}
                        className="!min-h-8 !rounded-lg !px-2.5 !py-1 !text-[11px]"
                      >
                        {p}
                      </ChoicePill>
                    ))}
                  </div>
                  <details className="mt-2">
                    <summary className="cursor-pointer text-[11px] font-medium text-slate-400 hover:text-slate-600">
                      Belgische provincies als referentie
                    </summary>
                    <div className="mt-2 flex flex-wrap gap-1.5">
                      {PROVINCES_BE.map((p) => {
                        const value = p === 'Limburg' ? 'Limburg (BE)' : p;
                        return (
                          <ChoicePill
                            key={`origin-${value}`}
                            selected={distanceOriginProvinces.includes(value)}
                            onClick={() => toggleDistanceOriginProvince(value)}
                            className="!min-h-8 !rounded-lg !px-2.5 !py-1 !text-[11px]"
                          >
                            {p === 'Limburg' ? 'Limburg (BE)' : p}
                          </ChoicePill>
                        );
                      })}
                    </div>
                  </details>
                </div>

                <div className="flex flex-wrap gap-3">
                  <div className="min-w-[10rem] flex-1">
                    <label className="mb-1 block text-xs font-medium text-slate-500">Postcodegebied</label>
                    <input
                      type="text"
                      value={postcodeArea}
                      onChange={(e) => { setPostcodeArea(e.target.value); setPage(1); }}
                      placeholder="bijv. 75, 7500 of 7500-7599"
                      className={`w-full rounded-lg border px-3 py-1.5 text-sm text-slate-700 outline-none focus:border-brand-purple/50 ${postcodeArea.trim() && !parsePostcodeArea(postcodeArea) ? 'border-amber-300 bg-amber-50' : 'border-slate-200'}`}
                    />
                    {postcodeArea.trim() && !parsePostcodeArea(postcodeArea) && (
                      <p className="mt-1 text-[11px] text-amber-600">
                        Ongeldig formaat — gebruik bijv. 75, 7500 of 7500-7599
                      </p>
                    )}
                  </div>
                  <div className="min-w-[10rem] flex-1">
                    <label className="mb-1 block text-xs font-medium text-slate-500">Plaats</label>
                    <input
                      type="text"
                      value={plaatsFilter}
                      onChange={(e) => { setPlaatsFilter(e.target.value); setPage(1); }}
                      placeholder={maxDistanceKm != null && !hasCustomDistanceOrigin ? 'Middelpunt, bijv. Enschede' : 'bijv. Enschede'}
                      title={maxDistanceKm != null && !hasCustomDistanceOrigin
                        ? 'Met straal: middelpunt voor zoeken rondom deze plaats (NL/BE)'
                        : 'Filter op plaatsnaam'}
                      className={`w-full rounded-lg border px-3 py-1.5 text-sm outline-none focus:border-brand-purple/50 ${plaatsFilter.trim() && maxDistanceKm != null && !hasCustomDistanceOrigin ? 'border-sky-300 bg-sky-50 text-sky-900' : 'border-slate-200 text-slate-700'}`}
                    />
                    {maxDistanceKm != null && !hasCustomDistanceOrigin && (
                      <p className="mt-1 text-[11px] text-slate-400">
                        Met straal is dit het middelpunt, geen naammatch.
                      </p>
                    )}
                  </div>
                </div>
              </div>

              <div className="border-t border-slate-100 pt-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <p className="text-xs font-semibold uppercase tracking-wider text-slate-400">Provincie</p>
                  {selectedProvinces.length > 0 && (
                    <button
                      type="button"
                      onClick={() => { setSelectedProvinces([]); setPage(1); }}
                      className="text-[11px] font-medium text-slate-400 hover:text-slate-600"
                    >
                      Wis provincies
                    </button>
                  )}
                </div>
                <div className="flex flex-wrap gap-1.5">
                  {PROVINCES_NL.map((p) => (
                    <ChoicePill
                      key={p}
                      selected={selectedProvinces.includes(p)}
                      onClick={() => toggleProvince(p)}
                      className="!min-h-8 !rounded-lg !px-2.5 !py-1 !text-[11px]"
                    >
                      {p}
                    </ChoicePill>
                  ))}
                </div>
                <details className="mt-2">
                  <summary className="cursor-pointer text-[11px] font-medium text-slate-400 hover:text-slate-600">
                    Belgische provincies
                  </summary>
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {PROVINCES_BE.map((p) => {
                      const value = p === 'Limburg' ? 'Limburg (BE)' : p;
                      return (
                        <ChoicePill
                          key={value}
                          selected={selectedProvinces.includes(value)}
                          onClick={() => toggleProvince(value)}
                          className="!min-h-8 !rounded-lg !px-2.5 !py-1 !text-[11px]"
                        >
                          {p === 'Limburg' ? 'Limburg (BE)' : p}
                        </ChoicePill>
                      );
                    })}
                  </div>
                </details>
              </div>
            </div>
          </motion.div>
        )}
      </AnimatePresence>

      {/* Lead source tabs */}
      {(bulkCount > 0 || (stats.bulkLeads ?? 0) > 0) && (
        <div className="rounded-xl bg-slate-100 p-1">
          <div className="relative flex">
            {([
              { key: 'all' as const, label: 'Alle leads', count: stats.totalLeads, dot: null },
              { key: 'fresh' as const, label: 'Verse leads', count: Math.max(0, stats.totalLeads - (stats.bulkLeads || 0)), dot: 'bg-emerald-500' },
              { key: 'bulk' as const, label: 'Bulk leads', count: stats.bulkLeads || 0, dot: 'bg-indigo-500' },
            ]).map(tab => (
              <button
                key={tab.key}
                onClick={() => { setLeadSource(tab.key); setPage(1); }}
                className={`relative z-10 flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-sm font-medium transition-colors ${
                  leadSource === tab.key ? 'text-slate-900' : 'text-slate-500 hover:text-slate-700'
                }`}
              >
                {tab.dot && <span className={`h-2 w-2 shrink-0 rounded-full ${tab.dot}`} />}
                <span className="hidden sm:inline">{tab.label}</span>
                <span className="sm:hidden">{tab.key === 'all' ? 'Alle' : tab.key === 'fresh' ? 'Vers' : 'Bulk'}</span>
                <span className={`rounded-full px-1.5 py-0.5 text-[11px] tabular-nums ${
                  leadSource === tab.key ? 'bg-slate-200 text-slate-700' : 'bg-transparent text-slate-400'
                }`}>
                  {tab.count.toLocaleString('nl-NL')}
                </span>
                {leadSource === tab.key && (
                  <motion.div
                    layoutId="leadSourcePill"
                    className="absolute inset-0 rounded-lg bg-white shadow-sm"
                    style={{ zIndex: -1 }}
                    transition={{ type: 'spring', stiffness: 400, damping: 30 }}
                  />
                )}
              </button>
            ))}
          </div>
        </div>
      )}

      <TerugbelLijst onOpen={(m) => void openLeadVanMoment(m)} />

      {!showDemoPortal && <AfspraakResultatenKaart />}

      {/* Belronde: alle nieuwe leads achter elkaar afbellen. */}
      {!showDemoPortal && canEditStatus && ((stats.statusBreakdown?.nieuw ?? 0) > 0 || (stats.statusBreakdown?.geen_gehoor ?? 0) > 0) && (
        <div className="flex flex-col gap-2 rounded-xl border border-emerald-200 bg-gradient-to-r from-emerald-50 to-white p-3 sm:flex-row sm:items-center sm:justify-between sm:p-3.5">
          <div className="flex min-w-0 items-center gap-2.5">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-emerald-600 text-white">
              <PhoneIcon className="h-4 w-4" />
            </span>
            <div className="min-w-0">
              {(stats.statusBreakdown?.nieuw ?? 0) > 0 ? (
                <p className="text-sm font-semibold text-slate-900">
                  {stats.statusBreakdown?.nieuw} {stats.statusBreakdown?.nieuw === 1 ? 'nieuwe lead wacht' : 'nieuwe leads wachten'} op een eerste belletje
                </p>
              ) : (
                <p className="text-sm font-semibold text-slate-900">Geen nieuwe leads meer: goed bezig!</p>
              )}
              <p className="text-xs text-slate-500">Bel ze in één keer af: per lead één tik voor de uitkomst, daarna direct de volgende.</p>
            </div>
          </div>
          <div className="flex shrink-0 items-center gap-2">
            {(stats.statusBreakdown?.geen_gehoor ?? 0) > 0 && (
              <button type="button" onClick={() => setBelronde('geen_gehoor')}
                className="rounded-lg border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-700 transition hover:border-slate-300">
                Geen gehoor opnieuw ({stats.statusBreakdown?.geen_gehoor})
              </button>
            )}
            {(stats.statusBreakdown?.nieuw ?? 0) > 0 && (
              <button type="button" onClick={() => setBelronde('nieuw')}
                className="flex-1 rounded-lg bg-emerald-600 px-4 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-emerald-700 sm:flex-none">
                Start belronde
              </button>
            )}
          </div>
        </div>
      )}

      {/* Quick status triage */}
      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-0.5">
        {STATUS_QUICK_PILLS.map((pill) => {
          const count = pill.value === 'all'
            ? undefined
            : stats.statusBreakdown?.[pill.value];
          return (
            <ChoicePill
              key={pill.value}
              selected={statusFilter === pill.value}
              onClick={() => { setStatusFilter(pill.value); setPage(1); }}
              className="!min-h-9 !px-3 !py-1.5 !text-xs"
            >
              {pill.label}
              {typeof count === 'number' && (
                <span className="ml-1 tabular-nums opacity-70">{count}</span>
              )}
            </ChoicePill>
          );
        })}
      </div>

      {/* Active filter chips */}
      {activeFilterChips.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {activeFilterChips.map((chip) => (
            <button
              key={chip.key}
              type="button"
              onClick={chip.clear}
              className="inline-flex items-center gap-1 rounded-full border border-brand-purple/20 bg-brand-purple/5 px-2.5 py-1 text-[11px] font-medium text-brand-purple transition hover:bg-brand-purple/10"
            >
              {chip.label}
              <XMarkIcon className="h-3 w-3 opacity-70" />
            </button>
          ))}
          <button
            type="button"
            onClick={resetFilters}
            className="text-[11px] font-medium text-slate-400 hover:text-slate-600"
          >
            Wis alles
          </button>
        </div>
      )}

      {/* Results count */}
      <p className="text-xs text-slate-500">
        {total} {total === 1 ? 'lead' : 'leads'} gevonden
        {maxDistanceKm != null && (
          <span className="text-slate-400">
            {' '}· straal
            {hasCustomDistanceOrigin
              ? ` vanaf ${distanceOriginLabel || debouncedDistanceOriginPlace || 'gekozen referentie'}`
              : debouncedPlaats
                ? ` rondom ${distanceOriginLabel || debouncedPlaats}`
                : ' t.o.v. vestiging'}
            {' '}sluit leads zonder afstand uit
          </span>
        )}
      </p>

      {/* Data */}
      {loading ? (
        <TableSkeleton />
      ) : leads.length === 0 ? (
        <div className="rounded-xl border border-slate-200 bg-white py-16 text-center shadow-sm">
          <InboxIcon className="mx-auto mb-3 h-12 w-12 text-slate-300" />
          {hasActiveListFilters ? (
            <>
              <p className="font-medium text-slate-600">Geen leads met deze filters</p>
              <p className="mt-1 text-sm text-slate-400">Pas je filters aan of wis ze om meer leads te zien.</p>
              <button
                type="button"
                onClick={() => { resetFilters(); setSearch(''); setDebouncedSearch(''); }}
                className="mt-4 inline-flex items-center rounded-lg bg-brand-purple px-4 py-2 text-sm font-semibold text-white transition hover:bg-brand-purple/90"
              >
                Wis filters
              </button>
            </>
          ) : (
            <>
              <p className="font-medium text-slate-600">Nog geen leads</p>
              <p className="mt-1 text-sm text-slate-400">Zodra er leads voor u worden gegenereerd, verschijnen ze hier.</p>
            </>
          )}
        </div>
      ) : (
        <>
          {showLeadSelection && (showSelectAllBanner || selectAllFiltered) && (
            <SelectAllLeadsBanner
              pageCount={pageLeadIds.length}
              totalCount={total}
              selectAllFiltered={selectAllFiltered}
              onSelectAll={selectAllMatching}
              onClearAll={clearSelection}
            />
          )}

          {/* Desktop table */}
          <div className="hidden overflow-hidden rounded-xl border border-slate-200 bg-white shadow-sm md:block">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b border-slate-100 bg-slate-50/50">
                    {showLeadSelection && (
                      <th className="w-10 px-3 py-3">
                        <input
                          type="checkbox"
                          checked={allPageSelected}
                          ref={(el) => {
                            if (el) el.indeterminate = somePageSelected && !allPageSelected;
                          }}
                          onChange={(e) => togglePage(pageLeadIds, e.target.checked)}
                          className="h-4 w-4 rounded border-slate-300 text-brand-purple focus:ring-brand-purple/30"
                          aria-label="Selecteer alle leads op deze pagina"
                        />
                      </th>
                    )}
                    {[
                      { key: 'naam_klant', label: 'Naam' },
                      { key: 'plaatsnaam', label: 'Plaats' },
                      { key: 'distance_km', label: 'Afstand' },
                      { key: 'branch', label: 'Branche' },
                      { key: 'status', label: 'Status' },
                      { key: 'received_at', label: 'Datum' },
                    ].map(col => (
                      <th
                        key={col.key}
                        className="cursor-pointer px-4 py-3 text-left text-xs font-medium text-slate-500 transition hover:text-slate-700"
                        onClick={() => toggleSort(col.key)}
                      >
                        <span className="inline-flex items-center gap-1">
                          {col.label}
                          <ChevronUpDownIcon className={`h-3.5 w-3.5 ${sort === col.key ? 'text-brand-purple' : 'text-slate-300'}`} />
                        </span>
                      </th>
                    ))}
                    {canAssign && (
                      <th className="px-4 py-3 text-left text-xs font-medium text-slate-500">Toegewezen</th>
                    )}
                    <th className="px-4 py-3 text-left text-xs font-medium text-slate-500">Contact</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {leads.map(lead => (
                    <tr
                      key={lead.id}
                      onClick={() => setSelectedLead(lead)}
                      className={`cursor-pointer transition hover:bg-slate-50 ${isLeadSelected(lead.id) ? 'bg-brand-purple/5' : ''}`}
                    >
                      {showLeadSelection && (
                        <td className="px-3 py-3" onClick={(e) => e.stopPropagation()}>
                          <input
                            type="checkbox"
                            checked={isLeadSelected(lead.id)}
                            onChange={(e) => toggleLead(lead.id, e.target.checked, pageLeadIds)}
                            className="h-4 w-4 rounded border-slate-300 text-brand-purple focus:ring-brand-purple/30"
                            aria-label={`Selecteer ${lead.naam_klant || 'lead'}`}
                          />
                        </td>
                      )}
                      <td className="px-4 py-3">
                        <div className="min-w-0 space-y-1">
                          <div className="flex flex-wrap items-center gap-1.5">
                            <p className="font-medium text-slate-900">{lead.naam_klant || '-'}</p>
                            {lead.reclamation_status ? (
                              <ReclamationListBadge status={lead.reclamation_status} reason={lead.reclamation_reason} />
                            ) : null}
                            <BevestigingBadges b={lead.bevestiging} />
                          </div>
                          {lead.telefoonnummer && (
                            <p className="text-xs text-slate-400">{lead.telefoonnummer}</p>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-slate-600">{lead.plaatsnaam || '-'}</td>
                      <td className="px-4 py-3 tabular-nums">
                        {formatDistance(lead.distance_km)
                          ? <span className="text-slate-500">{formatDistance(lead.distance_km)}</span>
                          : <span className="text-slate-400" title="Geen coördinaten of doelgebied">Onbekend</span>}
                      </td>
                      <td className="px-4 py-3">
                        {(() => { const b = getBranch(lead.branch); return (
                          <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${b.light} ${b.text}`}>{b.name}</span>
                        ); })()}
                      </td>
                      <td className="px-4 py-3">
                        <select
                          value={lead.status}
                          onClick={(e) => e.stopPropagation()}
                          onChange={(e) => handleStatusUpdate(lead, e.target.value)}
                          className={`rounded-full border-0 px-2.5 py-0.5 text-[11px] font-medium outline-none ${STATUS_COLORS[lead.status] || 'bg-slate-100 text-slate-600'}`}
                        >
                          {statusOpties(lead.status).map(o => (
                            <option key={o.value} value={o.value}>{o.label}</option>
                          ))}
                        </select>
                      </td>
                      <td className="px-4 py-3 text-slate-500">
                        {(() => {
                          const d = formatLeadDateCell(
                            (typeof lead.received_at === 'string' && lead.received_at)
                              || lead.wervingsdatum
                              || null,
                          );
                          return (
                            <span title={d.absolute} className="whitespace-nowrap">
                              {d.relative}
                            </span>
                          );
                        })()}
                      </td>
                      {canAssign && (
                        <td className="px-4 py-3" onClick={(e) => e.stopPropagation()}>
                          <select
                            value={typeof lead.portal_user_id === 'string' ? lead.portal_user_id : ''}
                            disabled={assigning}
                            onChange={(e) => {
                              const v = e.target.value;
                              void handleSingleAssign(lead, v === '' ? null : v);
                            }}
                            className="max-w-[9.5rem] truncate rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 outline-none focus:border-brand-purple/50 disabled:opacity-50"
                            aria-label={`Wijs ${lead.naam_klant || 'lead'} toe`}
                          >
                            <option value="">Niet toegewezen</option>
                            {assigneeSelectOptions(
                              assignTeam,
                              typeof lead.portal_user_id === 'string' ? lead.portal_user_id : null,
                              typeof lead.portal_user_name === 'string' ? lead.portal_user_name : null,
                            ).map(m => (
                              <option key={m.id} value={m.id}>{m.name}</option>
                            ))}
                          </select>
                        </td>
                      )}
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1.5">
                          {lead.telefoonnummer && (
                            <a
                              href={`tel:${lead.telefoonnummer}`}
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-50 text-emerald-600 transition hover:bg-emerald-100"
                              title="Bellen"
                            >
                              <PhoneIcon className="h-3.5 w-3.5" />
                            </a>
                          )}
                          {lead.telefoonnummer && (
                            <a
                              href={whatsappUrl(lead.telefoonnummer)}
                              onClick={(e) => e.stopPropagation()}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-green-50 text-green-600 transition hover:bg-green-100"
                              title="WhatsApp"
                            >
                              <WhatsAppIcon className="h-3.5 w-3.5" />
                            </a>
                          )}
                          {lead.email && (
                            <a
                              href={`mailto:${lead.email}`}
                              onClick={(e) => e.stopPropagation()}
                              className="inline-flex h-7 w-7 items-center justify-center rounded-lg bg-blue-50 text-blue-600 transition hover:bg-blue-100"
                              title="E-mail"
                            >
                              <EnvelopeIcon className="h-3.5 w-3.5" />
                            </a>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>

          {/* Mobile cards */}
          <div className="space-y-3 md:hidden">
            {showLeadSelection && (
              <label className="flex items-center gap-2 rounded-lg border border-slate-200 bg-white px-3 py-2 text-sm text-slate-600">
                <input
                  type="checkbox"
                  checked={allPageSelected}
                  ref={(el) => {
                    if (el) el.indeterminate = somePageSelected && !allPageSelected;
                  }}
                  onChange={(e) => togglePage(pageLeadIds, e.target.checked)}
                  className="h-4 w-4 rounded border-slate-300 text-brand-purple"
                />
                Selecteer pagina
              </label>
            )}
            {leads.map(lead => (
              <div
                key={lead.id}
                onClick={() => setSelectedLead(lead)}
                className={`cursor-pointer rounded-xl border bg-white p-4 shadow-sm transition active:scale-[0.99] ${
                  isLeadSelected(lead.id) ? 'border-brand-purple/40 ring-1 ring-brand-purple/20' : 'border-slate-200'
                }`}
              >
                {showLeadSelection && (
                  <div className="mb-2 flex justify-end" onClick={(e) => e.stopPropagation()}>
                    <input
                      type="checkbox"
                      checked={isLeadSelected(lead.id)}
                      onChange={(e) => toggleLead(lead.id, e.target.checked, pageLeadIds)}
                      className="h-4 w-4 rounded border-slate-300 text-brand-purple"
                      aria-label={`Selecteer ${lead.naam_klant || 'lead'}`}
                    />
                  </div>
                )}
                <div className="mb-2 flex items-start justify-between gap-2">
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-1.5">
                      <p className="truncate font-semibold text-slate-900">{lead.naam_klant || '-'}</p>
                      {lead.reclamation_status ? (
                        <ReclamationListBadge status={lead.reclamation_status} reason={lead.reclamation_reason} />
                      ) : null}
                      <BevestigingBadges b={lead.bevestiging} />
                    </div>
                    {(lead.plaatsnaam || lead.postcode) && (
                      <p className="flex flex-wrap items-center gap-1 text-xs text-slate-500">
                        <MapPinIcon className="h-3 w-3 shrink-0" />
                        <span className="truncate">{[lead.postcode, lead.huisnummer, lead.plaatsnaam].filter(Boolean).join(', ')}{lead.provincie ? ` (${lead.provincie})` : ''}</span>
                        {formatDistance(lead.distance_km) && (
                          <span className="shrink-0 text-slate-400">&middot; {formatDistance(lead.distance_km)}</span>
                        )}
                      </p>
                    )}
                  </div>
                  <select
                    value={lead.status}
                    onClick={(e) => e.stopPropagation()}
                    onChange={(e) => handleStatusUpdate(lead, e.target.value)}
                    className={`rounded-full border-0 px-2.5 py-1 text-[11px] font-medium outline-none ${STATUS_COLORS[lead.status] || 'bg-slate-100 text-slate-600'}`}
                  >
                    {statusOpties(lead.status).map(o => (
                      <option key={o.value} value={o.value}>{o.label}</option>
                    ))}
                  </select>
                </div>
                <div className="mb-3 flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  {(() => { const b = getBranch(lead.branch); return (
                    <span className={`rounded-full px-2 py-0.5 text-[10px] font-medium ${b.light} ${b.text}`}>{b.name}</span>
                  ); })()}
                  <span className="flex items-center gap-1" title={formatDate(lead.received_at || lead.wervingsdatum)}>
                    <CalendarDaysIcon className="h-3 w-3" />
                    {formatRelativeLeadDate(lead.received_at || lead.wervingsdatum)}
                  </span>
                  {canAssign && (
                    <select
                      value={typeof lead.portal_user_id === 'string' ? lead.portal_user_id : ''}
                      disabled={assigning}
                      onClick={(e) => e.stopPropagation()}
                      onChange={(e) => {
                        const v = e.target.value;
                        void handleSingleAssign(lead, v === '' ? null : v);
                      }}
                      className="max-w-[9rem] truncate rounded-full border-0 bg-slate-100 px-2 py-0.5 text-[10px] font-medium text-slate-600 outline-none disabled:opacity-50"
                      aria-label={`Wijs ${lead.naam_klant || 'lead'} toe`}
                    >
                      <option value="">Niet toegewezen</option>
                      {assigneeSelectOptions(
                        assignTeam,
                        typeof lead.portal_user_id === 'string' ? lead.portal_user_id : null,
                        typeof lead.portal_user_name === 'string' ? lead.portal_user_name : null,
                      ).map(m => (
                        <option key={m.id} value={m.id}>{m.name}</option>
                      ))}
                    </select>
                  )}
                </div>
                <div className="flex gap-2">
                  {lead.telefoonnummer && (
                    <a
                      href={`tel:${lead.telefoonnummer}`}
                      onClick={(e) => e.stopPropagation()}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-emerald-50 py-2.5 text-xs font-medium text-emerald-700 transition active:bg-emerald-100"
                    >
                      <PhoneIcon className="h-3.5 w-3.5" /> Bellen
                    </a>
                  )}
                  {lead.telefoonnummer && (
                    <a
                      href={whatsappUrl(lead.telefoonnummer)}
                      onClick={(e) => e.stopPropagation()}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-green-50 py-2.5 text-xs font-medium text-green-700 transition active:bg-green-100"
                    >
                      <WhatsAppIcon className="h-3.5 w-3.5" /> WhatsApp
                    </a>
                  )}
                  {lead.email && (
                    <a
                      href={`mailto:${lead.email}`}
                      onClick={(e) => e.stopPropagation()}
                      className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-blue-50 py-2.5 text-xs font-medium text-blue-700 transition active:bg-blue-100"
                    >
                      <EnvelopeIcon className="h-3.5 w-3.5" /> E-mail
                    </a>
                  )}
                </div>
              </div>
            ))}
          </div>

          {/* Pagination */}
          {total > 0 && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-xs text-slate-500">
                <span>Per pagina:</span>
                <select
                  value={pageSize}
                  onChange={(e) => {
                    const next = parseInt(e.target.value, 10);
                    setPageSize(next);
                    setPage(1);
                    if (typeof window !== 'undefined') {
                      window.localStorage.setItem('portalLeadsPageSize', String(next));
                    }
                  }}
                  className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-xs text-slate-700 focus:border-brand-navy focus:outline-none"
                  aria-label="Aantal leads per pagina"
                >
                  {[25, 50, 100, 200].map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
              </div>
              {totalPages > 1 && (
                <div className="flex items-center gap-3">
                  <p className="text-xs text-slate-500">
                    Pagina {page} van {totalPages}
                  </p>
                  <div className="flex gap-1">
                    <button
                      onClick={() => setPage(p => Math.max(1, p - 1))}
                      disabled={page <= 1}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-50 disabled:opacity-40"
                    >
                      <ChevronLeftIcon className="h-4 w-4" />
                    </button>
                    <button
                      onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                      disabled={page >= totalPages}
                      className="inline-flex h-9 w-9 items-center justify-center rounded-lg border border-slate-200 text-slate-600 transition hover:bg-slate-50 disabled:opacity-40"
                    >
                      <ChevronRightIcon className="h-4 w-4" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {(selectedCount > 0 && (canExport || canAssign || canEditStatus || (isOwner && crmReady && crmLabel))) && (
            <LeadSelectionBar
              selectedCount={selectedCount}
              crmLabel={isOwner && crmReady ? crmLabel : null}
              canExport={canExport}
              canAssign={canAssign}
              canEditStatus={canEditStatus}
              teamMembers={assignTeam}
              statusOptions={statusOpties().filter((o) => o.value !== 'terugbellen').map((o) => ({
                value: o.value,
                label: o.label,
              }))}
              onClear={clearSelection}
              onSync={isOwner && crmReady && crmLabel ? handleCrmBackfill : undefined}
              onExport={canExport ? handleExportFromSelection : undefined}
              onAssign={canAssign ? handleBulkAssign : undefined}
              onBulkStatus={canEditStatus ? handleBulkStatus : undefined}
              syncing={crmBackfillSyncing}
              assigning={assigning}
              statusUpdating={statusUpdating}
            />
          )}
        </>
      )}

      {/* Lead detail slide-over (portalled to body for correct fixed positioning) */}
      {typeof document !== 'undefined' && createPortal(
        <AnimatePresence>
          {selectedLead && (
            <LeadDetailPanel
              lead={selectedLead}
              branchConfig={branchMap[selectedLead.branch]}
              getBranch={getBranch}
              onClose={() => setSelectedLead(null)}
              onStatusChange={(s) => handleStatusUpdate(selectedLead, s)}
              onNotesChange={(n) => handleNotesUpdate(selectedLead, n)}
              canAssign={canAssign}
              teamMembers={assignTeam}
              assigning={assigning}
              onAssign={(portalUserId) => handleSingleAssign(selectedLead, portalUserId)}
              canGoPrev={selectedLeadIndex > 0}
              canGoNext={selectedLeadIndex >= 0 && selectedLeadIndex < leads.length - 1}
              onPrev={() => goToAdjacentLead(-1)}
              onNext={() => goToAdjacentLead(1)}
              positionLabel={
                selectedLeadIndex >= 0
                  ? `${selectedLeadIndex + 1} / ${leads.length}`
                  : undefined
              }
              distanceOriginLabel={distanceOriginLabel}
              showToast={showToast}
            />
          )}
        </AnimatePresence>,
        document.body,
      )}

      {/* Export wizard */}
      <ExportWizard
        open={showExportWizard}
        onClose={() => {
          setShowExportWizard(false);
          setExportSelection(null);
        }}
        filters={exportFilters}
        totalLeads={exportCount || total}
        customerName={customer.name}
        branchFields={branchFieldsForExport}
        exportSelection={exportSelection}
        showToast={showToast}
      />

      <AnimatePresence>
        {schedulePromptLead && !showBookFromLead && (
          <LeadAppointmentSchedulePrompt
            lead={schedulePromptLead}
            branchLabel={getBranch(schedulePromptLead.branch).name}
            canSchedule={canScheduleAppointments}
            onSchedule={() => setShowBookFromLead(true)}
            onDismiss={dismissSchedulePrompt}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {geenGehoorLead && (
          <GeenGehoorVraag
            key={geenGehoorLead.id}
            naam={geenGehoorLead.naam_klant}
            onPlan={() => { terugbel.plan({ lead_id: geenGehoorLead.id, naam: geenGehoorLead.naam_klant }); setGeenGehoorLead(null); }}
            onSluit={() => setGeenGehoorLead(null)}
          />
        )}
      </AnimatePresence>

      {belronde && (
        <Belronde
          soort={belronde}
          getBranch={getBranch}
          onSluit={(gewijzigd) => {
            setBelronde(null);
            if (gewijzigd) { void fetchLeads(); void fetchStats(true); }
          }}
          onAfspraak={(l) => naAfspraak(l as unknown as Lead)}
          onOpenLead={(l) => {
            setBelronde(null);
            void fetchLeads();
            void fetchStats(true);
            setSelectedLead(l as unknown as Lead);
            showToast('Belronde gestopt. Dien hieronder de reclamatie in en start daarna de belronde opnieuw.');
          }}
        />
      )}

      {showBookFromLead && schedulePromptLead && (
        <BookAppointmentModal
          customer={customer}
          team={agendaTeam}
          canViewAll={canViewAllAppointments}
          portalUser={portalUser}
          initialStart={bookAppointmentInitialStart}
          initialPortalUserId={
            canViewAllAppointments
              ? (typeof schedulePromptLead.portal_user_id === 'string'
                  ? schedulePromptLead.portal_user_id
                  : null)
              : portalUser?.id ?? null
          }
          initialLead={leadRowToAppointmentPrefill(schedulePromptLead as unknown as Record<string, unknown>)}
          onClose={dismissSchedulePrompt}
          onCreated={(startsAt) => {
            /* Bij een afspraakpartner telt de agendadatum meteen als afspraakdatum. */
            if (startsAt && afspraakDoetMee(schedulePromptLead.branch)) {
              void afspraakResultaten.opslaan(schedulePromptLead.id, { afspraak_op: nlMoment(new Date(startsAt)).datum });
            }
            dismissSchedulePrompt();
            showToast('Afspraak ingepland in je agenda');
          }}
        />
      )}

      {/* Settings slide-over (portalled to body) */}
      {typeof document !== 'undefined' && createPortal(
        <AnimatePresence>
          {showSettings && (
            <SettingsPanel
              emailNotifications={emailNotifications}
              notificationFrequency={notificationFrequency}
              onSave={saveNotifPrefs}
              onClose={() => setShowSettings(false)}
              showToast={showToast}
            />
          )}
        </AnimatePresence>,
        document.body,
      )}
    </div>
  );
}

function LeadDetailPanel({
  lead,
  branchConfig,
  getBranch,
  onClose,
  onStatusChange,
  onNotesChange,
  canAssign,
  teamMembers,
  assigning,
  onAssign,
  canGoPrev,
  canGoNext,
  onPrev,
  onNext,
  positionLabel,
  distanceOriginLabel,
  showToast,
}: {
  lead: Lead;
  branchConfig?: BranchConfig;
  getBranch: (slug: string) => { name: string; light: string; text: string; fields: BranchField[] };
  onClose: () => void;
  onStatusChange: (s: string) => void;
  onNotesChange: (n: string) => void;
  canAssign?: boolean;
  teamMembers?: { id: string; name: string }[];
  assigning?: boolean;
  onAssign?: (portalUserId: string | null) => void;
  canGoPrev?: boolean;
  canGoNext?: boolean;
  onPrev?: () => void;
  onNext?: () => void;
  positionLabel?: string;
  distanceOriginLabel?: string | null;
  showToast: (msg: string) => void;
}) {
  const [notes, setNotes] = useState(lead.notities || '');
  const [notesDirty, setNotesDirty] = useState(false);

  useEffect(() => {
    setNotes(lead.notities || '');
    setNotesDirty(false);
  }, [lead.id, lead.notities]);

  const saveNotes = () => {
    onNotesChange(notes);
    setNotesDirty(false);
  };

  const terugbel = useTerugbellen();
  const terugbelMoment = terugbel.momenten.find((m) => m.lead_id === lead.id) ?? null;
  const afspraakResultaten = useAfspraakResultaten();
  const afspraakRij = afspraakResultaten.perLead.get(lead.id);
  /* Alleen afspraken die meedoen (de server houdt de grens van 6 december aan). */
  const toonAfspraak = afspraakResultaten.doetMee(lead.branch) && Boolean(afspraakRij);

  const requestClose = () => {
    if (notesDirty) {
      const discard = confirm('Je hebt niet-opgeslagen notities. Toch sluiten zonder op te slaan?');
      if (!discard) return;
    }
    onClose();
  };

  const navigate = (dir: 'prev' | 'next') => {
    if (notesDirty) {
      const ok = confirm('Je hebt niet-opgeslagen notities. Doorgaan zonder op te slaan?');
      if (!ok) return;
      setNotesDirty(false);
    }
    if (dir === 'prev') onPrev?.();
    else onNext?.();
  };

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        requestClose();
      }
      if (e.key === 'ArrowLeft' && canGoPrev) {
        e.preventDefault();
        navigate('prev');
      }
      if (e.key === 'ArrowRight' && canGoNext) {
        e.preventDefault();
        navigate('next');
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only rebind on nav/dirty flags
  }, [notesDirty, canGoPrev, canGoNext]);

  const [copiedField, setCopiedField] = useState<string | null>(null);

  const copyField = (value: string, label: string) => {
    navigator.clipboard.writeText(value);
    setCopiedField(label);
    setTimeout(() => setCopiedField(null), 1500);
  };

  const copyContactInfo = () => {
    const lines = [
      lead.naam_klant,
      lead.telefoonnummer,
      lead.email,
      [lead.postcode, lead.huisnummer, lead.plaatsnaam, lead.provincie].filter(Boolean).join(', '),
    ].filter(Boolean);
    navigator.clipboard.writeText(lines.join('\n'));
    showToast('Alle contactgegevens gekopieerd');
  };

  const bInfo = getBranch(lead.branch);
  const branchFields = (branchConfig?.branch_fields || []).map(f => {
    const val = lead.custom_fields?.[f.key] || (lead as Record<string, unknown>)[f.key] as string || '';
    return { label: f.label, value: val };
  });
  const mapsUrl = mapsUrlForLead({
    postcode: lead.postcode,
    huisnummer: lead.huisnummer,
    plaatsnaam: lead.plaatsnaam,
    provincie: lead.provincie,
    land: typeof lead.land === 'string' ? lead.land : null,
  });
  const receivedLabel = formatLeadDateCell(
    (typeof lead.received_at === 'string' && lead.received_at) || lead.wervingsdatum || null,
  );

  return (
    <>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-50 bg-black/30 backdrop-blur-sm"
        onClick={requestClose}
      />
      <motion.div
        initial={{ x: '100%' }}
        animate={{ x: 0 }}
        exit={{ x: '100%' }}
        transition={{ type: 'spring', damping: 28, stiffness: 300 }}
        drag="x"
        dragConstraints={{ left: 0, right: 0 }}
        dragElastic={{ left: 0, right: 0.5 }}
        dragDirectionLock
        onDragEnd={(_, info) => {
          if (info.offset.x > 80 || info.velocity.x > 300) requestClose();
        }}
        className="fixed inset-y-0 right-0 z-[60] flex w-full max-w-md flex-col bg-white shadow-2xl"
      >
        {/* Swipe indicator - mobile */}
        <div className="flex justify-center pt-2 md:hidden">
          <div className="h-1 w-10 rounded-full bg-slate-200" />
        </div>

        {/* Header */}
        <div className="shrink-0 border-b border-slate-100 bg-white">
          <div className="h-[3px] bg-warmeleads-gradient" />
          <div className="flex items-center justify-between gap-3 px-5 py-4">
            <div className="min-w-0">
              <h2 className="text-lg font-bold text-slate-900">{lead.naam_klant || 'Lead details'}</h2>
              <p className="text-xs text-slate-500" title={receivedLabel.absolute}>
                {bInfo.name} &middot; {receivedLabel.relative}
                {receivedLabel.absolute !== '-' ? ` (${receivedLabel.absolute})` : ''}
              </p>
              {lead.reclamation_status ? (
                <div className="mt-2">
                  <ReclamationListBadge status={lead.reclamation_status} reason={lead.reclamation_reason} />
                </div>
              ) : null}
            </div>
            <div className="flex shrink-0 items-center gap-1">
              <button
                type="button"
                onClick={() => navigate('prev')}
                disabled={!canGoPrev}
                className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 disabled:opacity-30"
                title="Vorige lead"
                aria-label="Vorige lead"
              >
                <ChevronLeftIcon className="h-5 w-5" />
              </button>
              {positionLabel && (
                <span className="min-w-[3rem] text-center text-[11px] tabular-nums text-slate-400">
                  {positionLabel}
                </span>
              )}
              <button
                type="button"
                onClick={() => navigate('next')}
                disabled={!canGoNext}
                className="rounded-lg p-2 text-slate-400 hover:bg-slate-100 disabled:opacity-30"
                title="Volgende lead"
                aria-label="Volgende lead"
              >
                <ChevronRightIcon className="h-5 w-5" />
              </button>
              <button onClick={requestClose} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100">
                <XMarkIcon className="h-5 w-5" />
              </button>
            </div>
          </div>
        </div>

        {/* Scrollable content */}
        <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
          <div className="space-y-5 p-5">
            {/* Status */}
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Status</label>
              <select
                value={lead.status}
                onChange={(e) => onStatusChange(e.target.value)}
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700 outline-none focus:border-brand-purple/50"
              >
                {STATUS_OPTIONS.filter(o => o.value !== 'all' && (o.value !== 'terugbellen' || terugbel.aan || lead.status === 'terugbellen')).map(o => (
                  <option key={o.value} value={o.value}>{o.label}</option>
                ))}
              </select>
              {terugbelMoment && (
                <div className="mt-2 flex items-center justify-between gap-2 rounded-lg bg-sky-50 px-3 py-2 text-sm text-sky-800">
                  <span className="min-w-0">Terugbellen <strong>{momentLabel(terugbelMoment.terug_op)}</strong>{terugbelMoment.notitie ? <span className="block truncate text-xs text-sky-700/80">{terugbelMoment.notitie}</span> : null}</span>
                  <button type="button" onClick={() => terugbel.plan({ lead_id: lead.id, naam: lead.naam_klant })} className="shrink-0 text-xs font-semibold text-sky-700 hover:underline">Verzetten</button>
                </div>
              )}
            </div>

            {toonAfspraak && (
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-500">Afspraak{afspraakResultaten.klant ? ` voor ${afspraakResultaten.klant}` : ''}</label>
                <div className="rounded-xl border border-slate-100 bg-slate-50 p-3">
                  <ResultaatBediening leadId={lead.id} rij={afspraakRij} />
                </div>
              </div>
            )}

            {canAssign && onAssign && (
              <div>
                <label className="mb-1.5 block text-xs font-medium text-slate-500">Toegewezen aan</label>
                <select
                  value={typeof lead.portal_user_id === 'string' ? lead.portal_user_id : ''}
                  disabled={assigning}
                  onChange={(e) => {
                    const v = e.target.value;
                    onAssign(v === '' ? null : v);
                  }}
                  className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700 outline-none focus:border-brand-purple/50 disabled:opacity-50"
                >
                  <option value="">Niet toegewezen (beschikbaar voor iedereen)</option>
                  {assigneeSelectOptions(
                    teamMembers || [],
                    typeof lead.portal_user_id === 'string' ? lead.portal_user_id : null,
                    typeof lead.portal_user_name === 'string' ? lead.portal_user_name : null,
                  ).map(m => (
                    <option key={m.id} value={m.id}>{m.name}</option>
                  ))}
                </select>
                <p className="mt-1 text-[11px] text-slate-400">
                  Agents in handmatige modus ontvangen alleen leads die je hier toewijst.
                </p>
              </div>
            )}

            <BevestigingBlok b={lead.bevestiging} />

            {/* Contact info */}
            <div>
              <div className="mb-2 flex items-center justify-between">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-slate-400">Contactgegevens</h3>
                <button
                  onClick={copyContactInfo}
                  className="inline-flex items-center gap-1 rounded-md px-2.5 py-1.5 text-xs font-medium text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
                >
                  <ClipboardDocumentIcon className="h-3.5 w-3.5" />
                  Kopieer alles
                </button>
              </div>
              <div className="divide-y divide-slate-100 rounded-xl border border-slate-100 bg-slate-50">
                {lead.telefoonnummer && (
                  <div className="flex items-center gap-3 px-4 py-3">
                    <PhoneIcon className="h-4 w-4 shrink-0 text-slate-400" />
                    <a href={`tel:${lead.telefoonnummer}`} className="min-w-0 flex-1 truncate text-sm text-slate-700 hover:text-brand-purple">
                      {lead.telefoonnummer}
                    </a>
                    <div className="flex shrink-0 items-center gap-1">
                      <a href={whatsappUrl(lead.telefoonnummer)} target="_blank" rel="noopener noreferrer"
                        className="rounded-md bg-green-50 p-2 text-green-600 transition hover:bg-green-100" title="WhatsApp">
                        <WhatsAppIcon className="h-4 w-4" />
                      </a>
                      <button onClick={() => copyField(lead.telefoonnummer, 'tel')}
                        className={`rounded-md p-2 transition ${copiedField === 'tel' ? 'bg-emerald-50 text-emerald-600' : 'bg-slate-100 text-slate-400 hover:bg-slate-200 hover:text-slate-600'}`}
                        title="Kopieer telefoonnummer">
                        {copiedField === 'tel' ? <ClipboardDocumentCheckIcon className="h-4 w-4" /> : <ClipboardDocumentIcon className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>
                )}
                {lead.email && (
                  <div className="flex items-center gap-3 px-4 py-3">
                    <EnvelopeIcon className="h-4 w-4 shrink-0 text-slate-400" />
                    <a href={`mailto:${lead.email}`} className="min-w-0 flex-1 truncate text-sm text-slate-700 hover:text-brand-purple">
                      {lead.email}
                    </a>
                    <button onClick={() => copyField(lead.email, 'email')}
                      className={`shrink-0 rounded-md p-2 transition ${copiedField === 'email' ? 'bg-emerald-50 text-emerald-600' : 'bg-slate-100 text-slate-400 hover:bg-slate-200 hover:text-slate-600'}`}
                      title="Kopieer e-mailadres">
                      {copiedField === 'email' ? <ClipboardDocumentCheckIcon className="h-4 w-4" /> : <ClipboardDocumentIcon className="h-4 w-4" />}
                    </button>
                  </div>
                )}
                {lead.naam_klant && (
                  <div className="flex items-center gap-3 px-4 py-3">
                    <UserGroupIcon className="h-4 w-4 shrink-0 text-slate-400" />
                    <span className="min-w-0 flex-1 truncate text-sm text-slate-700">{lead.naam_klant}</span>
                    <button onClick={() => copyField(lead.naam_klant, 'naam')}
                      className={`shrink-0 rounded-md p-2 transition ${copiedField === 'naam' ? 'bg-emerald-50 text-emerald-600' : 'bg-slate-100 text-slate-400 hover:bg-slate-200 hover:text-slate-600'}`}
                      title="Kopieer naam">
                      {copiedField === 'naam' ? <ClipboardDocumentCheckIcon className="h-4 w-4" /> : <ClipboardDocumentIcon className="h-4 w-4" />}
                    </button>
                  </div>
                )}
                {(lead.postcode || lead.plaatsnaam) && (() => {
                  const adres = [lead.postcode, lead.huisnummer, lead.plaatsnaam, lead.provincie].filter(Boolean).join(', ');
                  const dist = formatDistance(lead.distance_km);
                  return (
                    <div className="flex items-center gap-3 px-4 py-3">
                      <MapPinIcon className="h-4 w-4 shrink-0 text-slate-400" />
                      <div className="min-w-0 flex-1">
                        <span className="block truncate text-sm text-slate-700">{adres}</span>
                        <span className="text-xs text-slate-400">
                          {dist
                            ? `${dist} van ${distanceOriginLabel || 'je targetplaats'}`
                            : 'Afstand onbekend'}
                        </span>
                      </div>
                      <div className="flex shrink-0 items-center gap-1">
                        {mapsUrl && (
                          <a
                            href={mapsUrl}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="rounded-md bg-sky-50 p-2 text-sky-600 transition hover:bg-sky-100"
                            title="Open in Google Maps"
                          >
                            <MapPinIcon className="h-4 w-4" />
                          </a>
                        )}
                        <button onClick={() => copyField(adres, 'adres')}
                          className={`rounded-md p-2 transition ${copiedField === 'adres' ? 'bg-emerald-50 text-emerald-600' : 'bg-slate-100 text-slate-400 hover:bg-slate-200 hover:text-slate-600'}`}
                          title="Kopieer adres">
                          {copiedField === 'adres' ? <ClipboardDocumentCheckIcon className="h-4 w-4" /> : <ClipboardDocumentIcon className="h-4 w-4" />}
                        </button>
                      </div>
                    </div>
                  );
                })()}
              </div>
            </div>

            {/* Branch-specific fields */}
            {branchFields.length > 0 && (
              <div>
                <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
                  {bInfo.name} details
                </h3>
                <div className="space-y-1.5 rounded-xl border border-slate-100 bg-slate-50 p-4">
                  {branchFields.map(f => f.value ? (
                    <div key={f.label} className="flex justify-between gap-3 text-sm">
                      <span className="shrink-0 text-slate-500">{f.label}</span>
                      <span className="min-w-0 break-words text-right font-medium text-slate-700">{f.value}</span>
                    </div>
                  ) : null)}
                  {branchFields.every(f => !f.value) && (
                    <p className="text-xs text-slate-400">Geen specifieke details beschikbaar</p>
                  )}
                </div>
              </div>
            )}

            {/* Feedback */}
            <LeadFeedback leadId={lead.id} showToast={showToast} />

            {/* Reclamatie */}
            <LeadReclamation leadId={lead.id} showToast={showToast} />

            {/* Notes */}
            <div>
              <label className="mb-1.5 block text-xs font-medium text-slate-500">Notities</label>
              <textarea
                value={notes}
                onChange={(e) => { setNotes(e.target.value); setNotesDirty(true); }}
                rows={4}
                placeholder="Voeg hier je notities toe..."
                className="w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-700 outline-none focus:border-brand-purple/50"
              />
              {notesDirty && (
                <button
                  onClick={saveNotes}
                  className="mt-2 rounded-lg bg-button-gradient px-4 py-2 text-sm font-bold text-white shadow-sm"
                >
                  Notities opslaan
                </button>
              )}
            </div>

          </div>
        </div>
      </motion.div>
    </>
  );
}

function BatchConversionCard({
  showDemoPortal,
  batchesLoading,
  unpaidBatches,
  progressBatch,
  latestHistoricalBatchId,
  progressPct,
  shouldUpsell,
  payingBatch,
  onPayBatch,
  onOpenOverview,
  customer,
  btwRate,
}: {
  showDemoPortal: boolean;
  batchesLoading: boolean;
  unpaidBatches: Batch[];
  progressBatch: Batch | null;
  latestHistoricalBatchId: string | null;
  progressPct: number;
  shouldUpsell: boolean;
  payingBatch: string | null;
  onPayBatch: (batchId: string) => void;
  onOpenOverview: () => void;
  customer: { country?: string | null; vat_id?: string | null; reverse_charge?: boolean };
  btwRate: number;
}) {
  if (batchesLoading) {
    return (
      <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4">
        <div className="space-y-2.5">
          <div className="h-4 w-24 animate-pulse rounded bg-slate-100" />
          <div className="h-2.5 w-full animate-pulse rounded-full bg-slate-100" />
          <div className="h-10 w-full animate-pulse rounded-lg bg-slate-100 sm:w-56" />
        </div>
      </div>
    );
  }

  const pendingSection =
    unpaidBatches.length > 0 ? (
      <PortalPendingBatchesCard
        batches={unpaidBatches}
        btwRate={btwRate}
        payingBatchId={payingBatch}
        onPay={onPayBatch}
      />
    ) : null;

  if (!progressBatch) {
    if (pendingSection) {
      return <div className="space-y-3">{pendingSection}</div>;
    }
    if (showDemoPortal) {
      return (
        <div className="rounded-xl border border-brand-purple/25 bg-gradient-to-r from-brand-purple/[0.06] via-brand-pink/[0.05] to-brand-orange/[0.05] p-3 sm:p-4">
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1 rounded-full bg-brand-purple/10 px-2.5 py-1 text-[11px] font-semibold text-brand-purple">
                <SparklesIcon className="h-3.5 w-3.5" />
                Demo modus
              </div>
              <p className="mt-2 text-sm font-semibold text-slate-900">Je test momenteel met demo leads</p>
              <p className="mt-0.5 text-xs text-slate-600">Bestel je eerste batch om direct echte leads te ontvangen.</p>
            </div>
            <Link
              href="/portal/bestellen"
              className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-button-gradient px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-brand-orange/20 transition hover:brightness-105"
            >
              <ShoppingCartIcon className="h-4 w-4" />
              Bestel je eerste batch
            </Link>
          </div>
        </div>
      );
    }
    const hasBatchHistory = !!latestHistoricalBatchId;
    const emptyStateTitle = hasBatchHistory ? 'Geen actieve batch' : 'Nog geen batch actief';
    const emptyStateDescription = hasBatchHistory
      ? 'Je vorige batch is afgerond. Start direct je volgende instroom.'
      : 'Start direct je eerste batch om instroom te activeren.';
    const emptyStateCtaLabel = hasBatchHistory ? 'Bestel je volgende batch' : 'Bestel je eerste batch';
    const emptyStateCtaHref = hasBatchHistory
      ? `/portal/bestellen?batch=${latestHistoricalBatchId}`
      : '/portal/bestellen';

    return (
      <div className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm sm:p-4">
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div>
            <p className="text-sm font-semibold text-slate-900">{emptyStateTitle}</p>
            <p className="mt-0.5 text-xs text-slate-500">{emptyStateDescription}</p>
          </div>
          <Link
            href={emptyStateCtaHref}
            className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-button-gradient px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-brand-orange/20 transition hover:brightness-105"
          >
            <ShoppingCartIcon className="h-4 w-4" />
            {emptyStateCtaLabel}
          </Link>
        </div>
      </div>
    );
  }

  const batchId = typeof progressBatch.id === 'string' ? progressBatch.id : null;
  const branchLabel = String(progressBatch.branch_name || progressBatch.branch || 'Batch');
  const isApptProduct = progressBatch.batch_product === 'appointments';
  const delivered = Math.min(
    Number(progressBatch.leads_delivered || 0),
    Number(progressBatch.batch_size || 0),
  );
  const size = Number(progressBatch.batch_size || 0);
  const statusTone = shouldUpsell
    ? 'border-brand-purple/30 bg-brand-purple/[0.04]'
    : 'border-slate-200 bg-white';
  const progressTone = shouldUpsell
    ? 'from-brand-purple to-brand-pink'
    : 'from-brand-purple/70 to-brand-pink/70';

  return (
    <div className="space-y-3">
      {pendingSection}
      <div className={`rounded-xl p-3 shadow-sm sm:p-4 ${statusTone}`}>
      <div className="flex flex-col gap-3">
        {showDemoPortal && (
          <div className="rounded-lg border border-brand-purple/25 bg-white/90 px-3 py-2 text-[11px] leading-relaxed text-slate-600">
            <span className="font-semibold text-brand-purple">Demo modus:</span>{' '}
            {isApptProduct
              ? 'Je ziet nog voorbeeldleads op het Leads-tabblad. Betaal je afspraak-batch om live te gaan met afspraken.'
              : 'Je ziet nog voorbeeldleads in het overzicht. Na betaling van openstaande batches start levering met echte leads.'}
          </div>
        )}
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0">
            <div className="inline-flex items-center gap-1 rounded-full bg-slate-900/5 px-2.5 py-1 text-[11px] font-semibold text-slate-700">
              <BoltIcon className="h-3.5 w-3.5" />
              {branchLabel}
            </div>
            <p className="mt-2 text-sm font-semibold text-slate-900">
              {shouldUpsell
                ? isApptProduct
                  ? 'Afspraak-batch bijna vol'
                  : 'Batch bijna afgerond'
                : isApptProduct
                  ? 'Afspraak-batch actief'
                  : 'Batch actief'}
            </p>
            <p className="mt-0.5 text-xs text-slate-600">
              {shouldUpsell
                ? isApptProduct
                  ? 'Plan tijdig een vervolg zodat je agenda gevuld blijft.'
                  : 'Bijna klaar - voorkom een gat in je instroom.'
                : isApptProduct
                  ? 'Volg je voortgang in Agenda / Bestellen (afspraken).'
                  : 'Volg je voortgang en houd grip op je planning.'}
            </p>
          </div>
          <div className="text-right">
            <p className="text-xs font-medium text-slate-500">Voortgang</p>
            <p className="text-base font-bold text-slate-900">
              {delivered} / {size}{' '}
              <span className="text-xs font-semibold text-slate-500">{isApptProduct ? 'afspraken' : 'leads'}</span>
            </p>
          </div>
        </div>

        <div>
          <div className="mb-1.5 flex items-center justify-between text-[11px] font-medium text-slate-500">
            <span>{progressPct}% geleverd</span>
            {Number(progressBatch.leads_per_day || 0) > 0 && (
              <span>Max {Number(progressBatch.leads_per_day)} per dag</span>
            )}
          </div>
          <div className="h-2.5 overflow-hidden rounded-full bg-slate-200/70">
            <div
              className={`h-full rounded-full bg-gradient-to-r ${progressTone}`}
              style={{ width: `${progressPct}%` }}
            />
          </div>
          <PlanningMelding planning={progressBatch.planning} />
        </div>

        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          {shouldUpsell ? (
            <Link
              href={batchId ? `/portal/bestellen?batch=${batchId}` : '/portal/bestellen'}
              className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg bg-button-gradient px-4 py-2.5 text-sm font-semibold text-white shadow-lg shadow-brand-orange/20 transition hover:brightness-105"
            >
              <ShoppingCartIcon className="h-4 w-4" />
              Nieuwe batch bestellen
            </Link>
          ) : (
            <button
              onClick={onOpenOverview}
              className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-slate-300 bg-white px-4 py-2.5 text-sm font-semibold text-slate-700 transition hover:bg-slate-50"
            >
              <ClockIcon className="h-4 w-4" />
              Bekijk batchdetails
            </button>
          )}
          <button
            onClick={onOpenOverview}
            className="inline-flex min-h-11 items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white/80 px-4 py-2.5 text-sm font-semibold text-slate-600 transition hover:bg-white"
          >
            Overzicht
            <ChevronRightIcon className="h-4 w-4" />
          </button>
        </div>
      </div>
      </div>
    </div>
  );
}

function OverviewDetailPanel({
  open,
  onClose,
  customer,
  showDemoPortal,
  unpaidBatches,
  progressBatch,
  batchesLoading,
  stats,
  statsLoading,
  conversionRate,
  hasUnpaidBatch,
  onPayBatch,
  payingBatch,
  onViewNewLeads,
  getBranch,
  btwRate,
}: {
  open: boolean;
  onClose: () => void;
  customer: { demo_mode: boolean };
  showDemoPortal: boolean;
  unpaidBatches: Batch[];
  progressBatch: Batch | null;
  batchesLoading: boolean;
  stats: Stats;
  statsLoading: boolean;
  conversionRate: number;
  hasUnpaidBatch: boolean;
  onPayBatch: (batchId: string) => void;
  payingBatch: string | null;
  onViewNewLeads: () => void;
  getBranch: (slug: string) => { name: string; light: string; text: string };
  btwRate: number;
}) {
  const showBatchSection =
    batchesLoading || unpaidBatches.length > 0 || progressBatch != null || !showDemoPortal;

  return (
    <AnimatePresence>
      {open && (
        <>
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="fixed inset-0 z-[70] bg-black/35 backdrop-blur-sm"
            onClick={onClose}
          />
          <motion.div
            initial={{ y: '100%' }}
            animate={{ y: 0 }}
            exit={{ y: '100%' }}
            transition={{ type: 'spring', damping: 30, stiffness: 280 }}
            className="fixed inset-x-0 bottom-0 z-[80] flex max-h-[84vh] flex-col overflow-hidden rounded-t-2xl border border-slate-200 bg-white shadow-2xl md:inset-y-0 md:right-0 md:left-auto md:max-h-full md:w-[560px] md:rounded-none md:rounded-l-2xl"
          >
        <div className="border-b border-slate-100 px-4 py-3 md:px-5">
          <div className="mx-auto mb-2 h-1 w-10 rounded-full bg-slate-200 md:hidden" />
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-semibold text-slate-900">Overzicht</h2>
            <button
              onClick={onClose}
              className="rounded-lg p-2 text-slate-400 transition hover:bg-slate-100 hover:text-slate-600"
              aria-label="Sluiten"
            >
              <XMarkIcon className="h-5 w-5" />
            </button>
          </div>
        </div>

        <div className="min-h-0 flex-1 space-y-4 overflow-y-auto overscroll-contain p-4 pb-[max(1.25rem,env(safe-area-inset-bottom))] md:p-5">
          {showDemoPortal && (
            <div className="rounded-xl border border-dashed border-brand-purple/30 bg-brand-purple/[0.03] p-4">
              <p className="text-sm font-semibold text-slate-800">Demo modus actief</p>
              {hasUnpaidBatch ? (
                <p className="mt-1 text-xs text-slate-500">
                  Je ziet nog voorbeeldleads in het portaal. Er staan batch(es) klaar om te betalen — zie het blok &ldquo;Betaling openstaand&rdquo; hieronder.
                </p>
              ) : (
                <>
                  <p className="mt-1 text-xs text-slate-500">Bestel je eerste batch voor echte leads.</p>
                  <Link
                    href="/portal/bestellen"
                    onClick={onClose}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-button-gradient px-3 py-2 text-xs font-semibold text-white"
                  >
                    <SparklesIcon className="h-3.5 w-3.5" />
                    Bestel je eerste batch
                  </Link>
                </>
              )}
            </div>
          )}

          {showBatchSection && (
            <div className="space-y-3">
              {!batchesLoading && unpaidBatches.length > 0 && (
                <PortalPendingBatchesCard
                  batches={unpaidBatches}
                  btwRate={btwRate}
                  payingBatchId={payingBatch}
                  onPay={onPayBatch}
                />
              )}
              <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
              {batchesLoading ? (
                <div className="space-y-2">
                  <div className="h-4 w-28 animate-pulse rounded bg-slate-100" />
                  <div className="h-2.5 w-full animate-pulse rounded bg-slate-100" />
                  <div className="h-3 w-40 animate-pulse rounded bg-slate-50" />
                </div>
              ) : progressBatch ? (
                <>
                  <p className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-slate-400">Actieve batch</p>
                  <div className="mb-2 flex items-center justify-between">
                    <span className="rounded-full bg-brand-purple/10 px-2.5 py-0.5 text-[11px] font-semibold text-brand-purple">
                      {String(progressBatch.branch_name || progressBatch.branch || 'Batch')}
                    </span>
                    <span className="text-xs font-bold text-slate-900">
                      {Math.min(
                        Number(progressBatch.leads_delivered || 0),
                        Number(progressBatch.batch_size || 0),
                      )} / {Number(progressBatch.batch_size || 0)}
                    </span>
                  </div>
                  <div className="mb-2 h-2.5 overflow-hidden rounded-full bg-slate-100">
                    <div
                      className="h-full rounded-full bg-gradient-to-r from-brand-purple to-brand-pink"
                      style={{
                        width: `${Number(progressBatch.batch_size || 0) > 0
                          ? Math.min(100, Math.round((Number(progressBatch.leads_delivered || 0) / Number(progressBatch.batch_size || 1)) * 100))
                          : 0}%`,
                      }}
                    />
                  </div>
                  <p className="text-xs text-slate-500">
                    {Number(progressBatch.leads_per_day || 0) > 0 ? `Max ${Number(progressBatch.leads_per_day)} per dag` : 'Geen daglimiet'}
                  </p>
                  <PlanningMelding planning={progressBatch.planning} />
                </>
              ) : !showDemoPortal && unpaidBatches.length === 0 ? (
                <div>
                  <p className="text-sm font-semibold text-slate-800">Geen actieve batch</p>
                  <p className="mt-1 text-xs text-slate-500">Bestel een batch om nieuwe leads te ontvangen.</p>
                  <Link
                    href="/portal/bestellen"
                    onClick={onClose}
                    className="mt-3 inline-flex items-center gap-1.5 rounded-lg bg-button-gradient px-3 py-2 text-xs font-semibold text-white"
                  >
                    <ShoppingCartIcon className="h-3.5 w-3.5" />
                    Naar bestellen
                  </Link>
                </div>
              ) : null}
              </div>
            </div>
          )}

          {statsLoading ? (
            <StatsSkeleton />
          ) : (
            <>
              <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
                {[
                  { label: 'Totaal leads', value: stats.totalLeads, icon: UserGroupIcon, color: 'text-brand-purple', bg: 'bg-brand-purple/10' },
                  { label: 'Nieuw deze week', value: stats.newThisWeek, icon: SparklesIcon, color: 'text-blue-600', bg: 'bg-blue-50' },
                  { label: 'Gecontacteerd', value: stats.contacted, icon: ArrowTrendingUpIcon, color: 'text-amber-600', bg: 'bg-amber-50' },
                  { label: 'Verkocht', value: stats.sold, icon: CheckCircleIcon, color: 'text-emerald-600', bg: 'bg-emerald-50' },
                ].map(stat => (
                  <div key={stat.label} className="rounded-xl border border-slate-200 bg-white p-3 shadow-sm">
                    <div className={`flex h-8 w-8 items-center justify-center rounded-lg ${stat.bg}`}>
                      <stat.icon className={`h-4 w-4 ${stat.color}`} />
                    </div>
                    <p className="mt-2 text-xl font-bold text-slate-900">{stat.value}</p>
                    <p className="text-[11px] text-slate-500">{stat.label}</p>
                  </div>
                ))}
              </div>

              <div className="flex flex-col gap-3 sm:flex-row">
                <div className="flex items-center gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3 shadow-sm sm:flex-1">
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-brand-purple/10">
                    <ChartBarIcon className="h-5 w-5 text-brand-purple" />
                  </div>
                  <div className="flex-1">
                    <p className="text-xs text-slate-500">Conversieratio</p>
                    <div className="mt-0.5 flex items-center gap-2">
                      <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-slate-100">
                        <div
                          className="h-full rounded-full bg-gradient-to-r from-brand-purple to-brand-pink"
                          style={{ width: `${Math.min(conversionRate, 100)}%` }}
                        />
                      </div>
                      <span className="text-sm font-bold text-slate-900">{conversionRate}%</span>
                    </div>
                  </div>
                </div>
                <button
                  onClick={() => {
                    onViewNewLeads();
                    onClose();
                  }}
                  className="flex items-center gap-3 rounded-xl border border-blue-100 bg-gradient-to-r from-blue-50 to-indigo-50 px-4 py-3 text-left shadow-sm transition hover:shadow-md sm:flex-1"
                >
                  <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-blue-100">
                    <SparklesIcon className="h-5 w-5 text-blue-600" />
                  </div>
                  <div className="flex-1">
                    <p className="text-sm font-semibold text-slate-900">
                      {stats.newThisWeek} nieuwe {stats.newThisWeek === 1 ? 'lead' : 'leads'}
                    </p>
                    <p className="text-xs text-slate-500">Klik om te bekijken</p>
                  </div>
                </button>
              </div>

              {stats.totalLeads > 0 && <MiniCharts stats={stats} getBranch={getBranch} />}
            </>
          )}

          {hasUnpaidBatch && (
            <div className="rounded-xl border border-red-100 bg-red-50 p-3 text-xs text-red-700">
              Je hebt minimaal één onbetaalde batch (leads of afspraken). Betaal deze om levering te hervatten.
            </div>
          )}
        </div>
          </motion.div>
        </>
      )}
    </AnimatePresence>
  );
}

/* ─── Mini Charts ─────────────────────────────────────────── */
function MiniCharts({ stats, getBranch }: { stats: Stats & { statusBreakdown?: Record<string, number>; branchBreakdown?: Record<string, number> }; getBranch: (slug: string) => { name: string; light: string; text: string } }) {
  const statusData = stats.statusBreakdown || {};
  const branchData = stats.branchBreakdown || {};

  const statusColors: Record<string, string> = {
    nieuw: '#3B82F6',
    gecontacteerd: '#F59E0B',
    geen_gehoor: '#F97316',
    offerte: '#8B5CF6',
    terugbellen: '#0EA5E9',
    verkocht: '#10B981',
    afgewezen: '#94A3B8',
  };

  const statusLabels: Record<string, string> = {
    nieuw: 'Nieuw',
    gecontacteerd: 'Gecontacteerd',
    geen_gehoor: 'Geen gehoor',
    terugbellen: 'Terugbellen',
    offerte: 'Offerte',
    verkocht: 'Verkocht',
    afgewezen: 'Afgewezen',
  };

  const statusEntries = Object.entries(statusData).filter(([, v]) => v > 0);
  const total = statusEntries.reduce((s, [, v]) => s + v, 0) || 1;

  const branchEntries = Object.entries(branchData).filter(([, v]) => v > 0);
  const branchTotal = branchEntries.reduce((s, [, v]) => s + v, 0) || 1;

  if (statusEntries.length === 0 && branchEntries.length === 0) return null;

  return (
    <div className="grid gap-3 sm:grid-cols-2">
      {statusEntries.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-400">Status verdeling</h3>
          <div className="flex h-3 overflow-hidden rounded-full bg-slate-100">
            {statusEntries.map(([key, count]) => (
              <div
                key={key}
                style={{ width: `${(count / total) * 100}%`, backgroundColor: statusColors[key] || '#94A3B8' }}
                className="transition-all duration-500"
                title={`${statusLabels[key] || key}: ${count}`}
              />
            ))}
          </div>
          <div className="mt-3 flex flex-wrap gap-x-4 gap-y-1">
            {statusEntries.map(([key, count]) => (
              <div key={key} className="flex items-center gap-1.5 text-xs">
                <span className="h-2 w-2 rounded-full" style={{ backgroundColor: statusColors[key] || '#94A3B8' }} />
                <span className="text-slate-500">{statusLabels[key] || key}</span>
                <span className="font-semibold text-slate-700">{count}</span>
              </div>
            ))}
          </div>
        </div>
      )}
      {branchEntries.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-white p-4 shadow-sm">
          <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-400">Branches</h3>
          <div className="space-y-2">
            {branchEntries.map(([key, count]) => {
              const b = getBranch(key);
              const pct = Math.round((count / branchTotal) * 100);
              return (
                <div key={key}>
                  <div className="mb-1 flex items-center justify-between text-xs">
                    <span className="text-slate-600">{b.name}</span>
                    <span className="font-semibold text-slate-700">{count} ({pct}%)</span>
                  </div>
                  <div className="h-2 overflow-hidden rounded-full bg-slate-100">
                    <div className="h-full rounded-full bg-gradient-to-r from-brand-purple to-brand-pink transition-all duration-500" style={{ width: `${pct}%` }} />
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}

/* ─── Lead Feedback ───────────────────────────────────────── */
const FEEDBACK_OPTIONS = [
  { value: 'goed_contact', label: 'Goed contact gehad', icon: HandThumbUpIcon, color: 'emerald' },
  { value: 'onbereikbaar', label: 'Onbereikbaar', icon: PhoneIcon, color: 'amber' },
  { value: 'niet_geinteresseerd', label: 'Niet geïnteresseerd', icon: HandThumbDownIcon, color: 'slate' },
  { value: 'fout_nummer', label: 'Fout nummer', icon: XMarkIcon, color: 'red' },
  { value: 'verkocht', label: 'Verkocht!', icon: StarIcon, color: 'purple' },
] as const;

function LeadFeedback({ leadId, showToast }: { leadId: string; showToast: (m: string) => void }) {
  const [rating, setRating] = useState<string | null>(null);
  const [comment, setComment] = useState('');
  const [saved, setSaved] = useState(false);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    setLoading(true);
    setSaved(false);
    setComment('');
    setRating(null);
    portalFetch(`/api/portal/feedback?lead_id=${leadId}`)
      .then(r => r.ok ? r.json() : null)
      .then(d => {
        if (d?.feedback) {
          setRating(d.feedback.rating);
          setComment(d.feedback.comment || '');
          setSaved(true);
        }
      })
      .finally(() => setLoading(false));
  }, [leadId]);

  const submit = async (value: string) => {
    const prevRating = rating;
    setRating(value);
    setSaved(true);
    try {
      const res = await portalFetch('/api/portal/feedback', {
        method: 'POST',
        body: JSON.stringify({ lead_id: leadId, rating: value, comment }),
      });
      if (res.ok) showToast('Feedback opgeslagen');
      else throw new Error();
    } catch {
      showToast('Fout bij opslaan feedback');
      setRating(prevRating);
      setSaved(!!prevRating);
    }
  };

  const saveComment = async () => {
    if (!rating) return;
    try {
      await portalFetch('/api/portal/feedback', {
        method: 'POST',
        body: JSON.stringify({ lead_id: leadId, rating, comment }),
      });
      showToast('Opmerking opgeslagen');
    } catch {
      showToast('Fout bij opslaan');
    }
  };

  if (loading) return <div className="h-16 animate-pulse rounded-xl bg-slate-50" />;

  const colorMap: Record<string, { bg: string; text: string; border: string; activeBg: string }> = {
    emerald: { bg: 'bg-emerald-50', text: 'text-emerald-600', border: 'border-emerald-200', activeBg: 'bg-emerald-100' },
    amber: { bg: 'bg-amber-50', text: 'text-amber-600', border: 'border-amber-200', activeBg: 'bg-amber-100' },
    slate: { bg: 'bg-slate-50', text: 'text-slate-600', border: 'border-slate-200', activeBg: 'bg-slate-100' },
    red: { bg: 'bg-red-50', text: 'text-red-600', border: 'border-red-200', activeBg: 'bg-red-100' },
    purple: { bg: 'bg-purple-50', text: 'text-purple-600', border: 'border-purple-200', activeBg: 'bg-purple-100' },
  };

  return (
    <div>
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">Feedback</h3>
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {FEEDBACK_OPTIONS.map(opt => {
          const c = colorMap[opt.color];
          const active = rating === opt.value;
          return (
            <button
              key={opt.value}
              onClick={() => submit(opt.value)}
              className={`flex items-center gap-2 rounded-lg border px-3 py-2 text-xs font-medium transition ${
                active ? `${c.activeBg} ${c.border} ${c.text}` : `${c.bg} border-transparent ${c.text} opacity-60 hover:opacity-100`
              }`}
            >
              <opt.icon className="h-3.5 w-3.5" />
              {opt.label}
            </button>
          );
        })}
      </div>
      {saved && (
        <div className="mt-2">
          <input
            type="text"
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            onBlur={saveComment}
            placeholder="Optionele opmerking..."
            className="w-full rounded-lg border border-slate-200 px-3 py-1.5 text-xs text-slate-700 outline-none focus:border-brand-purple/50"
          />
        </div>
      )}
    </div>
  );
}

/* ─── Lead Reclamation ─────────────────────────────────────── */

function LeadReclamation({ leadId, showToast }: { leadId: string; showToast: (m: string) => void }) {
  const [existing, setExisting] = useState<{ id: string; reason: string; description?: string; status: string; created_at: string; admin_notes?: string | null; resolved_at?: string | null } | null>(null);
  const [allowed, setAllowed] = useState(true);
  const [blockReason, setBlockReason] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [open, setOpen] = useState(false);
  const [situatieKey, setSituatieKey] = useState<string | null>(null);
  const [pogingen, setPogingen] = useState<Pogingen | null>(null);
  const [description, setDescription] = useState('');
  const [tochIndienen, setTochIndienen] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const situatie = vindSituatie(situatieKey);

  const kies = (key: string) => {
    setSituatieKey(key);
    setPogingen(null);
    setTochIndienen(false);
  };

  useEffect(() => {
    setLoading(true);
    setOpen(false);
    setSituatieKey(null);
    setPogingen(null);
    setTochIndienen(false);
    setDescription('');
    portalFetch(`/api/portal/reclamations?lead_id=${leadId}`)
      .then(async r => {
        if (r.status === 404) return { allowed: false, block_reason: 'Lead niet gevonden' };
        return r.ok ? r.json() : null;
      })
      .then(d => {
        if (!d) {
          setExisting(null);
          setAllowed(false);
          setBlockReason('Kon reclamatiestatus niet laden');
          return;
        }
        setAllowed(d.allowed !== false);
        setBlockReason(d.block_reason ?? null);
        if (d.reclamation) setExisting(d.reclamation);
        else setExisting(null);
      })
      .finally(() => setLoading(false));
  }, [leadId]);

  const submit = async () => {
    if (!situatie || !kanIndienen(situatie, { pogingen, toelichting: description })) { showToast('Vul eerst in wat er aan de hand is'); return; }
    setSubmitting(true);
    try {
      const res = await portalFetch('/api/portal/reclamations', {
        method: 'POST',
        body: JSON.stringify({
          lead_id: leadId,
          reason: situatie.reden,
          description: maakToelichting(situatie, { pogingen, toelichting: description }),
        }),
      });
      if (res.ok) {
        const d = await res.json();
        setExisting(d.reclamation);
        setOpen(false);
        showToast('Reclamatie ingediend');
      } else {
        const d = await res.json().catch(() => ({}));
        showToast(d.error || 'Reclamatie indienen mislukt');
      }
    } catch {
      showToast('Er ging iets mis');
    }
    setSubmitting(false);
  };

  if (loading) return null;

  if (!allowed && !existing) {
    return (
      <div className="rounded-xl border border-fuchsia-100 bg-fuchsia-50/60 p-4">
        <h3 className="mb-1 flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-fuchsia-800">
          <InformationCircleIcon className="h-3.5 w-3.5" aria-hidden />
          Geen reclamatie mogelijk
        </h3>
        <p className="text-xs leading-relaxed text-fuchsia-900/90">
          {blockReason || 'Voor deze lead kan geen reclamatie worden ingediend.'}
        </p>
      </div>
    );
  }

  if (existing) {
    const st = RECLAMATION_STATUS_MAP[existing.status] || RECLAMATION_STATUS_MAP.pending;
    const reasonLabel = reclamationReasonLabel(existing.reason);
    return (
      <div className="rounded-xl border border-slate-100 bg-slate-50 p-4">
        <div className="mb-2 flex items-center justify-between">
          <h3 className="flex items-center gap-1.5 text-xs font-semibold uppercase tracking-wider text-slate-400">
            <FlagIcon className="h-3.5 w-3.5" /> Reclamatie
          </h3>
          <span className={`rounded-full px-2.5 py-0.5 text-[10px] font-semibold ${st.cls}`}>{st.label}</span>
        </div>
        <p className="text-sm text-slate-600">{reasonLabel}</p>
        {existing.description && <p className="mt-1 text-xs text-slate-400">{existing.description}</p>}
        <p className="mt-2 text-[10px] text-slate-400">
          Ingediend op {new Date(existing.created_at).toLocaleDateString('nl-NL', { day: 'numeric', month: 'long', year: 'numeric' })}
        </p>
        <div className="mt-3">
          <ReclamatieUitkomst
            status={existing.status}
            adminNotes={existing.admin_notes}
            resolvedAt={existing.resolved_at}
          />
        </div>
      </div>
    );
  }

  return (
    <div>
      {!open ? (
        <button
          onClick={() => setOpen(true)}
          className="flex w-full items-center justify-center gap-2 rounded-xl border border-dashed border-slate-200 px-4 py-3 text-xs font-medium text-slate-400 transition hover:border-red-300 hover:bg-red-50 hover:text-red-500"
        >
          <FlagIcon className="h-4 w-4" />
          Reclamatie indienen
        </button>
      ) : (
        <div className="rounded-xl border border-red-100 bg-red-50/50 p-4">
          <div className="mb-3 flex items-center justify-between">
            <h3 className="flex items-center gap-1.5 text-xs font-semibold text-red-700">
              <FlagIcon className="h-3.5 w-3.5" /> Reclamatie indienen
            </h3>
            <button onClick={() => setOpen(false)} className="rounded p-0.5 text-slate-400 hover:text-slate-600">
              <XMarkIcon className="h-4 w-4" />
            </button>
          </div>
          <div className="space-y-3">
            <fieldset>
              <legend className="mb-1.5 block text-[11px] font-medium text-slate-500">Wat is er aan de hand?</legend>
              <div className="space-y-1.5">
                {SITUATIES.map(sit => {
                  const gekozen = situatieKey === sit.key;
                  return (
                    <label
                      key={sit.key}
                      className={`flex cursor-pointer items-start gap-2.5 rounded-lg border px-3 py-2 text-sm transition ${
                        gekozen ? 'border-red-300 bg-white text-slate-800 ring-1 ring-red-200' : 'border-red-100 bg-white/70 text-slate-600 hover:border-red-200 hover:bg-white'
                      }`}
                    >
                      <input
                        type="radio"
                        name={`reclamatie-situatie-${leadId}`}
                        checked={gekozen}
                        onChange={() => kies(sit.key)}
                        className="mt-0.5 h-4 w-4 shrink-0 accent-red-600"
                      />
                      <span className="leading-snug">{sit.label}</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>

            {situatie?.vraagPogingen && (
              <div>
                <p className="mb-1.5 text-[11px] font-medium text-slate-500">Hoe vaak heb je gebeld?</p>
                <div className="flex flex-wrap gap-1.5">
                  {POGINGEN.map(p => (
                    <button
                      key={p}
                      type="button"
                      onClick={() => setPogingen(p)}
                      className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                        pogingen === p ? 'border-red-300 bg-white text-red-700 ring-1 ring-red-200' : 'border-red-100 bg-white/70 text-slate-600 hover:bg-white'
                      }`}
                    >
                      {p}
                    </button>
                  ))}
                </div>
                {pogingen && !genoegPogingen(pogingen) && (
                  <p className="mt-2 rounded-lg bg-amber-50 px-3 py-2 text-xs leading-relaxed text-amber-800">
                    Tip: probeer het nog eens op een ander dagdeel, of stuur een WhatsApp. Bij twijfel bellen wij de lead zelf na;
                    neemt die gewoon op, dan wordt de reclamatie afgewezen.
                  </p>
                )}
              </div>
            )}

            {situatie && !situatie.binnenVoorwaarden && (
              <div className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs leading-relaxed text-amber-900">
                <p className="font-semibold">Dit valt niet onder de reclamatievoorwaarden</p>
                <p className="mt-1">
                  Een reclamatie kan bij een onjuist of onbereikbaar telefoonnummer, een dubbele lead binnen een maand of een lead
                  buiten je afgesproken gebied (artikel 4.6 van de algemene voorwaarden). Een lead die geen interesse heeft, al
                  geholpen is of niet bij je aanbod past, wordt daarom in principe afgewezen. Wat wél helpt:
                </p>
                <ul className="mt-1.5 list-disc space-y-1 pl-4">
                  {TIPS_BUITEN_VOORWAARDEN.map(t => <li key={t}>{t}</li>)}
                </ul>
                {!tochIndienen && (
                  <button type="button" onClick={() => setTochIndienen(true)} className="mt-2 font-medium text-amber-900 underline underline-offset-2 hover:text-amber-700">
                    Toch indienen ter beoordeling
                  </button>
                )}
              </div>
            )}

            {situatie && (situatie.binnenVoorwaarden || tochIndienen) && (
              <>
                <div>
                  <label className="mb-1 block text-[11px] font-medium text-slate-500">
                    Toelichting{' '}
                    {situatie.binnenVoorwaarden
                      ? <span className="text-slate-300">(optioneel)</span>
                      : <span className="text-slate-400">(verplicht: waarom zou deze lead toch vergoed moeten worden?)</span>}
                  </label>
                  <textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2}
                    placeholder={situatie.hint ?? 'Omschrijf kort wat je hebt meegemaakt...'}
                    className="w-full rounded-lg border border-red-200 bg-white px-3 py-2 text-sm text-slate-700 outline-none focus:border-red-300 focus:ring-1 focus:ring-red-200" />
                  {!situatie.binnenVoorwaarden && description.trim().length < MIN_TOELICHTING_BUITEN_VOORWAARDEN && (
                    <p className="mt-1 text-[10px] text-slate-400">Minimaal {MIN_TOELICHTING_BUITEN_VOORWAARDEN} tekens.</p>
                  )}
                </div>
                <div className="flex gap-2">
                  <button onClick={() => setOpen(false)}
                    className="flex-1 rounded-lg border border-slate-200 bg-white py-2 text-xs font-medium text-slate-600 hover:bg-slate-50">
                    Annuleren
                  </button>
                  <button onClick={submit} disabled={submitting || !kanIndienen(situatie, { pogingen, toelichting: description })}
                    className="flex-1 rounded-lg bg-red-600 py-2 text-xs font-bold text-white shadow-sm transition hover:bg-red-700 disabled:opacity-50">
                    {submitting ? 'Indienen...' : situatie.binnenVoorwaarden ? 'Indienen' : 'Toch indienen'}
                  </button>
                </div>
              </>
            )}
            <p className="text-[10px] leading-relaxed text-slate-400">
              Reclamaties worden binnen 2 werkdagen beoordeeld. Bij goedkeuring wordt de lead niet in rekening gebracht.
            </p>
          </div>
        </div>
      )}
    </div>
  );
}

/* ─── Push Toggle Component ───────────────────────────────── */
function PushToggleSection({ pushState, pushToggling, onToggle, showToast, lastError }: {
  pushState: PushState;
  pushToggling: boolean;
  onToggle: () => Promise<boolean>;
  showToast: (msg: string, type?: 'success' | 'error') => void;
  lastError?: string | null;
}) {
  const handleToggle = async () => {
    const wasEnabled = pushState === 'enabled';
    const success = await onToggle();
    if (success) {
      showToast(wasEnabled ? 'Push notificaties uitgeschakeld' : 'Push notificaties ingeschakeld');
    } else if (pushState !== 'denied') {
      showToast(lastError || 'Kon push notificaties niet wijzigen', 'error');
    }
  };

  if (pushState === 'loading') return null;
  if (pushState === 'unsupported') return null;

  const isEnabled = pushState === 'enabled';
  const isDenied = pushState === 'denied';
  const isIosNotInstalled = pushState === 'ios-not-installed';

  return (
    <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-3">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-3">
          {isEnabled ? (
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-purple/10">
              <DevicePhoneMobileIcon className="h-5 w-5 text-brand-purple" />
            </div>
          ) : (
            <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100">
              <DevicePhoneMobileIcon className="h-5 w-5 text-slate-400" />
            </div>
          )}
          <div>
            <p className="text-sm font-medium text-slate-900">Push notificaties</p>
            <p className="text-xs text-slate-500">
              {isEnabled && 'Actief op dit apparaat'}
              {pushState === 'disabled' && 'Ontvang direct een melding op je telefoon'}
              {isDenied && 'Geblokkeerd in je browser'}
              {isIosNotInstalled && 'Installeer eerst de app'}
            </p>
          </div>
        </div>
        {!isDenied && !isIosNotInstalled && (
          <button
            type="button"
            onClick={handleToggle}
            disabled={pushToggling}
            role="switch"
            aria-checked={isEnabled}
            className={`relative inline-flex h-[26px] w-[48px] shrink-0 cursor-pointer items-center rounded-full transition-colors duration-200 ease-in-out focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-purple/50 focus-visible:ring-offset-2 disabled:opacity-50 ${isEnabled ? 'bg-brand-purple' : 'bg-slate-300'}`}
          >
            <span className={`pointer-events-none inline-block h-[22px] w-[22px] transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${isEnabled ? 'translate-x-[24px]' : 'translate-x-[2px]'}`} />
          </button>
        )}
      </div>
      {isDenied && (
        <div className="flex items-start gap-2 rounded-lg bg-amber-50 p-3">
          <ExclamationTriangleIcon className="h-4 w-4 shrink-0 text-amber-500 mt-0.5" />
          <p className="text-xs text-amber-700">
            Notificaties zijn geblokkeerd in je browser. Ga naar je browserinstellingen om dit te wijzigen.
          </p>
        </div>
      )}
      {isIosNotInstalled && (
        <div className="flex items-start gap-2 rounded-lg bg-blue-50 p-3">
          <DevicePhoneMobileIcon className="h-4 w-4 shrink-0 text-blue-500 mt-0.5" />
          <p className="text-xs text-blue-700">
            Installeer de app op je startscherm om push notificaties te ontvangen.
          </p>
        </div>
      )}
    </div>
  );
}

/* ─── Settings Panel ──────────────────────────────────────── */
function SettingsPanel({
  emailNotifications,
  notificationFrequency,
  onSave,
  onClose,
  showToast,
}: {
  emailNotifications: boolean;
  notificationFrequency: string;
  onSave: (enabled: boolean, freq: string) => void;
  onClose: () => void;
  showToast: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [enabled, setEnabled] = useState(emailNotifications);
  const [freq, setFreq] = useState(notificationFrequency);
  const push = usePushNotifications();

  useEffect(() => {
    setEnabled(emailNotifications);
    setFreq(notificationFrequency);
  }, [emailNotifications, notificationFrequency]);

  const handleToggle = () => {
    const newEnabled = !enabled;
    setEnabled(newEnabled);
    onSave(newEnabled, freq);
  };

  const handleFreqChange = (newFreq: string) => {
    setFreq(newFreq);
    onSave(enabled, newFreq);
  };

  return (
    <>
      <motion.div
        initial={{ opacity: 0 }}
        animate={{ opacity: 1 }}
        exit={{ opacity: 0 }}
        className="fixed inset-0 z-50 bg-black/30 backdrop-blur-sm"
        onClick={onClose}
      />
      <motion.div
        initial={{ x: '100%' }}
        animate={{ x: 0 }}
        exit={{ x: '100%' }}
        transition={{ type: 'spring', damping: 28, stiffness: 300 }}
        className="fixed inset-y-0 right-0 z-[60] flex w-full max-w-sm flex-col bg-white shadow-2xl"
      >
        <div className="h-[3px] bg-warmeleads-gradient" />
        <div className="flex items-center justify-between border-b border-slate-100 px-5 py-4">
          <h2 className="text-lg font-bold text-slate-900">Instellingen</h2>
          <button onClick={onClose} className="rounded-lg p-2 text-slate-400 hover:bg-slate-100">
            <XMarkIcon className="h-5 w-5" />
          </button>
        </div>
        <div className="flex-1 overflow-y-auto p-5 space-y-6">
          <div>
            <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-400">E-mailnotificaties</h3>
            <div className="rounded-xl border border-slate-200 bg-white p-4 space-y-4">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-3">
                  {enabled ? (
                    <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-brand-purple/10">
                      <BellIcon className="h-5 w-5 text-brand-purple" />
                    </div>
                  ) : (
                    <div className="flex h-9 w-9 items-center justify-center rounded-lg bg-slate-100">
                      <BellSlashIcon className="h-5 w-5 text-slate-400" />
                    </div>
                  )}
                  <div>
                    <p className="text-sm font-medium text-slate-900">Nieuwe leads per e-mail</p>
                    <p className="text-xs text-slate-500">Ontvang een melding bij nieuwe leads</p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={handleToggle}
                  role="switch"
                  aria-checked={enabled}
                  className={`relative inline-flex h-[26px] w-[48px] shrink-0 cursor-pointer items-center rounded-full transition-colors duration-200 ease-in-out focus:outline-none focus-visible:ring-2 focus-visible:ring-brand-purple/50 focus-visible:ring-offset-2 ${enabled ? 'bg-brand-purple' : 'bg-slate-300'}`}
                >
                  <span className={`pointer-events-none inline-block h-[22px] w-[22px] transform rounded-full bg-white shadow ring-0 transition duration-200 ease-in-out ${enabled ? 'translate-x-[24px]' : 'translate-x-[2px]'}`} />
                </button>
              </div>
              {enabled && (
                <div>
                  <p className="mb-2 text-xs text-slate-500">Frequentie</p>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { value: 'instant', label: 'Direct' },
                      { value: 'daily', label: 'Dagelijks' },
                      { value: 'weekly', label: 'Wekelijks' },
                    ].map(opt => (
                      <button
                        key={opt.value}
                        onClick={() => handleFreqChange(opt.value)}
                        className={`rounded-lg px-3 py-2 text-xs font-medium transition ${
                          freq === opt.value
                            ? 'bg-brand-purple/10 text-brand-purple border border-brand-purple/30'
                            : 'bg-slate-50 text-slate-600 border border-transparent hover:bg-slate-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                  <p className="mt-2 text-[11px] text-slate-400">
                    {freq === 'instant' && 'Je ontvangt direct een e-mail bij elke nieuwe lead.'}
                    {freq === 'daily' && 'Je ontvangt elke ochtend een overzicht van nieuwe leads.'}
                    {freq === 'weekly' && 'Je ontvangt elke maandag een overzicht van de afgelopen week.'}
                  </p>
                </div>
              )}
            </div>
          </div>
          <div>
            <h3 className="mb-3 text-xs font-semibold uppercase tracking-wider text-slate-400">Push notificaties</h3>
            <PushToggleSection
              pushState={push.state}
              pushToggling={push.toggling}
              onToggle={push.toggle}
              showToast={showToast}
              lastError={push.lastError}
            />
          </div>
          <div className="rounded-xl border border-slate-100 bg-slate-50 p-4">
            <p className="text-xs text-slate-400">
              Wil je wijzigingen aanbrengen aan je account? Neem contact op via{' '}
              <a href="mailto:info@warmeleads.eu" className="text-brand-purple hover:underline">info@warmeleads.eu</a>
            </p>
          </div>
        </div>
      </motion.div>
    </>
  );
}
