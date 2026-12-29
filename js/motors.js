/* Thrust curves. An .ork that carries its own .rse wins.
   Otherwise Ogive uses the commercial catalog in data/motors.json,
   fetched from the ThrustCurve.org simulator API. These three Estes
   curves are the offline fallback. Mass is kilograms. */
var Ogive = Ogive || {};

Ogive.BUILTIN_MOTORS = {
  A8: {
    manufacturer: "Estes", designation: "A8", diameter: 0.018, length: 0.07,
    delays: [0, 3, 5], propellant: 0.0033,
    curve: [
      [0, 0, 0.01635], [0.041, 0.512, 0.016335], [0.084, 2.115, 0.016255],
      [0.127, 4.358, 0.016057], [0.166, 6.794, 0.015748], [0.192, 8.588, 0.015463],
      [0.206, 9.294, 0.015285], [0.226, 9.73, 0.015014], [0.236, 8.845, 0.014882],
      [0.247, 7.179, 0.014757], [0.261, 5.063, 0.014635], [0.277, 3.717, 0.014535],
      [0.306, 3.205, 0.014392], [0.351, 2.884, 0.014198], [0.405, 2.499, 0.013991],
      [0.467, 2.371, 0.013776], [0.532, 2.307, 0.01356], [0.589, 2.371, 0.01337],
      [0.632, 2.371, 0.013225], [0.652, 2.243, 0.01316], [0.668, 1.794, 0.013114],
      [0.684, 1.153, 0.01308], [0.703, 0.448, 0.013059], [0.73, 0, 0.01305]
    ]
  },
  B4: {
    manufacturer: "Estes", designation: "B4", diameter: 0.018, length: 0.07,
    delays: [2, 4, 6], propellant: 0.006,
    curve: [
      [0, 0, 0.0189], [0.02, 0.418, 0.018894], [0.04, 1.673, 0.018865],
      [0.065, 4.076, 0.018764], [0.085, 6.69, 0.018614], [0.105, 9.304, 0.01839],
      [0.119, 11.496, 0.018186], [0.136, 12.75, 0.017898], [0.153, 11.916, 0.017605],
      [0.173, 10.666, 0.017289], [0.187, 9.304, 0.017094], [0.198, 7.214, 0.016967],
      [0.207, 5.645, 0.016886], [0.226, 4.809, 0.016747], [0.258, 4.182, 0.016546],
      [0.326, 3.763, 0.016168], [0.422, 3.554, 0.015677], [0.549, 3.345, 0.015064],
      [0.665, 3.345, 0.014521], [0.776, 3.345, 0.014002], [0.863, 3.345, 0.013595],
      [0.94, 3.449, 0.013229], [0.991, 3.449, 0.012983], [1.002, 2.404, 0.012938],
      [1.01, 1.254, 0.012918], [1.03, 0, 0.0129]
    ]
  },
  C6: {
    manufacturer: "Estes", designation: "C6", diameter: 0.018, length: 0.07,
    delays: [0, 3, 5, 7], propellant: 0.0108,
    curve: [
      [0, 0, 0.0231], [0.031, 0.946, 0.023082], [0.092, 4.826, 0.022866],
      [0.139, 9.936, 0.022441], [0.192, 14.09, 0.021662], [0.209, 11.446, 0.021396],
      [0.231, 7.381, 0.021142], [0.248, 6.151, 0.021001], [0.292, 5.489, 0.020688],
      [0.37, 4.921, 0.02019], [0.475, 4.448, 0.019588], [0.671, 4.258, 0.018543],
      [0.702, 4.542, 0.018376], [0.723, 4.164, 0.018264], [0.85, 4.448, 0.017594],
      [1.063, 4.353, 0.016446], [1.211, 4.353, 0.015657], [1.242, 4.069, 0.015497],
      [1.303, 4.258, 0.015186], [1.468, 4.353, 0.014316], [1.656, 4.448, 0.013302],
      [1.821, 4.448, 0.012403], [1.834, 2.933, 0.012344], [1.847, 1.325, 0.012311],
      [1.86, 0, 0.0123]
    ]
  }
};

