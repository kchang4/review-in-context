# Understand Layer (stage 1) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the map page tell a reviewer who comes in blind what a PR is for, where it sits in the bigger picture, which files carry the idea, and why they are shaped that way.

**Architecture:** New optional keys in `annotations.json` (version 4) are validated and merged by `rcc.mjs` into `data.json`; `viewer.html` renders them on the map page, in the walkthrough and on file pages. The script does everything that needs no judgement: it suggests repeated and moved files in `rcc skeleton`, and fetches, saves and reuses the bigger-picture map in a new `rcc work` command.

**Tech Stack:** Node 18+ with no dependencies (`node:test` for tests), one-file `viewer.html` with no build step, git, optional Jira REST through the existing environment variables, headless Chrome (`--dump-dom`) for page checks.

**Spec:** `docs/superpowers/specs/2026-12-15-understand-layer-design.md`. Where its sections disagree, "Decisions settled with the reviewer (2026-12-16)" wins, then "Decisions made by the designer". Words: `GLOSSARY.md`.

## Global Constraints

- `rcc.mjs`: Node 18+, no dependencies. `viewer.html`: one file, no build step, no dependencies.
- Every new key is optional. A version 3 session with none of them must produce the same page as before.
- Nothing specific to a company, PR or technology in `SKILL.md`, `agents/analyst.md`, `README.md`, warnings or UI copy. Examples stay neutral (web / API / database, `ORG-123`).
- Page words: "bigger picture" (never "epic" except as a ticket's type), "walkthrough" (never "story" for the PR's steps), "the point", "Not in this PR", "Ticket says / code does".
- Format keys: `pr.point`, `work`, `story` (unchanged name), `example`, `notInPr`, `ticketVsCode`, `dismissedGroups`.
- `role` ∈ `core | repeated | plumbing | tests`. `source` ∈ `ticket+code | ticket | title | code | inferred | not found`. `result` ∈ `as-written | differently | not-in-pr | not-in-ticket`. `example.source` ∈ `scenario | test | constructed`.
- Every `label` is at most 40 characters.
- A file is dimmed only when the script confirmed it; nothing is ever hidden.
- No pass/fail colours and no score on "Ticket says / code does".
- Existing rule: never post to GitHub from the script outside Submit; no credentials stored.
- Git: commit after each task on branch `understand-layer`; commit messages end with `Co-Authored-By: Claude Fable 5.2 <noreply@anthropic.com>`. Do not push.

## Review Focus

1. **A version 3 session with none of the new keys.** Expect the same page as before, byte for byte in `data.json` apart from keys that are absent. (Task 2 test `v3 annotations build unchanged`; Task 7 check on the PR 1564 session.)
2. **New keys with the wrong shape** (`pr.point` a string, `example.covers` not a list, `work.steps` missing, `group.read` a string). Expect a build warning naming the key, the bad part dropped, and a page that still renders. (Task 2 test `malformed new keys warn and are dropped`; Task 5 page check with the dropped keys.)
3. **A file that is in a core step and also a member of a repeated group.** Expect role core and not dimmed. (Task 2 test `core wins over repeated and is never dimmed`.)
4. **Files whose only shared change is a line or two** (an import, a version bump). Expect no suggested group. (Task 1 test `small look-alike changes are not grouped`.)
5. **`rcc work` with no Jira variables, or Jira returning an error or a ticket with no parent.** Expect the `NO_JIRA_ENV` guidance or a one-line error, exit code 0 for the no-variables case, no partial `map.json`, and `rcc build` still succeeding without `work`. (Task 3 tests `no jira env prints guidance` and `ticket with no parent is its own top`.)

---

## File structure

