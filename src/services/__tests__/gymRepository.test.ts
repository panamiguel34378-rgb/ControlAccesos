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

  describe('5. Roles Operativos (admin, recepcion, accesos) y Trazabilidad', () => {
    it('aplica matriz estricta de permisos por rol y vista inicial correcta', async () => {
      const repo = await import('../gymRepository');

      // admin (Dueño)
      expect(repo.getDefaultTabForRole('admin')).toBe('recepcion');
      expect(repo.canAccessTab('admin', 'recepcion')).toBe(true);
      expect(repo.canAccessTab('admin', 'totem')).toBe(true);
      expect(repo.canAccessTab('admin', 'campanas')).toBe(true);
      expect(repo.canCreateOrEditSocio('admin')).toBe(true);
      expect(repo.canDeleteSocio('admin')).toBe(true);
      expect(repo.canManageCobros('admin')).toBe(true);
      expect(repo.canViewTodayCaja('admin')).toBe(true);
      expect(repo.canViewFullFinances('admin')).toBe(true);
      expect(repo.canEditConfig('admin')).toBe(true);
      expect(repo.canManageCampanas('admin')).toBe(true);

      // recepcion (Encargados)
      expect(repo.getDefaultTabForRole('recepcion')).toBe('recepcion');
      expect(repo.canAccessTab('recepcion', 'recepcion')).toBe(true);
      expect(repo.canAccessTab('recepcion', 'totem')).toBe(true);
      expect(repo.canAccessTab('recepcion', 'campanas')).toBe(true);
      expect(repo.canCreateOrEditSocio('recepcion')).toBe(true);
      expect(repo.canDeleteSocio('recepcion')).toBe(false);
      expect(repo.canManageCobros('recepcion')).toBe(true);
      expect(repo.canViewTodayCaja('recepcion')).toBe(true);
      expect(repo.canViewFullFinances('recepcion')).toBe(false);
      expect(repo.canEditConfig('recepcion')).toBe(false);
      expect(repo.canManageCampanas('recepcion')).toBe(true);

      // accesos (Control de puerta / turno noche)
      expect(repo.getDefaultTabForRole('accesos')).toBe('totem');
      expect(repo.canAccessTab('accesos', 'totem')).toBe(true);
      expect(repo.canAccessTab('accesos', 'recepcion')).toBe(true);
      expect(repo.canAccessTab('accesos', 'campanas')).toBe(false);
      expect(repo.canCreateOrEditSocio('accesos')).toBe(false);
      expect(repo.canDeleteSocio('accesos')).toBe(false);
      expect(repo.canManageCobros('accesos')).toBe(false);
      expect(repo.canViewTodayCaja('accesos')).toBe(false);
      expect(repo.canViewFullFinances('accesos')).toBe(false);
      expect(repo.canEditConfig('accesos')).toBe(false);
      expect(repo.canManageCampanas('accesos')).toBe(false);
    });

    it('resuelve perfil desde perfiles_usuarios y aplica fail-safe a "accesos" si falta fila o falla', async () => {
      const repo = await import('../gymRepository');

      // 1. Supabase configured, valid recepcion profile
      let mockRow: unknown = {
        id: 'u-sofia',
        email: 'sofia@nitrix.com',
        nombre_mostrar: 'Sofía',
        rol: 'recepcion',
      };
      let mockError: { message: string } | null = null;
      let shouldReject = false;

      supabaseMockState.isSupabaseConfigured = true;
      supabaseMockState.supabase = {
        from: (table: string) => {
          expect(table).toBe('perfiles_usuarios');
          return {
            select: () => ({
              eq: () => ({
                maybeSingle: async () => {
                  if (shouldReject) throw new Error('Network down');
                  return { data: mockRow, error: mockError };
                },
              }),
            }),
          };
        },
      };

      const sofia = await repo.resolveAuthenticatedProfile({
        id: 'u-sofia',
        email: 'sofia@nitrix.com',
      });
      expect(sofia).toEqual({
        id: 'u-sofia',
        email: 'sofia@nitrix.com',
        nombre_mostrar: 'Sofía',
        rol: 'recepcion',
      });

      // 2. Missing row -> fail-safe 'accesos' + email
      mockRow = null;
      const missing = await repo.resolveAuthenticatedProfile({
        id: 'u-nuevo',
        email: 'nuevo@nitrix.com',
      });
      expect(missing).toEqual({
        id: 'u-nuevo',
        email: 'nuevo@nitrix.com',
        nombre_mostrar: 'nuevo@nitrix.com',
        rol: 'accesos',
      });

      // 3. Unknown / tampered role string -> fail-safe 'accesos'
      mockRow = {
        id: 'u-tamper',
        email: 'puerta@nitrix.com',
        nombre_mostrar: 'Turno Noche',
        rol: 'superadmin',
      };
      const unknownRole = await repo.resolveAuthenticatedProfile({
        id: 'u-tamper',
        email: 'puerta@nitrix.com',
      });
      expect(unknownRole.rol).toBe('accesos');
      expect(unknownRole.nombre_mostrar).toBe('Turno Noche');

      // 4. Query error or rejection -> fail-safe 'accesos'
      mockError = { message: 'RLS error' };
      const errored = await repo.resolveAuthenticatedProfile({
        id: 'u-err',
        email: 'err@nitrix.com',
      });
      expect(errored.rol).toBe('accesos');
      expect(errored.nombre_mostrar).toBe('err@nitrix.com');

      shouldReject = true;
      mockError = null;
      const rejected = await repo.resolveAuthenticatedProfile({
        id: 'u-rej',
        email: 'rej@nitrix.com',
      });
      expect(rejected.rol).toBe('accesos');
    });

    it('omite consulta de pagos cuando el rol es "accesos" y devuelve pagos vacío', async () => {
      const queriedTables: string[] = [];
      supabaseMockState.isSupabaseConfigured = true;
      supabaseMockState.supabase = {
        from: (table: string) => {
          queriedTables.push(table);
          const chain = {
            select: () => chain,
            gte: () => chain,
            order: async () => ({ data: [], error: null }),
          };
          return chain;
        },
      };

      const repo = await import('../gymRepository');
      const result = await repo.fetchGymDashboardData('accesos');

      expect(queriedTables).toContain('socios');
      expect(queriedTables).toContain('accesos');
      expect(queriedTables).not.toContain('pagos');
      expect(result.pagos).toEqual([]);
    });

    it('registra trazabilidad de operador en altas, ediciones, renovaciones y accesos, y bloquea acciones sin permiso', async () => {
      const repo = await import('../gymRepository');
      const today = getTodayISO();

      // Blocked for accesos
      await expect(
        repo.createSocioWithPayment({
          nombre: 'No Permitido',
          telefono: '5491112345678',
          monto: 31000,
          metodo: 'Efectivo',
          rol: 'accesos',
        })
      ).rejects.toThrow('permiso');

      // Created by Sofía
      const { socio, pago } = await repo.createSocioWithPayment({
        nombre: 'Camila Paz',
        telefono: '5491188776655',
        monto: 31000,
        metodo: 'Efectivo',
        fechaVencimiento: addDaysISO(today, 20),
        registrarPagoHoy: true,
        operador: 'Sofía',
        rol: 'recepcion',
      });

      expect(socio.creado_por).toBe('Sofía');
      expect(pago?.registrado_por).toBe('Sofía');

      // Delete blocked for recepcion
      await expect(repo.deleteSocio(socio, 'recepcion')).rejects.toThrow('admin');

      // Updated by Carlos
      const updated = await repo.updateSocio({
        socio,
        nombre: 'Camila Paz',
        telefono: '5491188776655',
        fechaVencimiento: addDaysISO(today, 25),
        aceptaPromociones: true,
        operador: 'Carlos',
        rol: 'admin',
      });

      expect(updated.creado_por).toBe('Sofía');
      expect(updated.actualizado_por).toBe('Carlos');
      expect(updated.updated_at).toBeTruthy();

      // Renewed by Carlos
      const renewed = await repo.renewSocioMembership({
        socio: updated,
        monto: 32000,
        metodo: 'Transferencia',
        fechaVencimiento: addDaysISO(today, 55),
        operador: 'Carlos',
        rol: 'admin',
      });

      expect(renewed.pago.registrado_por).toBe('Carlos');

      // Access scan logged by Puerta Noche
      const scan = await repo.evaluateTotemScan(
        renewed.socio.qr_token,
        [renewed.socio],
        [],
        'Puerta Noche'
      );
      expect(scan.kind).toBe('granted');
      expect(scan.acceso?.registrado_por).toBe('Puerta Noche');

      // Operator revenue aggregation
      const summary = repo.summarizeCobrosByOperador([
        {
          id: 'p1',
          socio_id: socio.id,
          monto: 31000,
          metodo: 'Efectivo',
          fecha_pago: new Date().toISOString(),
          registrado_por: 'Carlos',
        },
        {
          id: 'p2',
          socio_id: socio.id,
          monto: 62000,
          metodo: 'Transferencia',
          fecha_pago: new Date().toISOString(),
          registrado_por: 'Carlos',
        },
        {
          id: 'p3',
          socio_id: socio.id,
          monto: 31000,
          metodo: 'Efectivo',
          fecha_pago: new Date().toISOString(),
          registrado_por: 'Sofía',
        },
      ]);

      expect(summary).toEqual([
        { operador: 'Carlos', total: 93000, count: 2 },
        { operador: 'Sofía', total: 31000, count: 1 },
      ]);
    });
  });

  describe('6. Ficha de Socio (DNI y Emergencia), Anti-Duplicados y Recuperación ante Microcortes', () => {
    it('normaliza DNI, formatea contacto de emergencia (tel y WhatsApp) y detecta duplicados/homónimos', async () => {
      const repo = await import('../gymRepository');

      expect(repo.normalizeDni('34.567.890')).toBe('34567890');
      expect(repo.normalizeDni('  12-345.678  ')).toBe('12345678');
      expect(repo.normalizeDni('   ')).toBeNull();
      expect(repo.normalizeDni(null)).toBeNull();

      const emergency = repo.formatEmergencyContact({
        contacto_emergencia_nombre: '  María - Madre  ',
        contacto_emergencia_telefono: '11 5555-4444',
      });
      expect(emergency).toEqual({
        hasContact: true,
        nombre: 'María - Madre',
        telefono: '1155554444',
        label: 'María - Madre · 1155554444',
        telHref: 'tel:1155554444',
        whatsappHref: 'https://wa.me/5491155554444',
      });

      const emptyEmergency = repo.formatEmergencyContact({});
      expect(emptyEmergency.hasContact).toBe(false);
      expect(emptyEmergency.telHref).toBeNull();

      const existing: Socio[] = [
        {
          id: 's1',
          nombre: 'Lucas Fernández',
          telefono: '5491144556677',
          dni: '34567890',
          fecha_vencimiento: getTodayISO(),
          qr_token: 'tok-s1',
          created_at: '2026-11-01T10:00:00.000Z',
        },
      ];

      expect(
        repo.findDuplicateSocio({ dni: '34.567.890', nombre: 'Otro' }, existing)?.reason
      ).toBe('dni');
      expect(
        repo.findDuplicateSocio({ dni: '34567890', excludeId: 's1' }, existing)
      ).toBeNull();
      expect(
        repo.findDuplicateSocio(
          { nombre: '  lucas   fernandez ', telefono: '+54 9 11 4455-6677', dni: null },
          existing
        )?.reason
      ).toBe('homonimo');
      // Distinct DNI suppresses homonym block
      expect(
        repo.findDuplicateSocio(
          { nombre: 'Lucas Fernández', telefono: '5491144556677', dni: '40111222' },
          existing
        )
      ).toBeNull();
    });

    it('permite buscar socios en Control de Acceso por DNI', async () => {
      const repo = await import('../gymRepository');
      const socios: Socio[] = [
        {
          id: 's-dni-1',
          nombre: 'Camila Rodríguez',
          telefono: '5491155551111',
          dni: '38901234',
          fecha_vencimiento: getTodayISO(),
          qr_token: 'tok-camila',
          created_at: '2026-11-01T10:00:00.000Z',
        },
      ];

      const matches = repo.findManualSocioMatches('38.901.234', socios);
      expect(matches).toHaveLength(1);
      expect(matches[0].id).toBe('s-dni-1');

      const resolution = repo.resolveManualAccessInput('38901234', socios);
      expect(resolution.kind).toBe('single_match');
      if (resolution.kind === 'single_match') {
        expect(resolution.token).toBe('tok-camila');
      }
    });

    it('bloquea alta o edición con DNI duplicado y exige confirmación explícita para homónimos sin DNI', async () => {
      const repo = await import('../gymRepository');
      const today = getTodayISO();

      const { socio: first } = await repo.createSocioWithPayment({
        nombre: 'Mateo Benítez',
        telefono: '5491166778899',
        dni: '36.111.222',
        contactoEmergenciaNombre: 'Laura - Esposa',
        contactoEmergenciaTelefono: '11 4444-3333',
        monto: 31000,
        metodo: 'Efectivo',
        fechaVencimiento: addDaysISO(today, 30),
        registrarPagoHoy: true,
      });

      expect(first.dni).toBe('36111222');
      expect(first.contacto_emergencia_nombre).toBe('Laura - Esposa');
      expect(first.contacto_emergencia_telefono).toBe('1144443333');

      // Duplicate normalized DNI blocked
      await expect(
        repo.createSocioWithPayment({
          nombre: 'Otra Persona',
          telefono: '5491199990000',
          dni: '36 111 222',
          monto: 31000,
          metodo: 'Efectivo',
        })
      ).rejects.toThrow('36111222');

      // Homonym without DNI throws PossibleDuplicateError until confirmed
      await expect(
        repo.createSocioWithPayment({
          nombre: 'Mateo Benitez',
          telefono: '+54 9 11 6677-8899',
          monto: 31000,
          metodo: 'Efectivo',
          registrarPagoHoy: false,
        })
      ).rejects.toBeInstanceOf(repo.PossibleDuplicateError);

      // With confirmHomonymDuplicate: true it succeeds
      const homonym = await repo.createSocioWithPayment({
        nombre: 'Mateo Benitez',
        telefono: '5491166778899',
        monto: 0,
        metodo: 'Efectivo',
        registrarPagoHoy: false,
        confirmHomonymDuplicate: true,
      });
      expect(homonym.socio.id).not.toBe(first.id);

      // Updating homonym to use first's DNI is blocked
      await expect(
        repo.updateSocio({
          socio: homonym.socio,
          nombre: homonym.socio.nombre,
          telefono: homonym.socio.telefono,
          dni: '36.111.222',
          fechaVencimiento: homonym.socio.fecha_vencimiento,
          aceptaPromociones: true,
        })
      ).rejects.toThrow('36111222');
    });

    it('traduce el error 23505 de PostgreSQL y recupera altas si hubo microcorte de red tras guardar en servidor', async () => {
      const repo = await import('../gymRepository');
      const localCache = await import('../localCache');
      const today = getTodayISO();

      // Case 1: PostgreSQL 23505 unique violation -> friendly message
      supabaseMockState.isSupabaseConfigured = true;
      supabaseMockState.supabase = {
        from: (table: string) => {
          if (table === 'socios') {
            return {
              select: () => ({
                eq: () => ({
                  limit: async () => ({ data: [], error: null }),
                }),
              }),
              insert: () => ({
                select: () => ({
                  single: async () => ({
                    data: null,
                    error: {
                      code: '23505',
                      message: 'duplicate key value violates unique constraint "idx_socios_dni_unique"',
                    },
                  }),
                }),
              }),
            };
          }
          return {};
        },
      };

      await expect(
        repo.createSocioWithPayment({
          nombre: 'Race Condition',
          telefono: '5491122334455',
          dni: '40555666',
          monto: 31000,
          metodo: 'Efectivo',
          registrarPagoHoy: false,
        })
      ).rejects.toThrow('Ya existe un socio registrado con ese DNI');

      // Case 2: Micro-cut ("Failed to fetch") AFTER server persisted the socio -> recovers without duplicate error
      let persistedSocioOnServer: Socio | null = null;
      let insertCount = 0;

      supabaseMockState.supabase = {
        from: (table: string) => {
          if (table === 'socios') {
            return {
              select: () => ({
                eq: (col: string, val: string) => ({
                  limit: async () => ({
                    data:
                      col === 'dni' && persistedSocioOnServer?.dni === val
                        ? [persistedSocioOnServer]
                        : [],
                    error: null,
                  }),
                  maybeSingle: async () => ({
                    data:
                      persistedSocioOnServer &&
                      ((col === 'qr_token' && persistedSocioOnServer.qr_token === val) ||
                        (col === 'dni' && persistedSocioOnServer.dni === val))
                        ? persistedSocioOnServer
                        : null,
                    error: null,
                  }),
                }),
              }),
              insert: (payload: Record<string, unknown>) => ({
                select: () => ({
                  single: async () => {
                    insertCount++;
                    persistedSocioOnServer = {
                      id: 'soc-recovered-1',
                      nombre: String(payload.nombre),
                      telefono: String(payload.telefono),
                      dni: (payload.dni as string) ?? null,
                      contacto_emergencia_nombre:
                        (payload.contacto_emergencia_nombre as string) ?? null,
                      contacto_emergencia_telefono:
                        (payload.contacto_emergencia_telefono as string) ?? null,
                      fecha_vencimiento: String(payload.fecha_vencimiento),
                      qr_token: String(payload.qr_token),
                      created_at: new Date().toISOString(),
                    };
                    throw new Error('Failed to fetch');
                  },
                }),
              }),
            };
          }
          return {};
        },
      };

      const recoveredRes = await repo.createSocioWithPayment({
        nombre: 'Sofía Microcorte',
        telefono: '5491133445566',
        dni: '39.888.777',
        contactoEmergenciaNombre: 'Carlos - Padre',
        contactoEmergenciaTelefono: '11 5555-8888',
        monto: 31000,
        metodo: 'Efectivo',
        fechaVencimiento: addDaysISO(today, 30),
        registrarPagoHoy: false,
      });

      expect(insertCount).toBe(1);
      expect(recoveredRes.recoveredFromTimeout).toBe(true);
      expect(recoveredRes.socio.id).toBe('soc-recovered-1');
      expect(recoveredRes.socio.dni).toBe('39888777');
      expect(localCache.loadCachedSocios().some((s) => s.id === 'soc-recovered-1')).toBe(true);
    });
  });
});
