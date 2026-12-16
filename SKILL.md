---
name: review-code-in-context
description: Review the checked-out pull request file by file in a browser view that shows each change inside its whole file, with what calls it and what it uses, a chat with Claude anchored to the line you click, and line comments posted back to the GitHub PR. Use for /review-code-in-context, "review this PR in context", or "--resume" to pick up an earlier review session.
---

# Review code in context

The reviewer has pulled a PR branch and wants to understand and review it. You prepare an analysis of every changed file, open a local page that shows it, then stay in the terminal answering the questions they ask from that page until they submit their review.

Everything mechanical is done by `rcc.mjs`, which sits next to this file. Call it as `node "<this skill's folder>/rcc.mjs" <command>`, shortened to `rcc` below. It needs Node 18 or newer and git. Never rewrite or re-implement it, and never edit `viewer.html`.

Sessions are saved outside the repository, under `~/.review-code-in-context/sessions/<id>/`, so nothing is added to the working tree and a review survives a closed terminal or a restart.

## Running in a sandbox

`rcc` writes under `~/.review-code-in-context/` and runs a server on localhost, and `gh` needs to reach github.com. If the harness sandboxes shell commands, these may fail (permission errors, or `gh` reporting a TLS or network error, in which case no PR is detected). Run `rcc` and `gh` with the sandbox disabled, or ask the reviewer to allow them, rather than carrying on without a PR.

## Which mode

- `--resume` in the arguments: go to "Resuming".
- Otherwise start a new session at step 1. An optional argument is the base branch to compare against, for example `origin/main`.

## 1. First time in this repository: setup

Run `rcc config get`. If it prints `{}`, do this once, then continue:

1. Look at `git remote -v`. If the remote is GitHub, check `gh auth status`. If `gh` is missing or not signed in, tell the reviewer the review still works but comments will be saved to a file, and that running `gh auth login` themselves fixes it. If the remote is not GitHub, say that posting comments back is only supported for GitHub in this version.
2. Ask the reviewer what they use to track tasks (Jira, Linear, GitHub issues, something else, or nothing) and whether you already have a way to read it here (an MCP server or a signed-in CLI). If you do, use it later for context. If not, carry on without it.
3. Save the answers: `rcc config set prHost github`, `rcc config set tracker jira`, `rcc config set trackerAccess "<how you read it, or none>"`.

Never ask the reviewer to paste a token or password into the chat, and never store credentials. Signing in is something they do themselves with the tool's own login command.

## 2. Start the session

Run `rcc skeleton`. Do not pass a base when the branch has a PR: it uses the PR's own base (so a stacked PR is not diffed against `main`). Pass one only when there is no PR, and add `--force-base` to override a PR's base. If it warns that no PR was detected, say so; the base was guessed. It works out the base, creates the session, and prints every changed file with its changes and their line ranges. Files marked "not shown" (lock files, generated files, binaries) need no analysis.

If it prints a NOTE about earlier unfinished sessions, mention it in one line and carry on with the new one unless the reviewer says to resume.

## 2b. Read what has already been said

**On the PR.** Run `rcc comments`. It prints the PR conversation, review summaries and every line comment, whoever wrote them. Use them:

- If a reviewer already raised something you would flag, say so in that change's note instead of presenting it as new.
- If a question on the PR is answered by the code, say where.
- Comments marked as on an older version of the code may no longer apply; check before relying on them.

The page shows the same comments on their lines and in its "On the PR" tab, and the reviewer can refresh them there at any time.

**Tickets.** Find the ticket key in the branch name, PR title or PR description. You want the whole chain: the engineering task, its story, and the epic, each with its description, comments and attachments. Decisions are often made in ticket comments and never copied into the description, so read the comments.

