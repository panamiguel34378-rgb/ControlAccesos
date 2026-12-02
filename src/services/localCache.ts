import { Acceso, GymSettings, Pago, Socio } from '../types/gym';

const SOCIOS_CACHE_KEY = 'nitrix_cache_socios_v1';
const PAGOS_CACHE_KEY = 'nitrix_cache_pagos_v1';
const ACCESOS_CACHE_KEY = 'nitrix_cache_accesos_v1';
const GYM_SETTINGS_KEY = 'nitrix_gym_settings_v1';

export const DEFAULT_GYM_NAME = 'Nitrix';
export const DEFAULT_CUOTA_ESTANDAR = 31000;

// Strictly in-session memory for temporary image previews / offline uploads (NEVER persisted as base64 in localStorage)
const memoryFotoById = new Map<string, string>();
const memoryFotoByToken = new Map<string, string>();
const memoryFichaByPath = new Map<string, string>();
let memorySessionGymLogo: string | null = null;
let legacyCleaned = false;

function isDataUri(value?: string | null): boolean {
  return typeof value === 'string' && value.trim().toLowerCase().startsWith('data:');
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
    const rawLogo =
      typeof parsed.logoUrl === 'string' && parsed.logoUrl.trim().length > 0
        ? parsed.logoUrl.trim()
        : null;
    // Never load or keep data: URI strings from localStorage
    const logoUrl = rawLogo && !isDataUri(rawLogo) ? rawLogo : null;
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
  } else if (settings.logoUrl && settings.logoUrl.trim().length > 0) {
    if (settings.logoUrl !== 'session-memory') {
      memorySessionGymLogo = null;
    }
    persistedLogoUrl = settings.logoUrl.trim().slice(0, 300);
  } else {
    memorySessionGymLogo = null;
    persistedLogoUrl = null;
  }

  const normalized: GymSettings = {
    gymName: cleanName,
    cuotaEstandar,
    logoUrl: persistedLogoUrl,
  };
  safeSetStorage(GYM_SETTINGS_KEY, JSON.stringify(normalized));
  return normalized;
}

export function saveCachedSocios(socios: Socio[]): void {
  cleanupLegacyBase64Storage();
  // Strip any accidental base64 strings before saving lightweight structured records
  const lightweight = socios.map((s) => ({
    ...s,
    foto_url: isDataUri(s.foto_url) ? 'session-memory' : s.foto_url ?? null,
    ficha_url: isDataUri(s.ficha_url) ? null : s.ficha_url ?? null,
  }));
  safeSetStorage(SOCIOS_CACHE_KEY, JSON.stringify(lightweight));
}

export function loadCachedSocios(): Socio[] {
  cleanupLegacyBase64Storage();
  const raw = safeGetStorage(SOCIOS_CACHE_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Socio[]) : [];
  } catch {
    return [];
  }
}

export function saveCachedPagos(pagos: Pago[]): void {
  safeSetStorage(PAGOS_CACHE_KEY, JSON.stringify(pagos.slice(0, 400)));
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
  safeSetStorage(ACCESOS_CACHE_KEY, JSON.stringify(accesos.slice(0, 150)));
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
