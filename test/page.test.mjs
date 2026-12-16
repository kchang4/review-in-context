import test, { before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRepo, rcc, sessionDir } from './helpers.mjs';
import { v4 } from './fixtures/annotations-v4.mjs';
import { openPage, chromePath } from './page.mjs';

const skip = chromePath ? false : 'no Chrome found (set CHROME)';
let repo, sess, url;
before(() => {
  if (skip) return;
  repo = makeRepo();
  rcc(['skeleton'], { cwd: repo.dir, home: repo.home });
  sess = sessionDir(repo.home);
  fs.writeFileSync(path.join(sess, 'annotations.json'), JSON.stringify(v4()));
  rcc(['build'], { cwd: repo.dir, home: repo.home });
  const r = rcc(['start', '--no-open'], { cwd: repo.dir, home: repo.home });
  url = /http:\/\/127\.0\.0\.1:\d+\//.exec(r.out + r.err)[0];
});
after(() => { if (!skip) rcc(['stop'], { cwd: repo.dir, home: repo.home }); });

async function show(an, hash = '#/map', opts) {
  fs.writeFileSync(path.join(sess, 'annotations.json'), JSON.stringify(an));
  rcc(['build'], { cwd: repo.dir, home: repo.home });
  const page = await openPage(url + hash, opts);
  try { await page.waitFor("document.querySelector('.wrap')"); } catch (e) { await page.close(); throw e; }
  return page;
}
async function withPage(an, fn, hash, opts) { const page = await show(an, hash, opts); try { await fn(page); } finally { await page.close(); } }

test('map page shows the point, the strip and the example line in that order', { skip }, () => withPage(v4(), async (p) => {
  const order = await p.evalJs(`['.point','.bigpic','.follow','.story'].map(function (s) { var e = document.querySelector(s); return e ? e.getBoundingClientRect().top : -1; })`);
  assert.ok(order.every((t) => t >= 0), JSON.stringify(order));
  assert.deepEqual([...order].sort((a, b) => a - b), order);
  assert.match(await p.text('.point'), /A blank value can mean three things\./);
}));

test('the current step is marked and shows "This PR"', { skip }, () => withPage(v4(), async (p) => {
  assert.equal(await p.count('.bstep'), 3);
  assert.equal(await p.count('.bstep.here'), 1);
  assert.match(await p.text('.bstep.here'), /This PR/);
}));

test('an outside step says "from other work"; a corrected one "corrected by reviewer"', { skip }, () => { const an = v4(); an.work.steps[2].corrected = true; return withPage(an, async (p) => {
  assert.match(await p.text('.bstep.outside'), /from other work/);
  assert.match(await p.text('.bstep.corrected'), /corrected by reviewer/);
}); });

test('the strip shows its as-of time', { skip }, () => withPage(v4(), async (p) => { assert.match(await p.text('.bigpic'), /as of/i); }));

test('example line shows coverage', { skip }, () => withPage(v4(), async (p) => { assert.match(await p.text('.follow'), /passes through 2 of 2 core steps/); }));

test('constructed example is labelled "constructed, not run"', { skip }, () => { const an = v4(); an.example.source = 'constructed'; return withPage(an, async (p) => { assert.match(await p.text('.follow'), /constructed, not run/); }); });

test('unchanged example is labelled "already exists and should behave the same"', { skip }, () => { const an = v4(); an.example.unchanged = true; return withPage(an, async (p) => { assert.match(await p.text('.follow'), /already exists and should behave the same/); }); });

test('clicking a bigger-picture step and the example opens their cards', { skip }, () => withPage(v4(), async (p) => {
  // click and read in one evaluation: the page may re-render once after loading, which would close a card opened earlier
  const card = (sel, i) => p.evalJs(`(function () { document.querySelectorAll(${JSON.stringify(sel)})[${i}].click(); var d = document.querySelector('.odetail'); return d ? d.innerText : ''; })()`);
  const step = await card('.bstep', 0);
  assert.match(step, /ORG-10/);
  assert.match(step, /Shipped/);
  const ex = await card('.follow', 0);
  assert.match(ex, /A record with a good, a bad and a missing field\./);
  assert.match(ex, /Insert of a value row/);
}));

test('page with dropped malformed keys still renders the walkthrough', { skip }, () => { const an = v4(); an.pr.point = 'x'; an.work = { key: 'ORG-1' }; an.example.covers = 'core1'; return withPage(an, async (p) => {
  assert.equal(await p.count('.point'), 0);
  assert.equal(await p.count('.bigpic'), 0);
  assert.equal(await p.count('.sstep.core'), 2, 'the walkthrough still renders its core steps');
  assert.equal(await p.count('.rolebar'), 2);
}); });

test('v3 session has none of .point .bigpic .follow', { skip }, () => { const an = v4(); an.version = 3; ['work', 'example', 'notInPr', 'ticketVsCode', 'dismissedGroups'].forEach((k) => delete an[k]); delete an.pr.point; an.story.steps.forEach((s) => { delete s.role; delete s.why; delete s.example; delete s.group; }); return withPage(an, async (p) => {
  for (const s of ['.point', '.bigpic', '.follow']) assert.equal(await p.count(s), 0, s);
  assert.ok(await p.count('.sstep') >= 4);
}); });

