import assert from 'node:assert/strict';
import { existsSync, readFileSync, renameSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, it } from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { loadMigrations, migrate, schemaVersion } from '../../src/storage/db.ts';
import { ConflictError, type ChangeEvent } from '../../src/storage/store.ts';
import { openTestStore, type TestStore } from '../helpers.ts';

let t: TestStore;
beforeEach(() => {
  t = openTestStore();
});
afterEach(() => t.cleanup());

const vaultFile = (rel: string): string => join(t.dir, 'vault', rel);
const read = (rel: string): string => readFileSync(vaultFile(rel), 'utf8');

describe('migrations', () => {
  it('bring an empty database to the latest version and are idempotent', () => {
    const db = new DatabaseSync(':memory:');
    const all = loadMigrations();
    assert.ok(all.length >= 1);
    assert.deepEqual(migrate(db), all.map((m) => m.name));
    assert.equal(schemaVersion(db), all.at(-1)!.version);
    assert.deepEqual(migrate(db), []);
    db.close();
  });

  it('refuse a database from a newer app version', () => {
    const db = new DatabaseSync(':memory:');
    db.exec('PRAGMA user_version = 999');
    assert.throws(() => migrate(db), /newer than this app/);
    db.close();
  });
});

describe('items', () => {
  it('creates, reads, updates and keeps data after reopening', () => {
    const task = t.store.create({ type: 'task', title: 'Submit essay', due: '2026-12-11', priority: 3, tags: ['school'] });
    assert.equal(t.store.get(task.id)!.title, 'Submit essay');
    const updated = t.store.update(task.id, { status: 'done' });
    assert.equal(updated.status, 'done');
    assert.ok(updated.completedAt);
    const reopened = t.reopen();
    assert.deepEqual(reopened.get(task.id), updated);
  });

  it('writes a readable markdown file with frontmatter', () => {
    const item = t.store.create({ type: 'task', title: 'Tärkeä: palauta essee', body: 'Muista lähteet.', due: '2026-12-11' });
    const file = t.store.filePath(item.id)!;
    assert.equal(file, 'Tasks/Tärkeä palauta essee.md');
    const text = read(file);
    assert.match(text, /^---\nid: /);
    assert.match(text, /\ntype: task\n/);
    assert.match(text, /\ntitle: "Tärkeä: palauta essee"\n/);
    assert.match(text, /\ndue: 2026-12-11\n/);
    assert.ok(text.endsWith('---\nMuista lähteet.'));
  });

  it('gives clashing titles distinct file names', () => {
    const a = t.store.create({ title: 'Ideas' });
    const b = t.store.create({ title: 'ideas' });
    assert.equal(t.store.filePath(a.id), 'Notes/Ideas.md');
    assert.equal(t.store.filePath(b.id), 'Notes/ideas (2).md');
  });

  it('moves the file when the title or type changes', () => {
    const item = t.store.create({ title: 'Call the bank' });
    t.store.update(item.id, { type: 'task', title: 'Call the bank today' });
    assert.equal(t.store.filePath(item.id), 'Tasks/Call the bank today.md');
    assert.ok(!existsSync(vaultFile('Notes/Call the bank.md')));
  });

  it('soft-deletes to the trash, restores, and purges', () => {
    const item = t.store.create({ title: 'Temporary' });
    t.store.remove(item.id);
    assert.equal(t.store.all().length, 0);
    assert.equal(t.store.trash()[0].id, item.id);
    assert.ok(!existsSync(vaultFile('Notes/Temporary.md')));
    t.store.restore(item.id);
    assert.ok(existsSync(vaultFile('Notes/Temporary.md')));
    t.store.remove(item.id);
    t.store.purge(item.id);
    assert.equal(t.store.get(item.id), null);
  });

  it('deleting a task also deletes its subtasks', () => {
    const parent = t.store.create({ type: 'task', title: 'Parent' });
    const child = t.store.create({ type: 'task', title: 'Child', parentId: parent.id });
    t.store.remove(parent.id);
    assert.ok(t.store.get(child.id)!.deletedAt);
  });

  it('restoring a task brings back the subtasks deleted with it, not older ones', () => {
    const parent = t.store.create({ type: 'task', title: 'Parent' });
    const child = t.store.create({ type: 'task', title: 'Child', parentId: parent.id });
    const grandchild = t.store.create({ type: 'task', title: 'Grandchild', parentId: child.id });
    const earlier = t.store.create({ type: 'task', title: 'Deleted earlier', parentId: parent.id });
    t.store.remove(earlier.id);
    t.store.remove(parent.id);
    t.store.restore(parent.id);
    assert.equal(t.store.get(child.id)!.deletedAt, null);
    assert.equal(t.store.get(grandchild.id)!.deletedAt, null);
    assert.ok(existsSync(vaultFile('Tasks/Child.md')));
    assert.ok(t.store.get(earlier.id)!.deletedAt, 'a subtask trashed on its own stays in the trash');
  });

  it('purges only items in the trash', () => {
    const item = t.store.create({ title: 'Live note' });
    assert.throws(() => t.store.purge(item.id), ConflictError);
    assert.equal(t.store.get(item.id)!.deletedAt, null);
    assert.ok(existsSync(vaultFile('Notes/Live note.md')));
  });

  it('captures into the inbox with tags from the text', () => {
    const item = t.store.capture('Ask about thesis topics #school\nmaybe AI + notes?');
    assert.equal(item.title, 'Ask about thesis topics');
    assert.equal(item.body, 'maybe AI + notes?');
    assert.deepEqual(item.tags, ['school']);
    assert.ok(item.inbox);
    assert.equal(t.store.filePath(item.id), 'Inbox/Ask about thesis topics.md');
  });

  it('keeps one journal per day', () => {
    const j = t.store.ensureJournal('2026-12-07');
    assert.equal(t.store.ensureJournal('2026-12-07').id, j.id);
    assert.equal(t.store.filePath(j.id), 'Journal/2026-12-07.md');
    assert.throws(() => t.store.create({ type: 'journal', start: '2026-12-07' }), ConflictError);
  });

  it('indexes explicit and inline tags', () => {
    t.store.create({ title: 'A', tags: ['työ'], body: 'about #kesä' });
    t.store.create({ title: 'B', body: '#työ' });
    assert.deepEqual(t.store.tagCounts(), [
      { tag: 'työ', count: 2 },
      { tag: 'kesä', count: 1 },
    ]);
  });
});

