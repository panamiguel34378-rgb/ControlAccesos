import React, { useCallback, useEffect, useState } from 'react';
import {
  LogOut,
  Megaphone,
  QrCode,
  Settings,
  UserPlus,
  Users,
} from 'lucide-react';
import { CampaignsView } from './components/CampaignsView';
import { CarnetPublicView } from './components/CarnetPublicView';
import { GymSettingsModal } from './components/GymSettingsModal';
import { LoginScreen } from './components/LoginScreen';
import { NitrixLogo } from './components/NitrixLogo';
import { OfflineIndicator } from './components/OfflineIndicator';
import { PWAInstallButton } from './components/PWAInstallButton';
import { ReceptionView } from './components/ReceptionView';
import { TotemView } from './components/TotemView';
import {
  canAccessTab,
  canCreateOrEditSocio,
  canEditConfig,
  canManageCampanas,
  commitRescanDecision,
  createSocioWithPayment,
  deleteSocio,
  evaluateTotemScan,
  fetchGymDashboardData,
  getActiveSession,
  getDefaultTabForRole,
  getRoleLabel,
  renewSocioMembership,
  resolveAuthenticatedProfile,
  signOutAdmin,
  updateSocio,
  updateSocioPromociones,
  uploadSocioFicha,
  uploadSocioPhoto,
} from './services/gymRepository';
import { loadGymSettings, saveGymSettings } from './services/localCache';
import { supabase } from './services/supabaseClient';
import {
  Acceso,
  AdminSession,
  AdminTab,
  GymSettings,
  MetodoPago,
  Pago,
  Socio,
} from './types/gym';

function parsePublicCarnetToken(pathname: string): string | null {
  const match = pathname.match(/^\/carnet\/([^/]+)\/?$/);
  if (!match) return null;
  try {
    return decodeURIComponent(match[1]);
  } catch {
    return match[1];
  }
}

