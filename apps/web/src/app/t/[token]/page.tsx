'use client';

import { computeBill } from '@mrs/shared-types';
import { use, useCallback, useEffect, useMemo, useState } from 'react';
import { addToCart, MenuPicker, toOrderLines, type CartLine } from '../../../components/order-ui';
import { Button, ErrorNote, Input, Loading } from '../../../components/ui';
import { api, errorMessage } from '../../../lib/api';
import { pct, pkr } from '../../../lib/format';
import type { MenuCategory } from '../../../lib/types';

interface View {
  restaurant: { name: string };
  branch: { name: string; city: string; taxBps: number; serviceChargeBps: number };
  table: { label: string };
  ordering: boolean;
  menu: MenuCategory[];
  order: CustomerOrder | null;
}
interface CustomerOrder {
  id: string;
  orderNumber: number;
  status: string;
  subtotal: number;
  serviceCharge: number;
  tax: number;
  total: number;
  items: { id: string; name: string; quantity: number; lineTotal: number; status: string; modifiers: string[] }[];
}

const ITEM_STATUS: Record<string, string> = {
  WAITING_APPROVAL: '⏳ Waiting for staff',
  PENDING: '👨‍🍳 Sent to kitchen',
  PREPARING: '🔥 Being prepared',
  READY: '✅ Ready',
  SERVED: '🍽️ Served',
};

