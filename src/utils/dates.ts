import { SocioStatusInfo } from '../types/gym';

export function toLocalISODate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getTodayISO(): string {
  return toLocalISODate(new Date());
}

export function parseISODateLocal(isoDate: string): Date {
  const clean = isoDate.slice(0, 10);
  const [y, m, d] = clean.split('-').map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0);
}

export function addDaysISO(isoDate: string, days: number): string {
  const date = parseISODateLocal(isoDate);
  date.setDate(date.getDate() + days);
  return toLocalISODate(date);
}

export function diffDaysFromToday(isoDate: string): number {
  const target = parseISODateLocal(isoDate);
  const today = parseISODateLocal(getTodayISO());
  const msPerDay = 1000 * 60 * 60 * 24;
  return Math.round((target.getTime() - today.getTime()) / msPerDay);
}

export function formatDateAR(isoDate: string): string {
  const clean = isoDate.slice(0, 10);
  const [y, m, d] = clean.split('-');
  if (!y || !m || !d) return isoDate;
  return `${d}/${m}/${y}`;
}

export function formatARS(amount: number): string {
  return new Intl.NumberFormat('es-AR', {
    style: 'currency',
    currency: 'ARS',
    maximumFractionDigits: 0,
  }).format(amount);
}

export function getSocioStatus(fechaVencimiento: string): SocioStatusInfo {
  const dias = diffDaysFromToday(fechaVencimiento);
  if (dias > 3) {
    return {
      kind: 'active',
      dias,
      label: `Activo (quedan ${dias} días)`,
      canEnter: true,
    };
  }
  if (dias >= 1 && dias <= 3) {
    return {
      kind: 'expiring',
      dias,
      label: `Por vencer (quedan ${dias} ${dias === 1 ? 'día' : 'días'})`,
      canEnter: true,
    };
  }
  if (dias === 0) {
    return {
      kind: 'expiring',
      dias: 0,
      label: 'Por vencer (vence hoy)',
      canEnter: true,
    };
  }
  const hace = Math.abs(dias);
  return {
    kind: 'expired',
    dias,
    label: `Vencido (hace ${hace} ${hace === 1 ? 'día' : 'días'})`,
    canEnter: false,
  };
}

export function sanitizePhone(raw: string): string {
  return raw.replace(/\D/g, '');
}

export function normalizeSearchText(text: string): string {
  return text
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export function buildWhatsAppUrl(phone: string, message: string): string {
  const cleanPhone = sanitizePhone(phone);
  return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(message)}`;
}

export function isSameLocalDay(isoTimestamp: string, targetISODate: string): boolean {
  const d = new Date(isoTimestamp);
  return toLocalISODate(d) === targetISODate;
}

export function sanitizeNombre(raw: string): string {
  return raw.replace(/\s+/g, ' ').trim().slice(0, 100);
}

export function sanitizeQrToken(raw: string): string {
  const trimmed = raw.replace(/[\u0000-\u001F\u007F]/g, '').trim();
  // If a full /carnet/:token URL was pasted/scanned, extract the token segment
  const carnetMatch = trimmed.match(/\/carnet\/([^/?#\s]+)/i);
  const candidate = carnetMatch ? carnetMatch[1] : trimmed;
  if (candidate.length < 4 || candidate.length > 128) return '';
  if (!/^[a-zA-Z0-9._-]+$/.test(candidate)) return '';
  return candidate;
}

export function isValidISODate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const [y, m, d] = value.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  return dt.getFullYear() === y && dt.getMonth() === m - 1 && dt.getDate() === d;
}

export function isSameLocalMonth(isoTimestamp: string, referenceDate: Date = new Date()): boolean {
  const d = new Date(isoTimestamp);
  return (
    d.getFullYear() === referenceDate.getFullYear() &&
    d.getMonth() === referenceDate.getMonth()
  );
}


