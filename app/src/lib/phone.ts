import { useSyncExternalStore } from "react";

/** The same query as the phone layout in index.css. The second part is a large phone that lies on its side. */
export const PHONE = "(max-width: 860px), (max-height: 480px) and (pointer: coarse)";

const watch = (changed: () => void) => {
  const query = matchMedia(PHONE);
  query.addEventListener("change", changed);
  return () => query.removeEventListener("change", changed);
};

/** Tells whether the page has its phone layout, where some parts stand in another order. */
export const usePhone = () => useSyncExternalStore(watch, () => matchMedia(PHONE).matches);
