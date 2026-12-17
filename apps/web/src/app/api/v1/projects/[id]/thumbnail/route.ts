import { getCurrentUser } from '@/server/auth';
import { requireProjectAccess } from '@/server/access';
import { notFound, route } from '@/server/http';

export const dynamic = 'force-dynamic';

export const GET = route<{ id: string }>(async (_req, { params }) => {
  const user = await getCurrentUser();
  const { project } = await requireProjectAccess(params.id, user, 'public');
  if (!project.thumbnailSvg) throw notFound('Thumbnail');
  return new Response(project.thumbnailSvg, {
    headers: {
      'content-type': 'image/svg+xml; charset=utf-8',
      'cache-control': 'private, max-age=0, must-revalidate',
      'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; sandbox",
      'x-content-type-options': 'nosniff',
    },
  });
});
