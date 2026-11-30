'use client';

import { useState } from 'react';
import { Button, Empty, ErrorNote, Field, Input, Loading, Modal, PageHeader, Select, Stat, Table, Td, useToast } from '../../../components/ui';
import { api } from '../../../lib/api';
import { day, label, pkr, toRupees, todayPk } from '../../../lib/format';
import { useAction, useApi } from '../../../lib/hooks';
import { useSession } from '../../../lib/session';

const CATEGORIES = ['INGREDIENTS', 'SALARIES', 'RENT', 'UTILITIES', 'GAS', 'MAINTENANCE', 'MARKETING', 'SUPPLIES', 'OTHER'];

interface Expense {
  id: string;
  branchId: string;
  category: string;
  amount: number;
  spentOn: string;
  method: string | null;
  vendor: string | null;
  note: string | null;
  createdById: string | null;
  branch: { name: string; code: string };
}

export default function ExpensesPage() {
  const { user, branches } = useSession();
  const toast = useToast();
  const monthStart = todayPk().slice(0, 8) + '01';
  const [from, setFrom] = useState(monthStart);
  const [to, setTo] = useState(todayPk());
  const [branchFilter, setBranchFilter] = useState('');
  const [editing, setEditing] = useState<Partial<Expense> | null>(null);
  const qs = new URLSearchParams({ from, to });
  if (branchFilter) qs.set('branchId', branchFilter);
  const { data, reload } = useApi<{ total: number; expenses: Expense[] }>(`/expenses?${qs.toString()}`);

  const byCat = new Map<string, number>();
  for (const e of data?.expenses ?? []) byCat.set(e.category, (byCat.get(e.category) ?? 0) + e.amount);
  const top = [...byCat.entries()].sort((a, b) => b[1] - a[1]).slice(0, 3);

  return (
    <>
      <PageHeader
        title="Expenses"
        subtitle="Money spent by each branch. Used for the owner's profit report."
        actions={
          <Button disabled={!branches.length} onClick={() => setEditing({ branchId: branchFilter || branches[0]?.id, category: 'INGREDIENTS', spentOn: todayPk() })}>
            + Expense
          </Button>
        }
      />
      <div className="mb-4 flex flex-wrap gap-2">
        <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-44" />
        <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-44" />
        {branches.length > 1 && (
          <Select value={branchFilter} onChange={(e) => setBranchFilter(e.target.value)} className="w-48">
            <option value="">All branches</option>
            {branches.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        )}
      </div>
      {!data ? (
        <Loading />
      ) : (
        <>
          <div className="mb-6 grid grid-cols-2 gap-4 lg:grid-cols-4">
            <Stat label="Total" value={pkr(data.total)} tone="bad" />
            {top.map(([c, v]) => (
              <Stat key={c} label={label(c)} value={pkr(v)} />
            ))}
          </div>
          {data.expenses.length === 0 ? (
            <Empty title="No expenses in this period" />
          ) : (
            <Table head={['Date', 'Branch', 'Category', 'Vendor / note', 'Amount', '']}>
              {data.expenses.map((e) => (
                <tr key={e.id}>
                  <Td>{day(e.spentOn)}</Td>
                  <Td>{e.branch.code}</Td>
                  <Td>{label(e.category)}</Td>
                  <Td className="text-ink-600">{[e.vendor, e.note].filter(Boolean).join(' · ')}</Td>
                  <Td className="text-right font-medium tabular-nums">{pkr(e.amount)}</Td>
                  <Td className="text-right">
                    {(user?.role === 'OWNER' || e.createdById === user?.id) && (
                      <Button size="sm" variant="ghost" onClick={() => setEditing(e)}>
                        Edit
                      </Button>
                    )}
                  </Td>
                </tr>
              ))}
            </Table>
          )}
        </>
      )}
      {editing && (
        <ExpenseModal
          expense={editing}
          onClose={() => setEditing(null)}
          onDone={(msg) => {
            setEditing(null);
            toast(msg);
            void reload();
          }}
        />
      )}
    </>
  );
}

function ExpenseModal({ expense, onClose, onDone }: { expense: Partial<Expense>; onClose: () => void; onDone: (msg: string) => void }) {
  const { branches } = useSession();
  const [f, setF] = useState({
    branchId: expense.branchId ?? '',
    category: expense.category ?? 'OTHER',
    amount: expense.amount ? String(toRupees(expense.amount)) : '',
    spentOn: (expense.spentOn ?? todayPk()).slice(0, 10),
    method: expense.method ?? '',
    vendor: expense.vendor ?? '',
    note: expense.note ?? '',
  });
  const { busy, error, run } = useAction();
  const save = async () => {
    const body: Record<string, unknown> = {
      category: f.category,
      amount: Number(f.amount),
      spentOn: f.spentOn,
      method: f.method || undefined,
      vendor: f.vendor.trim() || undefined,
      note: f.note.trim() || undefined,
    };
    const ok = await run(() => (expense.id ? api(`/expenses/${expense.id}`, { method: 'PATCH', body }) : api('/expenses', { method: 'POST', body: { ...body, branchId: f.branchId } })));
    if (ok !== undefined) onDone('Expense saved');
  };
  return (
    <Modal open onClose={onClose} title={expense.id ? 'Edit expense' : 'New expense'}>
      <div className="space-y-4">
        {!expense.id && (
          <Field label="Branch">
            <Select value={f.branchId} onChange={(e) => setF({ ...f, branchId: e.target.value })}>
              {branches.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>
        )}
        <div className="grid grid-cols-2 gap-3">
          <Field label="Category">
            <Select value={f.category} onChange={(e) => setF({ ...f, category: e.target.value })}>
              {CATEGORIES.map((c) => (
                <option key={c} value={c}>
                  {label(c)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Amount (Rs)">
            <Input type="number" min={0} step="0.01" value={f.amount} onChange={(e) => setF({ ...f, amount: e.target.value })} />
          </Field>
          <Field label="Date">
            <Input type="date" max={todayPk()} value={f.spentOn} onChange={(e) => setF({ ...f, spentOn: e.target.value })} />
          </Field>
          <Field label="Paid by">
            <Select value={f.method} onChange={(e) => setF({ ...f, method: e.target.value })}>
              <option value="">—</option>
              {['CASH', 'CARD', 'JAZZCASH', 'EASYPAISA', 'BANK_TRANSFER'].map((m) => (
                <option key={m} value={m}>
                  {label(m)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Vendor">
          <Input value={f.vendor} onChange={(e) => setF({ ...f, vendor: e.target.value })} />
        </Field>
        <Field label="Note">
          <Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
        </Field>
        <ErrorNote>{error}</ErrorNote>
        <div className="flex gap-2">
          {expense.id && (
            <Button
              variant="ghost"
              className="text-red-600"
              onClick={async () => {
                if (!confirm('Delete this expense?')) return;
                const ok = await run(() => api(`/expenses/${expense.id}`, { method: 'DELETE' }).then(() => true));
                if (ok) onDone('Expense deleted');
              }}
            >
              Delete
            </Button>
          )}
          <Button className="flex-1" loading={busy} disabled={!(Number(f.amount) > 0) || (!expense.id && !f.branchId)} onClick={() => void save()}>
            Save
          </Button>
        </div>
      </div>
    </Modal>
  );
}
