import { createMockGymData } from '../data/mockGymData';
import {
  Acceso,
  AdminSession,
  CarnetPublico,
  MetodoPago,
  Pago,
  Socio,
} from '../types/gym';
import {
  addDaysISO,
  diffDaysFromToday,
  getTodayISO,
  isSameLocalDay,
  isValidISODate,
  sanitizeNombre,
  sanitizePhone,
  sanitizeQrToken,
} from '../utils/dates';
import {
  appendCachedAcceso,
  loadCachedAccesos,
  loadCachedFicha,
  loadCachedPagos,
  loadCachedSocioPhoto,
  loadCachedSocios,
  loadGymSettings,
  saveCachedAccesos,
  saveCachedFicha,
  saveCachedPagos,
  saveCachedSocioPhoto,
  saveCachedSocios,
  setSessionGymLogo,
} from './localCache';
import { isSupabaseConfigured, supabase } from './supabaseClient';

const DEMO_SESSION_KEY = 'nitrix_demo_session';
const FICHAS_BUCKET = 'fichas-medicas';
const FOTOS_BUCKET = 'fotos-socios';
const SIGNED_URL_TTL_SECONDS = 60;

// In-memory store initialized lazily for fallback mode
let memoryStore: {
  socios: Socio[];
  pagos: Pago[];
  accesos: Acceso[];
} | null = null;

function getMemoryStore() {
  if (!memoryStore) {
    const cachedSocios = loadCachedSocios();
    const cachedPagos = loadCachedPagos();
    const cachedAccesos = loadCachedAccesos();
    const seed = createMockGymData();
    memoryStore = {
      socios: cachedSocios.length > 0 ? cachedSocios : seed.socios,
      pagos: cachedPagos.length > 0 ? cachedPagos : seed.pagos,
      accesos: cachedAccesos.length > 0 ? cachedAccesos : seed.accesos,
    };
    if (cachedSocios.length === 0) {
      saveCachedSocios(memoryStore.socios);
    }
    if (cachedPagos.length === 0) {
      saveCachedPagos(memoryStore.pagos);
    }
    if (cachedAccesos.length === 0) {
      saveCachedAccesos(memoryStore.accesos);
    }
  }
  return memoryStore;
}

function generateToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

function parseStorageRef(ref: string, defaultBucket: string): { bucket: string; path: string } {
  const colonIdx = ref.indexOf(':');
  if (colonIdx > 0) {
    return {
      bucket: ref.slice(0, colonIdx),
      path: ref.slice(colonIdx + 1),
    };
  }
  return { bucket: defaultBucket, path: ref };
}

export async function getActiveSession(): Promise<AdminSession | null> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase.auth.getSession();
      if (error || !data.session?.user) return null;
      return {
        userId: data.session.user.id,
        email: data.session.user.email || 'admin@nitrix.com',
        mode: 'supabase',
      };
    } catch {
      return null;
    }
  }

  try {
    const raw = window.sessionStorage.getItem(DEMO_SESSION_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as AdminSession;
  } catch {
    return null;
  }
}

export async function signInAdmin(
  email: string,
  password: string
): Promise<{ session: AdminSession | null; error: string | null }> {
  const cleanEmail = email.trim();
  if (isSupabaseConfigured && supabase) {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: cleanEmail,
      password,
    });
    if (error || !data.user) {
      return {
        session: null,
        error: error?.message || 'Credenciales inválidas. Verificá tu email y contraseña.',
      };
    }
    return {
      session: {
        userId: data.user.id,
        email: data.user.email || cleanEmail,
        mode: 'supabase',
      },
      error: null,
    };
  }

  const demoSession: AdminSession = {
    userId: 'demo-admin',
    email: cleanEmail || 'recepcion@nitrix.local',
    mode: 'demo',
  };
  try {
    window.sessionStorage.setItem(DEMO_SESSION_KEY, JSON.stringify(demoSession));
  } catch {
    // ignore storage quota errors
  }
  return { session: demoSession, error: null };
}

export async function signOutAdmin(): Promise<void> {
  if (isSupabaseConfigured && supabase) {
    await supabase.auth.signOut();
    return;
  }
  try {
    window.sessionStorage.removeItem(DEMO_SESSION_KEY);
  } catch {
    // ignore
  }
}