| File | Responsibility |
|---|---|
| `rcc.mjs` | Modify: skeleton suggestions, version 4 merge and warnings, `work` command, brief notes |
| `viewer.html` | Modify: map page header, walkthrough roles, lists, file banners, navigator marks |
| `test/helpers.mjs` | Create: temp git repo + temp `RCC_HOME`, `rcc(args, {cwd, home, input, env})` → `{code, out, err}`, `readSession(home)` |
| `test/skeleton-groups.test.mjs` | Create: Task 1 |
| `test/build-v4.test.mjs` | Create: Tasks 2 and 4 |
| `test/work.test.mjs` | Create: Task 3 (uses a local fake Jira HTTP server) |
| `test/page.mjs` | Create: `dumpDom(url)` using headless Chrome; skips with a message when Chrome is not found (`CHROME` env overrides the path) |
| `test/page.test.mjs` | Create: Tasks 5 to 7 |
| `test/fixtures/annotations-v4.json` | Create: a neutral version 4 file for the fixture repo |
| `SKILL.md`, `agents/analyst.md`, `README.md`, `GLOSSARY.md` | Modify: Task 8 |

Run all tests with `node --test test/`.

---

### Task 1: Suggested groups and moved files in `rcc skeleton`

**Files:**
- Create: `test/helpers.mjs`, `test/skeleton-groups.test.mjs`
- Modify: `rcc.mjs` (`skeleton()`, around lines 86-170)

**Interfaces:**
- Produces: `skeleton.json` gains top-level `groups: [{ id: "g1", files: [path, …], share: 0.0-1.0 }]` (files sorted; `share` is the lowest match of any member with the group's first file) and, on a renamed file, `similarity: 0-100` (from git's `R087` status) next to the existing `oldPath`. `rcc skeleton` prints a "Suggested groups" section listing each group and a "Moved" line per renamed file with its percentage.
- Produces: `makeRepo({ files, change })` in `test/helpers.mjs` returning `{ dir, home }` with a base commit on `main` and a second commit on a branch; `rcc(args, opts)`.

- [ ] **Step 1: Write `test/helpers.mjs` and the failing tests**

