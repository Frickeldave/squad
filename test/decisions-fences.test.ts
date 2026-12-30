/**
 * Fenced code blocks in decisions.md — #1839.
 *
 * The parser and archival share one scanner, because archival proves its moves
 * by counting entries: every document here must give both the same entries.
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import { parseDecisionsMarkdown } from '../packages/squad-sdk/src/config/markdown-migration.js';
import {
  archiveEntries,
  demoteHeadings,
  extractHeadings,
  splitEntries,
} from '../packages/squad-sdk/src/state/io/archival.js';

const doc = (...lines: string[]) => lines.join('\n');
const crlf = (md: string) => md.replace(/\n/g, '\r\n');
const parsedTitles = (md: string) => parseDecisionsMarkdown(md).decisions.map((d) => d.title);
const archivalTitles = (md: string) =>
  splitEntries(md).entries.map((e) => e.heading.replace(/^#+\s+(\d{4}-\d{2}-\d{2}: )?/, ''));

/** The record from the issue: a four-backtick block holding a heading and a ```yaml block. */
const RETRO = doc(
  '# Decisions',
  '',
  '### 2026-08-20: Shell input contract',
  '**By:** RETRO',
  '',
  'Paste this into `workflows/squad.md`:',
  '',
  '````markdown',
  '```yaml',
  'on: issues',
  '```',
  '',
  '### Shell input security contract [MANDATORY]',
  '',
  'Issue bodies are attacker-controlled.',
  '````',
  '',
  'Tail of the RETRO record.',
  '',
  '### 2026-08-21: Next decision',
  'body',
  '',
);

describe('fenced headings are not decisions (#1839)', () => {
  it.each([['LF', RETRO], ['CRLF', crlf(RETRO)]])('keeps the RETRO record whole (%s)', (_eol, md) => {
    const { decisions, warnings } = parseDecisionsMarkdown(md);

    expect(decisions.map((d) => d.title)).toEqual(['Shell input contract', 'Next decision']);
    expect(decisions[0]!.author).toBe('RETRO');
    expect(decisions[0]!.body).toContain('### Shell input security contract [MANDATORY]');
    expect(decisions[0]!.body).toContain('Tail of the RETRO record.');
    expect(warnings).toEqual([]);
    expect(archivalTitles(md)).toEqual(['Shell input contract', 'Next decision']);
  });

  it.each([
    ['tilde fence', ['~~~', '### Fake', '~~~']],
    ['the other fence character inside', ['~~~', '```', '### Fake', '~~~']],
    ['fence indented by 3 spaces', ['   ```', '### Fake', '   ```']],
    ['closer longer than the opener', ['```', '### Fake', '`````']],
    ['closer followed by spaces', ['```', '### Fake', '```  ']],
    ['shorter run inside', ['````', '```', '### Fake', '````']],
    ['marker with an info string inside', ['```', '```js', '### Fake', '```']],
    ['marker indented by 4 spaces inside', ['```', '    ```', '### Fake', '```']],
    ['heading indented by 4 spaces, without a fence', ['', '    ### Fake']],
  ])('%s', (_name, block) => {
    const md = doc('### One', ...block, 'tail', '', '### Two', 'body');

    expect(parsedTitles(md)).toEqual(['One', 'Two']);
    expect(parseDecisionsMarkdown(md).warnings).toEqual([]);
    expect(archivalTitles(md)).toEqual(['One', 'Two']);
    expect(archivalTitles(crlf(md))).toEqual(['One', 'Two']);
  });

  it('ignores a fenced ## as well as a fenced ###', () => {
    expect(parsedTitles(doc('## One', '```', '## Fake', '```', '', '## Two'))).toEqual(['One', 'Two']);
  });

  it('does not take inline code at the start of a line for a fence', () => {
    const md = doc('### One', '```npm test``` must pass', '', '### Two');
    expect(parsedTitles(md)).toEqual(['One', 'Two']);
    expect(archivalTitles(md)).toEqual(['One', 'Two']);
  });

  it('warns about a fence that is never closed', () => {
    const md = doc('### One', '```', 'code', '', '### Swallowed');
    const { decisions, warnings } = parseDecisionsMarkdown(md);

    expect(decisions.map((d) => d.title)).toEqual(['One']);
    expect(decisions[0]!.body).toContain('### Swallowed');
    expect(warnings).toHaveLength(1);
    expect(warnings[0]).toContain('line 2');
    expect(archivalTitles(md)).toEqual(['One']);
  });

  it('does not take the author from a fenced example', () => {
    const md = doc('### One', '```', '### Example', '**By:** Someone', '```', '', '### Two', '**By:** Fenster');
    expect(parseDecisionsMarkdown(md).decisions.map((d) => d.author)).toEqual([undefined, 'Fenster']);
  });
});

