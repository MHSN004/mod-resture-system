'use client';

import { useState } from 'react';
import { Card, Input, Loading, PageHeader, Select, Stat, Tabs } from '../../../components/ui';
import { label, pct, pkr, todayPk } from '../../../lib/format';
import { useApi } from '../../../lib/hooks';
import { useSession } from '../../../lib/session';

interface Sales {
  from: string;
  to: string;
  summary: {
    orders: number;
    grossSales: number;
    itemSales: number;
    discounts: number;
    serviceCharge: number;
    tax: number;
    deliveryFees: number;
    refunds: number;
    averageOrder: number;
    cancelledOrders: number;
    cancelledValue: number;
  };
  byPaymentMethod: { method: string; received: number; refunded: number; net: number }[];
  byType: { type: string; orders: number; total: number }[];
  byDay: { date: string; orders: number; total: number }[];
  byBranch: { branchId: string; name: string; code: string; orders: number; total: number }[];
  topItems: { name: string; quantity: number; sales: number }[];
}
interface Profit {
  grossSales: number;
  taxCollected: number;
  refunds: number;
  netRevenue: number;
  expenses: number;
  expensesByCategory: { category: string; amount: number }[];
  profit: number;
  marginBps: number;
}

function shift(dayStr: string, days: number) {
  const d = new Date(`${dayStr}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export default function ReportsPage() {
  const { can, branches } = useSession();
  const today = todayPk();
  const [preset, setPreset] = useState<'today' | 'week' | 'month' | 'custom'>('today');
  const [range, setRange] = useState({ from: today, to: today });
  const [branchId, setBranchId] = useState('');

  const pick = (p: typeof preset) => {
    setPreset(p);
    if (p === 'today') setRange({ from: today, to: today });
    if (p === 'week') setRange({ from: shift(today, -6), to: today });
    if (p === 'month') setRange({ from: today.slice(0, 8) + '01', to: today });
  };
  const qs = new URLSearchParams(range);
  if (branchId) qs.set('branchId', branchId);
  const { data: s } = useApi<Sales>(`/reports/sales?${qs.toString()}`);
  const { data: p } = useApi<Profit>(can('reports.profit') ? `/reports/profit?${qs.toString()}` : null);

  const maxDay = Math.max(1, ...(s?.byDay ?? []).map((d) => d.total));
  const maxItem = Math.max(1, ...(s?.topItems ?? []).map((i) => i.sales));

  return (
    <>
      <PageHeader
        title="Reports"
        subtitle={s ? (s.from === s.to ? s.from : `${s.from} → ${s.to}`) : undefined}
        actions={
          <Tabs
            value={preset}
            onChange={pick}
            tabs={[
              { value: 'today', label: 'Today' },
              { value: 'week', label: '7 days' },
              { value: 'month', label: 'This month' },
              { value: 'custom', label: 'Custom' },
            ]}
          />
        }
      />
      <div className="mb-6 flex flex-wrap gap-2">
        {preset === 'custom' && (
          <>
            <Input type="date" value={range.from} max={range.to} onChange={(e) => setRange({ ...range, from: e.target.value })} className="w-44" />
            <Input type="date" value={range.to} min={range.from} max={today} onChange={(e) => setRange({ ...range, to: e.target.value })} className="w-44" />
          </>
        )}
        {branches.length > 1 && (
          <Select value={branchId} onChange={(e) => setBranchId(e.target.value)} className="w-52">
            <option value="">All my branches</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        )}
      </div>

      {!s ? (
        <Loading />
      ) : (
        <div className="space-y-6">
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            <Stat label="Gross sales" value={pkr(s.summary.grossSales)} tone="brand" hint={`${s.summary.orders} paid orders`} />
            <Stat label="Average bill" value={pkr(s.summary.averageOrder)} />
            <Stat label="Tax collected" value={pkr(s.summary.tax)} hint={`Service ${pkr(s.summary.serviceCharge)}`} />
            <Stat label="Discounts / refunds" value={pkr(s.summary.discounts + s.summary.refunds)} tone={s.summary.refunds ? 'bad' : 'default'} hint={`${s.summary.cancelledOrders} cancelled (${pkr(s.summary.cancelledValue)})`} />
          </div>

          {p && (
            <Card title="Profit (owner only)">
              <div className="grid gap-4 md:grid-cols-[1fr_1fr]">
                <dl className="space-y-1.5 text-sm">
                  <Line k="Gross sales" v={pkr(p.grossSales)} />
                  <Line k="− Tax collected (government)" v={pkr(p.taxCollected)} />
                  <Line k="− Refunds" v={pkr(p.refunds)} />
                  <Line k="= Net revenue" v={pkr(p.netRevenue)} bold />
                  <Line k="− Expenses" v={pkr(p.expenses)} />
                  <div className={`flex justify-between border-t border-slate-200 pt-2 text-lg font-bold ${p.profit < 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                    <span>Profit</span>
                    <span className="tabular-nums">{pkr(p.profit)}</span>
                  </div>
                  <div className="text-right text-xs text-ink-600">Margin {pct(p.marginBps)}</div>
                </dl>
                <div>
                  <div className="mb-2 text-sm font-medium">Expenses by category</div>
                  {p.expensesByCategory.length === 0 ? (
                    <p className="text-sm text-ink-600">No expenses recorded.</p>
                  ) : (
                    <ul className="space-y-1.5 text-sm">
                      {p.expensesByCategory.map((e) => (
                        <li key={e.category} className="flex justify-between">
                          <span>{label(e.category)}</span>
                          <span className="tabular-nums">{pkr(e.amount)}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>
            </Card>
          )}

          <div className="grid gap-6 lg:grid-cols-2">
            <Card title="Sales by day">
              {s.byDay.length === 0 ? (
                <p className="text-sm text-ink-600">No sales.</p>
              ) : (
                <ul className="space-y-2">
                  {s.byDay.map((d) => (
                    <li key={d.date} className="text-sm">
                      <div className="flex justify-between">
                        <span>{d.date}</span>
                        <span className="tabular-nums">
                          {pkr(d.total)} · {d.orders}
                        </span>
                      </div>
                      <div className="mt-1 h-2 rounded-full bg-slate-100">
                        <div className="h-2 rounded-full bg-brand-500" style={{ width: `${(d.total / maxDay) * 100}%` }} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card title="Top items">
              {s.topItems.length === 0 ? (
                <p className="text-sm text-ink-600">No sales.</p>
              ) : (
                <ul className="space-y-2">
                  {s.topItems.map((i) => (
                    <li key={i.name} className="text-sm">
                      <div className="flex justify-between">
                        <span>
                          {i.name} <span className="text-ink-600">× {i.quantity}</span>
                        </span>
                        <span className="tabular-nums">{pkr(i.sales)}</span>
                      </div>
                      <div className="mt-1 h-2 rounded-full bg-slate-100">
                        <div className="h-2 rounded-full bg-sky-500" style={{ width: `${(i.sales / maxItem) * 100}%` }} />
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card title="Payment methods (after refunds)">
              {s.byPaymentMethod.length === 0 ? (
                <p className="text-sm text-ink-600">No payments.</p>
              ) : (
                <ul className="divide-y divide-slate-100 text-sm">
                  {s.byPaymentMethod.map((m) => (
                    <li key={m.method} className="flex justify-between py-2">
                      <span>{label(m.method)}</span>
                      <span className="tabular-nums">
                        {pkr(m.net)}
                        {m.refunded > 0 && <span className="ml-2 text-xs text-red-600">(−{pkr(m.refunded)} refunded)</span>}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
            <Card title="By order type & branch">
              <ul className="divide-y divide-slate-100 text-sm">
                {s.byType.map((t) => (
                  <li key={t.type} className="flex justify-between py-2">
                    <span>{label(t.type)}</span>
                    <span className="tabular-nums">
                      {pkr(t.total)} · {t.orders}
                    </span>
                  </li>
                ))}
              </ul>
              {s.byBranch.length > 1 && (
                <ul className="mt-4 divide-y divide-slate-100 border-t border-slate-200 text-sm">
                  {s.byBranch.map((b) => (
                    <li key={b.branchId} className="flex justify-between py-2">
                      <span>{b.name}</span>
                      <span className="tabular-nums">
                        {pkr(b.total)} · {b.orders}
                      </span>
                    </li>
                  ))}
                </ul>
              )}
            </Card>
          </div>
        </div>
      )}
    </>
  );
}

const Line = ({ k, v, bold }: { k: string; v: string; bold?: boolean }) => (
  <div className={`flex justify-between ${bold ? 'font-semibold' : 'text-ink-700'}`}>
    <span>{k}</span>
    <span className="tabular-nums">{v}</span>
  </div>
);
