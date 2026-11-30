'use client';

import type { Role } from '@mrs/shared-types';
import { useState } from 'react';
import { Badge, Button, Empty, ErrorNote, Field, Input, Loading, Modal, PageHeader, Select, StatusBadge, Table, Td, useToast } from '../../../components/ui';
import { api } from '../../../lib/api';
import { dateTime, label } from '../../../lib/format';
import { useAction, useApi } from '../../../lib/hooks';
import { useSession } from '../../../lib/session';
import type { Staff } from '../../../lib/types';

const ROLE_HELP: Record<string, string> = {
  MANAGER: 'Runs a branch: staff, menu prices, tables, orders, discounts, expenses, sales reports',
  CASHIER: 'Takes orders and payments at the counter',
  WAITER: 'Takes table orders, approves QR orders, serves food',
  KITCHEN: 'Kitchen screen only',
};

export default function StaffPage() {
  const { user } = useSession();
  const toast = useToast();
  const { data, reload } = useApi<Staff[]>('/staff');
  const [editing, setEditing] = useState<Partial<Staff> | null>(null);
  const [resetFor, setResetFor] = useState<Staff | null>(null);
  if (!data) return <Loading />;
  return (
    <>
      <PageHeader
        title="Staff"
        subtitle={user?.role === 'MANAGER' ? 'You can add cashiers, waiters and kitchen staff to your branches.' : 'Each person signs in with their own email and password.'}
        actions={<Button onClick={() => setEditing({ role: user?.role === 'MANAGER' ? 'CASHIER' : 'MANAGER', branches: [] })}>+ Staff member</Button>}
      />
      {data.length === 0 ? (
        <Empty title="No staff yet">Add managers, cashiers, waiters and kitchen staff.</Empty>
      ) : (
        <Table head={['Name', 'Role', 'Branches', 'Status', 'Last sign-in', '']}>
          {data.map((s) => (
            <tr key={s.id}>
              <Td>
                <div className="font-medium">{s.name}</div>
                <div className="text-xs text-ink-600">
                  {s.email}
                  {s.phone ? ` · ${s.phone}` : ''}
                </div>
              </Td>
              <Td>
                <Badge color="brand">{label(s.role)}</Badge>
              </Td>
              <Td>{s.branches.map((b) => b.code).join(', ')}</Td>
              <Td>
                <StatusBadge status={s.status} />
              </Td>
              <Td className="text-ink-600">{s.lastLoginAt ? dateTime(s.lastLoginAt) : 'Never'}</Td>
              <Td className="text-right">
                <Button size="sm" variant="ghost" onClick={() => setResetFor(s)}>
                  Password
                </Button>
                <Button size="sm" variant="secondary" onClick={() => setEditing(s)}>
                  Edit
                </Button>
              </Td>
            </tr>
          ))}
        </Table>
      )}
      {editing && (
        <StaffModal
          staff={editing}
          onClose={() => setEditing(null)}
          onDone={(m) => {
            setEditing(null);
            toast(m);
            void reload();
          }}
        />
      )}
      {resetFor && <ResetModal staff={resetFor} onClose={() => setResetFor(null)} onDone={() => (setResetFor(null), toast('Password changed. They have been signed out.'))} />}
    </>
  );
}

function StaffModal({ staff, onClose, onDone }: { staff: Partial<Staff>; onClose: () => void; onDone: (msg: string) => void }) {
  const { user, branches } = useSession();
  const roles: Role[] = user?.role === 'OWNER' ? ['MANAGER', 'CASHIER', 'WAITER', 'KITCHEN'] : ['CASHIER', 'WAITER', 'KITCHEN'];
  const [f, setF] = useState({
    name: staff.name ?? '',
    email: staff.email ?? '',
    phone: staff.phone ?? '',
    password: '',
    role: (staff.role ?? roles[0]) as Role,
    branchIds: staff.branches?.map((b) => b.id) ?? (branches[0] ? [branches[0].id] : []),
    status: staff.status ?? 'ACTIVE',
  });
  const { busy, error, run } = useAction();
  const save = async () => {
    const ok = await run(() =>
      staff.id
        ? api(`/staff/${staff.id}`, { method: 'PATCH', body: { name: f.name.trim(), phone: f.phone.trim() || undefined, role: f.role, branchIds: f.branchIds, status: f.status } })
        : api('/staff', { method: 'POST', body: { name: f.name.trim(), email: f.email.trim(), phone: f.phone.trim() || undefined, password: f.password, role: f.role, branchIds: f.branchIds } }),
    );
    if (ok !== undefined) onDone(staff.id ? 'Staff updated' : 'Staff added');
  };
  return (
    <Modal open onClose={onClose} title={staff.id ? `Edit ${staff.name}` : 'New staff member'}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Name">
            <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
          </Field>
          <Field label="Mobile">
            <Input value={f.phone} onChange={(e) => setF({ ...f, phone: e.target.value })} placeholder="03001234567" />
          </Field>
        </div>
        {!staff.id && (
          <div className="grid grid-cols-2 gap-3">
            <Field label="Email (sign-in)">
              <Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} />
            </Field>
            <Field label="Password" hint="At least 8 characters">
              <Input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} />
            </Field>
          </div>
        )}
        <Field label="Role" hint={ROLE_HELP[f.role]}>
          <Select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value as Role })}>
            {roles.map((r) => (
              <option key={r} value={r}>
                {label(r)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Branches">
          <div className="flex flex-wrap gap-2">
            {branches.map((b) => {
              const on = f.branchIds.includes(b.id);
              return (
                <button
                  key={b.id}
                  type="button"
                  onClick={() => setF({ ...f, branchIds: on ? f.branchIds.filter((x) => x !== b.id) : [...f.branchIds, b.id] })}
                  className={`rounded-full border px-3 py-1 text-sm ${on ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-slate-200'}`}
                >
                  {b.name}
                </button>
              );
            })}
          </div>
        </Field>
        {staff.id && (
          <Field label="Status">
            <Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as 'ACTIVE' | 'DISABLED' })}>
              <option value="ACTIVE">Active</option>
              <option value="DISABLED">Disabled (cannot sign in)</option>
            </Select>
          </Field>
        )}
        <ErrorNote>{error}</ErrorNote>
        <Button className="w-full" loading={busy} disabled={!f.name.trim() || !f.branchIds.length || (!staff.id && (!f.email.trim() || f.password.length < 8))} onClick={() => void save()}>
          Save
        </Button>
      </div>
    </Modal>
  );
}

function ResetModal({ staff, onClose, onDone }: { staff: Staff; onClose: () => void; onDone: () => void }) {
  const [password, setPassword] = useState('');
  const { busy, error, run } = useAction();
  return (
    <Modal open onClose={onClose} title={`New password for ${staff.name}`}>
      <div className="space-y-4">
        <Field label="New password" hint="At least 8 characters. Share it with them in person.">
          <Input type="password" value={password} onChange={(e) => setPassword(e.target.value)} />
        </Field>
        <ErrorNote>{error}</ErrorNote>
        <Button
          className="w-full"
          loading={busy}
          disabled={password.length < 8}
          onClick={async () => {
            const ok = await run(() => api(`/staff/${staff.id}/reset-password`, { method: 'POST', body: { password } }).then(() => true));
            if (ok) onDone();
          }}
        >
          Set password
        </Button>
      </div>
    </Modal>
  );
}
