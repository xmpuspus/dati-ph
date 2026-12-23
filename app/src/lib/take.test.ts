import { afterEach, describe, expect, it, vi } from "vitest";
import { copy, embedCode, fileName, posterLayout, share } from "./take";

describe("the picture file", () => {
  it("has the place and both years in its name", () => {
    expect(fileName("manila", "1984", "2026")).toBe("dati-manila-1984-2026.jpg");
  });

  it.each([
    { w: 1840, h: 1380 },
    { w: 1200, h: 900 },
  ])("puts two pictures of %j side by side, with text that stays readable at 1,200 px", (image) => {
    const { width, height, unit, right } = posterLayout(image);
    expect(right).toBeGreaterThan(image.w);
    expect(width).toBe(right + image.w);
    expect(height).toBeGreaterThan(image.h);
    expect(width / height).toBeGreaterThan(2);
    // The smallest text is 13 units high.
    expect((13 * unit * 1200) / width).toBeGreaterThanOrEqual(12.9);
  });

  it.each([
    [0, 0],
    [1840, 0],
    [-1840, 1380],
    [NaN, 1380],
    [Infinity, 1380],
    [undefined, null],
  ])("makes no file from pictures of %s by %s", (w, h) => {
    expect(() => posterLayout({ w, h } as { w: number; h: number })).toThrow("no size");
  });
});

describe("the code for another site", () => {
  it("escapes the address and the name", () => {
    const code = embedCode("https://dati.example", "/embed/manila?from=1984&to=1995", `A "b" <c> & d`);
    expect(code).toContain('src="https://dati.example/embed/manila?from=1984&amp;to=1995"');
    expect(code).toContain('title="A &quot;b&quot; &lt;c&gt; &amp; d"');
    expect(code).toMatch(/^<iframe [^<>]*><\/iframe>$/);
  });
});

describe("share and copy", () => {
  afterEach(() => vi.unstubAllGlobals());
  const data = { title: "Manila Bay", url: "https://dati.example/manila" };
  const device = (menu?: () => Promise<void>, writeText = vi.fn(async () => {})) => {
    vi.stubGlobal("navigator", { share: menu, clipboard: { writeText } });
    return writeText;
  };
  const fail = (name: string) => async () => {
    throw new DOMException("no", name);
  };

  it("uses the share menu of the device and copies nothing", async () => {
    const menu = vi.fn(async () => {});
    const writeText = device(menu);
    expect(await share(data, data.url)).toBe("shared");
    expect(menu).toHaveBeenCalledWith(data);
    expect(writeText).not.toHaveBeenCalled();
  });

  it("does not copy after the visitor closes the menu", async () => {
    const writeText = device(fail("AbortError"));
    expect(await share(data, data.url)).toBe("closed");
    expect(writeText).not.toHaveBeenCalled();
  });

  it("copies when there is no menu, or when the menu does not open", async () => {
    for (const menu of [undefined, fail("NotAllowedError")]) {
      const writeText = device(menu);
      expect(await share(data, data.url)).toBe("copied");
      expect(writeText).toHaveBeenCalledWith(data.url);
    }
  });

  it("says when the browser refuses the copy, or has no clipboard", async () => {
    device(undefined, vi.fn(fail("NotAllowedError")));
    expect(await share(data, data.url)).toBe("failed");
    vi.stubGlobal("navigator", {});
    expect(await copy("x")).toBe("failed");
  });
});
