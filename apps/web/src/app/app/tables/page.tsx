'use client';

import QRCode from 'qrcode';
import { useEffect, useState } from 'react';
import { NeedsBranch } from '../../../components/AppShell';
import { Badge, Button, Card, Empty, ErrorNote, Field, Input, Loading, Modal, PageHeader, Select, StatusBadge, useToast } from '../../../components/ui';
import { api } from '../../../lib/api';
import { useAction, useApi } from '../../../lib/hooks';
import { useSession } from '../../../lib/session';
import type { Area, Table } from '../../../lib/types';

const tableUrl = (token: string) => `${typeof window !== 'undefined' ? window.location.origin : ''}/t/${token}`;

function Tables() {
  const { branchId, branch } = useSession();
  const toast = useToast();
  const { data, reload } = useApi<{ areas: Area[]; tables: Table[] }>(`/branches/${branchId}/floor`);
  const [modal, setModal] = useState<null | 'bulk' | 'area' | 'print'>(null);
  const [editing, setEditing] = useState<Table | null>(null);
  const [qr, setQr] = useState<Table | null>(null);
  if (!data) return <Loading />;
  const areaName = new Map(data.areas.map((a) => [a.id, a.name]));

  return (
    <>
      <PageHeader
        title="Tables & QR codes"
        subtitle={`${branch?.name} · ${data.tables.length} tables`}
        actions={
          <>
            <Button variant="secondary" onClick={() => setModal('area')}>
              + Area
            </Button>
            <Button variant="secondary" onClick={() => setEditing({ id: '', label: '', seats: 4, status: 'FREE', qrToken: '', diningAreaId: null, isActive: true, activeOrder: null })}>
              + Table
            </Button>
            <Button variant="secondary" onClick={() => setModal('bulk')}>
              + Many tables
            </Button>
            <Button disabled={!data.tables.length} onClick={() => setModal('print')}>
              Print QR codes
            </Button>
          </>
        }
      />
      {data.areas.length > 0 && (
        <div className="mb-4 flex flex-wrap gap-2">
          {data.areas.map((a) => (
            <span key={a.id} className="inline-flex items-center gap-2 rounded-full bg-white px-3 py-1 text-sm shadow-sm">
              {a.name}
              <button
                className="text-xs text-red-600"
                onClick={async () => {
                  if (!confirm(`Delete area ${a.name}? Its tables stay.`)) return;
                  await api(`/branches/${branchId}/areas/${a.id}`, { method: 'DELETE' });
                  void reload();
                }}
              >
                ✕
              </button>
            </span>
          ))}
        </div>
      )}
      {data.tables.length === 0 ? (
        <Empty title="No tables yet">Add tables one by one, or create T1–T20 in one go.</Empty>
      ) : (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
          {data.tables.map((t) => (
            <Card key={t.id} className="!p-4">
              <div className="flex items-start justify-between">
                <div>
                  <div className="text-xl font-bold">{t.label}</div>
                  <div className="text-xs text-ink-600">
                    {t.seats} seats{t.diningAreaId ? ` · ${areaName.get(t.diningAreaId)}` : ''}
                  </div>
                </div>
                {!t.isActive ? <Badge color="red">Off</Badge> : <StatusBadge status={t.activeOrder ? 'OCCUPIED' : t.status} />}
              </div>
              <div className="mt-3 flex gap-1">
                <Button size="sm" variant="secondary" onClick={() => setQr(t)}>
                  QR
                </Button>
                <Button size="sm" variant="ghost" onClick={() => setEditing(t)}>
                  Edit
                </Button>
              </div>
            </Card>
          ))}
        </div>
      )}

      {modal === 'bulk' && <BulkModal areas={data.areas} onClose={() => setModal(null)} onDone={() => (setModal(null), void reload())} />}
      {modal === 'area' && <AreaModal onClose={() => setModal(null)} onDone={() => (setModal(null), void reload())} />}
      {modal === 'print' && <PrintSheet tables={data.tables.filter((t) => t.isActive)} onClose={() => setModal(null)} />}
      {editing && (
        <TableModal
          table={editing}
          areas={data.areas}
          onClose={() => setEditing(null)}
          onDone={(msg) => {
            setEditing(null);
            toast(msg);
            void reload();
          }}
        />
      )}
      {qr && (
        <QrModal
          table={qr}
          onClose={() => setQr(null)}
          onRotated={(t) => {
            setQr(t);
            toast('New QR created. Print and replace the old one.');
            void reload();
          }}
        />
      )}
    </>
  );
}

