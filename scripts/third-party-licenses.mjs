// Writes two files about every npm and Rust (cargo) package that ends up in the app:
// - docs/licenses/third-party.md: the list (version, declared licence, source);
// - docs/licenses/THIRD-PARTY-LICENSES.txt: the full licence texts (each package's own licence
//   files, the font and wallpaper licences, and the standard text of every licence named),
//   shipped inside the macOS app next to LICENSE and NOTICE (src-tauri/tauri.conf.json resources).
// One-off maintenance script, no dependencies:
//   node scripts/third-party-licenses.mjs
// Re-run it after dependency changes (needs `npm ci` done and cargo on PATH).
// npm: packages in package-lock.json not marked dev (what the web build can bundle).
// cargo: normal (runtime) dependencies of the workspace crates for the two macOS targets;
// build scripts, proc macros and dev dependencies are not shipped and are left out.

import { execFileSync } from 'node:child_process';
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const out = join(root, 'docs/licenses/third-party.md');
const textsOut = join(root, 'docs/licenses/THIRD-PARTY-LICENSES.txt');
// Standard licence texts by SPDX id (from spdx/license-list-data v3.29.0), used for licences
// named by a package that ships no licence file of its own, and for the CC BY-SA 3.0 fonts.
const standardDir = join(root, 'docs/licenses/texts');
// Licence files inside a package: LICENSE, LICENSE-MIT, LICENCE.md, COPYING, UNLICENSE, NOTICE...
const LICENSE_FILE = /^(licen[cs]e|copying|unlicense|notice)/i;

// Licences we accept without asking (SPDX ids); anything else is listed under "Needs a look".
const PERMISSIVE = new Set([
  '0BSD',
  'Apache-2.0',
  'Apache-2.0 WITH LLVM-exception',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'BSL-1.0',
  'CC0-1.0',
  'ISC',
  'MIT',
  'MIT-0',
  'Unicode-3.0',
  'Unicode-DFS-2016',
  'Unlicense',
  'Zlib',
]);

/** True when an SPDX expression can be used under permissive terms only. */
function permissive(expr) {
  if (!expr) return false;
  const e = expr.replace(/[()]/g, ' ').replace(/\s+/g, ' ').trim();
  // "A OR B": one permissive choice is enough. "A AND B": all parts must be.
  return e
    .split(/ OR | ?\/ ?/)
    .some((alt) => alt.split(' AND ').every((part) => PERMISSIVE.has(part.trim())));
}

function npmPackages() {
  const lock = JSON.parse(readFileSync(join(root, 'package-lock.json'), 'utf8'));
  const rows = [];
  for (const [path, info] of Object.entries(lock.packages)) {
    if (!path || info.dev || info.link) continue;
    const pkg = JSON.parse(readFileSync(join(root, path, 'package.json'), 'utf8'));
    const repo = typeof pkg.repository === 'string' ? pkg.repository : pkg.repository?.url;
    const author = typeof pkg.author === 'string' ? pkg.author : pkg.author?.name;
    rows.push({
      name: pkg.name,
      version: pkg.version,
      license: typeof pkg.license === 'string' ? pkg.license : (pkg.license?.type ?? ''),
      source: repo ? repo.replace(/^git\+/, '').replace(/\.git$/, '') : '',
      dir: join(root, path),
      authors: author ? [author] : [],
      registry: `https://www.npmjs.com/package/${pkg.name}/v/${pkg.version}`,
    });
  }
  return rows;
}

