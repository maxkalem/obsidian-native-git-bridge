#!/data/data/com.termux/files/usr/bin/bash
# Native Git Bridge - Termux runner (protocol v1).
# One-shot: drains the pending requests of EVERY paired vault (profile), writes
# results, exits. Never daemonizes.
# Security: per-profile token check, action allow-list, validated paths,
# argv arrays only, git pinned to the profile's own repository.
set -u
umask 077

RUNNER_VERSION=18
PROFILE_FORMAT=1

# The store: one directory holding profiles/<id>.conf (one per paired vault),
# runner.sh itself and the cross-profile lock. NGB_CONFIG keeps naming the
# LEGACY single-repo config file; when it is set, its directory becomes the
# config dir, so a test harness (or a relocated setup) can move the whole store.
NGB_CONFIG="${NGB_CONFIG:-}"
if [ -n "$NGB_CONFIG" ]; then
  NGB_CONFIG_DIR="${NGB_CONFIG_DIR:-$(dirname "$NGB_CONFIG")}"
else
  NGB_CONFIG_DIR="${NGB_CONFIG_DIR:-$HOME/.config/native-git-bridge}"
  NGB_CONFIG="$NGB_CONFIG_DIR/config"
fi
PROFILES_DIR="$NGB_CONFIG_DIR/profiles"
# One runner drains every profile, so the single-instance lock is global and
# lives with the profiles, not inside one vault's runtime directory.
LOCK_DIR="$NGB_CONFIG_DIR/.runner.lock"
NGB_LOG_MAX_BYTES="${NGB_LOG_MAX_BYTES:-262144}"
# Forced `--progress` writes one carriage-return chunk per percent, so the
# progress stream of a large fetch grows fast. It is a live view, not a record:
# the newest half is all anyone reads.
NGB_PROG_MAX_BYTES="${NGB_PROG_MAX_BYTES:-65536}"

# Interactive runs use the same queue and lock. Git may prompt in Termux and
# save credentials for this repository.
NGB_INTERACTIVE=0
[ "${1:-}" = "interactive" ] && NGB_INTERACTIVE=1

if [ "$NGB_INTERACTIVE" = 1 ]; then
  # A person is at the terminal, so git is allowed to ask. Prompts go to
  # /dev/tty, which the progress capture does not redirect, so they stay
  # visible even while stderr is being written to the progress stream.
  export GIT_TERMINAL_PROMPT=1
else
  # Never let git block on an interactive credential prompt: with a missing or
  # expired PAT the command must fail fast with a clear stderr, not hang.
  export GIT_TERMINAL_PROMPT=0
  export GCM_INTERACTIVE=never
  export SSH_ASKPASS=/bin/false
fi

# Interactive-terminal colors (v17): a finished request paints its verdict
# green or red. Only when stderr, where the narration goes, is a real
# terminal: the progress files and any piped run stay plain text.
if [ "$NGB_INTERACTIVE" = 1 ] && [ -t 2 ] && [ -z "${NO_COLOR:-}" ]; then
  NGB_CI_GREEN="$(printf '\033[32m')"
  NGB_CI_RED="$(printf '\033[31m')"
  NGB_CI_CYAN="$(printf '\033[36m')"
  NGB_CI_OFF="$(printf '\033[0m')"
else
  NGB_CI_GREEN=""; NGB_CI_RED=""; NGB_CI_CYAN=""; NGB_CI_OFF=""
fi
NGB_CI_SEP="--------------------"

die() { echo "native-git-bridge-runner: $*" >&2; exit 1; }

command -v git >/dev/null 2>&1 || die "git not installed (pkg install git)"
command -v jq  >/dev/null 2>&1 || die "jq not installed (pkg install jq)"

mkdir -p "$PROFILES_DIR" 2>/dev/null || die "config dir not writable: $NGB_CONFIG_DIR"
chmod 700 "$NGB_CONFIG_DIR" "$PROFILES_DIR" 2>/dev/null || true

# Until a profile is activated, log lines go next to the profiles. Every
# activated profile switches LOG_FILE to its own runtime/runner.log, which is
# what the plugin's bridge check reads.
LOG_FILE="$NGB_CONFIG_DIR/runner.log"
PROFILE_ID=""
PROFILE_FILE=""
NGB_REPO_DIR=""
# The vault root of the active profile, derived from its runtime directory.
NGB_VAULT_DIR=""
NGB_TOKEN=""
NGB_RUNTIME_DIR=""
REQ_DIR=""; PROC_DIR=""; RES_DIR=""; CAN_DIR=""; DONE_DIR=""; PROG_DIR=""

log() {
  # Never log tokens or credentialed URLs.
  printf '%s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$*" >> "$LOG_FILE"
  if [ "$(wc -c < "$LOG_FILE" 2>/dev/null || echo 0)" -gt "$NGB_LOG_MAX_BYTES" ]; then
    tail -c $((NGB_LOG_MAX_BYTES / 2)) "$LOG_FILE" > "$LOG_FILE.tmp" && mv "$LOG_FILE.tmp" "$LOG_FILE"
  fi
}

# Mirror cross-profile events to each healthy profile's log so diagnostics can
# distinguish an empty queue from a missing trigger.
log_every_profile() {
  local conf saved="$LOG_FILE"
  log "$@"
  for conf in "${HEALTHY_FILES[@]}"; do
    read_profile_file "$conf" || continue
    [ -d "$P_RUNTIME" ] || continue
    LOG_FILE="$P_RUNTIME/runner.log"
    [ "$LOG_FILE" != "$saved" ] && log "$@"
  done
  LOG_FILE="$saved"
}

# An HTTPS token can occupy the username alone. Redact all userinfo and known
# token formats in helper errors.
redact_url() {
  sed -E \
    -e 's#([A-Za-z][A-Za-z0-9+.-]*://)git@#\1@NGB_KEEP_GIT@#g' \
    -e 's#([A-Za-z][A-Za-z0-9+.-]*://)[^/@[:space:]]+@#\1***@#g' \
    -e 's#@NGB_KEEP_GIT@#git@#g' \
    -e 's#\b(gh[pousr]_|github_pat_|glpat-)[A-Za-z0-9_-]{8,}#\1***#g' \
    -e 's#\b([Bb]earer|[Tt]oken)[[:space:]]+[A-Za-z0-9._-]{8,}#\1 ***#g'
}

# ---- validation helpers ------------------------------------------------------

# Bash patterns avoid a process per field. Match bytes in the C locale so
# malformed input cannot hide control bytes.
valid_id() { [[ "$1" =~ ^r-[0-9A-Za-z.TZ:-]{1,64}$ ]]; }

# True when $1 holds a control character, judged byte by byte.
has_cntrl() {
  local LC_ALL=C
  [[ "$1" == *[[:cntrl:]]* ]]
}

# Opaque profile id. It is also a FILE NAME (profiles/<id>.conf), so the
# charset is deliberately tiny: no dots, no slashes, nothing to traverse with.
valid_profile_id() { [[ "$1" =~ ^p-[0-9a-f]{8,32}$ ]]; }

# Tokens are compared verbatim; the charset only has to keep the profile file
# (KEY="value" lines) parsable and unambiguous.
valid_token() { [[ "$1" =~ ^[A-Za-z0-9._-]{8,128}$ ]]; }

# Pass validated URLs as separate arguments. Reject option prefixes, HTTP,
# whitespace, controls and non-ASCII bytes. Forbid passwords everywhere and all
# HTTPS userinfo. SSH may include a username.
NGB_MAX_URL_LEN="${NGB_MAX_URL_LEN:-512}"
valid_remote_url() {
  local u="$1"
  [ -n "$u" ] || return 1
  [ "${#u}" -le "$NGB_MAX_URL_LEN" ] || return 1
  case "$u" in -*) return 1 ;; esac
  printf '%s' "$u" | LC_ALL=C grep -Eq '^[!-~]+$' || return 1
  printf '%s' "$u" | grep -Eq '^[A-Za-z][A-Za-z0-9+.-]*://[^/@]*:[^/@]*@' && return 1
  printf '%s' "$u" | grep -Eiq '^https://[^/@]+@' && return 1
  case "$u" in
    https://*|ssh://*) return 0 ;;
    # A local repository, e.g. a copy on the SD card. It carries no protocol
    # and cannot execute anything; the dangerous git URL forms (ext::, git::)
    # are not in this list and their arguments contain spaces anyway.
    file:///*) return 0 ;;
  esac
  # scp-like form: user@host:path
  printf '%s' "$u" | grep -Eq '^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+:[^ ]+$' && return 0
  return 1
}

# Branch names: a safe subset of git's rules (no leading '-', no "..", no
# trailing ".lock", no control characters, no refspec punctuation).
valid_branch_name() {
  local b="$1"
  [ -n "$b" ] || return 1
  [ "${#b}" -le 100 ] || return 1
  printf '%s' "$b" | grep -Eq '^[A-Za-z0-9][A-Za-z0-9._/-]*$' || return 1
  case "$b" in *..*|*.lock|*/|*//*) return 1 ;; esac
  return 0
}

# Values stored in a profile file: absolute path, no quotes, no control chars.
valid_abs_path() {
  local p="$1"
  case "$p" in
    /*) : ;;
    *) return 1 ;;
  esac
  case "$p" in *'"'*|*'\'*) return 1 ;; esac
  has_cntrl "$p" && return 1
  return 0
}

# Claims can name only a relative path below the vault. Reject characters that
# could break the profile format.
valid_repo_offset() {
  local o="$1"
  [ -n "$o" ] || return 1
  [ "${#o}" -le 512 ] || return 1
  case "$o" in
    /*|*/|*//*|*\\*|*'"'*|~*|:*) return 1 ;;
    .|./*|*/.|*/./*|..|../*|*/..|*/../*) return 1 ;;
  esac
  has_cntrl "$o" && return 1
  return 0
}

valid_rel_path() {
  # repository-relative: not empty, no leading /, no backslash, no '..' segment,
  # no control chars, not inside .git, no git pathspec magic.
  local p="$1"
  [ -n "$p" ] || return 1
  case "$p" in
    # A leading ':' is git pathspec magic (":/", ":(exclude)…", ":!…"). It
    # would change what a path argument MEANS to git: ":/" as a stage-file
    # path would stage the whole repo, bypassing the protected-path excludes.
    /*|*\\*|~*|:*) return 1 ;;
    ..|../*|*/..|*/../*) return 1 ;;
  esac
  # Reject .git as ANY segment, case-insensitively: Android shared storage is
  # case-insensitive, so ".GIT/config" would resolve to the real .git/config.
  local lower
  lower="$(printf '%s' "$p" | tr '[:upper:]' '[:lower:]')"
  case "$lower" in
    .git|.git/*|*/.git|*/.git/*) return 1 ;;
  esac
  has_cntrl "$p" && return 1
  return 0
}

# ---- result writing ----------------------------------------------------------

# ---- large-payload-safe JSON building ---------------------------------------
# A single execve() argument is limited to 128 KB on Linux, so big git output
# (status of a large vault, sparse lists, diffs, file contents) must NOT be
# passed via --arg. We stage each field in a temp file and use jq --rawfile.

NGB_FIELD_MAX_BYTES="${NGB_FIELD_MAX_BYTES:-4194304}"
JSON_TMPDIR=""

# Creates the directory on first use and prints it. Call it in the CURRENT
# shell (`json_tmpdir >/dev/null`, then read $JSON_TMPDIR) rather than in a
# `$(…)`: inside a subshell the assignment is lost and every caller would
# mint a directory of its own, which json_cleanup never sees.
json_tmpdir() {
  [ -n "$JSON_TMPDIR" ] || JSON_TMPDIR="$(mktemp -d)"
  printf '%s' "$JSON_TMPDIR"
}

json_cleanup() { [ -n "$JSON_TMPDIR" ] && rm -rf "$JSON_TMPDIR"; JSON_TMPDIR=""; }

# Count bytes in the C locale without spawning a process for each field.
BYTE_LEN=0
byte_len() {
  local LC_ALL=C
  BYTE_LEN="${#1}"
}

# obj_from_fields name1 value1 name2 value2 ... -> JSON object on stdout
obj_from_fields() {
  [ -n "$JSON_TMPDIR" ] || json_tmpdir >/dev/null
  local dir="$JSON_TMPDIR"
  local -a args=()
  local filter="{" first=1 name value f i=0
  while [ "$#" -ge 2 ]; do
    name="$1"; value="$2"; shift 2
    i=$((i + 1))
    f="$dir/f$i"
    printf '%s' "$value" > "$f"
    byte_len "$value"
    if [ "$BYTE_LEN" -gt "$NGB_FIELD_MAX_BYTES" ]; then
      head -c "$NGB_FIELD_MAX_BYTES" "$f" > "$f.cut" && mv "$f.cut" "$f"
      printf '\n(truncated by runner)' >> "$f"
    fi
    args+=(--rawfile "v$i" "$f")
    [ "$first" = 1 ] || filter="$filter,"
    first=0
    filter="$filter\"$name\":\$v$i"
  done
  filter="$filter}"
  jq -n "${args[@]}" "$filter"
}

write_result() {
  # $1 id, $2 action, $3 ok(true/false), $4 exitCode, $5 dataJson, $6 errorJson, $7 startedAt
  local id="$1" action="$2" ok="$3" ec="$4" data="$5" err="$6" started="$7"
  mkdir -p "$RES_DIR" 2>/dev/null || true
  local tmp="$RES_DIR/$id.json.tmp"
  [ -n "$JSON_TMPDIR" ] || json_tmpdir >/dev/null
  local dir="$JSON_TMPDIR"
  [ -n "$data" ] || data='null'
  [ -n "$err" ] || err='null'
  printf '%s' "$data" > "$dir/data.json"
  printf '%s' "$err"  > "$dir/error.json"
  jq -n \
    --arg id "$id" \
    --arg action "$action" \
    --argjson ok "$ok" \
    --argjson exitCode "$ec" \
    --arg startedAt "$started" \
    --arg finishedAt "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
    --argjson runnerVersion "$RUNNER_VERSION" \
    --arg profileId "$PROFILE_ID" \
    --slurpfile data "$dir/data.json" \
    --slurpfile error "$dir/error.json" \
    '{protocolVersion:1,id:$id,action:$action,ok:$ok,exitCode:$exitCode,
      startedAt:$startedAt,finishedAt:$finishedAt,runnerVersion:$runnerVersion,
      profileId:$profileId,
      data:($data[0] // null),error:($error[0] // null)}' > "$tmp" 2>>"$LOG_FILE"
  if [ ! -s "$tmp" ]; then
    # Last-resort minimal result: the plugin must never be left hanging.
    log "ERROR building result for $id (falling back to minimal result)"
    printf '{"protocolVersion":1,"id":"%s","action":"%s","ok":false,"exitCode":1,"error":{"code":"RUNNER_INTERNAL","message":"The runner could not serialize the result (see runner.log)."},"data":null}\n' \
      "$id" "$action" > "$tmp"
  fi
  mv "$tmp" "$RES_DIR/$id.json"
}

# ---- profile store -----------------------------------------------------------
# One file per paired vault: profiles/<id>.conf, mode 600, KEY="value" lines.
# One file per profile (rather than one file with repeated keys) keeps writes
# atomic, removal trivial, and a corrupt profile from taking the others down.
#
# Profile files are PARSED, never sourced: a damaged (or tampered) file must not
# be able to execute anything, and unknown keys are ignored instead of leaking
# into the runner's environment.

new_profile_id() { printf 'p-%s' "$(head -c 8 /dev/urandom | od -An -tx1 | tr -d ' \n')"; }
new_token()      { head -c 24 /dev/urandom | od -An -tx1 | tr -d ' \n'; }

read_kv_file() { # $1 file -> P_FORMAT P_ID P_REPO P_RUNTIME P_TOKEN
  P_FORMAT=""; P_ID=""; P_REPO=""; P_RUNTIME=""; P_TOKEN=""
  local line key val
  while IFS= read -r line || [ -n "$line" ]; do
    case "$line" in ''|'#'*) continue ;; esac
    key="${line%%=*}"
    [ "$key" = "$line" ] && continue
    val="${line#*=}"
    case "$val" in '"'*'"') val="${val#\"}"; val="${val%\"}" ;; esac
    case "$key" in
      NGB_PROFILE_FORMAT) P_FORMAT="$val" ;;
      NGB_PROFILE_ID)     P_ID="$val" ;;
      NGB_REPO_DIR)       P_REPO="$val" ;;
      NGB_RUNTIME_DIR)    P_RUNTIME="$val" ;;
      NGB_TOKEN)          P_TOKEN="$val" ;;
    esac
  done < "$1"
}

read_profile_file() { # $1 file -> validated P_* ; 1 = unusable
  read_kv_file "$1" || return 1
  [ "$P_FORMAT" = "$PROFILE_FORMAT" ] || {
    log "PROFILE ignoring $(basename "$1"): unsupported format '$P_FORMAT'"; return 1; }
  valid_profile_id "$P_ID" || { log "PROFILE ignoring $(basename "$1"): invalid id"; return 1; }
  [ "$P_ID.conf" = "${1##*/}" ] || {
    log "PROFILE ignoring $(basename "$1"): id does not match the file name"; return 1; }
  valid_token "$P_TOKEN" || { log "PROFILE ignoring $P_ID: invalid token"; return 1; }
  valid_abs_path "$P_REPO" || { log "PROFILE ignoring $P_ID: invalid repo dir"; return 1; }
  [ -n "$P_RUNTIME" ] || P_RUNTIME="$P_REPO/.obsidian/plugins/native-git-bridge/runtime"
  valid_abs_path "$P_RUNTIME" || { log "PROFILE ignoring $P_ID: invalid runtime dir"; return 1; }
  return 0
}

write_profile_file() { # $1 id, $2 repo, $3 runtime, $4 token
  local f="$PROFILES_DIR/$1.conf" tmp="$PROFILES_DIR/.$1.conf.tmp"
  valid_profile_id "$1" && valid_abs_path "$2" && valid_abs_path "$3" && valid_token "$4" || {
    log "PROFILE refusing to write an invalid profile ($1)"; return 1; }
  {
    printf 'NGB_PROFILE_FORMAT=%s\n' "$PROFILE_FORMAT"
    printf 'NGB_PROFILE_ID="%s"\n' "$1"
    printf 'NGB_REPO_DIR="%s"\n' "$2"
    printf 'NGB_RUNTIME_DIR="%s"\n' "$3"
    printf 'NGB_TOKEN="%s"\n' "$4"
  } > "$tmp" || return 1
  chmod 600 "$tmp" 2>/dev/null || true
  mv "$tmp" "$f"
}

list_profile_files() {
  local f
  shopt -s nullglob
  for f in "$PROFILES_DIR"/*.conf; do printf '%s\n' "$f"; done
}

default_runtime_for() { printf '%s/.obsidian/plugins/native-git-bridge/runtime' "$1"; }

# An existing single-repo config is migrated ONCE, keeping its token, so a
# current installation keeps working without re-pairing. The old file is kept
# as config.legacy for reference (and so migration cannot run twice).
migrate_legacy_config() {
  [ -z "$(list_profile_files)" ] || return 0
  [ -f "$NGB_CONFIG" ] || return 0
  read_kv_file "$NGB_CONFIG"
  if ! valid_abs_path "${P_REPO:-}" || ! valid_token "${P_TOKEN:-}"; then
    log "MIGRATE legacy config found but unusable (repo dir or token missing)"
    return 0
  fi
  local id runtime
  id="$(new_profile_id)"
  runtime="${P_RUNTIME:-$(default_runtime_for "$P_REPO")}"
  if write_profile_file "$id" "$P_REPO" "$runtime" "$P_TOKEN"; then
    mv "$NGB_CONFIG" "$NGB_CONFIG.legacy" 2>/dev/null || true
    log "MIGRATE legacy config -> profile $id (token preserved, repo $P_REPO)"
  fi
}

profile_file_for_repo() { # $1 absolute repo dir -> prints conf path, empty if none
  local f real target
  target="$(realpath "$1" 2>/dev/null || printf '%s' "$1")"
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    read_profile_file "$f" || continue
    real="$(realpath "$P_REPO" 2>/dev/null || printf '%s' "$P_REPO")"
    if [ "$real" = "$target" ]; then printf '%s' "$f"; return 0; fi
  done < <(list_profile_files)
  return 1
}

# Check vault identity separately. Two profiles for the same vault would consume
# each other's requests.
profile_file_for_vault() { # $1 absolute vault dir -> prints conf path, empty if none
  local f real target
  target="$(canon_dir "$1")"
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    read_profile_file "$f" || continue
    real="$(canon_dir "$(vault_dir_of_runtime_dir "${P_RUNTIME:-}")")"
    [ -n "$real" ] || continue
    if [ "$real" = "$target" ]; then printf '%s' "$f"; return 0; fi
  done < <(list_profile_files)
  return 1
}

# ---- profile activation ------------------------------------------------------

# Pin git to THIS profile's repository. cwd alone is not enough once two
# profiles nest (a vault inside another vault's repository): if the inner .git
# ever disappears, plain discovery would silently walk up and operate on the
# OUTER repository. The ceiling stops discovery at the repository's own parent,
# and the toplevel comparison proves which repository answered.
pin_git_to_repo() {
  local parent="${NGB_REPO_DIR%/*}"
  export GIT_CEILING_DIRECTORIES="${parent:-/}"
  export GIT_DISCOVERY_ACROSS_FILESYSTEM=0
  # Scope safe.directory to this run. Git 2.31+ accepts the paired path. Git
  # 2.46+ also recognizes the trailing /* for submodule work trees.
  export GIT_CONFIG_COUNT=2 GIT_CONFIG_KEY_0=safe.directory GIT_CONFIG_VALUE_0="$NGB_REPO_DIR" \
    GIT_CONFIG_KEY_1=safe.directory GIT_CONFIG_VALUE_1="$NGB_REPO_DIR/*"
}

# A profile is in one of three states:
#   ready      - a git work tree of its own; every action is allowed
#   bootstrap  - the directory is there but holds no repository of its own yet;
#                only the actions that CREATE one are allowed (v11)
#   unusable   - the directory is gone, unreadable, or git refuses it
# The middle state exists because a vault can be paired before it is a
# repository: "make this vault a repository" has to be answerable through the
# same protocol as everything else.
PROFILE_STATE="unusable"
PROFILE_UNHEALTHY_REASON=""
# The code an unusable profile answers with: REPO_MISSING for every reason
# about the repository, GIT_UNUSABLE when git itself does not start, which
# says nothing about the repository at all.
PROFILE_UNHEALTHY_CODE="REPO_MISSING"
CANON_REPO=""; CANON_REPO_FOR=""
repo_is_usable() {
  PROFILE_STATE="unusable"
  PROFILE_UNHEALTHY_REASON=""
  PROFILE_UNHEALTHY_CODE="REPO_MISSING"
  if [ ! -d "$NGB_REPO_DIR" ]; then
    PROFILE_UNHEALTHY_REASON="The repository directory no longer exists ($NGB_REPO_DIR)."
    return 1
  fi
  cd "$NGB_REPO_DIR" 2>/dev/null || {
    PROFILE_UNHEALTHY_REASON="The repository directory is not accessible ($NGB_REPO_DIR)."
    return 1; }
  pin_git_to_repo
  # One git process for both answers: stdout is the toplevel, stderr the
  # reason when there is none. A profile is activated several times per run
  # (once to count work, once to drain, once to clean up), so a second
  # process here was three more per round trip on the phone.
  local top err errf
  [ -n "$JSON_TMPDIR" ] || json_tmpdir >/dev/null
  errf="$JSON_TMPDIR/toplevel.$BASHPID.err"
  top="$(git rev-parse --show-toplevel 2>"$errf" || true)"
  err=""; [ -s "$errf" ] && err="$(<"$errf")"
  # git prints the toplevel with symlinks already resolved, so it is compared
  # against the canonical repository directory, which is cached per run and
  # per directory; only a mismatch pays for a second realpath, in case git's
  # spelling and realpath's ever differ.
  if [ "$CANON_REPO_FOR" != "$NGB_REPO_DIR" ]; then
    CANON_REPO="$(realpath "$NGB_REPO_DIR" 2>/dev/null || printf '%s' "$NGB_REPO_DIR")"
    CANON_REPO_FOR="$NGB_REPO_DIR"
  fi
  if [ -z "$top" ] || { [ "$top" != "$CANON_REPO" ] && \
       [ "$(realpath "$top" 2>/dev/null || printf '%s' "$top")" != "$CANON_REPO" ]; }; then
    # Never let a missing repository fall back to an enclosing work tree.
    case "$err" in
      # A broken Git installation can look like an empty folder. Check that Git
      # starts before offering init or clone.
      *"CANNOT LINK EXECUTABLE"*|*"cannot locate symbol"*)
        PROFILE_UNHEALTHY_CODE="GIT_UNUSABLE"
        PROFILE_UNHEALTHY_REASON="git does not start in Termux: a library it needs is missing, because Termux upgraded git without the packages it depends on. The repository and the notes are not affected. Run the install command from this plugin's settings again (it upgrades the Termux packages), or run 'pkg upgrade' in Termux."
        return 1 ;;
      *"dubious ownership"*)
        PROFILE_UNHEALTHY_REASON="Git refuses the repository (dubious ownership). In Termux run: git config --global --add safe.directory \"$NGB_REPO_DIR\""
        return 1 ;;
    esac
    PROFILE_STATE="bootstrap"
    PROFILE_UNHEALTHY_REASON="$NGB_REPO_DIR is not a git repository of its own yet."
    return 0
  fi
  PROFILE_STATE="ready"
  return 0
}

# Actions allowed while a profile is in the bootstrap state. Everything else
# needs a repository and is answered with REPO_MISSING.
bootstrap_action_allowed() {
  case "$1" in
    ping|diagnostics|init-repo|clone-into-vault|remote-branches) return 0 ;;
    *) return 1 ;;
  esac
}

activate_profile() { # $1 conf file -> 0 usable, 1 skip (PROFILE_UNHEALTHY_REASON set)
  # Clear first: a failed activation must never leave the PREVIOUS profile's
  # directories in place, or a broken profile would answer its neighbour's queue.
  PROFILE_ID=""; PROFILE_FILE=""; NGB_REPO_DIR=""; NGB_TOKEN=""; NGB_RUNTIME_DIR=""
  NGB_VAULT_DIR=""
  REQ_DIR=""; PROC_DIR=""; RES_DIR=""; CAN_DIR=""; DONE_DIR=""; PROG_DIR=""
  LOG_FILE="$NGB_CONFIG_DIR/runner.log"
  PROFILE_UNHEALTHY_CODE="REPO_MISSING"
  read_profile_file "$1" || { PROFILE_UNHEALTHY_REASON="Unusable profile file."; return 1; }
  PROFILE_FILE="$1"
  PROFILE_ID="$P_ID"
  NGB_REPO_DIR="$P_REPO"
  NGB_TOKEN="$P_TOKEN"
  NGB_RUNTIME_DIR="$P_RUNTIME"
  # Derive the vault from its runtime path. An empty result means the two roots
  # coincide.
  NGB_VAULT_DIR="$(vault_dir_of_runtime_dir "$NGB_RUNTIME_DIR")"
  # Lazily: the first status of this activation computes it (two realpath
  # processes); an activation that only cleans up never pays for it.
  NGB_ROOT_OFFSET_READY=0
  REQ_DIR="$NGB_RUNTIME_DIR/requests"
  PROC_DIR="$NGB_RUNTIME_DIR/processing"
  RES_DIR="$NGB_RUNTIME_DIR/results"
  CAN_DIR="$NGB_RUNTIME_DIR/cancel"
  DONE_DIR="$NGB_RUNTIME_DIR/done"
  PROG_DIR="$NGB_RUNTIME_DIR/progress"
  if [ -d "$NGB_RUNTIME_DIR" ] || mkdir -p "$NGB_RUNTIME_DIR" 2>/dev/null; then
    LOG_FILE="$NGB_RUNTIME_DIR/runner.log"
    # Only when one is missing: a profile is activated several times per run.
    [ -d "$REQ_DIR" ] && [ -d "$RES_DIR" ] && [ -d "$CAN_DIR" ] && [ -d "$DONE_DIR" ] && \
      [ -d "$PROC_DIR" ] && [ -d "$PROG_DIR" ] ||
      mkdir -p "$REQ_DIR" "$RES_DIR" "$CAN_DIR" "$DONE_DIR" "$PROC_DIR" "$PROG_DIR" 2>/dev/null || true
  else
    LOG_FILE="$NGB_CONFIG_DIR/runner.log"
  fi
  repo_is_usable || return 1
  write_profile_marker
  return 0
}

# A marker inside the runtime directory ties a vault to its profile. It is how
# a MOVED repository is recognized again (the profile id travels with the vault,
# the absolute path does not) and it lives in the runtime dir, which is excluded
# from git, so it is never synced to another device.
write_profile_marker() {
  local f="$NGB_RUNTIME_DIR/profile.json" want
  want="$(printf '{"profileId":"%s","repoDir":"%s"}' "$PROFILE_ID" "$NGB_REPO_DIR")"
  [ -r "$f" ] && [ "$(<"$f")" = "$want" ] && return 0
  printf '%s\n' "$want" > "$f.tmp" 2>/dev/null && mv "$f.tmp" "$f" 2>/dev/null || true
}

# Exclude a nested vault's runtime files from the outer repository too.
ensure_nested_exclusion() { # $1 outer repo dir, $2 inner repo dir, $3 inner vault's config dir (optional)
  local rel xf line lines="" tracked
  rel="${2#"$1"/}"
  [ "$rel" = "$2" ] && return 0
  xf="$(git -C "$1" rev-parse --git-path info/exclude 2>/dev/null || true)"
  [ -n "$xf" ] || return 0
  case "$xf" in /*) : ;; *) xf="$1/$xf" ;; esac
  tracked="$(git -C "$1" ls-files -z -- ":(literal)$rel/" 2>/dev/null | head -c 1)"
  if [ -z "$tracked" ]; then
    lines="/$rel/"
  else
    lines="/$rel/.git/"
    if [ -n "${3:-}" ]; then
      case "$3" in
        "$1"/*) lines="$lines
/${3#"$1"/}/" ;;
      esac
    fi
  fi
  mkdir -p "$(dirname "$xf")" 2>/dev/null || return 0
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    grep -qxF "$line" "$xf" 2>/dev/null && continue
    ensure_trailing_newline "$xf"
    printf '%s\n' "$line" >> "$xf" || return 0
    log "NESTED excluded $line from the outer repository $1 (.git/info/exclude, local only)"
  done <<< "$lines"
}

# ---- discovery: relocation and adoption ----------------------------------------
# Both need to find vaults on shared storage. The scan is only run when there is
# nothing else to do (an idle trigger) or when a profile's repository is missing,
# so a normal operation never pays for it.

# Note the plain "-": an explicitly EMPTY value disables the scan (the
# installer uses that so its migration run cannot walk shared storage).
NGB_SCAN_ROOTS="${NGB_SCAN_ROOTS-/storage/emulated/0 $HOME/storage/shared /sdcard}"
NGB_SCAN_MAXDEPTH="${NGB_SCAN_MAXDEPTH:-9}"
NGB_CLAIM_MAX_AGE="${NGB_CLAIM_MAX_AGE:-900}"

scan_runtime_files() { # prints runtime marker/claim files found under the scan roots
  local r
  for r in $NGB_SCAN_ROOTS; do
    [ -d "$r" ] || continue
    find "$r" -maxdepth "$NGB_SCAN_MAXDEPTH" -type f \
      \( -name profile.json -o -name claim.json \) \
      -path '*/plugins/native-git-bridge/runtime/*' 2>/dev/null
  done | sort -u
}

vault_dir_of_runtime_file() { # $1 .../<config>/plugins/native-git-bridge/runtime/<file>
  local d; d="$(dirname "$1")"          # runtime
  d="$(dirname "$d")"                    # native-git-bridge
  d="$(dirname "$d")"                    # plugins
  d="$(dirname "$d")"                    # .obsidian (config dir)
  dirname "$d"                           # vault root
}

# The suffix every runtime directory ends with, below the vault's Obsidian
# configuration directory. Named once because three places below strip it and
# a fourth used to keep only the first path segment instead, which is the
# `configDirTracked` bug.
NGB_RUNTIME_SUFFIX="plugins/native-git-bridge/runtime"

# The vault's Obsidian configuration directory, from the runtime path. Empty
# when the runtime directory is not of the expected shape, because a guess
# there is a guess about which directory Obsidian is holding open.
config_dir_of_runtime_dir() { # $1 .../<config>/plugins/native-git-bridge/runtime
  case "$1" in
    */"$NGB_RUNTIME_SUFFIX") printf '%s' "${1%/"$NGB_RUNTIME_SUFFIX"}" ;;
    *) printf '%s' "" ;;
  esac
}

