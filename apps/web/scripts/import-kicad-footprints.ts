/**
 * Converts the official KiCad footprint library into CircuitForge footprints.
 *
 *   pnpm footprints:kicad                      # clones the pinned release below
 *   pnpm footprints:kicad --source <checkout>  # or converts a local checkout of it
 *
 * Output (apps/web/public/kicad-footprints/<version>/, not in git — about
 * 110 MB): fp/<Library>/<Name>.json with one FootprintDef each, index.json
 * for search, the library's LICENSE.md, an attribution README and
 * skipped.json. Footprints keep their 3D model references; the models
 * themselves come from import-kicad-models3d.ts. The KiCad libraries are
 * CC-BY-SA 4.0 with an exception for designs made with them; the converted
 * collection is redistributed under the same license, with its attribution.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { convertKicadFootprint, type FootprintDef } from '@circuitforge/pcb-engine';

const VERSION = '10.0.7';
const COMMIT = '51f8a59ed7d5f3bab9bb296c7b767bb033f3ba4c';
const REPO = 'https://gitlab.com/kicad/libraries/kicad-footprints.git';
const OUT = resolve(import.meta.dirname, '../public/kicad-footprints', VERSION);

function checkout(): { dir: string; cleanup: () => void } {
  const i = process.argv.indexOf('--source');
  if (i > 0 && process.argv[i + 1]) return { dir: resolve(process.argv[i + 1]!), cleanup: () => {} };
  const dir = mkdtempSync(join(tmpdir(), 'kicad-footprints-'));
  console.log(`Cloning ${REPO} @ ${VERSION} …`);
  execFileSync('git', ['clone', '--quiet', '--depth', '1', '--branch', VERSION, REPO, dir], { stdio: 'inherit' });
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const { dir, cleanup } = checkout();
try {
  const commit = execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD']).toString().trim();
  if (commit !== COMMIT) throw new Error(`expected KiCad footprints ${VERSION} at ${COMMIT}, found ${commit}`);
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(join(OUT, 'fp'), { recursive: true });

  const libraries = readdirSync(dir).filter((d) => d.endsWith('.pretty')).sort();
  /** name, library, short description, numbered pads ("1-8" or a list), smd/tht, courtyard w × h (0.01 mm), keywords. */
  const index: [string, number, string, string, 's' | 't', number, number, string][] = [];
  const skipped: Record<string, string> = {};
  const approximations: Record<string, number> = {};
  let total = 0;
  for (const [libIndex, folder] of libraries.entries()) {
    const library = folder.replace(/\.pretty$/, '');
    const defs: FootprintDef[] = [];
    for (const file of readdirSync(join(dir, folder)).filter((f) => f.endsWith('.kicad_mod')).sort()) {
      total++;
      const text = readFileSync(join(dir, folder, file), 'utf8');
      const { def, skipped: why, notes } = convertKicadFootprint(text, { library, version: VERSION });
      if (!def) {
        skipped[`${library}:${file.replace(/\.kicad_mod$/, '')}`] = why ?? 'unknown';
        continue;
      }
      for (const n of notes) approximations[n] = (approximations[n] ?? 0) + 1;
      defs.push(def);
      // One file per footprint: the editor loads only the ones a project uses.
      const name = def.name.slice(library.length + 1);
      if (name.includes('/') || name.startsWith('.')) throw new Error(`unsafe footprint name ${name}`);
      mkdirSync(join(OUT, 'fp', library), { recursive: true });
      writeFileSync(join(OUT, 'fp', library, `${name}.json`), JSON.stringify(def));
      index.push([def.name.slice(library.length + 1), libIndex, def.description.slice(0, 120), padSpec(def), def.pads.some((p) => p.kind === 'tht') ? 't' : 's', Math.round(def.courtyard.w / 10_000), Math.round(def.courtyard.h / 10_000), def.keywords.filter((k) => k !== library.toLowerCase()).join(' ')]);
    }
  }
  writeFileSync(join(OUT, 'index.json'), JSON.stringify({ version: VERSION, commit: COMMIT, libraries: libraries.map((l) => l.replace(/\.pretty$/, '')), footprints: index }));
  writeFileSync(join(OUT, 'skipped.json'), JSON.stringify({ count: Object.keys(skipped).length, approximations, skipped }, null, 1));
  copyFileSync(join(dir, 'LICENSE.md'), join(OUT, 'LICENSE.md'));
  writeFileSync(
    join(OUT, 'README.md'),
    `# KiCad footprints (converted)\n\nThese files are the official KiCad footprint library, release ${VERSION} (commit ${COMMIT},\n${REPO.replace(/\\.git$/, '')}), converted to CircuitForge's footprint format by\n\`apps/web/scripts/import-kicad-footprints.ts\`.\n\nThe KiCad libraries are © the KiCad library contributors and licensed under CC-BY-SA 4.0 with the\nKiCad libraries exception (see LICENSE.md): designs and generated files made with them carry no\nlicense obligation; this converted collection is redistributed under the same license.\n\nConverted ${index.length} of ${total} footprints. ${Object.keys(skipped).length} were skipped because they can't be represented\nfaithfully (see skipped.json). Approximations, all in the safe direction for clearance checks:\n${Object.entries(approximations).map(([n, c]) => `- ${n}: ${c} footprints`).join('\n')}\n\n3D: each footprint keeps KiCad's 3D model reference (file, offset, scale, rotation). The models are a\nseparate library, converted by \`pnpm models3d:kicad\`; where a model isn't installed, the 3D view shows an\napproximate box over the footprint's body outline.\n`,
  );
  console.log(`Converted ${index.length} of ${total} footprints into ${OUT} (${Object.keys(skipped).length} skipped).`);
} finally {
  cleanup();
}

/** "1-16" when the numbered pads are exactly 1…n, else the sorted distinct numbers joined by commas. */
function padSpec(def: FootprintDef): string {
  const numbers = [...new Set(def.pads.map((p) => p.number).filter(Boolean))];
  const n = numbers.length;
  if (n > 0 && numbers.every((x) => /^\d+$/.test(x)) && Math.max(...numbers.map(Number)) === n && Math.min(...numbers.map(Number)) === 1) return `1-${n}`;
  return numbers.sort((a, b) => a.localeCompare(b, 'en', { numeric: true })).join(',');
}
