#!/usr/bin/env bash
# Make the public, open-source copy of Localkan: the committed tree (HEAD) without private
# files, as a new git repository with a single commit. Nothing is pushed.
#
#   tools/export-oss.sh ../localkan-public
#
# The commit uses your git identity. To publish under another one (an organization, or your
# GitHub noreply address), set it for this run:
#   GIT_AUTHOR_NAME="Localkan" GIT_AUTHOR_EMAIL="…" GIT_COMMITTER_NAME="Localkan" GIT_COMMITTER_EMAIL="…" tools/export-oss.sh …
#
# Then review it, create the public GitHub repository, and push:
#   cd ../localkan-public && git remote add origin git@github.com:<owner>/<repo>.git && git push -u origin main
set -euo pipefail

dest="${1:?Usage: tools/export-oss.sh <destination folder>}"
root="$(git rev-parse --show-toplevel)"
cd "$root"

# Files that stay private: business plans, and this script.
private=(docs/DE-AN.md docs/DE-AN-v1.md tools/export-oss.sh)

if [ -e "$dest" ] && [ -n "$(ls -A "$dest" 2>/dev/null)" ]; then
  echo "error: $dest exists and is not empty" >&2
  exit 1
fi
if [ -n "$(git status --porcelain)" ]; then
  echo "warning: uncommitted changes are NOT exported (only HEAD is). Commit them first if they belong in the release." >&2
fi

mkdir -p "$dest"
git archive --format=tar HEAD | tar -x -C "$dest"
for f in "${private[@]}"; do rm -f "$dest/$f"; done
rmdir "$dest/docs" 2>/dev/null || true

# Last check for secrets (the redaction code and its tests hold fake ones on purpose).
if grep -rInE \
  -e 'mongodb(\+srv)?://[^:/@ ]+:[^@ ]+@' \
  -e 'sk-ant-[A-Za-z0-9_-]{20,}' \
  -e '(ghp_|github_pat_)[A-Za-z0-9_]{30,}' \
  -e 'AKIA[0-9A-Z]{16}' \
  -e '-----BEGIN [A-Z ]*PRIVATE KEY-----' \
  --exclude=redact.rs "$dest" | grep -v 'USER:PASSWORD@' ; then
  echo "error: the lines above look like secrets; fix them before publishing" >&2
  exit 1
fi

cd "$dest"
git init -q -b main
git add -A
git commit -q -m "Localkan: initial public release"
echo "Created $(pwd) with $(git ls-files | wc -l | tr -d ' ') files in one commit:"
git log --format='  %h %an <%ae> %s'