# The vault root, from the runtime path: the configuration directory's parent.
vault_dir_of_runtime_dir() { # $1 .../<config>/plugins/native-git-bridge/runtime
  local c; c="$(config_dir_of_runtime_dir "$1")"
  [ -n "$c" ] || { printf '%s' ""; return 0; }
  # The parent, in bash: the path is absolute and holds a slash by construction.
  case "$c" in */*) printf '%s' "${c%/*}" ;; *) printf '.' ;; esac
}

# Canonical form for comparing two directories, falling back to the string
# when realpath cannot answer (a path that does not exist yet, and shared
# storage where realpath occasionally will not).
canon_dir() { realpath "$1" 2>/dev/null || printf '%s' "${1%/}"; }

# Where the vault sits relative to the repository, or the repository relative
# to the vault. At most one is non-empty; both empty means the roots coincide,
# which is every installation before ADR-003 and the only thing a plugin too
# old to read the fields can assume.
#
# The plugin must NOT work this out from absolute paths of its own: its only
# absolute path is `repoPathHint`, a device-local string the user typed, and
# one place already misused it as a vault path. The runner knows both
# directories with certainty, so the runner is what says it.
#
# Computed ONCE per profile activation into the two globals (the directories
# do not move while a profile is active), because every status and every
# mutating action's result reports them and the two `realpath` calls per
# report were four processes a round trip on the phone.
NGB_VAULT_IN_REPO=""; NGB_REPO_IN_VAULT=""; NGB_ROOT_OFFSET_READY=0
compute_root_offset() {
  local v r
  [ "$NGB_ROOT_OFFSET_READY" = 1 ] && return 0
  NGB_ROOT_OFFSET_READY=1
  NGB_VAULT_IN_REPO=""; NGB_REPO_IN_VAULT=""
  v="$(canon_dir "${NGB_VAULT_DIR:-}")"
  r="$(canon_dir "${NGB_REPO_DIR:-}")"
  if [ -n "$v" ] && [ -n "$r" ] && [ "$v" != "$r" ]; then
    case "$v" in "$r"/*) NGB_VAULT_IN_REPO="${v#"$r"/}" ;; esac
    case "$r" in "$v"/*) NGB_REPO_IN_VAULT="${r#"$v"/}" ;; esac
  fi
}

# Trust the selected path for this check only. Shared storage ownership can
# otherwise hide an existing clone.
dir_is_own_worktree() { # $1 dir
  [ -d "$1" ] || return 1
  local top
  top="$(GIT_CEILING_DIRECTORIES="$(dirname "$1")" GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=safe.directory GIT_CONFIG_VALUE_0="$1" \
    git -C "$1" rev-parse --show-toplevel 2>/dev/null || true)"
  [ -n "$top" ] || return 1
  [ "$(realpath "$top" 2>/dev/null)" = "$(realpath "$1" 2>/dev/null)" ]
}

# A repository that moved keeps its profile: the marker in the runtime directory
# carries the profile id, so the new location can be adopted without re-pairing.
# A profile whose marker is nowhere to be found is treated as deleted; no
# replacement repository is ever linked to it automatically.
relocate_profiles() { # $1..$n = marker files
  local mf vault id conf old_vault new_repo
  for mf in "$@"; do
    case "$mf" in */profile.json) : ;; *) continue ;; esac
    id="$(jq -r '.profileId // empty' "$mf" 2>/dev/null || true)"
    valid_profile_id "$id" || continue
    conf="$PROFILES_DIR/$id.conf"
    [ -f "$conf" ] || continue
    read_profile_file "$conf" || continue
    vault="$(vault_dir_of_runtime_file "$mf")"
    # Compare against the recorded VAULT, not against the recorded repository:
    # with the repository inside the vault the two are different directories by
    # design, so the old comparison read every split-root profile as "moved"
    # and only the worktree guard below stopped it relocating (ADR-003).
    old_vault="$(vault_dir_of_runtime_dir "${P_RUNTIME:-}")"
    [ -n "$old_vault" ] || old_vault="$P_REPO"
    [ "$(canon_dir "$vault")" = "$(canon_dir "$old_vault")" ] && continue
    # Keep the original offset on a move. Only the installer can pair a
    # repository above the vault.
    new_repo="$vault"
    case "$(canon_dir "$P_REPO")" in
      "$(canon_dir "$old_vault")") : ;;
      "$(canon_dir "$old_vault")"/*)
        new_repo="$vault/${P_REPO#"$old_vault"/}" ;;
      *)
        log "RELOCATE profile $id has its repository outside its vault; not following the move"
        continue ;;
    esac
    # Only relocate when the recorded location is really gone: two markers with
    # the same id (a copied vault) must not make the profile bounce.
    dir_is_own_worktree "$P_REPO" && continue
    dir_is_own_worktree "$new_repo" || continue
    if write_profile_file "$id" "$new_repo" "$(default_runtime_for "$vault")" "$P_TOKEN"; then
      log "RELOCATED profile $id: $P_REPO -> $new_repo (token kept)"
    fi
  done
}

# Generate the token in Termux. A claim may select an existing directory below
# the vault only after resolving symlinks. Only the installer can pair an
# ancestor (T13). Return a local refusal reason in pairing.json so the plugin
# can stop waiting.
refuse_claim() { # $1 claim file, $2 code, $3 message
  local runtime; runtime="$(dirname "$1")"
  printf '{"code":"%s","message":"%s","createdAt":"%s"}\n' "$2" "$3" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
    > "$runtime/pairing-refused.json.tmp" 2>/dev/null &&
    mv "$runtime/pairing-refused.json.tmp" "$runtime/pairing-refused.json" 2>/dev/null || true
  rm -f "$1" 2>/dev/null || true
}

adopt_claims() { # $1..$n = marker files
  local cf vault created age now id token runtime repo offset canon_v canon_r cfg
  for cf in "$@"; do
    case "$cf" in */claim.json) : ;; *) continue ;; esac
    vault="$(vault_dir_of_runtime_file "$cf")"
    created="$(jq -r '.createdAt // empty' "$cf" 2>/dev/null || true)"
    now="$(date -u +%s)"
    if [ -n "$created" ] && age="$(date -u -d "$created" +%s 2>/dev/null)"; then
      if [ $((now - age)) -gt "$NGB_CLAIM_MAX_AGE" ]; then
        log "CLAIM ignoring a stale pairing request in $vault"
        rm -f "$cf" 2>/dev/null || true
        continue
      fi
    fi
    if profile_file_for_vault "$vault" >/dev/null || profile_file_for_repo "$vault" >/dev/null; then
      rm -f "$cf" 2>/dev/null || true
      continue
    fi
    repo="$vault"
    offset="$(jq -r '.repoInVault // empty' "$cf" 2>/dev/null || true)"
    if [ -n "$offset" ]; then
      if ! valid_repo_offset "$offset"; then
        log "CLAIM $vault names an invalid repository folder; not pairing it"
        rm -f "$cf" 2>/dev/null || true
        continue
      fi
      repo="$vault/$offset"
      if [ ! -d "$repo" ]; then
        log "CLAIM $vault names a repository folder that does not exist ($offset); not pairing it"
        refuse_claim "$cf" NO_FOLDER "The folder chosen for the repository does not exist in this vault."
        continue
      fi
      canon_v="$(canon_dir "$vault")"
      canon_r="$(canon_dir "$repo")"
      case "$canon_r" in
        "$canon_v"/*) : ;;
        *) log "CLAIM $vault names a repository folder that resolves outside the vault ($offset); not pairing it"
           rm -f "$cf" 2>/dev/null || true
           continue ;;
      esac
      # Obsidian's own configuration directory is the one folder inside a
      # vault that can never be the repository: the runtime directory lives
      # under it, and a repository there would track its own request queue.
      cfg="$(canon_dir "$(config_dir_of_runtime_dir "$(dirname "$cf")")")"
      case "$canon_r" in
        "$cfg"|"$cfg"/*)
          log "CLAIM $vault names Obsidian's configuration directory as the repository ($offset); not pairing it"
          rm -f "$cf" 2>/dev/null || true
          continue ;;
      esac
      if profile_file_for_repo "$repo" >/dev/null; then
        log "CLAIM $repo already has a profile; not pairing $vault to it again"
        rm -f "$cf" 2>/dev/null || true
        continue
      fi
    fi
    # A bootstrap profile accepts only creation and clone requests until the
    # work tree exists.
    if ! dir_is_own_worktree "$repo"; then
      if [ "$(jq -r '.bootstrap // false' "$cf" 2>/dev/null || echo false)" != "true" ]; then
        log "CLAIM $repo is not a git repository of its own; not pairing it"
        refuse_claim "$cf" NOT_A_REPOSITORY "The folder has a .git, but git does not accept it as a repository of its own."
        continue
      fi
      if [ ! -d "$repo" ] || [ ! -w "$repo" ]; then
        log "CLAIM $repo is not a writable directory; not pairing it"
        refuse_claim "$cf" NOT_WRITABLE "Termux cannot write to the folder chosen for the repository."
        continue
      fi
      log "CLAIM $repo has no repository yet; pairing it for bootstrap"
    fi
    id="$(new_profile_id)"
    token="$(new_token)"
    # The claim's own directory IS the runtime directory: taking it from the
    # file rather than rebuilding it from a `.obsidian` default keeps a vault
    # with a renamed configuration directory paired to the folder it actually
    # writes to.
    runtime="$(dirname "$cf")"
    write_profile_file "$id" "$repo" "$runtime" "$token" || continue
    mkdir -p "$runtime" 2>/dev/null || true
    printf '{"token":"%s","repoPath":"%s","profileId":"%s","repoInVault":"%s","createdAt":"%s"}\n' \
      "$token" "$repo" "$id" "$offset" "$(date -u +%Y-%m-%dT%H:%M:%SZ)" > "$runtime/pairing.json.tmp" &&
      mv "$runtime/pairing.json.tmp" "$runtime/pairing.json"
    printf '{"profileId":"%s","repoDir":"%s"}\n' "$id" "$repo" > "$runtime/profile.json" 2>/dev/null || true
    rm -f "$cf" 2>/dev/null || true
    if [ -n "$offset" ]; then
      log "ADOPTED $vault as profile $id with its repository at $offset/ (new token; pairing file written)"
    else
      log "ADOPTED $vault as profile $id (new token; pairing file written)"
    fi
  done
}

# Local commands in partial clones can trigger a fetch. Explain network failures
# while keeping the GIT_FAILED code.
explain_promisor_failure() { # $1 error json -> error json
  local e="$1" msg
  [ -n "$e" ] && [ "$e" != "null" ] || { printf '%s' "$e"; return 0; }
  printf '%s' "$e" | jq -e '(.stderr // "") | test("from promisor remote")' >/dev/null 2>&1 || { printf '%s' "$e"; return 0; }
  msg="This needs the network: this copy of the repository downloads part of its history only when it is needed, and the remote cannot be reached now. Nothing was changed. Try again when the device is online."
  printf '%s' "$e" | jq -c --arg m "$msg" '.message = ($m + " (" + (.message // "") + ")")' 2>/dev/null || printf '%s' "$e"
}

err_json() {
  # $1 code, $2 message, $3 stdout, $4 stderr  (payloads may be large)
  obj_from_fields code "$1" message "$2" stdout "${3:-}" stderr "${4:-}"
}

# ---- git capture -------------------------------------------------------------

GIT_OUT=""; GIT_ERR=""; GIT_EC=0
# Older plugins ignore progress files. The 24-hour sweep removes unread streams.
NGB_PROG_FILE=""

progress_begin() { # $1 = request id
  NGB_PROG_FILE=""
  [ -n "${PROG_DIR:-}" ] || return 0
  mkdir -p "$PROG_DIR" 2>/dev/null || return 0
  : > "$PROG_DIR/$1.txt" 2>/dev/null || return 0
  NGB_PROG_FILE="$PROG_DIR/$1.txt"
}

# What the runner itself is about to do. git's own output says "Receiving
# objects"; only this can say which of a sync's five steps that belongs to, and
# it is also the only progress a step made of plumbing rather than one long
# command can produce.
progress_note() {
  [ -n "$NGB_PROG_FILE" ] || return 0
  printf '%s\n' "$*" >> "$NGB_PROG_FILE" 2>/dev/null || true
  # Mirror panel progress in interactive mode. Use color sparingly so the
  # message stays legible.
  if [ "$NGB_INTERACTIVE" = 1 ]; then
    local msg="$*"
    case "$msg" in
      *"finished (ok=true)")  printf -- '-- %s(%s)\n' "${msg%"(ok=true)"}" "${NGB_CI_GREEN}ok=true${NGB_CI_OFF}" >&2 ;;
      *"finished (ok=false)") printf -- '-- %s(%s)\n' "${msg%"(ok=false)"}" "${NGB_CI_RED}ok=false${NGB_CI_OFF}" >&2 ;;
      *)                      printf -- '-- %s\n' "$msg" >&2 ;;
    esac
  fi
}

# What a terminal would have shown: for each line, only the text after the last
# carriage return. Progress arrives as `\r`-separated chunks with no newline
# until the end, so this turns a thousand percent steps into the one final
# state, which is what belongs in GIT_ERR and in an error message.
# Trailing blanks go with them: git pads each chunk with spaces so the next,
# shorter one fully erases it on a terminal. In a file that padding is nothing
# but noise at the end of every line.
collapse_cr() {
  awk '{ n = split($0, part, "\r"); line = part[n]; sub(/[ \t]+$/, "", line); print line }'
}

progress_bytes() { wc -c < "$NGB_PROG_FILE" 2>/dev/null || echo 0; }

# Only ever BETWEEN git calls: an offset taken before a command has to stay
# valid until after it, and trimming the front invalidates it.
progress_trim() {
  [ -n "$NGB_PROG_FILE" ] || return 0
  [ "$(progress_bytes)" -gt "$NGB_PROG_MAX_BYTES" ] || return 0
  tail -c $((NGB_PROG_MAX_BYTES / 2)) "$NGB_PROG_FILE" > "$NGB_PROG_FILE.tmp" 2>/dev/null &&
    mv "$NGB_PROG_FILE.tmp" "$NGB_PROG_FILE" 2>/dev/null || true
}

# Git can print a URL containing a token. Redact the shared progress log after
# each command and before displaying it.
progress_redact() {
  [ -n "$NGB_PROG_FILE" ] || return 0
  redact_url < "$NGB_PROG_FILE" > "$NGB_PROG_FILE.tmp" 2>/dev/null &&
    mv "$NGB_PROG_FILE.tmp" "$NGB_PROG_FILE" 2>/dev/null || true
}

run_git() {
  # Pass arguments directly. With core.quotePath=false, non-ASCII paths can go
  # back to Git unchanged. Force cat as the pager on interactive terminals.
  # Use per-process capture files and avoid spawning helpers when stderr is
  # empty.
  local out_f err_f before after
  # In THIS shell, not in a $(…): the directory is created on first use and
  # the variable has to survive into the caller, or every call would mint one.
  [ -n "$JSON_TMPDIR" ] || json_tmpdir >/dev/null
  out_f="$JSON_TMPDIR/git.$BASHPID.out"
  if [ -n "$NGB_PROG_FILE" ]; then
    before="$(progress_bytes)"
    git -c core.quotePath=false -c core.pager=cat "$@" > "$out_f" 2>> "$NGB_PROG_FILE"
    GIT_EC=$?
    after="$(progress_bytes)"
    if [ "$after" -gt "$before" ]; then
      GIT_ERR="$(tail -c +$((before + 1)) "$NGB_PROG_FILE" 2>/dev/null | collapse_cr | redact_url)"
      progress_redact
      [ "$after" -gt "$NGB_PROG_MAX_BYTES" ] && progress_trim
    else
      GIT_ERR=""
    fi
  else
    err_f="$JSON_TMPDIR/git.$BASHPID.err"
    git -c core.quotePath=false -c core.pager=cat "$@" > "$out_f" 2> "$err_f"
    GIT_EC=$?
    if [ -s "$err_f" ]; then GIT_ERR="$(redact_url < "$err_f")"; else GIT_ERR=""; fi
  fi
  GIT_OUT="$(<"$out_f")"
  return $GIT_EC
}

# ---- protected-path safety (defense in depth for future mutating actions) ----

sparse_safety_raw() {
  # $@ = protected paths; sets SAFE_STATUS and SAFE_STAGED
  SAFE_STATUS=""; SAFE_STAGED=""
  [ $# -eq 0 ] && return 0
  # -uall: git collapses a fully untracked directory into a single "dir/" line.
  # For the gate that makes no difference (any output blocks), but the plugin
  # offers "move these files to the trash" from exactly this list, and one
  # collapsed line meant one entry was deleted while the rest stayed behind.
  # The pathspec is limited to the protected paths, so this lists what is new
  # THERE and nothing else.
  run_git status --porcelain=v1 -uall -- "$@" || true
  SAFE_STATUS="$GIT_OUT"
  run_git diff --cached --name-status -- "$@" || true
  SAFE_STAGED="$GIT_OUT"
  merge_in_progress && subtract_merge_incoming "$@"
}

# During a merge, allow protected entries that match MERGE_HEAD exactly. Keep blocking
# local edits, untracked files, unresolved conflicts and staged changes that differ
# from the incoming version.
subtract_merge_incoming() { # $@ = protected paths; filters SAFE_STATUS / SAFE_STAGED
  local -A ours=()
  local p line st path kept
  while IFS= read -r p; do
    [ -n "$p" ] && ours["$p"]=1
  done < <(git -c core.quotePath=false diff --cached --name-only MERGE_HEAD -- "$@" 2>/dev/null || true)
  kept=""
  while IFS= read -r line; do
    [ -z "$line" ] && continue
    st="${line:0:2}"
    path="${line:3}"
    case "$path" in *" -> "*) path="${path##* -> }" ;; esac
    [ -z "$path" ] && path="?"
    if [ "$st" = "??" ] || [ "${st:1:1}" != " " ] || [[ "$st" == *U* ]] || [ "$st" = "AA" ] || [ "$st" = "DD" ] || [ -n "${ours[$path]+x}" ]; then
      kept+="$line"$'\n'
    fi
  done <<< "$SAFE_STATUS"
  SAFE_STATUS="${kept%$'\n'}"
  kept=""
  while IFS= read -r line; do
    [ -z "$line" ] && continue
    st="${line%%$'\t'*}"
    path="${line##*$'\t'}"
    [ -z "$path" ] && path="?"
    if [[ "$st" == U* ]] || [ -n "${ours[$path]+x}" ]; then
      kept+="$line"$'\n'
    fi
  done <<< "$SAFE_STAGED"
  SAFE_STAGED="${kept%$'\n'}"
}

# ---- actions -----------------------------------------------------------------

action_ping() {
  DATA=$(obj_from_fields pong "pong" runnerVersion "$RUNNER_VERSION" profileId "$PROFILE_ID")
}

# Expand collapsed untracked directories so individual files can be staged.
# Reject control characters as the plugin does.
collect_untracked_children() {
  UNTRACKED_CHILDREN=""
  local dirs=() d
  while IFS= read -r -d '' d; do
    case "$d" in */) dirs+=("$d") ;; esac
  done < <(git ls-files --others --exclude-standard --directory --no-empty-directory -z 2>/dev/null || true)
  [ "${#dirs[@]}" -eq 0 ] && return 0
  UNTRACKED_CHILDREN="$(git ls-files --others --exclude-standard -z -- "${dirs[@]}" 2>/dev/null | tr '\0' '\n')"
}

# Avoid subprocesses on the status path. Timing is optional on Bash versions
# before 5.
NOW_MS=""
now_ms() {
  local t="${EPOCHREALTIME:-}"
  if [ -z "$t" ]; then NOW_MS=""; return 0; fi
  t="${t/[.,]/}"
  NOW_MS="${t:0:${#t}-3}"
}

# Log one timing summary per status for device diagnostics.
log_status_timing() {
  # $1..$6: the marks, in order. Any empty mark means this bash cannot time.
  local m
  for m in "$@"; do [ -n "$m" ] || return 0; done
  log "TIMING status=$(( $2 - $1 ))ms paths-config-sparse=$(( $3 - $2 ))ms ls-files-v=$(( $4 - $3 ))ms log-remote-scopes=$(( $5 - $4 ))ms untracked=$(( $6 - $5 ))ms total=$(( $6 - $1 ))ms"
}

collect_status_fields() {
  local tm0 tm1 tm2 tm3 tm4 tm5
  now_ms; tm0="$NOW_MS"
  run_git status --porcelain=v2 --branch || true; local branch_info="$GIT_OUT"
  now_ms; tm1="$NOW_MS"
  local sparse_enabled="" sparse_cone="" sparse_list skip_count last_commit remote_url
  # Six paths inside .git, one process: `--git-path` may be repeated and
  # prints one line per path, in order. Answering them one at a time was six.
  local gp_merge_head gp_merge_msg gp_rebase_merge gp_rebase_apply gp_shallow gp_exclude
  {
    read -r gp_merge_head || gp_merge_head=""
    read -r gp_merge_msg || gp_merge_msg=""
    read -r gp_rebase_merge || gp_rebase_merge=""
    read -r gp_rebase_apply || gp_rebase_apply=""
    read -r gp_shallow || gp_shallow=""
    read -r gp_exclude || gp_exclude=""
  } < <(git rev-parse --git-path MERGE_HEAD --git-path MERGE_MSG --git-path rebase-merge \
          --git-path rebase-apply --git-path shallow --git-path info/exclude 2>/dev/null || true)
  # During a merge, expose git's own prepared MERGE_MSG ("Merge branch … \n\n
  # # Conflicts: …") so the plugin can prefill the commit modal after a manual
  # resolution and auto-use it for sync.
  local merge_active=false merge_msg=""
  if [ -n "$gp_merge_head" ] && [ -e "$gp_merge_head" ]; then
    merge_active=true
    [ -r "$gp_merge_msg" ] && merge_msg="$(<"$gp_merge_msg")"
  fi
  # An unfinished rebase looks nothing like an unfinished merge: there is no
  # MERGE_HEAD, only a state DIRECTORY, and which of the two it is depends on
  # the backend git chose (rebase-merge for the interactive/merge backend,
  # rebase-apply for the older am backend). Reported so the panel can offer the
  # way out; nothing here starts a rebase.
  local rebase_active=false
  if { [ -n "$gp_rebase_merge" ] && [ -d "$gp_rebase_merge" ]; } || \
     { [ -n "$gp_rebase_apply" ] && [ -d "$gp_rebase_apply" ]; }; then
    rebase_active=true
  fi
  # Three configuration values, one process. `--get-regexp` prints `key value`
  # for every match in every scope, lowest scope last, so the LAST line per
  # key is what `--get` would have answered. The keys arrive lowercased. This
  # is a whitelist of three keys, never a bare `--list`: that would read
  # `credential.helper`'s value, and a helper line can embed a secret.
  local is_shallow=false partial_filter="" cfg_key cfg_val
  while read -r cfg_key cfg_val; do
    case "$cfg_key" in
      core.sparsecheckout) sparse_enabled="$cfg_val" ;;
      core.sparsecheckoutcone) sparse_cone="$cfg_val" ;;
      remote.origin.partialclonefilter) partial_filter="$cfg_val" ;;
    esac
  done < <(git config --get-regexp '^(core\.sparsecheckout|core\.sparsecheckoutcone|remote\.origin\.partialclonefilter)$' 2>/dev/null || true)
  sparse_list="$(git sparse-checkout list 2>/dev/null || true)"
  now_ms; tm2="$NOW_MS"
  # Only the COUNT is needed by the plugin; the full list can be megabytes.
  # Not skipped when sparse is off: a real device has run with sparse OFF and
  # thousands of skip-worktree bits still set, and the panel's "Hidden files"
  # row is how that state is seen at all.
  skip_count="$(git ls-files -v 2>/dev/null | grep -c '^S ' || true)"
  now_ms; tm3="$NOW_MS"
  last_commit="$(git log -1 --format='%H%x09%cI%x09%s' 2>/dev/null || true)"
  # `remote get-url`, not the `remote.origin.url` key: get-url applies
  # insteadOf rewrites, and that is the URL git actually talks to.
  remote_url="$(git remote get-url origin 2>/dev/null | redact_url || true)"
  # Repository footprint (v14): the settings UI shows the repository's ACTUAL
  # state, so both facts ride along with every status.
  [ -n "$gp_shallow" ] && [ -f "$gp_shallow" ] && is_shallow=true
  # Read scopes and key names only. Helper values can contain credentials. Empty
  # fields mean unknown.
  local scoped_keys="" sc key
  scoped_keys="$(git config --list --show-scope --name-only 2>/dev/null |
    grep -E '(user\.(name|email)|credential\.helper)$' || true)"
  if [ -z "$scoped_keys" ] && ! git config --list --show-scope --name-only >/dev/null 2>&1; then
    for sc in system global local worktree; do
      for key in user.name user.email credential.helper; do
        if git config --"$sc" --name-only --get-all "$key" >/dev/null 2>&1; then
          scoped_keys="${scoped_keys}${sc}	${key}
"
        fi
      done
    done
  fi
  # Parse all scopes in Bash to avoid one process per field and keep helper
  # values out of the result.
  local user_name_scopes="" user_email_scopes="" cred_helper_scopes="" global_helper=false
  while IFS=$'\t' read -r sc key; do
    case "$key" in
      user.name) user_name_scopes="${user_name_scopes}${sc}"$'\n' ;;
      user.email) user_email_scopes="${user_email_scopes}${sc}"$'\n' ;;
      credential.helper)
        cred_helper_scopes="${cred_helper_scopes}${sc}"$'\n'
        [ "$sc" = "global" ] && global_helper=true ;;
    esac
  done <<< "$scoped_keys"
  user_name_scopes="${user_name_scopes%$'\n'}"
  user_email_scopes="${user_email_scopes%$'\n'}"
  cred_helper_scopes="${cred_helper_scopes%$'\n'}"
  # Report only whether Termux can authenticate a fresh clone. Never send helper
  # values.
  local creds_configured=false
  [ -s "$NGB_CONFIG_DIR/creds/$PROFILE_ID" ] && creds_configured=true
  [ "$global_helper" = true ] && creds_configured=true
  now_ms; tm4="$NOW_MS"
  collect_untracked_children
  now_ms; tm5="$NOW_MS"
  log_status_timing "$tm0" "$tm1" "$tm2" "$tm3" "$tm4" "$tm5"
  # The two roots (v18). At most one is non-empty; both empty is "they
  # coincide", which is what every plugin below this version assumes and what
  # every installation before ADR-003 actually is. Computed once per profile
  # activation (`compute_root_offset`).
  compute_root_offset
  local vault_in_repo="$NGB_VAULT_IN_REPO" repo_in_vault="$NGB_REPO_IN_VAULT"
  # Return the small .gitignore file with status to avoid a second round trip.
  local exclude_list=""
  [ -r "$gp_exclude" ] && exclude_list="$(<"$gp_exclude")"
  # The first character of each submodule status line encodes its state. Skip
  # Git entirely when there are no submodules.
  local submodule_status=""
  if [ -f "$NGB_REPO_DIR/.gitmodules" ]; then
    submodule_status="$(git -c core.quotePath=false submodule status 2>/dev/null || true)"
  fi
  DATA=$(obj_from_fields \
    branchInfo "$branch_info" \
    submoduleStatus "$submodule_status" \
    vaultInRepo "$vault_in_repo" \
    repoInVault "$repo_in_vault" \
    gitignoreList "$(cat "$NGB_REPO_DIR/.gitignore" 2>/dev/null || true)" \
    excludeList "$exclude_list" \
    shallow "$is_shallow" \
    partialFilter "$partial_filter" \
    credsConfigured "$creds_configured" \
    sparseEnabled "$sparse_enabled" \
    sparseCone "$sparse_cone" \
    sparseList "$sparse_list" \
    skipWorktreeCount "$skip_count" \
    lastCommit "$last_commit" \
    remoteUrl "$remote_url" \
    rescueBranches "$(git for-each-ref --format='%(refname:short)' 'refs/heads/ngb-rescue-*' 2>/dev/null || true)" \
    untrackedChildren "$UNTRACKED_CHILDREN" \
    mergeInProgress "$merge_active" \
    mergeMsg "$merge_msg" \
    rebaseInProgress "$rebase_active" \
    userNameScopes "$user_name_scopes" \
    userEmailScopes "$user_email_scopes" \
    credHelperScopes "$cred_helper_scopes")
}

action_status() { collect_status_fields; }

action_verify_sparse_safety() {
  # protected paths from args.protectedPaths (validated)
  local req_file="$1"
  mapfile -t ppaths < <(jq -r '.args.protectedPaths[]? // empty' "$req_file")
  if [ "${#ppaths[@]}" -eq 0 ]; then
    ERROR=$(err_json "BAD_REQUEST" "No protectedPaths provided." "" ""); return 1
  fi
  local p
  for p in "${ppaths[@]}"; do
    if ! valid_rel_path "$p"; then
      ERROR=$(err_json "BAD_REQUEST" "Invalid protected path (must be repo-relative, no .., no absolute paths)." "" "")
      return 1
    fi
  done
  sparse_safety_raw "${ppaths[@]}"
  local plist; plist=$(printf '%s\n' "${ppaths[@]}")
  DATA=$(obj_from_fields statusProtected "$SAFE_STATUS" stagedProtected "$SAFE_STAGED" protectedPaths "$plist")
}

action_sparse_reapply() {
  local enabled
  enabled="$(git config --get core.sparseCheckout 2>/dev/null || true)"
  if [ "$enabled" != "true" ]; then
    ERROR=$(err_json "GIT_FAILED" "core.sparseCheckout is not enabled in this repository." "" "")
    return 1
  fi
  if ! run_git sparse-checkout reapply; then
    ERROR=$(err_json "GIT_FAILED" "git sparse-checkout reapply failed." "$GIT_OUT" "$GIT_ERR")
    return 1
  fi
  local reapply_out="$GIT_OUT"
  local sparse_list; sparse_list="$(git sparse-checkout list 2>/dev/null || true)"
  DATA=$(obj_from_fields reapplyOutput "$reapply_out" sparseList "$sparse_list")
}

action_diagnostics() {
  local git_version jq_version repo_root inside sparse_enabled sparse_cone cone_patterns skip_count remote_url safe_dir
  git_version="$(git --version 2>/dev/null || echo unknown)"
  jq_version="$(jq --version 2>/dev/null || echo unknown)"
  repo_root="$(git rev-parse --show-toplevel 2>/dev/null || echo unknown)"
  inside="$(git rev-parse --is-inside-work-tree 2>/dev/null || echo false)"
  sparse_enabled="$(git config --get core.sparseCheckout 2>/dev/null || true)"
  sparse_cone="$(git config --get core.sparseCheckoutCone 2>/dev/null || true)"
  cone_patterns="$(git sparse-checkout list 2>/dev/null | wc -l | tr -d ' ')"
  skip_count="$(git ls-files -v 2>/dev/null | grep -c '^S ' || true)"
  remote_url="$(git remote get-url origin 2>/dev/null | redact_url || true)"
  safe_dir="$(git config --global --get-all safe.directory 2>/dev/null | tr '\n' ' ' || true)"
  local raw_url auth_method cred_helper
  raw_url="$(git remote get-url origin 2>/dev/null || true)"
  cred_helper="$(git config --get credential.helper 2>/dev/null || git config --global --get credential.helper 2>/dev/null || true)"
  case "$raw_url" in
    https://*@*) auth_method="https (credentials embedded in URL - consider credential.helper store)" ;;
    https://*)   auth_method="https (PAT via credential helper: ${cred_helper:-NOT CONFIGURED})" ;;
    git@*|ssh://*) auth_method="ssh" ;;
    "")          auth_method="no remote" ;;
    *)           auth_method="other" ;;
  esac
  DATA=$(obj_from_fields \
    gitVersion "$git_version" \
    jqVersion "$jq_version" \
    repoRoot "$repo_root" \
    insideWorkTree "$inside" \
    sparseEnabled "$sparse_enabled" \
    sparseCone "$sparse_cone" \
    sparsePatternCount "$cone_patterns" \
    skipWorktreeCount "$skip_count" \
    remoteUrl "$remote_url" \
    safeDirectory "$safe_dir" \
    authMethod "$auth_method" \
    runtimeDir "$NGB_RUNTIME_DIR" \
    profileId "$PROFILE_ID" \
    profileState "$PROFILE_STATE" \
    profileCount "$(list_profile_files | grep -c . || true)" \
    runnerVersion "$RUNNER_VERSION")
}


# ---- phase 3 helpers ----------------------------------------------------------

NGB_NET_TIMEOUT="${NGB_NET_TIMEOUT:-120}"
# Seconds past createdAt+timeoutSeconds before a queued request is expired
# instead of executed (covers a manual recovery run of the runner).
NGB_EXPIRY_GRACE="${NGB_EXPIRY_GRACE:-600}"

# Seconds between two looks at the progress stream by the watcher below.
NGB_WATCH_TICK="${NGB_WATCH_TICK:-5}"

