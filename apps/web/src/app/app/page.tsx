'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { Icon, type IconName } from '../../components/icons';
import { Card, Loading, Stat, StatusBadge } from '../../components/ui';
import { label, pkr, time } from '../../lib/format';
import { useApi, useLive } from '../../lib/hooks';
import { homeFor, useSession } from '../../lib/session';
import type { Staff } from '../../lib/types';

interface Dashboard {
  date: string;
  salesToday: number;
  ordersToday: number;
  averageOrder: number;
  openOrders: number;
  pendingQrApprovals: number;
  branches: { id: string; name: string; code: string; isActive: boolean; salesToday: number; ordersToday: number }[];
  recentOrders: { id: string; orderNumber: number; type: string; status: string; total: number; createdAt: string; branchId: string; table: { label: string } | null }[];
}

function SetupChecklist() {
  const { user, branches, branchId } = useSession();
  const isOwner = user?.role === 'OWNER';
  const { data: menu } = useApi<{ categories: { items: unknown[] }[] }>(isOwner ? '/menu' : null);
  const { data: floor } = useApi<{ tables: unknown[] }>(branchId ? `/branches/${branchId}/floor` : null);
  const { data: staff } = useApi<Staff[]>(isOwner ? '/staff' : null);
  const { data: orders } = useApi<unknown[]>(branchId ? `/branches/${branchId}/orders?limit=1` : null);
  if (!isOwner) return null;

  const steps: { done: boolean; title: string; text: string; href: string }[] = [
    { done: branches.length > 0, title: 'Add your branch', text: 'Name, city, tax and service charge', href: '/app/branches' },
    { done: (menu?.categories ?? []).some((c) => c.items.length > 0), title: 'Build your menu', text: 'Categories, items, sizes and add-ons', href: '/app/menu' },
    { done: (floor?.tables.length ?? 0) > 0, title: 'Add tables and print QR codes', text: 'Guests can scan and order', href: '/app/tables' },
    { done: (staff?.length ?? 0) > 0, title: 'Add your staff', text: 'Each person gets their own login', href: '/app/staff' },
    { done: (orders?.length ?? 0) > 0, title: 'Take your first order', text: 'Open the POS and send an order', href: '/app/pos' },
  ];
  const done = steps.filter((s) => s.done).length;
  if (done === steps.length || !menu || !staff) return null;

  return (
    <Card className="mb-6">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div>
          <h2 className="text-lg font-semibold">Set up your restaurant</h2>
          <p className="text-sm text-ink-600">
            {done} of {steps.length} done
          </p>
        </div>
        <div className="h-2 w-40 overflow-hidden rounded-full bg-white/70">
          <div className="h-2 rounded-full bg-gradient-to-r from-brand-400 to-brand-600" style={{ width: `${(done / steps.length) * 100}%` }} />
        </div>
      </div>
      <ol className="grid gap-2 sm:grid-cols-2 lg:grid-cols-5">
        {steps.map((s, i) => (
          <li key={s.title}>
            <Link href={s.href} className={`flex h-full flex-col rounded-2xl p-3 transition ${s.done ? 'bg-emerald-50/70' : 'bg-white/70 hover:bg-white'}`}>
              <span className={`mb-2 grid h-7 w-7 place-items-center rounded-full text-xs font-bold ${s.done ? 'bg-emerald-500 text-white' : 'bg-brand-100 text-brand-700'}`}>
                {s.done ? <Icon name="check" className="h-4 w-4" /> : i + 1}
              </span>
              <span className={`text-sm font-semibold ${s.done ? 'text-emerald-800' : ''}`}>{s.title}</span>
              <span className="text-xs text-ink-600">{s.text}</span>
            </Link>
          </li>
        ))}
      </ol>
    </Card>
  );
}

