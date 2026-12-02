'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { NeedsBranch } from '../../../components/AppShell';
import { Button, Loading, useToast } from '../../../components/ui';
import { api, errorMessage } from '../../../lib/api';
import { ago, label } from '../../../lib/format';
import { useApi, useLive, useNow } from '../../../lib/hooks';
import { useSession } from '../../../lib/session';

interface Ticket {
  id: string;
  orderNumber: number;
  type: string;
  status: string;
  table: string | null;
  note: string | null;
  createdAt: string;
  items: { id: string; name: string; quantity: number; note: string | null; kitchenStatus: 'PENDING' | 'PREPARING' | 'READY'; modifiers: string[]; createdAt: string }[];
}

const NEXT = { PENDING: 'PREPARING', PREPARING: 'READY' } as const;

function Kitchen() {
  const { branchId, branch, can } = useSession();
  const toast = useToast();
  const now = useNow(15_000);
  const { data, reload } = useApi<Ticket[]>(`/branches/${branchId}/kitchen`);
  const [sound, setSound] = useState(false);
  const known = useRef<Set<string>>(new Set());

  const beep = useCallback(() => {
    if (!sound) return;
    try {
      const ctx = new AudioContext();
      const o = ctx.createOscillator();
      o.frequency.value = 880;
      o.connect(ctx.destination);
      o.start();
      o.stop(ctx.currentTime + 0.2);
    } catch {
      /* audio unavailable */
    }
  }, [sound]);

  const connected = useLive(branchId, () => void reload());

  useEffect(() => {
    if (!data) return;
    const fresh = data.filter((t) => !known.current.has(t.id));
    if (known.current.size && fresh.length) beep();
    known.current = new Set(data.map((t) => t.id));
  }, [data, beep]);

  const move = async (orderId: string, itemId: string | null, status: string) => {
    try {
      if (itemId) await api(`/orders/${orderId}/items/${itemId}/status`, { method: 'PATCH', body: { status } });
      else await api(`/orders/${orderId}/bump`, { method: 'POST', body: { status } });
      await reload();
    } catch (e) {
      toast(errorMessage(e), 'error');
    }
  };

  if (!data) return <Loading />;
  const visible = data.filter((t) => t.items.some((i) => i.kitchenStatus !== 'READY'));
  const readyOnly = data.filter((t) => t.items.every((i) => i.kitchenStatus === 'READY'));

  return (
    <div>
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="flex items-center gap-2 text-2xl font-bold">
            Kitchen
            <span className={`inline-block h-2.5 w-2.5 rounded-full ${connected ? 'bg-emerald-500' : 'bg-slate-300'}`} title={connected ? 'Live' : 'Reconnecting'} />
          </h1>
          <p className="text-sm text-ink-600">
            {branch?.name} · {visible.length} ticket(s) cooking · {readyOnly.length} waiting pickup
          </p>
        </div>
        <div className="flex gap-2">
          <Button variant={sound ? 'primary' : 'secondary'} size="sm" onClick={() => setSound((s) => !s)}>
            {sound ? '🔔 Sound on' : '🔕 Sound off'}
          </Button>
          <Button variant="secondary" size="sm" onClick={() => void reload()}>
            Refresh
          </Button>
        </div>
      </div>

      {data.length === 0 ? (
        <div className="grid h-[60vh] place-items-center rounded-3xl border border-dashed border-slate-300 bg-white/60 text-ink-600">All caught up ✓</div>
      ) : (
        <div className="grid gap-4 sm:grid-cols-2 xl:grid-cols-4">
          {[...visible, ...readyOnly].map((t) => {
            const mins = Math.floor((now - new Date(t.createdAt).getTime()) / 60_000);
            const late = mins >= 20;
            const allReady = t.items.every((i) => i.kitchenStatus === 'READY');
            return (
              <div key={t.id} className={`flex flex-col rounded-2xl border-2 bg-white/75 shadow-sm backdrop-blur ${allReady ? 'border-emerald-300 opacity-80' : late ? 'border-red-400' : 'border-slate-200'}`}>
                <div className={`flex items-center justify-between rounded-t-2xl px-4 py-2.5 ${allReady ? 'bg-emerald-50' : late ? 'bg-red-50' : 'bg-white/50'}`}>
                  <div>
                    <div className="text-xl font-extrabold">#{t.orderNumber}</div>
                    <div className="text-xs font-medium text-ink-600">{t.table ? `Table ${t.table}` : label(t.type)}</div>
                  </div>
                  <div className={`text-sm font-bold tabular-nums ${late && !allReady ? 'text-red-600' : 'text-ink-600'}`}>{ago(t.createdAt, now)}</div>
                </div>
                {t.note && <div className="border-b border-amber-100 bg-amber-50 px-4 py-1.5 text-sm italic text-amber-800">“{t.note}”</div>}
                <ul className="flex-1 divide-y divide-white/70">
                  {t.items.map((i) => (
                    <li key={i.id} className="flex items-start gap-2 px-4 py-2.5">
                      <div className="min-w-0 flex-1">
                        <div className={`font-semibold ${i.kitchenStatus === 'READY' ? 'text-emerald-700 line-through decoration-2' : ''}`}>
                          {i.quantity} × {i.name}
                        </div>
                        {i.modifiers.length > 0 && <div className="text-xs text-ink-600">{i.modifiers.join(' · ')}</div>}
                        {i.note && <div className="text-xs font-medium italic text-amber-700">“{i.note}”</div>}
                      </div>
                      {can('orders.kitchen') && i.kitchenStatus !== 'READY' && (
                        <button
                          onClick={() => void move(t.id, i.id, NEXT[i.kitchenStatus as keyof typeof NEXT])}
                          className={`shrink-0 rounded-lg px-2.5 py-1 text-xs font-bold ${i.kitchenStatus === 'PENDING' ? 'bg-sky-100 text-sky-800' : 'bg-emerald-100 text-emerald-800'}`}
                        >
                          {i.kitchenStatus === 'PENDING' ? 'Start' : 'Ready'}
                        </button>
                      )}
                      {i.kitchenStatus === 'READY' && <span className="text-xs font-bold text-emerald-700">READY</span>}
                    </li>
                  ))}
                </ul>
                {!allReady && can('orders.kitchen') && (
                  <div className="p-3">
                    <Button variant="success" className="w-full" onClick={() => void move(t.id, null, 'READY')}>
                      Whole ticket ready
                    </Button>
                  </div>
                )}
                {allReady && <div className="p-3 text-center text-sm font-medium text-emerald-700">Waiting for pickup</div>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

export default function KitchenPage() {
  return (
    <NeedsBranch>
      <Kitchen />
    </NeedsBranch>
  );
}
