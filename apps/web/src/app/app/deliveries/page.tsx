'use client';

import { useState } from 'react';
import { NeedsBranch } from '../../../components/AppShell';
import { OrderDetail } from '../../../components/order-ui';
import { Loading, Modal, PageHeader, StatusBadge } from '../../../components/ui';
import { ago, pkr } from '../../../lib/format';
import { useApi, useLive, useNow } from '../../../lib/hooks';
import { useSession } from '../../../lib/session';

interface DeliveryRow {
  id: string;
  orderNumber: number;
  status: string;
  deliveryStatus: 'PENDING' | 'OUT_FOR_DELIVERY' | 'DELIVERED' | null;
  riderName: string | null;
  customerName: string | null;
  customerPhone: string | null;
  deliveryAddress: string | null;
  total: number;
  createdAt: string;
  items: { name: string; quantity: number; kitchenStatus: string }[];
}

const COLUMNS = [
  { key: 'PENDING', title: 'Preparing' },
  { key: 'OUT_FOR_DELIVERY', title: 'On the way' },
  { key: 'DELIVERED', title: 'Delivered · awaiting payment' },
] as const;

function Deliveries() {
  const { branchId } = useSession();
  const now = useNow();
  const { data, reload } = useApi<DeliveryRow[]>(`/branches/${branchId}/deliveries`);
  const [viewing, setViewing] = useState<string | null>(null);
  useLive(branchId, () => void reload());
  if (!data) return <Loading />;

  return (
    <>
      <PageHeader title="Deliveries" subtitle="Create delivery orders from the POS. Dispatch, deliver and collect payment here." />
      <div className="grid gap-4 lg:grid-cols-3">
        {COLUMNS.map((c) => {
          const rows = data.filter((d) => (d.deliveryStatus ?? 'PENDING') === c.key);
          return (
            <div key={c.key} className="rounded-2xl bg-white/60 p-3">
              <div className="mb-3 flex items-center justify-between px-1">
                <h2 className="font-semibold">{c.title}</h2>
                <span className="text-sm text-ink-600">{rows.length}</span>
              </div>
              <div className="space-y-3">
                {rows.map((d) => (
                  <button key={d.id} onClick={() => setViewing(d.id)} className="w-full rounded-2xl border border-slate-200 bg-white p-4 text-left shadow-sm hover:border-brand-300">
                    <div className="flex items-center justify-between">
                      <span className="font-bold">#{d.orderNumber}</span>
                      <span className="text-xs text-ink-600">{ago(d.createdAt, now)}</span>
                    </div>
                    <div className="mt-1 text-sm font-medium">
                      {d.customerName ?? 'Customer'} · {d.customerPhone}
                    </div>
                    <div className="text-xs text-ink-600">{d.deliveryAddress}</div>
                    <div className="mt-2 text-xs text-ink-600">{d.items.map((i) => `${i.quantity}× ${i.name}`).join(', ')}</div>
                    <div className="mt-2 flex items-center justify-between">
                      <span className="flex gap-1">
                        <StatusBadge status={d.status} />
                        {d.riderName && <span className="text-xs text-ink-600">🛵 {d.riderName}</span>}
                      </span>
                      <span className="font-semibold tabular-nums">{pkr(d.total)}</span>
                    </div>
                  </button>
                ))}
                {!rows.length && <p className="px-1 py-4 text-center text-sm text-ink-600">Nothing here</p>}
              </div>
            </div>
          );
        })}
      </div>
      {viewing && (
        <Modal open onClose={() => setViewing(null)} title="Delivery order" wide>
          <OrderDetail orderId={viewing} onChanged={() => void reload()} />
        </Modal>
      )}
    </>
  );
}

export default function DeliveriesPage() {
  return (
    <NeedsBranch>
      <Deliveries />
    </NeedsBranch>
  );
}
