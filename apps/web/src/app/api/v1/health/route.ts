import { db } from '@/server/db';
import { json, route } from '@/server/http';
import { simulationService } from '@/server/simulation-client';

export const dynamic = 'force-dynamic';

export const GET = route(async () => {
  const database = await db.$queryRaw`SELECT 1`.then(() => 'ok').catch(() => 'unavailable');
  const simulation = await simulationService
    .health()
    .then((h) => ({ status: 'ok', ngspice: h.ngspice }))
    .catch((err: Error) => ({ status: 'unavailable', message: err.message }));
  return json({ status: database === 'ok' ? 'ok' : 'degraded', database, simulation });
});
