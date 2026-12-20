import type { DiffLine } from "./unifiedDiff";

/**
 * One row of the side-by-side layout: the index of the hunk line shown on the
 * left (the old side) and on the right (the new side). A context line is the
 * same index on both; a null side is an empty cell.
 */
export interface SideBySideRow {
  left: number | null;
  right: number | null;
}

/**
 * Pair removed and added lines by position, padding the shorter side with empty cells.
 * Keep hunk indices for line selection.
 */
export function pairHunkRows(lines: readonly DiffLine[]): SideBySideRow[] {
  const rows: SideBySideRow[] = [];
  let i = 0;
  while (i < lines.length) {
    if (lines[i]!.kind === "context") {
      rows.push({ left: i, right: i });
      i += 1;
      continue;
    }
    const removed: number[] = [];
    const added: number[] = [];
    while (i < lines.length && lines[i]!.kind === "delete") removed.push(i++);
    while (i < lines.length && lines[i]!.kind === "insert") added.push(i++);
    const n = Math.max(removed.length, added.length);
    for (let k = 0; k < n; k++) rows.push({ left: removed[k] ?? null, right: added[k] ?? null });
  }
  return rows;
}

/**
 * Narrower than this, two columns of code are a few words each and the
 * side-by-side preference is not applied: the pane draws the unified layout.
 * A phone sidebar is about 360 px; a desktop pane split in two is about 700.
 */
export const SIDE_BY_SIDE_MIN_PX = 640;

export function sideBySideFits(wanted: boolean, paneWidthPx: number): boolean {
  return wanted && paneWidthPx >= SIDE_BY_SIDE_MIN_PX;
}
