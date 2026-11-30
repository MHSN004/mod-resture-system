'use client';

import { useState } from 'react';
import { api } from '../lib/api';
import { dateTime, label } from '../lib/format';
import { useApi } from '../lib/hooks';
import { Badge, Button, Loading, PageHeader, Select, Table, Td } from './ui';

interface Entry {
  id: string;
  action: string;
  entity: string;
  entityId: string | null;
  actorRole: string | null;
  data: unknown;
  ip: string | null;
  createdAt: string;
}

const ENTITIES = ['', 'order', 'payment', 'user', 'branch', 'menu_item', 'expense', 'subscription_payment', 'organization', 'ingredient', 'dining_table'];

export function AuditLog({ subtitle }: { subtitle: string }) {
  const [entity, setEntity] = useState('');
  const [more, setMore] = useState<Entry[]>([]);
  const [end, setEnd] = useState(false);
  const { data } = useApi<Entry[]>(`/audit?limit=100${entity ? `&entity=${entity}` : ''}`);
  const rows = [...(data ?? []), ...more];

  const loadMore = async () => {
    const last = rows[rows.length - 1];
    if (!last) return;
    const next = await api<Entry[]>(`/audit?limit=100&before=${encodeURIComponent(last.createdAt)}${entity ? `&entity=${entity}` : ''}`);
    setMore((m) => [...m, ...next]);
    if (next.length < 100) setEnd(true);
  };

  return (
    <>
      <PageHeader
        title="Activity log"
        subtitle={subtitle}
        actions={
          <Select
            value={entity}
            onChange={(e) => {
              setEntity(e.target.value);
              setMore([]);
              setEnd(false);
            }}
            className="w-52"
          >
            {ENTITIES.map((e) => (
              <option key={e} value={e}>
                {e ? label(e) : 'Everything'}
              </option>
            ))}
          </Select>
        }
      />
      {!data ? (
        <Loading />
      ) : (
        <>
          <Table head={['When', 'Who', 'Action', 'Details']}>
            {rows.map((r) => (
              <tr key={r.id}>
                <Td className="whitespace-nowrap">{dateTime(r.createdAt)}</Td>
                <Td>{r.actorRole ? <Badge>{label(r.actorRole)}</Badge> : <Badge color="violet">Customer</Badge>}</Td>
                <Td className="font-medium">{r.action}</Td>
                <Td className="max-w-md truncate text-xs text-ink-600" >{r.data ? JSON.stringify(r.data) : ''}</Td>
              </tr>
            ))}
          </Table>
          {!end && rows.length >= 100 && (
            <div className="mt-4 text-center">
              <Button variant="secondary" onClick={() => void loadMore()}>
                Load older
              </Button>
            </div>
          )}
        </>
      )}
    </>
  );
}