export async function fetchGymDashboardData(): Promise<{
  socios: Socio[];
  pagos: Pago[];
  accesos: Acceso[];
  fromCache?: boolean;
}> {
  if (isSupabaseConfigured && supabase) {
    try {
      const now = new Date();
      const startOfMonth = new Date(now.getFullYear(), now.getMonth(), 1, 0, 0, 0, 0);
      const days30Ago = new Date(Date.now() - 30 * 86400000);
      const pagosSince = (startOfMonth < days30Ago ? startOfMonth : days30Ago).toISOString();
      const accesosSince = new Date(Date.now() - 14 * 86400000).toISOString();

      const [sociosRes, pagosRes, accesosRes] = await Promise.all([
        supabase.from('socios').select('*').order('created_at', { ascending: false }),
        supabase.from('pagos').select('*').gte('fecha_pago', pagosSince).order('fecha_pago', { ascending: false }),
        supabase.from('accesos').select('*').gte('fecha_acceso', accesosSince).order('fecha_acceso', { ascending: false }),
      ]);

      if (sociosRes.error) throw new Error(sociosRes.error.message);
      if (pagosRes.error) throw new Error(pagosRes.error.message);
      if (accesosRes.error) throw new Error(accesosRes.error.message);

      const socios = ((sociosRes.data || []) as Socio[]).map((s) => {
        const localFoto = loadCachedSocioPhoto(s.id, s.qr_token);
        return {
          ...s,
          foto_url: s.foto_url || (localFoto ? 'session-memory' : null),
        };
      });

      const pagos = (pagosRes.data || []) as Pago[];
      const socioMap = new Map(socios.map((s) => [s.id, s.nombre]));
      const accesos = ((accesosRes.data || []) as Acceso[]).map((a) => ({
        ...a,
        socio_nombre: a.socio_id ? socioMap.get(a.socio_id) : undefined,
      }));

      saveCachedSocios(socios);
      saveCachedPagos(pagos);
      saveCachedAccesos(accesos);

      return {
        socios,
        pagos,
        accesos,
      };
    } catch (err) {
      // Fallback gracefully to localStorage backup cache when Supabase fails/times out
      const cachedSocios = loadCachedSocios();
      const cachedPagos = loadCachedPagos();
      const cachedAccesos = loadCachedAccesos();
      if (cachedSocios.length > 0) {
        return {
          socios: cachedSocios,
          pagos: cachedPagos,
          accesos: cachedAccesos,
          fromCache: true,
        };
      }
      throw err;
    }
  }

  const store = getMemoryStore();
  return {
    socios: [...store.socios],
    pagos: [...store.pagos],
    accesos: [...store.accesos],
  };
}

async function tryUploadSocioPhotoToStorage(
  socioId: string,
  fotoBlob: Blob
): Promise<string | null> {
  if (!isSupabaseConfigured || !supabase) return null;

  // 1. Primary bucket: fotos-socios
  const primaryPath = `${socioId}.jpg`;
  try {
    const { error } = await supabase.storage
      .from(FOTOS_BUCKET)
      .upload(primaryPath, fotoBlob, {
        contentType: 'image/jpeg',
        upsert: true,
      });
    if (!error) {
      return `${FOTOS_BUCKET}:${primaryPath}`;
    }
  } catch {
    // Continue to fallback bucket
  }

  // 2. Fallback bucket: fichas-medicas/fotos/{id}.jpg
  const fallbackPath = `fotos/${socioId}.jpg`;
  try {
    const { error } = await supabase.storage
      .from(FICHAS_BUCKET)
      .upload(fallbackPath, fotoBlob, {
        contentType: 'image/jpeg',
        upsert: true,
      });
    if (!error) {
      return `${FICHAS_BUCKET}:${fallbackPath}`;
    }
  } catch {
    // Non-blocking: local cache handles photo persistence
  }

  return null;
}