function cargoPackages() {
  const seen = new Map();
  for (const target of ['aarch64-apple-darwin', 'x86_64-apple-darwin']) {
    const meta = JSON.parse(
      execFileSync(
        'cargo',
        ['metadata', '--format-version', '1', '--locked', '--filter-platform', target],
        { cwd: join(root, 'src-tauri'), encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 },
      ),
    );
    const byId = new Map(meta.packages.map((p) => [p.id, p]));
    const nodes = new Map(meta.resolve.nodes.map((n) => [n.id, n]));
    const members = new Set(meta.workspace_members);
    const todo = [...members];
    const reached = new Set(todo);
    while (todo.length) {
      const node = nodes.get(todo.pop());
      for (const dep of node?.deps ?? []) {
        // Only normal (runtime) edges: dep_kinds kind null. Build and dev edges are not shipped.
        if (!dep.dep_kinds.some((k) => k.kind === null)) continue;
        if (byId.get(dep.pkg)?.targets.every((t) => t.kind.includes('proc-macro'))) continue;
        if (!reached.has(dep.pkg)) {
          reached.add(dep.pkg);
          todo.push(dep.pkg);
        }
      }
    }
    for (const id of reached) {
      if (members.has(id)) continue;
      const p = byId.get(id);
      seen.set(`${p.name}@${p.version}`, {
        name: p.name,
        version: p.version,
        license: p.license ?? (p.license_file ? `see ${p.license_file}` : ''),
        source: p.repository ?? '',
        dir: dirname(p.manifest_path),
        authors: p.authors ?? [],
        registry: `https://crates.io/crates/${p.name}/${p.version}`,
      });
    }
  }
  return [...seen.values()];
}

const byName = (a, b) => a.name.localeCompare(b.name) || a.version.localeCompare(b.version);
const line = (r) =>
  `- ${r.name} ${r.version}: ${r.license || 'no licence declared'}${r.source ? ` (<${r.source}>)` : ''}`;

const npm = npmPackages().sort(byName);
const cargo = cargoPackages().sort(byName);
const flagged = [...npm, ...cargo].filter((r) => !permissive(r.license));

const text = `# Third-party licences

Generated by \`node scripts/third-party-licenses.mjs\`; do not edit by hand. It lists every npm and
Rust (cargo) package that ends up in the app, with the licence the package declares. Each package
stays under its own licence; their full licence texts are in
[THIRD-PARTY-LICENSES.txt](THIRD-PARTY-LICENSES.txt), which the macOS app ships in
\`Engine XP.app/Contents/Resources/\` next to LICENSE and NOTICE. See also
[NOTICE](../../NOTICE) for material in this repository that is not under its MIT licence.

## Needs a look

Licences not on the permissive list (MIT, Apache-2.0, BSD, ISC, Zlib, Unicode and similar) or not
declared:

${flagged.length ? flagged.map(line).join('\n') : 'None.'}

## npm (web desktop, ${npm.length} packages)

${npm.map(line).join('\n')}

## cargo (macOS app, runtime dependencies, ${cargo.length} crates)

${cargo.map(line).join('\n')}
`;

writeFileSync(out, text);

// ---- Full licence texts -------------------------------------------------------------------

/** SPDX ids named in a licence expression ("(MIT OR Apache-2.0) AND Unicode-3.0", "MIT/Apache-2.0"). */
function spdxIds(expr) {
  return (expr ?? '')
    .replace(/[()/]/g, ' ')
    .split(/\s+/)
    .filter((t) => t && !['OR', 'AND', 'WITH'].includes(t));
}

function standardText(id) {
  const file = join(standardDir, `${id}.txt`);
  if (!existsSync(file)) {
    throw new Error(
      `no standard text for licence "${id}": add docs/licenses/texts/${id}.txt ` +
        `(from https://github.com/spdx/license-list-data/tree/main/text)`,
    );
  }
  return readFileSync(file, 'utf8').trimEnd();
}

const rule = (ch, title) => `${title}\n${ch.repeat(Math.min(title.length, 100))}`;
const who = (r) => `${r.name} ${r.version}`;
// Same text with other line wrapping or trailing spaces counts as the same text.
const sameKey = (t) => t.replace(/\s+/g, ' ').trim();

// Each package's own licence files, one copy per distinct text, with the packages that carry it.
const byText = new Map();
const noFile = [];
for (const r of [...npm, ...cargo]) {
  const files = readdirSync(r.dir)
    .filter((f) => LICENSE_FILE.test(f))
    .sort();
  if (!files.length) {
    noFile.push(r);
    continue;
  }
  for (const f of files) {
    const body = readFileSync(join(r.dir, f), 'utf8').replace(/\r\n?/g, '\n').trimEnd();
    const key = sameKey(body);
    if (!byText.has(key)) byText.set(key, { body, users: [] });
    byText.get(key).users.push(`${who(r)} (${f})`);
  }
}