run_git_net() {
  # With a progress file, time out an idle connection. Older plugins use the
  # fixed timeout.
  local out_f err_f before stopped=""
  out_f="$(mktemp)"
  # Git suppresses progress on redirected stderr. Force it only on commands that
  # accept --progress.
  if [ -n "$NGB_PROG_FILE" ]; then
    # The subcommand is not always $1: `-C <dir>` and `-c <key=value>` come
    # before it, and a call that carries them would silently lose its meter.
    local -a pre=()
    while [ "${1:-}" = "-C" ] || [ "${1:-}" = "-c" ]; do
      pre+=("$1" "${2:-}")
      shift 2 || break
    done
    case "${1:-}" in
      fetch | pull | push | clone)
        local sub="$1"; shift
        set -- ${pre[@]+"${pre[@]}"} "$sub" --progress "$@"
        ;;
      *)
        set -- ${pre[@]+"${pre[@]}"} "$@"
        ;;
    esac
  fi
  if [ -n "$NGB_PROG_FILE" ]; then
    before="$(progress_bytes)"
    # Mirror progress to the terminal until Git exits. Give the reader one
    # second to catch up.
    local mirror_pid=""
    if [ "$NGB_INTERACTIVE" = 1 ]; then
      tail -c +$((before + 1)) -f "$NGB_PROG_FILE" >&2 2>/dev/null &
      mirror_pid=$!
    fi
    local cap="${NGB_CLONE_TIMEOUT:-3600}" stop_f="$out_f.stop" git_pid watch_pid
    [ "$NGB_NET_TIMEOUT" -gt "$cap" ] && cap="$NGB_NET_TIMEOUT"
    # Signal timeout so TERM reaches the entire Git process group. Force packs
    # for small transfers so progress remains visible.
    local -a meter=(-c fetch.unpackLimit=1)
    case " $* " in *" --refetch "*) meter=() ;; esac
    timeout -k 5 "$cap" git -c core.pager=cat ${meter[@]+"${meter[@]}"} "$@" > "$out_f" 2>> "$NGB_PROG_FILE" &
    git_pid=$!
    # The watcher holds none of the runner's descriptors: whoever reads the
    # runner's output must not wait for a `sleep` that outlives the runner.
    (
      idle=0
      last="$(progress_bytes)"
      while sleep "$NGB_WATCH_TICK"; do
        kill -0 "$git_pid" 2>/dev/null || exit 0
        now="$(progress_bytes)"
        if [ "$now" != "$last" ]; then
          last="$now"; idle=0
        else
          idle=$((idle + NGB_WATCH_TICK))
        fi
        if [ "$idle" -ge "$NGB_NET_TIMEOUT" ]; then
          echo idle > "$stop_f"
          kill -TERM "$git_pid" 2>/dev/null
          exit 0
        fi
      done
    ) < /dev/null > /dev/null 2>&1 &
    watch_pid=$!
    wait "$git_pid"
    GIT_EC=$?
    kill "$watch_pid" 2>/dev/null
    wait "$watch_pid" 2>/dev/null || true
    if [ -s "$stop_f" ]; then
      GIT_EC=124
      stopped="(stopped: nothing arrived from the remote for ${NGB_NET_TIMEOUT}s)"
    elif [ $GIT_EC -eq 124 ]; then
      stopped="(timed out after ${cap}s)"
    fi
    rm -f "$stop_f"
    if [ -n "$mirror_pid" ]; then
      sleep 1
      kill "$mirror_pid" 2>/dev/null
      wait "$mirror_pid" 2>/dev/null || true
      echo >&2
    fi
    GIT_ERR="$(tail -c +$((before + 1)) "$NGB_PROG_FILE" 2>/dev/null | collapse_cr | redact_url)"
    progress_redact
    progress_trim
  else
    err_f="$(mktemp)"
    timeout -k 5 "$NGB_NET_TIMEOUT" git -c core.pager=cat "$@" > "$out_f" 2> "$err_f"
    GIT_EC=$?
    GIT_ERR="$(cat "$err_f" | redact_url)"
    rm -f "$err_f"
  fi
  GIT_OUT="$(cat "$out_f")"
  rm -f "$out_f"
  [ $GIT_EC -eq 124 ] && GIT_ERR="$GIT_ERR
${stopped:-(timed out after ${NGB_NET_TIMEOUT}s)}"
  # 137 = SIGKILL, and git never kills itself: this is Android reclaiming
  # memory or stopping a background app's processes (the "phantom process"
  # limit of Android 12+; ChromeOS runs Android in a VM where memory is
  # tight). Seen on a real device as `Killed` mid-clone with nothing else
  # wrong. Without this line the result says only "git clone failed", which
  # sends the user hunting a git problem that is not there.
  [ $GIT_EC -eq 137 ] && GIT_ERR="$GIT_ERR
(killed by the SYSTEM, not by git: Android reclaims memory and stops background processes. Keep Termux visible in the foreground while this runs, prefer the lightweight clone on a small device, and see troubleshooting.md about Android's phantom process killer.)"
  return $GIT_EC
}

merge_data() { # $1 jsonA, $2 jsonB -> stdout merged (file-based: payloads can be large)
  [ -n "$JSON_TMPDIR" ] || json_tmpdir >/dev/null
  local dir="$JSON_TMPDIR"
  printf '%s' "${1:-null}" > "$dir/a.json"
  printf '%s' "${2:-null}" > "$dir/b.json"
  jq -n --slurpfile a "$dir/a.json" --slurpfile b "$dir/b.json" \
    '(($a[0] // {}) * ($b[0] // {}))'
}

# Read args.protectedPaths into PPATHS (validated). Empty array is allowed.
read_protected_paths() {
  local req_file="$1"
  PPATHS=()
  local p
  while IFS= read -r p; do
    [ -z "$p" ] && continue
    if ! valid_rel_path "$p"; then
      ERROR=$(err_json "BAD_REQUEST" "Invalid protected path in request." "" "")
      return 1
    fi
    PPATHS+=("$p")
  done < <(jq -r '.args.protectedPaths[]? // empty' "$req_file")
  return 0
}

# The plugin opens these paths, so they must be the real bytes rather than
# git's quoted-and-octal-escaped form. Same reason as `run_git`; this one does
# not go through it.
conflicted_files() { git -c core.quotePath=false diff --name-only --diff-filter=U 2>/dev/null || true; }

merge_in_progress() { [ -e "$(git rev-parse --git-path MERGE_HEAD)" ]; }
rebase_in_progress() {
  [ -d "$(git rev-parse --git-path rebase-merge)" ] || [ -d "$(git rev-parse --git-path rebase-apply)" ]
}

# Mandatory gate before commit/push/sync. Sets ERROR (SAFETY_BLOCKED) on violation.
# Sparse-checkout omissions never appear here: git status only reports real
# worktree/index changes, and skip-worktree entries are silent by design.
safety_gate() {
  [ "${#PPATHS[@]}" -eq 0 ] && return 0
  sparse_safety_raw "${PPATHS[@]}"
  if [ -n "$SAFE_STATUS" ] || [ -n "$SAFE_STAGED" ]; then
    DATA=$(obj_from_fields statusProtected "$SAFE_STATUS" stagedProtected "$SAFE_STAGED")
    ERROR=$(err_json "SAFETY_BLOCKED" \
      "Sparse checkout safety check failed. The excluded directories appear as Git changes. No commit or push was performed." \
      "$SAFE_STATUS" "$SAFE_STAGED")
    return 1
  fi
  return 0
}

# Missing or zero byte limits disable the check. Return LARGE_COMMIT with
# details so the plugin can retry with allowLarge after confirmation.
large_gate() { # $1 = request file
  local req_file="$1" file_limit total_limit
  [ "$(jq -r '.args.allowLarge // false' "$req_file")" = "true" ] && return 0
  file_limit=$(jq -r '.args.largeFileBytes // 0' "$req_file")
  total_limit=$(jq -r '.args.largeTotalBytes // 0' "$req_file")
  case "$file_limit" in '' | *[!0-9]*) file_limit=0 ;; esac
  case "$total_limit" in '' | *[!0-9]*) total_limit=0 ;; esac
  [ "$file_limit" -eq 0 ] && [ "$total_limit" -eq 0 ] && return 0
  # A merge being concluded stages the other side's files: the remote has
  # them already, so their size says nothing about the push.
  merge_in_progress && return 0
  [ -n "$JSON_TMPDIR" ] || json_tmpdir >/dev/null
  local list="$JSON_TMPDIR/staged-raw.z"
  git diff --cached --raw -z --no-renames --no-abbrev --diff-filter=AM > "$list" 2>/dev/null || return 0
  local -a shas=() paths=()
  local meta path mode sha _a _b _c
  while IFS= read -r -d '' meta && IFS= read -r -d '' path; do
    # ":<old mode> <new mode> <old id> <new id> <letter>"
    read -r _a mode _b sha _c <<< "$meta"
    [ "$mode" = "160000" ] && continue # a submodule pointer, not content
    shas+=("$sha"); paths+=("$path")
  done < "$list"
  [ "${#shas[@]}" -eq 0 ] && return 0
  local total=0 largest=0 largest_path="" size i=0
  while IFS= read -r size; do
    case "$size" in '' | *[!0-9]*) size=0 ;; esac
    total=$((total + size))
    if [ "$size" -gt "$largest" ]; then largest="$size"; largest_path="${paths[$i]}"; fi
    i=$((i + 1))
  done < <(printf '%s\n' "${shas[@]}" | git cat-file --batch-check='%(objectsize)' 2>/dev/null)
  local over=false
  [ "$file_limit" -gt 0 ] && [ "$largest" -gt "$file_limit" ] && over=true
  [ "$total_limit" -gt 0 ] && [ "$total" -gt "$total_limit" ] && over=true
  [ "$over" = true ] || return 0
  DATA=$(obj_from_fields largestPath "$largest_path" largestBytes "$largest" stagedBytes "$total" stagedFiles "${#shas[@]}")
  ERROR=$(err_json "LARGE_COMMIT" \
    "What is staged is larger than this device commits without asking. Nothing was committed; the files stay staged." "" "")
  return 1
}

# Stage everything EXCEPT protected paths (pathspec excludes: protected paths
# can never be staged by the bridge, so they can never be committed as deletions).
stage_all_except_protected() {
  local specs=(".")
  local p
  for p in "${PPATHS[@]}"; do
    specs+=(":(exclude)$p")
  done
  run_git add -A -- "${specs[@]}" || add_listed "${specs[@]}" || return 1
  keep_nested_repos_out
}

# Exclude nested repositories. Otherwise git add records a gitlink without the
# files or a submodule URL.
NESTED_LEFT_OUT=""
keep_nested_repos_out() {
  local raw declared nested="" hdr path xf
  raw=$(git -c core.quotePath=false diff --cached --raw -z --no-renames --diff-filter=A 2>/dev/null | tr '\0' '\n') || return 0
  [ -n "$raw" ] || return 0
  declared=$(git config -f .gitmodules --get-regexp '^submodule\..*\.path$' 2>/dev/null | sed 's/^[^ ]* //')
  while IFS= read -r hdr && IFS= read -r path; do
    case "$hdr" in
      :*" 160000 "*) ;;
      *) continue ;;
    esac
    valid_rel_path "$path" || continue
    printf '%s\n' "$declared" | grep -qxF -- "$path" && continue
    nested="$nested$path"$'\n'
  done <<< "$raw"
  [ -n "$nested" ] || return 0
  local list=()
  while IFS= read -r path; do [ -n "$path" ] && list+=("$path"); done <<< "$nested"
  # The plumbing, not `git rm --cached`: that one refuses an entry that
  # differs from both the folder and the last commit, which a link always does.
  if ! run_git update-index --force-remove -- "${list[@]}"; then
    ERROR=$(err_json GIT_FAILED "Could not take a nested repository back out of the index." "$GIT_OUT" "$GIT_ERR")
    return 1
  fi
  xf="$(exclude_file_path)"
  mkdir -p "$(dirname "$xf")"
  ensure_trailing_newline "$xf"
  for path in "${list[@]}"; do
    grep -qxF "/$path/" "$xf" 2>/dev/null || printf '/%s/\n' "$path" >> "$xf"
    NESTED_LEFT_OUT="${NESTED_LEFT_OUT:+$NESTED_LEFT_OUT$'\n'}$path"
  done
  log "NESTED left out of the index and excluded: ${list[*]}"
  return 0
}

# An ignored exclusion can make git add fail. Retry with literal names and
# propagate any remaining error.
add_listed() { # "$@": the pathspecs of the add that failed
  [ -n "$JSON_TMPDIR" ] || json_tmpdir >/dev/null
  local list="$JSON_TMPDIR/add-list.z"
  git -c core.quotePath=false ls-files --others --exclude-standard --modified --deleted -z \
    -- "$@" > "$list" 2>/dev/null || return 1
  [ -s "$list" ] || return 0
  run_git --literal-pathspecs add -A --pathspec-from-file="$list" --pathspec-file-nul
}

# Check for overlap with incoming paths before pulling. Use NUL delimiters to
# preserve unusual file names.
pull_would_be_blocked_by() {
  local p
  declare -A incoming=()
  while IFS= read -r -d '' p; do
    [ -n "$p" ] && incoming["$p"]=1
  done < <(git diff --name-only -z 'HEAD...@{upstream}' 2>/dev/null || true)
  [ "${#incoming[@]}" -eq 0 ] && return 1
  while IFS= read -r -d '' p; do
    [ -z "$p" ] && continue
    if [ -n "${incoming[$p]:-}" ]; then
      printf '%s' "$p"
      return 0
    fi
  done < <(
    git diff --name-only -z HEAD 2>/dev/null || true
    git ls-files -z --others --exclude-standard 2>/dev/null || true
  )
  return 1
}

require_identity() {
  # Presence only, through --name-only: the identity VALUES never enter this
  # shell. One process instead of the two the old check spawned.
  if [ "$(git config --name-only --get-regexp '^user\.(name|email)$' 2>/dev/null | sort -u | wc -l)" -ne 2 ]; then
    ERROR=$(err_json "GIT_FAILED" "git user.name / user.email are not configured for this repository. Nothing was committed. Set the identity from the failure window or the settings; the values stay in Termux." "" "")
    return 1
  fi
  return 0
}

# ---- phase 3 actions ----------------------------------------------------------

action_fetch() {
  if ! run_git_net fetch --prune; then
    ERROR=$(err_json "GIT_FAILED" "git fetch failed." "$GIT_OUT" "$GIT_ERR"); return 1
  fi
  local fetch_out="$GIT_OUT"
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields fetchOutput "$fetch_out")")
}

# A new branch can lack an upstream until its first push. Return success once
# tracking is configured.
has_upstream() { git rev-parse --verify --quiet '@{upstream}' >/dev/null 2>&1; }
adopt_upstream_if_published() {
  local branch
  has_upstream && return 0
  branch="$(git symbolic-ref --short -q HEAD || true)"
  [ -n "$branch" ] || return 1
  git show-ref --verify -q "refs/remotes/origin/$branch" || return 1
  git branch --set-upstream-to="origin/$branch" "$branch" >/dev/null 2>&1 || return 1
  log "UPSTREAM branch=$branch now follows origin/$branch"
}

# An automatic sync asks for this: a branch made on this device and never
# pushed stays on the device until a person presses Sync or Push. The first
# branch of an empty remote is not held back: nothing would ever publish it.
keeps_branch_local() { # $1 = request file
  [ "$(jq -r '.args.keepUnpublished == true' "$1")" = "true" ] || return 1
  has_upstream && return 1
  [ -n "$(git for-each-ref --count=1 refs/remotes/origin 2>/dev/null)" ]
}

action_pull() {
  local req_file="$1"
  read_protected_paths "$req_file" || return 1
  if merge_in_progress; then
    ERROR=$(err_json "CONFLICT" "A merge is already in progress. Resolve or abort it first." "" "")
    DATA=$(obj_from_fields conflicts "$(conflicted_files)")
    return 1
  fi
  if ! has_upstream && [ -n "$(git symbolic-ref --short -q HEAD || true)" ]; then
    if ! run_git_net fetch --prune; then
      ERROR=$(err_json "GIT_FAILED" "git fetch failed." "$GIT_OUT" "$GIT_ERR"); return 1
    fi
    if ! adopt_upstream_if_published; then
      collect_status_fields
      DATA=$(merge_data "$DATA" "$(obj_from_fields pullOutput "This branch is not on the remote yet, so there is nothing to pull. A push publishes it." unpublished "true")")
      return 0
    fi
  fi
  if ! run_git_net pull --no-rebase --no-edit; then
    local pull_out="$GIT_OUT" pull_err="$GIT_ERR"
    local conf; conf="$(conflicted_files)"
    if [ -n "$conf" ]; then
      DATA=$(obj_from_fields conflicts "$conf" pullOutput "$pull_out")
      ERROR=$(err_json "CONFLICT" "Pull produced merge conflicts. Sync stopped; nothing was pushed." "$pull_out" "$pull_err")
    else
      ERROR=$(err_json "GIT_FAILED" "git pull failed." "$pull_out" "$pull_err")
    fi
    return 1
  fi
  local pull_out="$GIT_OUT"
  # The merge ignored skip-worktree, as it must, so the excluded files it
  # touched are on disk with the bit cleared. Put that back before judging it:
  # otherwise the gate blocks a pull over changes the pull itself produced.
  reapply_sparse_if_enabled "after the pull" || return 1
  # Post-merge safety: a merge must never have materialized changes to protected paths.
  if ! safety_gate; then return 1; fi
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields pullOutput "$pull_out")")
}

action_commit() {
  local req_file="$1"
  read_protected_paths "$req_file" || return 1
  require_identity || return 1
  local msg; msg=$(jq -r '.args.message // empty' "$req_file")
  if [ -z "$msg" ] || [ "${#msg}" -gt 1000 ]; then
    ERROR=$(err_json "BAD_REQUEST" "Commit message missing or longer than 1000 characters." "" ""); return 1
  fi
  safety_gate || return 1
  commit_inside_submodules "$msg" || return 1
  if ! stage_all_except_protected; then
    ERROR=$(err_json "GIT_FAILED" "git add failed." "$GIT_OUT" "$GIT_ERR"); return 1
  fi
  # Defense in depth: re-check the index AFTER staging.
  safety_gate || return 1
  local committed=false new_head="" commit_out=""
  if ! git diff --cached --quiet 2>/dev/null; then
    large_gate "$req_file" || return 1
    if ! run_git commit -m "$msg"; then
      ERROR=$(err_json "GIT_FAILED" "git commit failed." "$GIT_OUT" "$GIT_ERR"); return 1
    fi
    committed=true
    commit_out="$GIT_OUT"
    new_head="$(git rev-parse HEAD 2>/dev/null || true)"
  fi
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields committed "$committed" newHead "$new_head" commitOutput "$commit_out" submodulesCommitted "$SUBMODULES_COMMITTED")")
}

action_push() {
  local req_file="$1"
  read_protected_paths "$req_file" || return 1
  safety_gate || return 1
  local branch; branch="$(git symbolic-ref --short -q HEAD || true)"
  if [ -z "$branch" ]; then
    ERROR=$(err_json "GIT_FAILED" "Detached HEAD; refusing to push." "" ""); return 1
  fi
  if keeps_branch_local "$req_file"; then
    collect_status_fields
    DATA=$(merge_data "$DATA" "$(obj_from_fields pushOutput "" unpublished "true")")
    return 0
  fi
  push_submodule_commits || return 1
  if ! run_git_net push -u origin "$branch"; then
    ERROR=$(err_json "GIT_FAILED" "git push failed." "$GIT_OUT" "$GIT_ERR"); return 1
  fi
  local push_out="$GIT_OUT$GIT_ERR"
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields pushOutput "$push_out" submodulesPushed "$SUBMODULES_PUSHED")")
}

# Restore sparse paths after a merge. Keep unmerged paths visible for conflict
# resolution.
reapply_sparse_if_enabled() { # $1 = label for the error message
  [ "$(git config --get core.sparseCheckout 2>/dev/null || true)" = "true" ] || return 0
  if ! run_git sparse-checkout reapply; then
    ERROR=$(err_json "GIT_FAILED" "sparse-checkout reapply failed $1." "$GIT_OUT" "$GIT_ERR")
    return 1
  fi
  return 0
}

action_sync() {
  local req_file="$1"
  read_protected_paths "$req_file" || return 1
  require_identity || return 1
  local msg; msg=$(jq -r '.args.message // empty' "$req_file")
  [ -z "$msg" ] && msg="vault sync (native git bridge)"
  [ "${#msg}" -gt 1000 ] && { ERROR=$(err_json "BAD_REQUEST" "Commit message too long." "" ""); return 1; }
  local steps="repo-verified"

  # 1-3. Verify + reapply sparse checkout when enabled (non-destructive).
  if [ "$(git config --get core.sparseCheckout 2>/dev/null || true)" = "true" ]; then
    progress_note "sync: reapplying the sparse checkout"
    if ! run_git sparse-checkout reapply; then
      ERROR=$(err_json "GIT_FAILED" "sparse-checkout reapply failed during sync." "$GIT_OUT" "$GIT_ERR"); return 1
    fi
    steps="$steps,sparse-reapplied"
  fi

  # 4. Pre-flight safety: excluded paths must not be staged or changed.
  safety_gate || return 1
  steps="$steps,safety-preflight-ok"

  if merge_in_progress; then
    DATA=$(obj_from_fields conflicts "$(conflicted_files)" steps "$steps")
    ERROR=$(err_json "CONFLICT" "A merge is already in progress. Resolve or abort it first." "" "")
    return 1
  fi

  # 5. Fetch, then integrate if behind.
  progress_note "sync: fetching from origin"
  if ! run_git_net fetch --prune; then
    ERROR=$(err_json "GIT_FAILED" "git fetch failed during sync." "$GIT_OUT" "$GIT_ERR"); return 1
  fi
  steps="$steps,fetched"
  # A branch made here and not pushed yet: follow the remote's branch of the
  # same name if the fetch brought one, otherwise publish it below.
  local unpublished=false
  if ! adopt_upstream_if_published && [ -n "$(git symbolic-ref --short -q HEAD || true)" ]; then
    unpublished=true
  fi
  local behind ahead counts
  counts="$(git rev-list --left-right --count '@{upstream}...HEAD' 2>/dev/null || echo '0 0')"
  behind="${counts%%[[:space:]]*}"; ahead="${counts##*[[:space:]]}"
  if [ "${behind:-0}" -gt 0 ]; then
    # Commit before pulling only if local changes would block the merge.
    local blocker
    if blocker="$(pull_would_be_blocked_by)"; then
      if ! stage_all_except_protected; then
        ERROR=$(err_json "GIT_FAILED" "git add failed before the merge." "$GIT_OUT" "$GIT_ERR"); return 1
      fi
      safety_gate || return 1
      if ! git diff --cached --quiet 2>/dev/null; then
        large_gate "$req_file" || return 1
        if ! run_git commit -m "$msg"; then
          ERROR=$(err_json "GIT_FAILED" "git commit failed before the merge." "$GIT_OUT" "$GIT_ERR"); return 1
        fi
        steps="$steps,committed-before-merge"
      else
        # A protected path can block the merge even when staging cannot resolve
        # the collision.
        ERROR=$(err_json "SAFETY_BLOCKED" \
          "The merge would overwrite '$blocker', which this device is not allowed to stage. Resolve it in Termux." "" "")
        return 1
      fi
    fi
    progress_note "sync: merging origin into this branch ($behind behind)"
    if ! run_git pull --no-rebase --no-edit; then
      local pull_out="$GIT_OUT" pull_err="$GIT_ERR"
      local conf; conf="$(conflicted_files)"
      if [ -n "$conf" ]; then
        DATA=$(obj_from_fields conflicts "$conf" steps "$steps" pullOutput "$pull_out")
        ERROR=$(err_json "CONFLICT" "Sync stopped: merge conflicts. Nothing was committed or pushed." "$pull_out" "$pull_err")
      else
        ERROR=$(err_json "GIT_FAILED" "git pull failed during sync." "$pull_out" "$pull_err")
      fi
      return 1
    fi
    steps="$steps,merged"
    # 6b. Restore sparse state before checking protected paths. A merge can materialize
    # excluded files and clear their skip-worktree bits.
    reapply_sparse_if_enabled "after the merge" || return 1
    steps="$steps,sparse-reapplied-after-merge"
    # 6c. Post-merge safety.
    safety_gate || return 1
  fi

  # 7. Stage permitted changes only.
  progress_note "sync: staging changes"
  commit_inside_submodules "$msg" || return 1
  [ -n "$SUBMODULES_COMMITTED" ] && steps="$steps,submodules-committed"
  if ! stage_all_except_protected; then
    ERROR=$(err_json "GIT_FAILED" "git add failed during sync." "$GIT_OUT" "$GIT_ERR"); return 1
  fi
  safety_gate || return 1
  steps="$steps,staged"

  # 8. Commit only when staged changes exist.
  local committed=false
  if ! git diff --cached --quiet 2>/dev/null; then
    if ! large_gate "$req_file"; then
      DATA=$(merge_data "$DATA" "$(obj_from_fields steps "$steps")")
      return 1
    fi
    if ! run_git commit -m "$msg"; then
      ERROR=$(err_json "GIT_FAILED" "git commit failed during sync." "$GIT_OUT" "$GIT_ERR"); return 1
    fi
    committed=true
    steps="$steps,committed"
  fi

  # 9. Push when we have anything to publish.
  local pushed=false
  counts="$(git rev-list --left-right --count '@{upstream}...HEAD' 2>/dev/null || echo '0 0')"
  ahead="${counts##*[[:space:]]}"
  if [ "$unpublished" = true ] && keeps_branch_local "$req_file"; then
    steps="$steps,kept-local"
  elif [ "$committed" = true ] || [ "${ahead:-0}" -gt 0 ] || [ "$unpublished" = true ]; then
    local branch; branch="$(git symbolic-ref --short -q HEAD || true)"
    if [ -z "$branch" ]; then
      ERROR=$(err_json "GIT_FAILED" "Detached HEAD; refusing to push." "" ""); return 1
    fi
    progress_note "sync: pushing to origin/$branch"
    push_submodule_commits || return 1
    if ! run_git_net push -u origin "$branch"; then
      ERROR=$(err_json "GIT_FAILED" "git push failed during sync (local commit kept)." "$GIT_OUT" "$GIT_ERR"); return 1
    fi
    pushed=true
    steps="$steps,pushed"
  fi

  # 10. Structured result.
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields steps "$steps" committed "$committed" pushed "$pushed")")
  case ",$steps," in *,kept-local,*) DATA=$(merge_data "$DATA" "$(obj_from_fields unpublished "true")") ;; esac
}