describe('links', () => {
  it('turns [[wiki links]] into mention links with backlinks', () => {
    const project = t.store.create({ type: 'project', title: 'Second brain' });
    const note = t.store.create({ title: 'Design ideas', body: 'For [[second brain]]: keyboard first.' });
    assert.deepEqual(
      t.store.linksFrom(note.id).map((l) => [l.type, l.targetId]),
      [['mention', project.id]],
    );
    assert.deepEqual(
      t.store.backlinks(project.id).map((b) => [b.type, b.item.id]),
      [['mention', note.id]],
    );
  });

  it('keeps ghost links to missing items and resolves them when the item appears', () => {
    const note = t.store.create({ title: 'Reading list', body: 'Start with [[Deep Work]].' });
    const [ghost] = t.store.linksFrom(note.id);
    assert.equal(ghost.targetId, null);
    assert.equal(ghost.targetTitle, 'Deep Work');
    const book = t.store.create({ type: 'resource', title: 'Deep work' });
    assert.equal(t.store.linksFrom(note.id)[0].targetId, book.id);
    assert.equal(t.store.backlinks(book.id)[0].item.id, note.id);
  });

  it('rewrites links in other notes when an item is renamed', () => {
    const target = t.store.create({ title: 'Old name' });
    const source = t.store.create({ title: 'Source', body: 'See [[Old name]] and [[old name|this]].' });
    t.store.update(target.id, { title: 'New name' });
    assert.equal(t.store.get(source.id)!.body, 'See [[New name]] and [[New name|this]].');
    assert.equal(t.store.linksFrom(source.id)[0].targetId, target.id);
    assert.match(read('Notes/Source.md'), /\[\[New name\]\]/);
  });

  it('supports parents (subtasks, projects) and refuses cycles', () => {
    const project = t.store.create({ type: 'project', title: 'Thesis' });
    const task = t.store.create({ type: 'task', title: 'Outline', parentId: project.id });
    const sub = t.store.create({ type: 'task', title: 'Read papers', parentId: task.id });
    assert.equal(t.store.get(task.id)!.parentId, project.id);
    assert.deepEqual(t.store.children(task.id).map((c) => c.id), [sub.id]);
    assert.throws(() => t.store.update(project.id, { parentId: sub.id }), /inside itself/);
    assert.match(read('Tasks/Outline.md'), /\nparent: "\[\[Thesis\]\]"\n/);
    t.store.update(task.id, { parentId: null });
    assert.equal(t.store.get(task.id)!.parentId, null);
  });

  it('accepts a parent by title before it exists', () => {
    const task = t.store.create({ type: 'task', title: 'Exam prep', parentTitle: 'Statistics I' });
    assert.equal(task.parentId, null);
    const course = t.store.create({ type: 'course', title: 'Statistics I' });
    assert.equal(t.store.get(task.id)!.parentId, course.id);
  });

  it('adds and removes related and custom links', () => {
    const a = t.store.create({ title: 'A' });
    const b = t.store.create({ title: 'B' });
    t.store.addLink(a.id, 'related', { id: b.id });
    t.store.addLink(a.id, 'supports', { title: 'Claim C' });
    assert.deepEqual(
      t.store.linksFrom(a.id).map((l) => [l.type, l.targetTitle]),
      [
        ['related', 'B'],
        ['supports', 'Claim C'],
      ],
    );
    assert.match(read('Notes/A.md'), /related:\n {2}- "\[\[B\]\]"/);
    t.store.removeLink(a.id, 'related', { id: b.id });
    assert.deepEqual(t.store.linksFrom(a.id).map((l) => l.type), ['supports']);
    assert.throws(() => t.store.addLink(a.id, 'mention', { id: b.id }), /cannot add/);
  });

  it('turns links into ghosts when the target is purged', () => {
    const target = t.store.create({ title: 'Gone soon' });
    const source = t.store.create({ title: 'Source', body: '[[Gone soon]]' });
    t.store.remove(target.id);
    t.store.purge(target.id);
    const [link] = t.store.linksFrom(source.id);
    assert.equal(link.targetId, null);
    assert.equal(link.targetTitle, 'Gone soon');
  });
});

