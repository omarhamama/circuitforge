import { library } from '@circuitforge/component-library';
import { json, notFound, route } from '@/server/http';
import { componentView } from '@/server/serialize';

export const GET = route<{ id: string }>(async (_req, { params }) => {
  const def = library.get(params.id);
  if (!def) throw notFound('Component');
  return json({ component: componentView(def) });
});
