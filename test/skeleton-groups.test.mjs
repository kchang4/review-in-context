import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import { makeRepo, rcc, sessionDir, readJson } from './helpers.mjs';

const { dir, home } = makeRepo();
const res = rcc(['skeleton'], { cwd: dir, home });
const sk = readJson(path.join(sessionDir(home), 'skeleton.json'));
const groups = sk.groups || [];
const groupOf = (f) => groups.find((g) => g.files.includes(f));

test('skeleton runs', () => { assert.equal(res.code, 0, res.err); });

test('same change across record types is one group per file kind', () => {
  const mapper = groupOf('src/space/space.mapper.js');
  const repo = groupOf('src/space/space.repository.js');
  assert.ok(mapper, 'mapper group exists');
  assert.ok(repo, 'repository group exists');
  assert.notEqual(mapper, repo);
  for (const t of ['asset', 'location', 'cost', 'item']) assert.ok(mapper.files.includes(`src/${t}/${t}.mapper.js`), t + ' mapper in group');
  for (const t of ['space', 'asset', 'location', 'observation', 'cost', 'item']) assert.ok(repo.files.includes(`src/${t}/${t}.repository.js`), t + ' repository in group');
  for (const g of groups) assert.ok(g.share >= 0.8, 'share ' + g.share);
});

test('a member that differs too much is left out', () => {
  assert.equal(groupOf('src/observation/observation.mapper.js'), undefined);
});

test('small look-alike changes are not grouped', () => {
  assert.equal(groupOf('src/util/a.js'), undefined);
  assert.equal(groupOf('src/util/b.js'), undefined);
});

test('a moved file reports its similarity', () => {
  const f = sk.files.find((x) => x.path === 'src/new_place_name.js');
  assert.equal(f.oldPath, 'src/old/name.js');
  assert.ok(f.similarity >= 90, 'similarity ' + f.similarity);
});

test('output prints Suggested groups and Moved', () => {
  assert.match(res.out, /Suggested groups/);
  assert.match(res.out, /Moved: src\/old\/name\.js/);
});
