import { redirect } from 'next/navigation';
import { AuthForm } from '@/features/auth/AuthForm';
import { getServerI18n } from '@/i18n/server';
import { getCurrentUser } from '@/server/auth';

export async function generateMetadata() {
  return { title: (await getServerI18n()).t.auth.pageTitleSignIn };
}

export default async function LoginPage() {
  if (await getCurrentUser()) redirect('/dashboard');
  return <AuthForm mode="login" />;
}
