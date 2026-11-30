'use client';

import { useState } from 'react';
import { Badge, Button, Card, Empty, ErrorNote, Field, Input, Loading, Modal, PageHeader, Select, Tabs, Textarea, useToast } from '../../../components/ui';
import { api } from '../../../lib/api';
import { pkr, toRupees } from '../../../lib/format';
import { useAction, useApi } from '../../../lib/hooks';
import { useSession } from '../../../lib/session';
import type { MenuCategory as BranchCategory } from '../../../lib/types';

interface FullItem {
  id: string;
  categoryId: string;
  name: string;
  description: string | null;
  imageUrl: string | null;
  basePrice: number;
  isActive: boolean;
  sortOrder: number;
  modifierGroupIds: string[];
}
interface FullCategory {
  id: string;
  name: string;
  sortOrder: number;
  isActive: boolean;
  items: FullItem[];
}
interface Group {
  id: string;
  name: string;
  minSelect: number;
  maxSelect: number;
  options: { id: string; name: string; priceDelta: number; isActive: boolean }[];
}

export default function MenuPage() {
  const { user, branchId, branch, can } = useSession();
  const isOwner = user?.role === 'OWNER';
  const [tab, setTab] = useState<'menu' | 'options' | 'branch'>(isOwner ? 'menu' : 'branch');
  return (
    <>
      <PageHeader
        title="Menu"
        subtitle={isOwner ? 'One menu for all branches. Each branch can hide items or set its own price.' : 'Set what your branch sells and its prices.'}
        actions={
          <Tabs
            value={tab}
            onChange={setTab}
            tabs={[
              ...(isOwner ? [{ value: 'menu' as const, label: 'Items' }, { value: 'options' as const, label: 'Add-ons & sizes' }] : []),
              ...(branchId ? [{ value: 'branch' as const, label: `${branch?.code ?? 'Branch'} prices` }] : []),
            ]}
          />
        }
      />
      {tab === 'menu' && isOwner && <MenuEditor canRecipe={can('inventory.manage')} />}
      {tab === 'options' && isOwner && <GroupsEditor />}
      {tab === 'branch' && branchId && <BranchMenu branchId={branchId} />}
    </>
  );
}

