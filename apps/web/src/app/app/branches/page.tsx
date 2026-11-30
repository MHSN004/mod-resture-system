'use client';

import { Suspense, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { Badge, Button, Card, Empty, ErrorNote, Field, Input, Loading, Modal, PageHeader, useToast } from '../../../components/ui';
import { api } from '../../../lib/api';
import { pct } from '../../../lib/format';
import { useAction } from '../../../lib/hooks';
import { useSession } from '../../../lib/session';
import type { Branch } from '../../../lib/types';

function Branches() {
  const { branches, reloadBranches, setBranchId } = useSession();
  const toast = useToast();
  const welcome = useSearchParams().get('welcome');
  const [editing, setEditing] = useState<Partial<Branch> | null>(welcome && !branches.length ? {} : null);

  return (
    <>
      <PageHeader title="Branches" subtitle="Each branch has its own tables, staff, stock, prices and reports." actions={<Button onClick={() => setEditing({})}>+ Branch</Button>} />
      {welcome && !branches.length && (
        <div className="mb-6 rounded-2xl border border-brand-200 bg-brand-50 p-4 text-sm text-brand-800">
          🎉 Your restaurant is ready. Add your first branch to start taking orders.
        </div>
      )}
      {branches.length === 0 ? (
        <Empty title="No branches yet" />
      ) : (
        <div className="grid gap-4 md:grid-cols-2 lg:grid-cols-3">
          {branches.map((b) => (
            <Card
              key={b.id}
              title={
                <span className="flex items-center gap-2">
                  {b.name} <Badge>{b.code}</Badge> {!b.isActive && <Badge color="red">Closed</Badge>}
                </span>
              }
              actions={
                <Button size="sm" variant="secondary" onClick={() => setEditing(b)}>
                  Edit
                </Button>
              }
            >
              <div className="space-y-1 text-sm text-ink-700">
                <div>
                  {b.city}
                  {b.address ? ` · ${b.address}` : ''}
                </div>
                {b.phone && <div>{b.phone}</div>}
                <div className="text-ink-600">
                  Tax {pct(b.taxBps)} · Service charge {pct(b.serviceChargeBps)} (dine-in)
                </div>
              </div>
            </Card>
          ))}
        </div>
      )}
      {editing && (
        <BranchModal
          branch={editing}
          onClose={() => setEditing(null)}
          onDone={async (b, created) => {
            setEditing(null);
            toast(created ? 'Branch created' : 'Branch saved');
            await reloadBranches();
            if (created) setBranchId(b.id);
          }}
        />
      )}
    </>
  );
}

function BranchModal({ branch, onClose, onDone }: { branch: Partial<Branch>; onClose: () => void; onDone: (b: Branch, created: boolean) => void }) {
  const [f, setF] = useState({
    name: branch.name ?? '',
    code: branch.code ?? '',
    city: branch.city ?? '',
    address: branch.address ?? '',
    phone: branch.phone ?? '',
    tax: branch.taxBps !== undefined ? String(branch.taxBps / 100) : '16',
    service: branch.serviceChargeBps !== undefined ? String(branch.serviceChargeBps / 100) : '0',
    isActive: branch.isActive ?? true,
  });
  const { busy, error, run } = useAction();
  const save = async () => {
    const body: Record<string, unknown> = {
      name: f.name.trim(),
      code: f.code.trim().toUpperCase(),
      city: f.city.trim(),
      address: f.address.trim() || undefined,
      phone: f.phone.trim() || undefined,
      taxBps: Math.round(Number(f.tax || 0) * 100),
      serviceChargeBps: Math.round(Number(f.service || 0) * 100),
    };
    if (branch.id) body.isActive = f.isActive;
    const b = await run(() => (branch.id ? api<Branch>(`/branches/${branch.id}`, { method: 'PATCH', body }) : api<Branch>('/branches', { method: 'POST', body })));
    if (b) onDone(b, !branch.id);
  };
  return (
    <Modal open onClose={onClose} title={branch.id ? `Edit ${branch.name}` : 'New branch'}>
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-3">
          <div className="col-span-2">
            <Field label="Branch name">
              <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} placeholder="e.g. Gulberg" />
            </Field>
          </div>
          <Field label="Short code" hint="2–6 letters">
            <Input value={f.code} maxLength={6} onChange={(e) => setF({ ...f, code: e.target.value.toUpperCase() })} placeholder="GLB" />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="City">
            <Input value={f.city} onChange={(e) => setF({ ...f, city: e.target.value })} />
          </Field>
          <Field label="Phone">
            <Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="03001234567" />
          </Field>
        </div>
        <Field label="Address">
          <Input value={f.address} onChange={(e) => setF({ ...f, address: e.target.value })} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Sales tax %" hint="e.g. 16 (Punjab), 13 (Sindh, card)">
            <Input type="number" min={0} max={100} step="0.01" value={f.tax} onChange={(e) => setF({ ...f, tax: e.target.value })} />
          </Field>
          <Field label="Service charge %" hint="Dine-in only">
            <Input type="number" min={0} max={100} step="0.01" value={f.service} onChange={(e) => setF({ ...f, service: e.target.value })} />
          </Field>
        </div>
        {branch.id && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} /> Branch open
          </label>
        )}
        <ErrorNote>{error}</ErrorNote>
        <Button className="w-full" loading={busy} disabled={!f.name.trim() || f.code.trim().length < 2 || !f.city.trim()} onClick={() => void save()}>
          Save
        </Button>
      </div>
    </Modal>
  );
}

export default function BranchesPage() {
  return (
    <Suspense fallback={<Loading />}>
      <Branches />
    </Suspense>
  );
}
