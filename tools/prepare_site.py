#!/usr/bin/env python3
"""Thin the fountain-place Gaussian splat and stand it upright.

Source: fountain_place.ply inside the NVIDIA nvpro sample zip
(Christian Rochner / 3ds-scan.de, CC BY 4.0). The original is 3 million
splats and about 700 MB. This keeps every 10th splat, spherical harmonics
through degree 1, and bakes a transform so +Y is up, the ground is y = 0,
and an open patch of ground sits at the origin for the launch pad.

The gaussian quaternion is rotated with the positions. INRIA stores it as
rot_0 = w, rot_1 = x, rot_2 = y, rot_3 = z.
"""
import json
import math
import os
import struct
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
ZIP = os.environ.get("FOUNTAIN_ZIP", "/tmp/ogive-site/fountain_place.zip")
MEMBER = "fountain_place/fountain_place.ply"
OUT_DIR = os.path.join(ROOT, "examples", "site")
STRIDE = 4
FLOATS = 62

# indices in the source vertex
I_XYZ = (0, 1, 2)
I_DC = (6, 7, 8)
# Degree-1 SH is channel-major in the source: all of R, then G, then B.
# With only 9 f_rest fields the loader reads f_rest_(i + 3*channel).
I_REST = (9, 10, 11, 24, 25, 26, 39, 40, 41)
I_OP = 54
I_SC = (55, 56, 57)
I_ROT = (58, 59, 60, 61)  # w, x, y, z


def normalize(v):
    L = math.sqrt(sum(c * c for c in v)) or 1.0
    return tuple(c / L for c in v)


def cross(a, b):
    return (
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0],
    )


def dot(a, b):
    return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]


def quat_align(frm, to):
    """Unit quaternion (w, x, y, z) rotating frm onto to."""
    f = normalize(frm)
    t = normalize(to)
    d = dot(f, t)
    if d > 0.999999:
        return (1.0, 0.0, 0.0, 0.0)
    if d < -0.999999:
        axis = cross(f, (1.0, 0.0, 0.0) if abs(f[0]) < 0.9 else (0.0, 1.0, 0.0))
        axis = normalize(axis)
        return (0.0, axis[0], axis[1], axis[2])
    c = cross(f, t)
    return normalize((1.0 + d, c[0], c[1], c[2]))


def quat_mul(a, b):
    aw, ax, ay, az = a
    bw, bx, by, bz = b
    return (
        aw * bw - ax * bx - ay * by - az * bz,
        aw * bx + ax * bw + ay * bz - az * by,
        aw * by - ax * bz + ay * bw + az * bx,
        aw * bz + ax * by - ay * bx + az * bw,
    )


def rotate_vec(q, v):
    w, x, y, z = q
    qv = (0.0, v[0], v[1], v[2])
    conj = (w, -x, -y, -z)
    r = quat_mul(quat_mul(q, qv), conj)
    return (r[1], r[2], r[3])


def percentile(vals, p):
    if not vals:
        return 0.0
    s = sorted(vals)
    i = int(round(p * (len(s) - 1)))
    return s[max(0, min(len(s) - 1, i))]


def read_vertices(zf):
    with zf.open(MEMBER) as raw:
        header = b""
        while b"end_header" not in header:
            header += raw.read(4096)
            if len(header) > 1_000_000:
                raise RuntimeError("PLY header never ended")
        end = header.index(b"end_header")
        rest = header[end + len(b"end_header"):]
        if rest.startswith(b"\r\n"):
            rest = rest[2:]
        elif rest.startswith(b"\n"):
            rest = rest[1:]
        rec = FLOATS * 4
        blob = rest
        need = 3_000_000 * rec
        while len(blob) < need:
            chunk = raw.read(8 << 20)
            if not chunk:
                break
            blob += chunk
    count = len(blob) // rec
    print("vertices", count, "bytes", len(blob), flush=True)
    out = []
    for i in range(0, count, STRIDE):
        off = i * rec
        vals = struct.unpack_from("<62f", blob, off)
        if not all(math.isfinite(vals[k]) for k in (0, 1, 2)):
            continue
        out.append(vals)
    return out


def choose_up(pts):
    """Pick the axis whose points pile up at one end. That end is the ground."""
    best = None
    for axis in range(3):
        col = [p[axis] for p in pts]
        lo = percentile(col, 0.05)
        mid = percentile(col, 0.50)
        hi = percentile(col, 0.95)
        span = hi - lo
        if span < 1e-6:
            continue
        # Small score means the median sits against that end.
        score_low = (mid - lo) / span
        score_high = (hi - mid) / span
        for score, sign in ((score_low, 1.0), (score_high, -1.0)):
            # sign +1: low end is ground, axis already points up
            cand = (score, axis, sign, lo, hi, span)
            if best is None or cand[0] < best[0]:
                best = cand
    return best


