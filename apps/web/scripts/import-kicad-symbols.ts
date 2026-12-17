/**
 * Converts the official KiCad symbol library into CircuitForge parts.
 *
 *   pnpm symbols:kicad                      # clones the pinned release below
 *   pnpm symbols:kicad --source <checkout>  # or converts a local checkout of it
 *
 * Output (apps/web/public/kicad-symbols/<version>/, not in git):
 * sym/<Library>/<Name>.json with one stored symbol each (added to a project
 * when it's used), index.json for search, the library's LICENSE.md, an
 * attribution README and skipped.json. The parts have pins and drawings and
 * no simulation model. The KiCad libraries are CC-BY-SA 4.0 with an exception
 * for designs made with them; the converted collection is redistributed
 * under the same license, with its attribution.
 */
import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { convertKicadSymbolFiles } from '@circuitforge/component-library';

const VERSION = '10.0.7';
const COMMIT = 'e1bb0a65cb243525367c5dc7294665b9fd57fc4d';
const REPO = 'https://gitlab.com/kicad/libraries/kicad-symbols.git';
const OUT = resolve(import.meta.dirname, '../public/kicad-symbols', VERSION);

/** Libraries left out, and why. */
const LEFT_OUT: Record<string, string> = {
  Simulation_SPICE: 'SPICE simulation symbols: imported they would have no simulation; use CircuitForge’s simulated sources and parts',
  power: 'power symbols: use CircuitForge’s ground and power ports',
};

function checkout(): { dir: string; cleanup: () => void } {
  const i = process.argv.indexOf('--source');
  if (i > 0 && process.argv[i + 1]) return { dir: resolve(process.argv[i + 1]!), cleanup: () => {} };
  const dir = mkdtempSync(join(tmpdir(), 'kicad-symbols-'));
  console.log(`Cloning ${REPO} @ ${VERSION} …`);
  execFileSync('git', ['clone', '--quiet', '--depth', '1', '--branch', VERSION, REPO, dir], { stdio: 'inherit' });
  return { dir, cleanup: () => rmSync(dir, { recursive: true, force: true }) };
}

const { dir, cleanup } = checkout();
try {
  const commit = execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD']).toString().trim();
  if (commit !== COMMIT) throw new Error(`expected KiCad symbols ${VERSION} at ${COMMIT}, found ${commit}`);
  rmSync(OUT, { recursive: true, force: true });
  mkdirSync(join(OUT, 'sym'), { recursive: true });

  const libraries = readdirSync(dir)
    .filter((d) => d.endsWith('.kicad_symdir'))
    .map((d) => d.replace(/\.kicad_symdir$/, ''))
    .filter((l) => !LEFT_OUT[l])
    .sort();
  /** name, library, short description, pin count, footprint named by the symbol, keywords. */
  const index: [string, number, string, number, string, string][] = [];
  const skipped: Record<string, string> = {};
  const reasons: Record<string, number> = {};
  let total = 0;
  for (const [libIndex, library] of libraries.entries()) {
    const folder = join(dir, `${library}.kicad_symdir`);
    // One file per symbol; they're converted together so "extends" finds parents in other files.
    const files = readdirSync(folder)
      .filter((f) => f.endsWith('.kicad_sym'))
      .sort()
      .map((f) => ({ label: `${library}/${f}`, text: readFileSync(join(folder, f), 'utf8') }));
    total += files.length;
    const { symbols, skipped: why } = convertKicadSymbolFiles(files, {
      maxSymbols: 100_000,
      source: `KiCad symbol library ${VERSION} (${library}), © the KiCad library contributors, CC-BY-SA 4.0 with the KiCad libraries exception; converted by CircuitForge: pins and drawing as in KiCad, no simulation model.`,
    });
    for (const s of why) {
      skipped[`${library}:${s.name}`] = s.reason;
      const kind = s.reason.replace(/"[^"]*"/g, '"…"').replace(/\d+/g, 'n');
      reasons[kind] = (reasons[kind] ?? 0) + 1;
    }
    mkdirSync(join(OUT, 'sym', library), { recursive: true });
    for (const s of symbols) {
      if (s.name.includes('/') || s.name.startsWith('.')) throw new Error(`unsafe symbol name ${s.name}`);
      writeFileSync(join(OUT, 'sym', library, `${s.name}.json`), JSON.stringify(s));
      index.push([s.name, libIndex, s.description.slice(0, 120), s.pins.length, s.footprint ?? '', s.keywords.join(' ')]);
    }
  }
  for (const [library, reason] of Object.entries(LEFT_OUT)) skipped[`${library}:*`] = reason;
  writeFileSync(join(OUT, 'index.json'), JSON.stringify({ version: VERSION, commit: COMMIT, libraries, symbols: index }));
  writeFileSync(join(OUT, 'skipped.json'), JSON.stringify({ count: Object.keys(skipped).length, reasons, skipped }, null, 1));
  copyFileSync(join(dir, 'LICENSE.md'), join(OUT, 'LICENSE.md'));
  writeFileSync(
    join(OUT, 'README.md'),
    `# KiCad symbols (converted)\n\nThese files are the official KiCad symbol library, release ${VERSION} (commit ${COMMIT},\n${REPO.replace(/\.git$/, '')}), converted to CircuitForge parts by\n\`apps/web/scripts/import-kicad-symbols.ts\`.\n\nThe KiCad libraries are © the KiCad library contributors and licensed under CC-BY-SA 4.0 with the\nKiCad libraries exception (see LICENSE.md): designs and generated files made with them carry no\nlicense obligation; this converted collection is redistributed under the same license.\n\nConverted ${index.length} of ${total} symbols (libraries left out: ${Object.keys(LEFT_OUT).join(', ')}). Each part has KiCad's pins\n(pin numbers are pad numbers) and drawing, and no simulation model: analog simulation leaves it out\nwith a warning. Symbols with several units (gates of one package) are drawn as one part with the units\nside by side, labelled A, B, …; De Morgan alternative drawings are not included. Skipped symbols and\nwhy are in skipped.json.\n`,
  );
  console.log(`Converted ${index.length} of ${total} symbols into ${OUT} (${Object.keys(skipped).length} skipped).`);
  for (const [r, c] of Object.entries(reasons).sort((a, b) => b[1] - a[1]).slice(0, 12)) console.log(`  ${c}\t${r}`);
} finally {
  cleanup();
}