export default function TablePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = use(params);
  const [view, setView] = useState<View | null>(null);
  const [notFound, setNotFound] = useState<string | null>(null);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [showCart, setShowCart] = useState(false);
  const [name, setName] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      setView(await api<View>(`/public/t/${encodeURIComponent(token)}`, { auth: false }));
    } catch (e) {
      setNotFound(errorMessage(e));
    }
  }, [token]);

  useEffect(() => {
    void load();
  }, [load]);

  // Track the order status while one is open.
  useEffect(() => {
    if (!view?.order) return;
    const id = setInterval(async () => {
      const order = await api<CustomerOrder | null>(`/public/t/${encodeURIComponent(token)}/order`, { auth: false }).catch(() => undefined);
      if (order !== undefined) setView((v) => (v ? { ...v, order } : v));
    }, 10_000);
    return () => clearInterval(id);
  }, [view?.order, token]);

  const count = cart.reduce((s, l) => s + l.quantity, 0);
  const bill = useMemo(() => {
    const subtotal = cart.reduce((s, l) => s + l.unitPrice * l.quantity, 0);
    return computeBill(subtotal, 0, view?.branch.serviceChargeBps ?? 0, view?.branch.taxBps ?? 0);
  }, [cart, view]);

  const place = async () => {
    setBusy(true);
    setError(null);
    try {
      const order = await api<CustomerOrder>(`/public/t/${encodeURIComponent(token)}/orders`, {
        method: 'POST',
        auth: false,
        body: { customerName: name.trim() || undefined, note: note.trim() || undefined, items: toOrderLines(cart) },
      });
      setView((v) => (v ? { ...v, order } : v));
      setCart([]);
      setShowCart(false);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (e) {
      setError(errorMessage(e));
    } finally {
      setBusy(false);
    }
  };

  if (notFound) {
    return (
      <div className="grid min-h-screen place-items-center p-6 text-center">
        <div>
          <div className="text-5xl">🍽️</div>
          <h1 className="mt-4 text-xl font-bold">This QR code is not active</h1>
          <p className="mt-1 text-ink-600">Please ask a waiter for help.</p>
        </div>
      </div>
    );
  }
  if (!view) return <Loading />;

  return (
    <div className="mx-auto min-h-screen max-w-2xl pb-28">
      <header className="sticky top-0 z-20 border-b border-slate-200/70 bg-white/80 px-4 py-3 backdrop-blur-xl">
        <div className="font-bold">{view.restaurant.name}</div>
        <div className="text-sm text-ink-600">
          {view.branch.name} · Table {view.table.label}
        </div>
      </header>

      <main className="space-y-5 p-4">
        {view.order && (
          <section className="rounded-3xl border border-brand-200 bg-white p-5 shadow-sm">
            <div className="flex items-center justify-between">
              <h2 className="font-bold">Your order #{view.order.orderNumber}</h2>
              <span className="text-sm text-ink-600">{view.order.status === 'OPEN' ? 'Waiting for staff to confirm' : 'Confirmed'}</span>
            </div>
            <ul className="mt-3 space-y-2 text-sm">
              {view.order.items.map((i) => (
                <li key={i.id} className="flex items-start justify-between gap-2">
                  <div>
                    <div className="font-medium">
                      {i.quantity} × {i.name}
                    </div>
                    {i.modifiers.length > 0 && <div className="text-xs text-ink-600">{i.modifiers.join(', ')}</div>}
                    <div className="text-xs">{ITEM_STATUS[i.status] ?? i.status}</div>
                  </div>
                  <span className="tabular-nums">{pkr(i.lineTotal)}</span>
                </li>
              ))}
            </ul>
            {view.order.total > 0 && (
              <div className="mt-3 flex justify-between border-t border-slate-100 pt-3 font-bold">
                <span>Bill so far</span>
                <span className="tabular-nums">{pkr(view.order.total)}</span>
              </div>
            )}
            <p className="mt-2 text-xs text-ink-600">Pay at the counter or ask your waiter for the bill. You can order more below.</p>
          </section>
        )}

        {!view.ordering && <ErrorNote>Online ordering is paused right now. Please ask a waiter to take your order.</ErrorNote>}

        <MenuPicker compact menu={view.menu} onAdd={(l) => view.ordering && setCart((c) => addToCart(c, l))} />
      </main>

      {count > 0 && !showCart && (
        <div className="fixed inset-x-0 bottom-0 z-30 p-4">
          <button onClick={() => setShowCart(true)} className="mx-auto flex w-full max-w-2xl items-center justify-between rounded-2xl bg-brand-600 px-5 py-4 font-semibold text-white shadow-xl shadow-brand-600/30">
            <span>View order · {count} item(s)</span>
            <span className="tabular-nums">{pkr(bill.total)}</span>
          </button>
        </div>
      )}

      {showCart && (
        <div className="fixed inset-0 z-40 flex items-end bg-slate-900/40" onClick={() => setShowCart(false)}>
          <div className="mx-auto max-h-[85vh] w-full max-w-2xl overflow-y-auto rounded-t-3xl bg-white p-5" onClick={(e) => e.stopPropagation()}>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-lg font-bold">Your order</h2>
              <button onClick={() => setShowCart(false)} className="text-ink-600">
                ✕
              </button>
            </div>
            <ul className="divide-y divide-slate-100">
              {cart.map((l) => (
                <li key={l.key} className="flex items-center gap-3 py-3">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">{l.name}</div>
                    {l.modifierLabels.length > 0 && <div className="text-xs text-ink-600">{l.modifierLabels.join(', ')}</div>}
                  </div>
                  <div className="flex items-center gap-1">
                    <button className="h-8 w-8 rounded-lg border" onClick={() => setCart(l.quantity <= 1 ? cart.filter((c) => c.key !== l.key) : cart.map((c) => (c.key === l.key ? { ...c, quantity: c.quantity - 1 } : c)))}>
                      −
                    </button>
                    <span className="w-6 text-center font-semibold">{l.quantity}</span>
                    <button className="h-8 w-8 rounded-lg border" onClick={() => setCart(cart.map((c) => (c.key === l.key ? { ...c, quantity: c.quantity + 1 } : c)))}>
                      +
                    </button>
                  </div>
                  <span className="w-20 text-right tabular-nums">{pkr(l.unitPrice * l.quantity)}</span>
                </li>
              ))}
            </ul>
            <dl className="mt-3 space-y-1 text-sm">
              <div className="flex justify-between">
                <span>Subtotal</span>
                <span>{pkr(bill.subtotal)}</span>
              </div>
              {bill.serviceCharge > 0 && (
                <div className="flex justify-between">
                  <span>Service {pct(view.branch.serviceChargeBps)}</span>
                  <span>{pkr(bill.serviceCharge)}</span>
                </div>
              )}
              {bill.tax > 0 && (
                <div className="flex justify-between">
                  <span>Tax {pct(view.branch.taxBps)}</span>
                  <span>{pkr(bill.tax)}</span>
                </div>
              )}
              <div className="flex justify-between border-t pt-2 text-base font-bold">
                <span>Total</span>
                <span>{pkr(bill.total)}</span>
              </div>
            </dl>
            <div className="mt-4 space-y-2">
              {!view.order && <Input placeholder="Your name (optional)" value={name} onChange={(e) => setName(e.target.value)} />}
              <Input placeholder="Note for the kitchen (optional)" value={note} onChange={(e) => setNote(e.target.value)} />
            </div>
            <ErrorNote>{error}</ErrorNote>
            <Button size="lg" className="mt-4 w-full" loading={busy} onClick={() => void place()}>
              Place order
            </Button>
            <p className="mt-2 text-center text-xs text-ink-600">A waiter will confirm your order before it goes to the kitchen.</p>
          </div>
        </div>
      )}
    </div>
  );
}