// Every licence named anywhere, plus CC BY-SA 3.0 for the XP.css pixel fonts.
const named = new Set(['CC-BY-SA-3.0']);
for (const r of [...npm, ...cargo]) for (const id of spdxIds(r.license)) named.add(id);
const standard = [...named].sort().map((id) => ({ id, body: standardText(id) }));

const fontDir = join(root, 'node_modules/xp.css/gui/fonts/src');
const fontStatements = readdirSync(fontDir)
  .sort()
  .map((d) => readFileSync(join(fontDir, d, 'license.txt'), 'utf8').trimEnd());
const unsplash = readFileSync(join(root, 'docs/licenses/unsplash-license.md'), 'utf8').trimEnd();

// MPL licences (section 3.2(a) of MPL-2.0) require telling recipients of the executable where
// the source code is: list every package that names an MPL licence, with its source.
const mpl = [...npm, ...cargo].filter((r) => spdxIds(r.license).some((id) => /^MPL-/.test(id)));
const mplLines = mpl
  .map(
    (r) =>
      `- ${who(r)} (${r.license}): ${r.registry}${r.source ? `\n  repository: ${r.source}` : ''}`,
  )
  .join('\n');
const sourceNote = mpl.length
  ? `Engine XP uses these packages unmodified. The source code of each one, at the version built
into the app, is on crates.io (cargo) or npmjs.com (npm). The packages under the Mozilla Public
License (MPL) and where their source code is:
${mplLines}`
  : `Engine XP uses these packages unmodified. The source code of each one, at the version built
into the app, is on crates.io (cargo) or npmjs.com (npm).`;

const texts = `${rule('=', 'Engine XP: third-party licence texts')}

Generated by \`node scripts/third-party-licenses.mjs\` from the project's lock files; do not edit
by hand. In the macOS app this file is in Engine XP.app/Contents/Resources/, next to:
- LICENSE: Engine XP's own licence (MIT);
- NOTICE: the material in the app that is not under that licence.

This file holds the full licence texts of everything else the app ships: the pixel fonts and the
default wallpaper (part 1), the ${npm.length} npm and ${cargo.length} cargo packages built into it
(part 2, each package's own licence files) and the standard text of every licence they name
(part 3). The list of packages with versions is docs/licenses/third-party.md in the source.

${sourceNote}

${rule('=', '1. Fonts and wallpaper')}

${rule('-', 'XP.css pixel fonts: "Pixelated MS Sans Serif" (regular and bold)')}

Shipped with XP.css (ms_sans_serif*.woff/.woff2). The licence statements from XP.css's package
(gui/fonts/src/*/license.txt):

${fontStatements.join('\n\n')}

The full licence text (Creative Commons Attribution-ShareAlike 3.0 Unported) is under
"CC-BY-SA-3.0" in part 3.

${rule('-', '"Perfect DOS VGA 437 Win" by Zeh Fernando')}

Shipped with XP.css (PerfectDOSVGA437Win.woff/.woff2). The font ships without a licence file;
its author wrote "this font is free to use in whatever you want" (dafont.com font page comments,
2014-09-16, checked 2026-12-29,
https://www.dafont.com/font-comment.php?file=perfect_dos_vga_437).

${rule('-', 'Default wallpaper: Unsplash License')}

${unsplash}

${rule('=', '2. Package licence files')}

Each text below is copied from the packages listed above it. Packages that ship no licence file
of their own are under the standard text of the licence they declare (part 3):

${noFile.map((r) => `- ${who(r)}: ${r.license || 'no licence declared'}${r.authors.length ? `; authors: ${r.authors.join(', ')}` : ''}`).join('\n')}

${[...byText.values()]
  .map(
    ({ body, users }, i) =>
      `${rule('-', `Text ${i + 1}, used by:`)}\n${users.map((u) => `- ${u}`).join('\n')}\n\n${body}`,
  )
  .join('\n\n')}

${rule('=', '3. Standard licence texts')}

${standard.map(({ id, body }) => `${rule('-', id)}\n\n${body}`).join('\n\n')}
`;

writeFileSync(textsOut, texts);
console.log(
  `wrote ${out}: ${npm.length} npm, ${cargo.length} cargo, ${flagged.length} need a look`,
);
console.log(
  `wrote ${textsOut}: ${byText.size} package licence texts, ${noFile.length} packages without ` +
    `a licence file, ${standard.length} standard texts`,
);
