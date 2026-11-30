'use client';

import { computeBill, type PaymentMethod } from '@mrs/shared-types';
import Link from 'next/link';
import { useMemo, useState } from 'react';
import { api } from '../lib/api';
import { label, pct, pkr, time } from '../lib/format';
import { useAction, useApi } from '../lib/hooks';
import { useSession } from '../lib/session';
import type { MenuCategory, MenuItem, Order, OrderListRow } from '../lib/types';
import { Badge, Button, ErrorNote, Field, Input, Loading, Modal, Select, StatusBadge, Textarea, useToast } from './ui';

// ───────────── Cart ─────────────

export interface CartLine {
  key: string;
  menuItemId: string;
  name: string;
  unitPrice: number;
  quantity: number;
  note?: string;
  modifierOptionIds: string[];
  modifierLabels: string[];
}

export const toOrderLines = (cart: CartLine[]) =>
  cart.map((l) => ({ menuItemId: l.menuItemId, quantity: l.quantity, note: l.note || undefined, modifierOptionIds: l.modifierOptionIds }));

export function addToCart(cart: CartLine[], line: Omit<CartLine, 'key'>): CartLine[] {
  const key = `${line.menuItemId}|${[...line.modifierOptionIds].sort().join(',')}|${line.note ?? ''}`;
  const existing = cart.find((c) => c.key === key);
  if (existing) return cart.map((c) => (c.key === key ? { ...c, quantity: Math.min(99, c.quantity + line.quantity) } : c));
  return [...cart, { ...line, key }];
}

export function CartList({ cart, setCart }: { cart: CartLine[]; setCart: (c: CartLine[]) => void }) {
  if (!cart.length) return <p className="py-6 text-center text-sm text-ink-600">Tap menu items to add them.</p>;
  return (
    <ul className="divide-y divide-slate-100">
      {cart.map((l) => (
        <li key={l.key} className="flex items-start gap-3 py-2.5">
          <div className="min-w-0 flex-1">
            <div className="font-medium">{l.name}</div>
            {l.modifierLabels.length > 0 && <div className="text-xs text-ink-600">{l.modifierLabels.join(', ')}</div>}
            {l.note && <div className="text-xs italic text-amber-700">“{l.note}”</div>}
            <div className="text-xs text-ink-600">{pkr(l.unitPrice)} each</div>
          </div>
          <div className="flex items-center gap-1">
            <button
              className="h-8 w-8 rounded-lg border border-slate-200 text-lg leading-none"
              onClick={() => setCart(l.quantity <= 1 ? cart.filter((c) => c.key !== l.key) : cart.map((c) => (c.key === l.key ? { ...c, quantity: c.quantity - 1 } : c)))}
              aria-label="Less"
            >
              −
            </button>
            <span className="w-7 text-center font-semibold tabular-nums">{l.quantity}</span>
            <button
              className="h-8 w-8 rounded-lg border border-slate-200 text-lg leading-none"
              onClick={() => setCart(cart.map((c) => (c.key === l.key ? { ...c, quantity: Math.min(99, c.quantity + 1) } : c)))}
              aria-label="More"
            >
              +
            </button>
          </div>
          <div className="w-20 text-right font-medium tabular-nums">{pkr(l.unitPrice * l.quantity)}</div>
        </li>
      ))}
    </ul>
  );
}

/** Estimated bill for the cart (the server recomputes the real one). */
export function CartTotals({ cart, taxBps, serviceChargeBps, deliveryFee = 0 }: { cart: CartLine[]; taxBps: number; serviceChargeBps: number; deliveryFee?: number }) {
  const subtotal = cart.reduce((s, l) => s + l.unitPrice * l.quantity, 0);
  const bill = computeBill(subtotal, 0, serviceChargeBps, taxBps, deliveryFee);
  return (
    <dl className="space-y-1 text-sm">
      <Row k="Subtotal" v={pkr(bill.subtotal)} />
      {bill.serviceCharge > 0 && <Row k={`Service ${pct(serviceChargeBps)}`} v={pkr(bill.serviceCharge)} />}
      {bill.tax > 0 && <Row k={`Tax ${pct(taxBps)}`} v={pkr(bill.tax)} />}
      {bill.deliveryFee > 0 && <Row k="Delivery" v={pkr(bill.deliveryFee)} />}
      <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-bold">
        <span>Total</span>
        <span className="tabular-nums">{pkr(bill.total)}</span>
      </div>
    </dl>
  );
}

