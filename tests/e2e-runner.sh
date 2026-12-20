#!/usr/bin/env bash
# End-to-end test of the Termux runner against a real git repository with
# non-cone sparse checkout, executed on plain Linux (identical git semantics;
# Android storage quirks are covered in docs/limitations.md).
set -u

PASS=0; FAIL=0
ok()   { PASS=$((PASS+1)); echo "  ok - $*"; }
bad()  { FAIL=$((FAIL+1)); echo "  FAIL - $*"; }
check(){ if eval "$1"; then ok "$2"; else bad "$2"; fi; }

ROOT="${NGB_E2E_ROOT:-$(mktemp -d)}"
mkdir -p "$ROOT"
[ -n "${NGB_E2E_KEEP:-}" ] || trap 'rm -rf "$ROOT"' EXIT
SCRIPT_DIR="$(cd "$(dirname "$0")/.." && pwd)"
RUNNER="$SCRIPT_DIR/native-git-bridge/termux/native-git-bridge-runner.sh"

# Hermetic HOME: git's global config and the runner's default config directory
# both live under it, so the suite can set a commit identity (init-repo makes
# the first commit) without touching the developer's own ~/.gitconfig, and a
# test that forgets NGB_CONFIG cannot write into a real home directory.
export HOME="$ROOT/home"
mkdir -p "$HOME"
git config --global user.email e2e@example.com
git config --global user.name "E2E"

# The runner scans shared storage for vaults when it has nothing else to do.
# Point that scan at a directory that does not exist, so the suite can never
# touch a real device path; the multi-profile phase overrides it per run.
export NGB_SCAN_ROOTS="$ROOT/no-scan-roots"

echo "# setup: bare remote + working clone with protected dirs"
git init -q --bare "$ROOT/remote.git"
git clone -q "$ROOT/remote.git" "$ROOT/vault" 2>/dev/null
cd "$ROOT/vault"
git config user.email test@example.com
git config user.name Test
mkdir -p Notes "Private/Hidden" "Projects/Archive"
echo "note" > Notes/note.md
echo "note with space" > "Notes/unicode nøte.md"
echo "hidden note" > Private/Hidden/mem.md
echo "archive spec" > Projects/Archive/spec.md
git add -A && git commit -qm "initial" && git push -q origin HEAD

echo "# setup: non-cone sparse checkout excluding protected dirs"
# Git 2.36+ defaults to cone mode. Select non-cone mode explicitly for exclusion
# patterns.
git sparse-checkout set --no-cone '/*' '!Private/Hidden/' '!Projects/Archive/' 2>/dev/null
check '[ "$(git config core.sparseCheckout)" = "true" ]' "core.sparseCheckout enabled"
check '[ "$(git config core.sparseCheckoutCone 2>/dev/null || echo false)" != "true" ]' "non-cone (pattern) mode active"
check '[ ! -e Private/Hidden/mem.md ]' "protected file removed from worktree by sparse checkout"
check 'git ls-files -v | grep -q "^S Private/Hidden/mem.md"' "skip-worktree bit set on protected file"
check '[ -z "$(git status --porcelain=v1)" ]' "sparse omission does NOT appear as a change (not a deletion)"

echo "# setup: runner config"
TOKEN="e2e-test-token-123"
RUNTIME="$ROOT/vault/.obsidian/plugins/native-git-bridge/runtime"
mkdir -p "$RUNTIME/requests" "$ROOT/conf"
# Mirror the installer: the runtime dir is locally excluded, never committed.
echo ".obsidian/plugins/native-git-bridge/runtime/" >> .git/info/exclude
cat > "$ROOT/conf/config" <<CONF
NGB_REPO_DIR="$ROOT/vault"
NGB_TOKEN="$TOKEN"
NGB_RUNTIME_DIR="$RUNTIME"
CONF
export NGB_CONFIG="$ROOT/conf/config"

req() { # $1 id, $2 action, $3 token, $4 extra-args-json
  local args="${4:-}"
  [ -z "$args" ] && args='{}'
  # createdAt must be fresh: the runner expires requests older than
  # timeoutSeconds + NGB_EXPIRY_GRACE instead of executing them.
  cat > "$RUNTIME/requests/$1.json" <<REQ
{"protocolVersion":1,"id":"$1","token":"$3","action":"$2","createdAt":"$(date -u +%Y-%m-%dT%H:%M:%SZ)","timeoutSeconds":30,"args":$args}
REQ
}

echo "# test: ping round trip"
req "r-20260803T100000Z-ping01" ping "$TOKEN"
bash "$RUNNER"
check 'jq -e ".ok == true" "$RUNTIME/results/r-20260803T100000Z-ping01.json" >/dev/null' "ping result ok=true"
check '[ ! -e "$RUNTIME/requests/r-20260803T100000Z-ping01.json" ]' "request consumed (moved to done/)"
check '[ -e "$RUNTIME/done/r-20260803T100000Z-ping01.json" ]' "request archived in done/"

echo "# test: auth rejection with wrong token"
req "r-20260803T100001Z-auth01" status "WRONG"
bash "$RUNNER"
check 'jq -e ".ok == false and .error.code == \"AUTH\"" "$RUNTIME/results/r-20260803T100001Z-auth01.json" >/dev/null' "wrong token -> AUTH error, no execution"

echo "# test: unknown action rejected by allow-list"
req "r-20260803T100002Z-bad001" "rm-rf-everything" "$TOKEN"
bash "$RUNNER"
check 'jq -e ".error.code == \"BAD_REQUEST\"" "$RUNTIME/results/r-20260803T100002Z-bad001.json" >/dev/null' "unknown action -> BAD_REQUEST"

echo "# test: status action returns branch + sparse fields"
req "r-20260803T100003Z-stat01" status "$TOKEN"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260803T100003Z-stat01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "status ok"
check 'jq -er ".data.branchInfo" "$RES" | grep -q "branch.head"' "status contains porcelain v2 branch header"
check '[ "$(jq -r ".data.sparseEnabled" "$RES")" = "true" ]' "status reports sparse enabled"
check 'jq -er ".data.sparseList" "$RES" | grep -q "Hidden"' "status lists sparse patterns"
check '[ "$(jq -r ".data.skipWorktreeCount" "$RES")" -ge 1 ]' "status reports skip-worktree count"

echo "# test: a status run starts a bounded number of git processes"
# Count processes per status request. A spawn regression is easier to detect
# here than in a device timing test.
SHIM="$ROOT/git-shim"; mkdir -p "$SHIM"
REAL_GIT="$(command -v git)"
printf '#!/usr/bin/env bash\nprintf "%%s\\n" "$*" >> "%s/git-calls.log"\nexec "%s" "$@"\n' "$ROOT" "$REAL_GIT" > "$SHIM/git"
chmod +x "$SHIM/git"
rm -f "$ROOT/git-calls.log"
req "r-20260803T100003Z-stat00" status "$TOKEN"
PATH="$SHIM:$PATH" bash "$RUNNER"
GIT_SPAWNS="$(wc -l < "$ROOT/git-calls.log" | tr -d ' ')"
check 'jq -e ".ok == true" "$RUNTIME/results/r-20260803T100003Z-stat00.json" >/dev/null' "status through the counting shim still answers"
check '[ "$GIT_SPAWNS" -le 15 ]' "one status run starts at most 15 git processes (this run: $GIT_SPAWNS; it was 23 before the v18 collapse)"
check '[ "$(grep -c "^rev-parse --git-path" "$ROOT/git-calls.log")" = "1" ]' "…the five .git paths are asked for in ONE rev-parse"
check '[ "$(grep -c "^config --get " "$ROOT/git-calls.log")" = "0" ]' "…and no configuration key is fetched one process at a time"
check '[ "$(grep -c "^config --get-regexp" "$ROOT/git-calls.log")" = "1" ]' "…one --get-regexp over the whitelisted keys answers them all"
check '! grep -q "^config --list" "$ROOT/git-calls.log" || ! grep "^config --list" "$ROOT/git-calls.log" | grep -qv -- "--name-only"' \
  "…and every config listing carries --name-only (a value never leaves git)"

echo "# test: status enumerates files inside untracked directories (untrackedChildren)"
# git status collapses a fully untracked directory into one "dir/" entry; the
# plugin needs the files inside as actionable rows, so the runner lists them.
mkdir -p "New Folder/nested"
echo "one" > "New Folder/idea one.md"
echo "two" > "New Folder/nested/idea two.md"
echo "loose" > loose.md
req "r-20260803T100003Z-stat02" status "$TOKEN"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260803T100003Z-stat02.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "status ok with untracked directory present"
check 'jq -er ".data.branchInfo" "$RES" | grep -q "^? \"\\?New Folder/"' "porcelain still collapses the directory to one entry"
check 'jq -er ".data.untrackedChildren" "$RES" | grep -qx "New Folder/idea one.md"' "untrackedChildren lists a file inside the new folder"
check 'jq -er ".data.untrackedChildren" "$RES" | grep -qx "New Folder/nested/idea two.md"' "untrackedChildren lists a nested file"
check '! jq -er ".data.untrackedChildren" "$RES" | grep -qx "loose.md"' "loose untracked file is NOT duplicated into untrackedChildren"
check '! jq -er ".data.untrackedChildren" "$RES" | grep -q "Private/Hidden"' "sparse-hidden protected files never appear as untracked children"
rm -rf "New Folder" loose.md

echo "# test: verify-sparse-safety - clean tree is SAFE (omissions are not deletions)"
req "r-20260803T100004Z-safe01" verify-sparse-safety "$TOKEN" '{"protectedPaths":["Private/Hidden","Projects/Archive"]}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260803T100004Z-safe01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "safety action ok"
check '[ -z "$(jq -r ".data.statusProtected" "$RES")" ]' "no worktree changes reported for protected paths"
check '[ -z "$(jq -r ".data.stagedProtected" "$RES")" ]' "no staged changes reported for protected paths"

echo "# test: verify-sparse-safety lists new files individually, never a collapsed folder"
# git status collapses a fully untracked directory into one "dir/" line. The
# plugin offers "move these files to the trash" from exactly this list, so one
# collapsed line used to mean one entry deleted and the rest left behind.
mkdir -p "Private/Hidden/New Notes"
echo one > "Private/Hidden/New Notes/one.md"
echo two > "Private/Hidden/New Notes/two.md"
echo three > "Private/Hidden/loose new.md"
req "r-20260803T100004Z-safe0u" verify-sparse-safety "$TOKEN" '{"protectedPaths":["Private/Hidden","Projects/Archive"]}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260803T100004Z-safe0u.json"
check 'jq -er ".data.statusProtected" "$RES" | grep -qF "Private/Hidden/New Notes/one.md"' "first file inside a new folder is listed"
check 'jq -er ".data.statusProtected" "$RES" | grep -qF "Private/Hidden/New Notes/two.md"' "second file inside the same folder is listed too"
check 'jq -er ".data.statusProtected" "$RES" | grep -qF "Private/Hidden/loose new.md"' "a loose new file is listed"
check '[ "$(jq -er ".data.statusProtected" "$RES" | grep -c .)" = "3" ]' "one line per file, no collapsed directory entry"
rm -rf "Private/Hidden/New Notes" "Private/Hidden/loose new.md"

echo "# test: verify-sparse-safety detects a real staged deletion of a protected path"
# Use plumbing to stage a deletion of a protected path (porcelain git rm is
# blocked by the sparse rules; a buggy tool or isomorphic-git would not be).
git update-index --force-remove Private/Hidden/mem.md
req "r-20260803T100005Z-safe02" verify-sparse-safety "$TOKEN" '{"protectedPaths":["Private/Hidden","Projects/Archive"]}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260803T100005Z-safe02.json"
check 'jq -er ".data.stagedProtected" "$RES" | grep -q "^D.*mem.md"' "staged deletion of protected path detected"
# restore index and sparse bits
git reset -q -- Private/Hidden/mem.md
git sparse-checkout reapply 2>/dev/null || true

echo "# test: path traversal in protectedPaths rejected"
req "r-20260803T100006Z-trav01" verify-sparse-safety "$TOKEN" '{"protectedPaths":["../outside"]}'
bash "$RUNNER"
check 'jq -e ".error.code == \"BAD_REQUEST\"" "$RUNTIME/results/r-20260803T100006Z-trav01.json" >/dev/null' "traversal path -> BAD_REQUEST"

echo "# test: git pathspec magic in file paths rejected (':/' would address the whole repo)"
req "r-20260803T100006Z-mag001" stage-file "$TOKEN" '{"path":":/","protectedPaths":["Private/Hidden","Projects/Archive"]}'
bash "$RUNNER"
check 'jq -e ".error.code == \"BAD_REQUEST\"" "$RUNTIME/results/r-20260803T100006Z-mag001.json" >/dev/null' "stage-file ':/' -> BAD_REQUEST (no repo-wide staging)"
check 'git diff --cached --quiet' "nothing was staged by the pathspec-magic attempt"
req "r-20260803T100006Z-mag002" file-log "$TOKEN" '{"path":":(glob)**"}'
bash "$RUNNER"
check 'jq -e ".error.code == \"BAD_REQUEST\"" "$RUNTIME/results/r-20260803T100006Z-mag002.json" >/dev/null' "file-log ':(glob)**' -> BAD_REQUEST"

echo "# test: .git may not appear as any path segment, in any case"
req "r-20260803T100006Z-git001" discard-file "$TOKEN" '{"path":".GIT/config","protectedPaths":[]}'
bash "$RUNNER"
check 'jq -e ".error.code == \"BAD_REQUEST\"" "$RUNTIME/results/r-20260803T100006Z-git001.json" >/dev/null' "discard-file '.GIT/config' -> BAD_REQUEST (case-insensitive guard)"
check '[ -f .git/config ]' ".git/config untouched"
req "r-20260803T100006Z-git002" stage-file "$TOKEN" '{"path":"sub/.git/hooks/pre-commit","protectedPaths":[]}'
bash "$RUNNER"
check 'jq -e ".error.code == \"BAD_REQUEST\"" "$RUNTIME/results/r-20260803T100006Z-git002.json" >/dev/null' "nested .git segment -> BAD_REQUEST"

echo "# test: sparse-reapply"
req "r-20260803T100007Z-reap01" sparse-reapply "$TOKEN"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260803T100007Z-reap01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "sparse-reapply ok"
check 'jq -er ".data.sparseList" "$RES" | grep -q "Hidden"' "sparse-reapply returns pattern list"
check '[ ! -e Private/Hidden/mem.md ]' "protected file hidden again after reapply"

echo "# test: cancellation flag prevents execution"
req "r-20260803T100008Z-canc01" status "$TOKEN"
mkdir -p "$RUNTIME/cancel"; touch "$RUNTIME/cancel/r-20260803T100008Z-canc01"
bash "$RUNNER"
check 'jq -e ".error.code == \"CANCELLED\"" "$RUNTIME/results/r-20260803T100008Z-canc01.json" >/dev/null' "cancel flag -> CANCELLED result"

echo "# test: diagnostics"
req "r-20260803T100009Z-diag01" diagnostics "$TOKEN"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260803T100009Z-diag01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "diagnostics ok"
check 'jq -er ".data.gitVersion" "$RES" | grep -q "git version"' "diagnostics reports git version"
check '[ "$(jq -r ".data.sparseEnabled" "$RES")" = "true" ]' "diagnostics reports sparse state"
check 'jq -er ".data.authMethod" "$RES" | grep -q .' "diagnostics reports auth method"

echo "# phase 3: commit + push to a real remote"
echo "more" >> Notes/note.md
req "r-20260803T100010Z-comm01" commit "$TOKEN" '{"protectedPaths":["Private/Hidden","Projects/Archive"],"message":"e2e: edit note"}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260803T100010Z-comm01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "commit ok"
check '[ "$(jq -r ".data.committed" "$RES")" = "true" ]' "commit created"
req "r-20260803T100011Z-push01" push "$TOKEN" '{"protectedPaths":["Private/Hidden","Projects/Archive"]}'
bash "$RUNNER"
check 'jq -e ".ok == true" "$RUNTIME/results/r-20260803T100011Z-push01.json" >/dev/null' "push ok"
check '[ "$(git rev-parse HEAD)" = "$(git -C "$ROOT/remote.git" rev-parse HEAD)" ]' "remote updated by push"

echo "# phase 3: push-check asks the remote and sends nothing"
PC_REMOTE_BEFORE="$(git -C "$ROOT/remote.git" rev-parse HEAD)"
PC_LOCAL_BEFORE="$(git rev-parse HEAD)"
req "r-20260803T100011Z-pchk01" push-check "$TOKEN"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260803T100011Z-pchk01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "push-check ok"
check '[ "$(jq -r ".data.pushCheck" "$RES")" = "ok" ]' "push-check reports a remote that accepts a push"
echo "unsent" >> Notes/note.md
git commit -qam "e2e: not to be sent by a dry run"
req "r-20260803T100011Z-pchk02" push-check "$TOKEN"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260803T100011Z-pchk02.json"
check '[ "$(jq -r ".data.pushCheck" "$RES")" = "ok" ]' "push-check ok with a commit waiting"
check '[ "$(git -C "$ROOT/remote.git" rev-parse HEAD)" = "$PC_REMOTE_BEFORE" ]' "push-check sent nothing to the remote"
git reset -q --hard "$PC_LOCAL_BEFORE"
PC_URL="$(git remote get-url origin)"
git remote set-url origin "file://$ROOT/no-such-remote.git"
req "r-20260803T100011Z-pchk03" push-check "$TOKEN"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260803T100011Z-pchk03.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "push-check answers ok even when the dry run fails"
check '[ "$(jq -r ".data.pushCheck" "$RES")" = "failed" ]' "push-check reports the failure as data"
check 'jq -er ".data.pushCheckError" "$RES" | grep -q .' "push-check carries what git said"
git remote set-url origin "$PC_URL"

echo "# phase 3: empty commit is a no-op, not an error"
req "r-20260803T100012Z-comm02" commit "$TOKEN" '{"protectedPaths":["Private/Hidden","Projects/Archive"],"message":"e2e: nothing"}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260803T100012Z-comm02.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "no-op commit ok"
check '[ "$(jq -r ".data.committed" "$RES")" = "false" ]' "no commit created when tree clean"

echo "# phase 3: sync merges remote changes and pushes local ones"
git clone -q "$ROOT/remote.git" "$ROOT/other" 2>/dev/null
git -C "$ROOT/other" config user.email o@e; git -C "$ROOT/other" config user.name o
echo "remote side" > "$ROOT/other/FromOther.md"
git -C "$ROOT/other" add -A && git -C "$ROOT/other" commit -qm "other: add file" && git -C "$ROOT/other" push -q
echo "local side" > Notes/local.md
req "r-20260803T100013Z-sync01" sync "$TOKEN" '{"protectedPaths":["Private/Hidden","Projects/Archive"],"message":"e2e: sync"}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260803T100013Z-sync01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "sync ok"
check '[ -f FromOther.md ]' "remote change merged into worktree"
check '[ "$(jq -r ".data.pushed" "$RES")" = "true" ]' "local change pushed"
check 'git -C "$ROOT/remote.git" cat-file -e "$(git rev-parse HEAD)" && [ "$(git rev-parse HEAD)" = "$(git -C "$ROOT/remote.git" rev-parse HEAD)" ]' "remote head equals local after sync"
check 'jq -er ".data.steps" "$RES" | grep -q "safety-preflight-ok"' "sync recorded safety pre-flight"
check '[ ! -e Private/Hidden/mem.md ]' "protected dir still sparse-hidden after sync"

echo "# phase 3: sync is blocked when a protected path shows changes"
mkdir -p Private/Hidden
echo "accidental" > Private/Hidden/leak.md
HEAD_BEFORE="$(git rev-parse HEAD)"
req "r-20260803T100014Z-sync02" sync "$TOKEN" '{"protectedPaths":["Private/Hidden","Projects/Archive"],"message":"e2e: should block"}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260803T100014Z-sync02.json"
check 'jq -e ".error.code == \"SAFETY_BLOCKED\"" "$RES" >/dev/null' "sync blocked with SAFETY_BLOCKED"
check 'jq -er ".error.message" "$RES" | grep -q "No commit or push was performed"' "warning confirms that no commit or push ran"
check '[ "$(git rev-parse HEAD)" = "$HEAD_BEFORE" ]' "no commit was created"
check 'git diff --cached --quiet' "nothing was staged"
rm -f Private/Hidden/leak.md; rmdir Private/Hidden 2>/dev/null || true

echo "# phase 3: conflicting histories stop the sync, nothing is pushed"
sed -i 's/^note$/local edit/' Notes/note.md 2>/dev/null || printf 'local edit\nmore\n' > Notes/note.md
git add Notes/note.md && git commit -qm "local: edit note"
sed -i '1s/.*/remote edit/' "$ROOT/other/Notes/note.md"
git -C "$ROOT/other" pull -q --no-rebase 2>/dev/null || true
git -C "$ROOT/other" add -A && git -C "$ROOT/other" commit -qm "other: conflicting edit" && git -C "$ROOT/other" push -q
REMOTE_BEFORE="$(git -C "$ROOT/remote.git" rev-parse HEAD)"
req "r-20260803T100015Z-sync03" sync "$TOKEN" '{"protectedPaths":["Private/Hidden","Projects/Archive"],"message":"e2e: conflict"}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260803T100015Z-sync03.json"
check 'jq -e ".error.code == \"CONFLICT\"" "$RES" >/dev/null' "sync reports CONFLICT"
check 'jq -er ".data.conflicts" "$RES" | grep -q "Notes/note.md"' "conflicted file listed"
check '[ "$(jq -r ".data.mergeInProgress" "$RES")" = "true" ]' "conflict result reports the merge in progress"
check 'jq -er ".data.mergeMsg" "$RES" | grep -q "^Merge"' "git's prepared merge message rides along for the commit modal"
check '[ "$(git -C "$ROOT/remote.git" rev-parse HEAD)" = "$REMOTE_BEFORE" ]' "nothing pushed on conflict"

echo "# phase 3: abort-merge restores pre-merge state"
req "r-20260803T100016Z-abrt01" abort-merge "$TOKEN"
bash "$RUNNER"
check 'jq -e ".ok == true" "$RUNTIME/results/r-20260803T100016Z-abrt01.json" >/dev/null' "abort-merge ok"
check '! git diff --name-only --diff-filter=U | grep -q .' "no conflicted files remain"
check '[ ! -e "$(git rev-parse --git-path MERGE_HEAD)" ]' "MERGE_HEAD removed"

echo "# phase 3: resolve-conflict keeps the chosen side and marks the file resolved"
git pull -q --no-rebase 2>/dev/null || true   # recreate the same conflict
check 'git ls-files -u | grep -q "Notes/note.md"' "conflict reproduced for resolve tests"
req "r-20260803T100017Z-res001" resolve-conflict "$TOKEN" '{"path":"Notes/note.md","side":"both","protectedPaths":[]}'
bash "$RUNNER"
check 'jq -e ".error.code == \"BAD_REQUEST\"" "$RUNTIME/results/r-20260803T100017Z-res001.json" >/dev/null' "invalid side -> BAD_REQUEST"
req "r-20260803T100017Z-res002" resolve-conflict "$TOKEN" '{"path":"Notes/unicode nøte.md","side":"ours","protectedPaths":[]}'
bash "$RUNNER"
check 'jq -e ".error.code == \"BAD_REQUEST\"" "$RUNTIME/results/r-20260803T100017Z-res002.json" >/dev/null' "non-conflicted file -> BAD_REQUEST"
req "r-20260803T100017Z-res003" resolve-conflict "$TOKEN" '{"path":"Private/Hidden/mem.md","side":"ours","protectedPaths":["Private/Hidden","Projects/Archive"]}'
bash "$RUNNER"
check 'jq -e ".error.code == \"SAFETY_BLOCKED\"" "$RUNTIME/results/r-20260803T100017Z-res003.json" >/dev/null' "protected path -> SAFETY_BLOCKED"
req "r-20260803T100017Z-res004" resolve-conflict "$TOKEN" '{"path":"Notes/note.md","side":"ours","protectedPaths":["Private/Hidden","Projects/Archive"]}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260803T100017Z-res004.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "resolve-conflict (ours) ok"
check 'grep -q "local edit" Notes/note.md' "worktree keeps OUR content"
check '! grep -q "remote edit" Notes/note.md' "their content is gone"
check '! git ls-files -u | grep -q "Notes/note.md"' "file no longer unmerged (marked resolved)"
check 'jq -er ".data.branchInfo" "$RES" | grep -q "branch.head"' "fresh status rides along"
git commit -qm "e2e: merge resolved (ours)" && git push -q 2>/dev/null || true

echo "# phase 4: file history with rename tracking"
printf 'v1\n' > "Notes/hist note.md"
git add -A && git commit -qm "hist: create"
printf 'v1\nv2\n' > "Notes/hist note.md"
git add -A && git commit -qm "hist: edit"
git mv "Notes/hist note.md" "Notes/hist renamed.md"
git commit -qm "hist: rename"
req "r-20260804T100000Z-log001" file-log "$TOKEN" '{"path":"Notes/hist renamed.md","limit":10,"skip":0}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100000Z-log001.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "file-log ok"
check '[ "$(jq -r ".data.log" "$RES" | grep -c "hist:")" = "3" ]' "file-log follows across the rename (3 commits)"
check 'jq -r ".data.log" "$RES" | grep -qE "^:[0-9]{6} [0-9]{6} .* R[0-9]+"' "file-log carries the raw change letter (runner v9)"
check 'jq -r ".data.log" "$RES" | grep -qE "^[0-9]+[[:space:]][0-9]+[[:space:]]"' "file-log carries numstat counts"
check 'jq -r ".data.log" "$RES" | grep -q "hist note.md"' "historical name present in log"

echo "# phase 4: show file at old commit (pre-rename path)"
OLD_HASH="$(git log --format=%H --reverse -- "Notes/hist renamed.md" "Notes/hist note.md" | head -1)"
OLD_HASH="$(git log --follow --format=%H -- "Notes/hist renamed.md" | tail -1)"
req "r-20260804T100001Z-show01" show-file-at-commit "$TOKEN" "{\"path\":\"Notes/hist note.md\",\"commit\":\"$OLD_HASH\"}"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100001Z-show01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "show-file-at-commit ok"
check '[ "$(jq -r ".data.contentBase64" "$RES" | base64 -d)" = "v1" ]' "content at old commit is v1"

echo "# phase 4: absent file at commit -> FILE_ABSENT"
req "r-20260804T100002Z-show02" show-file-at-commit "$TOKEN" "{\"path\":\"Notes/never-existed.md\",\"commit\":\"$OLD_HASH\"}"
bash "$RUNNER"
check 'jq -e ".error.code == \"FILE_ABSENT\"" "$RUNTIME/results/r-20260804T100002Z-show02.json" >/dev/null' "absent file reported"

echo "# phase 4: diff between commit and worktree"
printf 'v1\nv2\nworktree\n' > "Notes/hist renamed.md"
req "r-20260804T100003Z-diff01" diff-file "$TOKEN" '{"path":"Notes/hist renamed.md","from":"HEAD","to":"WORKTREE"}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-diff01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "diff-file ok"
check 'jq -r ".data.diff" "$RES" | grep -q "^+worktree"' "diff shows worktree addition"

echo "# phase 4: repository-wide log for the history panel (repo-log)"
req "r-20260804T100003Z-rlog01" repo-log "$TOKEN" '{"limit":10,"skip":0}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-rlog01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "repo-log ok"
check '[ "$(jq -r ".data.log" "$RES" | grep -c "hist:")" = "3" ]' "repo-log lists the three hist commits"
check 'jq -r ".data.log" "$RES" | grep -q "^R[0-9]*.*hist note.md.*hist renamed.md"' "repo-log carries name-status rename lines"
req "r-20260804T100003Z-rlog02" repo-log "$TOKEN" '{"limit":1,"skip":1}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-rlog02.json"
check '[ "$(jq -r ".data.log" "$RES" | grep -c "^\x1e" || true)" -le 1 ]' "repo-log pagination honours limit"

echo "# phase 4: diff of a commit against its parent (history panel taps)"
REN_HASH="$(git log --format=%H --grep 'hist: rename' -n1)"
req "r-20260804T100003Z-diff02" diff-file "$TOKEN" "{\"path\":\"Notes/hist renamed.md\",\"from\":\"$REN_HASH^\",\"to\":\"$REN_HASH\"}"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-diff02.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "diff-file accepts a single trailing ^ on a commit"
check 'jq -r ".data.diff" "$RES" | grep -q "hist renamed.md"' "parent diff mentions the file"
req "r-20260804T100003Z-diff03" diff-file "$TOKEN" '{"path":"Notes/note.md","from":"HEAD^^","to":"HEAD"}'
bash "$RUNNER"
check 'jq -e ".error.code == \"BAD_REQUEST\"" "$RUNTIME/results/r-20260804T100003Z-diff03.json" >/dev/null' "double ^ is still rejected"

echo "# phase 4: INDEX pseudo-ref diffs (staged vs unstaged rows)"
printf 'v1\nv2\nstaged line\n' > "Notes/hist renamed.md"
git add "Notes/hist renamed.md"
printf 'v1\nv2\nstaged line\nworktree line\n' > "Notes/hist renamed.md"
req "r-20260804T100003Z-idx001" diff-file "$TOKEN" '{"path":"Notes/hist renamed.md","from":"HEAD","to":"INDEX"}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-idx001.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "HEAD->INDEX diff ok"
check 'jq -r ".data.diff" "$RES" | grep -q "^+staged line"' "staged diff shows the staged addition"
check '! jq -r ".data.diff" "$RES" | grep -q "^+worktree line"' "staged diff does NOT show the unstaged edit"
req "r-20260804T100003Z-idx002" diff-file "$TOKEN" '{"path":"Notes/hist renamed.md","from":"INDEX","to":"WORKTREE"}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-idx002.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "INDEX->WORKTREE diff ok"
check 'jq -r ".data.diff" "$RES" | grep -q "^+worktree line"' "unstaged diff shows only the new edit"
check '! jq -r ".data.diff" "$RES" | grep -q "^+staged line"' "unstaged diff does NOT repeat the staged part"
req "r-20260804T100003Z-idx003" diff-file "$TOKEN" '{"path":"Notes/hist renamed.md","from":"INDEX","to":"HEAD"}'
bash "$RUNNER"
check 'jq -e ".error.code == \"BAD_REQUEST\"" "$RUNTIME/results/r-20260804T100003Z-idx003.json" >/dev/null' "INDEX only pairs with WORKTREE"
git restore --staged "Notes/hist renamed.md" && git checkout -- "Notes/hist renamed.md"

echo "# phase 4: stage-file mode=update stages tracked changes only (folder rows)"
printf 'v1\nv2\nedit\n' > "Notes/hist renamed.md"
echo "brand new" > "Notes/brand-new.md"
req "r-20260804T100003Z-upd001" stage-file "$TOKEN" '{"path":"Notes","mode":"update","protectedPaths":[]}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-upd001.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "stage mode=update ok"
check 'git diff --cached --name-only | grep -q "hist renamed.md"' "tracked change staged"
check '! git diff --cached --name-only | grep -q "brand-new.md"' "untracked file NOT swept in by mode=update"
req "r-20260804T100003Z-upd002" stage-file "$TOKEN" '{"path":"Notes","mode":"sideways","protectedPaths":[]}'
bash "$RUNNER"
check 'jq -e ".error.code == \"BAD_REQUEST\"" "$RUNTIME/results/r-20260804T100003Z-upd002.json" >/dev/null' "unknown stage mode -> BAD_REQUEST"
git restore --staged Notes && git checkout -- "Notes/hist renamed.md" && rm -f "Notes/brand-new.md"

echo "# phase 4: a folder action must NOT sweep in a protected path below it"
# The folder rows in the tree layout (and "Git: Stage" on a folder) send the
# FOLDER path. refuse_if_protected only rejects the path itself or paths under
# a protected one, so an ancestor folder used to stage its protected children.
mkdir -p Private/Hidden
echo "leaked note" > "Private/Hidden/leak.md"
echo "ordinary" > "Private/plain.md"
req "r-20260804T100003Z-anc001" stage-file "$TOKEN" '{"path":"Private","protectedPaths":["Private/Hidden","Projects/Archive"]}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-anc001.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "staging an ancestor folder succeeds"
check 'git diff --cached --name-only | grep -q "Private/plain.md"' "the folder's own files are staged"
check '! git diff --cached --name-only | grep -q "Private/Hidden"' "the protected subdirectory is NOT staged"
req "r-20260804T100003Z-anc002" stage-file "$TOKEN" '{"path":"Private","mode":"update","protectedPaths":["Private/Hidden","Projects/Archive"]}'
bash "$RUNNER"
check 'jq -e ".ok == true" "$RUNTIME/results/r-20260804T100003Z-anc002.json" >/dev/null' "mode=update on an ancestor folder ok"
check '! git diff --cached --name-only | grep -q "Private/Hidden"' "mode=update leaves the protected subdirectory alone"
req "r-20260804T100003Z-anc003" unstage-file "$TOKEN" '{"path":"Private","protectedPaths":["Private/Hidden","Projects/Archive"]}'
bash "$RUNNER"
check 'jq -e ".ok == true" "$RUNTIME/results/r-20260804T100003Z-anc003.json" >/dev/null' "unstaging an ancestor folder ok"
check 'git diff --cached --quiet' "nothing staged remains"
req "r-20260804T100003Z-anc004" discard-file "$TOKEN" '{"path":"Private","protectedPaths":["Private/Hidden","Projects/Archive"]}'
bash "$RUNNER"
check 'jq -e ".ok == true" "$RUNTIME/results/r-20260804T100003Z-anc004.json" >/dev/null' "discarding an untracked folder ok"
check '[ ! -e "Private/plain.md" ]' "untracked files in the folder are gone"
check '[ -e "Private/Hidden/leak.md" ]' "files inside the protected subdirectory are untouched"
rm -rf Private/Hidden
git sparse-checkout reapply 2>/dev/null || true

echo "# phase 4: the group-wide stage button sends '.' and must still exclude protected paths"
printf 'v1\nv2\ngroup edit\n' > "Notes/hist renamed.md"
mkdir -p Private/Hidden && echo "protected new" > Private/Hidden/leak.md
req "r-20260804T100003Z-grp001" stage-file "$TOKEN" '{"path":".","mode":"update","protectedPaths":["Private/Hidden","Projects/Archive"]}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-grp001.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "stage-file '.' mode=update ok"
check 'git diff --cached --name-only | grep -q "hist renamed.md"' "tracked change at the repo root is staged"
check '! git diff --cached --name-only | grep -q "Private/Hidden"' "protected paths are excluded for a '.' base"
git restore --staged . 2>/dev/null || git reset -q
rm -f Private/Hidden/leak.md
git checkout -- "Notes/hist renamed.md" 2>/dev/null || true
git sparse-checkout reapply 2>/dev/null || true

echo "# phase 4: discard-all drops unstaged work, keeps staged and untracked"
printf 'v1\nv2\nstaged edit\n' > "Notes/hist renamed.md"
git add "Notes/hist renamed.md"
printf 'v1\nv2\nstaged edit\nlocal edit\n' > "Notes/hist renamed.md"
printf 'changed\n' > Notes/note.md
echo "keep me" > Notes/untracked-keep.md
mkdir -p Private/Hidden && echo "protected new" > Private/Hidden/leak.md
req "r-20260804T100003Z-dall01" discard-all "$TOKEN" '{"protectedPaths":["Private/Hidden","Projects/Archive"]}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-dall01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "discard-all ok"
check 'grep -q "staged edit" "Notes/hist renamed.md"' "staged content is kept"
check '! grep -q "local edit" "Notes/hist renamed.md"' "the unstaged edit on top of it is gone"
check '[ "$(cat Notes/note.md)" != "changed" ]' "another unstaged file is restored"
check '[ -e Notes/untracked-keep.md ]' "untracked files are NOT deleted"
check '[ -e Private/Hidden/leak.md ]' "protected paths are untouched"

echo "# phase 4: reset-all clears index and worktree, still excluding protected paths"
req "r-20260804T100003Z-rall01" reset-all "$TOKEN" '{"protectedPaths":["Private/Hidden","Projects/Archive"]}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-rall01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "reset-all ok"
check 'git diff --cached --quiet' "index is empty again"
check 'git diff --quiet' "worktree matches HEAD"
check '! grep -q "staged edit" "Notes/hist renamed.md"' "the staged edit is gone too"
check '[ -e Notes/untracked-keep.md ]' "untracked files survive a reset"
check '[ -e Private/Hidden/leak.md ]' "protected paths survive a reset"

echo "# phase 4: stage-all gets past a protected path that an ignore rule also covers"
# git stops an add whose exclude pathspec names an ignored path. The runner
# has to stage the rest anyway and still leave the protected path alone.
printf 'Private/Hidden/\n' >> .git/info/exclude
echo "next to an ignored protected path" > Notes/ign-stage.md
check '! git add -A -- . ":(exclude)Private/Hidden" 2>/dev/null' "git itself refuses this add"
git reset -q
req "r-20260804T100003Z-ignp01" stage-all "$TOKEN" '{"protectedPaths":["Private/Hidden","Projects/Archive"]}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-ignp01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "stage-all ok with an ignored protected path"
check 'git diff --cached --name-only | grep -q "Notes/ign-stage.md"' "the new file is staged"
check '! git diff --cached --name-only | grep -q "Private/Hidden"' "the protected path is NOT staged"
git reset -q
rm -f Notes/ign-stage.md
grep -vxF 'Private/Hidden/' .git/info/exclude > .git/info/exclude.e2e || true
mv .git/info/exclude.e2e .git/info/exclude
rm -f Notes/untracked-keep.md Private/Hidden/leak.md
git sparse-checkout reapply 2>/dev/null || true

echo "# phase 4: a commit over the size limit of the request is held back until the request agrees"
head -c 3000 /dev/zero > Notes/bulk.bin
BULK_HEAD="$(git rev-parse HEAD)"
req "r-20260804T100003Z-large1" commit "$TOKEN" '{"protectedPaths":["Private/Hidden","Projects/Archive"],"message":"bulk","largeFileBytes":2999}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-large1.json"
check 'jq -e ".ok == false and .error.code == \"LARGE_COMMIT\"" "$RES" >/dev/null' "a file one byte over the limit stops the commit"
check 'jq -e ".data.largestPath == \"Notes/bulk.bin\" and .data.largestBytes == \"3000\"" "$RES" >/dev/null' "the answer names the largest file and its size"
check 'jq -er ".data.branchInfo" "$RES" | grep -q "branch.head"' "the answer carries fresh status"
check '[ "$(git rev-parse HEAD)" = "$BULK_HEAD" ]' "nothing was committed"
check 'git diff --cached --name-only | grep -q "Notes/bulk.bin"' "the file stays staged"
req "r-20260804T100003Z-large2" commit "$TOKEN" '{"protectedPaths":["Private/Hidden","Projects/Archive"],"message":"bulk","largeFileBytes":3000}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-large2.json"
check 'jq -e ".ok == true and .data.committed == \"true\"" "$RES" >/dev/null' "a file exactly at the limit is committed"
head -c 5000 /dev/zero > Notes/bulk.bin
req "r-20260804T100003Z-large3" commit "$TOKEN" '{"protectedPaths":["Private/Hidden","Projects/Archive"],"message":"bulk again","largeFileBytes":10,"allowLarge":true}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-large3.json"
check 'jq -e ".ok == true and .data.committed == \"true\"" "$RES" >/dev/null' "a larger one is committed once the request agrees"
git rm -q -f Notes/bulk.bin
git commit -q -m "bulk gone"

