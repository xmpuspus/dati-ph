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
const entries = read<Entry[]>("public/atlas/index.json");
const cards = allCards(places, stories, entries);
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

it("no story sends the visitor to look for a label, because a small phone does not have room for every one", () => {
  for (const s of stories) expect([s.lead, ...s.body].join(" "), s.id).not.toMatch(/see the label/);
  const manila = stories.find((s) => s.id === "manila")!.body.join(" ");
  expect(manila).toContain("South of the Cultural Center land, the 1984 photo shows a gap that was mostly water until 1995.");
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

it("gives each story and each map place a page for other sites, and keeps those pages from search engines", () => {
  expect(embedCards(places, stories, entries).map((c) => c.path)).toEqual([
    ...stories.map((s) => `/embed/${s.id}`),
    ...entries.map((e) => `/embed/map/${e.id}`),
  ]);
  expect(cards.some((c) => c.path.startsWith("/embed"))).toBe(false);
  expect(noIndex(shell).match(/<meta name="robots" content="noindex" \/>/g)).toHaveLength(1);
});

it("the preview tags name the source of the pictures for a story without a spy photo, and only there", () => {
  const all = [...cards, ...embedCards(places, stories, entries)];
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
  type Host = { cleanUrls: boolean; headers: Rule[]; redirects: unknown; rewrites?: unknown; routes?: unknown };
  const file = read<Host>("vercel.json");
  const sent = (path: string, key: string) =>
    file.headers
      .filter((r) => new RegExp(`^${r.source}$`).test(path))
      .flatMap((r) => r.headers.filter((h) => h.key === key).map((h) => h.value));

  it("finds the file of each page, and does not send an unknown address to another page", () => {
    expect(file.cleanUrls).toBe(true);
    expect(file.rewrites).toBeUndefined();
    expect(file.routes).toBeUndefined();
  });

  it("lets another site frame each address under /embed/ and nothing else, with one policy for each address", () => {
    const framed = ["/embed/manila", "/embed/next-story", "/embed/map/baler-aurora", "/embed/nowhere", "/embed/map/nowhere"];
    for (const path of framed) {
      expect(sent(path, "X-Frame-Options"), path).toEqual([]);
      expect(sent(path, "Content-Security-Policy"), path).toHaveLength(1);
      expect(sent(path, "Content-Security-Policy")[0], path).toContain("frame-ancestors *;");
    }
    const alone = ["/", "/manila", "/map", "/map/baler-aurora", "/saan-ito", "/stories", "/about", "/nowhere"];
    for (const path of [...alone, "/embed", "/embedded", "/embedded/manila", "/x/embed/manila", "/map/embed/x"]) {
      expect(sent(path, "X-Frame-Options"), path).toEqual(["DENY"]);
      expect(sent(path, "Content-Security-Policy"), path).toHaveLength(1);
      expect(sent(path, "Content-Security-Policy")[0], path).toContain("frame-ancestors 'none'");
    }
  });

  it("keeps the same safety rules on both sides, apart from the frame", () => {
    const rules = (path: string) =>
      sent(path, "Content-Security-Policy")[0]!.split("; ").filter((r) => !r.startsWith("frame-ancestors"));
    expect(rules("/embed/manila")).toEqual(rules("/manila"));
    expect(rules("/manila")).toContain("script-src 'self'");
    for (const path of ["/embed/manila", "/manila"]) expect(sent(path, "X-Content-Type-Options"), path).toEqual(["nosniff"]);
  });

  it("lets a browser keep only the files whose name changes with their content", () => {
    expect(sent("/assets/index-abc123.js", "Cache-Control")).toEqual(["public, max-age=31536000, immutable"]);
    // Without a rule, the browser asks the host each time. An old data file does not fit a new version of the site.
    const others = ["/scenes/index.json", "/scenes/taal/now.webp", "/game/scenes.json", "/atlas/index.json", "/share/taal.jpg"];
    for (const path of others) expect(sent(path, "Cache-Control"), path).toEqual([]);
  });

  it("sends the old address of each renamed place to a page that exists", () => {
    const moved = [
      ["/map/corregidor-bay-bataan", "/map/corregidor-island-cavite"],
      ["/map/bamban-south-tarlac", "/map/bamban-tarlac"],
      ["/map/san-juan-rizal", "/map/taytay-rizal"],
      ["/embed/map/bamban-south-tarlac", "/embed/map/bamban-tarlac"],
      ["/embed/map/san-juan-rizal", "/embed/map/taytay-rizal"],
      ...[
        ["basiawan-bay-davao-del-sur", "basiawan-bay-davao-occidental"],
        ["batangas-batangas", "batangas-city-batangas"],
        ["bulacan-bulacan", "bulakan-bulacan"],
        ["dinaig-maguindanao-del-norte", "datu-odin-sinsuat-maguindanao-del-norte"],
        ["dinalongan-aurora", "dinalungan-aurora"],
        ["espiritu-ilocos-norte", "banna-ilocos-norte"],
        ["licuan-abra", "licuan-baay-abra"],
        ["luzon-nueva-ecija", "8-km-north-west-of-carranglan-nueva-ecija"],
        ["potia-ifugao", "alfonso-lista-ifugao"],
        ["potia-south-west-ifugao", "alfonso-lista-south-west-ifugao"],
      ].flatMap(([from, to]) => ["/map", "/embed/map"].map((page) => [`${page}/${from}`, `${page}/${to}`])),
    ];
    expect(file.redirects).toEqual(moved.map(([source, destination]) => ({ source, destination, permanent: true })));
    const ids = read<Entry[]>("public/atlas/index.json").map((e) => e.id);
    for (const [from, to] of moved) {
      expect(ids, to).toContain(to!.split("/").pop());
      expect(ids, from).not.toContain(from!.split("/").pop());
    }
  });
});
