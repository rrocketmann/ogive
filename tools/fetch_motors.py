#!/usr/bin/env python3
"""Build data/motors.json from the public ThrustCurve.org simulator API.

https://www.thrustcurve.org/info/api.html

The catalog is the commercial motor list flight simulators use: Estes, Quest,
AeroTech, Cesaroni, and the other certified manufacturers. Each motor keeps
one thrust curve, preferring certification data, then the manufacturer file,
then a user file. Requests stay under one per second.
"""
import json
import time
import urllib.error
import urllib.request
from pathlib import Path

API = "https://www.thrustcurve.org/api/v1/"
ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "data" / "motors.json"
UA = "Ogive/1.0 (flight simulator; +https://github.com/rrocketmann/ogive)"
SOURCE_RANK = {"cert": 0, "mfr": 1, "user": 2}


def post(name, body, tries=5):
    data = json.dumps(body).encode("utf-8")
    last = None
    for attempt in range(tries):
        req = urllib.request.Request(
            API + name,
            data=data,
            headers={"Content-Type": "application/json", "User-Agent": UA},
        )
        try:
            with urllib.request.urlopen(req, timeout=90) as res:
                return json.load(res)
        except urllib.error.HTTPError as err:
            last = err
            wait = 8 if err.code == 429 else 2 * (attempt + 1)
            time.sleep(wait)
        except urllib.error.URLError as err:
            last = err
            time.sleep(2 * (attempt + 1))
    raise SystemExit("ThrustCurve %s failed: %s" % (name, last))


def impulse(pts):
    total = 0.0
    for i in range(1, len(pts)):
        dt = pts[i][0] - pts[i - 1][0]
        if dt > 0:
            total += 0.5 * (pts[i][1] + pts[i - 1][1]) * dt
    return total


def simplify(pts, tol):
    """Drop points that sit on the chord between their neighbors."""
    if len(pts) < 3:
        return pts
    peak = max(pts, key=lambda p: p[1])
    t0, t1 = pts[0][0], pts[-1][0]
    fmax = max(p[1] for p in pts) or 1.0
    span = max(1e-6, t1 - t0)

    def dist(a, b, p):
        tn = (p[0] - a[0]) / span
        fn = (p[1] - a[1]) / fmax
        bt = (b[0] - a[0]) / span
        bf = (b[1] - a[1]) / fmax
        length = (bt * bt + bf * bf) ** 0.5 or 1.0
        return abs(bt * fn - bf * tn) / length

    keep = [False] * len(pts)
    keep[0] = keep[-1] = True

    def mark(lo, hi):
        if hi <= lo + 1:
            return
        far = lo
        best = 0.0
        for i in range(lo + 1, hi):
            d = dist(pts[lo], pts[hi], pts[i])
            if d > best:
                best = d
                far = i
        if best > tol:
            keep[far] = True
            mark(lo, far)
            mark(far, hi)

    mark(0, len(pts) - 1)
    for i, p in enumerate(pts):
        if p is peak:
            keep[i] = True
    return [p for p, k in zip(pts, keep) if k]


def thin(samples):
    pts = []
    for row in samples or []:
        t = float(row.get("time") or 0)
        f = float(row.get("thrust") or 0)
        if t < 0 or f < 0:
            continue
        if pts and t < pts[-1][0]:
            continue
        if pts and abs(t - pts[-1][0]) < 1e-4:
            pts[-1][1] = max(pts[-1][1], f)
            continue
        pts.append([t, f])
    if len(pts) < 2:
        return []
    if pts[0][0] > 0.0005:
        pts.insert(0, [0.0, 0.0])
    if pts[-1][1] > 0.02:
        pts.append([pts[-1][0] + 0.01, 0.0])
    before = impulse(pts)
    tol = 0.012
    thinned = pts
    while len(thinned) > 72 and tol < 0.08:
        thinned = simplify(pts, tol)
        if before > 0 and abs(impulse(thinned) - before) / before > 0.012:
            break
        pts = thinned
        tol *= 1.6
    out = []
    for t, f in pts:
        ms = int(round(t * 1000))
        mn = int(round(f * 1000))
        if out and out[-1][0] == ms:
            out[-1][1] = max(out[-1][1], mn)
        else:
            out.append([ms, mn])
    return out if len(out) >= 2 else []


def best_file(files):
    ranked = []
    for item in files:
        samples = item.get("samples") or []
        if len(samples) < 2:
            continue
        rank = SOURCE_RANK.get(item.get("source") or "user", 9)
        ranked.append((rank, -len(samples), item.get("uploadDate") or "", item))
    if not ranked:
        return None
    ranked.sort(key=lambda row: (row[0], row[1]))
    best = (ranked[0][0], ranked[0][1])
    tied = [row for row in ranked if (row[0], row[1]) == best]
    tied.sort(key=lambda row: row[2], reverse=True)
    return tied[0][3]


def main():
    meta = post("metadata.json", {})
    time.sleep(1.15)
    found = post("search.json", {"maxResults": 2000})
    motors = found.get("results") or []
    wanted = [m for m in motors if (m.get("dataFiles") or 0) > 0]
    print("search %s motors, %s with curves" % (len(motors), len(wanted)))
    by_id = {}
    batch = 12
    for start in range(0, len(wanted), batch):
        chunk = wanted[start:start + batch]
        ids = [m["motorId"] for m in chunk]
        time.sleep(1.15)
        payload = post("download.json", {"motorIds": ids, "data": "samples"})
        grouped = {}
        for item in payload.get("results") or []:
            grouped.setdefault(item.get("motorId"), []).append(item)
        got = 0
        for motor in chunk:
            chosen = best_file(grouped.get(motor["motorId"]) or [])
            if not chosen:
                continue
            curve = thin(chosen.get("samples"))
            if len(curve) < 2:
                continue
            by_id[motor["motorId"]] = curve
            got += 1
        print("  %s/%s  batch %s/%s" % (start + len(chunk), len(wanted), got, len(chunk)))

    rows = []
    for motor in motors:
        curve = by_id.get(motor["motorId"])
        if not curve:
            continue
        rows.append([
            motor.get("manufacturerAbbrev") or motor.get("manufacturer") or "",
            motor.get("designation") or "",
            round(float(motor.get("diameter") or 0), 2),
            round(float(motor.get("length") or 0), 1),
            motor.get("delays") or "",
            round(float(motor.get("propWeightG") or 0), 2),
            round(float(motor.get("totalWeightG") or 0), 2),
            motor.get("propInfo") or "",
            1 if motor.get("sparky") else 0,
            motor.get("type") or "",
            curve,
        ])
    rows.sort(key=lambda r: (r[0], r[1]))
    catalog = {
        "source": "ThrustCurve.org",
        "sourceUrl": "https://www.thrustcurve.org/",
        "api": "https://www.thrustcurve.org/info/api.html",
        "fetched": time.strftime("%Y-%m-%d"),
        "timeUnit": "ms",
        "thrustUnit": "mN",
        "note": "Commercial motor thrust curves for flight simulation. Propellant mass is the published weight and is spent in proportion to impulse.",
        "manufacturers": meta.get("manufacturers") or [],
        "fields": ["abbrev", "designation", "diameterMm", "lengthMm", "delays", "propellantG", "totalG", "propellant", "sparky", "type", "curve"],
        "motors": rows,
    }
    OUT.parent.mkdir(parents=True, exist_ok=True)
    text = json.dumps(catalog, separators=(",", ":"), ensure_ascii=False)
    OUT.write_text(text)
    print("wrote %s motors, %s bytes" % (len(rows), OUT.stat().st_size))


if __name__ == "__main__":
    main()
