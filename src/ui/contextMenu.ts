/**
 * Android WebView can miss contextmenu events. Cancel the long-press fallback
 * on movement so scrolling never opens a menu.
 */
export function attachContextMenu(
  el: HTMLElement,
  open: (pos: { x: number; y: number }) => void
): void {
  const anchor = (ev: MouseEvent | TouchEvent): { x: number; y: number } => {
    // The typeof guard is for the unit-test DOM, which has no MouseEvent
    // constructor; a WebView always does.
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
  let longPress: number | null = null;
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