- Try `rcc jira <KEY>` first. It reads Jira directly when `JIRA_BASE_URL`, `JIRA_EMAIL` and `JIRA_API_TOKEN` are set in the shell, climbs from the task to its parents, and downloads attachments.
- If it prints `NO_JIRA_ENV`, or the tracker is not Jira, use whatever access you have (an MCP server or a signed-in CLI). For each ticket, pipe what you have into `rcc tickets save <KEY>` (only `summary` is required; `description`, `type`, `status`, `url`, `parent`, `comments` with `author` and `body` are optional) instead of writing `ticket.json` by hand. If you can download attachments, put them in the folder `rcc tickets path <KEY>` prints, under `files/`, and list them in `attachments`. Then run `rcc tickets set <EPIC> <STORY> <TASK>`, outermost first. Attachments you cannot download are listed as not downloaded: say so.
- If you cannot read the tracker at all, say so in one line and carry on without it.

```json
{ "key": "ORG-223", "type": "Task", "summary": "…", "status": "In review", "url": "https://…/browse/ORG-223",
  "description": "plain text", "parent": "ORG-220",
  "comments": [ { "author": "Dana", "at": "2026-11-08T12:00:00Z", "body": "plain text" } ],
  "attachments": [ { "name": "design.png", "mime": "image/png", "file": "name of the saved file in files/, or null if not downloaded" } ] }
```

Tickets are stored once, in a shared folder, and every session that links a ticket reads that same copy. Never keep a private copy inside a session. Because the copy is shared it must be kept fresh: fetch the chain again at the start of every session and on every resume, even when another session already saved it, and again whenever `rcc tickets` marks a ticket STALE (older than 30 minutes) and you are about to rely on it. Fetching overwrites the shared copy, so every session sees the newer version.

Then run `rcc tickets`. It prints the whole chain, when each ticket was last fetched, and the local path of every downloaded attachment. Open the images and documents with your file-reading tool and actually look at them: designs, screenshots and diagrams often show what "done" means better than the text. Say which attachments you could not open.

**Enough context for "Where this code sits".** The ticket chain alone is not enough to explain where a change sits. Also read:

- the epic, the story under review, and its sub-tasks or engineering tasks (Jira: `parent = <STORY>`);
- the sibling stories and tasks under the same epic that touch the same area, with their comments (the epic lists them by key; open them, do not just read the keys);
- the PR description, and the code comments and docs next to the changed code.

Work from the PR up: the user's action in the story, then where it goes in the changed code, then what comes before and after in the wider feature. In your notes say which parts came from a ticket and which from code or docs, say when something is inferred, and say when something could not be read.

**The bigger picture.** Run `rcc work <KEY>` with the key of the ticket under review. It fetches that ticket, its parents up to the top, the siblings under each parent and the tickets linked to it (one hop), saves them with the other tickets, and prints one line each, marking any that sit outside the ticket's own parent chain "from other work". If an earlier review under the same top parent saved a map, it prints that map's steps too: reuse it, change only what this PR shows is out of date, and keep every step marked `corrected`. With no Jira access it prints `NO_JIRA_ENV`: read the same tickets another way and pipe them in as a JSON array with `rcc work save <KEY>`. If no ticket can be read at all, say so, leave `work` out, and compare the PR description with the code instead (section 3).

From those tickets you write `work` (section 3): the steps of the larger piece of work in the order they happen, one of them this PR. A sibling is only as good as its ticket; say `ticket` (not `ticket+code`) when you did not read its PR or code. Look for what a reader might assume this PR does but a sibling or a parent does instead: those become "Not in this PR".

Use all of this as context for "before and after" and for flags. Where the code and a ticket disagree, show the disagreement in the change's note and do not pick a side.

## 3. Analyse and write annotations.json

Write `annotations.json` in the session folder that `skeleton` printed. This is the part only you can do. Read the code; do not guess.

For each shown file, and for each change in it (in the same order `skeleton` listed them):

