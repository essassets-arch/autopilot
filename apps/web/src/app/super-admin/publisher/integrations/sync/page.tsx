import { redirect } from 'next/navigation';

export default function RetiredSyncRedirect() {
  redirect('/super-admin/settings?tab=health');
}
