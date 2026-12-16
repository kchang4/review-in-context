// Test helpers: a throwaway git repo and a throwaway RCC_HOME, and a way to run rcc.mjs against them.
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const RCC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'rcc.mjs');
const git = (dir, ...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

export const TYPES = ['space', 'asset', 'location', 'observation', 'cost', 'item'];
const plural = (t) => t + 's';
const Cap = (t) => t[0].toUpperCase() + t.slice(1);

function baseFile(kind, t) {
  const lines = [`// ${kind} for ${t}`, `const ${t}Table = '${t}';`];
  for (let i = 1; i <= 18; i++) lines.push(`function ${kind}${Cap(t)}Step${i}() { return '${t}-${kind}-${i}'; }`);
  return lines.join('\n') + '\n';
}
function mapperAdd(t) {
  return [`  // states for ${t}`, `  ${t}StatesJson: parseStates(db.${t}_states_json),`, `  ${Cap(t)}Domain.states = ${plural(t)}.states;`,
    `  if (!${t}.states) ${t}.states = {};`, `  register('${t}-states');`, `  return ${t};`].join('\n') + '\n';
}
function repoAdd(t) {
  return Array.from({ length: 8 }, (_, i) => `  await this.${t}Repo.updateStates${i}(${plural(t)}, ${Cap(t)}Id);`).join('\n') + '\n';
}
const ODD = ['  // observation only: needs a cast', '  const row = view as unknown as Row;', '  warnOnce("view lacks the column");', '  return row.extra ?? {};'].join('\n') + '\n';

export function makeRepo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rcc-repo-'));
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'rcc-home-'));
  const w = (p, s) => { fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), s); };
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 't@example.com'); git(dir, 'config', 'user.name', 't');
  for (const t of TYPES) { w(`src/${t}/${t}.mapper.js`, baseFile('mapper', t)); w(`src/${t}/${t}.repository.js`, baseFile('repository', t)); }
  w('src/util/a.js', baseFile('a', 'util')); w('src/util/b.js', baseFile('b', 'other'));
  w('src/old/name.js', baseFile('name', 'thing'));
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'base');
  git(dir, 'checkout', '-q', '-b', 'feature');
  for (const t of TYPES) {
    fs.appendFileSync(path.join(dir, `src/${t}/${t}.mapper.js`), mapperAdd(t) + (t === 'observation' ? ODD : ''));
    fs.appendFileSync(path.join(dir, `src/${t}/${t}.repository.js`), repoAdd(t));
  }
  fs.appendFileSync(path.join(dir, 'src/util/a.js'), "import { x } from './x.js';\n");
  fs.appendFileSync(path.join(dir, 'src/util/b.js'), "import { x } from './x.js';\n");
  git(dir, 'mv', 'src/old/name.js', 'src/new_place_name.js');
  fs.appendFileSync(path.join(dir, 'src/new_place_name.js'), '// one line added\n');
  git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'feature');
  return { dir, home };
}

export function rcc(args, { cwd, home, input, env } = {}) {
  const r = spawnSync('node', [RCC, ...args], { cwd, input, encoding: 'utf8', env: { ...process.env, RCC_HOME: home, JIRA_BASE_URL: '', JIRA_EMAIL: '', JIRA_API_TOKEN: '', ...(env || {}) } });
  return { code: r.status, out: r.stdout || '', err: r.stderr || '' };
}

export function sessionDir(home) {
  const root = path.join(home, 'sessions');
  const ids = fs.readdirSync(root).sort();
  return path.join(root, ids[ids.length - 1]);
}
export const readJson = (p) => JSON.parse(fs.readFileSync(p, 'utf8'));

// For tests that host a fake server in this process: spawnSync would block it, so run rcc without blocking.
export function rccAsync(args, { cwd, home, input, env } = {}) {
  return new Promise((resolve) => {
    const c = spawn('node', [RCC, ...args], { cwd, env: { ...process.env, RCC_HOME: home, JIRA_BASE_URL: '', JIRA_EMAIL: '', JIRA_API_TOKEN: '', ...(env || {}) } });
    let out = '', err = '';
    c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { err += d; });
    c.on('close', (code) => resolve({ code, out, err }));
    c.stdin.end(input || '');
  });
}
