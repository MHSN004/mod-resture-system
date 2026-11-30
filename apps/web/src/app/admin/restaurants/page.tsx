'use client';

import { useState } from 'react';
import { Button, Input, Loading, PageHeader, StatusBadge, Table, Td, useToast } from '../../../components/ui';
import { api, errorMessage } from '../../../lib/api';
import { day } from '../../../lib/format';
import { useApi } from '../../../lib/hooks';

interface OrgRow {
  id: string;
  name: string;
  slug: string;
  status: 'ACTIVE' | 'SUSPENDED';
  createdAt: string;
  subscription: { status: string; currentPeriodEnd: string; plan: { code: string; name: string } } | null;
  users: { id: string; name: string; email: string; phone: string | null }[];
  _count: { branches: number; users: number };
}

export default function RestaurantsPage() {
  const toast = useToast();
  const { data, reload } = useApi<OrgRow[]>('/admin/organizations');
  const [q, setQ] = useState('');
  if (!data) return <Loading />;
  const rows = data.filter((o) => !q || `${o.name} ${o.users[0]?.email ?? ''} ${o.users[0]?.phone ?? ''}`.toLowerCase().includes(q.toLowerCase()));

  const toggle = async (o: OrgRow) => {
    const suspend = o.status === 'ACTIVE';
    const reason = suspend ? prompt(`Suspend ${o.name}? All its users will be signed out.\nReason:`) : '';
    if (suspend && !reason) return;
    try {
      await api(`/admin/organizations/${o.id}/status`, { method: 'PATCH', body: { status: suspend ? 'SUSPENDED' : 'ACTIVE', reason: reason || undefined } });
      toast(suspend ? 'Restaurant suspended' : 'Restaurant activated');
      void reload();
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };

  return (
    <>
      <PageHeader title="Restaurants" subtitle={`${data.length} total`} actions={<Input placeholder="Search name, email, phone…" value={q} onChange={(e) => setQ(e.target.value)} className="w-64" />} />
      <Table head={['Restaurant', 'Owner', 'Plan', 'Valid until', 'Usage', 'Status', '']}>
        {rows.map((o) => {
          const expired = o.subscription ? new Date(o.subscription.currentPeriodEnd).getTime() < Date.now() : true;
          return (
            <tr key={o.id}>
              <Td>
                <div className="font-medium">{o.name}</div>
                <div className="text-xs text-ink-600">Joined {day(o.createdAt)}</div>
              </Td>
              <Td>
                <div>{o.users[0]?.name}</div>
                <div className="text-xs text-ink-600">
                  {o.users[0]?.email}
                  {o.users[0]?.phone ? ` · ${o.users[0].phone}` : ''}
                </div>
              </Td>
              <Td>
                {o.subscription?.plan.name ?? '—'} <StatusBadge status={expired ? 'EXPIRED' : o.subscription?.status} />
              </Td>
              <Td>{o.subscription ? day(o.subscription.currentPeriodEnd) : '—'}</Td>
              <Td className="text-ink-600">
                {o._count.branches} branches · {o._count.users} users
              </Td>
              <Td>
                <StatusBadge status={o.status} />
              </Td>
              <Td className="text-right">
                <Button size="sm" variant={o.status === 'ACTIVE' ? 'ghost' : 'success'} className={o.status === 'ACTIVE' ? 'text-red-600' : ''} onClick={() => void toggle(o)}>
                  {o.status === 'ACTIVE' ? 'Suspend' : 'Activate'}
                </Button>
              </Td>
            </tr>
          );
        })}
      </Table>
    </>
  );
}
