import React, { useDeferredValue, useEffect, useMemo, useRef, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  Banknote,
  BarChart3,
  Calendar,
  Camera,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  CreditCard,
  ExternalLink,
  FileText,
  Info,
  Loader2,
  MessageCircle,
  Pencil,
  Phone,
  RefreshCw,
  Search,
  ShieldCheck,
  Trash2,
  TrendingUp,
  Upload,
  User,
  UserCheck,
  UserPlus,
  Users,
  X,
  XCircle,
} from 'lucide-react';
import {
  canCreateOrEditSocio,
  canDeleteSocio,
  canManageCobros,
  canViewFullFinances,
  computeSuggestedRenewalDate,
  formatEmergencyContact,
  getFichaSignedUrl,
  getRenewalActiveDaysWarning,
  isSocioHistorico,
  normalizeDni,
  PossibleDuplicateError,
  resolveSocioPhotoUrl,
  summarizeCobrosByOperador,
} from '../services/gymRepository';
import { loadCachedSocioPhoto } from '../services/localCache';
import { Acceso, MetodoPago, Pago, Socio, UserRole } from '../types/gym';
import {
  addDaysISO,
  buildWhatsAppUrl,
  diffDaysFromToday,
  formatARS,
  formatDateAR,
  getSocioStatus,
  getTodayISO,
  isSameLocalDay,
  isSameLocalMonth,
  isValidISODate,
  normalizeSearchText,
  sanitizeNombre,
  sanitizePhone,
  toLocalISODate,
} from '../utils/dates';
import {
  CompressedImageResult,
  compressFichaImage,
  compressSocioPhoto,
} from '../utils/imageCompression';

type StatusFilter = 'todos' | 'activos' | 'por_vencer' | 'vencidos' | 'historicos';

interface ReceptionViewProps {
  socios: Socio[];
  pagos: Pago[];
  accesos: Acceso[];
  cuotaEstandar: number;
  gymName?: string;
  userRole?: UserRole;
  loading: boolean;
  showNewModal: boolean;
  onOpenNewModal: () => void;
  onCloseNewModal: () => void;
  onCreateSocio: (input: {
    nombre: string;
    telefono: string;
    monto: number;
    metodo: MetodoPago;
    dni?: string | null;
    contactoEmergenciaNombre?: string | null;
    contactoEmergenciaTelefono?: string | null;
    confirmHomonymDuplicate?: boolean;
    fechaVencimiento?: string;
    registrarPagoHoy?: boolean;
    aceptaPromociones?: boolean;
    fichaBlob?: Blob | null;
    fichaDataUrl?: string | null;
    fotoBlob?: Blob | null;
    fotoDataUrl?: string | null;
  }) => Promise<{ recoveredFromTimeout?: boolean } | void>;
  onUpdateSocio: (input: {
    socio: Socio;
    nombre: string;
    telefono: string;
    dni?: string | null;
    contactoEmergenciaNombre?: string | null;
    contactoEmergenciaTelefono?: string | null;
    fechaVencimiento: string;
    aceptaPromociones: boolean;
    fotoBlob?: Blob | null;
    fotoDataUrl?: string | null;
    removeFoto?: boolean;
    fichaBlob?: Blob | null;
    fichaDataUrl?: string | null;
    removeFicha?: boolean;
  }) => Promise<Socio>;
  onDeleteSocio: (socio: Socio) => Promise<void>;
  onRenewSocio: (input: {
    socio: Socio;
    monto: number;
    metodo: MetodoPago;
    fechaVencimiento?: string;
  }) => Promise<void>;
  onUploadFicha: (input: {
    socio: Socio;
    fichaBlob: Blob;
    fichaDataUrl?: string;
  }) => Promise<Socio>;
  onUploadPhoto: (input: {
    socio: Socio;
    fotoBlob: Blob;
    fotoDataUrl: string;
  }) => Promise<Socio>;
}

const PAGE_SIZE = 40;

const SocioMiniAvatar: React.FC<{
  socio: Socio;
  onClick?: () => void;
  readOnly?: boolean;
}> = ({ socio, onClick, readOnly = false }) => {
  const cached = loadCachedSocioPhoto(socio.id, socio.qr_token);
  const src =
    cached ||
    (socio.foto_url && socio.foto_url.startsWith('data:image/')
      ? socio.foto_url
      : null);

  const initials = socio.nombre
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  const hasAnyPhoto = Boolean(src || socio.foto_url);
  const canInteract = !readOnly || hasAnyPhoto;

  return (
    <button
      type="button"
      onClick={canInteract ? onClick : undefined}
      disabled={!canInteract}
      title={
        readOnly
          ? hasAnyPhoto
            ? 'Ver foto del socio'
            : 'Sin foto cargada'
          : socio.foto_url
          ? 'Ver o cambiar foto del socio'
          : 'Subir foto del socio'
      }
      aria-label={
        readOnly
          ? hasAnyPhoto
            ? `Ver foto de ${socio.nombre}`
            : `Sin foto de ${socio.nombre}`
          : socio.foto_url
          ? `Ver foto de ${socio.nombre}`
          : `Subir foto de ${socio.nombre}`
      }
      className={`flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-full border border-zinc-700 bg-zinc-950 text-xs font-semibold text-zinc-300 transition-colors ${
        canInteract ? 'hover:border-emerald-500/60' : 'cursor-default opacity-85'
      }`}
    >
      {src ? (
        <img
          src={src}
          alt={socio.nombre}
          referrerPolicy="no-referrer"
          className="h-full w-full object-cover"
        />
      ) : socio.foto_url ? (
        <User className="h-4 w-4 text-emerald-400" />
      ) : (
        <span>{initials || <User className="h-4 w-4" />}</span>
      )}
    </button>
  );
};

