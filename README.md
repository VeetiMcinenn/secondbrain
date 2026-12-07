# Second Brain

A personal, local-first knowledge and time manager: capture anything, connect
it, schedule it and find it again. Notes, tasks, events, projects, people,
resources, journal entries and study courses are all **items** in one data
model, linked with `[[wiki links]]` and viewable in different ways.

Your data stays on your machine as a SQLite database plus one readable
markdown file per item. No cloud, no account, works offline.

> **Status:** milestone 1 of 8 (data model and storage) is done. The web
> interface arrives in milestone 2. See [Roadmap](#roadmap).

## Quick start

Requirements: [Node.js](https://nodejs.org) 22.18 or newer (nothing else; no
compilers, no database server).

```sh
git clone git@github.com:VeetiMcinenn/secondbrain.git
cd secondbrain
npm install        # also enables the privacy pre-commit hook
npm run demo       # fictional sample data on http://127.0.0.1:4311
npm start          # your own data on http://127.0.0.1:4310
```

`npm run demo` wipes and re-creates `demo-data/` every time, so you can play
freely. `npm start` uses `data/`, which starts empty and is never touched by
the demo.

## Your data

Everything lives in one folder (default `data/`, gitignored):

```
data/
├── secondbrain.db        structure, links, search index (SQLite)
└── vault/                one markdown file per item
    ├── Inbox/            captured, not yet filed
    ├── Notes/  Tasks/  Events/  Projects/  People/  Resources/
    ├── Journal/          2026-12-07.md, …
    └── Courses/  Periods/
```

A task file looks like this:

```markdown
---
id: 01m98cft91jxtsfx9tf64gx8mb
type: task
title: DSA exercise set 6
status: todo
priority: 3
due: 2026-12-07T23:59
tags:
  - exercise
parent: "[[Data Structures and Algorithms]]"
created: 2026-12-07T13:53:28.353Z
updated: 2026-12-07T13:53:28.353Z
---
Problems 1–4, show the recurrence for problem 3.
```

- **Readable without the app.** Any text editor works. The `vault/` folder
  is also a valid [Obsidian](https://obsidian.md) vault.
- **Edits outside the app are picked up.** Change a file, add a new one,
  rename or delete one: the app imports it (live while running, and at
  startup). If a file and the database disagree, the file wins.
- **The vault alone is enough.** `npm run reindex` rebuilds the database from
  the markdown files (the old database is kept as a backup).
- Times are wall-clock times in your home zone (Europe/Helsinki by default),
  so a weekly 10:00 lecture stays at 10:00 across daylight-saving changes.

### Privacy

Your notes, tasks and calendar must never end up in git:

- `data/`, `demo-data/`, `backups/`, database files and `.env` are in
  `.gitignore`.
- A pre-commit hook (`.githooks/pre-commit`, enabled by `npm install`)
  refuses commits that contain those paths or anything that looks like an
  API key or private key.
- CI runs the same check (`node scripts/check-privacy.ts`) on every push.
- The repository is private; keep it that way if you ever commit anything
  personal by accident.

## Backup and restore

```sh
npm run backup                  # → backups/secondbrain-<timestamp>/
npm run backup -- D:\Backups\sb  # or any folder, e.g. a USB stick or a synced drive
```

A backup is a consistent copy of the database plus the whole vault, and is
safe to take while the app runs. Copying the `data/` folder while the app is
stopped is an equally good backup.

To restore: stop the app, copy `secondbrain.db` and `vault/` from the backup
into your data folder, start the app.

## Configuration

Copy `.env.example` to `.env` (gitignored) and adjust:

| Variable | Default | Meaning |
| --- | --- | --- |
| `SECONDBRAIN_DATA_DIR` | `./data` | Folder for your database and vault |
| `SECONDBRAIN_PORT` | `4310` | Local port (the server listens on 127.0.0.1 only) |
| `SECONDBRAIN_TZ` | `Europe/Helsinki` | Home time zone |

## How it is built

**Stack.** TypeScript everywhere. Node 22 runs the server's `.ts` files
directly (built-in type stripping, no build step) and provides SQLite
(`node:sqlite`, with FTS5 full-text search), so there are no native modules
to compile. [Hono](https://hono.dev) serves a small JSON API.
[Luxon](https://moment.github.io/luxon/) handles time zones and
[yaml](https://eemeli.org/yaml/) the frontmatter. Tests use Node's built-in
test runner. Four runtime dependencies in total.

```
src/
├── core/       pure domain logic shared by server and web app (no I/O)
│   ├── types.ts    the Item and Link model
│   ├── items.ts    validation and normalisation
│   ├── text.ts     [[links]], #tags, Finnish sorting, file names
│   └── time.ts     dates, ISO weeks, Europe/Helsinki and DST
├── storage/    persistence
│   ├── migrations/ numbered .sql files (schema version = PRAGMA user_version)
│   ├── db.ts       opening SQLite, running migrations
│   ├── store.ts    the Store: CRUD, links, sync with the vault
│   ├── markdown.ts item ⇄ markdown file
│   └── vault.ts    file layout and atomic writes
└── server/     HTTP API (app.ts) and entry point (main.ts)
sample/         fictional demo data
scripts/        demo, backup, reindex, privacy check
test/           unit and integration tests
```

**Data model.** Every item has a type (`note`, `task`, `event`, `project`,
`person`, `resource`, `journal`, `course`, `period`), title, markdown body,
tags, timestamps and optional fields: status, priority, due, start/end,
recurrence rule (RFC 5545 `RRULE`), reminders and free-form `props` (url,
location, course code…). Items are connected by typed links:

| Link | How it is made | Meaning |
| --- | --- | --- |
| `mention` | `[[Title]]` in the body | references; drives backlinks |
| `parent` | "belongs to" field | subtask → task, task → project/course, course → period |
| `related` | linked manually | "see also" |
| any word | linked manually | your own link types, e.g. `supports` |

Links work in both directions: every item knows its backlinks. A link to a
title that does not exist yet is kept as a *ghost link* and connects
automatically when an item with that title is created. Renaming an item
rewrites `[[links]]` to it in other notes.

**Security.** The server binds to 127.0.0.1, rejects requests whose `Host` is
not this machine (DNS rebinding) and refuses cross-origin or non-JSON writes,
so websites you visit cannot read or change your data.

## Development

```sh
npm test           # all tests
npm run typecheck  # TypeScript
npm run check      # typecheck + tests + privacy check (same as CI)
```

### Extending

- **A new field:** add it to `Item`/`ItemInput` in `src/core/types.ts` and
  validate it in `src/core/items.ts`. If it needs its own column, add a
  migration `src/storage/migrations/00N_description.sql` (never edit an
  applied migration), then map it in `rowToItem`/`rowValues` in
  `src/storage/store.ts` and in `src/storage/markdown.ts`.
- **A new item type:** add it to `ITEM_TYPES` and give it a folder in
  `TYPE_FOLDERS` (`src/storage/vault.ts`).
- **A new API endpoint:** add a route in `src/server/app.ts` and a test in
  `test/server/api.test.ts`.

Work happens on one branch per milestone with a pull request; `main` always
runs.

## Roadmap

| # | Milestone | Status |
| --- | --- | --- |
| 1 | Data model and storage | ✅ done |
| 2 | Capture, notes and linking (web app) | next |
| 3 | Tasks, projects, daily planning | |
| 4 | Calendar: day/week/month/agenda, recurrence, time blocking, reminders | |
| 5 | Search and command palette | |
| 6 | Daily note and weekly review | |
| 7 | Study periods and courses | |
| 8 | Optional: AI assistant, iCal/markdown import-export, calendar sync | |
