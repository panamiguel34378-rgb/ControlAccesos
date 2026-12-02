-- Esquema SQL completo para Supabase (Nitrix)
-- Ejecutar en el SQL Editor de tu proyecto Supabase

create extension if not exists "pgcrypto";

-- 1. Tabla de Socios
create table if not exists public.socios (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  telefono text not null,
  dni text,
  contacto_emergencia_nombre text,
  contacto_emergencia_telefono text,
  fecha_vencimiento date not null,
  qr_token text unique not null default replace(gen_random_uuid()::text, '-', ''),
  ficha_url text,
  foto_url text,
  acepta_promociones boolean not null default true,
  creado_por text,
  actualizado_por text,
  updated_at timestamptz,
  created_at timestamptz not null default now()
);

alter table public.socios add column if not exists dni text;
alter table public.socios add column if not exists contacto_emergencia_nombre text;
alter table public.socios add column if not exists contacto_emergencia_telefono text;
alter table public.socios add column if not exists ficha_url text;
alter table public.socios add column if not exists foto_url text;
alter table public.socios add column if not exists acepta_promociones boolean not null default true;
alter table public.socios add column if not exists creado_por text;
alter table public.socios add column if not exists actualizado_por text;
alter table public.socios add column if not exists updated_at timestamptz;

create index if not exists idx_socios_qr_token on public.socios (qr_token);
create index if not exists idx_socios_fecha_vencimiento on public.socios (fecha_vencimiento);
create unique index if not exists idx_socios_dni_unique
  on public.socios (dni)
  where dni is not null and btrim(dni) <> '';

-- 2. Tabla de Pagos (Caja Diaria)
create table if not exists public.pagos (
  id uuid primary key default gen_random_uuid(),
  socio_id uuid not null references public.socios(id) on delete cascade,
  monto numeric(12, 2) not null check (monto >= 0),
  metodo text not null check (metodo in ('Efectivo', 'Transferencia')),
  fecha_pago timestamptz not null default now(),
  registrado_por text
);

alter table public.pagos add column if not exists registrado_por text;

create index if not exists idx_pagos_fecha_pago on public.pagos (fecha_pago desc);

-- 3. Tabla de Accesos (Control de Acceso)
create table if not exists public.accesos (
  id uuid primary key default gen_random_uuid(),
  socio_id uuid references public.socios(id) on delete set null,
  qr_token text not null,
  permitido boolean not null,
  motivo text not null,
  fecha_acceso timestamptz not null default now(),
  registrado_por text
);

alter table public.accesos add column if not exists registrado_por text;

create index if not exists idx_accesos_fecha_acceso on public.accesos (fecha_acceso desc);

-- 4. Perfiles de Usuarios y Roles Operativos ('admin' | 'recepcion' | 'accesos')
create table if not exists public.perfiles_usuarios (
  id uuid primary key references auth.users(id) on delete cascade,
  email text not null,
  nombre_mostrar text not null,
  rol text not null check (rol in ('admin', 'recepcion', 'accesos')) default 'accesos',
  created_at timestamptz not null default now()
);

create or replace function public.current_user_role()
returns text
language sql
stable
security definer
set search_path = public
as $$
  select coalesce(
    (
      select p.rol
      from public.perfiles_usuarios p
      where p.id = auth.uid()
      limit 1
    ),
    'accesos'
  );
$$;

-- 5. Row Level Security estricta por rol
alter table public.perfiles_usuarios enable row level security;
alter table public.socios enable row level security;
alter table public.pagos enable row level security;
alter table public.accesos enable row level security;

drop policy if exists "Usuario lee su propio perfil" on public.perfiles_usuarios;
drop policy if exists "Admin gestiona perfiles" on public.perfiles_usuarios;
create policy "Usuario lee su propio perfil"
  on public.perfiles_usuarios for select
  to authenticated
  using (auth.uid() = id or public.current_user_role() = 'admin');

create policy "Admin gestiona perfiles"
  on public.perfiles_usuarios for all
  to authenticated
  using (public.current_user_role() = 'admin')
  with check (public.current_user_role() = 'admin');

drop policy if exists "Admin autenticado lee socios" on public.socios;
drop policy if exists "Admin autenticado inserta socios" on public.socios;
drop policy if exists "Admin autenticado actualiza socios" on public.socios;
drop policy if exists "Admin autenticado elimina socios" on public.socios;
drop policy if exists "Operador lee socios" on public.socios;
drop policy if exists "Recepcion y admin insertan socios" on public.socios;
drop policy if exists "Recepcion y admin actualizan socios" on public.socios;
drop policy if exists "Solo admin elimina socios" on public.socios;