export const ReceptionView: React.FC<ReceptionViewProps> = ({
  socios,
  pagos,
  accesos,
  cuotaEstandar,
  gymName = 'Nitrix',
  userRole = 'admin',
  loading,
  showNewModal,
  onOpenNewModal,
  onCloseNewModal,
  onCreateSocio,
  onUpdateSocio,
  onDeleteSocio,
  onRenewSocio,
  onUploadFicha,
  onUploadPhoto,
}) => {
  const canEdit = canCreateOrEditSocio(userRole);
  const canDelete = canDeleteSocio(userRole);
  const canCobros = canManageCobros(userRole);
  const isOwner = canViewFullFinances(userRole);

  const [searchQuery, setSearchQuery] = useState('');
  const deferredQuery = useDeferredValue(searchQuery);
  const [statusFilter, setStatusFilter] = useState<StatusFilter>('todos');
  const [visibleLimit, setVisibleLimit] = useState(PAGE_SIZE);
  const [showCajaMovements, setShowCajaMovements] = useState(false);
  const [hourlyScope, setHourlyScope] = useState<'hoy' | '7d'>('hoy');

  const today = getTodayISO();

  // New Member Form State
  const [newNombre, setNewNombre] = useState('');
  const [newTelefono, setNewTelefono] = useState('54911');
  const [newDni, setNewDni] = useState('');
  const [newEmergencyNombre, setNewEmergencyNombre] = useState('');
  const [newEmergencyTelefono, setNewEmergencyTelefono] = useState('');
  const [newHomonymWarning, setNewHomonymWarning] = useState<Socio | null>(null);
  const [newConfirmHomonym, setNewConfirmHomonym] = useState(false);
  const [newMonto, setNewMonto] = useState(String(cuotaEstandar));
  const [newMetodo, setNewMetodo] = useState<MetodoPago>('Efectivo');
  const [newFechaVencimiento, setNewFechaVencimiento] = useState(() => addDaysISO(today, 30));
  const [newRegistrarPago, setNewRegistrarPago] = useState(true);
  const [newAceptaPromos, setNewAceptaPromos] = useState(true);
  const [newFoto, setNewFoto] = useState<CompressedImageResult | null>(null);
  const [newFotoCompressing, setNewFotoCompressing] = useState(false);
  const [newFicha, setNewFicha] = useState<CompressedImageResult | null>(null);
  const [newFichaCompressing, setNewFichaCompressing] = useState(false);
  const [newSubmitting, setNewSubmitting] = useState(false);
  const [newError, setNewError] = useState<string | null>(null);
  const createInFlightRef = useRef(false);

  // Renew Modal State
  const [renewTarget, setRenewTarget] = useState<Socio | null>(null);
  const [renewMonto, setRenewMonto] = useState(String(cuotaEstandar));
  const [renewMetodo, setRenewMetodo] = useState<MetodoPago>('Transferencia');
  const [renewFechaVencimiento, setRenewFechaVencimiento] = useState('');
  const [renewActiveConfirmed, setRenewActiveConfirmed] = useState(false);
  const [renewSubmitting, setRenewSubmitting] = useState(false);
  const [renewError, setRenewError] = useState<string | null>(null);
  const renewInFlightRef = useRef(false);

  // Edit Member Modal State
  const [editTarget, setEditTarget] = useState<Socio | null>(null);
  const [editNombre, setEditNombre] = useState('');
  const [editTelefono, setEditTelefono] = useState('');
  const [editDni, setEditDni] = useState('');
  const [editEmergencyNombre, setEditEmergencyNombre] = useState('');
  const [editEmergencyTelefono, setEditEmergencyTelefono] = useState('');
  const [editFechaVencimiento, setEditFechaVencimiento] = useState('');
  const [editAceptaPromos, setEditAceptaPromos] = useState(true);
  const [editFotoPreview, setEditFotoPreview] = useState<string | null>(null);
  const [editFotoNew, setEditFotoNew] = useState<CompressedImageResult | null>(null);
  const [editRemoveFoto, setEditRemoveFoto] = useState(false);
  const [editFotoCompressing, setEditFotoCompressing] = useState(false);
  const [editFichaNew, setEditFichaNew] = useState<CompressedImageResult | null>(null);
  const [editRemoveFicha, setEditRemoveFicha] = useState(false);
  const [editFichaCompressing, setEditFichaCompressing] = useState(false);
  const [editSubmitting, setEditSubmitting] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);
  const editInFlightRef = useRef(false);

  // Delete Member Confirmation Modal State
  const [deleteTarget, setDeleteTarget] = useState<Socio | null>(null);
  const [deleteSubmitting, setDeleteSubmitting] = useState(false);
  const [deleteError, setDeleteError] = useState<string | null>(null);
  const deleteInFlightRef = useRef(false);

  // Sync defaults when opening Nuevo Socio modal
  useEffect(() => {
    if (showNewModal) {
      setNewMonto(String(cuotaEstandar));
      setNewFechaVencimiento(addDaysISO(getTodayISO(), 30));
      setNewRegistrarPago(true);
      setNewAceptaPromos(true);
      setNewHomonymWarning(null);
      setNewConfirmHomonym(false);
      setNewError(null);
    }
  }, [showNewModal, cuotaEstandar]);

  // Row Ficha Upload / Viewer State
  const rowFichaInputRef = useRef<HTMLInputElement | null>(null);
  const [rowFichaTarget, setRowFichaTarget] = useState<Socio | null>(null);
  const [uploadingFichaId, setUploadingFichaId] = useState<string | null>(null);
  const [fichaViewer, setFichaViewer] = useState<{
    socio: Socio;
    url: string | null;
    loading: boolean;
    error: string | null;
  } | null>(null);

  // Row Member Photo Upload / Viewer State
  const rowFotoInputRef = useRef<HTMLInputElement | null>(null);
  const [rowFotoTarget, setRowFotoTarget] = useState<Socio | null>(null);
  const [uploadingFotoId, setUploadingFotoId] = useState<string | null>(null);
  const [fotoViewer, setFotoViewer] = useState<{
    socio: Socio;
    url: string | null;
    loading: boolean;
    error: string | null;
  } | null>(null);

  const [actionToast, setActionToast] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [openMenuSocioId, setOpenMenuSocioId] = useState<string | null>(null);
  const actionMenuRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!openMenuSocioId) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (actionMenuRef.current && !actionMenuRef.current.contains(e.target as Node)) {
        setOpenMenuSocioId(null);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setOpenMenuSocioId(null);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openMenuSocioId]);

  const socioNameMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const s of socios) map.set(s.id, s.nombre);
    return map;
  }, [socios]);

  const { summary, pagosHoy, pagosMes, cashMetrics, accessMetrics } = useMemo(() => {
    let activos = 0;
    let porVencer = 0;
    let vencidos = 0;
    let historicos = 0;

    for (const s of socios) {
      if (isSocioHistorico(s, today)) {
        historicos++;
        continue;
      }
      const dias = diffDaysFromToday(s.fecha_vencimiento);
      if (dias >= 0) activos++;
      if (dias >= 1 && dias <= 3) porVencer++;
      if (dias < 0) vencidos++;
    }
    const padronActualCount = socios.length - historicos;

    const validAccesos = accesos.filter((a) => a.permitido);
    let ingresosHoyCount = 0;
    const accessDaysSet = new Set<string>();
    const hourCountsHoy = new Map<number, number>();
    const hourCounts7d = new Map<number, number>();
    for (let h = 6; h <= 22; h++) {
      hourCountsHoy.set(h, 0);
      hourCounts7d.set(h, 0);
    }

    for (const acc of validAccesos) {
      const isTodayAcc = isSameLocalDay(acc.fecha_acceso, today);
      if (isTodayAcc) ingresosHoyCount++;

      const d = new Date(acc.fecha_acceso);
      accessDaysSet.add(toLocalISODate(d));
      const hour = d.getHours();
      if (hour >= 6 && hour <= 22) {
        hourCounts7d.set(hour, (hourCounts7d.get(hour) || 0) + 1);
        if (isTodayAcc) {
          hourCountsHoy.set(hour, (hourCountsHoy.get(hour) || 0) + 1);
        }
      }
    }

    const totalAccessDays = Math.max(1, accessDaysSet.size);
    const avgDailyAccesos = Math.round(validAccesos.length / totalAccessDays);

    const buildHoursSeries = (map: Map<number, number>) => {
      const list = Array.from(map.entries()).map(([hour, count]) => ({
        hour,
        label: `${String(hour).padStart(2, '0')}h`,
        count,
      }));
      const max = Math.max(1, ...list.map((h) => h.count));
      const peak = list.reduce(
        (best, curr) => (curr.count > best.count ? curr : best),
        list[0]
      );
      return { list, max, peak };
    };

    const hoursHoy = buildHoursSeries(hourCountsHoy);
    const hours7d = buildHoursSeries(hourCounts7d);

    let efectivoHoy = 0;
    let transferenciaHoy = 0;
    const todayList: Pago[] = [];
    const monthList: Pago[] = [];

    let efectivoMes = 0;
    let transferenciaMes = 0;
    let pagosMesCount = 0;

    const now = new Date();
    const dailyTotalsMap = new Map<string, { total: number; count: number }>();
    const last7DaysMeta: Array<{ iso: string; label: string }> = [];
    for (let offset = 6; offset >= 0; offset--) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() - offset);
      const iso = toLocalISODate(d);
      const label =
        offset === 0
          ? 'Hoy'
          : d
              .toLocaleDateString('es-AR', { weekday: 'short', day: 'numeric' })
              .replace('.', '');
      last7DaysMeta.push({ iso, label });
      dailyTotalsMap.set(iso, { total: 0, count: 0 });
    }

    for (const p of pagos) {
      const amount = Number(p.monto) || 0;
      if (isSameLocalDay(p.fecha_pago, today)) {
        todayList.push(p);
        if (p.metodo === 'Efectivo') {
          efectivoHoy += amount;
        } else {
          transferenciaHoy += amount;
        }
      }

      if (isSameLocalMonth(p.fecha_pago, now)) {
        monthList.push(p);
        pagosMesCount++;
        if (p.metodo === 'Efectivo') {
          efectivoMes += amount;
        } else {
          transferenciaMes += amount;
        }
      }

      const dayIso = toLocalISODate(new Date(p.fecha_pago));
      const dayBucket = dailyTotalsMap.get(dayIso);
      if (dayBucket) {
        dayBucket.total += amount;
        dayBucket.count += 1;
      }
    }

    const totalMes = efectivoMes + transferenciaMes;
    const ticketPromedioMes =
      pagosMesCount > 0 ? Math.round(totalMes / pagosMesCount) : 0;

    const last7Days = last7DaysMeta.map((d) => {
      const bucket = dailyTotalsMap.get(d.iso) || { total: 0, count: 0 };
      return {
        iso: d.iso,
        label: d.label,
        total: bucket.total,
        count: bucket.count,
      };
    });
    const maxDayTotal = Math.max(1, ...last7Days.map((d) => d.total));

    return {
      summary: {
        activos,
        porVencer,
        vencidos,
        historicos,
        padronActualCount,
        ingresosHoyCount,
        totalCajaHoy: efectivoHoy + transferenciaHoy,
        efectivoHoy,
        transferenciaHoy,
        pagosHoyCount: todayList.length,
      },
      pagosHoy: todayList,
      pagosMes: monthList,
      cashMetrics: {
        totalMes,
        efectivoMes,
        transferenciaMes,
        pagosMesCount,
        ticketPromedioMes,
        last7Days,
        maxDayTotal,
        monthLabel: now.toLocaleDateString('es-AR', { month: 'long', year: 'numeric' }),
      },
      accessMetrics: {
        todayCount: ingresosHoyCount,
        avgDaily: avgDailyAccesos,
        hoursHoy,
        hours7d,
      },
    };
  }, [socios, pagos, accesos, today]);

  const operadoresHoy = useMemo(() => summarizeCobrosByOperador(pagosHoy), [pagosHoy]);
  const operadoresMes = useMemo(() => summarizeCobrosByOperador(pagosMes), [pagosMes]);

  const filteredSocios = useMemo(() => {
    const q = normalizeSearchText(deferredQuery);
    const digitsQuery = sanitizePhone(deferredQuery);
    const dniQuery = normalizeDni(deferredQuery);

    return socios.filter((s) => {
      const isHist = isSocioHistorico(s, today);
      if (statusFilter === 'historicos') {
        if (!isHist) return false;
      } else {
        if (isHist) return false;
        if (statusFilter !== 'todos') {
          const dias = diffDaysFromToday(s.fecha_vencimiento);
          if (statusFilter === 'activos' && dias < 0) return false;
          if (statusFilter === 'por_vencer' && (dias < 0 || dias > 3)) return false;
          if (statusFilter === 'vencidos' && dias >= 0) return false;
        }
      }

      if (!q && !digitsQuery && !dniQuery) return true;
      const nameMatch = q ? normalizeSearchText(s.nombre).includes(q) : false;
      const phoneMatch = digitsQuery ? sanitizePhone(s.telefono).includes(digitsQuery) : false;
      const dniMatch =
        dniQuery && s.dni ? (normalizeDni(s.dni) || '').includes(dniQuery) : false;
      return nameMatch || phoneMatch || dniMatch;
    });
  }, [socios, deferredQuery, statusFilter, today]);

  const visibleSocios = useMemo(
    () => filteredSocios.slice(0, visibleLimit),
    [filteredSocios, visibleLimit]
  );

  const showToastMessage = (msg: string) => {
    setActionToast(msg);
    window.setTimeout(() => {
      setActionToast((prev) => (prev === msg ? null : prev));
    }, 3200);
  };

  const handleFilterChange = (next: StatusFilter) => {
    setStatusFilter(next);
    setVisibleLimit(PAGE_SIZE);
  };

  const handleSearchChange = (value: string) => {
    setSearchQuery(value);
    setVisibleLimit(PAGE_SIZE);
  };

  const handleNewFotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setNewError(null);
    setNewFotoCompressing(true);
    try {
      const compressed = await compressSocioPhoto(file);
      setNewFoto(compressed);
    } catch (err) {
      setNewError(err instanceof Error ? err.message : 'No se pudo procesar la foto del socio.');
    } finally {
      setNewFotoCompressing(false);
    }
  };

  const handleNewFichaChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setNewError(null);
    setNewFichaCompressing(true);
    try {
      const compressed = await compressFichaImage(file);
      setNewFicha(compressed);
    } catch (err) {
      setNewError(err instanceof Error ? err.message : 'No se pudo procesar la foto de la ficha.');
    } finally {
      setNewFichaCompressing(false);
    }
  };

  const handleCloseNew = () => {
    if (newSubmitting) return;
    setNewFoto(null);
    setNewFicha(null);
    setNewHomonymWarning(null);
    setNewConfirmHomonym(false);
    setNewError(null);
    onCloseNewModal();
  };

  const handleCreateSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newSubmitting || createInFlightRef.current) return;
    setNewError(null);
    const cleanNombre = sanitizeNombre(newNombre);
    const cleanPhone = sanitizePhone(newTelefono);
    const cleanDni = normalizeDni(newDni);
    const cleanEmergencyPhone = sanitizePhone(newEmergencyTelefono);
    const montoNum = Number(newMonto);

    if (cleanNombre.length < 2) {
      setNewError('Ingresá el nombre completo del socio (mínimo 2 caracteres).');
      return;
    }
    if (cleanPhone.length < 10 || cleanPhone.length > 15) {
      setNewError('Ingresá un teléfono válido entre 10 y 15 dígitos (ej. 5491155443322).');
      return;
    }
    if (cleanDni !== null && (cleanDni.length < 6 || cleanDni.length > 15)) {
      setNewError('El DNI debe tener entre 6 y 15 caracteres (ej. 34567890).');
      return;
    }
    if (
      cleanEmergencyPhone.length > 0 &&
      (cleanEmergencyPhone.length < 6 || cleanEmergencyPhone.length > 15)
    ) {
      setNewError('El teléfono de emergencia debe tener entre 6 y 15 dígitos.');
      return;
    }
    if (!isValidISODate(newFechaVencimiento)) {
      setNewError('Seleccioná una fecha de vencimiento válida.');
      return;
    }
    if (
      newRegistrarPago &&
      (!Number.isFinite(montoNum) || montoNum < 0 || montoNum > 10_000_000)
    ) {
      setNewError('Ingresá un monto válido entre 0 y 10.000.000.');
      return;
    }
    if (newHomonymWarning && !newConfirmHomonym) {
      setNewError('Confirmá que es otra persona distinta o editá el DNI antes de guardar.');
      return;
    }

    createInFlightRef.current = true;
    setNewSubmitting(true);
    try {
      const result = await onCreateSocio({
        nombre: cleanNombre,
        telefono: cleanPhone,
        monto: newRegistrarPago ? montoNum : 0,
        metodo: newMetodo,
        dni: cleanDni,
        contactoEmergenciaNombre: newEmergencyNombre.trim() || null,
        contactoEmergenciaTelefono: cleanEmergencyPhone || null,
        confirmHomonymDuplicate: newConfirmHomonym,
        fechaVencimiento: newFechaVencimiento,
        registrarPagoHoy: newRegistrarPago,
        aceptaPromociones: newAceptaPromos,
        fichaBlob: newFicha?.blob || null,
        fichaDataUrl: newFicha?.dataUrl || null,
        fotoBlob: newFoto?.blob || null,
        fotoDataUrl: newFoto?.dataUrl || null,
      });
      setNewNombre('');
      setNewTelefono('54911');
      setNewDni('');
      setNewEmergencyNombre('');
      setNewEmergencyTelefono('');
      setNewHomonymWarning(null);
      setNewConfirmHomonym(false);
      setNewMonto(String(cuotaEstandar));
      setNewMetodo('Efectivo');
      setNewFechaVencimiento(addDaysISO(getTodayISO(), 30));
      setNewRegistrarPago(true);
      setNewAceptaPromos(true);
      setNewFoto(null);
      setNewFicha(null);
      onCloseNewModal();
      if (result && result.recoveredFromTimeout) {
        showToastMessage('Socio guardado correctamente');
      }
    } catch (err) {
      if (err instanceof PossibleDuplicateError) {
        setNewHomonymWarning(err.existingSocio);
        setNewConfirmHomonym(false);
        setNewError(null);
      } else {
        setNewError(err instanceof Error ? err.message : 'No se pudo registrar el socio.');
      }
    } finally {
      createInFlightRef.current = false;
      setNewSubmitting(false);
    }
  };

  const openRenewModal = (socio: Socio) => {
    if (!canCobros) return;
    const suggestion = computeSuggestedRenewalDate(socio.fecha_vencimiento, today);
    setRenewTarget(socio);
    setRenewMonto(String(cuotaEstandar));
    setRenewMetodo('Transferencia');
    setRenewFechaVencimiento(suggestion.suggestedDate);
    setRenewActiveConfirmed(false);
    setRenewError(null);
  };

  const handleRenewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!renewTarget || renewSubmitting || renewInFlightRef.current) return;
    setRenewError(null);

    const activeWarning = getRenewalActiveDaysWarning(renewTarget.fecha_vencimiento, today);
    if (activeWarning.hasActiveDays && !renewActiveConfirmed) {
      setRenewError(
        'Marcá la casilla de confirmación para cobrar y extender un pase que aún tiene días vigentes.'
      );
      return;
    }

    const montoNum = Number(renewMonto);
    if (!Number.isFinite(montoNum) || montoNum < 0 || montoNum > 10_000_000) {
      setRenewError('Ingresá un monto válido entre 0 y 10.000.000.');
      return;
    }
    if (!isValidISODate(renewFechaVencimiento)) {
      setRenewError('Seleccioná una fecha de vencimiento válida.');
      return;
    }

    renewInFlightRef.current = true;
    setRenewSubmitting(true);
    try {
      await onRenewSocio({
        socio: renewTarget,
        monto: montoNum,
        metodo: renewMetodo,
        fechaVencimiento: renewFechaVencimiento,
      });
      setRenewTarget(null);
    } catch (err) {
      setRenewError(err instanceof Error ? err.message : 'Error al renovar cuota.');
    } finally {
      renewInFlightRef.current = false;
      setRenewSubmitting(false);
    }
  };

  const openEditModal = (socio: Socio) => {
    if (!canEdit) return;
    setEditTarget(socio);
    setEditNombre(socio.nombre);
    setEditTelefono(socio.telefono);
    setEditDni(socio.dni || '');
    setEditEmergencyNombre(socio.contacto_emergencia_nombre || '');
    setEditEmergencyTelefono(socio.contacto_emergencia_telefono || '');
    setEditFechaVencimiento(socio.fecha_vencimiento);
    setEditAceptaPromos(socio.acepta_promociones !== false);
    setEditFotoNew(null);
    setEditRemoveFoto(false);
    setEditFichaNew(null);
    setEditRemoveFicha(false);
    setEditError(null);

    const cachedPhoto = loadCachedSocioPhoto(socio.id, socio.qr_token);
    setEditFotoPreview(cachedPhoto);
    if (!cachedPhoto && socio.foto_url) {
      void resolveSocioPhotoUrl(socio).then((url) => {
        if (url) setEditFotoPreview(url);
      });
    }
  };

  const handleEditFotoChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setEditError(null);
    setEditFotoCompressing(true);
    try {
      const compressed = await compressSocioPhoto(file);
      setEditFotoNew(compressed);
      setEditFotoPreview(compressed.dataUrl);
      setEditRemoveFoto(false);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'No se pudo procesar la foto del socio.');
    } finally {
      setEditFotoCompressing(false);
    }
  };

  const handleEditFichaChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setEditError(null);
    setEditFichaCompressing(true);
    try {
      const compressed = await compressFichaImage(file);
      setEditFichaNew(compressed);
      setEditRemoveFicha(false);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'No se pudo procesar la ficha médica.');
    } finally {
      setEditFichaCompressing(false);
    }
  };

  const handleEditSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget || editSubmitting || editInFlightRef.current) return;
    setEditError(null);

    const cleanNombre = sanitizeNombre(editNombre);
    const cleanPhone = sanitizePhone(editTelefono);
    const cleanDni = normalizeDni(editDni);
    const cleanEmergencyPhone = sanitizePhone(editEmergencyTelefono);
    if (cleanNombre.length < 2) {
      setEditError('Ingresá el nombre completo del socio (mínimo 2 caracteres).');
      return;
    }
    if (cleanPhone.length < 10 || cleanPhone.length > 15) {
      setEditError('Ingresá un teléfono válido entre 10 y 15 dígitos.');
      return;
    }
    if (cleanDni !== null && (cleanDni.length < 6 || cleanDni.length > 15)) {
      setEditError('El DNI debe tener entre 6 y 15 caracteres (ej. 34567890).');
      return;
    }
    if (
      cleanEmergencyPhone.length > 0 &&
      (cleanEmergencyPhone.length < 6 || cleanEmergencyPhone.length > 15)
    ) {
      setEditError('El teléfono de emergencia debe tener entre 6 y 15 dígitos.');
      return;
    }
    if (!isValidISODate(editFechaVencimiento)) {
      setEditError('Seleccioná una fecha de vencimiento válida.');
      return;
    }

    editInFlightRef.current = true;
    setEditSubmitting(true);
    try {
      const updated = await onUpdateSocio({
        socio: editTarget,
        nombre: cleanNombre,
        telefono: cleanPhone,
        dni: cleanDni,
        contactoEmergenciaNombre: editEmergencyNombre.trim() || null,
        contactoEmergenciaTelefono: cleanEmergencyPhone || null,
        fechaVencimiento: editFechaVencimiento,
        aceptaPromociones: editAceptaPromos,
        fotoBlob: editFotoNew?.blob || null,
        fotoDataUrl: editFotoNew?.dataUrl || null,
        removeFoto: editRemoveFoto,
        fichaBlob: editFichaNew?.blob || null,
        fichaDataUrl: editFichaNew?.dataUrl || null,
        removeFicha: editRemoveFicha,
      });
      setEditTarget(null);
      showToastMessage(`Datos de ${updated.nombre} actualizados.`);
    } catch (err) {
      setEditError(err instanceof Error ? err.message : 'No se pudieron guardar los cambios.');
    } finally {
      editInFlightRef.current = false;
      setEditSubmitting(false);
    }
  };

  const openDeleteModal = (socio: Socio) => {
    if (!canDelete) return;
    setDeleteTarget(socio);
    setDeleteError(null);
  };

  const handleConfirmDelete = async () => {
    if (!deleteTarget || deleteSubmitting || deleteInFlightRef.current) return;
    setDeleteError(null);
    deleteInFlightRef.current = true;
    setDeleteSubmitting(true);
    try {
      const deletedName = deleteTarget.nombre;
      await onDeleteSocio(deleteTarget);
      if (editTarget?.id === deleteTarget.id) setEditTarget(null);
      if (renewTarget?.id === deleteTarget.id) setRenewTarget(null);
      setDeleteTarget(null);
      showToastMessage(`Socio ${deletedName} eliminado.`);
    } catch (err) {
      setDeleteError(err instanceof Error ? err.message : 'No se pudo eliminar el socio.');
    } finally {
      deleteInFlightRef.current = false;
      setDeleteSubmitting(false);
    }
  };

  const getCarnetUrl = (socio: Socio) =>
    `${window.location.origin}/carnet/${socio.qr_token}`;

  const getWhatsAppQrLink = (socio: Socio) => {
    const carnetUrl = getCarnetUrl(socio);
    const msg = `¡Hola ${socio.nombre}! Bienvenido/a a ${gymName}. Acá tenés el enlace directo a tu Carnet Digital con tu QR de acceso (vencimiento ${formatDateAR(
      socio.fecha_vencimiento
    )}): ${carnetUrl}`;
    return buildWhatsAppUrl(socio.telefono, msg);
  };

  const handleCopyCarnet = async (socio: Socio) => {
    const url = getCarnetUrl(socio);
    try {
      await navigator.clipboard.writeText(url);
      setCopiedId(socio.id);
      showToastMessage(`URL del carnet de ${socio.nombre} copiada al portapapeles`);
      window.setTimeout(() => {
        setCopiedId((prev) => (prev === socio.id ? null : prev));
      }, 2000);
    } catch {
      showToastMessage(`Enlace: ${url}`);
    }
  };

  const triggerFichaUploadFor = (socio: Socio) => {
    if (!canEdit) return;
    setRowFichaTarget(socio);
    rowFichaInputRef.current?.click();
  };

  const handleRowFichaFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const target = rowFichaTarget;
    e.target.value = '';
    if (!file || !target) return;

    setUploadingFichaId(target.id);
    try {
      const compressed = await compressFichaImage(file);
      const updated = await onUploadFicha({
        socio: target,
        fichaBlob: compressed.blob,
        fichaDataUrl: compressed.dataUrl,
      });
      showToastMessage(`Ficha guardada (${compressed.sizeKB} KB) para ${updated.nombre}`);

      if (fichaViewer && fichaViewer.socio.id === updated.id) {
        const signed = await getFichaSignedUrl(updated.ficha_url || `${updated.id}.jpg`);
        setFichaViewer({
          socio: updated,
          url: signed,
          loading: false,
          error: null,
        });
      }
    } catch (err) {
      showToastMessage(err instanceof Error ? err.message : 'Error al subir la ficha.');
    } finally {
      setUploadingFichaId(null);
      setRowFichaTarget(null);
    }
  };

  const handleViewFicha = async (socio: Socio) => {
    if (!socio.ficha_url) return;
    setFichaViewer({
      socio,
      url: null,
      loading: true,
      error: null,
    });
    try {
      const url = await getFichaSignedUrl(socio.ficha_url);
      setFichaViewer({
        socio,
        url,
        loading: false,
        error: null,
      });
    } catch (err) {
      setFichaViewer({
        socio,
        url: null,
        loading: false,
        error: err instanceof Error ? err.message : 'No se pudo cargar la ficha médica.',
      });
    }
  };

  const triggerFotoUploadFor = (socio: Socio) => {
    if (!canEdit) return;
    setRowFotoTarget(socio);
    rowFotoInputRef.current?.click();
  };

  const handleRowFotoFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    const target = rowFotoTarget;
    e.target.value = '';
    if (!file || !target) return;

    setUploadingFotoId(target.id);
    try {
      const compressed = await compressSocioPhoto(file);
      const updated = await onUploadPhoto({
        socio: target,
        fotoBlob: compressed.blob,
        fotoDataUrl: compressed.dataUrl,
      });
      showToastMessage(`Foto de identidad guardada (${compressed.sizeKB} KB)`);

      if (fotoViewer && fotoViewer.socio.id === updated.id) {
        setFotoViewer({
          socio: updated,
          url: compressed.dataUrl,
          loading: false,
          error: null,
        });
      }
    } catch (err) {
      showToastMessage(err instanceof Error ? err.message : 'Error al procesar la foto.');
    } finally {
      setUploadingFotoId(null);
      setRowFotoTarget(null);
    }
  };

  const handlePhotoBadgeClick = async (socio: Socio) => {
    if (!socio.foto_url && !loadCachedSocioPhoto(socio.id, socio.qr_token)) {
      if (canEdit) {
        triggerFotoUploadFor(socio);
      }
      return;
    }
    setFotoViewer({
      socio,
      url: null,
      loading: true,
      error: null,
    });
    try {
      const url = await resolveSocioPhotoUrl(socio);
      setFotoViewer({
        socio,
        url,
        loading: false,
        error: url ? null : 'No se encontró la foto en Storage ni en la sesión actual.',
      });
    } catch {
      setFotoViewer({
        socio,
        url: null,
        loading: false,
        error: 'No se pudo cargar la foto del socio.',
      });
    }
  };

  const renewSuggestion = renewTarget
    ? computeSuggestedRenewalDate(renewTarget.fecha_vencimiento, today)
    : null;
  const renewPreviewDate = renewSuggestion?.suggestedDate || '';
  const renewActiveWarning = renewTarget
    ? getRenewalActiveDaysWarning(renewTarget.fecha_vencimiento, today)
    : null;

  return (
    <div className="space-y-6">
      {/* Shared hidden file inputs */}
      <input
        ref={rowFichaInputRef}
        type="file"
        accept="image/*"
        capture="environment"
        onChange={handleRowFichaFileChange}
        className="hidden"
        aria-hidden="true"
      />
      <input
        ref={rowFotoInputRef}
        type="file"
        accept="image/*"
        capture="user"
        onChange={handleRowFotoFileChange}
        className="hidden"
        aria-hidden="true"
      />

      {actionToast && (
        <div
          role="status"
          className="fixed bottom-20 right-4 z-50 rounded-lg border border-emerald-500/40 bg-zinc-900 px-4 py-2.5 text-xs font-medium text-emerald-300 shadow-lg md:bottom-6"
        >
          {actionToast}
        </div>
      )}

      {/* 1. MONEY & CASH REGISTER METRICS (Admin = full finances; Recepción = today's shift cash only; Accesos = hidden) */}
      {canCobros && (
        <section aria-label="Métricas de dinero y caja" className="space-y-4">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <Banknote className="h-4 w-4 text-emerald-400" />
              <h2 className="font-display text-lg font-bold tracking-wide text-zinc-100">
                {isOwner ? 'Caja y Cobros' : 'Caja del Turno (Hoy)'}
              </h2>
            </div>
            <span className="text-xs text-zinc-400 capitalize">
              {isOwner ? cashMetrics.monthLabel : 'Solo movimientos del día'}
            </span>
          </div>

          <div className={isOwner ? 'grid grid-cols-1 gap-4 lg:grid-cols-3' : 'grid grid-cols-1 gap-4'}>
            {/* Caja de Hoy */}
            <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-zinc-400">Caja de Hoy</span>
                <Banknote className="h-4 w-4 text-emerald-400" />
              </div>
              <div className="mt-2 flex items-baseline justify-between gap-2">
                <span className="font-mono text-3xl font-bold text-emerald-400 tabular-nums">
                  {loading ? '—' : formatARS(summary.totalCajaHoy)}
                </span>
                <span className="text-xs text-zinc-400 tabular-nums">
                  {summary.pagosHoyCount} {summary.pagosHoyCount === 1 ? 'cobro' : 'cobros'}
                </span>
              </div>
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1 text-xs text-zinc-300 tabular-nums">
                  <span>Ef: <strong className="font-mono text-zinc-100">{formatARS(summary.efectivoHoy)}</strong></span>
                  <span aria-hidden="true" className="text-zinc-600">·</span>
                  <span>Tr: <strong className="font-mono text-zinc-100">{formatARS(summary.transferenciaHoy)}</strong></span>
                </div>
                <button
                  type="button"
                  onClick={() => setShowCajaMovements((prev) => !prev)}
                  className="inline-flex items-center gap-1 text-xs font-medium text-emerald-400 hover:underline"
                >
                  <span>{showCajaMovements ? 'Ocultar detalle' : 'Ver detalle'}</span>
                  {showCajaMovements ? (
                    <ChevronUp className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDown className="h-3.5 w-3.5" />
                  )}
                </button>
              </div>
            </div>

            {isOwner && (
              <>
                {/* Ingresos del Mes Actual */}
                <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-zinc-400 capitalize">
                      Ingresos de {cashMetrics.monthLabel}
                    </span>
                    <TrendingUp className="h-4 w-4 text-emerald-400" />
                  </div>
                  <div className="mt-2 flex items-baseline justify-between gap-2">
                    <span className="font-mono text-3xl font-bold text-zinc-100 tabular-nums">
                      {loading ? '—' : formatARS(cashMetrics.totalMes)}
                    </span>
                    <span className="text-xs text-zinc-400 tabular-nums">
                      {cashMetrics.pagosMesCount} cuotas cobradas
                    </span>
                  </div>

                  {(() => {
                    const total = cashMetrics.totalMes || 1;
                    const efPct =
                      cashMetrics.totalMes > 0
                        ? Math.round((cashMetrics.efectivoMes / total) * 100)
                        : 0;
                    const trPct = cashMetrics.totalMes > 0 ? 100 - efPct : 0;
                    return (
                      <div className="mt-3 space-y-1.5">
                        <div className="flex h-2 w-full overflow-hidden rounded-full bg-zinc-800">
                          <div
                            style={{ width: `${efPct}%` }}
                            className="bg-emerald-400 transition-all"
                            title={`Efectivo ${efPct}%`}
                          />
                          <div
                            style={{ width: `${trPct}%` }}
                            className="bg-sky-400 transition-all"
                            title={`Transferencia ${trPct}%`}
                          />
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-zinc-400 tabular-nums">
                          <span className="inline-flex items-center gap-1.5">
                            <span className="h-2 w-2 rounded-full bg-emerald-400" />
                            Ef: <strong className="font-mono text-zinc-200">{formatARS(cashMetrics.efectivoMes)}</strong> ({efPct}%)
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="h-2 w-2 rounded-full bg-sky-400" />
                            Tr: <strong className="font-mono text-zinc-200">{formatARS(cashMetrics.transferenciaMes)}</strong> ({trPct}%)
                          </span>
                        </div>
                      </div>
                    );
                  })()}
                </div>

                {/* Ticket Promedio del Mes */}
                <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-5">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-medium text-zinc-400">
                      Ticket Promedio del Mes
                    </span>
                    <CreditCard className="h-4 w-4 text-emerald-400" />
                  </div>
                  <div className="mt-2 flex items-baseline justify-between gap-2">
                    <span className="font-mono text-3xl font-bold text-zinc-100 tabular-nums">
                      {loading ? '—' : formatARS(cashMetrics.ticketPromedioMes)}
                    </span>
                    <span className="text-xs text-zinc-400 tabular-nums">
                      por cuota cobrada
                    </span>
                  </div>
                  <p className="mt-3 text-xs text-zinc-500 tabular-nums">
                    Cuota estándar configurada: <strong className="font-mono text-zinc-300">{formatARS(cuotaEstandar)}</strong>
                  </p>
                </div>
              </>
            )}
          </div>

          {/* Owner-only Operator Revenue Breakdown */}
          {isOwner && (operadoresHoy.length > 0 || operadoresMes.length > 0) && (
            <div
              aria-label="Resumen de cobros por operador"
              className="rounded-xl border border-zinc-800 bg-zinc-900 px-4 py-3 text-xs"
            >
              <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="font-semibold text-zinc-300">Por operador (Hoy):</span>
                  {operadoresHoy.length === 0 ? (
                    <span className="text-zinc-500">Sin cobros hoy</span>
                  ) : (
                    operadoresHoy.map((op, idx) => (
                      <React.Fragment key={`hoy-${op.operador}`}>
                        {idx > 0 && <span className="text-zinc-700">·</span>}
                        <span className="text-zinc-300 tabular-nums">
                          {op.operador}:{' '}
                          <strong className="font-mono text-emerald-400">{formatARS(op.total)}</strong>
                          <span className="text-zinc-500"> ({op.count})</span>
                        </span>
                      </React.Fragment>
                    ))
                  )}
                </div>
                {operadoresMes.length > 0 && (
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-zinc-400">
                    <span className="font-medium text-zinc-400">Mes:</span>
                    {operadoresMes.map((op, idx) => (
                      <React.Fragment key={`mes-${op.operador}`}>
                        {idx > 0 && <span className="text-zinc-700">·</span>}
                        <span className="tabular-nums">
                          {op.operador}:{' '}
                          <strong className="font-mono text-zinc-200">{formatARS(op.total)}</strong>
                        </span>
                      </React.Fragment>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}

          {/* 7-day collections comparison chart (Owner only) */}
          {isOwner && (
            <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <BarChart3 className="h-4 w-4 text-emerald-400" />
                  <h3 className="font-display text-lg font-bold text-zinc-100">
                    Recaudación Últimos 7 Días
                  </h3>
                </div>
                <span className="font-mono text-xs text-zinc-400 tabular-nums">
                  Hoy: {formatARS(summary.totalCajaHoy)}
                </span>
              </div>

              <div
                className="mt-4 flex h-36 items-end gap-2 sm:gap-3"
                role="img"
                aria-label="Gráfico comparativo de cobros en los últimos 7 días"
              >
                {cashMetrics.last7Days.map((day, idx) => {
                  const heightPct =
                    day.total > 0
                      ? Math.max(10, Math.round((day.total / cashMetrics.maxDayTotal) * 100))
                      : 4;
                  const isToday = idx === cashMetrics.last7Days.length - 1;
                  return (
                    <div
                      key={day.iso}
                      className="group flex h-full flex-1 flex-col items-center justify-end gap-1.5"
                    >
                      <span className="font-mono text-[10px] text-zinc-400 tabular-nums">
                        {day.total > 0 ? `$${Math.round(day.total / 1000)}k` : '$0'}
                      </span>
                      <div className="flex w-full flex-1 items-end">
                        <div
                          style={{ height: `${heightPct}%` }}
                          title={`${day.label}: ${formatARS(day.total)} (${day.count} cobros)`}
                          className={`w-full rounded-t transition-colors ${
                            isToday
                              ? 'bg-emerald-400'
                              : day.total > 0
                              ? 'bg-emerald-500/45 group-hover:bg-emerald-500/75'
                              : 'bg-zinc-800'
                          }`}
                        />
                      </div>
                      <span
                        className={`text-[11px] capitalize tabular-nums ${
                          isToday ? 'font-semibold text-emerald-400' : 'text-zinc-500'
                        }`}
                      >
                        {day.label}
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Read-only Immutable Cash Register Ledger */}
          {showCajaMovements && (
            <div
              aria-label="Movimientos de caja de hoy"
              className="rounded-xl border border-zinc-800 bg-zinc-900 p-4 sm:p-5"
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-3">
                <div className="flex items-center gap-2">
                  <ShieldCheck className="h-4 w-4 text-emerald-400" />
                  <h3 className="font-display text-xl font-bold text-zinc-100">
                    Historial de Cobros de Hoy (Solo lectura)
                  </h3>
                </div>
                <span className="font-mono text-xs text-zinc-400 tabular-nums">
                  {pagosHoy.length} movimientos
                </span>
              </div>

              <div className="mt-3 flex items-start gap-2 rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-xs text-zinc-400">
                <Info className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <span>
                  Por seguridad contable, los pagos históricos no se editan ni eliminan. Si cargaste un cobro erróneo, registrá un ajuste o nota aparte sin borrar el historial.
                </span>
              </div>

              {pagosHoy.length === 0 ? (
                <p className="py-6 text-center text-xs text-zinc-500">
                  Aún no se registraron pagos en la jornada de hoy.
                </p>
              ) : (
                <div className="mt-3 divide-y divide-zinc-800/70 text-xs">
                  {pagosHoy.map((p) => {
                    const timeStr = new Date(p.fecha_pago).toLocaleTimeString('es-AR', {
                      hour: '2-digit',
                      minute: '2-digit',
                      hour12: false,
                    });
                    return (
                      <div key={p.id} className="flex items-center justify-between gap-3 py-2.5">
                        <div className="min-w-0">
                          <span className="font-semibold text-zinc-100">
                            {socioNameMap.get(p.socio_id) || 'Socio'}
                          </span>
                          <span className="mx-2 text-zinc-600">·</span>
                          <span className="text-zinc-400">{p.metodo}</span>
                          {isOwner && p.registrado_por && (
                            <>
                              <span className="mx-2 text-zinc-700">·</span>
                              <span className="text-zinc-400">
                                Cobrado por: <strong className="font-medium text-zinc-200">{p.registrado_por}</strong>
                              </span>
                            </>
                          )}
                        </div>
                        <div className="flex items-center gap-3 shrink-0 font-mono tabular-nums">
                          <span className="text-zinc-500">{timeStr}</span>
                          <span className="font-semibold text-emerald-400">
                            {formatARS(Number(p.monto))}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>
          )}
        </section>
      )}

      {/* 2. MEMBERS & ACCESS METRICS + HOURLY CHECK-IN COUNTER (Grouped together) */}
      <section aria-label="Métricas de socios y accesos por hora" className="space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Activity className="h-4 w-4 text-emerald-400" />
            <h2 className="font-display text-lg font-bold tracking-wide text-zinc-100">
              Socios y Accesos
            </h2>
          </div>
          <div className="flex flex-wrap items-center gap-2 text-xs text-zinc-400 tabular-nums">
            <span>{summary.padronActualCount} en padrón actual</span>
            {summary.historicos > 0 && (
              <>
                <span aria-hidden="true" className="text-zinc-700">·</span>
                <button
                  type="button"
                  onClick={() =>
                    handleFilterChange(statusFilter === 'historicos' ? 'todos' : 'historicos')
                  }
                  className="text-zinc-500 underline-offset-2 hover:text-zinc-300 hover:underline"
                >
                  {summary.historicos} históricos (+60d)
                </button>
              </>
            )}
          </div>
        </div>

        <div className="grid grid-cols-1 gap-4 lg:grid-cols-12">
          {/* Grouped Member & Access KPI Cards */}
          <div className="grid grid-cols-2 gap-4 lg:col-span-5">
            <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-4 sm:p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-zinc-400">Socios Activos</span>
                <Users className="h-4 w-4 text-emerald-400" />
              </div>
              <p className="mt-2 font-mono text-3xl font-bold text-zinc-100 tabular-nums">
                {loading ? '—' : summary.activos}
              </p>
              <p className="mt-1 text-xs text-zinc-500 tabular-nums">
                de {summary.padronActualCount} actuales
              </p>
            </div>

            <button
              type="button"
              onClick={() => handleFilterChange(statusFilter === 'por_vencer' ? 'todos' : 'por_vencer')}
              className="rounded-xl border border-zinc-800 bg-zinc-900 p-4 text-left transition-colors hover:border-amber-500/50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-amber-500 sm:p-5"
            >
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-zinc-400">Por Vencer (1–3d)</span>
                <AlertTriangle className="h-4 w-4 text-amber-400" />
              </div>
              <p className="mt-2 font-mono text-3xl font-bold text-amber-400 tabular-nums">
                {loading ? '—' : summary.porVencer}
              </p>
              <p className="mt-1 text-xs text-zinc-500">
                {statusFilter === 'por_vencer' ? 'Filtro activo' : 'Tocá para filtrar'}
              </p>
            </button>

            <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-4 sm:p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-zinc-400">Ingresos de Hoy</span>
                <UserCheck className="h-4 w-4 text-emerald-400" />
              </div>
              <p className="mt-2 font-mono text-3xl font-bold text-zinc-100 tabular-nums">
                {loading ? '—' : accessMetrics.todayCount}
              </p>
              <p className="mt-1 text-xs text-zinc-500">Accesos habilitados hoy</p>
            </div>

            <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-4 sm:p-5">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-zinc-400">Promedio Diario</span>
                <Activity className="h-4 w-4 text-emerald-400" />
              </div>
              <p className="mt-2 font-mono text-3xl font-bold text-zinc-100 tabular-nums">
                {loading ? '—' : accessMetrics.avgDaily}
              </p>
              <p className="mt-1 text-xs text-zinc-500 tabular-nums">
                Pico 7d: <strong className="font-mono text-zinc-300">{accessMetrics.hours7d.peak.label}</strong>
              </p>
            </div>
          </div>

          {/* Hourly Check-in Counter Chart (06h - 22h) */}
          {(() => {
            const series =
              hourlyScope === 'hoy' ? accessMetrics.hoursHoy : accessMetrics.hours7d;
            return (
              <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-5 lg:col-span-7">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="flex items-center gap-2">
                      <BarChart3 className="h-4 w-4 text-emerald-400" />
                      <h3 className="font-display text-lg font-bold text-zinc-100">
                        Ingresos por Hora (06:00 a 22:00)
                      </h3>
                    </div>
                    <p className="mt-0.5 text-xs text-zinc-400 tabular-nums">
                      Hora pico {hourlyScope === 'hoy' ? 'hoy' : 'últimos 7d'}:{' '}
                      <strong className="font-mono text-emerald-400">
                        {series.peak.label} ({series.peak.count})
                      </strong>
                    </p>
                  </div>

                  <div
                    role="tablist"
                    aria-label="Período de ingresos por hora"
                    className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 p-1"
                  >
                    <button
                      type="button"
                      role="tab"
                      aria-selected={hourlyScope === 'hoy'}
                      onClick={() => setHourlyScope('hoy')}
                      className={`min-h-[32px] rounded-md px-2.5 text-xs font-semibold transition-colors ${
                        hourlyScope === 'hoy'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      Hoy
                    </button>
                    <button
                      type="button"
                      role="tab"
                      aria-selected={hourlyScope === '7d'}
                      onClick={() => setHourlyScope('7d')}
                      className={`min-h-[32px] rounded-md px-2.5 text-xs font-semibold transition-colors ${
                        hourlyScope === '7d'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : 'text-zinc-400 hover:text-zinc-200'
                      }`}
                    >
                      Últimos 7d
                    </button>
                  </div>
                </div>

                <div
                  className="mt-5 flex h-44 items-end gap-1 sm:gap-1.5"
                  role="img"
                  aria-label="Contador por hora con cantidad de ingresos de socios"
                >
                  {series.list.map((bar) => {
                    const heightPct =
                      bar.count > 0
                        ? Math.max(10, Math.round((bar.count / series.max) * 100))
                        : 4;
                    const isPeak = bar.hour === series.peak.hour && bar.count > 0;
                    return (
                      <div
                        key={bar.hour}
                        className="group flex h-full flex-1 flex-col items-center justify-end gap-1"
                      >
                        <span
                          className={`font-mono text-[10px] tabular-nums ${
                            isPeak
                              ? 'font-bold text-emerald-400'
                              : bar.count > 0
                              ? 'text-zinc-300'
                              : 'text-zinc-600'
                          }`}
                        >
                          {bar.count}
                        </span>
                        <div className="flex w-full flex-1 items-end">
                          <div
                            style={{ height: `${heightPct}%` }}
                            title={`${bar.label}: ${bar.count} ingresos`}
                            className={`w-full rounded-t transition-colors ${
                              isPeak
                                ? 'bg-emerald-400'
                                : bar.count > 0
                                ? 'bg-emerald-500/45 group-hover:bg-emerald-500/75'
                                : 'bg-zinc-800'
                            }`}
                          />
                        </div>
                        <span className="font-mono text-[10px] text-zinc-500 tabular-nums">
                          {bar.hour % 2 === 0 ? bar.label : ''}
                        </span>
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })()}
        </div>
      </section>

      {/* Search + Segmented Filters + Mobile CTA */}
      <section className="rounded-xl border border-zinc-800 bg-zinc-900 p-4 sm:p-5">
        <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
          <div className="relative flex-1">
            <Search className="pointer-events-none absolute left-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => handleSearchChange(e.target.value)}
              placeholder="Buscar socio por nombre, DNI o teléfono (54911...)"
              aria-label="Buscar socio por nombre, DNI o teléfono"
              className="min-h-[44px] w-full rounded-lg border border-zinc-800 bg-zinc-950 pl-10 pr-4 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <div
              role="tablist"
              aria-label="Filtrar por estado"
              className="flex flex-1 items-center gap-1 overflow-x-auto rounded-lg border border-zinc-800 bg-zinc-950 p-1 sm:flex-initial"
            >
              {(
                [
                  { id: 'todos', label: `Todos (${summary.padronActualCount})` },
                  { id: 'activos', label: `Activos (${summary.activos})` },
                  { id: 'por_vencer', label: `Por vencer (${summary.porVencer})` },
                  { id: 'vencidos', label: `Vencidos (${summary.vencidos})` },
                  { id: 'historicos', label: `Históricos (+60d vencidos) (${summary.historicos})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  role="tab"
                  type="button"
                  aria-selected={statusFilter === tab.id}
                  onClick={() => handleFilterChange(tab.id)}
                  className={`min-h-[36px] rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                    statusFilter === tab.id
                      ? 'bg-zinc-800 text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            {canEdit && (
              <button
                type="button"
                onClick={onOpenNewModal}
                className="inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 whitespace-nowrap shrink-0 md:hidden"
              >
                <UserPlus className="h-4 w-4" />
                <span>Nuevo Socio</span>
              </button>
            )}
          </div>
        </div>

        {/* Results Count */}
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800 pb-3 text-xs text-zinc-400">
          <div className="flex flex-wrap items-center gap-2">
            <span className="tabular-nums">
              Mostrando {visibleSocios.length} de {filteredSocios.length} socios
            </span>
            {!canEdit && (
              <span className="text-zinc-500">· Consulta en puerta (Solo lectura)</span>
            )}
          </div>
          {searchQuery && (
            <button
              type="button"
              onClick={() => handleSearchChange('')}
              className="text-emerald-400 hover:underline"
            >
              Limpiar búsqueda
            </button>
          )}
        </div>

        {/* Empty / Loading States */}
        {loading ? (
          <div className="divide-y divide-zinc-800/80">
            {Array.from({ length: 6 }).map((_, i) => (
              <div key={i} className="flex items-center justify-between py-4">
                <div className="space-y-2">
                  <div className="h-4 w-44 animate-pulse rounded bg-zinc-800" />
                  <div className="h-3 w-28 animate-pulse rounded bg-zinc-800" />
                </div>
                <div className="h-9 w-36 animate-pulse rounded-lg bg-zinc-800" />
              </div>
            ))}
          </div>
        ) : visibleSocios.length === 0 ? (
          <div className="py-12 text-center">
            <p className="text-sm font-medium text-zinc-300">
              No se encontraron socios con ese criterio.
            </p>
            <p className="mt-1 text-xs text-zinc-500">
              Probá otro nombre, DNI, teléfono o cambiá el filtro de estado.
            </p>
          </div>
        ) : (
          <>
            {/* Desktop Table (zero horizontal scroll: 3 data blocks + compact actions) */}
            <div className="hidden md:block">
              <table className="w-full border-collapse text-left">
                <thead>
                  <tr className="border-b border-zinc-800 text-xs font-medium text-zinc-400">
                    <th className="py-3 pr-4">Socio</th>
                    <th className="px-3 py-3">Estado</th>
                    <th className="px-3 py-3">Vencimiento</th>
                    <th className="py-3 pl-3 text-right">Acciones</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/70 text-sm">
                  {visibleSocios.map((socio, rowIdx) => {
                    const status = getSocioStatus(socio.fecha_vencimiento);
                    const isUploadingFicha = uploadingFichaId === socio.id;
                    const isUploadingFoto = uploadingFotoId === socio.id;
                    const isCopied = copiedId === socio.id;
                    const hasPhoto = Boolean(
                      socio.foto_url || loadCachedSocioPhoto(socio.id, socio.qr_token)
                    );
                    const emergency = formatEmergencyContact(socio);
                    const isMenuOpen = openMenuSocioId === socio.id;
                    const openUpward = visibleSocios.length > 3 && rowIdx >= visibleSocios.length - 2;

                    return (
                      <tr
                        key={socio.id}
                        className="transition-colors hover:bg-zinc-950/60"
                      >
                        <td className="py-3 pr-4 align-top">
                          <div className="flex items-start gap-3">
                            <SocioMiniAvatar
                              socio={socio}
                              readOnly={!canEdit}
                              onClick={() => handlePhotoBadgeClick(socio)}
                            />
                            <div className="min-w-0 space-y-0.5">
                              <span className="block truncate font-semibold text-zinc-100">
                                {socio.nombre}
                              </span>
                              <div className="flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-xs text-zinc-400">
                                <a
                                  href={`tel:${socio.telefono}`}
                                  title={`Llamar a ${socio.nombre}`}
                                  className="inline-flex items-center gap-1 font-mono text-zinc-300 tabular-nums hover:text-emerald-400 whitespace-nowrap"
                                >
                                  <Phone className="h-3 w-3 shrink-0 text-zinc-500" />
                                  <span>{socio.telefono}</span>
                                </a>
                                {socio.dni && (
                                  <span className="font-mono text-[11px] text-zinc-400 tabular-nums whitespace-nowrap">
                                    DNI {socio.dni}
                                  </span>
                                )}
                              </div>
                              {emergency.hasContact && (
                                <div className="text-[11px] text-amber-300/90">
                                  {emergency.telHref ? (
                                    <a
                                      href={emergency.telHref}
                                      title={`Llamar a contacto de emergencia: ${emergency.label}`}
                                      className="inline-flex items-center gap-1 hover:text-amber-200 hover:underline"
                                    >
                                      <Phone className="h-3 w-3 shrink-0" />
                                      <span>Emerg.: {emergency.label}</span>
                                    </a>
                                  ) : (
                                    <span className="inline-flex items-center gap-1">
                                      <Phone className="h-3 w-3 shrink-0" />
                                      <span>Emerg.: {emergency.label}</span>
                                    </span>
                                  )}
                                </div>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="px-3 py-3 align-middle whitespace-nowrap">
                          <span
                            className={`inline-flex items-center gap-1.5 whitespace-nowrap text-xs font-semibold tabular-nums ${
                              status.kind === 'active'
                                ? 'text-emerald-400'
                                : status.kind === 'expiring'
                                ? 'text-amber-400'
                                : 'text-red-400'
                            }`}
                          >
                            {status.kind === 'active' ? (
                              <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                            ) : status.kind === 'expiring' ? (
                              <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                            ) : (
                              <XCircle className="h-3.5 w-3.5 shrink-0" />
                            )}
                            <span>{status.label}</span>
                          </span>
                        </td>
                        <td className="px-3 py-3 align-middle font-mono text-xs text-zinc-400 tabular-nums whitespace-nowrap">
                          {formatDateAR(socio.fecha_vencimiento)}
                        </td>
                        <td className="py-3 pl-3 align-middle whitespace-nowrap">
                          {canEdit ? (
                            <div className="flex items-center justify-end gap-1.5">
                              {canCobros && (
                                <button
                                  type="button"
                                  onClick={() => openRenewModal(socio)}
                                  className="inline-flex min-h-[36px] w-[124px] items-center justify-center gap-1.5 rounded-lg bg-zinc-800 px-2.5 py-1.5 text-xs font-semibold text-zinc-100 transition-colors hover:bg-emerald-500 hover:text-zinc-950 whitespace-nowrap shrink-0"
                                >
                                  <RefreshCw className="h-3.5 w-3.5 shrink-0" />
                                  <span>Renovar (+30d)</span>
                                </button>
                              )}

                              <a
                                href={getWhatsAppQrLink(socio)}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex min-h-[36px] w-[104px] items-center justify-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs font-semibold text-emerald-400 transition-colors hover:border-emerald-500/60 hover:bg-emerald-500/10 whitespace-nowrap shrink-0"
                              >
                                <MessageCircle className="h-3.5 w-3.5 shrink-0" />
                                <span>Enviar QR</span>
                              </a>

                              <button
                                type="button"
                                onClick={() => openEditModal(socio)}
                                title={`Editar datos de ${socio.nombre}`}
                                aria-label={`Editar socio ${socio.nombre}`}
                                className="inline-flex min-h-[36px] w-[84px] items-center justify-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:border-zinc-500 hover:text-white whitespace-nowrap shrink-0"
                              >
                                <Pencil className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
                                <span>Editar</span>
                              </button>

                              <div
                                ref={isMenuOpen ? actionMenuRef : undefined}
                                className="relative shrink-0"
                              >
                                <button
                                  type="button"
                                  aria-haspopup="menu"
                                  aria-expanded={isMenuOpen}
                                  aria-label={`Más acciones para ${socio.nombre}`}
                                  onClick={() =>
                                    setOpenMenuSocioId((prev) =>
                                      prev === socio.id ? null : socio.id
                                    )
                                  }
                                  className={`inline-flex min-h-[36px] items-center gap-1 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                                    isMenuOpen
                                      ? 'border-emerald-500/60 bg-zinc-800 text-white'
                                      : 'border-zinc-700 bg-zinc-950 text-zinc-300 hover:border-zinc-500 hover:text-white'
                                  }`}
                                >
                                  <span>Más</span>
                                  <ChevronDown
                                    className={`h-3.5 w-3.5 transition-transform ${
                                      isMenuOpen ? 'rotate-180' : ''
                                    }`}
                                  />
                                </button>

                                {isMenuOpen && (
                                  <div
                                    role="menu"
                                    aria-label={`Acciones secundarias de ${socio.nombre}`}
                                    className={`absolute right-0 z-30 w-52 rounded-xl border border-zinc-700/90 bg-zinc-900 p-1.5 text-left shadow-2xl ${
                                      openUpward ? 'bottom-full mb-1.5' : 'top-full mt-1.5'
                                    }`}
                                  >
                                    <a
                                      role="menuitem"
                                      href={`/carnet/${socio.qr_token}`}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      onClick={() => setOpenMenuSocioId(null)}
                                      className="flex min-h-[36px] w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800 hover:text-white"
                                    >
                                      <ExternalLink className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
                                      <span>Abrir Carnet</span>
                                    </a>

                                    <button
                                      role="menuitem"
                                      type="button"
                                      onClick={() => {
                                        handleCopyCarnet(socio);
                                        setOpenMenuSocioId(null);
                                      }}
                                      className="flex min-h-[36px] w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800 hover:text-white"
                                    >
                                      {isCopied ? (
                                        <>
                                          <Check className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                                          <span className="text-emerald-400">Enlace copiado</span>
                                        </>
                                      ) : (
                                        <>
                                          <Copy className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
                                          <span>Copiar enlace</span>
                                        </>
                                      )}
                                    </button>

                                    <button
                                      role="menuitem"
                                      type="button"
                                      disabled={isUploadingFoto}
                                      onClick={() => {
                                        setOpenMenuSocioId(null);
                                        if (hasPhoto) {
                                          handlePhotoBadgeClick(socio);
                                        } else {
                                          triggerFotoUploadFor(socio);
                                        }
                                      }}
                                      className="flex min-h-[36px] w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800 hover:text-white disabled:opacity-60"
                                    >
                                      {isUploadingFoto ? (
                                        <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400 shrink-0" />
                                      ) : (
                                        <Camera
                                          className={`h-3.5 w-3.5 shrink-0 ${
                                            hasPhoto ? 'text-emerald-400' : 'text-zinc-400'
                                          }`}
                                        />
                                      )}
                                      <span>
                                        {isUploadingFoto
                                          ? 'Subiendo foto...'
                                          : hasPhoto
                                          ? 'Ver / Cambiar foto'
                                          : 'Subir Foto'}
                                      </span>
                                    </button>

                                    <button
                                      role="menuitem"
                                      type="button"
                                      disabled={isUploadingFicha}
                                      onClick={() => {
                                        setOpenMenuSocioId(null);
                                        if (socio.ficha_url) {
                                          handleViewFicha(socio);
                                        } else {
                                          triggerFichaUploadFor(socio);
                                        }
                                      }}
                                      className="flex min-h-[36px] w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-xs font-medium text-zinc-200 transition-colors hover:bg-zinc-800 hover:text-white disabled:opacity-60"
                                    >
                                      {isUploadingFicha ? (
                                        <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400 shrink-0" />
                                      ) : socio.ficha_url ? (
                                        <FileText className="h-3.5 w-3.5 text-emerald-400 shrink-0" />
                                      ) : (
                                        <Upload className="h-3.5 w-3.5 text-zinc-400 shrink-0" />
                                      )}
                                      <span>
                                        {isUploadingFicha
                                          ? 'Subiendo ficha...'
                                          : socio.ficha_url
                                          ? 'Ver Ficha médica'
                                          : 'Subir Ficha médica'}
                                      </span>
                                    </button>

                                    {canDelete && (
                                      <div className="mt-1 border-t border-zinc-800 pt-1">
                                        <button
                                          role="menuitem"
                                          type="button"
                                          onClick={() => {
                                            setOpenMenuSocioId(null);
                                            openDeleteModal(socio);
                                          }}
                                          className="flex min-h-[36px] w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-xs font-semibold text-red-400 transition-colors hover:bg-red-500/15 hover:text-red-300"
                                        >
                                          <Trash2 className="h-3.5 w-3.5 shrink-0" />
                                          <span>Eliminar socio</span>
                                        </button>
                                      </div>
                                    )}
                                  </div>
                                )}
                              </div>
                            </div>
                          ) : (
                            <div className="flex items-center justify-end gap-2">
                              {hasPhoto ? (
                                <button
                                  type="button"
                                  onClick={() => handlePhotoBadgeClick(socio)}
                                  className="inline-flex min-h-[36px] w-28 items-center justify-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 py-1.5 text-xs font-medium text-emerald-300 transition-colors hover:border-emerald-500/50 whitespace-nowrap shrink-0"
                                >
                                  <Camera className="h-3.5 w-3.5 shrink-0" />
                                  <span>Ver foto</span>
                                </button>
                              ) : (
                                <span className="text-xs text-zinc-500 whitespace-nowrap">Solo lectura</span>
                              )}
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List */}
            <div className="divide-y divide-zinc-800/80 md:hidden">
              {visibleSocios.map((socio) => {
                const status = getSocioStatus(socio.fecha_vencimiento);
                const isUploadingFicha = uploadingFichaId === socio.id;
                const isUploadingFoto = uploadingFotoId === socio.id;
                const isCopied = copiedId === socio.id;
                const hasPhoto = Boolean(
                  socio.foto_url || loadCachedSocioPhoto(socio.id, socio.qr_token)
                );

                return (
                  <div key={socio.id} className="py-4">
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex min-w-0 items-center gap-3">
                        <SocioMiniAvatar
                          socio={socio}
                          readOnly={!canEdit}
                          onClick={() => handlePhotoBadgeClick(socio)}
                        />
                        <div className="min-w-0">
                          <h3 className="truncate text-base font-semibold text-zinc-100">
                            {socio.nombre}
                          </h3>
                          <p className="mt-0.5 font-mono text-xs text-zinc-400 tabular-nums">
                            {socio.telefono} · Vence {formatDateAR(socio.fecha_vencimiento)}
                          </p>
                          {(socio.dni || formatEmergencyContact(socio).hasContact) && (
                            <p className="mt-0.5 text-[11px] text-zinc-400">
                              {socio.dni ? (
                                <span className="font-mono tabular-nums">DNI {socio.dni}</span>
                              ) : null}
                              {socio.dni && formatEmergencyContact(socio).hasContact ? ' · ' : null}
                              {formatEmergencyContact(socio).hasContact ? (
                                <span className="text-amber-300/90">
                                  Emerg.: {formatEmergencyContact(socio).label}
                                </span>
                              ) : null}
                            </p>
                          )}
                        </div>
                      </div>

                      {canEdit ? (
                        <div className="flex items-center gap-1.5 shrink-0">
                          <button
                            type="button"
                            disabled={isUploadingFoto}
                            onClick={() =>
                              hasPhoto
                                ? handlePhotoBadgeClick(socio)
                                : triggerFotoUploadFor(socio)
                            }
                            aria-label={hasPhoto ? 'Ver foto del socio' : 'Subir foto del socio'}
                            className={`inline-flex min-h-[40px] items-center gap-1 rounded-lg border px-2.5 text-xs font-medium ${
                              hasPhoto
                                ? 'border-zinc-700 bg-zinc-950 text-emerald-300'
                                : 'border-dashed border-zinc-700 bg-zinc-950 text-zinc-400'
                            }`}
                          >
                            {isUploadingFoto ? (
                              <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            ) : (
                              <Camera className="h-3.5 w-3.5" />
                            )}
                            <span>Foto</span>
                          </button>

                          {socio.ficha_url ? (
                            <button
                              type="button"
                              onClick={() => handleViewFicha(socio)}
                              className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 text-xs font-medium text-emerald-300"
                            >
                              <FileText className="h-3.5 w-3.5" />
                              <span>Ficha</span>
                            </button>
                          ) : (
                            <button
                              type="button"
                              disabled={isUploadingFicha}
                              onClick={() => triggerFichaUploadFor(socio)}
                              className="inline-flex min-h-[40px] items-center gap-1 rounded-lg border border-dashed border-zinc-700 bg-zinc-950 px-2.5 text-xs font-medium text-zinc-400"
                            >
                              {isUploadingFicha ? (
                                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                              ) : (
                                <Upload className="h-3.5 w-3.5" />
                              )}
                              <span>Ficha</span>
                            </button>
                          )}
                        </div>
                      ) : (
                        hasPhoto && (
                          <button
                            type="button"
                            onClick={() => handlePhotoBadgeClick(socio)}
                            aria-label={`Ver foto de ${socio.nombre}`}
                            className="inline-flex min-h-[40px] shrink-0 items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-950 px-2.5 text-xs font-medium text-emerald-300"
                          >
                            <Camera className="h-3.5 w-3.5" />
                            <span>Ver foto</span>
                          </button>
                        )
                      )}
                    </div>

                    <div className="mt-2">
                      <span
                        className={`inline-flex items-center gap-1.5 text-xs font-semibold tabular-nums ${
                          status.kind === 'active'
                            ? 'text-emerald-400'
                            : status.kind === 'expiring'
                            ? 'text-amber-400'
                            : 'text-red-400'
                        }`}
                      >
                        {status.kind === 'active' ? (
                          <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                        ) : status.kind === 'expiring' ? (
                          <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5 shrink-0" />
                        )}
                        <span>{status.label}</span>
                      </span>
                    </div>

                    {canEdit && (
                      <>
                        <div className="mt-3 grid grid-cols-2 gap-2">
                          {canCobros && (
                            <button
                              type="button"
                              onClick={() => openRenewModal(socio)}
                              className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg bg-zinc-800 px-3 text-xs font-semibold text-zinc-100 active:bg-emerald-500 active:text-zinc-950"
                            >
                              <RefreshCw className="h-3.5 w-3.5" />
                              <span>Renovar (+30d)</span>
                            </button>
                          )}
                          <a
                            href={getWhatsAppQrLink(socio)}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-950 px-3 text-xs font-semibold text-emerald-400"
                          >
                            <MessageCircle className="h-3.5 w-3.5" />
                            <span>Enviar QR</span>
                          </a>
                        </div>

                        <div className="mt-2 grid grid-cols-2 gap-2">
                          <a
                            href={`/carnet/${socio.qr_token}`}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-3 text-xs font-medium text-zinc-200"
                          >
                            <ExternalLink className="h-3.5 w-3.5 text-zinc-400" />
                            <span>Abrir Carnet</span>
                          </a>
                          <button
                            type="button"
                            onClick={() => handleCopyCarnet(socio)}
                            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-3 text-xs font-medium text-zinc-200"
                          >
                            {isCopied ? (
                              <>
                                <Check className="h-3.5 w-3.5 text-emerald-400" />
                                <span className="text-emerald-400">URL Copiada</span>
                              </>
                            ) : (
                              <>
                                <Copy className="h-3.5 w-3.5 text-zinc-400" />
                                <span>Copiar Carnet</span>
                              </>
                            )}
                          </button>
                        </div>

                        <div className={`mt-2 grid gap-2 ${canDelete ? 'grid-cols-2' : 'grid-cols-1'}`}>
                          <button
                            type="button"
                            onClick={() => openEditModal(socio)}
                            className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-3 text-xs font-medium text-zinc-200"
                          >
                            <Pencil className="h-3.5 w-3.5 text-zinc-400" />
                            <span>Editar</span>
                          </button>
                          {canDelete && (
                            <button
                              type="button"
                              onClick={() => openDeleteModal(socio)}
                              className="flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-3 text-xs font-medium text-red-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" />
                              <span>Eliminar socio</span>
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>

            {visibleSocios.length < filteredSocios.length && (
              <div className="mt-4 flex justify-center border-t border-zinc-800 pt-4">
                <button
                  type="button"
                  onClick={() => setVisibleLimit((prev) => prev + PAGE_SIZE)}
                  className="min-h-[44px] rounded-lg border border-zinc-700 bg-zinc-950 px-5 py-2 text-xs font-semibold text-zinc-200 transition-colors hover:border-zinc-500 hover:text-white"
                >
                  Mostrar más ({filteredSocios.length - visibleSocios.length} restantes)
                </button>
              </div>
            )}
          </>
        )}
      </section>

      {/* Modal: + Nuevo Socio */}
      {canEdit && showNewModal && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="new-member-title"
        >
          <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-2xl border border-zinc-800 bg-zinc-900 p-6 sm:rounded-2xl">
            <div className="flex items-center justify-between">
              <h2 id="new-member-title" className="font-display text-2xl font-bold text-zinc-100">
                Nuevo Socio
              </h2>
              <button
                type="button"
                onClick={handleCloseNew}
                aria-label="Cerrar modal"
                className="flex h-10 w-10 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleCreateSubmit} className="mt-5 space-y-4">
              <div>
                <label htmlFor="new-nombre" className="block text-xs font-medium text-zinc-300">
                  Nombre completo
                </label>
                <input
                  id="new-nombre"
                  type="text"
                  required
                  minLength={2}
                  maxLength={100}
                  autoFocus
                  value={newNombre}
                  onChange={(e) => {
                    setNewNombre(e.target.value);
                    setNewHomonymWarning(null);
                    setNewConfirmHomonym(false);
                  }}
                  placeholder="Ej. Julián Álvarez"
                  className="mt-1.5 min-h-[44px] w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="new-telefono" className="block text-xs font-medium text-zinc-300">
                    Teléfono WhatsApp
                  </label>
                  <input
                    id="new-telefono"
                    type="tel"
                    required
                    maxLength={20}
                    value={newTelefono}
                    onChange={(e) => {
                      setNewTelefono(e.target.value);
                      setNewHomonymWarning(null);
                      setNewConfirmHomonym(false);
                    }}
                    placeholder="5491155443322"
                    className="mt-1.5 min-h-[44px] w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500 focus:outline-none tabular-nums"
                  />
                </div>

                <div>
                  <label htmlFor="new-dni" className="block text-xs font-medium text-zinc-300">
                    DNI (opcional)
                  </label>
                  <input
                    id="new-dni"
                    type="text"
                    maxLength={20}
                    value={newDni}
                    onChange={(e) => {
                      setNewDni(e.target.value);
                      setNewHomonymWarning(null);
                      setNewConfirmHomonym(false);
                    }}
                    placeholder="Ej. 34567890"
                    className="mt-1.5 min-h-[44px] w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500 focus:outline-none tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="new-emergencia-nombre" className="block text-xs font-medium text-zinc-300">
                    Contacto de emergencia (opcional)
                  </label>
                  <input
                    id="new-emergencia-nombre"
                    type="text"
                    maxLength={80}
                    value={newEmergencyNombre}
                    onChange={(e) => setNewEmergencyNombre(e.target.value)}
                    placeholder="Ej. María - Madre"
                    className="mt-1.5 min-h-[44px] w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="new-emergencia-tel" className="block text-xs font-medium text-zinc-300">
                    Teléfono de emergencia (opcional)
                  </label>
                  <input
                    id="new-emergencia-tel"
                    type="tel"
                    maxLength={20}
                    value={newEmergencyTelefono}
                    onChange={(e) => setNewEmergencyTelefono(e.target.value)}
                    placeholder="Ej. 11 5555-4444"
                    className="mt-1.5 min-h-[44px] w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500 focus:outline-none tabular-nums"
                  />
                </div>
              </div>

              {/* Editable Expiration Date */}
              <div>
                <label htmlFor="new-vencimiento" className="block text-xs font-medium text-zinc-300">
                  Fecha de vencimiento
                </label>
                <div className="relative mt-1.5">
                  <Calendar className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                  <input
                    id="new-vencimiento"
                    type="date"
                    required
                    value={newFechaVencimiento}
                    onChange={(e) => setNewFechaVencimiento(e.target.value)}
                    className="min-h-[44px] w-full rounded-lg border border-zinc-800 bg-zinc-950 pl-10 pr-3 font-mono text-sm text-zinc-100 focus:border-emerald-500 focus:outline-none tabular-nums"
                  />
                </div>
                <p className="mt-1 text-xs text-zinc-500">
                  Por defecto +30 días ({formatDateAR(addDaysISO(today, 30))}). Podés editarla para migraciones o ajustar el día de corte.
                </p>
              </div>

              {/* Payment Mode Toggle: Charge today vs Migration without charging */}
              <div>
                <span className="block text-xs font-medium text-zinc-300">
                  Registro en caja
                </span>
                <div className="mt-1.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
                  <button
                    type="button"
                    onClick={() => setNewRegistrarPago(true)}
                    className={`flex min-h-[44px] items-center justify-center rounded-lg border px-3 text-xs font-semibold transition-colors ${
                      newRegistrarPago
                        ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Cobrar ahora
                  </button>
                  <button
                    type="button"
                    onClick={() => setNewRegistrarPago(false)}
                    className={`flex min-h-[44px] items-center justify-center rounded-lg border px-3 text-xs font-semibold transition-colors ${
                      !newRegistrarPago
                        ? 'border-amber-500 bg-amber-500/15 text-amber-300'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    Solo alta / migración (sin sumar a la caja de hoy)
                  </button>
                </div>
              </div>

              {newRegistrarPago && (
                <>
                  <div>
                    <label htmlFor="new-monto" className="block text-xs font-medium text-zinc-300">
                      Monto ($)
                    </label>
                    <input
                      id="new-monto"
                      type="number"
                      min="0"
                      step="500"
                      required
                      value={newMonto}
                      onChange={(e) => setNewMonto(e.target.value)}
                      className="mt-1.5 min-h-[44px] w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 font-mono text-sm text-zinc-100 focus:border-emerald-500 focus:outline-none tabular-nums"
                    />
                  </div>

                  <div>
                    <span className="block text-xs font-medium text-zinc-300">Método de pago</span>
                    <div className="mt-1.5 grid grid-cols-2 gap-2">
                      {(['Efectivo', 'Transferencia'] as const).map((m) => (
                        <button
                          key={m}
                          type="button"
                          onClick={() => setNewMetodo(m)}
                          className={`flex min-h-[44px] items-center justify-center gap-2 rounded-lg border text-xs font-semibold transition-colors ${
                            newMetodo === m
                              ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                              : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200'
                          }`}
                        >
                          {m === 'Efectivo' ? (
                            <Banknote className="h-4 w-4" />
                          ) : (
                            <CreditCard className="h-4 w-4" />
                          )}
                          <span>{m}</span>
                        </button>
                      ))}
                    </div>
                  </div>
                </>
              )}

              {/* Optional Member Identity Photo */}
              <div>
                <label htmlFor="new-foto" className="block text-xs font-medium text-zinc-300">
                  Foto del Socio (opcional · verificación en puerta)
                </label>

                {newFoto ? (
                  <div className="mt-1.5 flex items-center justify-between gap-3 rounded-lg border border-zinc-800 bg-zinc-950 p-2.5">
                    <div className="flex items-center gap-3 min-w-0">
                      <img
                        src={newFoto.dataUrl}
                        alt="Vista previa foto del socio"
                        className="h-12 w-12 shrink-0 rounded-full object-cover border border-emerald-500/50"
                      />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-emerald-400">
                          Foto lista ({newFoto.sizeKB} KB)
                        </p>
                        <p className="font-mono text-[11px] text-zinc-500 tabular-nums">
                          {newFoto.width}×{newFoto.height}px · JPEG
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setNewFoto(null)}
                      aria-label="Quitar foto del socio"
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-red-400"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <label
                    htmlFor="new-foto"
                    className="mt-1.5 flex min-h-[48px] cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-zinc-700 bg-zinc-950 px-3 py-2.5 text-xs font-medium text-zinc-300 transition-colors hover:border-emerald-500/60 hover:text-emerald-300"
                  >
                    {newFotoCompressing ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                        <span>Comprimiendo foto...</span>
                      </>
                    ) : (
                      <>
                        <User className="h-4 w-4 text-zinc-400" />
                        <span>Tomar selfie o elegir foto del socio</span>
                      </>
                    )}
                    <input
                      id="new-foto"
                      type="file"
                      accept="image/*"
                      capture="user"
                      onChange={handleNewFotoChange}
                      className="sr-only"
                    />
                  </label>
                )}
              </div>

              {/* Optional Medical Waiver Photo */}
              <div>
                <label htmlFor="new-ficha" className="block text-xs font-medium text-zinc-300">
                  Foto de Ficha / Deslinde firmado (opcional)
                </label>

                {newFicha ? (
                  <div className="mt-1.5 flex items-center justify-between gap-3 rounded-lg border border-zinc-800 bg-zinc-950 p-2.5">
                    <div className="flex items-center gap-3 min-w-0">
                      <img
                        src={newFicha.dataUrl}
                        alt="Vista previa de ficha médica"
                        className="h-12 w-12 shrink-0 rounded object-cover border border-zinc-700"
                      />
                      <div className="min-w-0">
                        <p className="truncate text-xs font-semibold text-emerald-400">
                          Ficha lista ({newFicha.sizeKB} KB)
                        </p>
                        <p className="font-mono text-[11px] text-zinc-500 tabular-nums">
                          {newFicha.width}×{newFicha.height}px · JPEG
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setNewFicha(null)}
                      aria-label="Quitar ficha"
                      className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-red-400"
                    >
                      <Trash2 className="h-4 w-4" />
                    </button>
                  </div>
                ) : (
                  <label
                    htmlFor="new-ficha"
                    className="mt-1.5 flex min-h-[48px] cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-zinc-700 bg-zinc-950 px-3 py-2.5 text-xs font-medium text-zinc-300 transition-colors hover:border-emerald-500/60 hover:text-emerald-300"
                  >
                    {newFichaCompressing ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                        <span>Comprimiendo ficha...</span>
                      </>
                    ) : (
                      <>
                        <Camera className="h-4 w-4 text-zinc-400" />
                        <span>Sacar foto de ficha o elegir archivo</span>
                      </>
                    )}
                    <input
                      id="new-ficha"
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={handleNewFichaChange}
                      className="sr-only"
                    />
                  </label>
                )}
              </div>

              {/* WhatsApp Promos Opt-in Switch */}
              <label className="flex cursor-pointer items-start justify-between gap-3 rounded-lg border border-zinc-800 bg-zinc-950 px-3.5 py-3">
                <div className="min-w-0">
                  <span className="block text-xs font-medium text-zinc-200">
                    Acepta promociones por WhatsApp
                  </span>
                  <span className="mt-0.5 block text-[11px] text-zinc-500">
                    Si está desactivado, no aparecerá en campañas de reactivación (Ley 25.326).
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={newAceptaPromos}
                  onChange={(e) => setNewAceptaPromos(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-zinc-700 bg-zinc-900 text-emerald-500 focus:ring-emerald-500"
                />
              </label>

              <div className="rounded-lg border border-zinc-800 bg-zinc-950 px-3.5 py-2.5 text-xs text-zinc-400">
                Vencimiento asignado:{' '}
                <strong className="font-mono text-emerald-400 tabular-nums">
                  {isValidISODate(newFechaVencimiento) ? formatDateAR(newFechaVencimiento) : '—'}
                </strong>
                {!newRegistrarPago && (
                  <span className="ml-2 text-amber-300">· Sin ingreso en caja de hoy</span>
                )}
              </div>

              {newHomonymWarning && (
                <div
                  role="alert"
                  className="rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-amber-200"
                >
                  <div className="flex items-start gap-2.5">
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                    <p className="leading-relaxed">
                      Posible duplicado: ya existe{' '}
                      <strong className="text-white">{newHomonymWarning.nombre}</strong> (
                      {newHomonymWarning.telefono}, vence{' '}
                      {formatDateAR(newHomonymWarning.fecha_vencimiento)}). Si es otra persona,
                      cargá su DNI o confirmá abajo.
                    </p>
                  </div>
                  <label className="mt-2.5 flex cursor-pointer items-start gap-2 border-t border-amber-500/20 pt-2.5 font-medium text-amber-100">
                    <input
                      type="checkbox"
                      checked={newConfirmHomonym}
                      onChange={(e) => setNewConfirmHomonym(e.target.checked)}
                      className="mt-0.5 h-4 w-4 shrink-0 rounded border-amber-400 bg-zinc-950 text-amber-500 focus:ring-amber-500"
                    />
                    <span>Confirmo que es otra persona y deseo registrarlo igual.</span>
                  </label>
                </div>
              )}

              {newError && (
                <p role="alert" className="text-xs text-red-400">
                  {newError}
                </p>
              )}

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={handleCloseNew}
                  disabled={newSubmitting}
                  className="min-h-[44px] rounded-lg border border-zinc-700 px-4 text-sm font-medium text-zinc-300 hover:bg-zinc-800 disabled:opacity-50"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={
                    newSubmitting ||
                    newFichaCompressing ||
                    newFotoCompressing ||
                    (Boolean(newHomonymWarning) && !newConfirmHomonym)
                  }
                  className="min-h-[44px] rounded-lg bg-emerald-500 px-5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-zinc-700 disabled:text-zinc-400"
                >
                  {newSubmitting
                    ? 'Guardando...'
                    : newRegistrarPago
                    ? 'Crear y Cobrar'
                    : 'Dar de Alta sin Cobro'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Renovar (+30d) */}
      {canCobros && renewTarget && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="renew-member-title"
        >
          <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-2xl border border-zinc-800 bg-zinc-900 p-6 sm:rounded-2xl">
            <div className="flex items-center justify-between">
              <h2 id="renew-member-title" className="font-display text-2xl font-bold text-zinc-100">
                Renovar Cuota
              </h2>
              <button
                type="button"
                onClick={() => setRenewTarget(null)}
                aria-label="Cerrar modal"
                className="flex h-10 w-10 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 rounded-lg border border-zinc-800 bg-zinc-950 p-3.5">
              <p className="text-sm font-semibold text-zinc-100">{renewTarget.nombre}</p>
              <p className="mt-1 font-mono text-xs text-zinc-400 tabular-nums">
                Vencimiento actual: {formatDateAR(renewTarget.fecha_vencimiento)} → Nuevo:{' '}
                <strong className="text-emerald-400">
                  {isValidISODate(renewFechaVencimiento)
                    ? formatDateAR(renewFechaVencimiento)
                    : formatDateAR(renewPreviewDate)}
                </strong>
              </p>
            </div>

            {renewActiveWarning?.hasActiveDays && renewActiveWarning.message && (
              <div
                role="alert"
                className="mt-4 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-amber-200"
              >
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                  <p className="leading-relaxed">{renewActiveWarning.message}</p>
                </div>
                <label className="mt-3 flex cursor-pointer items-start gap-2.5 border-t border-amber-500/20 pt-2.5 font-medium text-amber-100">
                  <input
                    type="checkbox"
                    checked={renewActiveConfirmed}
                    onChange={(e) => setRenewActiveConfirmed(e.target.checked)}
                    className="mt-0.5 h-4 w-4 shrink-0 rounded border-amber-400 bg-zinc-950 text-amber-500 focus:ring-amber-500"
                  />
                  <span>Confirmo que quiero cobrar y extender la cuota desde esa fecha.</span>
                </label>
              </div>
            )}

            <form onSubmit={handleRenewSubmit} className="mt-4 space-y-4">
              <div>
                <label htmlFor="renew-vencimiento" className="block text-xs font-medium text-zinc-300">
                  Nueva fecha de vencimiento
                </label>
                <div className="relative mt-1.5">
                  <Calendar className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                  <input
                    id="renew-vencimiento"
                    type="date"
                    required
                    value={renewFechaVencimiento}
                    onChange={(e) => setRenewFechaVencimiento(e.target.value)}
                    className="min-h-[44px] w-full rounded-lg border border-zinc-800 bg-zinc-950 pl-10 pr-3 font-mono text-sm text-zinc-100 focus:border-emerald-500 focus:outline-none tabular-nums"
                  />
                </div>
                <p className="mt-1 text-xs text-zinc-500">
                  {renewSuggestion?.mode === 'from_previous'
                    ? `Sugerido +30 días desde vencimiento anterior (${formatDateAR(renewPreviewDate)}). Podés editarla manualmente.`
                    : `Vencido hace +30d: sugerido +30 días desde hoy (${formatDateAR(renewPreviewDate)}). Podés editarla manualmente.`}
                </p>
              </div>

              <div>
                <label htmlFor="renew-monto" className="block text-xs font-medium text-zinc-300">
                  Monto de renovación ($)
                </label>
                <input
                  id="renew-monto"
                  type="number"
                  min="0"
                  step="500"
                  required
                  value={renewMonto}
                  onChange={(e) => setRenewMonto(e.target.value)}
                  className="mt-1.5 min-h-[44px] w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 font-mono text-sm text-zinc-100 focus:border-emerald-500 focus:outline-none tabular-nums"
                />
              </div>

              <div>
                <span className="block text-xs font-medium text-zinc-300">Método de pago</span>
                <div className="mt-1.5 grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    onClick={() => setRenewMetodo('Efectivo')}
                    className={`flex min-h-[44px] items-center justify-center gap-2 rounded-lg border text-xs font-semibold transition-colors ${
                      renewMetodo === 'Efectivo'
                        ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <Banknote className="h-4 w-4" />
                    <span>Efectivo</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setRenewMetodo('Transferencia')}
                    className={`flex min-h-[44px] items-center justify-center gap-2 rounded-lg border text-xs font-semibold transition-colors ${
                      renewMetodo === 'Transferencia'
                        ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                        : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200'
                    }`}
                  >
                    <CreditCard className="h-4 w-4" />
                    <span>Transferencia</span>
                  </button>
                </div>
              </div>

              {renewError && (
                <p role="alert" className="text-xs text-red-400">
                  {renewError}
                </p>
              )}

              <div className="flex items-center justify-end gap-3 pt-2">
                <button
                  type="button"
                  onClick={() => setRenewTarget(null)}
                  className="min-h-[44px] rounded-lg border border-zinc-700 px-4 text-sm font-medium text-zinc-300 hover:bg-zinc-800"
                >
                  Cancelar
                </button>
                <button
                  type="submit"
                  disabled={
                    renewSubmitting ||
                    Boolean(renewActiveWarning?.hasActiveDays && !renewActiveConfirmed)
                  }
                  className="min-h-[44px] rounded-lg bg-emerald-500 px-5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-50"
                >
                  {renewSubmitting ? 'Renovando...' : 'Confirmar Pago'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Editar Socio */}
      {canEdit && editTarget && (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-member-title"
        >
          <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-2xl border border-zinc-800 bg-zinc-900 p-6 sm:rounded-2xl">
            <div className="flex items-center justify-between">
              <h2 id="edit-member-title" className="font-display text-2xl font-bold text-zinc-100">
                Editar Socio
              </h2>
              <button
                type="button"
                onClick={() => setEditTarget(null)}
                aria-label="Cerrar modal"
                className="flex h-10 w-10 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <form onSubmit={handleEditSubmit} className="mt-5 space-y-4">
              <div>
                <label htmlFor="edit-nombre" className="block text-xs font-medium text-zinc-300">
                  Nombre completo
                </label>
                <input
                  id="edit-nombre"
                  type="text"
                  required
                  minLength={2}
                  maxLength={100}
                  value={editNombre}
                  onChange={(e) => setEditNombre(e.target.value)}
                  className="mt-1.5 min-h-[44px] w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 text-sm text-zinc-100 focus:border-emerald-500 focus:outline-none"
                />
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="edit-telefono" className="block text-xs font-medium text-zinc-300">
                    Teléfono / WhatsApp
                  </label>
                  <input
                    id="edit-telefono"
                    type="tel"
                    required
                    maxLength={20}
                    value={editTelefono}
                    onChange={(e) => setEditTelefono(e.target.value)}
                    className="mt-1.5 min-h-[44px] w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 font-mono text-sm text-zinc-100 focus:border-emerald-500 focus:outline-none tabular-nums"
                  />
                </div>

                <div>
                  <label htmlFor="edit-dni" className="block text-xs font-medium text-zinc-300">
                    DNI (opcional)
                  </label>
                  <input
                    id="edit-dni"
                    type="text"
                    maxLength={20}
                    value={editDni}
                    onChange={(e) => setEditDni(e.target.value)}
                    placeholder="Ej. 34567890"
                    className="mt-1.5 min-h-[44px] w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500 focus:outline-none tabular-nums"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label htmlFor="edit-emergencia-nombre" className="block text-xs font-medium text-zinc-300">
                    Contacto de emergencia (opcional)
                  </label>
                  <input
                    id="edit-emergencia-nombre"
                    type="text"
                    maxLength={80}
                    value={editEmergencyNombre}
                    onChange={(e) => setEditEmergencyNombre(e.target.value)}
                    placeholder="Ej. María - Madre"
                    className="mt-1.5 min-h-[44px] w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500 focus:outline-none"
                  />
                </div>

                <div>
                  <label htmlFor="edit-emergencia-tel" className="block text-xs font-medium text-zinc-300">
                    Teléfono de emergencia (opcional)
                  </label>
                  <input
                    id="edit-emergencia-tel"
                    type="tel"
                    maxLength={20}
                    value={editEmergencyTelefono}
                    onChange={(e) => setEditEmergencyTelefono(e.target.value)}
                    placeholder="Ej. 11 5555-4444"
                    className="mt-1.5 min-h-[44px] w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 font-mono text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500 focus:outline-none tabular-nums"
                  />
                </div>
              </div>

              {(() => {
                const editEmergency = formatEmergencyContact({
                  contacto_emergencia_nombre: editEmergencyNombre,
                  contacto_emergencia_telefono: editEmergencyTelefono,
                });
                if (!editEmergency.hasContact) return null;
                return (
                  <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3.5 py-2.5 text-xs">
                    <div className="min-w-0">
                      <span className="block text-[11px] font-semibold uppercase tracking-wide text-amber-300">
                        Contacto de emergencia
                      </span>
                      <span className="font-medium text-zinc-100">{editEmergency.label}</span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {editEmergency.telHref && (
                        <a
                          href={editEmergency.telHref}
                          className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-amber-500 px-2.5 text-xs font-bold text-zinc-950 hover:bg-amber-400"
                        >
                          <Phone className="h-3.5 w-3.5" />
                          <span>Llamar</span>
                        </a>
                      )}
                      {editEmergency.whatsappHref && (
                        <a
                          href={editEmergency.whatsappHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-[34px] items-center gap-1 rounded-lg border border-amber-400/50 bg-zinc-950 px-2.5 text-xs font-semibold text-amber-200 hover:bg-zinc-900"
                        >
                          <MessageCircle className="h-3.5 w-3.5" />
                          <span>WhatsApp</span>
                        </a>
                      )}
                    </div>
                  </div>
                );
              })()}

              <div>
                <label htmlFor="edit-vencimiento" className="block text-xs font-medium text-zinc-300">
                  Fecha de vencimiento
                </label>
                <div className="relative mt-1.5">
                  <Calendar className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                  <input
                    id="edit-vencimiento"
                    type="date"
                    required
                    value={editFechaVencimiento}
                    onChange={(e) => setEditFechaVencimiento(e.target.value)}
                    className="min-h-[44px] w-full rounded-lg border border-zinc-800 bg-zinc-950 pl-10 pr-3 font-mono text-sm text-zinc-100 focus:border-emerald-500 focus:outline-none tabular-nums"
                  />
                </div>
              </div>

              {/* Edit Profile Photo */}
              <div>
                <span className="block text-xs font-medium text-zinc-300">Foto de perfil</span>
                {(editFotoNew || (!editRemoveFoto && (editFotoPreview || editTarget.foto_url))) ? (
                  <div className="mt-1.5 flex items-center justify-between gap-3 rounded-lg border border-zinc-800 bg-zinc-950 p-2.5">
                    <div className="flex min-w-0 items-center gap-3">
                      {editFotoNew?.dataUrl || editFotoPreview ? (
                        <img
                          src={editFotoNew?.dataUrl || editFotoPreview || ''}
                          alt={editNombre || editTarget.nombre}
                          referrerPolicy="no-referrer"
                          className="h-11 w-11 shrink-0 rounded-full border border-emerald-500/40 object-cover"
                        />
                      ) : (
                        <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full border border-zinc-700 bg-zinc-900">
                          <User className="h-4 w-4 text-emerald-400" />
                        </div>
                      )}
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium text-zinc-200">
                          {editFotoNew ? `Nueva foto (${editFotoNew.sizeKB} KB)` : 'Foto actual cargada'}
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-1 rounded-lg border border-zinc-700 px-2.5 text-xs font-medium text-zinc-200 hover:border-emerald-500/60">
                        <Camera className="h-3.5 w-3.5 text-emerald-400" />
                        <span>Cambiar</span>
                        <input
                          type="file"
                          accept="image/*"
                          capture="user"
                          onChange={handleEditFotoChange}
                          className="sr-only"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setEditFotoNew(null);
                          setEditFotoPreview(null);
                          setEditRemoveFoto(true);
                        }}
                        aria-label="Quitar foto del socio"
                        className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-red-400"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ) : (
                  <label className="mt-1.5 flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-zinc-700 bg-zinc-950 px-3 text-xs font-medium text-zinc-300 hover:border-emerald-500/60">
                    {editFotoCompressing ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                        <span>Comprimiendo foto...</span>
                      </>
                    ) : (
                      <>
                        <Camera className="h-4 w-4 text-zinc-400" />
                        <span>Subir foto del socio</span>
                      </>
                    )}
                    <input
                      type="file"
                      accept="image/*"
                      capture="user"
                      onChange={handleEditFotoChange}
                      className="sr-only"
                    />
                  </label>
                )}
              </div>

              {/* Edit Medical Waiver / Ficha */}
              <div>
                <span className="block text-xs font-medium text-zinc-300">Ficha médica / Deslinde</span>
                {(editFichaNew || (!editRemoveFicha && editTarget.ficha_url)) ? (
                  <div className="mt-1.5 flex items-center justify-between gap-2 rounded-lg border border-zinc-800 bg-zinc-950 p-2.5">
                    <span className="truncate text-xs font-medium text-zinc-200">
                      {editFichaNew
                        ? `Nueva ficha (${editFichaNew.sizeKB} KB)`
                        : `Archivo: ${editTarget.ficha_url}`}
                    </span>
                    <div className="flex items-center gap-1.5 shrink-0">
                      {editTarget.ficha_url && !editFichaNew && (
                        <button
                          type="button"
                          onClick={() => handleViewFicha(editTarget)}
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-zinc-700 px-2.5 text-xs font-medium text-emerald-300"
                        >
                          <FileText className="h-3.5 w-3.5" />
                          <span>Ver</span>
                        </button>
                      )}
                      <label className="inline-flex min-h-[36px] cursor-pointer items-center gap-1 rounded-lg border border-zinc-700 px-2.5 text-xs font-medium text-zinc-200 hover:border-emerald-500/60">
                        <Upload className="h-3.5 w-3.5 text-emerald-400" />
                        <span>Cambiar</span>
                        <input
                          type="file"
                          accept="image/*"
                          capture="environment"
                          onChange={handleEditFichaChange}
                          className="sr-only"
                        />
                      </label>
                      <button
                        type="button"
                        onClick={() => {
                          setEditFichaNew(null);
                          setEditRemoveFicha(true);
                        }}
                        aria-label="Quitar ficha médica"
                        className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-red-400"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                ) : (
                  <label className="mt-1.5 flex min-h-[44px] cursor-pointer items-center justify-center gap-2 rounded-lg border border-dashed border-zinc-700 bg-zinc-950 px-3 text-xs font-medium text-zinc-300 hover:border-emerald-500/60">
                    {editFichaCompressing ? (
                      <>
                        <Loader2 className="h-4 w-4 animate-spin text-emerald-400" />
                        <span>Comprimiendo ficha...</span>
                      </>
                    ) : (
                      <>
                        <Upload className="h-4 w-4 text-zinc-400" />
                        <span>Subir ficha médica</span>
                      </>
                    )}
                    <input
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={handleEditFichaChange}
                      className="sr-only"
                    />
                  </label>
                )}
              </div>

              {/* Opt-in Switch */}
              <label className="flex cursor-pointer items-start justify-between gap-3 rounded-lg border border-zinc-800 bg-zinc-950 px-3.5 py-3">
                <div className="min-w-0">
                  <span className="block text-xs font-medium text-zinc-200">
                    Acepta promociones por WhatsApp
                  </span>
                  <span className="mt-0.5 block text-[11px] text-zinc-500">
                    Controla la inclusión en campañas de reactivación (Ley 25.326).
                  </span>
                </div>
                <input
                  type="checkbox"
                  checked={editAceptaPromos}
                  onChange={(e) => setEditAceptaPromos(e.target.checked)}
                  className="mt-0.5 h-4 w-4 shrink-0 rounded border-zinc-700 bg-zinc-900 text-emerald-500 focus:ring-emerald-500"
                />
              </label>

              {(editTarget.creado_por || editTarget.actualizado_por) && (
                <div className="rounded-lg border border-zinc-800 bg-zinc-950/70 px-3.5 py-2.5 text-[11px] text-zinc-400 space-y-1">
                  {editTarget.creado_por && (
                    <p>
                      Cargado por: <strong className="font-medium text-zinc-200">{editTarget.creado_por}</strong>
                    </p>
                  )}
                  {editTarget.actualizado_por && (
                    <p>
                      Última edición por:{' '}
                      <strong className="font-medium text-zinc-200">{editTarget.actualizado_por}</strong>
                      {editTarget.updated_at && (
                        <span className="text-zinc-500">
                          {' '}
                          ({new Date(editTarget.updated_at).toLocaleString('es-AR', {
                            day: '2-digit',
                            month: '2-digit',
                            year: 'numeric',
                            hour: '2-digit',
                            minute: '2-digit',
                            hour12: false,
                          })})
                        </span>
                      )}
                    </p>
                  )}
                </div>
              )}

              {editError && (
                <p role="alert" className="text-xs text-red-400">
                  {editError}
                </p>
              )}

              <div className={`flex flex-wrap items-center gap-3 pt-2 ${canDelete ? 'justify-between' : 'justify-end'}`}>
                {canDelete && (
                  <button
                    type="button"
                    onClick={() => openDeleteModal(editTarget)}
                    className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg border border-red-500/40 bg-red-500/10 px-3.5 text-xs font-semibold text-red-300 hover:bg-red-500/20"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    <span>Eliminar socio</span>
                  </button>
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setEditTarget(null)}
                    disabled={editSubmitting}
                    className="min-h-[44px] rounded-lg border border-zinc-700 px-4 text-sm font-medium text-zinc-300 hover:bg-zinc-800 disabled:opacity-50"
                  >
                    Cancelar
                  </button>
                  <button
                    type="submit"
                    disabled={editSubmitting || editFotoCompressing || editFichaCompressing}
                    className="min-h-[44px] rounded-lg bg-emerald-500 px-5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:bg-zinc-700 disabled:text-zinc-400"
                  >
                    {editSubmitting ? 'Guardando...' : 'Guardar Cambios'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Modal: Confirmar Eliminación de Socio */}
      {canDelete && deleteTarget && (
        <div
          className="fixed inset-0 z-[60] flex items-end justify-center bg-black/80 p-0 backdrop-blur-sm sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="delete-member-title"
        >
          <div className="w-full max-w-md rounded-t-2xl border border-zinc-800 bg-zinc-900 p-6 sm:rounded-2xl">
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-2.5 text-red-400">
                <AlertTriangle className="h-5 w-5 shrink-0" />
                <h2 id="delete-member-title" className="font-display text-xl font-bold text-zinc-100">
                  Eliminar Socio
                </h2>
              </div>
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                aria-label="Cerrar confirmación"
                className="flex h-10 w-10 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 rounded-lg border border-red-500/30 bg-red-500/10 p-3.5 text-xs text-red-200">
              <p className="font-semibold text-white">{deleteTarget.nombre}</p>
              <p className="mt-1 font-mono text-zinc-300 tabular-nums">
                {deleteTarget.telefono} · Vence {formatDateAR(deleteTarget.fecha_vencimiento)}
              </p>
              <p className="mt-2 leading-relaxed text-red-200/90">
                Esta acción eliminará al socio de forma permanente junto con su foto y ficha médica almacenadas. Usala únicamente para corregir altas cargadas por error.
              </p>
            </div>

            {deleteError && (
              <p role="alert" className="mt-3 text-xs text-red-400">
                {deleteError}
              </p>
            )}

            <div className="mt-5 flex items-center justify-end gap-3">
              <button
                type="button"
                onClick={() => setDeleteTarget(null)}
                disabled={deleteSubmitting}
                className="min-h-[44px] rounded-lg border border-zinc-700 px-4 text-sm font-medium text-zinc-300 hover:bg-zinc-800"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={handleConfirmDelete}
                disabled={deleteSubmitting}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-red-600 px-5 text-sm font-semibold text-white transition-colors hover:bg-red-500 disabled:opacity-60"
              >
                {deleteSubmitting ? (
                  <>
                    <Loader2 className="h-4 w-4 animate-spin" />
                    <span>Eliminando...</span>
                  </>
                ) : (
                  <>
                    <Trash2 className="h-4 w-4" />
                    <span>Eliminar definitivamente</span>
                  </>
                )}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Fullscreen Medical Waiver / Ficha Viewer Modal */}
      {fichaViewer && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-zinc-950/95 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="ficha-viewer-title"
        >
          <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3 sm:px-6">
            <div className="min-w-0">
              <h2 id="ficha-viewer-title" className="truncate font-display text-xl font-bold text-zinc-100">
                Ficha Médica · {fichaViewer.socio.nombre}
              </h2>
              <p className="font-mono text-xs text-zinc-400">
                Enlace temporal de 60s · {fichaViewer.socio.ficha_url}
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {canEdit && (
                <button
                  type="button"
                  disabled={uploadingFichaId === fichaViewer.socio.id}
                  onClick={() => triggerFichaUploadFor(fichaViewer.socio)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 text-xs font-semibold text-zinc-200 hover:border-emerald-500/60 hover:text-white disabled:opacity-60"
                >
                  <Camera className="h-4 w-4 text-emerald-400" />
                  <span>Reemplazar foto</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setFichaViewer(null)}
                aria-label="Cerrar visor de ficha"
                className="flex h-10 w-10 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>

          <div className="flex flex-1 items-center justify-center overflow-auto p-4 sm:p-6">
            {fichaViewer.loading ? (
              <div className="flex flex-col items-center gap-3 text-zinc-400">
                <Loader2 className="h-8 w-8 animate-spin text-emerald-400" />
                <span className="text-sm">Generando acceso seguro a la ficha...</span>
              </div>
            ) : fichaViewer.error ? (
              <div className="max-w-md rounded-xl border border-red-500/40 bg-red-500/10 p-5 text-center">
                <p className="text-sm font-medium text-red-300">{fichaViewer.error}</p>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => triggerFichaUploadFor(fichaViewer.socio)}
                    className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-emerald-500 px-4 text-xs font-semibold text-zinc-950"
                  >
                    <Upload className="h-4 w-4" />
                    <span>Subir nueva foto</span>
                  </button>
                )}
              </div>
            ) : fichaViewer.url ? (
              <img
                src={fichaViewer.url}
                alt={`Ficha médica de ${fichaViewer.socio.nombre}`}
                referrerPolicy="no-referrer"
                className="max-h-full max-w-full rounded-xl border border-zinc-800 object-contain shadow-2xl"
              />
            ) : null}
          </div>
        </div>
      )}

      {/* Member Identity Photo Viewer Modal */}
      {fotoViewer && (
        <div
          className="fixed inset-0 z-50 flex flex-col bg-zinc-950/95 backdrop-blur-sm"
          role="dialog"
          aria-modal="true"
          aria-labelledby="foto-viewer-title"
        >
          <div className="flex items-center justify-between border-b border-zinc-800 px-4 py-3 sm:px-6">
            <div className="min-w-0">
              <h2 id="foto-viewer-title" className="truncate font-display text-xl font-bold text-zinc-100">
                Foto de Identidad · {fotoViewer.socio.nombre}
              </h2>
              <p className="font-mono text-xs text-zinc-400">
                Verificación visual en Control de Acceso (máx. 600px)
              </p>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {canEdit && (
                <button
                  type="button"
                  disabled={uploadingFotoId === fotoViewer.socio.id}
                  onClick={() => triggerFotoUploadFor(fotoViewer.socio)}
                  className="inline-flex min-h-[40px] items-center gap-1.5 rounded-lg border border-zinc-700 bg-zinc-900 px-3 text-xs font-semibold text-zinc-200 hover:border-emerald-500/60 hover:text-white disabled:opacity-60"
                >
                  <Camera className="h-4 w-4 text-emerald-400" />
                  <span>Cambiar foto</span>
                </button>
              )}
              <button
                type="button"
                onClick={() => setFotoViewer(null)}
                aria-label="Cerrar visor de foto"
                className="flex h-10 w-10 items-center justify-center rounded-lg border border-zinc-800 bg-zinc-900 text-zinc-300 hover:bg-zinc-800 hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
          </div>

          <div className="flex flex-1 items-center justify-center overflow-auto p-4 sm:p-6">
            {fotoViewer.loading ? (
              <div className="flex flex-col items-center gap-3 text-zinc-400">
                <Loader2 className="h-8 w-8 animate-spin text-emerald-400" />
                <span className="text-sm">Cargando foto del socio...</span>
              </div>
            ) : fotoViewer.error ? (
              <div className="max-w-md rounded-xl border border-red-500/40 bg-red-500/10 p-5 text-center">
                <p className="text-sm font-medium text-red-300">{fotoViewer.error}</p>
                {canEdit && (
                  <button
                    type="button"
                    onClick={() => triggerFotoUploadFor(fotoViewer.socio)}
                    className="mt-4 inline-flex min-h-[44px] items-center gap-2 rounded-lg bg-emerald-500 px-4 text-xs font-semibold text-zinc-950"
                  >
                    <Camera className="h-4 w-4" />
                    <span>Cargar foto ahora</span>
                  </button>
                )}
              </div>
            ) : fotoViewer.url ? (
              <img
                src={fotoViewer.url}
                alt={`Foto de ${fotoViewer.socio.nombre}`}
                referrerPolicy="no-referrer"
                className="max-h-[75vh] max-w-full rounded-2xl border border-zinc-800 object-contain shadow-2xl"
              />
            ) : null}
          </div>
        </div>
      )}
    </div>
  );
};
