import { describe, it, expect } from 'vitest';
import { TEMPLATE_MANIFEST } from '../packages/squad-cli/src/cli/core/templates.js';
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';

// Use __dirname for reliable resolution regardless of working directory
const ROOT = path.resolve(__dirname, '..');
const TEMPLATES_DIR = path.resolve(ROOT, 'packages', 'squad-cli', 'templates');

/** Expected built-in skills that ship with squad init/upgrade */
const EXPECTED_BUILTIN_SKILLS = [
  'squad-conventions',
  'error-recovery',
  'secret-handling',
  'git-workflow',
  'session-recovery',
  'reviewer-protocol',
  'test-discipline',
  'agent-collaboration',
];

// Unit tests for the skill manifest declarations. End-to-end scaffolding
// (files actually written to disk) is tested via `squad init` integration tests.
describe('built-in skills in TEMPLATE_MANIFEST', () => {
  const skillEntries = TEMPLATE_MANIFEST.filter(f => f.destination.includes('.github/skills/'));

  it('includes all expected built-in skills', () => {
    const skillNames = skillEntries.map(e => {
      const match = e.destination.match(/skills\/([^/]+)\//);
      return match ? match[1] : '';
    });

    for (const expected of EXPECTED_BUILTIN_SKILLS) {
      expect(skillNames, `missing skill: ${expected}`).toContain(expected);
    }
  });

  it('all skill entries have overwriteOnUpgrade: true (squad-owned)', () => {
    for (const entry of skillEntries) {
      expect(entry.overwriteOnUpgrade, `${entry.source} should be squad-owned`).toBe(true);
    }
  });

  it('all skill source files exist in templates/', () => {
    for (const entry of skillEntries) {
      const srcPath = path.join(TEMPLATES_DIR, entry.source);
      expect(existsSync(srcPath), `missing template: ${entry.source}`).toBe(true);
    }
  });

  it('all skill destinations target .github/skills/', () => {
    for (const entry of skillEntries) {
      expect(entry.destination).toMatch(/\.github\/skills\/.+\/SKILL\.md$/);
    }
  });

  it(`ships at least ${EXPECTED_BUILTIN_SKILLS.length} skills`, () => {
    expect(skillEntries.length).toBeGreaterThanOrEqual(EXPECTED_BUILTIN_SKILLS.length);
  });
});

describe('git-workflow built-in skill neutrality (#2628)', () => {
  const shippedCopies = [
    '.squad-templates/skills/git-workflow/SKILL.md',
    'templates/skills/git-workflow/SKILL.md',
    'packages/squad-cli/templates/skills/git-workflow/SKILL.md',
    'packages/squad-sdk/templates/skills/git-workflow/SKILL.md',
    'plugins/squad/skills/git-workflow/SKILL.md',
  ];

  it.each(shippedCopies)('%s defers to the target repo and omits Squad internal release rules', (relPath) => {
    const content = readFileSync(path.resolve(ROOT, relPath), 'utf8');

    expect(content).toMatch(/CONTRIBUTING\.md/);
    expect(content).toMatch(/default branch/i);
    expect(content).toMatch(/symbolic-ref --short refs\/remotes\/origin\/HEAD/);
    expect(content).toMatch(/gh repo view --json defaultBranchRef/);
    expect(content).not.toMatch(/`git symbolic-ref refs\/remotes\/origin\/HEAD`/);

    expect(content).not.toMatch(/All feature work starts from `dev`, not `main`/i);
    expect(content).not.toMatch(/three-branch model/i);
    expect(content).not.toMatch(/npm publish/i);
    expect(content).not.toMatch(/\binsiders\b/i);
    expect(content).not.toMatch(/status:in-progress/);
    expect(content).not.toMatch(/squad-sdk|squad-pr/);
    expect(content).not.toMatch(/squad\/\{?issue-number\}?/);
    expect(content).not.toMatch(/gh pr create --base dev\b/);
  });
});
