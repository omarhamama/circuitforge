import { z } from 'zod';
import { FIRMWARE_FILE_NAME, FIRMWARE_LIMITS } from '@circuitforge/core-model';
import { requireUser } from '@/server/auth';
import { json, readJson, route } from '@/server/http';
import { rateLimit } from '@/server/rate-limit';
import { simulationService } from '@/server/simulation-client';

export const dynamic = 'force-dynamic';

const Body = z
  .object({
    target: z.literal('atmega328p'),
    language: z.enum(['arduino', 'avr-c']),
    files: z
      .array(z.object({ name: z.string().regex(FIRMWARE_FILE_NAME), content: z.string().max(FIRMWARE_LIMITS.fileBytes) }))
      .min(1)
      .max(FIRMWARE_LIMITS.filesPerProject),
    mainFile: z.string().max(80).optional(),
  })
  .refine((b) => b.files.reduce((n, f) => n + f.content.length, 0) <= FIRMWARE_LIMITS.totalBytes, { message: `Sources exceed ${FIRMWARE_LIMITS.totalBytes} bytes` });

/**
 * Compiles firmware with the real toolchain in the build service's sandbox.
 * The sources are the user's own; the result (HEX + diagnostics) is returned
 * as-is. Responds 200 for builds that fail to compile — that is a result.
 */
export const POST = route(async (req) => {
  const user = await requireUser();
  rateLimit(`firmware:${user.id}`, 10, 0.2);
  const body = await readJson(req, Body, 2 * 1024 * 1024);
  return json(await simulationService.buildFirmware(body));
});
