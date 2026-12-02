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
  formatDateAR,
  getTodayISO,
  isSameLocalDay,
  isValidISODate,
  normalizeSearchText,
  parseISODateLocal,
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
  removeCachedFicha,
  removeCachedSocio,
  removeCachedSocioPhoto,
  saveCachedAccesos,
  saveCachedFicha,
  saveCachedPagos,
  saveCachedSocioPhoto,
  saveCachedSocios,
  setSessionGymLogo,
  upsertCachedPago,
  upsertCachedSocio,
} from './localCache';
import { isSupabaseConfigured, supabase } from './supabaseClient';

const DEMO_SESSION_KEY = 'nitrix_demo_session';
const FICHAS_BUCKET = 'fichas-medicas';
const FOTOS_BUCKET = 'fotos-socios';
const SIGNED_URL_TTL_SECONDS = 60;
const NETWORK_TIMEOUT_MS = 10_000;
const DOOR_FAST_TIMEOUT_MS = 3_500;
export const HISTORICO_OVERDUE_DAYS = 60;

// Synchronous in-flight locks to prevent duplicate charges/inserts/edits from double-clicks
const createInFlightKeys = new Set<string>();
const renewInFlightIds = new Set<string>();
const updateInFlightIds = new Set<string>();
const deleteInFlightIds = new Set<string>();

function isMissingPromosColumnError(message?: string | null): boolean {
  if (!message) return false;
  return /acepta_promociones/i.test(message);
}

function withTimeout<T>(
  promise: PromiseLike<T>,
  ms: number,
  timeoutMessage = 'Tiempo de espera agotado al conectar con Supabase.'
): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = window.setTimeout(() => {
      reject(new Error(timeoutMessage));
    }, ms);
    Promise.resolve(promise)
      .then((val) => {
        window.clearTimeout(timer);
        resolve(val);
      })
      .catch((err) => {
        window.clearTimeout(timer);
        reject(err);
      });
  });
}

