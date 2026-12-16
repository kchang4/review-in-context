# Understand layer: design

Date: 2026-12-15. Status: awaiting approval (grilled 2026-12-16). Branch: `understand-layer` (cut from `lean-review-launcher`, which is not yet in `main`).

## Intent

A reviewer who comes to a PR blind should be able to say, after reading the map page, what the PR is for, where it sits in the larger piece of work, which few files carry the idea, and why those changes are shaped the way they are. Today the skill shows where each change sits in a workflow. That is not enough: the reviewer still cannot tell why the change exists, what is different afterwards, or which of 56 files matter.

The method was tried by hand on a real open PR (akitabox/ace #1671, ticket ACE-2980) and the write-up is the reference for what "good" looks like: `~/.review-code-in-context/trials/ACE-2980-PR-1671.md`. Keep judging the build against that PR.

## Goals

1. **The point.** Up to three plain sentences at the top of the map page: the problem, what this PR does about it, what it deliberately does not do.
2. **Bigger-picture strip.** One level above the walkthrough: the steps of the larger piece of work, which ticket owns each, its status, and which one is this PR. Each step says where it came from.
3. **Core, repeated, plumbing, tests.** Every story step and every file has a role. Files that carry the same change are grouped; the reviewer reads one and skips the rest. Moved or renamed files are named as such.
4. **One example followed through.** One concrete thing (a record, a request, a deploy) followed through the steps, before and after. The skill picks the example that passes through the most changes, says how many, adds small extra examples for the rest, and lists what no example reaches.
5. **Why, at each step.** The story is the reading order. Each core step says why the change is shaped this way, and what to check.
6. **Not in this PR.** What a reader would assume this PR does but it does not, and where that goes (a sibling ticket, a parent, nowhere found).
7. **Ticket says / code does.** Each requirement of the ticket: done as written, done differently (how), not in this PR, or in the PR but not in the ticket. Plus what could not be checked.

## Non-goals

- No grades or verdicts of any kind: no conventions check, no guidelines grade, no readability grade. These were discussed and removed. Item 7 states differences; it does not score them.
- Stage 2 (below) is not part of this build.
- No sharing of the bigger-picture map between people. It lives on the reviewer's machine.
- No change to how comments, chat, tickets fetching or submitting work.

## Anti-goals

- **A report to read instead of a PR to read.** The map page must stay one screen of orientation, with detail behind a click. If the page breaks the one-screen rule (decision 3 below), it has failed.
- **Unsourced claims.** Every bigger-picture step, every "not in this PR" line and every ticket-versus-code line says whether it came from a ticket, from code, or is inferred, and says "not found" or "not checked" plainly.
- **Anything specific to one company, PR or technology in the skill.** Examples in `SKILL.md` and warnings stay neutral.
- **Paying for it when it is not wanted.** Every new key is optional. A session without them looks exactly as it does today.

## Constraints

- `rcc.mjs`: Node 18+, no dependencies. `viewer.html`: one file, no build step, no dependencies.
- Existing sessions (annotations version 3) must keep working unchanged.
- Rendering stays windowed for large files; the new UI is on the map page and in the per-file story strip, not in the code rows.
- Token cost: the script does everything that needs no judgement (fetching tickets, detecting repeated and moved files, saving and reusing the bigger-picture map). Claude names and explains.
- The page updates in place on `rcc build`, as now.

## Approaches considered

- **A. Extend the existing story (chosen).** Add the point and the bigger-picture strip above the story; add a why, a role and the example to each step; collapse repeated files; add two short lists under the story. Reuses lanes, steps, click-to-open detail and file ordering. Costs a change to the annotation format and the viewer together.
- **B. A separate "Understand" page.** The trial document as its own page. Faster, but it sits beside the code, duplicates the story, and the example and the why are not there when the reviewer is in a file.
- **C. A plus live bigger-picture updates in one go.** The update machinery is the largest and riskiest part and does not help on day one.

Chosen by the reviewer: **A, in two stages.** This document specifies stage 1 and records what stage 2 must be able to add.

## Stage 1 design

### Annotation format (version 4; all new keys optional)

```json
"pr": { "summary": "…", "point": ["The problem, one sentence.", "What this PR does.", "What it does not do."] },

"work": {
  "key": "ORG-200", "title": "Regional reporting", "asOf": "2026-12-15T17:00:00Z",
  "steps": [
    { "label": "Capture region in the app", "ticket": "ORG-210", "status": "Shipped", "source": "ticket" },
    { "label": "Copy region into the warehouse", "ticket": "ORG-223", "status": "In review", "source": "ticket+code", "here": true },
    { "label": "Show region on the dashboard", "ticket": null, "status": null, "source": "not found", "note": "No ticket found." }
  ]
},

"story": { "steps": [
  { "id": "classify", "system": "api", "label": "Decide which kind of blank", "files": ["src/a.ts"],
    "role": "core", "why": "Why it is shaped this way, one or two sentences.", "watch": "What to check.",
    "example": { "before": "What the example looks like here before the PR.", "after": "…and after." },
    "short": "…", "from": "…", "to": "…" },
  { "id": "carry", "system": "api", "label": "Carry it through each record type", "role": "repeated",
    "files": ["src/space/mapper.ts", "src/asset/mapper.ts"],
    "group": { "read": ["src/space/mapper.ts"], "members": [ { "name": "asset", "files": ["src/asset/mapper.ts"] } ],
               "note": "Same change in each; read one.",
               "differs": [ { "file": "src/observation/mapper.ts", "how": "Needs a cast: its view lacks the column." } ] } }
] },

"example": {
  "title": "One space with three formula fields",
  "source": "scenario",
  "scenario": [ { "line": "Given a field cannot compute a value", "owner": "here", "note": "stored as failed" },
                { "line": "When I view the record", "owner": "ORG-224", "note": "not built yet" } ],
  "setup": "Plain sentences describing the example.",
  "table": { "head": ["Field", "Before", "After"], "rows": [["…", "…", "…"]] },
  "covers": ["classify", "store"],
  "extras": [ { "title": "The problem goes away", "reaches": "Clearing a stored state" } ],
  "unreached": ["Insert or delete of a value row (trigger tests only)"]
},

"notInPr": [ { "what": "Showing the state to anyone", "where": "ORG-224", "source": "ticket", "note": "optional" } ],

"ticketVsCode": {
  "ticket": "ORG-223",
  "items": [ { "requirement": "Nullable state column", "result": "as-written", "note": "optional", "files": [] } ],
  "unchecked": ["The plan document the ticket cites is not in the repository."]
}
```

- `role` is one of `core`, `repeated`, `plumbing`, `tests`. A step with no role is drawn as today.
- `source` is one of `ticket+code`, `ticket`, `title`, `code`, `inferred`, `not found`.
- `result` is one of `as-written`, `differently`, `not-in-pr`, `not-in-ticket`.
- `work.steps` has exactly one `"here": true`.
- `example.covers` lists story step ids. The page shows "passes through N of M core steps".
- Moved or renamed files need no annotation: the skeleton already knows.

### Script (`rcc.mjs`)

- **Repeated and moved files, no AI.** `rcc skeleton` additionally prints suggested groups: files whose added and removed lines are the same once the words that differ between their paths are blanked out (for example `space`/`Space`/`spaces` against `asset`/`Asset`/`assets`), and files git reports as moved or renamed, with the percentage unchanged. Suggestions only: Claude confirms, names the group, picks which copy to read, and records any member that differs. The suggestions are saved in `skeleton.json` so the build can warn when a suggested group was ignored without a reason. The matching method is the builder's choice; it must be deterministic and must not group files that merely look alike in a few lines (a group needs most of each file's changed lines to match).
- **Bigger-picture map, saved and reused.** New `rcc work <KEY>`: with Jira environment variables set it fetches the ticket under review (KEY), its parents up to the top, its siblings under each parent, and every ticket linked to it by one hop (blocks, is blocked by, implements, relates to), whichever parent those sit under (key, type, summary, status, parent, links, updated time; descriptions and comments only for the ticket under review, its parent story, and tickets linked to it) and saves them in the existing shared tickets folder. Without them it prints the same `NO_JIRA_ENV` guidance as `rcc jira`, and `rcc work save <KEY>` accepts the same information on stdin, as `rcc tickets save` does. `rcc work <KEY>` then prints the list compactly for Claude to turn into steps. The finished steps are saved to `~/.review-code-in-context/work/<TOP>/map.json` (TOP is the topmost parent of the reviewed ticket, or the ticket itself when it has none) when `rcc build` runs, and a later review under the same top parent is offered that map (with its age) by `rcc work <KEY>` so Claude adjusts it instead of rebuilding it. Stage 1 refreshes only on request (`rcc work <KEY> --refresh`) and at session start; statuses are refreshed by the script, labels are not touched.
- **Build checks** (warnings, as now): a `core` step with no `why`; a `repeated` step with no `group.read` or with a `read` or member file that is not in its `files`; `example.covers` naming an unknown step; a `work` with no step or more than one marked `here`; an unknown `role`, `source` or `result`; a suggested group that the story neither uses nor dismisses (`"dismissedGroups": [{"files": […], "why": "…"}]`); any `label` over 40 characters.
- **Notes on disk.** `brief/INDEX.md` gains the point, the bigger-picture strip and the example in a few lines; `brief/story.md` gains the why and role per step; new `brief/ticket.md` holds "not in this PR" and "ticket says / code does".
- `ANNOTATION_VERSION` becomes 4. Version 3 files build without new warnings about the new keys; the version warning says what version 4 adds and that it is optional.

