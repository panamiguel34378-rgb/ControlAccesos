import React, { useMemo, useState } from 'react';
import {
  BellOff,
  Check,
  Clock,
  Loader2,
  MessageCircle,
  Search,
  Sparkles,
  UserCheck,
} from 'lucide-react';
import {
  countCampaignSocios,
  filterSociosParaCampana,
} from '../services/gymRepository';
import { Acceso, Socio } from '../types/gym';
import { buildWhatsAppUrl, formatDateAR } from '../utils/dates';

interface CampaignsViewProps {
  socios: Socio[];
  accesos?: Acceso[];
  gymName?: string;
  onOptOutPromo?: (socio: Socio) => Promise<void>;
}

type InactivityThreshold = 15 | 30;

export const CampaignsView: React.FC<CampaignsViewProps> = ({
  socios,
  gymName = 'Nitrix',
  onOptOutPromo,
}) => {
  const [minDaysOverdue, setMinDaysOverdue] = useState<InactivityThreshold>(15);
  const [searchQuery, setSearchQuery] = useState('');
  const [promoText, setPromoText] = useState('bonificación especial de regreso esta semana');
  const [msgTemplate, setMsgTemplate] = useState(
    `¡Hola {nombre}! Te extrañamos en ${gymName}. Volvé esta semana con {promo} y retomá tu entrenamiento. ¡Escribinos y te reactivamos el pase!`
  );
  const [sentIds, setSentIds] = useState<Record<string, boolean>>({});
  const [optingOutId, setOptingOutId] = useState<string | null>(null);
  const [optOutError, setOptOutError] = useState<string | null>(null);

  const inactiveList = useMemo(
    () => filterSociosParaCampana(socios, minDaysOverdue, searchQuery),
    [socios, minDaysOverdue, searchQuery]
  );

  const counts = useMemo(() => countCampaignSocios(socios), [socios]);

  const renderMessageForSocio = (socio: Socio, dias: number): string => {
    const firstName = socio.nombre.split(' ')[0] || socio.nombre;
    return msgTemplate
      .replace(/\{nombre\}/g, firstName)
      .replace(/\{dias\}/g, String(dias))
      .replace(/\{vencimiento\}/g, formatDateAR(socio.fecha_vencimiento))
      .replace(/\{promo\}/g, promoText.trim() || 'beneficio especial de reactivación');
  };

  const handleOptOut = async (socio: Socio) => {
    if (!onOptOutPromo || optingOutId) return;
    setOptOutError(null);
    setOptingOutId(socio.id);
    try {
      await onOptOutPromo(socio);
    } catch (err) {
      setOptOutError(
        err instanceof Error
          ? err.message
          : 'No se pudo dar de baja de promociones.'
      );
    } finally {
      setOptingOutId(null);
    }
  };

  return (
    <div className="space-y-6">
      <section className="rounded-xl border border-zinc-800 bg-zinc-900 p-5 sm:p-6">
        <div className="flex flex-col gap-4 border-b border-zinc-800 pb-5 md:flex-row md:items-center md:justify-between">
          <div>
            <div className="flex items-center gap-2">
              <UserCheck className="h-5 w-5 text-emerald-400" />
              <h2 className="font-display text-2xl font-bold text-zinc-100">
                Reactivación de Socios Inactivos
              </h2>
            </div>
            <p className="mt-1 text-xs text-zinc-400">
              Campaña privada por WhatsApp en 1 clic · Variables: {'{nombre}'}, {'{dias}'}, {'{vencimiento}'}, {'{promo}'}
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Antigüedad de inactividad"
            className="flex items-center gap-1 rounded-lg border border-zinc-800 bg-zinc-950 p-1 self-start"
          >
            <button
              type="button"
              role="tab"
              aria-selected={minDaysOverdue === 15}
              onClick={() => setMinDaysOverdue(15)}
              className={`min-h-[38px] rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                minDaysOverdue === 15
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Inactivos &gt;15 días ({counts.over15})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={minDaysOverdue === 30}
              onClick={() => setMinDaysOverdue(30)}
              className={`min-h-[38px] rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                minDaysOverdue === 30
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Inactivos &gt;30 días ({counts.over30})
            </button>
          </div>
        </div>

        {/* Promo & Editable Template */}
        <div className="mt-5 grid grid-cols-1 gap-4 lg:grid-cols-12">
          <div className="rounded-xl border border-emerald-500/30 bg-zinc-950 p-4 lg:col-span-5">
            <label
              htmlFor="reactivation-promo"
              className="flex items-center gap-2 text-xs font-semibold text-emerald-400"
            >
              <Sparkles className="h-4 w-4" />
              <span>Promoción de Reactivación ({'{promo}'})</span>
            </label>
            <input
              id="reactivation-promo"
              type="text"
              value={promoText}
              onChange={(e) => setPromoText(e.target.value)}
              placeholder="Ej. 20% off en tu cuota de regreso"
              className="mt-2 min-h-[44px] w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500 focus:outline-none"
            />
          </div>

          <div className="lg:col-span-7">
            <label htmlFor="campaign-template" className="block text-xs font-medium text-zinc-300">
              Mensaje de WhatsApp editable
            </label>
            <textarea
              id="campaign-template"
              rows={3}
              value={msgTemplate}
              onChange={(e) => setMsgTemplate(e.target.value)}
              className="mt-1.5 w-full rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-sm leading-relaxed text-zinc-100 focus:border-emerald-500 focus:outline-none"
            />
          </div>
        </div>

        {/* Search inactive audience */}
        <div className="mt-5 flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800 pb-4">
          <div className="relative flex-1 min-w-[220px]">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Filtrar ex-socios por nombre o teléfono..."
              aria-label="Filtrar socios inactivos"
              className="min-h-[44px] w-full rounded-lg border border-zinc-800 bg-zinc-950 pl-9 pr-3 text-sm text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-500 focus:outline-none"
            />
          </div>
          <div className="flex flex-wrap items-center gap-3 font-mono text-xs text-zinc-400 tabular-nums">
            <span>{inactiveList.length} socios para reactivar</span>
            {counts.excludedCount > 0 && (
              <span className="text-zinc-500">
                · {counts.excludedCount} excluidos (opt-out)
              </span>
            )}
          </div>
        </div>

        {optOutError && (
          <p role="alert" className="mt-3 text-xs text-red-400">
            {optOutError}
          </p>
        )}

        {/* Audience List */}
        <div className="divide-y divide-zinc-800/80">
          {inactiveList.length === 0 ? (
            <div className="py-10 text-center text-sm text-zinc-400">
              No hay socios inactivos habilitados para promociones con más de {minDaysOverdue} días de vencimiento.
            </div>
          ) : (
            inactiveList.slice(0, 60).map(({ socio, dias }) => {
              const previewMsg = renderMessageForSocio(socio, dias);
              const waLink = buildWhatsAppUrl(socio.telefono, previewMsg);
              const isSent = Boolean(sentIds[socio.id]);
              const isOptingOut = optingOutId === socio.id;

              return (
                <div
                  key={socio.id}
                  className="flex flex-col gap-3 py-4 sm:flex-row sm:items-center sm:justify-between"
                >
                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-x-2.5 gap-y-1">
                      <span className="font-semibold text-zinc-100">{socio.nombre}</span>
                      <span aria-hidden="true" className="text-zinc-600">·</span>
                      <span className="font-mono text-xs text-zinc-400 tabular-nums">
                        {socio.telefono}
                      </span>
                      <span aria-hidden="true" className="text-zinc-600">·</span>
                      <span className="inline-flex items-center gap-1 text-xs font-medium text-red-400 tabular-nums">
                        <Clock className="h-3 w-3" />
                        Inactivo hace {dias} {dias === 1 ? 'día' : 'días'}
                      </span>
                    </div>
                    <p className="mt-1 truncate text-xs text-zinc-500">{previewMsg}</p>
                  </div>

                  <div className="flex flex-wrap items-center gap-2 shrink-0">
                    {onOptOutPromo && (
                      <button
                        type="button"
                        disabled={isOptingOut}
                        onClick={() => handleOptOut(socio)}
                        title="Excluir de campañas de WhatsApp sin borrar al socio (Ley 25.326)"
                        className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-950 px-3 text-xs font-medium text-zinc-400 transition-colors hover:border-red-500/40 hover:text-red-300 disabled:opacity-60 whitespace-nowrap"
                      >
                        {isOptingOut ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <BellOff className="h-3.5 w-3.5" />
                        )}
                        <span>Dar de baja de promos</span>
                      </button>
                    )}

                    <a
                      href={waLink}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={() =>
                        setSentIds((prev) => ({ ...prev, [socio.id]: true }))
                      }
                      className={`inline-flex min-h-[44px] items-center justify-center gap-2 rounded-lg px-4 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 ${
                        isSent
                          ? 'border border-zinc-700 bg-zinc-950 text-zinc-300'
                          : 'bg-emerald-500 text-zinc-950 hover:bg-emerald-400'
                      }`}
                    >
                      {isSent ? (
                        <>
                          <Check className="h-4 w-4 text-emerald-400" />
                          <span>Enviado · Reenviar</span>
                        </>
                      ) : (
                        <>
                          <MessageCircle className="h-4 w-4" />
                          <span>Enviar WhatsApp</span>
                        </>
                      )}
                    </a>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </section>
    </div>
  );
};