# Whole-file conflict resolution (v6): the USER chose a side (the bridge never auto-picks ours/theirs). `git checkout --ours|--theirs`
# updates the worktree from the chosen index stage, then `git add` marks the
# path resolved: the standard completion of that choice.
action_resolve_conflict() {
  local req_file="$1"
  local path side p
  path=$(jq -r '.args.path // empty' "$req_file")
  side=$(jq -r '.args.side // empty' "$req_file")
  valid_rel_path "$path" || { ERROR=$(err_json BAD_REQUEST "Invalid file path." "" ""); return 1; }
  case "$side" in
    ours|theirs) ;;
    *) ERROR=$(err_json BAD_REQUEST "Invalid side (must be 'ours' or 'theirs')." "" ""); return 1 ;;
  esac
  read_protected_paths "$req_file" || return 1
  for p in "${PPATHS[@]}"; do
    case "$path" in
      "$p"|"$p"/*)
        ERROR=$(err_json SAFETY_BLOCKED "Refusing to resolve inside a protected sparse path ($p)." "" "")
        return 1 ;;
    esac
  done
  local stages; stages="$(git ls-files -u -- "$path" 2>/dev/null)"
  if [ -z "$stages" ]; then
    ERROR=$(err_json BAD_REQUEST "The file is not in a conflicted (unmerged) state." "" ""); return 1
  fi
  # Which sides actually EXIST. In an unmerged index, stage 2 is ours and stage
  # 3 is theirs, and a conflict where one side deleted the file simply has no
  # entry for that stage.
  #
  # `git checkout --theirs` on such a path fails with "does not have their
  # version", which is true and useless: the user picked a side, and on this
  # kind of conflict picking the side that deleted the file MEANS deleting it.
  # Choosing the side that still has it means keeping it. Both are ordinary
  # resolutions and both used to be dead ends.
  local has_ours=false has_theirs=false
  printf '%s\n' "$stages" | awk '{print $3}' | grep -qx 2 && has_ours=true
  printf '%s\n' "$stages" | awk '{print $3}' | grep -qx 3 && has_theirs=true

  local wanted_missing=false
  [ "$side" = "ours" ] && [ "$has_ours" = false ] && wanted_missing=true
  [ "$side" = "theirs" ] && [ "$has_theirs" = false ] && wanted_missing=true

  if [ "$wanted_missing" = true ]; then
    # The chosen side does not have the file: it deleted it. Accepting that
    # side is accepting the deletion.
    if ! run_git rm -f --cached -- "$path"; then
      ERROR=$(err_json GIT_FAILED "git rm (accept the deletion) failed." "$GIT_OUT" "$GIT_ERR"); return 1
    fi
    rm -f -- "$path" 2>/dev/null || true
    collect_status_fields
    DATA=$(merge_data "$DATA" "$(obj_from_fields resolvedBy "deleted")")
    return 0
  fi

  if ! run_git checkout "--$side" -- "$path"; then
    ERROR=$(err_json GIT_FAILED "git checkout --$side failed." "$GIT_OUT" "$GIT_ERR"); return 1
  fi
  if ! run_git add -- "$path"; then
    ERROR=$(err_json GIT_FAILED "git add (mark resolved) failed." "$GIT_OUT" "$GIT_ERR"); return 1
  fi
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields resolvedBy "kept")")
}

# Check connectivity without hashing every object. Ignore dangling objects and
# notices when interpreting fsck output.
# Remove only zero-byte loose objects during repair. Preserve all nonempty files
# for possible recovery.
fsck_findings() {
  # Ignore reflogs when checking connectivity. Unreachable commits can refer to
  # objects that no current ref needs.
  git fsck --connectivity-only --no-reflogs --no-progress 2>&1 |
    grep -E 'missing|unable to read|broken link|^error' |
    grep -Ev '^(dangling|notice:)' | head -40 || true
}

# Fetch missing objects only. Preserve corrupt objects for manual recovery
# instead of repeating a fetch that cannot fix them.
missing_from_findings() {
  # Git can report missing objects as "Could not read <oid>". Include those IDs in the
  # targeted fetch.
  printf '%s\n' "$1" | grep -E 'missing|broken link|unable to read|[Cc]ould not read' || true
}

# A normal fetch can skip missing objects when the advertised tips already
# match. Try targeted recovery with a temporary promisor remote before
# downloading a full mirror. Restore the prior partial-clone configuration so
# fsck can still detect missing objects.
RECOVER_ERR=""
recover_missing_objects() { # $1 = fsck findings naming the missing objects
  RECOVER_ERR=""
  local shas
  shas="$(printf '%s\n' "$1" | grep -oE '[0-9a-f]{40}' | sort -u)"
  if [ -z "$shas" ]; then
    RECOVER_ERR="git did not name the missing objects."
    return 1
  fi
  if ! git remote get-url origin >/dev/null 2>&1; then
    RECOVER_ERR="This repository has no 'origin' remote, so nothing can be fetched back."
    return 1
  fi

  local already fmt
  already="$(git config --get extensions.partialclone 2>/dev/null || true)"
  fmt="$(git config --get core.repositoryformatversion 2>/dev/null || echo 0)"
  # Remove only the promisor markers this fetch created. Other packs may depend
  # on theirs.
  local before_markers
  before_markers="$(list_promisor_markers)"

  if [ -z "$already" ]; then
    git config core.repositoryformatversion 1
    git config extensions.partialclone origin
    git config remote.origin.promisor true
    # `blob:none` describes what this repository would lazily fetch if it were a
    # real partial clone. A remote that does not support filtering ignores it and
    # sends what was asked for anyway, which is the case that was measured.
    git config remote.origin.partialclonefilter blob:none
  fi

  local sha n=0 total
  total="$(printf '%s\n' "$shas" | grep -c .)"
  while IFS= read -r sha; do
    [ -n "$sha" ] || continue
    n=$((n + 1))
    progress_note "repair: asking origin for object $n of $total ($sha)"
    # `-t`, not `-e`: existence can be answered without a fetch, and it is the
    # asking that does the work here.
    git cat-file -t "$sha" >/dev/null 2>&1 || true
  done <<EOF
$shas
EOF

  if [ -z "$already" ]; then
    git config --unset extensions.partialclone 2>/dev/null || true
    git config --unset remote.origin.promisor 2>/dev/null || true
    git config --unset remote.origin.partialclonefilter 2>/dev/null || true
    git config core.repositoryformatversion "$fmt" 2>/dev/null || true
    local m
    while IFS= read -r m; do
      [ -n "$m" ] || continue
      printf '%s\n' "$before_markers" | grep -qxF -- "$m" || rm -f "$m"
    done < <(list_promisor_markers)
  fi
  return 0
}

# List .promisor markers without relying on shell glob expansion.
list_promisor_markers() {
  local dir name
  dir="$(git rev-parse --git-path objects/pack 2>/dev/null || true)"
  [ -n "$dir" ] && [ -d "$dir" ] || return 0
  # `ls -1` of the directory, never a glob, and no GNU-only `find` predicates:
  # Termux installs git, jq and openssh and nothing else, so `-printf` and
  # `-regex` are not a given there.
  while IFS= read -r name; do
    [ -n "$name" ] || continue
    printf '%s/%s\n' "$dir" "$name"
  done < <(ls -1 "$dir" 2>/dev/null | grep -E '\.promisor$' | sort || true)
}

MIRROR_ERR=""
repair_from_mirror() {
  MIRROR_ERR=""
  local url tmp dest
  if ! url="$(git remote get-url origin 2>/dev/null)"; then
    MIRROR_ERR="This repository has no 'origin' remote."
    return 1
  fi
  tmp="$NGB_RUNTIME_DIR/clone-tmp/repair-mirror.git"
  rm -rf "$tmp"
  if ! mkdir -p "$(dirname "$tmp")" 2>/dev/null; then
    MIRROR_ERR="Could not create a working directory for the recovery copy."
    return 1
  fi

  # Initialize first so the repository's credential helper is available for the
  # initial fetch. An unattended clone cannot prompt.
  if ! git init -q --bare "$tmp" 2>/dev/null; then
    MIRROR_ERR="Could not create the recovery copy."
    rm -rf "$tmp"
    return 1
  fi
  # Shared storage may report a different owner for this temporary copy. Scope
  # safe.directory to this command so the temporary path never enters global config.
  git -c safe.directory="$tmp" -C "$tmp" remote add origin "$url" 2>/dev/null || true

  # Use per-command Git configuration. A helper can contain a token and the
  # temporary repository lives in the shared vault.
  local -a cred=()
  local k v line
  while IFS= read -r line; do
    [ -n "$line" ] || continue
    k="${line%% *}"
    v="${line#* }"
    [ "$k" = "$line" ] && continue
    cred+=(-c "$k=$v")
  done < <(git config --get-regexp '^credential\.' 2>/dev/null || true)

  progress_note "repair: downloading a fresh copy of the history to recover objects from"
  local saved="$NGB_NET_TIMEOUT"
  # Clone-sized, and defaulted here rather than read from the global alone: this
  # function is defined above where that global is assigned, and a repair should
  # not inherit a 120 s budget because of where a line sits in this file.
  NGB_NET_TIMEOUT="${NGB_CLONE_TIMEOUT:-3600}"
  local rc=0
  # The destination repository holds nothing at all, so there is no negotiation
  # to go wrong: everything reachable from the remote's branches comes down. That
  # is the whole reason this route works on a git with no `--refetch`.
  run_git_net -c safe.directory="$tmp" ${cred[@]+"${cred[@]}"} -C "$tmp" fetch origin '+refs/heads/*:refs/heads/*' || rc=1
  NGB_NET_TIMEOUT="$saved"
  if [ "$rc" != 0 ]; then
    MIRROR_ERR="$GIT_ERR"
    rm -rf "$tmp"
    return 1
  fi
  dest="$(git rev-parse --git-path objects/pack)"
  mkdir -p "$dest" 2>/dev/null || true
  progress_note "repair: adding the recovered objects to this repository"
  # `-n`: never clobber. Same name means same content, so a collision is a file
  # we already have.
  cp -n "$tmp"/objects/pack/*.pack "$dest"/ 2>/dev/null || true
  cp -n "$tmp"/objects/pack/*.idx "$dest"/ 2>/dev/null || true
  # A clone packs everything, so loose objects are not expected: copied anyway
  # rather than assumed away, on the same no-clobber terms.
  local d
  for d in "$tmp"/objects/??; do
    [ -d "$d" ] || continue
    mkdir -p "$(git rev-parse --git-path objects)/$(basename "$d")" 2>/dev/null || true
    cp -n "$d"/* "$(git rev-parse --git-path objects)/$(basename "$d")"/ 2>/dev/null || true
  done
  rm -rf "$tmp"
  return 0
}

# Split the repair into four requests so the panel can show progress between
# steps.

# The fsck report every repair step ends with, merged over fresh status fields.
repair_verify() {
  progress_note "repair: verifying the object store"
  local fsck_out still_missing
  fsck_out="$(fsck_findings)"
  still_missing="$(missing_from_findings "$fsck_out")"
  log "REPAIR verify missing=$([ -n "$still_missing" ] && echo yes || echo no) findings=$([ -n "$fsck_out" ] && echo yes || echo no)"
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields \
    fsckMissing "$still_missing" \
    fsckRemaining "$fsck_out")")
}

action_repair_scan() {
  local removed=0 emptied=() f
  progress_note "repair: scanning the object store for empty files"
  # `-size 0` is the whole safety argument: an empty file cannot be data.
  while IFS= read -r -d '' f; do
    emptied+=("${f#*/objects/}")
    rm -f "$f" && removed=$((removed + 1))
  done < <(find "$(git rev-parse --git-dir)/objects" -type f -size 0 -print0 2>/dev/null || true)
  log "REPAIR scan removed $removed empty object file(s)"

  # In partial clones, fsck treats missing promised objects as fetchable. Fetch each
  # removed loose object and report any still unavailable for offline use.
  local refetched=() pending=() rel oid
  if [ "$removed" -gt 0 ] && { [ "$(git config --get remote.origin.promisor 2>/dev/null || true)" = "true" ] ||
       [ -n "$(git config --get extensions.partialclone 2>/dev/null || true)" ]; }; then
    progress_note "repair: downloading the removed objects again"
    for rel in "${emptied[@]}"; do
      case "$rel" in [0-9a-f][0-9a-f]/*) ;; *) continue ;; esac
      oid="${rel%%/*}${rel#*/}"
      if run_git_net cat-file -e "$oid"; then refetched+=("$oid"); else pending+=("$oid"); fi
    done
    log "REPAIR scan refetched ${#refetched[@]} removed object(s), ${#pending[@]} wait for the network"
  fi

  # A shallow fetch can leave obsolete parents in the commit graph. Git ignores this
  # cache for shallow history but fsck still checks it.
  local graph_dropped=false graph_file graph_dir
  graph_file="$(git rev-parse --git-path objects/info/commit-graph)"
  graph_dir="$(git rev-parse --git-path objects/info/commit-graphs)"
  if [ -e "$graph_file" ] || [ -d "$graph_dir" ]; then
    if [ "$(git rev-parse --is-shallow-repository 2>/dev/null)" = "true" ] ||
       ! git commit-graph verify >/dev/null 2>&1; then
      progress_note "repair: dropping a stale commit-graph cache"
      rm -f "$graph_file"
      rm -rf "$graph_dir"
      graph_dropped=true
      log "REPAIR scan dropped the commit-graph cache"
    fi
  fi

  # Distinguish local-only damage from missing remote objects before
  # recommending a reset or a fresh clone.
  progress_note "repair: checking what the object store is missing"
  local ahead=0 has_up=false ct_broken=false
  if git rev-parse --verify --quiet '@{upstream}' >/dev/null 2>&1; then
    has_up=true
    ahead="$(git rev-list --count '@{upstream}..HEAD' 2>/dev/null || echo 0)"
  fi
  repair_verify
  printf '%s' "$(printf '%s' "$DATA" | jq -r '.fsckRemaining // ""')" | grep -q 'cache-tree' && ct_broken=true
  # `count-objects -v` rides along (v18): it only stats the object directory,
  # so it costs nothing next to the fsck this action already ran, and it is
  # what lets the final window notice reclaimable space without a second round
  # trip. A real device carried 6.3 GB of object store while both lightweight
  # toggles read "small" and the footprint check never looked, because it only
  # ran for a partial-clone filter.
  local counts=""
  git count-objects -v >/dev/null 2>&1 && counts="$(git count-objects -v 2>/dev/null || true)"
  DATA=$(merge_data "$DATA" "$(obj_from_fields \
    removedObjects "$(printf '%s\n' "${emptied[@]:-}")" \
    removedCount "$removed" \
    removedRefetched "$(printf '%s\n' ${refetched[@]+"${refetched[@]}"})" \
    removedPending "$(printf '%s\n' ${pending[@]+"${pending[@]}"})" \
    commitGraphDropped "$graph_dropped" \
    aheadCount "$ahead" \
    hasUpstream "$has_up" \
    countObjects "$counts" \
    cacheTreeBroken "$ct_broken")")
}

action_repair_fetch_missing() {
  local req_file="$1"
  local oids oid n
  oids="$(jq -r '.args.oids[]? // empty' "$req_file")"
  if [ -z "$oids" ]; then
    ERROR=$(err_json "BAD_REQUEST" "No object ids to fetch." "" ""); return 1
  fi
  n="$(printf '%s\n' "$oids" | grep -c .)"
  if [ "$n" -gt 64 ]; then
    ERROR=$(err_json "BAD_REQUEST" "Too many object ids in one request (max 64)." "" ""); return 1
  fi
  while IFS= read -r oid; do
    [ -z "$oid" ] && continue
    if ! printf '%s' "$oid" | grep -Eq '^[0-9a-f]{40}$'; then
      ERROR=$(err_json "BAD_REQUEST" "Invalid object id in request." "" ""); return 1
    fi
  done <<EOF
$oids
EOF
  if ! git remote get-url origin >/dev/null 2>&1; then
    ERROR=$(err_json "GIT_FAILED" "This repository has no 'origin' remote, so nothing can be fetched back." "" ""); return 1
  fi
  # Targeted, and by a wide margin the cheaper route: it asks for the missing
  # objects themselves. Measured: 52 KB against a 3.7 MB history.
  if ! recover_missing_objects "$oids"; then
    ERROR=$(err_json "GIT_FAILED" "The targeted fetch could not run: $RECOVER_ERR" "" ""); return 1
  fi
  repair_verify
  # recoveredBy is a claim, and a phone caught it lying: a remote that refuses
  # to hand out single objects leaves every asked-for oid missing while the
  # fetch itself exits clean, and three walks in a row logged "recovered by:
  # targeted" over an unchanged missing list. Count what actually materialised
  # (cat-file -e answers from presence) and claim only what is there.
  local recovered=0
  while IFS= read -r oid; do
    [ -z "$oid" ] && continue
    git cat-file -e "$oid" 2>/dev/null && recovered=$((recovered + 1))
  done <<EOF
$oids
EOF
  DATA=$(merge_data "$DATA" "$(obj_from_fields recoveredCount "$recovered")")
  if [ "$recovered" -gt 0 ]; then
    DATA=$(merge_data "$DATA" "$(obj_from_fields recoveredBy "targeted")")
  fi
}

action_repair_refetch() {
  if ! git remote get-url origin >/dev/null 2>&1; then
    ERROR=$(err_json "GIT_FAILED" "This repository has no 'origin' remote, so nothing can be fetched back." "" ""); return 1
  fi
  # `--refetch` says "want everything, claim nothing" and arrived in git 2.41; a
  # plain fetch was measured against this breakage and transfers nothing at all
  # while reporting success, so the fallback is the recovery copy, never a plain
  # fetch.
  local how="" saved="$NGB_NET_TIMEOUT"
  progress_note "repair: refetching the whole history"
  # Clone-sized budget, deliberately: this step downloads the whole history,
  # and the one-piece repair ran it under the ordinary 120 s network cap: on a
  # vault of real size that is a timeout wearing a repair's name.
  NGB_NET_TIMEOUT="${NGB_CLONE_TIMEOUT:-3600}"
  if run_git_net fetch --refetch --prune origin; then
    how="refetch"
  elif repair_from_mirror; then
    how="recovery copy"
  fi
  NGB_NET_TIMEOUT="$saved"
  if [ -z "$how" ]; then
    repair_verify
    ERROR=$(err_json "GIT_FAILED" "The history could not be downloaded again: ${MIRROR_ERR:-the fetch failed}" "" "$GIT_ERR")
    return 1
  fi
  log "REPAIR refetch how=$how"
  repair_verify
  DATA=$(merge_data "$DATA" "$(obj_from_fields recoveredBy "$how")")
}

action_repair_reset_upstream() {
  # The exit for damage inside local-only state: rebuild the branch on the
  # remote's, keeping every file on disk. `reset --mixed` moves the branch and
  # rebuilds the index from the upstream tree and never touches the working
  # tree, so the content of the abandoned commits survives as ordinary
  # uncommitted changes and the next sync commits it once. The index rebuild is
  # also what cures a broken cache-tree. The commit HISTORY collapses, which is
  # why the plugin puts a confirmation in front of this and nothing else does.
  if merge_in_progress; then
    ERROR=$(err_json "CONFLICT" "A merge is in progress. Resolve or abort it first." "" ""); return 1
  fi
  if rebase_in_progress; then
    ERROR=$(err_json "CONFLICT" "A rebase is in progress. Finish or abort it in Termux first." "" ""); return 1
  fi
  local branch
  branch="$(git symbolic-ref --short -q HEAD || true)"
  if [ -z "$branch" ]; then
    ERROR=$(err_json "GIT_FAILED" "Detached HEAD; there is no branch to rebuild." "" ""); return 1
  fi
  if ! git rev-parse --verify --quiet '@{upstream}' >/dev/null 2>&1; then
    ERROR=$(err_json "GIT_FAILED" "This branch has no upstream, so there is no remote state to rebuild on." "" ""); return 1
  fi
  local old_head new_head backup
  old_head="$(git rev-parse HEAD 2>/dev/null || true)"
  # A branch, not a hidden ref: the abandoned commits stay reachable and
  # VISIBLE, deletable with ordinary tools once the user has checked nothing is
  # lost. Unreachable is how a mistake becomes permanent.
  backup="ngb-rescue-$(date -u +%Y%m%dT%H%M%SZ)"
  if ! git update-ref "refs/heads/$backup" HEAD; then
    ERROR=$(err_json "GIT_FAILED" "Could not write the backup branch; nothing was changed." "" ""); return 1
  fi
  progress_note "repair: rebuilding $branch on the remote state"
  if ! run_git reset --mixed '@{upstream}'; then
    git update-ref -d "refs/heads/$backup" 2>/dev/null || true
    ERROR=$(err_json "GIT_FAILED" "git reset failed; the branch was not moved." "$GIT_OUT" "$GIT_ERR"); return 1
  fi
  # The reset cleared every skip-worktree bit; put the sparse state back before
  # anything reads status, or 3900 hidden files present as deletions.
  reapply_sparse_if_enabled "after the reset" || return 1
  new_head="$(git rev-parse HEAD 2>/dev/null || true)"
  log "REPAIR reset-upstream branch=$branch old=$old_head new=$new_head backup=$backup"
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields \
    backupRef "$backup" \
    oldHead "$old_head" \
    newHead "$new_head")")
}

# Accept only backup branch names generated by repair-reset-upstream.
action_repair_drop_backup() {
  local req_file="$1" ref cur
  ref=$(jq -r '.args.ref // empty' "$req_file")
  if ! printf '%s' "$ref" | grep -Eq '^ngb-rescue-[0-9TZ]{6,32}$'; then
    ERROR=$(err_json "BAD_REQUEST" "Not a repair backup branch." "" ""); return 1
  fi
  cur="$(git symbolic-ref --short -q HEAD || true)"
  if [ "$cur" = "$ref" ]; then
    ERROR=$(err_json "GIT_FAILED" "The backup branch is checked out; switch away from it first." "" ""); return 1
  fi
  if ! git rev-parse --verify --quiet "refs/heads/$ref" >/dev/null 2>&1; then
    ERROR=$(err_json "GIT_FAILED" "There is no backup branch by that name; it may already be deleted." "" ""); return 1
  fi
  if ! run_git branch -D "$ref"; then
    ERROR=$(err_json "GIT_FAILED" "Could not delete the backup branch." "$GIT_OUT" "$GIT_ERR"); return 1
  fi
  log "REPAIR dropped backup $ref"
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields droppedRef "$ref")")
}

action_abort_merge() {
  if ! merge_in_progress; then
    ERROR=$(err_json "BAD_REQUEST" "No merge in progress; nothing to abort." "" ""); return 1
  fi
  if ! run_git merge --abort; then
    ERROR=$(err_json "GIT_FAILED" "git merge --abort failed." "$GIT_OUT" "$GIT_ERR"); return 1
  fi
  collect_status_fields
}

# The two exits from an unfinished rebase. Nothing in this runner STARTS one:
# a rebase can only arrive here because it was started in Termux by hand, and
# before these existed the plugin could see that state but not leave it.
action_abort_rebase() {
  if ! rebase_in_progress; then
    ERROR=$(err_json "BAD_REQUEST" "No rebase in progress; nothing to abort." "" ""); return 1
  fi
  if ! run_git rebase --abort; then
    ERROR=$(err_json "GIT_FAILED" "git rebase --abort failed." "$GIT_OUT" "$GIT_ERR"); return 1
  fi
  collect_status_fields
}

# Continue is refused while anything is still unmerged, and the message says
# how many: `git rebase --continue` in that state opens an editor, and the
# runner runs with no terminal, so it would hang until the request expired.
action_continue_rebase() {
  if ! rebase_in_progress; then
    ERROR=$(err_json "BAD_REQUEST" "No rebase in progress; nothing to continue." "" ""); return 1
  fi
  local unmerged
  unmerged="$(git ls-files -u 2>/dev/null | cut -f2 | sort -u | grep -c . || true)"
  if [ "${unmerged:-0}" -gt 0 ]; then
    ERROR=$(err_json "CONFLICT" "$unmerged file(s) are still conflicted. Resolve them first, then continue." "" "")
    return 1
  fi
  # GIT_EDITOR=true: accept the message git already prepared, never prompt.
  if ! GIT_EDITOR=true run_git rebase --continue; then
    ERROR=$(err_json "GIT_FAILED" "git rebase --continue failed." "$GIT_OUT" "$GIT_ERR"); return 1
  fi
  collect_status_fields
}


# ---- phase 4 actions: history / diff / restore --------------------------------

NGB_MAX_SHOW_BYTES="${NGB_MAX_SHOW_BYTES:-1048576}"
# Default budget for one diff, in BYTES. The plugin sends its own value with
# every request (`args.maxBytes`); this is the fallback and the ceiling for a
# request that asks for more than the field cap can carry.
NGB_MAX_DIFF_BYTES="${NGB_MAX_DIFF_BYTES:-102400}"

# Keep WHOLE hunks of a unified diff, up to a byte budget.
#
# $1 = file holding the diff, $2 = budget in bytes.
# Sets DIFF_KEPT (path to the trimmed diff), DIFF_SHOWN, DIFF_TOTAL_HUNKS and
# DIFF_TOTAL_BYTES.
#
# LC_ALL=C is not decoration: awk's length() counts characters under a UTF-8
# locale, so the same budget meant 217 bytes in one environment and 155 in
# another. The cap this replaces had the same fault in bash (`${#s}`,
# `${s:0:n}`) and could additionally cut a multi-byte character in half, which
# jq then turned into a replacement character in the middle of the last line.
#
# Cutting between hunks removes that class of problem outright, and a partial
# hunk was never useful anyway: it cannot be staged, it cannot be applied, and
# it makes every reader of the diff tolerate a broken tail.
trim_diff_to_hunks() {
  local src="$1" limit="$2"
  DIFF_KEPT="$(dirname "$src")/diff.kept"
  local report
  report="$(LC_ALL=C awk -v LIMIT="$limit" '
    { allBytes += length($0) + 1 }
    /^@@/ { n++; size[n] = 0; text[n] = "" }
    {
      if (n == 0) { preamble = preamble $0 "\n"; preBytes += length($0) + 1 }
      else { text[n] = text[n] $0 "\n"; size[n] += length($0) + 1 }
    }
    END {
      printf "%s", preamble
      used = preBytes; shown = 0
      for (i = 1; i <= n; i++) {
        if (used + size[i] > LIMIT) break
        printf "%s", text[i]
        used += size[i]
        shown++
      }
      printf "%d %d %d", shown, n, allBytes > "/dev/stderr"
    }
  ' "$src" 2>&1 >"$DIFF_KEPT")"
  DIFF_SHOWN="${report%% *}"
  DIFF_TOTAL_HUNKS="$(printf '%s' "$report" | cut -d' ' -f2)"
  DIFF_TOTAL_BYTES="$(printf '%s' "$report" | cut -d' ' -f3)"
  : "${DIFF_SHOWN:=0}" "${DIFF_TOTAL_HUNKS:=0}" "${DIFF_TOTAL_BYTES:=0}"
}

# A single trailing ^ (first parent) is allowed so the plugin can diff a commit
# against its parent (history view). Still no ranges, no refs, no pathspecs.
valid_commitish() { printf '%s' "$1" | grep -Eq '^(HEAD|[0-9a-fA-F]{4,40})\^?$'; }

# An unborn branch has an empty history.
head_is_born() { git rev-parse --verify -q HEAD >/dev/null 2>&1; }

# git log --follow with rename tracking; fields separated by \x1f, records by \x1e,
# plus --name-status lines so the TS side knows the file's path AT each commit.
action_file_log() {
  local req_file="$1"
  local path limit skip
  path=$(jq -r '.args.path // empty' "$req_file")
  valid_rel_path "$path" || { ERROR=$(err_json BAD_REQUEST "Invalid file path." "" ""); return 1; }
  limit=$(jq -r '.args.limit // 30' "$req_file")
  skip=$(jq -r '.args.skip // 0' "$req_file")
  printf '%s' "$limit" | grep -Eq '^[0-9]{1,3}$' || limit=30
  [ "$limit" -gt 100 ] && limit=100
  [ "$limit" -lt 1 ] && limit=1
  printf '%s' "$skip" | grep -Eq '^[0-9]{1,6}$' || skip=0
  # --raw AND --numstat together: the raw line carries the change letter (and
  # both paths of a rename), the numstat line the added/deleted counts, which
  # is what the file-history view shows per commit. Requesting only
  # --name-status loses the counts; only --numstat loses added-vs-modified.
  if ! head_is_born; then
    DATA=$(obj_from_fields log "" path "$path" limit "$limit" skip "$skip"); return 0
  fi
  if ! run_git log --follow --raw --numstat --max-count="$limit" --skip="$skip" \
      --format='%x1e%H%x1f%cI%x1f%an%x1f%s' -- "$path"; then
    ERROR=$(err_json GIT_FAILED "git log failed." "$GIT_OUT" "$GIT_ERR"); return 1
  fi
  DATA=$(obj_from_fields log "$GIT_OUT" path "$path" limit "$limit" skip "$skip")
}

# Repository-wide log for the history panel: same record format as file-log
# (\x1e records, \x1f fields, --name-status block per commit) but across the
# whole repository and without --follow (rename tracking is per-path only).
action_repo_log() {
  local req_file="$1"
  local limit skip
  limit=$(jq -r '.args.limit // 30' "$req_file")
  skip=$(jq -r '.args.skip // 0' "$req_file")
  printf '%s' "$limit" | grep -Eq '^[0-9]{1,3}$' || limit=30
  [ "$limit" -gt 100 ] && limit=100
  [ "$limit" -lt 1 ] && limit=1
  printf '%s' "$skip" | grep -Eq '^[0-9]{1,6}$' || skip=0
  if ! head_is_born; then
    DATA=$(obj_from_fields log "" limit "$limit" skip "$skip"); return 0
  fi
  # Include parent IDs and ref names only when the graph needs them.
  if [ "$(jq -r '.args.extended // false' "$req_file")" = "true" ]; then
    local scope remotes merge_head="" head_hash=""
    local -a revs=(HEAD) deco=(--decorate-refs=HEAD --decorate-refs=refs/heads/ --decorate-refs=refs/tags/)
    scope=$(jq -r '.args.scope // "current"' "$req_file")
    remotes=$(jq -r '.args.remotes // false' "$req_file")
    [ "$scope" = "all" ] || scope=current
    [ "$remotes" = "true" ] || remotes=false
    [ "$scope" = "all" ] && revs+=(--branches)
    if [ "$remotes" = "true" ]; then
      deco+=(--decorate-refs=refs/remotes/)
      if [ "$scope" = "all" ]; then
        revs+=(--remotes)
      elif git rev-parse -q --verify '@{upstream}^{commit}' >/dev/null 2>&1; then
        revs+=('@{upstream}')
      fi
    fi
    # A merge that stopped halfway: the commit being merged in joins the list
    # whatever the switches say, and both ends are named, so the panel can
    # draw the merge that does not exist yet.
    if merge_head=$(git rev-parse -q --verify 'MERGE_HEAD^{commit}' 2>/dev/null) && [ -n "$merge_head" ]; then
      head_hash=$(git rev-parse -q --verify 'HEAD^{commit}' 2>/dev/null || true)
      revs+=("$merge_head")
    else
      merge_head=""
    fi
    if ! run_git log --topo-order --name-status --find-renames --max-count="$limit" --skip="$skip" \
        "${deco[@]}" --format='%x1e%H%x1f%cI%x1f%an%x1f%P%x1f%D%x1f%s' "${revs[@]}" --; then
      ERROR=$(err_json GIT_FAILED "git log failed." "$GIT_OUT" "$GIT_ERR"); return 1
    fi
    DATA=$(obj_from_fields log "$GIT_OUT" limit "$limit" skip "$skip" extended "1" scope "$scope" remotes "$remotes" \
      mergeHead "$merge_head" head "$head_hash")
    # How many files the merge still has in conflict: the history panel says
    # it on the merge row, and it may be open when no status has been read.
    if [ -n "$merge_head" ]; then
      DATA=$(merge_data "$DATA" "$(obj_from_fields mergeConflicts "$(conflicted_files | grep -c . || true)")")
    fi
    return 0
  fi
  if ! run_git log --name-status --find-renames --max-count="$limit" --skip="$skip" \
      --format='%x1e%H%x1f%cI%x1f%an%x1f%s'; then
    ERROR=$(err_json GIT_FAILED "git log failed." "$GIT_OUT" "$GIT_ERR"); return 1
  fi
  DATA=$(obj_from_fields log "$GIT_OUT" limit "$limit" skip "$skip")
}

action_show_file_at_commit() {
  local req_file="$1"
  local path commit size content
  path=$(jq -r '.args.path // empty' "$req_file")
  commit=$(jq -r '.args.commit // empty' "$req_file")
  valid_rel_path "$path" || { ERROR=$(err_json BAD_REQUEST "Invalid file path." "" ""); return 1; }
  valid_commitish "$commit" || { ERROR=$(err_json BAD_REQUEST "Invalid commit reference." "" ""); return 1; }
  if ! git cat-file -e "$commit:$path" 2>/dev/null; then
    ERROR=$(err_json FILE_ABSENT "The file does not exist at that commit." "" ""); return 1
  fi
  size=$(git cat-file -s "$commit:$path" 2>/dev/null || echo 0)
  if [ "$size" -gt "$NGB_MAX_SHOW_BYTES" ]; then
    ERROR=$(err_json TOO_LARGE "File is $size bytes at that commit (limit $NGB_MAX_SHOW_BYTES)." "" ""); return 1
  fi
  content=$(git show "$commit:$path" | base64 -w0) || {
    ERROR=$(err_json GIT_FAILED "git show failed." "" ""); return 1; }
  DATA=$(obj_from_fields contentBase64 "$content" size "$size" commit "$commit" path "$path")
}

action_diff_file() {
  local req_file="$1"
  local path from to asked truncated=false
  path=$(jq -r '.args.path // empty' "$req_file")
  from=$(jq -r '.args.from // empty' "$req_file")
  to=$(jq -r '.args.to // "WORKTREE"' "$req_file")
  valid_rel_path "$path" || { ERROR=$(err_json BAD_REQUEST "Invalid file path." "" ""); return 1; }
  # Staged rows compare HEAD to the index. Before the first commit, use the
  # empty tree. Unstaged rows compare the index to disk.
  asked="$from"
  if [ "$from" = "HEAD" ] && ! git rev-parse --verify -q "HEAD^{commit}" >/dev/null 2>&1; then
    from=$(git hash-object -t tree /dev/null 2>/dev/null) || from="HEAD"
  fi
  if [ "$from" = "INDEX" ]; then
    [ "$to" = "WORKTREE" ] || { ERROR=$(err_json BAD_REQUEST "'from: INDEX' only diffs against WORKTREE." "" ""); return 1; }
    run_git diff --find-renames -- "$path" || true
  elif [ "$to" = "INDEX" ]; then
    valid_commitish "$from" || { ERROR=$(err_json BAD_REQUEST "Invalid 'from' commit." "" ""); return 1; }
    run_git diff --cached --find-renames "$from" -- "$path" || true
  elif [ "$to" = "WORKTREE" ]; then
    valid_commitish "$from" || { ERROR=$(err_json BAD_REQUEST "Invalid 'from' commit." "" ""); return 1; }
    run_git diff --find-renames "$from" -- "$path" || true
  else
    valid_commitish "$from" || { ERROR=$(err_json BAD_REQUEST "Invalid 'from' commit." "" ""); return 1; }
    valid_commitish "$to" || { ERROR=$(err_json BAD_REQUEST "Invalid 'to' commit." "" ""); return 1; }
    run_git diff --find-renames "$from" "$to" -- "$path" || true
  fi
  [ $GIT_EC -gt 1 ] && { ERROR=$(err_json GIT_FAILED "git diff failed." "$GIT_OUT" "$GIT_ERR"); return 1; }

  # Allow a per-request diff limit up to the field cap to avoid truncating a hunk
  # mid-line.
  local limit
  limit=$(jq -r '.args.maxBytes // empty' "$req_file")
  case "$limit" in ""|*[!0-9]*) limit="$NGB_MAX_DIFF_BYTES" ;; esac
  [ "$limit" -gt "$NGB_FIELD_MAX_BYTES" ] && limit="$NGB_FIELD_MAX_BYTES"

  [ -n "$JSON_TMPDIR" ] || json_tmpdir >/dev/null
  local dir="$JSON_TMPDIR"
  printf '%s' "$GIT_OUT" > "$dir/diff.raw"
  trim_diff_to_hunks "$dir/diff.raw" "$limit"
  [ "$DIFF_SHOWN" -lt "$DIFF_TOTAL_HUNKS" ] && truncated=true

  DATA=$(obj_from_fields \
    diff "$(cat "$DIFF_KEPT")" \
    truncated "$truncated" \
    hunksShown "$DIFF_SHOWN" \
    hunksTotal "$DIFF_TOTAL_HUNKS" \
    diffBytesTotal "$DIFF_TOTAL_BYTES" \
    diffBytesLimit "$limit" \
    from "$asked" to "$to" path "$path")
}

