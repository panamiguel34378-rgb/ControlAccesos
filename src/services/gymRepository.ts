import { createMockGymData } from '../data/mockGymData';
import {
  Acceso,
  AdminSession,
  CarnetPublico,
  MetodoPago,
  Pago,
  Socio,
} from '../types/gym';
import { addDaysISO, diffDaysFromToday, getTodayISO } from '../utils/dates';
import { isSupabaseConfigured, supabase } from './supabaseClient';

const DEMO_SESSION_KEY = 'forza_gym_demo_session';
const FICHAS_BUCKET = 'fichas-medicas';

// In-memory store initialized lazily for fallback mode
let memoryStore: {
  socios: Socio[];
  pagos: Pago[];
  accesos: Acceso[];
} | null = null;

const memoryFichas = new Map<string, string>();

function getMemoryStore() {
  if (!memoryStore) {
    memoryStore = createMockGymData();
  }
  return memoryStore;
}

function generateToken(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID().replace(/-/g, '').slice(0, 16);
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
}

export async function getActiveSession(): Promise<AdminSession | null> {
  if (isSupabaseConfigured && supabase) {
    const { data, error } = await supabase.auth.getSession();
    if (error || !data.session?.user) return null;
    return {
      userId: data.session.user.id,
      email: data.session.user.email || 'admin@forzagym.com',
      mode: 'supabase',
    };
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
  if (isSupabaseConfigured && supabase) {
    const { data, error } = await supabase.auth.signInWithPassword({
      email: email.trim(),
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
        email: data.user.email || email.trim(),
        mode: 'supabase',
      },
      error: null,
    };
  }

  // Fallback demo auth when Supabase env vars are not configured
  const demoSession: AdminSession = {
    userId: 'demo-admin',
    email: email.trim() || 'recepcion@forzagym.local',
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
}> {
  if (isSupabaseConfigured && supabase) {
    const since14Days = new Date(Date.now() - 14 * 86400000).toISOString();

    const [sociosRes, pagosRes, accesosRes] = await Promise.all([
      supabase.from('socios').select('*').order('created_at', { ascending: false }),
      supabase.from('pagos').select('*').gte('fecha_pago', since14Days).order('fecha_pago', { ascending: false }),
      supabase.from('accesos').select('*').gte('fecha_acceso', since14Days).order('fecha_acceso', { ascending: false }),
    ]);

    if (sociosRes.error) throw new Error(sociosRes.error.message);
    if (pagosRes.error) throw new Error(pagosRes.error.message);
    if (accesosRes.error) throw new Error(accesosRes.error.message);

    const socios = (sociosRes.data || []) as Socio[];
    const socioMap = new Map(socios.map((s) => [s.id, s.nombre]));
    const accesos = ((accesosRes.data || []) as Acceso[]).map((a) => ({
      ...a,
      socio_nombre: a.socio_id ? socioMap.get(a.socio_id) : undefined,
    }));

    return {
      socios,
      pagos: (pagosRes.data || []) as Pago[],
      accesos,
    };
  }

  const store = getMemoryStore();
  return {
    socios: [...store.socios],
    pagos: [...store.pagos],
    accesos: [...store.accesos],
  };
}

export async function createSocioWithPayment(input: {
  nombre: string;
  telefono: string;
  monto: number;
  metodo: MetodoPago;
  fichaBlob?: Blob | null;
  fichaDataUrl?: string | null;
}): Promise<{ socio: Socio; pago: Pago }> {
  const today = getTodayISO();
  const fechaVencimiento = addDaysISO(today, 30);
  const qrToken = generateToken();
  const nowISO = new Date().toISOString();

  if (isSupabaseConfigured && supabase) {
    const { data: socioData, error: socioError } = await supabase
      .from('socios')
      .insert({
        nombre: input.nombre.trim(),
        telefono: input.telefono.trim(),
        fecha_vencimiento: fechaVencimiento,
        qr_token: qrToken,
      })
      .select()
      .single();

    if (socioError || !socioData) {
      throw new Error(socioError?.message || 'Error al crear socio');
    }

    let createdSocio = socioData as Socio;

    if (input.fichaBlob) {
      const storagePath = `${createdSocio.id}.jpg`;
      const { error: uploadError } = await supabase.storage
        .from(FICHAS_BUCKET)
        .upload(storagePath, input.fichaBlob, {
          contentType: 'image/jpeg',
          upsert: true,
        });

      if (uploadError) {
        throw new Error(`Socio creado, pero falló la subida de ficha: ${uploadError.message}`);
      }

      const { data: updatedData, error: updateError } = await supabase
        .from('socios')
        .update({ ficha_url: storagePath })
        .eq('id', createdSocio.id)
        .select()
        .single();

      if (updateError) {
        throw new Error(`Ficha subida, pero no se guardó ficha_url: ${updateError.message}`);
      }
      if (updatedData) {
        createdSocio = updatedData as Socio;
      }
    }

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

    return {
      socio: createdSocio,
      pago: pagoData as Pago,
    };
  }

  const store = getMemoryStore();
  const socioId = `socio-${generateToken()}`;
  let fichaUrl: string | null = null;

  if (input.fichaDataUrl) {
    fichaUrl = `${socioId}.jpg`;
    memoryFichas.set(fichaUrl, input.fichaDataUrl);
  }

  const socio: Socio = {
    id: socioId,
    nombre: input.nombre.trim(),
    telefono: input.telefono.trim(),
    fecha_vencimiento: fechaVencimiento,
    qr_token: qrToken,
    ficha_url: fichaUrl,
    created_at: nowISO,
  };
  const pago: Pago = {
    id: `pago-${generateToken()}`,
    socio_id: socio.id,
    monto: input.monto,
    metodo: input.metodo,
    fecha_pago: nowISO,
  };

  store.socios = [socio, ...store.socios];
  store.pagos = [pago, ...store.pagos];

  return { socio, pago };
}

export async function uploadSocioFicha(input: {
  socio: Socio;
  fichaBlob: Blob;
  fichaDataUrl?: string;
}): Promise<Socio> {
  const storagePath = `${input.socio.id}.jpg`;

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

    return updatedData as Socio;
  }

  if (input.fichaDataUrl) {
    memoryFichas.set(storagePath, input.fichaDataUrl);
  }
  const store = getMemoryStore();
  const updatedSocio: Socio = {
    ...input.socio,
    ficha_url: storagePath,
  };
  store.socios = store.socios.map((s) => (s.id === updatedSocio.id ? updatedSocio : s));
  return updatedSocio;
}

export async function getFichaSignedUrl(fichaPath: string): Promise<string> {
  if (isSupabaseConfigured && supabase) {
    const { data, error } = await supabase.storage
      .from(FICHAS_BUCKET)
      .createSignedUrl(fichaPath, 300);

    if (error || !data?.signedUrl) {
      throw new Error(error?.message || 'No se pudo generar el enlace temporal de la ficha.');
    }
    return data.signedUrl;
  }

  const cached = memoryFichas.get(fichaPath);
  if (!cached) {
    throw new Error('No se encontró la imagen de la ficha en la sesión local.');
  }
  return cached;
}

export async function renewSocioMembership(input: {
  socio: Socio;
  monto: number;
  metodo: MetodoPago;
}): Promise<{ socio: Socio; pago: Pago }> {
  const today = getTodayISO();
  const baseDate =
    input.socio.fecha_vencimiento >= today ? input.socio.fecha_vencimiento : today;
  const newFechaVencimiento = addDaysISO(baseDate, 30);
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

    return {
      socio: socioData as Socio,
      pago: pagoData as Pago,
    };
  }

  const store = getMemoryStore();
  const updatedSocio: Socio = {
    ...input.socio,
    fecha_vencimiento: newFechaVencimiento,
  };
  store.socios = store.socios.map((s) => (s.id === updatedSocio.id ? updatedSocio : s));

  const pago: Pago = {
    id: `pago-${generateToken()}`,
    socio_id: updatedSocio.id,
    monto: input.monto,
    metodo: input.metodo,
    fecha_pago: nowISO,
  };
  store.pagos = [pago, ...store.pagos];

  return { socio: updatedSocio, pago };
}

