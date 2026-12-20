import { Menu, Notice, Plugin, Platform, requestUrl, type EventRef, type WorkspaceLeaf } from "obsidian";
import { compareBuilds, mayReloadNow, readBuildStamp } from "./ops/selfUpdate";
import {
  BUILD_STAMP,
  DEFAULT_TIMEOUT_SECONDS,
  SELF_UPDATE_CHECK_SECONDS,
  DESKTOP_GIT_PATH_KEY,
  DESKTOP_LAYOUT_KEY,
  EMPTY_TREE_HASH,
  PUSH_DENIED_KEY,
  PUSH_OK_KEY,
  SPARSE_SAFETY_WARNING,
  STORAGE_PREFIX,
} from "./constants";
import type {
  BridgeAction,
  BridgeRequest,
  BridgeResult,
  GitStatusSummary,
  OperationMarker,
  SparseStateSummary,
} from "./types";
import { ACTION_MIN_RUNNER, MUTATING_ACTIONS } from "./types";
import {
  DeviceLocalSettingsStore,
  type DeviceLocalSettings,
  type KeyValueBackend,
} from "./settings/DeviceLocalSettingsStore";
import { NativeGitBridgeSettingTab } from "./settings/SettingsTab";
import { BridgeClient, CancelToken, type RuntimeFS } from "./bridge/BridgeClient";
import { RuntimePaths } from "./bridge/runtimePaths";
import { createRequest, isValidProfileId, randomSuffix } from "./bridge/protocol";
import {
  bridgeKindFor,
  CompanionIntentTransport,
  DirectGitTransport,
  type BridgeKind,
  type TriggerTransport,
} from "./bridge/transport";
import { DesktopBridge, missingStoreAdvice, parseDesktopLayout, type DesktopLayout } from "./desktop/desktopBridge";
import { hostFromCredentialError, loginPlacesTried, loginRoute, type LoginRoute } from "./desktop/loginProbe";
import { accountChoices, accountSourceLabel, type FoundAccount } from "./desktop/accounts";
import { AccountModal } from "./ui/accountModal";
import { SignInModal } from "./ui/signInModal";
import {
  authorizeUrl,
  exchangeCode,
  fetchLogin,
  loopbackPortFor,
  oauthProviderFor,
  oauthReady,
  pkcePair,
  randomToken,
  tokenNameFor,
  tokenPageFor,
  type Http,
} from "./desktop/oauth";
import { openLoopback } from "./desktop/loopback";
import {
  groupUntrackedChildren,
  parseLastCommit,
  parseSparseState,
  parseStatusPorcelainV2,
  sparseExclusionPaths,
} from "./git/parsers";
import { evaluateSparseSafety, isPathProtected, type SparseRepairPlan } from "./git/sparseSafety";
import { untrackedTargets } from "./git/untrackedTargets";
import { localWorkPending } from "./ops/autoSyncGate";
import {
  allowedForAutomatic,
  looksLikePushDenied,
  pushRefusedForSize,
  planSync,
  singleRequestFor,
  type AllowedSteps,
  type SyncStep,
} from "./ops/remotePermissions";
import {
  hasControlChars,
  validateProtectedPaths,
  validateRepoRelativePath,
} from "./settings/pathValidation";
import { OperationLock, isMarkerStale } from "./ops/OperationLock";
import { OperationLog, redact } from "./ops/OperationLog";
import { StatusBarController } from "./ui/StatusBarController";
import {
  ChangedFilesModal,
  ConfirmModal,
  ResultModal,
  SparseSafetyModal,
  StatusModal,
  type ResultLine,
  type ResultModalAction,
  type ResultTone,
  type SparseSafetyFixes,
} from "./ui/modals";
import { DiagnosticsModal, type DiagnosticsReport } from "./ui/DiagnosticsModal";
import { CommitMessageModal, ConflictModal } from "./ui/gitModals";
import {
  describeSubmodule,
  needsUpdate,
  parseSubmoduleStatus,
  submoduleAt,
  withEntryFlags,
  type SubmoduleInfo,
} from "./git/submodules";
import { FileAtCommitView, NGB_FILE_AT_COMMIT_VIEW } from "./ui/FileAtCommitView";
import { parsePairingFile } from "./settings/pairing";
import {
  bytesToTextIfNotBinary,
  decodeBase64ToBytes,
  parseFileLog,
  parseRepoLog,
  type FileLogEntry,
  type RepoLogEntry,
  type RepoLogFile,
} from "./git/historyParsers";
import { NGB_STATUS_VIEW, StatusView, summaryToViewData, type Group } from "./ui/StatusView";
import { buildMenuEntries, menuHeader, type MenuAction, type MenuScope } from "./ui/gitMenu";
import {
  looksLikeDubiousOwnership,
  looksLikeObjectCorruption,
  looksLikeStaleLock,
  needsGitIdentity,
  needsTermuxCredentials,
  looksLikeUnrelatedHistories,
  summarizeGitError,
} from "./git/gitErrors";
import {
  credentialsSetupCommand,
  dropGlobalCredHelperCommand,
  identitySetupCommand,
  safeDirectoryCommand,
} from "./git/termuxCommands";
import { cloneRoute, manualCloneCommand } from "./git/cloneRoute";
import { describeRestore, restoreBlockInFile } from "./git/restoreBlock";
import { ignoreEntryMatches, ignoreRuleCovers, parseIgnoreEntries, trackedPathsAmong } from "./git/ignoreFile";
import {
  maintenanceReportLines,
  maintenanceVerdict,
  decideStorageOffer,
  parseCountObjects,
  totalKb,
  type ObjectStats,
} from "./git/objectStats";
import type { DiffHunk } from "./git/hunks";
import { HistoryView, NGB_HISTORY_VIEW } from "./ui/HistoryView";
import { DiffView, NGB_DIFF_VIEW, type DiffLoadResult, type DiffViewState } from "./ui/DiffView";
import { overrideWarning } from "./git/diffBudget";
import { ConflictView, NGB_CONFLICT_VIEW } from "./ui/ConflictView";
import { FileHistoryView, NGB_FILE_HISTORY_VIEW } from "./ui/FileHistoryView";
import { ExplorerSignsController } from "./ui/ExplorerSignsController";
import {
  computeExplorerSigns,
  confirmedSigns,
  predictFromEvent,
  prunePredictions,
  type ExplorerSigns,
  type FileSign,
  type Predictions,
  type VaultEvent,
} from "./ui/explorerSigns";
import { runSelfCheck } from "./bridge/selfCheck";
import { isValidBranchName, redactRemoteUrl, remoteFileUrl, validateRemoteUrl } from "./git/remoteUrl";
import {
  parseRootOffset,
  normalizeOffset,
  describeRootOffset,
  ROOTS_COINCIDE,
  toRepo,
  toVault,
  trashExcludePattern,
  VAULT_TRASH_DIR,
  type RootOffset,
} from "./git/repoRoot";
import {
  DEFAULT_AUTO_COMMIT_TEMPLATE,
  DEFAULT_COMMIT_DATE_FORMAT,
  DEFAULT_COMMIT_TEMPLATES,
  DEFAULT_SYNC_ON_CLOSE_TEMPLATE,
  DEFAULT_SYNC_TEMPLATE,
  pushRecentMessage,
  renderCommitTemplate,
} from "./git/commitMessage";
import {
  describePreviousRepo,
  isPreviousRepoDir,
  formatSize,
  parsePreviousRepo,
  reposToRemindAbout,
  PREVIOUS_GIT_PREFIX,
  type PreviousRepo,
} from "./git/previousRepos";
import { registerIcons } from "./ui/icons";
import {
  COMPANION_DOWNLOAD_APK_URI,
  COMPANION_GET_TERMUX_URI,
  COMPANION_OPEN_TERMUX_URI,
  COMPANION_RELEASES_URL,
  timeoutSecondsFor,
  NETWORK_WAIT_CAP_SECONDS,
  DIRECT_WAIT_GRACE_MS,
  NETWORK_ACTIONS,
  LONG_OPERATION_SECONDS,
  COMPANION_SETUP_URI,
  CLAIM_FILE,
  PAIRING_REFUSED_FILE,
  SETUP_FILE,
  PAIRING_FILE,
  PAIRING_WAIT_MS,
  bootstrapCommand,
  bootstrapCommandLocal,
  RUNNER_MIN_VERSION,
  RUNNER_SHIPPED_VERSION,
  COMPANION_MIN_VERSION,
  releaseTagUrl,
  RUNNER_OUTDATED_HINT,
  TERMUX_FDROID_URL,
  TERMUX_SITE_URL,
} from "./constants";
import { syncTickIsNear } from "./autoSchedule";
import { largeCommitArgs, largeCommitBody, largeCommitSummary, readLargeCommit } from "./git/largeCommit";
import { TFile, TFolder, type TAbstractFile } from "obsidian";
import { OperationLogModal } from "./ui/OperationLogModal";
import { SetupWizardModal } from "./ui/SetupWizard";
import { branchQuestion, intentFor, type SetupChoice, type SetupIntent, type SetupRoute } from "./ops/setupPlan";
import { buildLogBundle, logBundleName, LOG_NOTE_GLOB } from "./ops/logBundle";
import { lastProgressLine, progressForBundle } from "./ops/progressStream";
import {
  decideRepair,
  decideStaleLock,
  planRepair,
  summarizeFsckMissing,
  type RepairContext,
  type RepairStage,
  type RepairTriageFacts,
  countLines,
  hiddenPutBackLine,
  repairRefetchLine,
} from "./ops/repairJob";
import { checkPathLimits, proposeRename, type PathLimitIssue } from "./git/pathLimits";
import { parseBranchList, type BranchList } from "./git/branches";
import { BranchesModal } from "./ui/BranchesModal";
import {
  NGB_OUTPUT_VIEW,
  RunnerOutputView,
  type RunnerOutputPast,
  type RunnerOutputSnapshot,
} from "./ui/RunnerOutputView";
import {
  conflictColorVars,
  DEFAULT_COLORS,
  diffColorVars,
  sanitizeColorSet,
  type NgbColorSet,
} from "./ui/colors";
import type { InlineDiffUnit } from "./git/inlineDiff";

/** Non-device-specific, shareable UI preferences (safe to sync via data.json). */
interface SharedUiPrefs {
  showStatusBar: boolean;
  showRibbonIcon: boolean;
  /** Wrap long lines in the diff pane instead of scrolling horizontally. */
  wrapDiffLines: boolean;
  /** Draw the diff pane in two columns, old and new, when the pane is wide enough. */
  sideBySideDiff: boolean;
  /** Wrap long lines in the output panel's console field. Its own toggle, not
   * `wrapDiffLines`: a diff is code read in columns, a console is prose-ish
   * git output, and the user reading one has no reason to re-wrap the other. */
  wrapOutputLines: boolean;
  /** Render whitespace glyphs (· → ␍) in the diff pane. */
  showInvisibles: boolean;
  /**
   * Keep line-picking mode on when a diff pane is pointed at another file.
   *
   * Off by default: the picks are coordinates into the diff that was on
   * screen, so they cannot survive the move, and a mode left on greets the
   * next file with checkboxes nobody asked for.
   */
  keepLineSelection: boolean;
  /**
   * Spell the change out beside a file name in the status panel (`modified`,
   * `conflicted`, `deleted`).
   *
   * On by default, and only ever drawn on mobile, where there is no tooltip to
   * carry it. Cosmetic and about reading rather than about how much work this
   * device does, so it is shared through data.json like the other display
   * toggles.
   */
  showChangeWords: boolean;
  /**
   * Git signs in Obsidian's own file explorer: a letter beside a changed
   * file (M, A, D, U, !) and a dot on every folder holding one. On by default.
   * Cosmetic and about reading, so shared through data.json; the data behind
   * it is the status the panel already holds, so no device does extra work.
   */
  showExplorerSigns: boolean;
  /**
   * Name the file above the Git context menu's entries.
   *
   * On by default: a panel row truncates its name to one line and the file
   * explorer shows no path at all, so without it the menu offers "Discard
   * changes" over a file it never identifies. Off gives the menu back the two
   * or three rows a deep path costs, which on a short screen is the difference
   * between seeing the entries and scrolling for them.
   */
  showMenuHeader: boolean;
  /**
   * Open the output panel automatically only when enabled and the operation
   * outlasts the delay.
   */
  openOutputForLongOps: boolean;
  /**
   * What a changed line is compared by: whole words, or single characters.
   *
   * Cosmetic and about reading rather than about how much work this device
   * does, so it is shared through data.json like the other display toggles.
   */
  inlineDiffUnit: InlineDiffUnit;
  /** Conflict pane: show raw <<<<<<< markers with separate action rows. */
  showConflictMarkers: boolean;
  /**
   * Share editable templates across devices. Keep recent messages and their size
   * limit local.
   */
  commitTemplates: string[];
  /**
   * Seed defaults once per data.json so deleted templates stay deleted. Trigger
   * messages are device-local.
   */
  commitTemplatesSeeded: boolean;
  commitDateFormat: string;
  /** Render file lists as a folder tree (status + history panels). */
  treeView: boolean;
  /** Draw the branch graph in the history panel. Off by default. */
  historyGraph: boolean;
  /** The history panel lists every local branch, not only the current one. */
  historyAllBranches: boolean;
  /** The history panel also follows the branches of the remote. */
  historyRemotes: boolean;
  /**
   * Use the colours below instead of the theme's own. Off by default: the
   * pickers only appear (and the variables are only written) once it is on.
   */
  customColors: boolean;
  /** Custom colours per theme; only read while customColors is on. */
  colorsLight: NgbColorSet;
  colorsDark: NgbColorSet;
}
const DEFAULT_SHARED_PREFS: SharedUiPrefs = {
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
  colorsDark: { ...DEFAULT_COLORS.dark },
};

/**
 * Retain request details for diagnosis when the short error message omits Git's
 * output.
 */
export function failureDetail(result: BridgeResult): string | undefined {
  const err = result.error;
  if (!err) return undefined;
  const parts = [`${err.code}: ${err.message}`];
  // Labelled, because the two streams answer different questions and git puts
  // the reason in either one depending on the command.
  if (err.stdout !== undefined && err.stdout.trim() !== "") parts.push(`stdout:\n${err.stdout.trimEnd()}`);
  if (err.stderr !== undefined && err.stderr.trim() !== "") parts.push(`stderr:\n${err.stderr.trimEnd()}`);
  return parts.join("\n");
}

/**
 * What to say when `abort-merge` comes back failed.
 *
 * Pure, and exported for the test, because the interesting part is the decision
 * rather than the window: only git's own refusal earns the sparse explanation.
 * A SAFETY_BLOCKED or a REPO_MISSING has its own established rendering, and
 * telling someone to reapply sparse rules when the repository is simply gone is
 * worse than saying nothing.
 */
export function abortMergeFailure(result: BridgeResult): { offerReapply: boolean; lines: string[] } {
  const err = result.error;
  if (err?.code !== "GIT_FAILED") return { offerReapply: false, lines: [] };
  return {
    offerReapply: true,
    lines: [
      err.message,
      "The usual cause is a sparse checkout that has drifted from the index: aborting has to put the working tree back, and it cannot restore a file it is not allowed to materialise. Git's own output is below.",
      "Reapplying the sparse rules puts the two back in step, and the abort then normally succeeds on the next try. Nothing is deleted by it and no history is touched.",
    ],
  };
}

const MARKER_KEY = "active-op";
/**
 * Offer to resume after a restart. Always rescan before continuing because a
 * partially completed fetch may have changed the object store.
 */
const REPAIR_JOB_KEY = "repair-job";
const LAST_SYNC_KEY = "last-sync";
/** This device's typed commit messages (JSON array, newest first). */
const RECENT_COMMIT_MESSAGES_KEY = "recent-commit-messages";

/** The actions that need a remote. */
type RemoteAction = "sync" | "fetch" | "pull" | "push";
/** What to run once the remote that an action was missing is saved. */
interface RemoteResume {
  action: RemoteAction;
  run: () => void;
}

export default class NativeGitBridgePlugin extends Plugin {
  store!: DeviceLocalSettingsStore;
  deviceSettings!: DeviceLocalSettings;
  sharedPrefs: SharedUiPrefs = { ...DEFAULT_SHARED_PREFS };
  log!: OperationLog;
  client!: BridgeClient;
  lock!: OperationLock;
  statusBar: StatusBarController | null = null;
  private settingTab: NativeGitBridgeSettingTab | null = null;
  /**
   * The file explorer's signs: a lookup table rebuilt from every status, and
   * the controller that paints it onto rows it does not own. The table is
   * kept here rather than derived on demand because the explorer asks per
   * row, thousands of times on a real vault, and the status changes once.
   */
  private explorerSignTable: ExplorerSigns = {
    files: new Map(),
    predicted: new Map(),
    folders: new Map(),
    predictedFolders: new Set(),
  };
  /**
   * Keep events newer than the start of the last status request. Its result may
   * predate those changes.
   */
  private signPredictions: Predictions = new Map();
  explorerSigns = new ExplorerSignsController(
    this.app,
    () => this.explorerSignTable,
    () => this.sharedPrefs.showExplorerSigns
  );

  private activeCancel: CancelToken | null = null;
  /**
   * Preserve insertion order for overlapping reads. Queue cleanup must account
   * for every outstanding request.
   */
  /** The modification time of main.js last read, so an unchanged file is not read again. */
  private selfUpdateMtime = 0;
  /** The build on disk already announced or being reloaded into: once per build. */
  private selfUpdateSeen = "";
  private inFlight = new Map<
    string,
    {
      id: string;
      action: string;
      path: string | null;
      cancel: CancelToken;
      startedAt: number;
      /** The budget this request was given, so a wait can be read against it. */
      timeoutSeconds: number;
    }
  >();
  /**
   * How the last finished operation ended, for the output panel.
   *
   * Kept because that panel is usually opened AFTER something went wrong, and a
   * panel that says only "Idle" over the output of a failed sync leaves the
   * reader to guess whether the sync failed or never ran.
   */
  private lastVerdict: string | null = null;
  /** Which request the display slots below currently belong to. */
  private runningId: string | null = null;
  /**
   * The panel is showing a status nobody has read since the repository last
   * moved: an operation failed, timed out or was cancelled without bringing
   * fresh status back. Cleared the moment any status is absorbed.
   */
  private statusStale = false;
  private progressText: string | null = null;
  /** Human-readable step name while the multi-step repair runs, else null. */
  private repairJobStep: string | null = null;
  /**
   * What the runner said it is doing (newest progress-stream line), kept apart
   * from `progressText` so the state line stays short and stable while this
   * one changes with every step. The panels draw it on a reserved second line.
   */
  private progressDetail: string | null = null;
  /**
   * The newest line the runner has streamed for the request in flight, and the
   * id it belongs to. Kept as a field because the ticker that renders it is
   * synchronous and reading a file is not: the read is started from one tick
   * and shown by the next.
   */
  private liveProgress: { id: string; line: string } | null = null;
  private runningAction: string | null = null;
  /** Target path of the running action, when it is per-path (stage/unstage/discard file). */
  private runningPath: string | null = null;
  private lastStatus: {
    status: GitStatusSummary;
    sparse: SparseStateSummary;
    /** Submodules with their state (runner v18; empty without `.gitmodules`). */
    submodules?: SubmoduleInfo[];
    lastCommit?: { hash: string; date: string; subject: string };
    /** Display form, in the device's locale. NOT parseable: see below. */
    fetchedAt: string;
    /**
     * The same moment as a number. `fetchedAt` is a `toLocaleString()`, which
     * `Date.parse` reads back as NaN in most locales, so anything that has to
     * MEASURE the age needs its own field rather than re-parsing the label.
     */
    fetchedAtMs: number;
    /** git's prepared MERGE_MSG while a merge is being resolved. */
    mergeMsg?: string;
    mergeInProgress?: boolean;
    /** An unfinished rebase (started in Termux; nothing here starts one). */
    rebaseInProgress?: boolean;
    /** Repository footprint (runner v14): what the settings toggles reflect. */
    shallow?: boolean;
    partialFilter?: string;
    /**
     * Only credentials available in Termux can authenticate a fresh clone. Older
     * runners leave this unknown.
     */
    credsConfigured?: boolean;
  } | null = null;

  async onload(): Promise<void> {
    // ---- device-local settings (never synced through the vault) ----
    this.store = new DeviceLocalSettingsStore(getLocalStorageBackend(), this.resolveScopeId());
    this.deviceSettings = this.store.read();
    // The two roots, as this device last learned them (pairing file, then
    // every status): needed before the first round trip, because "does this
    // vault have a repository" is answered from the vault itself.
    this.rootOffset = parseRootOffset(this.deviceSettings);
    this.lastRunnerVersion = Number(this.store.getValue("last-runner-version") ?? 0) || 0;
    this.lastCompanionVersion = this.store.getValue("last-companion-version") ?? "";
    this.log = new OperationLog(this.store);
    // The manifest version is the same for every build between two releases;
    // the stamp is what tells which main.js this device is running.
    this.log.add("info", "plugin", `Loaded ${this.manifest.version}, build ${BUILD_STAMP}.`);

    // ---- shared, non-device-specific UI prefs only ----
    const data = (await this.loadData()) as Partial<SharedUiPrefs> | null;
    this.sharedPrefs = { ...DEFAULT_SHARED_PREFS, ...(data ?? {}) };
    // Colours end up in a style attribute, so whatever data.json holds is
    // merged over the defaults and anything that is not a hex value is dropped.
    this.sharedPrefs.colorsLight = sanitizeColorSet(this.sharedPrefs.colorsLight, "light");
    this.sharedPrefs.colorsDark = sanitizeColorSet(this.sharedPrefs.colorsDark, "dark");
    // Seed the default templates EXACTLY ONCE per data.json (the marker is
    // what says it happened): a user who later deletes them means it, and a
    // reseed on every load would resurrect them forever.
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
      (leaf: WorkspaceLeaf) =>
        new StatusView(leaf, {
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
          finishInProgressOp: (kind) =>
            kind === "merge" ? void this.cmdCommit() : void this.cmdContinueRebase(),
          abortInProgressOp: (kind) =>
            kind === "merge" ? void this.cmdAbortMerge() : void this.cmdAbortRebase(),
          cancel: () => void this.cmdCancel(),
          openFile: (p) => this.openRepoFile(p),
          openDiff: (p, group) => void this.openStatusDiff(p, group),
          openConflict: (p, pos) => void this.openConflict(p, pos),
          stage: (p) => void this.cmdStageFile(p),
          unstage: (p) => void this.cmdUnstageFile(p),
          discard: (p, group) => this.discardPath(p, group),
          syncState: () => {
            this.pushStatusToView();
            // Nothing read yet: find out whether there is a repository at
            // all, so an empty vault opens on Create / Clone and not on a
            // toolbar that can only fail.
            if (!this.lastStatus) void this.probeRepository();
          },
          panelShown: () => void this.refreshStatusIfStale(),
          openOutput: () => void this.openOutputPanel(),
          showChangeWords: () => this.sharedPrefs.showChangeWords,
          fileMenu: (p, group, pos) => {
            const menu = new Menu();
            this.buildGitMenu(menu, p, group);
            menu.showAtPosition(pos);
          },
          groupAction: (group, kind) => this.groupAction(group, kind),
          groupMenu: (group, pos) => {
            const menu = new Menu();
            this.buildGroupMenu(menu, group);
            menu.showAtPosition(pos);
          },
        })
    );

