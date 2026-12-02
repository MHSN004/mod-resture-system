'use client';

import type { Permission, Role } from '@mrs/shared-types';
import Link from 'next/link';
import { usePathname, useRouter } from 'next/navigation';
import { useEffect, useState, type ReactNode } from 'react';
import { BRAND } from '../lib/brand';
import { day, label } from '../lib/format';
import { homeFor, useSession } from '../lib/session';
import { Icon, type IconName } from './icons';
import { Loading, Select } from './ui';

interface Page {
  href: string;
  label: string;
  icon: IconName;
  perm?: Permission;
}
interface Section {
  label: string;
  icon: IconName;
  pages: Page[];
}

/** Owner and manager: 7 groups instead of 16 links. Pages inside a group show as tabs. */
const APP_SECTIONS: Section[] = [
  { label: 'Home', icon: 'home', pages: [{ href: '/app', label: 'Today', icon: 'home', perm: 'reports.sales' }] },
  {
    label: 'Service',
    icon: 'service',
    pages: [
      { href: '/app/pos', label: 'POS', icon: 'pos', perm: 'payments.collect' },
      { href: '/app/floor', label: 'Tables', icon: 'floor', perm: 'orders.create' },
      { href: '/app/kitchen', label: 'Kitchen', icon: 'kitchen', perm: 'orders.kitchen' },
      { href: '/app/orders', label: 'Orders', icon: 'orders', perm: 'orders.create' },
      { href: '/app/deliveries', label: 'Delivery', icon: 'delivery', perm: 'orders.create' },
    ],
  },
  { label: 'Menu', icon: 'menu', pages: [{ href: '/app/menu', label: 'Menu', icon: 'menu', perm: 'menu.manage' }] },
  { label: 'Stock', icon: 'stock', pages: [{ href: '/app/inventory', label: 'Stock', icon: 'stock', perm: 'inventory.manage' }] },
  {
    label: 'Money',
    icon: 'money',
    pages: [
      { href: '/app/reports', label: 'Reports', icon: 'money', perm: 'reports.sales' },
      { href: '/app/expenses', label: 'Expenses', icon: 'money', perm: 'expenses.manage' },
    ],
  },
  {
    label: 'Team & setup',
    icon: 'team',
    pages: [
      { href: '/app/staff', label: 'Staff', icon: 'team', perm: 'staff.manage' },
      { href: '/app/tables', label: 'Tables & QR', icon: 'floor', perm: 'tables.manage' },
      { href: '/app/branches', label: 'Branches', icon: 'platform', perm: 'branch.manage' },
    ],
  },
  {
    label: 'Account',
    icon: 'settings',
    pages: [
      { href: '/app/settings', label: 'My account', icon: 'settings' },
      { href: '/app/subscription', label: 'Subscription', icon: 'settings', perm: 'org.settings' },
      { href: '/app/audit', label: 'Activity', icon: 'orders', perm: 'audit.read' },
    ],
  },
];

const ADMIN_SECTIONS: Section[] = [
  { label: 'Overview', icon: 'home', pages: [{ href: '/admin', label: 'Overview', icon: 'home' }] },
  {
    label: 'Restaurants',
    icon: 'platform',
    pages: [
      { href: '/admin/restaurants', label: 'Restaurants', icon: 'platform' },
      { href: '/admin/payments', label: 'Payments', icon: 'money' },
    ],
  },
  { label: 'Plans', icon: 'stock', pages: [{ href: '/admin/plans', label: 'Plans', icon: 'stock' }] },
  {
    label: 'Account',
    icon: 'settings',
    pages: [
      { href: '/app/settings', label: 'My account', icon: 'settings' },
      { href: '/admin/audit', label: 'Activity', icon: 'orders' },
    ],
  },
];

/** Staff screens: only what the job needs. */
const STAFF_PAGES: Partial<Record<Role, Page[]>> = {
  CASHIER: [
    { href: '/app/pos', label: 'POS', icon: 'pos' },
    { href: '/app/orders', label: 'Orders', icon: 'orders' },
    { href: '/app/deliveries', label: 'Delivery', icon: 'delivery' },
    { href: '/app/settings', label: 'Me', icon: 'settings' },
  ],
  WAITER: [
    { href: '/app/floor', label: 'Tables', icon: 'floor' },
    { href: '/app/orders', label: 'Orders', icon: 'orders' },
    { href: '/app/deliveries', label: 'Delivery', icon: 'delivery' },
    { href: '/app/settings', label: 'Me', icon: 'settings' },
  ],
  KITCHEN: [
    { href: '/app/kitchen', label: 'Kitchen', icon: 'kitchen' },
    { href: '/app/settings', label: 'Me', icon: 'settings' },
  ],
};

const isActive = (href: string, path: string) => href === path || (href !== '/app' && href !== '/admin' && path.startsWith(href + '/')) || (href !== '/app' && href !== '/admin' && path === href);