const both = (p, js) => p.evalJs(`(function () { ${js} })()`);

test('the walkthrough has its own heading', { skip }, () => withPage(v4(), async (p) => {
  const t = await p.evalJs('document.body.innerText');
  assert.match(t, /walkthrough/i);
  assert.doesNotMatch(t, /one story/i);
}));

test('core steps show their why on the map', { skip }, () => withPage(v4(), async (p) => {
  assert.equal(await p.count('.sstep.core .why'), 2);
  assert.match(await p.text('.sstep.core .why'), /It tests that a key exists, not that it is null\./);
}));

test('non-core steps are collapsed to one line per role per lane', { skip }, () => withPage(v4(), async (p) => {
  assert.equal(await p.count('.rolebar'), 2);
  assert.equal(await p.count('.sstep.repeated'), 0);
  const t = await p.evalJs("Array.prototype.map.call(document.querySelectorAll('.rolebar'), function (b) { return b.innerText; }).join(' | ')");
  assert.match(t, /Same change × 6 · read 1 file, skip 4, 1 differs/);
  assert.match(t, /Plumbing · 1 step, 6 files/);
  const after = await both(p, "document.querySelectorAll('.rolebar')[0].click(); return document.querySelectorAll('.sstep.repeated').length;");
  assert.equal(after, 1);
}));

test('a role is written as a word, not only a colour', { skip }, () => withPage(v4(), async (p) => {
  assert.match(await p.text('.sstep.core .role'), /^core$/i);
}));

test('step detail shows "Why it\'s shaped this way" and "In the example"', { skip }, () => withPage(v4(), async (p) => {
  const d = await both(p, "document.querySelectorAll('.sstep.core')[0].click(); var d = document.querySelector('.sdetail'); return d ? d.innerText : '';");
  assert.match(d, /why it.s shaped this way/i);
  assert.match(d, /in the example/i);
  assert.match(d, /blank with a reason/);
}));

test('lists show counts and open in place', { skip }, () => withPage(v4(), async (p) => {
  assert.match(await p.text('.notin'), /Not in this PR \(1\)/);
  assert.match(await p.text('.tvc'), /Ticket says \/ code does \(1 differs\)/);
  assert.doesNotMatch(await p.text('.notin'), /Showing the reason to anyone/);
  const opened = await both(p, "document.querySelector('.notin .lhead').click(); return document.querySelector('.notin').innerText;");
  assert.match(opened, /Showing the reason to anyone/);
  assert.match(opened, /ORG-13/);
}));

test('ticket-vs-code lists differences first and has no pass/fail classes', { skip }, () => withPage(v4(), async (p) => {
  const rows = await both(p, "document.querySelector('.tvc .lhead').click(); return Array.prototype.map.call(document.querySelectorAll('.tvc .tvcrow'), function (r) { return r.innerText + '||' + r.className; });");
  assert.equal(rows.length, 2);
  assert.match(rows[0], /Missing reference rule/);
  assert.match(rows[1], /Nullable column/);
  assert.equal(await p.count('.tvc .ok, .tvc .fail, .tvc .pass, .tvc .bad, .tvc .good'), 0);
  for (const r of rows) assert.doesNotMatch(r.split('||')[1], /\b(ok|fail|pass|bad|good|error|warn)\b/);
}));

test('pr-description basis retitles the list', { skip }, () => { const an = v4(); an.ticketVsCode.ticket = null; an.ticketVsCode.basis = 'pr-description'; return withPage(an, async (p) => {
  const t = await both(p, "document.querySelector('.tvc .lhead').click(); return document.querySelector('.tvc').innerText;");
  assert.match(t, /PR description says \/ code does/);
  assert.match(t, /No ticket was read/);
}); });

test('one-screen rule: everything above the file table fits 1440x900', { skip }, () => withPage(v4(), async (p) => {
  const bottom = await p.evalJs("Math.round(document.querySelector('.lists').getBoundingClientRect().bottom)");
  assert.ok(bottom <= 900, 'bottom of .lists is at ' + bottom + 'px');
}));

// ---- Task 7: file pages and navigator ----
import { readJson } from './helpers.mjs';
async function showFile(an, p, opts) {
  fs.writeFileSync(path.join(sess, 'annotations.json'), JSON.stringify(an));
  rcc(['build'], { cwd: repo.dir, home: repo.home });
  const n = readJson(path.join(sess, 'data.json')).files.findIndex((f) => f.path === p) + 1;
  assert.ok(n > 0, 'file in data: ' + p);
  const page = await openPage(url + '#/file/' + n, opts);
  try { await page.waitFor("document.querySelector('.filebar')"); } catch (e) { await page.close(); throw e; }
  return { page, n };
}
async function withFile(an, p, fn) { const { page, n } = await showFile(an, p); try { await fn(page, n); } finally { await page.close(); } }
const fileNo = (an, p) => { fs.writeFileSync(path.join(sess, 'annotations.json'), JSON.stringify(an)); rcc(['build'], { cwd: repo.dir, home: repo.home }); return readJson(path.join(sess, 'data.json')).files.findIndex((f) => f.path === p) + 1; };