- **What starts this code**: who calls the changed function, method, type or config. Search the whole repository, not only the diff. Prefer a language-aware lookup (a language server or the compiler's find-references) when one is available; otherwise search by name and read each hit to confirm it is a real use. For a deleted file, this is everything that still points at it.
- **What this code uses**: what the changed lines call or depend on that is defined elsewhere.
- **Flags**: things a diff view hides. A caller that was not updated to match a changed signature. A safety or permission check that exists and is not used. Something still pointing at deleted code. Behaviour that differs between old and new. Mark these `"attention": true` on the entity and `"level": "attention"` on the change, and say plainly what the problem is and where.
- **Before and after**, in one or two plain sentences each, for every change and once more for the file as a whole.

**Delegate the tracing when you can.** If an agent named `rcc-analyst` is available (the reviewer starts Claude with `rcc launch`), do not read and trace every file in this conversation: that fills your context with code that every later turn pays for. Split the shown files into batches of about 5 to 8, in story order, and start one `rcc-analyst` per batch with the session folder, its files and a part number (`1`, `2`, ...). Start independent batches in the same turn. Each writes `parts/partN.json` and replies in a few lines; `rcc build` folds the parts into `annotations.json`. You still write `flow`, `story`, `systems`, `glossary` and `pr` yourself, since those need the whole PR and the tickets, and you check every attention flag the analysts report against the code before keeping it. If no `rcc-analyst` is available, do the tracing yourself as described here.

**Search in batches.** Put independent lookups in one command (several `git grep` calls joined with `;`) or in one turn, not one per turn: every extra turn re-reads the whole conversation.

Rules:

- Every snippet is copied from the real file, with its real starting line number. Never write code from memory.
- Every change in a non-test, non-docs file needs `starts` and `uses`, each traced for that change by reading the code. If you looked and there really is none, leave the list empty and give the reason in `startsNone` or `usesNone` (for example `"startsNone": "entry point: called by Word"`); the page shows that reason. Do not invent a link. `rcc build` warns about an empty list with no reason.
- A script may generate the boilerplate (file summaries, empty cards, the `version` field). It must not fill in `starts`/`uses` for you: trace them per change, including later changes in the same file, not only the first.
- Write `flow` from your `starts`/`uses` entities so there is one source of truth: the step before "here" is what `starts` points at, the step after is what `uses` points at. `rcc build` warns when a change has no `starts` but its file's flow shows a step before it (or no `uses` but a step after).
- Test files and docs (`*.test.*`, `*.spec.*`, `tests/`, `__tests__/`, `docs/`, `*.md`) do not need `starts`, `uses` or `flow`. `rcc build` fills a one-line summary for any of them you leave out. To mark another file this way, set `"kind": "test"` or `"kind": "docs"` on it.
- Put `"version": 4` at the top level of `annotations.json`. `rcc build` and `rcc resume` warn when it is missing or older than 3, because the rules above were added after earlier versions. A version 3 file still builds; it gets a note that version 4 adds the orientation keys below.
- Say when something is inferred, for example a link read from infrastructure config rather than a function call.
- Plain language. A reviewer who has never seen this code should understand each sentence.
- Keep cards short: `name` is the thing, `sub` is a few words on how this PR relates to it.

Shape of the file:

```json
{
  "version": 4,
  "pr": { "title": "optional override", "summary": "one or two sentences on what the PR does" },
  "entities": {
    "someId": {
      "name": "ExportJob.finish()",
      "sub": "Older caller · not updated to match",
      "what": "What it does, one or two sentences.",
      "status": "How this PR relates to it.",
      "where": "src/exports/exportJob.ts, line 77",
      "snippet": { "label": "Where it calls markDone()", "start": 75, "highlight": 77, "lines": ["line 75 text", "line 76 text", "line 77 text"] },
      "signature": "async finish(jobId: string): Promise<void>",
      "inPr": false, "attention": true, "external": false,
      "file": "path of the changed file it lives in, only if it is one of the PR's files"
    }
  },
  "files": {
    "src/jobs/jobStore.ts": {
      "summary": "One sentence on what changed in this file.",
      "before": "The file as a whole, before.",
      "after": "The file as a whole, after.",
      "flow": [ { "label": "Request handler", "note": "you are here", "state": "here" } ],
      "types": [ { "name": "JobStatus", "def": "type JobStatus = ...", "where": "src/jobs/types.ts:3", "note": "optional" } ],
      "refs": [ { "line": 27, "text": "this.set", "id": "someId" }, { "line": 8, "text": "JobKind", "types": true } ],
      "changes": [
        { "title": "markDone()", "level": "attention", "note": "The flag or remark, if any.", "before": "...", "after": "...", "starts": ["someId"], "uses": ["otherId"] },
        { "title": "a constant", "before": "...", "after": "...", "starts": ["someId"], "uses": [], "usesNone": "plain value, depends on nothing" }
      ]
    }
  }
}
```

- `flow` is required for every file. It fills the "Where this code sits" strip and explains the ticket, not just the neighbouring code. Step 1 is the user's action from the story or epic. If there is a problem this code solves (a cross-origin rule, a permission check, a data shape), give it its own step. Then this file, marked `"state": "here"` (exactly one step), then what happens next in the larger feature. Use 4 to 6 steps, in the order things happen. `state` is one of `here`, `changed` (another file in this PR), `unchanged`, `external`. Example for an address-rewriting helper: "User presses Export" > "exportReport asks for the file" > "Problem: browser blocks the download (cross-origin rule)" > "fileUrl.ts rewrites the address" (here) > "Dev server proxy forwards the request" > "File returns and is saved". For a file with no run-time path (config or types), describe what reads or depends on it instead, for example build > this config > the service that loads it.
- Each flow step has a `label` (at most 40 characters) and an optional `note` (at most 60). The page shows one line per step and cuts anything longer with an ellipsis. Put longer plain-language text in an optional `detail`: the reviewer clicks the step (or presses Enter or Space on it) to open it under the strip. A `changed` or `external` step whose label is more than about 4 words needs a `detail`. `rcc build` warns about all three, naming the file and step, and about any file without a flow.
**The walkthrough (preferred over a per-file `flow`; its key is `story`).** Add three optional top-level keys. With a `story`, every file shows the same walkthrough with its own step highlighted, the map page shows it once for the whole PR, and files are listed in the order of the walkthrough. A file that is in a step needs no `flow`. (On the page, "story" only ever means a ticket of that type.)

```json
"systems": [ { "id": "web", "name": "Web app", "sub": "unchanged" }, { "id": "api", "name": "API" }, { "id": "db", "name": "Database" } ],
"story": {
  "steps": [
    { "id": "validate", "system": "api", "label": "Validate the request", "files": ["src/api/validate.ts"],
      "short": "One plain sentence: what happens in this step.", "from": "what feeds it", "to": "what it feeds", "watch": "what a reviewer should check" }
  ],
  "handoffs": [ { "after": "submit", "label": "Browser sends the form to the API", "via": "the process or files that do the connecting", "short": "…", "from": "…", "to": "…", "watch": "…", "files": [] } ]
},
"glossary": { "idempotent": { "term": "idempotent", "aliases": ["idempotency"], "kind": "General term", "short": "One-line plain definition.", "detail": "What it means in this PR." } }
```

- `systems` are the lanes, for example the app, the warehouse, the reporting tool, or only one of them when the PR lives in one system. Name only the systems the walkthrough touches. A system's colour comes from its position in the list.
- Steps run in the order things happen. Consecutive steps in the same system share a lane. Step 1 is usually the user's action. A step no file in the PR changes (a raw table, tables that pick a column up with no code change) has `"files": []` and is drawn dashed.
- Every changed file that is shown must be listed in the `files` of at least one step, in the order a reviewer should read them. A file may be in several steps. `rcc build` warns about any that is in none.
- A handoff goes between two steps in different systems. `after` is the id of the last step before it. `via` says what does the connecting: a process, a workflow, or the files in the PR. Say plainly when it is not in this repo or not in this PR. `rcc build` warns when two neighbouring steps are in different systems and there is no handoff.
- `glossary` is every word a reviewer who does not work in this area would not know: system names, tools, internal terms, business terms. The page underlines each one wherever it appears and opens the definition when clicked. `term` is what to match (matching ignores case); `aliases` are other spellings. Do not define everyday words.
- Text in a step, handoff or glossary entry can use backticks for code and `**bold**`. Every `label` is at most 40 characters.

**Orientation for a reader who comes in blind (version 4; every key is optional, and a file without them builds as before).** The map page opens with the point, the bigger picture and one example, then the walkthrough with a role and a reason on each step. Keep that page to one screen of orientation: one line per item, with the detail behind a click.

```json
"pr": { "summary": "…", "point": ["The problem, one sentence.", "What this PR does about it.", "What it leaves out."] },
"work": { "key": "ORG-100", "title": "…", "asOf": "2026-12-15T17:00:00Z", "steps": [
  { "label": "Capture the value in the app", "ticket": "ORG-110", "status": "Shipped", "source": "ticket", "outside": true },
  { "label": "Store it in the database", "ticket": "ORG-123", "status": "In review", "source": "ticket+code", "here": true },
  { "label": "Show it on the record", "ticket": null, "status": null, "source": "not found" } ] },
"story": { "steps": [
  { "id": "check", "system": "api", "label": "Check the value", "role": "core", "files": ["src/api/check.ts"], "short": "…",
    "why": "Why it is shaped this way, one or two sentences.", "example": { "before": "…", "after": "…" } },
  { "id": "carry", "system": "api", "label": "Pass it through each record type", "role": "repeated", "files": ["src/a/mapper.ts", "src/b/mapper.ts", "src/c/mapper.ts"],
    "group": { "read": ["src/a/mapper.ts"], "members": [ { "name": "b", "files": ["src/b/mapper.ts"] } ], "note": "Same change in each; read one.",
               "differs": [ { "file": "src/c/mapper.ts", "how": "Needs a cast because its view lacks the column." } ] } } ] },
"dismissedGroups": [ { "files": ["src/x.ts", "src/y.ts"], "why": "They look alike but are unrelated." } ],
"example": { "title": "One record with three fields", "source": "scenario", "setup": "…", "table": { "head": ["Field", "Before", "After"], "rows": [["…", "…", "…"]] },
  "scenario": [ { "line": "Given …", "owner": "here" }, { "line": "When I view the record", "owner": "ORG-124", "note": "not built yet" } ],
  "covers": ["check"], "extras": [ { "title": "…", "reaches": "…" } ], "unreached": ["…"] },
"notInPr": [ { "what": "Showing it on the record", "where": "ORG-124", "source": "ticket" } ],
"ticketVsCode": { "ticket": "ORG-123", "basis": "ticket", "items": [ { "requirement": "…", "result": "as-written" }, { "requirement": "…", "result": "differently", "note": "How." } ], "unchecked": ["…"] }
```

- **The point.** Up to three plain sentences: the problem, what this PR does about it, and what it leaves out.
- **`work`** comes from `rcc work`. Set `key` to the top parent it printed, mark exactly one step `here`, and mark steps from other work `outside`. `source` is one of `ticket+code`, `ticket`, `title`, `code`, `inferred`, `not found`; `asOf` is when you read the tickets. Keep any step the reviewer corrected (`corrected: true`). With no ticket read, leave `work` out. `rcc build` saves it for later reviews under the same top parent.
- **Roles.** Give every walkthrough step a `role`: `core` (carries the idea of the PR), `repeated` (the same change in several files), `plumbing` (declarations and wiring that follow from the core) or `tests`. Every core step needs a `why`: one or two sentences on why the change is shaped this way, with what to check in `watch`. Use one reading order, usually the order things happen at run time; when a step is out of that order, say why in its `why`.
- **Repeated files.** `rcc skeleton` suggests groups of files that carry the same change. Use each as a repeated step's `group` (`read`: the file or files to read; `members`: the others; `differs`: any member that is not quite the same, and how), or dismiss it under `dismissedGroups` with a reason. `rcc build` warns about a suggestion you ignored. You may join parallel groups into one set (for example every record type's mapper and repository). The page greys a file out only when the script confirmed it carries the same change; you can label other files but not grey them, and nothing is hidden.
- **The example.** One concrete thing followed through the walkthrough, before and after. Prefer, in this order, the ticket's user-story scenarios (Given / When / Then), then the PR's tests, then one you construct (`"source": "constructed"`; the page says "constructed, not run"). Take concrete values from the PR's tests where they exist; never present a made-up value as observed. Among the candidates choose the one that passes through the most core steps, list them in `covers`, add a small `extras` example for what it misses, and list in `unreached` what no example reaches. When a scenario runs past this PR, keep every line and give each an `owner`: `"here"`, a ticket key, or null when nobody was found. When the PR changes no behaviour, say so in the point and still follow the existing workflow that passes through the most changes, with `"unchanged": true`.
- **Not in this PR.** What a reader would assume this PR does but it does not, and where it goes instead (a sibling ticket, a parent, or nowhere found), each with a `source`. Scenario lines owned by another ticket belong here too.
- **Ticket says / code does.** Each requirement of the ticket against the code: `as-written`, `differently` (say how), `not-in-pr` or `not-in-ticket`. List under `unchecked` what you could not read (a document the ticket cites that is not in the repository, a sibling you did not open). With no ticket, set `ticket` to null and `basis` to `pr-description`. State differences neutrally: this is a comparison, not a grade.
- Every statement says whether it came from a ticket, from code, or is inferred, and says "not found" or "not checked" plainly. `rcc build` warns about a core step with no `why`, a repeated step with no `group.read`, an unknown `role`, `source` or `result`, an example that names a step that does not exist, a `work` without exactly one `here`, and a suggested group you neither used nor dismissed.

