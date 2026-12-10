import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { renderMarkdown, toggleTask } from '../../src/web/lib/markdown.ts';

const resolve = (title: string) => ({ id: null, title });
/** The task texts in rendered checkbox order (data-task 0, 1, …). */
const rendered = (body: string): string[] =>
  [...renderMarkdown(body, resolve).matchAll(/data-task="(\d+)"[^>]*> ([^<\n]*)/g)].map((m) => `${m[1]}:${m[2].trim()}`);

describe('note task checkboxes', () => {
  it('toggles the clicked task when one is in a blockquote', () => {
    const body = '> - [ ] quoted task\n\n- [ ] first\n- [ ] second';
    assert.deepEqual(rendered(body), ['0:quoted task', '1:first', '2:second']);
    assert.equal(toggleTask(body, 0), '> - [x] quoted task\n\n- [ ] first\n- [ ] second');
    assert.equal(toggleTask(body, 1), '> - [ ] quoted task\n\n- [x] first\n- [ ] second');
    assert.equal(toggleTask(body, 2), '> - [ ] quoted task\n\n- [ ] first\n- [x] second');
  });

  it('skips tasks inside indented code', () => {
    const body = 'Intro paragraph\n\n    - [ ] example in code\n\n- [ ] real one\n';
    assert.deepEqual(rendered(body), ['0:real one']);
    assert.equal(toggleTask(body, 0), 'Intro paragraph\n\n    - [ ] example in code\n\n- [x] real one\n');
  });

  it('skips fenced code, handles nested and ordered lists and unticks', () => {
    const body = '```\n- [ ] code\n```\n1. [x] done\n   - [ ] nested\n2. [ ] two';
    assert.equal(rendered(body).length, 3);
    assert.equal(toggleTask(body, 0), body.replace('[x] done', '[ ] done'));
    assert.equal(toggleTask(body, 1), body.replace('[ ] nested', '[x] nested'));
    assert.equal(toggleTask(body, 2), body.replace('[ ] two', '[x] two'));
    assert.equal(toggleTask(body, 3), body);
  });
});
