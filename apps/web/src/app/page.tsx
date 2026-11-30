'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { api } from '../lib/api';
import { pkr } from '../lib/format';
import { homeFor, useSession } from '../lib/session';
import type { Plan } from '../lib/types';

const FEATURES = [
  { icon: '▣', title: 'Fast POS counter', text: 'Dine-in, takeaway and delivery bills in a few taps. Split bills, cash change, JazzCash and Easypaisa.' },
  { icon: '⌗', title: 'QR table ordering', text: 'Guests scan the table QR, browse the menu and order. Your staff approve before it reaches the kitchen.' },
  { icon: '♨', title: 'Live kitchen screen', text: 'Tickets appear instantly. The kitchen marks items preparing and ready; waiters see it live.' },
  { icon: '⌂', title: 'Multi-branch', text: 'One menu for the brand, prices and availability per branch, staff limited to their branches.' },
  { icon: '▤', title: 'Inventory & recipes', text: 'Stock goes down automatically with every sale. Purchases, waste, stock counts and low-stock alerts.' },
  { icon: '◔', title: 'Reports & profit', text: 'Daily sales, payment methods, top items, expenses and owner-only profit across branches.' },
];

export default function Home() {
  const { user } = useSession();
  const [plans, setPlans] = useState<Plan[]>([]);
  useEffect(() => {
    api<Plan[]>('/plans', { auth: false }).then(setPlans).catch(() => setPlans([]));
  }, []);

  return (
    <div>
      <header className="mx-auto flex max-w-6xl items-center justify-between px-6 py-5">
        <div className="flex items-center gap-2">
          <span className="grid h-9 w-9 place-items-center rounded-xl bg-gradient-to-br from-brand-500 to-brand-700 font-bold text-white">R</span>
          <span className="font-bold">Restaurant System</span>
        </div>
        <nav className="flex items-center gap-2">
          {user ? (
            <Link href={homeFor(user)} className="rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white">
              Open app
            </Link>
          ) : (
            <>
              <Link href="/login" className="rounded-xl px-4 py-2 text-sm font-medium text-ink-700 hover:bg-white">
                Sign in
              </Link>
              <Link href="/signup" className="rounded-xl bg-brand-600 px-4 py-2 text-sm font-semibold text-white shadow-md shadow-brand-600/30">
                Start free trial
              </Link>
            </>
          )}
        </nav>
      </header>

      <section className="mx-auto max-w-6xl px-6 pb-16 pt-10 text-center sm:pt-20">
        <span className="rounded-full bg-brand-50 px-3 py-1 text-xs font-semibold text-brand-700">Made for restaurants in Pakistan · PKR · JazzCash · Easypaisa</span>
        <h1 className="mx-auto mt-6 max-w-3xl text-4xl font-extrabold tracking-tight sm:text-6xl">
          Run every branch of your restaurant <span className="bg-gradient-to-r from-brand-500 to-brand-700 bg-clip-text text-transparent">from one place</span>
        </h1>
        <p className="mx-auto mt-5 max-w-2xl text-lg text-ink-600">
          POS, QR table ordering, kitchen display, deliveries, inventory and profit reports. Works on any phone, tablet or laptop.
        </p>
        <div className="mt-8 flex justify-center gap-3">
          <Link href="/signup" className="rounded-xl bg-brand-600 px-6 py-3 font-semibold text-white shadow-lg shadow-brand-600/30">
            Start free trial
          </Link>
          <Link href="/login" className="rounded-xl border border-slate-200 bg-white px-6 py-3 font-semibold">
            Sign in
          </Link>
        </div>
      </section>

      <section className="mx-auto grid max-w-6xl gap-4 px-6 pb-20 sm:grid-cols-2 lg:grid-cols-3">
        {FEATURES.map((f) => (
          <div key={f.title} className="rounded-2xl border border-slate-200/80 bg-white/80 p-6 shadow-sm backdrop-blur">
            <div className="grid h-10 w-10 place-items-center rounded-xl bg-brand-50 text-lg text-brand-600">{f.icon}</div>
            <h3 className="mt-4 font-semibold">{f.title}</h3>
            <p className="mt-1 text-sm text-ink-600">{f.text}</p>
          </div>
        ))}
      </section>

      {plans.length > 0 && (
        <section className="mx-auto max-w-6xl px-6 pb-24">
          <h2 className="text-center text-3xl font-bold">Simple monthly plans</h2>
          <p className="mt-2 text-center text-ink-600">Every plan includes every feature. Pick by branches and staff.</p>
          <div className="mt-10 grid gap-4 md:grid-cols-3">
            {plans.map((p) => (
              <div key={p.id} className="flex flex-col rounded-2xl border border-slate-200/80 bg-white p-6 shadow-sm">
                <h3 className="font-semibold">{p.name}</h3>
                <div className="mt-2 text-3xl font-extrabold">
                  {pkr(p.monthlyPrice)}
                  <span className="text-sm font-medium text-ink-600"> / month</span>
                </div>
                {p.description && <p className="mt-2 text-sm text-ink-600">{p.description}</p>}
                <ul className="mt-4 flex-1 space-y-1 text-sm">
                  <li>✓ {p.maxBranches === 1 ? '1 branch' : `Up to ${p.maxBranches} branches`}</li>
                  <li>✓ Up to {p.maxStaff} staff accounts</li>
                  {p.trialDays > 0 && <li>✓ {p.trialDays}-day free trial</li>}
                </ul>
                <Link href={`/signup?plan=${p.id}`} className="mt-6 rounded-xl bg-brand-600 px-4 py-2.5 text-center text-sm font-semibold text-white">
                  Start with {p.name}
                </Link>
              </div>
            ))}
          </div>
        </section>
      )}

      <footer className="border-t border-slate-200/70 py-8 text-center text-xs text-ink-600">© {new Date().getFullYear()} Restaurant System</footer>
    </div>
  );
}
