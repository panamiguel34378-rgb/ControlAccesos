export type MetodoPago = 'Efectivo' | 'Transferencia';

export interface Socio {
  id: string;
  nombre: string;
  telefono: string;
  fecha_vencimiento: string; // YYYY-MM-DD
  qr_token: string;
  ficha_url?: string | null;
  foto_url?: string | null;
  acepta_promociones?: boolean;
  created_at: string;
}

export interface Pago {
  id: string;
  socio_id: string;
  monto: number;
  metodo: MetodoPago;
  fecha_pago: string; // ISO string
}

export interface Acceso {
  id: string;
  socio_id: string | null;
  socio_nombre?: string;
  qr_token: string;
  permitido: boolean;
  motivo: string;
  fecha_acceso: string; // ISO string
}

export interface CarnetPublico {
  gym_nombre: string;
  nombre: string;
  fecha_vencimiento: string; // YYYY-MM-DD
  qr_token: string;
  activo: boolean;
  dias_restantes: number;
}

export type AdminTab = 'recepcion' | 'totem' | 'campanas';

export type SocioStatusKind = 'active' | 'expiring' | 'expired';

export interface SocioStatusInfo {
  kind: SocioStatusKind;
  dias: number; // >= 0 if active/today, < 0 if expired
  label: string;
  canEnter: boolean;
}

export interface AdminSession {
  userId: string;
  email: string;
  mode: 'supabase' | 'demo';
}

export interface GymSettings {
  gymName: string;
  cuotaEstandar: number;
  logoUrl: string | null;
}


