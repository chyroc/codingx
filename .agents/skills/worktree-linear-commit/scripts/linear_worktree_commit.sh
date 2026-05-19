#!/usr/bin/env bash
set -euo pipefail

target_branch="master"
message=""
source_arg=""
dry_run=0
pull_target=0

usage() {
  cat <<'EOF'
Usage: linear_worktree_commit.sh [--source <path-or-ref>] [--target <branch>] [--message <message>] [--dry-run] [--pull]

Squash the source worktree or ref into the target branch as one linear commit.

Options:
  --source <path-or-ref>   Source worktree path or Git ref. Defaults to the current worktree.
  --target <branch>        Target branch. Defaults to master.
  --message <message>      Final target-branch commit message.
  --dry-run                Print the planned operations without changing branches or commits.
  --pull                   Run git pull --ff-only in the target worktree before merging.
  -h, --help               Show this help.
EOF
}

while [[ $# -gt 0 ]]; do
  case "$1" in
    --source)
      source_arg="${2:-}"
      shift 2
      ;;
    --target)
      target_branch="${2:-}"
      shift 2
      ;;
    --message|-m)
      message="${2:-}"
      shift 2
      ;;
    --dry-run)
      dry_run=1
      shift
      ;;
    --pull)
      pull_target=1
      shift
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $1" >&2
      usage >&2
      exit 2
      ;;
  esac
done

die() {
  echo "error: $*" >&2
  exit 1
}

run() {
  printf '+ '
  printf '%q ' "$@"
  printf '\n'
  if [[ "$dry_run" -eq 0 ]]; then
    "$@"
  fi
}

require_git_worktree() {
  local cwd="$1"
  git -C "$cwd" rev-parse --show-toplevel >/dev/null 2>&1 || die "$cwd is not inside a Git worktree"
}

is_path_source() {
  [[ -n "$source_arg" && ( -d "$source_arg" || "$source_arg" == . || "$source_arg" == .. ) ]]
}

current_toplevel() {
  git rev-parse --show-toplevel 2>/dev/null || die "current directory is not inside a Git worktree"
}

source_cwd="$(current_toplevel)"
source_ref="HEAD"
source_is_path=1

if [[ -n "$source_arg" ]]; then
  if is_path_source; then
    require_git_worktree "$source_arg"
    source_cwd="$(git -C "$source_arg" rev-parse --show-toplevel)"
    source_ref="HEAD"
  else
    source_ref="$source_arg"
    source_is_path=0
  fi
fi

repo_cwd="$source_cwd"
if [[ "$source_is_path" -eq 0 ]]; then
  repo_cwd="$(current_toplevel)"
fi

git -C "$repo_cwd" rev-parse --git-common-dir >/dev/null 2>&1 || die "unable to locate repository"
git -C "$repo_cwd" show-ref --verify --quiet "refs/heads/$target_branch" || die "target branch '$target_branch' does not exist"

target_worktree=""
while IFS= read -r line; do
  if [[ "$line" == worktree\ * ]]; then
    candidate="${line#worktree }"
  elif [[ "$line" == branch\ refs/heads/$target_branch ]]; then
    target_worktree="$candidate"
    break
  fi
done < <(git -C "$repo_cwd" worktree list --porcelain)

[[ -n "$target_worktree" ]] || die "no worktree has '$target_branch' checked out; create or open the master worktree first"
[[ -d "$target_worktree" ]] || die "target worktree path does not exist: $target_worktree"

if [[ "$source_is_path" -eq 1 && "$source_cwd" == "$target_worktree" ]]; then
  die "source worktree and target worktree are the same path"
fi

target_status="$(git -C "$target_worktree" status --porcelain)"
[[ -z "$target_status" ]] || die "target worktree is dirty: $target_worktree"

if [[ "$source_is_path" -eq 1 ]]; then
  source_branch="$(git -C "$source_cwd" branch --show-current || true)"
  source_label="${source_branch:-$(git -C "$source_cwd" rev-parse --short HEAD)}"
else
  git -C "$repo_cwd" rev-parse --verify "$source_ref^{commit}" >/dev/null 2>&1 || die "source ref does not resolve to a commit: $source_ref"
  source_label="$source_ref"
fi

if [[ -z "$message" ]]; then
  safe_label="$(printf '%s' "$source_label" | tr '/ ' '--')"
  message="feat: squash $safe_label"
fi

if [[ "$source_is_path" -eq 1 ]]; then
  echo "source: $source_cwd"
else
  echo "source: $source_ref"
fi
echo "target: $target_worktree ($target_branch)"
echo "commit message: $message"

if [[ "$dry_run" -eq 1 ]]; then
  echo "dry-run: no changes will be made"
fi

if [[ "$pull_target" -eq 1 ]]; then
  run git -C "$target_worktree" pull --ff-only
fi

if [[ "$source_is_path" -eq 1 ]]; then
  source_status="$(git -C "$source_cwd" status --porcelain)"
  if [[ -n "$source_status" ]]; then
    run git -C "$source_cwd" add -A
    run git -C "$source_cwd" commit -m "chore: prepare $source_label for linear merge"
  fi
  run git -C "$source_cwd" rebase "$target_branch"
  source_commit="$(git -C "$source_cwd" rev-parse HEAD)"
else
  source_commit="$(git -C "$repo_cwd" rev-parse "$source_ref^{commit}")"
fi

if git -C "$target_worktree" merge-base --is-ancestor "$source_commit" "$target_branch"; then
  die "source is already contained in $target_branch; nothing to commit"
fi

run git -C "$target_worktree" merge --squash "$source_commit"
run git -C "$target_worktree" commit -m "$message"

if [[ "$dry_run" -eq 0 ]]; then
  final_commit="$(git -C "$target_worktree" rev-parse --short HEAD)"
  echo "created $target_branch commit: $final_commit"
fi
