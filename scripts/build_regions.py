#!/usr/bin/env python3
"""White Safety: Umrisse der Lawinenwarnregionen (EAWS-Mikroregionen) vereinfacht
als regions.json speichern. Damit ordnet die App eine beliebige Tour der richtigen
Lagebericht-Region zu.

Aufruf: python3 -I build_regions.py <ausgabe/regions.json>
Quelle: https://gitlab.com/eaws/eaws-regions (CC0)
"""
import json
import sys
import urllib.request

BASE = "https://gitlab.com/eaws/eaws-regions/-/raw/master/public/micro-regions/{}_micro-regions.geojson.json"
FILES = ["DE-BY", "AT-02", "AT-03", "AT-04", "AT-05", "AT-06", "AT-07", "AT-08", "IT-32-BZ", "IT-32-TN", "CH"]
TOL = 0.0008  # Grad, ca. 60-90 m


def dp(pts, tol):
    """Douglas-Peucker"""
    if len(pts) < 3:
        return pts
    keep = [False] * len(pts)
    keep[0] = keep[-1] = True
    stack = [(0, len(pts) - 1)]
    while stack:
        a, b = stack.pop()
        ax, ay = pts[a]; bx, by = pts[b]
        dx, dy = bx - ax, by - ay
        L = (dx * dx + dy * dy) ** 0.5
        best, bi = 0, -1
        for i in range(a + 1, b):
            px, py = pts[i]
            d = abs(dy * (px - ax) - dx * (py - ay)) / L if L else ((px - ax) ** 2 + (py - ay) ** 2) ** 0.5
            if d > best:
                best, bi = d, i
        if best > tol:
            keep[bi] = True
            stack += [(a, bi), (bi, b)]
    return [p for p, k in zip(pts, keep) if k]


def main(out):
    feats = []
    for f in FILES:
        req = urllib.request.Request(BASE.format(f), headers={"User-Agent": "white-safety/0.2"})
        d = json.loads(urllib.request.urlopen(req, timeout=120).read())
        for ft in d["features"]:
            p = ft["properties"]
            if p.get("end_date"):
                continue
            g = ft["geometry"]
            polys = g["coordinates"] if g["type"] == "MultiPolygon" else [g["coordinates"]]
            rings = []
            for poly in polys:
                for ring in poly[:1]:  # nur Außenring
                    r = dp([(round(x, 4), round(y, 4)) for x, y, *_ in ring], TOL)
                    if len(r) >= 4:
                        rings.append([c for xy in r for c in xy])
            xs = [v for r in rings for v in r[0::2]]; ys = [v for r in rings for v in r[1::2]]
            feats.append({"id": p["id"], "bbox": [min(xs), min(ys), max(xs), max(ys)], "rings": rings})
    with open(out, "w") as fh:
        json.dump({"source": "EAWS-Mikroregionen, gitlab.com/eaws/eaws-regions (CC0)", "regions": feats}, fh, separators=(",", ":"))
    print(len(feats), "Regionen")


if __name__ == "__main__":
    main(sys.argv[1] if len(sys.argv) > 1 else "regions.json")
