'use client';

import { useCallback, useState } from 'react';
import { NeedsBranch } from '../../../components/AppShell';
import { addToCart, CartList, CartTotals, MenuPicker, OpenOrders, OrderDetail, PayModal, toOrderLines, type CartLine } from '../../../components/order-ui';
import { Badge, Button, Card, ErrorNote, Field, Input, Loading, Modal, Select, Tabs, useToast } from '../../../components/ui';
import { api } from '../../../lib/api';
import { label, pkr } from '../../../lib/format';
import { useAction, useApi, useLive } from '../../../lib/hooks';
import { useSession } from '../../../lib/session';
import type { MenuCategory, Order, OrderListRow, Table } from '../../../lib/types';

type OrderType = 'DINE_IN' | 'TAKEAWAY' | 'DELIVERY';

function Pos() {
  const { branch, branchId } = useSession();
  const toast = useToast();
  const { data: menu, reload: reloadMenu } = useApi<MenuCategory[]>(`/branches/${branchId}/menu`);
  const { data: floor, reload: reloadFloor } = useApi<{ tables: Table[] }>(`/branches/${branchId}/floor`);
  const { data: open, reload: reloadOpen } = useApi<OrderListRow[]>(`/branches/${branchId}/orders?status=active`);
  const [tab, setTab] = useState<'new' | 'open'>('new');
  const [cart, setCart] = useState<CartLine[]>([]);
  const [type, setType] = useState<OrderType>('TAKEAWAY');
  const [tableId, setTableId] = useState('');
  const [customer, setCustomer] = useState({ name: '', phone: '', address: '', fee: '', note: '' });
  const [paying, setPaying] = useState<Order | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const { busy, error, setError, run } = useAction();

  const refresh = useCallback(() => {
    void reloadOpen();
    void reloadFloor();
  }, [reloadOpen, reloadFloor]);
  useLive(branchId, (t) => t !== 'kitchen.updated' && refresh());

  const lookup = async () => {
    if (!/^(\+92|0)3\d{9}$/.test(customer.phone.trim())) return;
    const r = await api<{ found: boolean; name?: string; address?: string }>(`/branches/${branchId}/customers/lookup?phone=${encodeURIComponent(customer.phone.trim())}`).catch(() => null);
    if (r?.found) {
      setCustomer((c) => ({ ...c, name: c.name || r.name || '', address: c.address || r.address || '' }));
      toast('Returning customer found');
    }
  };

  const reset = () => {
    setCart([]);
    setTableId('');
    setCustomer({ name: '', phone: '', address: '', fee: '', note: '' });
  };

  const submit = async (payNow: boolean) => {
    setError(null);
    const body: Record<string, unknown> = {
      type,
      source: 'POS',
      items: toOrderLines(cart),
      customerName: customer.name.trim() || undefined,
      customerPhone: customer.phone.trim() || undefined,
      note: customer.note.trim() || undefined,
    };
    if (type === 'DINE_IN') body.tableId = tableId;
    if (type === 'DELIVERY') {
      body.deliveryAddress = customer.address.trim();
      body.deliveryFee = Number(customer.fee || 0);
    }
    const order = await run(() => api<Order>(`/branches/${branchId}/orders`, { method: 'POST', body }));
    if (!order) return;
    toast(`Order #${order.orderNumber} sent to kitchen`);
    reset();
    refresh();
    if (payNow) setPaying(order);
  };

  if (!menu) return <Loading />;
  const freeTables = (floor?.tables ?? []).filter((t) => t.isActive && t.status !== 'OUT_OF_SERVICE' && !t.activeOrder);
  const canSend = cart.length > 0 && (type !== 'DINE_IN' || !!tableId) && (type !== 'DELIVERY' || (customer.phone.trim() && customer.address.trim().length >= 5));

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold">POS</h1>
          <p className="text-sm text-ink-600">{branch?.name}</p>
        </div>
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'new', label: 'New order' },
            { value: 'open', label: <>Open orders {open?.length ? <Badge color="brand">{open.length}</Badge> : null}</> },
          ]}
        />
      </div>

      {tab === 'new' ? (
        <div className="grid gap-6 lg:grid-cols-[1fr_380px]">
          <Card>
            <MenuPicker menu={menu} onAdd={(l) => setCart((c) => addToCart(c, l))} />
            <button className="mt-3 text-xs text-ink-600 underline" onClick={() => void reloadMenu()}>
              Refresh menu
            </button>
          </Card>
          <Card className="h-fit lg:sticky lg:top-6">
            <div className="space-y-3">
              <div className="grid grid-cols-3 gap-2">
                {(['DINE_IN', 'TAKEAWAY', 'DELIVERY'] as const).map((t) => (
                  <button
                    key={t}
                    onClick={() => setType(t)}
                    className={`rounded-xl border px-2 py-2 text-sm font-medium transition ${type === t ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-slate-200'}`}
                  >
                    {label(t)}
                  </button>
                ))}
              </div>
              {type === 'DINE_IN' && (
                <Field label="Table">
                  <Select value={tableId} onChange={(e) => setTableId(e.target.value)}>
                    <option value="">Choose a free table…</option>
                    {freeTables.map((t) => (
                      <option key={t.id} value={t.id}>
                        {t.label} ({t.seats} seats)
                      </option>
                    ))}
                  </Select>
                </Field>
              )}
              {type !== 'DINE_IN' && (
                <div className="grid grid-cols-2 gap-2">
                  <Input placeholder="Customer name" value={customer.name} onChange={(e) => setCustomer({ ...customer, name: e.target.value })} />
                  <Input placeholder="03001234567" value={customer.phone} onBlur={() => void lookup()} onChange={(e) => setCustomer({ ...customer, phone: e.target.value })} />
                </div>
              )}
              {type === 'DELIVERY' && (
                <div className="grid grid-cols-3 gap-2">
                  <Input className="col-span-2" placeholder="Delivery address" value={customer.address} onChange={(e) => setCustomer({ ...customer, address: e.target.value })} />
                  <Input type="number" min={0} placeholder="Fee Rs" value={customer.fee} onChange={(e) => setCustomer({ ...customer, fee: e.target.value })} />
                </div>
              )}
              <Input placeholder="Order note (optional)" value={customer.note} onChange={(e) => setCustomer({ ...customer, note: e.target.value })} />

              <div className="max-h-[38vh] overflow-y-auto">
                <CartList cart={cart} setCart={setCart} />
              </div>
              {cart.length > 0 && branch && (
                <CartTotals
                  cart={cart}
                  taxBps={branch.taxBps}
                  serviceChargeBps={type === 'DINE_IN' ? branch.serviceChargeBps : 0}
                  deliveryFee={type === 'DELIVERY' ? Math.round(Number(customer.fee || 0) * 100) : 0}
                />
              )}
              <ErrorNote>{error}</ErrorNote>
              <div className="grid grid-cols-2 gap-2">
                <Button variant="secondary" size="lg" disabled={!canSend} loading={busy} onClick={() => void submit(false)}>
                  Send to kitchen
                </Button>
                <Button size="lg" disabled={!canSend} loading={busy} onClick={() => void submit(true)}>
                  Send & pay
                </Button>
              </div>
              {cart.length > 0 && (
                <button className="w-full text-center text-sm text-ink-600" onClick={reset}>
                  Clear
                </button>
              )}
            </div>
          </Card>
        </div>
      ) : (
        <OpenOrders rows={open ?? []} onOpen={setViewing} />
      )}

      {paying && (
        <PayModal
          order={paying}
          balance={paying.total}
          onClose={() => setPaying(null)}
          onDone={(_o, change) => {
            setPaying(null);
            toast(change > 0 ? `Paid. Give change ${pkr(change)}` : 'Payment saved');
            refresh();
          }}
        />
      )}
      {viewing && (
        <Modal open onClose={() => setViewing(null)} title="Order" wide>
          <OrderDetail orderId={viewing} onChanged={refresh} />
        </Modal>
      )}
    </div>
  );
}

export default function PosPage() {
  return (
    <NeedsBranch>
      <Pos />
    </NeedsBranch>
  );
}