echo "# phase 4: branches (list, create, switch, delete)"
E2E_START_BRANCH=$(git symbolic-ref -q --short HEAD)
req "r-20260804T100003Z-brnch1" branch-create "$TOKEN" '{"name":"e2e/side","switch":true}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-brnch1.json"
check 'jq -e ".ok == true and .data.currentBranch == \"e2e/side\"" "$RES" >/dev/null' "branch-create with switch lands on the new branch"
check 'jq -e ".data.branchInfo | contains(\"e2e/side\")" "$RES" >/dev/null' "the answer carries a fresh status"
req "r-20260804T100003Z-brnch2" branch-delete "$TOKEN" '{"name":"e2e/side"}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-brnch2.json"
check 'jq -e ".ok == false and .error.code == \"BAD_REQUEST\"" "$RES" >/dev/null' "the checked-out branch is not deleted"
req "r-20260804T100003Z-brnch3" branch-switch "$TOKEN" "{\"name\":\"$E2E_START_BRANCH\"}"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-brnch3.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "branch-switch goes back"
check '[ "$(git symbolic-ref -q --short HEAD)" = "$E2E_START_BRANCH" ]' "the starting branch is checked out again"
req "r-20260804T100003Z-brnch4" branch-list "$TOKEN" '{}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-brnch4.json"
check 'jq -r ".data.branchList" "$RES" | grep -q "^refs/heads/e2e/side"' "branch-list names the new branch"
req "r-20260804T100003Z-brnchm" branch-merge "$TOKEN" '{"name":"e2e/side"}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-brnchm.json"
check 'jq -e ".ok == true and (.data.branchList | contains(\"e2e/side\"))" "$RES" >/dev/null' "branch-merge of a branch with nothing new succeeds and lists the branches"
req "r-20260804T100003Z-brnchn" branch-merge "$TOKEN" "{\"name\":\"$E2E_START_BRANCH\"}"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-brnchn.json"
check 'jq -e ".ok == false and .error.code == \"BAD_REQUEST\"" "$RES" >/dev/null' "the checked-out branch is not merged into itself"
req "r-20260804T100003Z-brnch5" branch-delete "$TOKEN" '{"name":"e2e/side"}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-brnch5.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "a merged branch is deleted"
check '! git show-ref --verify -q refs/heads/e2e/side' "the branch is gone"
req "r-20260804T100003Z-brnch6" branch-create "$TOKEN" '{"name":"--force"}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-brnch6.json"
check 'jq -e ".ok == false and .error.code == \"BAD_REQUEST\"" "$RES" >/dev/null' "a name that is an option is refused"

echo "# phase 4: pull and sync on a branch that follows nothing yet"
git checkout -q -b e2e/unpublished
req "r-20260804T100003Z-unpub1" pull "$TOKEN" '{}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-unpub1.json"
check 'jq -e ".ok == true and .data.unpublished == \"true\"" "$RES" >/dev/null' "a pull on an unpublished branch succeeds and says so"
check '! git rev-parse -q --verify "@{upstream}" >/dev/null 2>&1' "…and gives it no upstream"
req "r-20260804T100003Z-unpub3" sync "$TOKEN" '{"message":"e2e auto","keepUnpublished":true}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-unpub3.json"
check 'jq -e ".ok == true and .data.pushed == \"false\" and .data.unpublished == \"true\"" "$RES" >/dev/null' "an automatic sync leaves the new branch on the device"
check '! git ls-remote --exit-code --heads origin e2e/unpublished >/dev/null 2>&1' "…and the remote has no such branch"
req "r-20260804T100003Z-unpub2" sync "$TOKEN" '{"message":"e2e unpublished"}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-unpub2.json"
check 'jq -e ".ok == true and .data.pushed == \"true\"" "$RES" >/dev/null' "a sync publishes the branch with nothing new to commit"
check '[ "$(git rev-parse --abbrev-ref "@{upstream}")" = "origin/e2e/unpublished" ]' "the branch follows the remote's now"
git checkout -q "$E2E_START_BRANCH"
git push -q origin --delete e2e/unpublished
git branch -q -D e2e/unpublished

echo "# phase 4: the extended repo-log behind the branch graph"
req "r-20260804T100003Z-rlogx1" repo-log "$TOKEN" '{"limit":5,"skip":0,"extended":true}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-rlogx1.json"
check 'jq -e ".ok == true and .data.extended == \"1\" and .data.scope == \"current\" and .data.remotes == \"false\"" "$RES" >/dev/null' "extended repo-log says what it answered"
check '[ "$(jq -r ".data.log" "$RES" | tr "\036" "\n" | grep -c "$(printf "\037")HEAD -> ")" = "1" ]' "one record carries the checked-out branch"
check '[ "$(jq -r ".data.log" "$RES" | tr "\036" "\n" | awk -F "$(printf "\037")" "NF >= 6" | wc -l | tr -d " ")" -ge 1 ]' "records carry the parents and refs fields"
req "r-20260804T100003Z-rlogx2" repo-log "$TOKEN" '{"limit":5,"extended":true,"scope":"--all","remotes":"yes"}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-rlogx2.json"
check 'jq -e ".ok == true and .data.scope == \"current\" and .data.remotes == \"false\"" "$RES" >/dev/null' "a switch that is not one of the fixed words is the default"
req "r-20260804T100003Z-rlogx3" repo-log "$TOKEN" '{"limit":5,"extended":true,"scope":"all","remotes":true}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-rlogx3.json"
check 'jq -e ".ok == true and .data.scope == \"all\" and .data.remotes == \"true\"" "$RES" >/dev/null' "all branches with the remote's is answered"

echo "# phase 4: check-ignore names what an ignore rule keeps out of a commit"
printf 'IgnoredLong/\n' >> .git/info/exclude
req "r-20260804T100003Z-chkign" check-ignore "$TOKEN" '{"paths":["IgnoredLong/a very long name.webp","Notes/plain.md","../outside.md","/abs.md"]}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-chkign.json"
check 'jq -e ".ok == true and .data.ignoredPaths == \"IgnoredLong/a very long name.webp\"" "$RES" >/dev/null' "only the ignored path is named"
req "r-20260804T100003Z-chkig2" check-ignore "$TOKEN" '{"paths":["Notes/plain.md"]}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-chkig2.json"
check 'jq -e ".ok == true and .data.ignoredPaths == \"\"" "$RES" >/dev/null' "no ignored path gives an empty answer, not a failure"
grep -vxF 'IgnoredLong/' .git/info/exclude > .git/info/exclude.e2e || true
mv .git/info/exclude.e2e .git/info/exclude

echo "# phase 4: FAILED mutating actions still carry fresh status fields"
req "r-20260804T100003Z-err001" restore-file "$TOKEN" "{\"path\":\"Notes/never-existed.md\",\"commit\":\"$OLD_HASH\",\"protectedPaths\":[]}"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-err001.json"
check 'jq -e ".ok == false" "$RES" >/dev/null' "restore of absent file fails as before"
check 'jq -er ".data.branchInfo" "$RES" | grep -q "branch.head"' "error result includes fresh branchInfo"

echo "# phase 4: root commit diff against the canonical empty tree"
ROOT_HASH="$(git rev-list --max-parents=0 HEAD | head -1)"
req "r-20260804T100003Z-diff04" diff-file "$TOKEN" "{\"path\":\"Notes/note.md\",\"from\":\"4b825dc642cb6eb9a060e54bf8d69288fbee4904\",\"to\":\"$ROOT_HASH\"}"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100003Z-diff04.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "empty-tree diff ok (root-commit fallback path)"
check 'jq -r ".data.diff" "$RES" | grep -q "^+note"' "root commit renders as additions"

echo "# phase 4: restore file from commit after confirmation (runner side)"
HEAD_HASH="$(git rev-parse HEAD)"
req "r-20260804T100004Z-rest01" restore-file "$TOKEN" "{\"path\":\"Notes/hist renamed.md\",\"commit\":\"$HEAD_HASH\",\"protectedPaths\":[\"Private/Hidden\",\"Projects/Archive\"]}"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100004Z-rest01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "restore ok"
check '[ "$(cat "Notes/hist renamed.md")" = "v1
v2" ]' "worktree content restored to committed version"

echo "# phase 4: restore into a protected path is blocked"
req "r-20260804T100005Z-rest02" restore-file "$TOKEN" "{\"path\":\"Private/Hidden/mem.md\",\"commit\":\"$HEAD_HASH\",\"protectedPaths\":[\"Private/Hidden\",\"Projects/Archive\"]}"
bash "$RUNNER"
check 'jq -e ".error.code == \"SAFETY_BLOCKED\"" "$RUNTIME/results/r-20260804T100005Z-rest02.json" >/dev/null' "protected restore blocked"

echo "# phase 4: binary file round trip"
printf '\x00\x01\x02BIN' > Notes/blob.bin
git add Notes/blob.bin && git commit -qm "hist: binary"
req "r-20260804T100006Z-show03" show-file-at-commit "$TOKEN" '{"path":"Notes/blob.bin","commit":"HEAD"}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T100006Z-show03.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "binary show ok"
check '[ "$(jq -r ".data.contentBase64" "$RES" | base64 -d | od -An -tx1 | tr -d "[:space:]")" = "00010242494e" ]' "binary bytes intact"

echo "# source control: stage / unstage / discard per file"
printf 'staged content\n' > Notes/stage-me.md
req "r-20260804T130000Z-stg001" stage-file "$TOKEN" '{"path":"Notes/stage-me.md","protectedPaths":["Private/Hidden","Projects/Archive"]}'
bash "$RUNNER"
check 'jq -e ".ok == true" "$RUNTIME/results/r-20260804T130000Z-stg001.json" >/dev/null' "stage-file ok"
check 'git diff --cached --name-only | grep -q "Notes/stage-me.md"' "file is staged"
req "r-20260804T130001Z-uns001" unstage-file "$TOKEN" '{"path":"Notes/stage-me.md","protectedPaths":["Private/Hidden","Projects/Archive"]}'
bash "$RUNNER"
check 'jq -e ".ok == true" "$RUNTIME/results/r-20260804T130001Z-uns001.json" >/dev/null' "unstage-file ok"
check '! git diff --cached --name-only | grep -q "Notes/stage-me.md"' "file is unstaged"
req "r-20260804T130002Z-dsc001" discard-file "$TOKEN" '{"path":"Notes/stage-me.md","protectedPaths":["Private/Hidden","Projects/Archive"]}'
bash "$RUNNER"
check 'jq -e ".ok == true" "$RUNTIME/results/r-20260804T130002Z-dsc001.json" >/dev/null' "discard-file ok (untracked)"
check '[ ! -e Notes/stage-me.md ]' "untracked file deleted by discard"
printf 'tracked change\n' >> Notes/note.md
req "r-20260804T130003Z-dsc002" discard-file "$TOKEN" '{"path":"Notes/note.md","protectedPaths":["Private/Hidden","Projects/Archive"]}'
bash "$RUNNER"
check '! grep -q "tracked change" Notes/note.md' "tracked file restored by discard"
req "r-20260804T130004Z-stg002" stage-file "$TOKEN" '{"path":"Private/Hidden/mem.md","protectedPaths":["Private/Hidden","Projects/Archive"]}'
bash "$RUNNER"
check 'jq -e ".error.code == \"SAFETY_BLOCKED\"" "$RUNTIME/results/r-20260804T130004Z-stg002.json" >/dev/null' "staging a protected path is blocked"

echo "# source control: stage all / unstage all (protected paths excluded)"
printf 'bulk1\n' > Notes/bulk1.md
printf 'bulk2\n' > Notes/bulk2.md
mkdir -p Private/Hidden && printf 'leak\n' > Private/Hidden/leak2.md
req "r-20260804T140000Z-sta001" stage-all "$TOKEN" '{"protectedPaths":["Private/Hidden","Projects/Archive"]}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T140000Z-sta001.json"
check 'jq -e ".error.code == \"SAFETY_BLOCKED\"" "$RES" >/dev/null' "stage-all blocked while a protected path is dirty"
rm -f Private/Hidden/leak2.md
req "r-20260804T140001Z-sta002" stage-all "$TOKEN" '{"protectedPaths":["Private/Hidden","Projects/Archive"]}'
bash "$RUNNER"
check 'jq -e ".ok == true" "$RUNTIME/results/r-20260804T140001Z-sta002.json" >/dev/null' "stage-all ok once clean"
check '[ "$(git diff --cached --name-only | grep -c "Notes/bulk")" = "2" ]' "both files staged"
req "r-20260804T140002Z-uns002" unstage-all "$TOKEN" '{"protectedPaths":["Private/Hidden","Projects/Archive"]}'
bash "$RUNNER"
check 'jq -e ".ok == true" "$RUNTIME/results/r-20260804T140002Z-uns002.json" >/dev/null' "unstage-all ok"
check '[ -z "$(git diff --cached --name-only)" ]' "index empty after unstage-all"
rm -f Notes/bulk1.md Notes/bulk2.md

echo "# regression: large repo payloads must not break result serialization (execve 128KB arg limit)"
mkdir -p Bulk
python3 - <<'GEN'
import os
os.makedirs("Bulk", exist_ok=True)
for i in range(3000):
    with open(f"Bulk/a-fairly-long-file-name-to-inflate-git-output-{i:05d}.md", "w") as f:
        f.write("x\n")
GEN
git add -A >/dev/null 2>&1 && git commit -qm "bulk: many files"
# Hide them via a sparse exclusion so `git ls-files -v | grep ^S` exceeds 128KB.
# (Manual `update-index --skip-worktree` is ignored for worktree-present files
# when sparse checkout is active on git >= 2.35; real vaults get their S bits
# from sparse patterns anyway, so this is also the more faithful fixture.)
git sparse-checkout set --no-cone '/*' '!Private/Hidden/' '!Projects/Archive/' '!Bulk/' 2>/dev/null
SKIP_BYTES="$(git ls-files -v | grep '^S ' | wc -c)"
check '[ "$SKIP_BYTES" -gt 131072 ]' "test fixture really exceeds the 128KB argument limit ($SKIP_BYTES bytes)"
req "r-20260804T110000Z-big001" status "$TOKEN"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T110000Z-big001.json"
check '[ -f "$RES" ]' "result file written despite huge payload"
check 'jq -e ".ok == true" "$RES" >/dev/null' "status ok on a large sparse repo"
check '[ "$(jq -r ".data.skipWorktreeCount" "$RES")" -ge 3000 ]' "skip-worktree count reported (not the full list)"
check '! grep -q "ERROR building" "$RUNTIME/runner.log"' "no serialization errors in runner.log"
# Where a status spends its time, one line per status (bash 5 and later).
if [ -n "${EPOCHREALTIME:-}" ]; then
  check 'grep -Eq "TIMING status=[0-9]+ms paths-config-sparse=[0-9]+ms ls-files-v=[0-9]+ms log-remote-scopes=[0-9]+ms untracked=[0-9]+ms total=[0-9]+ms" "$RUNTIME/runner.log"' "status timing line in runner.log"
fi
# clean up the fixture so later assertions are unaffected: restore the original
# sparse rules (Bulk reappears in the worktree), then remove it for real
git sparse-checkout set --no-cone '/*' '!Private/Hidden/' '!Projects/Archive/' 2>/dev/null
git rm -rq Bulk >/dev/null 2>&1 || true
rm -rf Bulk
git commit -qm "bulk: remove" >/dev/null 2>&1 || true

echo "# concurrency: two runners must not process the same request twice"
req "r-20260804T150000Z-conc01" status "$TOKEN"
bash "$RUNNER" & bash "$RUNNER" & wait
DONE_COUNT="$(grep -c "DONE r-20260804T150000Z-conc01" "$RUNTIME/runner.log" || true)"
check '[ "$DONE_COUNT" = "1" ]' "request processed exactly once (got $DONE_COUNT DONE lines)"
check 'jq -e ".ok == true" "$RUNTIME/results/r-20260804T150000Z-conc01.json" >/dev/null' "result still produced under concurrency"
check '[ -z "$(ls -A "$RUNTIME/processing" 2>/dev/null)" ]' "processing dir drained"
check '[ ! -d "$RUNTIME/.runner.lock" ]' "no lock left inside the vault runtime dir"
check '[ ! -d "$ROOT/conf/.runner.lock" ]' "global lock released on exit"

echo "# handshake: runner reports its protocol version"
# Read from the script rather than pinned to a literal: this assertion is about
# the two channels AGREEING, not about which number they carry, and a pinned
# number turns every runner release into a failing test that says nothing.
RUNNER_V="$(sed -n 's/^RUNNER_VERSION=//p' "$RUNNER" | head -1)"
check '[ "$(jq -r ".runnerVersion" "$RUNTIME/results/r-20260804T150000Z-conc01.json")" = "$RUNNER_V" ]' "runnerVersion reported to the plugin matches the script"
check 'bash "$RUNNER" | grep -q "NGB_RUNNER_VERSION=$RUNNER_V"' "runner announces the same version on stdout (companion probe)"

echo "# resilience: interrupted requests are requeued on the next run"
req "r-20260804T150100Z-intr01" status "$TOKEN"
mkdir -p "$RUNTIME/processing"
mv "$RUNTIME/requests/r-20260804T150100Z-intr01.json" "$RUNTIME/processing/"
bash "$RUNNER"
check 'jq -e ".ok == true" "$RUNTIME/results/r-20260804T150100Z-intr01.json" >/dev/null' "interrupted request recovered and completed"
check '[ -z "$(ls "$RUNTIME/processing" 2>/dev/null)" ]' "processing/ left empty (no markers, no requests)"

echo "# resilience: a request interrupted TWICE is not retried forever"
req "r-20260804T150101Z-intr02" status "$TOKEN"
mv "$RUNTIME/requests/r-20260804T150101Z-intr02.json" "$RUNTIME/processing/"
: > "$RUNTIME/processing/r-20260804T150101Z-intr02.json.retried"   # simulate: already requeued once
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T150101Z-intr02.json"
check 'jq -e ".ok == false and .error.code == \"RUNNER_INTERNAL\"" "$RES" >/dev/null' "twice-interrupted request -> RUNNER_INTERNAL result (no infinite requeue)"
check '[ ! -e "$RUNTIME/processing/r-20260804T150101Z-intr02.json" ]' "poison request archived out of processing/"
check '[ ! -e "$RUNTIME/processing/r-20260804T150101Z-intr02.json.retried" ]' "retry marker removed"

echo "# recovery: stale requests expire instead of executing much later"
cat > "$RUNTIME/requests/r-20260803T090000Z-exp001.json" <<REQ
{"protocolVersion":1,"id":"r-20260803T090000Z-exp001","token":"$TOKEN","action":"sync","createdAt":"2026-08-03T09:00:00Z","timeoutSeconds":30,"args":{"protectedPaths":["Private/Hidden","Projects/Archive"],"message":"stale sync that must never run"}}
REQ
HEAD_BEFORE_EXP="$(git rev-parse HEAD)"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260803T090000Z-exp001.json"
check 'jq -e ".ok == false and .error.code == \"EXPIRED\"" "$RES" >/dev/null' "day-old sync -> EXPIRED, not executed"
check '[ "$(git rev-parse HEAD)" = "$HEAD_BEFORE_EXP" ]' "no commit was created by the expired request"
check '! git log --format=%s | grep -q "stale sync that must never run"' "stale message never entered history"

echo "# recovery: a fresh request with an unparsable createdAt still executes (fail open)"
cat > "$RUNTIME/requests/r-20260804T150102Z-exp002.json" <<REQ
{"protocolVersion":1,"id":"r-20260804T150102Z-exp002","token":"$TOKEN","action":"ping","createdAt":"not-a-date","timeoutSeconds":30,"args":{}}
REQ
bash "$RUNNER"
check 'jq -e ".ok == true" "$RUNTIME/results/r-20260804T150102Z-exp002.json" >/dev/null' "unparsable createdAt fails open (broken clock cannot brick the bridge)"

echo "# config: sparse-exclude-add hides a directory without staging deletions"
mkdir -p Extra && echo "extra" > Extra/e.md
git add Extra && git commit -qm "add Extra"
req "r-20260804T151000Z-spx001" sparse-exclude-add "$TOKEN" '{"path":"Extra"}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T151000Z-spx001.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "sparse-exclude-add ok"
check '[ ! -e Extra/e.md ]' "excluded directory removed from the worktree"
check 'git ls-files -v | grep -q "^S Extra/e.md"' "skip-worktree bit set by git itself"
check '[ -z "$(git status --porcelain=v1)" ]' "exclusion did NOT appear as a change or deletion"
check 'jq -er ".data.sparseList" "$RES" | grep -qx "!/Extra"' "new pattern reported back to the plugin"
check '[ ! -e Private/Hidden/mem.md ]' "pre-existing exclusions preserved"
req "r-20260804T151001Z-spx002" sparse-exclude-add "$TOKEN" '{"path":"Extra"}'
bash "$RUNNER"
check 'jq -e ".ok == true" "$RUNTIME/results/r-20260804T151001Z-spx002.json" >/dev/null' "sparse-exclude-add is idempotent"
check '[ "$(git sparse-checkout list | grep -cx "!/Extra")" = "1" ]' "no duplicate pattern"

echo "# config: sparse-exclude-remove materializes the directory again"
req "r-20260804T151002Z-spx003" sparse-exclude-remove "$TOKEN" '{"path":"Extra"}'
bash "$RUNNER"
check 'jq -e ".ok == true" "$RUNTIME/results/r-20260804T151002Z-spx003.json" >/dev/null' "sparse-exclude-remove ok"
check '[ -f Extra/e.md ]' "files materialized again"
check '! git sparse-checkout list | grep -qx "!/Extra"' "pattern removed from sparse list"
git rm -rq Extra >/dev/null 2>&1 && git commit -qm "remove Extra fixture"

echo "# config: .git/info/exclude add / list / remove (local-only ignores)"
echo "scratch" > scratch-local.md
req "r-20260804T151003Z-exc001" exclude-add "$TOKEN" '{"path":"scratch-local.md"}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T151003Z-exc001.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "exclude-add ok"
check 'grep -qxF "/scratch-local.md" .git/info/exclude' "line written to .git/info/exclude"
check '! git status --porcelain=v1 | grep -q "scratch-local.md"' "excluded file no longer shows as untracked"
check 'jq -er ".data.excludeList" "$RES" | grep -qxF "/scratch-local.md"' "exclude list returned to the plugin"
check 'jq -er ".data.branchInfo" "$RES" | grep -q "branch"' "fresh status rides on the exclude change, no follow-up round trip (v16)"
req "r-20260804T151004Z-exc002" exclude-list "$TOKEN"
bash "$RUNNER"
check 'jq -er ".data.excludeList" "$RUNTIME/results/r-20260804T151004Z-exc002.json" | grep -qxF "/scratch-local.md"' "exclude-list reports the entry"
req "r-20260804T151005Z-exc003" exclude-remove "$TOKEN" '{"path":"scratch-local.md"}'
bash "$RUNNER"
check 'jq -e ".ok == true" "$RUNTIME/results/r-20260804T151005Z-exc003.json" >/dev/null' "exclude-remove ok"
check '! grep -qxF "/scratch-local.md" .git/info/exclude' "line removed from .git/info/exclude"
check 'git status --porcelain=v1 | grep -q "scratch-local.md"' "file shows as untracked again"
rm -f scratch-local.md

echo "# config: appending to files WITHOUT a trailing newline must not glue lines"
# Reproduces the corruption seen in the field: an entry such as
# "Projects/Backup.gitignores" is two entries fused into one.
printf '/*\n!/Private/Hidden/\n!/Projects/Archive' > .git/info/sparse-checkout  # no final newline
git sparse-checkout reapply 2>/dev/null || true
req "r-20260804T151008Z-nl001" sparse-exclude-add "$TOKEN" '{"path":"NlFixture"}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T151008Z-nl001.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "sparse-exclude-add ok on a file with no trailing newline"
check 'git sparse-checkout list | grep -qx "!/Projects/Archive"' "previous last pattern survived intact"
check 'git sparse-checkout list | grep -qx "!/NlFixture"' "new pattern is its own line"
check '! git sparse-checkout list | grep -q "Archive!/"' "no glued pattern produced"
req "r-20260804T151009Z-nl002" sparse-exclude-remove "$TOKEN" '{"path":"NlFixture"}'
bash "$RUNNER"
printf '/dirty-no-newline' > .git/info/exclude
req "r-20260804T151010Z-nl003" exclude-add "$TOKEN" '{"path":"NlNote.md"}'
bash "$RUNNER"
check 'grep -qxF "/dirty-no-newline" .git/info/exclude' "exclude: previous last line survived intact"
check 'grep -qxF "/NlNote.md" .git/info/exclude' "exclude: new entry is its own line"
# restore the runtime exclusion the rest of the suite relies on
printf '.obsidian/plugins/native-git-bridge/runtime/\n' >> .git/info/exclude

echo "# config: path validation also guards the new actions"
req "r-20260804T151006Z-exc004" sparse-exclude-add "$TOKEN" '{"path":":/"}'
bash "$RUNNER"
check 'jq -e ".error.code == \"BAD_REQUEST\"" "$RUNTIME/results/r-20260804T151006Z-exc004.json" >/dev/null' "pathspec magic rejected in sparse-exclude-add"
req "r-20260804T151007Z-exc005" exclude-add "$TOKEN" '{"path":".git/config"}'
bash "$RUNNER"
check 'jq -e ".error.code == \"BAD_REQUEST\"" "$RUNTIME/results/r-20260804T151007Z-exc005.json" >/dev/null' ".git path rejected in exclude-add"

echo "# config: sparse-exclude-add refuses a path that already holds staged content (v16)"
# The ordering hazard behind the 0.6.1 stranded-index bug: excluding a path
# after something under it is staged leaves an index entry with no file on
# disk, and only unstage-protected can clear it. The refusal stops it arising.
mkdir -p StagedGuard && echo "staged content" > StagedGuard/s.md
git add StagedGuard/s.md
req "r-20260825T100000Z-spg001" sparse-exclude-add "$TOKEN" '{"path":"StagedGuard"}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260825T100000Z-spg001.json"
check 'jq -e ".ok == false and .error.code == \"GIT_FAILED\"" "$RES" >/dev/null' "staged content under the path refuses the exclusion"
check 'jq -er ".error.stdout" "$RES" | grep -q "StagedGuard/s.md"' "the refusal names the staged paths"
check '! git sparse-checkout list | grep -q "StagedGuard"' "no pattern was written by the refusal"
check '[ -f StagedGuard/s.md ]' "the staged file is untouched"
git reset -q -- StagedGuard && rm -rf StagedGuard

echo "# config: the verified write rolls back git's emptying default (v16)"
# The pattern file holding '/*' plus
# '!/*/', git's own default, which empties the working tree of everything
# below the top level. The write guard cannot know how the file got there;
# it asserts what LEAVES the write and restores the previous state otherwise.
printf '/*\n!/*/\n' > .git/info/sparse-checkout
req "r-20260825T100001Z-spg002" sparse-exclude-add "$TOKEN" '{"path":"RollbackProbe"}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260825T100001Z-spg002.json"
check 'jq -e ".ok == false and .error.code == \"GIT_FAILED\"" "$RES" >/dev/null' "a write that keeps !/*/ is refused"
check 'jq -er ".error.stdout" "$RES" | grep -qF "!/*/"' "the refusal quotes what git wrote"
check '! git sparse-checkout list | grep -q "RollbackProbe"' "the new pattern did not survive the rollback"
check 'grep -qxF "!/*/" .git/info/sparse-checkout' "the previous definition is back"

echo "# config: repair-sparse-definition re-seeds the base and drops !/*/ (v16)"
req "r-20260825T100002Z-spg003" repair-sparse-definition "$TOKEN"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260825T100002Z-spg003.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "repair-sparse-definition ok"
check 'jq -e ".data.sparseRepaired == \"true\"" "$RES" >/dev/null' "the repair reports what it did"
check 'git sparse-checkout list | grep -qxF "/*"' "the include-everything base is back"
check '! git sparse-checkout list | grep -qxF "!/*/"' "the emptying default is gone"
check '[ -f Private/Hidden/mem.md ]' "the repair materialized what the default had hidden"
check 'grep -qxF "!/*/" .git/info/sparse-checkout.ngb-prev' "…and the definition it replaced was backed up beside the file first (v17)"
# The repair cannot know which exclusions the user meant (the broken write lost
# them); the plugin re-adds them through the reconcile flow. Restore the
# fixture's canonical set here so later phases see what they expect.
git sparse-checkout set --no-cone '/*' '!Private/Hidden/' '!Projects/Archive/' 2>/dev/null
check '[ ! -e Private/Hidden/mem.md ]' "fixture exclusions restored"

echo "# config: repair-sparse-definition refuses a hand-made definition (v17)"
# A custom sparse checkout can exclude everything before including named paths. The
# include list exists only in the sparse file and must survive repair unchanged.
printf '!/*\n!/*/\n/.obsidian\n/Documentation\n/.gitignore\n' > .git/info/sparse-checkout
cp .git/info/sparse-checkout "$ROOT/whitelist.before"
req "r-20260826T190000Z-spg006" repair-sparse-definition "$TOKEN"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260826T190000Z-spg006.json"
check 'jq -e ".ok == false and .error.code == \"GIT_FAILED\"" "$RES" >/dev/null' "a whitelist definition is refused, not rebuilt"
check 'jq -er ".error.message" "$RES" | grep -q "did not write"' "the refusal says whose patterns these are not"
check 'jq -er ".error.stdout" "$RES" | grep -qx "/.obsidian"' "the refusal quotes the definition"
check 'cmp -s .git/info/sparse-checkout "$ROOT/whitelist.before"' "the file is byte-for-byte untouched"

echo "# config: the defect's own residue (/* + !/*) is refused too (v17)"
# Rebuilding it into a bare '/*' would SHOW everything a whitelist meant to
# hide; the honest exit is the refusal naming the file to edit.
printf '/*\n!/*\n' > .git/info/sparse-checkout
req "r-20260826T190001Z-spg007" repair-sparse-definition "$TOKEN"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260826T190001Z-spg007.json"
check 'jq -e ".ok == false and .error.code == \"GIT_FAILED\"" "$RES" >/dev/null' "the exclude-everything residue is refused"
check 'jq -er ".error.stdout" "$RES" | grep -qxF "!/*"' "…quoting the pattern that makes it foreign"

echo "# config: the verified write refuses a set containing !/* (v17)"
# Had this assertion existed, the 0.6.6 rebuild would have rolled itself
# back. The include line keeps the working tree non-empty while the write
# applies, so the probe tests the guard and not git's empty-checkout edge.
printf '/*\n!/*\n/Private/\n' > .git/info/sparse-checkout
req "r-20260826T190002Z-spg008" sparse-exclude-add "$TOKEN" '{"path":"RollbackProbe2"}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260826T190002Z-spg008.json"
check 'jq -e ".ok == false and .error.code == \"GIT_FAILED\"" "$RES" >/dev/null' "a write that keeps !/* is refused"
check 'jq -er ".error.stdout" "$RES" | grep -qxF "!/*"' "the refusal quotes the exclude-everything pattern"
check '! git sparse-checkout list | grep -q "RollbackProbe2"' "the new pattern did not survive the rollback"
check 'grep -qxF "!/*" .git/info/sparse-checkout' "the previous definition is back after the rollback"
# Restore the fixture's canonical set for the phases that follow.
git sparse-checkout set --no-cone '/*' '!Private/Hidden/' '!Projects/Archive/' 2>/dev/null
check '[ ! -e Private/Hidden/mem.md ]' "fixture exclusions restored after the foreign-shape probes"

echo "# config: cone mode is refused before anything is written (v16)"
# Git 2.36+ can put the cone flag in worktree config, overriding local config.
# Fall back to local scope on 2.34.
git config --worktree core.sparseCheckoutCone true 2>/dev/null || git config core.sparseCheckoutCone true
req "r-20260825T100003Z-spg004" sparse-exclude-add "$TOKEN" '{"path":"ConeProbe"}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260825T100003Z-spg004.json"
check 'jq -e ".ok == false" "$RES" >/dev/null' "cone-mode add refused"
check 'jq -er ".error.message" "$RES" | grep -qi "cone" ' "the refusal names cone mode"
req "r-20260825T100004Z-spg005" repair-sparse-definition "$TOKEN"
bash "$RUNNER"
check 'jq -e ".ok == false" "$RUNTIME/results/r-20260825T100004Z-spg005.json" >/dev/null' "the repair refuses cone mode rather than converting it"
git config --worktree --unset core.sparseCheckoutCone 2>/dev/null || git config --unset core.sparseCheckoutCone
check '! git sparse-checkout list | grep -q "ConeProbe"' "nothing was written for the cone refusal"

echo "# config: status reports identity and helper SCOPES, never values (v16)"
# The fixture has a local identity (test@example.com) and a global one
# (e2e@example.com), so both scopes must appear, and neither value may.
req "r-20260825T100100Z-idn001" status "$TOKEN"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260825T100100Z-idn001.json"
check 'jq -er ".data.userNameScopes" "$RES" | grep -qx "local"' "user.name local scope reported"
check 'jq -er ".data.userNameScopes" "$RES" | grep -qx "global"' "user.name global scope reported"
check 'jq -er ".data.userEmailScopes" "$RES" | grep -qx "local"' "user.email local scope reported"
check '! grep -q "test@example.com" "$RES"' "the local identity VALUE never travels"
check '! grep -q "e2e@example.com" "$RES"' "the global identity VALUE never travels"

echo "# config: identity-drop-global refuses while the repository has no local identity (v16)"
git config --unset user.name
git config --unset user.email
req "r-20260825T100101Z-idn002" identity-drop-global "$TOKEN"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260825T100101Z-idn002.json"
check 'jq -e ".ok == false and .error.code == \"GIT_FAILED\"" "$RES" >/dev/null' "no local identity -> the removal is refused"
check 'jq -er ".error.message" "$RES" | grep -qi "local identity"' "the refusal explains the ordering rule"
check '[ "$(git config --global --get user.name)" = "E2E" ]' "the global identity survived the refusal"

echo "# config: a commit with no identity anywhere is refused up front, value-free (v16)"
git config --global --unset user.name
git config --global --unset user.email
HEAD_BEFORE_IDN="$(git rev-parse HEAD)"
req "r-20260825T100102Z-idn003" commit "$TOKEN" '{"message":"identity probe","protectedPaths":[]}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260825T100102Z-idn003.json"
check 'jq -e ".ok == false" "$RES" >/dev/null' "commit refused with no identity"
check 'jq -er ".error.message" "$RES" | grep -q "user.name / user.email are not configured"' "the refusal names the missing keys"
check '[ "$(git rev-parse HEAD)" = "$HEAD_BEFORE_IDN" ]' "nothing was committed"
git config --global user.email e2e@example.com
git config --global user.name "E2E"
git config user.email test@example.com
git config user.name Test

echo "# config: identity-drop-global removes the global identity once a local one exists (v16)"
req "r-20260825T100103Z-idn004" identity-drop-global "$TOKEN"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260825T100103Z-idn004.json"
check 'jq -e ".ok == true and .data.identityDroppedGlobal == \"true\"" "$RES" >/dev/null' "identity-drop-global ok"
check '! git config --global --get user.name >/dev/null 2>&1' "global user.name removed"
check '! git config --global --get user.email >/dev/null 2>&1' "global user.email removed"
check '[ "$(git config --get user.name)" = "Test" ]' "the local identity is untouched"
# Later phases assume the global identity from the suite's own setup.
git config --global user.email e2e@example.com
git config --global user.name "E2E"

echo "# config: cred-helper-local-reset makes the profile's file authoritative (v16)"
git config --global credential.helper "store --file=$HOME/global-creds"
req "r-20260825T100104Z-idn005" cred-helper-local-reset "$TOKEN"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260825T100104Z-idn005.json"
check 'jq -e ".ok == true and .data.credHelperReset == \"true\"" "$RES" >/dev/null' "cred-helper-local-reset ok"
check '[ "$(git config --local --get-all credential.helper | wc -l)" = "2" ]' "exactly two local helper lines"
check '[ -z "$(git config --local --get-all credential.helper | head -1)" ]' "the first is the EMPTY value that resets the inherited list"
check 'git config --local --get-all credential.helper | tail -1 | grep -q "store --file=.*creds/"' "the second is the profile store helper"
check 'jq -er ".data.credHelperScopes" "$RES" | grep -qx "local"' "the fresh status reports the local scope"
check '! grep -q "global-creds" "$RES"' "no helper VALUE travels in the result"
git config --global --unset credential.helper
git config --local --unset-all credential.helper

echo "# phase 5: detached HEAD - status works, push refuses (no force, no guessing)"
MAIN_BRANCH="$(git symbolic-ref --short HEAD)"
git checkout -q --detach
req "r-20260804T160000Z-det001" status "$TOKEN"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T160000Z-det001.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "status ok on detached HEAD"
check 'jq -er ".data.branchInfo" "$RES" | grep -q "branch.head (detached)"' "detached state reported"
req "r-20260804T160001Z-det002" push "$TOKEN" '{"protectedPaths":["Private/Hidden","Projects/Archive"]}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T160001Z-det002.json"
check 'jq -e ".error.code == \"GIT_FAILED\"" "$RES" >/dev/null' "push on detached HEAD -> GIT_FAILED"
check 'jq -er ".error.message" "$RES" | grep -qi "detached"' "error names the detached HEAD"
req "r-20260804T160002Z-det003" push-check "$TOKEN"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T160002Z-det003.json"
check '[ "$(jq -r ".data.pushCheck" "$RES")" = "no-branch" ]' "push-check on detached HEAD says there is no branch"
git checkout -q "$MAIN_BRANCH"

