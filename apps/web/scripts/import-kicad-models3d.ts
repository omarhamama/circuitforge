/**
 * Converts the official KiCad 3D model library into models for CircuitForge's
 * 3D board viewer.
 *
 *   pnpm models3d:kicad                              # fetches the pinned release below
 *   pnpm models3d:kicad --source <checkout>          # or converts a local checkout of it
 *   pnpm models3d:kicad --libraries Package_SO,LED_THT   # only these libraries (others are kept)
 *   pnpm models3d:kicad --jobs 4                     # parallel conversions (default: cores − 2, at most 8)
 *
 * KiCad 10's 3D library is STEP only (it no longer ships VRML). STEP is a CAD
 * format browsers can't draw, so each file is tessellated here, once, with
 * OpenCascade (occt-import-js) and written as binary glTF: about a tenth of
 * the STEP's size, loaded by three.js' own GLTFLoader without WebAssembly in
 * the page. Without --source the release is fetched one library at a time
 * (a partial clone of that folder only), so the download — 3.4 GB of STEP —
 * never sits on disk all at once.
 *
 * Output (apps/web/public/kicad-models3d/<version>/, not in git — about 530 MB):
 * <Library>.3dshapes/<Name>.glb next to the library's own credit files,
 * index.json (the models present), skipped.json, the library's LICENSE.md
 * and CREDITS.md, and an attribution README. The KiCad libraries are
 * CC-BY-SA 4.0 with an exception for designs made with them; the converted
 * collection is redistributed under the same license, with its attribution.
 */
