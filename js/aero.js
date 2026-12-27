/* Mass properties and a Barrowman center of pressure.
   The fin normal-force slope follows OpenRocket's subsonic fin formula:
   one fin, then N/2 for a set of three or more, times (1 + r/(r+span))^2. */
var Ogive = Ogive || {};

(function () {
  function shapeRadius(shape, param, x, length, radius) {
    if (length <= 1e-9) return radius;
    var xn = Math.max(0, Math.min(length, x));
    if (shape === "conical" || shape === "cone") return radius * xn / length;
    if (shape === "ellipsoid" || shape === "elliptical") {
      var xs = xn * radius / Math.max(length, 1e-9);
      return Math.sqrt(Math.max(0, 2 * radius * xs - xs * xs));
    }
    if (shape === "power") {
      var n = param <= 1e-4 ? 1e-4 : param;
      if (param <= 1e-5) return xn <= 1e-5 ? 0 : radius;
      return radius * Math.pow(xn / length, n);
    }
    if (shape === "parabolic") {
      var p = Math.max(0, Math.min(1, param));
      var denom = 2 - p;
      if (denom < 1e-6) return radius * xn / length;
      var u = xn / length;
      return radius * ((2 * u - p * u * u) / denom);
    }
    if (shape === "haack" || shape === "vonkarman") {
      var theta = Math.acos(Math.max(-1, Math.min(1, 1 - 2 * xn / length)));
      var c = shape === "vonkarman" ? 0 : param;
      var inside = theta - Math.sin(2 * theta) / 2 + c * Math.pow(Math.sin(theta), 3);
      return radius * Math.sqrt(Math.max(0, inside / Math.PI));
    }
    /* ogive, default */
    var k = param < 1e-4 ? 0 : param;
    if (k < 1e-4) return radius * xn / length;
    var len = length;
    var xx = xn;
    if (len < radius) {
      xx = xn * radius / len;
      len = radius;
    }
    var R = Math.sqrt((len * len + radius * radius) * (Math.pow((2 - k) * len, 2) + Math.pow(k * radius, 2)) / (4 * Math.pow(k * radius, 2)));
    var L = len / k;
    var y0 = Math.sqrt(Math.max(0, R * R - L * L));
    return Math.sqrt(Math.max(0, R * R - (L - xx) * (L - xx))) - y0;
  }

  Ogive.profileRadius = function (part, x) {
    var L = part.length || 1e-6;
    var r1 = part.foreRadius || 0;
    var r2 = part.aftRadius || 0;
    var xx = x;
    var a = r1;
    var b = r2;
    if (a > b) {
      xx = L - x;
      var tmp = a;
      a = b;
      b = tmp;
    }
    return a + shapeRadius(part.shape || "conical", part.shapeParameter == null ? 1 : part.shapeParameter, xx, L, b - a);
  };

  function integrateProfile(part, steps) {
    var L = part.length || 0;
    var t = part.thickness || 0;
    var solid = part.filled || t <= 0;
    var vol = 0;
    var mom = 0;
    var wet = 0;
    var solidVol = 0;
    var n = steps || 48;
    if (L <= 0) return { volume: 0, solid: 0, moment: 0, cg: 0, wetted: 0 };
    for (var i = 0; i < n; i++) {
      var x0 = L * i / n;
      var x1 = L * (i + 1) / n;
      var xm = (x0 + x1) * 0.5;
      var ro = Ogive.profileRadius(part, xm);
      var ri = solid ? 0 : Math.max(0, ro - t);
      var dV = Math.PI * (ro * ro - ri * ri) * (x1 - x0);
      vol += dV;
      mom += dV * xm;
      solidVol += Math.PI * ro * ro * (x1 - x0);
      var ro2 = Ogive.profileRadius(part, Math.min(L, xm + 1e-4));
      var dr = (ro2 - ro) / 1e-4;
      wet += 2 * Math.PI * ro * Math.hypot(1, dr) * (x1 - x0);
    }
    return { volume: vol, solid: solidVol, moment: mom, cg: vol > 0 ? mom / vol : L / 2, wetted: wet };
  }

  function ringVolume(outer, inner, length) {
    var o = Math.max(0, outer);
    var i = Math.max(0, Math.min(inner || 0, o));
    return Math.PI * (o * o - i * i) * Math.max(0, length);
  }

  function trapArea(points) {
    var a = 0;
    var mx = 0;
    var my = 0;
    if (!points || points.length < 3) return { area: 0, cx: 0, cy: 0 };
    for (var i = 0; i < points.length; i++) {
      var p = points[i];
      var q = points[(i + 1) % points.length];
      var cross = p.x * q.y - q.x * p.y;
      a += cross;
      mx += (p.x + q.x) * cross;
      my += (p.y + q.y) * cross;
    }
    a *= 0.5;
    if (Math.abs(a) < 1e-12) return { area: 0, cx: 0, cy: 0 };
    return { area: Math.abs(a), cx: mx / (6 * a), cy: my / (6 * a) };
  }

  function componentMass(part) {
    var mat = part.material || { type: "bulk", density: 0 };
    var density = mat.density || 0;
    var volume = 0;
    var area = 0;
    var line = 0;
    var cgLocal = (part.length || 0) / 2;
    var wetted = 0;

    if (part.kind === "nosecone" || part.kind === "transition") {
      var integ = integrateProfile(part, 64);
      volume += integ.volume;
      cgLocal = integ.cg;
      wetted += integ.wetted;
      var shoulder = part.flipped ? part.foreShoulder : part.aftShoulder;
      if (shoulder && shoulder.length > 0 && shoulder.radius > 0) {
        var si = Math.max(0, shoulder.radius - (shoulder.thickness || 0));
        var sv = ringVolume(shoulder.radius, si, shoulder.length);
        var shoulderCg = part.length + (part.flipped ? -shoulder.length / 2 : shoulder.length / 2);
        if (part.flipped) shoulderCg = -shoulder.length / 2;
        var capV = 0;
        var capCg = shoulderCg;
        if (shoulder.capped) {
          capV = Math.PI * si * si * (shoulder.thickness || part.thickness || 0.002);
          capCg = part.flipped ? -shoulder.length : part.length + shoulder.length - (shoulder.thickness || 0.002) / 2;
        }
        var vSum = integ.volume + sv + capV;
        if (vSum > 0) {
          cgLocal = (integ.volume * integ.cg + sv * shoulderCg + capV * capCg) / vSum;
          volume = vSum;
        }
      }
    } else if (part.kind === "bodytube" || part.kind === "innertube" || part.kind === "tubecoupler" || part.kind === "launchlug") {
      var outer = part.outerRadius || part.foreRadius || 0;
      var inner = part.innerRadius != null ? part.innerRadius : Math.max(0, outer - (part.thickness || 0));
      volume = ringVolume(outer, inner, part.length || 0);
      cgLocal = (part.length || 0) / 2;
      wetted = part.kind === "bodytube" ? 2 * Math.PI * outer * (part.length || 0) : 0;
      if (part.kind === "launchlug") wetted = 0;
    } else if (part.kind === "centeringring" || part.kind === "engineblock" || part.kind === "bulkhead") {
      volume = ringVolume(part.outerRadius || 0, part.kind === "bulkhead" ? 0 : (part.innerRadius || 0), part.length || 0);
      cgLocal = (part.length || 0) / 2;
    } else if (part.kind === "trapezoidfinset" || part.kind === "ellipticalfinset" || part.kind === "freeformfinset") {
      var plan = trapArea(part.points);
      var count = part.count || 1;
      volume = plan.area * (part.thickness || 0.003) * count;
      cgLocal = plan.cx - (part.finMinX || 0);
      wetted = plan.area * 2 * count;
      part._planArea = plan.area;
      part._planCx = plan.cx;
    } else if (part.kind === "tubefinset") {
      var countT = part.count || 1;
      var ro = part.outerRadius || 0.01;
      var ri = Math.max(0, ro - (part.tubeThickness || 0.001));
      volume = ringVolume(ro, ri, part.length || 0) * countT;
      cgLocal = (part.length || 0) / 2;
    } else if (part.kind === "parachute") {
      var canopy = Math.PI * Math.pow((part.diameter || 0) / 2, 2);
      if (mat.type === "surface") area += canopy;
      else volume += Math.PI * (part.packedRadius || 0.01) * (part.packedRadius || 0.01) * (part.packedLength || 0.04);
      if (part.lineMaterial && part.lineMaterial.type === "line") {
        line += (part.lineCount || 0) * (part.lineLength || 0);
      }
      cgLocal = (part.packedLength || 0) / 2;
    } else if (part.kind === "streamer") {
      area += (part.stripLength || 0) * (part.stripWidth || 0);
      cgLocal = (part.packedLength || part.length || 0) / 2;
    } else if (part.kind === "shockcord") {
      line += part.cordLength || 0;
      cgLocal = (part.packedLength || 0) / 2;
    } else if (part.kind === "masscomponent") {
      part._explicit = part.mass || 0;
      cgLocal = (part.packedLength || 0) / 2;
    }

    var mass = 0;
    if (part._explicit != null && part.kind === "masscomponent") mass = part._explicit;
    else if (mat.type === "surface") mass = density * area;
    else if (mat.type === "line") mass = density * (line || part.cordLength || 0);
    else mass = density * volume;

    if (part.kind === "parachute" && part.lineMaterial && part.lineMaterial.density) {
      mass += part.lineMaterial.density * (part.lineCount || 0) * (part.lineLength || 0);
    }

    if (part.overrideMass != null) {
      mass = part.overrideMass;
      if (part.overrideCg != null) cgLocal = part.overrideCg;
    }

    part.mass = Math.max(0, mass);
    part.cgLocal = cgLocal;
    part.wetted = wetted;
    part.cg = (part.x || 0) + cgLocal;
    return part.mass;
  }

  function walkMass(part, list) {
    componentMass(part);
    list.push(part);
    if (!part.overrideChildren) part.kids.forEach(function (k) { walkMass(k, list); });
  }

  function finCNa(part, radius, refArea, mach) {
    var plan = part._planArea || trapArea(part.points).area;
    var span = part.finHeight || 0;
    var count = part.count || 1;
    if (plan < 1e-8 || span < 1e-6 || refArea < 1e-10) return { cna: 0, x: part.x || 0 };
    var root = part.rootChord || part.length || 0.05;
    var tip = part.tipChord != null ? part.tipChord : root;
    var sweep = part.sweep || 0;
    if (part.kind !== "trapezoidfinset") {
      var box = trapArea(part.points);
      root = part.length || root;
      tip = root;
      sweep = (box.cx || 0) - root / 2;
    }
    var mid = sweep + tip / 2 - root / 2;
    var gamma = Math.atan2(mid, span);
    var cosG = Math.max(0.15, Math.cos(gamma));
    var beta2 = Math.max(0.05, 1 - mach * mach);
    var ratio = (span * span) / (plan * cosG);
    var cna1 = 2 * Math.PI * span * span / (1 + Math.sqrt(1 + beta2 * ratio * ratio)) / refArea;
    var nFactor = count < 3 ? count * 0.5 : count / 2;
    if (count >= 5) nFactor *= count === 5 ? 0.948 : count === 6 ? 0.913 : 0.85;
    var tau = radius / (radius + span);
    var inter = (1 + tau) * (1 + tau);
    if (mach > 0.9) inter = 1 + tau;
    var cna = cna1 * nFactor * inter;
    var mac = (2 / 3) * (root + tip - (root * tip) / Math.max(1e-9, root + tip));
    var yMac = span / 3 * (root + 2 * tip) / Math.max(1e-9, root + tip);
    var xLe = sweep * (yMac / Math.max(span, 1e-9));
    var xLocal = xLe + 0.25 * mac;
    if (part.kind !== "trapezoidfinset") xLocal = (part._planCx || part.length / 2);
    return { cna: cna, x: (part.x || 0) + xLocal };
  }

  function noseVolume(part) {
    var L = part.length || 0;
    var vol = 0;
    var n = 48;
    for (var i = 0; i < n; i++) {
      var x0 = L * i / n;
      var x1 = L * (i + 1) / n;
      var r = Ogive.profileRadius(part, (x0 + x1) / 2);
      vol += Math.PI * r * r * (x1 - x0);
    }
    return vol;
  }

  Ogive.analyze = function (rocket, configId, mach) {
    mach = mach == null ? 0.3 : mach;
    var parts = [];
    rocket.stages.forEach(function (stage) { walkMass(stage, parts); });

    var dryMass = 0;
    var dryMoment = 0;
    var wetted = 0;
    parts.forEach(function (p) {
      if (p.kind === "stage") return;
      dryMass += p.mass || 0;
      dryMoment += (p.mass || 0) * (p.cg || 0);
      wetted += p.wetted || 0;
    });

    var refRadius = 0;
    var length = 0;
    rocket.exterior.forEach(function (p) {
      refRadius = Math.max(refRadius, p.foreRadius || 0, p.aftRadius || 0);
      length = Math.max(length, (p.x || 0) + (p.length || 0));
    });
    parts.forEach(function (p) {
      if (p.kind === "trapezoidfinset" || p.kind === "ellipticalfinset" || p.kind === "freeformfinset") {
        var pts = p.points || [];
        pts.forEach(function (pt) {
          length = Math.max(length, (p.x || 0) + pt.x);
        });
      }
    });
    var refArea = Math.PI * refRadius * refRadius;

    var cfg = null;
    rocket.configs.forEach(function (c) { if (c.id === configId) cfg = c; });
    if (!cfg) cfg = rocket.configs.filter(function (c) { return c.isDefault; })[0] || rocket.configs[0];

    var motorMass = 0;
    var motorMoment = 0;
    var motors = [];
    if (cfg) {
      cfg.mounts.forEach(function (mount) {
        var tube = mount.part;
        var aft = (tube.x || 0) + (tube.length || 0) + (mount.overhang || 0);
        var motor = mount.motor;
        var cg = aft - (motor.cgFromAft || motor.length / 2);
        var count = mount.count || 1;
        var m = (motor.mass0 || 0) * count;
        motorMass += m;
        motorMoment += m * cg;
        motors.push({
          mount: mount,
          aft: aft,
          cg: cg,
          count: count
        });
        length = Math.max(length, aft);
      });
    }

    var wetMass = dryMass + motorMass;
    var wetCg = wetMass > 0 ? (dryMoment + motorMoment) / wetMass : 0;
    var dryCg = dryMass > 0 ? dryMoment / dryMass : 0;

    var cna = 0;
    var cnaMoment = 0;
    rocket.exterior.forEach(function (part) {
      if (part.kind === "bodytube") return;
      if (part.kind === "nosecone") {
        var vol = noseVolume(part);
        var base = Math.PI * Math.pow(Math.max(part.foreRadius, part.aftRadius), 2);
        var xCp = part.length - (base > 0 ? vol / base : part.length / 2);
        if (part.flipped) xCp = part.length - xCp;
        var cn = 2 * Math.pow(Math.max(part.foreRadius, part.aftRadius) / Math.max(refRadius, 1e-6), 2);
        cna += cn;
        cnaMoment += cn * ((part.x || 0) + xCp);
      } else if (part.kind === "transition") {
        var r1 = part.foreRadius || 0;
        var r2 = part.aftRadius || 0;
        var cnT = 2 * (r2 * r2 - r1 * r1) / Math.max(refRadius * refRadius, 1e-12);
        var xRel;
        if (Math.abs(r2 - r1) < 1e-8) xRel = part.length / 2;
        else if (r2 >= r1) {
          var ratio = r1 / Math.max(r2, 1e-9);
          var d = 1 - ratio * ratio;
          xRel = Math.abs(d) < 1e-6 ? part.length / 2 : (part.length / 3) * (1 + (1 - ratio) / d);
        } else {
          var ratio2 = r2 / Math.max(r1, 1e-9);
          var d2 = 1 - ratio2 * ratio2;
          var fromAft = Math.abs(d2) < 1e-6 ? part.length / 2 : (part.length / 3) * (1 + (1 - ratio2) / d2);
          xRel = part.length - fromAft;
        }
        cna += cnT;
        cnaMoment += cnT * ((part.x || 0) + xRel);
      }
    });

    parts.forEach(function (part) {
      if (part.kind === "trapezoidfinset" || part.kind === "ellipticalfinset" || part.kind === "freeformfinset") {
        var parentR = refRadius;
        var fin = finCNa(part, parentR, refArea, mach);
        cna += fin.cna;
        cnaMoment += fin.cna * fin.x;
        part.finCna = fin.cna;
        part.finCp = fin.x;
      }
    });

    var cp = cna > 1e-6 ? cnaMoment / cna : length * 0.66;
    var caliber = refRadius > 0 ? (cp - wetCg) / (2 * refRadius) : 0;

    var frontalFins = 0;
    parts.forEach(function (part) {
      if (part.kind === "trapezoidfinset" || part.kind === "ellipticalfinset" || part.kind === "freeformfinset") {
        var edge = part.crossSection === "airfoil" ? 0.15 : part.crossSection === "rounded" ? 0.45 : 0.9;
        frontalFins += edge * (part.count || 1) * (part.thickness || 0) * (part.finHeight || 0);
      }
    });

    rocket.analysis = {
      parts: parts,
      dryMass: dryMass,
      wetMass: wetMass,
      dryCg: dryCg,
      wetCg: wetCg,
      cp: cp,
      cna: cna,
      caliber: caliber,
      length: length,
      diameter: refRadius * 2,
      radius: refRadius,
      refArea: refArea,
      wetted: wetted,
      finFront: frontalFins,
      motors: motors,
      config: cfg
    };
    return rocket.analysis;
  };

  Ogive.dragCoefficient = function (rocket, speed, rho, sound, thrusting) {
    var a = rocket.analysis;
    if (!a || a.refArea <= 0) return 0.75;
    var Re = Math.max(rho * Math.max(speed, 1) * Math.max(a.length, 0.05) / 1.81e-5, 2000);
    var Cf = 0.455 / Math.pow(Math.log10(Re), 2.58);
    var cdFriction = Cf * (a.wetted / a.refArea) * 1.15;
    var cdFin = a.finFront / a.refArea;
    var cdNose = 0.02;
    var nose = rocket.exterior[0];
    if (nose && nose.kind === "nosecone") {
      var shape = nose.shape || "ogive";
      if (shape === "conical") cdNose = 0.08;
      else if (shape === "power" || shape === "parabolic") cdNose = 0.035;
      else cdNose = 0.02;
    }
    var aftPart = rocket.exterior[rocket.exterior.length - 1];
    var aft = aftPart ? Math.PI * Math.pow(aftPart.aftRadius || aftPart.outerRadius || 0, 2) : a.refArea;
    var cdBase = thrusting ? 0 : 0.12 * (aft / a.refArea);
    var mach = sound > 1 ? speed / sound : 0;
    var rise = mach < 0.55 ? 1 : 1 + 1.2 * (mach - 0.55);
    return (cdFriction + cdFin + cdNose + cdBase) * rise;
  };
})();