export default function App() {
  const [pathname, setPathname] = useState(() => window.location.pathname);
  const [session, setSession] = useState<AdminSession | null>(null);
  const [authChecked, setAuthChecked] = useState(false);

  const [activeTab, setActiveTab] = useState<AdminTab>('recepcion');
  const [socios, setSocios] = useState<Socio[]>([]);
  const [pagos, setPagos] = useState<Pago[]>([]);
  const [accesos, setAccesos] = useState<Acceso[]>([]);
  const [dataLoading, setDataLoading] = useState(false);
  const [dataError, setDataError] = useState<string | null>(null);
  const [usingCacheFallback, setUsingCacheFallback] = useState(false);
  const [showNewModal, setShowNewModal] = useState(false);

  const [gymSettings, setGymSettings] = useState<GymSettings>(() => loadGymSettings());
  const [showSettingsModal, setShowSettingsModal] = useState(false);

  useEffect(() => {
    const onPopState = () => setPathname(window.location.pathname);
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const publicToken = parsePublicCarnetToken(pathname);

  useEffect(() => {
    if (publicToken) return;

    let mounted = true;
    getActiveSession()
      .then((s) => {
        if (mounted) {
          setSession(s);
          if (s) {
            setActiveTab(getDefaultTabForRole(s.rol));
          }
          setAuthChecked(true);
        }
      })
      .catch(() => {
        if (mounted) setAuthChecked(true);
      });

    if (supabase) {
      const { data: listener } = supabase.auth.onAuthStateChange((_event, sbSession) => {
        if (!mounted) return;
        if (sbSession?.user) {
          void resolveAuthenticatedProfile(sbSession.user).then((profile) => {
            if (!mounted) return;
            const nextSession: AdminSession = {
              userId: profile.id,
              email: profile.email,
              nombreMostrar: profile.nombre_mostrar,
              rol: profile.rol,
              mode: 'supabase',
            };
            setSession(nextSession);
            setActiveTab((prev) =>
              canAccessTab(nextSession.rol, prev) ? prev : getDefaultTabForRole(nextSession.rol)
            );
          });
        } else {
          setSession(null);
        }
      });
      return () => {
        mounted = false;
        listener.subscription.unsubscribe();
      };
    }

    return () => {
      mounted = false;
    };
  }, [publicToken]);

  const loadData = useCallback(async () => {
    if (!session) return;
    setDataLoading(true);
    setDataError(null);
    try {
      const res = await fetchGymDashboardData(session.rol);
      setSocios(res.socios);
      setPagos(res.pagos);
      setAccesos(res.accesos);
      setUsingCacheFallback(Boolean(res.fromCache));
    } catch (err) {
      setDataError(
        err instanceof Error ? err.message : 'Error al cargar datos del gimnasio.'
      );
    } finally {
      setDataLoading(false);
    }
  }, [session]);

  useEffect(() => {
    if (!publicToken && session) {
      loadData();
    }
  }, [publicToken, session, loadData]);

  useEffect(() => {
    if (session && !canAccessTab(session.rol, activeTab)) {
      setActiveTab(getDefaultTabForRole(session.rol));
    }
  }, [session, activeTab]);

  const handleSaveSettings = (next: GymSettings) => {
    if (!session || !canEditConfig(session.rol)) return;
    const saved = saveGymSettings(next);
    setGymSettings(saved);
  };

  const operatorDisplayName = session?.nombreMostrar || session?.email || null;

  const handleCreateSocio = async (input: {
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
  }): Promise<{ recoveredFromTimeout?: boolean }> => {
    const { socio, pago, recoveredFromTimeout } = await createSocioWithPayment({
      ...input,
      knownSocios: socios,
      operador: operatorDisplayName,
      rol: session?.rol,
    });
    setSocios((prev) =>
      prev.some((s) => s.id === socio.id)
        ? prev.map((s) => (s.id === socio.id ? socio : s))
        : [socio, ...prev]
    );
    if (pago) {
      setPagos((prev) =>
        prev.some((p) => p.id === pago.id) ? prev : [pago, ...prev]
      );
    }
    return { recoveredFromTimeout };
  };

  const handleUpdateSocio = async (input: {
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
  }) => {
    const updated = await updateSocio({
      ...input,
      knownSocios: socios,
      operador: operatorDisplayName,
      rol: session?.rol,
    });
    setSocios((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    return updated;
  };

  const handleDeleteSocio = async (socio: Socio) => {
    await deleteSocio(socio, session?.rol);
    setSocios((prev) => prev.filter((s) => s.id !== socio.id));
  };

  const handleOptOutPromo = async (socio: Socio) => {
    const updated = await updateSocioPromociones(socio, false);
    setSocios((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
  };

  const handleUploadFicha = async (input: {
    socio: Socio;
    fichaBlob: Blob;
    fichaDataUrl?: string;
  }) => {
    const updated = await uploadSocioFicha(input);
    setSocios((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    return updated;
  };

  const handleUploadPhoto = async (input: {
    socio: Socio;
    fotoBlob: Blob;
    fotoDataUrl: string;
  }) => {
    const updated = await uploadSocioPhoto(input);
    setSocios((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    return updated;
  };

  const handleRenewSocio = async (input: {
    socio: Socio;
    monto: number;
    metodo: MetodoPago;
    fechaVencimiento?: string;
  }) => {
    const { socio, pago } = await renewSocioMembership({
      ...input,
      operador: operatorDisplayName,
      rol: session?.rol,
    });
    setSocios((prev) => prev.map((s) => (s.id === socio.id ? socio : s)));
    setPagos((prev) => [pago, ...prev]);
  };

  const handleEvaluateAccessScan = useCallback(
    async (rawToken: string) => {
      const result = await evaluateTotemScan(rawToken, socios, accesos, operatorDisplayName);
      if (result.acceso) {
        setAccesos((prev) => [result.acceso!, ...prev]);
      }
      return result;
    },
    [socios, accesos, operatorDisplayName]
  );

  const handleCommitRescan = useCallback(
    async (socio: Socio, allow: boolean) => {
      const acceso = await commitRescanDecision({
        socio,
        allow,
        operador: operatorDisplayName,
      });
      setAccesos((prev) => [acceso, ...prev]);
      return acceso;
    },
    [operatorDisplayName]
  );

  const handleSignOut = async () => {
    await signOutAdmin();
    setSession(null);
  };

  // Public route: /carnet/:token (no admin chrome, no login)
  if (publicToken) {
    return (
      <>
        <CarnetPublicView token={publicToken} />
        <OfflineIndicator />
      </>
    );
  }

  if (!authChecked) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-zinc-950 text-sm text-zinc-400">
        Cargando sesión...
      </div>
    );
  }

  if (!session) {
    return (
      <>
        <LoginScreen
          onSuccess={(s) => {
            setSession(s);
            setActiveTab(getDefaultTabForRole(s.rol));
          }}
        />
        <OfflineIndicator />
      </>
    );
  }

  const roleLabel = getRoleLabel(session.rol);
  const operatorBadgeText = `${session.nombreMostrar} · ${roleLabel}`;
  const allowCreateOrEdit = canCreateOrEditSocio(session.rol);
  const allowCampanas = canManageCampanas(session.rol);
  const allowConfig = canEditConfig(session.rol);

  return (
    <div className="min-h-screen bg-zinc-950 text-zinc-100">
      {/* Sticky Top Bar (Desktop 3-Zone Contract / Compact Mobile Header) */}
      <header className="sticky top-0 z-30 border-b border-zinc-800 bg-zinc-950/90 backdrop-blur-md">
        <div className="mx-auto flex h-12 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 md:h-16 md:gap-8">
          {/* Zone 1: Brand Wordmark + Logo */}
          <button
            type="button"
            onClick={() => setActiveTab(getDefaultTabForRole(session.rol))}
            className="flex items-center gap-2.5 rounded font-display text-2xl font-bold tracking-wide text-zinc-100 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-500"
          >
            <NitrixLogo
              logoUrl={gymSettings.logoUrl}
              gymName={gymSettings.gymName}
              sizeClass="h-8 w-8"
            />
            <span>{gymSettings.gymName || 'Nitrix'}</span>
          </button>

          {/* Zone 2: Desktop Single-line Nav Links */}
          <nav
            aria-label="Navegación principal"
            className="hidden md:flex items-center gap-7 text-sm font-medium"
          >
            <button
              type="button"
              onClick={() => setActiveTab('totem')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === 'totem'
                  ? 'border-emerald-400 text-white'
                  : 'border-transparent text-zinc-400 hover:text-zinc-100'
              }`}
            >
              Control de Acceso
            </button>

            <button
              type="button"
              onClick={() => setActiveTab('recepcion')}
              className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                activeTab === 'recepcion'
                  ? 'border-emerald-400 text-white'
                  : 'border-transparent text-zinc-400 hover:text-zinc-100'
              }`}
            >
              {allowCreateOrEdit ? 'Recepción' : 'Padrón (Solo lectura)'}
            </button>

            {allowCampanas && (
              <button
                type="button"
                onClick={() => setActiveTab('campanas')}
                className={`py-1 transition-colors whitespace-nowrap shrink-0 border-b-2 ${
                  activeTab === 'campanas'
                    ? 'border-emerald-400 text-white'
                    : 'border-transparent text-zinc-400 hover:text-zinc-100'
                }`}
              >
                Campañas
              </button>
            )}
          </nav>

          {/* Zone 3: Operator Identity + Primary Action + Sign Out */}
          <div className="flex items-center gap-2.5 shrink-0">
            <span
              title={session.email}
              className="hidden sm:inline-flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-3 py-1.5 text-xs font-medium text-zinc-200 whitespace-nowrap"
            >
              <span className="h-2 w-2 rounded-full bg-emerald-400 shrink-0" />
              <span>{operatorBadgeText}</span>
            </span>

            {allowCreateOrEdit && (
              <button
                type="button"
                onClick={() => {
                  setActiveTab('recepcion');
                  setShowNewModal(true);
                }}
                className="hidden md:inline-flex min-h-[40px] items-center gap-2 rounded-lg bg-emerald-500 px-4 py-2 text-xs font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 whitespace-nowrap shrink-0"
              >
                <UserPlus className="h-4 w-4" />
                <span>Nuevo Socio</span>
              </button>
            )}

            <button
              type="button"
              onClick={handleSignOut}
              title="Cerrar sesión"
              aria-label="Cerrar sesión"
              className="inline-flex h-10 items-center justify-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900 px-2.5 text-xs font-medium text-zinc-300 transition-colors hover:border-red-500/40 hover:text-red-300"
            >
              <LogOut className="h-4 w-4" />
              <span className="hidden lg:inline">Salir</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Content */}
      <main className="mx-auto w-full max-w-7xl px-4 py-6 pb-24 sm:px-6 md:pb-10">
        {/* Contextual Workspace Header + Settings + PWA Install */}
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
          <div>
            <h1 className="font-display text-3xl font-bold tracking-tight text-white">
              {activeTab === 'recepcion'
                ? allowCreateOrEdit
                  ? 'Recepción y Socios'
                  : 'Padrón de Socios (Solo lectura)'
                : activeTab === 'totem'
                ? 'Control de Acceso'
                : 'Campañas de Reactivación'}
            </h1>
            <p className="mt-0.5 text-xs text-zinc-400">
              {operatorBadgeText}
              {session.mode === 'demo' ? ' · Modo Local en memoria' : ` · ${session.email}`}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {allowConfig && (
              <button
                type="button"
                onClick={() => setShowSettingsModal(true)}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-900 px-3.5 text-xs font-semibold text-zinc-200 transition-colors hover:border-zinc-600 hover:text-white whitespace-nowrap shrink-0"
              >
                <Settings className="h-4 w-4 text-emerald-400" />
                <span>Configuración</span>
              </button>
            )}
            <PWAInstallButton />
          </div>
        </div>

        {usingCacheFallback && (
          <div
            role="status"
            className="mb-6 rounded-xl border border-amber-500/40 bg-amber-500/10 p-3.5 text-xs text-amber-200"
          >
            Sin respuesta de Supabase · Operando con respaldo local sincronizado para no interrumpir el control de acceso.
          </div>
        )}

        {dataError && (
          <div
            role="alert"
            className="mb-6 rounded-xl border border-red-500/40 bg-red-500/10 p-4 text-sm text-red-300"
          >
            {dataError}
          </div>
        )}

        {activeTab === 'recepcion' && (
          <ReceptionView
            userRole={session.rol}
            socios={socios}
            pagos={pagos}
            accesos={accesos}
            cuotaEstandar={gymSettings.cuotaEstandar}
            gymName={gymSettings.gymName}
            loading={dataLoading}
            showNewModal={allowCreateOrEdit && showNewModal}
            onOpenNewModal={() => {
              if (allowCreateOrEdit) setShowNewModal(true);
            }}
            onCloseNewModal={() => setShowNewModal(false)}
            onCreateSocio={handleCreateSocio}
            onUpdateSocio={handleUpdateSocio}
            onDeleteSocio={handleDeleteSocio}
            onRenewSocio={handleRenewSocio}
            onUploadFicha={handleUploadFicha}
            onUploadPhoto={handleUploadPhoto}
          />
        )}

        {activeTab === 'totem' && (
          <TotemView
            socios={socios}
            accesos={accesos}
            onEvaluateScan={handleEvaluateAccessScan}
            onCommitRescan={handleCommitRescan}
          />
        )}

        {activeTab === 'campanas' && allowCampanas && (
          <CampaignsView
            socios={socios}
            accesos={accesos}
            gymName={gymSettings.gymName}
            onOptOutPromo={handleOptOutPromo}
          />
        )}
      </main>

      {/* Mobile Fixed Bottom Tab Bar */}
      <nav
        aria-label="Navegación móvil"
        className="fixed bottom-0 left-0 right-0 z-40 border-t border-zinc-800 bg-zinc-950/95 backdrop-blur-md md:hidden"
      >
        <div
          className={`grid h-14 items-center pb-safe ${
            allowCampanas ? 'grid-cols-3' : 'grid-cols-2'
          }`}
        >
          <button
            type="button"
            onClick={() => setActiveTab('totem')}
            className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 ${
              activeTab === 'totem' ? 'text-emerald-400' : 'text-zinc-400'
            }`}
          >
            <QrCode className="h-5 w-5" />
            <span className="text-[10px] font-medium tracking-tight whitespace-nowrap">
              Control de Acceso
            </span>
          </button>

          <button
            type="button"
            onClick={() => setActiveTab('recepcion')}
            className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 ${
              activeTab === 'recepcion' ? 'text-emerald-400' : 'text-zinc-400'
            }`}
          >
            <Users className="h-5 w-5" />
            <span className="text-[11px] font-medium tracking-tight">
              {allowCreateOrEdit ? 'Recepción' : 'Padrón'}
            </span>
          </button>

          {allowCampanas && (
            <button
              type="button"
              onClick={() => setActiveTab('campanas')}
              className={`flex min-h-[44px] flex-col items-center justify-center gap-0.5 ${
                activeTab === 'campanas' ? 'text-emerald-400' : 'text-zinc-400'
              }`}
            >
              <Megaphone className="h-5 w-5" />
              <span className="text-[11px] font-medium tracking-tight">Campañas</span>
            </button>
          )}
        </div>
      </nav>

      {allowConfig && (
        <GymSettingsModal
          open={showSettingsModal}
          settings={gymSettings}
          onClose={() => setShowSettingsModal(false)}
          onSave={handleSaveSettings}
        />
      )}

      <OfflineIndicator />
    </div>
  );
}
