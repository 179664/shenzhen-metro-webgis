#!/usr/bin/env python3
"""Fetch and process Shenzhen Metro GeoJSON for this WebGIS project.

Source: Metroteca per-city GeoJSON (derived from OpenStreetMap, ODbL 1.0).
  https://metroteca.com/data/cities/shenzhen/stations.geojson
  https://metroteca.com/data/cities/shenzhen/lines.geojson

Processing done here (so the committed data/ files are reproducible):
  1. Split the OSM "2&8号线" through-service route at 莲塘 into separate
     2号线 / 8号线 features, and drop the duplicate partial 8号线 feature
     （溪涌—深外高中） that OSM also carries.
  2. Remap station line membership east of 莲塘 from line 2 to line 8.
  3. Merge same-name station points (OSM splits some transfer stations
     into one object per line) into a single point at their centroid,
     unioning line membership.
  4. Attach display metadata (termini, length, station count, opening
     year) compiled from Chinese Wikipedia's Shenzhen Metro articles.
  5. Round coordinates to 6 decimal places.

Usage:  python3 scripts/fetch_data.py
Output: data/lines.geojson, data/stations.geojson
"""

import json
import math
import os
import sys
import urllib.request

BASE = "https://metroteca.com/data/cities/shenzhen"
ROOT = os.path.join(os.path.dirname(os.path.abspath(__file__)), "..")

# Display order and metadata per line ref.
# length_km / station_count / opened: Chinese Wikipedia 深圳地铁 (snapshot 2026-11-26).
LINE_META = {
    "1":  dict(name="1号线", termini="罗湖 — 机场东", length_km=41.0, station_count=30, opened=2004, note=""),
    "2":  dict(name="2号线", termini="赤湾 — 莲塘", length_km=39.78, station_count=32, opened=2010, note="与 8 号线贯通运营"),
    "3":  dict(name="3号线", termini="福保 — 坪地六联", length_km=52.33, station_count=38, opened=2010, note=""),
    "4":  dict(name="4号线", termini="福田口岸 — 牛湖", length_km=31.3, station_count=23, opened=2004, note="港铁（深圳）运营"),
    "5":  dict(name="5号线", termini="赤湾 — 大剧院", length_km=50.28, station_count=37, opened=2011, note=""),
    "6":  dict(name="6号线", termini="科学馆 — 松岗", length_km=49.39, station_count=27, opened=2020, note=""),
    "6B": dict(name="6号线支线", termini="光明城 — 深理工", length_km=11.33, station_count=7, opened=2022, note="接光明城高铁站"),
    "7":  dict(name="7号线", termini="太安 — 深大丽湖", length_km=32.32, station_count=29, opened=2016, note=""),
    "8":  dict(name="8号线", termini="莲塘 — 溪涌", length_km=24.45, station_count=12, opened=2020, note="与 2 号线贯通运营"),
    "9":  dict(name="9号线", termini="前湾 — 文锦", length_km=36.18, station_count=32, opened=2016, note=""),
    "10": dict(name="10号线", termini="福田口岸 — 双拥街", length_km=29.31, station_count=24, opened=2020, note=""),
    "11": dict(name="11号线", termini="红岭南 — 碧头", length_km=57.3, station_count=22, opened=2016, note="机场快线"),
    "12": dict(name="12号线", termini="左炮台东 — 松岗", length_km=48.59, station_count=39, opened=2022, note=""),
    "13": dict(name="13号线", termini="深圳湾口岸 — 李松蓢", length_km=41.69, station_count=26, opened=2024, note="2026.06.28 全线贯通"),
    "14": dict(name="14号线", termini="岗厦北 — 沙田", length_km=50.32, station_count=18, opened=2022, note="东部快线"),
    "16": dict(name="16号线", termini="田心 — 园山西坑", length_km=38.74, station_count=32, opened=2022, note=""),
    "20": dict(name="20号线", termini="机场北 — 会展城", length_km=8.43, station_count=5, opened=2021, note=""),
    "YB": dict(name="坪山云巴1号线", termini="坪山高铁站 — 比亚迪北", length_km=8.51, station_count=11, opened=2022, note="云巴，非地铁"),
}
LINE_ORDER = list(LINE_META.keys())

# Stations east of 莲塘 belong to line 8 (through operation with line 2).
LINE8_STATIONS = ["梧桐山南", "沙头角", "海山", "盐田港西", "深外高中",
                  "盐田路", "鸿安围", "盐田墟", "大梅沙", "小梅沙", "溪涌"]

# Stations with hand-written detail pages (data/station-details.json).
DETAIL_STATIONS = ["罗湖", "福田", "岗厦北", "车公庙", "深圳北站",
                   "深圳湾口岸", "上屋", "李松蓢"]


def fetch(name):
    url = f"{BASE}/{name}.geojson"
    print(f"Downloading {url}")
    req = urllib.request.Request(url, headers={"User-Agent": "shenzhen-metro-webgis fetch script"})
    with urllib.request.urlopen(req, timeout=60) as resp:
        return json.load(resp)


def round_coords(obj):
    if isinstance(obj, list):
        if obj and isinstance(obj[0], (int, float)):
            return [round(c, 6) for c in obj]
        return [round_coords(x) for x in obj]
    return obj


