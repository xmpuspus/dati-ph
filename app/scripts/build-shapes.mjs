// Turns Natural Earth provinces into a small map file for the game.
// Usage: node scripts/build-shapes.mjs provinces.geojson
import { readFileSync, writeFileSync } from "node:fs";
import { topology } from "topojson-server";
import { presimplify, quantile, simplify } from "topojson-simplify";

const land = JSON.parse(readFileSync(process.argv[2], "utf8"));
const topo = presimplify(topology({ provinces: land }, 1e5));
const small = simplify(topo, quantile(topo, 0.72));
for (const g of small.objects.provinces.geometries) g.properties = { name: g.properties.name };
const text = JSON.stringify(small);
writeFileSync(new URL("../public/game/provinces.json", import.meta.url), text);
console.log(small.objects.provinces.geometries.length, "shapes", Math.round(text.length / 1000), "kB");
