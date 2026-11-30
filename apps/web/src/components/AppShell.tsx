'use client';

import type { Permission } from '@mrs/shared-types';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { day, label } from '../lib/format';
import { homeFor, useSession } from '../lib/session';
import { Badge, Loading, Select } from './ui';

export interface NavItem {
  href: string;
  label: string;
  icon: string;
  perm?: Permission;
  ownerOnly?: boolean;
  needsBranch?: boolean;
}

export const APP_NAV: { section: string; items: NavItem[] }[] = [
  {
    section: 'Service',
    items: [
      { href: '/app', label: 'Dashboard', icon: '◧', perm: 'reports.sales' },
      { href: '/app/pos', label: 'POS', icon: '▣', perm: 'payments.collect', needsBranch: true },
      { href: '/app/floor', label: 'Floor & tables', icon: '▦', perm: 'orders.create', needsBranch: true },
      { href: '/app/kitchen', label: 'Kitchen', icon: '♨', perm: 'orders.kitchen', needsBranch: true },
      { href: '/app/orders', label: 'Orders', icon: '☰', perm: 'orders.create', needsBranch: true },
      { href: '/app/deliveries', label: 'Deliveries', icon: '➤', perm: 'orders.create', needsBranch: true },
    ],
  },
  {
    section: 'Manage',
    items: [
      { href: '/app/menu', label: 'Menu', icon: '❖', perm: 'menu.manage' },
      { href: '/app/tables', label: 'Tables & QR', icon: '⌗', perm: 'tables.manage', needsBranch: true },
      { href: '/app/inventory', label: 'Inventory', icon: '▤', perm: 'inventory.manage', needsBranch: true },
      { href: '/app/expenses', label: 'Expenses', icon: '₨', perm: 'expenses.manage' },
      { href: '/app/reports', label: 'Reports', icon: '◔', perm: 'reports.sales' },
      { href: '/app/staff', label: 'Staff', icon: '☺', perm: 'staff.manage' },
    ],
  },
  {
    section: 'Business',
    items: [
      { href: '/app/branches', label: 'Branches', icon: '⌂', perm: 'branch.manage' },
      { href: '/app/subscription', label: 'Subscription', icon: '★', perm: 'org.settings' },
      { href: '/app/audit', label: 'Activity log', icon: '⏱', perm: 'audit.read' },
      { href: '/app/settings', label: 'Settings', icon: '⚙' },
    ],
  },
];

export const ADMIN_NAV: { section: string; items: NavItem[] }[] = [
  {
    section: 'Platform',
    items: [
      { href: '/admin', label: 'Overview', icon: '◧' },
      { href: '/admin/restaurants', label: 'Restaurants', icon: '⌂' },
      { href: '/admin/payments', label: 'Subscription payments', icon: '₨' },
      { href: '/admin/plans', label: 'Plans', icon: '★' },
      { href: '/admin/audit', label: 'Activity log', icon: '⏱' },
      { href: '/app/settings', label: 'My account', icon: '⚙' },
    ],
  },
];

function useGuard(kind: 'app' | 'admin') {
  const { user, loading } = useSession();
  const router = useRouter();
  useEffect(() => {
    if (loading) return;
    if (!user) router.replace('/login');
    else if (kind === 'admin' && user.role !== 'SUPER_ADMIN') router.replace(homeFor(user));
  }, [user, loading, kind, router]);
  return { ready: !loading && !!user && (kind === 'app' || user.role === 'SUPER_ADMIN') };
}

