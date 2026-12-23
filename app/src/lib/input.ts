import type { MouseEvent } from "react";

type Keys = { altKey: boolean; ctrlKey: boolean; metaKey: boolean };

/** These keys belong to the browser, for example Alt and the left arrow for Back. */
export const isShortcut = (e: Keys) => e.altKey || e.ctrlKey || e.metaKey;

/** Opens a link inside the page. With a key held down, the browser opens it in a new tab or window. */
export const follow = (open: () => void) => (e: MouseEvent) => {
  if (e.shiftKey || isShortcut(e)) return;
  e.preventDefault();
  open();
};