### Page (`viewer.html`)

Map page, top to bottom:

```
The point (up to three sentences)
BIGGER PICTURE  1 Step ✓ · 2 Step ✓ · [3 This PR] · 4 Step (in progress) · 5 Step (no ticket)     as of 2:14 pm
FOLLOW  One space with three formula fields · passes through 5 of 6 core steps   [open]
Story (lanes as today)
  1 ● Two new places to keep a state      core      why: one line
  2 ● Which kind of blank                 core      why: one line
  7 ○ Same change × 6 record types        repeated  read 1, skip 5
  8 ○ Wiring and declarations             plumbing
Not in this PR (n)        Ticket says / code does (n differ)
```

- The bigger-picture strip is one line; clicking a step opens the same kind of detail card as a story step (ticket, status, source, note). The current step is filled.
- The example line opens a card with the setup, the table, the extras and what is unreached.
- Core steps are drawn solid and prominent; repeated, plumbing and tests are drawn lighter and may be collapsed by default into their one line. The role is text as well as colour.
- A step's detail card gains "Why it's shaped this way" above the existing from/to/watch, and "In the example" with before and after.
- The two lists are collapsed to a count and open in place. Ticket-versus-code lists the ones that differ first; "as written" lines are collapsed behind a count.
- File page: the story strip already shows the file's step; it gains the why and the example's before/after for that step. A file in a `repeated` group shows a one-line banner above the code: "Same change as `<read file>`" (a link), or how this one differs. A moved file shows "Moved from `<old path>`, N% unchanged".
- File navigator and file list: core files are marked; repeated-group members other than the one to read are dimmed and can be marked reviewed together from the group's entry.
- Nothing new is rendered when a key is absent.