action_restore_file() {
  local req_file="$1"
  local path commit p
  path=$(jq -r '.args.path // empty' "$req_file")
  commit=$(jq -r '.args.commit // empty' "$req_file")
  valid_rel_path "$path" || { ERROR=$(err_json BAD_REQUEST "Invalid file path." "" ""); return 1; }
  valid_commitish "$commit" || { ERROR=$(err_json BAD_REQUEST "Invalid commit reference." "" ""); return 1; }
  read_protected_paths "$req_file" || return 1
  for p in "${PPATHS[@]}"; do
    case "$path" in
      "$p"|"$p"/*)
        ERROR=$(err_json SAFETY_BLOCKED "Refusing to restore into a protected sparse path ($p)." "" "")
        return 1 ;;
    esac
  done
  if ! git cat-file -e "$commit:$path" 2>/dev/null; then
    ERROR=$(err_json FILE_ABSENT "The file does not exist at that commit." "" ""); return 1
  fi
  if ! run_git restore --source="$commit" --worktree -- "$path"; then
    ERROR=$(err_json GIT_FAILED "git restore failed." "$GIT_OUT" "$GIT_ERR"); return 1
  fi
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields restored "true" restoredPath "$path" restoredFrom "$commit")")
}


# ---- per-file staging actions (source-control view) ---------------------------

# Guard: the bridge must never touch protected sparse paths.
refuse_if_protected() { # $1 path
  local p
  for p in "${PPATHS[@]}"; do
    case "$1" in
      "$p"|"$p"/*)
        ERROR=$(err_json SAFETY_BLOCKED "Refusing to touch a protected sparse path ($p)." "" "")
        return 1 ;;
    esac
  done
  return 0
}

# Only unstage protected paths. Removing an index-only addition must leave any
# working copy available for Obsidian's trash.
action_unstage_protected() {
  local req_file="$1"
  read_protected_paths "$req_file" || return 1
  if [ "${#PPATHS[@]}" -eq 0 ]; then
    ERROR=$(err_json BAD_REQUEST "No protectedPaths provided." "" ""); return 1
  fi
  local paths=() p path ok_path
  mapfile -t paths < <(jq -r '.args.paths[]? // empty' "$req_file")
  if [ "${#paths[@]}" -eq 0 ]; then
    ERROR=$(err_json BAD_REQUEST "No paths provided." "" ""); return 1
  fi
  # Every path is checked BEFORE anything is changed, so a request that is
  # partly illegal changes nothing at all.
  for path in "${paths[@]}"; do
    valid_rel_path "$path" || { ERROR=$(err_json BAD_REQUEST "Invalid file path." "" ""); return 1; }
    ok_path=false
    for p in "${PPATHS[@]}"; do
      case "$path" in "$p"|"$p"/*) ok_path=true; break ;; esac
    done
    if [ "$ok_path" != true ]; then
      ERROR=$(err_json BAD_REQUEST "Not a protected sparse path: $path. This action only clears protected paths out of the index." "" "")
      return 1
    fi
  done
  clear_protected_index "${paths[@]}" || return 1
  collect_status_fields
  protected_unstage_fields
}

# The staged entries under the protected paths, as the index differs from
# HEAD there: additions, deletions, modifications and conflicts. Trees only
# (diff-index --cached reads no blob), so it works offline in a partial clone.
staged_under_protected() { # $@ protected bases -> NUL-free lines
  [ "$#" -gt 0 ] || return 0
  if git rev-parse --verify --quiet HEAD >/dev/null 2>&1; then
    git -c core.quotePath=false diff-index --cached --name-only -z --no-renames HEAD -- "$@" 2>/dev/null | tr '\0' '\n'
  else
    git ls-files --cached -z -- "$@" 2>/dev/null | tr '\0' '\n'
  fi
}

# Restore the index without changing files on disk. Match literal
# NUL-delimited paths to handle glob characters and non-ASCII names.
clear_protected_index() {
  PU_REMOVED=(); PU_RESTORED=(); PU_UNMERGED=()
  local path head_line head_mode head_oid idx_line idx_mode idx_oid have_head
  local -a cacheinfo=() noskip=() skip=()
  have_head=false
  git rev-parse --verify --quiet HEAD >/dev/null 2>&1 && have_head=true
  for path in "$@"; do
    if [ -n "$(git ls-files -u -z -- "$path" 2>/dev/null | tr '\0' '\n' | awk -F'\t' -v p="$path" '$2==p' | head -1)" ]; then
      PU_UNMERGED+=("$path"); continue
    fi
    head_line=""
    if [ "$have_head" = true ]; then
      head_line="$(git ls-tree -z HEAD -- "$path" 2>/dev/null | tr '\0' '\n' | awk -F'\t' -v p="$path" '$2==p' | head -1)"
    fi
    idx_line="$(git ls-files -s -z -- "$path" 2>/dev/null | tr '\0' '\n' | awk -F'\t' -v p="$path" '$2==p' | head -1)"
    if [ -z "$head_line" ]; then
      [ -n "$idx_line" ] && PU_REMOVED+=("$path")
      continue
    fi
    # "<mode> <type> <oid>\t<path>" and "<mode> <oid> <stage>\t<path>"
    head_mode="${head_line%% *}"; head_oid="${head_line#* * }"; head_oid="${head_oid%%	*}"
    if [ -n "$idx_line" ]; then
      idx_mode="${idx_line%% *}"; idx_oid="${idx_line#* }"; idx_oid="${idx_oid%% *}"
      [ "$idx_mode" = "$head_mode" ] && [ "$idx_oid" = "$head_oid" ] && continue
    fi
    PU_RESTORED+=("$path")
    cacheinfo+=(--cacheinfo "$head_mode,$head_oid,$path")
    if [ -e "$path" ] || [ -L "$path" ]; then noskip+=("$path"); else skip+=("$path"); fi
  done
  if [ "${#PU_REMOVED[@]}" -gt 0 ]; then
    if ! run_git update-index --force-remove -- "${PU_REMOVED[@]}"; then
      ERROR=$(err_json GIT_FAILED "git update-index --force-remove failed." "$GIT_OUT" "$GIT_ERR"); return 1
    fi
  fi
  if [ "${#cacheinfo[@]}" -gt 0 ]; then
    if ! run_git update-index --add "${cacheinfo[@]}"; then
      ERROR=$(err_json GIT_FAILED "Putting the committed version back into the index failed." "$GIT_OUT" "$GIT_ERR"); return 1
    fi
    if [ "${#skip[@]}" -gt 0 ]; then
      run_git update-index --skip-worktree -- "${skip[@]}" || true
    fi
  fi
  if [ "${#PU_UNMERGED[@]}" -gt 0 ]; then
    if ! run_git reset -q -- "${PU_UNMERGED[@]}"; then
      ERROR=$(err_json GIT_FAILED "git reset (restore the committed version of a conflicted protected path) failed." "$GIT_OUT" "$GIT_ERR"); return 1
    fi
  fi
  return 0
}

# Merged over DATA after clear_protected_index; the field names predate v18.
protected_unstage_fields() {
  local list ulist rlist n
  list=$(printf '%s\n' ${PU_REMOVED[@]+"${PU_REMOVED[@]}"})
  ulist=$(printf '%s\n' ${PU_UNMERGED[@]+"${PU_UNMERGED[@]}"})
  rlist=$(printf '%s\n' ${PU_RESTORED[@]+"${PU_RESTORED[@]}"})
  n=$(( ${#PU_REMOVED[@]} + ${#PU_RESTORED[@]} ))
  DATA=$(merge_data "$DATA" "$(obj_from_fields \
    unstagedProtected "$list" unstagedProtectedCount "${#PU_REMOVED[@]}" \
    restoredProtected "$rlist" restoredProtectedCount "${#PU_RESTORED[@]}" \
    protectedUnstagedTotal "$n" \
    resolvedProtected "$ulist" resolvedProtectedCount "${#PU_UNMERGED[@]}")")
}

# Stage and unstage apply to the index. Discard reverses the patch on disk. Read
# the patch from a file to avoid the argument size limit.
# Validate the single path in the patch itself and reject protected paths. A
# failed exact match means the diff needs refreshing.
action_apply_patch() {
  local req_file="$1"
  read_protected_paths "$req_file" || return 1

  local target reverse
  target=$(jq -r '.args.target // "index"' "$req_file")
  reverse=$(jq -r '.args.reverse // false' "$req_file")
  case "$target" in
    index|worktree) ;;
    *) ERROR=$(err_json BAD_REQUEST "Invalid target (must be 'index' or 'worktree')." "" ""); return 1 ;;
  esac
  case "$reverse" in
    true|false) ;;
    *) ERROR=$(err_json BAD_REQUEST "Invalid reverse flag." "" ""); return 1 ;;
  esac

  [ -n "$JSON_TMPDIR" ] || json_tmpdir >/dev/null
  local dir="$JSON_TMPDIR"
  local pf="$dir/apply.patch"
  jq -r '.args.patch // ""' "$req_file" > "$pf"
  if [ ! -s "$pf" ]; then
    ERROR=$(err_json BAD_REQUEST "Empty patch." "" ""); return 1
  fi

  # Paths the patch itself declares. /dev/null is the counterpart of a creation
  # or a deletion and names no path.
  local paths
  paths="$(sed -n 's|^--- \(.*\)$|\1|p; s|^+++ \(.*\)$|\1|p' "$pf" \
    | grep -v '^/dev/null$' \
    | sed 's|^[abciwo]/||' \
    | sort -u)"
  local count
  count="$(printf '%s\n' "$paths" | grep -c . || true)"
  if [ "$count" != "1" ]; then
    ERROR=$(err_json BAD_REQUEST "A patch must touch exactly one path; this one names $count." "" "")
    return 1
  fi
  local path="$paths"
  valid_rel_path "$path" || { ERROR=$(err_json BAD_REQUEST "Invalid path in patch: $path" "" ""); return 1; }
  refuse_if_protected "$path" || return 1

  local -a flags=(apply --whitespace=nowarn)
  [ "$target" = "index" ] && flags+=(--cached)
  [ "$reverse" = "true" ] && flags+=(-R)
  if ! run_git "${flags[@]}" -- "$pf"; then
    ERROR=$(err_json GIT_FAILED \
      "git apply failed; the diff this patch came from is probably out of date. Refresh the diff and try again." \
      "$GIT_OUT" "$GIT_ERR")
    return 1
  fi
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields appliedPath "$path" appliedTarget "$target" appliedReverse "$reverse")")
}

# Pathspec excludes for every protected path that lies UNDER $1.
#
# refuse_if_protected only rejects a path that IS protected or sits inside a
# protected directory. A path can also be an ANCESTOR of one: staging the
# folder row "Notes" (or picking "Git: Stage" on a folder) would otherwise
# run `git add -- Notes` and sweep in a protected "Notes/Private/…", which is
# exactly what the sparse gate then blocks at commit time. Per-path actions
# therefore carry the same `:(exclude)` specs that stage-all already uses.
PSPECS=()
protected_excludes_under() { # $1 base path
  PSPECS=()
  local p
  for p in "${PPATHS[@]}"; do
    # "." is the repository root (the group-wide stage button sends it), so
    # every protected path lies under it.
    if [ "$1" = "." ]; then
      PSPECS+=(":(exclude)$p")
      continue
    fi
    case "$p" in
      "$1"/*) PSPECS+=(":(exclude)$p") ;;
    esac
  done
}

action_stage_file() {
  local req_file="$1" path mode
  path=$(jq -r '.args.path // empty' "$req_file")
  mode=$(jq -r '.args.mode // "all"' "$req_file")
  valid_rel_path "$path" || { ERROR=$(err_json BAD_REQUEST "Invalid file path." "" ""); return 1; }
  read_protected_paths "$req_file" || return 1
  refuse_if_protected "$path" || return 1
  protected_excludes_under "$path"
  case "$mode" in
    all)
      # Files and folders alike; on a folder this also picks up untracked files.
      if ! run_git add -- "$path" "${PSPECS[@]}" && ! add_listed "$path" "${PSPECS[@]}"; then
        ERROR=$(err_json GIT_FAILED "git add failed." "$GIT_OUT" "$GIT_ERR"); return 1
      fi
      keep_nested_repos_out || return 1 ;;
    update)
      # Tracked changes only (folder rows in the "Changes" group): untracked
      # files under the folder must NOT be swept in by a tracked-group action.
      if ! run_git add -u -- "$path" "${PSPECS[@]}"; then
        ERROR=$(err_json GIT_FAILED "git add -u failed." "$GIT_OUT" "$GIT_ERR"); return 1
      fi ;;
    *)
      ERROR=$(err_json BAD_REQUEST "Invalid stage mode (must be 'all' or 'update')." "" ""); return 1 ;;
  esac
  collect_status_fields
}

action_unstage_file() {
  local req_file="$1" path
  path=$(jq -r '.args.path // empty' "$req_file")
  valid_rel_path "$path" || { ERROR=$(err_json BAD_REQUEST "Invalid file path." "" ""); return 1; }
  read_protected_paths "$req_file" || return 1
  # Unstaging a protected path is allowed (v18): it only puts HEAD's entry
  # back into the index, which is the safe direction (clear_protected_index).
  local p inside="" under=() staged=()
  for p in "${PPATHS[@]}"; do
    case "$path" in "$p"|"$p"/*) inside="$p" ;; esac
    case "$p" in "$path"/*) under+=("$p") ;; esac
    [ "$path" = "." ] && under+=("$p")
  done
  if [ -n "$inside" ]; then
    mapfile -t staged < <(staged_under_protected "$path")
    clear_protected_index ${staged[@]+"${staged[@]}"} || return 1
    collect_status_fields
    protected_unstage_fields
    return 0
  fi
  protected_excludes_under "$path"
  # Works for both tracked and newly added files.
  if ! run_git restore --staged -- "$path" "${PSPECS[@]}"; then
    if ! run_git rm --cached -q -- "$path" "${PSPECS[@]}"; then
      ERROR=$(err_json GIT_FAILED "git restore --staged failed." "$GIT_OUT" "$GIT_ERR"); return 1
    fi
  fi
  PU_REMOVED=(); PU_RESTORED=(); PU_UNMERGED=()
  if [ "${#under[@]}" -gt 0 ]; then
    mapfile -t staged < <(staged_under_protected "${under[@]}")
    clear_protected_index ${staged[@]+"${staged[@]}"} || return 1
  fi
  collect_status_fields
  protected_unstage_fields
}

action_stage_all() {
  local req_file="$1"
  read_protected_paths "$req_file" || return 1
  safety_gate || return 1
  if ! stage_all_except_protected; then
    ERROR=$(err_json GIT_FAILED "git add failed." "$GIT_OUT" "$GIT_ERR"); return 1
  fi
  safety_gate || return 1
  collect_status_fields
}

# Repository-wide discard of UNSTAGED work (the "Changes" group as a whole):
# tracked files go back to what is staged (or to HEAD when nothing is staged).
# Untracked files are deliberately left alone: deleting them would be a
# `git clean`, which the user did not ask for and cannot undo from here.
action_discard_all() {
  local req_file="$1"
  read_protected_paths "$req_file" || return 1
  local -a specs=(".")
  local p
  for p in "${PPATHS[@]}"; do specs+=(":(exclude)$p"); done
  if ! run_git restore --worktree -- "${specs[@]}"; then
    ERROR=$(err_json GIT_FAILED "git restore --worktree failed." "$GIT_OUT" "$GIT_ERR"); return 1
  fi
  collect_status_fields
}

# Everything back to HEAD: index AND worktree, the effect of `git reset --hard`
# expressed as a pathspec restore so protected paths can be excluded (a real
# --hard takes no pathspec and would wipe them too). Untracked files survive.
action_reset_all() {
  local req_file="$1"
  read_protected_paths "$req_file" || return 1
  local -a specs=(".")
  local p
  for p in "${PPATHS[@]}"; do specs+=(":(exclude)$p"); done
  if ! run_git restore --staged --worktree -- "${specs[@]}"; then
    # No commit yet: restore has no source, so drop the index instead.
    if ! run_git reset -q -- "${specs[@]}"; then
      ERROR=$(err_json GIT_FAILED "Reset failed." "$GIT_OUT" "$GIT_ERR"); return 1
    fi
  fi
  collect_status_fields
}

action_unstage_all() {
  local req_file="$1"
  read_protected_paths "$req_file" || return 1
  local -a specs=(".")
  local p
  for p in "${PPATHS[@]}"; do specs+=(":(exclude)$p"); done
  # The protected paths first (v18): index-only plumbing that reads no blob, so
  # it still runs when the rest below needs the network in a partial clone.
  local staged=()
  PU_REMOVED=(); PU_RESTORED=(); PU_UNMERGED=()
  if [ "${#PPATHS[@]}" -gt 0 ]; then
    mapfile -t staged < <(staged_under_protected "${PPATHS[@]}")
    clear_protected_index ${staged[@]+"${staged[@]}"} || return 1
  fi
  if ! run_git restore --staged -- "${specs[@]}"; then
    # Repos without any commit yet cannot use restore --staged.
    if ! run_git reset -q -- "${specs[@]}"; then
      ERROR=$(err_json GIT_FAILED "Unstaging failed." "$GIT_OUT" "$GIT_ERR"); return 1
    fi
  fi
  collect_status_fields
  protected_unstage_fields
}

action_discard_file() {
  local req_file="$1" path tracked
  path=$(jq -r '.args.path // empty' "$req_file")
  valid_rel_path "$path" || { ERROR=$(err_json BAD_REQUEST "Invalid file path." "" ""); return 1; }
  read_protected_paths "$req_file" || return 1
  refuse_if_protected "$path" || return 1
  protected_excludes_under "$path"
  # "Tracked" must be decided with the protected paths already excluded: a
  # folder whose only tracked content is a protected (sparse-hidden)
  # subdirectory has nothing for `git restore` to act on, and asking anyway
  # fails with "did not match any file(s)".
  if [ -n "$(git ls-files -- "$path" "${PSPECS[@]}" 2>/dev/null)" ]; then
    tracked=true
  else
    tracked=false
  fi
  if [ "$tracked" = true ]; then
    if ! run_git restore --staged --worktree -- "$path" "${PSPECS[@]}"; then
      ERROR=$(err_json GIT_FAILED "git restore failed." "$GIT_OUT" "$GIT_ERR"); return 1
    fi
  elif [ -d "$NGB_REPO_DIR/$path" ]; then
    # An untracked DIRECTORY (folder row): delete the files git reports as
    # untracked inside it, honouring the same protected-path excludes, and
    # never a blind `rm -rf` of the directory.
    local f
    while IFS= read -r -d '' f; do
      rm -f -- "$NGB_REPO_DIR/$f" || {
        ERROR=$(err_json GIT_FAILED "Could not delete untracked file." "" ""); return 1; }
    done < <(git ls-files --others --exclude-standard -z -- "$path" "${PSPECS[@]}" 2>/dev/null)
  else
    # Untracked: delete the file itself (explicitly confirmed in the UI).
    rm -f -- "$NGB_REPO_DIR/$path" || {
      ERROR=$(err_json GIT_FAILED "Could not delete untracked file." "" ""); return 1; }
  fi
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields discarded "$path" wasTracked "$tracked")")
}

# ---- sparse / exclude management ----------------------------------------------
# The bridge edits CONFIG (sparse patterns, .git/info/exclude), never history.
# Only non-cone (pattern) sparse mode is supported for exclusions: cone mode
# cannot express "hide this directory" as a pattern.

# Terminate the last line before appending or two rules can become one.
ensure_trailing_newline() { # $1 file
  [ -s "$1" ] || return 0
  local last
  last="$(tail -c 1 "$1" | od -An -tx1 | tr -d ' \n')"
  [ "$last" = "0a" ] || printf '\n' >> "$1"
}

refuse_cone_sparse() {
  if [ "$(git config --get core.sparseCheckoutCone 2>/dev/null || true)" = "true" ]; then
    ERROR=$(err_json GIT_FAILED "This repository uses cone-mode sparse checkout; per-path exclusions need pattern (non-cone) mode." "" "")
    return 1
  fi
  return 0
}

require_noncone_sparse() {
  if [ "$(git config --get core.sparseCheckout 2>/dev/null || true)" != "true" ]; then
    ERROR=$(err_json GIT_FAILED "Sparse checkout is not enabled in this repository, so there is no exclusion to remove." "" "")
    return 1
  fi
  refuse_cone_sparse || return 1
  return 0
}

# Verify the sparse file after writing. Require the include-all base, reject the
# top-level-only default and check that cone mode is off. Restore the prior
# configuration on failure.
sparse_write_verified() { # $1 = pattern file to apply; sets ERROR on failure
  local sfile saved="" was_enabled was_cone
  was_enabled="$(git config --get core.sparseCheckout 2>/dev/null || true)"
  was_cone="$(git config --get core.sparseCheckoutCone 2>/dev/null || true)"
  sfile="$(git rev-parse --git-path info/sparse-checkout)"
  case "$sfile" in /*) : ;; *) sfile="$NGB_REPO_DIR/$sfile" ;; esac
  [ -f "$sfile" ] && saved="$(cat "$sfile")"
  if ! run_git sparse-checkout set --no-cone --stdin < "$1"; then
    ERROR=$(err_json GIT_FAILED "git sparse-checkout set failed." "$GIT_OUT" "$GIT_ERR")
    return 1
  fi
  local written cone_now
  written="$(cat "$sfile" 2>/dev/null || true)"
  cone_now="$(git config --get core.sparseCheckoutCone 2>/dev/null || true)"
  # Reject !/* because it can cancel the root include and hide the entire tree.
  if printf '%s\n' "$written" | grep -qx '/\*' &&
     ! printf '%s\n' "$written" | grep -qxF '!/*/' &&
     ! printf '%s\n' "$written" | grep -qxF '!/*' &&
     [ "$cone_now" != "true" ]; then
    return 0
  fi
  progress_note "sparse: git wrote an unexpected pattern set; restoring the previous state"
  if [ "$was_enabled" = "true" ]; then
    printf '%s' "$saved" > "$sfile"
    ensure_trailing_newline "$sfile"
    if [ -n "$was_cone" ]; then git config core.sparseCheckoutCone "$was_cone" 2>/dev/null || true
    else git config --unset core.sparseCheckoutCone 2>/dev/null || true; fi
    run_git sparse-checkout reapply || true
  else
    run_git sparse-checkout disable || true
    rm -f "$sfile" 2>/dev/null || true
  fi
  ERROR=$(err_json GIT_FAILED "git sparse-checkout wrote a pattern set that would hide the wrong files; the previous state was restored and nothing changed. It wrote what is listed below." "$written" "")
  return 1
}

# `!/path` (no trailing slash) matches the path whether it is a file or a
# directory; trailing-slash variants are still recognized when REMOVING.
action_sparse_exclude_add() {
  local req_file="$1" path
  path=$(jq -r '.args.path // empty' "$req_file")
  valid_rel_path "$path" || { ERROR=$(err_json BAD_REQUEST "Invalid file path." "" ""); return 1; }
  # Cone mode is still refused; sparse being DISABLED is not. A re-clone
  # brings a fresh .git and the sparse configuration dies with the old one,
  # so the runner must be able to restore it. When
  # sparse is off, the pattern list is seeded with git's own
  # include-everything base, so the first exclusion can never read as "hide
  # everything".
  refuse_cone_sparse || return 1
  # Reject exclusions that would hide staged changes from the panel while
  # leaving them in the index.
  run_git diff --cached --name-only -- "$path" || true
  if [ -n "$GIT_OUT" ]; then
    ERROR=$(err_json GIT_FAILED "Cannot hide '$path': staged changes exist under it, and hiding it would strand them in the index. Commit or unstage the paths listed below first." "$GIT_OUT" "")
    return 1
  fi
  local tmpf; tmpf="$(mktemp)"
  if [ "$(git config --get core.sparseCheckout 2>/dev/null || true)" = "true" ]; then
    git sparse-checkout list > "$tmpf" 2>/dev/null || true
    ensure_trailing_newline "$tmpf"
  else
    progress_note "sparse: enabling non-cone sparse checkout (include everything, then exclude the path)"
    printf '/*\n' > "$tmpf"
  fi
  if ! grep -qxF -e "!/$path" -e "!/$path/" -e "!$path" -e "!$path/" "$tmpf"; then
    printf '!/%s\n' "$path" >> "$tmpf"
    if ! sparse_write_verified "$tmpf"; then
      rm -f "$tmpf"
      return 1
    fi
  fi
  rm -f "$tmpf"
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields sparseExcluded "$path")")
}

# Keep only the path to the vault in the sparse checkout. This applies only to a
# repository above the vault.
hide_outside_untracked() { # -> HIDE_EXCLUDED (newline list); excludes untracked top-level entries outside the vault
  HIDE_EXCLUDED=""
  local keep="${NGB_VAULT_IN_REPO%%/*}" name xf line
  xf="$(exclude_file_path)"
  case "$xf" in /*) : ;; *) xf="$NGB_REPO_DIR/$xf" ;; esac
  mkdir -p "$(dirname "$xf")" 2>/dev/null || return 0
  # `ls -1A`, not a glob: nullglob is on, and a name is a name.
  while IFS= read -r name; do
    [ -n "$name" ] || continue
    [ "$name" = ".git" ] && continue
    [ "$name" = "$keep" ] && continue
    valid_rel_path "$name" || continue
    # Anything tracked here is sparse's business, not exclude's.
    [ -n "$(git ls-files -z -- ":(literal)$name" 2>/dev/null | head -c 1)" ] && continue
    if [ -d "$NGB_REPO_DIR/$name" ]; then line="/$name/"; else line="/$name"; fi
    grep -qxF "$line" "$xf" 2>/dev/null && continue
    ensure_trailing_newline "$xf"
    printf '%s\n' "$line" >> "$xf"
    HIDE_EXCLUDED="$HIDE_EXCLUDED$name
"
  done < <(ls -1A "$NGB_REPO_DIR" 2>/dev/null)
}

action_hide_outside_vault() {
  refuse_cone_sparse || return 1
  compute_root_offset
  if [ -z "$NGB_VAULT_IN_REPO" ]; then
    ERROR=$(err_json BAD_REQUEST "The vault is not a folder inside this repository, so there is nothing outside it to hide." "" "")
    return 1
  fi
  local keep="${NGB_VAULT_IN_REPO%%/*}" d hidden="" staged_under=""
  local tmpf; tmpf="$(mktemp)"
  if [ "$(git config --get core.sparseCheckout 2>/dev/null || true)" = "true" ]; then
    git sparse-checkout list > "$tmpf" 2>/dev/null || true
    ensure_trailing_newline "$tmpf"
  else
    printf '/*\n' > "$tmpf"
  fi
  # Top-level directories from HEAD (the committed tree), NUL-separated so a
  # name with a newline or a quote cannot split into two patterns. An unborn
  # repository has no HEAD and nothing tracked to hide; only the exclude half
  # applies then.
  while IFS= read -r -d '' d; do
    [ -n "$d" ] || continue
    [ "$d" = "$keep" ] && continue
    valid_rel_path "$d" || continue
    # The same guard as a single exclusion: staged content under the
    # directory would be stranded in the index.
    run_git diff --cached --name-only -- "$d" || true
    if [ -n "$GIT_OUT" ]; then staged_under="$staged_under$d
"; continue; fi
    # Reported only when newly hidden: a second call finds nothing to do and
    # says so, rather than claiming to have hidden what already was.
    if ! grep -qxF -e "!/$d" -e "!/$d/" -e "!$d" -e "!$d/" "$tmpf"; then
      printf '!/%s\n' "$d" >> "$tmpf"
      hidden="$hidden$d
"
    fi
  done < <(git ls-tree -d -z --name-only HEAD 2>/dev/null || true)
  if [ -n "$staged_under" ]; then
    rm -f "$tmpf"
    ERROR=$(err_json GIT_FAILED "Cannot hide the folders outside the vault: staged changes exist under the ones listed below, and hiding them would strand those changes in the index. Commit or unstage them first." "$staged_under" "")
    return 1
  fi
  if [ -n "$hidden" ]; then
    progress_note "sparse: hiding the tracked folders outside the vault"
    if ! sparse_write_verified "$tmpf"; then
      rm -f "$tmpf"
      return 1
    fi
  fi
  rm -f "$tmpf"
  hide_outside_untracked
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields hiddenOutside "$hidden" excludedOutside "$HIDE_EXCLUDED" vaultTopFolder "$keep" excludeList "$(cat "$(exclude_file_path)" 2>/dev/null || true)")")
}

action_sparse_exclude_remove() {
  local req_file="$1" path
  path=$(jq -r '.args.path // empty' "$req_file")
  valid_rel_path "$path" || { ERROR=$(err_json BAD_REQUEST "Invalid file path." "" ""); return 1; }
  require_noncone_sparse || return 1
  local tmpf; tmpf="$(mktemp)"
  git sparse-checkout list > "$tmpf" 2>/dev/null || true
  grep -vxF -e "!/$path" -e "!/$path/" -e "!$path" -e "!$path/" "$tmpf" > "$tmpf.new" || true
  if ! cmp -s "$tmpf" "$tmpf.new"; then
    if ! sparse_write_verified "$tmpf.new"; then
      rm -f "$tmpf" "$tmpf.new"
      return 1
    fi
  fi
  rm -f "$tmpf" "$tmpf.new"
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields sparseUnexcluded "$path")")
}

# Repair only sparse definitions the plugin understands. Preserve exclusions, reject
# cone mode and custom include lists, and back up the original definition before
# rewriting it.
action_repair_sparse_definition() {
  refuse_cone_sparse || return 1
  if [ "$(git config --get core.sparseCheckout 2>/dev/null || true)" != "true" ]; then
    DATA=$(obj_from_fields sparseRepaired "false" sparseNote "Sparse checkout is disabled; there is no definition to repair.")
    return 0
  fi
  local current foreign
  current="$(git sparse-checkout list 2>/dev/null || true)"
  foreign="$(printf '%s\n' "$current" | grep -v '^!' | grep -vx '/\*' | grep -v '^$' || true)"
  if [ -z "$foreign" ]; then
    foreign="$(printf '%s\n' "$current" | grep -xF '!/*' || true)"
  fi
  if [ -n "$foreign" ]; then
    ERROR=$(err_json GIT_FAILED "The sparse definition contains patterns this plugin did not write (a hand-made include list, for example). Rebuilding it would destroy them, so nothing was changed. The current definition is listed below; edit .git/info/sparse-checkout in Termux if it is wrong." "$current" "")
    return 1
  fi
  local sfile
  sfile="$(git rev-parse --git-path info/sparse-checkout)"
  case "$sfile" in /*) : ;; *) sfile="$NGB_REPO_DIR/$sfile" ;; esac
  [ -f "$sfile" ] && cp "$sfile" "$sfile.ngb-prev" 2>/dev/null
  local tmpf; tmpf="$(mktemp)"
  printf '/*\n' > "$tmpf"
  printf '%s\n' "$current" | grep '^!' | grep -vxF '!/*/' >> "$tmpf" || true
  progress_note "sparse: re-seeding the include-everything base and reapplying the exclusions"
  if ! sparse_write_verified "$tmpf"; then
    rm -f "$tmpf"
    return 1
  fi
  rm -f "$tmpf"
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields sparseRepaired "true" sparseBackup "$sfile.ngb-prev")")
}

# Require a local identity before unsetting the global one. This affects every
# repository on the device.
action_identity_drop_global() {
  if [ "$(git config --local --name-only --get-regexp '^user\.(name|email)$' 2>/dev/null | sort -u | wc -l)" -ne 2 ]; then
    ERROR=$(err_json GIT_FAILED "This repository has no local identity, so the global one is what lets commits happen. Set the local identity first; then the global one can be removed." "" "")
    return 1
  fi
  git config --global --unset-all user.name 2>/dev/null || true
  git config --global --unset-all user.email 2>/dev/null || true
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields identityDroppedGlobal "true")")
}

# Git combines helpers across scopes. Reset the list locally before adding the
# profile's helper.
action_cred_helper_local_reset() {
  local creds_file; creds_file="$(ensure_profile_creds_file)"
  git config --local --unset-all credential.helper 2>/dev/null || true
  if ! git config --local --add credential.helper '' ||
     ! git config --local --add credential.helper "store --file=$creds_file"; then
    ERROR=$(err_json GIT_FAILED "Could not write the local credential configuration." "" "")
    return 1
  fi
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields credHelperReset "true")")
}

exclude_file_path() { git rev-parse --git-path info/exclude; }

# Edit the repository root even when the vault is nested. Separate appended
# rules with a newline so an existing pattern cannot absorb the new one.
gitignore_file_path() { printf '%s/.gitignore' "$NGB_REPO_DIR"; }

emit_gitignore_list() {
  local gf; gf="$(gitignore_file_path)"
  DATA=$(obj_from_fields gitignoreList "$(cat "$gf" 2>/dev/null || true)")
}

emit_gitignore_with_status() {
  local gf; gf="$(gitignore_file_path)"
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields gitignoreList "$(cat "$gf" 2>/dev/null || true)")")
}

# Accept ignore patterns, including negation and trailing slashes. Reject
# control characters so each request adds one rule.
valid_gitignore_pattern() { # $1
  case "$1" in
    ""|*$'\n'*|*$'\r'*) return 1 ;;
  esac
  [ "${#1}" -le 512 ] || return 1
  printf '%s' "$1" | LC_ALL=C grep -q '[^[:print:]]' && return 1
  return 0
}

action_gitignore_list() { emit_gitignore_list; }

# Ignore rules do not affect tracked files. Count only paths a commit could
# include.
action_check_ignore() {
  local req_file="$1" rc=0
  [ -n "$JSON_TMPDIR" ] || json_tmpdir >/dev/null
  local lines="$JSON_TMPDIR/check-ignore.txt" list="$JSON_TMPDIR/check-ignore.z" found="$JSON_TMPDIR/check-ignore.out"
  # One path a line, then NUL-separated for git. A path that holds a line
  # break, starts at the root or climbs out with ".." is not asked about.
  if ! jq -r '(.args.paths // []) | if type == "array" then .[] else empty end
      | select(type == "string" and length > 0 and (test("\n|^/|(^|/)\\.\\.(/|$)") | not))' "$req_file" > "$lines"; then
    ERROR=$(err_json BAD_REQUEST "Invalid list of paths." "" ""); return 1
  fi
  if [ ! -s "$lines" ]; then
    DATA=$(obj_from_fields ignoredPaths ""); return 0
  fi
  tr '\n' '\0' < "$lines" > "$list"
  # 0 = some are ignored, 1 = none is; anything else is a failure.
  git -c core.quotePath=false check-ignore -z --stdin < "$list" > "$found" 2>/dev/null || rc=$?
  if [ "$rc" -gt 1 ]; then
    ERROR=$(err_json GIT_FAILED "git check-ignore failed." "" ""); return 1
  fi
  DATA=$(obj_from_fields ignoredPaths "$(tr '\0' '\n' < "$found")")
}

