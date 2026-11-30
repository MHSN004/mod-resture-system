import type { ReactNode } from 'react';
import { AppShell } from '../../components/AppShell';

export default function AdminLayout({ children }: { children: ReactNode }) {
  return <AppShell kind="admin">{children}</AppShell>;
}
