import { readFileSync } from "node:fs";
import { expect, it } from "vitest";
import { PHONE } from "./phone";

const css = readFileSync("src/index.css", "utf8");

it("the stylesheet and the code start the phone layout at the same size", () => {
  expect(css.split(`@media ${PHONE} {`)).toHaveLength(2);
});

it("no part of the phone layout changes its height when the browser hides its toolbar", () => {
  const [, phone] = css.split(`@media ${PHONE} {`);
  const rules = phone!.split("\n}\n")[0]!;
  expect(rules).toContain(".guessmap {");
  expect(rules).not.toMatch(/\ddvh/);
});
