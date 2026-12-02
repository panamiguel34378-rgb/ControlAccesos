import React, { useEffect, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { CheckCircle2, Clock, ShieldAlert, XCircle } from 'lucide-react';
import { fetchPublicCarnet } from '../services/gymRepository';
import { loadGymSettings } from '../services/localCache';
import { CarnetPublico } from '../types/gym';
import { formatDateAR } from '../utils/dates';
import { LegalModal, LegalTab } from './LegalModal';
import { NitrixLogo } from './NitrixLogo';

interface CarnetPublicViewProps {
  token: string;
}

export const CarnetPublicView: React.FC<CarnetPublicViewProps> = ({ token }) => {
  const [carnet, setCarnet] = useState<CarnetPublico | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [now, setNow] = useState(() => new Date());
  const [legalTab, setLegalTab] = useState<LegalTab | null>(null);
  const settings = loadGymSettings();

  useEffect(() => {
    const timer = window.setInterval(() => {
      setNow(new Date());
    }, 1000);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);

    fetchPublicCarnet(token)
      .then((res) => {
        if (!active) return;
        setCarnet(res);
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'No se pudo verificar el carnet.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [token]);

  const timeString = now.toLocaleTimeString('es-AR', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });

  const dateString = now.toLocaleDateString('es-AR', {
    weekday: 'short',
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-zinc-950 px-4 py-6">
      <div className="w-full max-w-md overflow-hidden rounded-2xl border border-zinc-800 bg-zinc-900">
        {/* Gym Header */}
        <div className="flex items-center justify-between border-b border-zinc-800 px-6 py-4">
          <div className="flex items-center gap-2.5">
            <NitrixLogo
              logoUrl={settings.logoUrl}
              gymName={settings.gymName || carnet?.gym_nombre || 'Nitrix'}
              sizeClass="h-9 w-9"
            />
            <span className="font-display text-2xl font-bold tracking-wide text-zinc-100">
              {settings.gymName || carnet?.gym_nombre || 'Nitrix'}
            </span>
          </div>
          <span className="text-xs font-medium text-zinc-400">Carnet Digital</span>
        </div>

        {loading ? (
          <div className="flex flex-col items-center justify-center px-6 py-16 text-center">
            <div className="h-48 w-48 animate-pulse rounded-xl bg-zinc-800" />
            <div className="mt-6 h-7 w-48 animate-pulse rounded bg-zinc-800" />
            <div className="mt-3 h-4 w-32 animate-pulse rounded bg-zinc-800" />
          </div>
        ) : error ? (
          <div className="flex flex-col items-center px-6 py-14 text-center">
            <ShieldAlert className="h-12 w-12 text-red-400" />
            <h1 className="mt-4 text-xl font-bold text-zinc-100">Error al cargar carnet</h1>
            <p className="mt-2 text-sm text-zinc-400">{error}</p>
          </div>
        ) : !carnet ? (
          <div className="flex flex-col items-center px-6 py-14 text-center">
            <XCircle className="h-12 w-12 text-red-400" />
            <h1 className="mt-4 text-xl font-bold text-zinc-100">Carnet no encontrado</h1>
            <p className="mt-2 text-sm text-zinc-400">
              El enlace no corresponde a ningún socio registrado. Consultá en recepción.
            </p>
          </div>
        ) : (
          <div className="flex flex-col items-center px-6 py-6 text-center">
            {/* Member Name */}
            <h1 className="font-display text-4xl font-bold tracking-tight text-white text-balance">
              {carnet.nombre}
            </h1>

            {/* Crisp QR Plate */}
            <div className="mt-5 rounded-2xl bg-white p-4 shadow-sm">
              <QRCodeSVG
                value={carnet.qr_token}
                size={212}
                level="M"
                bgColor="#FFFFFF"
                fgColor="#09090B"
              />
            </div>

            <p className="mt-3 font-mono text-xs text-zinc-500 tabular-nums">
              {carnet.qr_token}
            </p>

            {/* Live Anti-Screenshot Digital Clock */}
            <div className="mt-5 flex w-full items-center justify-between rounded-xl border border-zinc-800 bg-zinc-950 px-4 py-3">
              <div className="flex items-center gap-2 text-xs text-zinc-400">
                <Clock className="h-4 w-4 text-zinc-500" />
                <span>Hora en vivo</span>
              </div>
              <div className="text-right">
                <div className="font-mono text-xl font-bold text-zinc-100 tabular-nums">
                  {timeString}
                </div>
                <div className="text-xs text-zinc-400">{dateString}</div>
              </div>
            </div>

            {/* Giant Status Banner */}
            {carnet.activo ? (
              <div className="mt-5 flex w-full flex-col items-center rounded-xl bg-emerald-600 px-4 py-5 text-white">
                <div className="flex items-center gap-2">
                  <CheckCircle2 className="h-7 w-7 shrink-0" />
                  <span className="font-display text-2xl font-bold tracking-wide">
                    PASE ACTIVO
                  </span>
                </div>
                <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-emerald-50">
                  Vence {formatDateAR(carnet.fecha_vencimiento)}
                </p>
              </div>
            ) : (
              <div className="mt-5 flex w-full flex-col items-center rounded-xl bg-red-600 px-4 py-5 text-white">
                <div className="flex items-center gap-2">
                  <XCircle className="h-7 w-7 shrink-0" />
                  <span className="font-display text-2xl font-bold tracking-wide">
                    CUOTA VENCIDA
                  </span>
                </div>
                <p className="mt-1 font-mono text-sm font-semibold tabular-nums text-red-100">
                  Venció el {formatDateAR(carnet.fecha_vencimiento)}
                </p>
              </div>
            )}
          </div>
        )}
      </div>

      <footer className="mt-5 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-zinc-500">
        <button
          type="button"
          onClick={() => setLegalTab('privacidad')}
          className="transition-colors hover:text-zinc-300 hover:underline underline-offset-4"
        >
          Política de Privacidad
        </button>
        <span aria-hidden="true" className="text-zinc-700">·</span>
        <button
          type="button"
          onClick={() => setLegalTab('terminos')}
          className="transition-colors hover:text-zinc-300 hover:underline underline-offset-4"
        >
          Términos de Uso
        </button>
      </footer>

      <LegalModal
        open={legalTab !== null}
        initialTab={legalTab || 'privacidad'}
        gymName={settings.gymName || carnet?.gym_nombre || 'Nitrix'}
        onClose={() => setLegalTab(null)}
      />
    </main>
  );
};