function useGuard(kind: 'app' | 'admin') {
  const { user, loading } = useSession();
  const router = useRouter();
  useEffect(() => {
    if (loading) return;
    if (!user) router.replace('/login');
    else if (kind === 'admin' && user.role !== 'SUPER_ADMIN') router.replace(homeFor(user));
  }, [user, loading, kind, router]);
  return !loading && !!user && (kind === 'app' || user.role === 'SUPER_ADMIN');
}

export function Logo({ compact }: { compact?: boolean }) {
  const { user } = useSession();
  return (
    <span className="flex items-center gap-2.5">
      <img src={BRAND.logoSrc} alt="" className="h-9 w-9 rounded-xl shadow-md shadow-brand-600/20" />
      {!compact && (
        <span className="leading-tight">
          <span className="block max-w-[11rem] truncate font-bold">{user?.organization?.name ?? BRAND.name}</span>
          <span className="block text-xs text-ink-600">{user?.organization ? BRAND.name : BRAND.tagline}</span>
        </span>
      )}
    </span>
  );
}

function BranchPicker() {
  const { branches, branchId, setBranchId } = useSession();
  if (branches.length === 0) return null;
  if (branches.length === 1) return <span className="glass rounded-xl px-3 py-1.5 text-sm font-medium">{branches[0]!.name}</span>;
  return (
    <Select value={branchId ?? ''} onChange={(e) => setBranchId(e.target.value)} aria-label="Branch" className="!w-auto !py-1.5">
      {branches.map((b) => (
        <option key={b.id} value={b.id}>
          {b.name}
        </option>
      ))}
    </Select>
  );
}

function SubscriptionBanner() {
  const { user, can } = useSession();
  const sub = user?.organization?.subscription;
  if (!sub) return null;
  const expired = new Date(sub.currentPeriodEnd).getTime() < Date.now();
  const daysLeft = Math.ceil((new Date(sub.currentPeriodEnd).getTime() - Date.now()) / 86_400_000);
  if (!expired && !(sub.status === 'TRIAL' && daysLeft <= 7)) return null;
  return (
    <div className={`no-print mx-auto mb-4 flex max-w-7xl flex-wrap items-center justify-between gap-2 rounded-2xl px-4 py-2.5 text-sm ${expired ? 'bg-red-600 text-white' : 'glass text-sky-900'}`}>
      <span>
        {expired
          ? `Subscription ended on ${day(sub.currentPeriodEnd)}. You can view data and settle bills, but cannot take new orders.`
          : `Free trial: ${daysLeft} day${daysLeft === 1 ? '' : 's'} left.`}
      </span>
      {can('org.settings') && (
        <Link href="/app/subscription" className={`rounded-lg px-3 py-1 font-semibold ${expired ? 'bg-white text-red-700' : 'bg-white/80'}`}>
          {expired ? 'Renew now' : 'Choose a plan'}
        </Link>
      )}
    </div>
  );
}

function UserChip({ onDark }: { onDark?: boolean }) {
  const { user, logout } = useSession();
  if (!user) return null;
  return (
    <div className="flex items-center gap-2">
      <span className={`hidden text-right text-xs leading-tight sm:block ${onDark ? 'text-white/80' : 'text-ink-600'}`}>
        <span className={`block text-sm font-semibold ${onDark ? 'text-white' : 'text-ink-900'}`}>{user.name}</span>
        {label(user.role)}
      </span>
      <button onClick={() => void logout()} className="glass grid h-9 w-9 place-items-center rounded-xl text-ink-700 hover:text-red-600" title="Sign out" aria-label="Sign out">
        <Icon name="logout" className="h-4 w-4" />
      </button>
    </div>
  );
}

/** Kitchen, waiter, cashier: one top bar with their few screens, bottom tabs on phones. */
function StaffShell({ pages, children }: { pages: Page[]; children: ReactNode }) {
  const pathname = usePathname();
  return (
    <div className="min-h-screen pb-20 md:pb-0">
      <header className="no-print sticky top-0 z-30 px-3 pt-3 sm:px-4">
        <div className="glass mx-auto flex max-w-7xl items-center gap-3 rounded-2xl px-3 py-2">
          <Logo />
          <nav className="ml-4 hidden gap-1 md:flex">
            {pages.map((p) => (
              <Link
                key={p.href}
                href={p.href}
                className={`flex items-center gap-2 rounded-xl px-3 py-2 text-sm font-medium transition ${isActive(p.href, pathname) ? 'bg-white text-ink-900 shadow-sm' : 'text-ink-700 hover:bg-white/60'}`}
              >
                <Icon name={p.icon} className="h-4 w-4" />
                {p.label}
              </Link>
            ))}
          </nav>
          <div className="ml-auto flex items-center gap-2">
            <BranchPicker />
            <UserChip />
          </div>
        </div>
      </header>
      <main className="mx-auto max-w-7xl p-3 sm:p-5">
        <SubscriptionBanner />
        {children}
      </main>
      <nav className="no-print fixed inset-x-3 bottom-3 z-30 md:hidden">
        <div className="glass-strong flex justify-around rounded-2xl p-1.5">
          {pages.map((p) => (
            <Link key={p.href} href={p.href} className={`flex flex-1 flex-col items-center gap-0.5 rounded-xl py-1.5 text-[11px] font-medium ${isActive(p.href, pathname) ? 'bg-brand-600 text-white' : 'text-ink-700'}`}>
              <Icon name={p.icon} className="h-5 w-5" />
              {p.label}
            </Link>
          ))}
        </div>
      </nav>
    </div>
  );
}

