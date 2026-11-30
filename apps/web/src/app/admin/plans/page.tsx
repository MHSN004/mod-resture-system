'use client';

import { useState } from 'react';
import { Badge, Button, Card, Empty, ErrorNote, Field, Input, Loading, Modal, PageHeader, Textarea, useToast } from '../../../components/ui';
import { api } from '../../../lib/api';
import { pkr, toRupees } from '../../../lib/format';
import { useAction, useApi } from '../../../lib/hooks';
import type { Plan } from '../../../lib/types';

type AdminPlan = Plan & { isActive: boolean; sortOrder: number; _count: { subscriptions: number } };

export default function PlansPage() {
  const toast = useToast();
  const { data, reload } = useApi<AdminPlan[]>('/admin/plans');
  const [editing, setEditing] = useState<Partial<AdminPlan> | null>(null);
  if (!data) return <Loading />;
  return (
    <>
      <PageHeader title="Plans" subtitle="You set every plan: price, branches, staff and trial days. Restaurants see active plans on signup." actions={<Button onClick={() => setEditing({})}>+ Plan</Button>} />
      {data.length === 0 ? (
        <Empty title="No plans yet">Create at least one plan to open signups.</Empty>
      ) : (
        <div className="grid gap-4 md:grid-cols-3">
          {data.map((p) => (
            <Card
              key={p.id}
              title={
                <span className="flex items-center gap-2">
                  {p.name} <Badge>{p.code}</Badge> {!p.isActive && <Badge color="red">Hidden</Badge>}
                </span>
              }
              actions={
                <Button size="sm" variant="secondary" onClick={() => setEditing(p)}>
                  Edit
                </Button>
              }
            >
              <div className="text-2xl font-bold">
                {pkr(p.monthlyPrice)}
                <span className="text-sm font-normal text-ink-600"> / month</span>
              </div>
              <ul className="mt-2 space-y-0.5 text-sm text-ink-700">
                <li>{p.maxBranches} branch(es)</li>
                <li>{p.maxStaff} staff accounts</li>
                <li>{p.trialDays} trial days</li>
                <li className="text-ink-600">{p._count.subscriptions} restaurant(s) on this plan</li>
              </ul>
              {p.description && <p className="mt-2 text-xs text-ink-600">{p.description}</p>}
            </Card>
          ))}
        </div>
      )}
      {editing && (
        <PlanModal
          plan={editing}
          onClose={() => setEditing(null)}
          onDone={() => {
            setEditing(null);
            toast('Plan saved');
            void reload();
          }}
        />
      )}
    </>
  );
}

function PlanModal({ plan, onClose, onDone }: { plan: Partial<AdminPlan>; onClose: () => void; onDone: () => void }) {
  const [f, setF] = useState({
    code: plan.code ?? '',
    name: plan.name ?? '',
    description: plan.description ?? '',
    price: plan.monthlyPrice !== undefined ? String(toRupees(plan.monthlyPrice)) : '',
    maxBranches: String(plan.maxBranches ?? 1),
    maxStaff: String(plan.maxStaff ?? 5),
    trialDays: String(plan.trialDays ?? 14),
    sortOrder: String(plan.sortOrder ?? 0),
    isActive: plan.isActive ?? true,
  });
  const { busy, error, run } = useAction();
  const save = async () => {
    const body: Record<string, unknown> = {
      name: f.name.trim(),
      description: f.description.trim() || undefined,
      monthlyPriceRupees: Math.round(Number(f.price)),
      maxBranches: Number(f.maxBranches),
      maxStaff: Number(f.maxStaff),
      trialDays: Number(f.trialDays),
      sortOrder: Number(f.sortOrder),
      isActive: f.isActive,
    };
    const ok = await run(() => (plan.id ? api(`/admin/plans/${plan.id}`, { method: 'PATCH', body }) : api('/admin/plans', { method: 'POST', body: { ...body, code: f.code.trim().toUpperCase() } })));
    if (ok !== undefined) onDone();
  };
  return (
    <Modal open onClose={onClose} title={plan.id ? `Edit ${plan.name}` : 'New plan'}>
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-3">
          <Field label="Code" hint="e.g. STARTER">
            <Input value={f.code} disabled={!!plan.id} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} />
          </Field>
          <div className="col-span-2">
            <Field label="Name">
              <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
            </Field>
          </div>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Price per month (Rs)">
            <Input type="number" min={0} value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} />
          </Field>
          <Field label="Trial days">
            <Input type="number" min={0} max={90} value={f.trialDays} onChange={(e) => setF({ ...f, trialDays: e.target.value })} />
          </Field>
          <Field label="Max branches">
            <Input type="number" min={1} value={f.maxBranches} onChange={(e) => setF({ ...f, maxBranches: e.target.value })} />
          </Field>
          <Field label="Max staff (excl. owner)">
            <Input type="number" min={0} value={f.maxStaff} onChange={(e) => setF({ ...f, maxStaff: e.target.value })} />
          </Field>
        </div>
        <Field label="Description (shown on pricing page)">
          <Textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        </Field>
        <div className="grid grid-cols-2 items-end gap-3">
          <Field label="Display order">
            <Input type="number" min={0} value={f.sortOrder} onChange={(e) => setF({ ...f, sortOrder: e.target.value })} />
          </Field>
          <label className="flex items-center gap-2 pb-2 text-sm">
            <input type="checkbox" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} /> Available for new signups
          </label>
        </div>
        <ErrorNote>{error}</ErrorNote>
        <Button className="w-full" loading={busy} disabled={!f.name.trim() || f.price === '' || (!plan.id && f.code.trim().length < 2)} onClick={() => void save()}>
          Save plan
        </Button>
      </div>
    </Modal>
  );
}