const Row = ({ k, v, strong }: { k: string; v: string; strong?: boolean }) => (
  <div className={`flex justify-between ${strong ? 'font-semibold' : 'text-ink-700'}`}>
    <span>{k}</span>
    <span className="tabular-nums">{v}</span>
  </div>
);

// ───────────── Menu picker ─────────────

export function MenuPicker({ menu, onAdd, compact }: { menu: MenuCategory[]; onAdd: (line: Omit<CartLine, 'key'>) => void; compact?: boolean }) {
  const [cat, setCat] = useState<string>('all');
  const [q, setQ] = useState('');
  const [picking, setPicking] = useState<MenuItem | null>(null);
  const items = useMemo(() => {
    const all = menu.flatMap((c) => c.items);
    return all.filter((i) => (cat === 'all' || i.categoryId === cat) && (!q || i.name.toLowerCase().includes(q.toLowerCase())));
  }, [menu, cat, q]);

  const choose = (item: MenuItem) => {
    if (!item.available) return;
    if (item.modifierGroups.length) setPicking(item);
    else onAdd({ menuItemId: item.id, name: item.name, unitPrice: item.price, quantity: 1, modifierOptionIds: [], modifierLabels: [] });
  };

  return (
    <div>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Input placeholder="Search menu…" value={q} onChange={(e) => setQ(e.target.value)} className="max-w-xs" />
        <div className="flex flex-wrap gap-1.5">
          {[{ id: 'all', name: 'All' }, ...menu].map((c) => (
            <button
              key={c.id}
              onClick={() => setCat(c.id)}
              className={`rounded-full px-3 py-1.5 text-sm font-medium transition ${cat === c.id ? 'bg-ink-900 text-white' : 'bg-white text-ink-700 hover:bg-slate-100'}`}
            >
              {c.name}
            </button>
          ))}
        </div>
      </div>
      {items.length === 0 ? (
        <p className="py-8 text-center text-sm text-ink-600">No items. Add some on the Menu page.</p>
      ) : (
        <div className={`grid gap-3 ${compact ? 'grid-cols-2 sm:grid-cols-3' : 'grid-cols-2 sm:grid-cols-3 xl:grid-cols-4'}`}>
          {items.map((i) => (
            <button
              key={i.id}
              onClick={() => choose(i)}
              disabled={!i.available}
              className="group flex min-h-24 flex-col justify-between rounded-2xl border border-slate-200 bg-white p-3 text-left shadow-sm transition hover:-translate-y-0.5 hover:border-brand-300 hover:shadow-md disabled:cursor-not-allowed disabled:opacity-50"
            >
              <span className="font-medium leading-snug">{i.name}</span>
              <span className="mt-2 flex items-center justify-between text-sm">
                <span className="font-semibold text-brand-700">{pkr(i.price)}</span>
                {!i.available ? <Badge color="red">Sold out</Badge> : i.modifierGroups.length > 0 && <span className="text-xs text-ink-600">options</span>}
              </span>
            </button>
          ))}
        </div>
      )}
      {picking && <OptionsModal item={picking} onClose={() => setPicking(null)} onAdd={(l) => (onAdd(l), setPicking(null))} />}
    </div>
  );
}