    this.registerView(
      NGB_HISTORY_VIEW,
      (leaf: WorkspaceLeaf) =>
        new HistoryView(leaf, {
          loadPage: (skip, limit) => this.loadRepoLogPage(skip, limit),
          openDiffAtCommit: (file, entry) => void this.openCommitDiff(file, entry),
          openFile: (p) => this.openRepoFile(p),
          // Long press / right click on a file row: the file-at-commit menu
          // (restore, view as of the commit, diff, history, copy): the same
          // answers the file-history panel gives for the same file.
          fileMenu: (file, entry, pos) => {
            const menu = new Menu();
            this.addMenuEntries(menu, {
              kind: "file-at-commit",
              path: file.path,
              hash: entry.hash,
              date: entry.date,
              subject: entry.subject,
              code: file.code,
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
            toggleAllBranches: () =>
              void this.setHistoryPref({ historyAllBranches: !this.sharedPrefs.historyAllBranches }),
            toggleRemotes: () => void this.setHistoryPref({ historyRemotes: !this.sharedPrefs.historyRemotes }),
            openBranches: () => this.cmdBranches(),
            merge: () =>
              this.historyMerge === null
                ? null
                : {
                    head: this.historyMerge.head,
                    mergeHead: this.historyMerge.mergeHead,
                    // The log's own count first: a status may be older than the
                    // merge, or not read at all. Null when neither knows.
                    conflicts:
                      this.historyMerge.conflicts ??
                      (this.lastStatus?.mergeInProgress ? this.lastStatus.status.conflicted.length : null),
                  },
          },
          // From the merge row: the panel may never have read a status, and
          // the conflicts are what the user came for.
          openStatusPanel: () => {
            void this.openStatusPanel();
            void this.cmdStatus(true);
          },
          rowsPerGroup: () => this.deviceSettings.rowsPerGroup,
        })
    );

    this.registerView(
      NGB_DIFF_VIEW,
      (leaf: WorkspaceLeaf) =>
        new DiffView(leaf, {
          loadDiff: (path, from, to, limitKb) => this.loadDiffText(path, from, to, limitKb),
          applyPatch: (patch, target, reverse) => this.applyHunkPatch(patch, target, reverse),
          confirmDiscard: (lines) =>
            new Promise<boolean>((resolve) => {
              new ConfirmModal(
                this.app,
                {
                  title: lines === 1 ? "Discard this line?" : `Discard ${lines} lines?`,
                  body: [
                    "The change is removed from the file itself. Unlike staging, this is not a move between the index and the working tree, and there is no opposite action that brings it back.",
                    "Obsidian's own version history may still have the text; git will not.",
                  ],
                  confirmLabel: "Discard",
                  danger: true,
                },
                (ok) => resolve(ok)
              ).open();
            }),
          confirmLargerDiff: (notice) =>
            new Promise<number | null>((resolve) => {
              new ConfirmModal(
                this.app,
                {
                  title: "Show the whole diff?",
                  body: overrideWarning(notice),
                  confirmLabel: notice.overrideLabel ?? "Show it",
                  icon: "file-diff",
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
          },
        })
    );

    this.registerView(
      NGB_FILE_HISTORY_VIEW,
      (leaf: WorkspaceLeaf) =>
        new FileHistoryView(leaf, {
          loadPage: (path, skip, limit) => this.loadFileLogPage(path, skip, limit),
          loadCommitDiff: (e) =>
            this.loadDiffText(e.pathAtCommit, `${e.hash}^`, e.hash),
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
          colors: () => this.diffColorVars(),
        })
    );

    this.registerView(
      NGB_FILE_AT_COMMIT_VIEW,
      (leaf: WorkspaceLeaf) =>
        new FileAtCommitView(leaf, {
          loadContent: (path, hash) => this.loadFileAtCommit(path, hash),
        })
    );

    this.registerView(
      NGB_OUTPUT_VIEW,
      (leaf: WorkspaceLeaf) =>
        new RunnerOutputView(leaf, {
          snapshot: (want) => this.outputSnapshot(want),
          cancel: () => void this.cmdCancel(),
          openStatusPanel: () => void this.openStatusPanel(),
          openHistoryPanel: () => void this.openHistoryPanel(),
          wrapLines: () => this.sharedPrefs.wrapOutputLines,
          toggleWrapLines: () =>
            this.setSharedPref({ wrapOutputLines: !this.sharedPrefs.wrapOutputLines }),
        })
    );

    this.registerView(
      NGB_CONFLICT_VIEW,
      (leaf: WorkspaceLeaf) =>
        new ConflictView(leaf, {
          readFile: (p) => this.readRepoTextFile(p),
          writeFile: (p, content) => this.writeRepoTextFile(p, content),
          stageFile: (p) => this.cmdStageFile(p),
          markersVisible: () => this.sharedPrefs.showConflictMarkers,
          showInvisibles: () => this.sharedPrefs.showInvisibles,
          wrapLines: () => this.sharedPrefs.wrapDiffLines,
          inlineUnit: () => this.sharedPrefs.inlineDiffUnit,
          colors: () => this.conflictColorVars(),
        })
    );

    // A theme switch changes which colour set applies; the open panes have the
    // other theme's values written into their style attribute until told.
    this.registerEvent(this.app.workspace.on("css-change", () => this.refreshDiffPanes()));

    this.settingTab = new NativeGitBridgeSettingTab(this.app, this);
    this.addSettingTab(this.settingTab);
    this.registerCommands();
    this.registerFileMenu();
    this.explorerSigns.attach(this);

    this.app.workspace.onLayoutReady(() => {
      // Vault listeners go in here, not in onload: Obsidian fires `create`
      // for every existing file while the vault loads, and a listener
      // registered earlier counts the whole vault as edited on every start.
      this.registerVaultListeners();
      // The explorer exists only once the layout does; its first pass paints
      // whatever the last status left (nothing, on a fresh start).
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
  private watchOwnFiles(): void {
    const dir = this.manifest.dir;
    if (dir === undefined || dir === "") return;
    const main = `${dir}/main.js`;
    let soon: number | null = null;
    const check = (): void => void this.checkOwnBuild(main);
    const vault = this.app.vault as unknown as { on(name: string, cb: (path: unknown) => void): EventRef };
    this.registerEvent(
      vault.on("raw", (path) => {
        if (path !== main && path !== `${dir}/manifest.json`) return;
        // A store update writes three files and a pull many: wait until
        // they have stopped arriving.
        if (soon !== null) window.clearTimeout(soon);
        soon = window.setTimeout(check, 2000);
      })
    );
    this.register(() => {
      if (soon !== null) window.clearTimeout(soon);
    });
    this.registerInterval(window.setInterval(check, SELF_UPDATE_CHECK_SECONDS * 1000));
    check();
  }

  private async checkOwnBuild(main: string): Promise<void> {
    const adapter = this.app.vault.adapter;
    let text: string;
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
    // A reload into this very build already happened and the code still
    // runs another stamp: the file's banner and its code disagree (a
    // hand-edited or half-written main.js). Reloading again would loop.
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
    const frag = document.createDocumentFragment();
    const msg = document.createElement("div");
    msg.textContent = verdict.newer
      ? `Native Git Bridge was updated in this vault (build ${verdict.onDisk}); the one running is build ${verdict.running}. Reload it to use the new one.`
      : `The Native Git Bridge files in this vault are an older build (${verdict.onDisk}) than the one running (${verdict.running}), probably from a pull. Reloading runs the files in the vault.`;
    const btn = document.createElement("button");
    btn.textContent = "Reload plugin";
    frag.append(msg, btn);
    // 0: it stays until pressed or dismissed; a reload is the user's moment.
    const notice = new Notice(frag, 0);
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
  private selfStore(op: "get" | "set", value = ""): string | null {
    const app = this.app as unknown as {
      loadLocalStorage?: (key: string) => string | null;
      saveLocalStorage?: (key: string, value: string) => void;
    };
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
  private reloadSelfWhenIdle(build: string): void {
    const attempt = (): void => {
      if (this.selfUpdateSeen !== build) return;
      if (!mayReloadNow({ requestsInFlight: this.inFlight.size, operationActive: this.lock.active !== null })) {
        const t = window.setTimeout(attempt, 5000);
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
  private async reloadSelf(): Promise<void> {
    const plugins = (this.app as unknown as {
      plugins?: {
        loadManifests?: () => Promise<void>;
        disablePlugin(id: string): Promise<void>;
        enablePlugin(id: string): Promise<boolean>;
      };
    }).plugins;
    if (plugins === undefined) return;
    const id = this.manifest.id;
    this.log.add("info", "plugin", "Reloading to run the build on disk.");
    this.selfStore("set", this.selfUpdateSeen);
    try {
      await plugins.loadManifests?.();
      await plugins.disablePlugin(id);
      await plugins.enablePlugin(id);
    } catch (e) {
      new Notice(`Native Git Bridge could not reload itself: ${String(e)}. Restart Obsidian to use the new build.`);
    }
  }

  /**
   * Build the file menu synchronously from cached status. Opening it must not
   * wait for Termux.
   */
  private registerFileMenu(): void {
    this.registerEvent(
      this.app.workspace.on("file-menu", (menu, file) => {
        // The explorer hands over a VAULT path; every entry below asks the
        // runner about a REPOSITORY one. A vault file outside the repository
        // has no git entries to offer, so the menu stays as Obsidian built it.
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
  buildGitMenu(menu: Menu, path: string, known?: Group, kind: "file" | "folder" = "file"): void {
    if (!this.menusAvailable()) return;
    const v = validateRepoRelativePath(path);
    if (!v.ok) return;
    const p = v.normalized;
    // The panel knows which state a row represents; the file explorer does not
    // and falls back to inference from the last status it saw.
    const group = known ?? this.inferGroup(p);
    const scope: MenuScope =
      kind === "folder"
        ? { kind: "folder", path: p, group, count: this.pathsUnder(p, group).length }
        : { kind: "file", path: p, group };
    this.addMenuEntries(menu, scope);
  }

  /** Omit Copy path when the device's absolute repository root is unknown. */
  private absolutePathOf(rel: string): string | null {
    const root = this.vaultPathOnDevice();
    if (root === null) return null;
    return rel === "." ? root : `${root}/${rel}`;
  }

  /** Which panel group a path belongs to, from the last status the panel saw. */
  private inferGroup(p: string): Group {
    const st = this.lastStatus?.status;
    const under = (path: string) => path === p || path.startsWith(p + "/");
    if (st?.conflicted.some((e) => under(e.path))) return "conflicted";
    if (st?.unstaged.some((e) => under(e.path))) return "unstaged";
    if (st?.untracked.some(under)) return "untracked";
    if (st?.staged.some((e) => under(e.path))) return "staged";
    // Nothing known yet: treat it as stageable, which is what the file
    // explorer entry has always been for.
    return "unstaged";
  }

  /** Paths of a group at or under `base` (empty base = the whole group). */
  private pathsUnder(base: string, group: Group): string[] {
    return this.groupPaths(group).filter(
      (f) => base === "" || f === base || f.startsWith(base + "/")
    );
  }

  /**
   * Whether the Git menus are offered at all. On Android that follows the
   * device's master switch; a desktop has no such switch and offers them
   * whenever it can start git.
   */
  private menusAvailable(): boolean {
    return this.bridgeKind !== "none" && this.deviceSettings.enabledOnThisDevice;
  }

  /** How requests leave this device, in the few words the panel and the status window show. */
  private bridgeLabel(long: boolean): string {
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
  private bridgeReady(): boolean {
    const s = this.deviceSettings;
    if (this.bridgeKind === "direct") return s.enabledOnThisDevice;
    if (this.bridgeKind !== "companion") return false;
    return s.enabledOnThisDevice && s.termuxIntegrationEnabled && s.authToken !== "";
  }

  /** Turn the shared menu description into real Obsidian menu items. */
  private addMenuEntries(menu: Menu, scope: MenuScope): void {
    const single = scope.kind === "file";
    const path = scope.kind === "group" ? "" : scope.path;
    // Bulk targets exist only for the working-tree scopes; an at-commit menu
    // is always about one file and never reaches a bulk action.
    const targets = () =>
      scope.kind === "folder" || scope.kind === "group"
        ? this.pathsUnder(path, scope.group)
        : [path];
    const entries = buildMenuEntries(scope, {
      menuGitignore: this.deviceSettings.menuGitignore,
      menuSparse: this.deviceSettings.menuSparse,
      menuExclude: this.deviceSettings.menuExclude,
      ignored: single && this.isGitignored(path),
      sparseExcluded: single && this.isSparseExcluded(path),
      excluded: single && this.isExcluded(path),
      // The entry is only honest when the runner can serve it; 0 (never heard
      // from a runner) also stays silent rather than offering a refusal.
      untrack: this.lastRunnerVersion >= 14,
      remoteMappable:
        scope.kind === "file-at-commit" &&
        remoteFileUrl(this.lastRemoteUrl, scope.path, scope.hash) !== null,
      absolutePathAvailable: this.absolutePathOf(".") !== null,
    });
    // What the menu is about, above what it can do. A panel row truncates its
    // name to fit one line and the file explorer shows no path at all, so this
    // was the only surface offering "Discard changes" without naming the file.
    const head = this.sharedPrefs.showMenuHeader ? menuHeader(scope) : null;
    const submoduleMenu = scope.kind === "file" || scope.kind === "folder";
    if (head !== null) {
      menu.addItem((i) => {
        const frag = createFragment((f) => {
          const box = f.createDiv({ cls: "ngb-menu-head" });
          if (head.dir !== "") box.createDiv({ cls: "ngb-menu-head-dir", text: head.dir });
          box.createDiv({ cls: "ngb-menu-head-name", text: head.name });
        });
        i.setTitle(frag).setIsLabel(true);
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

  private runMenuAction(action: MenuAction, scope: MenuScope, targets: () => string[]): void {
    const path = scope.kind === "group" ? "." : scope.path;
    // The at-commit actions carry their commit in the scope and share nothing
    // with the group-based ones, so they exit before `group` is even read.
    if (scope.kind === "file-at-commit") {
      switch (action) {
        case "open-diff-at-commit":
          void this.openDiffPane({
            path: scope.path,
            from: `${scope.hash}^`,
            to: scope.hash,
            label: `${scope.hash.slice(0, 8)}^ → ${scope.hash.slice(0, 8)}`,
          });
          return;
        case "show-at-commit":
          void this.showFileAtCommit(scope.path, scope.hash, scope.date);
          return;
        case "restore-after-commit":
        case "restore-before-commit": {
          // The same confirmed route the file-history panel uses; the path AT
          // the commit doubles as the current path, which the confirmation
          // window names before anything is written. BEFORE is the parent
          // (`hash^`), which the runner's commit validation accepts.
          const before = action === "restore-before-commit";
          this.confirmRestore(scope.path, {
            hash: before ? `${scope.hash}^` : scope.hash,
            date: scope.date,
            author: "",
            subject: before ? `the state before: ${scope.subject}` : scope.subject,
            pathAtCommit: scope.path,
          });
          return;
        }
        case "open-history":
          void this.openFileHistoryPanel(scope.path);
          return;
        case "copy-remote-link": {
          // Rebuild the link without credentials. Copying avoids Android routing
          // the URL straight to an installed app.
          const url = remoteFileUrl(this.lastRemoteUrl, scope.path, scope.hash);
          if (url !== null) {
            void navigator.clipboard.writeText(url);
            new Notice("Remote link copied.");
          }
          return;
        }
        case "copy-path":
          void navigator.clipboard.writeText(scope.path);
          new Notice("Path copied.");
          return;
        case "copy-path-absolute":
          void navigator.clipboard.writeText(this.absolutePathOf(scope.path) ?? scope.path);
          new Notice("Absolute path copied.");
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
        // The menu's path is repository-relative; Obsidian's default-app
        // opener is not, and a file outside the vault has nothing to hand it.
        const inVault = this.vaultPathOf(path);
        if (inVault === null) new Notice(this.outsideVaultMessage(path));
        else this.openWithDefaultApp(inVault);
        return;
      }
      case "copy-path":
        void navigator.clipboard.writeText(path);
        new Notice("Path copied.");
        return;
      case "copy-path-absolute":
        void navigator.clipboard.writeText(this.absolutePathOf(path) ?? path);
        new Notice("Absolute path copied.");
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
  private confirmResolveMany(paths: string[], side: "ours" | "theirs"): void {
    if (paths.length === 0) return;
    new ConfirmModal(
      this.app,
      {
        title:
          side === "ours"
            ? "Keep the LOCAL version of these files?"
            : "Keep the REMOTE version of these files?",
        body: [
          ...paths.slice(0, 10),
          paths.length > 10 ? `…and ${paths.length - 10} more` : "",
          side === "ours"
            ? "The incoming remote changes to these files are discarded."
            : "Your local changes to these files are discarded.",
          `This runs one Termux round trip per file (${paths.length} in total).`,
        ].filter((l) => l !== ""),
        confirmLabel: side === "ours" ? "Keep local" : "Keep remote",
        danger: true,
      },
      async (ok) => {
        if (!ok) return;
        for (const p of paths) {
          const result = await this.runOperation("resolve-conflict", {
            path: p,
            side,
            protectedPaths: this.effectiveProtectedPaths(),
          });
          if (!result?.ok) break;
          this.absorbStatusData(result.data ?? {});
        }
        await this.cmdStatus(true);
      }
    ).open();
  }


  private lastAutoSyncMs = 0;
  /**
   * Track edits inside the repository but outside protected paths. Unpushed
   * commits also count as pending work.
   */
  private get editsSinceSync(): boolean {
    return this.editCount > this.editsSyncedUpTo;
  }
  /** Every qualifying vault event bumps this; a sync that pushed records where it stood when it STARTED. */
  private editCount = 0;
  private editsSyncedUpTo = 0;
  /** One log line per stretch of skipped ticks, not one per tick. */
  private periodicSkipLogged = false;

  /** The gate's evidence, from what the plugin already holds. */
  private autoSyncEvidence(): Parameters<typeof localWorkPending>[0] {
    const st = this.lastStatus?.status;
    return {
      editsSinceSync: this.editsSinceSync,
      status: st
        ? {
            ahead: st.ahead,
            staged: st.staged.length,
            unstaged: st.unstaged.length,
            untracked: st.untracked.length,
            conflicted: st.conflicted.length,
          }
        : null,
    };
  }

  /**
   * Ignore startup create events for existing files. Later changes feed both
   * automatic sync and explorer signs.
   */
  private registerVaultListeners(): void {
    const counts = (path: string): string | null => {
      const inRepo = this.repoPathOf(path);
      if (inRepo === null) return null;
      if (isPathProtected(inRepo, this.effectiveProtectedPaths())) return null;
      return inRepo;
    };
    const seen = (f: TAbstractFile, event: VaultEvent) => {
      const paths = event.kind === "rename" ? [event.path, event.oldPath] : [event.path];
      const inRepo = paths.map(counts);
      if (inRepo.every((p) => p === null)) return;
      this.editCount++;
      // Folders have no sign of their own; their files report themselves.
      if (f instanceof TFolder) return;
      const eligible = inRepo.map((p) => p !== null && !this.ignoredByRules(p));
      // A rename across the repository's edge, or into an ignored name, is
      // only the half of it git will see.
      let guess: VaultEvent | null = event;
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

  /** The confirmed half of the explorer table, for the predictions to check against. */
  private confirmedSignTable: Map<string, FileSign> = new Map();

  /** Rebuild the explorer's table from the last status and the predictions, and repaint. */
  private rebuildExplorerSigns(): void {
    this.explorerSignTable = computeExplorerSigns(this.lastStatus?.status, this.rootOffset, this.signPredictions);
    this.explorerSigns.schedule();
  }

  private statusPollId: number | null = null;

  /**
   * (Re)start the status auto-refresh timer (Settings → "Auto-refresh
   * status"). Fires only while the status panel exists, Obsidian is visible
   * and nothing is in flight: every refresh is a Termux round trip.
   */
  restartStatusPoll(): void {
    if (this.statusPollId !== null) {
      window.clearInterval(this.statusPollId);
      this.statusPollId = null;
    }
    const secs = Math.floor(this.deviceSettings.statusRefreshSeconds);
    if (!Number.isFinite(secs) || secs <= 0) return;
    this.statusPollId = window.setInterval(() => {
      void this.maybeAutoStatus();
    }, secs * 1000);
    this.registerInterval(this.statusPollId);
  }

  /** Refresh stale status when the panel regains focus. Apply a minimum interval when periodic refresh is disabled to avoid waking Termux on every tab switch. */
  private async refreshStatusIfStale(): Promise<void> {
    const s = this.deviceSettings;
    if (!this.bridgeReady()) return;
    if (this.lock.active || this.runningAction !== null) return;
    // Nothing read yet: the panel already says so and offers refresh. Asking
    // on its behalf here would fire a round trip on every fresh start.
    if (!this.lastStatus) return;
    const configured = Math.floor(s.statusRefreshSeconds);
    const maxAgeMs = (Number.isFinite(configured) && configured > 0 ? configured : 60) * 1000;
    const age = Date.now() - this.lastStatus.fetchedAtMs;
    if (!Number.isFinite(age) || age < maxAgeMs) return;
    await this.cmdStatus(true);
  }

  private async maybeAutoStatus(): Promise<void> {
    const s = this.deviceSettings;
    if (!this.bridgeReady()) return;
    if (document.visibilityState === "hidden") return;
    if (this.lock.active || this.runningAction !== null) return;
    if (this.app.workspace.getLeavesOfType(NGB_STATUS_VIEW).length === 0) return;
    // The periodic sync is due in the same moment: it reads the status itself,
    // and a status sent just ahead of it is out of date once the sync commits.
    if (syncTickIsNear(Date.now(), this.nextPeriodicSyncAt, this.lastPeriodicSyncTickAt)) return;
    await this.cmdStatus(true);
  }

  private periodicSyncId: number | null = null;
  private nextPeriodicSyncAt: number | null = null;
  private lastPeriodicSyncTickAt: number | null = null;

  /** Restart the periodic timer when its setting changes. */
  restartPeriodicSync(): void {
    if (this.periodicSyncId !== null) {
      window.clearInterval(this.periodicSyncId);
      this.periodicSyncId = null;
    }
    this.nextPeriodicSyncAt = null;
    const minutes = Math.floor(this.deviceSettings.periodicSyncMinutes);
    if (!Number.isFinite(minutes) || minutes <= 0) return;
    const everyMs = minutes * 60_000;
    this.nextPeriodicSyncAt = Date.now() + everyMs;
    this.periodicSyncId = window.setInterval(() => {
      this.lastPeriodicSyncTickAt = Date.now();
      this.nextPeriodicSyncAt = this.lastPeriodicSyncTickAt + everyMs;
      void this.maybeAutoSync("periodic");
    }, everyMs);
    this.registerInterval(this.periodicSyncId);
  }

  private registerAutomaticActions(): void {
    this.restartStatusPoll();
    this.restartPeriodicSync();
    // Trigger sync on blur while Android still allows a foreground launch. Use
    // visibilitychange as a fallback and suppress duplicate requests within the minimum
    // interval.
    this.registerDomEvent(window, "blur", () => this.onLeavingForeground("blur"));
    this.registerDomEvent(document, "visibilitychange", () => {
      if (document.visibilityState === "hidden") this.onLeavingForeground("hide");
      else void this.onReturnToForeground();
    });
  }

  /** Obsidian is losing the screen: sync-on-close, if the user has it on. */
  private onLeavingForeground(moment: "blur" | "hide"): void {
    if (!this.deviceSettings.autoSyncOnClose) return;
    void this.queueSyncAndForget(moment);
  }

  /**
   * On return from Termux, check for a completed install without repeating
   * startup prompts.
   */
  private async onReturnToForeground(): Promise<void> {
    if (this.deviceSettings.authToken !== "") return;
    await this.tryImportPairing();
  }

  private async maybeAutoSync(reason: string): Promise<void> {
    const s = this.deviceSettings;
    if (!this.bridgeReady()) return;
    if (this.lock.active) return;
    const minGap = s.minAutoSyncIntervalMinutes * 60_000;
    if (Date.now() - this.lastAutoSyncMs < minGap) return;
    if (!this.autoActionAllowed()) return;
    // Nothing local to send means no round trip. Decided
    // from what is already known: vault edits since the last sync and the
    // last status: never by asking git, which is the cost being avoided.
    if (!localWorkPending(this.autoSyncEvidence())) {
      if (!this.periodicSkipLogged) {
        this.periodicSkipLogged = true;
        this.log.add("info", "auto", `Automatic sync (${reason}) skipped: nothing local to send. Further skips are not logged until a sync runs.`);
      }
      return;
    }
    this.periodicSkipLogged = false;
    this.lastAutoSyncMs = Date.now();
    // The first automatic commit for a remote is the one that can go wrong
    // for good: ask the remote before making it. One extra round trip, once.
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
  private async queueSyncAndForget(moment: "blur" | "hide" = "hide"): Promise<void> {
    const s = this.deviceSettings;
    if (!this.bridgeReady()) return;
    // Our own operations put the companion over the window and take focus
    // away for a moment; that blur is not the user leaving.
    if (this.lock.active) return;
    const minGap = s.minAutoSyncIntervalMinutes * 60_000;
    if (Date.now() - this.lastAutoSyncMs < minGap) return;
    // Same gate as the periodic sync: a request with nothing to send would
    // only be executed on the way BACK (see the setting's description), and
    // would then push nothing.
    if (!localWorkPending(this.autoSyncEvidence())) return;
    // One request, because nobody waits for its answer: the whole sync when
    // this device may do all of it, otherwise the single step it may do.
    const action = singleRequestFor(this.allowedSteps(true));
    if (action === null) return;
    this.lastAutoSyncMs = Date.now();
    try {
      const args: Record<string, unknown> = { protectedPaths: this.effectiveProtectedPaths() };
      if (action === "sync" || action === "commit") {
        args["message"] = this.renderedSlotMessage("sync-on-close");
        Object.assign(args, largeCommitArgs(this.deviceSettings, false));
      }
      const req = createRequest(action, args, s.authToken, s.opTimeoutSeconds);
      // Trigger while Android still considers Obsidian visible, then write the
      // request. A failed write leaves an empty queue. Quiet mode avoids
      // bringing Obsidian back to the foreground.
      this.makeTransport().trigger(req.id, { quiet: true });
      await this.client.submit(req);
      this.log.add("info", "auto", `Sync-on-close request ${req.id} queued on ${moment} (fire and forget).`);
    } catch (e) {
      this.log.add("warn", "auto", `Sync-on-close queueing failed: ${String(e)}`);
    }
  }

  onunload(): void {
    // Stop any in-flight polling; a dispatched Termux command may still finish
    // and write its result file, which is reconciled on next startup. No
    // listener, server or background service remains.
    this.activeCancel?.cancel();
  }

  // --------------------------------------------------------------- messaging

  /** Whether the Git panel is on screen right now (open and not behind another tab). */
  statusPanelVisible(): boolean {
    return this.app.workspace.getLeavesOfType(NGB_STATUS_VIEW).some((leaf) => {
      const el = (leaf.view as { containerEl?: HTMLElement } | undefined)?.containerEl;
      return el !== undefined && el.isConnected && el.offsetParent !== null;
    });
  }

  /**
   * Avoid duplicating the visible panel's staging feedback. Always record the
   * result in the log.
   */
  private notifyStaging(message: string): void {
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
  private notify(message: string): void {
    const mode = this.deviceSettings.notificationMode;
    this.log.add("info", "notify", message);
    if (mode === "notice") new Notice(message);
    else if (mode === "status-only") {
      this.progressText = message;
      this.updateProgressInView(message);
      window.setTimeout(() => {
        if (this.progressText === message) {
          this.progressText = null;
          this.updateProgressInView(null);
        }
      }, 4000);
    }
    // "log-only": nothing else to do.
  }

  /** Result window for a SUCCESSFUL operation: shown only when enabled. */
  private reportSuccess(title: string, lines: string[], stdout?: string): void {
    if (this.deviceSettings.showSuccessModals) {
      new ResultModal(this.app, title, lines, { stdout }).open();
    } else {
      this.notify(`${title}: ${lines[0] ?? "done"}`);
      if (stdout) this.log.add("info", "result", title, stdout);
    }
  }

  // ------------------------------------------------------------------ setup

  private resolveScopeId(): string {
    const appId = (this.app as unknown as { appId?: string }).appId;
    if (typeof appId === "string" && appId.length > 0) return appId;
    // Fallback: persist a random UUID under a vault-name-scoped global key.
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

  private makeRuntimeFS(): RuntimeFS {
    const adapter = this.app.vault.adapter;
    return {
      exists: (p) => adapter.exists(p),
      read: (p) => adapter.read(p),
      write: (p, d) => adapter.write(p, d),
      mkdir: (p) => adapter.mkdir(p),
      remove: (p) => adapter.remove(p),
      listFiles: async (p) => (await adapter.list(p)).files,
    };
  }

  private async startupChecks(): Promise<void> {
    this.refreshStatusBarIdle();
    this.warnIfObsidianGitEnabledOnAndroid();
    await this.readSetupIntent();
    await this.tryImportPairing();
    await this.reconcileAfterRestart();
    this.offerInterruptedRepair();
    // Fresh install: nothing works yet and nothing explains why. Show the
    // guide once (device-local flag), and only on Android, where the bridge
    // can actually exist.
    if (
      Platform.isAndroidApp &&
      !this.deviceSettings.authToken &&
      !this.store.getValue("setup-guide-shown")
    ) {
      this.store.setValue("setup-guide-shown", "1");
      this.openSetupGuide("First run: this device is not set up yet.");
    }
    // Disk that nobody asked for, in a folder nobody opens: worth one line a day.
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
  private autoActionAllowed(): boolean {
    const s = this.deviceSettings;
    try {
      if (s.wifiOnly) {
        const conn = (navigator as unknown as { connection?: { type?: string } }).connection;
        if (conn?.type && conn.type !== "wifi") return false;
      }
    } catch {
      /* API unavailable: do not block */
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
  private isObsidianGitActiveOnDevice(): boolean {
    const plugins = (this.app as unknown as {
      plugins?: { enabledPlugins?: Set<string> };
    }).plugins;
    if (!plugins?.enabledPlugins?.has("obsidian-git")) return false;
    let disabled: string | null = null;
    try {
      const load = (this.app as unknown as {
        loadLocalStorage?: (key: string) => string | null;
      }).loadLocalStorage;
      if (typeof load === "function") disabled = load.call(this.app, "obsidian-git:pluginDisabled");
    } catch {
      /* fall through */
    }
    if (disabled === null || disabled === undefined) {
      try {
        disabled = window.localStorage.getItem("obsidian-git:pluginDisabled");
      } catch {
        /* unavailable */
      }
    }
    return disabled !== "true";
  }

  private warnIfObsidianGitEnabledOnAndroid(): void {
    if (!Platform.isAndroidApp) return;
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
          "Native Git Bridge will never disable another plugin automatically.",
        ],
        confirmLabel: "Don't warn again on this device",
        icon: "bell-off",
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
  private async tryImportPairing(): Promise<void> {
    const adapter = this.app.vault.adapter;
    const path = `${this.app.vault.configDir}/plugins/${this.manifest.id}/runtime/${PAIRING_FILE}`;
    try {
      if (!(await adapter.exists(path))) return;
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
          termuxIntegrationEnabled: true,
        });
        this.rootOffset = parseRootOffset(this.deviceSettings);
        try {
          await adapter.remove(path);
        } catch {
          /* best effort */
        }
        // The installer consumes the setup intent itself; this covers an
        // installer old enough not to know the file.
        try {
          const intent = `${this.app.vault.configDir}/plugins/${this.manifest.id}/runtime/${SETUP_FILE}`;
          if (await adapter.exists(intent)) await adapter.remove(intent);
        } catch {
          /* best effort */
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
              "Replace it only if you re-ran the installer on purpose.",
            ],
            confirmLabel: "Replace token",
            danger: true,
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
  private async learnProfileId(result: BridgeResult): Promise<void> {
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
  pairingPollMs = 500;
  pairingWaitMs = PAIRING_WAIT_MS;

  /**
   * repoInVault accepts only a descendant. Pairing an ancestor requires explicit
   * paths in the Termux installer.
   */
  async cmdPairThisVault(opts: { repoInVault?: string; quiet?: boolean } = {}): Promise<boolean> {
    if (!Platform.isAndroidApp) {
      new Notice("Native Git Bridge works on Android only (it delegates git to Termux).");
      return false;
    }
    const adapter = this.app.vault.adapter;
    const root = new RuntimePaths(this.app.vault.configDir).root;
    const claimPath = `${root}/${CLAIM_FILE}`;
    const pairingPath = `${root}/${PAIRING_FILE}`;
    const refusedPath = `${root}/${PAIRING_REFUSED_FILE}`;
    let repoInVault = "";
    if (opts.repoInVault !== undefined) {
      const choice = this.checkRepoFolderChoice(opts.repoInVault);
      if (!choice.ok) {
        new ResultModal(this.app, "That folder cannot be the repository", [choice.reason], { isError: true }).open();
        return false;
      }
      repoInVault = choice.offset;
    }
    // The folder has to exist before the runner looks: adoption creates
    // nothing, by design, and the plugin is the half that lives in the vault.
    // Until the pairing answer arrives the offset is a proposal, so it is
    // applied to this plugin's own path model only once Termux has echoed it.
    const gitDir = repoInVault ? `${repoInVault}/.git` : ".git";
    let needsRepo: boolean;
    try {
      if (repoInVault && !(await adapter.exists(repoInVault))) await adapter.mkdir(repoInVault);
      // A vault that is not a repository yet has to say so: the runner pairs a
      // directory without a repository ONLY when it was asked to, and the
      // resulting profile can then answer nothing but "create one" / "clone one".
      needsRepo = !(await adapter.exists(gitDir));
    } catch (e) {
      new ResultModal(this.app, "Pairing failed", [`The repository folder could not be prepared: ${String(e)}`], {
        isError: true,
      }).open();
      return false;
    }
    try {
      await this.client.ensureRuntimeDirs();
      // An answer to an earlier attempt is not an answer to this one.
      if (await adapter.exists(refusedPath)) await adapter.remove(refusedPath);
      await adapter.write(
        claimPath,
        JSON.stringify(
          {
            createdAt: new Date().toISOString(),
            vault: this.app.vault.getName(),
            bootstrap: needsRepo,
            ...(repoInVault ? { repoInVault } : {}),
          },
          null,
          2
        )
      );
    } catch (e) {
      new ResultModal(this.app, "Pairing failed", [`The pairing request could not be written: ${String(e)}`], {
        isError: true,
      }).open();
      return false;
    }
    this.log.add("info", "pairing", "Pairing request written; asking Termux to pick it up.");
    // A synthetic id: there is no request file, the runner is simply woken up.
    this.makeTransport().trigger(`r-${new Date().toISOString().replace(/[-:]/g, "").replace(/\.\d+Z$/, "Z")}-pair`);
    new Notice("Asked Termux to pair this vault…");

    const deadline = Date.now() + this.pairingWaitMs;
    for (;;) {
      await new Promise((r) => window.setTimeout(r, this.pairingPollMs));
      if (await adapter.exists(pairingPath)) {
        await this.tryImportPairing();
        if (this.deviceSettings.authToken) {
          try {
            if (await adapter.exists(claimPath)) await adapter.remove(claimPath);
          } catch {
            /* best effort */
          }
          if (!opts.quiet) {
            new ResultModal(this.app, "This vault is paired", [
              `Profile: ${this.deviceSettings.profileId || "(unnamed)"}`,
              "Termux answered with a token of its own for this vault. Other vaults keep their own profiles and tokens.",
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
            "Nothing was changed. Set up repository offers the ways out: create a repository here, clone one, or choose another folder.",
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
        "If nothing happens: Termux must be installed and the runner already set up once (the install command below does that), and the companion app needs its RUN_COMMAND permission.",
      ],
      {
        isError: true,
        actions: [
          {
            label: "Copy command & open Termux",
            cta: true,
            keepOpen: true,
            onClick: () => this.copyCommandAndOpenTermux(),
          },
        ],
      }
    ).open();
    return false;
  }

  /**
   * Distinguish an unanswered pairing request from a refusal that omitted the
   * reason.
   */
  private async readPairingRefusal(path: string): Promise<string | null> {
    const adapter = this.app.vault.adapter;
    try {
      if (!(await adapter.exists(path))) return null;
      const raw = await adapter.read(path);
      await adapter.remove(path);
      let message = "";
      try {
        const parsed: unknown = JSON.parse(raw);
        const m = (parsed as { message?: unknown } | null)?.message;
        if (typeof m === "string" && m.length <= 300) message = m.trim();
      } catch {
        /* an unreadable refusal is still a refusal */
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
  async listPreviousRepos(): Promise<PreviousRepo[]> {
    const root = new RuntimePaths(this.app.vault.configDir).root;
    const out: PreviousRepo[] = [];
    try {
      const listing = await this.app.vault.adapter.list(root);
      for (const f of listing.files) {
        const name = f.slice(f.lastIndexOf("/") + 1);
        if (!name.startsWith(PREVIOUS_GIT_PREFIX) || !name.endsWith(".json")) continue;
        const parsed = parsePreviousRepo(await this.app.vault.adapter.read(f));
        if (parsed) out.push(parsed);
      }
    } catch {
      /* no runtime folder yet, or unreadable */
    }
    return out.sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  }

  /**
   * Remind at most once a day about a hidden backup until the user decides to
   * keep it.
   */
  private async remindAboutPreviousRepos(): Promise<void> {
    const repos = await this.listPreviousRepos();
    if (repos.length === 0) return;
    // Suppress deletion prompts while the new checkout shows missing files.
    // After a failed partial clone the backup may be the only complete copy.
    if (
      this.footprintState()?.partial === true &&
      (this.lastStatus?.status.unstaged.some((e) => e.worktree === "D") ?? false)
    ) {
      return;
    }
    const s = this.deviceSettings;
    const due = reposToRemindAbout(repos, {
      lastRemindedAt: s.previousRepoRemindedAt,
      dismissed: s.previousRepoDismissed,
    });
    if (due.length === 0) return;
    await this.updateDeviceSettings({ previousRepoRemindedAt: Date.now() });
    this.showPreviousRepoModal(due, "A previous repository is still taking up space");
  }

  /** The reminder and the settings entry share one window. */
  showPreviousRepoModal(repos: PreviousRepo[], title: string): void {
    const root = new RuntimePaths(this.app.vault.configDir).root;
    const total = repos.reduce((n, r) => n + r.sizeKb, 0);
    const lines = [
      repos.length === 1
        ? "Re-cloning this vault put the repository it replaced aside instead of deleting it, because it may hold commits that exist nowhere else."
        : `Re-cloning this vault put ${repos.length} earlier repositories aside instead of deleting them.`,
      "",
      ...repos.map((r) => `${r.dir} - ${describePreviousRepo(r)}${r.lastCommit ? `, last: ${r.lastCommit}` : ""}`),
      "",
      `Total: ${formatSize(total)}, in ${root}/`,
      "",
      "Keeping it costs only disk. Deleting it is final: any commit that exists only there goes with it. To look inside first, in Termux:",
      `git -C <vault> remote add previous <vault>/${root}/${repos[0]?.dir ?? ""}`,
      "git -C <vault> fetch previous     # then browse previous/<branch>",
    ];
    const actions: ResultModalAction[] = [
      {
        label: repos.length === 1 ? "Delete it" : "Delete all of them",
        onClick: () => this.confirmDeletePreviousRepos(repos),
      },
      {
        label: "Keep, remind me tomorrow",
        cta: true,
        onClick: () => undefined,
      },
      {
        label: "Keep, stop reminding",
        onClick: () => {
          void this.updateDeviceSettings({
            previousRepoDismissed: [
              ...this.deviceSettings.previousRepoDismissed,
              ...repos.map((r) => r.dir),
            ],
          });
          this.notify("The old repository stays; no more reminders about it.");
        },
      },
    ];
    new ResultModal(this.app, title, lines, { actions }).open();
  }

  private confirmDeletePreviousRepos(repos: PreviousRepo[]): void {
    const total = repos.reduce((n, r) => n + r.sizeKb, 0);
    const commits = repos.reduce((n, r) => n + r.commits, 0);
    new ConfirmModal(
      this.app,
      {
        title: "Delete the old repository?",
        body: [
          `${repos.length === 1 ? "One repository" : `${repos.length} repositories`}, ${formatSize(total)}, ${commits} commit${commits === 1 ? "" : "s"} in total.`,
          "Only the history goes: your notes are the files in the vault and are not touched.",
          "This cannot be undone from here. Any commit that exists only in this copy, anything never pushed, is gone with it.",
        ],
        confirmLabel: "Delete permanently",
        icon: "trash",
        danger: true,
      },
      async (confirmed) => {
        if (!confirmed) return;
        const root = new RuntimePaths(this.app.vault.configDir).root;
        const failed: string[] = [];
        for (const r of repos) {
          try {
            // rmdir(recursive) rather than the trash: this IS the copy that was
            // kept for safety, and moving it to the trash would only move the
            // disk usage somewhere the user looks at even less often.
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
  private pairActions(): ResultModalAction[] {
    return [
      {
        label: "Pair this vault",
        cta: true,
        keepOpen: true,
        onClick: () => void this.cmdPairThisVault(),
      },
      {
        label: "Pair with a folder inside the vault…",
        keepOpen: true,
        onClick: () => this.promptPairWithFolder(),
      },
      {
        label: "The repository is a folder above this vault…",
        keepOpen: true,
        onClick: () => this.promptPairWithParent(),
      },
    ];
  }

  /**
   * For a repository above the vault, let the installer confirm both paths in
   * one terminal session.
   */
  /** Folders between this vault and its repository per a pending setup intent; 0 when none. */
  private setupIntentAbove = 0;

  /**
   * A setup intent survives a restart on disk (the installer removes it once
   * it has paired), and the install commands derive the vault's path from it
   * until then, so it is read back on load.
   */
  private async readSetupIntent(): Promise<void> {
    const path = `${new RuntimePaths(this.app.vault.configDir).root}/${SETUP_FILE}`;
    try {
      if (!(await this.app.vault.adapter.exists(path))) return;
      const n = (JSON.parse(await this.app.vault.adapter.read(path)) as { repoAbove?: unknown }).repoAbove;
      if (typeof n === "number" && Number.isInteger(n) && n >= 1 && n <= 8) this.setupIntentAbove = n;
    } catch {
      /* unreadable or malformed: no intent */
    }
  }

  private promptPairWithParent(): void {
    new CommitMessageModal(
      this.app,
      {
        title: "Where is the repository?",
        placeholder: "1 = the folder that contains this vault",
        submitLabel: "Continue",
        initial: "1",
      },
      (raw) => {
        if (raw === null) return;
        const levels = parseInt(raw.trim(), 10);
        if (!Number.isFinite(levels) || levels < 1 || levels > 8) {
          new ResultModal(this.app, "That is not a folder count", [
            "Enter how many folders up the repository's root is: 1 means the folder that directly contains this vault, 2 the one above that, and so on (at most 8).",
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
  private promptParentClone(levels: number): void {
    new CommitMessageModal(
      this.app,
      {
        title: "Clone a remote into it?",
        placeholder: "https://github.com/you/project.git, or leave empty",
        submitLabel: "Continue",
        initial: "",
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
              "Decline to keep the whole repository checked out on this device.",
            ],
            confirmLabel: "Hide the rest",
            icon: "check",
          },
          (hide) => this.confirmParentIntent(levels, verdict.url, hide)
        ).open();
      }
    ).open();
  }

  private confirmParentIntent(levels: number, cloneUrl: string, hideOutside: boolean): void {
    const where = levels === 1 ? "the folder that contains this vault" : `the folder ${levels} levels above this vault`;
    const body = [
      `Git will work in ${where}, and this vault is one folder inside it. Files of the repository outside the vault are shown in the Git panel and can be staged and committed, but Obsidian cannot open them.`,
      cloneUrl
        ? `${redactRemoteUrl(cloneUrl)} is cloned into it during the install, in Termux; a username and password prompt appears there if the remote needs one, and what you enter is saved for this repository.${hideOutside ? " Afterwards everything outside the vault is hidden on this device." : ""}`
        : "No remote: the repository is created or cloned from here afterwards.",
      "Next: paste the install command into Termux. It shows both folders and asks you to confirm them before pairing; nothing is changed until you do.",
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
  private async writeSetupIntent(repoAbove: number, cloneUrl = "", hideOutside = false): Promise<void> {
    await this.writeIntentFile({
      createdAt: new Date().toISOString(),
      vault: this.app.vault.getName(),
      repoAbove,
      ...(cloneUrl ? { cloneUrl } : {}),
      ...(hideOutside ? { hideOutside: true } : {}),
    });
  }

  /** Write the intent in the selected vault before showing the installer command. */
  private async writeIntentFile(intent: SetupIntent): Promise<boolean> {
    const root = new RuntimePaths(this.app.vault.configDir).root;
    this.setupIntentAbove = intent.repoAbove;
    try {
      await this.client.ensureRuntimeDirs();
      await this.app.vault.adapter.write(`${root}/${SETUP_FILE}`, JSON.stringify(intent, null, 2));
    } catch (e) {
      new ResultModal(this.app, "Could not prepare the pairing", [String(e)], { isError: true }).open();
      return false;
    }
    const what = intent.cloneUrl
      ? `clone ${redactRemoteUrl(intent.cloneUrl)}${intent.branch ? ` (${intent.branch})` : ""}`
      : intent.create
        ? "create a repository"
        : "pair only";
    const where =
      intent.repoAbove > 0
        ? `the repository is ${intent.repoAbove} folder(s) above this vault`
        : intent.repoInVault
          ? `the repository is ${intent.repoInVault}/ inside this vault`
          : "the vault is the repository";
    this.log.add("info", "pairing", `Setup intent written: ${where}, ${what}${intent.hideOutside ? ", hide the rest" : ""}; the installer will do it.`);
    const lines = [
      "Copy the install command and paste it into Termux. It installs or updates the runner, finds this vault, shows the repository folder and the vault folder, and asks you to confirm them.",
      intent.cloneUrl
        ? "It then clones the remote right there: answer the username and password prompt if one appears, and pick a branch if the repository has several. What this vault already holds is kept and staged, not committed."
        : intent.create
          ? "It then creates the repository. What this vault already holds is staged, not committed; your first sync commits it."
          : "When it finishes, come back here: the pairing is imported by itself, and Set up offers Clone or Create.",
    ];
    const actions: ResultModalAction[] = [
      {
        label: "Copy command & open Termux",
        cta: true,
        keepOpen: true,
        onClick: () => this.copyCommandAndOpenTermux(),
      },
    ];
    if (this.installCommandLocal() !== null) {
      actions.push({
        label: "Copy offline command",
        keepOpen: true,
        onClick: () => this.copyLocalCommandAndOpenTermux(),
      });
    }
    new ResultModal(this.app, "One paste in Termux", lines, { actions }).open();
    return true;
  }

  /**
   * The paste route saves the setup intent for Termux. Direct setup can pair the
   * vault immediately.
   */
  async runSetupChoice(choice: SetupChoice, route: SetupRoute): Promise<void> {
    if (this.bridgeKind === "direct" && this.desktop !== null) {
      await this.runDesktopSetupChoice(choice);
      return;
    }
    if (route === "paste") {
      await this.writeIntentFile(intentFor(choice, this.app.vault.getName(), new Date()));
      return;
    }
    if (this.deviceSettings.authToken === "") {
      const paired = await this.cmdPairThisVault({
        ...(choice.layout === "inside" ? { repoInVault: choice.inside } : {}),
        quiet: true,
      });
      if (!paired) return;
    }
    if (choice.mode === "create") {
      await this.runInitDirect();
      return;
    }
    const branch = await this.chooseBranch(choice.url);
    if (branch === null) return;
    await this.runClone(choice.url, false, choice.lightweight ? "blob:none" : undefined, branch);
  }

  /**
   * Ask only when several branches are available. An omitted branch follows the
   * remote default. Null means cancellation.
   */
  private async chooseBranch(url: string): Promise<string | null> {
    const needs = ACTION_MIN_RUNNER.get("remote-branches") ?? 0;
    if (this.lastRunnerVersion > 0 && this.lastRunnerVersion < needs) return "";
    const result = await this.runOperation("remote-branches", { url });
    if (!result?.ok) return "";
    const branches = (result.data?.branches ?? "").split("\n").filter((b) => b.trim() !== "");
    const q = branchQuestion(branches, result.data?.defaultBranch ?? "");
    if (!q.ask) return "";
    return new Promise<string | null>((resolve) => {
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
            },
          })),
          onDismiss: () => {
            if (!answered) resolve(null);
          },
        }
      ).open();
    });
  }

  /**
   * The wizard's answer on a computer: the layout is saved for this device,
   * git looks again there, and a repository it finds is used as it is;
   * otherwise it is created or cloned there.
   */
  private async runDesktopSetupChoice(choice: SetupChoice): Promise<void> {
    const layout: DesktopLayout =
      choice.layout === "above"
        ? { kind: "above", levels: choice.above }
        : choice.layout === "inside"
          ? { kind: "inside", folder: choice.inside }
          : { kind: "vault" };
    this.store.setValue(DESKTOP_LAYOUT_KEY, JSON.stringify(layout));
    this.desktop!.forget();
    this.rootOffset = parseRootOffset({ vaultInRepo: "", repoInVault: layout.kind === "inside" ? layout.folder : "" });
    this.lastStatus = null;
    const facts = await this.desktop!.discover();
    this.log.add("info", "pairing", `Repository place on this computer: ${JSON.stringify(layout)} (${facts.repoDir || "none yet"})`);
    if (facts.repoDir !== "") {
      new Notice(`There is a repository there already (${facts.repoDir}); this vault now uses it.`);
      await this.cmdStatus(false, false);
      return;
    }
    if (choice.mode === "create") {
      await this.runInitDirect();
      return;
    }
    const branch = await this.chooseBranch(choice.url);
    if (branch === null) return;
    await this.runClone(choice.url, false, choice.lightweight ? "blob:none" : undefined, branch);
  }

  /** Where this computer keeps its repository, in words, for the setup window. */
  private desktopLayoutLine(): string {
    const l = parseDesktopLayout(this.store.getValue(DESKTOP_LAYOUT_KEY));
    switch (l.kind) {
      case "auto":
        return "Where the repository is: the nearest one above this vault, the vault's own included (not chosen yet).";
      case "vault":
        return "Where the repository is: this vault.";
      case "above":
        return l.levels === 1
          ? "Where the repository is: the folder that contains this vault."
          : `Where the repository is: ${l.levels} folders above this vault.`;
      case "inside":
        return `Where the repository is: the folder ${l.folder} inside this vault.`;
    }
  }

  /** Create the repository on `main`, the vault's files staged and nothing committed. */
  private async runInitDirect(): Promise<void> {
    const result = await this.runOperation("init-repo", {
      branch: "main",
      initialCommit: false,
      stageExisting: true,
      protectedPaths: this.effectiveProtectedPaths(),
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
        result.data?.stagedExisting === "true"
          ? `${staged} file${staged === 1 ? "" : "s"} the vault already held ${staged === 1 ? "is" : "are"} staged, not committed. Sync commits them when you choose.`
          : "Nothing is committed yet.",
        "Next: add a remote, then sync.",
      ],
      {
        actions: [
          { label: "Add a remote", cta: true, keepOpen: true, onClick: () => this.promptSetRemote() },
          ...this.hideOutsideAction(),
        ],
      }
    ).open();
  }

  /** The first-run window: Clone or Create, where the repository is, one action. */
  openSetupWizard(): void {
    new SetupWizardModal(this.app, {
      vaultName: this.app.vault.getName(),
      configDir: this.app.vault.configDir,
      paired: this.bridgeKind === "direct" || this.deviceSettings.authToken !== "",
      desktop: this.bridgeKind === "direct",
      onDone: (choice, route) => void this.runSetupChoice(choice, route),
      onAdvanced: () => void this.cmdSetupRepositoryAdvanced(),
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
  async cmdHideOutsideVault(): Promise<void> {
    if (this.rootOffset.kind !== "vault-in-repo") {
      new Notice("This vault is not a folder inside a larger repository, so there is nothing outside it to hide.");
      return;
    }
    const top = this.rootOffset.offset.split("/")[0] ?? this.rootOffset.offset;
    new ConfirmModal(
      this.app,
      {
        title: "Hide everything outside this vault?",
        body: [
          `Every top-level folder of the repository except ${top}/ is removed from THIS device's working tree (sparse checkout), and each of them joins the protected paths. Whatever else already sits beside ${top}/ and is not part of this repository is kept out of it (.git/info/exclude), so it can never be committed from here by accident.`,
          "Nothing is deleted from the repository, from the folders around the vault, or from other devices. Files the repository itself tracks at its top level (a README, for example) stay. Undo one entry at a time from Settings → Sparse checkout exclusions and .git/info/exclude.",
        ],
        confirmLabel: "Hide on this device",
      },
      async (ok) => {
        if (!ok) return;
        const result = await this.runOperation("hide-outside-vault", {});
        if (!result) return;
        if (!result.ok) return this.renderMutationError("Native Git: hiding failed", result);
        this.absorbStatusData(result.data ?? {});
        this.absorbExcludeList(result.data?.excludeList);
        const listOf = (raw: string | undefined) => (raw ?? "").split("\n").filter((l) => l.trim() !== "");
        const hidden = listOf(result.data?.hiddenOutside);
        const excluded = listOf(result.data?.excludedOutside);
        const cfg = this.repoPathOf(this.app.vault.configDir);
        const lines = [
          hidden.length === 0 && excluded.length === 0
            ? "Nothing to hide: every top-level entry already leads to this vault, is hidden, or is kept out of git."
            : [
                hidden.length > 0 ? `Hidden on this device (sparse checkout, protected): ${hidden.join(", ")}.` : "",
                excluded.length > 0
                  ? `Kept out of this repository (they belong to something else around the vault): ${excluded.join(", ")}.`
                  : "",
              ]
                .filter((l) => l !== "")
                .join(" "),
        ];
        const actions: ResultModalAction[] = [];
        if (cfg !== null) {
          lines.push(
            "",
            `Obsidian's settings folder (${cfg}/) is inside the repository. Keeping it out of git on this device means your workspace and plugin settings are never committed from here; other devices are not affected.`
          );
          actions.push({
            label: `Keep ${cfg}/ out of git on this device`,
            onClick: () => void this.cmdExcludeChange(cfg, true),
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
  private promptPairWithFolder(): void {
    new CommitMessageModal(
      this.app,
      {
        title: "Repository folder inside this vault",
        placeholder: "project",
        submitLabel: "Pair with this folder",
        initial: "",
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
              "Files in the folder are not touched by pairing.",
            ],
            confirmLabel: "Pair",
            icon: "check",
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
  async vaultHasRepository(): Promise<boolean> {
    // A desktop asks git, which also finds a repository above the vault.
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
  private repoPlaceName(): string {
    switch (this.rootOffset.kind) {
      case "repo-in-vault":
        return `the folder ${this.rootOffset.offset}/`;
      case "vault-in-repo":
        return "the folder above this vault";
      case "same":
        return "this vault";
    }
  }

  /**
   * The last thing the runner said about whether a repository exists at the
   * profile's directory. Set by a `REPO_MISSING` answer, cleared by a status
   * that carried a branch. It is how `vaultHasRepository` answers for the one
   * arrangement where the vault cannot look for `.git` itself: with the vault
   * INSIDE the repository, `.git` lies above the vault, out of the adapter's
   * reach, and a profile the installer paired for bootstrap has none yet.
   */
  private repoMissingReported = false;

  /**
   * Require a confirmed absence before offering Create. An unavailable
   * repository may still exist.
   */
  private noRepository = false;

  /** Look for the repository and tell the panel when the answer changed. */
  private async probeRepository(): Promise<void> {
    let missing = false;
    const canLook =
      this.bridgeKind === "direct"
        ? this.deviceSettings.enabledOnThisDevice && this.desktop !== null
        : Platform.isAndroidApp;
    if (canLook) {
      try {
        missing = !(await this.vaultHasRepository());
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
  private async startRepositoryFromPanel(mode: "create" | "clone"): Promise<void> {
    if (this.bridgeKind !== "direct" && this.deviceSettings.authToken === "") {
      await this.cmdSetupRepository();
      return;
    }
    if (mode === "create") await this.cmdCreateRepository();
    else await this.cmdCloneRepository();
  }

  /**
   * Whether a status has said what the remote is. Until one has, an empty
   * `lastRemoteUrl` means "not asked", and nothing is switched off for it.
   */
  private remoteKnown = false;

  /** The repository has no remote, by the last status that was read. */
  private noRemote(): boolean {
    return this.lastStatus !== null && this.remoteKnown && this.lastRemoteUrl === "";
  }

  /**
   * Check for a remote before running network commands. Automatic requests log
   * the problem without opening a dialog.
   */
  private refuseWithoutRemote(action: RemoteAction, silent: boolean, resume?: () => void): boolean {
    if (!this.noRemote()) return false;
    this.log.add("info", action, "Not run: this repository has no remote.");
    if (!silent) {
      new Notice(`No remote is set. Add one to ${action}.`);
      this.promptSetRemote(resume ? { action, run: resume } : undefined);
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
  private checkRepoFolderChoice(raw: string): { ok: true; offset: string } | { ok: false; reason: string } {
    const offset = normalizeOffset(raw);
    if (offset === null) {
      return {
        ok: false,
        reason: "A folder inside this vault, written relative to the vault root: 'project' or 'Work/project'. No leading slash, no '..', no quotes.",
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
  async cmdSetupRepository(): Promise<void> {
    // A desktop has no pairing and no wizard for it: the window with the
    // routes on it is the whole of setting up.
    if (this.bridgeKind === "direct") {
      if (!(await this.setupPrecondition())) return;
      // The same wizard as Android (0.7.0): Clone or Create, where the
      // repository is, one action. A repository that exists is managed from
      // the window with every route, which the wizard reaches as Advanced.
      if (!(await this.vaultHasRepository())) {
        this.openSetupWizard();
        return;
      }
      await this.cmdSetupRepositoryAdvanced();
      return;
    }
    if (!Platform.isAndroidApp) {
      new Notice("Native Git Bridge works on Android, and on macOS, Windows and Linux where git is installed.");
      return;
    }
    // Nothing here yet: the wizard. A repository that exists is managed
    // through the window below (remote, re-clone, hiding), which the wizard
    // also reaches as Advanced.
    if (this.deviceSettings.authToken === "" || !(await this.vaultHasRepository())) {
      this.openSetupWizard();
      return;
    }
    await this.cmdSetupRepositoryAdvanced();
  }

  /** The window with every route on it; what Set up was before the wizard. */
  async cmdSetupRepositoryAdvanced(): Promise<void> {
    const s = this.deviceSettings;
    const hasRepo = await this.vaultHasRepository();
    const desktop = this.bridgeKind === "direct";
    const paired = desktop || s.authToken !== "";
    const lines: string[] = [];
    const actions: ResultModalAction[] = [];

    // Once paired, the repository has a place: the vault, or a folder inside
    // it. Before pairing it is always "this vault": the folder is chosen by
    // pairing, and a stale offset from an earlier pairing must not be shown.
    const layout = paired ? describeRootOffset(this.rootOffset) : "";
    const place = paired ? this.repoPlaceName() : "this vault";
    const subject = place === "this vault" ? "This vault" : `The repository folder ${this.rootOffset.kind === "repo-in-vault" ? this.rootOffset.offset : ""}/`;
    lines.push(
      hasRepo ? `${subject} is a git repository.` : `${subject} is NOT a git repository yet.`,
      ...(desktop ? [] : [`Paired with Termux: ${paired ? `yes (${s.profileId || "profile unknown"})` : "no"}`]),
      ...(layout ? [layout] : []),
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
        `• Start fresh: create an empty repository in ${place} and, if you want, commit what ${place === "this vault" ? "the vault" : "that folder"} already contains. You can add a remote afterwards.`,
        `• Clone an existing one: ${place === "this vault" ? "the vault" : "the folder"} keeps the files it already has; anything that exists on both sides is reported and you decide, nothing is overwritten silently.`,
        "",
        desktop
          ? "Credentials never come through the plugin. It uses a login this computer already has: Git Credential Manager, the keychain, an SSH key, or `gh auth login`."
          : "Credentials never come through the plugin. Set them up once in Termux (a credential helper, an SSH key, or `gh auth login`): see docs/setup.md."
      );
      actions.push(
        { label: "Create a repository here", cta: true, keepOpen: true, onClick: () => this.promptInitRepo() },
        { label: "Clone from a remote", keepOpen: true, onClick: () => this.promptClone() }
      );
    } else {
      // Only what the last status actually reported: claiming "no remote"
      // when the plugin simply has not asked yet would be a lie.
      lines.push(
        `Remote, as of the last status: ${this.lastRemoteUrl || "not seen yet: run Status to find out"}`,
        "",
        "Fetch, pull and push need one. Set it if the repository has none, or change it if it moved or was set up with the wrong account."
      );
      actions.push({
        label: this.lastRemoteUrl ? "Change the remote" : "Add a remote",
        cta: true,
        keepOpen: true,
        onClick: () => this.promptSetRemote(),
      });
      actions.push(...this.hideOutsideAction());
      actions.push({
        label: "Re-clone from a remote",
        keepOpen: true,
        onClick: () => this.promptClone(true),
      });
    }
    if (desktop) {
      // The place is this computer's choice and can be changed: the wizard
      // again, which uses a repository it finds there or makes one.
      lines.push("", this.desktopLayoutLine());
      actions.push({ label: "Choose where the repository is…", onClick: () => this.openSetupWizard() });
    }
    new ResultModal(this.app, "Set up the repository", lines, { actions }).open();
  }

  /**
   * Shared precondition for the two direct commands: Android, and paired with
   * Termux. Pairing is checked because neither command can do anything without
   * a runner, and the guided setup is the only place that can fix that.
   */
  private async setupPrecondition(): Promise<boolean> {
    if (this.bridgeKind === "direct") {
      if (!this.deviceSettings.enabledOnThisDevice) {
        new Notice("Native Git Bridge is switched off on this device. Switch it on in its settings.");
        return false;
      }
      return true;
    }
    if (!Platform.isAndroidApp) {
      new Notice("Native Git Bridge works on Android, and on macOS, Windows and Linux where git is installed.");
      return false;
    }
    if (this.deviceSettings.authToken === "") {
      new ResultModal(
        this.app,
        "Not paired with Termux yet",
        [
          "Termux has to know this vault before it can create or clone anything here.",
          "Pairing works even before the repository exists.",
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
  async cmdCreateRepository(): Promise<void> {
    if (!(await this.setupPrecondition())) return;
    if (await this.vaultHasRepository()) {
      new ResultModal(
        this.app,
        "This vault is already a repository",
        [
          "Nothing was changed. Creating a second repository over an existing one would hide its history rather than remove it.",
          "To point it somewhere else, set the remote; to start from a remote instead, use 'Clone an existing remote into this vault'.",
        ],
        {
          actions: [
            { label: "Set the remote", cta: true, keepOpen: true, onClick: () => this.promptSetRemote() },
            { label: "Clone instead", keepOpen: true, onClick: () => this.promptClone(true) },
          ],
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
  async cmdCloneRepository(): Promise<void> {
    if (!(await this.setupPrecondition())) return;
    this.promptClone(await this.vaultHasRepository());
  }

  /** Remote URL of the repository as of the last status (already redacted by the runner). */
  lastRemoteUrl = "";
  /** Older runners omit the offset when the vault and repository roots coincide. */
  private rootOffset: RootOffset = ROOTS_COINCIDE;
  /** One `exclude-add` per session at most; the runner's own add is idempotent. */
  private trashExcludeChecked = false;
  /** The same, for the log-bundle notes (`LOG_NOTE_GLOB`). */
  private logNoteExcludeChecked = false;

  /**
   * Whether `.git/info/exclude`, as last reported, carries this line. The
   * runner anchors what it writes with a leading `/`; the comparison drops it.
   */
  private hasExcludeLine(pattern: string): boolean {
    return this.excludeLines.some((l) => l.trim().replace(/^\//, "") === pattern);
  }

  private promptInitRepo(): void {
    new CommitMessageModal(
      this.app,
      {
        title: `Create a repository in ${this.repoPlaceName()}`,
        placeholder: "main",
        submitLabel: "Create repository",
        initial: "main",
      },
      (branch) => {
        if (branch === null) return;
        if (!isValidBranchName(branch)) {
          new ResultModal(this.app, "Invalid branch name", [
            `'${branch}' is not a branch name this plugin will send.`,
            "Letters, digits, dot, dash, underscore and slash; no '..', no leading dash.",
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
              "Decline to create the repository empty and commit later, after reviewing what is in it.",
            ],
            confirmLabel: "Create and commit everything",
            icon: "check",
          },
          async (commitAll) => {
            const result = await this.runOperation("init-repo", {
              branch,
              initialCommit: commitAll,
              message: "Initial commit (native git bridge)",
            });
            if (!result) return;
            if (!result.ok) return this.renderMutationError("Native Git: init failed", result);
            this.absorbStatusData(result.data ?? {});
            new ResultModal(this.app, "Repository created", [
              `Branch: ${result.data?.branch ?? branch}`,
              result.data?.committed === "true"
                ? "The vault's files are in the first commit."
                : "Nothing is committed yet.",
              "Next: add a remote, then push.",
            ], {
              actions: [
                { label: "Add a remote", cta: true, keepOpen: true, onClick: () => this.promptSetRemote() },
                ...this.hideOutsideAction(),
              ],
            }).open();
          }
        ).open();
      }
    ).open();
  }

  private promptSetRemote(resume?: RemoteResume): void {
    new CommitMessageModal(
      this.app,
      {
        title: "Remote for this vault",
        placeholder: "https://github.com/you/vault.git",
        submitLabel: "Save remote",
        initial: "",
      },
      async (raw) => {
        if (raw === null) return;
        const verdict = validateRemoteUrl(raw);
        if (!verdict.ok) {
          new ResultModal(this.app, "That URL cannot be used", [verdict.reason ?? "Invalid URL."], {
            isError: true,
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

  private promptClone(replaceExisting = false): void {
    if (replaceExisting) {
      new ConfirmModal(
        this.app,
        {
          title: "Replace this vault's repository?",
          body: [
            "The repository will be cloned again from a remote you give next.",
            "Your notes are not touched: files that exist on both sides keep your version and show up as local changes, files that exist only here stay untracked.",
            "The repository that is here now is NOT deleted: it is set aside in the plugin's runtime folder, with its history intact, and you decide later what to do with it.",
            "Nothing happens until the clone succeeds: a clone that fails leaves everything exactly as it is.",
          ],
          confirmLabel: "Choose the remote",
          icon: "download",
        },
        (confirmed) => {
          if (confirmed) this.askCloneUrl(true);
        }
      ).open();
      return;
    }
    this.askCloneUrl(false);
  }

  private askCloneUrl(replaceExisting: boolean): void {
    new CommitMessageModal(
      this.app,
      {
        title: `Clone into ${this.repoPlaceName()}`,
        placeholder: "https://github.com/you/vault.git",
        submitLabel: "Clone",
        initial: "",
      },
      (raw) => {
        if (raw === null) return;
        const verdict = validateRemoteUrl(raw);
        if (!verdict.ok) {
          new ResultModal(this.app, "That URL cannot be used", [verdict.reason ?? "Invalid URL."], {
            isError: true,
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
  private askCloneKind(url: string, replaceExisting: boolean): void {
    new ResultModal(
      this.app,
      "How much should this device hold?",
      [
        "Full clone: the whole history and all file content. Everything works offline.",
        "Lightweight (partial clone, blob:none): file content is fetched when something needs it, and content that a sparse checkout hides is never downloaded at all. Old file versions and 'Show again' need the network. Best for devices with little space.",
      ],
      {
        actions: [
          { label: "Full clone", cta: true, onClick: () => void this.runClone(url, replaceExisting) },
          {
            label: "Lightweight (partial clone)",
            onClick: () => void this.runClone(url, replaceExisting, "blob:none"),
          },
        ],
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
  private afterRemoteSet(url: string, d: Record<string, string>, resume?: RemoteResume): void {
    const shown = redactRemoteUrl(url);
    // The answer to set-remote need not repeat the URL, and the panel's
    // network buttons wait on it.
    this.lastRemoteUrl = shown;
    this.remoteKnown = true;
    this.pushStatusToView();
    const remoteBranches = (d.remoteBranches ?? "").split("\n").filter((b) => b.trim() !== "");
    const localCommits = d.localCommits === "true";
    // Resume the original operation after adding a usable remote. Keep setup
    // open when the repository still needs initialization.
    if (resume && d.remoteReachable === "true") {
      const empty = remoteBranches.length === 0;
      const fits = empty
        ? resume.action === "sync" || (resume.action === "push" && localCommits)
        : localCommits;
      if (fits) {
        new Notice(`Remote saved: ${shown}.`);
        resume.run();
        return;
      }
    }
    if (d.remoteReachable !== "true") {
      new ResultModal(this.app, "Remote saved", [
        `Origin is now ${shown}.`,
        "It could not be reached just now, so there is nothing more to say about it yet: usually credentials that are not set up in Termux, or no connection. Run Fetch once they are.",
      ]).open();
      return;
    }
    if (remoteBranches.length === 0) {
      new ResultModal(this.app, "Remote saved", [
        `Origin is now ${shown}.`,
        "The remote is empty, so this vault's history will be the first thing in it. Commit, then push.",
      ]).open();
      return;
    }
    if (!localCommits) {
      new ResultModal(
        this.app,
        "Remote saved: it already has content",
        [
          `Origin is now ${shown}, and it already contains: ${remoteBranches.join(", ")}.`,
          "This vault has no commits yet, so it can simply take that history over. Your existing files are kept: the ones that also exist in the repository become ordinary local changes, and the rest of the repository is checked out around them, the same result cloning would have given.",
        ],
        {
          actions: [
            {
              label: "Get the repository's content",
              cta: true,
              onClick: () => void this.runAdoptRemote(),
            },
          ],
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
        "The deliberate way: in Termux, either `git pull --allow-unrelated-histories` (keeps both, expect conflicts) or reset onto the remote branch (throws your local commits away). This plugin does neither for you.",
      ],
      { isError: true }
    ).open();
  }

  /** Take an already configured remote's history into a repository with none. */
  private async runAdoptRemote(): Promise<void> {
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
        collisions.length > 10 ? `…and ${collisions.length - 10} more` : ""
      );
    }
    new ResultModal(this.app, "Repository content taken over", lines.filter((l) => l !== "")).open();
  }

  private async runClone(url: string, replaceExisting = false, filter?: string, branch = ""): Promise<void> {
    // What the vault already holds is staged by the clone, never committed; protected paths stay out as for every
    // staging the bridge does. A runner older than v18 ignores the field and
    // leaves those files as unstaged changes, which the result window says.
    const args: Record<string, unknown> = { url, stageExisting: true, protectedPaths: this.effectiveProtectedPaths() };
    if (replaceExisting) args.replaceExisting = true;
    if (filter !== undefined) args.filter = filter;
    if (branch !== "") args.branch = branch;
    // Credentials only ever exist in Termux, so a clone that is KNOWN to have
    // nothing saved (a fresh https clone; a re-clone whose status reports no
    // helper) is handed to the terminal up front instead of failing the round
    // trip first. Everything else goes through the companion as before, and
    // the failure handler below still offers the terminal when git turns out
    // to have wanted credentials after all.
    const route = cloneRoute({
      url,
      replaceExisting,
      credsConfigured: this.lastStatus?.credsConfigured ?? null,
    });
    // A desktop has no second route: git there uses the computer's own login
    // and opens its own sign-in window when it has none.
    if (route === "termux" && this.bridgeKind !== "direct") return this.runCloneViaTermux(args);
    await this.sendClone(args);
  }

  /** One clone round trip and its three answers: done, needs the terminal, or unfinished from before. */
  private async sendClone(args: Record<string, unknown>): Promise<void> {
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
  private offerCloneResume(args: Record<string, unknown>, result: BridgeResult): void {
    const kb = parseInt(result.data?.unfinishedKb ?? "0", 10);
    const have = Number.isFinite(kb) && kb > 0 ? `${formatSize(kb)} already downloaded` : "a download already started";
    new ResultModal(
      this.app,
      "An earlier download was interrupted",
      [
        `There is ${have} for ${redactRemoteUrl(String(args.url))}.`,
        "Continue keeps what arrived complete and downloads the rest. Start over discards it and downloads everything again.",
      ],
      {
        actions: [
          {
            label: "Continue the download",
            cta: true,
            onClick: () => void this.sendClone({ ...args, resume: true, fresh: undefined }),
          },
          {
            label: "Start over",
            onClick: () => void this.sendClone({ ...args, fresh: true, resume: undefined }),
          },
        ],
      }
    ).open();
  }

  /**
   * Run the manual download in Termux before queuing follow-up work so
   * credential entry cannot outlast the request.
   */
  private runCloneViaTermux(args: Record<string, unknown>): void {
    if (this.lastRunnerVersion > 0 && this.lastRunnerVersion < 15) {
      new ResultModal(
        this.app,
        "Termux runner is too old for this",
        [
          `Finishing a clone downloaded in Termux needs runner v15; this device answers with v${this.lastRunnerVersion}.`,
          RUNNER_OUTDATED_HINT,
        ],
        {
          isError: true,
          actions: [
            {
              label: "Copy command & open Termux",
              cta: true,
              keepOpen: true,
              onClick: () => this.copyCommandAndOpenTermux(),
            },
          ],
        }
      ).open();
      return;
    }
    const cmd = manualCloneCommand({
      url: String(args.url),
      vaultPath: this.vaultPathOnDevice() ?? "",
      configDir: this.app.vault.configDir,
      profileId: this.deviceSettings.profileId,
      filter: typeof args.filter === "string" ? args.filter : undefined,
      depth: typeof args.depth === "number" ? args.depth : undefined,
    });
    if (cmd === null) {
      new Notice(
        "Set the repository path in settings first: the clone command addresses the vault by its absolute path in Termux."
      );
      return;
    }
    void navigator.clipboard.writeText(cmd);
    new Notice("Clone command copied - long-press in Termux to paste, then Enter.");
    new ResultModal(
      this.app,
      "Clone in Termux, then continue here",
      [
        // Two short lines; the command itself sits collapsed below. The previous inline command filled the screen.
        "1. The command is copied. In Termux: paste, Enter, answer git's username/token prompts (saved and reused). Keep Termux visible until the download finishes.",
        "2. Come back and press Continue: the repository is moved into the vault, nothing is downloaded twice, your notes are kept.",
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
            },
          },
          {
            label: "Continue: finish the clone",
            cta: true,
            onClick: () => void this.finishManualClone(args),
          },
        ],
      }
    ).open();
  }

  /**
   * The finish half: an ordinary clone-into-vault round trip. A v15 runner
   * finds the pre-downloaded repository and completes locally; a Continue
   * pressed too early (download still running, or never started) comes back
   * as an ordinary failure whose message says what to do.
   */
  private async finishManualClone(args: Record<string, unknown>): Promise<void> {
    await this.sendClone(args);
  }

  /**
   * A companion-route clone failed because git wanted credentials it had no
   * way to ask for. The answer is the interactive route, offered rather than
   * taken: re-running the clone is a decision, not a retry.
   */
  private offerCloneViaTermux(args: Record<string, unknown>, result: BridgeResult): void {
    new ResultModal(
      this.app,
      "The clone needs credentials",
      [
        "The remote asked for credentials and none are saved for this repository. Credentials live only in Termux, and git can only ask for them at a terminal.",
        "Download the repository in Termux instead: the button opens the instructions, a plain git clone command to paste, with git's own prompts and progress, and the clone is finished here afterwards without a second download.",
        ...summarizeGitError(result.error?.stderr, result.error?.stdout, 3),
      ],
      {
        isError: true,
        actions: [
          {
            label: "Clone via Termux",
            cta: true,
            onClick: () => void this.runCloneViaTermux(args),
          },
        ],
      }
    ).open();
  }

  /** Render a finished clone's result window (shared by both routes). */
  private reportCloneOutcome(result: BridgeResult): void {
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
        collisions.length > 10 ? `…and ${collisions.length - 10} more` : "",
        "",
        result.data?.stagedExisting === "true"
          ? "Open each one to see the difference, then keep yours (they are staged) or discard to take the repository's version."
          : "Open each one to see the difference, then commit to keep yours or discard to take the repository's version. Files that exist only here were left alone and are simply untracked."
      );
    }
    if (result.data?.stagedExisting === "true") {
      const staged = this.lastStatus?.status.staged.length ?? 0;
      lines.push(
        "",
        staged > 0
          ? `What this vault already held is staged, not committed: ${staged} file${staged === 1 ? "" : "s"}. Sync commits ${staged === 1 ? "it" : "them"} when you choose.`
          : "This vault held nothing of its own; there is nothing to commit."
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
      actions: this.hideOutsideAction(),
    }).open();
  }

  /** The offer to hide the rest of the repository, only where there is a rest. */
  private hideOutsideAction(): ResultModalAction[] {
    if (this.rootOffset.kind !== "vault-in-repo") return [];
    return [
      {
        label: "Hide everything outside this vault…",
        keepOpen: true,
        onClick: () => void this.cmdHideOutsideVault(),
      },
    ];
  }

  private async reconcileAfterRestart(): Promise<void> {
    const raw = this.store.getValue(MARKER_KEY);
    if (!raw) {
      await this.client.cleanupOld();
      return;
    }
    let marker: OperationMarker | null = null;
    try {
      marker = JSON.parse(raw) as OperationMarker;
    } catch {
      /* ignore */
    }
    this.store.removeValue(MARKER_KEY);
    if (!marker) return;
    // Was a result produced while we were gone?
    const outcome = await this.client.awaitResult(marker.id, 1, undefined);
    if (outcome.kind === "result") {
      const r = outcome.result;
      this.log.add(
        "info",
        marker.action,
        `Recovered result for operation ${marker.id} finished while Obsidian was closed (ok=${r.ok}).`
      );
      await this.client.consume(marker.id);
      // Send recovered results through the normal handler so interrupted merges
      // reopen the conflict view.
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
  private offerInterruptedRepair(): void {
    const raw = this.store.getValue(REPAIR_JOB_KEY);
    if (!raw) return;
    this.store.removeValue(REPAIR_JOB_KEY);
    let step = "";
    try {
      step = String((JSON.parse(raw) as { step?: unknown }).step ?? "");
    } catch {
      /* an unreadable record still deserves the offer */
    }
    new ResultModal(
      this.app,
      "A repair was interrupted",
      [
        step !== ""
          ? `Obsidian closed while a repository repair was running (${step}).`
          : "Obsidian closed while a repository repair was running.",
        "Nothing was lost: the repair runs as short steps and picks its work back up from a fresh scan.",
      ],
      {
        actions: [
          {
            label: "Continue the repair",
            cta: true,
            onClick: () => void this.cmdRepairObjects(true),
          },
        ],
      }
    ).open();
  }

  private persistMarker(marker: OperationMarker | null): void {
    if (marker) this.store.setValue(MARKER_KEY, JSON.stringify(marker));
    else this.store.removeValue(MARKER_KEY);
  }

  // -------------------------------------------------------------- settings

  async updateDeviceSettings(patch: Partial<DeviceLocalSettings>): Promise<void> {
    const periodicBefore = this.deviceSettings.periodicSyncMinutes;
    this.deviceSettings = this.store.write(patch);
    if (this.deviceSettings.periodicSyncMinutes !== periodicBefore) this.restartPeriodicSync();
    this.refreshStatusBarIdle();
  }

  async resetDeviceSettings(): Promise<void> {
    this.store.reset();
    this.deviceSettings = this.store.read();
    // The timers were set from the values that are gone now.
    this.restartStatusPoll();
    this.restartPeriodicSync();
    this.refreshStatusBarIdle();
    new Notice("Native Git Bridge: device-local settings reset.");
  }

  private refreshStatusBarIdle(): void {
    if (!this.statusBar) return;
    if (!this.deviceSettings.enabledOnThisDevice) this.statusBar.set("disabled");
    else if (this.lock.active) this.statusBar.set("syncing");
    else if (this.lastStatus) this.applyStatusToStatusBar(this.lastStatus.status);
    else this.statusBar.set("clean");
  }

  private applyStatusToStatusBar(s: GitStatusSummary): void {
    if (!this.statusBar) return;
    // A half-finished merge or rebase with every conflict already resolved is
    // still a repository that refuses to pull. It reads as "conflict" here so
    // the indicator cannot go green on a state nothing else will work from.
    if (this.lastStatus?.mergeInProgress || this.lastStatus?.rebaseInProgress) {
      this.statusBar.set(
        "conflict",
        s.conflicted.length > 0 ? `(${s.conflicted.length})` : undefined
      );
    } else if (s.conflicted.length > 0) this.statusBar.set("conflict", `(${s.conflicted.length})`);
    else if (s.staged.length + s.unstaged.length + s.untracked.length > 0)
      this.statusBar.set("changed", `(${s.staged.length + s.unstaged.length + s.untracked.length})`);
    else this.statusBar.set("clean", s.ahead > 0 ? `↑${s.ahead}` : undefined);
  }

  // -------------------------------------------------------------- commands

  private registerCommands(): void {
    const cmds: { id: string; name: string; cb: () => void }[] = [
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
      { id: "submodule-update", name: "Update submodules (download them, or bring them to the recorded version)", cb: () => void this.cmdUpdateSubmodules() },
    ];
    for (const c of cmds) this.addCommand({ id: c.id, name: c.name, callback: c.cb });

    // The companion bounces this back for every URI it handles: the
    // deterministic "companion installed and reachable" signal.
    this.registerObsidianProtocolHandler("native-git-bridge-ack", (params) => {
      const p = params as Record<string, string> | undefined;
      this.onCompanionAck(p?.src, p?.termux, p?.cv);
    });
  }

  // ------------------------------------------------------------ operations

  /** Guard + queue + trigger + await one bridge operation. */
  private async runOperation(
    action: BridgeAction,
    args: Record<string, unknown> = {},
    /**
     * Hold the queue lock between repair steps. Only the job itself can bypass
     * it.
     */
    fromRepairJob = false
  ): Promise<BridgeResult | null> {
    const s = this.deviceSettings;
    // A pull or a clone is what moves submodule links under the user: the
    // status that comes back with one may say "Update submodules".
    if (action === "pull" || action === "sync" || action === "clone-into-vault") this.submoduleHintArmed = true;
    if (this.repairJobStep !== null && !fromRepairJob) {
      new Notice(`A repair is running (${this.repairJobStep}). Wait for it to finish.`);
      return null;
    }
    if (this.bridgeKind === "none") {
      // No transport exists here: not the companion app and Termux, and not a
      // git this plugin has been checked against. A request could only ever
      // time out.
      new Notice(
        "Native Git Bridge works on Android, and on macOS, Windows and Linux where it can start git. " +
          "On this device, use git directly or the obsidian-git plugin."
      );
      return null;
    }
    // The master switch says the same thing on every device. It is on from
    // the start, so off is somebody's decision, not a setup step left undone.
    if (!s.enabledOnThisDevice) {
      new Notice("Native Git Bridge is switched off on this device. Switch it on in its settings.");
      return null;
    }
    if (this.bridgeKind === "companion") {
      // Not configured yet: show the actionable setup guide instead of a dead-end
      // notice. A fresh install has no token, and the old message ("run the
      // installer, then paste the token") never mentioned that the companion app
      // and Termux come first.
      if (!s.termuxIntegrationEnabled) {
        this.openSetupGuide("Termux integration is switched off on this device.");
        return null;
      }
      if (!s.authToken) {
        this.openSetupGuide("This device is not paired with a Termux runner yet.");
        return null;
      }
    }
    // Actions introduced with a newer runner would come back as a bare
    // BAD_REQUEST ("action not allowed") from an old one, which reads like a
    // plugin bug. Name the real cause before spending a round trip.
    const needsRunner = ACTION_MIN_RUNNER.get(action);
    if (
      this.lastRunnerVersion > 0 &&
      needsRunner !== undefined &&
      this.lastRunnerVersion < needsRunner
    ) {
      new ResultModal(
        this.app,
        "Termux runner is too old for this action",
        [
          `'${action}' needs runner v${needsRunner}; this device answers with v${this.lastRunnerVersion}.`,
          RUNNER_OUTDATED_HINT,
        ],
        {
          isError: true,
          actions: [
            {
              label: "Copy command & open Termux",
              cta: true,
              keepOpen: true,
              onClick: () => this.copyCommandAndOpenTermux(),
            },
          ],
        }
      ).open();
      return null;
    }

    const req = createRequest(
      action,
      args,
      s.authToken,
      timeoutSecondsFor(action, s.opTimeoutSeconds ?? DEFAULT_TIMEOUT_SECONDS),
      new Date(),
      randomSuffix(),
      s.profileId
    );
    const mutating = MUTATING_ACTIONS.has(action);
    if (mutating && !this.lock.tryAcquire(req.id, action)) {
      new Notice(`Another operation is running (${this.lock.active?.action}). Try again later.`);
      return null;
    }
    // Read-only ops run without the lock but still refuse to overlap a mutation.
    if (!mutating && this.lock.active && MUTATING_ACTIONS.has(this.lock.active.action)) {
      new Notice(`A ${this.lock.active.action} operation is running; try again when it finishes.`);
      return null;
    }

    const cancel = new CancelToken();
    this.statusBar?.set("syncing");
    this.log.add("info", action, `Queued request ${req.id}.`);
    // Progress is rendered at the BOTTOM of the status panel (a top notice would
    // cover the editor on mobile). The panel is opened if it is not visible yet.
    void this.openStatusPanel(false);
    const startedAt = Date.now();
    // Per-path actions carry their target so the status panel can animate the
    // acted row only, instead of every control sharing the action name.
    const path = typeof args["path"] === "string" ? args["path"] : null;
    // Every request in flight is remembered, not just the latest: the display
    // slots below are single, and a teardown has to know whether anything else
    // is still running before it empties them.
    this.inFlight.set(req.id, {
      id: req.id,
      action,
      path,
      cancel,
      startedAt,
      timeoutSeconds: req.timeoutSeconds,
    });
    this.runningId = req.id;
    this.activeCancel = cancel;
    this.runningAction = action;
    this.runningPath = path;
    this.progressText = `${action}… 0s`;
    this.progressDetail = null;
    this.liveProgress = null;
    // ONE push, not two. There used to be another immediately after
    // `statusBar.set("syncing")`, four lines up, which re-rendered the whole
    // panel for a state the push below re-renders anyway. On a device with a
    // large untracked folder open that doubled the freeze before the spinner
    // appeared: the user measured two seconds expanded against none collapsed,
    // and expanding the same folder took under one.
    this.pushStatusToView();
    const ticker = window.setInterval(() => {
      // Only while this request owns the display. Two overlapping reads used to
      // give the panel two tickers writing different actions into one line.
      if (this.runningId !== req.id) return;
      const secs = Math.round((Date.now() - startedAt) / 1000);
      // What the runner is doing, when it has said. Everything the plugin knew
      // before was how long it had been waiting, which for a fetch of a large
      // vault is the one fact the user already had.
      const live = this.liveProgress?.id === req.id ? this.liveProgress.line : "";
      // Two slots, not one composed string: the state stays `action… Ns` on
      // every surface, and what the runner said goes to the reserved detail
      // line so the state line cannot grow sideways mid-operation.
      this.progressText = `${action}… ${secs}s`;
      this.progressDetail = live !== "" ? live : null;
      // Long enough that the user is now wondering rather than waiting. Once
      // per request, and only when asked for: an unrequested panel takes a
      // sidebar slot away from whatever is being read.
      if (secs === LONG_OPERATION_SECONDS && this.sharedPrefs.openOutputForLongOps) {
        void this.openOutputPanel();
      }
      // Text-only update: a full re-render would restart the toolbar animations.
      this.updateProgressInView(this.progressText, this.progressDetail);
      // Started here, shown by the next tick. Deliberately not awaited: the
      // ticker must keep its second, and a slow read on shared storage must
      // never be able to hold it up.
      void this.refreshLiveProgress(req.id);
    }, 1000);

    try {
      await this.client.submit(req);
      const ackBaseline = this.lastCompanionAckMs;
      this.makeTransport().trigger(req.id);
      // A network operation is waited for as long as its progress keeps moving.
      // On a desktop git is stopped by the same count that ends this wait; a
      // few seconds on top let its answer, with git's own words, arrive first.
      const waited = await this.client.awaitResult(
        req.id,
        req.timeoutSeconds * 1000 + (this.bridgeKind === "direct" ? DIRECT_WAIT_GRACE_MS : 0),
        cancel,
        NETWORK_ACTIONS.has(action) ? NETWORK_WAIT_CAP_SECONDS * 1000 : undefined
      );
      if (waited.kind === "timeout") {
        // Write the cancel flag so an operation the user stopped waiting for
        // can never execute at some arbitrary later trigger (the runner skips
        // and archives cancelled requests; one already mid-flight in Termux is
        // unaffected and its orphan result is reconciled/swept later).
        await this.client.requestCancel(req.id);
        // Nothing came back, and a mutation may well have happened anyway: the
        // runner finishes what it started. The panel must stop presenting the
        // state it had before.
        if (mutating) this.statusStale = true;
        this.log.add(
          "warn",
          action,
          `Request ${req.id} timed out after ${req.timeoutSeconds}s (cancel flag written to prevent late execution).`
        );
        if (this.bridgeKind === "direct") {
          // There is no Termux and no companion to suspect on a desktop: git
          // was started and did not finish in time, and the process is ended
          // with the wait. Almost always that is the remote not answering.
          new ResultModal(
            this.app,
            `Native Git: ${action} did not finish`,
            [
              `git did not finish within ${req.timeoutSeconds} seconds and was stopped.`,
              "Nothing is left running. With a command that talks to the remote this usually means the remote did not answer: no connection, or a server that accepted the connection and then went quiet.",
              "Refresh the panel to see what state the repository is in, then try again. The time allowed is under Advanced in the settings.",
            ],
            { isError: true }
          ).open();
          this.lastVerdict = `${action} timed out after ${req.timeoutSeconds}s`;
          return null;
        }
        // Diagnose locally right away: a Termux round trip would time out too.
        await this.cmdSelfCheck(true);
        // Show the checklist once per session unless the companion acknowledged
        // this trigger. An acknowledgement puts the fault further downstream.
        if (this.lastCompanionAckMs > ackBaseline) {
          // A timeout ends the wait. The runner can still finish and leave a
          // result for the next launch.
          this.log.add(
            "warn",
            action,
            `Companion acknowledged the trigger and the runner did not answer within ${req.timeoutSeconds}s. It may still be working; a result that lands later is picked up.`
          );
        } else if (!this.companionSetupAutoOpened) {
          this.companionSetupAutoOpened = true;
          void this.openCompanionSetup(); // fire-and-forget: the probe must not delay the caller
        }
        this.lastVerdict = `${action} timed out after ${req.timeoutSeconds}s (it may still be running in Termux)`;
        return null;
      }
      if (waited.kind === "cancelled") {
        await this.client.requestCancel(req.id);
        if (mutating) this.statusStale = true;
        this.lastVerdict = `${action} cancelled`;
        this.log.add("warn", action, `Request ${req.id} cancelled by user.`);
        new Notice(`Native Git: ${action} cancelled.`);
        return null;
      }
      const result = waited.result;
      await this.client.consume(req.id);
      // A result that carries status has seen the files as they were when
      // its run started; the explorer's guesses from before that moment are
      // either in it or wrong. Both clocks are this device's.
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
      this.lastVerdict = result.ok
        ? `${action} finished`
        : `${action} failed: ${result.error?.message ?? `exit ${result.exitCode}`}`;
      // Offer setup only after confirming no repository exists. A failed probe
      // alone is inconclusive.
      if (!result.ok && result.error?.code === "REPO_MISSING") {
        this.repoMissingReported = true;
        await this.probeRepository();
      } else if (result.ok && this.noRepository) {
        // Create or clone just succeeded: the panel gets its controls back.
        await this.probeRepository();
      }
      if (
        !result.ok &&
        result.error?.code === "REPO_MISSING" &&
        action !== "status" &&
        !(await this.vaultHasRepository())
      ) {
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
      // Overlapping reads share one display. On completion, restore the request
      // still in flight.
      if (this.runningId === req.id) this.adoptNewestInFlight();
      // The history panels' copy of the state line is written only by the
      // per-second tick, and the ticker is already cleared by now, so without
      // a final push their line froze at the last rendered second after the
      // request finished ("diff-file… 4s", forever). `pushStatusToView` below
      // reaches the status panel only; this call is what reaches the rest.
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
  private adoptNewestInFlight(): void {
    const next = [...this.inFlight.values()].pop();
    if (next === undefined) {
      this.progressText = null;
      this.progressDetail = null;
      this.liveProgress = null;
      this.runningAction = null;
      this.runningPath = null;
      this.activeCancel = null;
      this.runningId = null;
      return;
    }
    // The line belongs to a request, not to the panel: adopting another one must
    // not leave the previous operation's step under the new one's name.
    if (this.liveProgress?.id !== next.id) this.liveProgress = null;
    this.runningId = next.id;
    this.runningAction = next.action;
    this.runningPath = next.path;
    this.activeCancel = next.cancel;
    this.progressText = `${next.action}… ${Math.round((Date.now() - next.startedAt) / 1000)}s`;
    this.progressDetail = this.liveProgress?.id === next.id ? this.liveProgress.line : null;
  }

  /**
   * Progress is optional. A missing stream must not turn a running operation
   * into an error.
   */
  private async refreshLiveProgress(id: string): Promise<void> {
    try {
      const raw = await this.client.readProgress(id);
      if (raw === null) return;
      const line = lastProgressLine(raw);
      // Only if it is still the request being watched: the read is async, and by
      // now the panel may have moved on to another one.
      if (line !== null && this.runningId === id) this.liveProgress = { id, line };
    } catch {
      /* decoration only */
    }
  }

  /**
   * Warn once per session when the Termux-side runner predates this plugin
   * build. Updating main.js in the vault does not touch the runner script, so a
   * stale runner is a genuinely common failure mode (it shows up as
   * RUNNER_INTERNAL / serialization errors).
   */
  private runnerVersionWarned = false;
  private companionSetupAutoOpened = false;
  /** Last runner version reported by a result (0 = never heard from). */
  lastRunnerVersion = 0;
  private checkRunnerVersion(result: BridgeResult): void {
    const version = typeof result.runnerVersion === "number" ? result.runnerVersion : 1;
    // Remembered device-locally so settings/diagnostics can show it without a
    // round trip, and so the companion can be told which runner answers here.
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
        RUNNER_OUTDATED_HINT,
      ],
      { isError: true }
    ).open();
  }

  /** Derive the transport once. An unsupported platform has no fallback. */
  get bridgeKind(): BridgeKind {
    const kind = bridgeKindFor({
      isAndroidApp: Platform.isAndroidApp,
      isDesktopApp: Platform.isDesktopApp,
      isMacOS: Platform.isMacOS,
      isWin: Platform.isWin,
      isLinux: Platform.isLinux,
    });
    if (kind !== "direct") return kind;
    return this.desktop !== null ? "direct" : "none";
  }

  /** Present only on a desktop the plugin can start git on. */
  desktop: DesktopBridge | null = null;

  private setUpBridgeKind(): void {
    if (!Platform.isDesktopApp || !(Platform.isMacOS || Platform.isWin || Platform.isLinux)) return;
    // The desktop adapter knows the vault's folder on disk; the mobile one
    // has no such method, and this branch is never reached there.
    const adapter = this.app.vault.adapter as { getBasePath?: () => string };
    const vaultDir = typeof adapter.getBasePath === "function" ? adapter.getBasePath() : "";
    const desktop = new DesktopBridge(
      Platform.isWin ? "win32" : Platform.isLinux ? "linux" : "darwin",
      vaultDir,
      () => this.store.getValue(DESKTOP_GIT_PATH_KEY) ?? "",
      undefined,
      new RuntimePaths(this.app.vault.configDir).root,
      () => parseDesktopLayout(this.store.getValue(DESKTOP_LAYOUT_KEY))
    );
    if (vaultDir !== "" && desktop.available) this.desktop = desktop;
  }

  private makeTransport(): TriggerTransport {
    const desktop = this.desktop;
    if (this.bridgeKind === "direct" && desktop !== null) {
      return new DirectGitTransport<BridgeRequest, BridgeResult>(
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
          error: { code, message },
        })
      );
    }
    return new CompanionIntentTransport(this.deviceSettings.companionUriTemplate, (uri) =>
      this.openExternalUri(uri)
    );
  }

  /**
   * Prefer the external browser for downloads. The companion accepts a fixed
   * destination rather than an arbitrary URL.
   */
  private openUrlPreferCompanion(companionUri: string, directUrl: string): void {
    if (this.lastCompanionAckMs > 0) this.openExternalUri(companionUri);
    else this.openExternalUri(directUrl);
  }

  /** Use the companion's install fallback when Termux is missing. */
  openTermux(): void {
    if (this.lastAckTermuxInstalled === false) {
      this.openUrlPreferCompanion(COMPANION_GET_TERMUX_URI, TERMUX_SITE_URL);
      return;
    }
    this.openExternalUri(COMPANION_OPEN_TERMUX_URI);
  }

  private openExternalUri(uri: string): void {
    // Primary path; some WebViews return null without dispatching, so fall
    // back to a synthetic anchor click, which Obsidian routes to Android.
    let opened: Window | null = null;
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

  /** Probe window used by the missing-companion detection; tests shrink it. */
  companionProbeMs = 4000;
  /** Time of the last obsidian://native-git-bridge-ack from the companion. */
  private lastCompanionAckMs = 0;
  /** What the companion reported about Termux (null until the first ack). */
  lastAckTermuxInstalled: boolean | null = null;
  /** Companion version from its ack ("" until one arrives). */
  lastCompanionVersion = "";
  private ackWaiters: Array<() => void> = [];

  /**
   * Companion 0.4.0+ acknowledges received URIs. Use the acknowledgement to
   * distinguish delivery from runner completion.
   */
  onCompanionAck(src?: string, termux?: string, companionVersion?: string): void {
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

  private awaitCompanionAck(timeoutMs: number): Promise<boolean> {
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
  private awaitAppSwitch(): Promise<boolean> {
    return new Promise((resolve) => {
      if (document.visibilityState === "hidden") return resolve(true);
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
        document.removeEventListener("visibilitychange", onChange);
      };
      document.addEventListener("visibilitychange", onChange);
    });
  }

  /** True when the companion showed any sign of life within the probe window. */
  private async probeCompanion(): Promise<boolean> {
    return new Promise<boolean>((resolve) => {
      let misses = 0;
      const done = (alive: boolean) => {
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
  async openCompanionSetup(): Promise<void> {
    if (!Platform.isAndroidApp) {
      new Notice("The companion app exists only on Android.");
      return;
    }
    this.log.add("info", "companion", "Opening companion setup checklist.");
    // Send version information for display because the companion cannot read the
    // vault. Distinguish minimum and bundled versions.
    const q =
      `?pv=${encodeURIComponent(this.manifest.version)}&rv=${this.lastRunnerVersion}` +
      `&rmin=${RUNNER_MIN_VERSION}&rship=${RUNNER_SHIPPED_VERSION}` +
      `&cmin=${encodeURIComponent(COMPANION_MIN_VERSION)}`;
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
        "After installing, grant the 'Run commands in Termux environment' permission in the companion, then try again.",
      ],
      {
        actions: [
          {
            label: "Copy download link",
            cta: true,
            keepOpen: true,
            onClick: () => {
              void navigator.clipboard.writeText(COMPANION_RELEASES_URL);
              new Notice("Release link copied - open it in Chrome or Firefox and download the APK there.");
            },
          },
          {
            label: "Try opening in browser",
            keepOpen: true,
            onClick: () => this.openUrlPreferCompanion(COMPANION_DOWNLOAD_APK_URI, COMPANION_RELEASES_URL),
          },
        ],
      }
    ).open();
  }

  // ------------------------------------------------------------- command impls

  async cmdStatus(silent = false, offerSetupWhenMissing = false): Promise<void> {
    const result = await this.runOperation("status");
    if (!result) return;
    if (!result.ok) {
      // Offer setup for a missing repository only when its absence is certain.
      if (
        offerSetupWhenMissing &&
        result.error?.code === "REPO_MISSING" &&
        !(await this.vaultHasRepository())
      ) {
        await this.cmdSetupRepository();
        return;
      }
      this.renderStatusFailure(result);
      return;
    }
    // Use the same status parser on refresh so pending merges retain MERGE_MSG.
    this.absorbStatusData(result.data ?? {});
    if (!silent) this.openStatusModal();
  }

  private openStatusModal(): void {
    new StatusModal(this.app, {
      status: this.lastStatus?.status,
      sparse: this.lastStatus?.sparse,
      lastCommit: this.lastStatus?.lastCommit,
      lastSyncAt: this.store.getValue(LAST_SYNC_KEY) ?? undefined,
      bridgeAvailable: this.bridgeLabel(true),
      activeOperation: this.lock.active ? this.lock.active.action : undefined,
      fetchedAt: this.lastStatus?.fetchedAt,
    }).open();
  }

  async cmdShowChangedFiles(): Promise<void> {
    if (!this.lastStatus) {
      await this.cmdStatus(true);
    }
    if (this.lastStatus) {
      new ChangedFilesModal(this.app, this.lastStatus.status, this.lastStatus.fetchedAt).open();
    }
  }

  async cmdVerifySparseSafety(): Promise<void> {
    const protectedPaths = this.effectiveProtectedPaths();
    if (protectedPaths.length === 0) {
      new Notice("No protected sparse paths configured (see settings).");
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
  private async trashAll(
    paths: string[]
  ): Promise<{ moved: number; failed: string[]; absent: number }> {
    const adapter = this.app.vault.adapter;
    // The trash is at the vault root and nothing excludes it from git, so a
    // file moved there is a file the next `git add -A` commits: including
    // one this very repair took out of a sparse-PROTECTED path.
    await this.ensureTrashExcluded();
    let moved = 0;
    // Paths that were not on disk to begin with. Counted separately because
    // they are neither a success nor a failure, and calling them either is what
    // produced "Moved 0 files to the trash" for a repair that could not
    // possibly have moved anything.
    let absent = 0;
    const failed: string[] = [];
    const expand = async (raw: string): Promise<string[]> => {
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
      // Files first, then the (now empty) folder, so nothing is left behind
      // and no child is trashed twice.
      const out: string[] = [];
      try {
        const listing = await adapter.list(p);
        for (const f of listing.files) out.push(f);
        for (const d of listing.folders) out.push(...(await expand(d)));
      } catch (e) {
        this.log.add("warn", "sparse", `Could not list ${p}: ${String(e)}`);
      }
      out.push(p);
      return out;
    };
    const targets: string[] = [];
    for (const raw of paths) {
      // Obsidian's trash cannot hold a file Obsidian cannot address. Such a
      // path is a failure with a reason, never a silent skip that reports a
      // move that did not happen.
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
        // A folder that is already gone (its files were trashed with it) is
        // not a failure; anything still on disk is.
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
  private async runSparseRepair(plan: SparseRepairPlan): Promise<void> {
    const done: string[] = [];
    const problems: string[] = [];

    // Clear protected conflicts alongside other index repairs so they cannot
    // leave sync blocked.
    const allPaths = [...plan.unstage, ...plan.resolveToHead];
    if (allPaths.length > 0) {
      // protectedPaths is NOT optional here: the runner checks each path
      // against it and refuses the request outright when the list is empty,
      // because "which paths are protected" is the whole permission model for
      // this action. Omitting it made the repair fail every single time.
      const result = await this.runOperation("unstage-protected", {
        paths: allPaths,
        protectedPaths: this.effectiveProtectedPaths(),
      });
      if (!result) return;
      if (!result.ok) {
        this.renderMutationError("Native Git: could not clear the index entries", result);
        return;
      }
      const n = Number(result.data?.unstagedProtectedCount ?? plan.unstage.length);
      this.absorbStatusData(result.data ?? {});
      // The runner is idempotent and answers 0 when the entries were already
      // gone. Saying "0 index entries removed" would be the same empty
      // reassurance as the "Moved 0 files to the trash" this replaced.
      if (n > 0) {
        done.push(`${n} index entr${n === 1 ? "y" : "ies"} removed (nothing was deleted from disk).`);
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
      // Sparse checkout sets skip-worktree, so git reports a staged addition as
      // a plain "A" and never mentions that the file is gone. Being told so
      // plainly here beats a count of zero that looks like a failure.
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
          failed.length > 12 ? `…and ${failed.length - 12} more` : ""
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
  private sparseSafetyFixes(): SparseSafetyFixes {
    return {
      repair: (plan) => {
        const body: string[] = [];
        if (plan.trash.length > 0) {
          body.push(
            `Move to Obsidian's trash (${plan.trash.length}):`,
            ...plan.trash.slice(0, 8),
            plan.trash.length > 8 ? `…and ${plan.trash.length - 8} more` : ""
          );
        }
        if (plan.unstage.length > 0) {
          body.push(
            `Remove from the index only (${plan.unstage.length}): staged additions with no file on disk:`,
            ...plan.unstage.slice(0, 8),
            plan.unstage.length > 8 ? `…and ${plan.unstage.length - 8} more` : ""
          );
        }
        if (plan.resolveToHead.length > 0) {
          body.push(
            `Restore to the committed version (${plan.resolveToHead.length}): conflicted inside a protected folder:`,
            ...plan.resolveToHead.slice(0, 8),
            plan.resolveToHead.length > 8 ? `…and ${plan.resolveToHead.length - 8} more` : "",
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
            danger: true,
          },
          async (confirmed) => {
            if (!confirmed) return;
            await this.runSparseRepair(plan);
            // Re-run the check rather than just refreshing: the point of the
            // fix is that the blocked state is GONE, and only the runner can
            // say so. The verdict modal reopens with the new answer.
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
              "Protection is derived from the sparse rules, so they also disappear from the protected set.",
            ],
            confirmLabel: "Remove exclusion",
            icon: "eye",
            danger: true,
          },
          async (confirmed) => {
            if (!confirmed) return;
            // exclude=false takes the no-extra-confirmation path; this modal
            // already asked, and asking twice per directory is noise.
            for (const d of dirs) await this.cmdSparseExclude(d, false);
            await this.cmdStatus(true);
          }
        ).open();
      },
    };
  }

  // -------------------- repo config management (sparse / gitignore / exclude)

  /** In-memory caches so the file context menu can decide add-vs-remove synchronously. */
  private gitignoreLines: string[] = [];
  private excludeLines: string[] = [];

  /** Hide (exclude=true) or materialize a path via non-cone sparse patterns. */
  async cmdSparseExclude(path: string, exclude: boolean, skipConfirm = false): Promise<void> {
    if (!exclude && this.releaseStaleSparseProtection(path)) return;
    const go = async () => {
      const result = await this.runOperation(exclude ? "sparse-exclude-add" : "sparse-exclude-remove", { path });
      if (!result) return;
      if (!result.ok) {
        new ResultModal(this.app, "Sparse change failed", [result.error?.message ?? "Unknown error."], {
          stdout: result.error?.stdout,
          stderr: result.error?.stderr,
          isError: true,
        }).open();
        return;
      }
      this.absorbStatusData(result.data ?? {});
      new Notice(exclude ? `Hidden via sparse checkout: ${path}` : `Materialized again: ${path}`);
    };
    if (exclude && !skipConfirm) {
      new ConfirmModal(
        this.app,
        {
          title: "Hide via sparse checkout?",
          body: [
            `'${path}' will be removed from THIS device's working tree (git sparse-checkout exclusion).`,
            "Nothing is deleted from the repository or other devices, and the path automatically joins the protected set, so it can never be committed as a deletion from here.",
          ],
          confirmLabel: "Hide on this device",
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
  cmdSparseShowAgain(path: string): Promise<void> {
    // Nothing is hidden any more: only the protection goes, no question in that.
    if (this.releaseStaleSparseProtection(path)) return Promise.resolve();
    return new Promise((resolve) => {
      new ConfirmModal(
        this.app,
        {
          title: "Show this path again?",
          body: [
            `'${path}' is checked out on this device again and stops being protected, so its files become ordinary files that this device commits and pushes.`,
            "Nothing changes in the repository or on other devices. On a lightweight clone the content is downloaded first.",
          ],
          confirmLabel: "Show again",
          icon: "eye",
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
  private releaseStaleSparseProtection(path: string): boolean {
    const sparse = this.lastStatus?.sparse;
    if (!sparse || !this.deviceSettings.derivedProtectedPaths.includes(path)) return false;
    const hidden = sparse.enabled ? sparseExclusionPaths(sparse.patterns) : [];
    if (hidden.includes(path)) return false;
    const before = this.ruleListsStamp();
    const remaining = this.deviceSettings.derivedProtectedPaths.filter((p) => p !== path);
    this.deviceSettings = this.store.write({ derivedProtectedPaths: remaining });
    this.log.add("info", "sparse", `Protection released for ${path}: the repository no longer hides it.`);
    new Notice(`No longer protected: ${path}. This repository was not hiding it any more.`);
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
  async cmdExcludeChange(path: string, add: boolean, standalone = true): Promise<void> {
    const result = await this.runOperation(add ? "exclude-add" : "exclude-remove", { path });
    if (!result) return;
    if (!result.ok) {
      new ResultModal(this.app, "Exclude change failed", [result.error?.message ?? "Unknown error."], {
        stdout: result.error?.stdout,
        stderr: result.error?.stderr,
        isError: true,
      }).open();
      return;
    }
    this.absorbExcludeList(result.data?.excludeList);
    new Notice(add ? `Added to .git/info/exclude: /${path}` : `Removed from exclude: ${path}`);
    if (standalone && add) this.warnIfRuleTargetsTracked([path]);
    if (standalone) await this.refreshAfterRuleChange(result.data);
  }

  /** Refresh status after ignore rules change so the panel reflects Git's view. */
  private async refreshAfterRuleChange(data?: Record<string, string>): Promise<void> {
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
  private warnIfRuleTargetsTracked(paths: string[]): void {
    const st = this.lastStatus?.status;
    if (!st) return;
    const tracked = trackedPathsAmong(st, paths);
    if (tracked.length === 0) return;
    const subject =
      tracked.length === 1
        ? `'${tracked[0]}' is tracked by git`
        : `${tracked.length} of these paths are tracked by git`;
    const explanation = `${subject}: ignore rules only affect untracked files, so the changes will keep appearing until the file is untracked.`;
    // With a v14 runner the plugin can fix what it just explained; a single
    // tracked file gets the offer, and an older runner gets the bare fact.
    if (tracked.length === 1 && this.lastRunnerVersion >= 14) {
      this.offerUntrack(tracked[0]!, explanation);
      return;
    }
    new Notice(explanation);
  }

  // ------------------------------------------------------------ submodules

  /** Set before a pull, sync or clone; the status it brings back may then say "Update submodules". */
  private submoduleHintArmed = false;

  /**
   * Offer submodule updates only after pull or clone. Local commits can also
   * move a submodule away from its recorded version.
   */
  private maybeHintSubmodules(before: SubmoduleInfo[], now: SubmoduleInfo[]): void {
    if (!this.submoduleHintArmed) return;
    this.submoduleHintArmed = false;
    const was = new Map(before.map((s) => [s.path, s.state]));
    const stale = now.filter(
      (s) => s.state === "not-checked-out" || (s.state === "other-commit" && was.get(s.path) !== "other-commit")
    );
    if (stale.length === 0) return;
    const frag = document.createDocumentFragment();
    const msg = document.createElement("div");
    msg.textContent =
      stale.length === 1
        ? `The submodule '${stale[0]!.path}' is ${describeSubmodule(stale[0]!)}. Update downloads it at the version this vault records.`
        : `${stale.length} submodules are not downloaded or not at the version this vault records. Update brings them there.`;
    const btn = document.createElement("button");
    btn.textContent = "Update submodules";
    frag.append(msg, btn);
    const notice = new Notice(frag, 0);
    btn.addEventListener("click", (ev) => {
      ev.stopPropagation();
      notice.hide();
      void this.cmdUpdateSubmodules();
    });
    this.log.add("info", "submodules", `Submodules to update: ${stale.map((s) => `${s.path} (${s.state})`).join(", ")}`);
  }

  /** Whether the bridge answering here can serve the submodule actions (runner v18 or the desktop). */
  private submodulesSupported(): boolean {
    if (this.bridgeKind === "direct") return true;
    if (this.lastRunnerVersion > 0 && this.lastRunnerVersion < 18) {
      new Notice("Submodules need the Termux runner from this plugin version (v18). Update the runner first (Setup guide).");
      return false;
    }
    return true;
  }

  /** Download submodules, or bring them to the recorded version: all of them, or the one at `path`. */
  async cmdUpdateSubmodules(path?: string): Promise<void> {
    if (!this.submodulesSupported()) return;
    const result = await this.runOperation("submodule-update", path === undefined ? {} : { path });
    if (!result) return;
    if (!result.ok) {
      this.renderMutationError("Native Git: could not update the submodules", result);
      return;
    }
    this.absorbStatusData(result.data ?? {});
    const left = (this.lastStatus?.submodules ?? []).filter(needsUpdate);
    this.notify(
      left.length === 0
        ? path === undefined
          ? "Submodules are up to date."
          : `Submodule '${path}' is up to date.`
        : `Updated; still not at the recorded version: ${left.map((s) => s.path).join(", ")}.`
    );
  }

  /**
   * Add another repository as a submodule: its address, then the folder it
   * goes in (a new or empty one). Committed with the next commit or sync,
   * like any other change: the panel shows `.gitmodules` and the folder.
   */
  cmdAddSubmodule(): void {
    if (!this.submodulesSupported()) return;
    new CommitMessageModal(
      this.app,
      {
        title: "Add a submodule: its address",
        placeholder: "https://example.com/team/notes-shared.git",
        submitLabel: "Next",
        subject: "Address",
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
            initial: this.vaultToRepoHint(base),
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
  private vaultToRepoHint(name: string): string {
    if (this.rootOffset.kind === "vault-in-repo" && this.rootOffset.offset !== "") {
      return `${this.rootOffset.offset.replace(/\/+$/, "")}/${name}`;
    }
    return name;
  }

  /** Commit what changed inside one submodule and stage its new link here. */
  cmdCommitInSubmodule(path: string): void {
    if (!this.submodulesSupported()) return;
    new CommitMessageModal(
      this.app,
      {
        title: `Commit inside the submodule '${path}'`,
        placeholder: "What changed",
        submitLabel: "Commit",
        initial: this.renderedSlotMessage("sync"),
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
          result.data?.submoduleCommitted === "true"
            ? `Committed inside '${path}'; its new version is staged here. Commit or sync to record it, and push sends the submodule first.`
            : `Nothing to commit inside '${path}'.`
        );
      }
    ).open();
  }

  /** The submodule entries of a row's or folder's menu, above the ordinary ones. */
  private addSubmoduleEntries(menu: Menu, path: string): boolean {
    const sub = submoduleAt(this.lastStatus?.submodules, path);
    if (!sub) return false;
    menu.addItem((i) => i.setTitle(`Submodule: ${describeSubmodule(sub)}`).setIsLabel(true));
    menu.addItem((i) =>
      i
        .setTitle(sub.state === "not-checked-out" ? "Download submodule" : "Update submodule to the recorded version")
        .setIcon("download")
        .onClick(() => void this.cmdUpdateSubmodules(sub.path))
    );
    if (sub.state !== "not-checked-out") {
      menu.addItem((i) =>
        i
          .setTitle("Commit inside submodule…")
          .setIcon("git-commit-horizontal")
          .onClick(() => this.cmdCommitInSubmodule(sub.path))
      );
    }
    menu.addSeparator();
    return true;
  }

  /** The untrack confirmation, shared by the notice-upgrade and the menu entry. */
  private offerUntrack(path: string, lead?: string): void {
    new ConfirmModal(
      this.app,
      {
        title: "Stop tracking this file?",
        body: [
          ...(lead === undefined ? [] : [lead]),
          `'${path}' stays on disk; a deletion enters the index for you to commit.`,
          "Once that commit reaches your other devices, their pull deletes their copy, or reports a conflict if it has local changes. The panel shows and resolves both.",
          "Without an ignore rule for the path, the next sync or commit stages the file right back.",
        ],
        confirmLabel: "Stop tracking",
        icon: "eye-off",
        danger: true,
      },
      async (ok) => {
        if (ok) await this.cmdUntrackFile(path);
      }
    ).open();
  }

  /** Stop tracking one file, keeping it on disk (`git rm --cached` semantics, runner v14). */
  async cmdUntrackFile(path: string): Promise<void> {
    const result = await this.runOperation("untrack-file", {
      path,
      protectedPaths: this.effectiveProtectedPaths(),
    });
    if (!result) return;
    if (!result.ok) {
      this.renderMutationError("Native Git: could not stop tracking the file", result);
      return;
    }
    this.absorbStatusData(result.data ?? {});
    new Notice(`No longer tracked (still on disk): ${path}. Commit the staged deletion to finish.`);
    // The ignore-rule half. Without one the next `git add -A` re-stages the
    // file, and the user just asked for the opposite; said, not done for them.
    if (!this.isGitignored(path) && !this.isExcluded(path)) {
      new Notice(`No ignore rule covers ${path} yet: the next sync or commit will track it again unless one is added.`);
    }
  }

  /** Scan object storage and confirm the estimated savings before pruning and repacking. Interrupted downloads can leave large temporary files. */
  async cmdMaintenance(): Promise<void> {
    const scan = await this.runOperation("maintenance-scan", {});
    if (!scan) return;
    if (!scan.ok) {
      new ResultModal(this.app, "Native Git: storage scan failed", [scan.error?.message ?? "Unknown error."], {
        stdout: scan.error?.stdout,
        stderr: scan.error?.stderr,
        isError: true,
      }).open();
      return;
    }
    this.absorbStatusData(scan.data ?? {});
    const before = parseCountObjects(scan.data?.countObjects ?? "");
    this.confirmMaintenance(before, scan.data?.rescueBranches ?? "");
  }

  /** Reuse the scan totals so confirmation needs no extra round trip. */
  private confirmMaintenance(before: ObjectStats, rescueBranches: string): void {
    const rescue = rescueBranches
      .split("\n")
      .map((s) => s.trim())
      .filter((s) => s !== "");
    new ConfirmModal(
      this.app,
      {
        title: `Free up ${formatSize(totalKb(before))}?`,
        body: maintenanceReportLines(before, rescue, this.footprintState()?.shallow === true),
        confirmLabel: "Clean up now",
        icon: "eraser",
      },
      async (ok) => {
        if (ok) await this.runMaintenanceSteps(before);
      }
    ).open();
  }

  private async runMaintenanceSteps(before: ObjectStats): Promise<void> {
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
    // Into the operation log as well as the modal: every bundle this feature
    // was debugged from carried four ok=true lines and no sizes, and the
    // numbers are the whole point of the operation.
    this.log.add(
      "info",
      "maintenance",
      `${verdict} (repack filter: ${repack.data?.repackFilter ?? "unknown"})`
    );
    new ResultModal(this.app, "Repository storage cleaned", [verdict]).open();
  }

  // ------------------------------------------------ repository footprint (v14)

  /** What the settings toggles reflect; null until a status has been heard. */
  footprintState(): { shallow: boolean; partial: boolean } | null {
    if (!this.lastStatus) return null;
    return {
      shallow: this.lastStatus.shallow === true,
      partial: this.lastStatus.partialFilter !== undefined,
    };
  }

  /** Runner v14 is what serves every footprint action. */
  footprintAvailable(): boolean {
    return this.lastRunnerVersion >= 14;
  }

  /**
   * Read the repository state on demand so the toggles work before the first
   * status refresh.
   */
  private async ensureFootprintState(): Promise<{ shallow: boolean; partial: boolean } | null> {
    const known = this.footprintState();
    if (known !== null) return known;
    const result = await this.runOperation("status");
    if (!result) return null;
    if (!result.ok) {
      if (result.error?.code === "REPO_MISSING" && !(await this.vaultHasRepository())) {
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
  private footprintChange(
    title: string,
    body: string[],
    confirmLabel: string,
    /** SHORT failure-window title of its own: reusing the question ran past
     * the modal's one line, and a truncated title states less than a plain one. */
    errTitle: string,
    action: BridgeAction,
    args: Record<string, unknown>,
    danger: boolean,
    after?: () => void
  ): Promise<void> {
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

  async cmdShallowEnable(): Promise<void> {
    const fp = await this.ensureFootprintState();
    if (fp === null) return;
    if (fp.shallow) {
      new Notice("History is already shallow on this device; the toggle now shows it.");
      return;
    }
    const depth = this.deviceSettings.shallowDepth;
    await this.footprintChange(
      "Limit history on this device?",
      [
        `Only the newest ${depth} commits stay on this device; older history leaves it. The remote and your other devices keep everything.`,
        "The history panels here reach only what stays, and restoring a file from an older commit is not possible on this device.",
        "This also clears git's local undo journal (the reflog) on this device: with it kept, the old commits stay pinned and the cut would free nothing for 90 days.",
        "Disk space returns after the next Clean up repository storage.",
      ],
      `Keep ${depth} commits`,
      "Native Git: shallow failed",
      "repo-shallow",
      { depth },
      true,
      () => new Notice(`History limited to the newest ${depth} commits on this device. Run Clean up repository storage to free the space.`)
    );
  }

  async cmdUnshallow(): Promise<void> {
    const fp = await this.ensureFootprintState();
    if (fp === null) return;
    if (!fp.shallow) {
      new Notice("The full history is already on this device; the toggle now shows it.");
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
      () => new Notice("Full history restored on this device.")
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
  async cmdShallowRefresh(): Promise<void> {
    const depth = this.deviceSettings.shallowDepth;
    await this.footprintChange(
      `Re-request the newest ${depth} commits?`,
      [
        `One bounded download: git asks the remote for the newest ${depth} commits, which is the window this device already keeps, and rewrites the shallow boundary as it lands.`,
        "Anything missing INSIDE that window comes back. Anything older was never on this device and still will not be, which is what the setting is for.",
        "Nothing is deleted and the history stays shortened.",
      ],
      `Re-request ${depth} commits`,
      "Native Git: could not re-request the history",
      "repo-shallow",
      { depth },
      false,
      () => new Notice(`Re-requested the newest ${depth} commits. Run the repair again to see what is left.`)
    );
  }

  async cmdPartialEnable(): Promise<void> {
    const fp = await this.ensureFootprintState();
    if (fp === null) return;
    if (fp.partial) {
      new Notice("Partial clone is already enabled on this device; the toggle now shows it.");
      return;
    }
    await this.footprintChange(
      "Enable partial clone on this device?",
      [
        "The repository is marked as a partial clone (blob:none): file content is fetched when something needs it, and the content of files your sparse checkout hides is never downloaded at all.",
        "'Show again (remove sparse exclusion)' will need the NETWORK from now on: materialising hidden files fetches their content from the remote.",
        "Old versions of files open on demand the same way, so file history needs the network for content this device has not fetched yet.",
        "Applies to this device only. Run Clean up repository storage afterwards to shed content that is already downloaded.",
      ],
      "Enable partial clone",
      "Native Git: partial clone failed",
      "repo-partial-enable",
      {},
      true,
      () => new Notice("Partial clone enabled on this device. Run Clean up repository storage to shed already-downloaded content.")
    );
  }

  async cmdPartialDisable(): Promise<void> {
    const fp = await this.ensureFootprintState();
    if (fp === null) return;
    if (!fp.partial) {
      new Notice("Partial clone is already off on this device; the toggle now shows it.");
      return;
    }
    await this.footprintChange(
      "Disable partial clone?",
      [
        "Everything the filter skipped is fetched from the remote first, one large download, and the repository is unmarked only once nothing is missing.",
      ],
      "Disable partial clone",
      "Native Git: partial clone stays",
      "repo-partial-disable",
      {},
      false,
      () => new Notice("Partial clone disabled; all content is local again.")
    );
  }

  /**
   * The one-time offer: sparse is hiding files, the runner can serve partial
   * clone, and the device is still downloading content it will never show.
   * Fires once per device; the settings toggle stays available either way.
   */
  private maybeOfferPartialForSparse(): void {
    if (this.deviceSettings.partialOfferShown) return;
    const st = this.lastStatus;
    if (!st || !st.sparse.enabled || st.partialFilter !== undefined) return;
    if (this.lastRunnerVersion < 14) return;
    this.deviceSettings = this.store.write({ partialOfferShown: true });
    void this.cmdPartialEnable();
  }

  async refreshExcludeList(): Promise<string[] | null> {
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
  private ruleListsStamp(): string {
    return JSON.stringify([
      this.gitignoreLines,
      this.excludeLines,
      this.lastStatus?.sparse?.enabled ?? null,
      this.deviceSettings.derivedProtectedPaths,
    ]);
  }

  /**
   * Rebuild affected settings when values change while the desktop window is
   * open.
   */
  private refreshRulePagesIfChanged(before: string): void {
    // A status changes several of these at once and reports once, at its end.
    if (this.absorbingStatus) return;
    if (this.ruleListsStamp() !== before) this.settingTab?.update();
  }

  /** True while one status is being taken in, so its parts do not each redraw the settings. */
  private absorbingStatus = false;

  private absorbExcludeList(raw: string | undefined): void {
    if (raw === undefined) return;
    const before = this.ruleListsStamp();
    this.excludeLines = parseIgnoreEntries(raw);
    this.refreshRulePagesIfChanged(before);
  }

  isExcluded(path: string): boolean {
    return ignoreEntryMatches(this.excludeLines, path);
  }

  // .gitignore is a plain tracked file in the vault: edited directly, no Termux.



  /**
   * Use the runner to edit the repository's .gitignore (ADR-003). A
   * vault-relative write can target a different file. The runner also separates
   * appended patterns with a newline.
   */
  private gitignoreAvailable(): boolean {
    return this.lastRunnerVersion >= 18 || this.lastRunnerVersion === 0;
  }

  private gitignoreNeedsNewerRunner(): void {
    new ResultModal(
      this.app,
      "Termux runner is too old for this",
      [
        `Editing .gitignore needs runner v18; this device answers with v${this.lastRunnerVersion}. It moved into the runner because the file lives at the repository root, which the plugin cannot reach once that is not the vault root.`,
        RUNNER_OUTDATED_HINT,
      ],
      {
        isError: true,
        actions: [
          {
            label: "Copy command & open Termux",
            cta: true,
            keepOpen: true,
            onClick: () => this.copyCommandAndOpenTermux(),
          },
        ],
      }
    ).open();
  }

  async loadGitignore(): Promise<string[]> {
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

  private absorbGitignoreList(raw: string | undefined): void {
    if (typeof raw !== "string") return;
    // Without a byte-order mark: an older runner sends the file as it is.
    this.gitignoreLines = raw.replace(/^\uFEFF/, "").split(/\r?\n/);
  }

  isGitignored(path: string): boolean {
    return ignoreEntryMatches(parseIgnoreEntries(this.gitignoreLines.join("\n")), path);
  }

  /**
   * Predict ignored paths from both rule files, including rules on parent
   * folders.
   */
  private ignoredByRules(repoPath: string): boolean {
    return (
      ignoreRuleCovers(parseIgnoreEntries(this.gitignoreLines.join("\n")), repoPath) ||
      ignoreRuleCovers(this.excludeLines, repoPath)
    );
  }

  /** The cached `.gitignore`, for the settings tab and for tests. */
  currentGitignoreLines(): string[] {
    return [...this.gitignoreLines];
  }

  /** `standalone = false`: bulk route; it warns and refreshes once itself. */
  async gitignoreAdd(entry: string, standalone = true): Promise<void> {
    const pattern = entry.trim();
    if (pattern === "" || hasControlChars(pattern)) {
      new Notice("Invalid .gitignore entry.");
      return;
    }
    if (!this.gitignoreAvailable()) return this.gitignoreNeedsNewerRunner();
    const result = await this.runOperation("gitignore-add", { pattern });
    if (!result) return;
    if (!result.ok) return this.renderMutationError("Native Git: .gitignore change failed", result);
    this.absorbGitignoreList(result.data?.gitignoreList);
    new Notice(`Added to .gitignore: ${pattern}`);
    if (standalone) {
      // The menu writes the anchored form (`/path`); the settings tab may hand
      // over any pattern, which simply matches no tracked path and warns nothing.
      this.warnIfRuleTargetsTracked([pattern.replace(/^\//, "").replace(/\/$/, "")]);
      await this.refreshAfterRuleChange(result.data);
    }
  }

  async gitignoreRemove(entry: string, standalone = true): Promise<void> {
    const pattern = entry.trim();
    if (pattern === "") return;
    if (!this.gitignoreAvailable()) return this.gitignoreNeedsNewerRunner();
    const result = await this.runOperation("gitignore-remove", { pattern });
    if (!result) return;
    if (!result.ok) return this.renderMutationError("Native Git: .gitignore change failed", result);
    this.absorbGitignoreList(result.data?.gitignoreList);
    new Notice(`Removed from .gitignore: ${pattern}`);
    if (standalone) await this.refreshAfterRuleChange(result.data);
  }

  isSparseExcluded(path: string): boolean {
    return this.deviceSettings.derivedProtectedPaths.includes(path);
  }

  lastKnownSparse(): SparseStateSummary | null {
    return this.lastStatus?.sparse ?? null;
  }

  currentExcludeLines(): string[] {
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
  async outputSnapshot(want: {
    runnerLog: boolean;
    past: boolean;
    opLog: boolean;
  }): Promise<RunnerOutputSnapshot> {
    const paths = new RuntimePaths(this.app.vault.configDir);
    const current = [...this.inFlight.values()].pop() ?? null;
    let stream = "";
    if (current !== null) {
      const raw = await this.client.readProgress(current.id);
      if (raw !== null) stream = progressForBundle(raw, 32 * 1024);
    } else {
      // Nothing running: keep showing the newest stream there is, because the
      // panel is usually opened just after something finished badly.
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
          const tail = text.slice(-8 * 1024);
          const nl = tail.indexOf("\n");
          runnerLog = redact(nl >= 0 && text.length > 8 * 1024 ? tail.slice(nl + 1) : tail).trimEnd();
        }
      } catch {
        runnerLog = "";
      }
    }
    let opLog = "";
    if (want.opLog) {
      // Already redacted and truncated on the way in; formatting is all that is
      // left. Newest last, like every other console in this panel.
      opLog = this.log
        .list()
        .map(
          (e) =>
            `${e.ts} [${e.level}] ${e.action}: ${e.message}` +
            (e.detail !== undefined ? `\n    ${e.detail.split("\n").join("\n    ")}` : "")
        )
        .join("\n");
    }
    let past: RunnerOutputPast[] = [];
    if (want.past) {
      const all = await this.collectProgressStreams(paths, 6);
      past = all
        .filter((s) => s.id !== current?.id)
        .slice(0, 5)
        // The action is the stream's own first line: the runner opens every one
        // with "<action> started", so nothing has to be remembered for it.
        .map((s) => ({ id: s.id, action: streamAction(s.text) ?? "operation", text: s.text }));
    }
    return {
      action: current?.action ?? null,
      stateText: this.progressText,
      requestId: current?.id ?? null,
      elapsedSeconds: current === null ? 0 : Math.round((Date.now() - current.startedAt) / 1000),
      timeoutSeconds: current?.timeoutSeconds ?? 0,
      stream,
      queued,
      companionAcked: current !== null && this.lastCompanionAckMs >= current.startedAt,
      lastVerdict: this.lastVerdict,
      runnerLog,
      past,
      opLog,
    };
  }

  /** Open (or reveal) the live output panel. */
  async openOutputPanel(): Promise<void> {
    const existing = this.app.workspace.getLeavesOfType(NGB_OUTPUT_VIEW);
    if (existing.length > 0) {
      const leaf = existing[0]!;
      await this.app.workspace.revealLeaf(leaf);
      // Obsidian defers sidebar views: a restored leaf answers to the type
      // while holding no real view yet, and `instanceof` is how that shows up.
      // Ask for the real one before deciding anything about it.
      await (leaf as { loadIfDeferred?: () => Promise<void> }).loadIfDeferred?.();
      const view = leaf.view;
      if (view instanceof RunnerOutputView) {
        // Whoever opens the panel is asking about NOW: land on the live tab,
        // not on whichever log was selected an hour ago.
        view.showLive();
        await view.tick();
        return;
      }
      // Rebuild restored leaves that have the right type but lack a live view
      // instance.
      this.log.add(
        "warn",
        "output-panel",
        `The output leaf held ${view ? view.getViewType() : "no view"}; recreating it.`
      );
      leaf.detach();
    }
    const leaf = this.app.workspace.getRightLeaf(false);
    if (!leaf) return;
    await leaf.setViewState({ type: NGB_OUTPUT_VIEW, active: true });
    await this.app.workspace.revealLeaf(leaf);
    await (leaf as { loadIfDeferred?: () => Promise<void> }).loadIfDeferred?.();
  }

  /**
   * Keep the newest complete progress streams. Timestamped names sort without
   * file metadata.
   */
  private async collectProgressStreams(
    paths: RuntimePaths,
    limit = 5
  ): Promise<{ id: string; text: string }[]> {
    const adapter = this.app.vault.adapter;
    let files: string[];
    try {
      if (!(await adapter.exists(paths.progressDir))) return [];
      files = (await adapter.list(paths.progressDir)).files.filter((f) => f.endsWith(".txt"));
    } catch {
      return [];
    }
    files.sort().reverse();
    const out: { id: string; text: string }[] = [];
    for (const f of files.slice(0, limit)) {
      try {
        const raw = await adapter.read(f);
        const name = f.slice(f.lastIndexOf("/") + 1);
        out.push({ id: name.replace(/\.txt$/, ""), text: progressForBundle(raw) });
      } catch {
        /* one unreadable stream must not lose the others */
      }
    }
    return out;
  }

  /** The one place the log window is built, so the share button cannot go missing from one of them. */
  openOperationLog(): void {
    new OperationLogModal(this.app, this.log, () => void this.cmdShareOperationLog()).open();
  }

  async cmdShareOperationLog(): Promise<void> {
    const paths = new RuntimePaths(this.app.vault.configDir);
    const root = paths.root;
    const adapter = this.app.vault.adapter;
    const runnerLogPath = `${root}/runner.log`;
    let runnerLog: string | null = null;
    try {
      if (await adapter.exists(runnerLogPath)) runnerLog = await adapter.read(runnerLogPath);
    } catch {
      runnerLog = null;
    }
    const progress = await this.collectProgressStreams(paths);
    const s = this.deviceSettings;
    const now = new Date().toISOString();
    const text = buildLogBundle({
      now,
      facts: {
        "Plugin version": this.manifest.version,
        "Runner version": this.lastRunnerVersion > 0 ? String(this.lastRunnerVersion) : "(unknown)",
        "Runner minimum": String(RUNNER_MIN_VERSION),
        Platform: Platform.isAndroidApp ? "Android app" : Platform.isMobile ? "mobile" : "desktop",
        "Obsidian requires": this.manifest.minAppVersion,
        "Profile for this vault": s.profileId || "(none yet)",
        "Repository root": describeRootOffset(this.rootOffset) || "the vault root",
        "Protected paths (effective)": this.effectiveProtectedPaths().join(", ") || "(none)",
        "Termux integration": String(s.termuxIntegrationEnabled),
      },
      entries: this.log.list(),
      runnerLog,
      progress,
    });
    const name = logBundleName(now);
    const filePath = `${root}/${name}`;
    try {
      await adapter.write(filePath, text);
    } catch (e) {
      new ResultModal(this.app, "Could not write the log bundle", [
        `Writing ${filePath} failed: ${String(e)}`,
      ], { isError: true }).open();
      return;
    }
    const nav = navigator as Navigator & {
      share?: (d: { files?: File[]; title?: string; text?: string }) => Promise<void>;
      canShare?: (d: { files?: File[] }) => boolean;
    };
    if (typeof nav.share === "function") {
      try {
        const file = new File([text], name, { type: "text/plain" });
        if (nav.canShare === undefined || nav.canShare({ files: [file] })) {
          await nav.share({ files: [file], title: "Native Git Bridge log" });
          return;
        }
      } catch {
        // A share the user dismissed and a share the platform refused look the
        // same from here, so both fall through to the window below rather than
        // being reported as a failure.
      }
    }
    new ResultModal(
      this.app,
      "Log bundle written",
      [
        `Saved to ${filePath} inside the vault.`,
        "That folder is excluded from git, so the file will not show up as a change.",
        "Android's share sheet is not reachable from inside Obsidian, and the companion cannot reach the file either: it holds one permission, to run Termux, and reading shared storage is not it. So either copy the whole bundle below, or put a copy where Obsidian's own Share can see it.",
      ],
      {
        stdout: text,
        actions: [
          {
            label: "Save as a note to share",
            cta: true,
            onClick: () => void this.saveLogBundleAsNote(text, name),
          },
        ],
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
  private async saveLogBundleAsNote(text: string, bundleName: string): Promise<void> {
    const notePath = `${bundleName.replace(/\.txt$/, "")}.md`;
    // Obsidian can share only indexed notes outside its config directory.
    // Exclude the log note locally before writing it.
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
      new Notice(`Could not write ${notePath}: ${String(e)}`);
      return;
    }
    this.openVaultFile(notePath);
    new Notice(
      excluded
        ? `Saved as ${notePath}. ${LOG_NOTE_GLOB} is excluded from git on this device, so it is not a change.`
        : `Saved as ${notePath}: git was not told to ignore it, so it shows as untracked.`
    );
    this.offerFileMenu(notePath);
  }

  /** Open the note's file menu when available so Share is easy to find. */
  private offerFileMenu(path: string): void {
    const file = this.app.vault.getAbstractFileByPath(path);
    if (!(file instanceof TFile)) return;
    const menu = new Menu();
    this.app.workspace.trigger("file-menu", menu, file, "more-options");
    // Top-centre: a menu anchored to a corner on a phone opens off the edge,
    // and there is no element here to anchor to: the button that opened it
    // belongs to a window that is closing.
    const win = this.app.workspace.containerEl.win;
    menu.showAtPosition({ x: Math.round(win.innerWidth / 2), y: 96 });
  }

  async cmdReapplySparse(): Promise<void> {
    new ConfirmModal(
      this.app,
      {
        title: "Reapply sparse checkout?",
        body: [
          "This runs 'git sparse-checkout reapply' in Termux to re-hide paths excluded by your sparse rules.",
          "It does not delete data from the repository; it only updates which files are materialized in the working tree.",
        ],
        confirmLabel: "Reapply sparse checkout",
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
              `Patterns now active: ${(result.data?.sparseList ?? "").split("\n").filter(Boolean).length}`,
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
  private isDarkTheme(): boolean {
    try {
      return activeDocument.body.classList.contains("theme-dark");
    } catch {
      return true;
    }
  }

  /** The colour set in force, or null while custom colours are switched off. */
  private activeColorSet(): NgbColorSet | null {
    if (!this.sharedPrefs.customColors) return null;
    return this.isDarkTheme() ? this.sharedPrefs.colorsDark : this.sharedPrefs.colorsLight;
  }

  diffColorVars(): Record<string, string> | null {
    const set = this.activeColorSet();
    return set ? diffColorVars(set) : null;
  }

  conflictColorVars(): Record<string, string> | null {
    const set = this.activeColorSet();
    return set ? conflictColorVars(set) : null;
  }

  /** Re-apply display preferences (and colours) to every open diff/conflict pane. */
  refreshDiffPanes(): void {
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
  async setSharedPref(patch: Partial<SharedUiPrefs>): Promise<void> {
    this.sharedPrefs = { ...this.sharedPrefs, ...patch };
    await this.saveData(this.sharedPrefs);
    if (patch.showExplorerSigns !== undefined) this.explorerSigns.apply();
    // Re-render open diff panes (from their cached diff: no Termux round
    // trip) so wrap/invisibles toggles apply immediately; refresh the panels
    // so a tree/list toggle applies too.
    for (const leaf of this.app.workspace.getLeavesOfType(NGB_DIFF_VIEW)) {
      const view = leaf.view;
      if (view instanceof DiffView) view.refreshDisplay();
    }
    // The file-history panel renders diffs with the same renderer, so the same
    // preferences (wrap, invisibles, colours) have to reach it.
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
  private absorbStatusData(d: Record<string, string>): void {
    if (typeof d.remoteUrl === "string") {
      this.lastRemoteUrl = d.remoteUrl;
      this.remoteKnown = true;
    }
    // A desktop names the folders it left out of the index because each is a
    // repository of its own. Said once, when it happens: the folder leaves
    // the panel for good, and a change nobody explained reads as a loss.
    if (typeof d.nestedExcluded === "string" && d.nestedExcluded !== "") {
      const folders = d.nestedExcluded.split("\n");
      this.log.add("info", "exclude-add", `Nested repositories excluded on this device: ${folders.join(", ")}`);
      this.notify(
        folders.length === 1
          ? `'${folders[0]}' is a repository of its own and was left out of this one (added to .git/info/exclude).`
          : `${folders.length} folders are repositories of their own and were left out of this one (added to .git/info/exclude).`
      );
    }
    // Update both roots before converting repository paths to vault paths.
    if (d.branchInfo || d.vaultInRepo !== undefined || d.repoInVault !== undefined) {
      this.rootOffset = parseRootOffset({
        vaultInRepo: d.vaultInRepo,
        repoInVault: d.repoInVault,
      });
    }
    // Remember what the runner said, so the next load knows the layout before
    // its first round trip. The runner is the authority (it holds both
    // directories); a pairing file is only the first word, and an older
    // runner that reports nothing means one root, which the store already says.
    if (d.vaultInRepo !== undefined || d.repoInVault !== undefined) {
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
    // Cache .gitignore from status so file menus can open without querying
    // Termux.
    const rulesBefore = this.ruleListsStamp();
    this.absorbingStatus = true;
    try {
      this.absorbStatusParts(d);
    } finally {
      this.absorbingStatus = false;
    }
    this.refreshRulePagesIfChanged(rulesBefore);
  }

  private absorbStatusParts(d: Record<string, string>): void {
    this.absorbGitignoreList(d.gitignoreList);
    // Use the exclude file returned with status to avoid another Termux request.
    this.absorbExcludeList(d.excludeList);
    // Refresh ignore settings with the new rules so their count agrees with the
    // displayed list.
    if (d.branchInfo) {
      this.repoMissingReported = false;
      this.noRepository = false;
    }
    if (typeof d.rescueBranches === "string") this.offerRescueCleanup(d.rescueBranches);
    if (!d.branchInfo) return;
    const status = parseStatusPorcelainV2(d.branchInfo);
    // v5+ runners enumerate the files git status collapses into "dir/" lines;
    // on older runners the field is simply absent and folders stay opaque.
    if (d.untrackedChildren !== undefined)
      status.untrackedChildren = groupUntrackedChildren(d.untrackedChildren, status.untracked);
    const sparse = parseSparseState({
      sparseEnabled: d.sparseEnabled ?? "",
      sparseCone: d.sparseCone ?? "",
      sparseList: d.sparseList ?? "",
      skipWorktreeCount: d.skipWorktreeCount,
      lsFilesV: d.lsFilesV,
    });
    this.absorbSparsePatterns(sparse);
    const submodules = withEntryFlags(parseSubmoduleStatus(d.submoduleStatus), [
      ...status.staged,
      ...status.unstaged,
      ...status.conflicted,
    ]);
    const submodulesBefore = this.lastStatus?.submodules ?? [];
    this.lastStatus = {
      status,
      sparse,
      submodules,
      lastCommit: parseLastCommit(d.lastCommit ?? ""),
      fetchedAt: new Date().toLocaleString(),
      fetchedAtMs: Date.now(),
      mergeInProgress: d.mergeInProgress === "true",
      mergeMsg: d.mergeMsg?.trim() ? d.mergeMsg : undefined,
      // Absent on runners older than this one, which is exactly "no rebase":
      // an old runner cannot report a state it does not look for, and treating
      // the missing field as `true` would put a banner on every panel.
      rebaseInProgress: d.rebaseInProgress === "true",
      shallow: d.shallow === "true",
      partialFilter: d.partialFilter?.trim() ? d.partialFilter.trim() : undefined,
      // Tri-state on purpose: a runner older than v15 does not report the
      // field, and "unknown" must not read as "no credentials": that would
      // send every re-clone on an old runner to the Termux terminal.
      credsConfigured: d.credsConfigured === undefined ? undefined : d.credsConfigured === "true",
    };
    this.statusStale = false;
    this.maybeHintSubmodules(submodulesBefore, submodules);
    // Reload history when a merge ends so the pending merge row disappears.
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
  private absorbSparsePatterns(sparse: SparseStateSummary): void {
    // Derived from what git itself reports; disabled sparse derives an empty
    // set, because after a re-clone the sparse configuration is simply gone.
    const candidates = sparse.enabled ? sparseExclusionPaths(sparse.patterns) : [];
    const validated = validateProtectedPaths(candidates);
    const derived = validated.ok ? validated.normalized : [];
    const prev = this.deviceSettings.derivedProtectedPaths;
    const missing = prev.filter((p) => !derived.includes(p));
    if (missing.length > 0) {
      // Ask once per mismatched set whether to restore sparse rules or release
      // protection.
      this.offerSparseReconcile(missing, derived);
      return;
    }
    // Everything protected is hidden again, so the question is settled. If
    // the same path comes back later, that is a new event and is asked anew.
    this.sparseReconcileOffered.clear();
    if (derived.length === prev.length && derived.every((p, i) => p === prev[i])) return;
    this.deviceSettings = this.store.write({ derivedProtectedPaths: derived });
    this.log.add(
      "info",
      "sparse",
      `Derived protected paths refreshed from sparse exclusions: ${derived.join(", ") || "(none)"}.`
    );
  }

  /** Sets of no-longer-hidden protected paths already asked about this session. */
  private sparseReconcileOffered = new Set<string>();
  private offerSparseReconcile(missing: string[], remaining: string[]): void {
    const sig = missing.join("\n");
    if (this.sparseReconcileOffered.has(sig)) return;
    this.sparseReconcileOffered.add(sig);
    const plural = missing.length === 1 ? "path" : "paths";
    new ResultModal(
      this.app,
      "Protected paths are no longer hidden",
      [
        `${missing.length} ${plural} this device protects ${missing.length === 1 ? "is" : "are"} no longer excluded by the repository's sparse checkout: after a re-clone, or after the rules were changed outside the plugin:`,
        ...missing,
        "Hide & protect again puts the sparse exclusion back (this device only; the files leave the working tree, nothing leaves the repository). Release accepts the new state: the paths stay visible and lose the protection. Until you choose, the protection stays on.",
      ],
      {
        actions: [
          {
            label: "Hide & protect again",
            cta: true,
            onClick: () => void this.reapplySparseExclusions(missing),
          },
          {
            label: "Release protection",
            onClick: () => {
              this.deviceSettings = this.store.write({ derivedProtectedPaths: remaining });
              this.log.add("info", "sparse", `Protection released for: ${missing.join(", ")}.`);
              new Notice(`No longer protected: ${missing.join(", ")}.`);
              this.pushStatusToView();
            },
          },
        ],
      }
    ).open();
  }

  /**
   * Re-hide the given paths one by one; each add refreshes the derived set.
   * skipConfirm: the reconcile window the user just answered WAS the
   * confirmation, and one question per path would ask it three more times.
   */
  private async reapplySparseExclusions(paths: string[]): Promise<void> {
    for (const p of paths) {
      await this.cmdSparseExclude(p, true, true);
    }
  }

  /**
   * The protected set actually enforced: manual paths plus (unless disabled)
   * the exclusions git itself reports. Every operation argument goes through
   * here: never through deviceSettings.protectedPaths directly.
   */
  effectiveProtectedPaths(): string[] {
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
  private renderStatusFailure(result: BridgeResult): void {
    const err = result.error;
    // The button copies a command for Termux. A desktop's message already
    // carries the command for its own terminal.
    const ownership =
      this.bridgeKind === "companion" &&
      looksLikeDubiousOwnership(`${err?.message ?? ""}\n${err?.stderr ?? ""}`, err?.stdout);
    this.statusBar?.set("error");
    new ResultModal(this.app, "Native Git: status failed", [err?.message ?? "Unknown error."], {
      stdout: err?.stdout,
      stderr: err?.stderr,
      isError: true,
      actions: ownership
        ? [
            {
              label: "Copy the safe.directory fix…",
              cta: true,
              keepOpen: true,
              onClick: () => this.cmdFixSafeDirectory(),
            },
          ]
        : undefined,
    }).open();
  }

  /** Shared error rendering for mutating operations. Never a bare "failed". */
  private renderMutationError(title: string, result: BridgeResult): void {
    const err = result.error;
    const d = result.data ?? {};
    // A failure with no status attached leaves the panel describing a
    // repository from before the operation. Say so rather than keep asserting
    // it; the next refresh clears it.
    if (!d.branchInfo) {
      this.statusStale = true;
      this.pushStatusToView();
    }
    // A FAILED operation still changed what the user should see (a rejected
    // pull leaves dirty files, a conflict leaves markers): v6 runners attach
    // fresh status fields to error results, absorb them before rendering.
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
        abortMerge: () => this.cmdAbortMerge(),
      }).open();
      return;
    }
    this.statusBar?.set("error");
    // git's own reason in the BODY, not only behind the fold. "git pull failed
    // during sync." names the step and not the cause, and on a repository this
    // size the cause is followed by two hundred lines of progress, so the one
    // sentence that mattered ("Please commit your changes or stash them before
    // you merge") could only be found by expanding stderr and scrolling back.
    const reason = summarizeGitError(err?.stderr, err?.stdout);
    // Offer repair only for recognized object-store faults. Keep Git's error for
    // other failures.
    const termux = this.bridgeKind === "companion";
    const corrupt = termux && looksLikeObjectCorruption(err?.stderr, err?.stdout);
    // Route lock errors from every action through the same check before offering
    // removal.
    const staleLock = !corrupt && looksLikeStaleLock(err?.stderr, err?.stdout);
    // Check the runner's message as well as stderr for missing identity and
    // ownership errors.
    const identity =
      termux && !corrupt && !staleLock &&
      needsGitIdentity(`${err?.message ?? ""}\n${err?.stderr ?? ""}`, err?.stdout);
    const ownership =
      termux && !corrupt && !staleLock && !identity &&
      looksLikeDubiousOwnership(`${err?.message ?? ""}\n${err?.stderr ?? ""}`, err?.stdout);
    // Offer credential setup when a remote operation reports an expired or
    // revoked token.
    const credentials =
      termux && !corrupt && !staleLock && !identity && !ownership &&
      needsTermuxCredentials(`${err?.message ?? ""}\n${err?.stderr ?? ""}`, err?.stdout);
    // Desktop authentication failures need a login for this remote on this
    // computer.
    const desktopLogin =
      this.bridgeKind === "direct" && this.desktop !== null && !staleLock &&
      needsTermuxCredentials(`${err?.message ?? ""}\n${err?.stderr ?? ""}`, err?.stdout);
    let tried = "";
    let route: LoginRoute | null = null;
    if (desktopLogin) {
      tried = loginPlacesTried(this.desktop!.known()?.loginTried ?? []);
      this.lastLoginHost = hostFromCredentialError(`${err?.stderr ?? ""}\n${err?.message ?? ""}`);
      route = loginRoute(
        this.desktop!.platform,
        this.desktop!.known()?.repoDir ?? "",
        hostFromCredentialError(`${err?.stderr ?? ""}\n${err?.message ?? ""}`),
        this.desktop!.lastCandidates,
        this.desktop!.known()?.git?.path ?? ""
      );
      // The next network command asks the computer again: a login saved
      // after this window is then found without a restart.
      this.desktop!.forgetLogin();
    }
    // Only where the history is shortened: there "unrelated" means the cut
    // hid the shared commit, and the repair deepens until it is back. On a
    // full history the two really are unrelated, and that is the user's call.
    const shallowCut =
      !corrupt && !staleLock && !identity && !ownership && !credentials &&
      this.footprintState()?.shallow === true &&
      looksLikeUnrelatedHistories(err?.stderr, err?.stdout);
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
        "This is not about the operation you ran: the repository's object database is damaged. " +
          "An empty object file is what git leaves when it was stopped mid-write: Android does " +
          "that to Termux in the background, and a cancelled operation can do it too.",
        "The repair removes only files that are EMPTY, which cannot contain anything, and then " +
          "fetches to bring the real objects back from the remote. Nothing that holds data is touched."
      );
    }
    if (staleLock) {
      lines.push(
        "",
        "A lock file is blocking git: a process that was stopped mid-write leaves .git/index.lock " +
          "behind, and every operation fails on it until the file is removed. The button below first " +
          "checks how old the lock is and whether a git is still running, and asks before it removes anything."
      );
    }
    if (identity) {
      lines.push(
        "",
        "git has no name and email to sign this repository's commits with: a re-clone brings a " +
          "fresh .git, and the local identity dies with the old one. The button copies the command " +
          "that sets a LOCAL identity at the Termux terminal; what you type there never reaches the plugin."
      );
    }
    if (ownership) {
      lines.push(
        "",
        "git refuses to touch this repository because its files belong to another uid: the normal " +
          "state of Android shared storage. The one-line fix tells git to trust exactly this " +
          "directory; the button copies it and opens Termux."
      );
    }
    if (credentials) {
      lines.push(
        "",
        "The remote refused the credentials this repository has saved: what a token that expired " +
          "or was revoked looks like from here. Nothing but a terminal can fix it: the runner is " +
          "never allowed to prompt, because a prompt nobody can answer is an operation that hangs. " +
          "The button copies the command that asks again in Termux and opens it; what you type " +
          "there is saved there and never reaches the plugin."
      );
    }
    if (desktopLogin) {
      lines.push(
        "",
        "No login for this remote was found on this computer" + (tried !== "" ? ` (looked in: ${tried}).` : "."),
        "A Git client's own sign-in (Sourcetree, Fork, GitHub Desktop) stays inside that client; other programs cannot use it.",
        "Press Sign in: choose the account, then sign in through the browser (OAuth) or with an access token. " +
          `The login is kept in ${this.desktop!.loginStore.label}, and git takes it from there.`
      );
    }
    new ResultModal(this.app, title, lines, {
      stdout: err?.stdout,
      stderr: err?.stderr,
      isError: true,
      // One cause, one button. The flags above are already mutually
      // exclusive, so the first match is the only match; a chain of five
      // ternaries was where that stopped being readable.
      actions: desktopLogin && route !== null
        ? this.desktopLoginActions(route)
        : this.mutationErrorAction({ corrupt: corrupt || shallowCut, staleLock, identity, ownership, credentials }),
    }).open();
  }

  /** A desktop that found no login: sign in from the plugin, or fetch again after signing in elsewhere. */
  private desktopLoginActions(_route?: LoginRoute): ResultModalAction[] {
    return [
      { label: "Sign in…", cta: true, onClick: () => void this.cmdSignIn() },
      { label: "Fetch again", onClick: () => void this.fetchAgainChecked() },
    ];
  }

  /** The host of the remote that last refused for want of a login. */
  private lastLoginHost = "";

  /**
   * Remember the selected login for this repository so future requests use the
   * same account.
   */
  async cmdSignIn(): Promise<void> {
    const d = this.bridgeKind === "direct" ? this.desktop : null;
    if (d === null) {
      new Notice("Signing in from the plugin works on a computer. On Android the login is the one saved in Termux.");
      return;
    }
    const remote = await d.remoteAccount();
    if (remote === null) {
      new Notice("This remote is not an https address (or there is none): with ssh, the key decides the account.");
      return;
    }
    // A Mac whose git has no way to the keychain (Sourcetree's own git, no
    // Apple tools) cannot keep a login: offer Apple's installer first.
    if (d.platform !== "darwin" && (await d.keychainHelper()) === null) {
      new ResultModal(this.app, "Native Git: one step before signing in", [missingStoreAdvice(d.platform)], {
        actions:
          d.platform === "win32"
            ? [{ label: "Open git-scm.com", cta: true, onClick: () => void window.open("https://git-scm.com/download/win") }]
            : undefined,
      }).open();
      return;
    }
    if (d.platform === "darwin" && (await d.keychainHelper()) === null) {
      new ResultModal(this.app, "Native Git: one step before signing in", [
        "The git this plugin uses on this Mac cannot reach the keychain, so a login could not be kept.",
        "Apple's command line developer tools bring a git that can. Press Install: macOS opens its own installer (a few minutes), then press Sign in again.",
      ], {
        actions: [
          {
            label: "Install…",
            cta: true,
            onClick: () =>
              void d.installAppleTools().then((ok) => {
                d.forget();
                new Notice(ok ? "Follow Apple's installer, then press Sign in again." : "macOS did not open its installer.");
              }),
          },
        ],
      }).open();
      return;
    }
    const found = await d.accounts(remote.host);
    const provider = oauthProviderFor(remote.host);
    const done = (login: string, store: string): void => {
      new Notice(`Signed in to ${remote.host} as ${login}. The login is kept in ${store}.`);
      void this.cmdFetch();
    };
    new SignInModal(this.app, {
      host: remote.host,
      choices: accountChoices(remote.user, remote.owner, found),
      oauthLabel: oauthReady(provider) ? provider.label : "",
      oauthNote:
        provider !== null && provider.app.clientId === "" || (provider?.id === "github" && provider.app.clientSecret === "")
          ? `The browser sign-in to ${provider?.label ?? remote.host} is not set up in this build of the plugin yet. Use an access token below.`
          : undefined,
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
        const loop = await openLoopback(state, undefined, undefined, loopbackPortFor(provider));
        if (loop === null) return "The plugin could not open a local address for the browser to return to (is another sign-in still waiting?).";
        const { verifier, challenge } = await pkcePair();
        window.open(authorizeUrl(provider, loop.redirectUri, state, challenge, account));
        const back = await loop.result;
        if ("error" in back) {
          return back.error === "access_denied"
            ? "Access was not allowed on the host's page."
            : back.error === "timeout"
              ? "The browser did not come back in ten minutes."
              : `The host answered: ${back.error}.`;
        }
        const http: Http = async (req) => {
          const r = await requestUrl({ url: req.url, method: req.method, headers: req.headers, body: req.body, throw: false });
          return { status: r.status, text: r.text };
        };
        let token: string;
        try {
          token = await exchangeCode(provider, http, back.code, loop.redirectUri, verifier);
        } catch (e) {
          return `The host did not give a token: ${(e as Error).message}`;
        }
        // The account is whoever allowed access in the browser.
        const login = (await fetchLogin(provider, http, token)) || account;
        const r = await d.saveLogin(remote.host, login, token);
        if (!r.ok) return r.error;
        if (login.toLowerCase() !== account.toLowerCase()) {
          new Notice(`The browser was signed in as ${login}, not ${account}: this repository now uses ${login}.`, 10000);
        }
        done(login, r.store);
        return "";
      },
    }).open();
  }

  /**
   * Which account the remote uses, chosen from those this computer is signed
   * in with, or a new one to sign in as. Desktop only: on Android the login
   * lives in Termux, where the plugin does not look.
   */
  async cmdChooseAccount(): Promise<void> {
    const d = this.bridgeKind === "direct" ? this.desktop : null;
    if (d === null) {
      new Notice("Choosing the account works on a computer. On Android the login is the one saved in Termux.");
      return;
    }
    const remote = await d.remoteAccount();
    if (remote === null) {
      new Notice("This remote is not an https address (or there is none): with ssh, the key decides the account.");
      return;
    }
    const accounts = await d.accounts(remote.host);
    new AccountModal(this.app, {
      host: remote.host,
      current: remote.user,
      accounts,
      onPick: (user, known) => void this.useAccount(remote.host, user, known, accounts),
    }).open();
  }

  private async useAccount(host: string, user: string, known: FoundAccount | undefined, all: FoundAccount[]): Promise<void> {
    const d = this.desktop!;
    const set = await d.setAccount(host, user);
    if (!set.ok) {
      new Notice("git could not write the account into this repository's settings.");
      await set.undo();
      return;
    }
    // GitHub CLI hands out only its active account's login. Switching it is
    // a change for the whole computer, so it is asked, never assumed.
    const ghHas = all.some((a) => a.source === "gh" && a.user.toLowerCase() === user.toLowerCase());
    const ghActive = all.find((a) => a.source === "gh" && a.active === true);
    if (ghHas && ghActive !== undefined && ghActive.user.toLowerCase() !== user.toLowerCase()) {
      const yes = await new Promise<boolean>((resolve) =>
        new ConfirmModal(
          this.app,
          {
            title: "Switch GitHub CLI's account?",
            body: [
              `GitHub CLI gives its login only for its active account, now ${ghActive.user}.`,
              `To use ${user} here, it has to become the active account. Other programs that use GitHub CLI (and gh in Terminal) will then use ${user} too.`,
            ],
            confirmLabel: `Switch to ${user}`,
          },
          resolve
        ).open()
      );
      if (yes && !(await d.ghSwitch(host, user))) new Notice("GitHub CLI did not switch the account.");
    }
    const found = await d.checkLogin();
    if (found !== null) {
      new Notice(`${host} accepts ${user} (login from ${found}).`);
      void this.cmdFetch();
      return;
    }
    if (known !== undefined) {
      // An account the computer knows, refused by the remote: put the old choice back.
      await set.undo();
      new ResultModal(this.app, "Native Git: account not accepted", [
        `${host} did not accept the login saved for ${user} (${accountSourceLabel(known.source)}). The previous account is back.`,
        "The login may have expired, or this account has no access to the repository.",
      ], { isError: true }).open();
      return;
    }
    // A new name: keep it, and sign in as it.
    new ResultModal(this.app, `Native Git: sign in as ${user}`, [
      `This computer has no login for ${user} at ${host} yet. The repository now asks for ${user}.`,
      "Press Sign in: through the browser (OAuth) or with an access token.",
    ], { actions: this.desktopLoginActions() }).open();
  }

  /**
   * "Fetch again" after a sign-in: when GitHub CLI's active account is not
   * the one this repository asks for (the browser was signed in to another
   * one), say so and offer the ways out instead of failing the same way.
   */
  private async fetchAgainChecked(): Promise<void> {
    const d = this.bridgeKind === "direct" ? this.desktop : null;
    const remote = d !== null ? await d.remoteAccount() : null;
    if (d === null || remote === null || remote.user === "") return void this.cmdFetch();
    const all = await d.accounts(remote.host);
    const active = all.find((a) => a.source === "gh" && a.active === true);
    const wanted = remote.user;
    if (active === undefined || active.user.toLowerCase() === wanted.toLowerCase()) return void this.cmdFetch();
    if ((await d.checkLogin()) !== null) return void this.cmdFetch();
    const ghHasWanted = all.some((a) => a.source === "gh" && a.user.toLowerCase() === wanted.toLowerCase());
    const actions: ResultModalAction[] = [
      { label: `Use ${active.user} here`, cta: true, onClick: () => void this.useAccount(remote.host, active.user, active, all) },
    ];
    if (ghHasWanted) {
      actions.push({ label: `Switch GitHub CLI to ${wanted}`, onClick: () => void this.useAccount(remote.host, wanted, all.find((a) => a.user.toLowerCase() === wanted.toLowerCase()), all) });
    }
    actions.push({ label: "Choose the account…", onClick: () => void this.cmdChooseAccount() });
    new ResultModal(this.app, "Native Git: another account signed in", [
      `GitHub CLI is signed in as ${active.user}, and this repository uses ${wanted}.`,
      `Use ${active.user} for this repository, or sign in as ${wanted}` + (ghHasWanted ? " (GitHub CLI already knows it)." : " (in the browser, switch to that account first)."),
    ], { isError: true, actions }).open();
  }

  /** The single button a recognised failure carries, or none. */
  private mutationErrorAction(cause: {
    corrupt: boolean;
    staleLock: boolean;
    identity: boolean;
    ownership: boolean;
    credentials: boolean;
  }): ResultModalAction[] | undefined {
    if (cause.corrupt) {
      return [{ label: "Repair the repository", cta: true, onClick: () => void this.cmdRepairObjects() }];
    }
    if (cause.staleLock) {
      return [{ label: "Check and remove the lock…", cta: true, onClick: () => this.cmdRepairStaleLock() }];
    }
    if (cause.identity) {
      return [{ label: "Set the git identity…", cta: true, keepOpen: true, onClick: () => this.cmdSetGitIdentity() }];
    }
    if (cause.ownership) {
      return [{ label: "Copy the safe.directory fix…", cta: true, keepOpen: true, onClick: () => this.cmdFixSafeDirectory() }];
    }
    if (cause.credentials) {
      return [{ label: "Enter the credentials in Termux…", cta: true, keepOpen: true, onClick: () => this.cmdEnterCredentials() }];
    }
    return undefined;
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
  cmdRepairStaleLock(): void {
    if (this.lastRunnerVersion >= 16) {
      void this.runStaleLockTriage();
      return;
    }
    this.confirmStaleLockKill([]);
  }

  private async runStaleLockTriage(): Promise<void> {
    const t = await this.runOperation("repair-triage", {});
    if (!t) return;
    if (!t.ok) return this.renderMutationError("Native Git: triage failed", t);
    this.absorbStatusData(t.data ?? {});
    const d = t.data ?? {};
    const procs = (d.liveProcesses ?? "")
      .split("\n")
      .map((s) => s.trim())
      .filter((s) => s !== "");
    const plan = decideStaleLock({
      lockExists: d.lockExists === "true",
      lockAgeSeconds:
        d.lockAgeSeconds === undefined || d.lockAgeSeconds === ""
          ? null
          : Number(d.lockAgeSeconds),
      liveGit: d.liveGit === "true",
      liveProcesses: procs,
    });
    if (plan.kind === "no-lock") {
      new Notice("No lock file is there: it may have been released already.");
      return;
    }
    const desktop = this.bridgeKind === "direct";
    const age = describeLockAge(d.lockAgeSeconds);
    const removeWithoutStopping = async (): Promise<void> => {
      const result = await this.runOperation("repair-stale-lock", { skipKill: true });
      if (!result) return;
      if (!result.ok) return this.renderMutationError("Native Git: unlock failed", result);
      this.absorbStatusData(result.data ?? {});
      new Notice(
        result.data?.lockRemoved === "true"
          ? "Lock removed. Nothing was stopped. Run the operation again."
          : "No lock file was there: it may have been released already. Run the operation again."
      );
    };
    if (plan.kind === "corpse") {
      // Nothing can be holding it, so removing it is safe; it is still the
      // user's repository and the user's yes.
      new ConfirmModal(
        this.app,
        {
          title: "Remove the leftover git lock?",
          body: [
            `.git/index.lock was written ${age}.`,
            desktop
              ? "No git command that writes the index is running on this computer, so nothing is holding it: it was left by a git that was stopped mid-write."
              : "Nothing else is running in Termux, so nothing is holding it: it was left by a git that Android stopped mid-write.",
            "Removing it stops nothing and changes no file of yours. After that, run the operation again.",
          ],
          confirmLabel: "Remove the lock",
          icon: "lock-open",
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
          `Running now:\n${procs.join("\n")}`,
        ],
        {
          isError: true,
          actions: [
            desktop
              ? { label: "Remove the lock anyway…", onClick: () => this.confirmDesktopLockRemoval(procs, age, removeWithoutStopping) }
              : {
                  label: "Stop Termux & delete anyway…",
                  onClick: () => this.confirmStaleLockKill(procs),
                },
          ],
        }
      ).open();
      return;
    }
    // Something is alive and the lock is old: a session that exists and may
    // have been forgotten. A desktop stops nothing, so it only asks.
    if (desktop) return this.confirmDesktopLockRemoval(procs, age, removeWithoutStopping);
    this.confirmStaleLockKill(procs, age);
  }

  /**
   * A desktop never stops another program. When a git is still running, the
   * window names it and leaves the decision with the user: close what
   * started it, or remove the lock knowing a write may be under way.
   */
  private confirmDesktopLockRemoval(procs: string[], age: string, remove: () => Promise<void>): void {
    new ConfirmModal(
      this.app,
      {
        title: "A git process is still running",
        body: [
          `.git/index.lock was written ${age}, and a git command that writes the index is running on this computer (process, command, how long):`,
          ...procs.slice(0, 8),
          "It may be working in another repository, or it may be the one holding this lock. Close the Git client or terminal that started it and check again; that is the safe way.",
          "Removing the lock while a git is writing here can leave the repository damaged. Nothing is stopped by this plugin.",
        ],
        confirmLabel: "Remove the lock anyway",
        icon: "lock-open",
        danger: true,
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
  private confirmStaleLockKill(procs: string[], age = ""): void {
    new ConfirmModal(
      this.app,
      {
        title: "Delete the stale git lock?",
        body: [
          ".git/index.lock guards the repository while one git process writes. A process Android killed leaves it behind, and every operation then fails with 'another git process seems to be running'.",
          "To make the removal safe, EVERY Termux process is stopped first, including a terminal session, if one is open, and the runner arrives in a fresh Termux started by the trigger. Only then is the lock file deleted.",
          ...(age === "" ? [] : [`The lock was written ${age}.`]),
          procs.length > 0
            ? `What is running in Termux and stops now (process, then how long it has run): ${procs.join(", ")}. A session that has sat there for hours is a forgotten one; one started a minute ago is somebody at work.`
            : "Do not run this while a download you started in Termux is still visibly working.",
        ],
        confirmLabel: "Stop Termux & delete the lock",
        icon: "lock-open",
        danger: true,
      },
      async (ok) => {
        if (!ok) return;
        const result = await this.runOperation("repair-stale-lock", {});
        if (!result) return;
        if (!result.ok) return this.renderMutationError("Native Git: unlock failed", result);
        this.absorbStatusData(result.data ?? {});
        const killed = (result.data?.killedProcesses ?? "")
          .split("\n")
          .filter((s) => s.trim() !== "").length;
        new Notice(
          result.data?.lockRemoved === "true"
            ? `Stale lock removed${killed > 0 ? ` (${killed} process${killed === 1 ? "" : "es"} stopped)` : ""}. Run the operation again.`
            : "No lock file was there: it may have been released already. Run the operation again."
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
  private openTermuxCommandModal(opts: {
    command: string | null;
    title: string;
    body: string[];
  }): void {
    if (opts.command === null) {
      new Notice(
        "Set the repository path in settings first: the command addresses the vault by its absolute path in Termux."
      );
      return;
    }
    const cmd = opts.command;
    void navigator.clipboard.writeText(cmd);
    new Notice("Command copied - long-press in Termux to paste, then Enter.");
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
          },
        },
      ],
    }).open();
  }

  /**
   * The identity fix as a button. The values are TYPED at the terminal and
   * stay in Termux; the command ends by listing the two key
   * NAMES back, so git itself confirms visibly that both now exist.
   */
  cmdSetGitIdentity(): void {
    this.openTermuxCommandModal({
      command: identitySetupCommand(this.deviceSettings.repoPathHint),
      title: "Set the git identity in Termux",
      body: [
        "1. The command is copied. In Termux: paste, Enter, then type the name and the email git should sign this repository's commits with. git answers with the two keys it now has: the values stay in Termux.",
        "2. Come back and run the operation again. The identity is LOCAL to this repository, so a global one is no longer needed for it.",
      ],
    });
  }

  /**
   * The `safe.directory` fix as a button. A repository git refuses cannot be
   * repaired through an ordinary action: the runner rejects the profile
   * before the dispatcher, so the clipboard command avoids adding a dispatch state before validation.
   */
  cmdFixSafeDirectory(): void {
    this.openTermuxCommandModal({
      command: safeDirectoryCommand(this.deviceSettings.repoPathHint),
      title: "Allow git to use this repository",
      body: [
        "1. The command is copied. In Termux: paste, Enter. It tells git to trust exactly this directory: the files on shared storage belong to another uid, which is why git refuses them.",
        "2. Come back and run the operation again.",
      ],
    });
  }

  /**
   * Removing a global helper affects other repositories. Keep that decision in
   * Termux and offer a local reset separately.
   */
  cmdDropGlobalCredHelper(): void {
    this.openTermuxCommandModal({
      command: dropGlobalCredHelperCommand(),
      title: "Remove the global credential helper",
      body: [
        "1. The command is copied. In Termux: paste, Enter. One line, no output: it removes credential.helper from the GLOBAL git configuration and reads no value.",
        "2. Come back and press Check again: the helper is gone from the scope list. This affects every repository on the device, not only this vault: ones with a helper of their own keep working; any that relied on the global one asks for credentials again next time it reaches its remote.",
      ],
    });
  }

  /**
   * The terminal handles the credential prompt and saves the answer in the
   * repository's Termux profile.
   */
  cmdEnterCredentials(): void {
    this.openTermuxCommandModal({
      command: credentialsSetupCommand({
        repoPathHint: this.deviceSettings.repoPathHint,
        profileId: this.deviceSettings.profileId,
        remoteUrl: this.lastRemoteUrl,
      }),
      title: "Enter the credentials in Termux",
      body: [
        "1. The command is copied. In Termux: paste, Enter, then answer git's prompts: username and token for https, or the host-key question for ssh. The fetch that follows is the check: it either completes or says what is still wrong.",
        "2. Come back and run the operation again. What you typed is saved for this repository, in Termux, and the plugin needs no prompt.",
      ],
    });
  }

  /**
   * Presence and scope, never a value: which scopes hold user.name,
   * user.email and credential.helper, read from the status fields a v16
   * runner reports, with the two one-tap exits where they apply. The ordering
   * rule is absolute: the global identity is never offered for removal while
   * this repository has no local one.
   */
  async cmdCheckIdentity(): Promise<void> {
    const result = await this.runOperation("status", {});
    if (!result) return;
    if (!result.ok) return this.renderStatusFailure(result);
    this.absorbStatusData(result.data ?? {});
    const d = result.data ?? {};
    if (d.userNameScopes === undefined && d.userEmailScopes === undefined) {
      new ResultModal(
        this.app,
        "Termux runner is too old for this",
        [
          `The identity check needs runner v16; this device answers with v${this.lastRunnerVersion}.`,
          RUNNER_OUTDATED_HINT,
        ],
        { isError: true }
      ).open();
      return;
    }
    const scopesOf = (v?: string) =>
      (v ?? "").split("\n").map((s) => s.trim()).filter((s) => s !== "");
    const nameScopes = scopesOf(d.userNameScopes);
    const emailScopes = scopesOf(d.userEmailScopes);
    const helperScopes = scopesOf(d.credHelperScopes);
    const hasLocal = nameScopes.includes("local") && emailScopes.includes("local");
    const hasGlobal = nameScopes.includes("global") || emailScopes.includes("global");
    const hasAny = nameScopes.length > 0 && emailScopes.length > 0;
    const globalHelper = helperScopes.includes("global") || helperScopes.includes("system");
    const localHelper = helperScopes.includes("local");
    // Show each key beside its configuration scope.
    const scopeTone = (scopes: string[]): ResultTone =>
      scopes.includes("local") ? "ok" : scopes.length === 0 ? "bad" : "warn";
    const lines: ResultLine[] = [
      {
        note: hasAny ? "git can commit here." : "git has NO identity: the next commit or sync fails.",
        tone: hasAny ? "ok" : "bad",
      },
      {
        fact: "user.name",
        value: nameScopes.join(", ") || "not set",
        tone: scopeTone(nameScopes),
      },
      {
        fact: "user.email",
        value: emailScopes.join(", ") || "not set",
        tone: scopeTone(emailScopes),
      },
      {
        fact: "credential.helper",
        value: helperScopes.join(", ") || "not set",
        tone: globalHelper ? "warn" : helperScopes.length === 0 ? "bad" : "ok",
      },
      "Scopes only: no value is ever read.",
    ];
    if (!hasLocal) {
      lines.push({
        note: hasGlobal
          ? "No LOCAL identity: commits use the global one, and will again after every re-clone. Set a local one first: only then is removing the global one safe."
          : "No LOCAL identity. Set one below; the values are typed in Termux and stay there.",
        tone: hasGlobal ? "warn" : "bad",
      });
    } else if (hasGlobal) {
      lines.push({
        note: "A global identity also exists: every repository here WITHOUT a local one commits under it.",
        tone: "warn",
      });
    }
    if (globalHelper) {
      lines.push({
        note: "Helpers are asked global-first, so the global one answers BEFORE this repository's file.",
        tone: "warn",
      });
      if (localHelper) {
        lines.push({
          note: "This repository has its own, so the global one can go: that ends it for every other repository too.",
          tone: "warn",
        });
      }
    }
    const actions: { label: string; cta?: boolean; keepOpen?: boolean; onClick: () => void }[] = [];
    // Keep the identity command available for edits. Highlight it only when a missing
    // identity blocks commits.
    actions.push({
      label: hasLocal ? "Change the git identity…" : "Set the git identity…",
      cta: !hasLocal,
      keepOpen: true,
      onClick: () => this.cmdSetGitIdentity(),
    });
    if (hasLocal && hasGlobal) {
      actions.push({
        label: "Remove the global identity…",
        onClick: () => this.cmdDropGlobalIdentity(),
      });
    }
    if (globalHelper) {
      actions.push({
        label: "Prefer this repository's credentials…",
        onClick: () => this.cmdResetCredHelper(),
      });
      // The ordering rule, the same one the identity carries: the global
      // helper is never offered for removal while this repository has no
      // credential source of its own. The reset above is what creates one.
      if (localHelper) {
        actions.push({
          label: "Remove the global credential helper…",
          keepOpen: true,
          onClick: () => this.cmdDropGlobalCredHelper(),
        });
      }
    }
    // Re-running from inside the window: every button here changes what the
    // window reports, and the palette was the only way back to it. Last, so it never competes with the fix it verifies.
    actions.push({ label: "Check again", onClick: () => void this.cmdCheckIdentity() });
    new ResultModal(this.app, "Git identity check", lines, {
      actions: actions.length > 0 ? actions : undefined,
    }).open();
  }

  /**
   * Value-free removal (`--unset-all` reads nothing). Reached only from the
   * identity check, which offers it only while a local identity exists; the
   * runner enforces the same rule again, defense in depth.
   */
  private cmdDropGlobalIdentity(): void {
    new ConfirmModal(
      this.app,
      {
        title: "Remove the global git identity?",
        body: [
          "Removes user.name and user.email from Termux's global git configuration. The values are not read or shown anywhere.",
          "This repository keeps its own local identity. Any OTHER repository on this device without a local identity will refuse to commit until it gets one: that is the point: no more commits signed by accident.",
        ],
        confirmLabel: "Remove global identity",
        danger: true,
      },
      async (ok) => {
        if (!ok) return;
        const result = await this.runOperation("identity-drop-global", {});
        if (!result) return;
        if (!result.ok) return this.renderMutationError("Native Git: identity removal failed", result);
        this.absorbStatusData(result.data ?? {});
        new Notice("Global git identity removed.");
      }
    ).open();
  }

  /** The empty-value reset that stops a global helper answering first. */
  private cmdResetCredHelper(): void {
    new ConfirmModal(
      this.app,
      {
        title: "Prefer this repository's credentials?",
        body: [
          "A global credential helper currently answers before this repository's own credential file, so operations here can use another account's saved credentials.",
          "This writes two lines into the repository's LOCAL git config: an empty helper that stops the inherited list, then the profile's own credential file. The global configuration is not touched, and no credential is read or shown.",
          "If the profile's file is empty, the next network operation asks for credentials once, in Termux, and saves them there.",
        ],
        confirmLabel: "Make the local file win",
      },
      async (ok) => {
        if (!ok) return;
        const result = await this.runOperation("cred-helper-local-reset", {});
        if (!result) return;
        if (!result.ok) return this.renderMutationError("Native Git: credential reset failed", result);
        this.absorbStatusData(result.data ?? {});
        new Notice("This repository's own credential file now answers first.");
      }
    ).open();
  }

  private openVaultFile(path: string): void {
    const f = this.app.vault.getAbstractFileByPath(path);
    if (f instanceof TFile) void this.app.workspace.getLeaf(false).openFile(f);
    else new Notice(`Cannot open ${path} (not found in vault).`);
  }

  async cmdFetch(): Promise<void> {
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
  allowedSteps(automatic = false): AllowedSteps {
    const s = this.deviceSettings;
    const allowed: AllowedSteps = { pull: s.allowPull, commit: s.allowCommit, push: s.allowPush };
    if (!automatic) return allowed;
    // Nothing to pull from and nowhere to push: an automatic sync still
    // records the work locally, which is the part that needs no remote.
    const reachable: AllowedSteps = this.noRemote() ? { pull: false, commit: allowed.commit, push: false } : allowed;
    return allowedForAutomatic(reachable, this.pushDeniedRemote() !== "");
  }

  /** The remote that last refused a push from this device for lack of rights, or "". */
  pushDeniedRemote(): string {
    return this.store.getValue(PUSH_DENIED_KEY) ?? "";
  }

  /**
   * Cache push permission per remote until a real push contradicts it. A stale
   * branch, unavailable probe or network error leaves permission unknown.
   */
  async checkPushRights(automatic: boolean, quiet = false): Promise<"allowed" | "denied" | "unknown"> {
    // A runner from before the action would be met by the "runner too old"
    // window. Nobody asked for this check, so it is skipped without a word.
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
  pushRightsUnknown(): boolean {
    if (this.pushDeniedRemote() !== "") return false;
    return this.lastRemoteUrl === "" || this.store.getValue(PUSH_OK_KEY) !== this.lastRemoteUrl;
  }

  /** A step this device has switched off was asked for. Says so, unless nobody asked. */
  private refuseSwitchedOff(step: SyncStep, silent: boolean): void {
    this.log.add("info", step, `Not run: ${step} is switched off on this device.`);
    if (!silent) {
      new Notice(`Native Git: ${step} is switched off on this device (Settings, Automatic actions, Allow ${step}).`);
    }
  }

  /**
   * Clear a denial only after a successful push. Transport errors do not change
   * the permission verdict.
   */
  /** True when it opened a window of its own about the failure, so the caller shows no second one. */
  private notePushOutcome(result: BridgeResult, automatic: boolean, quiet = false): boolean {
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
    if (!looksLikePushDenied(err?.stderr, `${err?.stdout ?? ""}\n${err?.message ?? ""}`)) {
      return this.noteSizeRefusal(result, automatic, quiet);
    }
    const known = this.pushDeniedRemote() !== "";
    const remote = this.lastRemoteUrl || "the remote";
    this.store.setValue(PUSH_DENIED_KEY, remote);
    this.store.setValue(PUSH_OK_KEY, "");
    this.log.add("warn", "push", `The remote refused the push: this account has no right to write to ${remote}.`);
    // quiet: the caller shows its own window about the same fact.
    if (quiet || (known && automatic)) return false;
    // When the failure brought a status with it, count from that one; the
    // error window that follows would absorb it anyway, a moment too late.
    if (result.data?.branchInfo) this.absorbStatusData(result.data);
    const ahead = this.lastStatus?.status.ahead ?? 0;
    new ResultModal(
      this.app,
      "This account cannot push to the remote",
      [
        `The remote refused the push: the account this device signs in with may read ${remote} and not write to it.`,
        "Commits made here stay on this device. Every later pull then merges the remote into commits that can never leave, and the conflicts pile up locally.",
        "From now on nothing automatic commits or pushes on this device; pulling goes on. To make that the rule for the buttons as well, switch commit and push off. A push that succeeds clears this.",
      ],
      {
        isError: true,
        actions: [
          {
            label: "Switch commit and push off here",
            cta: true,
            onClick: () => {
              void this.updateDeviceSettings({ allowCommit: false, allowPush: false }).then(() =>
                new Notice("Native Git: this device only pulls now. Change it in Settings, Automatic actions.")
              );
            },
          },
          // The commits already made here are the other half of the problem:
          // switching off stops new ones, and these would still turn every
          // pull into a merge.
          ...(ahead > 0
            ? [
                {
                  label: `Undo the ${ahead === 1 ? "commit" : `${ahead} commits`} that cannot be pushed`,
                  onClick: () => void this.cmdUndoUnpushedCommits(ahead),
                },
              ]
            : []),
        ],
      }
    ).open();
    return false;
  }

  /** One notice per run of automatic pushes refused for size; a push that succeeds clears it. */
  private sizeRefusalNoticed = false;

  /**
   * Keep local files and back up the commits before undoing a push rejected for
   * size.
   */
  private noteSizeRefusal(result: BridgeResult, automatic: boolean, quiet: boolean): boolean {
    const err = result.error;
    const kind = pushRefusedForSize(err?.stderr, `${err?.stdout ?? ""}\n${err?.message ?? ""}`);
    if (kind === null) return false;
    this.log.add(
      "warn",
      "push",
      kind === "certain"
        ? "The remote refused the push for its size."
        : "The push broke off while it was being sent; with a large push that is usually the host's size limit."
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
    const undo =
      ahead > 0
        ? [
            {
              label: `Undo the ${ahead === 1 ? "commit" : `${ahead} commits`} that cannot be pushed`,
              onClick: () => void this.cmdUndoUnpushedCommits(ahead),
            },
          ]
        : [];
    const takeApart =
      "Undoing them keeps every file as it is and turns what they contained back into uncommitted changes, so the large file can be left out or the work committed in smaller parts.";
    if (kind === "certain") {
      new ResultModal(
        this.app,
        "The push is too large for the remote",
        [
          "The remote said that a file or the push as a whole is over its limit. Trying again will end the same way: the commit that holds it has to change first.",
          `${ahead === 1 ? "The commit" : "The commits"} made here ${ahead === 1 ? "stays" : "stay"} on this device until then. ${takeApart}`,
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
        `Try once more first. If it breaks off again, the push is too large for the remote. ${takeApart}`,
      ],
      {
        isError: true,
        actions: [{ label: "Push again", cta: true, onClick: () => void this.cmdPush() }, ...undo],
      }
    ).open();
    return true;
  }

  /**
   * Keep the rejected commits on a backup branch and preserve the files as
   * working changes.
   */
  async cmdUndoUnpushedCommits(ahead: number): Promise<void> {
    new ConfirmModal(
      this.app,
      {
        title: "Undo the commits that cannot be pushed?",
        body: [
          `This moves the branch back to what the remote has. ${
            ahead > 0 ? `The ${ahead} local commit${ahead === 1 ? "" : "s"}` : "The local commits"
          } stop being part of it, so later pulls are plain updates and not merges.`,
          "Every file on disk stays exactly as it is. What the commits contained shows up as uncommitted changes; keep them, or discard the ones you do not need from the panel.",
          "The commits are kept under a backup branch, so nothing becomes unrecoverable. Anything currently staged is unstaged.",
        ],
        confirmLabel: "Undo the commits",
        danger: true,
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
            `The commits are kept under the branch '${backup}'. Delete it with the button below once you are sure nothing in them is needed.`,
          ],
          {
            actions:
              backup !== ""
                ? [{ label: "Delete the backup branch", onClick: () => void this.cmdDropRescueBackup(backup) }]
                : undefined,
          }
        ).open();
      }
    ).open();
  }

  async cmdPull(silent = false): Promise<void> {
    if (!this.deviceSettings.allowPull) return this.refuseSwitchedOff("pull", silent);
    if (this.refuseWithoutRemote("pull", silent, () => void this.cmdPull())) return;
    const result = await this.runOperation("pull", {
      protectedPaths: this.effectiveProtectedPaths(),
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
  private async committableIssues(issues: PathLimitIssue[]): Promise<PathLimitIssue[]> {
    if (issues.length === 0) return issues;
    const protectedPaths = this.effectiveProtectedPaths();
    const inRepo = new Map<string, PathLimitIssue>();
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

  private async guardPathLimits(): Promise<boolean> {
    // Use Obsidian's live file list because a new note may not appear in the
    // last Git status.
    const candidates = this.app.vault.getFiles().map((f) => f.path);
    const issues = await this.committableIssues(checkPathLimits(candidates));
    if (issues.length === 0) return true;
    return new Promise((resolve) => {
      // The buttons close the window, and closing fires onDismiss too; this
      // keeps the decline path from outracing a decision already made.
      let handled = false;
      const shown = issues.slice(0, 8);
      const lines = [
        `${issues.length === 1 ? "One path is" : `${issues.length} paths are`} too long for other machines: the commit would succeed here and every other clone would fail to check it out ("Filename too long").`,
        ...shown.map(
          (i) =>
            `• ${i.path}` +
            (i.needsFolderRename ? ": a FOLDER name is the problem; rename it in Obsidian first" : "")
        ),
        ...(issues.length > shown.length ? [`…and ${issues.length - shown.length} more.`] : []),
      ];
      const renamable = issues.filter((i) => !i.needsFolderRename);
      new ResultModal(this.app, "Filenames too long for other machines", lines, {
        isError: true,
        actions: [
          ...(renamable.length > 0
            ? [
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
                          // fileManager, not adapter: this is the rename that
                          // updates every link pointing at the note.
                          await this.app.fileManager.renameFile(f, to);
                          taken.add(to);
                          renamed += 1;
                          this.log.add("info", "path-limits", `Renamed for other machines: ${i.path} → ${to}`);
                        } catch (e) {
                          this.log.add("error", "path-limits", `Could not rename ${i.path}: ${String(e)}`);
                        }
                      }
                      this.notify(`Native Git: shortened ${renamed} filename${renamed === 1 ? "" : "s"}.`);
                      resolve(renamed === issues.length);
                    })();
                  },
                },
              ]
            : []),
          {
            label: "Commit anyway",
            onClick: () => {
              handled = true;
              resolve(true);
            },
          },
        ],
        onDismiss: () => {
          if (!handled) resolve(false);
        },
      }).open();
    });
  }

  async cmdCommit(): Promise<void> {
    if (!this.deviceSettings.allowCommit) return this.refuseSwitchedOff("commit", false);
    if (!(await this.guardPathLimits())) return;
    // Committing a resolved merge: prefill git's own prepared message
    // ("Merge branch … # Conflicts: …") so the history reads like any merge.
    const mergeMsg = this.lastStatus?.mergeInProgress ? this.lastStatus.mergeMsg : undefined;
    // Show raw templates alongside device-local recents. Use Git's prepared
    // message during a merge.
    new CommitMessageModal(
      this.app,
      {
        title: mergeMsg ? "Commit merge" : "Commit changes",
        placeholder: "Commit message…",
        submitLabel: "Commit",
        initial: mergeMsg,
        recents: mergeMsg ? [] : this.recentCommitMessages(),
        templates: mergeMsg ? [] : [...this.sharedPrefs.commitTemplates],
        showVariablesHelp: !mergeMsg,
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
  async performCommit(message: string, mergeMsg?: string): Promise<void> {
    if (!this.deviceSettings.allowCommit) return this.refuseSwitchedOff("commit", false);
    if (message !== mergeMsg) this.rememberCommitMessage(message);
    const result = await this.runAskingAboutSize(
      "commit",
      {
        protectedPaths: this.effectiveProtectedPaths(),
        message: renderCommitTemplate(message, this.sharedPrefs.commitDateFormat),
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
        committed
          ? `Committed ${result.data?.newHead?.slice(0, 8) ?? ""}.`
          : "Nothing to commit (no staged changes after safety filtering).",
      ],
      result.data?.commitOutput
    );
  }

  /** Whether the last automatic sync was held back for size; one notice until a sync commits again. */
  private largeAutoNoticed = false;

  /**
   * Retry LARGE_COMMIT only after approval. Return null when the caller has
   * nothing left to report.
   */
  private async runAskingAboutSize(
    action: "commit" | "sync",
    args: Record<string, unknown>,
    silent: boolean
  ): Promise<BridgeResult | null> {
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
    const goAhead = await new Promise<boolean>((resolve) => {
      new ConfirmModal(
        this.app,
        {
          title: "This commit is large",
          body: largeCommitBody(report, limits),
          confirmLabel: "Commit anyway",
        },
        (confirmed) => resolve(confirmed)
      ).open();
    });
    if (!goAhead) return null;
    return this.runOperation(action, { ...args, ...largeCommitArgs(limits, true) });
  }

  async cmdPush(): Promise<void> {
    if (!this.deviceSettings.allowPush) return this.refuseSwitchedOff("push", false);
    if (this.refuseWithoutRemote("push", false, () => void this.cmdPush())) return;
    const result = await this.runOperation("push", {
      protectedPaths: this.effectiveProtectedPaths(),
    });
    if (!result) return;
    const explained = this.notePushOutcome(result, false);
    if (!result.ok) {
      // The window about the size already says what happened and offers the
      // way out; git's raw text in a second window on top of it hid that.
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
  renderedSlotMessage(slot: "sync-on-close" | "auto-commit" | "sync"): string {
    // The slots are DEVICE-LOCAL plain strings: each
    // device picks its own trigger messages, out of the shared template list.
    const s = this.deviceSettings;
    const t =
      slot === "sync-on-close"
        ? s.syncOnCloseTemplate
        : slot === "auto-commit"
          ? s.autoCommitTemplate
          : s.syncTemplate;
    return renderCommitTemplate(t, this.sharedPrefs.commitDateFormat);
  }

  /** This device's recently typed commit messages, newest first. */
  recentCommitMessages(): string[] {
    try {
      const raw = JSON.parse(this.store.getValue(RECENT_COMMIT_MESSAGES_KEY) ?? "[]") as unknown;
      return Array.isArray(raw) ? raw.filter((r): r is string => typeof r === "string") : [];
    } catch {
      return [];
    }
  }

  rememberCommitMessage(msg: string): void {
    const next = pushRecentMessage(
      this.recentCommitMessages(),
      msg,
      this.deviceSettings.recentCommitMessagesMax
    );
    this.store.setValue(RECENT_COMMIT_MESSAGES_KEY, JSON.stringify(next));
  }

  async cmdSync(message?: string, silent = false): Promise<void> {
    // An automatic sync without a remote goes on and commits (see
    // `allowedSteps`); a person pressing Sync is told what is missing.
    const localOnly = silent && this.noRemote();
    if (!localOnly && this.refuseWithoutRemote("sync", false, () => void this.cmdSync(message))) return;
    if (!(await this.guardPathLimits())) return;
    // Use Git's prepared message when completing a merge. Ordinary sync uses the
    // rendered template.
    const mergeMsg = this.lastStatus?.mergeInProgress ? this.lastStatus.mergeMsg : undefined;
    // Edits that arrive while the sync runs are NOT covered by it: remember
    // where the count stood when the request left, not when the result came.
    const editsAtStart = this.editCount;
    // `silent` is how the automatic callers (timer, on open) announce
    // themselves, and it is they who stop committing after a refused push.
    const plan = planSync(this.allowedSteps(silent));
    if (plan.kind === "none") {
      this.log.add(
        "info",
        "sync",
        localOnly
          ? "Not run: this repository has no remote, and commit is switched off or held back on this device."
          : "Not run: pull, commit and push are all switched off on this device."
      );
      if (!silent) {
        new Notice("Native Git: pull, commit and push are all switched off on this device (Settings, Automatic actions).");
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
        ...(silent ? { keepUnpublished: true } : {}),
      },
      silent
    );
    if (!result) return;
    // A sync that got as far as pushing says how the push went.
    const explained =
      (result.ok ? result.data?.pushed === "true" : true) && this.notePushOutcome(result, silent);
    if (!result.ok && explained) {
      // The size window already explains the failure and offers the way out.
      this.absorbStatusData(result.data ?? {});
      return;
    }
    if (!result.ok) {
      // "Sync failed" must not be read as "nothing happened". Since runner v13
      // sync may commit BEFORE the merge: only when the merge would otherwise
      // be refused, and that commit stands whatever the merge then does.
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
    this.store.setValue(LAST_SYNC_KEY, new Date().toLocaleString());
    // Everything Obsidian reported edited before the request left went into
    // this sync; what it did not push (an ignored file, say) the next status
    // reports, and the gate reads that too.
    this.editsSyncedUpTo = Math.max(this.editsSyncedUpTo, editsAtStart);
    const lines = [
      `Steps: ${(result.data?.steps ?? "").split(",").join(" → ")}`,
      `Committed: ${result.data?.committed ?? "false"} · Pushed: ${result.data?.pushed ?? "false"}`,
    ];
    this.log.add(
      "info",
      "sync",
      result.data?.unpublished === "true"
        ? "Sync completed. This branch is not on the remote; an automatic sync does not publish it. Press Sync to publish."
        : "Sync completed successfully."
    );
    if (silent) this.notify("Native Git: sync completed.");
    else this.reportSuccess("Native Git: sync completed", lines, result.data?.pullOutput);
  }

  /**
   * Run permitted steps in sync order when the device cannot perform a full
   * sync.
   */
  private async runSyncSteps(
    steps: SyncStep[],
    message: string,
    silent: boolean,
    editsAtStart: number,
    noRemote = false
  ): Promise<void> {
    const done: string[] = [];
    for (const step of steps) {
      const args: Record<string, unknown> = { protectedPaths: this.effectiveProtectedPaths() };
      if (step === "commit") args["message"] = message;
      if (step === "push" && silent) args["keepUnpublished"] = true;
      const result =
        step === "commit" ? await this.runAskingAboutSize("commit", args, silent) : await this.runOperation(step, args);
      if (!result) return;
      if (step === "push") this.notePushOutcome(result, silent);
      if (!result.ok) return this.renderMutationError(`Native Git: sync stopped at ${step}`, result);
      this.absorbStatusData(result.data ?? {});
      if (step === "pull") done.push("pulled");
      else if (step === "push") done.push(result.data?.unpublished === "true" ? "branch kept on this device" : "pushed");
      else done.push(result.data?.committed === "true" ? "committed" : "nothing to commit");
    }
    // Only a sync that sent the work out has dealt with the edits made before it.
    if (steps.includes("push")) {
      this.store.setValue(LAST_SYNC_KEY, new Date().toLocaleString());
      this.editsSyncedUpTo = Math.max(this.editsSyncedUpTo, editsAtStart);
    }
    const skipped = (["pull", "commit", "push"] as const).filter((s) => !steps.includes(s));
    const summary = noRemote
      ? `Done: ${done.join(", ")}. No remote, so nothing was pulled or pushed.`
      : `Done: ${done.join(", ")}. Switched off on this device: ${skipped.join(", ")}.`;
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
  async restoreBlockFromCommit(path: string, hunk: DiffHunk, commitish: string): Promise<void> {
    const outcome = await restoreBlockInFile(path, hunk, {
      readFile: (p) => this.readRepoTextFile(p),
      writeFile: (p, content) => this.writeRepoTextFile(p, content),
      stagePatch: (patch) => this.applyHunkPatch(patch, "index", false),
    });
    new Notice(describeRestore(outcome, commitish.replace(/\^+$/, "").slice(0, 8)));
    if (outcome.kind === "restored") void this.cmdStatus(true);
  }

  async cmdRepairObjects(skipConfirm = false): Promise<void> {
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
          "Your files, your commits and your remote are untouched by the repair itself; if a step needs anything more it asks before doing it.",
        ],
        confirmLabel: "Repair",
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
  private async runRepairPreSteps(): Promise<{
    summary: string[];
    actions: { label: string; cta?: boolean; keepOpen?: boolean; onClick: () => void }[];
  } | null> {
    const summary: string[] = [];
    const actions: { label: string; cta?: boolean; keepOpen?: boolean; onClick: () => void }[] = [];
    const triage = await this.repairStep("repair-triage", {}, "repair 1/7: triage");
    if (triage === null) return null;
    if (!triage.ok) {
      const err = triage.error;
      // Step 1, ownership: a repository git refuses answers the triage itself
      // with REPO_MISSING, and nothing else can run until it is fixed. The
      // fix is the clipboard command.
      if (looksLikeDubiousOwnership(`${err?.message ?? ""}\n${err?.stderr ?? ""}`, err?.stdout)) {
        new ResultModal(
          this.app,
          "Repository blocked: ownership",
          [
            "git refuses this repository because its files belong to another uid, the normal state of Android shared storage, and every other repair step is blocked behind it.",
            "The one-line fix tells git to trust exactly this directory. Run it in Termux, then start the repair again.",
          ],
          {
            isError: true,
            actions: [
              {
                label: "Copy the safe.directory fix…",
                cta: true,
                keepOpen: true,
                onClick: () => this.cmdFixSafeDirectory(),
              },
            ],
          }
        ).open();
        return null;
      }
      this.renderMutationError("Native Git: repair could not start", triage);
      return null;
    }
    const d = triage.data ?? {};
    const list = (v?: string) =>
      (v ?? "").split("\n").map((s) => s.trim()).filter((s) => s !== "");
    const nameScopes = list(d.userNameScopes);
    const emailScopes = list(d.userEmailScopes);
    const helperScopes = list(d.credHelperScopes);
    const sparsePatterns = list(d.sparseList);
    const procs = list(d.liveProcesses);
    const facts: RepairTriageFacts = {
      lock: {
        lockExists: d.lockExists === "true",
        lockAgeSeconds:
          d.lockAgeSeconds === undefined || d.lockAgeSeconds === ""
            ? null
            : Number(d.lockAgeSeconds),
        liveGit: d.liveGit === "true",
        liveProcesses: procs,
      },
      identity: {
        local: nameScopes.includes("local") && emailScopes.includes("local"),
        global: nameScopes.includes("global") || emailScopes.includes("global"),
        any: nameScopes.length > 0 && emailScopes.length > 0,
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
        foreign: sparsePatterns.some((p) => (!p.startsWith("!") && p !== "/*") || p === "!/*"),
      },
      // Absent from a runner older than this field: no step, as before.
      historyCut: d.historyCut === "true",
      rescueBranches: list(d.rescueBranches),
      previousGitDirs: list(d.previousGitDirs),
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
            `Running now:\n${procs.join("\n")}`,
            "Run the repair again once it finishes.",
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
          label: "Delete the stale lock…",
          keepOpen: true,
          onClick: () => this.confirmStaleLockKill(procs),
        });
        continue;
      }
      if (item.step === "identity" && item.act === "offer-set") {
        summary.push(
          facts.identity.any
            ? "This repository has no LOCAL git identity: commits fall back to the global one, silently, and again after every re-clone."
            : "git has NO identity to commit with: the next commit or sync will fail."
        );
        actions.push({
          label: "Set the git identity…",
          keepOpen: true,
          onClick: () => this.cmdSetGitIdentity(),
        });
        continue;
      }
      if (item.step === "identity" && item.act === "offer-drop-global") {
        summary.push(
          "A global git identity exists beside this repository's local one; any repository without a local identity commits under it."
        );
        actions.push({
          label: "Remove the global identity…",
          keepOpen: true,
          onClick: () => this.cmdDropGlobalIdentity(),
        });
        continue;
      }
      if (item.step === "cred-helper" && item.act === "offer-reset") {
        summary.push(
          "A global credential helper answers before this repository's own credential file."
        );
        actions.push({
          label: "Prefer this repository's credentials…",
          keepOpen: true,
          onClick: () => this.cmdResetCredHelper(),
        });
        continue;
      }
      if (item.step === "cred-helper" && item.act === "offer-drop-global") {
        summary.push(
          "This repository has a credential helper of its own, so the global one is only shadowing it: here and in every other repository on this device that has none."
        );
        actions.push({
          label: "Remove the global credential helper…",
          keepOpen: true,
          onClick: () => this.cmdDropGlobalCredHelper(),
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
        // Safe to do unasked: only older commits arrive, nothing local is
        // touched. The full download is the expensive exit and keeps its
        // own confirmation behind a button.
        const r = await this.repairStep("repair-deepen", {}, "repair 3/7: shortened history");
        if (r === null) return null;
        const cutLine =
          "The shortened history had cut this branch off from the remote's: the cut hid the last commit the two share, so git saw two unrelated histories, pull refused to merge them and the ahead count was this device's whole history.";
        if (!r.ok) {
          const err = r.error;
          const credentials = needsTermuxCredentials(`${err?.message ?? ""}\n${err?.stderr ?? ""}`, err?.stdout);
          summary.push(
            `${cutLine} Fetching the older commits failed, so it is not fixed yet: ${[
              err?.message ?? "",
              ...summarizeGitError(err?.stderr, err?.stdout, 2),
            ]
              .filter((l) => l !== "")
              .join(" ")}`
          );
          if (credentials && this.bridgeKind === "companion") {
            actions.push({
              label: "Enter the credentials in Termux…",
              keepOpen: true,
              onClick: () => this.cmdEnterCredentials(),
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
            label: "Download the full history…",
            keepOpen: true,
            onClick: () => void this.cmdUnshallow(),
          });
        }
        continue;
      }
      if (item.step === "leftovers" && item.act === "rescue-branches") {
        summary.push(
          `Repair backup branch${facts.rescueBranches.length === 1 ? "" : "es"} still there: ${facts.rescueBranches.join(", ")}: holding disk until deleted.`
        );
        actions.push({
          label: "Delete repair backup branch…",
          keepOpen: true,
          onClick: () => this.cmdRescueCleanup(),
        });
        continue;
      }
      if (item.step === "leftovers" && item.act === "previous-git") {
        // Validate backup names and read manifests before offering deletion. A
        // directory alone cannot establish what would be removed.
        const dirs = facts.previousGitDirs.filter((d) => isPreviousRepoDir(d));
        if (dirs.length === 0) continue;
        const known = (await this.listPreviousRepos()).filter((r) => dirs.includes(r.dir));
        if (known.length === 0) {
          const root = new RuntimePaths(this.app.vault.configDir).root;
          summary.push(
            `${dirs.join(", ")} is set aside in ${root}/, but the manifest that records its size and commit count is not there, so nothing here can say what is in it. Look at it in Termux and delete it there once you are sure nothing is lost: rm -rf "<vault>/${root}/${dirs[0]}"`
          );
          continue;
        }
        const total = known.reduce((n, r) => n + r.sizeKb, 0);
        summary.push(
          `A previous repository is still set aside (${known.map((r) => r.dir).join(", ")}), holding ${formatSize(total)} until it is deleted.`
        );
        // The same window the daily reminder and the settings entry open, and
        // for the same reason: it is where the size, the commit count and the
        // way to look inside first are written down, and one question gets one
        // surface. Telling the user to wait for tomorrow's reminder while they
        // are looking at the sentence that describes the problem was the gap.
        actions.push({
          label: `Delete the previous repository (${formatSize(total)})…`,
          keepOpen: true,
          onClick: () => this.showPreviousRepoModal(known, "A previous repository is still set aside"),
        });
        continue;
      }
    }
    return { summary, actions };
  }

  /** One repair step: request, log, absorb. Returns null when the job must stop. */
  private async repairStep(
    action: BridgeAction,
    args: Record<string, unknown>,
    stepLabel: string
  ): Promise<BridgeResult | null> {
    this.repairJobStep = stepLabel;
    this.store.setValue(REPAIR_JOB_KEY, JSON.stringify({ step: stepLabel, startedAt: Date.now() }));
    const result = await this.runOperation(action, args, true);
    if (result === null) return null;
    const d = result.data ?? {};
    // Into the log, not only onto the screen: a shared bundle once recorded four
    // repairs as four bare "ok=true" lines, and the number that explained them
    // was never written down.
    this.log.add(
      result.ok ? "info" : "error",
      action,
      `${stepLabel} finished ok=${result.ok}.`,
      [
        d.removedCount !== undefined ? `removed: ${d.removedCount}` : "",
        countLines(d.removedRefetched) > 0 ? `downloaded again: ${countLines(d.removedRefetched)}` : "",
        countLines(d.removedPending) > 0
          ? `waiting for the network:\n${(d.removedPending ?? "").trim()}`
          : "",
        d.commitGraphDropped === "true" ? "commit-graph cache: dropped (stale)" : "",
        (d.recoveredBy ?? "") !== "" ? `recovered by: ${d.recoveredBy}` : "",
        d.recoveredCount !== undefined ? `recovered: ${d.recoveredCount}` : "",
        (d.fsckMissing ?? "").trim() !== ""
          ? `still missing:\n${(d.fsckMissing ?? "").trim()}`
          : "still missing: nothing",
      ]
        .filter((l) => l !== "")
        .join("\n")
    );
    this.absorbStatusData(d);
    return result;
  }

  /** Retry the repair from the results window after fixing the reported issue. The current results already show the state covered by the initial confirmation. */
  private repairRunAgainAction(): { label: string; onClick: () => void } {
    return { label: "Run the repair again", onClick: () => void this.cmdRepairObjects(true) };
  }

  /**
   * The repair as a queue of short requests, sequenced here and decided by
   * `decideRepair` (pure, tested against the log bundle that motivated it).
   * While the job runs every other request is refused, across the gaps between
   * steps too; a restart mid-job is offered a continue, never resumed silently.
   */
  private async runRepairJob(): Promise<void> {
    if (this.repairJobStep !== null) {
      new Notice("A repair is already running.");
      return;
    }
    try {
      // Steps 1–5 and 7 need the v16 triage; an older runner keeps the
      // object-database repair it always had, and nothing new is demanded
      // of it. Zero means never heard: proceed and let the round trip say.
      let summary: string[] = [];
      let finalActions: { label: string; cta?: boolean; keepOpen?: boolean; onClick: () => void }[] = [];
      if (this.lastRunnerVersion >= 16) {
        // The walk narrates into the output
        // panel, opened under the existing long-operations preference.
        if (this.sharedPrefs.openOutputForLongOps) void this.openOutputPanel();
        const pre = await this.runRepairPreSteps();
        if (pre === null) return;
        summary = pre.summary;
        finalActions = pre.actions;
      }
      // Step 6: remove empties, learn what is missing and whose it is.
      const scan = await this.repairStep("repair-scan", {}, "repair 4/7: object scan");
      if (scan === null || !scan.ok) {
        if (scan !== null) this.renderMutationError("Native Git: repair could not scan", scan);
        return;
      }
      const sd = scan.data ?? {};
      const removed = Number(sd.removedCount ?? "0");
      const ctx: RepairContext = {
        ahead: Number(sd.aheadCount ?? "0"),
        cacheTreeBroken: sd.cacheTreeBroken === "true",
        hasUpstream: sd.hasUpstream === "true",
        // From the status fields the scan carries, not from a setting: the
        // toggle mirrors `.git/shallow`, and this decides whether a failed
        // refetch is allowed to conclude anything about the remote.
        shallow: this.footprintState()?.shallow === true,
      };
      // The stale commit-graph (v18) rides on the same line: it is the other
      // thing the scan removes, and for the same reason: a file that holds
      // no data of its own.
      const graphLine =
        sd.commitGraphDropped === "true"
          ? " Dropped a stale commit-graph cache; git rebuilds it once the history is whole."
          : "";
      const removedLine =
        (removed === 0
          ? "No empty object files were found; nothing needed removing."
          : `Removed ${removed} empty object file${removed === 1 ? "" : "s"}.`) +
        repairRefetchLine(countLines(sd.removedRefetched), countLines(sd.removedPending)) +
        graphLine;

      let stage: RepairStage = "scan";
      let findings = {
        fsckMissing: (sd.fsckMissing ?? "").trim(),
        fsckRemaining: (sd.fsckRemaining ?? "").trim(),
      };
      let recoveredBy = "";

      for (;;) {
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
            fsckRemaining: (fd.fsckRemaining ?? "").trim(),
          };
          // Treat recoveredBy as optional evidence. Older runners may omit it.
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
                ...(summary.length > 0 ? [...summary, ""] : []),
                removedLine,
                (recoveredBy === ""
                  ? "The targeted fetch recovered nothing: this remote does not hand out single objects."
                  : "The targeted fetch did not bring everything back.") +
                  " The remaining step downloads the whole history again; run the repair again when you are ready for that.",
                summarizeFsckMissing(findings.fsckMissing),
              ],
              {
                isError: true,
                stderr: findings.fsckRemaining,
                actions: [...finalActions, this.repairRunAgainAction()],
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
            fsckRemaining: (rd.fsckRemaining ?? "").trim(),
          };
          recoveredBy = (rd.recoveredBy ?? "").trim() || recoveredBy;
          stage = "refetch";
          continue;
        }

        // Terminal decisions.
        const howLine =
          recoveredBy === "targeted"
            ? "Asked the remote for the missing objects themselves, so nothing else was downloaded."
            : recoveredBy === "recovery copy"
              ? "This git has no --refetch, so the history was downloaded into a temporary copy and the missing objects taken from it."
              : recoveredBy === "refetch"
                ? "Refetched the whole history from the remote, so anything it still has is back."
                : "";
        // The FINAL window carries the whole walk: what the pre-steps found
        // (with a button per remaining fix) and how the object story ended.
        const lines = [
          ...(summary.length > 0 ? [...summary, ""] : []),
          removedLine,
          ...(howLine !== "" ? [howLine] : []),
        ];
        if (decision.kind === "clean") {
          lines.push("", "The object store is complete: git can read everything it references.");
          // Offer cleanup only for a complete, filtered store. Missing objects
          // may still need recovery. Allow 100 MB for recent lazy fetches.
          const fp7 = this.footprintState();
          const v14 = this.lastRunnerVersion >= 14 || this.lastRunnerVersion === 0;
          // Reuse countObjects from repair-scan. Only a filtered store needs the
          // extra measurement.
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
          // A runner below v18 attaches no counts to repair-scan and gets no
          // storage report. Deliberately NOT a fallback round trip: this step
          // is meant to cost nothing, and buying it with 25 seconds on every
          // clean repair is how a useful window becomes one people dread. The
          // storage check stays available in the settings, and the release
          // that ships v18 asks for the reinstall anyway.
          const offer = decideStorageOffer({ stats, blobKb, partial: fp7?.partial === true });
          if (offer !== null) {
            const exact = offer.reclaimKb === blobKb && blobKb > 0;
            lines.push(
              "",
              `The object store is ${formatSize(totalKb(stats))} and ${exact ? "holds" : "carries"} ${formatSize(offer.reclaimKb)} of ${offer.reason}${
                recoveredBy === "refetch" || recoveredBy === "recovery copy"
                  ? ": a refetch downloads the whole history again and leaves the previous copy behind"
                  : ""
              }.${exact ? " The cleanup takes it back." : " How much the cleanup actually frees is measured while it runs; this is the upper bound."}`
            );
            finalActions = [
              ...finalActions,
              {
                label: `Free up to ${formatSize(offer.reclaimKb)}…`,
                // Through the confirmation, like the command: the numbers,
                // the rescue branches, and the warning a shortened history
                // gets. The label's ellipsis promises it.
                onClick: () => this.confirmMaintenance(stats, sd.rescueBranches ?? ""),
              },
            ];
          }
          new ResultModal(this.app, "Repository repaired", lines, {
            stdout: sd.removedObjects,
            actions: finalActions.length > 0 ? finalActions : undefined,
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
            actions: [...finalActions, this.repairRunAgainAction()],
          }).open();
          return;
        }
        if (decision.kind === "offer-reset") {
          // A remote cannot restore unpublished objects. Protect local history
          // before proposing a fresh clone.
          lines.push(
            "",
            `The remote does not have these objects, and this branch carries local-only state (${
              ctx.ahead > 0 ? `${ctx.ahead} unpushed commit${ctx.ahead === 1 ? "" : "s"}` : "a damaged index"
            }), so the damage is inside what was never pushed. Downloading cannot fix it and cloning again would throw the local commits away.`,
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
                onClick: () => void this.cmdRepairResetUpstream(ctx.ahead),
              },
              ...finalActions,
              this.repairRunAgainAction(),
            ],
          }).open();
          return;
        }
        if (decision.kind === "missing-shallow") {
          // A shallow refetch never requests objects outside the current depth. Retry
          // that window first. A full download can be expensive and overrides the depth
          // limit.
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
                label: `Re-request the newest ${depth} commits…`,
                cta: true,
                onClick: () => void this.cmdShallowRefresh(),
              },
              {
                label: "Download the full history instead…",
                onClick: () => void this.cmdUnshallow(),
              },
              ...finalActions,
              this.repairRunAgainAction(),
            ],
          }).open();
          return;
        }
        // missing-remote
        lines.push(
          "",
          "The remote does not have these objects either, so nothing can bring them back: the history that referenced them is gone on both sides. Cloning the vault again is the way out: your notes on disk are not affected by it.",
          summarizeFsckMissing(findings.fsckMissing)
        );
        new ResultModal(this.app, "Repository still incomplete", lines, {
          stderr: findings.fsckRemaining,
          isError: true,
          actions: [...finalActions, this.repairRunAgainAction()],
        }).open();
        return;
      }
    } finally {
      this.repairJobStep = null;
      this.store.removeValue(REPAIR_JOB_KEY);
    }
  }

  /** ngb-rescue branches as of the last status; what the palette command offers. */
  private lastRescueBranches: string[] = [];

  private offerRescueCleanup(raw: string): void {
    const refs = raw.split("\n").filter((r) => /^ngb-rescue-/.test(r.trim()));
    this.lastRescueBranches = refs;
    if (refs.length === 0) return;
    const today = new Date().toDateString();
    if (this.store.getValue("rescue-reminded") === today) return;
    this.store.setValue("rescue-reminded", today);
    this.showRescueCleanup(refs);
  }

  /** The palette command bypasses the daily reminder limit. */
  cmdRescueCleanup(): void {
    if (this.lastRescueBranches.length === 0) {
      new Notice("No ngb-rescue backup branch is known. Run Status once if one should be here.");
      return;
    }
    this.showRescueCleanup(this.lastRescueBranches);
  }

  private showRescueCleanup(refs: string[]): void {
    new ResultModal(
      this.app,
      "A repair backup branch is still here",
      [
        `${refs.length === 1 ? `The branch '${refs[0]}' keeps` : `${refs.length} ngb-rescue branches keep`} the history a rebuild abandoned. Once you have checked nothing is lost, delete ${refs.length === 1 ? "it" : "them"}: until then the repair check keeps naming the old objects.`,
      ],
      {
        actions: refs.slice(0, 3).map((r) => ({
          label: `Delete ${r}`,
          onClick: () => void this.cmdDropRescueBackup(r),
        })),
      }
    ).open();
  }

  async cmdDropRescueBackup(ref: string): Promise<void> {
    new ConfirmModal(
      this.app,
      {
        title: "Delete the backup branch?",
        body: [
          `'${ref}' points at the history that was abandoned by the rebuild. Deleting it makes those commits unreachable: check first that everything you need is in your files or already synced.`,
          "Your files and the rebuilt branch are not touched by this.",
        ],
        confirmLabel: "Delete",
        danger: true,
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
  private confirmRefetch(missing: string): Promise<boolean> {
    return new Promise((resolve) => {
      new ConfirmModal(
        this.app,
        {
          title: "Download the whole history?",
          body: [
            "The targeted fetch did not bring these objects back, so the remaining route downloads the repository's entire history again. On a large vault that is the full size of the repository, over this device's current connection.",
            "Nothing local is overwritten by it: the download only ADDS objects.",
            missing,
          ],
          confirmLabel: "Download",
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
  async cmdRepairResetUpstream(ahead: number): Promise<void> {
    new ConfirmModal(
      this.app,
      {
        title: "Rebuild on the remote state?",
        body: [
          `This moves the branch to what the remote has and rebuilds the index from it. Every file on disk stays exactly as it is, nothing is deleted or reverted, and everything the ${
            ahead > 0 ? `${ahead} local commit${ahead === 1 ? "" : "s"}` : "local history"
          } contained shows up as uncommitted changes, for the next sync to commit once.`,
          "The old history stays reachable under a backup branch, so nothing becomes unrecoverable. The local commit messages are what is lost: the separate commits become one.",
          "Anything currently staged is unstaged by the rebuild.",
        ],
        confirmLabel: "Rebuild",
        danger: true,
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
            `The old history is kept under the branch '${backup}'. Once you have checked nothing is lost, delete it with the button below: the repair check keeps naming its objects until it is gone.`,
          ],
          {
            actions:
              backup !== ""
                ? [
                    {
                      label: "Delete the backup branch",
                      onClick: () => void this.cmdDropRescueBackup(backup),
                    },
                  ]
                : undefined,
          }
        ).open();
      }
    ).open();
  }

  async cmdAbortMerge(): Promise<void> {
    new ConfirmModal(
      this.app,
      {
        title: "Abort merge?",
        body: [
          "This runs 'git merge --abort' and returns the repository to its state before the pull.",
          "Conflict resolutions you already made in the affected files will be discarded.",
        ],
        confirmLabel: "Abort merge",
        danger: true,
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
  private reportAbortMergeFailure(result: BridgeResult): void {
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
        { label: "Reapply sparse rules", cta: true, onClick: () => void this.cmdReapplySparse() },
      ],
    }).open();
  }

  /**
   * The two exits from an unfinished rebase. Nothing in this plugin starts a
   * rebase; one can only be here because it was started in Termux. Before the
   * panel banner existed, that state was invisible and inescapable from inside
   * Obsidian, exactly like the unfinished merge it sits next to.
   */
  async cmdAbortRebase(): Promise<void> {
    new ConfirmModal(
      this.app,
      {
        title: "Abort rebase?",
        body: [
          "This runs 'git rebase --abort' and returns the branch to where it was before the rebase started.",
          "Conflict resolutions you already made during the rebase will be discarded.",
        ],
        confirmLabel: "Abort rebase",
        danger: true,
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

  async cmdContinueRebase(): Promise<void> {
    const result = await this.runOperation("continue-rebase");
    if (!result) return;
    if (!result.ok) return this.renderMutationError("Native Git: continue rebase failed", result);
    this.absorbStatusData(result.data ?? {});
    // A rebase replays commits one at a time and can stop again on the next
    // one, so "continued" is the honest word; the refreshed banner says whether
    // anything is still in progress.
    this.notify("Rebase continued.");
  }

  // ---------------------------------------------------- phase 4: history/diff

  /** The active note as GIT names it, or null with the reason already shown. */
  private activeFilePath(): string | null {
    const f = this.app.workspace.getActiveFile();
    if (!f) {
      new Notice("No active file.");
      return null;
    }
    const inRepo = this.repoPathOf(f.path);
    if (inRepo === null) {
      new Notice(`${f.path} is in the vault but outside the repository, so git knows nothing about it.`);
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
  cmdFileHistory(): void {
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
  private async loadFileAtCommit(path: string, hash: string): Promise<string | null> {
    const result = await this.runOperation("show-file-at-commit", { path, commit: hash });
    if (!result) return null;
    if (!result.ok) {
      this.renderMutationError("Native Git: show file failed", result);
      return null;
    }
    return bytesToTextIfNotBinary(decodeBase64ToBytes(result.data?.contentBase64 ?? ""));
  }

  /** Open the file at the selected commit or reuse its existing pane. */
  private async showFileAtCommit(path: string, hash: string, date?: string): Promise<void> {
    const existing = this.app.workspace.getLeavesOfType(NGB_FILE_AT_COMMIT_VIEW);
    const leaf = existing.length > 0 ? existing[0]! : this.app.workspace.getLeaf("tab");
    await leaf.setViewState({
      type: NGB_FILE_AT_COMMIT_VIEW,
      active: true,
      state: { path, hash, date: date ?? "" },
    });
    await this.app.workspace.revealLeaf(leaf);
  }

  async cmdDiffCurrentFile(): Promise<void> {
    const path = this.activeFilePath();
    if (path === null) return;
    await this.openDiffPane({ path, from: "HEAD", to: "WORKTREE", label: "HEAD → working tree" });
  }

  private confirmRestore(currentPath: string, e: FileLogEntry): void {
    const renamed = e.pathAtCommit !== currentPath;
    new ConfirmModal(
      this.app,
      {
        title: "Restore file version?",
        body: [
          `File: ${e.pathAtCommit}`,
          `Version: ${e.hash.slice(0, 8)} (${e.date.slice(0, 16).replace("T", " ")}): ${e.subject}`,
          renamed
            ? `Note: the file had a different name at that commit. The historical content will be written into the CURRENT file (${currentPath}); nothing is created at the old path.`
            : "The current working-tree content of this file will be overwritten. The version stays in Git history, but uncommitted edits to this file are lost.",
        ],
        confirmLabel: "Restore this version",
        danger: true,
      },
      async (confirmed) => {
        if (!confirmed) return;
        if (renamed) {
          // Rename-safe restore: fetch the blob and write it into the current
          // file through the vault, after explicit confirmation above.
          const result = await this.runOperation("show-file-at-commit", {
            path: e.pathAtCommit,
            commit: e.hash,
          });
          if (!result) return;
          if (!result.ok) return this.renderMutationError("Native Git: restore failed", result);
          const bytes = decodeBase64ToBytes(result.data?.contentBase64 ?? "");
          await this.writeRepoBinary(
            currentPath,
            bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer
          );
          this.log.add("info", "restore-file", `Restored ${currentPath} from ${e.hash} (historical name ${e.pathAtCommit}).`);
          this.notify("File content restored from the selected version.");
          return;
        }
        const result = await this.runOperation("restore-file", {
          path: currentPath,
          commit: e.hash,
          protectedPaths: this.effectiveProtectedPaths(),
        });
        if (!result) return;
        if (!result.ok) return this.renderMutationError("Native Git: restore failed", result);
        this.absorbStatusData(result.data ?? {});
        this.notify(`Restored ${currentPath} from ${e.hash.slice(0, 8)}.`);
      }
    ).open();
  }

  // ------------------------------------------------- status panel & selfcheck

  async openStatusPanel(reveal = true): Promise<void> {
    const existing = this.app.workspace.getLeavesOfType(NGB_STATUS_VIEW);
    if (existing.length > 0) {
      if (reveal) await this.app.workspace.revealLeaf(existing[0]!);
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
  async openHistoryPanel(): Promise<void> {
    const existing = this.app.workspace.getLeavesOfType(NGB_HISTORY_VIEW);
    if (existing.length > 0) {
      await this.app.workspace.revealLeaf(existing[0]!);
      const view = existing[0]!.view;
      if (view instanceof HistoryView) await view.refresh();
      return;
    }
    const leaf = this.app.workspace.getRightLeaf(false);
    if (!leaf) return;
    await leaf.setViewState({ type: NGB_HISTORY_VIEW, active: true });
    await this.app.workspace.revealLeaf(leaf);
  }

  /** Open (or retarget) the history panel of ONE file. */
  async openFileHistoryPanel(path: string): Promise<void> {
    const existing = this.app.workspace.getLeavesOfType(NGB_FILE_HISTORY_VIEW);
    const leaf = existing.length > 0 ? existing[0]! : this.app.workspace.getLeaf("tab");
    await leaf.setViewState({ type: NGB_FILE_HISTORY_VIEW, active: true, state: { path } });
    await this.app.workspace.revealLeaf(leaf);
  }

  private async loadFileLogPage(
    path: string,
    skip: number,
    limit: number
  ): Promise<FileLogEntry[] | null> {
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
  private async loadRepoLogPage(skip: number, limit: number): Promise<RepoLogEntry[] | null> {
    const p = this.sharedPrefs;
    const extended = p.historyGraph || p.historyAllBranches || p.historyRemotes;
    const result = await this.runOperation(
      "repo-log",
      extended
        ? { skip, limit, extended: true, scope: p.historyAllBranches ? "all" : "current", remotes: p.historyRemotes }
        : { skip, limit }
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
      this.historyMerge =
        mergeHead !== "" && head !== ""
          ? { head, mergeHead, conflicts: Number.isFinite(counted) ? counted : null }
          : null;
    }
    // An older runner ignores the request for more and answers in the plain
    // format; its word, not ours, says which one this is.
    return parseRepoLog(result.data?.log ?? "", result.data?.extended === "1");
  }

  /** The two ends of a merge in progress, from the last first page of the extended log. */
  private historyMerge: { head: string; mergeHead: string; conflicts: number | null } | null = null;
  /** What the last status said about a merge in progress; null before the first one. */
  private mergeSeen: boolean | null = null;

  private refreshHistoryViews(): void {
    for (const leaf of this.app.workspace.getLeavesOfType(NGB_HISTORY_VIEW)) {
      if (leaf.view instanceof HistoryView) void leaf.view.refresh();
    }
  }

  // ---------------------------------------------------------------- branches

  /** The branches window: switch, create, delete. All of it local. */
  cmdBranches(): void {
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
      switchTo: (name, track) =>
        this.branchChange("branch-switch", track ? { name, track } : { name }, `Switched to '${name}'.`),
      remove: (name) => this.branchDelete(name),
      merge: (name, track) => this.branchMerge(name, track),
      publish: async () => {
        await this.cmdPush();
        const result = await this.runOperation("branch-list", {});
        return result?.ok ? parseBranchList(result.data?.branchList ?? "") : null;
      },
    }).open();
  }

  /** One branch change: run it, take in the status that came back, reload the history. */
  /**
   * Merging asks first: it adds commits to the current branch, and a conflict
   * leaves a merge open that the user then has to finish or abort.
   */
  private async branchMerge(name: string, track?: string): Promise<BranchList | null> {
    const yes = await new Promise<boolean>((resolve) => {
      new ConfirmModal(
        this.app,
        {
          title: "Merge this branch?",
          body: [
            `The commits of '${track ?? name}' are added to the branch you are on, on this device. Nothing is pushed.`,
            "If both branches changed the same lines, the merge stops and you resolve the conflicts before it is finished.",
          ],
          confirmLabel: "Merge",
          icon: "git-merge",
        },
        resolve
      ).open();
    });
    if (!yes) return null;
    return this.branchChange(
      "branch-merge",
      { name, protectedPaths: this.effectiveProtectedPaths(), ...(track ? { track } : {}) },
      `Merged '${track ?? name}' into the current branch.`,
      "Native Git: the merge stopped"
    );
  }

  private async branchChange(
    action: "branch-create" | "branch-switch" | "branch-delete" | "branch-merge",
    args: Record<string, unknown>,
    done: string,
    failTitle = "Native Git: the branch change failed"
  ): Promise<BranchList | null> {
    const result = await this.runOperation(action, args);
    if (!result) return null;
    this.absorbStatusData(result.data ?? {});
    if (!result.ok) {
      this.renderMutationError(failTitle, result);
      // A merge that stopped at a conflict is now in progress: the history draws it.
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
  private branchDelete(name: string): Promise<BranchList | null> {
    const ask = (title: string, body: string[], label: string): Promise<boolean> =>
      new Promise((resolve) => {
        new ConfirmModal(this.app, { title, body, confirmLabel: label, icon: "trash-2", danger: true }, resolve).open();
      });
    return (async () => {
      const yes = await ask(
        "Delete this branch?",
        [
          `The branch '${name}' is deleted on this device.`,
          "The remote keeps its copy, if it has one. Your files do not change.",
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
            "Merge the branch or push it first if you may need them.",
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
  private async setHistoryPref(patch: Partial<SharedUiPrefs>): Promise<void> {
    await this.setSharedPref(patch);
    for (const leaf of this.app.workspace.getLeavesOfType(NGB_HISTORY_VIEW)) {
      if (leaf.view instanceof HistoryView) void leaf.view.refresh();
    }
  }

  /** The diff a commit introduced for one file, in an Obsidian pane. */
  private async openCommitDiff(file: RepoLogFile, entry: RepoLogEntry): Promise<void> {
    const short = entry.hash.slice(0, 8);
    await this.openDiffPane({
      path: file.path,
      from: `${entry.hash}^`,
      to: entry.hash,
      label: `${short}^ → ${short}`,
    });
  }

  /**
   * A path can have both staged and unstaged changes. Choose the diff from the
   * row's group.
   */
  private async openStatusDiff(path: string, group: Group): Promise<void> {
    if (group === "staged") {
      await this.openDiffPane({ path, from: "HEAD", to: "INDEX", label: "HEAD → staged" });
      return;
    }
    await this.openDiffPane({ path, from: "INDEX", to: "WORKTREE", label: "staged → working tree" });
  }

  private async openDiffPane(state: DiffViewState): Promise<void> {
    // Reuse an existing diff pane instead of stacking a new tab per tap.
    const existing = this.app.workspace.getLeavesOfType(NGB_DIFF_VIEW);
    const leaf = existing.length > 0 ? existing[0]! : this.app.workspace.getLeaf("tab");
    await leaf.setViewState({
      type: NGB_DIFF_VIEW,
      active: true,
      state: state as unknown as Record<string, unknown>,
    });
    await this.app.workspace.revealLeaf(leaf);
  }

  // --------------------------------------------- the adapter boundary

  /*
   * Convert paths at the vault boundary. Only the runner can address repository
   * files outside the vault.
   */

  /** Obsidian's name for a repository path, or null when it is outside the vault. */
  private vaultPathOf(repoPath: string): string | null {
    return toVault(this.rootOffset, repoPath);
  }

  /** git's name for a vault path, or null when it is outside the repository. */
  private repoPathOf(vaultPath: string): string | null {
    return toRepo(this.rootOffset, vaultPath);
  }

  /** One sentence for every "Obsidian cannot reach this file" ending. */
  private outsideVaultMessage(repoPath: string): string {
    return `${repoPath} is in the repository but outside this vault, so Obsidian cannot open or write it. Use Termux for that file; everything the panel shows about it still works.`;
  }

  /** Repository file as text, or null when it is binary, missing or out of reach. */
  private async readRepoTextFile(repoPath: string): Promise<string | null> {
    const p = this.vaultPathOf(repoPath);
    return p === null ? null : this.readVaultTextFile(p);
  }

  /** Vault file as text, or null when it looks binary (NUL byte probe). */
  private async readVaultTextFile(path: string): Promise<string | null> {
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
  private async writeRepoTextFile(repoPath: string, text: string): Promise<void> {
    const p = this.vaultPathOf(repoPath);
    if (p === null) throw new Error(this.outsideVaultMessage(repoPath));
    await this.app.vault.adapter.write(p, text);
  }

  private async writeRepoBinary(repoPath: string, data: ArrayBuffer): Promise<void> {
    const p = this.vaultPathOf(repoPath);
    if (p === null) throw new Error(this.outsideVaultMessage(repoPath));
    await this.app.vault.adapter.writeBinary(p, data);
  }

  /**
   * Exclude .trash relative to the vault before moving a file there, or git add
   * -A can stage it again.
   */
  private async trashRepoPath(repoPath: string): Promise<void> {
    const p = this.vaultPathOf(repoPath);
    if (p === null) throw new Error(this.outsideVaultMessage(repoPath));
    await this.app.vault.adapter.trashLocal(p);
  }

  /** Open a repository file in Obsidian, or say why it cannot be opened. */
  private openRepoFile(repoPath: string): void {
    const p = this.vaultPathOf(repoPath);
    if (p === null) {
      new Notice(this.outsideVaultMessage(repoPath));
      return;
    }
    this.openVaultFile(p);
  }

  /** Exclude Obsidian's trash locally so staging cannot include deleted notes or files moved out of protected paths. Keep the exclusion editable in the ignore list. */
  private async ensureTrashExcluded(): Promise<void> {
    const pattern = trashExcludePattern(this.rootOffset);
    // No pattern means the vault (and its trash) sits outside the repository,
    // where git can never see it and a line would be a lie about the layout.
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
  async openConflict(path: string, pos: { x: number; y: number }): Promise<void> {
    const text = await this.readVaultTextFile(path);
    if (text !== null) {
      const existing = this.app.workspace.getLeavesOfType(NGB_CONFLICT_VIEW);
      const leaf = existing.length > 0 ? existing[0]! : this.app.workspace.getLeaf("tab");
      await leaf.setViewState({ type: NGB_CONFLICT_VIEW, active: true, state: { path } });
      await this.app.workspace.revealLeaf(leaf);
      return;
    }
    const menu = new Menu();
    this.buildGitMenu(menu, path);
    menu.showAtPosition(pos);
  }

  /** Whole-file resolution via the runner, after explicit confirmation. */
  cmdResolveConflict(path: string, side: "ours" | "theirs"): void {
    new ConfirmModal(
      this.app,
      {
        title: side === "ours" ? "Keep the LOCAL version (yours)?" : "Keep the REMOTE version?",
        body: [
          `File: ${path}`,
          side === "ours"
            ? "The incoming remote changes to this file are discarded; your local version is kept and the file is marked resolved."
            : "Your local changes to this file are discarded; the incoming remote version is kept and the file is marked resolved.",
          "This cannot be undone for the losing side's uncommitted content.",
        ],
        confirmLabel: side === "ours" ? "Keep local" : "Keep remote",
        danger: true,
      },
      async (confirmed) => {
        if (!confirmed) return;
        const result = await this.runOperation("resolve-conflict", {
          path,
          side,
          protectedPaths: this.effectiveProtectedPaths(),
        });
        if (!result) return;
        if (!result.ok) return this.renderMutationError("Native Git: resolve failed", result);
        this.absorbStatusData(result.data ?? {});
        // A resolution pane still open for this file is now stale: close it.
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
  private openWithDefaultApp(path: string): void {
    const anyApp = this.app as unknown as { openWithDefaultApp?: (p: string) => void };
    if (typeof anyApp.openWithDefaultApp === "function") anyApp.openWithDefaultApp(path);
    else new Notice("Opening with the default app is not available in this Obsidian version.");
  }

  /**
   * Unified diff text for the diff pane. A root commit has no parent: when
   * "<hash>^" fails, the diff is retried against git's canonical empty tree,
   * so the first commit renders as all-additions instead of an error.
   */
  private async loadDiffText(
    path: string,
    from: string,
    to: string,
    /**
     * Budget for THIS request, in KB. Omitted means the device-local setting.
     * The pane passes a larger value only after the user accepted the warning
     * for one diff; the setting itself is never touched.
     */
    limitKb?: number
  ): Promise<DiffLoadResult | null> {
    const maxBytes = (limitKb ?? this.deviceSettings.diffLimitKb) * 1024;
    let result = await this.runOperation("diff-file", { path, from, to, maxBytes });
    if (result && !result.ok && from.endsWith("^")) {
      result = await this.runOperation("diff-file", {
        path,
        from: EMPTY_TREE_HASH,
        to,
        maxBytes,
      });
    }
    if (!result) return null;
    if (!result.ok) {
      this.renderMutationError("Native Git: diff failed", result);
      return null;
    }
    const d = result.data ?? {};
    const num = (k: string): number => {
      const n = Number(d[k]);
      return Number.isFinite(n) ? n : 0;
    };
    return {
      diff: d.diff ?? "",
      truncated: d.truncated === "true",
      hunksShown: num("hunksShown"),
      hunksTotal: num("hunksTotal"),
      totalBytes: num("diffBytesTotal"),
      limitBytes: num("diffBytesLimit") || maxBytes,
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
  private async applyHunkPatch(
    patch: string,
    target: "index" | "worktree",
    reverse: boolean
  ): Promise<boolean> {
    const result = await this.runOperation("apply-patch", {
      patch,
      target,
      reverse,
      protectedPaths: this.effectiveProtectedPaths(),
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
  private updateProgressInView(text: string | null, detail: string | null = null): void {
    for (const leaf of this.app.workspace.getLeavesOfType(NGB_STATUS_VIEW)) {
      const view = leaf.view;
      if (view instanceof StatusView) view.updateProgressText(text, detail);
    }
    // The history panels show the same state line (they read it back through
    // `progressText()`/`progressDetail()`), so the same tick has to reach them
    // or their copy freezes at whatever second it was rendered on.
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
  private pushStatusToView(): void {
    const leaves = this.app.workspace.getLeavesOfType(NGB_STATUS_VIEW);
    if (leaves.length === 0) return;
    // An unfinished merge or rebase outranks whatever the status bar last said.
    // The status bar's "conflict" was set from a pull RESULT and then stuck:
    // the panel showed "Conflict" long after the conflicted files were
    // resolved, and showed nothing special once they were, even though the
    // repository was still mid-merge and refusing every pull.
    const inProgress = this.lastStatus?.rebaseInProgress || this.lastStatus?.mergeInProgress;
    const state = inProgress
      ? "conflict"
      : (this.statusBar?.current ?? (this.lock.active ? "syncing" : "clean"));
    const extra = {
      sparse: this.lastStatus?.sparse,
      mergeInProgress: this.lastStatus?.mergeInProgress,
      rebaseInProgress: this.lastStatus?.rebaseInProgress,
      activeOperation: this.lock.active ? this.lock.active.action : undefined,
      progress: this.progressText ?? undefined,
      progressDetail: this.progressDetail ?? undefined,
      runningAction: this.runningAction ?? undefined,
      runningPath: this.runningPath ?? undefined,
      treeView: this.sharedPrefs.treeView,
      rowsPerGroup: this.deviceSettings.rowsPerGroup,
      lastSyncAt: this.store.getValue(LAST_SYNC_KEY) ?? undefined,
      fetchedAt: this.lastStatus?.fetchedAt,
      submodules: this.lastStatus?.submodules,
      bridge: this.bridgeLabel(false),
      repoMissing: this.noRepository,
      noRemote: this.noRemote(),
    };
    for (const leaf of leaves) {
      const view = leaf.view;
      if (view instanceof StatusView) {
        // A failed operation may still change files. Mark the old status stale
        // until the next successful refresh.
        if (this.lastStatus)
          view.setData({
            ...summaryToViewData(this.lastStatus.status, extra, state),
            statusLoaded: !this.statusStale,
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
            ...extra,
          });
      }
    }
  }

  /** Local bridge diagnosis that works even when nothing comes back from Termux. */
  /**
   * Show the full setup sequence when pairing is incomplete so missing
   * prerequisites are visible.
   */
  openSetupGuide(reason: string): void {
    const s = this.deviceSettings;
    if (!Platform.isAndroidApp) {
      new Notice("Native Git Bridge works on Android only (it delegates git to Termux).");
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
      `Termux installed: ${this.lastAckTermuxInstalled === null ? "unknown (the companion reports this)" : this.lastAckTermuxInstalled ? "yes" : "NO"}`,
    ];
    const actions: ResultModalAction[] = [
      {
        label: "Get Termux",
        keepOpen: true,
        onClick: () => this.openUrlPreferCompanion(COMPANION_GET_TERMUX_URI, TERMUX_SITE_URL),
      },
      {
        label: "Copy release link",
        keepOpen: true,
        onClick: () => {
          void navigator.clipboard.writeText(COMPANION_RELEASES_URL);
          new Notice("Release link copied - open it in Chrome or Firefox and download the APK there.");
        },
      },
      {
        label: "Open companion setup",
        keepOpen: true,
        onClick: () => void this.openCompanionSetup(),
      },
      {
        label: "Copy command & open Termux",
        cta: true,
        keepOpen: true,
        onClick: () => this.copyCommandAndOpenTermux(),
      },
    ];
    // The same install without a network, when the vault path is known: the
    // scripts already ship inside this plugin's folder.
    if (this.installCommandLocal() !== null) {
      actions.push({
        label: "Copy offline command",
        keepOpen: true,
        onClick: () => this.copyLocalCommandAndOpenTermux(),
      });
    }
    // A second vault on a device where Termux is already set up needs no
    // command at all: it can ask the existing runner for a profile of its own.
    if (!s.authToken) {
      actions.splice(actions.length - 1, 0, {
        label: "Pair this vault",
        keepOpen: true,
        onClick: () => void this.cmdPairThisVault(),
      });
    } else {
      // Paired, so the remaining question is whether this vault has anything
      // to sync yet: a repository and a remote.
      actions.splice(actions.length - 1, 0, {
        label: "Set up repository",
        keepOpen: true,
        onClick: () => void this.cmdSetupRepository(),
      });
    }
    if (!s.enabledOnThisDevice || !s.termuxIntegrationEnabled) {
      actions.unshift({
        label: s.enabledOnThisDevice ? "Enable Termux integration" : "Enable on this device",
        keepOpen: true,
        onClick: () => {
          void this.updateDeviceSettings({ enabledOnThisDevice: true, termuxIntegrationEnabled: true }).then(() =>
            new Notice("Enabled. Now do steps 1-3 if you have not yet.")
          );
        },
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
  companionOutdated(): boolean {
    const companion = this.lastCompanionVersion;
    if (companion === "") return false;
    return compareVersions(this.manifest.version, companion) > 0;
  }

  /**
   * Block versions below the minimum. Suggest updates for older compatible
   * versions and offer both upgrade paths for newer ones. Use kind to select
   * buttons.
   */
  versionAdvice(): Array<{
    text: string;
    part: "plugin" | "companion" | "runner";
    kind: "below-floor" | "update-available" | "newer-half";
  }> {
    const out: Array<{
      text: string;
      part: "plugin" | "companion" | "runner";
      kind: "below-floor" | "update-available" | "newer-half";
    }> = [];
    const plugin = this.manifest.version;
    const companion = this.lastCompanionVersion;
    if (companion !== "") {
      if (compareVersions(companion, COMPANION_MIN_VERSION) < 0) {
        out.push({
          part: "companion",
          kind: "below-floor",
          text: `The companion app (${companion}) is older than this plugin can work with (needs at least ${COMPANION_MIN_VERSION}). Install the newest APK from the latest release: it updates over the current one.`,
        });
      } else if (compareVersions(plugin, companion) > 0) {
        out.push({
          part: "companion",
          kind: "update-available",
          text: `A newer companion app (${plugin}) ships with this plugin; the installed one (${companion}) keeps working. Update the APK when convenient, or stay on it by installing the matching plugin (the button explains how).`,
        });
      } else if (compareVersions(plugin, companion) < 0) {
        out.push({
          part: "plugin",
          kind: "newer-half",
          text: `The companion app (${companion}) is NEWER than this plugin (${plugin}). Either update the plugin from the latest release, or install the companion APK matching ${plugin} from that release's page: every release keeps its own APK.`,
        });
      }
    }
    // Only versions below RUNNER_MIN_VERSION are incompatible. A newer bundled
    // runner warrants an update hint.
    if (this.lastRunnerVersion > 0 && this.lastRunnerVersion < RUNNER_MIN_VERSION) {
      out.push({
        part: "runner",
        kind: "below-floor",
        text: `The Termux runner (v${this.lastRunnerVersion}) is older than this plugin needs (v${RUNNER_MIN_VERSION}). Re-run the install command in Termux: updating the plugin never updates the runner.`,
      });
    } else if (this.lastRunnerVersion > RUNNER_SHIPPED_VERSION) {
      out.push({
        part: "runner",
        kind: "newer-half",
        text: `The Termux runner (v${this.lastRunnerVersion}) is NEWER than this plugin knows (it ships v${RUNNER_SHIPPED_VERSION}). Either update the plugin from the latest release, or reinstall the runner pinned to this plugin: the install command in settings does exactly that.`,
      });
    }
    return out;
  }

  /**
   * Keeping an older companion may require installing a compatible plugin
   * release manually.
   */
  cmdStayOnCompanion(): void {
    const cv = this.lastCompanionVersion;
    const url = releaseTagUrl(cv);
    new ResultModal(
      this.app,
      "Match this companion by hand",
      [
        `1. Open the release page for ${cv} in a real browser (Chrome/Firefox): the button copies the link.`,
        "2. From its assets, download main.js, manifest.json and styles.css into .obsidian/plugins/native-git-bridge/ (replacing the three files).",
        "3. Reload the plugin (Settings -> Community plugins: toggle it off and on).",
        "4. Re-run the install command from THAT plugin's settings: it is pinned to the same release, so the runner ends up matching too.",
        "Profiles, tokens and the runtime folder need no changes: the wire protocol and the profile format are the same across these releases.",
      ],
      {
        actions: [
          {
            label: "Copy the release link",
            cta: true,
            keepOpen: true,
            onClick: () => {
              void navigator.clipboard.writeText(url);
              new Notice("Release link copied - open it in Chrome or Firefox.");
            },
          },
        ],
      }
    ).open();
  }

  /**
   * Whether the stay-on-this-companion route may be offered: the downgrade
   * claim (profiles, tokens, runtime all readable by the older release) holds
   * from 0.6.0 onward: profiles and the claim/pairing flow arrived there.
   */
  stayOnCompanionAvailable(): boolean {
    return this.lastCompanionVersion !== "" && compareVersions(this.lastCompanionVersion, "0.6.0") >= 0;
  }

  /**
   * Copy the matching APK link for an external browser. Closing an Obsidian
   * Custom Tab can interrupt the download.
   */
  copyMatchingApkLink(): void {
    const url = releaseTagUrl(this.manifest.version);
    void navigator.clipboard.writeText(url);
    new Notice("Release link copied - open it in Chrome or Firefox and install the APK from that page.");
  }

  /**
   * Derive the vault path from the repository layout. Return null without an
   * absolute path hint.
   */
  vaultPathOnDevice(): string | null {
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
  private repoPathOnDevice(): string | null {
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
  installCommand(): string {
    return bootstrapCommand(
      this.manifest.version,
      this.vaultPathOnDevice() ?? "",
      this.repoPathOnDevice() ?? undefined,
      this.app.vault.getName()
    );
  }

  /**
   * The same install taken from the copy inside this vault instead of from a
   * release. Only meaningful once the vault's path is known, because Termux
   * addresses the vault by its own absolute path.
   */
  installCommandLocal(): string | null {
    const vault = this.vaultPathOnDevice();
    if (vault === null) return null;
    return bootstrapCommandLocal(vault, this.app.vault.configDir, this.repoPathOnDevice() ?? undefined);
  }

  /** Copy the offline install command, then bring Termux to the front. */
  copyLocalCommandAndOpenTermux(): void {
    const cmd = this.installCommandLocal();
    if (cmd === null) {
      new Notice("Set the repository path in settings first: Termux needs the vault's absolute path.");
      return;
    }
    void navigator.clipboard.writeText(cmd);
    new Notice("Offline install command copied - long-press in Termux to paste, then Enter.");
    this.openTermux();
  }

  /** Open the latest release page (companion APK + plugin files live there). */
  openLatestRelease(): void {
    this.openUrlPreferCompanion(COMPANION_DOWNLOAD_APK_URI, COMPANION_RELEASES_URL);
  }

  /** Copy the install command, then bring Termux to the front (via the companion). */
  copyCommandAndOpenTermux(): void {
    void navigator.clipboard.writeText(this.installCommand());
    new Notice("Install command copied - long-press in Termux to paste, then Enter.");
    this.openTermux();
  }

  async cmdSelfCheck(timedOut = false): Promise<void> {
    registerIcons();
    const paths = new RuntimePaths(this.app.vault.configDir);
    const report = await runSelfCheck(this.makeRuntimeFS(), paths, timedOut, this.deviceSettings.profileId);
    const outdated = /ERROR building result for [^(]*$/m.test(report.runnerLogTail);
    const lines = [report.verdict];
    if (outdated) {
      lines.push("", "The Termux runner is OUTDATED. Fix: the button below copies the install command and opens Termux - paste and run it there.");
    }
    // Keep diagnostics separate from the proposed action so the next step stays
    // visible.
    const facts = [
      `Runtime folder (as the plugin sees it): ${paths.root}`,
      `Profile for this vault: ${report.profileId || "none yet"}${
        report.markerProfileId && report.markerProfileId !== report.profileId
          ? ` (the runner wrote ${report.markerProfileId} here)`
          : ""
      }`,
      `Runner has written into THIS vault's runtime folder: ${report.runnerLogExists ? "yes" : "NO"}`,
      `Queued requests: ${report.queuedRequests.length}${report.queuedRequests.length ? " (" + report.queuedRequests.join(", ") + ")" : ""}`,
      `Pairing file waiting: ${report.pairingFilePresent ? "yes" : "no"}`,
    ];
    if (!report.ok) lines.push("", ...facts);
    for (const a of this.versionAdvice()) lines.push("", a.text);
    this.log.add(report.ok ? "info" : "warn", "self-check", report.verdict);

    // One-tap fixes instead of prose. Which buttons appear depends on what the
    // plugin actually knows: the companion reports whether Termux is installed
    // in every ack; no ack ever means the companion itself is the suspect.
    //
    // NONE of them when the bridge is fine. A button reads as a thing to do,
    // and "Copy command & open Termux" under a verdict that says nothing is
    // wrong sends the user to reinstall a runner that is working. The only
    // exception is a runner the log shows to be outdated, which is a real
    // fault wearing a healthy folder.
    const actions: ResultModalAction[] = [];
    if (Platform.isAndroidApp && (!report.ok || outdated || this.versionAdvice().length > 0)) {
      actions.push({
        label: "Copy command & open Termux",
        cta: true,
        onClick: () => this.copyCommandAndOpenTermux(),
      });
      // Termux present but the runner never answered: it is most often simply
      // closed/force-stopped (Android then blocks its background service).
      if (this.lastAckTermuxInstalled !== false) {
        actions.push({
          label: "Open Termux",
          keepOpen: true,
          onClick: () => this.openTermux(),
        });
      }
      if (this.lastAckTermuxInstalled === false) {
        // The companion reported Termux missing. Let it open F-Droid (or the
        // page in the real browser): an in-app Custom Tab download tends to
        // vanish. The plain link stays as a copyable fallback below.
        actions.push({
          label: "Get Termux",
          keepOpen: true,
          onClick: () => this.openUrlPreferCompanion(COMPANION_GET_TERMUX_URI, TERMUX_SITE_URL),
        });
        lines.push(
          "",
          `Termux is NOT installed on this device. Official site: ${TERMUX_SITE_URL}`,
          `Direct F-Droid page: ${TERMUX_FDROID_URL}. Do not use the Play Store build, it is deprecated.`
        );
      }
      if (this.lastCompanionAckMs === 0) {
        // No companion has answered: it cannot fetch its own update, so hand
        // the user a link they can paste into a real browser.
        actions.push({
          label: "Copy release link",
          keepOpen: true,
          onClick: () => {
            void navigator.clipboard.writeText(COMPANION_RELEASES_URL);
            new Notice("Release link copied - open it in Chrome or Firefox and download the APK there.");
          },
        });
      } else if (this.companionOutdated()) {
        // The companion answered AND reported an older version: let IT open
        // the download in the real default browser (an in-app Custom Tab
        // download is often discarded). A matching companion gets no button.
        actions.push({
          label: "Update companion app",
          keepOpen: true,
          onClick: () => this.openExternalUri(COMPANION_DOWNLOAD_APK_URI),
        });
      }
    }
    // The cause is the title. It used to open with "Bridge check" and bury the
    // one sentence that matters six lines down, under prose the reader had to
    // finish before learning whether anything was wrong at all.
    new ResultModal(this.app, report.headline, lines, {
      stdout: report.ok
        ? [...facts, "", report.runnerLogTail].join("\n").trimEnd() || undefined
        : report.runnerLogTail || undefined,
      isError: !report.ok,
      actions,
    }).open();
  }

  // ------------------------------------------------- per-file staging actions

  async cmdStageAll(): Promise<void> {
    const result = await this.runOperation("stage-all", {
      protectedPaths: this.effectiveProtectedPaths(),
    });
    if (!result) return;
    if (!result.ok) return this.renderMutationError("Native Git: stage all failed", result);
    this.absorbStatusData(result.data ?? {});
    this.notifyStaging("Staged all permitted changes (protected paths excluded).");
  }

  async cmdUnstageAll(): Promise<void> {
    const result = await this.runOperation("unstage-all", {
      protectedPaths: this.effectiveProtectedPaths(),
    });
    if (!result) return;
    if (!result.ok) return this.renderMutationError("Native Git: unstage all failed", result);
    this.absorbStatusData(result.data ?? {});
    this.notifyStaging("Unstaged all changes." + hiddenPutBackLine(result.data?.protectedUnstagedTotal));
  }

  async cmdStageFile(path: string, mode: "all" | "update" = "all"): Promise<void> {
    const result = await this.runOperation("stage-file", {
      path,
      mode,
      protectedPaths: this.effectiveProtectedPaths(),
    });
    if (!result) return;
    if (!result.ok) return this.renderMutationError("Native Git: stage failed", result);
    this.absorbStatusData(result.data ?? {});
  }

  /**
   * Limit folder actions to the selected status group and send a single request
   * per folder.
   */
  folderAction(group: Group, folderPath: string, kind: "stage" | "unstage" | "discard"): void {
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
  groupAction(group: Group, kind: "stage" | "unstage" | "discard"): void {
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
    // Stage exactly the group, which is not what this did. "Untracked" ran
    // `stage-all` (`git add -A`), so tapping + on the new files also staged
    // every tracked modification in the Changes group beside it. The new files
    // are few entries even when they hold thousands of files, because git
    // collapses an untracked directory, so one request per entry is cheap.
    if (group === "untracked") {
      void this.stageEntries(this.untrackedUnder(null));
      return;
    }
    // `git add -u .`: tracked modifications only, which is what this group
    // holds. Staging exactly this group needs stage-file to accept a list of
    // paths in one request, which is a runner change; until then the group's
    // + is repo-wide over tracked changes.
    void this.cmdStageFile(".", "update");
  }

  /** Stage a handful of paths, one request each, stopping at the first failure. */
  private async stageEntries(paths: string[]): Promise<void> {
    if (paths.length === 0) {
      this.notify("Nothing to stage: no new files.");
      return;
    }
    for (const p of paths) {
      const result = await this.runOperation("stage-file", {
        path: p.endsWith("/") ? p.slice(0, -1) : p,
        mode: "all",
        protectedPaths: this.effectiveProtectedPaths(),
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
  buildGroupMenu(menu: Menu, group: Group): void {
    if (!this.menusAvailable()) return;
    this.addMenuEntries(menu, { kind: "group", group, count: this.groupPaths(group).length });
  }


  /** Paths currently listed in a panel group (as the panel last saw them). */
  private groupPaths(group: Group): string[] {
    const st = this.lastStatus?.status;
    if (!st) return [];
    const raw =
      group === "staged"
        ? st.staged.map((e) => e.path)
        : group === "unstaged"
          ? st.unstaged.map((e) => e.path)
          : group === "conflicted"
            ? st.conflicted.map((e) => e.path)
            : st.untracked;
    return [...new Set(raw.map((p) => (p.endsWith("/") ? p.slice(0, -1) : p)))];
  }

  /** .gitignore is a tracked vault file, so a bulk add is ONE write. */
  private confirmBulkIgnore(paths: string[]): void {
    new ConfirmModal(
      this.app,
      {
        title: `Add ${paths.length} paths to .gitignore?`,
        body: [
          ...paths.slice(0, 10),
          paths.length > 10 ? `…and ${paths.length - 10} more` : "",
          ".gitignore is a tracked file, so this change reaches every device and every collaborator once committed.",
        ].filter((l) => l !== ""),
        confirmLabel: "Add to .gitignore",
        icon: "eye-off",
      },
      async (ok) => {
        if (!ok) return;
        // One warning and one refresh after the loop, not one per path.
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
  private confirmBulkPerPath(paths: string[], kind: "sparse" | "exclude"): void {
    const label = kind === "sparse" ? "sparse exclusions" : ".git/info/exclude";
    new ConfirmModal(
      this.app,
      {
        title: `Add ${paths.length} paths to ${label}?`,
        body: [
          ...paths.slice(0, 10),
          paths.length > 10 ? `…and ${paths.length - 10} more` : "",
          `This runs one Termux round trip per path (${paths.length} in total) and cannot be cancelled halfway without leaving part of the list applied.`,
          kind === "sparse"
            ? "Hidden paths are removed from THIS device's working tree and automatically join the protected set."
            : "The exclude file is device-local and never synced.",
        ].filter((l) => l !== ""),
        confirmLabel: `Apply to ${paths.length} paths`,
        icon: "eye-off",
        danger: kind === "sparse",
      },
      async (ok) => {
        if (!ok) return;
        for (const p of paths) {
          if (kind === "sparse") await this.cmdSparseExclude(p, true, true);
          // standalone=false: the warning and the status refresh happen once
          // below, not once per path on top of every exclude round trip.
          else await this.cmdExcludeChange(p, true, false);
        }
        this.notify(`Applied to ${paths.length} paths.`);
        // Sparse hides tracked files too (skip-worktree), so only the exclude
        // kind can silently target something a rule cannot hide.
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
  private confirmDeleteUntracked(scopeLine: string, targets: string[]): void {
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
          permanent
            ? `${count} will be deleted from disk. Nothing Git has recorded is touched, and this cannot be undone: a file Git never saw is in no history.`
            : `${count} will move to Obsidian's trash (.trash in the vault), so this is reversible from there.`,
          ...targets.slice(0, 8),
          many && targets.length > 8 ? `…and ${targets.length - 8} more` : "",
        ].filter((l) => l !== ""),
        confirmLabel: permanent ? "Delete from disk" : "Move to trash",
        icon: "trash",
        danger: true,
      },
      async (confirmed) => {
        if (!confirmed) return;
        if (permanent) {
          // The runner deletes the untracked files under each entry; it never
          // does a blind recursive remove. One request per entry, and an entry
          // is a whole untracked directory, so this is not one per file.
          for (const t of targets) {
            const result = await this.runOperation("discard-file", {
              path: t.endsWith("/") ? t.slice(0, -1) : t,
              protectedPaths: this.effectiveProtectedPaths(),
            });
            if (!result) return;
            if (!result.ok) return this.renderMutationError("Native Git: delete failed", result);
            this.absorbStatusData(result.data ?? {});
          }
          this.notify(`Deleted ${count}.`);
          return;
        }
        // Whatever lands in the trash is an untracked file inside the work
        // tree, so `git add -A` would commit it back on the next sync unless
        // the trash is excluded. Once per session, before the first move.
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
          moved === targets.length
            ? `Moved ${count} to the trash.`
            : `Moved ${moved} of ${targets.length} untracked entries to the trash; the rest are in the operation log.`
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
  discardPath(path: string, group: Group): void {
    if (group === "untracked") {
      this.confirmDeleteUntracked(`Path: ${path}`, this.untrackedUnder(path));
      return;
    }
    this.cmdDiscardFile(path);
  }

  /** Untracked entries git reported at or under `path`; `null` for all of them. */
  private untrackedUnder(path: string | null): string[] {
    const st = this.lastStatus?.status;
    if (!st) return [];
    return untrackedTargets(st.untracked, path);
  }

  async cmdUnstageFile(path: string): Promise<void> {
    const result = await this.runOperation("unstage-file", {
      path,
      protectedPaths: this.effectiveProtectedPaths(),
    });
    if (!result) return;
    if (!result.ok) return this.renderMutationError("Native Git: unstage failed", result);
    this.absorbStatusData(result.data ?? {});
    const putBack = hiddenPutBackLine(result.data?.protectedUnstagedTotal);
    if (putBack !== "") new Notice(putBack.trim());
  }

  /**
   * Discard every unstaged change at once (the Changes group as a whole).
   * Staged work and untracked files survive: dropping those is `git clean`
   * territory and needs its own explicit action, not a side effect here.
   */
  cmdDiscardAll(): void {
    const st = this.lastStatus?.status;
    const n = st?.unstaged.length ?? 0;
    new ConfirmModal(
      this.app,
      {
        title: "Discard all local changes?",
        body: [
          n > 0
            ? `${n} file${n === 1 ? "" : "s"} with unstaged changes will go back to the staged version (or to HEAD when nothing is staged for them).`
            : "All unstaged changes will go back to the staged version (or to HEAD).",
          "Staged changes and untracked files are kept. Protected sparse paths are excluded.",
          "This cannot be undone: the discarded edits are not in Git history.",
        ],
        confirmLabel: "Discard local changes",
        icon: "undo-2",
        danger: true,
      },
      async (confirmed) => {
        if (!confirmed) return;
        const result = await this.runOperation("discard-all", {
          protectedPaths: this.effectiveProtectedPaths(),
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
  cmdResetAll(): void {
    const st = this.lastStatus?.status;
    const n = (st?.staged.length ?? 0) + (st?.unstaged.length ?? 0);
    new ConfirmModal(
      this.app,
      {
        title: "Reset everything to HEAD?",
        body: [
          n > 0
            ? `${n} staged and unstaged change${n === 1 ? "" : "s"} will be thrown away; the working tree and the index go back to the last commit.`
            : "The working tree and the index go back to the last commit.",
          "Untracked files are kept, and protected sparse paths are excluded. The branch itself is not moved: commits are untouched.",
          "This cannot be undone: nothing being discarded here is in Git history.",
        ],
        confirmLabel: "Reset to HEAD",
        icon: "rotate-ccw",
        danger: true,
      },
      async (confirmed) => {
        if (!confirmed) return;
        const result = await this.runOperation("reset-all", {
          protectedPaths: this.effectiveProtectedPaths(),
        });
        if (!result) return;
        if (!result.ok) return this.renderMutationError("Native Git: reset failed", result);
        this.absorbStatusData(result.data ?? {});
        this.notify("Reset the working tree and index to HEAD.");
      }
    ).open();
  }

  cmdDiscardFile(path: string): void {
    new ConfirmModal(
      this.app,
      {
        title: "Discard changes?",
        body: [
          `File: ${path}`,
          "Tracked files are reset to the last commit; untracked files are deleted.",
          "This cannot be undone: the changes are not in Git history.",
        ],
        confirmLabel: "Discard changes",
        danger: true,
      },
      async (confirmed) => {
        if (!confirmed) return;
        const result = await this.runOperation("discard-file", {
          path,
          protectedPaths: this.effectiveProtectedPaths(),
        });
        if (!result) return;
        if (!result.ok) return this.renderMutationError("Native Git: discard failed", result);
        this.absorbStatusData(result.data ?? {});
        this.notify(`Discarded changes in ${path}.`);
      }
    ).open();
  }

  async cmdDiagnostics(): Promise<void> {
    const report: DiagnosticsReport = { pluginSide: {}, problems: [] };
    const s = this.deviceSettings;
    report.pluginSide["Plugin version"] = this.manifest.version;
    report.pluginSide["Platform"] = Platform.isAndroidApp ? "Android app" : Platform.isMobile ? "mobile" : "desktop";
    report.pluginSide["Enabled on this device"] = String(s.enabledOnThisDevice);
    // Pairing, the token and the profile are Termux's. A desktop has none of
    // them, and a line saying "no token" there reads as a fault.
    const viaTermux = this.bridgeKind !== "direct";
    if (viaTermux) {
      report.pluginSide["Termux integration"] = String(s.termuxIntegrationEnabled);
      report.pluginSide["Pairing token set"] = s.authToken ? "yes" : "no";
      report.pluginSide["Profile for this vault"] = s.profileId || "(none yet)";
    }
    report.pluginSide["Repository root"] = describeRootOffset(this.rootOffset) || "the vault root";
    report.pluginSide["Protected paths (manual)"] = s.protectedPaths.join(", ") || "(none)";
    report.pluginSide["Protected paths (derived from sparse)"] =
      (s.autoProtectSparse ? s.derivedProtectedPaths.join(", ") : "(auto-protect off)") || "(none)";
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
      report.pluginSide["Login"] =
        facts.loginTried === null
          ? "(not asked yet; the first fetch asks)"
          : facts.login
            ? facts.login.label
            : `none accepted (tried: ${facts.loginTried.join(", ")})`;
      if (!facts.git) report.problems.push("No git was found on this computer.");
    }
    if (this.store.isVolatile) report.problems.push("Device-local storage is unavailable; settings will not persist.");
    if (viaTermux && !s.authToken) report.problems.push("No pairing token configured.");
    if (Platform.isAndroidApp) {
      if (this.isObsidianGitActiveOnDevice()) {
        report.problems.push(
          "obsidian-git is ACTIVE on this device (not device-disabled): incompatible with a native sparse-checkout index. " +
            "Use its 'Disable on this device' toggle."
        );
      }
    }

    // Runner-side diagnostics (skipped silently if bridge not configured).
    if (s.enabledOnThisDevice && (viaTermux ? s.termuxIntegrationEnabled && s.authToken : true)) {
      const result = await this.runOperation("diagnostics");
      if (result?.ok && result.data) {
        report.runnerSide = {};
        if (!viaTermux) report.runnerSideTitle = "Git on this computer";
        for (const [k, v] of Object.entries(result.data)) report.runnerSide[k] = v;
        // A login written into the remote's address sits in a plain file
        // inside the repository folder. Named here because nothing else
        // would ever tell the user; the address itself is never shown.
        if (/embedded/.test(result.data.authMethod ?? "")) {
          report.problems.push(
            "The remote's address has a password or a token in it, stored as plain text in .git/config. " +
              "Set the address again without it and let a credential helper keep the login."
          );
        }
        const rv = Number(result.data.runnerVersion ?? result.runnerVersion ?? 1);
        if (!Number.isNaN(rv) && rv < RUNNER_MIN_VERSION) {
          report.problems.push(
            `Termux runner is version ${rv}, this plugin needs ${RUNNER_MIN_VERSION}. ${RUNNER_OUTDATED_HINT}`
          );
        }
        // On Android the vault is expected to be a sparse checkout; on a
        // desktop a full checkout is the ordinary case and no problem.
        if (viaTermux && result.data.sparseEnabled?.trim() !== "true") {
          report.problems.push("core.sparseCheckout is not 'true' in the repository.");
        }
      } else if (result && !result.ok) {
        report.problems.push(`Runner diagnostics failed: ${result.error?.message ?? "unknown error"}`);
      }
    }

    // Check protected paths only when sparse checkout can hide them. Prefer
    // fresh Git state over cached status.
    const sparseOn =
      report.runnerSide !== undefined
        ? report.runnerSide["sparseEnabled"]?.trim() === "true"
        : (this.lastKnownSparse()?.enabled ?? null);
    if (this.effectiveProtectedPaths().length === 0 && sparseOn !== false) {
      report.problems.push(
        sparseOn === true
          ? "This repository uses sparse checkout and no path is protected (neither manual nor derived from the sparse exclusions). " +
              "A hidden folder could be committed as a deletion."
          : "No protected sparse paths, and whether this repository uses sparse checkout is not known yet. Run Status once."
      );
    }

    new DiagnosticsModal(this.app, report).open();
  }

  async cmdCancel(): Promise<void> {
    if (!this.activeCancel) {
      new Notice("No operation is currently awaiting a result.");
      return;
    }
    this.activeCancel.cancel();
  }
}

/**
 * Compare dotted numeric versions ("0.5.2"). Returns <0 if a is older, 0 if
 * equal, >0 if newer. Non-numeric parts count as 0, so a malformed value can
 * never make the plugin claim a mismatch it cannot justify.
 */
export function compareVersions(a: string, b: string): number {
  const pa = a.split(".");
  const pb = b.split(".");
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const na = Number.parseInt(pa[i] ?? "0", 10) || 0;
    const nb = Number.parseInt(pb[i] ?? "0", 10) || 0;
    if (na !== nb) return na < nb ? -1 : 1;
  }
  return 0;
}

/**
 * Read the action from the stream header so logs from earlier sessions remain
 * identifiable.
 */
export function streamAction(text: string): string | null {
  const first = text.split("\n", 1)[0]?.trim() ?? "";
  const word = first.split(/\s+/, 1)[0];
  // A line that does not look like a request id or an action name is not one:
  // a stream trimmed from the front (the bundle does that) can start mid-word.
  if (word === undefined || word === "" || !/^[a-z][a-z-]*$/.test(word)) return null;
  return word;
}

function getLocalStorageBackend(): KeyValueBackend | null {
  try {
    // activeWindow is Obsidian's current-window global (popout-safe); absent
    // outside a browser context (tests), where the volatile fallback applies.
    const ls: KeyValueBackend | undefined =
      typeof activeWindow !== "undefined" ? activeWindow.localStorage : undefined;
    if (!ls) return null;
    const probe = "__ngb_probe__";
    ls.setItem(probe, "1");
    ls.removeItem(probe);
    return ls;
  } catch {
    return null;
  }
}


/** "40 seconds ago", "12 minutes ago", "3 hours ago"; an unknown age says so. */
export function describeLockAge(seconds: string | undefined): string {
  const n = seconds === undefined || seconds === "" ? NaN : Number(seconds);
  if (!Number.isFinite(n) || n < 0) return "at a time that could not be read";
  if (n < 90) return `${Math.round(n)} seconds ago`;
  if (n < 5400) return `${Math.round(n / 60)} minutes ago`;
  if (n < 172800) return `${Math.round(n / 3600)} hours ago`;
  return `${Math.round(n / 86400)} days ago`;
}
