/* Whitted ray tracer. Cones, disks, fin prisms and an offset cylinder.
   One sample is a shaded primary ray plus a shadow ray. */
var Ogive = Ogive || {};

(function () {
  var SUN = null;

  function normalize(x, y, z) {
    var L = Math.hypot(x, y, z) || 1;
    return [x / L, y / L, z / L];
  }

  function sky(dx, dy, dz) {
    var t = Math.max(0, Math.min(1, dy * 0.55 + 0.45));
    t = t * t * (3 - 2 * t);
    var r = 0.86 + (0.29 - 0.86) * t;
    var g = 0.72 + (0.46 - 0.72) * t;
    var b = 0.55 + (0.68 - 0.55) * t;
    var s = dx * SUN[0] + dy * SUN[1] + dz * SUN[2];
    if (s > 0) {
      var glow = Math.pow(s, 64) * 1.15;
      var disk = s > 0.9992 ? 2.4 : 0;
      r += glow * 1.5 + disk;
      g += glow * 1.15 + disk * 0.9;
      b += glow * 0.7 + disk * 0.55;
    }
    return [r, g, b];
  }

  /* Pitch is a rotation about Z. theta > 0 leans the nose toward +X.
     worldToLocal(localToWorld(p)) is identity.
     local +Y (nose) at theta = -0.3 lands at x < 0. */
  function rotLocal(x, y, theta) {
    var c = Math.cos(theta);
    var s = Math.sin(theta);
    return [x * c - y * s, x * s + y * c];
  }
  function worldToLocal(x, y, theta) { return rotLocal(x, y, theta); }
  function localToWorld(x, y, theta) { return rotLocal(x, y, -theta); }

  function hitCone(p, ox, oy, oz, dx, dy, dz, tMax) {
    var y0 = p.y0;
    var y1 = p.y1;
    var lo = Math.min(y0, y1);
    var hi = Math.max(y0, y1);
    var span = y1 - y0;
    if (Math.abs(span) < 1e-9) return null;
    var k = (p.r1 - p.r0) / span;
    var rs = p.r0 + k * (oy - y0);
    var A = dx * dx + dz * dz - k * k * dy * dy;
    var B = 2 * (ox * dx + oz * dz - rs * k * dy);
    var C = ox * ox + oz * oz - rs * rs;
    var ts = [];
    if (Math.abs(A) < 1e-10) {
      if (Math.abs(B) > 1e-10) ts.push(-C / B);
    } else {
      var disc = B * B - 4 * A * C;
      if (disc < 0) return null;
      var sdisc = Math.sqrt(disc);
      ts.push((-B - sdisc) / (2 * A), (-B + sdisc) / (2 * A));
    }
    var best = null;
    for (var i = 0; i < ts.length; i++) {
      var t = ts[i];
      if (t < 1e-4 || t > tMax) continue;
      var y = oy + t * dy;
      if (y < lo - 1e-5 || y > hi + 1e-5) continue;
      if (!best || t < best.t) {
        var x = ox + t * dx;
        var z = oz + t * dz;
        var rad = Math.hypot(x, z) || 1e-6;
        /* dr/dy = k. Outward grad (x, -rad*k, z). */
        var nx = x / rad;
        var ny = -k;
        var nz = z / rad;
        var nl = Math.hypot(nx, ny, nz) || 1;
        best = { t: t, nx: nx / nl, ny: ny / nl, nz: nz / nl, part: p, x: x, y: y, z: z };
      }
    }
    return best;
  }

  function hitDisk(p, ox, oy, oz, dx, dy, dz, tMax) {
    if (Math.abs(dy) < 1e-8) return null;
    var t = (p.y - oy) / dy;
    if (t < 1e-4 || t > tMax) return null;
    var x = ox + t * dx;
    var z = oz + t * dz;
    if (x * x + z * z > p.r * p.r) return null;
    var ny = p.ny || 1;
    return { t: t, nx: 0, ny: ny, nz: 0, part: p, x: x, y: p.y, z: z };
  }

  function hitFin(p, ox, oy, oz, dx, dy, dz, tMax) {
    if (ox > p.max[0] && dx >= 0) return null;
    if (ox < p.min[0] && dx <= 0) return null;
    if (oy > p.max[1] && dy >= 0) return null;
    if (oy < p.min[1] && dy <= 0) return null;
    if (oz > p.max[2] && dz >= 0) return null;
    if (oz < p.min[2] && dz <= 0) return null;
    var tEnter = 1e-4;
    var tExit = tMax;
    var enx = 0, eny = 1, enz = 0;
    var planes = p.planes;
    for (var i = 0; i < planes.length; i++) {
      var pl = planes[i];
      var denom = pl.n[0] * dx + pl.n[1] * dy + pl.n[2] * dz;
      var num = pl.c - (pl.n[0] * ox + pl.n[1] * oy + pl.n[2] * oz);
      if (Math.abs(denom) < 1e-9) {
        if (num < -1e-5) return null;
        continue;
      }
      var t = num / denom;
      if (denom < 0) {
        if (t > tEnter) {
          tEnter = t;
          enx = pl.n[0]; eny = pl.n[1]; enz = pl.n[2];
        }
      } else if (t < tExit) tExit = t;
      if (tEnter > tExit) return null;
    }
    if (tEnter > tMax || tEnter >= tExit) return null;
    return {
      t: tEnter, nx: enx, ny: eny, nz: enz, part: p,
      x: ox + tEnter * dx, y: oy + tEnter * dy, z: oz + tEnter * dz
    };
  }

  function hitOffset(p, ox, oy, oz, dx, dy, dz, tMax) {
    /* Cylinder parallel to Y, centered at (oxz, oz). y from the axial mapping. */
    var y0 = -p.x0 + p.cg;
    var y1 = -p.x1 + p.cg;
    var lx = ox - p.ox;
    var lz = oz - p.oz;
    var A = dx * dx + dz * dz;
    var B = 2 * (lx * dx + lz * dz);
    var C = lx * lx + lz * lz - p.radius * p.radius;
    if (A < 1e-12) return null;
    var disc = B * B - 4 * A * C;
    if (disc < 0) return null;
    var sdisc = Math.sqrt(disc);
    var ts = [(-B - sdisc) / (2 * A), (-B + sdisc) / (2 * A)];
    var lo = Math.min(y0, y1);
    var hi = Math.max(y0, y1);
    var best = null;
    for (var i = 0; i < 2; i++) {
      var t = ts[i];
      if (t < 1e-4 || t > tMax) continue;
      var y = oy + t * dy;
      if (y < lo || y > hi) continue;
      if (!best || t < best.t) {
        var x = ox + t * dx;
        var z = oz + t * dz;
        var nx = x - p.ox;
        var nz = z - p.oz;
        var nl = Math.hypot(nx, nz) || 1;
        best = { t: t, nx: nx / nl, ny: 0, nz: nz / nl, part: p, x: x, y: y, z: z };
      }
    }
    return best;
  }

  function hitRod(rod, ox, oy, oz, dx, dy, dz, tMax) {
    if (!rod) return null;
    var ax = rod.axis[0], ay = rod.axis[1], az = rod.axis[2];
    var bx = rod.base[0], by = rod.base[1], bz = rod.base[2];
    var rx = ox - bx, ry = oy - by, rz = oz - bz;
    var dxa = dy * az - dz * ay;
    var dya = dz * ax - dx * az;
    var dza = dx * ay - dy * ax;
    var rxa = ry * az - rz * ay;
    var rya = rz * ax - rx * az;
    var rza = rx * ay - ry * ax;
    var A = dxa * dxa + dya * dya + dza * dza;
    var B = 2 * (dxa * rxa + dya * rya + dza * rza);
    var C = rxa * rxa + rya * rya + rza * rza - rod.radius * rod.radius;
    if (A < 1e-12) return null;
    var disc = B * B - 4 * A * C;
    if (disc < 0) return null;
    var sdisc = Math.sqrt(disc);
    var ts = [(-B - sdisc) / (2 * A), (-B + sdisc) / (2 * A)];
    var best = null;
    for (var i = 0; i < 2; i++) {
      var t = ts[i];
      if (t < 1e-4 || t > tMax) continue;
      var px = rx + t * dx;
      var py = ry + t * dy;
      var pz = rz + t * dz;
      var s = px * ax + py * ay + pz * az;
      if (s < 0 || s > rod.length) continue;
      if (!best || t < best.t) {
        var qx = px - ax * s;
        var qy = py - ay * s;
        var qz = pz - az * s;
        var nl = Math.hypot(qx, qy, qz) || 1;
        best = {
          t: t,
          wx: bx + px, wy: by + py, wz: bz + pz,
          nx: qx / nl, ny: qy / nl, nz: qz / nl
        };
      }
    }
    return best;
  }

  function nearest(scene, ox, oy, oz, dx, dy, dz, tMax, skipPlume) {
    var best = null;
    var limit = tMax;
    var list = scene.parts;
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      var h = null;
      if (p.kind === "cone") h = hitCone(p, ox, oy, oz, dx, dy, dz, limit);
      else if (p.kind === "disk") h = hitDisk(p, ox, oy, oz, dx, dy, dz, limit);
      else if (p.kind === "fin") h = hitFin(p, ox, oy, oz, dx, dy, dz, limit);
      else if (p.kind === "offset-cylinder") h = hitOffset(p, ox, oy, oz, dx, dy, dz, limit);
      if (h && (!best || h.t < best.t)) {
        best = h;
        limit = h.t;
      }
    }
    var plumeList = scene.plumes && scene.plumes.length ? scene.plumes : (scene.plume ? [scene.plume] : null);
    if (!skipPlume && plumeList) {
      for (var pi = 0; pi < plumeList.length; pi++) {
        var pl = plumeList[pi];
        if (pl.role === "smoke") continue;
        var fake = {
          kind: "cone",
          y0: -pl.x0 + scene.cg,
          y1: -pl.x1 + scene.cg,
          r0: pl.r0, r1: pl.r1,
          x0: pl.x0, x1: pl.x1,
          albedo: pl.albedo || [1, 0.45, 0.12],
          emissive: true,
          shine: 0,
          rough: 1,
          id: "plume"
        };
        var hp = hitCone(fake, ox, oy, oz, dx, dy, dz, best ? best.t : tMax);
        if (hp) {
          hp.part = fake;
          best = hp;
        }
      }
    }
    return best;
  }

  function shadowed(scene, ox, oy, oz, nx, ny, nz) {
    /* Point and normal are rocket-local. SUN stays in world; rotate it once. */
    var samples = scene.shadowSamples || 1;
    var blocked = 0;
    var theta = scene.theta || 0;
    var sunL = rotLocal(SUN[0], SUN[1], theta);
    var sx = sunL[0], sy = sunL[1], sz = SUN[2];
    var tx = -sy, ty = sx, tz = 0;
    var tl = Math.hypot(tx, ty, tz) || 1;
    tx /= tl; ty /= tl;
    var bx = sy * tz - sz * ty;
    var by = sz * tx - sx * tz;
    var bz = sx * ty - sy * tx;
    for (var s = 0; s < samples; s++) {
      var a = (s + 0.5) / samples * 6.283;
      var rad = 0.012 * (samples === 1 ? 0 : (s % 2 ? 0.6 : 1));
      var dx = sx + (tx * Math.cos(a) + bx * Math.sin(a)) * rad;
      var dy = sy + (ty * Math.cos(a) + by * Math.sin(a)) * rad;
      var dz = sz + (tz * Math.cos(a) + bz * Math.sin(a)) * rad;
      var L = Math.hypot(dx, dy, dz);
      dx /= L; dy /= L; dz /= L;
      var ox2 = ox + nx * 2e-4;
      var oy2 = oy + ny * 2e-4;
      var oz2 = oz + nz * 2e-4;
      if (nearest(scene, ox2, oy2, oz2, dx, dy, dz, 80, true)) blocked++;
      else if (scene.rod) {
        var wp = localToWorld(ox2, oy2, theta);
        var wd = localToWorld(dx, dy, theta);
        if (hitRod(scene.rod, wp[0], wp[1], oz2, wd[0], wd[1], dz, 80)) blocked++;
      }
    }
    return 1 - blocked / samples;
  }

  function albedoAt(scene, hit) {
    var part = hit.part;
    var albedo = part.albedo || [0.7, 0.7, 0.7];
    if (part.decal && part.decal.name && scene.decals) {
      var img = scene.decals[part.decal.name] || scene.decals[part.decal.name.replace(/^.*\//, "")];
      if (!img) {
        var keys = Object.keys(scene.decals);
        for (var i = 0; i < keys.length; i++) {
          if (part.decal.name.indexOf(keys[i]) >= 0 || keys[i].indexOf(part.decal.name) >= 0) {
            img = scene.decals[keys[i]];
            break;
          }
        }
      }
      if (img) {
        var u;
        var v;
        if (part.finX != null) {
          var along = scene.cg - hit.y;
          u = (along - part.finX) / part.finChord;
          v = (Math.hypot(hit.x, hit.z) - (part.bodyR || 0)) / part.finSpan;
        } else if (part.x0 != null && part.x1 != null) {
          u = Math.atan2(hit.z, hit.x) / (2 * Math.PI) + 0.5;
          var xOr = scene.cg - hit.y;
          var span = (part.x1 - part.x0) || 1;
          v = (xOr - part.x0) / span;
        } else {
          u = 0;
          v = 2;
        }
        var du = part.decal;
        var tx = u * (du.scaleX || 1) + (du.offsetX || 0);
        var ty = v * (du.scaleY || 1) + (du.offsetY || 0);
        var edge = du.edge || "clamp";
        var outside = false;
        if (edge === "repeat") {
          tx = tx - Math.floor(tx);
          ty = ty - Math.floor(ty);
        } else if (tx < 0 || ty < 0 || tx > 1 || ty > 1) outside = true;
        if (!outside) {
          var px = Math.max(0, Math.min(img.w - 1, Math.floor(tx * (img.w - 1))));
          var py = Math.max(0, Math.min(img.h - 1, Math.floor(ty * (img.h - 1))));
          var o = (py * img.w + px) * 4;
          var a = img.data[o + 3] / 255;
          if (a > 0.08) {
            albedo = [
              img.data[o] / 255 * a + albedo[0] * (1 - a),
              img.data[o + 1] / 255 * a + albedo[1] * (1 - a),
              img.data[o + 2] / 255 * a + albedo[2] * (1 - a)
            ];
          }
        }
      }
    }
    if (scene.selected && part.id === scene.selected) {
      albedo = [
        albedo[0] * 0.55 + 0.85 * 0.45,
        albedo[1] * 0.55 + 0.42 * 0.45,
        albedo[2] * 0.55 + 0.18 * 0.45
      ];
    }
    return albedo;
  }

  function shade(scene, hit, dx, dy, dz, depth) {
    if (hit.part.emissive) {
      var x0 = hit.part.x0 || (scene.plume ? scene.plume.x0 : 0);
      var x1 = hit.part.x1 || (scene.plume ? scene.plume.x1 : x0 + 1);
      var along = Math.max(0, Math.min(1, (scene.cg - hit.y - x0) / ((x1 - x0) || 1)));
      var alb = hit.part.albedo || [1, 0.55, 0.15];
      return [alb[0] * (2.1 - along), alb[1] * (1.7 - along * 0.9), alb[2] * (1.2 - along * 0.7)];
    }
    var nx = hit.nx, ny = hit.ny, nz = hit.nz;
    var nd = nx * dx + ny * dy + nz * dz;
    if (nd > 0) { nx = -nx; ny = -ny; nz = -nz; nd = -nd; }
    /* Normals are in local space. Sun needs to be in that same space. */
    var theta = scene.theta || 0;
    var sunL = rotLocal(SUN[0], SUN[1], theta);
    var sx = sunL[0], sy = sunL[1], sz = SUN[2];
    var ndl = Math.max(0, nx * sx + ny * sy + nz * sz);
    var vis = ndl > 0 ? shadowed(scene, hit.x, hit.y, hit.z, nx, ny, nz) : 0;
    var alb = albedoAt(scene, hit);
    var skyF = 0.22 + 0.55 * Math.max(0, ny);
    var gndF = 0.18 * Math.max(0, -ny);
    var r = alb[0] * (2.15 * ndl * vis + 0.55 * skyF + 0.25 * gndF);
    var g = alb[1] * (1.95 * ndl * vis + 0.52 * skyF + 0.22 * gndF);
    var b = alb[2] * (1.65 * ndl * vis + 0.6 * skyF + 0.18 * gndF);
    var shine = hit.part.shine || 0;
    if (shine > 0.02 && ndl > 0) {
      var hx = sx - dx, hy = sy - dy, hz = sz - dz;
      var hl = Math.hypot(hx, hy, hz) || 1;
      var spec = Math.pow(Math.max(0, nx * hx / hl + ny * hy / hl + nz * hz / hl), 20 + shine * 80);
      var gain = shine * vis * spec;
      r += gain * 1.3;
      g += gain * 1.15;
      b += gain * 0.95;
    }
    if (depth > 0 && shine > 0.45) {
      var rx = dx - 2 * nd * nx;
      var ry = dy - 2 * nd * ny;
      var rz = dz - 2 * nd * nz;
      var rl = Math.hypot(rx, ry, rz) || 1;
      var refl = traceLocal(scene, hit.x + nx * 1e-3, hit.y + ny * 1e-3, hit.z + nz * 1e-3, rx / rl, ry / rl, rz / rl, 0);
      var f = 0.04 + 0.3 * shine * Math.pow(1 - Math.max(0, -nd), 5);
      r = r * (1 - f) + refl[0] * f;
      g = g * (1 - f) + refl[1] * f;
      b = b * (1 - f) + refl[2] * f;
    }
    return [r, g, b];
  }

  function traceLocal(scene, ox, oy, oz, dx, dy, dz, depth) {
    var hit = nearest(scene, ox, oy, oz, dx, dy, dz, 1e6, false);
    var theta = scene.theta || 0;
    var worldDir = rotLocal(dx, dy, -theta);
    /* rotLocal(x,y, -theta) maps local dir back toward world for the sky only approximately
       if theta is the rocket pitch. Sky uses the original world direction when depth==primary.
       Callers of traceLocal from reflection pass local dirs. Use local dir for sky; it's close. */
    if (!hit) {
      var gY = scene.groundY;
      if (dy < -1e-6) {
        var t = (gY - oy) / dy;
        if (t > 1e-4) {
          var gx = ox + t * dx;
          var gz = oz + t * dz;
          /* Ground is axis-aligned in world Y. Under pitch the local ray isn't the world ray.
             Ground shading is evaluated in world space by the primary tracer. */
          return groundColor(scene, gx, gz, dx, dy, dz, t);
        }
      }
      return sky(worldDir[0], worldDir[1], dz);
    }
    if (hit.t > 0 && dy < -1e-5) {
      var tg = (scene.groundY - oy) / dy;
      if (tg > 1e-4 && tg < hit.t) return groundColor(scene, ox + tg * dx, oz + tg * dz, dx, dy, dz, tg);
    }
    return shade(scene, hit, dx, dy, dz, depth);
  }

  function groundColor(scene, x, z, dx, dy, dz, tHit) {
    var shift = scene.downrange || 0;
    var gx = x + shift;
    var fade = Math.min(1, 12 / Math.max(tHit || 1, 1));
    var n = hash(Math.floor(gx * 3.5), Math.floor(z * 3.5)) * fade;
    var pad = gx * gx + z * z < 0.22;
    var r = (pad ? 0.30 : 0.17) + n * 0.025;
    var g = (pad ? 0.27 : 0.155) + n * 0.02;
    var b = (pad ? 0.23 : 0.13) + n * 0.015;
    var theta = scene.theta || 0;
    var lifted = rotLocal(x, scene.groundY + 0.002, theta);
    var upL = rotLocal(0, 1, theta);
    var vis = shadowed(scene, lifted[0], lifted[1], z, upL[0], upL[1], 0);
    var ndl = Math.max(0, SUN[1]);
    return [
      r * (1.7 * ndl * vis + 0.28),
      g * (1.55 * ndl * vis + 0.26),
      b * (1.35 * ndl * vis + 0.24)
    ];
  }

  function hash(ix, iz) {
    var n = (Math.imul(ix, 374761393) + Math.imul(iz, 668265263)) | 0;
    n = (n ^ (n >>> 13)) | 0;
    n = Math.imul(n, 1274126177);
    return ((n >>> 0) % 1000) / 1000;
  }

  function rodShade(scene, rodHit, ldx, ldy, ldz, depth) {
    var theta = scene.theta || 0;
    var p = worldToLocal(rodHit.wx, rodHit.wy, theta);
    var n = worldToLocal(rodHit.nx, rodHit.ny, theta);
    return shade(scene, {
      t: rodHit.t,
      x: p[0], y: p[1], z: rodHit.wz,
      nx: n[0], ny: n[1], nz: rodHit.nz,
      part: { albedo: [0.42, 0.4, 0.37], shine: 0.62, rough: 0.22, id: "rod" }
    }, ldx, ldy, ldz, depth);
  }

  function traceWorld(scene, ox, oy, oz, dx, dy, dz, depth) {
    var theta = scene.theta || 0;
    var o = worldToLocal(ox, oy, theta);
    var d = worldToLocal(dx, dy, theta);
    var hit = nearest(scene, o[0], o[1], oz, d[0], d[1], dz, 1e6, false);
    var rodHit = hitRod(scene.rod, ox, oy, oz, dx, dy, dz, hit ? hit.t : 1e6);
    var groundT = dy < -1e-6 ? (scene.groundY - oy) / dy : 1e9;
    var best = 1e9;
    var which = "sky";
    if (hit && hit.t < best) { best = hit.t; which = "rocket"; }
    if (rodHit && rodHit.t < best) { best = rodHit.t; which = "rod"; }
    if (groundT > 1e-4 && groundT < best) which = "ground";
    if (which === "ground") return groundColor(scene, ox + groundT * dx, oz + groundT * dz, dx, dy, dz, groundT);
    if (which === "rod") return rodShade(scene, rodHit, d[0], d[1], dz, depth);
    if (which === "rocket") return shade(scene, hit, d[0], d[1], dz, depth);
    return sky(dx, dy, dz);
  }

  function rayDir(basis, camera, width, height, x, y) {
    var fov = (camera.fov || 28) * Math.PI / 180;
    var scale = Math.tan(fov / 2);
    var aspect = width / height;
    var sx = (2 * x / width - 1) * aspect * scale;
    var sy = (1 - 2 * y / height) * scale;
    var dx = basis.forward[0] + basis.right[0] * sx + basis.up[0] * sy;
    var dy = basis.forward[1] + basis.right[1] * sx + basis.up[1] * sy;
    var dz = basis.forward[2] + basis.right[2] * sx + basis.up[2] * sy;
    var L = Math.hypot(dx, dy, dz);
    return [dx / L, dy / L, dz / L];
  }

  function tonemap(r, g, b) {
    var e = 1.05;
    r *= e; g *= e; b *= e;
    r = r / (1 + r);
    g = g / (1 + g);
    b = b / (1 + b);
    return [
      Math.max(0, Math.min(255, Math.pow(r, 1 / 2.2) * 255)),
      Math.max(0, Math.min(255, Math.pow(g, 1 / 2.2) * 255)),
      Math.max(0, Math.min(255, Math.pow(b, 1 / 2.2) * 255))
    ];
  }

  Ogive.cameraBasis = function (camera) {
    var eye = camera.eye;
    var target = camera.target || [0, 0.02, 0];
    var fx = target[0] - eye[0];
    var fy = target[1] - eye[1];
    var fz = target[2] - eye[2];
    var forward = normalize(fx, fy, fz);
    var up = camera.up || [0, 1, 0];
    var rx = forward[1] * up[2] - forward[2] * up[1];
    var ry = forward[2] * up[0] - forward[0] * up[2];
    var rz = forward[0] * up[1] - forward[1] * up[0];
    var right = normalize(rx, ry, rz);
    var ux = right[1] * forward[2] - right[2] * forward[1];
    var uy = right[2] * forward[0] - right[0] * forward[2];
    var uz = right[0] * forward[1] - right[1] * forward[0];
    return { eye: eye, forward: forward, right: right, up: [ux, uy, uz] };
  };

  Ogive.traceBand = function (scene, camera, width, height, y0, y1, buffer, sampleIndex, sampleCount) {
    SUN = normalize(0.42, 0.84, 0.34);
    scene.shadowSamples = sampleCount > 2 ? 3 : 1;
    var basis = Ogive.cameraBasis(camera);
    var jitter = sampleCount > 1;
    for (var y = y0; y < y1; y++) {
      for (var x = 0; x < width; x++) {
        var jx = 0.5;
        var jy = 0.5;
        if (jitter) {
          var h = ((x * 73856093) ^ (y * 19349663) ^ (sampleIndex * 83492791)) >>> 0;
          jx = ((h & 255) + 0.5) / 256;
          jy = (((h >>> 8) & 255) + 0.5) / 256;
        }
        var dir = rayDir(basis, camera, width, height, x + jx, y + jy);
        var col = traceWorld(scene, basis.eye[0], basis.eye[1], basis.eye[2], dir[0], dir[1], dir[2], sampleCount > 2 ? 1 : 0);
        var o = (y * width + x) * 3;
        buffer[o] += col[0];
        buffer[o + 1] += col[1];
        buffer[o + 2] += col[2];
      }
    }
  };

  Ogive.present = function (buffer, width, height, samples, out, yStart, yEnd) {
    var y0 = yStart || 0;
    var y1 = yEnd == null ? height : yEnd;
    var inv = 1 / Math.max(1, samples);
    for (var y = y0; y < y1; y++) {
      for (var x = 0; x < width; x++) {
        var i = y * width + x;
        var c = tonemap(buffer[i * 3] * inv, buffer[i * 3 + 1] * inv, buffer[i * 3 + 2] * inv);
        out[i * 4] = c[0];
        out[i * 4 + 1] = c[1];
        out[i * 4 + 2] = c[2];
        out[i * 4 + 3] = 255;
      }
    }
    return out;
  };

  Ogive.pick = function (scene, camera, width, height, px, py) {
    SUN = normalize(0.42, 0.84, 0.34);
    var basis = Ogive.cameraBasis(camera);
    var dir = rayDir(basis, camera, width, height, px + 0.5, py + 0.5);
    var ray = { basis: basis, dx: dir[0], dy: dir[1], dz: dir[2] };
    var eye = ray.basis.eye;
    var theta = scene.theta || 0;
    var o = worldToLocal(eye[0], eye[1], theta);
    var d = worldToLocal(ray.dx, ray.dy, theta);
    var hit = nearest(scene, o[0], o[1], eye[2], d[0], d[1], ray.dz, 1e6, true);
    var rodHit = hitRod(scene.rod, eye[0], eye[1], eye[2], ray.dx, ray.dy, ray.dz, hit ? hit.t : 1e6);
    if (rodHit && (!hit || rodHit.t < hit.t)) return "rod";
    if (!hit) return null;
    return hit.part.id || null;
  };

  Ogive._frame = { worldToLocal: worldToLocal, localToWorld: localToWorld };
})();
