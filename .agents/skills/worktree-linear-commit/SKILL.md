---
name: worktree-linear-commit
description: Use when the user wants slash-triggered automation to squash a Git worktree or feature branch into master as one linear commit. Trigger with /worktree-linear-commit or explicit $worktree-linear-commit from any worktree; supports current-worktree and --source path workflows.
---

# Worktree Linear Commit

Use this skill when the user wants to take the current Git worktree's changes, compress them into one commit, and append that commit linearly to `master`.

## Trigger

- Slash trigger: `/worktree-linear-commit`
- Explicit skill trigger: `$worktree-linear-commit`

When triggered from a worktree, operate on that worktree unless the user gives a different `--source` path or ref.

## Workflow

Run the bundled script from the source worktree or pass `--source` explicitly:

```bash
.agents/skills/worktree-linear-commit/scripts/linear_worktree_commit.sh --target master --message "feat: describe change"
```

For a source path outside the current directory:

```bash
/path/to/repo/.agents/skills/worktree-linear-commit/scripts/linear_worktree_commit.sh --source /path/to/worktree --target master --message "feat: describe change"
```

The script performs the linearization sequence:

1. Finds the source Git worktree and the target `master` worktree.
2. Fails if the target worktree is dirty.
3. If the source worktree is dirty, stages all changes and creates a source commit.
4. Rebases the source branch or detached HEAD onto `master`.
5. Runs `git merge --squash <source>` from the target worktree.
6. Creates exactly one normal commit on `master`.

## Rules

- Prefer `--message` from the user. If omitted, derive a concise `feat: squash <source>` message.
- Use `--dry-run` before making changes when the source or target state is unclear.
- If the source rebase or squash merge conflicts, stop and report the conflicted worktree path and command that failed.
- Do not delete the source worktree or source branch unless the user explicitly asks for cleanup.
- After success, report the new `master` commit hash and the target worktree path.
