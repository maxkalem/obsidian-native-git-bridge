"use strict";
var __defProp = Object.defineProperty;
var __getOwnPropDesc = Object.getOwnPropertyDescriptor;
var __getOwnPropNames = Object.getOwnPropertyNames;
var __hasOwnProp = Object.prototype.hasOwnProperty;
var __export = (target, all) => {
  for (var name in all)
    __defProp(target, name, { get: all[name], enumerable: true });
};
var __copyProps = (to, from, except, desc) => {
  if (from && typeof from === "object" || typeof from === "function") {
    for (let key of __getOwnPropNames(from))
      if (!__hasOwnProp.call(to, key) && key !== except)
        __defProp(to, key, { get: () => from[key], enumerable: !(desc = __getOwnPropDesc(from, key)) || desc.enumerable });
  }
  return to;
};
var __toCommonJS = (mod) => __copyProps(__defProp({}, "__esModule", { value: true }), mod);

// src/main.ts
var main_exports = {};
__export(main_exports, {
  abortMergeFailure: () => abortMergeFailure,
  compareVersions: () => compareVersions,
  default: () => NativeGitBridgePlugin,
  describeLockAge: () => describeLockAge,
  failureDetail: () => failureDetail,
  streamAction: () => streamAction
});
module.exports = __toCommonJS(main_exports);
var import_obsidian20 = require("obsidian");

// src/ops/selfUpdate.ts
function readBuildStamp(mainJs) {
  const stamp = /^var BUILD_STAMP = (?:true \? )?"(\d{6}\.\d{7})"/m.exec(mainJs);
  if (stamp) return stamp[1] ?? null;
  return /^Build: (\d{6}\.\d{7})\r?$/m.exec(mainJs.slice(0, 400))?.[1] ?? null;
}
function compareBuilds(running, onDisk) {
  if (onDisk === null || !/^\d{6}\.\d{7}$/.test(running)) return { kind: "unknown" };
  if (onDisk === running) return { kind: "same" };
  return { kind: "differs", running, onDisk, newer: onDisk > running };
}
function mayReloadNow(state) {
  return state.requestsInFlight === 0 && !state.operationActive;
}

// src/constants.ts
var PLUGIN_ID = "native-git-bridge";
var PROTOCOL_VERSION = 1;
var BUILD_STAMP = true ? "261220.0533748" : "dev";
var RUNNER_MIN_VERSION = 12;
var RUNNER_SHIPPED_VERSION = 18;
var COMPANION_MIN_VERSION = "0.4.1";
var EMPTY_TREE_HASH = "4b825dc642cb6eb9a060e54bf8d69288fbee4904";
var DEFAULT_PROTECTED_PATHS = [];
var RUNTIME_DIR_NAME = "runtime";
var REQUESTS_DIR = "requests";
var RESULTS_DIR = "results";
var CANCEL_DIR = "cancel";
var DONE_DIR = "done";
var PROGRESS_DIR = "progress";
var POLL_INTERVAL_MS = 400;
var PROGRESS_LOOK_MS = 5e3;
var SELF_UPDATE_CHECK_SECONDS = 300;
var NETWORK_WAIT_CAP_SECONDS = 3600;
var DIRECT_WAIT_GRACE_MS = 1e4;
var DEFAULT_TIMEOUT_SECONDS = 90;
var ACTION_TIMEOUT_SECONDS = {
  // Allow an hour for a full clone. A real
  // vault outlives fifteen minutes on a phone connection, and the interactive
  // credential route adds the time a person takes to paste the command and
  // answer git's prompts. The runner's own NGB_CLONE_TIMEOUT matches.
  "clone-into-vault": 3600,
  "adopt-remote": 900,
  // The repair steps. Each ends with `git fsck --connectivity-only`, which is
  // minutes on a vault of real size, so none of them fits the ordinary 90 s.
  // The two fetch steps get the clone-sized budget: the refetch downloads the
  // whole history, and the targeted fetch is cheap on the wire but still pays
  // for the fsck that verifies it.
  "repair-scan": 600,
  "repair-fetch-missing": 900,
  "repair-refetch": 900,
  "repair-reset-upstream": 300,
  // Repacking rewrites reachable objects and needs a larger budget than a
  // count-objects scan.
  "maintenance-scan": 300,
  "maintenance-prune": 600,
  "maintenance-repack": 3600,
  // Footprint changes. Shallowing transfers almost nothing (the history is
  // already here); unshallow and partial-disable download history or content
  // wholesale; partial-enable may shed and prefetch, both long on a real vault.
  "repo-shallow": 900,
  "repo-unshallow": 1800,
  // Up to seven deepening fetches, each of commits only on a partial clone.
  "repair-deepen": 1800,
  // A submodule is a clone of its own, and an update may fetch several.
  "submodule-add": 1800,
  "submodule-update": 1800,
  "repo-partial-enable": 1800,
  "repo-partial-disable": 1800
};
var NETWORK_ACTIONS = /* @__PURE__ */ new Set(["fetch", "pull", "push", "sync"]);
var MIN_NETWORK_TIMEOUT_SECONDS = 120;
function timeoutSecondsFor(action, settingSeconds) {
  const fixed = ACTION_TIMEOUT_SECONDS[action];
  if (fixed !== void 0) return fixed;
  const base = Number.isFinite(settingSeconds) && settingSeconds > 0 ? Math.floor(settingSeconds) : DEFAULT_TIMEOUT_SECONDS;
  return NETWORK_ACTIONS.has(action) ? Math.max(base, MIN_NETWORK_TIMEOUT_SECONDS) : base;
}
var RESULT_RETENTION_MS = 24 * 60 * 60 * 1e3;
var STALE_LOCK_MS = 30 * 60 * 1e3;
var DISPLAY_OUTPUT_LIMIT = 100 * 1024;
var LOG_MAX_ENTRIES = 200;
var LONG_OPERATION_SECONDS = 30;
var SPARSE_SAFETY_WARNING = "Sparse checkout safety check failed. The excluded directories appear as Git changes. No commit or push was performed.";
var STORAGE_PREFIX = "ngb:v1";
var REPO_URL = "https://github.com/maxkalem/obsidian-native-git-bridge";
function bootstrapCommand(pluginVersion, vaultPath, repoPath, vaultName) {
  const base = /^\d+\.\d+\.\d+$/.test(pluginVersion) ? `${REPO_URL}/releases/download/${pluginVersion}` : `${REPO_URL}/releases/latest/download`;
  const cmd = `curl -fsSL ${base}/bootstrap.sh | NGB_VERSION=${pluginVersion} bash -s --`;
  const args = installerArguments(vaultPath, repoPath, vaultName);
  return args ? `${cmd} ${args}` : cmd;
}
function installerArguments(vaultPath, repoPath, vaultName) {
  if (!vaultPath) return vaultName ? `--vault-name "${vaultName.replace(/"/g, "")}"` : "";
  if (repoPath && repoPath !== vaultPath) return `"${repoPath}" --vault "${vaultPath}"`;
  return `"${vaultPath}"`;
}
function bootstrapCommandLocal(vaultPath, configDir, repoPath) {
  const base = `${vaultPath}/${configDir}/plugins/${PLUGIN_ID}/termux`;
  return `bash "${base}/bootstrap.sh" ${installerArguments(vaultPath, repoPath)}`;
}
var PAIRING_FILE = "pairing.json";
var CLAIM_FILE = "claim.json";
var PAIRING_REFUSED_FILE = "pairing-refused.json";
var SETUP_FILE = "setup.json";
var PROFILE_MARKER_FILE = "profile.json";
var PAIRING_WAIT_MS = 2e4;
var COMPANION_SETUP_URI = "nativegitbridge://setup";
var COMPANION_RELEASES_URL = "https://github.com/maxkalem/obsidian-native-git-bridge/releases/latest";
var COMPANION_OPEN_TERMUX_URI = "nativegitbridge://open-termux";
var COMPANION_DOWNLOAD_APK_URI = "nativegitbridge://download-apk";
function releaseTagUrl(version) {
  return `https://github.com/maxkalem/obsidian-native-git-bridge/releases/tag/${version}`;
}
var TERMUX_SITE_URL = "https://termux.dev";
var TERMUX_FDROID_URL = "https://f-droid.org/packages/com.termux/";
var COMPANION_GET_TERMUX_URI = "nativegitbridge://get-termux";
var RUNNER_OUTDATED_HINT = "The Termux runner script is outdated. Updating the plugin does not update it: re-run the install command in Termux (Settings -> Native Git Bridge -> Copy command & open Termux, or the 'Set up Termux' button in the companion app).";
var DESKTOP_GIT_PATH_KEY = "desktop-git-path";
var DESKTOP_LAYOUT_KEY = "desktop-repo-layout";
var PUSH_DENIED_KEY = "push-denied-remote";
var PUSH_OK_KEY = "push-ok-remote";

// src/types.ts
var ACTION_MIN_RUNNER = /* @__PURE__ */ new Map([
  ["sparse-exclude-add", 4],
  ["sparse-exclude-remove", 4],
  ["exclude-add", 4],
  ["exclude-remove", 4],
  ["exclude-list", 4],
  ["repo-log", 5],
  ["resolve-conflict", 6],
  ["discard-all", 8],
  ["reset-all", 8],
  ["init-repo", 11],
  ["set-remote", 11],
  ["clone-into-vault", 11],
  ["adopt-remote", 11],
  ["abort-rebase", 11],
  ["continue-rebase", 11],
  ["unstage-protected", 11],
  ["apply-patch", 12],
  ["repair-scan", 13],
  ["repair-fetch-missing", 13],
  ["repair-refetch", 13],
  ["repair-reset-upstream", 13],
  ["repair-drop-backup", 13],
  ["untrack-file", 14],
  ["maintenance-scan", 14],
  ["maintenance-prune", 14],
  ["maintenance-repack", 14],
  ["repo-shallow", 14],
  ["repo-unshallow", 14],
  ["repo-partial-enable", 14],
  ["repo-partial-disable", 14],
  ["repair-stale-lock", 15],
  ["repair-sparse-definition", 16],
  ["identity-drop-global", 16],
  ["cred-helper-local-reset", 16],
  ["repair-triage", 16],
  ["gitignore-list", 18],
  ["check-ignore", 18],
  ["branch-list", 18],
  ["branch-create", 18],
  ["branch-switch", 18],
  ["branch-delete", 18],
  ["branch-merge", 18],
  ["gitignore-add", 18],
  ["gitignore-remove", 18],
  ["hide-outside-vault", 18],
  ["remote-branches", 18],
  ["push-check", 18],
  ["repair-deepen", 18],
  ["submodule-add", 18],
  ["submodule-update", 18],
  ["submodule-commit", 18]
]);
var MUTATING_ACTIONS = /* @__PURE__ */ new Set([
  "branch-create",
  "branch-switch",
  "branch-delete",
  "branch-merge",
  "sparse-reapply",
  "pull",
  "commit",
  "push",
  "sync",
  "restore-file",
  "abort-merge",
  "repair-scan",
  "repair-fetch-missing",
  "repair-refetch",
  "repair-reset-upstream",
  "repair-drop-backup",
  "stage-file",
  "unstage-file",
  "discard-file",
  "stage-all",
  "unstage-all",
  "resolve-conflict",
  "discard-all",
  "reset-all",
  "init-repo",
  "set-remote",
  "clone-into-vault",
  "adopt-remote",
  "abort-rebase",
  "continue-rebase",
  "unstage-protected",
  "apply-patch",
  "untrack-file",
  "maintenance-prune",
  "maintenance-repack",
  "repo-shallow",
  "repo-unshallow",
  "repair-deepen",
  "submodule-add",
  "submodule-update",
  "submodule-commit",
  "repo-partial-enable",
  "repo-partial-disable",
  "repair-stale-lock",
  "repair-sparse-definition",
  "identity-drop-global",
  "cred-helper-local-reset",
  // .gitignore is a TRACKED file, so a change to it travels to every other
  // device: a mutation in every sense the operation lock exists for.
  "gitignore-add",
  "gitignore-remove",
  // Rewrites the sparse definition and reapplies it, like sparse-exclude-add.
  "hide-outside-vault"
]);

// src/git/commitMessage.ts
var DEFAULT_COMMIT_TEMPLATE = "Update {{date}}";
var DEFAULT_COMMIT_DATE_FORMAT = "YYYY-MM-DD HH:mm:ss";
var DEFAULT_SYNC_ON_CLOSE_TEMPLATE = "vault sync on close (native git bridge)";
var DEFAULT_AUTO_COMMIT_TEMPLATE = "vault auto commit (native git bridge)";
var DEFAULT_SYNC_TEMPLATE = "vault sync (native git bridge)";
var DEFAULT_COMMIT_TEMPLATES = [
  DEFAULT_COMMIT_TEMPLATE,
  DEFAULT_SYNC_TEMPLATE,
  DEFAULT_SYNC_ON_CLOSE_TEMPLATE,
  DEFAULT_AUTO_COMMIT_TEMPLATE
];
var TEMPLATE_VARIABLES = [
  {
    token: "{{date}}",
    description: "The current date and time in this device's timezone, formatted per the '{{date}} format' setting (default YYYY-MM-DD HH:mm:ss)."
  }
];
function formatCommitDate(fmt, d) {
  const p2 = (n2) => String(n2).padStart(2, "0");
  return fmt.replace(/YYYY/g, String(d.getFullYear())).replace(/YY/g, p2(d.getFullYear() % 100)).replace(/MM/g, p2(d.getMonth() + 1)).replace(/DD/g, p2(d.getDate())).replace(/HH/g, p2(d.getHours())).replace(/mm/g, p2(d.getMinutes())).replace(/ss/g, p2(d.getSeconds()));
}
function renderCommitTemplate(template, fmt, now = /* @__PURE__ */ new Date()) {
  return template.split("{{date}}").join(formatCommitDate(fmt, now));
}
function pushRecentMessage(recents, msg, max) {
  const m = msg.trim();
  const capped = Math.max(0, max);
  if (m === "") return recents.slice(0, capped);
  return [m, ...recents.filter((r) => r !== m)].slice(0, capped);
}

// src/settings/DeviceLocalSettingsStore.ts
var ROWS_PER_GROUP_CHOICES = [10, 20, 30, 50, 100, 250, 1e3];
var DEFAULT_ROWS_PER_GROUP_SETTING = 30;
var DIFF_LIMIT_CHOICES_KB = [50, 100, 200, 500, 1024];
var DEFAULT_DIFF_LIMIT_KB = 100;
var DIFF_LIMIT_ABSOLUTE_MAX_KB = 4096;
var CURRENT_SCHEMA_VERSION = 1;
var DEFAULT_DEVICE_SETTINGS = {
  schemaVersion: CURRENT_SCHEMA_VERSION,
  // On from the start. Kept in this device's
  // own storage like every field here, so one device switching it off does
  // not switch it off anywhere else.
  enabledOnThisDevice: true,
  termuxIntegrationEnabled: false,
  repoPathHint: "",
  vaultInRepo: "",
  repoInVault: "",
  authToken: "",
  profileId: "",
  protectedPaths: [...DEFAULT_PROTECTED_PATHS],
  derivedProtectedPaths: [],
  autoProtectSparse: true,
  opTimeoutSeconds: DEFAULT_TIMEOUT_SECONDS,
  onOpenAction: "nothing",
  autoSyncOnClose: false,
  // 15 by default, and a tick with nothing
  // local to send is declined before it reaches Termux (`localWorkPending`),
  // which is what makes a default other than 0 affordable.
  periodicSyncMinutes: 15,
  minAutoSyncIntervalMinutes: 15,
  // GitHub refuses a file above 100 MB and a push above 2 GB.
  largeFileWarnMb: 100,
  largeCommitWarnMb: 2e3,
  wifiOnly: false,
  skipOnLowBattery: false,
  reloadWhenUpdatedOnDisk: false,
  companionUriTemplate: "nativegitbridge://run?id={id}",
  showSuccessModals: false,
  notificationMode: "notice",
  suppressObsidianGitWarning: false,
  menuGitignore: true,
  menuSparse: true,
  menuExclude: true,
  deleteUntrackedPermanently: false,
  rowsPerGroup: DEFAULT_ROWS_PER_GROUP_SETTING,
  recentCommitMessagesMax: 10,
  syncOnCloseTemplate: DEFAULT_SYNC_ON_CLOSE_TEMPLATE,
  autoCommitTemplate: DEFAULT_AUTO_COMMIT_TEMPLATE,
  syncTemplate: DEFAULT_SYNC_TEMPLATE,
  statusRefreshSeconds: 0,
  diffLimitKb: DEFAULT_DIFF_LIMIT_KB,
  previousRepoRemindedAt: 0,
  previousRepoDismissed: [],
  shallowDepth: 100,
  partialOfferShown: false,
  allowPull: true,
  allowCommit: true,
  allowPush: true
};
var DeviceLocalSettingsStore = class {
  constructor(backend, scopeId) {
    this.backend = backend;
    this.scopeId = scopeId;
    this.memory = /* @__PURE__ */ new Map();
    this.volatile = false;
    if (!backend) this.volatile = true;
  }
  get isVolatile() {
    return this.volatile;
  }
  key(suffix2 = "settings") {
    return `${STORAGE_PREFIX}:${this.scopeId}:${suffix2}`;
  }
  rawGet(key) {
    if (!this.volatile && this.backend) {
      try {
        return this.backend.getItem(key);
      } catch {
        this.volatile = true;
      }
    }
    return this.memory.get(key) ?? null;
  }
  rawSet(key, value) {
    if (!this.volatile && this.backend) {
      try {
        this.backend.setItem(key, value);
        return;
      } catch {
        this.volatile = true;
      }
    }
    this.memory.set(key, value);
  }
  rawRemove(key) {
    if (!this.volatile && this.backend) {
      try {
        this.backend.removeItem(key);
      } catch {
        this.volatile = true;
      }
    }
    this.memory.delete(key);
  }
  /** Read settings, merging defaults and migrating older schemas. */
  read() {
    const raw = this.rawGet(this.key());
    if (raw === null) return freshDefaults();
    let parsed;
    try {
      parsed = JSON.parse(raw);
    } catch {
      this.rawSet(this.key("corrupt"), raw);
      return freshDefaults();
    }
    return this.migrate(parsed);
  }
  /** Shallow-merge a patch and persist; returns the new settings. */
  write(patch) {
    const next = { ...this.read(), ...patch, schemaVersion: CURRENT_SCHEMA_VERSION };
    this.rawSet(this.key(), JSON.stringify(next));
    return next;
  }
  reset() {
    this.rawRemove(this.key());
  }
  /** Migration entry point; extend per schema bump. */
  migrate(parsed) {
    const obj = typeof parsed === "object" && parsed !== null ? parsed : {};
    const merged = {
      ...freshDefaults(),
      ...pickKnown(obj),
      schemaVersion: CURRENT_SCHEMA_VERSION
    };
    if (!Array.isArray(merged.protectedPaths) || merged.protectedPaths.some((p) => typeof p !== "string")) {
      merged.protectedPaths = [...DEFAULT_PROTECTED_PATHS];
    }
    if (!Array.isArray(merged.derivedProtectedPaths) || merged.derivedProtectedPaths.some((p) => typeof p !== "string")) {
      merged.derivedProtectedPaths = [];
    }
    if (!Array.isArray(merged.previousRepoDismissed) || merged.previousRepoDismissed.some((p) => typeof p !== "string")) {
      merged.previousRepoDismissed = [];
    }
    return merged;
  }
  /** Generic scoped value access for auxiliary device-local state (log, operation markers). */
  getValue(suffix2) {
    return this.rawGet(this.key(suffix2));
  }
  setValue(suffix2, value) {
    this.rawSet(this.key(suffix2), value);
  }
  removeValue(suffix2) {
    this.rawRemove(this.key(suffix2));
  }
};
function freshDefaults() {
  return { ...DEFAULT_DEVICE_SETTINGS, protectedPaths: [...DEFAULT_DEVICE_SETTINGS.protectedPaths] };
}
function pickKnown(obj) {
  const out2 = {};
  for (const k of Object.keys(DEFAULT_DEVICE_SETTINGS)) {
    const defVal = DEFAULT_DEVICE_SETTINGS[k];
    if (k in obj && typeof obj[k] === typeof defVal && Array.isArray(obj[k]) === Array.isArray(defVal)) {
      out2[k] = obj[k];
    }
  }
  return out2;
}

// src/settings/SettingsTab.ts
var import_obsidian4 = require("obsidian");

// src/settings/pathValidation.ts
function hasControlChars(s) {
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    if (c <= 31 || c === 127) return true;
  }
  return false;
}
function validateRepoRelativePath(input) {
  if (typeof input !== "string") return { ok: false, reason: "Not a string." };
  let p = input.trim();
  if (p === "") return { ok: false, reason: "Empty path." };
  if (hasControlChars(p)) return { ok: false, reason: "Control characters are not allowed." };
  p = p.replace(/\\/g, "/");
  if (/^[A-Za-z]:/.test(p)) return { ok: false, reason: "Absolute (drive) paths are not allowed." };
  if (p.startsWith("/")) return { ok: false, reason: "Absolute paths are not allowed." };
  if (p.startsWith("~")) return { ok: false, reason: "Home-relative paths are not allowed." };
  if (p.startsWith(":")) return { ok: false, reason: "Paths must not start with ':' (git pathspec magic)." };
  p = p.replace(/\/{2,}/g, "/");
  while (p.startsWith("./")) p = p.slice(2);
  p = p.replace(/\/+$/, "");
  if (p === "" || p === ".") return { ok: false, reason: "Path resolves to the repository root." };
  const segments = p.split("/");
  if (segments.some((s) => s === "..")) return { ok: false, reason: "Path traversal ('..') is not allowed." };
  if (segments.some((s) => s === "")) return { ok: false, reason: "Empty path segment." };
  if (segments.some((s) => s.toLowerCase() === ".git"))
    return { ok: false, reason: "Paths inside .git are not allowed." };
  return { ok: true, normalized: p };
}
function validateProtectedPaths(inputs) {
  const out2 = [];
  for (const raw of inputs) {
    const r = validateRepoRelativePath(raw);
    if (!r.ok) return { ok: false, reason: r.reason, offending: raw };
    if (!out2.includes(r.normalized)) out2.push(r.normalized);
  }
  return { ok: true, normalized: out2 };
}
function isValidRequestId(s) {
  return /^r-[0-9A-Za-z.TZ:-]{1,64}$/.test(s) && !s.includes("..");
}

// src/ui/modals.ts
var import_obsidian2 = require("obsidian");

// src/ui/copyable.ts
var import_obsidian = require("obsidian");
function addCopyButton(parent, getText, label2 = "Copy", noticeText = "Copied to clipboard.") {
  const btn = parent.createEl("button", { cls: "ngb-copy-btn" });
  const iconEl = btn.createSpan();
  (0, import_obsidian.setIcon)(iconEl, "copy");
  btn.createSpan({ text: ` ${label2}` });
  btn.addEventListener("click", () => {
    void (async () => {
      try {
        await navigator.clipboard.writeText(getText());
        new import_obsidian.Notice(noticeText);
      } catch {
        new import_obsidian.Notice("Could not access the clipboard.");
      }
    })();
  });
  return btn;
}

// src/git/submodules.ts
function parseSubmoduleStatus(text) {
  if (text === void 0 || text.trim() === "") return [];
  const out2 = [];
  for (const raw of text.split(/\r?\n/)) {
    if (raw.length < 3) continue;
    const flag = raw[0];
    const rest = raw.slice(1);
    const sp = rest.indexOf(" ");
    if (sp <= 0) continue;
    const commit = rest.slice(0, sp);
    if (!/^[0-9a-f]{7,64}$/.test(commit)) continue;
    let path = rest.slice(sp + 1).replace(/ \([^()]*\)$/, "");
    if (path === "") continue;
    path = path.replace(/\/+$/, "");
    const state = flag === "-" ? "not-checked-out" : flag === "+" ? "other-commit" : flag === "U" ? "conflict" : "current";
    out2.push({ path, state, commit, changedInside: false, newInside: false });
  }
  return out2;
}
function parseSubField(sub) {
  if (sub === void 0 || sub.length !== 4 || sub[0] !== "S") return void 0;
  return { commitChanged: sub[1] === "C", changedInside: sub[2] === "M", newInside: sub[3] === "U" };
}
function withEntryFlags(subs, entries) {
  const flags = /* @__PURE__ */ new Map();
  for (const e of entries) if (e.submodule) flags.set(e.path.replace(/\/+$/, ""), e.submodule);
  return subs.map((s) => {
    const f = flags.get(s.path);
    return f ? { ...s, changedInside: f.changedInside, newInside: f.newInside } : s;
  });
}
function submoduleAt(subs, path) {
  if (!subs || subs.length === 0) return void 0;
  const p = path.replace(/\/+$/, "");
  return subs.find((s) => s.path === p);
}
function describeSubmodule(s) {
  const parts = [];
  if (s.state === "not-checked-out") parts.push("not downloaded yet");
  else if (s.state === "other-commit") parts.push("at a different version than the vault records");
  else if (s.state === "conflict") parts.push("in a merge conflict");
  if (s.changedInside) parts.push("notes changed inside");
  if (s.newInside) parts.push("new notes inside");
  return parts.length === 0 ? "up to date" : parts.join(", ");
}
function needsUpdate(s) {
  return s.state === "not-checked-out" || s.state === "other-commit";
}

// src/git/parsers.ts
function unquoteGitPath(raw) {
  if (raw.length < 2 || !raw.startsWith('"') || !raw.endsWith('"')) return raw;
  const inner = raw.slice(1, -1);
  const bytes = [];
  const enc = new TextEncoder();
  let i = 0;
  while (i < inner.length) {
    const c = inner[i];
    if (c !== "\\") {
      for (const b of enc.encode(c)) bytes.push(b);
      i++;
      continue;
    }
    const n2 = inner[i + 1];
    if (n2 === void 0) break;
    const simple = {
      a: 7,
      b: 8,
      f: 12,
      n: 10,
      r: 13,
      t: 9,
      v: 11,
      "\\": 92,
      '"': 34
    };
    if (simple[n2] !== void 0) {
      bytes.push(simple[n2]);
      i += 2;
      continue;
    }
    if (n2 >= "0" && n2 <= "7") {
      let oct = "";
      let j = i + 1;
      while (j < inner.length && oct.length < 3) {
        const d = inner[j];
        if (d < "0" || d > "7") break;
        oct += d;
        j++;
      }
      bytes.push(parseInt(oct, 8) & 255);
      i = j;
      continue;
    }
    for (const b of enc.encode(n2)) bytes.push(b);
    i += 2;
  }
  return new TextDecoder("utf-8", { fatal: false }).decode(new Uint8Array(bytes));
}
function parseStatusPorcelainV2(text) {
  const s = {
    ahead: 0,
    behind: 0,
    detached: false,
    staged: [],
    unstaged: [],
    untracked: [],
    conflicted: []
  };
  for (const rawLine of text.split("\n")) {
    const line = rawLine.replace(/\r$/, "");
    if (line === "") continue;
    if (line.startsWith("# branch.oid ")) {
      const v = line.slice("# branch.oid ".length);
      if (v !== "(initial)") s.oid = v;
    } else if (line.startsWith("# branch.head ")) {
      const v = line.slice("# branch.head ".length);
      if (v === "(detached)") s.detached = true;
      else s.branch = v;
    } else if (line.startsWith("# branch.upstream ")) {
      s.upstream = line.slice("# branch.upstream ".length);
    } else if (line.startsWith("# branch.ab ")) {
      const m = /\+(\d+) -(\d+)/.exec(line);
      if (m) {
        s.ahead = parseInt(m[1], 10);
        s.behind = parseInt(m[2], 10);
      }
    } else if (line.startsWith("1 ")) {
      const parts = splitN(line, " ", 8);
      if (parts.length === 9) {
        const xy = parts[1];
        pushEntry(s, {
          path: unquoteGitPath(parts[8]),
          index: xy[0] ?? ".",
          worktree: xy[1] ?? ".",
          ...subOf(parts[2])
        });
      }
    } else if (line.startsWith("2 ")) {
      const parts = splitN(line, " ", 9);
      if (parts.length === 10) {
        const xy = parts[1];
        const [p, orig] = parts[9].split("	");
        pushEntry(s, {
          path: unquoteGitPath(p ?? ""),
          origPath: orig !== void 0 ? unquoteGitPath(orig) : void 0,
          index: xy[0] ?? ".",
          worktree: xy[1] ?? ".",
          ...subOf(parts[2])
        });
      }
    } else if (line.startsWith("u ")) {
      const parts = splitN(line, " ", 10);
      if (parts.length === 11) {
        const xy = parts[1];
        s.conflicted.push({
          path: unquoteGitPath(parts[10]),
          index: xy[0] ?? ".",
          worktree: xy[1] ?? ".",
          ...subOf(parts[2])
        });
      }
    } else if (line.startsWith("? ")) {
      s.untracked.push(unquoteGitPath(line.slice(2)));
    }
  }
  return s;
}
function groupUntrackedChildren(childrenText, untracked) {
  const dirs = untracked.filter((u) => u.endsWith("/"));
  const out2 = {};
  if (dirs.length === 0) return out2;
  for (const rawLine of childrenText.split("\n")) {
    const line = rawLine.replace(/\r$/, "");
    if (line === "") continue;
    const dir = dirs.find((d) => line.startsWith(d));
    if (dir === void 0) continue;
    if (line === dir) continue;
    (out2[dir] ??= []).push(line);
  }
  return out2;
}
function subOf(sub) {
  const f = parseSubField(sub);
  return f ? { submodule: f } : {};
}
function pushEntry(s, e) {
  if (e.index !== ".") s.staged.push(e);
  if (e.worktree !== ".") s.unstaged.push(e);
}
function splitN(line, sep, n2) {
  const out2 = [];
  let rest = line;
  for (let k = 0; k < n2; k++) {
    const idx = rest.indexOf(sep);
    if (idx < 0) break;
    out2.push(rest.slice(0, idx));
    rest = rest.slice(idx + 1);
  }
  out2.push(rest);
  return out2;
}
function parseStatusPorcelainV1(text) {
  const entries = [];
  for (const rawLine of text.split("\n")) {
    const line = rawLine.replace(/\r$/, "");
    if (line.length < 4) continue;
    const x = line[0];
    const y = line[1];
    let rest = line.slice(3);
    let orig;
    if (x === "R" || x === "C") {
      const arrow = rest.indexOf(" -> ");
      if (arrow >= 0) {
        orig = unquoteGitPath(rest.slice(0, arrow));
        rest = rest.slice(arrow + 4);
      }
    }
    entries.push({
      path: unquoteGitPath(rest),
      origPath: orig,
      index: x === " " ? "." : x,
      worktree: y === " " ? "." : y
    });
  }
  return entries;
}
function parseNameStatus(text) {
  const entries = [];
  for (const rawLine of text.split("\n")) {
    const line = rawLine.replace(/\r$/, "");
    if (line === "") continue;
    const parts = line.split("	");
    const code = parts[0] ?? "";
    const kind = code[0] ?? "?";
    if ((kind === "R" || kind === "C") && parts.length >= 3) {
      entries.push({
        path: unquoteGitPath(parts[2]),
        origPath: unquoteGitPath(parts[1]),
        index: kind,
        worktree: "."
      });
    } else if (parts.length >= 2) {
      entries.push({ path: unquoteGitPath(parts[1]), index: kind, worktree: "." });
    }
  }
  return entries;
}
function countSkipWorktree(text) {
  let n2 = 0;
  for (const line of text.split("\n")) {
    if (line.startsWith("S ")) n2++;
  }
  return n2;
}
function sparseExclusionPaths(patterns) {
  const out2 = [];
  for (const raw of patterns) {
    let p = raw.trim();
    if (!p.startsWith("!")) continue;
    p = p.slice(1).trim();
    if (p.startsWith("/")) p = p.slice(1);
    p = p.replace(/\/+$/, "");
    if (p === "" || /[*?[\]]/.test(p)) continue;
    if (!out2.includes(p)) out2.push(p);
  }
  return out2;
}
function parseSparseState(fields) {
  const enabled = fields.sparseEnabled.trim() === "true";
  const coneRaw = fields.sparseCone.trim();
  return {
    enabled,
    coneMode: coneRaw === "" ? void 0 : coneRaw === "true",
    patterns: fields.sparseList.split("\n").map((l) => l.trim()).filter((l) => l !== ""),
    skipWorktreeCount: resolveSkipCount(fields.skipWorktreeCount, fields.lsFilesV)
  };
}
function resolveSkipCount(count, lsFilesV) {
  if (count !== void 0 && count.trim() !== "") {
    const n2 = parseInt(count.trim(), 10);
    if (!Number.isNaN(n2)) return n2;
  }
  return countSkipWorktree(lsFilesV ?? "");
}
function parseLastCommit(text) {
  const line = text.split("\n")[0]?.trim();
  if (!line) return void 0;
  const [hash, date, ...subj] = line.split("	");
  if (!hash || !/^[0-9a-f]{7,40}$/i.test(hash)) return void 0;
  return { hash, date: date ?? "", subject: subj.join("	") };
}

// src/git/sparseSafety.ts
var STATUS_LABEL = {
  D: "deleted",
  M: "modified",
  A: "added",
  R: "renamed",
  C: "copied",
  T: "type-changed",
  U: "unmerged",
  "?": "untracked"
};
function label(code) {
  return STATUS_LABEL[code] ?? `changed (${code})`;
}
function worktreeLabel(index, worktree) {
  if (index === worktree) return label(index);
  if (index !== "." && worktree === "D") return `${label(index)} to the index, missing from the worktree`;
  if (index !== "." && worktree !== ".") return `${label(index)} (index), ${label(worktree)} (worktree)`;
  return label(index !== "." ? index : worktree);
}
function isPathProtected(path, protectedPaths) {
  const p = path.replace(/\/+$/, "");
  return protectedPaths.some((base) => {
    const b = base.replace(/\/+$/, "");
    return p === b || p.startsWith(b + "/");
  });
}
function evaluateSparseSafety(statusProtectedRaw, stagedProtectedRaw, protectedPaths, now = /* @__PURE__ */ new Date()) {
  const violations = [];
  for (const e of parseStatusPorcelainV1(statusProtectedRaw)) {
    violations.push({
      path: e.path,
      status: worktreeLabel(e.index, e.worktree),
      source: "worktree",
      index: e.index,
      worktree: e.worktree
    });
  }
  for (const e of parseNameStatus(stagedProtectedRaw)) {
    violations.push({ path: e.path, status: label(e.index), source: "staged", index: e.index });
  }
  return {
    safe: violations.length === 0,
    violations,
    protectedPaths: [...protectedPaths],
    checkedAt: now.toISOString()
  };
}
function planSparseRepair(report) {
  const byPath = /* @__PURE__ */ new Map();
  for (const v of report.violations) {
    const list = byPath.get(v.path);
    if (list) list.push(v);
    else byPath.set(v.path, [v]);
  }
  const plan = { trash: [], unstage: [], blocked: [], resolveToHead: [] };
  for (const [path, vs] of byPath) {
    const untracked = vs.some((v) => v.index === "?" || v.worktree === "?");
    const indexCodes = vs.map((v) => v.index).filter((c) => c !== void 0);
    const worktreeOnly = vs.some(
      (v) => v.source === "worktree" && v.index === "." && v.worktree !== "." && v.worktree !== "?"
    );
    const unmerged = vs.some(
      (v) => v.index === "U" || v.worktree === "U" || v.index === "A" && v.worktree === "A" || v.index === "D" && v.worktree === "D"
    );
    const tracked = indexCodes.some((c) => c !== "?" && c !== "." && c !== "A") || !untracked && worktreeOnly;
    if (unmerged) {
      plan.resolveToHead.push(path);
      continue;
    }
    const diskChanged = vs.some((v) => v.worktree !== void 0 && v.worktree !== ".");
    if (tracked && !diskChanged) {
      plan.unstage.push(path);
      continue;
    }
    if (tracked) {
      plan.blocked.push({
        path,
        reason: "tracked in the last commit: removing it here would create the staged deletion this check blocks"
      });
      continue;
    }
    const inIndex = indexCodes.includes("A");
    const wt = vs.find((v) => v.source === "worktree");
    const onDisk = untracked || wt !== void 0 && wt.worktree !== "D";
    if (onDisk) plan.trash.push(path);
    if (inIndex) plan.unstage.push(path);
    if (!onDisk && !inIndex) {
      plan.blocked.push({ path, reason: "not on disk and not in the index: resolve it in Termux" });
    }
  }
  return plan;
}

// src/ui/modals.ts
function placeModalAction(modal, opts) {
  const b = modal.modalEl.createEl("button", {
    cls: `ngb-modal-action ${opts.danger ? "mod-warning" : "mod-cta"}`
  });
  const ic = b.createSpan({ cls: "ngb-modal-action-icon" });
  (0, import_obsidian2.setIcon)(ic, opts.icon);
  b.createSpan({ text: opts.label });
  b.setAttribute("aria-label", opts.label);
  b.addEventListener("click", opts.onClick);
  if (import_obsidian2.Platform.isMobile && opts.hasInput === true) {
    modal.modalEl.addClass("ngb-modal-keyboard-safe");
  }
  const wrap = modal.contentEl.createDiv({ cls: "ngb-buttons ngb-modal-action-bottom" });
  wrap.appendChild(b);
  return b;
}
function outputSection(el, label2, text) {
  if (!text || text.trim() === "") return;
  const details = el.createEl("details", { cls: "ngb-details" });
  details.createEl("summary", { text: label2 });
  const box = details.createDiv({ cls: "ngb-output" });
  const shown = text.length > DISPLAY_OUTPUT_LIMIT ? text.slice(0, DISPLAY_OUTPUT_LIMIT) + "\n\u2026 (truncated; full output in runner.log)" : text;
  box.createEl("pre", { text: shown });
}
function renderFileBadge(parent, badge) {
  if (badge === null) {
    const warn = parent.createSpan({ cls: "ngb-badge ngb-badge-conflict" });
    (0, import_obsidian2.setIcon)(warn, "alert-triangle");
    warn.setAttribute("aria-label", "Merge conflict");
    return warn;
  }
  return parent.createSpan({ cls: "ngb-badge", text: badge });
}
function linkifyInto(parent, text) {
  const re = /https?:\/\/[^\s)"']+/g;
  let last = 0;
  for (const m of text.matchAll(re)) {
    const i = m.index ?? 0;
    if (i > last) parent.appendText(text.slice(last, i));
    parent.createEl("a", { href: m[0], text: m[0] });
    last = i + m[0].length;
  }
  if (last < text.length) parent.appendText(text.slice(last));
}
function toneClass(tone) {
  return tone === void 0 ? "" : ` ngb-tone-${tone}`;
}
function lineText(line) {
  if (typeof line === "string") return line;
  return "fact" in line ? `${line.fact}: ${line.value}` : line.note;
}
var ResultModal = class extends import_obsidian2.Modal {
  constructor(app, title, lines, opts = {}) {
    super(app);
    this.title = title;
    this.lines = lines;
    this.opts = opts;
  }
  onOpen() {
    this.modalEl.addClass("ngb-modal");
    this.titleEl.setText(this.title);
    const c = this.contentEl;
    const sec = c.createDiv({ cls: "ngb-section" });
    for (const line of this.lines) {
      if (typeof line !== "string" && "fact" in line) {
        const row = sec.createDiv({ cls: "ngb-res-fact" });
        row.createSpan({ cls: "ngb-res-fact-k", text: line.fact });
        row.createSpan({ cls: `ngb-res-fact-v${toneClass(line.tone)}`, text: line.value });
        continue;
      }
      if (typeof line !== "string") {
        const div2 = sec.createDiv({ cls: `ngb-res-note${toneClass(line.tone)}` });
        linkifyInto(div2, line.note);
        continue;
      }
      const div = sec.createDiv({ cls: this.opts.isError ? "ngb-status-error" : "" });
      linkifyInto(div, line);
    }
    if (this.opts.collapsed) outputSection(c, this.opts.collapsed.label, this.opts.collapsed.text);
    if (this.opts.actions && this.opts.actions.length > 0) {
      const fixes = c.createDiv({ cls: "ngb-buttons ngb-action-buttons" });
      for (const a of this.opts.actions) {
        const b = fixes.createEl("button", { text: a.label, cls: a.cta ? "mod-cta" : "" });
        b.addEventListener("click", () => {
          a.onClick();
          if (!a.keepOpen) this.close();
        });
      }
    }
    outputSection(c, "stdout", this.opts.stdout);
    outputSection(c, "stderr", this.opts.stderr);
    const btns = c.createDiv({ cls: "ngb-buttons" });
    addCopyButton(btns, () => this.fullText(), "Copy details", "Details copied.");
  }
  fullText() {
    const parts = [this.title, ...this.lines.map(lineText)];
    if (this.opts.collapsed) parts.push("", `--- ${this.opts.collapsed.label} ---`, this.opts.collapsed.text);
    if (this.opts.stdout) parts.push("", "--- stdout ---", this.opts.stdout);
    if (this.opts.stderr) parts.push("", "--- stderr ---", this.opts.stderr);
    return parts.join("\n");
  }
  onClose() {
    this.contentEl.empty();
    this.opts.onDismiss?.();
  }
};
var ConfirmModal = class extends import_obsidian2.Modal {
  constructor(app, opts, onDecision) {
    super(app);
    this.opts = opts;
    this.onDecision = onDecision;
    this.decided = false;
  }
  onOpen() {
    this.modalEl.addClass("ngb-modal");
    this.titleEl.setText(this.opts.title);
    const c = this.contentEl;
    for (const line of this.opts.body) linkifyInto(c.createEl("p"), line);
    placeModalAction(this, {
      label: this.opts.confirmLabel,
      icon: this.opts.icon ?? "check",
      danger: this.opts.danger,
      onClick: () => {
        this.decided = true;
        this.close();
        void this.onDecision(true);
      }
    });
  }
  onClose() {
    if (!this.decided) void this.onDecision(false);
    this.contentEl.empty();
  }
};
var ChangedFilesModal = class extends import_obsidian2.Modal {
  constructor(app, status, fetchedAt) {
    super(app);
    this.status = status;
    this.fetchedAt = fetchedAt;
  }
  onOpen() {
    this.modalEl.addClass("ngb-modal");
    this.titleEl.setText("Native Git: changed files");
    const c = this.contentEl;
    c.createDiv({
      cls: "ngb-settings-note",
      text: `Branch ${this.status.branch ?? "(detached)"} \xB7 \u2191${this.status.ahead} \u2193${this.status.behind} \xB7 as of ${this.fetchedAt}`
    });
    const groups = [
      ["Conflicted", this.status.conflicted.map((e) => ({ path: e.path, badge: null }))],
      ["Staged", this.status.staged.map((e) => ({ path: e.path, badge: e.index }))],
      ["Unstaged", this.status.unstaged.map((e) => ({ path: e.path, badge: e.worktree }))],
      ["Untracked", this.status.untracked.map((p) => ({ path: p, badge: "?" }))]
    ];
    let any = false;
    for (const [name, items] of groups) {
      if (items.length === 0) continue;
      any = true;
      const sec = c.createDiv({ cls: "ngb-section" });
      sec.createEl("h3", { text: `${name} (${items.length})` });
      const ul = sec.createEl("ul", { cls: "ngb-file-list" });
      for (const it of items) {
        const li = ul.createEl("li");
        renderFileBadge(li, it.badge);
        li.createSpan({ cls: "ngb-badge-path", text: it.path });
      }
    }
    if (!any) c.createEl("p", { cls: "ngb-ok", text: "Working tree clean." });
  }
  onClose() {
    this.contentEl.empty();
  }
};
var SparseSafetyModal = class extends import_obsidian2.Modal {
  constructor(app, report, warningText, fixes) {
    super(app);
    this.report = report;
    this.warningText = warningText;
    this.fixes = fixes;
  }
  onOpen() {
    this.modalEl.addClass("ngb-modal");
    this.titleEl.setText("Sparse checkout safety check");
    const c = this.contentEl;
    if (this.report.safe) {
      c.createEl("p", {
        cls: "ngb-ok",
        text: "Safe: no protected sparse path appears as a Git change."
      });
    } else {
      c.createDiv({ cls: "ngb-warning", text: this.warningText });
      const ul = c.createEl("ul", { cls: "ngb-file-list" });
      for (const v of this.report.violations) {
        ul.createEl("li", { text: `${v.path} - ${v.status} (${v.source})` });
      }
      c.createEl("p", {
        cls: "ngb-settings-note",
        text: "Nothing is repaired automatically. The two fixes below are the usual ones; 'Run diagnostics' inspects the sparse state, and anything else is resolved in Termux."
      });
      this.renderFixes(c);
    }
    c.createDiv({
      cls: "ngb-settings-note",
      text: `Protected paths: ${this.report.protectedPaths.join(", ")} \xB7 checked ${this.report.checkedAt}`
    });
  }
  /**
   * The two recoveries that actually apply here, side by side. Both stay on
   * one row on a phone: equal flex widths, small type, labels truncated
   * rather than wrapped, and the detail spelled out underneath instead of in
   * the button.
   */
  renderFixes(c) {
    if (!this.fixes) return;
    const plan = planSparseRepair(this.report);
    const allPaths = [...new Set(this.report.violations.map((v) => v.path))];
    const dirs = this.report.protectedPaths.filter(
      (p) => allPaths.some((f) => f === p || f.startsWith(`${p}/`))
    );
    const repairable = plan.trash.length + plan.unstage.length;
    if (repairable === 0 && dirs.length === 0) {
      if (plan.blocked.length > 0) this.renderBlockedNote(c, plan);
      return;
    }
    const row = c.createDiv({ cls: "ngb-fix-row" });
    if (repairable > 0) {
      const label2 = this.repairLabel(plan);
      const b = row.createEl("button", { cls: "ngb-fix-btn mod-warning", text: label2 });
      b.setAttribute(
        "aria-label",
        `Clear ${repairable} blocking path${repairable === 1 ? "" : "s"} out of the way`
      );
      b.addEventListener("click", () => {
        this.close();
        this.fixes?.repair(plan);
      });
    }
    if (dirs.length > 0) {
      const b = row.createEl("button", { cls: "ngb-fix-btn", text: "Unprotect path" });
      b.setAttribute("aria-label", `Remove ${dirs.join(", ")} from the sparse exclusions`);
      b.addEventListener("click", () => {
        this.close();
        this.fixes?.unprotect(dirs);
      });
    }
    const notes = [];
    if (plan.trash.length > 0) {
      notes.push(
        `${plan.trash.length} file${plan.trash.length === 1 ? "" : "s"} go to Obsidian's trash (reversible; git history untouched).`
      );
    }
    if (plan.unstage.length > 0) {
      notes.push(
        `${plan.unstage.length} entr${plan.unstage.length === 1 ? "y is" : "ies are"} removed from the index only: those are staged additions with no file on disk, which deleting alone cannot clear. Nothing committed is touched.`
      );
    }
    if (dirs.length > 0) {
      notes.push(
        `Unprotect: removes ${dirs.join(", ")} from the sparse exclusions, so it is checked out and committed like any other directory.`
      );
    }
    c.createDiv({ cls: "ngb-settings-note", text: notes.join(" ") });
    if (plan.blocked.length > 0) this.renderBlockedNote(c, plan);
  }
  /** Button text names what will actually happen, not a fixed verb. */
  repairLabel(plan) {
    if (plan.trash.length === 0) return "Remove from index";
    if (plan.unstage.length === 0) return "Delete files locally";
    return "Delete and unstage";
  }
  /**
   * The paths the plugin will not repair, and why. Listed rather than dropped:
   * silently offering a button that covers three of five paths is how "the
   * check still blocks after the fix" happens.
   */
  renderBlockedNote(c, plan) {
    const d = c.createDiv({ cls: "ngb-settings-note" });
    d.createDiv({
      text: `${plan.blocked.length} path${plan.blocked.length === 1 ? "" : "s"} cannot be repaired from here:`
    });
    const ul = d.createEl("ul", { cls: "ngb-file-list" });
    for (const b of plan.blocked.slice(0, 12)) ul.createEl("li", { text: `${b.path} - ${b.reason}` });
    if (plan.blocked.length > 12) {
      ul.createEl("li", { text: `\u2026and ${plan.blocked.length - 12} more` });
    }
  }
  onClose() {
    this.contentEl.empty();
  }
};
var StatusModal = class extends import_obsidian2.Modal {
  constructor(app, data) {
    super(app);
    this.data = data;
  }
  onOpen() {
    this.modalEl.addClass("ngb-modal");
    this.titleEl.setText("Native Git: status");
    const c = this.contentEl;
    const kv = c.createDiv({ cls: "ngb-kv" });
    const row = (k, v) => {
      kv.createDiv({ cls: "k", text: k });
      kv.createDiv({ text: v });
    };
    const s = this.data.status;
    if (s) {
      row("Branch", s.detached ? "(detached)" : s.branch ?? "?");
      row("Upstream", s.upstream ?? "-");
      row("Ahead / behind", `${s.ahead} / ${s.behind}`);
      row("Staged", String(s.staged.length));
      row("Unstaged", String(s.unstaged.length));
      row("Untracked", String(s.untracked.length));
      row("Conflicted", String(s.conflicted.length));
    } else {
      row("Status", "not fetched yet");
    }
    if (this.data.lastCommit) {
      row(
        "Last commit",
        `${this.data.lastCommit.hash.slice(0, 8)} \xB7 ${this.data.lastCommit.subject}`
      );
    }
    const sp = this.data.sparse;
    if (sp) {
      row("Sparse checkout", sp.enabled ? "enabled" : "disabled");
      row("Sparse mode", sp.coneMode === void 0 ? "-" : sp.coneMode ? "cone" : "non-cone");
      row("Sparse patterns", String(sp.patterns.length));
      row("Skip-worktree entries", String(sp.skipWorktreeCount));
    }
    row("Bridge", this.data.bridgeAvailable);
    row("Active operation", this.data.activeOperation ?? "none");
    row("Last successful sync", this.data.lastSyncAt ?? "never");
    if (this.data.fetchedAt) row("Fetched", this.data.fetchedAt);
  }
  onClose() {
    this.contentEl.empty();
  }
};

// src/ui/gitModals.ts
var import_obsidian3 = require("obsidian");
var CommitMessageModal = class extends import_obsidian3.Modal {
  constructor(app, opts, onDone) {
    super(app);
    this.opts = opts;
    this.onDone = onDone;
    this.resolved = false;
  }
  onOpen() {
    this.modalEl.addClass("ngb-modal");
    this.titleEl.setText(this.opts.title);
    const c = this.contentEl;
    const ta = c.createEl("textarea", { cls: "ngb-mono ngb-textarea-full" });
    ta.rows = 3;
    ta.placeholder = this.opts.placeholder;
    ta.value = this.opts.initial ?? "";
    const recents = this.opts.recents ?? [];
    const templates = this.opts.templates ?? [];
    if (recents.length > 0 || templates.length > 0) {
      const row = c.createDiv({ cls: "ngb-msg-pick-row" });
      const picker = (label2, items) => {
        const sel = row.createEl("select", { cls: "dropdown ngb-msg-pick" });
        sel.createEl("option", { text: label2, value: "" });
        if (items.length === 0) {
          sel.disabled = true;
          return;
        }
        for (const s of items) sel.createEl("option", { text: s, value: s });
        sel.addEventListener("change", () => {
          if (sel.value === "") return;
          const cur = ta.value;
          ta.value = cur === "" || /\s$/.test(cur) ? cur + sel.value : `${cur} ${sel.value}`;
          sel.value = "";
          ta.focus();
        });
      };
      picker("Recent messages\u2026", recents);
      picker("Templates\u2026", templates);
    }
    if (this.opts.showVariablesHelp === true) {
      const help = this.modalEl.createEl("button", { cls: "clickable-icon ngb-msg-help" });
      this.modalEl.addClass("ngb-has-help");
      help.setAttribute("aria-label", "Which variables can a message use?");
      (0, import_obsidian3.setIcon)(help, "help-circle");
      help.addEventListener("click", () => new TemplateVarsModal(this.app).open());
    }
    const note2 = c.createDiv({ cls: "ngb-invalid" });
    const doSubmit = () => {
      const msg = ta.value.trim();
      const subject = this.opts.subject ?? "Commit message";
      if (msg.length === 0) {
        note2.setText(`${subject} must not be empty.`);
        return;
      }
      if (msg.length > 1e3) {
        note2.setText(`${subject} is longer than 1000 characters.`);
        return;
      }
      this.resolved = true;
      this.close();
      void this.onDone(msg);
    };
    placeModalAction(this, {
      label: this.opts.submitLabel,
      icon: "check",
      hasInput: true,
      onClick: doSubmit
    });
    ta.addEventListener("keydown", (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") doSubmit();
    });
    window.setTimeout(() => ta.focus(), 10);
  }
  onClose() {
    if (!this.resolved) void this.onDone(null);
    this.contentEl.empty();
  }
};
function promptNewTemplate(app, onSave) {
  new CommitMessageModal(
    app,
    {
      title: "New template",
      placeholder: "Commit message\u2026 ({{date}} allowed)",
      submitLabel: "Save",
      showVariablesHelp: true
    },
    async (msg) => {
      if (msg !== null) await onSave(msg);
    }
  ).open();
}
function entryPromptModal(app, opts, onDone) {
  return new CommitMessageModal(app, { ...opts, initial: "" }, async (v) => {
    if (v === null) return;
    const trimmed = v.trim();
    if (trimmed !== "") await onDone(trimmed);
  });
}
var TemplateManagerModal = class extends import_obsidian3.Modal {
  constructor(app, io) {
    super(app);
    this.io = io;
  }
  onOpen() {
    this.modalEl.addClass("ngb-modal");
    this.titleEl.setText("Message templates");
    this.render();
  }
  render() {
    const c = this.contentEl;
    c.empty();
    c.createDiv({
      cls: "ngb-settings-note",
      text: "Each row is one template; the commit window and the three automatic triggers pick from this list. Shared across devices."
    });
    const list = this.io.get();
    for (let i = 0; i < list.length; i++) {
      const row = c.createDiv({ cls: "ngb-tpl-row" });
      const input = row.createEl("input", { cls: "ngb-tpl-input" });
      input.type = "text";
      input.value = list[i];
      input.addEventListener("change", () => {
        const next = [...this.io.get()];
        next[i] = input.value;
        void this.io.set(next).then(() => this.io.onChanged());
      });
      const del = row.createEl("button", { cls: "clickable-icon ngb-sv-icon" });
      del.setAttribute("aria-label", "Delete this template");
      (0, import_obsidian3.setIcon)(del, "trash");
      del.addEventListener("click", () => {
        void this.io.set(this.io.get().filter((_, j) => j !== i)).then(() => {
          this.io.onChanged();
          this.render();
        });
      });
    }
    const addRow = c.createDiv({ cls: "ngb-tpl-row" });
    const add = addRow.createEl("button", { text: "Add template\u2026", cls: "mod-cta" });
    add.addEventListener(
      "click",
      () => promptNewTemplate(this.app, async (t) => {
        await this.io.set([...this.io.get(), t]);
        this.io.onChanged();
        this.render();
      })
    );
  }
  onClose() {
    this.contentEl.empty();
  }
};
var TemplateVarsModal = class extends import_obsidian3.Modal {
  onOpen() {
    this.modalEl.addClass("ngb-modal");
    this.titleEl.setText("Message variables");
    const c = this.contentEl;
    c.createDiv({
      cls: "ngb-settings-note",
      text: "A commit message may carry these; each is replaced with its value when the commit happens."
    });
    for (const v of TEMPLATE_VARIABLES) {
      const row = c.createDiv({ cls: "ngb-var-row" });
      const head = row.createDiv({ cls: "ngb-var-head" });
      head.createEl("code", { text: v.token });
      const copy = head.createEl("button", { cls: "clickable-icon ngb-sv-icon" });
      copy.setAttribute("aria-label", `Copy ${v.token}`);
      (0, import_obsidian3.setIcon)(copy, "copy");
      copy.addEventListener("click", () => {
        void navigator.clipboard.writeText(v.token);
        new import_obsidian3.Notice(`${v.token} copied.`);
      });
      row.createDiv({ cls: "ngb-settings-note", text: v.description });
    }
  }
  onClose() {
    this.contentEl.empty();
  }
};
var ConflictModal = class extends import_obsidian3.Modal {
  constructor(app, conflicts, actions) {
    super(app);
    this.conflicts = conflicts;
    this.actions = actions;
  }
  onOpen() {
    this.modalEl.addClass("ngb-modal");
    this.titleEl.setText("Merge conflicts: sync stopped");
    const c = this.contentEl;
    c.createDiv({
      cls: "ngb-warning",
      text: "Pulling produced merge conflicts. Nothing was pushed. Resolve the conflict markers in the files below (then run Sync again), or abort the merge to return to the previous state."
    });
    const ul = c.createEl("ul", { cls: "ngb-file-list" });
    for (const f of this.conflicts) {
      const li = ul.createEl("li");
      renderFileBadge(li, null);
      const link = li.createEl("a", { cls: "ngb-badge-path", text: f });
      link.addEventListener("click", (e) => {
        e.preventDefault();
        this.close();
        this.actions.openFile(f);
      });
    }
    const btns = c.createDiv({ cls: "ngb-buttons" });
    const abort = btns.createEl("button", { text: "Abort merge\u2026", cls: "mod-warning" });
    abort.addEventListener("click", () => {
      this.close();
      void this.actions.abortMerge();
    });
    const close = btns.createEl("button", { text: "Close", cls: "mod-cta" });
    close.addEventListener("click", () => this.close());
  }
  onClose() {
    this.contentEl.empty();
  }
};

// src/ui/colors.ts
var DEFAULT_COLORS = {
  dark: {
    diffAddBg: "#1e4620",
    diffAddHl: "#2f8f2f",
    diffDelBg: "#4a1f22",
    diffDelHl: "#AA1414",
    conflictLocalBg: "#14361f",
    conflictRemoteBg: "#12283f"
  },
  light: {
    diffAddBg: "#d7f5d7",
    diffAddHl: "#7fd07f",
    diffDelBg: "#ffd9dc",
    diffDelHl: "#AA1414",
    conflictLocalBg: "#e6f7ec",
    conflictRemoteBg: "#e3eefb"
  }
};
var DIFF_COLOR_VARS = [
  "--ngb-diff-ins-bg",
  "--ngb-diff-ins-hl",
  "--ngb-diff-del-bg",
  "--ngb-diff-del-hl"
];
var CONFLICT_COLOR_VARS = [
  "--ngb-conf-ours-bg",
  "--ngb-conf-theirs-bg",
  "--ngb-diff-del-hl",
  "--ngb-diff-ins-hl"
];
function diffColorVars(set) {
  return {
    "--ngb-diff-ins-bg": set.diffAddBg,
    "--ngb-diff-ins-hl": set.diffAddHl,
    "--ngb-diff-del-bg": set.diffDelBg,
    "--ngb-diff-del-hl": set.diffDelHl
  };
}
function conflictColorVars(set) {
  return {
    "--ngb-conf-ours-bg": set.conflictLocalBg,
    "--ngb-conf-theirs-bg": set.conflictRemoteBg,
    "--ngb-diff-del-hl": set.diffDelHl,
    "--ngb-diff-ins-hl": set.diffAddHl
  };
}
var HEX = /^#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6})$/;
function sanitizeColorSet(raw, mode) {
  const base = DEFAULT_COLORS[mode];
  const out2 = { ...base };
  if (typeof raw !== "object" || raw === null) return out2;
  const r = raw;
  for (const k of Object.keys(base)) {
    const v = r[k];
    if (typeof v === "string" && HEX.test(v)) out2[k] = v;
  }
  return out2;
}

// src/git/previousRepos.ts
var PREVIOUS_GIT_PREFIX = "previous-git-";
var DIR_RE = /^previous-git-\d{8}T\d{6}Z$/;
function isPreviousRepoDir(name) {
  return DIR_RE.test(name);
}
function parsePreviousRepo(text) {
  let raw;
  try {
    raw = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw;
  if (typeof r.dir !== "string" || !isPreviousRepoDir(r.dir)) return null;
  const num = (v) => typeof v === "number" && Number.isFinite(v) && v >= 0 ? v : 0;
  const str = (v) => typeof v === "string" ? v : "";
  return {
    dir: r.dir,
    createdAt: str(r.createdAt),
    sizeKb: num(r.sizeKb),
    commits: num(r.commits),
    branch: str(r.branch),
    lastCommit: str(r.lastCommit)
  };
}
function formatSize(sizeKb) {
  if (sizeKb <= 0) return "unknown size";
  if (sizeKb < 1024) return `${sizeKb} KB`;
  const mb = sizeKb / 1024;
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
  return `${(mb / 1024).toFixed(1)} GB`;
}
function describePreviousRepo(r, now = /* @__PURE__ */ new Date()) {
  const parts = [formatSize(r.sizeKb)];
  if (r.commits > 0) parts.push(`${r.commits} commit${r.commits === 1 ? "" : "s"}`);
  if (r.branch) parts.push(r.branch);
  const days = daysSince(r.createdAt, now);
  if (days !== null) parts.push(days === 0 ? "set aside today" : `set aside ${days} day${days === 1 ? "" : "s"} ago`);
  return parts.join(" \xB7 ");
}
function daysSince(iso, now = /* @__PURE__ */ new Date()) {
  const t = Date.parse(iso);
  if (Number.isNaN(t)) return null;
  return Math.max(0, Math.floor((now.getTime() - t) / 864e5));
}
var REMIND_INTERVAL_MS = 24 * 60 * 60 * 1e3;
function reposToRemindAbout(repos, state, now = Date.now()) {
  if (now - state.lastRemindedAt < REMIND_INTERVAL_MS) return [];
  return repos.filter((r) => !state.dismissed.includes(r.dir));
}

// src/git/ignoreFile.ts
function parseIgnoreEntries(raw) {
  return raw.split(/\r?\n/).map((l) => l.trim()).filter((l) => l !== "" && !l.startsWith("#"));
}
function ignoreEntryMatches(entries, path) {
  const variants = [`/${path}`, path, `/${path}/`, `${path}/`];
  return entries.some((e) => variants.includes(e));
}
function ignoreRuleCovers(entries, path) {
  const candidates = [path];
  const parts = path.split("/");
  for (let i = parts.length - 1; i >= 1; i--) candidates.push(parts.slice(0, i).join("/"));
  for (const raw of entries) {
    if (raw.startsWith("!")) continue;
    const anchored = raw.startsWith("/") || raw.slice(0, -1).includes("/");
    const rule = raw.replace(/^\//, "").replace(/\/$/, "");
    if (rule === "") continue;
    const re = new RegExp(`^${globToRegExp(rule)}$`);
    for (const c of candidates) {
      if (anchored ? re.test(c) : re.test(c.split("/").pop() ?? c)) return true;
    }
  }
  return false;
}
function globToRegExp(glob) {
  let out2 = "";
  for (let i = 0; i < glob.length; i++) {
    const ch = glob.charAt(i);
    if (ch === "*") {
      if (glob[i + 1] === "*") {
        out2 += ".*";
        i++;
      } else {
        out2 += "[^/]*";
      }
    } else if (ch === "?") {
      out2 += "[^/]";
    } else {
      out2 += ch.replace(/[.+^${}()|[\]\\]/g, "\\$&");
    }
  }
  return out2;
}
function trackedPathsAmong(status, paths) {
  const tracked = /* @__PURE__ */ new Set();
  for (const e of [...status.staged, ...status.unstaged, ...status.conflicted]) {
    tracked.add(e.path);
    if (e.origPath !== void 0) tracked.add(e.origPath);
  }
  return paths.filter((p) => tracked.has(p));
}

// src/settings/SettingsTab.ts
var NativeGitBridgeSettingTab = class extends import_obsidian4.PluginSettingTab {
  constructor(app, plugin) {
    super(app, plugin);
    this.plugin = plugin;
  }
  // ---------------------------------------------------------------- storage
  getControlValue(key) {
    const [store, field] = splitKey(key);
    switch (store) {
      case "device":
        return this.plugin.deviceSettings[field];
      case "shared":
        return this.plugin.sharedPrefs[field];
      case "color": {
        const [theme = "", name = ""] = field.split(".");
        const set = theme === "dark" ? this.plugin.sharedPrefs.colorsDark : this.plugin.sharedPrefs.colorsLight;
        return set[name];
      }
      case "footprint": {
        const fp = this.plugin.footprintState();
        return field === "shallow" ? fp?.shallow ?? false : fp?.partial ?? false;
      }
      case "slot":
        return this.plugin.deviceSettings[field];
    }
    return void 0;
  }
  async setControlValue(key, value) {
    const [store, field] = splitKey(key);
    switch (store) {
      case "device":
        if (!await this.confirmAllowDespiteDenial(field, value)) {
          this.update();
          return;
        }
        await this.plugin.updateDeviceSettings(this.deviceWrite(field, value));
        if (field === "enabledOnThisDevice") this.update();
        if (typeof value === "number" || NUMERIC_DEVICE_FIELDS.has(field)) {
          const stored = this.plugin.deviceSettings[field];
          if (typeof stored === "number" && stored !== Number(value)) this.update();
        }
        if (field === "statusRefreshSeconds") this.plugin.restartStatusPoll();
        return;
      case "shared":
        await this.plugin.setSharedPref(this.sharedWrite(field, value));
        if (field === "customColors") this.update();
        return;
      case "color": {
        const [theme = "", name = ""] = field.split(".");
        if (typeof value !== "string") return;
        const prefKey = theme === "dark" ? "colorsDark" : "colorsLight";
        await this.plugin.setSharedPref({
          [prefKey]: { ...this.plugin.sharedPrefs[prefKey], [name]: value }
        });
        return;
      }
      case "footprint": {
        if (field === "shallow") {
          if (value === true) await this.plugin.cmdShallowEnable();
          else await this.plugin.cmdUnshallow();
        } else {
          if (value === true) await this.plugin.cmdPartialEnable();
          else await this.plugin.cmdPartialDisable();
        }
        this.update();
        return;
      }
      case "slot": {
        if (typeof value !== "string") return;
        const slot = field;
        if (value === NEW_TEMPLATE) {
          promptNewTemplate(this.app, async (msg) => {
            await this.plugin.setSharedPref({
              commitTemplates: [...this.plugin.sharedPrefs.commitTemplates, msg]
            });
            await this.plugin.updateDeviceSettings({ [slot]: msg });
            this.update();
          });
          this.update();
          return;
        }
        await this.plugin.updateDeviceSettings({ [slot]: value });
        return;
      }
    }
  }
  /**
   * The value a device control writes, clamped the way the old text inputs
   * clamped it: a number control already refuses non-numbers, and the ranges
   * below are the ones the operations can live with.
   */
  deviceWrite(field, value) {
    const d = { ...DEFAULT_DEVICE_SETTINGS, ...this.plugin.deviceSettings };
    switch (field) {
      case "authToken":
      case "repoPathHint":
      case "companionUriTemplate":
        return { [field]: typeof value === "string" ? value.trim() : "" };
      case "opTimeoutSeconds":
        return { opTimeoutSeconds: clampInt(value, 10, 3600, d.opTimeoutSeconds) };
      case "statusRefreshSeconds":
        return { statusRefreshSeconds: clampInt(value, 0, 86400, 0) };
      case "shallowDepth":
        return { shallowDepth: clampInt(value, 1, 1e5, d.shallowDepth) };
      case "recentCommitMessagesMax":
        return { recentCommitMessagesMax: clampInt(value, 0, 50, d.recentCommitMessagesMax) };
      case "periodicSyncMinutes":
        return { periodicSyncMinutes: clampInt(value, 0, 1e5, 0) };
      case "minAutoSyncIntervalMinutes":
        return { minAutoSyncIntervalMinutes: clampInt(value, 1, 1e5, d.minAutoSyncIntervalMinutes) };
      case "largeFileWarnMb":
        return { largeFileWarnMb: clampInt(value, 0, 1e6, d.largeFileWarnMb) };
      case "largeCommitWarnMb":
        return { largeCommitWarnMb: clampInt(value, 0, 1e6, d.largeCommitWarnMb) };
      case "rowsPerGroup":
        return { rowsPerGroup: clampInt(value, 1, 1e5, d.rowsPerGroup) };
      case "diffLimitKb":
        return { diffLimitKb: clampInt(value, 1, 1e5, d.diffLimitKb) };
      default:
        return { [field]: value };
    }
  }
  sharedWrite(field, value) {
    if (field === "commitDateFormat") {
      const v = typeof value === "string" ? value : "";
      return { commitDateFormat: v.trim() === "" ? DEFAULT_COMMIT_DATE_FORMAT : v };
    }
    return { [field]: value };
  }
  // ------------------------------------------------------------ definitions
  /**
   * Show desktop Git discovery first. Omit controls that depend on Android or
   * Termux.
   */
  desktopItems() {
    const named = (items, ...names) => names.flatMap((n2) => items.filter((i) => "name" in i && i.name === n2));
    const reworded = (items, desc) => items.map((i) => ({ ...i, desc }));
    const page = (name, desc, items) => ({
      type: "page",
      name,
      desc,
      items
    });
    const automatic = this.automaticItems();
    const look = this.notificationItems();
    const menu = this.menuItems();
    const advanced = this.advancedItems();
    return [
      this.thisComputerBlock(),
      {
        name: "Enable on this device",
        desc: "Master switch, on by default. While it is off the plugin starts nothing: no git, no automatic sync. Kept on this device only and never synced with the vault. If another Git plugin already syncs this vault, switch one of the two off.",
        control: { type: "toggle", key: "device.enabledOnThisDevice" }
      },
      note(
        "Everything below is stored on this computer only, except where a row says it is shared: those travel with the vault in data.json."
      ),
      page("Automatic", "What the plugin does by itself: on opening, on a timer, when the window loses focus.", [
        ...named(automatic, "When Obsidian opens"),
        ...reworded(
          named(automatic, "Sync when Obsidian goes to the background"),
          "Queues a sync when the Obsidian window loses focus or is hidden. Nothing is queued when there is nothing local to send, and the minimum interval below still applies."
        ),
        ...reworded(
          named(automatic, "Periodic sync while Obsidian is open (minutes, 0 = off)"),
          "Every tick first asks what the plugin already knows: edits since the last sync, uncommitted changes, commits the remote does not have. A tick with nothing local to send is skipped without starting git."
        ),
        ...named(automatic, "Minimum interval between automatic syncs (minutes)")
      ]),
      page("Commit", "Message templates and what each automatic commit is called.", this.commitMessageItems()),
      page("Sync", "Which of pull, commit and push this computer may do.", this.remoteItems()),
      page("Repository rules", "Protected paths, sparse exclusions, .gitignore and .git/info/exclude.", [
        this.protectedPathsPage(),
        this.sparsePage(),
        this.gitignorePage(),
        this.excludePage()
      ]),
      page("Views", "The Git panel, the diff pane and the conflict pane.", [
        {
          type: "group",
          heading: "Source control view",
          items: [
            ...named(menu, "Rows shown per group", "Delete new files permanently"),
            ...named(look, "Git signs in the file explorer"),
            ...reworded(
              named(look, "Auto-refresh status (seconds)"),
              "While the Git panel is open, run a status this often to pick up changes made outside Obsidian. 0 disables it. Each refresh starts git several times."
            )
          ]
        },
        {
          type: "group",
          heading: "Diff view",
          items: [
            ...named(
              look,
              "Wrap long lines",
              "Side-by-side diff",
              "Show invisible characters in diffs",
              "Compare changed lines by",
              "Keep line selection when opening another file",
              "Diff size limit",
              "Custom colours in the diff and conflict panes",
              "Colours (dark theme)",
              "Colours (light theme)"
            )
          ]
        },
        { type: "group", heading: "Conflict view", items: named(look, "Show raw conflict markers") }
      ]),
      page("Interface", "The file menu and how results are reported.", [
        {
          type: "group",
          heading: "File context menu",
          items: [
            ...named(menu, "Show .gitignore commands", "Show sparse commands", "Show .git exclude commands"),
            ...named(look, "Name the file above the Git menu")
          ]
        },
        {
          type: "group",
          heading: "Messages",
          items: [
            ...named(look, "Show a result window on success"),
            ...reworded(
              named(look, "Short messages"),
              "Where brief informational messages go: Obsidian's own notice, the Git panel, or the log only."
            )
          ]
        }
      ]),
      page("Advanced", "Where git is, how long to wait for it, and the tools for when something is wrong.", [
        this.gitPathRow(),
        ...reworded(
          named(advanced, "Operation timeout (seconds)"),
          `How long to wait for git before giving up. Default ${DEFAULT_DEVICE_SETTINGS.opTimeoutSeconds}. Fetch, pull, push and sync never get less than ${MIN_NETWORK_TIMEOUT_SECONDS}s whatever is set here: those wait for a network, not for git.`
        ),
        ...named(advanced, "Reset device-local settings"),
        {
          type: "group",
          heading: "Repository",
          items: [
            {
              name: "Repository for this vault",
              desc: "Create a repository here, clone an existing one into this vault, or set and change the remote.",
              aliases: ["clone", "init", "remote", "set up repository"],
              action: () => void this.plugin.cmdSetupRepository()
            },
            ...this.footprintItems()
          ]
        },
        {
          type: "group",
          heading: "Debugging",
          items: [
            {
              name: "Run diagnostics",
              desc: "What the plugin sees on this computer: git, the repository, the login, the versions. Nothing secret is in it.",
              action: () => void this.plugin.cmdDiagnostics()
            },
            ...reworded(named(advanced, "Operation log"), "Recent operations, with URLs redacted. Also the 'Open operation log' command.")
          ]
        }
      ])
    ];
  }
  /** What was found on this computer: the git, the repository, the login. */
  thisComputerBlock() {
    return block("This computer", (el) => {
      el.createEl("p", {
        cls: "ngb-settings-note",
        text: "On this computer the plugin starts the git that is already installed and uses a login that already exists. It stores no password and no token."
      });
      const found = el.createEl("p", { cls: "ngb-settings-note", text: "Looking for git\u2026" });
      const desktop = this.plugin.desktop;
      if (desktop === null) return;
      void desktop.discover().then((facts) => {
        const lines = [
          facts.git ? `Git: ${facts.git.path} (version ${facts.git.version})` : "Git: not found. Set its path under Advanced.",
          facts.repoDir ? `Repository: ${facts.repoDir}` : facts.repoProblem ? `Repository: git refuses this folder. ${facts.repoProblem}` : "Repository: this vault is not inside one.",
          facts.loginTried === null ? "Login: not asked yet. The first fetch finds out." : facts.login ? `Login: ${facts.login.label}.` : "Login: none of the logins on this computer was accepted. Sign in once with Git Credential Manager or GitHub CLI (gh auth login), then press Look again under Advanced."
        ];
        found.empty();
        for (const line of lines) found.createDiv({ text: line });
      });
    });
  }
  /** The user's own path to git, and the button that makes the plugin look again. */
  gitPathRow() {
    return {
      name: "Custom Git binary path",
      desc: "Leave empty to let the plugin find git itself. Look again also forgets the login it found, for after you have installed git or signed in.",
      aliases: ["git path", "git.exe"],
      render: (setting) => {
        let typed = this.plugin.store.getValue(DESKTOP_GIT_PATH_KEY) ?? "";
        setting.addText(
          (t) => t.setPlaceholder(
            import_obsidian4.Platform.isWin ? "C:\\Program Files\\Git\\cmd\\git.exe" : import_obsidian4.Platform.isLinux ? "/usr/bin/git" : "/opt/homebrew/bin/git"
          ).setValue(typed).onChange((v) => {
            typed = v;
          })
        );
        setting.addButton(
          (b) => b.setButtonText("Look again").onClick(() => {
            this.plugin.store.setValue(DESKTOP_GIT_PATH_KEY, typed.trim());
            this.plugin.desktop?.forget();
            this.update();
          })
        );
      }
    };
  }
  getSettingDefinitions() {
    if (this.plugin.bridgeKind === "direct") return this.desktopItems();
    if (!import_obsidian4.Platform.isAndroidApp) {
      return [
        block("Android only", (el) => {
          el.createDiv({
            cls: "ngb-warning",
            text: "Native Git Bridge works on Android only: it delegates every Git operation to the real git binary inside Termux, triggered through a companion app. There is nothing to configure on this device: on desktop, use git directly or the obsidian-git plugin. Settings appear when you open this tab on your Android device (they are stored per device and never synced through the vault)."
          });
        })
      ];
    }
    const s = this.plugin.deviceSettings;
    return [
      ...this.versionItems(),
      block("Storage note", (el) => {
        el.createEl("p", {
          cls: "ngb-settings-note",
          text: "All settings below are stored on this device only (never synced through the vault), so each device can be enabled and configured independently."
        });
        if (this.plugin.store.isVolatile) {
          el.createDiv({
            cls: "ngb-warning",
            text: "Device-local storage is unavailable; settings will not survive an app restart. Check available storage / WebView state."
          });
        }
      }),
      { type: "group", heading: "Setup (one line in Termux)", items: this.setupItems(s) },
      { type: "group", heading: "Repository rules", items: this.rulesItems() },
      { type: "group", heading: "File context menu", items: this.menuItems() },
      { type: "group", heading: "Commit messages", items: this.commitMessageItems() },
      { type: "group", heading: "Notifications", items: this.notificationItems() },
      { type: "group", heading: "Repository footprint (this device)", items: this.footprintItems() },
      { type: "group", heading: "Automatic actions", items: this.automaticItems() },
      { type: "group", heading: "Advanced", items: this.advancedItems() }
    ];
  }
  /**
   * Versions first: three parts update independently, so "which versions do
   * I actually have here" is the first question when something misbehaves.
   * Badges plus one advice box per finding, each carrying the buttons its
   * `kind` earns (the four-state model): below the floor gets the one fix, an
   * available update gets the update plus the stay-put route, and a HALF
   * NEWER than this build gets both exits of that choice.
   */
  versionItems() {
    return [
      block("Versions", (el) => {
        const advice = this.plugin.versionAdvice();
        const stale = (part) => advice.some((a) => a.part === part);
        const ver = el.createDiv({ cls: "ngb-version-row" });
        const badge = (text, part) => ver.createSpan({
          cls: stale(part) ? "ngb-version-badge ngb-version-stale" : "ngb-version-badge",
          text
        });
        badge(`Plugin ${this.plugin.manifest.version}`, "plugin");
        const rv = this.plugin.lastRunnerVersion;
        badge(
          rv === 0 ? `Runner: unknown` : rv < RUNNER_MIN_VERSION ? `Runner v${rv} (needs v${RUNNER_MIN_VERSION})` : `Runner v${rv}`,
          "runner"
        );
        badge(
          this.plugin.lastCompanionVersion !== "" ? `Companion ${this.plugin.lastCompanionVersion}` : "Companion: not seen yet",
          "companion"
        );
        for (const a of advice) {
          const box = el.createDiv({ cls: "ngb-warning" });
          box.createDiv({ text: a.text });
          const btns = box.createDiv({ cls: "ngb-add-row" });
          const button = (text, cta, onClick) => {
            const b = btns.createEl("button", { text, cls: cta ? "mod-cta" : void 0 });
            b.addEventListener("click", onClick);
          };
          if (a.part === "runner") {
            button("Copy command & open Termux", true, () => this.plugin.copyCommandAndOpenTermux());
            if (a.kind === "newer-half") button("Open latest release", false, () => this.plugin.openLatestRelease());
          } else if (a.part === "companion") {
            button("Update companion app", true, () => this.plugin.openLatestRelease());
            if (a.kind === "update-available" && this.plugin.stayOnCompanionAvailable()) {
              button("Stay on this companion\u2026", false, () => this.plugin.cmdStayOnCompanion());
            }
          } else {
            button("Open latest release", true, () => this.plugin.openLatestRelease());
            if (a.kind === "newer-half") {
              button("Copy link to the matching APK", false, () => this.plugin.copyMatchingApkLink());
            }
          }
        }
      })
    ];
  }
  setupItems(s) {
    const localCmd = this.plugin.installCommandLocal();
    return [
      // A dedicated class (not <pre>) so long URLs wrap on narrow phone screens.
      block("Install command", (el) => {
        const cmdBox = el.createDiv({ cls: "ngb-cmd" });
        cmdBox.setText(this.plugin.installCommand());
        cmdBox.setAttribute("aria-label", "Install command");
      }),
      {
        name: "Install command",
        desc: "Install Termux (F-Droid) and the Git Bridge Companion app, then paste this single command into Termux. It finds your vault automatically, installs git/jq/openssh, links storage, enables the companion trigger, verifies the repo and pairs with this plugin: no manual token copying. The Companion app has a 'Set up Termux' button that copies this command and opens Termux for you.",
        // Copying alone left the user to find Termux themselves; the plugin
        // method copies, notices, and brings Termux forward (or the way to GET
        // it when the companion reports it missing).
        action: () => this.plugin.copyCommandAndOpenTermux()
      },
      // Always on the page, so a path typed above does not have to re-render
      // the tab to reveal it; without a path the box says what is missing.
      block("Offline install command", (el) => {
        const localBox = el.createDiv({ cls: "ngb-cmd" });
        localBox.setText(localCmd ?? "Set the repository path below, then reopen this tab.");
        localBox.setAttribute("aria-label", "Offline install command");
      }),
      {
        name: "Install without a network",
        desc: "The Termux scripts ship inside this plugin's folder, so the vault on this device already carries them. This command installs and updates the runner from there: no GitHub, no downloads. Useful on a bad connection, and when the runner is behind after the plugin arrived through vault sync.",
        action: () => this.plugin.copyLocalCommandAndOpenTermux()
      },
      {
        name: "Setup guide",
        desc: "The three parts in order (Termux, companion app, one pasted command) with the current state of this device and one-tap actions.",
        action: () => this.plugin.openSetupGuide("Setup guide.")
      },
      {
        name: "Companion app checklist",
        desc: "Opens the Git Bridge Companion setup screen: Termux detected, 'Run commands in Termux' permission, and a live round-trip test. Open it whenever operations time out.",
        action: () => void this.plugin.openCompanionSetup()
      },
      {
        name: "Enable on this device",
        desc: "Master switch, on by default. While it is off the plugin starts nothing: no git, no automatic sync. Kept on this device only and never synced with the vault. If another Git plugin already syncs this vault, switch one of the two off.",
        control: { type: "toggle", key: "device.enabledOnThisDevice" }
      },
      {
        name: "Termux integration",
        desc: "Allow this plugin to queue requests for the Termux runner.",
        control: { type: "toggle", key: "device.termuxIntegrationEnabled" }
      },
      // A password input has no declarative form; the row is drawn by hand so
      // the token is never shown in clear on a screen somebody else can see.
      {
        name: "Pairing token",
        desc: "Paste the token printed by the Termux installer. It authenticates requests between this plugin and the runner. Stored locally; never logged.",
        aliases: ["token", "pairing"],
        render: (setting) => {
          setting.addText((t) => {
            t.inputEl.type = "password";
            t.setPlaceholder("token from installer").setValue(this.plugin.deviceSettings.authToken).onChange((v) => void this.setControlValue("device.authToken", v));
          });
        }
      },
      {
        name: "Profile for this vault",
        desc: s.profileId ? `Termux serves this vault as ${s.profileId}. Every vault on the device has its own profile and its own token; one runner drains them all.` : "This vault has no Termux profile yet. Pairing asks the runner for one; it generates the token in Termux and answers with it. Pairing is also where the repository's place is decided: the vault itself, or one folder inside it (use Set up repository for that).",
        aliases: ["pair", "pairing"],
        action: () => void this.plugin.cmdPairThisVault()
      },
      {
        name: "Repository for this vault",
        desc: "Create a repository here or in one folder of the vault, clone an existing one, or change the remote. Everything that needs a password stays in Termux; this only does the parts that carry no secret.",
        aliases: ["clone", "init", "remote", "set up repository"],
        action: () => void this.plugin.cmdSetupRepository()
      },
      // Only shown when there is something to show: a repository set aside by
      // a re-clone. It is invisible otherwise, and a permanent empty row would
      // just be a question nobody has. The listing is async, so the row draws
      // itself hidden and appears when the manifests have been read.
      {
        name: "Previous repository copies",
        desc: "Checking\u2026",
        searchable: false,
        render: (setting) => {
          setting.settingEl.hide();
          void (async () => {
            const repos = await this.plugin.listPreviousRepos();
            if (repos.length === 0) return;
            const total = repos.reduce((n2, r) => n2 + r.sizeKb, 0);
            setting.setDesc(
              `${repos.length === 1 ? "One earlier repository was" : `${repos.length} earlier repositories were`} set aside by a re-clone and still use ${formatSize(total)}. Their history is intact; deleting is final.`
            );
            setting.addButton(
              (b) => b.setButtonText("Review").onClick(() => this.plugin.showPreviousRepoModal(repos, "Previous repository copies"))
            );
            setting.settingEl.show();
          })();
        }
      },
      {
        name: "Repository path (informational)",
        desc: "The repository's path as Termux sees it, e.g. /storage/emulated/0/Documents/Vault. When the repository is the folder above the vault, that folder; the vault's own path is derived from it. The runner config is authoritative.",
        control: { type: "text", key: "device.repoPathHint", placeholder: "/storage/emulated/0/\u2026" }
      }
    ];
  }
  // ------------------------------------------------- the four rule managers
  rulesItems() {
    return [
      note(
        "Protected paths, sparse exclusions, .gitignore and .git/info/exclude, each on a page of its own because the lists can get long. A page shows how many entries it holds."
      ),
      this.protectedPathsPage(),
      this.sparsePage(),
      this.gitignorePage(),
      this.excludePage()
    ];
  }
  protectedPathsPage() {
    const cur = () => this.plugin.deviceSettings;
    return {
      type: "page",
      name: "Protected paths",
      desc: "Paths the safety gate never lets a commit touch: the manual list plus, by default, everything the repository's sparse rules hide.",
      displayValue: () => `${this.plugin.effectiveProtectedPaths().length} effective`,
      items: [
        {
          name: "Auto-protect sparse exclusions",
          desc: "Paths hidden by the repository's own sparse rules join the protected set automatically (read from git on every status).",
          control: { type: "toggle", key: "device.autoProtectSparse" }
        },
        note(
          !cur().autoProtectSparse ? "Auto-protect is off: only the manual paths below are protected." : cur().derivedProtectedPaths.length ? `Derived from sparse checkout: ${cur().derivedProtectedPaths.join(", ")}` : "Derived from sparse checkout: none yet (run Status once to read them from git)."
        ),
        {
          type: "list",
          heading: "Manual paths",
          emptyState: "No manual paths. Add a folder that must never be committed as a deletion from this device.",
          items: cur().protectedPaths.map((p) => ({ name: p })),
          onDelete: (index) => {
            const p = cur().protectedPaths[index];
            if (p === void 0) return;
            void this.plugin.updateDeviceSettings({ protectedPaths: cur().protectedPaths.filter((x) => x !== p) }).then(() => this.update());
          },
          addItem: {
            name: "Add manual path",
            action: () => this.promptEntry("Add a protected path", "Folder/Subfolder", "Protect", "Path", async (v) => {
              const res = validateProtectedPaths([...cur().protectedPaths, v]);
              if (!res.ok) {
                new import_obsidian4.Notice(`Rejected "${res.offending}": ${res.reason}`);
                return;
              }
              await this.plugin.updateDeviceSettings({ protectedPaths: res.normalized });
              this.update();
            })
          }
        }
      ]
    };
  }
  sparsePage() {
    const sparse = this.plugin.lastKnownSparse();
    const excls = this.plugin.deviceSettings.derivedProtectedPaths;
    return {
      type: "page",
      name: "Sparse checkout exclusions",
      desc: "Paths hidden from THIS device's working tree (non-cone sparse checkout). Hiding never deletes anything from the repository; removing an exclusion materializes the files again.",
      displayValue: () => this.plugin.lastKnownSparse() ? `${this.plugin.deviceSettings.derivedProtectedPaths.length} hidden` : "run Status to load",
      items: [
        ...sparse && sparse.enabled === false ? [note("Sparse checkout is not enabled in this repository. Hiding the first path enables it.")] : [],
        {
          type: "list",
          heading: "Hidden on this device",
          emptyState: sparse ? "Nothing is hidden on this device." : "Run Status once to read the sparse rules from git.",
          items: excls.map((p) => ({ name: p })),
          onDelete: (index) => {
            const p = excls[index];
            if (p !== void 0) void this.plugin.cmdSparseShowAgain(p).then(() => this.update());
          },
          addItem: {
            name: "Hide a path on this device",
            action: () => this.promptEntry(
              "Hide a path on this device",
              "Folder/Subfolder",
              "Hide",
              "Path",
              (v) => this.plugin.cmdSparseExclude(v, true).then(() => this.update())
            )
          }
        }
      ]
    };
  }
  gitignorePage() {
    const entries = parseIgnoreEntries(this.plugin.currentGitignoreLines().join("\n"));
    const reload = this.reloadWording();
    return {
      type: "page",
      name: ".gitignore",
      desc: "A tracked file: entries apply to ALL devices once the change is committed and synced.",
      displayValue: () => `${parseIgnoreEntries(this.plugin.currentGitignoreLines().join("\n")).length} entries \xB7 shared`,
      items: [
        {
          type: "list",
          heading: "Entries",
          emptyState: `No entries, or the file has not been read yet. ${reload.name} reads it.`,
          items: entries.map((e) => ({ name: e })),
          onDelete: (index) => {
            const e = entries[index];
            if (e !== void 0) void this.plugin.gitignoreRemove(e).then(() => this.update());
          },
          addItem: {
            name: "Add an entry",
            action: () => this.promptEntry(
              "Add to .gitignore",
              "pattern, e.g. /Scratch/ or *.tmp",
              "Add",
              "Pattern",
              (v) => this.plugin.gitignoreAdd(v).then(() => this.update())
            )
          }
        },
        { ...reload, action: () => void this.plugin.loadGitignore().then(() => this.update()) }
      ]
    };
  }
  excludePage() {
    const entries = this.plugin.currentExcludeLines();
    const reload = this.reloadWording();
    return {
      type: "page",
      name: ".git/info/exclude",
      desc: "Local ignore rules stored inside .git. They never reach the remote or other devices.",
      displayValue: () => `${this.plugin.currentExcludeLines().length} entries \xB7 this clone only`,
      items: [
        {
          type: "list",
          heading: "Entries",
          emptyState: `No entries, or the file has not been read yet. ${reload.name} reads it.`,
          items: entries.map((e) => ({ name: e })),
          onDelete: (index) => {
            const e = entries[index];
            if (e === void 0) return;
            const path = e.replace(/^\//, "").replace(/\/$/, "");
            void this.plugin.cmdExcludeChange(path, false).then(() => this.update());
          },
          addItem: {
            name: "Add to exclude",
            action: () => this.promptEntry(
              "Add to .git/info/exclude",
              "Folder/Subfolder",
              "Exclude",
              "Path",
              (v) => this.plugin.cmdExcludeChange(v, true).then(() => this.update())
            )
          }
        },
        { ...reload, action: () => void this.plugin.refreshExcludeList().then(() => this.update()) }
      ]
    };
  }
  /** The row that reads a rule file again, worded for whoever does the reading on this device. */
  reloadWording() {
    return this.plugin.bridgeKind === "direct" ? { name: "Reload from disk", desc: "Read the file again. The list above is the copy the last status brought." } : {
      name: "Reload from Termux",
      desc: "Read the file again through the runner (one round trip). The list above is the copy the last status brought."
    };
  }
  /** One-line text prompt for the add rows; `onDone` may be async. */
  promptEntry(title, placeholder, submitLabel, subject, onDone) {
    entryPromptModal(this.app, { title, placeholder, submitLabel, subject }, onDone).open();
  }
  // ------------------------------------------------------------------ groups
  menuItems() {
    return [
      note("Which Git entries appear on right click / long tap of a file or folder. Stage/Unstage is always shown while the bridge is enabled."),
      {
        name: "Show .gitignore commands",
        desc: "Add to / remove from .gitignore (shared, synced through git).",
        control: { type: "toggle", key: "device.menuGitignore" }
      },
      {
        name: "Show sparse commands",
        desc: "Hide on this device / show again (sparse checkout exclusions).",
        control: { type: "toggle", key: "device.menuSparse" }
      },
      {
        name: "Show .git exclude commands",
        desc: "Add to / remove from .git/info/exclude (this clone only, never synced).",
        control: { type: "toggle", key: "device.menuExclude" }
      },
      {
        name: "Rows shown per group",
        desc: "How many rows the status panel draws in each group before it offers the rest. Every group can be long at once, and a folder of a few thousand new files arrives as one Git entry that expands into a row each. The group's count always states the true total. Device-local: what it costs is render time here.",
        control: {
          type: "dropdown",
          key: "device.rowsPerGroup",
          options: Object.fromEntries(ROWS_PER_GROUP_CHOICES.map((n2) => [String(n2), String(n2)]))
        }
      },
      {
        name: "Delete new files permanently",
        desc: "Off: deleting untracked files moves them to Obsidian's trash (.trash in the vault), which is the only way back for a file Git never recorded. On: they are deleted from disk. Device-local, because what it decides is whether .trash grows on this device.",
        control: { type: "toggle", key: "device.deleteUntrackedPermanently" }
      }
    ];
  }
  commitMessageItems() {
    const templates = this.plugin.sharedPrefs.commitTemplates;
    const templateIo = {
      get: () => this.plugin.sharedPrefs.commitTemplates,
      set: (next) => this.plugin.setSharedPref({ commitTemplates: next }),
      onChanged: () => this.update()
    };
    const slot = (name, desc, key) => {
      const cur = this.plugin.deviceSettings[key];
      const options = {};
      if (!templates.includes(cur)) options[cur] = `${cur} (not in the list)`;
      for (const t of templates) options[t] = t;
      options[NEW_TEMPLATE] = "+ New template\u2026";
      return { name, desc, control: { type: "dropdown", key: `slot.${key}`, options } };
    };
    return [
      {
        name: "Message templates",
        desc: `${templates.length} template(s). The commit window and the three automatic triggers below pick from this list; {{date}} becomes the current date and time using the format below. Shared across devices (data.json).`,
        action: () => new TemplateManagerModal(this.app, templateIo).open()
      },
      slot(
        "Sync-on-close message",
        "What the fire-and-forget sync commits with when Obsidian goes to the background. Device-local.",
        "syncOnCloseTemplate"
      ),
      slot("Automatic sync message", "What the periodic sync and sync-on-open commit with. Device-local.", "autoCommitTemplate"),
      slot(
        "Sync message",
        "What the Sync command commits with when you did not type a message. A merge in progress always uses git's own prepared merge message instead. Device-local.",
        "syncTemplate"
      ),
      {
        name: "{{date}} format",
        desc: "Tokens: YYYY, YY, MM, DD, HH, mm, ss (the same spelling obsidian-git uses). Local time on each device. Shared across devices.",
        control: { type: "text", key: "shared.commitDateFormat", placeholder: DEFAULT_COMMIT_DATE_FORMAT }
      },
      {
        name: "Recently typed messages to remember",
        desc: "The commit window offers this many of your recent messages beside the templates. 0 turns the list off. The list is typing history and stays on this device.",
        control: { type: "number", key: "device.recentCommitMessagesMax", min: 0, max: 50, step: 1 }
      }
    ];
  }
  notificationItems() {
    const colorFields = [
      { key: "diffAddBg", name: "Added line background", desc: "Diff pane" },
      { key: "diffAddHl", name: "Added characters", desc: "Diff pane, intra-line highlight" },
      { key: "diffDelBg", name: "Deleted line background", desc: "Diff pane" },
      { key: "diffDelHl", name: "Deleted characters", desc: "Diff pane, intra-line highlight" },
      { key: "conflictLocalBg", name: "LOCAL side background", desc: "Conflict pane (yours)" },
      { key: "conflictRemoteBg", name: "REMOTE side background", desc: "Conflict pane (theirs)" }
    ];
    const colorPage = (mode) => ({
      type: "page",
      name: mode === "dark" ? "Colours (dark theme)" : "Colours (light theme)",
      visible: () => this.plugin.sharedPrefs.customColors,
      items: [
        ...colorFields.map(
          (f) => ({
            name: f.name,
            desc: f.desc,
            control: { type: "color", key: `color.${mode}.${f.key}` }
          })
        ),
        {
          name: "Reset to the defaults",
          desc: "Restores the values this plugin ships with for this theme.",
          action: () => {
            void this.plugin.setSharedPref({ [mode === "dark" ? "colorsDark" : "colorsLight"]: { ...DEFAULT_COLORS[mode] } }).then(() => this.update());
          }
        }
      ]
    });
    return [
      {
        name: "Show a result window on success",
        desc: "Off: successful operations only update the status panel (and the log). Failures, conflicts and safety blocks are always shown as a window.",
        control: { type: "toggle", key: "device.showSuccessModals" }
      },
      {
        name: "Short messages",
        desc: "Where brief informational messages go. Note: a plugin cannot raise native Android toasts, so the choices are Obsidian's own notice, the status panel, or the log only.",
        control: {
          type: "dropdown",
          key: "device.notificationMode",
          options: { notice: "Obsidian notice (toast)", "status-only": "Status panel only", "log-only": "Operation log only" }
        }
      },
      {
        name: "Name the file above the Git menu",
        desc: "Show the folder and the file name at the top of the Git context menu, above the entries. On by default: a panel row truncates the name and the file explorer shows no path at all, so without it the menu can offer 'Discard changes' over a file it never identifies. A deep path costs two or three rows. Cosmetic and shared across devices (stored in data.json).",
        control: { type: "toggle", key: "shared.showMenuHeader" }
      },
      {
        name: "Spell the change out in the status panel",
        desc: "Show 'modified', 'conflicted' or 'deleted' beside a file name. On by default. Mobile only, on desktop the tooltip carries it, and the change letter at the end of the row states it either way, so turning this off gives long names more room. Cosmetic and shared across devices (stored in data.json).",
        control: { type: "toggle", key: "shared.showChangeWords" }
      },
      {
        name: "Git signs in the file explorer",
        desc: "Mark changed files in Obsidian's file explorer with a letter (M modified, A added, D deleted, U untracked, ! conflict) and every folder holding one with a dot. On by default. Taken from the last status, so it is as current as the Git panel. Cosmetic and shared across devices (stored in data.json).",
        control: { type: "toggle", key: "shared.showExplorerSigns" }
      },
      {
        name: "Open the output panel for long operations",
        desc: "Show what Termux is saying, by itself, once an operation has run for 30 seconds. Off by default: a panel that appears on its own takes a slot in the sidebar while you are reading something else. Either way, tapping the state line in the Git panel (the one that counts the seconds) opens it. Cosmetic and shared across devices.",
        control: { type: "toggle", key: "shared.openOutputForLongOps" }
      },
      {
        name: "Wrap long lines",
        desc: "Wrap lines in the diff and conflict panes instead of scrolling horizontally. In the conflict pane the line numbers and the Keep buttons stay pinned to the left edge while the text scrolls, so no control can end up out of reach. Cosmetic and shared across devices (stored in data.json).",
        control: { type: "toggle", key: "shared.wrapDiffLines" }
      },
      {
        name: "Side-by-side diff",
        desc: "Show a diff in two columns, the old version on the left and the new one on the right. Used only in a pane at least 640 pixels wide: a narrower pane, such as a phone sidebar, keeps the single-column layout. Long lines wrap inside their column. Cosmetic and shared across devices (stored in data.json).",
        control: { type: "toggle", key: "shared.sideBySideDiff" }
      },
      {
        name: "Show invisible characters in diffs",
        desc: "Render whitespace as glyphs in the diff pane: \xB7 space, \u2192 tab, \u240D CR. Makes leading/trailing whitespace visible. Note: copying from the diff then copies the glyphs, not the original whitespace.",
        control: { type: "toggle", key: "shared.showInvisibles" }
      },
      {
        name: "Compare changed lines by",
        desc: "What gets highlighted inside a line that changed, in the diff pane, the file history and the conflict pane. Words suit prose: 'brown' becoming 'red' is one word replaced. Characters suit paths, identifiers and numbers, where one letter is the whole edit.",
        control: { type: "dropdown", key: "shared.inlineDiffUnit", options: { word: "Words", char: "Characters" } }
      },
      {
        name: "Keep line selection when opening another file",
        desc: "The diff pane is reused for every diff. Off: opening another file leaves line-selection mode, so a diff never arrives already in it. On: the mode stays. The ticked lines are dropped either way: they point at lines of the diff that was on screen.",
        control: { type: "toggle", key: "shared.keepLineSelection" }
      },
      {
        name: "Show raw conflict markers",
        desc: "In the conflict pane: show the file's <<<<<<< / ======= / >>>>>>> lines as they really are, with the side labels and Keep buttons on separate rows. Off: the markers stay hidden under those rows.",
        control: { type: "toggle", key: "shared.showConflictMarkers" }
      },
      {
        name: "Custom colours in the diff and conflict panes",
        desc: "Off: the panes follow your theme. On: the colours on the two pages below are used. Cosmetic and shared across devices (stored in data.json).",
        control: { type: "toggle", key: "shared.customColors" }
      },
      colorPage("dark"),
      colorPage("light"),
      {
        name: "Diff size limit",
        desc: "How much of one diff the pane builds at a time. The runner keeps whole hunks within the limit and never a partial one, and the pane says how many it left out, with a one-tap way to fetch the rest for that diff alone. Every diff line costs about a dozen elements to draw, so this is a per-phone decision and stays device-local.",
        control: {
          type: "dropdown",
          key: "device.diffLimitKb",
          options: Object.fromEntries(DIFF_LIMIT_CHOICES_KB.map((kb) => [String(kb), kb >= 1024 ? `${kb / 1024} MB` : `${kb} KB`]))
        }
      },
      {
        name: "Auto-refresh status (seconds)",
        desc: "While the status panel is open, run a status this often to pick up outside changes. 0 disables it. Each refresh wakes Termux: consider battery before choosing a small interval. Device-local.",
        control: { type: "number", key: "device.statusRefreshSeconds", min: 0, step: 1, placeholder: "0" }
      }
    ];
  }
  footprintItems() {
    const fp = this.plugin.footprintState();
    const fpNote = !this.plugin.footprintAvailable() ? "Needs runner v14 on this device. Update the runner in Termux, then run Status once." : fp === null && this.plugin.bridgeKind === "direct" ? "The repository's state has not been read yet this session. A toggle checks it first, then asks to confirm." : fp === null ? "The repository's state has not been read yet this session: a toggle checks it first, then asks to confirm." : "";
    return [
      ...fpNote === "" ? [] : [note(fpNote)],
      {
        name: "Shallow history",
        desc: "Keep only the newest commits on this device; the remote and your other devices keep everything. The history panels here reach only what stays, and enabling this also clears this device's reflog, without that the old commits stay pinned and nothing is freed. Turning it off downloads the full history back. Space returns after Clean up repository storage.",
        control: { type: "toggle", key: "footprint.shallow", disabled: () => !this.plugin.footprintAvailable() }
      },
      {
        name: "Shallow depth",
        desc: "How many newest commits stay when shallow history is enabled. Takes effect on the next enable.",
        control: { type: "number", key: "device.shallowDepth", step: 1, placeholder: "100" }
      },
      {
        name: "Partial clone (blob:none)",
        desc: "Fetch file content on demand instead of holding all of it. With sparse checkout the hidden files' content is never downloaded at all, but 'Show again' and old file versions then need the network. Turning it off downloads everything back first. Run Clean up repository storage after enabling to shed content that is already downloaded.",
        control: { type: "toggle", key: "footprint.partial", disabled: () => !this.plugin.footprintAvailable() }
      }
    ];
  }
  /**
   * Switching commit or push ON for a device whose last push was refused is
   * the one change here that can hurt later, so it asks first. Resolves true
   * when the write may go ahead.
   */
  async confirmAllowDespiteDenial(field, value) {
    const switchingOn = value === true && (field === "allowCommit" || field === "allowPush");
    if (switchingOn && this.plugin.pushRightsUnknown()) await this.plugin.checkPushRights(false, true);
    const remote = this.plugin.pushDeniedRemote();
    if (value !== true || remote === "" || field !== "allowCommit" && field !== "allowPush") {
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      new ConfirmModal(
        this.app,
        {
          title: "This account cannot push to the remote",
          body: [
            `The last push from this device was refused: the account it signs in with has no right to write to ${remote}.`,
            field === "allowCommit" ? "With commits switched on, work recorded here stays on this device. Every later pull then has to merge the remote into commits that can never leave, and conflicts pile up locally." : "With push switched on, every sync will try again and fail the same way until the account is given write access.",
            "Switch it on only if the account's rights have changed. The first push that succeeds clears this warning."
          ],
          confirmLabel: "Switch on anyway",
          danger: true
        },
        (confirmed) => resolve(confirmed)
      ).open();
    });
  }
  remoteItems() {
    const denied = this.plugin.pushDeniedRemote();
    return [
      note(
        denied !== "" ? `The last push from this device was refused: the account has no right to write to ${denied}. Until a push succeeds, nothing automatic commits or pushes here; pulling goes on.` : "For a device whose account may read the repository and not write to it: switch commit and push off and it only ever pulls, so no local commits pile up into merges."
      ),
      {
        name: "Allow pull",
        desc: "Take the remote's work in: Pull, the pull step of Sync, and the automatic ones.",
        control: { type: "toggle", key: "device.allowPull" }
      },
      {
        name: "Allow commit",
        desc: "Record work on this device: Commit, the commit step of Sync, and every automatic commit.",
        control: { type: "toggle", key: "device.allowCommit" }
      },
      {
        name: "Allow push",
        desc: "Send commits to the remote: Push and the push step of Sync.",
        control: { type: "toggle", key: "device.allowPush" }
      },
      {
        name: "Ask before committing a file larger than (MB, 0 = never)",
        desc: "GitHub refuses any file above 100 MB, and a push the remote refuses leaves a commit here that cannot be sent. Commit and Sync ask first; an automatic sync does not commit such a file and says which one it is.",
        control: { type: "number", key: "device.largeFileWarnMb", min: 0, step: 1 }
      },
      {
        name: "Ask before committing more than (MB in all, 0 = never)",
        desc: "The size of everything staged for one commit. Hosts drop a push of a few gigabytes; GitHub's limit is 2 GB.",
        control: { type: "number", key: "device.largeCommitWarnMb", min: 0, step: 1 }
      }
    ];
  }
  automaticItems() {
    return [
      ...this.remoteItems(),
      {
        name: "When Obsidian opens",
        desc: "Pull brings work in and changes nothing you have not seen. Sync also commits and pushes, so on every launch it publishes whatever is lying around: including the workspace file Obsidian rewrites just by being opened. Nothing is the default.",
        control: {
          type: "dropdown",
          key: "device.onOpenAction",
          options: { nothing: "Nothing", pull: "Pull", sync: "Sync (commit and push too)" }
        }
      },
      {
        name: "Sync when Obsidian goes to the background",
        desc: "Queues a sync the moment Obsidian starts losing the screen, while Android still lets it reach Termux. If that moment is missed, Android holds the trigger until you come back and the sync runs then, if that is within about 13 minutes; later than that it is dropped. Nothing is queued when there is nothing local to send.",
        control: { type: "toggle", key: "device.autoSyncOnClose" }
      },
      {
        name: "Periodic sync while Obsidian is open (minutes, 0 = off)",
        desc: "Every tick first asks what the plugin already knows: edits since the last sync, uncommitted changes, commits the remote does not have. A tick with nothing local to send is skipped without contacting Termux.",
        control: { type: "number", key: "device.periodicSyncMinutes", min: 0, step: 1 }
      },
      {
        name: "Minimum interval between automatic syncs (minutes)",
        desc: "A debounce between any two automatic syncs (periodic, on open, on close). Lower it to let them run closer together.",
        control: { type: "number", key: "device.minAutoSyncIntervalMinutes", step: 1 }
      },
      {
        name: "Only sync on Wi-Fi (best effort)",
        desc: "Uses the WebView network API when available; skipped silently when the API is missing.",
        control: { type: "toggle", key: "device.wifiOnly" }
      },
      {
        name: "Skip automatic sync when battery is low (best effort)",
        control: { type: "toggle", key: "device.skipOnLowBattery" }
      },
      {
        name: "Reload the plugin by itself when it is updated",
        desc: "The plugin checks every few minutes whether its files in the vault are a different build from the one running: an update from Community plugins, or a pull that brought this plugin from another device. Off: a notice with a Reload button. On: it reloads by itself as soon as no git operation is running.",
        control: { type: "toggle", key: "device.reloadWhenUpdatedOnDisk" }
      }
    ];
  }
  advancedItems() {
    return [
      {
        name: "Operation log",
        desc: "Recent bridge operations (URLs redacted). Lives here since the panel strip slot went to the tree/list toggle; also available as the 'Open operation log' command.",
        action: () => this.plugin.openOperationLog()
      },
      {
        name: "Operation timeout (seconds)",
        desc: `How long to wait for the runner before giving up. Default ${DEFAULT_DEVICE_SETTINGS.opTimeoutSeconds}. Fetch, pull, push and sync never get less than ${MIN_NETWORK_TIMEOUT_SECONDS}s whatever is set here, and cloning has its own much larger budget: those wait for a network, not for git. Giving up does not stop the runner: it finishes what it started, and a result that lands later is picked up, so a short value buys nothing but alarming windows.`,
        // Let deviceWrite validate the number so an invalid entry gets feedback
        // instead of silently retaining the old value.
        control: { type: "number", key: "device.opTimeoutSeconds", step: 1 }
      },
      {
        name: "Companion intent URI template",
        desc: 'Advanced. "{id}" is replaced by the request id; change it only if the companion app uses a custom scheme.',
        control: { type: "text", key: "device.companionUriTemplate", placeholder: "nativegitbridge://run?id={id}" }
      },
      {
        name: "Reset device-local settings",
        desc: "Restores all settings on this device to defaults. The vault and repository are not touched.",
        action: () => {
          new ConfirmModal(
            this.app,
            {
              title: "Reset device-local settings?",
              body: [
                "This resets Native Git Bridge settings on this device only.",
                "The repository, the vault, and other devices are not affected."
              ],
              confirmLabel: "Reset settings",
              danger: true
            },
            async (confirmed) => {
              if (!confirmed) return;
              await this.plugin.resetDeviceSettings();
              this.update();
            }
          ).open();
        }
      }
    ];
  }
};
var NEW_TEMPLATE = "__new__";
function splitKey(key) {
  const i = key.indexOf(".");
  return i < 0 ? [key, ""] : [key.slice(0, i), key.slice(i + 1)];
}
var NUMERIC_DEVICE_FIELDS = /* @__PURE__ */ new Set([
  "opTimeoutSeconds",
  "statusRefreshSeconds",
  "shallowDepth",
  "recentCommitMessagesMax",
  "periodicSyncMinutes",
  "minAutoSyncIntervalMinutes",
  "largeFileWarnMb",
  "largeCommitWarnMb",
  "rowsPerGroup",
  "diffLimitKb"
]);
function clampInt(value, min, max, fallback) {
  const n2 = typeof value === "number" ? value : parseInt(typeof value === "string" ? value : "", 10);
  if (!Number.isFinite(n2)) return fallback;
  return Math.min(max, Math.max(min, Math.floor(n2)));
}
function note(text) {
  return {
    name: "",
    searchable: false,
    render: (setting) => {
      setting.settingEl.empty();
      setting.settingEl.addClass("ngb-setting-block");
      setting.settingEl.createEl("p", { cls: "ngb-settings-note", text });
    }
  };
}
function block(name, draw) {
  return {
    name,
    searchable: false,
    render: (setting) => {
      setting.settingEl.empty();
      setting.settingEl.addClass("ngb-setting-block");
      draw(setting.settingEl);
    }
  };
}

// src/bridge/protocol.ts
function makeRequestId(now, rand) {
  const ts = now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
  return `r-${ts}-${rand}`;
}
function randomSuffix(len = 6) {
  const alphabet = "abcdefghijklmnopqrstuvwxyz0123456789";
  const arr = new Uint8Array(len);
  const c = typeof activeWindow !== "undefined" ? activeWindow.crypto : void 0;
  if (c?.getRandomValues) c.getRandomValues(arr);
  else for (let i = 0; i < len; i++) arr[i] = Math.floor(Math.random() * 256);
  let s = "";
  for (const b of arr) s += alphabet[b % alphabet.length];
  return s;
}
function createRequest(action, args, token, timeoutSeconds, now = /* @__PURE__ */ new Date(), rand = randomSuffix(), profileId = "") {
  const id = makeRequestId(now, rand);
  if (!isValidRequestId(id)) throw new Error(`Generated invalid request id: ${id}`);
  const req = {
    protocolVersion: PROTOCOL_VERSION,
    id,
    token,
    action,
    createdAt: now.toISOString(),
    timeoutSeconds,
    args
  };
  if (isValidProfileId(profileId)) req.profileId = profileId;
  return req;
}
function isValidProfileId(id) {
  return /^p-[0-9a-f]{8,32}$/.test(id);
}
function serializeRequest(req) {
  return JSON.stringify(req, null, 2);
}
function parseResult(text) {
  let obj;
  try {
    obj = JSON.parse(text);
  } catch {
    return null;
  }
  if (!isResultShape(obj)) return null;
  return obj;
}
function isResultShape(o) {
  if (typeof o !== "object" || o === null) return false;
  const r = o;
  return typeof r.protocolVersion === "number" && typeof r.id === "string" && typeof r.action === "string" && typeof r.ok === "boolean" && typeof r.exitCode === "number";
}

// src/bridge/BridgeClient.ts
var CancelToken = class {
  constructor() {
    this.cancelled = false;
  }
  cancel() {
    this.cancelled = true;
  }
};
var BridgeClient = class {
  constructor(fs, paths, opts = {}) {
    this.fs = fs;
    this.paths = paths;
    this.opts = opts;
  }
  now() {
    return this.opts.now ? this.opts.now() : Date.now();
  }
  sleep(ms) {
    if (this.opts.sleep) return this.opts.sleep(ms);
    return new Promise((r) => window.setTimeout(r, ms));
  }
  async ensureRuntimeDirs() {
    for (const dir of this.paths.all()) {
      if (!await this.fs.exists(dir)) await this.fs.mkdir(dir);
    }
  }
  /** Write the request file. Never composes shell strings; the runner reads JSON. */
  async submit(req) {
    await this.ensureRuntimeDirs();
    await this.fs.write(this.paths.requestFile(req.id), serializeRequest(req));
  }
  /**
   * Poll only while a request is pending. With whileProgressUpToMs, progress
   * resets the idle timer up to the overall limit in milliseconds.
   */
  async awaitResult(id, timeoutMs, cancel, whileProgressUpToMs) {
    const started = this.now();
    let deadline = started + timeoutMs;
    const hardStop = whileProgressUpToMs === void 0 ? deadline : started + Math.max(timeoutMs, whileProgressUpToMs);
    let seen = null;
    let nextLook = started + PROGRESS_LOOK_MS;
    const interval = this.opts.pollIntervalMs ?? POLL_INTERVAL_MS;
    const file = this.paths.resultFile(id);
    for (; ; ) {
      if (cancel?.cancelled) return { kind: "cancelled" };
      if (await this.fs.exists(file)) {
        const text = await this.fs.read(file);
        const result = parseResult(text);
        if (result && result.id === id) return { kind: "result", result };
      }
      const now = this.now();
      if (whileProgressUpToMs !== void 0 && (now >= nextLook || now >= deadline)) {
        nextLook = now + PROGRESS_LOOK_MS;
        const raw = await this.readProgress(id);
        const mark = raw === null ? null : `${raw.length}:${raw.slice(-64)}`;
        if (mark !== seen) {
          if (seen !== null) deadline = Math.min(now + timeoutMs, hardStop);
          seen = mark;
        }
      }
      if (now >= deadline) return { kind: "timeout" };
      await this.sleep(interval);
    }
  }
  /**
   * Missing progress files are normal on older runners. Continue waiting for the
   * result.
   */
  async readProgress(id) {
    const file = this.paths.progressFile(id);
    try {
      if (!await this.fs.exists(file)) return null;
      const raw = await this.fs.read(file);
      return raw.length > 0 ? raw : null;
    } catch {
      return null;
    }
  }
  /** Signal cancellation: the runner skips not-yet-started requests. */
  async requestCancel(id) {
    await this.ensureRuntimeDirs();
    await this.fs.write(this.paths.cancelFile(id), "");
  }
  /** Remove a consumed result and its cancel flag. */
  async consume(id) {
    for (const f of [this.paths.resultFile(id), this.paths.cancelFile(id)]) {
      try {
        if (await this.fs.exists(f)) await this.fs.remove(f);
      } catch {
      }
    }
  }
  /** How many requests are queued and not processed yet (shown in diagnostics). */
  async pendingRequestCount() {
    if (!await this.fs.exists(this.paths.requestsDir)) return 0;
    return (await this.fs.listFiles(this.paths.requestsDir)).filter((f) => f.endsWith(".json")).length;
  }
  /**
   * Delete files older than the retention window, and orphaned results from a
   * previous session (recovery after Obsidian was killed mid-operation).
   * Age is derived from the timestamp embedded in the request id.
   */
  async cleanupOld() {
    let removed = 0;
    const cutoff = this.now() - RESULT_RETENTION_MS;
    for (const dir of [
      this.paths.requestsDir,
      this.paths.resultsDir,
      this.paths.cancelDir,
      this.paths.doneDir,
      // Progress streams deliberately outlive their request, so that a log
      // bundle shared afterwards can carry them. Nothing else would ever
      // remove them; the runner sweeps its side on the same 24 h rule.
      this.paths.progressDir
    ]) {
      let files;
      try {
        files = await this.fs.listFiles(dir);
      } catch {
        continue;
      }
      for (const f of files) {
        const ts = idTimestampMs(basename(f));
        if (ts !== null && ts < cutoff) {
          try {
            await this.fs.remove(f);
            removed++;
          } catch {
          }
        }
      }
    }
    return removed;
  }
  /** Collect results present on disk whose ids we did not consume (crash recovery). */
  async listOrphanResults() {
    if (!await this.fs.exists(this.paths.resultsDir)) return [];
    const out2 = [];
    for (const f of await this.fs.listFiles(this.paths.resultsDir)) {
      try {
        const r = parseResult(await this.fs.read(f));
        if (r) out2.push(r);
      } catch {
      }
    }
    return out2;
  }
};
function basename(p) {
  const i = p.lastIndexOf("/");
  return i >= 0 ? p.slice(i + 1) : p;
}
function idTimestampMs(fileName) {
  const m = /^r-(\d{8})T(\d{4,6})Z?/.exec(fileName);
  if (!m) return null;
  const d = m[1];
  const t = (m[2] + "00").slice(0, 6);
  const iso = `${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T${t.slice(0, 2)}:${t.slice(2, 4)}:${t.slice(4, 6)}Z`;
  const ms = Date.parse(iso);
  return Number.isNaN(ms) ? null : ms;
}

// src/bridge/runtimePaths.ts
var RuntimePaths = class {
  constructor(configDir) {
    this.root = `${configDir}/plugins/${PLUGIN_ID}/${RUNTIME_DIR_NAME}`;
  }
  get requestsDir() {
    return `${this.root}/${REQUESTS_DIR}`;
  }
  get resultsDir() {
    return `${this.root}/${RESULTS_DIR}`;
  }
  get cancelDir() {
    return `${this.root}/${CANCEL_DIR}`;
  }
  get doneDir() {
    return `${this.root}/${DONE_DIR}`;
  }
  get progressDir() {
    return `${this.root}/${PROGRESS_DIR}`;
  }
  requestFile(id) {
    return `${this.requestsDir}/${id}.json`;
  }
  /** The runner appends git's stderr here while the request runs. */
  progressFile(id) {
    return `${this.progressDir}/${id}.txt`;
  }
  resultFile(id) {
    return `${this.resultsDir}/${id}.json`;
  }
  cancelFile(id) {
    return `${this.cancelDir}/${id}`;
  }
  all() {
    return [
      this.root,
      this.requestsDir,
      this.resultsDir,
      this.cancelDir,
      this.doneDir,
      this.progressDir
    ];
  }
};

// src/bridge/transport.ts
function bridgeKindFor(p) {
  if (p.isAndroidApp) return "companion";
  if (p.isDesktopApp && (p.isMacOS || p.isWin || p.isLinux)) return "direct";
  return "none";
}
var CompanionIntentTransport = class {
  constructor(uriTemplate, openUri) {
    this.uriTemplate = uriTemplate;
    this.openUri = openUri;
  }
  trigger(requestId, options) {
    const safeId = encodeURIComponent(requestId);
    let uri = this.uriTemplate.replace("{id}", safeId);
    if (options?.quiet) uri += (uri.includes("?") ? "&" : "?") + "quiet=1";
    this.openUri(uri);
    return { kind: "intent" };
  }
};
var DirectGitTransport = class {
  constructor(files, paths, run, refuse) {
    this.files = files;
    this.paths = paths;
    this.run = run;
    this.refuse = refuse;
  }
  trigger(requestId) {
    void this.process(requestId);
    return { kind: "direct" };
  }
  /** Exposed for tests; `trigger` is the entry point. */
  async process(requestId) {
    const reqFile = this.paths.requestFile(requestId);
    let req;
    try {
      req = JSON.parse(await this.files.read(reqFile));
    } catch {
      return;
    }
    if (typeof req !== "object" || req === null || req.id !== requestId) return;
    let result;
    try {
      if (await this.files.exists(this.paths.cancelFile(requestId))) {
        result = this.refuse(req, "CANCELLED", "The request was cancelled before it started.");
      } else {
        result = await this.run(req);
      }
    } catch (e) {
      result = this.refuse(req, "RUNNER_INTERNAL", e instanceof Error ? e.message : String(e));
    }
    await this.files.write(this.paths.resultFile(requestId), JSON.stringify(result, null, 2));
    try {
      await this.files.remove(reqFile);
    } catch {
    }
  }
};

// src/ops/OperationLog.ts
var _OperationLog = class _OperationLog {
  constructor(store) {
    this.store = store;
    this.entries = [];
    const raw = store.getValue(_OperationLog.KEY);
    if (raw) {
      try {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          this.entries = parsed.slice(-LOG_MAX_ENTRIES);
        }
      } catch {
      }
    }
  }
  add(level, action, message, detail) {
    this.entries.push({
      ts: (/* @__PURE__ */ new Date()).toISOString(),
      level,
      action,
      message: redact(message),
      detail: detail !== void 0 ? redact(truncate(detail, 8 * 1024)) : void 0
    });
    if (this.entries.length > LOG_MAX_ENTRIES) {
      this.entries = this.entries.slice(-LOG_MAX_ENTRIES);
    }
    this.persist();
  }
  list() {
    return this.entries;
  }
  clear() {
    this.entries = [];
    this.persist();
  }
  persist() {
    this.store.setValue(_OperationLog.KEY, JSON.stringify(this.entries));
  }
};
_OperationLog.KEY = "oplog";
var OperationLog = _OperationLog;
function redact(s) {
  return s.replace(
    /(\w+:\/\/)([^/\s@]+)@/g,
    (m, scheme, userinfo) => userinfo === "git" ? m : `${scheme}***@`
  ).replace(/\b(gh[pousr]_|github_pat_|glpat-)[A-Za-z0-9_-]{8,}/g, "$1***").replace(/\b(Bearer|token)\s+[A-Za-z0-9._-]{8,}/gi, "$1 ***");
}
function truncate(s, max) {
  return s.length > max ? s.slice(0, max) + `
\u2026 (${s.length - max} more bytes truncated)` : s;
}

// src/ops/progressStream.ts
function collapseProgress(raw) {
  return raw.split("\n").map((line) => {
    const chunks = line.split("\r");
    return (chunks[chunks.length - 1] ?? "").replace(/[ \t]+$/, "");
  }).join("\n");
}
function lastProgressLine(raw, maxChars = 64) {
  const lines = collapseProgress(raw).split("\n").map((l) => l.trim()).filter((l) => l.length > 0);
  const last = lines[lines.length - 1];
  if (last === void 0) return null;
  const clean2 = redact(last);
  return clean2.length > maxChars ? clean2.slice(0, maxChars - 1) + "\u2026" : clean2;
}
function progressForBundle(raw, maxBytes = 8 * 1024) {
  const text = redact(collapseProgress(raw)).replace(/\n{3,}/g, "\n\n").trim();
  if (text.length <= maxBytes) return text;
  const kept = text.slice(text.length - maxBytes);
  const from = kept.indexOf("\n");
  return `\u2026 (${text.length - maxBytes} earlier bytes omitted)
${from >= 0 ? kept.slice(from + 1) : kept}`;
}

// src/git/remoteUrl.ts
var MAX_REMOTE_URL_LENGTH = 512;
var REASONS = {
  empty: "Enter the repository URL.",
  "too-long": `The URL is longer than ${MAX_REMOTE_URL_LENGTH} characters.`,
  "option-like": "A URL may not start with '-': git would read it as an option, not an address.",
  "not-printable-ascii": "The URL contains a space or a character that is not plain ASCII. Copy it again from your git host.",
  credentials: "This URL carries credentials before the '@'. Use the clean https://host/\u2026 form: credentials stay in Termux (asked for once and saved there), and this plugin never handles one. A token pasted as the username is still a token: a real vault lost its working setup to exactly that shape.",
  "unsupported-scheme": "Use https://host/owner/repo.git, ssh://host/path, git@host:owner/repo.git, or file:///absolute/path for a local copy. Plain http and git:// are not accepted."
};
var PRINTABLE_ASCII = /^[!-~]+$/;
var CREDENTIALS = /^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/@]*:[^/@]*@/;
var HTTPS_USERINFO = /^https:\/\/[^/@]+@/i;
var SCP_LIKE = /^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+:[^ ]+$/;
function validateRemoteUrl(raw) {
  const url = raw.trim();
  const fail2 = (problem) => ({
    ok: false,
    url,
    problem,
    reason: REASONS[problem]
  });
  if (url === "") return fail2("empty");
  if (url.length > MAX_REMOTE_URL_LENGTH) return fail2("too-long");
  if (url.startsWith("-")) return fail2("option-like");
  if (!PRINTABLE_ASCII.test(url)) return fail2("not-printable-ascii");
  if (CREDENTIALS.test(url)) return fail2("credentials");
  if (HTTPS_USERINFO.test(url)) return fail2("credentials");
  if (url.startsWith("https://") || url.startsWith("ssh://") || url.startsWith("file:///")) {
    return { ok: true, url };
  }
  if (SCP_LIKE.test(url)) return { ok: true, url };
  return fail2("unsupported-scheme");
}
function redactRemoteUrl(url) {
  return url.replace(/^([A-Za-z][A-Za-z0-9+.-]*:\/\/)[^/@]+@/, "$1***@");
}
function remoteFileUrl(remote, path, commit) {
  if (!/^[0-9a-f]{7,40}$/i.test(commit)) return null;
  let host = "";
  let repo = "";
  const https = /^https:\/\/(?:[^/@]+@)?([A-Za-z0-9._-]+)\/(.+)$/.exec(remote.trim());
  const scp = /^[A-Za-z0-9._-]+@([A-Za-z0-9._-]+):(.+)$/.exec(remote.trim());
  if (https) {
    host = https[1].toLowerCase();
    repo = https[2];
  } else if (scp) {
    host = scp[1].toLowerCase();
    repo = scp[2];
  } else {
    return null;
  }
  repo = repo.replace(/\.git$/, "").replace(/\/+$/, "");
  if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(repo)) return null;
  const encPath = path.split("/").map(encodeURIComponent).join("/");
  if (host === "github.com") return `https://github.com/${repo}/blob/${commit}/${encPath}`;
  if (host === "gitlab.com") return `https://gitlab.com/${repo}/-/blob/${commit}/${encPath}`;
  return null;
}
function isValidBranchName(name) {
  if (name === "" || name.length > 100) return false;
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(name)) return false;
  if (name.includes("..") || name.includes("//")) return false;
  if (name.endsWith(".lock") || name.endsWith("/")) return false;
  return true;
}

// src/desktop/gitExec.ts
var MAX_OUTPUT_BYTES = 256 * 1024 * 1024;
var STOP_ANSWER_MS = 3e3;
var STDERR_KEEP_CHARS = 64 * 1024;
function idleStopNote(idleTimeoutMs) {
  return `(stopped: nothing arrived from the remote for ${Math.round(idleTimeoutMs / 1e3)}s)`;
}
function nodeRequire() {
  if (typeof window === "undefined") return null;
  const { require: require2 } = window;
  return typeof require2 === "function" ? require2 : null;
}
function nodeExec() {
  const req = nodeRequire();
  if (req === null) return null;
  let cp;
  let inherited;
  let windows;
  try {
    cp = req("child_process");
    const proc = req("process");
    inherited = proc.env;
    windows = proc.platform === "win32";
  } catch {
    return null;
  }
  const stop = (child) => {
    if (windows && typeof child.pid === "number") {
      try {
        cp.execFile("taskkill", ["/PID", String(child.pid), "/T", "/F"], { windowsHide: true }, () => void 0);
        return;
      } catch {
      }
    }
    child.kill();
  };
  return (file, args, opts = {}) => new Promise((answer) => {
    let answered = false;
    const resolve = (result) => {
      if (answered) return;
      answered = true;
      answer(result);
    };
    let errSoFar = "";
    const giveUpWaiting = (note2) => {
      window.setTimeout(() => {
        if (idleTimer !== null) window.clearTimeout(idleTimer);
        if (totalTimer !== null) window.clearTimeout(totalTimer);
        resolve({ code: -1, stdout: "", stderr: errSoFar === "" ? note2 : `${errSoFar}
${note2}` });
      }, STOP_ANSWER_MS);
    };
    let idleTimer = null;
    let idleStopped = false;
    let totalTimer = null;
    let timedOut = false;
    const child = cp.execFile(
      file,
      args,
      {
        cwd: opts.cwd,
        env: { ...inherited, ...opts.env ?? {} },
        maxBuffer: MAX_OUTPUT_BYTES,
        windowsHide: true,
        encoding: opts.stdoutBase64 ? "buffer" : "utf8"
      },
      (error, rawOut, rawErr) => {
        const stdout = typeof rawOut === "string" ? rawOut : rawOut?.toString(opts.stdoutBase64 ? "base64" : "utf8") ?? "";
        const stderr = typeof rawErr === "string" ? rawErr : rawErr?.toString("utf8") ?? "";
        if (idleTimer !== null) window.clearTimeout(idleTimer);
        if (totalTimer !== null) window.clearTimeout(totalTimer);
        if (timedOut && !idleStopped) {
          const note2 = `(timed out after ${Math.round((opts.timeoutMs ?? 0) / 1e3)}s)`;
          resolve({ code: -1, stdout, stderr: stderr === "" ? note2 : `${stderr}
${note2}` });
          return;
        }
        if (idleStopped) {
          const note2 = idleStopNote(opts.idleTimeoutMs ?? 0);
          resolve({ code: -1, stdout, stderr: stderr === "" ? note2 : `${stderr}
${note2}` });
          return;
        }
        if (error === null) {
          resolve({ code: 0, stdout, stderr });
          return;
        }
        const code = typeof error.code === "number" ? error.code : -1;
        resolve({ code, stdout, stderr: stderr !== "" ? stderr : error.message });
      }
    );
    const idleMs = opts.idleTimeoutMs ?? 0;
    const alive = () => {
      if (idleMs <= 0) return;
      if (idleTimer !== null) window.clearTimeout(idleTimer);
      idleTimer = window.setTimeout(() => {
        idleStopped = true;
        stop(child);
        giveUpWaiting(idleStopNote(idleMs));
      }, idleMs);
    };
    alive();
    if ((opts.timeoutMs ?? 0) > 0) {
      totalTimer = window.setTimeout(() => {
        timedOut = true;
        stop(child);
        giveUpWaiting(`(timed out after ${Math.round((opts.timeoutMs ?? 0) / 1e3)}s)`);
      }, opts.timeoutMs);
    }
    if (idleMs > 0) child.stdout?.on("data", alive);
    if (idleMs > 0 || opts.onStderr !== void 0 || (opts.timeoutMs ?? 0) > 0) {
      child.stderr?.on("data", (chunk) => {
        alive();
        const piece = typeof chunk === "string" ? chunk : chunk.toString("utf8");
        errSoFar = (errSoFar + piece).slice(-STDERR_KEEP_CHARS);
        try {
          opts.onStderr?.(piece);
        } catch {
        }
      });
    }
    child.stdin?.on("error", () => void 0);
    child.stdin?.end(opts.stdin ?? "");
  });
}
function stripTrailingNewlines(s) {
  return s.replace(/[\r\n]+$/, "");
}

// src/desktop/loginProbe.ts
var CONFIGURED_LOGIN = {
  id: "configured",
  label: "git's own configuration",
  helper: null
};
async function loginCandidates(os, exists, home = "") {
  const out2 = [CONFIGURED_LOGIN];
  const plain = (p) => /^[A-Za-z0-9_./:\\-]+$/.test(p);
  const firstExisting = async (paths) => {
    for (const p of paths) {
      if (p !== "" && plain(p) && await exists(p)) return p;
    }
    return null;
  };
  if (os === "darwin") {
    out2.push({ id: "osxkeychain", label: "the macOS keychain", helper: "osxkeychain" });
  }
  if (os === "win32") {
    out2.push({ id: "manager", label: "Git Credential Manager", helper: "manager" });
  } else {
    const gcm = await firstExisting([
      "/usr/local/share/gcm-core/git-credential-manager",
      "/opt/homebrew/bin/git-credential-manager",
      "/usr/local/bin/git-credential-manager",
      "/usr/bin/git-credential-manager"
    ]);
    if (gcm !== null) out2.push({ id: "manager", label: "Git Credential Manager", helper: gcm, program: gcm });
  }
  if (os === "linux") {
    out2.push({ id: "libsecret", label: "the desktop keyring", helper: "libsecret" });
  }
  const gh = await firstExisting(
    os === "win32" ? [] : ["/opt/homebrew/bin/gh", "/usr/local/bin/gh", "/usr/bin/gh", home !== "" ? `${home}/.local/bin/gh` : ""]
  );
  if (gh !== null) out2.push({ id: "gh", label: "GitHub CLI", helper: `!${gh} auth git-credential`, program: gh });
  return out2;
}
function helperArgs(source) {
  if (source === null || source.helper === null) return [];
  return ["-c", "credential.helper=", "-c", `credential.helper=${source.helper}`];
}
var NO_ASKPASS_ARGS = ["-c", "core.askPass="];
function silentEnv(forProbe) {
  const env = {
    GIT_TERMINAL_PROMPT: "0",
    GIT_ASKPASS: "",
    SSH_ASKPASS: ""
  };
  if (forProbe) env["GCM_INTERACTIVE"] = "never";
  return env;
}
var PROBE_TIMEOUT_MS = 2e4;
async function probeLogin(exec, gitPath, repoDir, candidates, remote = "origin") {
  const tried = [];
  for (const source of candidates) {
    tried.push(source.id);
    const res = await exec(gitPath, [...NO_ASKPASS_ARGS, ...helperArgs(source), "ls-remote", "--heads", remote], {
      cwd: repoDir,
      env: silentEnv(true),
      timeoutMs: PROBE_TIMEOUT_MS
    });
    if (res.code === 0) return { source, tried };
  }
  return { source: null, tried };
}
function hostFromCredentialError(text) {
  const m = /for '(?:[a-z+]+:\/\/)?(?:[^@'/]*@)?([^/':]+)/i.exec(text);
  return m === null ? "" : (m[1] ?? "").toLowerCase();
}
function shQuote(s) {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}
function loginRoute(os, repoDir, host, found, gitPath = "") {
  const gitSh = gitPath === "" ? "git" : shQuote(gitPath);
  const gitPs = gitPath === "" ? "git" : `& "${gitPath.replace(/"/g, '""')}"`;
  const gh = found.find((c) => c.id === "gh")?.program;
  if (gh !== void 0 && host === "github.com") {
    return {
      kind: "gh",
      command: `${shQuote(gh)} auth login --hostname github.com --git-protocol https --web`,
      how: "GitHub CLI signs you in through the browser (OAuth) and keeps the login; the plugin then uses it."
    };
  }
  const gcm = os === "win32" ? "manager" : found.find((c) => c.id === "manager")?.program;
  if (gcm !== void 0) {
    const command = os === "win32" ? `${gitPs} -C "${repoDir.replace(/"/g, '""')}" -c credential.helper=manager fetch` : (
      // Unquoted on purpose: git runs an absolute helper path as it is, and a quote would make it not
      // absolute. The probe only offers a path with no character a shell acts on.
      `${gitSh} -C ${shQuote(repoDir)} -c credential.helper=${gcm} fetch`
    );
    return {
      kind: "gcm",
      command,
      how: "Git Credential Manager opens the browser to sign in (OAuth) and keeps the login; the plugin then uses it."
    };
  }
  const helper = os === "darwin" ? "osxkeychain" : "libsecret";
  return {
    kind: "token",
    command: `${gitSh} -C ${shQuote(repoDir)} -c credential.helper=${helper} fetch`,
    how: "git asks for a password there (on GitHub a personal access token, made under Settings, Developer settings) and " + (os === "darwin" ? "the macOS keychain" : "the desktop keyring") + " keeps it. To sign in through the browser (OAuth) instead, install GitHub CLI" + (os === "darwin" ? " (brew install gh)" : "") + " or Git Credential Manager and press Fetch again: this window then copies their command."
  };
}
var LOGIN_LABELS = {
  configured: CONFIGURED_LOGIN.label,
  osxkeychain: "the macOS keychain",
  manager: "Git Credential Manager",
  libsecret: "the desktop keyring",
  gh: "GitHub CLI"
};
function loginPlacesTried(ids) {
  return ids.map((id) => LOGIN_LABELS[id] ?? id).join(", ");
}

// src/desktop/directBackend.ts
var DIRECT_ACTIONS = /* @__PURE__ */ new Set([
  "ping",
  "status",
  "fetch",
  "pull",
  "commit",
  "push",
  "sync",
  "push-check",
  "abort-merge",
  "stage-file",
  "unstage-file",
  "stage-all",
  "unstage-all",
  "file-log",
  "repo-log",
  "show-file-at-commit",
  "diff-file",
  "restore-file",
  "resolve-conflict",
  "discard-file",
  "discard-all",
  "reset-all",
  "apply-patch",
  "exclude-add",
  "exclude-remove",
  "exclude-list",
  "gitignore-list",
  "check-ignore",
  "gitignore-add",
  "gitignore-remove",
  "branch-list",
  "branch-create",
  "branch-switch",
  "branch-delete",
  "branch-merge",
  "untrack-file",
  "verify-sparse-safety",
  "sparse-reapply",
  "sparse-exclude-add",
  "sparse-exclude-remove",
  "unstage-protected",
  "hide-outside-vault",
  "repair-reset-upstream",
  "repair-drop-backup",
  "abort-rebase",
  "continue-rebase",
  "diagnostics",
  "identity-drop-global",
  "init-repo",
  "set-remote",
  "adopt-remote",
  "remote-branches",
  "clone-into-vault",
  "maintenance-scan",
  "maintenance-prune",
  "maintenance-repack",
  "repo-shallow",
  "repo-unshallow",
  "repair-deepen",
  "submodule-add",
  "submodule-update",
  "submodule-commit",
  "repo-partial-enable",
  "repo-partial-disable",
  "repair-triage",
  "repair-scan",
  "repair-fetch-missing",
  "repair-refetch",
  "repair-stale-lock",
  "repair-sparse-definition"
]);
var BOOTSTRAP_ACTIONS = /* @__PURE__ */ new Set(["init-repo", "remote-branches", "clone-into-vault"]);
var ActionError = class extends Error {
  constructor(info, exitCode = 1) {
    super(info.message);
    this.info = info;
    this.exitCode = exitCode;
    /** Fields a failure still reports, the way the runner attaches them to an error result. */
    this.data = {};
  }
  with(data) {
    this.data = data;
    return this;
  }
};
function fail(code, message, res) {
  return new ActionError(
    {
      code,
      message,
      stdout: res ? redact(stripTrailingNewlines(res.stdout)) : "",
      stderr: res ? redact(stripTrailingNewlines(res.stderr)) : ""
    },
    res && res.code > 0 ? res.code : 1
  );
}
function explainPromisorFailure(info) {
  if (!/from promisor remote/.test(info.stderr ?? "")) return info;
  return {
    ...info,
    message: `This needs the network: this copy of the repository downloads part of its history only when it is needed, and the remote cannot be reached now. Nothing was changed. Try again when the device is online. (${info.message})`
  };
}
async function runDirect(req, deps) {
  const startedAt = deps.now().toISOString();
  const base = {
    protocolVersion: PROTOCOL_VERSION,
    id: req.id,
    action: req.action,
    startedAt,
    // The plugin compares this with the version each action first appeared
    // in. Answering with the version this build was written against keeps
    // that gate out of the way: there is no older desktop backend to meet.
    runnerVersion: RUNNER_SHIPPED_VERSION
  };
  deps = { ...deps, progress: progressSink(req, deps) };
  try {
    const data = await dispatch(req, deps);
    const nested = nestedLeftOut.get(deps);
    if (nested !== void 0) data["nestedExcluded"] = nested.join("\n");
    return { ...base, ok: true, exitCode: 0, finishedAt: deps.now().toISOString(), data, error: null };
  } catch (e) {
    const err = e instanceof ActionError ? e : new ActionError({
      code: "RUNNER_INTERNAL",
      message: `Unexpected failure: ${redact(e instanceof Error ? e.message : String(e))}`
    });
    return {
      ...base,
      ok: false,
      exitCode: err.exitCode,
      finishedAt: deps.now().toISOString(),
      data: await withStatusAfterFailure(req, deps, err),
      error: explainPromisorFailure(err.info)
    };
  }
}
var nestedLeftOut = /* @__PURE__ */ new WeakMap();
var READ_ONLY_ACTIONS = /* @__PURE__ */ new Set([
  "ping",
  "status",
  "file-log",
  "repo-log",
  "show-file-at-commit",
  "diff-file",
  "push-check",
  "exclude-list",
  "gitignore-list",
  "check-ignore",
  "branch-list",
  "verify-sparse-safety",
  "diagnostics",
  "remote-branches",
  "maintenance-scan",
  "repair-triage"
]);
async function withStatusAfterFailure(req, deps, err) {
  if (deps.repoDir === "" || READ_ONLY_ACTIONS.has(req.action) || !DIRECT_ACTIONS.has(req.action)) return err.data;
  try {
    return { ...err.data, ...await collectStatusFields(deps) };
  } catch {
    return err.data;
  }
}
async function dispatch(req, deps) {
  if (!DIRECT_ACTIONS.has(req.action)) {
    throw fail(
      "UNSUPPORTED",
      `'${req.action}' is not available on this computer. It belongs to the Android setup (Termux and its saved credentials) and has no counterpart on a desktop.`
    );
  }
  if (req.action === "ping") {
    return { pong: "pong", runnerVersion: String(RUNNER_SHIPPED_VERSION), profileId: "" };
  }
  if (BOOTSTRAP_ACTIONS.has(req.action)) {
    const here = {
      ...deps,
      repoDir: deps.repoDir !== "" ? deps.repoDir : (deps.targetDir ?? "") !== "" ? deps.targetDir : deps.vaultDir
    };
    if (here.repoDir === "") throw fail("REPO_MISSING", "The vault's folder is not known.");
    if (req.action === "init-repo") return actionInitRepo(req, deps, here);
    if (req.action === "remote-branches") return actionRemoteBranches(req, here);
    return actionCloneIntoVault(req, deps, here);
  }
  if (deps.repoDir === "") {
    const why = deps.repoProblem ?? "";
    if (/dubious ownership/i.test(why)) {
      throw new ActionError({
        code: "REPO_MISSING",
        message: "git refuses this repository because its folder belongs to another account on this computer. Run the command git prints below once in a terminal, then refresh.",
        stdout: "",
        stderr: why
      });
    }
    throw fail("REPO_MISSING", "This vault is not inside a Git repository.");
  }
  if (req.action === "fetch") {
    const res = await gitNet(deps, ["fetch", "--prune"], req.timeoutSeconds);
    if (res.code !== 0) throw fail("GIT_FAILED", "git fetch failed.", res);
    const fields = await collectStatusFields(deps);
    return { ...fields, fetchOutput: redact(stripTrailingNewlines(res.stdout)) };
  }
  if (req.action === "pull") return actionPull(req, deps);
  if (req.action === "commit") return actionCommit(req, deps);
  if (req.action === "push") return actionPush(req, deps);
  if (req.action === "sync") return actionSync(req, deps);
  if (req.action === "push-check") return actionPushCheck(deps);
  if (req.action === "abort-merge") {
    if (!await mergeInProgress(deps)) throw fail("BAD_REQUEST", "No merge in progress; nothing to abort.");
    const res = await git(deps, ["merge", "--abort"]);
    if (res.code !== 0) throw fail("GIT_FAILED", "git merge --abort failed.", res);
    return collectStatusFields(deps);
  }
  if (req.action === "stage-file") return actionStageFile(req, deps);
  if (req.action === "unstage-file") return actionUnstageFile(req, deps);
  if (req.action === "stage-all") return actionStageAll(req, deps);
  if (req.action === "unstage-all") return actionUnstageAll(req, deps);
  if (req.action === "file-log") return actionLog(req, deps, true);
  if (req.action === "repo-log") return actionLog(req, deps, false);
  if (req.action === "show-file-at-commit") return actionShowFileAtCommit(req, deps);
  if (req.action === "diff-file") return actionDiffFile(req, deps);
  if (req.action === "restore-file") return actionRestoreFile(req, deps);
  if (req.action === "resolve-conflict") return actionResolveConflict(req, deps);
  if (req.action === "discard-file") return actionDiscardFile(req, deps);
  if (req.action === "discard-all") return actionRestoreEverything(req, deps, false);
  if (req.action === "reset-all") return actionRestoreEverything(req, deps, true);
  if (req.action === "apply-patch") return actionApplyPatch(req, deps);
  if (req.action === "exclude-add") return actionExcludeAdd(req, deps);
  if (req.action === "exclude-remove") return actionExcludeRemove(req, deps);
  if (req.action === "exclude-list") return { excludeList: await readRuleFile(deps, await excludeFile(deps)) };
  if (req.action === "gitignore-list") return { gitignoreList: await readRuleFile(deps, gitignoreFile(deps)) };
  if (req.action === "check-ignore") return actionCheckIgnore(req, deps);
  if (req.action === "branch-list") return branchList(deps);
  if (req.action === "branch-create") return actionBranchCreate(req, deps);
  if (req.action === "branch-switch") return actionBranchSwitch(req, deps);
  if (req.action === "branch-delete") return actionBranchDelete(req, deps);
  if (req.action === "branch-merge") return actionBranchMerge(req, deps);
  if (req.action === "gitignore-add") return actionGitignoreChange(req, deps, true);
  if (req.action === "gitignore-remove") return actionGitignoreChange(req, deps, false);
  if (req.action === "untrack-file") return actionUntrackFile(req, deps);
  if (req.action === "verify-sparse-safety") return actionVerifySparseSafety(req, deps);
  if (req.action === "sparse-reapply") return actionSparseReapply(deps);
  if (req.action === "sparse-exclude-add") return actionSparseExclude(req, deps, true);
  if (req.action === "sparse-exclude-remove") return actionSparseExclude(req, deps, false);
  if (req.action === "unstage-protected") return actionUnstageProtected(req, deps);
  if (req.action === "hide-outside-vault") return actionHideOutsideVault(deps);
  if (req.action === "repair-reset-upstream") return actionResetToUpstream(deps);
  if (req.action === "repair-drop-backup") return actionDropBackup(req, deps);
  if (req.action === "abort-rebase") return actionAbortRebase(deps);
  if (req.action === "continue-rebase") return actionContinueRebase(deps);
  if (req.action === "diagnostics") return actionDiagnostics(deps);
  if (req.action === "identity-drop-global") return actionIdentityDropGlobal(deps);
  if (req.action === "set-remote") return actionSetRemote(req, deps);
  if (req.action === "adopt-remote") return actionAdoptRemote(req, deps);
  if (req.action === "maintenance-scan") return actionMaintenanceScan(deps);
  if (req.action === "maintenance-prune") return actionMaintenancePrune(req, deps);
  if (req.action === "maintenance-repack") return actionMaintenanceRepack(deps);
  if (req.action === "repo-shallow") return actionRepoShallow(req, deps);
  if (req.action === "repo-unshallow") return actionRepoUnshallow(deps);
  if (req.action === "repair-deepen") return actionRepairDeepen(deps);
  if (req.action === "submodule-add") return actionSubmoduleAdd(req, deps);
  if (req.action === "submodule-update") return actionSubmoduleUpdate(req, deps);
  if (req.action === "submodule-commit") return actionSubmoduleCommit(req, deps);
  if (req.action === "repo-partial-enable") return actionRepoPartialEnable(deps);
  if (req.action === "repo-partial-disable") return actionRepoPartialDisable(deps);
  if (req.action === "repair-triage") return actionRepairTriage(deps);
  if (req.action === "repair-scan") return actionRepairScan(deps);
  if (req.action === "repair-fetch-missing") return actionRepairFetchMissing(req, deps);
  if (req.action === "repair-refetch") return actionRepairRefetch(deps);
  if (req.action === "repair-stale-lock") return actionRepairStaleLock(deps);
  if (req.action === "repair-sparse-definition") return actionRepairSparseDefinition(deps);
  return collectStatusFields(deps);
}
function validCommitish(c) {
  return /^(HEAD|[0-9a-fA-F]{4,40})\^?$/.test(c);
}
function strArg(req, name, fallback = "") {
  const v = req.args[name];
  return typeof v === "string" ? v : fallback;
}
function pathArg(req) {
  const path = strArg(req, "path");
  if (!validRelPath(path)) throw fail("BAD_REQUEST", "Invalid file path.");
  return path;
}
function isUnder(path, base) {
  return path === base || path.startsWith(base + "/");
}
function refuseIfProtected(path, protectedPaths, what = "touch") {
  const hit = protectedPaths.find((p) => isUnder(path, p));
  if (hit === void 0) return;
  throw fail(
    "SAFETY_BLOCKED",
    what === "touch" ? `Refusing to touch a protected sparse path (${hit}).` : `Refusing to ${what} a protected sparse path (${hit}).`
  );
}
function protectedExcludesUnder(base, protectedPaths) {
  return protectedPaths.filter((p) => base === "." || p.startsWith(base + "/")).map((p) => `:(exclude)${p}`);
}
async function actionStageFile(req, deps) {
  const path = pathArg(req);
  const mode = strArg(req, "mode", "all");
  const protectedPaths = protectedPathsOf(req);
  refuseIfProtected(path, protectedPaths);
  const excludes = protectedExcludesUnder(path, protectedPaths);
  if (mode === "all") {
    const res = await addExcluding(deps, [], [path, ...excludes]);
    if (res.code !== 0) throw fail("GIT_FAILED", "git add failed.", res);
  } else if (mode === "update") {
    const res = await git(deps, ["add", "-u", "--", path, ...excludes]);
    if (res.code !== 0) throw fail("GIT_FAILED", "git add -u failed.", res);
  } else {
    throw fail("BAD_REQUEST", "Invalid stage mode (must be 'all' or 'update').");
  }
  await keepNestedReposOut(deps);
  return collectStatusFields(deps);
}
async function actionUnstageFile(req, deps) {
  const path = pathArg(req);
  const protectedPaths = protectedPathsOf(req);
  if (protectedPaths.some((p) => isUnder(path, p))) {
    const cleared2 = await clearProtectedIndex(deps, await stagedUnderProtected(deps, [path]));
    return { ...await collectStatusFields(deps), ...protectedUnstageFields(cleared2) };
  }
  const spec = [path, ...protectedExcludesUnder(path, protectedPaths)];
  let res = await git(deps, ["restore", "--staged", "--", ...spec]);
  if (res.code !== 0) {
    res = await git(deps, ["rm", "--cached", "-q", "--", ...spec]);
    if (res.code !== 0) throw fail("GIT_FAILED", "git restore --staged failed.", res);
  }
  const under = protectedPaths.filter((p) => path === "." || p.startsWith(path + "/"));
  const cleared = await clearProtectedIndex(deps, await stagedUnderProtected(deps, under));
  return { ...await collectStatusFields(deps), ...protectedUnstageFields(cleared) };
}
async function actionStageAll(req, deps) {
  const protectedPaths = protectedPathsOf(req);
  await safetyGate(deps, protectedPaths);
  const res = await stageAllExceptProtected(deps, protectedPaths);
  if (res.code !== 0) throw fail("GIT_FAILED", "git add failed.", res);
  await safetyGate(deps, protectedPaths);
  return collectStatusFields(deps);
}
async function actionUnstageAll(req, deps) {
  const protectedPaths = protectedPathsOf(req);
  const cleared = await clearProtectedIndex(deps, await stagedUnderProtected(deps, protectedPaths));
  const spec = [".", ...protectedPaths.map((p) => `:(exclude)${p}`)];
  let res = await git(deps, ["restore", "--staged", "--", ...spec]);
  if (res.code !== 0) {
    res = await git(deps, ["reset", "-q", "--", ...spec]);
    if (res.code !== 0) throw fail("GIT_FAILED", "Unstaging failed.", res);
  }
  return { ...await collectStatusFields(deps), ...protectedUnstageFields(cleared) };
}
async function stagedUnderProtected(deps, bases) {
  if (bases.length === 0) return [];
  const hasHead = (await git(deps, ["rev-parse", "--verify", "--quiet", "HEAD"])).code === 0;
  const res = hasHead ? await git(deps, ["diff-index", "--cached", "--name-only", "-z", "--no-renames", "HEAD", "--", ...bases]) : await git(deps, ["ls-files", "--cached", "-z", "--", ...bases]);
  return splitNul(res.stdout);
}
function exactRecord(z, path) {
  return splitNul(z).find((r) => r.slice(r.indexOf("	") + 1) === path);
}
async function clearProtectedIndex(deps, paths) {
  const done = { removed: [], restored: [], unmerged: [] };
  if (paths.length === 0) return done;
  const hasHead = (await git(deps, ["rev-parse", "--verify", "--quiet", "HEAD"])).code === 0;
  const cacheinfo = [];
  const skip = [];
  for (const path of paths) {
    if (exactRecord((await git(deps, ["ls-files", "-u", "-z", "--", path])).stdout, path) !== void 0) {
      done.unmerged.push(path);
      continue;
    }
    const head = hasHead ? exactRecord((await git(deps, ["ls-tree", "-z", "HEAD", "--", path])).stdout, path) : void 0;
    const idx = exactRecord((await git(deps, ["ls-files", "-s", "-z", "--", path])).stdout, path);
    if (head === void 0) {
      if (idx !== void 0) done.removed.push(path);
      continue;
    }
    const [headMode, , headOid] = head.slice(0, head.indexOf("	")).split(" ");
    if (idx !== void 0) {
      const [idxMode, idxOid] = idx.slice(0, idx.indexOf("	")).split(" ");
      if (idxMode === headMode && idxOid === headOid) continue;
    }
    done.restored.push(path);
    cacheinfo.push("--cacheinfo", `${headMode},${headOid},${path}`);
    if (await deps.kindOf(deps.resolve(deps.repoDir, path)) === "none") skip.push(path);
  }
  if (done.removed.length > 0) {
    const res = await git(deps, ["update-index", "--force-remove", "--", ...done.removed]);
    if (res.code !== 0) throw fail("GIT_FAILED", "git update-index --force-remove failed.", res);
  }
  if (cacheinfo.length > 0) {
    const res = await git(deps, ["update-index", "--add", ...cacheinfo]);
    if (res.code !== 0) throw fail("GIT_FAILED", "Putting the committed version back into the index failed.", res);
    if (skip.length > 0) await git(deps, ["update-index", "--skip-worktree", "--", ...skip]);
  }
  if (done.unmerged.length > 0) {
    const res = await git(deps, ["reset", "-q", "--", ...done.unmerged]);
    if (res.code !== 0) {
      throw fail("GIT_FAILED", "git reset (restore the committed version of a conflicted protected path) failed.", res);
    }
  }
  return done;
}
function protectedUnstageFields(c) {
  return {
    unstagedProtected: c.removed.join("\n"),
    unstagedProtectedCount: String(c.removed.length),
    restoredProtected: c.restored.join("\n"),
    restoredProtectedCount: String(c.restored.length),
    protectedUnstagedTotal: String(c.removed.length + c.restored.length),
    resolvedProtected: c.unmerged.join("\n"),
    resolvedProtectedCount: String(c.unmerged.length)
  };
}
function boundedInt(v, fallback, min, max, maxDigits) {
  const s = typeof v === "number" ? String(v) : typeof v === "string" ? v : "";
  if (!new RegExp(`^[0-9]{1,${maxDigits}}$`).test(s)) return fallback;
  return Math.min(max, Math.max(min, Number(s)));
}
var LOG_FORMAT = "--format=%x1e%H%x1f%cI%x1f%an%x1f%s";
var EXTENDED_LOG_FORMAT = "--format=%x1e%H%x1f%cI%x1f%an%x1f%P%x1f%D%x1f%s";
async function actionLog(req, deps, forFile) {
  const path = forFile ? pathArg(req) : "";
  const limit = boundedInt(req.args["limit"], 30, 1, 100, 3);
  const skip = boundedInt(req.args["skip"], 0, 0, 999999, 6);
  const born = (await git(deps, ["rev-parse", "--verify", "-q", "HEAD"])).code === 0;
  if (!forFile && req.args["extended"] === true) {
    const scope = req.args["scope"] === "all" ? "all" : "current";
    const remotes = req.args["remotes"] === true;
    const revs = ["HEAD"];
    const deco = ["--decorate-refs=HEAD", "--decorate-refs=refs/heads/", "--decorate-refs=refs/tags/"];
    if (scope === "all") revs.push("--branches");
    if (remotes) {
      deco.push("--decorate-refs=refs/remotes/");
      if (scope === "all") revs.push("--remotes");
      else if ((await git(deps, ["rev-parse", "-q", "--verify", "@{upstream}^{commit}"])).code === 0) {
        revs.push("@{upstream}");
      }
    }
    const mergeHead = born ? await out(deps, ["rev-parse", "-q", "--verify", "MERGE_HEAD^{commit}"]) : "";
    const head = mergeHead !== "" ? await out(deps, ["rev-parse", "-q", "--verify", "HEAD^{commit}"]) : "";
    if (mergeHead !== "") revs.push(mergeHead);
    const res2 = born ? await git(deps, [
      "log",
      "--topo-order",
      "--name-status",
      "--find-renames",
      `--max-count=${limit}`,
      `--skip=${skip}`,
      ...deco,
      EXTENDED_LOG_FORMAT,
      ...revs,
      "--"
    ]) : { code: 0, stdout: "", stderr: "" };
    if (res2.code !== 0) throw fail("GIT_FAILED", "git log failed.", res2);
    return {
      log: stripTrailingNewlines(res2.stdout),
      limit: String(limit),
      skip: String(skip),
      ...born ? { extended: "1", scope, remotes: String(remotes), mergeHead, head } : {},
      // How many files the merge still has in conflict: the history panel says
      // it on the merge row, and it may be open when no status has been read.
      ...mergeHead !== "" ? { mergeConflicts: String((await conflictedFiles(deps)).split("\n").filter((l) => l !== "").length) } : {}
    };
  }
  const args = forFile ? ["log", "--follow", "--raw", "--numstat", `--max-count=${limit}`, `--skip=${skip}`, LOG_FORMAT, "--", path] : ["log", "--name-status", "--find-renames", `--max-count=${limit}`, `--skip=${skip}`, LOG_FORMAT];
  const res = born ? await git(deps, args) : { code: 0, stdout: "", stderr: "" };
  if (res.code !== 0) throw fail("GIT_FAILED", "git log failed.", res);
  const log = stripTrailingNewlines(res.stdout);
  return forFile ? { log, path, limit: String(limit), skip: String(skip) } : { log, limit: String(limit), skip: String(skip) };
}
var MAX_SHOW_BYTES = 1048576;
var MAX_DIFF_BYTES = 102400;
var FIELD_MAX_BYTES = 4194304;
async function existsAtCommit(deps, commit, path) {
  return (await git(deps, ["cat-file", "-e", `${commit}:${path}`])).code === 0;
}
async function actionShowFileAtCommit(req, deps) {
  const path = pathArg(req);
  const commit = strArg(req, "commit");
  if (!validCommitish(commit)) throw fail("BAD_REQUEST", "Invalid commit reference.");
  if (!await existsAtCommit(deps, commit, path)) {
    throw fail("FILE_ABSENT", "The file does not exist at that commit.");
  }
  const size = Number(await out(deps, ["cat-file", "-s", `${commit}:${path}`])) || 0;
  if (size > MAX_SHOW_BYTES) {
    throw fail("TOO_LARGE", `File is ${size} bytes at that commit (limit ${MAX_SHOW_BYTES}).`);
  }
  const res = await deps.exec(deps.gitPath, ["show", `${commit}:${path}`], {
    cwd: deps.repoDir,
    env: silentEnv(false),
    stdoutBase64: true
  });
  if (res.code !== 0) throw fail("GIT_FAILED", "git show failed.");
  return { contentBase64: res.stdout, size: String(size), commit, path };
}
var utf8Length = (s) => new TextEncoder().encode(s).length;
var stripLineFeeds = (s) => s.replace(/\n+$/, "");
function trimDiffToHunks(diff, limitBytes) {
  if (diff === "") return { kept: "", shown: 0, total: 0, totalBytes: 0 };
  let totalBytes = 0;
  let preamble = "";
  const hunks = [];
  for (const line of diff.split("\n")) {
    const size = utf8Length(line) + 1;
    totalBytes += size;
    if (line.startsWith("@@")) hunks.push({ text: "", size: 0 });
    const last = hunks[hunks.length - 1];
    if (last === void 0) preamble += line + "\n";
    else {
      last.text += line + "\n";
      last.size += size;
    }
  }
  let used = utf8Length(preamble);
  let shown = 0;
  let kept = preamble;
  for (const h of hunks) {
    if (used + h.size > limitBytes) break;
    kept += h.text;
    used += h.size;
    shown++;
  }
  return { kept: stripLineFeeds(kept), shown, total: hunks.length, totalBytes };
}
async function actionDiffFile(req, deps) {
  const path = pathArg(req);
  const askedFrom = strArg(req, "from");
  let from = askedFrom;
  const to = strArg(req, "to", "WORKTREE");
  if (from === "HEAD" && (await git(deps, ["rev-parse", "--verify", "-q", "HEAD^{commit}"])).code !== 0) {
    from = EMPTY_TREE_HASH;
  }
  let args;
  if (from === "INDEX") {
    if (to !== "WORKTREE") throw fail("BAD_REQUEST", "'from: INDEX' only diffs against WORKTREE.");
    args = ["diff", "--find-renames", "--", path];
  } else {
    if (!validCommitish(from)) throw fail("BAD_REQUEST", "Invalid 'from' commit.");
    if (to === "INDEX") args = ["diff", "--cached", "--find-renames", from, "--", path];
    else if (to === "WORKTREE") args = ["diff", "--find-renames", from, "--", path];
    else {
      if (!validCommitish(to)) throw fail("BAD_REQUEST", "Invalid 'to' commit.");
      args = ["diff", "--find-renames", from, to, "--", path];
    }
  }
  const res = await git(deps, args);
  if (res.code > 1 || res.code < 0) throw fail("GIT_FAILED", "git diff failed.", res);
  const asked = req.args["maxBytes"];
  const wanted = typeof asked === "number" && Number.isInteger(asked) && asked >= 0 || typeof asked === "string" && /^[0-9]+$/.test(asked) ? Number(asked) : MAX_DIFF_BYTES;
  const limit = Math.min(wanted, FIELD_MAX_BYTES);
  const trimmed = trimDiffToHunks(stripLineFeeds(res.stdout), limit);
  return {
    diff: trimmed.kept,
    truncated: String(trimmed.shown < trimmed.total),
    hunksShown: String(trimmed.shown),
    hunksTotal: String(trimmed.total),
    diffBytesTotal: String(trimmed.totalBytes),
    diffBytesLimit: String(limit),
    from: askedFrom,
    to,
    path
  };
}
async function actionRestoreFile(req, deps) {
  const path = pathArg(req);
  const commit = strArg(req, "commit");
  if (!validCommitish(commit)) throw fail("BAD_REQUEST", "Invalid commit reference.");
  refuseIfProtected(path, protectedPathsOf(req), "restore into");
  if (!await existsAtCommit(deps, commit, path)) {
    throw fail("FILE_ABSENT", "The file does not exist at that commit.");
  }
  const res = await git(deps, ["restore", `--source=${commit}`, "--worktree", "--", path]);
  if (res.code !== 0) throw fail("GIT_FAILED", "git restore failed.", res);
  return { ...await collectStatusFields(deps), restored: "true", restoredPath: path, restoredFrom: commit };
}
async function actionResolveConflict(req, deps) {
  const path = pathArg(req);
  const side = strArg(req, "side");
  if (side !== "ours" && side !== "theirs") {
    throw fail("BAD_REQUEST", "Invalid side (must be 'ours' or 'theirs').");
  }
  refuseIfProtected(path, protectedPathsOf(req), "resolve inside");
  const stages = (await out(deps, ["ls-files", "-u", "--", path])).split(/\r?\n/).map((line) => /^\S+ \S+ (\d)\t/.exec(line)?.[1]).filter((s) => s !== void 0);
  if (stages.length === 0) {
    throw fail("BAD_REQUEST", "The file is not in a conflicted (unmerged) state.");
  }
  const wantedStage = side === "ours" ? "2" : "3";
  if (!stages.includes(wantedStage)) {
    const res = await git(deps, ["rm", "-f", "--cached", "--", path]);
    if (res.code !== 0) throw fail("GIT_FAILED", "git rm (accept the deletion) failed.", res);
    await deps.removeFile(deps.resolve(deps.repoDir, path));
    return { ...await collectStatusFields(deps), resolvedBy: "deleted" };
  }
  const checkout = await git(deps, ["checkout", `--${side}`, "--", path]);
  if (checkout.code !== 0) throw fail("GIT_FAILED", `git checkout --${side} failed.`, checkout);
  const added = await git(deps, ["add", "--", path]);
  if (added.code !== 0) throw fail("GIT_FAILED", "git add (mark resolved) failed.", added);
  return { ...await collectStatusFields(deps), resolvedBy: "kept" };
}
async function actionDiscardFile(req, deps) {
  const path = pathArg(req);
  const protectedPaths = protectedPathsOf(req);
  refuseIfProtected(path, protectedPaths);
  const spec = [path, ...protectedExcludesUnder(path, protectedPaths)];
  const tracked = await out(deps, ["ls-files", "--", ...spec]) !== "";
  if (tracked) {
    const res = await git(deps, ["restore", "--staged", "--worktree", "--", ...spec]);
    if (res.code !== 0) throw fail("GIT_FAILED", "git restore failed.", res);
  } else if (await deps.kindOf(deps.resolve(deps.repoDir, path)) === "dir") {
    const files = splitNul((await git(deps, ["ls-files", "--others", "--exclude-standard", "-z", "--", ...spec])).stdout);
    for (const f of files) {
      if (!validRelPath(f) || !isUnder(f, path)) throw fail("GIT_FAILED", "Could not delete untracked file.");
      await deps.removeFile(deps.resolve(deps.repoDir, f));
    }
    await deps.pruneEmptyFolders?.(deps.resolve(deps.repoDir, path));
  } else {
    await deps.removeFile(deps.resolve(deps.repoDir, path));
  }
  return { ...await collectStatusFields(deps), discarded: path, wasTracked: String(tracked) };
}
async function actionRestoreEverything(req, deps, indexToo) {
  const spec = [".", ...protectedPathsOf(req).map((p) => `:(exclude)${p}`)];
  if (!indexToo) {
    const res2 = await git(deps, ["restore", "--worktree", "--", ...spec]);
    if (res2.code !== 0) throw fail("GIT_FAILED", "git restore --worktree failed.", res2);
    return collectStatusFields(deps);
  }
  let res = await git(deps, ["restore", "--staged", "--worktree", "--", ...spec]);
  if (res.code !== 0) {
    res = await git(deps, ["reset", "-q", "--", ...spec]);
    if (res.code !== 0) throw fail("GIT_FAILED", "Reset failed.", res);
  }
  return collectStatusFields(deps);
}
function patchPaths(patch) {
  const paths = /* @__PURE__ */ new Set();
  let oldLeft = 0;
  let newLeft = 0;
  let hunks = 0;
  const lines = patch.split("\n");
  if (lines[lines.length - 1] === "") lines.pop();
  for (const line of lines) {
    if (line.startsWith("\\")) continue;
    if (oldLeft > 0 || newLeft > 0) {
      const mark = line === "" ? " " : line[0];
      if (mark === " ") {
        oldLeft--;
        newLeft--;
      } else if (mark === "-") oldLeft--;
      else if (mark === "+") newLeft--;
      else return null;
      if (oldLeft < 0 || newLeft < 0) return null;
      continue;
    }
    const hunk = /^@@ -\d+(?:,(\d+))? \+\d+(?:,(\d+))? @@/.exec(line);
    if (hunk) {
      oldLeft = hunk[1] === void 0 ? 1 : Number(hunk[1]);
      newLeft = hunk[2] === void 0 ? 1 : Number(hunk[2]);
      hunks++;
      continue;
    }
    const header = /^(?:---|\+\+\+) (.*)$/.exec(line);
    if (!header) return null;
    const named = header[1] ?? "";
    if (named !== "/dev/null") paths.add(named.replace(/^[abciwo]\//, ""));
  }
  if (oldLeft > 0 || newLeft > 0 || hunks === 0) return null;
  return [...paths];
}
async function actionApplyPatch(req, deps) {
  const protectedPaths = protectedPathsOf(req);
  const target = strArg(req, "target", "index");
  if (target !== "index" && target !== "worktree") {
    throw fail("BAD_REQUEST", "Invalid target (must be 'index' or 'worktree').");
  }
  const rawReverse = req.args["reverse"] ?? false;
  const reverse = rawReverse === true || rawReverse === "true";
  if (!reverse && rawReverse !== false && rawReverse !== "false") throw fail("BAD_REQUEST", "Invalid reverse flag.");
  const patch = strArg(req, "patch");
  if (patch === "") throw fail("BAD_REQUEST", "Empty patch.");
  if (utf8Length(patch) > FIELD_MAX_BYTES) throw fail("BAD_REQUEST", "The patch is too large.");
  const paths = patchPaths(patch);
  if (paths === null) throw fail("BAD_REQUEST", "The patch is not in the form this plugin builds.");
  if (paths.length !== 1) {
    throw fail("BAD_REQUEST", `A patch must touch exactly one path; this one names ${paths.length}.`);
  }
  const path = paths[0] ?? "";
  if (!validRelPath(path)) throw fail("BAD_REQUEST", `Invalid path in patch: ${path}`);
  refuseIfProtected(path, protectedPaths);
  const args = ["apply", "--whitespace=nowarn"];
  if (target === "index") args.push("--cached");
  if (reverse) args.push("-R");
  const res = await deps.exec(deps.gitPath, ["-c", "core.quotePath=false", "-c", "core.pager=cat", ...args, "-"], {
    cwd: deps.repoDir,
    env: silentEnv(false),
    stdin: patch
  });
  if (res.code !== 0) {
    throw fail(
      "GIT_FAILED",
      "git apply failed; the diff this patch came from is probably out of date. Refresh the diff and try again.",
      res
    );
  }
  return {
    ...await collectStatusFields(deps),
    appliedPath: path,
    appliedTarget: target,
    appliedReverse: String(reverse)
  };
}
async function excludeFile(deps) {
  const rel = await out(deps, ["rev-parse", "--git-path", "info/exclude"]);
  if (rel === "") throw fail("GIT_FAILED", "Could not find the exclude file.");
  return deps.resolve(deps.repoDir, rel);
}
function gitignoreFile(deps) {
  return deps.resolve(deps.repoDir, ".gitignore");
}
async function readRuleFile(deps, file) {
  return stripTrailingNewlines((await deps.readText(file) ?? "").replace(/^\uFEFF/, ""));
}
async function addRuleLine(deps, file, line, what) {
  const current = await deps.readText(file) ?? "";
  if (current.replace(/^\uFEFF/, "").split(/\r?\n/).includes(line)) return;
  const eol = current.includes("\r\n") ? "\r\n" : "\n";
  const base = current === "" || current.endsWith("\n") ? current : current + eol;
  if (!await deps.writeText(file, `${base}${line}${eol}`)) throw fail("GIT_FAILED", `Could not write ${what}.`);
}
async function removeRuleLines(deps, file, lines, what) {
  const current = await deps.readText(file);
  if (current === null) return;
  const bom = current.startsWith("\uFEFF") ? "\uFEFF" : "";
  const rules = current.slice(bom.length).match(/[^\n]*\n|[^\n]+$/g) ?? [];
  const next = bom + rules.filter((line) => !lines.includes(line.replace(/\r?\n$/, ""))).join("");
  if (next === current) return;
  if (!await deps.writeText(file, next)) throw fail("GIT_FAILED", `Could not write ${what}.`);
}
async function actionExcludeAdd(req, deps) {
  const path = pathArg(req);
  await addRuleLine(deps, await excludeFile(deps), `/${path}`, "the exclude file");
  return collectStatusFields(deps);
}
async function actionExcludeRemove(req, deps) {
  const path = pathArg(req);
  await removeRuleLines(deps, await excludeFile(deps), [`/${path}`, path, `/${path}/`, `${path}/`], "the exclude file");
  return collectStatusFields(deps);
}
function validIgnorePattern(p) {
  if (p === "" || p.length > 512) return false;
  return !/[\u0000-\u001f\u007f]/.test(p);
}
async function actionGitignoreChange(req, deps, add) {
  const pattern = strArg(req, "pattern");
  if (!validIgnorePattern(pattern)) throw fail("BAD_REQUEST", "Invalid .gitignore pattern.");
  if (add) await addRuleLine(deps, gitignoreFile(deps), pattern, ".gitignore");
  else await removeRuleLines(deps, gitignoreFile(deps), [pattern], ".gitignore");
  return collectStatusFields(deps);
}
async function actionUntrackFile(req, deps) {
  const path = pathArg(req);
  refuseIfProtected(path, protectedPathsOf(req));
  const entries = splitNul((await git(deps, ["ls-files", "-z", "--", path])).stdout);
  if (!entries.includes(path)) throw fail("BAD_REQUEST", `Not a tracked file: ${path}`);
  const res = await git(deps, ["update-index", "--force-remove", "--", path]);
  if (res.code !== 0) throw fail("GIT_FAILED", "git update-index --force-remove failed.", res);
  return { ...await collectStatusFields(deps), untrackedPath: path };
}
async function actionVerifySparseSafety(req, deps) {
  const protectedPaths = protectedPathsOf(req);
  if (protectedPaths.length === 0) throw fail("BAD_REQUEST", "No protectedPaths provided.");
  const status = stripTrailingNewlines(
    (await git(deps, ["status", "--porcelain=v1", "-uall", "--", ...protectedPaths])).stdout
  );
  const staged = stripTrailingNewlines(
    (await git(deps, ["diff", "--cached", "--name-status", "--", ...protectedPaths])).stdout
  );
  return { statusProtected: status, stagedProtected: staged, protectedPaths: protectedPaths.join("\n") };
}
async function actionSparseReapply(deps) {
  if (await out(deps, ["config", "--get", "core.sparseCheckout"]) !== "true") {
    throw fail("GIT_FAILED", "core.sparseCheckout is not enabled in this repository.");
  }
  const res = await git(deps, ["sparse-checkout", "reapply"]);
  if (res.code !== 0) throw fail("GIT_FAILED", "git sparse-checkout reapply failed.", res);
  return {
    reapplyOutput: stripTrailingNewlines(res.stdout),
    sparseList: await out(deps, ["sparse-checkout", "list"])
  };
}
async function sparseWriteVerified(deps, patterns) {
  const wasEnabled = await out(deps, ["config", "--get", "core.sparseCheckout"]);
  const wasCone = await out(deps, ["config", "--get", "core.sparseCheckoutCone"]);
  const rel = await out(deps, ["rev-parse", "--git-path", "info/sparse-checkout"]);
  if (rel === "") throw fail("GIT_FAILED", "Could not find the sparse-checkout file.");
  const file = deps.resolve(deps.repoDir, rel);
  const saved = await deps.readText(file);
  const res = await deps.exec(
    deps.gitPath,
    ["-c", "core.quotePath=false", "-c", "core.pager=cat", "sparse-checkout", "set", "--no-cone", "--stdin"],
    { cwd: deps.repoDir, env: silentEnv(false), stdin: patterns.join("\n") + "\n" }
  );
  if (res.code !== 0) throw fail("GIT_FAILED", "git sparse-checkout set failed.", res);
  const written = stripTrailingNewlines(await deps.readText(file) ?? "");
  const lines = written.split(/\r?\n/);
  const coneNow = await out(deps, ["config", "--get", "core.sparseCheckoutCone"]);
  if (lines.includes("/*") && !lines.includes("!/*/") && !lines.includes("!/*") && coneNow !== "true") return;
  if (wasEnabled === "true") {
    const text = saved ?? "";
    await deps.writeText(file, text === "" || text.endsWith("\n") ? text : text + "\n");
    if (wasCone !== "") await git(deps, ["config", "core.sparseCheckoutCone", wasCone]);
    else await git(deps, ["config", "--unset", "core.sparseCheckoutCone"]);
    await git(deps, ["sparse-checkout", "reapply"]);
  } else {
    await git(deps, ["sparse-checkout", "disable"]);
    await deps.removeFile(file);
  }
  throw new ActionError({
    code: "GIT_FAILED",
    message: "git sparse-checkout wrote a pattern set that would hide the wrong files; the previous state was restored and nothing changed. It wrote what is listed below.",
    stdout: written,
    stderr: ""
  });
}
function exclusionSpellings(path) {
  return [`!/${path}`, `!/${path}/`, `!${path}`, `!${path}/`];
}
async function refuseConeSparse(deps) {
  if (await out(deps, ["config", "--get", "core.sparseCheckoutCone"]) === "true") {
    throw fail(
      "GIT_FAILED",
      "This repository uses cone-mode sparse checkout; per-path exclusions need pattern (non-cone) mode."
    );
  }
}
async function actionSparseExclude(req, deps, add) {
  const path = pathArg(req);
  const enabled = await out(deps, ["config", "--get", "core.sparseCheckout"]) === "true";
  if (!add && !enabled) {
    throw fail("GIT_FAILED", "Sparse checkout is not enabled in this repository, so there is no exclusion to remove.");
  }
  await refuseConeSparse(deps);
  const current = enabled ? (await out(deps, ["sparse-checkout", "list"])).split(/\r?\n/).filter((l) => l !== "") : ["/*"];
  const spellings = exclusionSpellings(path);
  if (add) {
    const staged = await out(deps, ["diff", "--cached", "--name-only", "--", path]);
    if (staged !== "") {
      throw new ActionError({
        code: "GIT_FAILED",
        message: `Cannot hide '${path}': staged changes exist under it, and hiding it would strand them in the index. Commit or unstage the paths listed below first.`,
        stdout: staged,
        stderr: ""
      });
    }
    if (!current.some((l) => spellings.includes(l))) await sparseWriteVerified(deps, [...current, `!/${path}`]);
    return { ...await collectStatusFields(deps), sparseExcluded: path };
  }
  const kept = current.filter((l) => !spellings.includes(l));
  if (kept.length !== current.length) await sparseWriteVerified(deps, kept);
  return { ...await collectStatusFields(deps), sparseUnexcluded: path };
}
async function actionHideOutsideVault(deps) {
  await refuseConeSparse(deps);
  if (deps.vaultInRepo === "") {
    throw fail("BAD_REQUEST", "The vault is not a folder inside this repository, so there is nothing outside it to hide.");
  }
  const keep = deps.vaultInRepo.split("/")[0] ?? "";
  const enabled = await out(deps, ["config", "--get", "core.sparseCheckout"]) === "true";
  const patterns = enabled ? (await out(deps, ["sparse-checkout", "list"])).split(/\r?\n/).filter((l) => l !== "") : ["/*"];
  const hidden = [];
  const stagedUnder = [];
  for (const dir of splitNul((await git(deps, ["ls-tree", "-d", "-z", "--name-only", "HEAD"])).stdout)) {
    if (dir === keep || !validRelPath(dir)) continue;
    if (await out(deps, ["diff", "--cached", "--name-only", "--", dir]) !== "") {
      stagedUnder.push(dir);
      continue;
    }
    if (!patterns.some((l) => exclusionSpellings(dir).includes(l))) {
      patterns.push(`!/${dir}`);
      hidden.push(dir);
    }
  }
  if (stagedUnder.length > 0) {
    throw new ActionError({
      code: "GIT_FAILED",
      message: "Cannot hide the folders outside the vault: staged changes exist under the ones listed below, and hiding them would strand those changes in the index. Commit or unstage them first.",
      stdout: stagedUnder.join("\n"),
      stderr: ""
    });
  }
  if (hidden.length > 0) await sparseWriteVerified(deps, patterns);
  const file = await excludeFile(deps);
  const excluded = [];
  const untracked = splitNul((await git(deps, ["ls-files", "--others", "--exclude-standard", "--directory", "-z"])).stdout);
  for (const entry2 of untracked) {
    const isDir = entry2.endsWith("/");
    const name = isDir ? entry2.slice(0, -1) : entry2;
    if (name.includes("/") || name === keep || !validRelPath(name)) continue;
    await addRuleLine(deps, file, isDir ? `/${name}/` : `/${name}`, "the exclude file");
    excluded.push(name);
  }
  return {
    ...await collectStatusFields(deps),
    hiddenOutside: hidden.join("\n"),
    excludedOutside: excluded.join("\n"),
    vaultTopFolder: keep,
    excludeList: await readRuleFile(deps, file)
  };
}
async function actionUnstageProtected(req, deps) {
  const protectedPaths = protectedPathsOf(req);
  if (protectedPaths.length === 0) throw fail("BAD_REQUEST", "No protectedPaths provided.");
  const raw = req.args["paths"];
  const paths = Array.isArray(raw) ? raw.filter((p) => typeof p === "string" && p !== "") : [];
  if (paths.length === 0) throw fail("BAD_REQUEST", "No paths provided.");
  for (const path of paths) {
    if (!validRelPath(path)) throw fail("BAD_REQUEST", "Invalid file path.");
    if (!protectedPaths.some((p) => isUnder(path, p))) {
      throw fail(
        "BAD_REQUEST",
        `Not a protected sparse path: ${path}. This action only clears protected paths out of the index.`
      );
    }
  }
  const cleared = await clearProtectedIndex(deps, paths);
  return { ...await collectStatusFields(deps), ...protectedUnstageFields(cleared) };
}
async function rebaseInProgress(deps) {
  for (const name of ["rebase-merge", "rebase-apply"]) {
    const p = await out(deps, ["rev-parse", "--git-path", name]);
    if (p !== "" && await deps.kindOf(deps.resolve(deps.repoDir, p)) === "dir") return true;
  }
  return false;
}
function backupStamp(now) {
  return now.toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z");
}
async function actionResetToUpstream(deps) {
  if (await mergeInProgress(deps)) throw fail("CONFLICT", "A merge is in progress. Resolve or abort it first.");
  if (await rebaseInProgress(deps)) throw fail("CONFLICT", "A rebase is in progress. Finish or abort it first.");
  const branch = await out(deps, ["symbolic-ref", "--short", "-q", "HEAD"]);
  if (branch === "") throw fail("GIT_FAILED", "Detached HEAD; there is no branch to rebuild.");
  if ((await git(deps, ["rev-parse", "--verify", "--quiet", "@{upstream}"])).code !== 0) {
    throw fail("GIT_FAILED", "This branch has no upstream, so there is no remote state to rebuild on.");
  }
  const oldHead = await out(deps, ["rev-parse", "HEAD"]);
  const backup = `ngb-rescue-${backupStamp(deps.now())}`;
  if ((await git(deps, ["update-ref", `refs/heads/${backup}`, "HEAD"])).code !== 0) {
    throw fail("GIT_FAILED", "Could not write the backup branch; nothing was changed.");
  }
  const res = await git(deps, ["reset", "--mixed", "@{upstream}"]);
  if (res.code !== 0) {
    await git(deps, ["update-ref", "-d", `refs/heads/${backup}`]);
    throw fail("GIT_FAILED", "git reset failed; the branch was not moved.", res);
  }
  await reapplySparseIfEnabled(deps, "after the reset");
  return {
    ...await collectStatusFields(deps),
    backupRef: backup,
    oldHead,
    newHead: await out(deps, ["rev-parse", "HEAD"])
  };
}
async function actionDropBackup(req, deps) {
  const ref = strArg(req, "ref");
  if (!/^ngb-rescue-[0-9TZ]{6,32}$/.test(ref)) throw fail("BAD_REQUEST", "Not a repair backup branch.");
  if (await out(deps, ["symbolic-ref", "--short", "-q", "HEAD"]) === ref) {
    throw fail("GIT_FAILED", "The backup branch is checked out; switch away from it first.");
  }
  if ((await git(deps, ["rev-parse", "--verify", "--quiet", `refs/heads/${ref}`])).code !== 0) {
    throw fail("GIT_FAILED", "There is no backup branch by that name; it may already be deleted.");
  }
  const res = await git(deps, ["branch", "-D", ref]);
  if (res.code !== 0) throw fail("GIT_FAILED", "Could not delete the backup branch.", res);
  return { ...await collectStatusFields(deps), droppedRef: ref };
}
async function actionAbortRebase(deps) {
  if (!await rebaseInProgress(deps)) throw fail("BAD_REQUEST", "No rebase in progress; nothing to abort.");
  const res = await git(deps, ["rebase", "--abort"]);
  if (res.code !== 0) throw fail("GIT_FAILED", "git rebase --abort failed.", res);
  return collectStatusFields(deps);
}
async function actionContinueRebase(deps) {
  if (!await rebaseInProgress(deps)) throw fail("BAD_REQUEST", "No rebase in progress; nothing to continue.");
  const unmerged = new Set(
    (await out(deps, ["ls-files", "-u"])).split(/\r?\n/).map((l) => l.slice(l.indexOf("	") + 1)).filter((p) => p !== "")
  ).size;
  if (unmerged > 0) {
    throw fail("CONFLICT", `${unmerged} file(s) are still conflicted. Resolve them first, then continue.`);
  }
  const res = await deps.exec(deps.gitPath, ["-c", "core.quotePath=false", "-c", "core.pager=cat", "rebase", "--continue"], {
    cwd: deps.repoDir,
    env: { ...silentEnv(false), GIT_EDITOR: "true" }
  });
  if (res.code !== 0) throw fail("GIT_FAILED", "git rebase --continue failed.", res);
  return collectStatusFields(deps);
}
function secretInAddress(url) {
  const userinfo = /^https?:\/\/([^/@]*)@/.exec(url)?.[1];
  if (userinfo === void 0) return false;
  if (userinfo.includes(":")) return true;
  if (/^(ghp_|gho_|ghu_|ghs_|ghr_|github_pat_|glpat-)/.test(userinfo)) return true;
  return userinfo.length > 39;
}
async function actionDiagnostics(deps) {
  const rawUrl = await out(deps, ["remote", "get-url", "origin"]);
  const known = deps.loginKnown();
  const login = known === null ? "login not asked yet" : known ? "a login on this computer was accepted" : "no login accepted";
  const authMethod = secretInAddress(rawUrl) ? "https (credentials embedded in the address; move them to a credential helper)" : /^https?:\/\/[^/]*@/.test(rawUrl) ? `https (the address names an account; ${login})` : /^https?:\/\//.test(rawUrl) ? `https (${login})` : /^(git@|ssh:\/\/)/.test(rawUrl) ? "ssh" : rawUrl === "" ? "no remote" : "other";
  let skip = 0;
  for (const line of (await out(deps, ["ls-files", "-v"])).split("\n")) if (line.startsWith("S ")) skip++;
  const patterns = (await out(deps, ["sparse-checkout", "list"])).split(/\r?\n/).filter((l) => l !== "").length;
  return {
    gitVersion: await out(deps, ["--version"]),
    repoRoot: await out(deps, ["rev-parse", "--show-toplevel"]) || "unknown",
    insideWorkTree: await out(deps, ["rev-parse", "--is-inside-work-tree"]) || "false",
    sparseEnabled: await out(deps, ["config", "--get", "core.sparseCheckout"]),
    sparseCone: await out(deps, ["config", "--get", "core.sparseCheckoutCone"]),
    sparsePatternCount: String(patterns),
    skipWorktreeCount: String(skip),
    remoteUrl: redactRemoteUrl(rawUrl),
    safeDirectory: (await out(deps, ["config", "--global", "--get-all", "safe.directory"])).split(/\r?\n/).join(" "),
    authMethod,
    runtimeDir: deps.runtimeInRepo,
    runnerVersion: String(RUNNER_SHIPPED_VERSION)
  };
}
async function actionIdentityDropGlobal(deps) {
  const local = new Set(
    (await out(deps, ["config", "--local", "--name-only", "--get-regexp", "^user\\.(name|email)$"])).split(/\r?\n/).map((k) => k.trim().toLowerCase()).filter((k) => k !== "")
  );
  if (local.size !== 2) {
    throw fail(
      "GIT_FAILED",
      "This repository has no local identity, so the global one is what lets commits happen. Set the local identity first; then the global one can be removed."
    );
  }
  await git(deps, ["config", "--global", "--unset-all", "user.name"]);
  await git(deps, ["config", "--global", "--unset-all", "user.email"]);
  return { ...await collectStatusFields(deps), identityDroppedGlobal: "true" };
}
var MAX_URL_LENGTH = 2048;
var INVALID_URL = "Invalid remote URL. Use https://host/owner/repo.git, ssh://host/path, git@host:owner/repo.git or file:///absolute/path. A URL with a password in it is refused: keep credentials in a credential helper or an SSH key.";
function validRemoteUrl(u) {
  if (u === "" || u.length > MAX_URL_LENGTH || u.startsWith("-")) return false;
  if (!/^[!-~]+$/.test(u)) return false;
  if (/^[A-Za-z][A-Za-z0-9+.-]*:\/\/[^/@]*:[^/@]*@/.test(u)) return false;
  if (/^https:\/\/[^/@]+@/i.test(u)) return false;
  if (u.startsWith("https://") || u.startsWith("ssh://") || u.startsWith("file:///")) return true;
  return /^[A-Za-z0-9._-]+@[A-Za-z0-9._-]+:[^ ]+$/.test(u);
}
function validBranchName(b) {
  if (b === "" || b.length > 100) return false;
  if (!/^[A-Za-z0-9][A-Za-z0-9._/-]*$/.test(b)) return false;
  return !(b.includes("..") || b.endsWith(".lock") || b.endsWith("/") || b.includes("//"));
}
async function writeFirstExcludes(here) {
  await excludeRuntimeDir(here);
  try {
    await addRuleLine(here, await excludeFile(here), ".trash/", "the exclude file");
  } catch {
  }
}
async function actionInitRepo(req, deps, here) {
  const branch = strArg(req, "branch", "main");
  const initial = req.args["initialCommit"] === true;
  const stageExisting = req.args["stageExisting"] === true;
  const protectedPaths = stageExisting ? protectedPathsOf(req) : [];
  if (!validBranchName(branch)) throw fail("BAD_REQUEST", "Invalid branch name.");
  if (deps.repoDir !== "") {
    throw fail(
      "REPO_EXISTS",
      deps.repoDir === deps.vaultDir ? "This vault is already a git repository; refusing to re-initialise it." : "This vault already lies inside a git repository; creating another one inside it is not done from here."
    );
  }
  let res = await git(here, ["init", "-b", branch]);
  if (res.code !== 0) {
    res = await git(here, ["init"]);
    if (res.code !== 0) throw fail("GIT_FAILED", "git init failed.", res);
    await git(here, ["symbolic-ref", "HEAD", `refs/heads/${branch}`]);
  }
  await writeFirstExcludes(here);
  const partial = async (message, from) => fail("GIT_FAILED", `The repository was created (${branch}). ${message}`, from).with({
    ...await collectStatusFields(here),
    initialised: "true",
    branch,
    committed: "false"
  });
  let committed = false;
  if (initial) {
    try {
      await requireIdentity(here);
    } catch {
      throw await partial(
        "The first commit was not made: git user.name and user.email are not configured. Set both in a terminal, then commit from the plugin."
      );
    }
    const message = messageOf(req) || "Initial commit (native git bridge)";
    if (message.length > 1e3) throw await partial("The commit message is longer than 1000 characters.");
    const added = await stageAllExceptProtected(here, []);
    if (added.code !== 0) throw await partial("Staging the vault's files failed.", added);
    if (await stagedChangesExist(here)) {
      const made = await git(here, ["commit", "-m", message]);
      if (made.code !== 0) throw await partial("The first commit failed.", made);
      committed = true;
    }
  }
  let stagedExisting = false;
  if (stageExisting && !initial) stagedExisting = (await stageAllExceptProtected(here, protectedPaths)).code === 0;
  return {
    ...await collectStatusFields(here),
    initialised: "true",
    branch,
    committed: String(committed),
    excludedOutside: "",
    stagedExisting: String(stagedExisting)
  };
}
async function actionSetRemote(req, deps) {
  const url = strArg(req, "url");
  if (!validRemoteUrl(url)) throw fail("BAD_REQUEST", INVALID_URL);
  const existing = await out(deps, ["remote", "get-url", "origin"]);
  const res = existing !== "" ? await git(deps, ["remote", "set-url", "origin", url]) : await git(deps, ["remote", "add", "origin", url]);
  if (res.code !== 0) throw fail("GIT_FAILED", existing !== "" ? "git remote set-url failed." : "git remote add failed.", res);
  const listed = await gitNet(deps, ["ls-remote", "--heads", "origin"], 30);
  const reachable = listed.code === 0;
  const remoteBranches = reachable ? listed.stdout.split(/\r?\n/).map((l) => /refs\/heads\/(.+)$/.exec(l)?.[1] ?? "").filter((b) => b !== "").join("\n") : "";
  const localCommits = (await git(deps, ["rev-parse", "--verify", "-q", "HEAD"])).code === 0;
  const cur = await out(deps, ["symbolic-ref", "--short", "-q", "HEAD"]);
  if (localCommits && cur !== "" && remoteBranches.split("\n").includes(cur) && await out(deps, ["config", "--get", `branch.${cur}.remote`]) === "") {
    await git(deps, ["config", `branch.${cur}.remote`, "origin"]);
    await git(deps, ["config", `branch.${cur}.merge`, `refs/heads/${cur}`]);
  }
  return {
    ...await collectStatusFields(deps),
    remoteSet: "true",
    previousRemote: redactRemoteUrl(existing),
    remoteReachable: String(reachable),
    remoteBranches,
    localCommits: String(localCommits)
  };
}
async function actionRemoteBranches(req, here) {
  const url = strArg(req, "url");
  if (!validRemoteUrl(url)) throw fail("BAD_REQUEST", INVALID_URL);
  const res = await gitNet(here, ["ls-remote", "--symref", "--", url, "HEAD", "refs/heads/*"], 60);
  if (res.code !== 0) throw fail("GIT_FAILED", "Could not list the remote's branches.", res);
  const lines = res.stdout.split(/\r?\n/);
  const branches = lines.map((l) => /^[0-9a-f]+\s+refs\/heads\/(.+)$/.exec(l)?.[1] ?? "").filter((b) => b !== "");
  const head = lines.map((l) => /^ref: refs\/heads\/(.+)\s+HEAD$/.exec(l)?.[1] ?? "").find((b) => b !== "") ?? "";
  return { branches: branches.join("\n"), defaultBranch: head };
}
async function remoteBranchNames(deps) {
  return (await out(deps, ["for-each-ref", "--format=%(refname)", "refs/remotes/origin"])).split(/\r?\n/).filter((r) => r !== "" && r !== "refs/remotes/origin/HEAD").map((r) => r.replace(/^refs\/remotes\/origin\//, ""));
}
async function pickRemoteBranch(deps, wanted) {
  const names = await remoteBranchNames(deps);
  if (wanted !== "") return names.includes(wanted) ? wanted : null;
  for (const b of ["main", "master"]) if (names.includes(b)) return b;
  return names.length === 1 ? names[0] ?? null : null;
}
async function materializeFromRef(deps, ref) {
  const res = await git(deps, ["reset", "-q", ref]);
  if (res.code !== 0) throw fail("GIT_FAILED", "Linking the working tree to the repository failed.", res);
  const missing = (await git(deps, ["ls-files", "-z", "--deleted"])).stdout;
  if (missing === "") return "";
  const wrote = await deps.exec(deps.gitPath, ["-c", "core.quotePath=false", "checkout-index", "-z", "--stdin", "-u"], {
    cwd: deps.repoDir,
    env: silentEnv(false),
    stdin: missing
  });
  return wrote.code === 0 ? "" : redact(stripTrailingNewlines(wrote.stderr)) || "some files could not be written";
}
async function onlyDiffering(deps, collisions) {
  if (collisions.length === 0) return [];
  const changed = new Set(splitNul((await git(deps, ["diff", "--name-only", "-z"])).stdout));
  return collisions.filter((c) => changed.has(c));
}
async function collisionsWith(deps, ref) {
  const all = splitNul((await git(deps, ["ls-tree", "-r", "-z", "--name-only", ref])).stdout);
  const collisions = [];
  for (const f of all) if (await deps.kindOf(deps.resolve(deps.repoDir, f)) !== "none") collisions.push(f);
  return { collisions, all };
}
async function actionAdoptRemote(req, deps) {
  const wanted = strArg(req, "branch");
  if (wanted !== "" && !validBranchName(wanted)) throw fail("BAD_REQUEST", "Invalid branch name.");
  if (await out(deps, ["remote", "get-url", "origin"]) === "") {
    throw fail("GIT_FAILED", "This repository has no 'origin' remote yet; set one first.");
  }
  if ((await git(deps, ["rev-parse", "--verify", "-q", "HEAD"])).code === 0) {
    throw fail(
      "GIT_FAILED",
      "This repository already has commits of its own, so it cannot simply take the remote's history: the two are unrelated. Either start again in an empty vault and clone, or resolve it deliberately in a terminal (git pull --allow-unrelated-histories, or reset onto the remote branch and lose the local commits)."
    );
  }
  const fetched = await gitNet(deps, ["fetch", "--prune", "origin"], req.timeoutSeconds);
  if (fetched.code !== 0) throw fail("GIT_FAILED", "git fetch failed.", fetched);
  const names = await remoteBranchNames(deps);
  if (names.length === 0) return { ...await collectStatusFields(deps), adopted: "false", empty: "true" };
  const picked = await pickRemoteBranch(deps, wanted);
  if (picked === null) throw fail("BAD_REQUEST", `Which branch? The remote has: ${names.join(" ")}`);
  const ref = `refs/remotes/origin/${picked}`;
  const { collisions } = await collisionsWith(deps, ref);
  await git(deps, ["symbolic-ref", "HEAD", `refs/heads/${picked}`]);
  const unwritten = await materializeFromRef(deps, ref);
  await git(deps, ["branch", `--set-upstream-to=origin/${picked}`, picked]);
  const differing = await onlyDiffering(deps, collisions);
  const data = { ...await collectStatusFields(deps), adopted: "true", branch: picked, collisions: differing.join("\n") };
  if (unwritten !== "") {
    throw new ActionError({
      code: "GIT_FAILED",
      message: "The history is in place, but some files could not be written into the working tree. They are listed as deleted in the panel; 'discard' restores them.",
      stdout: "",
      stderr: unwritten
    }).with(data);
  }
  return data;
}
var CLONE_TIMEOUT_SECONDS = 3600;
async function actionCloneIntoVault(req, deps, here) {
  const url = strArg(req, "url");
  const branch = strArg(req, "branch");
  const replace = req.args["replaceExisting"] === true;
  const stageExisting = req.args["stageExisting"] === true;
  const resume = req.args["resume"] === true;
  const fresh = req.args["fresh"] === true;
  const protectedPaths = stageExisting ? protectedPathsOf(req) : [];
  if (!validRemoteUrl(url)) throw fail("BAD_REQUEST", INVALID_URL);
  if (branch !== "" && !validBranchName(branch)) throw fail("BAD_REQUEST", "Invalid branch name.");
  if (deps.repoDir !== "" && deps.repoDir !== deps.vaultDir) {
    throw fail("REPO_EXISTS", "This vault lies inside a git repository; cloning another one into it is not done from here.");
  }
  if (deps.repoDir !== "" && !replace) {
    throw fail("REPO_EXISTS", "This vault is already a git repository; refusing to clone over it.");
  }
  if (deps.runtimeDir === "") throw fail("GIT_FAILED", "Could not create a working directory for the clone.");
  const filter = strArg(req, "filter");
  if (filter !== "" && filter !== "blob:none") throw fail("BAD_REQUEST", "Invalid filter (only blob:none).");
  const rawDepth = req.args["depth"];
  const depth = typeof rawDepth === "number" ? String(rawDepth) : rawDepth ?? "";
  if (typeof depth !== "string") throw fail("BAD_REQUEST", "Invalid depth.");
  if (depth !== "" && !/^[0-9]+$/.test(depth)) throw fail("BAD_REQUEST", "Invalid depth.");
  const tmp = deps.resolve(deps.runtimeDir, "clone-tmp");
  const tmpRepo = deps.resolve(tmp, "repo");
  const inTmp = { ...here, repoDir: tmpRepo };
  const downloaded = async () => await here.kindOf(deps.resolve(tmpRepo, ".git")) === "dir";
  let have = "none";
  if (await downloaded() && await out(inTmp, ["config", "--get", "remote.origin.url"]) === url) {
    if ((await git(inTmp, ["rev-parse", "--verify", "-q", "HEAD"])).code === 0) have = "finished";
    else if (resume && !fresh) have = "resume";
    else if (!fresh) {
      throw new ActionError({
        code: "CLONE_UNFINISHED",
        message: "A download for this remote was started and did not finish. It can be continued (what arrived complete is kept) or started over."
      }).with({ unfinishedKb: "0" });
    }
  }
  if (have === "none") {
    await deps.removeTree(tmp);
    const args = ["clone", "--no-checkout", "--origin", "origin"];
    if (branch !== "") args.push("--branch", branch);
    if (filter !== "") args.push("--filter=blob:none");
    if (depth !== "") args.push("--depth", depth);
    args.push("--", url, tmpRepo);
    const res = await gitNet(here, args, CLONE_TIMEOUT_SECONDS);
    if (res.code !== 0) {
      await deps.removeTree(tmp);
      throw fail("GIT_FAILED", "git clone failed. Nothing was written into the vault.", res);
    }
  } else if (have === "resume") {
    const args = ["fetch", "origin"];
    if (filter !== "") args.push("--filter=blob:none");
    if (depth !== "") args.push("--depth", depth);
    const res = await gitNet(inTmp, args, CLONE_TIMEOUT_SECONDS);
    if (res.code !== 0) throw fail("GIT_FAILED", "git clone failed. Nothing was written into the vault.", res);
    await git(inTmp, ["remote", "set-head", "origin", "--auto"]);
    const want = branch !== "" ? branch : (await out(inTmp, ["symbolic-ref", "-q", "refs/remotes/origin/HEAD"])).replace(/^refs\/remotes\/origin\//, "");
    if (want !== "" && (await git(inTmp, ["show-ref", "--verify", "-q", `refs/remotes/origin/${want}`])).code === 0) {
      await git(inTmp, ["update-ref", `refs/heads/${want}`, `refs/remotes/origin/${want}`]);
      await git(inTmp, ["symbolic-ref", "HEAD", `refs/heads/${want}`]);
      await git(inTmp, ["config", `branch.${want}.remote`, "origin"]);
      await git(inTmp, ["config", `branch.${want}.merge`, `refs/heads/${want}`]);
    }
  }
  if (!await downloaded()) {
    await deps.removeTree(tmp);
    throw fail("GIT_FAILED", "The clone produced no repository.");
  }
  const gitDir = deps.resolve(here.repoDir, ".git");
  let previousGit = "";
  if (await here.kindOf(gitDir) !== "none") {
    if (!replace) {
      await deps.removeTree(tmp);
      throw fail("REPO_EXISTS", "A repository appeared in this vault while the clone was running; nothing was changed.");
    }
    const name = `previous-git-${backupStamp(deps.now())}`;
    const aside = deps.resolve(deps.runtimeDir, name);
    const commits = Number(await out(here, ["rev-list", "--count", "--all"])) || 0;
    const oldBranch = await out(here, ["symbolic-ref", "--short", "-q", "HEAD"]) || "(detached)";
    const lastCommit = await out(here, ["log", "-1", "--format=%h %cs %s"]);
    const sizes = await out(here, ["count-objects", "-v"]);
    const sizeKb = (Number(/^size: (\d+)/m.exec(sizes)?.[1]) || 0) + (Number(/^size-pack: (\d+)/m.exec(sizes)?.[1]) || 0);
    if (await here.kindOf(aside) !== "none" || !await deps.rename(gitDir, aside)) {
      await deps.removeTree(tmp);
      throw fail("GIT_FAILED", "The existing repository could not be moved aside; nothing was changed.");
    }
    await deps.writeText(
      `${aside}.json`,
      JSON.stringify({ dir: name, createdAt: deps.now().toISOString(), sizeKb, commits, branch: oldBranch, lastCommit })
    );
    previousGit = name;
  }
  if (!await deps.rename(deps.resolve(tmpRepo, ".git"), gitDir)) {
    await deps.removeTree(tmp);
    if (previousGit !== "" && await deps.rename(deps.resolve(deps.runtimeDir, previousGit), gitDir)) {
      await deps.removeFile(`${deps.resolve(deps.runtimeDir, previousGit)}.json`);
    }
    throw fail("GIT_FAILED", "Could not move the cloned repository into the vault.");
  }
  await deps.removeTree(tmp);
  await git(here, ["config", "core.bare", "false"]);
  await writeFirstExcludes(here);
  let headBranch = await out(here, ["symbolic-ref", "--short", "-q", "HEAD"]);
  let fromRef = "HEAD";
  if ((await git(here, ["rev-parse", "--verify", "-q", "HEAD"])).code !== 0) {
    const names = await remoteBranchNames(here);
    if (names.length === 0) {
      return { ...await collectStatusFields(here), cloned: "true", branch: headBranch, empty: "true", collisions: "" };
    }
    const picked = await pickRemoteBranch(here, branch);
    if (picked === null) {
      throw fail(
        "GIT_FAILED",
        `The repository is in the vault, but its default branch could not be determined: ${names.join(" ")}. Choose one in a terminal with: git checkout <branch>`
      ).with({ ...await collectStatusFields(here), cloned: "true", branch: "", collisions: "" });
    }
    headBranch = picked;
    await git(here, ["symbolic-ref", "HEAD", `refs/heads/${picked}`]);
    fromRef = `refs/remotes/origin/${picked}`;
  }
  const { collisions, all } = await collisionsWith(here, fromRef);
  const configDir = deps.runtimeInRepo.replace(/\/plugins\/[^/]+\/runtime$/, "");
  const configDirTracked = configDir !== "" && configDir !== deps.runtimeInRepo && all.some((f) => isUnder(f, configDir));
  const unwritten = await materializeFromRef(here, fromRef);
  const differing = await onlyDiffering(here, collisions);
  if ((await git(here, ["rev-parse", "--abbrev-ref", "@{upstream}"])).code !== 0) {
    await git(here, ["branch", `--set-upstream-to=origin/${headBranch}`, headBranch]);
  }
  let stagedExisting = false;
  if (stageExisting) stagedExisting = (await stageAllExceptProtected(here, protectedPaths)).code === 0;
  let submodulesReady = "";
  if (unwritten === "" && await hasGitmodules(here)) {
    const res = await gitNet(here, ["submodule", "update", "--init", "--recursive"], CLONE_TIMEOUT_SECONDS);
    submodulesReady = String(res.code === 0);
    if (res.code === 0) for (const p of await submodulePaths(here)) await attachSubmoduleBranch(here, p);
  }
  const data = {
    ...await collectStatusFields(here),
    cloned: "true",
    branch: headBranch,
    collisions: differing.join("\n"),
    configDirTracked: String(configDirTracked),
    previousGit,
    stagedExisting: String(stagedExisting),
    submodulesReady
  };
  if (unwritten !== "") {
    throw new ActionError({
      code: "GIT_FAILED",
      message: "The repository is in the vault, but some of its files could not be written into the working tree. They are listed as deleted in the panel; 'discard' restores them.",
      stdout: "",
      stderr: unwritten
    }).with(data);
  }
  return data;
}
async function gitVersionNumber(deps) {
  const m = /(\d+)\.(\d+)/.exec(await out(deps, ["--version"]));
  return m ? Number(m[1]) * 100 + Number(m[2]) : 0;
}
async function packDir(deps) {
  const rel = await out(deps, ["rev-parse", "--git-path", "objects/pack"]);
  return rel === "" ? "" : deps.resolve(deps.repoDir, rel);
}
async function packedKb(deps) {
  return Number(/^size-pack: (\d+)/m.exec(await out(deps, ["count-objects", "-v"]))?.[1]) || 0;
}
async function unpushedCommits(deps) {
  return Number(await out(deps, ["rev-list", "--count", "--branches", "--not", "--remotes"])) || 0;
}
var isLeftover = (name) => name.startsWith("tmp_") || name.startsWith(".tmp-");
var asListing = (files) => [...files].sort((a, b) => b.size - a.size).map((f) => `${f.size}	${f.name}`).join("\n");
async function actionMaintenanceScan(deps) {
  const counted = await git(deps, ["count-objects", "-v"]);
  if (counted.code !== 0) throw fail("GIT_FAILED", "git count-objects failed.", counted);
  const dir = await packDir(deps);
  const packs = dir === "" ? [] : await deps.listFiles(dir);
  let blobBytes = 0;
  const sizes = await git(deps, ["cat-file", "--batch-all-objects", "--batch-check=%(objecttype) %(objectsize:disk)"]);
  for (const line of sizes.stdout.split("\n")) if (line.startsWith("blob ")) blobBytes += Number(line.slice(5)) || 0;
  return {
    ...await collectStatusFields(deps),
    countObjects: stripTrailingNewlines(counted.stdout),
    packFiles: asListing(packs),
    blobDiskKb: String(Math.floor(blobBytes / 1024))
  };
}
async function actionMaintenancePrune(req, deps) {
  const expire = strArg(req, "expire", "2.weeks.ago");
  if (expire !== "2.weeks.ago" && expire !== "now") throw fail("BAD_REQUEST", "Invalid expire: use 2.weeks.ago or now.");
  const dir = await packDir(deps);
  const leftovers = dir === "" ? [] : (await deps.listFiles(dir)).filter((f) => isLeftover(f.name));
  for (const f of leftovers) await deps.removeFile(deps.resolve(dir, f.name));
  const res = await git(deps, ["prune", `--expire=${expire}`]);
  if (res.code !== 0) throw fail("GIT_FAILED", "git prune failed.", res);
  return {
    ...await collectStatusFields(deps),
    countObjects: await out(deps, ["count-objects", "-v"]),
    removedTmp: asListing(leftovers)
  };
}
async function actionMaintenanceRepack(deps) {
  const args = ["repack", "-a", "-d"];
  let filter = "none";
  if (await out(deps, ["config", "--get", "remote.origin.partialclonefilter"]) !== "") {
    const unpushed = await unpushedCommits(deps);
    if (unpushed > 0) filter = `kept (unpushed commits: ${unpushed})`;
    else if (await gitVersionNumber(deps) >= 242) {
      args.push("--filter=blob:none");
      filter = "blob:none";
    } else filter = "unsupported";
  }
  const res = await git(deps, args);
  if (res.code !== 0) throw fail("GIT_FAILED", "git repack failed.", res);
  return {
    ...await collectStatusFields(deps),
    countObjects: await out(deps, ["count-objects", "-v"]),
    repackFilter: filter
  };
}
async function actionRepoShallow(req, deps) {
  const raw = req.args["depth"];
  const text = typeof raw === "number" ? String(raw) : typeof raw === "string" ? raw : "";
  if (!/^[0-9]+$/.test(text)) throw fail("BAD_REQUEST", "Invalid depth.");
  const depth = Number(text);
  if (depth < 1 || depth > 1e5) throw fail("BAD_REQUEST", "Depth out of range (1..100000).");
  const res = await gitNet(deps, ["fetch", `--depth=${depth}`, "origin"], CLONE_TIMEOUT_SECONDS);
  if (res.code !== 0) throw fail("GIT_FAILED", "git fetch --depth failed.", res);
  await git(deps, ["reflog", "expire", "--expire=now", "--all"]);
  return { ...await collectStatusFields(deps), shallowDepth: String(depth) };
}
async function actionRepoUnshallow(deps) {
  const res = await gitNet(deps, ["fetch", "--unshallow", "origin"], CLONE_TIMEOUT_SECONDS);
  if (res.code !== 0) throw fail("GIT_FAILED", "git fetch --unshallow failed.", res);
  return collectStatusFields(deps);
}
async function actionRepoPartialEnable(deps) {
  if (await out(deps, ["remote", "get-url", "origin"]) === "") {
    throw fail("BAD_REQUEST", "Partial clone needs an 'origin' remote to promise the missing content.");
  }
  await git(deps, ["config", "remote.origin.promisor", "true"]);
  await git(deps, ["config", "remote.origin.partialclonefilter", "blob:none"]);
  await git(deps, ["config", "extensions.partialClone", "origin"]);
  await git(deps, ["config", "core.repositoryformatversion", "1"]);
  const version = await gitVersionNumber(deps);
  let shed = false;
  let prefetched = false;
  if (await unpushedCommits(deps) === 0 && version >= 242) {
    const before = await packedKb(deps);
    const repacked = (await git(deps, ["repack", "-a", "-d", "--filter=blob:none"])).code === 0;
    shed = repacked && await packedKb(deps) < before && await missingObjects(deps) > 0;
  }
  if (version >= 249) prefetched = (await gitNet(deps, ["backfill", "--sparse"], CLONE_TIMEOUT_SECONDS)).code === 0;
  return { ...await collectStatusFields(deps), partialShed: String(shed), partialPrefetched: String(prefetched) };
}
async function missingObjects(deps) {
  let n2 = 0;
  for (const line of (await git(deps, ["rev-list", "--objects", "--missing=print", "--all"])).stdout.split("\n")) {
    if (line.startsWith("?")) n2++;
  }
  return n2;
}
async function actionRepoPartialDisable(deps) {
  if (await missingObjects(deps) > 0) {
    const res = await gitNet(deps, ["fetch", "--refetch", "origin"], CLONE_TIMEOUT_SECONDS);
    if (res.code !== 0) {
      throw fail(
        "GIT_FAILED",
        "Could not fetch the promised content back (needs git 2.41+ and the network); leaving partial clone enabled.",
        res
      );
    }
    if (await missingObjects(deps) > 0) {
      throw fail("GIT_FAILED", "Content is still missing after the refetch; leaving partial clone enabled rather than hiding that.");
    }
  }
  await git(deps, ["config", "--unset", "remote.origin.promisor"]);
  await git(deps, ["config", "--unset", "remote.origin.partialclonefilter"]);
  await git(deps, ["config", "--unset", "extensions.partialClone"]);
  await git(deps, ["config", "core.repositoryformatversion", "0"]);
  const dir = await packDir(deps);
  if (dir !== "") {
    for (const f of await deps.listFiles(dir)) if (f.name.endsWith(".promisor")) await deps.removeFile(deps.resolve(dir, f.name));
  }
  return collectStatusFields(deps);
}
async function fsckFindings(deps) {
  const res = await git(deps, ["fsck", "--connectivity-only", "--no-reflogs", "--no-progress"]);
  return `${res.stdout}
${res.stderr}`.split(/\r?\n/).filter((l) => /missing|unable to read|broken link|^error/.test(l) && !/^(dangling|notice:)/.test(l)).slice(0, 40).join("\n");
}
function missingFromFindings(findings) {
  return findings.split("\n").filter((l) => /missing|broken link|unable to read|[Cc]ould not read/.test(l)).join("\n");
}
async function repairVerify(deps) {
  const findings = await fsckFindings(deps);
  return { ...await collectStatusFields(deps), fsckMissing: missingFromFindings(findings), fsckRemaining: findings };
}
var HEX_FOLDERS = Array.from({ length: 256 }, (_, i) => i.toString(16).padStart(2, "0"));
async function actionRepairScan(deps) {
  const objects = deps.resolve(deps.repoDir, await out(deps, ["rev-parse", "--git-path", "objects"]));
  const emptied = [];
  for (const folder of [...HEX_FOLDERS, "pack"]) {
    const dir = deps.resolve(objects, folder);
    for (const f of await deps.listFiles(dir)) {
      if (f.size !== 0) continue;
      await deps.removeFile(deps.resolve(dir, f.name));
      emptied.push(`${folder}/${f.name}`);
    }
  }
  let graphDropped = false;
  const graphFile = deps.resolve(deps.repoDir, await out(deps, ["rev-parse", "--git-path", "objects/info/commit-graph"]));
  const graphDir = deps.resolve(deps.repoDir, await out(deps, ["rev-parse", "--git-path", "objects/info/commit-graphs"]));
  if (await deps.kindOf(graphFile) !== "none" || await deps.kindOf(graphDir) === "dir") {
    const shallow = await out(deps, ["rev-parse", "--is-shallow-repository"]) === "true";
    if (shallow || (await git(deps, ["commit-graph", "verify"])).code !== 0) {
      await deps.removeFile(graphFile);
      await deps.removeTree(graphDir);
      graphDropped = true;
    }
  }
  const refetched = [];
  const pending = [];
  const promisor = await out(deps, ["config", "--get", "remote.origin.promisor"]) === "true" || await out(deps, ["config", "--get", "extensions.partialclone"]) !== "";
  if (promisor) {
    for (const rel of emptied) {
      const m = /^([0-9a-f]{2})\/([0-9a-f]+)$/.exec(rel);
      if (m === null) continue;
      const oid = `${m[1] ?? ""}${m[2] ?? ""}`;
      ((await gitNet(deps, ["cat-file", "-e", oid], 120)).code === 0 ? refetched : pending).push(oid);
    }
  }
  const hasUpstream2 = (await git(deps, ["rev-parse", "--verify", "--quiet", "@{upstream}"])).code === 0;
  const ahead = hasUpstream2 ? Number(await out(deps, ["rev-list", "--count", "@{upstream}..HEAD"])) || 0 : 0;
  const verified = await repairVerify(deps);
  return {
    ...verified,
    removedObjects: emptied.join("\n"),
    removedCount: String(emptied.length),
    removedRefetched: refetched.join("\n"),
    removedPending: pending.join("\n"),
    commitGraphDropped: String(graphDropped),
    aheadCount: String(ahead),
    hasUpstream: String(hasUpstream2),
    countObjects: await out(deps, ["count-objects", "-v"]),
    cacheTreeBroken: String((verified["fsckRemaining"] ?? "").includes("cache-tree"))
  };
}
async function promisorMarkers(deps) {
  const dir = await packDir(deps);
  return dir === "" ? [] : (await deps.listFiles(dir)).filter((f) => f.name.endsWith(".promisor")).map((f) => f.name);
}
async function actionRepairFetchMissing(req, deps) {
  const raw = req.args["oids"];
  const oids = Array.isArray(raw) ? raw.filter((o) => o !== "") : [];
  if (oids.length === 0) throw fail("BAD_REQUEST", "No object ids to fetch.");
  if (oids.length > 64) throw fail("BAD_REQUEST", "Too many object ids in one request (max 64).");
  if (!oids.every((o) => typeof o === "string" && /^[0-9a-f]{40}$/.test(o))) {
    throw fail("BAD_REQUEST", "Invalid object id in request.");
  }
  if (await out(deps, ["remote", "get-url", "origin"]) === "") {
    throw fail("GIT_FAILED", "This repository has no 'origin' remote, so nothing can be fetched back.");
  }
  const already = await out(deps, ["config", "--get", "extensions.partialclone"]);
  const format = await out(deps, ["config", "--get", "core.repositoryformatversion"]) || "0";
  const markersBefore = await promisorMarkers(deps);
  if (already === "") {
    await git(deps, ["config", "core.repositoryformatversion", "1"]);
    await git(deps, ["config", "extensions.partialclone", "origin"]);
    await git(deps, ["config", "remote.origin.promisor", "true"]);
    await git(deps, ["config", "remote.origin.partialclonefilter", "blob:none"]);
  }
  try {
    for (const oid of new Set(oids)) await gitNet(deps, ["cat-file", "-t", oid], CLONE_TIMEOUT_SECONDS);
  } finally {
    if (already === "") {
      await git(deps, ["config", "--unset", "extensions.partialclone"]);
      await git(deps, ["config", "--unset", "remote.origin.promisor"]);
      await git(deps, ["config", "--unset", "remote.origin.partialclonefilter"]);
      await git(deps, ["config", "core.repositoryformatversion", format]);
      const dir = await packDir(deps);
      for (const m of await promisorMarkers(deps)) if (!markersBefore.includes(m)) await deps.removeFile(deps.resolve(dir, m));
    }
  }
  let recovered = 0;
  for (const oid of new Set(oids)) if ((await git(deps, ["cat-file", "-e", oid])).code === 0) recovered++;
  return {
    ...await repairVerify(deps),
    recoveredCount: String(recovered),
    ...recovered > 0 ? { recoveredBy: "targeted" } : {}
  };
}
async function actionRepairRefetch(deps) {
  if (await out(deps, ["remote", "get-url", "origin"]) === "") {
    throw fail("GIT_FAILED", "This repository has no 'origin' remote, so nothing can be fetched back.");
  }
  const res = await gitNet(deps, ["fetch", "--refetch", "--prune", "origin"], CLONE_TIMEOUT_SECONDS);
  if (res.code !== 0) {
    throw fail("GIT_FAILED", "The history could not be downloaded again: the fetch failed.", res).with(await repairVerify(deps));
  }
  return { ...await repairVerify(deps), recoveredBy: "refetch" };
}
async function indexLock(deps) {
  const rel = await out(deps, ["rev-parse", "--git-path", "index.lock"]) || ".git/index.lock";
  const path = deps.resolve(deps.repoDir, rel);
  const dir = deps.resolve(path, "..");
  return { dir, name: "index.lock", path };
}
async function actionRepairStaleLock(deps) {
  const lock = await indexLock(deps);
  const existed = await deps.kindOf(lock.path) !== "none";
  if (existed) await deps.removeFile(lock.path);
  const removed = existed && await deps.kindOf(lock.path) === "none";
  return {
    ...await collectStatusFields(deps),
    lockExisted: String(existed),
    lockRemoved: String(removed),
    killedProcesses: ""
  };
}
function isGitProcessName(name) {
  return /^git(\.exe)?$/i.test(name);
}
var INDEX_WRITERS = /* @__PURE__ */ new Set([
  "add",
  "am",
  "apply",
  "checkout",
  "cherry-pick",
  "commit",
  "merge",
  "mv",
  "pull",
  "read-tree",
  "rebase",
  "reset",
  "restore",
  "revert",
  "rm",
  "sparse-checkout",
  "stash",
  "status",
  "switch",
  "update-index"
]);
var GIT_OPTIONS_WITH_VALUE = /* @__PURE__ */ new Set(["-c", "-C", "--git-dir", "--work-tree", "--namespace", "--exec-path"]);
function lockingGitCommand(commandLine) {
  const words = commandLine.match(/"[^"]*"|\S+/g) ?? [];
  const at = words.findIndex((w) => isGitProcessName(w.replace(/^"|"$/g, "").split(/[\\/]/).pop() ?? ""));
  if (at < 0) return null;
  for (let i = at + 1; i < words.length; i++) {
    const w = (words[i] ?? "").replace(/^"|"$/g, "");
    if (GIT_OPTIONS_WITH_VALUE.has(w)) {
      i++;
      continue;
    }
    if (w.startsWith("-")) continue;
    return INDEX_WRITERS.has(w) ? w : null;
  }
  return null;
}
async function actionRepairTriage(deps) {
  const lock = await indexLock(deps);
  const found = (await deps.listFiles(lock.dir)).find((f) => f.name === lock.name);
  const running = found === void 0 || deps.gitProcesses === void 0 ? [] : await deps.gitProcesses();
  const age = found?.mtimeMs === void 0 ? "" : String(Math.max(0, Math.floor((deps.now().getTime() - found.mtimeMs) / 1e3)));
  const previous = deps.runtimeDir === "" ? [] : (await deps.listFiles(deps.runtimeDir)).map((f) => /^(previous-git-\d{8}T\d{6}Z)\.json$/.exec(f.name)?.[1] ?? "").filter((n2) => n2 !== "").sort();
  return {
    ...await collectStatusFields(deps),
    lockExists: String(found !== void 0),
    lockAgeSeconds: found === void 0 ? "" : age,
    // Only git commands that write the index are listed on a desktop:
    // nothing else could hold the lock, and this plugin stops nothing.
    liveProcesses: running.join("\n"),
    liveGit: String(running.length > 0),
    previousGitDirs: previous.join("\n"),
    historyCut: await historyCut(deps)
  };
}
async function historyCut(deps) {
  if (await out(deps, ["rev-parse", "--is-shallow-repository"]) !== "true") return "false";
  if ((await git(deps, ["rev-parse", "--verify", "--quiet", "HEAD"])).code !== 0) return "false";
  if (!await hasUpstream(deps)) return "false";
  const res = await git(deps, ["merge-base", "HEAD", "@{upstream}"]);
  return res.code === 0 ? "false" : res.code === 1 ? "true" : "";
}
async function actionRepairDeepen(deps) {
  let cut = await historyCut(deps);
  let step = 100;
  let total = 0;
  for (let round = 0; cut === "true" && round < 7; round++) {
    const res = await gitNet(deps, ["fetch", `--deepen=${step}`, "origin"], CLONE_TIMEOUT_SECONDS);
    if (res.code !== 0) throw fail("GIT_FAILED", "git fetch --deepen failed.", res);
    total += step;
    cut = await historyCut(deps);
    step *= 2;
  }
  return { ...await collectStatusFields(deps), historyCut: cut, deepenedBy: String(total) };
}
async function actionRepairSparseDefinition(deps) {
  await refuseConeSparse(deps);
  if (await out(deps, ["config", "--get", "core.sparseCheckout"]) !== "true") {
    return { sparseRepaired: "false", sparseNote: "Sparse checkout is disabled; there is no definition to repair." };
  }
  const current = (await out(deps, ["sparse-checkout", "list"])).split(/\r?\n/).filter((l) => l !== "");
  const foreign = current.filter((l) => !l.startsWith("!") && l !== "/*");
  if (foreign.length > 0 || current.includes("!/*")) {
    throw new ActionError({
      code: "GIT_FAILED",
      message: "The sparse definition contains patterns this plugin did not write (a hand-made include list, for example). Rebuilding it would destroy them, so nothing was changed. The current definition is listed below; edit .git/info/sparse-checkout in a terminal if it is wrong.",
      stdout: current.join("\n"),
      stderr: ""
    });
  }
  const file = deps.resolve(deps.repoDir, await out(deps, ["rev-parse", "--git-path", "info/sparse-checkout"]));
  const saved = await deps.readText(file);
  if (saved !== null) await deps.writeText(`${file}.ngb-prev`, saved);
  await sparseWriteVerified(deps, ["/*", ...current.filter((l) => l.startsWith("!") && l !== "!/*/")]);
  return { ...await collectStatusFields(deps), sparseRepaired: "true", sparseBackup: `${file}.ngb-prev` };
}
function validRelPath(p) {
  if (p === "") return false;
  if (/^[/~:]/.test(p) || p.includes("\\")) return false;
  const segments = p.split("/");
  if (segments.includes("..")) return false;
  if (segments.some((s) => s.toLowerCase() === ".git")) return false;
  if (/[\u0000-\u001f\u007f]/.test(p)) return false;
  return true;
}
function protectedPathsOf(req) {
  const raw = req.args["protectedPaths"];
  if (raw === void 0 || raw === null) return [];
  if (!Array.isArray(raw)) throw fail("BAD_REQUEST", "Invalid protected path in request.");
  const out2 = [];
  for (const p of raw) {
    if (p === "") continue;
    if (typeof p !== "string" || !validRelPath(p)) throw fail("BAD_REQUEST", "Invalid protected path in request.");
    out2.push(p);
  }
  return out2;
}
async function mergeInProgress(deps) {
  const p = await out(deps, ["rev-parse", "--git-path", "MERGE_HEAD"]);
  return p !== "" && await deps.kindOf(deps.resolve(deps.repoDir, p)) !== "none";
}
function conflictedFiles(deps) {
  return out(deps, ["diff", "--name-only", "--diff-filter=U"]);
}
async function safetyGate(deps, protectedPaths) {
  if (protectedPaths.length === 0) return;
  const status = stripTrailingNewlines(
    (await git(deps, ["status", "--porcelain=v1", "-uall", "--", ...protectedPaths])).stdout
  );
  const staged = stripTrailingNewlines(
    (await git(deps, ["diff", "--cached", "--name-status", "--", ...protectedPaths])).stdout
  );
  if (status === "" && staged === "") return;
  throw new ActionError({
    code: "SAFETY_BLOCKED",
    message: "Sparse checkout safety check failed. The excluded directories appear as Git changes. No commit or push was performed.",
    stdout: status,
    stderr: staged
  }).with({ statusProtected: status, stagedProtected: staged });
}
async function addExcluding(deps, flags, spec) {
  const first = await git(deps, ["add", ...flags, "--", ...spec]);
  if (first.code === 0) return first;
  const listed = await git(deps, [
    "ls-files",
    "--others",
    "--exclude-standard",
    "--modified",
    "--deleted",
    "-z",
    "--",
    ...spec
  ]);
  if (listed.code !== 0) return first;
  if (listed.stdout === "") return listed;
  return deps.exec(
    deps.gitPath,
    [
      "-c",
      "core.quotePath=false",
      "-c",
      "core.pager=cat",
      "--literal-pathspecs",
      "add",
      "-A",
      "--pathspec-from-file=-",
      "--pathspec-file-nul"
    ],
    { cwd: deps.repoDir, env: silentEnv(false), stdin: listed.stdout }
  );
}
async function stageAllExceptProtected(deps, protectedPaths) {
  const added = await addExcluding(deps, ["-A"], [".", ...protectedPaths.map((p) => `:(exclude)${p}`)]);
  if (added.code === 0) await keepNestedReposOut(deps);
  const runtime = deps.runtimeInRepo;
  if (added.code !== 0 || !validRelPath(runtime)) return added;
  if (protectedPaths.some((p) => isUnder(runtime, p) || isUnder(p, runtime))) return added;
  if ((await git(deps, ["ls-files", "-z", "--", runtime])).stdout === "") return added;
  const dropped = await git(deps, ["rm", "-r", "-q", "--cached", "--ignore-unmatch", "--", runtime]);
  return dropped.code === 0 ? added : dropped;
}
async function keepNestedReposOut(deps) {
  const raw = splitNul((await git(deps, ["diff", "--cached", "--raw", "-z", "--no-renames", "--diff-filter=A"])).stdout);
  const links = [];
  for (let i = 0; i + 1 < raw.length; i += 2) {
    const path = raw[i + 1] ?? "";
    if (/^:\d+ 160000 /.test(raw[i] ?? "") && validRelPath(path)) links.push(path);
  }
  if (links.length === 0) return [];
  const declared = new Set(
    (await out(deps, ["config", "-f", ".gitmodules", "--get-regexp", "^submodule\\..*\\.path$"])).split(/\r?\n/).map((l) => l.slice(l.indexOf(" ") + 1))
  );
  const nested = links.filter((p) => !declared.has(p));
  if (nested.length === 0) return [];
  const res = await git(deps, ["update-index", "--force-remove", "--", ...nested]);
  if (res.code !== 0) throw fail("GIT_FAILED", "Could not take a nested repository back out of the index.", res);
  const file = await excludeFile(deps);
  for (const p of nested) await addRuleLine(deps, file, `/${p}/`, "the exclude file");
  nestedLeftOut.set(deps, [...nestedLeftOut.get(deps) ?? [], ...nested]);
  return nested;
}
async function hasGitmodules(deps) {
  return await deps.kindOf(deps.resolve(deps.repoDir, ".gitmodules")) === "file";
}
async function submodulePaths(deps) {
  if (!await hasGitmodules(deps)) return [];
  return (await out(deps, ["config", "-f", ".gitmodules", "--get-regexp", "^submodule\\..*\\.path$"])).split(/\r?\n/).filter((l) => l !== "").map((l) => l.slice(l.indexOf(" ") + 1));
}
function inSub(deps, path) {
  return { ...deps, repoDir: deps.resolve(deps.repoDir, path) };
}
async function submoduleBranch(deps, path) {
  const sub = inSub(deps, path);
  const own = await out(sub, ["symbolic-ref", "--short", "-q", "HEAD"]);
  if (own !== "") return own;
  const names = (await out(deps, ["config", "-f", ".gitmodules", "--get-regexp", "^submodule\\..*\\.path$"])).split(/\r?\n/).filter((l) => l.slice(l.indexOf(" ") + 1) === path).map((l) => l.slice(0, l.indexOf(" ")).replace(/^submodule\./, "").replace(/\.path$/, ""));
  if (names[0] !== void 0) {
    const named = await out(deps, ["config", "-f", ".gitmodules", "--get", `submodule.${names[0]}.branch`]);
    if (named !== "") return named;
  }
  return (await out(sub, ["symbolic-ref", "--short", "-q", "refs/remotes/origin/HEAD"])).replace(/^origin\//, "");
}
async function attachSubmoduleBranch(deps, path) {
  const sub = inSub(deps, path);
  if ((await git(sub, ["symbolic-ref", "-q", "HEAD"])).code === 0) return;
  const b = await submoduleBranch(deps, path);
  if (b === "" || !validBranchName(b)) return;
  const head = await out(sub, ["rev-parse", "-q", "--verify", "HEAD"]);
  const tip = await out(sub, ["rev-parse", "-q", "--verify", `refs/remotes/origin/${b}`]);
  if (head === "" || head !== tip) return;
  const local = await out(sub, ["rev-parse", "-q", "--verify", `refs/heads/${b}`]);
  if (local === "") await git(sub, ["switch", "-q", "-c", b, "--track", `origin/${b}`]);
  else if (local === head) await git(sub, ["switch", "-q", b]);
}
async function requireSubmodule(deps, path) {
  if (path === "" || !(await submodulePaths(deps)).includes(path)) {
    throw fail("BAD_REQUEST", `${path} is not a submodule of this repository.`);
  }
}
async function actionSubmoduleAdd(req, deps) {
  const url = strArg(req, "url");
  const path = strArg(req, "path");
  const branch = strArg(req, "branch");
  if (!validRemoteUrl(url)) throw fail("BAD_REQUEST", INVALID_URL);
  if (!validRelPath(path)) throw fail("BAD_REQUEST", "Invalid folder for the submodule.");
  if (branch !== "" && !validBranchName(branch)) throw fail("BAD_REQUEST", "Invalid branch name.");
  const target = deps.resolve(deps.repoDir, path);
  if (await deps.kindOf(target) !== null && (await deps.listFiles(target)).length > 0) {
    throw fail("BAD_REQUEST", `The folder ${path} already exists and is not empty; a submodule needs an empty or new folder.`);
  }
  const pre = url.startsWith("file:///") ? ["-c", "protocol.file.allow=always"] : [];
  const res = await gitNet(
    deps,
    [...pre, "submodule", "add", ...branch !== "" ? ["-b", branch] : [], "--", url, path],
    CLONE_TIMEOUT_SECONDS
  );
  if (res.code !== 0) throw fail("GIT_FAILED", "git submodule add failed.", res);
  return { ...await collectStatusFields(deps), submoduleAdded: path };
}
async function actionSubmoduleUpdate(req, deps) {
  const path = strArg(req, "path");
  if (!await hasGitmodules(deps)) throw fail("BAD_REQUEST", "This repository has no submodules.");
  if (path !== "") await requireSubmodule(deps, path);
  const res = await gitNet(
    deps,
    ["submodule", "update", "--init", "--recursive", ...path !== "" ? ["--", path] : []],
    CLONE_TIMEOUT_SECONDS
  );
  if (res.code !== 0) throw fail("GIT_FAILED", "git submodule update failed.", res);
  for (const p of await submodulePaths(deps)) if (path === "" || p === path) await attachSubmoduleBranch(deps, p);
  return collectStatusFields(deps);
}
async function actionSubmoduleCommit(req, deps) {
  const path = strArg(req, "path");
  const message = strArg(req, "message");
  await requireSubmodule(deps, path);
  if (message.trim() === "") throw fail("BAD_REQUEST", "Commit message is empty.");
  if (message.length > 1e3) throw fail("BAD_REQUEST", "Commit message is longer than 1000 characters.");
  if (await deps.kindOf(deps.resolve(deps.resolve(deps.repoDir, path), ".git")) === null) {
    throw fail("BAD_REQUEST", `The submodule ${path} is not checked out here yet; update it first.`);
  }
  const head = await commitInSubmodule(deps, path, message);
  const staged = await git(deps, ["add", "--", path]);
  if (staged.code !== 0) throw fail("GIT_FAILED", "Staging the submodule's new link failed.", staged);
  return { ...await collectStatusFields(deps), submoduleCommitted: String(head !== ""), submoduleHead: head };
}
async function commitInSubmodule(deps, path, message) {
  const sub = inSub(deps, path);
  const added = await git(sub, ["add", "-A"]);
  if (added.code !== 0) throw fail("GIT_FAILED", `git add inside the submodule ${path} failed.`, added);
  if ((await git(sub, ["diff", "--cached", "--quiet"])).code === 0) return "";
  const name = await out(deps, ["config", "--get", "user.name"]);
  const email = await out(deps, ["config", "--get", "user.email"]);
  const ident = name !== "" && email !== "" ? ["-c", `user.name=${name}`, "-c", `user.email=${email}`] : [];
  const res = await git(sub, [...ident, "commit", "-q", "-m", message]);
  if (res.code !== 0) {
    throw fail("GIT_FAILED", `git commit inside the submodule ${path} failed (is a git identity set for this repository?).`, res);
  }
  return out(sub, ["rev-parse", "HEAD"]);
}
async function commitInsideSubmodules(deps, message) {
  const done = [];
  for (const p of await submodulePaths(deps)) {
    const sub = inSub(deps, p);
    if (await deps.kindOf(deps.resolve(sub.repoDir, ".git")) === null) continue;
    if (await out(sub, ["status", "--porcelain"]) === "") continue;
    if (await commitInSubmodule(deps, p, message) !== "") done.push(p);
  }
  return done;
}
async function pushSubmoduleCommits(deps, timeoutSeconds) {
  const pushed = [];
  for (const p of await submodulePaths(deps)) {
    const sub = inSub(deps, p);
    if (await deps.kindOf(deps.resolve(sub.repoDir, ".git")) === null) continue;
    if (await out(sub, ["rev-list", "-n1", "HEAD", "--not", "--remotes"]) === "") continue;
    const b = await submoduleBranch(deps, p);
    if (b === "" || !validBranchName(b)) {
      throw fail("GIT_FAILED", `The submodule ${p} has commits its remote does not have, and no branch to push them to; this repository was not pushed.`);
    }
    const res = await gitNet(sub, ["push", "origin", `HEAD:refs/heads/${b}`], timeoutSeconds);
    if (res.code !== 0) {
      throw fail("GIT_FAILED", `Pushing the submodule ${p} failed, so this repository was not pushed: its link would name a commit nobody else can fetch.`, res);
    }
    pushed.push(p);
  }
  return pushed;
}
async function excludeFromOuterRepo(deps, outerDir, rel, configRel) {
  if (!validRelPath(rel)) return;
  try {
    const inOuter = (args) => deps.exec(deps.gitPath, ["-c", "core.quotePath=false", ...args], { cwd: outerDir, env: silentEnv(false) });
    const where = await inOuter(["rev-parse", "--git-path", "info/exclude"]);
    if (where.code !== 0) return;
    const file = deps.resolve(outerDir, stripTrailingNewlines(where.stdout));
    const tracked = (await inOuter(["ls-files", "-z", "--", `:(literal)${rel}/`])).stdout !== "";
    const lines = !tracked ? [`/${rel}/`] : validRelPath(configRel) && isUnder(configRel, rel) ? [`/${rel}/.git/`, `/${configRel}/`] : [`/${rel}/.git/`];
    for (const line of lines) await addRuleLine(deps, file, line, "the exclude file");
  } catch {
  }
}
async function excludeRuntimeDir(deps) {
  if (deps.repoDir === "" || !validRelPath(deps.runtimeInRepo)) return;
  try {
    await addRuleLine(deps, await excludeFile(deps), `/${deps.runtimeInRepo}/`, "the exclude file");
  } catch {
  }
}
async function requireIdentity(deps) {
  const keys = new Set(
    (await out(deps, ["config", "--name-only", "--get-regexp", "^user\\.(name|email)$"])).split(/\r?\n/).map((k) => k.trim().toLowerCase()).filter((k) => k !== "")
  );
  if (keys.size !== 2) {
    throw fail(
      "GIT_FAILED",
      "No git identity is set for this repository. Nothing was committed. Set both in a terminal: git config user.name and git config user.email."
    );
  }
}
async function stagedChangesExist(deps) {
  return (await git(deps, ["diff", "--cached", "--quiet"])).code !== 0;
}
async function reapplySparseIfEnabled(deps, when) {
  if (await out(deps, ["config", "--get", "core.sparseCheckout"]) !== "true") return false;
  const res = await git(deps, ["sparse-checkout", "reapply"]);
  if (res.code !== 0) throw fail("GIT_FAILED", `sparse-checkout reapply failed ${when}.`, res);
  return true;
}
async function pullWouldBeBlockedBy(deps) {
  const incoming = new Set(splitNul((await git(deps, ["diff", "--name-only", "-z", "HEAD...@{upstream}"])).stdout));
  if (incoming.size === 0) return null;
  const ours = [
    ...splitNul((await git(deps, ["diff", "--name-only", "-z", "HEAD"])).stdout),
    ...splitNul((await git(deps, ["ls-files", "-z", "--others", "--exclude-standard"])).stdout)
  ];
  return ours.find((p) => incoming.has(p)) ?? null;
}
async function aheadBehind(deps) {
  const res = await git(deps, ["rev-list", "--left-right", "--count", "@{upstream}...HEAD"]);
  const m = /^(\d+)\s+(\d+)/.exec(res.code === 0 ? res.stdout.trim() : "");
  return m ? { behind: Number(m[1]), ahead: Number(m[2]) } : { behind: 0, ahead: 0 };
}
function branchOrEmpty(deps) {
  return out(deps, ["symbolic-ref", "--short", "-q", "HEAD"]);
}
async function hasUpstream(deps) {
  return (await git(deps, ["rev-parse", "--verify", "--quiet", "@{upstream}"])).code === 0;
}
async function adoptUpstreamIfPublished(deps) {
  if (await hasUpstream(deps)) return true;
  const branch = await branchOrEmpty(deps);
  if (branch === "") return false;
  if ((await git(deps, ["show-ref", "--verify", "-q", `refs/remotes/origin/${branch}`])).code !== 0) return false;
  return (await git(deps, ["branch", `--set-upstream-to=origin/${branch}`, branch])).code === 0;
}
async function keepsBranchLocal(req, deps) {
  if (req.args["keepUnpublished"] !== true) return false;
  if (await hasUpstream(deps)) return false;
  return await out(deps, ["for-each-ref", "--count=1", "refs/remotes/origin"]) !== "";
}
function messageOf(req) {
  const m = req.args["message"];
  return typeof m === "string" ? m : "";
}
async function actionPull(req, deps) {
  const protectedPaths = protectedPathsOf(req);
  if (await mergeInProgress(deps)) {
    throw fail("CONFLICT", "A merge is already in progress. Resolve or abort it first.").with({
      conflicts: await conflictedFiles(deps)
    });
  }
  if (!await hasUpstream(deps) && await branchOrEmpty(deps) !== "") {
    const fetched = await gitNet(deps, ["fetch", "--prune"], req.timeoutSeconds);
    if (fetched.code !== 0) throw fail("GIT_FAILED", "git fetch failed.", fetched);
    if (!await adoptUpstreamIfPublished(deps)) {
      return {
        ...await collectStatusFields(deps),
        pullOutput: "This branch is not on the remote yet, so there is nothing to pull. A push publishes it.",
        unpublished: "true"
      };
    }
  }
  const res = await gitNet(deps, ["pull", "--no-rebase", "--no-edit"], req.timeoutSeconds);
  const pullOutput = redact(stripTrailingNewlines(res.stdout));
  if (res.code !== 0) {
    const conflicts = await conflictedFiles(deps);
    if (conflicts !== "") {
      throw fail("CONFLICT", "Pull produced merge conflicts. Sync stopped; nothing was pushed.", res).with({
        conflicts,
        pullOutput
      });
    }
    throw fail("GIT_FAILED", "git pull failed.", res);
  }
  await reapplySparseIfEnabled(deps, "after the pull");
  await safetyGate(deps, protectedPaths);
  return { ...await collectStatusFields(deps), pullOutput };
}
async function actionCheckIgnore(req, deps) {
  const raw = req.args["paths"];
  const paths = (Array.isArray(raw) ? raw : []).filter(
    (p) => typeof p === "string" && p !== "" && !p.includes("\0") && !p.startsWith("/") && !/(^|\/)\.\.(\/|$)/.test(p)
  );
  if (paths.length === 0) return { ignoredPaths: "" };
  const res = await deps.exec(
    deps.gitPath,
    ["-c", "core.quotePath=false", "-c", "core.pager=cat", "check-ignore", "-z", "--stdin"],
    { cwd: deps.repoDir, env: silentEnv(false), stdin: paths.join("\0") + "\0" }
  );
  if (res.code !== 0 && res.code !== 1) throw fail("GIT_FAILED", "git check-ignore failed.", res);
  return { ignoredPaths: res.stdout.split("\0").filter((p) => p !== "").join("\n") };
}
var BRANCH_FORMAT = "--format=%(refname)%09%(objectname:short)%09%(upstream:short)%09%(HEAD)%09%(committerdate:iso-strict)";
var SWITCH_REFUSED = "Git keeps a file you changed here when the other branch has a different version of it: commit or discard that change first.";
async function branchList(deps) {
  const res = await git(deps, ["for-each-ref", BRANCH_FORMAT, "refs/heads", "refs/remotes"]);
  if (res.code !== 0) throw fail("GIT_FAILED", "Could not list the branches.", res);
  return {
    branchList: stripTrailingNewlines(res.stdout),
    currentBranch: await out(deps, ["symbolic-ref", "-q", "--short", "HEAD"])
  };
}
async function branchesWithStatus(deps) {
  return { ...await collectStatusFields(deps), ...await branchList(deps) };
}
async function branchExists(deps, ref) {
  return (await git(deps, ["show-ref", "--verify", "-q", ref])).code === 0;
}
async function refuseBranchChangeMidOperation(deps) {
  if (await rebaseInProgress(deps) || await mergeInProgress(deps)) {
    throw fail("CONFLICT", "A merge or rebase is in progress. Finish or abort it before changing branches.").with({
      conflicts: await conflictedFiles(deps)
    });
  }
}
function branchNameArg(req) {
  const name = strArg(req, "name");
  if (!validBranchName(name)) throw fail("BAD_REQUEST", "Invalid branch name.");
  return name;
}
async function actionBranchCreate(req, deps) {
  const name = branchNameArg(req);
  const from = strArg(req, "from", "HEAD");
  if (!validCommitish(from)) throw fail("BAD_REQUEST", "Invalid commit reference.");
  if ((await git(deps, ["rev-parse", "--verify", "-q", "HEAD"])).code !== 0) {
    throw fail("BAD_REQUEST", "This repository has no commit yet, so there is nothing to branch from.");
  }
  if (await branchExists(deps, `refs/heads/${name}`)) {
    throw fail("BAD_REQUEST", `A branch named '${name}' already exists.`);
  }
  let res;
  if (req.args["switch"] === true) {
    await refuseBranchChangeMidOperation(deps);
    res = await git(deps, ["switch", "-c", name, from]);
  } else {
    res = await git(deps, ["branch", "--", name, from]);
  }
  if (res.code !== 0) throw fail("GIT_FAILED", `Could not create the branch '${name}'.`, res);
  return branchesWithStatus(deps);
}
async function actionBranchSwitch(req, deps) {
  const name = branchNameArg(req);
  const track = strArg(req, "track");
  await refuseBranchChangeMidOperation(deps);
  let res;
  if (await branchExists(deps, `refs/heads/${name}`)) {
    res = await git(deps, ["switch", name]);
  } else {
    if (!validBranchName(track) || !await branchExists(deps, `refs/remotes/${track}`)) {
      throw fail("BAD_REQUEST", `There is no branch named '${name}'.`);
    }
    res = await git(deps, ["switch", "-c", name, "--track", track]);
  }
  if (res.code !== 0) throw fail("GIT_FAILED", `Could not switch to '${name}'. ${SWITCH_REFUSED}`, res);
  return branchesWithStatus(deps);
}
async function actionBranchDelete(req, deps) {
  const name = branchNameArg(req);
  if (!await branchExists(deps, `refs/heads/${name}`)) {
    throw fail("BAD_REQUEST", `There is no branch named '${name}'.`);
  }
  if (await out(deps, ["symbolic-ref", "-q", "--short", "HEAD"]) === name) {
    throw fail("BAD_REQUEST", `'${name}' is the branch you are on. Switch to another branch first.`);
  }
  const res = await git(deps, ["branch", req.args["force"] === true ? "-D" : "-d", "--", name]);
  if (res.code !== 0) {
    if (res.stderr.includes("not fully merged")) {
      throw fail("BRANCH_NOT_MERGED", `'${name}' has commits that are on no other branch.`, res);
    }
    throw fail("GIT_FAILED", `Could not delete the branch '${name}'.`, res);
  }
  return branchesWithStatus(deps);
}
async function actionBranchMerge(req, deps) {
  const protectedPaths = protectedPathsOf(req);
  await requireIdentity(deps);
  const name = branchNameArg(req);
  const track = strArg(req, "track");
  await refuseBranchChangeMidOperation(deps);
  const current = await branchOrEmpty(deps);
  if (current === "") throw fail("GIT_FAILED", "Detached HEAD; switch to a branch before merging into it.");
  if (current === name) throw fail("BAD_REQUEST", `'${name}' is the branch you are on.`);
  let target;
  if (await branchExists(deps, `refs/heads/${name}`)) target = `refs/heads/${name}`;
  else if (validBranchName(track) && await branchExists(deps, `refs/remotes/${track}`)) target = `refs/remotes/${track}`;
  else throw fail("BAD_REQUEST", `There is no branch named '${name}'.`);
  await safetyGate(deps, protectedPaths);
  const res = await git(deps, ["merge", "--no-edit", target]);
  const mergeOutput = redact(stripTrailingNewlines(res.stdout));
  if (res.code !== 0) {
    const conflicts = await conflictedFiles(deps);
    if (conflicts !== "") {
      throw fail(
        "CONFLICT",
        `Merging '${name}' produced conflicts. Resolve them and commit, or abort the merge.`,
        res
      ).with({ conflicts, pullOutput: mergeOutput });
    }
    throw fail(
      "GIT_FAILED",
      `Could not merge '${name}'. Git keeps a file you changed here when the merge would change it too: commit or discard that change first.`,
      res
    );
  }
  await reapplySparseIfEnabled(deps, "after the merge");
  await safetyGate(deps, protectedPaths);
  return { ...await branchesWithStatus(deps), mergeOutput };
}
function byteLimit(req, key) {
  const v = req.args[key];
  return typeof v === "number" && Number.isFinite(v) && v > 0 ? Math.floor(v) : 0;
}
async function largeGate(req, deps) {
  if (req.args["allowLarge"] === true) return;
  const fileLimit = byteLimit(req, "largeFileBytes");
  const totalLimit = byteLimit(req, "largeTotalBytes");
  if (fileLimit === 0 && totalLimit === 0) return;
  if (await mergeInProgress(deps)) return;
  const raw = await git(deps, ["diff", "--cached", "--raw", "-z", "--no-renames", "--no-abbrev", "--diff-filter=AM"]);
  if (raw.code !== 0) return;
  const parts = raw.stdout.split("\0");
  const ids = [];
  const paths = [];
  for (let i = 0; i + 1 < parts.length; i += 2) {
    const meta = (parts[i] ?? "").split(" ");
    if (meta[1] === "160000") continue;
    ids.push(meta[3] ?? "");
    paths.push(parts[i + 1] ?? "");
  }
  if (ids.length === 0) return;
  const sizes = await deps.exec(
    deps.gitPath,
    ["-c", "core.quotePath=false", "-c", "core.pager=cat", "cat-file", "--batch-check=%(objectsize)"],
    { cwd: deps.repoDir, env: silentEnv(false), stdin: ids.join("\n") + "\n" }
  );
  if (sizes.code !== 0) return;
  let total = 0;
  let largest = 0;
  let largestPath = "";
  sizes.stdout.split(/\r?\n/).forEach((line, i) => {
    const size = /^\d+$/.test(line) ? Number(line) : 0;
    total += size;
    if (size > largest && i < paths.length) {
      largest = size;
      largestPath = paths[i] ?? "";
    }
  });
  const over = fileLimit > 0 && largest > fileLimit || totalLimit > 0 && total > totalLimit;
  if (!over) return;
  throw new ActionError({
    code: "LARGE_COMMIT",
    message: "What is staged is larger than this device commits without asking. Nothing was committed; the files stay staged.",
    stdout: "",
    stderr: ""
  }).with({
    largestPath,
    largestBytes: String(largest),
    stagedBytes: String(total),
    stagedFiles: String(ids.length)
  });
}
async function actionCommit(req, deps) {
  const protectedPaths = protectedPathsOf(req);
  await requireIdentity(deps);
  const message = messageOf(req);
  if (message === "" || message.length > 1e3) {
    throw fail("BAD_REQUEST", "Commit message missing or longer than 1000 characters.");
  }
  await safetyGate(deps, protectedPaths);
  const submodulesCommitted = await commitInsideSubmodules(deps, message);
  const staged = await stageAllExceptProtected(deps, protectedPaths);
  if (staged.code !== 0) throw fail("GIT_FAILED", "git add failed.", staged);
  await safetyGate(deps, protectedPaths);
  let committed = false;
  let newHead = "";
  let commitOutput = "";
  if (await stagedChangesExist(deps)) {
    await largeGate(req, deps);
    const res = await git(deps, ["commit", "-m", message]);
    if (res.code !== 0) throw fail("GIT_FAILED", "git commit failed.", res);
    committed = true;
    commitOutput = stripTrailingNewlines(res.stdout);
    newHead = await out(deps, ["rev-parse", "HEAD"]);
  }
  return {
    ...await collectStatusFields(deps),
    committed: String(committed),
    newHead,
    commitOutput,
    submodulesCommitted: submodulesCommitted.join("\n")
  };
}
async function currentBranch(deps) {
  const branch = await out(deps, ["symbolic-ref", "--short", "-q", "HEAD"]);
  if (branch === "") throw fail("GIT_FAILED", "Detached HEAD; refusing to push.");
  return branch;
}
async function actionPush(req, deps) {
  const protectedPaths = protectedPathsOf(req);
  await safetyGate(deps, protectedPaths);
  const branch = await currentBranch(deps);
  if (await keepsBranchLocal(req, deps)) {
    return { ...await collectStatusFields(deps), pushOutput: "", unpublished: "true" };
  }
  const submodulesPushed = await pushSubmoduleCommits(deps, req.timeoutSeconds);
  const res = await gitNet(deps, ["push", "-u", "origin", branch], req.timeoutSeconds);
  if (res.code !== 0) throw fail("GIT_FAILED", "git push failed.", res);
  const pushOutput = redact(stripTrailingNewlines(res.stdout) + stripTrailingNewlines(res.stderr));
  return { ...await collectStatusFields(deps), pushOutput, submodulesPushed: submodulesPushed.join("\n") };
}
async function actionPushCheck(deps) {
  const branch = await out(deps, ["symbolic-ref", "--short", "-q", "HEAD"]);
  if (branch === "") return { pushCheck: "no-branch", pushCheckError: "" };
  const res = await gitNet(deps, ["push", "--dry-run", "origin", branch], 60);
  if (res.code === 0) return { pushCheck: "ok", pushCheckError: "" };
  return {
    pushCheck: "failed",
    pushCheckError: redact(`${stripTrailingNewlines(res.stderr)}
${stripTrailingNewlines(res.stdout)}`)
  };
}
async function actionSync(req, deps) {
  const protectedPaths = protectedPathsOf(req);
  await requireIdentity(deps);
  const message = messageOf(req) || "vault sync (native git bridge)";
  if (message.length > 1e3) throw fail("BAD_REQUEST", "Commit message too long.");
  const steps = ["repo-verified"];
  const stepsField = () => steps.join(",");
  if (await out(deps, ["config", "--get", "core.sparseCheckout"]) === "true") {
    const res = await git(deps, ["sparse-checkout", "reapply"]);
    if (res.code !== 0) throw fail("GIT_FAILED", "sparse-checkout reapply failed during sync.", res);
    steps.push("sparse-reapplied");
  }
  await safetyGate(deps, protectedPaths);
  steps.push("safety-preflight-ok");
  if (await mergeInProgress(deps)) {
    throw fail("CONFLICT", "A merge is already in progress. Resolve or abort it first.").with({
      conflicts: await conflictedFiles(deps),
      steps: stepsField()
    });
  }
  const fetched = await gitNet(deps, ["fetch", "--prune"], req.timeoutSeconds);
  if (fetched.code !== 0) throw fail("GIT_FAILED", "git fetch failed during sync.", fetched);
  steps.push("fetched");
  const unpublished = !await adoptUpstreamIfPublished(deps) && await branchOrEmpty(deps) !== "";
  if ((await aheadBehind(deps)).behind > 0) {
    const blocker = await pullWouldBeBlockedBy(deps);
    if (blocker !== null) {
      const staged2 = await stageAllExceptProtected(deps, protectedPaths);
      if (staged2.code !== 0) throw fail("GIT_FAILED", "git add failed before the merge.", staged2);
      await safetyGate(deps, protectedPaths);
      if (await stagedChangesExist(deps)) {
        await largeGate(req, deps);
        const res = await git(deps, ["commit", "-m", message]);
        if (res.code !== 0) throw fail("GIT_FAILED", "git commit failed before the merge.", res);
        steps.push("committed-before-merge");
      } else {
        throw fail(
          "SAFETY_BLOCKED",
          `The merge would overwrite '${blocker}', which this device is not allowed to stage. Resolve it with git in a terminal.`
        );
      }
    }
    const pulled = await gitNet(deps, ["pull", "--no-rebase", "--no-edit"], req.timeoutSeconds);
    if (pulled.code !== 0) {
      const conflicts = await conflictedFiles(deps);
      const pullOutput = redact(stripTrailingNewlines(pulled.stdout));
      if (conflicts !== "") {
        throw fail("CONFLICT", "Sync stopped: merge conflicts. Nothing was committed or pushed.", pulled).with({
          conflicts,
          steps: stepsField(),
          pullOutput
        });
      }
      throw fail("GIT_FAILED", "git pull failed during sync.", pulled);
    }
    steps.push("merged");
    await reapplySparseIfEnabled(deps, "after the merge");
    steps.push("sparse-reapplied-after-merge");
    await safetyGate(deps, protectedPaths);
  }
  if ((await commitInsideSubmodules(deps, message)).length > 0) steps.push("submodules-committed");
  const staged = await stageAllExceptProtected(deps, protectedPaths);
  if (staged.code !== 0) throw fail("GIT_FAILED", "git add failed during sync.", staged);
  await safetyGate(deps, protectedPaths);
  steps.push("staged");
  let committed = false;
  if (await stagedChangesExist(deps)) {
    await largeGate(req, deps);
    const res = await git(deps, ["commit", "-m", message]);
    if (res.code !== 0) throw fail("GIT_FAILED", "git commit failed during sync.", res);
    committed = true;
    steps.push("committed");
  }
  let pushed = false;
  const keptLocal = unpublished && await keepsBranchLocal(req, deps);
  if (keptLocal) steps.push("kept-local");
  else if (committed || unpublished || (await aheadBehind(deps)).ahead > 0) {
    const branch = await currentBranch(deps);
    await pushSubmoduleCommits(deps, req.timeoutSeconds);
    const res = await gitNet(deps, ["push", "-u", "origin", branch], req.timeoutSeconds);
    if (res.code !== 0) throw fail("GIT_FAILED", "git push failed during sync (local commit kept).", res);
    pushed = true;
    steps.push("pushed");
  }
  return {
    ...await collectStatusFields(deps),
    steps: stepsField(),
    committed: String(committed),
    pushed: String(pushed),
    ...keptLocal ? { unpublished: "true" } : {}
  };
}
function git(deps, args) {
  return deps.exec(deps.gitPath, ["-c", "core.quotePath=false", "-c", "core.pager=cat", ...args], {
    cwd: deps.repoDir,
    env: silentEnv(false)
  });
}
var PROGRESS_COMMANDS = /* @__PURE__ */ new Set(["fetch", "pull", "push", "clone"]);
function progressSink(req, deps) {
  if (deps.runtimeDir === "" || !/^[A-Za-z0-9._-]+$/.test(req.id)) return void 0;
  const file = `${deps.runtimeDir}/${PROGRESS_DIR}/${req.id}.txt`;
  let raw = "";
  let written = 0;
  let writing = false;
  return (chunk) => {
    raw = (raw + chunk).slice(-PROGRESS_KEEP_CHARS);
    const now = deps.now().getTime();
    if (writing || now - written < 1e3) return;
    written = now;
    writing = true;
    const text = redact(collapseProgress(raw.replace(/\r+$/, "")));
    void deps.writeText(file, text).then(
      () => writing = false,
      () => writing = false
    );
  };
}
var PROGRESS_KEEP_CHARS = 16 * 1024;
async function gitNet(deps, args, timeoutSeconds) {
  const login = await deps.login();
  const seconds = Math.max(1, timeoutSeconds);
  let at = 0;
  while (args[at] === "-c" || args[at] === "-C") at += 2;
  const reports = PROGRESS_COMMANDS.has(args[at] ?? "");
  const sent = reports ? [...args.slice(0, at + 1), "--progress", ...args.slice(at + 1)] : args;
  const meter = reports && !args.includes("--refetch") ? ["-c", "fetch.unpackLimit=1"] : [];
  const res = await deps.exec(
    deps.gitPath,
    ["-c", "core.quotePath=false", "-c", "core.pager=cat", ...meter, ...NO_ASKPASS_ARGS, ...helperArgs(login), ...sent],
    reports ? {
      cwd: deps.repoDir,
      env: silentEnv(false),
      timeoutMs: Math.max(seconds, CLONE_TIMEOUT_SECONDS) * 1e3,
      idleTimeoutMs: seconds * 1e3,
      onStderr: deps.progress
    } : { cwd: deps.repoDir, env: silentEnv(false), timeoutMs: seconds * 1e3 }
  );
  return reports ? { ...res, stderr: collapseProgress(res.stderr) } : res;
}
async function out(deps, args) {
  const res = await git(deps, args);
  return res.code === 0 ? stripTrailingNewlines(res.stdout) : "";
}
function splitNul(s) {
  return s.split("\0").filter((x) => x !== "");
}
async function collectStatusFields(deps) {
  const branchInfo = stripTrailingNewlines((await git(deps, ["status", "--porcelain=v2", "--branch"])).stdout);
  const gitPaths = (await out(deps, [
    "rev-parse",
    "--git-path",
    "MERGE_HEAD",
    "--git-path",
    "MERGE_MSG",
    "--git-path",
    "rebase-merge",
    "--git-path",
    "rebase-apply",
    "--git-path",
    "shallow",
    "--git-path",
    "info/exclude"
  ])).split(/\r?\n/);
  const gp = (i) => {
    const p = gitPaths[i] ?? "";
    return p === "" ? "" : deps.resolve(deps.repoDir, p);
  };
  const [mergeHead, mergeMsgPath, rebaseMerge, rebaseApply, shallowPath, excludePath] = [0, 1, 2, 3, 4, 5].map(gp);
  let mergeInProgress2 = false;
  let mergeMsg = "";
  if (mergeHead !== "" && await deps.kindOf(mergeHead) !== "none") {
    mergeInProgress2 = true;
    mergeMsg = stripTrailingNewlines(await deps.readText(mergeMsgPath) ?? "");
  }
  const rebaseInProgress2 = rebaseMerge !== "" && await deps.kindOf(rebaseMerge) === "dir" || rebaseApply !== "" && await deps.kindOf(rebaseApply) === "dir";
  let sparseEnabled = "";
  let sparseCone = "";
  let partialFilter = "";
  const cfg = await out(deps, [
    "config",
    "--get-regexp",
    "^(core\\.sparsecheckout|core\\.sparsecheckoutcone|remote\\.origin\\.partialclonefilter)$"
  ]);
  for (const line of cfg.split(/\r?\n/)) {
    const sp = line.indexOf(" ");
    const key = (sp < 0 ? line : line.slice(0, sp)).toLowerCase();
    const val = sp < 0 ? "" : line.slice(sp + 1);
    if (key === "core.sparsecheckout") sparseEnabled = val;
    else if (key === "core.sparsecheckoutcone") sparseCone = val;
    else if (key === "remote.origin.partialclonefilter") partialFilter = val;
  }
  const sparseList = await out(deps, ["sparse-checkout", "list"]);
  const tagged = await out(deps, ["ls-files", "-v"]);
  let skipWorktreeCount = 0;
  for (const line of tagged.split("\n")) if (line.startsWith("S ")) skipWorktreeCount++;
  const lastCommit = await out(deps, ["log", "-1", "--format=%H%x09%cI%x09%s"]);
  const remoteUrl = redactRemoteUrl(await out(deps, ["remote", "get-url", "origin"]));
  const nameScopes = [];
  const emailScopes = [];
  const helperScopes = [];
  let hostHelper = false;
  const scoped = await out(deps, ["config", "--list", "--show-scope", "--name-only"]);
  for (const line of scoped.split(/\r?\n/)) {
    const tab = line.indexOf("	");
    if (tab < 0) continue;
    const scope = line.slice(0, tab);
    const key = line.slice(tab + 1).toLowerCase();
    if (key === "user.name") nameScopes.push(scope);
    else if (key === "user.email") emailScopes.push(scope);
    else if (key === "credential.helper") helperScopes.push(scope);
    else if (/^credential\..+\.helper$/.test(key)) hostHelper = true;
  }
  const known = deps.loginKnown();
  const credsConfigured = known ?? (helperScopes.length > 0 || hostHelper);
  const dirs = splitNul(
    (await git(deps, ["ls-files", "--others", "--exclude-standard", "--directory", "--no-empty-directory", "-z"])).stdout
  ).filter((d) => d.endsWith("/"));
  let untrackedChildren = "";
  if (dirs.length > 0) {
    untrackedChildren = splitNul(
      (await git(deps, ["ls-files", "--others", "--exclude-standard", "-z", "--", ...dirs])).stdout
    ).join("\n");
  }
  const gitignoreList = stripTrailingNewlines(
    (await deps.readText(deps.resolve(deps.repoDir, ".gitignore")) ?? "").replace(/^\uFEFF/, "")
  );
  const excludeList = excludePath === "" ? "" : stripTrailingNewlines(await deps.readText(excludePath) ?? "");
  const shallow = shallowPath !== "" && await deps.kindOf(shallowPath) === "file";
  const rescueBranches = await out(deps, ["for-each-ref", "--format=%(refname:short)", "refs/heads/ngb-rescue-*"]);
  const submoduleStatus = await hasGitmodules(deps) ? await out(deps, ["submodule", "status"]) : "";
  return {
    branchInfo,
    submoduleStatus,
    vaultInRepo: deps.vaultInRepo,
    // A repository kept in a folder below the vault: the `inside` layout the
    // setup wizard offers on every platform (0.7.0).
    repoInVault: deps.repoInVault ?? "",
    gitignoreList,
    excludeList,
    shallow: String(shallow),
    partialFilter,
    credsConfigured: String(credsConfigured),
    sparseEnabled,
    sparseCone,
    sparseList,
    skipWorktreeCount: String(skipWorktreeCount),
    lastCommit,
    remoteUrl,
    rescueBranches,
    untrackedChildren,
    mergeInProgress: String(mergeInProgress2),
    mergeMsg,
    rebaseInProgress: String(rebaseInProgress2),
    userNameScopes: nameScopes.join("\n"),
    userEmailScopes: emailScopes.join("\n"),
    credHelperScopes: helperScopes.join("\n")
  };
}

// src/desktop/gitLocator.ts
var APPLE_GIT_STUB = "/usr/bin/git";
function joinPath(os, dir, name) {
  const sep = os === "win32" ? "\\" : "/";
  return dir.endsWith(sep) || dir.endsWith("/") ? dir + name : dir + sep + name;
}
function gitCandidates(os, env = {}, override = "") {
  const out2 = [];
  const add = (p) => {
    if (p !== void 0 && p !== "" && !out2.includes(p)) out2.push(p);
  };
  add(override.trim());
  const exe = os === "win32" ? "git.exe" : "git";
  for (const dir of (env.path ?? "").split(os === "win32" ? ";" : ":")) {
    if (dir.trim() !== "") add(joinPath(os, dir.trim(), exe));
  }
  if (os === "darwin") {
    add("/opt/homebrew/bin/git");
    add("/usr/local/bin/git");
    add("/opt/local/bin/git");
    add(APPLE_GIT_STUB);
    add("/Library/Developer/CommandLineTools/usr/bin/git");
    add("/Applications/Xcode.app/Contents/Developer/usr/bin/git");
    for (const apps of ["/Applications", env.home ? `${env.home}/Applications` : ""]) {
      if (apps === "") continue;
      add(`${apps}/Fork.app/Contents/Resources/git-instance/bin/git`);
      add(`${apps}/GitHub Desktop.app/Contents/Resources/app/git/bin/git`);
      add(`${apps}/Sourcetree.app/Contents/Resources/git_local/bin/git`);
    }
  } else if (os === "linux") {
    add("/usr/bin/git");
    add("/usr/local/bin/git");
    add("/bin/git");
    if (env.home) add(`${env.home}/.local/bin/git`);
  } else {
    for (const pf of [env.programFiles, env.programFilesX86]) {
      if (pf) add(`${pf}\\Git\\cmd\\git.exe`);
    }
    if (env.localAppData) add(`${env.localAppData}\\Programs\\Git\\cmd\\git.exe`);
    if (env.home) add(`${env.home}\\scoop\\shims\\git.exe`);
  }
  return out2;
}
var VERSION_TIMEOUT_MS = 8e3;
async function locateGit(exec, os, candidates) {
  let appleToolsKnown = null;
  for (const candidate of candidates) {
    if (os === "darwin" && candidate === APPLE_GIT_STUB) {
      if (appleToolsKnown === null) {
        const tools = await exec("/usr/bin/xcode-select", ["-p"], { timeoutMs: VERSION_TIMEOUT_MS });
        appleToolsKnown = tools.code === 0;
      }
      if (!appleToolsKnown) continue;
    }
    const res = await exec(candidate, ["--version"], { timeoutMs: VERSION_TIMEOUT_MS });
    if (res.code !== 0) continue;
    const m = /^git version (\S+)/.exec(res.stdout.trim());
    if (m) return { path: candidate, version: m[1] };
  }
  return null;
}

// src/desktop/accounts.ts
var SOURCE_LABEL = {
  gh: "GitHub CLI",
  gcm: "Git Credential Manager",
  keychain: "the macOS keychain"
};
function accountSourceLabel(s) {
  return SOURCE_LABEL[s];
}
function validAccountName(u) {
  return /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(u) && !looksLikeToken(u);
}
function looksLikeToken(u) {
  return /^(gh[pousr]_|github_pat_|glpat-)/.test(u) || /^[A-Za-z0-9_-]{30,}$/.test(u);
}
function parseHttpsRemote(url) {
  const m = /^https:\/\/(?:([^/@]*)@)?([^/:@]+)(:\d+)?(\/.*)?$/i.exec(url.trim());
  if (m === null) return null;
  const userinfo = m[1] ?? "";
  const user = userinfo.includes(":") ? userinfo.slice(0, userinfo.indexOf(":")) : userinfo;
  const secret = userinfo.includes(":") || user !== "" && looksLikeToken(user);
  const host = (m[2] ?? "").toLowerCase();
  return {
    host,
    user: secret ? "" : decodeURIComponent(user),
    userIsSecret: secret,
    clean: `https://${m[2] ?? ""}${m[3] ?? ""}${m[4] ?? ""}`
  };
}
function parseGhAuthStatus(text, host) {
  const out2 = [];
  const lines = text.split(/\r?\n/);
  const h = host.toLowerCase();
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i] ?? "";
    const m = /Logged in to (\S+) (?:account|as) ([A-Za-z0-9._-]+)/.exec(line);
    if (m === null || (m[1] ?? "").toLowerCase() !== h) continue;
    const user = m[2] ?? "";
    if (!validAccountName(user)) continue;
    let active = /Logged in to \S+ as /.test(line);
    for (let j = i + 1; j < lines.length && j <= i + 4; j++) {
      const next = lines[j] ?? "";
      if (/Logged in to /.test(next)) break;
      const a = /Active account:\s*(true|false)/.exec(next);
      if (a !== null) active = a[1] === "true";
    }
    out2.push({ user, source: "gh", active });
  }
  return out2;
}
function parseGcmGithubList(text) {
  return text.split(/\r?\n/).map((l) => l.trim()).filter((l) => validAccountName(l)).map((user) => ({ user, source: "gcm" }));
}
function parseKeychainAccount(text) {
  const m = /"acct"<blob>="([^"]*)"/.exec(text);
  const user = m?.[1] ?? "";
  return validAccountName(user) ? [{ user, source: "keychain" }] : [];
}
function mergeAccounts(lists) {
  const byUser = /* @__PURE__ */ new Map();
  for (const a of lists.flat()) {
    const seen = byUser.get(a.user.toLowerCase());
    if (seen === void 0) byUser.set(a.user.toLowerCase(), { ...a });
    else if (a.active === true) seen.active = true;
  }
  return [...byUser.values()];
}
function usernameKey(host) {
  return `credential.https://${host}.username`;
}
function repoOwner(cleanUrl) {
  const m = /^https:\/\/[^/]+\/([^/]+)\/[^/]+/i.exec(cleanUrl);
  const o = m?.[1] ?? "";
  return validAccountName(o) ? o : "";
}
function accountChoices(current, owner, found) {
  const out2 = [];
  const add = (u) => {
    if (u !== "" && validAccountName(u) && !out2.some((x) => x.toLowerCase() === u.toLowerCase())) out2.push(u);
  };
  add(current);
  add(owner);
  for (const a of found) add(a.user);
  return out2;
}

// src/desktop/desktopBridge.ts
function nodeParts() {
  const req = nodeRequire();
  const exec = nodeExec();
  if (req === null || exec === null) return null;
  try {
    return {
      exec,
      fs: req("fs"),
      path: req("path"),
      env: req("process").env
    };
  } catch {
    return null;
  }
}
function elapsed(seconds) {
  const s = Math.max(0, Math.floor(seconds));
  const two = (n2) => String(n2).padStart(2, "0");
  const days = Math.floor(s / 86400);
  const hours = Math.floor(s % 86400 / 3600);
  const rest = `${two(Math.floor(s % 3600 / 60))}:${two(s % 60)}`;
  return days > 0 ? `${days}-${two(hours)}:${rest}` : hours > 0 ? `${two(hours)}:${rest}` : rest;
}
var WINDOWS_GIT_PROCESS_QUERY = `Get-CimInstance Win32_Process -Filter "Name like 'git%'" | ForEach-Object { "$($_.ProcessId)\`t$($_.CreationDate.ToUniversalTime().ToString('o'))\`t$(([string]$_.CommandLine) -replace '\\s+',' ')" }`;
function parseGitProcesses(os, listing, now) {
  const found = [];
  for (const line of listing.split(/\r?\n/)) {
    if (os === "win32") {
      const [pid = "", started = "", command = ""] = line.split("	");
      const writing2 = /^\d+$/.test(pid) ? lockingGitCommand(command) : null;
      if (writing2 === null) continue;
      const since = Date.parse(started);
      found.push(`${pid} git ${writing2}${Number.isNaN(since) ? "" : ` ${elapsed((now.getTime() - since) / 1e3)}`}`);
      continue;
    }
    const m = /^\s*(\d+)\s+(\S+)\s+(.+)$/.exec(line);
    const writing = m ? lockingGitCommand(m[3] ?? "") : null;
    if (m && writing !== null) found.push(`${m[1]} git ${writing} ${m[2]}`);
  }
  return found;
}
function vaultOffset(path, repoDir, vaultDir) {
  const rel = path.relative(path.resolve(repoDir), path.resolve(vaultDir));
  if (rel === "" || rel === ".." || rel.startsWith(".." + path.sep) || path.isAbsolute(rel)) return "";
  return rel.split(path.sep).join("/");
}
function parseDesktopLayout(raw) {
  if (!raw) return { kind: "auto" };
  try {
    const v = JSON.parse(raw);
    if (v.kind === "vault") return { kind: "vault" };
    if (v.kind === "above" && Number.isInteger(v.levels) && v.levels >= 1 && v.levels <= 8) {
      return { kind: "above", levels: v.levels };
    }
    if (v.kind === "inside" && typeof v.folder === "string" && /^[^/\\.][^\\]*$/.test(v.folder) && !v.folder.split("/").includes("..")) {
      return { kind: "inside", folder: v.folder.replace(/\/+$/, "") };
    }
  } catch {
  }
  return { kind: "auto" };
}
function layoutBase(path, vaultDir, layout) {
  if (layout.kind === "above") {
    let d = path.resolve(vaultDir);
    for (let i = 0; i < layout.levels; i++) d = path.dirname(d);
    return d;
  }
  if (layout.kind === "inside") return path.resolve(vaultDir, ...layout.folder.split("/"));
  return path.resolve(vaultDir);
}
function missingStoreAdvice(os) {
  if (os === "darwin") return "This Mac's git cannot reach the keychain: install Apple's command line developer tools first.";
  if (os === "win32")
    return "This computer's git cannot reach Windows Credential Manager: install Git for Windows (git-scm.com), which brings it, then sign in again.";
  return "This computer's git cannot reach the desktop keyring: install the libsecret credential helper (on Fedora: sudo dnf install git-credential-libsecret; on Debian and Ubuntu: sudo apt install git libsecret-1-0 and build it as git's documentation says), then sign in again.";
}
function helperPlan(os, execDir, localAppData) {
  const own = (name, bare, exe = "") => execDir === "" ? [] : [{ file: `${execDir}/git-credential-${name}${exe}`, bare }];
  if (os === "darwin") return [...own("osxkeychain", "osxkeychain"), ...MAC_KEYCHAIN_HELPERS.map((file) => ({ file }))];
  if (os === "win32") {
    const bin = execDir.replace(/\/libexec\/git-core$/i, "/bin");
    return [
      ...own("manager", "manager", ".exe"),
      ...execDir === "" ? [] : [{ file: `${bin}/git-credential-manager.exe`, bare: "manager" }],
      { file: "C:/Program Files/Git/mingw64/bin/git-credential-manager.exe" },
      ...localAppData === "" ? [] : [{ file: `${localAppData.replace(/\\/g, "/")}/Programs/Git Credential Manager/git-credential-manager.exe` }],
      { file: "C:/Program Files (x86)/Git Credential Manager/git-credential-manager.exe" },
      ...own("wincred", "wincred", ".exe")
    ];
  }
  return [
    ...own("libsecret", "libsecret"),
    { file: "/usr/libexec/git-core/git-credential-libsecret" },
    { file: "/usr/share/doc/git/contrib/credential/libsecret/git-credential-libsecret" }
  ];
}
var MAC_KEYCHAIN_HELPERS = [
  "/Library/Developer/CommandLineTools/usr/libexec/git-core/git-credential-osxkeychain",
  "/Applications/Xcode.app/Contents/Developer/usr/libexec/git-core/git-credential-osxkeychain",
  "/opt/homebrew/opt/git/libexec/git-core/git-credential-osxkeychain",
  "/usr/local/opt/git/libexec/git-core/git-credential-osxkeychain"
];
var DesktopBridge = class {
  constructor(os, vaultDir, gitOverride, node = nodeParts(), runtimeInVault = "", layout = () => ({ kind: "auto" })) {
    this.os = os;
    this.vaultDir = vaultDir;
    this.gitOverride = gitOverride;
    this.node = node;
    this.runtimeInVault = runtimeInVault;
    this.layout = layout;
    this.facts = null;
    this.finding = null;
    this.probing = null;
    /** The login sources found on this computer by the last probe, kept for the failure window. */
    this.lastCandidates = [];
    this.runtimeExcluded = false;
    this.keychainHelperFound = void 0;
  }
  /** False where no process can be started at all (no Node in this app). */
  get available() {
    return this.node !== null;
  }
  /** The operating system, for the words and commands that differ by it. */
  get platform() {
    return this.os;
  }
  /**
   * Forget the login found (or not found) for this repository, so the next
   * network command asks the computer again. Used after the remote refused:
   * the user may have saved a login since.
   */
  forgetLogin() {
    if (this.facts !== null) {
      this.facts.login = null;
      this.facts.loginTried = null;
    }
    this.probing = null;
  }
  forget() {
    this.keychainHelperFound = void 0;
    this.facts = null;
    this.finding = null;
    this.probing = null;
    this.runtimeExcluded = false;
  }
  /** What has been found so far, without looking for anything. */
  known() {
    return this.facts;
  }
  async discover() {
    if (this.facts !== null) return this.facts;
    this.finding ??= this.find();
    try {
      this.facts = await this.finding;
    } finally {
      this.finding = null;
    }
    return this.facts;
  }
  env() {
    const env = this.node?.env ?? {};
    return {
      // Windows spells it `Path`, and Node keeps the spelling it was given.
      path: env["PATH"] ?? env["Path"],
      home: env["HOME"] ?? env["USERPROFILE"],
      localAppData: env["LOCALAPPDATA"],
      programFiles: env["ProgramFiles"] ?? env["PROGRAMFILES"],
      programFilesX86: env["ProgramFiles(x86)"]
    };
  }
  async find() {
    const none = {
      git: null,
      repoDir: "",
      vaultInRepo: "",
      repoProblem: "",
      loginTried: null,
      login: null
    };
    const node = this.node;
    if (node === null) return none;
    const git2 = await locateGit(node.exec, this.os, gitCandidates(this.os, this.env(), this.gitOverride()));
    if (git2 === null) return none;
    const layout = this.layout();
    if (layout.kind !== "auto") return this.findAt(git2, layout);
    const top = await node.exec(git2.path, ["rev-parse", "--show-toplevel"], { cwd: this.vaultDir });
    if (top.code !== 0) {
      const said = redact(stripTrailingNewlines(top.stderr));
      return { ...none, git: git2, repoProblem: /dubious ownership/i.test(said) ? said : "" };
    }
    const repoDir = node.path.resolve(stripTrailingNewlines(top.stdout));
    return {
      git: git2,
      repoDir,
      vaultInRepo: vaultOffset(node.path, repoDir, this.vaultDir),
      repoProblem: "",
      loginTried: null,
      login: null
    };
  }
  /**
   * Stop discovery at the chosen root so an enclosing repository cannot take
   * over a new vault.
   */
  async findAt(git2, layout) {
    const node = this.node;
    const base = layoutBase(node.path, this.vaultDir, layout);
    const repoInVault = layout.kind === "inside" ? layout.folder : "";
    const none = {
      git: git2,
      repoDir: "",
      vaultInRepo: "",
      repoInVault,
      targetDir: base,
      repoProblem: "",
      loginTried: null,
      login: null
    };
    let exists = false;
    try {
      exists = (await node.fs.promises.stat(base)).isDirectory();
    } catch {
      exists = false;
    }
    if (!exists) return none;
    const top = await node.exec(git2.path, ["rev-parse", "--show-toplevel"], {
      cwd: base,
      env: { GIT_CEILING_DIRECTORIES: node.path.dirname(base) }
    });
    if (top.code !== 0) {
      const said = redact(stripTrailingNewlines(top.stderr));
      return { ...none, repoProblem: /dubious ownership/i.test(said) ? said : "" };
    }
    const repoDir = node.path.resolve(stripTrailingNewlines(top.stdout));
    if (repoDir !== node.path.resolve(base)) return none;
    return {
      ...none,
      repoDir,
      vaultInRepo: layout.kind === "above" ? vaultOffset(node.path, repoDir, this.vaultDir) : ""
    };
  }
  /** The login for a network command: asked once, then remembered, including "none". */
  async login() {
    const facts = await this.discover();
    const node = this.node;
    if (facts.loginTried !== null) return facts.login;
    if (node === null || facts.git === null || facts.repoDir === "") return null;
    const gitPath = facts.git.path;
    this.probing ??= (async () => {
      const exists = async (p) => {
        try {
          return (await node.fs.promises.stat(p)).isFile();
        } catch {
          return false;
        }
      };
      const candidates = await this.withKeychainHelper(await loginCandidates(this.os, exists, this.env().home ?? ""));
      this.lastCandidates = candidates;
      const outcome = await probeLogin(node.exec, gitPath, facts.repoDir, candidates);
      facts.loginTried = outcome.tried;
      facts.login = outcome.source;
      return outcome.source;
    })();
    try {
      return await this.probing;
    } finally {
      this.probing = null;
    }
  }
  /** Use the available system credential helper or omit the store from the candidates. */
  async withKeychainHelper(list) {
    const storeId = this.os === "darwin" ? "osxkeychain" : this.os === "win32" ? "manager" : "libsecret";
    const helper = await this.keychainHelper();
    return list.flatMap((c) => c.id !== storeId ? [c] : helper === null ? [] : [{ ...c, helper }]);
  }
  /** The login sources on this computer, looked for once (the probe fills the same list). */
  async loginSources() {
    const node = this.node;
    if (this.lastCandidates.length > 0 || node === null) return this.lastCandidates;
    const exists = async (p) => {
      try {
        return (await node.fs.promises.stat(p)).isFile();
      } catch {
        return false;
      }
    };
    this.lastCandidates = await this.withKeychainHelper(await loginCandidates(this.os, exists, this.env().home ?? ""));
    return this.lastCandidates;
  }
  /** git in this repository, with no prompt and no network. */
  async gitHere(args) {
    const facts = await this.discover();
    if (this.node === null || facts.git === null || facts.repoDir === "") return { code: -1, stdout: "" };
    const r = await this.node.exec(facts.git.path, args, { cwd: facts.repoDir, env: silentEnv(true), timeoutMs: 15e3 });
    return { code: r.code, stdout: r.stdout.trim() };
  }
  /**
   * The account this repository's https remote uses: its host, the name
   * git will hand to the login store, and the address without any user part.
   * Null for a remote that is not https (ssh picks the account by key).
   */
  async remoteAccount() {
    const url = await this.gitHere(["remote", "get-url", "origin"]);
    const parsed = url.code === 0 ? parseHttpsRemote(url.stdout) : null;
    if (parsed === null) return null;
    const configured = await this.gitHere(["config", "--local", "--get", usernameKey(parsed.host)]);
    const fromConfig = configured.code === 0 && validAccountName(configured.stdout) ? configured.stdout : "";
    return {
      host: parsed.host,
      // git prefers the address's own name to the configured one.
      user: parsed.user !== "" ? parsed.user : fromConfig,
      userInUrl: parsed.user !== "",
      userIsSecret: parsed.userIsSecret,
      owner: repoOwner(parsed.clean)
    };
  }
  /**
   * The accounts this computer is signed in with for a host, by name only.
   * Nothing here asks for or prints a password or a token.
   */
  async accounts(host) {
    const node = this.node;
    const facts = await this.discover();
    if (node === null) return [];
    const sources = await this.loginSources();
    const lists = [];
    const quiet = { env: { ...silentEnv(true), GH_PROMPT_DISABLED: "1", NO_COLOR: "1" }, timeoutMs: 15e3 };
    const gh = sources.find((c) => c.id === "gh")?.program;
    if (gh !== void 0) {
      const r = await node.exec(gh, ["auth", "status", "--hostname", host], quiet);
      lists.push(parseGhAuthStatus(`${r.stdout}
${r.stderr}`, host));
    }
    if (host === "github.com" && facts.git !== null && sources.some((c) => c.id === "manager")) {
      const gcm = sources.find((c) => c.id === "manager")?.program;
      const r = gcm !== void 0 ? await node.exec(gcm, ["github", "list"], quiet) : await node.exec(facts.git.path, ["credential-manager", "github", "list"], quiet);
      if (r.code === 0) lists.push(parseGcmGithubList(r.stdout));
    }
    if (this.os === "darwin") {
      const r = await node.exec("/usr/bin/security", ["find-internet-password", "-s", host], quiet);
      if (r.code === 0) lists.push(parseKeychainAccount(r.stdout));
    }
    return mergeAccounts(lists);
  }
  /**
   * Make this repository use the named account: the name goes into the
   * repository's own configuration, and a name in the remote's address,
   * which git would prefer, is taken out. Returns what to put back.
   */
  async setAccount(host, user) {
    if (!validAccountName(user)) return { ok: false, undo: async () => {
    } };
    const key = usernameKey(host);
    const prevUrl = await this.gitHere(["remote", "get-url", "origin"]);
    const prevName = await this.gitHere(["config", "--local", "--get", key]);
    const parsed = prevUrl.code === 0 ? parseHttpsRemote(prevUrl.stdout) : null;
    if (parsed === null) return { ok: false, undo: async () => {
    } };
    let ok = (await this.gitHere(["config", "--local", key, user])).code === 0;
    if (ok && parsed.clean !== prevUrl.stdout) {
      ok = (await this.gitHere(["remote", "set-url", "origin", parsed.clean])).code === 0;
    }
    this.forgetLogin();
    const undo = async () => {
      if (prevName.code === 0 && prevName.stdout !== "") await this.gitHere(["config", "--local", key, prevName.stdout]);
      else await this.gitHere(["config", "--local", "--unset", key]);
      if (!parsed.userIsSecret && parsed.clean !== prevUrl.stdout) {
        await this.gitHere(["remote", "set-url", "origin", prevUrl.stdout]);
      }
      this.forgetLogin();
    };
    return { ok, undo };
  }
  /** Make GitHub CLI hand out this account's login: it changes gh's active account for the whole computer. */
  async ghSwitch(host, user) {
    const gh = (await this.loginSources()).find((c) => c.id === "gh")?.program;
    if (gh === void 0 || this.node === null || !validAccountName(user)) return false;
    const r = await this.node.exec(gh, ["auth", "switch", "--hostname", host, "--user", user], {
      env: { ...silentEnv(true), GH_PROMPT_DISABLED: "1" },
      timeoutMs: 15e3
    });
    return r.code === 0;
  }
  /**
   * Return a helper name Git can resolve, a shell-quoted path if needed, or null if no
   * system credential helper is available.
   */
  async keychainHelper() {
    if (this.keychainHelperFound !== void 0) return this.keychainHelperFound;
    const node = this.node;
    const facts = await this.discover();
    if (node === null || facts.git === null) return null;
    const isFile = async (p) => {
      try {
        return (await node.fs.promises.stat(p)).isFile();
      } catch {
        return false;
      }
    };
    const exec = await node.exec(facts.git.path, ["--exec-path"], { timeoutMs: 1e4 });
    const execDir = exec.code === 0 ? exec.stdout.trim().replace(/\\/g, "/") : "";
    const asPath = (p) => {
      const f = p.replace(/\\/g, "/");
      return /\s/.test(f) ? `"${f}"` : f;
    };
    const plan = helperPlan(this.os, execDir, this.env().localAppData ?? "");
    let found = null;
    for (const step of plan) {
      if (await isFile(step.file)) {
        found = step.bare ?? asPath(step.file);
        break;
      }
    }
    this.keychainHelperFound = found;
    return found;
  }
  /** Opens Apple's installer for the command line developer tools (its own window; nothing is installed without the user). */
  async installAppleTools() {
    if (this.os !== "darwin" || this.node === null) return false;
    const r = await this.node.exec("/usr/bin/xcode-select", ["--install"], { timeoutMs: 2e4 });
    this.keychainHelperFound = void 0;
    return r.code === 0 || /already installed/i.test(r.stderr);
  }
  /** The system's login store git writes to and reads from on this operating system. */
  get loginStore() {
    if (this.os === "darwin") return { helper: "osxkeychain", label: "the macOS keychain" };
    if (this.os === "win32") return { helper: "manager", label: "Windows Credential Manager" };
    return { helper: "libsecret", label: "the desktop keyring" };
  }
  /**
   * Pass the token to Git on stdin. If the remote rejects it, remove the new entry and
   * restore the previous account.
   */
  async saveLogin(host, user, token) {
    const node = this.node;
    const facts = await this.discover();
    const store = { ...this.loginStore };
    const helper = await this.keychainHelper();
    if (helper === null) return { ok: false, error: missingStoreAdvice(this.os), store: store.label };
    store.helper = helper;
    if (node === null || facts.git === null || facts.repoDir === "") {
      return { ok: false, error: "No git or repository was found on this computer.", store: store.label };
    }
    if (!validAccountName(user) || token === "" || /[\r\n]/.test(token) || !/^[a-z0-9.-]+$/i.test(host)) {
      return { ok: false, error: "The account name or the token is not valid.", store: store.label };
    }
    const input = `protocol=https
host=${host}
username=${user}
password=${token}

`;
    const credential = (verb) => node.exec(facts.git.path, ["-c", "credential.helper=", "-c", `credential.helper=${store.helper}`, "credential", verb], {
      cwd: facts.repoDir,
      env: silentEnv(true),
      stdin: input,
      timeoutMs: 3e4
    });
    const saved = await credential("approve");
    if (saved.code !== 0) {
      return { ok: false, error: `${store.label} did not take the login: ${saved.stderr.trim()}`, store: store.label };
    }
    const set = await this.setAccount(host, user);
    if (!set.ok) {
      await set.undo();
      return { ok: false, error: "git could not write the account into this repository's settings.", store: store.label };
    }
    if (await this.checkLogin() !== null) return { ok: true, error: "", store: store.label };
    await credential("reject");
    await set.undo();
    return { ok: false, error: `${host} did not accept this login for ${user}.`, store: store.label };
  }
  /** Ask the computer again for a login that works with the remote: the label of the one found, or null. */
  async checkLogin() {
    this.forgetLogin();
    return (await this.login())?.label ?? null;
  }
  /**
   * When this repository sits inside another one, tell the outer one to
   * leave it alone. The outer is looked for from the folder above this
   * repository; most vaults have none, and then this costs one failed git.
   */
  async excludeFromOuter(deps, facts) {
    const node = this.node;
    if (node === null || facts.git === null) return;
    const parent = node.path.dirname(facts.repoDir);
    if (parent === facts.repoDir) return;
    const top = await node.exec(facts.git.path, ["rev-parse", "--show-toplevel"], { cwd: parent });
    if (top.code !== 0) return;
    const outer = node.path.resolve(stripTrailingNewlines(top.stdout));
    const rel = vaultOffset(node.path, outer, facts.repoDir);
    if (rel === "") return;
    const configDir = this.runtimeInVault.split("/")[0] ?? "";
    const configRel = configDir === "" ? "" : vaultOffset(node.path, outer, node.path.resolve(this.vaultDir, configDir));
    await excludeFromOuterRepo(deps, outer, rel, configRel);
  }
  async run(req) {
    const facts = await this.discover();
    const node = this.node;
    if (node === null || facts.git === null) {
      return {
        protocolVersion: req.protocolVersion,
        id: req.id,
        action: req.action,
        ok: false,
        exitCode: 1,
        data: {},
        error: {
          code: "GIT_MISSING",
          message: this.os === "win32" ? "No git was found on this computer. Install Git for Windows, or set the path to git.exe in this plugin's settings." : this.os === "linux" ? "No git was found on this computer. Install git with the system's package manager, or set the path to it in this plugin's settings." : "No git was found on this computer. Install git (on a Mac: the Xcode command line tools, or Homebrew), or set the path to it in this plugin's settings."
        }
      };
    }
    const deps = {
      exec: node.exec,
      gitPath: facts.git.path,
      repoDir: facts.repoDir,
      vaultInRepo: facts.vaultInRepo,
      repoInVault: facts.repoInVault ?? "",
      targetDir: facts.targetDir ?? "",
      runtimeInRepo: (
        // A repository inside the vault does not hold the plugin's folder.
        this.runtimeInVault === "" || (facts.repoInVault ?? "") !== "" ? "" : facts.vaultInRepo === "" ? this.runtimeInVault : `${facts.vaultInRepo}/${this.runtimeInVault}`
      ),
      vaultDir: this.vaultDir,
      runtimeDir: this.runtimeInVault === "" ? "" : node.path.resolve(this.vaultDir, this.runtimeInVault),
      rename: async (from, to) => {
        try {
          await node.fs.promises.rename(from, to);
          return true;
        } catch {
          return false;
        }
      },
      removeTree: async (p) => {
        try {
          await node.fs.promises.rm(p, { force: true, recursive: true });
        } catch {
        }
      },
      pruneEmptyFolders: async (top) => {
        const prune = async (dir) => {
          let names;
          try {
            names = await node.fs.promises.readdir(dir);
          } catch {
            return;
          }
          for (const name of names) {
            const child = node.path.resolve(dir, name);
            try {
              if ((await node.fs.promises.stat(child)).isDirectory()) await prune(child);
            } catch {
            }
          }
          try {
            await node.fs.promises.rmdir(dir);
          } catch {
          }
        };
        await prune(top);
      },
      listFiles: async (dir) => {
        const found = [];
        try {
          for (const name of await node.fs.promises.readdir(dir)) {
            const st = await node.fs.promises.stat(node.path.resolve(dir, name));
            if (st.isFile()) found.push({ name, size: st.size, mtimeMs: st.mtimeMs });
          }
        } catch {
        }
        return found;
      },
      gitProcesses: async () => {
        const listed = this.os === "win32" ? await node.exec("powershell.exe", ["-NoProfile", "-NonInteractive", "-Command", WINDOWS_GIT_PROCESS_QUERY], {
          timeoutMs: 2e4
        }) : await node.exec("ps", ["-axo", "pid=,etime=,command="], { timeoutMs: 15e3 });
        return listed.code === 0 ? parseGitProcesses(this.os, listed.stdout, /* @__PURE__ */ new Date()) : [];
      },
      repoProblem: facts.repoProblem,
      login: () => this.login(),
      loginKnown: () => facts.loginTried === null ? null : facts.login !== null,
      readText: async (p) => {
        try {
          return await node.fs.promises.readFile(p, "utf8");
        } catch {
          return null;
        }
      },
      kindOf: async (p) => {
        try {
          const st = await node.fs.promises.stat(p);
          return st.isDirectory() ? "dir" : st.isFile() ? "file" : "none";
        } catch {
          return "none";
        }
      },
      removeFile: async (p) => {
        try {
          await node.fs.promises.rm(p, { force: true });
        } catch {
        }
      },
      writeText: async (p, content) => {
        try {
          await node.fs.promises.mkdir(node.path.dirname(p), { recursive: true });
          await node.fs.promises.writeFile(p, content, "utf8");
          return true;
        } catch {
          return false;
        }
      },
      resolve: (base, p) => node.path.resolve(base, p),
      now: () => /* @__PURE__ */ new Date()
    };
    if ((req.action === "init-repo" || req.action === "clone-into-vault") && facts.repoDir === "" && (facts.targetDir ?? "") !== "") {
      try {
        await node.fs.promises.mkdir(facts.targetDir, { recursive: true });
      } catch {
      }
    }
    if (!this.runtimeExcluded && facts.repoDir !== "") {
      this.runtimeExcluded = true;
      await excludeRuntimeDir(deps);
      await this.excludeFromOuter(deps, facts);
    }
    const result = await runDirect(req, deps);
    if (req.action === "init-repo" || req.action === "clone-into-vault") this.forget();
    return result;
  }
};

// src/ui/accountModal.ts
var import_obsidian5 = require("obsidian");
var AccountModal = class extends import_obsidian5.Modal {
  constructor(app, opts) {
    super(app);
    this.opts = opts;
  }
  onOpen() {
    this.modalEl.addClass("ngb-modal");
    this.titleEl.setText(`Account for ${this.opts.host}`);
    const c = this.contentEl;
    c.createEl("p", {
      text: this.opts.current !== "" ? `This repository uses ${this.opts.current}.` : "This repository names no account: git takes whatever login the computer finds first."
    });
    if (this.opts.accounts.length === 0) {
      c.createEl("p", {
        text: "No account for this host was found on this computer. Type the name to sign in as below."
      });
    }
    for (const a of this.opts.accounts) {
      const where = accountSourceLabel(a.source) + (a.active === true ? ", active" : "");
      new import_obsidian5.Setting(c).setName(a.user).setDesc(`Signed in through ${where}`).addButton((b) => {
        b.setButtonText(a.user.toLowerCase() === this.opts.current.toLowerCase() ? "In use" : "Use").setDisabled(a.user.toLowerCase() === this.opts.current.toLowerCase()).onClick(() => {
          this.close();
          this.opts.onPick(a.user, a);
        });
        if (a.user.toLowerCase() !== this.opts.current.toLowerCase()) b.setCta();
      });
    }
    let typed = "";
    const other = new import_obsidian5.Setting(c).setName("Another account").setDesc("Its user name on the host. If the computer has no login for it, the next window gives the sign-in command.");
    other.addText((t) => t.setPlaceholder("user name").onChange((v) => typed = v.trim()));
    other.addButton(
      (b) => b.setButtonText("Use").onClick(() => {
        if (!validAccountName(typed)) {
          other.setDesc("That is not a user name: letters, digits, '.', '_' and '-' only, and never a token.");
          return;
        }
        this.close();
        this.opts.onPick(
          typed,
          this.opts.accounts.find((a) => a.user.toLowerCase() === typed.toLowerCase())
        );
      })
    );
  }
  onClose() {
    this.contentEl.empty();
  }
};

// src/ui/signInModal.ts
var import_obsidian6 = require("obsidian");
var SignInModal = class extends import_obsidian6.Modal {
  constructor(app, opts) {
    super(app);
    this.opts = opts;
    this.status = null;
    this.busy = false;
    this.account = opts.choices[0] ?? "";
  }
  onOpen() {
    this.modalEl.addClass("ngb-modal");
    this.titleEl.setText(`Sign in to ${this.opts.host}`);
    const c = this.contentEl;
    const OTHER = "\0other";
    let typed = "";
    const accountSetting = new import_obsidian6.Setting(c).setName("Account").setDesc("The repository uses this account from now on.");
    const otherSetting = new import_obsidian6.Setting(c).setName("Account name").setDesc("Its user name on the host.");
    otherSetting.addText(
      (t) => t.setPlaceholder("user name").onChange((v) => {
        typed = v.trim();
        this.account = typed;
      })
    );
    accountSetting.addDropdown((d) => {
      for (const u of this.opts.choices) d.addOption(u, u);
      d.addOption(OTHER, "Another account\u2026");
      d.setValue(this.opts.choices.length > 0 ? this.opts.choices[0] : OTHER);
      const show = (v) => {
        otherSetting.settingEl.toggle(v === OTHER);
        this.account = v === OTHER ? typed : v;
      };
      show(d.getValue());
      d.onChange(show);
    });
    c.createEl("h4", { text: "Through the browser" });
    const oauth = new import_obsidian6.Setting(c);
    if (this.opts.oauthLabel !== "") {
      oauth.setName(`Sign in with ${this.opts.oauthLabel}`).setDesc(`The ${this.opts.oauthLabel} page opens in the browser: sign in as the chosen account there and allow access.`).addButton(
        (b) => b.setButtonText(`Sign in with ${this.opts.oauthLabel}`).setCta().onClick(() => void this.run(() => this.opts.onOAuth(this.account), "Waiting for the browser\u2026"))
      );
    } else {
      oauth.setName("Not available here").setDesc(this.opts.oauthNote ?? "This host has no browser sign-in in the plugin. Use an access token below.");
    }
    c.createEl("h4", { text: "With an access token" });
    let token = "";
    const tokenSetting = new import_obsidian6.Setting(c).setName("Token").setDesc(`A ${this.opts.tokenName}.`);
    tokenSetting.addText((t) => {
      t.inputEl.type = "password";
      t.inputEl.autocomplete = "off";
      t.setPlaceholder("paste the token").onChange((v) => token = v.trim());
    });
    const actions = new import_obsidian6.Setting(c);
    if (this.opts.tokenPage !== "") {
      actions.addButton((b) => b.setButtonText("Create a token\u2026").onClick(() => this.opts.openUrl(this.opts.tokenPage)));
    }
    actions.addButton(
      (b) => b.setButtonText("Save the token").onClick(() => {
        if (token === "") return this.say("Paste the token first.");
        void this.run(() => this.opts.onToken(this.account, token), "Checking the token\u2026");
      })
    );
    c.createEl("p", {
      cls: "setting-item-description",
      text: `The login is kept in ${this.opts.storeLabel}, and git takes it from there.`
    });
    this.status = c.createEl("p");
  }
  say(text) {
    this.status?.setText(text);
  }
  async run(action, waiting) {
    if (this.busy) return;
    if (!validAccountName(this.account)) return this.say("Choose the account, or type its user name.");
    this.busy = true;
    this.say(waiting);
    try {
      const error = await action();
      if (error === "") this.close();
      else this.say(error);
    } finally {
      this.busy = false;
    }
  }
  onClose() {
    this.contentEl.empty();
  }
};

// src/desktop/oauth.ts
var GITHUB_OAUTH_SECRET = true ? "" : "";
var OAUTH_APPS = {
  // OAuth callback http://127.0.0.1/callback.
  github: { clientId: "Ov23liiTUTbO5p1Mpb1G", clientSecret: GITHUB_OAUTH_SECRET },
  // Public PKCE client with write_repository and read_user scopes. Register
  // http://127.0.0.1:47813/callback as a redirect URI (see loopbackPortFor).
  gitlab: { clientId: "30802373ae91319a2c05a134c8987ef41770c28a6e37eff9cd6688c321b96e8d", clientSecret: "" }
};
function oauthProviderFor(host, apps = OAUTH_APPS) {
  const h = host.toLowerCase();
  if (h === "github.com") {
    return {
      id: "github",
      host: h,
      label: "GitHub",
      authorizeUrl: "https://github.com/login/oauth/authorize",
      tokenUrl: "https://github.com/login/oauth/access_token",
      userUrl: "https://api.github.com/user",
      scope: "repo",
      app: apps.github
    };
  }
  if (h === "gitlab.com") {
    return {
      id: "gitlab",
      host: h,
      label: "GitLab",
      authorizeUrl: "https://gitlab.com/oauth/authorize",
      tokenUrl: "https://gitlab.com/oauth/token",
      userUrl: "https://gitlab.com/api/v4/user",
      scope: "write_repository read_user",
      app: apps.gitlab
    };
  }
  return null;
}
function oauthReady(p) {
  return p !== null && p.app.clientId !== "" && (p.id !== "github" || p.app.clientSecret !== "");
}
function loopbackPortFor(p) {
  return p.id === "gitlab" ? 47813 : 0;
}
function tokenPageFor(host) {
  const h = host.toLowerCase();
  if (h === "github.com") return "https://github.com/settings/tokens/new?scopes=repo&description=Obsidian%20Native%20Git%20Bridge";
  if (h === "gitlab.com")
    return "https://gitlab.com/-/user_settings/personal_access_tokens?name=Obsidian%20Native%20Git%20Bridge&scopes=read_repository,write_repository";
  if (h === "bitbucket.org") return "https://bitbucket.org/account/settings/app-passwords/new";
  return "";
}
function tokenNameFor(host) {
  const h = host.toLowerCase();
  if (h === "github.com") return "personal access token (classic, repo scope)";
  if (h === "gitlab.com") return "personal access token (read_repository and write_repository)";
  if (h === "bitbucket.org") return "app password";
  return "access token or password";
}
function base64url(bytes) {
  let s = "";
  for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
function randomToken(bytes = 32) {
  const a = new Uint8Array(bytes);
  window.crypto.getRandomValues(a);
  return base64url(a);
}
async function pkcePair() {
  const verifier = randomToken(32);
  const digest = await window.crypto.subtle.digest("SHA-256", new TextEncoder().encode(verifier));
  return { verifier, challenge: base64url(new Uint8Array(digest)) };
}
function authorizeUrl(p, redirectUri, state, challenge, loginHint = "") {
  const q = new URLSearchParams({
    client_id: p.app.clientId,
    redirect_uri: redirectUri,
    response_type: "code",
    scope: p.scope,
    state,
    code_challenge: challenge,
    code_challenge_method: "S256"
  });
  if (loginHint !== "" && p.id === "github") q.set("login", loginHint);
  return `${p.authorizeUrl}?${q.toString()}`;
}
function parseCallback(pathAndQuery, state) {
  const q = new URL(pathAndQuery, "http://127.0.0.1").searchParams;
  if (q.get("state") !== state) return { error: "state_mismatch" };
  const err = q.get("error");
  if (err !== null) return { error: err };
  const code = q.get("code");
  return code !== null && code !== "" ? { code } : { error: "no_code" };
}
async function exchangeCode(p, http, code, redirectUri, verifier) {
  const form = new URLSearchParams({
    client_id: p.app.clientId,
    code,
    redirect_uri: redirectUri,
    code_verifier: verifier,
    grant_type: "authorization_code"
  });
  if (p.app.clientSecret !== "") form.set("client_secret", p.app.clientSecret);
  const r = await http({
    url: p.tokenUrl,
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/x-www-form-urlencoded" },
    body: form.toString()
  });
  let data = {};
  try {
    data = JSON.parse(r.text);
  } catch {
  }
  if (typeof data.access_token === "string" && data.access_token !== "") return data.access_token;
  throw new Error(data.error_description ?? data.error ?? `the host answered HTTP ${r.status}`);
}
async function fetchLogin(p, http, token) {
  const r = await http({
    url: p.userUrl,
    method: "GET",
    headers: { Authorization: `Bearer ${token}`, Accept: "application/json", "User-Agent": "Native-Git-Bridge" }
  });
  try {
    const u = JSON.parse(r.text);
    return (p.id === "github" ? u.login : u.username) ?? "";
  } catch {
    return "";
  }
}
function callbackPage(ok) {
  const msg = ok ? "Signed in. You can close this tab and return to Obsidian." : "The sign-in did not finish. Return to Obsidian for details.";
  return `<!doctype html><meta charset="utf-8"><title>Native Git Bridge</title><body style="font-family:system-ui;margin:4em;text-align:center"><h2>${msg}</h2></body>`;
}

// src/desktop/loopback.ts
async function openLoopback(state, timeoutMs = 10 * 60 * 1e3, httpModule = nodeRequire()?.("http"), port = 0) {
  const http = httpModule;
  if (http === void 0) return null;
  let finish = () => void 0;
  const result = new Promise((resolve) => finish = resolve);
  const server = http.createServer((req, res) => {
    const url = req.url ?? "/";
    if (!url.startsWith("/callback")) {
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("Not found");
      return;
    }
    const r = parseCallback(url, state);
    res.writeHead(200, { "Content-Type": "text/html; charset=utf-8" });
    res.end(callbackPage("code" in r));
    if ("error" in r && r.error === "state_mismatch") return;
    finish(r);
  });
  const bound = await new Promise((resolve) => {
    server.on("error", () => resolve(null));
    server.listen(port, "127.0.0.1", () => {
      const a = server.address();
      resolve(typeof a === "object" && a !== null ? a.port : null);
    });
  });
  if (bound === null) return null;
  const timer = window.setTimeout(() => finish({ error: "timeout" }), timeoutMs);
  const close = () => {
    window.clearTimeout(timer);
    try {
      server.close();
    } catch {
    }
  };
  void result.then(close);
  return { redirectUri: `http://127.0.0.1:${bound}/callback`, result, close };
}

// src/git/untrackedTargets.ts
function untrackedTargets(untracked, scope) {
  if (scope === null || scope === "" || scope === ".") return [...untracked];
  const bare = scope.endsWith("/") ? scope.slice(0, -1) : scope;
  if (bare === "") return [...untracked];
  const under = `${bare}/`;
  const at = untracked.filter((u) => u === bare || u === under || u.startsWith(under));
  if (at.length > 0) return at;
  if (untracked.some((u) => u.endsWith("/") && bare.startsWith(u))) return [bare];
  return [];
}

// src/ops/autoSyncGate.ts
function localWorkPending(e) {
  if (e.editsSinceSync) return true;
  if (e.status === null) return true;
  const s = e.status;
  return s.ahead > 0 || s.staged > 0 || s.unstaged > 0 || s.untracked > 0 || s.conflicted > 0;
}

// src/ops/remotePermissions.ts
function planSync(allowed) {
  if (allowed.pull && allowed.commit && allowed.push) return { kind: "sync" };
  const steps = [];
  if (allowed.pull) steps.push("pull");
  if (allowed.commit) steps.push("commit");
  if (allowed.push) steps.push("push");
  return steps.length === 0 ? { kind: "none" } : { kind: "steps", steps };
}
function allowedForAutomatic(allowed, pushDenied) {
  if (!pushDenied) return allowed;
  return { pull: allowed.pull, commit: false, push: false };
}
function singleRequestFor(allowed) {
  const plan = planSync(allowed);
  if (plan.kind === "sync") return "sync";
  if (plan.kind === "none") return null;
  if (allowed.commit) return "commit";
  if (allowed.pull) return "pull";
  return null;
}
function looksLikePushDenied(stderr, stdout) {
  const s = `${stderr ?? ""}
${stdout ?? ""}`;
  return (
    // GitHub, over https and over ssh.
    /Permission to \S+ denied to /i.test(s) || /The requested URL returned error: 403/i.test(s) || /marked as read[- ]only/i.test(s) || /repository was archived so it is read-only/i.test(s) || // GitLab and Gitea.
    /You are not allowed to push code/i.test(s) || /not allowed to (push|upload) /i.test(s) || // Branch protection on any of them.
    /protected branch hook declined/i.test(s) || /GH006: Protected branch update failed/i.test(s) || /remote: (error: )?(access denied|forbidden|write access to repository not granted)/i.test(s) || // A server that does not take pushes at all (git's own daemon without
    // receive-pack, a read-only mirror).
    /remote error: (access denied|service not enabled)/i.test(s) || /does not appear to be a git repository[\s\S]*receive-pack/i.test(s) || /unable to create temporary object directory|insufficient permission for adding an object/i.test(s)
  );
}
function pushRefusedForSize(stderr, stdout) {
  const s = `${stderr ?? ""}
${stdout ?? ""}`;
  if (/GH001: Large files detected/i.test(s) || /exceeds GitHub's file size limit/i.test(s) || /this exceeds .{0,40}file size limit/i.test(s) || /pack exceeds maximum allowed size/i.test(s) || /(file|object|push|pack) .{0,60}(is )?(too large|larger than the maximum)/i.test(s) || /The requested URL returned error: 413/i.test(s) || /RPC failed; HTTP 413/i.test(s)) {
    return "certain";
  }
  if (/stopped: nothing arrived from the remote/i.test(s)) return null;
  if (/RPC failed; HTTP 5\d\d/i.test(s) || /RPC failed; curl \d+/i.test(s) || /send-pack: unexpected disconnect while reading sideband packet/i.test(s) || /the remote end hung up unexpectedly/i.test(s) && /Writing objects|send-pack|pack-objects/i.test(s)) {
    return "likely";
  }
  return null;
}

// src/ops/OperationLock.ts
var OperationLock = class {
  constructor(onChange) {
    this.onChange = onChange;
    this.current = null;
  }
  get active() {
    return this.current;
  }
  tryAcquire(id, action, now = Date.now()) {
    if (this.current !== null) return false;
    this.current = { id, action, startedAt: now };
    this.onChange?.(this.current);
    return true;
  }
  release(id) {
    if (this.current === null || this.current.id !== id) return false;
    this.current = null;
    this.onChange?.(null);
    return true;
  }
  /** Force-clear a stale lock (e.g. restored marker older than the threshold). */
  clearStale(now = Date.now(), maxAgeMs = STALE_LOCK_MS) {
    if (this.current !== null && now - this.current.startedAt > maxAgeMs) {
      this.current = null;
      this.onChange?.(null);
      return true;
    }
    return false;
  }
  /** Restore a persisted marker after restart (before reconciliation). */
  restore(marker) {
    this.current = marker;
  }
};
function isMarkerStale(marker, now = Date.now(), maxAgeMs = STALE_LOCK_MS) {
  return now - marker.startedAt > maxAgeMs;
}

// src/ui/StatusBarController.ts
var STATE_META = {
  disabled: { cls: "ngb-status-clean", label: "git: off" },
  clean: { cls: "ngb-status-clean", label: "git: clean" },
  changed: { cls: "ngb-status-changed", label: "git: changes" },
  syncing: { cls: "ngb-status-syncing", label: "git: working\u2026" },
  conflict: { cls: "ngb-status-conflict", label: "git: conflict" },
  error: { cls: "ngb-status-error", label: "git: error" }
};
var StatusBarController = class {
  constructor(el, onClick) {
    this.el = el;
    this.state = "disabled";
    el.addClass("ngb-status-bar-item");
    el.addEventListener("click", onClick);
    this.set("disabled");
  }
  set(state, detail) {
    const meta = STATE_META[state];
    for (const m of Object.values(STATE_META)) this.el.removeClass(m.cls);
    this.el.addClass(meta.cls);
    this.el.setText(detail ? `${meta.label} ${detail}` : meta.label);
    this.state = state;
  }
  get current() {
    return this.state;
  }
};

// src/ui/DiagnosticsModal.ts
var import_obsidian7 = require("obsidian");
var DiagnosticsModal = class extends import_obsidian7.Modal {
  constructor(app, report) {
    super(app);
    this.report = report;
  }
  onOpen() {
    this.modalEl.addClass("ngb-modal");
    this.titleEl.setText("Native Git Bridge: diagnostics");
    const c = this.contentEl;
    if (this.report.problems.length > 0) {
      const warn = c.createDiv({ cls: "ngb-warning" });
      warn.createEl("strong", { text: "Problems found:" });
      const ul = warn.createEl("ul", { cls: "ngb-file-list" });
      for (const p of this.report.problems) ul.createEl("li", { text: p });
    } else {
      c.createEl("p", { cls: "ngb-ok", text: "No problems detected." });
    }
    const renderKv = (title, data) => {
      const sec = c.createDiv({ cls: "ngb-section" });
      sec.createEl("h3", { text: title });
      const kv = sec.createDiv({ cls: "ngb-kv" });
      for (const [k, v] of Object.entries(data)) {
        kv.createDiv({ cls: "k", text: k });
        kv.createDiv({ cls: "ngb-mono", text: v });
      }
    };
    renderKv("Plugin (this device)", this.report.pluginSide);
    if (this.report.runnerSide) renderKv(this.report.runnerSideTitle ?? "Termux runner", this.report.runnerSide);
    else
      c.createEl("p", {
        cls: "ngb-settings-note",
        text: "Runner-side diagnostics unavailable (no response from Termux: run the GitBridge shortcut or check the integration settings)."
      });
  }
  onClose() {
    this.contentEl.empty();
  }
};

// src/ui/FileAtCommitView.ts
var import_obsidian8 = require("obsidian");
var NGB_FILE_AT_COMMIT_VIEW = "native-git-bridge-file-at-commit";
var FileAtCommitView = class extends import_obsidian8.ItemView {
  constructor(leaf, actions) {
    super(leaf);
    this.actions = actions;
    this.atState = null;
  }
  getViewType() {
    return NGB_FILE_AT_COMMIT_VIEW;
  }
  getDisplayText() {
    if (this.atState === null) return "File at commit";
    const cut = this.atState.path.lastIndexOf("/");
    return `${cut >= 0 ? this.atState.path.slice(cut + 1) : this.atState.path} @ ${this.atState.hash.slice(0, 8)}`;
  }
  getIcon() {
    return "eye";
  }
  async setState(state, result) {
    const s = state;
    if (s && typeof s.path === "string" && typeof s.hash === "string") {
      this.atState = { path: s.path, hash: s.hash, date: typeof s.date === "string" ? s.date : "" };
      await this.render();
    }
    await super.setState(state, result);
  }
  getState() {
    return { ...this.atState ?? {} };
  }
  async render() {
    const c = this.contentEl;
    c.empty();
    if (this.atState === null) return;
    const { path, hash, date } = this.atState;
    c.createDiv({
      cls: "ngb-settings-note ngb-fac-head",
      text: `${path} @ ${hash.slice(0, 8)}${date !== "" ? ` \xB7 ${date.slice(0, 16).replace("T", " ")}` : ""}`
    });
    const loading = c.createDiv({ cls: "ngb-settings-note", text: "Reading\u2026" });
    const text = await this.actions.loadContent(path, hash);
    loading.remove();
    if (text === null) {
      c.createDiv({
        cls: "ngb-settings-note",
        text: "This version of the file is binary (or could not be read as text), so there is nothing to show here."
      });
      return;
    }
    const box = c.createDiv({ cls: "ngb-diff-view ngb-diff-wrap ngb-preview-view" });
    const table = box.createDiv({ cls: "d2h-code-wrapper" }).createEl("table", { cls: "d2h-diff-table" });
    const colgroup = table.createEl("colgroup");
    colgroup.createEl("col", { cls: "ngb-col-gutter" });
    colgroup.createEl("col");
    const tbody = table.createEl("tbody", { cls: "d2h-diff-tbody" });
    const body = text.endsWith("\n") ? text.slice(0, -1) : text;
    const lines = body === "" ? [] : body.split("\n");
    lines.forEach((line, i) => {
      const tr = tbody.createEl("tr");
      const gutter = tr.createEl("td", { cls: "d2h-code-linenumber d2h-cntx" });
      gutter.createDiv({ cls: "line-num1", text: String(i + 1) });
      const code = tr.createEl("td", { cls: "d2h-cntx" }).createDiv({ cls: "d2h-code-line" });
      code.createSpan({ cls: "d2h-code-line-ctn", text: line.replace(/\r$/, "") });
    });
    box.style.setProperty("--ngb-diff-gutter-w", `${String(Math.max(lines.length, 1)).length + 2}ch`);
    if (lines.length === 0) {
      box.createEl("p", { cls: "ngb-settings-note", text: "This version of the file is empty." });
    }
  }
};

// src/git/repoRoot.ts
var ROOTS_COINCIDE = { kind: "same" };
function normalizeOffset(raw) {
  const s = raw.trim().replace(/^\.\//, "").replace(/^\/+|\/+$/g, "");
  if (s === "" || s.length > 512) return null;
  if (/[\\"\x00-\x1f\x7f]/.test(s)) return null;
  const parts = s.split("/");
  if (parts.some((p) => p === "" || p === "." || p === "..")) return null;
  return parts.join("/");
}
var validOffset = normalizeOffset;
function parseRootOffset(fields) {
  const vaultInRepo = validOffset(fields.vaultInRepo ?? "");
  const repoInVault = validOffset(fields.repoInVault ?? "");
  if (vaultInRepo !== null && repoInVault !== null) return ROOTS_COINCIDE;
  if (vaultInRepo !== null) return { kind: "vault-in-repo", offset: vaultInRepo };
  if (repoInVault !== null) return { kind: "repo-in-vault", offset: repoInVault };
  return ROOTS_COINCIDE;
}
function stripPrefix(path, prefix) {
  if (path === prefix) return "";
  if (path.startsWith(`${prefix}/`)) return path.slice(prefix.length + 1);
  return null;
}
function clean(path) {
  return path.trim().replace(/^\.\//, "").replace(/^\/+|\/+$/g, "");
}
function toVault(offset, repoPath) {
  const p = clean(repoPath);
  switch (offset.kind) {
    case "same":
      return p;
    case "repo-in-vault":
      return p === "" ? offset.offset : `${offset.offset}/${p}`;
    case "vault-in-repo":
      return stripPrefix(p, offset.offset);
  }
}
function toRepo(offset, vaultPath) {
  const p = clean(vaultPath);
  switch (offset.kind) {
    case "same":
      return p;
    case "vault-in-repo":
      return p === "" ? offset.offset : `${offset.offset}/${p}`;
    case "repo-in-vault":
      return stripPrefix(p, offset.offset);
  }
}
var VAULT_TRASH_DIR = ".trash";
function trashExcludePattern(offset) {
  const p = toRepo(offset, VAULT_TRASH_DIR);
  return p === null ? null : `${p}/`;
}
function describeRootOffset(offset) {
  switch (offset.kind) {
    case "same":
      return "";
    case "vault-in-repo":
      return `The vault is ${offset.offset}/ inside the repository.`;
    case "repo-in-vault":
      return `The repository is ${offset.offset}/ inside the vault.`;
  }
}

// src/settings/pairing.ts
var TOKEN_RE = /^[A-Za-z0-9]{16,128}$/;
var PROFILE_RE = /^p-[0-9a-f]{8,32}$/;
function parsePairingFile(text) {
  let obj;
  try {
    obj = JSON.parse(text);
  } catch {
    return null;
  }
  if (typeof obj !== "object" || obj === null) return null;
  const r = obj;
  if (typeof r.token !== "string" || !TOKEN_RE.test(r.token)) return null;
  const out2 = { token: r.token };
  if (typeof r.repoPath === "string" && r.repoPath.length < 4096) out2.repoPath = r.repoPath;
  if (typeof r.profileId === "string" && PROFILE_RE.test(r.profileId)) out2.profileId = r.profileId;
  const vaultInRepo = typeof r.vaultInRepo === "string" ? normalizeOffset(r.vaultInRepo) : null;
  const repoInVault = typeof r.repoInVault === "string" ? normalizeOffset(r.repoInVault) : null;
  if (vaultInRepo !== null && repoInVault === null) out2.vaultInRepo = vaultInRepo;
  if (repoInVault !== null && vaultInRepo === null) out2.repoInVault = repoInVault;
  if (typeof r.createdAt === "string") out2.createdAt = r.createdAt;
  return out2;
}

// src/git/historyParsers.ts
function describeFileChange(e) {
  const counts = e.added !== void 0 && e.deleted !== void 0 ? `+${e.added} \u2212${e.deleted}` : "";
  switch (e.code) {
    case "A":
      return counts === "" ? "added" : `added, ${counts}`;
    case "D":
      return "deleted";
    case "R":
      return e.origPath ? `renamed from ${e.origPath}` : "renamed";
    case "C":
      return e.origPath ? `copied from ${e.origPath}` : "copied";
    case "T":
      return "type changed";
    case "M":
    default:
      return counts === "" ? e.code ? `changed (${e.code})` : "changed" : counts;
  }
}
var RS = String.fromCharCode(30);
var FS = String.fromCharCode(31);
function parseFileLog(raw, currentPath) {
  const out2 = [];
  let lastKnownPath = currentPath;
  for (const record of raw.split(RS)) {
    if (record.trim() === "") continue;
    const lines = record.split("\n");
    const header = lines[0] ?? "";
    const [hash, date, author, ...subj] = header.split(FS);
    if (!hash || !/^[0-9a-f]{7,40}$/i.test(hash)) continue;
    let pathAtCommit;
    let code;
    let origPath;
    let added;
    let deleted;
    for (const rawLine of lines.slice(1)) {
      const line = rawLine.replace(/\r$/, "");
      if (line.trim() === "") continue;
      const parts = line.split("	");
      if (line.startsWith(":")) {
        const status = (parts[0] ?? "").split(" ").pop() ?? "";
        code = status[0];
        if ((code === "R" || code === "C") && parts.length >= 3) {
          origPath = unquoteGitPath(parts[1]);
          pathAtCommit = unquoteGitPath(parts[2]);
        } else if (parts.length >= 2) {
          pathAtCommit = unquoteGitPath(parts[1]);
        }
        continue;
      }
      if (/^(\d+|-)\t(\d+|-)\t/.test(line)) {
        const a = parts[0] ?? "";
        const d = parts[1] ?? "";
        if (a !== "-" && d !== "-") {
          added = Number(a);
          deleted = Number(d);
        }
        if (pathAtCommit === void 0 && parts.length >= 3) {
          const p = parts[2];
          const arrow = p.indexOf(" => ");
          pathAtCommit = unquoteGitPath(arrow >= 0 ? p.slice(arrow + 4) : p);
        }
        continue;
      }
      if (code === void 0) {
        const c = parts[0] ?? "";
        code = c[0];
        if ((c.startsWith("R") || c.startsWith("C")) && parts.length >= 3) {
          origPath = unquoteGitPath(parts[1]);
          pathAtCommit = unquoteGitPath(parts[2]);
        } else if (parts.length >= 2) {
          pathAtCommit = unquoteGitPath(parts[1]);
        }
      }
    }
    if (pathAtCommit === void 0) pathAtCommit = lastKnownPath;
    lastKnownPath = pathAtCommit;
    out2.push({
      hash,
      date: date ?? "",
      author: author ?? "",
      subject: (subj ?? []).join(FS),
      pathAtCommit,
      code,
      origPath,
      added,
      deleted
    });
  }
  return out2;
}
function parseRepoLog(raw, extended = false) {
  const out2 = [];
  for (const record of raw.split(RS)) {
    if (record.trim() === "") continue;
    const lines = record.split("\n");
    const header = lines[0] ?? "";
    const [hash, date, author, ...rest] = header.split(FS);
    if (!hash || !/^[0-9a-f]{7,40}$/i.test(hash)) continue;
    const graph = extended && rest.length >= 3 ? { parents: rest[0], refs: rest[1] } : null;
    const subj = graph ? rest.slice(2) : rest;
    const files = [];
    for (const rawLine of lines.slice(1)) {
      const line = rawLine.replace(/\r$/, "");
      if (line.trim() === "") continue;
      const parts = line.split("	");
      const code = parts[0] ?? "";
      if ((code.startsWith("R") || code.startsWith("C")) && parts.length >= 3) {
        files.push({
          code: code[0],
          path: unquoteGitPath(parts[2]),
          origPath: unquoteGitPath(parts[1])
        });
      } else if (parts.length >= 2 && code !== "") {
        files.push({ code: code[0], path: unquoteGitPath(parts[1]) });
      }
    }
    out2.push({
      hash,
      date: date ?? "",
      author: author ?? "",
      subject: (subj ?? []).join(FS),
      files,
      ...graph ? { parents: graph.parents.split(" ").filter((p) => /^[0-9a-f]{7,40}$/i.test(p)), refs: graph.refs } : {}
    });
  }
  return out2;
}
function decodeBase64ToBytes(b64) {
  const bin = atob(b64.trim());
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return bytes;
}
function bytesToTextIfNotBinary(bytes) {
  const probe = bytes.subarray(0, Math.min(bytes.length, 8e3));
  for (const b of probe) if (b === 0) return null;
  return new TextDecoder("utf-8", { fatal: false }).decode(bytes);
}

// src/ui/StatusView.ts
var import_obsidian11 = require("obsidian");

// src/ui/pathTree.ts
function compressChains(nodes) {
  return nodes.map((n2) => {
    let node = n2;
    while (node.items.length === 0 && node.children.length === 1) {
      const only = node.children[0];
      node = { ...only, name: `${node.name}/${only.name}` };
    }
    return { ...node, children: compressChains(node.children) };
  });
}
function buildPathTree(items, getPath) {
  const top = /* @__PURE__ */ new Map();
  const rootItems = [];
  const nodeFor = (segments) => {
    let map = top;
    let node;
    let path = "";
    for (const seg of segments) {
      path = path === "" ? seg : `${path}/${seg}`;
      let next = map.get(seg);
      if (!next) {
        next = { name: seg, path, children: /* @__PURE__ */ new Map(), items: [] };
        map.set(seg, next);
      }
      node = next;
      map = next.children;
    }
    return node;
  };
  for (const it of items) {
    const raw = getPath(it);
    const p = raw.endsWith("/") ? raw.slice(0, -1) : raw;
    const segs = p.split("/");
    if (segs.length <= 1) {
      rootItems.push(it);
      continue;
    }
    nodeFor(segs.slice(0, -1)).items.push(it);
  }
  const freeze = (n2) => {
    const children = [...n2.children.values()].map(freeze).sort((a, b) => a.name.localeCompare(b.name));
    const count = n2.items.length + children.reduce((s, c) => s + c.count, 0);
    return { name: n2.name, path: n2.path, children, items: n2.items, count };
  };
  return {
    rootItems,
    folders: compressChains(
      [...top.values()].map(freeze).sort((a, b) => a.name.localeCompare(b.name))
    )
  };
}

// src/ui/revealOnTap.ts
var TRASH_DIR = ".trash";
function describeMove(from, to) {
  const dir = (p) => {
    const i = p.lastIndexOf("/");
    return i >= 0 ? p.slice(0, i) : "";
  };
  const name = (p) => {
    const i = p.lastIndexOf("/");
    return i >= 0 ? p.slice(i + 1) : p;
  };
  if (to === TRASH_DIR || to.startsWith(`${TRASH_DIR}/`)) {
    return [from, "\u2193 deleted, into Obsidian's trash", to];
  }
  const sameDir = dir(from) === dir(to);
  if (sameDir) {
    const head = dir(from) === "" ? [] : [`${dir(from)}/`];
    return [...head, name(from), "\u2193", name(to)];
  }
  return [from, "\u2193", to];
}
function revealOnTap(el, text, opts = {}) {
  const align = opts.align ?? "right";
  el.addClass("ngb-reveal-target");
  let pop = null;
  let timer = null;
  const clearTimer = () => {
    if (timer !== null) {
      window.clearTimeout(timer);
      timer = null;
    }
  };
  const hide = () => {
    clearTimer();
    pop?.remove();
    pop = null;
  };
  const show = () => {
    clearTimer();
    if (pop !== null) return;
    pop = el.doc.body.createDiv({ cls: "ngb-reveal-pop" });
    for (const line of Array.isArray(text) ? text : [text]) {
      pop.createDiv({
        cls: line.startsWith("\u2193") ? "ngb-reveal-arrow" : "ngb-reveal-line",
        text: line
      });
    }
    const r = el.getBoundingClientRect();
    pop.style.top = `${Math.max(4, r.top - 4)}px`;
    if (align === "right") {
      pop.style.right = `${Math.max(4, el.win.innerWidth - r.right)}px`;
    } else {
      const w = pop.getBoundingClientRect().width;
      const maxLeft = Math.max(4, el.win.innerWidth - w - 4);
      pop.style.left = `${Math.min(Math.max(4, r.left), maxLeft)}px`;
    }
  };
  const arm = () => {
    clearTimer();
    timer = window.setTimeout(hide, 3e3);
  };
  el.addEventListener("click", (e) => {
    e.stopPropagation();
    show();
    arm();
  });
  el.addEventListener("pointerdown", (e) => {
    e.stopPropagation();
    show();
  });
  for (const ev of ["pointerup", "pointercancel", "pointerleave"]) {
    el.addEventListener(ev, () => {
      if (pop !== null) arm();
    });
  }
  return el;
}

// src/ui/countBadge.ts
function formatCount(count) {
  const n2 = Math.max(0, Math.floor(count));
  if (n2 > 99999) return { text: "99k+", small: true, clamped: true };
  if (n2 >= 1e4) return { text: `${Math.floor(n2 / 1e3)}k`, small: true, clamped: true };
  if (n2 >= 1e3) {
    const whole = Math.floor(n2 / 1e3);
    const tenth = Math.floor(n2 % 1e3 / 100);
    return { text: `${whole}.${tenth}k`, small: true, clamped: true };
  }
  return { text: String(n2), small: n2 > 99, clamped: n2 > 99 };
}
function renderCountBadge(parent, count, describe) {
  const fmt = formatCount(count);
  const el = parent.createSpan({
    cls: `ngb-sv-count${fmt.small ? " ngb-sv-count-sm" : ""}`,
    text: fmt.text
  });
  el.setAttribute("aria-label", describe(count));
  if (!fmt.clamped) return el;
  return revealOnTap(el, describe(count), { align: "right" });
}

// src/ui/contextMenu.ts
function attachContextMenu(el, open) {
  const anchor = (ev) => {
    if (typeof MouseEvent !== "undefined" && ev instanceof MouseEvent && ev.clientX) {
      return { x: ev.clientX, y: ev.clientY };
    }
    const r = el.getBoundingClientRect();
    return { x: r.left, y: r.bottom };
  };
  el.addEventListener("contextmenu", (ev) => {
    ev.preventDefault();
    open(anchor(ev));
  });
  let longPress = null;
  const clearLongPress = () => {
    if (longPress !== null) {
      window.clearTimeout(longPress);
      longPress = null;
    }
  };
  el.addEventListener(
    "touchstart",
    (ev) => {
      clearLongPress();
      longPress = window.setTimeout(() => {
        longPress = null;
        open(anchor(ev));
      }, 500);
    },
    { passive: true }
  );
  for (const e of ["touchend", "touchmove", "touchcancel"]) {
    el.addEventListener(e, clearLongPress, { passive: true });
  }
}

// src/ui/icons.ts
var import_obsidian9 = require("obsidian");
var NGB_ICON_PUSH = "ngb-push";
var NGB_ICON_PULL = "ngb-pull";
var NGB_ICON_FETCH = "ngb-fetch";
var NGB_ICON_STAGE_ALL = "ngb-stage-all";
var NGB_ICON_UNSTAGE_ALL = "ngb-unstage-all";
var NGB_ICON_SYNC = "ngb-sync";
var SCALE = 100 / 24;
function scaled(path, strokeWidth = 2) {
  return `<g transform="scale(${SCALE})" fill="none" stroke="currentColor" stroke-width="${strokeWidth}" stroke-linecap="round" stroke-linejoin="round">${path}</g>`;
}
var CLOUD = "M17.5 15a4.5 4.5 0 0 0-.9-8.9A6 6 0 0 0 5.2 8.4A3.8 3.8 0 0 0 6 15";
function registerIcons() {
  (0, import_obsidian9.addIcon)(NGB_ICON_PULL, scaled(`<path d="${CLOUD}"/><path d="M12 11v8M8.5 15.5 12 19l3.5-3.5"/>`));
  (0, import_obsidian9.addIcon)(NGB_ICON_PUSH, scaled(`<path d="${CLOUD}"/><path d="M12 19v-8M8.5 14.5 12 11l3.5 3.5"/>`));
  (0, import_obsidian9.addIcon)(
    NGB_ICON_FETCH,
    scaled(
      `<path d="${CLOUD}"/><path d="M10.4 13.2a1.8 1.8 0 0 1 3.5.6c0 1.2-1.8 1.8-1.8 3"/><path d="M12.1 19.6h.01"/>`
    )
  );
  (0, import_obsidian9.addIcon)(
    NGB_ICON_STAGE_ALL,
    scaled('<path d="M4 6h9M4 11h9M4 16h5M17 10v8M13 14h8"/>')
  );
  (0, import_obsidian9.addIcon)(
    NGB_ICON_UNSTAGE_ALL,
    scaled('<path d="M4 6h9M4 11h9M4 16h5M13 14h8"/>')
  );
  (0, import_obsidian9.addIcon)(
    NGB_ICON_SYNC,
    scaled('<path d="M8 3v14M4 13l4 4 4-4M16 21V7M12 11l4-4 4 4"/>')
  );
}

// src/ui/animatedIcons.ts
var import_obsidian10 = require("obsidian");
function applySweepIcon(button, iconName, direction) {
  button.empty();
  const wrap = button.createSpan({ cls: "ngb-sweep" });
  const base = wrap.createSpan({ cls: "ngb-sweep-base" });
  (0, import_obsidian10.setIcon)(base, iconName);
  const lit = wrap.createSpan({ cls: `ngb-sweep-lit ngb-sweep-${direction}` });
  (0, import_obsidian10.setIcon)(lit, iconName);
}

// src/git/inProgressOp.ts
function plural(n2, one, many) {
  return `${n2} ${n2 === 1 ? one : many}`;
}
function describeInProgressOp(s) {
  const kind = s.rebaseInProgress ? "rebase" : s.mergeInProgress ? "merge" : null;
  if (kind === null) return null;
  const n2 = Math.max(0, s.conflictCount);
  const clean2 = n2 === 0;
  const noun2 = kind === "merge" ? "Merge" : "Rebase";
  const undoes = kind === "merge" ? "Aborting puts the branch back where it was before the pull." : "Aborting puts the branch back where it was before the rebase started.";
  const title = clean2 ? `${noun2} in progress: everything is resolved` : `${noun2} in progress: ${plural(n2, "file is", "files are")} still conflicted`;
  const detail = clean2 ? kind === "merge" ? `Nothing is left to resolve. Commit the merge to finish it. ${undoes}` : `Nothing is left to resolve. Continue to replay the remaining commits. ${undoes}` : kind === "merge" ? `Resolve the conflicted files listed below, then commit the merge. ${undoes}` : `Resolve the conflicted files listed below, then continue. ${undoes}`;
  const shortTitle = clean2 ? kind === "merge" ? "Merge ready to commit" : "Rebase ready to continue" : `${noun2}: ${plural(n2, "conflict", "conflicts")} left`;
  const shortDetail = clean2 ? kind === "merge" ? "Commit to finish, or abort to undo the pull." : "Continue to replay the rest, or abort." : kind === "merge" ? "Resolve them below, then commit." : "Resolve them below, then continue.";
  return {
    kind,
    title,
    detail,
    shortTitle,
    shortDetail,
    // Disabled rather than hidden, so the button stays where the user looks for
    // it and the count above explains why it is greyed. Enabled, it would send a
    // commit git refuses, or a `rebase --continue` that opens an editor the
    // runner has no terminal for.
    finish: {
      label: kind === "merge" ? "Commit merge" : "Continue rebase",
      enabled: clean2
    },
    abort: { label: kind === "merge" ? "Abort merge" : "Abort rebase", enabled: true }
  };
}

// src/ui/StatusView.ts
var NGB_STATUS_VIEW = "native-git-bridge-status";
function actionSlots(scope, group, hasItems = true) {
  const none = { icon: null };
  if (!hasItems) return [none, none, none];
  const where = scope === "group" ? "" : " in this folder";
  switch (group) {
    case "staged":
      return [
        none,
        { icon: "minus", tooltip: `Unstage everything staged${where || ""}`, action: "unstage" },
        none
        // files offer discard here; staged content does not
      ];
    case "unstaged":
      return [
        none,
        { icon: "plus", tooltip: `Stage the changed (tracked) files${where}`, action: "stage" },
        { icon: "undo-2", tooltip: `Discard the changes${where}`, action: "discard", warn: true }
      ];
    case "untracked":
      return [
        none,
        { icon: "plus", tooltip: `Stage the new files${where}`, action: "stage" },
        // Use trash for untracked files because there is no committed version to
        // restore.
        { icon: "trash", tooltip: `Delete the new files${where}`, action: "discard", warn: true }
      ];
    default:
      return [none, none, none];
  }
}
function groupFileCount(items, children) {
  let n2 = 0;
  for (const it of items) {
    const kids = it.path.endsWith("/") ? children?.[it.path] : void 0;
    n2 += kids !== void 0 && kids.length > 0 ? kids.length : 1;
  }
  return n2;
}
var DEFAULT_ROWS_PER_GROUP = 30;
var GROUP_PAGES_CEILING = 10;
var CHANGE_LABEL = {
  M: "modified",
  A: "added",
  D: "deleted",
  R: "renamed",
  C: "copied",
  T: "type changed",
  U: "conflicted",
  "?": "untracked"
};
var StatusView = class extends import_obsidian11.ItemView {
  constructor(leaf, actions) {
    super(leaf);
    this.actions = actions;
    this.data = null;
    this.progressEl = null;
    this.progressDetailEl = null;
    this.cancelBtn = null;
    this.collapsed = {
      conflicted: false,
      staged: false,
      unstaged: false,
      untracked: true
    };
    /**
     * Untracked folder rows the user collapsed. Folders start EXPANDED: the
     * whole point of listing their children is that a freshly created folder
     * must show the notes inside it as actionable rows.
     */
    this.collapsedDirs = /* @__PURE__ */ new Set();
    /** Extra rows to display per group. Omit groups that use the default limit. */
    this.groupLimits = /* @__PURE__ */ new Map();
    /** Rows drawn in the group being rendered right now; reset per group. */
    this.drawn = 0;
    /** Extra files to display per folder, keyed by "<group>:<path>". */
    this.folderLimits = /* @__PURE__ */ new Map();
    /**
     * The scrolling half of the panel. The toolbar, the operation strip and the
     * branch line stay put while this scrolls, so the controls are reachable
     * without scrolling back up through a long file list.
     */
    this.bodyEl = null;
    /**
     * Scroll offset carried across re-renders. `render()` rebuilds the whole
     * panel on every status refresh, and with auto-refresh on a timer that threw
     * the user back to the top of the list mid-scroll.
     */
    this.savedScroll = 0;
    /** The operation strip, kept so it can be hidden while nothing runs. */
    this.stripEl = null;
    /** Set by the panel without a repository: an idle strip has nothing to say there. */
    this.hideIdleStrip = false;
  }
  getViewType() {
    return NGB_STATUS_VIEW;
  }
  getDisplayText() {
    return "Native Git";
  }
  getIcon() {
    return "git-branch";
  }
  setData(data) {
    this.data = data;
    this.render();
  }
  /**
   * Update only the elapsed-time text. A full re-render would recreate the
   * toolbar buttons every tick and restart their CSS animations from the first
   * frame, which made the activity animation look erratic.
   */
  updateProgressText(text, detail) {
    if (this.data) {
      this.data.progress = text ?? void 0;
      this.data.progressDetail = detail ?? void 0;
    }
    if (this.progressEl && this.cancelBtn) {
      this.applyStripState(text, this.data?.activeOperation ?? null, detail ?? null);
      return;
    }
    this.render();
  }
  /** Toggle the reserved cancel slot and the label without rebuilding the row. */
  applyStripState(progress, activeOperation, detail) {
    const running = progress !== null && progress !== "";
    const hide = this.hideIdleStrip && !running && !activeOperation;
    this.stripEl?.toggleClass("ngb-sv-hidden", hide);
    this.progressDetailEl?.toggleClass("ngb-sv-hidden", hide);
    if (this.cancelBtn) {
      this.cancelBtn.toggleClass("ngb-slot-inactive", !running);
      this.cancelBtn.setAttribute("aria-disabled", running ? "false" : "true");
    }
    if (this.progressEl) {
      this.progressEl.toggleClass("ngb-sv-progress-idle", !running);
      this.progressEl.setText(
        running ? progress : activeOperation ? `${activeOperation} pending\u2026` : "Idle"
      );
    }
    if (this.progressDetailEl) {
      this.progressDetailEl.setText(running && detail !== null ? detail : "");
    }
  }
  async onOpen() {
    this.render();
    this.actions.syncState();
    this.actions.panelShown();
  }
  onPaneMenu(menu) {
    menu.addItem(
      (item) => item.setTitle("Native Git: operation log").setIcon("file-clock").onClick(() => this.actions.openLog())
    );
    menu.addItem(
      (item) => item.setTitle("Refresh status").setIcon("refresh-cw").onClick(() => this.actions.refresh())
    );
  }
  render() {
    const c = this.contentEl;
    this.savedScroll = this.bodyEl?.scrollTop ?? this.savedScroll;
    c.empty();
    c.addClass("ngb-status-view");
    const d = this.data;
    const headEl = c.createDiv({ cls: "ngb-sv-head" });
    const body = c.createDiv({ cls: "ngb-sv-body" });
    const footBar = c.createDiv({ cls: "ngb-sv-footbar" });
    this.bodyEl = body;
    const mobile = import_obsidian11.Platform.isPhone;
    const noRepo = d?.repoMissing === true;
    this.hideIdleStrip = noRepo;
    const bar = noRepo ? null : (mobile ? footBar : headEl).createDiv({ cls: "ngb-sv-toolbar" });
    const running = d?.runningAction;
    const noRemote = d?.noRemote === true;
    const iconBtn = (icon, tooltip, cb, actionName, anim = "pulse", needsRemote = false) => {
      if (!bar) return;
      const b = bar.createEl("button", { cls: "clickable-icon ngb-sv-icon" });
      if (needsRemote && noRemote) {
        b.setAttribute("aria-label", `${tooltip}: add a remote first`);
        b.addClass("ngb-sv-icon-off");
        (0, import_obsidian11.setIcon)(b, icon);
        b.addEventListener("click", cb);
        return;
      }
      b.setAttribute("aria-label", tooltip);
      const active = Boolean(actionName) && running === actionName;
      if (active && (anim === "sweep-down" || anim === "sweep-up")) {
        applySweepIcon(b, icon, anim === "sweep-down" ? "down" : "up");
        b.addClass("ngb-sv-icon-active");
      } else {
        (0, import_obsidian11.setIcon)(b, icon);
        if (active) {
          b.addClass(`ngb-anim-${anim}`);
          b.addClass("ngb-sv-icon-active");
        }
      }
      b.addEventListener("click", cb);
    };
    iconBtn(NGB_ICON_SYNC, "Sync", this.actions.sync, "sync", "pulse", true);
    iconBtn("check", "Commit", this.actions.commit, "commit", "pulse");
    iconBtn(NGB_ICON_STAGE_ALL, "Stage all", this.actions.stageAll, "stage-all", "pulse");
    iconBtn(NGB_ICON_UNSTAGE_ALL, "Unstage all", this.actions.unstageAll, "unstage-all", "pulse");
    iconBtn(NGB_ICON_FETCH, "Fetch", this.actions.fetch, "fetch", "sweep-down", true);
    iconBtn(NGB_ICON_PULL, "Pull", this.actions.pull, "pull", "sweep-down", true);
    iconBtn(NGB_ICON_PUSH, "Push", this.actions.push, "push", "sweep-up", true);
    iconBtn("refresh-cw", "Refresh status", this.actions.refresh, "status", "spin");
    const strip2 = headEl.createDiv({ cls: "ngb-sv-strip" });
    this.stripEl = strip2;
    const stripLeft = strip2.createDiv({ cls: "ngb-sv-strip-left" });
    const cancel = stripLeft.createEl("button", {
      cls: "clickable-icon ngb-sv-icon ngb-sv-icon-warn ngb-sv-cancel-slot"
    });
    cancel.setAttribute("aria-label", "Cancel current operation");
    (0, import_obsidian11.setIcon)(cancel, "x");
    cancel.addEventListener("click", () => this.actions.cancel());
    this.cancelBtn = cancel;
    this.progressEl = stripLeft.createSpan({ cls: "ngb-sv-progress-text" });
    this.progressEl.addClass("ngb-sv-progress-tap");
    this.progressEl.setAttribute("aria-label", "Show what Termux is doing");
    this.progressEl.addEventListener("click", () => this.actions.openOutput());
    const stripRight = strip2.createDiv({ cls: "ngb-sv-strip-right" });
    if (!noRepo) {
      const treeBtn = stripRight.createEl("button", { cls: "clickable-icon ngb-sv-icon" });
      const treeOn = d?.treeView === true;
      treeBtn.setAttribute("aria-label", treeOn ? "Tree layout (tap for list)" : "List layout (tap for tree)");
      (0, import_obsidian11.setIcon)(treeBtn, treeOn ? "folder-tree" : "list");
      treeBtn.addEventListener("click", this.actions.toggleTree);
      const histBtn = stripRight.createEl("button", { cls: "clickable-icon ngb-sv-icon" });
      histBtn.setAttribute("aria-label", "Repository history");
      (0, import_obsidian11.setIcon)(histBtn, "history");
      histBtn.addEventListener("click", this.actions.openHistory);
    }
    const detailEl = headEl.createDiv({ cls: "ngb-sv-progress-detail ngb-sv-progress-tap" });
    detailEl.setAttribute("aria-label", "Show what Termux is doing");
    detailEl.addEventListener("click", () => this.actions.openOutput());
    this.progressDetailEl = detailEl;
    this.applyStripState(d?.progress ?? null, d?.activeOperation ?? null, d?.progressDetail ?? null);
    if (d && noRepo) {
      const empty = body.createDiv({ cls: "ngb-sv-empty" });
      empty.createEl("p", { cls: "ngb-sv-empty-title", text: "No repository here yet." });
      empty.createEl("p", {
        cls: "ngb-settings-note",
        text: "Create one for this vault, or clone one that already exists."
      });
      const buttons = empty.createDiv({ cls: "ngb-sv-empty-actions" });
      const busy = Boolean(d.activeOperation) || Boolean(d.progress);
      const create = buttons.createEl("button", { cls: "mod-cta", text: "Create repository" });
      create.disabled = busy;
      create.addEventListener("click", () => this.actions.createRepository());
      const clone = buttons.createEl("button", { text: "Clone a repository" });
      clone.disabled = busy;
      clone.addEventListener("click", () => this.actions.cloneRepository());
      return;
    }
    const head = headEl.createDiv({ cls: "ngb-sv-header" });
    const loaded = d != null && d.statusLoaded !== false;
    const working = d?.state === "syncing";
    head.createSpan({
      cls: `ngb-sv-dot ngb-sv-${loaded ? d.state : working ? "syncing" : "unknown"}`
    });
    head.createSpan({
      cls: "ngb-sv-state",
      text: loaded ? stateLabel(d.state, d.bridge) : working ? stateLabel("syncing", d.bridge) : "not checked yet"
    });
    if (loaded) {
      const branch = head.createSpan({
        cls: "ngb-settings-note ngb-sv-branch-tap",
        text: ` ${d.branch ?? "-"} \u2191${d.ahead} \u2193${d.behind}`
      });
      branch.setAttribute("aria-label", "Branches (switch, create, merge, delete)");
      branch.addEventListener("click", this.actions.openBranches);
    }
    if (d) this.renderInProgressBanner(headEl, d, mobile);
    if (!d) {
      body.createEl("p", { cls: "ngb-settings-note", text: "Press refresh to query native Git." });
      return;
    }
    if (noRemote) {
      const note2 = body.createDiv({ cls: "ngb-sv-no-remote" });
      note2.createSpan({
        cls: "ngb-settings-note",
        text: "No remote yet, so there is nowhere to sync to."
      });
      const add = note2.createEl("button", { cls: "mod-cta", text: "Add a remote" });
      add.addEventListener("click", () => this.actions.addRemote());
    }
    const stageable = d.unstaged.length + d.untracked.length > 0;
    this.renderGroup(body, "conflicted", "Conflicts", d.conflicted.map((e) => entry(e, "U")), true);
    this.renderGroup(
      body,
      "staged",
      "Staged changes",
      d.staged.map((e) => entry(e, e.index)),
      false,
      stageable
    );
    this.renderGroup(body, "unstaged", "Changes", d.unstaged.map((e) => entry(e, e.worktree)), false);
    this.renderGroup(
      body,
      "untracked",
      "Untracked",
      d.untracked.map((p) => ({ path: p, code: "?" })),
      false
    );
    this.renderSubmodules(body, d);
    if (d.conflicted.length + d.staged.length + d.unstaged.length + d.untracked.length === 0) {
      if (d.statusLoaded === false) {
        body.createEl("p", {
          cls: "ngb-settings-note",
          text: "No status read yet: refresh to see the repository."
        });
      } else {
        body.createEl("p", { cls: "ngb-ok", text: "Working tree clean." });
      }
    }
    const foot = body.createDiv({ cls: "ngb-sv-footer" });
    const kv = foot.createDiv({ cls: "ngb-sv-kv" });
    const row = (k, v) => {
      const line = kv.createDiv({ cls: "ngb-sv-kv-row" });
      line.createSpan({ cls: "ngb-sv-kv-key", text: k });
      line.createSpan({ cls: "ngb-sv-kv-val", text: v });
    };
    if (d.sparse) {
      row("Sparse", d.sparse.enabled ? `on (${d.sparse.patterns.length} rules)` : "off");
      row("Hidden files", String(d.sparse.skipWorktreeCount));
    }
    row("Bridge", d.bridge);
    row("Last sync", d.lastSyncAt ?? "never");
    if (d.fetchedAt) row("Updated", d.fetchedAt);
    if (this.savedScroll > 0) body.scrollTop = this.savedScroll;
  }
  /**
   * The way out of an unfinished merge or rebase. Renders nothing at all when
   * neither is running, which is the normal case.
   */
  /**
   * List each submodule's state and keep the bulk update available from the
   * command palette.
   */
  renderSubmodules(body, d) {
    const subs = d.submodules ?? [];
    if (subs.length === 0) return;
    const box = body.createDiv({ cls: "ngb-sv-group ngb-sv-submodules" });
    const head = box.createDiv({ cls: "ngb-sv-group-head" });
    head.createSpan({ cls: "ngb-sv-group-title", text: `Submodules (${subs.length})` });
    const list = box.createDiv({ cls: "ngb-sv-list" });
    for (const sub of subs) {
      const rowEl = list.createDiv({ cls: "ngb-sv-file ngb-sv-submodule" });
      const main = rowEl.createDiv({ cls: "ngb-sv-file-main" });
      const icon = main.createSpan({ cls: "ngb-sv-submodule-icon" });
      (0, import_obsidian11.setIcon)(icon, "package");
      main.createSpan({ cls: "ngb-sv-file-name", text: sub.path });
      const state = describeSubmodule(sub);
      main.createSpan({
        cls: `ngb-sv-file-kind ngb-sv-submodule-state${state === "up to date" ? "" : " ngb-sv-submodule-attn"}`,
        text: state
      });
      rowEl.setAttribute("aria-label", `Submodule ${sub.path}: ${state}`);
      const open = (ev) => {
        const r = rowEl.getBoundingClientRect();
        this.actions.fileMenu(sub.path, "unstaged", { x: ev.clientX || r.left, y: ev.clientY || r.bottom });
      };
      main.addEventListener("click", open);
      attachContextMenu(rowEl, (pos) => this.actions.fileMenu(sub.path, "unstaged", pos));
    }
  }
  renderInProgressBanner(parent, d, mobile) {
    const b = describeInProgressOp({
      mergeInProgress: d.mergeInProgress,
      rebaseInProgress: d.rebaseInProgress,
      conflictCount: d.conflicted.length
    });
    if (!b) return;
    const wrap = parent.createDiv({ cls: mobile ? "ngb-sv-banner ngb-sv-banner-compact" : "ngb-sv-banner" });
    const head = wrap.createDiv({ cls: "ngb-sv-banner-title" });
    if (!mobile) {
      const icon = head.createSpan({ cls: "ngb-sv-banner-icon" });
      (0, import_obsidian11.setIcon)(icon, "git-merge");
    }
    head.createSpan({ text: mobile ? b.shortTitle : b.title });
    wrap.createDiv({ cls: "ngb-sv-banner-detail", text: mobile ? b.shortDetail : b.detail });
    const row = wrap.createDiv({ cls: "ngb-sv-banner-actions" });
    const finish = row.createEl("button", { cls: "mod-cta", text: b.finish.label });
    finish.disabled = !b.finish.enabled;
    finish.addEventListener("click", () => this.actions.finishInProgressOp(b.kind));
    const abort = row.createEl("button", { cls: "ngb-sv-banner-abort", text: b.abort.label });
    abort.addEventListener("click", () => this.actions.abortInProgressOp(b.kind));
  }
  renderGroup(parent, group, title, items, danger, showWhenEmpty = false) {
    if (items.length === 0 && !showWhenEmpty) return;
    const wrap = parent.createDiv({ cls: "ngb-sv-group" });
    const header = wrap.createDiv({ cls: "ngb-sv-group-header" });
    const chevron = header.createSpan({ cls: "ngb-sv-chevron" });
    (0, import_obsidian11.setIcon)(chevron, this.collapsed[group] ? "chevron-right" : "chevron-down");
    if (danger) {
      const warn = header.createSpan({ cls: "ngb-conf-row-icon" });
      (0, import_obsidian11.setIcon)(warn, "alert-triangle");
      warn.setAttribute("aria-label", "Merge conflicts");
    }
    header.createSpan({
      cls: danger ? "ngb-sv-group-title ngb-sv-group-danger" : "ngb-sv-group-title",
      text: title
    });
    const gslot = this.slotFactory(header.createDiv({ cls: "ngb-sv-file-actions" }));
    for (const s of actionSlots("group", group, items.length > 0)) {
      gslot(s.icon, s.tooltip, s.action ? () => this.actions.groupAction(group, s.action) : void 0, s.warn);
    }
    const total = groupFileCount(items, this.data?.untrackedChildren);
    renderCountBadge(header, total, (n2) => `${n2} files in ${title.toLowerCase()}`);
    header.addEventListener("click", () => {
      this.collapsed[group] = !this.collapsed[group];
      this.render();
    });
    attachContextMenu(header, (pos) => this.actions.groupMenu(group, pos));
    if (this.collapsed[group]) return;
    const list = wrap.createDiv({ cls: "ngb-sv-list" });
    if (items.length === 0) {
      list.createDiv({ cls: "ngb-sv-empty", text: "Nothing staged yet." });
      return;
    }
    this.drawn = 0;
    if (this.data?.treeView) {
      this.renderTreeItems(list, group, items);
    } else {
      for (const it of items) {
        if (!this.hasRowBudget(group)) break;
        this.renderRow(list, group, it, 0);
        const children = group === "untracked" ? this.data?.untrackedChildren?.[it.path] : void 0;
        if (children && children.length > 0 && !this.collapsedDirs.has(it.path)) {
          for (const c of children) {
            if (!this.hasRowBudget(group)) break;
            this.renderRow(list, group, { path: c, code: "?" }, 1);
          }
        }
      }
    }
    this.renderRowOverflow(list, group, items);
  }
  /** One page: the device's row budget. */
  page() {
    const n2 = this.data?.rowsPerGroup ?? DEFAULT_ROWS_PER_GROUP;
    return n2 > 0 ? n2 : DEFAULT_ROWS_PER_GROUP;
  }
  /**
   * How many rows this group may draw in total.
   *
   * List layout: one page, because there is no structure to hang a partial
   * listing on and the group-level row is the whole answer. Tree layout: the
   * cost ceiling, since the per-folder budget already limits each folder and
   * this only stops a group with a very large number of folders.
   */
  rowLimit(group) {
    const base = this.page() * (this.data?.treeView ? GROUP_PAGES_CEILING : 1);
    return this.groupLimits.get(group) ?? base;
  }
  /** Files drawn inside one tree folder before it offers the rest. */
  folderLimit(key) {
    return this.folderLimits.get(key) ?? this.page();
  }
  /**
   * The files directly inside one tree folder, up to that folder's page, and
   * the control that adds the next page.
   *
   * The control is a row of the file list, indented with the files it belongs
   * to, because that is where the user is looking when a folder stops short.
   * `depth` is the folder's own depth; `-1` means the group's root, whose files
   * sit at depth 0.
   */
  renderFolderItems(list, group, key, items, depth) {
    const limit = this.folderLimit(key);
    let shown = 0;
    for (const it of items) {
      if (shown >= limit) break;
      if (!this.hasRowBudget(group)) return;
      this.renderRow(list, group, it, depth + 1);
      shown += 1;
    }
    if (shown >= items.length) return;
    const rest = items.length - shown;
    const row = list.createDiv({
      cls: `ngb-sv-file ngb-sv-more-children ngb-ind-${Math.min(Math.max(depth + 1, 1), 6)}`
    });
    row.createSpan({ text: `${shown}/${items.length} files \u2022 Tap for more` });
    row.setAttribute(
      "aria-label",
      `Showing ${shown} of ${items.length} files here; tap to show ${Math.min(rest, this.page())} more`
    );
    row.addEventListener("click", (e) => {
      e.stopPropagation();
      this.folderLimits.set(key, shown + this.page());
      this.render();
    });
  }
  hasRowBudget(group) {
    return this.drawn < this.rowLimit(group);
  }
  /**
   * The "N of M shown" row, at the end of the group in BOTH layouts. Tree
   * layout flattens files into a path tree, so there is no "after this folder"
   * to hang it under; the same place in both is what keeps the two layouts
   * answering alike.
   */
  renderRowOverflow(list, group, items) {
    if (this.data?.treeView && this.drawn < this.rowLimit(group)) return;
    const total = groupFileCount(items, this.data?.untrackedChildren);
    const shown = this.drawn;
    if (shown >= total) return;
    const page = this.data?.rowsPerGroup ?? DEFAULT_ROWS_PER_GROUP;
    const rest = total - shown;
    const row = list.createDiv({ cls: "ngb-sv-empty ngb-sv-more-children" });
    row.createSpan({ text: `${shown}/${total} rows \u2022 Tap for more` });
    row.setAttribute(
      "aria-label",
      `Showing ${shown} rows of ${total} files in this group; tap to show ${Math.min(rest, page)} more`
    );
    row.setAttribute("aria-label", `Show more rows in this group`);
    row.addEventListener("click", (e) => {
      e.stopPropagation();
      this.groupLimits.set(group, shown + page);
      this.render();
    });
  }
  /**
   * One action column, used by folder rows AND group headers so both mirror
   * the file rows slot for slot ([open] [stage/unstage] [discard] plus the
   * count column). `null` renders an invisible placeholder that keeps the
   * column width without being focusable or clickable.
   */
  slotFactory(acts) {
    return (icon, tooltip, cb, warn = false) => {
      const b = acts.createEl("button", {
        cls: `clickable-icon ngb-sv-icon${warn ? " ngb-sv-icon-warn" : ""}${icon === null ? " ngb-slot-inactive" : ""}`
      });
      if (icon === null) {
        (0, import_obsidian11.setIcon)(b, "circle");
        b.setAttribute("aria-hidden", "true");
        b.tabIndex = -1;
        return;
      }
      b.setAttribute("aria-label", tooltip ?? "");
      (0, import_obsidian11.setIcon)(b, icon);
      b.addEventListener("click", (e) => {
        e.stopPropagation();
        cb?.();
      });
    };
  }
  /** Tree layout: group items nested under collapsible folder rows. */
  renderTreeItems(list, group, items) {
    let expanded = items;
    if (group === "untracked") {
      expanded = [];
      for (const it of items) {
        const children = this.data?.untrackedChildren?.[it.path];
        if (it.path.endsWith("/") && children && children.length > 0) {
          for (const c of children) expanded.push({ path: c, code: "?" });
        } else {
          expanded.push(it);
        }
      }
    }
    const tree = buildPathTree(expanded, (i) => i.path);
    this.renderFolderItems(list, group, `${group}:`, tree.rootItems, -1);
    for (const f of tree.folders) {
      if (!this.hasRowBudget(group)) return;
      this.renderFolderNode(list, group, f, 0);
    }
  }
  renderFolderNode(list, group, node, depth) {
    this.drawn += 1;
    const rowEl = list.createDiv({ cls: `ngb-sv-file ngb-ind-${Math.min(depth, 6)}` });
    const key = `${group}:${node.path}`;
    const collapsed = this.collapsedDirs.has(key);
    const main = rowEl.createDiv({ cls: "ngb-sv-file-main" });
    const chev = main.createSpan({ cls: "ngb-sv-chevron ngb-sv-row-chevron" });
    (0, import_obsidian11.setIcon)(chev, collapsed ? "chevron-right" : "chevron-down");
    main.createSpan({ cls: "ngb-sv-file-name ngb-sv-folder-name", text: `${node.name}/` });
    main.addEventListener("click", () => {
      if (collapsed) this.collapsedDirs.delete(key);
      else this.collapsedDirs.add(key);
      this.render();
    });
    const busy = this.data?.runningAction;
    const hit = isRowAffected(this.data?.runningPath, `${node.path}/`);
    if (hit && (busy === "stage-file" || busy === "unstage-file" || busy === "discard-file")) {
      rowEl.addClass("ngb-sv-file-busy");
    }
    attachContextMenu(rowEl, (pos) => this.actions.fileMenu(node.path, group, pos));
    const slot = this.slotFactory(rowEl.createDiv({ cls: "ngb-sv-file-actions" }));
    for (const s of actionSlots("folder", group)) {
      slot(
        s.icon,
        s.tooltip,
        s.action ? () => this.actions.folderAction(group, node.path, s.action) : void 0,
        s.warn
      );
    }
    renderCountBadge(rowEl, node.count, (n2) => `${n2} files in ${node.path}/`);
    if (collapsed) return;
    this.renderFolderItems(list, group, key, node.items, depth);
    for (const ch of node.children) {
      if (!this.hasRowBudget(group)) return;
      this.renderFolderNode(list, group, ch, depth + 1);
    }
  }
  renderRow(list, group, it, depth) {
    this.drawn += 1;
    {
      const rowEl = list.createDiv({
        cls: depth === 0 ? "ngb-sv-file" : `ngb-sv-file ngb-ind-${Math.min(depth, 6)}`
      });
      const children = group === "untracked" && depth === 0 ? this.data?.untrackedChildren?.[it.path] : void 0;
      if (children && children.length > 0) {
        const chev = rowEl.createSpan({ cls: "ngb-sv-chevron ngb-sv-row-chevron" });
        (0, import_obsidian11.setIcon)(chev, this.collapsedDirs.has(it.path) ? "chevron-right" : "chevron-down");
        chev.setAttribute("aria-label", this.collapsedDirs.has(it.path) ? "Expand folder" : "Collapse folder");
        chev.addEventListener("click", (e) => {
          e.stopPropagation();
          if (this.collapsedDirs.has(it.path)) this.collapsedDirs.delete(it.path);
          else this.collapsedDirs.add(it.path);
          this.render();
        });
      }
      const main = rowEl.createDiv({ cls: "ngb-sv-file-main" });
      const kind = CHANGE_LABEL[it.code] ?? it.code;
      if (group === "conflicted") {
        const warn = main.createSpan({ cls: "ngb-conf-row-icon" });
        (0, import_obsidian11.setIcon)(warn, "alert-triangle");
        warn.setAttribute("aria-label", "Merge conflict");
      }
      const sub = submoduleAt(this.data?.submodules, it.path);
      if (sub) {
        const mark = main.createSpan({ cls: "ngb-sv-submodule-icon" });
        (0, import_obsidian11.setIcon)(mark, "package");
        mark.setAttribute("aria-label", `Submodule: ${describeSubmodule(sub)}`);
      }
      const name = main.createSpan({ cls: "ngb-sv-file-name", text: displayName(it.path) });
      name.setAttribute("aria-label", sub ? `${it.path} - submodule, ${describeSubmodule(sub)}` : `${it.path} - ${kind}`);
      if (it.origPath !== void 0 && it.origPath !== it.path) {
        const from = main.createSpan({ cls: "ngb-sv-file-from", text: `\u2190 ${displayName(it.origPath)}` });
        from.setAttribute("aria-label", `moved from ${it.origPath}`);
        revealOnTap(from, describeMove(it.origPath, it.path), { align: "left" });
      }
      const isDir = it.path.endsWith("/");
      if (group === "conflicted") {
        main.addEventListener("click", (ev) => {
          const r = rowEl.getBoundingClientRect();
          this.actions.openConflict(it.path, { x: ev.clientX || r.left, y: ev.clientY || r.bottom });
        });
      } else if (sub) {
        main.addEventListener("click", (ev) => {
          const r = rowEl.getBoundingClientRect();
          this.actions.fileMenu(it.path, group, { x: ev.clientX || r.left, y: ev.clientY || r.bottom });
        });
      } else if (group === "untracked" || isDir) {
        main.addEventListener("click", () => this.actions.openFile(it.path));
      } else {
        main.addEventListener("click", () => this.actions.openDiff(it.path, group));
      }
      attachContextMenu(rowEl, (pos) => this.actions.fileMenu(it.path, group, pos));
      if (import_obsidian11.Platform.isMobile && this.actions.showChangeWords()) {
        main.createSpan({ cls: "ngb-sv-file-kind", text: kind });
      }
      const acts = rowEl.createDiv({ cls: "ngb-sv-file-actions" });
      const act = (icon, tooltip, cb, warn = false, spinning = false) => {
        const b = acts.createEl("button", {
          cls: `clickable-icon ngb-sv-icon${warn ? " ngb-sv-icon-warn" : ""}${spinning ? " ngb-anim-pulse ngb-sv-icon-active" : ""}`
        });
        b.setAttribute("aria-label", tooltip);
        (0, import_obsidian11.setIcon)(b, icon);
        b.addEventListener("click", (e) => {
          e.stopPropagation();
          cb();
        });
      };
      const busy = this.data?.runningAction;
      const hit = isRowAffected(this.data?.runningPath, it.path);
      const rowBusy = hit && (busy === "stage-file" || busy === "unstage-file" || busy === "discard-file");
      if (rowBusy) rowEl.addClass("ngb-sv-file-busy");
      if (!it.path.endsWith("/")) {
        act("go-to-file", "Open file", () => this.actions.openFile(it.path));
      }
      if (group === "staged") {
        act("minus", "Unstage", () => this.actions.unstage(it.path), false, busy === "unstage-file" && hit);
      } else {
        act("plus", "Stage", () => this.actions.stage(it.path), false, busy === "stage-file" && hit);
      }
      if (group === "untracked") {
        act("trash", "Delete new file", () => this.actions.discard(it.path, group), true, busy === "discard-file" && hit);
      } else {
        act("undo-2", "Discard changes", () => this.actions.discard(it.path, group), true, busy === "discard-file" && hit);
      }
      const codeEl = rowEl.createSpan({
        cls: `ngb-sv-file-code ngb-code-${it.code}`,
        text: it.code
      });
      codeEl.setAttribute("aria-label", kind);
    }
  }
};
function entry(e, code) {
  return { path: e.path, code: code === "." ? "M" : code, origPath: e.origPath };
}
function isRowAffected(actionPath, rowPath) {
  if (!actionPath) return false;
  const a = actionPath.endsWith("/") ? actionPath.slice(0, -1) : actionPath;
  const r = rowPath.endsWith("/") ? rowPath.slice(0, -1) : rowPath;
  if (a === "") return false;
  return r === a || r.startsWith(a + "/");
}
function displayName(path) {
  const isDir = path.endsWith("/");
  const trimmed = isDir ? path.slice(0, -1) : path;
  const i = trimmed.lastIndexOf("/");
  const base = i >= 0 ? trimmed.slice(i + 1) : trimmed;
  const label2 = base === "" ? trimmed || path : base;
  return isDir ? `${label2}/` : label2;
}
function stateLabel(state, bridge = "") {
  switch (state) {
    case "clean":
      return "Clean";
    case "changed":
      return "Local changes";
    case "syncing":
      return "Working\u2026";
    case "waiting":
      return bridge === "git on this computer" ? "Waiting for git" : "Waiting for Termux";
    case "conflict":
      return "Conflict";
    case "error":
      return "Error";
    case "disabled":
      return "Disabled on this device";
    default:
      return state;
  }
}
function summaryToViewData(s, extra, state) {
  return {
    state,
    branch: s.detached ? "(detached)" : s.branch,
    ahead: s.ahead,
    behind: s.behind,
    staged: s.staged,
    unstaged: s.unstaged,
    untracked: s.untracked,
    untrackedChildren: s.untrackedChildren,
    conflicted: s.conflicted,
    ...extra
  };
}

// src/ui/gitMenu.ts
function menuHeader(scope) {
  if (scope.kind === "group") return null;
  const isDir = scope.kind === "folder";
  const trimmed = scope.path.endsWith("/") ? scope.path.slice(0, -1) : scope.path;
  const cut = trimmed.lastIndexOf("/");
  const base = cut >= 0 ? trimmed.slice(cut + 1) : trimmed;
  const name = scope.kind === "file-at-commit" ? `${base} @ ${scope.hash.slice(0, 8)}` : base;
  return {
    dir: cut >= 0 ? trimmed.slice(0, cut) : "",
    name: isDir ? `${name}/` : name
  };
}
function suffix(scope) {
  return scope.kind === "folder" || scope.kind === "group" ? ` (${scope.count})` : "";
}
function noun(scope) {
  if (scope.kind === "folder") return " in folder";
  return scope.kind === "group" ? " in group" : "";
}
function buildMenuEntries(scope, f) {
  if (scope.kind === "file-at-commit") {
    const out3 = [
      { action: "open-diff-at-commit", title: "Open this commit's diff", icon: "file-diff" }
    ];
    if (scope.code !== "D") {
      out3.push({ action: "show-at-commit", title: "Show the file as of this commit", icon: "eye" });
      out3.push({
        action: "restore-after-commit",
        title: "Restore file to state after this commit",
        icon: "rotate-ccw",
        danger: true
      });
      if (scope.code === "M" || scope.code === "T") {
        out3.push({
          action: "restore-before-commit",
          title: "Restore file to state before this commit",
          icon: "rotate-ccw",
          danger: true
        });
      }
      out3.push({ action: "open-history", title: "Open file history", icon: "history" });
      if (f.remoteMappable === true) {
        out3.push({ action: "copy-remote-link", title: "Copy remote link", icon: "link" });
      }
    }
    out3.push({ action: "copy-path", title: "Copy path (from Vault folder)", icon: "copy" });
    if (f.absolutePathAvailable === true) {
      out3.push({ action: "copy-path-absolute", title: "Copy path (from system root)", icon: "copy" });
    }
    return out3;
  }
  const out2 = [];
  const single2 = scope.kind === "file";
  const bulk = !single2;
  const n2 = suffix(scope);
  const where = noun(scope);
  const empty = scope.kind !== "file" && scope.count === 0;
  if (!empty) {
    if (scope.group === "staged") {
      out2.push({ action: "unstage", title: `Git: Unstage${where}${n2}`, icon: "minus-circle" });
    } else if (scope.group === "unstaged" || scope.group === "untracked") {
      out2.push({ action: "stage", title: `Git: Stage${where}${n2}`, icon: "plus-circle" });
      out2.push({
        action: "discard",
        title: scope.group === "untracked" ? `Git: Delete new file${single2 ? "" : "s"}${where}${n2}` : `Git: Discard changes${where}${n2}`,
        // `trash` for content git never had, `undo-2` for a revert to the
        // committed version. The same pairing the panel's buttons use.
        icon: scope.group === "untracked" ? "trash" : "undo-2",
        danger: true
      });
    }
  }
  if (scope.group === "conflicted" && !empty) {
    out2.push({ action: "resolve-local", title: `Git: Keep local version${where}${n2}`, icon: "check", danger: true });
    out2.push({ action: "resolve-remote", title: `Git: Keep remote version${where}${n2}`, icon: "check-check", danger: true });
    if (scope.kind === "group") {
      out2.push({ action: "abort-merge", title: "Git: Abort merge", icon: "x-circle", danger: true });
    }
  }
  if (single2) {
    if (scope.group === "conflicted") {
      out2.push({ action: "open-conflict", title: "Open conflict view", icon: "alert-triangle" });
    } else {
      out2.push({ action: "open-diff", title: "Open diff", icon: "file-diff" });
    }
    out2.push({ action: "open-history", title: "Open file history", icon: "history" });
    out2.push({ action: "open-external", title: "Open in default app", icon: "external-link" });
  }
  if (scope.kind !== "group") {
    out2.push({ action: "copy-path", title: "Copy path (from Vault folder)", icon: "copy" });
    if (f.absolutePathAvailable === true) {
      out2.push({ action: "copy-path-absolute", title: "Copy path (from system root)", icon: "copy" });
    }
  }
  if (f.menuGitignore && !empty) {
    if (single2 && f.ignored) {
      out2.push({ action: "gitignore-remove", title: "Git: Remove from .gitignore", icon: "eye" });
    } else {
      out2.push({ action: "gitignore-add", title: `Git: Add to .gitignore${where}${n2}`, icon: "eye-off" });
    }
  }
  if (f.menuSparse && !empty) {
    if (single2 && f.sparseExcluded) {
      out2.push({ action: "sparse-remove", title: "Git: Show again (remove sparse exclusion)", icon: "eye" });
    } else {
      out2.push({
        action: "sparse-add",
        title: `Git: Hide on this device (sparse)${where}${n2}`,
        icon: "eye-off",
        danger: bulk
      });
    }
  }
  if (f.menuExclude && !empty) {
    if (single2 && f.excluded) {
      out2.push({ action: "exclude-remove", title: "Git: Remove from .git exclude", icon: "eye" });
    } else {
      out2.push({ action: "exclude-add", title: `Git: Add to .git exclude${where}${n2}`, icon: "eye-off" });
    }
  }
  if (f.untrack && single2 && (scope.group === "staged" || scope.group === "unstaged")) {
    out2.push({ action: "untrack", title: "Git: Stop tracking (keep the file)", icon: "eye-off", danger: true });
  }
  return out2;
}

// src/git/gitErrors.ts
function looksLikeObjectCorruption(stderr, stdout) {
  const s = `${stderr ?? ""}
${stdout ?? ""}`;
  return /object file .* is empty/i.test(s) || /unable to read (tree|sha1 file|object)/i.test(s) || /loose object .* is corrupt/i.test(s) || /(^|\n)error: (garbage|inflate)/i.test(s);
}
function needsTermuxCredentials(stderr, stdout) {
  const s = `${stderr ?? ""}
${stdout ?? ""}`;
  return /terminal prompts disabled/i.test(s) || /could not read (Username|Password)/i.test(s) || /Authentication failed for/i.test(s) || /Host key verification failed/i.test(s);
}
function looksLikeStaleLock(stderr, stdout) {
  const s = `${stderr ?? ""}
${stdout ?? ""}`;
  return /Unable to create '.*\.lock': File exists/i.test(s) || /Another git process seems to be running/i.test(s);
}
function needsGitIdentity(stderr, stdout) {
  const s = `${stderr ?? ""}
${stdout ?? ""}`;
  return /user\.(name|email)[^\n]*not configured/i.test(s) || /Please tell me who you are/i.test(s) || /unable to auto-detect email address/i.test(s);
}
function looksLikeUnrelatedHistories(stderr, stdout) {
  return /refusing to merge unrelated histories/i.test(`${stderr ?? ""}
${stdout ?? ""}`);
}
function looksLikeDubiousOwnership(stderr, stdout) {
  const s = `${stderr ?? ""}
${stdout ?? ""}`;
  return /dubious ownership/i.test(s) || /safe\.directory/i.test(s);
}
var PROGRESS = new RegExp(
  "^(" + [
    "Updating index flags",
    "Updating files",
    "Counting objects",
    "Compressing objects",
    "Receiving objects",
    "Resolving deltas",
    "Unpacking objects",
    "Filtering content",
    "Checking out files",
    "remote: (Counting|Compressing|Enumerating|Resolving|Total)"
  ].join("|") + ")"
);
function isNoise(line) {
  const t = line.trim();
  if (t === "") return true;
  if (PROGRESS.test(t)) return true;
  if (/^\d{1,3}% \(\d+\/\d+\)$/.test(t)) return true;
  return false;
}
function summarizeGitError(stderr, stdout, limit = 6) {
  const source = [stderr ?? "", stdout ?? ""].join("\n");
  const lines = source.split(/[\r\n]+/).map((l) => l.replace(/\s+$/, "")).filter((l) => !isNoise(l));
  const out2 = [];
  for (const l of lines) {
    if (!out2.includes(l)) out2.push(l);
    if (out2.length >= limit) break;
  }
  return out2;
}

// src/git/termuxCommands.ts
function termuxRepoPath(repoPathHint) {
  const repo = repoPathHint.trim().replace(/\/+$/, "");
  if (repo === "" || !repo.startsWith("/")) return null;
  return repo;
}
function enterRepo(repo) {
  return `cd "${repo}" && export GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=safe.directory GIT_CONFIG_VALUE_0="${repo}"`;
}
function identitySetupCommand(repoPathHint) {
  const repo = termuxRepoPath(repoPathHint);
  if (repo === null) return null;
  return `(${enterRepo(repo)} && read -p "user.name: " n && git config --local user.name "$n" && read -p "user.email: " e && git config --local user.email "$e" && git --no-pager config --local --name-only --get-regexp '^user\\.')`;
}
function safeDirectoryCommand(repoPathHint) {
  const repo = termuxRepoPath(repoPathHint);
  if (repo === null) return null;
  return `git config --global --add safe.directory "${repo}"`;
}
function dropGlobalCredHelperCommand() {
  return "git config --global --unset-all credential.helper";
}
var PROFILE_ID_RE = /^p-[0-9a-f]{8,32}$/;
var QUOTABLE_HTTPS = /^https:\/\/[A-Za-z0-9._~:/?#[\]@!&'()*+,;=%-]+$/;
function credentialsSetupCommand(opts) {
  const repo = termuxRepoPath(opts.repoPathHint);
  if (repo === null) return null;
  const fetch = `(${enterRepo(repo)} && git fetch)`;
  const url = opts.remoteUrl.trim();
  if (!QUOTABLE_HTTPS.test(url) || !PROFILE_ID_RE.test(opts.profileId)) return fetch;
  const credsFile = `$HOME/.config/native-git-bridge/creds/${opts.profileId}`;
  return `(${enterRepo(repo)} && git config --local --unset-all credential.helper; git config --local --add credential.helper '' && git config --local --add credential.helper "store --file=${credsFile}" && printf 'url=%s\\n\\n' "${url}" | git credential reject && git fetch)`;
}

// src/git/cloneRoute.ts
function manualCloneCommand(opts) {
  const vault = opts.vaultPath.trim().replace(/\/+$/, "");
  if (vault === "" || !vault.startsWith("/") || opts.profileId === "") return null;
  const dir = `${vault}/${opts.configDir}/plugins/native-git-bridge/runtime/clone-tmp/repo`;
  const extras = (opts.filter !== void 0 ? ` --filter=${opts.filter}` : "") + (opts.depth !== void 0 ? ` --depth ${opts.depth}` : "");
  const helper = `-c credential.helper= -c credential.helper="store --file=$HOME/.config/native-git-bridge/creds/${opts.profileId}"`;
  return `rm -rf "${dir}" && git clone --no-checkout --progress${extras} ${helper} -- "${opts.url}" "${dir}"`;
}
function cloneRoute(opts) {
  if (!opts.url.startsWith("https://")) return "companion";
  if (!opts.replaceExisting) return "termux";
  if (opts.credsConfigured === false) return "termux";
  return "companion";
}

// src/git/hunks.ts
function parseHunks(diff) {
  const out2 = [];
  let cur = null;
  for (const rawLine of diff.split("\n")) {
    const line = rawLine.replace(/\r$/, "");
    if (line.startsWith("@@")) {
      cur = { header: line, before: [], after: [] };
      out2.push(cur);
      continue;
    }
    if (cur === null) continue;
    if (line.startsWith("+++") || line.startsWith("---")) continue;
    const body = line.slice(1);
    if (line.startsWith("+")) cur.after.push(body);
    else if (line.startsWith("-")) cur.before.push(body);
    else if (line.startsWith(" ")) {
      cur.before.push(body);
      cur.after.push(body);
    }
  }
  return out2;
}
function restoreHunk(currentText, hunk) {
  const lines = currentText.split("\n");
  const already = indexOfBlock(lines, hunk.after);
  if (already >= 0) return { ok: true, text: currentText, changed: false };
  const at = indexOfBlock(lines, hunk.before);
  if (at < 0) return { ok: false, reason: "not-found" };
  const next = [...lines.slice(0, at), ...hunk.after, ...lines.slice(at + hunk.before.length)];
  return { ok: true, text: next.join("\n"), changed: true };
}
function indexOfBlock(lines, block2) {
  if (block2.length === 0) return -1;
  for (let i = 0; i + block2.length <= lines.length; i++) {
    let hit = true;
    for (let j = 0; j < block2.length; j++) {
      if (lines[i + j] !== block2[j]) {
        hit = false;
        break;
      }
    }
    if (hit) return i;
  }
  return -1;
}

// src/git/hunkPatch.ts
function buildHunkPatch(req) {
  const { path, hunk, selected } = req;
  const body = [];
  let oldCount = 0;
  let newCount = 0;
  let changes = 0;
  const end = (line) => line.cr ? "\r" : "";
  hunk.lines.forEach((line, i) => {
    const picked = selected === void 0 || selected.has(i);
    if (line.kind === "context") {
      body.push(` ${line.text}${end(line)}`);
      oldCount++;
      newCount++;
      return;
    }
    if (line.kind === "delete") {
      if (picked) {
        body.push(`-${line.text}${end(line)}`);
        oldCount++;
        changes++;
      } else {
        body.push(` ${line.text}${end(line)}`);
        oldCount++;
        newCount++;
      }
      return;
    }
    if (picked) {
      body.push(`+${line.text}${end(line)}`);
      newCount++;
      changes++;
    }
  });
  if (changes === 0) return null;
  const oldStart = hunk.lines.find((l) => l.oldNumber !== null)?.oldNumber ?? 1;
  const newStart = hunk.lines.find((l) => l.newNumber !== null)?.newNumber ?? 1;
  return [
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -${range(oldStart, oldCount)} +${range(newStart, newCount)} @@`,
    ...body,
    ""
  ].join("\n");
}
function range(start, count) {
  const s = count === 0 ? 0 : start;
  return count === 1 ? `${s}` : `${s},${count}`;
}
function selectableLines(hunk) {
  const out2 = [];
  hunk.lines.forEach((l, i) => {
    if (l.kind !== "context") out2.push(i);
  });
  return out2;
}
function selectionHasChanges(hunk, selected) {
  return hunk.lines.some((l, i) => l.kind !== "context" && selected.has(i));
}
function buildWholeFilePatch(path, before, after) {
  if (before === after) return null;
  const oldLines = splitKeepingShape(before);
  const newLines = splitKeepingShape(after);
  return [
    `--- a/${path}`,
    `+++ b/${path}`,
    `@@ -${range(1, oldLines.length)} +${range(1, newLines.length)} @@`,
    ...oldLines.map((l) => `-${l}`),
    ...newLines.map((l) => `+${l}`),
    ""
  ].join("\n");
}
function splitKeepingShape(text) {
  const lines = text.split("\n");
  if (lines.length > 0 && lines[lines.length - 1] === "") lines.pop();
  return lines;
}
function needsNoNewlineMarker(text) {
  return text !== "" && !text.endsWith("\n");
}

// src/git/restoreBlock.ts
async function restoreBlockInFile(path, hunk, io) {
  const current = await io.readFile(path);
  if (current === null) return { kind: "unreadable" };
  const out2 = restoreHunk(current, hunk);
  if (!out2.ok) return { kind: "stale" };
  if (!out2.changed) return { kind: "unchanged" };
  const patch = needsNoNewlineMarker(current) || needsNoNewlineMarker(out2.text) ? null : buildWholeFilePatch(path, current, out2.text);
  await io.writeFile(path, out2.text);
  if (patch === null) {
    return { kind: "restored", staged: false, reason: "no-newline" };
  }
  return await io.stagePatch(patch) ? { kind: "restored", staged: true } : { kind: "restored", staged: false, reason: "stage-failed" };
}
function describeRestore(outcome, shortHash) {
  switch (outcome.kind) {
    case "unreadable":
      return "This file cannot be edited here (binary or unreadable).";
    case "stale":
      return "That block no longer matches the current file, so it was not touched. Restore the whole file version instead.";
    case "unchanged":
      return "This block already matches that commit.";
    case "restored":
      if (outcome.staged) return `Restored one block from ${shortHash} and staged it.`;
      return outcome.reason === "no-newline" ? `Restored one block from ${shortHash}. Stage it from the git panel.` : `Restored one block from ${shortHash}, but staging it failed.`;
  }
}

// src/git/objectStats.ts
var FIELD_KEYS = {
  count: "looseCount",
  size: "looseKb",
  "in-pack": "inPackCount",
  packs: "packCount",
  "size-pack": "packKb",
  garbage: "garbageCount",
  "size-garbage": "garbageKb"
};
function parseCountObjects(raw) {
  const stats = {
    looseCount: 0,
    looseKb: 0,
    inPackCount: 0,
    packCount: 0,
    packKb: 0,
    garbageCount: 0,
    garbageKb: 0
  };
  for (const line of raw.split("\n")) {
    const m = /^([a-z-]+):\s*(\d+)\s*$/.exec(line.trim());
    if (!m) continue;
    const key = FIELD_KEYS[m[1]];
    if (key !== void 0) stats[key] = parseInt(m[2], 10);
  }
  return stats;
}
function totalKb(s) {
  return s.looseKb + s.packKb + s.garbageKb;
}
var OFFER_FLOOR_KB = 100 * 1024;
function decideStorageOffer(opts) {
  const { stats, blobKb, partial } = opts;
  if (partial && blobKb >= OFFER_FLOOR_KB) {
    return {
      reclaimKb: blobKb,
      reason: "packs hold file content the filter allows shedding"
    };
  }
  const wasted = stats.looseKb + stats.garbageKb;
  if (wasted >= OFFER_FLOOR_KB) {
    return {
      reclaimKb: wasted,
      reason: stats.garbageKb > stats.looseKb ? "leftover temporary files from an interrupted fetch" : "loose objects no branch, tag or reflog reaches"
    };
  }
  if (stats.packCount >= 3 && stats.packKb >= 5 * OFFER_FLOOR_KB) {
    return {
      reclaimKb: stats.packKb,
      reason: `${stats.packCount} separate packs, which a repack merges into one`
    };
  }
  return null;
}
function maintenanceReportLines(s, rescueBranches, shallow = false) {
  const lines = [
    `Object database: ${formatSize(totalKb(s))} (${s.packCount} pack${s.packCount === 1 ? "" : "s"} ${formatSize(
      s.packKb
    )}, loose objects ${formatSize(s.looseKb)}).`,
    `Leftover temporary files: ${s.garbageCount === 0 ? "none" : `${s.garbageCount}, ${formatSize(s.garbageKb)}`}.`,
    "Cleanup removes stale temporary files and unreachable loose objects older than two weeks, then repacks everything reachable into one pack. Nothing any branch, tag, reflog or the index can reach is touched.",
    "The repack is the long step and needs free space roughly the size of the repacked history while it runs."
  ];
  if (shallow) {
    lines.push(
      "This repository keeps a SHALLOW history. On one device, a cleanup of a shallow repository was followed by objects going missing from its history: the cause is not established, and everything was recoverable from the remote because it had all been pushed. Push anything unpushed before running this here."
    );
  }
  if (rescueBranches.length > 0) {
    lines.push(
      `Rescue branch${rescueBranches.length === 1 ? "" : "es"} ${rescueBranches.join(
        ", "
      )} still keeps its objects reachable, so the space it holds is not freed until the backup is deleted.`
    );
  }
  return lines;
}
function maintenanceVerdict(before, after) {
  const freedKb = totalKb(before) - totalKb(after);
  if (freedKb <= 0) return `Nothing to free: the object database stays at ${formatSize(totalKb(after))}.`;
  const packs = `${after.packCount} pack${after.packCount === 1 ? "" : "s"} now`;
  const was = formatSize(totalKb(before));
  const now = formatSize(totalKb(after));
  if (was === now) return `Freed ${formatSize(freedKb)}; the object database stays at ${now} (${packs}).`;
  return `Freed ${formatSize(freedKb)}: ${was} down to ${now} (${packs}).`;
}

// src/ui/HistoryView.ts
var import_obsidian12 = require("obsidian");

// src/ui/laneGraph.ts
function assignLanes(commits) {
  const lanes = [];
  const rows = [];
  let laneCount = 0;
  const firstFree = () => {
    const free = lanes.indexOf(null);
    if (free !== -1) return free;
    lanes.push(null);
    return lanes.length - 1;
  };
  for (const commit of commits) {
    const incoming = [];
    lanes.forEach((expected, i) => {
      if (expected === commit.hash) incoming.push(i);
    });
    const lane = incoming.length > 0 ? incoming[0] : firstFree();
    for (const i of incoming) lanes[i] = null;
    const through = [];
    lanes.forEach((expected, i) => {
      if (expected !== null && i !== lane) through.push(i);
    });
    const outgoing = [];
    const parents = [...new Set(commit.parents)].filter((p) => p !== "" && p !== commit.hash);
    parents.forEach((parent, n2) => {
      let target;
      if (n2 === 0) {
        target = lane;
        lanes[lane] = parent;
      } else {
        const waiting = lanes.indexOf(parent);
        target = waiting !== -1 ? waiting : firstFree();
        lanes[target] = parent;
      }
      if (!outgoing.includes(target)) outgoing.push(target);
    });
    rows.push({ lane, through, incoming, outgoing });
    laneCount = Math.max(laneCount, lane + 1, ...through.map((i) => i + 1), ...outgoing.map((i) => i + 1));
    while (lanes.length > 0 && lanes[lanes.length - 1] === null) lanes.pop();
  }
  return { rows, laneCount };
}
var LANE_PITCH = 9;
var LANE_DOT_RADIUS = 2.75;
var LANE_PAD = 4;
var BEND = 12;
function laneX(lane) {
  return LANE_PAD + lane * LANE_PITCH + LANE_PITCH / 2;
}
function laneColumnWidth(laneCount) {
  return laneCount === 0 ? 0 : LANE_PAD * 2 + laneCount * LANE_PITCH;
}
var n = (v) => String(Math.round(v * 100) / 100);
function rowStrokes(row, box) {
  const out2 = [];
  const x = laneX(row.lane);
  for (const lane of row.through) {
    out2.push({ lane, kind: "through", d: `M${n(laneX(lane))} ${n(box.top)}V${n(box.bottom)}` });
  }
  for (const lane of row.incoming) {
    if (lane === row.lane) {
      out2.push({ lane, kind: "in", d: `M${n(x)} ${n(box.top)}V${n(box.dot)}` });
      continue;
    }
    const from = laneX(lane);
    const start = Math.max(box.top, box.dot - BEND);
    out2.push({
      lane,
      kind: "in",
      d: `M${n(from)} ${n(box.top)}V${n(start)}Q${n(from)} ${n(box.dot)} ${n(x)} ${n(box.dot)}`
    });
  }
  for (const lane of row.outgoing) {
    if (lane === row.lane) {
      out2.push({ lane, kind: "out", d: `M${n(x)} ${n(box.dot)}V${n(box.bottom)}` });
      continue;
    }
    const to = laneX(lane);
    const end = Math.min(box.bottom, box.dot + BEND);
    out2.push({
      lane,
      kind: "out",
      d: `M${n(x)} ${n(box.dot)}Q${n(to)} ${n(box.dot)} ${n(to)} ${n(end)}V${n(box.bottom)}`
    });
  }
  return out2;
}
var LANE_COLORS = 6;
function parseRefLabels(decoration, remotes = ["origin"]) {
  const out2 = [];
  for (const raw of decoration.split(", ")) {
    const part = raw.trim();
    if (part === "") continue;
    if (part === "HEAD") {
      out2.push({ name: "HEAD", kind: "head" });
    } else if (part.startsWith("HEAD -> ")) {
      out2.push({ name: part.slice(8), kind: "head" });
    } else if (part.startsWith("tag: ")) {
      out2.push({ name: part.slice(5), kind: "tag" });
    } else if (remotes.some((r) => part.startsWith(`${r}/`))) {
      if (!part.endsWith("/HEAD")) out2.push({ name: part, kind: "remote" });
    } else {
      out2.push({ name: part, kind: "branch" });
    }
  }
  return out2;
}
var PENDING_MERGE = "merge-in-progress";
function pendingLanes(commits, rows, head, mergeHead) {
  const out2 = [];
  const open = /* @__PURE__ */ new Map();
  commits.forEach((commit, i) => {
    const row = rows[i];
    if (commit.hash === PENDING_MERGE) {
      out2.push(/* @__PURE__ */ new Map());
      commit.parents.forEach((parent, n2) => {
        const lane = row.outgoing[n2];
        if (lane === void 0) return;
        if (parent === head) open.set(lane, { side: "mine", until: head });
        else if (parent === mergeHead) open.set(lane, { side: "theirs", until: mergeHead });
      });
      return;
    }
    out2.push(new Map([...open].map(([lane, v]) => [lane, v.side])));
    for (const [lane, v] of [...open]) if (v.until === commit.hash) open.delete(lane);
  });
  return out2;
}

// src/ui/HistoryView.ts
var NGB_HISTORY_VIEW = "native-git-bridge-history";
var NGB_HISTORY_ICON = "history";
var HistoryView = class extends import_obsidian12.ItemView {
  constructor(leaf, actions) {
    super(leaf);
    this.actions = actions;
    this.entries = [];
    this.skip = 0;
    this.pageSize = 30;
    this.exhausted = false;
    this.loading = false;
    this.expanded = /* @__PURE__ */ new Set();
    /** Collapsed folder nodes in tree layout, keyed "<hash>:<folderPath>". */
    this.collapsedDirs = /* @__PURE__ */ new Set();
    /** Extra rows per commit hash for the current view. */
    this.extraRows = /* @__PURE__ */ new Map();
    this.listEl = null;
    this.moreBtn = null;
    /** The scrolling middle of the panel; the head and the bottom bar do not move. */
    this.bodyEl = null;
    /** Scroll offset carried across shell rebuilds (layout toggle, re-render). */
    this.savedScroll = 0;
    /** State line in the strip, mirroring the status panel's. */
    this.progressEl = null;
    this.progressDetailEl = null;
    /** Keep a reference to Refresh so the animation follows the entire request. */
    this.refreshBtn = null;
    /**
     * Interval behind the in-list wait indicator. One per load, cleared when the
     * load ends: `registerInterval` ties an interval to the VIEW's lifetime, so
     * without this every refresh left another timer ticking into a detached node
     * until the panel was closed.
     */
    this.waitTicker = null;
    /**
     * Bumped by every `refresh()`. A load carries the epoch it started under, so
     * a page that arrives after a refresh can tell that it belongs to a list
     * which no longer exists and drop itself.
     */
    this.loadEpoch = 0;
    /**
     * A refresh asked for while a request was in flight, to be run when that
     * request answers. Two requests are never in flight at once: the panel has
     * one operation lock behind it, and a scope change in the branch graph has
     * to obey the same rule.
     */
    this.refreshQueued = false;
    /** The in-list wait indicator while one is showing; see `startWaiting`. */
    this.waitingEl = null;
    /**
     * Scroll the graph and commit rows together to keep their vertical positions
     * aligned.
     */
    this.graphEl = null;
    /** One element per loaded commit, in order; the graph measures them. */
    this.commitEls = [];
    this.graphObserver = null;
    this.graphFrame = null;
    /** The merge row on screen, when there is one; the drawing starts from it. */
    this.mergeShown = null;
    /** Said once per list: this runner cannot answer what the switches ask. */
    this.olderRunnerNoted = false;
  }
  getViewType() {
    return NGB_HISTORY_VIEW;
  }
  getDisplayText() {
    return "Native Git history";
  }
  getIcon() {
    return NGB_HISTORY_ICON;
  }
  async onOpen() {
    this.renderShell();
    await this.refresh();
  }
  /** Reload from the first page (also wired to external refreshes). */
  async refresh() {
    this.loadEpoch += 1;
    this.entries = [];
    this.skip = 0;
    this.exhausted = false;
    this.waitingEl = null;
    this.renderShell();
    this.savedScroll = 0;
    if (this.loading) {
      this.refreshQueued = true;
      this.startWaiting();
      return;
    }
    await this.loadMore();
  }
  /** Redraw from the already-loaded commits (layout toggles; no round trip). */
  rerender() {
    this.renderShell();
    this.noteOlderRunner(this.entries);
    this.renderMergeRow();
    for (const e of this.entries) this.renderCommit(e);
    if (this.moreBtn && this.entries.length > 0 && !this.exhausted) this.moreBtn.show();
    this.restoreScroll();
    this.scheduleGraph();
  }
  renderShell() {
    const c = this.contentEl;
    this.savedScroll = this.bodyEl?.scrollTop ?? this.savedScroll;
    c.empty();
    c.addClass("ngb-status-view", "ngb-history-view");
    const headEl = c.createDiv({ cls: "ngb-sv-head" });
    const body = c.createDiv({ cls: "ngb-sv-body" });
    const footBar = c.createDiv({ cls: "ngb-sv-footbar" });
    this.bodyEl = body;
    const mobile = import_obsidian12.Platform.isPhone;
    const bar = (mobile ? footBar : headEl).createDiv({ cls: "ngb-sv-toolbar" });
    const refreshBtn = bar.createEl("button", { cls: "clickable-icon ngb-sv-icon" });
    refreshBtn.setAttribute("aria-label", "Refresh history");
    (0, import_obsidian12.setIcon)(refreshBtn, "refresh-cw");
    refreshBtn.addEventListener("click", () => void this.refresh());
    this.refreshBtn = refreshBtn;
    const g = this.actions.graph;
    const switches = [];
    const switchBtn = (icon, on, label2, toggle) => {
      switches.push([icon, on, label2, toggle]);
    };
    const drawSwitch = (row, icon, on, label2, toggle) => {
      const btn = row.createEl("button", { cls: "clickable-icon ngb-sv-icon ngb-hist-switch" });
      btn.setAttribute("aria-label", label2);
      btn.setAttribute("aria-pressed", on ? "true" : "false");
      btn.toggleClass("ngb-sv-icon-active", on);
      (0, import_obsidian12.setIcon)(btn, icon);
      btn.addEventListener("click", toggle);
    };
    switchBtn("git-fork", g.on(), g.on() ? "Branch graph: on" : "Branch graph: off", () => g.toggle());
    switchBtn(
      "layers",
      g.allBranches(),
      g.allBranches() ? "All branches (tap for the current branch only)" : "Current branch only (tap for all branches)",
      () => g.toggleAllBranches()
    );
    switchBtn(
      "cloud",
      g.remotes(),
      g.remotes() ? "Local and remote branches (tap for local only)" : "Local branches only (tap to add the remote's)",
      () => g.toggleRemotes()
    );
    const strip2 = headEl.createDiv({ cls: "ngb-sv-strip" });
    const stripLeft = strip2.createDiv({ cls: "ngb-sv-strip-left" });
    this.progressEl = stripLeft.createSpan({ cls: "ngb-sv-progress-text" });
    this.progressEl.addClass("ngb-sv-progress-tap");
    this.progressEl.setAttribute("aria-label", "Show what Termux is doing");
    this.progressEl.addEventListener("click", () => this.actions.openOutput());
    const stripRight = strip2.createDiv({ cls: "ngb-sv-strip-right" });
    const treeBtn = stripRight.createEl("button", { cls: "clickable-icon ngb-sv-icon" });
    const treeOn = this.actions.treeView();
    treeBtn.setAttribute("aria-label", treeOn ? "Tree layout (tap for list)" : "List layout (tap for tree)");
    (0, import_obsidian12.setIcon)(treeBtn, treeOn ? "folder-tree" : "list");
    treeBtn.addEventListener("click", () => this.actions.toggleTree());
    const statusBtn = stripRight.createEl("button", { cls: "clickable-icon ngb-sv-icon" });
    statusBtn.setAttribute("aria-label", "Git panel");
    (0, import_obsidian12.setIcon)(statusBtn, "git-branch");
    statusBtn.addEventListener("click", () => this.actions.openStatusPanel());
    this.progressDetailEl = headEl.createDiv({ cls: "ngb-sv-progress-detail ngb-sv-progress-tap" });
    this.progressDetailEl.setAttribute("aria-label", "Show what Termux is doing");
    this.progressDetailEl.addEventListener("click", () => this.actions.openOutput());
    const switchRow = headEl.createDiv({ cls: "ngb-hist-switches" });
    for (const s of switches) drawSwitch(switchRow, ...s);
    const branchesBtn = switchRow.createEl("button", { cls: "clickable-icon ngb-sv-icon ngb-hist-branches" });
    branchesBtn.setAttribute("aria-label", "Branches (switch, create, merge, delete)");
    (0, import_obsidian12.setIcon)(branchesBtn, "git-compare");
    branchesBtn.addEventListener("click", () => g.openBranches());
    this.applyLoadingState();
    this.stopGraph();
    this.commitEls = [];
    this.mergeShown = null;
    this.olderRunnerNoted = false;
    if (g.on()) {
      const rows = body.createDiv({ cls: "ngb-hist-rows" });
      this.graphEl = rows.createDiv({ cls: "ngb-hist-graph" });
      this.listEl = rows.createDiv({ cls: "ngb-hist-list" });
      if (typeof ResizeObserver !== "undefined") {
        this.graphObserver = new ResizeObserver(() => this.scheduleGraph());
        this.graphObserver.observe(this.listEl);
      }
    } else {
      this.listEl = body.createDiv({ cls: "ngb-hist-list" });
    }
    const btns = body.createDiv({ cls: "ngb-buttons" });
    this.moreBtn = btns.createEl("button", { text: "Load more" });
    this.moreBtn.addEventListener("click", () => void this.loadMore());
    this.moreBtn.hide();
  }
  /**
   * The strip's state line and the refresh animation, both driven by `loading`.
   *
   * Called whenever `loading` changes rather than only at render time. An
   * indicator that keeps moving after the work stopped is worse than no
   * indicator: it says the runner is busy when it is not. The same rule applies
   * to a refused operation, where the animation must never start.
   *
   * "Idle" is the word the status panel uses, so the two panels do not describe
   * the same condition differently.
   */
  applyLoadingState() {
    if (this.refreshBtn) {
      this.refreshBtn.toggleClass("ngb-anim-spin", this.loading);
      this.refreshBtn.toggleClass("ngb-sv-icon-active", this.loading);
    }
    if (!this.progressEl) return;
    const p = this.actions.progressText();
    const running = this.loading || p !== "";
    this.progressEl.toggleClass("ngb-sv-progress-idle", !running);
    this.progressEl.setText(this.loading ? "Loading history\u2026" : p !== "" ? p : "Idle");
    if (this.progressDetailEl) {
      this.progressDetailEl.setText(p !== "" ? this.actions.progressDetail() : "");
    }
  }
  /**
   * The plugin's per-second tick. The state line reads `progressText()` only
   * when something re-renders it, so without this call the copy shown here
   * froze at whatever second the panel last drew itself.
   */
  updatePluginProgress() {
    this.applyLoadingState();
  }
  /**
   * Put the list back where it was. Called AFTER the commits are re-added:
   * setting scrollTop on a container that is still empty is a no-op, which is
   * how the layout toggle used to jump back to the newest commit.
   */
  restoreScroll() {
    if (this.bodyEl && this.savedScroll > 0) this.bodyEl.scrollTop = this.savedScroll;
  }
  async loadMore() {
    if (this.loading) return;
    const epoch = this.loadEpoch;
    this.loading = true;
    this.applyLoadingState();
    if (this.moreBtn) {
      this.moreBtn.disabled = true;
      this.moreBtn.setText("Loading\u2026");
    }
    const ticker = this.skip === 0 ? this.startWaiting() : null;
    const page = await this.actions.loadPage(this.skip, this.pageSize);
    this.loading = false;
    if (epoch !== this.loadEpoch) {
      if (this.refreshQueued) {
        this.refreshQueued = false;
        await this.loadMore();
      } else {
        this.stopWaiting(ticker);
        this.applyLoadingState();
      }
      return;
    }
    this.stopWaiting(ticker);
    this.applyLoadingState();
    if (this.moreBtn) {
      this.moreBtn.disabled = false;
      this.moreBtn.setText("Load more");
      this.moreBtn.show();
    }
    if (page === null) return;
    if (this.skip === 0 && page.length === 0) {
      this.listEl?.createEl("p", {
        cls: "ngb-settings-note",
        text: "No commits yet (or the repository is not reachable)."
      });
      this.moreBtn?.hide();
      return;
    }
    if (page.length < this.pageSize) {
      this.exhausted = true;
      this.moreBtn?.hide();
    }
    this.entries.push(...page);
    this.skip += page.length;
    this.noteOlderRunner(page);
    if (this.entries.length === page.length) this.renderMergeRow();
    for (const e of page) this.renderCommit(e);
    this.scheduleGraph();
  }
  /**
   * The merge that is not a commit yet, as a row above the newest commit: the
   * graph draws its two lines dashed, down to the two commits it will join.
   * Only with the graph on; without it the Git panel already says the same.
   */
  renderMergeRow() {
    this.mergeShown = null;
    const merge = this.actions.graph.merge();
    if (!this.listEl || !this.graphEl || merge === null) return;
    if (this.entries.length === 0 || this.entries[0].parents === void 0) return;
    this.mergeShown = { head: merge.head, mergeHead: merge.mergeHead };
    const wrap = this.listEl.createDiv({ cls: "ngb-hist-commit ngb-hist-merge" });
    this.commitEls.push(wrap);
    const header = wrap.createDiv({ cls: "ngb-sv-group-header ngb-hist-header" });
    const titles = header.createDiv({ cls: "ngb-hist-titles" });
    titles.createDiv({ cls: "ngb-hist-subject", text: "Merge in progress" });
    titles.createDiv({
      cls: "ngb-hist-meta",
      text: merge.conflicts === null ? "Tap to see what is left to resolve." : merge.conflicts === 0 ? "No conflicts left. Commit to finish it." : `${merge.conflicts} ${merge.conflicts === 1 ? "conflict" : "conflicts"}. Tap to resolve.`
    });
    header.setAttribute("aria-label", "Open the Git panel to finish the merge");
    header.addEventListener("click", () => this.actions.openStatusPanel());
  }
  /**
   * A runner from before the graph ignores the request for more and answers
   * with the plain log. The list is still right for the current branch, so it
   * is shown, with one line that says why the switches did nothing.
   */
  noteOlderRunner(page) {
    const g = this.actions.graph;
    if (this.olderRunnerNoted || !this.listEl) return;
    if (!(g.on() || g.allBranches() || g.remotes())) return;
    if (page.length === 0 || page[0].parents !== void 0) return;
    this.olderRunnerNoted = true;
    this.listEl.createEl("p", {
      cls: "ngb-settings-note ngb-hist-older-runner",
      text: "The Termux scripts on this device are older than the branch graph, so the list shows the current branch without it. Update them from the plugin's settings."
    });
  }
  stopGraph() {
    this.graphObserver?.disconnect();
    this.graphObserver = null;
    if (this.graphFrame !== null) window.cancelAnimationFrame(this.graphFrame);
    this.graphFrame = null;
    this.graphEl = null;
  }
  /** Draws on the next frame, once the rows have their final places. */
  scheduleGraph() {
    if (!this.graphEl || this.graphFrame !== null) return;
    this.graphFrame = window.requestAnimationFrame(() => {
      this.graphFrame = null;
      this.drawGraph();
    });
  }
  drawGraph() {
    const graph = this.graphEl;
    const list = this.listEl;
    if (!graph || !list) return;
    graph.empty();
    const merge = this.mergeShown;
    const commits = [
      ...merge ? [{ hash: PENDING_MERGE, parents: [merge.head, merge.mergeHead] }] : [],
      ...this.entries.map((e) => ({ hash: e.hash, parents: e.parents ?? [] }))
    ];
    const pending = merge ? pendingLanes(commits, assignLanes(commits).rows, merge.head, merge.mergeHead) : [];
    const drawable = this.entries.length > 0 && this.entries[0].parents !== void 0;
    const layout = drawable ? assignLanes(commits) : { rows: [], laneCount: 0 };
    const width = laneColumnWidth(layout.laneCount);
    graph.style.width = `${width}px`;
    if (width === 0) return;
    const height = list.offsetHeight;
    const svg = graph.createSvg("svg", {
      attr: {
        class: "ngb-hist-graph-svg",
        width,
        height,
        viewBox: `0 0 ${width} ${height}`
      }
    });
    layout.rows.forEach((row, i) => {
      const wrap = this.commitEls[i];
      const header = wrap?.firstElementChild;
      if (!wrap || !header?.instanceOf(HTMLElement)) return;
      const next = this.commitEls[i + 1];
      const box = {
        top: wrap.offsetTop,
        dot: header.offsetTop + header.offsetHeight / 2,
        bottom: next ? next.offsetTop : height
      };
      const mergeRow = merge !== null && i === 0;
      for (const stroke of rowStrokes(row, box)) {
        const side = mergeRow ? stroke.lane === row.outgoing[0] ? "mine" : "theirs" : stroke.kind === "out" ? void 0 : pending[i]?.get(stroke.lane);
        const extra = side === void 0 ? "" : side === "mine" ? " ngb-lane-pending" : " ngb-lane-pending ngb-lane-theirs";
        svg.createSvg("path", {
          attr: { class: `ngb-lane ngb-lane-${stroke.lane % LANE_COLORS}${extra}`, d: stroke.d }
        });
      }
      svg.createSvg("circle", {
        attr: {
          class: mergeRow ? "ngb-lane-dot ngb-lane-merge-dot" : `ngb-lane-dot ngb-lane-${row.lane % LANE_COLORS}`,
          cx: laneX(row.lane),
          cy: box.dot,
          r: mergeRow ? LANE_DOT_RADIUS + 0.75 : LANE_DOT_RADIUS
        }
      });
    });
  }
  async onClose() {
    this.stopGraph();
  }
  /**
   * The in-list wait indicator. One per panel, reused rather than duplicated:
   * a refresh that has to wait for a request in flight puts it there, and the
   * load that follows finds it already showing instead of adding a second.
   *
   * `refresh()` clears the field, because `renderShell` throws the element away
   * with the rest of the list.
   */
  startWaiting() {
    if (!this.listEl) return null;
    if (this.waitingEl === null) {
      this.waitingEl = this.listEl.createDiv({ cls: "ngb-filehist-waiting" });
    }
    return this.renderWaiting(this.waitingEl, "Loading history");
  }
  /** Takes the indicator down, unless a later wait has taken it over. */
  stopWaiting(id) {
    if (id !== null && id !== this.waitTicker) return;
    this.waitingEl?.remove();
    this.waitingEl = null;
    this.stopWaitTicker(id);
  }
  /** "The runner is working" indicator, identical in all four panels. */
  renderWaiting(el, what) {
    el.empty();
    const spin = el.createSpan({ cls: "ngb-anim-spin ngb-sv-icon-active" });
    (0, import_obsidian12.setIcon)(spin, "refresh-cw");
    const text = el.createSpan({ cls: "ngb-settings-note" });
    const tick = () => {
      const p = this.actions.progressText();
      text.setText(p === "" ? `${what}\u2026` : p);
    };
    tick();
    this.stopWaitTicker();
    this.waitTicker = this.registerInterval(window.setInterval(tick, 500));
    return this.waitTicker;
  }
  /**
   * With an id, stops only while that wait still owns the ticker. A request
   * that finishes must not clear the indicator a later one is using: that is
   * how the panel came to show a spinner with a frozen progress line.
   */
  stopWaitTicker(id) {
    if (this.waitTicker === null) return;
    if (id !== void 0 && id !== null && id !== this.waitTicker) return;
    window.clearInterval(this.waitTicker);
    this.waitTicker = null;
  }
  renderCommit(e) {
    if (!this.listEl) return;
    const wrap = this.listEl.createDiv({ cls: "ngb-hist-commit" });
    this.commitEls.push(wrap);
    const header = wrap.createDiv({ cls: "ngb-sv-group-header ngb-hist-header" });
    const chevron = header.createSpan({ cls: "ngb-sv-chevron" });
    const open = this.expanded.has(e.hash);
    (0, import_obsidian12.setIcon)(chevron, open ? "chevron-down" : "chevron-right");
    const titles = header.createDiv({ cls: "ngb-hist-titles" });
    titles.createDiv({ cls: "ngb-hist-subject", text: e.subject || "(no subject)" });
    const labels = e.refs !== void 0 ? parseRefLabels(e.refs) : [];
    if (labels.length > 0) {
      const refs = titles.createDiv({ cls: "ngb-hist-refs" });
      for (const label2 of labels) {
        refs.createSpan({ cls: `ngb-hist-ref ngb-hist-ref-${label2.kind}`, text: label2.name });
      }
    }
    titles.createDiv({
      cls: "ngb-settings-note ngb-hist-meta",
      text: `${e.hash.slice(0, 8)} \xB7 ${e.date.slice(0, 16).replace("T", " ")} \xB7 ${e.author}`
    });
    renderCountBadge(header, e.files.length, (n2) => `${n2} files changed in ${e.hash.slice(0, 8)}`);
    const body = wrap.createDiv({ cls: "ngb-sv-list" });
    const renderBody = () => {
      body.empty();
      if (!this.expanded.has(e.hash)) return;
      const budget = this.fileBudget(e.hash);
      let drawn = 0;
      const room = () => drawn < budget;
      const draw = (f, depth) => {
        if (!room()) return;
        drawn += 1;
        this.renderFile(body, f, e, depth);
      };
      if (this.actions.treeView()) {
        const tree = buildPathTree(e.files, (f) => f.path);
        for (const f of tree.rootItems) draw(f, 0);
        for (const n2 of tree.folders) drawn = this.renderFolderNode(body, n2, e, 0, renderBody, drawn, budget);
      } else {
        for (const f of e.files) draw(f, 0);
      }
      if (e.files.length > drawn) this.renderMore(body, e, drawn, renderBody);
    };
    header.addEventListener("click", () => {
      if (this.expanded.has(e.hash)) this.expanded.delete(e.hash);
      else this.expanded.add(e.hash);
      (0, import_obsidian12.setIcon)(chevron, this.expanded.has(e.hash) ? "chevron-down" : "chevron-right");
      renderBody();
    });
    renderBody();
  }
  /** Collapsible folder row inside a commit's file tree. */
  /** Total row limit including expanded rows. */
  fileBudget(hash) {
    const page = Math.max(1, Math.floor(this.actions.rowsPerGroup()));
    return page + (this.extraRows.get(hash) ?? 0);
  }
  /**
   * "N of M shown", at the end of the commit's list.
   *
   * Placed where the list stops rather than in the header: the header already
   * carries the real total, and a control that explains a truncation belongs
   * where the truncation is visible.
   */
  renderMore(body, e, shown, rerenderBody) {
    const row = body.createDiv({ cls: "ngb-sv-file ngb-sv-more-children" });
    const main = row.createDiv({ cls: "ngb-sv-file-main" });
    main.createSpan({
      cls: "ngb-settings-note",
      text: `${shown} of ${e.files.length} shown: tap for more`
    });
    row.addEventListener("click", () => {
      const page = Math.max(1, Math.floor(this.actions.rowsPerGroup()));
      this.extraRows.set(e.hash, (this.extraRows.get(e.hash) ?? 0) + page);
      rerenderBody();
    });
  }
  renderFolderNode(body, node, e, depth, rerenderBody, drawn, budget) {
    const row = body.createDiv({ cls: `ngb-sv-file ngb-ind-${Math.min(depth, 6)}` });
    const key = `${e.hash}:${node.path}`;
    const collapsed = this.collapsedDirs.has(key);
    const main = row.createDiv({ cls: "ngb-sv-file-main" });
    const chev = main.createSpan({ cls: "ngb-sv-chevron ngb-sv-row-chevron" });
    (0, import_obsidian12.setIcon)(chev, collapsed ? "chevron-right" : "chevron-down");
    main.createSpan({ cls: "ngb-sv-file-name ngb-sv-folder-name", text: `${node.name}/` });
    main.addEventListener("click", () => {
      if (collapsed) this.collapsedDirs.delete(key);
      else this.collapsedDirs.add(key);
      rerenderBody();
    });
    const acts = row.createDiv({ cls: "ngb-sv-file-actions" });
    const spacer = acts.createEl("button", { cls: "clickable-icon ngb-sv-icon ngb-slot-inactive" });
    (0, import_obsidian12.setIcon)(spacer, "circle");
    spacer.setAttribute("aria-hidden", "true");
    spacer.tabIndex = -1;
    renderCountBadge(row, node.count, (n2) => `${n2} files in ${node.path}/`);
    if (collapsed) return drawn;
    for (const f of node.items) {
      if (drawn >= budget) return drawn;
      drawn += 1;
      this.renderFile(body, f, e, depth + 1);
    }
    for (const ch of node.children) {
      if (drawn >= budget) return drawn;
      drawn = this.renderFolderNode(body, ch, e, depth + 1, rerenderBody, drawn, budget);
    }
    return drawn;
  }
  renderFile(body, f, e, depth) {
    const row = body.createDiv({
      cls: depth === 0 ? "ngb-sv-file" : `ngb-sv-file ngb-ind-${Math.min(depth, 6)}`
    });
    const main = row.createDiv({ cls: "ngb-sv-file-main" });
    const name = main.createSpan({ cls: "ngb-sv-file-name", text: displayName2(f.path) });
    name.setAttribute("aria-label", `${f.path} @ ${e.hash.slice(0, 8)}`);
    if (f.origPath) {
      const from = main.createSpan({
        cls: "ngb-settings-note ngb-hist-rename",
        text: `\u2190 ${displayName2(f.origPath)}`
      });
      from.setAttribute("aria-label", `moved from ${f.origPath}`);
      revealOnTap(from, describeMove(f.origPath, f.path), { align: "left" });
    }
    main.addEventListener("click", () => this.actions.openDiffAtCommit(f, e));
    attachContextMenu(row, (pos) => this.actions.fileMenu(f, e, pos));
    const acts = row.createDiv({ cls: "ngb-sv-file-actions" });
    const openBtn = acts.createEl("button", { cls: "clickable-icon ngb-sv-icon" });
    openBtn.setAttribute("aria-label", "Open file (current version)");
    (0, import_obsidian12.setIcon)(openBtn, "go-to-file");
    openBtn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this.actions.openFile(f.path);
    });
    const codeEl = row.createSpan({ cls: `ngb-sv-file-code ngb-code-${f.code}`, text: f.code });
    codeEl.setAttribute("aria-label", f.code);
  }
  /** Number of loaded commits (used by tests and diagnostics). */
  get loadedCount() {
    return this.entries.length;
  }
  get isExhausted() {
    return this.exhausted;
  }
};
function displayName2(path) {
  const i = path.lastIndexOf("/");
  return i >= 0 ? path.slice(i + 1) : path;
}

// src/ui/DiffView.ts
var import_obsidian13 = require("obsidian");

// src/git/inlineDiff.ts
var INLINE_DIFF_TOKEN_LIMIT = 400;
var INLINE_DIFF_CHAR_LIMIT = 300;
function tokenizeLine(line) {
  return line.match(/[\p{L}\p{N}_]+|\s+|[^\p{L}\p{N}_\s]/gu) ?? [];
}
function inlineDiff(before, after, unit = "word") {
  if (before === after) {
    return { before: single(before, "same"), after: single(after, "same") };
  }
  const a = tokenizeLine(before);
  const b = tokenizeLine(after);
  if (a.length > INLINE_DIFF_TOKEN_LIMIT || b.length > INLINE_DIFF_TOKEN_LIMIT) {
    return { before: single(before, "remove"), after: single(after, "add") };
  }
  const beforeRuns = new RunBuilder();
  const afterRuns = new RunBuilder();
  const emit = (g) => {
    if (g.removed === g.added) {
      beforeRuns.push("same", g.removed);
      afterRuns.push("same", g.added);
      return;
    }
    if (g.removed !== "") beforeRuns.push("remove", g.removed);
    if (g.added !== "") afterRuns.push("add", g.added);
  };
  for (const g of diffGroups(a, b)) {
    if (unit === "char" && refinable(g)) {
      for (const fine of diffGroups(characters(g.removed), characters(g.added))) emit(fine);
    } else {
      emit(g);
    }
  }
  return { before: beforeRuns.done(), after: afterRuns.done() };
}
function diffGroups(a, b) {
  const n2 = a.length;
  const m = b.length;
  const lcs = Array.from({ length: n2 + 1 }, () => new Array(m + 1).fill(0));
  for (let i2 = n2 - 1; i2 >= 0; i2--) {
    for (let j2 = m - 1; j2 >= 0; j2--) {
      lcs[i2][j2] = a[i2] === b[j2] ? lcs[i2 + 1][j2 + 1] + 1 : Math.max(lcs[i2 + 1][j2], lcs[i2][j2 + 1]);
    }
  }
  const out2 = [];
  let shared = "";
  let removed = "";
  let added = "";
  const flushChange = () => {
    if (removed === "" && added === "") return;
    out2.push({ removed, added });
    removed = added = "";
  };
  const flushShared = () => {
    if (shared === "") return;
    out2.push({ removed: shared, added: shared });
    shared = "";
  };
  let i = 0;
  let j = 0;
  while (i < n2 && j < m) {
    if (a[i] === b[j]) {
      flushChange();
      shared += a[i];
      i++;
      j++;
    } else if (lcs[i + 1][j] >= lcs[i][j + 1]) {
      flushShared();
      removed += a[i];
      i++;
    } else {
      flushShared();
      added += b[j];
      j++;
    }
  }
  flushShared();
  for (; i < n2; i++) removed += a[i];
  for (; j < m; j++) added += b[j];
  flushChange();
  return out2;
}
function refinable(g) {
  if (g.removed === "" || g.added === "") return false;
  return g.removed.length <= INLINE_DIFF_CHAR_LIMIT && g.added.length <= INLINE_DIFF_CHAR_LIMIT;
}
function characters(text) {
  return Array.from(text);
}
function pairLineBlocks(before, after, unit = "word") {
  const out2 = {
    before: new Array(before.length).fill(null),
    after: new Array(after.length).fill(null)
  };
  for (let k = 0; k < Math.min(before.length, after.length); k++) {
    const r = inlineDiff(before[k], after[k], unit);
    if (!worthHighlighting(r.before)) continue;
    out2.before[k] = r.before;
    out2.after[k] = r.after;
  }
  return out2;
}
function single(text, kind) {
  return text === "" ? [] : [{ text, kind }];
}
var RunBuilder = class {
  constructor() {
    this.runs = [];
  }
  push(kind, text) {
    const last = this.runs[this.runs.length - 1];
    if (last && last.kind === kind) last.text += text;
    else this.runs.push({ kind, text });
  }
  done() {
    return this.runs;
  }
};
function worthHighlighting(runs) {
  return runs.some((r) => r.kind === "same" && r.text.trim() !== "");
}

// src/git/unifiedDiff.ts
var HUNK_RE = /^@@+ -(\d+)(?:,\d+)?(?: -\d+(?:,\d+)?)* \+(\d+)(?:,\d+)? @@/;
function parseUnifiedDiff(diff, unit = "word") {
  const files = [];
  let file = null;
  let hunk = null;
  let oldNo = 0;
  let newNo = 0;
  let oldLeft = 0;
  let newLeft = 0;
  const insideHunk = () => hunk !== null && oldLeft + newLeft > 0;
  const ensureFile = () => {
    if (!file) {
      file = { path: "", hunks: [] };
      files.push(file);
    }
    return file;
  };
  const body = diff.endsWith("\n") ? diff.slice(0, -1) : diff;
  for (const raw of body.split("\n")) {
    const line = raw.replace(/\r$/, "");
    if (line.startsWith("diff --git ")) {
      file = { path: "", hunks: [] };
      files.push(file);
      hunk = null;
      oldLeft = newLeft = 0;
      continue;
    }
    const m = HUNK_RE.exec(line);
    if (m) {
      hunk = { header: line, lines: [] };
      ensureFile().hunks.push(hunk);
      oldNo = Number(m[1]);
      newNo = Number(m[2]);
      const counts = hunkCounts(line);
      oldLeft = counts.old;
      newLeft = counts.new;
      continue;
    }
    if (!insideHunk() && line.startsWith("+++ ")) {
      const p = line.slice(4).trim();
      ensureFile().path = p === "/dev/null" ? "" : p.replace(/^[abciwo]\//, "");
      continue;
    }
    if (hunk === null) continue;
    if (line.startsWith("\\")) continue;
    const cr = raw.endsWith("\r") ? { cr: true } : {};
    if (line.startsWith("+")) {
      hunk.lines.push({ kind: "insert", text: line.slice(1), oldNumber: null, newNumber: newNo++, ...cr });
      if (newLeft > 0) newLeft--;
    } else if (line.startsWith("-")) {
      hunk.lines.push({ kind: "delete", text: line.slice(1), oldNumber: oldNo++, newNumber: null, ...cr });
      if (oldLeft > 0) oldLeft--;
    } else if (line.startsWith(" ") || line === "") {
      hunk.lines.push({
        kind: "context",
        text: line.slice(1),
        oldNumber: oldNo++,
        newNumber: newNo++,
        ...cr
      });
      if (oldLeft > 0) oldLeft--;
      if (newLeft > 0) newLeft--;
    }
  }
  for (const f of files) for (const h of f.hunks) pairChangedLines(h.lines, unit);
  return files;
}
function hunkLineRange(hunk) {
  for (const side of ["new", "old"]) {
    const nums = hunk.lines.map((l) => side === "new" ? l.newNumber : l.oldNumber).filter((n2) => n2 !== null);
    if (nums.length > 0) return { side, from: Math.min(...nums), to: Math.max(...nums) };
  }
  return null;
}
function hunkCounts(header) {
  const m = /@@+ -(\d+)(?:,(\d+))?(?: -\d+(?:,\d+)?)* \+(\d+)(?:,(\d+))? @@/.exec(header);
  if (!m) return { old: 0, new: 0 };
  return {
    old: m[2] === void 0 ? 1 : Number(m[2]),
    new: m[4] === void 0 ? 1 : Number(m[4])
  };
}
function pairChangedLines(lines, unit) {
  let i = 0;
  while (i < lines.length) {
    if (lines[i].kind !== "delete") {
      i++;
      continue;
    }
    let d = i;
    while (d < lines.length && lines[d].kind === "delete") d++;
    let a = d;
    while (a < lines.length && lines[a].kind === "insert") a++;
    const dels = lines.slice(i, d);
    const adds = lines.slice(d, a);
    const runs = pairLineBlocks(
      dels.map((l) => l.text),
      adds.map((l) => l.text),
      unit
    );
    for (let k = 0; k < Math.min(dels.length, adds.length); k++) {
      const del = dels[k];
      const ins = adds[k];
      del.paired = true;
      ins.paired = true;
      const b = runs.before[k];
      const af = runs.after[k];
      if (b !== null && b !== void 0 && af !== null && af !== void 0) {
        del.runs = b;
        ins.runs = af;
      }
    }
    i = a > i ? a : i + 1;
  }
}

// src/git/sideBySide.ts
function pairHunkRows(lines) {
  const rows = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i].kind === "context") {
      rows.push({ left: i, right: i });
      i += 1;
      continue;
    }
    const removed = [];
    const added = [];
    while (i < lines.length && lines[i].kind === "delete") removed.push(i++);
    while (i < lines.length && lines[i].kind === "insert") added.push(i++);
    const n2 = Math.max(removed.length, added.length);
    for (let k = 0; k < n2; k++) rows.push({ left: removed[k] ?? null, right: added[k] ?? null });
  }
  return rows;
}
var SIDE_BY_SIDE_MIN_PX = 640;
function sideBySideFits(wanted, paneWidthPx) {
  return wanted && paneWidthPx >= SIDE_BY_SIDE_MIN_PX;
}

// src/ui/diffDom.ts
var NBSP = "\xA0";
function renderUnifiedDiff(parent, diff, opts = {}) {
  const wrapper = parent.createDiv({ cls: "d2h-wrapper" });
  let hunkIndex = 0;
  for (const file of parseUnifiedDiff(diff, opts.unit)) {
    const fileWrap = wrapper.createDiv({ cls: "d2h-file-wrapper" });
    const table = fileWrap.createDiv({ cls: "d2h-file-diff" }).createDiv({ cls: "d2h-code-wrapper" }).createEl("table", { cls: "d2h-diff-table" });
    const colgroup = table.createEl("colgroup");
    colgroup.createEl("col", { cls: "ngb-col-gutter" });
    colgroup.createEl("col");
    if (opts.sideBySide === true) {
      table.addClass("ngb-sbs");
      colgroup.createEl("col", { cls: "ngb-col-gutter" });
      colgroup.createEl("col");
    }
    const tbody = table.createEl("tbody", { cls: "d2h-diff-tbody" });
    for (const hunk of file.hunks) {
      renderHunkHeader(tbody, hunk.header, hunk, hunkIndex, opts);
      const pickable = new Set(selectableLines(hunk));
      if (opts.sideBySide === true) {
        const rows = pairHunkRows(hunk.lines);
        rows.forEach((row, r) => {
          const tr = tbody.createEl("tr");
          renderHalf(tr, hunk.lines, row.left, "old", hunkIndex, pickable, opts);
          renderHalf(tr, hunk.lines, row.right, "new", hunkIndex, pickable, opts);
          if (r === rows.length - 1) tr.addClass("ngb-hunk-end");
        });
        hunkIndex++;
        continue;
      }
      const last = hunk.lines.length - 1;
      hunk.lines.forEach((line, i) => {
        const tr = renderLine(tbody, line, hunkIndex, i, pickable.has(i) ? opts : {});
        if (i === last) tr.addClass("ngb-hunk-end");
      });
      hunkIndex++;
    }
  }
  return wrapper;
}
function renderHunkHeader(tbody, header, hunk, hunkIndex, opts) {
  const tr = tbody.createEl("tr", { cls: "ngb-hunk-start" });
  const cell = tr.createEl("td", { cls: "d2h-info" });
  cell.setAttribute("colspan", opts.sideBySide === true ? "4" : "2");
  cell.createDiv({ cls: "d2h-code-line", text: header });
  const bar = cell.createDiv({ cls: "ngb-hunk-bar" });
  if (opts.hunkBar) opts.hunkBar(bar, hunk, hunkIndex);
  else renderHunkRange(bar, hunk);
}
function renderHunkRange(bar, hunk) {
  const range2 = hunkLineRange(hunk);
  if (range2 === null) return;
  const text = range2.from === range2.to ? `${range2.from}` : `${range2.from}-${range2.to}`;
  const el = bar.createSpan({ cls: "ngb-hunk-range", text });
  el.setAttribute(
    "aria-label",
    range2.side === "new" ? `Lines ${text} of the file` : `Lines ${text} of the previous version`
  );
}
function renderLine(tbody, line, hunkIndex, lineIndex, opts) {
  const kindCls = line.kind === "insert" ? "d2h-ins" : line.kind === "delete" ? "d2h-del" : "d2h-cntx";
  const cls = line.paired === true ? `${kindCls} d2h-change` : kindCls;
  const tr = tbody.createEl("tr");
  const gutter = tr.createEl("td", { cls: `d2h-code-linenumber ${cls}` });
  const num1 = gutter.createDiv({
    cls: "line-num1",
    text: line.oldNumber === null ? "" : String(line.oldNumber)
  });
  const num2 = gutter.createDiv({
    cls: "line-num2",
    text: line.newNumber === null ? "" : String(line.newNumber)
  });
  if (opts.lineCheckbox) {
    const slot = line.oldNumber === null ? num1 : line.newNumber === null ? num2 : null;
    if (slot !== null) {
      const box = slot.createEl("input", { cls: "ngb-line-pick" });
      box.type = "checkbox";
      opts.lineCheckbox(box, hunkIndex, lineIndex);
    }
  }
  gutter.createSpan({
    cls: "d2h-code-line-prefix",
    text: line.kind === "insert" ? "+" : line.kind === "delete" ? "-" : NBSP
  });
  const code = tr.createEl("td", { cls }).createDiv({ cls: "d2h-code-line" });
  const ctn = code.createSpan({ cls: "d2h-code-line-ctn" });
  if (line.runs === void 0) ctn.setText(line.text);
  else renderInlineRuns(ctn, line.runs, line.kind === "insert" ? "after" : "before");
  return tr;
}
function renderHalf(tr, lines, index, side, hunkIndex, pickable, opts) {
  if (index === null) {
    tr.createEl("td", { cls: "d2h-code-linenumber d2h-emptyplaceholder" });
    tr.createEl("td", { cls: "d2h-emptyplaceholder" });
    return;
  }
  const line = lines[index];
  const kindCls = line.kind === "insert" ? "d2h-ins" : line.kind === "delete" ? "d2h-del" : "d2h-cntx";
  const cls = line.paired === true ? `${kindCls} d2h-change` : kindCls;
  const gutter = tr.createEl("td", { cls: `d2h-code-linenumber ${cls}` });
  const number = side === "old" ? line.oldNumber : line.newNumber;
  if (opts.lineCheckbox && line.kind !== "context" && pickable.has(index)) {
    const box = gutter.createEl("input", { cls: "ngb-line-pick" });
    box.type = "checkbox";
    opts.lineCheckbox(box, hunkIndex, index);
  }
  gutter.createDiv({ cls: side === "old" ? "line-num1" : "line-num2", text: number === null ? "" : String(number) });
  gutter.createSpan({
    cls: "d2h-code-line-prefix",
    text: line.kind === "insert" ? "+" : line.kind === "delete" ? "-" : NBSP
  });
  const ctn = tr.createEl("td", { cls }).createDiv({ cls: "d2h-code-line" }).createSpan({ cls: "d2h-code-line-ctn" });
  if (line.runs === void 0) ctn.setText(line.text);
  else renderInlineRuns(ctn, line.runs, line.kind === "insert" ? "after" : "before");
}
function renderInlineRuns(ctn, runs, side) {
  const mark = side === "after" ? "add" : "remove";
  for (const run of runs) {
    if (run.kind === "same") ctn.appendText(run.text);
    else if (run.kind === mark) ctn.createEl(side === "after" ? "ins" : "del", { text: run.text });
  }
}

// src/git/diffBudget.ts
var DOM_NODES_PER_LINE = 12;
var KB = 1024;
function describeDiffBudget(f) {
  if (f.hunksTotal === 0 || f.hunksShown >= f.hunksTotal) return null;
  const bytesPerLine = f.linesShown > 0 ? Math.max(1, f.limitBytes / f.linesShown) : 40;
  const estimatedLines = Math.round(f.totalBytes / bytesPerLine);
  const wantKb = Math.ceil(f.totalBytes / KB);
  const cappedByTransport = wantKb > DIFF_LIMIT_ABSOLUTE_MAX_KB;
  const overrideKb = Math.min(wantKb, DIFF_LIMIT_ABSOLUTE_MAX_KB);
  const shown = f.hunksShown === 0 ? `None of the ${f.hunksTotal} hunks fit in ${fmtKb(f.limitBytes)}` : `Showing ${f.hunksShown} of ${f.hunksTotal} hunks (${fmtKb(f.limitBytes)} limit)`;
  return {
    text: `${shown}. The whole diff is ${fmtKb(f.totalBytes)}.`,
    overrideLabel: cappedByTransport ? `Show as much as possible (${DIFF_LIMIT_ABSOLUTE_MAX_KB / KB} MB)` : "Show the whole diff",
    overrideKb,
    estimatedLines,
    cappedByTransport
  };
}
function overrideWarning(n2) {
  const nodes = n2.estimatedLines * DOM_NODES_PER_LINE;
  const lines = [
    `This diff is about ${n2.estimatedLines.toLocaleString()} lines, which the panel renders as roughly ${approx(nodes)} elements.`,
    "Building it can take a few seconds and the pane may scroll roughly afterwards. The limit in settings is unchanged; this applies to this diff only."
  ];
  if (n2.cappedByTransport) {
    lines.push(
      `The diff is larger than one request can carry, so even this shows only the first ${DIFF_LIMIT_ABSOLUTE_MAX_KB / KB} MB of it.`
    );
  }
  return lines;
}
function fmtKb(bytes) {
  if (bytes >= KB * KB) return `${(bytes / (KB * KB)).toFixed(1)} MB`;
  return `${Math.round(bytes / KB)} KB`;
}
function approx(n2) {
  if (n2 < 1e3) return String(n2);
  const rounded = n2 < 1e4 ? Math.round(n2 / 100) * 100 : Math.round(n2 / 1e3) * 1e3;
  return rounded.toLocaleString();
}

// src/git/hunkActions.ts
var STAGE = {
  action: "stage",
  label: "Stage hunk",
  selectedLabel: "Stage selected",
  target: "index",
  reverse: false,
  destructive: false
};
var UNSTAGE = {
  action: "unstage",
  label: "Unstage hunk",
  selectedLabel: "Unstage selected",
  target: "index",
  reverse: true,
  destructive: false
};
var DISCARD = {
  action: "discard",
  label: "Discard hunk",
  selectedLabel: "Discard selected",
  target: "worktree",
  reverse: true,
  destructive: true
};
function hunkActionsFor(from, to) {
  if (to === "INDEX") return [UNSTAGE];
  if (from === "INDEX" && to === "WORKTREE") return [STAGE, DISCARD];
  return [];
}
function supportsLineSelection(from, to) {
  return hunkActionsFor(from, to).length > 0;
}

// src/ui/DiffView.ts
var NGB_DIFF_VIEW = "native-git-bridge-diff";
function markInvisibles(root, selector = ".d2h-code-line-ctn") {
  for (const ctn of Array.from(root.querySelectorAll(selector))) {
    if (ctn.querySelector(".ngb-ws-glyph")) continue;
    const walker = ctn.ownerDocument.createTreeWalker(ctn, NodeFilter.SHOW_TEXT);
    const textNodes = [];
    for (let n2 = walker.nextNode(); n2 !== null; n2 = walker.nextNode()) textNodes.push(n2);
    for (const node of textNodes) {
      const text = node.nodeValue ?? "";
      if (!/[ \t\r]/.test(text)) continue;
      const frag = createFragment();
      for (const part of text.split(/([ \t\r]+)/)) {
        if (part === "") continue;
        if (/^[ \t\r]+$/.test(part)) {
          frag.createSpan({
            cls: "ngb-ws-glyph",
            text: part.replace(/ /g, "\xB7").replace(/\t/g, "\u2192").replace(/\r/g, "\u240D")
          });
        } else {
          frag.appendChild(ctn.ownerDocument.createTextNode(part));
        }
      }
      node.replaceWith(frag);
    }
  }
}
function gutterWidthCh(root) {
  let digits = 1;
  for (const el of Array.from(root.querySelectorAll(".line-num1, .line-num2"))) {
    const t = (el.textContent ?? "").trim();
    if (t.length > digits) digits = t.length;
  }
  return 2 * digits + 5;
}
function sizeGutter(box) {
  const host = box.closest(".ngb-diff-view") ?? box;
  const w = gutterWidthCh(box);
  host.style.setProperty("--ngb-diff-gutter-w", `${w}ch`);
  host.style.setProperty("--ngb-num-w", `${(w - 5) / 2}ch`);
}
var DiffView = class extends import_obsidian13.ItemView {
  constructor(leaf, actions) {
    super(leaf);
    this.actions = actions;
    this.state = null;
    /** Guards against a stale fetch rendering over a newer one. */
    this.loadSeq = 0;
    /** Interval behind the wait indicator; one per loaded diff. */
    this.waitTicker = null;
    /** Last fetched diff, cached so display toggles re-render without a Termux round trip. */
    this.lastResult = null;
    /**
     * Budget the user accepted for THIS diff, in KB. Reset whenever the pane is
     * pointed at a different diff, so an override never leaks to the next one.
     */
    this.overrideKb = null;
    /** Line-picking mode: off by default, reset whenever the diff is reloaded. */
    this.picking = false;
    /** Picked lines, as "<hunkIndex>:<lineIndex>": the coordinate buildHunkPatch takes. */
    this.picked = /* @__PURE__ */ new Set();
    /**
     * The same hunks parsed the other way, for restoring a block from a commit.
     * Rebuilt with every render, from the diff text the pane is showing.
     */
    this.restorableHunks = [];
    /**
     * Apply the display preferences to whatever is currently rendered. Kept
     * separate from rendering and idempotent, because the pane is REUSED for
     * every diff: a single "apply once, right after building the DOM" step
     * silently lost the glyphs whenever a later render, a re-attach or a
     * layout change replaced or re-measured that DOM.
     */
    /** The layout the body was last drawn in; a resize across the limit redraws it. */
    this.drawnSideBySide = false;
    this.layoutRecheck = null;
    this.navigation = true;
  }
  getViewType() {
    return NGB_DIFF_VIEW;
  }
  getDisplayText() {
    if (!this.state) return "Diff";
    const base = this.state.path.split("/").pop() ?? this.state.path;
    return `Diff: ${base}`;
  }
  getIcon() {
    return "file-diff";
  }
  getState() {
    return { ...this.state ?? {} };
  }
  async setState(state, result) {
    const s = state;
    if (s && typeof s.path === "string" && typeof s.from === "string" && typeof s.to === "string") {
      const changed = this.state === null || this.state.path !== s.path || this.state.from !== s.from || this.state.to !== s.to;
      this.state = {
        path: s.path,
        from: s.from,
        to: s.to,
        label: typeof s.label === "string" ? s.label : `${s.from} \u2192 ${s.to}`
      };
      if (changed) {
        this.overrideKb = null;
        if (!this.actions.keepLineSelection()) this.picking = false;
        this.picked.clear();
      }
      await this.loadAndRender();
    }
    return super.setState(state, result);
  }
  async loadAndRender() {
    const st = this.state;
    if (!st) return;
    const seq = ++this.loadSeq;
    const c = this.contentEl;
    c.empty();
    c.addClass("ngb-diff-view");
    const head = c.createDiv({ cls: "ngb-pane-path", text: `${st.path} \xB7 ${st.label}` });
    head.setAttribute("aria-label", `${st.path} \xB7 ${st.label}`);
    const box = c.createDiv({ cls: "ngb-diff-pane-body" });
    const ticker = this.renderWaiting(box.createDiv({ cls: "ngb-filehist-waiting" }));
    const res = await this.actions.loadDiff(st.path, st.from, st.to, this.overrideKb ?? void 0);
    this.stopWaitTicker(ticker);
    if (seq !== this.loadSeq) return;
    this.lastResult = res;
    this.renderBody(box, res);
  }
  /**
   * "The runner is working" indicator, identical to the file-history panel's.
   * Returns the ticker id so the wait that started it can stop it and nothing
   * else can.
   */
  renderWaiting(el) {
    const spin = el.createSpan({ cls: "ngb-anim-spin ngb-sv-icon-active" });
    (0, import_obsidian13.setIcon)(spin, "refresh-cw");
    const text = el.createSpan({ cls: "ngb-settings-note" });
    const tick = () => {
      const p = this.actions.progressText();
      text.setText(p === "" ? "Loading diff\u2026" : p);
    };
    tick();
    this.stopWaitTicker();
    this.waitTicker = this.registerInterval(window.setInterval(tick, 500));
    return this.waitTicker;
  }
  /**
   * With an id, stops only while that wait still owns the ticker. Same rule as
   * the two history panels: a request that finishes must not take down the
   * indicator a later one is using.
   */
  stopWaitTicker(id) {
    if (this.waitTicker === null) return;
    if (id !== void 0 && id !== null && id !== this.waitTicker) return;
    window.clearInterval(this.waitTicker);
    this.waitTicker = null;
  }
  renderBody(box, res) {
    this.contentEl.toggleClass("ngb-diff-wrap", this.actions.wrapLines());
    box.empty();
    if (res === null) {
      box.createEl("p", { cls: "ngb-warning", text: "Could not load the diff (see the error message)." });
      return;
    }
    if (res.diff.trim() === "") {
      box.createEl("p", { cls: "ngb-ok", text: "No differences." });
      const st = this.state;
      if (st) {
        const target = st.to === "WORKTREE" ? "WORKTREE" : st.to;
        const btns = box.createDiv({ cls: "ngb-buttons ngb-buttons-top" });
        const b = btns.createEl("button", {
          text: target === "WORKTREE" ? "Open the file" : "Show the file at this commit"
        });
        b.addEventListener("click", () => this.actions.openFileAt(st.path, target));
      }
      return;
    }
    this.restorableHunks = parseHunks(res.diff);
    const plans = hunkActionsFor(this.state?.from ?? "", this.state?.to ?? "");
    this.drawnSideBySide = this.sideBySideNow();
    renderUnifiedDiff(box, res.diff, {
      sideBySide: this.drawnSideBySide,
      unit: this.actions.inlineUnit(),
      hunkBar: (bar, hunk, i) => this.renderHunkBar(bar, hunk, i, plans),
      lineCheckbox: this.picking ? (b, hunkIndex, lineIndex) => {
        const key = `${hunkIndex}:${lineIndex}`;
        b.checked = this.picked.has(key);
        b.addEventListener("change", () => {
          if (b.checked) this.picked.add(key);
          else this.picked.delete(key);
          this.refreshHunkBars();
        });
      } : void 0
    });
    sizeGutter(box);
    this.renderBudgetNotice(box, res);
    this.applyDisplayPrefs();
    this.recheckLayoutSoon();
  }
  /**
   * One hunk's controls: its actions, which lines of the file it is, and the
   * toggle that switches the pane between whole-hunk and picked-lines.
   *
   * The toggle sits beside the actions rather than in the pane header because it
   * changes what those very buttons do, and a control that changes another
   * control belongs next to it. It used to be pushed to the far end with
   * `margin-left: auto`, which worked only in the wrapped layout: without
   * wrapping the table is as wide as the longest line of code, so "the far end"
   * was somewhere off the right of the horizontal scroller and the toggle could
   * not be reached at all. Every control now sits at the start of the row, in
   * the order it is used.
   */
  renderHunkBar(bar, hunk, hunkIndex, plans) {
    const selected = this.selectionFor(hunk, hunkIndex);
    const empty = this.picking && !selectionHasChanges(hunk, selected);
    for (const plan of plans) {
      const btn = bar.createEl("button", {
        cls: plan.destructive ? "ngb-hunk-btn mod-warning" : "ngb-hunk-btn",
        text: this.picking ? plan.selectedLabel : plan.label
      });
      btn.disabled = empty;
      btn.addEventListener("click", () => {
        void this.runHunkAction(plan, hunk, hunkIndex);
      });
    }
    const st = this.state;
    const restorable = this.restorableHunks[hunkIndex];
    if (plans.length === 0 && st && restorable && st.to !== "WORKTREE" && st.to !== "INDEX") {
      const b = bar.createEl("button", { cls: "ngb-hunk-btn" });
      (0, import_obsidian13.setIcon)(b.createSpan({ cls: "ngb-hunk-btn-icon" }), "rotate-ccw");
      b.createSpan({ text: "Restore this block" });
      b.setAttribute("aria-label", `Restore this block from ${st.to.slice(0, 8)}`);
      b.addEventListener("click", () => {
        void this.actions.restoreBlock(st.path, restorable, st.to);
      });
    }
    renderHunkRange(bar, hunk);
    if (!supportsLineSelection(this.state?.from ?? "", this.state?.to ?? "")) return;
    const toggle = bar.createEl("button", { cls: "ngb-hunk-btn ngb-hunk-pick-toggle" });
    const toggleLabel = this.picking ? "Select hunk" : "Select lines";
    toggle.setAttribute("aria-label", toggleLabel);
    (0, import_obsidian13.setIcon)(toggle.createSpan({ cls: "ngb-hunk-btn-icon" }), this.picking ? "square" : "list-checks");
    if (!import_obsidian13.Platform.isPhone) toggle.createSpan({ text: toggleLabel });
    toggle.addEventListener("click", () => {
      this.picking = !this.picking;
      this.picked.clear();
      const box = this.contentEl.querySelector(".ngb-diff-pane-body");
      if (box) this.renderBody(box, this.lastResult);
    });
  }
  /** Which lines of this hunk are picked. Whole hunk when not in picking mode. */
  selectionFor(hunk, hunkIndex) {
    if (!this.picking) return new Set(selectableLines(hunk));
    const out2 = /* @__PURE__ */ new Set();
    for (const i of selectableLines(hunk)) {
      if (this.picked.has(`${hunkIndex}:${i}`)) out2.add(i);
    }
    return out2;
  }
  /** Relabel and re-enable the bars after a checkbox changed, without rebuilding the diff. */
  refreshHunkBars() {
    const box = this.contentEl.querySelector(".ngb-diff-pane-body");
    if (!box || !this.lastResult) return;
    const hunks = parseUnifiedDiff(this.lastResult.diff).flatMap((f) => f.hunks);
    const bars = Array.from(box.querySelectorAll(".ngb-hunk-bar"));
    bars.forEach((bar, i) => {
      const hunk = hunks[i];
      if (!hunk) return;
      const empty = !selectionHasChanges(hunk, this.selectionFor(hunk, i));
      const actions = Array.from(bar.querySelectorAll(".ngb-hunk-btn")).filter(
        (b) => !b.hasClass("ngb-hunk-pick-toggle")
      );
      for (const b of actions) b.disabled = empty;
    });
  }
  /**
   * Build the patch for one hunk and send it. Reloads afterwards, because the
   * diff the pane is showing is exactly what the action changed.
   */
  async runHunkAction(plan, hunk, hunkIndex) {
    const st = this.state;
    if (!st) return;
    const selected = this.selectionFor(hunk, hunkIndex);
    const patch = buildHunkPatch({
      path: st.path,
      hunk,
      selected: this.picking ? selected : void 0
    });
    if (patch === null) return;
    if (plan.destructive && !await this.actions.confirmDiscard(selected.size)) return;
    if (!await this.actions.applyPatch(patch, plan.target, plan.reverse)) return;
    this.picked.clear();
    await this.loadAndRender();
  }
  /**
   * What the budget left out, and the one-tap way to get it.
   *
   * Placed after the diff rather than before it: the user came to read the
   * change, and a diff that fits says nothing here at all.
   */
  renderBudgetNotice(box, res) {
    const notice = describeDiffBudget({
      hunksShown: res.hunksShown,
      hunksTotal: res.hunksTotal,
      totalBytes: res.totalBytes,
      limitBytes: res.limitBytes,
      linesShown: box.querySelectorAll(".d2h-code-line-ctn").length
    });
    if (!notice) return;
    const wrap = box.createDiv({ cls: "ngb-warning ngb-diff-budget" });
    wrap.createDiv({ text: notice.text });
    if (notice.overrideLabel === null) return;
    const btn = wrap.createEl("button", { text: notice.overrideLabel });
    btn.addEventListener("click", () => {
      void (async () => {
        const kb = await this.actions.confirmLargerDiff(notice);
        if (kb === null) return;
        this.overrideKb = kb;
        await this.loadAndRender();
      })();
    });
  }
  /**
   * A pane that is opening has no width yet when its diff arrives, so the
   * first drawing is always one column, and Obsidian sends no resize for a
   * tab that simply becomes visible. Look again once the pane is laid out.
   */
  recheckLayoutSoon() {
    if (!this.actions.sideBySide() || this.drawnSideBySide) return;
    if (this.layoutRecheck !== null) window.clearTimeout(this.layoutRecheck);
    this.layoutRecheck = window.setTimeout(() => {
      this.layoutRecheck = null;
      this.applyDisplayPrefs();
    }, 150);
  }
  sideBySideNow() {
    return sideBySideFits(this.actions.sideBySide(), this.contentEl.clientWidth);
  }
  applyDisplayPrefs() {
    this.contentEl.toggleClass("ngb-diff-wrap", this.actions.wrapLines());
    const box = this.contentEl.querySelector(".ngb-diff-pane-body");
    if (!box) return;
    if (box.querySelector(".d2h-diff-table") !== null && this.sideBySideNow() !== this.drawnSideBySide) {
      this.renderBody(box, this.lastResult);
      return;
    }
    const wanted = this.actions.showInvisibles();
    const present = box.querySelector(".ngb-ws-glyph") !== null;
    if (wanted && !present) markInvisibles(box);
    else if (!wanted && present) this.renderBody(box, this.lastResult);
    else sizeGutter(box);
    this.applyColors();
  }
  /**
   * Custom colours (shared preference, off by default) are written as inline
   * CSS variables on the pane, which is the only way to beat the stylesheet's
   * own defaults on the same element. Turning the toggle off removes them, so
   * the theme takes over again with no reload.
   */
  applyColors() {
    const c = this.actions.colors();
    for (const name of DIFF_COLOR_VARS) {
      if (c && c[name]) this.contentEl.style.setProperty(name, c[name]);
      else this.contentEl.style.removeProperty(name);
    }
  }
  /** Re-render from the cached diff when a display preference changed. */
  refreshDisplay() {
    const box = this.contentEl.querySelector(".ngb-diff-pane-body");
    if (box) this.renderBody(box, this.lastResult);
    else this.applyDisplayPrefs();
  }
  /**
   * Obsidian calls this whenever the pane's size changes, including the first
   * time a reused pane becomes visible at its real width. Re-applying here is
   * what keeps wrapped lines inside the pane instead of measuring against the
   * width some earlier diff happened to be rendered at.
   */
  onResize() {
    this.applyDisplayPrefs();
  }
  async onOpen() {
    if (!this.state) {
      this.contentEl.createEl("p", { cls: "ngb-settings-note", text: "No diff selected." });
      return;
    }
    this.applyDisplayPrefs();
  }
};

// src/ui/ConflictView.ts
var import_obsidian14 = require("obsidian");

// src/git/conflictParser.ts
function markerLabel(line, marker) {
  if (line.startsWith(marker)) return line.slice(marker.length).trim();
  if (line.startsWith("-" + marker)) return line.slice(marker.length + 1).trim();
  return null;
}
var isDivider = (l) => l === "=======" || l === "-=======";
function parseConflictFile(content) {
  const lines = content.split("\n");
  const segments = [];
  let plain = [];
  let conflictCount = 0;
  let i = 0;
  const flushPlain = () => {
    if (plain.length > 0) {
      segments.push({ kind: "text", lines: plain });
      plain = [];
    }
  };
  while (i < lines.length) {
    const line = lines[i];
    const oursLabel = markerLabel(line, "<<<<<<<");
    if (oursLabel !== null) {
      const block2 = tryParseBlock(lines, i);
      if (block2 !== null) {
        flushPlain();
        segments.push({
          kind: "conflict",
          index: segments.length,
          oursLabel,
          theirsLabel: block2.theirsLabel,
          ours: block2.ours,
          theirs: block2.theirs,
          base: block2.base
        });
        conflictCount++;
        i = block2.end + 1;
        continue;
      }
    }
    plain.push(line);
    i++;
  }
  flushPlain();
  return { segments, conflictCount };
}
function tryParseBlock(lines, start) {
  const ours = [];
  const base = [];
  const theirs = [];
  let mode = "ours";
  let sawBase = false;
  for (let j = start + 1; j < lines.length; j++) {
    const l = lines[j];
    const closeLabel = markerLabel(l, ">>>>>>>");
    if (mode === "ours" && markerLabel(l, "|||||||") !== null) {
      mode = "base";
      sawBase = true;
    } else if ((mode === "ours" || mode === "base") && isDivider(l)) {
      mode = "theirs";
    } else if (mode === "theirs" && closeLabel !== null) {
      return { ours, theirs, base: sawBase ? base : void 0, theirsLabel: closeLabel, end: j };
    } else if (markerLabel(l, "<<<<<<<") !== null) {
      return null;
    } else {
      (mode === "ours" ? ours : mode === "base" ? base : theirs).push(l);
    }
  }
  return null;
}
function resolveBlock(parsed, blockIndex, side) {
  const out2 = [];
  for (const seg of parsed.segments) {
    if (seg.kind === "text") {
      out2.push(...seg.lines);
    } else if (seg.index === blockIndex) {
      out2.push(...side === "ours" ? seg.ours : seg.theirs);
    } else {
      out2.push(`-<<<<<<< ${seg.oursLabel}`);
      out2.push(...seg.ours);
      if (seg.base !== void 0) {
        out2.push("-||||||| (base)");
        out2.push(...seg.base);
      }
      out2.push("-=======");
      out2.push(...seg.theirs);
      out2.push(`->>>>>>> ${seg.theirsLabel}`);
    }
  }
  return out2.join("\n");
}

// src/ui/ConflictView.ts
var NGB_CONFLICT_VIEW = "native-git-bridge-conflict";
var ConflictView = class extends import_obsidian14.ItemView {
  constructor(leaf, actions) {
    super(leaf);
    this.actions = actions;
    this.path = null;
    /** Content as last read; guards against clobbering outside edits. */
    this.originalText = null;
    this.parsed = null;
    this.loadSeq = 0;
    this.navigation = true;
  }
  /** Path this pane is resolving (whole-file resolution closes matching panes). */
  get filePath() {
    return this.path;
  }
  getViewType() {
    return NGB_CONFLICT_VIEW;
  }
  getDisplayText() {
    const base = this.path?.split("/").pop();
    return base ? `Conflict: ${base}` : "Conflict";
  }
  getIcon() {
    return "alert-triangle";
  }
  getState() {
    return { path: this.path };
  }
  async setState(state, result) {
    const s = state;
    if (s && typeof s.path === "string") {
      this.path = s.path;
      await this.reload();
    }
    return super.setState(state, result);
  }
  /**
   * Custom colours (shared preference, off by default) as inline CSS
   * variables: the only way to beat the stylesheet's defaults on the same
   * element. Removing them hands the pane back to the theme, no reload needed.
   */
  applyColors() {
    const c = this.actions.colors();
    for (const name of CONFLICT_COLOR_VARS) {
      if (c && c[name]) this.contentEl.style.setProperty(name, c[name]);
      else this.contentEl.style.removeProperty(name);
    }
  }
  async reload() {
    const path = this.path;
    if (path === null) return;
    const seq = ++this.loadSeq;
    const text = await this.actions.readFile(path);
    if (seq !== this.loadSeq) return;
    this.originalText = text;
    this.parsed = text === null ? null : parseConflictFile(text);
    this.render();
  }
  render() {
    const c = this.contentEl;
    c.empty();
    c.addClass("ngb-conflict-view");
    c.toggleClass("ngb-conf-nowrap", !this.actions.wrapLines());
    this.applyColors();
    const path = this.path;
    if (path === null) {
      c.createEl("p", { cls: "ngb-settings-note", text: "No file selected." });
      return;
    }
    const head = c.createDiv({ cls: "ngb-pane-path", text: path });
    head.setAttribute("aria-label", path);
    if (this.originalText === null || this.parsed === null) {
      c.createEl("p", {
        cls: "ngb-warning",
        text: "This file cannot be shown here (binary or unreadable). Use the file's context menu: keep ours / keep theirs / open in the default app."
      });
      return;
    }
    if (this.parsed.conflictCount === 0) {
      c.createEl("p", { cls: "ngb-ok", text: "No conflict markers left in this file." });
      const btns = c.createDiv({ cls: "ngb-buttons" });
      const stage = btns.createEl("button", { text: "Mark resolved (stage this file)", cls: "mod-cta" });
      stage.addEventListener("click", () => {
        void (async () => {
          stage.disabled = true;
          const waiting = btns.createSpan({ cls: "ngb-conf-waiting" });
          waiting.createSpan({ cls: "ngb-anim-spin ngb-sv-icon-active" });
          (0, import_obsidian14.setIcon)(waiting.children[0], "refresh-cw");
          waiting.createSpan({ cls: "ngb-settings-note", text: "Staging\u2026" });
          try {
            await this.actions.stageFile(path);
          } finally {
            waiting.remove();
            stage.disabled = false;
          }
          new import_obsidian14.Notice("Marked resolved.");
          this.leaf.detach();
        })();
      });
      return;
    }
    c.createEl("p", {
      cls: "ngb-settings-note",
      text: `${this.parsed.conflictCount} conflict${this.parsed.conflictCount === 1 ? "" : "s"}: pick a side per block. Other lines stay untouched.`
    });
    const list = c.createDiv({ cls: "ngb-conf-list" });
    const rows = list.createDiv({ cls: "ngb-conf-rows" });
    const rawMarkers = this.actions.markersVisible();
    let lineNo = 1;
    const row = (num, text, cls, runs) => {
      const r = rows.createDiv({ cls: `ngb-conf-row ${cls}` });
      r.createSpan({ cls: "ngb-conf-num", text: num === null ? "" : String(num) });
      const body = r.createSpan({ cls: "ngb-conf-text" });
      if (runs === void 0 || runs === null) body.setText(text === "" ? " " : text);
      else renderInlineRuns(body, runs, cls.includes("ngb-conf-theirs") ? "after" : "before");
      return r;
    };
    const chromeRow = (num, chip, sideCls, btnLabel, onKeep) => {
      const r = rows.createDiv({ cls: `ngb-conf-row ngb-conf-marker ${sideCls}` });
      r.createSpan({
        cls: `ngb-conf-num${num === null ? " ngb-conf-num-chrome" : ""}`,
        text: num === null ? "\u25B8" : String(num)
      });
      const body = r.createDiv({ cls: "ngb-conf-marker-body" });
      body.createSpan({ cls: "ngb-conf-side-chip", text: chip });
      const b = body.createEl("button", { text: btnLabel, cls: "ngb-conf-keep" });
      b.addEventListener("click", onKeep);
    };
    for (const seg of this.parsed.segments) {
      if (seg.kind === "text") {
        for (const l of seg.lines) row(lineNo++, l, "");
        continue;
      }
      const idx = seg.index;
      const remote = shortRefLabel(seg.theirsLabel);
      const oursChip = `Local (${seg.oursLabel || "HEAD"})`;
      const theirsChip = `Remote${remote ? ` (${remote})` : ""}`;
      const keepOursLabel = "Keep Local";
      const keepTheirsLabel = "Keep Remote";
      const keepOurs = () => void this.applyResolution(idx, "ours");
      const keepTheirs = () => void this.applyResolution(idx, "theirs");
      const marks = pairLineBlocks(seg.ours, seg.theirs, this.actions.inlineUnit());
      if (rawMarkers) {
        row(lineNo++, `<<<<<<< ${seg.oursLabel}`.trimEnd(), "ngb-conf-raw ngb-conf-ours ngb-conf-block-start");
        chromeRow(null, oursChip, "ngb-conf-ours-head", keepOursLabel, keepOurs);
      } else {
        chromeRow(lineNo++, oursChip, "ngb-conf-ours-head ngb-conf-block-start", keepOursLabel, keepOurs);
      }
      seg.ours.forEach((l, k) => row(lineNo++, l, "ngb-conf-ours", marks.before[k]));
      if (seg.base !== void 0) {
        row(lineNo++, rawMarkers ? "|||||||" : "\u2026\u2026\u2026 common ancestor:", "ngb-conf-base ngb-conf-raw");
        for (const l of seg.base) row(lineNo++, l, "ngb-conf-base");
      }
      row(lineNo++, rawMarkers ? "=======" : "---", "ngb-conf-divider ngb-conf-raw");
      seg.theirs.forEach((l, k) => row(lineNo++, l, "ngb-conf-theirs", marks.after[k]));
      if (rawMarkers) {
        row(lineNo++, `>>>>>>> ${seg.theirsLabel}`.trimEnd(), "ngb-conf-raw ngb-conf-theirs");
        chromeRow(null, theirsChip, "ngb-conf-theirs-head", keepTheirsLabel, keepTheirs);
      } else {
        chromeRow(lineNo++, theirsChip, "ngb-conf-theirs-head", keepTheirsLabel, keepTheirs);
      }
    }
    if (this.actions.showInvisibles()) markInvisibles(list, ".ngb-conf-text");
  }
  async applyResolution(blockIndex, side) {
    const path = this.path;
    if (path === null || this.parsed === null || this.originalText === null) return;
    const current = await this.actions.readFile(path);
    if (current !== this.originalText) {
      new import_obsidian14.Notice("The file changed on disk: reloading instead of overwriting.");
      await this.reload();
      return;
    }
    const next = resolveBlock(this.parsed, blockIndex, side);
    await this.actions.writeFile(path, next);
    await this.reload();
  }
};
function shortRefLabel(label2) {
  const l = label2.trim();
  if (/^[0-9a-f]{12,40}$/i.test(l)) return `${l.slice(0, 8)}\u2026`;
  return l.length > 24 ? `${l.slice(0, 24)}\u2026` : l;
}

// src/ui/FileHistoryView.ts
var import_obsidian15 = require("obsidian");
var NGB_FILE_HISTORY_VIEW = "native-git-bridge-file-history";
var FileHistoryView = class extends import_obsidian15.ItemView {
  constructor(leaf, actions) {
    super(leaf);
    this.actions = actions;
    this.path = null;
    this.entries = [];
    this.skip = 0;
    this.pageSize = 30;
    this.exhausted = false;
    this.loading = false;
    /** Interval behind the in-list wait indicator; one per load. */
    this.waitTicker = null;
    this.progressDetailEl = null;
    this.expanded = /* @__PURE__ */ new Set();
    this.listEl = null;
    this.moreBtn = null;
    /**
     * Diffs already fetched, by commit hash. Without it a theme switch or a
     * colour tweak re-ran `diff-file` in Termux for every expanded commit:
     * rerender() promises "no round trip" and now keeps that promise.
     */
    this.diffCache = /* @__PURE__ */ new Map();
    this.navigation = true;
  }
  getViewType() {
    return NGB_FILE_HISTORY_VIEW;
  }
  getDisplayText() {
    const base = this.path?.split("/").pop();
    return base ? `History: ${base}` : "File history";
  }
  getIcon() {
    return "file-clock";
  }
  getState() {
    return { path: this.path };
  }
  async setState(state, result) {
    const s = state;
    if (s && typeof s.path === "string") {
      this.path = s.path;
      this.entries = [];
      this.diffCache.clear();
      this.skip = 0;
      this.exhausted = false;
      this.expanded.clear();
      this.renderShell();
      await this.loadMore();
    }
    return super.setState(state, result);
  }
  async onOpen() {
    this.renderShell();
    if (this.path !== null && this.entries.length === 0) await this.loadMore();
  }
  /**
   * Redraw the loaded commits from memory: no Termux round trip. Used when a
   * display preference (wrap, invisibles, colours) or the theme changes, so
   * this panel follows them exactly like the diff pane does.
   */
  rerender() {
    if (this.path === null) return;
    const entries = this.entries;
    this.renderShell();
    for (const e of entries) this.renderCommit(e);
    if (!this.exhausted) this.moreBtn?.show();
  }
  renderShell() {
    const c = this.contentEl;
    c.empty();
    c.addClass("ngb-status-view", "ngb-history-view", "ngb-filehist-view");
    const headEl = c.createDiv({ cls: "ngb-sv-head" });
    const body = c.createDiv({ cls: "ngb-sv-body" });
    const head = headEl.createDiv({ cls: "ngb-filehist-path ngb-mono" });
    head.setText(this.path ?? "");
    head.setAttribute("aria-label", this.path ?? "");
    this.progressDetailEl = headEl.createDiv({ cls: "ngb-sv-progress-detail" });
    this.updatePluginProgress();
    this.listEl = body.createDiv({ cls: "ngb-hist-list" });
    const btns = body.createDiv({ cls: "ngb-buttons" });
    this.moreBtn = btns.createEl("button", { text: "Load more" });
    this.moreBtn.addEventListener("click", () => void this.loadMore());
    this.moreBtn.hide();
  }
  async loadMore() {
    const path = this.path;
    if (path === null || this.loading || this.exhausted) return;
    this.loading = true;
    const waiting = this.listEl?.createDiv({ cls: "ngb-filehist-waiting" });
    const ticker = waiting ? this.renderWaiting(waiting, "Loading history") : null;
    const page = await this.actions.loadPage(path, this.skip, this.pageSize);
    waiting?.remove();
    this.stopWaitTicker(ticker);
    this.loading = false;
    if (page === null) return;
    if (this.skip === 0 && page.length === 0) {
      this.listEl?.createEl("p", {
        cls: "ngb-settings-note",
        text: "No commits touch this file yet."
      });
      return;
    }
    if (page.length < this.pageSize) {
      this.exhausted = true;
      this.moreBtn?.hide();
    } else {
      this.moreBtn?.show();
    }
    this.entries.push(...page);
    this.skip += page.length;
    for (const e of page) this.renderCommit(e);
  }
  /**
   * Return the timer to the caller so it can stop the indicator even if the
   * panel changes during the request.
   */
  renderWaiting(el, what) {
    el.empty();
    const spin = el.createSpan({ cls: "ngb-anim-spin ngb-sv-icon-active" });
    (0, import_obsidian15.setIcon)(spin, "refresh-cw");
    const text = el.createSpan({ cls: "ngb-settings-note" });
    const tick = () => {
      const p = this.actions.progressText();
      text.setText(p === "" ? `${what}\u2026` : p);
    };
    tick();
    this.stopWaitTicker();
    this.waitTicker = this.registerInterval(window.setInterval(tick, 500));
    return this.waitTicker;
  }
  /**
   * Stops the wait indicator. With an id, only if that wait still owns it: a
   * request that finishes must not clear the indicator a later one is using,
   * which would leave the spinner turning with a frozen progress line.
   */
  stopWaitTicker(id) {
    if (this.waitTicker === null) return;
    if (id !== void 0 && id !== this.waitTicker) return;
    window.clearInterval(this.waitTicker);
    this.waitTicker = null;
  }
  /**
   * The plugin's per-second tick: what the runner said it is doing, on the
   * reserved line, and only while the plugin's own operation runs: this
   * panel's page loads have no stream of their own.
   */
  updatePluginProgress() {
    if (!this.progressDetailEl) return;
    const running = this.actions.progressText() !== "";
    this.progressDetailEl.setText(running ? this.actions.progressDetail() : "");
  }
  renderCommit(e) {
    if (!this.listEl) return;
    const wrap = this.listEl.createDiv({ cls: "ngb-hist-commit" });
    const header = wrap.createDiv({ cls: "ngb-sv-group-header ngb-hist-header" });
    const chevron = header.createSpan({ cls: "ngb-sv-chevron" });
    const open = this.expanded.has(e.hash);
    (0, import_obsidian15.setIcon)(chevron, open ? "chevron-down" : "chevron-right");
    const titles = header.createDiv({ cls: "ngb-hist-titles" });
    titles.createDiv({ cls: "ngb-hist-subject", text: e.subject || "(no subject)" });
    titles.createDiv({
      cls: "ngb-settings-note ngb-hist-meta",
      text: `${e.hash.slice(0, 8)} \xB7 ${e.date.slice(0, 16).replace("T", " ")} \xB7 ${e.author}`
    });
    titles.createDiv({ cls: "ngb-filehist-change", text: describeFileChange(e) });
    const viewAt = header.createEl("button", { cls: "ngb-filehist-restore ngb-filehist-viewat" });
    const vi = viewAt.createSpan({ cls: "ngb-filehist-restore-icon" });
    (0, import_obsidian15.setIcon)(vi, "eye");
    viewAt.setAttribute("aria-label", `Show the file as it was at ${e.hash.slice(0, 8)}`);
    viewAt.addEventListener("click", (ev) => {
      ev.stopPropagation();
      this.actions.viewAtCommit(e);
    });
    const restore = header.createEl("button", { cls: "ngb-filehist-restore" });
    const ic = restore.createSpan({ cls: "ngb-filehist-restore-icon" });
    (0, import_obsidian15.setIcon)(ic, "rotate-ccw");
    restore.createSpan({ cls: "ngb-filehist-restore-label", text: "Restore file" });
    restore.setAttribute("aria-label", `Restore this file from ${e.hash.slice(0, 8)}`);
    restore.addEventListener("click", (ev) => {
      ev.stopPropagation();
      if (this.path !== null) this.actions.restoreWholeFile(this.path, e);
    });
    const body = wrap.createDiv({ cls: "ngb-filehist-body" });
    header.addEventListener("click", () => {
      if (this.expanded.has(e.hash)) {
        this.expanded.delete(e.hash);
        (0, import_obsidian15.setIcon)(chevron, "chevron-right");
        body.empty();
        return;
      }
      this.expanded.add(e.hash);
      (0, import_obsidian15.setIcon)(chevron, "chevron-down");
      void this.renderCommitDiff(body, e);
    });
    if (open) void this.renderCommitDiff(body, e);
  }
  /**
   * Obsidian calls this on every size change, including a rotation. The
   * embedded diffs are the same diff2html DOM the diff pane renders, and its
   * wrapped layout is measured, so they have to be re-measured here too.
   */
  onResize() {
    for (const pane of Array.from(this.contentEl.querySelectorAll(".ngb-filehist-diff"))) {
      pane.toggleClass("ngb-diff-wrap", this.actions.wrapLines());
      sizeGutter(pane);
    }
  }
  async renderCommitDiff(body, e) {
    body.empty();
    const cached = this.diffCache.get(e.hash);
    let res;
    if (cached !== void 0) {
      res = cached;
    } else {
      const ticker = this.renderWaiting(
        body.createDiv({ cls: "ngb-filehist-waiting" }),
        "Loading diff"
      );
      res = await this.actions.loadCommitDiff(e);
      this.stopWaitTicker(ticker);
      if (res !== null) this.diffCache.set(e.hash, res);
    }
    if (!this.expanded.has(e.hash)) return;
    body.empty();
    if (res === null) {
      body.createEl("p", { cls: "ngb-warning", text: "Could not load the diff (see the error message)." });
      return;
    }
    if (res.diff.trim() === "") {
      body.createEl("p", { cls: "ngb-ok", text: "No differences." });
      return;
    }
    const hunks = parseHunks(res.diff);
    const pane = body.createDiv({ cls: "ngb-diff-view ngb-filehist-diff" });
    pane.toggleClass("ngb-diff-wrap", this.actions.wrapLines());
    renderUnifiedDiff(pane, res.diff, {
      unit: this.actions.inlineUnit(),
      hunkBar: (bar, _hunk, i) => {
        const hunk = hunks[i];
        if (hunk === void 0) return;
        const b = bar.createEl("button", { cls: "ngb-hunk-btn" });
        (0, import_obsidian15.setIcon)(b.createSpan({ cls: "ngb-hunk-btn-icon" }), "rotate-ccw");
        b.createSpan({ text: "Restore this block" });
        b.setAttribute("aria-label", `Restore this block from ${e.hash.slice(0, 8)}`);
        b.addEventListener("click", () => void this.restoreBlock(hunk, e));
        renderHunkRange(bar, _hunk);
      }
    });
    sizeGutter(pane);
    const colors = this.actions.colors();
    for (const name of DIFF_COLOR_VARS) {
      if (colors && colors[name]) pane.style.setProperty(name, colors[name]);
      else pane.style.removeProperty(name);
    }
    if (this.actions.showInvisibles()) markInvisibles(pane);
    if (res.truncated) {
      body.createDiv({
        cls: "ngb-warning",
        text: "Diff truncated (too large). Restoring whole blocks may be incomplete."
      });
    }
  }
  /** Put one block back the way this commit left it, or explain why not. */
  async restoreBlock(hunk, e) {
    const path = this.path;
    if (path === null) return;
    const outcome = await restoreBlockInFile(path, hunk, {
      readFile: (p) => this.actions.readFile(p),
      writeFile: (p, c) => this.actions.writeFile(p, c),
      stagePatch: (patch) => this.actions.stagePatch(patch)
    });
    new import_obsidian15.Notice(describeRestore(outcome, e.hash.slice(0, 8)));
    if (outcome.kind === "restored") this.rerender();
  }
};

// src/ui/explorerSigns.ts
var EMPTY = { files: /* @__PURE__ */ new Map(), predicted: /* @__PURE__ */ new Map(), folders: /* @__PURE__ */ new Map(), predictedFolders: /* @__PURE__ */ new Set() };
var RANK = { conflict: 5, deleted: 4, added: 3, modified: 2, untracked: 1 };
function strip(path) {
  return path.replace(/\/+$/, "");
}
function signLetter(sign, predicted = false) {
  let letter;
  switch (sign) {
    case "conflict":
      letter = "!";
      break;
    case "deleted":
      letter = "";
      break;
    case "added":
      letter = "A";
      break;
    case "modified":
      letter = "M";
      break;
    case "untracked":
      letter = "U";
      break;
  }
  return predicted ? letter.toLowerCase() : letter;
}
function signTitle(sign, predicted = false) {
  const base = (() => {
    switch (sign) {
      case "conflict":
        return "Conflict";
      case "deleted":
        return "Deleted";
      case "added":
        return "Added";
      case "modified":
        return "Modified";
      case "untracked":
        return "Untracked";
      case "mixed":
        return "Several kinds of changes";
    }
  })();
  return predicted ? `${base} (not confirmed by git yet)` : base;
}
function folderTitle(sign) {
  return sign === "mixed" ? "Several kinds of changes inside" : `${signTitle(sign)} inside`;
}
function predictFromEvent(predictions, confirmed, event, at) {
  if (event.kind === "rename") {
    predictFromEvent(predictions, confirmed, { kind: "delete", path: event.oldPath }, at);
    predictFromEvent(predictions, confirmed, { kind: "create", path: event.path }, at);
    return;
  }
  const path = event.path;
  const have = confirmed.get(path);
  const guess = predictions.get(path);
  const exists = have !== void 0 && have !== "deleted";
  switch (event.kind) {
    case "modify":
    case "create": {
      if (guess !== void 0 && (guess.sign === "modified" || guess.sign === "untracked")) {
        guess.at = at;
        return;
      }
      if (exists) {
        if (guess !== void 0) predictions.delete(path);
        return;
      }
      const sign = event.kind === "modify" || have === "deleted" ? "modified" : "untracked";
      predictions.set(path, { sign, at });
      return;
    }
    case "delete": {
      if (guess !== void 0 && guess.sign === "untracked") {
        predictions.delete(path);
        return;
      }
      if (have === "deleted" || have === "conflict") return;
      predictions.set(path, { sign: have === "untracked" ? "gone" : "deleted", at });
      return;
    }
  }
}
function prunePredictions(predictions, before) {
  for (const [path, p] of predictions) {
    if (p.at < before) predictions.delete(path);
  }
}
function confirmedSigns(status, offset) {
  const files = /* @__PURE__ */ new Map();
  if (!status) return files;
  const put = (repoPath, sign) => {
    const v = toVault(offset, strip(repoPath));
    if (v === null || v === "") return;
    const have = files.get(v);
    if (have === void 0 || RANK[sign] > RANK[have]) files.set(v, sign);
  };
  for (const e of status.conflicted) put(e.path, "conflict");
  for (const e of status.staged) {
    if (e.index === "D") put(e.path, "deleted");
    else if (e.index === "A") put(e.path, "added");
    else put(e.path, "modified");
    if (e.origPath) put(e.origPath, "deleted");
  }
  for (const e of status.unstaged) {
    if (e.worktree === "D") put(e.path, "deleted");
    else put(e.path, "modified");
  }
  for (const u of status.untracked) {
    if (u.endsWith("/")) {
      const children = status.untrackedChildren?.[u];
      if (children && children.length > 0) {
        for (const c of children) put(c, "untracked");
      } else {
        const v = toVault(offset, strip(u));
        if (v !== null && v !== "") files.set(v, "untracked");
      }
    } else {
      put(u, "untracked");
    }
  }
  return files;
}
function computeExplorerSigns(status, offset, predictions = /* @__PURE__ */ new Map()) {
  if (!status && predictions.size === 0) return EMPTY;
  const files = confirmedSigns(status, offset);
  const predicted = /* @__PURE__ */ new Map();
  for (const [path, p] of predictions) {
    const have = files.get(path);
    if (p.sign === "gone") {
      files.delete(path);
      continue;
    }
    if (p.sign === "deleted") {
      if (have !== "conflict") files.set(path, "deleted");
      continue;
    }
    if (have !== void 0 && have !== "deleted") continue;
    files.delete(path);
    predicted.set(path, p.sign);
  }
  const folders = /* @__PURE__ */ new Map();
  const mark = (path, sign) => {
    const parts = path.split("/");
    for (let i = parts.length - 1; i >= 1; i--) {
      const folder = parts.slice(0, i).join("/");
      const have = folders.get(folder);
      if (have === "conflict") continue;
      if (sign === "conflict") folders.set(folder, "conflict");
      else if (have === void 0) folders.set(folder, sign);
      else if (have !== sign) folders.set(folder, "mixed");
    }
  };
  for (const [path, sign] of files) mark(path, sign);
  const confirmedFolders = new Set(folders.keys());
  for (const [path, sign] of predicted) mark(path, sign);
  const predictedFolders = /* @__PURE__ */ new Set();
  for (const folder of folders.keys()) if (!confirmedFolders.has(folder)) predictedFolders.add(folder);
  return { files, predicted, folders, predictedFolders };
}

// src/ui/ExplorerSignsController.ts
var ExplorerSignsController = class {
  constructor(app, signs, enabled) {
    this.app = app;
    this.signs = signs;
    this.enabled = enabled;
    this.observers = [];
    this.observed = /* @__PURE__ */ new WeakSet();
    this.timer = null;
  }
  /**
   * Hooks in; the first paint is the plugin's `onLayoutReady` callback's job
   * (the explorer exists only once the layout does), and every layout change
   * after that, an explorer opened later, a popout, schedules one here.
   */
  attach(plugin) {
    plugin.registerEvent(this.app.workspace.on("layout-change", () => this.schedule()));
    plugin.register(() => this.detach());
  }
  /** Re-paint soon: coalesces the bursts a status refresh and a re-render produce. */
  schedule() {
    if (this.timer !== null) return;
    this.timer = window.setTimeout(() => {
      this.timer = null;
      this.apply();
    }, 50);
  }
  /** Paint now. Idempotent: a row already carrying the right sign is left alone. */
  apply() {
    const containers = this.explorerContainers();
    for (const c of containers) this.observe(c);
    const on = this.enabled();
    const signs = this.signs();
    try {
      for (const c of containers) {
        const rows = c.querySelectorAll(".nav-file-title, .nav-folder-title");
        for (const row of Array.from(rows)) {
          const path = row.getAttribute("data-path");
          if (!path) continue;
          const isFolder = row.hasClass("nav-folder-title");
          let letter = "";
          let kind = "";
          let title = "";
          let predicted = false;
          if (on) {
            if (isFolder) {
              const s = signs.folders.get(path);
              if (s) {
                letter = "\u25CF";
                kind = s;
                predicted = signs.predictedFolders.has(path);
                title = predicted ? `${folderTitle(s)} (not confirmed by git yet)` : folderTitle(s);
              }
            } else {
              const s = signs.files.get(path);
              if (s) {
                letter = signLetter(s);
                kind = s;
                title = signTitle(s);
              } else {
                const p = signs.predicted.get(path);
                if (p) {
                  letter = signLetter(p, true);
                  kind = p;
                  title = signTitle(p, true);
                  predicted = true;
                }
              }
            }
          }
          this.paintRow(row, letter, kind, title, isFolder, predicted);
        }
      }
    } finally {
      for (const mo of this.observers) mo.takeRecords();
    }
  }
  paintRow(row, letter, kind, title, isFolder, predicted) {
    const existing = row.querySelector(".ngb-sign");
    if (letter === "") {
      if (existing) existing.remove();
      row.removeClass("ngb-signed");
      return;
    }
    const cls = `ngb-sign ngb-sign-${kind}${isFolder ? " ngb-sign-folder" : ""}${predicted ? " ngb-sign-predicted" : ""}`;
    if (existing) {
      if (existing.className !== cls) existing.className = cls;
      if (existing.textContent !== letter) existing.setText(letter);
      if (existing.getAttribute("aria-label") !== title) existing.setAttribute("aria-label", title);
    } else {
      const span = row.createSpan({ cls, text: letter });
      span.setAttribute("aria-label", title);
    }
    row.addClass("ngb-signed");
  }
  explorerContainers() {
    const out2 = [];
    for (const leaf of this.app.workspace.getLeavesOfType("file-explorer")) {
      const el = leaf.view.containerEl;
      if (el) out2.push(el);
    }
    return out2;
  }
  observe(container) {
    if (this.observed.has(container) || typeof MutationObserver === "undefined") return;
    this.observed.add(container);
    const mo = new MutationObserver(() => this.schedule());
    mo.observe(container, { childList: true, subtree: true });
    this.observers.push(mo);
  }
  /** Remove every sign and stop watching; the explorer is left as Obsidian built it. */
  detach() {
    for (const mo of this.observers) mo.disconnect();
    this.observers = [];
    this.observed = /* @__PURE__ */ new WeakSet();
    if (this.timer !== null) {
      window.clearTimeout(this.timer);
      this.timer = null;
    }
    for (const c of this.explorerContainers()) {
      for (const s of Array.from(c.querySelectorAll(".ngb-sign"))) s.remove();
      for (const r of Array.from(c.querySelectorAll(".ngb-signed"))) r.removeClass("ngb-signed");
    }
  }
};

// src/bridge/selfCheck.ts
var LOG_TAIL_BYTES = 4e3;
async function runSelfCheck(fs, paths, hasQueuedTimeout, profileId = "") {
  const runtimeDirExists = await safeExists(fs, paths.root);
  const queuedRequests = runtimeDirExists && await safeExists(fs, paths.requestsDir) ? (await safeList(fs, paths.requestsDir)).filter((f) => f.endsWith(".json")).map(baseName) : [];
  const logPath = `${paths.root}/runner.log`;
  const runnerLogExists = await safeExists(fs, logPath);
  let runnerLogTail = "";
  if (runnerLogExists) {
    try {
      const text = await fs.read(logPath);
      runnerLogTail = text.length > LOG_TAIL_BYTES ? text.slice(-LOG_TAIL_BYTES) : text;
    } catch {
      runnerLogTail = "(runner.log could not be read)";
    }
  }
  const pairingFilePresent = await safeExists(fs, `${paths.root}/${PAIRING_FILE}`);
  const claimPending = await safeExists(fs, `${paths.root}/${CLAIM_FILE}`);
  let markerProfileId = "";
  try {
    const raw = await fs.read(`${paths.root}/${PROFILE_MARKER_FILE}`);
    const parsed = JSON.parse(raw);
    if (typeof parsed.profileId === "string") markerProfileId = parsed.profileId;
  } catch {
  }
  let verdict;
  let headline;
  let ok = false;
  if (!runtimeDirExists) {
    headline = "No runtime folder yet";
    verdict = "The runtime folder does not exist yet. Run a command once (it is created automatically), or complete the Termux setup.";
  } else if (!runnerLogExists) {
    headline = claimPending ? "Waiting to be paired" : "Termux has never written here";
    verdict = claimPending ? "This vault is waiting to be paired: the pairing request is still lying here, so Termux has not run yet. Open Termux (or tap 'Pair this vault' again): the runner picks the request up on its next run." : "No runner.log in this vault's runtime folder: the Termux runner has never written here, so no profile points at THIS vault. Fix: run the install command below in Termux with this vault's path (each vault gets its own profile and token; other vaults keep working), or use 'Pair this vault' if Termux is already set up.";
  } else if (markerProfileId && profileId && markerProfileId !== profileId) {
    headline = "Profile mismatch";
    verdict = `This vault is paired with profile ${profileId}, but the runner last wrote profile ${markerProfileId} here. Re-run the install command for this vault to get the two back in step.`;
  } else if (hasQueuedTimeout && queuedRequests.length > 0) {
    headline = "Still in the queue";
    verdict = "The runner has not picked your request up yet. Usually it is just slow to start: raise 'Operation timeout' in settings and try again. If the queue never clears, the trigger is not reaching Termux: check the companion's permission and Termux's allow-external-apps.";
  } else if (queuedRequests.length > 0) {
    headline = `${queuedRequests.length} request(s) waiting`;
    verdict = `${queuedRequests.length} request(s) waiting to be processed.`;
  } else if (hasQueuedTimeout) {
    headline = "Timed out: nothing is broken";
    verdict = "The runner has your request and is still working on it. It will finish, and the result is picked up when it lands. Raise 'Operation timeout' in settings if this keeps happening.";
    ok = true;
  } else {
    headline = "Nothing is stuck";
    verdict = "The runner writes into this vault's runtime folder and no requests are waiting.";
    ok = true;
  }
  return {
    runtimeDirExists,
    queuedRequests,
    runnerLogExists,
    runnerLogTail,
    pairingFilePresent,
    profileId,
    markerProfileId,
    headline,
    claimPending,
    verdict,
    ok
  };
}
async function safeExists(fs, p) {
  try {
    return await fs.exists(p);
  } catch {
    return false;
  }
}
async function safeList(fs, p) {
  try {
    return await fs.listFiles(p);
  } catch {
    return [];
  }
}
function baseName(p) {
  const i = p.lastIndexOf("/");
  return i >= 0 ? p.slice(i + 1) : p;
}

// src/autoSchedule.ts
var SYNC_TICK_GUARD_MS = 5e3;
function syncTickIsNear(now, nextSyncAt, lastSyncTickAt, guardMs = SYNC_TICK_GUARD_MS) {
  if (nextSyncAt !== null && nextSyncAt - now <= guardMs && nextSyncAt - now >= -guardMs) return true;
  return lastSyncTickAt !== null && now - lastSyncTickAt >= 0 && now - lastSyncTickAt <= guardMs;
}

// src/git/largeCommit.ts
var MB = 1024 * 1024;
function largeCommitArgs(limits, allow) {
  if (allow) return { allowLarge: true };
  const args = {};
  if (limits.largeFileWarnMb > 0) args["largeFileBytes"] = Math.floor(limits.largeFileWarnMb) * MB;
  if (limits.largeCommitWarnMb > 0) args["largeTotalBytes"] = Math.floor(limits.largeCommitWarnMb) * MB;
  return args;
}
function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes < 0) return "unknown size";
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < MB) return `${Math.round(bytes / 1024)} KB`;
  const mb = bytes / MB;
  if (mb < 1024) return `${mb < 10 ? mb.toFixed(1) : Math.round(mb)} MB`;
  return `${(mb / 1024).toFixed(1)} GB`;
}
function readLargeCommit(data) {
  const num = (v) => v !== void 0 && /^\d+$/.test(v) ? Number(v) : 0;
  return {
    largestPath: data?.["largestPath"] ?? "",
    largestBytes: num(data?.["largestBytes"]),
    stagedBytes: num(data?.["stagedBytes"]),
    stagedFiles: num(data?.["stagedFiles"])
  };
}
function largeCommitSummary(r) {
  const files = `${r.stagedFiles} ${r.stagedFiles === 1 ? "file" : "files"}, ${formatBytes(r.stagedBytes)} in all`;
  return r.largestPath === "" ? files : `${files}; the largest is ${r.largestPath} (${formatBytes(r.largestBytes)})`;
}
function largeCommitBody(r, limits) {
  const lines = [`Staged: ${largeCommitSummary(r)}.`];
  const fileOver = limits.largeFileWarnMb > 0 && r.largestBytes > limits.largeFileWarnMb * MB;
  if (fileOver) {
    lines.push(
      `That is above the ${limits.largeFileWarnMb} MB this device allows for one file without asking. GitHub refuses any file above 100 MB, and other hosts have limits of their own. A push the remote refuses leaves a commit here that cannot be sent.`
    );
  } else {
    lines.push(
      `That is above the ${limits.largeCommitWarnMb} MB this device allows for one commit without asking. Hosts drop a push of a few gigabytes; GitHub's limit is 2 GB. Committing in smaller parts is the safer way.`
    );
  }
  lines.push("Nothing was committed. The files stay staged, so you can unstage what should not go in.");
  lines.push(`The limits are in the plugin's settings, below "Allow push".`);
  return lines;
}

// src/main.ts
var import_obsidian21 = require("obsidian");

// src/ui/OperationLogModal.ts
var import_obsidian16 = require("obsidian");
var OperationLogModal = class extends import_obsidian16.Modal {
  /**
   * `share` is optional so the modal can still be opened by anything that has
   * only a log to show. When it is there, the button is: copying the visible
   * list leaves out the Termux side and the stderr behind each `detail`, which
   * are the two halves that actually explain a failure.
   */
  constructor(app, log, share) {
    super(app);
    this.log = log;
    this.share = share;
  }
  onOpen() {
    this.modalEl.addClass("ngb-modal");
    this.titleEl.setText("Native Git Bridge: operation log");
    const c = this.contentEl;
    const topBar = c.createDiv({ cls: "ngb-buttons ngb-buttons-top" });
    addCopyButton(topBar, () => this.logAsText(), "Copy log", "Log copied.");
    if (this.share !== void 0) {
      const shareBtn = topBar.createEl("button", { text: "Share as file", cls: "mod-cta" });
      shareBtn.setAttribute("aria-label", "Everything: this log, each entry's output, and the Termux runner log");
      shareBtn.addEventListener("click", () => {
        this.close();
        this.share?.();
      });
    }
    const clearTop = topBar.createEl("button", { text: "Clear log" });
    clearTop.addEventListener("click", () => {
      this.log.clear();
      this.close();
    });
    const entries = this.log.list();
    if (entries.length === 0) {
      c.createEl("p", { text: "Log is empty." });
    } else {
      const box = c.createDiv({ cls: "ngb-output" });
      for (const e of [...entries].reverse()) {
        const line = box.createDiv({ cls: "ngb-mono" });
        line.createSpan({
          text: `${e.ts} [${e.level}] ${e.action}: ${e.message}`,
          cls: e.level === "error" ? "ngb-status-error" : e.level === "warn" ? "ngb-status-waiting" : ""
        });
        if (e.detail) {
          const details = box.createEl("details", { cls: "ngb-details" });
          details.createEl("summary", { text: "detail" });
          details.createEl("pre", { text: e.detail, cls: "ngb-mono" });
        }
      }
    }
  }
  logAsText() {
    return this.log.list().map((e) => `${e.ts} [${e.level}] ${e.action}: ${e.message}${e.detail ? "\n  " + e.detail.replace(/\n/g, "\n  ") : ""}`).join("\n");
  }
  onClose() {
    this.contentEl.empty();
  }
};

// src/ui/SetupWizard.ts
var import_obsidian17 = require("obsidian");

// src/ops/setupPlan.ts
var DEFAULT_SETUP_CHOICE = {
  mode: "clone",
  url: "",
  lightweight: false,
  layout: "vault",
  above: 1,
  inside: "",
  branch: ""
};
function setupRoute(choice, paired) {
  if (choice.layout === "above") return "paste";
  return paired ? "direct" : "paste";
}
function intentFor(choice, vaultName, now) {
  const intent = {
    createdAt: now.toISOString(),
    vault: vaultName,
    repoAbove: choice.layout === "above" ? choice.above : 0
  };
  if (choice.layout === "inside" && choice.inside !== "") intent.repoInVault = choice.inside;
  if (choice.mode === "clone") {
    intent.cloneUrl = choice.url;
    if (choice.branch !== "") intent.branch = choice.branch;
  } else {
    intent.create = true;
  }
  if (choice.layout === "above") intent.hideOutside = true;
  return intent;
}
function branchQuestion(branches, defaultBranch) {
  const list = branches.filter((b) => b.trim() !== "");
  if (list.length <= 1) return { ask: false, branch: list[0] ?? "" };
  return { ask: true, branch: defaultBranch !== "" && list.includes(defaultBranch) ? defaultBranch : list[0] ?? "" };
}
function describeChoice(choice, vaultName) {
  const lines = [];
  if (choice.mode === "clone") {
    lines.push(`Clone ${choice.url}${choice.branch ? ` (branch ${choice.branch})` : ""}${choice.lightweight ? ", lightweight" : ""}.`);
  } else {
    lines.push("Create a new, empty repository (branch main).");
  }
  switch (choice.layout) {
    case "vault":
      lines.push(`The repository is this vault, ${vaultName}.`);
      break;
    case "above":
      lines.push(
        choice.above === 1 ? `The repository is the folder that contains this vault; ${vaultName} is one folder of it. The rest of the repository is hidden on this device.` : `The repository root is ${choice.above} folders above this vault. The rest of the repository is hidden on this device.`
      );
      break;
    case "inside":
      lines.push(`The repository is the folder ${choice.inside} inside this vault. Notes outside it stay out of git.`);
      break;
  }
  lines.push(
    choice.mode === "clone" ? "What this vault already holds is kept and staged, not committed; your first sync commits it." : "What this vault already holds is staged, not committed; your first sync commits it."
  );
  return lines;
}
function validInsideFolder(raw, configDir) {
  const folder = raw.trim().replace(/^\/+|\/+$/g, "");
  if (folder === "") return { ok: false, reason: "Name the folder, relative to the vault root (for example project or Work/project)." };
  if (folder.startsWith("..") || folder.includes("/../") || folder.endsWith("/..") || folder.includes("\\"))
    return { ok: false, reason: "The folder has to be inside the vault." };
  if (folder === configDir || folder.startsWith(`${configDir}/`))
    return { ok: false, reason: `${configDir} is Obsidian's own folder and cannot be the repository.` };
  return { ok: true, folder };
}

// src/ui/SetupWizard.ts
var SetupWizardModal = class extends import_obsidian17.Modal {
  constructor(app, ctx) {
    super(app);
    this.ctx = ctx;
    this.choice = { ...DEFAULT_SETUP_CHOICE };
    this.screen = 1;
    this.error = "";
    /** The first screen's title; the later screens retitle the window. */
    this.title = "Set up git for this vault";
  }
  onOpen() {
    this.modalEl.addClass("ngb-modal", "ngb-setup-wizard");
    this.render();
  }
  onClose() {
    this.contentEl.empty();
  }
  /** For tests: the window's state without a DOM. */
  state() {
    return { screen: this.screen, choice: { ...this.choice } };
  }
  /** Apply a screen's answer the way its controls do, and move on. Pure of DOM. */
  answer(partial) {
    const next = { ...this.choice, ...partial };
    const problem = this.validate(next, this.screen);
    if (problem !== null) {
      this.error = problem;
      return problem;
    }
    this.choice = next;
    this.error = "";
    if (this.screen < 3) this.screen = this.screen + 1;
    return null;
  }
  back() {
    if (this.screen > 1) this.screen = this.screen - 1;
    this.error = "";
  }
  validate(c, screen) {
    if (screen === 1 && c.mode === "clone") {
      const v = validateRemoteUrl(c.url);
      if (!v.ok) return v.reason ?? "That URL cannot be used.";
      c.url = v.url;
    }
    if (screen === 2 && c.layout === "inside") {
      const f = validInsideFolder(c.inside, this.ctx.configDir);
      if (!f.ok) return f.reason;
      c.inside = f.folder;
    }
    if (screen === 2 && c.layout === "above" && (!Number.isInteger(c.above) || c.above < 1 || c.above > 8)) {
      return "How many folders up: 1 is the folder that contains this vault, at most 8.";
    }
    return null;
  }
  render() {
    const c = this.contentEl;
    c.empty();
    switch (this.screen) {
      case 1:
        this.renderMode(c);
        break;
      case 2:
        this.renderLayout(c);
        break;
      case 3:
        this.renderReady(c);
        break;
    }
    if (this.error !== "") c.createDiv({ cls: "ngb-status-error ngb-setup-error", text: this.error });
  }
  pick(c, current, options, onPick) {
    const list = c.createDiv({ cls: "ngb-setup-options" });
    for (const o of options) {
      const row = list.createDiv({ cls: `ngb-setup-option${o.value === current ? " is-selected" : ""}` });
      row.setAttribute("role", "button");
      row.createDiv({ cls: "ngb-setup-option-label", text: o.label });
      row.createDiv({ cls: "ngb-setup-option-desc", text: o.desc });
      row.addEventListener("click", () => {
        onPick(o.value);
        this.error = "";
        this.render();
      });
    }
  }
  renderMode(c) {
    this.titleEl.setText(this.title);
    c.createDiv({ cls: "ngb-setup-lead", text: "Where are your notes?" });
    this.pick(
      c,
      this.choice.mode,
      [
        {
          value: "clone",
          label: "Clone",
          desc: "They are already in a git repository (GitHub, Codeberg, your own server). Download it into this vault."
        },
        {
          value: "create",
          label: "Create",
          desc: "Nowhere yet. Start a new repository here; a remote can be added later."
        }
      ],
      (v) => {
        this.choice.mode = v;
      }
    );
    if (this.choice.mode === "clone") {
      new import_obsidian17.Setting(c).setName("Repository URL").setDesc(
        this.ctx.desktop === true ? "https://\u2026, ssh://\u2026, git@host:owner/repo.git. Never a password: the login this computer already has is used." : "https://\u2026, ssh://\u2026, git@host:owner/repo.git. Never a password: credentials stay in Termux."
      ).addText((t) => {
        t.setPlaceholder("https://github.com/you/vault.git");
        t.setValue(this.choice.url);
        t.onChange((v) => {
          this.choice.url = v.trim();
        });
        t.inputEl.addClass("ngb-setup-url");
      });
      new import_obsidian17.Setting(c).setName("Lightweight clone").setDesc("File content is downloaded when something needs it. Less storage, needs the network for old versions.").addToggle((t) => {
        t.setValue(this.choice.lightweight);
        t.onChange((v) => {
          this.choice.lightweight = v;
        });
      });
    }
    this.navigation(c, { next: this.choice.mode === "clone" ? "Next: where is the repository?" : "Next: where is the repository?" });
  }
  renderLayout(c) {
    this.titleEl.setText("Where is the repository?");
    this.pick(
      c,
      this.choice.layout,
      [
        {
          value: "vault",
          label: "This whole vault",
          desc: `The usual case: ${this.ctx.vaultName} is the repository.`
        },
        {
          value: "above",
          label: "This vault is one folder of a bigger repository",
          desc: this.ctx.desktop === true ? "For example a documentation folder in a code repository. The repository root is a folder that contains this vault." : "For example a documentation folder in a code repository. The repository root is the folder that contains this vault; the rest of it is hidden on this device."
        },
        {
          value: "inside",
          label: "Only one folder of this vault",
          desc: "The repository is a folder inside the vault; notes outside it stay out of git."
        }
      ],
      (v) => {
        this.choice.layout = v;
      }
    );
    if (this.choice.layout === "above") {
      new import_obsidian17.Setting(c).setName("Folders up").setDesc("1 = the folder that contains this vault, 2 = the one above that.").addText((t) => {
        t.setValue(String(this.choice.above));
        t.inputEl.type = "number";
        t.inputEl.min = "1";
        t.inputEl.max = "8";
        t.onChange((v) => {
          this.choice.above = parseInt(v, 10);
        });
      });
    }
    if (this.choice.layout === "inside") {
      new import_obsidian17.Setting(c).setName("Folder").setDesc("Relative to the vault root, for example project or Work/project. Created if it does not exist.").addText((t) => {
        t.setPlaceholder("project");
        t.setValue(this.choice.inside);
        t.onChange((v) => {
          this.choice.inside = v;
        });
      });
    }
    this.navigation(c, { next: "Next: ready", back: true });
  }
  renderReady(c) {
    this.titleEl.setText("Ready");
    const sec = c.createDiv({ cls: "ngb-section" });
    for (const line of describeChoice(this.choice, this.ctx.vaultName)) sec.createDiv({ text: line });
    const route = this.ctx.desktop === true ? "direct" : setupRoute(this.choice, this.ctx.paired);
    const how = c.createDiv({ cls: "ngb-setup-lead" });
    if (route === "paste") {
      how.setText(
        this.choice.layout === "above" ? "This layout is set up from Termux: one pasted command installs or updates the runner, shows both folders for you to confirm, pairs, and does the rest. No git knowledge needed." : "Termux is not paired with this vault yet. One pasted command installs or updates the runner, pairs this vault, and does the rest. If this phone already has the runner, pairing directly also works."
      );
    } else if (this.ctx.desktop === true) {
      how.setText(
        (this.choice.mode === "clone" ? "The clone runs on this computer with its own git; if the repository has several branches, you choose one first." : "The repository is created on this computer with its own git.") + " If there is a repository in that place already, this vault simply uses it. The place is saved for this computer only."
      );
    } else {
      how.setText(
        this.choice.mode === "clone" ? "The clone runs through Termux in the background; if the repository has several branches, you choose one first." : "The repository is created through Termux in the background."
      );
    }
    const btns = c.createDiv({ cls: "ngb-buttons ngb-action-buttons" });
    const main = btns.createEl("button", {
      cls: "mod-cta",
      text: route === "paste" ? "Copy command & open Termux" : this.choice.mode === "clone" ? "Clone" : "Create"
    });
    main.addEventListener("click", () => {
      this.close();
      this.ctx.onDone(this.choice, route);
    });
    if (route === "paste" && this.choice.layout !== "above") {
      const direct = btns.createEl("button", { text: "Termux is set up already: pair and continue" });
      direct.addEventListener("click", () => {
        this.close();
        this.ctx.onDone(this.choice, "direct");
      });
    }
    this.navigation(c, { back: true, advanced: true });
  }
  navigation(c, opts) {
    const nav = c.createDiv({ cls: "ngb-buttons ngb-setup-nav" });
    if (opts.back) {
      const b = nav.createEl("button", { text: "Back" });
      b.addEventListener("click", () => {
        this.back();
        this.render();
      });
    }
    if (opts.next !== void 0) {
      const n2 = nav.createEl("button", { cls: "mod-cta", text: opts.next });
      n2.addEventListener("click", () => {
        this.answer({});
        this.render();
      });
    }
    if (opts.advanced) {
      const a = nav.createEl("button", { text: "Advanced\u2026" });
      a.addEventListener("click", () => {
        this.close();
        this.ctx.onAdvanced();
      });
    }
  }
};

// src/ops/logBundle.ts
var RUNNER_LOG_TAIL_BYTES = 64 * 1024;
function tail(s, bytes) {
  if (s.length <= bytes) return { text: s, trimmed: false };
  const cut = s.slice(s.length - bytes);
  const nl = cut.indexOf("\n");
  return { text: nl >= 0 ? cut.slice(nl + 1) : cut, trimmed: true };
}
function buildLogBundle(parts) {
  const out2 = [];
  out2.push("Native Git Bridge: operation log bundle");
  out2.push(`Collected: ${parts.now}`);
  out2.push("");
  out2.push("## Environment");
  for (const [k, v] of Object.entries(parts.facts)) out2.push(`${k}: ${redact(v)}`);
  out2.push("");
  out2.push(`## Plugin operation log (${parts.entries.length} entries, oldest first)`);
  if (parts.entries.length === 0) {
    out2.push("(empty)");
  } else {
    for (const e of parts.entries) {
      out2.push(`${e.ts} [${e.level}] ${e.action}: ${e.message}`);
      if (e.detail !== void 0 && e.detail !== "") {
        out2.push(...e.detail.split("\n").map((l) => `    ${l}`));
      }
    }
  }
  out2.push("");
  out2.push("## Termux runner log (runtime/runner.log)");
  if (parts.runnerLog === null) {
    out2.push("(not present: the runner has not written one to this vault yet)");
  } else {
    const t = tail(parts.runnerLog, RUNNER_LOG_TAIL_BYTES);
    if (t.trimmed) out2.push(`(trimmed to the last ${RUNNER_LOG_TAIL_BYTES} bytes)`);
    out2.push(redact(t.text).trimEnd());
  }
  out2.push("");
  const streams = parts.progress ?? [];
  out2.push(`## Progress streams (${streams.length}, newest first)`);
  if (streams.length === 0) {
    out2.push("(none: no recent operation streamed one, or the runner predates them)");
  } else {
    for (const s of streams) {
      out2.push("");
      out2.push(`### ${s.id}${s.action !== void 0 && s.action !== "" ? ` - ${s.action}` : ""}`);
      out2.push(s.text === "" ? "(empty)" : s.text);
    }
  }
  out2.push("");
  return out2.join("\n");
}
var LOG_NOTE_GLOB = "ngb-log-*.md";
function logBundleName(now) {
  return `ngb-log-${now.replace(/[:.]/g, "-").slice(0, 19)}.txt`;
}

// src/ops/repairJob.ts
function missingOids(fsckMissing, cap = 64) {
  const seen = /* @__PURE__ */ new Set();
  for (const m of fsckMissing.matchAll(/\b[0-9a-f]{40}\b/g)) {
    seen.add(m[0]);
    if (seen.size >= cap) break;
  }
  return [...seen];
}
function decideStaleLock(f, freshSeconds = 120) {
  if (!f.lockExists) return { kind: "no-lock" };
  if (f.liveGit && f.lockAgeSeconds !== null && f.lockAgeSeconds <= freshSeconds) {
    return { kind: "running" };
  }
  if (f.liveProcesses.length === 0) return { kind: "corpse" };
  return { kind: "ask-kill" };
}
function planRepair(f) {
  const plan = [];
  const lock = decideStaleLock(f.lock);
  if (lock.kind === "corpse") plan.push({ step: "lock", act: "remove-corpse" });
  else if (lock.kind === "running") plan.push({ step: "lock", act: "wait-running" });
  else if (lock.kind === "ask-kill") plan.push({ step: "lock", act: "ask-kill" });
  if (!f.identity.any || !f.identity.local) {
    plan.push({ step: "identity", act: "offer-set" });
  } else if (f.identity.hasGlobalKey) {
    plan.push({ step: "identity", act: "offer-drop-global" });
  }
  if (f.globalCredHelper) {
    plan.push({ step: "cred-helper", act: "offer-reset" });
    if (f.localCredHelper) plan.push({ step: "cred-helper", act: "offer-drop-global" });
  }
  if (f.sparse.enabled) {
    if (f.sparse.cone) plan.push({ step: "sparse", act: "cone-needs-decision" });
    else if (f.sparse.foreign) {
      plan.push({ step: "sparse", act: "foreign-needs-decision" });
    } else if (!f.sparse.hasBase || f.sparse.hasEmptyingDefault) {
      plan.push({ step: "sparse", act: "repair-definition" });
    }
  }
  if (f.historyCut) plan.push({ step: "history", act: "deepen" });
  if (f.rescueBranches.length > 0) plan.push({ step: "leftovers", act: "rescue-branches" });
  if (f.previousGitDirs.length > 0) plan.push({ step: "leftovers", act: "previous-git" });
  return plan;
}
function decideRepair(stage, findings, ctx) {
  const oids = missingOids(findings.fsckMissing);
  if (oids.length === 0) {
    return findings.fsckRemaining.trim() === "" ? { kind: "clean" } : { kind: "damaged" };
  }
  if (stage === "scan") return { kind: "fetch-missing", oids };
  if (stage === "fetch-missing") return { kind: "ask-refetch" };
  if (ctx.hasUpstream && (ctx.ahead > 0 || ctx.cacheTreeBroken)) return { kind: "offer-reset" };
  if (ctx.shallow) return { kind: "missing-shallow" };
  return { kind: "missing-remote" };
}
function summarizeFsckMissing(text) {
  const counts = /* @__PURE__ */ new Map();
  for (const raw of text.split("\n")) {
    const line = raw.trim();
    if (line === "") continue;
    counts.set(line, (counts.get(line) ?? 0) + 1);
  }
  return [...counts.entries()].map(([line, n2]) => n2 > 1 ? `${line} (\xD7${n2})` : line).join("\n");
}
function countLines(field) {
  return (field ?? "").split("\n").filter((l) => l.trim() !== "").length;
}
function repairRefetchLine(refetched, pending) {
  const parts = [];
  if (refetched > 0) parts.push(` Downloaded ${refetched === 1 ? "it" : `${refetched} of them`} again from the remote.`);
  if (pending > 0) {
    parts.push(
      ` ${pending === 1 ? "One" : String(pending)} could not be downloaded again because the remote cannot be reached; git fetches ` + (pending === 1 ? "it" : "them") + " when the device is online, and until then some actions (unstage, reset) ask for the network."
    );
  }
  return parts.join("");
}
function hiddenPutBackLine(total) {
  const n2 = Number(total ?? "0");
  if (!Number.isFinite(n2) || n2 <= 0) return "";
  return ` ${n2 === 1 ? "1 hidden file was" : `${n2} hidden files were`} put back as in the last commit (nothing on disk changed).`;
}

// src/git/pathLimits.ts
var MAX_SEGMENT_BYTES = 200;
var MAX_PATH_CHARS = 180;
var utf8 = new TextEncoder();
function segmentBytes(segment) {
  return utf8.encode(segment).length;
}
function checkPathLimits(paths) {
  const out2 = [];
  for (const path of paths) {
    const segments = path.split("/");
    const name = segments[segments.length - 1] ?? "";
    const dirTooLong = segments.slice(0, -1).some((s) => segmentBytes(s) > MAX_SEGMENT_BYTES);
    if (dirTooLong || segmentBytes(name) > MAX_SEGMENT_BYTES) {
      out2.push({ path, reason: "segment-bytes", needsFolderRename: dirTooLong });
      continue;
    }
    if (path.length > MAX_PATH_CHARS) {
      const dirLen = path.length - name.length;
      out2.push({ path, reason: "path-length", needsFolderRename: dirLen > MAX_PATH_CHARS - 12 });
    }
  }
  return out2;
}
function truncateToBytes(s, maxBytes) {
  let bytes = 0;
  let out2 = "";
  for (const ch of s) {
    const b = utf8.encode(ch).length;
    if (bytes + b > maxBytes) break;
    bytes += b;
    out2 += ch;
  }
  return out2;
}
function proposeRename(path, taken) {
  const issue = checkPathLimits([path])[0];
  if (issue === void 0) return null;
  if (issue.needsFolderRename) return null;
  const cut = path.lastIndexOf("/");
  const dir = cut >= 0 ? path.slice(0, cut + 1) : "";
  const name = cut >= 0 ? path.slice(cut + 1) : path;
  const dot = name.lastIndexOf(".");
  const ext = dot > 0 ? name.slice(dot) : "";
  const stem = dot > 0 ? name.slice(0, dot) : name;
  const byteBudget = MAX_SEGMENT_BYTES - segmentBytes(ext) - 3;
  const charBudget = Math.max(8, MAX_PATH_CHARS - dir.length - ext.length - 3);
  let base = truncateToBytes(stem, byteBudget).slice(0, charBudget).trimEnd();
  if (base === "") base = "untitled";
  let candidate = `${dir}${base}${ext}`;
  for (let n2 = 2; taken.has(candidate) || candidate === path; n2++) {
    candidate = `${dir}${base} ${n2}${ext}`;
    if (n2 > 99) return null;
  }
  return candidate;
}

// src/git/branches.ts
function parseBranchList(raw) {
  const local = [];
  const remote = [];
  for (const line of raw.split(/\r?\n/)) {
    const [refname = "", hash = "", upstream = "", head = "", date = ""] = line.split("	");
    if (refname.startsWith("refs/heads/")) {
      local.push({ name: refname.slice(11), hash, upstream, current: head.trim() === "*", date });
    } else if (refname.startsWith("refs/remotes/")) {
      const ref = refname.slice(13);
      const slash = ref.indexOf("/");
      if (slash === -1 || ref.endsWith("/HEAD")) continue;
      remote.push({ ref, name: ref.slice(slash + 1), hash, date });
    }
  }
  local.sort((a, b) => Number(b.current) - Number(a.current) || a.name.localeCompare(b.name));
  const names = new Set(local.map((b) => b.name));
  const seen = /* @__PURE__ */ new Set();
  const remoteOnly = remote.filter((b) => !names.has(b.name) && !seen.has(b.name) && seen.add(b.name) !== void 0).sort((a, b) => a.name.localeCompare(b.name));
  return { local, remoteOnly };
}
function branchNameProblem(name, existing) {
  if (name === "") return "Enter a name.";
  if (name.length > 100) return "The name is longer than 100 characters.";
  if (!/^[A-Za-z0-9]/.test(name)) return "The name starts with a letter or a digit.";
  if (!/^[A-Za-z0-9._/-]*$/.test(name)) return "Use letters, digits, dots, dashes, underscores and slashes only.";
  if (name.includes("..") || name.endsWith(".lock") || name.endsWith("/") || name.includes("//")) {
    return "Git does not accept this name.";
  }
  if (existing.includes(name)) return "A branch with this name already exists.";
  return "";
}

// src/ui/BranchesModal.ts
var import_obsidian18 = require("obsidian");
var BranchesModal = class extends import_obsidian18.Modal {
  constructor(app, actions) {
    super(app);
    this.actions = actions;
    this.list = null;
    this.busy = false;
  }
  onOpen() {
    this.modalEl.addClass("ngb-modal", "ngb-branches-modal");
    this.titleEl.setText("Branches");
    this.contentEl.createEl("p", { cls: "ngb-settings-note", text: "Reading the branches\u2026" });
    void this.run(() => this.actions.load());
  }
  onClose() {
    this.contentEl.empty();
  }
  /** One change at a time; a null answer keeps the list that is on screen. */
  async run(change) {
    if (this.busy) return;
    this.busy = true;
    this.render();
    const next = await change();
    this.busy = false;
    if (next !== null) this.list = next;
    this.render();
  }
  render() {
    const c = this.contentEl;
    c.empty();
    const list = this.list;
    if (list === null) {
      c.createEl("p", {
        cls: "ngb-settings-note",
        text: this.busy ? "Reading the branches\u2026" : "The branches could not be read."
      });
      return;
    }
    const button = (row, label2, onClick, danger = false) => {
      const btn = row.createEl("button", { text: label2, cls: danger ? "mod-warning" : "" });
      btn.disabled = this.busy;
      btn.addEventListener("click", onClick);
    };
    const section = (title) => {
      c.createEl("h4", { cls: "ngb-branches-heading", text: title });
      return c.createDiv({ cls: "ngb-branches-list" });
    };
    const local = section("On this device");
    for (const b of list.local) {
      const row = local.createDiv({ cls: "ngb-branch-row" });
      const names = row.createDiv({ cls: "ngb-branch-names" });
      names.createDiv({ cls: "ngb-branch-name", text: b.name });
      names.createDiv({
        cls: "ngb-settings-note",
        text: b.current ? b.upstream !== "" ? `You are here. Follows ${b.upstream}.` : "You are here. Follows no branch of the remote." : b.upstream !== "" ? `Follows ${b.upstream}.` : "Follows no branch of the remote."
      });
      if (b.current) {
        if (b.upstream === "") {
          button(row.createDiv({ cls: "ngb-branch-actions" }), "Publish", () => void this.run(() => this.actions.publish()));
        }
        continue;
      }
      const acts = row.createDiv({ cls: "ngb-branch-actions" });
      button(acts, "Switch", () => void this.run(() => this.actions.switchTo(b.name)));
      button(acts, "Merge", () => void this.run(() => this.actions.merge(b.name)));
      button(acts, "Delete", () => void this.run(() => this.actions.remove(b.name)), true);
    }
    if (list.local.length === 0) {
      local.createEl("p", { cls: "ngb-settings-note", text: "No branch yet: the repository has no commit." });
    }
    if (list.remoteOnly.length > 0) {
      const remote = section("On the remote only");
      for (const b of list.remoteOnly) {
        const row = remote.createDiv({ cls: "ngb-branch-row" });
        const names = row.createDiv({ cls: "ngb-branch-names" });
        names.createDiv({ cls: "ngb-branch-name", text: b.name });
        names.createDiv({ cls: "ngb-settings-note", text: `As of the last fetch: ${b.ref}.` });
        const acts = row.createDiv({ cls: "ngb-branch-actions" });
        button(acts, "Switch", () => void this.run(() => this.actions.switchTo(b.name, b.ref)));
        button(acts, "Merge", () => void this.run(() => this.actions.merge(b.name, b.ref)));
      }
    }
    c.createEl("h4", { cls: "ngb-branches-heading", text: "New branch" });
    const form = c.createDiv({ cls: "ngb-branch-new" });
    const input = form.createEl("input", { type: "text", cls: "ngb-branch-input" });
    input.placeholder = "feature/new-idea";
    input.setAttribute("aria-label", "Name of the new branch");
    input.disabled = this.busy;
    const note2 = c.createDiv({ cls: "ngb-invalid" });
    const submit = () => {
      const name = input.value.trim();
      const problem = branchNameProblem(
        name,
        list.local.map((b) => b.name)
      );
      if (problem !== "") {
        note2.setText(problem);
        return;
      }
      void this.run(() => this.actions.create(name));
    };
    button(form, "Create and switch", submit);
    input.addEventListener("keydown", (ev) => {
      if (ev.key === "Enter") submit();
    });
    c.createEl("p", {
      cls: "ngb-settings-note",
      text: "The new branch starts from the commit you are on and exists on this device until you push it."
    });
  }
};

// src/ui/RunnerOutputView.ts
var import_obsidian19 = require("obsidian");
var NGB_OUTPUT_VIEW = "native-git-bridge-output";
var NGB_OUTPUT_ICON = "terminal";
var RunnerOutputView = class extends import_obsidian19.ItemView {
  constructor(leaf, actions) {
    super(leaf);
    this.actions = actions;
    /** Text node of the stream, replaced in place so scrolling survives. */
    this.streamEl = null;
    this.streamBox = null;
    this.headlineEl = null;
    this.factsEl = null;
    this.cancelBtn = null;
    this.refreshBtn = null;
    this.wrapBtn = null;
    // Prefix fields to avoid shadowing inherited Obsidian methods.
    this.outTab = "current";
    this.tabBtns = /* @__PURE__ */ new Map();
    /** The panel body: the ONE scroller; the console field has none of its own. */
    this.panelBodyEl = null;
    this.last = null;
    /** True while a snapshot is being gathered, so ticks cannot overlap. */
    this.polling = false;
  }
  getViewType() {
    return NGB_OUTPUT_VIEW;
  }
  getDisplayText() {
    return "Native Git output";
  }
  getIcon() {
    return NGB_OUTPUT_ICON;
  }
  async onOpen() {
    try {
      this.renderShell();
      await this.tick();
      this.registerInterval(window.setInterval(() => void this.tick(), 1e3));
    } catch (e) {
      const c = this.contentEl;
      c.empty();
      c.createEl("pre", {
        text: `The output panel could not draw itself: ${e instanceof Error ? e.stack ?? e.message : String(e)}`
      });
    }
  }
  /** One refresh: gather what the selected tab needs, update text in place. */
  async tick() {
    if (this.polling) return;
    this.polling = true;
    try {
      const snap = await this.actions.snapshot({
        runnerLog: this.outTab === "runner",
        past: this.outTab === "past",
        opLog: this.outTab === "oplog"
      });
      this.last = snap;
      this.apply(snap);
    } catch (e) {
      if (this.streamEl) {
        this.streamEl.setText(
          `Could not read the plugin's state: ${e instanceof Error ? e.message : String(e)}

Retrying every second.`
        );
      }
    } finally {
      this.polling = false;
    }
  }
  renderShell() {
    const c = this.contentEl;
    c.empty();
    c.addClass("ngb-status-view", "ngb-output-view");
    const headEl = c.createDiv({ cls: "ngb-sv-head" });
    const body = c.createDiv({ cls: "ngb-sv-body" });
    this.panelBodyEl = body;
    const footBar = c.createDiv({ cls: "ngb-sv-footbar" });
    const mobile = import_obsidian19.Platform.isPhone;
    const bar = (mobile ? footBar : headEl).createDiv({ cls: "ngb-sv-toolbar" });
    this.tabBtns.clear();
    const tabBtn = (tab, icon, label2) => {
      const b = bar.createEl("button", { cls: "clickable-icon ngb-sv-icon ngb-out-tab" });
      b.setAttribute("aria-label", label2);
      (0, import_obsidian19.setIcon)(b, icon);
      b.addEventListener("click", () => this.setTab(tab));
      this.tabBtns.set(tab, b);
    };
    tabBtn("current", "activity", "Live operation");
    tabBtn("past", "layers", "Earlier operations");
    tabBtn("runner", "scroll", "Termux runner log");
    tabBtn("oplog", "file-clock", "Plugin operation log");
    bar.createDiv({ cls: "ngb-out-tab-sep" });
    const wrapBtn = bar.createEl("button", { cls: "clickable-icon ngb-sv-icon" });
    wrapBtn.setAttribute("aria-label", "Wrap long lines");
    (0, import_obsidian19.setIcon)(wrapBtn, "wrap-text");
    wrapBtn.addEventListener("click", () => {
      void (async () => {
        try {
          await this.actions.toggleWrapLines();
        } finally {
          this.applyWrapState();
        }
      })();
    });
    this.wrapBtn = wrapBtn;
    const refreshBtn = bar.createEl("button", { cls: "clickable-icon ngb-sv-icon" });
    refreshBtn.setAttribute("aria-label", "Read the output again now");
    (0, import_obsidian19.setIcon)(refreshBtn, "refresh-cw");
    refreshBtn.addEventListener("click", () => void this.tick());
    this.refreshBtn = refreshBtn;
    const strip2 = headEl.createDiv({ cls: "ngb-sv-strip" });
    const stripLeft = strip2.createDiv({ cls: "ngb-sv-strip-left" });
    const cancel = stripLeft.createEl("button", {
      cls: "clickable-icon ngb-sv-icon ngb-sv-icon-warn ngb-sv-cancel-slot"
    });
    cancel.setAttribute("aria-label", "Cancel current operation");
    (0, import_obsidian19.setIcon)(cancel, "x");
    cancel.addEventListener("click", () => this.actions.cancel());
    this.cancelBtn = cancel;
    this.headlineEl = stripLeft.createSpan({ cls: "ngb-sv-progress-text" });
    const stripRight = strip2.createDiv({ cls: "ngb-sv-strip-right" });
    const histBtn = stripRight.createEl("button", { cls: "clickable-icon ngb-sv-icon" });
    histBtn.setAttribute("aria-label", "Repository history");
    (0, import_obsidian19.setIcon)(histBtn, "history");
    histBtn.addEventListener("click", () => this.actions.openHistoryPanel());
    const statusBtn = stripRight.createEl("button", { cls: "clickable-icon ngb-sv-icon" });
    statusBtn.setAttribute("aria-label", "Git panel");
    (0, import_obsidian19.setIcon)(statusBtn, "git-branch");
    statusBtn.addEventListener("click", () => this.actions.openStatusPanel());
    this.streamBox = body.createEl("pre", { cls: "ngb-out-stream" });
    this.streamEl = this.streamBox.createEl("code");
    this.streamEl.setText("Reading\u2026");
    this.headlineEl?.setText("\u2026");
    this.factsEl = body.createDiv({ cls: "ngb-out-facts" });
    this.applyTabState();
    this.applyWrapState();
  }
  /** The wrap toggle's highlight and the console's class, from the saved pref. */
  applyWrapState() {
    const on = this.actions.wrapLines();
    if (this.wrapBtn) {
      this.wrapBtn.toggleClass("ngb-sv-icon-active", on);
      this.wrapBtn.style.color = on ? "var(--text-accent)" : "";
      this.wrapBtn.setAttribute("aria-pressed", on ? "true" : "false");
    }
    this.streamBox?.toggleClass("ngb-out-wrap", on);
  }
  /**
   * Back to the live-operation tab. Called by whatever OPENS the panel: the
   * view survives in the workspace, so without this a tab selected an hour ago
   * is what a fresh "show me what is happening" tap would land on.
   */
  showLive() {
    if (this.outTab === "current") return;
    this.outTab = "current";
    this.applyTabState();
  }
  /**
   * Select a tab. Tapping the active one still returns to the live view (the
   * pre-Live-button habit keeps working), and the Live tab itself is idempotent
   * because "current" is what a deselection falls back to anyway.
   */
  setTab(tab) {
    this.outTab = this.outTab === tab ? "current" : tab;
    this.applyTabState();
    void this.tick();
  }
  applyTabState() {
    for (const [tab, btn] of this.tabBtns) {
      btn.toggleClass("ngb-out-tab-on", this.outTab === tab);
      btn.setAttribute("aria-pressed", this.outTab === tab ? "true" : "false");
    }
    if (this.factsEl) {
      if (this.outTab === "current") this.factsEl.show();
      else this.factsEl.hide();
    }
  }
  apply(s) {
    this.applyWrapState();
    const running = s.action !== null;
    if (this.cancelBtn) {
      if (running) this.cancelBtn.show();
      else this.cancelBtn.hide();
    }
    this.refreshBtn?.toggleClass("ngb-anim-spin", running);
    if (this.headlineEl) {
      this.headlineEl.toggleClass("ngb-sv-progress-idle", !running);
      this.headlineEl.setText(
        s.stateText ?? (running ? `${s.action}\u2026 ${s.elapsedSeconds}s` : "Idle")
      );
    }
    if (this.streamEl && this.streamBox) {
      const text = this.contentFor(s, running);
      if (this.streamEl.textContent !== text) {
        const box = this.panelBodyEl ?? this.streamBox;
        const atBottom = box.scrollHeight - box.scrollTop - box.clientHeight < 24;
        this.streamEl.setText(text);
        if (atBottom) box.scrollTop = box.scrollHeight;
      }
    }
    if (this.factsEl) {
      this.factsEl.empty();
      const row = (label2, value, warn = false) => {
        const r = this.factsEl.createDiv({ cls: "ngb-out-fact" });
        r.createSpan({ cls: "ngb-out-fact-label", text: label2 });
        const v = r.createSpan({ cls: "ngb-out-fact-value", text: value });
        if (warn) v.addClass("ngb-out-fact-warn");
      };
      if (running) {
        row("Request", s.requestId ?? "-");
        row("Budget", `${s.timeoutSeconds}s`);
        row(
          "Companion",
          s.companionAcked ? "started Termux for this request" : "no acknowledgement yet",
          !s.companionAcked
        );
        row("Queued requests", String(s.queued), s.queued > 1);
        if (s.stream === "" && s.elapsedSeconds > 20) {
          row(
            "Nothing yet",
            "the runner may be waiting for its lock: see the runner log below",
            true
          );
        }
      } else if (s.lastVerdict !== null) {
        row("Last operation", s.lastVerdict);
      }
    }
  }
  /** What the console field shows, decided by the selected tab. */
  contentFor(s, running) {
    if (this.outTab === "runner") {
      return s.runnerLog !== "" ? s.runnerLog : "The runner has not written a log to this vault yet.";
    }
    if (this.outTab === "oplog") {
      return s.opLog !== "" ? s.opLog : "The operation log is empty.";
    }
    if (this.outTab === "past") {
      if (s.past.length === 0) return "No earlier streams. They are kept for 24 hours.";
      return s.past.map((p) => `\u2500\u2500 ${p.action} \xB7 ${p.id} \u2500\u2500
${p.text}`).join("\n\n");
    }
    return s.stream !== "" ? s.stream : running ? "Waiting for the runner to say something.\n\nA request that has only just been written shows nothing for a second or two. If this stays empty, the runner has not picked the request up: the facts below say whether it was even asked to." : "Nothing is running.\n\nThe last operation's output stays here until the next one starts.";
  }
};

// src/main.ts
var DEFAULT_SHARED_PREFS = {
  showStatusBar: true,
  showRibbonIcon: true,
  wrapDiffLines: false,
  sideBySideDiff: false,
  wrapOutputLines: false,
  showInvisibles: false,
  keepLineSelection: false,
  showChangeWords: true,
  showExplorerSigns: true,
  showMenuHeader: true,
  openOutputForLongOps: false,
  inlineDiffUnit: "word",
  showConflictMarkers: false,
  commitTemplates: [],
  commitTemplatesSeeded: false,
  commitDateFormat: DEFAULT_COMMIT_DATE_FORMAT,
  treeView: false,
  historyGraph: false,
  historyAllBranches: false,
  historyRemotes: false,
  customColors: false,
  colorsLight: { ...DEFAULT_COLORS.light },
  colorsDark: { ...DEFAULT_COLORS.dark }
};
function failureDetail(result) {
  const err = result.error;
  if (!err) return void 0;
  const parts = [`${err.code}: ${err.message}`];
  if (err.stdout !== void 0 && err.stdout.trim() !== "") parts.push(`stdout:
${err.stdout.trimEnd()}`);
  if (err.stderr !== void 0 && err.stderr.trim() !== "") parts.push(`stderr:
${err.stderr.trimEnd()}`);
  return parts.join("\n");
}
function abortMergeFailure(result) {
  const err = result.error;
  if (err?.code !== "GIT_FAILED") return { offerReapply: false, lines: [] };
  return {
    offerReapply: true,
    lines: [
      err.message,
      "The usual cause is a sparse checkout that has drifted from the index: aborting has to put the working tree back, and it cannot restore a file it is not allowed to materialise. Git's own output is below.",
      "Reapplying the sparse rules puts the two back in step, and the abort then normally succeeds on the next try. Nothing is deleted by it and no history is touched."
    ]
  };
}
var MARKER_KEY = "active-op";
var REPAIR_JOB_KEY = "repair-job";
var LAST_SYNC_KEY = "last-sync";
var RECENT_COMMIT_MESSAGES_KEY = "recent-commit-messages";
var NativeGitBridgePlugin = class extends import_obsidian20.Plugin {
  constructor() {
    super(...arguments);
    this.sharedPrefs = { ...DEFAULT_SHARED_PREFS };
    this.statusBar = null;
    this.settingTab = null;
    /**
     * The file explorer's signs: a lookup table rebuilt from every status, and
     * the controller that paints it onto rows it does not own. The table is
     * kept here rather than derived on demand because the explorer asks per
     * row, thousands of times on a real vault, and the status changes once.
     */
    this.explorerSignTable = {
      files: /* @__PURE__ */ new Map(),
      predicted: /* @__PURE__ */ new Map(),
      folders: /* @__PURE__ */ new Map(),
      predictedFolders: /* @__PURE__ */ new Set()
    };
    /**
     * Keep events newer than the start of the last status request. Its result may
     * predate those changes.
     */
    this.signPredictions = /* @__PURE__ */ new Map();
    this.explorerSigns = new ExplorerSignsController(
      this.app,
      () => this.explorerSignTable,
      () => this.sharedPrefs.showExplorerSigns
    );
    this.activeCancel = null;
    /**
     * Preserve insertion order for overlapping reads. Queue cleanup must account
     * for every outstanding request.
     */
    /** The modification time of main.js last read, so an unchanged file is not read again. */
    this.selfUpdateMtime = 0;
    /** The build on disk already announced or being reloaded into: once per build. */
    this.selfUpdateSeen = "";
    this.inFlight = /* @__PURE__ */ new Map();
    /**
     * How the last finished operation ended, for the output panel.
     *
     * Kept because that panel is usually opened AFTER something went wrong, and a
     * panel that says only "Idle" over the output of a failed sync leaves the
     * reader to guess whether the sync failed or never ran.
     */
    this.lastVerdict = null;
    /** Which request the display slots below currently belong to. */
    this.runningId = null;
    /**
     * The panel is showing a status nobody has read since the repository last
     * moved: an operation failed, timed out or was cancelled without bringing
     * fresh status back. Cleared the moment any status is absorbed.
     */
    this.statusStale = false;
    this.progressText = null;
    /** Human-readable step name while the multi-step repair runs, else null. */
    this.repairJobStep = null;
    /**
     * What the runner said it is doing (newest progress-stream line), kept apart
     * from `progressText` so the state line stays short and stable while this
     * one changes with every step. The panels draw it on a reserved second line.
     */
    this.progressDetail = null;
    /**
     * The newest line the runner has streamed for the request in flight, and the
     * id it belongs to. Kept as a field because the ticker that renders it is
     * synchronous and reading a file is not: the read is started from one tick
     * and shown by the next.
     */
    this.liveProgress = null;
    this.runningAction = null;
    /** Target path of the running action, when it is per-path (stage/unstage/discard file). */
    this.runningPath = null;
    this.lastStatus = null;
    this.lastAutoSyncMs = 0;
    /** Every qualifying vault event bumps this; a sync that pushed records where it stood when it STARTED. */
    this.editCount = 0;
    this.editsSyncedUpTo = 0;
    /** One log line per stretch of skipped ticks, not one per tick. */
    this.periodicSkipLogged = false;
    /** The confirmed half of the explorer table, for the predictions to check against. */
    this.confirmedSignTable = /* @__PURE__ */ new Map();
    this.statusPollId = null;
    this.periodicSyncId = null;
    this.nextPeriodicSyncAt = null;
    this.lastPeriodicSyncTickAt = null;
    /**
     * Ask Termux to pair THIS vault, without re-running the installer.
     *
     * The trigger the companion sends is fixed and carries no vault identity, so
     * the request goes the other way: the plugin drops a claim file into its own
     * runtime folder and triggers a runner run. The runner, when it has nothing
     * else to do, finds the claim, verifies the folder really is a repository of
     * its own, generates the token IN TERMUX and answers with a pairing file.
     * Nothing secret leaves Termux, and nothing the claim contains is trusted.
     *
     * Poll interval and budget are fields so tests can shrink them.
     */
    this.pairingPollMs = 500;
    this.pairingWaitMs = PAIRING_WAIT_MS;
    /**
     * For a repository above the vault, let the installer confirm both paths in
     * one terminal session.
     */
    /** Folders between this vault and its repository per a pending setup intent; 0 when none. */
    this.setupIntentAbove = 0;
    /**
     * The last thing the runner said about whether a repository exists at the
     * profile's directory. Set by a `REPO_MISSING` answer, cleared by a status
     * that carried a branch. It is how `vaultHasRepository` answers for the one
     * arrangement where the vault cannot look for `.git` itself: with the vault
     * INSIDE the repository, `.git` lies above the vault, out of the adapter's
     * reach, and a profile the installer paired for bootstrap has none yet.
     */
    this.repoMissingReported = false;
    /**
     * Require a confirmed absence before offering Create. An unavailable
     * repository may still exist.
     */
    this.noRepository = false;
    /**
     * Whether a status has said what the remote is. Until one has, an empty
     * `lastRemoteUrl` means "not asked", and nothing is switched off for it.
     */
    this.remoteKnown = false;
    /** Remote URL of the repository as of the last status (already redacted by the runner). */
    this.lastRemoteUrl = "";
    /** Older runners omit the offset when the vault and repository roots coincide. */
    this.rootOffset = ROOTS_COINCIDE;
    /** One `exclude-add` per session at most; the runner's own add is idempotent. */
    this.trashExcludeChecked = false;
    /** The same, for the log-bundle notes (`LOG_NOTE_GLOB`). */
    this.logNoteExcludeChecked = false;
    /**
     * Warn once per session when the Termux-side runner predates this plugin
     * build. Updating main.js in the vault does not touch the runner script, so a
     * stale runner is a genuinely common failure mode (it shows up as
     * RUNNER_INTERNAL / serialization errors).
     */
    this.runnerVersionWarned = false;
    this.companionSetupAutoOpened = false;
    /** Last runner version reported by a result (0 = never heard from). */
    this.lastRunnerVersion = 0;
    /** Present only on a desktop the plugin can start git on. */
    this.desktop = null;
    /** Probe window used by the missing-companion detection; tests shrink it. */
    this.companionProbeMs = 4e3;
    /** Time of the last obsidian://native-git-bridge-ack from the companion. */
    this.lastCompanionAckMs = 0;
    /** What the companion reported about Termux (null until the first ack). */
    this.lastAckTermuxInstalled = null;
    /** Companion version from its ack ("" until one arrives). */
    this.lastCompanionVersion = "";
    this.ackWaiters = [];
    // -------------------- repo config management (sparse / gitignore / exclude)
    /** In-memory caches so the file context menu can decide add-vs-remove synchronously. */
    this.gitignoreLines = [];
    this.excludeLines = [];
    // ------------------------------------------------------------ submodules
    /** Set before a pull, sync or clone; the status it brings back may then say "Update submodules". */
    this.submoduleHintArmed = false;
    /** True while one status is being taken in, so its parts do not each redraw the settings. */
    this.absorbingStatus = false;
    /** Sets of no-longer-hidden protected paths already asked about this session. */
    this.sparseReconcileOffered = /* @__PURE__ */ new Set();
    /** The host of the remote that last refused for want of a login. */
    this.lastLoginHost = "";
    /** One notice per run of automatic pushes refused for size; a push that succeeds clears it. */
    this.sizeRefusalNoticed = false;
    /** Whether the last automatic sync was held back for size; one notice until a sync commits again. */
    this.largeAutoNoticed = false;
    /** ngb-rescue branches as of the last status; what the palette command offers. */
    this.lastRescueBranches = [];
    /** The two ends of a merge in progress, from the last first page of the extended log. */
    this.historyMerge = null;
    /** What the last status said about a merge in progress; null before the first one. */
    this.mergeSeen = null;
  }
  async onload() {
    this.store = new DeviceLocalSettingsStore(getLocalStorageBackend(), this.resolveScopeId());
    this.deviceSettings = this.store.read();
    this.rootOffset = parseRootOffset(this.deviceSettings);
    this.lastRunnerVersion = Number(this.store.getValue("last-runner-version") ?? 0) || 0;
    this.lastCompanionVersion = this.store.getValue("last-companion-version") ?? "";
    this.log = new OperationLog(this.store);
    this.log.add("info", "plugin", `Loaded ${this.manifest.version}, build ${BUILD_STAMP}.`);
    const data = await this.loadData();
    this.sharedPrefs = { ...DEFAULT_SHARED_PREFS, ...data ?? {} };
    this.sharedPrefs.colorsLight = sanitizeColorSet(this.sharedPrefs.colorsLight, "light");
    this.sharedPrefs.colorsDark = sanitizeColorSet(this.sharedPrefs.colorsDark, "dark");
    if (!this.sharedPrefs.commitTemplatesSeeded) {
      const missing = DEFAULT_COMMIT_TEMPLATES.filter(
        (t) => !this.sharedPrefs.commitTemplates.includes(t)
      );
      this.sharedPrefs.commitTemplates = [...this.sharedPrefs.commitTemplates, ...missing];
      this.sharedPrefs.commitTemplatesSeeded = true;
      await this.saveData(this.sharedPrefs);
    }
    registerIcons();
    const paths = new RuntimePaths(this.app.vault.configDir);
    this.client = new BridgeClient(this.makeRuntimeFS(), paths);
    this.setUpBridgeKind();
    this.lock = new OperationLock((marker) => this.persistMarker(marker));
    if (this.sharedPrefs.showStatusBar) {
      this.statusBar = new StatusBarController(this.addStatusBarItem(), () => this.openStatusModal());
    }
    if (this.sharedPrefs.showRibbonIcon) {
      this.addRibbonIcon("git-branch", "Native Git: status panel", () => {
        void this.openStatusPanel();
        void this.cmdStatus(true);
      });
    }
    this.registerView(
      NGB_STATUS_VIEW,
      (leaf) => new StatusView(leaf, {
        // The panel's refresh button is a user asking; a vault with no
        // repository answers with the setup window (create / clone) rather
        // than a bare REPO_MISSING error.
        refresh: () => void this.cmdStatus(true, true),
        sync: () => void this.cmdSync(),
        pull: () => void this.cmdPull(),
        push: () => void this.cmdPush(),
        fetch: () => void this.cmdFetch(),
        commit: () => void this.cmdCommit(),
        stageAll: () => void this.cmdStageAll(),
        unstageAll: () => void this.cmdUnstageAll(),
        openLog: () => this.openOperationLog(),
        toggleTree: () => void this.setSharedPref({ treeView: !this.sharedPrefs.treeView }),
        folderAction: (group, folderPath, kind) => this.folderAction(group, folderPath, kind),
        openHistory: () => void this.openHistoryPanel(),
        openBranches: () => this.cmdBranches(),
        createRepository: () => void this.startRepositoryFromPanel("create"),
        cloneRepository: () => void this.startRepositoryFromPanel("clone"),
        addRemote: () => this.promptSetRemote(),
        finishInProgressOp: (kind) => kind === "merge" ? void this.cmdCommit() : void this.cmdContinueRebase(),
        abortInProgressOp: (kind) => kind === "merge" ? void this.cmdAbortMerge() : void this.cmdAbortRebase(),
        cancel: () => void this.cmdCancel(),
        openFile: (p) => this.openRepoFile(p),
        openDiff: (p, group) => void this.openStatusDiff(p, group),
        openConflict: (p, pos) => void this.openConflict(p, pos),
        stage: (p) => void this.cmdStageFile(p),
        unstage: (p) => void this.cmdUnstageFile(p),
        discard: (p, group) => this.discardPath(p, group),
        syncState: () => {
          this.pushStatusToView();
          if (!this.lastStatus) void this.probeRepository();
        },
        panelShown: () => void this.refreshStatusIfStale(),
        openOutput: () => void this.openOutputPanel(),
        showChangeWords: () => this.sharedPrefs.showChangeWords,
        fileMenu: (p, group, pos) => {
          const menu = new import_obsidian20.Menu();
          this.buildGitMenu(menu, p, group);
          menu.showAtPosition(pos);
        },
        groupAction: (group, kind) => this.groupAction(group, kind),
        groupMenu: (group, pos) => {
          const menu = new import_obsidian20.Menu();
          this.buildGroupMenu(menu, group);
          menu.showAtPosition(pos);
        }
      })
    );
    this.registerView(
      NGB_HISTORY_VIEW,
      (leaf) => new HistoryView(leaf, {
        loadPage: (skip, limit) => this.loadRepoLogPage(skip, limit),
        openDiffAtCommit: (file, entry2) => void this.openCommitDiff(file, entry2),
        openFile: (p) => this.openRepoFile(p),
        // Long press / right click on a file row: the file-at-commit menu
        // (restore, view as of the commit, diff, history, copy): the same
        // answers the file-history panel gives for the same file.
        fileMenu: (file, entry2, pos) => {
          const menu = new import_obsidian20.Menu();
          this.addMenuEntries(menu, {
            kind: "file-at-commit",
            path: file.path,
            hash: entry2.hash,
            date: entry2.date,
            subject: entry2.subject,
            code: file.code
          });
          menu.showAtPosition(pos);
        },
        progressText: () => this.progressText ?? "",
        progressDetail: () => this.progressDetail ?? "",
        openOutput: () => void this.openOutputPanel(),
        treeView: () => this.sharedPrefs.treeView,
        toggleTree: () => void this.setSharedPref({ treeView: !this.sharedPrefs.treeView }),
        graph: {
          on: () => this.sharedPrefs.historyGraph,
          allBranches: () => this.sharedPrefs.historyAllBranches,
          remotes: () => this.sharedPrefs.historyRemotes,
          toggle: () => void this.setHistoryPref({ historyGraph: !this.sharedPrefs.historyGraph }),
          toggleAllBranches: () => void this.setHistoryPref({ historyAllBranches: !this.sharedPrefs.historyAllBranches }),
          toggleRemotes: () => void this.setHistoryPref({ historyRemotes: !this.sharedPrefs.historyRemotes }),
          openBranches: () => this.cmdBranches(),
          merge: () => this.historyMerge === null ? null : {
            head: this.historyMerge.head,
            mergeHead: this.historyMerge.mergeHead,
            // The log's own count first: a status may be older than the
            // merge, or not read at all. Null when neither knows.
            conflicts: this.historyMerge.conflicts ?? (this.lastStatus?.mergeInProgress ? this.lastStatus.status.conflicted.length : null)
          }
        },
        // From the merge row: the panel may never have read a status, and
        // the conflicts are what the user came for.
        openStatusPanel: () => {
          void this.openStatusPanel();
          void this.cmdStatus(true);
        },
        rowsPerGroup: () => this.deviceSettings.rowsPerGroup
      })
    );
    this.registerView(
      NGB_DIFF_VIEW,
      (leaf) => new DiffView(leaf, {
        loadDiff: (path, from, to, limitKb) => this.loadDiffText(path, from, to, limitKb),
        applyPatch: (patch, target, reverse) => this.applyHunkPatch(patch, target, reverse),
        confirmDiscard: (lines) => new Promise((resolve) => {
          new ConfirmModal(
            this.app,
            {
              title: lines === 1 ? "Discard this line?" : `Discard ${lines} lines?`,
              body: [
                "The change is removed from the file itself. Unlike staging, this is not a move between the index and the working tree, and there is no opposite action that brings it back.",
                "Obsidian's own version history may still have the text; git will not."
              ],
              confirmLabel: "Discard",
              danger: true
            },
            (ok) => resolve(ok)
          ).open();
        }),
        confirmLargerDiff: (notice) => new Promise((resolve) => {
          new ConfirmModal(
            this.app,
            {
              title: "Show the whole diff?",
              body: overrideWarning(notice),
              confirmLabel: notice.overrideLabel ?? "Show it",
              icon: "file-diff"
            },
            (ok) => resolve(ok ? notice.overrideKb : null)
          ).open();
        }),
        wrapLines: () => this.sharedPrefs.wrapDiffLines,
        sideBySide: () => this.sharedPrefs.sideBySideDiff,
        showInvisibles: () => this.sharedPrefs.showInvisibles,
        inlineUnit: () => this.sharedPrefs.inlineDiffUnit,
        keepLineSelection: () => this.sharedPrefs.keepLineSelection,
        colors: () => this.diffColorVars(),
        progressText: () => this.progressText ?? "",
        restoreBlock: (path, hunk, commitish) => this.restoreBlockFromCommit(path, hunk, commitish),
        openFileAt: (path, commitish) => {
          if (commitish === "WORKTREE") this.openRepoFile(path);
          else void this.showFileAtCommit(path, commitish);
        }
      })
    );
    this.registerView(
      NGB_FILE_HISTORY_VIEW,
      (leaf) => new FileHistoryView(leaf, {
        loadPage: (path, skip, limit) => this.loadFileLogPage(path, skip, limit),
        loadCommitDiff: (e) => this.loadDiffText(e.pathAtCommit, `${e.hash}^`, e.hash),
        readFile: (p) => this.readRepoTextFile(p),
        writeFile: (p, text) => this.writeRepoTextFile(p, text),
        stagePatch: (patch) => this.applyHunkPatch(patch, "index", false),
        restoreWholeFile: (p, e) => this.confirmRestore(p, e),
        viewAtCommit: (e) => void this.showFileAtCommit(e.pathAtCommit, e.hash, e.date),
        progressText: () => this.progressText ?? "",
        progressDetail: () => this.progressDetail ?? "",
        wrapLines: () => this.sharedPrefs.wrapDiffLines,
        showInvisibles: () => this.sharedPrefs.showInvisibles,
        inlineUnit: () => this.sharedPrefs.inlineDiffUnit,
        colors: () => this.diffColorVars()
      })
    );
    this.registerView(
      NGB_FILE_AT_COMMIT_VIEW,
      (leaf) => new FileAtCommitView(leaf, {
        loadContent: (path, hash) => this.loadFileAtCommit(path, hash)
      })
    );
    this.registerView(
      NGB_OUTPUT_VIEW,
      (leaf) => new RunnerOutputView(leaf, {
        snapshot: (want) => this.outputSnapshot(want),
        cancel: () => void this.cmdCancel(),
        openStatusPanel: () => void this.openStatusPanel(),
        openHistoryPanel: () => void this.openHistoryPanel(),
        wrapLines: () => this.sharedPrefs.wrapOutputLines,
        toggleWrapLines: () => this.setSharedPref({ wrapOutputLines: !this.sharedPrefs.wrapOutputLines })
      })
    );
    this.registerView(
      NGB_CONFLICT_VIEW,
      (leaf) => new ConflictView(leaf, {
        readFile: (p) => this.readRepoTextFile(p),
        writeFile: (p, content) => this.writeRepoTextFile(p, content),
        stageFile: (p) => this.cmdStageFile(p),
        markersVisible: () => this.sharedPrefs.showConflictMarkers,
        showInvisibles: () => this.sharedPrefs.showInvisibles,
        wrapLines: () => this.sharedPrefs.wrapDiffLines,
        inlineUnit: () => this.sharedPrefs.inlineDiffUnit,
        colors: () => this.conflictColorVars()
      })
    );
    this.registerEvent(this.app.workspace.on("css-change", () => this.refreshDiffPanes()));
    this.settingTab = new NativeGitBridgeSettingTab(this.app, this);
    this.addSettingTab(this.settingTab);
    this.registerCommands();
    this.registerFileMenu();
    this.explorerSigns.attach(this);
    this.app.workspace.onLayoutReady(() => {
      this.registerVaultListeners();
      this.explorerSigns.schedule();
      void this.startupChecks();
      this.watchOwnFiles();
    });
    this.registerAutomaticActions();
  }
  /**
   * Detect a replaced main.js even when its version stays the same. Check the
   * modification time before reading it again.
   */
  watchOwnFiles() {
    const dir = this.manifest.dir;
    if (dir === void 0 || dir === "") return;
    const main = `${dir}/main.js`;
    let soon = null;
    const check = () => void this.checkOwnBuild(main);
    const vault = this.app.vault;
    this.registerEvent(
      vault.on("raw", (path) => {
        if (path !== main && path !== `${dir}/manifest.json`) return;
        if (soon !== null) window.clearTimeout(soon);
        soon = window.setTimeout(check, 2e3);
      })
    );
    this.register(() => {
      if (soon !== null) window.clearTimeout(soon);
    });
    this.registerInterval(window.setInterval(check, SELF_UPDATE_CHECK_SECONDS * 1e3));
    check();
  }
  async checkOwnBuild(main) {
    const adapter = this.app.vault.adapter;
    let text;
    try {
      const st = await adapter.stat(main);
      if (st === null || st.mtime === this.selfUpdateMtime) return;
      this.selfUpdateMtime = st.mtime;
      text = await adapter.read(main);
    } catch {
      return;
    }
    const verdict = compareBuilds(BUILD_STAMP, readBuildStamp(text));
    if (verdict.kind !== "differs" || verdict.onDisk === this.selfUpdateSeen) return;
    this.selfUpdateSeen = verdict.onDisk;
    if (this.selfStore("get") === verdict.onDisk) {
      this.log.add(
        "warn",
        "plugin",
        `main.js on disk says build ${verdict.onDisk}, but after a reload into it build ${verdict.running} runs; not reloading again. Restart Obsidian or reinstall the plugin.`
      );
      return;
    }
    this.log.add(
      "info",
      "plugin",
      `main.js on disk is build ${verdict.onDisk} (${verdict.newer ? "newer" : "older"}), running ${verdict.running}.`
    );
    if (this.deviceSettings.reloadWhenUpdatedOnDisk) {
      this.reloadSelfWhenIdle(verdict.onDisk);
      return;
    }
    const frag = createFragment();
    const msg = frag.createDiv();
    msg.textContent = verdict.newer ? `Native Git Bridge was updated in this vault (build ${verdict.onDisk}); the one running is build ${verdict.running}. Reload it to use the new one.` : `The Native Git Bridge files in this vault are an older build (${verdict.onDisk}) than the one running (${verdict.running}), probably from a pull. Reloading runs the files in the vault.`;
    const btn = frag.createEl("button", { text: "Reload plugin" });
    const notice = new import_obsidian20.Notice(frag, 0);
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      notice.hide();
      this.reloadSelfWhenIdle(verdict.onDisk);
    });
  }
  /**
   * The build the last self-reload went to, kept across the reload in
   * Obsidian's vault-scoped local storage; the loop guard of checkOwnBuild.
   */
  selfStore(op, value = "") {
    const app = this.app;
    const key = `${STORAGE_PREFIX}:selfReloadTo`;
    try {
      if (op === "set") {
        app.saveLocalStorage?.(key, value);
        return value;
      }
      return app.loadLocalStorage?.(key) ?? null;
    } catch {
      return null;
    }
  }
  /** Reload once nothing is running; asks again every few seconds until then. */
  reloadSelfWhenIdle(build) {
    const attempt = () => {
      if (this.selfUpdateSeen !== build) return;
      if (!mayReloadNow({ requestsInFlight: this.inFlight.size, operationActive: this.lock.active !== null })) {
        const t = window.setTimeout(attempt, 5e3);
        this.register(() => window.clearTimeout(t));
        return;
      }
      void this.reloadSelf();
    };
    attempt();
  }
  /**
   * Disabling unloads this instance and saves its views. Enabling reads the
   * replacement main.js from disk.
   */
  async reloadSelf() {
    const plugins = this.app.plugins;
    if (plugins === void 0) return;
    const id = this.manifest.id;
    this.log.add("info", "plugin", "Reloading to run the build on disk.");
    this.selfStore("set", this.selfUpdateSeen);
    try {
      await plugins.loadManifests?.();
      await plugins.disablePlugin(id);
      await plugins.enablePlugin(id);
    } catch (e) {
      new import_obsidian20.Notice(`Native Git Bridge could not reload itself: ${String(e)}. Restart Obsidian to use the new build.`);
    }
  }
  /**
   * Build the file menu synchronously from cached status. Opening it must not
   * wait for Termux.
   */
  registerFileMenu() {
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        const inRepo = this.repoPathOf(file.path);
        if (inRepo === null) return;
        this.buildGitMenu(menu, inRepo);
      })
    );
  }
  /**
   * The Git entries for one file or folder. Shared by the file explorer's
   * file-menu and the long-press / right-click menu on rows in the status
   * panel, so the two can never drift apart.
   */
  buildGitMenu(menu, path, known, kind = "file") {
    if (!this.menusAvailable()) return;
    const v = validateRepoRelativePath(path);
    if (!v.ok) return;
    const p = v.normalized;
    const group = known ?? this.inferGroup(p);
    const scope = kind === "folder" ? { kind: "folder", path: p, group, count: this.pathsUnder(p, group).length } : { kind: "file", path: p, group };
    this.addMenuEntries(menu, scope);
  }
  /** Omit Copy path when the device's absolute repository root is unknown. */
  absolutePathOf(rel) {
    const root = this.vaultPathOnDevice();
    if (root === null) return null;
    return rel === "." ? root : `${root}/${rel}`;
  }
  /** Which panel group a path belongs to, from the last status the panel saw. */
  inferGroup(p) {
    const st = this.lastStatus?.status;
    const under = (path) => path === p || path.startsWith(p + "/");
    if (st?.conflicted.some((e) => under(e.path))) return "conflicted";
    if (st?.unstaged.some((e) => under(e.path))) return "unstaged";
    if (st?.untracked.some(under)) return "untracked";
    if (st?.staged.some((e) => under(e.path))) return "staged";
    return "unstaged";
  }
  /** Paths of a group at or under `base` (empty base = the whole group). */
  pathsUnder(base, group) {
    return this.groupPaths(group).filter(
      (f) => base === "" || f === base || f.startsWith(base + "/")
    );
  }
  /**
   * Whether the Git menus are offered at all. On Android that follows the
   * device's master switch; a desktop has no such switch and offers them
   * whenever it can start git.
   */
  menusAvailable() {
    return this.bridgeKind !== "none" && this.deviceSettings.enabledOnThisDevice;
  }
  /** How requests leave this device, in the few words the panel and the status window show. */
  bridgeLabel(long) {
    if (this.bridgeKind === "direct") {
      return this.deviceSettings.enabledOnThisDevice ? "git on this computer" : "switched off";
    }
    if (!this.deviceSettings.termuxIntegrationEnabled) return "disabled";
    return long ? "enabled (companion app)" : "companion app";
  }
  /**
   * Whether a request can leave this device at all. The master switch is on
   * from the start and kept per device; while it is off nothing automatic
   * runs. Android needs its pairing as well.
   */
  bridgeReady() {
    const s = this.deviceSettings;
    if (this.bridgeKind === "direct") return s.enabledOnThisDevice;
    if (this.bridgeKind !== "companion") return false;
    return s.enabledOnThisDevice && s.termuxIntegrationEnabled && s.authToken !== "";
  }
  /** Turn the shared menu description into real Obsidian menu items. */
  addMenuEntries(menu, scope) {
    const single2 = scope.kind === "file";
    const path = scope.kind === "group" ? "" : scope.path;
    const targets = () => scope.kind === "folder" || scope.kind === "group" ? this.pathsUnder(path, scope.group) : [path];
    const entries = buildMenuEntries(scope, {
      menuGitignore: this.deviceSettings.menuGitignore,
      menuSparse: this.deviceSettings.menuSparse,
      menuExclude: this.deviceSettings.menuExclude,
      ignored: single2 && this.isGitignored(path),
      sparseExcluded: single2 && this.isSparseExcluded(path),
      excluded: single2 && this.isExcluded(path),
      // The entry is only honest when the runner can serve it; 0 (never heard
      // from a runner) also stays silent rather than offering a refusal.
      untrack: this.lastRunnerVersion >= 14,
      remoteMappable: scope.kind === "file-at-commit" && remoteFileUrl(this.lastRemoteUrl, scope.path, scope.hash) !== null,
      absolutePathAvailable: this.absolutePathOf(".") !== null
    });
    const head = this.sharedPrefs.showMenuHeader ? menuHeader(scope) : null;
    const submoduleMenu = scope.kind === "file" || scope.kind === "folder";
    if (head !== null) {
      menu.addItem((i) => {
        const frag = createFragment();
        const box = frag.createDiv({ cls: "ngb-menu-head" });
        if (head.dir !== "") box.createDiv({ cls: "ngb-menu-head-dir", text: head.dir });
        box.createDiv({ cls: "ngb-menu-head-name", text: head.name });
        i.setTitle(frag).setIsLabel(true);
        box.closest(".menu-item-title")?.addClass("ngb-menu-head-title");
      });
      menu.addSeparator();
    }
    if (submoduleMenu) this.addSubmoduleEntries(menu, path);
    for (const e of entries) {
      menu.addItem((i) => {
        i.setTitle(e.title).setIcon(e.icon);
        i.onClick(() => this.runMenuAction(e.action, scope, targets));
      });
    }
  }
  runMenuAction(action, scope, targets) {
    const path = scope.kind === "group" ? "." : scope.path;
    if (scope.kind === "file-at-commit") {
      switch (action) {
        case "open-diff-at-commit":
          void this.openDiffPane({
            path: scope.path,
            from: `${scope.hash}^`,
            to: scope.hash,
            label: `${scope.hash.slice(0, 8)}^ \u2192 ${scope.hash.slice(0, 8)}`
          });
          return;
        case "show-at-commit":
          void this.showFileAtCommit(scope.path, scope.hash, scope.date);
          return;
        case "restore-after-commit":
        case "restore-before-commit": {
          const before = action === "restore-before-commit";
          this.confirmRestore(scope.path, {
            hash: before ? `${scope.hash}^` : scope.hash,
            date: scope.date,
            author: "",
            subject: before ? `the state before: ${scope.subject}` : scope.subject,
            pathAtCommit: scope.path
          });
          return;
        }
        case "open-history":
          void this.openFileHistoryPanel(scope.path);
          return;
        case "copy-remote-link": {
          const url = remoteFileUrl(this.lastRemoteUrl, scope.path, scope.hash);
          if (url !== null) {
            void navigator.clipboard.writeText(url);
            new import_obsidian20.Notice("Remote link copied.");
          }
          return;
        }
        case "copy-path":
          void navigator.clipboard.writeText(scope.path);
          new import_obsidian20.Notice("Path copied.");
          return;
        case "copy-path-absolute":
          void navigator.clipboard.writeText(this.absolutePathOf(scope.path) ?? scope.path);
          new import_obsidian20.Notice("Absolute path copied.");
          return;
        default:
          return;
      }
    }
    const group = scope.group;
    switch (action) {
      case "stage":
        if (scope.kind === "group") this.groupAction(group, "stage");
        else void this.cmdStageFile(path, group === "unstaged" ? "update" : "all");
        return;
      case "unstage":
        if (scope.kind === "group") void this.cmdUnstageAll();
        else void this.cmdUnstageFile(path);
        return;
      case "discard":
        if (scope.kind === "group") this.groupAction(group, "discard");
        else this.folderAction(group, path, "discard");
        return;
      case "resolve-local":
      case "resolve-remote": {
        const side = action === "resolve-local" ? "ours" : "theirs";
        if (scope.kind === "file") this.cmdResolveConflict(path, side);
        else this.confirmResolveMany(targets(), side);
        return;
      }
      case "open-diff":
        void this.openStatusDiff(path, group);
        return;
      case "open-conflict":
        void this.openConflict(path, { x: 0, y: 0 });
        return;
      case "open-history":
        void this.openFileHistoryPanel(path);
        return;
      case "open-external": {
        const inVault = this.vaultPathOf(path);
        if (inVault === null) new import_obsidian20.Notice(this.outsideVaultMessage(path));
        else this.openWithDefaultApp(inVault);
        return;
      }
      case "copy-path":
        void navigator.clipboard.writeText(path);
        new import_obsidian20.Notice("Path copied.");
        return;
      case "copy-path-absolute":
        void navigator.clipboard.writeText(this.absolutePathOf(path) ?? path);
        new import_obsidian20.Notice("Absolute path copied.");
        return;
      case "abort-merge":
        void this.cmdAbortMerge();
        return;
      case "gitignore-add":
        if (scope.kind === "file") void this.gitignoreAdd(`/${path}`);
        else this.confirmBulkIgnore(targets());
        return;
      case "gitignore-remove":
        void this.gitignoreRemove(`/${path}`);
        return;
      case "sparse-add":
        if (scope.kind === "file") void this.cmdSparseExclude(path, true);
        else this.confirmBulkPerPath(targets(), "sparse");
        return;
      case "sparse-remove":
        void this.cmdSparseExclude(path, false);
        return;
      case "exclude-add":
        if (scope.kind === "file") void this.cmdExcludeChange(path, true);
        else this.confirmBulkPerPath(targets(), "exclude");
        return;
      case "exclude-remove":
        void this.cmdExcludeChange(path, false);
        return;
      case "untrack":
        this.offerUntrack(path);
        return;
    }
  }
  /** Resolve several conflicted files the same way, after one confirmation. */
  confirmResolveMany(paths, side) {
    if (paths.length === 0) return;
    new ConfirmModal(
      this.app,
      {
        title: side === "ours" ? "Keep the LOCAL version of these files?" : "Keep the REMOTE version of these files?",
        body: [
          ...paths.slice(0, 10),
          paths.length > 10 ? `\u2026and ${paths.length - 10} more` : "",
          side === "ours" ? "The incoming remote changes to these files are discarded." : "Your local changes to these files are discarded.",
          `This runs one Termux round trip per file (${paths.length} in total).`
        ].filter((l) => l !== ""),
        confirmLabel: side === "ours" ? "Keep local" : "Keep remote",
        danger: true
      },
      async (ok) => {
        if (!ok) return;
        for (const p of paths) {
          const result = await this.runOperation("resolve-conflict", {
            path: p,
            side,
            protectedPaths: this.effectiveProtectedPaths()
          });
          if (!result?.ok) break;
          this.absorbStatusData(result.data ?? {});
        }
        await this.cmdStatus(true);
      }
    ).open();
  }
  /**
   * Track edits inside the repository but outside protected paths. Unpushed
   * commits also count as pending work.
   */
  get editsSinceSync() {
    return this.editCount > this.editsSyncedUpTo;
  }
  /** The gate's evidence, from what the plugin already holds. */
  autoSyncEvidence() {
    const st = this.lastStatus?.status;
    return {
      editsSinceSync: this.editsSinceSync,
      status: st ? {
        ahead: st.ahead,
        staged: st.staged.length,
        unstaged: st.unstaged.length,
        untracked: st.untracked.length,
        conflicted: st.conflicted.length
      } : null
    };
  }
  /**
   * Ignore startup create events for existing files. Later changes feed both
   * automatic sync and explorer signs.
   */
  registerVaultListeners() {
    const counts = (path) => {
      const inRepo = this.repoPathOf(path);
      if (inRepo === null) return null;
      if (isPathProtected(inRepo, this.effectiveProtectedPaths())) return null;
      return inRepo;
    };
    const seen = (f, event) => {
      const paths = event.kind === "rename" ? [event.path, event.oldPath] : [event.path];
      const inRepo = paths.map(counts);
      if (inRepo.every((p) => p === null)) return;
      this.editCount++;
      if (f instanceof import_obsidian21.TFolder) return;
      const eligible = inRepo.map((p) => p !== null && !this.ignoredByRules(p));
      let guess = event;
      if (event.kind === "rename") {
        if (!eligible[0] && !eligible[1]) guess = null;
        else if (!eligible[1]) guess = { kind: "create", path: event.path };
        else if (!eligible[0]) guess = { kind: "delete", path: event.oldPath };
      } else if (!eligible[0]) {
        guess = null;
      }
      if (guess === null) return;
      predictFromEvent(this.signPredictions, this.confirmedSignTable, guess, Date.now());
      this.rebuildExplorerSigns();
    };
    this.registerEvent(this.app.vault.on("modify", (f) => seen(f, { kind: "modify", path: f.path })));
    this.registerEvent(this.app.vault.on("create", (f) => seen(f, { kind: "create", path: f.path })));
    this.registerEvent(this.app.vault.on("delete", (f) => seen(f, { kind: "delete", path: f.path })));
    this.registerEvent(
      this.app.vault.on("rename", (f, oldPath) => seen(f, { kind: "rename", path: f.path, oldPath }))
    );
  }
  /** Rebuild the explorer's table from the last status and the predictions, and repaint. */
  rebuildExplorerSigns() {
    this.explorerSignTable = computeExplorerSigns(this.lastStatus?.status, this.rootOffset, this.signPredictions);
    this.explorerSigns.schedule();
  }
  /**
   * (Re)start the status auto-refresh timer (Settings → "Auto-refresh
   * status"). Fires only while the status panel exists, Obsidian is visible
   * and nothing is in flight: every refresh is a Termux round trip.
   */
  restartStatusPoll() {
    if (this.statusPollId !== null) {
      window.clearInterval(this.statusPollId);
      this.statusPollId = null;
    }
    const secs = Math.floor(this.deviceSettings.statusRefreshSeconds);
    if (!Number.isFinite(secs) || secs <= 0) return;
    this.statusPollId = window.setInterval(() => {
      void this.maybeAutoStatus();
    }, secs * 1e3);
    this.registerInterval(this.statusPollId);
  }
  /** Refresh stale status when the panel regains focus. Apply a minimum interval when periodic refresh is disabled to avoid waking Termux on every tab switch. */
  async refreshStatusIfStale() {
    const s = this.deviceSettings;
    if (!this.bridgeReady()) return;
    if (this.lock.active || this.runningAction !== null) return;
    if (!this.lastStatus) return;
    const configured = Math.floor(s.statusRefreshSeconds);
    const maxAgeMs = (Number.isFinite(configured) && configured > 0 ? configured : 60) * 1e3;
    const age = Date.now() - this.lastStatus.fetchedAtMs;
    if (!Number.isFinite(age) || age < maxAgeMs) return;
    await this.cmdStatus(true);
  }
  async maybeAutoStatus() {
    if (!this.bridgeReady()) return;
    if (activeDocument.visibilityState === "hidden") return;
    if (this.lock.active || this.runningAction !== null) return;
    if (this.app.workspace.getLeavesOfType(NGB_STATUS_VIEW).length === 0) return;
    if (syncTickIsNear(Date.now(), this.nextPeriodicSyncAt, this.lastPeriodicSyncTickAt)) return;
    await this.cmdStatus(true);
  }
  /** Restart the periodic timer when its setting changes. */
  restartPeriodicSync() {
    if (this.periodicSyncId !== null) {
      window.clearInterval(this.periodicSyncId);
      this.periodicSyncId = null;
    }
    this.nextPeriodicSyncAt = null;
    const minutes = Math.floor(this.deviceSettings.periodicSyncMinutes);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    const everyMs = minutes * 6e4;
    this.nextPeriodicSyncAt = Date.now() + everyMs;
    this.periodicSyncId = window.setInterval(() => {
      this.lastPeriodicSyncTickAt = Date.now();
      this.nextPeriodicSyncAt = this.lastPeriodicSyncTickAt + everyMs;
      void this.maybeAutoSync("periodic");
    }, everyMs);
    this.registerInterval(this.periodicSyncId);
  }
  registerAutomaticActions() {
    this.restartStatusPoll();
    this.restartPeriodicSync();
    this.registerDomEvent(window, "blur", () => this.onLeavingForeground("blur"));
    const mainDoc = window.document;
    this.registerDomEvent(mainDoc, "visibilitychange", () => {
      if (mainDoc.visibilityState === "hidden") this.onLeavingForeground("hide");
      else void this.onReturnToForeground();
    });
  }
  /** Obsidian is losing the screen: sync-on-close, if the user has it on. */
  onLeavingForeground(moment) {
    if (!this.deviceSettings.autoSyncOnClose) return;
    void this.queueSyncAndForget(moment);
  }
  /**
   * On return from Termux, check for a completed install without repeating
   * startup prompts.
   */
  async onReturnToForeground() {
    if (this.deviceSettings.authToken !== "") return;
    await this.tryImportPairing();
  }
  async maybeAutoSync(reason) {
    const s = this.deviceSettings;
    if (!this.bridgeReady()) return;
    if (this.lock.active) return;
    const minGap = s.minAutoSyncIntervalMinutes * 6e4;
    if (Date.now() - this.lastAutoSyncMs < minGap) return;
    if (!this.autoActionAllowed()) return;
    if (!localWorkPending(this.autoSyncEvidence())) {
      if (!this.periodicSkipLogged) {
        this.periodicSkipLogged = true;
        this.log.add("info", "auto", `Automatic sync (${reason}) skipped: nothing local to send. Further skips are not logged until a sync runs.`);
      }
      return;
    }
    this.periodicSkipLogged = false;
    this.lastAutoSyncMs = Date.now();
    if (this.deviceSettings.allowCommit && this.deviceSettings.allowPush && this.pushRightsUnknown()) {
      const rights = await this.checkPushRights(true);
      this.log.add("info", "auto", `Push rights before the first automatic commit: ${rights}.`);
    }
    this.log.add("info", "auto", `Automatic sync (${reason}).`);
    await this.cmdSync(this.renderedSlotMessage("auto-commit"), true);
  }
  /**
   * Queue without waiting on background transitions. Log which signal arrived
   * before Android stopped the activity.
   */
  async queueSyncAndForget(moment = "hide") {
    const s = this.deviceSettings;
    if (!this.bridgeReady()) return;
    if (this.lock.active) return;
    const minGap = s.minAutoSyncIntervalMinutes * 6e4;
    if (Date.now() - this.lastAutoSyncMs < minGap) return;
    if (!localWorkPending(this.autoSyncEvidence())) return;
    const action = singleRequestFor(this.allowedSteps(true));
    if (action === null) return;
    this.lastAutoSyncMs = Date.now();
    try {
      const args = { protectedPaths: this.effectiveProtectedPaths() };
      if (action === "sync" || action === "commit") {
        args["message"] = this.renderedSlotMessage("sync-on-close");
        Object.assign(args, largeCommitArgs(this.deviceSettings, false));
      }
      const req = createRequest(action, args, s.authToken, s.opTimeoutSeconds);
      this.makeTransport().trigger(req.id, { quiet: true });
      await this.client.submit(req);
      this.log.add("info", "auto", `Sync-on-close request ${req.id} queued on ${moment} (fire and forget).`);
    } catch (e) {
      this.log.add("warn", "auto", `Sync-on-close queueing failed: ${String(e)}`);
    }
  }
  onunload() {
    this.activeCancel?.cancel();
  }
  // --------------------------------------------------------------- messaging
  /** Whether the Git panel is on screen right now (open and not behind another tab). */
  statusPanelVisible() {
    return this.app.workspace.getLeavesOfType(NGB_STATUS_VIEW).some((leaf) => {
      const el = leaf.view?.containerEl;
      return el !== void 0 && el.isConnected && el.offsetParent !== null;
    });
  }
  /**
   * Avoid duplicating the visible panel's staging feedback. Always record the
   * result in the log.
   */
  notifyStaging(message) {
    if (this.statusPanelVisible()) {
      this.log.add("info", "notify", message);
      return;
    }
    this.notify(message);
  }
  /**
   * Apply the display preference only to informational messages. Failures remain
   * visible.
   */
  notify(message) {
    const mode = this.deviceSettings.notificationMode;
    this.log.add("info", "notify", message);
    if (mode === "notice") new import_obsidian20.Notice(message);
    else if (mode === "status-only") {
      this.progressText = message;
      this.updateProgressInView(message);
      window.setTimeout(() => {
        if (this.progressText === message) {
          this.progressText = null;
          this.updateProgressInView(null);
        }
      }, 4e3);
    }
  }
  /** Result window for a SUCCESSFUL operation: shown only when enabled. */
  reportSuccess(title, lines, stdout) {
    if (this.deviceSettings.showSuccessModals) {
      new ResultModal(this.app, title, lines, { stdout }).open();
    } else {
      this.notify(`${title}: ${lines[0] ?? "done"}`);
      if (stdout) this.log.add("info", "result", title, stdout);
    }
  }
  // ------------------------------------------------------------------ setup
  resolveScopeId() {
    const appId = this.app.appId;
    if (typeof appId === "string" && appId.length > 0) return appId;
    const backend = getLocalStorageBackend();
    const fallbackKey = `${STORAGE_PREFIX}:__scope:${this.app.vault.getName()}`;
    try {
      const existing = backend?.getItem(fallbackKey);
      if (existing) return existing;
      const fresh = `v-${Math.random().toString(36).slice(2)}${Date.now().toString(36)}`;
      backend?.setItem(fallbackKey, fresh);
      return fresh;
    } catch {
      return `volatile-${this.app.vault.getName()}`;
    }
  }
  makeRuntimeFS() {
    const adapter = this.app.vault.adapter;
    return {
      exists: (p) => adapter.exists(p),
      read: (p) => adapter.read(p),
      write: (p, d) => adapter.write(p, d),
      mkdir: (p) => adapter.mkdir(p),
      remove: (p) => adapter.remove(p),
      listFiles: async (p) => (await adapter.list(p)).files
    };
  }
  async startupChecks() {
    this.refreshStatusBarIdle();
    this.warnIfObsidianGitEnabledOnAndroid();
    await this.readSetupIntent();
    await this.tryImportPairing();
    await this.reconcileAfterRestart();
    this.offerInterruptedRepair();
    if (import_obsidian20.Platform.isAndroidApp && !this.deviceSettings.authToken && !this.store.getValue("setup-guide-shown")) {
      this.store.setValue("setup-guide-shown", "1");
      this.openSetupGuide("First run: this device is not set up yet.");
    }
    void this.remindAboutPreviousRepos();
    const onOpen = this.deviceSettings.onOpenAction;
    if (this.deviceSettings.enabledOnThisDevice && onOpen !== "nothing") {
      if (this.autoActionAllowed()) {
        this.log.add("info", "auto", `Auto ${onOpen} on open.`);
        if (onOpen === "sync") void this.cmdSync(this.renderedSlotMessage("auto-commit"), true);
        else void this.cmdPull(true);
      }
    }
  }
  /** Best-effort gates for automatic actions (Wi-Fi / battery), default permissive. */
  autoActionAllowed() {
    const s = this.deviceSettings;
    try {
      if (s.wifiOnly) {
        const conn = navigator.connection;
        if (conn?.type && conn.type !== "wifi") return false;
      }
    } catch {
    }
    return true;
  }
  /**
   * obsidian-git is truly active only if it is in the enabled plugin list AND
   * not switched off via its own device-local, non-synced toggle
   * (app.loadLocalStorage("obsidian-git:pluginDisabled") === "true"). Keeping
   * it "enabled" in community-plugins.json (which syncs through the vault)
   * while device-disabled is a perfectly valid setup and must not be flagged.
   */
  isObsidianGitActiveOnDevice() {
    const plugins = this.app.plugins;
    if (!plugins?.enabledPlugins?.has("obsidian-git")) return false;
    let disabled = null;
    try {
      const load = this.app.loadLocalStorage;
      if (typeof load === "function") disabled = load.call(this.app, "obsidian-git:pluginDisabled");
    } catch {
    }
    if (disabled === null || disabled === void 0) {
      try {
        disabled = window.localStorage.getItem("obsidian-git:pluginDisabled");
      } catch {
      }
    }
    return disabled !== "true";
  }
  warnIfObsidianGitEnabledOnAndroid() {
    if (!import_obsidian20.Platform.isAndroidApp) return;
    if (this.deviceSettings.suppressObsidianGitWarning) return;
    if (!this.isObsidianGitActiveOnDevice()) return;
    this.log.add("warn", "compat", "obsidian-git ACTIVE on this Android device alongside Native Git Bridge.");
    new ConfirmModal(
      this.app,
      {
        title: "Plugin compatibility warning",
        body: [
          "The 'Git' (obsidian-git) plugin is ACTIVE on this Android device.",
          "Its mobile backend (isomorphic-git) does not understand native sparse-checkout / skip-worktree index data and may stage protected paths as deletions.",
          "Recommended fix that keeps sync intact: open obsidian-git settings and enable its own 'Disable on this device' toggle (it is not synced), instead of disabling the plugin globally.",
          "Native Git Bridge will never disable another plugin automatically."
        ],
        confirmLabel: "Don't warn again on this device",
        icon: "bell-off"
      },
      async (dontWarnAgain) => {
        if (dontWarnAgain) await this.updateDeviceSettings({ suppressObsidianGitWarning: true });
      }
    ).open();
  }
  /**
   * Import the token dropped by the Termux installer (runtime/pairing.json),
   * then delete the file. Overwriting an existing, different token requires
   * explicit confirmation.
   */
  async tryImportPairing() {
    const adapter = this.app.vault.adapter;
    const path = `${this.app.vault.configDir}/plugins/${this.manifest.id}/runtime/${PAIRING_FILE}`;
    try {
      if (!await adapter.exists(path)) return;
      const pairing = parsePairingFile(await adapter.read(path));
      if (!pairing) {
        this.log.add("warn", "pairing", "pairing.json present but invalid; ignoring.");
        return;
      }
      const apply = async () => {
        await this.updateDeviceSettings({
          authToken: pairing.token,
          repoPathHint: pairing.repoPath ?? this.deviceSettings.repoPathHint,
          profileId: pairing.profileId ?? this.deviceSettings.profileId,
          // The layout comes from the side that knows both directories. A
          // pairing file without the fields is an older installer, and its
          // profile has one root, which is what empty means.
          vaultInRepo: pairing.vaultInRepo ?? "",
          repoInVault: pairing.repoInVault ?? "",
          termuxIntegrationEnabled: true
        });
        this.rootOffset = parseRootOffset(this.deviceSettings);
        try {
          await adapter.remove(path);
        } catch {
        }
        try {
          const intent = `${this.app.vault.configDir}/plugins/${this.manifest.id}/runtime/${SETUP_FILE}`;
          if (await adapter.exists(intent)) await adapter.remove(intent);
        } catch {
        }
        this.log.add("info", "pairing", "Pairing token imported from Termux installer.");
        this.notify("Native Git Bridge: paired with the Termux runner.");
      };
      const current = this.deviceSettings.authToken;
      if (current === "" || current === pairing.token) {
        await apply();
      } else {
        new ConfirmModal(
          this.app,
          {
            title: "Replace pairing token?",
            body: [
              "A new pairing file from the Termux installer was found, but this device already has a different token.",
              "Replace it only if you re-ran the installer on purpose."
            ],
            confirmLabel: "Replace token",
            danger: true
          },
          async (confirmed) => {
            if (confirmed) await apply();
          }
        ).open();
      }
    } catch (e) {
      this.log.add("warn", "pairing", `Pairing import failed: ${String(e)}`);
    }
  }
  /**
   * Learn the profile ID from the first result. Reject later mismatches to
   * prevent switching repositories silently.
   */
  async learnProfileId(result) {
    const id = typeof result.profileId === "string" ? result.profileId : "";
    if (!isValidProfileId(id)) return;
    const current = this.deviceSettings.profileId;
    if (current === id) return;
    if (current === "") {
      await this.updateDeviceSettings({ profileId: id });
      this.log.add("info", "pairing", `This vault is served by profile ${id}.`);
      return;
    }
    this.log.add(
      "warn",
      "pairing",
      `A result came back from profile ${id}, but this vault is paired with ${current}. Keeping ${current}; re-run the installer if the vault was re-paired.`
    );
  }
  /**
   * repoInVault accepts only a descendant. Pairing an ancestor requires explicit
   * paths in the Termux installer.
   */
  async cmdPairThisVault(opts = {}) {
    if (!import_obsidian20.Platform.isAndroidApp) {
      new import_obsidian20.Notice("Native Git Bridge works on Android only (it delegates git to Termux).");
      return false;
    }
    const adapter = this.app.vault.adapter;
    const root = new RuntimePaths(this.app.vault.configDir).root;
    const claimPath = `${root}/${CLAIM_FILE}`;
    const pairingPath = `${root}/${PAIRING_FILE}`;
    const refusedPath = `${root}/${PAIRING_REFUSED_FILE}`;
    let repoInVault = "";
    if (opts.repoInVault !== void 0) {
      const choice = this.checkRepoFolderChoice(opts.repoInVault);
      if (!choice.ok) {
        new ResultModal(this.app, "That folder cannot be the repository", [choice.reason], { isError: true }).open();
        return false;
      }
      repoInVault = choice.offset;
    }
    const gitDir = repoInVault ? `${repoInVault}/.git` : ".git";
    let needsRepo;
    try {
      if (repoInVault && !await adapter.exists(repoInVault)) await adapter.mkdir(repoInVault);
      needsRepo = !await adapter.exists(gitDir);
    } catch (e) {
      new ResultModal(this.app, "Pairing failed", [`The repository folder could not be prepared: ${String(e)}`], {
        isError: true
      }).open();
      return false;
    }
    try {
      await this.client.ensureRuntimeDirs();
      if (await adapter.exists(refusedPath)) await adapter.remove(refusedPath);
      await adapter.write(
        claimPath,
        JSON.stringify(
          {
            createdAt: (/* @__PURE__ */ new Date()).toISOString(),
            vault: this.app.vault.getName(),
            bootstrap: needsRepo,
            ...repoInVault ? { repoInVault } : {}
          },
          null,
          2
        )
      );
    } catch (e) {
      new ResultModal(this.app, "Pairing failed", [`The pairing request could not be written: ${String(e)}`], {
        isError: true
      }).open();
      return false;
    }
    this.log.add("info", "pairing", "Pairing request written; asking Termux to pick it up.");
    this.makeTransport().trigger(`r-${(/* @__PURE__ */ new Date()).toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}-pair`);
    new import_obsidian20.Notice("Asked Termux to pair this vault\u2026");
    const deadline = Date.now() + this.pairingWaitMs;
    for (; ; ) {
      await new Promise((r) => window.setTimeout(r, this.pairingPollMs));
      if (await adapter.exists(pairingPath)) {
        await this.tryImportPairing();
        if (this.deviceSettings.authToken) {
          try {
            if (await adapter.exists(claimPath)) await adapter.remove(claimPath);
          } catch {
          }
          if (!opts.quiet) {
            new ResultModal(this.app, "This vault is paired", [
              `Profile: ${this.deviceSettings.profileId || "(unnamed)"}`,
              "Termux answered with a token of its own for this vault. Other vaults keep their own profiles and tokens."
            ]).open();
          }
          return true;
        }
      }
      const refusal = await this.readPairingRefusal(refusedPath);
      if (refusal !== null) {
        this.log.add("warn", "pairing", `Termux refused to pair this vault: ${refusal}`);
        new ResultModal(
          this.app,
          "Termux did not pair this vault",
          [
            refusal,
            "Nothing was changed. Set up repository offers the ways out: create a repository here, clone one, or choose another folder."
          ],
          { isError: true }
        ).open();
        return false;
      }
      if (Date.now() >= deadline) break;
    }
    new ResultModal(
      this.app,
      "No answer from Termux yet",
      [
        "The pairing request is written and stays there; the runner picks it up on its next run.",
        "If nothing happens: Termux must be installed and the runner already set up once (the install command below does that), and the companion app needs its RUN_COMMAND permission."
      ],
      {
        isError: true,
        actions: [
          {
            label: "Copy command & open Termux",
            cta: true,
            keepOpen: true,
            onClick: () => this.copyCommandAndOpenTermux()
          }
        ]
      }
    ).open();
    return false;
  }
  /**
   * Distinguish an unanswered pairing request from a refusal that omitted the
   * reason.
   */
  async readPairingRefusal(path) {
    const adapter = this.app.vault.adapter;
    try {
      if (!await adapter.exists(path)) return null;
      const raw = await adapter.read(path);
      await adapter.remove(path);
      let message = "";
      try {
        const parsed = JSON.parse(raw);
        const m = parsed?.message;
        if (typeof m === "string" && m.length <= 300) message = m.trim();
      } catch {
      }
      return message !== "" ? message : "Termux refused the request and gave no reason.";
    } catch {
      return null;
    }
  }
  /**
   * Repositories set aside by a re-clone, read from the manifests the runner
   * writes next to them. No Termux round trip and no walking of a large
   * directory: the manifest is a few hundred bytes.
   */
  async listPreviousRepos() {
    const root = new RuntimePaths(this.app.vault.configDir).root;
    const out2 = [];
    try {
      const listing = await this.app.vault.adapter.list(root);
      for (const f of listing.files) {
        const name = f.slice(f.lastIndexOf("/") + 1);
        if (!name.startsWith(PREVIOUS_GIT_PREFIX) || !name.endsWith(".json")) continue;
        const parsed = parsePreviousRepo(await this.app.vault.adapter.read(f));
        if (parsed) out2.push(parsed);
      }
    } catch {
    }
    return out2.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }
  /**
   * Remind at most once a day about a hidden backup until the user decides to
   * keep it.
   */
  async remindAboutPreviousRepos() {
    const repos = await this.listPreviousRepos();
    if (repos.length === 0) return;
    if (this.footprintState()?.partial === true && (this.lastStatus?.status.unstaged.some((e) => e.worktree === "D") ?? false)) {
      return;
    }
    const s = this.deviceSettings;
    const due = reposToRemindAbout(repos, {
      lastRemindedAt: s.previousRepoRemindedAt,
      dismissed: s.previousRepoDismissed
    });
    if (due.length === 0) return;
    await this.updateDeviceSettings({ previousRepoRemindedAt: Date.now() });
    this.showPreviousRepoModal(due, "A previous repository is still taking up space");
  }
  /** The reminder and the settings entry share one window. */
  showPreviousRepoModal(repos, title) {
    const root = new RuntimePaths(this.app.vault.configDir).root;
    const total = repos.reduce((n2, r) => n2 + r.sizeKb, 0);
    const lines = [
      repos.length === 1 ? "Re-cloning this vault put the repository it replaced aside instead of deleting it, because it may hold commits that exist nowhere else." : `Re-cloning this vault put ${repos.length} earlier repositories aside instead of deleting them.`,
      "",
      ...repos.map((r) => `${r.dir} - ${describePreviousRepo(r)}${r.lastCommit ? `, last: ${r.lastCommit}` : ""}`),
      "",
      `Total: ${formatSize(total)}, in ${root}/`,
      "",
      "Keeping it costs only disk. Deleting it is final: any commit that exists only there goes with it. To look inside first, in Termux:",
      `git -C <vault> remote add previous <vault>/${root}/${repos[0]?.dir ?? ""}`,
      "git -C <vault> fetch previous     # then browse previous/<branch>"
    ];
    const actions = [
      {
        label: repos.length === 1 ? "Delete it" : "Delete all of them",
        onClick: () => this.confirmDeletePreviousRepos(repos)
      },
      {
        label: "Keep, remind me tomorrow",
        cta: true,
        onClick: () => void 0
      },
      {
        label: "Keep, stop reminding",
        onClick: () => {
          void this.updateDeviceSettings({
            previousRepoDismissed: [
              ...this.deviceSettings.previousRepoDismissed,
              ...repos.map((r) => r.dir)
            ]
          });
          this.notify("The old repository stays; no more reminders about it.");
        }
      }
    ];
    new ResultModal(this.app, title, lines, { actions }).open();
  }
  confirmDeletePreviousRepos(repos) {
    const total = repos.reduce((n2, r) => n2 + r.sizeKb, 0);
    const commits = repos.reduce((n2, r) => n2 + r.commits, 0);
    new ConfirmModal(
      this.app,
      {
        title: "Delete the old repository?",
        body: [
          `${repos.length === 1 ? "One repository" : `${repos.length} repositories`}, ${formatSize(total)}, ${commits} commit${commits === 1 ? "" : "s"} in total.`,
          "Only the history goes: your notes are the files in the vault and are not touched.",
          "This cannot be undone from here. Any commit that exists only in this copy, anything never pushed, is gone with it."
        ],
        confirmLabel: "Delete permanently",
        icon: "trash",
        danger: true
      },
      async (confirmed) => {
        if (!confirmed) return;
        const root = new RuntimePaths(this.app.vault.configDir).root;
        const failed = [];
        for (const r of repos) {
          try {
            await this.app.vault.adapter.rmdir(`${root}/${r.dir}`, true);
            await this.app.vault.adapter.remove(`${root}/${r.dir}.json`);
          } catch (e) {
            failed.push(r.dir);
            this.log.add("error", "clone", `Could not delete ${r.dir}: ${String(e)}`);
          }
        }
        if (failed.length > 0) {
          new ResultModal(
            this.app,
            "Some copies could not be deleted",
            [...failed, `Delete them by hand in Termux: rm -rf <vault>/${root}/previous-git-*`],
            { isError: true }
          ).open();
          return;
        }
        this.notify(`Freed ${formatSize(total)}.`);
      }
    ).open();
  }
  /**
   * The two ways to pair, offered together wherever pairing is offered: the
   * vault as the repository (the ordinary case, one tap), or a folder inside
   * the vault, which asks for the folder first. One list, two callers, so
   * the setup guide and the "not paired yet" precondition cannot drift.
   */
  pairActions() {
    return [
      {
        label: "Pair this vault",
        cta: true,
        keepOpen: true,
        onClick: () => void this.cmdPairThisVault()
      },
      {
        label: "Pair with a folder inside the vault\u2026",
        keepOpen: true,
        onClick: () => this.promptPairWithFolder()
      },
      {
        label: "The repository is a folder above this vault\u2026",
        keepOpen: true,
        onClick: () => this.promptPairWithParent()
      }
    ];
  }
  /**
   * A setup intent survives a restart on disk (the installer removes it once
   * it has paired), and the install commands derive the vault's path from it
   * until then, so it is read back on load.
   */
  async readSetupIntent() {
    const path = `${new RuntimePaths(this.app.vault.configDir).root}/${SETUP_FILE}`;
    try {
      if (!await this.app.vault.adapter.exists(path)) return;
      const n2 = JSON.parse(await this.app.vault.adapter.read(path)).repoAbove;
      if (typeof n2 === "number" && Number.isInteger(n2) && n2 >= 1 && n2 <= 8) this.setupIntentAbove = n2;
    } catch {
    }
  }
  promptPairWithParent() {
    new CommitMessageModal(
      this.app,
      {
        title: "Where is the repository?",
        placeholder: "1 = the folder that contains this vault",
        submitLabel: "Continue",
        initial: "1"
      },
      (raw) => {
        if (raw === null) return;
        const levels = parseInt(raw.trim(), 10);
        if (!Number.isFinite(levels) || levels < 1 || levels > 8) {
          new ResultModal(this.app, "That is not a folder count", [
            "Enter how many folders up the repository's root is: 1 means the folder that directly contains this vault, 2 the one above that, and so on (at most 8)."
          ], { isError: true }).open();
          return;
        }
        this.promptParentClone(levels);
      }
    ).open();
  }
  /**
   * An empty URL defers repository creation. Otherwise the installer can clone
   * in the same Termux session.
   */
  promptParentClone(levels) {
    new CommitMessageModal(
      this.app,
      {
        title: "Clone a remote into it?",
        placeholder: "https://github.com/you/project.git, or leave empty",
        submitLabel: "Continue",
        initial: ""
      },
      (raw) => {
        if (raw === null) return;
        const url = raw.trim();
        if (url === "") {
          this.confirmParentIntent(levels, "", false);
          return;
        }
        const verdict = validateRemoteUrl(url);
        if (!verdict.ok) {
          new ResultModal(this.app, "That URL cannot be used", [verdict.reason ?? "Invalid URL."], { isError: true }).open();
          return;
        }
        new ConfirmModal(
          this.app,
          {
            title: "Hide the rest of the repository here?",
            body: [
              "After the clone, every top-level folder of the repository except the vault's can be hidden on this device (sparse checkout), so only the vault's folder is checked out. Nothing is deleted anywhere, and each hidden folder is protected from being committed as a deletion from here.",
              "Decline to keep the whole repository checked out on this device."
            ],
            confirmLabel: "Hide the rest",
            icon: "check"
          },
          (hide) => this.confirmParentIntent(levels, verdict.url, hide)
        ).open();
      }
    ).open();
  }
  confirmParentIntent(levels, cloneUrl, hideOutside) {
    const where = levels === 1 ? "the folder that contains this vault" : `the folder ${levels} levels above this vault`;
    const body = [
      `Git will work in ${where}, and this vault is one folder inside it. Files of the repository outside the vault are shown in the Git panel and can be staged and committed, but Obsidian cannot open them.`,
      cloneUrl ? `${redactRemoteUrl(cloneUrl)} is cloned into it during the install, in Termux; a username and password prompt appears there if the remote needs one, and what you enter is saved for this repository.${hideOutside ? " Afterwards everything outside the vault is hidden on this device." : ""}` : "No remote: the repository is created or cloned from here afterwards.",
      "Next: paste the install command into Termux. It shows both folders and asks you to confirm them before pairing; nothing is changed until you do."
    ];
    new ConfirmModal(
      this.app,
      { title: `The repository is ${where}?`, body, confirmLabel: "Continue", icon: "check" },
      async (confirmed) => {
        if (!confirmed) return;
        await this.writeSetupIntent(levels, cloneUrl, hideOutside);
      }
    ).open();
  }
  /**
   * Write the installer's intent file, then hand over the one paste. The
   * remote URL is the only value in it that reaches git, and it goes through
   * `validateRemoteUrl` here and `valid_remote_url` in the runner; it never
   * carries a password, because the validator refuses one.
   */
  async writeSetupIntent(repoAbove, cloneUrl = "", hideOutside = false) {
    await this.writeIntentFile({
      createdAt: (/* @__PURE__ */ new Date()).toISOString(),
      vault: this.app.vault.getName(),
      repoAbove,
      ...cloneUrl ? { cloneUrl } : {},
      ...hideOutside ? { hideOutside: true } : {}
    });
  }
  /** Write the intent in the selected vault before showing the installer command. */
  async writeIntentFile(intent) {
    const root = new RuntimePaths(this.app.vault.configDir).root;
    this.setupIntentAbove = intent.repoAbove;
    try {
      await this.client.ensureRuntimeDirs();
      await this.app.vault.adapter.write(`${root}/${SETUP_FILE}`, JSON.stringify(intent, null, 2));
    } catch (e) {
      new ResultModal(this.app, "Could not prepare the pairing", [String(e)], { isError: true }).open();
      return false;
    }
    const what = intent.cloneUrl ? `clone ${redactRemoteUrl(intent.cloneUrl)}${intent.branch ? ` (${intent.branch})` : ""}` : intent.create ? "create a repository" : "pair only";
    const where = intent.repoAbove > 0 ? `the repository is ${intent.repoAbove} folder(s) above this vault` : intent.repoInVault ? `the repository is ${intent.repoInVault}/ inside this vault` : "the vault is the repository";
    this.log.add("info", "pairing", `Setup intent written: ${where}, ${what}${intent.hideOutside ? ", hide the rest" : ""}; the installer will do it.`);
    const lines = [
      "Copy the install command and paste it into Termux. It installs or updates the runner, finds this vault, shows the repository folder and the vault folder, and asks you to confirm them.",
      intent.cloneUrl ? "It then clones the remote right there: answer the username and password prompt if one appears, and pick a branch if the repository has several. What this vault already holds is kept and staged, not committed." : intent.create ? "It then creates the repository. What this vault already holds is staged, not committed; your first sync commits it." : "When it finishes, come back here: the pairing is imported by itself, and Set up offers Clone or Create."
    ];
    const actions = [
      {
        label: "Copy command & open Termux",
        cta: true,
        keepOpen: true,
        onClick: () => this.copyCommandAndOpenTermux()
      }
    ];
    if (this.installCommandLocal() !== null) {
      actions.push({
        label: "Copy offline command",
        keepOpen: true,
        onClick: () => this.copyLocalCommandAndOpenTermux()
      });
    }
    new ResultModal(this.app, "One paste in Termux", lines, { actions }).open();
    return true;
  }
  /**
   * The paste route saves the setup intent for Termux. Direct setup can pair the
   * vault immediately.
   */
  async runSetupChoice(choice, route) {
    if (this.bridgeKind === "direct" && this.desktop !== null) {
      await this.runDesktopSetupChoice(choice);
      return;
    }
    if (route === "paste") {
      await this.writeIntentFile(intentFor(choice, this.app.vault.getName(), /* @__PURE__ */ new Date()));
      return;
    }
    if (this.deviceSettings.authToken === "") {
      const paired = await this.cmdPairThisVault({
        ...choice.layout === "inside" ? { repoInVault: choice.inside } : {},
        quiet: true
      });
      if (!paired) return;
    }
    if (choice.mode === "create") {
      await this.runInitDirect();
      return;
    }
    const branch = await this.chooseBranch(choice.url);
    if (branch === null) return;
    await this.runClone(choice.url, false, choice.lightweight ? "blob:none" : void 0, branch);
  }
  /**
   * Ask only when several branches are available. An omitted branch follows the
   * remote default. Null means cancellation.
   */
  async chooseBranch(url) {
    const needs = ACTION_MIN_RUNNER.get("remote-branches") ?? 0;
    if (this.lastRunnerVersion > 0 && this.lastRunnerVersion < needs) return "";
    const result = await this.runOperation("remote-branches", { url });
    if (!result?.ok) return "";
    const branches = (result.data?.branches ?? "").split("\n").filter((b) => b.trim() !== "");
    const q = branchQuestion(branches, result.data?.defaultBranch ?? "");
    if (!q.ask) return "";
    return new Promise((resolve) => {
      let answered = false;
      new ResultModal(
        this.app,
        "Which branch should this vault follow?",
        [`The repository has ${branches.length} branches. The one marked (default) is what the remote itself points at.`],
        {
          actions: branches.map((b) => ({
            label: b === q.branch ? `${b} (default)` : b,
            cta: b === q.branch,
            onClick: () => {
              answered = true;
              resolve(b);
            }
          })),
          onDismiss: () => {
            if (!answered) resolve(null);
          }
        }
      ).open();
    });
  }
  /**
   * The wizard's answer on a computer: the layout is saved for this device,
   * git looks again there, and a repository it finds is used as it is;
   * otherwise it is created or cloned there.
   */
  async runDesktopSetupChoice(choice) {
    const layout = choice.layout === "above" ? { kind: "above", levels: choice.above } : choice.layout === "inside" ? { kind: "inside", folder: choice.inside } : { kind: "vault" };
    this.store.setValue(DESKTOP_LAYOUT_KEY, JSON.stringify(layout));
    this.desktop.forget();
    this.rootOffset = parseRootOffset({ vaultInRepo: "", repoInVault: layout.kind === "inside" ? layout.folder : "" });
    this.lastStatus = null;
    const facts = await this.desktop.discover();
    this.log.add("info", "pairing", `Repository place on this computer: ${JSON.stringify(layout)} (${facts.repoDir || "none yet"})`);
    if (facts.repoDir !== "") {
      new import_obsidian20.Notice(`There is a repository there already (${facts.repoDir}); this vault now uses it.`);
      await this.cmdStatus(false, false);
      return;
    }
    if (choice.mode === "create") {
      await this.runInitDirect();
      return;
    }
    const branch = await this.chooseBranch(choice.url);
    if (branch === null) return;
    await this.runClone(choice.url, false, choice.lightweight ? "blob:none" : void 0, branch);
  }
  /** Where this computer keeps its repository, in words, for the setup window. */
  desktopLayoutLine() {
    const l = parseDesktopLayout(this.store.getValue(DESKTOP_LAYOUT_KEY));
    switch (l.kind) {
      case "auto":
        return "Where the repository is: the nearest one above this vault, the vault's own included (not chosen yet).";
      case "vault":
        return "Where the repository is: this vault.";
      case "above":
        return l.levels === 1 ? "Where the repository is: the folder that contains this vault." : `Where the repository is: ${l.levels} folders above this vault.`;
      case "inside":
        return `Where the repository is: the folder ${l.folder} inside this vault.`;
    }
  }
  /** Create the repository on `main`, the vault's files staged and nothing committed. */
  async runInitDirect() {
    const result = await this.runOperation("init-repo", {
      branch: "main",
      initialCommit: false,
      stageExisting: true,
      protectedPaths: this.effectiveProtectedPaths()
    });
    if (!result) return;
    if (!result.ok) return this.renderMutationError("Native Git: create failed", result);
    this.absorbStatusData(result.data ?? {});
    const staged = this.lastStatus?.status.staged.length ?? 0;
    new ResultModal(
      this.app,
      "Repository created",
      [
        `Branch: ${result.data?.branch ?? "main"}`,
        result.data?.stagedExisting === "true" ? `${staged} file${staged === 1 ? "" : "s"} the vault already held ${staged === 1 ? "is" : "are"} staged, not committed. Sync commits them when you choose.` : "Nothing is committed yet.",
        "Next: add a remote, then sync."
      ],
      {
        actions: [
          { label: "Add a remote", cta: true, keepOpen: true, onClick: () => this.promptSetRemote() },
          ...this.hideOutsideAction()
        ]
      }
    ).open();
  }
  /** The first-run window: Clone or Create, where the repository is, one action. */
  openSetupWizard() {
    new SetupWizardModal(this.app, {
      vaultName: this.app.vault.getName(),
      configDir: this.app.vault.configDir,
      paired: this.bridgeKind === "direct" || this.deviceSettings.authToken !== "",
      desktop: this.bridgeKind === "direct",
      onDone: (choice, route) => void this.runSetupChoice(choice, route),
      onAdvanced: () => void this.cmdSetupRepositoryAdvanced()
    }).open();
  }
  /**
   * Hide, on this device, everything at the repository's top level that does
   * not lead to this vault (the vault inside a larger repository). One
   * request; the runner writes one sparse exclusion per TRACKED folder (each
   * joins the protected set, so nothing outside the vault can be committed as
   * a deletion from here) and one exclude line per UNTRACKED entry (so what
   * merely surrounds the vault on disk never enters this repository).
   */
  async cmdHideOutsideVault() {
    if (this.rootOffset.kind !== "vault-in-repo") {
      new import_obsidian20.Notice("This vault is not a folder inside a larger repository, so there is nothing outside it to hide.");
      return;
    }
    const top = this.rootOffset.offset.split("/")[0] ?? this.rootOffset.offset;
    new ConfirmModal(
      this.app,
      {
        title: "Hide everything outside this vault?",
        body: [
          `Every top-level folder of the repository except ${top}/ is removed from THIS device's working tree (sparse checkout), and each of them joins the protected paths. Whatever else already sits beside ${top}/ and is not part of this repository is kept out of it (.git/info/exclude), so it can never be committed from here by accident.`,
          "Nothing is deleted from the repository, from the folders around the vault, or from other devices. Files the repository itself tracks at its top level (a README, for example) stay. Undo one entry at a time from Settings \u2192 Sparse checkout exclusions and .git/info/exclude."
        ],
        confirmLabel: "Hide on this device"
      },
      async (ok) => {
        if (!ok) return;
        const result = await this.runOperation("hide-outside-vault", {});
        if (!result) return;
        if (!result.ok) return this.renderMutationError("Native Git: hiding failed", result);
        this.absorbStatusData(result.data ?? {});
        this.absorbExcludeList(result.data?.excludeList);
        const listOf = (raw) => (raw ?? "").split("\n").filter((l) => l.trim() !== "");
        const hidden = listOf(result.data?.hiddenOutside);
        const excluded = listOf(result.data?.excludedOutside);
        const cfg = this.repoPathOf(this.app.vault.configDir);
        const lines = [
          hidden.length === 0 && excluded.length === 0 ? "Nothing to hide: every top-level entry already leads to this vault, is hidden, or is kept out of git." : [
            hidden.length > 0 ? `Hidden on this device (sparse checkout, protected): ${hidden.join(", ")}.` : "",
            excluded.length > 0 ? `Kept out of this repository (they belong to something else around the vault): ${excluded.join(", ")}.` : ""
          ].filter((l) => l !== "").join(" ")
        ];
        const actions = [];
        if (cfg !== null) {
          lines.push(
            "",
            `Obsidian's settings folder (${cfg}/) is inside the repository. Keeping it out of git on this device means your workspace and plugin settings are never committed from here; other devices are not affected.`
          );
          actions.push({
            label: `Keep ${cfg}/ out of git on this device`,
            onClick: () => void this.cmdExcludeChange(cfg, true)
          });
        }
        new ResultModal(this.app, "Hidden outside the vault", lines, { actions }).open();
      }
    ).open();
  }
  /**
   * Ask which folder inside the vault is the repository, then pair. The
   * folder is created if it is not there yet (adoption itself creates
   * nothing), and refused before the claim is written when it cannot be a
   * repository at all.
   */
  promptPairWithFolder() {
    new CommitMessageModal(
      this.app,
      {
        title: "Repository folder inside this vault",
        placeholder: "project",
        submitLabel: "Pair with this folder",
        initial: ""
      },
      (raw) => {
        if (raw === null) return;
        const choice = this.checkRepoFolderChoice(raw);
        if (!choice.ok) {
          new ResultModal(this.app, "That folder cannot be the repository", [choice.reason], { isError: true }).open();
          return;
        }
        new ConfirmModal(
          this.app,
          {
            title: `Pair with ${choice.offset}/?`,
            body: [
              `Git will work in ${choice.offset}/ and nowhere else in this vault: notes outside that folder are not tracked, not synced, and never appear in the Git panel.`,
              "The folder is created if it does not exist yet. Termux writes it into this device's profile, so changing it later means pairing again.",
              "Files in the folder are not touched by pairing."
            ],
            confirmLabel: "Pair",
            icon: "check"
          },
          async (confirmed) => {
            if (confirmed) await this.cmdPairThisVault({ repoInVault: choice.offset });
          }
        ).open();
      }
    ).open();
  }
  /**
   * Check for a local repository before offering Create or Clone. This avoids a
   * round trip to Termux.
   */
  async vaultHasRepository() {
    if (this.bridgeKind === "direct" && this.desktop !== null) return (await this.desktop.discover()).repoDir !== "";
    const gitDir = this.vaultPathOf(".git");
    if (gitDir === null) return !this.repoMissingReported;
    try {
      return await this.app.vault.adapter.exists(gitDir);
    } catch {
      return false;
    }
  }
  /**
   * "Where the repository is", for a window that has to name it: the vault,
   * or a folder inside it.
   */
  repoPlaceName() {
    switch (this.rootOffset.kind) {
      case "repo-in-vault":
        return `the folder ${this.rootOffset.offset}/`;
      case "vault-in-repo":
        return "the folder above this vault";
      case "same":
        return "this vault";
    }
  }
  /** Look for the repository and tell the panel when the answer changed. */
  async probeRepository() {
    let missing = false;
    const canLook = this.bridgeKind === "direct" ? this.deviceSettings.enabledOnThisDevice && this.desktop !== null : import_obsidian20.Platform.isAndroidApp;
    if (canLook) {
      try {
        missing = !await this.vaultHasRepository();
      } catch {
        missing = false;
      }
    }
    if (missing === this.noRepository) return;
    this.noRepository = missing;
    this.pushStatusToView();
  }
  /**
   * The empty panel's two buttons. A phone that is not paired yet goes
   * through the first-run window, which pairs before it creates or clones.
   */
  async startRepositoryFromPanel(mode) {
    if (this.bridgeKind !== "direct" && this.deviceSettings.authToken === "") {
      await this.cmdSetupRepository();
      return;
    }
    if (mode === "create") await this.cmdCreateRepository();
    else await this.cmdCloneRepository();
  }
  /** The repository has no remote, by the last status that was read. */
  noRemote() {
    return this.lastStatus !== null && this.remoteKnown && this.lastRemoteUrl === "";
  }
  /**
   * Check for a remote before running network commands. Automatic requests log
   * the problem without opening a dialog.
   */
  refuseWithoutRemote(action, silent, resume) {
    if (!this.noRemote()) return false;
    this.log.add("info", action, "Not run: this repository has no remote.");
    if (!silent) {
      new import_obsidian20.Notice(`No remote is set. Add one to ${action}.`);
      this.promptSetRemote(resume ? { action, run: resume } : void 0);
    }
    return true;
  }
  /**
   * The folder a NEW pairing would put the repository in, typed by the user,
   * checked before it goes anywhere near a claim. Returns the normalised
   * offset, or a reason it is refused. The runner refuses the same things
   * again, but a refusal here has a face and a reason; a refusal there is a
   * line in a log the user has not opened.
   */
  checkRepoFolderChoice(raw) {
    const offset = normalizeOffset(raw);
    if (offset === null) {
      return {
        ok: false,
        reason: "A folder inside this vault, written relative to the vault root: 'project' or 'Work/project'. No leading slash, no '..', no quotes."
      };
    }
    const cfg = this.app.vault.configDir.replace(/^\/+|\/+$/g, "");
    if (offset === cfg || offset.startsWith(`${cfg}/`)) {
      return { ok: false, reason: `${cfg}/ is Obsidian's own configuration folder and cannot be the repository.` };
    }
    if (offset === VAULT_TRASH_DIR || offset.startsWith(`${VAULT_TRASH_DIR}/`)) {
      return { ok: false, reason: `${VAULT_TRASH_DIR}/ is Obsidian's trash and cannot be the repository.` };
    }
    return { ok: true, offset };
  }
  /**
   * "Set up the repository for this vault": the missing beginning of the
   * story, in the same shape as the setup guide: a short list of steps, one
   * action each, decided from what this vault actually is right now.
   */
  async cmdSetupRepository() {
    if (this.bridgeKind === "direct") {
      if (!await this.setupPrecondition()) return;
      if (!await this.vaultHasRepository()) {
        this.openSetupWizard();
        return;
      }
      await this.cmdSetupRepositoryAdvanced();
      return;
    }
    if (!import_obsidian20.Platform.isAndroidApp) {
      new import_obsidian20.Notice("Native Git Bridge works on Android, and on macOS, Windows and Linux where git is installed.");
      return;
    }
    if (this.deviceSettings.authToken === "" || !await this.vaultHasRepository()) {
      this.openSetupWizard();
      return;
    }
    await this.cmdSetupRepositoryAdvanced();
  }
  /** The window with every route on it; what Set up was before the wizard. */
  async cmdSetupRepositoryAdvanced() {
    const s = this.deviceSettings;
    const hasRepo = await this.vaultHasRepository();
    const desktop = this.bridgeKind === "direct";
    const paired = desktop || s.authToken !== "";
    const lines = [];
    const actions = [];
    const layout = paired ? describeRootOffset(this.rootOffset) : "";
    const place = paired ? this.repoPlaceName() : "this vault";
    const subject = place === "this vault" ? "This vault" : `The repository folder ${this.rootOffset.kind === "repo-in-vault" ? this.rootOffset.offset : ""}/`;
    lines.push(
      hasRepo ? `${subject} is a git repository.` : `${subject} is NOT a git repository yet.`,
      ...desktop ? [] : [`Paired with Termux: ${paired ? `yes (${s.profileId || "profile unknown"})` : "no"}`],
      ...layout ? [layout] : [],
      ""
    );
    if (!paired) {
      lines.push(
        "Termux has to know this vault before it can do anything here. Pairing works even before the repository exists.",
        "1. Pair this vault (Termux generates the token and answers).",
        "2. Then come back here to create or clone the repository.",
        "",
        "The repository is normally the vault itself. It can instead be one folder inside the vault, the rest of the vault then stays outside git, and that is decided when pairing, because Termux writes the folder into the profile it creates."
      );
      actions.push(...this.pairActions());
      new ResultModal(this.app, "Set up the repository", lines, { actions }).open();
      return;
    }
    if (!hasRepo) {
      lines.push(
        "Two ways to give it one:",
        `\u2022 Start fresh: create an empty repository in ${place} and, if you want, commit what ${place === "this vault" ? "the vault" : "that folder"} already contains. You can add a remote afterwards.`,
        `\u2022 Clone an existing one: ${place === "this vault" ? "the vault" : "the folder"} keeps the files it already has; anything that exists on both sides is reported and you decide, nothing is overwritten silently.`,
        "",
        desktop ? "Credentials never come through the plugin. It uses a login this computer already has: Git Credential Manager, the keychain, an SSH key, or `gh auth login`." : "Credentials never come through the plugin. Set them up once in Termux (a credential helper, an SSH key, or `gh auth login`): see docs/setup.md."
      );
      actions.push(
        { label: "Create a repository here", cta: true, keepOpen: true, onClick: () => this.promptInitRepo() },
        { label: "Clone from a remote", keepOpen: true, onClick: () => this.promptClone() }
      );
    } else {
      lines.push(
        `Remote, as of the last status: ${this.lastRemoteUrl || "not seen yet: run Status to find out"}`,
        "",
        "Fetch, pull and push need one. Set it if the repository has none, or change it if it moved or was set up with the wrong account."
      );
      actions.push({
        label: this.lastRemoteUrl ? "Change the remote" : "Add a remote",
        cta: true,
        keepOpen: true,
        onClick: () => this.promptSetRemote()
      });
      actions.push(...this.hideOutsideAction());
      actions.push({
        label: "Re-clone from a remote",
        keepOpen: true,
        onClick: () => this.promptClone(true)
      });
    }
    if (desktop) {
      lines.push("", this.desktopLayoutLine());
      actions.push({ label: "Choose where the repository is\u2026", onClick: () => this.openSetupWizard() });
    }
    new ResultModal(this.app, "Set up the repository", lines, { actions }).open();
  }
  /**
   * Shared precondition for the two direct commands: Android, and paired with
   * Termux. Pairing is checked because neither command can do anything without
   * a runner, and the guided setup is the only place that can fix that.
   */
  async setupPrecondition() {
    if (this.bridgeKind === "direct") {
      if (!this.deviceSettings.enabledOnThisDevice) {
        new import_obsidian20.Notice("Native Git Bridge is switched off on this device. Switch it on in its settings.");
        return false;
      }
      return true;
    }
    if (!import_obsidian20.Platform.isAndroidApp) {
      new import_obsidian20.Notice("Native Git Bridge works on Android, and on macOS, Windows and Linux where git is installed.");
      return false;
    }
    if (this.deviceSettings.authToken === "") {
      new ResultModal(
        this.app,
        "Not paired with Termux yet",
        [
          "Termux has to know this vault before it can create or clone anything here.",
          "Pairing works even before the repository exists."
        ],
        { actions: this.pairActions() }
      ).open();
      return false;
    }
    return true;
  }
  /**
   * "Create a new repository in this vault", straight from the palette.
   * Refuses when the vault already is a repository rather than offering to
   * replace it: re-initialising over an existing history is not a thing this
   * plugin does silently, and "Clone" is the command that handles replacement.
   */
  async cmdCreateRepository() {
    if (!await this.setupPrecondition()) return;
    if (await this.vaultHasRepository()) {
      new ResultModal(
        this.app,
        "This vault is already a repository",
        [
          "Nothing was changed. Creating a second repository over an existing one would hide its history rather than remove it.",
          "To point it somewhere else, set the remote; to start from a remote instead, use 'Clone an existing remote into this vault'."
        ],
        {
          actions: [
            { label: "Set the remote", cta: true, keepOpen: true, onClick: () => this.promptSetRemote() },
            { label: "Clone instead", keepOpen: true, onClick: () => this.promptClone(true) }
          ]
        }
      ).open();
      return;
    }
    this.promptInitRepo();
  }
  /**
   * "Clone an existing remote into this vault", straight from the palette.
   * A vault that already has a repository goes through the replace
   * confirmation, which is the same path the setup modal uses.
   */
  async cmdCloneRepository() {
    if (!await this.setupPrecondition()) return;
    this.promptClone(await this.vaultHasRepository());
  }
  /**
   * Whether `.git/info/exclude`, as last reported, carries this line. The
   * runner anchors what it writes with a leading `/`; the comparison drops it.
   */
  hasExcludeLine(pattern) {
    return this.excludeLines.some((l) => l.trim().replace(/^\//, "") === pattern);
  }
  promptInitRepo() {
    new CommitMessageModal(
      this.app,
      {
        title: `Create a repository in ${this.repoPlaceName()}`,
        placeholder: "main",
        submitLabel: "Create repository",
        initial: "main"
      },
      (branch) => {
        if (branch === null) return;
        if (!isValidBranchName(branch)) {
          new ResultModal(this.app, "Invalid branch name", [
            `'${branch}' is not a branch name this plugin will send.`,
            "Letters, digits, dot, dash, underscore and slash; no '..', no leading dash."
          ], { isError: true }).open();
          return;
        }
        new ConfirmModal(
          this.app,
          {
            title: "Commit what is here?",
            body: [
              `A new repository on branch '${branch}' will be created in ${this.repoPlaceName()}.`,
              `Confirm to also make a first commit containing every file ${this.rootOffset.kind === "repo-in-vault" ? "that folder" : "the vault"} currently holds (the plugin's runtime folder is excluded automatically).`,
              "Decline to create the repository empty and commit later, after reviewing what is in it."
            ],
            confirmLabel: "Create and commit everything",
            icon: "check"
          },
          async (commitAll) => {
            const result = await this.runOperation("init-repo", {
              branch,
              initialCommit: commitAll,
              message: "Initial commit (native git bridge)"
            });
            if (!result) return;
            if (!result.ok) return this.renderMutationError("Native Git: init failed", result);
            this.absorbStatusData(result.data ?? {});
            new ResultModal(this.app, "Repository created", [
              `Branch: ${result.data?.branch ?? branch}`,
              result.data?.committed === "true" ? "The vault's files are in the first commit." : "Nothing is committed yet.",
              "Next: add a remote, then push."
            ], {
              actions: [
                { label: "Add a remote", cta: true, keepOpen: true, onClick: () => this.promptSetRemote() },
                ...this.hideOutsideAction()
              ]
            }).open();
          }
        ).open();
      }
    ).open();
  }
  promptSetRemote(resume) {
    new CommitMessageModal(
      this.app,
      {
        title: "Remote for this vault",
        placeholder: "https://github.com/you/vault.git",
        submitLabel: "Save remote",
        initial: ""
      },
      async (raw) => {
        if (raw === null) return;
        const verdict = validateRemoteUrl(raw);
        if (!verdict.ok) {
          new ResultModal(this.app, "That URL cannot be used", [verdict.reason ?? "Invalid URL."], {
            isError: true
          }).open();
          return;
        }
        const result = await this.runOperation("set-remote", { url: verdict.url });
        if (!result) return;
        if (!result.ok) return this.renderMutationError("Native Git: set remote failed", result);
        this.absorbStatusData(result.data ?? {});
        this.afterRemoteSet(verdict.url, result.data ?? {}, resume);
      }
    ).open();
  }
  promptClone(replaceExisting = false) {
    if (replaceExisting) {
      new ConfirmModal(
        this.app,
        {
          title: "Replace this vault's repository?",
          body: [
            "The repository will be cloned again from a remote you give next.",
            "Your notes are not touched: files that exist on both sides keep your version and show up as local changes, files that exist only here stay untracked.",
            "The repository that is here now is NOT deleted: it is set aside in the plugin's runtime folder, with its history intact, and you decide later what to do with it.",
            "Nothing happens until the clone succeeds: a clone that fails leaves everything exactly as it is."
          ],
          confirmLabel: "Choose the remote",
          icon: "download"
        },
        (confirmed) => {
          if (confirmed) this.askCloneUrl(true);
        }
      ).open();
      return;
    }
    this.askCloneUrl(false);
  }
  askCloneUrl(replaceExisting) {
    new CommitMessageModal(
      this.app,
      {
        title: `Clone into ${this.repoPlaceName()}`,
        placeholder: "https://github.com/you/vault.git",
        submitLabel: "Clone",
        initial: ""
      },
      (raw) => {
        if (raw === null) return;
        const verdict = validateRemoteUrl(raw);
        if (!verdict.ok) {
          new ResultModal(this.app, "That URL cannot be used", [verdict.reason ?? "Invalid URL."], {
            isError: true
          }).open();
          return;
        }
        this.askCloneKind(verdict.url, replaceExisting);
      }
    ).open();
  }
  /**
   * Full or lightweight, decided while it is still cheap: a lightweight clone
   * downloads a fraction up front, where converting later means enabling the
   * filter and shedding what a full clone already brought. The ✕ cancels; two
   * labelled buttons because these are two answers to one question, not an
   * action and its decline.
   */
  askCloneKind(url, replaceExisting) {
    new ResultModal(
      this.app,
      "How much should this device hold?",
      [
        "Full clone: the whole history and all file content. Everything works offline.",
        "Lightweight (partial clone, blob:none): file content is fetched when something needs it, and content that a sparse checkout hides is never downloaded at all. Old file versions and 'Show again' need the network. Best for devices with little space."
      ],
      {
        actions: [
          { label: "Full clone", cta: true, onClick: () => void this.runClone(url, replaceExisting) },
          {
            label: "Lightweight (partial clone)",
            onClick: () => void this.runClone(url, replaceExisting, "blob:none")
          }
        ]
      }
    ).open();
  }
  /**
   * Materialize only missing files. Show overlapping vault files as local
   * changes for individual review.
   */
  /**
   * Setting a remote is where the two ways of attaching a repository either
   * converge or part company, so this is the moment to say which one happened.
   *
   * A vault whose repository was created here has a history of its own. If the
   * remote also has one, the two are unrelated and git will refuse to merge
   * them later, with a message that arrives far too late to be useful. If the
   * local repository has no commits yet, the remote's history can simply be
   * taken over, which lands in exactly the state cloning would have produced.
   */
  afterRemoteSet(url, d, resume) {
    const shown = redactRemoteUrl(url);
    this.lastRemoteUrl = shown;
    this.remoteKnown = true;
    this.pushStatusToView();
    const remoteBranches = (d.remoteBranches ?? "").split("\n").filter((b) => b.trim() !== "");
    const localCommits = d.localCommits === "true";
    if (resume && d.remoteReachable === "true") {
      const empty = remoteBranches.length === 0;
      const fits = empty ? resume.action === "sync" || resume.action === "push" && localCommits : localCommits;
      if (fits) {
        new import_obsidian20.Notice(`Remote saved: ${shown}.`);
        resume.run();
        return;
      }
    }
    if (d.remoteReachable !== "true") {
      new ResultModal(this.app, "Remote saved", [
        `Origin is now ${shown}.`,
        "It could not be reached just now, so there is nothing more to say about it yet: usually credentials that are not set up in Termux, or no connection. Run Fetch once they are."
      ]).open();
      return;
    }
    if (remoteBranches.length === 0) {
      new ResultModal(this.app, "Remote saved", [
        `Origin is now ${shown}.`,
        "The remote is empty, so this vault's history will be the first thing in it. Commit, then push."
      ]).open();
      return;
    }
    if (!localCommits) {
      new ResultModal(
        this.app,
        "Remote saved: it already has content",
        [
          `Origin is now ${shown}, and it already contains: ${remoteBranches.join(", ")}.`,
          "This vault has no commits yet, so it can simply take that history over. Your existing files are kept: the ones that also exist in the repository become ordinary local changes, and the rest of the repository is checked out around them, the same result cloning would have given."
        ],
        {
          actions: [
            {
              label: "Get the repository's content",
              cta: true,
              onClick: () => void this.runAdoptRemote()
            }
          ]
        }
      ).open();
      return;
    }
    new ResultModal(
      this.app,
      "Remote saved; histories are unrelated",
      [
        `Origin is now ${shown}, and it already contains: ${remoteBranches.join(", ")}.`,
        "This vault also has commits of its own, made here. Git treats the two as unrelated histories: pull will refuse to merge them, and push will be rejected. Nothing is broken, but they cannot simply be joined.",
        "",
        "The clean way out: open a NEW empty vault and clone the repository into it, then move your notes across.",
        "The deliberate way: in Termux, either `git pull --allow-unrelated-histories` (keeps both, expect conflicts) or reset onto the remote branch (throws your local commits away). This plugin does neither for you."
      ],
      { isError: true }
    ).open();
  }
  /** Take an already configured remote's history into a repository with none. */
  async runAdoptRemote() {
    const result = await this.runOperation("adopt-remote", {});
    if (!result) return;
    if (!result.ok) return this.renderMutationError("Native Git: could not take the remote's content", result);
    this.absorbStatusData(result.data ?? {});
    const collisions = (result.data?.collisions ?? "").split("\n").filter((l) => l.trim() !== "");
    const lines = [`Branch: ${result.data?.branch ?? "(unknown)"}`];
    if (collisions.length === 0) {
      lines.push("The repository's files are in the vault. Nothing you already had was touched.");
    } else {
      lines.push(
        `${collisions.length} file${collisions.length === 1 ? "" : "s"} existed here as well; your versions were kept and now show in the panel as local changes:`,
        ...collisions.slice(0, 10),
        collisions.length > 10 ? `\u2026and ${collisions.length - 10} more` : ""
      );
    }
    new ResultModal(this.app, "Repository content taken over", lines.filter((l) => l !== "")).open();
  }
  async runClone(url, replaceExisting = false, filter, branch = "") {
    const args = { url, stageExisting: true, protectedPaths: this.effectiveProtectedPaths() };
    if (replaceExisting) args.replaceExisting = true;
    if (filter !== void 0) args.filter = filter;
    if (branch !== "") args.branch = branch;
    const route = cloneRoute({
      url,
      replaceExisting,
      credsConfigured: this.lastStatus?.credsConfigured ?? null
    });
    if (route === "termux" && this.bridgeKind !== "direct") return this.runCloneViaTermux(args);
    await this.sendClone(args);
  }
  /** One clone round trip and its three answers: done, needs the terminal, or unfinished from before. */
  async sendClone(args) {
    const result = await this.runOperation("clone-into-vault", args);
    if (!result) return;
    if (!result.ok) {
      if (result.error?.code === "CLONE_UNFINISHED") return this.offerCloneResume(args, result);
      if (this.bridgeKind !== "direct" && needsTermuxCredentials(result.error?.stderr, result.error?.stdout)) {
        return this.offerCloneViaTermux(args, result);
      }
      return this.renderMutationError("Native Git: clone failed", result);
    }
    this.reportCloneOutcome(result);
  }
  /**
   * A previous download may have been interrupted. Reuse what Git can recover
   * without promising a resumable transfer.
   */
  offerCloneResume(args, result) {
    const kb = parseInt(result.data?.unfinishedKb ?? "0", 10);
    const have = Number.isFinite(kb) && kb > 0 ? `${formatSize(kb)} already downloaded` : "a download already started";
    new ResultModal(
      this.app,
      "An earlier download was interrupted",
      [
        `There is ${have} for ${redactRemoteUrl(String(args.url))}.`,
        "Continue keeps what arrived complete and downloads the rest. Start over discards it and downloads everything again."
      ],
      {
        actions: [
          {
            label: "Continue the download",
            cta: true,
            onClick: () => void this.sendClone({ ...args, resume: true, fresh: void 0 })
          },
          {
            label: "Start over",
            onClick: () => void this.sendClone({ ...args, fresh: true, resume: void 0 })
          }
        ]
      }
    ).open();
  }
  /**
   * Run the manual download in Termux before queuing follow-up work so
   * credential entry cannot outlast the request.
   */
  runCloneViaTermux(args) {
    if (this.lastRunnerVersion > 0 && this.lastRunnerVersion < 15) {
      new ResultModal(
        this.app,
        "Termux runner is too old for this",
        [
          `Finishing a clone downloaded in Termux needs runner v15; this device answers with v${this.lastRunnerVersion}.`,
          RUNNER_OUTDATED_HINT
        ],
        {
          isError: true,
          actions: [
            {
              label: "Copy command & open Termux",
              cta: true,
              keepOpen: true,
              onClick: () => this.copyCommandAndOpenTermux()
            }
          ]
        }
      ).open();
      return;
    }
    const cmd = manualCloneCommand({
      url: String(args.url),
      vaultPath: this.vaultPathOnDevice() ?? "",
      configDir: this.app.vault.configDir,
      profileId: this.deviceSettings.profileId,
      filter: typeof args.filter === "string" ? args.filter : void 0,
      depth: typeof args.depth === "number" ? args.depth : void 0
    });
    if (cmd === null) {
      new import_obsidian20.Notice(
        "Set the repository path in settings first: the clone command addresses the vault by its absolute path in Termux."
      );
      return;
    }
    void navigator.clipboard.writeText(cmd);
    new import_obsidian20.Notice("Clone command copied - long-press in Termux to paste, then Enter.");
    new ResultModal(
      this.app,
      "Clone in Termux, then continue here",
      [
        // Two short lines; the command itself sits collapsed below. The previous inline command filled the screen.
        "1. The command is copied. In Termux: paste, Enter, answer git's username/token prompts (saved and reused). Keep Termux visible until the download finishes.",
        "2. Come back and press Continue: the repository is moved into the vault, nothing is downloaded twice, your notes are kept."
      ],
      {
        collapsed: { label: "The copied command", text: cmd },
        actions: [
          {
            label: "Copy command & open Termux",
            keepOpen: true,
            onClick: () => {
              void navigator.clipboard.writeText(cmd);
              this.openTermux();
            }
          },
          {
            label: "Continue: finish the clone",
            cta: true,
            onClick: () => void this.finishManualClone(args)
          }
        ]
      }
    ).open();
  }
  /**
   * The finish half: an ordinary clone-into-vault round trip. A v15 runner
   * finds the pre-downloaded repository and completes locally; a Continue
   * pressed too early (download still running, or never started) comes back
   * as an ordinary failure whose message says what to do.
   */
  async finishManualClone(args) {
    await this.sendClone(args);
  }
  /**
   * A companion-route clone failed because git wanted credentials it had no
   * way to ask for. The answer is the interactive route, offered rather than
   * taken: re-running the clone is a decision, not a retry.
   */
  offerCloneViaTermux(args, result) {
    new ResultModal(
      this.app,
      "The clone needs credentials",
      [
        "The remote asked for credentials and none are saved for this repository. Credentials live only in Termux, and git can only ask for them at a terminal.",
        "Download the repository in Termux instead: the button opens the instructions, a plain git clone command to paste, with git's own prompts and progress, and the clone is finished here afterwards without a second download.",
        ...summarizeGitError(result.error?.stderr, result.error?.stdout, 3)
      ],
      {
        isError: true,
        actions: [
          {
            label: "Clone via Termux",
            cta: true,
            onClick: () => void this.runCloneViaTermux(args)
          }
        ]
      }
    ).open();
  }
  /** Render a finished clone's result window (shared by both routes). */
  reportCloneOutcome(result) {
    this.absorbStatusData(result.data ?? {});
    const collisions = (result.data?.collisions ?? "").split("\n").filter((l) => l.trim() !== "");
    const lines = [`Branch: ${result.data?.branch || "(unborn)"}`];
    if (result.data?.empty === "true") {
      lines.push("The remote is empty; the vault is linked to it and ready for a first commit.");
    } else if (collisions.length === 0) {
      lines.push("The repository's files are in the vault. Nothing you already had was touched.");
    } else {
      lines.push(
        `The repository's files are in the vault, and ${collisions.length} of them also existed here.`,
        "Your versions were kept: they now show in the panel as local changes:",
        ...collisions.slice(0, 10),
        collisions.length > 10 ? `\u2026and ${collisions.length - 10} more` : "",
        "",
        result.data?.stagedExisting === "true" ? "Open each one to see the difference, then keep yours (they are staged) or discard to take the repository's version." : "Open each one to see the difference, then commit to keep yours or discard to take the repository's version. Files that exist only here were left alone and are simply untracked."
      );
    }
    if (result.data?.stagedExisting === "true") {
      const staged = this.lastStatus?.status.staged.length ?? 0;
      lines.push(
        "",
        staged > 0 ? `What this vault already held is staged, not committed: ${staged} file${staged === 1 ? "" : "s"}. Sync commits ${staged === 1 ? "it" : "them"} when you choose.` : "This vault held nothing of its own; there is nothing to commit."
      );
    }
    if (result.data?.previousGit) {
      lines.push(
        "",
        `The repository that was here is not deleted: it is set aside as ${result.data.previousGit} in the plugin's runtime folder. The plugin will remind you about the disk it uses; delete it once you are sure nothing in it is needed.`
      );
    }
    if (result.data?.configDirTracked === "true" && result.data?.empty !== "true") {
      lines.push(
        "",
        `This repository also tracks ${this.app.vault.configDir}/. Restart Obsidian now: it read the old configuration when it started and can overwrite parts of it from memory until you do. Plugins that arrived with the clone appear only after the restart.`
      );
    }
    if (this.rootOffset.kind === "vault-in-repo") {
      lines.push(
        "",
        "This vault is one folder of the repository. The rest of it is on this device too; hide it here if you only want the vault's folder checked out."
      );
    }
    new ResultModal(this.app, "Repository cloned", lines.filter((l) => l !== ""), {
      actions: this.hideOutsideAction()
    }).open();
  }
  /** The offer to hide the rest of the repository, only where there is a rest. */
  hideOutsideAction() {
    if (this.rootOffset.kind !== "vault-in-repo") return [];
    return [
      {
        label: "Hide everything outside this vault\u2026",
        keepOpen: true,
        onClick: () => void this.cmdHideOutsideVault()
      }
    ];
  }
  async reconcileAfterRestart() {
    const raw = this.store.getValue(MARKER_KEY);
    if (!raw) {
      await this.client.cleanupOld();
      return;
    }
    let marker = null;
    try {
      marker = JSON.parse(raw);
    } catch {
    }
    this.store.removeValue(MARKER_KEY);
    if (!marker) return;
    const outcome = await this.client.awaitResult(marker.id, 1, void 0);
    if (outcome.kind === "result") {
      const r = outcome.result;
      this.log.add(
        "info",
        marker.action,
        `Recovered result for operation ${marker.id} finished while Obsidian was closed (ok=${r.ok}).`
      );
      await this.client.consume(marker.id);
      this.absorbStatusData(r.data ?? {});
      if (!r.ok) {
        this.renderMutationError(`Native Git: ${marker.action} finished while Obsidian was closed`, r);
      }
    } else if (isMarkerStale(marker)) {
      this.log.add("warn", marker.action, `Cleared stale operation lock ${marker.id} from a previous session.`);
    } else {
      this.log.add(
        "warn",
        marker.action,
        `Operation ${marker.id} from the previous session has no result yet; it may still be running in Termux. Its result will be cleaned up automatically.`
      );
    }
    await this.client.cleanupOld();
  }
  /**
   * Offer to resume interrupted repair only after confirmation. Completed
   * fetches remain available.
   */
  offerInterruptedRepair() {
    const raw = this.store.getValue(REPAIR_JOB_KEY);
    if (!raw) return;
    this.store.removeValue(REPAIR_JOB_KEY);
    let step = "";
    try {
      const saved = JSON.parse(raw);
      if (typeof saved.step === "string") step = saved.step;
    } catch {
    }
    new ResultModal(
      this.app,
      "A repair was interrupted",
      [
        step !== "" ? `Obsidian closed while a repository repair was running (${step}).` : "Obsidian closed while a repository repair was running.",
        "Nothing was lost: the repair runs as short steps and picks its work back up from a fresh scan."
      ],
      {
        actions: [
          {
            label: "Continue the repair",
            cta: true,
            onClick: () => void this.cmdRepairObjects(true)
          }
        ]
      }
    ).open();
  }
  persistMarker(marker) {
    if (marker) this.store.setValue(MARKER_KEY, JSON.stringify(marker));
    else this.store.removeValue(MARKER_KEY);
  }
  // -------------------------------------------------------------- settings
  async updateDeviceSettings(patch) {
    const periodicBefore = this.deviceSettings.periodicSyncMinutes;
    this.deviceSettings = this.store.write(patch);
    if (this.deviceSettings.periodicSyncMinutes !== periodicBefore) this.restartPeriodicSync();
    this.refreshStatusBarIdle();
  }
  async resetDeviceSettings() {
    this.store.reset();
    this.deviceSettings = this.store.read();
    this.restartStatusPoll();
    this.restartPeriodicSync();
    this.refreshStatusBarIdle();
    new import_obsidian20.Notice("Native Git Bridge: device-local settings reset.");
  }
  refreshStatusBarIdle() {
    if (!this.statusBar) return;
    if (!this.deviceSettings.enabledOnThisDevice) this.statusBar.set("disabled");
    else if (this.lock.active) this.statusBar.set("syncing");
    else if (this.lastStatus) this.applyStatusToStatusBar(this.lastStatus.status);
    else this.statusBar.set("clean");
  }
  applyStatusToStatusBar(s) {
    if (!this.statusBar) return;
    if (this.lastStatus?.mergeInProgress || this.lastStatus?.rebaseInProgress) {
      this.statusBar.set(
        "conflict",
        s.conflicted.length > 0 ? `(${s.conflicted.length})` : void 0
      );
    } else if (s.conflicted.length > 0) this.statusBar.set("conflict", `(${s.conflicted.length})`);
    else if (s.staged.length + s.unstaged.length + s.untracked.length > 0)
      this.statusBar.set("changed", `(${s.staged.length + s.unstaged.length + s.untracked.length})`);
    else this.statusBar.set("clean", s.ahead > 0 ? `\u2191${s.ahead}` : void 0);
  }
  // -------------------------------------------------------------- commands
  registerCommands() {
    const cmds = [
      // Obsidian already prefixes every entry with the plugin name, so a
      // "Native Git: " here produced "Native Git Bridge: Native Git: Fetch".
      // Ids stay untouched: they are what user hotkeys are bound to.
      { id: "status", name: "Status", cb: () => void this.cmdStatus(false, true) },
      { id: "pull", name: "Pull", cb: () => void this.cmdPull() },
      { id: "push", name: "Push", cb: () => void this.cmdPush() },
      { id: "commit", name: "Commit", cb: () => void this.cmdCommit() },
      { id: "sync", name: "Sync", cb: () => void this.cmdSync() },
      { id: "fetch", name: "Fetch", cb: () => void this.cmdFetch() },
      { id: "choose-account", name: "Choose the account for the remote", cb: () => void this.cmdChooseAccount() },
      { id: "sign-in", name: "Sign in to the remote", cb: () => void this.cmdSignIn() },
      { id: "stage-all", name: "Stage all changes", cb: () => void this.cmdStageAll() },
      { id: "unstage-all", name: "Unstage all changes", cb: () => void this.cmdUnstageAll() },
      { id: "discard-all", name: "Discard all local changes (keep staged)", cb: () => this.cmdDiscardAll() },
      { id: "reset-all", name: "Reset everything to HEAD (staged and local changes)", cb: () => this.cmdResetAll() },
      { id: "show-history-current-file", name: "Show history for current file", cb: () => this.cmdFileHistory() },
      { id: "show-diff-current-file", name: "Show diff for current file", cb: () => void this.cmdDiffCurrentFile() },
      { id: "show-file-at-commit", name: "Show current file at a commit", cb: () => this.cmdFileHistory() },
      { id: "restore-file-from-commit", name: "Restore current file from a commit", cb: () => this.cmdFileHistory() },
      { id: "show-changed-files", name: "Show changed files", cb: () => void this.cmdShowChangedFiles() },
      { id: "verify-sparse-safety", name: "Verify sparse checkout safety", cb: () => void this.cmdVerifySparseSafety() },
      { id: "reapply-sparse", name: "Reapply sparse checkout", cb: () => void this.cmdReapplySparse() },
      { id: "diagnostics", name: "Run diagnostics", cb: () => void this.cmdDiagnostics() },
      { id: "open-operation-log", name: "Open operation log", cb: () => this.openOperationLog() },
      { id: "open-status-panel", name: "Open status panel", cb: () => void this.openStatusPanel() },
      { id: "open-history-panel", name: "Open history panel", cb: () => void this.openHistoryPanel() },
      { id: "branches", name: "Branches (switch, create, merge, delete)", cb: () => this.cmdBranches() },
      { id: "toggle-side-by-side-diff", name: "Toggle side-by-side diff", cb: () => {
        const on = !this.sharedPrefs.sideBySideDiff;
        void this.setSharedPref({ sideBySideDiff: on });
        this.notify(on ? "Native Git: side-by-side diff on (in panes wide enough for it)." : "Native Git: side-by-side diff off.");
      } },
      { id: "open-output-panel", name: "Show what Termux is doing (output panel)", cb: () => void this.openOutputPanel() },
      { id: "open-file-history-panel", name: "Open history panel for the current file", cb: () => {
        const p = this.activeFilePath();
        if (p !== null) void this.openFileHistoryPanel(p);
      } },
      { id: "bridge-self-check", name: "Check bridge (no Termux round trip)", cb: () => void this.cmdSelfCheck() },
      { id: "open-companion-setup", name: "Open companion app setup", cb: () => void this.openCompanionSetup() },
      { id: "setup-guide", name: "Setup guide (Termux, companion, pairing)", cb: () => this.openSetupGuide("Setup guide.") },
      { id: "pair-this-vault", name: "Pair this vault with Termux", cb: () => void this.cmdPairThisVault() },
      { id: "setup-repository", name: "Set up the repository for this vault", cb: () => void this.cmdSetupRepository() },
      // The two halves of "set up" as their own commands. They were only ever
      // reachable as buttons inside the setup modal, so the palette offered a
      // single "Set up" and no way to say which of the two very different
      // things you meant. Both still route through the same prompts, and both
      // refuse for the same reasons the modal would.
      { id: "create-repository", name: "Create a new repository in this vault", cb: () => void this.cmdCreateRepository() },
      { id: "clone-repository", name: "Clone an existing remote into this vault", cb: () => void this.cmdCloneRepository() },
      { id: "cancel-operation", name: "Cancel current operation when possible", cb: () => void this.cmdCancel() },
      { id: "maintenance-cleanup", name: "Clean up repository storage (.git/objects)", cb: () => void this.cmdMaintenance() },
      { id: "drop-rescue-backup", name: "Delete repair backup branch (ngb-rescue)", cb: () => this.cmdRescueCleanup() },
      { id: "check-git-identity", name: "Check git identity (scopes only, no values)", cb: () => void this.cmdCheckIdentity() },
      // The palette command can edit an existing identity because git config overwrites
      // the current value.
      { id: "set-git-identity", name: "Set or change the git identity (typed in Termux, never read here)", cb: () => this.cmdSetGitIdentity() },
      // Keep repair available before the first successful status.
      { id: "repair-repository", name: "Repair the repository (walk every problem)", cb: () => void this.cmdRepairObjects() },
      // Submodules (0.7.0): palette commands only; the panel's toolbar stays
      // as it is, and the per-submodule entries live in the
      // menu of its row and of its folder in the file explorer.
      { id: "submodule-add", name: "Add a submodule (another repository in a folder)", cb: () => this.cmdAddSubmodule() },
      { id: "submodule-update", name: "Update submodules (download them, or bring them to the recorded version)", cb: () => void this.cmdUpdateSubmodules() }
    ];
    for (const c of cmds) this.addCommand({ id: c.id, name: c.name, callback: c.cb });
    this.registerObsidianProtocolHandler("native-git-bridge-ack", (params) => {
      const p = params;
      this.onCompanionAck(p?.src, p?.termux, p?.cv);
    });
  }
  // ------------------------------------------------------------ operations
  /** Guard + queue + trigger + await one bridge operation. */
  async runOperation(action, args = {}, fromRepairJob = false) {
    const s = this.deviceSettings;
    if (action === "pull" || action === "sync" || action === "clone-into-vault") this.submoduleHintArmed = true;
    if (this.repairJobStep !== null && !fromRepairJob) {
      new import_obsidian20.Notice(`A repair is running (${this.repairJobStep}). Wait for it to finish.`);
      return null;
    }
    if (this.bridgeKind === "none") {
      new import_obsidian20.Notice(
        "Native Git Bridge works on Android, and on macOS, Windows and Linux where it can start git. On this device, use git directly or the obsidian-git plugin."
      );
      return null;
    }
    if (!s.enabledOnThisDevice) {
      new import_obsidian20.Notice("Native Git Bridge is switched off on this device. Switch it on in its settings.");
      return null;
    }
    if (this.bridgeKind === "companion") {
      if (!s.termuxIntegrationEnabled) {
        this.openSetupGuide("Termux integration is switched off on this device.");
        return null;
      }
      if (!s.authToken) {
        this.openSetupGuide("This device is not paired with a Termux runner yet.");
        return null;
      }
    }
    const needsRunner = ACTION_MIN_RUNNER.get(action);
    if (this.lastRunnerVersion > 0 && needsRunner !== void 0 && this.lastRunnerVersion < needsRunner) {
      new ResultModal(
        this.app,
        "Termux runner is too old for this action",
        [
          `'${action}' needs runner v${needsRunner}; this device answers with v${this.lastRunnerVersion}.`,
          RUNNER_OUTDATED_HINT
        ],
        {
          isError: true,
          actions: [
            {
              label: "Copy command & open Termux",
              cta: true,
              keepOpen: true,
              onClick: () => this.copyCommandAndOpenTermux()
            }
          ]
        }
      ).open();
      return null;
    }
    const req = createRequest(
      action,
      args,
      s.authToken,
      timeoutSecondsFor(action, s.opTimeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS),
      /* @__PURE__ */ new Date(),
      randomSuffix(),
      s.profileId
    );
    const mutating = MUTATING_ACTIONS.has(action);
    if (mutating && !this.lock.tryAcquire(req.id, action)) {
      new import_obsidian20.Notice(`Another operation is running (${this.lock.active?.action}). Try again later.`);
      return null;
    }
    if (!mutating && this.lock.active && MUTATING_ACTIONS.has(this.lock.active.action)) {
      new import_obsidian20.Notice(`A ${this.lock.active.action} operation is running; try again when it finishes.`);
      return null;
    }
    const cancel = new CancelToken();
    this.statusBar?.set("syncing");
    this.log.add("info", action, `Queued request ${req.id}.`);
    void this.openStatusPanel(false);
    const startedAt = Date.now();
    const path = typeof args["path"] === "string" ? args["path"] : null;
    this.inFlight.set(req.id, {
      id: req.id,
      action,
      path,
      cancel,
      startedAt,
      timeoutSeconds: req.timeoutSeconds
    });
    this.runningId = req.id;
    this.activeCancel = cancel;
    this.runningAction = action;
    this.runningPath = path;
    this.progressText = `${action}\u2026 0s`;
    this.progressDetail = null;
    this.liveProgress = null;
    this.pushStatusToView();
    const ticker = window.setInterval(() => {
      if (this.runningId !== req.id) return;
      const secs = Math.round((Date.now() - startedAt) / 1e3);
      const live = this.liveProgress?.id === req.id ? this.liveProgress.line : "";
      this.progressText = `${action}\u2026 ${secs}s`;
      this.progressDetail = live !== "" ? live : null;
      if (secs === LONG_OPERATION_SECONDS && this.sharedPrefs.openOutputForLongOps) {
        void this.openOutputPanel();
      }
      this.updateProgressInView(this.progressText, this.progressDetail);
      void this.refreshLiveProgress(req.id);
    }, 1e3);
    try {
      await this.client.submit(req);
      const ackBaseline = this.lastCompanionAckMs;
      this.makeTransport().trigger(req.id);
      const waited = await this.client.awaitResult(
        req.id,
        req.timeoutSeconds * 1e3 + (this.bridgeKind === "direct" ? DIRECT_WAIT_GRACE_MS : 0),
        cancel,
        NETWORK_ACTIONS.has(action) ? NETWORK_WAIT_CAP_SECONDS * 1e3 : void 0
      );
      if (waited.kind === "timeout") {
        await this.client.requestCancel(req.id);
        if (mutating) this.statusStale = true;
        this.log.add(
          "warn",
          action,
          `Request ${req.id} timed out after ${req.timeoutSeconds}s (cancel flag written to prevent late execution).`
        );
        if (this.bridgeKind === "direct") {
          new ResultModal(
            this.app,
            `Native Git: ${action} did not finish`,
            [
              `git did not finish within ${req.timeoutSeconds} seconds and was stopped.`,
              "Nothing is left running. With a command that talks to the remote this usually means the remote did not answer: no connection, or a server that accepted the connection and then went quiet.",
              "Refresh the panel to see what state the repository is in, then try again. The time allowed is under Advanced in the settings."
            ],
            { isError: true }
          ).open();
          this.lastVerdict = `${action} timed out after ${req.timeoutSeconds}s`;
          return null;
        }
        await this.cmdSelfCheck(true);
        if (this.lastCompanionAckMs > ackBaseline) {
          this.log.add(
            "warn",
            action,
            `Companion acknowledged the trigger and the runner did not answer within ${req.timeoutSeconds}s. It may still be working; a result that lands later is picked up.`
          );
        } else if (!this.companionSetupAutoOpened) {
          this.companionSetupAutoOpened = true;
          void this.openCompanionSetup();
        }
        this.lastVerdict = `${action} timed out after ${req.timeoutSeconds}s (it may still be running in Termux)`;
        return null;
      }
      if (waited.kind === "cancelled") {
        await this.client.requestCancel(req.id);
        if (mutating) this.statusStale = true;
        this.lastVerdict = `${action} cancelled`;
        this.log.add("warn", action, `Request ${req.id} cancelled by user.`);
        new import_obsidian20.Notice(`Native Git: ${action} cancelled.`);
        return null;
      }
      const result = waited.result;
      await this.client.consume(req.id);
      if (result.data?.branchInfo) {
        const started = Date.parse(result.startedAt ?? "");
        prunePredictions(this.signPredictions, Number.isFinite(started) ? started : Date.parse(req.createdAt));
        this.rebuildExplorerSigns();
      }
      this.checkRunnerVersion(result);
      await this.learnProfileId(result);
      this.log.add(
        result.ok ? "info" : "error",
        action,
        `Request ${req.id} finished ok=${result.ok} exit=${result.exitCode}.`,
        failureDetail(result)
      );
      this.lastVerdict = result.ok ? `${action} finished` : `${action} failed: ${result.error?.message ?? `exit ${result.exitCode}`}`;
      if (!result.ok && result.error?.code === "REPO_MISSING") {
        this.repoMissingReported = true;
        await this.probeRepository();
      } else if (result.ok && this.noRepository) {
        await this.probeRepository();
      }
      if (!result.ok && result.error?.code === "REPO_MISSING" && action !== "status" && !await this.vaultHasRepository()) {
        this.log.add("info", action, "No repository in this vault; opening the repository setup window.");
        await this.cmdSetupRepository();
        return null;
      }
      return result;
    } catch (e) {
      this.log.add("error", action, `Bridge error: ${String(e)}`);
      new ResultModal(this.app, `Native Git: ${action} failed`, [String(e)], { isError: true }).open();
      return null;
    } finally {
      window.clearInterval(ticker);
      this.inFlight.delete(req.id);
      if (mutating) this.lock.release(req.id);
      if (this.runningId === req.id) this.adoptNewestInFlight();
      this.updateProgressInView(this.progressText, this.progressDetail);
      this.refreshStatusBarIdle();
      this.pushStatusToView();
    }
  }
  /**
   * Point the single display slots at the newest request still running, or
   * empty them when nothing is.
   *
   * "Newest" because that is the one the user just asked for and is watching;
   * an older request that is still going keeps running either way.
   */
  adoptNewestInFlight() {
    const next = [...this.inFlight.values()].pop();
    if (next === void 0) {
      this.progressText = null;
      this.progressDetail = null;
      this.liveProgress = null;
      this.runningAction = null;
      this.runningPath = null;
      this.activeCancel = null;
      this.runningId = null;
      return;
    }
    if (this.liveProgress?.id !== next.id) this.liveProgress = null;
    this.runningId = next.id;
    this.runningAction = next.action;
    this.runningPath = next.path;
    this.activeCancel = next.cancel;
    this.progressText = `${next.action}\u2026 ${Math.round((Date.now() - next.startedAt) / 1e3)}s`;
    this.progressDetail = this.liveProgress?.id === next.id ? this.liveProgress.line : null;
  }
  /**
   * Progress is optional. A missing stream must not turn a running operation
   * into an error.
   */
  async refreshLiveProgress(id) {
    try {
      const raw = await this.client.readProgress(id);
      if (raw === null) return;
      const line = lastProgressLine(raw);
      if (line !== null && this.runningId === id) this.liveProgress = { id, line };
    } catch {
    }
  }
  checkRunnerVersion(result) {
    const version = typeof result.runnerVersion === "number" ? result.runnerVersion : 1;
    if (typeof result.runnerVersion === "number" && result.runnerVersion !== this.lastRunnerVersion) {
      this.lastRunnerVersion = result.runnerVersion;
      this.store.setValue("last-runner-version", String(result.runnerVersion));
    }
    if (version >= RUNNER_MIN_VERSION || this.runnerVersionWarned) return;
    this.runnerVersionWarned = true;
    this.log.add("warn", "compat", `Runner version ${version} < required ${RUNNER_MIN_VERSION}.`);
    new ResultModal(
      this.app,
      "Termux runner is outdated",
      [
        `Runner version: ${version}, this plugin needs ${RUNNER_MIN_VERSION}.`,
        RUNNER_OUTDATED_HINT
      ],
      { isError: true }
    ).open();
  }
  /** Derive the transport once. An unsupported platform has no fallback. */
  get bridgeKind() {
    const kind = bridgeKindFor({
      isAndroidApp: import_obsidian20.Platform.isAndroidApp,
      isDesktopApp: import_obsidian20.Platform.isDesktopApp,
      isMacOS: import_obsidian20.Platform.isMacOS,
      isWin: import_obsidian20.Platform.isWin,
      isLinux: import_obsidian20.Platform.isLinux
    });
    if (kind !== "direct") return kind;
    return this.desktop !== null ? "direct" : "none";
  }
  setUpBridgeKind() {
    if (!import_obsidian20.Platform.isDesktopApp || !(import_obsidian20.Platform.isMacOS || import_obsidian20.Platform.isWin || import_obsidian20.Platform.isLinux)) return;
    const adapter = this.app.vault.adapter;
    const vaultDir = typeof adapter.getBasePath === "function" ? adapter.getBasePath() : "";
    const desktop = new DesktopBridge(
      import_obsidian20.Platform.isWin ? "win32" : import_obsidian20.Platform.isLinux ? "linux" : "darwin",
      vaultDir,
      () => this.store.getValue(DESKTOP_GIT_PATH_KEY) ?? "",
      void 0,
      new RuntimePaths(this.app.vault.configDir).root,
      () => parseDesktopLayout(this.store.getValue(DESKTOP_LAYOUT_KEY))
    );
    if (vaultDir !== "" && desktop.available) this.desktop = desktop;
  }
  makeTransport() {
    const desktop = this.desktop;
    if (this.bridgeKind === "direct" && desktop !== null) {
      return new DirectGitTransport(
        this.makeRuntimeFS(),
        new RuntimePaths(this.app.vault.configDir),
        (req) => desktop.run(req),
        (req, code, message) => ({
          protocolVersion: req.protocolVersion,
          id: req.id,
          action: req.action,
          ok: false,
          exitCode: 1,
          data: {},
          error: { code, message }
        })
      );
    }
    return new CompanionIntentTransport(
      this.deviceSettings.companionUriTemplate,
      (uri) => this.openExternalUri(uri)
    );
  }
  /**
   * Prefer the external browser for downloads. The companion accepts a fixed
   * destination rather than an arbitrary URL.
   */
  openUrlPreferCompanion(companionUri, directUrl) {
    if (this.lastCompanionAckMs > 0) this.openExternalUri(companionUri);
    else this.openExternalUri(directUrl);
  }
  /** Use the companion's install fallback when Termux is missing. */
  openTermux() {
    if (this.lastAckTermuxInstalled === false) {
      this.openUrlPreferCompanion(COMPANION_GET_TERMUX_URI, TERMUX_SITE_URL);
      return;
    }
    this.openExternalUri(COMPANION_OPEN_TERMUX_URI);
  }
  openExternalUri(uri) {
    let opened = null;
    try {
      opened = window.open(uri);
    } catch {
      opened = null;
    }
    if (!opened) {
      const a = activeDocument.body.createEl("a", { href: uri, attr: { rel: "noopener" } });
      a.click();
      a.remove();
    }
  }
  /**
   * Companion 0.4.0+ acknowledges received URIs. Use the acknowledgement to
   * distinguish delivery from runner completion.
   */
  onCompanionAck(src, termux, companionVersion) {
    this.lastCompanionAckMs = Date.now();
    if (termux === "1") this.lastAckTermuxInstalled = true;
    else if (termux === "0") this.lastAckTermuxInstalled = false;
    if (companionVersion && /^[0-9.]{1,16}$/.test(companionVersion)) {
      this.lastCompanionVersion = companionVersion;
      this.store.setValue("last-companion-version", companionVersion);
    }
    this.log.add(
      "info",
      "companion",
      `Companion acknowledged (${src ?? "unknown"}; Termux installed: ${termux === "1" ? "yes" : termux === "0" ? "NO" : "unknown"}).`
    );
    for (const w of this.ackWaiters.splice(0)) w();
  }
  awaitCompanionAck(timeoutMs) {
    return new Promise((resolve) => {
      const timer = window.setTimeout(() => {
        const i = this.ackWaiters.indexOf(waiter);
        if (i >= 0) this.ackWaiters.splice(i, 1);
        resolve(false);
      }, timeoutMs);
      const waiter = () => {
        window.clearTimeout(timer);
        resolve(true);
      };
      this.ackWaiters.push(waiter);
    });
  }
  /**
   * A visibility change can come from another app. Prefer an explicit
   * acknowledgement.
   */
  awaitAppSwitch() {
    return new Promise((resolve) => {
      const doc = activeDocument;
      if (doc.visibilityState === "hidden") return resolve(true);
      const onChange = () => {
        cleanup();
        resolve(true);
      };
      const timer = window.setTimeout(() => {
        cleanup();
        resolve(false);
      }, this.companionProbeMs);
      const cleanup = () => {
        window.clearTimeout(timer);
        doc.removeEventListener("visibilitychange", onChange);
      };
      doc.addEventListener("visibilitychange", onChange);
    });
  }
  /** True when the companion showed any sign of life within the probe window. */
  async probeCompanion() {
    return new Promise((resolve) => {
      let misses = 0;
      const done = (alive) => {
        if (alive) resolve(true);
        else if (++misses === 2) resolve(false);
      };
      void this.awaitCompanionAck(this.companionProbeMs).then(done);
      void this.awaitAppSwitch().then(done);
    });
  }
  /**
   * Open the companion app's setup checklist. When nothing opens (no handler
   * for the scheme), the companion is not installed: explain and hand the
   * user the APK download link.
   */
  async openCompanionSetup() {
    if (!import_obsidian20.Platform.isAndroidApp) {
      new import_obsidian20.Notice("The companion app exists only on Android.");
      return;
    }
    this.log.add("info", "companion", "Opening companion setup checklist.");
    const q = `?pv=${encodeURIComponent(this.manifest.version)}&rv=${this.lastRunnerVersion}&rmin=${RUNNER_MIN_VERSION}&rship=${RUNNER_SHIPPED_VERSION}&cmin=${encodeURIComponent(COMPANION_MIN_VERSION)}`;
    this.openExternalUri(COMPANION_SETUP_URI + q);
    if (await this.probeCompanion()) return;
    this.log.add("warn", "companion", "Setup URI opened nothing - companion app likely not installed.");
    new ResultModal(
      this.app,
      "Companion app not installed?",
      [
        "Nothing opened, which usually means the Git Bridge Companion app is not installed on this device.",
        "The companion is the only supported trigger: it holds the Android permission to run the Termux runner. Without it, requests just time out.",
        "Copy the link below and paste it into your browser (Chrome/Firefox). That is the reliable route here: with no companion installed, Obsidian can only open its built-in browser tab, whose downloads are often discarded when the tab closes, so the APK never reaches Downloads.",
        `Latest release (companion APK): ${COMPANION_RELEASES_URL}`,
        "After installing, grant the 'Run commands in Termux environment' permission in the companion, then try again."
      ],
      {
        actions: [
          {
            label: "Copy download link",
            cta: true,
            keepOpen: true,
            onClick: () => {
              void navigator.clipboard.writeText(COMPANION_RELEASES_URL);
              new import_obsidian20.Notice("Release link copied - open it in Chrome or Firefox and download the APK there.");
            }
          },
          {
            label: "Try opening in browser",
            keepOpen: true,
            onClick: () => this.openUrlPreferCompanion(COMPANION_DOWNLOAD_APK_URI, COMPANION_RELEASES_URL)
          }
        ]
      }
    ).open();
  }
  // ------------------------------------------------------------- command impls
  async cmdStatus(silent = false, offerSetupWhenMissing = false) {
    const result = await this.runOperation("status");
    if (!result) return;
    if (!result.ok) {
      if (offerSetupWhenMissing && result.error?.code === "REPO_MISSING" && !await this.vaultHasRepository()) {
        await this.cmdSetupRepository();
        return;
      }
      this.renderStatusFailure(result);
      return;
    }
    this.absorbStatusData(result.data ?? {});
    if (!silent) this.openStatusModal();
  }
  openStatusModal() {
    new StatusModal(this.app, {
      status: this.lastStatus?.status,
      sparse: this.lastStatus?.sparse,
      lastCommit: this.lastStatus?.lastCommit,
      lastSyncAt: this.store.getValue(LAST_SYNC_KEY) ?? void 0,
      bridgeAvailable: this.bridgeLabel(true),
      activeOperation: this.lock.active ? this.lock.active.action : void 0,
      fetchedAt: this.lastStatus?.fetchedAt
    }).open();
  }
  async cmdShowChangedFiles() {
    if (!this.lastStatus) {
      await this.cmdStatus(true);
    }
    if (this.lastStatus) {
      new ChangedFilesModal(this.app, this.lastStatus.status, this.lastStatus.fetchedAt).open();
    }
  }
  async cmdVerifySparseSafety() {
    const protectedPaths = this.effectiveProtectedPaths();
    if (protectedPaths.length === 0) {
      new import_obsidian20.Notice("No protected sparse paths configured (see settings).");
      return;
    }
    const result = await this.runOperation("verify-sparse-safety", { protectedPaths });
    if (!result) return;
    if (!result.ok) {
      new ResultModal(
        this.app,
        "Sparse safety check could not run",
        [result.error?.message ?? "Unknown error."],
        { stdout: result.error?.stdout, stderr: result.error?.stderr, isError: true }
      ).open();
      return;
    }
    const d = result.data ?? {};
    const report = evaluateSparseSafety(d.statusProtected ?? "", d.stagedProtected ?? "", protectedPaths);
    if (!report.safe) this.statusBar?.set("error");
    new SparseSafetyModal(this.app, report, SPARSE_SAFETY_WARNING, this.sparseSafetyFixes()).open();
  }
  /**
   * Move every listed path to Obsidian's trash, expanding folders into their
   * files first.
   *
   * Two reasons this is not a plain loop over `trashLocal`. git's porcelain
   * output collapses a fully untracked directory into a single `dir/` entry,
   * so one "file" in the list can be a folder holding many; and a path with
   * the trailing slash git prints is not a path the adapter recognises. The
   * old loop therefore trashed the first entry and quietly logged failures for
   * the rest, which looked like "only one file was deleted".
   *
   * Takes REPOSITORY paths and works in VAULT paths from the first line: the
   * expansion stats and lists through the adapter, so every path has to be
   * converted before any of it, not at the `trashLocal` call.
   */
  async trashAll(paths) {
    const adapter = this.app.vault.adapter;
    await this.ensureTrashExcluded();
    let moved = 0;
    let absent = 0;
    const failed = [];
    const expand = async (raw) => {
      const p = raw.replace(/\/+$/, "");
      if (p === "") return [];
      let isFolder = false;
      try {
        const st = await adapter.stat(p);
        isFolder = st?.type === "folder";
      } catch {
        isFolder = false;
      }
      if (!isFolder) return [p];
      const out2 = [];
      try {
        const listing = await adapter.list(p);
        for (const f of listing.files) out2.push(f);
        for (const d of listing.folders) out2.push(...await expand(d));
      } catch (e) {
        this.log.add("warn", "sparse", `Could not list ${p}: ${String(e)}`);
      }
      out2.push(p);
      return out2;
    };
    const targets = [];
    for (const raw of paths) {
      const inVault = this.vaultPathOf(raw);
      if (inVault === null) {
        failed.push(raw);
        this.log.add("error", "sparse", this.outsideVaultMessage(raw));
        continue;
      }
      for (const t of await expand(inVault)) if (!targets.includes(t)) targets.push(t);
    }
    for (const t of targets) {
      try {
        await adapter.trashLocal(t);
        moved++;
      } catch (e) {
        let stillThere = true;
        try {
          stillThere = await adapter.exists(t);
        } catch {
          stillThere = true;
        }
        if (stillThere) {
          failed.push(t);
          this.log.add("error", "sparse", `Trash failed for ${t}: ${String(e)}`);
        } else {
          absent++;
          this.log.add("info", "sparse", `Nothing to trash at ${t}: it is not on disk.`);
        }
      }
    }
    return { moved, failed, absent };
  }
  /**
   * Repair the index before trashing files. Otherwise a staged addition can
   * point to a missing file. Report failures even when nothing was moved.
   */
  async runSparseRepair(plan) {
    const done = [];
    const problems = [];
    const allPaths = [...plan.unstage, ...plan.resolveToHead];
    if (allPaths.length > 0) {
      const result = await this.runOperation("unstage-protected", {
        paths: allPaths,
        protectedPaths: this.effectiveProtectedPaths()
      });
      if (!result) return;
      if (!result.ok) {
        this.renderMutationError("Native Git: could not clear the index entries", result);
        return;
      }
      const n2 = Number(result.data?.unstagedProtectedCount ?? plan.unstage.length);
      this.absorbStatusData(result.data ?? {});
      if (n2 > 0) {
        done.push(`${n2} index entr${n2 === 1 ? "y" : "ies"} removed (nothing was deleted from disk).`);
      }
      const r = Number(result.data?.resolvedProtectedCount ?? 0);
      if (r > 0) {
        done.push(
          `${r} conflicted path${r === 1 ? "" : "s"} restored to the committed version, so the merge can be finished.`
        );
      }
    }
    if (plan.trash.length > 0) {
      const { moved, failed, absent } = await this.trashAll(plan.trash);
      if (moved > 0) done.push(`${moved} file${moved === 1 ? "" : "s"} moved to the trash.`);
      if (absent > 0) {
        done.push(
          `${absent} listed path${absent === 1 ? " was" : "s were"} not on disk (sparse checkout had already removed ${absent === 1 ? "it" : "them"}); the index entr${absent === 1 ? "y" : "ies"} above ${absent === 1 ? "was" : "were"} the real blocker.`
        );
      }
      if (failed.length > 0) {
        this.log.add(
          "error",
          "sparse",
          `${failed.length} path(s) could not be moved to the trash: ${failed.join(", ")}`
        );
        problems.push(
          `${failed.length} could not be moved:`,
          ...failed.slice(0, 12),
          failed.length > 12 ? `\u2026and ${failed.length - 12} more` : ""
        );
      }
    }
    if (problems.length > 0) {
      new ResultModal(
        this.app,
        "Partly repaired",
        [...done, ...problems.filter((l) => l !== ""), "The safety check below shows what is left."],
        { isError: true }
      ).open();
    } else if (done.length > 0) {
      this.notify(done.join(" "));
    }
  }
  /**
   * The two recoveries the safety modal offers. Both are explicit, confirmed
   * and reversible in the sense that matters: deleting goes to Obsidian's
   * trash rather than to `rm`, unstaging only removes index entries that HEAD
   * does not contain, and unprotecting only edits sparse config. Git history is
   * never touched here.
   */
  sparseSafetyFixes() {
    return {
      repair: (plan) => {
        const body = [];
        if (plan.trash.length > 0) {
          body.push(
            `Move to Obsidian's trash (${plan.trash.length}):`,
            ...plan.trash.slice(0, 8),
            plan.trash.length > 8 ? `\u2026and ${plan.trash.length - 8} more` : ""
          );
        }
        if (plan.unstage.length > 0) {
          body.push(
            `Remove from the index only (${plan.unstage.length}): staged additions with no file on disk:`,
            ...plan.unstage.slice(0, 8),
            plan.unstage.length > 8 ? `\u2026and ${plan.unstage.length - 8} more` : ""
          );
        }
        if (plan.resolveToHead.length > 0) {
          body.push(
            `Restore to the committed version (${plan.resolveToHead.length}): conflicted inside a protected folder:`,
            ...plan.resolveToHead.slice(0, 8),
            plan.resolveToHead.length > 8 ? `\u2026and ${plan.resolveToHead.length - 8} more` : "",
            "These are files this device is not allowed to edit, so the committed version is the one to keep. Restoring it clears the conflict and lets the merge be finished; nothing on disk is touched."
          );
        }
        body.push(
          "Trashed files go to .trash in the vault and can be restored from there. Index entries are removed with 'git rm --cached', which only undoes a staged addition: nothing in the last commit is touched, and no file is deleted by it."
        );
        new ConfirmModal(
          this.app,
          {
            title: "Clear these out of the way?",
            body: body.filter((l) => l !== ""),
            confirmLabel: "Clear them",
            icon: "trash",
            danger: true
          },
          async (confirmed) => {
            if (!confirmed) return;
            await this.runSparseRepair(plan);
            await this.cmdVerifySparseSafety();
          }
        ).open();
      },
      unprotect: (dirs) => {
        new ConfirmModal(
          this.app,
          {
            title: "Stop protecting these directories?",
            body: [
              dirs.join(", "),
              "Their sparse exclusion is removed, so git checks them out again and their contents become ordinary tracked files that this device will commit and push.",
              "Protection is derived from the sparse rules, so they also disappear from the protected set."
            ],
            confirmLabel: "Remove exclusion",
            icon: "eye",
            danger: true
          },
          async (confirmed) => {
            if (!confirmed) return;
            for (const d of dirs) await this.cmdSparseExclude(d, false);
            await this.cmdStatus(true);
          }
        ).open();
      }
    };
  }
  /** Hide (exclude=true) or materialize a path via non-cone sparse patterns. */
  async cmdSparseExclude(path, exclude, skipConfirm = false) {
    if (!exclude && this.releaseStaleSparseProtection(path)) return;
    const go = async () => {
      const result = await this.runOperation(exclude ? "sparse-exclude-add" : "sparse-exclude-remove", { path });
      if (!result) return;
      if (!result.ok) {
        new ResultModal(this.app, "Sparse change failed", [result.error?.message ?? "Unknown error."], {
          stdout: result.error?.stdout,
          stderr: result.error?.stderr,
          isError: true
        }).open();
        return;
      }
      this.absorbStatusData(result.data ?? {});
      new import_obsidian20.Notice(exclude ? `Hidden via sparse checkout: ${path}` : `Materialized again: ${path}`);
    };
    if (exclude && !skipConfirm) {
      new ConfirmModal(
        this.app,
        {
          title: "Hide via sparse checkout?",
          body: [
            `'${path}' will be removed from THIS device's working tree (git sparse-checkout exclusion).`,
            "Nothing is deleted from the repository or other devices, and the path automatically joins the protected set, so it can never be committed as a deletion from here."
          ],
          confirmLabel: "Hide on this device"
        },
        async (ok) => {
          if (ok) await go();
        }
      ).open();
    } else {
      await go();
    }
  }
  /** Confirm before revealing a hidden path. Wait for the choice to take effect. */
  cmdSparseShowAgain(path) {
    if (this.releaseStaleSparseProtection(path)) return Promise.resolve();
    return new Promise((resolve) => {
      new ConfirmModal(
        this.app,
        {
          title: "Show this path again?",
          body: [
            `'${path}' is checked out on this device again and stops being protected, so its files become ordinary files that this device commits and pushes.`,
            "Nothing changes in the repository or on other devices. On a lightweight clone the content is downloaded first."
          ],
          confirmLabel: "Show again",
          icon: "eye"
        },
        async (ok) => {
          if (ok) await this.cmdSparseExclude(path, false);
          resolve();
        }
      ).open();
    });
  }
  /**
   * Only flag a mismatch when status confirms that a protected path is no longer
   * hidden.
   */
  releaseStaleSparseProtection(path) {
    const sparse = this.lastStatus?.sparse;
    if (!sparse || !this.deviceSettings.derivedProtectedPaths.includes(path)) return false;
    const hidden = sparse.enabled ? sparseExclusionPaths(sparse.patterns) : [];
    if (hidden.includes(path)) return false;
    const before = this.ruleListsStamp();
    const remaining = this.deviceSettings.derivedProtectedPaths.filter((p) => p !== path);
    this.deviceSettings = this.store.write({ derivedProtectedPaths: remaining });
    this.log.add("info", "sparse", `Protection released for ${path}: the repository no longer hides it.`);
    new import_obsidian20.Notice(`No longer protected: ${path}. This repository was not hiding it any more.`);
    this.refreshRulePagesIfChanged(before);
    this.pushStatusToView();
    return true;
  }
  /**
   * Add/remove a line in .git/info/exclude (device-local ignore, via the runner).
   *
   * `standalone = false` is for the bulk route only: it suppresses the
   * per-path tracked warning and the per-path status refresh, both of which
   * the bulk confirmation does ONCE after its loop.
   */
  async cmdExcludeChange(path, add, standalone = true) {
    const result = await this.runOperation(add ? "exclude-add" : "exclude-remove", { path });
    if (!result) return;
    if (!result.ok) {
      new ResultModal(this.app, "Exclude change failed", [result.error?.message ?? "Unknown error."], {
        stdout: result.error?.stdout,
        stderr: result.error?.stderr,
        isError: true
      }).open();
      return;
    }
    this.absorbExcludeList(result.data?.excludeList);
    new import_obsidian20.Notice(add ? `Added to .git/info/exclude: /${path}` : `Removed from exclude: ${path}`);
    if (standalone && add) this.warnIfRuleTargetsTracked([path]);
    if (standalone) await this.refreshAfterRuleChange(result.data);
  }
  /** Refresh status after ignore rules change so the panel reflects Git's view. */
  async refreshAfterRuleChange(data) {
    if (data?.branchInfo) {
      this.absorbStatusData(data);
      return;
    }
    await this.cmdStatus(true);
  }
  /**
   * Say when an ignore rule cannot do what it looks like it does. Rules in
   * .gitignore and .git/info/exclude affect UNTRACKED files only; on a tracked
   * path the file keeps appearing in the panel and in every commit until it is
   * untracked, and without this notice the refresh after the rule reads as a
   * refresh that failed. Untracking from the plugin needs a runner action and
   * is scheduled with the next runner version, so the notice states the fact
   * and promises nothing.
   */
  warnIfRuleTargetsTracked(paths) {
    const st = this.lastStatus?.status;
    if (!st) return;
    const tracked = trackedPathsAmong(st, paths);
    if (tracked.length === 0) return;
    const subject = tracked.length === 1 ? `'${tracked[0]}' is tracked by git` : `${tracked.length} of these paths are tracked by git`;
    const explanation = `${subject}: ignore rules only affect untracked files, so the changes will keep appearing until the file is untracked.`;
    if (tracked.length === 1 && this.lastRunnerVersion >= 14) {
      this.offerUntrack(tracked[0], explanation);
      return;
    }
    new import_obsidian20.Notice(explanation);
  }
  /**
   * Offer submodule updates only after pull or clone. Local commits can also
   * move a submodule away from its recorded version.
   */
  maybeHintSubmodules(before, now) {
    if (!this.submoduleHintArmed) return;
    this.submoduleHintArmed = false;
    const was = new Map(before.map((s) => [s.path, s.state]));
    const stale = now.filter(
      (s) => s.state === "not-checked-out" || s.state === "other-commit" && was.get(s.path) !== "other-commit"
    );
    if (stale.length === 0) return;
    const frag = createFragment();
    const msg = frag.createDiv();
    msg.textContent = stale.length === 1 ? `The submodule '${stale[0].path}' is ${describeSubmodule(stale[0])}. Update downloads it at the version this vault records.` : `${stale.length} submodules are not downloaded or not at the version this vault records. Update brings them there.`;
    const btn = frag.createEl("button", { text: "Update submodules" });
    const notice = new import_obsidian20.Notice(frag, 0);
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      notice.hide();
      void this.cmdUpdateSubmodules();
    });
    this.log.add("info", "submodules", `Submodules to update: ${stale.map((s) => `${s.path} (${s.state})`).join(", ")}`);
  }
  /** Whether the bridge answering here can serve the submodule actions (runner v18 or the desktop). */
  submodulesSupported() {
    if (this.bridgeKind === "direct") return true;
    if (this.lastRunnerVersion > 0 && this.lastRunnerVersion < 18) {
      new import_obsidian20.Notice("Submodules need the Termux runner from this plugin version (v18). Update the runner first (Setup guide).");
      return false;
    }
    return true;
  }
  /** Download submodules, or bring them to the recorded version: all of them, or the one at `path`. */
  async cmdUpdateSubmodules(path) {
    if (!this.submodulesSupported()) return;
    const result = await this.runOperation("submodule-update", path === void 0 ? {} : { path });
    if (!result) return;
    if (!result.ok) {
      this.renderMutationError("Native Git: could not update the submodules", result);
      return;
    }
    this.absorbStatusData(result.data ?? {});
    const left = (this.lastStatus?.submodules ?? []).filter(needsUpdate);
    this.notify(
      left.length === 0 ? path === void 0 ? "Submodules are up to date." : `Submodule '${path}' is up to date.` : `Updated; still not at the recorded version: ${left.map((s) => s.path).join(", ")}.`
    );
  }
  /**
   * Add another repository as a submodule: its address, then the folder it
   * goes in (a new or empty one). Committed with the next commit or sync,
   * like any other change: the panel shows `.gitmodules` and the folder.
   */
  cmdAddSubmodule() {
    if (!this.submodulesSupported()) return;
    new CommitMessageModal(
      this.app,
      {
        title: "Add a submodule: its address",
        placeholder: "https://example.com/team/notes-shared.git",
        submitLabel: "Next",
        subject: "Address"
      },
      (raw) => {
        if (raw === null) return;
        const url = raw.trim();
        if (url === "") return;
        const base = (url.replace(/[/\\]+$/, "").split(/[/:\\]/).pop() ?? "").replace(/\.git$/, "");
        new CommitMessageModal(
          this.app,
          {
            title: "Add a submodule: the folder",
            placeholder: "Shared/notes",
            submitLabel: "Add submodule",
            subject: "Folder",
            initial: this.vaultToRepoHint(base)
          },
          async (folderRaw) => {
            if (folderRaw === null) return;
            const folder = folderRaw.trim().replace(/^\/+|\/+$/g, "");
            if (folder === "") return;
            const result = await this.runOperation("submodule-add", { url, path: folder });
            if (!result) return;
            if (!result.ok) {
              this.renderMutationError("Native Git: could not add the submodule", result);
              return;
            }
            this.absorbStatusData(result.data ?? {});
            this.notify(`Submodule added in '${folder}'. Commit or sync to record it in this vault.`);
          }
        ).open();
      }
    ).open();
  }
  /** The folder field's first value: inside the vault's folder of a repository that is bigger than the vault. */
  vaultToRepoHint(name) {
    if (this.rootOffset.kind === "vault-in-repo" && this.rootOffset.offset !== "") {
      return `${this.rootOffset.offset.replace(/\/+$/, "")}/${name}`;
    }
    return name;
  }
  /** Commit what changed inside one submodule and stage its new link here. */
  cmdCommitInSubmodule(path) {
    if (!this.submodulesSupported()) return;
    new CommitMessageModal(
      this.app,
      {
        title: `Commit inside the submodule '${path}'`,
        placeholder: "What changed",
        submitLabel: "Commit",
        initial: this.renderedSlotMessage("sync")
      },
      async (raw) => {
        if (raw === null) return;
        const message = raw.trim();
        if (message === "") return;
        const result = await this.runOperation("submodule-commit", { path, message });
        if (!result) return;
        if (!result.ok) {
          this.renderMutationError("Native Git: could not commit inside the submodule", result);
          return;
        }
        this.absorbStatusData(result.data ?? {});
        this.notify(
          result.data?.submoduleCommitted === "true" ? `Committed inside '${path}'; its new version is staged here. Commit or sync to record it, and push sends the submodule first.` : `Nothing to commit inside '${path}'.`
        );
      }
    ).open();
  }
  /** The submodule entries of a row's or folder's menu, above the ordinary ones. */
  addSubmoduleEntries(menu, path) {
    const sub = submoduleAt(this.lastStatus?.submodules, path);
    if (!sub) return false;
    menu.addItem((i) => i.setTitle(`Submodule: ${describeSubmodule(sub)}`).setIsLabel(true));
    menu.addItem(
      (i) => i.setTitle(sub.state === "not-checked-out" ? "Download submodule" : "Update submodule to the recorded version").setIcon("download").onClick(() => void this.cmdUpdateSubmodules(sub.path))
    );
    if (sub.state !== "not-checked-out") {
      menu.addItem(
        (i) => i.setTitle("Commit inside submodule\u2026").setIcon("git-commit-horizontal").onClick(() => this.cmdCommitInSubmodule(sub.path))
      );
    }
    menu.addSeparator();
    return true;
  }
  /** The untrack confirmation, shared by the notice-upgrade and the menu entry. */
  offerUntrack(path, lead) {
    new ConfirmModal(
      this.app,
      {
        title: "Stop tracking this file?",
        body: [
          ...lead === void 0 ? [] : [lead],
          `'${path}' stays on disk; a deletion enters the index for you to commit.`,
          "Once that commit reaches your other devices, their pull deletes their copy, or reports a conflict if it has local changes. The panel shows and resolves both.",
          "Without an ignore rule for the path, the next sync or commit stages the file right back."
        ],
        confirmLabel: "Stop tracking",
        icon: "eye-off",
        danger: true
      },
      async (ok) => {
        if (ok) await this.cmdUntrackFile(path);
      }
    ).open();
  }
  /** Stop tracking one file, keeping it on disk (`git rm --cached` semantics, runner v14). */
  async cmdUntrackFile(path) {
    const result = await this.runOperation("untrack-file", {
      path,
      protectedPaths: this.effectiveProtectedPaths()
    });
    if (!result) return;
    if (!result.ok) {
      this.renderMutationError("Native Git: could not stop tracking the file", result);
      return;
    }
    this.absorbStatusData(result.data ?? {});
    new import_obsidian20.Notice(`No longer tracked (still on disk): ${path}. Commit the staged deletion to finish.`);
    if (!this.isGitignored(path) && !this.isExcluded(path)) {
      new import_obsidian20.Notice(`No ignore rule covers ${path} yet: the next sync or commit will track it again unless one is added.`);
    }
  }
  /** Scan object storage and confirm the estimated savings before pruning and repacking. Interrupted downloads can leave large temporary files. */
  async cmdMaintenance() {
    const scan = await this.runOperation("maintenance-scan", {});
    if (!scan) return;
    if (!scan.ok) {
      new ResultModal(this.app, "Native Git: storage scan failed", [scan.error?.message ?? "Unknown error."], {
        stdout: scan.error?.stdout,
        stderr: scan.error?.stderr,
        isError: true
      }).open();
      return;
    }
    this.absorbStatusData(scan.data ?? {});
    const before = parseCountObjects(scan.data?.countObjects ?? "");
    this.confirmMaintenance(before, scan.data?.rescueBranches ?? "");
  }
  /** Reuse the scan totals so confirmation needs no extra round trip. */
  confirmMaintenance(before, rescueBranches) {
    const rescue = rescueBranches.split("\n").map((s) => s.trim()).filter((s) => s !== "");
    new ConfirmModal(
      this.app,
      {
        title: `Free up ${formatSize(totalKb(before))}?`,
        body: maintenanceReportLines(before, rescue, this.footprintState()?.shallow === true),
        confirmLabel: "Clean up now",
        icon: "eraser"
      },
      async (ok) => {
        if (ok) await this.runMaintenanceSteps(before);
      }
    ).open();
  }
  async runMaintenanceSteps(before) {
    const prune = await this.runOperation("maintenance-prune", { expire: "2.weeks.ago" });
    if (!prune) return;
    if (!prune.ok) {
      this.renderMutationError("Native Git: storage cleanup failed", prune);
      return;
    }
    this.absorbStatusData(prune.data ?? {});
    const repack = await this.runOperation("maintenance-repack", {});
    if (!repack) return;
    if (!repack.ok) {
      this.renderMutationError("Native Git: repack failed", repack);
      return;
    }
    this.absorbStatusData(repack.data ?? {});
    const after = parseCountObjects(repack.data?.countObjects ?? "");
    const verdict = maintenanceVerdict(before, after);
    this.log.add(
      "info",
      "maintenance",
      `${verdict} (repack filter: ${repack.data?.repackFilter ?? "unknown"})`
    );
    new ResultModal(this.app, "Repository storage cleaned", [verdict]).open();
  }
  // ------------------------------------------------ repository footprint (v14)
  /** What the settings toggles reflect; null until a status has been heard. */
  footprintState() {
    if (!this.lastStatus) return null;
    return {
      shallow: this.lastStatus.shallow === true,
      partial: this.lastStatus.partialFilter !== void 0
    };
  }
  /** Runner v14 is what serves every footprint action. */
  footprintAvailable() {
    return this.lastRunnerVersion >= 14;
  }
  /**
   * Read the repository state on demand so the toggles work before the first
   * status refresh.
   */
  async ensureFootprintState() {
    const known = this.footprintState();
    if (known !== null) return known;
    const result = await this.runOperation("status");
    if (!result) return null;
    if (!result.ok) {
      if (result.error?.code === "REPO_MISSING" && !await this.vaultHasRepository()) {
        await this.cmdSetupRepository();
        return null;
      }
      this.renderStatusFailure(result);
      return null;
    }
    this.absorbStatusData(result.data ?? {});
    return this.footprintState();
  }
  /**
   * All four footprint changes share one shape: confirm with the consequences
   * stated, run the action, and let the ABSORBED status decide what the toggle
   * shows: a change the runner refused changes nothing on screen.
   */
  footprintChange(title, body, confirmLabel, errTitle, action, args, danger, after) {
    return new Promise((resolve) => {
      new ConfirmModal(
        this.app,
        { title, body, confirmLabel, icon: "hard-drive", danger },
        async (ok) => {
          if (!ok) {
            resolve();
            return;
          }
          const result = await this.runOperation(action, args);
          if (result) {
            if (result.ok) {
              this.absorbStatusData(result.data ?? {});
              after?.();
            } else {
              this.renderMutationError(errTitle, result);
            }
          }
          resolve();
        }
      ).open();
    });
  }
  async cmdShallowEnable() {
    const fp = await this.ensureFootprintState();
    if (fp === null) return;
    if (fp.shallow) {
      new import_obsidian20.Notice("History is already shallow on this device; the toggle now shows it.");
      return;
    }
    const depth = this.deviceSettings.shallowDepth;
    await this.footprintChange(
      "Limit history on this device?",
      [
        `Only the newest ${depth} commits stay on this device; older history leaves it. The remote and your other devices keep everything.`,
        "The history panels here reach only what stays, and restoring a file from an older commit is not possible on this device.",
        "This also clears git's local undo journal (the reflog) on this device: with it kept, the old commits stay pinned and the cut would free nothing for 90 days.",
        "Disk space returns after the next Clean up repository storage."
      ],
      `Keep ${depth} commits`,
      "Native Git: shallow failed",
      "repo-shallow",
      { depth },
      true,
      () => new import_obsidian20.Notice(`History limited to the newest ${depth} commits on this device. Run Clean up repository storage to free the space.`)
    );
  }
  async cmdUnshallow() {
    const fp = await this.ensureFootprintState();
    if (fp === null) return;
    if (!fp.shallow) {
      new import_obsidian20.Notice("The full history is already on this device; the toggle now shows it.");
      return;
    }
    await this.footprintChange(
      "Download the full history back?",
      ["One large download over the network; the budget is generous, and the output panel shows progress."],
      "Download full history",
      "Native Git: unshallow failed",
      "repo-unshallow",
      {},
      false,
      () => new import_obsidian20.Notice("Full history restored on this device.")
    );
  }
  /**
   * Re-request the depth window on a repository that is ALREADY shallow.
   *
   * `repo-shallow` runs `git fetch --depth=<N>`, which asks the remote for
   * exactly the newest N commits and rewrites `.git/shallow` as it lands. On a
   * shallow repository missing objects, that is the whole targeted repair: one
   * bounded download of the window this device is set to keep, instead of the
   * full history a re-clone or an unshallow would pull.
   *
   * A full download could fail halfway and would fetch history that the depth limit excludes. Same runner
   * action as the toggle, no new action, no reinstall.
   *
   * `cmdShallowEnable` refuses when the repository is already shallow, which
   * is correct for a toggle and wrong for a repair, so this is its own route.
   */
  async cmdShallowRefresh() {
    const depth = this.deviceSettings.shallowDepth;
    await this.footprintChange(
      `Re-request the newest ${depth} commits?`,
      [
        `One bounded download: git asks the remote for the newest ${depth} commits, which is the window this device already keeps, and rewrites the shallow boundary as it lands.`,
        "Anything missing INSIDE that window comes back. Anything older was never on this device and still will not be, which is what the setting is for.",
        "Nothing is deleted and the history stays shortened."
      ],
      `Re-request ${depth} commits`,
      "Native Git: could not re-request the history",
      "repo-shallow",
      { depth },
      false,
      () => new import_obsidian20.Notice(`Re-requested the newest ${depth} commits. Run the repair again to see what is left.`)
    );
  }
  async cmdPartialEnable() {
    const fp = await this.ensureFootprintState();
    if (fp === null) return;
    if (fp.partial) {
      new import_obsidian20.Notice("Partial clone is already enabled on this device; the toggle now shows it.");
      return;
    }
    await this.footprintChange(
      "Enable partial clone on this device?",
      [
        "The repository is marked as a partial clone (blob:none): file content is fetched when something needs it, and the content of files your sparse checkout hides is never downloaded at all.",
        "'Show again (remove sparse exclusion)' will need the NETWORK from now on: materialising hidden files fetches their content from the remote.",
        "Old versions of files open on demand the same way, so file history needs the network for content this device has not fetched yet.",
        "Applies to this device only. Run Clean up repository storage afterwards to shed content that is already downloaded."
      ],
      "Enable partial clone",
      "Native Git: partial clone failed",
      "repo-partial-enable",
      {},
      true,
      () => new import_obsidian20.Notice("Partial clone enabled on this device. Run Clean up repository storage to shed already-downloaded content.")
    );
  }
  async cmdPartialDisable() {
    const fp = await this.ensureFootprintState();
    if (fp === null) return;
    if (!fp.partial) {
      new import_obsidian20.Notice("Partial clone is already off on this device; the toggle now shows it.");
      return;
    }
    await this.footprintChange(
      "Disable partial clone?",
      [
        "Everything the filter skipped is fetched from the remote first, one large download, and the repository is unmarked only once nothing is missing."
      ],
      "Disable partial clone",
      "Native Git: partial clone stays",
      "repo-partial-disable",
      {},
      false,
      () => new import_obsidian20.Notice("Partial clone disabled; all content is local again.")
    );
  }
  /**
   * The one-time offer: sparse is hiding files, the runner can serve partial
   * clone, and the device is still downloading content it will never show.
   * Fires once per device; the settings toggle stays available either way.
   */
  maybeOfferPartialForSparse() {
    if (this.deviceSettings.partialOfferShown) return;
    const st = this.lastStatus;
    if (!st || !st.sparse.enabled || st.partialFilter !== void 0) return;
    if (this.lastRunnerVersion < 14) return;
    this.deviceSettings = this.store.write({ partialOfferShown: true });
    void this.cmdPartialEnable();
  }
  async refreshExcludeList() {
    const result = await this.runOperation("exclude-list");
    if (!result?.ok) return null;
    this.absorbExcludeList(result.data?.excludeList);
    return this.excludeLines;
  }
  /**
   * Everything the rule pages of the settings tab are built from, as one
   * comparable value: the two ignore lists, whether sparse checkout is on,
   * and the paths it hides.
   */
  ruleListsStamp() {
    return JSON.stringify([
      this.gitignoreLines,
      this.excludeLines,
      this.lastStatus?.sparse?.enabled ?? null,
      this.deviceSettings.derivedProtectedPaths
    ]);
  }
  /**
   * Rebuild affected settings when values change while the desktop window is
   * open.
   */
  refreshRulePagesIfChanged(before) {
    if (this.absorbingStatus) return;
    if (this.ruleListsStamp() !== before) this.settingTab?.update();
  }
  absorbExcludeList(raw) {
    if (raw === void 0) return;
    const before = this.ruleListsStamp();
    this.excludeLines = parseIgnoreEntries(raw);
    this.refreshRulePagesIfChanged(before);
  }
  isExcluded(path) {
    return ignoreEntryMatches(this.excludeLines, path);
  }
  // .gitignore is a plain tracked file in the vault: edited directly, no Termux.
  /**
   * Use the runner to edit the repository's .gitignore (ADR-003). A
   * vault-relative write can target a different file. The runner also separates
   * appended patterns with a newline.
   */
  gitignoreAvailable() {
    return this.lastRunnerVersion >= 18 || this.lastRunnerVersion === 0;
  }
  gitignoreNeedsNewerRunner() {
    new ResultModal(
      this.app,
      "Termux runner is too old for this",
      [
        `Editing .gitignore needs runner v18; this device answers with v${this.lastRunnerVersion}. It moved into the runner because the file lives at the repository root, which the plugin cannot reach once that is not the vault root.`,
        RUNNER_OUTDATED_HINT
      ],
      {
        isError: true,
        actions: [
          {
            label: "Copy command & open Termux",
            cta: true,
            keepOpen: true,
            onClick: () => this.copyCommandAndOpenTermux()
          }
        ]
      }
    ).open();
  }
  async loadGitignore() {
    if (!this.gitignoreAvailable()) {
      this.gitignoreLines = [];
      return [];
    }
    const result = await this.runOperation("gitignore-list", {});
    if (!result?.ok) {
      this.gitignoreLines = [];
      return [];
    }
    this.absorbGitignoreList(result.data?.gitignoreList);
    return parseIgnoreEntries(this.gitignoreLines.join("\n"));
  }
  absorbGitignoreList(raw) {
    if (typeof raw !== "string") return;
    this.gitignoreLines = raw.replace(/^\uFEFF/, "").split(/\r?\n/);
  }
  isGitignored(path) {
    return ignoreEntryMatches(parseIgnoreEntries(this.gitignoreLines.join("\n")), path);
  }
  /**
   * Predict ignored paths from both rule files, including rules on parent
   * folders.
   */
  ignoredByRules(repoPath) {
    return ignoreRuleCovers(parseIgnoreEntries(this.gitignoreLines.join("\n")), repoPath) || ignoreRuleCovers(this.excludeLines, repoPath);
  }
  /** The cached `.gitignore`, for the settings tab and for tests. */
  currentGitignoreLines() {
    return [...this.gitignoreLines];
  }
  /** `standalone = false`: bulk route; it warns and refreshes once itself. */
  async gitignoreAdd(entry2, standalone = true) {
    const pattern = entry2.trim();
    if (pattern === "" || hasControlChars(pattern)) {
      new import_obsidian20.Notice("Invalid .gitignore entry.");
      return;
    }
    if (!this.gitignoreAvailable()) return this.gitignoreNeedsNewerRunner();
    const result = await this.runOperation("gitignore-add", { pattern });
    if (!result) return;
    if (!result.ok) return this.renderMutationError("Native Git: .gitignore change failed", result);
    this.absorbGitignoreList(result.data?.gitignoreList);
    new import_obsidian20.Notice(`Added to .gitignore: ${pattern}`);
    if (standalone) {
      this.warnIfRuleTargetsTracked([pattern.replace(/^\//, "").replace(/\/$/, "")]);
      await this.refreshAfterRuleChange(result.data);
    }
  }
  async gitignoreRemove(entry2, standalone = true) {
    const pattern = entry2.trim();
    if (pattern === "") return;
    if (!this.gitignoreAvailable()) return this.gitignoreNeedsNewerRunner();
    const result = await this.runOperation("gitignore-remove", { pattern });
    if (!result) return;
    if (!result.ok) return this.renderMutationError("Native Git: .gitignore change failed", result);
    this.absorbGitignoreList(result.data?.gitignoreList);
    new import_obsidian20.Notice(`Removed from .gitignore: ${pattern}`);
    if (standalone) await this.refreshAfterRuleChange(result.data);
  }
  isSparseExcluded(path) {
    return this.deviceSettings.derivedProtectedPaths.includes(path);
  }
  lastKnownSparse() {
    return this.lastStatus?.sparse ?? null;
  }
  currentExcludeLines() {
    return [...this.excludeLines];
  }
  /**
   * Collect everything that describes a failure into one file and hand it to
   * Android's own share sheet.
   *
   * Three sources, because the answer is rarely in only one of them: the ring
   * buffer, the `detail` on each entry (git's stderr), and the runner's own log
   * in `runtime/`, which records what the Termux side did including the parts
   * that never reach a result file.
   *
   * The file is written into `runtime/`, which is excluded from git by the
   * installer, so a bundle can never become a change in the repository it is
   * describing. Nothing here is deleted afterwards: it is small, it is
   * excluded, and a report the user cannot find again is worse.
   *
   * `navigator.share` is the only route out of the WebView that needs no new
   * Android permission and no companion release. It is not guaranteed to exist
   * there, so the fallback names the exact path and offers to copy the whole
   * thing to the clipboard, which is what the log button already did.
   */
  /**
   * Everything the output panel draws, read in one pass.
   *
   * One method rather than a set of getters the panel could call: three of these
   * fields come off shared storage, the panel refreshes once a second, and
   * gathering them separately would let the elapsed counter disagree with the
   * stream printed beside it.
   *
   * The two collapsed sections are only read when they are open. `runner.log` is
   * a file read on shared storage every second otherwise, for a section nobody
   * is looking at.
   */
  async outputSnapshot(want) {
    const paths = new RuntimePaths(this.app.vault.configDir);
    const current = [...this.inFlight.values()].pop() ?? null;
    let stream = "";
    if (current !== null) {
      const raw = await this.client.readProgress(current.id);
      if (raw !== null) stream = progressForBundle(raw, 32 * 1024);
    } else {
      const recent = await this.collectProgressStreams(paths, 1);
      stream = recent[0]?.text ?? "";
    }
    let queued = 0;
    try {
      queued = await this.client.pendingRequestCount();
    } catch {
      queued = 0;
    }
    let runnerLog = "";
    if (want.runnerLog) {
      try {
        const p = `${paths.root}/runner.log`;
        if (await this.app.vault.adapter.exists(p)) {
          const text = await this.app.vault.adapter.read(p);
          const tail2 = text.slice(-8 * 1024);
          const nl = tail2.indexOf("\n");
          runnerLog = redact(nl >= 0 && text.length > 8 * 1024 ? tail2.slice(nl + 1) : tail2).trimEnd();
        }
      } catch {
        runnerLog = "";
      }
    }
    let opLog = "";
    if (want.opLog) {
      opLog = this.log.list().map(
        (e) => `${e.ts} [${e.level}] ${e.action}: ${e.message}` + (e.detail !== void 0 ? `
    ${e.detail.split("\n").join("\n    ")}` : "")
      ).join("\n");
    }
    let past = [];
    if (want.past) {
      const all = await this.collectProgressStreams(paths, 6);
      past = all.filter((s) => s.id !== current?.id).slice(0, 5).map((s) => ({ id: s.id, action: streamAction(s.text) ?? "operation", text: s.text }));
    }
    return {
      action: current?.action ?? null,
      stateText: this.progressText,
      requestId: current?.id ?? null,
      elapsedSeconds: current === null ? 0 : Math.round((Date.now() - current.startedAt) / 1e3),
      timeoutSeconds: current?.timeoutSeconds ?? 0,
      stream,
      queued,
      companionAcked: current !== null && this.lastCompanionAckMs >= current.startedAt,
      lastVerdict: this.lastVerdict,
      runnerLog,
      past,
      opLog
    };
  }
  /** Open (or reveal) the live output panel. */
  async openOutputPanel() {
    const existing = this.app.workspace.getLeavesOfType(NGB_OUTPUT_VIEW);
    if (existing.length > 0) {
      const leaf2 = existing[0];
      await this.app.workspace.revealLeaf(leaf2);
      await leaf2.loadIfDeferred?.();
      const view = leaf2.view;
      if (view instanceof RunnerOutputView) {
        view.showLive();
        await view.tick();
        return;
      }
      this.log.add(
        "warn",
        "output-panel",
        `The output leaf held ${view ? view.getViewType() : "no view"}; recreating it.`
      );
      leaf2.detach();
    }
    const leaf = this.app.workspace.getRightLeaf(false);
    if (!leaf) return;
    await leaf.setViewState({ type: NGB_OUTPUT_VIEW, active: true });
    await this.app.workspace.revealLeaf(leaf);
    await leaf.loadIfDeferred?.();
  }
  /**
   * Keep the newest complete progress streams. Timestamped names sort without
   * file metadata.
   */
  async collectProgressStreams(paths, limit = 5) {
    const adapter = this.app.vault.adapter;
    let files;
    try {
      if (!await adapter.exists(paths.progressDir)) return [];
      files = (await adapter.list(paths.progressDir)).files.filter((f) => f.endsWith(".txt"));
    } catch {
      return [];
    }
    files.sort().reverse();
    const out2 = [];
    for (const f of files.slice(0, limit)) {
      try {
        const raw = await adapter.read(f);
        const name = f.slice(f.lastIndexOf("/") + 1);
        out2.push({ id: name.replace(/\.txt$/, ""), text: progressForBundle(raw) });
      } catch {
      }
    }
    return out2;
  }
  /** The one place the log window is built, so the share button cannot go missing from one of them. */
  openOperationLog() {
    new OperationLogModal(this.app, this.log, () => void this.cmdShareOperationLog()).open();
  }
  async cmdShareOperationLog() {
    const paths = new RuntimePaths(this.app.vault.configDir);
    const root = paths.root;
    const adapter = this.app.vault.adapter;
    const runnerLogPath = `${root}/runner.log`;
    let runnerLog = null;
    try {
      if (await adapter.exists(runnerLogPath)) runnerLog = await adapter.read(runnerLogPath);
    } catch {
      runnerLog = null;
    }
    const progress = await this.collectProgressStreams(paths);
    const s = this.deviceSettings;
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const text = buildLogBundle({
      now,
      facts: {
        "Plugin version": this.manifest.version,
        "Runner version": this.lastRunnerVersion > 0 ? String(this.lastRunnerVersion) : "(unknown)",
        "Runner minimum": String(RUNNER_MIN_VERSION),
        Platform: import_obsidian20.Platform.isAndroidApp ? "Android app" : import_obsidian20.Platform.isMobile ? "mobile" : "desktop",
        "Obsidian requires": this.manifest.minAppVersion,
        "Profile for this vault": s.profileId || "(none yet)",
        "Repository root": describeRootOffset(this.rootOffset) || "the vault root",
        "Protected paths (effective)": this.effectiveProtectedPaths().join(", ") || "(none)",
        "Termux integration": String(s.termuxIntegrationEnabled)
      },
      entries: this.log.list(),
      runnerLog,
      progress
    });
    const name = logBundleName(now);
    const filePath = `${root}/${name}`;
    try {
      await adapter.write(filePath, text);
    } catch (e) {
      new ResultModal(this.app, "Could not write the log bundle", [
        `Writing ${filePath} failed: ${String(e)}`
      ], { isError: true }).open();
      return;
    }
    const nav = navigator;
    if (typeof nav.share === "function") {
      try {
        const file = new File([text], name, { type: "text/plain" });
        if (nav.canShare === void 0 || nav.canShare({ files: [file] })) {
          await nav.share({ files: [file], title: "Native Git Bridge log" });
          return;
        }
      } catch {
      }
    }
    new ResultModal(
      this.app,
      "Log bundle written",
      [
        `Saved to ${filePath} inside the vault.`,
        "That folder is excluded from git, so the file will not show up as a change.",
        "Android's share sheet is not reachable from inside Obsidian, and the companion cannot reach the file either: it holds one permission, to run Termux, and reading shared storage is not it. So either copy the whole bundle below, or put a copy where Obsidian's own Share can see it."
      ],
      {
        stdout: text,
        actions: [
          {
            label: "Save as a note to share",
            cta: true,
            onClick: () => void this.saveLogBundleAsNote(text, name)
          }
        ]
      }
    ).open();
  }
  /**
   * Second copy of the bundle, as a note in the vault root.
   *
   * Obsidian's own note menu has Share on mobile, and that is a share sheet the
   * plugin does not have to build, ask a permission for, or teach the companion
   * about. The cost is honest and stated: a note in the vault is an untracked
   * file in the repository, unlike the copy in `runtime/`.
   *
   * It is a separate button rather than the default for exactly that reason.
   */
  async saveLogBundleAsNote(text, bundleName) {
    const notePath = `${bundleName.replace(/\.txt$/, "")}.md`;
    let excluded = this.hasExcludeLine(LOG_NOTE_GLOB) || this.logNoteExcludeChecked;
    if (!excluded) {
      const result = await this.runOperation("exclude-add", { path: LOG_NOTE_GLOB });
      excluded = result?.ok === true;
      if (excluded) {
        this.logNoteExcludeChecked = true;
        this.absorbExcludeList(result?.data?.excludeList);
      }
    }
    try {
      await this.app.vault.adapter.write(notePath, ["```", text, "```", ""].join("\n"));
    } catch (e) {
      new import_obsidian20.Notice(`Could not write ${notePath}: ${String(e)}`);
      return;
    }
    this.openVaultFile(notePath);
    new import_obsidian20.Notice(
      excluded ? `Saved as ${notePath}. ${LOG_NOTE_GLOB} is excluded from git on this device, so it is not a change.` : `Saved as ${notePath}: git was not told to ignore it, so it shows as untracked.`
    );
    this.offerFileMenu(notePath);
  }
  /** Open the note's file menu when available so Share is easy to find. */
  offerFileMenu(path) {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof import_obsidian21.TFile)) return;
    const menu = new import_obsidian20.Menu();
    this.app.workspace.trigger("file-menu", menu, file, "more-options");
    const win = this.app.workspace.containerEl.win;
    menu.showAtPosition({ x: Math.round(win.innerWidth / 2), y: 96 });
  }
  async cmdReapplySparse() {
    new ConfirmModal(
      this.app,
      {
        title: "Reapply sparse checkout?",
        body: [
          "This runs 'git sparse-checkout reapply' in Termux to re-hide paths excluded by your sparse rules.",
          "It does not delete data from the repository; it only updates which files are materialized in the working tree."
        ],
        confirmLabel: "Reapply sparse checkout"
      },
      async (confirmed) => {
        if (!confirmed) return;
        const result = await this.runOperation("sparse-reapply");
        if (!result) return;
        if (result.ok) {
          this.reportSuccess(
            "Sparse checkout reapplied",
            [
              "Sparse checkout rules were reapplied.",
              `Patterns now active: ${(result.data?.sparseList ?? "").split("\n").filter(Boolean).length}`
            ],
            result.data?.reapplyOutput
          );
        } else {
          new ResultModal(
            this.app,
            "Sparse reapply failed",
            [result.error?.message ?? "Unknown error."],
            { stdout: result.error?.stdout, stderr: result.error?.stderr, isError: true }
          ).open();
        }
      }
    ).open();
  }
  // ---------------------------------------------------- phase 3 git commands
  /**
   * True when Obsidian is currently drawing a dark theme. `theme-dark` on the
   * body is how Obsidian itself marks it; absent means light.
   */
  isDarkTheme() {
    try {
      return activeDocument.body.classList.contains("theme-dark");
    } catch {
      return true;
    }
  }
  /** The colour set in force, or null while custom colours are switched off. */
  activeColorSet() {
    if (!this.sharedPrefs.customColors) return null;
    return this.isDarkTheme() ? this.sharedPrefs.colorsDark : this.sharedPrefs.colorsLight;
  }
  diffColorVars() {
    const set = this.activeColorSet();
    return set ? diffColorVars(set) : null;
  }
  conflictColorVars() {
    const set = this.activeColorSet();
    return set ? conflictColorVars(set) : null;
  }
  /** Re-apply display preferences (and colours) to every open diff/conflict pane. */
  refreshDiffPanes() {
    for (const leaf of this.app.workspace.getLeavesOfType(NGB_DIFF_VIEW)) {
      const view = leaf.view;
      if (view instanceof DiffView) view.refreshDisplay();
    }
    for (const leaf of this.app.workspace.getLeavesOfType(NGB_FILE_HISTORY_VIEW)) {
      const view = leaf.view;
      if (view instanceof FileHistoryView) view.rerender();
    }
    for (const leaf of this.app.workspace.getLeavesOfType(NGB_CONFLICT_VIEW)) {
      const view = leaf.view;
      if (view instanceof ConflictView) void view.reload();
    }
  }
  /** Merge and persist shareable UI preferences (data.json; cosmetic only). */
  async setSharedPref(patch) {
    this.sharedPrefs = { ...this.sharedPrefs, ...patch };
    await this.saveData(this.sharedPrefs);
    if (patch.showExplorerSigns !== void 0) this.explorerSigns.apply();
    for (const leaf of this.app.workspace.getLeavesOfType(NGB_DIFF_VIEW)) {
      const view = leaf.view;
      if (view instanceof DiffView) view.refreshDisplay();
    }
    for (const leaf of this.app.workspace.getLeavesOfType(NGB_FILE_HISTORY_VIEW)) {
      const view = leaf.view;
      if (view instanceof FileHistoryView) view.rerender();
    }
    this.pushStatusToView();
    for (const leaf of this.app.workspace.getLeavesOfType(NGB_HISTORY_VIEW)) {
      const view = leaf.view;
      if (view instanceof HistoryView) view.rerender();
    }
    for (const leaf of this.app.workspace.getLeavesOfType(NGB_CONFLICT_VIEW)) {
      const view = leaf.view;
      if (view instanceof ConflictView) void view.reload();
    }
  }
  /** Parse the status fields every mutating action returns and refresh UI. */
  absorbStatusData(d) {
    if (typeof d.remoteUrl === "string") {
      this.lastRemoteUrl = d.remoteUrl;
      this.remoteKnown = true;
    }
    if (typeof d.nestedExcluded === "string" && d.nestedExcluded !== "") {
      const folders = d.nestedExcluded.split("\n");
      this.log.add("info", "exclude-add", `Nested repositories excluded on this device: ${folders.join(", ")}`);
      this.notify(
        folders.length === 1 ? `'${folders[0]}' is a repository of its own and was left out of this one (added to .git/info/exclude).` : `${folders.length} folders are repositories of their own and were left out of this one (added to .git/info/exclude).`
      );
    }
    if (d.branchInfo || d.vaultInRepo !== void 0 || d.repoInVault !== void 0) {
      this.rootOffset = parseRootOffset({
        vaultInRepo: d.vaultInRepo,
        repoInVault: d.repoInVault
      });
    }
    if (d.vaultInRepo !== void 0 || d.repoInVault !== void 0) {
      const rememberVault = this.rootOffset.kind === "vault-in-repo" ? this.rootOffset.offset : "";
      const rememberRepo = this.rootOffset.kind === "repo-in-vault" ? this.rootOffset.offset : "";
      const s = this.deviceSettings;
      if (s.vaultInRepo !== rememberVault || s.repoInVault !== rememberRepo) {
        this.deviceSettings = this.store.write({ vaultInRepo: rememberVault, repoInVault: rememberRepo });
        this.log.add(
          "info",
          "pairing",
          describeRootOffset(this.rootOffset) || "The repository root and the vault root are the same folder."
        );
      }
    }
    const rulesBefore = this.ruleListsStamp();
    this.absorbingStatus = true;
    try {
      this.absorbStatusParts(d);
    } finally {
      this.absorbingStatus = false;
    }
    this.refreshRulePagesIfChanged(rulesBefore);
  }
  absorbStatusParts(d) {
    this.absorbGitignoreList(d.gitignoreList);
    this.absorbExcludeList(d.excludeList);
    if (d.branchInfo) {
      this.repoMissingReported = false;
      this.noRepository = false;
    }
    if (typeof d.rescueBranches === "string") this.offerRescueCleanup(d.rescueBranches);
    if (!d.branchInfo) return;
    const status = parseStatusPorcelainV2(d.branchInfo);
    if (d.untrackedChildren !== void 0)
      status.untrackedChildren = groupUntrackedChildren(d.untrackedChildren, status.untracked);
    const sparse = parseSparseState({
      sparseEnabled: d.sparseEnabled ?? "",
      sparseCone: d.sparseCone ?? "",
      sparseList: d.sparseList ?? "",
      skipWorktreeCount: d.skipWorktreeCount,
      lsFilesV: d.lsFilesV
    });
    this.absorbSparsePatterns(sparse);
    const submodules = withEntryFlags(parseSubmoduleStatus(d.submoduleStatus), [
      ...status.staged,
      ...status.unstaged,
      ...status.conflicted
    ]);
    const submodulesBefore = this.lastStatus?.submodules ?? [];
    this.lastStatus = {
      status,
      sparse,
      submodules,
      lastCommit: parseLastCommit(d.lastCommit ?? ""),
      fetchedAt: (/* @__PURE__ */ new Date()).toLocaleString(),
      fetchedAtMs: Date.now(),
      mergeInProgress: d.mergeInProgress === "true",
      mergeMsg: d.mergeMsg?.trim() ? d.mergeMsg : void 0,
      // Absent on runners older than this one, which is exactly "no rebase":
      // an old runner cannot report a state it does not look for, and treating
      // the missing field as `true` would put a banner on every panel.
      rebaseInProgress: d.rebaseInProgress === "true",
      shallow: d.shallow === "true",
      partialFilter: d.partialFilter?.trim() ? d.partialFilter.trim() : void 0,
      // Tri-state on purpose: a runner older than v15 does not report the
      // field, and "unknown" must not read as "no credentials": that would
      // send every re-clone on an old runner to the Termux terminal.
      credsConfigured: d.credsConfigured === void 0 ? void 0 : d.credsConfigured === "true"
    };
    this.statusStale = false;
    this.maybeHintSubmodules(submodulesBefore, submodules);
    const merging = d.mergeInProgress === "true";
    const changed = this.mergeSeen !== null && this.mergeSeen !== merging;
    this.mergeSeen = merging;
    if (!merging) this.historyMerge = null;
    if (changed && this.sharedPrefs.historyGraph) window.setTimeout(() => this.refreshHistoryViews(), 0);
    this.confirmedSignTable = confirmedSigns(status, this.rootOffset);
    this.rebuildExplorerSigns();
    this.maybeOfferPartialForSparse();
    this.applyStatusToStatusBar(status);
    this.pushStatusToView();
  }
  /**
   * Refresh the DERIVED protected paths from the repository's own sparse
   * exclusions, so the safety gate follows the repo configuration instead of
   * a hardcoded list. Persisted device-locally: protection must hold from the
   * very first operation after a restart, before any fresh status arrives.
   */
  absorbSparsePatterns(sparse) {
    const candidates = sparse.enabled ? sparseExclusionPaths(sparse.patterns) : [];
    const validated = validateProtectedPaths(candidates);
    const derived = validated.ok ? validated.normalized : [];
    const prev = this.deviceSettings.derivedProtectedPaths;
    const missing = prev.filter((p) => !derived.includes(p));
    if (missing.length > 0) {
      this.offerSparseReconcile(missing, derived);
      return;
    }
    this.sparseReconcileOffered.clear();
    if (derived.length === prev.length && derived.every((p, i) => p === prev[i])) return;
    this.deviceSettings = this.store.write({ derivedProtectedPaths: derived });
    this.log.add(
      "info",
      "sparse",
      `Derived protected paths refreshed from sparse exclusions: ${derived.join(", ") || "(none)"}.`
    );
  }
  offerSparseReconcile(missing, remaining) {
    const sig = missing.join("\n");
    if (this.sparseReconcileOffered.has(sig)) return;
    this.sparseReconcileOffered.add(sig);
    const plural2 = missing.length === 1 ? "path" : "paths";
    new ResultModal(
      this.app,
      "Protected paths are no longer hidden",
      [
        `${missing.length} ${plural2} this device protects ${missing.length === 1 ? "is" : "are"} no longer excluded by the repository's sparse checkout: after a re-clone, or after the rules were changed outside the plugin:`,
        ...missing,
        "Hide & protect again puts the sparse exclusion back (this device only; the files leave the working tree, nothing leaves the repository). Release accepts the new state: the paths stay visible and lose the protection. Until you choose, the protection stays on."
      ],
      {
        actions: [
          {
            label: "Hide & protect again",
            cta: true,
            onClick: () => void this.reapplySparseExclusions(missing)
          },
          {
            label: "Release protection",
            onClick: () => {
              this.deviceSettings = this.store.write({ derivedProtectedPaths: remaining });
              this.log.add("info", "sparse", `Protection released for: ${missing.join(", ")}.`);
              new import_obsidian20.Notice(`No longer protected: ${missing.join(", ")}.`);
              this.pushStatusToView();
            }
          }
        ]
      }
    ).open();
  }
  /**
   * Re-hide the given paths one by one; each add refreshes the derived set.
   * skipConfirm: the reconcile window the user just answered WAS the
   * confirmation, and one question per path would ask it three more times.
   */
  async reapplySparseExclusions(paths) {
    for (const p of paths) {
      await this.cmdSparseExclude(p, true, true);
    }
  }
  /**
   * The protected set actually enforced: manual paths plus (unless disabled)
   * the exclusions git itself reports. Every operation argument goes through
   * here: never through deviceSettings.protectedPaths directly.
   */
  effectiveProtectedPaths() {
    const s = this.deviceSettings;
    const merged = [...s.protectedPaths];
    if (s.autoProtectSparse) {
      for (const p of s.derivedProtectedPaths) if (!merged.includes(p)) merged.push(p);
    }
    return merged;
  }
  /**
   * Use the same recovery options for failed status requests from commands and
   * settings.
   */
  renderStatusFailure(result) {
    const err = result.error;
    const ownership = this.bridgeKind === "companion" && looksLikeDubiousOwnership(`${err?.message ?? ""}
${err?.stderr ?? ""}`, err?.stdout);
    this.statusBar?.set("error");
    new ResultModal(this.app, "Native Git: status failed", [err?.message ?? "Unknown error."], {
      stdout: err?.stdout,
      stderr: err?.stderr,
      isError: true,
      actions: ownership ? [
        {
          label: "Copy the safe.directory fix\u2026",
          cta: true,
          keepOpen: true,
          onClick: () => this.cmdFixSafeDirectory()
        }
      ] : void 0
    }).open();
  }
  /** Shared error rendering for mutating operations. Never a bare "failed". */
  renderMutationError(title, result) {
    const err = result.error;
    const d = result.data ?? {};
    if (!d.branchInfo) {
      this.statusStale = true;
      this.pushStatusToView();
    }
    if (d.branchInfo) this.absorbStatusData(d);
    if (err?.code === "SAFETY_BLOCKED") {
      const report = evaluateSparseSafety(
        d.statusProtected ?? err.stdout ?? "",
        d.stagedProtected ?? err.stderr ?? "",
        this.effectiveProtectedPaths()
      );
      this.statusBar?.set("error");
      new SparseSafetyModal(this.app, report, SPARSE_SAFETY_WARNING, this.sparseSafetyFixes()).open();
      return;
    }
    if (err?.code === "CONFLICT") {
      const conflicts = (d.conflicts ?? "").split("\n").map((l) => l.trim()).filter((l) => l !== "");
      this.statusBar?.set("conflict", `(${conflicts.length})`);
      new ConflictModal(this.app, conflicts, {
        openFile: (path) => this.openRepoFile(path),
        abortMerge: () => this.cmdAbortMerge()
      }).open();
      return;
    }
    this.statusBar?.set("error");
    const reason = summarizeGitError(err?.stderr, err?.stdout);
    const termux = this.bridgeKind === "companion";
    const corrupt = termux && looksLikeObjectCorruption(err?.stderr, err?.stdout);
    const staleLock = !corrupt && looksLikeStaleLock(err?.stderr, err?.stdout);
    const identity = termux && !corrupt && !staleLock && needsGitIdentity(`${err?.message ?? ""}
${err?.stderr ?? ""}`, err?.stdout);
    const ownership = termux && !corrupt && !staleLock && !identity && looksLikeDubiousOwnership(`${err?.message ?? ""}
${err?.stderr ?? ""}`, err?.stdout);
    const credentials = termux && !corrupt && !staleLock && !identity && !ownership && needsTermuxCredentials(`${err?.message ?? ""}
${err?.stderr ?? ""}`, err?.stdout);
    const desktopLogin = this.bridgeKind === "direct" && this.desktop !== null && !staleLock && needsTermuxCredentials(`${err?.message ?? ""}
${err?.stderr ?? ""}`, err?.stdout);
    let tried = "";
    let route = null;
    if (desktopLogin) {
      tried = loginPlacesTried(this.desktop.known()?.loginTried ?? []);
      this.lastLoginHost = hostFromCredentialError(`${err?.stderr ?? ""}
${err?.message ?? ""}`);
      route = loginRoute(
        this.desktop.platform,
        this.desktop.known()?.repoDir ?? "",
        hostFromCredentialError(`${err?.stderr ?? ""}
${err?.message ?? ""}`),
        this.desktop.lastCandidates,
        this.desktop.known()?.git?.path ?? ""
      );
      this.desktop.forgetLogin();
    }
    const shallowCut = !corrupt && !staleLock && !identity && !ownership && !credentials && this.footprintState()?.shallow === true && looksLikeUnrelatedHistories(err?.stderr, err?.stdout);
    const lines = [err?.message ?? "Unknown error.", ...reason];
    if (shallowCut) {
      lines.push(
        "",
        "This device keeps a shortened history, and the cut fell above the last commit this branch shares with the remote's, so git sees two unrelated histories. Nothing is lost on either side. The repair fetches older commits until the two meet again; then pull works as before."
      );
    }
    if (corrupt) {
      lines.push(
        "",
        "This is not about the operation you ran: the repository's object database is damaged. An empty object file is what git leaves when it was stopped mid-write: Android does that to Termux in the background, and a cancelled operation can do it too.",
        "The repair removes only files that are EMPTY, which cannot contain anything, and then fetches to bring the real objects back from the remote. Nothing that holds data is touched."
      );
    }
    if (staleLock) {
      lines.push(
        "",
        "A lock file is blocking git: a process that was stopped mid-write leaves .git/index.lock behind, and every operation fails on it until the file is removed. The button below first checks how old the lock is and whether a git is still running, and asks before it removes anything."
      );
    }
    if (identity) {
      lines.push(
        "",
        "git has no name and email to sign this repository's commits with: a re-clone brings a fresh .git, and the local identity dies with the old one. The button copies the command that sets a LOCAL identity at the Termux terminal; what you type there never reaches the plugin."
      );
    }
    if (ownership) {
      lines.push(
        "",
        "git refuses to touch this repository because its files belong to another uid: the normal state of Android shared storage. The one-line fix tells git to trust exactly this directory; the button copies it and opens Termux."
      );
    }
    if (credentials) {
      lines.push(
        "",
        "The remote refused the credentials this repository has saved: what a token that expired or was revoked looks like from here. Nothing but a terminal can fix it: the runner is never allowed to prompt, because a prompt nobody can answer is an operation that hangs. The button copies the command that asks again in Termux and opens it; what you type there is saved there and never reaches the plugin."
      );
    }
    if (desktopLogin) {
      lines.push(
        "",
        "No login for this remote was found on this computer" + (tried !== "" ? ` (looked in: ${tried}).` : "."),
        "A Git client's own sign-in (Sourcetree, Fork, GitHub Desktop) stays inside that client; other programs cannot use it.",
        `Press Sign in: choose the account, then sign in through the browser (OAuth) or with an access token. The login is kept in ${this.desktop.loginStore.label}, and git takes it from there.`
      );
    }
    new ResultModal(this.app, title, lines, {
      stdout: err?.stdout,
      stderr: err?.stderr,
      isError: true,
      // One cause, one button. The flags above are already mutually
      // exclusive, so the first match is the only match; a chain of five
      // ternaries was where that stopped being readable.
      actions: desktopLogin && route !== null ? this.desktopLoginActions(route) : this.mutationErrorAction({ corrupt: corrupt || shallowCut, staleLock, identity, ownership, credentials })
    }).open();
  }
  /** A desktop that found no login: sign in from the plugin, or fetch again after signing in elsewhere. */
  desktopLoginActions(_route) {
    return [
      { label: "Sign in\u2026", cta: true, onClick: () => void this.cmdSignIn() },
      { label: "Fetch again", onClick: () => void this.fetchAgainChecked() }
    ];
  }
  /**
   * Remember the selected login for this repository so future requests use the
   * same account.
   */
  async cmdSignIn() {
    const d = this.bridgeKind === "direct" ? this.desktop : null;
    if (d === null) {
      new import_obsidian20.Notice("Signing in from the plugin works on a computer. On Android the login is the one saved in Termux.");
      return;
    }
    const remote = await d.remoteAccount();
    if (remote === null) {
      new import_obsidian20.Notice("This remote is not an https address (or there is none): with ssh, the key decides the account.");
      return;
    }
    if (d.platform !== "darwin" && await d.keychainHelper() === null) {
      new ResultModal(this.app, "Native Git: one step before signing in", [missingStoreAdvice(d.platform)], {
        actions: d.platform === "win32" ? [{ label: "Open git-scm.com", cta: true, onClick: () => void window.open("https://git-scm.com/download/win") }] : void 0
      }).open();
      return;
    }
    if (d.platform === "darwin" && await d.keychainHelper() === null) {
      new ResultModal(this.app, "Native Git: one step before signing in", [
        "The git this plugin uses on this Mac cannot reach the keychain, so a login could not be kept.",
        "Apple's command line developer tools bring a git that can. Press Install: macOS opens its own installer (a few minutes), then press Sign in again."
      ], {
        actions: [
          {
            label: "Install\u2026",
            cta: true,
            onClick: () => void d.installAppleTools().then((ok) => {
              d.forget();
              new import_obsidian20.Notice(ok ? "Follow Apple's installer, then press Sign in again." : "macOS did not open its installer.");
            })
          }
        ]
      }).open();
      return;
    }
    const found = await d.accounts(remote.host);
    const provider = oauthProviderFor(remote.host);
    const done = (login, store) => {
      new import_obsidian20.Notice(`Signed in to ${remote.host} as ${login}. The login is kept in ${store}.`);
      void this.cmdFetch();
    };
    new SignInModal(this.app, {
      host: remote.host,
      choices: accountChoices(remote.user, remote.owner, found),
      oauthLabel: oauthReady(provider) ? provider.label : "",
      oauthNote: provider !== null && provider.app.clientId === "" || provider?.id === "github" && provider.app.clientSecret === "" ? `The browser sign-in to ${provider?.label ?? remote.host} is not set up in this build of the plugin yet. Use an access token below.` : void 0,
      tokenName: tokenNameFor(remote.host),
      tokenPage: tokenPageFor(remote.host),
      storeLabel: d.loginStore.label,
      openUrl: (url) => window.open(url),
      onToken: async (account, token) => {
        const r = await d.saveLogin(remote.host, account, token);
        if (r.ok) done(account, r.store);
        return r.ok ? "" : r.error;
      },
      onOAuth: async (account) => {
        if (!oauthReady(provider)) return "The browser sign-in is not available for this host.";
        const state = randomToken(16);
        const loop = await openLoopback(state, void 0, void 0, loopbackPortFor(provider));
        if (loop === null) return "The plugin could not open a local address for the browser to return to (is another sign-in still waiting?).";
        const { verifier, challenge } = await pkcePair();
        window.open(authorizeUrl(provider, loop.redirectUri, state, challenge, account));
        const back = await loop.result;
        if ("error" in back) {
          return back.error === "access_denied" ? "Access was not allowed on the host's page." : back.error === "timeout" ? "The browser did not come back in ten minutes." : `The host answered: ${back.error}.`;
        }
        const http = async (req) => {
          const r2 = await (0, import_obsidian20.requestUrl)({ url: req.url, method: req.method, headers: req.headers, body: req.body, throw: false });
          return { status: r2.status, text: r2.text };
        };
        let token;
        try {
          token = await exchangeCode(provider, http, back.code, loop.redirectUri, verifier);
        } catch (e) {
          return `The host did not give a token: ${e.message}`;
        }
        const login = await fetchLogin(provider, http, token) || account;
        const r = await d.saveLogin(remote.host, login, token);
        if (!r.ok) return r.error;
        if (login.toLowerCase() !== account.toLowerCase()) {
          new import_obsidian20.Notice(`The browser was signed in as ${login}, not ${account}: this repository now uses ${login}.`, 1e4);
        }
        done(login, r.store);
        return "";
      }
    }).open();
  }
  /**
   * Which account the remote uses, chosen from those this computer is signed
   * in with, or a new one to sign in as. Desktop only: on Android the login
   * lives in Termux, where the plugin does not look.
   */
  async cmdChooseAccount() {
    const d = this.bridgeKind === "direct" ? this.desktop : null;
    if (d === null) {
      new import_obsidian20.Notice("Choosing the account works on a computer. On Android the login is the one saved in Termux.");
      return;
    }
    const remote = await d.remoteAccount();
    if (remote === null) {
      new import_obsidian20.Notice("This remote is not an https address (or there is none): with ssh, the key decides the account.");
      return;
    }
    const accounts = await d.accounts(remote.host);
    new AccountModal(this.app, {
      host: remote.host,
      current: remote.user,
      accounts,
      onPick: (user, known) => void this.useAccount(remote.host, user, known, accounts)
    }).open();
  }
  async useAccount(host, user, known, all) {
    const d = this.desktop;
    const set = await d.setAccount(host, user);
    if (!set.ok) {
      new import_obsidian20.Notice("git could not write the account into this repository's settings.");
      await set.undo();
      return;
    }
    const ghHas = all.some((a) => a.source === "gh" && a.user.toLowerCase() === user.toLowerCase());
    const ghActive = all.find((a) => a.source === "gh" && a.active === true);
    if (ghHas && ghActive !== void 0 && ghActive.user.toLowerCase() !== user.toLowerCase()) {
      const yes = await new Promise(
        (resolve) => new ConfirmModal(
          this.app,
          {
            title: "Switch GitHub CLI's account?",
            body: [
              `GitHub CLI gives its login only for its active account, now ${ghActive.user}.`,
              `To use ${user} here, it has to become the active account. Other programs that use GitHub CLI (and gh in Terminal) will then use ${user} too.`
            ],
            confirmLabel: `Switch to ${user}`
          },
          resolve
        ).open()
      );
      if (yes && !await d.ghSwitch(host, user)) new import_obsidian20.Notice("GitHub CLI did not switch the account.");
    }
    const found = await d.checkLogin();
    if (found !== null) {
      new import_obsidian20.Notice(`${host} accepts ${user} (login from ${found}).`);
      void this.cmdFetch();
      return;
    }
    if (known !== void 0) {
      await set.undo();
      new ResultModal(this.app, "Native Git: account not accepted", [
        `${host} did not accept the login saved for ${user} (${accountSourceLabel(known.source)}). The previous account is back.`,
        "The login may have expired, or this account has no access to the repository."
      ], { isError: true }).open();
      return;
    }
    new ResultModal(this.app, `Native Git: sign in as ${user}`, [
      `This computer has no login for ${user} at ${host} yet. The repository now asks for ${user}.`,
      "Press Sign in: through the browser (OAuth) or with an access token."
    ], { actions: this.desktopLoginActions() }).open();
  }
  /**
   * "Fetch again" after a sign-in: when GitHub CLI's active account is not
   * the one this repository asks for (the browser was signed in to another
   * one), say so and offer the ways out instead of failing the same way.
   */
  async fetchAgainChecked() {
    const d = this.bridgeKind === "direct" ? this.desktop : null;
    const remote = d !== null ? await d.remoteAccount() : null;
    if (d === null || remote === null || remote.user === "") return void this.cmdFetch();
    const all = await d.accounts(remote.host);
    const active = all.find((a) => a.source === "gh" && a.active === true);
    const wanted = remote.user;
    if (active === void 0 || active.user.toLowerCase() === wanted.toLowerCase()) return void this.cmdFetch();
    if (await d.checkLogin() !== null) return void this.cmdFetch();
    const ghHasWanted = all.some((a) => a.source === "gh" && a.user.toLowerCase() === wanted.toLowerCase());
    const actions = [
      { label: `Use ${active.user} here`, cta: true, onClick: () => void this.useAccount(remote.host, active.user, active, all) }
    ];
    if (ghHasWanted) {
      actions.push({ label: `Switch GitHub CLI to ${wanted}`, onClick: () => void this.useAccount(remote.host, wanted, all.find((a) => a.user.toLowerCase() === wanted.toLowerCase()), all) });
    }
    actions.push({ label: "Choose the account\u2026", onClick: () => void this.cmdChooseAccount() });
    new ResultModal(this.app, "Native Git: another account signed in", [
      `GitHub CLI is signed in as ${active.user}, and this repository uses ${wanted}.`,
      `Use ${active.user} for this repository, or sign in as ${wanted}` + (ghHasWanted ? " (GitHub CLI already knows it)." : " (in the browser, switch to that account first).")
    ], { isError: true, actions }).open();
  }
  /** The single button a recognised failure carries, or none. */
  mutationErrorAction(cause) {
    if (cause.corrupt) {
      return [{ label: "Repair the repository", cta: true, onClick: () => void this.cmdRepairObjects() }];
    }
    if (cause.staleLock) {
      return [{ label: "Check and remove the lock\u2026", cta: true, onClick: () => this.cmdRepairStaleLock() }];
    }
    if (cause.identity) {
      return [{ label: "Set the git identity\u2026", cta: true, keepOpen: true, onClick: () => this.cmdSetGitIdentity() }];
    }
    if (cause.ownership) {
      return [{ label: "Copy the safe.directory fix\u2026", cta: true, keepOpen: true, onClick: () => this.cmdFixSafeDirectory() }];
    }
    if (cause.credentials) {
      return [{ label: "Enter the credentials in Termux\u2026", cta: true, keepOpen: true, onClick: () => this.cmdEnterCredentials() }];
    }
    return void 0;
  }
  /**
   * Remove a stale `.git/index.lock`. On a v16 runner the reading is split
   * from the killing: `repair-triage` says whether the lock exists, how old
   * it is and what is alive. A
   * live git plus a fresh lock is a RUNNING command (wait), a lock with no
   * process behind it is a corpse (simply removed, nothing killed), and
   * anything else asks before stopping Termux. A v15 runner keeps the old
   * confirm-then-kill flow, which was the only tool it has.
   */
  cmdRepairStaleLock() {
    if (this.lastRunnerVersion >= 16) {
      void this.runStaleLockTriage();
      return;
    }
    this.confirmStaleLockKill([]);
  }
  async runStaleLockTriage() {
    const t = await this.runOperation("repair-triage", {});
    if (!t) return;
    if (!t.ok) return this.renderMutationError("Native Git: triage failed", t);
    this.absorbStatusData(t.data ?? {});
    const d = t.data ?? {};
    const procs = (d.liveProcesses ?? "").split("\n").map((s) => s.trim()).filter((s) => s !== "");
    const plan = decideStaleLock({
      lockExists: d.lockExists === "true",
      lockAgeSeconds: d.lockAgeSeconds === void 0 || d.lockAgeSeconds === "" ? null : Number(d.lockAgeSeconds),
      liveGit: d.liveGit === "true",
      liveProcesses: procs
    });
    if (plan.kind === "no-lock") {
      new import_obsidian20.Notice("No lock file is there: it may have been released already.");
      return;
    }
    const desktop = this.bridgeKind === "direct";
    const age = describeLockAge(d.lockAgeSeconds);
    const removeWithoutStopping = async () => {
      const result = await this.runOperation("repair-stale-lock", { skipKill: true });
      if (!result) return;
      if (!result.ok) return this.renderMutationError("Native Git: unlock failed", result);
      this.absorbStatusData(result.data ?? {});
      new import_obsidian20.Notice(
        result.data?.lockRemoved === "true" ? "Lock removed. Nothing was stopped. Run the operation again." : "No lock file was there: it may have been released already. Run the operation again."
      );
    };
    if (plan.kind === "corpse") {
      new ConfirmModal(
        this.app,
        {
          title: "Remove the leftover git lock?",
          body: [
            `.git/index.lock was written ${age}.`,
            desktop ? "No git command that writes the index is running on this computer, so nothing is holding it: it was left by a git that was stopped mid-write." : "Nothing else is running in Termux, so nothing is holding it: it was left by a git that Android stopped mid-write.",
            "Removing it stops nothing and changes no file of yours. After that, run the operation again."
          ],
          confirmLabel: "Remove the lock",
          icon: "lock-open"
        },
        (ok) => {
          if (ok) void removeWithoutStopping();
        }
      ).open();
      return;
    }
    if (plan.kind === "running") {
      new ResultModal(
        this.app,
        "A git command seems to be running",
        [
          `The lock was written ${d.lockAgeSeconds ?? "?"} seconds ago and a live git process exists: that reads as a command still working, not a leftover. Waiting is the safe choice: interrupting a write is how object files end up empty.`,
          `Running now:
${procs.join("\n")}`
        ],
        {
          isError: true,
          actions: [
            desktop ? { label: "Remove the lock anyway\u2026", onClick: () => this.confirmDesktopLockRemoval(procs, age, removeWithoutStopping) } : {
              label: "Stop Termux & delete anyway\u2026",
              onClick: () => this.confirmStaleLockKill(procs)
            }
          ]
        }
      ).open();
      return;
    }
    if (desktop) return this.confirmDesktopLockRemoval(procs, age, removeWithoutStopping);
    this.confirmStaleLockKill(procs, age);
  }
  /**
   * A desktop never stops another program. When a git is still running, the
   * window names it and leaves the decision with the user: close what
   * started it, or remove the lock knowing a write may be under way.
   */
  confirmDesktopLockRemoval(procs, age, remove) {
    new ConfirmModal(
      this.app,
      {
        title: "A git process is still running",
        body: [
          `.git/index.lock was written ${age}, and a git command that writes the index is running on this computer (process, command, how long):`,
          ...procs.slice(0, 8),
          "It may be working in another repository, or it may be the one holding this lock. Close the Git client or terminal that started it and check again; that is the safe way.",
          "Removing the lock while a git is writing here can leave the repository damaged. Nothing is stopped by this plugin."
        ],
        confirmLabel: "Remove the lock anyway",
        icon: "lock-open",
        danger: true
      },
      (ok) => {
        if (ok) void remove();
      }
    ).open();
  }
  /**
   * The kill half, always behind this confirmation: it stops
   * every Termux process, an open terminal session included, and the
   * window has to say so, every time.
   */
  confirmStaleLockKill(procs, age = "") {
    new ConfirmModal(
      this.app,
      {
        title: "Delete the stale git lock?",
        body: [
          ".git/index.lock guards the repository while one git process writes. A process Android killed leaves it behind, and every operation then fails with 'another git process seems to be running'.",
          "To make the removal safe, EVERY Termux process is stopped first, including a terminal session, if one is open, and the runner arrives in a fresh Termux started by the trigger. Only then is the lock file deleted.",
          ...age === "" ? [] : [`The lock was written ${age}.`],
          procs.length > 0 ? `What is running in Termux and stops now (process, then how long it has run): ${procs.join(", ")}. A session that has sat there for hours is a forgotten one; one started a minute ago is somebody at work.` : "Do not run this while a download you started in Termux is still visibly working."
        ],
        confirmLabel: "Stop Termux & delete the lock",
        icon: "lock-open",
        danger: true
      },
      async (ok) => {
        if (!ok) return;
        const result = await this.runOperation("repair-stale-lock", {});
        if (!result) return;
        if (!result.ok) return this.renderMutationError("Native Git: unlock failed", result);
        this.absorbStatusData(result.data ?? {});
        const killed = (result.data?.killedProcesses ?? "").split("\n").filter((s) => s.trim() !== "").length;
        new import_obsidian20.Notice(
          result.data?.lockRemoved === "true" ? `Stale lock removed${killed > 0 ? ` (${killed} process${killed === 1 ? "" : "es"} stopped)` : ""}. Run the operation again.` : "No lock file was there: it may have been released already. Run the operation again."
        );
      }
    ).open();
  }
  /**
   * One shape for every "copy this command and run it in Termux" window:
   * copy, notice, a two-line body with the command collapsed under the fold,
   * and a re-copy button that also brings Termux forward. The command builders
   * refuse an unknown repository path, and the Notice says what to set.
   */
  openTermuxCommandModal(opts) {
    if (opts.command === null) {
      new import_obsidian20.Notice(
        "Set the repository path in settings first: the command addresses the vault by its absolute path in Termux."
      );
      return;
    }
    const cmd = opts.command;
    void navigator.clipboard.writeText(cmd);
    new import_obsidian20.Notice("Command copied - long-press in Termux to paste, then Enter.");
    new ResultModal(this.app, opts.title, opts.body, {
      collapsed: { label: "The copied command", text: cmd },
      actions: [
        {
          label: "Copy command & open Termux",
          cta: true,
          keepOpen: true,
          onClick: () => {
            void navigator.clipboard.writeText(cmd);
            this.openTermux();
          }
        }
      ]
    }).open();
  }
  /**
   * The identity fix as a button. The values are TYPED at the terminal and
   * stay in Termux; the command ends by listing the two key
   * NAMES back, so git itself confirms visibly that both now exist.
   */
  cmdSetGitIdentity() {
    this.openTermuxCommandModal({
      command: identitySetupCommand(this.deviceSettings.repoPathHint),
      title: "Set the git identity in Termux",
      body: [
        "1. The command is copied. In Termux: paste, Enter, then type the name and the email git should sign this repository's commits with. git answers with the two keys it now has: the values stay in Termux.",
        "2. Come back and run the operation again. The identity is LOCAL to this repository, so a global one is no longer needed for it."
      ]
    });
  }
  /**
   * The `safe.directory` fix as a button. A repository git refuses cannot be
   * repaired through an ordinary action: the runner rejects the profile
   * before the dispatcher, so the clipboard command avoids adding a dispatch state before validation.
   */
  cmdFixSafeDirectory() {
    this.openTermuxCommandModal({
      command: safeDirectoryCommand(this.deviceSettings.repoPathHint),
      title: "Allow git to use this repository",
      body: [
        "1. The command is copied. In Termux: paste, Enter. It tells git to trust exactly this directory: the files on shared storage belong to another uid, which is why git refuses them.",
        "2. Come back and run the operation again."
      ]
    });
  }
  /**
   * Removing a global helper affects other repositories. Keep that decision in
   * Termux and offer a local reset separately.
   */
  cmdDropGlobalCredHelper() {
    this.openTermuxCommandModal({
      command: dropGlobalCredHelperCommand(),
      title: "Remove the global credential helper",
      body: [
        "1. The command is copied. In Termux: paste, Enter. One line, no output: it removes credential.helper from the GLOBAL git configuration and reads no value.",
        "2. Come back and press Check again: the helper is gone from the scope list. This affects every repository on the device, not only this vault: ones with a helper of their own keep working; any that relied on the global one asks for credentials again next time it reaches its remote."
      ]
    });
  }
  /**
   * The terminal handles the credential prompt and saves the answer in the
   * repository's Termux profile.
   */
  cmdEnterCredentials() {
    this.openTermuxCommandModal({
      command: credentialsSetupCommand({
        repoPathHint: this.deviceSettings.repoPathHint,
        profileId: this.deviceSettings.profileId,
        remoteUrl: this.lastRemoteUrl
      }),
      title: "Enter the credentials in Termux",
      body: [
        "1. The command is copied. In Termux: paste, Enter, then answer git's prompts: username and token for https, or the host-key question for ssh. The fetch that follows is the check: it either completes or says what is still wrong.",
        "2. Come back and run the operation again. What you typed is saved for this repository, in Termux, and the plugin needs no prompt."
      ]
    });
  }
  /**
   * Presence and scope, never a value: which scopes hold user.name,
   * user.email and credential.helper, read from the status fields a v16
   * runner reports, with the two one-tap exits where they apply. The ordering
   * rule is absolute: the global identity is never offered for removal while
   * this repository has no local one.
   */
  async cmdCheckIdentity() {
    const result = await this.runOperation("status", {});
    if (!result) return;
    if (!result.ok) return this.renderStatusFailure(result);
    this.absorbStatusData(result.data ?? {});
    const d = result.data ?? {};
    if (d.userNameScopes === void 0 && d.userEmailScopes === void 0) {
      new ResultModal(
        this.app,
        "Termux runner is too old for this",
        [
          `The identity check needs runner v16; this device answers with v${this.lastRunnerVersion}.`,
          RUNNER_OUTDATED_HINT
        ],
        { isError: true }
      ).open();
      return;
    }
    const scopesOf = (v) => (v ?? "").split("\n").map((s) => s.trim()).filter((s) => s !== "");
    const nameScopes = scopesOf(d.userNameScopes);
    const emailScopes = scopesOf(d.userEmailScopes);
    const helperScopes = scopesOf(d.credHelperScopes);
    const hasLocal = nameScopes.includes("local") && emailScopes.includes("local");
    const hasGlobal = nameScopes.includes("global") || emailScopes.includes("global");
    const hasAny = nameScopes.length > 0 && emailScopes.length > 0;
    const globalHelper = helperScopes.includes("global") || helperScopes.includes("system");
    const localHelper = helperScopes.includes("local");
    const scopeTone = (scopes) => scopes.includes("local") ? "ok" : scopes.length === 0 ? "bad" : "warn";
    const lines = [
      {
        note: hasAny ? "git can commit here." : "git has NO identity: the next commit or sync fails.",
        tone: hasAny ? "ok" : "bad"
      },
      {
        fact: "user.name",
        value: nameScopes.join(", ") || "not set",
        tone: scopeTone(nameScopes)
      },
      {
        fact: "user.email",
        value: emailScopes.join(", ") || "not set",
        tone: scopeTone(emailScopes)
      },
      {
        fact: "credential.helper",
        value: helperScopes.join(", ") || "not set",
        tone: globalHelper ? "warn" : helperScopes.length === 0 ? "bad" : "ok"
      },
      "Scopes only: no value is ever read."
    ];
    if (!hasLocal) {
      lines.push({
        note: hasGlobal ? "No LOCAL identity: commits use the global one, and will again after every re-clone. Set a local one first: only then is removing the global one safe." : "No LOCAL identity. Set one below; the values are typed in Termux and stay there.",
        tone: hasGlobal ? "warn" : "bad"
      });
    } else if (hasGlobal) {
      lines.push({
        note: "A global identity also exists: every repository here WITHOUT a local one commits under it.",
        tone: "warn"
      });
    }
    if (globalHelper) {
      lines.push({
        note: "Helpers are asked global-first, so the global one answers BEFORE this repository's file.",
        tone: "warn"
      });
      if (localHelper) {
        lines.push({
          note: "This repository has its own, so the global one can go: that ends it for every other repository too.",
          tone: "warn"
        });
      }
    }
    const actions = [];
    actions.push({
      label: hasLocal ? "Change the git identity\u2026" : "Set the git identity\u2026",
      cta: !hasLocal,
      keepOpen: true,
      onClick: () => this.cmdSetGitIdentity()
    });
    if (hasLocal && hasGlobal) {
      actions.push({
        label: "Remove the global identity\u2026",
        onClick: () => this.cmdDropGlobalIdentity()
      });
    }
    if (globalHelper) {
      actions.push({
        label: "Prefer this repository's credentials\u2026",
        onClick: () => this.cmdResetCredHelper()
      });
      if (localHelper) {
        actions.push({
          label: "Remove the global credential helper\u2026",
          keepOpen: true,
          onClick: () => this.cmdDropGlobalCredHelper()
        });
      }
    }
    actions.push({ label: "Check again", onClick: () => void this.cmdCheckIdentity() });
    new ResultModal(this.app, "Git identity check", lines, {
      actions: actions.length > 0 ? actions : void 0
    }).open();
  }
  /**
   * Value-free removal (`--unset-all` reads nothing). Reached only from the
   * identity check, which offers it only while a local identity exists; the
   * runner enforces the same rule again, defense in depth.
   */
  cmdDropGlobalIdentity() {
    new ConfirmModal(
      this.app,
      {
        title: "Remove the global git identity?",
        body: [
          "Removes user.name and user.email from Termux's global git configuration. The values are not read or shown anywhere.",
          "This repository keeps its own local identity. Any OTHER repository on this device without a local identity will refuse to commit until it gets one: that is the point: no more commits signed by accident."
        ],
        confirmLabel: "Remove global identity",
        danger: true
      },
      async (ok) => {
        if (!ok) return;
        const result = await this.runOperation("identity-drop-global", {});
        if (!result) return;
        if (!result.ok) return this.renderMutationError("Native Git: identity removal failed", result);
        this.absorbStatusData(result.data ?? {});
        new import_obsidian20.Notice("Global git identity removed.");
      }
    ).open();
  }
  /** The empty-value reset that stops a global helper answering first. */
  cmdResetCredHelper() {
    new ConfirmModal(
      this.app,
      {
        title: "Prefer this repository's credentials?",
        body: [
          "A global credential helper currently answers before this repository's own credential file, so operations here can use another account's saved credentials.",
          "This writes two lines into the repository's LOCAL git config: an empty helper that stops the inherited list, then the profile's own credential file. The global configuration is not touched, and no credential is read or shown.",
          "If the profile's file is empty, the next network operation asks for credentials once, in Termux, and saves them there."
        ],
        confirmLabel: "Make the local file win"
      },
      async (ok) => {
        if (!ok) return;
        const result = await this.runOperation("cred-helper-local-reset", {});
        if (!result) return;
        if (!result.ok) return this.renderMutationError("Native Git: credential reset failed", result);
        this.absorbStatusData(result.data ?? {});
        new import_obsidian20.Notice("This repository's own credential file now answers first.");
      }
    ).open();
  }
  openVaultFile(path) {
    const f = this.app.vault.getAbstractFileByPath(path);
    if (f instanceof import_obsidian21.TFile) void this.app.workspace.getLeaf(false).openFile(f);
    else new import_obsidian20.Notice(`Cannot open ${path} (not found in vault).`);
  }
  async cmdFetch() {
    if (this.refuseWithoutRemote("fetch", false, () => void this.cmdFetch())) return;
    const result = await this.runOperation("fetch");
    if (!result) return;
    if (!result.ok) return this.renderMutationError("Native Git: fetch failed", result);
    this.absorbStatusData(result.data ?? {});
    const st = this.lastStatus?.status;
    this.notify(`Fetched. Ahead ${st?.ahead ?? "?"}, behind ${st?.behind ?? "?"}.`);
  }
  /**
   * What this device may do with the remote. `automatic` is for anything a
   * timer or a lifecycle event starts: after a push refused for lack of
   * rights those stop committing and pushing by themselves.
   */
  allowedSteps(automatic = false) {
    const s = this.deviceSettings;
    const allowed = { pull: s.allowPull, commit: s.allowCommit, push: s.allowPush };
    if (!automatic) return allowed;
    const reachable = this.noRemote() ? { pull: false, commit: allowed.commit, push: false } : allowed;
    return allowedForAutomatic(reachable, this.pushDeniedRemote() !== "");
  }
  /** The remote that last refused a push from this device for lack of rights, or "". */
  pushDeniedRemote() {
    return this.store.getValue(PUSH_DENIED_KEY) ?? "";
  }
  /**
   * Cache push permission per remote until a real push contradicts it. A stale
   * branch, unavailable probe or network error leaves permission unknown.
   */
  async checkPushRights(automatic, quiet = false) {
    const needs = ACTION_MIN_RUNNER.get("push-check") ?? 0;
    if (this.lastRunnerVersion > 0 && this.lastRunnerVersion < needs) return "unknown";
    const result = await this.runOperation("push-check");
    if (!result || !result.ok) return "unknown";
    const verdict = result.data?.pushCheck ?? "";
    if (verdict === "ok") {
      this.notePushOutcome({ ...result, ok: true }, automatic, quiet);
      return "allowed";
    }
    if (verdict !== "failed") return "unknown";
    const said = result.data?.pushCheckError ?? "";
    if (!looksLikePushDenied(said)) return "unknown";
    this.notePushOutcome(
      { ...result, ok: false, data: {}, error: { code: "GIT_FAILED", message: "The remote refused the push.", stderr: said } },
      automatic,
      quiet
    );
    return "denied";
  }
  /** True when this remote has neither accepted nor refused a push from this device yet. */
  pushRightsUnknown() {
    if (this.pushDeniedRemote() !== "") return false;
    return this.lastRemoteUrl === "" || this.store.getValue(PUSH_OK_KEY) !== this.lastRemoteUrl;
  }
  /** A step this device has switched off was asked for. Says so, unless nobody asked. */
  refuseSwitchedOff(step, silent) {
    this.log.add("info", step, `Not run: ${step} is switched off on this device.`);
    if (!silent) {
      new import_obsidian20.Notice(`Native Git: ${step} is switched off on this device (Settings, Automatic actions, Allow ${step}).`);
    }
  }
  /**
   * Clear a denial only after a successful push. Transport errors do not change
   * the permission verdict.
   */
  /** True when it opened a window of its own about the failure, so the caller shows no second one. */
  notePushOutcome(result, automatic, quiet = false) {
    if (result.ok) {
      if (this.lastRemoteUrl !== "") this.store.setValue(PUSH_OK_KEY, this.lastRemoteUrl);
      if (this.pushDeniedRemote() !== "") {
        this.store.setValue(PUSH_DENIED_KEY, "");
        this.log.add("info", "push", "A push succeeded; the record of the refused push is cleared.");
      }
      this.sizeRefusalNoticed = false;
      return false;
    }
    const err = result.error;
    if (!looksLikePushDenied(err?.stderr, `${err?.stdout ?? ""}
${err?.message ?? ""}`)) {
      return this.noteSizeRefusal(result, automatic, quiet);
    }
    const known = this.pushDeniedRemote() !== "";
    const remote = this.lastRemoteUrl || "the remote";
    this.store.setValue(PUSH_DENIED_KEY, remote);
    this.store.setValue(PUSH_OK_KEY, "");
    this.log.add("warn", "push", `The remote refused the push: this account has no right to write to ${remote}.`);
    if (quiet || known && automatic) return false;
    if (result.data?.branchInfo) this.absorbStatusData(result.data);
    const ahead = this.lastStatus?.status.ahead ?? 0;
    new ResultModal(
      this.app,
      "This account cannot push to the remote",
      [
        `The remote refused the push: the account this device signs in with may read ${remote} and not write to it.`,
        "Commits made here stay on this device. Every later pull then merges the remote into commits that can never leave, and the conflicts pile up locally.",
        "From now on nothing automatic commits or pushes on this device; pulling goes on. To make that the rule for the buttons as well, switch commit and push off. A push that succeeds clears this."
      ],
      {
        isError: true,
        actions: [
          {
            label: "Switch commit and push off here",
            cta: true,
            onClick: () => {
              void this.updateDeviceSettings({ allowCommit: false, allowPush: false }).then(
                () => new import_obsidian20.Notice("Native Git: this device only pulls now. Change it in Settings, Automatic actions.")
              );
            }
          },
          // The commits already made here are the other half of the problem:
          // switching off stops new ones, and these would still turn every
          // pull into a merge.
          ...ahead > 0 ? [
            {
              label: `Undo the ${ahead === 1 ? "commit" : `${ahead} commits`} that cannot be pushed`,
              onClick: () => void this.cmdUndoUnpushedCommits(ahead)
            }
          ] : []
        ]
      }
    ).open();
    return false;
  }
  /**
   * Keep local files and back up the commits before undoing a push rejected for
   * size.
   */
  noteSizeRefusal(result, automatic, quiet) {
    const err = result.error;
    const kind = pushRefusedForSize(err?.stderr, `${err?.stdout ?? ""}
${err?.message ?? ""}`);
    if (kind === null) return false;
    this.log.add(
      "warn",
      "push",
      kind === "certain" ? "The remote refused the push for its size." : "The push broke off while it was being sent; with a large push that is usually the host's size limit."
    );
    if (quiet) return false;
    if (automatic) {
      if (!this.sizeRefusalNoticed) {
        this.sizeRefusalNoticed = true;
        this.notify("Native Git: the push did not go through, probably for its size. Press Push to see the choices.");
      }
      return false;
    }
    if (result.data?.branchInfo) this.absorbStatusData(result.data);
    const ahead = this.lastStatus?.status.ahead ?? 0;
    const undo = ahead > 0 ? [
      {
        label: `Undo the ${ahead === 1 ? "commit" : `${ahead} commits`} that cannot be pushed`,
        onClick: () => void this.cmdUndoUnpushedCommits(ahead)
      }
    ] : [];
    const takeApart = "Undoing them keeps every file as it is and turns what they contained back into uncommitted changes, so the large file can be left out or the work committed in smaller parts.";
    if (kind === "certain") {
      new ResultModal(
        this.app,
        "The push is too large for the remote",
        [
          "The remote said that a file or the push as a whole is over its limit. Trying again will end the same way: the commit that holds it has to change first.",
          `${ahead === 1 ? "The commit" : "The commits"} made here ${ahead === 1 ? "stays" : "stay"} on this device until then. ${takeApart}`
        ],
        { isError: true, actions: undo }
      ).open();
      return true;
    }
    new ResultModal(
      this.app,
      "The push broke off partway",
      [
        "The connection was closed before the remote had everything. A weak link does that, and so does a host that drops a push of a few gigabytes.",
        `Try once more first. If it breaks off again, the push is too large for the remote. ${takeApart}`
      ],
      {
        isError: true,
        actions: [{ label: "Push again", cta: true, onClick: () => void this.cmdPush() }, ...undo]
      }
    ).open();
    return true;
  }
  /**
   * Keep the rejected commits on a backup branch and preserve the files as
   * working changes.
   */
  async cmdUndoUnpushedCommits(ahead) {
    new ConfirmModal(
      this.app,
      {
        title: "Undo the commits that cannot be pushed?",
        body: [
          `This moves the branch back to what the remote has. ${ahead > 0 ? `The ${ahead} local commit${ahead === 1 ? "" : "s"}` : "The local commits"} stop being part of it, so later pulls are plain updates and not merges.`,
          "Every file on disk stays exactly as it is. What the commits contained shows up as uncommitted changes; keep them, or discard the ones you do not need from the panel.",
          "The commits are kept under a backup branch, so nothing becomes unrecoverable. Anything currently staged is unstaged."
        ],
        confirmLabel: "Undo the commits",
        danger: true
      },
      async (confirmed) => {
        if (!confirmed) return;
        const result = await this.runOperation("repair-reset-upstream");
        if (!result) return;
        this.absorbStatusData(result.data ?? {});
        if (!result.ok) {
          this.renderMutationError("Native Git: could not undo the local commits", result);
          return;
        }
        const backup = (result.data?.backupRef ?? "").trim();
        this.log.add("info", "undo-unpushed", `Local commits undone; backup branch ${backup || "?"}.`);
        new ResultModal(
          this.app,
          "The local commits are undone",
          [
            "The branch is where the remote is. Your files are untouched; what the commits contained is now uncommitted changes.",
            "A pull can still stop on a file you changed here that the remote changed too. Discard that change from the panel if you do not need it.",
            `The commits are kept under the branch '${backup}'. Delete it with the button below once you are sure nothing in them is needed.`
          ],
          {
            actions: backup !== "" ? [{ label: "Delete the backup branch", onClick: () => void this.cmdDropRescueBackup(backup) }] : void 0
          }
        ).open();
      }
    ).open();
  }
  async cmdPull(silent = false) {
    if (!this.deviceSettings.allowPull) return this.refuseSwitchedOff("pull", silent);
    if (this.refuseWithoutRemote("pull", silent, () => void this.cmdPull())) return;
    const result = await this.runOperation("pull", {
      protectedPaths: this.effectiveProtectedPaths()
    });
    if (!result) return;
    if (!result.ok) return this.renderMutationError("Native Git: pull failed", result);
    this.absorbStatusData(result.data ?? {});
    if (!silent) {
      if (result.data?.unpublished === "true") {
        this.reportSuccess("Native Git: pull", ["This branch is not on the remote yet, so there was nothing to pull. A push publishes it."]);
      } else this.reportSuccess("Native Git: pull", ["Pull completed."], result.data?.pullOutput);
    }
  }
  /**
   * Check names before committing because another device may fail to check them
   * out. Rename through Obsidian to update links.
   */
  /**
   * Skip paths known to be excluded. If Git cannot verify a path, keep the
   * warning.
   */
  async committableIssues(issues) {
    if (issues.length === 0) return issues;
    const protectedPaths = this.effectiveProtectedPaths();
    const inRepo = /* @__PURE__ */ new Map();
    for (const issue of issues) {
      const repoPath = this.repoPathOf(issue.path);
      if (repoPath === null) continue;
      if (protectedPaths.some((p) => repoPath === p || repoPath.startsWith(`${p}/`))) continue;
      inRepo.set(repoPath, issue);
    }
    if (inRepo.size === 0 || !this.bridgeReady()) return [...inRepo.values()];
    const result = await this.runOperation("check-ignore", { paths: [...inRepo.keys()] });
    if (!result?.ok) return [...inRepo.values()];
    for (const ignored of (result.data?.ignoredPaths ?? "").split("\n")) inRepo.delete(ignored);
    return [...inRepo.values()];
  }
  async guardPathLimits() {
    const candidates = this.app.vault.getFiles().map((f) => f.path);
    const issues = await this.committableIssues(checkPathLimits(candidates));
    if (issues.length === 0) return true;
    return new Promise((resolve) => {
      let handled = false;
      const shown = issues.slice(0, 8);
      const lines = [
        `${issues.length === 1 ? "One path is" : `${issues.length} paths are`} too long for other machines: the commit would succeed here and every other clone would fail to check it out ("Filename too long").`,
        ...shown.map(
          (i) => `\u2022 ${i.path}` + (i.needsFolderRename ? ": a FOLDER name is the problem; rename it in Obsidian first" : "")
        ),
        ...issues.length > shown.length ? [`\u2026and ${issues.length - shown.length} more.`] : []
      ];
      const renamable = issues.filter((i) => !i.needsFolderRename);
      new ResultModal(this.app, "Filenames too long for other machines", lines, {
        isError: true,
        actions: [
          ...renamable.length > 0 ? [
            {
              label: `Shorten ${renamable.length === 1 ? "the name" : `${renamable.length} names`} automatically`,
              cta: true,
              onClick: () => {
                handled = true;
                void (async () => {
                  const taken = new Set(candidates);
                  let renamed = 0;
                  for (const i of renamable) {
                    const to = proposeRename(i.path, taken);
                    const f = this.app.vault.getAbstractFileByPath(i.path);
                    if (to === null || f === null) continue;
                    try {
                      await this.app.fileManager.renameFile(f, to);
                      taken.add(to);
                      renamed += 1;
                      this.log.add("info", "path-limits", `Renamed for other machines: ${i.path} \u2192 ${to}`);
                    } catch (e) {
                      this.log.add("error", "path-limits", `Could not rename ${i.path}: ${String(e)}`);
                    }
                  }
                  this.notify(`Native Git: shortened ${renamed} filename${renamed === 1 ? "" : "s"}.`);
                  resolve(renamed === issues.length);
                })();
              }
            }
          ] : [],
          {
            label: "Commit anyway",
            onClick: () => {
              handled = true;
              resolve(true);
            }
          }
        ],
        onDismiss: () => {
          if (!handled) resolve(false);
        }
      }).open();
    });
  }
  async cmdCommit() {
    if (!this.deviceSettings.allowCommit) return this.refuseSwitchedOff("commit", false);
    if (!await this.guardPathLimits()) return;
    const mergeMsg = this.lastStatus?.mergeInProgress ? this.lastStatus.mergeMsg : void 0;
    new CommitMessageModal(
      this.app,
      {
        title: mergeMsg ? "Commit merge" : "Commit changes",
        placeholder: "Commit message\u2026",
        submitLabel: "Commit",
        initial: mergeMsg,
        recents: mergeMsg ? [] : this.recentCommitMessages(),
        templates: mergeMsg ? [] : [...this.sharedPrefs.commitTemplates],
        showVariablesHelp: !mergeMsg
      },
      async (message) => {
        if (message === null) return;
        await this.performCommit(message, mergeMsg);
      }
    ).open();
  }
  /**
   * Save the raw template in recents and send the expanded text to Git. Keep
   * merge prefills out of recents.
   */
  async performCommit(message, mergeMsg) {
    if (!this.deviceSettings.allowCommit) return this.refuseSwitchedOff("commit", false);
    if (message !== mergeMsg) this.rememberCommitMessage(message);
    const result = await this.runAskingAboutSize(
      "commit",
      {
        protectedPaths: this.effectiveProtectedPaths(),
        message: renderCommitTemplate(message, this.sharedPrefs.commitDateFormat)
      },
      false
    );
    if (!result) return;
    if (!result.ok) return this.renderMutationError("Native Git: commit failed", result);
    this.absorbStatusData(result.data ?? {});
    const committed = result.data?.committed === "true";
    this.reportSuccess(
      "Native Git: commit",
      [
        committed ? `Committed ${result.data?.newHead?.slice(0, 8) ?? ""}.` : "Nothing to commit (no staged changes after safety filtering)."
      ],
      result.data?.commitOutput
    );
  }
  /**
   * Retry LARGE_COMMIT only after approval. Return null when the caller has
   * nothing left to report.
   */
  async runAskingAboutSize(action, args, silent) {
    const limits = this.deviceSettings;
    const first = await this.runOperation(action, { ...args, ...largeCommitArgs(limits, false) });
    if (!first || first.ok || first.error?.code !== "LARGE_COMMIT") {
      if (first?.ok) this.largeAutoNoticed = false;
      return first;
    }
    if (first.data?.branchInfo) this.absorbStatusData(first.data);
    const report = readLargeCommit(first.data);
    this.log.add("warn", action, `Not committed, over the size limit: ${largeCommitSummary(report)}.`);
    if (silent) {
      if (!this.largeAutoNoticed) {
        this.largeAutoNoticed = true;
        this.notify(
          `Native Git: the automatic sync did not commit (${largeCommitSummary(report)}). Press Commit or Sync to decide.`
        );
      }
      return null;
    }
    const goAhead = await new Promise((resolve) => {
      new ConfirmModal(
        this.app,
        {
          title: "This commit is large",
          body: largeCommitBody(report, limits),
          confirmLabel: "Commit anyway"
        },
        (confirmed) => resolve(confirmed)
      ).open();
    });
    if (!goAhead) return null;
    return this.runOperation(action, { ...args, ...largeCommitArgs(limits, true) });
  }
  async cmdPush() {
    if (!this.deviceSettings.allowPush) return this.refuseSwitchedOff("push", false);
    if (this.refuseWithoutRemote("push", false, () => void this.cmdPush())) return;
    const result = await this.runOperation("push", {
      protectedPaths: this.effectiveProtectedPaths()
    });
    if (!result) return;
    const explained = this.notePushOutcome(result, false);
    if (!result.ok) {
      if (explained) {
        this.absorbStatusData(result.data ?? {});
        return;
      }
      return this.renderMutationError("Native Git: push failed", result);
    }
    this.absorbStatusData(result.data ?? {});
    this.reportSuccess("Native Git: push", ["Push completed."], result.data?.pushOutput);
  }
  /**
   * One of the three automatic message slots, rendered for this moment.
   * Three slots rather than one: the old
   * fixed strings let the history say WHICH trigger committed, and the
   * first cut of the templates had collapsed that distinction.
   */
  renderedSlotMessage(slot) {
    const s = this.deviceSettings;
    const t = slot === "sync-on-close" ? s.syncOnCloseTemplate : slot === "auto-commit" ? s.autoCommitTemplate : s.syncTemplate;
    return renderCommitTemplate(t, this.sharedPrefs.commitDateFormat);
  }
  /** This device's recently typed commit messages, newest first. */
  recentCommitMessages() {
    try {
      const raw = JSON.parse(this.store.getValue(RECENT_COMMIT_MESSAGES_KEY) ?? "[]");
      return Array.isArray(raw) ? raw.filter((r) => typeof r === "string") : [];
    } catch {
      return [];
    }
  }
  rememberCommitMessage(msg) {
    const next = pushRecentMessage(
      this.recentCommitMessages(),
      msg,
      this.deviceSettings.recentCommitMessagesMax
    );
    this.store.setValue(RECENT_COMMIT_MESSAGES_KEY, JSON.stringify(next));
  }
  async cmdSync(message, silent = false) {
    const localOnly = silent && this.noRemote();
    if (!localOnly && this.refuseWithoutRemote("sync", false, () => void this.cmdSync(message))) return;
    if (!await this.guardPathLimits()) return;
    const mergeMsg = this.lastStatus?.mergeInProgress ? this.lastStatus.mergeMsg : void 0;
    const editsAtStart = this.editCount;
    const plan = planSync(this.allowedSteps(silent));
    if (plan.kind === "none") {
      this.log.add(
        "info",
        "sync",
        localOnly ? "Not run: this repository has no remote, and commit is switched off or held back on this device." : "Not run: pull, commit and push are all switched off on this device."
      );
      if (!silent) {
        new import_obsidian20.Notice("Native Git: pull, commit and push are all switched off on this device (Settings, Automatic actions).");
      }
      return;
    }
    if (plan.kind === "steps") {
      return this.runSyncSteps(plan.steps, message ?? mergeMsg ?? this.renderedSlotMessage("sync"), silent, editsAtStart, localOnly);
    }
    const result = await this.runAskingAboutSize(
      "sync",
      {
        protectedPaths: this.effectiveProtectedPaths(),
        message: message ?? mergeMsg ?? this.renderedSlotMessage("sync"),
        // An automatic sync never publishes a branch made on this device.
        ...silent ? { keepUnpublished: true } : {}
      },
      silent
    );
    if (!result) return;
    const explained = (result.ok ? result.data?.pushed === "true" : true) && this.notePushOutcome(result, silent);
    if (!result.ok && explained) {
      this.absorbStatusData(result.data ?? {});
      return;
    }
    if (!result.ok) {
      if ((result.data?.steps ?? "").includes("committed-before-merge")) {
        this.log.add(
          "info",
          "sync",
          "Local changes were committed before the merge; that commit is kept whatever happened next."
        );
      }
      return this.renderMutationError("Native Git: sync failed", result);
    }
    this.absorbStatusData(result.data ?? {});
    this.store.setValue(LAST_SYNC_KEY, (/* @__PURE__ */ new Date()).toLocaleString());
    this.editsSyncedUpTo = Math.max(this.editsSyncedUpTo, editsAtStart);
    const lines = [
      `Steps: ${(result.data?.steps ?? "").split(",").join(" \u2192 ")}`,
      `Committed: ${result.data?.committed ?? "false"} \xB7 Pushed: ${result.data?.pushed ?? "false"}`
    ];
    this.log.add(
      "info",
      "sync",
      result.data?.unpublished === "true" ? "Sync completed. This branch is not on the remote; an automatic sync does not publish it. Press Sync to publish." : "Sync completed successfully."
    );
    if (silent) this.notify("Native Git: sync completed.");
    else this.reportSuccess("Native Git: sync completed", lines, result.data?.pullOutput);
  }
  /**
   * Run permitted steps in sync order when the device cannot perform a full
   * sync.
   */
  async runSyncSteps(steps, message, silent, editsAtStart, noRemote = false) {
    const done = [];
    for (const step of steps) {
      const args = { protectedPaths: this.effectiveProtectedPaths() };
      if (step === "commit") args["message"] = message;
      if (step === "push" && silent) args["keepUnpublished"] = true;
      const result = step === "commit" ? await this.runAskingAboutSize("commit", args, silent) : await this.runOperation(step, args);
      if (!result) return;
      if (step === "push") this.notePushOutcome(result, silent);
      if (!result.ok) return this.renderMutationError(`Native Git: sync stopped at ${step}`, result);
      this.absorbStatusData(result.data ?? {});
      if (step === "pull") done.push("pulled");
      else if (step === "push") done.push(result.data?.unpublished === "true" ? "branch kept on this device" : "pushed");
      else done.push(result.data?.committed === "true" ? "committed" : "nothing to commit");
    }
    if (steps.includes("push")) {
      this.store.setValue(LAST_SYNC_KEY, (/* @__PURE__ */ new Date()).toLocaleString());
      this.editsSyncedUpTo = Math.max(this.editsSyncedUpTo, editsAtStart);
    }
    const skipped = ["pull", "commit", "push"].filter((s) => !steps.includes(s));
    const summary = noRemote ? `Done: ${done.join(", ")}. No remote, so nothing was pulled or pushed.` : `Done: ${done.join(", ")}. Switched off on this device: ${skipped.join(", ")}.`;
    this.log.add("info", "sync", `Partial sync. ${summary}`);
    if (silent) this.notify(`Native Git: ${done.join(", ")}.`);
    else this.reportSuccess("Native Git: partial sync", [summary]);
  }
  /**
   * Confirm removal of empty loose objects. Preserve nonempty corrupt files for
   * manual recovery.
   */
  /**
   * One implementation of "put this block back", for both surfaces that offer
   * it: the file-history panel's hunks and a diff opened from the commit
   * history. The steps are shared in `restoreBlockInFile`; what differs here is
   * only which vault this is and how the outcome is announced.
   */
  async restoreBlockFromCommit(path, hunk, commitish) {
    const outcome = await restoreBlockInFile(path, hunk, {
      readFile: (p) => this.readRepoTextFile(p),
      writeFile: (p, content) => this.writeRepoTextFile(p, content),
      stagePatch: (patch) => this.applyHunkPatch(patch, "index", false)
    });
    new import_obsidian20.Notice(describeRestore(outcome, commitish.replace(/\^+$/, "").slice(0, 8)));
    if (outcome.kind === "restored") void this.cmdStatus(true);
  }
  async cmdRepairObjects(skipConfirm = false) {
    const start = () => void this.runRepairJob();
    if (skipConfirm) {
      start();
      return;
    }
    new ConfirmModal(
      this.app,
      {
        title: "Repair the repository?",
        body: [
          "One repair walks every known problem in order: a leftover lock, the git identity and credential scopes, the sparse definition, a shortened history that lost the link between this branch and the remote's, then the object database, short steps, so a repair Android interrupts loses one step and not the whole run.",
          "Safe fixes happen by themselves and are narrated in the output panel; anything irreversible, expensive or needing Termux is asked about or listed at the end with its exact fix.",
          "Nothing that holds data is deleted. Objects that are damaged but not empty are reported instead, because they may still be recoverable.",
          "Your files, your commits and your remote are untouched by the repair itself; if a step needs anything more it asks before doing it."
        ],
        confirmLabel: "Repair"
      },
      async (confirmed) => {
        if (confirmed) start();
      }
    ).open();
  }
  /**
   * Run the shared checks once. Leave decisions that depend on the combined
   * findings to the caller.
   */
  async runRepairPreSteps() {
    const summary = [];
    const actions = [];
    const triage = await this.repairStep("repair-triage", {}, "repair 1/7: triage");
    if (triage === null) return null;
    if (!triage.ok) {
      const err = triage.error;
      if (looksLikeDubiousOwnership(`${err?.message ?? ""}
${err?.stderr ?? ""}`, err?.stdout)) {
        new ResultModal(
          this.app,
          "Repository blocked: ownership",
          [
            "git refuses this repository because its files belong to another uid, the normal state of Android shared storage, and every other repair step is blocked behind it.",
            "The one-line fix tells git to trust exactly this directory. Run it in Termux, then start the repair again."
          ],
          {
            isError: true,
            actions: [
              {
                label: "Copy the safe.directory fix\u2026",
                cta: true,
                keepOpen: true,
                onClick: () => this.cmdFixSafeDirectory()
              }
            ]
          }
        ).open();
        return null;
      }
      this.renderMutationError("Native Git: repair could not start", triage);
      return null;
    }
    const d = triage.data ?? {};
    const list = (v) => (v ?? "").split("\n").map((s) => s.trim()).filter((s) => s !== "");
    const nameScopes = list(d.userNameScopes);
    const emailScopes = list(d.userEmailScopes);
    const helperScopes = list(d.credHelperScopes);
    const sparsePatterns = list(d.sparseList);
    const procs = list(d.liveProcesses);
    const facts = {
      lock: {
        lockExists: d.lockExists === "true",
        lockAgeSeconds: d.lockAgeSeconds === void 0 || d.lockAgeSeconds === "" ? null : Number(d.lockAgeSeconds),
        liveGit: d.liveGit === "true",
        liveProcesses: procs
      },
      identity: {
        local: nameScopes.includes("local") && emailScopes.includes("local"),
        hasGlobalKey: nameScopes.includes("global") || emailScopes.includes("global"),
        any: nameScopes.length > 0 && emailScopes.length > 0
      },
      globalCredHelper: helperScopes.includes("global") || helperScopes.includes("system"),
      localCredHelper: helperScopes.includes("local"),
      sparse: {
        enabled: d.sparseEnabled === "true",
        cone: d.sparseCone === "true",
        hasBase: sparsePatterns.includes("/*"),
        hasEmptyingDefault: sparsePatterns.includes("!/*/"),
        // Anything the plugin's own model never writes: an include line other
        // than the `/*` base, or the exclude-everything `!/*`. Such a set is
        // somebody's hand-made definition and the repair must not touch it.
        foreign: sparsePatterns.some((p) => !p.startsWith("!") && p !== "/*" || p === "!/*")
      },
      // Absent from a runner older than this field: no step, as before.
      historyCut: d.historyCut === "true",
      rescueBranches: list(d.rescueBranches),
      previousGitDirs: list(d.previousGitDirs)
    };
    for (const item of planRepair(facts)) {
      if (item.step === "lock" && item.act === "remove-corpse") {
        const r = await this.repairStep(
          "repair-stale-lock",
          { skipKill: true },
          "repair 2/7: stale lock"
        );
        if (r === null || !r.ok) {
          if (r !== null) this.renderMutationError("Native Git: unlock failed", r);
          return null;
        }
        summary.push("Removed a leftover index.lock: nothing was holding it, nothing was stopped.");
        continue;
      }
      if (item.step === "lock" && item.act === "wait-running") {
        new ResultModal(
          this.app,
          "A git command seems to be running",
          [
            `The lock was written ${d.lockAgeSeconds ?? "?"} seconds ago and a live git process exists: that reads as a command still working. The repair stops here: waiting is the safe choice, and interrupting a write is how object files end up empty.`,
            `Running now:
${procs.join("\n")}`,
            "Run the repair again once it finishes."
          ],
          { isError: true }
        ).open();
        return null;
      }
      if (item.step === "lock" && item.act === "ask-kill") {
        summary.push(
          "A leftover index.lock is there and live processes exist; deleting it stops every Termux process first, so it stays behind its own button."
        );
        actions.push({
          label: "Delete the stale lock\u2026",
          keepOpen: true,
          onClick: () => this.confirmStaleLockKill(procs)
        });
        continue;
      }
      if (item.step === "identity" && item.act === "offer-set") {
        summary.push(
          facts.identity.any ? "This repository has no LOCAL git identity: commits fall back to the global one, silently, and again after every re-clone." : "git has NO identity to commit with: the next commit or sync will fail."
        );
        actions.push({
          label: "Set the git identity\u2026",
          keepOpen: true,
          onClick: () => this.cmdSetGitIdentity()
        });
        continue;
      }
      if (item.step === "identity" && item.act === "offer-drop-global") {
        summary.push(
          "A global git identity exists beside this repository's local one; any repository without a local identity commits under it."
        );
        actions.push({
          label: "Remove the global identity\u2026",
          keepOpen: true,
          onClick: () => this.cmdDropGlobalIdentity()
        });
        continue;
      }
      if (item.step === "cred-helper" && item.act === "offer-reset") {
        summary.push(
          "A global credential helper answers before this repository's own credential file."
        );
        actions.push({
          label: "Prefer this repository's credentials\u2026",
          keepOpen: true,
          onClick: () => this.cmdResetCredHelper()
        });
        continue;
      }
      if (item.step === "cred-helper" && item.act === "offer-drop-global") {
        summary.push(
          "This repository has a credential helper of its own, so the global one is only shadowing it: here and in every other repository on this device that has none."
        );
        actions.push({
          label: "Remove the global credential helper\u2026",
          keepOpen: true,
          onClick: () => this.cmdDropGlobalCredHelper()
        });
        continue;
      }
      if (item.step === "sparse" && item.act === "repair-definition") {
        const r = await this.repairStep(
          "repair-sparse-definition",
          {},
          "repair 3/7: sparse definition"
        );
        if (r === null || !r.ok) {
          if (r !== null) this.renderMutationError("Native Git: sparse repair failed", r);
          return null;
        }
        summary.push(
          "Repaired the sparse definition: the include-everything base is back and git's emptying default is gone. Re-add any exclusions through the reconcile window if it asks."
        );
        continue;
      }
      if (item.step === "sparse" && item.act === "cone-needs-decision") {
        summary.push(
          "This repository uses cone-mode sparse checkout; per-path protection needs pattern (non-cone) mode, and switching modes is a decision, not a repair. In Termux: git sparse-checkout init --no-cone (then re-add exclusions here)."
        );
        continue;
      }
      if (item.step === "sparse" && item.act === "foreign-needs-decision") {
        summary.push(
          "The sparse definition is hand-made (an include list, not this plugin's include-everything-then-exclude shape). The repair leaves it alone: rebuilding it would destroy patterns nothing else stores. If files are unexpectedly missing, review .git/info/sparse-checkout in Termux."
        );
        continue;
      }
      if (item.step === "history" && item.act === "deepen") {
        const r = await this.repairStep("repair-deepen", {}, "repair 3/7: shortened history");
        if (r === null) return null;
        const cutLine = "The shortened history had cut this branch off from the remote's: the cut hid the last commit the two share, so git saw two unrelated histories, pull refused to merge them and the ahead count was this device's whole history.";
        if (!r.ok) {
          const err = r.error;
          const credentials = needsTermuxCredentials(`${err?.message ?? ""}
${err?.stderr ?? ""}`, err?.stdout);
          summary.push(
            `${cutLine} Fetching the older commits failed, so it is not fixed yet: ${[
              err?.message ?? "",
              ...summarizeGitError(err?.stderr, err?.stdout, 2)
            ].filter((l) => l !== "").join(" ")}`
          );
          if (credentials && this.bridgeKind === "companion") {
            actions.push({
              label: "Enter the credentials in Termux\u2026",
              keepOpen: true,
              onClick: () => this.cmdEnterCredentials()
            });
          }
          continue;
        }
        const rd = r.data ?? {};
        const by = Number(rd.deepenedBy ?? "0");
        if (rd.historyCut === "false") {
          summary.push(
            `${cutLine} Fetched ${by} older commit${by === 1 ? "" : "s"} until the two met again; your files were not touched. The next sync pulls normally. The history on this device is now longer than its setting; once the pull is done, the setting can shorten it again.`
          );
        } else {
          summary.push(
            `${cutLine} ${by} older commits did not reach the shared commit, so this branch is further behind than the repair fetches on its own. Downloading the full history joins the two; it is one large download, asked about first.`
          );
          actions.push({
            label: "Download the full history\u2026",
            keepOpen: true,
            onClick: () => void this.cmdUnshallow()
          });
        }
        continue;
      }
      if (item.step === "leftovers" && item.act === "rescue-branches") {
        summary.push(
          `Repair backup branch${facts.rescueBranches.length === 1 ? "" : "es"} still there: ${facts.rescueBranches.join(", ")}: holding disk until deleted.`
        );
        actions.push({
          label: "Delete repair backup branch\u2026",
          keepOpen: true,
          onClick: () => this.cmdRescueCleanup()
        });
        continue;
      }
      if (item.step === "leftovers" && item.act === "previous-git") {
        const dirs = facts.previousGitDirs.filter((d2) => isPreviousRepoDir(d2));
        if (dirs.length === 0) continue;
        const known = (await this.listPreviousRepos()).filter((r) => dirs.includes(r.dir));
        if (known.length === 0) {
          const root = new RuntimePaths(this.app.vault.configDir).root;
          summary.push(
            `${dirs.join(", ")} is set aside in ${root}/, but the manifest that records its size and commit count is not there, so nothing here can say what is in it. Look at it in Termux and delete it there once you are sure nothing is lost: rm -rf "<vault>/${root}/${dirs[0]}"`
          );
          continue;
        }
        const total = known.reduce((n2, r) => n2 + r.sizeKb, 0);
        summary.push(
          `A previous repository is still set aside (${known.map((r) => r.dir).join(", ")}), holding ${formatSize(total)} until it is deleted.`
        );
        actions.push({
          label: `Delete the previous repository (${formatSize(total)})\u2026`,
          keepOpen: true,
          onClick: () => this.showPreviousRepoModal(known, "A previous repository is still set aside")
        });
        continue;
      }
    }
    return { summary, actions };
  }
  /** One repair step: request, log, absorb. Returns null when the job must stop. */
  async repairStep(action, args, stepLabel) {
    this.repairJobStep = stepLabel;
    this.store.setValue(REPAIR_JOB_KEY, JSON.stringify({ step: stepLabel, startedAt: Date.now() }));
    const result = await this.runOperation(action, args, true);
    if (result === null) return null;
    const d = result.data ?? {};
    this.log.add(
      result.ok ? "info" : "error",
      action,
      `${stepLabel} finished ok=${result.ok}.`,
      [
        d.removedCount !== void 0 ? `removed: ${d.removedCount}` : "",
        countLines(d.removedRefetched) > 0 ? `downloaded again: ${countLines(d.removedRefetched)}` : "",
        countLines(d.removedPending) > 0 ? `waiting for the network:
${(d.removedPending ?? "").trim()}` : "",
        d.commitGraphDropped === "true" ? "commit-graph cache: dropped (stale)" : "",
        (d.recoveredBy ?? "") !== "" ? `recovered by: ${d.recoveredBy}` : "",
        d.recoveredCount !== void 0 ? `recovered: ${d.recoveredCount}` : "",
        (d.fsckMissing ?? "").trim() !== "" ? `still missing:
${(d.fsckMissing ?? "").trim()}` : "still missing: nothing"
      ].filter((l) => l !== "").join("\n")
    );
    this.absorbStatusData(d);
    return result;
  }
  /** Retry the repair from the results window after fixing the reported issue. The current results already show the state covered by the initial confirmation. */
  repairRunAgainAction() {
    return { label: "Run the repair again", onClick: () => void this.cmdRepairObjects(true) };
  }
  /**
   * The repair as a queue of short requests, sequenced here and decided by
   * `decideRepair` (pure, tested against the log bundle that motivated it).
   * While the job runs every other request is refused, across the gaps between
   * steps too; a restart mid-job is offered a continue, never resumed silently.
   */
  async runRepairJob() {
    if (this.repairJobStep !== null) {
      new import_obsidian20.Notice("A repair is already running.");
      return;
    }
    try {
      let summary = [];
      let finalActions = [];
      if (this.lastRunnerVersion >= 16) {
        if (this.sharedPrefs.openOutputForLongOps) void this.openOutputPanel();
        const pre = await this.runRepairPreSteps();
        if (pre === null) return;
        summary = pre.summary;
        finalActions = pre.actions;
      }
      const scan = await this.repairStep("repair-scan", {}, "repair 4/7: object scan");
      if (scan === null || !scan.ok) {
        if (scan !== null) this.renderMutationError("Native Git: repair could not scan", scan);
        return;
      }
      const sd = scan.data ?? {};
      const removed = Number(sd.removedCount ?? "0");
      const ctx = {
        ahead: Number(sd.aheadCount ?? "0"),
        cacheTreeBroken: sd.cacheTreeBroken === "true",
        hasUpstream: sd.hasUpstream === "true",
        // From the status fields the scan carries, not from a setting: the
        // toggle mirrors `.git/shallow`, and this decides whether a failed
        // refetch is allowed to conclude anything about the remote.
        shallow: this.footprintState()?.shallow === true
      };
      const graphLine = sd.commitGraphDropped === "true" ? " Dropped a stale commit-graph cache; git rebuilds it once the history is whole." : "";
      const removedLine = (removed === 0 ? "No empty object files were found; nothing needed removing." : `Removed ${removed} empty object file${removed === 1 ? "" : "s"}.`) + repairRefetchLine(countLines(sd.removedRefetched), countLines(sd.removedPending)) + graphLine;
      let stage = "scan";
      let findings = {
        fsckMissing: (sd.fsckMissing ?? "").trim(),
        fsckRemaining: (sd.fsckRemaining ?? "").trim()
      };
      let recoveredBy = "";
      for (; ; ) {
        const decision = decideRepair(stage, findings, ctx);
        if (decision.kind === "fetch-missing") {
          const fetch = await this.repairStep(
            "repair-fetch-missing",
            { oids: decision.oids },
            "repair 5/7: fetch missing objects"
          );
          if (fetch === null || !fetch.ok) {
            if (fetch !== null) this.renderMutationError("Native Git: repair could not fetch", fetch);
            return;
          }
          const fd = fetch.data ?? {};
          findings = {
            fsckMissing: (fd.fsckMissing ?? "").trim(),
            fsckRemaining: (fd.fsckRemaining ?? "").trim()
          };
          recoveredBy = (fd.recoveredBy ?? "").trim();
          stage = "fetch-missing";
          continue;
        }
        if (decision.kind === "ask-refetch") {
          const proceed = await this.confirmRefetch(summarizeFsckMissing(findings.fsckMissing));
          if (!proceed) {
            new ResultModal(
              this.app,
              "Repository still incomplete",
              [
                ...summary.length > 0 ? [...summary, ""] : [],
                removedLine,
                (recoveredBy === "" ? "The targeted fetch recovered nothing: this remote does not hand out single objects." : "The targeted fetch did not bring everything back.") + " The remaining step downloads the whole history again; run the repair again when you are ready for that.",
                summarizeFsckMissing(findings.fsckMissing)
              ],
              {
                isError: true,
                stderr: findings.fsckRemaining,
                actions: [...finalActions, this.repairRunAgainAction()]
              }
            ).open();
            return;
          }
          const re = await this.repairStep("repair-refetch", {}, "repair 6/7: refetch history");
          if (re === null || !re.ok) {
            if (re !== null) this.renderMutationError("Native Git: repair could not refetch", re);
            return;
          }
          const rd = re.data ?? {};
          findings = {
            fsckMissing: (rd.fsckMissing ?? "").trim(),
            fsckRemaining: (rd.fsckRemaining ?? "").trim()
          };
          recoveredBy = (rd.recoveredBy ?? "").trim() || recoveredBy;
          stage = "refetch";
          continue;
        }
        const howLine = recoveredBy === "targeted" ? "Asked the remote for the missing objects themselves, so nothing else was downloaded." : recoveredBy === "recovery copy" ? "This git has no --refetch, so the history was downloaded into a temporary copy and the missing objects taken from it." : recoveredBy === "refetch" ? "Refetched the whole history from the remote, so anything it still has is back." : "";
        const lines = [
          ...summary.length > 0 ? [...summary, ""] : [],
          removedLine,
          ...howLine !== "" ? [howLine] : []
        ];
        if (decision.kind === "clean") {
          lines.push("", "The object store is complete: git can read everything it references.");
          const fp7 = this.footprintState();
          const v14 = this.lastRunnerVersion >= 14 || this.lastRunnerVersion === 0;
          let stats = parseCountObjects(sd.countObjects ?? "");
          let blobKb = 0;
          if (fp7?.partial === true && v14) {
            const meas = await this.repairStep("maintenance-scan", {}, "repair 7/7: footprint check");
            if (meas !== null && meas.ok) {
              const d7 = meas.data ?? {};
              stats = parseCountObjects(d7.countObjects ?? "");
              blobKb = Number(d7.blobDiskKb ?? "0");
            }
          }
          const offer = decideStorageOffer({ stats, blobKb, partial: fp7?.partial === true });
          if (offer !== null) {
            const exact = offer.reclaimKb === blobKb && blobKb > 0;
            lines.push(
              "",
              `The object store is ${formatSize(totalKb(stats))} and ${exact ? "holds" : "carries"} ${formatSize(offer.reclaimKb)} of ${offer.reason}${recoveredBy === "refetch" || recoveredBy === "recovery copy" ? ": a refetch downloads the whole history again and leaves the previous copy behind" : ""}.${exact ? " The cleanup takes it back." : " How much the cleanup actually frees is measured while it runs; this is the upper bound."}`
            );
            finalActions = [
              ...finalActions,
              {
                label: `Free up to ${formatSize(offer.reclaimKb)}\u2026`,
                // Through the confirmation, like the command: the numbers,
                // the rescue branches, and the warning a shortened history
                // gets. The label's ellipsis promises it.
                onClick: () => this.confirmMaintenance(stats, sd.rescueBranches ?? "")
              }
            ];
          }
          new ResultModal(this.app, "Repository repaired", lines, {
            stdout: sd.removedObjects,
            actions: finalActions.length > 0 ? finalActions : void 0
          }).open();
          return;
        }
        if (decision.kind === "damaged") {
          lines.push(
            "",
            "Nothing is missing any more. What git still reports is damaged content in objects that are NOT empty, and those are left alone on purpose: they may hold recoverable data, and recovering them means working in Termux, `git cat-file`, or restoring that object from another clone.",
            findings.fsckRemaining
          );
          new ResultModal(this.app, "Damaged objects left alone", lines, {
            stderr: findings.fsckRemaining,
            isError: true,
            actions: [...finalActions, this.repairRunAgainAction()]
          }).open();
          return;
        }
        if (decision.kind === "offer-reset") {
          lines.push(
            "",
            `The remote does not have these objects, and this branch carries local-only state (${ctx.ahead > 0 ? `${ctx.ahead} unpushed commit${ctx.ahead === 1 ? "" : "s"}` : "a damaged index"}), so the damage is inside what was never pushed. Downloading cannot fix it and cloning again would throw the local commits away.`,
            "Rebuilding the branch on the remote state keeps every file on disk exactly as it is: the content of the local commits becomes ordinary uncommitted changes, the next sync commits it once, and a backup branch keeps the old history reachable.",
            summarizeFsckMissing(findings.fsckMissing)
          );
          new ResultModal(this.app, "Repository still incomplete", lines, {
            stderr: findings.fsckRemaining,
            isError: true,
            actions: [
              {
                label: "Rebuild on the remote state",
                cta: true,
                onClick: () => void this.cmdRepairResetUpstream(ctx.ahead)
              },
              ...finalActions,
              this.repairRunAgainAction()
            ]
          }).open();
          return;
        }
        if (decision.kind === "missing-shallow") {
          const depth = this.deviceSettings.shallowDepth;
          lines.push(
            "",
            "Nothing you do needs these objects. Commit, push, pull, sync, the diffs and the history inside the window all walk refs and the index, and they are all working: the check that names these walks further than any operation does, which on a shortened history means it can reach objects this device was never meant to hold.",
            "Why the refetch changed nothing: it asks the remote for the depth this repository is set to, so older objects were never requested. That says nothing about whether the remote still has them.",
            `The bounded fix is to re-request the newest ${depth} commits: one download of the window you already keep, which also rewrites the shallow boundary. Anything missing inside the window comes back; anything older stays absent, which is what the setting is for.`,
            "Leaving it exactly as it is remains a legitimate answer while everything works.",
            summarizeFsckMissing(findings.fsckMissing)
          );
          new ResultModal(this.app, "History here is shortened", lines, {
            stderr: findings.fsckRemaining,
            actions: [
              {
                label: `Re-request the newest ${depth} commits\u2026`,
                cta: true,
                onClick: () => void this.cmdShallowRefresh()
              },
              {
                label: "Download the full history instead\u2026",
                onClick: () => void this.cmdUnshallow()
              },
              ...finalActions,
              this.repairRunAgainAction()
            ]
          }).open();
          return;
        }
        lines.push(
          "",
          "The remote does not have these objects either, so nothing can bring them back: the history that referenced them is gone on both sides. Cloning the vault again is the way out: your notes on disk are not affected by it.",
          summarizeFsckMissing(findings.fsckMissing)
        );
        new ResultModal(this.app, "Repository still incomplete", lines, {
          stderr: findings.fsckRemaining,
          isError: true,
          actions: [...finalActions, this.repairRunAgainAction()]
        }).open();
        return;
      }
    } finally {
      this.repairJobStep = null;
      this.store.removeValue(REPAIR_JOB_KEY);
    }
  }
  offerRescueCleanup(raw) {
    const refs = raw.split("\n").filter((r) => /^ngb-rescue-/.test(r.trim()));
    this.lastRescueBranches = refs;
    if (refs.length === 0) return;
    const today = (/* @__PURE__ */ new Date()).toDateString();
    if (this.store.getValue("rescue-reminded") === today) return;
    this.store.setValue("rescue-reminded", today);
    this.showRescueCleanup(refs);
  }
  /** The palette command bypasses the daily reminder limit. */
  cmdRescueCleanup() {
    if (this.lastRescueBranches.length === 0) {
      new import_obsidian20.Notice("No ngb-rescue backup branch is known. Run Status once if one should be here.");
      return;
    }
    this.showRescueCleanup(this.lastRescueBranches);
  }
  showRescueCleanup(refs) {
    new ResultModal(
      this.app,
      "A repair backup branch is still here",
      [
        `${refs.length === 1 ? `The branch '${refs[0]}' keeps` : `${refs.length} ngb-rescue branches keep`} the history a rebuild abandoned. Once you have checked nothing is lost, delete ${refs.length === 1 ? "it" : "them"}: until then the repair check keeps naming the old objects.`
      ],
      {
        actions: refs.slice(0, 3).map((r) => ({
          label: `Delete ${r}`,
          onClick: () => void this.cmdDropRescueBackup(r)
        }))
      }
    ).open();
  }
  async cmdDropRescueBackup(ref) {
    new ConfirmModal(
      this.app,
      {
        title: "Delete the backup branch?",
        body: [
          `'${ref}' points at the history that was abandoned by the rebuild. Deleting it makes those commits unreachable: check first that everything you need is in your files or already synced.`,
          "Your files and the rebuilt branch are not touched by this."
        ],
        confirmLabel: "Delete",
        danger: true
      },
      async (confirmed) => {
        if (!confirmed) return;
        const result = await this.runOperation("repair-drop-backup", { ref });
        if (!result) return;
        this.absorbStatusData(result.data ?? {});
        if (!result.ok) {
          this.renderMutationError("Native Git: could not delete the backup branch", result);
          return;
        }
        this.log.add("info", "repair-drop-backup", `Deleted backup branch ${ref}.`);
        this.notify(`Backup branch ${ref} deleted.`);
      }
    ).open();
  }
  /** The full-history download always asks first: gigabytes on a phone. */
  confirmRefetch(missing) {
    return new Promise((resolve) => {
      new ConfirmModal(
        this.app,
        {
          title: "Download the whole history?",
          body: [
            "The targeted fetch did not bring these objects back, so the remaining route downloads the repository's entire history again. On a large vault that is the full size of the repository, over this device's current connection.",
            "Nothing local is overwritten by it: the download only ADDS objects.",
            missing
          ],
          confirmLabel: "Download"
        },
        async (confirmed) => resolve(confirmed)
      ).open();
    });
  }
  /**
   * The exit for damage inside local-only history: rebuild the branch on the
   * remote state. Files on disk are untouched; staged state and the local
   * commit HISTORY collapse into ordinary uncommitted changes, which is why
   * this confirms first and names the backup branch after.
   */
  async cmdRepairResetUpstream(ahead) {
    new ConfirmModal(
      this.app,
      {
        title: "Rebuild on the remote state?",
        body: [
          `This moves the branch to what the remote has and rebuilds the index from it. Every file on disk stays exactly as it is, nothing is deleted or reverted, and everything the ${ahead > 0 ? `${ahead} local commit${ahead === 1 ? "" : "s"}` : "local history"} contained shows up as uncommitted changes, for the next sync to commit once.`,
          "The old history stays reachable under a backup branch, so nothing becomes unrecoverable. The local commit messages are what is lost: the separate commits become one.",
          "Anything currently staged is unstaged by the rebuild."
        ],
        confirmLabel: "Rebuild",
        danger: true
      },
      async (confirmed) => {
        if (!confirmed) return;
        const result = await this.runOperation("repair-reset-upstream");
        if (!result) return;
        this.absorbStatusData(result.data ?? {});
        if (!result.ok) {
          this.renderMutationError("Native Git: could not rebuild on the remote state", result);
          return;
        }
        const d = result.data ?? {};
        const backup = (d.backupRef ?? "").trim();
        this.log.add(
          "info",
          "repair-reset-upstream",
          `Branch rebuilt on the remote state; backup branch ${backup || "?"}.`
        );
        new ResultModal(
          this.app,
          "Branch rebuilt on the remote state",
          [
            "Your files are untouched; what the local commits contained is now uncommitted changes. Run Sync to commit and push it as one commit.",
            `The old history is kept under the branch '${backup}'. Once you have checked nothing is lost, delete it with the button below: the repair check keeps naming its objects until it is gone.`
          ],
          {
            actions: backup !== "" ? [
              {
                label: "Delete the backup branch",
                onClick: () => void this.cmdDropRescueBackup(backup)
              }
            ] : void 0
          }
        ).open();
      }
    ).open();
  }
  async cmdAbortMerge() {
    new ConfirmModal(
      this.app,
      {
        title: "Abort merge?",
        body: [
          "This runs 'git merge --abort' and returns the repository to its state before the pull.",
          "Conflict resolutions you already made in the affected files will be discarded."
        ],
        confirmLabel: "Abort merge",
        danger: true
      },
      async (confirmed) => {
        if (!confirmed) return;
        const result = await this.runOperation("abort-merge");
        if (!result) return;
        if (!result.ok) return this.reportAbortMergeFailure(result);
        this.absorbStatusData(result.data ?? {});
        this.notify("Merge aborted; repository restored.");
      }
    ).open();
  }
  /**
   * Aborting a merge also restores files. Leave destructive recovery to the user
   * if Git cannot restore them safely.
   */
  reportAbortMergeFailure(result) {
    const plan = abortMergeFailure(result);
    if (!plan.offerReapply) {
      return this.renderMutationError("Native Git: abort merge failed", result);
    }
    this.statusBar?.set("error");
    new ResultModal(this.app, "Native Git: abort merge failed", plan.lines, {
      stdout: result.error?.stdout,
      stderr: result.error?.stderr,
      isError: true,
      actions: [
        { label: "Reapply sparse rules", cta: true, onClick: () => void this.cmdReapplySparse() }
      ]
    }).open();
  }
  /**
   * The two exits from an unfinished rebase. Nothing in this plugin starts a
   * rebase; one can only be here because it was started in Termux. Before the
   * panel banner existed, that state was invisible and inescapable from inside
   * Obsidian, exactly like the unfinished merge it sits next to.
   */
  async cmdAbortRebase() {
    new ConfirmModal(
      this.app,
      {
        title: "Abort rebase?",
        body: [
          "This runs 'git rebase --abort' and returns the branch to where it was before the rebase started.",
          "Conflict resolutions you already made during the rebase will be discarded."
        ],
        confirmLabel: "Abort rebase",
        danger: true
      },
      async (confirmed) => {
        if (!confirmed) return;
        const result = await this.runOperation("abort-rebase");
        if (!result) return;
        if (!result.ok) return this.renderMutationError("Native Git: abort rebase failed", result);
        this.absorbStatusData(result.data ?? {});
        this.notify("Rebase aborted; branch restored.");
      }
    ).open();
  }
  async cmdContinueRebase() {
    const result = await this.runOperation("continue-rebase");
    if (!result) return;
    if (!result.ok) return this.renderMutationError("Native Git: continue rebase failed", result);
    this.absorbStatusData(result.data ?? {});
    this.notify("Rebase continued.");
  }
  // ---------------------------------------------------- phase 4: history/diff
  /** The active note as GIT names it, or null with the reason already shown. */
  activeFilePath() {
    const f = this.app.workspace.getActiveFile();
    if (!f) {
      new import_obsidian20.Notice("No active file.");
      return null;
    }
    const inRepo = this.repoPathOf(f.path);
    if (inRepo === null) {
      new import_obsidian20.Notice(`${f.path} is in the vault but outside the repository, so git knows nothing about it.`);
      return null;
    }
    return inRepo;
  }
  /**
   * History / view-at-commit / restore for the active file. All three commands
   * open the same PANEL the context menu and the status panel open: one file
   * history surface, with the diff, the whole-file restore, the per-block
   * restore and the display preferences that every other diff has. The modal
   * this used to open rendered its own, plainer diff and was the last place in
   * the plugin where the same question got a different-looking answer.
   */
  cmdFileHistory() {
    const path = this.activeFilePath();
    if (path === null) return;
    void this.openFileHistoryPanel(path);
  }
  /**
   * `date` is optional because the diff pane reaches this with a commit-ish and
   * nothing else: it offers the file itself when there is no diff to show, and
   * at that point it has a `HEAD`, a hash or a `hash^`, not a log entry.
   */
  /** The file's text at a commit for the file-at-commit pane; null = binary. */
  async loadFileAtCommit(path, hash) {
    const result = await this.runOperation("show-file-at-commit", { path, commit: hash });
    if (!result) return null;
    if (!result.ok) {
      this.renderMutationError("Native Git: show file failed", result);
      return null;
    }
    return bytesToTextIfNotBinary(decodeBase64ToBytes(result.data?.contentBase64 ?? ""));
  }
  /** Open the file at the selected commit or reuse its existing pane. */
  async showFileAtCommit(path, hash, date) {
    const existing = this.app.workspace.getLeavesOfType(NGB_FILE_AT_COMMIT_VIEW);
    const leaf = existing.length > 0 ? existing[0] : this.app.workspace.getLeaf("tab");
    await leaf.setViewState({
      type: NGB_FILE_AT_COMMIT_VIEW,
      active: true,
      state: { path, hash, date: date ?? "" }
    });
    await this.app.workspace.revealLeaf(leaf);
  }
  async cmdDiffCurrentFile() {
    const path = this.activeFilePath();
    if (path === null) return;
    await this.openDiffPane({ path, from: "HEAD", to: "WORKTREE", label: "HEAD \u2192 working tree" });
  }
  confirmRestore(currentPath, e) {
    const renamed = e.pathAtCommit !== currentPath;
    new ConfirmModal(
      this.app,
      {
        title: "Restore file version?",
        body: [
          `File: ${e.pathAtCommit}`,
          `Version: ${e.hash.slice(0, 8)} (${e.date.slice(0, 16).replace("T", " ")}): ${e.subject}`,
          renamed ? `Note: the file had a different name at that commit. The historical content will be written into the CURRENT file (${currentPath}); nothing is created at the old path.` : "The current working-tree content of this file will be overwritten. The version stays in Git history, but uncommitted edits to this file are lost."
        ],
        confirmLabel: "Restore this version",
        danger: true
      },
      async (confirmed) => {
        if (!confirmed) return;
        if (renamed) {
          const result2 = await this.runOperation("show-file-at-commit", {
            path: e.pathAtCommit,
            commit: e.hash
          });
          if (!result2) return;
          if (!result2.ok) return this.renderMutationError("Native Git: restore failed", result2);
          const bytes = decodeBase64ToBytes(result2.data?.contentBase64 ?? "");
          await this.writeRepoBinary(
            currentPath,
            bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength)
          );
          this.log.add("info", "restore-file", `Restored ${currentPath} from ${e.hash} (historical name ${e.pathAtCommit}).`);
          this.notify("File content restored from the selected version.");
          return;
        }
        const result = await this.runOperation("restore-file", {
          path: currentPath,
          commit: e.hash,
          protectedPaths: this.effectiveProtectedPaths()
        });
        if (!result) return;
        if (!result.ok) return this.renderMutationError("Native Git: restore failed", result);
        this.absorbStatusData(result.data ?? {});
        this.notify(`Restored ${currentPath} from ${e.hash.slice(0, 8)}.`);
      }
    ).open();
  }
  // ------------------------------------------------- status panel & selfcheck
  async openStatusPanel(reveal = true) {
    const existing = this.app.workspace.getLeavesOfType(NGB_STATUS_VIEW);
    if (existing.length > 0) {
      if (reveal) await this.app.workspace.revealLeaf(existing[0]);
      this.pushStatusToView();
      return;
    }
    const leaf = this.app.workspace.getRightLeaf(false);
    if (!leaf) return;
    await leaf.setViewState({ type: NGB_STATUS_VIEW, active: reveal });
    if (reveal) await this.app.workspace.revealLeaf(leaf);
    this.pushStatusToView();
  }
  // ------------------------------------------------- repository history & diff panes
  /** Open (or reveal and refresh) the repository-wide history panel. */
  async openHistoryPanel() {
    const existing = this.app.workspace.getLeavesOfType(NGB_HISTORY_VIEW);
    if (existing.length > 0) {
      await this.app.workspace.revealLeaf(existing[0]);
      const view = existing[0].view;
      if (view instanceof HistoryView) await view.refresh();
      return;
    }
    const leaf = this.app.workspace.getRightLeaf(false);
    if (!leaf) return;
    await leaf.setViewState({ type: NGB_HISTORY_VIEW, active: true });
    await this.app.workspace.revealLeaf(leaf);
  }
  /** Open (or retarget) the history panel of ONE file. */
  async openFileHistoryPanel(path) {
    const existing = this.app.workspace.getLeavesOfType(NGB_FILE_HISTORY_VIEW);
    const leaf = existing.length > 0 ? existing[0] : this.app.workspace.getLeaf("tab");
    await leaf.setViewState({ type: NGB_FILE_HISTORY_VIEW, active: true, state: { path } });
    await this.app.workspace.revealLeaf(leaf);
  }
  async loadFileLogPage(path, skip, limit) {
    const result = await this.runOperation("file-log", { path, skip, limit });
    if (!result) return null;
    if (!result.ok) {
      this.renderMutationError("Native Git: history failed", result);
      return null;
    }
    return parseFileLog(result.data?.log ?? "", path);
  }
  /**
   * The graph and the two scope switches need parents, ref names and a wider
   * set of branches, so any of them asks for the extended log. With all three
   * off the request is the one it always was.
   */
  async loadRepoLogPage(skip, limit) {
    const p = this.sharedPrefs;
    const extended = p.historyGraph || p.historyAllBranches || p.historyRemotes;
    const result = await this.runOperation(
      "repo-log",
      extended ? { skip, limit, extended: true, scope: p.historyAllBranches ? "all" : "current", remotes: p.historyRemotes } : { skip, limit }
    );
    if (!result) return null;
    if (!result.ok) {
      this.renderMutationError("Native Git: history failed", result);
      return null;
    }
    if (skip === 0) {
      const mergeHead = (result.data?.mergeHead ?? "").trim();
      const head = (result.data?.head ?? "").trim();
      const counted = Number.parseInt(result.data?.mergeConflicts ?? "", 10);
      this.historyMerge = mergeHead !== "" && head !== "" ? { head, mergeHead, conflicts: Number.isFinite(counted) ? counted : null } : null;
    }
    return parseRepoLog(result.data?.log ?? "", result.data?.extended === "1");
  }
  refreshHistoryViews() {
    for (const leaf of this.app.workspace.getLeavesOfType(NGB_HISTORY_VIEW)) {
      if (leaf.view instanceof HistoryView) void leaf.view.refresh();
    }
  }
  // ---------------------------------------------------------------- branches
  /** The branches window: switch, create, delete. All of it local. */
  cmdBranches() {
    new BranchesModal(this.app, {
      load: async () => {
        const result = await this.runOperation("branch-list", {});
        if (!result) return null;
        if (!result.ok) {
          this.renderMutationError("Native Git: could not read the branches", result);
          return null;
        }
        return parseBranchList(result.data?.branchList ?? "");
      },
      create: (name) => this.branchChange("branch-create", { name, switch: true }, `Created '${name}' and switched to it.`),
      switchTo: (name, track) => this.branchChange("branch-switch", track ? { name, track } : { name }, `Switched to '${name}'.`),
      remove: (name) => this.branchDelete(name),
      merge: (name, track) => this.branchMerge(name, track),
      publish: async () => {
        await this.cmdPush();
        const result = await this.runOperation("branch-list", {});
        return result?.ok ? parseBranchList(result.data?.branchList ?? "") : null;
      }
    }).open();
  }
  /** One branch change: run it, take in the status that came back, reload the history. */
  /**
   * Merging asks first: it adds commits to the current branch, and a conflict
   * leaves a merge open that the user then has to finish or abort.
   */
  async branchMerge(name, track) {
    const yes = await new Promise((resolve) => {
      new ConfirmModal(
        this.app,
        {
          title: "Merge this branch?",
          body: [
            `The commits of '${track ?? name}' are added to the branch you are on, on this device. Nothing is pushed.`,
            "If both branches changed the same lines, the merge stops and you resolve the conflicts before it is finished."
          ],
          confirmLabel: "Merge",
          icon: "git-merge"
        },
        resolve
      ).open();
    });
    if (!yes) return null;
    return this.branchChange(
      "branch-merge",
      { name, protectedPaths: this.effectiveProtectedPaths(), ...track ? { track } : {} },
      `Merged '${track ?? name}' into the current branch.`,
      "Native Git: the merge stopped"
    );
  }
  async branchChange(action, args, done, failTitle = "Native Git: the branch change failed") {
    const result = await this.runOperation(action, args);
    if (!result) return null;
    this.absorbStatusData(result.data ?? {});
    if (!result.ok) {
      this.renderMutationError(failTitle, result);
      if (action === "branch-merge") {
        for (const leaf of this.app.workspace.getLeavesOfType(NGB_HISTORY_VIEW)) {
          if (leaf.view instanceof HistoryView) void leaf.view.refresh();
        }
      }
      return null;
    }
    this.log.add("info", action, done);
    this.notify(`Native Git: ${done}`);
    for (const leaf of this.app.workspace.getLeavesOfType(NGB_HISTORY_VIEW)) {
      if (leaf.view instanceof HistoryView) void leaf.view.refresh();
    }
    return parseBranchList(result.data?.branchList ?? "");
  }
  /**
   * Deleting asks first, and asks a second time when git says the branch has
   * commits that are on no other branch: that is the one case where the
   * commits themselves go.
   */
  branchDelete(name) {
    const ask = (title, body, label2) => new Promise((resolve) => {
      new ConfirmModal(this.app, { title, body, confirmLabel: label2, icon: "trash-2", danger: true }, resolve).open();
    });
    return (async () => {
      const yes = await ask(
        "Delete this branch?",
        [
          `The branch '${name}' is deleted on this device.`,
          "The remote keeps its copy, if it has one. Your files do not change."
        ],
        "Delete the branch"
      );
      if (!yes) return null;
      const result = await this.runOperation("branch-delete", { name });
      if (!result) return null;
      if (!result.ok && result.error?.code === "BRANCH_NOT_MERGED") {
        const force = await ask(
          "This branch has commits of its own",
          [
            `'${name}' has commits that are on no other branch. Deleting it loses them.`,
            "Merge the branch or push it first if you may need them."
          ],
          "Delete it and lose them"
        );
        if (!force) return null;
        return this.branchChange("branch-delete", { name, force: true }, `Deleted '${name}'.`);
      }
      this.absorbStatusData(result.data ?? {});
      if (!result.ok) {
        this.renderMutationError("Native Git: the branch change failed", result);
        return null;
      }
      this.log.add("info", "branch-delete", `Deleted '${name}'.`);
      this.notify(`Native Git: Deleted '${name}'.`);
      for (const leaf of this.app.workspace.getLeavesOfType(NGB_HISTORY_VIEW)) {
        if (leaf.view instanceof HistoryView) void leaf.view.refresh();
      }
      return parseBranchList(result.data?.branchList ?? "");
    })();
  }
  /** A history switch changes what the log holds, so the panel reloads. */
  async setHistoryPref(patch) {
    await this.setSharedPref(patch);
    for (const leaf of this.app.workspace.getLeavesOfType(NGB_HISTORY_VIEW)) {
      if (leaf.view instanceof HistoryView) void leaf.view.refresh();
    }
  }
  /** The diff a commit introduced for one file, in an Obsidian pane. */
  async openCommitDiff(file, entry2) {
    const short = entry2.hash.slice(0, 8);
    await this.openDiffPane({
      path: file.path,
      from: `${entry2.hash}^`,
      to: entry2.hash,
      label: `${short}^ \u2192 ${short}`
    });
  }
  /**
   * A path can have both staged and unstaged changes. Choose the diff from the
   * row's group.
   */
  async openStatusDiff(path, group) {
    if (group === "staged") {
      await this.openDiffPane({ path, from: "HEAD", to: "INDEX", label: "HEAD \u2192 staged" });
      return;
    }
    await this.openDiffPane({ path, from: "INDEX", to: "WORKTREE", label: "staged \u2192 working tree" });
  }
  async openDiffPane(state) {
    const existing = this.app.workspace.getLeavesOfType(NGB_DIFF_VIEW);
    const leaf = existing.length > 0 ? existing[0] : this.app.workspace.getLeaf("tab");
    await leaf.setViewState({
      type: NGB_DIFF_VIEW,
      active: true,
      state
    });
    await this.app.workspace.revealLeaf(leaf);
  }
  // --------------------------------------------- the adapter boundary
  /*
   * Convert paths at the vault boundary. Only the runner can address repository
   * files outside the vault.
   */
  /** Obsidian's name for a repository path, or null when it is outside the vault. */
  vaultPathOf(repoPath) {
    return toVault(this.rootOffset, repoPath);
  }
  /** git's name for a vault path, or null when it is outside the repository. */
  repoPathOf(vaultPath) {
    return toRepo(this.rootOffset, vaultPath);
  }
  /** One sentence for every "Obsidian cannot reach this file" ending. */
  outsideVaultMessage(repoPath) {
    return `${repoPath} is in the repository but outside this vault, so Obsidian cannot open or write it. Use Termux for that file; everything the panel shows about it still works.`;
  }
  /** Repository file as text, or null when it is binary, missing or out of reach. */
  async readRepoTextFile(repoPath) {
    const p = this.vaultPathOf(repoPath);
    return p === null ? null : this.readVaultTextFile(p);
  }
  /** Vault file as text, or null when it looks binary (NUL byte probe). */
  async readVaultTextFile(path) {
    try {
      const buf = await this.app.vault.adapter.readBinary(path);
      return bytesToTextIfNotBinary(new Uint8Array(buf));
    } catch {
      return null;
    }
  }
  /**
   * Write a repository file through Obsidian. Throws rather than returning a
   * flag: every caller already sits inside a try that reports the failure to
   * the user, and a silent no-op here is a "restored" notice over a file that
   * was never touched.
   */
  async writeRepoTextFile(repoPath, text) {
    const p = this.vaultPathOf(repoPath);
    if (p === null) throw new Error(this.outsideVaultMessage(repoPath));
    await this.app.vault.adapter.write(p, text);
  }
  async writeRepoBinary(repoPath, data) {
    const p = this.vaultPathOf(repoPath);
    if (p === null) throw new Error(this.outsideVaultMessage(repoPath));
    await this.app.vault.adapter.writeBinary(p, data);
  }
  /**
   * Exclude .trash relative to the vault before moving a file there, or git add
   * -A can stage it again.
   */
  async trashRepoPath(repoPath) {
    const p = this.vaultPathOf(repoPath);
    if (p === null) throw new Error(this.outsideVaultMessage(repoPath));
    await this.app.vault.adapter.trashLocal(p);
  }
  /** Open a repository file in Obsidian, or say why it cannot be opened. */
  openRepoFile(repoPath) {
    const p = this.vaultPathOf(repoPath);
    if (p === null) {
      new import_obsidian20.Notice(this.outsideVaultMessage(repoPath));
      return;
    }
    this.openVaultFile(p);
  }
  /** Exclude Obsidian's trash locally so staging cannot include deleted notes or files moved out of protected paths. Keep the exclusion editable in the ignore list. */
  async ensureTrashExcluded() {
    const pattern = trashExcludePattern(this.rootOffset);
    if (pattern === null || this.trashExcludeChecked) return;
    if (this.hasExcludeLine(pattern)) {
      this.trashExcludeChecked = true;
      return;
    }
    const result = await this.runOperation("exclude-add", { path: pattern });
    if (!result?.ok) return;
    this.trashExcludeChecked = true;
    this.absorbExcludeList(result.data?.excludeList);
    this.log.add(
      "info",
      "exclude-add",
      `${pattern} excluded from git on this device: Obsidian's trash is staged by 'git add -A' otherwise, including files moved out of a sparse-protected path.`
    );
  }
  /**
   * Tap on a conflicted file: text files get the per-block resolution pane;
   * anything else gets the Git context menu (keep ours / keep theirs / open
   * in the default app) anchored where the user tapped.
   */
  async openConflict(path, pos) {
    const text = await this.readVaultTextFile(path);
    if (text !== null) {
      const existing = this.app.workspace.getLeavesOfType(NGB_CONFLICT_VIEW);
      const leaf = existing.length > 0 ? existing[0] : this.app.workspace.getLeaf("tab");
      await leaf.setViewState({ type: NGB_CONFLICT_VIEW, active: true, state: { path } });
      await this.app.workspace.revealLeaf(leaf);
      return;
    }
    const menu = new import_obsidian20.Menu();
    this.buildGitMenu(menu, path);
    menu.showAtPosition(pos);
  }
  /** Whole-file resolution via the runner, after explicit confirmation. */
  cmdResolveConflict(path, side) {
    new ConfirmModal(
      this.app,
      {
        title: side === "ours" ? "Keep the LOCAL version (yours)?" : "Keep the REMOTE version?",
        body: [
          `File: ${path}`,
          side === "ours" ? "The incoming remote changes to this file are discarded; your local version is kept and the file is marked resolved." : "Your local changes to this file are discarded; the incoming remote version is kept and the file is marked resolved.",
          "This cannot be undone for the losing side's uncommitted content."
        ],
        confirmLabel: side === "ours" ? "Keep local" : "Keep remote",
        danger: true
      },
      async (confirmed) => {
        if (!confirmed) return;
        const result = await this.runOperation("resolve-conflict", {
          path,
          side,
          protectedPaths: this.effectiveProtectedPaths()
        });
        if (!result) return;
        if (!result.ok) return this.renderMutationError("Native Git: resolve failed", result);
        this.absorbStatusData(result.data ?? {});
        for (const leaf of this.app.workspace.getLeavesOfType(NGB_CONFLICT_VIEW)) {
          const view = leaf.view;
          if (view instanceof ConflictView && view.filePath === path) leaf.detach();
        }
        this.notify(`Resolved ${path} (kept the ${side === "ours" ? "local" : "remote"} version).`);
      }
    ).open();
  }
  /**
   * Open a file with the system's default app. `openWithDefaultApp` is not in
   * the public typings on mobile, so this degrades to a notice when absent
   * (documented in docs/submission.md alongside the other private-API uses).
   */
  openWithDefaultApp(path) {
    const anyApp = this.app;
    if (typeof anyApp.openWithDefaultApp === "function") anyApp.openWithDefaultApp(path);
    else new import_obsidian20.Notice("Opening with the default app is not available in this Obsidian version.");
  }
  /**
   * Unified diff text for the diff pane. A root commit has no parent: when
   * "<hash>^" fails, the diff is retried against git's canonical empty tree,
   * so the first commit renders as all-additions instead of an error.
   */
  async loadDiffText(path, from, to, limitKb) {
    const maxBytes = (limitKb ?? this.deviceSettings.diffLimitKb) * 1024;
    let result = await this.runOperation("diff-file", { path, from, to, maxBytes });
    if (result && !result.ok && from.endsWith("^")) {
      result = await this.runOperation("diff-file", {
        path,
        from: EMPTY_TREE_HASH,
        to,
        maxBytes
      });
    }
    if (!result) return null;
    if (!result.ok) {
      this.renderMutationError("Native Git: diff failed", result);
      return null;
    }
    const d = result.data ?? {};
    const num = (k) => {
      const n2 = Number(d[k]);
      return Number.isFinite(n2) ? n2 : 0;
    };
    return {
      diff: d.diff ?? "",
      truncated: d.truncated === "true",
      hunksShown: num("hunksShown"),
      hunksTotal: num("hunksTotal"),
      totalBytes: num("diffBytesTotal"),
      limitBytes: num("diffBytesLimit") || maxBytes
    };
  }
  /**
   * Send one hunk patch to the runner.
   *
   * The patch is built by `hunkPatch.ts` from the diff the pane is showing, and
   * the runner checks independently that it names exactly one path, that the
   * path is valid, and that it is not protected: the patch is what git acts on,
   * so the patch is what has to be verified.
   */
  async applyHunkPatch(patch, target, reverse) {
    const result = await this.runOperation("apply-patch", {
      patch,
      target,
      reverse,
      protectedPaths: this.effectiveProtectedPaths()
    });
    if (!result) return false;
    if (!result.ok) {
      this.renderMutationError("Native Git: could not apply the hunk", result);
      return false;
    }
    this.absorbStatusData(result.data ?? {});
    return true;
  }
  /** Tick the elapsed-time label without rebuilding the panel. */
  updateProgressInView(text, detail = null) {
    for (const leaf of this.app.workspace.getLeavesOfType(NGB_STATUS_VIEW)) {
      const view = leaf.view;
      if (view instanceof StatusView) view.updateProgressText(text, detail);
    }
    for (const leaf of this.app.workspace.getLeavesOfType(NGB_HISTORY_VIEW)) {
      const view = leaf.view;
      if (view instanceof HistoryView) view.updatePluginProgress();
    }
    for (const leaf of this.app.workspace.getLeavesOfType(NGB_FILE_HISTORY_VIEW)) {
      const view = leaf.view;
      if (view instanceof FileHistoryView) view.updatePluginProgress();
    }
  }
  /** Mirror current state into the sidebar panel (works on mobile). */
  pushStatusToView() {
    const leaves = this.app.workspace.getLeavesOfType(NGB_STATUS_VIEW);
    if (leaves.length === 0) return;
    const inProgress = this.lastStatus?.rebaseInProgress || this.lastStatus?.mergeInProgress;
    const state = inProgress ? "conflict" : this.statusBar?.current ?? (this.lock.active ? "syncing" : "clean");
    const extra = {
      sparse: this.lastStatus?.sparse,
      mergeInProgress: this.lastStatus?.mergeInProgress,
      rebaseInProgress: this.lastStatus?.rebaseInProgress,
      activeOperation: this.lock.active ? this.lock.active.action : void 0,
      progress: this.progressText ?? void 0,
      progressDetail: this.progressDetail ?? void 0,
      runningAction: this.runningAction ?? void 0,
      runningPath: this.runningPath ?? void 0,
      treeView: this.sharedPrefs.treeView,
      rowsPerGroup: this.deviceSettings.rowsPerGroup,
      lastSyncAt: this.store.getValue(LAST_SYNC_KEY) ?? void 0,
      fetchedAt: this.lastStatus?.fetchedAt,
      submodules: this.lastStatus?.submodules,
      bridge: this.bridgeLabel(false),
      repoMissing: this.noRepository,
      noRemote: this.noRemote()
    };
    for (const leaf of leaves) {
      const view = leaf.view;
      if (view instanceof StatusView) {
        if (this.lastStatus)
          view.setData({
            ...summaryToViewData(this.lastStatus.status, extra, state),
            statusLoaded: !this.statusStale
          });
        else
          view.setData({
            // No status has been read, so the empty lists below are "not
            // asked", not "nothing there", and the panel is told which. It used
            // to render this as Clean with a working tree clean line and ↑0 ↓0,
            // which on a device sitting in an unfinished merge was a clean bill
            // of health for a repository with six conflicts in it.
            statusLoaded: false,
            state: this.progressText ? "syncing" : "unknown",
            ahead: 0,
            behind: 0,
            staged: [],
            unstaged: [],
            untracked: [],
            conflicted: [],
            ...extra
          });
      }
    }
  }
  /** Local bridge diagnosis that works even when nothing comes back from Termux. */
  /**
   * Show the full setup sequence when pairing is incomplete so missing
   * prerequisites are visible.
   */
  openSetupGuide(reason) {
    const s = this.deviceSettings;
    if (!import_obsidian20.Platform.isAndroidApp) {
      new import_obsidian20.Notice("Native Git Bridge works on Android only (it delegates git to Termux).");
      return;
    }
    const lines = [
      reason,
      "",
      "Three parts are needed, in this order:",
      "1. Termux (runs the real git): the F-Droid build.",
      "2. Git Bridge Companion app (the only way Obsidian can trigger Termux).",
      "3. One command pasted into Termux: it installs the runner and pairs this plugin automatically (no token typing).",
      "",
      `Termux: ${TERMUX_SITE_URL} (direct: ${TERMUX_FDROID_URL})`,
      `Companion APK: ${COMPANION_RELEASES_URL}`,
      "",
      "Current state on this device:",
      `Enabled here: ${s.enabledOnThisDevice ? "yes" : "NO (turn it on in settings)"}`,
      `Termux integration: ${s.termuxIntegrationEnabled ? "on" : "OFF (turn it on in settings)"}`,
      `Paired with a runner: ${s.authToken ? "yes" : "NO (step 3 pairs it automatically)"}`,
      `Profile for this vault: ${s.profileId || "none yet"}`,
      `Companion seen so far: ${this.lastCompanionAckMs > 0 ? "yes" : "not yet"}`,
      `Termux installed: ${this.lastAckTermuxInstalled === null ? "unknown (the companion reports this)" : this.lastAckTermuxInstalled ? "yes" : "NO"}`
    ];
    const actions = [
      {
        label: "Get Termux",
        keepOpen: true,
        onClick: () => this.openUrlPreferCompanion(COMPANION_GET_TERMUX_URI, TERMUX_SITE_URL)
      },
      {
        label: "Copy release link",
        keepOpen: true,
        onClick: () => {
          void navigator.clipboard.writeText(COMPANION_RELEASES_URL);
          new import_obsidian20.Notice("Release link copied - open it in Chrome or Firefox and download the APK there.");
        }
      },
      {
        label: "Open companion setup",
        keepOpen: true,
        onClick: () => void this.openCompanionSetup()
      },
      {
        label: "Copy command & open Termux",
        cta: true,
        keepOpen: true,
        onClick: () => this.copyCommandAndOpenTermux()
      }
    ];
    if (this.installCommandLocal() !== null) {
      actions.push({
        label: "Copy offline command",
        keepOpen: true,
        onClick: () => this.copyLocalCommandAndOpenTermux()
      });
    }
    if (!s.authToken) {
      actions.splice(actions.length - 1, 0, {
        label: "Pair this vault",
        keepOpen: true,
        onClick: () => void this.cmdPairThisVault()
      });
    } else {
      actions.splice(actions.length - 1, 0, {
        label: "Set up repository",
        keepOpen: true,
        onClick: () => void this.cmdSetupRepository()
      });
    }
    if (!s.enabledOnThisDevice || !s.termuxIntegrationEnabled) {
      actions.unshift({
        label: s.enabledOnThisDevice ? "Enable Termux integration" : "Enable on this device",
        keepOpen: true,
        onClick: () => {
          void this.updateDeviceSettings({ enabledOnThisDevice: true, termuxIntegrationEnabled: true }).then(
            () => new import_obsidian20.Notice("Enabled. Now do steps 1-3 if you have not yet.")
          );
        }
      });
    }
    this.log.add("info", "setup", `Setup guide shown: ${reason}`);
    new ResultModal(this.app, "Set up Native Git Bridge", lines, { actions }).open();
  }
  /**
   * Version advice for the three independently updated parts. Obsidian can
   * only ever offer the plugin half of it, and the plugin is currently
   * delisted from the community catalogue pending the next release, so a
   * mismatch here can only be reported, never auto-fixed. The runner and the
   * companion live outside Obsidian and would need a manual step even if the
   * catalogue listing were live.
   */
  /**
   * True only when the companion actually reported a version older than this
   * plugin. "It answered at all" is not evidence of being outdated, and the
   * bridge check used to offer an update on that basis alone, which on a
   * matched pair reads like something is wrong when nothing is.
   */
  companionOutdated() {
    const companion = this.lastCompanionVersion;
    if (companion === "") return false;
    return compareVersions(this.manifest.version, companion) > 0;
  }
  /**
   * Block versions below the minimum. Suggest updates for older compatible
   * versions and offer both upgrade paths for newer ones. Use kind to select
   * buttons.
   */
  versionAdvice() {
    const out2 = [];
    const plugin = this.manifest.version;
    const companion = this.lastCompanionVersion;
    if (companion !== "") {
      if (compareVersions(companion, COMPANION_MIN_VERSION) < 0) {
        out2.push({
          part: "companion",
          kind: "below-floor",
          text: `The companion app (${companion}) is older than this plugin can work with (needs at least ${COMPANION_MIN_VERSION}). Install the newest APK from the latest release: it updates over the current one.`
        });
      } else if (compareVersions(plugin, companion) > 0) {
        out2.push({
          part: "companion",
          kind: "update-available",
          text: `A newer companion app (${plugin}) ships with this plugin; the installed one (${companion}) keeps working. Update the APK when convenient, or stay on it by installing the matching plugin (the button explains how).`
        });
      } else if (compareVersions(plugin, companion) < 0) {
        out2.push({
          part: "plugin",
          kind: "newer-half",
          text: `The companion app (${companion}) is NEWER than this plugin (${plugin}). Either update the plugin from the latest release, or install the companion APK matching ${plugin} from that release's page: every release keeps its own APK.`
        });
      }
    }
    if (this.lastRunnerVersion > 0 && this.lastRunnerVersion < RUNNER_MIN_VERSION) {
      out2.push({
        part: "runner",
        kind: "below-floor",
        text: `The Termux runner (v${this.lastRunnerVersion}) is older than this plugin needs (v${RUNNER_MIN_VERSION}). Re-run the install command in Termux: updating the plugin never updates the runner.`
      });
    } else if (this.lastRunnerVersion > RUNNER_SHIPPED_VERSION) {
      out2.push({
        part: "runner",
        kind: "newer-half",
        text: `The Termux runner (v${this.lastRunnerVersion}) is NEWER than this plugin knows (it ships v${RUNNER_SHIPPED_VERSION}). Either update the plugin from the latest release, or reinstall the runner pinned to this plugin: the install command in settings does exactly that.`
      });
    }
    return out2;
  }
  /**
   * Keeping an older companion may require installing a compatible plugin
   * release manually.
   */
  cmdStayOnCompanion() {
    const cv = this.lastCompanionVersion;
    const url = releaseTagUrl(cv);
    new ResultModal(
      this.app,
      "Match this companion by hand",
      [
        `1. Open the release page for ${cv} in a real browser (Chrome/Firefox): the button copies the link.`,
        `2. From its assets, download main.js, manifest.json and styles.css into ${this.app.vault.configDir}/plugins/${this.manifest.id}/ (replacing the three files).`,
        "3. Reload the plugin (Settings -> Community plugins: toggle it off and on).",
        "4. Re-run the install command from THAT plugin's settings: it is pinned to the same release, so the runner ends up matching too.",
        "Profiles, tokens and the runtime folder need no changes: the wire protocol and the profile format are the same across these releases."
      ],
      {
        actions: [
          {
            label: "Copy the release link",
            cta: true,
            keepOpen: true,
            onClick: () => {
              void navigator.clipboard.writeText(url);
              new import_obsidian20.Notice("Release link copied - open it in Chrome or Firefox.");
            }
          }
        ]
      }
    ).open();
  }
  /**
   * Whether the stay-on-this-companion route may be offered: the downgrade
   * claim (profiles, tokens, runtime all readable by the older release) holds
   * from 0.6.0 onward: profiles and the claim/pairing flow arrived there.
   */
  stayOnCompanionAvailable() {
    return this.lastCompanionVersion !== "" && compareVersions(this.lastCompanionVersion, "0.6.0") >= 0;
  }
  /**
   * Copy the matching APK link for an external browser. Closing an Obsidian
   * Custom Tab can interrupt the download.
   */
  copyMatchingApkLink() {
    const url = releaseTagUrl(this.manifest.version);
    void navigator.clipboard.writeText(url);
    new import_obsidian20.Notice("Release link copied - open it in Chrome or Firefox and install the APK from that page.");
  }
  /**
   * Derive the vault path from the repository layout. Return null without an
   * absolute path hint.
   */
  vaultPathOnDevice() {
    const hint = this.deviceSettings.repoPathHint.trim().replace(/\/+$/, "");
    if (hint === "" || !hint.startsWith("/")) return null;
    const s = this.deviceSettings;
    if (s.vaultInRepo) {
      return hint.endsWith(`/${s.vaultInRepo}`) ? hint : `${hint}/${s.vaultInRepo}`;
    }
    if (s.repoInVault) {
      return hint.endsWith(`/${s.repoInVault}`) ? hint.slice(0, -(s.repoInVault.length + 1)) : hint;
    }
    const name = this.app.vault.getName();
    if (this.setupIntentAbove === 1 && name !== "" && !hint.endsWith(`/${name}`)) return `${hint}/${name}`;
    return hint;
  }
  /** The repository's absolute path when the roots are known to differ, else null. */
  repoPathOnDevice() {
    const vault = this.vaultPathOnDevice();
    const s = this.deviceSettings;
    if (vault === null) return null;
    if (s.vaultInRepo) {
      return vault.endsWith(`/${s.vaultInRepo}`) ? vault.slice(0, -(s.vaultInRepo.length + 1)) : null;
    }
    if (s.repoInVault) return `${vault}/${s.repoInVault}`;
    return null;
  }
  /** The one-line Termux install command (same one settings shows). */
  installCommand() {
    return bootstrapCommand(
      this.manifest.version,
      this.vaultPathOnDevice() ?? "",
      this.repoPathOnDevice() ?? void 0,
      this.app.vault.getName()
    );
  }
  /**
   * The same install taken from the copy inside this vault instead of from a
   * release. Only meaningful once the vault's path is known, because Termux
   * addresses the vault by its own absolute path.
   */
  installCommandLocal() {
    const vault = this.vaultPathOnDevice();
    if (vault === null) return null;
    return bootstrapCommandLocal(vault, this.app.vault.configDir, this.repoPathOnDevice() ?? void 0);
  }
  /** Copy the offline install command, then bring Termux to the front. */
  copyLocalCommandAndOpenTermux() {
    const cmd = this.installCommandLocal();
    if (cmd === null) {
      new import_obsidian20.Notice("Set the repository path in settings first: Termux needs the vault's absolute path.");
      return;
    }
    void navigator.clipboard.writeText(cmd);
    new import_obsidian20.Notice("Offline install command copied - long-press in Termux to paste, then Enter.");
    this.openTermux();
  }
  /** Open the latest release page (companion APK + plugin files live there). */
  openLatestRelease() {
    this.openUrlPreferCompanion(COMPANION_DOWNLOAD_APK_URI, COMPANION_RELEASES_URL);
  }
  /** Copy the install command, then bring Termux to the front (via the companion). */
  copyCommandAndOpenTermux() {
    void navigator.clipboard.writeText(this.installCommand());
    new import_obsidian20.Notice("Install command copied - long-press in Termux to paste, then Enter.");
    this.openTermux();
  }
  async cmdSelfCheck(timedOut = false) {
    registerIcons();
    const paths = new RuntimePaths(this.app.vault.configDir);
    const report = await runSelfCheck(this.makeRuntimeFS(), paths, timedOut, this.deviceSettings.profileId);
    const outdated = /ERROR building result for [^(]*$/m.test(report.runnerLogTail);
    const lines = [report.verdict];
    if (outdated) {
      lines.push("", "The Termux runner is OUTDATED. Fix: the button below copies the install command and opens Termux - paste and run it there.");
    }
    const facts = [
      `Runtime folder (as the plugin sees it): ${paths.root}`,
      `Profile for this vault: ${report.profileId || "none yet"}${report.markerProfileId && report.markerProfileId !== report.profileId ? ` (the runner wrote ${report.markerProfileId} here)` : ""}`,
      `Runner has written into THIS vault's runtime folder: ${report.runnerLogExists ? "yes" : "NO"}`,
      `Queued requests: ${report.queuedRequests.length}${report.queuedRequests.length ? " (" + report.queuedRequests.join(", ") + ")" : ""}`,
      `Pairing file waiting: ${report.pairingFilePresent ? "yes" : "no"}`
    ];
    if (!report.ok) lines.push("", ...facts);
    for (const a of this.versionAdvice()) lines.push("", a.text);
    this.log.add(report.ok ? "info" : "warn", "self-check", report.verdict);
    const actions = [];
    if (import_obsidian20.Platform.isAndroidApp && (!report.ok || outdated || this.versionAdvice().length > 0)) {
      actions.push({
        label: "Copy command & open Termux",
        cta: true,
        onClick: () => this.copyCommandAndOpenTermux()
      });
      if (this.lastAckTermuxInstalled !== false) {
        actions.push({
          label: "Open Termux",
          keepOpen: true,
          onClick: () => this.openTermux()
        });
      }
      if (this.lastAckTermuxInstalled === false) {
        actions.push({
          label: "Get Termux",
          keepOpen: true,
          onClick: () => this.openUrlPreferCompanion(COMPANION_GET_TERMUX_URI, TERMUX_SITE_URL)
        });
        lines.push(
          "",
          `Termux is NOT installed on this device. Official site: ${TERMUX_SITE_URL}`,
          `Direct F-Droid page: ${TERMUX_FDROID_URL}. Do not use the Play Store build, it is deprecated.`
        );
      }
      if (this.lastCompanionAckMs === 0) {
        actions.push({
          label: "Copy release link",
          keepOpen: true,
          onClick: () => {
            void navigator.clipboard.writeText(COMPANION_RELEASES_URL);
            new import_obsidian20.Notice("Release link copied - open it in Chrome or Firefox and download the APK there.");
          }
        });
      } else if (this.companionOutdated()) {
        actions.push({
          label: "Update companion app",
          keepOpen: true,
          onClick: () => this.openExternalUri(COMPANION_DOWNLOAD_APK_URI)
        });
      }
    }
    new ResultModal(this.app, report.headline, lines, {
      stdout: report.ok ? [...facts, "", report.runnerLogTail].join("\n").trimEnd() || void 0 : report.runnerLogTail || void 0,
      isError: !report.ok,
      actions
    }).open();
  }
  // ------------------------------------------------- per-file staging actions
  async cmdStageAll() {
    const result = await this.runOperation("stage-all", {
      protectedPaths: this.effectiveProtectedPaths()
    });
    if (!result) return;
    if (!result.ok) return this.renderMutationError("Native Git: stage all failed", result);
    this.absorbStatusData(result.data ?? {});
    this.notifyStaging("Staged all permitted changes (protected paths excluded).");
  }
  async cmdUnstageAll() {
    const result = await this.runOperation("unstage-all", {
      protectedPaths: this.effectiveProtectedPaths()
    });
    if (!result) return;
    if (!result.ok) return this.renderMutationError("Native Git: unstage all failed", result);
    this.absorbStatusData(result.data ?? {});
    this.notifyStaging("Unstaged all changes." + hiddenPutBackLine(result.data?.protectedUnstagedTotal));
  }
  async cmdStageFile(path, mode = "all") {
    const result = await this.runOperation("stage-file", {
      path,
      mode,
      protectedPaths: this.effectiveProtectedPaths()
    });
    if (!result) return;
    if (!result.ok) return this.renderMutationError("Native Git: stage failed", result);
    this.absorbStatusData(result.data ?? {});
  }
  /**
   * Limit folder actions to the selected status group and send a single request
   * per folder.
   */
  folderAction(group, folderPath, kind) {
    if (kind === "stage") {
      void this.cmdStageFile(folderPath, group === "unstaged" ? "update" : "all");
      return;
    }
    if (kind === "unstage") {
      void this.cmdUnstageFile(folderPath);
      return;
    }
    this.discardPath(folderPath, group);
  }
  /**
   * Group-header buttons. "Stage" in the tracked-changes group must not sweep
   * in untracked files, so it stages the repository root in `update` mode; the
   * untracked group uses a plain add.
   *
   * Discard has to branch on the group, which it did not: it always ran the
   * repository-wide discard, and that command keeps untracked files by design.
   * So the Untracked group's own "delete the new files" entry ran an operation
   * that deletes none of them, under a confirmation that said as much.
   */
  groupAction(group, kind) {
    if (kind === "unstage") {
      void this.cmdUnstageAll();
      return;
    }
    if (kind === "discard") {
      if (group === "untracked") {
        this.confirmDeleteUntracked("Every new file in the repository.", this.untrackedUnder(null));
      } else {
        this.cmdDiscardAll();
      }
      return;
    }
    if (group === "untracked") {
      void this.stageEntries(this.untrackedUnder(null));
      return;
    }
    void this.cmdStageFile(".", "update");
  }
  /** Stage a handful of paths, one request each, stopping at the first failure. */
  async stageEntries(paths) {
    if (paths.length === 0) {
      this.notify("Nothing to stage: no new files.");
      return;
    }
    for (const p of paths) {
      const result = await this.runOperation("stage-file", {
        path: p.endsWith("/") ? p.slice(0, -1) : p,
        mode: "all",
        protectedPaths: this.effectiveProtectedPaths()
      });
      if (!result) return;
      if (!result.ok) return this.renderMutationError("Native Git: stage failed", result);
      this.absorbStatusData(result.data ?? {});
    }
    this.notifyStaging(`Staged ${paths.length} new entr${paths.length === 1 ? "y" : "ies"}.`);
  }
  /**
   * The group's own context menu: the bulk versions of the per-file entries,
   * gated by the same three settings toggles. Every bulk entry states how many
   * paths it will touch before doing anything.
   */
  buildGroupMenu(menu, group) {
    if (!this.menusAvailable()) return;
    this.addMenuEntries(menu, { kind: "group", group, count: this.groupPaths(group).length });
  }
  /** Paths currently listed in a panel group (as the panel last saw them). */
  groupPaths(group) {
    const st = this.lastStatus?.status;
    if (!st) return [];
    const raw = group === "staged" ? st.staged.map((e) => e.path) : group === "unstaged" ? st.unstaged.map((e) => e.path) : group === "conflicted" ? st.conflicted.map((e) => e.path) : st.untracked;
    return [...new Set(raw.map((p) => p.endsWith("/") ? p.slice(0, -1) : p))];
  }
  /** .gitignore is a tracked vault file, so a bulk add is ONE write. */
  confirmBulkIgnore(paths) {
    new ConfirmModal(
      this.app,
      {
        title: `Add ${paths.length} paths to .gitignore?`,
        body: [
          ...paths.slice(0, 10),
          paths.length > 10 ? `\u2026and ${paths.length - 10} more` : "",
          ".gitignore is a tracked file, so this change reaches every device and every collaborator once committed."
        ].filter((l) => l !== ""),
        confirmLabel: "Add to .gitignore",
        icon: "eye-off"
      },
      async (ok) => {
        if (!ok) return;
        for (const p of paths) await this.gitignoreAdd(`/${p}`, false);
        this.notify(`Added ${paths.length} paths to .gitignore.`);
        this.warnIfRuleTargetsTracked(paths);
        await this.refreshAfterRuleChange();
      }
    ).open();
  }
  /**
   * Sparse exclusions and .git/info/exclude are runner actions, so a bulk
   * apply is one round trip per path. The count is stated up front because on
   * a large group this is slow, and every round trip wakes Termux.
   */
  confirmBulkPerPath(paths, kind) {
    const label2 = kind === "sparse" ? "sparse exclusions" : ".git/info/exclude";
    new ConfirmModal(
      this.app,
      {
        title: `Add ${paths.length} paths to ${label2}?`,
        body: [
          ...paths.slice(0, 10),
          paths.length > 10 ? `\u2026and ${paths.length - 10} more` : "",
          `This runs one Termux round trip per path (${paths.length} in total) and cannot be cancelled halfway without leaving part of the list applied.`,
          kind === "sparse" ? "Hidden paths are removed from THIS device's working tree and automatically join the protected set." : "The exclude file is device-local and never synced."
        ].filter((l) => l !== ""),
        confirmLabel: `Apply to ${paths.length} paths`,
        icon: "eye-off",
        danger: kind === "sparse"
      },
      async (ok) => {
        if (!ok) return;
        for (const p of paths) {
          if (kind === "sparse") await this.cmdSparseExclude(p, true, true);
          else await this.cmdExcludeChange(p, true, false);
        }
        this.notify(`Applied to ${paths.length} paths.`);
        if (kind === "exclude") this.warnIfRuleTargetsTracked(paths);
        await this.cmdStatus(true);
      }
    ).open();
  }
  /**
   * The one route that deletes untracked content, whatever the scope.
   *
   * There used to be three, and they disagreed. A folder row in tree layout
   * moved its files to Obsidian's trash; the same row in list layout went
   * through the runner and unlinked them; a single file row unlinked; and the
   * group menu entry called the repository-wide discard, which keeps untracked
   * files, so it deleted nothing at all while saying it would. Reversibility is
   * not something a user should have to infer from which layout they picked.
   *
   * `targets` are untracked entries as git reported them, so a whole untracked
   * directory travels as one entry and its contents are not enumerated here.
   */
  confirmDeleteUntracked(scopeLine, targets) {
    if (targets.length === 0) {
      this.notify("Nothing to delete: no new files in that scope.");
      return;
    }
    const permanent = this.deviceSettings.deleteUntrackedPermanently;
    const many = targets.length !== 1;
    const count = `${targets.length} untracked entr${many ? "ies" : "y"}`;
    new ConfirmModal(
      this.app,
      {
        title: permanent ? "Delete new files?" : "Move new files to trash?",
        body: [
          scopeLine,
          permanent ? `${count} will be deleted from disk. Nothing Git has recorded is touched, and this cannot be undone: a file Git never saw is in no history.` : `${count} will move to Obsidian's trash (.trash in the vault), so this is reversible from there.`,
          ...targets.slice(0, 8),
          many && targets.length > 8 ? `\u2026and ${targets.length - 8} more` : ""
        ].filter((l) => l !== ""),
        confirmLabel: permanent ? "Delete from disk" : "Move to trash",
        icon: "trash",
        danger: true
      },
      async (confirmed) => {
        if (!confirmed) return;
        if (permanent) {
          for (const t of targets) {
            const result = await this.runOperation("discard-file", {
              path: t.endsWith("/") ? t.slice(0, -1) : t,
              protectedPaths: this.effectiveProtectedPaths()
            });
            if (!result) return;
            if (!result.ok) return this.renderMutationError("Native Git: delete failed", result);
            this.absorbStatusData(result.data ?? {});
          }
          this.notify(`Deleted ${count}.`);
          return;
        }
        await this.ensureTrashExcluded();
        let moved = 0;
        for (const t of targets) {
          const p = t.endsWith("/") ? t.slice(0, -1) : t;
          try {
            await this.trashRepoPath(p);
            moved += 1;
          } catch (e) {
            this.log.add("error", "discard-file", `Trash failed for ${p}: ${String(e)}`);
          }
        }
        this.notify(
          moved === targets.length ? `Moved ${count} to the trash.` : `Moved ${moved} of ${targets.length} untracked entries to the trash; the rest are in the operation log.`
        );
        await this.cmdStatus(true);
      }
    ).open();
  }
  /**
   * The single decision behind every "discard" control in the panel and its
   * menus, at file and folder scope: untracked content is deleted (reversibly
   * unless the device says otherwise), tracked content goes back to what is
   * committed. One place decides, so a row button, a context-menu entry and a
   * folder row can no longer disagree the way they did.
   */
  discardPath(path, group) {
    if (group === "untracked") {
      this.confirmDeleteUntracked(`Path: ${path}`, this.untrackedUnder(path));
      return;
    }
    this.cmdDiscardFile(path);
  }
  /** Untracked entries git reported at or under `path`; `null` for all of them. */
  untrackedUnder(path) {
    const st = this.lastStatus?.status;
    if (!st) return [];
    return untrackedTargets(st.untracked, path);
  }
  async cmdUnstageFile(path) {
    const result = await this.runOperation("unstage-file", {
      path,
      protectedPaths: this.effectiveProtectedPaths()
    });
    if (!result) return;
    if (!result.ok) return this.renderMutationError("Native Git: unstage failed", result);
    this.absorbStatusData(result.data ?? {});
    const putBack = hiddenPutBackLine(result.data?.protectedUnstagedTotal);
    if (putBack !== "") new import_obsidian20.Notice(putBack.trim());
  }
  /**
   * Discard every unstaged change at once (the Changes group as a whole).
   * Staged work and untracked files survive: dropping those is `git clean`
   * territory and needs its own explicit action, not a side effect here.
   */
  cmdDiscardAll() {
    const st = this.lastStatus?.status;
    const n2 = st?.unstaged.length ?? 0;
    new ConfirmModal(
      this.app,
      {
        title: "Discard all local changes?",
        body: [
          n2 > 0 ? `${n2} file${n2 === 1 ? "" : "s"} with unstaged changes will go back to the staged version (or to HEAD when nothing is staged for them).` : "All unstaged changes will go back to the staged version (or to HEAD).",
          "Staged changes and untracked files are kept. Protected sparse paths are excluded.",
          "This cannot be undone: the discarded edits are not in Git history."
        ],
        confirmLabel: "Discard local changes",
        icon: "undo-2",
        danger: true
      },
      async (confirmed) => {
        if (!confirmed) return;
        const result = await this.runOperation("discard-all", {
          protectedPaths: this.effectiveProtectedPaths()
        });
        if (!result) return;
        if (!result.ok) return this.renderMutationError("Native Git: discard failed", result);
        this.absorbStatusData(result.data ?? {});
        this.notify("Discarded all unstaged changes.");
      }
    ).open();
  }
  /**
   * The effect of `git reset --hard`, expressed as a pathspec restore so the
   * protected sparse paths can be excluded. HEAD is not moved and untracked
   * files are not deleted, both of which a literal --hard would do.
   */
  cmdResetAll() {
    const st = this.lastStatus?.status;
    const n2 = (st?.staged.length ?? 0) + (st?.unstaged.length ?? 0);
    new ConfirmModal(
      this.app,
      {
        title: "Reset everything to HEAD?",
        body: [
          n2 > 0 ? `${n2} staged and unstaged change${n2 === 1 ? "" : "s"} will be thrown away; the working tree and the index go back to the last commit.` : "The working tree and the index go back to the last commit.",
          "Untracked files are kept, and protected sparse paths are excluded. The branch itself is not moved: commits are untouched.",
          "This cannot be undone: nothing being discarded here is in Git history."
        ],
        confirmLabel: "Reset to HEAD",
        icon: "rotate-ccw",
        danger: true
      },
      async (confirmed) => {
        if (!confirmed) return;
        const result = await this.runOperation("reset-all", {
          protectedPaths: this.effectiveProtectedPaths()
        });
        if (!result) return;
        if (!result.ok) return this.renderMutationError("Native Git: reset failed", result);
        this.absorbStatusData(result.data ?? {});
        this.notify("Reset the working tree and index to HEAD.");
      }
    ).open();
  }
  cmdDiscardFile(path) {
    new ConfirmModal(
      this.app,
      {
        title: "Discard changes?",
        body: [
          `File: ${path}`,
          "Tracked files are reset to the last commit; untracked files are deleted.",
          "This cannot be undone: the changes are not in Git history."
        ],
        confirmLabel: "Discard changes",
        danger: true
      },
      async (confirmed) => {
        if (!confirmed) return;
        const result = await this.runOperation("discard-file", {
          path,
          protectedPaths: this.effectiveProtectedPaths()
        });
        if (!result) return;
        if (!result.ok) return this.renderMutationError("Native Git: discard failed", result);
        this.absorbStatusData(result.data ?? {});
        this.notify(`Discarded changes in ${path}.`);
      }
    ).open();
  }
  async cmdDiagnostics() {
    const report = { pluginSide: {}, problems: [] };
    const s = this.deviceSettings;
    report.pluginSide["Plugin version"] = this.manifest.version;
    report.pluginSide["Platform"] = import_obsidian20.Platform.isAndroidApp ? "Android app" : import_obsidian20.Platform.isMobile ? "mobile" : "desktop";
    report.pluginSide["Enabled on this device"] = String(s.enabledOnThisDevice);
    const viaTermux = this.bridgeKind !== "direct";
    if (viaTermux) {
      report.pluginSide["Termux integration"] = String(s.termuxIntegrationEnabled);
      report.pluginSide["Pairing token set"] = s.authToken ? "yes" : "no";
      report.pluginSide["Profile for this vault"] = s.profileId || "(none yet)";
    }
    report.pluginSide["Repository root"] = describeRootOffset(this.rootOffset) || "the vault root";
    report.pluginSide["Protected paths (manual)"] = s.protectedPaths.join(", ") || "(none)";
    report.pluginSide["Protected paths (derived from sparse)"] = (s.autoProtectSparse ? s.derivedProtectedPaths.join(", ") : "(auto-protect off)") || "(none)";
    report.pluginSide["Protected paths (effective)"] = this.effectiveProtectedPaths().join(", ") || "(none)";
    report.pluginSide["Device-local storage"] = this.store.isVolatile ? "VOLATILE (in-memory fallback)" : "persistent";
    report.pluginSide["Pending requests"] = String(await this.client.pendingRequestCount());
    report.pluginSide["Active operation"] = this.lock.active ? `${this.lock.active.action} (${this.lock.active.id})` : "none";
    if (this.bridgeKind === "none")
      report.problems.push(
        "No way to reach git from here: the bridge exists on Android (companion app + Termux) and on macOS, Windows and Linux (git started directly), so all operations are disabled on this device."
      );
    if (this.bridgeKind === "direct" && this.desktop !== null) {
      const facts = await this.desktop.discover();
      report.pluginSide["Git"] = facts.git ? `${facts.git.path} (${facts.git.version})` : "(not found)";
      report.pluginSide["Repository folder"] = facts.repoDir || "(the vault is not inside a repository)";
      report.pluginSide["Login"] = facts.loginTried === null ? "(not asked yet; the first fetch asks)" : facts.login ? facts.login.label : `none accepted (tried: ${facts.loginTried.join(", ")})`;
      if (!facts.git) report.problems.push("No git was found on this computer.");
    }
    if (this.store.isVolatile) report.problems.push("Device-local storage is unavailable; settings will not persist.");
    if (viaTermux && !s.authToken) report.problems.push("No pairing token configured.");
    if (import_obsidian20.Platform.isAndroidApp) {
      if (this.isObsidianGitActiveOnDevice()) {
        report.problems.push(
          "obsidian-git is ACTIVE on this device (not device-disabled): incompatible with a native sparse-checkout index. Use its 'Disable on this device' toggle."
        );
      }
    }
    if (s.enabledOnThisDevice && (viaTermux ? s.termuxIntegrationEnabled && s.authToken : true)) {
      const result = await this.runOperation("diagnostics");
      if (result?.ok && result.data) {
        report.runnerSide = {};
        if (!viaTermux) report.runnerSideTitle = "Git on this computer";
        for (const [k, v] of Object.entries(result.data)) report.runnerSide[k] = v;
        if (/embedded/.test(result.data.authMethod ?? "")) {
          report.problems.push(
            "The remote's address has a password or a token in it, stored as plain text in .git/config. Set the address again without it and let a credential helper keep the login."
          );
        }
        const rv = Number(result.data.runnerVersion ?? result.runnerVersion ?? 1);
        if (!Number.isNaN(rv) && rv < RUNNER_MIN_VERSION) {
          report.problems.push(
            `Termux runner is version ${rv}, this plugin needs ${RUNNER_MIN_VERSION}. ${RUNNER_OUTDATED_HINT}`
          );
        }
        if (viaTermux && result.data.sparseEnabled?.trim() !== "true") {
          report.problems.push("core.sparseCheckout is not 'true' in the repository.");
        }
      } else if (result && !result.ok) {
        report.problems.push(`Runner diagnostics failed: ${result.error?.message ?? "unknown error"}`);
      }
    }
    const sparseOn = report.runnerSide !== void 0 ? report.runnerSide["sparseEnabled"]?.trim() === "true" : this.lastKnownSparse()?.enabled ?? null;
    if (this.effectiveProtectedPaths().length === 0 && sparseOn !== false) {
      report.problems.push(
        sparseOn === true ? "This repository uses sparse checkout and no path is protected (neither manual nor derived from the sparse exclusions). A hidden folder could be committed as a deletion." : "No protected sparse paths, and whether this repository uses sparse checkout is not known yet. Run Status once."
      );
    }
    new DiagnosticsModal(this.app, report).open();
  }
  async cmdCancel() {
    if (!this.activeCancel) {
      new import_obsidian20.Notice("No operation is currently awaiting a result.");
      return;
    }
    this.activeCancel.cancel();
  }
};
function compareVersions(a, b) {
  const pa = a.split(".");
  const pb = b.split(".");
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const na = Number.parseInt(pa[i] ?? "0", 10) || 0;
    const nb = Number.parseInt(pb[i] ?? "0", 10) || 0;
    if (na !== nb) return na < nb ? -1 : 1;
  }
  return 0;
}
function streamAction(text) {
  const first = text.split("\n", 1)[0]?.trim() ?? "";
  const word = first.split(/\s+/, 1)[0];
  if (word === void 0 || word === "" || !/^[a-z][a-z-]*$/.test(word)) return null;
  return word;
}
function getLocalStorageBackend() {
  try {
    const ls = typeof activeWindow !== "undefined" ? activeWindow.localStorage : void 0;
    if (!ls) return null;
    const probe = "__ngb_probe__";
    ls.setItem(probe, "1");
    ls.removeItem(probe);
    return ls;
  } catch {
    return null;
  }
}
function describeLockAge(seconds) {
  const n2 = seconds === void 0 || seconds === "" ? NaN : Number(seconds);
  if (!Number.isFinite(n2) || n2 < 0) return "at a time that could not be read";
  if (n2 < 90) return `${Math.round(n2)} seconds ago`;
  if (n2 < 5400) return `${Math.round(n2 / 60)} minutes ago`;
  if (n2 < 172800) return `${Math.round(n2 / 3600)} hours ago`;
  return `${Math.round(n2 / 86400)} days ago`;
}
