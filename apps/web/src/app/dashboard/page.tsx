import { redirect } from 'next/navigation';
import { Dashboard } from '@/features/dashboard/Dashboard';
import { getServerI18n } from '@/i18n/server';
import { getCurrentUser } from '@/server/auth';

export async function generateMetadata() {
  return { title: (await getServerI18n()).t.common.projectsTitle };
}

export default async function DashboardPage() {
  const user = await getCurrentUser();
  if (!user) redirect('/login');
  return <Dashboard user={user} />;
}
