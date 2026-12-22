"""Write a small index of the old photos over the Philippines, for other tools to use.

The input is the raw search result from the USGS archive. The output keeps public
facts only: date, camera, corner positions, preview address and scan state.

Usage: photo_index.py DECLASS3.json ORBVIEW3.json OUT.json
"""

import json
import re
import sys
from pathlib import Path

CORNERS = ("NW", "NE", "SE", "SW")


def fields(scene):
    return {m["fieldName"]: str(m["value"]) for m in scene["metadata"]}


def row(scene, kind):
    m = fields(scene)
    cloud = re.findall(r"\d+", m.get("Cloud Cover", ""))
    browse = (scene.get("browse") or [{}])[0].get("browsePath")
    return {
        "id": scene["entityId"],
        "set": kind,
        "date": m["Acquisition Date"].replace("/", "-")[:10],
        "ring": [[round(float(m[f"{c} Corner Long dec"]), 3), round(float(m[f"{c} Corner Lat dec"]), 3)] for c in CORNERS],
        "preview": browse,
        "scanned": bool((scene.get("options") or {}).get("download")),
        "cloud_pct": int(cloud[0]) if cloud and kind == "orbview3" else None,
    }


def main():
    spy = json.loads(Path(sys.argv[1]).read_text())["declassiii"]
    orb = json.loads(Path(sys.argv[2]).read_text())
    rows = [row(s, "hexagon") for s in spy] + [row(s, "orbview3") for s in orb]
    rows.sort(key=lambda r: (r["date"], r["id"]))
    out = {
        "read_on": "2026-12-22",
        "source": "USGS EROS Archive",
        "sets": {
            "hexagon": {"name": "Declassified Satellite Imagery 3 (KH-9 HEXAGON)", "scan_detail_m": 1.2, "preview_detail_m": 10},
            # The ninth character of an OrbView-3 id is P for grey or M for colour.
            "orbview3": {
                "name": "OrbView-3",
                "scan_detail_m": 1.0,
                "colour_scan_detail_m": 4.0,
                "preview_detail_m": 30,
            },
        },
        "corner_error_km": 7,
        "photos": rows,
    }
    with open(sys.argv[3], "w") as f:
        json.dump(out, f, separators=(",", ":"))
        f.write("\n")
    print(len(rows), "photos", rows[0]["date"], rows[-1]["date"], "without preview", sum(not r["preview"] for r in rows))


if __name__ == "__main__":
    main()