- `refs` make a name in the code clickable. `line` is the new line number (the old one for a deleted file) and `text` must appear on that line.
- `level` is `attention`, `ok`, or left out.
- `types` are the type definitions a reader needs for this file, copied from the code.

For a large PR, annotate the files in order and run steps 4 and 5 after the first batch so the reviewer can begin; running `rcc build` again later refreshes the open page with the rest. The page notices the rebuild on its own and updates in place, without reloading: it keeps the open file, scroll position, open flow step and panel, reviewed ticks, draft comments and the chat, and only redraws if the open file's analysis changed. If the open file was removed it moves to the nearest remaining one. `rcc build` prints "page updated in place (version N)" or "no page open". Do not ask the reviewer to reload. If it says the running server is older than the skill, run `rcc start`: it restarts the server and opens a new tab.

## 4. Build

Run `rcc build`. It also writes your analysis as short linked notes under `brief/` (`INDEX.md` first, and `ticket.md` for "Not in this PR" and "Ticket says / code does"), which is what you read later instead of `annotations.json`, and saves `work` so a later review under the same top parent can reuse it. If it lists problems (an unknown id, a ref whose text is not on that line, a change count that does not match, a snippet that does not match the real file, a missing `starts`/`uses` reason, a flow that contradicts `starts`/`uses`), fix `annotations.json` and build again until it is clean.

