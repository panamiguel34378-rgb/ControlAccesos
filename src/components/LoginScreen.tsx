import React, { useState } from 'react';
import { Lock, Mail, ArrowRight, AlertCircle } from 'lucide-react';
import { isSupabaseConfigured } from '../services/supabaseClient';
import { signInAdmin } from '../services/gymRepository';
import { loadGymSettings } from '../services/localCache';
import { AdminSession, UserRole } from '../types/gym';
import { LegalModal, LegalTab } from './LegalModal';
import { NitrixLogo } from './NitrixLogo';

interface LoginScreenProps {
  onSuccess: (session: AdminSession) => void;
}

export const LoginScreen: React.FC<LoginScreenProps> = ({ onSuccess }) => {
  const [email, setEmail] = useState(isSupabaseConfigured ? '' : 'carlos@nitrix.com');
  const [password, setPassword] = useState('');
  const [demoRole, setDemoRole] = useState<UserRole>('admin');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [legalTab, setLegalTab] = useState<LegalTab | null>(null);
  const settings = loadGymSettings();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (isSupabaseConfigured && (!email.trim() || !password)) {
      setError('Ingresá tu email y contraseña de administrador.');
      return;
    }

    setLoading(true);
    try {
      const { session, error: authError } = await signInAdmin(
        email,
        password,
        isSupabaseConfigured ? undefined : { rol: demoRole }
      );
      if (authError || !session) {
        setError(authError || 'No se pudo iniciar sesión.');
        return;
      }
      onSuccess(session);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error de autenticación.');
    } finally {
      setLoading(false);
    }
  };

  const handleDemoEnter = async (role: UserRole = demoRole) => {
    setError(null);
    setLoading(true);
    try {
      const demoEmail =
        role === 'admin'
          ? 'carlos@nitrix.local'
          : role === 'recepcion'
          ? 'sofia@nitrix.local'
          : 'puerta@nitrix.local';
      const { session } = await signInAdmin(demoEmail, '', { rol: role });
      if (session) onSuccess(session);
    } finally {
      setLoading(false);
    }
  };

  return (
    <main className="flex min-h-screen flex-col items-center justify-center bg-zinc-950 px-4 py-10">
      <div className="w-full max-w-md rounded-2xl border border-zinc-800 bg-zinc-900 p-6 sm:p-8">
        <div className="flex items-center gap-3">
          <NitrixLogo
            logoUrl={settings.logoUrl}
            gymName={settings.gymName}
            sizeClass="h-11 w-11"
          />
          <div>
            <h1 className="font-display text-2xl font-bold tracking-tight text-zinc-100">
              {settings.gymName || 'Nitrix'}
            </h1>
            <p className="text-xs text-zinc-400">Acceso Administración</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="admin-email" className="block text-xs font-medium text-zinc-300">
              Correo electrónico
            </label>
            <div className="relative mt-1.5">
              <Mail className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
              <input
                id="admin-email"
                type="email"
                autoComplete="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="admin@nitrix.com"
                className="min-h-[44px] w-full rounded-lg border border-zinc-800 bg-zinc-950 pl-10 pr-3 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label htmlFor="admin-password" className="block text-xs font-medium text-zinc-300">
              Contraseña
            </label>
            <div className="relative mt-1.5">
              <Lock className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-zinc-500" />
              <input
                id="admin-password"
                type="password"
                autoComplete="current-password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••"
                className="min-h-[44px] w-full rounded-lg border border-zinc-800 bg-zinc-950 pl-10 pr-3 text-sm text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-500 focus:outline-none"
              />
            </div>
          </div>

          {error && (
            <div
              role="alert"
              className="flex items-start gap-2 rounded-lg border border-red-500/40 bg-red-500/10 p-3 text-xs text-red-300"
            >
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
              <span>{error}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={loading}
            className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-lg bg-emerald-500 px-4 py-3 text-sm font-semibold text-zinc-950 transition-colors hover:bg-emerald-400 disabled:cursor-not-allowed disabled:opacity-60"
          >
            <span>{loading ? 'Verificando...' : 'Ingresar al Panel'}</span>
            <ArrowRight className="h-4 w-4" />
          </button>
        </form>

        {!isSupabaseConfigured && (
          <div className="mt-6 border-t border-zinc-800 pt-5 space-y-3">
            <p className="text-xs leading-relaxed text-zinc-400">
              Supabase no configurado en variables de entorno. Podés probar el panel local eligiendo un rol:
            </p>
            <div className="grid grid-cols-3 gap-1.5">
              {(
                [
                  { id: 'admin', label: 'Dueño' },
                  { id: 'recepcion', label: 'Recepción' },
                  { id: 'accesos', label: 'Accesos' },
                ] as const
              ).map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setDemoRole(r.id)}
                  className={`min-h-[38px] rounded-lg border px-2 text-xs font-semibold transition-colors ${
                    demoRole === r.id
                      ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                      : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:text-zinc-200'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>
            <button
              type="button"
              onClick={() => handleDemoEnter(demoRole)}
              disabled={loading}
              className="flex min-h-[44px] w-full items-center justify-center rounded-lg border border-zinc-700 bg-zinc-950 px-4 py-2.5 text-xs font-semibold text-zinc-200 transition-colors hover:border-zinc-500 hover:text-white"
            >
              Ingresar en Modo Local ({demoRole === 'admin' ? 'Dueño' : demoRole === 'recepcion' ? 'Recepción' : 'Accesos'})
            </button>
          </div>
        )}
      </div>

      <footer className="mt-6 flex flex-wrap items-center justify-center gap-x-3 gap-y-1 text-xs text-zinc-500">
        <button
          type="button"
          onClick={() => setLegalTab('privacidad')}
          className="transition-colors hover:text-zinc-300 hover:underline underline-offset-4"
        >
          Política de Privacidad
        </button>
        <span aria-hidden="true" className="text-zinc-700">·</span>
        <button
          type="button"
          onClick={() => setLegalTab('terminos')}
          className="transition-colors hover:text-zinc-300 hover:underline underline-offset-4"
        >
          Términos de Uso
        </button>
      </footer>

      <LegalModal
        open={legalTab !== null}
        initialTab={legalTab || 'privacidad'}
        gymName={settings.gymName || 'Nitrix'}
        onClose={() => setLegalTab(null)}
      />
    </main>
  );
};