def main():
    os.makedirs(OUT_DIR, exist_ok=True)
    print("reading", ZIP, flush=True)
    with zipfile.ZipFile(ZIP) as zf:
        pts = read_vertices(zf)
    print("kept", len(pts), flush=True)
    score, axis, sign, lo, hi, span = choose_up(pts)
    print("up axis", axis, "sign", sign, "score", round(score, 3), "span", round(span, 3), flush=True)
    # Raw unit vector that should become +Y. sign +1 means +axis is up.
    raw_up = [0.0, 0.0, 0.0]
    raw_up[axis] = sign
    q = quat_align(tuple(raw_up), (0.0, 1.0, 0.0))
    check = rotate_vec(q, tuple(raw_up))
    print("up check", tuple(round(c, 4) for c in check), flush=True)
    if abs(check[1] - 1.0) > 1e-3:
        raise SystemExit("up axis did not land on +Y")

    # Scale into metres if the capture is not already a plaza-sized scene.
    rotated = []
    for p in pts:
        rp = rotate_vec(q, (p[0], p[1], p[2]))
        rotated.append(rp)
    xs = [r[0] for r in rotated]
    ys = [r[1] for r in rotated]
    zs = [r[2] for r in rotated]
    horiz = max(percentile(xs, 0.95) - percentile(xs, 0.05), percentile(zs, 0.95) - percentile(zs, 0.05))
    print("horizontal span", round(horiz, 3), "vertical", round(percentile(ys, 0.95) - percentile(ys, 0.05), 3), flush=True)
    if horiz < 2.0:
        scale = 40.0 / max(horiz, 1e-3)
    elif horiz > 400.0:
        scale = 80.0 / horiz
    else:
        scale = 1.0
    print("scale", scale, flush=True)

    ground = percentile(ys, 0.04) * scale
    # Grid near-ground points for an open pad. Cell size tracks the site.
    cell = max(1.5, horiz * scale / 18.0)
    buckets = {}
    for x, y, z in rotated:
        X, Y, Z = x * scale, y * scale, z * scale
        if Y - ground > 0.45:
            continue
        key = (int(math.floor(X / cell)), int(math.floor(Z / cell)))
        buckets.setdefault(key, [0, 0.0, 0.0])
        buckets[key][0] += 1
        buckets[key][1] += X
        buckets[key][2] += Z
    tall = {}
    for x, y, z in rotated:
        X, Y, Z = x * scale, y * scale, z * scale
        if Y - ground < 1.4:
            continue
        key = (int(math.floor(X / cell)), int(math.floor(Z / cell)))
        tall[key] = tall.get(key, 0) + 1
    best_key = None
    best_score = -1e9
    for key, (n, sx, sz) in buckets.items():
        if n < 8:
            continue
        overhead = tall.get(key, 0)
        # Prefer a populated, open cell. Penalise the fountain and empty edges.
        score_k = n - overhead * 3.0
        if score_k > best_score:
            best_score = score_k
            best_key = key
    if best_key is None:
        pad_x = pad_z = 0.0
    else:
        n, sx, sz = buckets[best_key]
        pad_x = sx / n
        pad_z = sz / n
    print("pad", round(pad_x, 2), round(pad_z, 2), "cell", round(cell, 2), "ground", round(ground, 3), flush=True)

    out_path = os.path.join(OUT_DIR, "fountain.ply")
    tmp_path = out_path + ".tmp"
    kept = []
    for p, rp in zip(pts, rotated):
        X = rp[0] * scale - pad_x
        Y = rp[1] * scale - ground
        Z = rp[2] * scale - pad_z
        if abs(X) > 90 or abs(Z) > 90 or Y < -3 or Y > 42:
            continue
        kept.append((p, (X, Y, Z)))
    print("kept after crop", len(kept), flush=True)
    header = (
        "ply\n"
        "format binary_little_endian 1.0\n"
        "comment Ogive test-flight site. Thinned from fountain_place.ply\n"
        "comment 3ds-scan (Christian Rochner) https://3ds-scan.de CC BY 4.0\n"
        "element vertex %d\n"
        "property float x\nproperty float y\nproperty float z\n"
        "property float nx\nproperty float ny\nproperty float nz\n"
        "property float f_dc_0\nproperty float f_dc_1\nproperty float f_dc_2\n"
    ) % len(kept)
    for i in range(9):
        header += "property float f_rest_%d\n" % i
    header += (
        "property float opacity\n"
        "property float scale_0\nproperty float scale_1\nproperty float scale_2\n"
        "property float rot_0\nproperty float rot_1\nproperty float rot_2\nproperty float rot_3\n"
        "end_header\n"
    )
    def thicken(log_s):
        # Floor the flat axis so a grazing view does not turn the plaza into needles.
        axes = [min(0.45, max(0.014, math.exp(v))) for v in log_s]
        return [math.log(v) for v in axes]

    with open(tmp_path, "wb") as out:
        out.write(header.encode("ascii"))
        for p, (X, Y, Z) in kept:
            qw, qx, qy, qz = quat_mul(q, (p[I_ROT[0]], p[I_ROT[1]], p[I_ROT[2]], p[I_ROT[3]]))
            qw, qx, qy, qz = normalize((qw, qx, qy, qz))
            sc = thicken((p[I_SC[0]], p[I_SC[1]], p[I_SC[2]]))
            vals = [X, Y, Z, 0.0, 1.0, 0.0]
            vals += [p[i] for i in I_DC]
            vals += [p[i] for i in I_REST]
            vals += [p[I_OP], sc[0], sc[1], sc[2], qw, qx, qy, qz]
            out.write(struct.pack("<26f", *vals))
    os.replace(tmp_path, out_path)
    meta = {
        "name": "Fountain place, France",
        "credit": "3ds-scan (Christian Rochner), CC BY 4.0",
        "source": "https://developer.download.nvidia.com/ProGraphics/nvpro-samples/fountain_place.zip",
        "file": "examples/site/fountain.ply",
        "splats": len(kept),
        "scale": scale,
        "upAxis": axis,
        "upSign": sign,
        "horizontalSpan": horiz * scale,
    }
    with open(os.path.join(OUT_DIR, "site.json"), "w") as f:
        json.dump(meta, f, indent=2)
        f.write("\n")
    print("wrote", out_path, os.path.getsize(out_path), flush=True)


if __name__ == "__main__":
    main()
