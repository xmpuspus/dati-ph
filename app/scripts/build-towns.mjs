// Writes public/atlas/towns.json, the position of each town, for searches that no picture answers.
import { readFileSync, writeFileSync } from "node:fs";

const app = new URL("..", import.meta.url);
const { places } = JSON.parse(readFileSync(new URL("../data/places.json", app), "utf8"));
const towns = places
  .filter(([, , kind]) => kind === "town")
  // The source names a district for each town of Metro Manila, and "Capital District" for Manila.
  .map(([name, province, , lat, lon]) => [name, province.endsWith(" District") ? "Metro Manila" : province, lat, lon]);
writeFileSync(new URL("public/atlas/towns.json", app), `${JSON.stringify(towns)}\n`);
console.log(`${towns.length} towns`);
