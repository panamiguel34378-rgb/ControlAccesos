import { createClient } from '@supabase/supabase-js';
import { afterAll, describe, expect, it } from 'vitest';

const supabaseUrl = process.env.VITE_SUPABASE_URL ?? process.env.VITE_SUPABASE_STAGING_URL ?? '';
const supabaseAnonKey =
  process.env.VITE_SUPABASE_ANON_KEY ?? process.env.VITE_SUPABASE_STAGING_ANON_KEY ?? '';

const adminEmail = process.env.TEST_ADMIN_EMAIL ?? '';
const adminPassword = process.env.TEST_ADMIN_PASSWORD ?? '';
const recepcionEmail = process.env.TEST_RECEPCION_EMAIL ?? '';
const recepcionPassword = process.env.TEST_RECEPCION_PASSWORD ?? '';
const accesosEmail = process.env.TEST_ACCESOS_EMAIL ?? '';
const accesosPassword = process.env.TEST_ACCESOS_PASSWORD ?? '';

const hasConfig = Boolean(
  supabaseUrl &&
    supabaseAnonKey &&
    adminEmail &&
    adminPassword &&
    recepcionEmail &&
    recepcionPassword &&
    accesosEmail &&
    accesosPassword,
);

function makeClient() {
  return createClient(supabaseUrl, supabaseAnonKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
}

async function signInRole(email: string, password: string) {
  const client = makeClient();
  const { error } = await client.auth.signInWithPassword({ email, password });
  if (error) {
    throw new Error(`No se pudo autenticar ${email}: ${error.message}`);
  }
  return client;
}

describe.runIf(hasConfig)('Integracion RLS, seguridad y restricciones en Supabase (Nitrix)', () => {
  const createdSocioIds: string[] = [];
  const testDni = `99${Date.now().toString().slice(-6)}`;

  afterAll(async () => {
    if (!hasConfig || createdSocioIds.length === 0) return;
    const adminClient = await signInRole(adminEmail, adminPassword);
    await adminClient.from('socios').delete().in('id', createdSocioIds);
  });

  it('bloquea a un usuario sin sesion (anon) para leer o escribir socios', async () => {
    const anonClient = makeClient();

    const { data: sociosAnon, error: readError } = await anonClient
      .from('socios')
      .select('id')
      .limit(5);

    const lecturaBloqueada = Boolean(readError) || (sociosAnon?.length ?? 0) === 0;
    expect(lecturaBloqueada).toBe(true);

    const { error: insertError } = await anonClient.from('socios').insert({
      nombre: 'Intruso Sin Sesion',
      telefono: '5491199999999',
      fecha_vencimiento: '2027-01-01',
    });
    expect(insertError).not.toBeNull();
  });

  it('bloquea a accesos para crear socios y registrar pagos, pero permite leer socios', async () => {
    const accesosClient = await signInRole(accesosEmail, accesosPassword);

    const { error: readError } = await accesosClient.from('socios').select('id').limit(1);
    expect(readError).toBeNull();

    const { error: insertSocioError } = await accesosClient.from('socios').insert({
      nombre: 'Socio Bloqueado Puerta',
      telefono: '5491100000000',
      fecha_vencimiento: '2027-01-01',
    });
    expect(insertSocioError).not.toBeNull();

    const { error: insertPagoError } = await accesosClient.from('pagos').insert({
      monto: 31000,
      metodo: 'efectivo',
      fecha_pago: new Date().toISOString(),
      registrado_por: accesosEmail,
    });
    expect(insertPagoError).not.toBeNull();
  });

  it('permite a recepcion crear socios, bloquea DNI duplicado y le impide borrar socios', async () => {
    const recepcionClient = await signInRole(recepcionEmail, recepcionPassword);

    const { data: creado, error: insertError } = await recepcionClient
      .from('socios')
      .insert({
        nombre: 'Socio Test Recepcion',
        telefono: '5491155550000',
        dni: testDni,
        fecha_vencimiento: '2027-01-15',
        creado_por: recepcionEmail,
      })
      .select('id')
      .single();

    expect(insertError).toBeNull();
    expect(creado?.id).toBeTruthy();
    if (!creado?.id) return;
    createdSocioIds.push(creado.id);

    const { error: dupError } = await recepcionClient.from('socios').insert({
      nombre: 'Socio Duplicado DNI',
      telefono: '5491155550001',
      dni: testDni,
      fecha_vencimiento: '2027-01-15',
    });
    expect(dupError).not.toBeNull();

    const { data: borrado, error: deleteError } = await recepcionClient
      .from('socios')
      .delete()
      .eq('id', creado.id)
      .select('id');

    const bloqueadoPorError = Boolean(deleteError);
    const bloqueadoPorCeroFilas = !deleteError && (borrado?.length ?? 0) === 0;
    expect(bloqueadoPorError || bloqueadoPorCeroFilas).toBe(true);
  });

  it('bloquea escalada de rol de recepcion a admin y limita lectura de perfiles desde accesos', async () => {
    const recepcionClient = await signInRole(recepcionEmail, recepcionPassword);
    const { data: authData } = await recepcionClient.auth.getUser();
    const recepcionUserId = authData.user?.id;

    expect(recepcionUserId).toBeTruthy();
    if (!recepcionUserId) return;

    const { data: escalated, error: updateRolError } = await recepcionClient
      .from('perfiles_usuarios')
      .update({ rol: 'admin' })
      .eq('id', recepcionUserId)
      .select('rol');

    const escaladaBloqueada = Boolean(updateRolError) || (escalated?.length ?? 0) === 0;
    expect(escaladaBloqueada).toBe(true);

    const accesosClient = await signInRole(accesosEmail, accesosPassword);
    const { data: perfilesVisibles, error: readPerfilesError } = await accesosClient
      .from('perfiles_usuarios')
      .select('id, rol');

    const sinFugaAdmin =
      Boolean(readPerfilesError) ||
      (perfilesVisibles ?? []).every((fila) => fila.rol !== 'admin');
    expect(sinFugaAdmin).toBe(true);
  });

  it('permite a admin eliminar socios creados durante la prueba', async () => {
    const adminClient = await signInRole(adminEmail, adminPassword);

    const { data: creado, error: insertError } = await adminClient
      .from('socios')
      .insert({
        nombre: 'Socio Para Borrar Admin',
        telefono: '5491155550099',
        fecha_vencimiento: '2027-01-20',
      })
      .select('id')
      .single();

    expect(insertError).toBeNull();
    expect(creado?.id).toBeTruthy();
    if (!creado?.id) return;

    const { error: deleteError } = await adminClient.from('socios').delete().eq('id', creado.id);
    expect(deleteError).toBeNull();
  });
});