## 5. Open the review

Run `rcc start`. It starts a small local server, opens the browser, and prints the address. Tell the reviewer in two or three sentences what the PR does and how many files have flags, then say the page is open and you are listening for questions.

## 6. Listen and answer

The reviewer may keep the page open for hours. Do not spend tokens while they read: wait in the background and let the shell wake you.

**Preferred: a background wait (use this whenever the shell tool can run a command in the background).**

1. Run `rcc wait --until-event` as a background command (for example the Bash tool with `run_in_background: true`). It prints nothing and exits only when something happens, however long that takes. Then stop: do not poll its output and do not run other commands to pass the time. You are woken when it exits. Read the output file the tool gave you.
2. The output is one of `QUESTION <id>`, `PAUSED` or `FINISHED`, handled as in "Handling what the wait returns" below.
3. To answer a question, send it without waiting, then start a new background wait:
   ```
   rcc reply <id> --no-wait <<'EOF'
   your answer
   EOF
   ```
   and immediately `rcc wait --until-event` in the background again. The page stays locked until you are listening again, so do both in the same turn.

**Fallback: a foreground loop (only if the shell cannot run background commands).** Run `rcc wait 270` with the shell tool's timeout set to 300000 ms. It blocks until something happens. Keep the wait under five minutes: a longer pause can let the prompt cache expire, and then every wake-up re-reads the whole conversation at full price. On `IDLE`, run it again. To answer, use `rcc reply <id> <<'EOF' ... EOF` without `--no-wait`: it sends the answer and then keeps listening by itself, printing the next `IDLE`, `QUESTION`, `PAUSED` or `FINISHED`. Never end your turn after answering in this mode: the page stays locked until you are listening again.