### Skill instructions (`SKILL.md`, `agents/analyst.md`)

- Section 2b gains the bigger-picture step: run `rcc work <KEY>`, reuse a saved map if offered, and build the steps from the tickets, stating the source of each.
- Section 3 gains, in neutral wording: write the point; give every step a role and every core step a why; use the suggested groups; choose the example by coverage (list the candidates' coverage, pick the highest, add extras, list what is unreached); write "not in this PR" and "ticket says / code does" from the ticket's own requirements, each with its source.
- A rule that the map page is orientation: one line per item, detail in the card.
- The analyst helper is unchanged in what it writes (it does not write story-level keys); it is told to report in its five-line reply any file it found to be a copy of another.

### Acceptance

- Rebuild a session for ace PR 1671 with the new keys and compare the map page with the trial write-up: the point, the five bigger-picture steps with sources, six core steps with a why each, one repeated group covering the six record types with the observation mapper called out, the example with its coverage, the not-in-this-PR list, and the ticket-versus-code differences must all be there, and the page must meet the one-screen rule (decision 3 below).
- The earlier PR 1564 session (version 3, no new keys) renders exactly as before.
- `rcc skeleton` on PR 1671 suggests the repeated group across the six record types without help, and does not suggest a false group.
- Build warnings fire for each case listed above.

## Decisions settled with the reviewer (2026-12-16)

These override anything else in this document that disagrees.

1. **Words.** On the page and in the docs the larger piece of work is the **bigger picture** (format key `work`); "epic" appears only as the type of a ticket that is one. The PR's own sequence of steps is the **walkthrough** (the format key stays `story`, so old sessions work); "story" on the page means a ticket of that type. See `GLOSSARY.md`.
2. **Where bigger-picture steps come from.** The reviewed ticket's parents, its siblings, and tickets linked to it by one hop, whatever parent those sit under. A step from outside the reviewed ticket's own parent chain is marked "from other work" (`"outside": true`). On the trial PR two of the five steps were only reachable through links.
3. **No ticket, or the tracker cannot be read.** No bigger-picture strip. The point comes from the PR description and the code. The comparison is titled "PR description says / code does" (`ticketVsCode.ticket` is null and `"basis": "pr-description"`), and the page says no ticket was read.
4. **There is always something to follow.** When the PR changes no behaviour, the point says so, and the example is the existing workflow that passes through the most changes, labelled "this workflow already exists and should behave the same" (`"unchanged": true`; per-step `before`/`after` may be left out).
5. **Where the example comes from**, in order of preference: the ticket's user-story scenarios (Given / When / Then), then the PR's tests, then constructed. `example.source` is `scenario`, `test` or `constructed`; a constructed one is labelled "constructed, not run". Concrete values come from the PR's tests where they exist and are never shown as observed otherwise. With several scenarios, the one passing through the most changes is the example and the rest feed `extras`.
6. **A scenario that is bigger than the PR.** Show the whole scenario; each line says who makes it true: this PR (`"owner": "here"`), another ticket (its key), or nobody found (`null`). Lines owned by others are also the first source for "Not in this PR".
7. **Dimming.** A file is greyed in the file list only when the script confirmed it carries the same change as the file to read. Claude's judgement can label a file (plumbing, tests, repeated) but cannot grey one out. A set group built by Claude may only grey the member files that sit in a script-confirmed file group. Greyed files still open normally.
8. **One order.** The walkthrough has one order, the reading order Claude chooses. It usually follows run time; a step placed out of run-time order says so in its why.
9. **"Ticket says / code does" stays**, in neutral wording, with no pass or fail colours and no counts presented as a score.
10. **Correcting the bigger picture.** The reviewer says what is wrong in the page chat; Claude corrects `work.steps` and rebuilds. A corrected step is marked `"corrected": true`, shown as "corrected by reviewer", saved with the shared map, and never overwritten by a later refresh (a refresh may still update its status). No editing controls on the strip in stage 1.

## Decisions made by the designer (not by the reviewer; correct any that are wrong)

1. **What a repeated group is.** Two levels. The script suggests *file groups*: files with the same change (on PR 1671 about four: the six mappers, the six repositories, the six record models, the six formula providers). Claude may combine parallel file groups into one *set group* when each member is the same set of files for a different thing (a record type, a region, a client). The story shows one entry for a set group. The `group` shape is therefore:
   `"group": { "read": ["src/space/mapper.ts", "src/space/repository.ts"], "members": [ { "name": "asset", "files": ["src/asset/mapper.ts", "src/asset/repository.ts"] } ], "note": "…", "differs": [ { "file": "…", "how": "…" } ] }`
   `read` is always a list (one file for a plain file group). The entry reads "Same change × 6: read the space set (4 files), skip 20". A member file's banner links to the matching file in `read` (matched by the script's file group; if there is none, to the first `read` file). "Mark reviewed together" marks every member file but not the `read` files and not any file listed in `differs`. A script suggestion counts as used when all its files appear in one group's `read` plus `members`.
