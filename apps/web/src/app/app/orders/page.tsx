'use client';

import { useState } from 'react';
import { NeedsBranch } from '../../../components/AppShell';
import { OrderDetail } from '../../../components/order-ui';
import { Badge, Input, Loading, Modal, PageHeader, Select, StatusBadge, Table, Td } from '../../../components/ui';
import { label, pkr, time, todayPk } from '../../../lib/format';
import { useApi, useLive } from '../../../lib/hooks';
import { useSession } from '../../../lib/session';
import type { OrderListRow } from '../../../lib/types';

function Orders() {
  const { branchId } = useSession();
  const [status, setStatus] = useState('active');
  const [type, setType] = useState('');
  const [date, setDate] = useState(todayPk());
  const [viewing, setViewing] = useState<string | null>(null);
  const qs = new URLSearchParams({ limit: '200' });
  if (status) qs.set('status', status);
  if (type) qs.set('type', type);
  if (date && status !== 'active') qs.set('date', date);
  const { data, loading, reload } = useApi<OrderListRow[]>(`/branches/${branchId}/orders?${qs.toString()}`);
  useLive(branchId, (t) => t !== 'kitchen.updated' && void reload());

  const total = (data ?? []).reduce((s, o) => s + (o.status === 'CANCELLED' ? 0 : o.total), 0);

  return (
    <>
      <PageHeader title="Orders" subtitle={data ? `${data.length} orders · ${pkr(total)}` : undefined} />
      <div className="mb-4 flex flex-wrap gap-2">
        <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-44">
          <option value="active">Open now</option>
          <option value="">All</option>
          <option value="PAID">Paid</option>
          <option value="CANCELLED">Cancelled</option>
          <option value="OPEN">Waiting approval</option>
        </Select>
        <Select value={type} onChange={(e) => setType(e.target.value)} className="w-40">
          <option value="">All types</option>
          <option value="DINE_IN">Dine-in</option>
          <option value="TAKEAWAY">Takeaway</option>
          <option value="DELIVERY">Delivery</option>
        </Select>
        {status !== 'active' && <Input type="date" value={date} onChange={(e) => setDate(e.target.value)} className="w-44" />}
      </div>
      {loading && !data ? (
        <Loading />
      ) : !data?.length ? (
        <p className="rounded-2xl bg-white/70 p-10 text-center text-ink-600">No orders match.</p>
      ) : (
        <Table head={['#', 'Type', 'Customer / table', 'Items', 'Status', 'Time', 'Total']}>
          {data.map((o) => (
            <tr key={o.id} className="cursor-pointer hover:bg-slate-50" onClick={() => setViewing(o.id)}>
              <Td className="font-semibold">#{o.orderNumber}</Td>
              <Td>
                {label(o.type)} {o.source === 'QR' && <Badge color="violet">QR</Badge>}
              </Td>
              <Td>{o.table ? `Table ${o.table.label}` : o.customerName ?? '—'}</Td>
              <Td>{o.itemCount}</Td>
              <Td>
                <span className="flex flex-wrap gap-1">
                  <StatusBadge status={o.status} />
                  {o.pendingApproval > 0 && <Badge color="violet">{o.pendingApproval} to approve</Badge>}
                  {o.deliveryStatus && <StatusBadge status={o.deliveryStatus} />}
                </span>
              </Td>
              <Td>{time(o.createdAt)}</Td>
              <Td className="text-right font-medium tabular-nums">{pkr(o.total)}</Td>
            </tr>
          ))}
        </Table>
      )}
      {viewing && (
        <Modal open onClose={() => setViewing(null)} title="Order" wide>
          <OrderDetail orderId={viewing} onChanged={() => void reload()} />
        </Modal>
      )}
    </>
  );
}

export default function OrdersPage() {
  return (
    <NeedsBranch>
      <Orders />
    </NeedsBranch>
  );
}
