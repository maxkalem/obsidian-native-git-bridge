import { describe, expect, it } from "vitest";
import {
  describeSubmodule,
  needsUpdate,
  parseSubField,
  parseSubmoduleStatus,
  submoduleAt,
  submoduleContaining,
  withEntryFlags,
} from "../src/git/submodules";
import { parseStatusPorcelainV2 } from "../src/git/parsers";

const A = "a".repeat(40);
const B = "b".repeat(40);

describe("parseSubmoduleStatus", () => {
  it("reads the four states, with and without git's describe part", () => {
    const subs = parseSubmoduleStatus(
      [` ${A} Libs/Sub (heads/main)`, `-${B} Shared notes`, `+${A} Other (v1.0-2-gabc)`, `U${B} Clash`].join("\n")
    );
    expect(subs.map((s) => [s.path, s.state])).toEqual([
      ["Libs/Sub", "current"],
      ["Shared notes", "not-checked-out"],
      ["Other", "other-commit"],
      ["Clash", "conflict"],
    ]);
    expect(subs[0]!.commit).toBe(A);
  });

  it("is empty for nothing, and skips lines it cannot read", () => {
    expect(parseSubmoduleStatus(undefined)).toEqual([]);
    expect(parseSubmoduleStatus("")).toEqual([]);
    expect(parseSubmoduleStatus("garbage\n x y")).toEqual([]);
  });
});

describe("the porcelain sub field", () => {
  it("is read for a submodule and ignored for a file", () => {
    expect(parseSubField("N...")).toBeUndefined();
    expect(parseSubField("SCMU")).toEqual({ commitChanged: true, changedInside: true, newInside: true });
    expect(parseSubField("S..U")).toEqual({ commitChanged: false, changedInside: false, newInside: true });
  });

  it("reaches the status entry, and the submodule list takes it", () => {
    const st = parseStatusPorcelainV2(
      [
        "# branch.head main",
        `1 .M S.M. 160000 160000 160000 ${A} ${A} Libs/Sub`,
        `1 .M N... 100644 100644 100644 ${A} ${A} note.md`,
      ].join("\n")
    );
    expect(st.unstaged[0]!.submodule).toEqual({ commitChanged: false, changedInside: true, newInside: false });
    expect(st.unstaged[1]!.submodule).toBeUndefined();
    const subs = withEntryFlags(parseSubmoduleStatus(` ${A} Libs/Sub`), st.unstaged);
    expect(subs[0]).toMatchObject({ changedInside: true, newInside: false });
    expect(describeSubmodule(subs[0]!)).toBe("notes changed inside");
  });
});

describe("helpers", () => {
  const subs = parseSubmoduleStatus(`-${A} Libs/Sub\n ${B} Other`);
  it("finds a submodule by its folder, with or without the slash, and what lies inside one", () => {
    expect(submoduleAt(subs, "Libs/Sub/")?.state).toBe("not-checked-out");
    expect(submoduleAt(subs, "Libs")).toBeUndefined();
    expect(submoduleContaining(subs, "Libs/Sub/x.md")?.path).toBe("Libs/Sub");
    expect(submoduleContaining(subs, "Libs/Subway.md")).toBeUndefined();
  });

  it("says which need an update, in plain language", () => {
    expect(subs.map(needsUpdate)).toEqual([true, false]);
    expect(describeSubmodule(subs[0]!)).toBe("not downloaded yet");
    expect(describeSubmodule(subs[1]!)).toBe("up to date");
  });
});