Fixture: six "record types" (`space`, `asset`, `location`, `observation`, `cost`, `item`), each with `src/<type>/<type>.mapper.js` and `src/<type>/<type>.repository.js` of about 20 lines. The change adds the same 6 lines to every mapper (with the type's name inside, in lower, Capitalised and plural forms) and the same 8 lines to every repository; `observation.mapper.js` gets 4 extra different lines; `src/util/a.js` and `src/util/b.js` each gain the same single import line; `src/old/name.js` is moved to `src/new/name.js` with one line changed.

```js
test('same change across record types is one group per file kind', …)
// groups has a group whose files are the 5 identical mappers + observation only if share >= 0.8, else 5;
// a second group with the 6 repositories; every share >= 0.8
test('a member that differs too much is left out', …)          // observation.mapper.js not in the mapper group
test('small look-alike changes are not grouped', …)            // util/a.js and util/b.js in no group
test('a moved file reports its similarity', …)                 // files entry for src/new/name.js has oldPath and similarity >= 90
test('output prints Suggested groups and Moved', …)            // stdout matches /Suggested groups/ and /Moved: src\/old\/name\.js/
```

- [ ] **Step 2: Run `node --test test/skeleton-groups.test.mjs`; expect all five to fail (no `groups` key).**

- [ ] **Step 3: Implement `suggestGroups(files) → [{id, files, share}]` in `rcc.mjs` and call it from `skeleton()`; record `similarity` when parsing `--name-status`.**

The method (the spec leaves it open; this is the decision):

```
changed(f)   = the set of f's added and removed lines, trimmed, blank lines dropped
words(f)     = path segments and file-name parts split on non-letters and on camelCase, lower-cased,
               length >= 3, each also with a trailing "s" or "es" removed and added
norm(f)      = changed(f) with every case-insensitive occurrence of a word in words(f) replaced by "§"
match(a, b)  = |norm(a) ∩ norm(b)| / max(|norm(a)|, |norm(b)|)
a file is eligible when it is shown, not a test or docs file, and |changed(f)| >= 3
group        = take eligible files in skeleton order; a file joins the first existing group whose
               first file it matches at >= 0.8, else starts a new group; keep groups of 2 or more
```

- [ ] **Step 4: Run the tests; expect PASS. Run `node --check rcc.mjs`.**
- [ ] **Step 5: Commit** (`Suggest repeated and moved files in skeleton`).

---

### Task 2: Version 4 format: validate, merge, roles

**Files:**
- Create: `test/build-v4.test.mjs`, `test/fixtures/annotations-v4.json`
- Modify: `rcc.mjs` (`ANNOTATION_VERSION`, `merge()` lines 172-272)

**Interfaces:**
- Consumes: `skeleton.json` `groups` and `similarity` (Task 1).
- Produces in `data.json` (all absent when not given):
  - `pr.point: string[]` (at most 3)
  - `work: { key, title, asOf, steps: [{ label, ticket, status, source, here?, outside?, corrected?, note?, updated? }] }`
  - `example: { title, source, unchanged?, setup, table?: {head, rows}, scenario?: [{line, owner, note?}], covers: string[], coreCount: number, coveredCore: number, extras: [{title, reaches}], unreached: string[] }`
  - `notInPr: [{ what, where, source, note? }]`
  - `ticketVsCode: { ticket, basis: "ticket" | "pr-description", items: [{ requirement, result, note?, files? }], unchecked: string[] }`
  - on each `story.steps[]`: `role?`, `why?`, `example?: {before?, after?}`, `group?: { read: string[], members: [{name, files}], note?, differs: [{file, how}] }`
  - on each `files[]`: `role?` (strongest of its steps: core > repeated > plumbing > tests), `dim?: true`, `sameAs?: path` (the matching `read` file), `differs?: string`, `movedFrom?: path`, `similarity?: number`
- `dim` is true only when the file is a group member, not in `read`, not in `differs`, its role is `repeated`, and it shares a skeleton group (Task 1) with a `read` file.

- [ ] **Step 1: Write the failing tests** (each builds the Task 1 fixture repo, writes an annotations file, runs `rcc build`, reads `data.json` and stdout)

```js
test('v3 annotations build unchanged', …)            // no new keys in data.json; no new warnings; version warning mentions 4 is optional
test('v4 keys are merged', …)                         // fixture: pr.point has 3 items; work.steps.length 3 with one here; example.coveredCore === 2 of coreCount 2
test('file roles come from steps, strongest wins', …) // a file in a core and a plumbing step has role "core"
test('only script-confirmed members are dimmed', …)   // identical mappers: dim true, sameAs "src/space/space.mapper.js"; a member not in any skeleton group: dim absent
test('core wins over repeated and is never dimmed', …)
test('a differing member carries its note and is not dimmed', …) // observation mapper: differs === "…", dim absent
test('moved file carries movedFrom and similarity', …)
test('malformed new keys warn and are dropped', …)    // point as string, covers as string, work without steps, group.read as string → 4 warnings naming the key; exit code 2; data.json lacks them
test('warnings', …) // one assertion per case below, each matching the quoted text
```

Warnings to implement, each naming the step or key: `core step "<id>" has no why`; `repeated step "<id>" needs group.read`; `group file not in the step's files: <path>`; `example.covers names an unknown step: <id>`; `work needs exactly one step marked here (found N)`; `unknown role|source|result: <value>`; `suggested group g1 is not used: add it to a step's group or to dismissedGroups with a reason`; `label over 40 characters: …`; `ticketVsCode.basis must be ticket or pr-description`.

- [ ] **Step 2: Run `node --test test/build-v4.test.mjs`; expect failures.**
- [ ] **Step 3: Implement in `merge()`; set `ANNOTATION_VERSION = 4`.** Version 3 files get one line: `annotations.json is version 3; version 4 adds the point, the bigger picture, roles, an example and two lists (all optional). See SKILL.md section 3.` and none of the old "re-read and fix" wording for that case. A suggestion counts as used when all its files are in one group's `read` + `members`, or it is listed in `dismissedGroups: [{ files, why }]`.
- [ ] **Step 4: Run the tests; expect PASS. Rebuild the existing PR 1564 session copy under a temp `RCC_HOME` and diff `data.json` against the original: no differences except none.**
- [ ] **Step 5: Commit** (`Annotation format 4: point, bigger picture, roles, example, lists`).

---

### Task 3: `rcc work`: fetch, save and reuse the bigger picture

**Files:**
- Create: `test/work.test.mjs`
- Modify: `rcc.mjs` (new `workCmd(sub, key, flags)`, dispatch, `ticketsCmd` save accepts `updated`, `build()` saves the map)

**Interfaces:**
- Consumes: existing `jiraCmd` fetch helpers and the shared tickets folder; `data.work` (Task 2).
- Produces:
  - `rcc work <KEY> [--refresh]`: fetches the ticket, its parents to the top, siblings under each parent, and one hop of linked tickets; saves each with `rcc tickets`' format plus `updated`; full description and comments only for the ticket, its parents and linked tickets, summary/status/type/parent/links/updated for the rest. Prints one line per ticket (`KEY | type | status | parent | links | summary`), marks tickets outside the parent chain `(from other work)`, then either `Saved map from <date>, N steps:` with the steps or `No saved map.`
  - `rcc work save <KEY>`: JSON array of tickets on stdin, same fields; for use without Jira variables.
  - `rcc build`: when `data.work` exists, writes `~/.review-code-in-context/work/<TOP>/map.json` as `{ key, title, asOf, steps }` with `here` removed, keeping the previous file as `map.prev.json`. `TOP` is `work.key`.
  - A saved step with `corrected: true` is kept by `--refresh` (only `status` and `updated` change).
  - `--refresh` updates `status` and `updated` on saved steps from Jira and reprints; it changes no labels.

- [ ] **Step 1: Write the failing tests** using a fake Jira (`http.createServer` on a random port, `JIRA_BASE_URL` pointed at it) serving a task `ORG-3` with parent story `ORG-2`, parent epic `ORG-1`, sibling `ORG-4`, and a `blocks` link to `ORG-9` under a different parent.

```js
test('fetches parents, siblings and one hop of links', …)   // stdout lists ORG-1..4 and ORG-9; ORG-9 line has "(from other work)"; ORG-9's own links are not fetched
test('saves updated time on each ticket', …)                // tickets/ORG-4/ticket.json has updated
test('no jira env prints guidance', …)                      // stdout starts NO_JIRA_ENV; exit code 0; no work/ folder created
test('work save accepts tickets on stdin', …)
test('build saves the map without here and keeps the previous one', …)
test('refresh keeps corrected steps and updates statuses', …)
test('ticket with no parent is its own top', …)             // map saved under work/ORG-7/
test('jira error prints one line and saves nothing', …)     // server returns 500 → stderr one line, no partial map.json
```

- [ ] **Step 2: Run `node --test test/work.test.mjs`; expect failures.**
- [ ] **Step 3: Implement `workCmd`, the dispatch line, the `updated` field in ticket saving, and the map save in `build()`.**
- [ ] **Step 4: Run the tests; expect PASS.**
- [ ] **Step 5: Commit** (`rcc work: fetch, save and reuse the bigger picture`).

---

### Task 4: Notes on disk

**Files:**
- Modify: `rcc.mjs` (`writeBrief()` lines 273-327), `test/build-v4.test.mjs`

**Interfaces:**
- Consumes: `data.json` shape from Task 2.
- Produces: `brief/INDEX.md` starts with the point, one line for the bigger picture (`1 Label ✓ · [2 This PR] · …`) and one for the example with its coverage; `brief/story.md` gives each step's role and why; new `brief/ticket.md` holds "Not in this PR" and "Ticket says / code does" (differences first); `INDEX.md` links `ticket.md`.

- [ ] **Step 1: Add failing tests** `brief index carries the point, bigger picture and example`, `story notes carry role and why`, `ticket notes list differences first`, `v3 session writes no ticket.md`.
- [ ] **Step 2: Run; expect failures.**
- [ ] **Step 3: Implement in `writeBrief()`.**
- [ ] **Step 4: Run; expect PASS.**
- [ ] **Step 5: Commit** (`Notes: point, bigger picture, example, ticket page`).

---

### Task 5: Map page header: the point, bigger picture, example

**Files:**
- Create: `test/page.mjs`, `test/page.test.mjs`
- Modify: `viewer.html` (map page render; CSS near the `.lanes` rules; `reloadData` signatures)

**Interfaces:**
- Consumes: `data.pr.point`, `data.work`, `data.example` (Task 2).
- Produces: DOM hooks used by later tasks and tests: `.point`, `.bigpic` with `.bstep` children (`.bstep.here`, `.bstep.outside`, `.bstep.corrected`), `.follow` (the example line), detail cards opened through the existing step-detail mechanism; `dumpDom(url, { width: 1440, height: 900 })` in `test/page.mjs`.

- [ ] **Step 1: Write `test/page.mjs` and failing tests** (start `rcc start --no-open` on the fixture session, dump the DOM)

```js
test('map page shows the point, the strip and the example line in that order', …)
test('the current step is marked and shows "This PR"', …)             // .bstep.here text
test('an outside step says "from other work"; a corrected one "corrected by reviewer"', …)
test('the strip shows its as-of time', …)
test('example line shows coverage', …)                                 // "passes through 2 of 2 core steps"
test('constructed example is labelled "constructed, not run"', …)
test('unchanged example is labelled "already exists and should behave the same"', …)
test('page with dropped malformed keys still renders the walkthrough', …)
test('v3 session has none of .point .bigpic .follow', …)
```

- [ ] **Step 2: Run `node --test test/page.test.mjs`; expect failures (or a skip message if Chrome is absent; then verify by hand and say so).**
- [ ] **Step 3: Implement.** Clicking a `.bstep` opens a card with ticket, status, source and note. Clicking `.follow` opens a card with setup, the table, the scenario (each line with who makes it true: "this PR", a ticket key, or "nobody found"), extras and unreached. Add the new keys to the in-place reload comparison so the page redraws when they change. Dark mode uses the existing variables.
- [ ] **Step 4: Run; expect PASS.**
- [ ] **Step 5: Commit** (`Map page: the point, bigger picture, example`).

---

### Task 6: Walkthrough roles, why, collapsed groups, two lists

**Files:**
- Modify: `viewer.html` (`storyBox`, `storyDetail`, step CSS), `test/page.test.mjs`

**Interfaces:**
- Consumes: step `role`, `why`, `example`, `group`; `data.notInPr`; `data.ticketVsCode`.
- Produces: `.sstep.core|.repeated|.plumbing|.tests`; `.rolebar` (one collapsed line per non-core role within a lane, with a count, expands in place); `.why` on core steps; `.lists` with `.notin` and `.tvc` (collapsed to a count); the word "Walkthrough" as the section heading.

- [ ] **Step 1: Add failing tests**

```js
test('core steps show their why on the map', …)
test('non-core steps are collapsed to one line per role per lane', …)      // .rolebar text "Same change × 6 · read 1 set, skip 10 files"
test('a role is written as a word, not only a colour', …)
test('step detail shows "Why it\'s shaped this way" and "In the example"', …)
test('lists show counts and open in place', …)                             // "Not in this PR (2)", "Ticket says / code does (1 differs)"
test('ticket-vs-code lists differences first and has no pass/fail classes', …) // no .ok/.fail/.pass on .tvc rows
test('pr-description basis retitles the list', …)                           // "PR description says / code does", plus "No ticket was read"
test('one-screen rule', …) // at 1440×900: bottom of .lists <= 900 for the fixture (6 core steps, 3 collapsed lines)
```

- [ ] **Step 2: Run; expect failures.**
- [ ] **Step 3: Implement.** For the one-screen rule, measure with a small script evaluated through `--dump-dom` (write the measured bottom into a `data-bottom` attribute on `body` when `?measure=1` is in the URL).
- [ ] **Step 4: Run; expect PASS.**
- [ ] **Step 5: Commit** (`Walkthrough: roles, why, collapsed groups, two lists`).

---

### Task 7: File pages and navigator

**Files:**
- Modify: `viewer.html` (`fileStory`, file header, navigator/file list, reviewed ticks), `test/page.test.mjs`

**Interfaces:**
- Consumes: file `role`, `dim`, `sameAs`, `differs`, `movedFrom`, `similarity`; step `why`/`example`.
- Produces: `.filebanner` above the code; `.chip.core`, `.chip.dim` in the navigator and file list; a "Mark the N copies reviewed" control on the group's entry.

- [ ] **Step 1: Add failing tests**

```js
test('file strip shows the why and the example for its step', …)
test('a copy shows "Same change as <file>" linking to it', …)
test('a differing member shows how it differs and is not dimmed', …)
test('a moved file shows "Moved from <old>, N% unchanged"', …)
test('core files are marked and copies are dimmed in the navigator, and still open', …)
test('mark copies reviewed ticks members only', …)   // read files and differing files stay unticked
test('v3 session file page has no .filebanner and no .chip.dim', …)
```

- [ ] **Step 2: Run; expect failures.**
- [ ] **Step 3: Implement.** The banner sits outside the windowed code rows so row heights are unchanged. "Mark the N copies reviewed" uses the existing reviewed-state API, one call per file.
- [ ] **Step 4: Run; expect PASS. Then open the real PR 1564 session (`rcc resume 202611201420-9f68 --no-open` under the real home) and confirm by DOM dump that none of the new classes appear.**
- [ ] **Step 5: Commit** (`File pages: banners, marks and dimming`).

---

### Task 8: Instructions and docs

**Files:**
- Modify: `SKILL.md` (sections 2b, 3, 4, "Where things are kept"), `agents/analyst.md`, `README.md`, `GLOSSARY.md`

**Interfaces:**
- Consumes: every name above.

- [ ] **Step 1: `SKILL.md` section 2b**: add the bigger-picture step: run `rcc work <KEY>`; reuse a saved map if offered and adjust it; build steps from parents, siblings and linked tickets; give each a `source`; mark outside steps; when no ticket can be read, skip the strip and say so.
- [ ] **Step 2: `SKILL.md` section 3**: document the version 4 keys with the neutral example from the spec; the rules: write the point (problem, what it does, what it leaves out); every step gets a role and every core step a why; use the suggested groups or dismiss them with a reason; choose the example from the ticket's scenarios first, then tests, then constructed, by coverage, with extras and unreached; for a scenario that reaches past the PR give each line an owner; when behaviour does not change say so and still follow the existing workflow; write "Not in this PR" and "Ticket says / code does" with sources and neutral wording; one reading order, say when it departs from run time; the map page is orientation: one line per item, detail in the card. Replace "story" with "walkthrough" in prose (the key stays `story`). Set `"version": 4`.
- [ ] **Step 3: `SKILL.md` section 6**: when the reviewer corrects a bigger-picture step in chat, edit `work.steps`, set `"corrected": true`, rebuild.
- [ ] **Step 4: `agents/analyst.md`**: add one line: report in the final message any file found to be a copy of another.
- [ ] **Step 5: `README.md`**: a short "Understanding a PR" section describing the map page top to bottom; add `work` to the helper table; `GLOSSARY.md` unchanged unless a term changed during the build.
- [ ] **Step 6: Check**: `git grep -n -i -E "epic|\bstory\b" SKILL.md README.md` shows "epic" only as a ticket type and "story" only as a ticket type or the format key; no company, product or technology names were added (`git diff main -- SKILL.md agents README.md | git grep -n --no-index -i -E "…"` by eye).
- [ ] **Step 7: Commit** (`Instructions: bigger picture, walkthrough roles, example, lists`).

---

### Task 9: Acceptance on the real PR

**Files:** none in the repo (session data only).

- [ ] **Step 1:** In `/Users/kchang/development/ace`, check out PR 1671 in a worktree, run `rcc skeleton`. Expected: suggested groups cover the six record types' mappers, repositories, record models and formula providers; no group of unrelated files.
- [ ] **Step 2:** Run `rcc work ACE-2980` (or `rcc work save` from `acli` output when the Jira variables are not set). Expected: ACE-2713 and ACE-3303 as parents, ACE-2981 as sibling, ACE-2973 and ACE-2971 marked "from other work".
- [ ] **Step 3:** Write version 4 annotations for PR 1671 from the trial write-up (`~/.review-code-in-context/trials/ACE-2980-PR-1671.md`), with the example taken from the scenarios on ACE-2713 and values from the PR's integration test. `rcc build` is clean.
- [ ] **Step 4:** Open the page. Check against the spec's Acceptance section: the point; five bigger-picture steps with sources; six core steps each with a why; one repeated entry for the six record types with the observation mapper called out; the example with coverage and a scenario whose later lines belong to ACE-2981; the two lists; the one-screen rule at 1440×900.
- [ ] **Step 5:** Run `node --test test/`; all pass. Report anything that does not match, with a screenshot.
