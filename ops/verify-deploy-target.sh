#!/usr/bin/env bash
# Validate that a production checkout can move to an already reviewed commit.
# Usage: verify-deploy-target.sh <checkout> <expected-sha> [--apply]
# Without --apply this only updates remote-tracking refs and prints the verified SHA.
# With --apply it then fast-forwards the checkout to that exact SHA.
set -euo pipefail

die() { printf '%s\n' "$*" >&2; exit 1; }

[[ $# -ge 2 && $# -le 3 ]] || die 'Usage: verify-deploy-target.sh <checkout> <expected-sha> [--apply]'
checkout=$1
expected=$2
apply=0
if [[ $# -eq 3 ]]; then
  [[ $3 == --apply ]] || die "Unknown option '$3'."
  apply=1
fi

[[ $expected =~ ^[0-9a-f]{40}$ ]] || die "EXPECTED_SHA must be the full 40-character lowercase commit, got '$expected'."
[[ -d "$checkout/.git" ]] || die "No Git checkout at $checkout."
cd "$checkout" || die "Cannot enter $checkout."

current_branch=$(git symbolic-ref --quiet --short HEAD) || die 'The checkout is not on a branch. Check out main first.'
[[ $current_branch == main ]] || die "Production deploys only run from main, but the checkout is on '$current_branch'."

git fetch --quiet --no-tags origin '+refs/heads/main:refs/remotes/origin/main' || die 'Cannot fetch main from origin.'
remote=$(git rev-parse --verify --quiet 'refs/remotes/origin/main^{commit}') || die 'origin/main is missing after the fetch.'
[[ $remote == "$expected" ]] || die "origin/main is $remote, which does not match EXPECTED_SHA $expected."

git merge-base --is-ancestor HEAD "$expected" || die "HEAD $(git rev-parse --verify 'HEAD^{commit}') is not an ancestor of $expected and cannot fast-forward."

status=$(git status --porcelain --untracked-files=normal) || die 'Cannot read the working tree status.'
[[ -z $status ]] || die "The checkout is not clean, including untracked files:
$status"

if ((apply)); then
  git merge --ff-only --quiet "$expected" || die "Cannot fast-forward the checkout to $expected."
  head=$(git rev-parse --verify 'HEAD^{commit}') || die 'Cannot read HEAD after the fast-forward.'
  [[ $head == "$expected" ]] || die "Expected HEAD $expected after the fast-forward but found $head."
fi

printf '%s\n' "$expected"