export function AppShell({ kind, children }: { kind: 'app' | 'admin'; children: ReactNode }) {
  const { ready } = useGuard(kind);
  const { user, can, branches, branchId, setBranchId, logout } = useSession();
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [pathname]);

  if (!ready || !user) return <Loading />;
  const nav = (kind === 'admin' || user.role === 'SUPER_ADMIN' ? ADMIN_NAV : APP_NAV)
    .map((s) => ({ ...s, items: s.items.filter((i) => (!i.perm || can(i.perm)) && (!i.ownerOnly || user.role === 'OWNER')) }))
    .filter((s) => s.items.length);
  const sub = user.organization?.subscription;
  const expired = sub ? new Date(sub.currentPeriodEnd).getTime() < Date.now() : false;

  const sidebar = (
    <nav className="flex h-full flex-col gap-6 p-4">
      <Link href={homeFor(user)} className="flex items-center gap-2 px-2">
        <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 font-bold text-white shadow-md shadow-brand-600/30">R</span>
        <span className="leading-tight">
          <span className="block font-bold">{user.organization?.name ?? 'Platform admin'}</span>
          <span className="block text-xs text-ink-600">Restaurant System</span>
        </span>
      </Link>

      {kind === 'app' && user.organizationId && branches.length > 0 && (
        <div className="px-2">
          <div className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-ink-600">Branch</div>
          <Select value={branchId ?? ''} onChange={(e) => setBranchId(e.target.value)} aria-label="Branch">
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name} ({b.code})
              </option>
            ))}
          </Select>
        </div>
      )}

      <div className="flex-1 space-y-5 overflow-y-auto">
        {nav.map((s) => (
          <div key={s.section}>
            <div className="mb-1 px-2 text-[11px] font-semibold uppercase tracking-wider text-ink-600">{s.section}</div>
            <ul className="space-y-0.5">
              {s.items.map((i) => {
                const active = i.href === pathname || (i.href !== '/app' && i.href !== '/admin' && pathname.startsWith(i.href));
                return (
                  <li key={i.href}>
                    <Link
                      href={i.href}
                      className={`flex items-center gap-3 rounded-xl px-3 py-2 text-sm font-medium transition ${
                        active ? 'bg-brand-600 text-white shadow-sm shadow-brand-600/30' : 'text-ink-700 hover:bg-white/80'
                      }`}
                    >
                      <span className="w-4 text-center opacity-80">{i.icon}</span>
                      {i.label}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>

      <div className="rounded-2xl border border-slate-200/80 bg-white/80 p-3">
        <div className="truncate text-sm font-semibold">{user.name}</div>
        <div className="mb-2 flex items-center gap-2 text-xs text-ink-600">
          <Badge color="brand">{label(user.role)}</Badge>
          <span className="truncate">{user.email}</span>
        </div>
        <button onClick={() => void logout()} className="w-full rounded-lg px-2 py-1.5 text-left text-sm text-red-600 hover:bg-red-50">
          Sign out
        </button>
      </div>
    </nav>
  );

  return (
    <div className="min-h-screen lg:flex">
      <aside className="no-print hidden w-64 shrink-0 border-r border-slate-200/70 bg-white/50 backdrop-blur-xl lg:block lg:h-screen lg:sticky lg:top-0">{sidebar}</aside>
      {open && (
        <div className="fixed inset-0 z-40 bg-slate-900/30 lg:hidden" onClick={() => setOpen(false)}>
          <aside className="h-full w-72 bg-white shadow-xl" onClick={(e) => e.stopPropagation()}>
            {sidebar}
          </aside>
        </div>
      )}
      <div className="min-w-0 flex-1">
        <header className="no-print sticky top-0 z-30 flex items-center gap-3 border-b border-slate-200/70 bg-white/70 px-4 py-3 backdrop-blur-xl lg:hidden">
          <button onClick={() => setOpen(true)} className="rounded-lg border border-slate-200 px-2.5 py-1.5" aria-label="Menu">
            ☰
          </button>
          <span className="font-semibold">{user.organization?.name ?? 'Platform admin'}</span>
        </header>
        {kind === 'app' && sub && (expired || sub.status === 'TRIAL') && (
          <div className={`no-print px-4 py-2 text-center text-sm ${expired ? 'bg-red-600 text-white' : 'bg-sky-50 text-sky-800'}`}>
            {expired ? (
              <>
                Your subscription ended on {day(sub.currentPeriodEnd)}. You can view data and settle bills, but cannot add new orders or records.{' '}
                {can('org.settings') && (
                  <Link href="/app/subscription" className="font-semibold underline">
                    Renew now
                  </Link>
                )}
              </>
            ) : (
              <>
                Free trial on the {sub.plan.name} plan until {day(sub.currentPeriodEnd)}.{' '}
                {can('org.settings') && (
                  <Link href="/app/subscription" className="font-semibold underline">
                    Choose a plan
                  </Link>
                )}
              </>
            )}
          </div>
        )}
        <main className="mx-auto max-w-7xl p-4 sm:p-6 lg:p-8">{children}</main>
      </div>
    </div>
  );
}

/** For pages that work on one branch. */
export function NeedsBranch({ children }: { children: ReactNode }) {
  const { branchId, can } = useSession();
  if (!branchId) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-300 bg-white/60 p-10 text-center">
        <p className="font-medium">No branch yet</p>
        <p className="mt-1 text-sm text-ink-600">
          {can('branch.manage') ? (
            <Link href="/app/branches" className="font-semibold text-brand-600 underline">
              Create your first branch
            </Link>
          ) : (
            'Ask the owner to assign you to a branch.'
          )}
        </p>
      </div>
    );
  }
  return <>{children}</>;
}
