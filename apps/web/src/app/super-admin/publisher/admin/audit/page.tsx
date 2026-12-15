import { redirect } from 'next/navigation';

export default function RetiredAuditRedirect() {
  redirect('/super-admin/settings?tab=audit');
}
