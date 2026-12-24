// Writes public/atlas/towns.json, the position of each town, for searches that no picture answers.
import { readFileSync, writeFileSync } from "node:fs";

const app = new URL("..", import.meta.url);
const { places, old_names } = JSON.parse(readFileSync(new URL("../data/places.json", app), "utf8"));
const towns = places
  // An "area" is a town or a district of Manila, with the middle of its area as the position.
  .filter(([, , kind]) => kind !== "landmark")
  .map(([name, province, , lat, lon]) => {
    const old = old_names.filter((o) => o[1] === name && o[2] === province).map((o) => o[0]);
    // The source names a district for each town of Metro Manila, and "Capital District" for Manila.
    const row = [name, province.endsWith(" District") ? "Metro Manila" : province, lat, lon];
    return old.length ? [...row, old] : row;
  });
writeFileSync(new URL("public/atlas/towns.json", app), `${JSON.stringify(towns)}\n`);
console.log(`${towns.length} towns`);