function TableModal({ table, areas, onClose, onDone }: { table: Table; areas: Area[]; onClose: () => void; onDone: (msg: string) => void }) {
  const { branchId } = useSession();
  const [f, setF] = useState({ label: table.label, seats: String(table.seats), diningAreaId: table.diningAreaId ?? '', status: table.status, isActive: table.isActive });
  const { busy, error, run } = useAction();
  const save = async () => {
    const body: Record<string, unknown> = { label: f.label.trim(), seats: Number(f.seats), diningAreaId: f.diningAreaId || null };
    if (table.id) Object.assign(body, { status: f.status, isActive: f.isActive });
    const ok = await run(() =>
      table.id ? api(`/branches/${branchId}/tables/${table.id}`, { method: 'PATCH', body }) : api(`/branches/${branchId}/tables`, { method: 'POST', body }),
    );
    if (ok !== undefined) onDone('Table saved');
  };
  return (
    <Modal open onClose={onClose} title={table.id ? `Table ${table.label}` : 'New table'}>
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <Field label="Label">
            <Input value={f.label} onChange={(e) => setF({ ...f, label: e.target.value })} placeholder="T1" />
          </Field>
          <Field label="Seats">
            <Input type="number" min={1} value={f.seats} onChange={(e) => setF({ ...f, seats: e.target.value })} />
          </Field>
        </div>
        <Field label="Area">
          <Select value={f.diningAreaId} onChange={(e) => setF({ ...f, diningAreaId: e.target.value })}>
            <option value="">None</option>
            {areas.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </Select>
        </Field>
        {table.id && (
          <>
            <Field label="Status">
              <Select value={f.status} onChange={(e) => setF({ ...f, status: e.target.value as Table['status'] })}>
                <option value="FREE">Free</option>
                <option value="RESERVED">Reserved</option>
                <option value="OUT_OF_SERVICE">Out of service</option>
                <option value="OCCUPIED">Occupied</option>
              </Select>
            </Field>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} /> Table in use
            </label>
          </>
        )}
        <ErrorNote>{error}</ErrorNote>
        <div className="flex gap-2">
          {table.id && (
            <Button
              variant="ghost"
              className="text-red-600"
              onClick={async () => {
                if (!confirm(`Delete table ${table.label}?`)) return;
                const ok = await run(() => api(`/branches/${branchId}/tables/${table.id}`, { method: 'DELETE' }).then(() => true));
                if (ok) onDone('Table deleted');
              }}
            >
              Delete
            </Button>
          )}
          <Button className="flex-1" loading={busy} disabled={!f.label.trim()} onClick={() => void save()}>
            Save
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function BulkModal({ areas, onClose, onDone }: { areas: Area[]; onClose: () => void; onDone: () => void }) {
  const { branchId } = useSession();
  const toast = useToast();
  const [f, setF] = useState({ prefix: 'T', from: '1', to: '10', seats: '4', diningAreaId: '' });
  const { busy, error, run } = useAction();
  return (
    <Modal open onClose={onClose} title="Create many tables">
      <div className="space-y-4">
        <div className="grid grid-cols-3 gap-3">
          <Field label="Prefix">
            <Input value={f.prefix} onChange={(e) => setF({ ...f, prefix: e.target.value })} />
          </Field>
          <Field label="From">
            <Input type="number" min={1} value={f.from} onChange={(e) => setF({ ...f, from: e.target.value })} />
          </Field>
          <Field label="To">
            <Input type="number" min={1} value={f.to} onChange={(e) => setF({ ...f, to: e.target.value })} />
          </Field>
        </div>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Seats each">
            <Input type="number" min={1} value={f.seats} onChange={(e) => setF({ ...f, seats: e.target.value })} />
          </Field>
          <Field label="Area">
            <Select value={f.diningAreaId} onChange={(e) => setF({ ...f, diningAreaId: e.target.value })}>
              <option value="">None</option>
              {areas.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name}
                </option>
              ))}
            </Select>
          </Field>
        </div>
        <p className="text-sm text-ink-600">
          Creates {f.prefix}
          {f.from} to {f.prefix}
          {f.to}. Existing labels are skipped.
        </p>
        <ErrorNote>{error}</ErrorNote>
        <Button
          className="w-full"
          loading={busy}
          onClick={async () => {
            const r = await run(() =>
              api<{ created: number }>(`/branches/${branchId}/tables/bulk`, {
                method: 'POST',
                body: { prefix: f.prefix.trim(), from: Number(f.from), to: Number(f.to), seats: Number(f.seats), diningAreaId: f.diningAreaId || undefined },
              }),
            );
            if (r) {
              toast(`${r.created} tables created`);
              onDone();
            }
          }}
        >
          Create
        </Button>
      </div>
    </Modal>
  );
}

function AreaModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const { branchId } = useSession();
  const [name, setName] = useState('');
  const { busy, error, run } = useAction();
  return (
    <Modal open onClose={onClose} title="New area">
      <div className="space-y-4">
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="Ground floor, Rooftop, Family hall" />
        </Field>
        <ErrorNote>{error}</ErrorNote>
        <Button
          className="w-full"
          loading={busy}
          disabled={!name.trim()}
          onClick={async () => {
            const ok = await run(() => api(`/branches/${branchId}/areas`, { method: 'POST', body: { name: name.trim() } }));
            if (ok !== undefined) onDone();
          }}
        >
          Save
        </Button>
      </div>
    </Modal>
  );
}

function useQr(text: string) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    QRCode.toDataURL(text, { width: 480, margin: 1, errorCorrectionLevel: 'M' })
      .then(setSrc)
      .catch(() => setSrc(''));
  }, [text]);
  return src;
}

function QrModal({ table, onClose, onRotated }: { table: Table; onClose: () => void; onRotated: (t: Table) => void }) {
  const { branchId } = useSession();
  const url = tableUrl(table.qrToken);
  const src = useQr(url);
  const { busy, run } = useAction();
  return (
    <Modal open onClose={onClose} title={`Table ${table.label} QR`}>
      <div className="space-y-4 text-center">
        {src && <img src={src} alt={`QR code for table ${table.label}`} className="mx-auto w-64 rounded-2xl border border-slate-200" />}
        <p className="break-all text-xs text-ink-600">{url}</p>
        <div className="flex justify-center gap-2">
          <a href={src} download={`table-${table.label}.png`} className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium">
            Download
          </a>
          <a href={url} target="_blank" rel="noreferrer" className="rounded-xl border border-slate-200 px-4 py-2 text-sm font-medium">
            Open menu
          </a>
          <Button
            variant="danger"
            loading={busy}
            onClick={async () => {
              if (!confirm('Make a new QR? The old printed code will stop working.')) return;
              const t = await run(() => api<Table>(`/branches/${branchId}/tables/${table.id}/rotate-qr`, { method: 'POST' }));
              if (t) onRotated({ ...table, qrToken: t.qrToken });
            }}
          >
            New QR
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function PrintCard({ table, restaurant }: { table: Table; restaurant: string }) {
  const src = useQr(tableUrl(table.qrToken));
  return (
    <div className="flex break-inside-avoid flex-col items-center rounded-2xl border-2 border-dashed border-slate-300 p-4 text-center">
      <div className="text-sm font-semibold">{restaurant}</div>
      {src && <img src={src} alt="" className="my-2 w-40" />}
      <div className="text-2xl font-extrabold">Table {table.label}</div>
      <div className="text-xs text-slate-600">Scan to see the menu & order</div>
    </div>
  );
}

function PrintSheet({ tables, onClose }: { tables: Table[]; onClose: () => void }) {
  const { user } = useSession();
  return (
    <div className="fixed inset-0 z-50 overflow-y-auto bg-white p-6">
      <div className="no-print mb-4 flex gap-2">
        <Button onClick={() => window.print()}>Print</Button>
        <Button variant="secondary" onClick={onClose}>
          Close
        </Button>
      </div>
      <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
        {tables.map((t) => (
          <PrintCard key={t.id} table={t} restaurant={user?.organization?.name ?? ''} />
        ))}
      </div>
    </div>
  );
}

export default function TablesPage() {
  return (
    <NeedsBranch>
      <Tables />
    </NeedsBranch>
  );
}