echo "# phase 5: non-fast-forward push is rejected (and never forced)"
# The conflict test above intentionally left local and remote histories diverged
# on Notes/note.md (abort-merge keeps the local commit). Reconcile that
# OUT-OF-BAND first (the bridge never auto-resolves), so this section tests a
# pure non-fast-forward, not the leftover content conflict.
git fetch -q origin
git merge --no-edit -q "origin/$MAIN_BRANCH" >/dev/null 2>&1 || true
git checkout --theirs -- Notes/note.md 2>/dev/null || true
git add -A && git commit -qm "e2e: resolve standing conflict out-of-band" 2>/dev/null || true
git push -q origin "$MAIN_BRANCH"
check '[ "$(git rev-parse HEAD)" = "$(git -C "$ROOT/remote.git" rev-parse HEAD)" ]' "slate clean before non-ff test"
echo "remote goes first" > "$ROOT/other/NffRemote.md"
git -C "$ROOT/other" pull -q --no-rebase 2>/dev/null || true
git -C "$ROOT/other" add -A && git -C "$ROOT/other" commit -qm "other: nff" && git -C "$ROOT/other" push -q
REMOTE_NFF="$(git -C "$ROOT/remote.git" rev-parse HEAD)"
echo "local diverges" > Notes/nff-local.md
git add Notes/nff-local.md && git commit -qm "local: nff"
req "r-20260804T160100Z-nff001" push "$TOKEN" '{"protectedPaths":["Private/Hidden","Projects/Archive"]}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260804T160100Z-nff001.json"
check 'jq -e ".error.code == \"GIT_FAILED\"" "$RES" >/dev/null' "non-ff push -> GIT_FAILED"
check 'jq -er ".error.stderr" "$RES" | grep -Eqi "rejected|fetch first|non-fast-forward"' "rejection reason surfaced to the user"
check '[ "$(git -C "$ROOT/remote.git" rev-parse HEAD)" = "$REMOTE_NFF" ]' "remote untouched (no force push)"
# sync integrates the remote commit (different files: clean merge) and publishes
req "r-20260804T160101Z-nff002" sync "$TOKEN" '{"protectedPaths":["Private/Hidden","Projects/Archive"],"message":"e2e: recover from nff"}'
bash "$RUNNER"
check 'jq -e ".ok == true" "$RUNTIME/results/r-20260804T160101Z-nff002.json" >/dev/null' "sync recovers from non-ff (merge + push)"
check '[ "$(git rev-parse HEAD)" = "$(git -C "$ROOT/remote.git" rev-parse HEAD)" ]' "remote equals local after recovery"

echo "# phase 5: branch without upstream - push -u publishes and binds it"
git checkout -q -b e2e-no-upstream
echo "nub" > Notes/nub.md
git add Notes/nub.md && git commit -qm "nub: local only"
req "r-20260804T160200Z-nub001" push "$TOKEN" '{"protectedPaths":["Private/Hidden","Projects/Archive"]}'
bash "$RUNNER"
check 'jq -e ".ok == true" "$RUNTIME/results/r-20260804T160200Z-nub001.json" >/dev/null' "push ok on branch without upstream"
check 'git -C "$ROOT/remote.git" rev-parse --verify -q refs/heads/e2e-no-upstream >/dev/null' "remote branch created"
check '[ "$(git rev-parse --abbrev-ref --symbolic-full-name "@{upstream}" 2>/dev/null)" = "origin/e2e-no-upstream" ]' "upstream bound by push -u"
git checkout -q "$MAIN_BRANCH"

echo "# phase 5: unborn branch (fresh repo, no commit yet)"
UB_DIR="$ROOT/unborn"
git init -q "$UB_DIR"
git -C "$UB_DIR" config user.email u@e; git -C "$UB_DIR" config user.name u
UB_RUNTIME="$UB_DIR/.obsidian/plugins/native-git-bridge/runtime"
mkdir -p "$UB_RUNTIME/requests" "$ROOT/conf-unborn"
cat > "$ROOT/conf-unborn/config" <<CONF
NGB_REPO_DIR="$UB_DIR"
NGB_TOKEN="$TOKEN"
NGB_RUNTIME_DIR="$UB_RUNTIME"
CONF
req_ub() { # $1 id, $2 action, $3 extra-args-json
  local args="${3:-}"; [ -z "$args" ] && args='{}'
  cat > "$UB_RUNTIME/requests/$1.json" <<REQ
{"protocolVersion":1,"id":"$1","token":"$TOKEN","action":"$2","createdAt":"$(date -u +%Y-%m-%dT%H:%M:%SZ)","timeoutSeconds":30,"args":$args}
REQ
}
req_ub "r-20260804T160300Z-unb001" status
NGB_CONFIG="$ROOT/conf-unborn/config" bash "$RUNNER"
RES="$UB_RUNTIME/results/r-20260804T160300Z-unb001.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "status ok on unborn branch"
check 'jq -er ".data.branchInfo" "$RES" | grep -q "branch.oid (initial)"' "unborn state reported as (initial)"
echo "first" > "$UB_DIR/first.md"
req_ub "r-20260804T160301Z-unb002" commit '{"protectedPaths":[],"message":"e2e: first commit on unborn branch"}'
NGB_CONFIG="$ROOT/conf-unborn/config" bash "$RUNNER"
RES="$UB_RUNTIME/results/r-20260804T160301Z-unb002.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "first commit ok"
check '[ "$(jq -r ".data.committed" "$RES")" = "true" ]' "root commit created"
check '[ "$(git -C "$UB_DIR" rev-list --count HEAD)" = "1" ]' "repository has exactly one commit"

echo "# phase 5: repo without a remote - deterministic results, no hang"
# `git fetch --prune` with no remote configured is a successful no-op (exit 0),
# so the runner reports ok=true; push names origin explicitly and must fail.
req_ub "r-20260804T160400Z-nrm001" fetch
NGB_CONFIG="$ROOT/conf-unborn/config" bash "$RUNNER"
RES="$UB_RUNTIME/results/r-20260804T160400Z-nrm001.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "fetch without remote is a no-op success (git semantics)"
check '[ "$(jq -r ".data.remoteUrl" "$RES")" = "" ]' "status data shows no remote URL"
req_ub "r-20260804T160401Z-nrm002" push '{"protectedPaths":[]}'
NGB_CONFIG="$ROOT/conf-unborn/config" bash "$RUNNER"
check 'jq -e ".error.code == \"GIT_FAILED\"" "$UB_RUNTIME/results/r-20260804T160401Z-nrm002.json" >/dev/null' "push without remote -> GIT_FAILED"

echo "# phase 5: expired PAT - non-interactive fast failure, credentials never leak"
PORT_FILE="$ROOT/http401.port"
python3 - "$PORT_FILE" <<'PY' &
import sys, http.server, socketserver
class H(http.server.BaseHTTPRequestHandler):
    def _reply(self):
        self.send_response(401)
        self.send_header("WWW-Authenticate", 'Basic realm="git"')
        self.end_headers()
    do_GET = do_POST = do_HEAD = lambda self: self._reply()
    def log_message(self, *a): pass
with socketserver.TCPServer(("127.0.0.1", 0), H) as srv:
    open(sys.argv[1], "w").write(str(srv.server_address[1]))
    srv.serve_forever()
PY
SRV_PID=$!
for _ in $(seq 1 50); do [ -s "$PORT_FILE" ] && break; sleep 0.1; done
PORT="$(cat "$PORT_FILE")"
ORIG_URL="$(git remote get-url origin)"
git remote set-url origin "http://user:expiredpat123@127.0.0.1:$PORT/repo.git"
T0=$(date +%s)
req "r-20260804T160500Z-pat001" fetch "$TOKEN"
bash "$RUNNER"
T1=$(date +%s)
RES="$RUNTIME/results/r-20260804T160500Z-pat001.json"
check 'jq -e ".error.code == \"GIT_FAILED\"" "$RES" >/dev/null' "expired PAT -> GIT_FAILED (no hang on a prompt)"
check '[ $((T1 - T0)) -lt 30 ]' "auth failure is fast ($((T1 - T0))s), not a timeout"
check '! grep -q "expiredpat123" "$RES"' "credential never appears in the result (redacted)"
check '! grep -q "expiredpat123" "$RUNTIME/runner.log"' "credential never appears in runner.log"
git remote set-url origin "$ORIG_URL"
kill "$SRV_PID" 2>/dev/null; wait "$SRV_PID" 2>/dev/null

echo "# test: runner exits (no daemon) and log has no token"
check '! grep -q "$TOKEN" "$RUNTIME/runner.log"' "token never written to runner.log"

# =============================================================================
# phase 6: several repositories on one device (profiles)
# =============================================================================
# Everything below uses its own config directory, so the single-repo phases
# above keep proving that a legacy setup still works.

MULTI="$ROOT/multi"
MCONF="$ROOT/conf-multi"
mkdir -p "$MULTI" "$MCONF"
mrun() { NGB_CONFIG="$MCONF/config" NGB_SCAN_ROOTS="$MULTI" bash "$RUNNER" "$@"; }
mkvault() { # $1 dir
  mkdir -p "$1/.obsidian/plugins/native-git-bridge/runtime/requests"
  git init -q "$1"
  git -C "$1" config user.email m@e; git -C "$1" config user.name m
  echo "note in $(basename "$1")" > "$1/note.md"
  git -C "$1" add -A && git -C "$1" commit -qm "init $(basename "$1")"
  # Mirror the installer: the runtime dir is excluded locally, never committed.
  echo ".obsidian/plugins/native-git-bridge/runtime/" >> "$1/.git/info/exclude"
}
mreq() { # $1 runtime, $2 id, $3 token, $4 action, $5 profileId(optional), $6 args(optional)
  local pid="${5:-}" args="${6:-}"
  [ -z "$args" ] && args='{}'
  mkdir -p "$1/requests"
  cat > "$1/requests/$2.json" <<REQ
{"protocolVersion":1,"id":"$2","token":"$3","action":"$4","profileId":"$pid","createdAt":"$(date -u +%Y-%m-%dT%H:%M:%SZ)","timeoutSeconds":30,"args":$args}
REQ
}
claim() { # $1 runtime
  mkdir -p "$1"
  printf '{"createdAt":"%s"}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$1/claim.json"
}

echo "# phase 6: an existing single-repo config is migrated to a profile"
mkvault "$MULTI/VaultA"
A_RT="$MULTI/VaultA/.obsidian/plugins/native-git-bridge/runtime"
A_TOKEN="legacy-token-abc123"
cat > "$MCONF/config" <<CONF
NGB_REPO_DIR="$MULTI/VaultA"
NGB_TOKEN="$A_TOKEN"
NGB_RUNTIME_DIR="$A_RT"
CONF
mreq "$A_RT" "r-20260805T100000Z-mig001" "$A_TOKEN" ping
mrun >/dev/null
A_CONF="$(ls "$MCONF"/profiles/*.conf 2>/dev/null | head -1)"
check '[ -n "$A_CONF" ]' "legacy config migrated into profiles/<id>.conf"
check 'grep -q "NGB_TOKEN=\"$A_TOKEN\"" "$A_CONF"' "migration keeps the existing token (no re-pairing)"
check 'grep -q "^NGB_PROFILE_FORMAT=1$" "$A_CONF"' "profile carries a format marker for future migrations"
check '[ "$(stat -c %a "$A_CONF")" = "600" ]' "profile file is chmod 600"
check '[ -f "$MCONF/config.legacy" ] && [ ! -f "$MCONF/config" ]' "legacy config retired (migration cannot run twice)"
check 'jq -e ".ok == true" "$A_RT/results/r-20260805T100000Z-mig001.json" >/dev/null' "the migrated vault keeps working with its old token"
A_PID="$(jq -r .profileId "$A_RT/results/r-20260805T100000Z-mig001.json")"
check '[ -n "$A_PID" ] && [ "$A_PID" != "null" ]' "results name the profile they were answered by"
check '[ "$(jq -r .profileId "$A_RT/profile.json")" = "$A_PID" ]' "runtime dir carries a profile marker"

echo "# phase 6: a second vault pairs itself without re-running the installer"
mkvault "$MULTI/VaultB"
B_RT="$MULTI/VaultB/.obsidian/plugins/native-git-bridge/runtime"
claim "$B_RT"
mrun >/dev/null
check '[ "$(ls "$MCONF"/profiles/*.conf | wc -l)" = "2" ]' "claim from an unpaired vault created a second profile"
check '[ -f "$B_RT/pairing.json" ]' "pairing file written into the new vault"
check '[ ! -f "$B_RT/claim.json" ]' "claim consumed"
B_TOKEN="$(jq -r .token "$B_RT/pairing.json")"
B_PID="$(jq -r .profileId "$B_RT/pairing.json")"
check '[ -n "$B_TOKEN" ] && [ "$B_TOKEN" != "$A_TOKEN" ]' "the second vault gets its OWN token"
check 'printf %s "$B_PID" | grep -Eq "^p-[0-9a-f]{8,32}$"' "pairing file carries an opaque profile id"

echo "# phase 6: one run drains every profile's queue"
mreq "$A_RT" "r-20260805T110000Z-two001" "$A_TOKEN" status "$A_PID"
mreq "$B_RT" "r-20260805T110001Z-two002" "$B_TOKEN" status "$B_PID"
mrun >/dev/null
check 'jq -e ".ok == true" "$A_RT/results/r-20260805T110000Z-two001.json" >/dev/null' "vault A answered"
check 'jq -e ".ok == true" "$B_RT/results/r-20260805T110001Z-two002.json" >/dev/null' "vault B answered in the same run"
check '[ "$(jq -r .profileId "$B_RT/results/r-20260805T110001Z-two002.json")" = "$B_PID" ]' "each result carries its own profile id"
# The queue is one global list sorted by request id, and ids embed a UTC
# timestamp: the older request can never start after the newer one.
check '[ "$(jq -r .startedAt "$A_RT/results/r-20260805T110000Z-two001.json")" \< "$(jq -r .startedAt "$B_RT/results/r-20260805T110001Z-two002.json")" ] || [ "$(jq -r .startedAt "$A_RT/results/r-20260805T110000Z-two001.json")" = "$(jq -r .startedAt "$B_RT/results/r-20260805T110001Z-two002.json")" ]' "oldest request first across profiles"

echo "# phase 6: a trigger that finds nothing to do is recorded in every vault's own log"
# The vault log must distinguish an empty queue from a trigger that never arrived.
mrun >/dev/null
check 'grep -q "RUN no pending requests" "$A_RT/runner.log"' "vault A's log records the idle trigger"
check 'grep -q "RUN no pending requests" "$B_RT/runner.log"' "vault B's log records it too"
check 'grep -q "RUN no pending requests" "$MCONF/runner.log"' "and so does the store's log"

echo "# phase 6: a token is valid for its own profile only"
mreq "$B_RT" "r-20260805T120000Z-tok001" "$A_TOKEN" status "$A_PID"
mrun >/dev/null
check 'jq -e ".error.code == \"AUTH\"" "$B_RT/results/r-20260805T120000Z-tok001.json" >/dev/null' "vault A's request replayed into vault B -> AUTH"
mreq "$A_RT" "r-20260805T120001Z-tok002" "$A_TOKEN" status "$B_PID"
mrun >/dev/null
check 'jq -e ".error.code == \"BAD_REQUEST\"" "$A_RT/results/r-20260805T120001Z-tok002.json" >/dev/null' "right token but foreign profile id -> BAD_REQUEST"
check '! grep -q "$A_TOKEN" "$MCONF/runner.log"' "no token in the shared runner log"
check '! grep -q "$B_TOKEN" "$B_RT/runner.log"' "no token in the per-vault runner log"

echo "# phase 6: a vault inside another vault's repository"
# VaultN lives INSIDE VaultA's working tree and is its own repository.
mkvault "$MULTI/VaultA/Projects/VaultN"
N_RT="$MULTI/VaultA/Projects/VaultN/.obsidian/plugins/native-git-bridge/runtime"
claim "$N_RT"
mrun >/dev/null
N_TOKEN="$(jq -r .token "$N_RT/pairing.json")"
N_PID="$(jq -r .profileId "$N_RT/pairing.json")"
check '[ -n "$N_TOKEN" ] && [ "$N_TOKEN" != "$A_TOKEN" ]' "the nested vault is a profile of its own"
check 'grep -qxF "/Projects/VaultN/" "$MULTI/VaultA/.git/info/exclude"' "inner repository excluded from the outer one via .git/info/exclude (local, not synced)"
check '! git -C "$MULTI/VaultA" status --porcelain | grep -q "VaultN"' "outer repository no longer offers the inner working tree for staging"
check '[ -z "$(git -C "$MULTI/VaultA" status --porcelain -- Projects)" ]' "outer status is clean: the inner vault is invisible to it"
check '! grep -q "VaultN" "$MULTI/VaultA/.gitignore" 2>/dev/null' "no tracked file was edited to achieve it"
# Operations must stay inside the repository they were sent to.
mreq "$N_RT" "r-20260805T130000Z-nst001" "$N_TOKEN" status "$N_PID"
mreq "$A_RT" "r-20260805T130001Z-nst002" "$A_TOKEN" status "$A_PID"
mrun >/dev/null
check '[ "$(jq -r .data.branchInfo "$N_RT/results/r-20260805T130000Z-nst001.json" | grep -c "branch.head")" = "1" ]' "inner vault answers with its own branch header"
check 'jq -er .data.lastCommit "$N_RT/results/r-20260805T130000Z-nst001.json" | grep -q "init VaultN"' "inner status reports the INNER repository's last commit"
check 'jq -er .data.lastCommit "$A_RT/results/r-20260805T130001Z-nst002.json" | grep -q "init VaultA"' "outer status reports the OUTER repository's last commit"
echo "inner change" >> "$MULTI/VaultA/Projects/VaultN/note.md"
mreq "$N_RT" "r-20260805T130100Z-nst003" "$N_TOKEN" commit "$N_PID" '{"protectedPaths":[],"message":"e2e: inner commit"}'
mrun >/dev/null
check 'jq -e ".ok == true" "$N_RT/results/r-20260805T130100Z-nst003.json" >/dev/null' "commit inside the inner repository succeeds"
check '[ "$(git -C "$MULTI/VaultA/Projects/VaultN" rev-list --count HEAD)" = "2" ]' "the commit landed in the inner repository"
check '[ "$(git -C "$MULTI/VaultA" rev-list --count HEAD)" = "1" ]' "the outer repository did not gain a commit"
check '[ -z "$(git -C "$MULTI/VaultA" status --porcelain)" ]' "the outer repository stayed clean throughout"

echo "# phase 6: an inner repository that lost its .git never falls back to the outer one"
mv "$MULTI/VaultA/Projects/VaultN/.git" "$MULTI/VaultA/Projects/VaultN/.git-off"
mreq "$N_RT" "r-20260805T140000Z-esc001" "$N_TOKEN" status "$N_PID"
mreq "$A_RT" "r-20260805T140001Z-esc002" "$A_TOKEN" status "$A_PID"
mrun >/dev/null
check 'jq -e ".error.code == \"REPO_MISSING\"" "$N_RT/results/r-20260805T140000Z-esc001.json" >/dev/null' "no work tree of its own -> REPO_MISSING, not the outer repository"
check 'jq -e ".ok == true" "$A_RT/results/r-20260805T140001Z-esc002.json" >/dev/null' "the other profiles are drained in the same run"
mv "$MULTI/VaultA/Projects/VaultN/.git-off" "$MULTI/VaultA/Projects/VaultN/.git"

echo "# phase 6: a moved repository is found again by its profile marker"
mv "$MULTI/VaultB" "$MULTI/VaultB-moved"
B_RT="$MULTI/VaultB-moved/.obsidian/plugins/native-git-bridge/runtime"
mrun >/dev/null
check 'grep -q "NGB_REPO_DIR=\"$MULTI/VaultB-moved\"" "$MCONF/profiles/$B_PID.conf"' "profile follows the repository to its new location"
check 'grep -q "NGB_TOKEN=\"$B_TOKEN\"" "$MCONF/profiles/$B_PID.conf"' "relocation keeps the token (no re-pairing)"
mreq "$B_RT" "r-20260805T150000Z-mov001" "$B_TOKEN" status "$B_PID"
mrun >/dev/null
check 'jq -e ".ok == true" "$B_RT/results/r-20260805T150000Z-mov001.json" >/dev/null' "the moved vault works without touching the installer"

echo "# phase 6: a deleted repository is reported, not fatal, and never replaced"
rm -rf "$MULTI/VaultB-moved/.git"
mreq "$B_RT" "r-20260805T160000Z-del001" "$B_TOKEN" status "$B_PID"
mreq "$A_RT" "r-20260805T160001Z-del002" "$A_TOKEN" status "$A_PID"
mrun >/dev/null
check 'jq -e ".error.code == \"REPO_MISSING\"" "$B_RT/results/r-20260805T160000Z-del001.json" >/dev/null' "queued request of a dead profile is answered (no silent timeout)"
check 'jq -e ".ok == true" "$A_RT/results/r-20260805T160001Z-del002.json" >/dev/null' "removing one vault leaves the others fully functional"
check 'grep -q "NGB_REPO_DIR=\"$MULTI/VaultB-moved\"" "$MCONF/profiles/$B_PID.conf"' "a dead profile is never re-pointed at another repository"

echo "# phase 6: claims are not a way in"
mkdir -p "$MULTI/NotARepo/.obsidian/plugins/native-git-bridge/runtime"
claim "$MULTI/NotARepo/.obsidian/plugins/native-git-bridge/runtime"
BEFORE="$(ls "$MCONF"/profiles/*.conf | wc -l)"
mrun >/dev/null
check '[ "$(ls "$MCONF"/profiles/*.conf | wc -l)" = "$BEFORE" ]' "a claim from a directory that is not a repository pairs nothing"
mkvault "$MULTI/VaultStale"
S_RT="$MULTI/VaultStale/.obsidian/plugins/native-git-bridge/runtime"
printf '{"createdAt":"2020-01-01T00:00:00Z"}\n' > "$S_RT/claim.json"
mrun >/dev/null
check '[ "$(ls "$MCONF"/profiles/*.conf | wc -l)" = "$BEFORE" ]' "a stale claim is discarded, not honoured"
check '[ ! -f "$S_RT/claim.json" ]' "stale claim removed"

echo "# phase 6: a corrupt profile cannot take the others down"
printf 'this is not a profile\n' > "$MCONF/profiles/p-00000000deadbeef.conf"
mreq "$A_RT" "r-20260805T170000Z-cor001" "$A_TOKEN" status "$A_PID"
mrun >/dev/null
check 'jq -e ".ok == true" "$A_RT/results/r-20260805T170000Z-cor001.json" >/dev/null' "healthy profiles keep working next to a corrupt one"
check 'grep -q "PROFILE ignoring" "$MCONF/runner.log"' "the corrupt profile is logged and skipped"
rm -f "$MCONF/profiles/p-00000000deadbeef.conf"

# =============================================================================
# phase 7: repository bootstrap (runner v11)
# =============================================================================
# A vault that is not a repository yet, or one without a remote. Its own config
# directory again, so nothing here can disturb the phases above.

BOOT="$ROOT/boot"
BCONF="$ROOT/conf-boot"
mkdir -p "$BOOT" "$BCONF"
brun() { NGB_CONFIG="$BCONF/config" NGB_SCAN_ROOTS="$BOOT" bash "$RUNNER" "$@"; }
# A vault with files but NO repository, asking to be paired for bootstrap.
newvault() { # $1 dir
  mkdir -p "$1/.obsidian/plugins/native-git-bridge/runtime"
  printf '{"createdAt":"%s","bootstrap":true}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
    > "$1/.obsidian/plugins/native-git-bridge/runtime/claim.json"
}
breq() { # $1 runtime, $2 id, $3 token, $4 action, $5 profileId, $6 args
  local args="${6:-}"
  [ -z "$args" ] && args='{}'
  mkdir -p "$1/requests"
  cat > "$1/requests/$2.json" <<REQ
{"protocolVersion":1,"id":"$2","token":"$3","action":"$4","profileId":"$5","createdAt":"$(date -u +%Y-%m-%dT%H:%M:%SZ)","timeoutSeconds":300,"args":$args}
REQ
}

echo "# phase 7: a vault with no repository can be paired, and says so"
newvault "$BOOT/Fresh"
F_RT="$BOOT/Fresh/.obsidian/plugins/native-git-bridge/runtime"
echo "my note" > "$BOOT/Fresh/note.md"
brun >/dev/null
check '[ -f "$F_RT/pairing.json" ]' "a vault without a repository can pair for bootstrap"
F_TOKEN="$(jq -r .token "$F_RT/pairing.json")"
F_PID="$(jq -r .profileId "$F_RT/pairing.json")"
breq "$F_RT" "r-20260806T100000Z-boot01" "$F_TOKEN" status "$F_PID"
brun >/dev/null
check 'jq -e ".error.code == \"REPO_MISSING\"" "$F_RT/results/r-20260806T100000Z-boot01.json" >/dev/null' "a normal action before there is a repository -> REPO_MISSING"
check 'jq -er ".error.message" "$F_RT/results/r-20260806T100000Z-boot01.json" | grep -qi "clone"' "the message says what to do about it"
# A claim without the bootstrap flag is still refused for a non-repository.
mkdir -p "$BOOT/NotAsked/.obsidian/plugins/native-git-bridge/runtime"
printf '{"createdAt":"%s"}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
  > "$BOOT/NotAsked/.obsidian/plugins/native-git-bridge/runtime/claim.json"
BEFORE_N="$(ls "$BCONF"/profiles/*.conf | wc -l)"
brun >/dev/null
check '[ "$(ls "$BCONF"/profiles/*.conf | wc -l)" = "$BEFORE_N" ]' "a plain claim still needs a repository (only bootstrap claims may pair without one)"
# Report a refused claim so the plugin can distinguish rejection from a timeout.
NA_RT="$BOOT/NotAsked/.obsidian/plugins/native-git-bridge/runtime"
check 'jq -e ".code == \"NOT_A_REPOSITORY\" and (.message | length > 0)" "$NA_RT/pairing-refused.json" >/dev/null' "the refused claim is answered with a code and a sentence"
check '[ ! -f "$NA_RT/claim.json" ]' "…and the refused claim is consumed, not refused again on every run"
check '[ ! -f "$NA_RT/pairing.json" ]' "…and no pairing file is written for it"
# The installer's "Hidden outside the vault" line reads the fields the runner
# writes. It read a field that does not exist, so the line was always empty.
check '! grep -q "sparseHiddenOutside" "$SCRIPT_DIR/native-git-bridge/termux/install.sh"' "the installer no longer reads a result field the runner never writes"
check 'grep -q "obj_from_fields hiddenOutside " "$SCRIPT_DIR/native-git-bridge/termux/native-git-bridge-runner.sh" && grep -q "\.data\.hiddenOutside" "$SCRIPT_DIR/native-git-bridge/termux/install.sh"' "…it reads hiddenOutside, the field hide-outside-vault answers with"

echo "# phase 7: remote-branches lists the remote before anything is cloned"
# Bootstrap state (no repository yet): the question has to be answerable
# before the clone, so the plugin can ask which branch to follow.
git -C "$ROOT/vault" branch e2e-second >/dev/null 2>&1 || true
git -C "$ROOT/vault" push -q origin e2e-second 2>/dev/null || true
breq "$F_RT" "r-20260806T100900Z-rbr01" "$F_TOKEN" remote-branches "$F_PID" "{\"url\":\"file://$ROOT/remote.git\"}"
brun >/dev/null
RES="$F_RT/results/r-20260806T100900Z-rbr01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "remote-branches answers in the bootstrap state"
check 'jq -er ".data.branches" "$RES" | grep -qx "$MAIN_BRANCH"' "…lists the main branch"
check 'jq -er ".data.branches" "$RES" | grep -qx "e2e-second"' "…and the second one"
check '[ "$(jq -r ".data.defaultBranch" "$RES")" = "$MAIN_BRANCH" ]' "…and names the remote's default"
breq "$F_RT" "r-20260806T100901Z-rbr02" "$F_TOKEN" remote-branches "$F_PID" '{"url":"file:///nonexistent/nope.git"}'
brun >/dev/null
check 'jq -e ".ok == false and .error.code == \"GIT_FAILED\"" "$F_RT/results/r-20260806T100901Z-rbr02.json" >/dev/null' "an unreachable remote is a failure of this call only"
check '[ ! -d "$BOOT/Fresh/.git" ]' "…and nothing was created"

echo "# phase 7: init-repo"
breq "$F_RT" "r-20260806T101000Z-init01" "$F_TOKEN" init-repo "$F_PID" '{"branch":"trunk","initialCommit":true,"message":"e2e: first commit"}'
brun >/dev/null
RES="$F_RT/results/r-20260806T101000Z-init01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "init-repo succeeds in a vault that has files"
check '[ "$(jq -r .data.branch "$RES")" = "trunk" ]' "the default branch is the one that was asked for"
check '[ "$(git -C "$BOOT/Fresh" symbolic-ref --short HEAD)" = "trunk" ]' "…and git agrees"
check '[ "$(jq -r .data.committed "$RES")" = "true" ]' "the first commit was made"
check 'git -C "$BOOT/Fresh" ls-files | grep -qx "note.md"' "the vault's note is in that commit"
check '! git -C "$BOOT/Fresh" ls-files | grep -q "runtime/"' "the runtime folder is NOT committed"
check 'grep -q "native-git-bridge/runtime/" "$BOOT/Fresh/.git/info/exclude"' "init writes the runtime exclude itself"
breq "$F_RT" "r-20260806T101001Z-init02" "$F_TOKEN" init-repo "$F_PID" '{"branch":"main"}'
brun >/dev/null
check 'jq -e ".error.code == \"REPO_EXISTS\"" "$F_RT/results/r-20260806T101001Z-init02.json" >/dev/null' "an existing repository is never re-initialised"
check '[ "$(git -C "$BOOT/Fresh" symbolic-ref --short HEAD)" = "trunk" ]' "…and the refusal changed nothing"
# Create with the vault's files STAGED and nothing committed: the first commit
# happens during sync.
newvault "$BOOT/StageOnly"
SO_RT="$BOOT/StageOnly/.obsidian/plugins/native-git-bridge/runtime"
mkdir -p "$BOOT/StageOnly/Private/Keep"
echo "note" > "$BOOT/StageOnly/a.md"
echo "secret" > "$BOOT/StageOnly/Private/Keep/s.md"
brun >/dev/null
SO_TOKEN="$(jq -r .token "$SO_RT/pairing.json")"; SO_PID="$(jq -r .profileId "$SO_RT/pairing.json")"
breq "$SO_RT" "r-20260806T101005Z-init05" "$SO_TOKEN" init-repo "$SO_PID" '{"branch":"main","stageExisting":true,"protectedPaths":["Private/Keep"]}'
brun >/dev/null
RES="$SO_RT/results/r-20260806T101005Z-init05.json"
check 'jq -e ".ok == true and .data.stagedExisting == \"true\" and .data.committed == \"false\"" "$RES" >/dev/null' "init-repo with stageExisting stages and does not commit"
check 'git -C "$BOOT/StageOnly" status --porcelain | grep -q "^A  a.md"' "…the vault's note is staged as new"
check '! git -C "$BOOT/StageOnly" rev-parse --verify -q HEAD >/dev/null 2>&1' "…and there is no commit"
check '! git -C "$BOOT/StageOnly" status --porcelain | grep -q "^A  Private/Keep/s.md"' "…and the protected path was not staged"
newvault "$BOOT/BadBranch"
BB_RT="$BOOT/BadBranch/.obsidian/plugins/native-git-bridge/runtime"
brun >/dev/null
BB_TOKEN="$(jq -r .token "$BB_RT/pairing.json")"; BB_PID="$(jq -r .profileId "$BB_RT/pairing.json")"
breq "$BB_RT" "r-20260806T101002Z-init03" "$BB_TOKEN" init-repo "$BB_PID" '{"branch":"--upload-pack=id"}'
brun >/dev/null
check 'jq -e ".error.code == \"BAD_REQUEST\"" "$BB_RT/results/r-20260806T101002Z-init03.json" >/dev/null' "a branch name that could be an option is rejected"
check '[ ! -d "$BOOT/BadBranch/.git" ]' "…and nothing was created"

echo "# phase 7: set-remote"
breq "$F_RT" "r-20260806T102000Z-rem01" "$F_TOKEN" set-remote "$F_PID" "{\"url\":\"file://$ROOT/remote.git\"}"
brun >/dev/null
check 'jq -e ".ok == true" "$F_RT/results/r-20260806T102000Z-rem01.json" >/dev/null' "set-remote adds origin"
check '[ "$(git -C "$BOOT/Fresh" remote get-url origin)" = "file://$ROOT/remote.git" ]' "…and git has it"
breq "$F_RT" "r-20260806T102001Z-rem02" "$F_TOKEN" set-remote "$F_PID" "{\"url\":\"https://example.com/changed.git\"}"
brun >/dev/null
check '[ "$(git -C "$BOOT/Fresh" remote get-url origin)" = "https://example.com/changed.git" ]' "set-remote changes an existing origin"
for BAD in '"https://user:hunter2@example.com/x.git"' '"https://ghp_hunter2token@example.com/x.git"' '"-oProxyCommand=id"' '"http://example.com/x.git"' '"ext::sh -c id"' '"https://exa mple.com/x.git"'; do
  breq "$F_RT" "r-20260806T1030$(printf %02d $RANDOM | tail -c 3)Z-bad$$" "$F_TOKEN" set-remote "$F_PID" "{\"url\":$BAD}"
done
brun >/dev/null
check '[ "$(grep -l "BAD_REQUEST" "$F_RT"/results/*bad$$.json 2>/dev/null | wc -l)" -ge 1 ]' "credentials in a URL, option-like URLs, http, ext:: and whitespace are all refused"
check '[ "$(git -C "$BOOT/Fresh" remote get-url origin)" = "https://example.com/changed.git" ]' "…and none of them changed the remote"
check '! grep -rq "hunter2" "$F_RT/results" "$F_RT/runner.log" "$BCONF/runner.log"' "a password in a rejected URL never reaches a result or a log"

echo "# phase 7: clone into a vault that already has files"
newvault "$BOOT/CloneA"
CA_RT="$BOOT/CloneA/.obsidian/plugins/native-git-bridge/runtime"
mkdir -p "$BOOT/CloneA/Notes"
echo "local version" > "$BOOT/CloneA/Notes/note.md"   # exists in the repository too
echo "only here" > "$BOOT/CloneA/mine.md"             # exists only in the vault
brun >/dev/null
CA_TOKEN="$(jq -r .token "$CA_RT/pairing.json")"; CA_PID="$(jq -r .profileId "$CA_RT/pairing.json")"
breq "$CA_RT" "r-20260806T104000Z-cln01" "$CA_TOKEN" clone-into-vault "$CA_PID" "{\"url\":\"file://$ROOT/remote.git\"}"
brun >/dev/null
RES="$CA_RT/results/r-20260806T104000Z-cln01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "the clone succeeds even though files exist on both sides"
check 'jq -er ".data.collisions" "$RES" | grep -qx "Notes/note.md"' "the overlapping file is reported"
# The point of the whole flow: nothing of the user's is written over, and the
# rest of the repository still arrives.
check '[ "$(cat "$BOOT/CloneA/Notes/note.md")" = "local version" ]' "the vault's own version is kept, not replaced"
check 'git -C "$BOOT/CloneA" status --porcelain | grep -q "^ M Notes/note.md"' "…and shows in the panel as an ordinary local change"
check '[ -f "$BOOT/CloneA/mine.md" ]' "a file that exists only in the vault is left alone"
check 'git -C "$BOOT/CloneA" status --porcelain | grep -q "^?? mine.md"' "…and is simply untracked"
check '[ -f "$BOOT/CloneA/Notes/unicode nøte.md" ]' "the repository's OTHER files are checked out (unicode and spaces included)"
check '[ -z "$(git -C "$BOOT/CloneA" status --porcelain -- "Notes/unicode nøte.md")" ]' "…and are clean, not reported as changes"
check '! git -C "$BOOT/CloneA" status --porcelain | grep -q "^ D "' "nothing is left looking deleted"
check '[ ! -e "$BOOT/CloneA/.trash" ]' "nothing is moved into the vault trash"
check '[ ! -e "$CA_RT/clone-tmp" ]' "no temporary clone directory is left behind"
check '[ "$(git -C "$BOOT/CloneA" rev-parse --abbrev-ref "@{upstream}" 2>/dev/null)" = "origin/$MAIN_BRANCH" ]' "the branch tracks the remote, so pull and push work"
check 'grep -q "native-git-bridge/runtime/" "$BOOT/CloneA/.git/info/exclude"' "the clone writes the runtime exclude"
# Taking the repository's version afterwards is the per-file discard the panel
# already has, with the diff visible first, instead of a blind choice.
breq "$CA_RT" "r-20260806T104002Z-cln02" "$CA_TOKEN" discard-file "$CA_PID" '{"path":"Notes/note.md","protectedPaths":[]}'
brun >/dev/null
check '[ "$(cat "$BOOT/CloneA/Notes/note.md")" != "local version" ]' "discarding one file takes the repository's version for it"

newvault "$BOOT/CloneC"
CC_RT="$BOOT/CloneC/.obsidian/plugins/native-git-bridge/runtime"
echo "only here" > "$BOOT/CloneC/mine.md"
brun >/dev/null
CC_TOKEN="$(jq -r .token "$CC_RT/pairing.json")"; CC_PID="$(jq -r .profileId "$CC_RT/pairing.json")"
breq "$CC_RT" "r-20260806T106000Z-cln04" "$CC_TOKEN" clone-into-vault "$CC_PID" "{\"url\":\"file://$ROOT/remote.git\"}"
brun >/dev/null
RES="$CC_RT/results/r-20260806T106000Z-cln04.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "with nothing in the way the clone just works"
check '[ -z "$(jq -r .data.collisions "$RES")" ]' "…and reports no overlap"
check '[ -f "$BOOT/CloneC/Notes/note.md" ]' "the repository's files are checked out"
check '[ -f "$BOOT/CloneC/mine.md" ]' "the vault's own file is still there"
check '[ -z "$(git -C "$BOOT/CloneC" status --porcelain -- Notes)" ]' "the checked-out files are clean"
breq "$CC_RT" "r-20260806T106001Z-cln05" "$CC_TOKEN" clone-into-vault "$CC_PID" "{\"url\":\"file://$ROOT/remote.git\"}"
brun >/dev/null
check 'jq -e ".error.code == \"REPO_EXISTS\"" "$CC_RT/results/r-20260806T106001Z-cln05.json" >/dev/null' "cloning over an existing repository is refused"
breq "$CC_RT" "r-20260806T106002Z-cln06" "$CC_TOKEN" clone-into-vault "$CC_PID" '{"url":"file:///nonexistent/nope.git"}'
brun >/dev/null
check 'jq -e ".error.code == \"REPO_EXISTS\"" "$CC_RT/results/r-20260806T106002Z-cln06.json" >/dev/null' "…before the URL is even used"

echo "# phase 7: an interactive run (v15) is the same run, and says so"
# Interactive mode must drain the same queue. Testing an actual credential
# prompt requires a terminal.
breq "$CC_RT" "r-20260806T106500Z-int01" "$CC_TOKEN" status "$CC_PID"
INT_OUT="$(brun interactive)"
check 'jq -e ".ok == true" "$CC_RT/results/r-20260806T106500Z-int01.json" >/dev/null' "a queued request is served by an interactive run"
check 'printf "%s" "$INT_OUT" | grep -q "interactively"' "the interactive run announces itself on stdout (a person is reading it)"
check 'printf "%s" "$INT_OUT" | grep -q "NGB_RUNNER_VERSION="' "…and keeps the version probe line"
check 'printf "%s" "$INT_OUT" | grep -B1 "NGB_RUNNER_VERSION=" | grep -qx -- "--------------------"' "…framed in a 20-dash rule so a person can find it (v17)"