describe('heading forms both sides accept', () => {
  it('accepts up to 3 spaces of indentation', () => {
    const md = doc('### One', 'body', '', '   ### Two', 'body');
    expect(parsedTitles(md)).toEqual(['One', 'Two']);
    expect(archivalTitles(md)).toEqual(['One', 'Two']);
  });

  it('keeps the indentation when demoting', () => {
    expect(demoteHeadings('  ## Context\r\n', 2)).toBe('  #### Context\r\n');
  });

  it('finds a heading on the first line after a BOM', () => {
    const md = '\uFEFF### One\nbody\n\n### Two';
    expect(parsedTitles(md)).toEqual(['One', 'Two']);
    expect(archivalTitles(md)).toEqual(['One', 'Two']);
    expect(demoteHeadings('\uFEFF## One', 2)).toBe('\uFEFF#### One');
  });

  it.each(['```', '~~~'])('finds a %s fence on the first line after a BOM', (marker) => {
    const md = doc(`\uFEFF${marker}`, '### Fake', marker, '', '### One', 'body', '', '### Two');
    expect(parsedTitles(md)).toEqual(['One', 'Two']);
    expect(archivalTitles(md)).toEqual(['One', 'Two']);
  });

  it.each([
    ['tildes', '~'.repeat(200_000) + '\u2028x'],
    ['spaces after the hashes', '###' + ' '.repeat(200_000) + '\u2028x'],
    ['backticks', '`'.repeat(200_000) + 'x`'],
  ])('scans a very long line of %s in linear time', (_name, line) => {
    const start = performance.now();
    splitEntries(line);
    parseDecisionsMarkdown(line);
    // Milliseconds when linear, over ten seconds when quadratic.
    expect(performance.now() - start).toBeLessThan(2000);
  });
});

describe('archiving entries with fenced headings', () => {
  let dir: string;
  beforeEach(() => {
    dir = mkdtempSync(path.join(tmpdir(), 'squad-fences-'));
  });
  afterEach(() => rmSync(dir, { recursive: true, force: true }));

  it.each([['LF', RETRO], ['CRLF', crlf(RETRO)]])('moves the whole record and balances the counts (%s)', (_eol, md) => {
    const source = path.join(dir, 'decisions.md');
    const archive = path.join(dir, 'decisions-archive.md');
    writeFileSync(source, md);
    writeFileSync(archive, '# Archive\n');

    const result = archiveEntries({
      sourcePath: source,
      destinationPath: archive,
      repoRoot: dir,
      select: (e) => e.heading.includes('Shell input contract'),
      git: () => 0, // every path counts as tracked
    });

    expect([result.removedFromSource, result.addedToDestination]).toEqual([1, 1]);
    const archived = readFileSync(archive, 'utf8');
    const kept = readFileSync(source, 'utf8');
    expect(archived).toContain('### Shell input security contract [MANDATORY]');
    expect(archived).toContain('Tail of the RETRO record.');
    expect(extractHeadings(kept, 3)).toEqual(['### 2026-08-21: Next decision']);
    expect(kept).not.toContain('Tail of the RETRO record.');
  });
});
