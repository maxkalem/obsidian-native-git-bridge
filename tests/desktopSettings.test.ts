import { describe, expect, it } from "vitest";
import { DEFAULT_DEVICE_SETTINGS } from "../src/settings/DeviceLocalSettingsStore";
import { NativeGitBridgeSettingTab } from "../src/settings/SettingsTab";

/** As much of the plugin as the tab reads while it builds its definitions. */
function pluginStub(kind: "direct" | "companion"): unknown {
  return {
    bridgeKind: kind,
    desktop: null,
    deviceSettings: { ...DEFAULT_DEVICE_SETTINGS },
    sharedPrefs: { commitTemplates: ["Update {{date}}"], customColors: false },
    store: { getValue: () => null, setValue: () => undefined, isVolatile: false },
    pushDeniedRemote: () => "",
    effectiveProtectedPaths: () => [],
    currentGitignoreLines: () => [],
    currentExcludeLines: () => [],
    lastKnownSparse: () => null,
    footprintState: () => null,
    footprintAvailable: () => true,
  };
}

interface Item {
  type?: string;
  name?: string;
  heading?: string;
  items?: Item[];
}

function tab(kind: "direct" | "companion"): { getSettingDefinitions(): Item[] } {
  return new NativeGitBridgeSettingTab({} as never, pluginStub(kind) as never) as never;
}

/** Every row name on a page, groups flattened, sub-pages by their own name. */
function rows(items: Item[] = []): string[] {
  return items.flatMap((i) => (i.type === "group" ? rows(i.items) : i.name ? [i.name] : []));
}

describe("the settings tab on a desktop", () => {
  const defs = tab("direct").getSettingDefinitions();
  const pages = defs.filter((d) => d.type === "page");
  const pageOf = (name: string): Item => pages.find((p) => p.name === name)!;

  it("opens with what was found and the master switch, then the pages in obsidian-git's order", () => {
    expect(defs.slice(0, 2).map((d) => d.name)).toEqual(["This computer", "Enable on this device"]);
    expect(pages.map((p) => p.name)).toEqual([
      "Automatic",
      "Commit",
      "Sync",
      "Repository rules",
      "Views",
      "Interface",
      "Advanced",
    ]);
  });

  // The rows are picked from the Android lists by name. A renamed row would
  // drop out of the desktop tab without a compile error; this is the check.
  it("holds every row it is meant to", () => {
    expect(rows(pageOf("Automatic").items)).toEqual([
      "When Obsidian opens",
      "Sync when Obsidian goes to the background",
      "Periodic sync while Obsidian is open (minutes, 0 = off)",
      "Minimum interval between automatic syncs (minutes)",
    ]);
    expect(rows(pageOf("Commit").items)).toEqual([
      "Message templates",
      "Sync-on-close message",
      "Automatic sync message",
      "Sync message",
      "{{date}} format",
      "Recently typed messages to remember",
    ]);
    expect(rows(pageOf("Sync").items)).toEqual([
      "Allow pull",
      "Allow commit",
      "Allow push",
      "Ask before committing a file larger than (MB, 0 = never)",
      "Ask before committing more than (MB in all, 0 = never)",
    ]);
    expect(rows(pageOf("Repository rules").items)).toEqual([
      "Protected paths",
      "Sparse checkout exclusions",
      ".gitignore",
      ".git/info/exclude",
    ]);
    expect(pageOf("Views").items!.map((g) => g.heading)).toEqual(["Source control view", "Diff view", "Conflict view"]);
    expect(rows(pageOf("Views").items)).toEqual([
      "Rows shown per group",
      "Delete new files permanently",
      "Git signs in the file explorer",
      "Auto-refresh status (seconds)",
      "Wrap long lines",
      "Side-by-side diff",
      "Show invisible characters in diffs",
      "Compare changed lines by",
      "Keep line selection when opening another file",
      "Diff size limit",
      "Custom colours in the diff and conflict panes",
      "Colours (dark theme)",
      "Colours (light theme)",
      "Show raw conflict markers",
    ]);
    expect(rows(pageOf("Interface").items)).toEqual([
      "Show .gitignore commands",
      "Show sparse commands",
      "Show .git exclude commands",
      "Name the file above the Git menu",
      "Show a result window on success",
      "Short messages",
    ]);
    expect(rows(pageOf("Advanced").items)).toEqual([
      "Custom Git binary path",
      "Operation timeout (seconds)",
      "Reset device-local settings",
      "Repository for this vault",
      "Shallow history",
      "Shallow depth",
      "Partial clone (blob:none)",
      "Run diagnostics",
      "Operation log",
    ]);
  });

  it("offers nothing that only Android has", () => {
    const all = JSON.stringify(defs, (_k, v) => (typeof v === "function" ? undefined : v));
    for (const word of ["Termux", "companion", "Pairing", "Wi-Fi", "battery"]) {
      expect(all).not.toContain(word);
    }
  });
});