export async function createSocioWithPayment(input: {
  nombre: string;
  telefono: string;
  monto: number;
  metodo: MetodoPago;
  fechaVencimiento?: string;
  registrarPagoHoy?: boolean;
  fichaBlob?: Blob | null;
  fichaDataUrl?: string | null;
  fotoBlob?: Blob | null;
  fotoDataUrl?: string | null;
}): Promise<{ socio: Socio; pago: Pago | null }> {
  const cleanNombre = sanitizeNombre(input.nombre);
  const cleanTelefono = sanitizePhone(input.telefono);
  const shouldChargeToday = input.registrarPagoHoy !== false;

  if (cleanNombre.length < 2) {
    throw new Error('El nombre debe tener al menos 2 caracteres.');
  }
  if (cleanTelefono.length < 10 || cleanTelefono.length > 15) {
    throw new Error('El teléfono debe tener entre 10 y 15 dígitos.');
  }
  if (
    shouldChargeToday &&
    (!Number.isFinite(input.monto) || input.monto < 0 || input.monto > 10_000_000)
  ) {
    throw new Error('El monto ingresado está fuera de rango.');
  }

  const today = getTodayISO();
  const requestedVenc = input.fechaVencimiento?.trim();
  if (requestedVenc && !isValidISODate(requestedVenc)) {
    throw new Error('La fecha de vencimiento ingresada no es válida.');
  }
  const fechaVencimiento = requestedVenc || addDaysISO(today, 30);
  const qrToken = generateToken();
  const nowISO = new Date().toISOString();

  if (isSupabaseConfigured && supabase) {
    const { data: socioData, error: socioError } = await supabase
      .from('socios')
      .insert({
        nombre: cleanNombre,
        telefono: cleanTelefono,
        fecha_vencimiento: fechaVencimiento,
        qr_token: qrToken,
      })
      .select()
      .single();

    if (socioError || !socioData) {
      throw new Error(socioError?.message || 'Error al crear socio');
    }

    let createdSocio = socioData as Socio;

    // Upload member identity photo without blocking registration if Storage/DB column fails
    if (input.fotoDataUrl) {
      saveCachedSocioPhoto(createdSocio.id, createdSocio.qr_token, input.fotoDataUrl);
    }
    if (input.fotoBlob) {
      const storageRef = await tryUploadSocioPhotoToStorage(createdSocio.id, input.fotoBlob);
      if (storageRef) {
        try {
          const { data: updatedPhotoSocio } = await supabase
            .from('socios')
            .update({ foto_url: storageRef })
            .eq('id', createdSocio.id)
            .select()
            .single();
          if (updatedPhotoSocio) {
            createdSocio = updatedPhotoSocio as Socio;
          } else {
            createdSocio = { ...createdSocio, foto_url: storageRef };
          }
        } catch {
          createdSocio = { ...createdSocio, foto_url: 'session-memory' };
        }
      } else if (input.fotoDataUrl) {
        createdSocio = { ...createdSocio, foto_url: 'session-memory' };
      }
    }

    // Optional medical waiver photo
    if (input.fichaBlob) {
      const storagePath = `${createdSocio.id}.jpg`;
      if (input.fichaDataUrl) {
        saveCachedFicha(storagePath, input.fichaDataUrl);
      }
      try {
        const { error: uploadError } = await supabase.storage
          .from(FICHAS_BUCKET)
          .upload(storagePath, input.fichaBlob, {
            contentType: 'image/jpeg',
            upsert: true,
          });

        if (!uploadError) {
          const { data: updatedData } = await supabase
            .from('socios')
            .update({ ficha_url: storagePath })
            .eq('id', createdSocio.id)
            .select()
            .single();
          if (updatedData) {
            createdSocio = {
              ...(updatedData as Socio),
              foto_url: (updatedData as Socio).foto_url || createdSocio.foto_url || null,
            };
          }
        }
      } catch {
        // Fallback cache preserved
      }
    }

    let createdPago: Pago | null = null;
    if (shouldChargeToday) {
      const { data: pagoData, error: pagoError } = await supabase
        .from('pagos')
        .insert({
          socio_id: createdSocio.id,
          monto: input.monto,
          metodo: input.metodo,
          fecha_pago: nowISO,
        })
        .select()
        .single();

      if (pagoError || !pagoData) {
        throw new Error(pagoError?.message || 'Socio creado, pero falló el registro de pago');
      }
      createdPago = pagoData as Pago;
      saveCachedPagos([createdPago, ...loadCachedPagos()]);
    }

    const nextCache = [createdSocio, ...loadCachedSocios().filter((s) => s.id !== createdSocio.id)];
    saveCachedSocios(nextCache);

    return {
      socio: createdSocio,
      pago: createdPago,
    };
  }

  const store = getMemoryStore();
  const socioId = `socio-${generateToken()}`;
  let fichaUrl: string | null = null;
  let fotoUrl: string | null = null;

  if (input.fichaDataUrl) {
    fichaUrl = `${socioId}.jpg`;
    saveCachedFicha(fichaUrl, input.fichaDataUrl);
  }

  if (input.fotoDataUrl) {
    fotoUrl = 'session-memory';
    saveCachedSocioPhoto(socioId, qrToken, input.fotoDataUrl);
  }

  const socio: Socio = {
    id: socioId,
    nombre: cleanNombre,
    telefono: cleanTelefono,
    fecha_vencimiento: fechaVencimiento,
    qr_token: qrToken,
    ficha_url: fichaUrl,
    foto_url: fotoUrl,
    created_at: nowISO,
  };

  let pago: Pago | null = null;
  if (shouldChargeToday) {
    pago = {
      id: `pago-${generateToken()}`,
      socio_id: socio.id,
      monto: input.monto,
      metodo: input.metodo,
      fecha_pago: nowISO,
    };
    store.pagos = [pago, ...store.pagos];
    saveCachedPagos(store.pagos);
  }

  store.socios = [socio, ...store.socios];
  saveCachedSocios(store.socios);

  return { socio, pago };
}

