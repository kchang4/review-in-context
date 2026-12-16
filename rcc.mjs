#!/usr/bin/env node
// review-code-in-context helper. No dependencies. Needs Node 18+ and git; gh is optional.
// Commands: skeleton [base] | build | start [--no-open] | wait [seconds] | reply <id> | sessions | resume [id] | config | status | stop
// Sessions are saved under ~/.review-code-in-context/sessions/<id>/ (override with RCC_HOME).
import { execFileSync, execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import os from 'node:os';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const SELF = fileURLToPath(import.meta.url);
const HERE = path.dirname(SELF);
const HOME_DIR = process.env.RCC_HOME || path.join(os.homedir(), '.review-code-in-context');
const ARGV = process.argv.slice(2);
function takeFlag(name) { const i = ARGV.indexOf(name); if (i < 0) return null; const v = ARGV[i + 1]; ARGV.splice(i, 2); return v || ''; }
const SESSION_ARG = takeFlag('--session');
let OUT = '';
const P = (n) => path.join(OUT, n);
const MAX_ROWS = 200000; // the viewer only renders the rows near the viewport, so this just bounds the size of skeleton.json
// Identifies this copy of the helper and page, so `start` can replace a server that is still running older code.
const CODE_ID = crypto.createHash('sha1').update(fs.readFileSync(SELF)).update(attempt(() => fs.readFileSync(path.join(HERE, 'viewer.html')), '')).digest('hex').slice(0, 10);
const SKIP = [
  [/(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb|Cargo\.lock|poetry\.lock|Gemfile\.lock|composer\.lock)$/, 'lock file'],
  [/\.lock\.hcl$/, 'lock file'],
  [/\.(min\.js|min\.css|map|snap)$/, 'generated file'],
  [/(^|\/)(dist|build|node_modules|vendor|\.next|coverage)\//, 'generated or vendored folder'],
  [/\.(png|jpe?g|gif|webp|ico|pdf|zip|gz|woff2?|ttf|otf|mp4|mov)$/i, 'binary file'],
];

// Bump when annotations.json gains a requirement, so older files are flagged by build and resume.
// 2: every file needs a "flow".  3: every non-test change needs starts/uses (or startsNone/usesNone), plus this "version" field.
// 4: optional point, bigger picture, roles, example, not-in-this-PR and ticket-vs-code (older files still build, with a note).
const ANNOTATION_VERSION = 4, ANNOTATION_MIN = 3;
// Tests and docs need no hand-traced callers. A file can also say "kind": "test" or "docs" in annotations.json.
const LIGHT = [
  [/(^|\/)(__tests__|__mocks__|tests?|specs?|e2e|fixtures)\//i, 'test'],
  [/\.(test|spec)\.[cm]?[jt]sx?$/i, 'test'],
  [/(^|\/)test_[^/]*\.py$|_test\.(py|go|rb)$/i, 'test'],
  [/\.(md|mdx|rst|txt)$/i, 'docs'],
  [/(^|\/)docs?\//i, 'docs'],
];
const FLOW_LABEL_MAX = 40, FLOW_NOTE_MAX = 60;
const lightKind = (p) => (LIGHT.find(([re]) => re.test(p)) || [])[1] || '';

function run(cmd, args, input) {
  return execFileSync(cmd, args, { encoding: 'utf8', maxBuffer: 1 << 28, input, stdio: ['pipe', 'pipe', 'pipe'] });
}
const git = (...a) => run('git', a);
function attempt(fn, dflt) { try { return fn(); } catch { return dflt; } }
function readJSON(file, dflt) { return attempt(() => JSON.parse(fs.readFileSync(file, 'utf8')), dflt); }
function writeJSON(file, v) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(v)); }
function die(msg) { console.error('review-code-in-context: ' + msg); process.exit(1); }
function repoRoot() { return attempt(() => run('git', ['rev-parse', '--show-toplevel']).trim(), ''); }
function pointerFile(root) { return path.join(HOME_DIR, 'current', crypto.createHash('sha1').update(root).digest('hex').slice(0, 12)); }
function setPointer(root, id) { fs.mkdirSync(path.join(HOME_DIR, 'current'), { recursive: true }); fs.writeFileSync(pointerFile(root), id); }
function useSession(id) { OUT = path.join(HOME_DIR, 'sessions', id); if (!fs.existsSync(OUT)) die('no such session: ' + id + '. Run: sessions'); return id; }
function currentSession() {
  if (SESSION_ARG) return useSession(SESSION_ARG);
  const root = repoRoot();
  const id = root ? attempt(() => fs.readFileSync(pointerFile(root), 'utf8').trim(), '') : '';
  if (!id) die('no review session for this repository yet. Run skeleton to start one, or sessions to list them all.');
  return useSession(id);
}
function touchMeta(patch) { const m = Object.assign(readJSON(P('meta.json'), {}), patch || {}, { updatedAt: Date.now() }); writeJSON(P('meta.json'), m); return m; }
function listSessions() {
  const dir = path.join(HOME_DIR, 'sessions');
  return attempt(() => fs.readdirSync(dir), []).map((id) => readJSON(path.join(dir, id, 'meta.json'), null)).filter(Boolean).sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
}
function ago(t) {
  const s = Math.max(0, Math.round((Date.now() - (t || 0)) / 1000));
  if (s < 60) return s + ' second' + (s === 1 ? '' : 's') + ' ago';
  const m = Math.round(s / 60); if (m < 60) return m + ' minute' + (m === 1 ? '' : 's') + ' ago';
  const h = Math.round(m / 60); if (h < 48) return h + ' hour' + (h === 1 ? '' : 's') + ' ago';
  return Math.round(h / 24) + ' days ago';
}
function splitLines(text) { const a = text.split('\n'); if (a.length && a[a.length - 1] === '') a.pop(); return a.map((l) => l.replace(/\r$/, '')); }

function detectPr() {
  const j = attempt(() => JSON.parse(run('gh', ['pr', 'view', '--json', 'number,url,title,body,baseRefName,headRefName,headRefOid'])), null);
  if (!j) return null;
  j.repo = attempt(() => run('gh', ['repo', 'view', '--json', 'nameWithOwner', '-q', '.nameWithOwner']).trim(), '');
  return j;
}

// Suggest files that carry the same change (for example one mapper per record type). Deterministic and offline:
// take each file's changed lines, blank out the words that make its path different from the others (a record type's name
// in lower, Capitalised and plural form), and compare what is left. A file joins the first group whose first file it matches
// at 80% or more; files with fewer than 3 changed lines are never grouped, so a shared import line is not a "group".
const GROUP_MATCH = 0.8, GROUP_MIN_LINES = 3;
function pathWords(p) {
  const out = new Set();
  p.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length >= 3).forEach((w) => {
    out.add(w); out.add(w + 's'); out.add(w + 'es'); if (w.endsWith('es') && w.length > 4) out.add(w.slice(0, -2)); if (w.endsWith('s') && w.length > 3) out.add(w.slice(0, -1));
  });
  return [...out].sort((a, b) => b.length - a.length);
}
function normalisedChange(f) {
  const re = new RegExp(pathWords(f.path).map((w) => w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|'), 'gi');
  const set = new Set();
  for (const r of f.lines) if (r.k !== ' ') { const t = r.t.trim(); if (t) set.add(r.k + t.replace(re, '§')); }
  return set;
}
function matchShare(a, b) {
  if (!a.size || !b.size) return 0;
  let both = 0; for (const x of a) if (b.has(x)) both++;
  return both / Math.max(a.size, b.size);
}
function suggestGroups(files) {
  const groups = [];
  for (const f of files) {
    if (f.skipped || lightKind(f.path)) continue;
    const norm = normalisedChange(f), side = (k) => [...norm].filter((x) => x[0] === k).length;
    if (Math.max(side('+'), side('-')) < GROUP_MIN_LINES) continue; // a modified line counts once, not as a removal plus an addition
    const g = groups.find((x) => matchShare(x.norm, norm) >= GROUP_MATCH);
    if (g) { g.files.push(f.path); g.norms[f.path] = norm; g.share = Math.min(g.share, matchShare(g.norm, norm)); } else groups.push({ files: [f.path], norm, norms: { [f.path]: norm }, share: 1 });
  }
  const r2 = (n) => Math.round(n * 100) / 100;
  return groups.filter((g) => g.files.length >= 2).map((g, i) => {
    const files = g.files.slice().sort(), shares = {};
    files.forEach((a) => { shares[a] = {}; files.forEach((b) => { if (a !== b) shares[a][b] = r2(matchShare(g.norms[a], g.norms[b])); }); });
    return { id: 'g' + (i + 1), files, share: r2(g.share), shares };
  });
}

function skeleton(baseArg) {
  attempt(() => git('rev-parse', '--git-dir'), null) || die('run this inside a git repository.');
  const root = repoRoot();
  const earlier = listSessions().filter((m) => m.repoPath === root && !m.submitted);
  const id = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12) + '-' + crypto.randomBytes(2).toString('hex');
  OUT = path.join(HOME_DIR, 'sessions', id);
  fs.mkdirSync(OUT, { recursive: true });
  const pr = detectPr();
  const forceBase = ARGV.includes('--force-base');
  // A PR's own base wins over a base passed by hand: diffing a stacked PR against main pulls in the parent PR's changes.
  const useArg = baseArg && baseArg !== '--force-base' && (!pr || forceBase);
  const candidates = [useArg && baseArg, pr && 'origin/' + pr.baseRefName, pr && pr.baseRefName,
    attempt(() => git('symbolic-ref', '--short', 'refs/remotes/origin/HEAD').trim(), null), 'origin/main', 'origin/master', 'main', 'master'].filter(Boolean);
  const base = candidates.find((b) => attempt(() => git('rev-parse', '--verify', '--quiet', b + '^{commit}'), null));
  if (!base) die('could not find a base branch. Pass one, for example: skeleton origin/main');
  const mb = git('merge-base', base, 'HEAD').trim();
  const baseNote = pr && baseArg && baseArg !== '--force-base' && !forceBase && baseArg.replace(/^origin\//, '') !== pr.baseRefName
    ? 'NOTE: you passed ' + baseArg + ' but PR #' + pr.number + ' targets ' + pr.baseRefName + ', so that is the base used. Add --force-base to use ' + baseArg + ' anyway.\n' : '';
  const sha = git('rev-parse', 'HEAD').trim();
  const head = attempt(() => git('rev-parse', '--abbrev-ref', 'HEAD').trim(), 'HEAD');
  const parts = git('diff', '-M', '--name-status', '-z', mb, 'HEAD').split('\0').filter((s) => s !== '');
  const files = [];
  for (let i = 0; i < parts.length;) {
    const st = parts[i++];
    let oldPath = null, p;
    if (/^[RC]/.test(st)) { oldPath = parts[i++]; p = parts[i++]; } else { p = parts[i++]; }
    const status = st[0] === 'A' ? 'added' : st[0] === 'D' ? 'deleted' : st[0] === 'R' ? 'renamed' : 'modified';
    const f = { path: p, status, lines: [], changes: [], adds: 0, dels: 0 };
    if (oldPath && oldPath !== p) f.oldPath = oldPath;
    if (st[0] === 'R' && /^R\d+$/.test(st)) f.similarity = parseInt(st.slice(1), 10);
    const skip = SKIP.find(([re]) => re.test(p));
    if (skip) { f.skipped = skip[1]; files.push(f); continue; }
    let rows = [];
    if (status === 'added') {
      rows = splitLines(git('show', 'HEAD:' + p)).map((t, k) => ({ n: k + 1, k: '+', t }));
    } else if (status === 'deleted') {
      rows = splitLines(git('show', mb + ':' + p)).map((t, k) => ({ n: null, o: k + 1, k: '-', t }));
    } else {
      const d = git('diff', '-M', '-U1000000', mb, 'HEAD', '--', ...(oldPath ? [oldPath, p] : [p]));
      const at = d.indexOf('\n@@');
      if (at < 0) {
        rows = splitLines(git('show', 'HEAD:' + p)).map((t, k) => ({ n: k + 1, o: k + 1, k: ' ', t }));
      } else {
        let n = 0, o = 0;
        for (const raw of splitLines(d.slice(at + 1))) {
          const c = raw[0], t = raw.slice(1);
          if (c === '@' || c === '\\') continue;
          if (c === '+') rows.push({ n: ++n, k: '+', t });
          else if (c === '-') rows.push({ n: null, o: ++o, k: '-', t });
          else rows.push({ n: ++n, o: ++o, k: ' ', t });
        }
      }
    }
    if (rows.some((r) => r.t.includes('\0'))) { f.skipped = 'binary file'; files.push(f); continue; }
    if (rows.length > MAX_ROWS) { f.skipped = 'very large file (' + rows.length + ' lines)'; files.push(f); continue; }
    let cur = null;
    rows.forEach((r, k) => {
      if (r.k === ' ') return;
      if (r.k === '+') f.adds++; else f.dels++;
      if (cur && k - cur.endRow <= 3) cur.endRow = k; else { cur = { startRow: k, endRow: k }; f.changes.push(cur); }
    });
    // rows GitHub lets you attach a line comment to: changed lines and 3 lines of context either side
    for (const c of f.changes) for (let k = Math.max(0, c.startRow - 3); k <= Math.min(rows.length - 1, c.endRow + 3); k++) rows[k].c = 1;
    f.lines = rows;
    files.push(f);
  }
  files.sort((x, y) => (x.skipped ? 1 : 0) - (y.skipped ? 1 : 0));
  const groups = suggestGroups(files);
  const out = { groups, pr: { repo: pr ? pr.repo : '', number: pr ? pr.number : null, url: pr ? pr.url : '', title: pr ? pr.title : '', body: pr ? pr.body : '', base, head, sha, mergeBase: mb, prHeadSha: pr ? pr.headRefOid : '' }, files };
  writeJSON(P('skeleton.json'), out);
  touchMeta({ id, repoPath: root, repoName: path.basename(root), branch: head, base, sha, prNumber: pr ? pr.number : null, prTitle: pr ? pr.title : '', createdAt: Date.now(), files: files.length, analysed: false });
  setPointer(root, id);
  console.log('SESSION ' + id + '  (saved under ' + OUT + ')');
  if (baseNote) console.log(baseNote.trim());
  if (!pr) console.log('WARNING: no PR was detected, so the base was guessed (' + base + '). If this branch is stacked on another, pass its real base. If gh failed inside a sandbox or is not signed in, fix that and run skeleton again.');
  if (earlier.length) console.log('NOTE: ' + earlier.length + ' earlier unfinished session(s) exist for this repository; the newest was last used ' + ago(earlier[0].updatedAt) + '. To pick one up instead, run: resume ' + earlier[0].id);
  console.log((pr ? 'PR #' + pr.number + ': ' + pr.title : 'No GitHub PR found for this branch (gh missing, not signed in, or no PR). Comments will be saved to a file.') + '\n' + base + ' … ' + head + ' @ ' + sha.slice(0, 7) + '\n');
  if (pr && pr.headRefOid && pr.headRefOid !== sha) console.log('WARNING: local HEAD differs from the PR head on GitHub (' + pr.headRefOid.slice(0, 7) + '). Pull or push before posting comments.\n');
  files.forEach((f, i) => {
    console.log((i + 1) + '. [' + f.status + '] ' + f.path + (f.oldPath ? ' (was ' + f.oldPath + ')' : '') + (f.skipped ? '  -- not shown: ' + f.skipped : '  +' + f.adds + ' -' + f.dels));
    f.changes.forEach((c, k) => {
      const rs = f.lines.slice(c.startRow, c.endRow + 1), ns = rs.filter((r) => r.n != null).map((r) => r.n), os = rs.filter((r) => r.k === '-').map((r) => r.o);
      console.log('     change ' + (k + 1) + ': ' + (ns.length ? 'new lines ' + ns[0] + '-' + ns[ns.length - 1] : 'old lines ' + os[0] + '-' + os[os.length - 1] + ' (removed only)'));
    });
  });
  const moved = files.filter((f) => f.oldPath && f.similarity != null);
  if (groups.length) {
    console.log('\nSuggested groups (files that carry the same change; confirm them in annotations.json, see SKILL.md):');
    groups.forEach((g) => console.log('  ' + g.id + ' (' + g.files.length + ' files, ' + Math.round(g.share * 100) + '% match): ' + g.files.join(', ')));
  }
  moved.forEach((f) => console.log('Moved: ' + f.oldPath + ' -> ' + f.path + ' (' + f.similarity + '% unchanged)'));
  console.log('\nWrote ' + P('skeleton.json') + '. Next: write ' + P('annotations.json') + ', then run: build');
}

function merge() {
  const sk = readJSON(P('skeleton.json'), null) || die('no skeleton.json. Run: skeleton');
  const an = readJSON(P('annotations.json'), {});
  const warn = [];
  const ents = an.entities || {}, afiles = an.files || {};
  if (!(an.version >= ANNOTATION_MIN)) warn.push('annotations.json is ' + (an.version ? 'version ' + an.version : 'missing "version"') + ', the skill now expects at least ' + ANNOTATION_MIN + '. Re-read SKILL.md section 3, fix what it asks for (see the warnings below), then add "version": ' + ANNOTATION_VERSION + ' at the top level.');
  const notes = an.version >= ANNOTATION_MIN && an.version < ANNOTATION_VERSION ? ['NOTE: annotations.json is version ' + an.version + '. Version ' + ANNOTATION_VERSION + ' adds the point, the bigger picture, step roles and reasons, an example, "Not in this PR" and "Ticket says / code does" (all optional; this file builds as it is). See SKILL.md section 3.'] : [];
  const realLines = {};
  const fileAt = (p) => (p in realLines ? realLines[p] : (realLines[p] = attempt(() => splitLines(git('show', sk.pr.sha + ':' + p)), null) || attempt(() => splitLines(git('show', sk.pr.mergeBase + ':' + p)), null)));
  Object.keys(afiles).forEach((p) => { if (!sk.files.some((f) => f.path === p)) warn.push('annotations name a file that is not in the diff: ' + p); });
  // The whole-PR story: systems (lanes), steps and handoffs between them, and a glossary of terms. All optional; without a story the page falls back to each file's own flow.
  const systems = Array.isArray(an.systems) ? an.systems : [];
  const story = an.story && Array.isArray(an.story.steps) && an.story.steps.length ? { steps: an.story.steps, handoffs: Array.isArray(an.story.handoffs) ? an.story.handoffs : [] } : null;
  const glossary = an.glossary && typeof an.glossary === 'object' ? an.glossary : {};
  const stepsOf = {};
  if (story) {
    const seen = new Set(), sysIds = new Set(systems.map((s) => s.id));
    if (!systems.length) warn.push('"story" needs "systems": a list of { "id", "name" } lanes, for example Web app, API, Database.');
    story.steps.forEach((st, i) => {
      const at = 'story step ' + (i + 1) + (st.label ? ' ("' + String(st.label).slice(0, 20) + '")' : '');
      if (st.id == null || st.id === '') warn.push(at + ': missing "id".'); else if (seen.has(String(st.id))) warn.push(at + ': duplicate id "' + st.id + '".'); else seen.add(String(st.id));
      if (!st.label) warn.push(at + ': missing "label".');
      else if (String(st.label).length > FLOW_LABEL_MAX) warn.push(at + ': label is ' + String(st.label).length + ' characters, the limit is ' + FLOW_LABEL_MAX + '.');
      if (!sysIds.has(st.system)) warn.push(at + ': "system" is "' + st.system + '", which is not in "systems".');
      if (!st.short) warn.push(at + ': missing "short" (the one-sentence explanation shown when the step is clicked).');
      (st.files || []).forEach((p) => { if (!sk.files.some((f) => f.path === p)) warn.push(at + ': file is not in the diff: ' + p); else (stepsOf[p] = stepsOf[p] || []).push(String(st.id)); });
    });
    story.handoffs.forEach((hd, i) => {
      const at = 'story handoff ' + (i + 1);
      if (!seen.has(String(hd.after))) warn.push(at + ': "after" is "' + hd.after + '", which is not a step id.');
      if (!hd.label) warn.push(at + ': missing "label".');
    });
    story.steps.forEach((st, i) => { const n = story.steps[i + 1]; if (n && n.system !== st.system && !story.handoffs.some((hd) => String(hd.after) === String(st.id))) warn.push('story: steps "' + st.id + '" (' + st.system + ') and "' + n.id + '" (' + n.system + ') are in different systems but have no handoff between them. Add { "after": "' + st.id + '", "label": "what carries the data across" }.'); });
  }
  Object.entries(glossary).forEach(([k, g]) => { if (!g || !g.short) warn.push('glossary "' + k + '": missing "short" (a one-line plain-language definition).'); });
  // ---- Version 4 (all optional): the point, the bigger picture, roles and reasons, an example, and two lists. A bad key is dropped with a warning. ----
  const ROLES = ['core', 'repeated', 'plumbing', 'tests'], SOURCES = ['ticket+code', 'ticket', 'title', 'code', 'inferred', 'not found'], RESULTS = ['as-written', 'differently', 'not-in-pr', 'not-in-ticket'], EX_SOURCES = ['scenario', 'test', 'constructed'];
  const isList = Array.isArray, isObj = (x) => !!x && typeof x === 'object' && !isList(x), strs = (x) => isList(x) && x.every((y) => typeof y === 'string');
  const longLabel = (what, label) => { if (String(label || '').length > FLOW_LABEL_MAX) warn.push('label over ' + FLOW_LABEL_MAX + ' characters: ' + what + ' ("' + String(label).slice(0, 20) + '…")'); };
  const prOver = Object.assign({}, an.pr || {});
  if ('point' in prOver) {
    if (!strs(prOver.point)) { warn.push('pr.point must be a list of up to 3 short sentences (strings); dropped.'); delete prOver.point; }
    else if (prOver.point.length > 3) { warn.push('pr.point has ' + prOver.point.length + ' sentences; only the first 3 are kept.'); prOver.point = prOver.point.slice(0, 3); }
    else if (!prOver.point.length) delete prOver.point;
  }
  if (story) story.steps.forEach((st) => {
    const id = String(st.id);
    if ('role' in st && !ROLES.includes(st.role)) { warn.push('unknown role: ' + st.role + ' (step "' + id + '"). Use core, repeated, plumbing or tests.'); delete st.role; }
    if (st.role === 'core' && !st.why) warn.push('core step "' + id + '" has no why: add one or two sentences on why the change is shaped this way.');
    if ('example' in st && !isObj(st.example)) { warn.push('step "' + id + '": example must be { "before", "after" }; dropped.'); delete st.example; }
    const hadGroup = 'group' in st;
    if (hadGroup) {
      const g = st.group;
      if (!isObj(g) || !strs(g.read) || !g.read.length) { warn.push('step "' + id + '": group.read must be a list of the file paths to read; group dropped.'); delete st.group; }
      else {
        if ('members' in g && !isList(g.members)) warn.push('step "' + id + '": group.members must be a list of { "name", "files" }; ignored.');
        if ('differs' in g && !isList(g.differs)) warn.push('step "' + id + '": group.differs must be a list of { "file", "how" }; ignored.');
        g.members = isList(g.members) ? g.members.filter((x) => isObj(x) && strs(x.files)) : []; g.differs = isList(g.differs) ? g.differs.filter((x) => isObj(x) && x.file) : [];
        const inStep = new Set(st.files || []);
        [].concat(g.read, ...g.members.map((x) => x.files), g.differs.map((x) => x.file)).forEach((p) => { if (!inStep.has(p)) warn.push('group file not in the step\'s files: ' + p + ' (step "' + id + '")'); });
      }
    }
    if (st.role === 'repeated' && !hadGroup) warn.push('repeated step "' + id + '" needs group.read: the file to read; the others are copies.');
  });
  if (an.version >= 4 && isList(sk.groups)) {
    const covered = (story ? story.steps : []).filter((st) => st.group).map((st) => new Set([].concat(st.group.read, ...st.group.members.map((x) => x.files))));
    const dismissed = (isList(an.dismissedGroups) ? an.dismissedGroups : []).filter(isObj).map((d) => { if (!d.why) warn.push('dismissedGroups entry needs a "why".'); return new Set(strs(d.files) ? d.files : []); });
    sk.groups.forEach((g) => { if (![...covered, ...dismissed].some((set) => g.files.every((f) => set.has(f)))) warn.push('suggested group ' + g.id + ' is not used: use it as a step\'s group, or list it under dismissedGroups with a reason (' + g.files.slice(0, 3).join(', ') + (g.files.length > 3 ? ', …' : '') + ').'); });
  }
  let work = null;
  if ('work' in an) {
    const w = an.work;
    const wsteps = isObj(w) && isList(w.steps) ? w.steps.filter(isObj) : [];
    if (isObj(w) && isList(w.steps) && wsteps.length < w.steps.length) warn.push('work.steps: ' + (w.steps.length - wsteps.length) + ' entr' + (w.steps.length - wsteps.length === 1 ? 'y is' : 'ies are') + ' not an object; dropped.');
    if (!wsteps.length) warn.push('work.steps must be a non-empty list of bigger-picture steps; "work" dropped.');
    else {
      work = Object.assign({}, w, { steps: wsteps });
      wsteps.forEach((st, i) => {
        longLabel('work step ' + (i + 1), st.label);
        if ('source' in st && !SOURCES.includes(st.source)) warn.push('unknown source: ' + st.source + ' (work step ' + (i + 1) + ')');
      });
      const here = wsteps.filter((st) => st.here).length;
      if (here !== 1) warn.push('work needs exactly one step marked here (found ' + here + ').');
    }
  }
  let example = null;
  if ('example' in an) {
    const e = an.example;
    if (!isObj(e)) warn.push('example must be an object; dropped.');
    else {
      example = Object.assign({}, e);
      if ('source' in e && !EX_SOURCES.includes(e.source)) warn.push('unknown example.source: ' + e.source + ' (use scenario, test or constructed).');
      const ids = new Set((story ? story.steps : []).map((st) => String(st.id)));
      if (!strs(e.covers)) { if ('covers' in e) warn.push('example.covers must be a list of walkthrough step ids; dropped.'); example.covers = []; }
      else example.covers = e.covers.filter((id) => { if (!ids.has(id)) warn.push('example.covers names an unknown step: ' + id); return ids.has(id); });
      const objs = (k) => { if (!(k in e)) return []; if (!isList(e[k])) { warn.push('example.' + k + ' must be a list of objects; dropped.'); return []; } const ok = e[k].filter(isObj); if (ok.length < e[k].length) warn.push('example.' + k + ': entries that are not objects were dropped.'); return ok; };
      example.extras = objs('extras'); example.scenario = objs('scenario'); example.unreached = strs(e.unreached) ? e.unreached : [];
      if ('table' in e && !(isObj(e.table) && isList(e.table.head) && isList(e.table.rows) && e.table.rows.every(isList))) { warn.push('example.table must be { \"head\": [..], \"rows\": [[..]] } ; dropped.'); delete example.table; }
      const core = (story ? story.steps : []).filter((st) => st.role === 'core').map((st) => String(st.id));
      example.coreCount = core.length; example.coveredCore = example.covers.filter((id) => core.includes(id)).length;
    }
  }
  let notInPr = null;
  if ('notInPr' in an) {
    if (!isList(an.notInPr) || !an.notInPr.every((x) => isObj(x) && x.what)) warn.push('notInPr must be a list of { "what", "where", "source" }; dropped.');
    else { notInPr = an.notInPr; notInPr.forEach((x) => { if ('source' in x && !SOURCES.includes(x.source)) warn.push('unknown source: ' + x.source + ' (notInPr "' + String(x.what).slice(0, 20) + '")'); }); }
  }
  let ticketVsCode = null;
  if ('ticketVsCode' in an) {
    const t = an.ticketVsCode;
    if (!isObj(t) || !isList(t.items)) warn.push('ticketVsCode must be { "ticket", "basis", "items": [...] }; dropped.');
    else {
      const items = t.items.filter(isObj);
      if (items.length < t.items.length) warn.push('ticketVsCode.items: entries that are not objects were dropped.');
      ticketVsCode = Object.assign({}, t, { items, unchecked: strs(t.unchecked) ? t.unchecked : [] });
      if ('basis' in t && t.basis !== 'ticket' && t.basis !== 'pr-description') { warn.push('ticketVsCode.basis must be ticket or pr-description.'); delete ticketVsCode.basis; }
      if (!ticketVsCode.basis) ticketVsCode.basis = t.ticket ? 'ticket' : 'pr-description';
      items.forEach((x) => { if (x && 'result' in x && !RESULTS.includes(x.result)) warn.push('unknown result: ' + x.result + ' (ticketVsCode "' + String(x.requirement || '').slice(0, 20) + '")'); });
    }
  }
  const files = sk.files.map((f) => {
    const a = afiles[f.path] || {};
    const light = !f.skipped && (a.kind === 'test' || a.kind === 'docs' ? a.kind : lightKind(f.path));
    if (!afiles[f.path] && !f.skipped && !light && !stepsOf[f.path]) warn.push('no annotations for ' + f.path);
    if (story && !f.skipped && !stepsOf[f.path]) warn.push(f.path + ': not in any story step. Add it to the "files" of the step it belongs to, or add a step for it.');
    if (afiles[f.path] && !f.skipped && !light && !stepsOf[f.path] && !((a.flow || []).some((s) => s.state === 'here'))) warn.push(f.path + ': no "flow" with a step marked "here". Every file needs one so the page can show "Where this code sits".');
    if (a.changes && a.changes.length !== f.changes.length) warn.push(f.path + ': annotations have ' + a.changes.length + ' changes, the diff has ' + f.changes.length);
    const changes = f.changes.map((c, k) => Object.assign({}, c, (a.changes || [])[k] || {}));
    changes.forEach((c, k) => ['starts', 'uses'].forEach((s) => (c[s] || []).forEach((id) => { if (!ents[id]) warn.push(f.path + ' change ' + (k + 1) + ': unknown entity id "' + id + '"'); })));
    (a.flow || []).forEach((st, i) => {
      const at = f.path + ' flow step ' + (i + 1) + ' ("' + String(st.label || '').slice(0, 20) + '")';
      if (String(st.label || '').length > FLOW_LABEL_MAX) warn.push(at + ': label is ' + String(st.label).length + ' characters, the limit is ' + FLOW_LABEL_MAX + '. Shorten it and put the rest in "detail".');
      if (String(st.note || '').length > FLOW_NOTE_MAX) warn.push(at + ': note is ' + String(st.note).length + ' characters, the limit is ' + FLOW_NOTE_MAX + '. Shorten it and put the rest in "detail".');
      if ((st.state === 'external' || st.state === 'changed') && String(st.label || '').trim().split(/\s+/).length > 4 && !st.detail) warn.push(at + ': this ' + st.state + ' step has a long label and no "detail". Add a plain-language "detail" saying what it is and why it is in the story.');
    });
    if (!f.skipped && !light) {
      const flow = a.flow || [], here = flow.findIndex((s) => s.state === 'here');
      const before = here > 0 ? flow.slice(0, here).filter((s) => s.state === 'changed' || s.state === 'unchanged') : [];
      const after = here >= 0 ? flow.slice(here + 1).filter((s) => s.state === 'changed' || s.state === 'unchanged') : [];
      changes.forEach((c, k) => {
        const at = f.path + ' change ' + (k + 1);
        [['starts', 'startsNone', 'What starts this code'], ['uses', 'usesNone', 'What this code uses']].forEach(([list, none, label]) => {
          const empty = !(c[list] || []).length;
          if (empty && !c[none]) warn.push(at + ': "' + list + '" is empty and no "' + none + '" reason is given. Trace it by reading the code, or say why there is none (e.g. "' + none + '": "' + (list === 'starts' ? 'entry point: called by the runtime' : 'plain value, depends on nothing') + '").');
          if (!empty && c[none]) warn.push(at + ': both "' + list + '" and "' + none + '" are set. Keep one.');
        });
        if (!(c.starts || []).length && before.length) warn.push(at + ': "starts" is empty but the flow shows ' + before.map((s) => '"' + s.label + '"').join(', ') + ' before this file. Link the caller, or fix the flow. Write the flow from the starts/uses entities.');
        if (!(c.uses || []).length && after.length) warn.push(at + ': "uses" is empty but the flow shows ' + after.map((s) => '"' + s.label + '"').join(', ') + ' after this file. Link what it uses, or fix the flow.');
      });
    }
    (a.refs || []).forEach((r) => {
      const row = f.lines.find((l) => (f.status === 'deleted' ? l.o : l.n) === r.line && (f.status === 'deleted' || l.k !== '-'));
      if (!row) warn.push(f.path + ': ref on line ' + r.line + ' but that line does not exist');
      else if (!row.t.includes(r.text)) warn.push(f.path + ' line ' + r.line + ': ref text "' + r.text + '" is not on that line');
      if (!r.types && !ents[r.id]) warn.push(f.path + ' line ' + r.line + ': ref to unknown entity id "' + r.id + '"');
    });
    const auto = light && !afiles[f.path] ? 'Only ' + light + ' files changed here (+' + f.adds + ' -' + f.dels + '); not traced in detail.' : '';
    return Object.assign({}, f, { light: light || undefined, summary: a.summary || auto, before: a.before || '', after: a.after || '', flow: a.flow || [], types: a.types || [], refs: a.refs || [], steps: stepsOf[f.path] || [], changes });
  });
  files.forEach((f) => { if (f.oldPath && f.similarity != null) f.movedFrom = f.oldPath; });
  if (story) {
    const byFile = {}; story.steps.forEach((st) => (st.files || []).forEach((p) => { (byFile[p] = byFile[p] || []).push(st); }));
    files.forEach((f) => {
      const sts = byFile[f.path] || [], roles = sts.map((st) => st.role).filter(Boolean).sort((a, b) => ROLES.indexOf(a) - ROLES.indexOf(b));
      if (roles.length) f.role = roles[0];
      for (const st of sts) {
        const g = st.group; if (!g) continue;
        const differ = g.differs.find((x) => x.file === f.path);
        if (differ) f.differs = differ.how || 'Differs from the others.';
        if (f.role !== 'repeated' || g.read.includes(f.path) || differ || !g.members.some((x) => x.files.includes(f.path))) continue;
        const sg = (sk.groups || []).find((x) => x.files.includes(f.path)), match = sg && g.read.find((r) => sg.files.includes(r) && ((sg.shares || {})[f.path] || {})[r] >= GROUP_MATCH);
        f.sameAs = match || g.read[0]; if (match) f.dim = true;
      }
    });
  }
  // With a story, review upstream to downstream: files follow the order of the steps they belong to; unmapped files next, files that are not shown last.
  if (story) {
    const pos = {}; story.steps.forEach((st, i) => { pos[String(st.id)] = (st.files || []).reduce((m, p, k) => { m[p] = i + k / 1000; return m; }, {}); });
    const key = (f) => (f.skipped ? 2e6 : f.steps.length ? Math.min.apply(null, f.steps.map((id) => (pos[id] || {})[f.path])) : 1e6);
    files.map((f, i) => [f, i]).sort((x, y) => key(x[0]) - key(y[0]) || x[1] - y[1]).forEach(([f], i) => { files[i] = f; });
  }
  Object.entries(ents).forEach(([id, e]) => {
    const sn = e.snippet;
    if (!sn || !Array.isArray(sn.lines) || !sn.lines.length) return;
    const end = (sn.start || 1) + sn.lines.length - 1;
    if (sn.highlight != null && (sn.highlight < (sn.start || 1) || sn.highlight > end)) warn.push('entity "' + id + '": snippet highlight line ' + sn.highlight + ' is outside the snippet (lines ' + (sn.start || 1) + '-' + end + ')');
    const m = /([\w@.\-/]+\.[A-Za-z0-9]+)/.exec(e.where || ''), real = m && fileAt(m[1]);
    if (real) {
      const bad = sn.lines.findIndex((t, i) => (real[(sn.start || 1) - 1 + i] || '').trim() !== String(t).trim());
      if (bad >= 0) warn.push('entity "' + id + '": snippet line ' + ((sn.start || 1) + bad) + ' does not match ' + m[1] + ' at that line. Copy snippets from the real file with the real starting line.');
    }
  });
  Object.values(ents).forEach((e) => { if (e.file && !sk.files.some((f) => f.path === e.file)) delete e.file; });
  const data = { pr: Object.assign({}, sk.pr, prOver), entities: ents, files, systems, story, glossary };
  if (work) data.work = work; if (example) data.example = example; if (notInPr) data.notInPr = notInPr; if (ticketVsCode) data.ticketVsCode = ticketVsCode;
  writeJSON(P('data.json'), data);
  return { data, warn, notes };
}


// ---- Review notes: the analysis as small linked Markdown files, so a question can be answered from one page instead of the whole analysis ----
// <session>/brief/INDEX.md (short: the story, one line per file, the term list), story.md, glossary.md, files/NN-name.md (one per changed file).
// Written by `build` from data.json with no AI involved. Read INDEX.md first, then only the one page a question needs.
const briefName = (i, p) => String(i + 1).padStart(2, '0') + '-' + path.basename(p).replace(/[^\w.-]/g, '_') + '.md';
function exampleBasis(e) {
  if (e.unchanged) return 'this workflow already exists and should behave the same';
  return e.source === 'scenario' ? 'from a ticket scenario' : e.source === 'test' ? 'from the PR\'s tests' : e.source === 'constructed' ? 'constructed, not run' : 'source not stated';
}
function writeBrief(data) {
  const dir = P('brief'), fdir = path.join(dir, 'files');
  fs.rmSync(dir, { recursive: true, force: true }); fs.mkdirSync(fdir, { recursive: true });
  const { pr, entities: ents, files, systems, story, glossary } = data;
  const one = (t) => String(t == null ? '' : t).replace(/\s+/g, ' ').trim();
  const clip = (t, n) => { t = one(t); return t.length > n ? t.slice(0, n - 1) + '…' : t; };
  const sysName = (id) => ((systems || []).find((x) => x.id === id) || {}).name || id;
  const stepNo = (id) => (story ? story.steps.findIndex((x) => String(x.id) === String(id)) + 1 : 0);
  const ent = (id, seen) => { const e = ents[id]; if (e && seen) { if (seen.has(id)) return '- **' + (e.name || id) + '** (described above)'; seen.add(id); } return !e ? '- ' + id : '- **' + (e.name || id) + '**' + (e.sub ? ' (' + one(e.sub) + ')' : '') + (e.attention ? ' [FLAG]' : '') + (e.what ? ': ' + one(e.what) : '') + (e.status ? ' In this PR: ' + one(e.status) : '') + (e.where ? ' [' + one(e.where) + ']' : ''); };
  const sizes = {};
  files.forEach((f, i) => {
    const seen = new Set();
    const L = ['# ' + f.path, '', f.status + ' · +' + (f.adds || 0) + ' −' + (f.dels || 0) + (f.skipped ? ' · not shown: ' + f.skipped : '') + ((f.steps || []).length ? ' · story step ' + f.steps.map(stepNo).join(', ') : '')];
    if (f.summary) L.push('', one(f.summary));
    if (f.before) L.push('', '**Before (whole file):** ' + one(f.before));
    if (f.after) L.push('**After (whole file):** ' + one(f.after));
    (f.changes || []).forEach((c, k) => {
      const ns = (f.lines || []).slice(c.startRow, c.endRow + 1).filter((r) => r.n != null).map((r) => r.n);
      L.push('', '## Change ' + (k + 1) + (c.title ? ': ' + c.title : '') + (c.level === 'attention' ? ' [NEEDS ATTENTION]' : ''), ns.length ? 'New lines ' + ns[0] + '-' + ns[ns.length - 1] : 'Removed lines only');
      if (c.note) L.push('', '**Note:** ' + one(c.note));
      if (c.before) L.push('**Before:** ' + one(c.before));
      if (c.after) L.push('**After:** ' + one(c.after));
      L.push('', '**What starts this code:**'); (c.starts || []).length ? c.starts.forEach((id) => L.push(ent(id, seen))) : L.push('- ' + (c.startsNone || 'none recorded'));
      L.push('', '**What this code uses:**'); (c.uses || []).length ? c.uses.forEach((id) => L.push(ent(id, seen))) : L.push('- ' + (c.usesNone || 'none recorded'));
    });
    if ((f.types || []).length) { L.push('', '## Types'); f.types.forEach((t) => L.push('- `' + one(t.def || t.name) + '`' + (t.where ? ' (' + t.where + ')' : '') + (t.note ? ': ' + one(t.note) : ''))); }
    const text = L.join('\n') + '\n'; sizes[i] = text.length;
    fs.writeFileSync(path.join(fdir, briefName(i, f.path)), text);
  });
  if (story) {
    const L = ['# The walkthrough of this PR', ''];
    if (data.example) { const e = data.example; L.push('## The example: ' + one(e.title) + ' (' + exampleBasis(e) + ')', '', one(e.setup)); (e.scenario || []).forEach((x) => L.push('- ' + one(x.line) + ' -> ' + (x.owner === 'here' ? 'this PR' : x.owner || 'nobody found') + (x.note ? ' (' + one(x.note) + ')' : ''))); (e.extras || []).forEach((x) => L.push('- Also: ' + one(x.title) + (x.reaches ? ' reaches ' + one(x.reaches) : ''))); (e.unreached || []).forEach((x) => L.push('- Not reached by any example: ' + one(x))); L.push(''); }
    story.steps.forEach((st, i) => {
      L.push('## ' + (i + 1) + '. ' + st.label + ' (' + sysName(st.system) + ')' + (st.role ? ' [' + st.role + ']' : ''), '', one(st.short));
      if (st.why) L.push('- Why: ' + one(st.why));
      if (st.example) L.push('- In the example: before: ' + one(st.example.before) + ' | after: ' + one(st.example.after));
      if (st.group) { const g = st.group; L.push('- Same change in several files: read ' + g.read.join(', ') + (g.members.length ? '; the same change is in ' + g.members.map((x) => x.name || x.files.join(', ')).join(', ') : '') + (g.note ? '. ' + one(g.note) : '')); g.differs.forEach((x) => L.push('- Differs: ' + x.file + ': ' + one(x.how))); }
      if (st.from) L.push('- Comes from: ' + one(st.from)); if (st.to) L.push('- Leads to: ' + one(st.to)); if (st.watch) L.push('- Watch for: ' + one(st.watch));
      L.push('- Files: ' + ((st.files || []).length ? st.files.map((p) => { const j = files.findIndex((f) => f.path === p); return p + (j >= 0 ? ' (files/' + briefName(j, p) + ')' : ''); }).join(', ') : 'none (not changed in this PR)'), '');
      const hd = (story.handoffs || []).find((x) => String(x.after) === String(st.id));
      if (hd) { L.push('### Handoff: ' + hd.label, '', (hd.via ? 'Done by: ' + one(hd.via) + '. ' : '') + one(hd.short)); if (hd.watch) L.push('- Watch for: ' + one(hd.watch)); L.push(''); }
    });
    fs.writeFileSync(path.join(dir, 'story.md'), L.join('\n'));
  }
  const hasTicketPage = !!((data.notInPr && data.notInPr.length) || data.ticketVsCode);
  if (hasTicketPage) {
    const L = ['# Not in this PR, and what the ticket says against what the code does', ''];
    if (data.notInPr) { L.push('## Not in this PR', ''); data.notInPr.forEach((x) => L.push('- ' + one(x.what) + (x.where ? ' -> ' + one(x.where) : '') + (x.source ? ' (' + x.source + ')' : '') + (x.note ? ': ' + one(x.note) : ''))); L.push(''); }
    if (data.ticketVsCode) {
      const t = data.ticketVsCode, order = ['differently', 'not-in-pr', 'not-in-ticket', 'as-written'];
      L.push('## ' + (t.basis === 'pr-description' ? 'PR description says / code does (no ticket was read)' : 'Ticket says / code does' + (t.ticket ? ' (' + t.ticket + ')' : '')), '');
      t.items.slice().sort((a, b) => order.indexOf(a.result) - order.indexOf(b.result)).forEach((x) => L.push('- [' + (x.result || '?') + '] ' + one(x.requirement) + (x.note ? ': ' + one(x.note) : '') + ((x.files || []).length ? ' (' + x.files.join(', ') + ')' : '')));
      if (t.unchecked.length) { L.push('', 'Could not be checked:'); t.unchecked.forEach((x) => L.push('- ' + one(x))); }
      L.push('');
    }
    fs.writeFileSync(path.join(dir, 'ticket.md'), L.join('\n'));
  }
  const terms = Object.keys(glossary || {});
  if (terms.length) fs.writeFileSync(path.join(dir, 'glossary.md'), ['# Terms used in this review', ''].concat(terms.map((k) => { const g = glossary[k]; return '- **' + (g.term || k) + '**' + (g.kind ? ' (' + g.kind + ')' : '') + ': ' + one(g.short) + (g.detail ? ' ' + one(g.detail) : ''); })).join('\n') + '\n');
  const I = ['# ' + (pr.number ? 'PR #' + pr.number + ': ' : '') + (pr.title || 'Changes on this branch'), '', pr.base + ' … ' + (pr.head || 'HEAD') + ' @ ' + String(pr.sha || '').slice(0, 7)];
  if (pr.summary) I.push('', one(pr.summary));
  if (pr.point && pr.point.length) I.push('', '## The point', '', ...pr.point.map((x) => '- ' + one(x)));
  if (data.work) {
    const w = data.work;
    I.push('', '## Bigger picture' + (w.title ? ': ' + one(w.title) : ''), '', w.steps.map((st, k) => (st.here ? '[' + (k + 1) + ' ' + one(st.label) + ' (' + (st.ticket || 'this PR') + ') - THIS PR]' : (k + 1) + ' ' + one(st.label) + (st.ticket ? ' (' + st.ticket + (st.status ? ', ' + st.status : '') + ')' : ' (no ticket)')) + (st.outside ? ' [from other work]' : '') + (st.corrected ? ' [corrected by reviewer]' : '')).join(' · '));
    if (w.asOf) I.push('', 'As of ' + w.asOf + '. Sources are in `rcc work`; a step marked "not found" has no ticket.');
  }
  if (data.example) { const e = data.example; I.push('', '## Follow this example (' + exampleBasis(e) + ')', '', one(e.title) + (e.coreCount ? ' - passes through ' + e.coveredCore + ' of ' + e.coreCount + ' core steps' : '') + ' (details: story.md)'); }
  if (story) { I.push('', '## Story (details: story.md)'); story.steps.forEach((st, i) => I.push((i + 1) + '. [' + sysName(st.system) + '] ' + st.label + ' – ' + clip(st.short, 110))); I.push(''); (story.handoffs || []).forEach((hd) => I.push('- Handoff after step ' + stepNo(hd.after) + ': ' + hd.label)); }
  I.push('', '## Files, in review order (page numbers match the page: #/file/N)', '', '| # | File | Step | +/− | Flags | What changed | Notes |', '|---|---|---|---|---|---|---|');
  files.forEach((f, i) => I.push('| ' + (i + 1) + ' | ' + f.path + ' | ' + ((f.steps || []).map(stepNo).join(',') || '–') + ' | +' + (f.adds || 0) + ' −' + (f.dels || 0) + ' | ' + ((f.changes || []).filter((c) => c.level === 'attention').length || '') + ' | ' + clip(f.summary, 90).replace(/\|/g, '/') + ' | files/' + briefName(i, f.path) + ' |'));
  if (terms.length) I.push('', '## Terms (definitions: glossary.md)', '', terms.map((k) => (glossary[k].term || k)).join(', '));
  if (hasTicketPage) I.push('', '## Not in this PR, and ticket versus code (details: ticket.md)');
  I.push('', '## How to use these notes', '', '- A question about a file or line: open that file\'s page under files/. Do not read the others.', '- A question about how the pieces fit: story.md. About a word: glossary.md.', '- Something not covered here: read the real code with git. These notes are conclusions, not source.', '- The reviewer\'s ticket chain is in `rcc tickets`; the PR conversation is `rcc comments`.');
  fs.writeFileSync(path.join(dir, 'INDEX.md'), I.join('\n') + '\n');
  return { index: I.join('\n').length, total: Object.values(sizes).reduce((a, b) => a + b, 0) + I.join('\n').length };
}

// Start Claude Code for a review with a leaner setup: a one-hour prompt cache, tools a review never uses switched off,
// and the analyst helper (agents/analyst.md) available for step 3 of SKILL.md. Run by the reviewer in a terminal, not by Claude.
function launchCmd(args) {
  const dry = args.includes('--print');
  const pass = args.filter((x) => x !== '--print');
  const agentFile = path.join(path.dirname(fileURLToPath(import.meta.url)), 'agents', 'analyst.md');
  const agents = fs.existsSync(agentFile) ? JSON.stringify({ 'rcc-analyst': {
    description: 'Traces callers and usages for a batch of changed files in a code review and writes them to a part file. Use for step 3 of the review-code-in-context skill; give it the session folder, the files, and a part number.',
    prompt: fs.readFileSync(agentFile, 'utf8'), tools: ['Read', 'Bash'], model: process.env.RCC_ANALYST_MODEL || 'sonnet' } }) : null;
  const off = (process.env.RCC_DISALLOW || 'NotebookEdit,CronCreate,CronDelete,CronList,EnterWorktree,ExitWorktree,DesignSync,PushNotification').split(',').filter(Boolean);
  const argv = ['--disallowedTools', ...off].concat(agents ? ['--agents', agents] : [], ['--', pass.length ? '/review-code-in-context ' + pass.join(' ') : '/review-code-in-context']);
  const env = { ...process.env, CLAUDE_CODE_PROMPT_CACHE_TTL: process.env.CLAUDE_CODE_PROMPT_CACHE_TTL || '1h' };
  if (dry) return console.log(['CLAUDE_CODE_PROMPT_CACHE_TTL=' + env.CLAUDE_CODE_PROMPT_CACHE_TTL, 'claude'].concat(argv.map((a) => (/^[\w.,/:=@-]+$/.test(a) ? a : JSON.stringify(a.length > 60 ? a.slice(0, 57) + '...' : a)))).join(' '));
  const r = spawn('claude', argv, { stdio: 'inherit', env });
  r.on('error', (e) => die('could not start claude: ' + e.message));
  r.on('exit', (c) => process.exit(c || 0));
}

// Part files: a helper (the analyst sub-agent) writes {entities, files} fragments to <session>/parts/*.json
// so the main conversation never has to read or re-type them. Fold them into annotations.json, then archive them.
function absorbParts() {
  const dir = P('parts');
  const names = fs.existsSync(dir) ? fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort() : [];
  if (!names.length) return [];
  const an = readJSON(P('annotations.json'), {});
  an.entities = an.entities || {}; an.files = an.files || {};
  const notes = [];
  fs.mkdirSync(path.join(dir, 'done'), { recursive: true });
  for (const n of names) {
    const part = attempt(() => JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')), null);
    if (!part || typeof part !== 'object') { notes.push('parts/' + n + ' is not valid JSON; left in place'); continue; }
    Object.entries(part.entities || {}).forEach(([id, e]) => { if (id in an.entities) notes.push('entity id "' + id + '" in parts/' + n + ' replaced an earlier one; ids must be unique across parts'); an.entities[id] = e; });
    Object.entries(part.files || {}).forEach(([p, f]) => { if (p in an.files) notes.push('file ' + p + ' in parts/' + n + ' replaced an earlier analysis of it'); an.files[p] = f; });
    ['pr', 'systems', 'story', 'glossary'].forEach((k) => { if (part[k] && !an[k]) an[k] = part[k]; });
    fs.renameSync(path.join(dir, n), path.join(dir, 'done', n));
  }
  if (!an.version) an.version = ANNOTATION_VERSION;
  fs.writeFileSync(P('annotations.json'), JSON.stringify(an, null, 2));
  return ['merged ' + names.length + ' part file(s) from ' + dir + ' into annotations.json'].concat(notes);
}

async function build() {
  const absorbed = absorbParts();
  absorbed.forEach((l) => console.log(l));
  const { data, warn, notes } = merge();
  notes.forEach((l) => console.log(l));
  saveWorkMap(data.work);
  touchMeta({ analysed: true, files: data.files.length });
  const bf = writeBrief(data);
  console.log('Built ' + P('data.json') + ': ' + data.files.length + ' files, ' + Object.keys(data.entities).length + ' entities.');
  console.log('Notes for answering questions: ' + P('brief/INDEX.md') + ' (~' + Math.round(bf.index / 4) + ' tokens; ~' + Math.round(bf.total / 4) + ' tokens for all pages).');
  const info = serverInfo();
  if (info) {
    const r = await api(info, 'POST', '/api/reload').catch(() => null);
    if (!(r && r.ok)) console.log('A review server is running but did not answer, so the open page may be out of date. Run: start');
    else if (info.code && info.code !== CODE_ID) console.log('The running review server is older than this skill (it will not update the page by itself). Run: start, which restarts it.');
    else console.log(r.pageOpen ? 'page updated in place (version ' + r.version + ')' : 'no page open (server is running; a page opened now will show version ' + r.version + ')');
  } else console.log('no page open (the review server is not running). Run: start');
  if (warn.length) { console.log('\nFix these in annotations.json, then run build again:'); warn.forEach((w) => console.log(' - ' + w)); process.exitCode = 2; }
}

function serverInfo() {
  const info = readJSON(P('server.json'), null);
  if (!info) return null;
  try { process.kill(info.pid, 0); return info; } catch { return null; }
}
async function api(info, method, route, body, timeoutMs) {
  const res = await fetch('http://127.0.0.1:' + info.port + route, { method, headers: { 'content-type': 'application/json', 'x-rcc-token': info.token }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(timeoutMs || 15000) });
  return res.json();
}

async function start(open) {
  if (!fs.existsSync(P('data.json'))) await build();
  let info = serverInfo();
  if (info && info.code !== CODE_ID) {
    // A server started from older code keeps serving the old page and routes. Replace it; state.json carries over.
    await api(info, 'POST', '/api/stop').catch(() => {});
    for (let k = 0; k < 30 && serverInfo(); k++) await new Promise((r) => setTimeout(r, 100));
    info = serverInfo();
    if (info) die('an older review server is still running (pid ' + info.pid + '). Stop it with: stop');
    console.log('Restarted the review server because the skill was updated. Tabs opened before this will say the server stopped; use the new one.');
  }
  if (info) { await api(info, 'POST', '/api/reload'); }
  else {
    attempt(() => fs.unlinkSync(P('server.json')));
    const logFd = fs.openSync(P('server.log'), 'a');
    const meta = readJSON(P('meta.json'), {});
    const child = spawn(process.execPath, [SELF, 'serve', '--session', path.basename(OUT)], { detached: true, stdio: ['ignore', logFd, logFd], cwd: meta.repoPath && fs.existsSync(meta.repoPath) ? meta.repoPath : process.cwd() });
    child.unref();
    for (let k = 0; k < 50 && !(info = serverInfo()); k++) await new Promise((r) => setTimeout(r, 100));
    if (!info) die('the review server did not start.');
  }
  const url = 'http://127.0.0.1:' + info.port + '/';
  if (open) attempt(() => {
    const [cmd, args] = process.platform === 'darwin' ? ['open', [url]] : process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : ['xdg-open', [url]];
    spawn(cmd, args, { detached: true, stdio: 'ignore' }).unref();
  });
  console.log('Review is open at ' + url);
}

function ghLines(args) {
  return new Promise((resolve) => execFile('gh', args, { maxBuffer: 1 << 27 }, (err, out, errOut) => {
    if (err) return resolve({ error: String(errOut || err.message).trim().slice(0, 400) });
    try { resolve({ rows: String(out).split('\n').filter((l) => l.trim()).map((l) => JSON.parse(l)) }); } catch { resolve({ error: 'could not read the reply from GitHub' }); }
  }));
}
async function fetchPrComments(pr) {
  const out = { fetchedAt: Date.now(), error: '', line: [], general: [] };
  if (!pr.number || !pr.repo) { out.error = 'No GitHub PR is linked to this session.'; return out; }
  const base = 'repos/' + pr.repo;
  const [a, b, c] = await Promise.all([
    ghLines(['api', '--paginate', base + '/pulls/' + pr.number + '/comments?per_page=100', '--jq', '.[] | {id, path, line, original_line, side, body, user: .user.login, at: .created_at, reply: .in_reply_to_id, url: .html_url} | tojson']),
    ghLines(['api', '--paginate', base + '/issues/' + pr.number + '/comments?per_page=100', '--jq', '.[] | {id, body, user: .user.login, at: .created_at, url: .html_url} | tojson']),
    ghLines(['api', '--paginate', base + '/pulls/' + pr.number + '/reviews?per_page=100', '--jq', '.[] | {id, body, state, user: .user.login, at: .submitted_at, url: .html_url} | tojson']),
  ]);
  out.error = a.error || b.error || c.error || '';
  out.line = (a.rows || []).map((x) => Object.assign(x, { outdated: x.line == null, line: x.line != null ? x.line : x.original_line, side: x.side || 'RIGHT' }));
  out.general = (b.rows || []).map((x) => Object.assign(x, { kind: 'comment' }))
    .concat((c.rows || []).filter((x) => (x.body && x.body.trim()) || (x.state && x.state !== 'COMMENTED' && x.state !== 'PENDING')).map((x) => Object.assign(x, { kind: 'review' })))
    .sort((x, y) => String(x.at).localeCompare(String(y.at)));
  return out;
}
async function commentsCmd() {
  const data = readJSON(P('data.json'), null) || readJSON(P('skeleton.json'), null) || die('no session data yet. Run: skeleton');
  const c = await fetchPrComments(data.pr);
  writeJSON(P('pr-comments.json'), c);
  if (c.error) console.log('NOTE: ' + c.error);
  console.log('Conversation and reviews on the PR (' + c.general.length + '):');
  c.general.forEach((x) => console.log(' - ' + x.user + (x.kind === 'review' ? ' [review: ' + x.state + ']' : '') + ' (' + ago(Date.parse(x.at)) + '): ' + String(x.body || '').replace(/\s+/g, ' ').slice(0, 600)));
  console.log('Comments on lines (' + c.line.length + '):');
  c.line.forEach((x) => console.log(' - ' + x.path + ':' + x.line + (x.side === 'LEFT' ? ' (removed line)' : '') + (x.outdated ? ' [older version of the code]' : '') + ' ' + x.user + ' (' + ago(Date.parse(x.at)) + '): ' + String(x.body || '').replace(/\s+/g, ' ').slice(0, 600)));
}
const ticketDir = (key) => path.join(HOME_DIR, 'tickets', String(key).replace(/[^A-Za-z0-9_.-]/g, '_'));
const STALE_MS = 30 * 60 * 1000;
function loadTickets() {
  const m = readJSON(P('meta.json'), {});
  return { tickets: (m.tickets || []).map((k) => {
    const file = path.join(ticketDir(k), 'ticket.json'), t = readJSON(file, null);
    if (t) t.fetchedAt = attempt(() => fs.statSync(file).mtimeMs, t.fetchedAt || 0);
    return t;
  }).filter(Boolean) };
}
function related(meta) {
  if (!meta.tickets || !meta.tickets.length) return [];
  return listSessions().filter((m) => m.id !== meta.id && (m.tickets || []).some((k) => meta.tickets.includes(k)))
    .map((m) => ({ id: m.id, label: m.repoName + ' · ' + (m.prNumber ? 'PR #' + m.prNumber : m.branch), shared: (m.tickets || []).filter((k) => meta.tickets.includes(k)) }));
}
function adf(n) {
  if (n == null) return '';
  if (typeof n === 'string') return n;
  if (Array.isArray(n)) return n.map(adf).join('');
  const kids = adf(n.content || []);
  switch (n.type) {
    case 'text': return n.text || '';
    case 'hardBreak': return '\n';
    case 'mention': return (n.attrs && n.attrs.text) || '@someone';
    case 'emoji': return (n.attrs && (n.attrs.text || n.attrs.shortName)) || '';
    case 'inlineCard': return (n.attrs && n.attrs.url) || '';
    case 'media': case 'mediaSingle': case 'mediaGroup': return kids || '[attachment]\n';
    case 'listItem': return '- ' + kids.trim() + '\n';
    case 'paragraph': case 'heading': case 'codeBlock': case 'blockquote': case 'tableRow': return kids + '\n';
    case 'tableCell': case 'tableHeader': return kids.trim() + ' | ';
    default: return kids;
  }
}
async function jiraCmd(key) {
  if (!key) die('usage: jira <ISSUE-KEY>');
  const baseUrl = (process.env.JIRA_BASE_URL || '').replace(/\/$/, ''), email = process.env.JIRA_EMAIL, tok = process.env.JIRA_API_TOKEN;
  if (!baseUrl || !email || !tok) {
    console.log('NO_JIRA_ENV: JIRA_BASE_URL, JIRA_EMAIL and JIRA_API_TOKEN are not all set in this shell, so this command cannot read Jira itself.\nIf you have another way to read Jira (an MCP server or a signed-in CLI), fetch each ticket yourself and save it as described in SKILL.md under "Tickets", then run: tickets set <epic> <story> <task>');
    process.exitCode = 3; return;
  }
  const auth = 'Basic ' + Buffer.from(email + ':' + tok).toString('base64');
  const chain = [];
  for (let k = key; k && chain.length < 6;) {
    const r = await fetch(baseUrl + '/rest/api/3/issue/' + encodeURIComponent(k) + '?fields=summary,description,status,issuetype,parent,comment,attachment', { headers: { authorization: auth, accept: 'application/json' } });
    if (!r.ok) die('Jira answered ' + r.status + ' for ' + k + '. Check the key and the three JIRA_ variables.');
    const j = await r.json(), f = j.fields || {};
    const dir = ticketDir(j.key);
    fs.mkdirSync(path.join(dir, 'files'), { recursive: true });
    const t = { key: j.key, type: (f.issuetype && f.issuetype.name) || '', summary: f.summary || '', status: (f.status && f.status.name) || '', url: baseUrl + '/browse/' + j.key, description: adf(f.description).trim(), parent: (f.parent && f.parent.key) || null,
      comments: ((f.comment && f.comment.comments) || []).map((c) => ({ author: (c.author && c.author.displayName) || '', at: c.created, body: adf(c.body).trim() })), attachments: [], fetchedAt: Date.now() };
    for (const a of f.attachment || []) {
      let file = null;
      if (a.size <= 20 * 1024 * 1024) {
        try {
          const res = await fetch(a.content, { headers: { authorization: auth }, redirect: 'follow' });
          if (res.ok) { file = String(a.id || '') + '-' + path.basename(a.filename).replace(/[^A-Za-z0-9_.-]/g, '_'); fs.writeFileSync(path.join(dir, 'files', file), Buffer.from(await res.arrayBuffer())); }
        } catch { file = null; }
      }
      t.attachments.push({ name: a.filename, mime: a.mimeType || '', file });
    }
    writeJSON(path.join(dir, 'ticket.json'), t);
    chain.unshift(t); k = t.parent;
  }
  touchMeta({ tickets: chain.map((t) => t.key) });
  ticketsCmd();
}
function ticketsCmd(sub, keys) {
  if (sub === 'path') { const d = ticketDir(keys[0] || die('usage: tickets path <KEY>')); fs.mkdirSync(path.join(d, 'files'), { recursive: true }); return console.log(d); }
  if (sub === 'save') {
    // Shorter route for trackers read through an MCP server: pipe in only what you have. Only key and summary are required.
    //   rcc tickets save ORG-12 <<'EOF'
    //   { "summary": "...", "description": "...", "type": "Story", "status": "Done", "parent": "ORG-10", "url": "https://...", "comments": [ { "author": "Dana", "body": "..." } ] }
    //   EOF
    const key = keys[0] || die('usage: tickets save <KEY>  (ticket JSON on stdin)');
    let t; try { t = JSON.parse(fs.readFileSync(0, 'utf8')); } catch { die('tickets save: stdin is not valid JSON'); }
    if (!t.summary) die('tickets save: "summary" is required');
    const d = ticketDir(key); fs.mkdirSync(path.join(d, 'files'), { recursive: true });
    writeJSON(path.join(d, 'ticket.json'), { key, type: 'Ticket', status: '', url: '', description: '', parent: null, comments: [], attachments: [], ...t, key,
      comments: (t.comments || []).map((c) => ({ author: c.author || 'unknown', at: c.at || new Date().toISOString(), body: String(c.body || '') })), attachments: t.attachments || [] });
    return console.log('Saved ' + path.join(d, 'ticket.json') + '. Link the chain with: tickets set <EPIC> <STORY> <TASK>');
  }
  if (sub === 'set') touchMeta({ tickets: keys });
  const meta = readJSON(P('meta.json'), {}), list = loadTickets().tickets;
  if (!(meta.tickets || []).length) return console.log('No tickets are linked to this session.');
  console.log('Tickets linked to this session, outermost first: ' + meta.tickets.join(' > '));
  const missing = meta.tickets.filter((k) => !list.some((t) => t.key === k));
  if (missing.length) console.log('NOT FETCHED YET: ' + missing.join(', '));
  list.forEach((t) => {
    console.log('\n' + (t.type || 'Ticket') + ' ' + t.key + ' [' + (t.status || '?') + '] ' + t.summary + '  (shared copy, fetched ' + ago(t.fetchedAt) + (Date.now() - t.fetchedAt > STALE_MS ? ' -- STALE, fetch it again before relying on it' : '') + ')\n' + (t.description ? t.description.slice(0, 1500) + '\n' : '') + (t.comments || []).map((c) => '  comment by ' + c.author + ' (' + ago(Date.parse(c.at)) + '): ' + String(c.body).replace(/\s+/g, ' ').slice(0, 500)).join('\n'));
    (t.attachments || []).forEach((a) => console.log('  attachment: ' + a.name + (a.file ? ' -> ' + path.join(ticketDir(t.key), 'files', a.file) : ' (not downloaded)')));
  });
  const rel = related(meta);
  if (rel.length) console.log('\nOther review sessions that share a ticket with this one:\n' + rel.map((r) => ' - ' + r.id + ' (' + r.label + ', shares ' + r.shared.join(', ') + ')').join('\n'));
}

// ---- The bigger picture: the tickets around the one under review, fetched once into the shared tickets folder, and a saved map reused ----
//   rcc work <KEY> [--refresh]   fetch the ticket, its parents, the siblings under each parent and one hop of linked tickets, then print them and any saved map
//   rcc work save <KEY>          the same, from a JSON array of tickets on stdin (for trackers read some other way)
// The map itself (the steps) is written by `build` from annotations.json to <home>/work/<TOP>/map.json, TOP being the topmost parent.
const workDir = (top) => path.join(HOME_DIR, 'work', String(top).replace(/[^A-Za-z0-9_.-]/g, '_'));
function writeWorkTicket(t) {
  const d = ticketDir(t.key); fs.mkdirSync(path.join(d, 'files'), { recursive: true });
  const file = path.join(d, 'ticket.json'), old = readJSON(file, {}), light = t.light || (!('description' in t) && !('comments' in t));
  const merged = Object.assign({ type: 'Ticket', status: '', url: '', description: '', parent: null, comments: [], attachments: [] }, old, t, { key: t.key, fetchedAt: Date.now() });
  if (light) { merged.description = old.description || ''; merged.comments = old.comments || []; merged.attachments = old.attachments || []; }
  merged.comments = (merged.comments || []).map((c) => ({ author: c.author || 'unknown', at: c.at || new Date().toISOString(), body: String(c.body || '') }));
  delete merged.light;
  writeJSON(file, merged);
}
async function workFetch(key, baseUrl, email, tok) {
  const auth = 'Basic ' + Buffer.from(email + ':' + tok).toString('base64'), FIELDS = 'summary,status,issuetype,parent,updated,issuelinks';
  const get = async (route, what, soft) => {
    let r; try { r = await fetch(baseUrl + route, { headers: { authorization: auth, accept: 'application/json' } }); } catch (e) { die('could not reach Jira at ' + baseUrl + ' (' + ((e.cause && e.cause.code) || e.message) + '). Check JIRA_BASE_URL.'); }
    if (!r.ok) { if (soft) return null; die('Jira answered ' + r.status + ' for ' + what + '. Check the key and the three JIRA_ variables.'); }
    try { return await r.json(); } catch { if (soft) return null; die('Jira did not answer with JSON for ' + what + '. Check JIRA_BASE_URL and that the token is valid.'); }
  };
  const toTicket = (j, full) => {
    const f = j.fields || {};
    const t = { key: j.key, type: (f.issuetype && f.issuetype.name) || '', summary: f.summary || '', status: (f.status && f.status.name) || '', url: baseUrl + '/browse/' + j.key, parent: (f.parent && f.parent.key) || null, updated: f.updated || '',
      links: (f.issuelinks || []).map((l) => { const o = l.outwardIssue || l.inwardIssue; return o ? { type: (l.outwardIssue ? l.type && l.type.outward : l.type && l.type.inward) || (l.type && l.type.name) || 'relates to', key: o.key } : null; }).filter(Boolean) };
    if (full) { t.description = adf(f.description).trim(); t.comments = ((f.comment && f.comment.comments) || []).map((c) => ({ author: (c.author && c.author.displayName) || '', at: c.created, body: adf(c.body).trim() })); } else t.light = true;
    return t;
  };
  const got = new Map();
  const full = async (k, soft) => { const j = await get('/rest/api/3/issue/' + encodeURIComponent(k) + '?fields=' + FIELDS + ',description,comment', k, soft); if (!j) return null; const t = toTicket(j, true); got.set(t.key, t); return t; };
  const unread = [];
  const chain = [];
  for (let k = key; k && chain.length < 6;) { const t = await full(k); chain.unshift(t); k = t.parent; }
  for (const parent of chain.map((t) => t.parent).filter(Boolean)) {
    const j = await get('/rest/api/3/search/jql?jql=' + encodeURIComponent('parent = ' + parent) + '&fields=' + FIELDS + '&maxResults=100', 'the tickets under ' + parent);
    (j.issues || []).forEach((i) => { if (!got.has(i.key)) got.set(i.key, toTicket(i, false)); });
  }
  for (const l of chain[chain.length - 1].links) if (!got.has(l.key) && !(await full(l.key, true))) unread.push(l.key);
  unread.forEach((k) => console.log('could not read linked ticket ' + k + ' (restricted or deleted); left out.'));
  return [...got.values()]; // nothing is written until every call has succeeded
}
function printWork(key, refresh) {
  const root = path.join(HOME_DIR, 'tickets'), all = new Map();
  (fs.existsSync(root) ? fs.readdirSync(root) : []).forEach((d) => { const t = readJSON(path.join(root, d, 'ticket.json'), null); if (t && t.key) all.set(t.key, t); });
  const chain = []; for (let k = key; k && all.has(k) && chain.length < 6;) { chain.unshift(all.get(k)); k = all.get(k).parent; }
  if (!chain.length) die('no saved ticket ' + key + '.');
  const top = chain[0].key, inChain = new Set(chain.map((t) => t.key)), parents = new Set(chain.map((t) => t.parent).filter(Boolean));
  const siblings = [...all.values()].filter((t) => !inChain.has(t.key) && t.parent && parents.has(t.parent)).sort((a, b) => a.key.localeCompare(b.key, undefined, { numeric: true }));
  const known = new Set([...inChain, ...siblings.map((t) => t.key)]);
  const reviewed = chain[chain.length - 1];
  const linked = (reviewed.links || []).map((l) => all.get(l.key)).filter((t) => t && !known.has(t.key));
  touchMeta({ tickets: chain.map((t) => t.key) });
  console.log('Bigger picture around ' + key + ' (top: ' + top + '). Use the top as work.key in annotations.json.');
  const line = (t, tag) => console.log([t.key, t.type || 'Ticket', t.status || '?', t.parent || '-', (t.links || []).map((l) => l.type + ' ' + l.key).join(', ') || '-', t.summary].join(' | ') + (tag ? ' (' + tag + ')' : ''));
  chain.forEach((t) => line(t, t.key === key ? 'this ticket' : ''));
  siblings.forEach((t) => line(t, ''));
  linked.forEach((t) => line(t, 'from other work'));
  const file = path.join(workDir(top), 'map.json'), map = readJSON(file, null);
  if (!map) return console.log('\nNo saved map.');
  if (refresh) {
    let n = 0; (map.steps || []).forEach((st) => { const t = st.ticket && all.get(st.ticket); if (t) { st.status = t.status; st.updated = t.updated || st.updated; n++; } });
    map.refreshedAt = new Date().toISOString(); writeJSON(file, map); console.log('\nRefreshed the status of ' + n + ' saved step(s); labels are untouched.');
  }
  console.log('\nSaved map from ' + (map.asOf || new Date(fs.statSync(file).mtimeMs).toISOString().slice(0, 10)) + ', ' + (map.steps || []).length + ' steps' + (refresh ? '' : ' (add --refresh to update statuses)') + ':');
  (map.steps || []).forEach((st, i) => console.log('  ' + (i + 1) + '. ' + st.label + ' [' + (st.ticket ? st.ticket + ' ' + (st.status || '?') : 'no ticket') + '] (' + (st.source || 'no source') + ')' + (st.outside ? ' from other work' : '') + (st.corrected ? ' corrected by reviewer' : '')));
}
async function workCmd(args) {
  const refresh = args.includes('--refresh'), a = args.filter((x) => x !== '--refresh');
  if (a[0] === 'save') {
    const key = a[1] || die('usage: work save <KEY>  (a JSON array of tickets on stdin)');
    let list; try { list = JSON.parse(fs.readFileSync(0, 'utf8')); } catch { die('work save: stdin is not valid JSON'); }
    if (!Array.isArray(list) || list.some((t) => !t || !t.key || !t.summary)) die('work save: expected a JSON array of tickets, each with at least "key" and "summary"');
    list.forEach(writeWorkTicket);
    return printWork(key, refresh);
  }
  const key = a[0] || die('usage: work <KEY> [--refresh]  |  work save <KEY>');
  const baseUrl = (process.env.JIRA_BASE_URL || '').replace(/\/$/, ''), email = process.env.JIRA_EMAIL, tok = process.env.JIRA_API_TOKEN;
  if (!baseUrl || !email || !tok) {
    console.log('NO_JIRA_ENV: JIRA_BASE_URL, JIRA_EMAIL and JIRA_API_TOKEN are not all set in this shell, so this command cannot read Jira itself.\nRead the tickets some other way (an MCP server or a signed-in CLI): the ticket, its parents, the siblings under each parent and the tickets linked to it. Then pipe them in as a JSON array with: work save ' + key + '\nEach ticket needs "key" and "summary"; "type", "status", "parent", "updated" and "links" ([{ "type": "blocks", "key": "ORG-9" }]) are used too.');
    return;
  }
  (await workFetch(key, baseUrl, email, tok)).forEach(writeWorkTicket);
  printWork(key, refresh);
}
function saveWorkMap(work) {
  if (!work || !work.key) return;
  const dir = workDir(work.key), file = path.join(dir, 'map.json');
  fs.mkdirSync(dir, { recursive: true });
  if (fs.existsSync(file)) fs.copyFileSync(file, path.join(dir, 'map.prev.json'));
  writeJSON(file, { key: work.key, title: work.title || '', asOf: work.asOf || null, steps: (work.steps || []).map(({ here, ...st }) => st) });
}

function excerpt(data, a) {
  const f = data.files.find((x) => x.path === a.path);
  if (!f || !f.lines.length) return '';
  let lo, hi;
  if (a.row != null) { lo = a.row - 6; hi = a.row + 6; }
  else if (a.change != null && f.changes[a.change]) { lo = f.changes[a.change].startRow - 3; hi = f.changes[a.change].endRow + 3; }
  else return '';
  lo = Math.max(0, lo); hi = Math.min(f.lines.length - 1, hi);
  return f.lines.slice(lo, hi + 1).map((l, k) => (lo + k === a.row ? '>' : ' ') + String(l.n != null ? l.n : l.o).padStart(5) + ' ' + l.k + ' ' + l.t).join('\n');
}

function serve() {
  let data = readJSON(P('data.json'), null) || die('no data.json. Run: build');
  const mtime = () => attempt(() => fs.statSync(P('data.json')).mtimeMs, 0);
  const hashOf = () => attempt(() => crypto.createHash('sha1').update(fs.readFileSync(P('data.json'))).digest('hex').slice(0, 8), '');
  let dataVersion = hashOf(), seenMtime = mtime(), lastPoll = 0;
  // Re-read data.json whenever it changed on disk, so a rebuild reaches the open page even if nobody called /api/reload.
  // The version is a hash of the file, so an unchanged rebuild does not move the page and the number is stable.
  const syncData = (force) => { const m = mtime(); if (force || m !== seenMtime) { seenMtime = m; const v = hashOf(), d = v && readJSON(P('data.json'), null); if (d && v !== dataVersion) { data = d; dataVersion = v; } } return dataVersion; };
  const token = crypto.randomBytes(16).toString('hex');
  const state = Object.assign({ reviewed: {}, comments: [], chat: [], seq: 0, submitted: null, finished: false, paused: false }, readJSON(P('state.json'), {}));
  if (state.sha && state.sha !== data.pr.sha) { state.reviewed = {}; state.submitted = null; }
  state.sha = data.pr.sha; state.finished = false; state.paused = false; state.pausedReason = '';
  const persist = () => { writeJSON(P('state.json'), state); touchMeta({ reviewed: Object.values(state.reviewed).filter(Boolean).length, comments: state.comments.length, messages: state.chat.length, submitted: state.submitted ? state.submitted.event : '' }); };
  let prc = readJSON(P('pr-comments.json'), null);
  const refreshPr = async () => { prc = await fetchPrComments(data.pr); writeJSON(P('pr-comments.json'), prc); return prc; };
  refreshPr();
  const MIME = { png: 'image/png', jpg: 'image/jpeg', jpeg: 'image/jpeg', gif: 'image/gif', webp: 'image/webp', svg: 'image/svg+xml', pdf: 'application/pdf', txt: 'text/plain; charset=utf-8', md: 'text/plain; charset=utf-8', csv: 'text/plain; charset=utf-8', json: 'application/json' };
  let waiters = [], lastWait = 0, lastActive = Date.now(), lastHuman = Date.now();
  const repoCfg = (() => { const c = readJSON(path.join(HOME_DIR, 'config.json'), { repos: {} }).repos || {}; return Object.assign({}, c.global, c[repoRoot() || 'global']); })();
  const idleMin = Math.max(0, parseFloat(process.env.RCC_IDLE_MINUTES || repoCfg.idleMinutes || '30') || 0); // 0 switches the idle check off
  const idleMs = idleMin * 60000, graceMs = Math.max(5, parseFloat(process.env.RCC_IDLE_GRACE_SECONDS || '120') || 120) * 1000;
  const idleLeft = () => (!idleMs || state.paused || state.submitted) ? null : (Date.now() - lastHuman > idleMs ? Math.max(0, lastHuman + idleMs + graceMs - Date.now()) : null);
  const pending = () => state.chat.find((m) => m.role === 'user' && !m.answered);
  const describe = (m) => (m.deliveredAt = Date.now(), { question: { id: m.id, text: m.text, anchor: m.anchor || { kind: 'general' }, code: m.anchor ? excerpt(data, m.anchor) : '', entity: m.anchor && m.anchor.entity ? data.entities[m.anchor.entity] || null : null, changeNote: m.anchor && m.anchor.change != null ? ((data.files.find((x) => x.path === m.anchor.path) || {}).changes || [])[m.anchor.change] || null : null, existing: prc && m.anchor && m.anchor.line != null ? prc.line.filter((c) => c.path === m.anchor.path && c.line === m.anchor.line).map((c) => c.user + ': ' + c.body) : [] } });
  const flush = () => { if (!waiters.length) return; const m = pending(); const out = state.finished ? { finished: true, paused: !!state.paused, submitted: state.submitted, comments: state.comments } : m ? describe(m) : null; if (!out) return; waiters.forEach((w) => { clearTimeout(w.t); w.send(out); }); waiters = []; lastWait = Date.now(); };
  function reviewPayload(event, body) {
    const inline = [], loose = [];
    state.comments.forEach((c) => (c.commentable ? inline : loose).push(c));
    let text = body || '';
    if (loose.length) text += (text ? '\n\n' : '') + loose.map((c) => '**' + c.path + (c.line ? ':' + c.line : '') + '**\n' + c.body).join('\n\n');
    return { commit_id: data.pr.sha, event, body: text, comments: inline.map((c) => ({ path: c.path, line: c.line, side: c.side || 'RIGHT', body: c.body })) };
  }
  function submit(event, body) {
    const payload = reviewPayload(event, body);
    if (!data.pr.number || !data.pr.repo) {
      const md = '# Review notes (' + event + ')\n\n' + (payload.body ? payload.body + '\n\n' : '') + payload.comments.map((c) => '## ' + c.path + ':' + c.line + '\n\n' + c.body).join('\n\n') + '\n';
      fs.writeFileSync(P('review-comments.md'), md);
      return { ok: true, file: P('review-comments.md'), note: 'No GitHub PR was found, so the review was saved to a file.' };
    }
    writeJSON(P('last-review-payload.json'), payload);
    if (process.env.RCC_DRY_RUN) return { ok: true, note: 'Dry run: nothing was posted.', file: P('last-review-payload.json') };
    try {
      const out = JSON.parse(run('gh', ['api', '--method', 'POST', 'repos/' + data.pr.repo + '/pulls/' + data.pr.number + '/reviews', '--input', '-'], JSON.stringify(payload)));
      return { ok: true, url: out.html_url || data.pr.url };
    } catch (e) {
      return { ok: false, error: String((e.stderr || e.message || e)).trim().slice(0, 1200) };
    }
  }
  const server = http.createServer((req, res) => {
    const url = new URL(req.url, 'http://x');
    syncData(false);
    const send = (code, obj, type) => { res.writeHead(code, { 'content-type': type || 'application/json', 'cache-control': 'no-store' }); res.end(type ? obj : JSON.stringify(obj)); };
    lastActive = Date.now();
    if (req.method === 'GET' && url.pathname === '/') {
      const tpl = fs.readFileSync(path.join(HERE, 'viewer.html'), 'utf8');
      const json = JSON.stringify(data).replace(/</g, '\\u003c').replace(/[\u2028\u2029]/g, (c) => '\\u' + c.charCodeAt(0).toString(16));
      return send(200, tpl.replace('/*__REVIEW_DATA__*/null', () => json + ';window.RCC=' + JSON.stringify({ token, version: dataVersion, selected: state.selected || '' })), 'text/html; charset=utf-8');
    }
    if (req.method === 'GET' && url.pathname.startsWith('/files/')) {
      const seg = url.pathname.split('/').map(decodeURIComponent);
      const file = path.join(ticketDir(seg[2] || ''), 'files', path.basename(seg[3] || ''));
      if (url.searchParams.get('t') !== token || !seg[3] || !fs.existsSync(file)) return send(404, { error: 'not found' });
      const type = MIME[path.extname(file).slice(1).toLowerCase()] || 'application/octet-stream';
      res.writeHead(200, { 'content-type': type, 'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'", 'x-content-type-options': 'nosniff', 'content-disposition': (/^(image|application\/pdf|text)/.test(type) && type !== 'image/svg+xml' ? 'inline' : 'attachment') + '; filename="' + path.basename(file).replace(/"/g, '') + '"' });
      return res.end(fs.readFileSync(file));
    }
    if (!url.pathname.startsWith('/api/')) return send(404, { error: 'not found' });
    if (req.headers['x-rcc-token'] !== token) return send(403, { error: 'bad token' });
    let raw = '';
    req.on('data', (c) => { raw += c; if (raw.length > 2e6) req.destroy(); });
    req.on('end', () => {
      const b = attempt(() => JSON.parse(raw || '{}'), {});
      const r = url.pathname.slice(5);
      if (['reviewed', 'comment', 'ask', 'submit', 'refresh-pr', 'touch'].includes(r)) lastHuman = Date.now();
      if (r === 'touch') return send(200, { ok: true });
      if (r === 'state') lastPoll = Date.now();
      if (r === 'state') return send(200, { dataVersion, selected: state.selected || '', prComments: prc, reviewed: state.reviewed, comments: state.comments, chat: state.chat, submitted: state.submitted, finished: state.finished, paused: !!state.paused, pausedReason: state.pausedReason || '', idleMinutes: idleMin, idleLeft: idleLeft(), listening: waiters.length > 0 || Date.now() - lastWait < 30000 || state.chat.some((m) => m.role === 'user' && !m.answered && m.deliveredAt && Date.now() - m.deliveredAt < 600000), canPost: !!(data.pr.number && data.pr.repo), pr: { number: data.pr.number, url: data.pr.url } });
      if (r === 'reviewed') { state.reviewed[b.path] = !!b.value; persist(); return send(200, { ok: true }); }
      if (r === 'comment') {
        if (b.delete) state.comments = state.comments.filter((c) => c.id !== b.id);
        else if (b.id && state.comments.some((c) => c.id === b.id)) state.comments.find((c) => c.id === b.id).body = String(b.body || '');
        else state.comments.push({ id: 'c' + (++state.seq), path: b.path, line: b.line, side: b.side || 'RIGHT', row: b.row, commentable: !!b.commentable, body: String(b.body || '') });
        persist(); return send(200, { ok: true, comments: state.comments });
      }
      if (r === 'ask') { if (state.chat.some((m) => m.role === 'user' && !m.answered)) return send(200, { ok: false, busy: true }); state.finished = false; state.paused = false; state.chat.push({ id: 'q' + (++state.seq), role: 'user', text: String(b.text || ''), anchor: b.anchor || null, at: Date.now(), answered: false }); persist(); flush(); return send(200, { ok: true }); }
      if (r === 'reply') { const m = state.chat.find((x) => x.id === b.id); if (m) m.answered = true; state.chat.push({ id: 'a' + (++state.seq), role: 'claude', text: String(b.text || ''), anchor: m ? m.anchor : null, replyTo: b.id, at: Date.now() }); persist(); lastWait = Date.now(); return send(200, { ok: true }); }
      if (r === 'submit') { const out = submit(b.event || 'COMMENT', b.body || ''); if (out.ok) { if (out.url) refreshPr(); state.submitted = { event: b.event || 'COMMENT', url: out.url || '', file: out.file || '', note: out.note || '', at: Date.now() }; state.finished = true; persist(); flush(); } return send(200, out); }
      if (r === 'finish') { state.finished = true; state.paused = !!b.paused; state.pausedReason = ''; persist(); flush(); return send(200, { ok: true }); }
      if (r === 'refresh-pr') return void refreshPr().then(() => send(200, { ok: true }));
      if (r === 'tickets') return send(200, loadTickets());
      if (r === 'select') { if (b.path !== state.selected) { state.selected = String(b.path || ''); writeJSON(P('state.json'), state); } return send(200, { ok: true }); }
      if (r === 'reload') return send(200, { ok: true, version: syncData(true), pageOpen: Date.now() - lastPoll < 6000 });
      if (r === 'data') return send(200, { version: dataVersion, data });
      if (r === 'inbox') {
        const m = pending();
        if (state.finished) { state.finished = false; persist(); return send(200, { finished: true, paused: !!state.paused, submitted: state.submitted, comments: state.comments }); }
        if (m) { lastWait = Date.now(); return send(200, describe(m)); }
        const secs = Math.min(590, Math.max(1, +url.searchParams.get('timeout') || 540));
        const w = { send: (o) => { if (o.finished) { state.finished = false; persist(); } send(200, o); } };
        w.t = setTimeout(() => { waiters = waiters.filter((x) => x !== w); lastWait = Date.now(); send(200, { idle: true }); }, secs * 1000);
        res.on('close', () => { if (res.writableEnded) return; clearTimeout(w.t); waiters = waiters.filter((x) => x !== w); });
        waiters.push(w); return;
      }
      if (r === 'stop') { send(200, { ok: true }); return setTimeout(() => process.exit(0), 50); }
      send(404, { error: 'unknown route' });
    });
  });
  server.listen(0, '127.0.0.1', () => { writeJSON(P('server.json'), { pid: process.pid, port: server.address().port, token, code: CODE_ID }); });
  setInterval(() => { if (Date.now() - lastActive > 8 * 3600 * 1000) process.exit(0); }, 60000).unref();
  setInterval(() => { if (idleLeft() === 0) { state.finished = true; state.paused = true; state.pausedReason = 'idle'; persist(); flush(); } }, 2000).unref();
  process.on('exit', () => attempt(() => fs.unlinkSync(P('server.json'))));
  ['SIGINT', 'SIGTERM'].forEach((s) => process.on(s, () => process.exit(0)));
}

// forever: keep listening past each timeout and print nothing until a question, a pause or a finish arrives. Run it as a background
// command and the agent costs nothing while the reviewer is thinking: it is only woken when this process exits.
async function waitCmd(secs, forever) {
  const info = serverInfo() || die('the review server is not running. Run: start');
  const t = Math.min(590, Math.max(1, +secs || 540));
  let out;
  do { out = await api(info, 'GET', '/api/inbox?timeout=' + t, null, (t + 20) * 1000); } while (forever && out.idle);
  if (out.idle) return console.log('IDLE: no question arrived. Run wait again to keep listening.');
  if (out.finished && out.paused) return console.log('PAUSED: the session was paused from the page (by the reviewer, or automatically after a period with no activity). Everything is saved. Run stop, stop looping, and tell them to run /review-code-in-context --resume when they are back.');
  if (out.finished) return console.log('FINISHED\n' + JSON.stringify(out, null, 2));
  const q = out.question, a = q.anchor || {};
  console.log('QUESTION ' + q.id + '\nAsked about: ' + (a.label || a.kind || 'the review in general') + (a.path ? '\nFile: ' + a.path + (a.line ? ' line ' + a.line + (a.side === 'LEFT' ? ' (removed line, old numbering)' : '') : '') : ''));
  if (a.path) { const d = readJSON(P('data.json'), null), i = d ? d.files.findIndex((f) => f.path === a.path) : -1; if (i >= 0) console.log('Your notes on this file: ' + P('brief/files/' + briefName(i, a.path)) + '  (big picture: ' + P('brief/INDEX.md') + ')'); }
  if (q.changeNote) console.log('Change: ' + (q.changeNote.title || '') + (q.changeNote.note ? ' -- ' + q.changeNote.note : ''));
  if (q.entity) console.log('About: ' + JSON.stringify(q.entity));
  if (q.code) console.log('\nCode around it (> marks the line):\n' + q.code);
  if (q.existing && q.existing.length) console.log('\nAlready said on this line in the PR:\n' + q.existing.map((x) => ' - ' + x).join('\n'));
  console.log('\nThe reviewer wrote:\n' + q.text + '\n\nAnswer with: reply ' + q.id + '  (answer text on stdin), then listen again with: wait --until-event (as a background command).');
}
async function replyCmd(id) {
  const info = serverInfo() || die('the review server is not running.');
  const text = fs.readFileSync(0, 'utf8').trim();
  if (!id || !text) die('usage: reply <question id>  with the answer on stdin');
  await api(info, 'POST', '/api/reply', { id, text });
  if (ARGV.includes('--no-wait')) return console.log('Sent.');
  console.log('Sent. Still listening for the next question...\n');
  await waitCmd(270);
}

function sessionsCmd() {
  const all = listSessions(), root = repoRoot();
  if (!all.length) return console.log('No review sessions yet.');
  all.forEach((m, i) => console.log((i + 1) + '. ' + m.id + '  started ' + ago(m.createdAt) + ', last used ' + ago(m.updatedAt) + (m.repoPath === root ? '  [this repository]' : '') +
    '\n   ' + m.repoName + ' · ' + m.branch + (m.prNumber ? ' · PR #' + m.prNumber : '') + (m.prTitle ? ' · ' + m.prTitle : '') +
    '\n   ' + (m.analysed ? (m.reviewed || 0) + ' of ' + m.files + ' files reviewed, ' + (m.comments || 0) + ' comments, ' + (m.messages || 0) + ' chat messages' : 'analysis not finished') + (m.submitted ? ' · review submitted (' + m.submitted + ')' : '') + (m.tickets && m.tickets.length ? '\n   tickets: ' + m.tickets.join(' > ') : '')));
}
async function resumeCmd(idArg, open) {
  const root = repoRoot();
  let id = idArg || SESSION_ARG;
  if (!id) { const mine = listSessions().filter((m) => m.repoPath === root); if (!mine.length) die('no sessions for this repository. Run: sessions'); id = mine[0].id; }
  useSession(id);
  const m = readJSON(P('meta.json'), {});
  if (m.repoPath) setPointer(m.repoPath, id);
  console.log('Resuming session ' + id + ': ' + m.repoName + ' · ' + m.branch + (m.prNumber ? ' · PR #' + m.prNumber : '') + ', started ' + ago(m.createdAt) + '.');
  if (m.repoPath && root !== m.repoPath) console.log('NOTE: this session belongs to ' + m.repoPath + '. Work from that folder when you answer questions about the code.');
  const sha = root === m.repoPath ? attempt(() => git('rev-parse', 'HEAD').trim(), '') : '';
  if (sha && m.sha && sha !== m.sha) console.log('WARNING: the branch has moved since this session started (' + m.sha.slice(0, 7) + ' -> ' + sha.slice(0, 7) + '). The review still shows the old commit. Start a new session to review the new commits.');
  if (!fs.existsSync(P('annotations.json'))) return console.log('The analysis was not finished. Read ' + P('skeleton.json') + ' (or run skeleton again for a fresh session), write ' + P('annotations.json') + ', then run build and start.');
  const av = readJSON(P('annotations.json'), {}).version || 0;
  if (av < ANNOTATION_MIN) console.log('WARNING: annotations.json is ' + (av ? 'version ' + av : 'unversioned') + ' but the skill now expects at least ' + ANNOTATION_MIN + '. Run build to see what the newer rules ask for, fix annotations.json, and add "version": ' + ANNOTATION_VERSION + '.');
  if (!fs.existsSync(P('data.json'))) await build();
  await start(open);
  const st = readJSON(P('state.json'), {});
  const open2 = (st.chat || []).filter((x) => x.role === 'user' && !x.answered).length;
  console.log('State: ' + (m.reviewed || 0) + ' of ' + m.files + ' files reviewed, ' + (m.comments || 0) + ' draft comments, ' + (m.messages || 0) + ' chat messages' + (open2 ? ', ' + open2 + ' question(s) still unanswered' : '') + (m.submitted ? ', review already submitted (' + m.submitted + ')' : '') + '.');
  const rel = related(m);
  if (rel.length) console.log('Related sessions (they share a ticket): ' + rel.map((r) => r.id + ' (' + r.label + ', ' + r.shared.join(', ') + ')').join('; '));
  console.log('Your earlier analysis is saved as short linked notes. Read ' + P('brief/INDEX.md') + ' now (not annotations.json), open a file\'s page only when a question is about it, then run wait.');
}
function historyCmd() {
  const st = readJSON(P('state.json'), {}), chat = st.chat || [], comments = st.comments || [];
  const where = (a) => !a ? 'the review in general' : (a.label || a.kind || '') + (a.path ? ' [' + a.path + (a.line ? ':' + a.line : '') + ']' : '');
  console.log('CONVERSATION SO FAR (' + chat.length + ' messages)');
  chat.forEach((m) => console.log('\n' + (m.role === 'user' ? 'REVIEWER' + (m.answered ? '' : ' (not answered yet)') + ', about ' + where(m.anchor) : 'CLAUDE') + ' · ' + ago(m.at) + '\n' + m.text));
  console.log('\nDRAFT REVIEW COMMENTS (' + comments.length + ')');
  comments.forEach((c) => console.log('- ' + c.path + ':' + c.line + (c.side === 'LEFT' ? ' (removed line)' : '') + ' · ' + c.body));
  const done = Object.keys(st.reviewed || {}).filter((k) => st.reviewed[k]);
  console.log('\nFILES MARKED REVIEWED (' + done.length + ')' + (done.length ? '\n- ' + done.join('\n- ') : ''));
}

function configCmd(sub, key, value) {
  const file = path.join(HOME_DIR, 'config.json'), cfg = readJSON(file, { repos: {} }), root = repoRoot() || 'global';
  cfg.repos = cfg.repos || {};
  if (sub === 'set' && key) { cfg.repos[root] = Object.assign({}, cfg.repos[root], { [key]: value || '' }); writeJSON(file, cfg); }
  console.log(JSON.stringify(cfg.repos[root] || {}, null, 2));
}

const [cmd, ...rest] = ARGV;
if (['build', 'start', 'serve', 'wait', 'reply', 'status', 'stop', 'comments', 'jira', 'tickets', 'history', 'work'].includes(cmd)) currentSession();

if (cmd === 'launch') launchCmd(rest);
else if (cmd === 'skeleton') skeleton(rest.filter((x) => x !== '--force-base')[0]);
else if (cmd === 'build') await build();
else if (cmd === 'brief') { const d = readJSON(P('data.json'), null) || die('no data.json. Run: build'); const bf = writeBrief(d); console.log('Wrote ' + P('brief') + '/INDEX.md (~' + Math.round(bf.index / 4) + ' tokens) and one page per file.'); }
else if (cmd === 'start') await start(!rest.includes('--no-open'));
else if (cmd === 'serve') serve();
else if (cmd === 'wait') await waitCmd(rest.find((x) => /^\d+$/.test(x)), rest.includes('--until-event'));
else if (cmd === 'reply') await replyCmd(rest[0]);
else if (cmd === 'sessions') sessionsCmd();
else if (cmd === 'history') historyCmd();
else if (cmd === 'comments') await commentsCmd();
else if (cmd === 'jira') await jiraCmd(rest[0]);
else if (cmd === 'tickets') ticketsCmd(rest[0], rest.slice(1));
else if (cmd === 'work') await workCmd(rest);
else if (cmd === 'resume') await resumeCmd(rest.filter((x) => x !== '--no-open')[0], !rest.includes('--no-open'));
else if (cmd === 'config') configCmd(rest[0], rest[1], rest.slice(2).join(' '));
else if (cmd === 'status') { const i = serverInfo(); console.log(i ? 'running at http://127.0.0.1:' + i.port + '/' : 'not running'); }
else if (cmd === 'stop') { const i = serverInfo(); if (i) await attempt(() => api(i, 'POST', '/api/stop'), null); console.log('stopped'); }
else die('commands: skeleton [base] | build | start [--no-open] | wait [seconds] | reply <id> | comments | jira <KEY> | work <KEY> [--refresh] | work save <KEY> | tickets [set <keys...> | path <KEY> | save <KEY>] | sessions | resume [id] | config get|set <key> <value> | status | stop   (add --session <id> to target one session)');
