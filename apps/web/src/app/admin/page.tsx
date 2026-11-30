'use client';

import Link from 'next/link';
import { Card, Loading, PageHeader, Stat } from '../../components/ui';
import { pkr } from '../../lib/format';
import { useApi } from '../../lib/hooks';
import type { Plan } from '../../lib/types';

interface OrgRow {
  id: string;
  name: string;
  status: string;
  createdAt: string;
  subscription: { status: string; currentPeriodEnd: string; plan: { name: string } } | null;
}

export default function AdminHome() {
  const { data: orgs } = useApi<OrgRow[]>('/admin/organizations');
  const { data: pending } = useApi<{ id: string; amount: number }[]>('/admin/subscription-payments?status=PENDING');
  const { data: plans } = useApi<(Plan & { _count: { subscriptions: number } })[]>('/admin/plans');
  if (!orgs || !pending || !plans) return <Loading />;

  const now = Date.now();
  const active = orgs.filter((o) => o.status === 'ACTIVE' && o.subscription && new Date(o.subscription.currentPeriodEnd).getTime() > now);
  const paying = active.filter((o) => o.subscription?.status === 'ACTIVE').length;
  const trials = active.filter((o) => o.subscription?.status === 'TRIAL').length;
  const mrr = active
    .filter((o) => o.subscription?.status === 'ACTIVE')
    .reduce((s, o) => s + (plans.find((p) => p.name === o.subscription?.plan.name)?.monthlyPrice ?? 0), 0);

  return (
    <>
      <PageHeader title="Platform overview" />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Restaurants" value={orgs.length} hint={`${orgs.filter((o) => o.status === 'SUSPENDED').length} suspended`} />
        <Stat label="Paying" value={paying} hint={`${trials} on trial`} tone="good" />
        <Stat label="Monthly revenue" value={pkr(mrr)} tone="brand" hint="Active paid plans" />
        <Stat
          label="Payments to review"
          value={pending.length}
          tone={pending.length ? 'bad' : 'default'}
          hint={pending.length ? <Link className="font-semibold text-brand-600" href="/admin/payments">Review →</Link> : 'Nothing pending'}
        />
      </div>
      {plans.length === 0 && (
        <Card className="mt-6">
          <p className="text-sm">
            No plans yet, so restaurants cannot sign up.{' '}
            <Link href="/admin/plans" className="font-semibold text-brand-600 underline">
              Create your first plan
            </Link>
          </p>
        </Card>
      )}
      <Card title="Newest restaurants" className="mt-6" actions={<Link href="/admin/restaurants" className="text-sm font-medium text-brand-600">All →</Link>}>
        <ul className="divide-y divide-slate-100 text-sm">
          {orgs.slice(0, 8).map((o) => (
            <li key={o.id} className="flex justify-between py-2">
              <span>{o.name}</span>
              <span className="text-ink-600">{o.subscription ? `${o.subscription.plan.name} · ${o.subscription.status}` : 'No plan'}</span>
            </li>
          ))}
        </ul>
      </Card>
    </>
  );
}