def split_line_2_8(feature, liantang_coord):
    """Split the 2&8 through-service LineString at 莲塘 station."""
    coords = feature["geometry"]["coordinates"]
    # Geometry runs 溪涌 -> 赤湾; find vertex nearest 莲塘.
    idx = min(range(len(coords)),
              key=lambda i: (coords[i][0] - liantang_coord[0]) ** 2
                            + (coords[i][1] - liantang_coord[1]) ** 2)
    joint = [round(liantang_coord[0], 6), round(liantang_coord[1], 6)]
    geom_8 = coords[:idx + 1] + [joint]          # 溪涌 -> 莲塘
    geom_2 = [joint] + coords[idx + 1:]          # 莲塘 -> 赤湾
    return geom_2, geom_8


def main():
    stations_raw = fetch("stations")
    lines_raw = fetch("lines")

    # --- stations: remap line 8 membership, merge same-name points ---
    liantang_coord = None
    merged = {}
    for f in stations_raw["features"]:
        p = f["properties"]
        name = p["name"]
        lines = list(p["lines"])
        if not lines:
            # OSM artefacts / not-yet-open stations not on any published
            # route (e.g. 深圳地铁27号线一期工程 construction object).
            print(f"Dropping station with no line membership: {name}")
            continue
        if name in LINE8_STATIONS:
            lines = [l for l in lines if l != "2"]
            if "8" not in lines:
                lines.append("8")
        if name == "莲塘":
            liantang_coord = f["geometry"]["coordinates"]
            if "8" not in lines:
                lines.append("8")
        coord = f["geometry"]["coordinates"]
        if name in merged:
            m = merged[name]
            m["coords"].append(coord)
            for l in lines:
                if l not in m["lines"]:
                    m["lines"].append(l)
            m["entrances"] += p.get("entrances") or 0
            if not m["name_en"] and p.get("name_en"):
                m["name_en"] = p["name_en"]
        else:
            merged[name] = dict(coords=[coord], lines=lines,
                                name_en=p.get("name_en"),
                                entrances=p.get("entrances") or 0)

    station_features = []
    for name, m in merged.items():
        cx = sum(c[0] for c in m["coords"]) / len(m["coords"])
        cy = sum(c[1] for c in m["coords"]) / len(m["coords"])
        lines = sorted(m["lines"], key=lambda l: LINE_ORDER.index(l) if l in LINE_ORDER else 99)
        station_features.append({
            "type": "Feature",
            "geometry": {"type": "Point", "coordinates": [round(cx, 6), round(cy, 6)]},
            "properties": {
                "name": name,
                "name_en": m["name_en"],
                "lines": lines,
                "n_lines": len([l for l in lines if l != "YB"]),
                "entrances": m["entrances"],
                "has_detail": name in DETAIL_STATIONS,
            },
        })
    station_features.sort(key=lambda f: f["properties"]["name"])

    # --- lines: split 2&8, drop duplicate partial 8, attach metadata ---
    line_features = []
    for f in lines_raw["features"]:
        p = f["properties"]
        ref = p["ref"]
        if ref == "8":
            continue  # partial duplicate of the 2&8 through route
        if ref == "2":
            geom_2, geom_8 = split_line_2_8(f, liantang_coord)
            for new_ref, geom in (("2", geom_2), ("8", geom_8)):
                meta = LINE_META[new_ref]
                line_features.append({
                    "type": "Feature",
                    "geometry": {"type": "LineString", "coordinates": round_coords(geom)},
                    "properties": dict(ref=new_ref, colour=p["colour"], **meta),
                })
            continue
        meta = LINE_META.get(ref)
        if meta is None:
            print(f"WARNING: unknown line ref {ref!r}, keeping with raw name", file=sys.stderr)
            meta = dict(name=p["name"], termini=f"{p['from']} — {p['to']}",
                        length_km=p["length_km"], station_count=p["stops_total"],
                        opened=None, note="")
        line_features.append({
            "type": "Feature",
            "geometry": {"type": f["geometry"]["type"],
                         "coordinates": round_coords(f["geometry"]["coordinates"])},
            "properties": dict(ref=ref, colour=p["colour"], **meta),
        })
    line_features.sort(key=lambda f: LINE_ORDER.index(f["properties"]["ref"]))

    attribution = "© OpenStreetMap contributors, ODbL 1.0 (via Metroteca)"
    os.makedirs(os.path.join(ROOT, "data"), exist_ok=True)
    for fname, feats in (("lines.geojson", line_features),
                         ("stations.geojson", station_features)):
        path = os.path.join(ROOT, "data", fname)
        with open(path, "w", encoding="utf-8") as fh:
            json.dump({"type": "FeatureCollection", "attribution": attribution,
                       "features": feats}, fh, ensure_ascii=False, separators=(",", ":"))
        print(f"Wrote {path}: {len(feats)} features, {os.path.getsize(path)} bytes")

    # --- verification summary ---
    metro = [f for f in station_features if f["properties"]["n_lines"] > 0]
    per_line = {}
    for f in station_features:
        for l in f["properties"]["lines"]:
            per_line[l] = per_line.get(l, 0) + 1
    print(f"\nLines drawn: {len(line_features)} "
          f"({len([f for f in line_features if f['properties']['ref'] != 'YB'])} metro + 云巴）")
    print(f"Station points drawn: {len(station_features)} "
          f"({len(metro)} metro stations by unique name, "
          f"{len(station_features) - len(metro)} 云巴-only)")
    print("Per-line station counts:", {k: per_line[k] for k in LINE_ORDER if k in per_line})
    print("Sum of metro per-line counts (transfers counted per line):",
          sum(v for k, v in per_line.items() if k != "YB"))


if __name__ == "__main__":
    main()