import { execFile, execFileSync, fork, type ChildProcess } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, statSync, writeFileSync, readFileSync } from 'node:fs';
import { availableParallelism, tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { kicadModelFile } from '@circuitforge/pcb-engine';
import type { ConvertJob, ConvertResult } from './kicad-models3d/convert';

const VERSION = '10.0.7';
const COMMIT = '8d4070daa0fa3f7a7f3c176f4ca7bffc4df392be';
const REPO = 'https://gitlab.com/kicad/libraries/kicad-packages3D.git';
const OUT = resolve(import.meta.dirname, '../public/kicad-models3d', VERSION);
const COPYRIGHT = `KiCad 3D model library ${VERSION}, © the KiCad library contributors, CC-BY-SA 4.0 with the KiCad libraries exception`;
/** A file that takes longer than this is skipped (its converter process is killed). */
const TIMEOUT_MS = 5 * 60_000;
/** Converter processes are replaced after this many files: OpenCascade's WebAssembly memory never shrinks. */
const RECYCLE_AFTER = 200;

const run = promisify(execFile);
const arg = (name: string) => {
  const i = process.argv.indexOf(name);
  return i > 0 ? process.argv[i + 1] : undefined;
};

// ---------------------------------------------------------------------------
// Source: a local checkout, or one partial clone per library

interface Source {
  libraries: string[];
  /** Checkout holding the top-level files (LICENSE.md, CREDITS.md). */
  top: string;
  /** Root of a checkout holding the top-level files and `library`'s folder. */
  fetch(library: string): Promise<string>;
  release(library: string): void;
  cleanup(): void;
}

function verify(dir: string) {
  const commit = execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD']).toString().trim();
  if (commit !== COMMIT) throw new Error(`expected KiCad 3D models ${VERSION} at ${COMMIT}, found ${commit}`);
}

function localSource(dir: string): Source {
  verify(dir);
  const libraries = readdirSync(dir).filter((d) => d.endsWith('.3dshapes'));
  return { libraries, top: dir, fetch: async () => dir, release: () => {}, cleanup: () => {} };
}

async function remoteSource(): Promise<Source> {
  const base = mkdtempSync(join(tmpdir(), 'kicad-packages3D-'));
  const clone = async (name: string, paths: string[]) => {
    const dir = join(base, name);
    for (let attempt = 1; ; attempt++) {
      try {
        // Trees only, then the blobs of the chosen paths.
        await run('git', ['clone', '--quiet', '--filter=blob:none', '--no-checkout', '--depth', '1', '--branch', VERSION, REPO, dir], { timeout: 5 * 60_000 });
        verify(dir);
        await run('git', ['-C', dir, 'sparse-checkout', 'set', '--no-cone', '/*.md', ...paths.map((p) => `/${p}/`)]);
        // The blobs: up to ~300 MB for the largest library.
        await run('git', ['-C', dir, 'checkout', '--quiet'], { maxBuffer: 1 << 26, timeout: 20 * 60_000 });
        return dir;
      } catch (err) {
        rmSync(dir, { recursive: true, force: true });
        if (attempt === 3) throw err;
        console.log(`Fetching ${name} failed (${(err as Error).message.split('\n')[0]}); retrying …`);
      }
    }
  };
  console.log(`Fetching ${REPO} @ ${VERSION} (one library at a time) …`);
  const top = await clone('top', []);
  const libraries = execFileSync('git', ['-C', top, 'ls-tree', '-d', '--name-only', 'HEAD']).toString().split('\n').filter((d) => d.endsWith('.3dshapes'));
  const pending = new Map<string, Promise<string>>();
  return {
    libraries,
    top,
    fetch(library) {
      let p = pending.get(library);
      if (!p) pending.set(library, (p = clone(library, [library])));
      return p;
    },
    release(library) {
      pending.delete(library);
      rmSync(join(base, library), { recursive: true, force: true });
    },
    cleanup: () => rmSync(base, { recursive: true, force: true }),
  };
}

// ---------------------------------------------------------------------------
// Converter processes

class Pool {
  private idle: ChildProcess[] = [];
  private waiting: ((c: ChildProcess) => void)[] = [];
  private uses = new Map<ChildProcess, number>();
  private all = new Set<ChildProcess>();
  private nextId = 1;

  constructor(private size: number) {}

  private async spawn(): Promise<ChildProcess> {
    // Same Node flags as this process (tsx's loader), so the TypeScript child runs.
    const child = fork(new URL('./kicad-models3d/convert.ts', import.meta.url), { stdio: ['ignore', 'inherit', 'inherit', 'ipc'] });
    this.all.add(child);
    await new Promise<void>((ok, fail) => {
      child.once('message', () => ok());
      child.once('exit', (code) => fail(new Error(`converter exited (${code})`)));
    });
    return child;
  }

  private async take(): Promise<ChildProcess> {
    const c = this.idle.pop();
    if (c) return c;
    if (this.all.size < this.size) return this.spawn();
    return new Promise((ok) => this.waiting.push(ok));
  }

  private give(c: ChildProcess) {
    const next = this.waiting.shift();
    if (next) next(c);
    else this.idle.push(c);
  }

  private kill(c: ChildProcess) {
    this.all.delete(c);
    this.uses.delete(c);
    c.kill('SIGKILL');
    // Someone waiting gets a fresh process.
    const next = this.waiting.shift();
    if (next) void this.spawn().then(next);
  }

  async convert(step: string, glb: string): Promise<ConvertResult> {
    const child = await this.take();
    const id = this.nextId++;
    const job: ConvertJob = { id, step, glb, copyright: COPYRIGHT };
    const result = await new Promise<ConvertResult>((done) => {
      const timer = setTimeout(() => finish({ id, ok: false, reason: `timed out after ${TIMEOUT_MS / 1000} s` }, true), TIMEOUT_MS);
      const onMessage = (m: ConvertResult) => m.id === id && finish(m, false);
      const onExit = () => finish({ id, ok: false, reason: 'the converter crashed (out of memory?)' }, true);
      const finish = (r: ConvertResult, broken: boolean) => {
        clearTimeout(timer);
        child.off('message', onMessage);
        child.off('exit', onExit);
        if (broken) this.kill(child);
        done(r);
      };
      child.on('message', onMessage);
      child.once('exit', onExit);
      child.send(job);
    });
    if (this.all.has(child)) {
      const n = (this.uses.get(child) ?? 0) + 1;
      // OpenCascade may be left in a bad state by a failure; its memory only grows.
      if (!result.ok || n >= RECYCLE_AFTER) this.kill(child);
      else {
        this.uses.set(child, n);
        this.give(child);
      }
    }
    return result;
  }

  close() {
    for (const c of this.all) c.kill();
  }
}

// ---------------------------------------------------------------------------

const only = arg('--libraries')
  ?.split(',')
  .map((l) => l.trim().replace(/\.3dshapes$/, ''))
  .filter(Boolean);
const jobs = Math.max(1, Math.min(32, Number(arg('--jobs')) || Math.min(8, Math.max(1, availableParallelism() - 2))));
const sourceDir = arg('--source');
const source = sourceDir ? localSource(resolve(sourceDir)) : await remoteSource();
const pool = new Pool(jobs);
const started = Date.now();
try {
  const libraries = source.libraries.filter((l) => !only || only.includes(l.replace(/\.3dshapes$/, ''))).sort();
  if (only) {
    const unknown = only.filter((l) => !source.libraries.includes(`${l}.3dshapes`));
    if (unknown.length) throw new Error(`no such libraries: ${unknown.join(', ')}`);
    for (const l of libraries) rmSync(join(OUT, l), { recursive: true, force: true });
  } else rmSync(OUT, { recursive: true, force: true });
  mkdirSync(OUT, { recursive: true });

  const previous = only && existsSync(join(OUT, 'skipped.json')) ? (JSON.parse(readFileSync(join(OUT, 'skipped.json'), 'utf8')).skipped as Record<string, string>) : {};
  const skipped: Record<string, string> = Object.fromEntries(Object.entries(previous).filter(([k]) => !libraries.includes(k.split('/')[0]!)));
  let done = 0;
  let total = 0;
  let stepBytes = 0;
  let triangles = 0;
  const notFetched: string[] = [];
  // Fetch the next library while this one converts.
  for (const [i, library] of libraries.entries()) {
    let root: string;
    try {
      root = await source.fetch(library);
    } catch (err) {
      // Keep going: a later run with --libraries adds what is missing.
      notFetched.push(library.replace(/\.3dshapes$/, ''));
      skipped[`${library}/*`] = `not downloaded: ${(err as Error).message.split('\n')[0]}`;
      source.release(library);
      continue;
    }
    if (libraries[i + 1]) void source.fetch(libraries[i + 1]!).catch(() => {});
    const folder = join(root, library);
    mkdirSync(join(OUT, library), { recursive: true });
    for (const f of readdirSync(folder).filter((f) => f.endsWith('.md'))) copyFileSync(join(folder, f), join(OUT, library, f));
    const files = readdirSync(folder)
      .filter((f) => /\.(step|stp)$/i.test(f))
      .sort();
    total += files.length;
    await Promise.all(
      files.map(async (f) => {
        const name = f.replace(/\.(step|stp)$/i, '');
        const key = `${library}/${name}`;
        // Only names the viewer can address (the same rule it applies to footprint references).
        if (kicadModelFile(`\${KICAD10_3DMODEL_DIR}/${library}/${f}`) !== key) return void (skipped[key] = 'unusual file name');
        const r = await pool.convert(join(folder, f), join(OUT, library, `${name}.glb`));
        if (!r.ok) return void (skipped[key] = r.reason);
        done++;
        stepBytes += r.stepBytes;
        triangles += r.triangles;
      }),
    );
    source.release(library);
    console.log(`${library}: ${files.length} models (${done} of ${total} converted so far, ${Math.round((Date.now() - started) / 1000)} s)`);
  }

  // The index lists what is on disk, so runs over a few libraries add up.
  const index: Record<string, string[]> = {};
  let glbBytes = 0;
  let count = 0;
  for (const library of readdirSync(OUT).filter((d) => d.endsWith('.3dshapes')).sort()) {
    const names = readdirSync(join(OUT, library))
      .filter((f) => f.endsWith('.glb'))
      .map((f) => {
        glbBytes += statSync(join(OUT, library, f)).size;
        return f.slice(0, -4);
      })
      .sort();
    if (names.length) index[library.replace(/\.3dshapes$/, '')] = names;
    count += names.length;
  }
  writeFileSync(join(OUT, 'index.json'), JSON.stringify({ version: VERSION, commit: COMMIT, count, libraries: index }));
  writeFileSync(join(OUT, 'skipped.json'), JSON.stringify({ count: Object.keys(skipped).length, skipped }, null, 1));
  for (const f of ['LICENSE.md', 'CREDITS.md']) copyFileSync(join(source.top, f), join(OUT, f));
  const mb = (n: number) => `${Math.round(n / 1e6)} MB`;
  writeFileSync(
    join(OUT, 'README.md'),
    `# KiCad 3D models (converted)\n\nThese files are the official KiCad 3D model library, release ${VERSION} (commit ${COMMIT},\n${REPO.replace(/\.git$/, '')}), converted from STEP to binary glTF (GLB) for\nCircuitForge's 3D board viewer by \`apps/web/scripts/import-kicad-models3d.ts\`.\n\nThe KiCad libraries are © the KiCad library contributors (see CREDITS.md and the credit files in\neach folder) and licensed under CC-BY-SA 4.0 with the KiCad libraries exception (see LICENSE.md):\ndesigns and generated files made with them carry no license obligation; this converted collection\nis redistributed under the same license. Each GLB names its source and license in \`asset.copyright\`.\n\nConversion: every STEP file is tessellated with OpenCascade (occt-import-js) in millimetres, to\n0.02 mm chordal and 0.5 rad angular deflection, in the model's own frame (KiCad's: x right, y up,\nz out of the board). Faces keep their STEP colours (grey where the file gives none). Positions are\nstored as 16-bit integers over each model's bounding box (KHR_mesh_quantization), normals as 8-bit.\nNothing is simplified, moved or re-coloured.\n\n${count} models (${mb(glbBytes)}).${only ? '' : ` This run converted ${done} of ${total} STEP files (${mb(stepBytes)} of STEP, ${triangles.toLocaleString('en')} triangles);`} ${Object.keys(skipped).length} were skipped (see skipped.json).\n`,
  );
  console.log(`Converted ${done} of ${total} models into ${OUT} (${Object.keys(skipped).length} skipped, ${Math.round((Date.now() - started) / 1000)} s); ${count} models on disk.`);
  if (notFetched.length) {
    console.error(`Could not download ${notFetched.length} libraries. Add them with: pnpm models3d:kicad --libraries ${notFetched.join(',')}`);
    process.exitCode = 1;
  }
} finally {
  pool.close();
  source.cleanup();
}