**Handling what the wait returns**

- `QUESTION <id>`: the output gives what the reviewer clicked (file, line, change or card), the code around it, anything already said on that line in the PR, what they wrote, and the path of your saved notes on that file. Read that one notes page for your earlier conclusions about the file; do not reread `annotations.json` or the other pages. Open `INDEX.md` or `story.md` only for a question about how the pieces fit. If they ask you to fetch the tickets or PR comments again, rerun `rcc jira <KEY>` (or your own fetch) or `rcc comments` and say what is new. If they say a bigger-picture step is wrong, fix that step in `work.steps` of `annotations.json`, set `"corrected": true` on it so a later refresh does not undo the fix, and run `rcc build`. Investigate in the repository as needed, then answer as above.
- `PAUSED`: the reviewer pressed "Pause session" on the page because they are stepping away. Run `rcc stop`, stop listening, and tell them in one line that everything is saved and `/review-code-in-context --resume` picks it up. Do not post or summarise anything.
- `FINISHED`: the reviewer submitted the review. Report what happened (the review link, or the file the review was saved to), run `rcc stop`, and stop listening.

Answering:

- The click tells you what they mean. Do not ask them to repeat the file or line.
- Lead with the answer. Two to six sentences is usual. Name files and lines so they can go there.
- If you are not sure, say so and say what you checked.
- If they propose a change, check it against the code first, and tell them if it would break something or is already handled.
- Answers are shown as plain text; backticks for code are fine.

