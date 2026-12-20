import { setIcon } from "obsidian";

/**
 * Animate a bright copy over the dim icon. Android WebView can stop replaying
 * animations inserted via innerHTML.
 */
export function applySweepIcon(
  button: HTMLElement,
  iconName: string,
  direction: "down" | "up"
): void {
  button.empty();
  const wrap = button.createSpan({ cls: "ngb-sweep" });
  const base = wrap.createSpan({ cls: "ngb-sweep-base" });
  setIcon(base, iconName);
  const lit = wrap.createSpan({ cls: `ngb-sweep-lit ngb-sweep-${direction}` });
  setIcon(lit, iconName);
}
