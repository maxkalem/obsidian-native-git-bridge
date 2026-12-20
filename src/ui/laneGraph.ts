/**
 * Each lane tracks its next expected commit. Use the leftmost matching lane and pass it
 * to the first parent. Other parents reuse or open lanes. Keep unfinished lanes open so
 * loading another page preserves existing rows.
 */

export interface LaneCommit {
  hash: string;
  parents: readonly string[];
}

export interface LaneRow {
  /** Lane of the commit's dot. */
  lane: number;
  /** Lanes that cross the row from top to bottom without touching the dot. */
  through: number[];
  /** Lanes that arrive at the dot from above; holds `lane` when a child drew this commit in. */
  incoming: number[];
  /** Lanes that leave the dot downwards, one for each parent. */
  outgoing: number[];
}

export interface LaneLayout {
  rows: LaneRow[];
  /** Lanes in play anywhere in the loaded history; the width of the column. */
  laneCount: number;
}

export function assignLanes(commits: readonly LaneCommit[]): LaneLayout {
  const lanes: Array<string | null> = [];
  const rows: LaneRow[] = [];
  let laneCount = 0;
  const firstFree = (): number => {
    const free = lanes.indexOf(null);
    if (free !== -1) return free;
    lanes.push(null);
    return lanes.length - 1;
  };
  for (const commit of commits) {
    const incoming: number[] = [];
    lanes.forEach((expected, i) => {
      if (expected === commit.hash) incoming.push(i);
    });
    const lane = incoming.length > 0 ? incoming[0]! : firstFree();
    for (const i of incoming) lanes[i] = null;
    const through: number[] = [];
    lanes.forEach((expected, i) => {
      if (expected !== null && i !== lane) through.push(i);
    });
    const outgoing: number[] = [];
    const parents = [...new Set(commit.parents)].filter((p) => p !== "" && p !== commit.hash);
    parents.forEach((parent, n) => {
      let target: number;
      if (n === 0) {
        // Keep the first parent in its current lane even when another lane
        // already points to it.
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

/** Distance between two lanes and the size of a dot, in pixels: a phone sidebar, not a desktop client. */
export const LANE_PITCH = 9;
export const LANE_DOT_RADIUS = 2.75;
export const LANE_PAD = 4;
/** How far below or above the dot a line has finished bending into its lane. */
const BEND = 12;

export function laneX(lane: number): number {
  return LANE_PAD + lane * LANE_PITCH + LANE_PITCH / 2;
}

export function laneColumnWidth(laneCount: number): number {
  return laneCount === 0 ? 0 : LANE_PAD * 2 + laneCount * LANE_PITCH;
}

/** Where one row sits in the list: its top, the middle of its header, and where the next row starts. */
export interface RowBox {
  top: number;
  dot: number;
  bottom: number;
}

export interface LaneStroke {
  /** The lane that gives the line its colour. */
  lane: number;
  /** Passing the row, arriving at its dot, or leaving it. */
  kind: "through" | "in" | "out";
  d: string;
}

const n = (v: number): string => String(Math.round(v * 100) / 100);

/** The lines of one row as SVG path data. */
export function rowStrokes(row: LaneRow, box: RowBox): LaneStroke[] {
  const out: LaneStroke[] = [];
  const x = laneX(row.lane);
  for (const lane of row.through) {
    out.push({ lane, kind: "through", d: `M${n(laneX(lane))} ${n(box.top)}V${n(box.bottom)}` });
  }
  for (const lane of row.incoming) {
    if (lane === row.lane) {
      out.push({ lane, kind: "in", d: `M${n(x)} ${n(box.top)}V${n(box.dot)}` });
      continue;
    }
    const from = laneX(lane);
    const start = Math.max(box.top, box.dot - BEND);
    out.push({
      lane,
      kind: "in",
      d: `M${n(from)} ${n(box.top)}V${n(start)}Q${n(from)} ${n(box.dot)} ${n(x)} ${n(box.dot)}`,
    });
  }
  for (const lane of row.outgoing) {
    if (lane === row.lane) {
      out.push({ lane, kind: "out", d: `M${n(x)} ${n(box.dot)}V${n(box.bottom)}` });
      continue;
    }
    const to = laneX(lane);
    const end = Math.min(box.bottom, box.dot + BEND);
    out.push({
      lane,
      kind: "out",
      d: `M${n(x)} ${n(box.dot)}Q${n(to)} ${n(box.dot)} ${n(to)} ${n(end)}V${n(box.bottom)}`,
    });
  }
  return out;
}

/** How many colours the lanes cycle through; the stylesheet has one class for each. */
export const LANE_COLORS = 6;

/**
 * The names git prints for `%D`, as labels for a row: "HEAD -> main" is the
 * branch that is checked out, "tag: v1" a tag, anything else a branch.
 */
export interface RefLabel {
  name: string;
  kind: "head" | "branch" | "remote" | "tag";
}

export function parseRefLabels(decoration: string, remotes: readonly string[] = ["origin"]): RefLabel[] {
  const out: RefLabel[] = [];
  for (const raw of decoration.split(", ")) {
    const part = raw.trim();
    if (part === "") continue;
    if (part === "HEAD") {
      out.push({ name: "HEAD", kind: "head" });
    } else if (part.startsWith("HEAD -> ")) {
      out.push({ name: part.slice(8), kind: "head" });
    } else if (part.startsWith("tag: ")) {
      out.push({ name: part.slice(5), kind: "tag" });
    } else if (remotes.some((r) => part.startsWith(`${r}/`))) {
      // "origin/HEAD" only repeats where the remote's default branch is.
      if (!part.endsWith("/HEAD")) out.push({ name: part, kind: "remote" });
    } else {
      out.push({ name: part, kind: "branch" });
    }
  }
  return out;
}

/** The row that stands for a merge still in progress; never a real hash. */
export const PENDING_MERGE = "merge-in-progress";

/**
 * Trace pending merge lines to each parent. The current branch is mine and the incoming
 * branch is theirs. Lines below each parent belong to committed history.
 */
export function pendingLanes(
  commits: readonly LaneCommit[],
  rows: readonly LaneRow[],
  head: string,
  mergeHead: string
): Array<Map<number, "mine" | "theirs">> {
  const out: Array<Map<number, "mine" | "theirs">> = [];
  const open = new Map<number, { side: "mine" | "theirs"; until: string }>();
  commits.forEach((commit, i) => {
    const row = rows[i]!;
    if (commit.hash === PENDING_MERGE) {
      out.push(new Map());
      commit.parents.forEach((parent, n) => {
        const lane = row.outgoing[n];
        if (lane === undefined) return;
        if (parent === head) open.set(lane, { side: "mine", until: head });
        else if (parent === mergeHead) open.set(lane, { side: "theirs", until: mergeHead });
      });
      return;
    }
    out.push(new Map([...open].map(([lane, v]) => [lane, v.side])));
    for (const [lane, v] of [...open]) if (v.until === commit.hash) open.delete(lane);
  });
  return out;
}
