-- Esquema SQL completo para Supabase (Nitrix)
-- Ejecutar en el SQL Editor de tu proyecto Supabase

create extension if not exists "pgcrypto";

-- 1. Tabla de Socios
create table if not exists public.socios (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  telefono text not null,
  fecha_vencimiento date not null,
  qr_token text unique not null default replace(gen_random_uuid()::text, '-', ''),
  ficha_url text,
  foto_url text,
  acepta_promociones boolean not null default true,
  created_at timestamptz not null default now()
);

alter table public.socios add column if not exists ficha_url text;
alter table public.socios add column if not exists foto_url text;
alter table public.socios add column if not exists acepta_promociones boolean not null default true;

create index if not exists idx_socios_qr_token on public.socios (qr_token);
create index if not exists idx_socios_fecha_vencimiento on public.socios (fecha_vencimiento);

-- 2. Tabla de Pagos (Caja Diaria)
create table if not exists public.pagos (
  id uuid primary key default gen_random_uuid(),
  socio_id uuid not null references public.socios(id) on delete cascade,
  monto numeric(12, 2) not null check (monto >= 0),
  metodo text not null check (metodo in ('Efectivo', 'Transferencia')),
  fecha_pago timestamptz not null default now()
);

create index if not exists idx_pagos_fecha_pago on public.pagos (fecha_pago desc);

-- 3. Tabla de Accesos (Control de Acceso)
create table if not exists public.accesos (
  id uuid primary key default gen_random_uuid(),
  socio_id uuid references public.socios(id) on delete set null,
  qr_token text not null,
  permitido boolean not null,
  motivo text not null,
  fecha_acceso timestamptz not null default now()
);

create index if not exists idx_accesos_fecha_acceso on public.accesos (fecha_acceso desc);

-- 4. Row Level Security (solo usuarios autenticados en admin)
alter table public.socios enable row level security;
alter table public.pagos enable row level security;
alter table public.accesos enable row level security;

create policy "Admin autenticado lee socios"
  on public.socios for select
  to authenticated
  using (true);

create policy "Admin autenticado inserta socios"
  on public.socios for insert
  to authenticated
  with check (true);

create policy "Admin autenticado actualiza socios"
  on public.socios for update
  to authenticated
  using (true);

create policy "Admin autenticado elimina socios"
  on public.socios for delete
  to authenticated
  using (true);

create policy "Admin autenticado lee pagos"
  on public.pagos for select
  to authenticated
  using (true);

create policy "Admin autenticado inserta pagos"
  on public.pagos for insert
  to authenticated
  with check (true);

create policy "Admin autenticado lee accesos"
  on public.accesos for select
  to authenticated
  using (true);

create policy "Admin autenticado inserta accesos"
  on public.accesos for insert
  to authenticated
  with check (true);

-- 5. RPC Pública para Carnet Digital (/carnet/:token) sin exponer toda la tabla socios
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

-- 6. Storage privado para Fichas Médicas / Deslindes firmados
insert into storage.buckets (id, name, public)
values ('fichas-medicas', 'fichas-medicas', false)
on conflict (id) do nothing;

create policy "Admin autenticado lee fichas medicas"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'fichas-medicas');

create policy "Admin autenticado sube fichas medicas"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'fichas-medicas');

create policy "Admin autenticado actualiza fichas medicas"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'fichas-medicas');

create policy "Admin autenticado elimina fichas medicas"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'fichas-medicas');

-- 7. Storage privado para Fotos de Socios (identidad en Control de Acceso)
insert into storage.buckets (id, name, public)
values ('fotos-socios', 'fotos-socios', false)
on conflict (id) do nothing;

create policy "Admin autenticado lee fotos socios"
  on storage.objects for select
  to authenticated
  using (bucket_id = 'fotos-socios');

create policy "Admin autenticado sube fotos socios"
  on storage.objects for insert
  to authenticated
  with check (bucket_id = 'fotos-socios');

create policy "Admin autenticado actualiza fotos socios"
  on storage.objects for update
  to authenticated
  using (bucket_id = 'fotos-socios');

create policy "Admin autenticado elimina fotos socios"
  on storage.objects for delete
  to authenticated
  using (bucket_id = 'fotos-socios');


