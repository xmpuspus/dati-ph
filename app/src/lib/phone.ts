import { useSyncExternalStore } from "react";

/** The same width as the phone layout in index.css. */
const PHONE = "(max-width: 860px)";

const watch = (changed: () => void) => {
  const query = matchMedia(PHONE);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};

/** Tells whether the page has its phone layout, where some parts stand in another order. */
export const usePhone = () => useSyncExternalStore(watch, () => matchMedia(PHONE).matches);
