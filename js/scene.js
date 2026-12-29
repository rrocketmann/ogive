/* Analytic primitives in a centered rocket frame: CG at the origin, nose up. */
var Ogive = Ogive || {};

(function () {
  function clamp01(v) { return Math.max(0, Math.min(1, v)); }

  function defaultColor(part) {
    if (part.appearance && part.appearance.color) return part.appearance.color.slice();
    if (part.kind === "nosecone") return [0.22, 0.22, 0.22];
    if (part.kind === "transition") return [0.72, 0.7, 0.66];
    if (part.kind.indexOf("fin") >= 0) return [0.86, 0.84, 0.8];
    if (part.kind === "launchlug") return [0.62, 0.58, 0.5];
    if (part.kind === "innertube") return [0.12, 0.12, 0.12];
    return [0.83, 0.78, 0.7];
  }

  function materialOf(part) {
    var shine = part.appearance && part.appearance.shine != null ? part.appearance.shine : 0.25;
    return {
      albedo: defaultColor(part),
      rough: part.rough == null ? 0.4 : part.rough,
      shine: shine,
      id: part.id || part.name,
      decal: part.appearance && part.appearance.decal ? part.appearance.decal : null
    };
  }

  function cross(a, b) {
    return [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
  }
  function sub(a, b) { return [a[0] - b[0], a[1] - b[1], a[2] - b[2]]; }
  function add(a, b) { return [a[0] + b[0], a[1] + b[1], a[2] + b[2]]; }
  function mul(a, s) { return [a[0] * s, a[1] * s, a[2] * s]; }
  function dot(a, b) { return a[0] * b[0] + a[1] * b[1] + a[2] * b[2]; }
  function norm(a) {
    var L = Math.hypot(a[0], a[1], a[2]) || 1;
    return [a[0] / L, a[1] / L, a[2] / L];
  }

  function outwardPlane(p, q, r, interior) {
    var n = norm(cross(sub(q, p), sub(r, p)));
    if (dot(n, sub(interior, p)) > 0) n = mul(n, -1);
    return { n: n, c: dot(n, p) };
  }

  function convexPlanes(verts) {
    /* Unused general hull. Fins use an explicit prism. */
    return verts;
  }

  function boundsOf(parts) {
    var min = [Infinity, Infinity, Infinity];
    var max = [-Infinity, -Infinity, -Infinity];
    function grow(x, y, z) {
      if (x < min[0]) min[0] = x;
      if (y < min[1]) min[1] = y;
      if (z < min[2]) min[2] = z;
      if (x > max[0]) max[0] = x;
      if (y > max[1]) max[1] = y;
      if (z > max[2]) max[2] = z;
    }
    parts.forEach(function (p) {
      if (p.canopy) return;
      if (p.kind === "cone") {
        grow(-p.r0, p.y0, -p.r0); grow(p.r0, p.y0, p.r0);
        grow(-p.r1, p.y1, -p.r1); grow(p.r1, p.y1, p.r1);
      } else if (p.kind === "disk") {
        grow(-p.r, p.y, -p.r); grow(p.r, p.y, p.r);
      } else if (p.kind === "fin") {
        grow(p.min[0], p.min[1], p.min[2]);
        grow(p.max[0], p.max[1], p.max[2]);
      } else if (p.kind === "offset-cylinder") {
        var yA = -p.x0 + p.cg;
        var yB = -p.x1 + p.cg;
        grow(p.ox - p.radius, yA, p.oz - p.radius);
        grow(p.ox + p.radius, yB, p.oz + p.radius);
      }
    });
    if (!isFinite(min[1])) {
      min = [-0.02, -0.2, -0.02];
      max = [0.02, 0.2, 0.02];
    }
    return { min: min, max: max };
  }

  /* World Y of an axis-aligned local box after the rocket pitches by theta.
     localToWorld is y_w = -x sin(theta) + y cos(theta). The extreme is a corner. */
  function extrema(box, theta) {
    var c = Math.cos(theta);
    var s = Math.sin(theta);
    var minY = Infinity;
    var maxY = -Infinity;
    var xs = [box.min[0], box.max[0]];
    var ys = [box.min[1], box.max[1]];
    for (var i = 0; i < 2; i++) {
      for (var j = 0; j < 2; j++) {
        var yw = -xs[i] * s + ys[j] * c;
        if (yw < minY) minY = yw;
        if (yw > maxY) maxY = yw;
      }
    }
    var radius = Math.max(box.max[0], -box.min[0], box.max[2], -box.min[2]);
    return { min: minY, max: maxY, radius: radius };
  }

  Ogive.buildScene = function (rocket, view) {
    view = view || {};
    var analysis = rocket.analysis;
    var cg = analysis.wetCg;
    var altitude = view.altitude || 0;
    var parts = [];

    function yOf(xOr) { return -xOr + cg; }

    function pushCone(x0, x1, r0, r1, mat, uv) {
      if (r0 < 1e-5 && r1 < 1e-5) return;
      parts.push({
        kind: "cone",
        y0: yOf(x0), y1: yOf(x1),
        r0: r0, r1: r1,
        x0: x0, x1: x1,
        albedo: mat.albedo, rough: mat.rough, shine: mat.shine,
        id: mat.id, decal: mat.decal, uv: uv || "body"
      });
    }

    function addRevolution(part, segs) {
      var mat = materialOf(part);
      var L = part.length || 0;
      if (L <= 0) return;
      var shape = part.shape || "conical";
      var n = (shape === "conical" || shape === "cone") ? 1 : (segs || 64);
      for (var i = 0; i < n; i++) {
        var a = L * i / n;
        var b = L * (i + 1) / n;
        var rA = Ogive.profileRadius(part, a);
        var rB = Ogive.profileRadius(part, b);
        pushCone((part.x || 0) + a, (part.x || 0) + b, rA, rB, mat, "body");
      }
    }

    function addCylinder(x0, x1, radius, mat) {
      pushCone(x0, x1, radius, radius, mat, "body");
    }

    function prism(plan, radial, tangent, yAt, radAt, thickness, mat, meta) {
      if (plan.length < 3) return;
      var plus = [];
      var minus = [];
      var half = thickness / 2;
      for (var i = 0; i < plan.length; i++) {
        var p = plan[i];
        var y = yAt(p);
        var rad = radAt(p);
        var c = [radial[0] * rad, y, radial[2] * rad];
        plus.push(add(c, mul(tangent, half)));
        minus.push(add(c, mul(tangent, -half)));
      }
      var all = plus.concat(minus);
      var interior = [0, 0, 0];
      all.forEach(function (v) {
        interior[0] += v[0]; interior[1] += v[1]; interior[2] += v[2];
      });
      interior = mul(interior, 1 / all.length);
      var planes = [];
      planes.push(outwardPlane(plus[0], plus[1], plus[2], interior));
      planes.push(outwardPlane(minus[0], minus[2], minus[1], interior));
      for (var e = 0; e < plan.length; e++) {
        var j = (e + 1) % plan.length;
        planes.push(outwardPlane(plus[e], minus[e], plus[j], interior));
      }
      var min = [Infinity, Infinity, Infinity];
      var max = [-Infinity, -Infinity, -Infinity];
      all.forEach(function (v) {
        for (var k = 0; k < 3; k++) {
          if (v[k] < min[k]) min[k] = v[k];
          if (v[k] > max[k]) max[k] = v[k];
        }
      });
      var positions = [];
      function tri(a, b, c) {
        positions.push(a[0], a[1], a[2], b[0], b[1], b[2], c[0], c[1], c[2]);
      }
      for (var fi = 1; fi < plus.length - 1; fi++) tri(plus[0], plus[fi], plus[fi + 1]);
      for (var gi = 1; gi < minus.length - 1; gi++) tri(minus[0], minus[gi + 1], minus[gi]);
      for (var si = 0; si < plus.length; si++) {
        var sj = (si + 1) % plus.length;
        tri(plus[si], minus[si], plus[sj]);
        tri(plus[sj], minus[si], minus[sj]);
      }
      var fin = {
        kind: "fin",
        planes: planes,
        min: min, max: max,
        mesh: positions,
        albedo: mat.albedo, rough: mat.rough, shine: mat.shine, id: mat.id,
        decal: mat.decal,
        radial: radial, tangent: tangent
      };
      if (meta) {
        fin.finX = meta.finX;
        fin.finChord = meta.finChord;
        fin.finSpan = meta.finSpan;
        fin.bodyR = meta.bodyR;
      }
      parts.push(fin);
    }

    function addFins(part, bodyRadius) {
      var mat = materialOf(part);
      var count = part.count || 3;
      var base = part.angle * Math.PI / 180;
      var plan = part.points || [];
      if (plan.length < 3) return;
      var convex = true;
      for (var i = 0; i < plan.length; i++) {
        var a = plan[i], b = plan[(i + 1) % plan.length], c = plan[(i + 2) % plan.length];
        var cr = (b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x);
        if (cr < -1e-8) convex = false;
      }
      var polys = convex ? [plan] : [];
      if (!convex) {
        for (var t = 1; t < plan.length - 1; t++) polys.push([plan[0], plan[t], plan[t + 1]]);
      }
      var minX = Infinity, maxX = -Infinity, maxY = 0;
      plan.forEach(function (p) {
        if (p.x < minX) minX = p.x;
        if (p.x > maxX) maxX = p.x;
        if (p.y > maxY) maxY = p.y;
      });
      var meta = {
        finX: (part.x || 0) + minX,
        finChord: Math.max(0.001, maxX - minX),
        finSpan: Math.max(0.001, maxY),
        bodyR: bodyRadius
      };
      for (var n = 0; n < count; n++) {
        var ang = base + n * 2 * Math.PI / count;
        var radial = [Math.cos(ang), 0, Math.sin(ang)];
        var tangent = [-Math.sin(ang), 0, Math.cos(ang)];
        polys.forEach(function (poly) {
          prism(poly, radial, tangent, function (p) {
            return yOf((part.x || 0) + p.x);
          }, function (p) {
            return bodyRadius - 0.0005 + p.y;
          }, Math.max(0.0004, part.thickness || 0.002), mat, meta);
        });
      }
    }

    var lugInfo = null;

    function addLug(part, bodyRadius) {
      var mat = materialOf(part);
      var count = part.count || 1;
      var base = part.angle * Math.PI / 180;
      var r = part.outerRadius || 0.003;
      var centerDist = bodyRadius + r * 0.72;
      for (var n = 0; n < count; n++) {
        var ang = base + n * 2 * Math.PI / count;
        var ox = Math.cos(ang) * centerDist;
        var oz = Math.sin(ang) * centerDist;
        parts.push({
          kind: "offset-cylinder",
          x0: part.x, x1: part.x + part.length,
          radius: r,
          ox: ox,
          oz: oz,
          cg: cg,
          albedo: mat.albedo, rough: mat.rough, shine: mat.shine, id: mat.id
        });
        if (!lugInfo) lugInfo = { x: part.x, length: part.length, ox: ox, oz: oz, r: r };
      }
    }

    rocket.exterior.forEach(function (part) {
      if (part.kind === "bodytube") {
        var mat = materialOf(part);
        addCylinder(part.x, part.x + part.length, part.outerRadius, mat);
        /* Aft cap, slightly inside so a protruding motor still wins. */
        parts.push({
          kind: "disk",
          y: yOf(part.x + part.length) + 0.0002,
          x0: part.x + part.length,
          r: part.outerRadius,
          ny: -1,
          albedo: [0.18, 0.16, 0.14],
          rough: 0.6, shine: 0.05, id: part.id
        });
      } else {
        addRevolution(part, 64);
      }
      var bodyR = part.outerRadius || part.aftRadius || part.foreRadius || 0;
      part.kids.forEach(function (child) {
        if (child.kind === "trapezoidfinset" || child.kind === "ellipticalfinset" || child.kind === "freeformfinset") {
          addFins(child, bodyR);
        } else if (child.kind === "launchlug" || child.kind === "railbutton") {
          addLug(child, bodyR);
        } else if (child.kind === "tubefinset") {
          var matT = materialOf(child);
          var cnt = child.count || 4;
          var tr = child.outerRadius || 0.008;
          var dist = bodyR + tr * 0.92;
          for (var i = 0; i < cnt; i++) {
            var ang = child.angle * Math.PI / 180 + i * 2 * Math.PI / cnt;
            parts.push({
              kind: "offset-cylinder",
              x0: child.x, x1: child.x + child.length,
              radius: tr,
              ox: Math.cos(ang) * dist,
              oz: Math.sin(ang) * dist,
              cg: cg,
              albedo: matT.albedo, rough: matT.rough, shine: matT.shine, id: matT.id
            });
          }
        } else if (child.kind === "innertube" && child.motorMount) {
          var parentAft = part.x + part.length;
          var tubeAft = child.x + child.length;
          var matI = materialOf(child);
          if (tubeAft > parentAft + 0.0005) {
            addCylinder(parentAft, tubeAft, child.outerRadius, matI);
          }
          var mounts = (analysis.config && analysis.config.mounts) || [];
          mounts.forEach(function (mount) {
            if (mount.part !== child) return;
            var motor = mount.motor;
            var aft = tubeAft + (mount.overhang || 0);
            var fore = aft - motor.length;
            var showFrom = Math.max(fore, tubeAft - 0.002);
            if (aft > showFrom + 0.001 && aft > parentAft) {
              addCylinder(Math.max(showFrom, parentAft), aft, Math.min(motor.diameter / 2, child.outerRadius), {
                albedo: [0.14, 0.13, 0.12], rough: 0.45, shine: 0.2, id: "motor", decal: null
              });
              parts.push({
                kind: "disk",
                y: yOf(aft) - 0.00015,
                x0: aft,
                r: Math.min(motor.diameter / 2, child.outerRadius) * 0.72,
                ny: -1,
                albedo: [0.08, 0.07, 0.06],
                rough: 0.3, shine: 0.4, id: "nozzle"
              });
            }
          });
        }
      });
    });

    /* Seat the ground on the rendered airframe, not on analysis.length.
       A fin tip, motor, or tail that analysis.length missed used to leave
       the body crossing the ground plane. Rotation is about the CG, so a
       tilted rocket is seated on its lowest corner while it is still on
       the pad, then the ground follows the upright contact once airborne. */
    var box = boundsOf(parts);
    var theta = view.theta || 0;
    var upright = extrema(box, 0);
    var posed = extrema(box, theta);
    var sit = Math.max(0, Math.min(1, 1 - altitude / 0.5));
    var contactY = upright.min;
    var groundY = sit * posed.min + (1 - sit) * (contactY - altitude);
    var downrange = view.downrange || 0;

    var thrust = view.thrust || 0;
    var flames = [];
    if (thrust > 0.2 && analysis.motors && analysis.motors.length) {
      var nozzles = 0;
      analysis.motors.forEach(function (nozzle) { nozzles += nozzle.count || 1; });
      analysis.motors.forEach(function (nozzle) {
        var motor = nozzle.mount && nozzle.mount.motor ? nozzle.mount.motor : {};
        var profile = Ogive.flameProfile(motor);
        var count = nozzle.count || 1;
        var radius = Math.max(0.004, (motor.diameter || analysis.diameter || 0.018) / 2);
        for (var ni = 0; ni < count; ni++) {
          var spin = count > 1 ? (ni / count) * Math.PI * 2 : 0;
          var spread = count > 1 ? radius * 1.6 : 0;
          flames.push({
            x: nozzle.aft,
            ox: Math.cos(spin) * spread,
            oz: Math.sin(spin) * spread,
            radius: radius,
            share: 1 / Math.max(1, nozzles),
            profile: profile,
            stageIndex: nozzle.mount && nozzle.mount.stageIndex != null ? nozzle.mount.stageIndex : 0
          });
        }
      });
    }

    var open = view.canopy || 0;
    var canopy = null;
    if (open > 0.03) {
      var inflate = open * open * (3 - 2 * open);
      var diameter = view.canopyDiameter || 0.42;
      var line = Math.max(0.22, view.lineLength || diameter * 0.8);
      var radius = (diameter / 2) * (0.18 + 0.82 * Math.max(inflate, open));
      var noseY = cg;
      var skirtY = noseY + line * (0.42 + 0.58 * Math.max(inflate, open));
      var crownY = skirtY + radius * 0.62;
      canopy = {
        open: open,
        inflate: inflate,
        diameter: diameter,
        radius: radius,
        line: line,
        lineCount: view.lineCount || 6,
        cord: view.cordLength || 0,
        chuteOnNose: view.chuteOnNose ? 1 : 0,
        color: view.clothColor || [0.86, 0.22, 0.12],
        noseY: noseY,
        skirtY: skirtY,
        crownY: crownY,
        sway: view.sway || 0
      };
      var rings = 5;
      for (var ri = 0; ri < rings; ri++) {
        var u0 = ri / rings;
        var u1 = (ri + 1) / rings;
        var a0 = u0 * Math.PI * 0.5;
        var a1 = u1 * Math.PI * 0.5;
        parts.push({
          kind: "cone",
          y0: skirtY + (crownY - skirtY) * Math.sin(a0),
          y1: skirtY + (crownY - skirtY) * Math.sin(a1),
          r0: radius * Math.cos(a0),
          r1: radius * Math.cos(a1),
          albedo: [0.86, 0.18, 0.10],
          rough: 0.86, shine: 0.04,
          id: "canopy",
          canopy: true
        });
      }
    }
    var rodLen = view.rodLength == null ? 1 : view.rodLength;
    var rodTheta = view.rodTheta || 0;
    var rod = null;
    if (lugInfo && rodLen > 0.05 && altitude < rodLen + 0.4 && Math.abs(Math.cos(rodTheta)) > 0.2) {
      var yL = yOf(lugInfo.x + lugInfo.length * 0.5);
      var cth = Math.cos(rodTheta);
      var sth = Math.sin(rodTheta);
      var xw = lugInfo.ox * cth + yL * sth;
      var yw = -lugInfo.ox * sth + yL * cth;
      var axis = [sth, cth, 0];
      var along = (groundY - yw) / axis[1];
      rod = {
        base: [xw + axis[0] * along - downrange, groundY, lugInfo.oz],
        axis: axis,
        length: rodLen,
        radius: Math.min(lugInfo.r * 0.55, Math.max(0.0011, (lugInfo.r - 0.001) * 0.7))
      };
    }
    var noseEnd = 0;
    var noseTipX = 0;
    (rocket.exterior || []).forEach(function (p) {
      if (noseEnd === 0 && p.kind === "nosecone") {
        noseTipX = p.x || 0;
        noseEnd = noseTipX + (p.length || 0);
      }
    });
    /* The opened joint. A capped or solid transition moves this aft of the
       nose, so the nose cone stays on the forward tube. */
    if (view.noseEnd > 0.002) noseEnd = view.noseEnd;
    parts.forEach(function (p) {
      if (p.canopy) return;
      var axial = noseEnd + 1;
      if (p.x0 != null) axial = (p.x0 + (p.x1 != null ? p.x1 : p.x0)) / 2;
      else if (p.xMid != null) axial = p.xMid;
      else if (p.finX != null) axial = p.finX + (p.finChord || 0) * 0.5;
      p.section = axial < noseEnd - 1e-4 ? "nose" : "body";
      /* File order is nose to tail, so the last stage whose start is still
         forward of this station owns it, including a motor that overhangs. */
      var stageIndex = 0;
      (rocket.stages || []).forEach(function (st, i) {
        if (axial + 1e-4 >= (st.x || 0)) stageIndex = i;
      });
      p.stageIndex = stageIndex;
    });
    return {
      parts: parts,
      plume: null,
      plumes: [],
      flames: flames,
      noseEnd: noseEnd,
      noseTipY: yOf(noseTipX),
      canopy: canopy,
      cg: cg,
      groundY: groundY,
      contactY: contactY,
      centerY: (upright.min + upright.max) / 2,
      posedMin: posed.min,
      bounds: {
        minY: upright.min,
        maxY: upright.max,
        radius: upright.radius
      },
      downrange: downrange,
      rod: rod,
      selected: view.selected || null,
      decals: view.decals || {},
      theta: theta,
      radius: analysis.radius || 0.02,
      length: Math.max(analysis.length, upright.max - upright.min)
    };
  };
})();
