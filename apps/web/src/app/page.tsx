import { formatPKR, ROLES } from '@mrs/shared-types';

const modules = [
  { title: 'POS counter', text: 'Dine-in and takeaway billing with split payments.' },
  { title: 'QR table ordering', text: 'Guests scan the table QR and order from their phone.' },
  { title: 'Kitchen display', text: 'Live tickets for the kitchen, item by item.' },
  { title: 'Multi-branch', text: 'One menu, per-branch prices, staff and reports.' },
];

export default function Home() {
  return (
    <main className="mx-auto max-w-4xl px-6 py-16">
      <p className="text-sm font-semibold uppercase tracking-wide text-brand-600">Phase 1 · Foundation</p>
      <h1 className="mt-2 text-4xl font-bold">Restaurant System</h1>
      <p className="mt-3 text-ink-600">
        Multi-tenant restaurant SaaS for Pakistan. Prices in PKR, e.g. {formatPKR(125_000)}.
      </p>

      <section className="mt-10 grid gap-4 sm:grid-cols-2">
        {modules.map((m) => (
          <div key={m.title} className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
            <h2 className="font-semibold">{m.title}</h2>
            <p className="mt-1 text-sm text-ink-600">{m.text}</p>
          </div>
        ))}
      </section>

      <p className="mt-10 text-xs text-ink-600">Roles: {ROLES.join(' · ')}</p>
    </main>
  );
}
