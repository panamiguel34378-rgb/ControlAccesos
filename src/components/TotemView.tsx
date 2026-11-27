import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Html5Qrcode } from 'html5-qrcode';
import {
  Camera,
  CameraOff,
  CheckCircle2,
  Keyboard,
  RefreshCw,
  ShieldCheck,
  ShieldX,
  Sun,
  XCircle,
} from 'lucide-react';
import { Acceso, Socio } from '../types/gym';
import { getTodayISO } from '../utils/dates';
import {
  playAccessDeniedSound,
  playAccessGrantedSound,
  unlockAudio,
} from '../utils/sound';

interface TotemViewProps {
  socios: Socio[];
  accesos: Acceso[];
  onVerifyToken: (token: string) => Promise<{
    permitido: boolean;
    socio: Socio | null;
    dias: number;
    motivo: string;
    acceso: Acceso;
  }>;
}

interface FeedbackOverlayState {
  permitido: boolean;
  title: string;
  subtitle: string;
}

export const TotemView: React.FC<TotemViewProps> = ({
  socios,
  accesos,
  onVerifyToken,
}) => {
  const usbInputRef = useRef<HTMLInputElement | null>(null);
  const manualInputRef = useRef<HTMLInputElement | null>(null);
  const scannerRef = useRef<Html5Qrcode | null>(null);
  const overlayTimerRef = useRef<number | null>(null);
  const lastScannedRef = useRef<{ token: string; ts: number }>({ token: '', ts: 0 });
  const isManualTypingRef = useRef(false);

  const [usbBuffer, setUsbBuffer] = useState('');
  const [manualOpen, setManualOpen] = useState(false);
  const [manualToken, setManualToken] = useState('');
  const [cameraOn, setCameraOn] = useState(false);
  const [facingMode, setFacingMode] = useState<'environment' | 'user'>('environment');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const [overlay, setOverlay] = useState<FeedbackOverlayState | null>(null);
  const [usbFocused, setUsbFocused] = useState(true);

  const processScan = useCallback(
    async (rawToken: string, source: 'usb' | 'camera' | 'demo') => {
      const token = rawToken.trim();
      if (!token) return;

      const now = Date.now();
      // Prevent duplicate camera reads within 1.5s for the exact same QR
      if (
        source === 'camera' &&
        lastScannedRef.current.token === token &&
        now - lastScannedRef.current.ts < 1500
      ) {
        return;
      }
      lastScannedRef.current = { token, ts: now };

      unlockAudio();
      const result = await onVerifyToken(token);

      if (overlayTimerRef.current) {
        window.clearTimeout(overlayTimerRef.current);
      }

      if (result.permitido && result.socio) {
        playAccessGrantedSound();
        const diasMsg =
          result.dias === 0
            ? 'Tu pase vence hoy'
            : `Te quedan ${result.dias} ${result.dias === 1 ? 'día' : 'días'}`;
        setOverlay({
          permitido: true,
          title: `¡BIENVENIDO, ${result.socio.nombre.toUpperCase()}!`,
          subtitle: diasMsg,
        });
        overlayTimerRef.current = window.setTimeout(() => {
          setOverlay(null);
        }, 3000);
      } else {
        playAccessDeniedSound();
        const subtitle = result.socio
          ? `CUOTA VENCIDA (hace ${Math.abs(result.dias)} ${
              Math.abs(result.dias) === 1 ? 'día' : 'días'
            }) - Pasá por recepción`
          : 'QR NO RECONOCIDO - Pasá por recepción';

        setOverlay({
          permitido: false,
          title: result.socio ? result.socio.nombre.toUpperCase() : 'ACCESO DENEGADO',
          subtitle,
        });
        overlayTimerRef.current = window.setTimeout(() => {
          setOverlay(null);
        }, 3500);
      }
    },
    [onVerifyToken]
  );

  // Permanent autoFocus management for Plug & Play USB QR scanner
  useEffect(() => {
    const focusUsbInput = () => {
      if (isManualTypingRef.current) return;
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
  }, []);

  // Screen Wake Lock API so kiosk/mobile screen stays awake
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
    const scannerId = 'forza-totem-qr-reader';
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
      const val = usbBuffer.trim();
      setUsbBuffer('');
      if (val) {
        processScan(val, 'usb');
      }
    }
  };

  const handleManualSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const val = manualToken.trim();
    if (!val) return;
    setManualToken('');
    isManualTypingRef.current = false;
    setManualOpen(false);
    processScan(val, 'usb');
  };

  const handleSimulateValid = () => {
    const today = getTodayISO();
    const valid = socios.find((s) => s.fecha_vencimiento >= today);
    if (valid) {
      processScan(valid.qr_token, 'demo');
    }
  };

  const handleSimulateExpired = () => {
    const today = getTodayISO();
    const expired = socios.find((s) => s.fecha_vencimiento < today);
    if (expired) {
      processScan(expired.qr_token, 'demo');
    } else {
      processScan('token-inexistente-demo', 'demo');
    }
  };

  const recentAccesos = accesos.slice(0, 6);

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
        {/* Left/Main Scanner Control Column */}
        <section className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 sm:p-6 lg:col-span-7">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-2xl font-bold text-zinc-100">
                Control de Acceso Híbrido
              </h2>
              <p className="mt-0.5 text-xs text-zinc-400">
                Lector QR USB Plug &amp; Play · Cámara integrada
              </p>
            </div>

            <div className="flex items-center gap-3 text-xs text-zinc-400">
              <span className="inline-flex items-center gap-1.5">
                <Sun className={`h-4 w-4 ${wakeLockActive ? 'text-emerald-400' : 'text-zinc-500'}`} />
                <span>{wakeLockActive ? 'Pantalla activa' : 'Wake Lock listo'}</span>
              </span>
            </div>
          </div>

          {/* USB Status + Camera Controls */}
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

            <button
              type="button"
              onClick={() => {
                setManualOpen((prev) => !prev);
                isManualTypingRef.current = !manualOpen;
                window.setTimeout(() => {
                  if (!manualOpen) manualInputRef.current?.focus();
                }, 50);
              }}
              className="min-h-[40px] rounded-lg border border-zinc-700 px-3 text-xs font-medium text-zinc-300 hover:border-zinc-500 hover:text-white"
            >
              {manualOpen ? 'Ocultar ingreso manual' : 'Ingreso manual'}
            </button>
          </div>

          {manualOpen && (
            <form onSubmit={handleManualSubmit} className="mt-3 flex gap-2">
              <input
                ref={manualInputRef}
                type="text"
                value={manualToken}
                onFocus={() => {
                  isManualTypingRef.current = true;
                }}
                onBlur={() => {
                  isManualTypingRef.current = false;
                }}
                onChange={(e) => setManualToken(e.target.value)}
                placeholder="Pegá o escribí el qr_token (ej. forza-lucas-activo)"
                className="min-h-[44px] flex-1 rounded-lg border border-zinc-800 bg-zinc-950 px-3 font-mono text-xs text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500 focus:outline-none"
              />
              <button
                type="submit"
                className="min-h-[44px] rounded-lg bg-emerald-500 px-4 text-xs font-semibold text-zinc-950 hover:bg-emerald-400"
              >
                Validar
              </button>
            </form>
          )}

          {/* Camera Toggle & Preview */}
          <div className="mt-5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <button
                type="button"
                onClick={() => {
                  unlockAudio();
                  setCameraOn((prev) => !prev);
                }}
                className={`inline-flex min-h-[44px] items-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold transition-colors ${
                  cameraOn
                    ? 'bg-red-500/15 text-red-300 border border-red-500/40 hover:bg-red-500/25'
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
                id="forza-totem-qr-reader"
                className={cameraOn ? 'min-h-[280px] w-full' : 'hidden'}
              />
              {!cameraOn && (
                <div className="flex min-h-[220px] flex-col items-center justify-center px-6 py-10 text-center">
                  <Camera className="h-10 w-10 text-zinc-600" />
                  <p className="mt-3 text-sm font-medium text-zinc-300">
                    Cámara apagada (modo lector USB activo)
                  </p>
                  <p className="mt-1 max-w-sm text-xs text-zinc-500">
                    Encendé la cámara para usar el dispositivo como tótem óptico en la entrada, o conectá un lector USB directamente.
                  </p>
                </div>
              )}
            </div>
          </div>

          {/* Demo Simulation Buttons */}
          <div className="mt-5 border-t border-zinc-800 pt-5">
            <p className="text-xs font-medium text-zinc-400">
              Pruebas rápidas de tótem (con audio Web Audio API y registro en accesos)
            </p>
            <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <button
                type="button"
                onClick={handleSimulateValid}
                className="flex min-h-[48px] items-center justify-center gap-2 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-4 text-sm font-semibold text-emerald-300 transition-colors hover:bg-emerald-500/25"
              >
                <ShieldCheck className="h-5 w-5" />
                <span>Simular Acceso Válido</span>
              </button>
              <button
                type="button"
                onClick={handleSimulateExpired}
                className="flex min-h-[48px] items-center justify-center gap-2 rounded-lg border border-red-500/40 bg-red-500/15 px-4 text-sm font-semibold text-red-300 transition-colors hover:bg-red-500/25"
              >
                <ShieldX className="h-5 w-5" />
                <span>Simular Acceso Vencido</span>
              </button>
            </div>
          </div>
        </section>

        {/* Right Column: Live Recent Check-ins */}
        <section className="rounded-2xl border border-zinc-800 bg-zinc-900 p-5 sm:p-6 lg:col-span-5">
          <div className="flex items-center justify-between">
            <h3 className="font-display text-xl font-bold text-zinc-100">
              Últimos Ingresos
            </h3>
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

      {/* Full-Screen Instant Visual Feedback Overlay */}
      {overlay && (
        <div
          role="alertdialog"
          aria-live="assertive"
          onClick={() => setOverlay(null)}
          className={`fixed inset-0 z-50 flex cursor-pointer flex-col items-center justify-center px-6 text-center text-white transition-colors ${
            overlay.permitido ? 'bg-emerald-600' : 'bg-red-600'
          }`}
        >
          {overlay.permitido ? (
            <CheckCircle2 className="h-28 w-28 sm:h-36 sm:w-36" strokeWidth={2.2} />
          ) : (
            <XCircle className="h-28 w-28 sm:h-36 sm:w-36" strokeWidth={2.2} />
          )}

          <h2 className="mt-6 max-w-3xl font-display text-4xl font-bold tracking-wide text-balance sm:text-6xl">
            {overlay.title}
          </h2>

          <p className="mt-4 max-w-2xl text-xl font-semibold text-white/95 sm:text-3xl">
            {overlay.subtitle}
          </p>

          <p className="mt-10 text-xs font-medium tracking-wide text-white/75">
            Tocá la pantalla para cerrar o esperá un instante
          </p>
        </div>
      )}
    </div>
  );
};
