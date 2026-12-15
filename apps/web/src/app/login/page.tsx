'use client';

import { useState, type FormEvent } from 'react';
import { useRouter } from 'next/navigation';
import { Eye, EyeOff, Gamepad2, LockKeyhole, ShieldCheck } from 'lucide-react';
import { ApiError, apiRequest, setCachedCsrfToken } from '@/lib/api-client';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (submitting) return;

    const trimmedEmail = email.trim();
    if (!trimmedEmail || !password) {
      setErrorMessage('Enter both your email address and password.');
      return;
    }

    setSubmitting(true);
    setErrorMessage(null);

    try {
      const result = await apiRequest<{ csrfToken: string }>('/api/v1/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email: trimmedEmail, password }),
      });
      setCachedCsrfToken(result.csrfToken);
      router.replace('/super-admin/publisher');
    } catch (err) {
      if (err instanceof ApiError) {
        setErrorMessage(err.message);
      } else {
        setErrorMessage('Unable to reach the server. Please retry.');
      }
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center p-4">
      <div className="ess-card w-full max-w-md p-8">
        <div className="mb-7 flex items-center gap-3">
          <div className="ess-logo">
            <Gamepad2 className="h-5 w-5" />
          </div>
          <div>
            <p className="text-xs font-bold uppercase tracking-wider text-[var(--muted)]">
              ESS Super Admin
            </p>
            <h1 className="disp text-2xl font-extrabold text-[var(--ink)]">
              Publisher Control Center
            </h1>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4" noValidate>
          {errorMessage && (
            <div
              role="alert"
              className="rounded-2xl bg-[var(--coral-s)] px-4 py-3 text-sm font-medium text-[var(--coral)]"
            >
              {errorMessage}
            </div>
          )}

          <div>
            <label
              htmlFor="login-email"
              className="mb-1.5 block text-sm font-bold text-[var(--ink)]"
            >
              Work Email
            </label>
            <input
              id="login-email"
              name="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="admin@ess-publisher.local"
              className="ess-field-input"
            />
          </div>

          <div>
            <label
              htmlFor="login-password"
              className="mb-1.5 block text-sm font-bold text-[var(--ink)]"
            >
              Password
            </label>
            <div className="relative">
              <input
                id="login-password"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="current-password"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Enter password"
                className="ess-field-input pr-11"
              />
              <button
                type="button"
                aria-label={showPassword ? 'Hide password' : 'Show password'}
                onClick={() => setShowPassword((prev) => !prev)}
                className="absolute inset-y-0 right-0 flex items-center px-3.5 text-[var(--muted)] hover:text-[var(--ink)]"
              >
                {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
              </button>
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="ess-btn ess-btn-pri mt-2 w-full py-3 text-sm"
          >
            <LockKeyhole className="h-4 w-4" />
            {submitting ? 'Signing in...' : 'Sign In to ESS Super Admin'}
          </button>
        </form>

        <div className="mt-6 flex items-center gap-2 border-t border-[var(--line)] pt-4 text-xs text-[var(--muted)]">
          <ShieldCheck className="h-4 w-4 shrink-0 text-[var(--mint)]" />
          <span>Role-based session security with full audit logging.</span>
        </div>
      </div>
    </main>
  );
}
