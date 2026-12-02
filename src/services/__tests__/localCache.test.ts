// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { Acceso, Pago, Socio } from '../../types/gym';

describe('localCache — caché liviana en localStorage y memoria de sesión', () => {
  beforeEach(() => {
    vi.resetModules();
    window.localStorage.clear();
  });

  it('purga claves heredadas de imágenes base64 al inicializar o leer caché', async () => {
    window.localStorage.setItem('nitrix_cache_foto_socio1', 'data:image/jpeg;base64,AAA');
    window.localStorage.setItem('nitrix_cache_ficha_socio1.jpg', 'data:image/jpeg;base64,BBB');
    window.localStorage.setItem('forza_cache_foto_old', 'data:image/jpeg;base64,CCC');
    window.localStorage.setItem('forza_cache_ficha_old', 'data:image/jpeg;base64,DDD');
    window.localStorage.setItem('nitrix_cache_foto_token_index_v1', '{}');
    window.localStorage.setItem('forza_cache_foto_token_index_v1', '{}');
    window.localStorage.setItem('unrelated_key', 'keep-me');

    const localCache = await import('../localCache');
    localCache.cleanupLegacyBase64Storage();

    expect(window.localStorage.getItem('nitrix_cache_foto_socio1')).toBeNull();
    expect(window.localStorage.getItem('nitrix_cache_ficha_socio1.jpg')).toBeNull();
    expect(window.localStorage.getItem('forza_cache_foto_old')).toBeNull();
    expect(window.localStorage.getItem('forza_cache_ficha_old')).toBeNull();
    expect(window.localStorage.getItem('nitrix_cache_foto_token_index_v1')).toBeNull();
    expect(window.localStorage.getItem('forza_cache_foto_token_index_v1')).toBeNull();
    expect(window.localStorage.getItem('unrelated_key')).toBe('keep-me');
  });

  it('nunca guarda data:image/... base64 ni URLs peligrosas en localStorage al cachear socios', async () => {
    const localCache = await import('../localCache');

    const socios: Socio[] = [
      {
        id: 'soc-1',
        nombre: 'Sofía Martínez',
        telefono: '5491155443322',
        fecha_vencimiento: '2026-12-20',
        qr_token: 'tok-sofia-01',
        foto_url: 'data:image/jpeg;base64,/9j/4AAQSkZJRgABAQAAAQABAAD/',
        ficha_url: 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAA',
        created_at: '2026-11-01T10:00:00.000Z',
      },
      {
        id: 'soc-2',
        nombre: 'Lucas Gómez',
        telefono: '5491166778899',
        fecha_vencimiento: '2026-12-15',
        qr_token: 'tok-lucas-02',
        foto_url: 'javascript:alert(1)',
        ficha_url: 'x'.repeat(600), // oversized ref (> 512 chars)
        created_at: '2026-11-02T10:00:00.000Z',
      },
      {
        id: 'soc-3',
        nombre: 'Camila Ruiz',
        telefono: '5491144556677',
        fecha_vencimiento: '2026-12-30',
        qr_token: 'tok-camila-03',
        foto_url: 'fotos-socios:soc-3.jpg',
        ficha_url: 'soc-3.jpg',
        created_at: '2026-11-03T10:00:00.000Z',
      },
    ];

    localCache.saveCachedSocios(socios);

    const raw = window.localStorage.getItem('nitrix_cache_socios_v1') || '';
    expect(raw).not.toContain('data:image/');
    expect(raw).not.toContain('base64');
    expect(raw).not.toContain('javascript:');

    const loaded = localCache.loadCachedSocios();
    expect(loaded).toHaveLength(3);
    expect(loaded[0].foto_url).toBe('session-memory');
    expect(loaded[0].ficha_url).toBeNull();
    expect(loaded[1].foto_url).toBeNull();
    expect(loaded[1].ficha_url).toBeNull();
    expect(loaded[2].foto_url).toBe('fotos-socios:soc-3.jpg');
    expect(loaded[2].ficha_url).toBe('soc-3.jpg');
  });

  it('mantiene fotos y fichas de sesión únicamente en memoria sin escribir en localStorage', async () => {
    const localCache = await import('../localCache');
    const beforeLen = window.localStorage.length;

    localCache.saveCachedSocioPhoto('soc-10', 'tok-10', 'data:image/jpeg;base64,FOTO123');
    localCache.saveCachedFicha('soc-10.jpg', 'data:image/jpeg;base64,FICHA123');

    expect(window.localStorage.length).toBe(beforeLen);
    expect(localCache.loadCachedSocioPhoto('soc-10', null)).toBe(
      'data:image/jpeg;base64,FOTO123'
    );
    expect(localCache.loadCachedSocioPhoto(null, 'tok-10')).toBe(
      'data:image/jpeg;base64,FOTO123'
    );
    expect(localCache.loadCachedFicha('soc-10.jpg')).toBe(
      'data:image/jpeg;base64,FICHA123'
    );
  });

  it('guarda logo base64 solo en memoria de sesión y rechaza esquemas inseguros en configuración', async () => {
    const localCache = await import('../localCache');

    const savedDataLogo = localCache.saveGymSettings({
      gymName: 'Nitrix Centro',
      cuotaEstandar: 35000,
      logoUrl: 'data:image/png;base64,LOGO_PESADO',
    });

    expect(savedDataLogo.logoUrl).toBe('session-memory');
    expect(localCache.getSessionGymLogo()).toBe('data:image/png;base64,LOGO_PESADO');

    const rawSettings = window.localStorage.getItem('nitrix_gym_settings_v1') || '';
    expect(rawSettings).not.toContain('data:image/');
    expect(rawSettings).not.toContain('LOGO_PESADO');

    // Reject javascript: and unsafe schemes
    expect(localCache.sanitizeLogoRef('javascript:alert(1)')).toBeNull();
    expect(localCache.sanitizeLogoRef('vbscript:msgbox(1)')).toBeNull();
    expect(localCache.sanitizeLogoRef('data:image/png;base64,ABC')).toBeNull();

    // Accept valid relative paths, HTTPS URLs, and Storage refs
    expect(localCache.sanitizeLogoRef('/logo-nitrix.png')).toBe('/logo-nitrix.png');
    expect(localCache.sanitizeLogoRef('https://cdn.nitrix.com/logo.png')).toBe(
      'https://cdn.nitrix.com/logo.png'
    );
    expect(localCache.sanitizeLogoRef('fotos-socios:gym-assets/nitrix-logo.png')).toBe(
      'fotos-socios:gym-assets/nitrix-logo.png'
    );

    // Simulate full page reload: stale 'session-memory' resets to null
    vi.resetModules();
    const reloadedCache = await import('../localCache');
    const reloadedSettings = reloadedCache.loadGymSettings();
    expect(reloadedSettings.gymName).toBe('Nitrix Centro');
    expect(reloadedSettings.cuotaEstandar).toBe(35000);
    expect(reloadedSettings.logoUrl).toBeNull();
  });

  it('limita la cantidad de pagos (400) y accesos (150) cacheados y deduplica accesos por id', async () => {
    const localCache = await import('../localCache');

    const manyPagos: Pago[] = Array.from({ length: 450 }, (_, i) => ({
      id: `pago-${i}`,
      socio_id: `soc-${i}`,
      monto: 31000,
      metodo: 'Efectivo',
      fecha_pago: '2026-12-01T12:00:00.000Z',
    }));
    localCache.saveCachedPagos(manyPagos);
    expect(localCache.loadCachedPagos()).toHaveLength(400);

    const manyAccesos: Acceso[] = Array.from({ length: 180 }, (_, i) => ({
      id: `acc-${i}`,
      socio_id: `soc-${i}`,
      qr_token: `tok-${i}`,
      permitido: true,
      motivo: 'Pase activo',
      fecha_acceso: '2026-12-01T12:00:00.000Z',
    }));
    localCache.saveCachedAccesos(manyAccesos);
    expect(localCache.loadCachedAccesos()).toHaveLength(150);

    localCache.appendCachedAcceso({
      id: 'acc-0',
      socio_id: 'soc-0',
      qr_token: 'tok-0',
      permitido: true,
      motivo: 'Actualizado',
      fecha_acceso: '2026-12-01T13:00:00.000Z',
    });
    const afterAppend = localCache.loadCachedAccesos();
    expect(afterAppend).toHaveLength(150);
    expect(afterAppend[0].motivo).toBe('Actualizado');
  });
});