export async function uploadSocioPhoto(input: {
  socio: Socio;
  fotoBlob: Blob;
  fotoDataUrl: string;
}): Promise<Socio> {
  // Always persist in localStorage + memory immediately so it never blocks
  saveCachedSocioPhoto(input.socio.id, input.socio.qr_token, input.fotoDataUrl);

  if (isSupabaseConfigured && supabase) {
    const storageRef = await tryUploadSocioPhotoToStorage(input.socio.id, input.fotoBlob);
    if (storageRef) {
      try {
        const { data: updatedData } = await supabase
          .from('socios')
          .update({ foto_url: storageRef })
          .eq('id', input.socio.id)
          .select()
          .single();

        if (updatedData) {
          const res = updatedData as Socio;
          saveCachedSocios(
            loadCachedSocios().map((s) => (s.id === res.id ? res : s))
          );
          return res;
        }
      } catch {
        // Fallback to local-cache ref below
      }
    }

    const fallbackSocio: Socio = {
      ...input.socio,
      foto_url: storageRef || 'session-memory',
    };
    saveCachedSocios(
      loadCachedSocios().map((s) => (s.id === fallbackSocio.id ? fallbackSocio : s))
    );
    return fallbackSocio;
  }

  const store = getMemoryStore();
  const updatedSocio: Socio = {
    ...input.socio,
    foto_url: 'session-memory',
  };
  store.socios = store.socios.map((s) => (s.id === updatedSocio.id ? updatedSocio : s));
  saveCachedSocios(store.socios);
  return updatedSocio;
}

export async function resolveSocioPhotoUrl(socio: Socio | null): Promise<string | null> {
  if (!socio) return null;

  // Check instant in-session memory by id or qr_token
  const sessionPhoto = loadCachedSocioPhoto(socio.id, socio.qr_token);

  if (
    isSupabaseConfigured &&
    supabase &&
    socio.foto_url &&
    socio.foto_url !== 'session-memory' &&
    socio.foto_url !== 'local-cache'
  ) {
    if (socio.foto_url.startsWith('data:image/')) {
      return socio.foto_url;
    }
    try {
      const { bucket, path } = parseStorageRef(socio.foto_url, FOTOS_BUCKET);
      const { data, error } = await supabase.storage
        .from(bucket)
        .createSignedUrl(path, SIGNED_URL_TTL_SECONDS);

      if (!error && data?.signedUrl) {
        return data.signedUrl;
      }
    } catch {
      // Fallback to in-session memory photo below
    }
  }

  return sessionPhoto;
}

export async function uploadGymLogo(
  logoBlob: Blob,
  logoDataUrl: string
): Promise<string> {
  setSessionGymLogo(logoDataUrl);

  if (isSupabaseConfigured && supabase) {
    const logoPath = 'gym-assets/nitrix-logo.png';
    try {
      const { error } = await supabase.storage
        .from(FOTOS_BUCKET)
        .upload(logoPath, logoBlob, {
          contentType: 'image/png',
          upsert: true,
        });
      if (!error) {
        return `${FOTOS_BUCKET}:${logoPath}`;
      }
    } catch {
      // Fallback to session-memory ref
    }
  }

  return 'session-memory';
}