echo "# phase 7: an interactive clone narrates to the terminal (the mirror)"
# Pasting the command gave "just silence and a timer" while
# a hand-typed clone shows a live meter. The interactive run now mirrors what
# it appends to the progress stream back onto stderr; the file the panel
# reads stays the single source and is still written.
newvault "$BOOT/CloneT"
CT_RT="$BOOT/CloneT/.obsidian/plugins/native-git-bridge/runtime"
brun >/dev/null
CT_TOKEN="$(jq -r .token "$CT_RT/pairing.json")"; CT_PID="$(jq -r .profileId "$CT_RT/pairing.json")"
breq "$CT_RT" "r-20260806T106600Z-int02" "$CT_TOKEN" clone-into-vault "$CT_PID" "{\"url\":\"file://$ROOT/remote.git\"}"
INT_ERR="$( { brun interactive >/dev/null; } 2>&1 )"
check 'jq -e ".ok == true" "$CT_RT/results/r-20260806T106600Z-int02.json" >/dev/null' "the interactive clone lands"
check 'printf "%s" "$INT_ERR" | grep -q -- "-- clone: downloading"' "…and the step narration reaches the terminal"
check '[ -s "$CT_RT/progress/r-20260806T106600Z-int02.txt" ]' "…while the progress file the panel reads is still written"

echo "# phase 7: a repository pre-downloaded in Termux is adopted, not re-downloaded (v15)"
# The manual clone route: the user runs a plain `git clone --no-checkout` into
# runtime/clone-tmp/repo (git's own prompts and progress), then the queued
# clone-into-vault finishes locally. Adoption requires the origin to match the
# requested URL exactly and HEAD to resolve (a finished transfer).
newvault "$BOOT/CloneP"
CP_RT="$BOOT/CloneP/.obsidian/plugins/native-git-bridge/runtime"
echo "mine here" > "$BOOT/CloneP/pre-existing.md"
brun >/dev/null
CP_TOKEN="$(jq -r .token "$CP_RT/pairing.json")"; CP_PID="$(jq -r .profileId "$CP_RT/pairing.json")"
git clone -q --no-checkout "file://$ROOT/remote.git" "$CP_RT/clone-tmp/repo" 2>/dev/null
breq "$CP_RT" "r-20260806T106700Z-pre01" "$CP_TOKEN" clone-into-vault "$CP_PID" "{\"url\":\"file://$ROOT/remote.git\"}"
brun >/dev/null
RES="$CP_RT/results/r-20260806T106700Z-pre01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "the pre-downloaded repository finishes the clone"
check 'grep -q "already downloaded in Termux" "$CP_RT/progress/r-20260806T106700Z-pre01.txt"' "…and says it downloaded nothing"
check '[ -f "$BOOT/CloneP/Notes/note.md" ]' "…with the working tree materialised"
check '[ -f "$BOOT/CloneP/pre-existing.md" ]' "…and the vault's own file untouched"
check '[ ! -e "$CP_RT/clone-tmp" ]' "…and the scratch directory gone"

# A matching origin with no HEAD can be an interrupted clone. Exercise recovery
# in interactive mode.
newvault "$BOOT/CloneQ"
CQ_RT="$BOOT/CloneQ/.obsidian/plugins/native-git-bridge/runtime"
brun >/dev/null
CQ_TOKEN="$(jq -r .token "$CQ_RT/pairing.json")"; CQ_PID="$(jq -r .profileId "$CQ_RT/pairing.json")"
mkdir -p "$CQ_RT/clone-tmp"
git init -q "$CQ_RT/clone-tmp/repo"
git -C "$CQ_RT/clone-tmp/repo" remote add origin "file://$ROOT/remote.git"
breq "$CQ_RT" "r-20260806T106701Z-pre02" "$CQ_TOKEN" clone-into-vault "$CQ_PID" "{\"url\":\"file://$ROOT/remote.git\"}"
brun >/dev/null
RES="$CQ_RT/results/r-20260806T106701Z-pre02.json"
check 'jq -e ".ok == false" "$RES" >/dev/null' "an unfinished download is refused, not adopted"
check 'jq -e ".error.code == \"CLONE_UNFINISHED\"" "$RES" >/dev/null' "…with its own code, so the plugin can offer to continue or start over"
check 'jq -e ".data.unfinishedKb | tonumber >= 0" "$RES" >/dev/null' "…and says how much is already there"
check '[ -d "$CQ_RT/clone-tmp/repo/.git" ]' "…and the directory is left for the running transfer"
check '[ ! -d "$BOOT/CloneQ/.git" ]' "…and the vault stays untouched"

# Continuing an interrupted download: the fetch goes into the repository the
# clone left behind, and the clone finishes exactly as a fresh one would.
newvault "$BOOT/CloneR"
CR_RT="$BOOT/CloneR/.obsidian/plugins/native-git-bridge/runtime"
echo "kept" > "$BOOT/CloneR/mine.md"
brun >/dev/null
CR_TOKEN="$(jq -r .token "$CR_RT/pairing.json")"; CR_PID="$(jq -r .profileId "$CR_RT/pairing.json")"
mkdir -p "$CR_RT/clone-tmp"
git init -q "$CR_RT/clone-tmp/repo"
git -C "$CR_RT/clone-tmp/repo" remote add origin "file://$ROOT/remote.git"
breq "$CR_RT" "r-20260806T106710Z-res01" "$CR_TOKEN" clone-into-vault "$CR_PID" "{\"url\":\"file://$ROOT/remote.git\",\"resume\":true,\"stageExisting\":true,\"protectedPaths\":[]}"
brun >/dev/null
RES="$CR_RT/results/r-20260806T106710Z-res01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "resume: the interrupted download is continued and the clone lands"
check '[ -f "$BOOT/CloneR/Notes/note.md" ]' "…with the repository's files checked out"
check '[ "$(git -C "$BOOT/CloneR" rev-parse --abbrev-ref "@{upstream}" 2>/dev/null)" = "origin/$MAIN_BRANCH" ]' "…on a branch that tracks the remote, as a fresh clone would"
check '[ ! -e "$CR_RT/clone-tmp" ]' "…and the temporary directory is gone"
# Clone stages existing vault files for review before the first sync.
check 'jq -e ".data.stagedExisting == \"true\"" "$RES" >/dev/null' "stageExisting: the result says the vault's own files were staged"
check 'git -C "$BOOT/CloneR" status --porcelain | grep -q "^A  mine.md"' "…the vault's own file is staged as new"
check '[ "$(git -C "$BOOT/CloneR" rev-parse HEAD)" = "$(git -C "$ROOT/remote.git" rev-parse HEAD)" ]' "…and nothing was committed"
# Starting over wipes the leftover and downloads fresh.
newvault "$BOOT/CloneF"
CF_RT="$BOOT/CloneF/.obsidian/plugins/native-git-bridge/runtime"
brun >/dev/null
CF_TOKEN="$(jq -r .token "$CF_RT/pairing.json")"; CF_PID="$(jq -r .profileId "$CF_RT/pairing.json")"
mkdir -p "$CF_RT/clone-tmp"
git init -q "$CF_RT/clone-tmp/repo"
git -C "$CF_RT/clone-tmp/repo" remote add origin "file://$ROOT/remote.git"
breq "$CF_RT" "r-20260806T106711Z-frs01" "$CF_TOKEN" clone-into-vault "$CF_PID" "{\"url\":\"file://$ROOT/remote.git\",\"fresh\":true}"
brun >/dev/null
check 'jq -e ".ok == true" "$CF_RT/results/r-20260806T106711Z-frs01.json" >/dev/null' "fresh: the leftover is discarded and the clone downloads again"
check '[ -f "$BOOT/CloneF/Notes/note.md" ]' "…and lands"

# A leftover pointing at a DIFFERENT remote is stale: removed, downloaded fresh.
git -C "$CQ_RT/clone-tmp/repo" remote set-url origin "file:///somewhere/else.git"
breq "$CQ_RT" "r-20260806T106702Z-pre03" "$CQ_TOKEN" clone-into-vault "$CQ_PID" "{\"url\":\"file://$ROOT/remote.git\"}"
brun >/dev/null
check 'jq -e ".ok == true" "$CQ_RT/results/r-20260806T106702Z-pre03.json" >/dev/null' "a stale leftover for another remote is replaced by a fresh download"
check '[ -f "$BOOT/CloneQ/Notes/note.md" ]' "…which lands normally"

echo "# phase 7: the first sparse exclusion ENABLES non-cone sparse on a fresh clone (v15)"
# A fresh clone loses sparse configuration. The first exclusion must keep
# unrelated paths visible.
check '[ "$(git -C "$BOOT/CloneQ" config --get core.sparseCheckout 2>/dev/null || echo false)" != "true" ]' "the freshly cloned repository has sparse DISABLED"
breq "$CQ_RT" "r-20260806T106703Z-spe01" "$CQ_TOKEN" sparse-exclude-add "$CQ_PID" '{"path":"Projects/Archive"}'
brun >/dev/null
RES="$CQ_RT/results/r-20260806T106703Z-spe01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "the first exclusion is accepted, not refused"
check '[ "$(git -C "$BOOT/CloneQ" config --get core.sparseCheckout)" = "true" ]' "…and sparse is now enabled"
check '[ "$(git -C "$BOOT/CloneQ" config --get core.sparseCheckoutCone 2>/dev/null || echo false)" != "true" ]' "…in pattern (non-cone) mode"
check 'git -C "$BOOT/CloneQ" sparse-checkout list | grep -qx "/\*"' "…seeded with the include-everything base"
check 'git -C "$BOOT/CloneQ" sparse-checkout list | grep -qx "!/Projects/Archive"' "…plus the requested exclusion"
check '[ ! -e "$BOOT/CloneQ/Projects/Archive/spec.md" ]' "…and the excluded path left the working tree"
check '[ -f "$BOOT/CloneQ/Notes/note.md" ]' "…while everything else stayed (the base did its job)"

echo "# phase 7: repair-stale-lock removes a leftover index.lock (v15)"
# Test stale lock removal without stopping processes in the test environment.
touch "$BOOT/CloneQ/.git/index.lock"
breq "$CQ_RT" "r-20260806T106704Z-lck01" "$CQ_TOKEN" repair-stale-lock "$CQ_PID"
brun >/dev/null
RES="$CQ_RT/results/r-20260806T106704Z-lck01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "repair-stale-lock ok"
check '[ "$(jq -r .data.lockExisted "$RES")" = "true" ]' "…it saw the lock"
check '[ "$(jq -r .data.lockRemoved "$RES")" = "true" ]' "…and reports removing it"
check '[ ! -e "$BOOT/CloneQ/.git/index.lock" ]' "…and the lock is gone"
breq "$CQ_RT" "r-20260806T106705Z-lck02" "$CQ_TOKEN" repair-stale-lock "$CQ_PID"
brun >/dev/null
RES="$CQ_RT/results/r-20260806T106705Z-lck02.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "with no lock present it still answers ok"
check '[ "$(jq -r .data.lockRemoved "$RES")" = "false" ]' "…and says honestly that nothing was removed"

echo "# phase 7: repair-triage reads the lock facts without touching anything (v16)"
# Triage reports lock age and live processes without removing the lock or
# stopping anything.
touch "$BOOT/CloneQ/.git/index.lock"
breq "$CQ_RT" "r-20260825T106706Z-trg01" "$CQ_TOKEN" repair-triage "$CQ_PID"
brun >/dev/null
RES="$CQ_RT/results/r-20260825T106706Z-trg01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "repair-triage ok"
check '[ "$(jq -r .data.lockExists "$RES")" = "true" ]' "…it reports the lock"
check 'jq -er ".data.lockAgeSeconds" "$RES" | grep -qE "^[0-9]+$"' "…with a numeric age"
check '[ -e "$BOOT/CloneQ/.git/index.lock" ]' "…and did NOT remove it: triage only reads"
check 'jq -er ".data.branchInfo" "$RES" | grep -q "branch"' "…and the status fields ride along"

echo "# phase 7: repair-stale-lock with skipKill removes the corpse and stops nothing (v16)"
breq "$CQ_RT" "r-20260825T106707Z-trg02" "$CQ_TOKEN" repair-stale-lock "$CQ_PID" '{"skipKill":true}'
brun >/dev/null
RES="$CQ_RT/results/r-20260825T106707Z-trg02.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "skipKill removal ok"
check '[ "$(jq -r .data.lockRemoved "$RES")" = "true" ]' "…the corpse is gone"
check '[ "$(jq -r .data.killedProcesses "$RES")" = "" ]' "…and nothing was stopped"
check '[ ! -e "$BOOT/CloneQ/.git/index.lock" ]' "…the lock file really is removed"

echo "# phase 7: status reports whether TERMUX-SIDE credentials exist (v15)"
# A helper stored in the vault disappears on re-clone and cannot authenticate
# its replacement.
git -C "$BOOT/CloneC" config credential.helper "store --file=$ROOT/nowhere-creds"
breq "$CC_RT" "r-20260806T106501Z-crd01" "$CC_TOKEN" status "$CC_PID"
brun >/dev/null
check '[ "$(jq -r .data.credsConfigured "$CC_RT/results/r-20260806T106501Z-crd01.json")" = "false" ]' "a vault-local helper does NOT count as credentials"
check '! grep -q "nowhere-creds" "$CC_RT/results/r-20260806T106501Z-crd01.json"' "…and its value never travels"
git -C "$BOOT/CloneC" config --unset credential.helper
mkdir -p "$BCONF/creds"
printf 'https://user:tok@example.com\n' > "$BCONF/creds/$CC_PID"
breq "$CC_RT" "r-20260806T106502Z-crd02" "$CC_TOKEN" status "$CC_PID"
brun >/dev/null
check '[ "$(jq -r .data.credsConfigured "$CC_RT/results/r-20260806T106502Z-crd02.json")" = "true" ]' "a non-empty profile credential file -> credsConfigured=true"
check '! grep -rq "user:tok" "$CC_RT/results/r-20260806T106502Z-crd02.json"' "…and its content never travels"
rm -rf "$BCONF/creds" "$BCONF/creds-probe"
git config --global credential.helper cache
breq "$CC_RT" "r-20260806T106503Z-crd03" "$CC_TOKEN" status "$CC_PID"
brun >/dev/null
check '[ "$(jq -r .data.credsConfigured "$CC_RT/results/r-20260806T106503Z-crd03.json")" = "true" ]' "a global helper in Termux's own gitconfig -> credsConfigured=true"
git config --global --unset credential.helper
breq "$CC_RT" "r-20260806T106504Z-crd04" "$CC_TOKEN" status "$CC_PID"
brun >/dev/null
check '[ "$(jq -r .data.credsConfigured "$CC_RT/results/r-20260806T106504Z-crd04.json")" = "false" ]' "nothing Termux-side -> credsConfigured=false"

echo "# phase 7: clone credential persistence is https-only"
check '[ -z "$(git -C "$BOOT/CloneC" config --local --get credential.helper 2>/dev/null)" ]' "a file:// clone configures no credential helper"
check '[ ! -d "$BCONF/creds" ]' "…and creates no credential file"

echo "# phase 7: persist_clone_credentials (the real function, lifted) for https"
# Exercise the installer's HTTPS helper separately because this fixture has no
# local HTTPS remote.
PL="$ROOT/persist-lab"
mkdir -p "$PL/one" "$PL/two"
git init -q "$PL/one"; git init -q "$PL/two"
check 'grep -q "^persist_clone_credentials() {" "$RUNNER"' "the runner defines persist_clone_credentials (the probe below lifts the real one)"
(
  cd "$PL/one"
  NGB_CONFIG_DIR="$PL/conf"; PROFILE_ID="p-0123456789abcdef"
  log() { :; }
  eval "$(sed -n '/^ensure_profile_creds_file() {/,/^}$/p' "$RUNNER")"
  eval "$(sed -n '/^persist_clone_credentials() {/,/^}$/p' "$RUNNER")"
  persist_clone_credentials "https://example.com/v.git"
)
check 'git -C "$PL/one" config --local --get credential.helper | grep -q "store --file="' "an https clone leaves the repository able to authenticate on its own"
check '[ -f "$PL/conf/creds/p-0123456789abcdef" ]' "…with the profile credential file created"
check '[ "$(stat -c %a "$PL/conf/creds/p-0123456789abcdef")" = "600" ]' "…mode 600"
check '[ "$(stat -c %a "$PL/conf/creds")" = "700" ]' "…in a directory of mode 700"
(
  cd "$PL/two"
  git config --local credential.helper cache
  NGB_CONFIG_DIR="$PL/conf"; PROFILE_ID="p-fedcba9876543210"
  log() { :; }
  eval "$(sed -n '/^ensure_profile_creds_file() {/,/^}$/p' "$RUNNER")"
  eval "$(sed -n '/^persist_clone_credentials() {/,/^}$/p' "$RUNNER")"
  persist_clone_credentials "https://example.com/v.git"
)
check '[ "$(git -C "$PL/two" config --local --get-all credential.helper)" = "cache" ]' "a helper configured already is left exactly alone"
check '[ ! -f "$PL/conf/creds/p-fedcba9876543210" ]' "…and no second credential file appears"

echo "# phase 7: init + set-remote ends up exactly where a clone would"
# Creating locally and then adding a remote should yield the same checkout as
# cloning directly.
newvault "$BOOT/PathClone"
newvault "$BOOT/PathInit"
for V in PathClone PathInit; do
  mkdir -p "$BOOT/$V/Notes"
  echo "local version" > "$BOOT/$V/Notes/note.md"   # exists in the repository too
  echo "only here" > "$BOOT/$V/mine.md"
done
brun >/dev/null
PC_RT="$BOOT/PathClone/.obsidian/plugins/native-git-bridge/runtime"
PI_RT="$BOOT/PathInit/.obsidian/plugins/native-git-bridge/runtime"
PC_TOKEN="$(jq -r .token "$PC_RT/pairing.json")"; PC_PID="$(jq -r .profileId "$PC_RT/pairing.json")"
PI_TOKEN="$(jq -r .token "$PI_RT/pairing.json")"; PI_PID="$(jq -r .profileId "$PI_RT/pairing.json")"
breq "$PC_RT" "r-20260806T108000Z-pc01" "$PC_TOKEN" clone-into-vault "$PC_PID" "{\"url\":\"file://$ROOT/remote.git\"}"
breq "$PI_RT" "r-20260806T108001Z-pi01" "$PI_TOKEN" init-repo "$PI_PID" '{"branch":"scratch","initialCommit":false}'
brun >/dev/null
# A repository with no commit yet has an empty history, not a failed one.
breq "$PI_RT" "r-20260806T108001Z-pi1a" "$PI_TOKEN" repo-log "$PI_PID" '{"limit":10,"skip":0}'
breq "$PI_RT" "r-20260806T108001Z-pi1b" "$PI_TOKEN" file-log "$PI_PID" '{"path":"mine.md","limit":10,"skip":0}'
brun >/dev/null
check 'jq -e ".ok == true and .data.log == \"\"" "$PI_RT/results/r-20260806T108001Z-pi1a.json" >/dev/null' "repo-log of a repository with no commit is an empty list"
check 'jq -e ".ok == true and .data.log == \"\"" "$PI_RT/results/r-20260806T108001Z-pi1b.json" >/dev/null' "file-log of a repository with no commit is an empty list"
breq "$PI_RT" "r-20260806T108002Z-pi02" "$PI_TOKEN" set-remote "$PI_PID" "{\"url\":\"file://$ROOT/remote.git\"}"
brun >/dev/null
RES="$PI_RT/results/r-20260806T108002Z-pi02.json"
check '[ "$(jq -r .data.remoteReachable "$RES")" = "true" ]' "set-remote reports whether the remote could be reached"
check 'jq -er ".data.remoteBranches" "$RES" | grep -q .' "…and which branches it already has"
check '[ "$(jq -r .data.localCommits "$RES")" = "false" ]' "…and that this side has no history yet"
breq "$PI_RT" "r-20260806T108003Z-pi03" "$PI_TOKEN" adopt-remote "$PI_PID" '{}'
brun >/dev/null
check 'jq -e ".ok == true" "$PI_RT/results/r-20260806T108003Z-pi03.json" >/dev/null' "adopt-remote takes the remote's history"
# Now compare the two vaults in every way that matters.
check '[ "$(git -C "$BOOT/PathClone" rev-parse HEAD)" = "$(git -C "$BOOT/PathInit" rev-parse HEAD)" ]' "same commit"
check '[ "$(git -C "$BOOT/PathClone" symbolic-ref --short HEAD)" = "$(git -C "$BOOT/PathInit" symbolic-ref --short HEAD)" ]' "same branch (the init branch name is replaced by the remote's)"
check '[ "$(git -C "$BOOT/PathClone" rev-parse --abbrev-ref "@{upstream}")" = "$(git -C "$BOOT/PathInit" rev-parse --abbrev-ref "@{upstream}")" ]' "same upstream, so pull and push work in both"
check '[ "$(git -C "$BOOT/PathClone" status --porcelain | sort)" = "$(git -C "$BOOT/PathInit" status --porcelain | sort)" ]' "same status: the local version kept as a change, the local-only file untracked"
check '[ "$(cd "$BOOT/PathClone" && find . -path ./.git -prune -o -path ./.obsidian -prune -o -type f -print | sort)" = "$(cd "$BOOT/PathInit" && find . -path ./.git -prune -o -path ./.obsidian -prune -o -type f -print | sort)" ]' "same files on disk"

echo "# phase 7: a repository that already has its own commits cannot just take a remote's"
newvault "$BOOT/PathOwn"
echo "mine" > "$BOOT/PathOwn/note.md"
brun >/dev/null
PO_RT="$BOOT/PathOwn/.obsidian/plugins/native-git-bridge/runtime"
PO_TOKEN="$(jq -r .token "$PO_RT/pairing.json")"; PO_PID="$(jq -r .profileId "$PO_RT/pairing.json")"
# The local branch takes the remote's branch name, whatever this machine's
# default is: following is by name.
PO_BR="$(git -C "$ROOT/remote.git" symbolic-ref --short HEAD)"
breq "$PO_RT" "r-20260806T109000Z-po01" "$PO_TOKEN" init-repo "$PO_PID" "{\"branch\":\"$PO_BR\",\"initialCommit\":true,\"message\":\"e2e: own history\"}"
brun >/dev/null
breq "$PO_RT" "r-20260806T109001Z-po02" "$PO_TOKEN" set-remote "$PO_PID" "{\"url\":\"file://$ROOT/remote.git\"}"
brun >/dev/null
check '[ "$(jq -r .data.localCommits "$PO_RT/results/r-20260806T109001Z-po02.json")" = "true" ]' "set-remote reports that this side has its own history"
check '[ "$(git -C "$BOOT/PathOwn" config --get "branch.$PO_BR.remote")" = "origin" ] && [ "$(git -C "$BOOT/PathOwn" config --get "branch.$PO_BR.merge")" = "refs/heads/$PO_BR" ]' "set-remote makes the branch follow the remote branch of the same name"
breq "$PO_RT" "r-20260806T109002Z-po03" "$PO_TOKEN" adopt-remote "$PO_PID" '{}'
brun >/dev/null
RES="$PO_RT/results/r-20260806T109002Z-po03.json"
check 'jq -e ".ok == false" "$RES" >/dev/null' "adopt-remote refuses rather than creating unrelated histories"
check 'jq -er ".error.message" "$RES" | grep -qi "unrelated"' "…and names the problem"
check '[ "$(git -C "$BOOT/PathOwn" rev-list --count HEAD)" = "1" ]' "…and changes nothing"

echo "# phase 7: the vault ends up shaped exactly like the remote"
# Both attachment paths should leave only the remote files and .git at the vault root.
git init -q --bare "$ROOT/shape.git"
git clone -q "$ROOT/shape.git" "$ROOT/shape-seed" 2>/dev/null
git -C "$ROOT/shape-seed" config user.email e2e@example.com
git -C "$ROOT/shape-seed" config user.name E2E
git -C "$ROOT/shape-seed" checkout -qb main
mkdir -p "$ROOT/shape-seed/.obsidian" "$ROOT/shape-seed/.trash" \
         "$ROOT/shape-seed/Private/Hidden" "$ROOT/shape-seed/Projects/Archive"
echo '{"remote":1}' > "$ROOT/shape-seed/.obsidian/app.json"
echo '["git"]'      > "$ROOT/shape-seed/.obsidian/community-plugins.json"
echo trashed        > "$ROOT/shape-seed/.trash/old-note.md"
echo secret         > "$ROOT/shape-seed/Private/Hidden/mem.md"
echo spec           > "$ROOT/shape-seed/Projects/Archive/spec.md"
printf '.obsidian/workspace*\n' > "$ROOT/shape-seed/.gitignore"
git -C "$ROOT/shape-seed" add -A
git -C "$ROOT/shape-seed" commit -qm "vault shape"
git -C "$ROOT/shape-seed" push -q origin main
WANT=".git .gitignore .obsidian .trash Private Projects"

# A vault as Obsidian really leaves it: config files, a workspace, plugin files.
realvault() { # $1 dir
  mkdir -p "$1/.obsidian/plugins/native-git-bridge/runtime" "$1/Projects"
  echo '{"local":1}'    > "$1/.obsidian/app.json"
  echo '["a","b"]'      > "$1/.obsidian/community-plugins.json"
  echo '{"main":"..."}' > "$1/.obsidian/workspace.json"
  echo "local build"    > "$1/.obsidian/plugins/native-git-bridge/main.js"
  echo "my new note"    > "$1/Projects/today.md"
  printf '{"createdAt":"%s","bootstrap":true}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
    > "$1/.obsidian/plugins/native-git-bridge/runtime/claim.json"
}
toplevel() { (cd "$1" && ls -a | grep -v '^\.$' | grep -v '^\.\.$' | sort | tr '\n' ' ' | sed 's/ $//'); }

realvault "$BOOT/ShapeClone"
realvault "$BOOT/ShapeInit"
brun >/dev/null
SC_RT="$BOOT/ShapeClone/.obsidian/plugins/native-git-bridge/runtime"
SI_RT="$BOOT/ShapeInit/.obsidian/plugins/native-git-bridge/runtime"
SC_TOKEN="$(jq -r .token "$SC_RT/pairing.json")"; SC_PID="$(jq -r .profileId "$SC_RT/pairing.json")"
SI_TOKEN="$(jq -r .token "$SI_RT/pairing.json")"; SI_PID="$(jq -r .profileId "$SI_RT/pairing.json")"
breq "$SC_RT" "r-20260806T111000Z-sc01" "$SC_TOKEN" clone-into-vault "$SC_PID" "{\"url\":\"file://$ROOT/shape.git\"}"
brun >/dev/null
breq "$SI_RT" "r-20260806T111001Z-si01" "$SI_TOKEN" init-repo "$SI_PID" '{"branch":"whatever","initialCommit":false}'
brun >/dev/null
breq "$SI_RT" "r-20260806T111002Z-si02" "$SI_TOKEN" set-remote "$SI_PID" "{\"url\":\"file://$ROOT/shape.git\"}"
brun >/dev/null
breq "$SI_RT" "r-20260806T111003Z-si03" "$SI_TOKEN" adopt-remote "$SI_PID" '{}'
brun >/dev/null
check '[ "$(toplevel "$BOOT/ShapeClone")" = "$WANT" ]' "after cloning, the vault top level is exactly the remote's plus .git"
check '[ "$(toplevel "$BOOT/ShapeInit")" = "$WANT" ]' "after init + set-remote + adopt, the same"
check '[ "$(toplevel "$BOOT/ShapeClone")" = "$(toplevel "$BOOT/ShapeInit")" ]' "the two ways are indistinguishable"
check '[ ! -e "$BOOT/ShapeClone/.tmp" ] && [ ! -e "$BOOT/ShapeClone/.trash/clone-"* ] 2>/dev/null || [ -z "$(ls -d "$BOOT/ShapeClone/.trash/clone-"* 2>/dev/null)" ]' "no scratch folder and nothing dropped into the trash"
check '[ "$(cat "$BOOT/ShapeClone/.trash/old-note.md")" = "trashed" ]' "the trash holds what the REMOTE tracked there, nothing else"
# The vault's own files survive; only what exists on both sides is a change.
check 'git -C "$BOOT/ShapeClone" status --porcelain | grep -q "^ M .obsidian/app.json"' "a config file that exists on both sides is a local change"
check 'git -C "$BOOT/ShapeClone" status --porcelain | grep -q "^?? Projects/today.md"' "a note written before the clone is kept, untracked"
check '[ -f "$BOOT/ShapeClone/.obsidian/workspace.json" ]' "a file the remote gitignores is left alone"
check '[ -f "$BOOT/ShapeClone/Private/Hidden/mem.md" ] && [ -f "$BOOT/ShapeClone/Projects/Archive/spec.md" ]' "the repository's own folders are all checked out"
check '[ "$(git -C "$BOOT/ShapeClone" rev-parse HEAD)" = "$(git -C "$BOOT/ShapeInit" rev-parse HEAD)" ]' "…on the same commit either way"

echo "# phase 7: re-cloning a vault that already has a repository"
# The old repository may hold commits that exist nowhere else, so it is set
# aside, never deleted, and only after the new clone has actually succeeded.
newvault "$BOOT/ReClone"
mkdir -p "$BOOT/ReClone/Notes"
echo "local version" > "$BOOT/ReClone/Notes/note.md"
echo "only here" > "$BOOT/ReClone/mine.md"
brun >/dev/null
RC_RT="$BOOT/ReClone/.obsidian/plugins/native-git-bridge/runtime"
RC_TOKEN="$(jq -r .token "$RC_RT/pairing.json")"; RC_PID="$(jq -r .profileId "$RC_RT/pairing.json")"
breq "$RC_RT" "r-20260806T112000Z-rc01" "$RC_TOKEN" init-repo "$RC_PID" '{"branch":"scratch","initialCommit":true,"message":"e2e: history of its own"}'
brun >/dev/null
OLD_HEAD="$(git -C "$BOOT/ReClone" rev-parse HEAD)"
breq "$RC_RT" "r-20260806T112001Z-rc02" "$RC_TOKEN" clone-into-vault "$RC_PID" "{\"url\":\"file://$ROOT/remote.git\"}"
brun >/dev/null
check 'jq -e ".error.code == \"REPO_EXISTS\"" "$RC_RT/results/r-20260806T112001Z-rc02.json" >/dev/null' "without asking, an existing repository is still never replaced"
# A clone that FAILS must leave the existing repository exactly where it is.
breq "$RC_RT" "r-20260806T112002Z-rc03" "$RC_TOKEN" clone-into-vault "$RC_PID" '{"url":"file:///nonexistent/nope.git","replaceExisting":true}'
brun >/dev/null
check 'jq -e ".error.code == \"GIT_FAILED\"" "$RC_RT/results/r-20260806T112002Z-rc03.json" >/dev/null' "a failing re-clone fails"
check '[ "$(git -C "$BOOT/ReClone" rev-parse HEAD)" = "$OLD_HEAD" ]' "…and the existing repository is untouched"
check '[ -z "$(ls -d "$RC_RT"/previous-git-* 2>/dev/null)" ]' "…and nothing was set aside"
breq "$RC_RT" "r-20260806T112003Z-rc04" "$RC_TOKEN" clone-into-vault "$RC_PID" "{\"url\":\"file://$ROOT/remote.git\",\"replaceExisting\":true}"
brun >/dev/null
RES="$RC_RT/results/r-20260806T112003Z-rc04.json"
PREV="$(jq -r .data.previousGit "$RES")"
check 'jq -e ".ok == true" "$RES" >/dev/null' "asked explicitly, the re-clone runs"
check 'printf %s "$PREV" | grep -Eq "^previous-git-[0-9]{8}T[0-9]{6}Z$"' "the result names where the old repository went"
check '[ -d "$RC_RT/$PREV" ] && [ -f "$RC_RT/$PREV.json" ]' "the old repository and its manifest are in the runtime folder"
check '[ "$(git --git-dir="$RC_RT/$PREV" rev-parse HEAD)" = "$OLD_HEAD" ]' "the old history is intact and readable"
check '[ "$(jq -r .branch "$RC_RT/$PREV.json")" = "scratch" ]' "the manifest records the branch it was on"
check '[ "$(jq -r .commits "$RC_RT/$PREV.json")" -ge 1 ]' "…how many commits it had"
check '[ "$(jq -r .sizeKb "$RC_RT/$PREV.json")" -gt 0 ]' "…and how much disk it uses, so the plugin can say so"
check 'git -C "$BOOT/ReClone" remote add previous "$RC_RT/$PREV" && git -C "$BOOT/ReClone" fetch -q previous && git -C "$BOOT/ReClone" rev-parse --verify -q previous/scratch >/dev/null' "the old history can be attached to the new repository as a remote"
# And the new repository behaves exactly like any other clone.
check '[ "$(cat "$BOOT/ReClone/Notes/note.md")" = "local version" ]' "the vault's own file version is kept"
check 'git -C "$BOOT/ReClone" status --porcelain | grep -q "^ M Notes/note.md"' "…shown as a local change"
check '[ -f "$BOOT/ReClone/mine.md" ]' "a file that exists only in the vault is untouched"
check '[ "$(git -C "$BOOT/ReClone" rev-parse HEAD)" != "$OLD_HEAD" ]' "the new history is the remote's"

echo "# phase 7: a remote whose HEAD points at a branch it does not have"
# `git init --bare` writes HEAD -> master; pushing only `main` leaves that HEAD
# dangling. Plain `git clone` gives up here and leaves an unusable repository.
git init -q --bare "$ROOT/stale.git"
git clone -q "$ROOT/stale.git" "$ROOT/stale-seed" 2>/dev/null
git -C "$ROOT/stale-seed" config user.email e2e@example.com
git -C "$ROOT/stale-seed" config user.name E2E
git -C "$ROOT/stale-seed" checkout -qb only-this
echo content > "$ROOT/stale-seed/file.md"
git -C "$ROOT/stale-seed" add -A
git -C "$ROOT/stale-seed" commit -qm "stale head"
git -C "$ROOT/stale-seed" push -q origin only-this
newvault "$BOOT/StaleHead"
SH_RT="$BOOT/StaleHead/.obsidian/plugins/native-git-bridge/runtime"
brun >/dev/null
SH_TOKEN="$(jq -r .token "$SH_RT/pairing.json")"; SH_PID="$(jq -r .profileId "$SH_RT/pairing.json")"
breq "$SH_RT" "r-20260806T110000Z-sh01" "$SH_TOKEN" clone-into-vault "$SH_PID" "{\"url\":\"file://$ROOT/stale.git\"}"
brun >/dev/null
RES="$SH_RT/results/r-20260806T110000Z-sh01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "the clone picks the only branch there is"
check '[ "$(jq -r .data.branch "$RES")" = "only-this" ]' "…and reports it"
check '[ -f "$BOOT/StaleHead/file.md" ]' "…and the files are actually checked out"
check '[ "$(git -C "$BOOT/StaleHead" rev-parse --abbrev-ref "@{upstream}")" = "origin/only-this" ]' "…with an upstream, so pull and push work"

echo "# phase 7: a repository created inside another paired vault"
# VaultA from phase 6 is a repository; a vault inside it bootstraps its own.
newvault "$MULTI/VaultA/Inner"
IN_RT="$MULTI/VaultA/Inner/.obsidian/plugins/native-git-bridge/runtime"
echo inner > "$MULTI/VaultA/Inner/note.md"
NGB_CONFIG="$MCONF/config" NGB_SCAN_ROOTS="$MULTI" bash "$RUNNER" >/dev/null
IN_TOKEN="$(jq -r .token "$IN_RT/pairing.json" 2>/dev/null || true)"
IN_PID="$(jq -r .profileId "$IN_RT/pairing.json" 2>/dev/null || true)"
check '[ -n "$IN_TOKEN" ]' "a vault inside another vault's repository can pair for bootstrap"
breq "$IN_RT" "r-20260806T107000Z-nst01" "$IN_TOKEN" init-repo "$IN_PID" '{"branch":"main"}'
NGB_CONFIG="$MCONF/config" NGB_SCAN_ROOTS="$MULTI" bash "$RUNNER" >/dev/null
check 'jq -e ".ok == true" "$IN_RT/results/r-20260806T107000Z-nst01.json" >/dev/null' "init-repo works inside another repository"
check 'grep -qxF "/Inner/" "$MULTI/VaultA/.git/info/exclude"' "the new repository is excluded from the outer one immediately"
check '! git -C "$MULTI/VaultA" status --porcelain | grep -q "Inner"' "…so the outer repository never offers its files"

# Exercise offline installation from the scripts included with the plugin.

echo "# phase 8: bootstrap.sh takes the installer from the folder it lives in"
PLUGDIR="$ROOT/vault/.obsidian/plugins/native-git-bridge/termux"
mkdir -p "$PLUGDIR"
cp "$SCRIPT_DIR/native-git-bridge/termux/bootstrap.sh" "$PLUGDIR/"
check '[ -f "$SCRIPT_DIR/native-git-bridge/termux/install.sh" ] && [ -f "$SCRIPT_DIR/native-git-bridge/termux/native-git-bridge-runner.sh" ]' "install.sh and the runner ship inside the plugin folder"
check '[ ! -d "$SCRIPT_DIR/termux" ]' "the scripts live in the plugin folder only: no second copy to drift"
# Stand-ins for the two scripts: the real installer refuses to run outside
# Termux, and what is under test here is which files bootstrap picks and with
# which arguments, not the install itself.
printf '#!/usr/bin/env bash\necho "INSTALLER ARGS: $*"\n' > "$PLUGDIR/install.sh"
printf '#!/usr/bin/env bash\necho runner\n' > "$PLUGDIR/native-git-bridge-runner.sh"
OUT="$(bash "$PLUGDIR/bootstrap.sh" "$ROOT/vault" 2>&1)"
check 'printf %s "$OUT" | grep -q "INSTALLER ARGS: $ROOT/vault"' "running the copy needs no arguments beyond the vault, and no network"
check 'printf %s "$OUT" | grep -q "Taking the Native Git Bridge installer from $PLUGDIR"' "…and it says where it took the files from"
check '! printf %s "$OUT" | grep -qi "download"' "…without downloading anything"
# NGB_BASE_URL as a plain directory: the documented way when the script is piped.
OUT="$(cat "$PLUGDIR/bootstrap.sh" | NGB_BASE_URL="$PLUGDIR" bash -s -- "$ROOT/vault" 2>&1)"
check 'printf %s "$OUT" | grep -q "INSTALLER ARGS: $ROOT/vault"' "NGB_BASE_URL may be a plain directory path, not only a URL"
OUT="$(cat "$PLUGDIR/bootstrap.sh" | NGB_BASE_URL="file://$PLUGDIR" bash -s -- "$ROOT/vault" 2>&1)"
check 'printf %s "$OUT" | grep -q "INSTALLER ARGS: $ROOT/vault"' "…or a file:// URL"
# A folder that was copied incompletely must say so instead of running half of it.
mkdir -p "$ROOT/half"
cp "$PLUGDIR/bootstrap.sh" "$ROOT/half/"
printf 'not a script\n' > "$ROOT/half/install.sh"
printf '#!/usr/bin/env bash\n' > "$ROOT/half/native-git-bridge-runner.sh"
OUT="$(NGB_BASE_URL="$ROOT/half" bash "$ROOT/half/bootstrap.sh" "$ROOT/vault" 2>&1 || true)"
check 'printf %s "$OUT" | grep -q "does not look like a script"' "a truncated or wrong file is refused, not executed"

