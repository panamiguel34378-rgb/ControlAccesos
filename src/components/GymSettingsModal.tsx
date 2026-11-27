import React, { useEffect, useState } from 'react';
import { Loader2, RotateCcw, Settings, Upload, X } from 'lucide-react';
import { GymSettings } from '../types/gym';
import { formatARS } from '../utils/dates';
import { compressGymLogo } from '../utils/imageCompression';
import { NitrixLogo } from './NitrixLogo';

interface GymSettingsModalProps {
  open: boolean;
  settings: GymSettings;
  onClose: () => void;
  onSave: (next: GymSettings) => void;
}

export const GymSettingsModal: React.FC<GymSettingsModalProps> = ({
  open,
  settings,
  onClose,
  onSave,
}) => {
  const [cuota, setCuota] = useState(String(settings.cuotaEstandar));
  const [logoUrl, setLogoUrl] = useState<string | null>(settings.logoUrl);
  const [processingLogo, setProcessingLogo] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setCuota(String(settings.cuotaEstandar));
      setLogoUrl(settings.logoUrl);
      setError(null);
    }
  }, [open, settings]);

  if (!open) return null;

  const handleLogoUpload = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setError(null);
    setProcessingLogo(true);
    try {
      const compressed = await compressGymLogo(file);
      setLogoUrl(compressed.dataUrl);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo procesar el logo.');
    } finally {
      setProcessingLogo(false);
    }
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cuotaNum = Number(cuota);
    if (!Number.isFinite(cuotaNum) || cuotaNum < 0 || cuotaNum > 10_000_000) {
      setError('Ingresá un valor de cuota válido entre 0 y 10.000.000.');
      return;
    }
    onSave({
      cuotaEstandar: Math.round(cuotaNum),
      logoUrl,
    });
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="gym-settings-title"
    >
      <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-t-2xl border border-zinc-800 bg-zinc-900 p-6 sm:rounded-2xl">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Settings className="h-5 w-5 text-emerald-400" />
            <h2 id="gym-settings-title" className="font-display text-2xl font-bold text-zinc-100">
              Configuración de Nitrix
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar configuración"
            className="flex h-10 w-10 items-center justify-center rounded-lg text-zinc-400 hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="mt-5 space-y-5">
          {/* Gym Logo */}
          <div>
            <span className="block text-xs font-medium text-zinc-300">
              Logo del Gimnasio (cabecera y carnet digital)
            </span>

            <div className="mt-2 flex items-center gap-4 rounded-xl border border-zinc-800 bg-zinc-950 p-3.5">
              <NitrixLogo logoUrl={logoUrl} sizeClass="h-14 w-14" />
              <div className="min-w-0 flex-1 space-y-2">
                <label
                  htmlFor="gym-logo-input"
                  className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900 px-3 text-xs font-semibold text-zinc-200 transition-colors hover:border-emerald-500/60 hover:text-white"
                >
                  {processingLogo ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                      <span>Procesando...</span>
                    </>
                  ) : (
                    <>
                      <Upload className="h-3.5 w-3.5 text-emerald-400" />
                      <span>Subir / Cambiar logo</span>
                    </>
                  )}
                  <input
                    id="gym-logo-input"
                    type="file"
                    accept="image/*"
                    onChange={handleLogoUpload}
                    className="sr-only"
                  />
                </label>

                {logoUrl && (
                  <div>
                    <button
                      type="button"
                      onClick={() => setLogoUrl(null)}
                      className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-200"
                    >
                      <RotateCcw className="h-3 w-3" />
                      <span>Restaurar logo predeterminado</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* Standard Fee */}
          <div>
            <label htmlFor="gym-cuota-estandar" className="block text-xs font-medium text-zinc-300">
              Valor de cuota estándar ($)
            </label>
            <input
              id="gym-cuota-estandar"
              type="number"
              min="0"
              step="500"
              required
              value={cuota}
              onChange={(e) => setCuota(e.target.value)}
              className="mt-1.5 min-h-[44px] w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 font-mono text-sm text-zinc-100 focus:border-emerald-500 focus:outline-none tabular-nums"
            />
            <p className="mt-1.5 text-xs text-zinc-400">
              Se cargará automáticamente como monto sugerido ({formatARS(Number(cuota) || 0)}) en altas y renovaciones.
            </p>
          </div>

          {error && (
            <p role="alert" className="text-xs text-red-400">
              {error}
            </p>
          )}

          <div className="flex items-center justify-end gap-3 pt-2">
            <button
              type="button"
              onClick={onClose}
              className="min-h-[44px] rounded-lg border border-zinc-700 px-4 text-sm font-medium text-zinc-300 hover:bg-zinc-800"
            >
              Cancelar
            </button>
            <button
              type="submit"
              disabled={processingLogo}
              className="min-h-[44px] rounded-lg bg-emerald-500 px-5 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:opacity-60"
            >
              Guardar cambios
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
