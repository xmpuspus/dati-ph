import { useEffect, useRef, useState } from "react";
import type { Place, Story } from "../types";

/** After this time, a page offers to ask for a file or a photo again. */
export const LIMIT_MS = 20_000;

/** Reads a data file. The browser asks the server each time, because an old file does not fit a new version of the site. */
export async function loadJson<T>(url: string): Promise<T> {
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), LIMIT_MS);
  try {
    const r = await fetch(url, { cache: "no-cache", signal: stop.signal });
    if (!r.ok) throw new Error(`${url} answered ${r.status}`);
    const data: unknown = await r.json();
    // The pages read null as "on its way".
    if (typeof data !== "object" || !data) throw new Error(`${url} is empty`);
    return data as T;
  } finally {
    clearTimeout(timer);
  }
}

/** Loads a file the first time a page needs it. Each new visit and each `retry` tries again after a failure. */
export function useFile<T>(url: string, wanted: boolean, visit: string) {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const loading = useRef(false);
  useEffect(() => {
    if (!wanted || data || loading.current) return;
    loading.current = true;
    setFailed(false);
    loadJson<T>(url)
      .then(setData, () => setFailed(true))
      .finally(() => (loading.current = false));
  }, [url, wanted, visit, data, attempt]);
  const retry = () => {
    setFailed(false);
    setAttempt((n) => n + 1);
  };
  return { data, failed: failed && !data, retry };
}

/** Keeps the places and the stories that have each other. During a deploy, one file can be newer than the other. */
export function matched(places: Place[] | null, stories: Story[] | null) {
  if (!places || !stories) return { places, stories };
  return {
    places: places.filter((p) => stories.some((s) => s.id === p.id)),
    stories: stories.filter((s) => places.some((p) => p.id === s.id)),
  };
}