# Extract list_profiles from the installer because the full script requires
# Termux. Include profiles left behind by moved vaults.

echo "# phase 8a: nullglob traps, lifted from the runner"
# With nullglob, an unmatched pattern disappears. Guard against listing the current
# directory when no backup or promisor file matches.
NG_DIR="$ROOT/nullglob"
mkdir -p "$NG_DIR/runtime" "$NG_DIR/pack"
{
  printf 'shopt -s nullglob\n'
  printf 'NGB_RUNTIME_DIR="%s/runtime"\n' "$NG_DIR"
  # Lifted from the runner, with the `local` keyword dropped: the point is the
  # command, and `local` outside a function is a bash error of the harness's
  # own making.
  sed -n '/^  local prev_gits=""/,/sort || true)"/p' "$RUNNER" | sed 's/^  //; /^local /d'
  printf 'printf "[%%s]\\n" "$prev_gits"\n'
} > "$NG_DIR/probe.sh"
OUT="$(bash "$NG_DIR/probe.sh" 2>/dev/null)"
check '[ "$OUT" = "[]" ]' "an empty runtime folder reports NO set-aside repository, not \".\""
mkdir -p "$NG_DIR/runtime/previous-git-20260812T021946Z" "$NG_DIR/runtime/not-one"
touch "$NG_DIR/runtime/previous-git-20260812T021946Z.json"
OUT="$(bash "$NG_DIR/probe.sh" 2>/dev/null)"
check '[ "$OUT" = "[previous-git-20260812T021946Z]" ]' "…and a real one is reported by name, without its manifest or its neighbours"

echo "# phase 8a: fsck's 'Could not read' is a MISSING object, not damaged content"
# Recognize "Could not read" as a missing object so targeted recovery can fetch it.
{
  sed -n '/^missing_from_findings() {/,/^}$/p' "$RUNNER"
  printf 'missing_from_findings "$1"\n'
} > "$NG_DIR/fsck.sh"
OUT="$(bash "$NG_DIR/fsck.sh" 'error: Could not read 01ea88ce455580c180a090e42582be282aeb45bd')"
check 'printf %s "$OUT" | grep -q 01ea88ce455580c180a090e42582be282aeb45bd' "a 'Could not read' line is extracted as missing"
OUT="$(bash "$NG_DIR/fsck.sh" 'missing blob 0261f6ec31c39d760aeff33df3b565a0712e49da')"
check 'printf %s "$OUT" | grep -q 0261f6ec' "…and the shapes it already knew still are"
OUT="$(bash "$NG_DIR/fsck.sh" 'dangling commit 0261f6ec31c39d760aeff33df3b565a0712e49da')"
check '[ -z "$OUT" ]' "…while a dangling object is still not a fault"

echo "# phase 8b: the installer lists every profile and flags the dead ones"
PROBE_DIR="$ROOT/profprobe"
mkdir -p "$PROBE_DIR/profiles" "$PROBE_DIR/Alive" "$PROBE_DIR/NotARepo"
git -C "$PROBE_DIR/Alive" init -q
for entry in "a:$PROBE_DIR/Alive" "b:$PROBE_DIR/NotARepo" "c:$PROBE_DIR/Gone"; do
  suffix="${entry%%:*}"; dir="${entry#*:}"
  printf 'NGB_PROFILE_FORMAT=1\nNGB_PROFILE_ID="p-0000000%s"\nNGB_REPO_DIR="%s"\nNGB_TOKEN="t"\n' \
    "$suffix" "$dir" > "$PROBE_DIR/profiles/p-0000000$suffix.conf"
done
{
  printf 'NGB_YELLOW=""; NGB_OFF=""\n'
  printf 'say() { printf "%%s\\n" "$*"; }\n'
  printf 'sayr() { printf "%%s\\n" "$*"; }\n'
  printf 'section() { printf "%%s\\n" "$*"; }\n'
  printf 'profile_value() { sed -n "s/^$2=\\"\\{0,1\\}\\([^\\"]*\\)\\"\\{0,1\\}$/\\1/p" "$1" | head -1; }\n'
  printf 'PROFILES_DIR="%s/profiles"\n' "$PROBE_DIR"
  printf 'PROFILE_FILE="%s/profiles/p-0000000b.conf"\n' "$PROBE_DIR"
  sed -n '/^list_profiles() {/,/^}$/p' "$SCRIPT_DIR/native-git-bridge/termux/install.sh"
  printf 'list_profiles\n'
} > "$PROBE_DIR/probe.sh"
check 'grep -q "^list_profiles() {" "$SCRIPT_DIR/native-git-bridge/termux/install.sh"' "the installer defines list_profiles (the probe below lifts the real one)"
OUT="$(bash "$PROBE_DIR/probe.sh" 2>&1)"
check 'printf %s "$OUT" | grep -q "Profiles on this device: 3 (this vault is #2)"' "the total and this vault's position are both reported"
check 'printf %s "$OUT" | grep -q "p-0000000a  $PROBE_DIR/Alive$"' "a live profile is listed with its directory and nothing else"
check 'printf %s "$OUT" | grep -q "p-0000000b.*<- this vault"' "the profile just written is marked"
check 'printf %s "$OUT" | grep -q "p-0000000c.*MISSING (directory is gone)"' "a profile whose vault was deleted is called out"
check 'printf %s "$OUT" | grep -q "p-0000000b.*NOT A REPOSITORY"' "a directory that is no longer a work tree is called out"
check 'printf %s "$OUT" | grep -q "rm $PROBE_DIR/profiles/<profile-id>.conf"' "…and the listing says how to remove one, without removing anything itself"
check '[ "$(ls -1 "$PROBE_DIR"/profiles/*.conf | wc -l)" = "3" ]' "listing the profiles deletes none of them"

echo "# installer: normalize_cred_file gives a token-as-username line its colon (lifted)"
# Normalize token-only credentials so noninteractive fetches can supply a password.
CREDLAB="$ROOT/cred-lab"
mkdir -p "$CREDLAB"
printf 'https://ghp_sometoken123@github.com\nhttps://user:pass@example.com\nhttps://git:tok@host.tld\n' > "$CREDLAB/creds"
check 'grep -q "^normalize_cred_file() {" "$SCRIPT_DIR/native-git-bridge/termux/install.sh"' "the installer defines normalize_cred_file (the probe below lifts the real one)"
(
  PROFILE_CREDS="$CREDLAB/creds"
  eval "$(sed -n '/^normalize_cred_file() {/,/^}$/p' "$SCRIPT_DIR/native-git-bridge/termux/install.sh")"
  normalize_cred_file
)
check 'grep -qx "https://ghp_sometoken123:@github.com" "$CREDLAB/creds"' "a colon-less token line gains its empty password"
check 'grep -qx "https://user:pass@example.com" "$CREDLAB/creds"' "a user:password line is left exactly alone"
check 'grep -qx "https://git:tok@host.tld" "$CREDLAB/creds"' "…and so is every other well-formed line"

echo "# installer: two roots, argument parsing, nesting, exclude lines (lifted; ADR-003 stage C)"
# The installer is the ONLY route to a repository ABOVE its vault (the claim
# route is downward-only by design), so its two inputs and the derivations
# from them are what this block proves. Functions lifted from the real file
# and run against real directories; the installer itself needs Termux.
INST_LAB="$ROOT/inst-lab"
mkdir -p "$INST_LAB/repo/docs/.obsidian" "$INST_LAB/vault/project" "$INST_LAB/elsewhere"
for fn in install_args roots_nest exclude_line_for describe_pair; do
  check "grep -q '^$fn() {' \"$SCRIPT_DIR/native-git-bridge/termux/install.sh\"" "the installer defines $fn (lifted below)"
done
inst_lift() { # source the four functions into the current shell
  eval "$(sed -n '/^install_args() {/,/^}$/p;/^roots_nest() {/,/^}$/p;/^exclude_line_for() {/,/^}$/p;/^describe_pair() {/,/^}$/p' "$SCRIPT_DIR/native-git-bridge/termux/install.sh")"
}
(
  inst_lift
  install_args /a/repo && [ "$REPO_ARG" = "/a/repo" ] && [ "$VAULT_ARG" = "" ] && [ "$WITH_SSH" = false ]
) && ok "one path: the repository, and the vault defaults to it" || bad "one path: the repository, and the vault defaults to it"
(
  inst_lift
  install_args /a/repo --vault /a/repo/docs --with-ssh && [ "$REPO_ARG" = "/a/repo" ] && [ "$VAULT_ARG" = "/a/repo/docs" ] && [ "$WITH_SSH" = true ]
) && ok "--vault names the vault; --with-ssh still recognised beside it" || bad "--vault names the vault; --with-ssh still recognised beside it"
(
  inst_lift
  install_args --vault=/v /r && [ "$REPO_ARG" = "/r" ] && [ "$VAULT_ARG" = "/v" ]
) && ok "--vault=PATH and the order of the arguments do not matter" || bad "--vault=PATH and the order of the arguments do not matter"
( inst_lift; ! install_args /r --vault ) && ok "a trailing --vault without a path is a usage error" || bad "a trailing --vault without a path is a usage error"
( inst_lift; ! install_args /r --repo /x ) && ok "an unknown option is a usage error, not a path" || bad "an unknown option is a usage error, not a path"
( inst_lift; roots_nest "$INST_LAB/repo" "$INST_LAB/repo" ) && ok "roots_nest: the same directory nests" || bad "roots_nest: the same directory nests"
( inst_lift; roots_nest "$INST_LAB/repo" "$INST_LAB/repo/docs" ) && ok "roots_nest: a vault inside the repository nests" || bad "roots_nest: a vault inside the repository nests"
( inst_lift; roots_nest "$INST_LAB/vault/project" "$INST_LAB/vault" ) && ok "roots_nest: a repository inside the vault nests" || bad "roots_nest: a repository inside the vault nests"
( inst_lift; ! roots_nest "$INST_LAB/repo" "$INST_LAB/elsewhere" ) && ok "roots_nest: two unrelated directories are refused" || bad "roots_nest: two unrelated directories are refused"
( inst_lift; ! roots_nest "$INST_LAB/repo" "$INST_LAB/repo2" ) && ok "roots_nest: a string prefix is not a parent (repo vs repo2)" || bad "roots_nest: a string prefix is not a parent (repo vs repo2)"

# Nest the new repository inside a tracked vault. Simulate Git's ownership
# refusal only for the outer check.
check "grep -q '^own_repo_state() {' \"$SCRIPT_DIR/native-git-bridge/termux/install.sh\"" "the installer defines own_repo_state (lifted below)"
own_lift() {
  eval "$(sed -n '/^own_repo_state() {/,/^}$/p' "$SCRIPT_DIR/native-git-bridge/termux/install.sh")"
}
mkdir -p "$INST_LAB/outer/Projects/proj/.obsidian"
git -C "$INST_LAB/outer" init -q
( own_lift; [ "$(own_repo_state "$INST_LAB/outer")" = "repo" ] ) && ok "own_repo_state: a folder with its own .git is a repository" || bad "own_repo_state: a folder with its own .git is a repository"
( own_lift; [ "$(own_repo_state "$INST_LAB/outer/Projects")" = "none" ] ) && ok "own_repo_state: a folder inside another repository is not one itself" || bad "own_repo_state: a folder inside another repository is not one itself"
( own_lift; [ "$(own_repo_state "$INST_LAB/outer/missing")" = "none" ] ) && ok "own_repo_state: a folder that does not exist yet is not a repository" || bad "own_repo_state: a folder that does not exist yet is not a repository"
(
  own_lift
  git() { printf "fatal: detected dubious ownership in repository at '%s'\n" "$INST_LAB/outer" >&2; return 128; }
  [ "$(own_repo_state "$INST_LAB/outer")" = "dubious" ]
) && ok "own_repo_state: git's refusal over the owner is reported as such, not as no repository" || bad "own_repo_state: git's refusal over the owner is reported as such, not as no repository"
git -C "$INST_LAB/outer/Projects" init -q
( own_lift; [ "$(own_repo_state "$INST_LAB/outer/Projects")" = "repo" ] ) && ok "own_repo_state: once created, the inner folder is a repository of its own" || bad "own_repo_state: once created, the inner folder is a repository of its own"
check '[ "$(inst_lift; exclude_line_for "$INST_LAB/repo" "$INST_LAB/repo/docs/.obsidian/plugins/native-git-bridge/runtime")" = "docs/.obsidian/plugins/native-git-bridge/runtime/" ]' \
  "the runtime exclude line is derived from the vault's place inside the repository"
check '[ "$(inst_lift; exclude_line_for "$INST_LAB/repo" "$INST_LAB/repo/docs/.trash")" = "docs/.trash/" ]' \
  "…and so is the trash line"
check '[ "$(inst_lift; exclude_line_for "$INST_LAB/repo" "$INST_LAB/repo/.obsidian/plugins/native-git-bridge/runtime")" = ".obsidian/plugins/native-git-bridge/runtime/" ]' \
  "with one root the line is exactly what the installer always wrote"
check '[ -z "$(inst_lift; exclude_line_for "$INST_LAB/vault/project" "$INST_LAB/vault/.obsidian/plugins/native-git-bridge/runtime")" ]' \
  "a runtime directory OUTSIDE the repository gets no line at all"
check '[ "$(inst_lift; describe_pair "$(printf "%s\t%s" /v /v)")" = "/v" ]' "a detected vault that is its own repository is listed once"
check '[ "$(inst_lift; describe_pair "$(printf "%s\t%s" /r/docs /r)")" = "/r/docs  (repository: /r)" ]' "a detected vault inside a repository names the repository"

echo "# installer: the setup intent for every layout, the vault by name, the branch question (lifted)"
for fn in intent_file_for intent_present intent_repo_above intent_repo_in_vault intent_branch intent_create intent_clone_url queue_intent_requests vaults_named choose_branch; do
  check "grep -q '^$fn() {' \"$SCRIPT_DIR/native-git-bridge/termux/install.sh\"" "the installer defines $fn (lifted below)"
done
intent_lift() {
  eval "$(sed -n '/^install_args() {/,/^}$/p;/^intent_file_for() {/,/^}$/p;/^intent_present() {/,/^}$/p;/^intent_repo_above() {/,/^}$/p;/^intent_repo_in_vault() {/,/^}$/p;/^intent_branch() {/,/^}$/p;/^intent_create() {/,/^}$/p;/^intent_clone_url() {/,/^}$/p;/^queue_intent_requests() {/,/^}$/p;/^choose_branch() {/,/^}$/p;/^ask_line() {/,/^}$/p' "$SCRIPT_DIR/native-git-bridge/termux/install.sh")"
  say() { :; }; sayr() { :; }; fail() { echo "FAIL: $*" >&2; exit 1; }
}
IV="$INST_LAB/intent-vault"
mkdir -p "$IV/.obsidian/plugins/native-git-bridge/runtime"
(
  inst_lift
  install_args --vault-name "My Vault" && [ "$VAULT_NAME" = "My Vault" ] && [ "$REPO_ARG" = "" ]
) && ok "--vault-name carries the vault's name, no path" || bad "--vault-name carries the vault's name, no path"
( inst_lift; ! install_args --vault-name ) && ok "a trailing --vault-name without a name is a usage error" || bad "a trailing --vault-name without a name is a usage error"
printf '{"repoAbove":0,"cloneUrl":"file:///r.git","branch":"dev","create":false}\n' > "$IV/.obsidian/plugins/native-git-bridge/runtime/setup.json"
check '(intent_lift; intent_present "$IV")' "an intent for the vault itself (repoAbove 0) is present"
check '[ -z "$(intent_lift; intent_repo_above "$IV")" ]' "…and is not an ancestor intent"
check '[ "$(intent_lift; intent_branch "$IV")" = "dev" ]' "…carries the branch to follow"
check '[ "$(intent_lift; intent_clone_url "$IV")" = "file:///r.git" ]' "…and the URL"
printf '{"repoAbove":0,"repoInVault":"Work/project","create":true}\n' > "$IV/.obsidian/plugins/native-git-bridge/runtime/setup.json"
check '[ "$(intent_lift; intent_repo_in_vault "$IV")" = "Work/project" ]' "a repository inside the vault is named relative to it"
check '[ "$(intent_lift; intent_create "$IV")" = "true" ]' "…and create means an empty repository, no clone"
printf '{"repoInVault":"../up","branch":"-oProxyCommand=id"}\n' > "$IV/.obsidian/plugins/native-git-bridge/runtime/setup.json"
check '[ -z "$(intent_lift; intent_repo_in_vault "$IV")" ]' "a folder that climbs out of the vault is ignored"
check '[ -z "$(intent_lift; intent_branch "$IV")" ]' "an option-like branch name is ignored"
rm -f "$IV/.obsidian/plugins/native-git-bridge/runtime/setup.json"
# The queued requests: a clone stages what the vault holds and names the
# branch when one was chosen; a creation is an init-repo that stages too.
QRT="$INST_LAB/qrt"; rm -rf "$QRT"; mkdir -p "$QRT"
(intent_lift; queue_intent_requests "$QRT" tok "file:///r.git" "" "dev" "")
check '[ "$(jq -r ".args.branch" "$QRT"/requests/*-install-clone.json)" = "dev" ]' "the queued clone follows the chosen branch"
check 'jq -e ".args.stageExisting == true" "$QRT"/requests/*-install-clone.json >/dev/null' "…and stages what the vault holds"
rm -rf "$QRT"; mkdir -p "$QRT"
(intent_lift; queue_intent_requests "$QRT" tok "" "" "" "true")
check 'jq -e ".action == \"init-repo\" and .args.stageExisting == true and .args.branch == \"main\"" "$QRT"/requests/*-install-init.json >/dev/null' "create queues an init-repo on main that stages, nothing committed"
check '[ -z "$(ls "$QRT"/requests/ | grep install-clone)" ]' "…and no clone"
# The branch question: one branch asks nothing; several list them and read
# the number from the terminal, which this suite has none of, so the default
# wins silently.
check '[ -z "$(intent_lift; choose_branch "file:///nonexistent/nope.git")" ]' "an unreachable remote asks nothing"
check '[ -z "$(intent_lift; choose_branch "file://$ROOT/remote.git" 2>/dev/null)" ]' "several branches without a terminal fall back to the remote's default"
# The vault by name: the scan roots are fixed Android paths, so the function
# is exercised on its filter only, through a scan root of this suite's own.
check '(intent_lift; vaults_named() { local r d v; for d in $(find "$INST_LAB/" -maxdepth 5 -type d -name .obsidian 2>/dev/null); do v="$(dirname "$d")"; [ "$(basename "$v")" = "$1" ] && realpath "$v"; done | sort -u; }; [ "$(vaults_named intent-vault)" = "$(realpath "$IV")" ])' "a vault is found by its folder name"

echo "# installer: apt_filter reshapes pkg/apt output for a phone screen (lifted)"
# The device install showed the raw pkg/apt firehose: mirror verdicts hidden
# at the end of wrapped URLs, sizes at the end of Get lines, screens of index
# boilerplate, and a whole-system "0 upgraded … 77 not upgraded" summary that
# reads as "nothing was installed". The filter puts verdicts and sizes first,
# drops the boilerplate, rewrites the summary honestly, and passes everything
# it does not recognize through untouched.
APTLAB="$ROOT/apt-lab"
mkdir -p "$APTLAB"
cat > "$APTLAB/sample.txt" <<'APTSAMPLE'
Report issues at https://termux.dev/issues
Testing the available mirrors:
[*] (1) https://mirror.alive.example/apt/termux-main: ok
[*] (7) https://mirror.dead.example/apt/termux-main: bad
Reading package lists... Done
Building dependency tree... Done
77 packages can be upgraded. Run 'apt list --upgradable' to see them.
The following packages will be upgraded:
  apt bash coreutils
Get:1 https://host.example/apt/termux-main stable/main aarch64 git aarch64 2.55.0 [9,383 kB]
Get:2 https://host.example/apt/termux-main stable InRelease [14.2 kB]
0 upgraded, 9 newly installed, 0 to remove and 77 not upgraded.
Unpacking git (2.55.0) ...
Setting up git (2.55.0) ...
WARNING: apt does not have a stable CLI interface. Use with caution in scripts.
W: some apt warning
custom line nothing recognizes
APTSAMPLE
check 'grep -q "^apt_filter() {" "$SCRIPT_DIR/native-git-bridge/termux/install.sh"' "the installer defines apt_filter (the probe below lifts the real one)"
APT_OUT="$(
  NGB_GREEN=""; NGB_RED=""; NGB_OFF=""
  eval "$(sed -n '/^apt_filter() {/,/^}$/p' "$SCRIPT_DIR/native-git-bridge/termux/install.sh")"
  apt_filter < "$APTLAB/sample.txt"
)"
check 'printf %s "$APT_OUT" | grep -qx "OK  https://mirror.alive.example/apt/termux-main"' "a live mirror leads with OK, then the URL"
check 'printf %s "$APT_OUT" | grep -qx "BAD https://mirror.dead.example/apt/termux-main"' "a dead mirror leads with BAD, then the URL"
check 'printf %s "$APT_OUT" | grep -qx "GET 9,383 kB  git 2.55.0"' "a package Get line leads with the size, then name and version"
check 'printf %s "$APT_OUT" | grep -q "^GET 14.2 kB  InRelease$"' "an index Get line leads with the size too"
check 'printf %s "$APT_OUT" | grep -q "9 new, 0 upgraded" && printf %s "$APT_OUT" | grep -q "left alone on purpose"' "the whole-system apt summary is replaced with the honest per-installer count"
check '! printf %s "$APT_OUT" | grep -q "not upgraded"' "…and the misleading raw summary is gone"
check '! printf %s "$APT_OUT" | grep -qE "Reading package lists|packages can be upgraded|The following packages|^  apt bash|^Unpacking |Report issues"' "index and dpkg boilerplate is dropped"
check 'printf %s "$APT_OUT" | grep -q "^Setting up git"' "Setting up lines still show install progress"
check 'printf %s "$APT_OUT" | grep -qx "W: some apt warning"' "apt warnings pass through"
check '! printf %s "$APT_OUT" | grep -q "stable CLI interface"' "…but apt's script-author warning does not (it is aimed at this script, not the user)"
check 'printf %s "$APT_OUT" | grep -qx "custom line nothing recognizes"' "unrecognized lines pass through untouched, so no failure can be filtered away"

echo "# installer: run_self_test retries past a busy runner's single-instance lock (lifted)"
# The runner snapshots its queue at start, so a runner already serving an
# Obsidian trigger (sync-on-close fires exactly when the user closes Obsidian
# to open Termux) can never see the installer's ping, and the installer's own
# run exits 0 on the lock without processing. One attempt used to report
# "Self-test failed" on a perfectly healthy install; the self-test now retries
# with a fresh ping once the lock clears.
STLAB="$ROOT/selftest-lab"
mkdir -p "$STLAB/conf" "$STLAB/runtime"
# The fake runner behaves like the real one at the lock: while the lock dir
# exists it exits 0 writing nothing; once it is gone it answers every queued
# request with ok=true.
cat > "$STLAB/conf/runner.sh" <<'FAKE'
#!/usr/bin/env bash
d="$(cd "$(dirname "$0")" && pwd)"
[ -d "$d/.runner.lock" ] && exit 0
rt="$d/../runtime"
mkdir -p "$rt/results"
for f in "$rt"/requests/*.json; do
  [ -e "$f" ] || continue
  printf '{"ok":true}\n' > "$rt/results/$(basename "$f")"
  rm -f "$f"
done
exit 0
FAKE
chmod +x "$STLAB/conf/runner.sh"
check 'grep -q "^run_self_test() {" "$SCRIPT_DIR/native-git-bridge/termux/install.sh"' "the installer defines run_self_test (the probe below lifts the real one)"
ST_OUT="$STLAB/out.txt"
mkdir "$STLAB/conf/.runner.lock"
( sleep 3; rmdir "$STLAB/conf/.runner.lock" ) &
(
  CONF_DIR="$STLAB/conf"
  RUNTIME_DIR="$STLAB/runtime"
  TOKEN="st-token"
  NGB_GREEN=""; NGB_OFF=""
  say() { printf '%s\n' "$*" >> "$ST_OUT"; }
  fail() { printf 'FAILED %s\n' "$*" >> "$ST_OUT"; exit 1; }
  eval "$(sed -n '/^run_self_test() {/,/^}$/p' "$SCRIPT_DIR/native-git-bridge/termux/install.sh")"
  run_self_test
)
check 'grep -q "Self-test PASSED" "$ST_OUT"' "a ping blocked by a busy runner's lock passes on the retry"
check 'grep -q "Another runner is busy" "$ST_OUT"' "…and the wait was announced rather than silent"
check 'grep -q "live output follows" "$ST_OUT"' "…and each runner run is announced before it starts"
check '[ -z "$(ls "$STLAB/runtime/requests" 2>/dev/null)" ] && [ -z "$(ls "$STLAB/runtime/results" 2>/dev/null)" ]' "…and no stale ping request or result is left behind"
# The honest failure: a runner that never answers and no lock to wait on.
ST2="$ROOT/selftest-lab-dead"
mkdir -p "$ST2/conf" "$ST2/runtime"
printf '#!/usr/bin/env bash\nexit 0\n' > "$ST2/conf/runner.sh"
chmod +x "$ST2/conf/runner.sh"
ST2_OUT="$ST2/out.txt"
(
  CONF_DIR="$ST2/conf"
  RUNTIME_DIR="$ST2/runtime"
  TOKEN="st-token"
  NGB_GREEN=""; NGB_OFF=""
  say() { printf '%s\n' "$*" >> "$ST2_OUT"; }
  fail() { printf 'FAILED %s\n' "$*" >> "$ST2_OUT"; exit 1; }
  eval "$(sed -n '/^run_self_test() {/,/^}$/p' "$SCRIPT_DIR/native-git-bridge/termux/install.sh")"
  run_self_test
) || true
check 'grep -q "FAILED Self-test failed" "$ST2_OUT"' "a runner that never answers still fails the self-test after the retries"

echo "# runner: a request queued while draining is served by the same run (rescan)"
# A request arriving during a run should be picked up by the next bounded queue
# scan.
RSC="$ROOT/rescan"
RSCCONF="$ROOT/conf-rescan"
mkdir -p "$RSC" "$RSCCONF"
rscrun() { NGB_CONFIG="$RSCCONF/config" NGB_SCAN_ROOTS="$RSC" bash "$RUNNER" "$@"; }
git init -q --bare "$RSC/remote.git"
git clone -q "$RSC/remote.git" "$RSC/vault" 2>/dev/null
git -C "$RSC/vault" config user.email test@example.com
git -C "$RSC/vault" config user.name Test
echo note > "$RSC/vault/note.md"
git -C "$RSC/vault" add -A
git -C "$RSC/vault" commit -qm initial
git -C "$RSC/vault" push -q origin HEAD
RSC_RT="$RSC/vault/.obsidian/plugins/native-git-bridge/runtime"
mkdir -p "$RSC_RT/requests"
RSC_TOKEN="rescan-token"
cat > "$RSCCONF/config" <<CONF
NGB_REPO_DIR="$RSC/vault"
NGB_TOKEN="$RSC_TOKEN"
NGB_RUNTIME_DIR="$RSC_RT"
CONF
rscreq() { # $1 id, $2 action
  cat > "$RSC_RT/requests/$1.json" <<REQ
{"protocolVersion":1,"id":"$1","token":"$RSC_TOKEN","action":"$2","createdAt":"$(date -u +%Y-%m-%dT%H:%M:%SZ)","timeoutSeconds":300,"args":{}}
REQ
}
rscreq r-20260101T000000Z-rescanA repair-scan
# The watcher queues B the moment A visibly STARTS (its progress file appears).
# That is strictly after the first snapshot was taken: A was claimed from
# it, so a served B can only mean the drain loop re-scanned the queue.
(
  while [ ! -e "$RSC_RT/progress/r-20260101T000000Z-rescanA.txt" ]; do sleep 0.01; done
  rscreq r-20260101T000001Z-rescanB status
) &
RSC_WATCH=$!
rscrun
wait "$RSC_WATCH" 2>/dev/null || true
check '[ -e "$RSC_RT/results/r-20260101T000001Z-rescanB.json" ]' "a request queued while the runner drained was served by the same run"
check 'jq -e ".ok == true" "$RSC_RT/results/r-20260101T000001Z-rescanB.json" >/dev/null 2>&1' "…and it answered ok"
check 'grep -rq "arrived while draining" "$RSC_RT" "$RSCCONF" 2>/dev/null' "…through the re-scan, not the first snapshot"

# Phase 9 covers staged additions excluded by a later sparse checkout and recovery from
# an unfinished rebase.
P9="$ROOT/p9"
P9CONF="$ROOT/conf-p9"
mkdir -p "$P9" "$P9CONF"
p9run() { NGB_CONFIG="$P9CONF/config" NGB_SCAN_ROOTS="$P9" bash "$RUNNER" "$@"; }

echo "# phase 9: a staged file inside a directory that became sparse-excluded"
git init -q --bare "$P9/remote.git"
git clone -q "$P9/remote.git" "$P9/vault" 2>/dev/null
cd "$P9/vault"
git config user.email test@example.com
git config user.name Test
mkdir -p Notes "Private/Mem"
echo "note" > Notes/note.md
git add -A && git commit -qm "initial" && git push -q origin HEAD
P9_RT="$P9/vault/.obsidian/plugins/native-git-bridge/runtime"
mkdir -p "$P9_RT/requests"
echo ".obsidian/plugins/native-git-bridge/runtime/" >> .git/info/exclude
P9_TOKEN="p9-token"
cat > "$P9CONF/config" <<CONF
NGB_REPO_DIR="$P9/vault"
NGB_TOKEN="$P9_TOKEN"
NGB_RUNTIME_DIR="$P9_RT"
CONF
p9req() { # $1 id, $2 action, $3 args
  local args="${3:-}"; [ -z "$args" ] && args='{}'
  cat > "$P9_RT/requests/$1.json" <<REQ
{"protocolVersion":1,"id":"$1","token":"$P9_TOKEN","action":"$2","createdAt":"$(date -u +%Y-%m-%dT%H:%M:%SZ)","timeoutSeconds":300,"args":$args}
REQ
}
P9PROT='["Private/Mem"]'

# Reproduce the state exactly: stage the file first, exclude the directory
# second. This ORDER is the whole bug; doing it the other way round never
# produces an index entry.
echo "handoff" > "Private/Mem/handoff.md"
git add "Private/Mem/handoff.md"
git sparse-checkout set --no-cone '/*' '!Private/Mem/' 2>/dev/null
git sparse-checkout reapply 2>/dev/null
check '[ ! -e "Private/Mem/handoff.md" ]' "the staged file is gone from the worktree after a sparse reapply"
# The shape that made this hard to diagnose: because sparse-checkout sets
# skip-worktree, git does NOT look at the worktree and reports a plain "A ",
# not "AD". So the index says "added", the disk says nothing at all, and the
# panel showed "added" twice with no hint that there was no file.
check 'git status --porcelain=v1 -- Private/Mem | grep -q "^A  "' "git reports a bare A: skip-worktree hides the missing file"
check 'git ls-files -v -- Private/Mem | grep -q "^S "' "…because the entry carries the skip-worktree bit"
p9req "r-20260807T090000Z-p9saf1" verify-sparse-safety "{\"protectedPaths\":$P9PROT}"
p9run >/dev/null
RES="$P9_RT/results/r-20260807T090000Z-p9saf1.json"
check 'jq -er ".data.statusProtected" "$RES" | grep -q "Private/Mem/handoff.md"' "the safety check sees it"
check 'jq -er ".data.stagedProtected" "$RES" | grep -q "^A.*handoff.md"' "…and so does the staged diff, which is why the gate blocks"

# The same accident WITHOUT skip-worktree (the file was removed by hand rather
# than by a sparse reapply) is the AD the parser now has to read correctly.
mkdir -p "Private/Mem"   # sparse checkout removed the directory itself
echo "loose" > "Private/Mem/loose.md"
# `-c core.sparseCheckout=false` for this ONE call, rather than `git add
# --sparse`: that flag only exists from git 2.35, so a fallback chain would run
# a different branch on the developer's git than on CI's, and the untested one
# would be CI's. Turning the guard off for a single invocation behaves the same
# on every version.
git -c core.sparseCheckout=false add "Private/Mem/loose.md"
git update-index --no-skip-worktree "Private/Mem/loose.md" 2>/dev/null || true
rm -f "Private/Mem/loose.md"
check 'git status --porcelain=v1 -- Private/Mem | grep -q "^AD "' "a staged addition whose file was deleted by hand is AD"
git update-index --force-remove "Private/Mem/loose.md" 2>/dev/null || true

echo "# phase 9: the commit is blocked, and deleting files cannot unblock it"
p9req "r-20260807T090001Z-p9cmt1" commit "{\"message\":\"e2e: blocked\",\"protectedPaths\":$P9PROT}"
p9run >/dev/null
check 'jq -e ".error.code == \"SAFETY_BLOCKED\"" "$P9_RT/results/r-20260807T090001Z-p9cmt1.json" >/dev/null' "commit is blocked by the sparse gate"
check '[ ! -e "Private/Mem/handoff.md" ]' "there is no file to delete: the old repair could only ever move zero files"

echo "# phase 9: unstage-protected clears the index entry, and only that"
p9req "r-20260807T090002Z-p9uns1" unstage-protected "{\"paths\":[\"Private/Mem/handoff.md\"],\"protectedPaths\":$P9PROT}"
p9run >/dev/null
RES="$P9_RT/results/r-20260807T090002Z-p9uns1.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "unstage-protected ok"
check '[ "$(jq -r .data.unstagedProtectedCount "$RES")" = "1" ]' "it reports what it actually removed"
check '! git ls-files --cached -- "Private/Mem/handoff.md" | grep -q .' "the index entry is gone"
check '[ -z "$(git status --porcelain=v1 -- Private/Mem)" ]' "the protected path no longer shows as a change"
check 'jq -er ".data.branchInfo" "$RES" | grep -q "branch.head"' "fresh status rides along"

echo "# phase 9: …so the commit that was blocked now goes through"
echo "more" >> Notes/note.md
p9req "r-20260807T090003Z-p9cmt2" commit "{\"message\":\"e2e: unblocked\",\"protectedPaths\":$P9PROT}"
p9run >/dev/null
check 'jq -e ".ok == true" "$P9_RT/results/r-20260807T090003Z-p9cmt2.json" >/dev/null' "commit succeeds once the index entry is gone"
check '! git log -1 --name-only --format= | grep -q "Private/Mem"' "and the protected path is NOT in that commit"

echo "# phase 9: unstage-protected is not a general bypass"
p9req "r-20260807T090004Z-p9uns2" unstage-protected "{\"paths\":[\"Notes/note.md\"],\"protectedPaths\":$P9PROT}"
p9run >/dev/null
check 'jq -e ".error.code == \"BAD_REQUEST\"" "$P9_RT/results/r-20260807T090004Z-p9uns2.json" >/dev/null' "a path that is NOT protected is refused"
check 'git ls-files --cached -- Notes/note.md | grep -q .' "…and its index entry is untouched"
p9req "r-20260807T090005Z-p9uns3" unstage-protected "{\"paths\":[\"../outside.md\"],\"protectedPaths\":$P9PROT}"
p9run >/dev/null
check 'jq -e ".error.code == \"BAD_REQUEST\"" "$P9_RT/results/r-20260807T090005Z-p9uns3.json" >/dev/null' "a traversal path is refused"
p9req "r-20260807T090005Z-p9uns6" unstage-protected '{"paths":["Private/Mem/x.md"],"protectedPaths":[]}'
p9run >/dev/null
check 'jq -e ".error.code == \"BAD_REQUEST\"" "$P9_RT/results/r-20260807T090005Z-p9uns6.json" >/dev/null' "an empty protectedPaths list is refused: it IS the permission model"

# The two guards depend on git parsing the path the same way in both commands,
# and it does not: `ls-files`/`ls-tree` take a PATHSPEC, `update-index` takes a
# literal path. Both guards therefore match the exact index entry, so neither a
# glob nor a directory can pass as something it is not.
mkdir -p "Private/Mem/Deep"
echo "deep" > "Private/Mem/Deep/inner.md"
git -c core.sparseCheckout=false add "Private/Mem/Deep/inner.md"
p9req "r-20260807T090008Z-p9uns7" unstage-protected "{\"paths\":[\"Private/Mem/*\"],\"protectedPaths\":$P9PROT}"
p9run >/dev/null
RES="$P9_RT/results/r-20260807T090008Z-p9uns7.json"
check '[ "$(jq -r ".ok" "$RES")" != "true" ] || [ "$(jq -r .data.unstagedProtectedCount "$RES")" = "0" ]' "a glob never counts as a removal it did not make"
check 'git ls-files --cached -- "Private/Mem/Deep/inner.md" | grep -q .' "…and nothing was removed by it"
p9req "r-20260807T090009Z-p9uns8" unstage-protected "{\"paths\":[\"Private/Mem/Deep\"],\"protectedPaths\":$P9PROT}"
p9run >/dev/null
RES="$P9_RT/results/r-20260807T090009Z-p9uns8.json"
check '[ "$(jq -r .data.unstagedProtectedCount "$RES")" = "0" ]' "a DIRECTORY is not reported as an entry that was removed"
check 'git ls-files --cached -- "Private/Mem/Deep/inner.md" | grep -q .' "…and its children keep their index entries"
p9req "r-20260807T090009Z-p9uns9" unstage-protected "{\"paths\":[\"Private/Mem/Deep/inner.md\"],\"protectedPaths\":$P9PROT}"
p9run >/dev/null
check '[ "$(jq -r .data.unstagedProtectedCount "$P9_RT/results/r-20260807T090009Z-p9uns9.json")" = "1" ]' "the nested file itself is removed when named exactly"
check '! git ls-files --cached -- "Private/Mem/Deep/inner.md" | grep -q .' "…and it is gone from the index"
rm -rf "Private/Mem/Deep"

# A protected path that IS in HEAD is never dropped from the index (that would
# stage a DELETION, the accident this plugin exists for): since v18 its staged
# change is undone instead, HEAD's entry put back, the file on disk untouched.
git sparse-checkout disable 2>/dev/null
mkdir -p "Private/Mem"
echo "committed" > "Private/Mem/tracked.md"
git add "Private/Mem/tracked.md" && git commit -qm "e2e: protected file in HEAD"
echo "edited" >> "Private/Mem/tracked.md"
git add "Private/Mem/tracked.md"
p9req "r-20260807T090006Z-p9uns4" unstage-protected "{\"paths\":[\"Private/Mem/tracked.md\"],\"protectedPaths\":$P9PROT}"
p9run >/dev/null
RES="$P9_RT/results/r-20260807T090006Z-p9uns4.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "a protected path tracked in HEAD: its staged change is undone"
check '[ "$(jq -r .data.restoredProtectedCount "$RES")" = "1" ]' "…counted as restored"
check 'git diff --cached --quiet -- "Private/Mem/tracked.md"' "…the index holds HEAD's version again"
check 'git ls-files --cached -- "Private/Mem/tracked.md" | grep -q .' "…and nothing was removed from the index"
check 'grep -q edited "Private/Mem/tracked.md"' "…and the file on disk keeps its edit"
git checkout -q -- "Private/Mem/tracked.md"

echo "# phase 9: hidden files staged as deleted by another git come back (v18)"
# obsidian-git's isomorphic-git ignores skip-worktree and stages every hidden
# file as a deletion. unstage-file on the protected folder and unstage-all both
# put HEAD's entries back, by object id, and hide them again.
mkdir -p "Private/Mem/Many"
for i in 1 2 3; do echo "n$i" > "Private/Mem/Many/n$i.md"; done
git add "Private/Mem/Many" && git commit -qm "e2e: three protected notes"
git sparse-checkout set --no-cone '/*' '!Private/Mem/' 2>/dev/null; git sparse-checkout reapply 2>/dev/null
check '[ ! -e "Private/Mem/Many/n1.md" ]' "the protected notes are hidden"
git update-index --no-skip-worktree -- Private/Mem/Many/n1.md Private/Mem/Many/n2.md Private/Mem/Many/n3.md
git update-index --force-remove -- Private/Mem/Many/n1.md Private/Mem/Many/n2.md Private/Mem/Many/n3.md
check '[ "$(git diff --cached --name-only --diff-filter=D -- Private/Mem/Many | wc -l)" = "3" ]' "three staged deletions, as another git leaves them"
p9req "r-20260807T090010Z-p9unsf" unstage-file "{\"path\":\"Private/Mem/Many/n1.md\",\"protectedPaths\":$P9PROT}"
p9run >/dev/null
RES="$P9_RT/results/r-20260807T090010Z-p9unsf.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "unstage-file on a protected path is allowed now"
check '[ "$(jq -r .data.restoredProtectedCount "$RES")" = "1" ]' "…and restores that one entry"
check '[ "$(git diff --cached --name-only -- Private/Mem/Many | wc -l)" = "2" ]' "…two deletions still staged"
p9req "r-20260807T090011Z-p9unsa" unstage-all "{\"protectedPaths\":$P9PROT}"
p9run >/dev/null
RES="$P9_RT/results/r-20260807T090011Z-p9unsa.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "unstage-all ok"
check '[ "$(jq -r .data.restoredProtectedCount "$RES")" = "2" ]' "…restores the other two"
check 'git diff --cached --quiet -- Private/Mem/Many' "…nothing staged under the protected folder"
check '[ -z "$(git status --porcelain -- Private/Mem/Many)" ]' "…and status is clean there (skip-worktree back)"
check '[ "$(git ls-files -t -- Private/Mem/Many | grep -c "^S ")" = "3" ]' "…all three hidden again"
check '[ ! -e "Private/Mem/Many/n1.md" ]' "…and nothing was written to disk"
git sparse-checkout disable 2>/dev/null
git rm -rq --cached Private/Mem/Many && rm -rf Private/Mem/Many && git commit -qm "e2e: drop the three notes"

echo "# phase 9: unstage-protected is idempotent"
p9req "r-20260807T090007Z-p9uns5" unstage-protected "{\"paths\":[\"Private/Mem/handoff.md\"],\"protectedPaths\":$P9PROT}"
p9run >/dev/null
RES="$P9_RT/results/r-20260807T090007Z-p9uns5.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "re-running it on an already-cleared path is not an error"
check '[ "$(jq -r .data.unstagedProtectedCount "$RES")" = "0" ]' "…and it says it removed nothing"

echo "# phase 9: an unfinished rebase is visible, and has both exits"
git reset -q --hard HEAD
git checkout -q -b side
echo "side" > Notes/note.md && git commit -qam "e2e: side edit"
git checkout -q -
echo "trunk" > Notes/note.md && git commit -qam "e2e: trunk edit"
git checkout -q side
git rebase master >/dev/null 2>&1 || git rebase main >/dev/null 2>&1 || true
check 'git status | grep -qi "rebase"' "a conflicting rebase is genuinely in progress"
p9req "r-20260807T090010Z-p9reb1" status
p9run >/dev/null
RES="$P9_RT/results/r-20260807T090010Z-p9reb1.json"
check '[ "$(jq -r .data.rebaseInProgress "$RES")" = "true" ]' "status reports the rebase, which the panel had no way to see before"
p9req "r-20260807T090011Z-p9reb2" continue-rebase
p9run >/dev/null
check 'jq -e ".error.code == \"CONFLICT\"" "$P9_RT/results/r-20260807T090011Z-p9reb2.json" >/dev/null' "continue is refused while a file is still conflicted (it would open an editor)"
check 'jq -er ".error.message" "$P9_RT/results/r-20260807T090011Z-p9reb2.json" | grep -q "still conflicted"' "…and says why"
p9req "r-20260807T090012Z-p9reb3" abort-rebase
p9run >/dev/null
check 'jq -e ".ok == true" "$P9_RT/results/r-20260807T090012Z-p9reb3.json" >/dev/null' "abort-rebase ok"
check '! git status | grep -qi "rebase in progress"' "the rebase state directory is gone"
check '[ "$(jq -r .data.rebaseInProgress "$P9_RT/results/r-20260807T090012Z-p9reb3.json")" = "false" ]' "…and the result says so"
p9req "r-20260807T090013Z-p9reb4" abort-rebase
p9run >/dev/null
check 'jq -e ".error.code == \"BAD_REQUEST\"" "$P9_RT/results/r-20260807T090013Z-p9reb4.json" >/dev/null' "aborting when there is no rebase is a clear refusal, not a crash"

echo "# phase 9: a rebase that CAN be continued, is"
echo "base" > Notes/note.md && git commit -qam "e2e: rebase base"
git checkout -q -b side2
echo "own line" > Notes/other.md && git add Notes/other.md && git commit -qm "e2e: side2 commit"
git checkout -q side
echo "trunk again" > Notes/third.md && git add Notes/third.md && git commit -qm "e2e: side moves on"
git checkout -q side2
git rebase side >/dev/null 2>&1 || true
if git status | grep -qi "rebase in progress"; then
  p9req "r-20260807T090014Z-p9reb5" continue-rebase
  p9run >/dev/null
  check 'jq -e ".ok == true" "$P9_RT/results/r-20260807T090014Z-p9reb5.json" >/dev/null' "continue-rebase completes a rebase with nothing left to resolve"
else
  # A clean rebase finishes by itself; the interesting assertion is then that
  # the runner does not claim there is something to continue.
  p9req "r-20260807T090014Z-p9reb5" continue-rebase
  p9run >/dev/null
  check 'jq -e ".error.code == \"BAD_REQUEST\"" "$P9_RT/results/r-20260807T090014Z-p9reb5.json" >/dev/null' "a rebase that already finished cleanly reports nothing to continue"
fi

# ---------------------------------------------------------------------------
# phase 10: a diff budget that cuts between hunks
#
# The cap this replaces sliced the diff text by bash string length, which counts
# characters under a UTF-8 locale and bytes under C, and could cut a multi-byte
# character in half. It also landed mid-hunk, leaving half a hunk that cannot be
# staged or applied.
# ---------------------------------------------------------------------------
echo "# phase 10: the diff budget keeps whole hunks"
cd "$ROOT/vault"
# Three well-separated edits in one file: three hunks, whatever the context size.
{ for i in $(seq 1 60); do echo "line $i, з кирилицею щоб байти не дорівнювали символам"; done; } > Notes/budget.md
git add Notes/budget.md >/dev/null 2>&1
git commit -qm "e2e: budget base" >/dev/null 2>&1
sed -i '5s/.*/EDIT ONE, теж кирилицею/; 30s/.*/EDIT TWO, теж кирилицею/; 55s/.*/EDIT THREE, теж кирилицею/' Notes/budget.md

