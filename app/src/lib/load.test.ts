import { afterEach, describe, expect, it, vi } from "vitest";
import type { Place, Story } from "../types";
import { loadJson, matched } from "./load";

describe("a data file", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  const answer = (body: string, status = 200) =>
    vi.fn(async (_url: string, _how?: RequestInit) => new Response(body, { status }));

  it("asks the server each time, because an old file does not fit a new version of the site", async () => {
    const fetch = answer("[1]");
    vi.stubGlobal("fetch", fetch);
    expect(await loadJson("/a.json")).toEqual([1]);
    expect(fetch.mock.calls[0]![1]).toMatchObject({ cache: "no-cache" });
  });

  it("fails when the server answers with an error", async () => {
    vi.stubGlobal("fetch", answer("no", 503));
    await expect(loadJson("/a.json")).rejects.toThrow("/a.json answered 503");
  });

  it("fails when the file holds no list and no object, because a page would wait for it without an end", async () => {
    vi.stubGlobal("fetch", answer("null"));
    await expect(loadJson("/a.json")).rejects.toThrow("/a.json is empty");
  });

  it("stops after 20 seconds, also when only the start of the file arrived", async () => {
    vi.useFakeTimers();
    const hang = (signal: AbortSignal) =>
      new Promise<never>((_, no) => signal.addEventListener("abort", () => no(new Error("stopped"))));
    for (const fetch of [
      (_: string, { signal }: { signal: AbortSignal }) => hang(signal),
      async (_: string, { signal }: { signal: AbortSignal }) => ({ ok: true, json: () => hang(signal) }),
    ]) {
      vi.stubGlobal("fetch", fetch);
      let state = "waiting";
      const file = loadJson("/a.json").catch((e: Error) => (state = e.message));
      await vi.advanceTimersByTimeAsync(19_900);
      expect(state).toBe("waiting");
      await vi.advanceTimersByTimeAsync(200);
      await file;
      expect(state).toBe("stopped");
    }
  });
});

describe("the two files of the stories", () => {
  const place = (id: string) => ({ id }) as Place;
  const story = (id: string) => ({ id }) as Story;

  it("keeps only the places and the stories that have each other", () => {
    const both = matched([place("a"), place("b")], [story("b"), story("c")]);
    expect(both).toEqual({ places: [place("b")], stories: [story("b")] });
  });

  it("keeps a file as it is while the other one is on its way", () => {
    expect(matched([place("a")], null)).toEqual({ places: [place("a")], stories: null });
    expect(matched(null, [story("a")])).toEqual({ places: null, stories: [story("a")] });
  });
});