function MenuEditor({ canRecipe }: { canRecipe: boolean }) {
  const toast = useToast();
  const { data, reload } = useApi<{ categories: FullCategory[]; modifierGroups: Group[] }>('/menu');
  const [editing, setEditing] = useState<Partial<FullItem> | null>(null);
  const [cat, setCat] = useState<{ id?: string; name: string } | null>(null);
  const [recipeFor, setRecipeFor] = useState<FullItem | null>(null);
  const { busy, error, run } = useAction();
  if (!data) return <Loading />;

  const saveCat = async () => {
    if (!cat) return;
    const ok = await run(() =>
      cat.id ? api(`/menu/categories/${cat.id}`, { method: 'PATCH', body: { name: cat.name } }) : api('/menu/categories', { method: 'POST', body: { name: cat.name } }),
    );
    if (ok !== undefined) {
      setCat(null);
      void reload();
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap gap-2">
        <Button onClick={() => setCat({ name: '' })}>+ Category</Button>
        <Button variant="secondary" disabled={!data.categories.length} onClick={() => setEditing({ categoryId: data.categories[0]?.id, isActive: true, modifierGroupIds: [] })}>
          + Menu item
        </Button>
      </div>
      {data.categories.length === 0 && <Empty title="Start with a category">e.g. Starters, BBQ, Karahi, Drinks</Empty>}
      {data.categories.map((c) => (
        <Card
          key={c.id}
          title={
            <span className="flex items-center gap-2">
              {c.name} {!c.isActive && <Badge color="red">Hidden</Badge>}
            </span>
          }
          actions={
            <>
              <Button size="sm" variant="ghost" onClick={() => setCat({ id: c.id, name: c.name })}>
                Rename
              </Button>
              <Button
                size="sm"
                variant="ghost"
                onClick={async () => {
                  await api(`/menu/categories/${c.id}`, { method: 'PATCH', body: { isActive: !c.isActive } });
                  void reload();
                }}
              >
                {c.isActive ? 'Hide' : 'Show'}
              </Button>
              {c.items.length === 0 && (
                <Button
                  size="sm"
                  variant="ghost"
                  className="text-red-600"
                  onClick={async () => {
                    await api(`/menu/categories/${c.id}`, { method: 'DELETE' });
                    void reload();
                  }}
                >
                  Delete
                </Button>
              )}
              <Button size="sm" variant="secondary" onClick={() => setEditing({ categoryId: c.id, isActive: true, modifierGroupIds: [] })}>
                + Item
              </Button>
            </>
          }
        >
          {c.items.length === 0 ? (
            <p className="text-sm text-ink-600">No items yet.</p>
          ) : (
            <ul className="divide-y divide-slate-100">
              {c.items.map((i) => (
                <li key={i.id} className="flex items-center gap-3 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="font-medium">
                      {i.name} {!i.isActive && <Badge color="red">Hidden</Badge>}
                    </div>
                    <div className="text-xs text-ink-600">
                      {i.description ?? ''}
                      {i.modifierGroupIds.length > 0 && ` · ${i.modifierGroupIds.map((g) => data.modifierGroups.find((x) => x.id === g)?.name).filter(Boolean).join(', ')}`}
                    </div>
                  </div>
                  <span className="font-semibold tabular-nums">{pkr(i.basePrice)}</span>
                  {canRecipe && (
                    <Button size="sm" variant="ghost" onClick={() => setRecipeFor(i)}>
                      Recipe
                    </Button>
                  )}
                  <Button size="sm" variant="secondary" onClick={() => setEditing(i)}>
                    Edit
                  </Button>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ))}

      {cat && (
        <Modal open onClose={() => setCat(null)} title={cat.id ? 'Rename category' : 'New category'}>
          <div className="space-y-4">
            <Field label="Name">
              <Input autoFocus value={cat.name} onChange={(e) => setCat({ ...cat, name: e.target.value })} />
            </Field>
            <ErrorNote>{error}</ErrorNote>
            <Button className="w-full" loading={busy} disabled={!cat.name.trim()} onClick={() => void saveCat()}>
              Save
            </Button>
          </div>
        </Modal>
      )}
      {editing && (
        <ItemModal
          item={editing}
          categories={data.categories}
          groups={data.modifierGroups}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            toast('Menu saved');
            void reload();
          }}
        />
      )}
      {recipeFor && <RecipeModal item={recipeFor} onClose={() => setRecipeFor(null)} />}
    </div>
  );
}

function ItemModal({ item, categories, groups, onClose, onSaved }: { item: Partial<FullItem>; categories: FullCategory[]; groups: Group[]; onClose: () => void; onSaved: () => void }) {
  const [f, setF] = useState({
    name: item.name ?? '',
    categoryId: item.categoryId ?? categories[0]?.id ?? '',
    price: item.basePrice !== undefined ? String(toRupees(item.basePrice)) : '',
    description: item.description ?? '',
    imageUrl: item.imageUrl ?? '',
    isActive: item.isActive ?? true,
    modifierGroupIds: item.modifierGroupIds ?? [],
  });
  const { busy, error, run } = useAction();
  const save = async () => {
    const body = {
      name: f.name.trim(),
      categoryId: f.categoryId,
      price: Number(f.price),
      description: f.description.trim() || undefined,
      imageUrl: f.imageUrl.trim() || undefined,
      isActive: f.isActive,
      modifierGroupIds: f.modifierGroupIds,
    };
    const ok = await run(() => (item.id ? api(`/menu/items/${item.id}`, { method: 'PATCH', body }) : api('/menu/items', { method: 'POST', body })));
    if (ok !== undefined) onSaved();
  };
  const remove = async () => {
    if (!item.id || !confirm('Delete this item? Past orders keep their copy.')) return;
    const ok = await run(() => api(`/menu/items/${item.id}`, { method: 'DELETE' }).then(() => true));
    if (ok) onSaved();
  };
  return (
    <Modal open onClose={onClose} title={item.id ? 'Edit item' : 'New menu item'}>
      <div className="space-y-4">
        <Field label="Name">
          <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Category">
            <Select value={f.categoryId} onChange={(e) => setF({ ...f, categoryId: e.target.value })}>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Price (Rs)">
            <Input type="number" min={0} step="0.01" value={f.price} onChange={(e) => setF({ ...f, price: e.target.value })} />
          </Field>
        </div>
        <Field label="Description (optional)">
          <Textarea value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} />
        </Field>
        <Field label="Photo URL (optional)">
          <Input value={f.imageUrl} onChange={(e) => setF({ ...f, imageUrl: e.target.value })} placeholder="https://…" />
        </Field>
        {groups.length > 0 && (
          <Field label="Add-ons & sizes">
            <div className="flex flex-wrap gap-2">
              {groups.map((g) => {
                const on = f.modifierGroupIds.includes(g.id);
                return (
                  <button
                    key={g.id}
                    type="button"
                    onClick={() => setF({ ...f, modifierGroupIds: on ? f.modifierGroupIds.filter((x) => x !== g.id) : [...f.modifierGroupIds, g.id] })}
                    className={`rounded-full border px-3 py-1 text-sm ${on ? 'border-brand-500 bg-brand-50 text-brand-700' : 'border-slate-200'}`}
                  >
                    {g.name}
                  </button>
                );
              })}
            </div>
          </Field>
        )}
        <label className="flex items-center gap-2 text-sm">
          <input type="checkbox" checked={f.isActive} onChange={(e) => setF({ ...f, isActive: e.target.checked })} /> Show on menu
        </label>
        <ErrorNote>{error}</ErrorNote>
        <div className="flex gap-2">
          {item.id && (
            <Button variant="ghost" className="text-red-600" onClick={() => void remove()}>
              Delete
            </Button>
          )}
          <Button className="flex-1" loading={busy} disabled={!f.name.trim() || f.price === '' || !f.categoryId} onClick={() => void save()}>
            Save
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function GroupsEditor() {
  const { data, reload } = useApi<{ modifierGroups: Group[] }>('/menu');
  const [editing, setEditing] = useState<Group | null>(null);
  const [creating, setCreating] = useState(false);
  if (!data) return <Loading />;
  return (
    <div className="space-y-4">
      <Button onClick={() => setCreating(true)}>+ Add-on group</Button>
      {data.modifierGroups.length === 0 && <Empty title="No add-ons yet">Create groups like “Size” (choose 1) or “Extra toppings” (choose up to 3), then attach them to items.</Empty>}
      <div className="grid gap-4 md:grid-cols-2">
        {data.modifierGroups.map((g) => (
          <Card
            key={g.id}
            title={g.name}
            actions={
              <Button size="sm" variant="secondary" onClick={() => setEditing(g)}>
                Edit
              </Button>
            }
          >
            <p className="mb-2 text-xs text-ink-600">{g.minSelect === g.maxSelect ? `Customer picks exactly ${g.minSelect}` : `Customer picks ${g.minSelect}–${g.maxSelect}`}</p>
            <ul className="space-y-1 text-sm">
              {g.options.map((o) => (
                <li key={o.id} className={`flex justify-between ${o.isActive ? '' : 'text-ink-600 line-through'}`}>
                  <span>{o.name}</span>
                  <span className="tabular-nums">{o.priceDelta ? `+${pkr(o.priceDelta)}` : 'free'}</span>
                </li>
              ))}
            </ul>
          </Card>
        ))}
      </div>
      {(creating || editing) && (
        <GroupModal
          group={editing}
          onClose={() => {
            setCreating(false);
            setEditing(null);
          }}
          onSaved={() => {
            setCreating(false);
            setEditing(null);
            void reload();
          }}
        />
      )}
    </div>
  );
}

function GroupModal({ group, onClose, onSaved }: { group: Group | null; onClose: () => void; onSaved: () => void }) {
  const [name, setName] = useState(group?.name ?? '');
  const [min, setMin] = useState(String(group?.minSelect ?? 1));
  const [max, setMax] = useState(String(group?.maxSelect ?? 1));
  const [options, setOptions] = useState<{ id?: string; name: string; price: string; isActive: boolean }[]>(
    group?.options.map((o) => ({ id: o.id, name: o.name, price: String(toRupees(o.priceDelta)), isActive: o.isActive })) ?? [
      { name: '', price: '0', isActive: true },
    ],
  );
  const { busy, error, run } = useAction();
  const save = async () => {
    const opts = options.filter((o) => o.name.trim());
    const ok = await run(async () => {
      if (!group) {
        return api('/menu/modifier-groups', {
          method: 'POST',
          body: { name: name.trim(), minSelect: Number(min), maxSelect: Number(max), options: opts.map((o) => ({ name: o.name.trim(), priceDelta: Number(o.price || 0), isActive: o.isActive })) },
        });
      }
      await api(`/menu/modifier-groups/${group.id}`, { method: 'PATCH', body: { name: name.trim(), minSelect: Number(min), maxSelect: Number(max) } });
      for (const o of opts) {
        const body = { name: o.name.trim(), priceDelta: Number(o.price || 0), isActive: o.isActive };
        if (o.id) await api(`/menu/modifier-options/${o.id}`, { method: 'PATCH', body });
        else await api(`/menu/modifier-groups/${group.id}/options`, { method: 'POST', body });
      }
      return true;
    });
    if (ok !== undefined) onSaved();
  };
  return (
    <Modal open onClose={onClose} title={group ? 'Edit add-on group' : 'New add-on group'}>
      <div className="space-y-4">
        <Field label="Group name">
          <Input value={name} onChange={(e) => setName(e.target.value)} placeholder="e.g. Size, Extra toppings, Spice level" />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Minimum picks" hint="0 = optional">
            <Input type="number" min={0} value={min} onChange={(e) => setMin(e.target.value)} />
          </Field>
          <Field label="Maximum picks">
            <Input type="number" min={1} value={max} onChange={(e) => setMax(e.target.value)} />
          </Field>
        </div>
        <div>
          <div className="mb-1 text-sm font-medium">Options</div>
          <div className="space-y-2">
            {options.map((o, idx) => (
              <div key={idx} className="flex items-center gap-2">
                <Input value={o.name} placeholder="Option" onChange={(e) => setOptions(options.map((x, i) => (i === idx ? { ...x, name: e.target.value } : x)))} />
                <Input className="w-28" type="number" min={0} step="0.01" value={o.price} onChange={(e) => setOptions(options.map((x, i) => (i === idx ? { ...x, price: e.target.value } : x)))} />
                {o.id && (
                  <label className="flex items-center gap-1 text-xs">
                    <input type="checkbox" checked={o.isActive} onChange={(e) => setOptions(options.map((x, i) => (i === idx ? { ...x, isActive: e.target.checked } : x)))} />
                    on
                  </label>
                )}
              </div>
            ))}
          </div>
          <button className="mt-2 text-sm font-medium text-brand-600" onClick={() => setOptions([...options, { name: '', price: '0', isActive: true }])}>
            + Option
          </button>
          <p className="mt-1 text-xs text-ink-600">Second box = extra price in Rs (0 for free).</p>
        </div>
        <ErrorNote>{error}</ErrorNote>
        <div className="flex gap-2">
          {group && (
            <Button
              variant="ghost"
              className="text-red-600"
              onClick={async () => {
                if (!confirm('Delete this group? It will be removed from all items.')) return;
                const ok = await run(() => api(`/menu/modifier-groups/${group.id}`, { method: 'DELETE' }).then(() => true));
                if (ok) onSaved();
              }}
            >
              Delete
            </Button>
          )}
          <Button className="flex-1" loading={busy} disabled={!name.trim() || !options.some((o) => o.name.trim())} onClick={() => void save()}>
            Save
          </Button>
        </div>
      </div>
    </Modal>
  );
}

function BranchMenu({ branchId }: { branchId: string }) {
  const toast = useToast();
  const { data, reload } = useApi<BranchCategory[]>(`/branches/${branchId}/menu`);
  const [price, setPrice] = useState<{ id: string; name: string; value: string } | null>(null);
  if (!data) return <Loading />;
  const set = async (itemId: string, body: Record<string, unknown>, msg: string) => {
    try {
      await api(`/branches/${branchId}/menu/${itemId}`, { method: 'PUT', body });
      toast(msg);
      void reload();
    } catch (e) {
      toast(e instanceof Error ? e.message : 'Failed', 'error');
    }
  };
  if (!data.length) return <Empty title="The menu is empty">The owner adds items on the Items tab.</Empty>;
  return (
    <div className="space-y-4">
      {data.map((c) => (
        <Card key={c.id} title={c.name}>
          <ul className="divide-y divide-slate-100">
            {c.items.map((i) => (
              <li key={i.id} className="flex flex-wrap items-center gap-3 py-2.5">
                <div className="min-w-0 flex-1 font-medium">{i.name}</div>
                <div className="text-right text-sm">
                  <div className="font-semibold tabular-nums">{pkr(i.price)}</div>
                  {i.priceOverridden && <div className="text-xs text-ink-600 line-through">{pkr(i.basePrice)}</div>}
                </div>
                <Button size="sm" variant="ghost" onClick={() => setPrice({ id: i.id, name: i.name, value: String(toRupees(i.price)) })}>
                  Price
                </Button>
                <Button size="sm" variant={i.available ? 'secondary' : 'danger'} onClick={() => void set(i.id, { isAvailable: !i.available }, i.available ? `${i.name} marked sold out` : `${i.name} available again`)}>
                  {i.available ? 'Available' : 'Sold out'}
                </Button>
              </li>
            ))}
          </ul>
        </Card>
      ))}
      {price && (
        <Modal open onClose={() => setPrice(null)} title={`Branch price · ${price.name}`}>
          <div className="space-y-4">
            <Field label="Price in this branch (Rs)">
              <Input type="number" min={0} step="0.01" value={price.value} onChange={(e) => setPrice({ ...price, value: e.target.value })} />
            </Field>
            <div className="flex gap-2">
              <Button variant="secondary" onClick={() => void set(price.id, { priceOverride: null }, 'Back to main price').then(() => setPrice(null))}>
                Use main price
              </Button>
              <Button className="flex-1" onClick={() => void set(price.id, { priceOverride: Number(price.value) }, 'Branch price saved').then(() => setPrice(null))}>
                Save
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

function RecipeModal({ item, onClose }: { item: FullItem; onClose: () => void }) {
  const toast = useToast();
  const { data: ingredients } = useApi<{ id: string; name: string; unit: string; isActive: boolean }[]>('/inventory/ingredients');
  const { data: recipe } = useApi<{ ingredientId: string; quantity: number }[]>(`/menu/items/${item.id}/recipe`);
  const [lines, setLines] = useState<{ ingredientId: string; quantity: string }[] | null>(null);
  const { busy, error, run } = useAction();
  const current = lines ?? recipe?.map((r) => ({ ingredientId: r.ingredientId, quantity: String(r.quantity) })) ?? [];
  if (!ingredients || !recipe) return null;
  return (
    <Modal open onClose={onClose} title={`Recipe · ${item.name}`}>
      <div className="space-y-4">
        <p className="text-sm text-ink-600">How much stock one portion uses. Stock goes down automatically when the order is paid.</p>
        {ingredients.length === 0 && <ErrorNote>Add ingredients on the Inventory page first.</ErrorNote>}
        {current.map((l, idx) => (
          <div key={idx} className="flex items-center gap-2">
            <Select value={l.ingredientId} onChange={(e) => setLines(current.map((x, i) => (i === idx ? { ...x, ingredientId: e.target.value } : x)))}>
              {ingredients.map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} ({g.unit})
                </option>
              ))}
            </Select>
            <Input className="w-28" type="number" min={0} step="0.001" value={l.quantity} onChange={(e) => setLines(current.map((x, i) => (i === idx ? { ...x, quantity: e.target.value } : x)))} />
            <button className="text-red-600" onClick={() => setLines(current.filter((_, i) => i !== idx))} aria-label="Remove">
              ✕
            </button>
          </div>
        ))}
        {ingredients.length > 0 && (
          <button className="text-sm font-medium text-brand-600" onClick={() => setLines([...current, { ingredientId: ingredients[0]!.id, quantity: '' }])}>
            + Ingredient
          </button>
        )}
        <ErrorNote>{error}</ErrorNote>
        <Button
          className="w-full"
          loading={busy}
          onClick={async () => {
            const ok = await run(() =>
              api(`/menu/items/${item.id}/recipe`, { method: 'PUT', body: { lines: current.filter((l) => Number(l.quantity) > 0).map((l) => ({ ingredientId: l.ingredientId, quantity: Number(l.quantity) })) } }),
            );
            if (ok !== undefined) {
              toast('Recipe saved');
              onClose();
            }
          }}
        >
          Save recipe
        </Button>
      </div>
    </Modal>
  );
}
