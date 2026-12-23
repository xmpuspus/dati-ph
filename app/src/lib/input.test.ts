import type { MouseEvent } from "react";
import { expect, it, vi } from "vitest";
import { follow, isShortcut } from "./input";

const NONE = { altKey: false, ctrlKey: false, metaKey: false, shiftKey: false };

it.each(["altKey", "ctrlKey", "metaKey"])("leaves a key press with %s to the browser", (key) => {
  expect(isShortcut({ ...NONE, [key]: true })).toBe(true);
});

it("keeps plain keys, and Shift for larger steps", () => {
  expect(isShortcut(NONE)).toBe(false);
  expect(isShortcut({ ...NONE, shiftKey: true } as typeof NONE)).toBe(false);
});

it.each([
  ["", true],
  ["altKey", false],
  ["ctrlKey", false],
  ["metaKey", false],
  ["shiftKey", false],
])("a click with %j opens inside the page: %s", (key, inside) => {
  const [open, preventDefault] = [vi.fn(), vi.fn()];
  follow(open)({ ...NONE, ...(key ? { [key]: true } : {}), preventDefault } as unknown as MouseEvent);
  expect(open).toHaveBeenCalledTimes(inside ? 1 : 0);
  expect(preventDefault).toHaveBeenCalledTimes(inside ? 1 : 0);
});