export async function resolveGymLogoUrl(logoRef: string | null): Promise<string | null> {
  if (!logoRef || logoRef === 'session-memory' || logoRef.startsWith('data:')) {
    return null;
  }
  if (!logoRef.includes(':') || logoRef.startsWith('http://') || logoRef.startsWith('https://') || logoRef.startsWith('/')) {
    return logoRef;
  }
  if (isSupabaseConfigured && supabase) {
    try {
      const { bucket, path } = parseStorageRef(logoRef, FOTOS_BUCKET);
      const { data, error } = await supabase.storage
        .from(bucket)
        .createSignedUrl(path, SIGNED_URL_TTL_SECONDS);
      if (!error && data?.signedUrl) {
        return data.signedUrl;
      }
    } catch {
      // ignore
    }
  }
  return null;
}

export async function uploadSocioFicha(input: {
  socio: Socio;
  fichaBlob: Blob;
  fichaDataUrl?: string;
}): Promise<Socio> {
  const storagePath = `${input.socio.id}.jpg`;

  if (input.fichaDataUrl) {
    saveCachedFicha(storagePath, input.fichaDataUrl);
  }

  if (isSupabaseConfigured && supabase) {
    const { error: uploadError } = await supabase.storage
      .from(FICHAS_BUCKET)
      .upload(storagePath, input.fichaBlob, {
        contentType: 'image/jpeg',
        upsert: true,
      });

    if (uploadError) {
      throw new Error(`Error al subir la ficha médica: ${uploadError.message}`);
    }

    const { data: updatedData, error: updateError } = await supabase
      .from('socios')
      .update({ ficha_url: storagePath })
      .eq('id', input.socio.id)
      .select()
      .single();

    if (updateError || !updatedData) {
      throw new Error(updateError?.message || 'No se pudo actualizar la ficha del socio.');
    }

    const res = updatedData as Socio;
    saveCachedSocios(loadCachedSocios().map((s) => (s.id === res.id ? res : s)));
    return res;
  }

  const store = getMemoryStore();
  const updatedSocio: Socio = {
    ...input.socio,
    ficha_url: storagePath,
  };
  store.socios = store.socios.map((s) => (s.id === updatedSocio.id ? updatedSocio : s));
  saveCachedSocios(store.socios);
  return updatedSocio;
}

export async function getFichaSignedUrl(fichaPath: string): Promise<string> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { bucket, path } = parseStorageRef(fichaPath, FICHAS_BUCKET);
      const { data, error } = await supabase.storage
        .from(bucket)
        .createSignedUrl(path, SIGNED_URL_TTL_SECONDS);

      if (!error && data?.signedUrl) {
        return data.signedUrl;
      }
    } catch {
      // Fall through to local cache
    }
  }

  const cached = loadCachedFicha(fichaPath);
  if (cached) {
    return cached;
  }
  throw new Error('No se pudo obtener la imagen de la ficha médica.');
}

export async function renewSocioMembership(input: {
  socio: Socio;
  monto: number;
  metodo: MetodoPago;
  fechaVencimiento?: string;
}): Promise<{ socio: Socio; pago: Pago }> {
  if (!Number.isFinite(input.monto) || input.monto < 0 || input.monto > 10_000_000) {
    throw new Error('El monto de renovación está fuera de rango.');
  }

  const today = getTodayISO();
  const baseDate =
    input.socio.fecha_vencimiento >= today ? input.socio.fecha_vencimiento : today;
  const requestedVenc = input.fechaVencimiento?.trim();
  if (requestedVenc && !isValidISODate(requestedVenc)) {
    throw new Error('La nueva fecha de vencimiento ingresada no es válida.');
  }
  const newFechaVencimiento = requestedVenc || addDaysISO(baseDate, 30);
  const nowISO = new Date().toISOString();

  if (isSupabaseConfigured && supabase) {
    const { data: socioData, error: socioError } = await supabase
      .from('socios')
      .update({ fecha_vencimiento: newFechaVencimiento })
      .eq('id', input.socio.id)
      .select()
      .single();

    if (socioError || !socioData) {
      throw new Error(socioError?.message || 'Error al renovar cuota');
    }

    const { data: pagoData, error: pagoError } = await supabase
      .from('pagos')
      .insert({
        socio_id: input.socio.id,
        monto: input.monto,
        metodo: input.metodo,
        fecha_pago: nowISO,
      })
      .select()
      .single();

    if (pagoError || !pagoData) {
      throw new Error(pagoError?.message || 'Vencimiento actualizado, pero falló el pago');
    }

    const updated = {
      ...(socioData as Socio),
      foto_url: (socioData as Socio).foto_url || input.socio.foto_url || null,
    };
    const savedPago = pagoData as Pago;
    saveCachedSocios(loadCachedSocios().map((s) => (s.id === updated.id ? updated : s)));
    saveCachedPagos([savedPago, ...loadCachedPagos()]);

    return {
      socio: updated,
      pago: savedPago,
    };
  }

  const store = getMemoryStore();
  const updatedSocio: Socio = {
    ...input.socio,
    fecha_vencimiento: newFechaVencimiento,
  };
  store.socios = store.socios.map((s) => (s.id === updatedSocio.id ? updatedSocio : s));
  saveCachedSocios(store.socios);

  const pago: Pago = {
    id: `pago-${generateToken()}`,
    socio_id: updatedSocio.id,
    monto: input.monto,
    metodo: input.metodo,
    fecha_pago: nowISO,
  };
  store.pagos = [pago, ...store.pagos];
  saveCachedPagos(store.pagos);

  return { socio: updatedSocio, pago };
}

