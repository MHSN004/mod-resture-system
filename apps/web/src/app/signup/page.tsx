'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Suspense, useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import { Button, ErrorNote, Field, Input, Loading } from '../../components/ui';
import { api } from '../../lib/api';
import { pkr } from '../../lib/format';
import { useAction } from '../../lib/hooks';
import { useSession } from '../../lib/session';
import type { Plan } from '../../lib/types';

function SignupForm() {
  const { signup } = useSession();
  const router = useRouter();
  const params = useSearchParams();
  const [plans, setPlans] = useState<Plan[] | null>(null);
  const [planId, setPlanId] = useState<string>(params.get('plan') ?? '');
  const [form, setForm] = useState({ restaurantName: '', ownerName: '', email: '', phone: '', password: '' });
  const { busy, error, run } = useAction();

  useEffect(() => {
    api<Plan[]>('/plans', { auth: false })
      .then((p) => {
        setPlans(p);
        setPlanId((cur) => cur || p[0]?.id || '');
      })
      .catch(() => setPlans([]));
  }, []);

  const set = (k: keyof typeof form) => (e: { target: { value: string } }) => setForm((f) => ({ ...f, [k]: e.target.value }));

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const u = await run(() =>
      signup({ ...form, email: form.email.trim(), phone: form.phone.trim() || undefined, planId: planId || undefined }),
    );
    if (u) router.replace('/app/branches?welcome=1');
  };

  if (plans === null) return <Loading />;
  return (
    <form onSubmit={submit} className="w-full max-w-2xl space-y-5 rounded-3xl border border-slate-200/80 bg-white/90 p-8 shadow-xl backdrop-blur">
      <div>
        <h1 className="text-2xl font-bold">Start your free trial</h1>
        <p className="text-sm text-ink-600">No card needed. Add your branches, menu and staff in minutes.</p>
      </div>
      {plans.length === 0 ? (
        <ErrorNote>Signups open once the platform admin publishes a plan. Please check back soon.</ErrorNote>
      ) : (
        <div className="grid gap-3 sm:grid-cols-3">
          {plans.map((p) => (
            <button
              type="button"
              key={p.id}
              onClick={() => setPlanId(p.id)}
              className={`rounded-2xl border p-4 text-left transition ${planId === p.id ? 'border-brand-500 bg-brand-50 ring-4 ring-brand-500/15' : 'border-slate-200 bg-white hover:border-slate-300'}`}
            >
              <div className="font-semibold">{p.name}</div>
              <div className="text-lg font-bold">{pkr(p.monthlyPrice)}<span className="text-xs font-normal text-ink-600">/mo</span></div>
              <div className="mt-1 text-xs text-ink-600">
                {p.maxBranches} branch{p.maxBranches > 1 ? 'es' : ''} · {p.maxStaff} staff{p.trialDays ? ` · ${p.trialDays}-day trial` : ''}
              </div>
            </button>
          ))}
        </div>
      )}
      <ErrorNote>{error}</ErrorNote>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Restaurant name">
          <Input required minLength={2} value={form.restaurantName} onChange={set('restaurantName')} placeholder="e.g. Karachi Grill" />
        </Field>
        <Field label="Your name">
          <Input required minLength={2} value={form.ownerName} onChange={set('ownerName')} />
        </Field>
        <Field label="Email">
          <Input type="email" required value={form.email} onChange={set('email')} />
        </Field>
        <Field label="Mobile (optional)" hint="Format 03001234567">
          <Input value={form.phone} onChange={set('phone')} placeholder="03001234567" />
        </Field>
        <Field label="Password" hint="At least 8 characters">
          <Input type="password" required minLength={8} value={form.password} onChange={set('password')} />
        </Field>
      </div>
      <Button type="submit" size="lg" className="w-full" loading={busy} disabled={plans.length === 0}>
        Create my restaurant
      </Button>
      <p className="text-center text-sm text-ink-600">
        Already have an account?{' '}
        <Link href="/login" className="font-semibold text-brand-600">
          Sign in
        </Link>
      </p>
    </form>
  );
}

export default function SignupPage() {
  return (
    <div className="grid min-h-screen place-items-center p-4">
      <Suspense fallback={<Loading />}>
        <SignupForm />
      </Suspense>
    </div>
  );
}
