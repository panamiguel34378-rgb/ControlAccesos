import React, { useEffect, useState } from 'react';
import { Loader2, RotateCcw, Settings, Upload, X } from 'lucide-react';
import { uploadGymLogo } from '../services/gymRepository';
import { DEFAULT_GYM_NAME, sanitizeLogoRef, setSessionGymLogo } from '../services/localCache';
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
  const [gymName, setGymName] = useState(settings.gymName || DEFAULT_GYM_NAME);
  const [cuota, setCuota] = useState(String(settings.cuotaEstandar));
  const [logoInput, setLogoInput] = useState<string>(
    settings.logoUrl && settings.logoUrl !== 'session-memory' ? settings.logoUrl : ''
  );
  const [previewLogoRef, setPreviewLogoRef] = useState<string | null>(settings.logoUrl);
  const [processingLogo, setProcessingLogo] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (open) {
      setGymName(settings.gymName || DEFAULT_GYM_NAME);
      setCuota(String(settings.cuotaEstandar));
      setLogoInput(
        settings.logoUrl && settings.logoUrl !== 'session-memory' ? settings.logoUrl : ''
      );
      setPreviewLogoRef(settings.logoUrl);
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
      const ref = await uploadGymLogo(compressed.blob, compressed.dataUrl);
      setPreviewLogoRef(ref);
      setLogoInput(ref === 'session-memory' ? '' : ref);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo procesar el logo.');
    } finally {
      setProcessingLogo(false);
    }
  };

  const handleResetLogo = () => {
    setSessionGymLogo(null);
    setLogoInput('');
    setPreviewLogoRef(null);
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleanName = gymName.trim();
    if (cleanName.length < 2) {
      setError('Ingresá un nombre válido para el gimnasio (mínimo 2 caracteres).');
      return;
    }

    const cuotaNum = Number(cuota);
    if (!Number.isFinite(cuotaNum) || cuotaNum < 0 || cuotaNum > 10_000_000) {
      setError('Ingresá un valor de cuota válido entre 0 y 10.000.000.');
      return;
    }

    const trimmedLogo = logoInput.trim();
    if (trimmedLogo.length > 0 && !sanitizeLogoRef(trimmedLogo)) {
      setError('La ruta o URL del logo no es válida (usá /ruta, https:// o dejalo vacío).');
      return;
    }

    const finalLogoUrl =
      trimmedLogo.length > 0
        ? sanitizeLogoRef(trimmedLogo)
        : previewLogoRef === 'session-memory'
        ? 'session-memory'
        : null;

    onSave({
      gymName: cleanName,
      cuotaEstandar: Math.round(cuotaNum),
      logoUrl: finalLogoUrl,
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
              Configuración del Gimnasio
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
          {/* Gym Name */}
          <div>
            <label htmlFor="gym-name-input" className="block text-xs font-medium text-zinc-300">
              Nombre del Gimnasio
            </label>
            <input
              id="gym-name-input"
              type="text"
              required
              minLength={2}
              maxLength={60}
              value={gymName}
              onChange={(e) => setGymName(e.target.value)}
              placeholder="Nitrix"
              className="mt-1.5 min-h-[44px] w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          {/* Gym Logo */}
          <div>
            <span className="block text-xs font-medium text-zinc-300">
              Logo (por defecto /logo-nitrix.png)
            </span>

            <div className="mt-2 space-y-3 rounded-xl border border-zinc-800 bg-zinc-950 p-3.5">
              <div className="flex items-center gap-4">
                <NitrixLogo
                  logoUrl={logoInput.trim() || previewLogoRef}
                  gymName={gymName || DEFAULT_GYM_NAME}
                  sizeClass="h-14 w-14"
                />
                <div className="min-w-0 flex-1 space-y-2">
                  <label
                    htmlFor="gym-logo-input"
                    className="inline-flex min-h-[40px] cursor-pointer items-center gap-2 rounded-lg border border-zinc-700 bg-zinc-900 px-3 text-xs font-semibold text-zinc-200 transition-colors hover:border-emerald-500/60 hover:text-white"
                  >
                    {processingLogo ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin text-emerald-400" />
                        <span>Subiendo...</span>
                      </>
                    ) : (
                      <>
                        <Upload className="h-3.5 w-3.5 text-emerald-400" />
                        <span>Subir imagen</span>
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

                  {(previewLogoRef || logoInput) && (
                    <div>
                      <button
                        type="button"
                        onClick={handleResetLogo}
                        className="inline-flex items-center gap-1 text-xs text-zinc-400 hover:text-zinc-200"
                      >
                        <RotateCcw className="h-3 w-3" />
                        <span>Restaurar predeterminado</span>
                      </button>
                    </div>
                  )}
                </div>
              </div>

              <div>
                <label htmlFor="gym-logo-url" className="block text-[11px] font-medium text-zinc-400">
                  O ruta / URL ligera del logo
                </label>
                <input
                  id="gym-logo-url"
                  type="text"
                  maxLength={300}
                  value={logoInput}
                  onChange={(e) => {
                    const val = e.target.value;
                    setLogoInput(val);
                    setPreviewLogoRef(val.trim() || null);
                  }}
                  placeholder="/logo-nitrix.png"
                  className="mt-1 min-h-[38px] w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 font-mono text-xs text-zinc-200 placeholder:text-zinc-600 focus:border-emerald-500 focus:outline-none"
                />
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