export interface TotemCheckOutcome {
  kind: 'granted' | 'denied' | 'rescan_warning' | 'invalid_token';
  permitido: boolean;
  socio: Socio | null;
  photoUrl: string | null;
  dias: number;
  motivo: string;
  previousEntryTime?: string;
  previousEntriesToday?: number;
  acceso?: Acceso;
}

export async function evaluateTotemScan(
  rawToken: string,
  knownSocios: Socio[],
  knownAccesos: Acceso[]
): Promise<TotemCheckOutcome> {
  const cleanToken = sanitizeQrToken(rawToken);
  if (!cleanToken) {
    return {
      kind: 'invalid_token',
      permitido: false,
      socio: null,
      photoUrl: null,
      dias: 0,
      motivo: 'Código QR inválido o vacío',
    };
  }

  const today = getTodayISO();
  const nowISO = new Date().toISOString();

  // 1. Resolve member from active state, then localStorage backup cache, then Supabase
  let matchedSocio: Socio | null =
    knownSocios.find((s) => s.qr_token === cleanToken) || null;

  if (!matchedSocio) {
    const cached = loadCachedSocios();
    matchedSocio = cached.find((s) => s.qr_token === cleanToken) || null;
  }

  if (!matchedSocio && isSupabaseConfigured && supabase) {
    try {
      const { data } = await supabase
        .from('socios')
        .select('*')
        .eq('qr_token', cleanToken)
        .maybeSingle();
      if (data) {
        matchedSocio = data as Socio;
      }
    } catch {
      // Offline / network error gracefully stays on local backup
    }
  }

  if (!matchedSocio) {
    const motivo = 'QR no reconocido';
    const acceso = await persistAcceso({
      socio_id: null,
      socio_nombre: 'Desconocido',
      qr_token: cleanToken,
      permitido: false,
      motivo,
      fecha_acceso: nowISO,
    });
    return {
      kind: 'denied',
      permitido: false,
      socio: null,
      photoUrl: null,
      dias: 0,
      motivo,
      acceso,
    };
  }

  const photoUrl = await resolveSocioPhotoUrl(matchedSocio);
  const dias = diffDaysFromToday(matchedSocio.fecha_vencimiento);
  const isUpToDate = matchedSocio.fecha_vencimiento >= today;

  if (!isUpToDate) {
    const motivo = `Cuota vencida (hace ${Math.abs(dias)} días)`;
    const acceso = await persistAcceso({
      socio_id: matchedSocio.id,
      socio_nombre: matchedSocio.nombre,
      qr_token: matchedSocio.qr_token,
      permitido: false,
      motivo,
      fecha_acceso: nowISO,
    });
    return {
      kind: 'denied',
      permitido: false,
      socio: matchedSocio,
      photoUrl,
      dias,
      motivo,
      acceso,
    };
  }

  // 2. Check for previous permitted entry TODAY (state + localStorage + Supabase)
  const combinedAccesos = new Map<string, Acceso>();
  for (const a of loadCachedAccesos()) combinedAccesos.set(a.id, a);
  for (const a of knownAccesos) combinedAccesos.set(a.id, a);

  let previousTodayEntries = Array.from(combinedAccesos.values()).filter(
    (a) =>
      a.permitido &&
      (a.socio_id === matchedSocio!.id || a.qr_token === matchedSocio!.qr_token) &&
      isSameLocalDay(a.fecha_acceso, today)
  );

  if (previousTodayEntries.length === 0 && isSupabaseConfigured && supabase) {
    try {
      const startOfDay = new Date();
      startOfDay.setHours(0, 0, 0, 0);
      const { data } = await supabase
        .from('accesos')
        .select('*')
        .eq('socio_id', matchedSocio.id)
        .eq('permitido', true)
        .gte('fecha_acceso', startOfDay.toISOString())
        .order('fecha_acceso', { ascending: false })
        .limit(5);

      if (data && data.length > 0) {
        previousTodayEntries = data as Acceso[];
      }
    } catch {
      // Rely on local cache when offline
    }
  }

  if (previousTodayEntries.length > 0) {
    previousTodayEntries.sort((a, b) => b.fecha_acceso.localeCompare(a.fecha_acceso));
    const latestPrev = previousTodayEntries[0];
    const prevTime = new Date(latestPrev.fecha_acceso).toLocaleTimeString('es-AR', {
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });

    return {
      kind: 'rescan_warning',
      permitido: false,
      socio: matchedSocio,
      photoUrl,
      dias,
      motivo: 'Carnet ya utilizado hoy',
      previousEntryTime: prevTime,
      previousEntriesToday: previousTodayEntries.length,
    };
  }

  // 3. First valid access today -> Grant & Log
  const motivo =
    dias === 0 ? 'Pase activo (vence hoy)' : `Pase activo (quedan ${dias} días)`;
  const acceso = await persistAcceso({
    socio_id: matchedSocio.id,
    socio_nombre: matchedSocio.nombre,
    qr_token: matchedSocio.qr_token,
    permitido: true,
    motivo,
    fecha_acceso: nowISO,
  });

  return {
    kind: 'granted',
    permitido: true,
    socio: matchedSocio,
    photoUrl,
    dias,
    motivo,
    acceso,
  };
}

