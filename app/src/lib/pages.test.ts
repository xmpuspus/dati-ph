import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { Place, Story } from "../types";
import type { Entry } from "./atlas";
import {
  addAddress,
  allCards,
  embedCards,
  MAP,
  missingPage,
  noIndex,
  robots,
  siteAddress,
  siteMap,
  storiesCard,
  writeText,
} from "./pages";

const read = <T>(file: string) => JSON.parse(readFileSync(file, "utf8")) as T;
const shell = readFileSync("index.html", "utf8");
const places = read<Place[]>("public/scenes/index.json");
const stories = read<Story[]>("public/scenes/stories.json");
const cards = allCards(places, stories, read<Entry[]>("public/atlas/index.json"));
const SITE = "https://dati.example";

it("gives every page its own address and a preview picture that exists", () => {
  expect(new Set(cards.map((c) => c.path)).size).toBe(cards.length);
  for (const c of cards) expect(existsSync(`public${c.image}`), c.image).toBe(true);
});

describe("the tags of one page", () => {
  it("replaces each text once", () => {
    const html = writeText(shell, { ...MAP, title: "T1", heading: "H1", text: "D1" });
    expect(html).toContain("<title>T1</title>");
    expect(html.match(/content="H1"/g)).toHaveLength(2);
    expect(html.match(/content="D1"/g)).toHaveLength(3);
    expect(html.match(/og:title/g)).toHaveLength(1);
  });

  it("escapes text that looks like HTML or like a replacement pattern", () => {
    const evil = `"><script>alert('1')</script> & $& $1`;
    const html = writeText(shell, { ...MAP, title: evil, heading: evil, text: evil });
    expect(html).not.toContain("<script>alert");
    const safe = "&quot;&gt;&lt;script&gt;alert(&#39;1&#39;)&lt;/script&gt; &amp; $&amp; $1";
    expect(html).toContain(`<title>${safe}</title>`);
    expect(html).toContain(`content="${safe}"`);
  });

  it("stops the build when a tag is gone from index.html", () => {
    expect(() => writeText("<title>x</title>", MAP)).toThrow("description");
    expect(() => writeText("", MAP)).toThrow("title");
  });

  it("adds full addresses only when it knows the address of the site", () => {
    const html = addAddress(shell, { path: "/map/a", image: "/share/a.jpg" }, SITE);
    expect(html).toContain(`<link rel="canonical" href="${SITE}/map/a" />`);
    expect(html).toContain(`<meta property="og:url" content="${SITE}/map/a" />`);
    expect(html).toContain(`<meta property="og:image" content="${SITE}/share/a.jpg" />`);
    expect(html).toContain(`<meta name="twitter:image" content="${SITE}/share/a.jpg" />`);
    expect(addAddress(shell, MAP)).toBe(shell);
    expect(addAddress(shell, MAP, "")).toBe(shell);
    expect(shell).not.toMatch(/og:image|og:url|canonical/);
  });
});

it("the Manila text tells the visitor how to see the label on the spy photo", () => {
  const text = 'Drag the line to the right to see the label "Still open water". It marks a gap that was mostly water until 1995. ';
  expect(stories.find((s) => s.id === "manila")!.body.some((t) => t.startsWith(text))).toBe(true);
});

it("keeps search engines away from the page for an unknown address", () => {
  expect(missingPage(shell)).toContain('<meta name="robots" content="noindex" />');
  expect(missingPage(shell)).toContain("<title>This page does not exist | Dati</title>");
});

it("lists full addresses in the site map, and names the site map only when there is one", () => {
  expect(siteMap(["/", "/a&b"], SITE)).toContain(`<loc>${SITE}/</loc>`);
  expect(siteMap(["/", "/a&b"], SITE)).toContain(`<loc>${SITE}/a&amp;b</loc>`);
  expect(robots(SITE)).toContain(`Sitemap: ${SITE}/sitemap.xml`);
  expect(robots()).toBe("User-agent: *\nAllow: /\n");
});

it("has a page for the list of stories, with the real count", () => {
  expect(cards).toContainEqual(storiesCard(stories.length));
  expect(storiesCard(3)).toMatchObject({ path: "/stories", title: "All 3 stories | Dati" });
});

it("gives each story a page for other sites, and keeps those pages away from search engines", () => {
  expect(embedCards(places, stories).map((c) => c.path)).toEqual(stories.map((s) => `/embed/${s.id}`));
  expect(cards.some((c) => c.path.startsWith("/embed"))).toBe(false);
  expect(noIndex(shell).match(/<meta name="robots" content="noindex" \/>/g)).toHaveLength(1);
});

