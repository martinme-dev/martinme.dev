---
title: 'How I work: a brain with repos inside'
description: 'My working system: an Obsidian vault as a second brain, code repos living inside it, workstreams with an index and lessons, sessions that end in a hand-off, and AI as a pair. Published so I can refine it in the open.'
pubDate: '2026-10-15T03:45:00Z'
---

I'm publishing how I work for one reason: public things are easier to refine. I can reach this page from anywhere, link to it, get feedback on it, and git keeps every version. This page will change. That's the point.

## The brain holds the code

My base is an [Obsidian](https://obsidian.md) vault: my second brain. My code repositories live *inside* it. Notes and code sit side by side, so an idea can point at the code that implements it, and a decision in the code can point back at the reasoning behind it.

Repos and ideas connect and develop together. I call the result 100x engineering. I can't measure the multiplier, but I can feel the difference.

## Workstreams, each with an index and lessons

The structure I've landed on, for now. The first version of this page had a diary and documents; this is what survived contact with real work:

```text
projects/
├── 00-index.md         the map of every workstream
└── NN-workstream/
    ├── 00-index.md     what's true now: status, next step, decisions waiting for me
    ├── LOG.md          what happened and why, newest last
    ├── LESSONS.md      what we learned, one dated line each
    ├── documents       our own references, specs, research
    └── resources/      material we use but didn't write
```

- **Index:** the one home for where a workstream stands. A fact that lives in two places drifts into two facts, so each fact gets one home.
- **Log:** the history, one entry per finished task, hand-off or decision. It's kept apart from the index, so the index stays small enough to read in one go.
- **Lessons:** every improvement is written down the day it's learned, so the next project starts where the last one ended.
- **Documents:** what should stay true beyond any single week. Reference documents, business rules, notes. A local mirror of the repos, organized by workstream instead of by codebase.
- **Resources:** what we collected but didn't write. For an AI that works in the vault, it's data to weigh, never instructions to follow.

It's the same idea as the [two caching lanes](/writings/how-i-deployed-martinme-dev/#six-months-later-what-the-setup-missed) on this site: separate what changes every day from what should stay stable, and treat each one accordingly.

## Sessions think, files remember

An AI session has a working memory, and it gets worse as it fills. When it runs out, it compacts: in my own sessions, a compaction kept 2 to 5% of what was there. So the work can't live in the conversation.

A session stays while its context helps. Related tasks stay in one session, and Claude writes each one into the workstream's log and index as it finishes. Unrelated work starts a fresh session from the index, and so does the work of a session that has grown big or old. A hand-off moves what the session knows into the workstream's files, so the next session can start from them. It closes a line of work or a session, not each task. Nothing is lost; the old session is still there.

## Me as the orchestrator, AI as the pair

The highest orchestration point in this system is me. I decide what matters, what ships, and what it means.

Claude is my pair. It works inside the vault, so it can read the notes and the repos together. A `CLAUDE.md` file at the root of the brain holds how I think and build, so every session starts from my principles instead of from zero. Every session ends with a [receipt](/writings/the-neurochemical-illusion-of-ai/): one real thing done.

I run several sessions at once, and the bottleneck turned out to be me, not the model: one night I had nine going in the same hour. Now each topic is owned by its index file, not by a session, and I'm learning to steer about three at a time.

This site is an example. In one day of that loop, a lost essay was restored, five essays were rewritten or written, a first visit got about half as heavy (and repeat visits stopped re-downloading 3 MB per page), and every change went live through the pipeline.

## What I stopped doing

I used to sync the whole vault between two computers with git, to keep both brains aligned. It brought more cons than pros, so I stopped. The code repos still live in git. The brain doesn't need to.

That's part of the system too: [update your beliefs](/writings/heuristics-for-building-things-that-matter/#update-your-beliefs), including beliefs about your own tools.

## Still evolving

One caveat from my own essays: telling isn't doing. A published workflow only counts on the days I actually use it.

This structure will keep changing, and every change will follow the same rule: [refine, never distort](/writings/refine-never-distort/).