export async function commitRescanDecision(input: {
  socio: Socio;
  allow: boolean;
}): Promise<Acceso> {
  const nowISO = new Date().toISOString();
  return persistAcceso({
    socio_id: input.socio.id,
    socio_nombre: input.socio.nombre,
    qr_token: input.socio.qr_token,
    permitido: input.allow,
    motivo: input.allow
      ? 'Reingreso autorizado hoy por recepción'
      : 'Bloqueado: carnet ya utilizado hoy',
    fecha_acceso: nowISO,
  });
}

async function persistAcceso(payload: Omit<Acceso, 'id'>): Promise<Acceso> {
  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await supabase
        .from('accesos')
        .insert({
          socio_id: payload.socio_id,
          qr_token: payload.qr_token,
          permitido: payload.permitido,
          motivo: payload.motivo,
          fecha_acceso: payload.fecha_acceso,
        })
        .select()
        .single();

      if (!error && data) {
        const saved: Acceso = {
          ...(data as Acceso),
          socio_nombre: payload.socio_nombre,
        };
        appendCachedAcceso(saved);
        return saved;
      }
    } catch {
      // Fall back to local cache so Totem never hangs on network failure
    }
  }

  const store = getMemoryStore();
  const acceso: Acceso = {
    id: `acc-${generateToken()}`,
    ...payload,
  };
  store.accesos = [acceso, ...store.accesos];
  appendCachedAcceso(acceso);
  return acceso;
}

export async function fetchPublicCarnet(token: string): Promise<CarnetPublico | null> {
  const cleanToken = sanitizeQrToken(token);
  if (!cleanToken) return null;

  if (isSupabaseConfigured && supabase) {
    const { data, error } = await supabase.rpc('obtener_carnet_publico', {
      token: cleanToken,
    });

    if (error) {
      throw new Error(error.message);
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row) return null;
    return row as CarnetPublico;
  }

  const store = getMemoryStore();
  const socio = store.socios.find((s) => s.qr_token === cleanToken);
  if (!socio) return null;

  const dias = diffDaysFromToday(socio.fecha_vencimiento);
  const settings = loadGymSettings();
  return {
    gym_nombre: settings.gymName || 'Nitrix',
    nombre: socio.nombre,
    fecha_vencimiento: socio.fecha_vencimiento,
    qr_token: socio.qr_token,
    activo: dias >= 0,
    dias_restantes: dias,
  };
}
