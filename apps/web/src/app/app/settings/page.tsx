'use client';

import { useEffect, useState } from 'react';
import { Button, Card, ErrorNote, Field, Input, PageHeader, useToast } from '../../../components/ui';
import { api } from '../../../lib/api';
import { label } from '../../../lib/format';
import { useAction, useApi } from '../../../lib/hooks';
import { useSession } from '../../../lib/session';

interface Org {
  id: string;
  name: string;
  slug: string;
  phone: string | null;
  ntn: string | null;
}

export default function SettingsPage() {
  const { user, can, reload, logout } = useSession();
  const toast = useToast();
  const { data: org } = useApi<Org>(user?.organizationId ? '/org' : null);
  const [o, setO] = useState({ name: '', phone: '', ntn: '' });
  const [pw, setPw] = useState({ currentPassword: '', newPassword: '' });
  const orgAction = useAction();
  const pwAction = useAction();

  useEffect(() => {
    if (org) setO({ name: org.name, phone: org.phone ?? '', ntn: org.ntn ?? '' });
  }, [org]);

  return (
    <>
      <PageHeader title="Settings" />
      <div className="grid gap-6 lg:grid-cols-2">
        <Card title="My account">
          <dl className="mb-4 space-y-1 text-sm">
            <div>
              <span className="text-ink-600">Name:</span> {user?.name}
            </div>
            <div>
              <span className="text-ink-600">Email:</span> {user?.email}
            </div>
            <div>
              <span className="text-ink-600">Role:</span> {label(user?.role)}
            </div>
          </dl>
          <div className="space-y-3">
            <Field label="Current password">
              <Input type="password" value={pw.currentPassword} onChange={(e) => setPw({ ...pw, currentPassword: e.target.value })} />
            </Field>
            <Field label="New password" hint="At least 8 characters. You will be signed out on other devices.">
              <Input type="password" value={pw.newPassword} onChange={(e) => setPw({ ...pw, newPassword: e.target.value })} />
            </Field>
            <ErrorNote>{pwAction.error}</ErrorNote>
            <Button
              loading={pwAction.busy}
              disabled={!pw.currentPassword || pw.newPassword.length < 8}
              onClick={async () => {
                const ok = await pwAction.run(() => api('/auth/change-password', { method: 'POST', body: pw }).then(() => true));
                if (ok) {
                  toast('Password changed. Please sign in again.');
                  await logout();
                }
              }}
            >
              Change password
            </Button>
          </div>
        </Card>

        {org && (
          <Card title="Restaurant">
            <div className="space-y-3">
              <Field label="Restaurant name">
                <Input value={o.name} disabled={!can('org.settings')} onChange={(e) => setO({ ...o, name: e.target.value })} />
              </Field>
              <Field label="Phone">
                <Input value={o.phone} disabled={!can('org.settings')} onChange={(e) => setO({ ...o, phone: e.target.value })} placeholder="03001234567" />
              </Field>
              <Field label="NTN (printed on bills)" hint="Format 1234567 or 1234567-8">
                <Input value={o.ntn} disabled={!can('org.settings')} onChange={(e) => setO({ ...o, ntn: e.target.value })} />
              </Field>
              <ErrorNote>{orgAction.error}</ErrorNote>
              {can('org.settings') && (
                <Button
                  loading={orgAction.busy}
                  onClick={async () => {
                    const ok = await orgAction.run(() =>
                      api('/org', { method: 'PATCH', body: { name: o.name.trim(), phone: o.phone.trim() || undefined, ntn: o.ntn.trim() || undefined } }),
                    );
                    if (ok !== undefined) {
                      toast('Saved');
                      void reload();
                    }
                  }}
                >
                  Save
                </Button>
              )}
            </div>
          </Card>
        )}
      </div>
    </>
  );
}