function OptionsModal({ item, onClose, onAdd }: { item: MenuItem; onClose: () => void; onAdd: (line: Omit<CartLine, 'key'>) => void }) {
  const [picked, setPicked] = useState<Record<string, string[]>>(() =>
    Object.fromEntries(item.modifierGroups.map((g) => [g.id, g.minSelect === 1 && g.maxSelect === 1 && g.options[0] ? [g.options[0].id] : []])),
  );
  const [qty, setQty] = useState(1);
  const [note, setNote] = useState('');
  const toggle = (groupId: string, optionId: string, max: number) =>
    setPicked((p) => {
      const cur = p[groupId] ?? [];
      if (max === 1) return { ...p, [groupId]: [optionId] };
      return { ...p, [groupId]: cur.includes(optionId) ? cur.filter((x) => x !== optionId) : cur.length >= max ? cur : [...cur, optionId] };
    });
  const options = item.modifierGroups.flatMap((g) => g.options.filter((o) => (picked[g.id] ?? []).includes(o.id)));
  const unit = item.price + options.reduce((s, o) => s + o.priceDelta, 0);
  const valid = item.modifierGroups.every((g) => {
    const n = (picked[g.id] ?? []).length;
    return n >= g.minSelect && n <= g.maxSelect;
  });

  return (
    <Modal open onClose={onClose} title={item.name}>
      <div className="space-y-5">
        {item.modifierGroups.map((g) => (
          <div key={g.id}>
            <div className="mb-2 flex items-center justify-between">
              <span className="font-medium">{g.name}</span>
              <span className="text-xs text-ink-600">{g.minSelect === g.maxSelect ? `Choose ${g.minSelect}` : `Choose ${g.minSelect}–${g.maxSelect}`}</span>
            </div>
            <div className="grid grid-cols-2 gap-2">
              {g.options.map((o) => {
                const on = (picked[g.id] ?? []).includes(o.id);
                return (
                  <button
                    key={o.id}
                    onClick={() => toggle(g.id, o.id, g.maxSelect)}
                    className={`rounded-xl border px-3 py-2 text-left text-sm transition ${on ? 'border-brand-500 bg-brand-50 ring-2 ring-brand-500/20' : 'border-slate-200 hover:bg-slate-50'}`}
                  >
                    <div className="font-medium">{o.name}</div>
                    {o.priceDelta > 0 && <div className="text-xs text-ink-600">+{pkr(o.priceDelta)}</div>}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
        <Field label="Note for kitchen (optional)">
          <Input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. less spicy" maxLength={200} />
        </Field>
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <button className="h-10 w-10 rounded-xl border border-slate-200 text-xl" onClick={() => setQty(Math.max(1, qty - 1))}>
              −
            </button>
            <span className="w-8 text-center text-lg font-semibold">{qty}</span>
            <button className="h-10 w-10 rounded-xl border border-slate-200 text-xl" onClick={() => setQty(Math.min(99, qty + 1))}>
              +
            </button>
          </div>
          <Button
            size="lg"
            disabled={!valid}
            onClick={() =>
              onAdd({
                menuItemId: item.id,
                name: item.name,
                unitPrice: unit,
                quantity: qty,
                note: note.trim() || undefined,
                modifierOptionIds: options.map((o) => o.id),
                modifierLabels: options.map((o) => o.name),
              })
            }
          >
            Add · {pkr(unit * qty)}
          </Button>
        </div>
      </div>
    </Modal>
  );
}

// ───────────── Order detail ─────────────

const netPaid = (o: Order) => o.payments.reduce((s, p) => s + (p.isRefund ? -p.amount : p.amount), 0);
const ACTIVE = ['OPEN', 'IN_KITCHEN', 'READY', 'SERVED'];

export function OrderDetail({ orderId, onChanged }: { orderId: string; onChanged?: () => void }) {
  const { can } = useSession();
  const toast = useToast();
  const { data: order, setData, loading } = useApi<Order>(`/orders/${orderId}`);
  const [modal, setModal] = useState<null | 'add' | 'pay' | 'discount' | 'cancel' | 'void' | 'refund' | 'delivery'>(null);
  const [target, setTarget] = useState<string | null>(null);
  const { busy, error, setError, run } = useAction();

  if (loading && !order) return <Loading />;
  if (!order) return <ErrorNote>Order not found</ErrorNote>;

  const active = ACTIVE.includes(order.status);
  const paid = netPaid(order);
  const balance = order.total - paid;
  const pending = order.items.filter((i) => i.needsApproval && i.kitchenStatus !== 'VOID');

  const act = async (fn: () => Promise<Order | { order: Order }>, okText?: string) => {
    const res = await run(fn);
    if (res) {
      setData('order' in res ? res.order : res);
      if (okText) toast(okText);
      onChanged?.();
      setModal(null);
    }
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div>
          <div className="text-2xl font-bold">#{order.orderNumber}</div>
          <div className="text-sm text-ink-600">
            {label(order.type)}
            {order.table ? ` · Table ${order.table.label}` : ''}
            {order.guests ? ` · ${order.guests} guests` : ''} · {time(order.createdAt)} · {label(order.source)}
          </div>
          {(order.customerName || order.customerPhone) && (
            <div className="text-sm">
              {order.customerName} {order.customerPhone && <span className="text-ink-600">{order.customerPhone}</span>}
            </div>
          )}
          {order.deliveryAddress && <div className="text-sm text-ink-700">📍 {order.deliveryAddress}</div>}
          {order.note && <div className="mt-1 text-sm italic text-amber-700">“{order.note}”</div>}
        </div>
        <div className="flex flex-col items-end gap-1">
          <StatusBadge status={order.status} />
          {order.deliveryStatus && <StatusBadge status={order.deliveryStatus} />}
          {order.riderName && <span className="text-xs text-ink-600">Rider: {order.riderName}</span>}
        </div>
      </div>

      <ErrorNote>{error}</ErrorNote>

      {pending.length > 0 && active && (
        <div className="rounded-2xl border border-violet-200 bg-violet-50 p-3">
          <div className="mb-2 text-sm font-semibold text-violet-800">Customer QR items waiting for approval</div>
          <ul className="mb-3 space-y-1 text-sm">
            {pending.map((i) => (
              <li key={i.id} className="flex items-center justify-between">
                <span>
                  {i.quantity} × {i.name}
                  {i.modifiers.length > 0 && <span className="text-ink-600"> ({i.modifiers.map((m) => m.optionName).join(', ')})</span>}
                </span>
                {can('orders.create') && (
                  <button className="text-xs font-medium text-red-600" onClick={() => void act(() => api<Order>(`/orders/${order.id}/items/${i.id}/reject`, { method: 'POST' }), 'Item rejected')}>
                    Reject
                  </button>
                )}
              </li>
            ))}
          </ul>
          {can('orders.create') && (
            <Button size="sm" variant="success" loading={busy} onClick={() => void act(() => api<Order>(`/orders/${order.id}/accept`, { method: 'POST' }), 'Sent to kitchen')}>
              Approve & send to kitchen
            </Button>
          )}
        </div>
      )}

      <ul className="divide-y divide-slate-100 rounded-2xl border border-slate-200 bg-white">
        {order.items
          .filter((i) => !i.needsApproval || i.kitchenStatus === 'VOID')
          .map((i) => (
            <li key={i.id} className={`flex items-start gap-3 px-4 py-3 ${i.kitchenStatus === 'VOID' ? 'opacity-50' : ''}`}>
              <div className="min-w-0 flex-1">
                <div className={`font-medium ${i.kitchenStatus === 'VOID' ? 'line-through' : ''}`}>
                  {i.quantity} × {i.name}
                </div>
                {i.modifiers.length > 0 && <div className="text-xs text-ink-600">{i.modifiers.map((m) => m.optionName).join(', ')}</div>}
                {i.note && <div className="text-xs italic text-amber-700">“{i.note}”</div>}
                {i.voidReason && <div className="text-xs text-red-600">Removed: {i.voidReason}</div>}
              </div>
              <div className="flex flex-col items-end gap-1">
                <span className="font-medium tabular-nums">{pkr(i.lineTotal)}</span>
                <div className="flex items-center gap-2">
                  <StatusBadge status={i.kitchenStatus} />
                  {i.kitchenStatus === 'READY' && can('orders.create') && (
                    <button
                      className="text-xs font-semibold text-emerald-700"
                      onClick={() => void act(() => api<Order>(`/orders/${order.id}/items/${i.id}/status`, { method: 'PATCH', body: { status: 'SERVED' } }))}
                    >
                      Served
                    </button>
                  )}
                  {active && i.kitchenStatus !== 'VOID' && can('orders.cancel') && (
                    <button
                      className="text-xs text-red-600"
                      onClick={() => {
                        setTarget(i.id);
                        setModal('void');
                      }}
                    >
                      Remove
                    </button>
                  )}
                </div>
              </div>
            </li>
          ))}
      </ul>

      <dl className="space-y-1 rounded-2xl bg-slate-50 p-4 text-sm">
        <Row k="Subtotal" v={pkr(order.subtotal)} />
        {order.discount > 0 && <Row k="Discount" v={`− ${pkr(order.discount)}`} />}
        {order.serviceCharge > 0 && <Row k={`Service ${pct(order.serviceChargeBps)}`} v={pkr(order.serviceCharge)} />}
        {order.tax > 0 && <Row k={`Tax ${pct(order.taxBps)}`} v={pkr(order.tax)} />}
        {order.deliveryFee > 0 && <Row k="Delivery fee" v={pkr(order.deliveryFee)} />}
        <div className="flex justify-between border-t border-slate-200 pt-2 text-base font-bold">
          <span>Total</span>
          <span className="tabular-nums">{pkr(order.total)}</span>
        </div>
        {order.payments.length > 0 && (
          <>
            {order.payments.map((p) => (
              <div key={p.id} className={`flex items-center justify-between ${p.isRefund ? 'text-red-600' : 'text-ink-700'}`}>
                <span>
                  {p.isRefund ? 'Refund' : 'Paid'} · {label(p.method)}
                  {p.reference ? ` · ${p.reference}` : ''}
                  {p.tendered && p.tendered > p.amount ? ` · change ${pkr(p.tendered - p.amount)}` : ''}
                </span>
                <span className="flex items-center gap-2 tabular-nums">
                  {p.isRefund ? '−' : ''}
                  {pkr(p.amount)}
                  {!p.isRefund && can('payments.refund') && (
                    <button
                      className="text-xs text-red-600"
                      onClick={() => {
                        setTarget(p.id);
                        setModal('refund');
                      }}
                    >
                      Refund
                    </button>
                  )}
                </span>
              </div>
            ))}
            {active && <Row k="Balance due" v={pkr(balance)} strong />}
          </>
        )}
      </dl>

      <div className="flex flex-wrap gap-2">
        {active && can('orders.create') && order.status !== 'OPEN' && (
          <Button variant="secondary" onClick={() => setModal('add')}>
            + Add items
          </Button>
        )}
        {active && can('payments.collect') && order.status !== 'OPEN' && balance > 0 && <Button onClick={() => setModal('pay')}>Take payment {pkr(balance)}</Button>}
        {active && can('orders.discount') && paid === 0 && order.subtotal > 0 && (
          <Button variant="secondary" onClick={() => setModal('discount')}>
            Discount
          </Button>
        )}
        {order.type === 'DELIVERY' && order.status !== 'CANCELLED' && order.deliveryStatus !== 'DELIVERED' && can('orders.create') && (
          <Button variant="secondary" onClick={() => setModal('delivery')}>
            Delivery status
          </Button>
        )}
        <Link href={`/app/orders/${order.id}/receipt`} target="_blank" className="inline-flex items-center rounded-xl border border-slate-200 bg-white px-4 py-2 text-sm font-medium hover:bg-slate-50">
          Print bill
        </Link>
        {active && can('orders.cancel') && paid <= 0 && (
          <Button variant="ghost" className="text-red-600" onClick={() => setModal('cancel')}>
            Cancel order
          </Button>
        )}
      </div>
      {order.cancelReason && <p className="text-sm text-red-600">Cancelled: {order.cancelReason}</p>}

      {modal === 'add' && <AddItemsModal order={order} onClose={() => setModal(null)} onDone={(o) => (setData(o), onChanged?.(), setModal(null), toast('Items sent to kitchen'))} />}
      {modal === 'pay' && <PayModal order={order} balance={balance} onClose={() => setModal(null)} onDone={(o, change) => (setData(o), onChanged?.(), setModal(null), toast(change > 0 ? `Paid. Give change ${pkr(change)}` : 'Payment saved'))} />}
      {modal === 'discount' && (
        <DiscountModal
          busy={busy}
          onClose={() => setModal(null)}
          onSubmit={(body) => void act(() => api<Order>(`/orders/${order.id}/discount`, { method: 'POST', body }), 'Discount applied')}
        />
      )}
      {(modal === 'cancel' || modal === 'void') && (
        <ReasonModal
          title={modal === 'cancel' ? `Cancel order #${order.orderNumber}?` : 'Remove item?'}
          busy={busy}
          onClose={() => (setModal(null), setError(null))}
          onSubmit={(reason) =>
            void act(
              () =>
                modal === 'cancel'
                  ? api<Order>(`/orders/${order.id}/cancel`, { method: 'POST', body: { reason } })
                  : api<Order>(`/orders/${order.id}/items/${target}/void`, { method: 'POST', body: { reason } }),
              modal === 'cancel' ? 'Order cancelled' : 'Item removed',
            )
          }
        />
      )}
      {modal === 'refund' && target && (
        <RefundModal
          busy={busy}
          max={(order.payments.find((p) => p.id === target)?.amount ?? 0) - order.payments.filter((p) => p.refundOfId === target).reduce((s, p) => s + p.amount, 0)}
          onClose={() => setModal(null)}
          onSubmit={(body) => void act(() => api<{ order: Order }>(`/payments/${target}/refund`, { method: 'POST', body }), 'Refund recorded')}
        />
      )}
      {modal === 'delivery' && (
        <DeliveryModal order={order} busy={busy} onClose={() => setModal(null)} onSubmit={(body) => void act(() => api<Order>(`/orders/${order.id}/delivery`, { method: 'PATCH', body }), 'Delivery updated')} />
      )}
    </div>
  );
}

function AddItemsModal({ order, onClose, onDone }: { order: Order; onClose: () => void; onDone: (o: Order) => void }) {
  const { data: menu } = useApi<MenuCategory[]>(`/branches/${order.branchId}/menu`);
  const [cart, setCart] = useState<CartLine[]>([]);
  const { busy, error, run } = useAction();
  return (
    <Modal open onClose={onClose} title={`Add items to #${order.orderNumber}`} wide>
      {!menu ? (
        <Loading />
      ) : (
        <div className="space-y-4">
          <MenuPicker compact menu={menu} onAdd={(l) => setCart((c) => addToCart(c, l))} />
          <div className="rounded-2xl border border-slate-200 p-3">
            <CartList cart={cart} setCart={setCart} />
          </div>
          <ErrorNote>{error}</ErrorNote>
          <Button
            className="w-full"
            size="lg"
            disabled={!cart.length}
            loading={busy}
            onClick={async () => {
              const o = await run(() => api<Order>(`/orders/${order.id}/items`, { method: 'POST', body: { items: toOrderLines(cart) } }));
              if (o) onDone(o);
            }}
          >
            Send {cart.reduce((s, l) => s + l.quantity, 0)} item(s) to kitchen
          </Button>
        </div>
      )}
    </Modal>
  );
}

const METHODS: { value: PaymentMethod; label: string }[] = [
  { value: 'CASH', label: 'Cash' },
  { value: 'CARD', label: 'Card' },
  { value: 'JAZZCASH', label: 'JazzCash' },
  { value: 'EASYPAISA', label: 'Easypaisa' },
  { value: 'BANK_TRANSFER', label: 'Bank' },
];

export function PayModal({ order, balance, onClose, onDone }: { order: Order; balance: number; onClose: () => void; onDone: (o: Order, change: number) => void }) {
  const [method, setMethod] = useState<PaymentMethod>('CASH');
  const [amount, setAmount] = useState((balance / 100).toFixed(2).replace(/\.00$/, ''));
  const [tendered, setTendered] = useState('');
  const [reference, setReference] = useState('');
  const { busy, error, run } = useAction();
  const amt = Math.round(Number(amount) * 100);
  const ten = Math.round(Number(tendered) * 100);
  const change = method === 'CASH' && tendered ? ten - amt : 0;
  const quick = [amt, ...[500, 1000, 5000].map((r) => Math.ceil(amt / (r * 100)) * r * 100)].filter((v, i, a) => v >= amt && a.indexOf(v) === i).slice(0, 4);

  const submit = async () => {
    const body: Record<string, unknown> = { method, amount: amt / 100 };
    if (method === 'CASH' && tendered) body.tendered = ten / 100;
    if (reference.trim()) body.reference = reference.trim();
    const res = await run(() => api<{ order: Order; change: number }>(`/orders/${order.id}/payments`, { method: 'POST', body }));
    if (res) onDone(res.order, res.change);
  };

  return (
    <Modal open onClose={onClose} title={`Payment · #${order.orderNumber}`}>
      <div className="space-y-4">
        <div className="rounded-2xl bg-slate-50 p-4 text-center">
          <div className="text-sm text-ink-600">Balance due</div>
          <div className="text-3xl font-bold tabular-nums">{pkr(balance)}</div>
        </div>
        <div className="grid grid-cols-5 gap-2">
          {METHODS.map((m) => (
            <button
              key={m.value}
              onClick={() => setMethod(m.value)}
              className={`rounded-xl border px-2 py-2.5 text-sm font-medium transition ${method === m.value ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-slate-200 hover:bg-slate-50'}`}
            >
              {m.label}
            </button>
          ))}
        </div>
        <Field label="Amount (Rs)" hint="Lower it to split the bill">
          <Input type="number" inputMode="decimal" min={1} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        {method === 'CASH' && (
          <Field label="Cash received (Rs)">
            <Input type="number" inputMode="decimal" step="0.01" value={tendered} onChange={(e) => setTendered(e.target.value)} placeholder={(amt / 100).toString()} />
            <div className="mt-2 flex flex-wrap gap-2">
              {quick.map((v) => (
                <button key={v} className="rounded-lg bg-slate-100 px-3 py-1 text-sm font-medium" onClick={() => setTendered((v / 100).toString())}>
                  {pkr(v)}
                </button>
              ))}
            </div>
          </Field>
        )}
        {method !== 'CASH' && (
          <Field label={method === 'CARD' ? 'Reference (optional)' : 'Transaction ID'}>
            <Input value={reference} onChange={(e) => setReference(e.target.value)} placeholder={method === 'CARD' ? 'Last 4 digits / slip no.' : 'e.g. 01234567890'} />
          </Field>
        )}
        {change > 0 && (
          <div className="rounded-2xl bg-emerald-50 p-3 text-center text-emerald-800">
            Give change <span className="text-xl font-bold">{pkr(change)}</span>
          </div>
        )}
        <ErrorNote>{error}</ErrorNote>
        <Button size="lg" className="w-full" loading={busy} disabled={!amt || amt <= 0 || (method === 'CASH' && !!tendered && ten < amt)} onClick={() => void submit()}>
          {amt === balance ? 'Complete payment' : `Take ${pkr(amt)}`}
        </Button>
      </div>
    </Modal>
  );
}

function DiscountModal({ busy, onClose, onSubmit }: { busy: boolean; onClose: () => void; onSubmit: (b: { type: 'AMOUNT' | 'PERCENT'; value: number; reason: string }) => void }) {
  const [type, setType] = useState<'PERCENT' | 'AMOUNT'>('PERCENT');
  const [value, setValue] = useState('');
  const [reason, setReason] = useState('');
  return (
    <Modal open onClose={onClose} title="Discount">
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-2">
          {(['PERCENT', 'AMOUNT'] as const).map((t) => (
            <button key={t} onClick={() => setType(t)} className={`rounded-xl border px-3 py-2 text-sm font-medium ${type === t ? 'border-brand-500 bg-brand-50' : 'border-slate-200'}`}>
              {t === 'PERCENT' ? 'Percent %' : 'Amount Rs'}
            </button>
          ))}
        </div>
        <Field label={type === 'PERCENT' ? 'Percent' : 'Amount (Rs)'}>
          <Input type="number" min={0} step="0.01" value={value} onChange={(e) => setValue(e.target.value)} />
        </Field>
        <Field label="Reason">
          <Input value={reason} onChange={(e) => setReason(e.target.value)} placeholder="e.g. Regular customer" />
        </Field>
        <Button className="w-full" loading={busy} disabled={!Number(value) || reason.trim().length < 2} onClick={() => onSubmit({ type, value: Number(value), reason: reason.trim() })}>
          Apply discount
        </Button>
      </div>
    </Modal>
  );
}

function ReasonModal({ title, busy, onClose, onSubmit }: { title: string; busy: boolean; onClose: () => void; onSubmit: (reason: string) => void }) {
  const [reason, setReason] = useState('');
  return (
    <Modal open onClose={onClose} title={title}>
      <div className="space-y-4">
        <Field label="Reason">
          <Textarea value={reason} onChange={(e) => setReason(e.target.value)} placeholder="Required for the activity log" />
        </Field>
        <Button variant="danger" className="w-full" loading={busy} disabled={reason.trim().length < 2} onClick={() => onSubmit(reason.trim())}>
          Confirm
        </Button>
      </div>
    </Modal>
  );
}

function RefundModal({ max, busy, onClose, onSubmit }: { max: number; busy: boolean; onClose: () => void; onSubmit: (b: { amount: number; reason: string }) => void }) {
  const [amount, setAmount] = useState((max / 100).toString());
  const [reason, setReason] = useState('');
  return (
    <Modal open onClose={onClose} title="Refund">
      <div className="space-y-4">
        <p className="text-sm text-ink-600">Up to {pkr(max)} can be refunded from this payment. Give the money back in the same way it was paid.</p>
        <Field label="Amount (Rs)">
          <Input type="number" min={0} step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
        </Field>
        <Field label="Reason">
          <Input value={reason} onChange={(e) => setReason(e.target.value)} />
        </Field>
        <Button variant="danger" className="w-full" loading={busy} disabled={!Number(amount) || reason.trim().length < 2} onClick={() => onSubmit({ amount: Number(amount), reason: reason.trim() })}>
          Record refund
        </Button>
      </div>
    </Modal>
  );
}

function DeliveryModal({ order, busy, onClose, onSubmit }: { order: Order; busy: boolean; onClose: () => void; onSubmit: (b: { status?: string; riderName?: string }) => void }) {
  const [rider, setRider] = useState(order.riderName ?? '');
  const next = order.deliveryStatus === 'OUT_FOR_DELIVERY' ? 'DELIVERED' : 'OUT_FOR_DELIVERY';
  return (
    <Modal open onClose={onClose} title="Delivery">
      <div className="space-y-4">
        <Field label="Rider name">
          <Input value={rider} onChange={(e) => setRider(e.target.value)} />
        </Field>
        <Button className="w-full" loading={busy} disabled={next === 'OUT_FOR_DELIVERY' && rider.trim().length < 2} onClick={() => onSubmit({ status: next, riderName: rider.trim() || undefined })}>
          {next === 'OUT_FOR_DELIVERY' ? 'Dispatch with rider' : 'Mark delivered'}
        </Button>
      </div>
    </Modal>
  );
}

export function OrderTypePicker({ value, onChange }: { value: 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY'; onChange: (v: 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY') => void }) {
  return (
    <Select value={value} onChange={(e) => onChange(e.target.value as 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY')}>
      <option value="DINE_IN">Dine-in</option>
      <option value="TAKEAWAY">Takeaway</option>
      <option value="DELIVERY">Delivery</option>
    </Select>
  );
}

export function OpenOrders({ rows, onOpen }: { rows: OrderListRow[]; onOpen: (id: string) => void }) {
  if (!rows.length) return <p className="rounded-2xl bg-white/70 p-10 text-center text-ink-600">No open orders right now.</p>;
  return (
    <div className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
      {rows.map((o) => (
        <button key={o.id} onClick={() => onOpen(o.id)} className="rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm transition hover:border-brand-300 hover:shadow-md">
          <div className="flex items-center justify-between">
            <span className="text-lg font-bold">#{o.orderNumber}</span>
            <StatusBadge status={o.status} />
          </div>
          <div className="mt-1 text-sm text-ink-600">
            {label(o.type)}
            {o.table ? ` · ${o.table.label}` : ''}
            {o.customerName ? ` · ${o.customerName}` : ''} · {time(o.createdAt)}
          </div>
          <div className="mt-3 flex items-center justify-between">
            <span className="text-sm text-ink-600">{o.itemCount} items</span>
            <span className="font-semibold tabular-nums">{pkr(o.total)}</span>
          </div>
          {o.pendingApproval > 0 && (
            <div className="mt-2">
              <Badge color="violet">{o.pendingApproval} QR item(s) to approve</Badge>
            </div>
          )}
        </button>
      ))}
    </div>
  );
}
