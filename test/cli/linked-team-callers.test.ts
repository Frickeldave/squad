/**
 * Commands that look at a linked team's state use the team repo that holds it, and only the ones
 * that write state may fetch it (#2351 review).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { clearResolveSquadCache, OrphanBranchBackend } from '@bradygaster/squad-sdk';
import { emptyLockoutStore, rejectRevision, writeLockouts } from '../../packages/squad-sdk/src/client/adapters/lockout.js';
import { runDoctor } from '../../packages/squad-cli/src/cli/commands/doctor.js';
import { runHealthCommand } from '../../packages/squad-cli/src/cli/commands/health.js';
import { runHookCommand } from '../../packages/squad-cli/src/cli/commands/hook.js';
import { runLockoutCommand } from '../../packages/squad-cli/src/cli/commands/lockout.js';
import { runNotesPromote } from '../../packages/squad-cli/src/cli/commands/notes.js';
import { NotesPromoteCapability } from '../../packages/squad-cli/src/cli/commands/watch/capabilities/notes-promote.js';
import type { WatchContext } from '../../packages/squad-cli/src/cli/commands/watch/types.js';

let root: string;
let team: string;
let project: string;

const git = (cwd: string, ...args: string[]) =>
  execFileSync('git', args, { cwd, encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] }).trim();
const stateRefs = (repo: string) => git(repo, 'for-each-ref', '--format=%(refname)', 'refs/heads/squad-state', 'refs/notes', 'refs/squad-fetch');

function repo(name: string): string {
  const dir = path.join(root, name);
  fs.mkdirSync(path.join(dir, '.squad'), { recursive: true });
  git(root, 'init', '-q', '-b', 'main', dir);
  git(dir, 'config', 'user.name', 'Test');
  git(dir, 'config', 'user.email', 'test@example.com');
  fs.writeFileSync(path.join(dir, 'README.md'), `# ${name}\n`);
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', 'init');
  return dir;
}

function addNote(dir: string, agent: string, payload: Record<string, unknown>): void {
  git(dir, 'notes', `--ref=squad/${agent}`, 'add', '-f', '-m', JSON.stringify(payload), 'HEAD');
}

const unreachableRemote = () => git(team, 'remote', 'add', 'origin', path.join(root, 'unreachable.git'));
const lockDallas = () => writeLockouts(path.join(team, '.squad'), rejectRevision(emptyLockoutStore(), {
  subject: 'issue-42', author: 'dallas', reviewer: 'ripley', reason: 'missing tests',
  paths: ['src/**'], roster: ['dallas', 'lambert', 'ripley'], at: '2026-11-10T12:00:00.000Z',
}));

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), 'squad-linked-callers-'));
  clearResolveSquadCache();
  team = repo('team');
  fs.writeFileSync(path.join(team, '.squad', 'team.md'), '# Team\n');
  project = repo('project');
  fs.writeFileSync(path.join(project, '.squad', 'config.json'), JSON.stringify({ version: 1, teamRoot: '../team', stateBackend: 'two-layer' }));
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
  clearResolveSquadCache();
  fs.rmSync(root, { recursive: true, force: true });
});

describe('a linked project on a git backend (#2351 review)', { timeout: 60_000 }, () => {
  it('notes promote --dry-run previews the team repo without fetching or writing anything', async () => {
    addNote(team, 'dallas', { promote_to_permanent: true });
    unreachableRemote();
    const before = stateRefs(team);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await runNotesPromote(project, ['--dry-run'])).toBe(0);
    expect(log.mock.calls.flat().join('\n')).toContain('squad/dallas');
    expect(stateRefs(team)).toBe(before);
  });

  it('doctor finds decisions.md on the team repo state branch, and fetches nothing', async () => {
    const decisions = async () => (await runDoctor(project)).find((c) => c.name === 'decisions.md exists');
    unreachableRemote();
    expect(await decisions()).toMatchObject({ status: 'fail', message: expect.stringContaining('squad sync --pull') });
    expect(stateRefs(team)).toBe('');
    new OrphanBranchBackend(team).write('decisions.md', '# Decisions\n');
    expect(await decisions()).toMatchObject({ status: 'pass' });
  });

  it('health reports the backend that runs in the team repo', async () => {
    // The project is not a git repository, so a backend bound to it can't even start.
    fs.rmSync(path.join(project, '.git'), { recursive: true, force: true });
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    await runHealthCommand(project, ['--json']);
    const report = JSON.parse(String(log.mock.calls.at(-1)?.[0])) as { metadata: { stateBackend: string } };
    expect(report.metadata.stateBackend).toBe('two-layer');
    expect(stateRefs(team)).toBe('');
  });

  it('watch notes-promote promotes in the team repo, and leaves the project repo alone', async () => {
    addNote(team, 'dallas', { promote_to_permanent: true, text: 'keep' });
    addNote(project, 'mallory', { promote_to_permanent: true, text: 'not the team' });
    const context = { teamRoot: project, stateRoot: path.join(project, '.squad'), adapter: {}, round: 1, roster: [], config: {} } as unknown as WatchContext;
    const cap = new NotesPromoteCapability();
    expect((await cap.preflight(context)).ok).toBe(true);
    expect(await cap.execute(context)).toMatchObject({ success: true, data: { promoted: 1 } });
    expect(git(team, 'ls-tree', '-r', '--name-only', 'squad-state')).toMatch(/^promoted\/squad\/dallas\//);
    expect(git(project, 'for-each-ref', '--format=%(refname)', 'refs/heads/squad-state')).toBe('');
  });

  it('watch notes-promote stays off the network when there is nothing to promote', async () => {
    unreachableRemote();
    const context = { teamRoot: project, stateRoot: path.join(project, '.squad'), adapter: {}, round: 1, roster: [], config: {} } as unknown as WatchContext;
    expect(await new NotesPromoteCapability().execute(context)).toMatchObject({ success: true, summary: 'notes-promote: no squad notes refs' });
  });

  it('lockout reads and updates lockouts with the remote unreachable', async () => {
    lockDallas();
    unreachableRemote();
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    expect(await runLockoutCommand(project, ['status'])).toBe(0);
    expect(log.mock.calls.flat().join('\n')).toMatch(/issue-42: .*locked out: dallas/);
    expect(stateRefs(team)).toBe('');
  });

  it("the Claude hook keeps its lockout warning when the team dir can't hold git state", async () => {
    fs.writeFileSync(path.join(team, '.squad', 'config.json'), '{ "claudeHooks": "advisory" }\n');
    lockDallas();
    fs.rmSync(path.join(team, '.git'), { recursive: true, force: true });
    vi.stubEnv('CLAUDE_PROJECT_DIR', project);
    const input = {
      hook_event_name: 'PreToolUse', agent_type: 'dallas', tool_name: 'Edit',
      tool_input: { file_path: path.join(project, 'src', 'login.ts') }, cwd: project,
    };
    vi.spyOn(process, 'stdin', 'get').mockReturnValue(Readable.from([Buffer.from(JSON.stringify(input))]) as unknown as typeof process.stdin);
    const printed: string[] = [];
    vi.spyOn(process.stdout, 'write').mockImplementation((chunk: string | Uint8Array) => { printed.push(String(chunk)); return true; });
    await runHookCommand(['claude', 'PreToolUse']);
    expect(printed.join('')).toMatch(/dallas is locked out of issue-42/);
  });
});
