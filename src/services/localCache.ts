import { Acceso, GymSettings, Pago, Socio } from '../types/gym';

const SOCIOS_CACHE_KEY = 'nitrix_cache_socios_v1';
const PAGOS_CACHE_KEY = 'nitrix_cache_pagos_v1';
const ACCESOS_CACHE_KEY = 'nitrix_cache_accesos_v1';
const GYM_SETTINGS_KEY = 'nitrix_gym_settings_v1';

export const DEFAULT_GYM_NAME = 'Nitrix';
export const DEFAULT_CUOTA_ESTANDAR = 31000;

const MAX_REF_LENGTH = 512;

// Strictly in-session memory for temporary image previews / offline uploads (NEVER persisted as base64 in localStorage)
const memoryFotoById = new Map<string, string>();
const memoryFotoByToken = new Map<string, string>();
const memoryFichaByPath = new Map<string, string>();
let memorySessionGymLogo: string | null = null;
let legacyCleaned = false;

function isDataUri(value?: string | null): boolean {
  return typeof value === 'string' && value.trim().toLowerCase().startsWith('data:');
}

function isUnsafeScheme(value: string): boolean {
  const lower = value.trim().toLowerCase();
  return (
    lower.startsWith('javascript:') ||
    lower.startsWith('vbscript:') ||
    lower.startsWith('data:')
  );
}

/**
 * Validates that a reference stored in localStorage is strictly lightweight and safe
 * (never base64 data URIs, never unsafe script schemes, never oversized strings).
 */
export function isSafeLightweightRef(value?: string | null): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed || trimmed.length > MAX_REF_LENGTH) return false;
  if (isUnsafeScheme(trimmed)) return false;
  return true;
}

export function sanitizeLogoRef(raw?: string | null): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 300) return null;
  if (isUnsafeScheme(trimmed)) return null;
  if (
    trimmed === 'session-memory' ||
    trimmed.startsWith('/') ||
    trimmed.startsWith('https://') ||
    trimmed.startsWith('http://') ||
    /^[a-z0-9_-]+:[a-zA-Z0-9._/-]+$/.test(trimmed)
  ) {
    return trimmed;
  }
  return null;
}

function safeGetStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetStorage(key: string, value: string): boolean {
  try {
    window.localStorage.setItem(key, value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Purges any legacy base64 image keys from localStorage to keep local cache strictly lightweight.
 */
export function cleanupLegacyBase64Storage(): void {
  if (legacyCleaned) return;
  legacyCleaned = true;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < window.localStorage.length; i++) {
      const key = window.localStorage.key(i);
      if (!key) continue;
      if (
        key.startsWith('nitrix_cache_foto_') ||
        key.startsWith('nitrix_cache_ficha_') ||
        key.startsWith('forza_cache_foto_') ||
        key.startsWith('forza_cache_ficha_') ||
        key === 'nitrix_cache_foto_token_index_v1' ||
        key === 'forza_cache_foto_token_index_v1'
      ) {
        keysToRemove.push(key);
      }
    }
    for (const k of keysToRemove) {
      window.localStorage.removeItem(k);
    }
  } catch {
    // ignore storage access issues
  }
}

export function setSessionGymLogo(dataUrl: string | null): void {
  memorySessionGymLogo = dataUrl || null;
}

export function getSessionGymLogo(): string | null {
  return memorySessionGymLogo;
}

export function loadGymSettings(): GymSettings {
  cleanupLegacyBase64Storage();
  const raw = safeGetStorage(GYM_SETTINGS_KEY);
  if (!raw) {
    return {
      gymName: DEFAULT_GYM_NAME,
      cuotaEstandar: DEFAULT_CUOTA_ESTANDAR,
      logoUrl: null,
    };
  }
  try {
    const parsed = JSON.parse(raw) as Partial<GymSettings>;
    const gymName =
      typeof parsed.gymName === 'string' && parsed.gymName.trim().length > 0
        ? parsed.gymName.trim().slice(0, 60)
        : DEFAULT_GYM_NAME;
    const cuota =
      typeof parsed.cuotaEstandar === 'number' &&
      Number.isFinite(parsed.cuotaEstandar) &&
      parsed.cuotaEstandar >= 0
        ? parsed.cuotaEstandar
        : DEFAULT_CUOTA_ESTANDAR;

    const sanitizedLogo = sanitizeLogoRef(parsed.logoUrl);
    // If previous session stored 'session-memory' and page reloaded, reset to default null
    const logoUrl =
      sanitizedLogo === 'session-memory' && !memorySessionGymLogo
        ? null
        : sanitizedLogo;

    return { gymName, cuotaEstandar: cuota, logoUrl };
  } catch {
    return {
      gymName: DEFAULT_GYM_NAME,
      cuotaEstandar: DEFAULT_CUOTA_ESTANDAR,
      logoUrl: null,
    };
  }
}

export function saveGymSettings(settings: GymSettings): GymSettings {
  cleanupLegacyBase64Storage();
  const cleanName =
    typeof settings.gymName === 'string' && settings.gymName.trim().length > 0
      ? settings.gymName.trim().slice(0, 60)
      : DEFAULT_GYM_NAME;

  const cuotaEstandar =
    Number.isFinite(settings.cuotaEstandar) && settings.cuotaEstandar >= 0
      ? Math.round(settings.cuotaEstandar)
      : DEFAULT_CUOTA_ESTANDAR;

  let persistedLogoUrl: string | null = null;
  if (settings.logoUrl && isDataUri(settings.logoUrl)) {
    // Keep base64 logo strictly in session memory; store only lightweight reference in localStorage
    memorySessionGymLogo = settings.logoUrl;
    persistedLogoUrl = 'session-memory';
  } else {
    const safeRef = sanitizeLogoRef(settings.logoUrl);
    if (safeRef !== 'session-memory') {
      memorySessionGymLogo = null;
    }
    persistedLogoUrl = safeRef;
  }

  const normalized: GymSettings = {
    gymName: cleanName,
    cuotaEstandar,
    logoUrl: persistedLogoUrl,
  };
  safeSetStorage(GYM_SETTINGS_KEY, JSON.stringify(normalized));
  return normalized;
}

function sanitizeTraceLabel(value?: string | null): string | null {
  if (!isSafeLightweightRef(value)) return null;
  return value.trim().slice(0, 100);
}

function toLightweightSocio(s: Socio): Socio {
  const safeFoto = isDataUri(s.foto_url)
    ? 'session-memory'
    : isSafeLightweightRef(s.foto_url)
    ? s.foto_url.trim()
    : null;

  const safeFicha = isDataUri(s.ficha_url)
    ? null
    : isSafeLightweightRef(s.ficha_url)
    ? s.ficha_url.trim()
    : null;

  return {
    id: s.id,
    nombre: s.nombre,
    telefono: s.telefono,
    dni: sanitizeTraceLabel(s.dni),
    contacto_emergencia_nombre: sanitizeTraceLabel(s.contacto_emergencia_nombre),
    contacto_emergencia_telefono: sanitizeTraceLabel(s.contacto_emergencia_telefono),
    fecha_vencimiento: s.fecha_vencimiento,
    qr_token: s.qr_token,
    ficha_url: safeFicha,
    foto_url: safeFoto,
    acepta_promociones: s.acepta_promociones !== false,
    creado_por: sanitizeTraceLabel(s.creado_por),
    actualizado_por: sanitizeTraceLabel(s.actualizado_por),
    updated_at: isSafeLightweightRef(s.updated_at) ? s.updated_at.trim() : null,
    created_at: s.created_at,
  };
}

export function saveCachedSocios(socios: Socio[]): void {
  cleanupLegacyBase64Storage();
  // Strip any accidental base64 strings or oversized refs before saving lightweight structured records
  const lightweight = socios.map(toLightweightSocio);
  safeSetStorage(SOCIOS_CACHE_KEY, JSON.stringify(lightweight));
}

export function upsertCachedSocio(socio: Socio): void {
  const current = loadCachedSocios();
  const exists = current.some((s) => s.id === socio.id);
  const next = exists
    ? current.map((s) => (s.id === socio.id ? socio : s))
    : [socio, ...current];
  saveCachedSocios(next);
}

export function removeCachedSocio(
  socioId: string,
  qrToken?: string | null,
  fichaPath?: string | null
): void {
  const current = loadCachedSocios();
  saveCachedSocios(current.filter((s) => s.id !== socioId));
  memoryFotoById.delete(socioId);
  if (qrToken) {
    memoryFotoByToken.delete(qrToken);
  }
  if (fichaPath) {
    memoryFichaByPath.delete(fichaPath);
  }
}

export function loadCachedSocios(): Socio[] {
  cleanupLegacyBase64Storage();
  const raw = safeGetStorage(SOCIOS_CACHE_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Socio[]).map(toLightweightSocio) : [];
  } catch {
    return [];
  }
}