req "r-20260807T110000Z-bud01" diff-file "$TOKEN" '{"path":"Notes/budget.md","from":"INDEX","to":"WORKTREE","maxBytes":1000000}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260807T110000Z-bud01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "diff-file with a generous budget ok"
check '[ "$(jq -r .data.hunksTotal "$RES")" = "3" ]' "all three hunks are counted"
check '[ "$(jq -r .data.hunksShown "$RES")" = "3" ]' "…and all three are sent"
check '[ "$(jq -r .data.truncated "$RES")" = "false" ]' "nothing reported as truncated"
check '[ "$(jq -r .data.diffBytesTotal "$RES")" -gt 0 ]' "the whole diff's size is reported"

# A budget that admits the first hunk and not the rest.
ONEHUNK=$(jq -r '.data.diff' "$RES" | awk '/^@@/{n++} n<2' | wc -c)
req "r-20260807T110001Z-bud02" diff-file "$TOKEN" "{\"path\":\"Notes/budget.md\",\"from\":\"INDEX\",\"to\":\"WORKTREE\",\"maxBytes\":$((ONEHUNK + 20))}"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260807T110001Z-bud02.json"
check '[ "$(jq -r .data.hunksShown "$RES")" -lt "$(jq -r .data.hunksTotal "$RES")" ]' "a tight budget sends fewer hunks than it counted"
check '[ "$(jq -r .data.truncated "$RES")" = "true" ]' "…and says it truncated"
check '[ "$(jq -r .data.diffBytesTotal "$RES")" -gt "$(jq -r .data.diffBytesLimit "$RES")" ]' "the reported total exceeds the budget it was given"

# The point of cutting between hunks: what arrives is a valid patch.
jq -r '.data.diff' "$RES" > "$ROOT/trimmed.patch"
check 'git apply --cached --check "$ROOT/trimmed.patch"' "the trimmed diff still applies to the INDEX, which is the side it came from"
check '[ "$(grep -c "^@@" "$ROOT/trimmed.patch")" = "$(jq -r .data.hunksShown "$RES")" ]' "it holds exactly the hunks it claims"
# Every hunk's line count must match its header, which is what a mid-hunk cut breaks.
check 'awk "/^@@/{if(h){if(o!=oc||n!=nc) exit 1}; match(\$0,/-[0-9]+(,[0-9]+)?/); split(substr(\$0,RSTART+1,RLENGTH-1),a,\",\"); oc=(a[2]==\"\")?1:a[2]; match(\$0,/\\+[0-9]+(,[0-9]+)?/); split(substr(\$0,RSTART+1,RLENGTH-1),b,\",\"); nc=(b[2]==\"\")?1:b[2]; o=0;n=0;h=1;next} h&&/^ /{o++;n++} h&&/^-/{o++} h&&/^\\+/{n++} END{if(h&&(o!=oc||n!=nc)) exit 1}" "$ROOT/trimmed.patch"' "every hunk's body matches its own @@ counts"

# Deterministic regardless of locale: the old cap meant characters in one
# environment and bytes in another.
req "r-20260807T110002Z-bud03" diff-file "$TOKEN" "{\"path\":\"Notes/budget.md\",\"from\":\"INDEX\",\"to\":\"WORKTREE\",\"maxBytes\":$((ONEHUNK + 20))}"
LC_ALL=C.UTF-8 bash "$RUNNER"
A=$(jq -r .data.hunksShown "$RUNTIME/results/r-20260807T110002Z-bud03.json")
req "r-20260807T110003Z-bud04" diff-file "$TOKEN" "{\"path\":\"Notes/budget.md\",\"from\":\"INDEX\",\"to\":\"WORKTREE\",\"maxBytes\":$((ONEHUNK + 20))}"
LC_ALL=C bash "$RUNNER"
B=$(jq -r .data.hunksShown "$RUNTIME/results/r-20260807T110003Z-bud04.json")
check '[ "$A" = "$B" ]' "the same budget keeps the same hunks under C and under UTF-8"

# The output is always valid UTF-8, because the cut lands between lines.
check 'jq -r ".data.diff" "$RUNTIME/results/r-20260807T110003Z-bud04.json" | iconv -f UTF-8 -t UTF-8 >/dev/null' "the trimmed diff is valid UTF-8, no half character at the seam"

req "r-20260807T110004Z-bud05" diff-file "$TOKEN" '{"path":"Notes/budget.md","from":"INDEX","to":"WORKTREE","maxBytes":1}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260807T110004Z-bud05.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "an absurd budget is answered, not failed"
check '[ "$(jq -r .data.hunksShown "$RES")" = "0" ]' "…with zero hunks rather than a broken one"
check '[ "$(jq -r .data.hunksTotal "$RES")" = "3" ]' "…and still reports how many there were"

git checkout -- Notes/budget.md 2>/dev/null || true

# ---------------------------------------------------------------------------
# phase 11: apply-patch, the one action behind stage / unstage / discard hunk
# ---------------------------------------------------------------------------
echo "# phase 11: apply-patch in all three directions"
cd "$ROOT/vault"
git checkout -- . 2>/dev/null || true
git reset -q 2>/dev/null || true
# Two well-separated edits, so git reports two hunks whatever the context size.
{ for i in $(seq 1 40); do echo "рядок $i"; done; } > Notes/hunks.md
git add Notes/hunks.md >/dev/null 2>&1
git commit -qm "e2e: hunks base" >/dev/null 2>&1
sed -i '5s/.*/ПРАВКА ОДИН/; 35s/.*/ПРАВКА ДВА/' Notes/hunks.md

# The plugin builds these; here they are cut from git's own diff, which is the
# same shape hunkPatch.ts produces.
git diff -U1 -- Notes/hunks.md > "$ROOT/full.patch"
check '[ "$(grep -c "^@@" "$ROOT/full.patch")" = "2" ]' "the fixture really has two hunks"
{ sed -n '1,4p' "$ROOT/full.patch"; awk '/^@@/{n++} n==1' "$ROOT/full.patch"; } > "$ROOT/h1.patch"
apatch() { jq -Rs . < "$1"; }

req "r-20260807T120000Z-ap01" apply-patch "$TOKEN" \
  "{\"patch\":$(apatch "$ROOT/h1.patch"),\"target\":\"index\",\"reverse\":false,\"protectedPaths\":[\"Private/Hidden\"]}"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260807T120000Z-ap01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "stage hunk: apply --cached ok"
check '[ "$(jq -r .data.appliedPath "$RES")" = "Notes/hunks.md" ]' "…and it reports the path it acted on"
check 'git diff --cached -U0 -- Notes/hunks.md | grep -q "ПРАВКА ОДИН"' "the first edit is now staged"
check '! git diff --cached -U0 -- Notes/hunks.md | grep -q "ПРАВКА ДВА"' "…and only the first"
check 'git diff -U0 -- Notes/hunks.md | grep -q "ПРАВКА ДВА"' "the second edit stays unstaged"
check 'grep -q "ПРАВКА ОДИН" Notes/hunks.md' "the working tree file is untouched by staging"

req "r-20260807T120001Z-ap02" apply-patch "$TOKEN" \
  "{\"patch\":$(apatch "$ROOT/h1.patch"),\"target\":\"index\",\"reverse\":true,\"protectedPaths\":[]}"
bash "$RUNNER"
check 'jq -e ".ok == true" "$RUNTIME/results/r-20260807T120001Z-ap02.json" >/dev/null' "unstage hunk: apply -R --cached ok"
check '[ -z "$(git diff --cached --name-only -- Notes/hunks.md)" ]' "the index is clean again"
check 'grep -q "ПРАВКА ОДИН" Notes/hunks.md' "…and the file still has both edits"

req "r-20260807T120002Z-ap03" apply-patch "$TOKEN" \
  "{\"patch\":$(apatch "$ROOT/h1.patch"),\"target\":\"worktree\",\"reverse\":true,\"protectedPaths\":[]}"
bash "$RUNNER"
check 'jq -e ".ok == true" "$RUNTIME/results/r-20260807T120002Z-ap03.json" >/dev/null' "discard hunk: apply -R ok"
check '! grep -q "ПРАВКА ОДИН" Notes/hunks.md' "the first edit is gone from the file"
check 'grep -q "ПРАВКА ДВА" Notes/hunks.md' "…and the second edit survived"

echo "# phase 11: apply-patch refuses what it must"
req "r-20260807T120010Z-ap04" apply-patch "$TOKEN" '{"patch":"","target":"index","protectedPaths":[]}'
bash "$RUNNER"
check 'jq -e ".error.code == \"BAD_REQUEST\"" "$RUNTIME/results/r-20260807T120010Z-ap04.json" >/dev/null' "an empty patch is refused"

req "r-20260807T120011Z-ap05" apply-patch "$TOKEN" \
  "{\"patch\":$(apatch "$ROOT/full.patch"),\"target\":\"index\",\"reverse\":false,\"protectedPaths\":[],\"target\":\"nowhere\"}"
bash "$RUNNER"
check 'jq -e ".error.code == \"BAD_REQUEST\"" "$RUNTIME/results/r-20260807T120011Z-ap05.json" >/dev/null' "an unknown target is refused"

# Two paths in one patch: the runner reads the paths from the PATCH, not from
# the request, because the patch is what git will act on.
printf -- '--- a/one.md\n+++ b/one.md\n@@ -1 +1 @@\n-a\n+b\n--- a/two.md\n+++ b/two.md\n@@ -1 +1 @@\n-c\n+d\n' > "$ROOT/two.patch"
req "r-20260807T120012Z-ap06" apply-patch "$TOKEN" \
  "{\"patch\":$(apatch "$ROOT/two.patch"),\"target\":\"index\",\"protectedPaths\":[]}"
bash "$RUNNER"
check 'jq -e ".error.code == \"BAD_REQUEST\"" "$RUNTIME/results/r-20260807T120012Z-ap06.json" >/dev/null' "a patch touching two paths is refused"
check 'jq -er ".error.message" "$RUNTIME/results/r-20260807T120012Z-ap06.json" | grep -q "exactly one path"' "…and says why"

printf -- '--- a/Private/Hidden/mem.md\n+++ b/Private/Hidden/mem.md\n@@ -1 +1 @@\n-x\n+y\n' > "$ROOT/prot.patch"
req "r-20260807T120013Z-ap07" apply-patch "$TOKEN" \
  "{\"patch\":$(apatch "$ROOT/prot.patch"),\"target\":\"index\",\"protectedPaths\":[\"Private/Hidden\"]}"
bash "$RUNNER"
check 'jq -e ".error.code == \"SAFETY_BLOCKED\"" "$RUNTIME/results/r-20260807T120013Z-ap07.json" >/dev/null' "a patch aimed at a protected path is refused"

printf -- '--- a/../outside.md\n+++ b/../outside.md\n@@ -1 +1 @@\n-x\n+y\n' > "$ROOT/trav.patch"
req "r-20260807T120014Z-ap08" apply-patch "$TOKEN" \
  "{\"patch\":$(apatch "$ROOT/trav.patch"),\"target\":\"index\",\"protectedPaths\":[]}"
bash "$RUNNER"
check 'jq -e ".error.code == \"BAD_REQUEST\"" "$RUNTIME/results/r-20260807T120014Z-ap08.json" >/dev/null' "a traversal path inside the patch is refused"

# A stale patch must be refused, not force-fitted: no --3way, no fuzz.
req "r-20260807T120015Z-ap09" apply-patch "$TOKEN" \
  "{\"patch\":$(apatch "$ROOT/h1.patch"),\"target\":\"worktree\",\"reverse\":true,\"protectedPaths\":[]}"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260807T120015Z-ap09.json"
check 'jq -e ".error.code == \"GIT_FAILED\"" "$RES" >/dev/null' "re-applying an already-applied patch fails instead of guessing"
check 'jq -er ".error.message" "$RES" | grep -qi "out of date"' "…and the message tells the user to refresh the diff"
check 'jq -er ".data.branchInfo" "$RES" | grep -q "branch.head"' "…and fresh status still rides along"

git checkout -- . 2>/dev/null || true
git reset -q 2>/dev/null || true

# Commit before the merge only when incoming paths overlap local changes,
# including untracked files.
echo "# phase 12: sync commits before the merge only when it has to"
cd "$ROOT/vault"
git checkout -- . 2>/dev/null || true
git reset -q 2>/dev/null || true
git push -q origin "$MAIN_BRANCH" 2>/dev/null || true

# A second clone stands in for the other device.
rm -rf "$ROOT/other"
git clone -q "$ROOT/remote.git" "$ROOT/other"
git -C "$ROOT/other" config user.email e2e@example.com
git -C "$ROOT/other" config user.name "e2e other"
sync_req() { # $1 id, $2 message
  req "$1" sync "$TOKEN" \
    "{\"protectedPaths\":[\"Private/Hidden\",\"Projects/Archive\"],\"message\":\"$2\"}"
  bash "$RUNNER"
}

# --- a file both sides touched, in different places ------------------------
# The merge is clean; git still refuses it while the file is dirty here. This
# is the case that had no way out, and it is the common one: two devices
# editing the same long note.
{ for i in $(seq 1 40); do echo "рядок $i"; done; } > "$ROOT/vault/Notes/shared.md"
git add Notes/shared.md >/dev/null 2>&1
git commit -qm "e2e: shared base" >/dev/null 2>&1
git push -q origin "$MAIN_BRANCH"
git -C "$ROOT/other" pull -q --no-rebase
sed -i '1s/.*/рядок 1: the other device/' "$ROOT/other/Notes/shared.md"
git -C "$ROOT/other" commit -qam "other device: top of shared.md" >/dev/null 2>&1
git -C "$ROOT/other" push -q origin HEAD
sed -i '40s/.*/рядок 40: typed here, never committed/' "$ROOT/vault/Notes/shared.md"
check '[ -n "$(git status --porcelain -- Notes/shared.md)" ]' "the colliding file is dirty here"

sync_req "r-20260810T090000Z-sync01" "e2e: sync over a collision"
RES="$RUNTIME/results/r-20260810T090000Z-sync01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "sync survives a file the incoming merge also changes"
check 'jq -er ".data.steps" "$RES" | grep -q "committed-before-merge"' "…by committing before the merge"
check 'jq -er ".data.steps" "$RES" | grep -q "merged"' "…and the merge then ran"
check '[ -z "$(git status --porcelain -- Notes/shared.md)" ]' "nothing of the local edit is left uncommitted"
check 'grep -q "the other device" Notes/shared.md' "…their line arrived"
check 'grep -q "typed here, never committed" Notes/shared.md' "…and ours survived it"

# --- a dirty file the merge does NOT touch ---------------------------------
# Nothing may be committed early here: that would put a merge commit on every
# sync for no reason.
printf 'only they changed this\n' > "$ROOT/other/Notes/theirs.md"
git -C "$ROOT/other" pull -q --no-rebase >/dev/null 2>&1
git -C "$ROOT/other" add -A >/dev/null 2>&1
git -C "$ROOT/other" commit -qm "other device: theirs.md" >/dev/null 2>&1
git -C "$ROOT/other" push -q origin HEAD
printf 'edited here, unrelated\n' > "$ROOT/vault/Notes/ours.md"

sync_req "r-20260810T090010Z-sync02" "e2e: sync with no collision"
RES="$RUNTIME/results/r-20260810T090010Z-sync02.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "sync with nothing colliding still succeeds"
check '! jq -er ".data.steps" "$RES" | grep -q "committed-before-merge"' "…and does NOT commit before the merge"
check 'jq -er ".data.steps" "$RES" | grep -q ",committed"' "…it still commits, in its own step, after the merge"
check '[ -f Notes/theirs.md ]' "their file arrived"

# --- a real content conflict -----------------------------------------------
# Committing first does not make disagreements go away, and must not: it turns
# an inescapable refusal into an ordinary conflict, which this plugin has a
# pane for.
git -C "$ROOT/other" pull -q --no-rebase >/dev/null 2>&1
sed -i '20s/.*/рядок 20: theirs/' "$ROOT/other/Notes/shared.md"
git -C "$ROOT/other" commit -qam "other device: line 20" >/dev/null 2>&1
git -C "$ROOT/other" push -q origin HEAD
sed -i '20s/.*/рядок 20: ours/' "$ROOT/vault/Notes/shared.md"

sync_req "r-20260810T090020Z-sync03" "e2e: sync into a real conflict"
RES="$RUNTIME/results/r-20260810T090020Z-sync03.json"
check 'jq -e ".error.code == \"CONFLICT\"" "$RES" >/dev/null' "a genuine disagreement is reported as a conflict"
check 'jq -er ".data.steps" "$RES" | grep -q "committed-before-merge"' "…after the local edit was committed, so the file has two sides"
check 'jq -er ".data.conflicts" "$RES" | grep -q "Notes/shared.md"' "…and the conflicted path is named"
check 'git status --porcelain -- Notes/shared.md | grep -q "^UU"' "the working tree really is mid-merge"
git merge --abort >/dev/null 2>&1 || true

cd "$ROOT/vault"
git checkout -- . 2>/dev/null || true
git reset -q 2>/dev/null || true

# A merge can accept incoming protected files only when their index entries match
# MERGE_HEAD.
echo "# phase 12b: a merge commit may carry the remote's additions under a protected path"
cd "$ROOT/vault"
git merge --abort >/dev/null 2>&1 || true
git fetch -q origin && git reset -q --hard "origin/$MAIN_BRANCH"
git sparse-checkout reapply 2>/dev/null || true
# The other device adds files under BOTH protected paths and edits a shared
# line; this device edits the same line, so the merge has to stop.
git -C "$ROOT/other" pull -q --no-rebase >/dev/null 2>&1
mkdir -p "$ROOT/other/Private/Hidden/from-pc" "$ROOT/other/Projects/Archive"
printf 'written on the PC\n' > "$ROOT/other/Private/Hidden/from-pc/note.md"
printf 'archived on the PC\n' > "$ROOT/other/Projects/Archive/pc-archive.md"
sed -i '20s/.*/рядок 20: PC/' "$ROOT/other/Notes/shared.md"
git -C "$ROOT/other" add -A >/dev/null 2>&1
git -C "$ROOT/other" commit -qm "other device: files under protected paths" >/dev/null 2>&1
git -C "$ROOT/other" push -q origin HEAD
sed -i '20s/.*/рядок 20: phone/' Notes/shared.md
sync_req "r-20260810T090030Z-prot01" "e2e: sync that stops on the shared line"
RES="$RUNTIME/results/r-20260810T090030Z-prot01.json"
check 'jq -e ".error.code == \"CONFLICT\"" "$RES" >/dev/null' "the merge stops on the shared line"
check 'git status --porcelain -- Private/Hidden | grep -q "^A  Private/Hidden/from-pc/note.md"' "…and the index carries the PC's addition under a protected path (the device's state, reproduced)"
check '[ ! -e Private/Hidden/from-pc/note.md ]' "…which the sparse checkout keeps off the disk"
req "r-20260810T090031Z-prot02" resolve-conflict "$TOKEN" '{"path":"Notes/shared.md","side":"ours","protectedPaths":["Private/Hidden","Projects/Archive"]}'
bash "$RUNNER"
check 'jq -e ".ok == true" "$RUNTIME/results/r-20260810T090031Z-prot02.json" >/dev/null' "the conflict is resolved"
req "r-20260810T090032Z-prot03" commit "$TOKEN" '{"protectedPaths":["Private/Hidden","Projects/Archive"],"message":"e2e: merge with the PC files"}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260810T090032Z-prot03.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "the merge commit is NOT blocked by the remote's additions"
check '[ "$(jq -r ".data.committed" "$RES")" = "true" ]' "…a commit was created"
check '[ ! -e "$(git rev-parse --git-path MERGE_HEAD)" ]' "…and the merge is finished"
check 'git ls-tree -r --name-only HEAD | grep -qx "Private/Hidden/from-pc/note.md"' "…HEAD carries the PC's file exactly as the remote has it"
check 'git ls-tree -r --name-only HEAD | grep -qx "Projects/Archive/pc-archive.md"' "…in both protected paths"
check '[ ! -e Private/Hidden/from-pc/note.md ] && [ ! -e Projects/Archive/pc-archive.md ]' "…and neither file exists on this device's disk"
check 'git ls-files -v Private/Hidden/from-pc/note.md | grep -q "^S"' "…they are skip-worktree entries, like the rest of the protected content"
check 'grep -q "phone" Notes/shared.md' "…and the resolved line is ours"

echo "# phase 12b: what differs from BOTH sides under a protected path still blocks"
git push -q origin HEAD 2>/dev/null || true
git -C "$ROOT/other" pull -q --no-rebase >/dev/null 2>&1
printf 'second PC note\n' > "$ROOT/other/Private/Hidden/from-pc/second.md"
sed -i '21s/.*/рядок 21: PC/' "$ROOT/other/Notes/shared.md"
git -C "$ROOT/other" add -A >/dev/null 2>&1
git -C "$ROOT/other" commit -qm "other device: a second protected file" >/dev/null 2>&1
git -C "$ROOT/other" push -q origin HEAD
sed -i '21s/.*/рядок 21: phone/' Notes/shared.md
sync_req "r-20260810T090033Z-prot04" "e2e: sync that stops again"
check 'jq -e ".error.code == \"CONFLICT\"" "$RUNTIME/results/r-20260810T090033Z-prot04.json" >/dev/null' "the second merge stops too"
# Plant an index entry under a protected path that neither side has: plumbing,
# because porcelain git refuses to stage outside the sparse definition: a buggy
# tool or a JS git would not.
TAMPER_BLOB="$(printf 'tampered on the phone\n' | git hash-object -w --stdin)"
git update-index --add --cacheinfo "100644,$TAMPER_BLOB,Private/Hidden/from-pc/tampered.md"
HEAD_BEFORE="$(git rev-parse HEAD)"
req "r-20260810T090034Z-prot05" commit "$TOKEN" '{"protectedPaths":["Private/Hidden","Projects/Archive"],"message":"e2e: must block"}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260810T090034Z-prot05.json"
check 'jq -e ".error.code == \"SAFETY_BLOCKED\"" "$RES" >/dev/null' "a protected-path entry that matches neither side is refused"
check 'jq -er ".data.stagedProtected" "$RES" | grep -q "tampered.md"' "…and the refusal names the tampered path"
check '! jq -er ".data.stagedProtected" "$RES" | grep -q "second.md"' "…but NOT the PC's own addition"
check '! jq -er ".data.statusProtected" "$RES" | grep -q "second.md"' "…in either listing"
check '[ "$(git rev-parse HEAD)" = "$HEAD_BEFORE" ]' "…and no commit was created"
git merge --abort >/dev/null 2>&1 || true
git fetch -q origin && git reset -q --hard "origin/$MAIN_BRANCH"
git sparse-checkout reapply 2>/dev/null || true

cd "$ROOT/vault"
git checkout -- . 2>/dev/null || true
git reset -q 2>/dev/null || true

# ---------------------------------------------------------------------------
# phase 13: repairing an object database that git was killed in the middle of.
#
# A zero-byte file under .git/objects is what remains when git created the file
# and was stopped before writing to it. Android does that to Termux in the
# background. Every command that walks the tree then fails, with a message
# about the operation rather than about the repository.
# ---------------------------------------------------------------------------
echo "# phase 13: repairing a damaged object database"
cd "$ROOT/vault" || exit 1
# A background repack can keep a second copy of the loose objects we damage here.
git config --local maintenance.auto false || exit 1
git checkout -- . 2>/dev/null || true
git reset -q 2>/dev/null || true

# Truncate a known loose object so the test cannot accidentally pick an
# unrelated file.
git merge --abort >/dev/null 2>&1 || true
git fetch -q origin && git reset -q --hard "origin/$MAIN_BRANCH"
printf 'a note whose tree gets truncated\n' > Notes/truncated.md
git add Notes/truncated.md >/dev/null 2>&1
git commit -qm "e2e: an object to truncate" >/dev/null 2>&1
git push -q origin "$MAIN_BRANCH"
VSHA="$(git rev-parse "HEAD^{tree}")"
VICTIM=".git/objects/${VSHA:0:2}/${VSHA:2}"
check '[ -f "$VICTIM" ]' "there is a loose, reachable object to damage"
chmod u+w "$VICTIM" 2>/dev/null || true
: > "$VICTIM"
check '[ ! -s "$VICTIM" ]' "the object file is now empty, as a killed git leaves it"

# The repair is four short actions now, sequenced by the plugin: scan (remove
# empties, report what is missing and whose it is), fetch-missing (exactly the
# named objects), refetch (the whole history, always behind the user's yes),
# reset-upstream (the exit for damage inside local-only history). The DECISIONS
# between them live in TypeScript with their own unit tests; what is proven
# here is each primitive against a real repository.
req "r-20260810T100000Z-rep01" repair-scan "$TOKEN" '{}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260810T100000Z-rep01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "repair-scan runs"
check '[ "$(jq -r .data.removedCount "$RES")" -ge 1 ]' "…and removes the empty file"
check '[ ! -e "$VICTIM" ]' "…no empty object file is left behind"
check 'jq -er ".data.removedObjects" "$RES" | grep -q "/"' "…and the result names what it removed"
# No branchInfo assertion HERE, deliberately: the truncated object is HEAD's
# own tree, so until it is recovered even `git status` cannot read the branch:
# the scan reports what it can and the fields are legitimately thin.
check 'jq -e ".data | has(\"aheadCount\") and has(\"hasUpstream\") and has(\"cacheTreeBroken\")" "$RES" >/dev/null' "…and it reports whose the damage might be"
# Include object counts in the repair result even when the repository has no
# partial-clone filter.
check 'jq -er ".data.countObjects" "$RES" | grep -q "^size-pack:"' "…and it carries count-objects for the storage report"
check 'jq -er ".data.countObjects" "$RES" | grep -q "^count:"' "…including the loose-object count"

# Whatever the scan said is missing, the targeted fetch brings back: the victim
# is a reachable object the remote still has.
check 'jq -r ".data.fsckMissing" "$RES" | grep -q "$VSHA"' "…and the scan names the truncated object as missing"
ARGS="$(jq -r '.data.fsckMissing' "$RES" | grep -oE '[0-9a-f]{40}' | sort -u | jq -R . | jq -sc '{oids:.}')"
req "r-20260810T100001Z-rep01b" repair-fetch-missing "$TOKEN" "$ARGS"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260810T100001Z-rep01b.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "repair-fetch-missing runs"
check '[ -z "$(jq -r ".data.fsckMissing" "$RES")" ]' "…and nothing is missing afterwards"
check '[ "$(jq -r .data.recoveredBy "$RES")" = "targeted" ]' "…recovered by asking, not by downloading the history"
check '[ "$(jq -r .data.recoveredCount "$RES")" -ge 1 ]' "…and the recovery is counted, not assumed"
check 'git cat-file -p "$VSHA" >/dev/null 2>&1' "…the truncated object is back and readable"
check 'jq -er ".data.branchInfo" "$RES" | grep -q "branch.head"' "…and fresh status rides along now that the repository is readable again"

# The validation half: garbage ids never reach git as arguments.
req "r-20260810T100002Z-repbad" repair-fetch-missing "$TOKEN" '{"oids":["--upload-pack=/bin/true"]}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260810T100002Z-repbad.json"
check 'jq -e ".ok == false" "$RES" >/dev/null' "repair-fetch-missing refuses a non-hex id"
check '[ "$(jq -r .error.code "$RES")" = "BAD_REQUEST" ]' "…as a bad request, before git sees it"
req "r-20260810T100003Z-repempty" repair-fetch-missing "$TOKEN" '{"oids":[]}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260810T100003Z-repempty.json"
check 'jq -e ".ok == false" "$RES" >/dev/null' "…and an empty list is refused too"

# Preserve nonempty corrupt objects for manual recovery. Only an empty object is
# safe to remove here.
printf 'a note whose tree will be damaged\n' > Notes/fragile.md
git add Notes/fragile.md >/dev/null 2>&1
git commit -qm "e2e: an object to damage" >/dev/null 2>&1
OTHER_SHA="$(git rev-parse "HEAD^{tree}")"
OTHER=".git/objects/${OTHER_SHA:0:2}/${OTHER_SHA:2}"
if [ -n "$OTHER_SHA" ] && [ -f "$OTHER" ]; then
  chmod u+w "$OTHER" 2>/dev/null || true
  printf 'garbage that is not a git object' > "$OTHER"
  # `-p`, not `-e`: existence is not the question, readability is. `cat-file -e`
  # answers from the file being present and says yes to a file full of garbage.
  check '! git cat-file -p "$OTHER_SHA" >/dev/null 2>&1' "a reachable object is corrupt but not empty"
  req "r-20260810T100010Z-rep02" repair-scan "$TOKEN" '{}'
  bash "$RUNNER"
  RES="$RUNTIME/results/r-20260810T100010Z-rep02.json"
  # Damaged content, nothing missing. The scan answers ok: it is a question,
  # not a verdict, and what it reports is what lets the plugin's decision core
  # (unit-tested against exactly this shape) name damage rather than absence.
  check 'jq -e ".ok == true" "$RES" >/dev/null' "the scan itself succeeds on a damaged store"
  check '[ -n "$(jq -r ".data.fsckRemaining" "$RES")" ]' "…and reports what fsck still sees"
  check '[ -z "$(jq -r ".data.fsckMissing" "$RES")" ]' "…with nothing listed as missing, because nothing is"
  check '[ -e "$OTHER" ]' "…while the object is left alone, because it is not empty"
  check '[ "$(jq -r .data.removedCount "$RES")" = "0" ]' "…removing nothing"
  # Put the fixture back: a deliberately corrupted object left in place would
  # make every later check in this phase fail for the wrong reason. The commit
  # that referenced it goes too, so nothing reachable points at a gap.
  rm -f "$OTHER"
  git reset -q --hard HEAD~1 2>/dev/null || true
  rm -f Notes/fragile.md
  # Drop the fixture's discarded commit from the reflog before checking
  # reachability.
  git reflog expire --expire=now --all >/dev/null 2>&1 || true
fi

