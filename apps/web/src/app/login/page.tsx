'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect, useState, type FormEvent } from 'react';
import { Button, ErrorNote, Field, Input } from '../../components/ui';
import { BRAND } from '../../lib/brand';
import { useAction } from '../../lib/hooks';
import { homeFor, useSession } from '../../lib/session';

export default function LoginPage() {
  const { login, user, loading } = useSession();
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, run } = useAction();

  useEffect(() => {
    if (!loading && user) router.replace(homeFor(user));
  }, [user, loading, router]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const u = await run(() => login(email.trim(), password));
    if (u) router.replace(homeFor(u));
  };

  return (
    <div className="grid min-h-screen place-items-center p-4">
      <form onSubmit={submit} className="w-full max-w-sm space-y-4 glass-strong rounded-3xl p-8 shadow-xl backdrop-blur">
        <div className="text-center">
          <Link href="/" className="mx-auto block w-fit">
            <img src={BRAND.logoSrc} alt={BRAND.name} className="h-14 w-14 rounded-2xl shadow-lg shadow-brand-600/25" />
          </Link>
          <h1 className="mt-4 text-xl font-bold">Welcome back</h1>
          <p className="text-sm text-ink-600">Sign in to {BRAND.name}. Everyone uses their own email.</p>
        </div>
        <ErrorNote>{error}</ErrorNote>
        <Field label="Email">
          <Input type="email" autoComplete="email" required value={email} onChange={(e) => setEmail(e.target.value)} />
        </Field>
        <Field label="Password">
          <Input type="password" autoComplete="current-password" required value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <Button type="submit" className="w-full" size="lg" loading={busy}>
          Sign in
        </Button>
        <p className="text-center text-sm text-ink-600">
          New restaurant?{' '}
          <Link href="/signup" className="font-semibold text-brand-600">
            Start a free trial
          </Link>
        </p>
      </form>
    </div>
  );
}
