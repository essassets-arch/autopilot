import { redirect } from 'next/navigation';

export default function RetiredRolesRedirect() {
  redirect('/super-admin/settings?tab=roles');
}
