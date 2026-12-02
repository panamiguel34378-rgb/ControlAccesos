import React, { useEffect, useState } from 'react';
import { FileText, ShieldCheck, X } from 'lucide-react';

export type LegalTab = 'privacidad' | 'terminos';

interface LegalModalProps {
  open: boolean;
  initialTab?: LegalTab;
  gymName?: string;
  onClose: () => void;
}

export const LegalModal: React.FC<LegalModalProps> = ({
  open,
  initialTab = 'privacidad',
  gymName = 'Nitrix',
  onClose,
}) => {
  const [activeTab, setActiveTab] = useState<LegalTab>(initialTab);

  useEffect(() => {
    if (open) {
      setActiveTab(initialTab);
    }
  }, [open, initialTab]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const brand = gymName.trim() || 'Nitrix';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="legal-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="flex max-h-[90vh] w-full max-w-2xl flex-col overflow-hidden rounded-t-2xl border border-zinc-800 bg-zinc-900 sm:rounded-2xl">
        {/* Header */}
        <div className="flex items-center justify-between border-b border-zinc-800 px-5 py-4 sm:px-6">
          <div className="flex items-center gap-2.5">
            {activeTab === 'privacidad' ? (
              <ShieldCheck className="h-5 w-5 text-emerald-400" />
            ) : (
              <FileText className="h-5 w-5 text-emerald-400" />
            )}
            <h2
              id="legal-modal-title"
              className="font-display text-xl font-bold tracking-wide text-zinc-100 sm:text-2xl"
            >
              Información Legal · {brand}
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar información legal"
            className="flex h-10 w-10 items-center justify-center rounded-lg text-zinc-400 transition-colors hover:bg-zinc-800 hover:text-zinc-100"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        {/* Tabs */}
        <div
          role="tablist"
          aria-label="Secciones legales"
          className="grid grid-cols-2 gap-2 border-b border-zinc-800 bg-zinc-950/60 px-5 py-2.5 sm:px-6"
        >
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'privacidad'}
            onClick={() => setActiveTab('privacidad')}
            className={`min-h-[40px] rounded-lg px-3 text-xs font-semibold transition-colors ${
              activeTab === 'privacidad'
                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40'
                : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
            }`}
          >
            Política de Privacidad
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={activeTab === 'terminos'}
            onClick={() => setActiveTab('terminos')}
            className={`min-h-[40px] rounded-lg px-3 text-xs font-semibold transition-colors ${
              activeTab === 'terminos'
                ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/40'
                : 'text-zinc-400 hover:text-zinc-200 border border-transparent'
            }`}
          >
            Términos de Uso
          </button>
        </div>

        {/* Scrollable Content */}
        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-5 text-xs leading-relaxed text-zinc-300 sm:px-6 sm:text-sm">
          {activeTab === 'privacidad' ? (
            <div className="space-y-4">
              <p className="text-zinc-400">
                En cumplimiento de la <strong className="text-zinc-100">Ley N° 25.326 de Protección de Datos Personales</strong> de la República Argentina y su normativa complementaria, <strong className="text-zinc-100">{brand}</strong> informa cómo recopila, almacena y resguarda los datos de sus socios.
              </p>

              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold text-zinc-100">
                  1. Datos tratados y finalidad exclusiva
                </h3>
                <p>
                  Los datos recopilados —nombre completo, número de teléfono WhatsApp, fotografía de identificación en puerta, fotografía de apto o ficha médica firmada, historial de pagos de cuotas y registros de ingreso al establecimiento— se utilizan exclusivamente para la gestión administrativa de membresías, la verificación visual de identidad en el control de acceso y las comunicaciones operativas o de reactivación del servicio.
                </p>
              </section>

              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold text-zinc-100">
                  2. Resguardo de datos sensibles e imágenes
                </h3>
                <p>
                  Las fichas médicas y fotografías de socios constituyen información reservada y se almacenan en repositorios privados con acceso restringido al personal autorizado mediante enlaces temporales firmados, sin cesión ni comercialización a terceros.
                </p>
              </section>

              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold text-zinc-100">
                  3. Derechos de acceso, rectificación y supresión
                </h3>
                <p>
                  Como titular de los datos personales, podés ejercer en cualquier momento y en forma gratuita tus derechos de <strong className="text-zinc-100">acceso, rectificación, actualización y supresión</strong> (incluyendo la eliminación de tu foto de perfil o ficha médica) solicitándolo personalmente en la recepción de {brand} o por los canales de contacto habituales del gimnasio.
                </p>
              </section>

              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold text-zinc-100">
                  4. Comunicaciones por WhatsApp y derecho de baja (Art. 27 Ley N° 25.326)
                </h3>
                <p>
                  De conformidad con el <strong className="text-zinc-100">Artículo 27 de la Ley N° 25.326</strong>, el envío eventual de invitaciones o promociones de reactivación por WhatsApp cuenta con mecanismo de <strong className="text-zinc-100">baja inmediata (opt-out)</strong>: podés solicitar en cualquier momento dejar de recibir comunicaciones promocionales respondiendo por WhatsApp o pidiéndolo en recepción, quedando excluido de futuras campañas sin afectar tu condición ni historial de socio.
                </p>
              </section>

              <div className="rounded-xl border border-zinc-800 bg-zinc-950 p-3.5 text-xs text-zinc-400">
                <p className="font-semibold text-zinc-200">
                  Órgano de Control — Ley N° 25.326 (República Argentina)
                </p>
                <p className="mt-1">
                  La <strong className="text-zinc-200">Agencia de Acceso a la Información Pública (AAIP)</strong>, en su carácter de Órgano de Control de la Ley N° 25.326, tiene la atribución de atender las denuncias y reclamos que interpongan quienes resulten afectados en sus derechos por incumplimiento de las normas vigentes en materia de protección de datos personales.
                </p>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold text-zinc-100">
                  1. Carnet Digital QR personal e intransferible
                </h3>
                <p>
                  El Carnet Digital y el código QR asignado a cada socio son de uso estrictamente <strong className="text-zinc-100">personal e intransferible</strong>. Ante intentos de uso compartido o re-escaneo en la misma jornada, el personal de recepción verificará la identidad del titular mediante su fotografía registrada y podrá bloquear o revisar el ingreso.
                </p>
              </section>

              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold text-zinc-100">
                  2. Responsabilidad sobre datos y certificados médicos
                </h3>
                <p>
                  El socio se compromete a brindar información veraz y mantener vigente su apto físico y deslinde firmado conforme a la normativa aplicable. <strong className="text-zinc-100">{brand}</strong> es responsable de la carga, validación operativa y custodia confidencial de los datos y certificados médicos presentados en el establecimiento.
                </p>
              </section>

              <section className="space-y-1.5">
                <h3 className="text-sm font-semibold text-zinc-100">
                  3. Disponibilidad operativa del servicio
                </h3>
                <p>
                  La aplicación y el carnet digital operan bajo criterios de alta disponibilidad para el control diario de acceso y caja. En caso de interrupciones temporales de conectividad o tareas de mantenimiento técnico, la recepción cuenta con búsqueda manual por padrón y respaldo operativo para no impedir el ingreso de socios con cuota al día.
                </p>
              </section>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex items-center justify-end border-t border-zinc-800 px-5 py-3.5 sm:px-6">
          <button
            type="button"
            onClick={onClose}
            className="min-h-[40px] rounded-lg bg-zinc-800 px-4 text-xs font-semibold text-zinc-100 transition-colors hover:bg-zinc-700"
          >
            Entendido
          </button>
        </div>
      </div>
    </div>
  );
};
