'use client';

import { useState } from 'react';
import { Button, Card, ErrorNote, Field, Input, Loading, PageHeader, Select, Stat, StatusBadge, Table, Td, useToast } from '../../../components/ui';
import { api } from '../../../lib/api';
import { dateTime, day, label, pkr } from '../../../lib/format';
import { useAction, useApi } from '../../../lib/hooks';
import { useSession } from '../../../lib/session';
import type { Plan } from '../../../lib/types';

interface SubInfo {
  subscription: { status: string; currentPeriodEnd: string; plan: Plan } | null;
  active: boolean;
  usage: { branches: number; staff: number };
}
interface SubPayment {
  id: string;
  planId: string;
  amount: number;
  months: number;
  method: string;
  reference: string;
  status: string;
  reviewNote: string | null;
  createdAt: string;
}

export default function SubscriptionPage() {
  const { reload: reloadSession } = useSession();
  const toast = useToast();
  const { data, reload } = useApi<SubInfo>('/org/subscription');
  const { data: plans } = useApi<Plan[]>('/plans');
  const { data: payments, reload: reloadPayments } = useApi<SubPayment[]>('/org/subscription-payments');
  const [f, setF] = useState({ planId: '', months: '1', method: 'JAZZCASH', reference: '' });
  const { busy, error, run } = useAction();

  if (!data || !plans || !payments) return <Loading />;
  const sub = data.subscription;
  const planId = f.planId || sub?.plan.id || plans[0]?.id || '';
  const plan = plans.find((p) => p.id === planId);
  const amount = (plan?.monthlyPrice ?? 0) * Number(f.months || 1);
  const pending = payments.find((p) => p.status === 'PENDING');

  return (
    <>
      <PageHeader title="Subscription" />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <Stat label="Plan" value={sub?.plan.name ?? '—'} hint={sub ? pkr(sub.plan.monthlyPrice) + ' / month' : undefined} />
        <Stat label="Status" value={<StatusBadge status={data.active ? sub?.status : 'EXPIRED'} />} hint={sub ? `${data.active ? 'Valid until' : 'Ended'} ${day(sub.currentPeriodEnd)}` : undefined} />
        <Stat label="Branches" value={`${data.usage.branches} / ${sub?.plan.maxBranches ?? 0}`} />
        <Stat label="Staff" value={`${data.usage.staff} / ${sub?.plan.maxStaff ?? 0}`} />
      </div>

      <div className="mt-6 grid gap-6 lg:grid-cols-2">
        <Card title="Renew or change plan">
          {pending ? (
            <p className="text-sm text-ink-600">
              Your payment of {pkr(pending.amount)} (ref {pending.reference}) is waiting for approval. We usually confirm within a few hours.
            </p>
          ) : (
            <div className="space-y-4">
              <ol className="list-decimal space-y-1 pl-5 text-sm text-ink-700">
                <li>Send the amount to the platform account by JazzCash, Easypaisa or bank transfer.</li>
                <li>Enter the transaction ID below. Your plan is extended once the payment is confirmed.</li>
              </ol>
              <div className="grid grid-cols-2 gap-3">
                <Field label="Plan">
                  <Select value={planId} onChange={(e) => setF({ ...f, planId: e.target.value })}>
                    {plans.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.name} · {pkr(p.monthlyPrice)}/mo
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Months">
                  <Select value={f.months} onChange={(e) => setF({ ...f, months: e.target.value })}>
                    {[1, 2, 3, 6, 12].map((m) => (
                      <option key={m} value={m}>
                        {m}
                      </option>
                    ))}
                  </Select>
                </Field>
                <Field label="Paid with">
                  <Select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>
                    <option value="JAZZCASH">JazzCash</option>
                    <option value="EASYPAISA">Easypaisa</option>
                    <option value="BANK_TRANSFER">Bank transfer</option>
                  </Select>
                </Field>
                <Field label="Transaction ID">
                  <Input value={f.reference} onChange={(e) => setF({ ...f, reference: e.target.value })} />
                </Field>
              </div>
              {plan && (
                <p className="text-sm">
                  Amount to pay: <span className="text-lg font-bold">{pkr(amount)}</span>{' '}
                  <span className="text-ink-600">
                    ({plan.maxBranches} branches, {plan.maxStaff} staff)
                  </span>
                </p>
              )}
              <ErrorNote>{error}</ErrorNote>
              <Button
                loading={busy}
                disabled={!planId || f.reference.trim().length < 4}
                onClick={async () => {
                  const ok = await run(() =>
                    api('/org/subscription-payments', { method: 'POST', body: { planId, months: Number(f.months), method: f.method, reference: f.reference.trim() } }),
                  );
                  if (ok !== undefined) {
                    toast('Payment submitted for approval');
                    setF({ ...f, reference: '' });
                    void reloadPayments();
                    void reload();
                    void reloadSession();
                  }
                }}
              >
                Submit payment
              </Button>
            </div>
          )}
        </Card>
        <Card title="Payment history">
          {payments.length === 0 ? (
            <p className="text-sm text-ink-600">No payments yet.</p>
          ) : (
            <Table head={['Date', 'Amount', 'Method', 'Status']}>
              {payments.map((p) => (
                <tr key={p.id}>
                  <Td>{dateTime(p.createdAt)}</Td>
                  <Td className="tabular-nums">
                    {pkr(p.amount)} <span className="text-xs text-ink-600">({p.months} mo)</span>
                  </Td>
                  <Td>
                    {label(p.method)}
                    <div className="text-xs text-ink-600">{p.reference}</div>
                  </Td>
                  <Td>
                    <StatusBadge status={p.status} />
                    {p.reviewNote && <div className="text-xs text-ink-600">{p.reviewNote}</div>}
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </Card>
      </div>
    </>
  );
}
