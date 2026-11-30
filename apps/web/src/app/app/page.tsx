'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { useEffect } from 'react';
import { Card, Empty, Loading, PageHeader, Stat, StatusBadge, Table, Td } from '../../components/ui';
import { label, pkr, time } from '../../lib/format';
import { useApi, useLive } from '../../lib/hooks';
import { homeFor, useSession } from '../../lib/session';

interface Dashboard {
  date: string;
  salesToday: number;
  ordersToday: number;
  averageOrder: number;
  openOrders: number;
  pendingQrApprovals: number;
  branches: { id: string; name: string; code: string; isActive: boolean; salesToday: number; ordersToday: number }[];
  recentOrders: { id: string; orderNumber: number; type: string; status: string; total: number; createdAt: string; branchId: string; table: { label: string } | null }[];
}

export default function DashboardPage() {
  const { user, can, branches, branchId } = useSession();
  const router = useRouter();
  const allowed = can('reports.sales');
  useEffect(() => {
    if (user && !allowed) router.replace(homeFor(user));
  }, [user, allowed, router]);

  const { data, loading, reload } = useApi<Dashboard>(allowed ? '/reports/dashboard' : null);
  useLive(allowed ? branchId : null, (t) => {
    if (t !== 'kitchen.updated') void reload();
  });

  if (!allowed) return null;
  if (loading && !data) return <Loading />;
  if (!branches.length && user?.role === 'OWNER') {
    return (
      <>
        <PageHeader title={`Welcome, ${user.name.split(' ')[0]}`} />
        <Empty title="Let's set up your restaurant">
          <ol className="mx-auto mt-3 max-w-md space-y-1 text-left">
            <li>
              1. <Link className="font-semibold text-brand-600 underline" href="/app/branches">Add your first branch</Link>
            </li>
            <li>2. Build your menu</li>
            <li>3. Add tables and print QR codes</li>
            <li>4. Add your staff</li>
          </ol>
        </Empty>
      </>
    );
  }
  if (!data) return null;
  const branchName = new Map(data.branches.map((b) => [b.id, b.code]));

  return (
    <>
      <PageHeader title="Today" subtitle={`Business day ${data.date} (Pakistan time)`} />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Sales today" value={pkr(data.salesToday)} tone="brand" />
        <Stat label="Paid orders" value={data.ordersToday} hint={`Avg ${pkr(data.averageOrder)}`} />
        <Stat label="Open orders" value={data.openOrders} />
        <Stat
          label="QR orders waiting"
          value={data.pendingQrApprovals}
          tone={data.pendingQrApprovals ? 'bad' : 'default'}
          hint={data.pendingQrApprovals ? <Link href="/app/floor" className="font-semibold text-brand-600">Review now →</Link> : 'All approved'}
        />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-5">
        <Card title="Branches today" className="lg:col-span-2">
          <ul className="divide-y divide-slate-100">
            {data.branches.map((b) => (
              <li key={b.id} className="flex items-center justify-between py-3">
                <div>
                  <div className="font-medium">
                    {b.name} <span className="text-xs text-ink-600">({b.code})</span>
                  </div>
                  <div className="text-xs text-ink-600">{b.ordersToday} paid orders</div>
                </div>
                <div className="font-semibold tabular-nums">{pkr(b.salesToday)}</div>
              </li>
            ))}
          </ul>
        </Card>
        <Card title="Latest orders" className="lg:col-span-3" actions={<Link href="/app/orders" className="text-sm font-medium text-brand-600">All orders →</Link>}>
          {data.recentOrders.length === 0 ? (
            <p className="text-sm text-ink-600">No orders yet today.</p>
          ) : (
            <Table head={['#', 'Branch', 'Type', 'Status', 'Time', 'Total']}>
              {data.recentOrders.map((o) => (
                <tr key={o.id}>
                  <Td className="font-semibold">#{o.orderNumber}</Td>
                  <Td>{branchName.get(o.branchId)}</Td>
                  <Td>
                    {label(o.type)}
                    {o.table ? ` · ${o.table.label}` : ''}
                  </Td>
                  <Td>
                    <StatusBadge status={o.status} />
                  </Td>
                  <Td>{time(o.createdAt)}</Td>
                  <Td className="text-right font-medium tabular-nums">{pkr(o.total)}</Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      </div>
    </>
  );
}
