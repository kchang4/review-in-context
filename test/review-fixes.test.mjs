// Fixes from the final whole-branch review.
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { makeRepo, rcc, sessionDir, readJson } from './helpers.mjs';
import { v4, withFiles } from './fixtures/annotations-v4.mjs';

const git = (dir, ...a) => execFileSync('git', a, { cwd: dir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
function repoWith(base, change) { // base and change: { path: text }
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rcc-fx-')), home = fs.mkdtempSync(path.join(os.tmpdir(), 'rcc-fxh-'));
  const w = (p, s) => { fs.mkdirSync(path.dirname(path.join(dir, p)), { recursive: true }); fs.writeFileSync(path.join(dir, p), s); };
  git(dir, 'init', '-q', '-b', 'main'); git(dir, 'config', 'user.email', 't@e.com'); git(dir, 'config', 'user.name', 't');
  Object.entries(base).forEach(([p, s]) => w(p, s)); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'base');
  git(dir, 'checkout', '-q', '-b', 'feature'); Object.entries(change).forEach(([p, s]) => w(p, s)); git(dir, 'add', '-A'); git(dir, 'commit', '-q', '-m', 'f');
  rcc(['skeleton'], { cwd: dir, home });
  return { dir, home, sess: sessionDir(home) };
}
const lines = (n, pre = 'a') => Array.from({ length: n }, (_, i) => `${pre}${i + 1}();`).join('\n') + '\n';

test('a two-line edit shared by two files is not a group', () => {
  const base = { 'src/p/one.js': 'import a from "a";\nimport b from "b";\nx();\n', 'src/q/two.js': 'import a from "a";\nimport b from "b";\ny();\n' };
  const change = { 'src/p/one.js': 'import a2 from "a2";\nimport b2 from "b2";\nx();\n', 'src/q/two.js': 'import a2 from "a2";\nimport b2 from "b2";\ny();\n' };
  const r = repoWith(base, change);
  assert.equal((readJson(path.join(r.sess, 'skeleton.json')).groups || []).length, 0);
});

test('a file is dimmed only if it matches the file to read, not just the group first file', () => {
  const sh = (a, b) => Array.from({ length: 10 }, (_, i) => `step${i + 1}();`).slice(a, b).join('\n');
  const mk = (extra) => '// h\n' + extra + '\n';
  const base = { 'src/aaa.js': '// h\n', 'src/bbb.js': '// h\n', 'src/ccc.js': '// h\n' };
  const change = {
    'src/aaa.js': mk(sh(0, 10)),
    'src/bbb.js': mk(sh(0, 8) + '\nonlyB1();\nonlyB2();'),
    'src/ccc.js': mk(sh(2, 10) + '\nonlyC1();\nonlyC2();'),
  };
  const r = repoWith(base, change);
  const g = readJson(path.join(r.sess, 'skeleton.json')).groups;
  assert.equal(g.length, 1, JSON.stringify(g));
  const paths = ['src/aaa.js', 'src/bbb.js', 'src/ccc.js'];
  const an = withFiles({ version: 4, systems: [{ id: 'api', name: 'API' }], story: { steps: [{ id: 'rep', system: 'api', label: 'Copies', role: 'repeated', files: paths, short: 's',
    group: { read: ['src/ccc.js'], members: [{ name: 'b', files: ['src/bbb.js'] }, { name: 'a', files: ['src/aaa.js'] }], note: 'n', differs: [] } }], handoffs: [] }, files: {}, entities: {} }, paths);
  fs.writeFileSync(path.join(r.sess, 'annotations.json'), JSON.stringify(an));
  const b = rcc(['build'], { cwd: r.dir, home: r.home });
  const data = readJson(path.join(r.sess, 'data.json'));
  const f = (p) => data.files.find((x) => x.path === p);
  assert.equal(f('src/bbb.js').dim, undefined, 'bbb shares only 60% with ccc: ' + b.out);
  assert.ok(f('src/bbb.js').sameAs);
});

const { dir, home } = makeRepo();
rcc(['skeleton'], { cwd: dir, home });
const sess = sessionDir(home);
function build(an) {
  fs.writeFileSync(path.join(sess, 'annotations.json'), JSON.stringify(an));
  const r = rcc(['build'], { cwd: dir, home });
  return { ...r, text: r.out + r.err, brief: fs.existsSync(path.join(sess, 'brief', 'INDEX.md')) };
}
const shapes = {
  'work.steps entries that are not objects': (a) => { a.work.steps = ['a', null]; },
  'ticketVsCode.items entries that are not objects': (a) => { a.ticketVsCode.items = ['a']; },
  'ticketVsCode.items with nulls': (a) => { a.ticketVsCode.items = [null, null]; },
  'example.scenario a string': (a) => { a.example.scenario = 'Given x'; },
  'example.extras with a null': (a) => { a.example.extras = [null]; },
  'example.table a string': (a) => { a.example.table = 'x'; },
  'group.members a string': (a) => { a.story.steps.find((s) => s.id === 'rep').group.members = 'x'; },
};
for (const [name, mutate] of Object.entries(shapes)) {
  test('malformed ' + name + ' warns and the build still finishes', () => {
    const an = v4(); mutate(an);
    const r = build(an);
    assert.ok(r.brief, 'brief written: ' + r.text.slice(-400));
    assert.match(r.text, /work\.steps|ticketVsCode|example\.|group\.members/i);
    assert.doesNotMatch(r.text, /TypeError|at .*rcc\.mjs/);
    const data = readJson(path.join(sess, 'data.json'));
    (data.ticketVsCode ? data.ticketVsCode.items : []).forEach((x) => assert.equal(typeof x, 'object'));
    (data.work ? data.work.steps : []).forEach((x) => assert.ok(x && typeof x === 'object'));
    if (data.example) { assert.ok(Array.isArray(data.example.scenario || [])); assert.ok((data.example.extras || []).every((x) => x && typeof x === 'object')); }
  });
}
