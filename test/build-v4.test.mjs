import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { makeRepo, rcc, sessionDir, readJson } from './helpers.mjs';
import { v4 } from './fixtures/annotations-v4.mjs';

const { dir, home } = makeRepo();
rcc(['skeleton'], { cwd: dir, home });
const sess = sessionDir(home);
function build(an) {
  fs.writeFileSync(path.join(sess, 'annotations.json'), JSON.stringify(an));
  const r = rcc(['build'], { cwd: dir, home });
  return { ...r, data: readJson(path.join(sess, 'data.json')) };
}
const file = (data, p) => data.files.find((f) => f.path === p);
const step = (data, id) => data.story.steps.find((s) => s.id === id);

test('v3 annotations build unchanged', () => {
  const an = v4(); an.version = 3;
  ['work', 'example', 'notInPr', 'ticketVsCode', 'dismissedGroups'].forEach((k) => delete an[k]);
  delete an.pr.point;
  an.story.steps.forEach((s) => { delete s.role; delete s.why; delete s.example; delete s.group; });
  const r = build(an);
  assert.equal(r.code, 0, r.out);
  for (const k of ['work', 'example', 'notInPr', 'ticketVsCode']) assert.equal(k in r.data, false, k);
  assert.equal('point' in r.data.pr, false);
  assert.ok(r.data.files.every((f) => !('role' in f) && !('dim' in f) && !('sameAs' in f)));
  assert.match(r.out, /Version 4 adds/);
});

test('v4 keys are merged', () => {
  const r = build(v4());
  assert.equal(r.code, 0, r.out);
  assert.equal(r.data.pr.point.length, 3);
  assert.equal(r.data.work.steps.length, 3);
  assert.equal(r.data.work.steps.filter((s) => s.here).length, 1);
  assert.equal(r.data.example.coreCount, 2);
  assert.equal(r.data.example.coveredCore, 2);
  assert.equal(r.data.notInPr.length, 1);
  assert.equal(r.data.ticketVsCode.items.length, 2);
  assert.equal(step(r.data, 'core1').why, 'It tests that a key exists, not that it is null.');
});

test('file roles come from steps, strongest wins', () => {
  const an = v4(); an.story.steps.find((s) => s.id === 'plumb').files.push('src/util/a.js');
  const r = build(an);
  assert.equal(file(r.data, 'src/util/a.js').role, 'core');
  assert.equal(file(r.data, 'src/space/space.repository.js').role, 'plumbing');
});

test('only script-confirmed members are dimmed', () => {
  const r = build(v4());
  assert.equal(r.code, 0, r.out);
  const asset = file(r.data, 'src/asset/asset.mapper.js');
  assert.equal(asset.dim, true);
  assert.equal(asset.sameAs, 'src/space/space.mapper.js');
  assert.equal('dim' in file(r.data, 'src/space/space.mapper.js'), false, 'the file to read is not dimmed');
  // a member the script never grouped is labelled but not dimmed
  const an = v4();
  an.story.steps.find((s) => s.id === 'core2').files = [];
  const rep = an.story.steps.find((s) => s.id === 'rep'); rep.files.push('src/util/b.js'); rep.group.members.push({ name: 'util', files: ['src/util/b.js'] });
  const r2 = build(an);
  const b = file(r2.data, 'src/util/b.js');
  assert.equal(b.role, 'repeated');
  assert.equal('dim' in b, false);
});

test('core wins over repeated and is never dimmed', () => {
  const an = v4(); an.story.steps.find((s) => s.id === 'core2').files.push('src/asset/asset.mapper.js');
  const f = file(build(an).data, 'src/asset/asset.mapper.js');
  assert.equal(f.role, 'core');
  assert.equal('dim' in f, false);
});

test('a differing member carries its note and is not dimmed', () => {
  const f = file(build(v4()).data, 'src/observation/observation.mapper.js');
  assert.equal(f.differs, 'Needs a cast: its view lacks the column.');
  assert.equal('dim' in f, false);
});

test('moved file carries movedFrom and similarity', () => {
  const f = file(build(v4()).data, 'src/new_place_name.js');
  assert.equal(f.movedFrom, 'src/old/name.js');
  assert.ok(f.similarity >= 90);
});

