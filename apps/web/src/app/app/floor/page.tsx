'use client';

import { useCallback, useState } from 'react';
import { NeedsBranch } from '../../../components/AppShell';
import { addToCart, CartList, CartTotals, MenuPicker, OrderDetail, toOrderLines, type CartLine } from '../../../components/order-ui';
import { Badge, Button, ErrorNote, Field, Input, Loading, Modal, PageHeader, useToast } from '../../../components/ui';
import { api } from '../../../lib/api';
import { ago, pkr } from '../../../lib/format';
import { useAction, useApi, useLive, useNow } from '../../../lib/hooks';
import { useSession } from '../../../lib/session';
import type { Area, MenuCategory, Order, OrderListRow, Table } from '../../../lib/types';

const TONE: Record<string, string> = {
  FREE: 'border-emerald-200 bg-emerald-50/70',
  OCCUPIED: 'border-amber-300 bg-amber-50',
  RESERVED: 'border-sky-200 bg-sky-50',
  OUT_OF_SERVICE: 'border-slate-200 bg-slate-100 opacity-60',
};

function Floor() {
  const { branchId, branch } = useSession();
  const toast = useToast();
  const now = useNow();
  const { data, reload } = useApi<{ areas: Area[]; tables: Table[] }>(`/branches/${branchId}/floor`);
  const { data: open, reload: reloadOpen } = useApi<OrderListRow[]>(`/branches/${branchId}/orders?status=active`);
  const [viewing, setViewing] = useState<string | null>(null);
  const [seating, setSeating] = useState<Table | null>(null);

  const refresh = useCallback(() => {
    void reload();
    void reloadOpen();
  }, [reload, reloadOpen]);
  const connected = useLive(branchId, (t) => {
    if (t === 'qr.pending') toast('New customer QR order');
    refresh();
  });

  if (!data) return <Loading />;
  const qr = (open ?? []).filter((o) => o.pendingApproval > 0);
  const ready = (open ?? []).filter((o) => o.status === 'READY');
  const groups = [
    ...data.areas.map((a) => ({ id: a.id, name: a.name, tables: data.tables.filter((t) => t.diningAreaId === a.id) })),
    { id: 'none', name: data.areas.length ? 'Other tables' : 'Tables', tables: data.tables.filter((t) => !t.diningAreaId) },
  ].filter((g) => g.tables.length);

  return (
    <>
      <PageHeader
        title="Floor"
        subtitle={
          <span className="flex items-center gap-2">
            {branch?.name}
            <span className={`inline-block h-2 w-2 rounded-full ${connected ? 'bg-emerald-500' : 'bg-slate-300'}`} title={connected ? 'Live' : 'Reconnecting'} />
          </span>
        }
      />

      {(qr.length > 0 || ready.length > 0) && (
        <div className="mb-6 grid gap-3 md:grid-cols-2">
          {qr.length > 0 && (
            <div className="rounded-2xl border border-violet-200 bg-violet-50 p-4">
              <div className="mb-2 font-semibold text-violet-800">Customer QR orders to approve</div>
              <div className="flex flex-wrap gap-2">
                {qr.map((o) => (
                  <Button key={o.id} size="sm" variant="secondary" onClick={() => setViewing(o.id)}>
                    {o.table?.label ?? `#${o.orderNumber}`} · {o.pendingApproval} item(s)
                  </Button>
                ))}
              </div>
            </div>
          )}
          {ready.length > 0 && (
            <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-4">
              <div className="mb-2 font-semibold text-emerald-800">Ready to serve</div>
              <div className="flex flex-wrap gap-2">
                {ready.map((o) => (
                  <Button key={o.id} size="sm" variant="secondary" onClick={() => setViewing(o.id)}>
                    {o.table?.label ?? `#${o.orderNumber}`}
                  </Button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {data.tables.length === 0 ? (
        <p className="rounded-2xl bg-white/70 p-10 text-center text-ink-600">No tables yet. Add them on the Tables & QR page.</p>
      ) : (
        groups.map((g) => (
          <section key={g.id} className="mb-8">
            <h2 className="mb-3 text-sm font-semibold uppercase tracking-wide text-ink-600">{g.name}</h2>
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-6">
              {g.tables.map((t) => {
                const pending = (open ?? []).find((o) => o.id === t.activeOrder?.id)?.pendingApproval ?? 0;
                return (
                  <button
                    key={t.id}
                    disabled={t.status === 'OUT_OF_SERVICE'}
                    onClick={() => (t.activeOrder ? setViewing(t.activeOrder.id) : setSeating(t))}
                    className={`relative flex aspect-square flex-col justify-between rounded-2xl border-2 p-3 text-left shadow-sm transition hover:-translate-y-0.5 hover:shadow-md ${TONE[t.activeOrder ? 'OCCUPIED' : t.status]}`}
                  >
                    <div className="flex items-start justify-between">
                      <span className="text-xl font-bold">{t.label}</span>
                      {pending > 0 && <Badge color="violet">QR</Badge>}
                    </div>
                    {t.activeOrder ? (
                      <div className="text-sm">
                        <div className="font-semibold tabular-nums">{pkr(t.activeOrder.total)}</div>
                        <div className="text-xs text-ink-600">
                          #{t.activeOrder.orderNumber} · {ago(t.activeOrder.createdAt, now)}
                        </div>
                        <div className="text-xs font-medium">{t.activeOrder.status === 'READY' ? '🟢 Ready' : t.activeOrder.status === 'OPEN' ? '🟣 Waiting approval' : t.activeOrder.status === 'SERVED' ? 'Served' : 'In kitchen'}</div>
                      </div>
                    ) : (
                      <div className="text-xs text-ink-600">
                        {t.seats} seats · {t.status === 'FREE' ? 'Free' : t.status.toLowerCase().replace(/_/g, ' ')}
                      </div>
                    )}
                  </button>
                );
              })}
            </div>
          </section>
        ))
      )}

      {viewing && (
        <Modal open onClose={() => setViewing(null)} title="Table order" wide>
          <OrderDetail orderId={viewing} onChanged={refresh} />
        </Modal>
      )}
      {seating && <SeatModal table={seating} onClose={() => setSeating(null)} onDone={() => (setSeating(null), refresh())} />}
    </>
  );
}

function SeatModal({ table, onClose, onDone }: { table: Table; onClose: () => void; onDone: () => void }) {
  const { branchId, branch } = useSession();
  const toast = useToast();
  const { data: menu } = useApi<MenuCategory[]>(`/branches/${branchId}/menu`);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [guests, setGuests] = useState('2');
  const [note, setNote] = useState('');
  const { busy, error, run } = useAction();
  const send = async () => {
    const o = await run(() =>
      api<Order>(`/branches/${branchId}/orders`, {
        method: 'POST',
        body: { type: 'DINE_IN', source: 'WAITER', tableId: table.id, guests: Number(guests) || undefined, note: note.trim() || undefined, items: toOrderLines(cart) },
      }),
    );
    if (o) {
      toast(`Order #${o.orderNumber} sent to kitchen`);
      onDone();
    }
  };
  return (
    <Modal open onClose={onClose} title={`New order · Table ${table.label}`} wide>
      {!menu ? (
        <Loading />
      ) : (
        <div className="space-y-4">
          <MenuPicker compact menu={menu} onAdd={(l) => setCart((c) => addToCart(c, l))} />
          <div className="grid grid-cols-3 gap-3">
            <Field label="Guests">
              <Input type="number" min={1} value={guests} onChange={(e) => setGuests(e.target.value)} />
            </Field>
            <div className="col-span-2">
              <Field label="Note">
                <Input value={note} onChange={(e) => setNote(e.target.value)} />
              </Field>
            </div>
          </div>
          <div className="rounded-2xl border border-slate-200 p-3">
            <CartList cart={cart} setCart={setCart} />
            {cart.length > 0 && branch && (
              <div className="mt-3">
                <CartTotals cart={cart} taxBps={branch.taxBps} serviceChargeBps={branch.serviceChargeBps} />
              </div>
            )}
          </div>
          <ErrorNote>{error}</ErrorNote>
          <Button className="w-full" size="lg" disabled={!cart.length} loading={busy} onClick={() => void send()}>
            Send to kitchen
          </Button>
        </div>
      )}
    </Modal>
  );
}

export default function FloorPage() {
  return (
    <NeedsBranch>
      <Floor />
    </NeedsBranch>
  );
}