it("the preview tags name the source of the pictures for a story without a spy photo, and only there", () => {
  const all = [...cards, ...embedCards(places, stories)];
  const page = (path: string) => writeText(shell, all.find((c) => c.path === path)!);
  const tag = (html: string, name: string) => new RegExp(`(?:name|property)="${name}"\\s+content="([^"]*)"`).exec(html)![1];
  for (const id of ["cebu", "tacloban", "embed/cebu", "embed/tacloban"]) {
    const html = page(`/${id}`);
    for (const name of ["description", "twitter:description"])
      expect(tag(html, name), `${id} ${name}`).toMatch(/ Satellite pictures from 1973 \(Landsat\) and 2025\.$/);
    expect(html, id).not.toMatch(/spy/i);
  }
  for (const id of ["manila", "taal"]) expect(page(`/${id}`), id).not.toContain("Landsat");
});

it("the preview picture of a story without a spy photo has a text that names Landsat", () => {
  const html = (id: string) => addAddress(shell, cards.find((c) => c.path === `/${id}`)!, SITE);
  for (const id of ["cebu", "tacloban"])
    for (const tag of ['property="og:image:alt"', 'name="twitter:image:alt"'])
      expect(html(id), id).toContain(`<meta ${tag} content="Satellite pictures from 1973 (Landsat) and 2025." />`);
  expect(html("manila")).not.toContain("image:alt");
});

describe("the address of the site", () => {
  it("can be http or https, and can be missing", () => {
    for (const good of ["https://dati.example", "http://localhost:4184", undefined, ""])
      expect(siteAddress(good)).toBe(good || undefined);
  });

  it.each(["dati.example", "ftp://dati.example", "javascript:alert(1)", "https://", " ", "localhost:4184"])(
    "stops the build when it is %j",
    (bad) => {
      expect(() => siteAddress(bad)).toThrow("SITE_URL must be an http or https address");
    },
  );

  it("does not put a password into the pages, or a wrong value into the build log", () => {
    for (const bad of ["https://me:secret@dati.example", "https://secret@dati.example", "ftp://secret", "secret\n\u001b[31mred"]) {
      expect(() => siteAddress(bad)).toThrow("SITE_URL must be an http or https address");
      expect(() => siteAddress(bad)).not.toThrow(/secret|red/);
    }
    expect(siteAddress("https://dati.example/\n")).toBe(SITE);
  });
});

describe("vercel.json", () => {
  type Rule = { source: string; headers: { key: string; value: string }[] };
  const file = read<{ cleanUrls: boolean; headers: Rule[]; rewrites?: unknown; routes?: unknown }>("vercel.json");
  const sent = (path: string, key: string) =>
    file.headers
      .filter((r) => new RegExp(`^${r.source}$`).test(path))
      .flatMap((r) => r.headers.filter((h) => h.key === key).map((h) => h.value));

  it("finds the file of each page, and does not send an unknown address to another page", () => {
    expect(file.cleanUrls).toBe(true);
    expect(file.rewrites).toBeUndefined();
    expect(file.routes).toBeUndefined();
  });

  it("names exactly the stories of the site in both frame rules", () => {
    const lists = file.headers.flatMap((r) => /embed\/\((?:\?:)?([^)]+)\)/.exec(r.source)?.[1]!.split("|") ?? []);
    const ids = stories.map((s) => s.id);
    // After a change to the stories, change both lists in vercel.json too.
    expect(lists).toEqual([...ids, ...ids]);
  });

  it("lets only an embedded story stand in a frame, and gives each page one policy", () => {
    for (const { id } of stories) {
      expect(sent(`/embed/${id}`, "X-Frame-Options"), id).toEqual([]);
      expect(sent(`/embed/${id}`, "Content-Security-Policy"), id).toHaveLength(1);
      expect(sent(`/${id}`, "X-Frame-Options"), id).toEqual(["DENY"]);
    }
    // After a new story, add its id to the two rules in vercel.json.
    const others = ["/embed", "/embed/", "/embed/nowhere", "/embed/manilax", "/embed/xmanila", "/embed/Manila", "/embed/manila/x"];
    for (const path of ["/", "/embedded", "/x/embed/manila", "/stories", ...others]) {
      expect(sent(path, "X-Frame-Options"), path).toEqual(["DENY"]);
      expect(sent(path, "Content-Security-Policy"), path).toHaveLength(1);
      expect(sent(path, "Content-Security-Policy")[0], path).toContain("frame-ancestors 'none'");
    }
  });
});
