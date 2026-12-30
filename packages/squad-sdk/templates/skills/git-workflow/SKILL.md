---
name: "git-workflow"
description: "Git workflow conventions, branch management, worktrees, and pull request hygiene"
domain: "version-control"
confidence: "high"
source: "template"
---

## Context

Branching, commit, and release conventions belong to each repository. **Before creating a branch or opening a pull request**, check the repository's contributing guide (for example, `CONTRIBUTING.md`), `.squad/decisions.md`, or existing PRs to confirm:

- Which base branch pull requests target (often the repository's default branch such as `main`, or an integration branch such as `dev` if documented)
- Branch naming and commit message conventions (for example, Conventional Commits or required trailers)
- Required pull request templates, labels, checks, or changeset/changelog rules

If the repository does not document custom rules, resolve `<base-branch>` to the repository's short default branch name (without the `origin/` prefix, such as `main`) before running the commands below:

- If `origin/HEAD` is configured, strip the `origin/` prefix:
  - POSIX shells: `git symbolic-ref --short refs/remotes/origin/HEAD | sed 's|^origin/||'`
  - PowerShell: `(git symbolic-ref --short refs/remotes/origin/HEAD) -replace '^origin/', ''`
- If `origin/HEAD` is unset, check `git branch -r`, `git remote show origin`, or `gh repo view --json defaultBranchRef` to find the default branch name.

## Branch Naming Convention

Follow the repository's documented branch naming convention first. If none is specified, use a descriptive kebab-case name tied to the task or issue:

`{type}/{issue-number}-{kebab-case-slug}` (or `{type}/{kebab-case-slug}` when there is no issue)

Examples:
- `fix/42-handle-empty-config`
- `feat/108-add-retry-policy`

## Workflow for Issue Work

1. **Fetch and branch from the repository's base branch:**
   ```bash
   git fetch origin <base-branch>
   git checkout -b <branch-name> origin/<base-branch>
   ```

2. **Make focused changes and validate.** Keep edits scoped to the task, add or update tests, and run the repository's build, lint, and test commands before committing.

3. **Stage specific files only and commit:**
   ```bash
   git add -- path/to/changed-file
   git diff --cached --stat
   git diff --cached
   git commit -m "fix: brief description (#42)"
   ```

4. **Push and open a pull request targeting `<base-branch>`:**
   ```bash
   git push -u origin <branch-name>
   gh pr create --base <base-branch> --title "{title}" --body "Closes #{issue-number}"
   ```
   Use `--draft` if the repository prefers draft PRs for work in progress, and only apply labels or follow-up metadata documented in that repository.

5. **Clean up after merge:**
   ```bash
   git checkout <base-branch>
   git pull origin <base-branch>
   git branch -d <branch-name>
   ```

## Parallel Multi-Issue Work (Worktrees)

When multiple issues are worked on simultaneously in the same repository, use `git worktree` so each agent has an isolated working directory without branch-switching collisions.

### When to Use Worktrees vs Sequential

| Scenario | Strategy |
|----------|----------|
| Single issue | Standard workflow above - no worktree needed |
| 2+ simultaneous issues in same repo | Worktrees - one per issue |
| Work spanning multiple repos | Separate clones as siblings (see Multi-Repo below) |

### Setup

From the main clone:

```bash
# Ensure the repository's base branch is current
git fetch origin <base-branch>

# Create a worktree per issue as siblings to the main clone
git worktree add ../<repo>-42 -b fix/42-empty-config origin/<base-branch>
git worktree add ../<repo>-108 -b feat/108-retry-policy origin/<base-branch>
```

**Naming convention:** `../{repo-name}-{issue-number}` (for example, `../my-app-42`).

Each worktree:
- Has its own working directory and index
- Is on its own branch from `<base-branch>`
- Shares the same `.git` object store

### Per-Worktree Agent Workflow

Each agent operates inside its worktree using the single-issue workflow:

```bash
cd ../my-app-42

# Stage only the files changed for this task, then inspect the commit contents
git add -- path/to/intentionally-changed-file
git diff --cached --stat
git diff --cached
git commit -m "fix: handle empty config (#42)"
git push -u origin fix/42-empty-config

# Create PR targeting the repository's base branch
gh pr create --base <base-branch> --title "fix: handle empty config" --body "Closes #42"
```

### .squad/ State in Worktrees

If the repository commits `.squad/`, each worktree has a copy:
- `.gitattributes` configures `merge=union` on append-only files (`history.md`, `decisions.md`, logs)
- Append only in worktrees rather than rewriting or reordering `.squad/` state files

### Cleanup After Merge

After a worktree's PR is merged:

```bash
# From the main clone
git worktree remove ../my-app-42
git worktree prune
git branch -d fix/42-empty-config
```

If a worktree directory was deleted manually, `git worktree prune` cleans up stale metadata.

---

## Multi-Repo Downstream Scenarios

When work spans multiple repositories (for example, an application repo and a shared library repo):

### Setup

Clone related repos as siblings:

```
~/work/
  app-repo/          # consumer project
  shared-lib/        # upstream dependency
```

Each repo uses its own branch naming and PR target conventions.

### Coordinated PRs

- Create PRs in each repo independently
- Cross-reference dependencies in the PR descriptions (for example, `Depends on: <org>/<repo>#<pr>`)
- Merge dependencies first, then dependents

### Local Linking for Testing

Before pushing, verify cross-repo changes together using your toolchain's local link mechanism (`npm link`, `go.mod` `replace`, `pip install -e .`, etc.).

**Important:** Remove local dev links before committing so CI resolves published packages or explicit PR refs.

---

## Anti-Patterns

- Assuming a branch name such as `dev` or `main` without checking the repository's contributing guide or default branch
- Assuming project-specific issue labels, commit trailers, or package publishing workflows exist
- Committing directly to protected branches when the repository uses pull requests
- Broad staging (`git add .`, `git add -A`, `git commit -a`) without reviewing `git diff --cached`
- Switching branches in the main clone while worktrees are active
- Using worktrees for cross-repo work instead of separate clones
- Leaving local dev links or stale worktrees behind after merge
