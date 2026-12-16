# Glossary

Words used on the review page, in `SKILL.md` and in the code. One meaning each.

**Bigger picture**
The larger piece of work a pull request belongs to, shown as a short row of steps above the walkthrough. Built from the reviewed ticket's parents, siblings and linked tickets. Not called an "epic": that is one tracker's name for one kind of ticket.

**Walkthrough**
The pull request's own sequence of steps, in the order a reviewer should read them.

**Story**
A ticket of that type in a tracker. Never the walkthrough.

**Step**
One entry in the walkthrough or in the bigger picture. Say which when it is not obvious.

**Role**
The part a step or file plays in the pull request: core, repeated, plumbing or tests.

**Core**
A step or file that carries the idea of the pull request.

**Repeated**
The same change made in several files. One is read; the others are copies.

**Plumbing**
Declarations and wiring that follow from the core changes.

**Dimmed**
Greyed in the file list because a mechanical comparison confirmed the file carries the same change as another. A dimmed file still opens normally.

**Example**
One concrete thing followed through the walkthrough, before and after. Taken from a ticket's scenario, else a test, else constructed.

**Scenario**
A Given / When / Then description of behaviour written on a ticket. It may reach further than one pull request.

**Constructed**
An example made up by the analysis: not taken from a ticket or a test, and not run.

**The point**
Up to three sentences: the problem, what the pull request does about it, and what it leaves out.

**Not in this PR**
Something a reader would assume the pull request does but it does not, with where it goes instead.

**Source**
Where a statement came from: a ticket, the code, both, a title only, inferred, or not found.

**Corrected**
A bigger-picture step the reviewer fixed. Later refreshes do not overwrite it.
