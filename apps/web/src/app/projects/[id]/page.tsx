import { notFound } from 'next/navigation';
import { EditorApp } from '@/features/editor/EditorApp';
import { getServerI18n } from '@/i18n/server';
import { getProjectAccess } from '@/server/access';
import { getCurrentUser } from '@/server/auth';
import { ApiError } from '@/server/http';

export const dynamic = 'force-dynamic';

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getCurrentUser();
  try {
    const { project } = await getProjectAccess(id, user);
    return { title: project.name };
  } catch {
    return { title: (await getServerI18n()).t.common.projectTitle };
  }
}

export default async function ProjectPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await getCurrentUser();
  try {
    await getProjectAccess(id, user);
  } catch (err) {
    if (err instanceof ApiError && err.status === 404) notFound();
    throw err;
  }
  return <EditorApp projectId={id} user={user} />;
}