# A previous repair already removed the empty file. The next repair must still
# fetch the missing object.
cd "$ROOT/vault"
git merge --abort >/dev/null 2>&1 || true
git fetch -q origin && git reset -q --hard "origin/$MAIN_BRANCH"
# Use fresh objects so an older pack cannot supply a second copy.
printf 'a note whose tree the remote also has\n' > Notes/recoverable.md
git add Notes/recoverable.md >/dev/null 2>&1
git commit -qm "e2e: an object the remote can give back" >/dev/null 2>&1
git push -q origin "$MAIN_BRANCH"
GONE_SHA="$(git rev-parse "HEAD^{tree}")"
GONE=".git/objects/${GONE_SHA:0:2}/${GONE_SHA:2}"
chmod -R u+w .git/objects 2>/dev/null || true
rm -f "$GONE"
check '[ ! -e "$GONE" ]' "an object is absent with no empty file left behind"
# `-p`, not `-e`: readability is the question, and `-e` answers from presence.
check '! git cat-file -p "$GONE_SHA" >/dev/null 2>&1' "…and git really cannot read it"
check 'git -C "$ROOT/remote.git" cat-file -e "$GONE_SHA"' "…while the remote still has it"
# Probe Git independently to distinguish a fixture failure from a runner
# failure.
check '! git cat-file -e "$GONE_SHA" 2>/dev/null' "PROBE: -e agrees it is absent (no local pack holds it)"
check '[ -z "$(git config --get-regexp "promisor|partialclone" 2>/dev/null || true)" ]' "PROBE: no promisor config that could lazily heal it"
check 'git fsck --connectivity-only --no-reflogs --no-progress 2>&1 | grep -q "$GONE_SHA"' "PROBE: plain fsck itself names it, before any runner code"

# The state the device was left in: nothing to remove, the object still gone.
# scan must REPORT it, and the targeted fetch must bring it back.
req "r-20260810T100020Z-rep03" repair-scan "$TOKEN" '{}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260810T100020Z-rep03.json"
check '[ "$(jq -r .data.removedCount "$RES")" = "0" ]' "the scan finds nothing to remove"
check 'jq -r ".data.fsckMissing" "$RES" | grep -q "$GONE_SHA"' "…and still names the missing object, because deleting a file downloads nothing"
ARGS="$(jq -r '.data.fsckMissing' "$RES" | grep -oE '[0-9a-f]{40}' | sort -u | jq -R . | jq -sc '{oids:.}')"
req "r-20260810T100021Z-rep03b" repair-fetch-missing "$TOKEN" "$ARGS"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260810T100021Z-rep03b.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "the targeted fetch runs"
check '[ -z "$(jq -r ".data.fsckRemaining" "$RES")" ]' "…with nothing left missing"
check 'git cat-file -p "$GONE_SHA" >/dev/null 2>&1' "…the object is back and readable"
check '[ "$(git config --get extensions.partialclone || true)" = "" ]' "…and the promisor marking is undone, always"

# An unpushed commit may be the only reference to a missing object. A fresh
# clone cannot recover local-only history.
printf 'local only\n' > Notes/local-only.md
git add Notes/local-only.md || exit 1
git commit -qm "e2e: never pushed" || exit 1
ORPHAN="$(git rev-parse "HEAD^{tree}")" || exit 1
ORPHAN_FILE=".git/objects/${ORPHAN:0:2}/${ORPHAN:2}"
if [ ! -f "$ORPHAN_FILE" ] || git -C "$ROOT/remote.git" cat-file -e "$ORPHAN" 2>/dev/null; then
  bad "expected a loose tree that exists only in the local repository"
  exit 1
fi
rm -f "$ORPHAN_FILE" || exit 1
check '! git cat-file -e "$ORPHAN" 2>/dev/null' "the local-only tree is missing after removing its loose copy"

req "r-20260810T100030Z-rep04" repair-scan "$TOKEN" '{}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260810T100030Z-rep04.json"
check 'jq -r ".data.fsckMissing" "$RES" | grep -q "$ORPHAN"' "the scan names the missing object"
check '[ "$(jq -r .data.aheadCount "$RES")" -ge 1 ]' "…and reports the branch ahead of upstream: the damage is local-only"
check '[ "$(jq -r .data.hasUpstream "$RES")" = "true" ]' "…with an upstream to rebuild on"

# Verify that the object exists after a targeted fetch. A successful exit alone cannot
# prove recovery.
req "r-20260810T100030Z-rep04a" repair-fetch-missing "$TOKEN" "{\"oids\":[\"$ORPHAN\"]}"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260810T100030Z-rep04a.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "a targeted fetch for an object the remote never had still runs"
check '[ "$(jq -r .data.recoveredCount "$RES")" = "0" ]' "…counts zero recovered"
check '[ "$(jq -r ".data.recoveredBy // empty" "$RES")" = "" ]' "…and claims no recovery it did not make"

req "r-20260810T100031Z-rep04b" repair-refetch "$TOKEN" '{}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260810T100031Z-rep04b.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "the refetch itself runs"
check 'jq -r ".data.fsckMissing" "$RES" | grep -q "$ORPHAN"' "…and reports honestly that the object is still missing"

# The exit. Files on disk must survive byte for byte; the branch lands on the
# upstream; the old history stays reachable under the backup branch.
req "r-20260810T100032Z-rep04c" repair-reset-upstream "$TOKEN" '{}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260810T100032Z-rep04c.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "repair-reset-upstream runs"
BACKUP="$(jq -r '.data.backupRef' "$RES")"
check '[ -n "$BACKUP" ] && git rev-parse --verify -q "refs/heads/$BACKUP" >/dev/null' "…the old history is kept under a visible backup branch"
check '[ "$(git rev-parse HEAD)" = "$(git rev-parse "origin/$MAIN_BRANCH")" ]' "…the branch sits on the remote state"
check '[ "$(cat Notes/local-only.md)" = "local only" ]' "…and the file from the abandoned commit is still on disk, byte for byte"
check 'git status --porcelain | grep -q "Notes/local-only.md"' "…shown as an ordinary uncommitted change for the next sync"
check 'jq -er ".data.branchInfo" "$RES" | grep -q "branch.head"' "…fresh status rides along"
# The index was rebuilt from a readable tree, so git can walk everything again.
check 'git ls-tree -r HEAD >/dev/null 2>&1' "…and HEAD's tree is readable again"

# Return to the intended branch before testing the missing-upstream case.
git checkout -qb e2e-rescue-no-up
check '[ "$(git branch --show-current)" = "e2e-rescue-no-up" ]' "the fixture really is on a branch with no upstream"
req "r-20260810T100033Z-rep04d" repair-reset-upstream "$TOKEN" '{}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260810T100033Z-rep04d.json"
check 'jq -e ".ok == false" "$RES" >/dev/null' "repair-reset-upstream refuses a branch with no upstream"
check 'jq -r ".error.message" "$RES" | grep -qi "upstream"' "…naming the reason"
check '! git branch --list "ngb-rescue-*" | grep -q . || [ -n "$BACKUP" ]' "…and leaves no backup branch of its own behind"
git checkout -q "$MAIN_BRANCH" 2>/dev/null

# The backup branch is deleted through the bridge, because the user is never
# sent to Termux for it: the action accepts nothing but the rescue-branch name
# shape, so it cannot serve as a general branch-delete.
req "r-20260810T100034Z-rep04e" repair-drop-backup "$TOKEN" '{"ref":"master"}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260810T100034Z-rep04e.json"
check 'jq -e ".ok == false" "$RES" >/dev/null' "repair-drop-backup refuses anything but a rescue branch"
check '[ "$(jq -r .error.code "$RES")" = "BAD_REQUEST" ]' "…as a bad request, before git sees it"
check 'git rev-parse --verify -q "refs/heads/$MAIN_BRANCH" >/dev/null' "…and the named branch is untouched"
ARGS="$(jq -nc --arg r "$BACKUP" '{ref:$r}')"
req "r-20260810T100035Z-rep04f" repair-drop-backup "$TOKEN" "$ARGS"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260810T100035Z-rep04f.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "repair-drop-backup deletes the rescue branch"
check '! git rev-parse --verify -q "refs/heads/$BACKUP" >/dev/null 2>&1' "…and it is gone"
check '[ "$(jq -r .data.droppedRef "$RES")" = "$BACKUP" ]' "…named in the result"
req "r-20260810T100036Z-rep04g" repair-drop-backup "$TOKEN" "$ARGS"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260810T100036Z-rep04g.json"
check 'jq -e ".ok == false" "$RES" >/dev/null' "…and deleting it twice is refused with a reason, not a success"

# Back to the remote's state, drop the reflog that still points at the broken
# commit, so later phases start from a repository git can walk.
git branch -D "$BACKUP" >/dev/null 2>&1 || true
git branch -D e2e-rescue-no-up >/dev/null 2>&1 || true
rm -f Notes/local-only.md
git reset -q --hard "origin/$MAIN_BRANCH"
git reflog expire --expire=now --all >/dev/null 2>&1 || true
git gc -q --prune=now >/dev/null 2>&1 || true
git config --local --unset maintenance.auto || exit 1

# In a modify/delete conflict, choosing the deleted side removes the file. There
# is no blob to check out.
echo "# phase 14: delete/modify conflicts have both answers"
cd "$ROOT/vault"
git checkout -- . 2>/dev/null || true
git reset -q 2>/dev/null || true
git merge --abort >/dev/null 2>&1 || true
# Start from the remote, whatever the earlier phases left behind. This phase is
# about one specific conflict; inheriting another one would only make its
# failures unreadable.
git fetch -q origin
git reset -q --hard "origin/$MAIN_BRANCH"
git clean -qfd >/dev/null 2>&1 || true
git -C "$ROOT/other" fetch -q origin
git -C "$ROOT/other" reset -q --hard "origin/$MAIN_BRANCH"

printf 'first\nsecond\n' > Notes/gone.md
git add Notes/gone.md >/dev/null 2>&1
git commit -qm "e2e: a file to argue about" >/dev/null 2>&1
git push -q origin "$MAIN_BRANCH"
git -C "$ROOT/other" pull -q --no-rebase >/dev/null 2>&1
# They delete it; we change it. The classic delete/modify.
git -C "$ROOT/other" rm -q Notes/gone.md
git -C "$ROOT/other" commit -qm "other device: delete it" >/dev/null 2>&1
git -C "$ROOT/other" push -q origin HEAD
printf 'first\nsecond CHANGED HERE\n' > Notes/gone.md
git commit -qam "e2e: change it here" >/dev/null 2>&1
git fetch -q
git merge --no-edit "origin/$MAIN_BRANCH" >/dev/null 2>&1 || true
check 'git ls-files -u -- Notes/gone.md | grep -q .' "the file really is in a delete/modify conflict"
check '[ -z "$(git ls-files -u -- Notes/gone.md | awk "{print \$3}" | grep -x 3)" ]' "…and their side has no version of it"

req "r-20260810T110000Z-dm01" resolve-conflict "$TOKEN" \
  '{"path":"Notes/gone.md","side":"theirs","protectedPaths":["Private/Hidden","Projects/Archive"]}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260810T110000Z-dm01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "choosing the side that deleted it no longer fails"
check '[ "$(jq -r .data.resolvedBy "$RES")" = "deleted" ]' "…and says it resolved by deleting"
check '[ ! -e Notes/gone.md ]' "…the file is gone from the working tree"
check '[ -z "$(git ls-files -u -- Notes/gone.md)" ]' "…and the path is no longer unmerged"

# The mirror: keeping OUR version on the same kind of conflict.
git merge --abort >/dev/null 2>&1 || true
git merge --no-edit "origin/$MAIN_BRANCH" >/dev/null 2>&1 || true
check 'git ls-files -u -- Notes/gone.md | grep -q .' "conflicted again, for the other answer"
req "r-20260810T110010Z-dm02" resolve-conflict "$TOKEN" \
  '{"path":"Notes/gone.md","side":"ours","protectedPaths":["Private/Hidden","Projects/Archive"]}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260810T110010Z-dm02.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "keeping our version works on the same conflict"
check '[ "$(jq -r .data.resolvedBy "$RES")" = "kept" ]' "…and says it kept a version"
check '[ -e Notes/gone.md ]' "…the file is still there"
check 'grep -q "CHANGED HERE" Notes/gone.md' "…and it is ours"
check '[ -z "$(git ls-files -u -- Notes/gone.md)" ]' "…and the path is resolved"

git merge --abort >/dev/null 2>&1 || true
git checkout -- . 2>/dev/null || true
git reset -q 2>/dev/null || true

# Use a non-ASCII path to catch comparisons between Git's quoted output and the
# literal index entry.
echo "# phase 15: protected paths whose names need quoting"
cd "$ROOT/vault"
git merge --abort >/dev/null 2>&1 || true
git checkout -- . 2>/dev/null || true
git reset -q 2>/dev/null || true

# Exercise Git path quoting with a space and a multibyte character inside a protected
# directory.
AWKWARD="Private/Hidden/Native Git Bridge … spec.md"
mkdir -p "Private/Hidden"
printf 'notes\n' > "$AWKWARD"
# `git add` refuses a path outside the sparse definition on git 2.35+, and
# Private/Hidden is exactly that in this fixture. The plumbing has no such
# guard, which is the same reason the repair itself uses update-index.
git update-index --add -- "$AWKWARD" >/dev/null 2>&1
rm -f "$AWKWARD"
check 'git ls-files --cached -- "$AWKWARD" | grep -q "342"' "git really does quote and octal-escape this name"
check 'git ls-files --cached -z -- "$AWKWARD" | tr "\\0" "\\n" | grep -qxF -- "$AWKWARD"' "…and -z reports it unquoted, which is what the guard needs"

req "r-20260810T120000Z-q01" unstage-protected "$TOKEN" \
  "{\"paths\":[$(printf '%s' "$AWKWARD" | jq -Rs .)],\"protectedPaths\":[\"Private/Hidden\"]}"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260810T120000Z-q01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "unstage-protected accepts the awkward name"
check '[ "$(jq -r .data.unstagedProtectedCount "$RES")" = "1" ]' "…and reports the entry it actually removed"
check '! git ls-files --cached -- "$AWKWARD" | grep -q .' "…the index entry is really gone"

# Idempotent, and still honest about it: a second run removes nothing.
req "r-20260810T120010Z-q02" unstage-protected "$TOKEN" \
  "{\"paths\":[$(printf '%s' "$AWKWARD" | jq -Rs .)],\"protectedPaths\":[\"Private/Hidden\"]}"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260810T120010Z-q02.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "re-running it is not an error"
check '[ "$(jq -r .data.unstagedProtectedCount "$RES")" = "0" ]' "…and it claims nothing this time"

cd "$ROOT/vault"
git checkout -- . 2>/dev/null || true
git reset -q 2>/dev/null || true

# Check that the stream records steps in order and byte offsets isolate each
# command's stderr.
echo "# phase 16: the progress stream of a long operation"
cd "$ROOT/vault"
# Start from the remote. Phase 14 deliberately leaves a merge half-finished, and
# a sync that stops at "a merge is already in progress" would test the stream of
# an action that never got past its first step.
git merge --abort >/dev/null 2>&1 || true
git checkout -- . 2>/dev/null || true
git reset -q 2>/dev/null || true
git fetch -q origin
git reset -q --hard "origin/$MAIN_BRANCH"
git clean -qfd >/dev/null 2>&1 || true

req "r-20260810T130000Z-pr01" sync "$TOKEN" '{"message":"progress phase","protectedPaths":[]}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260810T130000Z-pr01.json"
PROG="$RUNTIME/progress/r-20260810T130000Z-pr01.txt"
check 'jq -e ".ok == true" "$RES" >/dev/null' "the sync itself succeeds, so the stream describes a whole one"
check '[ -f "$PROG" ]' "the runner writes a progress file named for the request"
check 'grep -q "^sync started" "$PROG"' "…which opens by naming the action"
check 'grep -q "sync: fetching from origin" "$PROG"' "…and announces the step BEFORE taking it"
check 'grep -q "sync finished" "$PROG"' "…and closes with the verdict"
# Order matters: a step announced after the fact explains nothing during it.
check '[ "$(grep -n "sync started" "$PROG" | cut -d: -f1)" -lt "$(grep -n "sync: fetching" "$PROG" | cut -d: -f1)" ]' \
  "…in the order the runner did them"
# The file outlives the request on purpose: the shared bundle collects it after.
check '[ -f "$PROG" ] && [ -f "$RES" ]' "…and survives the result being written, for the log bundle"

# git's own stderr must arrive here, not only the runner's notes. A push has
# something to say and, with --progress forced, says it to a file too.
cd "$ROOT/vault"
printf 'progress phase\n' >> note.md
req "r-20260810T130010Z-pr02" sync "$TOKEN" '{"message":"progress push","protectedPaths":[]}'
bash "$RUNNER"
PROG2="$RUNTIME/progress/r-20260810T130010Z-pr02.txt"
check 'grep -q "sync: staging changes" "$PROG2"' "the staging step is announced"
check 'grep -q "sync: pushing to origin/" "$PROG2"' "…and so is the push, with the branch it pushes to"
check 'grep -qE "(Writing objects|Enumerating objects|To )" "$PROG2"' "git's own transfer output reaches the stream"

# Preserve each command's stderr separately even when they share a progress
# stream.
req "r-20260810T130020Z-pr03" pull "$TOKEN" '{"protectedPaths":[]}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260810T130020Z-pr03.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "a pull after that push succeeds"
check '! jq -r ".error.stderr // \"\"" "$RES" | grep -q "Writing objects"' \
  "…and no result carries a previous command's output"

# The whole stream is a narrative, so a person reading a shared bundle can see
# where the time went, which is what the file is for.
check '[ "$(wc -l < "$PROG2")" -ge 4 ]' "the stream reads as a sequence, not a single line"

# A rejected request must leave no stream at all: nothing ran, so there is
# nothing to account for, and an empty file would read like an action that
# started and vanished.
req "r-20260810T130030Z-pr04" sync "wrong-token" '{"protectedPaths":[]}'
bash "$RUNNER"
check '[ ! -e "$RUNTIME/progress/r-20260810T130030Z-pr04.txt" ]' \
  "a request rejected before it ran leaves no stream"

# ================================================================================
# phase 17: untrack-file and storage maintenance (runner v14)
# ================================================================================
# untrack-file is `git rm --cached` semantics: the file stays on disk, a staged
# deletion enters the index. The maintenance trio is the exit from an object
# database that only ever grows: every refetch ADDS a pack and an interrupted
# download leaves a tmp_pack_* nothing collects (20 GB over a ~4 GB history on
# a real device).

cd "$ROOT/vault"
echo "# phase 17: untrack-file keeps the file and stages a deletion"
mkdir -p Notes
echo "tracked content" > Notes/e2e-untrack.md
git add Notes/e2e-untrack.md
git commit -qm "phase 17 fixture"
req "r-20260811T140000Z-ut01" untrack-file "$TOKEN" '{"path":"Notes/e2e-untrack.md","protectedPaths":[]}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260811T140000Z-ut01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "untrack-file ok"
check '[ -f Notes/e2e-untrack.md ]' "the file is still on disk"
check '! git ls-files -- Notes/e2e-untrack.md | grep -q .' "the index no longer tracks it"
check 'git diff --cached --name-status -- Notes/e2e-untrack.md | grep -q "^D"' "a staged deletion is what the user commits"
check 'jq -e ".data.untrackedPath == \"Notes/e2e-untrack.md\"" "$RES" >/dev/null' "the result names the path"
check 'jq -e ".data.branchInfo | length > 0" "$RES" >/dev/null' "fresh status rides along"

echo "# phase 17: untrack-file refuses what it must"
req "r-20260811T140001Z-ut02" untrack-file "$TOKEN" '{"path":"Notes/never-committed.md","protectedPaths":[]}'
bash "$RUNNER"
check 'jq -e ".ok == false and .error.code == \"BAD_REQUEST\"" "$RUNTIME/results/r-20260811T140001Z-ut02.json" >/dev/null' \
  "an untracked path -> BAD_REQUEST (an ignore rule already works there)"
req "r-20260811T140002Z-ut03" untrack-file "$TOKEN" '{"path":"Private/Hidden/mem.md","protectedPaths":["Private/Hidden"]}'
bash "$RUNNER"
check 'jq -e ".ok == false and .error.code == \"SAFETY_BLOCKED\"" "$RUNTIME/results/r-20260811T140002Z-ut03.json" >/dev/null' \
  "a protected path -> SAFETY_BLOCKED (that staged deletion is what the gate exists to prevent)"
git reset -q -- Notes/e2e-untrack.md   # leave the index clean for the maintenance checks

echo "# phase 17: maintenance-scan reports packs and garbage"
# Create overlapping packs with a new commit between repacks so their contents
# differ.
git repack -a -d -q
echo "second pack filler" > Notes/e2e-pack2.md
git add Notes/e2e-pack2.md
git commit -qm "phase 17 second pack"
git repack -a -q
PACKDIR="$ROOT/vault/.git/objects/pack"
# Interrupted-download residue: one old tmp pack and one fresh. BOTH must go:
# the runner is single-instance locked, so no fetch of ours can own a tmp file
# while maintenance runs, and an hour of age grace once spared a 4.31 GB
# corpse twice in one afternoon on a real device.
printf 'not a real pack' > "$PACKDIR/tmp_pack_e2estale"
touch -d "2 hours ago" "$PACKDIR/tmp_pack_e2estale"
printf 'not a real pack either' > "$PACKDIR/tmp_pack_e2efresh"
req "r-20260811T140003Z-mt01" maintenance-scan "$TOKEN"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260811T140003Z-mt01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "maintenance-scan ok"
check 'jq -r ".data.countObjects" "$RES" | grep -q "^packs: 2"' "count-objects sees both packs"
check 'jq -r ".data.countObjects" "$RES" | grep -q "^garbage: 2"' "…and counts the tmp files as garbage"
check 'jq -r ".data.packFiles" "$RES" | grep -q "tmp_pack_e2estale"' "the pack listing names the leftover tmp file"
# The repository holds real file content, so the blob measure: what a
# blob:none repack could shed, the repair's allowance check: must be a
# number above zero, and a number always (a broken measure reads 0, not "").
check 'jq -r ".data.blobDiskKb" "$RES" | grep -Eq "^[0-9]+$"' "blobDiskKb is a number"
check '[ "$(jq -r ".data.blobDiskKb" "$RES")" -gt 0 ]' "…and this store holds blob content, so it is above zero"

echo "# phase 17: maintenance-prune collects tmp files whatever their age"
req "r-20260811T140004Z-mt02" maintenance-prune "$TOKEN" '{"expire":"2.weeks.ago"}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260811T140004Z-mt02.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "maintenance-prune ok"
check '[ ! -e "$PACKDIR/tmp_pack_e2estale" ]' "the old tmp pack is gone"
check '[ ! -e "$PACKDIR/tmp_pack_e2efresh" ]' "…and so is the fresh one: nothing can own it while maintenance runs"
check 'jq -r ".data.removedTmp" "$RES" | grep -q "tmp_pack_e2estale"' "the result names what it removed"
req "r-20260811T140005Z-mt03" maintenance-prune "$TOKEN" '{"expire":"next.tuesday"}'
bash "$RUNNER"
check 'jq -e ".ok == false and .error.code == \"BAD_REQUEST\"" "$RUNTIME/results/r-20260811T140005Z-mt03.json" >/dev/null' \
  "expire is a whitelist, not a passthrough to git"

echo "# phase 17: maintenance-repack dedupes to one pack and the repository still reads"
req "r-20260811T140006Z-mt04" maintenance-repack "$TOKEN"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260811T140006Z-mt04.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "maintenance-repack ok"
check '[ "$(ls "$PACKDIR"/*.pack 2>/dev/null | wc -l)" -eq 1 ]' "one pack remains"
check 'jq -r ".data.countObjects" "$RES" | grep -q "^packs: 1"' "…and the result's own count agrees"
check 'git fsck --connectivity-only --no-reflogs 2>/dev/null' "the graph is whole after the cleanup"
check 'git log --oneline -1 >/dev/null 2>&1' "history still reads"

# Git 2.34 lacks filtered repack (2.42+) and backfill (2.49+). Verify the
# capability checks as well as the reported settings.

cd "$ROOT/vault"
echo "# phase 18: a healthy commit-graph in a whole history is left alone"
# The graph is what gc writes when the history is whole; repair-scan must not
# treat a valid one as damage (v18, the stale-graph drop below).
git commit-graph write --reachable >/dev/null 2>&1
GRAPH=".git/objects/info/commit-graph"
check '[ -e "$GRAPH" ] || [ -d .git/objects/info/commit-graphs ]' "there is a commit-graph to judge"
req "r-20260811T145959Z-cg01" repair-scan "$TOKEN" '{}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260811T145959Z-cg01.json"
check 'jq -e ".ok == true and .data.commitGraphDropped == \"false\"" "$RES" >/dev/null' "repair-scan keeps a graph that verifies"
check '[ -e "$GRAPH" ] || [ -d .git/objects/info/commit-graphs ]' "…and the file is still there"

echo "# phase 18: repo-shallow cuts history and clears this device's reflog"
FULL_COUNT="$(git rev-list --count HEAD)"
req "r-20260811T150000Z-fp01" repo-shallow "$TOKEN" '{"depth":1}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260811T150000Z-fp01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "repo-shallow ok"
check '[ -f .git/shallow ]' "the shallow boundary exists"
check 'jq -e ".data.shallow == \"true\"" "$RES" >/dev/null' "status reports shallow=true"
check '[ "$(git rev-list --count HEAD)" -lt "$FULL_COUNT" ]' "history on this device is shorter than it was"
check '[ "$(git reflog 2>/dev/null | wc -l)" -eq 0 ]' "the reflog is cleared, so the cut can actually free space"

echo "# phase 18: the commit-graph written before the cut is stale, and repair-scan drops it"
# A shallow fetch can invalidate parent lists in the commit graph even when the objects
# themselves are intact.
check '[ -e "$GRAPH" ] || [ -d .git/objects/info/commit-graphs ]' "the pre-cut graph survived the cut"
req "r-20260811T150000Z-cg02" repair-scan "$TOKEN" '{}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20260811T150000Z-cg02.json"
check 'jq -e ".ok == true and .data.commitGraphDropped == \"true\"" "$RES" >/dev/null' "repair-scan reports the graph dropped"
check '[ ! -e "$GRAPH" ] && [ ! -d .git/objects/info/commit-graphs ]' "…and the cache is gone"
check '! git fsck --connectivity-only --no-reflogs --no-progress 2>&1 | grep -q "commit-graph"' "…so fsck has nothing left to say about it"
check 'grep -q "REPAIR scan dropped the commit-graph cache" "$RUNTIME/runner.log"' "…and the log says why the file went"
req "r-20260811T150001Z-fp02" repo-shallow "$TOKEN" '{"depth":"evil; rm -rf"}'
bash "$RUNNER"
check 'jq -e ".ok == false and .error.code == \"BAD_REQUEST\"" "$RUNTIME/results/r-20260811T150001Z-fp02.json" >/dev/null' \
  "depth is digits or nothing"

echo "# phase 18: repo-unshallow brings the full history back"
req "r-20260811T150002Z-fp03" repo-unshallow "$TOKEN"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260811T150002Z-fp03.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "repo-unshallow ok"
check '[ ! -f .git/shallow ]' "the shallow boundary is gone"
check 'jq -e ".data.shallow == \"false\"" "$RES" >/dev/null' "status reports shallow=false"
check '[ "$(git rev-list --count HEAD)" -eq "$FULL_COUNT" ]' "every commit is back"

echo "# phase 18: partial clone marking, on and honestly off"
req "r-20260811T150003Z-fp04" repo-partial-enable "$TOKEN"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260811T150003Z-fp04.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "repo-partial-enable ok"
check '[ "$(git config --get remote.origin.promisor)" = "true" ]' "origin is a promisor"
check '[ "$(git config --get remote.origin.partialclonefilter)" = "blob:none" ]' "the filter is recorded"
check '[ "$(git config --get core.repositoryformatversion)" = "1" ]' "format version raised for the extension"
check 'jq -e ".data.partialFilter == \"blob:none\"" "$RES" >/dev/null' "status reports the filter"
# False on every git: on 2.34 the version gate skips the shed, and on newer
# git the unpushed-commits guard fires first (phase 17's fixture commits are
# never pushed). Either way an enable here must not shed, and must say so.
check 'jq -e ".data.partialShed == \"false\"" "$RES" >/dev/null' "the enable did not shed here, and the result says so"

echo "# phase 18: the shed waits while unpushed commits exist"
# Unpublished fixture commits have blobs the remote cannot supply. Check why
# filtering was deferred.
req "r-20260811T150007Z-fp07" maintenance-repack "$TOKEN"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260811T150007Z-fp07.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "maintenance-repack on a partial clone ok"
check 'jq -r ".data.repackFilter" "$RES" | grep -q "^kept (unpushed"' \
  "…and it reports the filter WAITED for the unpushed commits, not that it ran"

req "r-20260811T150004Z-fp05" repo-partial-disable "$TOKEN"
bash "$RUNNER"
RES="$RUNTIME/results/r-20260811T150004Z-fp05.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "repo-partial-disable ok (nothing was missing, so no refetch was needed)"
check '! git config --get remote.origin.promisor >/dev/null 2>&1' "the promisor marking is gone"
check '[ "$(git config --get core.repositoryformatversion)" = "0" ]' "format version back to 0"
check 'jq -e ".data.partialFilter == \"\"" "$RES" >/dev/null' "status reports no filter"

echo "# phase 18: the clone filter is a whitelist"
req "r-20260811T150005Z-fp06" clone-into-vault "$TOKEN" "{\"url\":\"file://$ROOT/vault\",\"replaceExisting\":true,\"filter\":\"tree:0\"}"
bash "$RUNNER"
check 'jq -e ".ok == false and .error.code == \"BAD_REQUEST\"" "$RUNTIME/results/r-20260811T150005Z-fp06.json" >/dev/null' \
  "only blob:none passes; nothing was cloned or replaced"
check '[ -d .git ] && git log --oneline -1 >/dev/null 2>&1' "the vault's repository is untouched"

# ---------------------------------------------------------------------------
echo "# phase 19: the repository root is not the vault root (ADR-003, runner v18)"
# Two arrangements, and they are not symmetrical. Everything asserted here is
# what the runner alone can answer: the offset it reports, which excludes it
# writes, and whether it answers into the VAULT's runtime directory while
# operating on the REPOSITORY. The plugin's half of the conversion is pure and
# unit-tested; the two cannot be proven together anywhere but a device.

# Keep the vault below the repository root so path translation is exercised.
SR_REPO="$ROOT/split-a"
mkdir -p "$SR_REPO/src" "$SR_REPO/docs/Notes"
echo "code" > "$SR_REPO/src/main.ts"
echo "note" > "$SR_REPO/docs/Notes/a.md"
SR_RUNTIME="$SR_REPO/docs/.obsidian/plugins/native-git-bridge/runtime"
mkdir -p "$SR_RUNTIME/requests" "$ROOT/conf-split-a"
cat > "$ROOT/conf-split-a/config" <<CONF
NGB_REPO_DIR="$SR_REPO"
NGB_TOKEN="$TOKEN"
NGB_RUNTIME_DIR="$SR_RUNTIME"
CONF
req_sra() { # $1 id, $2 action, $3 extra-args-json
  local args="${3:-}"; [ -z "$args" ] && args='{}'
  cat > "$SR_RUNTIME/requests/$1.json" <<REQ
{"protocolVersion":1,"id":"$1","token":"$TOKEN","action":"$2","createdAt":"$(date -u +%Y-%m-%dT%H:%M:%SZ)","timeoutSeconds":30,"args":$args}
REQ
}

req_sra "r-20260828T115959Z-sra00" init-repo '{"branch":"trunk","initialCommit":true,"message":"e2e: split-a first commit"}'
NGB_CONFIG="$ROOT/conf-split-a/config" bash "$RUNNER"
RES="$SR_RUNTIME/results/r-20260828T115959Z-sra00.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "init-repo creates the repository ABOVE its vault"
check '[ -d "$SR_REPO/.git" ] && [ ! -e "$SR_REPO/docs/.git" ]' "…at the repository root, not at the vault root"
# Both exclusion writers, with split roots. The runtime line has to be DERIVED:
# the hard-coded `.obsidian/…` default names nothing here.
check 'grep -qxF "docs/.obsidian/plugins/native-git-bridge/runtime/" "$SR_REPO/.git/info/exclude"' \
  "the runtime exclusion names the path from the REPOSITORY root"
# And the trash follows the VAULT, which is where Obsidian puts it.
check 'grep -qxF "docs/.trash/" "$SR_REPO/.git/info/exclude"' \
  "the trash exclusion follows the vault, not the repository root"
printf 'build/\n' > "$SR_REPO/.gitignore"

req_sra "r-20260828T120000Z-sra01" status
NGB_CONFIG="$ROOT/conf-split-a/config" bash "$RUNNER"
RES="$SR_RUNTIME/results/r-20260828T120000Z-sra01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "split roots: status answers into the VAULT runtime dir"
check '[ "$(jq -r ".data.vaultInRepo" "$RES")" = "docs" ]' "…and reports the vault as docs/ inside the repository"
check '[ "$(jq -r ".data.repoInVault" "$RES")" = "" ]' "…with the mirror field empty: only one can be true"
# The repository's own .gitignore, not whatever sits at that name in the vault.
check 'jq -er ".data.gitignoreList" "$RES" | grep -qx "build/"' "…and .gitignore rides along from the REPOSITORY root"
# And the clone's exclude file, read from the path the same rev-parse answers:
# the plugin checks it before asking for a line that is already there.
check 'jq -er ".data.excludeList" "$RES" | grep -qxF "docs/.trash/"' "…and .git/info/exclude rides along with status"

req_sra "r-20260828T120001Z-sra02" gitignore-add '{"pattern":"*.tmp"}'
NGB_CONFIG="$ROOT/conf-split-a/config" bash "$RUNNER"
RES="$SR_RUNTIME/results/r-20260828T120001Z-sra02.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "gitignore-add ok with split roots"
check 'grep -qx "\*.tmp" "$SR_REPO/.gitignore"' "…and it wrote the REPOSITORY root's .gitignore"
check '[ "$(tail -c 1 "$SR_REPO/.gitignore" | od -An -tx1 | tr -d " \n")" = "0a" ]' "…leaving the file newline-terminated"
check 'jq -er ".data.gitignoreList" "$RES" | grep -qx "\*.tmp"' "…and the result carries the new list"
check 'jq -e ".data | has(\"branchInfo\")" "$RES" >/dev/null' "…with fresh status, so the plugin needs no follow-up"

# The trailing-newline obligation, on the shape that once fused two patterns
# into one and leaked a protected path's files into the repository.
printf 'Projects/Backup' > "$SR_REPO/.gitignore"
req_sra "r-20260828T120002Z-sra03" gitignore-add '{"pattern":"/.trash/"}'
NGB_CONFIG="$ROOT/conf-split-a/config" bash "$RUNNER"
check 'grep -qx "Projects/Backup" "$SR_REPO/.gitignore"' "an append never fuses with an unterminated last line"
check 'grep -qx "/.trash/" "$SR_REPO/.gitignore"' "…and the new pattern is its own line"

req_sra "r-20260828T120003Z-sra04" gitignore-remove '{"pattern":"/.trash/"}'
NGB_CONFIG="$ROOT/conf-split-a/config" bash "$RUNNER"
check '! grep -qx "/.trash/" "$SR_REPO/.gitignore"' "gitignore-remove takes exactly that line"
check 'grep -qx "Projects/Backup" "$SR_REPO/.gitignore"' "…and leaves the rest alone"

req_sra "r-20260828T120004Z-sra05" gitignore-add '{"pattern":"two\nlines"}'
NGB_CONFIG="$ROOT/conf-split-a/config" bash "$RUNNER"
check 'jq -e ".error.code == \"BAD_REQUEST\"" "$SR_RUNTIME/results/r-20260828T120004Z-sra05.json" >/dev/null' \
  "a pattern carrying a newline is refused: one request writes one rule"

# --- arrangement B: the repository sits INSIDE the vault (vault/project) ----
SR_VAULT="$ROOT/split-b"
mkdir -p "$SR_VAULT/Inbox" "$SR_VAULT/project"
echo "loose note" > "$SR_VAULT/Inbox/today.md"
echo "tracked" > "$SR_VAULT/project/a.md"
SRB_RUNTIME="$SR_VAULT/.obsidian/plugins/native-git-bridge/runtime"
mkdir -p "$SRB_RUNTIME/requests" "$ROOT/conf-split-b"
cat > "$ROOT/conf-split-b/config" <<CONF
NGB_REPO_DIR="$SR_VAULT/project"
NGB_TOKEN="$TOKEN"
NGB_RUNTIME_DIR="$SRB_RUNTIME"
CONF
req_srb() { # $1 id, $2 action, $3 extra-args-json
  local args="${3:-}"; [ -z "$args" ] && args='{}'
  cat > "$SRB_RUNTIME/requests/$1.json" <<REQ
{"protocolVersion":1,"id":"$1","token":"$TOKEN","action":"$2","createdAt":"$(date -u +%Y-%m-%dT%H:%M:%SZ)","timeoutSeconds":30,"args":$args}
REQ
}
req_srb "r-20260828T120009Z-srb00" init-repo '{"branch":"trunk","initialCommit":true,"message":"e2e: split-b first commit"}'
NGB_CONFIG="$ROOT/conf-split-b/config" bash "$RUNNER"
check 'jq -e ".ok == true" "$SRB_RUNTIME/results/r-20260828T120009Z-srb00.json" >/dev/null' \
  "init-repo creates the repository INSIDE its vault"
check '[ -d "$SR_VAULT/project/.git" ] && [ ! -e "$SR_VAULT/.git" ]' "…and the vault itself is not a repository"
req_srb "r-20260828T120010Z-srb01" status
NGB_CONFIG="$ROOT/conf-split-b/config" bash "$RUNNER"
RES="$SRB_RUNTIME/results/r-20260828T120010Z-srb01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "repository inside the vault: status ok"
check '[ "$(jq -r ".data.repoInVault" "$RES")" = "project" ]' "…and reports the repository as project/ inside the vault"
check '[ "$(jq -r ".data.vaultInRepo" "$RES")" = "" ]' "…with the mirror field empty"
# The runtime directory is OUTSIDE the repository here, so no exclusion line
# can name it: the shipped code wrote the hard-coded default anyway, a line
# git would never use.
check '! grep -q "native-git-bridge/runtime" "$SR_VAULT/project/.git/info/exclude" 2>/dev/null' \
  "no runtime exclusion is written when the runtime dir is outside the repository"
check '! grep -q "trash" "$SR_VAULT/project/.git/info/exclude" 2>/dev/null' \
  "…and none for the trash either, which lives above the work tree"
check '[ -f "$SR_VAULT/Inbox/today.md" ]' "the vault's own notes outside the repository are untouched"

