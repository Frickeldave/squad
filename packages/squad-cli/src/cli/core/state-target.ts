/**
 * The state backend a squad dir's config selects, bound to the repository that holds the state:
 * the team repo for a linked project on a git backend (#2320), otherwise `repoRoot`.
 *
 * By default nothing is fetched or created, so diagnostics (`doctor`, `health`) stay read-only.
 */
import path from 'node:path';
import { resolveSquadState, resolveStateBackend, type StateBackend, type StateBackendType } from '@bradygaster/squad-sdk';
import { resolveSquadPaths } from '@bradygaster/squad-sdk/resolution';

export interface StateTarget {
  backend: StateBackend;
  /** Where the backend's refs live; scan notes refs here. */
  repoRoot: string;
  linked: boolean;
}

export function resolveStateTarget(
  squadDir: string,
  repoRoot: string,
  options: { backend?: StateBackendType; adoptPublishedState?: boolean } = {},
): StateTarget {
  const start = path.dirname(path.resolve(squadDir));
  const paths = resolveSquadPaths(start);
  if (paths?.mode === 'remote' && paths.projectDir === path.resolve(squadDir)) {
    const state = resolveSquadState(start, options.backend, { adoptPublishedState: options.adoptPublishedState ?? false });
    if (state) return { backend: state.backend, repoRoot: state.stateRepoRoot, linked: true };
  }
  const backend = options.backend
    ? resolveStateBackend(squadDir, repoRoot, options.backend)
    : resolveStateBackend(squadDir, repoRoot);
  return { backend, repoRoot, linked: false };
}