create policy "Operador lee socios"
  on public.socios for select
  to authenticated
  using (public.current_user_role() in ('admin', 'recepcion', 'accesos'));

create policy "Recepcion y admin insertan socios"
  on public.socios for insert
  to authenticated
  with check (public.current_user_role() in ('admin', 'recepcion'));

create policy "Recepcion y admin actualizan socios"
  on public.socios for update
  to authenticated
  using (public.current_user_role() in ('admin', 'recepcion'));

create policy "Solo admin elimina socios"
  on public.socios for delete
  to authenticated
  using (public.current_user_role() = 'admin');

drop policy if exists "Admin autenticado lee pagos" on public.pagos;
drop policy if exists "Admin autenticado inserta pagos" on public.pagos;
drop policy if exists "Recepcion y admin leen pagos" on public.pagos;
drop policy if exists "Recepcion y admin insertan pagos" on public.pagos;

create policy "Recepcion y admin leen pagos"
  on public.pagos for select
  to authenticated
  using (public.current_user_role() in ('admin', 'recepcion'));

create policy "Recepcion y admin insertan pagos"
  on public.pagos for insert
  to authenticated
  with check (public.current_user_role() in ('admin', 'recepcion'));

drop policy if exists "Admin autenticado lee accesos" on public.accesos;
drop policy if exists "Admin autenticado inserta accesos" on public.accesos;
drop policy if exists "Operador lee accesos" on public.accesos;
drop policy if exists "Operador inserta accesos" on public.accesos;

create policy "Operador lee accesos"
  on public.accesos for select
  to authenticated
  using (public.current_user_role() in ('admin', 'recepcion', 'accesos'));

create policy "Operador inserta accesos"
  on public.accesos for insert
  to authenticated
  with check (public.current_user_role() in ('admin', 'recepcion', 'accesos'));

-- 6. RPC Pública para Carnet Digital (/carnet/:token) sin exponer toda la tabla socios
create or replace function public.obtener_carnet_publico(token text)
returns table (
  gym_nombre text,
  nombre text,
  fecha_vencimiento date,
  qr_token text,
  activo boolean,
  dias_restantes integer
)
language sql
security definer
set search_path = public
as $$
  select
    'Nitrix'::text as gym_nombre,
    s.nombre,
    s.fecha_vencimiento,
    s.qr_token,
    (s.fecha_vencimiento >= current_date) as activo,
    (s.fecha_vencimiento - current_date)::integer as dias_restantes
  from public.socios s
  where s.qr_token = token
  limit 1;
$$;

grant execute on function public.obtener_carnet_publico(text) to anon, authenticated;

-- 7. Storage privado para Fichas Médicas / Deslindes firmados
insert into storage.buckets (id, name, public)
values ('fichas-medicas', 'fichas-medicas', false)
on conflict (id) do nothing;

drop policy if exists "Admin autenticado lee fichas medicas" on storage.objects;
drop policy if exists "Admin autenticado sube fichas medicas" on storage.objects;
drop policy if exists "Admin autenticado actualiza fichas medicas" on storage.objects;
drop policy if exists "Admin autenticado elimina fichas medicas" on storage.objects;

create policy "Admin autenticado lee fichas medicas"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'fichas-medicas');

create policy "Admin autenticado sube fichas medicas"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'fichas-medicas' and public.current_user_role() in ('admin', 'recepcion'));

create policy "Admin autenticado actualiza fichas medicas"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'fichas-medicas' and public.current_user_role() in ('admin', 'recepcion'));

create policy "Admin autenticado elimina fichas medicas"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'fichas-medicas' and public.current_user_role() in ('admin', 'recepcion'));

-- 8. Storage privado para Fotos de Socios (identidad en Control de Acceso)
insert into storage.buckets (id, name, public)
values ('fotos-socios', 'fotos-socios', false)
on conflict (id) do nothing;

drop policy if exists "Admin autenticado lee fotos socios" on storage.objects;
drop policy if exists "Admin autenticado sube fotos socios" on storage.objects;
drop policy if exists "Admin autenticado actualiza fotos socios" on storage.objects;
drop policy if exists "Admin autenticado elimina fotos socios" on storage.objects;

create policy "Admin autenticado lee fotos socios"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'fotos-socios');

create policy "Admin autenticado sube fotos socios"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'fotos-socios' and public.current_user_role() in ('admin', 'recepcion'));

create policy "Admin autenticado actualiza fotos socios"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'fotos-socios' and public.current_user_role() in ('admin', 'recepcion'));

create policy "Admin autenticado elimina fotos socios"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'fotos-socios' and public.current_user_role() in ('admin', 'recepcion'));
