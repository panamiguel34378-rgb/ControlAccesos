// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Acceso, Socio } from '../../types/gym';
import { addDaysISO, getTodayISO } from '../../utils/dates';

const supabaseMockState: {
  isSupabaseConfigured: boolean;
  supabase: Record<string, unknown> | null;
} = {
  isSupabaseConfigured: false,
  supabase: null,
};

vi.mock('../supabaseClient', () => ({
  get isSupabaseConfigured() {
    return supabaseMockState.isSupabaseConfigured;
  },
  get supabase() {
    return supabaseMockState.supabase;
  },
}));

describe('gymRepository — reglas de negocio, control de acceso y resiliencia', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.useRealTimers();
    window.localStorage.clear();
    window.sessionStorage.clear();
    supabaseMockState.isSupabaseConfigured = false;
    supabaseMockState.supabase = null;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  describe('1. Altas, Migraciones y Renovaciones', () => {
    it('en modo "Solo alta / migración" no registra pago en caja y respeta la fecha_vencimiento editada', async () => {
      const repo = await import('../gymRepository');
      const localCache = await import('../localCache');

      const beforeDashboard = await repo.fetchGymDashboardData();
      const initialPagosCount = beforeDashboard.pagos.length;

      const customVencimiento = addDaysISO(getTodayISO(), 45);
      const { socio, pago } = await repo.createSocioWithPayment({
        nombre: 'Valeria   Dominguez',
        telefono: '+54 9 11 4455-6677',
        monto: 31000,
        metodo: 'Efectivo',
        fechaVencimiento: customVencimiento,
        registrarPagoHoy: false,
      });

      expect(pago).toBeNull();
      expect(socio.nombre).toBe('Valeria Dominguez');
      expect(socio.telefono).toBe('5491144556677');
      expect(socio.fecha_vencimiento).toBe(customVencimiento);

      const afterDashboard = await repo.fetchGymDashboardData();
      expect(afterDashboard.pagos).toHaveLength(initialPagosCount);
      expect(localCache.loadCachedPagos()).toHaveLength(initialPagosCount);
    });

    it('al cobrar alta o renovar respeta fecha editada, rechaza montos negativos y permite monto >= 0', async () => {
      const repo = await import('../gymRepository');

      const altaDate = addDaysISO(getTodayISO(), 15);
      const { socio, pago } = await repo.createSocioWithPayment({
        nombre: 'Mateo Silva',
        telefono: '5491133445566',
        monto: 29500,
        metodo: 'Transferencia',
        fechaVencimiento: altaDate,
        registrarPagoHoy: true,
      });

      expect(pago).not.toBeNull();
      expect(pago?.monto).toBe(29500);
      expect(pago?.metodo).toBe('Transferencia');
      expect(socio.fecha_vencimiento).toBe(altaDate);

      await expect(
        repo.renewSocioMembership({
          socio,
          monto: -100,
          metodo: 'Efectivo',
          fechaVencimiento: addDaysISO(getTodayISO(), 45),
        })
      ).rejects.toThrow('mayor o igual a 0');

      const customRenewDate = addDaysISO(getTodayISO(), 60);
      const renewed = await repo.renewSocioMembership({
        socio,
        monto: 0, // beca / bonificación 100% válida (>= 0)
        metodo: 'Efectivo',
        fechaVencimiento: customRenewDate,
      });

      expect(renewed.socio.fecha_vencimiento).toBe(customRenewDate);
      expect(renewed.pago.monto).toBe(0);
      expect(renewed.pago.metodo).toBe('Efectivo');
    });

    it('bloquea la duplicación por doble clic rápido al renovar o dar de alta en Supabase', async () => {
      let insertPagosCalls = 0;
      let updateSociosCalls = 0;

      const socioBase: Socio = {
        id: 'soc-double-1',
        nombre: 'Carla Méndez',
        telefono: '5491199887766',
        fecha_vencimiento: getTodayISO(),
        qr_token: 'tok-carla-1',
        created_at: '2026-11-01T10:00:00.000Z',
      };

      const targetRenewDate = addDaysISO(getTodayISO(), 30);

      supabaseMockState.isSupabaseConfigured = true;
      supabaseMockState.supabase = {
        from: (table: string) => {
          if (table === 'socios') {
            return {
              update: () => ({
                eq: () => ({
                  select: () => ({
                    single: () => {
                      updateSociosCalls++;
                      return new Promise((resolve) =>
                        setTimeout(
                          () =>
                            resolve({
                              data: { ...socioBase, fecha_vencimiento: targetRenewDate },
                              error: null,
                            }),
                          25
                        )
                      );
                    },
                  }),
                }),
              }),
            };
          }
          if (table === 'pagos') {
            return {
              insert: (payload: Record<string, unknown>) => ({
                select: () => ({
                  single: async () => {
                    insertPagosCalls++;
                    return {
                      data: {
                        id: `pago-${insertPagosCalls}`,
                        ...payload,
                      },
                      error: null,
                    };
                  },
                }),
              }),
            };
          }
          return {};
        },
      };

      const repo = await import('../gymRepository');

      const [r1, r2] = await Promise.allSettled([
        repo.renewSocioMembership({
          socio: socioBase,
          monto: 31000,
          metodo: 'Efectivo',
          fechaVencimiento: targetRenewDate,
        }),
        repo.renewSocioMembership({
          socio: socioBase,
          monto: 31000,
          metodo: 'Efectivo',
          fechaVencimiento: targetRenewDate,
        }),
      ]);

      expect(r1.status).toBe('fulfilled');
      expect(r2.status).toBe('rejected');
      if (r2.status === 'rejected') {
        expect(String(r2.reason?.message || r2.reason)).toContain('en curso');
      }
      expect(updateSociosCalls).toBe(1);
      expect(insertPagosCalls).toBe(1);
    });

    it('revierte fecha_vencimiento si falla el cobro de renovación en Supabase', async () => {
      const revertedUpdates: Array<Record<string, unknown>> = [];
      const oldDate = '2026-11-20';
      const newDate = addDaysISO(getTodayISO(), 30);

      const socioBase: Socio = {
        id: 'soc-revert-1',
        nombre: 'Diego Torres',
        telefono: '5491122334455',
        fecha_vencimiento: oldDate,
        qr_token: 'tok-diego-1',
        created_at: '2026-10-01T10:00:00.000Z',
      };

      supabaseMockState.isSupabaseConfigured = true;
      supabaseMockState.supabase = {
        from: (table: string) => {
          if (table === 'socios') {
            return {
              update: (patch: Record<string, unknown>) => {
                revertedUpdates.push(patch);
                return {
                  eq: () => ({
                    select: () => ({
                      single: async () => ({
                        data: { ...socioBase, ...patch },
                        error: null,
                      }),
                    }),
                    then: (cb: (v: { error: null }) => void) => cb({ error: null }),
                  }),
                };
              },
            };
          }
          if (table === 'pagos') {
            return {
              insert: () => ({
                select: () => ({
                  single: async () => ({
                    data: null,
                    error: { message: 'Fallo simulado de pagos' },
                  }),
                }),
              }),
            };
          }
          return {};
        },
      };

      const repo = await import('../gymRepository');

      await expect(
        repo.renewSocioMembership({
          socio: socioBase,
          monto: 31000,
          metodo: 'Transferencia',
          fechaVencimiento: newDate,
        })
      ).rejects.toThrow('Fallo simulado de pagos');

      expect(revertedUpdates).toEqual([
        { fecha_vencimiento: newDate },
        { fecha_vencimiento: oldDate },
      ]);
    });
  });

  describe('2. Control de Acceso, Re-escaneo del Día y Búsqueda Manual', () => {
    it('detecta re-escaneo en el mismo día ("Carnet ya utilizado hoy") y solo cuenta ingresos permitidos', async () => {
      const repo = await import('../gymRepository');
      const today = getTodayISO();

      const { socio } = await repo.createSocioWithPayment({
        nombre: 'Lucía Fernández',
        telefono: '5491177665544',
        monto: 31000,
        metodo: 'Efectivo',
        fechaVencimiento: addDaysISO(today, 20),
        registrarPagoHoy: true,
      });

      const socios = [socio];
      const accesos: Acceso[] = [];

      // First scan today -> granted
      const firstScan = await repo.evaluateTotemScan(socio.qr_token, socios, accesos);
      expect(firstScan.kind).toBe('granted');
      expect(firstScan.permitido).toBe(true);
      expect(firstScan.acceso).toBeDefined();
      accesos.unshift(firstScan.acceso!);

      expect(repo.countIngresosHoy(accesos, today)).toBe(1);

      // Second scan same day -> rescan_warning, no automatic entry logged yet
      const secondScan = await repo.evaluateTotemScan(socio.qr_token, socios, accesos);
      expect(secondScan.kind).toBe('rescan_warning');
      expect(secondScan.permitido).toBe(false);
      expect(secondScan.motivo).toContain('Carnet ya utilizado hoy');
      expect(secondScan.previousEntriesToday).toBe(1);
      expect(secondScan.previousEntryTime).toMatch(/^\d{2}:\d{2}$/);
      expect(secondScan.acceso).toBeUndefined();

      // Operator blocks second entry -> count remains 1
      const blocked = await repo.commitRescanDecision({ socio, allow: false });
      accesos.unshift(blocked);
      expect(blocked.permitido).toBe(false);
      expect(repo.countIngresosHoy(accesos, today)).toBe(1);

      // Operator explicitly allows a re-entry -> count becomes 2 (entries only, no exits)
      const allowed = await repo.commitRescanDecision({ socio, allow: true });
      accesos.unshift(allowed);
      expect(allowed.permitido).toBe(true);
      expect(repo.countIngresosHoy(accesos, today)).toBe(2);
    });

    it('rechaza tokens vacíos/inválidos y niega acceso si la cuota está vencida', async () => {
      const repo = await import('../gymRepository');
      const expiredSocio: Socio = {
        id: 'soc-exp-1',
        nombre: 'Martín Vencido',
        telefono: '5491100001111',
        fecha_vencimiento: addDaysISO(getTodayISO(), -4),
        qr_token: 'tok-vencido-01',
        created_at: '2026-10-01T10:00:00.000Z',
      };

      const emptyRes = await repo.evaluateTotemScan('   ', [expiredSocio], []);
      expect(emptyRes.kind).toBe('invalid_token');

      const expiredRes = await repo.evaluateTotemScan(
        `https://nitrix.app/carnet/${expiredSocio.qr_token}`,
        [expiredSocio],
        []
      );
      expect(expiredRes.kind).toBe('denied');
      expect(expiredRes.permitido).toBe(false);
      expect(expiredRes.motivo).toContain('Cuota vencida');
    });

    it('evita tratar búsquedas manuales con múltiples coincidencias como token QR inválido', async () => {
      const repo = await import('../gymRepository');

      const socios: Socio[] = [
        {
          id: 's1',
          nombre: 'Juan Pérez',
          telefono: '5491111112222',
          fecha_vencimiento: addDaysISO(getTodayISO(), 10),
          qr_token: 'tok-juan-perez-1',
          created_at: '2026-11-01T10:00:00.000Z',
        },
        {
          id: 's2',
          nombre: 'Juan Gómez',
          telefono: '5491133334444',
          fecha_vencimiento: addDaysISO(getTodayISO(), 15),
          qr_token: 'tok-juan-gomez-2',
          created_at: '2026-11-01T10:00:00.000Z',
        },
        {
          id: 's3',
          nombre: 'Ana Laura',
          telefono: '5491155556666',
          fecha_vencimiento: addDaysISO(getTodayISO(), 20),
          qr_token: 'tok-ana-laura-3',
          created_at: '2026-11-01T10:00:00.000Z',
        },
      ];

      // Multiple matches ("Juan") must return 'ambiguous', NOT 'token_lookup'
      const multi = repo.resolveManualAccessInput('Juan', socios);
      expect(multi.kind).toBe('ambiguous');
      if (multi.kind === 'ambiguous') {
        expect(multi.matches).toHaveLength(2);
      }

      // Single match ("Ana") resolves directly to that member's token
      const single = repo.resolveManualAccessInput('Ana', socios);
      expect(single.kind).toBe('single_match');
      if (single.kind === 'single_match') {
        expect(single.token).toBe('tok-ana-laura-3');
      }

      // Short unknown word ("Pedro") should return 'no_match' instead of creating a bogus QR log
      const unknownWord = repo.resolveManualAccessInput('Pedro', socios);
      expect(unknownWord.kind).toBe('no_match');

      // Pasted /carnet/:token URL resolves to token_lookup
      const pastedUrl = repo.resolveManualAccessInput(
        'https://nitrix.app/carnet/tok-externo-9999',
        socios
      );
      expect(pastedUrl).toEqual({
        kind: 'token_lookup',
        token: 'tok-externo-9999',
      });
    });
  });

  describe('3. Fallos, demoras y timeouts de Supabase sin colgar estados', () => {
    it('usa el respaldo de caché liviana si Supabase falla o tarda al cargar el dashboard', async () => {
      const localCache = await import('../localCache');
      localCache.saveCachedSocios([
        {
          id: 'cached-1',
          nombre: 'Socio Respaldo',
          telefono: '5491188889999',
          fecha_vencimiento: addDaysISO(getTodayISO(), 10),
          qr_token: 'tok-respaldo-1',
          created_at: '2026-11-01T10:00:00.000Z',
        },
      ]);

      supabaseMockState.isSupabaseConfigured = true;
      supabaseMockState.supabase = {
        from: () => ({
          select: () => ({
            order: async () => {
              throw new Error('Network down');
            },
            gte: () => ({
              order: async () => {
                throw new Error('Network down');
              },
            }),
          }),
        }),
      };

      const repo = await import('../gymRepository');
      const data = await repo.fetchGymDashboardData();
      expect(data.fromCache).toBe(true);
      expect(data.socios).toHaveLength(1);
      expect(data.socios[0].nombre).toBe('Socio Respaldo');
    });

    it('aborta con timeout claro cuando Supabase queda colgado y no hay caché previa', async () => {
      vi.useFakeTimers();

      const neverResolving = new Promise(() => {});
      supabaseMockState.isSupabaseConfigured = true;
      supabaseMockState.supabase = {
        from: () => ({
          select: () => ({
            order: () => neverResolving,
            gte: () => ({
              order: () => neverResolving,
            }),
          }),
        }),
      };

      const repo = await import('../gymRepository');
      const pending = repo.fetchGymDashboardData();
      const expectation = expect(pending).rejects.toThrow('tardó demasiado');

      await vi.advanceTimersByTimeAsync(10_500);
      await expectation;
    });

    it('no cuelga el Control de Acceso si Supabase demora al validar o guardar un acceso', async () => {
      vi.useFakeTimers();

      const neverResolving = new Promise(() => {});
      supabaseMockState.isSupabaseConfigured = true;
      supabaseMockState.supabase = {
        from: (table: string) => {
          if (table === 'accesos') {
            return {
              select: () => ({
                eq: () => ({
                  eq: () => ({
                    gte: () => ({
                      order: () => ({
                        limit: () => neverResolving,
                      }),
                    }),
                  }),
                }),
              }),
              insert: () => ({
                select: () => ({
                  single: () => neverResolving,
                }),
              }),
            };
          }
          return {};
        },
      };

      const repo = await import('../gymRepository');
      const socioActivo: Socio = {
        id: 'soc-door-1',
        nombre: 'Tomás Puerta',
        telefono: '5491166554433',
        fecha_vencimiento: addDaysISO(getTodayISO(), 10),
        qr_token: 'tok-puerta-1',
        created_at: '2026-11-01T10:00:00.000Z',
      };

      const scanPromise = repo.evaluateTotemScan(socioActivo.qr_token, [socioActivo], []);

      // Advance past DOOR_FAST_TIMEOUT_MS (3500ms) for both Supabase checks (previous entries + insert)
      await vi.advanceTimersByTimeAsync(8_000);
      const outcome = await scanPromise;

      expect(outcome.kind).toBe('granted');
      expect(outcome.permitido).toBe(true);
      expect(outcome.acceso?.id).toMatch(/^acc-/);
    });
  });

  describe('4. Edición, Eliminación, Históricos (+60d), Renovación por Ciclo y Opt-out Ley 25.326', () => {
    it('edita datos completos de un socio y elimina socios con limpieza de caché y Storage', async () => {
      const repo = await import('../gymRepository');
      const localCache = await import('../localCache');
      const today = getTodayISO();

      const { socio } = await repo.createSocioWithPayment({
        nombre: 'Sofía   Castro',
        telefono: '5491144445555',
        monto: 31000,
        metodo: 'Efectivo',
        fechaVencimiento: addDaysISO(today, 20),
        registrarPagoHoy: true,
        aceptaPromociones: true,
        fotoDataUrl: 'data:image/jpeg;base64,fake-foto',
      });

      const updated = await repo.updateSocio({
        socio,
        nombre: 'Sofía   Castro   López',
        telefono: '+54 9 11 6666-7777',
        fechaVencimiento: addDaysISO(today, 35),
        aceptaPromociones: false,
        removeFoto: true,
      });

      expect(updated.nombre).toBe('Sofía Castro López');
      expect(updated.telefono).toBe('5491166667777');
      expect(updated.fecha_vencimiento).toBe(addDaysISO(today, 35));
      expect(updated.acepta_promociones).toBe(false);
      expect(updated.foto_url).toBeNull();
      expect(localCache.loadCachedSocioPhoto(socio.id, socio.qr_token)).toBeNull();

      await repo.deleteSocio(updated);
      const afterDelete = await repo.fetchGymDashboardData();
      expect(afterDelete.socios.some((s) => s.id === socio.id)).toBe(false);
      expect(localCache.loadCachedSocios().some((s) => s.id === socio.id)).toBe(false);
    });

    it('elimina socio en Supabase limpiando foto y ficha en Storage', async () => {
      const removedFromBuckets: Array<{ bucket: string; paths: string[] }> = [];
      let deletedRowId: string | null = null;

      supabaseMockState.isSupabaseConfigured = true;
      supabaseMockState.supabase = {
        storage: {
          from: (bucket: string) => ({
            remove: async (paths: string[]) => {
              removedFromBuckets.push({ bucket, paths });
              return { data: [], error: null };
            },
          }),
        },
        from: (table: string) => {
          if (table === 'socios') {
            return {
              delete: () => ({
                eq: async (_col: string, id: string) => {
                  deletedRowId = id;
                  return { error: null };
                },
              }),
            };
          }
          return {};
        },
      };

      const repo = await import('../gymRepository');
      const socioTarget: Socio = {
        id: 'soc-del-sb-1',
        nombre: 'Lucas Error',
        telefono: '5491100011122',
        fecha_vencimiento: getTodayISO(),
        qr_token: 'tok-del-1',
        foto_url: 'fotos-socios:soc-del-sb-1.jpg',
        ficha_url: 'soc-del-sb-1.jpg',
        created_at: '2026-11-01T10:00:00.000Z',
      };

      await repo.deleteSocio(socioTarget);

      expect(deletedRowId).toBe('soc-del-sb-1');
      expect(removedFromBuckets).toEqual([
        { bucket: 'fotos-socios', paths: ['soc-del-sb-1.jpg'] },
        { bucket: 'fichas-medicas', paths: ['soc-del-sb-1.jpg'] },
      ]);
    });

    it('clasifica socios con > 60 días vencidos como históricos y los reactiva al renovar', async () => {
      const repo = await import('../gymRepository');
      const hoy = '2026-12-02';

      const vencido60 = { fecha_vencimiento: addDaysISO(hoy, -60) };
      const vencido61 = { fecha_vencimiento: addDaysISO(hoy, -61) };
      const vencido15 = { fecha_vencimiento: addDaysISO(hoy, -15) };
      const activo = { fecha_vencimiento: addDaysISO(hoy, 10) };

      expect(repo.isSocioHistorico(vencido60, hoy)).toBe(false);
      expect(repo.isSocioHistorico(vencido61, hoy)).toBe(true);
      expect(repo.isSocioHistorico(vencido15, hoy)).toBe(false);
      expect(repo.isSocioHistorico(activo, hoy)).toBe(false);

      const renovado = { fecha_vencimiento: addDaysISO(hoy, 30) };
      expect(repo.isSocioHistorico(renovado, hoy)).toBe(false);
    });

    it('calcula renovación manteniendo ciclo mensual y alerta si aún tiene días vigentes', async () => {
      const repo = await import('../gymRepository');
      const hoy = '2026-12-02';

      // Active with 5 days left -> +30d from previous fecha_vencimiento + warning
      const activeExpiry = addDaysISO(hoy, 5); // 2026-12-07
      const activeSuggested = repo.computeSuggestedRenewalDate(activeExpiry, hoy);
      expect(activeSuggested.mode).toBe('from_previous');
      expect(activeSuggested.diasRestantes).toBe(5);
      expect(activeSuggested.suggestedDate).toBe(addDaysISO(activeExpiry, 30));

      const activeWarning = repo.getRenewalActiveDaysWarning(activeExpiry, hoy);
      expect(activeWarning.hasActiveDays).toBe(true);
      expect(activeWarning.diasRestantes).toBe(5);
      expect(activeWarning.message).toContain('5 días vigentes');
      expect(activeWarning.message).toContain('07/12/2026');

      // Overdue < 30 days (-10d) -> +30d from previous fecha_vencimiento, no warning
      const recentExpired = addDaysISO(hoy, -10);
      const recentSuggested = repo.computeSuggestedRenewalDate(recentExpired, hoy);
      expect(recentSuggested.mode).toBe('from_previous');
      expect(recentSuggested.suggestedDate).toBe(addDaysISO(recentExpired, 30));
      expect(repo.getRenewalActiveDaysWarning(recentExpired, hoy).hasActiveDays).toBe(false);

      // Overdue >= 30 days (-30d and -45d) -> +30d from hoy
      const oldExpired30 = addDaysISO(hoy, -30);
      const oldSuggested30 = repo.computeSuggestedRenewalDate(oldExpired30, hoy);
      expect(oldSuggested30.mode).toBe('from_today');
      expect(oldSuggested30.suggestedDate).toBe(addDaysISO(hoy, 30));

      const oldExpired45 = addDaysISO(hoy, -45);
      const oldSuggested45 = repo.computeSuggestedRenewalDate(oldExpired45, hoy);
      expect(oldSuggested45.mode).toBe('from_today');
      expect(oldSuggested45.suggestedDate).toBe(addDaysISO(hoy, 30));
    });

    it('excluye de campañas de WhatsApp a socios con acepta_promociones = false (opt-out Ley 25.326)', async () => {
      const repo = await import('../gymRepository');
      const hoy = '2026-12-02';

      const socios: Socio[] = [
        {
          id: 'c1',
          nombre: 'Inactivo Acepta',
          telefono: '5491111111111',
          fecha_vencimiento: addDaysISO(hoy, -20),
          qr_token: 'tok-c1',
          acepta_promociones: true,
          created_at: '2026-10-01T10:00:00.000Z',
        },
        {
          id: 'c2',
          nombre: 'Inactivo OptOut',
          telefono: '5491122222222',
          fecha_vencimiento: addDaysISO(hoy, -35),
          qr_token: 'tok-c2',
          acepta_promociones: false,
          created_at: '2026-09-01T10:00:00.000Z',
        },
        {
          id: 'c3',
          nombre: 'Inactivo Viejo',
          telefono: '5491133333333',
          fecha_vencimiento: addDaysISO(hoy, -40),
          qr_token: 'tok-c3',
          created_at: '2026-09-01T10:00:00.000Z',
        },
      ];

      const over15 = repo.filterSociosParaCampana(socios, 15, '', hoy);
      expect(over15.map((x) => x.socio.id)).toEqual(['c1', 'c3']);

      const counts = repo.countCampaignSocios(socios, hoy);
      expect(counts).toEqual({ over15: 2, over30: 1, excludedCount: 1 });

      const updatedOptOut = await repo.updateSocioPromociones(socios[0], false);
      expect(updatedOptOut.acepta_promociones).toBe(false);
    });
  });
});
