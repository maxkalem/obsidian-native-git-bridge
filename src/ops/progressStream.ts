import { redact } from "./OperationLog";

/**
 * Read progress only when needed to avoid repeatedly formatting an unseen
 * stream.
 */

/**
 * What a terminal would have shown.
 *
 * git draws its meter by writing a chunk, then a carriage return, then the next
 * chunk over the top, with no newline until the very end. Printed literally
 * that is one enormous line containing every percentage it ever passed through.
 * Keeping only the text after the last `\r` on each line leaves the final state
 * of each step, which is what the meter was for.
 *
 * Trailing blanks go too: git pads a chunk with spaces so the next, shorter one
 * erases it completely. On a terminal that is invisible; in a file it is noise
 * at the end of every line.
 */
export function collapseProgress(raw: string): string {
  return raw
    .split("\n")
    .map((line) => {
      const chunks = line.split("\r");
      return (chunks[chunks.length - 1] ?? "").replace(/[ \t]+$/, "");
    })
    .join("\n");
}

/**
 * Use the newest nonempty line. Redact and shorten it for the elapsed-time
 * display.
 */
export function lastProgressLine(raw: string, maxChars = 64): string | null {
  const lines = collapseProgress(raw)
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l.length > 0);
  const last = lines[lines.length - 1];
  if (last === undefined) return null;
  const clean = redact(last);
  return clean.length > maxChars ? clean.slice(0, maxChars - 1) + "…" : clean;
}

/**
 * The whole stream as it goes into a shared log bundle: collapsed, redacted,
 * and cut to a budget from the END, because the interesting part of a stream
 * that was still running when something went wrong is the part nearest the
 * failure.
 */
export function progressForBundle(raw: string, maxBytes = 8 * 1024): string {
  const text = redact(collapseProgress(raw)).replace(/\n{3,}/g, "\n\n").trim();
  if (text.length <= maxBytes) return text;
  const kept = text.slice(text.length - maxBytes);
  const from = kept.indexOf("\n");
  return `… (${text.length - maxBytes} earlier bytes omitted)\n${from >= 0 ? kept.slice(from + 1) : kept}`;
}