function QuickActions() {
  const { can } = useSession();
  const actions: { href: string; title: string; text: string; icon: IconName; show: boolean }[] = [
    { href: '/app/pos', title: 'New order', text: 'POS counter', icon: 'pos', show: can('payments.collect') },
    { href: '/app/floor', title: 'Tables', text: 'Floor & QR orders', icon: 'floor', show: can('orders.create') },
    { href: '/app/kitchen', title: 'Kitchen', text: 'Live tickets', icon: 'kitchen', show: can('orders.kitchen') },
    { href: '/app/reports', title: 'Reports', text: 'Sales & profit', icon: 'money', show: can('reports.sales') },
  ];
  return (
    <div className="mb-6 grid grid-cols-2 gap-3 lg:grid-cols-4">
      {actions
        .filter((a) => a.show)
        .map((a) => (
          <Link key={a.href} href={a.href} className="glass group flex items-center gap-3 rounded-3xl p-4 transition hover:-translate-y-0.5 hover:bg-white/80">
            <span className="grid h-11 w-11 place-items-center rounded-2xl bg-gradient-to-br from-brand-400 to-brand-600 text-white shadow-md shadow-brand-600/25">
              <Icon name={a.icon} />
            </span>
            <span className="leading-tight">
              <span className="block font-semibold">{a.title}</span>
              <span className="block text-xs text-ink-600">{a.text}</span>
            </span>
          </Link>
        ))}
    </div>
  );
}

export default function DashboardPage() {
  const { user, can, branchId } = useSession();
  const router = useRouter();
  const allowed = can('reports.sales');
  useEffect(() => {
    if (user && !allowed) router.replace(homeFor(user));
  }, [user, allowed, router]);

  const { data, loading, reload } = useApi<Dashboard>(allowed ? '/reports/dashboard' : null);
  useLive(allowed ? branchId : null, (t) => {
    if (t !== 'kitchen.updated') void reload();
  });

  if (!allowed || !user) return null;
  const hour = Number(new Intl.DateTimeFormat('en-GB', { hour: 'numeric', hour12: false, timeZone: 'Asia/Karachi' }).format(new Date()));
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  return (
    <>
      <div className="mb-5">
        <h1 className="text-2xl font-bold tracking-tight">
          {greeting}, {user.name.split(' ')[0]}
        </h1>
        <p className="text-sm text-ink-600">Here is how your restaurant is doing today.</p>
      </div>
      <SetupChecklist />
      <QuickActions />
      {loading && !data ? (
        <Loading />
      ) : data ? (
        <>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Stat label="Sales today" value={pkr(data.salesToday)} tone="brand" />
            <Stat label="Paid orders" value={data.ordersToday} hint={`Average ${pkr(data.averageOrder)}`} />
            <Stat label="Open orders" value={data.openOrders} hint={<Link href="/app/orders" className="font-semibold text-brand-700">See all →</Link>} />
            <Stat
              label="QR orders waiting"
              value={data.pendingQrApprovals}
              tone={data.pendingQrApprovals ? 'bad' : 'default'}
              hint={data.pendingQrApprovals ? <Link href="/app/floor" className="font-semibold text-brand-700">Approve now →</Link> : 'Nothing waiting'}
            />
          </div>

          <div className="mt-6 grid gap-6 lg:grid-cols-5">
            {data.branches.length > 1 && (
              <Card title="Branches today" className="lg:col-span-2">
                <ul className="space-y-2">
                  {data.branches.map((b) => {
                    const max = Math.max(1, ...data.branches.map((x) => x.salesToday));
                    return (
                      <li key={b.id}>
                        <div className="flex items-center justify-between text-sm">
                          <span className="font-medium">{b.name}</span>
                          <span className="font-semibold tabular-nums">{pkr(b.salesToday)}</span>
                        </div>
                        <div className="mt-1 h-1.5 rounded-full bg-white/70">
                          <div className="h-1.5 rounded-full bg-gradient-to-r from-brand-400 to-brand-600" style={{ width: `${(b.salesToday / max) * 100}%` }} />
                        </div>
                      </li>
                    );
                  })}
                </ul>
              </Card>
            )}
            <Card title="Latest orders" className={data.branches.length > 1 ? 'lg:col-span-3' : 'lg:col-span-5'}>
              {data.recentOrders.length === 0 ? (
                <p className="text-sm text-ink-600">No orders yet. Start from the POS.</p>
              ) : (
                <ul className="divide-y divide-white/70">
                  {data.recentOrders.map((o) => (
                    <li key={o.id} className="flex items-center gap-3 py-2.5 text-sm">
                      <span className="w-12 font-bold">#{o.orderNumber}</span>
                      <span className="flex-1 text-ink-700">
                        {label(o.type)}
                        {o.table ? ` · ${o.table.label}` : ''} · {time(o.createdAt)}
                      </span>
                      <StatusBadge status={o.status} />
                      <span className="w-24 text-right font-semibold tabular-nums">{pkr(o.total)}</span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </>
      ) : null}
    </>
  );
}