Ogive.prepareCurve = function (points) {
  var curve = points.slice().sort(function (a, b) { return a[0] - b[0]; });
  var impulse = 0;
  for (var i = 1; i < curve.length; i++) {
    impulse += 0.5 * (curve[i][1] + curve[i - 1][1]) * (curve[i][0] - curve[i - 1][0]);
  }
  return {
    curve: curve,
    burn: curve[curve.length - 1][0],
    impulse: impulse,
    mass0: curve[0][2],
    mass1: curve[curve.length - 1][2]
  };
};

Ogive.sampleCurve = function (motor, t) {
  var c = motor.curve;
  if (t <= c[0][0]) return { thrust: c[0][1], mass: c[0][2] };
  if (t >= c[c.length - 1][0]) return { thrust: 0, mass: c[c.length - 1][2] };
  var lo = 0;
  var hi = c.length - 1;
  while (lo + 1 < hi) {
    var mid = (lo + hi) >> 1;
    if (c[mid][0] <= t) lo = mid;
    else hi = mid;
  }
  var span = c[hi][0] - c[lo][0] || 1;
  var a = (t - c[lo][0]) / span;
  return {
    thrust: c[lo][1] * (1 - a) + c[hi][1] * a,
    mass: c[lo][2] * (1 - a) + c[hi][2] * a
  };
};

Ogive.parseRse = function (xmlText) {
  var root = Ogive.parseXml(xmlText);
  var engines = [];
  function walk(node) {
    if (node.tag === "engine") engines.push(node);
    node.children.forEach(walk);
  }
  walk(root);
  return engines.map(function (eng) {
    var points = [];
    function walkData(node) {
      if (node.tag === "eng-data") {
        var t = parseFloat(node.attrs.t || "0");
        var f = parseFloat(node.attrs.f || "0");
        var m = parseFloat(node.attrs.m || "0") / 1000;
        var cg = parseFloat(node.attrs.cg || "0") / 1000;
        points.push([t, f, m, cg]);
      }
      node.children.forEach(walkData);
    }
    walkData(eng);
    if (!points.length) return null;
    var prep = Ogive.prepareCurve(points.map(function (p) { return [p[0], p[1], p[2]]; }));
    var dia = parseFloat(eng.attrs.dia || "18") / 1000;
    var len = parseFloat(eng.attrs.len || "70") / 1000;
    var delays = (eng.attrs.delays || "").split(",").map(function (s) { return parseFloat(s); }).filter(function (v) { return !isNaN(v); });
    return {
      manufacturer: eng.attrs.mfg || "",
      designation: eng.attrs.code || "",
      diameter: dia,
      length: len,
      delays: delays,
      propellant: parseFloat(eng.attrs.propWt || "0") / 1000,
      curve: prep.curve,
      burn: prep.burn,
      impulse: prep.impulse,
      mass0: prep.mass0,
      mass1: prep.mass1,
      cgFromAft: points[0][3] || len / 2,
      source: "embedded"
    };
  }).filter(Boolean);
};

Ogive.genericMotor = function (designation, diameter, length) {
  var clean = (designation || "").trim();
  var micro = /^(\d\/\d)?\s*([A-O])\s*(\d+)/i.exec(clean);
  var klass = "C";
  var avg = 6;
  if (micro) {
    klass = micro[2].toUpperCase();
    avg = parseFloat(micro[3]) || 6;
  }
  var mids = { A: 2.0, B: 5.0, C: 8.8, D: 18, E: 40, F: 80, G: 120, H: 240, I: 480, J: 900, K: 1800, L: 3600, M: 7000, O: 14000 };
  var impulse = mids[klass] || 10;
  var burn = Math.max(0.3, impulse / Math.max(avg, 0.5));
  var isp = klass < "E" ? 90 : 200;
  var prop = impulse / (isp * 9.80665);
  var casing = prop * 0.9 + 0.008;
  var m0 = prop + casing;
  var m1 = casing;
  var curve = [
    [0, 0, m0],
    [0.08 * burn, avg * 1.7, m0 - prop * 0.12],
    [0.18 * burn, avg * 1.15, m0 - prop * 0.28],
    [0.35 * burn, avg * 0.95, m0 - prop * 0.5],
    [burn * 0.98, avg * 0.85, m1 + prop * 0.02],
    [burn, 0, m1]
  ];
  var prep = Ogive.prepareCurve(curve);
  return {
    manufacturer: "generic",
    designation: clean || "generic",
    diameter: diameter || 0.018,
    length: length || 0.07,
    delays: [],
    propellant: prop,
    curve: prep.curve,
    burn: prep.burn,
    impulse: prep.impulse,
    mass0: prep.mass0,
    mass1: prep.mass1,
    cgFromAft: (length || 0.07) / 2,
    source: "generic",
    generic: true
  };
};

