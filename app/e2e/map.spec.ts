import { expect, test } from "@playwright/test";
import type { Entry } from "../src/lib/atlas";

const list = ".list";

test("a town without a picture gets the nearest pictures, and they open", async ({ page }) => {
  const asked: string[] = [];
  page.on("request", (r) => asked.push(new URL(r.url()).pathname));
  await page.goto("/map");
  await page.getByRole("searchbox").fill("Angono");
  await expect(page.locator(`${list} li a`).first()).toBeVisible();
  // A search that finds a picture leaves the town positions alone.
  expect(asked).not.toContain("/atlas/towns.json");
  await page.getByRole("searchbox").fill("Lipa City");
  await expect(page.locator(list)).toContainText("Lipa is not on the map. The nearest pictures:");
  await expect(page.locator(`${list} li`).first()).toContainText(/Balete, Batangas \d+ km northwest/);
  await expect(page.locator(".finder [aria-live]")).toContainText("Lipa is not on the map");
  await page.locator(`${list} li a`).first().click();
  await expect(page.locator(".caption h2")).toContainText("Balete");
});

test("a failed list of towns can load again", async ({ page }) => {
  let fail = true;
  await page.route("**/atlas/towns.json", (r) => (fail ? r.fulfill({ status: 503 }) : r.continue()));
  await page.goto("/map");
  await page.getByRole("searchbox").fill("Lipa");
  await expect(page.locator(list)).toContainText("The list of towns did not load.");
  await expect(page.locator(".finder [aria-live]")).toHaveText("The list of towns did not load.");
  // Nobody knows yet whether the town is here.
  await expect(page.locator("main")).not.toContainText("does not have");
  fail = false;
  await page.locator(list).getByRole("button", { name: "Try again" }).click();
  await expect(page.locator(list)).toContainText("Lipa is not on the map");
});

for (const [typed, found] of [
  ["Sta. Rosa Laguna", "Santa Rosa to Calamba"],
  ["Muntinlupa", "Alabang and Laguna de Bay"],
  ["QC", "Bagong Silangan, Metro Manila"],
] as const)
  test(`"${typed}" lists ${found}`, async ({ page }) => {
    await page.goto("/map");
    await page.getByRole("searchbox").fill(typed);
    await expect(page.locator(list)).toContainText(found);
    await expect(page.locator(".finder [aria-live]")).toContainText(/\d+ results?/);
  });

test("an old name finds the town, and says which name the map uses", async ({ page }) => {
  await page.goto("/map");
  const heard = page.locator(".finder [aria-live]");
  await page.getByRole("searchbox").fill("Espiritu");
  await expect(page.locator(list)).toContainText("Espiritu is also called Banna.");
  await expect(heard).toHaveText("Espiritu is also called Banna. 1 result");
  await page.getByRole("searchbox").fill("Maganoy");
  await expect(page.locator(list)).toContainText("Maganoy, also called Shariff Aguak, is not on the map.");
  await page.getByRole("searchbox").fill("Espiritu");
  await expect(heard).toContainText("1 result");
  await page.keyboard.press("Enter");
  await expect(page).toHaveURL(/\/map\/banna-ilocos-norte$/);
  await expect(page.locator(".caption h2")).toHaveText("Banna, Ilocos Norte");
});

test("a town without a page of its own gets the picture that shows it", async ({ page }) => {
  await page.goto("/map");
  await page.getByRole("searchbox").fill("Gen. Mariano Alvarez");
  await expect(page.locator(list)).toContainText("General Mariano Alvarez is in this picture:");
  await expect(page.locator(`${list} li`)).toHaveText([/^Dasmariñas and Imus a story, \d+ km west$/]);
  await expect(page.locator(".finder [aria-live]")).toHaveText("General Mariano Alvarez is in this picture: Dasmariñas and Imus");
});

test("an old name finds the story that shows the town", async ({ page }) => {
  await page.goto("/map");
  await page.getByRole("searchbox").fill("Opon");
  await expect(page.locator(list)).toContainText("Opon is also called Lapu-Lapu City.");
  await expect(page.locator(`${list} li`)).toHaveText(["Cebu and Mactan a story that shows Lapu-Lapu"]);
  await expect(page.locator(list)).toContainText("this story starts with a Landsat picture from 1973");
  await page.getByRole("searchbox").fill("Opon, Cebu");
  await expect(page.locator(`${list} li`)).toHaveText(["Cebu and Mactan a story that shows Lapu-Lapu"]);
});

test("a story says that it shows the town of the search", async ({ page }) => {
  await page.goto("/map");
  await page.getByRole("searchbox").fill("Caloocan");
  await expect(page.locator(`${list} li`)).toHaveText(["Navotas and Valenzuela a story that shows Caloocan"]);
  await page.getByRole("searchbox").fill("Navotas");
  await expect(page.locator(`${list} li`).first()).toHaveText("Navotas and Valenzuela a story with labels on the pictures");
});

test("a town of Bohol that is not on the list of names still gets the reason", async ({ page }) => {
  await page.goto("/map");
  await page.getByRole("searchbox").fill("Jagna");
  await expect(page.locator(list)).toContainText("Visayas");
});

test("the page of a place says which other towns its picture shows", async ({ page }) => {
  await page.goto("/map/general-trias-cavite");
  await expect(page.locator(".caption")).toContainText("This picture also shows Noveleta, Rosario and Tanza.");
  const html = await (await page.request.get("/map/general-trias-cavite")).text();
  expect(html).toContain("The picture also shows Noveleta, Rosario and Tanza.");
});

test("a click on a place in the list puts the focus on its heading", async ({ page }) => {
  await page.goto("/map");
  await page.locator(`${list} a[href="/map/general-trias-cavite"]`).click();
  const heading = page.locator("main [data-arrive]");
  await expect(heading).toHaveText("General Trias, Cavite");
  await expect(heading).toBeFocused();
});

test("a visit to the map from the menu puts the focus on the title", async ({ page }) => {
  await page.goto("/about");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Map" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.locator("main h1")).toBeFocused();
});

test("the keyboard can skip the long list", async ({ page, isMobile }) => {
  test.skip(isMobile, "needs a keyboard");
  await page.goto("/map");
  const skip = page.getByRole("link", { name: "Skip the list" });
  await skip.focus();
  await expect(skip).toBeInViewport();
  await page.keyboard.press("Enter");
  await expect(page.locator("#listend")).toBeFocused();
  await expect(page).toHaveURL(/\/map$/);
});

test("on a phone the map page starts with its title, the search and the link to the map", async ({ page, isMobile }) => {
  test.skip(!isMobile, "phone layout");
  const top = async (selector: string) => (await page.locator(selector).boundingBox())!.y;
  await page.goto("/map");
  await expect(page.getByLabel("Type your town")).toBeInViewport();
  expect(await top(".atlas > h1")).toBeLessThan(await top(".finder label"));
  expect(await top(".tomap")).toBeLessThan(await top(".look"));
  expect(await top(".look")).toBeLessThan(await top(".atlas > .why"));
  const [first] = ((await (await page.request.get("/atlas/index.json")).json()) as Entry[]).filter((e) => !e.game);
  await page.goto(`/map/${first!.id}`);
  expect(await top(".look")).toBeLessThan(await top(".finder label"));
});
