'use client';

import { useState } from 'react';
import { NeedsBranch } from '../../../components/AppShell';
import { Badge, Button, Card, Empty, ErrorNote, Field, Input, Loading, Modal, PageHeader, Select, Table, Tabs, Td, useToast } from '../../../components/ui';
import { api } from '../../../lib/api';
import { dateTime, label, pkr, todayPk } from '../../../lib/format';
import { useAction, useApi } from '../../../lib/hooks';
import { useSession } from '../../../lib/session';

interface StockRow {
  ingredientId: string;
  name: string;
  unit: string;
  quantity: number;
  lowStockLevel: number;
  low: boolean;
}
interface Ingredient {
  id: string;
  name: string;
  unit: string;
  isActive: boolean;
}
interface Movement {
  id: string;
  type: string;
  quantity: number;
  unitCost: number | null;
  totalCost: number | null;
  note: string | null;
  orderId: string | null;
  createdAt: string;
  ingredient: { name: string; unit: string };
}

const fmtQty = (n: number) => (Math.round(n * 1000) / 1000).toLocaleString('en-PK', { maximumFractionDigits: 3 });

function Inventory() {
  const { branchId, branch } = useSession();
  const toast = useToast();
  const [tab, setTab] = useState<'stock' | 'history' | 'ingredients'>('stock');
  const { data, reload } = useApi<{ items: StockRow[]; lowCount: number }>(`/branches/${branchId}/stock`);
  const { data: ingredients, reload: reloadIngredients } = useApi<Ingredient[]>('/inventory/ingredients');
  const [move, setMove] = useState<{ type: 'PURCHASE' | 'WASTE' | 'ADJUSTMENT'; ingredientId?: string } | null>(null);
  const [counting, setCounting] = useState(false);
  const [low, setLow] = useState<StockRow | null>(null);
  const [newIng, setNewIng] = useState(false);

  if (!data || !ingredients) return <Loading />;
  const done = (msg: string) => {
    toast(msg);
    void reload();
    void reloadIngredients();
  };

  return (
    <>
      <PageHeader
        title="Inventory"
        subtitle={`${branch?.name} · stock goes down automatically when orders with recipes are paid`}
        actions={
          <>
            <Button onClick={() => setMove({ type: 'PURCHASE' })} disabled={!ingredients.length}>
              + Purchase
            </Button>
            <Button variant="secondary" onClick={() => setMove({ type: 'WASTE' })} disabled={!ingredients.length}>
              Waste
            </Button>
            <Button variant="secondary" onClick={() => setCounting(true)} disabled={!data.items.length}>
              Stock count
            </Button>
          </>
        }
      />
      <div className="mb-4 flex items-center gap-3">
        <Tabs
          value={tab}
          onChange={setTab}
          tabs={[
            { value: 'stock', label: <>Stock {data.lowCount > 0 && <Badge color="red">{data.lowCount} low</Badge>}</> },
            { value: 'history', label: 'History' },
            { value: 'ingredients', label: 'Ingredients' },
          ]}
        />
      </div>

      {tab === 'stock' &&
        (data.items.length === 0 ? (
          <Empty title="No ingredients yet">Add ingredients (e.g. Chicken in KG, Oil in L), set recipes on menu items, then record purchases.</Empty>
        ) : (
          <Table head={['Ingredient', 'In stock', 'Alert below', '', '']}>
            {data.items.map((s) => (
              <tr key={s.ingredientId} className={s.low ? 'bg-red-50/60' : ''}>
                <Td className="font-medium">{s.name}</Td>
                <Td className={`tabular-nums ${s.quantity < 0 ? 'text-red-600' : ''}`}>
                  {fmtQty(s.quantity)} {s.unit}
                </Td>
                <Td className="tabular-nums text-ink-600">{s.lowStockLevel ? `${fmtQty(s.lowStockLevel)} ${s.unit}` : '—'}</Td>
                <Td>{s.low && <Badge color="red">Low</Badge>}</Td>
                <Td className="text-right">
                  <Button size="sm" variant="ghost" onClick={() => setLow(s)}>
                    Alert
                  </Button>
                  <Button size="sm" variant="secondary" onClick={() => setMove({ type: 'PURCHASE', ingredientId: s.ingredientId })}>
                    + Buy
                  </Button>
                </Td>
              </tr>
            ))}
          </Table>
        ))}

      {tab === 'history' && <History branchId={branchId!} />}

      {tab === 'ingredients' && (
        <Card
          title="Ingredients (all branches)"
          actions={
            <Button size="sm" onClick={() => setNewIng(true)}>
              + Ingredient
            </Button>
          }
        >
          {ingredients.length === 0 ? (
            <p className="text-sm text-ink-600">None yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {ingredients.map((i) => (
                <li key={i.id} className="flex items-center justify-between py-2">
                  <span className={i.isActive ? '' : 'text-ink-600 line-through'}>
                    {i.name} <span className="text-xs text-ink-600">({i.unit})</span>
                  </span>
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={async () => {
                      await api(`/inventory/ingredients/${i.id}`, { method: 'PATCH', body: { isActive: !i.isActive } });
                      done(i.isActive ? 'Ingredient hidden' : 'Ingredient active');
                    }}
                  >
                    {i.isActive ? 'Hide' : 'Show'}
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      )}

      {move && <MoveModal branchId={branchId!} initial={move} ingredients={ingredients.filter((i) => i.isActive)} onClose={() => setMove(null)} onDone={(m) => (setMove(null), done(m))} />}
      {counting && <CountModal branchId={branchId!} rows={data.items} onClose={() => setCounting(false)} onDone={(m) => (setCounting(false), done(m))} />}
      {low && <LowModal branchId={branchId!} row={low} onClose={() => setLow(null)} onDone={() => (setLow(null), done('Alert level saved'))} />}
      {newIng && <IngredientModal onClose={() => setNewIng(false)} onDone={() => (setNewIng(false), done('Ingredient added'))} />}
    </>
  );
}

function History({ branchId }: { branchId: string }) {
  const [from, setFrom] = useState(todayPk());
  const [to, setTo] = useState(todayPk());
  const { data } = useApi<Movement[]>(`/branches/${branchId}/stock/movements?from=${from}&to=${to}`);
  return (
    <div className="space-y-3">
      <div className="flex gap-2">
        <Input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className="w-44" />
        <Input type="date" value={to} onChange={(e) => setTo(e.target.value)} className="w-44" />
      </div>
      {!data ? (
        <Loading />
      ) : data.length === 0 ? (
        <p className="text-sm text-ink-600">No stock movements in this period.</p>
      ) : (
        <Table head={['When', 'Ingredient', 'Type', 'Qty', 'Cost', 'Note']}>
          {data.map((m) => (
            <tr key={m.id}>
              <Td>{dateTime(m.createdAt)}</Td>
              <Td>{m.ingredient.name}</Td>
              <Td>
                <Badge color={m.type === 'PURCHASE' ? 'green' : m.type === 'SALE' ? 'blue' : m.type === 'WASTE' ? 'red' : 'gray'}>{label(m.type)}</Badge>
              </Td>
              <Td className={`tabular-nums ${m.quantity < 0 ? 'text-red-600' : 'text-emerald-700'}`}>
                {m.quantity > 0 ? '+' : ''}
                {fmtQty(m.quantity)} {m.ingredient.unit}
              </Td>
              <Td className="tabular-nums">{m.totalCost ? pkr(m.totalCost) : ''}</Td>
              <Td className="text-ink-600">{m.note ?? (m.orderId ? 'Order sale' : '')}</Td>
            </tr>
          ))}
        </Table>
      )}
    </div>
  );
}

function MoveModal({
  branchId,
  initial,
  ingredients,
  onClose,
  onDone,
}: {
  branchId: string;
  initial: { type: 'PURCHASE' | 'WASTE' | 'ADJUSTMENT'; ingredientId?: string };
  ingredients: Ingredient[];
  onClose: () => void;
  onDone: (msg: string) => void;
}) {
  const [f, setF] = useState({ ingredientId: initial.ingredientId ?? ingredients[0]?.id ?? '', quantity: '', unitCost: '', note: '', recordExpense: true });
  const { busy, error, run } = useAction();
  const unit = ingredients.find((i) => i.id === f.ingredientId)?.unit ?? '';
  const isPurchase = initial.type === 'PURCHASE';
  const total = Number(f.quantity) * Number(f.unitCost);
  return (
    <Modal open onClose={onClose} title={isPurchase ? 'Record purchase' : 'Record waste'}>
      <div className="space-y-4">
        <Field label="Ingredient">
          <Select value={f.ingredientId} onChange={(e) => setF({ ...f, ingredientId: e.target.value })}>
            {ingredients.map((i) => (
              <option key={i.id} value={i.id}>
                {i.name} ({i.unit})
              </option>
            ))}
          </Select>
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label={`Quantity (${unit})`}>
            <Input type="number" min={0} step="0.001" value={f.quantity} onChange={(e) => setF({ ...f, quantity: e.target.value })} />
          </Field>
          {isPurchase && (
            <Field label={`Price per ${unit} (Rs)`}>
              <Input type="number" min={0} step="0.01" value={f.unitCost} onChange={(e) => setF({ ...f, unitCost: e.target.value })} />
            </Field>
          )}
        </div>
        <Field label={isPurchase ? 'Supplier / note' : 'Reason'}>
          <Input value={f.note} onChange={(e) => setF({ ...f, note: e.target.value })} />
        </Field>
        {isPurchase && Number(f.unitCost) > 0 && (
          <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" checked={f.recordExpense} onChange={(e) => setF({ ...f, recordExpense: e.target.checked })} />
            Also add {total > 0 ? pkr(Math.round(total * 100)) : ''} to expenses (Ingredients)
          </label>
        )}
        <ErrorNote>{error}</ErrorNote>
        <Button
          className="w-full"
          loading={busy}
          disabled={!f.ingredientId || !(Number(f.quantity) > 0)}
          onClick={async () => {
            const body: Record<string, unknown> = { ingredientId: f.ingredientId, type: initial.type, quantity: Number(f.quantity), note: f.note.trim() || undefined };
            if (isPurchase && Number(f.unitCost) > 0) Object.assign(body, { unitCost: Number(f.unitCost), recordExpense: f.recordExpense });
            const ok = await run(() => api(`/branches/${branchId}/stock/movements`, { method: 'POST', body }));
            if (ok !== undefined) onDone(isPurchase ? 'Purchase recorded' : 'Waste recorded');
          }}
        >
          Save
        </Button>
      </div>
    </Modal>
  );
}

function CountModal({ branchId, rows, onClose, onDone }: { branchId: string; rows: StockRow[]; onClose: () => void; onDone: (msg: string) => void }) {
  const [counts, setCounts] = useState<Record<string, string>>({});
  const { busy, error, run } = useAction();
  return (
    <Modal open onClose={onClose} title="Physical stock count" wide>
      <div className="space-y-3">
        <p className="text-sm text-ink-600">Enter what you actually counted. Leave blank to skip. The difference is saved as an adjustment.</p>
        <div className="max-h-[50vh] space-y-2 overflow-y-auto">
          {rows.map((r) => (
            <div key={r.ingredientId} className="flex items-center gap-3">
              <span className="flex-1">{r.name}</span>
              <span className="w-28 text-right text-sm text-ink-600">
                system {fmtQty(r.quantity)} {r.unit}
              </span>
              <Input className="w-28" type="number" min={0} step="0.001" value={counts[r.ingredientId] ?? ''} onChange={(e) => setCounts({ ...counts, [r.ingredientId]: e.target.value })} />
            </div>
          ))}
        </div>
        <ErrorNote>{error}</ErrorNote>
        <Button
          className="w-full"
          loading={busy}
          disabled={!Object.values(counts).some((v) => v !== '')}
          onClick={async () => {
            const list = Object.entries(counts)
              .filter(([, v]) => v !== '')
              .map(([ingredientId, v]) => ({ ingredientId, quantity: Number(v) }));
            const r = await run(() => api<{ adjusted: number }>(`/branches/${branchId}/stock/count`, { method: 'POST', body: { counts: list } }));
            if (r) onDone(`${r.adjusted} item(s) adjusted`);
          }}
        >
          Save count
        </Button>
      </div>
    </Modal>
  );
}

function LowModal({ branchId, row, onClose, onDone }: { branchId: string; row: StockRow; onClose: () => void; onDone: () => void }) {
  const [v, setV] = useState(String(row.lowStockLevel || ''));
  const { busy, error, run } = useAction();
  return (
    <Modal open onClose={onClose} title={`Low-stock alert · ${row.name}`}>
      <div className="space-y-4">
        <Field label={`Warn when stock is at or below (${row.unit})`}>
          <Input type="number" min={0} step="0.001" value={v} onChange={(e) => setV(e.target.value)} />
        </Field>
        <ErrorNote>{error}</ErrorNote>
        <Button
          className="w-full"
          loading={busy}
          onClick={async () => {
            const ok = await run(() => api(`/branches/${branchId}/stock/${row.ingredientId}`, { method: 'PUT', body: { lowStockLevel: Number(v || 0) } }));
            if (ok !== undefined) onDone();
          }}
        >
          Save
        </Button>
      </div>
    </Modal>
  );
}

function IngredientModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [name, setName] = useState('');
  const [unit, setUnit] = useState('KG');
  const { busy, error, run } = useAction();
  return (
    <Modal open onClose={onClose} title="New ingredient">
      <div className="space-y-4">
        <Field label="Name">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Chicken" />
        </Field>
        <Field label="Unit">
          <Select value={unit} onChange={(e) => setUnit(e.target.value)}>
            <option value="KG">Kilogram (KG)</option>
            <option value="G">Gram (G)</option>
            <option value="L">Litre (L)</option>
            <option value="ML">Millilitre (ML)</option>
            <option value="PCS">Pieces (PCS)</option>
          </Select>
        </Field>
        <ErrorNote>{error}</ErrorNote>
        <Button
          className="w-full"
          loading={busy}
          disabled={!name.trim()}
          onClick={async () => {
            const ok = await run(() => api('/inventory/ingredients', { method: 'POST', body: { name: name.trim(), unit } }));
            if (ok !== undefined) onDone();
          }}
        >
          Add
        </Button>
      </div>
    </Modal>
  );
}

export default function InventoryPage() {
  return (
    <NeedsBranch>
      <Inventory />
    </NeedsBranch>
  );
}
