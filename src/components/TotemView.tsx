import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import {
  AlertTriangle,
  Camera,
  CameraOff,
  CheckCircle2,
  Keyboard,
  MessageCircle,
  Phone,
  RefreshCw,
  Search,
  ShieldAlert,
  Sun,
  User,
  UserCheck,
  X,
  XCircle,
} from 'lucide-react';
import {
  countIngresosHoy,
  findManualSocioMatches,
  formatEmergencyContact,
  resolveManualAccessInput,
  TotemCheckOutcome,
} from '../services/gymRepository';
import { Acceso, Socio } from '../types/gym';
import {
  getSocioStatus,
  getTodayISO,
  sanitizeQrToken,
} from '../utils/dates';
import {
  playAccessDeniedSound,
  playAccessGrantedSound,
  playReScanWarningSound,
  unlockAudio,
} from '../utils/sound';

interface TotemViewProps {
  socios: Socio[];
  accesos: Acceso[];
  onEvaluateScan: (rawToken: string) => Promise<TotemCheckOutcome>;
  onCommitRescan: (socio: Socio, allow: boolean) => Promise<Acceso>;
}

interface FeedbackOverlayState {
  permitido: boolean;
  title: string;
  subtitle: string;
  socioNombre?: string;
  socio?: Socio | null;
  photoUrl?: string | null;
}

interface RescanAlertState {
  socio: Socio;
  photoUrl: string | null;
  dias: number;
  previousEntryTime: string;
  previousEntriesToday: number;
}

const MemberPortrait: React.FC<{
  photoUrl: string | null | undefined;
  nombre: string;
  sizeClass?: string;
  borderClass?: string;
}> = ({ photoUrl, nombre, sizeClass = 'h-32 w-32 sm:h-40 sm:w-40', borderClass = 'border-white/80' }) => {
  const [imgFailed, setImgFailed] = useState(false);

  useEffect(() => {
    setImgFailed(false);
  }, [photoUrl]);

  const initials = nombre
    .split(' ')
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('');

  if (photoUrl && !imgFailed) {
    return (
      <img
        src={photoUrl}
        alt={`Foto de ${nombre}`}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className={`${sizeClass} rounded-2xl border-4 ${borderClass} bg-zinc-900 object-cover shadow-2xl`}
      />
    );
  }

  return (
    <div
      className={`${sizeClass} flex flex-col items-center justify-center rounded-2xl border-4 ${borderClass} bg-zinc-900/80 text-white shadow-xl`}
    >
      {initials ? (
        <span className="font-display text-4xl font-bold tracking-wider sm:text-5xl">
          {initials}
        </span>
      ) : (
        <User className="h-14 w-14 text-white/80" />
      )}
      <span className="mt-1 text-[10px] font-medium text-white/70">Sin foto</span>
    </div>
  );
};