function motorKey(s) {
  return String(s || "").toUpperCase().replace(/[^A-Z0-9]/g, "");
}

function designationKeys(designation) {
  var raw = String(designation || "").trim();
  var keys = [];
  function add(s) {
    var key = motorKey(s);
    if (key && keys.indexOf(key) < 0) keys.push(key);
  }
  add(raw);
  var tight = raw.replace(/\s+/g, "");
  var hy = /^(.*?)-(\d+|P)$/i.exec(tight);
  if (hy) add(hy[1]);
  if (/p$/i.test(tight) && tight.length > 2) add(tight.slice(0, -1));
  return keys;
}

/* Propellant mass is spent in proportion to the impulse already delivered. */
function massAlongImpulse(pts, mass0, mass1) {
  var imp = [0];
  var total = 0;
  var i;
  var dt;
  for (i = 1; i < pts.length; i++) {
    dt = pts[i][0] - pts[i - 1][0];
    total += 0.5 * (pts[i][1] + pts[i - 1][1]) * (dt > 0 ? dt : 0);
    imp.push(total);
  }
  var prop = Math.max(0, mass0 - mass1);
  var out = [];
  for (i = 0; i < pts.length; i++) {
    var u = total > 1e-8 ? imp[i] / total : 0;
    out.push([pts[i][0], pts[i][1], mass0 - prop * u]);
  }
  return out;
}

Ogive.installMotorCatalog = function (catalog) {
  var motors = (catalog && catalog.motors) || [];
  var alias = {};
  (catalog.manufacturers || []).forEach(function (mfr) {
    var canon = motorKey(mfr.abbrev || mfr.name);
    [mfr.name, mfr.abbrev].concat(mfr.aliases || []).forEach(function (name) {
      var key = motorKey(name);
      if (key) alias[key] = canon;
    });
  });
  var byDes = {};
  motors.forEach(function (row, index) {
    var key = motorKey(row[1]);
    if (!key) return;
    if (!byDes[key]) byDes[key] = [];
    byDes[key].push(index);
  });
  Ogive.MOTOR_CATALOG = {
    byDes: byDes,
    alias: alias,
    motors: motors,
    count: motors.length,
    source: catalog.source || "ThrustCurve.org",
    fetched: catalog.fetched || ""
  };
  return Ogive.MOTOR_CATALOG;
};

function catalogMotor(row) {
  var samples = row[10] || [];
  var pts = [];
  var i;
  for (i = 0; i < samples.length; i++) {
    pts.push([samples[i][0] / 1000, samples[i][1] / 1000]);
  }
  var mass0 = (row[6] || 0) / 1000;
  var prop = (row[5] || 0) / 1000;
  var mass1 = Math.max(0, mass0 - prop);
  if (!(mass0 > 0)) {
    mass0 = Math.max(0.012, prop * 1.8);
    mass1 = Math.max(0.006, mass0 - prop);
  }
  var prep = Ogive.prepareCurve(massAlongImpulse(pts, mass0, mass1));
  var delays = String(row[4] || "").split(/[^0-9.]+/).map(function (s) {
    return parseFloat(s);
  }).filter(function (v) { return !isNaN(v) && v < 100; });
  var length = (row[3] || 70) / 1000;
  return {
    manufacturer: row[0] || "",
    designation: row[1] || "",
    diameter: (row[2] || 18) / 1000,
    length: length,
    delays: delays,
    propellant: prop,
    propellantName: row[7] || "",
    sparky: !!row[8],
    curve: prep.curve,
    burn: prep.burn,
    impulse: prep.impulse,
    mass0: prep.mass0,
    mass1: prep.mass1,
    cgFromAft: length / 2,
    source: "thrustcurve",
    comments: row[8] ? "sparky" : ""
  };
}