2. **Where the saved bigger-picture map is offered and refreshed.** Not in `rcc skeleton`, which stays offline and runs before the ticket key is known. `rcc work <KEY>` is the only place: it fetches, then prints either "saved map from <date>, N steps" with the steps, or "no saved map". "At session start" means section 2b of `SKILL.md` tells Claude to run it. Without the Jira variables no status refresh happens; the strip shows its `asOf` time and Claude re-saves with `rcc work save` if it read the tickets another way.
3. **The one-screen rule.** At 1440×900, with nothing opened, the map page shows without scrolling: the point, the bigger-picture strip, the example line, every core step with its one-line why, one line each for repeated, plumbing and tests, and the two counts. To get there, non-core steps are collapsed by default into one line per role within their lane, and lanes may be compressed. "Longer than the trial's short version" is replaced by this rule.
4. **A file's role.** Taken from the steps it is in; the strongest wins, in the order core, repeated, plumbing, tests. Only repeated-group members that are not in `read`, not in `differs`, and confirmed by the script are dimmed (see reviewer decision 7). Nothing is ever hidden: dimmed files stay in the navigator and open normally.
5. **The shared `map.json`.** Holds `key`, `title`, `asOf` and the steps without `here`; each step keeps its ticket key and that ticket's Jira `updated` time (`"updated"`, null when unknown; `rcc tickets save` accepts an optional `updated`). `here` is worked out per session from the session's linked ticket. Last build wins; the previous file is kept as `map.prev.json`.
6. **Old sessions.** The moved-file banner, and anything else that needs new skeleton data, appears only when the session's `skeleton.json` has that data. A version 3 session is byte-for-byte the same page as before.

## Stage 2 (not in this build; must remain possible)

Keeping the bigger-picture map fresh: the server checks Jira and the base branch every few minutes with no AI; a changed ticket's card is marked stale and re-read only when needed; quiet updates for status, a dot for far-away edits, a notice for the reviewed ticket, its parent and its handoff neighbours, a banner when a merged sibling touches this PR's files; a "Re-check" button that is the only step costing tokens; a warning (not a block) at Submit; sibling cards checked against their PRs where adjacent. Stage 1 must therefore store, per bigger-picture step and per saved ticket, the ticket key and its Jira `updated` time, and keep `work.asOf`.

## Left to the builder

- The exact matching method for repeated files, within the rule above.
- Layout details, colours and wording of labels, following the existing page's style and dark mode.
- How collapsed groups expand, and keyboard handling, consistent with existing steps.
- Internal structure of the new code in `rcc.mjs` and `viewer.html`.
