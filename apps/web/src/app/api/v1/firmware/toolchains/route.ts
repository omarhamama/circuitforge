import { requireUser } from '@/server/auth';
import { json, route } from '@/server/http';
import { simulationService } from '@/server/simulation-client';

export const dynamic = 'force-dynamic';

/** Which firmware languages the build service can compile right now. */
export const GET = route(async () => {
  await requireUser();
  return json(await simulationService.firmwareToolchains());
});