export function saveCachedPagos(pagos: Pago[]): void {
  const compact = pagos.slice(0, 400).map((p) => ({
    id: p.id,
    socio_id: p.socio_id,
    monto: Number(p.monto) || 0,
    metodo: p.metodo,
    fecha_pago: p.fecha_pago,
    registrado_por: sanitizeTraceLabel(p.registrado_por),
  }));
  safeSetStorage(PAGOS_CACHE_KEY, JSON.stringify(compact));
}

export function upsertCachedPago(pago: Pago): void {
  const current = loadCachedPagos();
  const next = [pago, ...current.filter((p) => p.id !== pago.id)];
  saveCachedPagos(next);
}

export function loadCachedPagos(): Pago[] {
  const raw = safeGetStorage(PAGOS_CACHE_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Pago[]) : [];
  } catch {
    return [];
  }
}

export function saveCachedAccesos(accesos: Acceso[]): void {
  // Keep latest 150 recent check-ins in lightweight local backup cache
  const compact = accesos.slice(0, 150).map((a) => ({
    id: a.id,
    socio_id: a.socio_id,
    socio_nombre: a.socio_nombre,
    qr_token: a.qr_token,
    permitido: Boolean(a.permitido),
    motivo: a.motivo,
    fecha_acceso: a.fecha_acceso,
    registrado_por: sanitizeTraceLabel(a.registrado_por),
  }));
  safeSetStorage(ACCESOS_CACHE_KEY, JSON.stringify(compact));
}

export function loadCachedAccesos(): Acceso[] {
  const raw = safeGetStorage(ACCESOS_CACHE_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Acceso[]) : [];
  } catch {
    return [];
  }
}

export function appendCachedAcceso(acceso: Acceso): void {
  const current = loadCachedAccesos();
  const deduped = [acceso, ...current.filter((a) => a.id !== acceso.id)];
  saveCachedAccesos(deduped);
}

/**
 * Stores member photo ONLY in session memory (never in localStorage).
 */
export function saveCachedSocioPhoto(
  socioId: string,
  qrToken: string,
  dataUrl: string
): void {
  if (!dataUrl) return;
  memoryFotoById.set(socioId, dataUrl);
  if (qrToken) {
    memoryFotoByToken.set(qrToken, dataUrl);
  }
}

export function loadCachedSocioPhoto(socioId?: string | null, qrToken?: string | null): string | null {
  if (socioId) {
    const mem = memoryFotoById.get(socioId);
    if (mem) return mem;
  }
  if (qrToken) {
    const memTok = memoryFotoByToken.get(qrToken);
    if (memTok) return memTok;
  }
  return null;
}

/**
 * Stores medical waiver preview ONLY in session memory (never in localStorage).
 */
export function saveCachedFicha(fichaPath: string, dataUrl: string): void {
  if (!fichaPath || !dataUrl) return;
  memoryFichaByPath.set(fichaPath, dataUrl);
}

export function loadCachedFicha(fichaPath: string): string | null {
  if (!fichaPath) return null;
  return memoryFichaByPath.get(fichaPath) || null;
}

export function removeCachedSocioPhoto(socioId: string, qrToken?: string | null): void {
  memoryFotoById.delete(socioId);
  if (qrToken) {
    memoryFotoByToken.delete(qrToken);
  }
}

export function removeCachedFicha(fichaPath?: string | null): void {
  if (fichaPath) {
    memoryFichaByPath.delete(fichaPath);
  }
}