action_gitignore_add() {
  local req_file="$1" pattern gf
  pattern=$(jq -r '.args.pattern // empty' "$req_file")
  valid_gitignore_pattern "$pattern" || {
    ERROR=$(err_json BAD_REQUEST "Invalid .gitignore pattern." "" ""); return 1; }
  gf="$(gitignore_file_path)"
  if grep -qxF "$pattern" "$gf" 2>/dev/null; then
    emit_gitignore_with_status
    return 0
  fi
  ensure_trailing_newline "$gf"
  printf '%s\n' "$pattern" >> "$gf" || {
    ERROR=$(err_json GIT_FAILED "Could not write .gitignore." "" ""); return 1; }
  emit_gitignore_with_status
}

action_gitignore_remove() {
  local req_file="$1" pattern gf
  pattern=$(jq -r '.args.pattern // empty' "$req_file")
  valid_gitignore_pattern "$pattern" || {
    ERROR=$(err_json BAD_REQUEST "Invalid .gitignore pattern." "" ""); return 1; }
  gf="$(gitignore_file_path)"
  if [ -f "$gf" ]; then
    grep -vxF -e "$pattern" "$gf" > "$gf.ngb-tmp" || true
    mv "$gf.ngb-tmp" "$gf" || {
      ERROR=$(err_json GIT_FAILED "Could not write .gitignore." "" ""); return 1; }
  fi
  emit_gitignore_with_status
}

emit_exclude_list() { # DATA <- current exclude file content
  local xf; xf="$(exclude_file_path)"
  DATA=$(obj_from_fields excludeList "$(cat "$xf" 2>/dev/null || true)")
}

# For the two actions that CHANGE the exclude file: the updated list plus
# fresh status fields, so the plugin needs no follow-up status round trip
# (v16; protocol.md's original claim about mutating actions is true again).
emit_exclude_with_status() {
  local xf; xf="$(exclude_file_path)"
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields excludeList "$(cat "$xf" 2>/dev/null || true)")")
}

action_exclude_list() { emit_exclude_list; }

action_exclude_add() {
  local req_file="$1" path xf
  path=$(jq -r '.args.path // empty' "$req_file")
  valid_rel_path "$path" || { ERROR=$(err_json BAD_REQUEST "Invalid file path." "" ""); return 1; }
  xf="$(exclude_file_path)"
  mkdir -p "$(dirname "$xf")"
  ensure_trailing_newline "$xf"
  grep -qxF "/$path" "$xf" 2>/dev/null || printf '/%s\n' "$path" >> "$xf"
  emit_exclude_with_status
}

action_exclude_remove() {
  local req_file="$1" path xf
  path=$(jq -r '.args.path // empty' "$req_file")
  valid_rel_path "$path" || { ERROR=$(err_json BAD_REQUEST "Invalid file path." "" ""); return 1; }
  xf="$(exclude_file_path)"
  if [ -f "$xf" ]; then
    grep -vxF -e "/$path" -e "$path" -e "/$path/" -e "$path/" "$xf" > "$xf.tmp" || true
    mv "$xf.tmp" "$xf"
  fi
  emit_exclude_with_status
}

# Commit submodule changes first and push them before the parent publishes the
# updated gitlinks.

# The paths of `.gitmodules`, one per line; empty without the file.
submodule_paths() {
  [ -f .gitmodules ] || return 0
  git config -f .gitmodules --get-regexp '^submodule\..*\.path$' 2>/dev/null | sed 's/^[^ ]* //'
}

is_submodule_path() { # $1 path
  [ -n "$1" ] && submodule_paths | grep -qxF -- "$1"
}

# The branch a submodule's commits go to: the one it is on, else the branch
# `.gitmodules` names for it, else its remote's default branch.
submodule_branch() { # $1 path
  local b name
  b="$(git -C "$1" symbolic-ref --short -q HEAD 2>/dev/null || true)"
  if [ -z "$b" ]; then
    name="$(git config -f .gitmodules --get-regexp '^submodule\..*\.path$' 2>/dev/null | awk -v p="$1" '$2==p {print $1}' | sed 's/^submodule\.//; s/\.path$//' | head -n1)"
    [ -n "$name" ] && b="$(git config -f .gitmodules --get "submodule.$name.branch" 2>/dev/null || true)"
  fi
  if [ -z "$b" ]; then
    b="$(git -C "$1" symbolic-ref --short -q refs/remotes/origin/HEAD 2>/dev/null || true)"
    b="${b#origin/}"
  fi
  printf '%s' "$b"
}

# Reattach a detached submodule only if its recorded commit matches the remote
# branch tip.
attach_submodule_branch() { # $1 path
  local p="$1" b head tip
  git -C "$p" symbolic-ref -q HEAD >/dev/null 2>&1 && return 0
  b="$(submodule_branch "$p")"
  [ -n "$b" ] || return 0
  head="$(git -C "$p" rev-parse -q --verify HEAD 2>/dev/null || true)"
  tip="$(git -C "$p" rev-parse -q --verify "refs/remotes/origin/$b" 2>/dev/null || true)"
  [ -n "$head" ] && [ "$head" = "$tip" ] || return 0
  if git -C "$p" rev-parse -q --verify "refs/heads/$b" >/dev/null 2>&1; then
    [ "$(git -C "$p" rev-parse "refs/heads/$b")" = "$head" ] && git -C "$p" switch -q "$b" >/dev/null 2>&1
  else
    git -C "$p" switch -q -c "$b" --track "origin/$b" >/dev/null 2>&1
  fi
  return 0
}

action_submodule_add() {
  local req_file="$1" url path branch
  url=$(jq -r '.args.url // empty' "$req_file")
  path=$(jq -r '.args.path // empty' "$req_file")
  branch=$(jq -r '.args.branch // empty' "$req_file")
  valid_remote_url "$url" || { ERROR=$(err_json BAD_REQUEST "Invalid or unsupported remote URL." "" ""); return 1; }
  valid_rel_path "$path" || { ERROR=$(err_json BAD_REQUEST "Invalid folder for the submodule." "" ""); return 1; }
  if [ -n "$branch" ] && ! valid_branch_name "$branch"; then
    ERROR=$(err_json BAD_REQUEST "Invalid branch name." "" ""); return 1
  fi
  if [ -e "$path" ] && [ -n "$(ls -A "$path" 2>/dev/null)" ]; then
    ERROR=$(err_json BAD_REQUEST "The folder $path already exists and is not empty; a submodule needs an empty or new folder." "" ""); return 1
  fi
  local -a args=(submodule add)
  [ -n "$branch" ] && args+=(-b "$branch")
  # A local repository typed by the user is allowed; git refuses file:// for
  # submodules unless told (CVE-2022-39253 is about a .gitmodules someone ELSE
  # wrote, which `update` below never overrides).
  local -a pre=()
  case "$url" in file:///*) pre=(-c protocol.file.allow=always) ;; esac
  args+=(-- "$url" "$path")
  if ! run_git_net ${pre[@]+"${pre[@]}"} "${args[@]}"; then
    ERROR=$(err_json GIT_FAILED "git submodule add failed." "$GIT_OUT" "$(printf '%s' "$GIT_ERR" | redact_url)"); return 1
  fi
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields submoduleAdded "$path")")
}

action_submodule_update() {
  local req_file="$1" path
  path=$(jq -r '.args.path // empty' "$req_file")
  local -a only=()
  if [ -n "$path" ]; then
    is_submodule_path "$path" || { ERROR=$(err_json BAD_REQUEST "$path is not a submodule of this repository." "" ""); return 1; }
    only=(-- "$path")
  fi
  [ -f .gitmodules ] || { ERROR=$(err_json BAD_REQUEST "This repository has no submodules." "" ""); return 1; }
  if ! run_git_net submodule update --init --recursive ${only[@]+"${only[@]}"}; then
    ERROR=$(err_json GIT_FAILED "git submodule update failed." "$GIT_OUT" "$(printf '%s' "$GIT_ERR" | redact_url)"); return 1
  fi
  local p
  while IFS= read -r p; do
    [ -n "$p" ] || continue
    [ -z "$path" ] || [ "$p" = "$path" ] || continue
    attach_submodule_branch "$p"
  done < <(submodule_paths)
  collect_status_fields
}

# Commit in the submodule before staging its pointer. Keep the identity out of
# logs and results.
action_submodule_commit() {
  local req_file="$1" path msg
  path=$(jq -r '.args.path // empty' "$req_file")
  msg=$(jq -r '.args.message // empty' "$req_file")
  is_submodule_path "$path" || { ERROR=$(err_json BAD_REQUEST "$path is not a submodule of this repository." "" ""); return 1; }
  [ -n "$msg" ] || { ERROR=$(err_json BAD_REQUEST "Commit message is empty." "" ""); return 1; }
  [ "${#msg}" -le 1000 ] || { ERROR=$(err_json BAD_REQUEST "Commit message is longer than 1000 characters." "" ""); return 1; }
  [ -e "$path/.git" ] || { ERROR=$(err_json BAD_REQUEST "The submodule $path is not checked out here yet; update it first." "" ""); return 1; }
  commit_in_submodule "$path" "$msg" || return 1
  if ! run_git add -- "$path"; then
    ERROR=$(err_json GIT_FAILED "Staging the submodule's new link failed." "$GIT_OUT" "$GIT_ERR"); return 1
  fi
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields submoduleCommitted "$SUBMODULE_COMMITTED" submoduleHead "$SUBMODULE_HEAD")")
}

# Record the new submodule HEAD. Pass the identity through the environment and
# keep it out of logs and results.
SUBMODULE_COMMITTED=false
SUBMODULE_HEAD=""
commit_in_submodule() { # $1 path, $2 message
  local path="$1" msg="$2"
  SUBMODULE_COMMITTED=false; SUBMODULE_HEAD=""
  if ! run_git -C "$path" add -A; then
    ERROR=$(err_json GIT_FAILED "git add inside the submodule $path failed." "$GIT_OUT" "$GIT_ERR"); return 1
  fi
  git -C "$path" diff --cached --quiet 2>/dev/null && return 0
  local name email n=${GIT_CONFIG_COUNT:-0} errf="${JSON_TMPDIR:-/tmp}/ngb-subcommit.$$.err"
  name="$(git config --get user.name 2>/dev/null || true)"
  email="$(git config --get user.email 2>/dev/null || true)"
  if [ -n "$name" ] && [ -n "$email" ]; then
    if ! env GIT_CONFIG_COUNT=$((n + 2)) "GIT_CONFIG_KEY_$n=user.name" "GIT_CONFIG_VALUE_$n=$name" \
        "GIT_CONFIG_KEY_$((n + 1))=user.email" "GIT_CONFIG_VALUE_$((n + 1))=$email" \
        git -c core.quotePath=false -C "$path" commit -q -m "$msg" > /dev/null 2> "$errf"; then
      ERROR=$(err_json GIT_FAILED "git commit inside the submodule $path failed." "" "$(cat "$errf" 2>/dev/null)")
      rm -f "$errf"; return 1
    fi
    rm -f "$errf"
  elif ! run_git -C "$path" commit -q -m "$msg"; then
    ERROR=$(err_json GIT_FAILED "git commit inside the submodule $path failed (is a git identity set for this repository?)." "$GIT_OUT" "$GIT_ERR"); return 1
  fi
  SUBMODULE_COMMITTED=true
  SUBMODULE_HEAD="$(git -C "$path" rev-parse HEAD 2>/dev/null || true)"
}

# Commit edits inside each submodule before staging its new HEAD in the parent.
SUBMODULES_COMMITTED=""
commit_inside_submodules() { # $1 message
  SUBMODULES_COMMITTED=""
  [ -f .gitmodules ] || return 0
  local p
  while IFS= read -r p; do
    [ -n "$p" ] && [ -e "$p/.git" ] || continue
    [ -n "$(git -C "$p" status --porcelain 2>/dev/null | head -n 1)" ] || continue
    commit_in_submodule "$p" "$1" || return 1
    [ "$SUBMODULE_COMMITTED" = true ] && SUBMODULES_COMMITTED="${SUBMODULES_COMMITTED:+$SUBMODULES_COMMITTED$'\n'}$p"
  done < <(submodule_paths)
  return 0
}

# Push unpublished submodule commits before publishing a parent that refers to
# them.
SUBMODULES_PUSHED=""
push_submodule_commits() {
  SUBMODULES_PUSHED=""
  [ -f .gitmodules ] || return 0
  local p b
  while IFS= read -r p; do
    [ -n "$p" ] && [ -e "$p/.git" ] || continue
    [ -n "$(git -C "$p" rev-list -n1 HEAD --not --remotes 2>/dev/null)" ] || continue
    b="$(submodule_branch "$p")"
    if [ -z "$b" ]; then
      ERROR=$(err_json GIT_FAILED "The submodule $p has commits its remote does not have, and no branch to push them to; this repository was not pushed." "" ""); return 1
    fi
    if ! run_git_net -C "$p" push origin "HEAD:refs/heads/$b"; then
      ERROR=$(err_json GIT_FAILED "Pushing the submodule $p failed, so this repository was not pushed: its link would name a commit nobody else can fetch." "$GIT_OUT" "$(printf '%s' "$GIT_ERR" | redact_url)"); return 1
    fi
    SUBMODULES_PUSHED="${SUBMODULES_PUSHED:+$SUBMODULES_PUSHED$'\n'}$p"
  done < <(submodule_paths)
  return 0
}

# ---- untrack and storage maintenance (v14) -------------------------------------
# The object database only ever grows: every refetch ADDS a full pack (the
# recovery path copies packs in and deliberately never removes anything), and an
# interrupted download leaves a multi-gigabyte tmp_pack_* file that nothing
# collects. On a real device that reached 20 GB over a ~4 GB history. The
# cleanup is scan / prune / repack, sequenced by the plugin like the repair:
# short steps lose a step to an Android kill, not the whole job, and the
# decisions live in TypeScript. `git gc` was rejected as the one-shot answer
# because it also expires reflogs, and the reflog is the safety net this
# plugin's own verdicts rely on staying conservative.

# Stop tracking ONE file, keeping it on disk. `git rm --cached` semantics via
# `update-index --force-remove`, which needs no `--sparse` on any git version
# (the same reason unstage-protected uses it). The index gets a staged deletion
# for the user to commit; the worktree copy is untouched and becomes untracked,
# which is the state an ignore rule can finally act on. Protected paths are
# refused: dropping the index entry of a path that IS in HEAD stages a deletion
# of content the safety gate exists to keep untouchable.
action_untrack_file() {
  local req_file="$1" path
  path=$(jq -r '.args.path // empty' "$req_file")
  valid_rel_path "$path" || { ERROR=$(err_json BAD_REQUEST "Invalid file path." "" ""); return 1; }
  read_protected_paths "$req_file" || return 1
  refuse_if_protected "$path" || return 1
  # Match the exact NUL-delimited index entry. A pathspec could untrack other
  # files.
  local hit=false f
  while IFS= read -r -d '' f; do
    [ "$f" = "$path" ] && hit=true
  done < <(git ls-files -z -- "$path" 2>/dev/null || true)
  if [ "$hit" != true ]; then
    ERROR=$(err_json BAD_REQUEST "Not a tracked file: $path" "" ""); return 1
  fi
  if ! run_git update-index --force-remove -- "$path"; then
    ERROR=$(err_json GIT_FAILED "git update-index --force-remove failed." "$GIT_OUT" "$GIT_ERR"); return 1
  fi
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields untrackedPath "$path")")
}

# Use count-objects for totals. Resolve names separately when reporting
# duplicate objects.
action_maintenance_scan() {
  run_git count-objects -v || { ERROR=$(err_json GIT_FAILED "git count-objects failed." "$GIT_OUT" "$GIT_ERR"); return 1; }
  local counts="$GIT_OUT" packdir packs=""
  packdir="$(git rev-parse --git-path objects/pack)"
  if [ -d "$packdir" ]; then
    packs="$(find "$packdir" -maxdepth 1 -type f -printf '%s\t%f\n' 2>/dev/null | sort -rn || true)"
  fi
  # How much of the object store is file CONTENT (blobs), by disk size. On a
  # lightweight (blob:none) repository this is what a filtered repack can
  # shed, so it is the allowance check the repair's final window makes: a
  # repair refetch stuffs the packs with every blob the filter had shed, and
  # the toggle state alone cannot see that. Guarded: a store mid-damage may
  # refuse the walk, and a missing number must read as zero, never as a lie.
  local blob_kb
  blob_kb="$(git cat-file --batch-all-objects --batch-check='%(objecttype) %(objectsize:disk)' 2>/dev/null | awk '$1=="blob"{s+=$2} END{printf "%d", s/1024}')"
  [ -n "$blob_kb" ] || blob_kb=0
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields countObjects "$counts" packFiles "$packs" blobDiskKb "$blob_kb")")
}

# Limit pruning to abandoned pack downloads and unreachable objects. Validate
# the expiry against the allowlist before passing it to Git.
action_maintenance_prune() {
  local req_file="$1" expire
  expire=$(jq -r '.args.expire // "2.weeks.ago"' "$req_file")
  case "$expire" in
    2.weeks.ago|now) ;;
    *) ERROR=$(err_json BAD_REQUEST "Invalid expire: use 2.weeks.ago or now." "" ""); return 1 ;;
  esac
  # Temporary pack files get NO age grace at all. The first version gave them
  # one hour "in case a live fetch owns one", and the hour bit the same user
  # twice in one afternoon: a 4.31 GB corpse from a killed fetch was 56 and
  # then 57 minutes old at the two cleanups that should have taken it. The
  # grace protected nothing real: this runner is single-instance locked, so no
  # fetch of ours can be running while prune runs, and nothing else writes
  # here unless another Git process was started manually. A tmp file present during maintenance is an orphan by construction.
  local packdir removed=""
  packdir="$(git rev-parse --git-path objects/pack)"
  if [ -d "$packdir" ]; then
    removed="$(find "$packdir" -maxdepth 1 -type f \( -name 'tmp_*' -o -name '.tmp-*' \) -printf '%s\t%f\n' 2>/dev/null || true)"
    find "$packdir" -maxdepth 1 -type f \( -name 'tmp_*' -o -name '.tmp-*' \) -delete 2>/dev/null || true
  fi
  progress_note "maintenance: pruning unreachable loose objects (expire: $expire)"
  if ! run_git prune --expire="$expire"; then
    ERROR=$(err_json GIT_FAILED "git prune failed." "$GIT_OUT" "$GIT_ERR"); return 1
  fi
  run_git count-objects -v || true
  local counts="$GIT_OUT"
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields countObjects "$counts" removedTmp "$removed")")
}

# Let Git remove redundant packs only after the new pack is complete.
action_maintenance_repack() {
  # On a partial clone the repack honours the filter where this git can
  # (2.42+): "everything reachable" there means "everything the filter keeps",
  # and this is also what sheds old blob content a pre-2.42 enable left behind.
  local -a rargs=(repack -a -d) rfilter="none" unpushed
  if [ -n "$(git config --get remote.origin.partialclonefilter 2>/dev/null || true)" ]; then
    unpushed="$(git rev-list --count --branches --not --remotes 2>/dev/null || echo 0)"
    case "$unpushed" in ''|*[!0-9]*) unpushed=0 ;; esac
    if [ "$unpushed" -gt 0 ]; then
      # Blobs only unpushed commits hold have no promisor to come back from;
      # shedding them is data loss (see repo-partial-enable). Checked FIRST,
      # so even an old git reports the true reason the filter waited.
      rfilter="kept (unpushed commits: $unpushed)"
    elif [ "$(git_version_num)" -ge 242 ]; then # repack --filter, git 2.42+
      rargs+=(--filter=blob:none)
      rfilter="blob:none"
    else
      # The repository is a partial clone but THIS git cannot shed (2.42+).
      # Say so, in the stream and in the result: a repack that silently keeps
      # gigabytes the filter should have dropped is otherwise
      # indistinguishable from one that shed them.
      rfilter="unsupported"
    fi
  fi
  progress_note "maintenance: repacking all objects into one pack (filter: $rfilter; the long step; git prints nothing while it works)"
  if ! run_git "${rargs[@]}"; then
    ERROR=$(err_json GIT_FAILED "git repack failed." "$GIT_OUT" "$GIT_ERR"); return 1
  fi
  run_git count-objects -v || true
  local counts="$GIT_OUT"
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields countObjects "$counts" repackFilter "$rfilter")")
}

# History depth and partial clone settings are local to this device. Update the
# toggles only after the runner confirms success.

# Expire reflogs so the next repack can reclaim history beyond the requested
# depth. This also removes reflog recovery points.
action_repo_shallow() {
  local req_file="$1" depth
  depth=$(jq -r '.args.depth // empty' "$req_file")
  case "$depth" in
    ''|*[!0-9]*) ERROR=$(err_json BAD_REQUEST "Invalid depth." "" ""); return 1 ;;
  esac
  if [ "$depth" -lt 1 ] || [ "$depth" -gt 100000 ]; then
    ERROR=$(err_json BAD_REQUEST "Depth out of range (1..100000)." "" ""); return 1
  fi
  # Use the clone budget. Finalizing a large transfer can exceed 120 seconds
  # even after progress reaches 100%.
  local saved="$NGB_NET_TIMEOUT" rc=0
  NGB_NET_TIMEOUT="${NGB_CLONE_TIMEOUT:-3600}"
  progress_note "shallow: limiting this device's history to the newest $depth commits"
  run_git_net fetch --depth="$depth" origin || rc=1
  NGB_NET_TIMEOUT="$saved"
  if [ "$rc" != 0 ]; then
    ERROR=$(err_json GIT_FAILED "git fetch --depth failed." "$GIT_OUT" "$GIT_ERR"); return 1
  fi
  run_git reflog expire --expire=now --all || true
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields shallowDepth "$depth")")
}

# Bring the full history back: one large download, behind its own confirmation
# in the plugin. `--unshallow` on an already-full repository fails, which the
# state-reflecting toggle makes unreachable in practice.
action_repo_unshallow() {
  local saved="$NGB_NET_TIMEOUT"
  NGB_NET_TIMEOUT="${NGB_CLONE_TIMEOUT:-3600}"
  progress_note "unshallow: downloading the full history"
  local rc=0
  run_git_net fetch --unshallow origin || rc=1
  NGB_NET_TIMEOUT="$saved"
  if [ "$rc" != 0 ]; then
    ERROR=$(err_json GIT_FAILED "git fetch --unshallow failed." "$GIT_OUT" "$GIT_ERR"); return 1
  fi
  collect_status_fields
}

# Version-number probe for git features. Probing help output proved unreliable
# twice on one device in one day: parse-options `-h` exits 129, so
# `cmd -h >/dev/null 2>&1` reads as "absent" even when the command exists, and
# `git repack -h` on git 2.55 does not list `--filter` although the option
# works. A version number is a contract; help text is not.
git_version_num() { # "git version 2.55.0" -> 255; unparsable -> 0
  git version 2>/dev/null | awk '{ n = split($3, v, "."); if (n < 2) print 0; else print v[1] * 100 + v[2] }'
}

# The size of all packs, in KiB, as git counts it; 0 when it cannot be read.
packed_kb() {
  local kb
  kb="$(git count-objects -v 2>/dev/null | awk '$1 == "size-pack:" { print $2; exit }')"
  case "$kb" in ''|*[!0-9]*) kb=0 ;; esac
  printf '%s' "$kb"
}

# Mark the repository as a permanent partial clone (blob:none): the same
# marking that object recovery uses temporarily. Blobs are fetched when something needs them, and blobs of files a
# sparse checkout hides are never fetched at all. Two follow-up steps run only
# where this git can: `repack --filter` (2.42+) sheds the blobs already held,
# and `git backfill` (2.49+) prefetches the current checkout's blobs so the
# working set stays readable offline, honouring the sparse cone. On older git
# both are skipped and reported: the marking still makes every FUTURE fetch
# light, and a later maintenance on newer git sheds the rest.
action_repo_partial_enable() {
  if ! git remote get-url origin >/dev/null 2>&1; then
    ERROR=$(err_json BAD_REQUEST "Partial clone needs an 'origin' remote to promise the missing content." "" ""); return 1
  fi
  run_git config remote.origin.promisor true
  run_git config remote.origin.partialclonefilter blob:none
  run_git config extensions.partialClone origin
  run_git config core.repositoryformatversion 1
  # Keep all blobs while any branch has unpublished commits. A remote cannot
  # restore objects it never received.
  local shed=false prefetched=false gitv unpushed before
  gitv="$(git_version_num)"
  unpushed="$(git rev-list --count --branches --not --remotes 2>/dev/null || echo 0)"
  case "$unpushed" in ''|*[!0-9]*) unpushed=0 ;; esac
  if [ "$unpushed" -gt 0 ]; then
    progress_note "partial: NOT shedding local content, $unpushed unpushed commit(s) hold data the remote cannot give back; push them (or delete a leftover rescue branch) and run the storage cleanup"
  elif [ "$gitv" -ge 242 ]; then # repack --filter, git 2.42+
    progress_note "partial: shedding blob content the filter no longer keeps (git repack --filter)"
    # "Shed" means the packs got smaller, not that the command returned:
    # git 2.43 and 2.45 answer a filtered repack by moving the filtered
    # content into a pack of its own and deleting none of it.
    before="$(packed_kb)"
    # Smaller packs alone do not prove it: several packs folded into one are
    # smaller too. Something has to be gone that the remote now promises.
    if run_git repack -a -d --filter=blob:none && [ "$(packed_kb)" -lt "$before" ] &&
      git rev-list --objects --missing=print --all 2>/dev/null | grep -q '^?'; then shed=true; fi
  fi
  if [ "$gitv" -ge 249 ]; then # git backfill, 2.49+
    progress_note "partial: prefetching the current checkout's content (git backfill --sparse)"
    run_git_net backfill --sparse && prefetched=true
  fi
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields partialShed "$shed" partialPrefetched "$prefetched")")
}