export async function verifyAndLogAccess(
  rawToken: string,
  knownSocios: Socio[]
): Promise<{
  permitido: boolean;
  socio: Socio | null;
  dias: number;
  motivo: string;
  acceso: Acceso;
}> {
  const cleanToken = rawToken.trim();
  const today = getTodayISO();
  const nowISO = new Date().toISOString();

  let matchedSocio: Socio | null =
    knownSocios.find((s) => s.qr_token === cleanToken) || null;

  // In Supabase mode, double-check directly in DB in case member was just added on another station
  if (!matchedSocio && isSupabaseConfigured && supabase && cleanToken) {
    const { data } = await supabase
      .from('socios')
      .select('*')
      .eq('qr_token', cleanToken)
      .maybeSingle();
    if (data) {
      matchedSocio = data as Socio;
    }
  }

  if (!matchedSocio) {
    const motivo = 'QR no reconocido';
    const acceso = await persistAcceso({
      socio_id: null,
      socio_nombre: 'Desconocido',
      qr_token: cleanToken || 'vacio',
      permitido: false,
      motivo,
      fecha_acceso: nowISO,
    });
    return { permitido: false, socio: null, dias: 0, motivo, acceso };
  }

  const dias = diffDaysFromToday(matchedSocio.fecha_vencimiento);
  const permitido = matchedSocio.fecha_vencimiento >= today;
  const motivo = permitido
    ? dias === 0
      ? 'Pase activo (vence hoy)'
      : `Pase activo (quedan ${dias} días)`
    : `Cuota vencida (hace ${Math.abs(dias)} días)`;

  const acceso = await persistAcceso({
    socio_id: matchedSocio.id,
    socio_nombre: matchedSocio.nombre,
    qr_token: matchedSocio.qr_token,
    permitido,
    motivo,
    fecha_acceso: nowISO,
  });

  return { permitido, socio: matchedSocio, dias, motivo, acceso };
}

async function persistAcceso(payload: Omit<Acceso, 'id'>): Promise<Acceso> {
  if (isSupabaseConfigured && supabase) {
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
      return {
        ...(data as Acceso),
        socio_nombre: payload.socio_nombre,
      };
    }
  }

  const store = getMemoryStore();
  const acceso: Acceso = {
    id: `acc-${generateToken()}`,
    ...payload,
  };
  store.accesos = [acceso, ...store.accesos];
  return acceso;
}

export async function fetchPublicCarnet(token: string): Promise<CarnetPublico | null> {
  const cleanToken = token.trim();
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
  return {
    gym_nombre: 'Forza Gym',
    nombre: socio.nombre,
    fecha_vencimiento: socio.fecha_vencimiento,
    qr_token: socio.qr_token,
    activo: dias >= 0,
    dias_restantes: dias,
  };
}