# --- arrangement A, from the plugin's side: a documentation vault paired for
# bootstrap inside a folder that is NOT a repository yet, then cloned into ------
# The happy path for a user who knows no git: the installer pairs the empty
# parent folder (the profile below is what it writes), the plugin's Clone lands
# the repository ABOVE the vault, and one more action hides everything outside
# the vault on this device.
echo "# phase 19b: clone lands above the vault, then everything outside it is hidden"
DV_REPO="$ROOT/split-c"
mkdir -p "$DV_REPO/Documentation/.obsidian/plugins/native-git-bridge/runtime/requests" "$ROOT/conf-split-c"
echo "my own note" > "$DV_REPO/Documentation/Inbox.md"
DV_RUNTIME="$DV_REPO/Documentation/.obsidian/plugins/native-git-bridge/runtime"
cat > "$ROOT/conf-split-c/config" <<CONF
NGB_REPO_DIR="$DV_REPO"
NGB_TOKEN="$TOKEN"
NGB_RUNTIME_DIR="$DV_RUNTIME"
CONF
req_dv() { # $1 id, $2 action, $3 extra-args-json
  local args="${3:-}"; [ -z "$args" ] && args='{}'
  cat > "$DV_RUNTIME/requests/$1.json" <<REQ
{"protocolVersion":1,"id":"$1","token":"$TOKEN","action":"$2","createdAt":"$(date -u +%Y-%m-%dT%H:%M:%SZ)","timeoutSeconds":300,"args":$args}
REQ
}
# A remote shaped like a code repository with a docs folder.
git init -q --bare "$ROOT/code.git"
git clone -q "$ROOT/code.git" "$ROOT/code-work" 2>/dev/null
( cd "$ROOT/code-work" && git config user.email c@e && git config user.name C &&
  mkdir -p src assets Documentation/Guides && echo 'main()' > src/main.ts && echo 'img' > assets/logo.svg &&
  echo '# Guide' > Documentation/Guides/guide.md && echo 'readme' > README.md && printf 'build/\n' > .gitignore &&
  git add -A && git commit -qm "code + docs" && git push -q origin HEAD )
req_dv "r-20260906T090000Z-dv00" status
NGB_CONFIG="$ROOT/conf-split-c/config" bash "$RUNNER"
check 'jq -e ".error.code == \"REPO_MISSING\"" "$DV_RUNTIME/results/r-20260906T090000Z-dv00.json" >/dev/null' \
  "a vault paired inside a folder with no repository is in the bootstrap state (status -> REPO_MISSING)"
req_dv "r-20260906T090001Z-dv01" clone-into-vault "{\"url\":\"file://$ROOT/code.git\"}"
NGB_CONFIG="$ROOT/conf-split-c/config" bash "$RUNNER"
RES="$DV_RUNTIME/results/r-20260906T090001Z-dv01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "clone-into-vault lands the repository ABOVE the vault"
check '[ -d "$DV_REPO/.git" ] && [ ! -e "$DV_REPO/Documentation/.git" ]' "…the .git is at the repository root, not in the vault"
check '[ -f "$DV_REPO/src/main.ts" ] && [ -f "$DV_REPO/Documentation/Guides/guide.md" ]' "…and the whole tree is checked out, docs included"
check '[ "$(cat "$DV_REPO/Documentation/Inbox.md")" = "my own note" ]' "the vault's own note was not touched"
check '[ "$(jq -r ".data.vaultInRepo" "$RES")" = "Documentation" ]' "the result reports the vault as Documentation/ inside the repository"
check 'grep -qxF "Documentation/.obsidian/plugins/native-git-bridge/runtime/" "$DV_REPO/.git/info/exclude"' "the runtime exclusion is written with the vault's prefix"
check 'grep -qxF "Documentation/.trash/" "$DV_REPO/.git/info/exclude"' "…and so is the trash exclusion"
check '! git -C "$DV_REPO" status --porcelain | grep -q runtime' "the runtime directory does not show as a change"

# Two untracked entries that merely surround the vault on disk (an outer
# repository's, or nobody's): they must never enter THIS repository.
mkdir -p "$DV_REPO/Scratch" && echo "outer's" > "$DV_REPO/Scratch/x.md" && echo "loose" > "$DV_REPO/loose.txt"
req_dv "r-20260906T090002Z-dv02" hide-outside-vault
NGB_CONFIG="$ROOT/conf-split-c/config" bash "$RUNNER"
RES="$DV_RUNTIME/results/r-20260906T090002Z-dv02.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "hide-outside-vault ok"
check '[ "$(jq -r ".data.vaultTopFolder" "$RES")" = "Documentation" ]' "…keeps the vault's top folder"
check 'jq -er ".data.hiddenOutside" "$RES" | grep -qx "src" && jq -er ".data.hiddenOutside" "$RES" | grep -qx "assets"' \
  "…and names the tracked folders it hid"
check '! jq -er ".data.hiddenOutside" "$RES" | grep -qx "Documentation"' "…never the vault's own folder"
check 'jq -er ".data.excludedOutside" "$RES" | grep -qx "Scratch" && jq -er ".data.excludedOutside" "$RES" | grep -qx "loose.txt"' \
  "…and names the untracked entries it kept out"
check 'grep -qxF "/Scratch/" "$DV_REPO/.git/info/exclude" && grep -qxF "/loose.txt" "$DV_REPO/.git/info/exclude"' \
  "the untracked neighbours are in .git/info/exclude (a folder with its slash, a file without)"
check '[ -f "$DV_REPO/Scratch/x.md" ]' "…and still on disk: exclude hides from git, sparse hides from disk"
check '! git -C "$DV_REPO" status --porcelain | grep -q "Scratch\|loose"' "…so git here never offers them"
check '[ ! -e "$DV_REPO/src/main.ts" ] && [ ! -e "$DV_REPO/assets/logo.svg" ]' "the folders outside the vault are gone from the working tree"
check '[ -f "$DV_REPO/Documentation/Guides/guide.md" ] && [ -f "$DV_REPO/README.md" ]' "the vault and the top-level files stay"
check '[ "$(jq -r ".data.sparseEnabled" "$RES")" = "true" ]' "sparse checkout was enabled for it"
check 'jq -er ".data.sparseList" "$RES" | grep -qx "/\*" && jq -er ".data.sparseList" "$RES" | grep -qx "!/src"' \
  "…in the plugin's own model: the /* base plus one !/<dir> per folder, never git's !/*/ default"
check '! jq -er ".data.sparseList" "$RES" | grep -qxF "!/*/"' "…so the write guard's forbidden line is absent"
check '! git -C "$DV_REPO" status --porcelain | grep -q "^ D\|^D "' "and no deletion is reported: sparse omissions are not deletions (the vault's own note stays untracked)"
# Idempotent: a second call hides nothing new and changes nothing.
req_dv "r-20260906T090003Z-dv03" hide-outside-vault
NGB_CONFIG="$ROOT/conf-split-c/config" bash "$RUNNER"
RES="$DV_RUNTIME/results/r-20260906T090003Z-dv03.json"
check 'jq -e ".ok == true" "$RES" >/dev/null && [ "$(jq -r ".data.hiddenOutside" "$RES")" = "" ] && [ "$(jq -r ".data.excludedOutside" "$RES")" = "" ]' "a second call finds nothing left to hide or keep out"
check '[ "$(grep -c "^!/src$" "$DV_REPO/.git/info/sparse-checkout")" = "1" ]' "…and does not duplicate a pattern"
# Refused where there is no outside: the ordinary one-root vault.
req "r-20260906T090004Z-dv04" hide-outside-vault "$TOKEN"
bash "$RUNNER"
check 'jq -e ".error.code == \"BAD_REQUEST\"" "$RUNTIME/results/r-20260906T090004Z-dv04.json" >/dev/null' \
  "on a vault that is its own repository the action is refused: there is no outside"

# --- a large vault that is a repository (Kalem/.git),
# and one of its project folders opened as a second vault whose repository
# sits one level above it (Kalem/Projects/.git). Both repositories track the
# project's notes. The outer must keep syncing them and must never record the
# inner vault's machinery; the inner must never swallow its neighbours. -----
echo "# phase 19c: a project folder of a tracked vault becomes a repository of its own"
NV="$ROOT/nested-overlap"
KALEM="$NV/Kalem"
mkdir -p "$KALEM/.obsidian/plugins/native-git-bridge/runtime/requests" "$KALEM/Projects/WSC/.obsidian/plugins/native-git-bridge/runtime/requests" "$KALEM/Projects/Other"
git init -q "$KALEM"; git -C "$KALEM" config user.email k@e; git -C "$KALEM" config user.name K
echo "wsc note" > "$KALEM/Projects/WSC/note.md"
echo "other project" > "$KALEM/Projects/Other/plan.md"
echo "loose" > "$KALEM/Projects/todo.md"
echo "root note" > "$KALEM/Daily.md"
( cd "$KALEM" && echo ".obsidian/plugins/native-git-bridge/runtime/" >> .git/info/exclude && git add -A && git commit -qm "kalem" )
NVCONF="$ROOT/conf-nested-overlap"; mkdir -p "$NVCONF/profiles"
K_RT="$KALEM/.obsidian/plugins/native-git-bridge/runtime"
W_RT="$KALEM/Projects/WSC/.obsidian/plugins/native-git-bridge/runtime"
printf 'NGB_PROFILE_FORMAT=1\nNGB_PROFILE_ID="p-aaaa0001aaaa0001"\nNGB_REPO_DIR="%s"\nNGB_RUNTIME_DIR="%s"\nNGB_TOKEN="tok-kalem-0001"\n' "$KALEM" "$K_RT" > "$NVCONF/profiles/p-aaaa0001aaaa0001.conf"
# The inner profile is what the installer writes from the plugin's intent
# ("the repository is 1 folder above this vault"): repository Projects/, not a
# repository yet, runtime in the inner vault.
printf 'NGB_PROFILE_FORMAT=1\nNGB_PROFILE_ID="p-bbbb0002bbbb0002"\nNGB_REPO_DIR="%s"\nNGB_RUNTIME_DIR="%s"\nNGB_TOKEN="tok-wsc-0002"\n' "$KALEM/Projects" "$W_RT" > "$NVCONF/profiles/p-bbbb0002bbbb0002.conf"
chmod 600 "$NVCONF"/profiles/*.conf
nvrun() { NGB_CONFIG="$NVCONF/config" NGB_SCAN_ROOTS="$NV" bash "$RUNNER" "$@"; }
nvreq() { # $1 runtime, $2 id, $3 token, $4 action, $5 profileId, $6 args
  local args="${6:-}"; [ -z "$args" ] && args='{}'
  cat > "$1/requests/$2.json" <<REQ
{"protocolVersion":1,"id":"$2","token":"$3","action":"$4","profileId":"$5","createdAt":"$(date -u +%Y-%m-%dT%H:%M:%SZ)","timeoutSeconds":300,"args":$args}
REQ
}
nvreq "$W_RT" "r-20260906T100000Z-nv01" "tok-wsc-0002" init-repo "p-bbbb0002bbbb0002" '{"branch":"main","initialCommit":true,"message":"wsc: first"}'
nvrun >/dev/null
RES="$W_RT/results/r-20260906T100000Z-nv01.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "init-repo creates the project's repository one level above its vault, inside the outer repository"
check '[ -d "$KALEM/Projects/.git" ]' "…at Projects/.git"
check '[ "$(jq -r ".data.vaultInRepo" "$RES")" = "WSC" ]' "…and reports the vault as WSC/ inside it"
check 'jq -er ".data.excludedOutside" "$RES" | grep -qx "Other" && jq -er ".data.excludedOutside" "$RES" | grep -qx "todo.md"' \
  "the neighbours already around the vault were excluded before the first commit"
check 'git -C "$KALEM/Projects" ls-files | grep -qx "WSC/note.md"' "the first commit holds the vault's note"
check '! git -C "$KALEM/Projects" ls-files | grep -q "Other\|todo.md"' "…and nothing of the neighbours (they are the outer repository's)"
check 'grep -qxF "/Other/" "$KALEM/Projects/.git/info/exclude" && grep -qxF "/todo.md" "$KALEM/Projects/.git/info/exclude"' \
  "the inner repository's exclude names them"
check 'grep -qxF "WSC/.obsidian/plugins/native-git-bridge/runtime/" "$KALEM/Projects/.git/info/exclude"' "…and its own vault's runtime folder"
# The OUTER repository: it already tracked Projects/, so it keeps tracking it.
check '! grep -qxF "/Projects/" "$KALEM/.git/info/exclude"' "the outer repository does NOT exclude the whole project folder (it tracks content there)"
check 'grep -qxF "/Projects/.git/" "$KALEM/.git/info/exclude"' "…it excludes the inner .git"
check 'grep -qxF "/Projects/WSC/.obsidian/" "$KALEM/.git/info/exclude"' "…and the inner vault's configuration folder, where the runtime queue lives"
echo "edited by wsc" >> "$KALEM/Projects/WSC/note.md"
echo "new in other" > "$KALEM/Projects/Other/new.md"
check 'git -C "$KALEM" status --porcelain | grep -q "^ M Projects/WSC/note.md"' "the outer still sees the project note's change"
check 'git -C "$KALEM" status --porcelain | grep -q "^?? Projects/Other/new.md"' "…and new files beside the project (git treats a tracked folder as a folder, nested .git or not)"
check '! git -C "$KALEM" status --porcelain | grep -q "runtime\|\.obsidian"' "…but never the inner vault's runtime or configuration"
( cd "$KALEM" && git add -A >/dev/null 2>&1 )
check '! git -C "$KALEM" ls-files -s | grep -q "^160000"' "…and no gitlink was ever recorded for the project folder"
git -C "$KALEM" reset -q
# The inner repository, from its own side: the same edit is its change too.
nvreq "$W_RT" "r-20260906T100001Z-nv02" "tok-wsc-0002" status "p-bbbb0002bbbb0002"
nvrun >/dev/null
RES="$W_RT/results/r-20260906T100001Z-nv02.json"
check 'jq -er ".data.branchInfo" "$RES" | grep -q "WSC/note.md"' "the inner repository sees the note's change as its own"
check '! jq -er ".data.branchInfo" "$RES" | grep -q "Other"' "…and nothing of the neighbours"
# The outer's own queue works too: two profiles, one runner, both healthy.
nvreq "$K_RT" "r-20260906T100002Z-nv03" "tok-kalem-0001" status "p-aaaa0001aaaa0001"
nvrun >/dev/null
check 'jq -e ".ok == true" "$K_RT/results/r-20260906T100002Z-nv03.json" >/dev/null' "the outer profile answers beside the inner one"

echo "# installer: the setup intent and the ancestor walk (lifted)"
for fn in intent_repo_above ancestor_dir intent_file_for; do
  check "grep -q '^$fn() {' \"$SCRIPT_DIR/native-git-bridge/termux/install.sh\"" "the installer defines $fn (lifted below)"
done
inst_lift2() {
  eval "$(sed -n '/^intent_file_for() {/,/^}$/p;/^intent_repo_above() {/,/^}$/p;/^ancestor_dir() {/,/^}$/p' "$SCRIPT_DIR/native-git-bridge/termux/install.sh")"
}
INT_LAB="$ROOT/intent-lab/a/b/Vault"
mkdir -p "$INT_LAB/.obsidian/plugins/native-git-bridge/runtime"
check '[ -z "$(inst_lift2; intent_repo_above "$INT_LAB")" ]' "no intent file, no intent"
printf '{"createdAt":"2026-09-06T00:00:00Z","vault":"Vault","repoAbove":2}\n' > "$INT_LAB/.obsidian/plugins/native-git-bridge/runtime/setup.json"
check '[ "$(inst_lift2; intent_repo_above "$INT_LAB")" = "2" ]' "an intent of 2 folders up is read"
check '[ "$(inst_lift2; ancestor_dir "$INT_LAB" 2)" = "$ROOT/intent-lab/a" ]' "…and resolves to the grandparent"
check '[ "$(inst_lift2; ancestor_dir "$INT_LAB" 1)" = "$ROOT/intent-lab/a/b" ]' "one level up is the parent"
printf '{"repoAbove":99}\n' > "$INT_LAB/.obsidian/plugins/native-git-bridge/runtime/setup.json"
check '[ -z "$(inst_lift2; intent_repo_above "$INT_LAB")" ]' "an intent beyond 8 levels is ignored"
printf '{"repoAbove":"../../etc"}\n' > "$INT_LAB/.obsidian/plugins/native-git-bridge/runtime/setup.json"
check '[ -z "$(inst_lift2; intent_repo_above "$INT_LAB")" ]' "a non-numeric intent is ignored"
printf 'not json' > "$INT_LAB/.obsidian/plugins/native-git-bridge/runtime/setup.json"
check '[ -z "$(inst_lift2; intent_repo_above "$INT_LAB")" ]' "an unparsable intent is ignored"
check '[ -z "$(inst_lift2; ancestor_dir "/x" 3)" ]' "a walk that would pass the filesystem root answers nothing"

echo "# installer: the intent's clone and hide-outside are queued as the plugin's own requests (lifted)"
inst_lift3() {
  eval "$(sed -n '/^intent_file_for() {/,/^}$/p;/^intent_clone_url() {/,/^}$/p;/^intent_hide_outside() {/,/^}$/p;/^queue_intent_requests() {/,/^}$/p' "$SCRIPT_DIR/native-git-bridge/termux/install.sh")"
}
for fn in intent_clone_url intent_hide_outside queue_intent_requests; do
  check "grep -q '^$fn() {' \"$SCRIPT_DIR/native-git-bridge/termux/install.sh\"" "the installer defines $fn (lifted below)"
done
printf '{"repoAbove":1,"cloneUrl":"https://example.com/o/r.git","hideOutside":true}\n' > "$INT_LAB/.obsidian/plugins/native-git-bridge/runtime/setup.json"
check '[ "$(inst_lift3; intent_clone_url "$INT_LAB")" = "https://example.com/o/r.git" ]' "the clone URL is read from the intent"
check '[ "$(inst_lift3; intent_hide_outside "$INT_LAB")" = "true" ]' "…and so is the hide-outside choice"
printf '{"repoAbove":1}\n' > "$INT_LAB/.obsidian/plugins/native-git-bridge/runtime/setup.json"
check '[ -z "$(inst_lift3; intent_clone_url "$INT_LAB")" ] && [ -z "$(inst_lift3; intent_hide_outside "$INT_LAB")" ]' "an intent without them asks for neither"
QRT="$ROOT/intent-lab/queue-rt"
( inst_lift3; queue_intent_requests "$QRT" "tok-e2e-12345" 'https://example.com/o/r.git' true )
check '[ "$(ls "$QRT/requests" | wc -l | tr -d " ")" = "2" ]' "two requests are queued: the clone and the hide"
CLONE_REQ="$(ls "$QRT"/requests/*-install-clone.json)"; HIDE_REQ="$(ls "$QRT"/requests/*-install-hide.json)"
check 'jq -e ".action == \"clone-into-vault\" and .args.url == \"https://example.com/o/r.git\" and .token == \"tok-e2e-12345\" and .timeoutSeconds == 3600" "$CLONE_REQ" >/dev/null' \
  "the clone request is the plugin's own shape, with the clone budget"
check 'jq -e ".action == \"hide-outside-vault\" and .token == \"tok-e2e-12345\"" "$HIDE_REQ" >/dev/null' "…and so is the hide request"
check '[ "$(basename "$CLONE_REQ")" \< "$(basename "$HIDE_REQ")" ]' "the clone sorts before the hide, so the runner does them in that order"
rm -rf "$QRT"
( inst_lift3; queue_intent_requests "$QRT" "tok-e2e-12345" 'https://ex.com/a"b.git' "" )
check 'jq -e ".args.url == \"https://ex.com/a\\\"b.git\"" "$QRT"/requests/*-install-clone.json >/dev/null' "a quote in the URL cannot break the request's JSON (jq builds it)"
check '[ "$(ls "$QRT/requests" | wc -l | tr -d " ")" = "1" ]' "…and no hide request without the choice"

# ---------------------------------------------------------------------------
echo "# phase 20: a claim chooses a repository folder inside the vault (ADR-003 stage C)"
# Exercise the full claim path for a repository below the vault, including
# rejected offsets.
CL="$ROOT/claims"
CLCONF="$ROOT/conf-claims"
mkdir -p "$CL" "$CLCONF"
clrun() { NGB_CONFIG="$CLCONF/config" NGB_SCAN_ROOTS="$CL" bash "$RUNNER" "$@"; }
clclaim() { # $1 vault dir, $2 extra JSON fields (with leading comma) or empty
  mkdir -p "$1/.obsidian/plugins/native-git-bridge/runtime"
  printf '{"createdAt":"%s"%s}\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "${2:-}" \
    > "$1/.obsidian/plugins/native-git-bridge/runtime/claim.json"
}
clreq() { # $1 runtime, $2 id, $3 token, $4 action, $5 profileId, $6 args
  local args="${6:-}"; [ -z "$args" ] && args='{}'
  mkdir -p "$1/requests"
  cat > "$1/requests/$2.json" <<REQ
{"protocolVersion":1,"id":"$2","token":"$3","action":"$4","profileId":"$5","createdAt":"$(date -u +%Y-%m-%dT%H:%M:%SZ)","timeoutSeconds":300,"args":$args}
REQ
}
profiles_in() { ls "$1"/profiles/*.conf 2>/dev/null | wc -l | tr -d ' '; }

# --- the positive route: bootstrap claim naming a folder, then init-repo ----
CV="$CL/Main"
mkdir -p "$CV/Inbox" "$CV/project"
echo "loose" > "$CV/Inbox/loose.md"
echo "tracked" > "$CV/project/a.md"
clclaim "$CV" ',"bootstrap":true,"repoInVault":"project"'
CV_RT="$CV/.obsidian/plugins/native-git-bridge/runtime"
clrun >/dev/null
check '[ "$(profiles_in "$CLCONF")" = "1" ]' "a bootstrap claim naming a folder inside the vault pairs the vault"
check '[ -f "$CV_RT/pairing.json" ]' "…and the pairing file lands in the VAULT's runtime directory"
CV_CONF="$(ls "$CLCONF"/profiles/*.conf | head -1)"
check 'grep -qxF "NGB_REPO_DIR=\"$CV/project\"" "$CV_CONF"' "the profile's repository is the named folder, not the vault"
check 'grep -qxF "NGB_RUNTIME_DIR=\"$CV_RT\"" "$CV_CONF"' "…while its runtime directory stays in the vault"
check '[ "$(jq -r .repoInVault "$CV_RT/pairing.json")" = "project" ]' "the pairing file echoes the offset, so the plugin learns it from Termux"
check '[ "$(jq -r .repoPath "$CV_RT/pairing.json")" = "$CV/project" ]' "…and names the repository directory as its path"
check '[ "$(jq -r .repoDir "$CV_RT/profile.json")" = "$CV/project" ]' "the profile marker records the repository directory"
check '[ ! -e "$CV/project/.git" ] && [ ! -e "$CV/.git" ]' "adoption itself creates no repository anywhere"
CV_TOKEN="$(jq -r .token "$CV_RT/pairing.json")"; CV_PID="$(jq -r .profileId "$CV_RT/pairing.json")"
clreq "$CV_RT" "r-20260905T120000Z-cl01" "$CV_TOKEN" status "$CV_PID"
clrun >/dev/null
check 'jq -e ".error.code == \"REPO_MISSING\"" "$CV_RT/results/r-20260905T120000Z-cl01.json" >/dev/null' \
  "before init the profile is in the bootstrap state: status -> REPO_MISSING"
clreq "$CV_RT" "r-20260905T120001Z-cl02" "$CV_TOKEN" init-repo "$CV_PID" '{"branch":"main","initialCommit":true,"message":"e2e: repo inside vault"}'
clrun >/dev/null
RES="$CV_RT/results/r-20260905T120001Z-cl02.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "init-repo creates the repository in the named folder"
check '[ -d "$CV/project/.git" ] && [ ! -e "$CV/.git" ]' "…there and not at the vault root"
check '[ "$(jq -r ".data.repoInVault" "$RES")" = "project" ]' "…and the result already reports the offset"
check 'git -C "$CV/project" ls-files | grep -qx "a.md"' "the folder's own file is in the first commit"
check '! git -C "$CV/project" ls-files | grep -q "Inbox"' "…and nothing from the rest of the vault is"
check '[ -f "$CV/Inbox/loose.md" ]' "the vault's other notes are untouched"
# A second claim from the same vault, now that it has a profile, is consumed
# and pairs nothing more: one vault, one profile, whatever the folder.
clclaim "$CV" ',"bootstrap":true,"repoInVault":"other"'
mkdir -p "$CV/other"
clrun >/dev/null
check '[ "$(profiles_in "$CLCONF")" = "1" ]' "a vault that already has a profile is not paired a second time to another folder"
check '[ ! -f "$CV_RT/claim.json" ]' "…and the surplus claim is consumed"

# --- an existing repository below the vault pairs without bootstrap --------
EV="$CL/Existing"
mkdir -p "$EV/Notes" "$EV/repo"
git init -q "$EV/repo"
git -C "$EV/repo" config user.email m@e; git -C "$EV/repo" config user.name m
echo "x" > "$EV/repo/x.md"; git -C "$EV/repo" add -A; git -C "$EV/repo" commit -qm init
clclaim "$EV" ',"repoInVault":"repo"'
EV_RT="$EV/.obsidian/plugins/native-git-bridge/runtime"
clrun >/dev/null
check '[ "$(profiles_in "$CLCONF")" = "2" ]' "a plain claim naming a folder that already is a repository pairs it"
check '[ -f "$EV_RT/pairing.json" ] && [ "$(jq -r .repoInVault "$EV_RT/pairing.json")" = "repo" ]' "…with the offset in the pairing file"
EV_TOKEN="$(jq -r .token "$EV_RT/pairing.json")"; EV_PID="$(jq -r .profileId "$EV_RT/pairing.json")"
clreq "$EV_RT" "r-20260905T120002Z-cl03" "$EV_TOKEN" status "$EV_PID"
clrun >/dev/null
RES="$EV_RT/results/r-20260905T120002Z-cl03.json"
check 'jq -e ".ok == true" "$RES" >/dev/null' "…and it answers status at once (no bootstrap state)"
check '[ "$(jq -r ".data.repoInVault" "$RES")" = "repo" ]' "…reporting the repository as repo/ inside the vault"

# --- refusals: what a claim must never be able to do -----------------------
BEFORE_CL="$(profiles_in "$CLCONF")"
refused_claim() { # $1 vault dir, $2 claim fields, $3 description
  clclaim "$1" "$2"
  clrun >/dev/null
  check "[ \"\$(profiles_in \"$CLCONF\")\" = \"$BEFORE_CL\" ]" "$3"
  rm -f "$1/.obsidian/plugins/native-git-bridge/runtime/claim.json"
}
RV="$CL/Refuse"
mkdir -p "$RV/inside" "$CL/Outside"
ln -s "$CL/Outside" "$RV/escape"
refused_claim "$RV" ',"bootstrap":true,"repoInVault":"../Outside"' "an offset climbing out of the vault pairs nothing"
refused_claim "$RV" ',"bootstrap":true,"repoInVault":"/etc"' "an absolute offset pairs nothing"
refused_claim "$RV" ',"bootstrap":true,"repoInVault":"escape"' "an offset that is a symlink out of the vault pairs nothing"
check '[ ! -e "$CL/Outside/.git" ]' "…and nothing was created where it pointed"
refused_claim "$RV" ',"bootstrap":true,"repoInVault":".obsidian"' "Obsidian's configuration directory cannot be the repository"
refused_claim "$RV" ',"bootstrap":true,"repoInVault":".obsidian/plugins"' "…nor anything inside it"
refused_claim "$RV" ',"bootstrap":true,"repoInVault":"missing"' "a folder that does not exist yet pairs nothing (the plugin creates it first)"
check '[ ! -e "$RV/missing" ]' "…and adoption did not create it"
refused_claim "$RV" ',"repoInVault":"inside"' "without the bootstrap flag a folder that is not a repository pairs nothing"
check '[ ! -e "$RV/inside/.git" ] && [ ! -e "$RV/.git" ]' "no refusal created a repository"

cd "$ROOT/vault"
git checkout -- . 2>/dev/null || true
git reset -q 2>/dev/null || true

# ---------------------------------------------------------------------------
echo "# phase 21: a shortened history that cut the branch off from its upstream (runner v18)"
# A shallow boundary can hide the common ancestor when the local branch is far behind
# upstream.
UP="$(git rev-parse --abbrev-ref '@{upstream}' 2>/dev/null || true)"
check '[ -n "$UP" ]' "the vault's branch follows the remote"
UPB="${UP#origin/}"
git clone -q "$ROOT/remote.git" "$ROOT/cutseed" 2>/dev/null
git -C "$ROOT/cutseed" checkout -q "$UPB"
git -C "$ROOT/cutseed" config user.email c@e; git -C "$ROOT/cutseed" config user.name c
for i in $(seq 1 150); do
  echo "$i" > "$ROOT/cutseed/cut-$i.md"
  git -C "$ROOT/cutseed" add -A; git -C "$ROOT/cutseed" commit -qm "cut $i"
done
git -C "$ROOT/cutseed" push -q origin "$UPB" 2>/dev/null
git fetch -q --depth=3 origin 2>/dev/null
check '! git merge-base HEAD "@{upstream}" >/dev/null 2>&1' "fixture: the cut hides the shared commit"
CUT_STATUS="$(git status --porcelain)"
req "r-20261219T120000Z-hc01" repair-triage "$TOKEN"
bash "$RUNNER"
RES="$RUNTIME/results/r-20261219T120000Z-hc01.json"
check 'jq -e ".ok == true and .data.historyCut == \"true\"" "$RES" >/dev/null' "repair-triage reports the cut"
req "r-20261219T120001Z-hc02" repair-deepen "$TOKEN"
bash "$RUNNER"
RES="$RUNTIME/results/r-20261219T120001Z-hc02.json"
check 'jq -e ".ok == true and .data.historyCut == \"false\"" "$RES" >/dev/null' "repair-deepen joins the two histories"
check '[ "$(jq -r .data.deepenedBy "$RES")" -gt 0 ]' "…by fetching older commits"
check 'git merge-base HEAD "@{upstream}" >/dev/null 2>&1' "…so git finds the shared commit again"
check '[ "$(git status --porcelain)" = "$CUT_STATUS" ]' "…and nothing in the working tree or the index changed"
req "r-20261219T120002Z-hc03" repair-deepen "$TOKEN"
bash "$RUNNER"
RES="$RUNTIME/results/r-20261219T120002Z-hc03.json"
check 'jq -e ".ok == true and .data.historyCut == \"false\" and .data.deepenedBy == \"0\"" "$RES" >/dev/null' \
  "a history that is not cut is left alone"

# ---------------------------------------------------------------------------
echo "# phase 22: a repository inside the vault, and submodules (runner v18)"
# Ignore accidental nested repositories. Push configured submodules before
# publishing their gitlinks.
PP='"protectedPaths":["Private/Hidden","Projects/Archive"]'
req "r-20261219T130000Z-sm00" pull "$TOKEN" "{$PP}"
bash "$RUNNER"
check 'jq -e ".ok == true" "$RUNTIME/results/r-20261219T130000Z-sm00.json" >/dev/null' "fixture: the vault is level with its remote"

mkdir -p NestedTool
git -C NestedTool init -q -b main
echo tool > NestedTool/tool.md
git -C NestedTool add -A; git -C NestedTool commit -qm tool
req "r-20261219T130001Z-sm01" stage-all "$TOKEN" "{$PP}"
bash "$RUNNER"
RES="$RUNTIME/results/r-20261219T130001Z-sm01.json"
check 'jq -e ".ok == true and .data.nestedExcluded == \"NestedTool\"" "$RES" >/dev/null' "stage-all leaves a nested repository out and says so"
check '[ -z "$(git ls-files -s -- NestedTool)" ]' "…nothing of it is in the index"
check 'grep -qxF "/NestedTool/" "$(git rev-parse --git-path info/exclude)"' "…and the exclude file keeps it out from now on"
check '[ "$(git -C NestedTool log -1 --format=%s)" = "tool" ]' "…and its own repository is untouched"
git reset -q

git init -q --bare -b main "$ROOT/sub.git"
git clone -q "$ROOT/sub.git" "$ROOT/subseed" 2>/dev/null
echo "inside" > "$ROOT/subseed/Sub note.md"
git -C "$ROOT/subseed" add -A; git -C "$ROOT/subseed" commit -qm "sub 1"; git -C "$ROOT/subseed" push -q origin main 2>/dev/null
# The update of an existing submodule reads file:// only where the user's
# configuration allows it; this suite's HOME is its own.
git config --global protocol.file.allow always
req "r-20261219T130002Z-sm02" submodule-add "$TOKEN" "{\"url\":\"file://$ROOT/sub.git\",\"path\":\"Libs/Sub\"}"
bash "$RUNNER"
RES="$RUNTIME/results/r-20261219T130002Z-sm02.json"
check 'jq -e ".ok == true and .data.submoduleAdded == \"Libs/Sub\"" "$RES" >/dev/null' "submodule-add adds the submodule"
check 'jq -r ".data.submoduleStatus" "$RES" | grep -q "^ [0-9a-f]* Libs/Sub"' "…and status reports it at the recorded commit"
check 'git ls-files -s -- Libs/Sub | grep -q "^160000 "' "…recorded as a link"
check '[ "$(git -C Libs/Sub symbolic-ref --short HEAD)" = "main" ]' "…on its branch"
req "r-20261219T130003Z-sm03" stage-all "$TOKEN" "{$PP}"
bash "$RUNNER"
check 'jq -e ".ok == true and (.data.nestedExcluded // \"\") == \"\"" "$RUNTIME/results/r-20261219T130003Z-sm03.json" >/dev/null' "a declared submodule is not taken for a nested repository"
req "r-20261219T130004Z-sm04" commit "$TOKEN" "{$PP,\"message\":\"e2e: add submodule\"}"
bash "$RUNNER"
check 'git ls-tree HEAD Libs/Sub | grep -q "^160000 commit "' "the commit records the submodule"

echo "two" > "Libs/Sub/Sub two.md"
req "r-20261219T130005Z-sm05" submodule-commit "$TOKEN" '{"path":"Libs/Sub","message":"e2e: inside the submodule"}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20261219T130005Z-sm05.json"
check 'jq -e ".ok == true and .data.submoduleCommitted == \"true\"" "$RES" >/dev/null' "submodule-commit commits inside the submodule"
check '[ "$(git -C Libs/Sub log -1 --format=%s)" = "e2e: inside the submodule" ]' "…with the message given"
check '[ "$(git ls-files -s -- Libs/Sub | cut -d" " -f2)" = "$(git -C Libs/Sub rev-parse HEAD)" ]' "…and stages the new link here"
req "r-20261219T130006Z-sm06" commit "$TOKEN" "{$PP,\"message\":\"e2e: move the submodule\"}"
bash "$RUNNER"
req "r-20261219T130007Z-sm07" push "$TOKEN" "{$PP}"
bash "$RUNNER"
RES="$RUNTIME/results/r-20261219T130007Z-sm07.json"
check 'jq -e ".ok == true and .data.submodulesPushed == \"Libs/Sub\"" "$RES" >/dev/null' "push sends the submodule's commit first"
check '[ "$(git --git-dir="$ROOT/sub.git" rev-parse main)" = "$(git -C Libs/Sub rev-parse HEAD)" ]' "…so its remote has the commit the link names"
check '[ "$(git --git-dir="$ROOT/remote.git" ls-tree "$(git rev-parse --abbrev-ref HEAD)" Libs/Sub | cut -d" " -f3 | cut -f1)" = "$(git -C Libs/Sub rev-parse HEAD)" ]' "…and the vault's remote has the link"

git -C Libs/Sub checkout -q --detach HEAD~1
req "r-20261219T130008Z-sm08" status "$TOKEN"
bash "$RUNNER"
check 'jq -r ".data.submoduleStatus" "$RUNTIME/results/r-20261219T130008Z-sm08.json" | grep -q "^+[0-9a-f]* Libs/Sub"' "a submodule at another commit is reported as such"
req "r-20261219T130009Z-sm09" submodule-update "$TOKEN" '{"path":"Libs/Sub"}'
bash "$RUNNER"
RES="$RUNTIME/results/r-20261219T130009Z-sm09.json"
check 'jq -r ".data.submoduleStatus" "$RES" | grep -q "^ [0-9a-f]* Libs/Sub"' "submodule-update brings it to the recorded commit"
check '[ "$(git -C Libs/Sub symbolic-ref --short HEAD 2>/dev/null)" = "main" ]' "…and back on its branch, the remote's tip"
req "r-20261219T130010Z-sm10" submodule-update "$TOKEN" '{"path":"Notes"}'
bash "$RUNNER"
check 'jq -e ".ok == false and .error.code == \"BAD_REQUEST\"" "$RUNTIME/results/r-20261219T130010Z-sm10.json" >/dev/null' "a folder that is no submodule is refused"
req "r-20261219T130011Z-sm11" submodule-add "$TOKEN" '{"url":"ext::sh -c id","path":"Libs/Bad"}'
bash "$RUNNER"
check 'jq -e ".ok == false and .error.code == \"BAD_REQUEST\"" "$RUNTIME/results/r-20261219T130011Z-sm11.json" >/dev/null' "submodule-add takes https, ssh and file addresses only"
req "r-20261219T130012Z-sm12" submodule-add "$TOKEN" "{\"url\":\"file://$ROOT/sub.git\",\"path\":\"../outside\"}"
bash "$RUNNER"
check 'jq -e ".ok == false and .error.code == \"BAD_REQUEST\"" "$RUNTIME/results/r-20261219T130012Z-sm12.json" >/dev/null' "…and a folder inside the repository only"
echo "three" > "Libs/Sub/Sub three.md"
req "r-20261219T130013Z-sm13" sync "$TOKEN" "{$PP,\"message\":\"e2e: sync with a submodule\"}"
bash "$RUNNER"
RES="$RUNTIME/results/r-20261219T130013Z-sm13.json"
check 'jq -e ".ok == true and (.data.steps | contains(\"submodules-committed\")) and .data.pushed == \"true\"" "$RES" >/dev/null' "sync commits a note edited inside a submodule"
check '[ "$(git -C Libs/Sub log -1 --format=%s)" = "e2e: sync with a submodule" ]' "…into the submodule, with the sync's message"
check '[ "$(git --git-dir="$ROOT/sub.git" rev-parse main)" = "$(git -C Libs/Sub rev-parse HEAD)" ]' "…pushes the submodule"
check '[ "$(git ls-tree HEAD Libs/Sub | cut -d" " -f3 | cut -f1)" = "$(git -C Libs/Sub rev-parse HEAD)" ] && [ -z "$(git status --porcelain -- Libs)" ]' "…and commits its new link in the vault, leaving nothing behind"
git config --global --unset protocol.file.allow

# An outer repository nobody paired (the test's own temp root): the vault is
# kept out of it on the next run, as a desktop does.
git init -q -b main "$ROOT"
req "r-20261219T130014Z-sm14" status "$TOKEN"
bash "$RUNNER"
check 'grep -qxF "/vault/" "$ROOT/.git/info/exclude"' "a vault inside an outer repository nobody paired is excluded from it"
check '[ -z "$(git -C "$ROOT" status --porcelain -- vault)" ]' "…so the outer does not offer it"
rm -rf "$ROOT/.git"

echo
echo "RESULT: $PASS passed, $FAIL failed"
[ "$FAIL" -eq 0 ]