export const TotemView: React.FC<TotemViewProps> = ({
  socios,
  accesos,
  onEvaluateScan,
  onCommitRescan,
}) => {
  const usbInputRef = useRef<HTMLInputElement | null>(null);
  const manualInputRef = useRef<HTMLInputElement | null>(null);
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const overlayTimerRef = useRef<number | null>(null);
  const lastScannedRef = useRef<{ token: string; ts: number }>({ token: '', ts: 0 });
  const isManualTypingRef = useRef(false);
  const evaluatingScanRef = useRef(false);

  const [usbBuffer, setUsbBuffer] = useState('');
  const [manualQuery, setManualQuery] = useState('');
  const [manualError, setManualError] = useState<string | null>(null);
  const [cameraOn, setCameraOn] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [overlay, setOverlay] = useState<FeedbackOverlayState | null>(null);
  const [rescanAlert, setRescanAlert] = useState<RescanAlertState | null>(null);
  const [rescanError, setRescanError] = useState<string | null>(null);
  const [resolvingRescan, setResolvingRescan] = useState(false);
  const [lastValidatedSocio, setLastValidatedSocio] = useState<Socio | null>(null);
  const [usbFocused, setUsbFocused] = useState(true);

  const today = getTodayISO();

  const ingresosHoyCount = useMemo(
    () => countIngresosHoy(accesos, today),
    [accesos, today]
  );

  const manualMatches = useMemo(
    () => findManualSocioMatches(manualQuery, socios),
    [socios, manualQuery]
  );

  const showTimedOverlay = useCallback((next: FeedbackOverlayState, ms: number) => {
    if (overlayTimerRef.current) {
      window.clearTimeout(overlayTimerRef.current);
    }
    setOverlay(next);
    overlayTimerRef.current = window.setTimeout(() => {
      setOverlay(null);
    }, ms);
  }, []);

  const processScan = useCallback(
    async (rawToken: string, source: 'usb' | 'camera' | 'manual') => {
      const cleanToken = sanitizeQrToken(rawToken);
      if (!cleanToken) {
        if (source === 'manual') {
          setManualError('No se encontró un socio o token QR válido.');
        }
        return;
      }

      // Pause all new scan evaluations while an operator re-scan decision or another scan is active
      if (rescanAlert || evaluatingScanRef.current) {
        return;
      }

      const now = Date.now();
      if (
        source === 'camera' &&
        lastScannedRef.current.token === cleanToken &&
        now - lastScannedRef.current.ts < 1800
      ) {
        return;
      }
      lastScannedRef.current = { token: cleanToken, ts: now };

      setManualError(null);
      setRescanError(null);
      unlockAudio();
      evaluatingScanRef.current = true;

      let result: TotemCheckOutcome;
      try {
        result = await onEvaluateScan(cleanToken);
      } catch (err) {
        setManualError(
          err instanceof Error
            ? err.message
            : 'No se pudo validar el acceso. Intentá nuevamente.'
        );
        return;
      } finally {
        evaluatingScanRef.current = false;
      }

      if (result.kind === 'invalid_token') {
        setManualError(result.motivo);
        return;
      }

      if (result.socio) {
        setLastValidatedSocio(result.socio);
      }

      if (result.kind === 'rescan_warning' && result.socio) {
        if (overlayTimerRef.current) {
          window.clearTimeout(overlayTimerRef.current);
        }
        setOverlay(null);
        playReScanWarningSound();
        setRescanAlert({
          socio: result.socio,
          photoUrl: result.photoUrl,
          dias: result.dias,
          previousEntryTime: result.previousEntryTime || 'hoy',
          previousEntriesToday: result.previousEntriesToday || 1,
        });
        return;
      }

      setRescanAlert(null);

      if (result.kind === 'granted' && result.socio) {
        playAccessGrantedSound();
        const diasMsg =
          result.dias === 0
            ? 'Tu pase vence hoy'
            : `Te quedan ${result.dias} ${result.dias === 1 ? 'día' : 'días'}`;
        showTimedOverlay(
          {
            permitido: true,
            title: `¡BIENVENIDO, ${result.socio.nombre.toUpperCase()}!`,
            subtitle: diasMsg,
            socioNombre: result.socio.nombre,
            socio: result.socio,
            photoUrl: result.photoUrl,
          },
          3000
        );
      } else {
        playAccessDeniedSound();
        const subtitle = result.socio
          ? `CUOTA VENCIDA (hace ${Math.abs(result.dias)} ${
              Math.abs(result.dias) === 1 ? 'día' : 'días'
            }) - Pasá por recepción`
          : 'QR NO RECONOCIDO - Pasá por recepción';

        showTimedOverlay(
          {
            permitido: false,
            title: result.socio ? result.socio.nombre.toUpperCase() : 'ACCESO DENEGADO',
            subtitle,
            socioNombre: result.socio?.nombre,
            socio: result.socio,
            photoUrl: result.photoUrl,
          },
          3500
        );
      }
    },
    [onEvaluateScan, rescanAlert, showTimedOverlay]
  );

  const handleRescanDecision = async (allow: boolean) => {
    if (!rescanAlert || resolvingRescan) return;
    setResolvingRescan(true);
    setRescanError(null);
    const current = rescanAlert;
    try {
      await onCommitRescan(current.socio, allow);
      setRescanAlert(null);
      setLastValidatedSocio(current.socio);

      if (allow) {
        playAccessGrantedSound();
        showTimedOverlay(
          {
            permitido: true,
            title: `REINGRESO AUTORIZADO: ${current.socio.nombre.toUpperCase()}`,
            subtitle:
              current.dias === 0
                ? 'Pase vence hoy · Habilitado por recepción'
                : `Te quedan ${current.dias} ${current.dias === 1 ? 'día' : 'días'}`,
            socioNombre: current.socio.nombre,
            socio: current.socio,
            photoUrl: current.photoUrl,
          },
          2500
        );
      } else {
        playAccessDeniedSound();
        showTimedOverlay(
          {
            permitido: false,
            title: 'INGRESO BLOQUEADO',
            subtitle: `${current.socio.nombre.toUpperCase()} · Carnet ya utilizado hoy (${current.previousEntryTime} hs)`,
            socioNombre: current.socio.nombre,
            socio: current.socio,
            photoUrl: current.photoUrl,
          },
          2800
        );
      }
    } catch (err) {
      setRescanError(
        err instanceof Error
          ? err.message
          : 'No se pudo registrar la decisión. Intentá nuevamente.'
      );
    } finally {
      setResolvingRescan(false);
    }
  };

  // Permanent autoFocus management for Plug & Play USB QR scanner
  useEffect(() => {
    const focusUsbInput = () => {
      if (isManualTypingRef.current || rescanAlert) return;
      if (document.activeElement !== usbInputRef.current) {
        usbInputRef.current?.focus({ preventScroll: true });
      }
    };

    focusUsbInput();
    const interval = window.setInterval(focusUsbInput, 800);
    window.addEventListener('pointerup', focusUsbInput);

    return () => {
      window.clearInterval(interval);
      window.removeEventListener('pointerup', focusUsbInput);
    };
  }, [rescanAlert]);

  // Screen Wake Lock API so access device screen stays awake
  useEffect(() => {
    let wakeLock: WakeLockSentinel | null = null;
    let mounted = true;

    const acquireWakeLock = async () => {
      if (!('wakeLock' in navigator)) return;
      try {
        wakeLock = await navigator.wakeLock.request('screen');
        if (mounted) setWakeLockActive(true);
        wakeLock.addEventListener('release', () => {
          if (mounted) setWakeLockActive(false);
        });
      } catch {
        if (mounted) setWakeLockActive(false);
      }
    };

    acquireWakeLock();

    const handleVisibility = () => {
      if (document.visibilityState === 'visible') {
        acquireWakeLock();
      }
    };
    document.addEventListener('visibilitychange', handleVisibility);

    return () => {
      mounted = false;
      document.removeEventListener('visibilitychange', handleVisibility);
      wakeLock?.release().catch(() => {});
    };
  }, []);

  // Html5Qrcode Camera Lifecycle
  useEffect(() => {
    if (!cameraOn) {
      if (scannerRef.current) {
        const instance = scannerRef.current;
        scannerRef.current = null;
        if (instance.isScanning) {
          instance.stop().catch(() => {});
        }
      }
      return;
    }

    let cancelled = false;
    setCameraError(null);
    const scannerId = 'nitrix-access-qr-reader';
    const html5Qr = new Html5Qrcode(scannerId);
    scannerRef.current = html5Qr;

    html5Qr
      .start(
        { facingMode },
        {
          fps: 10,
          qrbox: { width: 240, height: 240 },
          aspectRatio: 1,
        },
        (decodedText) => {
          if (!cancelled) {
            processScan(decodedText, 'camera');
          }
        },
        () => {
          // Ignore frame-by-frame decode misses
        }
      )
      .catch((err) => {
        if (cancelled) return;
        setCameraError(
          err instanceof Error
            ? `No se pudo iniciar la cámara (${err.message}). Verificá los permisos del navegador.`
            : 'No se pudo acceder a la cámara del dispositivo.'
        );
        setCameraOn(false);
      });

    return () => {
      cancelled = true;
      if (html5Qr.isScanning) {
        html5Qr.stop().catch(() => {});
      }
    };
  }, [cameraOn, facingMode, processScan]);

  useEffect(() => {
    return () => {
      if (overlayTimerRef.current) {
        window.clearTimeout(overlayTimerRef.current);
      }
    };
  }, []);

  const handleUsbKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const val = usbBuffer;
      setUsbBuffer('');
      if (val.trim()) {
        processScan(val, 'usb');
      }
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const resolution = resolveManualAccessInput(manualQuery, socios);

    if (resolution.kind === 'single_match' || resolution.kind === 'token_lookup') {
      setManualError(null);
      setManualQuery('');
      isManualTypingRef.current = false;
      manualInputRef.current?.blur();
      processScan(resolution.token, 'manual');
      return;
    }

    setManualError(resolution.error);
  };

  const handlePickManualSocio = (socio: Socio) => {
    setManualQuery('');
    setManualError(null);
    isManualTypingRef.current = false;
    manualInputRef.current?.blur();
    processScan(socio.qr_token, 'manual');
  };

  const recentAccesos = accesos.slice(0, 8);

  return (
    <div className="space-y-6">
      {/* Hidden / Discreet Plug & Play USB Scanner Input */}
      <input
        ref={usbInputRef}
        type="text"
        value={usbBuffer}
        onChange={(e) => setUsbBuffer(e.target.value)}
        onKeyDown={handleUsbKeyDown}
        onFocus={() => setUsbFocused(true)}
        onBlur={() => setUsbFocused(false)}
        aria-label="Entrada de lector QR USB"
        className="sr-only"
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left/Main Scanner & Manual Lookup Column */}
        <section className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 sm:p-6 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-2xl font-bold text-zinc-100">
                Control de Acceso Híbrido
              </h2>
              <p className="mt-0.5 text-xs text-zinc-400">
                Lector QR USB Plug &amp; Play · Cámara integrada · Búsqueda manual en puerta
              </p>
            </div>

            <div className="flex items-center gap-4 text-xs text-zinc-400">
              <div className="flex items-center gap-2 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5">
                <UserCheck className="h-4 w-4 text-emerald-400" />
                <span className="text-zinc-400">Ingresos hoy:</span>
                <strong className="font-mono text-sm font-bold text-white tabular-nums">
                  {ingresosHoyCount}
                </strong>
              </div>
              <span className="hidden items-center gap-1.5 sm:inline-flex">
                <Sun className={`h-4 w-4 ${wakeLockActive ? 'text-emerald-400' : 'text-zinc-500'}`} />
                <span>{wakeLockActive ? 'Pantalla activa' : 'Wake Lock listo'}</span>
              </span>
            </div>
          </div>

          {/* USB Status */}
          <div className="mt-5 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-zinc-800 bg-zinc-950 p-4">
            <div className="flex items-center gap-3">
              <Keyboard className={`h-5 w-5 ${usbFocused ? 'text-emerald-400' : 'text-zinc-500'}`} />
              <div>
                <p className="text-sm font-semibold text-zinc-100">
                  Lector USB: {usbFocused ? 'Armado y escuchando' : 'Tocá para enfocar'}
                </p>
                <p className="text-xs text-zinc-400">
                  Escaneá cualquier QR con el lector físico y presionará Enter automáticamente.
                </p>
              </div>
            </div>
          </div>

          {/* Manual Search / Check-in by Name, DNI, Phone or Token */}
          <form onSubmit={handleManualSubmit} className="mt-4 space-y-2">
            <label htmlFor="manual-access-search" className="block text-xs font-medium text-zinc-300">
              Ingreso manual (buscar socio por nombre, DNI, teléfono o token QR)
            </label>
            <div className="flex gap-2">
              <div className="relative flex-1">
                <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
                <input
                  id="manual-access-search"
                  ref={manualInputRef}
                  type="text"
                  maxLength={128}
                  value={manualQuery}
                  onFocus={() => {
                    isManualTypingRef.current = true;
                  }}
                  onBlur={() => {
                    window.setTimeout(() => {
                      if (document.activeElement !== manualInputRef.current) {
                        isManualTypingRef.current = false;
                      }
                    }, 150);
                  }}
                  onChange={(e) => {
                    setManualError(null);
                    setManualQuery(e.target.value);
                  }}
                  placeholder="Escribí nombre, DNI, teléfono o pegá el token QR..."
                  className="min-h-[44px] w-full rounded-lg border border-zinc-800 bg-zinc-950 pl-9 pr-3 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500 focus:outline-none"
                />
              </div>
              <button
                type="submit"
                className="min-h-[44px] rounded-lg bg-emerald-500 px-4 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 whitespace-nowrap shrink-0"
              >
                Validar
              </button>
            </div>

            {manualMatches.length > 0 && (
              <div className="divide-y divide-zinc-800 rounded-xl border border-zinc-800 bg-zinc-950">
                {manualMatches.map((socio) => {
                  const st = getSocioStatus(socio.fecha_vencimiento);
                  return (
                    <button
                      key={socio.id}
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => handlePickManualSocio(socio)}
                      className="flex min-h-[48px] w-full items-center justify-between gap-3 px-3.5 py-2.5 text-left transition-colors hover:bg-zinc-900"
                    >
                      <div className="min-w-0">
                        <p className="truncate text-sm font-semibold text-zinc-100">
                          {socio.nombre}
                        </p>
                        <p className="font-mono text-xs text-zinc-400 tabular-nums">
                          {socio.dni ? `DNI ${socio.dni} · ` : ''}
                          {socio.telefono}
                        </p>
                      </div>
                      <span
                        className={`shrink-0 text-xs font-semibold tabular-nums ${
                          st.kind === 'active'
                            ? 'text-emerald-400'
                            : st.kind === 'expiring'
                            ? 'text-amber-400'
                            : 'text-red-400'
                        }`}
                      >
                        {st.label}
                      </span>
                    </button>
                  );
                })}
              </div>
            )}

            {manualError && (
              <p role="alert" className="text-xs text-red-400">
                {manualError}
              </p>
            )}
          </form>

          {/* Persistent Quick Emergency Card for Last Validated Member */}
          {lastValidatedSocio && (
            <div className="mt-4 rounded-xl border border-zinc-800 bg-zinc-950 p-3.5">
              {(() => {
                const emergency = formatEmergencyContact(lastValidatedSocio);
                return (
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <ShieldAlert className="h-4 w-4 shrink-0 text-amber-400" />
                        <span className="truncate text-xs font-semibold text-zinc-100">
                          Última ficha validada: {lastValidatedSocio.nombre}
                        </span>
                        {lastValidatedSocio.dni && (
                          <span className="font-mono text-[11px] text-zinc-400 tabular-nums">
                            DNI {lastValidatedSocio.dni}
                          </span>
                        )}
                      </div>
                      <p className="mt-1 text-xs text-zinc-400">
                        Contacto de emergencia:{' '}
                        <strong
                          className={
                            emergency.hasContact ? 'font-medium text-amber-300' : 'font-normal text-zinc-500'
                          }
                        >
                          {emergency.label}
                        </strong>
                      </p>
                    </div>

                    <div className="flex items-center gap-1.5 shrink-0">
                      {emergency.telHref && (
                        <a
                          href={emergency.telHref}
                          className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg bg-amber-500 px-3 text-xs font-bold text-zinc-950 hover:bg-amber-400"
                        >
                          <Phone className="h-3.5 w-3.5" />
                          <span>Llamar emergencia</span>
                        </a>
                      )}
                      {emergency.whatsappHref && (
                        <a
                          href={emergency.whatsappHref}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex min-h-[36px] items-center gap-1 rounded-lg border border-zinc-700 bg-zinc-900 px-2.5 text-xs font-medium text-zinc-200 hover:border-emerald-500/50 hover:text-emerald-300"
                        >
                          <MessageCircle className="h-3.5 w-3.5" />
                          <span>WhatsApp</span>
                        </a>
                      )}
                      <button
                        type="button"
                        onClick={() => setLastValidatedSocio(null)}
                        aria-label="Cerrar ficha rápida"
                        className="flex h-9 w-9 items-center justify-center rounded-lg text-zinc-500 hover:bg-zinc-900 hover:text-zinc-200"
                      >
                        <X className="h-4 w-4" />
                      </button>
                    </div>
                  </div>
                );
              })()}
            </div>
          )}

          {/* Camera Toggle & Preview */}
          <div className="mt-5 border-t border-zinc-800 pt-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  unlockAudio();
                  setCameraOn((prev) => !prev);
                }}
                className={`inline-flex min-h-[44px] items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
                  cameraOn
                    ? 'border border-red-500/40 bg-red-500/15 text-red-300 hover:bg-red-500/25'
                    : 'bg-emerald-500 text-zinc-950 hover:bg-emerald-400'
                }`}
              >
                {cameraOn ? (
                  <>
                    <CameraOff className="h-4 w-4" />
                    <span>Apagar Cámara</span>
                  </>
                ) : (
                  <>
                    <Camera className="h-4 w-4" />
                    <span>Encender Cámara QR</span>
                  </>
                )}
              </button>

              <div className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 p-1">
                <button
                  type="button"
                  onClick={() => setFacingMode('environment')}
                  className={`min-h-[36px] rounded-md px-3 text-xs font-medium transition-colors ${
                    facingMode === 'environment'
                      ? 'bg-zinc-800 text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Cámara Trasera
                </button>
                <button
                  type="button"
                  onClick={() => setFacingMode('user')}
                  className={`min-h-[36px] rounded-md px-3 text-xs font-medium transition-colors ${
                    facingMode === 'user'
                      ? 'bg-zinc-800 text-white'
                      : 'text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  Frontal
                </button>
              </div>
            </div>

            {cameraError && (
              <div
                role="alert"
                className="mt-3 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-300"
              >
                {cameraError}
              </div>
            )}

            <div className="mt-4 overflow-hidden rounded-xl border border-zinc-800 bg-zinc-950">
              <div
                id="nitrix-access-qr-reader"
                className={cameraOn ? 'min-h-[280px] w-full' : 'hidden'}
              />
              {!cameraOn && (
                <div className="flex min-h-[210px] flex-col items-center justify-center px-6 py-10 text-center">
                  <Camera className="h-10 w-10 text-zinc-600" />
                  <p className="mt-3 text-sm font-medium text-zinc-300">
                    Cámara apagada (modo lector USB activo)
                  </p>
                  <p className="mt-1 max-w-sm text-xs text-zinc-500">
                    Encendé la cámara para escanear carnets digitales en puerta o utilizá el lector QR USB y la búsqueda manual.
                  </p>
                </div>
              )}
            </div>
          </div>
        </section>

        {/* Right Column: Live Recent Check-ins */}
        <section className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 sm:p-6 lg:col-span-5">
          <div className="flex items-center justify-between">
            <div>
              <h3 className="font-display text-xl font-bold text-zinc-100">
                Últimos Ingresos
              </h3>
              <p className="text-xs text-zinc-400 tabular-nums">
                {ingresosHoyCount} ingresos válidos en la jornada de hoy
              </p>
            </div>
            <span className="inline-flex items-center gap-1.5 text-xs text-zinc-400 tabular-nums">
              <RefreshCw className="h-3.5 w-3.5 text-zinc-500" />
              <span>{accesos.length} registros</span>
            </span>
          </div>

          <div className="mt-4 divide-y divide-zinc-800/80">
            {recentAccesos.length === 0 ? (
              <p className="py-10 text-center text-xs text-zinc-500">
                Todavía no hay lecturas registradas.
              </p>
            ) : (
              recentAccesos.map((acc) => {
                const timeStr = new Date(acc.fecha_acceso).toLocaleTimeString('es-AR', {
                  hour: '2-digit',
                  minute: '2-digit',
                  second: '2-digit',
                  hour12: false,
                });
                return (
                  <div key={acc.id} className="flex items-center justify-between gap-3 py-3.5">
                    <div className="min-w-0">
                      <p className="truncate text-sm font-semibold text-zinc-100">
                        {acc.socio_nombre || 'QR Desconocido'}
                      </p>
                      <p className="mt-0.5 text-xs text-zinc-400">
                        {acc.motivo}
                        {acc.registrado_por ? (
                          <span className="ml-1.5 text-zinc-500">· Validado por {acc.registrado_por}</span>
                        ) : null}
                      </p>
                    </div>
                    <div className="shrink-0 text-right">
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-semibold ${
                          acc.permitido ? 'text-emerald-400' : 'text-red-400'
                        }`}
                      >
                        {acc.permitido ? (
                          <CheckCircle2 className="h-3.5 w-3.5" />
                        ) : (
                          <XCircle className="h-3.5 w-3.5" />
                        )}
                        <span>{acc.permitido ? 'Permitido' : 'Denegado'}</span>
                      </span>
                      <p className="mt-0.5 font-mono text-xs text-zinc-500 tabular-nums">
                        {timeStr}
                      </p>
                    </div>
                  </div>
                );
              })
            )}
          </div>
        </section>
      </div>

      {/* Full-Screen Instant Visual Feedback Overlay (with Member Photo) */}
      {overlay && (
        <div
          role="alertdialog"
          aria-live="assertive"
          onClick={() => setOverlay(null)}
          className={`fixed inset-0 z-50 flex cursor-pointer flex-col items-center justify-center px-6 text-center text-white transition-colors ${
            overlay.permitido ? 'bg-emerald-600' : 'bg-red-600'
          }`}
        >
          {overlay.socioNombre ? (
            <div className="relative">
              <MemberPortrait
                photoUrl={overlay.photoUrl}
                nombre={overlay.socioNombre}
                sizeClass="h-36 w-36 sm:h-44 sm:w-44"
                borderClass="border-white/90"
              />
              <div className="absolute -bottom-3 -right-3 rounded-full bg-zinc-950 p-1.5 shadow-lg">
                {overlay.permitido ? (
                  <CheckCircle2 className="h-9 w-9 text-emerald-400" />
                ) : (
                  <XCircle className="h-9 w-9 text-red-400" />
                )}
              </div>
            </div>
          ) : overlay.permitido ? (
            <CheckCircle2 className="h-28 w-28 sm:h-36 sm:w-36" strokeWidth={2.2} />
          ) : (
            <XCircle className="h-28 w-28 sm:h-36 sm:w-36" strokeWidth={2.2} />
          )}

          <h2 className="mt-7 max-w-3xl font-display text-4xl font-bold tracking-wide text-balance sm:text-6xl">
            {overlay.title}
          </h2>

          <p className="mt-4 max-w-2xl text-xl font-semibold text-white/95 sm:text-3xl">
            {overlay.subtitle}
          </p>

          {overlay.socio && (() => {
            const emergency = formatEmergencyContact(overlay.socio);
            if (!overlay.socio.dni && !emergency.hasContact) return null;
            return (
              <div
                onClick={(e) => e.stopPropagation()}
                className="mt-6 flex flex-wrap items-center justify-center gap-3 rounded-2xl border border-white/25 bg-zinc-950/80 px-5 py-3 text-left text-xs text-zinc-100 shadow-xl backdrop-blur-sm"
              >
                {overlay.socio.dni && (
                  <span className="font-mono font-semibold tabular-nums text-white">
                    DNI {overlay.socio.dni}
                  </span>
                )}
                {emergency.hasContact && (
                  <span className="text-amber-300 font-medium">
                    Emergencia: <strong className="text-white">{emergency.label}</strong>
                  </span>
                )}
                {emergency.telHref && (
                  <a
                    href={emergency.telHref}
                    onClick={(e) => e.stopPropagation()}
                    className="inline-flex min-h-[34px] items-center gap-1.5 rounded-lg bg-amber-500 px-3 text-xs font-bold text-zinc-950 hover:bg-amber-400"
                  >
                    <Phone className="h-3.5 w-3.5" />
                    <span>Llamar</span>
                  </a>
                )}
              </div>
            );
          })()}

          <p className="mt-8 text-xs font-medium tracking-wide text-white/75">
            Tocá la pantalla para cerrar o esperá un instante
          </p>
        </div>
      )}

      {/* Re-Scan Decision Modal: "CARNET UTILIZADO HOY" */}
      {rescanAlert && (
        <div
          role="alertdialog"
          aria-modal="true"
          aria-labelledby="rescan-alert-title"
          className="fixed inset-0 z-50 flex flex-col items-center justify-center bg-amber-500 px-6 py-8 text-center text-zinc-950"
        >
          <div className="flex w-full max-w-xl flex-col items-center rounded-3xl bg-zinc-950/95 p-6 text-zinc-100 shadow-2xl sm:p-8">
            <div className="flex items-center gap-2.5 text-amber-400">
              <AlertTriangle className="h-8 w-8 shrink-0" />
              <h2
                id="rescan-alert-title"
                className="font-display text-3xl font-bold tracking-wide sm:text-4xl"
              >
                CARNET UTILIZADO HOY
              </h2>
            </div>

            <div className="mt-5">
              <MemberPortrait
                photoUrl={rescanAlert.photoUrl}
                nombre={rescanAlert.socio.nombre}
                sizeClass="h-32 w-32 sm:h-40 sm:w-40"
                borderClass="border-amber-400"
              />
            </div>

            <p className="mt-5 font-display text-3xl font-bold text-white">
              {rescanAlert.socio.nombre}
            </p>

            {(() => {
              const emergency = formatEmergencyContact(rescanAlert.socio);
              if (!rescanAlert.socio.dni && !emergency.hasContact) return null;
              return (
                <div className="mt-3 flex flex-wrap items-center justify-center gap-2.5 rounded-xl border border-zinc-800 bg-zinc-900 px-3.5 py-2 text-xs">
                  {rescanAlert.socio.dni && (
                    <span className="font-mono text-zinc-300 tabular-nums">
                      DNI {rescanAlert.socio.dni}
                    </span>
                  )}
                  {emergency.hasContact && (
                    <span className="text-amber-300">
                      Emerg.: <strong className="text-zinc-100">{emergency.label}</strong>
                    </span>
                  )}
                  {emergency.telHref && (
                    <a
                      href={emergency.telHref}
                      className="inline-flex min-h-[30px] items-center gap-1 rounded-md bg-amber-500 px-2.5 text-[11px] font-bold text-zinc-950 hover:bg-amber-400"
                    >
                      <Phone className="h-3 w-3" />
                      <span>Llamar</span>
                    </a>
                  )}
                </div>
              );
            })()}

            <p className="mt-2 text-sm font-medium text-amber-300 tabular-nums">
              Ya registró {rescanAlert.previousEntriesToday}{' '}
              {rescanAlert.previousEntriesToday === 1 ? 'ingreso' : 'ingresos'} hoy · Último a las{' '}
              <strong className="font-mono text-amber-200">{rescanAlert.previousEntryTime} hs</strong>
            </p>

            <p className="mt-2 max-w-md text-xs text-zinc-400">
              Verificá visualmente la identidad del socio antes de habilitar un segundo ingreso en el día.
            </p>

            {rescanError && (
              <p role="alert" className="mt-3 text-xs font-medium text-red-400">
                {rescanError}
              </p>
            )}

            <div className="mt-6 grid w-full grid-cols-1 gap-3 sm:grid-cols-2">
              <button
                type="button"
                disabled={resolvingRescan}
                onClick={() => handleRescanDecision(true)}
                className="flex min-h-[54px] items-center justify-center gap-2 rounded-xl bg-emerald-500 px-5 text-sm font-bold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-60"
              >
                <CheckCircle2 className="h-5 w-5" />
                <span>Permitir igual</span>
              </button>
              <button
                type="button"
                disabled={resolvingRescan}
                onClick={() => handleRescanDecision(false)}
                className="flex min-h-[54px] items-center justify-center gap-2 rounded-xl bg-red-600 px-5 text-sm font-bold text-white transition-colors hover:bg-red-500 disabled:opacity-60"
              >
                <XCircle className="h-5 w-5" />
                <span>Bloquear / Revisar</span>
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
