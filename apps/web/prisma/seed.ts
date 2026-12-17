/**
 * Development seed: a demo account with the bundled example projects.
 *
 *   Email:    demo@circuitforge.test
 *   Password: $SEED_DEMO_PASSWORD, default "forge-demo-2026" (local development only)
 *
 * Refuses to run when NODE_ENV=production.
 */
import 'dotenv/config';
import { randomBytes, scrypt as scryptCb } from 'node:crypto';
import { promisify } from 'node:util';
import { PrismaPg } from '@prisma/adapter-pg';
import { library } from '@circuitforge/component-library';
import { EXAMPLES } from '@circuitforge/schematic-engine';
import { PCB_EXAMPLES } from '@circuitforge/pcb-engine';
import { PrismaClient, type Prisma } from '../src/generated/prisma/client';

const scrypt = promisify(scryptCb) as (pw: string, salt: Buffer, len: number, opts: object) => Promise<Buffer>;

async function hashPassword(password: string): Promise<string> {
  const salt = randomBytes(16);
  const N = 2 ** 15;
  const hash = await scrypt(password.normalize('NFKC'), salt, 32, { N, r: 8, p: 1, maxmem: 64 * 1024 * 1024 });
  return ['scrypt', N, 8, 1, salt.toString('base64'), hash.toString('base64')].join('$');
}

async function main() {
  if (process.env.NODE_ENV === 'production') throw new Error('Refusing to seed demo data in production');
  const db = new PrismaClient({ adapter: new PrismaPg({ connectionString: process.env.DATABASE_URL! }) });
  const email = 'demo@circuitforge.test';
  const password = process.env.SEED_DEMO_PASSWORD ?? 'forge-demo-2026';
  const user = await db.user.upsert({
    where: { email },
    update: {},
    create: { email, name: 'Demo Engineer', passwordHash: await hashPassword(password) },
  });
  for (const example of [...EXAMPLES, ...PCB_EXAMPLES]) {
    const exists = await db.project.findFirst({ where: { ownerId: user.id, name: example.name } });
    if (exists) continue;
    const doc = example.build(library);
    await db.project.create({
      data: {
        name: example.name,
        description: example.description,
        ownerId: user.id,
        schematic: { create: { schemaVersion: doc.schemaVersion, data: { ...doc, pcb: null } as unknown as Prisma.InputJsonValue, updatedById: user.id } },
        ...(doc.pcb ? { pcb: { create: { schemaVersion: doc.schemaVersion, data: doc.pcb as unknown as Prisma.InputJsonValue } } } : {}),
      },
    });
  }
  console.log(`Seeded ${email} with ${EXAMPLES.length + PCB_EXAMPLES.length} example projects`);
  await db.$disconnect();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