function lookupCatalog(designation, spec) {
  var cat = Ogive.MOTOR_CATALOG;
  if (!cat || !cat.motors || !cat.motors.length) return null;
  spec = spec || {};
  var keys = designationKeys(designation);
  var indexes = null;
  var i;
  for (i = 0; i < keys.length; i++) {
    if (cat.byDes[keys[i]] && cat.byDes[keys[i]].length) {
      indexes = cat.byDes[keys[i]];
      break;
    }
  }
  if (!indexes) return null;
  var want = cat.alias[motorKey(spec.manufacturer)] || motorKey(spec.manufacturer);
  var best = null;
  var bestScore = -1e9;
  for (i = 0; i < indexes.length; i++) {
    var row = cat.motors[indexes[i]];
    var have = cat.alias[motorKey(row[0])] || motorKey(row[0]);
    var score = 0;
    if (want && have === want) score += 6;
    else if (want) score -= 1;
    var dia = (row[2] || 0) / 1000;
    if (spec.diameter && dia) {
      var rel = Math.abs(spec.diameter - dia) / dia;
      if (rel < 0.18) score += 2;
      else if (rel > 0.3) score -= 6;
    }
    if (motorKey(row[1]) === motorKey(designation)) score += 1;
    if (score > bestScore) {
      bestScore = score;
      best = row;
    }
  }
  if (!best || bestScore < -3) return null;
  return catalogMotor(best);
}

Ogive.lookupBuiltin = function (designation, spec) {
  var found = lookupCatalog(designation, spec);
  if (found) return found;
  var keys = designationKeys(designation);
  var table = Ogive.BUILTIN_MOTORS;
  var names = Object.keys(table);
  var i;
  var n;
  for (n = 0; n < names.length; n++) {
    for (i = 0; i < keys.length; i++) {
      if (keys[i] === names[n] || keys[i].indexOf(names[n]) === 0) {
        var src = table[names[n]];
        var prep = Ogive.prepareCurve(src.curve);
        return {
          manufacturer: src.manufacturer,
          designation: src.designation,
          diameter: src.diameter,
          length: src.length,
          delays: src.delays,
          propellant: src.propellant,
          curve: prep.curve,
          burn: prep.burn,
          impulse: prep.impulse,
          mass0: prep.mass0,
          mass1: prep.mass1,
          cgFromAft: src.length / 2,
          source: "builtin"
        };
      }
    }
  }
  return null;
};

Ogive.motorCatalogReady = (typeof fetch === "function")
  ? fetch("data/motors.json").then(function (res) {
      if (!res.ok) throw new Error("no motor catalog");
      return res.json();
    }).then(function (cat) {
      return Ogive.installMotorCatalog(cat);
    }).catch(function () { return null; })
  : (typeof Promise !== "undefined" ? Promise.resolve(null) : null);

/* Plume length in meters for one nozzle, from its thrust in newtons.
   Linear through a C6 spike (14 N → 25 cm). Above that, length grows
   with thrust^0.42, so a G spike stays near a body length. */
Ogive.flameLength = function (newtons) {
  var t = Math.max(0, +newtons || 0);
  var anchor = 14;
  var perNewton = 0.018;
  var base = anchor * perNewton;
  if (t <= anchor) return t * perNewton;
  return base * Math.pow(t / anchor, 0.42);
};

