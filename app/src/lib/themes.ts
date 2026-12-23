import type { Story, Theme } from "../types";

const THEMES: Theme[] = [
  "Volcanoes and mudflows",
  "Rivers that moved",
  "Dams and lakes",
  "New land and lost land by the sea",
  "Growing towns and cities",
  "Airports and old bases",
  "Factories, mines and power",
];

/** Groups the stories. One with an unknown theme goes to the end, so that the page never loses a story. */
export function byTheme(stories: Story[]): [string, Story[]][] {
  const groups = THEMES.map((theme): [string, Story[]] => [theme, stories.filter((s) => s.theme === theme)]);
  const others = stories.filter((s) => !THEMES.includes(s.theme));
  return [...groups, ["More places", others] as [string, Story[]]].filter(([, list]) => list.length);
}
