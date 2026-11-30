'use client';

import { useState } from 'react';
import { Button, Empty, Loading, PageHeader, Select, StatusBadge, Table, Td, useToast } from '../../../components/ui';
import { api, errorMessage } from '../../../lib/api';
import { dateTime, label, pkr } from '../../../lib/format';
import { useApi } from '../../../lib/hooks';

interface Row {
  id: string;
  amount: number;
  months: number;
  method: string;
  reference: string;
  status: string;
  reviewNote: string | null;
  createdAt: string;
  planId: string;
  organization: { id: string; name: string; slug: string };
}

export default function PaymentsPage() {
  const toast = useToast();
  const [status, setStatus] = useState('PENDING');
  const { data, reload } = useApi<Row[]>(`/admin/subscription-payments${status ? `?status=${status}` : ''}`);
  const { data: plans } = useApi<{ id: string; name: string }[]>('/admin/plans');
  const planName = new Map((plans ?? []).map((p) => [p.id, p.name]));

  const review = async (r: Row, action: 'approve' | 'reject') => {
    const note = action === 'reject' ? prompt('Reason for rejecting (shown to the restaurant):') : 'Received';
    if (action === 'reject' && !note) return;
    try {
      await api(`/admin/subscription-payments/${r.id}/${action}`, { method: 'POST', body: { note: note || undefined } });
      toast(action === 'approve' ? `Approved. ${r.organization.name} extended by ${r.months} month(s).` : 'Payment rejected');
      void reload();
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };

  return (
    <>
      <PageHeader
        title="Subscription payments"
        subtitle="Check the transaction ID in your JazzCash / Easypaisa / bank account, then approve."
        actions={
          <Select value={status} onChange={(e) => setStatus(e.target.value)} className="w-44">
            <option value="PENDING">Pending</option>
            <option value="APPROVED">Approved</option>
            <option value="REJECTED">Rejected</option>
            <option value="">All</option>
          </Select>
        }
      />
      {!data ? (
        <Loading />
      ) : data.length === 0 ? (
        <Empty title="Nothing here" />
      ) : (
        <Table head={['Submitted', 'Restaurant', 'Plan', 'Amount', 'Paid with', 'Status', '']}>
          {data.map((r) => (
            <tr key={r.id}>
              <Td>{dateTime(r.createdAt)}</Td>
              <Td className="font-medium">{r.organization.name}</Td>
              <Td>
                {planName.get(r.planId) ?? '—'} · {r.months} mo
              </Td>
              <Td className="font-semibold tabular-nums">{pkr(r.amount)}</Td>
              <Td>
                {label(r.method)}
                <div className="font-mono text-xs">{r.reference}</div>
              </Td>
              <Td>
                <StatusBadge status={r.status} />
                {r.reviewNote && <div className="text-xs text-ink-600">{r.reviewNote}</div>}
              </Td>
              <Td className="text-right">
                {r.status === 'PENDING' && (
                  <span className="inline-flex gap-1">
                    <Button size="sm" variant="ghost" className="text-red-600" onClick={() => void review(r, 'reject')}>
                      Reject
                    </Button>
                    <Button size="sm" variant="success" onClick={() => void review(r, 'approve')}>
                      Approve
                    </Button>
                  </span>
                )}
              </Td>
            </tr>
          ))}
        </Table>
      )}
    </>
  );
}