describe('events', () => {
  it('emits upserts for changed items with the caller as origin', () => {
    const events: ChangeEvent[] = [];
    t.store.on('change', (e: ChangeEvent) => events.push(e));
    const target = t.store.withOrigin('window-1', () => t.store.create({ title: 'Target' }));
    t.store.create({ title: 'Source', body: '[[Target]]' });
    t.store.withOrigin('window-2', () => t.store.update(target.id, { title: 'Renamed' }));
    const last = events.slice(-2);
    assert.deepEqual(new Set(last.map((e) => e.kind)), new Set(['upsert']));
    assert.ok(last.every((e) => e.origin === 'window-2'));
    assert.equal(events[0].origin, 'window-1');
  });
});

describe('edits made outside the app', () => {
  it('imports a changed body and frontmatter', () => {
    const item = t.store.create({ type: 'task', title: 'Write report' });
    const file = t.store.filePath(item.id)!;
    writeFileSync(vaultFile(file), read(file).replace('status: todo', 'status: done') + 'Edited in Obsidian [[New idea]]', 'utf8');
    const report = t.store.reconcile();
    assert.equal(report.updated, 1);
    const after = t.store.get(item.id)!;
    assert.equal(after.status, 'done');
    assert.equal(after.body, 'Edited in Obsidian [[New idea]]');
    assert.equal(t.store.linksFrom(item.id)[0].targetTitle, 'New idea');
    assert.equal(t.store.reconcile().updated, 0); // nothing changed since
  });

  it('imports a new file written by another program', () => {
    writeFileSync(vaultFile('Notes/Kirjasto.md'), 'Lainat erääntyvät pian. #arki', 'utf8');
    writeFileSync(vaultFile('Journal/2026-12-01.md'), 'Hyvä päivä.', 'utf8');
    const report = t.store.reconcile();
    assert.equal(report.imported, 2);
    const [note] = t.store.findByTitle('kirjasto');
    assert.equal(note.type, 'note');
    assert.deepEqual(t.store.tagCounts(), [{ tag: 'arki', count: 1 }]);
    assert.equal(t.store.journalFor('2026-12-01')!.body, 'Hyvä päivä.');
  });

  it('follows a file renamed outside the app', () => {
    const item = t.store.create({ title: 'Draft' });
    renameSync(vaultFile('Notes/Draft.md'), vaultFile('Notes/Final version.md'));
    t.store.reconcile();
    const after = t.store.get(item.id)!;
    assert.equal(after.title, 'Final version');
    assert.equal(after.deletedAt, null);
    assert.equal(t.store.filePath(item.id), 'Notes/Final version.md');
    assert.equal(t.store.all().length, 1);
  });

  it('keeps a title that ends in a number in parentheses after an outside edit', () => {
    const item = t.store.create({ title: 'Meeting notes (2)', body: 'original' });
    const rel = t.store.filePath(item.id)!;
    assert.equal(rel, 'Notes/Meeting notes (2).md');
    writeFileSync(vaultFile(rel), read(rel) + '\nmore');
    t.store.reconcile();
    assert.equal(t.store.get(item.id)!.title, 'Meeting notes (2)');
    // A counter added for a clashing name is still not part of the title.
    t.store.create({ title: 'Ideas' });
    const second = t.store.create({ title: 'ideas' });
    writeFileSync(vaultFile('Notes/ideas (2).md'), read('Notes/ideas (2).md') + '\nmore');
    t.store.reconcile();
    assert.equal(t.store.get(second.id)!.title, 'ideas');
  });

  it('follows a renamed parent task without trashing its subtasks (file watcher)', () => {
    const parent = t.store.create({ type: 'task', title: 'Renamed parent' });
    const child = t.store.create({ type: 'task', title: 'Renamed child', parentId: parent.id });
    const before = 'Tasks/Renamed parent.md';
    renameSync(vaultFile(before), vaultFile('Tasks/Renamed parent v2.md'));
    t.store.reconcilePaths([before, 'Tasks/Renamed parent v2.md']);
    assert.equal(t.store.get(parent.id)!.title, 'Renamed parent v2');
    assert.equal(t.store.get(child.id)!.deletedAt, null);
    assert.ok(existsSync(vaultFile('Tasks/Renamed child.md')));
    assert.equal(t.store.trash().length, 0);
  });

  it('brings subtasks back when a parent\'s rename arrives after its delete', () => {
    const parent = t.store.create({ type: 'task', title: 'Split parent' });
    const child = t.store.create({ type: 'task', title: 'Split child', parentId: parent.id });
    renameSync(vaultFile('Tasks/Split parent.md'), vaultFile('Tasks/Split parent v2.md'));
    t.store.reconcilePaths(['Tasks/Split parent.md']);
    assert.ok(t.store.get(child.id)!.deletedAt);
    t.store.reconcilePaths(['Tasks/Split parent v2.md']);
    assert.equal(t.store.get(parent.id)!.deletedAt, null);
    assert.equal(t.store.get(child.id)!.deletedAt, null);
    assert.ok(existsSync(vaultFile('Tasks/Split child.md')));
  });

  it('the file watcher recreates files instead of deleting when many vanish at once', () => {
    const paths: string[] = [];
    for (let i = 0; i < 8; i++) paths.push(t.store.filePath(t.store.create({ title: `Moved ${i}` }).id)!);
    for (const rel of paths) rmSync(vaultFile(rel));
    const report = t.store.reconcilePaths(paths);
    assert.equal(report.deleted, 0);
    assert.equal(report.recreated, 8);
    assert.equal(t.store.all().length, 8);
    assert.ok(paths.every((rel) => existsSync(vaultFile(rel))));
    // A few at a time still go to the trash.
    rmSync(vaultFile(paths[0]));
    assert.equal(t.store.reconcilePaths([paths[0]]).deleted, 1);
  });

  it('moves an item to the trash when its file is deleted', () => {
    const item = t.store.create({ title: 'Delete me' });
    rmSync(vaultFile('Notes/Delete me.md'));
    assert.equal(t.store.reconcile().deleted, 1);
    assert.ok(t.store.get(item.id)!.deletedAt);
  });

  it('recreates files instead of deleting when many vanish at once', () => {
    for (let i = 0; i < 8; i++) t.store.create({ title: `Note ${i}` });
    rmSync(join(t.dir, 'vault'), { recursive: true, force: true });
    const report = t.reopen().reconcile();
    assert.equal(t.store.all().length, 8);
    assert.ok(existsSync(vaultFile('Notes/Note 0.md')));
    assert.equal(report.deleted, 0);
  });

  it('keeps the text when the frontmatter is broken', () => {
    const item = t.store.create({ type: 'task', title: 'Fragile', priority: 2 });
    writeFileSync(vaultFile('Tasks/Fragile.md'), '---\nstatus: [unclosed\n---\nNew text', 'utf8');
    t.store.reconcile();
    const after = t.store.get(item.id)!;
    assert.equal(after.body, 'New text');
    assert.equal(after.priority, 2);
  });

  it('rebuilds the database from the vault alone', () => {
    const project = t.store.create({ type: 'project', title: 'Garden' });
    const task = t.store.create({ type: 'task', title: 'Buy seeds', parentId: project.id, due: '2027-04-01' });
    t.store.create({ title: 'Plan', body: 'Tasks: [[Buy seeds]]' });
    t.store.close();
    for (const f of ['secondbrain.db', 'secondbrain.db-wal', 'secondbrain.db-shm']) rmSync(join(t.dir, f), { force: true });
    const fresh = t.reopen();
    assert.equal(fresh.all().length, 3);
    const rebuilt = fresh.get(task.id)!;
    assert.equal(rebuilt.parentId, project.id);
    assert.equal(rebuilt.due, '2027-04-01');
    assert.equal(fresh.backlinks(task.id).length, 1);
  });
});
