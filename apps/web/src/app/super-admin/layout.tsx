import type { ReactNode } from 'react';
import { AuthProvider } from '@/components/auth/AuthContext';
import { PublisherShell } from '@/components/shell/PublisherShell';

export default function SuperAdminLayout({ children }: { children: ReactNode }) {
  return (
    <AuthProvider>
      <PublisherShell>{children}</PublisherShell>
    </AuthProvider>
  );
}