/** Owner, manager and platform admin: short sidebar of groups + tabs inside each group. */
function FullShell({ sections, children }: { sections: Section[]; children: ReactNode }) {
  const pathname = usePathname();
  const [open, setOpen] = useState(false);
  useEffect(() => setOpen(false), [pathname]);
  const current = sections.find((s) => s.pages.some((p) => isActive(p.href, pathname)));

  const sidebar = (
    <nav className="flex h-full flex-col gap-5 p-4">
      <Link href={sections[0]?.pages[0]?.href ?? '/app'} className="px-1">
        <Logo />
      </Link>
      <ul className="flex-1 space-y-1">
        {sections.map((s) => {
          const active = s === current;
          return (
            <li key={s.label}>
              <Link
                href={s.pages[0]!.href}
                className={`flex items-center gap-3 rounded-2xl px-3 py-2.5 text-sm font-medium transition ${
                  active ? 'bg-gradient-to-r from-brand-500 to-brand-600 text-white shadow-lg shadow-brand-600/25' : 'text-ink-700 hover:bg-white/70'
                }`}
              >
                <Icon name={s.icon} />
                {s.label}
              </Link>
            </li>
          );
        })}
      </ul>
      <div className="px-1">
        <UserChip />
      </div>
    </nav>
  );

  return (
    <div className="min-h-screen p-0 lg:flex lg:gap-4 lg:p-4">
      <aside className="no-print glass hidden w-60 shrink-0 rounded-3xl lg:sticky lg:top-4 lg:block lg:h-[calc(100vh-2rem)]">{sidebar}</aside>
      {open && (
        <div className="fixed inset-0 z-40 bg-slate-900/30 backdrop-blur-sm lg:hidden" onClick={() => setOpen(false)}>
          <aside className="glass-strong m-3 h-[calc(100%-1.5rem)] w-72 rounded-3xl" onClick={(e) => e.stopPropagation()}>
            {sidebar}
          </aside>
        </div>
      )}
      <div className="min-w-0 flex-1">
        <header className="no-print sticky top-0 z-30 px-3 pt-3 lg:static lg:p-0">
          <div className="glass flex items-center gap-2 rounded-2xl px-3 py-2 lg:mb-4">
            <button onClick={() => setOpen(true)} className="grid h-9 w-9 place-items-center rounded-xl hover:bg-white/60 lg:hidden" aria-label="Menu">
              <Icon name="menuBars" />
            </button>
            {current && current.pages.length > 1 ? (
              <nav className="flex gap-1 overflow-x-auto">
                {current.pages.map((p) => (
                  <Link
                    key={p.href}
                    href={p.href}
                    className={`flex shrink-0 items-center gap-2 rounded-xl px-3 py-1.5 text-sm font-medium transition ${isActive(p.href, pathname) ? 'bg-white text-ink-900 shadow-sm' : 'text-ink-700 hover:bg-white/60'}`}
                  >
                    <Icon name={p.icon} className="h-4 w-4" />
                    {p.label}
                  </Link>
                ))}
              </nav>
            ) : (
              <span className="px-1 font-semibold">{current?.pages[0]?.label ?? ''}</span>
            )}
            <div className="ml-auto">
              <BranchPicker />
            </div>
          </div>
        </header>
        <main className="mx-auto max-w-7xl p-3 sm:p-5 lg:p-0">
          <SubscriptionBanner />
          {children}
        </main>
      </div>
    </div>
  );
}

export function AppShell({ kind, children }: { kind: 'app' | 'admin'; children: ReactNode }) {
  const ready = useGuard(kind);
  const { user, can } = useSession();
  if (!ready || !user) return <Loading />;

  const staffPages = STAFF_PAGES[user.role];
  if (kind === 'app' && staffPages) return <StaffShell pages={staffPages}>{children}</StaffShell>;

  const sections = (kind === 'admin' || user.role === 'SUPER_ADMIN' ? ADMIN_SECTIONS : APP_SECTIONS)
    .map((s) => ({ ...s, pages: s.pages.filter((p) => !p.perm || can(p.perm)) }))
    .filter((s) => s.pages.length > 0);
  return <FullShell sections={sections}>{children}</FullShell>;
}

/** For pages that work on one branch. */
export function NeedsBranch({ children }: { children: ReactNode }) {
  const { branchId, can } = useSession();
  if (!branchId) {
    return (
      <div className="glass rounded-3xl p-10 text-center">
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