test('file strip shows the why and the example for its step', { skip }, () => withFile(v4(), 'src/util/a.js', async (p) => {
  const t = await p.text('.filewhy');
  assert.match(t, /It tests that a key exists, not that it is null\./);
  assert.match(t, /blank with a reason/);
}));

test('a copy shows "Same change as <file>" linking to it', { skip }, () => withFile(v4(), 'src/asset/asset.mapper.js', async (p) => {
  assert.match(await p.text('.filebanner'), /Same change as space\.mapper\.js/);
  const href = await p.evalJs("document.querySelector('.filebanner a').getAttribute('href')");
  assert.equal(href, '#/file/' + fileNo(v4(), 'src/space/space.mapper.js'));
}));

test('a differing member shows how it differs and is not dimmed', { skip }, () => withFile(v4(), 'src/observation/observation.mapper.js', async (p) => {
  const t = await p.text('.filebanner');
  assert.match(t, /Needs a cast: its view lacks the column\./);
  assert.doesNotMatch(t, /Same change as/);
}));

test('a moved file shows "Moved from <old>, N% unchanged"', { skip }, () => withFile(v4(), 'src/new_place_name.js', async (p) => {
  assert.match(await p.text('.filebanner'), /Moved from src\/old\/name\.js, \d+% unchanged/);
}));

test('core files are marked and copies are dimmed in the navigator and the list, and still open', { skip }, () => withPage(v4(), async (p) => {
  assert.ok(await p.count('tbody .chip.core') >= 3);
  assert.equal(await p.count('tbody tr.dim'), 4);
  assert.equal(await p.count('tbody tr.dim a.file'), 4, 'dimmed files still link to their page');
}).then(() => withFile(v4(), 'src/space/space.mapper.js', async (p) => {
  assert.equal(await p.count('.filebar .chip.dim'), 2);
  assert.ok(await p.count('.filebar .chip.core') >= 1);
  assert.ok(await p.evalJs("document.querySelector('.filebar .chip.dim').getAttribute('href').indexOf('#/file/') === 0"));
})));

test('mark copies reviewed ticks members only', { skip }, () => withPage(v4(), async (p) => {
  const states = await p.evalJs(`(function () {
    document.querySelectorAll('.rolebar')[0].click();
    document.querySelector('.sstep.repeated').click();
    var b = document.querySelector('.markcopies'); var label = b ? b.innerText : '';
    if (b) b.click();
    var ticked = {}; Array.prototype.forEach.call(document.querySelectorAll('tbody input[type=checkbox]'), function (c) { ticked[c.getAttribute('aria-label').replace('Reviewed: ', '')] = c.checked; });
    return { label: label, ticked: ticked };
  })()`);
  assert.match(states.label, /Mark the 4 copies reviewed/);
  for (const t of ['asset', 'location', 'cost', 'item']) assert.equal(states.ticked[`src/${t}/${t}.mapper.js`], true, t);
  assert.equal(states.ticked['src/space/space.mapper.js'], false, 'the file to read stays unticked');
  assert.equal(states.ticked['src/observation/observation.mapper.js'], false, 'the differing file stays unticked');
}));

test('mark copies reviewed leaves a file that is also in a core step unticked', { skip }, () => { const an = v4(); an.story.steps.find((x) => x.id === 'core2').files.push('src/asset/asset.mapper.js');
  return withPage(an, async (p) => {
  const ticked = await p.evalJs(`(function () {
    document.querySelectorAll('.rolebar')[0].click();
    document.querySelector('.sstep.repeated').click();
    var b = document.querySelector('.markcopies'); if (b) b.click();
    var t = {}; Array.prototype.forEach.call(document.querySelectorAll('tbody input[type=checkbox]'), function (c) { t[c.getAttribute('aria-label').replace('Reviewed: ', '')] = c.checked; });
    return t;
  })()`);
  assert.equal(ticked['src/asset/asset.mapper.js'], false, 'a core file is never bulk-ticked');
  assert.equal(ticked['src/location/location.mapper.js'], true);
}); });

test('v3 session file page has no .filebanner and no .chip.dim', { skip }, () => { const an = v4(); an.version = 3; ['work', 'example', 'notInPr', 'ticketVsCode', 'dismissedGroups'].forEach((k) => delete an[k]); delete an.pr.point; an.story.steps.forEach((s) => { delete s.role; delete s.why; delete s.example; delete s.group; });
  return withFile(an, 'src/util/a.js', async (p) => {
    assert.equal(await p.count('.filebanner'), 0);
    assert.equal(await p.count('.chip.dim'), 0);
    assert.equal(await p.count('.filewhy'), 0);
  }); });
