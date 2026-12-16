import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { makeRepo, rcc, rccAsync, sessionDir, readJson } from './helpers.mjs';
import { v4 } from './fixtures/annotations-v4.mjs';

// A fake Jira: ORG-1 epic > ORG-2 story > ORG-3 task (reviewed) and ORG-4 task; ORG-5 is another story under the epic;
// ORG-3 blocks ORG-9, which lives under ORG-8 (a different tree) and has a link of its own that must not be followed.
const issues = {
  'ORG-1': { type: 'Epic', summary: 'Show why values are blank', status: 'Dev', parent: null },
  'ORG-2': { type: 'Story', summary: 'Indicate errors', status: 'To Do', parent: 'ORG-1', description: 'As an admin I want to see errors.' },
  'ORG-3': { type: 'Task', summary: 'Store the state', status: 'Code Review', parent: 'ORG-2', description: 'Store it.', links: [{ dir: 'outward', name: 'blocks', key: 'ORG-9' }] },
  'ORG-4': { type: 'Task', summary: 'Expose the state', status: 'In progress', parent: 'ORG-2', links: [{ dir: 'inward', name: 'is blocked by', key: 'ORG-3' }] },
  'ORG-5': { type: 'Story', summary: 'Another story', status: 'To Do', parent: 'ORG-1' },
  'ORG-7': { type: 'Task', summary: 'Lonely task', status: 'To Do', parent: null },
  'ORG-8': { type: 'Epic', summary: 'Other work', status: 'Done', parent: null },
  'ORG-10': { type: 'Task', summary: 'Links to a restricted ticket', status: 'To Do', parent: null, links: [{ dir: 'outward', name: 'relates to', key: 'ORG-404' }] },
  'ORG-9': { type: 'Task', summary: 'Parent reads', status: 'Shipped', parent: 'ORG-8', links: [{ dir: 'outward', name: 'relates to', key: 'ORG-50' }] },
};
const state = { fail: false, html: false, hits: [] };
const body = (k) => {
  const i = issues[k];
  return { key: k, fields: { summary: i.summary, status: { name: i.status }, issuetype: { name: i.type }, parent: i.parent ? { key: i.parent } : undefined, updated: '2026-12-15T10:00:00.000+0000', description: i.description || null,
    comment: { comments: [] }, issuelinks: (i.links || []).map((l) => ({ type: { name: l.name, inward: l.name, outward: l.name }, [l.dir + 'Issue']: { key: l.key } })) } };
};
let server, base, repo, sess;
before(async () => {
  server = http.createServer((req, res) => {
    state.hits.push(req.url);
    if (state.fail) { res.writeHead(500); return res.end('boom'); }
    if (state.html) { res.setHeader('content-type', 'text/html'); return res.end('<html>log in</html>'); }
    const u = new URL(req.url, 'http://x'), m = /^\/rest\/api\/3\/issue\/([^/]+)$/.exec(u.pathname);
    res.setHeader('content-type', 'application/json');
    if (m && issues[m[1]]) return res.end(JSON.stringify(body(m[1])));
    if (u.pathname === '/rest/api/3/search/jql') {
      const p = /parent\s*=\s*"?([A-Z]+-\d+)/.exec(u.searchParams.get('jql') || '');
      return res.end(JSON.stringify({ issues: Object.keys(issues).filter((k) => p && issues[k].parent === p[1]).map(body) }));
    }
    res.writeHead(404); res.end('{}');
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  base = 'http://127.0.0.1:' + server.address().port;
  repo = makeRepo();
  rcc(['skeleton'], { cwd: repo.dir, home: repo.home });
  sess = sessionDir(repo.home);
});
after(() => server.close());
const env = () => ({ JIRA_BASE_URL: base, JIRA_EMAIL: 'a@example.com', JIRA_API_TOKEN: 'x' });
const work = (args, extra = {}) => rccAsync(['work', ...args], { cwd: repo.dir, home: repo.home, env: env(), ...extra });
const ticket = (k) => readJson(path.join(repo.home, 'tickets', k, 'ticket.json'));

test('fetches parents, siblings and one hop of links', async () => {
  state.hits = [];
  const r = await work(['ORG-3']);
  assert.equal(r.code, 0, r.err + r.out);
  for (const k of ['ORG-1', 'ORG-2', 'ORG-3', 'ORG-4', 'ORG-5', 'ORG-9']) assert.match(r.out, new RegExp('^' + k + ' \\|', 'm'), k);
  assert.match(r.out, /^ORG-9 \|.*\(from other work\)/m);
  assert.doesNotMatch(r.out, /^ORG-50 /m);
  assert.doesNotMatch(r.out, /^ORG-4 \|.*from other work/m);
  assert.ok(!state.hits.some((u) => u.includes('ORG-50')), 'the link of a linked ticket is not followed');
  assert.match(r.out, /No saved map/);
});

test('saves updated time on each ticket and keeps a full copy when a light one arrives', async () => {
  assert.equal(ticket('ORG-4').updated, '2026-12-15T10:00:00.000+0000');
  assert.equal(ticket('ORG-2').description, 'As an admin I want to see errors.');
  await work(['ORG-3']);
  assert.equal(ticket('ORG-2').description, 'As an admin I want to see errors.', 'a second run keeps the description');
});

test('no jira env prints guidance', async () => {
  const r = await work(['ORG-3'], { env: { JIRA_BASE_URL: '', JIRA_EMAIL: '', JIRA_API_TOKEN: '' } });
  assert.equal(r.code, 0);
  assert.match(r.out, /^NO_JIRA_ENV/);
  assert.match(r.out, /work save/);
});

test('work save accepts tickets on stdin and lists them', async () => {
  const r = await work(['save', 'ORG-31'], { env: { JIRA_BASE_URL: '' }, input: JSON.stringify([
    { key: 'ORG-30', type: 'Epic', summary: 'Big', status: 'Dev', parent: null },
    { key: 'ORG-31', type: 'Task', summary: 'Mine', status: 'Review', parent: 'ORG-30', updated: '2026-12-01T00:00:00Z' },
    { key: 'ORG-32', type: 'Task', summary: 'Next', status: 'To Do', parent: 'ORG-30' }]) });
  assert.equal(r.code, 0, r.err + r.out);
  for (const k of ['ORG-30', 'ORG-31', 'ORG-32']) assert.match(r.out, new RegExp('^' + k + ' \\|', 'm'));
  assert.equal(ticket('ORG-31').updated, '2026-12-01T00:00:00Z');
});

const mapFile = (k) => path.join(repo.home, 'work', k, 'map.json');
function build(an) { fs.writeFileSync(path.join(sess, 'annotations.json'), JSON.stringify(an)); return rcc(['build'], { cwd: repo.dir, home: repo.home }); }

test('build saves the map without here and keeps the previous one', async () => {
  const an = v4(); an.work.key = 'ORG-1';
  assert.equal(build(an).code, 0);
  const m = readJson(mapFile('ORG-1'));
  assert.equal(m.steps.length, 3);
  assert.ok(m.steps.every((s) => !('here' in s)));
  assert.equal(m.title, 'Show why values are blank');
  an.work.steps[0].label = 'Changed label';
  build(an);
  assert.equal(readJson(path.join(repo.home, 'work', 'ORG-1', 'map.prev.json')).steps[0].label, 'Read values from a parent');
  assert.equal(readJson(mapFile('ORG-1')).steps[0].label, 'Changed label');
});

test('a saved map is shown by work', async () => {
  const r = await work(['ORG-3']);
  assert.match(r.out, /Saved map from .*, 3 steps/);
  assert.match(r.out, /Store why a value is blank/);
});

test('refresh keeps corrected steps and updates statuses', async () => {
  const m = readJson(mapFile('ORG-1'));
  m.steps[0] = { label: 'My corrected label', ticket: 'ORG-4', status: 'Old', updated: 'then', source: 'ticket', corrected: true };
  m.steps[1] = { label: 'Plain step', ticket: 'ORG-2', status: 'Old', updated: 'then', source: 'ticket' };
  fs.writeFileSync(mapFile('ORG-1'), JSON.stringify(m));
  const r = await work(['ORG-3', '--refresh']);
  assert.equal(r.code, 0, r.err);
  const after = readJson(mapFile('ORG-1'));
  assert.equal(after.steps[0].label, 'My corrected label');
  assert.equal(after.steps[0].corrected, true);
  assert.equal(after.steps[0].status, 'In progress');
  assert.equal(after.steps[0].updated, '2026-12-15T10:00:00.000+0000');
  assert.equal(after.steps[1].label, 'Plain step');
  assert.equal(after.steps[1].status, 'To Do');
});

test('ticket with no parent is its own top', async () => {
  const r = await work(['ORG-7']);
  assert.equal(r.code, 0, r.err);
  assert.match(r.out, /^ORG-7 \|/m);
  assert.match(r.out, /top: ORG-7/);
  const an = v4(); an.work.key = 'ORG-7'; build(an);
  assert.ok(fs.existsSync(mapFile('ORG-7')));
});

test('jira error prints one line and saves nothing', async () => {
  state.fail = true;
  const before = fs.existsSync(path.join(repo.home, 'tickets', 'ORG-5')) ? fs.statSync(path.join(repo.home, 'tickets', 'ORG-5', 'ticket.json')).mtimeMs : 0;
  const r = await work(['ORG-3']);
  state.fail = false;
  assert.notEqual(r.code, 0);
  assert.equal(r.err.trim().split('\n').length, 1);
  assert.match(r.err, /Jira answered 500/);
  const afterT = fs.statSync(path.join(repo.home, 'tickets', 'ORG-5', 'ticket.json')).mtimeMs;
  assert.equal(afterT, before, 'no ticket was rewritten');
});

test('build still works with no work key at all', async () => {
  const an = v4(); delete an.work; assert.equal(build(an).code, 0);
});

test('an unreachable Jira prints one line and saves nothing', async () => {
  const r = await work(['ORG-3'], { env: { ...env(), JIRA_BASE_URL: 'http://127.0.0.1:1' } });
  assert.notEqual(r.code, 0);
  assert.equal(r.err.trim().split('\n').length, 1, r.err);
});

test('a reply that is not JSON prints one line', async () => {
  state.html = true;
  const r = await work(['ORG-3']);
  state.html = false;
  assert.notEqual(r.code, 0);
  assert.equal(r.err.trim().split('\n').length, 1, r.err);
});

test('a linked ticket that cannot be read is skipped, not fatal', async () => {
  const r = await work(['ORG-10']);
  assert.equal(r.code, 0, r.err + r.out);
  assert.match(r.out, /^ORG-10 \|/m);
  assert.match(r.out, /ORG-404/);
  assert.match(r.out, /could not read/i);
});
