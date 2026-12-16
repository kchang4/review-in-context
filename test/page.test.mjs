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
  await page.waitFor("document.querySelector('.wrap')");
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
  assert.ok(await p.count('.sstep') >= 4);
}); });

test('v3 session has none of .point .bigpic .follow', { skip }, () => { const an = v4(); an.version = 3; ['work', 'example', 'notInPr', 'ticketVsCode', 'dismissedGroups'].forEach((k) => delete an[k]); delete an.pr.point; an.story.steps.forEach((s) => { delete s.role; delete s.why; delete s.example; delete s.group; }); return withPage(an, async (p) => {
  for (const s of ['.point', '.bigpic', '.follow']) assert.equal(await p.count(s), 0, s);
  assert.ok(await p.count('.sstep') >= 4);
}); });
