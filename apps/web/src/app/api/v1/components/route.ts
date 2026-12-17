import { CATEGORY_LABELS, library, type ComponentCategory } from '@circuitforge/component-library';
import { badRequest, json, route } from '@/server/http';
import { componentView } from '@/server/serialize';

export const GET = route(async (req) => {
  const params = req.nextUrl.searchParams;
  const category = params.get('category') ?? undefined;
  if (category && !(category in CATEGORY_LABELS)) throw badRequest(`Unknown category "${category}"`);
  const result = library.search({
    query: params.get('q')?.slice(0, 100) ?? '',
    category: category as ComponentCategory | undefined,
    offset: Number(params.get('offset') ?? 0) || 0,
    limit: Number(params.get('limit') ?? 50) || 50,
  });
  return json({ total: result.total, categories: CATEGORY_LABELS, components: result.items.map(componentView) });
});
