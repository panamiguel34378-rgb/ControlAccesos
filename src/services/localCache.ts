import { Acceso, Socio } from '../types/gym';

const SOCIOS_CACHE_KEY = 'forza_cache_socios_v1';
const ACCESOS_CACHE_KEY = 'forza_cache_accesos_v1';
const FOTO_TOKEN_INDEX_KEY = 'forza_cache_foto_token_index_v1';
const FOTO_KEY_PREFIX = 'forza_cache_foto_';
const FICHA_KEY_PREFIX = 'forza_cache_ficha_';

// In-memory mirrors for zero-latency reads even if localStorage quota is tight
const memoryFotoById = new Map<string, string>();
const memoryFotoByToken = new Map<string, string>();
const memoryFichaByPath = new Map<string, string>();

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

export function saveCachedSocios(socios: Socio[]): void {
  safeSetStorage(SOCIOS_CACHE_KEY, JSON.stringify(socios));
}

export function loadCachedSocios(): Socio[] {
  const raw = safeGetStorage(SOCIOS_CACHE_KEY);
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Socio[]) : [];
  } catch {
    return [];
  }
}

export function saveCachedAccesos(accesos: Acceso[]): void {
  // Keep latest 300 check-ins in local backup cache
  safeSetStorage(ACCESOS_CACHE_KEY, JSON.stringify(accesos.slice(0, 300)));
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

  safeSetStorage(`${FOTO_KEY_PREFIX}${socioId}`, dataUrl);

  if (qrToken) {
    const indexRaw = safeGetStorage(FOTO_TOKEN_INDEX_KEY);
    let index: Record<string, string> = {};
    if (indexRaw) {
      try {
        index = JSON.parse(indexRaw) as Record<string, string>;
      } catch {
        index = {};
      }
    }
    index[qrToken] = socioId;
    safeSetStorage(FOTO_TOKEN_INDEX_KEY, JSON.stringify(index));
  }
}

export function loadCachedSocioPhoto(socioId?: string | null, qrToken?: string | null): string | null {
  if (socioId) {
    const mem = memoryFotoById.get(socioId);
    if (mem) return mem;
    const stored = safeGetStorage(`${FOTO_KEY_PREFIX}${socioId}`);
    if (stored) {
      memoryFotoById.set(socioId, stored);
      return stored;
    }
  }

  if (qrToken) {
    const memTok = memoryFotoByToken.get(qrToken);
    if (memTok) return memTok;
    const indexRaw = safeGetStorage(FOTO_TOKEN_INDEX_KEY);
    if (indexRaw) {
      try {
        const index = JSON.parse(indexRaw) as Record<string, string>;
        const mappedId = index[qrToken];
        if (mappedId) {
          const stored = safeGetStorage(`${FOTO_KEY_PREFIX}${mappedId}`);
          if (stored) {
            memoryFotoById.set(mappedId, stored);
            memoryFotoByToken.set(qrToken, stored);
            return stored;
          }
        }
      } catch {
        // ignore malformed index
      }
    }
  }

  return null;
}

export function saveCachedFicha(fichaPath: string, dataUrl: string): void {
  if (!fichaPath || !dataUrl) return;
  memoryFichaByPath.set(fichaPath, dataUrl);
  safeSetStorage(`${FICHA_KEY_PREFIX}${fichaPath}`, dataUrl);
}

export function loadCachedFicha(fichaPath: string): string | null {
  if (!fichaPath) return null;
  const mem = memoryFichaByPath.get(fichaPath);
  if (mem) return mem;
  const stored = safeGetStorage(`${FICHA_KEY_PREFIX}${fichaPath}`);
  if (stored) {
    memoryFichaByPath.set(fichaPath, stored);
    return stored;
  }
  return null;
}
