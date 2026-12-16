# review-code-in-context

A Claude Code skill for reviewing a pull request in your browser, one file at a time, with each change shown inside its whole file and the code around it explained.

You run one command in your terminal on a checked-out PR branch. Claude reads the diff and the surrounding repository, then opens a local page where you can:

- see every added, modified and deleted file, with the changes in place in the full file and syntax coloured the way GitHub does it (light and dark; JavaScript/TypeScript, Python, Java/Kotlin, C-family, Go, Rust, Ruby, PHP, shell, SQL, JSON, YAML, CSS, HTML and more, with no packages to install);
- see what calls each change and what each change uses, with lines drawn to the change;
- read a plain-language "before and after" for each change and for each file;
- click any line, card or flagged change and ask Claude about it, without retyping where you are;
- read the comments already on the PR and the linked tickets (epic, story, task) with their attachments;
- write your own line comments and submit them to GitHub as a comment, a request for changes, or an approval.

![A modified file with three changes, the callers on the left and what the code uses on the right](docs/file-view.png)

> **Status: early.** The page and helper are tested end to end against a small sample repository with stand-ins for GitHub and Jira. They have not yet been run against real GitHub or Jira, or on Windows or macOS. Expect rough edges and please report them.

## Contents

- [Requirements](#requirements)
- [Install](#install)
- [Quick start](#quick-start)
- [The review page](#the-review-page)
- [Asking Claude](#asking-claude)
- [Writing and submitting your review](#writing-and-submitting-your-review)
- [Comments already on the PR](#comments-already-on-the-pr)
- [Tickets](#tickets)
- [Pausing, and the automatic pause](#pausing-and-the-automatic-pause)
- [Resuming a review](#resuming-a-review)
- [Where your data is kept](#where-your-data-is-kept)
- [Limits](#limits)
- [Troubleshooting](#troubleshooting)
- [Helper commands](#helper-commands)

## Requirements

| Needed | Why |
| --- | --- |
| [Claude Code](https://code.claude.com/docs/en/overview) | Runs the skill and answers your questions. |
| Node.js 18 or newer | Runs the helper and the local page. No packages to install. |
| git | Reads the diff. |
| [GitHub CLI](https://cli.github.com/) (`gh`), signed in | Optional. Needed to find the PR, read its comments and post your review. Without it the review still works and your comments are saved to a file. |
| A way to read your tracker | Optional. See [Tickets](#tickets). |

## Install

Clone this repository into your Claude Code skills folder:

```
git clone https://github.com/kchang4/review-in-context ~/.claude/skills/review-code-in-context
```

To make it available to everyone on a project instead, clone it into that repository's `.claude/skills/` folder.

Update with `git pull` inside that folder. Remove it by deleting the folder. Saved reviews live elsewhere (see [Where your data is kept](#where-your-data-is-kept)) and are not touched by either.

## Quick start

1. Check out the PR branch you want to review:
   ```
   gh pr checkout 318
   ```
2. Start Claude Code in that repository and run:
   ```
   /review-code-in-context
   ```
   To compare against a base other than the PR's own, pass it: `/review-code-in-context origin/release`.
3. The first time in a repository, Claude checks your GitHub sign-in and asks what you use to track tasks. It never asks for a password or token.
4. Claude analyses the PR. This is the slow part: it reads every changed file and searches the repository for callers and uses. A small PR takes a few minutes.
5. Your browser opens on the first changed file. Leave the terminal open: Claude is listening there for your questions.
6. Work through the files, ask questions, write comments, and submit from the **Review** tab.

### Cheaper long reviews (optional)

Start Claude with the launcher instead of plain `claude`, from the repository:

```
node ~/.claude/skills/review-code-in-context/rcc.mjs launch            # new review
node ~/.claude/skills/review-code-in-context/rcc.mjs launch --resume   # pick one up
node ~/.claude/skills/review-code-in-context/rcc.mjs launch --print    # show the command without running it
```

It starts Claude Code with a one-hour prompt cache (so a pause of more than five minutes does not make the next question re-read everything at full price), switches off tools a review never uses (override with `RCC_DISALLOW=Tool1,Tool2`), and makes a smaller helper, `rcc-analyst`, available. Claude hands batches of files to the helper for the caller and usage tracing, so that code stays out of the main conversation. The helper's model defaults to `sonnet` (change with `RCC_ANALYST_MODEL`). Without the launcher the review works the same, just with Claude doing all the tracing itself.

## Understanding a PR when you come in blind

The map page is built to answer four questions before you open a file. Everything below is optional: a review without it looks as it always did.

- **The point.** Up to three sentences: the problem, what the PR does about it, what it leaves out.
- **The bigger picture.** A short row of steps for the larger piece of work this PR belongs to, built from the ticket, its parents, its siblings and linked tickets. The step for this PR is filled in; steps from other work are dashed; each says where it came from. Click one for its ticket, status and source. The map is saved, so the next review in the same area starts from it.
- **An example to follow.** One concrete thing (a record, a request) followed through the walkthrough, before and after, chosen because it passes through the most core steps. It is taken from the ticket's scenarios first, then the PR's tests; one made up for the review is labelled "constructed, not run". The page says which changes it reaches and which nothing reaches.
- **The walkthrough.** The steps in one reading order. Each step has a role (core, repeated, plumbing, tests), core steps say why they are shaped the way they are, and steps that are only copies or wiring collapse into one line you can open. Files that carry the same change are grouped: read one, and the copies are greyed in the file list (only when a comparison confirmed it) and say which file they copy. You can open any of them.

Under the walkthrough, two short lists: **Not in this PR** (what you might assume it does but another ticket does) and **Ticket says / code does** (each requirement against the code: as written, done differently, not in this PR, or in the PR but not in the ticket). They compare; they do not grade. With no ticket, the second list compares the PR description with the code and says so.

If a step in the bigger picture is wrong, say so in the chat; Claude corrects it and your correction is kept when the map is refreshed.

## The review page

**Files.** The bar at the top shows which file you are on ("File 4 of 17"), with Previous and Next, and a tick box to mark a file reviewed. **Back to map** lists every file with its status, number of changes, flags and your comments. Lock files, generated files and binaries are listed but not shown.

**The file.** The whole file is in the middle and scrolls. Added lines are green, removed lines are red, unchanged lines are grey.

**What starts this code / what this code uses.** Cards on the left show what calls each change. Cards on the right show what the change depends on. They hide while you scroll and come back lined up with every change in view. For a deleted file, the left side shows what still points at it.

- Blue cards are also changed in this PR.
- Orange cards need your attention: for example a caller that was not updated to match a changed function.
- Dashed cards are outside the repository or not built yet.
- "None found" means Claude looked and found nothing.

**Jump to.** One button per change. Clicking one selects that change and scrolls to it. Scrolling by hand clears the selection.

**Left-edge tabs.**

- **Before / after** describes the selected change, or the whole file when nothing is selected.
- **Types** shows the type definitions the file relies on.
- **Tickets** shows the linked epic, story and task.

**Details.** Click a card, or any underlined name in the code, to open a panel with what it does, how this PR relates to it, the actual lines where it is called or defined, and its signature.

![The details panel for a caller that was not updated](docs/details-panel.png)

### Dark mode

The page follows your system's light or dark setting. The **Dark mode / Light mode** button at the top right switches it, and the choice is remembered in that browser.

## Asking Claude

Click a line number, a card, or a flagged change and choose **Ask Claude**. Your question is sent with the file, the line and the surrounding code, so "why is this here?" is enough.

Claude answers from your terminal session, with the whole repository available. The full conversation is in the **Chat** tab on the right, and each question links back to the place you asked it from.

![The chat panel with a question anchored to a change](docs/chat.png)

You ask one question at a time: while Claude is working, the message box is locked and a "Claude is working on your question" line sits just above it. Answers are formatted (lists, code blocks, tables), the conversation scrolls, and the message box stays at the bottom. Ctrl+Enter sends.

Claude can only answer while it is listening. The Chat tab tells you when it is not; if so, go to the terminal and tell it to continue the review.

## Writing and submitting your review

Click a line number, type your comment, and choose **Save as review comment**. Nothing is posted yet. A Claude answer can be turned into a comment with one click.

The **Review** tab lists your draft comments. Add an overall comment if you want, choose **Comment only**, **Request changes** or **Approve**, and press **Submit review**. You are shown exactly what will be posted and asked to confirm.

- Claude never posts, approves or requests changes on its own. Only your Submit does.
- GitHub accepts line comments only on changed lines and a few lines around them. A comment anywhere else is added to the review summary with its file and line, and the page tells you so when you write it.
- With no GitHub PR or no `gh`, Submit saves the review to a file and tells you where.

## Comments already on the PR

Everything already said on the PR is loaded when the review starts: the conversation, review summaries and line comments, whoever wrote them. Claude reads them during its analysis and is told what was already said on a line when you ask about it.

In the page they appear as an "on PR" badge on their line, inside the panel for that line, and all together in the **On the PR** tab, which has a **Refresh from GitHub** button.

![Existing PR comments listed in the On the PR tab](docs/on-the-pr.png)

## Tickets

If the branch name, PR title or PR description names a ticket, Claude follows it from the engineering task up to its story and epic and reads each one's description, comments and attachments. Images are shown in the **Tickets** tab, and Claude opens them itself to look at designs and screenshots.

![The Tickets tab with an epic, a story and a task with an image attachment](docs/tickets.png)

There are two ways to give it access:

**Jira, directly.** Set these in your shell profile, then restart the terminal:

```
export JIRA_BASE_URL="https://yourcompany.atlassian.net"
export JIRA_EMAIL="you@yourcompany.com"
export JIRA_API_TOKEN="…"   # create one in your Atlassian account settings
```

Set them yourself. Do not paste a token into the chat.

**Anything else.** If Claude Code already has a way to read your tracker, such as an MCP server or a signed-in command-line tool, the skill uses that for Jira, Linear, GitHub issues or anything similar.

With neither, the review works without ticket context.

Tickets are stored once and shared: two reviews under the same epic read the same copy. Claude fetches the chain again at the start of every review and every resume, and a copy older than 30 minutes is marked stale.

## Pausing, and the automatic pause

While the page is open, Claude in the terminal wakes up every few minutes to check for your questions. Each wake-up costs a small amount (roughly a cent on a normal PR), so the page lets you stop that when you step away.

- **Pause session** (top right of every page) stops Claude listening straight away. Your comments, conversation and reviewed ticks are kept. Nothing is posted to the PR.
- **Automatic pause.** After 30 minutes with no mouse, keyboard or scroll activity on the page, a "Still reviewing?" box appears with a 2-minute countdown. Click **Keep reviewing** to carry on. If nobody answers, or the tab was closed, the session pauses itself.
- Either way, the page then shows the command to continue: `/review-code-in-context --resume`. You can keep reading the page while paused, but questions and new comments wait until you resume.

To change the 30 minutes for a repository, run `node ~/.claude/skills/review-code-in-context/rcc.mjs config set idleMinutes 60` inside it. `0` switches the automatic pause off.

## Resuming a review

Reviews survive a closed terminal, a restart, or a lost connection.

```
/review-code-in-context --resume
```

If there is one unfinished review for the repository, it reopens. If there are several, you get a list showing when each was started and last used, the branch and PR, and how far you got. Your reviewed ticks, draft comments and conversation are all restored, and any question that was never answered is answered now.

If the branch has new commits since the review started, you are warned: the page still shows the old commit, and you should start a new review to see the new ones.

## Where your data is kept

Nothing is written into your repository. Everything is under your home folder:

```
~/.review-code-in-context/
  config.json            setup answers, per repository
  sessions/<id>/         one review of one PR at one commit:
                         the diff, Claude's analysis, your ticks,
                         draft comments and conversation
  tickets/<KEY>/         one folder per ticket, with its attachments,
                         shared by every review that links it
  work/<TOP>/            the saved bigger picture for one top parent
                         (map.json), shared by every review under it
```

This holds source code, ticket text and attachments, unencrypted. Delete a session folder to remove a review, or the whole folder to remove everything.

The review page is served only on your own machine (`127.0.0.1`) and is protected by a random token. No credentials are stored.

## Limits

- **The analysis is Claude's reading of your code.** Caller and usage tracing is only as good as the search. Treat an orange flag as something to check, not a verdict, and "None found" as "not found", not "none exist".
- **One commit per review.** New commits need a new review. Uncommitted changes are not shown.
- **PR threads are shown flat.** Replies are not grouped, resolved threads are not marked, and you cannot reply inside an existing thread.
- **Tickets around the one under review.** The task, story and epic chain is fetched in full. `rcc work` also fetches the siblings under each parent (title, status and links only, unless Claude opens one) and one hop of linked tickets. A sibling's step on the bigger picture is as good as its ticket: unless Claude says it checked the PR or code, it is "ticket only". Older Jira projects that link stories to epics through the separate "Epic Link" field may not show the epic.
- **Posting back is GitHub only.**
- **Very large files.** Files over 200,000 lines are skipped; anything smaller is shown, and only the lines near the screen are drawn so big files stay fast. Ticket attachments over 20 MB are not downloaded. Images pasted into GitHub comments appear as links.

## Troubleshooting

| What you see | What to do |
| --- | --- |
| `/review-code-in-context` is not offered | Check the folder is at `~/.claude/skills/review-code-in-context/` with `SKILL.md` directly inside it, then restart Claude Code. |
| "No GitHub PR found for this branch" | Run `gh auth status`, and check the branch has an open PR. The review still works without one. |
| Chat says Claude is not listening | In the terminal, tell Claude to continue the review. |
| A banner says the review server has stopped | Run `/review-code-in-context --resume`. |
| GitHub did not accept the review | The error is shown in the Review tab. You cannot approve or request changes on your own PR; use Comment only. |
| Jira answered 401 or 404 | Check the three `JIRA_` variables and that you can open the ticket in a browser. |
| The page shows old code | The branch moved after the review started. Start a new review. |

## Helper commands

Claude runs these for you; they are listed for debugging. Run them from the repository as `node ~/.claude/skills/review-code-in-context/rcc.mjs <command>`.

| Command | What it does |
| --- | --- |
| `skeleton [base]` | Starts a session and lists the changed files and changes, with suggested groups of files that carry the same change and the files that were moved. Uses the PR's own base when there is a PR (`--force-base` to override). |
| `build` | Merges Claude's analysis (and any `parts/` written by the helper) with the diff and reports mistakes in it. If the page is open, it updates in place. |
| `start` | Starts the local page and opens the browser. |
| `wait [seconds]` / `reply <id>` | How Claude receives and answers your questions. |
| `comments` | Fetches and prints what is on the PR. |
| `work <KEY>` / `work save <KEY>` | Fetches the ticket, its parents, siblings and linked tickets and prints the bigger picture, with any saved map (`--refresh` updates statuses). `work save` takes the tickets as JSON on stdin when Jira cannot be read directly. |
| `jira <KEY>` / `tickets` | Fetches and prints the linked tickets. `tickets save <KEY>` stores one you read another way (JSON on stdin). |
| `sessions` / `resume [id]` | Lists and reopens saved reviews. |
| `history` | Prints the saved conversation, draft comments and reviewed files of the current session. |
| `launch [--resume] [--print]` | Starts Claude Code with the leaner review setup described above. Run it yourself, in a terminal. |
| `status` / `stop` | Shows or stops the local page. |

Add `--session <id>` to any of them to target a specific review.

## Files in this repository

- `SKILL.md`: the instructions Claude follows.
- `agents/analyst.md`: the instructions for the `rcc-analyst` helper.
- `rcc.mjs`: the helper that reads the diff, serves the page and keeps sessions.
- `viewer.html`: the review page.