test('malformed new keys warn and are dropped', () => {
  const an = v4();
  an.pr.point = 'one long string';
  an.example.covers = 'core1';
  an.work = { key: 'ORG-1', title: 'x' };
  an.story.steps.find((s) => s.id === 'rep').group.read = 'src/space/space.mapper.js';
  const r = build(an);
  assert.equal(r.code, 2);
  assert.match(r.out, /pr\.point/); assert.match(r.out, /example\.covers/); assert.match(r.out, /work\.steps/); assert.match(r.out, /group\.read/);
  assert.equal('point' in r.data.pr, false);
  assert.equal('work' in r.data, false);
  assert.equal('group' in step(r.data, 'rep'), false);
  assert.deepEqual(r.data.example.covers, []);
});

test('warnings', () => {
  const cases = [
    [(a) => { delete a.story.steps[0].why; }, /core step "core1" has no why/],
    [(a) => { delete a.story.steps[2].group; }, /repeated step "rep" needs group\.read/],
    [(a) => { a.story.steps[2].group.members.push({ name: 'x', files: ['src/x.js'] }); }, /group file not in the step's files: src\/x\.js/],
    [(a) => { a.example.covers = ['nope']; }, /example\.covers names an unknown step: nope/],
    [(a) => { delete a.work.steps[1].here; }, /work needs exactly one step marked here \(found 0\)/],
    [(a) => { a.story.steps[0].role = 'weird'; }, /unknown role: weird/],
    [(a) => { a.work.steps[0].source = 'bogus'; }, /unknown source: bogus/],
    [(a) => { a.ticketVsCode.items[0].result = 'meh'; }, /unknown result: meh/],
    [(a) => { delete a.dismissedGroups; }, /suggested group g\d+ is not used/],
    [(a) => { a.work.steps[0].label = 'x'.repeat(41); }, /label over 40 characters/],
    [(a) => { a.ticketVsCode.basis = 'guess'; }, /ticketVsCode\.basis must be ticket or pr-description/],
  ];
  for (const [mutate, re] of cases) {
    const an = v4(); mutate(an);
    const r = build(an);
    assert.match(r.out, re, String(re));
    assert.equal(r.code, 2, String(re));
  }
});

const brief = (name) => fs.readFileSync(path.join(sess, 'brief', name), 'utf8');

test('brief index carries the point, bigger picture and example', () => {
  build(v4());
  const i = brief('INDEX.md');
  assert.match(i, /## The point[\s\S]*A blank value can mean three things\./);
  assert.match(i, /## Bigger picture[\s\S]*1 Read values from a parent \(ORG-10, Shipped\)[\s\S]*\[2 Store why a value is blank[^\]]*THIS PR\]/);
  assert.match(i, /## Follow this example[\s\S]*One record with three fields[\s\S]*passes through 2 of 2 core steps/);
  assert.match(i, /ticket\.md/);
});

test('story notes carry role and why', () => {
  build(v4());
  const s = brief('story.md');
  assert.match(s, /## 1\. Decide which kind of blank \(API\) \[core\]/);
  assert.match(s, /- Why: It tests that a key exists, not that it is null\./);
  assert.match(s, /read src\/space\/space\.mapper\.js/);
  assert.match(s, /Needs a cast: its view lacks the column\./);
});

test('ticket notes list differences first', () => {
  build(v4());
  const t = brief('ticket.md');
  assert.match(t, /## Not in this PR[\s\S]*Showing the reason to anyone[\s\S]*ORG-13/);
  assert.ok(t.indexOf('Missing reference rule') > 0 && t.indexOf('Missing reference rule') < t.indexOf('Nullable column'));
  assert.match(t, /design document the ticket cites is not in the repository/);
});

test('v3 session writes no ticket.md', () => {
  const an = v4(); an.version = 3;
  ['work', 'example', 'notInPr', 'ticketVsCode', 'dismissedGroups'].forEach((k) => delete an[k]); delete an.pr.point;
  an.story.steps.forEach((x) => { delete x.role; delete x.why; delete x.example; delete x.group; });
  build(an);
  assert.equal(fs.existsSync(path.join(sess, 'brief', 'ticket.md')), false);
  assert.doesNotMatch(brief('INDEX.md'), /## The point|## Bigger picture|## Follow this example/);
});
