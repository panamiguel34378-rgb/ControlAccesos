import React, { useMemo, useState } from 'react';
import {
  Activity,
  BarChart3,
  Check,
  Clock,
  MessageCircle,
  Sparkles,
  Users,
} from 'lucide-react';
import { Acceso, Socio } from '../types/gym';
import {
  buildWhatsAppUrl,
  diffDaysFromToday,
  formatDateAR,
  getTodayISO,
  isSameLocalDay,
  toLocalISODate,
} from '../utils/dates';

interface CampaignsViewProps {
  socios: Socio[];
  accesos: Acceso[];
}

type CampaignSegment = 'preventivo' | 'cobranza' | 'winback';

export const CampaignsView: React.FC<CampaignsViewProps> = ({ socios, accesos }) => {
  const [segment, setSegment] = useState<CampaignSegment>('preventivo');
  const [promoText, setPromoText] = useState('2x1 volviendo con un amigo esta semana');

  const [msgPreventivo, setMsgPreventivo] = useState(
    '¡Hola {nombre}! Te recordamos que tu pase en Forza Gym vence en {dias} día(s) ({vencimiento}). Pasá por recepción o escribinos para renovar y seguir entrenando sin cortar tu rutina.'
  );
  const [msgCobranza, setMsgCobranza] = useState(
    '¡Hola {nombre}! Vimos que tu cuota en Forza Gym venció hace {dias} día(s). ¿Querés que te activemos el pase hoy para volver a entrenar?'
  );
  const [msgWinback, setMsgWinback] = useState(
    '¡Hola {nombre}! Te extrañamos en Forza Gym. Esta semana tenemos una promo exclusiva para vos: {promo}. ¡Escribinos y retomá hoy!'
  );

  const [sentIds, setSentIds] = useState<Record<string, boolean>>({});

  const segments = useMemo(() => {
    const preventivo: Array<{ socio: Socio; dias: number }> = [];
    const cobranza: Array<{ socio: Socio; dias: number }> = [];
    const winback: Array<{ socio: Socio; dias: number }> = [];

    for (const socio of socios) {
      const dias = diffDaysFromToday(socio.fecha_vencimiento);
      if (dias >= 1 && dias <= 3) {
        preventivo.push({ socio, dias });
      } else if (dias <= -1 && dias >= -15) {
        cobranza.push({ socio, dias: Math.abs(dias) });
      } else if (dias < -30) {
        winback.push({ socio, dias: Math.abs(dias) });
      }
    }

    preventivo.sort((a, b) => a.dias - b.dias);
    cobranza.sort((a, b) => a.dias - b.dias);
    winback.sort((a, b) => a.dias - b.dias);

    return { preventivo, cobranza, winback };
  }, [socios]);

  const activeList = segments[segment];

  const activeTemplate =
    segment === 'preventivo'
      ? msgPreventivo
      : segment === 'cobranza'
      ? msgCobranza
      : msgWinback;

  const setActiveTemplate = (val: string) => {
    if (segment === 'preventivo') setMsgPreventivo(val);
    else if (segment === 'cobranza') setMsgCobranza(val);
    else setMsgWinback(val);
  };

  const renderMessageForSocio = (socio: Socio, dias: number): string => {
    const firstName = socio.nombre.split(' ')[0] || socio.nombre;
    return activeTemplate
      .replace(/\{nombre\}/g, firstName)
      .replace(/\{dias\}/g, String(dias))
      .replace(/\{vencimiento\}/g, formatDateAR(socio.fecha_vencimiento))
      .replace(/\{promo\}/g, promoText.trim() || 'beneficio especial de reactivación');
  };

  // Operational Metrics & Peak Hours
  const metrics = useMemo(() => {
    const today = getTodayISO();
    const validAccesos = accesos.filter((a) => a.permitido);
    let todayCount = 0;
    const daysSet = new Set<string>();
    const hourCounts = new Map<number, number>();

    for (let h = 6; h <= 22; h++) {
      hourCounts.set(h, 0);
    }

    for (const acc of validAccesos) {
      if (isSameLocalDay(acc.fecha_acceso, today)) {
        todayCount++;
      }
      const d = new Date(acc.fecha_acceso);
      daysSet.add(toLocalISODate(d));
      const hour = d.getHours();
      if (hour >= 6 && hour <= 22) {
        hourCounts.set(hour, (hourCounts.get(hour) || 0) + 1);
      }
    }

    const totalDays = Math.max(1, daysSet.size);
    const avgDaily = Math.round(validAccesos.length / totalDays);

    const hoursData = Array.from(hourCounts.entries()).map(([hour, count]) => ({
      hour,
      label: `${String(hour).padStart(2, '0')}h`,
      count,
    }));

    const maxCount = Math.max(1, ...hoursData.map((h) => h.count));
    const peakHour = hoursData.reduce(
      (best, curr) => (curr.count > best.count ? curr : best),
      hoursData[0]
    );

    return {
      todayCount,
      avgDaily,
      hoursData,
      maxCount,
      peakHour,
    };
  }, [accesos]);

  return (
    <div className="space-y-6">
      {/* Operational Metrics & Peak Hours Bar Chart */}
      <section className="grid grid-cols-1 gap-4 lg:grid-cols-12">
        <div className="grid grid-cols-2 gap-4 lg:col-span-4 lg:grid-cols-1">
          <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-400">Ingresos de Hoy</span>
              <Activity className="h-4 w-4 text-emerald-400" />
            </div>
            <p className="mt-2 font-mono text-3xl font-bold text-zinc-100 tabular-nums">
              {metrics.todayCount}
            </p>
            <p className="mt-1 text-xs text-zinc-500">Accesos habilitados hoy</p>
          </div>

          <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-5">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-zinc-400">Promedio Diario</span>
              <Users className="h-4 w-4 text-emerald-400" />
            </div>
            <p className="mt-2 font-mono text-3xl font-bold text-zinc-100 tabular-nums">
              {metrics.avgDaily}
            </p>
            <p className="mt-1 text-xs text-zinc-500">
              Hora pico: <strong className="font-mono text-zinc-300 tabular-nums">{metrics.peakHour.label}</strong>
            </p>
          </div>
        </div>

        <div className="rounded-xl border border-zinc-800 bg-zinc-900 p-5 lg:col-span-8">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <BarChart3 className="h-4 w-4 text-emerald-400" />
              <h2 className="font-display text-xl font-bold text-zinc-100">
                Horarios Pico de Ingreso
              </h2>
            </div>
            <span className="text-xs text-zinc-400 tabular-nums">
              Franja 06:00 a 22:00 · Pico {metrics.peakHour.label} ({metrics.peakHour.count})
            </span>
          </div>

          <div
            className="mt-5 flex h-44 items-end gap-1.5 sm:gap-2"
            role="img"
            aria-label="Gráfico de barras con ingresos agrupados por hora"
          >
            {metrics.hoursData.map((bar) => {
              const heightPct = Math.max(6, Math.round((bar.count / metrics.maxCount) * 100));
              const isPeak = bar.hour === metrics.peakHour.hour && bar.count > 0;
              return (
                <div
                  key={bar.hour}
                  className="group flex h-full flex-1 flex-col items-center justify-end gap-1.5"
                >
                  <span className="font-mono text-[10px] text-zinc-400 opacity-0 transition-opacity group-hover:opacity-100 tabular-nums sm:opacity-100">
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
      </section>

      {/* Private WhatsApp Campaigns */}
      <section className="rounded-xl border border-zinc-800 bg-zinc-900 p-5 sm:p-6">
        <div className="flex flex-col gap-4 border-b border-zinc-800 pb-5 md:flex-row md:items-center md:justify-between">
          <div>
            <h2 className="font-display text-2xl font-bold text-zinc-100">
              Campañas Privadas por WhatsApp
            </h2>
            <p className="mt-0.5 text-xs text-zinc-400">
              Mensajes personalizados en 1 clic · Variables disponibles: {'{nombre}'}, {'{dias}'}, {'{vencimiento}'}
            </p>
          </div>

          <div
            role="tablist"
            aria-label="Segmentos de campaña"
            className="flex items-center gap-1 overflow-x-auto rounded-lg border border-zinc-800 bg-zinc-950 p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={segment === 'preventivo'}
              onClick={() => setSegment('preventivo')}
              className={`min-h-[38px] rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                segment === 'preventivo'
                  ? 'bg-amber-500/20 text-amber-300'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Preventivo 1–3d ({segments.preventivo.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={segment === 'cobranza'}
              onClick={() => setSegment('cobranza')}
              className={`min-h-[38px] rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                segment === 'cobranza'
                  ? 'bg-red-500/20 text-red-300'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Cobranza 1–15d ({segments.cobranza.length})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={segment === 'winback'}
              onClick={() => setSegment('winback')}
              className={`min-h-[38px] rounded-md px-3 py-1.5 text-xs font-semibold transition-colors whitespace-nowrap shrink-0 tabular-nums ${
                segment === 'winback'
                  ? 'bg-emerald-500/20 text-emerald-300'
                  : 'text-zinc-400 hover:text-zinc-200'
              }`}
            >
              Win-back &gt;30d ({segments.winback.length})
            </button>
          </div>
        </div>

        {/* Promo Field exclusively for Win-back */}
        {segment === 'winback' && (
          <div className="mt-5 rounded-xl border border-emerald-500/30 bg-zinc-950 p-4">
            <label
              htmlFor="winback-promo"
              className="flex items-center gap-2 text-xs font-semibold text-emerald-400"
            >
              <Sparkles className="h-4 w-4" />
              <span>Promoción de Reactivación (se inserta en {'{promo}'})</span>
            </label>
            <input
              id="winback-promo"
              type="text"
              value={promoText}
              onChange={(e) => setPromoText(e.target.value)}
              placeholder="Ej. 2x1 volviendo con un amigo esta semana"
              className="mt-2 min-h-[44px] w-full rounded-lg border border-zinc-800 bg-zinc-900 px-3 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500 focus:outline-none"
            />
          </div>
        )}

        {/* Editable Message Template */}
        <div className="mt-5">
          <label htmlFor="campaign-template" className="block text-xs font-medium text-zinc-300">
            Mensaje prearmado editable
          </label>
          <textarea
            id="campaign-template"
            rows={3}
            value={activeTemplate}
            onChange={(e) => setActiveTemplate(e.target.value)}
            className="mt-1.5 w-full rounded-lg border border-zinc-800 bg-zinc-950 p-3 text-sm leading-relaxed text-zinc-100 focus:border-emerald-500 focus:outline-none"
          />
        </div>

        {/* Segment Audience List */}
        <div className="mt-5 divide-y divide-zinc-800/80">
          {activeList.length === 0 ? (
            <div className="py-10 text-center text-sm text-zinc-400">
              No hay socios en este segmento en este momento.
            </div>
          ) : (
            activeList.slice(0, 50).map(({ socio, dias }) => {
              const previewMsg = renderMessageForSocio(socio, dias);
              const waLink = buildWhatsAppUrl(socio.telefono, previewMsg);
              const isSent = Boolean(sentIds[socio.id]);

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
                      <span
                        className={`inline-flex items-center gap-1 text-xs font-medium tabular-nums ${
                          segment === 'preventivo'
                            ? 'text-amber-400'
                            : 'text-red-400'
                        }`}
                      >
                        <Clock className="h-3 w-3" />
                        {segment === 'preventivo'
                          ? `Vence en ${dias} ${dias === 1 ? 'día' : 'días'}`
                          : `Vencido hace ${dias} ${dias === 1 ? 'día' : 'días'}`}
                      </span>
                    </div>
                    <p className="mt-1 truncate text-xs text-zinc-500">{previewMsg}</p>
                  </div>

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
              );
            })
          )}
        </div>
      </section>
    </div>
  );
};
