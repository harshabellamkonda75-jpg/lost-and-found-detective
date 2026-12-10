import { useEffect, useState, type FormEvent } from 'react';
import { Eye, EyeOff } from 'lucide-react';
import type { AdminBootstrapStatus, AppPage, PublicUser } from '../../shared/types.ts';
import { api, ApiError } from '../lib/api.ts';

type AuthMode = 'login' | 'register' | 'claim-admin';

interface AuthPageProps {
  onAuthenticated: (token: string, user: PublicUser) => void;
  onNavigate: (page: AppPage) => void;
  notice?: string | null;
}

export function AuthPage({ onAuthenticated, onNavigate, notice }: AuthPageProps) {
  const [mode, setMode] = useState<AuthMode>('login');
  const [bootstrap, setBootstrap] = useState<AdminBootstrapStatus | null>(null);
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [passcode, setPasscode] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    let active = true;
    api
      .getAdminBootstrapStatus()
      .then((status) => {
        if (active) setBootstrap(status);
      })
      .catch(() => {
        // Leave admin claim option hidden if status cannot be confirmed.
      });
    return () => {
      active = false;
    };
  }, []);

  const switchMode = (next: AuthMode) => {
    setMode(next);
    setError(null);
  };

  const handleSubmit = async (event: FormEvent) => {
    event.preventDefault();
    setError(null);

    if (!email.trim() || !password) {
      setError('Enter both your email address and password.');
      return;
    }
    if ((mode === 'register' || mode === 'claim-admin') && name.trim().length < 2) {
      setError('Enter your full name (at least 2 characters).');
      return;
    }
    if ((mode === 'register' || mode === 'claim-admin') && password.length < 8) {
      setError('Choose a password with at least 8 characters.');
      return;
    }

    setSubmitting(true);
    try {
      if (mode === 'login') {
        const result = await api.login({ email: email.trim(), password });
        onAuthenticated(result.token, result.user);
      } else if (mode === 'register') {
        const result = await api.register({ name: name.trim(), email: email.trim(), password });
        onAuthenticated(result.token, result.user);
      } else {
        const result = await api.claimAdmin({
          name: name.trim(),
          email: email.trim(),
          password,
          passcode: bootstrap?.requiresPasscode ? passcode : undefined,
        });
        onAuthenticated(result.token, result.user);
      }
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Unable to authenticate. Please try again.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="mx-auto flex min-h-[calc(100vh-180px)] max-w-[1040px] items-center px-4 py-12 sm:px-6 lg:px-8">
      <div className="grid w-full grid-cols-1 gap-10 lg:grid-cols-12 lg:items-start">
        <div className="lg:col-span-5 lg:pt-4">
          <h1 className="text-3xl font-bold tracking-tight text-slate-50">
            {mode === 'login'
              ? 'Sign in to your account'
              : mode === 'register'
                ? 'Create a student account'
                : 'Initial administrator setup'}
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-slate-300">
            {mode === 'claim-admin'
              ? bootstrap?.requiresPasscode
                ? 'Enter the server administrator setup passcode along with your credentials to provision a desk administrator account.'
                : 'No administrator account exists on this server yet. Claiming this form once creates the primary desk administrator and locks public setup.'
              : 'Accounts keep your lost and found reports synchronized, protect confidential verification answers, and deliver deduplicated match alerts.'}
          </p>

          <dl className="mt-8 space-y-5 border-t border-slate-800/80 pt-6 text-sm">
            <div>
              <dt className="font-medium text-slate-200">Role-based permissions</dt>
              <dd className="mt-1 text-slate-400">
                Standard self-registrations are assigned the Student role on the server. Administrators
                review ownership proofs and authorize handovers.
              </dd>
            </div>
            <div>
              <dt className="font-medium text-slate-200">Protected sessions</dt>
              <dd className="mt-1 text-slate-400">
                Passwords are salted and hashed with scrypt on the server. Active session tokens stay
                in runtime memory rather than browser storage.
              </dd>
            </div>
          </dl>

          <button
            type="button"
            onClick={() => onNavigate('browse')}
            className="mt-8 text-sm font-medium text-blue-400 hover:text-blue-300"
          >
            Continue browsing public listings without signing in
          </button>
        </div>

        <div className="rounded-lg border border-slate-800 bg-[#0F1A2E] p-6 sm:p-8 lg:col-span-7">
          <div
            role="tablist"
            aria-label="Account access mode"
            className="flex flex-wrap gap-1 rounded-md bg-[#080E1A] p-1"
          >
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'login'}
              onClick={() => switchMode('login')}
              className={`min-h-9 flex-1 rounded-sm px-3 py-1.5 text-sm font-medium transition-colors whitespace-nowrap ${
                mode === 'login' ? 'bg-[#16233B] text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Sign In
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={mode === 'register'}
              onClick={() => switchMode('register')}
              className={`min-h-9 flex-1 rounded-sm px-3 py-1.5 text-sm font-medium transition-colors whitespace-nowrap ${
                mode === 'register' ? 'bg-[#16233B] text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              Register
            </button>
            {bootstrap?.canClaim && (
              <button
                type="button"
                role="tab"
                aria-selected={mode === 'claim-admin'}
                onClick={() => switchMode('claim-admin')}
                className={`min-h-9 flex-1 rounded-sm px-3 py-1.5 text-sm font-medium transition-colors whitespace-nowrap ${
                  mode === 'claim-admin'
                    ? 'bg-[#16233B] text-white'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                Admin Setup
              </button>
            )}
          </div>

          {notice && (
            <p
              role="status"
              className="mt-5 rounded-md border border-blue-500/30 bg-blue-500/10 px-4 py-3 text-sm text-blue-200"
            >
              {notice}
            </p>
          )}

          {error && (
            <p
              role="alert"
              className="mt-5 rounded-md border border-rose-500/40 bg-rose-500/10 px-4 py-3 text-sm text-rose-200"
            >
              {error}
            </p>
          )}

          <form onSubmit={handleSubmit} noValidate className="mt-6 space-y-5">
            {(mode === 'register' || mode === 'claim-admin') && (
              <div>
                <label htmlFor="auth-name" className="block text-sm font-medium text-slate-200">
                  Full name
                </label>
                <input
                  id="auth-name"
                  name="name"
                  type="text"
                  autoComplete="name"
                  required
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="e.g., Kavya Sharma"
                  className="mt-1.5 block min-h-11 w-full rounded-md border border-slate-700 bg-[#080E1A] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                />
              </div>
            )}

            <div>
              <label htmlFor="auth-email" className="block text-sm font-medium text-slate-200">
                Institutional email
              </label>
              <input
                id="auth-email"
                name="email"
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="name@institution.edu"
                className="mt-1.5 block min-h-11 w-full rounded-md border border-slate-700 bg-[#080E1A] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
              />
            </div>

            <div>
              <label htmlFor="auth-password" className="block text-sm font-medium text-slate-200">
                Password
              </label>
              <div className="relative mt-1.5">
                <input
                  id="auth-password"
                  name="password"
                  type={showPassword ? 'text' : 'password'}
                  autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                  required
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  placeholder={mode === 'login' ? 'Enter your password' : 'At least 8 characters'}
                  className="block min-h-11 w-full rounded-md border border-slate-700 bg-[#080E1A] py-2.5 pr-11 pl-3.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((prev) => !prev)}
                  aria-label={showPassword ? 'Hide password' : 'Show password'}
                  className="absolute inset-y-0 right-1 inline-flex w-9 items-center justify-center rounded-md text-slate-400 hover:text-slate-200"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            {mode === 'claim-admin' && bootstrap?.requiresPasscode && (
              <div>
                <label htmlFor="auth-passcode" className="block text-sm font-medium text-slate-200">
                  Administrator setup passcode
                </label>
                <input
                  id="auth-passcode"
                  name="passcode"
                  type="password"
                  required
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder="Configured server passcode"
                  className="mt-1.5 block min-h-11 w-full rounded-md border border-slate-700 bg-[#080E1A] px-3.5 py-2.5 text-sm text-slate-100 placeholder:text-slate-500 focus:border-blue-500 focus:outline-none"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="min-h-11 w-full rounded-md bg-blue-600 px-5 py-2.5 text-sm font-medium text-white transition-colors hover:bg-blue-500 disabled:opacity-60"
            >
              {submitting
                ? 'Please wait...'
                : mode === 'login'
                  ? 'Sign In'
                  : mode === 'register'
                    ? 'Create Student Account'
                    : 'Claim Administrator Account'}
            </button>
          </form>
        </div>
      </div>
    </div>
  );
}