/* Visible width. A C6 spike stays about 5 cm across. Longer plumes
   open with the square root of length, and never narrower than the nozzle. */
Ogive.flameWidth = function (length, radius) {
  var throat = Math.max(0.004, +radius || 0) * 2.2;
  var L = Math.max(0, +length || 0);
  var slim = 14 * 0.018;
  var across = L <= slim ? L * 0.2 : slim * 0.2 * Math.sqrt(L / slim);
  return Math.max(throat, across);
};

/* Point-light intensity. Same 0.055 per newton through the C6 spike.
   Above it, brightness follows thrust^0.35 and caps at 1.8. */
Ogive.flameGlow = function (newtons) {
  var t = Math.max(0, +newtons || 0);
  if (t <= 0.2) return 0;
  var anchor = 14;
  var atAnchor = anchor * 0.055;
  if (t <= anchor) return t * 0.055;
  return Math.min(1.8, atAnchor * Math.pow(t / anchor, 0.35));
};

/* Photo-studio flame, rebuilt here as sprites.
   Color and sparks follow the propellant family named by the motor. */
Ogive.flameProfile = function (motor) {
  motor = motor || {};
  var des = String(motor.designation || "");
  var blob = (
    String(motor.manufacturer || "") + " " + des + " " +
    String(motor.propellantName || "") + " " + String(motor.comments || "")
  ).toLowerCase();
  var rules = [
    { re: /blue|thunder/, name: "blue", mid: [0.25, 0.45, 1], spark: [0.65, 0.8, 1], sparks: 0.25, smoke: 0.62 },
    { re: /redline|scarlet|\bred\b/, name: "red", mid: [1, 0.12, 0.05], spark: [1, 0.45, 0.15], sparks: 0.55, smoke: 0.7 },
    { re: /green|mojave/, name: "green", mid: [0.25, 0.9, 0.2], spark: [0.75, 1, 0.35], sparks: 0.85, smoke: 0.75 },
    { re: /violet|purple/, name: "violet", mid: [0.62, 0.25, 1], spark: [0.8, 0.6, 1], sparks: 0.4, smoke: 0.65 },
    { re: /white lightning|metalstorm|skidmark|sparky/, name: "white", mid: [1, 0.96, 0.82], spark: [1, 0.95, 0.7], sparks: 0.9, smoke: 0.9 },
    { re: /black\s*powder|\bbp\b/, name: "black powder", mid: [1, 0.45, 0.05], spark: [1, 0.78, 0.25], sparks: 1, smoke: 1.05 }
  ];
  function pack(rule) {
    return {
      name: rule.name,
      core: [1, 0.98, 0.9],
      mid: rule.mid,
      spark: rule.spark,
      sparks: rule.sparks,
      smoke: rule.smoke
    };
  }
  var i;
  for (i = 0; i < rules.length; i++) {
    if (rules[i].re.test(blob)) return pack(rules[i]);
  }
  var suffix = /[A-O]\d+\s*([WTRG])\b/i.exec(des);
  if (suffix) {
    var byLetter = { W: rules[4], T: rules[0], R: rules[1], G: rules[2] };
    if (byLetter[suffix[1].toUpperCase()]) return pack(byLetter[suffix[1].toUpperCase()]);
  }
  var klass = /([A-O])\s*(\d+)/i.exec(des);
  var mfg = String(motor.manufacturer || "").toLowerCase();
  var letter = klass ? klass[1].toUpperCase() : "";
  var avg = klass ? parseInt(klass[2], 10) : 0;
  var estes = mfg.indexOf("estes") >= 0 || mfg.indexOf("quest") >= 0 || mfg === "" || mfg === "generic";
  var blackPowder = "ABCD".indexOf(letter) >= 0 || (letter === "E" && avg > 0 && avg <= 9);
  if (estes && blackPowder) return pack(rules[5]);
  return {
    name: "composite",
    core: [1, 1, 1],
    mid: [1, 0.82, 0.45],
    spark: [1, 0.9, 0.6],
    sparks: 0.12,
    smoke: 0.7
  };
};