# Fetch all promised objects before clearing promisor metadata. Leave the
# partial clone intact if any are missing.
action_repo_partial_disable() {
  local missing packdir
  missing="$(git rev-list --objects --missing=print --all 2>/dev/null | grep -c '^?' || true)"
  if [ "$missing" -gt 0 ]; then
    local saved="$NGB_NET_TIMEOUT"
    NGB_NET_TIMEOUT="${NGB_CLONE_TIMEOUT:-3600}"
    progress_note "partial: fetching all promised content back (git fetch --refetch)"
    local rc=0
    run_git_net fetch --refetch origin || rc=1
    NGB_NET_TIMEOUT="$saved"
    if [ "$rc" != 0 ]; then
      ERROR=$(err_json GIT_FAILED "Could not fetch the promised content back (needs git 2.41+ and the network); leaving partial clone enabled." "$GIT_OUT" "$GIT_ERR")
      return 1
    fi
    missing="$(git rev-list --objects --missing=print --all 2>/dev/null | grep -c '^?' || true)"
    if [ "$missing" -gt 0 ]; then
      ERROR=$(err_json GIT_FAILED "Content is still missing after the refetch; leaving partial clone enabled rather than hiding that." "" "")
      return 1
    fi
  fi
  run_git config --unset remote.origin.promisor || true
  run_git config --unset remote.origin.partialclonefilter || true
  run_git config --unset extensions.partialClone || true
  run_git config core.repositoryformatversion 0
  packdir="$(git rev-parse --git-path objects/pack)"
  rm -f "$packdir"/*.promisor 2>/dev/null || true
  collect_status_fields
}

# ---- stale lock removal (v15) --------------------------------------------------

# Preserve the runner and its ancestors in KEEP_PIDS. On Termux, stop other
# processes under this UID before removing the index lock. Skip the process
# sweep in the test sandbox.
collect_keep_pids() {
  KEEP_PIDS=" "
  local p=$$
  while [ "${p:-0}" -gt 1 ] 2>/dev/null; do
    KEEP_PIDS="$KEEP_PIDS$p "
    p="$(ps -o ppid= -p "$p" 2>/dev/null | tr -d ' ')" || break
    [ -n "$p" ] || break
  done
}

# The lock file's absolute path (index.lock is the one every operation dies on).
stale_lock_path() {
  local lock
  lock="$(git rev-parse --git-path index.lock 2>/dev/null || true)"
  [ -n "$lock" ] || lock=".git/index.lock"
  case "$lock" in /*) : ;; *) lock="$NGB_REPO_DIR/$lock" ;; esac
  printf '%s' "$lock"
}

# List potential lock holders under this UID, excluding the runner and its
# ancestors.
collect_live_processes() {
  LIVE_PROCESSES=""; LIVE_GIT=false
  local pid comm etime
  collect_keep_pids
  for pid in $(ps -o pid= -u "$(id -u)" 2>/dev/null); do
    case "$KEEP_PIDS" in *" $pid "*) continue ;; esac
    comm="$(ps -o comm= -p "$pid" 2>/dev/null | tr -d ' ' || true)"
    [ -n "$comm" ] || continue
    # How long it has been running, so the plugin can show the user whether
    # a session is somebody at work or one forgotten since yesterday. A ps
    # that does not know the column leaves it empty; the line is still valid.
    etime="$(ps -o etime= -p "$pid" 2>/dev/null | tr -d ' ' || true)"
    LIVE_PROCESSES="${LIVE_PROCESSES}${pid} ${comm}${etime:+ $etime}
"
    case "$comm" in git|git-*) LIVE_GIT=true ;; esac
  done
}

action_repair_stale_lock() {
  local req_file="$1" skip_kill existed=false removed=false killed=""
  skip_kill=$(jq -r '.args.skipKill // false' "$req_file")
  local lock; lock="$(stale_lock_path)"
  [ -e "$lock" ] && existed=true
  # The kill is what GUARANTEES nothing holds the lock, and it is skipped only
  # when the plugin's triage saw no live process and the user chose the plain
  # removal: a corpse from Android stopping Termux needs no execution.
  if [ "$skip_kill" != "true" ] && [ -d "/data/data/com.termux" ]; then
    progress_note "unlock: stopping every other Termux process"
    collect_live_processes
    killed="$LIVE_PROCESSES"
    local pid
    for pid in $(ps -o pid= -u "$(id -u)" 2>/dev/null); do
      case "$KEEP_PIDS" in *" $pid "*) continue ;; esac
      kill -9 "$pid" 2>/dev/null || true
    done
    sleep 1
  fi
  if [ "$existed" = true ]; then
    progress_note "unlock: removing $lock"
    rm -f "$lock" 2>/dev/null && removed=true
  fi
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields lockExisted "$existed" lockRemoved "$removed" killedProcesses "$killed")")
}

# Read-only, one round trip: everything the unified repair's step list needs
# that a plain status does not already carry. Status fields ride along too, so
# the plugin's decisions (identity scopes, sparse definition, rescue branches)
# and this action's own facts arrive together.
action_repair_triage() {
  local lock lock_exists=false lock_age=""
  lock="$(stale_lock_path)"
  if [ -e "$lock" ]; then
    lock_exists=true
    local now mt
    now="$(date +%s)"
    mt="$(stat -c %Y "$lock" 2>/dev/null || echo "$now")"
    lock_age=$((now - mt))
  fi
  collect_live_processes
  # Validate each backup name before listing it. With nullglob, an unmatched glob can
  # leave ls without arguments and return the runtime directory itself.
  local prev_gits=""
  prev_gits="$(ls -1 "$NGB_RUNTIME_DIR" 2>/dev/null |
    grep -E '^previous-git-[0-9]{8}T[0-9]{6}Z$' | sort || true)"
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields \
    lockExists "$lock_exists" \
    lockAgeSeconds "$lock_age" \
    liveProcesses "$LIVE_PROCESSES" \
    liveGit "$LIVE_GIT" \
    previousGitDirs "$prev_gits" \
    historyCut "$(history_cut)")")
}

# A shallow boundary can hide the common ancestor with upstream. Only merge-base exit
# code 1 confirms that no base is visible.
history_cut() {
  local gs rc=0
  gs="$(git rev-parse --git-path shallow 2>/dev/null || true)"
  if [ -z "$gs" ] || [ ! -f "$gs" ]; then printf 'false'; return 0; fi
  git rev-parse --verify --quiet HEAD >/dev/null 2>&1 || { printf 'false'; return 0; }
  has_upstream || { printf 'false'; return 0; }
  git merge-base HEAD '@{upstream}' >/dev/null 2>&1 || rc=$?
  case "$rc" in
    0) printf 'false' ;;
    1) printf 'true' ;;
    *) printf '' ;;
  esac
}

# Double the depth until the branch and upstream share a base. Deepening does
# not require reflog expiry.
action_repair_deepen() {
  local step=100 round=0 total=0 cut saved="$NGB_NET_TIMEOUT" rc=0
  cut="$(history_cut)"
  NGB_NET_TIMEOUT="${NGB_CLONE_TIMEOUT:-3600}"
  while [ "$cut" = "true" ] && [ "$round" -lt 7 ]; do
    round=$((round + 1))
    progress_note "history: fetching $step older commits (round $round)"
    run_git_net fetch --deepen="$step" origin || { rc=1; break; }
    total=$((total + step))
    cut="$(history_cut)"
    step=$((step * 2))
  done
  NGB_NET_TIMEOUT="$saved"
  if [ "$rc" != 0 ]; then
    ERROR=$(err_json GIT_FAILED "git fetch --deepen failed." "$GIT_OUT" "$GIT_ERR"); return 1
  fi
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields historyCut "$cut" deepenedBy "$total")")
}

# Repository setup leaves credential entry in Termux.

# Allow an hour for a full clone. A real
# vault over a phone connection outlives fifteen minutes, and the interactive
# route adds the time a person takes to paste the command and answer git's
# prompts on top of the transfer itself.
NGB_CLONE_TIMEOUT="${NGB_CLONE_TIMEOUT:-3600}"

# The runtime directory must be excluded from the repository the moment one
# exists, or the request/result files show up as untracked changes.
write_runtime_exclude() {
  local xf line
  # Derive the exclusion from the vault's actual config path. It may sit outside
  # the work tree.
  case "$NGB_RUNTIME_DIR" in
    "$NGB_REPO_DIR"/*) line="${NGB_RUNTIME_DIR#"$NGB_REPO_DIR"/}/" ;;
    *) return 0 ;;
  esac
  xf="$(git rev-parse --git-path info/exclude 2>/dev/null || true)"
  [ -n "$xf" ] || return 0
  case "$xf" in /*) : ;; *) xf="$NGB_REPO_DIR/$xf" ;; esac
  mkdir -p "$(dirname "$xf")" 2>/dev/null || return 0
  grep -qxF "$line" "$xf" 2>/dev/null && return 0
  ensure_trailing_newline "$xf"
  printf '%s\n' "$line" >> "$xf" || true
}

# Exclude the vault's trash from git add -A, including on existing
# installations.
write_trash_exclude() {
  local xf line
  [ -n "$NGB_VAULT_DIR" ] || return 0
  case "$NGB_VAULT_DIR" in
    "$NGB_REPO_DIR") line=".trash/" ;;
    "$NGB_REPO_DIR"/*) line="${NGB_VAULT_DIR#"$NGB_REPO_DIR"/}/.trash/" ;;
    *) return 0 ;;
  esac
  xf="$(git rev-parse --git-path info/exclude 2>/dev/null || true)"
  [ -n "$xf" ] || return 0
  case "$xf" in /*) : ;; *) xf="$NGB_REPO_DIR/$xf" ;; esac
  mkdir -p "$(dirname "$xf")" 2>/dev/null || return 0
  grep -qxF "$line" "$xf" 2>/dev/null && return 0
  ensure_trailing_newline "$xf"
  printf '%s\n' "$line" >> "$xf" || true
  log "TRASH excluded $line from this repository (.git/info/exclude, local only)"
}

# A freshly created repository inside another paired vault has to be excluded
# from that outer repository right away, not on the next run.
exclude_from_outer_profiles() {
  local conf outer
  while IFS= read -r conf; do
    [ -n "$conf" ] || continue
    outer="$(sed -n 's/^NGB_REPO_DIR="\{0,1\}\([^"]*\)"\{0,1\}$/\1/p' "$conf" | head -1)"
    [ -n "$outer" ] || continue
    [ "$outer" = "$NGB_REPO_DIR" ] && continue
    case "$NGB_REPO_DIR" in
      "$outer"/*) ensure_nested_exclusion "$outer" "$NGB_REPO_DIR" "$(config_dir_of_runtime_dir "$NGB_RUNTIME_DIR")" ;;
    esac
  done < <(list_profile_files)
  exclude_from_unpaired_outer "$NGB_REPO_DIR" "$(config_dir_of_runtime_dir "$NGB_RUNTIME_DIR")"
}

# Check for an unpaired outer repository too. Leave it untouched if Git refuses
# access.
exclude_from_unpaired_outer() { # $1 this repository, $2 its vault's config dir (optional)
  local d outer="" rel xf
  d="$(dirname "$1")"
  while [ -n "$d" ] && [ "$d" != "/" ] && [ "$d" != "." ]; do
    if [ -d "$d/.git" ]; then outer="$d"; break; fi
    d="$(dirname "$d")"
  done
  [ -n "$outer" ] || return 0
  rel="${1#"$outer"/}"
  xf="$outer/.git/info/exclude"
  if [ -f "$xf" ] && { grep -qxF "/$rel/" "$xf" 2>/dev/null || grep -qxF "/$rel/.git/" "$xf" 2>/dev/null; }; then
    return 0
  fi
  GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=safe.directory GIT_CONFIG_VALUE_0="$outer" GIT_CEILING_DIRECTORIES="$(dirname "$outer")" \
    ensure_nested_exclusion "$outer" "$1" "${2:-}"
}

# Bring the working tree up to the index without overwriting anything the vault
# already holds. Used by both ways of attaching a repository to a vault that
# already has files, so the two end in exactly the same state.
#
#   reset <ref>  -> the repository's tree lands in the INDEX; the working tree
#                   is untouched, so files that exist here become "modified"
#   checkout-index of the deleted paths -> everything the vault does NOT have
#                   is written out of the index, and only those paths
materialize_from_ref() { # $1 = ref to take the tree from
  progress_note "writing the working tree from $1"
  if ! run_git reset -q "$1"; then
    ERROR=$(err_json GIT_FAILED "Linking the working tree to the repository failed." "$GIT_OUT" "$GIT_ERR")
    return 1
  fi
  local missing_err
  missing_err="$(git ls-files -z --deleted 2>/dev/null | git checkout-index -z --stdin -u 2>&1 >/dev/null)"
  if [ -n "$missing_err" ]; then
    MATERIALIZE_ERR="$missing_err"
    return 2
  fi
  MATERIALIZE_ERR=""
  return 0
}

# Which branch to adopt when the remote does not say (or says something that
# does not exist): the requested one, then main, then master, then the only one
# there is. Prints nothing when the choice is not obvious.
pick_remote_branch() { # $1 = requested branch or empty
  local want="$1" b count
  if [ -n "$want" ]; then
    git show-ref --verify -q "refs/remotes/origin/$want" && { printf '%s' "$want"; return 0; }
    return 1
  fi
  for b in main master; do
    git show-ref --verify -q "refs/remotes/origin/$b" && { printf '%s' "$b"; return 0; }
  done
  count="$(git for-each-ref --format='%(refname:short)' refs/remotes/origin 2>/dev/null | grep -cv '^origin/HEAD$' || true)"
  if [ "$count" = "1" ]; then
    git for-each-ref --format='%(refname:short)' refs/remotes/origin | grep -v '^origin/HEAD$' | sed 's|^origin/||'
    return 0
  fi
  return 1
}

# Set the old repository aside with its unpublished commits. Record enough
# detail to identify it without a full directory walk.
STASHED_GIT=""
stash_existing_git() {
  local ts name dir commits branch last size
  ts="$(date -u +%Y%m%dT%H%M%SZ)"
  name="previous-git-$ts"
  dir="$NGB_RUNTIME_DIR/$name"
  [ -e "$dir" ] && { ERROR=$(err_json GIT_FAILED "A previous repository copy with this name already exists." "" ""); return 1; }
  # Facts have to be gathered while .git is still in place.
  commits="$(git rev-list --count --all 2>/dev/null || echo 0)"
  branch="$(git symbolic-ref --short -q HEAD || echo '(detached)')"
  last="$(git log -1 --format='%h %cs %s' 2>/dev/null || true)"
  if ! mv "$NGB_REPO_DIR/.git" "$dir"; then
    ERROR=$(err_json GIT_FAILED "The existing repository could not be moved aside; nothing was changed." "" "")
    return 1
  fi
  size="$(du -sk "$dir" 2>/dev/null | cut -f1)"
  printf '%s' "${size:-0}" | grep -Eq '^[0-9]+$' || size=0
  jq -n --arg dir "$name" --arg createdAt "$(date -u +%Y-%m-%dT%H:%M:%SZ)" \
        --argjson sizeKb "$size" --argjson commits "${commits:-0}" \
        --arg branch "$branch" --arg lastCommit "$last" \
        '{dir:$dir,createdAt:$createdAt,sizeKb:$sizeKb,commits:$commits,branch:$branch,lastCommit:$lastCommit}' \
    > "$NGB_RUNTIME_DIR/$name.json" 2>/dev/null || true
  STASHED_GIT="$name"
  log "CLONE moved the existing repository aside as $name (${size:-0} KB, ${commits:-0} commits)"
  return 0
}

# Undo the stash: used when the clone fails after the old repository was moved.
restore_stashed_git() {
  [ -n "$STASHED_GIT" ] || return 0
  [ -e "$NGB_REPO_DIR/.git" ] && return 1
  if mv "$NGB_RUNTIME_DIR/$STASHED_GIT" "$NGB_REPO_DIR/.git" 2>/dev/null; then
    rm -f "$NGB_RUNTIME_DIR/$STASHED_GIT.json"
    log "CLONE restored the existing repository after a failure"
    STASHED_GIT=""
    return 0
  fi
  return 1
}

action_init_repo() {
  local req_file="$1" branch msg initial stage_existing
  branch=$(jq -r '.args.branch // "main"' "$req_file")
  initial=$(jq -r '.args.initialCommit // false' "$req_file")
  stage_existing=$(jq -r '.args.stageExisting // false' "$req_file")
  msg=$(jq -r '.args.message // empty' "$req_file")
  if [ "$stage_existing" = "true" ]; then
    read_protected_paths "$req_file" || return 1
  fi
  valid_branch_name "$branch" || {
    ERROR=$(err_json BAD_REQUEST "Invalid branch name." "" ""); return 1; }
  if [ "$PROFILE_STATE" = "ready" ]; then
    ERROR=$(err_json REPO_EXISTS "This vault is already a git repository; refusing to re-initialise it." "" "")
    return 1
  fi
  if ! run_git init -b "$branch"; then
    # git < 2.28 has no -b; fall back to setting HEAD afterwards.
    if ! run_git init; then
      ERROR=$(err_json GIT_FAILED "git init failed." "$GIT_OUT" "$GIT_ERR"); return 1
    fi
    run_git symbolic-ref HEAD "refs/heads/$branch" || true
  fi
  PROFILE_STATE="ready"
  write_runtime_exclude
  write_trash_exclude
  exclude_from_outer_profiles
  # When creating a repository above a vault, exclude unrelated top-level
  # entries before staging.
  HIDE_EXCLUDED=""
  compute_root_offset
  if [ -n "$NGB_VAULT_IN_REPO" ]; then
    hide_outside_untracked
    [ -n "$HIDE_EXCLUDED" ] && log "INIT excluded the entries outside the vault from this repository: $(printf '%s' "$HIDE_EXCLUDED" | tr '\n' ' ')"
  fi
  # From here the repository EXISTS. Anything that fails after this point must
  # say so, or the user is told "init failed" while looking at a new .git.
  local committed=false
  init_partial() { # $1 message
    collect_status_fields
    DATA=$(merge_data "$DATA" "$(obj_from_fields initialised "true" branch "$branch" committed "false")")
    ERROR=$(err_json GIT_FAILED "The repository was created ($branch). $1" "$GIT_OUT" "$GIT_ERR")
  }
  if [ "$initial" = "true" ]; then
    if ! require_identity; then
      init_partial "The first commit was not made: git user.name / user.email are not configured. Set the identity from the failure window or the settings, then commit from the plugin; the values stay in Termux."
      return 1
    fi
    [ -n "$msg" ] || msg="Initial commit (native git bridge)"
    if [ "${#msg}" -gt 1000 ]; then
      init_partial "The commit message is longer than 1000 characters."
      return 1
    fi
    if ! run_git add -A -- . || ! keep_nested_repos_out; then
      init_partial "Staging the vault's files failed."
      return 1
    fi
    if ! git diff --cached --quiet 2>/dev/null; then
      if ! run_git commit -m "$msg"; then
        init_partial "The first commit failed."
        return 1
      fi
      committed=true
    fi
  fi
  # Staged, not committed: what the vault
  # already holds shows up in the panel as work to send, and the sync
  # commits it when the user says so.
  local staged_existing=false
  if [ "$stage_existing" = "true" ] && [ "$initial" != "true" ]; then
    stage_all_except_protected && staged_existing=true
  fi
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields initialised "true" branch "$branch" committed "$committed" excludedOutside "$HIDE_EXCLUDED" stagedExisting "$staged_existing")")
}

action_set_remote() {
  local req_file="$1" url existing
  url=$(jq -r '.args.url // empty' "$req_file")
  if ! valid_remote_url "$url"; then
    ERROR=$(err_json BAD_REQUEST \
      "Invalid remote URL. Use https://host/owner/repo.git, ssh://host/path, git@host:owner/repo.git or file:///absolute/path. A URL with a password in it is refused: keep credentials in Termux (credential helper or SSH key)." "" "")
    return 1
  fi
  if [ "$PROFILE_STATE" != "ready" ]; then
    ERROR=$(err_json REPO_MISSING "This vault is not a git repository yet; create or clone one first." "" "")
    return 1
  fi
  existing="$(git remote get-url origin 2>/dev/null || true)"
  if [ -n "$existing" ]; then
    if ! run_git remote set-url origin "$url"; then
      ERROR=$(err_json GIT_FAILED "git remote set-url failed." "$GIT_OUT" "$GIT_ERR"); return 1
    fi
  else
    if ! run_git remote add origin "$url"; then
      ERROR=$(err_json GIT_FAILED "git remote add failed." "$GIT_OUT" "$GIT_ERR"); return 1
    fi
  fi
  # Whether the two sides can ever meet is decided by what each already
  # contains, and getting that wrong is the classic "refusing to merge
  # unrelated histories" dead end. Ask now, while the answer is still useful.
  # A remote that cannot be reached (no credentials yet) is reported as
  # unknown rather than as a failure: setting the URL still succeeded.
  local remote_branches="" local_commits=false reachable=false
  local saved="$NGB_NET_TIMEOUT"
  NGB_NET_TIMEOUT=30
  if run_git_net ls-remote --heads origin; then
    reachable=true
    remote_branches="$(printf '%s' "$GIT_OUT" | sed -n 's|.*refs/heads/||p')"
  fi
  NGB_NET_TIMEOUT="$saved"
  git rev-parse --verify -q HEAD >/dev/null 2>&1 && local_commits=true
  # A branch that follows nothing cannot be pulled. When the remote has a
  # branch of the same name, follow it, the way a clone would have. Whether
  # the two histories can be merged is still git's call at pull time.
  local cur
  cur="$(git symbolic-ref --short -q HEAD 2>/dev/null || true)"
  if [ "$local_commits" = "true" ] && [ -n "$cur" ] &&
     [ -z "$(git config --get "branch.$cur.remote" 2>/dev/null || true)" ] &&
     printf '%s\n' "$remote_branches" | grep -Fxq -- "$cur"; then
    git config "branch.$cur.remote" origin &&
      git config "branch.$cur.merge" "refs/heads/$cur" || true
  fi
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields \
    remoteSet "true" \
    previousRemote "$(printf '%s' "$existing" | redact_url)" \
    remoteReachable "$reachable" \
    remoteBranches "$remote_branches" \
    localCommits "$local_commits")")
}

# Adopt a configured remote only before the first local commit. Leave divergent
# histories for manual resolution in Termux.
action_adopt_remote() {
  local req_file="$1" branch picked
  branch=$(jq -r '.args.branch // empty' "$req_file")
  if [ -n "$branch" ] && ! valid_branch_name "$branch"; then
    ERROR=$(err_json BAD_REQUEST "Invalid branch name." "" ""); return 1
  fi
  if [ "$PROFILE_STATE" != "ready" ]; then
    ERROR=$(err_json REPO_MISSING "This vault is not a git repository yet." "" ""); return 1
  fi
  if [ -z "$(git remote get-url origin 2>/dev/null || true)" ]; then
    ERROR=$(err_json GIT_FAILED "This repository has no 'origin' remote yet; set one first." "" ""); return 1
  fi
  if git rev-parse --verify -q HEAD >/dev/null 2>&1; then
    ERROR=$(err_json GIT_FAILED \
      "This repository already has commits of its own, so it cannot simply take the remote's history: the two are unrelated. Either start again in an empty vault and clone, or resolve it deliberately in Termux (git pull --allow-unrelated-histories, or reset onto the remote branch and lose the local commits)." "" "")
    return 1
  fi
  if ! run_git_net fetch --prune origin; then
    ERROR=$(err_json GIT_FAILED "git fetch failed." "$GIT_OUT" "$GIT_ERR"); return 1
  fi
  if [ -z "$(git for-each-ref refs/remotes/origin 2>/dev/null)" ]; then
    collect_status_fields
    DATA=$(merge_data "$DATA" "$(obj_from_fields adopted "false" empty "true")")
    return 0
  fi
  picked="$(pick_remote_branch "$branch")" || {
    ERROR=$(err_json BAD_REQUEST \
      "Which branch? The remote has: $(git for-each-ref --format='%(refname:short)' refs/remotes/origin | grep -v '^origin/HEAD$' | sed 's|^origin/||' | tr '\n' ' ')" "" "")
    return 1; }
  local collisions="" f
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    [ -e "$NGB_REPO_DIR/$f" ] && collisions="$collisions$f
"
  done < <(git ls-tree -r --name-only "refs/remotes/origin/$picked")
  git symbolic-ref HEAD "refs/heads/$picked"
  local mrc=0
  materialize_from_ref "refs/remotes/origin/$picked" || mrc=$?
  [ "$mrc" = "1" ] && return 1
  git branch --set-upstream-to="origin/$picked" "$picked" >/dev/null 2>&1 || true
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields adopted "true" branch "$picked" collisions "$collisions")")
  if [ "$mrc" = "2" ]; then
    ERROR=$(err_json GIT_FAILED \
      "The history is in place, but some files could not be written into the working tree. They are listed as deleted in the panel; 'discard' restores them." \
      "" "$(printf '%s' "$MATERIALIZE_ERR" | redact_url)")
    return 1
  fi
}

# The profile's own credential file (the same one install.sh offers), created
# on demand: directory 700, file 600, never inside a vault. Prints the path.
ensure_profile_creds_file() {
  local creds_file="$NGB_CONFIG_DIR/creds/$PROFILE_ID"
  mkdir -p "$NGB_CONFIG_DIR/creds" 2>/dev/null || true
  chmod 700 "$NGB_CONFIG_DIR/creds" 2>/dev/null || true
  [ -e "$creds_file" ] || : > "$creds_file"
  chmod 600 "$creds_file" 2>/dev/null || true
  printf '%s' "$creds_file"
}

# Configure a profile-specific store only for HTTPS and only if no local or
# inherited helper exists. SSH uses its own keys.
persist_clone_credentials() {
  local url="$1" creds_file
  case "$url" in https://*) ;; *) return 0 ;; esac
  [ -n "$(git config --get credential.helper 2>/dev/null || true)" ] && return 0
  creds_file="$(ensure_profile_creds_file)"
  git config --local credential.helper "store --file=$creds_file" 2>/dev/null || true
  log "CLONE credential.helper store --file=creds/$PROFILE_ID configured for this repository"
}

# Branch operations are local. Remote discovery is a separate read-only request.

BRANCH_FORMAT='%(refname)%09%(objectname:short)%09%(upstream:short)%09%(HEAD)%09%(committerdate:iso-strict)'

emit_branch_list() {
  run_git for-each-ref --format="$BRANCH_FORMAT" refs/heads refs/remotes || {
    ERROR=$(err_json GIT_FAILED "Could not list the branches." "$GIT_OUT" "$GIT_ERR"); return 1; }
  DATA=$(obj_from_fields branchList "$GIT_OUT" currentBranch "$(git symbolic-ref -q --short HEAD 2>/dev/null || true)")
}

action_branch_list() { emit_branch_list; }

# After a change: the new list and a fresh status in one answer.
emit_branches_with_status() {
  local list
  emit_branch_list || return 1
  list="$DATA"
  collect_status_fields
  DATA=$(merge_data "$DATA" "$list")
}

refuse_branch_change_mid_operation() {
  if merge_in_progress || rebase_in_progress; then
    ERROR=$(err_json CONFLICT "A merge or rebase is in progress. Finish or abort it before changing branches." "" "")
    # With the files, so the window this opens lists what is left to resolve.
    DATA=$(obj_from_fields conflicts "$(conflicted_files)")
    return 1
  fi
}

action_branch_create() {
  local req_file="$1" name from switch
  name=$(jq -r '.args.name // empty' "$req_file")
  from=$(jq -r '.args.from // "HEAD"' "$req_file")
  switch=$(jq -r '.args.switch // false' "$req_file")
  valid_branch_name "$name" || { ERROR=$(err_json BAD_REQUEST "Invalid branch name." "" ""); return 1; }
  valid_commitish "$from" || { ERROR=$(err_json BAD_REQUEST "Invalid commit reference." "" ""); return 1; }
  head_is_born || { ERROR=$(err_json BAD_REQUEST "This repository has no commit yet, so there is nothing to branch from." "" ""); return 1; }
  if git show-ref --verify -q "refs/heads/$name"; then
    ERROR=$(err_json BAD_REQUEST "A branch named '$name' already exists." "" ""); return 1
  fi
  if [ "$switch" = "true" ]; then
    refuse_branch_change_mid_operation || return 1
    run_git switch -c "$name" "$from" || {
      ERROR=$(err_json GIT_FAILED "Could not create the branch '$name'." "$GIT_OUT" "$GIT_ERR"); return 1; }
  else
    run_git branch -- "$name" "$from" || {
      ERROR=$(err_json GIT_FAILED "Could not create the branch '$name'." "$GIT_OUT" "$GIT_ERR"); return 1; }
  fi
  emit_branches_with_status
}

# `name` is a local branch. When it does not exist yet and `track` names a
# branch of the remote ("origin/x"), the local one is created to follow it.
action_branch_switch() {
  local req_file="$1" name track
  name=$(jq -r '.args.name // empty' "$req_file")
  track=$(jq -r '.args.track // empty' "$req_file")
  valid_branch_name "$name" || { ERROR=$(err_json BAD_REQUEST "Invalid branch name." "" ""); return 1; }
  refuse_branch_change_mid_operation || return 1
  if git show-ref --verify -q "refs/heads/$name"; then
    run_git switch "$name" || {
      ERROR=$(err_json GIT_FAILED "Could not switch to '$name'. Git keeps a file you changed here when the other branch has a different version of it: commit or discard that change first." "$GIT_OUT" "$GIT_ERR"); return 1; }
  else
    if ! valid_branch_name "$track" || ! git show-ref --verify -q "refs/remotes/$track"; then
      ERROR=$(err_json BAD_REQUEST "There is no branch named '$name'." "" ""); return 1
    fi
    run_git switch -c "$name" --track "$track" || {
      ERROR=$(err_json GIT_FAILED "Could not switch to '$name'. Git keeps a file you changed here when the other branch has a different version of it: commit or discard that change first." "$GIT_OUT" "$GIT_ERR"); return 1; }
  fi
  emit_branches_with_status
}

# Deletes a LOCAL branch. Without `force` git refuses a branch whose commits
# are on no other branch, and that refusal comes back as BRANCH_NOT_MERGED so
# the plugin can ask once more before anything is lost.
action_branch_delete() {
  local req_file="$1" name force
  name=$(jq -r '.args.name // empty' "$req_file")
  force=$(jq -r '.args.force // false' "$req_file")
  valid_branch_name "$name" || { ERROR=$(err_json BAD_REQUEST "Invalid branch name." "" ""); return 1; }
  git show-ref --verify -q "refs/heads/$name" || {
    ERROR=$(err_json BAD_REQUEST "There is no branch named '$name'." "" ""); return 1; }
  if [ "$(git symbolic-ref -q --short HEAD 2>/dev/null || true)" = "$name" ]; then
    ERROR=$(err_json BAD_REQUEST "'$name' is the branch you are on. Switch to another branch first." "" ""); return 1
  fi
  if [ "$force" = "true" ]; then
    run_git branch -D -- "$name" || {
      ERROR=$(err_json GIT_FAILED "Could not delete the branch '$name'." "$GIT_OUT" "$GIT_ERR"); return 1; }
  elif ! run_git branch -d -- "$name"; then
    if printf '%s' "$GIT_ERR" | grep -q "not fully merged"; then
      ERROR=$(err_json BRANCH_NOT_MERGED "'$name' has commits that are on no other branch." "$GIT_OUT" "$GIT_ERR")
    else
      ERROR=$(err_json GIT_FAILED "Could not delete the branch '$name'." "$GIT_OUT" "$GIT_ERR")
    fi
    return 1
  fi
  emit_branches_with_status
}

# Merge locally without fetching or pushing. Leave conflicts open for resolution
# as on pull.
action_branch_merge() {
  local req_file="$1" name track target current
  read_protected_paths "$req_file" || return 1
  require_identity || return 1
  name=$(jq -r '.args.name // empty' "$req_file")
  track=$(jq -r '.args.track // empty' "$req_file")
  valid_branch_name "$name" || { ERROR=$(err_json BAD_REQUEST "Invalid branch name." "" ""); return 1; }
  refuse_branch_change_mid_operation || return 1
  current="$(git symbolic-ref -q --short HEAD 2>/dev/null || true)"
  if [ -z "$current" ]; then
    ERROR=$(err_json GIT_FAILED "Detached HEAD; switch to a branch before merging into it." "" ""); return 1
  fi
  if [ "$current" = "$name" ]; then
    ERROR=$(err_json BAD_REQUEST "'$name' is the branch you are on." "" ""); return 1
  fi
  if git show-ref --verify -q "refs/heads/$name"; then
    target="refs/heads/$name"
  elif valid_branch_name "$track" && git show-ref --verify -q "refs/remotes/$track"; then
    target="refs/remotes/$track"
  else
    ERROR=$(err_json BAD_REQUEST "There is no branch named '$name'." "" ""); return 1
  fi
  safety_gate || return 1
  if ! run_git merge --no-edit "$target"; then
    local merge_out="$GIT_OUT" merge_err="$GIT_ERR"
    local conf; conf="$(conflicted_files)"
    if [ -n "$conf" ]; then
      DATA=$(obj_from_fields conflicts "$conf" pullOutput "$merge_out")
      ERROR=$(err_json "CONFLICT" "Merging '$name' produced conflicts. Resolve them and commit, or abort the merge." "$merge_out" "$merge_err")
    else
      ERROR=$(err_json "GIT_FAILED" "Could not merge '$name'. Git keeps a file you changed here when the merge would change it too: commit or discard that change first." "$merge_out" "$merge_err")
    fi
    return 1
  fi
  local merge_out="$GIT_OUT"
  reapply_sparse_if_enabled "after the merge" || return 1
  safety_gate || return 1
  emit_branches_with_status
  DATA=$(merge_data "$DATA" "$(obj_from_fields mergeOutput "$merge_out")")
}

action_remote_branches() {
  local req_file="$1" url
  url=$(jq -r '.args.url // empty' "$req_file")
  if ! valid_remote_url "$url"; then
    ERROR=$(err_json BAD_REQUEST \
      "Invalid remote URL. Use https://host/owner/repo.git, ssh://host/path, git@host:owner/repo.git or file:///absolute/path. A URL with a password in it is refused: keep credentials in Termux (credential helper or SSH key)." "" "")
    return 1
  fi
  local -a ccred=()
  case "$url" in
    https://*) ccred+=(-c "credential.helper=store --file=$(ensure_profile_creds_file)") ;;
  esac
  local saved_timeout="$NGB_NET_TIMEOUT" ok=0
  NGB_NET_TIMEOUT=60
  run_git_net ${ccred[@]+"${ccred[@]}"} ls-remote --symref -- "$url" HEAD 'refs/heads/*' || ok=1
  NGB_NET_TIMEOUT="$saved_timeout"
  if [ "$ok" != 0 ]; then
    ERROR=$(err_json GIT_FAILED "Could not list the remote's branches." "$GIT_OUT" "$GIT_ERR")
    return 1
  fi
  local branches default_branch
  branches="$(printf '%s\n' "$GIT_OUT" | sed -n 's|^[0-9a-f]*[[:space:]]refs/heads/||p')"
  default_branch="$(printf '%s\n' "$GIT_OUT" | sed -n 's|^ref: refs/heads/\(.*\)[[:space:]]HEAD$|\1|p' | head -1)"
  DATA=$(obj_from_fields branches "$branches" defaultBranch "$default_branch")
}

# A dry run catches missing write access before creating a commit. The server
# can still reject a real push under branch protection rules.
action_push_check() {
  local branch
  branch="$(git symbolic-ref --short -q HEAD || true)"
  if [ -z "$branch" ]; then
    DATA=$(obj_from_fields pushCheck "no-branch" pushCheckError "")
    return 0
  fi
  local saved_timeout="$NGB_NET_TIMEOUT" failed=0
  NGB_NET_TIMEOUT=60
  run_git_net push --dry-run origin "$branch" || failed=1
  NGB_NET_TIMEOUT="$saved_timeout"
  if [ "$failed" = 0 ]; then
    DATA=$(obj_from_fields pushCheck "ok" pushCheckError "")
  else
    DATA=$(obj_from_fields pushCheck "failed" pushCheckError "$GIT_ERR
$GIT_OUT")
  fi
}

action_clone_into_vault() {
  local req_file="$1" url branch tmp head_branch replace stage_existing resume fresh
  url=$(jq -r '.args.url // empty' "$req_file")
  branch=$(jq -r '.args.branch // empty' "$req_file")
  replace=$(jq -r '.args.replaceExisting // false' "$req_file")
  stage_existing=$(jq -r '.args.stageExisting // false' "$req_file")
  resume=$(jq -r '.args.resume // false' "$req_file")
  fresh=$(jq -r '.args.fresh // false' "$req_file")
  if [ "$stage_existing" = "true" ]; then
    read_protected_paths "$req_file" || return 1
  fi
  STASHED_GIT=""
  if ! valid_remote_url "$url"; then
    ERROR=$(err_json BAD_REQUEST \
      "Invalid remote URL. Use https://host/owner/repo.git, ssh://host/path, git@host:owner/repo.git or file:///absolute/path. A URL with a password in it is refused: keep credentials in Termux (credential helper or SSH key)." "" "")
    return 1
  fi
  if [ -n "$branch" ] && ! valid_branch_name "$branch"; then
    ERROR=$(err_json BAD_REQUEST "Invalid branch name." "" ""); return 1
  fi
  if [ "$PROFILE_STATE" = "ready" ] && [ "$replace" != "true" ]; then
    ERROR=$(err_json REPO_EXISTS "This vault is already a git repository; refusing to clone over it." "" "")
    return 1
  fi
  tmp="$NGB_RUNTIME_DIR/clone-tmp"
  # Reuse a completed manual clone. A retry can reuse complete objects but must
  # download interrupted packs again. A fresh attempt discards the scratch
  # directory.
  local predownloaded=0 pre_url="" resuming=0
  if [ -d "$tmp/repo/.git" ]; then
    pre_url="$(git -C "$tmp/repo" config --get remote.origin.url 2>/dev/null || true)"
    if [ "$pre_url" = "$url" ]; then
      if git -C "$tmp/repo" rev-parse --verify -q HEAD >/dev/null 2>&1; then
        predownloaded=1
        progress_note "clone: using the repository already downloaded in Termux (no second download)"
      elif [ "$fresh" = "true" ]; then
        progress_note "clone: discarding the interrupted download and starting over"
      elif [ "$resume" = "true" ]; then
        resuming=1
        progress_note "clone: continuing the interrupted download (what arrived complete is kept)"
      else
        local have_kb
        have_kb="$(du -sk "$tmp/repo/.git" 2>/dev/null | cut -f1 || true)"
        DATA=$(obj_from_fields unfinishedKb "${have_kb:-0}")
        ERROR=$(err_json CLONE_UNFINISHED \
          "A download for this remote was started and did not finish. It can be continued (what arrived complete is kept) or started over." "" "")
        return 1
      fi
    fi
  fi
  if [ "$predownloaded" = 0 ]; then
  [ "$resuming" = 1 ] || rm -rf "$tmp"
  mkdir -p "$tmp" || { ERROR=$(err_json GIT_FAILED "Could not create a working directory for the clone." "" ""); return 1; }
  local -a cargs=(clone --no-checkout --origin origin)
  [ -n "$branch" ] && cargs+=(--branch "$branch")
  # Lightweight clone (v14). The filter is a whitelist of one value, and the
  # depth is digits only: both reach git as arguments. A remote that cannot
  # serve filters makes git fall back to a full clone with a warning, which is
  # the right failure: a vault, just heavier.
  local cfilter cdepth
  cfilter=$(jq -r '.args.filter // empty' "$req_file")
  cdepth=$(jq -r '.args.depth // empty' "$req_file")
  if [ -n "$cfilter" ]; then
    [ "$cfilter" = "blob:none" ] || { ERROR=$(err_json BAD_REQUEST "Invalid filter (only blob:none)." "" ""); return 1; }
    cargs+=(--filter=blob:none)
  fi
  if [ -n "$cdepth" ]; then
    case "$cdepth" in *[!0-9]*|'') ERROR=$(err_json BAD_REQUEST "Invalid depth." "" ""); return 1 ;; esac
    cargs+=(--depth "$cdepth")
  fi
  cargs+=(-- "$url" "$tmp/repo")
  # A noninteractive clone can use credentials stored in Termux. Never copy
  # credentials from the vault. Fall back to an interactive clone when
  # necessary.
  local -a ccred=()
  case "$url" in
    https://*) ccred+=(-c "credential.helper=store --file=$(ensure_profile_creds_file)") ;;
  esac
  local saved_timeout="$NGB_NET_TIMEOUT"
  NGB_NET_TIMEOUT="$NGB_CLONE_TIMEOUT"
  local ok=0
  if [ "$resuming" = 1 ]; then
    # Resume the transfer using the existing remote and refspec. Finish setting
    # up HEAD and the local branch after the fetch.
    local -a fargs=(-C "$tmp/repo" fetch origin)
    [ -n "$cfilter" ] && fargs+=(--filter=blob:none)
    [ -n "$cdepth" ] && fargs+=(--depth "$cdepth")
    run_git_net ${ccred[@]+"${ccred[@]}"} "${fargs[@]}" || ok=1
    if [ "$ok" = 0 ]; then
      git -C "$tmp/repo" remote set-head origin --auto >/dev/null 2>&1 || true
      local want="$branch"
      [ -n "$want" ] || want="$(git -C "$tmp/repo" symbolic-ref --short -q refs/remotes/origin/HEAD 2>/dev/null | sed 's|^origin/||' || true)"
      if [ -n "$want" ] && git -C "$tmp/repo" show-ref --verify -q "refs/remotes/origin/$want"; then
        git -C "$tmp/repo" update-ref "refs/heads/$want" "refs/remotes/origin/$want" &&
          git -C "$tmp/repo" symbolic-ref HEAD "refs/heads/$want" &&
          git -C "$tmp/repo" config "branch.$want.remote" origin &&
          git -C "$tmp/repo" config "branch.$want.merge" "refs/heads/$want" || ok=1
      fi
    fi
  else
    progress_note "clone: downloading the repository (no checkout yet)"
    run_git_net ${ccred[@]+"${ccred[@]}"} "${cargs[@]}" || ok=1
  fi
  NGB_NET_TIMEOUT="$saved_timeout"
  if [ "$ok" != 0 ]; then
    # A transfer that failed on its own (a wrong URL, no credentials) left
    # nothing worth keeping, and git clone removes its directory anyway. A
    # fetch that was continuing is left where it got to, for the next try.
    [ "$resuming" = 1 ] || rm -rf "$tmp"
    ERROR=$(err_json GIT_FAILED "git clone failed. Nothing was written into the vault." "$GIT_OUT" "$GIT_ERR")
    return 1
  fi
  fi # predownloaded
  if [ ! -d "$tmp/repo/.git" ]; then
    rm -rf "$tmp"
    ERROR=$(err_json GIT_FAILED "The clone produced no repository." "" ""); return 1
  fi
  # Keep the existing repository in place until the replacement clone succeeds.
  if [ -e "$NGB_REPO_DIR/.git" ]; then
    if [ "$replace" != "true" ]; then
      rm -rf "$tmp"
      ERROR=$(err_json REPO_EXISTS "A repository appeared in this vault while the clone was running; nothing was changed." "" "")
      return 1
    fi
    if ! stash_existing_git; then
      rm -rf "$tmp"
      return 1
    fi
  fi
  if ! mv "$tmp/repo/.git" "$NGB_REPO_DIR/.git"; then
    rm -rf "$tmp"
    restore_stashed_git || true
    ERROR=$(err_json GIT_FAILED "Could not move the cloned repository into the vault." "" ""); return 1
  fi
  rm -rf "$tmp"
  run_git config core.bare false || true
  PROFILE_STATE="ready"
  persist_clone_credentials "$url"
  write_runtime_exclude
  write_trash_exclude
  exclude_from_outer_profiles
  head_branch="$(git symbolic-ref --short -q HEAD || true)"
  local from_ref="HEAD"

  if ! git rev-parse --verify -q HEAD >/dev/null 2>&1; then
    # A missing remote HEAD can mean an empty repository or a deleted default
    # branch. In the latter case, offer an existing branch.
    if [ -z "$(git for-each-ref refs/remotes/origin 2>/dev/null)" ]; then
      collect_status_fields
      DATA=$(merge_data "$DATA" "$(obj_from_fields cloned "true" branch "$head_branch" empty "true" collisions "")")
      return 0
    fi
    local picked
    picked="$(pick_remote_branch "$branch")" || {
      collect_status_fields
      DATA=$(merge_data "$DATA" "$(obj_from_fields cloned "true" branch "" collisions "")")
      ERROR=$(err_json GIT_FAILED \
        "The repository is in the vault, but its default branch could not be determined: $(git for-each-ref --format='%(refname:short)' refs/remotes/origin | tr '\n' ' '). Choose one and set it in Termux with: git -C \"$NGB_REPO_DIR\" switch <branch>" "" "")
      return 1; }
    head_branch="$picked"
    git symbolic-ref HEAD "refs/heads/$head_branch"
    from_ref="refs/remotes/origin/$head_branch"
  fi

  # Check tracked paths for collisions relative to the actual vault, including
  # its config directory.
  local collisions="" f config_dir="" config_abs config_tracked=false
  config_abs="$(config_dir_of_runtime_dir "$NGB_RUNTIME_DIR")"
  if [ -n "$config_abs" ]; then
    case "$config_abs" in
      "$NGB_REPO_DIR"/*) config_dir="${config_abs#"$NGB_REPO_DIR"/}" ;;
    esac
  fi
  while IFS= read -r f; do
    [ -n "$f" ] || continue
    [ -e "$NGB_REPO_DIR/$f" ] && collisions="$collisions$f
"
    if [ -n "$config_dir" ]; then
      case "$f" in "$config_dir"/*) config_tracked=true ;; esac
    fi
  done < <(git ls-tree -r --name-only "$from_ref")

  # Reset only the index, then restore missing files from it. Existing vault
  # files remain as local changes that can be reviewed individually.
  local mrc=0
  materialize_from_ref "$from_ref" || mrc=$?
  if [ "$mrc" = "1" ]; then return 1; fi
  # Whatever the clone configured, make sure the branch tracks its remote: a
  # branch adopted after a dangling HEAD has no upstream yet, and without one
  # pull and push have nothing to talk to.
  git rev-parse --abbrev-ref "@{upstream}" >/dev/null 2>&1 || \
    git branch --set-upstream-to="origin/$head_branch" "$head_branch" >/dev/null 2>&1 || true
  # Stage existing vault contents for review, respecting the usual exclusions.
  local staged_existing=false
  if [ "$stage_existing" = "true" ]; then
    stage_all_except_protected && staged_existing=true
  fi
  if [ "$mrc" = "2" ]; then
    collect_status_fields
    DATA=$(merge_data "$DATA" "$(obj_from_fields cloned "true" branch "$head_branch" collisions "$collisions" stagedExisting "$staged_existing")")
    ERROR=$(err_json GIT_FAILED \
      "The repository is in the vault, but some of its files could not be written into the working tree. They are listed as deleted in the panel; 'discard' restores them." \
      "" "$(printf '%s' "$MATERIALIZE_ERR" | redact_url)")
    return 1
  fi
  # Check out the recorded submodule commits. A failed update can be retried
  # independently.
  local subs_ready="" p
  if [ -f .gitmodules ]; then
    if run_git_net submodule update --init --recursive; then
      subs_ready=true
      while IFS= read -r p; do [ -n "$p" ] && attach_submodule_branch "$p"; done < <(submodule_paths)
    else
      subs_ready=false
      log "CLONE submodules not checked out: $(printf '%s' "$GIT_ERR" | redact_url | tail -n 2 | tr '\n' ' ')"
    fi
  fi
  collect_status_fields
  DATA=$(merge_data "$DATA" "$(obj_from_fields \
    cloned "true" branch "$head_branch" collisions "$collisions" \
    configDirTracked "$config_tracked" previousGit "$STASHED_GIT" stagedExisting "$staged_existing" \
    submodulesReady "$subs_ready")")
}

# ---- request processing ------------------------------------------------------

process_request() {
  local req_file="$1"
  local id action token started
  started="$(date -u +%Y-%m-%dT%H:%M:%SZ)"

  # The six envelope fields in ONE jq process, NUL-separated (a string field
  # may hold anything the plugin put there, and only NUL cannot). Six separate
  # `jq -r` calls were six processes per request on the phone. The same jq
  # run is the parse check: an unparsable file yields nothing at all.
  local -a env_fields=()
  mapfile -d '' -t env_fields < <(jq -j '[.id, .action, .token, .profileId, .createdAt, (.timeoutSeconds // 90)]
      | map(if . == null then "" else tostring end) | map(. + "\u0000") | add' "$req_file" 2>/dev/null || true)
  if [ "${#env_fields[@]}" -ne 6 ]; then
    log "SKIP unparsable request file $(basename "$req_file")"
    mv "$req_file" "$DONE_DIR/" 2>/dev/null || rm -f "$req_file"
    return
  fi
  id="${env_fields[0]}"
  action="${env_fields[1]}"
  token="${env_fields[2]}"
  local claimed_profile="${env_fields[3]}" created="${env_fields[4]}" timeout_s="${env_fields[5]}"

  if ! valid_id "$id"; then
    log "SKIP request with invalid id"
    mv "$req_file" "$DONE_DIR/invalid-$(date +%s%N).json" 2>/dev/null || rm -f "$req_file"
    return
  fi
  if [ "$token" != "$NGB_TOKEN" ]; then
    log "AUTH failure for $id (action=$action)"
    write_result "$id" "$action" false 1 'null' "$(err_json AUTH "Pairing token mismatch. Re-run the installer or update the token in Obsidian settings." "" "")" "$started"
    mv "$req_file" "$DONE_DIR/" 2>/dev/null || rm -f "$req_file"
    return
  fi
  # The profile is decided by the request directory the file was found in, and
  # the token proves the sender knows THIS profile's secret. When the plugin
  # also names its profile, the two must agree: a request file copied from
  # another vault is a mistake (or a replay) and never runs here. The profile is
  # LOOKED UP, never taken from the request - no repoDir, no path, ever.
  if [ -n "$claimed_profile" ] && [ "$claimed_profile" != "$PROFILE_ID" ]; then
    log "PROFILE mismatch for $id (request claims $claimed_profile, this is $PROFILE_ID)"
    write_result "$id" "$action" false 1 'null' \
      "$(err_json BAD_REQUEST "This request belongs to a different vault (profile mismatch). Nothing was executed." "" "")" \
      "$started"
    mv "$req_file" "$DONE_DIR/" 2>/dev/null || rm -f "$req_file"
    return
  fi
  if [ -e "$CAN_DIR/$id" ]; then
    log "CANCELLED before start: $id ($action)"
    write_result "$id" "$action" false 1 'null' "$(err_json CANCELLED "Cancelled before execution." "" "")" "$started"
    mv "$req_file" "$DONE_DIR/" 2>/dev/null || rm -f "$req_file"
    return
  fi

  # Expiry guard: a request the plugin has long stopped waiting for must not
  # execute at an arbitrary later trigger (a days-old "sync" surprising the
  # user with a commit). Grace covers the documented manual-recovery run.
  # Unparsable timestamps fail OPEN (execute) so a broken clock cannot brick
  # the bridge; the plugin additionally writes a cancel flag on timeout.
  local created_s now_s
  [[ "$timeout_s" =~ ^[0-9]{1,5}$ ]] || timeout_s=90
  if [ -n "$created" ] && created_s="$(date -u -d "$created" +%s 2>/dev/null)"; then
    now_s="$(date -u +%s)"
    if [ $((now_s - created_s)) -gt $((timeout_s + NGB_EXPIRY_GRACE)) ]; then
      log "EXPIRED $id (action=$action created=$created timeout=${timeout_s}s)"
      write_result "$id" "$action" false 1 'null' \
        "$(err_json EXPIRED "Request expired before execution (created $created; the plugin stopped waiting long ago). Nothing was executed - run the operation again." "" "")" \
        "$started"
      mv "$req_file" "$DONE_DIR/" 2>/dev/null || rm -f "$req_file"
      return
    fi
  fi

  # A vault that is paired but not a repository yet answers only the actions
  # that create one; everything else would operate on nothing.
  if [ "$PROFILE_STATE" = "bootstrap" ] && ! bootstrap_action_allowed "$action"; then
    write_result "$id" "$action" false 1 'null' \
      "$(err_json REPO_MISSING "$PROFILE_UNHEALTHY_REASON Create a repository here, or clone one into it, first." "" "")" \
      "$started"
    log "SKIP $id ($action): profile $PROFILE_ID has no repository yet"
    mv "$req_file" "$DONE_DIR/" 2>/dev/null || rm -f "$req_file"
    json_cleanup
    return
  fi

  DATA='null'; ERROR='null'; NESTED_LEFT_OUT=""
  local ok=true ec=0
  # From here on stderr is streamed where the plugin can watch it. Started after
  # every rejection above, so a request that never ran leaves no stream to read.
  progress_begin "$id"
  # One visual break per request on an interactive terminal: a drain that
  # serves several queued requests otherwise reads as one run-on wall (v17).
  if [ "$NGB_INTERACTIVE" = 1 ]; then printf '\n%s\n' "$NGB_CI_SEP" >&2; fi
  progress_note "$action started"
  case "$action" in
    ping)                  action_ping || { ok=false; ec=1; } ;;
    status)                action_status || { ok=false; ec=1; } ;;
    verify-sparse-safety)  action_verify_sparse_safety "$req_file" || { ok=false; ec=1; } ;;
    sparse-reapply)        action_sparse_reapply || { ok=false; ec=1; } ;;
    diagnostics)           action_diagnostics || { ok=false; ec=1; } ;;
    fetch)                 action_fetch || { ok=false; ec=1; } ;;
    pull)                  action_pull "$req_file" || { ok=false; ec=1; } ;;
    commit)                action_commit "$req_file" || { ok=false; ec=1; } ;;
    push)                  action_push "$req_file" || { ok=false; ec=1; } ;;
    sync)                  action_sync "$req_file" || { ok=false; ec=1; } ;;
    repair-scan)           action_repair_scan || { ok=false; ec=1; } ;;
    repair-fetch-missing)  action_repair_fetch_missing "$req_file" || { ok=false; ec=1; } ;;
    repair-refetch)        action_repair_refetch || { ok=false; ec=1; } ;;
    repair-reset-upstream) action_repair_reset_upstream || { ok=false; ec=1; } ;;
    repair-drop-backup)    action_repair_drop_backup "$req_file" || { ok=false; ec=1; } ;;
    repair-stale-lock)     action_repair_stale_lock "$req_file" || { ok=false; ec=1; } ;;
    repair-triage)         action_repair_triage || { ok=false; ec=1; } ;;
    untrack-file)          action_untrack_file "$req_file" || { ok=false; ec=1; } ;;
    branch-list)           action_branch_list || { ok=false; ec=1; } ;;
    branch-create)         action_branch_create "$req_file" || { ok=false; ec=1; } ;;
    branch-switch)         action_branch_switch "$req_file" || { ok=false; ec=1; } ;;
    branch-delete)         action_branch_delete "$req_file" || { ok=false; ec=1; } ;;
    branch-merge)          action_branch_merge "$req_file" || { ok=false; ec=1; } ;;
    maintenance-scan)      action_maintenance_scan || { ok=false; ec=1; } ;;
    maintenance-prune)     action_maintenance_prune "$req_file" || { ok=false; ec=1; } ;;
    maintenance-repack)    action_maintenance_repack || { ok=false; ec=1; } ;;
    repo-shallow)          action_repo_shallow "$req_file" || { ok=false; ec=1; } ;;
    repo-unshallow)        action_repo_unshallow || { ok=false; ec=1; } ;;
    repair-deepen)         action_repair_deepen || { ok=false; ec=1; } ;;
    submodule-add)         action_submodule_add "$req_file" || { ok=false; ec=1; } ;;
    submodule-update)      action_submodule_update "$req_file" || { ok=false; ec=1; } ;;
    submodule-commit)      action_submodule_commit "$req_file" || { ok=false; ec=1; } ;;
    repo-partial-enable)   action_repo_partial_enable || { ok=false; ec=1; } ;;
    repo-partial-disable)  action_repo_partial_disable || { ok=false; ec=1; } ;;
    abort-merge)           action_abort_merge || { ok=false; ec=1; } ;;
    abort-rebase)          action_abort_rebase || { ok=false; ec=1; } ;;
    continue-rebase)       action_continue_rebase || { ok=false; ec=1; } ;;
    file-log)              action_file_log "$req_file" || { ok=false; ec=1; } ;;
    repo-log)              action_repo_log "$req_file" || { ok=false; ec=1; } ;;
    resolve-conflict)      action_resolve_conflict "$req_file" || { ok=false; ec=1; } ;;
    show-file-at-commit)   action_show_file_at_commit "$req_file" || { ok=false; ec=1; } ;;
    diff-file)             action_diff_file "$req_file" || { ok=false; ec=1; } ;;
    restore-file)          action_restore_file "$req_file" || { ok=false; ec=1; } ;;
    stage-file)            action_stage_file "$req_file" || { ok=false; ec=1; } ;;
    unstage-file)          action_unstage_file "$req_file" || { ok=false; ec=1; } ;;
    unstage-protected)     action_unstage_protected "$req_file" || { ok=false; ec=1; } ;;
    apply-patch)           action_apply_patch "$req_file" || { ok=false; ec=1; } ;;
    discard-file)          action_discard_file "$req_file" || { ok=false; ec=1; } ;;
    stage-all)             action_stage_all "$req_file" || { ok=false; ec=1; } ;;
    unstage-all)           action_unstage_all "$req_file" || { ok=false; ec=1; } ;;
    discard-all)           action_discard_all "$req_file" || { ok=false; ec=1; } ;;
    reset-all)             action_reset_all "$req_file" || { ok=false; ec=1; } ;;
    sparse-exclude-add)    action_sparse_exclude_add "$req_file" || { ok=false; ec=1; } ;;
    hide-outside-vault)    action_hide_outside_vault || { ok=false; ec=1; } ;;
    sparse-exclude-remove) action_sparse_exclude_remove "$req_file" || { ok=false; ec=1; } ;;
    repair-sparse-definition) action_repair_sparse_definition || { ok=false; ec=1; } ;;
    identity-drop-global)  action_identity_drop_global || { ok=false; ec=1; } ;;
    cred-helper-local-reset) action_cred_helper_local_reset || { ok=false; ec=1; } ;;
    exclude-add)           action_exclude_add "$req_file" || { ok=false; ec=1; } ;;
    exclude-remove)        action_exclude_remove "$req_file" || { ok=false; ec=1; } ;;
    exclude-list)          action_exclude_list || { ok=false; ec=1; } ;;
    gitignore-add)         action_gitignore_add "$req_file" || { ok=false; ec=1; } ;;
    gitignore-remove)      action_gitignore_remove "$req_file" || { ok=false; ec=1; } ;;
    gitignore-list)        action_gitignore_list || { ok=false; ec=1; } ;;
    check-ignore)          action_check_ignore "$req_file" || { ok=false; ec=1; } ;;
    init-repo)             action_init_repo "$req_file" || { ok=false; ec=1; } ;;
    set-remote)            action_set_remote "$req_file" || { ok=false; ec=1; } ;;
    clone-into-vault)      action_clone_into_vault "$req_file" || { ok=false; ec=1; } ;;
    remote-branches)       action_remote_branches "$req_file" || { ok=false; ec=1; } ;;
    push-check)            action_push_check || { ok=false; ec=1; } ;;
    adopt-remote)          action_adopt_remote "$req_file" || { ok=false; ec=1; } ;;
    *)
      ok=false; ec=1
      ERROR=$(err_json "BAD_REQUEST" "Action not allowed: $action" "" "")
      ;;
  esac
  [ "$ERROR" != "null" ] && ok=false

  # Refresh status even on failure because a pull can leave conflicts. Skip Git
  # queries until the profile has a repository.
  if [ "$ok" = false ] && [ "$PROFILE_STATE" = "ready" ]; then
    case "$action" in
      # Read-only, or already collecting status themselves.
      ping|status|diagnostics|verify-sparse-safety|file-log|repo-log|show-file-at-commit|diff-file|exclude-list|gitignore-list|check-ignore|branch-list|maintenance-scan|repair-triage) ;;
      *)
        error_data="$DATA"
        collect_status_fields
        [ "$error_data" != "null" ] && [ -n "$error_data" ] && DATA=$(merge_data "$error_data" "$DATA")
        ;;
    esac
  fi

  # The stream outlives the request on purpose: the plugin's "share the log"
  # bundle collects it afterwards, which is the whole point of having written
  # a long fetch's output down. The 24 h sweep below takes it.
  progress_note "$action finished (ok=$ok)"
  NGB_PROG_FILE=""
  if [ -n "$NESTED_LEFT_OUT" ]; then
    [ "$DATA" = "null" ] || [ -z "$DATA" ] && DATA='{}'
    DATA=$(merge_data "$DATA" "$(obj_from_fields nestedExcluded "$NESTED_LEFT_OUT")")
  fi

  [ "$ok" = true ] || ERROR="$(explain_promisor_failure "$ERROR")"
  write_result "$id" "$action" "$ok" "$ec" "$DATA" "$ERROR" "$started"
  log "DONE $id action=$action ok=$ok"
  json_cleanup
  mv "$req_file" "$DONE_DIR/" 2>/dev/null || rm -f "$req_file"
}

# ---- cleanup of old artifacts (24h retention) --------------------------------

cleanup_old() {
  find "$DONE_DIR" "$RES_DIR" "$CAN_DIR" -maxdepth 1 -type f -mmin +1440 -delete 2>/dev/null || true
  # Progress streams are kept past their request so the log bundle can pick them
  # up, which means nothing else would ever remove them.
  [ -n "$PROG_DIR" ] && find "$PROG_DIR" -maxdepth 1 -type f -mmin +1440 -delete 2>/dev/null || true
  # Reclaim abandoned clone directories only after ruling out another active
  # invocation.
  if [ -n "$NGB_RUNTIME_DIR" ] && [ -n "$(find "$NGB_RUNTIME_DIR/clone-tmp" -maxdepth 0 -mmin +1440 2>/dev/null)" ]; then
    log "CLEANUP removing an abandoned clone working directory"
    rm -rf "$NGB_RUNTIME_DIR/clone-tmp"
  fi
  # Backstop for orphaned retry markers (their request is long gone). Live
  # *.json in processing/ never accumulates: the recovery loop drains it on
  # every run (requeue once, then give up with a result).
  find "$PROC_DIR" -maxdepth 1 -type f -name '*.retried' -mmin +1440 -delete 2>/dev/null || true
}

# ---- main --------------------------------------------------------------------

# Only one runner instance may drain the queue: two triggers arriving close
# together previously processed the same request twice (visible as duplicate
# DONE lines in the log). mkdir is atomic, so it is a safe lock primitive.
acquire_lock() {
  local waited=0
  while ! mkdir "$LOCK_DIR" 2>/dev/null; do
    # Reclaim a lock left behind by a killed process (older than 10 minutes).
    if [ -n "$(find "$LOCK_DIR" -maxdepth 0 -mmin +10 2>/dev/null)" ]; then
      log "LOCK stale lock reclaimed"
      rm -rf "$LOCK_DIR"
      continue
    fi
    sleep 1
    waited=$((waited + 1))
    if [ "$waited" -ge 20 ]; then
      log "LOCK another runner is active; exiting without processing"
      exit 0
    fi
  done
  trap 'rm -rf "$LOCK_DIR"; json_cleanup' EXIT
}

acquire_lock

# Termux returns stdout in the RUN_COMMAND result. Keep the probe on one line so
# the companion can find it among other output.
[ "$NGB_INTERACTIVE" = 1 ] && echo "$NGB_CI_SEP"
echo "${NGB_CI_CYAN}NGB_RUNNER_VERSION=$RUNNER_VERSION${NGB_CI_OFF}"
[ "$NGB_INTERACTIVE" = 1 ] && echo "$NGB_CI_SEP"

# An interactive run has a person reading the terminal, so say what is about
# to happen and why git may ask questions. Non-interactive runs keep stdout to
# the single probe line above.
if [ "$NGB_INTERACTIVE" = 1 ]; then
  echo "-- Native Git Bridge: processing pending requests interactively."
  echo "-- git may ask for a username and a password (personal access token) below."
  echo "-- What you enter is saved for this repository and reused without asking."
fi

shopt -s nullglob

# Requests interrupted mid-flight (device killed Termux) are retried ONCE.
# A `.retried` marker enforces the cap: a request that reliably kills the
# runner must not requeue forever. Markers are removed on completion, on
# give-up, and (as a backstop) by the 24 h sweep.
recover_interrupted() {
  local stale rid ract
  for stale in "$PROC_DIR"/*.json; do
    if [ -e "$stale.retried" ]; then
      log "RECOVER giving up on $(basename "$stale") (already retried once)"
      rid=$(jq -r '.id // empty' "$stale" 2>/dev/null)
      ract=$(jq -r '.action // empty' "$stale" 2>/dev/null)
      if valid_id "$rid"; then
        write_result "$rid" "${ract:-unknown}" false 1 'null' \
          "$(err_json RUNNER_INTERNAL "The request was interrupted twice and will not be retried again (see runner.log)." "" "")" \
          "$(date -u +%Y-%m-%dT%H:%M:%SZ)"
      fi
      mv "$stale" "$DONE_DIR/" 2>/dev/null || rm -f "$stale"
      rm -f "$stale.retried"
      json_cleanup
    else
      : > "$stale.retried"
      log "RECOVER requeueing interrupted request $(basename "$stale")"
      mv "$stale" "$REQ_DIR/" 2>/dev/null || rm -f "$stale"
    fi
  done
}

# A profile whose repository is gone must never abort the whole run: its own
# queue is answered so the plugin in that vault stops waiting, and the other
# profiles are drained normally.
answer_unusable_profile() {
  local f id action token started
  started="$(date -u +%Y-%m-%dT%H:%M:%SZ)"
  for f in "$PROC_DIR"/*.json "$REQ_DIR"/*.json; do
    [ -e "$f" ] || continue
    id=$(jq -r '.id // empty' "$f" 2>/dev/null)
    action=$(jq -r '.action // empty' "$f" 2>/dev/null)
    token=$(jq -r '.token // empty' "$f" 2>/dev/null)
    if valid_id "$id" && [ "$token" = "$NGB_TOKEN" ]; then
      write_result "$id" "${action:-unknown}" false 1 'null' \
        "$(err_json "$PROFILE_UNHEALTHY_CODE" "$PROFILE_UNHEALTHY_REASON" "" "")" "$started"
    fi
    mv "$f" "$DONE_DIR/" 2>/dev/null || rm -f "$f"
    json_cleanup
  done
}

migrate_legacy_config

# --- pass 1: activate every profile, recover, count work -----------------------
PROFILE_FILES=()
HEALTHY_FILES=()
HEALTHY_REPOS=()
HEALTHY_CFGS=()
UNHEALTHY=0
TOTAL_PENDING=0
mapfile -t PROFILE_FILES < <(list_profile_files)
if [ "${#PROFILE_FILES[@]}" -eq 0 ]; then
  log "RUN no profiles configured (run install.sh for a vault)"
fi
for conf in "${PROFILE_FILES[@]}"; do
  if activate_profile "$conf"; then
    HEALTHY_FILES+=("$conf")
    # Only a real repository takes part in the nested-vault exclusion: a vault
    # that is merely paired must not disappear from the outer repository's
    # status before it becomes a repository of its own.
    if [ "$PROFILE_STATE" = "ready" ]; then
      HEALTHY_REPOS+=("$NGB_REPO_DIR")
      HEALTHY_CFGS+=("$(config_dir_of_runtime_dir "$NGB_RUNTIME_DIR")")
    fi
    recover_interrupted
    pending=("$REQ_DIR"/*.json)
    TOTAL_PENDING=$((TOTAL_PENDING + ${#pending[@]}))
  else
    UNHEALTHY=1
    log "PROFILE ${PROFILE_ID:-$(basename "$conf")} unusable: $PROFILE_UNHEALTHY_REASON"
    [ -d "$REQ_DIR" ] && answer_unusable_profile
  fi
done

# --- discovery: only when idle or when something is broken ---------------------
# An idle trigger is the signal that a vault we cannot see asked for something -
# typically a new vault requesting a profile. A missing repository may simply
# have been moved. Both are answered by one scan of shared storage; a run with
# real work to do never pays for it.
if [ "${NGB_DISCOVER:-}" = "1" ] || [ "$UNHEALTHY" = 1 ] || [ "$TOTAL_PENDING" -eq 0 ]; then
  # Cross-profile work: log it next to the profiles, not into whichever vault
  # happened to be activated last.
  LOG_FILE="$NGB_CONFIG_DIR/runner.log"
  mapfile -t MARKERS < <(scan_runtime_files)
  if [ "${#MARKERS[@]}" -gt 0 ]; then
    relocate_profiles "${MARKERS[@]}"
    adopt_claims "${MARKERS[@]}"
  fi
  # Re-activate: relocation and adoption may have added or moved work.
  HEALTHY_FILES=()
  HEALTHY_REPOS=()
  HEALTHY_CFGS=()
  mapfile -t PROFILE_FILES < <(list_profile_files)
  for conf in "${PROFILE_FILES[@]}"; do
    if activate_profile "$conf"; then
      HEALTHY_FILES+=("$conf")
      if [ "$PROFILE_STATE" = "ready" ]; then
        HEALTHY_REPOS+=("$NGB_REPO_DIR")
        HEALTHY_CFGS+=("$(config_dir_of_runtime_dir "$NGB_RUNTIME_DIR")")
      fi
      recover_interrupted
    fi
  done
fi

# Nested vaults: exclude every inner repository from its outer one (local only).
# Runs after discovery so a freshly adopted inner vault is handled immediately.
LOG_FILE="$NGB_CONFIG_DIR/runner.log"
for i in "${!HEALTHY_REPOS[@]}"; do
  for j in "${!HEALTHY_REPOS[@]}"; do
    [ "$i" = "$j" ] && continue
    case "${HEALTHY_REPOS[$j]}" in
      "${HEALTHY_REPOS[$i]}"/*) ensure_nested_exclusion "${HEALTHY_REPOS[$i]}" "${HEALTHY_REPOS[$j]}" "${HEALTHY_CFGS[$j]}" ;;
    esac
  done
  exclude_from_unpaired_outer "${HEALTHY_REPOS[$i]}" "${HEALTHY_CFGS[$i]}"
done

# Request IDs start with UTC timestamps. Drain the oldest requests across all
# queues and defer overflow to the next trigger.
DRAIN_PASS=0
while :; do
  DRAIN_PASS=$((DRAIN_PASS + 1))
  QUEUE=()
  for conf in "${HEALTHY_FILES[@]}"; do
    read_profile_file "$conf" || continue
    for f in "$P_RUNTIME"/requests/*.json; do
      [ -e "$f" ] || continue
      QUEUE+=("$(printf '%s\t%s\t%s' "${f##*/}" "$conf" "$f")")
    done
  done

  if [ "${#QUEUE[@]}" -eq 0 ]; then
    # Into every vault's log, not only the store's (see log_every_profile):
    # LOG_FILE points at the store here, and the plugin reads its own vault's
    # runner.log. A trigger that arrives and finds nothing is evidence, and it
    # has to land where the log bundle looks.
    [ "$DRAIN_PASS" -eq 1 ] && log_every_profile "RUN no pending requests"
    break
  fi
  [ "$DRAIN_PASS" -gt 1 ] && log "RUN pass $DRAIN_PASS: ${#QUEUE[@]} request(s) arrived while draining"
  mapfile -t SORTED < <(printf '%s\n' "${QUEUE[@]}" | sort)
  ACTIVE_CONF=""
  for entry in "${SORTED[@]}"; do
    IFS=$'\t' read -r _reqname conf f <<< "$entry"
    if [ "$conf" != "$ACTIVE_CONF" ]; then
      activate_profile "$conf" || { log "SKIP profile $conf became unusable mid-run"; ACTIVE_CONF=""; continue; }
      ACTIVE_CONF="$conf"
    fi
    # Claim atomically: if another process took it first, mv fails and we skip.
    claimed="$PROC_DIR/${f##*/}"
    if mv "$f" "$claimed" 2>/dev/null; then
      process_request "$claimed"
      rm -f "$claimed.retried"   # completed: forget any interruption marker
    else
      log "SKIP $(basename "$f") already claimed"
    fi
  done
  if [ "$DRAIN_PASS" -ge 10 ]; then
    log "RUN rescan budget exhausted; anything still queued waits for the next trigger"
    break
  fi
done

for conf in "${HEALTHY_FILES[@]}"; do
  activate_profile "$conf" >/dev/null 2>&1 || continue
  cleanup_old
done
json_cleanup
[ "$NGB_INTERACTIVE" = 1 ] && echo "-- ${NGB_CI_GREEN}Done${NGB_CI_OFF}. Return to Obsidian; the result is picked up there."
exit 0