Posting to GitHub happens only when the reviewer presses Submit in the page. Never post, approve, or request changes with `gh` yourself, even if asked in the chat; point them to the Review tab.

## Resuming

1. Run `rcc sessions`. It lists every session, newest first, with when it was started and last used, the repository and branch, and progress.
2. If exactly one session belongs to this repository and is not submitted, resume it. Otherwise show the list as printed and ask which one.
3. Run `rcc resume <id>`. Read out any NOTE or WARNING it prints (for example that the branch has moved since the session started).
4. Read the session's `brief/INDEX.md` to get your earlier analysis back (it is short, and links one page per file, the walkthrough, the ticket comparison and the glossary; open a page only when you need it. Do not read the whole of `annotations.json`), and run `rcc history` to read the earlier conversation, the reviewer's draft comments and which files they marked reviewed, since this terminal session may have no memory of them. Treat that conversation as already said: do not answer old questions again unless they are marked not answered. Then refresh what may have changed while you were away: run `rcc comments`, and fetch the linked tickets again as in step 2b. Tell the reviewer about anything new.
5. Tell the reviewer where they left off, then continue at step 6. Questions that were asked but never answered are delivered again by `rcc wait`.

If `resume` says the analysis was not finished, continue from step 3 using that session's `skeleton.json`.

## Where things are kept

```
~/.review-code-in-context/
  config.json                 per-repository setup answers
  sessions/<id>/              one review of one PR at one commit
    meta.json                 repository, branch, PR, commit, linked ticket keys, progress
    skeleton.json             the diff, as files, lines and changes
    annotations.json          your analysis
    data.json                 the two merged, as shown in the page
    parts/                    fragments written by rcc-analyst, folded into annotations.json by `rcc build` (done/ holds the merged ones)
    brief/                    your analysis as short linked notes, written by `rcc build`: INDEX.md, story.md (the walkthrough), ticket.md, glossary.md, files/NN-name.md
    state.json                files marked reviewed, draft comments, the conversation
    pr-comments.json          the last copy of what is on the PR
  tickets/<KEY>/              one folder per ticket, shared by every session that links it
    ticket.json, files/
  work/<TOP>/                 the saved bigger picture for one top parent, shared by every review under it
    map.json, map.prev.json
```

Tickets are stored once and linked from sessions, so two reviews under the same story or epic share them. `rcc sessions`, `rcc tickets` and `rcc resume` report other sessions that share a ticket with the current one. When they do, tell the reviewer in one line, and read the related session's `annotations.json` if it helps you explain how the two PRs fit together.

## Limits to state honestly

- Caller and usage tracing is only as good as the search. In dynamically typed code, say when a link is a best guess.
- GitHub accepts line comments only on changed lines and a few lines around them. Comments elsewhere are added to the review summary with their file and line; the page says so when the reviewer writes one.
- The page shows the commit that was checked out when the session started. New commits need a new session.
- Images pasted into GitHub comments are shown as links, not inline. Ticket attachments over 20 MB are not downloaded.