function isValidMetodoPago(metodo: unknown): metodo is MetodoPago {
  return metodo === 'Efectivo' || metodo === 'Transferencia';
}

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

      const [sociosRes, pagosRes, accesosRes] = await withTimeout(
        Promise.all([
          supabase.from('socios').select('*').order('created_at', { ascending: false }),
          supabase
            .from('pagos')
            .select('*')
            .gte('fecha_pago', pagosSince)
            .order('fecha_pago', { ascending: false }),
          supabase
            .from('accesos')
            .select('*')
            .gte('fecha_acceso', accesosSince)
            .order('fecha_acceso', { ascending: false }),
        ]),
        NETWORK_TIMEOUT_MS,
        'La conexión con Supabase tardó demasiado. Verificá tu internet e intentá nuevamente.'
      );

      if (sociosRes.error) throw new Error(sociosRes.error.message);
      if (pagosRes.error) throw new Error(pagosRes.error.message);
      if (accesosRes.error) throw new Error(accesosRes.error.message);

      const cachedPromoById = new Map(
        loadCachedSocios().map((cs) => [cs.id, cs.acepta_promociones !== false])
      );

      const socios = ((sociosRes.data || []) as Socio[]).map((s) => {
        const localFoto = loadCachedSocioPhoto(s.id, s.qr_token);
        return {
          ...s,
          foto_url: s.foto_url || (localFoto ? 'session-memory' : null),
          acepta_promociones:
            typeof s.acepta_promociones === 'boolean'
              ? s.acepta_promociones
              : cachedPromoById.get(s.id) ?? true,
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
  aceptaPromociones?: boolean;
  fichaBlob?: Blob | null;
  fichaDataUrl?: string | null;
  fotoBlob?: Blob | null;
  fotoDataUrl?: string | null;
}): Promise<{ socio: Socio; pago: Pago | null }> {
  const cleanNombre = sanitizeNombre(input.nombre);
  const cleanTelefono = sanitizePhone(input.telefono);
  const shouldChargeToday = input.registrarPagoHoy !== false;
  const aceptaPromociones = input.aceptaPromociones !== false;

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
    throw new Error('El monto ingresado debe ser mayor o igual a 0.');
  }
  if (shouldChargeToday && !isValidMetodoPago(input.metodo)) {
    throw new Error('Seleccioná un método de pago válido (Efectivo o Transferencia).');
  }

  const today = getTodayISO();
  const requestedVenc = input.fechaVencimiento?.trim();
  if (requestedVenc && !isValidISODate(requestedVenc)) {
    throw new Error('La fecha de vencimiento ingresada no es válida.');
  }
  const fechaVencimiento = requestedVenc || addDaysISO(today, 30);
  const cleanMonto = shouldChargeToday ? Math.round(input.monto * 100) / 100 : 0;

  const lockKey = `${cleanNombre.toLowerCase()}::${cleanTelefono}`;
  if (createInFlightKeys.has(lockKey)) {
    throw new Error('Ya se está registrando este socio. Esperá un instante.');
  }
  createInFlightKeys.add(lockKey);

  try {
    const qrToken = generateToken();
    const nowISO = new Date().toISOString();

    if (isSupabaseConfigured && supabase) {
      let insertRes = await withTimeout(
        supabase
          .from('socios')
          .insert({
            nombre: cleanNombre,
            telefono: cleanTelefono,
            fecha_vencimiento: fechaVencimiento,
            qr_token: qrToken,
            acepta_promociones: aceptaPromociones,
          })
          .select()
          .single(),
        NETWORK_TIMEOUT_MS
      );

      if (insertRes.error && isMissingPromosColumnError(insertRes.error.message)) {
        insertRes = await withTimeout(
          supabase
            .from('socios')
            .insert({
              nombre: cleanNombre,
              telefono: cleanTelefono,
              fecha_vencimiento: fechaVencimiento,
              qr_token: qrToken,
            })
            .select()
            .single(),
          NETWORK_TIMEOUT_MS
        );
      }

      if (insertRes.error || !insertRes.data) {
        throw new Error(insertRes.error?.message || 'Error al crear socio');
      }

      let createdSocio: Socio = {
        ...(insertRes.data as Socio),
        acepta_promociones:
          typeof (insertRes.data as Socio).acepta_promociones === 'boolean'
            ? (insertRes.data as Socio).acepta_promociones
            : aceptaPromociones,
      };

      // Upload member identity photo without blocking registration if Storage/DB column fails
      if (input.fotoDataUrl) {
        saveCachedSocioPhoto(createdSocio.id, createdSocio.qr_token, input.fotoDataUrl);
      }
      if (input.fotoBlob) {
        const storageRef = await tryUploadSocioPhotoToStorage(createdSocio.id, input.fotoBlob);
        if (storageRef) {
          try {
            const { data: updatedPhotoSocio } = await withTimeout(
              supabase
                .from('socios')
                .update({ foto_url: storageRef })
                .eq('id', createdSocio.id)
                .select()
                .single(),
              NETWORK_TIMEOUT_MS
            );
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
          const { error: uploadError } = await withTimeout(
            supabase.storage
              .from(FICHAS_BUCKET)
              .upload(storagePath, input.fichaBlob, {
                contentType: 'image/jpeg',
                upsert: true,
              }),
            NETWORK_TIMEOUT_MS
          );

          if (!uploadError) {
            const { data: updatedData } = await withTimeout(
              supabase
                .from('socios')
                .update({ ficha_url: storagePath })
                .eq('id', createdSocio.id)
                .select()
                .single(),
              NETWORK_TIMEOUT_MS
            );
            if (updatedData) {
              createdSocio = {
                ...(updatedData as Socio),
                foto_url: (updatedData as Socio).foto_url || createdSocio.foto_url || null,
              };
            }
          }
        } catch {
          // Fallback session-memory preview preserved
        }
      }

      let createdPago: Pago | null = null;
      if (shouldChargeToday) {
        const { data: pagoData, error: pagoError } = await withTimeout(
          supabase
            .from('pagos')
            .insert({
              socio_id: createdSocio.id,
              monto: cleanMonto,
              metodo: input.metodo,
              fecha_pago: nowISO,
            })
            .select()
            .single(),
          NETWORK_TIMEOUT_MS
        );

        if (pagoError || !pagoData) {
          // Best-effort rollback so retrying doesn't create a duplicate member
          let rolledBack = false;
          try {
            const { error: delErr } = await supabase
              .from('socios')
              .delete()
              .eq('id', createdSocio.id);
            if (!delErr) rolledBack = true;
          } catch {
            // RLS may block delete; handled below
          }
          if (!rolledBack) {
            upsertCachedSocio(createdSocio);
            throw new Error(
              `El socio se creó, pero falló el registro del pago (${
                pagoError?.message || 'error de red'
              }). Actualizá la lista y renová su cuota si corresponde.`
            );
          }
          throw new Error(pagoError?.message || 'No se pudo registrar el pago. Intentá nuevamente.');
        }
        createdPago = pagoData as Pago;
        upsertCachedPago(createdPago);
      }

      upsertCachedSocio(createdSocio);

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
      acepta_promociones: aceptaPromociones,
      created_at: nowISO,
    };

    let pago: Pago | null = null;
    if (shouldChargeToday) {
      pago = {
        id: `pago-${generateToken()}`,
        socio_id: socio.id,
        monto: cleanMonto,
        metodo: input.metodo,
        fecha_pago: nowISO,
      };
      store.pagos = [pago, ...store.pagos];
      saveCachedPagos(store.pagos);
    }

    store.socios = [socio, ...store.socios];
    saveCachedSocios(store.socios);

    return { socio, pago };
  } finally {
    createInFlightKeys.delete(lockKey);
  }
}

export async function uploadSocioPhoto(input: {
  socio: Socio;
  fotoBlob: Blob;
  fotoDataUrl: string;
}): Promise<Socio> {
  // Always keep in session memory immediately so it never blocks
  saveCachedSocioPhoto(input.socio.id, input.socio.qr_token, input.fotoDataUrl);

  if (isSupabaseConfigured && supabase) {
    const storageRef = await tryUploadSocioPhotoToStorage(input.socio.id, input.fotoBlob);
    if (storageRef) {
      try {
        const { data: updatedData } = await withTimeout(
          supabase
            .from('socios')
            .update({ foto_url: storageRef })
            .eq('id', input.socio.id)
            .select()
            .single(),
          NETWORK_TIMEOUT_MS
        );

        if (updatedData) {
          const res = updatedData as Socio;
          upsertCachedSocio(res);
          return res;
        }
      } catch {
        // Fallback to session-memory ref below
      }
    }

    const fallbackSocio: Socio = {
      ...input.socio,
      foto_url: storageRef || 'session-memory',
    };
    upsertCachedSocio(fallbackSocio);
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
    upsertCachedSocio(res);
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

async function tryRemoveStorageObject(
  ref: string | null | undefined,
  defaultBucket: string
): Promise<void> {
  if (
    !ref ||
    ref === 'session-memory' ||
    ref === 'local-cache' ||
    ref.startsWith('data:') ||
    !isSupabaseConfigured ||
    !supabase
  ) {
    return;
  }
  try {
    const { bucket, path } = parseStorageRef(ref, defaultBucket);
    await withTimeout(
      supabase.storage.from(bucket).remove([path]),
      DOOR_FAST_TIMEOUT_MS
    );
  } catch {
    // Non-blocking storage cleanup
  }
}

export async function updateSocio(input: {
  socio: Socio;
  nombre: string;
  telefono: string;
  fechaVencimiento: string;
  aceptaPromociones: boolean;
  fotoBlob?: Blob | null;
  fotoDataUrl?: string | null;
  removeFoto?: boolean;
  fichaBlob?: Blob | null;
  fichaDataUrl?: string | null;
  removeFicha?: boolean;
}): Promise<Socio> {
  const cleanNombre = sanitizeNombre(input.nombre);
  const cleanTelefono = sanitizePhone(input.telefono);
  const cleanVenc = input.fechaVencimiento.trim();
  const aceptaPromociones = input.aceptaPromociones !== false;

  if (cleanNombre.length < 2) {
    throw new Error('El nombre debe tener al menos 2 caracteres.');
  }
  if (cleanTelefono.length < 10 || cleanTelefono.length > 15) {
    throw new Error('El teléfono debe tener entre 10 y 15 dígitos.');
  }
  if (!isValidISODate(cleanVenc)) {
    throw new Error('Seleccioná una fecha de vencimiento válida.');
  }

  if (updateInFlightIds.has(input.socio.id)) {
    throw new Error('Ya se están guardando los cambios de este socio.');
  }
  updateInFlightIds.add(input.socio.id);

  try {
    let nextFotoUrl: string | null = input.socio.foto_url ?? null;
    let nextFichaUrl: string | null = input.socio.ficha_url ?? null;

    if (input.removeFoto) {
      removeCachedSocioPhoto(input.socio.id, input.socio.qr_token);
      await tryRemoveStorageObject(input.socio.foto_url, FOTOS_BUCKET);
      nextFotoUrl = null;
    } else if (input.fotoDataUrl) {
      saveCachedSocioPhoto(input.socio.id, input.socio.qr_token, input.fotoDataUrl);
      if (isSupabaseConfigured && supabase && input.fotoBlob) {
        const storageRef = await tryUploadSocioPhotoToStorage(input.socio.id, input.fotoBlob);
        nextFotoUrl = storageRef || 'session-memory';
      } else {
        nextFotoUrl = 'session-memory';
      }
    }

    if (input.removeFicha) {
      removeCachedFicha(input.socio.ficha_url);
      await tryRemoveStorageObject(input.socio.ficha_url, FICHAS_BUCKET);
      nextFichaUrl = null;
    } else if (input.fichaBlob) {
      const storagePath = `${input.socio.id}.jpg`;
      if (input.fichaDataUrl) {
        saveCachedFicha(storagePath, input.fichaDataUrl);
      }
      if (isSupabaseConfigured && supabase) {
        const { error: uploadErr } = await withTimeout(
          supabase.storage
            .from(FICHAS_BUCKET)
            .upload(storagePath, input.fichaBlob, {
              contentType: 'image/jpeg',
              upsert: true,
            }),
          NETWORK_TIMEOUT_MS
        );
        if (uploadErr) {
          throw new Error(`Error al subir la ficha médica: ${uploadErr.message}`);
        }
      }
      nextFichaUrl = storagePath;
    }

    if (isSupabaseConfigured && supabase) {
      const patchWithPromo: Record<string, unknown> = {
        nombre: cleanNombre,
        telefono: cleanTelefono,
        fecha_vencimiento: cleanVenc,
        foto_url: nextFotoUrl,
        ficha_url: nextFichaUrl,
        acepta_promociones: aceptaPromociones,
      };

      let res = await withTimeout(
        supabase
          .from('socios')
          .update(patchWithPromo)
          .eq('id', input.socio.id)
          .select()
          .single(),
        NETWORK_TIMEOUT_MS
      );

      if (res.error && isMissingPromosColumnError(res.error.message)) {
        const { acepta_promociones: _ignored, ...patchWithoutPromo } = patchWithPromo;
        res = await withTimeout(
          supabase
            .from('socios')
            .update(patchWithoutPromo)
            .eq('id', input.socio.id)
            .select()
            .single(),
          NETWORK_TIMEOUT_MS
        );
      }

      if (res.error || !res.data) {
        throw new Error(res.error?.message || 'No se pudieron guardar los cambios del socio.');
      }

      const updated: Socio = {
        ...(res.data as Socio),
        foto_url: (res.data as Socio).foto_url ?? nextFotoUrl,
        ficha_url: (res.data as Socio).ficha_url ?? nextFichaUrl,
        acepta_promociones: aceptaPromociones,
      };
      upsertCachedSocio(updated);
      return updated;
    }

    const store = getMemoryStore();
    const updatedSocio: Socio = {
      ...input.socio,
      nombre: cleanNombre,
      telefono: cleanTelefono,
      fecha_vencimiento: cleanVenc,
      foto_url: nextFotoUrl,
      ficha_url: nextFichaUrl,
      acepta_promociones: aceptaPromociones,
    };
    store.socios = store.socios.map((s) => (s.id === updatedSocio.id ? updatedSocio : s));
    saveCachedSocios(store.socios);
    return updatedSocio;
  } finally {
    updateInFlightIds.delete(input.socio.id);
  }
}

export async function updateSocioPromociones(
  socio: Socio,
  aceptaPromociones: boolean
): Promise<Socio> {
  const nextVal = Boolean(aceptaPromociones);

  if (isSupabaseConfigured && supabase) {
    try {
      const { data, error } = await withTimeout(
        supabase
          .from('socios')
          .update({ acepta_promociones: nextVal })
          .eq('id', socio.id)
          .select()
          .single(),
        NETWORK_TIMEOUT_MS
      );

      if (error) {
        if (isMissingPromosColumnError(error.message)) {
          const fallbackUpdated: Socio = { ...socio, acepta_promociones: nextVal };
          upsertCachedSocio(fallbackUpdated);
          return fallbackUpdated;
        }
        throw new Error(error.message);
      }

      const updated: Socio = {
        ...(data as Socio),
        foto_url: (data as Socio).foto_url ?? socio.foto_url ?? null,
        acepta_promociones: nextVal,
      };
      upsertCachedSocio(updated);
      return updated;
    } catch (err) {
      if (err instanceof Error && isMissingPromosColumnError(err.message)) {
        const fallbackUpdated: Socio = { ...socio, acepta_promociones: nextVal };
        upsertCachedSocio(fallbackUpdated);
        return fallbackUpdated;
      }
      throw err;
    }
  }

  const store = getMemoryStore();
  const updatedSocio: Socio = {
    ...socio,
    acepta_promociones: nextVal,
  };
  store.socios = store.socios.map((s) => (s.id === updatedSocio.id ? updatedSocio : s));
  saveCachedSocios(store.socios);
  return updatedSocio;
}

export async function deleteSocio(socio: Socio): Promise<void> {
  if (deleteInFlightIds.has(socio.id)) {
    throw new Error('Ya se está eliminando este socio.');
  }
  deleteInFlightIds.add(socio.id);

  try {
    if (isSupabaseConfigured && supabase) {
      await Promise.all([
        tryRemoveStorageObject(socio.foto_url, FOTOS_BUCKET),
        tryRemoveStorageObject(socio.ficha_url, FICHAS_BUCKET),
      ]);

      const { error } = await withTimeout(
        supabase.from('socios').delete().eq('id', socio.id),
        NETWORK_TIMEOUT_MS
      );

      if (error) {
        throw new Error(
          `No se pudo eliminar el socio (${error.message}). Verificá los permisos RLS de eliminación.`
        );
      }

      removeCachedSocio(socio.id, socio.qr_token, socio.ficha_url);
      return;
    }

    const store = getMemoryStore();
    store.socios = store.socios.filter((s) => s.id !== socio.id);
    removeCachedSocio(socio.id, socio.qr_token, socio.ficha_url);
  } finally {
    deleteInFlightIds.delete(socio.id);
  }
}

export async function renewSocioMembership(input: {
  socio: Socio;
  monto: number;
  metodo: MetodoPago;
  fechaVencimiento?: string;
}): Promise<{ socio: Socio; pago: Pago }> {
  if (!Number.isFinite(input.monto) || input.monto < 0 || input.monto > 10_000_000) {
    throw new Error('El monto de renovación debe ser mayor o igual a 0.');
  }
  if (!isValidMetodoPago(input.metodo)) {
    throw new Error('Seleccioná un método de pago válido (Efectivo o Transferencia).');
  }

  const today = getTodayISO();
  const suggested = computeSuggestedRenewalDate(input.socio.fecha_vencimiento, today);
  const requestedVenc = input.fechaVencimiento?.trim();
  if (requestedVenc && !isValidISODate(requestedVenc)) {
    throw new Error('La nueva fecha de vencimiento ingresada no es válida.');
  }
  const newFechaVencimiento = requestedVenc || suggested.suggestedDate;
  const cleanMonto = Math.round(input.monto * 100) / 100;

  if (renewInFlightIds.has(input.socio.id)) {
    throw new Error('Ya hay una renovación en curso para este socio.');
  }
  renewInFlightIds.add(input.socio.id);

  try {
    const nowISO = new Date().toISOString();

    if (isSupabaseConfigured && supabase) {
      const { data: socioData, error: socioError } = await withTimeout(
        supabase
          .from('socios')
          .update({ fecha_vencimiento: newFechaVencimiento })
          .eq('id', input.socio.id)
          .select()
          .single(),
        NETWORK_TIMEOUT_MS
      );

      if (socioError || !socioData) {
        throw new Error(socioError?.message || 'Error al renovar cuota');
      }

      const { data: pagoData, error: pagoError } = await withTimeout(
        supabase
          .from('pagos')
          .insert({
            socio_id: input.socio.id,
            monto: cleanMonto,
            metodo: input.metodo,
            fecha_pago: nowISO,
          })
          .select()
          .single(),
        NETWORK_TIMEOUT_MS
      );

      if (pagoError || !pagoData) {
        // Best-effort revert of expiration date if payment insert failed
        try {
          await supabase
            .from('socios')
            .update({ fecha_vencimiento: input.socio.fecha_vencimiento })
            .eq('id', input.socio.id);
        } catch {
          // ignore revert failure
        }
        throw new Error(
          pagoError?.message || 'No se pudo registrar el cobro de la renovación. Intentá nuevamente.'
        );
      }

      const updated = {
        ...(socioData as Socio),
        foto_url: (socioData as Socio).foto_url || input.socio.foto_url || null,
      };
      const savedPago = pagoData as Pago;
      upsertCachedSocio(updated);
      upsertCachedPago(savedPago);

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
      monto: cleanMonto,
      metodo: input.metodo,
      fecha_pago: nowISO,
    };
    store.pagos = [pago, ...store.pagos];
    saveCachedPagos(store.pagos);

    return { socio: updatedSocio, pago };
  } finally {
    renewInFlightIds.delete(input.socio.id);
  }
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
      const { data } = await withTimeout(
        supabase
          .from('socios')
          .select('*')
          .eq('qr_token', cleanToken)
          .maybeSingle(),
        DOOR_FAST_TIMEOUT_MS
      );
      if (data) {
        matchedSocio = data as Socio;
        upsertCachedSocio(matchedSocio);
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

  // If cached record looks expired, do a quick freshness check on Supabase in case renewed at another terminal
  if (matchedSocio.fecha_vencimiento < today && isSupabaseConfigured && supabase) {
    try {
      const { data: freshSocio } = await withTimeout(
        supabase
          .from('socios')
          .select('*')
          .eq('id', matchedSocio.id)
          .maybeSingle(),
        DOOR_FAST_TIMEOUT_MS
      );
      if (freshSocio) {
        matchedSocio = {
          ...(freshSocio as Socio),
          foto_url: (freshSocio as Socio).foto_url || matchedSocio.foto_url || null,
        };
        upsertCachedSocio(matchedSocio);
      }
    } catch {
      // Keep local record when offline/timeout
    }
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
      const { data } = await withTimeout(
        supabase
          .from('accesos')
          .select('*')
          .eq('socio_id', matchedSocio.id)
          .eq('permitido', true)
          .gte('fecha_acceso', startOfDay.toISOString())
          .order('fecha_acceso', { ascending: false })
          .limit(5),
        DOOR_FAST_TIMEOUT_MS
      );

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
      const { data, error } = await withTimeout(
        supabase
          .from('accesos')
          .insert({
            socio_id: payload.socio_id,
            qr_token: payload.qr_token,
            permitido: payload.permitido,
            motivo: payload.motivo,
            fecha_acceso: payload.fecha_acceso,
          })
          .select()
          .single(),
        DOOR_FAST_TIMEOUT_MS
      );

      if (!error && data) {
        const saved: Acceso = {
          ...(data as Acceso),
          socio_nombre: payload.socio_nombre,
        };
        appendCachedAcceso(saved);
        return saved;
      }
    } catch {
      // Fall back to local cache so Control de Acceso never hangs on network failure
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
    const { data, error } = await withTimeout(
      supabase.rpc('obtener_carnet_publico', {
        token: cleanToken,
      }),
      NETWORK_TIMEOUT_MS,
      'No pudimos conectar con el servidor para validar el carnet.'
    );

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

export function countIngresosHoy(
  accesos: Acceso[],
  targetISODate: string = getTodayISO()
): number {
  return accesos.filter(
    (a) => a.permitido && isSameLocalDay(a.fecha_acceso, targetISODate)
  ).length;
}

export function findManualSocioMatches(
  query: string,
  socios: Socio[],
  limit = 6
): Socio[] {
  const trimmed = query.trim();
  if (trimmed.length < 2) return [];
  const q = normalizeSearchText(trimmed);
  const digits = sanitizePhone(trimmed);
  const results: Socio[] = [];
  for (const s of socios) {
    const nameHit = q ? normalizeSearchText(s.nombre).includes(q) : false;
    const phoneHit = digits.length >= 3 ? sanitizePhone(s.telefono).includes(digits) : false;
    const tokenHit = q ? s.qr_token.toLowerCase().includes(q) : false;
    if (nameHit || phoneHit || tokenHit) {
      results.push(s);
      if (results.length >= limit) break;
    }
  }
  return results;
}

export type ManualAccessResolution =
  | { kind: 'empty'; error: string }
  | { kind: 'single_match'; token: string; socio: Socio }
  | { kind: 'ambiguous'; matches: Socio[]; error: string }
  | { kind: 'token_lookup'; token: string }
  | { kind: 'no_match'; error: string };

export function resolveManualAccessInput(
  rawQuery: string,
  socios: Socio[]
): ManualAccessResolution {
  const trimmed = rawQuery.trim();
  if (!trimmed) {
    return { kind: 'empty', error: 'Ingresá un nombre, teléfono o token QR.' };
  }

  const matches = findManualSocioMatches(trimmed, socios);
  if (matches.length === 1) {
    return { kind: 'single_match', token: matches[0].qr_token, socio: matches[0] };
  }

  if (matches.length > 1) {
    return {
      kind: 'ambiguous',
      matches,
      error: 'Hay varios socios coincidentes. Seleccioná uno de la lista.',
    };
  }

  const cleaned = sanitizeQrToken(trimmed);
  const looksLikeQrToken =
    Boolean(cleaned) &&
    (trimmed.includes('/carnet/') || /\d|[-_.]/.test(cleaned) || cleaned.length >= 10);

  if (looksLikeQrToken) {
    return { kind: 'token_lookup', token: cleaned };
  }

  return {
    kind: 'no_match',
    error: 'No se encontró ningún socio coincidente. Verificá el nombre o pegá el token QR.',
  };
}

export function diffDaysRelativeTo(
  targetISO: string,
  referenceISO: string = getTodayISO()
): number {
  const target = parseISODateLocal(targetISO);
  const ref = parseISODateLocal(referenceISO);
  const msPerDay = 1000 * 60 * 60 * 24;
  return Math.round((target.getTime() - ref.getTime()) / msPerDay);
}

/**
 * Classifies a member as "Histórico" when expired for more than 60 days (> 60d overdue).
 * Automatically returns false if they renew.
 */
export function isSocioHistorico(
  socio: Pick<Socio, 'fecha_vencimiento'>,
  hoy: string = getTodayISO()
): boolean {
  return diffDaysRelativeTo(socio.fecha_vencimiento, hoy) < -HISTORICO_OVERDUE_DAYS;
}

/**
 * Computes suggested renewal expiration date:
 * - Active or overdue < 30 days: +30 days from previous fecha_vencimiento (preserves monthly cycle)
 * - Overdue >= 30 days: +30 days from hoy
 */
export function computeSuggestedRenewalDate(
  fechaVencimientoActual: string,
  hoy: string = getTodayISO()
): {
  suggestedDate: string;
  diasRestantes: number;
  mode: 'from_previous' | 'from_today';
} {
  const diasRestantes = diffDaysRelativeTo(fechaVencimientoActual, hoy);
  if (diasRestantes > -30) {
    return {
      suggestedDate: addDaysISO(fechaVencimientoActual, 30),
      diasRestantes,
      mode: 'from_previous',
    };
  }
  return {
    suggestedDate: addDaysISO(hoy, 30),
    diasRestantes,
    mode: 'from_today',
  };
}

export function getRenewalActiveDaysWarning(
  fechaVencimientoActual: string,
  hoy: string = getTodayISO()
): {
  hasActiveDays: boolean;
  diasRestantes: number;
  message: string | null;
} {
  const diasRestantes = diffDaysRelativeTo(fechaVencimientoActual, hoy);
  if (diasRestantes > 0) {
    return {
      hasActiveDays: true,
      diasRestantes,
      message: `Atención: este socio aún tiene ${diasRestantes} ${
        diasRestantes === 1 ? 'día vigente' : 'días vigentes'
      } hasta el ${formatDateAR(
        fechaVencimientoActual
      )}. Confirmá si realmente querés cobrar y extender desde esa fecha.`,
    };
  }
  return {
    hasActiveDays: false,
    diasRestantes,
    message: null,
  };
}

export function filterSociosParaCampana(
  socios: Socio[],
  minDaysOverdue: number,
  searchQuery = '',
  hoy: string = getTodayISO()
): Array<{ socio: Socio; dias: number }> {
  const q = normalizeSearchText(searchQuery);
  const digits = sanitizePhone(searchQuery);
  const items: Array<{ socio: Socio; dias: number }> = [];

  for (const socio of socios) {
    if (socio.acepta_promociones === false) continue;
    const diff = diffDaysRelativeTo(socio.fecha_vencimiento, hoy);
    if (diff < -minDaysOverdue) {
      if (q || digits) {
        const nameHit = q ? normalizeSearchText(socio.nombre).includes(q) : false;
        const phoneHit = digits ? sanitizePhone(socio.telefono).includes(digits) : false;
        if (!nameHit && !phoneHit) continue;
      }
      items.push({ socio, dias: Math.abs(diff) });
    }
  }

  items.sort((a, b) => a.dias - b.dias);
  return items;
}

export function countCampaignSocios(
  socios: Socio[],
  hoy: string = getTodayISO()
): { over15: number; over30: number; excludedCount: number } {
  let over15 = 0;
  let over30 = 0;
  let excludedCount = 0;

  for (const s of socios) {
    const diff = diffDaysRelativeTo(s.fecha_vencimiento, hoy);
    if (s.acepta_promociones === false) {
      if (diff < -15) excludedCount++;
      continue;
    }
    if (diff < -15) over15++;
    if (diff < -30) over30++;
  }

  return { over15, over30, excludedCount };
}
