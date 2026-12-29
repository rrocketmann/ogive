/* Point-mass flight in the vertical plane of the wind.
   Thrust follows the body axis. On the intact rocket, off the ground and
   with the chute closed, the axial force is the axisymmetric potential
   field plus its boundary layer. The normal force still follows the
   Barrowman slope and the signed static margin: CP aft of the CG
   weathervanes, CP ahead of the CG (no fins) drives the nose off the
   airflow. A grounded rocket, an open chute, and a separated piece keep
   the handbook drag coefficient. Density is the standard atmosphere.
   The first time the rocket meets the ground, the flight stops. Pieces,
   boosters, and the canopy are not integrated past that contact.
   Ogive.liveFlight is the real-time 6DOF sibling. */
var Ogive = Ogive || {};

(function () {
  /* International Standard Atmosphere, altitude in meters above sea level.
     Sea level is 15 °C, 101325 Pa, 1.225 kg/m³. */
  function isa(altitude) {
    var h = Math.max(-500, altitude);
    var T = 288.15 - 0.0065 * Math.min(h, 11000);
    if (h > 11000) T = 216.65;
    var p = h <= 11000
      ? 101325 * Math.pow(T / 288.15, 9.80665 / (287.05287 * 0.0065))
      : 22632 * Math.exp(-9.80665 * (h - 11000) / (287.05287 * 216.65));
    var rho = p / (287.05287 * T);
    var sound = Math.sqrt(1.4 * 287.05287 * T);
    return { rho: rho, sound: sound, pressure: p, temp: T };
  }

  /* Axial coefficient from the potential solution. A non-finite field falls
     back to the handbook coefficient so one bad rocket does not stop the step. */
  function axialCd(rocket, speed, rho, sound, thrusting) {
    if (!Ogive.flowForces) return Ogive.dragCoefficient(rocket, speed, rho, sound, thrusting);
    var f = Ogive.flowForces(rocket, speed, rho, sound, thrusting);
    if (!f || !isFinite(f.cd)) return Ogive.dragCoefficient(rocket, speed, rho, sound, thrusting);
    return f.cd;
  }

  function recoveryDevices(rocket) {
    var list = [];
    function walk(part, stageIndex) {
      if (part.kind === "parachute" || part.kind === "streamer") {
        var area = part.kind === "parachute"
          ? Math.PI * Math.pow((part.diameter || 0) / 2, 2)
          : (part.stripLength || 0) * (part.stripWidth || 0);
        list.push({
          name: part.name,
          kind: part.kind,
          stageIndex: stageIndex,
          cd: part.cd || 0.75,
          area: area,
          diameter: part.diameter || 0,
          lineLength: part.lineLength || 0,
          deploy: part.deploy || "ejection",
          deployAltitude: part.deployAltitude || 0,
          deployDelay: part.deployDelay || 0
        });
      }
      (part.kids || []).forEach(function (k) { walk(k, stageIndex); });
    }
    rocket.stages.forEach(function (stage, i) { walk(stage, i); });
    return list;
  }

  function belongsTo(part, ancestor) {
    var p = part;
    while (p) {
      if (p === ancestor) return true;
      p = p.parent;
    }
    return false;
  }

  /* Parachute, shroud lines, and shock cord as written in the file.
     The opened joint is the aft face of the exterior part that holds the
     parachute, so a chute tied to a transition takes that transition and
     everything ahead of it, including the nose. A hollow transition that
     does not hold the chute still lets the charge through to the nose.
     A capped shoulder or a solid fill is a bulkhead and opens on its motor
     side. The motor tube itself never leaves: a chute inside it opens the
     tube's forward face and stays with the fin can. No shock cord means
     the ejected piece flies free. */
  Ogive.recoveryPlan = function (rocket) {
    var nose = null;
    var noseStage = 0;
    var chute = null;
    var cord = 0;
    var cordFound = false;
    function each(part, stageIndex, fn) {
      fn(part, stageIndex);
      (part.kids || []).forEach(function (kid) { each(kid, stageIndex, fn); });
    }
    (rocket.stages || []).forEach(function (stage, si) {
      each(stage, si, function (part, stageIndex) {
        if (!nose && part.kind === "nosecone") {
          nose = part;
          noseStage = stageIndex;
        }
        if (part.kind === "parachute" || part.kind === "streamer") {
          if (!chute || (part.diameter || 0) >= (chute.diameter || 0)) chute = part;
        }
        if (part.kind === "shockcord") {
          cordFound = true;
          if ((part.cordLength || 0) > cord) cord = part.cordLength || 0;
        }
      });
    });
    function blocks(part) {
      if (!part || part.kind !== "transition") return false;
      if (part.filled) return true;
      var fore = part.foreShoulder;
      var aft = part.aftShoulder;
      return !!((fore && fore.capped) || (aft && aft.capped));
    }
    /* Aft-most bulkhead on the nose's stage. The charge is behind it. */
    var plug = null;
    var stage = (rocket.stages || [])[noseStage] || null;
    if (stage) {
      var list = [];
      (rocket.exterior || []).forEach(function (p) {
        if (belongsTo(p, stage)) list.push(p);
      });
      var bi;
      for (bi = list.length - 1; bi >= 0; bi--) {
        if (blocks(list[bi])) { plug = list[bi]; break; }
      }
    }
    var noseFace = nose ? (nose.x || 0) + (nose.length || 0) : 0;
    function exteriorOf(part) {
      var p = part;
      while (p && p.parent && p.parent.kind !== "stage") p = p.parent;
      if (!p) return null;
      if (p.kind === "nosecone" || p.kind === "transition" || p.kind === "bodytube") return p;
      return null;
    }
    /* Forward face of the motor's airframe. The charge starts here. */
    var motorFore = Infinity;
    var motorExteriors = [];
    var mounts = (rocket.analysis && rocket.analysis.config && rocket.analysis.config.mounts) || [];
    mounts.forEach(function (mount) {
      if (!mount || !mount.part) return;
      if (stage && !belongsTo(mount.part, stage)) return;
      var tube = exteriorOf(mount.part);
      if (!tube) return;
      var fore = tube.x || 0;
      if (fore < motorFore) motorFore = fore;
      if (motorExteriors.indexOf(tube) < 0) motorExteriors.push(tube);
    });
    var bay = chute ? exteriorOf(chute) : null;
    var chuteInMotor = !!(bay && motorExteriors.indexOf(bay) >= 0);
    /* The charge runs forward from the motor. The first stop is the
       aft-most of the chute's bay and any bulkhead still ahead of the
       motor. A chute packed in the motor tube stops at that tube's
       forward face, and only when nothing else is in the way. */
    var stops = [];
    if (bay && !chuteInMotor) stops.push((bay.x || 0) + (bay.length || 0));
    if (plug) {
      var plugAft = (plug.x || 0) + (plug.length || 0);
      if (!(motorFore < 1e8) || plugAft <= motorFore + 1e-4) stops.push(plugAft);
    }
    if (chuteInMotor && !stops.length && motorFore < 1e8) stops.push(motorFore);
    var cut = noseFace;
    var si;
    for (si = 0; si < stops.length; si++) if (stops[si] > cut) cut = stops[si];
    if (motorFore < 1e8 && cut > motorFore + 1e-4) cut = motorFore;
    var noseOnly = Math.abs(cut - noseFace) < 1e-3;
    function owner(part) {
      return exteriorOf(part);
    }
    function onForward(part) {
      var ext = owner(part);
      if (!ext || ext.kind === "stage") return false;
      return (ext.x || 0) + (ext.length || 0) <= cut + 1e-4;
    }
    var noseMass = 0;
    var noseMoment = 0;
    (rocket.stages || []).forEach(function (st, si) {
      each(st, si, function (part) {
        if (part.kind === "stage" || !onForward(part)) return;
        var m = part.mass || 0;
        noseMass += m;
        noseMoment += m * (part.cg || 0);
      });
    });
    var noseCg = noseMass > 0 ? noseMoment / noseMass : (nose ? (nose.cg || 0) : 0);
    var tipX = nose ? (nose.x || 0) : 0;
    /* Nose-only hangs tip-up from the base. A longer ejected section hangs
       from the opened joint, so the nose tip is the lower end. */
    var pad = noseOnly
      ? Math.max(0.012, cut - noseCg)
      : Math.max(0.012, noseCg - tipX);
    var color = [0.86, 0.22, 0.12];
    if (chute && chute.appearance && chute.appearance.color) color = chute.appearance.color.slice();
    var diameter = chute && chute.kind === "parachute" ? (chute.diameter || 0) : (chute ? 0.15 : 0);
    var lineLength = chute ? (chute.lineLength || 0) : 0;
    var lineCount = chute ? (chute.lineCount || 6) : 6;
    if (lineCount < 3) lineCount = 6;
    var analysis = rocket.analysis || {};
    return {
      nose: nose,
      noseStage: noseStage,
      noseMass: noseMass,
      noseCg: noseCg,
      noseEnd: cut,
      noseOnly: noseOnly,
      pad: pad,
      tail: analysis.length || 0,
      cord: cordFound ? cord : 0,
      hasCord: cordFound && cord > 0,
      chute: chute,
      chuteOnNose: !!(chute && onForward(chute)),
      diameter: diameter,
      lineLength: lineLength,
      lineCount: lineCount,
      cd: chute ? (chute.cd || 0.75) : 0.75,
      color: color,
      kind: chute ? chute.kind : ""
    };
  };

  /* theta = 0 is nose-up. Positive theta, and positive omega, tip the nose
     toward +x. along is meters from the CG toward the nose. side is meters
     along d(nose)/dtheta = (cos theta, -sin theta). A normal force up on a
     tail that sits at negative rx (nose already leaning toward +x) has
     tau = -Jn * rx > 0, so the lean grows. Friction opposing +vx at that
     tail (rz < 0, Jt < 0) has tau = Jt * rz > 0, so travel topples it too. */
  function clampSpan(length, cgFromNose) {
    var L = Math.max(0.03, length || 0.03);
    var c = cgFromNose == null ? L * 0.55 : cgFromNose;
    if (c < 0.004) c = 0.004;
    if (c > L - 0.004) c = L - 0.004;
    return { length: L, cg: c };
  }

  /* Two round tubes. A shared end face is how the pieces leave the airframe,
     so that touch is not a hit. A tube that lies inside the other, or whose
     side crosses the other, is. n points from the body segment toward the
     nose segment. up picks the normal only when the axes coincide. */
  function tubeContact(a0, a1, b0, b1, rad, up) {
    function sub(p, q) { return [p[0] - q[0], p[1] - q[1], p[2] - q[2]]; }
    function add(p, q) { return [p[0] + q[0], p[1] + q[1], p[2] + q[2]]; }
    function mul(p, s) { return [p[0] * s, p[1] * s, p[2] * s]; }
    function dot(p, q) { return p[0] * q[0] + p[1] * q[1] + p[2] * q[2]; }
    function len(p) { return Math.hypot(p[0], p[1], p[2]); }
    function norm(p) {
      var L = len(p);
      return L < 1e-8 ? null : mul(p, 1 / L);
    }
    var u = sub(a1, a0);
    var v = sub(b1, b0);
    var lu = len(u);
    var lv = len(v);
    if (lu < 1e-5 || lv < 1e-5 || rad <= 0) return null;
    var ua = mul(u, 1 / lu);
    var ub = mul(v, 1 / lv);
    up = up || [0, 1, 0];
    if (Math.abs(dot(ua, ub)) > 0.985) {
      var w0 = sub(b0, a0);
      var w1 = sub(b1, a0);
      var along0 = dot(w0, ua);
      var along1 = dot(w1, ua);
      var perp = mul(add(sub(w0, mul(ua, along0)), sub(w1, mul(ua, along1))), 0.5);
      var pd = len(perp);
      if (pd >= rad) return null;
      var lo = Math.max(0, Math.min(along0, along1));
      var hi = Math.min(lu, Math.max(along0, along1));
      if (hi - lo < 0.004) return null;
      var pa = add(a0, mul(ua, (lo + hi) * 0.5));
      var n = norm(perp);
      if (!n) n = norm(up);
      else n = mul(n, -1);
      if (!n) return null;
      var pb = add(pa, perp);
      return { n: n, pen: rad - pd, surf: mul(add(pa, pb), 0.5) };
    }
    var w = sub(a0, b0);
    var a = dot(u, u);
    var b = dot(u, v);
    var c = dot(v, v);
    var d = dot(u, w);
    var e = dot(v, w);
    var D = a * c - b * b;
    var sN;
    var sD = D;
    var tN;
    var tD = D;
    if (D < 1e-12) {
      sN = 0;
      sD = 1;
      tN = e;
      tD = c;
    } else {
      sN = b * e - c * d;
      tN = a * e - b * d;
      if (sN < 0) {
        sN = 0;
        tN = e;
        tD = c;
      } else if (sN > sD) {
        sN = sD;
        tN = e + b;
        tD = c;
      }
    }
    if (tN < 0) {
      tN = 0;
      if (-d < 0) sN = 0;
      else if (-d > a) sN = sD;
      else { sN = -d; sD = a; }
    } else if (tN > tD) {
      tN = tD;
      if (-d + b < 0) sN = 0;
      else if (-d + b > a) sN = sD;
      else { sN = -d + b; sD = a; }
    }
    var sc = Math.abs(sN) < 1e-12 ? 0 : sN / sD;
    var tc = Math.abs(tN) < 1e-12 ? 0 : tN / tD;
    if (sc < 0) sc = 0;
    else if (sc > 1) sc = 1;
    if (tc < 0) tc = 0;
    else if (tc > 1) tc = 1;
    var sideA = sc > 0.02 && sc < 0.98;
    var sideB = tc > 0.02 && tc < 0.98;
    if (!sideA && !sideB) return null;
    var pa = add(a0, mul(u, sc));
    var pb = add(b0, mul(v, tc));
    var delta = sub(pa, pb);
    var dist = len(delta);
    if (dist >= rad) return null;
    var n = norm(delta);
    if (!n) n = norm(up);
    if (!n) return null;
    return { n: n, pen: rad - dist, surf: mul(add(pa, pb), 0.5) };
  }

  function capsuleContacts(theta, length, cgFromNose, radius) {
    var span = clampSpan(length, cgFromNose);
    var nose = span.cg;
    var tail = -(span.length - span.cg);
    var list = [
      { along: nose, side: 0 },
      { along: tail, side: 0 }
    ];
    /* The skin touches, not the centerline. A sample inside the tube
       props a leaned piece on its shoulder and the lean stops there. */
    var s = Math.sin(theta);
    if (Math.abs(s) >= 0.12 && radius > 0) {
      var side = radius * (s >= 0 ? 1 : -1);
      list = [
        { along: nose, side: side },
        { along: tail, side: side },
        { along: nose * 0.35 + tail * 0.65, side: side },
        { along: nose * 0.65 + tail * 0.35, side: side }
      ];
    }
    return list;
  }

  function pointOf(body, along, side) {
    var th = body.theta;
    var rx = along * Math.sin(th) + side * Math.cos(th);
    var rz = along * Math.cos(th) - side * Math.sin(th);
    return { rx: rx, rz: rz, x: body.x + rx, z: body.z + rz };
  }

  function lowestPoint(body) {
    var pts = capsuleContacts(body.theta, body.length, body.cgFromNose, body.radius || 0);
    var low = 1e9;
    var i;
    for (i = 0; i < pts.length; i++) {
      var p = pointOf(body, pts[i].along, pts[i].side);
      if (p.z < low) low = p.z;
    }
    return low;
  }

  /* The CG has to sit over the points that are actually on the ground.
     A tall tube on its tail is outside that base as soon as it leans by
     more than about its own radius, so the lean keeps growing. */
  function supportStable(body, groundZ) {
    var pts = capsuleContacts(body.theta, body.length, body.cgFromNose, body.radius || 0);
    var lo = 1e9;
    var hi = -1e9;
    var n = 0;
    var i;
    for (i = 0; i < pts.length; i++) {
      var p = pointOf(body, pts[i].along, pts[i].side);
      if (p.z > groundZ + 0.003) continue;
      n++;
      if (p.x < lo) lo = p.x;
      if (p.x > hi) hi = p.x;
    }
    if (!n) return false;
    /* Rim contacts already sit on the skin, so the margin is just
       compliance. A centerline end is the whole base disk. */
    var rim = Math.abs(Math.sin(body.theta)) >= 0.12;
    var r = rim ? 0.004 : Math.max(0.004, body.radius || 0);
    return body.x >= lo - r && body.x <= hi + r;
  }

  /* Sequential impulses on a flat line at groundZ. Gravity is applied by
     the caller before this runs, so a resting contact arrives with vn < 0
     and the normal impulse carries the weight. Position correction only
     removes penetration; it does not choose a rest angle. Velocities are
     left alone: the caller stops the body once the support is stable. */
  function capsuleStep(body, groundZ, dt) {
    var span = clampSpan(body.length, body.cgFromNose);
    var length = span.length;
    var cg = span.cg;
    var radius = body.radius || 0;
    var mass = Math.max(1e-4, body.mass || 0.03);
    var I = Math.max(1e-6, body.I || mass * length * length / 12);
    body.I = I;
    var mu = 0.6;
    var supported = false;
    var iter;
    var ci;
    for (iter = 0; iter < 6; iter++) {
      var contacts = capsuleContacts(body.theta, length, cg, radius);
      for (ci = 0; ci < contacts.length; ci++) {
        var c = contacts[ci];
        var p = pointOf(body, c.along, c.side);
        var pen = groundZ - p.z;
        var vn = body.vz - body.omega * p.rx;
        /* A point in the air is not a contact, even while it is falling.
           Otherwise the ground impulse catches a bounce and the rocket hangs. */
        if (p.z - groundZ > 0.02 && p.z + vn * dt > groundZ) continue;
        if (pen <= 1e-4 && vn >= -1e-4) continue;
        supported = true;
        var wN = 1 / mass + (p.rx * p.rx) / I;
        var e = vn < -1 ? 0.15 : 0;
        var Jn = vn < 0 ? -(1 + e) * vn / wN : 0;
        if (Jn < 0) Jn = 0;
        body.vz += Jn / mass;
        body.omega += (-Jn * p.rx) / I;
        var vt = body.vx + body.omega * p.rz;
        var wT = 1 / mass + (p.rz * p.rz) / I;
        var Jt = -vt / wT;
        var cap = mu * Jn;
        if (iter === 0 && cap < 1e-10 && pen > 0) cap = mu * mass * 9.80665 * Math.max(dt, 1e-4);
        if (Jt > cap) Jt = cap;
        else if (Jt < -cap) Jt = -cap;
        body.vx += Jt / mass;
        body.omega += (Jt * p.rz) / I;
      }
    }
    var fix = capsuleContacts(body.theta, length, cg, radius);
    for (ci = 0; ci < fix.length; ci++) {
      var c2 = fix[ci];
      var p2 = pointOf(body, c2.along, c2.side);
      var pen2 = groundZ - p2.z;
      if (pen2 <= 0.001) continue;
      supported = true;
      var wN2 = 1 / mass + (p2.rx * p2.rx) / I;
      var corr = Math.min(0.05, pen2 * 0.85);
      body.z += corr * (1 / mass) / wN2;
      body.theta += (-corr * p2.rx / I) / wN2;
    }
    if (body.omega > 30) body.omega = 30;
    else if (body.omega < -30) body.omega = -30;
    if (!isFinite(body.theta) || !isFinite(body.omega) || !isFinite(body.z) || !isFinite(body.vx) || !isFinite(body.vz)) {
      body.vx = 0;
      body.vz = 0;
      body.omega = 0;
      if (!isFinite(body.theta)) body.theta = 0;
      if (!isFinite(body.z)) body.z = groundZ;
    }
    var speed = Math.hypot(body.vx, body.vz);
    var stable = supportStable(body, groundZ);
    /* Quiet means the contact is holding the weight and the body has
       stopped. A clock does not settle it: a slow lean is still a fall. */
    var calm = supported && stable && speed < 0.05 && Math.abs(body.omega) < 0.05;
    if (calm) body.restTime = (body.restTime || 0) + dt;
    else body.restTime = 0;
    body.age = (body.age || 0) + dt;
    return { settled: (body.restTime || 0) > 0.35, supported: supported, stable: stable };
  }

  function normEvent(name) {
    return String(name || "").toLowerCase().replace(/[_\s-]/g, "");
  }

  function groupBurn(group) {
    var burn = 0;
    (group || []).forEach(function (m) {
      burn = Math.max(burn, (m.motor && m.motor.burn) || 0);
    });
    return burn;
  }

  function groupDelay(group) {
    var delay = null;
    (group || []).forEach(function (m) {
      if (!m.motor || m.motor.plugged || m.motor.delay == null) return;
      delay = delay == null ? m.motor.delay : Math.min(delay, m.motor.delay);
    });
    return delay;
  }

  /* Ignition and separation in burn order (bottom stage first).
     Automatic on the bottom stage is launch. Automatic above that is the
     ejection charge of the stage below, plus the mount's ignition delay.
     Separation defaults to this stage's own ejection. A time is null when
     the motor is plugged or the event is altitude or apogee.
     One motor group returns null so the single-stage burn clock stays as it was.
     ign, ignDelay, burn, and motorDelay are for a live flight that fires a
     charge early and reties the stages above it. The 2D integrator does not read them. */
  function stageSchedule(rocket, groups) {
    if (!groups || groups.length < 2) return null;
    var rows = [];
    var gi;
    for (gi = 0; gi < groups.length; gi++) {
      var group = groups[gi];
      var mount = group[0] || {};
      var stageIndex = mount.stageIndex != null ? mount.stageIndex : 0;
      var stage = (rocket.stages || [])[stageIndex] || {};
      var ignName = normEvent(mount.ignition || "automatic");
      var ignDelay = mount.ignitionDelay || 0;
      var below = gi > 0 ? rows[gi - 1] : null;
      var ignite = null;
      if (ignName !== "never") {
        if (ignName === "launch" || (ignName === "automatic" && gi === 0)) ignite = ignDelay;
        else if (ignName === "burnout") ignite = below && below.burnout != null ? below.burnout + ignDelay : null;
        else ignite = below && below.ejection != null ? below.ejection + ignDelay : null;
      }
      var burn = groupBurn(group);
      var burnout = ignite != null ? ignite + burn : null;
      var delay = groupDelay(group);
      var ejection = burnout != null && delay != null ? burnout + delay : null;
      rows.push({
        gi: gi,
        stageIndex: stageIndex,
        name: stage.name || ("stage " + stageIndex),
        ign: ignName,
        ignDelay: ignDelay,
        burn: burn,
        motorDelay: delay,
        ignite: ignite,
        burnout: burnout,
        ejection: ejection,
        sep: normEvent(stage.separation || "ejection") || "ejection",
        sepDelay: stage.separationDelay || 0,
        sepAlt: stage.separationAltitude != null ? stage.separationAltitude : 200,
        lit: false,
        spent: false
      });
    }
    rows.forEach(function (row, i) {
      row.separateAt = null;
      row.runtime = null;
      if (row.stageIndex === 0) return;
      var d = row.sepDelay || 0;
      var above = rows[i + 1];
      var sep = row.sep;
      if (sep === "never") return;
      if (sep === "launch") row.separateAt = d;
      else if (sep === "ignition") row.separateAt = row.ignite != null ? row.ignite + d : null;
      else if (sep === "burnout") row.separateAt = row.burnout != null ? row.burnout + d : null;
      else if (sep === "upperignition") row.separateAt = above && above.ignite != null ? above.ignite + d : null;
      else if (sep === "altitudeascending") row.runtime = "up";
      else if (sep === "altitudedescending") row.runtime = "down";
      else if (sep === "apogee") row.runtime = "apogee";
      else row.separateAt = row.ejection != null ? row.ejection + d : null;
    });
    return rows;
  }

  Ogive.simulate = function (rocket, options) {
    options = options || {};
    var analysis = rocket.analysis || Ogive.analyze(rocket, options.configId, 0.3);
    var cfg = analysis.config;
    var cond = options.conditions || (rocket.simulations[0] && rocket.simulations[0].conditions) || {
      rodLength: 1, rodAngle: 0, wind: 0, launchIntoWind: true, altitude: 0
    };

    var mounts = (cfg && cfg.mounts) ? cfg.mounts.slice() : [];
    var stageCount = rocket.stages.length || 1;
    /* Bottom stage burns first. */
    var order = [];
    for (var s = stageCount - 1; s >= 0; s--) order.push(s);

    var devices = recoveryDevices(rocket);
    var wind = options.wind != null ? options.wind : (cond.wind || 0);
    var rodLen = options.rodLength != null ? options.rodLength : (cond.rodLength || 0);
    var rodDeg = options.rodAngle != null ? options.rodAngle : (cond.rodAngle || 0);
    var into = cond.launchIntoWind !== false;
    var theta0 = (into ? -1 : 1) * rodDeg * Math.PI / 180;
    var ground = cond.altitude || 0;
    var g = 9.80665;

    var groups = order.map(function (stageIndex) {
      return mounts.filter(function (m) { return m.stageIndex === stageIndex; });
    }).filter(function (g) { return g.length; });

    if (!groups.length) {
      rocket.warnings.push("This configuration has no motor. The flight is a drop from the rod.");
      groups = [[]];
    }
    /* Null for one motor group, so Ash keeps the burnout clock below. */
    var schedule = stageSchedule(rocket, groups);
    var boosters = [];

    var dt = 0.002;
    var t = 0;
    var x = 0;
    var z = 0;
    var vx = 0;
    var vz = 0;
    var theta = theta0;
    var omega = 0;
    var thetaPrev = theta0;
    var contact = false;
    var contactAge = 0;
    var restTime = 0;
    var rocketLen = Math.max(0.05, analysis.length || 0.3);
    var launchCg = analysis.wetCg || rocketLen * 0.55;
    /* Launch CG is z = 0. The tail is below that, and the view seats the
       tail on the mesh when the sample altitude is 0. The contact plane is
       that tail height, so a vertical rocket meets the ground as the CG
       crosses z = 0. Do not arm it on the pad. */
    var groundZ = -(rocketLen - launchCg) * Math.cos(theta0);
    var sRod = 0;
    var onRod = rodLen > 0;
    var groupIndex = 0;
    var burnClock = null;
    var separated = {};
    var deployed = {};
    var canopy = [];
    var inflateFor = [];
    var chuteCdA = 0;
    var canopyNow = 0;
    var swayPhase = 0;
    var phase = "pad";
    var apogee = 0;
    var apogeeT = 0;
    var vmax = 0;
    var amax = 0;
    var vmaxT = 0;
    var samples = [];
    var events = [];
    var nextSample = 0;
    var seenAbove = false;
    var groundHit = false;

    /* First contact, not the later moment the rocket stops moving. */
    function markGround(x) {
      if (groundHit) return;
      groundHit = true;
      events.push({ t: t, name: "ground hit", detail: Math.abs(x).toFixed(1) + " m downrange" });
    }

    function stageAlive(index) {
      return !separated[index];
    }

    function structureMassCg() {
      var mass = 0;
      var moment = 0;
      var inertia = 0;
      (analysis.parts || []).forEach(function (p) {
        if (p.kind === "stage") return;
        var si = 0;
        for (var i = 0; i < rocket.stages.length; i++) {
          if (rocket.stages[i].name && p.stageName === rocket.stages[i].name) si = i;
        }
        /* Parts deep in the tree don't carry stageName. Use axial position. */
        var sx = p.x || 0;
        var stageIndex = 0;
        rocket.stages.forEach(function (st, i) {
          if (sx >= st.x - 1e-6 && sx <= st.x + st.length + 0.05) stageIndex = i;
        });
        if (p.stageName) {
          rocket.stages.forEach(function (st, i) { if (st.name === p.stageName) stageIndex = i; });
        }
        if (!stageAlive(stageIndex)) return;
        var m = p.mass || 0;
        mass += m;
        moment += m * (p.cg || 0);
        var arm = (p.cg || 0);
        inertia += m * arm * arm;
      });
      return { mass: mass, moment: moment, inertia: inertia };
    }

    /* Tag parts with the stage they belong to, once. */
    if (!rocket._staged) {
      function tag(part, index) {
        part.stageIndex = index;
        (part.kids || []).forEach(function (k) { tag(k, index); });
      }
      rocket.stages.forEach(function (st, i) { tag(st, i); });
      rocket._staged = true;
    }

    function massState(timeInBurn, burning) {
      var st = { mass: 0, moment: 0, inertia: 0 };
      (analysis.parts || []).forEach(function (p) {
        if (p.kind === "stage") return;
        if (!stageAlive(p.stageIndex || 0)) return;
        var m = p.mass || 0;
        st.mass += m;
        st.moment += m * (p.cg || 0);
      });
      var thrust = 0;
      var motorMass = 0;
      var motorMoment = 0;
      if (schedule) {
        schedule.forEach(function (row) {
          if (!stageAlive(row.stageIndex)) return;
          var live = row.lit && !row.spent;
          var spent = row.spent;
          groups[row.gi].forEach(function (mount) {
            var count = mount.count || 1;
            var sample = live
              ? Ogive.sampleCurve(mount.motor, Math.max(0, t - row.ignite))
              : { thrust: 0, mass: spent ? (mount.motor.mass1 || 0) : (mount.motor.mass0 || 0) };
            thrust += sample.thrust * count;
            var tube = mount.part;
            var aft = (tube.x || 0) + (tube.length || 0) + (mount.overhang || 0);
            var cg = aft - (mount.motor.cgFromAft || mount.motor.length / 2);
            motorMass += sample.mass * count;
            motorMoment += sample.mass * count * cg;
          });
        });
      } else if (burning && groups[groupIndex]) {
        groups[groupIndex].forEach(function (mount) {
          var sample = Ogive.sampleCurve(mount.motor, Math.max(0, timeInBurn));
          var count = mount.count || 1;
          thrust += sample.thrust * count;
          var mass = sample.mass * count;
          var cg = mount.aft - (mount.motor.cgFromAft || mount.motor.length / 2);
          /* Recompute aft from the live part, stored on the mount at analyze time. */
          var tube = mount.part;
          var aft = (tube.x || 0) + (tube.length || 0) + (mount.overhang || 0);
          cg = aft - (mount.motor.cgFromAft || mount.motor.length / 2);
          motorMass += mass;
          motorMoment += mass * cg;
          mount._aft = aft;
        });
      } else if (groups[groupIndex]) {
        /* Spent motors still aboard until the stage separates. */
        groups[groupIndex].forEach(function (mount) {
          if (!stageAlive(mount.stageIndex)) return;
          var mass = (mount.motor.mass1 || 0) * (mount.count || 1);
          var tube = mount.part;
          var aft = (tube.x || 0) + (tube.length || 0) + (mount.overhang || 0);
          var cg = aft - (mount.motor.cgFromAft || mount.motor.length / 2);
          motorMass += mass;
          motorMoment += mass * cg;
        });
      }
      /* Spent motors of earlier groups that are still attached.
         A multi-stage schedule already counted every group above. */
      if (!schedule) for (var gi = 0; gi < groupIndex; gi++) {
        groups[gi].forEach(function (mount) {
          if (!stageAlive(mount.stageIndex)) return;
          var mass = (mount.motor.mass1 || 0) * (mount.count || 1);
          var tube = mount.part;
          var aft = (tube.x || 0) + (tube.length || 0) + (mount.overhang || 0);
          var cg = aft - (mount.motor.cgFromAft || mount.motor.length / 2);
          motorMass += mass;
          motorMoment += mass * cg;
        });
      }
      var mass = st.mass + motorMass;
      var cg = mass > 0 ? (st.moment + motorMoment) / mass : analysis.wetCg;
      var inertia = mass * Math.pow(Math.max(analysis.length, 0.2), 2) / 12;
      return { mass: Math.max(mass, 0.001), cg: cg, thrust: thrust, inertia: inertia };
    }

    function burnDuration(group) {
      var burn = 0;
      group.forEach(function (m) { burn = Math.max(burn, m.motor.burn || 0); });
      return burn;
    }

    function activeDelay(group) {
      var delay = null;
      group.forEach(function (m) {
        if (m.motor.plugged || m.motor.delay == null) return;
        delay = delay == null ? m.motor.delay : Math.min(delay, m.motor.delay);
      });
      return delay;
    }

    var burning = groups[0] && groups[0].length > 0;
    if (schedule) {
      burning = schedule[0].ignite != null && schedule[0].ignite <= 1e-9;
      if (burning) schedule[0].lit = true;
    }
    burnClock = burning ? 0 : null;
    if (burning) {
      events.push({ t: 0, name: "ignition", detail: motorLabel(groups[0]) });
      phase = "boost";
    }

    function motorLabel(group) {
      return group.map(function (m) {
        var n = m.count > 1 ? m.count + "× " : "";
        return n + (m.motor.designation || "motor");
      }).join(", ");
    }

    var landed = false;
    var steps = 0;
    var maxSteps = 200000;

    function smooth(s) { return s * s * (3 - 2 * s); }

    var plan = Ogive.recoveryPlan(rocket);
    if (!plan.tail) plan.tail = analysis.length || 0;
    var pieces = null;

    /* A tumble keeps turning, so theta can pass through many revolutions.
       Pieces and the side-down check use the same direction, folded into
       one turn. A stable flight never leaves (-π, π], so this is a no-op. */
    function wrapAngle(a) {
      var w = a;
      while (w > Math.PI) w -= Math.PI * 2;
      while (w < -Math.PI) w += Math.PI * 2;
      return w;
    }

    function ejectionDue(time) {
      if (!plan.nose) return false;
      if (schedule) {
        var row = null;
        schedule.forEach(function (r) { if (r.stageIndex === plan.noseStage) row = r; });
        return !!(row && row.ejection != null && time >= row.ejection);
      }
      var owner = null;
      groups.forEach(function (g) {
        if (g[0] && g[0].stageIndex === plan.noseStage) owner = g;
      });
      if (!owner) return false;
      var delay = activeDelay(owner);
      if (delay == null) return false;
      var burnT = burnDuration(owner);
      var ignT = 0;
      for (var gi = 0; gi < groups.length; gi++) {
        if (groups[gi] === owner) break;
        ignT += burnDuration(groups[gi]);
      }
      return time >= ignT + burnT + delay;
    }

    function beginSplit() {
      var timeInBurn = burnClock == null ? 0 : burnClock;
      var state = massState(timeInBurn, burning);
      var noseM = Math.max(0.004, Math.min(plan.noseMass || 0.01, state.mass * 0.85));
      var bodyM = Math.max(0.004, state.mass - noseM);
      var bodyCg = (state.cg * state.mass - plan.noseCg * noseM) / bodyM;
      var alongX = Math.sin(theta);
      var alongZ = Math.cos(theta);
      var rel = 8;
      var total = noseM + bodyM;
      var tipX = plan.nose ? (plan.nose.x || 0) : 0;
      var noseLen = Math.max(0.03, plan.noseEnd - tipX);
      var noseFrom = plan.noseCg - tipX;
      if (noseFrom < 0.005) noseFrom = 0.005;
      if (noseFrom > noseLen - 0.005) noseFrom = noseLen - 0.005;
      var bodyLen = Math.max(0.03, plan.tail - plan.noseEnd);
      var bodyFrom = bodyCg - plan.noseEnd;
      if (bodyFrom < 0.005) bodyFrom = 0.005;
      if (bodyFrom > bodyLen - 0.005) bodyFrom = bodyLen - 0.005;
      var tubeR = analysis.radius || 0.012;
      var ang = wrapAngle(theta);
      function rigidPiece(px, pz, pvx, pvz, mass, len, fromNose) {
        return {
          x: px, z: pz, vx: pvx, vz: pvz,
          theta: ang,
          thetaPrev: ang,
          omega: omega,
          mass: mass,
          length: len,
          cgFromNose: fromNose,
          radius: tubeR,
          I: Math.max(1e-6, mass * len * len / 12),
          rigid: false,
          landed: false,
          restTime: 0,
          age: 0
        };
      }
      pieces = {
        noseCg: plan.noseCg,
        bodyCg: bodyCg,
        nose: rigidPiece(
          x + alongX * -(plan.noseCg - state.cg),
          z + alongZ * -(plan.noseCg - state.cg),
          vx + rel * alongX * (bodyM / total),
          vz + rel * alongZ * (bodyM / total),
          noseM, noseLen, noseFrom
        ),
        body: rigidPiece(
          x + alongX * -(bodyCg - state.cg),
          z + alongZ * -(bodyCg - state.cg),
          vx - rel * alongX * (noseM / total),
          vz - rel * alongZ * (noseM / total),
          bodyM, bodyLen, bodyFrom
        )
      };
      events.push({
        t: t,
        name: "ejection",
        detail: plan.cord > 0 ? ("shock cord " + plan.cord.toFixed(2) + " m") : "no shock cord"
      });
      phase = "descent";
    }

    function cordAttach() {
      var n = pieces.nose;
      var b = pieces.body;
      var nAx = Math.sin(n.theta);
      var nAz = Math.cos(n.theta);
      var bAx = Math.sin(b.theta);
      var bAz = Math.cos(b.theta);
      var nDist = Math.max(0, plan.noseEnd - pieces.noseCg);
      var bDist = Math.max(0, pieces.bodyCg - plan.noseEnd);
      return {
        ax: n.x - nAx * nDist,
        az: n.z - nAz * nDist,
        bx: b.x + bAx * bDist,
        bz: b.z + bAz * bDist
      };
    }

    function constrainCord() {
      if (!(plan.cord > 0)) return;
      var n = pieces.nose;
      var b = pieces.body;
      var a = cordAttach();
      var dx = a.ax - a.bx;
      var dz = a.az - a.bz;
      var dist = Math.hypot(dx, dz);
      if (dist <= plan.cord || dist < 1e-6) return;
      var ux = dx / dist;
      var uz = dz / dist;
      var excess = dist - plan.cord;
      var invN = n.landed ? 0 : 1 / n.mass;
      var invB = b.landed ? 0 : 1 / b.mass;
      var inv = invN + invB;
      if (inv < 1e-8) return;
      if (!n.landed) {
        n.x -= ux * excess * (invN / inv);
        n.z -= uz * excess * (invN / inv);
      }
      if (!b.landed) {
        b.x += ux * excess * (invB / inv);
        b.z += uz * excess * (invB / inv);
      }
      var rv = (n.vx - b.vx) * ux + (n.vz - b.vz) * uz;
      if (rv > 0) {
        var j = rv / inv;
        /* J = Δv * m. The nose is pulled toward the body, so its impulse
           is -j along the separation. Torque uses the joint, not the CG. */
        if (!n.landed) {
          n.vx -= j * invN * ux;
          n.vz -= j * invN * uz;
          if (n.I) {
            var nDist = Math.max(0, plan.noseEnd - pieces.noseCg);
            var nrx = -nDist * Math.sin(n.theta);
            var nrz = -nDist * Math.cos(n.theta);
            n.omega += ((-j * ux) * nrz - (-j * uz) * nrx) / n.I;
          }
        }
        if (!b.landed) {
          b.vx += j * invB * ux;
          b.vz += j * invB * uz;
          if (b.I) {
            var bDist = Math.max(0, pieces.bodyCg - plan.noseEnd);
            var brx = bDist * Math.sin(b.theta);
            var brz = bDist * Math.cos(b.theta);
            b.omega += ((j * ux) * brz - (j * uz) * brx) / b.I;
          }
        }
      }
    }

    /* The cord is slack once the pieces are near each other, so it does not
       stop the nose from settling inside the body. The tubes cannot share
       that volume. End faces may meet; that is how they left the airframe. */
    function separateCylinders() {
      if (!pieces) return;
      var n = pieces.nose;
      var b = pieces.body;
      var rad = (n.radius || 0) + (b.radius || 0) - 0.001;
      if (!(rad > 0.004)) return;
      function ends(p) {
        var dirx = Math.sin(p.theta);
        var dirz = Math.cos(p.theta);
        var nose = p.cgFromNose;
        var tail = p.length - p.cgFromNose;
        return [
          [p.x + dirx * nose, 0, p.z + dirz * nose],
          [p.x - dirx * tail, 0, p.z - dirz * tail]
        ];
      }
      var ne = ends(n);
      var be = ends(b);
      var hit = tubeContact(ne[0], ne[1], be[0], be[1], rad, [0, 0, 1]);
      if (!hit) return;
      var invN = n.landed ? 0 : 1 / n.mass;
      var invB = b.landed ? 0 : 1 / b.mass;
      var inv = invN + invB;
      if (inv < 1e-9) return;
      var pen = hit.pen > 0.04 ? 0.04 : hit.pen;
      var nx = hit.n[0];
      var nz = hit.n[2];
      if (!n.landed) {
        n.x += nx * pen * (invN / inv);
        n.z += nz * pen * (invN / inv);
      }
      if (!b.landed) {
        b.x -= nx * pen * (invB / inv);
        b.z -= nz * pen * (invB / inv);
      }
      if (n.landed && b.landed) return;
      var surf = hit.surf;
      function pointV(p) {
        var rx = surf[0] - p.x;
        var rz = surf[2] - p.z;
        return {
          rx: rx,
          rz: rz,
          vn: (p.vx + p.omega * rz) * nx + (p.vz - p.omega * rx) * nz
        };
      }
      var pn = pointV(n);
      var pb = pointV(b);
      var rv = pn.vn - pb.vn;
      if (rv >= -0.01) return;
      function rotK(p, arm) {
        var cr = nx * arm.rz - nz * arm.rx;
        return (cr * cr) / Math.max(1e-8, p.I || 1e-6);
      }
      var denom = (n.landed ? 0 : 1 / n.mass + rotK(n, pn)) + (b.landed ? 0 : 1 / b.mass + rotK(b, pb));
      if (denom < 1e-8) return;
      var J = -rv / denom;
      var cap = 6 * Math.min(n.mass, b.mass);
      if (J > cap) J = cap;
      function push(p, scale) {
        if (p.landed) return;
        var rx = surf[0] - p.x;
        var rz = surf[2] - p.z;
        var fx = scale * J * nx;
        var fz = scale * J * nz;
        p.vx += fx / p.mass;
        p.vz += fz / p.mass;
        p.omega += (fx * rz - fz * rx) / p.I;
      }
      push(n, 1);
      push(b, -1);
    }

    function deployDevices() {
      devices.forEach(function (dev, di) {
        if (deployed[di]) return;
        if (!stageAlive(dev.stageIndex)) return;
        var open = false;
        if (dev.deploy === "never") return;
        if (dev.deploy === "apogee") {
          open = seenAbove && vz < 0 && z < apogee - 0.5;
        } else if (dev.deploy === "altitude") {
          open = seenAbove && z <= dev.deployAltitude && vz < 0;
        } else if (schedule) {
          var row = null;
          schedule.forEach(function (r) { if (r.stageIndex === dev.stageIndex) row = r; });
          if (!row || row.ejection == null) return;
          open = t >= row.ejection + (dev.deployDelay || 0);
        } else {
          var delay = null;
          var ownerGroup = null;
          groups.forEach(function (g) {
            if (g[0] && g[0].stageIndex === dev.stageIndex) ownerGroup = g;
          });
          if (ownerGroup) delay = activeDelay(ownerGroup);
          if (delay == null) return;
          var burnT = burnDuration(ownerGroup);
          var ignT = 0;
          for (var gi = 0; gi < groups.length; gi++) {
            if (groups[gi] === ownerGroup) break;
            ignT += burnDuration(groups[gi]);
          }
          open = t >= ignT + burnT + delay + (dev.deployDelay || 0);
        }
        if (open) {
          deployed[di] = true;
          canopy[di] = 0;
          var vAir = Math.max(4, Math.hypot(vx - wind, vz));
          var diam = Math.sqrt(Math.max(0.02, (dev.area || 0.05) * 4 / Math.PI));
          inflateFor[di] = Math.max(0.28, Math.min(1.35, 5.5 * diam / vAir));
          events.push({
            t: t,
            name: dev.kind === "streamer" ? "streamer" : "parachute",
            detail: dev.name + " at " + z.toFixed(0) + " m"
          });
          phase = "descent";
        }
      });
    }

    function stageGeom(stageIndex) {
      var mass = 0;
      var moment = 0;
      var x0 = Infinity;
      var x1 = -Infinity;
      var radius = 0;
      (analysis.parts || []).forEach(function (p) {
        if (p.kind === "stage" || (p.stageIndex || 0) !== stageIndex) return;
        var m = p.mass || 0;
        mass += m;
        moment += m * (p.cg || 0);
        var a = p.x || 0;
        var b = a + (p.length || 0);
        if (a < x0) x0 = a;
        if (b > x1) x1 = b;
        radius = Math.max(radius, p.outerRadius || p.aftRadius || p.foreRadius || 0);
      });
      groups.forEach(function (g) {
        g.forEach(function (mount) {
          if (mount.stageIndex !== stageIndex) return;
          var tube = mount.part;
          var aft = (tube.x || 0) + (tube.length || 0) + (mount.overhang || 0);
          var motor = mount.motor;
          var cg = aft - (motor.cgFromAft || motor.length / 2);
          var mm = (motor.mass1 || 0) * (mount.count || 1);
          mass += mm;
          moment += mm * cg;
          var fore = aft - (motor.length || 0);
          if (fore < x0) x0 = fore;
          if (aft > x1) x1 = aft;
          radius = Math.max(radius, (motor.diameter || 0) / 2);
        });
      });
      var stage = (rocket.stages || [])[stageIndex];
      if (!isFinite(x0)) {
        x0 = stage ? stage.x || 0 : 0;
        x1 = stage ? x0 + (stage.length || 0.1) : x0 + 0.1;
      }
      if (x1 < x0 + 0.03) x1 = x0 + 0.03;
      if (!(radius > 0)) radius = analysis.radius || 0.012;
      var cg = mass > 1e-6 ? moment / mass : (x0 + x1) / 2;
      var length = x1 - x0;
      var fromNose = cg - x0;
      if (fromNose < 0.005) fromNose = 0.005;
      if (fromNose > length - 0.005) fromNose = length - 0.005;
      return {
        mass: Math.max(0.004, mass),
        cg: cg,
        length: length,
        cgFromNose: fromNose,
        radius: radius,
        drag: 0.75 * Math.PI * radius * radius
      };
    }

    /* The spent stage leaves with the parent's velocity. No separation
       impulse. The continuing rocket's CG moves to the mass that is left. */
    function dropStage(row) {
      if (!row || row.stageIndex === 0 || separated[row.stageIndex]) return;
      var timeInBurn = burnClock == null ? 0 : burnClock;
      var old = massState(timeInBurn, burning);
      var geom = stageGeom(row.stageIndex);
      var sTh = Math.sin(theta);
      var cTh = Math.cos(theta);
      var along = old.cg - geom.cg;
      var ox = sTh * along;
      var oz = cTh * along;
      var bx = x + ox;
      var bz = z + oz;
      var bvx = vx + omega * oz;
      var bvz = vz - omega * ox;
      separated[row.stageIndex] = true;
      var next = massState(timeInBurn, burning);
      var alongN = old.cg - next.cg;
      var nx = sTh * alongN;
      var nz = cTh * alongN;
      x += nx;
      z += nz;
      vx += omega * nz;
      vz -= omega * nx;
      boosters.push({
        stageIndex: row.stageIndex,
        axialCg: geom.cg,
        x: bx, z: bz, vx: bvx, vz: bvz,
        theta: theta, omega: omega,
        thetaPrev: theta,
        mass: geom.mass,
        length: geom.length,
        cgFromNose: geom.cgFromNose,
        radius: geom.radius,
        drag: geom.drag,
        I: Math.max(1e-6, geom.mass * geom.length * geom.length / 12),
        landed: false,
        rigid: false,
        restTime: 0,
        age: 0,
        apogee: bz,
        seenAbove: bz > 5
      });
      events.push({ t: t, name: "stage", detail: row.name + " separates" });
    }

    function syncBurn() {
      if (!schedule) return;
      /* The next step integrates at t+dt, so the burn clock and the
         events are judged against that, the same way burnClock += dt did. */
      var tNext = t + dt;
      var i;
      for (i = 0; i < schedule.length; i++) {
        var row = schedule[i];
        if (row.ignite == null || row.lit || tNext + 1e-12 < row.ignite) continue;
        row.lit = true;
        row.pendingDrop = true;
        if (!(i === 0 && row.ignite <= 1e-9)) {
          events.push({ t: t, name: "ignition", detail: motorLabel(groups[i]) });
        }
      }
      var active = -1;
      var latest = 0;
      for (i = 0; i < schedule.length; i++) {
        var rowB = schedule[i];
        if (!rowB.lit) continue;
        latest = i;
        if (rowB.burnout == null || tNext < rowB.burnout - 1e-12) active = i;
      }
      if (active >= 0) {
        groupIndex = active;
        burning = true;
        burnClock = tNext - schedule[active].ignite;
        if (!onRod && !contact) phase = "boost";
      } else if (schedule[latest] && schedule[latest].lit) {
        groupIndex = latest;
        burning = false;
        burnClock = schedule[latest].burnout != null ? schedule[latest].burnout - schedule[latest].ignite : 0;
      }
      for (i = 0; i < schedule.length; i++) {
        var rowS = schedule[i];
        if (!rowS.lit || rowS.spent || rowS.burnout == null || tNext + 1e-12 < rowS.burnout) continue;
        rowS.spent = true;
        events.push({ t: t, name: "burnout", detail: motorLabel(groups[i]) });
        if (groupIndex === i) burning = false;
      }
    }

    function applyDrops() {
      if (!schedule) return;
      schedule.forEach(function (row) {
        if (!row.pendingDrop) return;
        row.pendingDrop = false;
        var j;
        for (j = 0; j < row.gi; j++) dropStage(schedule[j]);
      });
      schedule.forEach(function (row) {
        if (row.stageIndex === 0 || separated[row.stageIndex]) return;
        var due = false;
        if (row.separateAt != null && t + dt >= row.separateAt - 1e-12) due = true;
        else if (row.runtime === "up" && vz > 0 && z >= row.sepAlt) due = true;
        else if (row.runtime === "down" && seenAbove && vz < 0 && z <= row.sepAlt) due = true;
        else if (row.runtime === "apogee" && seenAbove && vz < 0 && z < apogee - 0.5) due = true;
        if (due) dropStage(row);
      });
    }

    function stepBoosters() {
      if (!schedule || !boosters.length) return;
      boosters.forEach(function (b) {
        if (b.landed) return;
        devices.forEach(function (dev, di) {
          if (dev.stageIndex !== b.stageIndex || deployed[di]) return;
          if (dev.deploy === "never") return;
          var open = false;
          if (dev.deploy === "apogee") open = b.seenAbove && b.vz < 0 && b.z < b.apogee - 0.5;
          else if (dev.deploy === "altitude") open = b.seenAbove && b.z <= dev.deployAltitude && b.vz < 0;
          else {
            var row = null;
            schedule.forEach(function (r) { if (r.stageIndex === dev.stageIndex) row = r; });
            open = !!(row && row.ejection != null && t >= row.ejection + (dev.deployDelay || 0));
          }
          if (!open) return;
          deployed[di] = true;
          canopy[di] = 0;
          var vAir = Math.max(4, Math.hypot(b.vx - wind, b.vz));
          var diam = Math.sqrt(Math.max(0.02, (dev.area || 0.05) * 4 / Math.PI));
          inflateFor[di] = Math.max(0.28, Math.min(1.35, 5.5 * diam / vAir));
          events.push({
            t: t,
            name: dev.kind === "streamer" ? "streamer" : "parachute",
            detail: dev.name + " at " + b.z.toFixed(0) + " m"
          });
        });
        var cdA = b.drag;
        devices.forEach(function (dev, di) {
          if (dev.stageIndex !== b.stageIndex || !deployed[di]) return;
          var durI = inflateFor[di] || 0.6;
          canopy[di] = Math.min(1, (canopy[di] || 0) + dt / durI);
          var shaped = smooth(canopy[di]);
          var shock = canopy[di] < 0.35 ? 1.12 + 0.18 * (1 - canopy[di] / 0.35) : 1;
          cdA += (dev.cd || 0.75) * (dev.area || 0) * shaped * shock;
        });
        var atmB = isa(ground + b.z);
        var vax = b.vx - wind;
        var vaz = b.vz;
        var sp = Math.hypot(vax, vaz);
        var axB = 0;
        var azB = -g;
        if (!b.rigid && sp > 1e-4 && cdA > 0) {
          var dragF = 0.5 * atmB.rho * sp * sp * cdA;
          axB = -dragF * vax / (sp * b.mass);
          azB += -dragF * vaz / (sp * b.mass);
        }
        b.vx += axB * dt;
        b.vz += azB * dt;
        b.x += b.vx * dt;
        b.z += b.vz * dt;
        b.theta += (b.omega || 0) * dt;
        if (b.z > b.apogee) b.apogee = b.z;
        if (b.z > 5) b.seenAbove = true;
        /* A booster stops itself. The sustainer keeps flying until it
           meets the ground, and that contact is the flight's ground hit. */
        if (!b.landed && t > 0.05 && lowestPoint(b) <= 0) {
          b.landed = true;
          b.rigid = true;
          b.vx = 0;
          b.vz = 0;
          b.omega = 0;
        }
        b.thetaPrev = b.theta;
      });
    }

    function stagePoses() {
      var out = [];
      var i;
      for (i = 0; i < boosters.length; i++) {
        var b = boosters[i];
        out.push({
          stageIndex: b.stageIndex,
          separated: 1,
          x: b.x,
          y: 0,
          z: b.z,
          theta: b.theta,
          axialCg: b.axialCg
        });
      }
      return out;
    }

    function burnStageIndex() {
      if (!burning || !groups[groupIndex] || !groups[groupIndex][0]) return -1;
      var idx = groups[groupIndex][0].stageIndex;
      return idx == null ? 0 : idx;
    }

    function stepPieces() {
      if (schedule) {
        syncBurn();
        applyDrops();
      }
      stepBoosters();
      var n = pieces.nose;
      var b = pieces.body;
      var atm = isa(ground + Math.max(n.z, b.z));
      var radius = analysis.radius || 0.012;
      var small = 0.55 * Math.PI * radius * radius;
      var bodyShape = (analysis.refArea || small) * 0.8;
      var noseCdA = (plan.chuteOnNose ? chuteCdA : 0) + small;
      var bodyCdA = bodyShape + (plan.chuteOnNose ? 0 : chuteCdA);
      function accel(p, cdA) {
        var vax = p.vx - wind;
        var vaz = p.vz;
        var sp = Math.hypot(vax, vaz);
        var axD = 0;
        var azD = -g;
        if (sp > 1e-4 && cdA > 0) {
          var q = 0.5 * atm.rho * sp * sp;
          var D = q * cdA;
          axD = -D * vax / (sp * p.mass);
          azD += -D * vaz / (sp * p.mass);
        }
        return { ax: axD, az: azD, speed: sp };
      }
      /* Once a piece is on the ground the lines are slack. Chute drag and
         the hang torque stop, and the capsule carries the weight. */
      var na = accel(n, n.landed || n.rigid ? 0 : noseCdA);
      var ba = accel(b, b.landed || b.rigid ? 0 : bodyCdA);
      function coast(p, a) {
        if (p.landed) return;
        if (!p.rigid) {
          var drag = accel(p, p === n ? small : bodyShape);
          p.vx += drag.ax * dt;
          p.vz += drag.az * dt;
        } else {
          p.vx += a.ax * dt;
          p.vz += a.az * dt;
          p.omega *= Math.max(0, 1 - 0.05 * dt);
        }
        p.x += p.vx * dt;
        p.z += p.vz * dt;
        if (p.rigid) p.theta += p.omega * dt;
      }
      if (!n.rigid && !n.landed) {
        n.vx += na.ax * dt;
        n.vz += na.az * dt;
        n.x += n.vx * dt;
        n.z += n.vz * dt;
      } else coast(n, accel(n, small));
      if (!b.rigid && !b.landed) {
        b.vx += ba.ax * dt;
        b.vz += ba.az * dt;
        b.x += b.vx * dt;
        b.z += b.vz * dt;
      } else coast(b, accel(b, bodyShape));
      var pass;
      for (pass = 0; pass < 6; pass++) {
        constrainCord();
        separateCylinders();
      }
      /* Piece altitudes are the CG. The view puts that CG at sample z, so
         the contact line is z = 0 (the lower end, not the launch-CG plane
         used by the intact rocket). */
      function armPiece(p) {
        if (p.landed || p.rigid || t <= 0.05) return;
        if (lowestPoint(p) > 0) return;
        p.rigid = true;
        markGround(p.x);
        p.omega = (p.theta - p.thetaPrev) / dt;
        p.restTime = 0;
        p.age = 0;
      }
      armPiece(n);
      armPiece(b);
      separateCylinders();
      /* Each piece pitches from its own CP. A fin can has the CP aft of
         the CG and turns into the wind. A nose or a transition has the CP
         ahead and diverges until the shrouds hold it. The canopy force is
         already in the linear drag; its moment is taken at the opened
         joint, so that joint rises and the load hangs under it. */
      var noseFinned = false;
      var bodyFinned = false;
      if ((analysis.finFront || 0) > 0) {
        var finParts = analysis.parts || [];
        var fi;
        for (fi = 0; fi < finParts.length; fi++) {
          var finPart = finParts[fi];
          if (finPart.kind !== "trapezoidfinset" && finPart.kind !== "ellipticalfinset" && finPart.kind !== "freeformfinset") continue;
          if ((finPart.finCp || finPart.x || 0) < plan.noseEnd - 1e-3) noseFinned = true;
        }
        bodyFinned = !noseFinned;
      }
      function pitchPiece(p, finned, chuteA, jointAlong) {
        if (p.landed || p.rigid) return;
        var vax = p.vx - wind;
        var vaz = p.vz;
        var sp = Math.hypot(vax, vaz);
        if (sp > 0.05 && p.I) {
          var bx = Math.sin(p.theta);
          var bz = Math.cos(p.theta);
          var sx = Math.cos(p.theta);
          var sz = -Math.sin(p.theta);
          var vAlong = vax * bx + vaz * bz;
          var vSide = vax * sx + vaz * sz;
          var qDyn = 0.5 * atm.rho * sp * sp;
          var len = Math.max(0.03, p.length || 0.1);
          var cpAft = finned ? 0.32 * len : -0.15 * len;
          var cnaP = finned ? Math.max(4, Math.min(12, analysis.cna || 8)) : 2;
          var areaN = len * radius * 2;
          var vn = Math.abs(vSide);
          var alpha = Math.atan2(vn, Math.max(0.4, vAlong));
          if (alpha > 1.2) alpha = 1.2;
          /* Past about 30° the fin is stalled. A linear CNa would flip a
             load that is hanging under a canopy. */
          var alphaUse = alpha > 0.5 ? 0.5 * (0.5 / alpha) : alpha;
          if (vn > 0.02 && alphaUse > 0) {
            var Fn = qDyn * areaN * cnaP * alphaUse / vn;
            var fSide = -vSide * Fn;
            var alongCp = -cpAft;
            var rx = alongCp * bx;
            var rz = alongCp * bz;
            p.omega += (fSide * sx * rz - fSide * sz * rx) / p.I * dt;
          }
          if (chuteA > 0) {
            var Dc = qDyn * chuteA;
            var Fx = -Dc * vax / sp;
            var Fz = -Dc * vaz / sp;
            var jx = jointAlong * bx;
            var jz = jointAlong * bz;
            p.omega += (Fx * jz - Fz * jx) / p.I * dt;
          }
        }
        p.omega *= Math.max(0, 1 - 1.2 * dt);
        if (p.omega > 12) p.omega = 12;
        else if (p.omega < -12) p.omega = -12;
        p.theta += p.omega * dt;
      }
      var noseJoint = pieces.noseCg - plan.noseEnd;
      var bodyJoint = pieces.bodyCg - plan.noseEnd;
      var noseChute = !n.landed && !n.rigid && plan.chuteOnNose ? chuteCdA : 0;
      var bodyChute = !b.landed && !b.rigid && !plan.chuteOnNose ? chuteCdA : 0;
      pitchPiece(n, noseFinned, noseChute, noseJoint);
      pitchPiece(b, bodyFinned, bodyChute, bodyJoint);
      n.thetaPrev = n.theta;
      b.thetaPrev = b.theta;

      var track = plan.chuteOnNose ? n : b;
      x = track.x;
      z = track.z;
      vx = track.vx;
      vz = track.vz;
      theta = track.theta;
      deployDevices();
      if (n.z > apogee) { apogee = n.z; apogeeT = t; }
      if (b.z > apogee) { apogee = b.z; apogeeT = t; }
      var spN = Math.hypot(n.vx, n.vz);
      var spB = Math.hypot(b.vx, b.vz);
      if (spN > vmax) { vmax = spN; vmaxT = t; }
      if (spB > vmax) { vmax = spB; vmaxT = t; }
      if (z > 5) seenAbove = true;
      phase = "descent";
      /* The first piece to meet the ground stops the nose, the body, and
         any booster. Nothing keeps rolling or hanging after that. */
      if (n.rigid || b.rigid) endFlight(n.rigid ? n.x : b.x);

      if (t + 1e-9 >= nextSample) {
        swayPhase += canopyNow > 0 ? 0.02 : 0;
        var swayAmp = Math.max(0.08, (plan.diameter || 0.3) * 0.22);
        var sway = canopyNow > 0
          ? Math.sin(swayPhase * 1.7) * swayAmp * canopyNow * Math.exp(-swayPhase * 0.1)
          : 0;
        samples.push({
          t: t, x: x, z: z, vx: vx, vz: vz, speed: Math.hypot(vx, vz),
          theta: theta, thrust: 0, mass: n.mass + b.mass,
          ax: plan.chuteOnNose ? na.ax : ba.ax,
          az: plan.chuteOnNose ? na.az : ba.az,
          accel: Math.hypot(plan.chuteOnNose ? na.ax : ba.ax, plan.chuteOnNose ? na.az : ba.az),
          phase: phase, cd: 0, canopy: canopyNow, sway: sway,
          separated: 1,
          noseX: n.x, noseZ: n.z, noseTheta: n.theta,
          bodyX: b.x, bodyZ: b.z, bodyTheta: b.theta,
          stages: stagePoses(),
          burnStage: -1
        });
        nextSample += 0.02;
      }
      t += dt;
    }

    /* Touchdown ends the flight. A booster still in the air stops with
       the sustainer; it does not keep a clock running on the ground. */
    function endFlight(whereX) {
      if (landed) return;
      vx = 0;
      vz = 0;
      omega = 0;
      if (pieces) {
        pieces.nose.vx = 0; pieces.nose.vz = 0; pieces.nose.omega = 0; pieces.nose.landed = true;
        pieces.body.vx = 0; pieces.body.vz = 0; pieces.body.omega = 0; pieces.body.landed = true;
      }
      var bi;
      for (bi = 0; bi < boosters.length; bi++) {
        boosters[bi].landed = true;
        boosters[bi].vx = 0;
        boosters[bi].vz = 0;
        boosters[bi].omega = 0;
      }
      landed = true;
      phase = "landed";
      nextSample = t;
      events.push({ t: t, name: "landing", detail: Math.abs(whereX || 0).toFixed(1) + " m downrange" });
    }

    while (steps < maxSteps && t < 600) {
      if (landed) break;
      steps++;
      chuteCdA = 0;
      canopyNow = 0;
      for (var ci = 0; ci < devices.length; ci++) {
        if (!deployed[ci]) continue;
        if (schedule && separated[devices[ci].stageIndex]) continue;
        var dur = inflateFor[ci] || 0.6;
        canopy[ci] = Math.min(1, (canopy[ci] || 0) + dt / dur);
        var shaped = smooth(canopy[ci]);
        /* Opening shock for the first third of inflation, then the steady Cd. */
        var shock = canopy[ci] < 0.35 ? 1.12 + 0.18 * (1 - canopy[ci] / 0.35) : 1;
        var devC = devices[ci];
        chuteCdA += (devC.cd || 0.75) * (devC.area || 0) * shaped * shock;
        if (shaped > canopyNow) canopyNow = shaped;
      }
      if (!pieces && ejectionDue(t)) beginSplit();
      if (pieces) {
        stepPieces();
        continue;
      }
      var timeInBurn = burnClock == null ? 0 : burnClock;
      var state = massState(timeInBurn, burning && !contact);
      var atm = isa(ground + z);
      var vax = vx - wind;
      var vaz = vz;
      var speed = Math.hypot(vax, vaz);
      var thrusting = !contact && burning && state.thrust > 0.05;
      /* Closed chute, off the ground: axial force from the flow field.
         Handbook Cd stays for a grounded airframe. The chute branch below
         does not use this coefficient. */
      var cd = (!contact && chuteCdA === 0)
        ? axialCd(rocket, speed, atm.rho, atm.sound, thrusting)
        : Ogive.dragCoefficient(rocket, speed, atm.rho, atm.sound, thrusting && chuteCdA === 0);
      var q = 0.5 * atm.rho * speed * speed;
      var area = analysis.refArea || 1e-4;
      /* Nose direction in the vertical plane. The weathercock branch
         applies thrust along it. Contact does not. */
      var bx = Math.sin(theta);
      var by = Math.cos(theta);
      var ax;
      var az;

      if (contact) {
        endFlight(x);
        ax = 0;
        az = 0;
      } else if (chuteCdA > 0) {
        var spd = speed + 1e-6;
        var D = q * chuteCdA;
        ax = spd > 0 ? -D * vax / spd / state.mass : 0;
        az = (spd > 0 ? -D * vaz / spd / state.mass : 0) - g;
        /* Drag stays on the velocity, through the CG, so the path and the
           apogee do not move. The same force acts at the shroud joint, and
           that moment is what hangs the airframe. */
        if (canopyNow > 0.15 && state.mass > 0) {
          var FxC = -D * vax / spd;
          var FzC = -D * vaz / spd;
          var alongJ = (state.cg || 0) - plan.noseEnd;
          var jx = alongJ * Math.sin(theta);
          var jz = alongJ * Math.cos(theta);
          var Ihang = Math.max(1e-6, state.mass * rocketLen * rocketLen / 12);
          omega += (FxC * jz - FzC * jx) / Ihang * dt;
          omega *= Math.max(0, 1 - 1.2 * dt);
          if (omega > 12) omega = 12;
          else if (omega < -12) omega = -12;
          theta += omega * dt;
        }
        phase = "descent";
      } else if (onRod) {
        var along = state.thrust - (q * area * cd * (speed > 0.2 ? 1 : 0)) - state.mass * g * Math.cos(theta0);
        /* Gravity component along a rod tilted toward -X (theta0 negative):
           rod direction is (sin theta0, cos theta0). Gravity is (0, -g).
           Component of weight along the outward rod is -g * cos(theta0), so
           acceleration along the rod is (thrust - drag)/m - g*cos(theta0). */
        var aRod = state.thrust / state.mass - (q * area * cd) / state.mass * (sRod > 0 ? 1 : 0) - g * Math.cos(theta0);
        if (aRod < 0 && sRod <= 0) aRod = 0;
        ax = aRod * Math.sin(theta0);
        az = aRod * Math.cos(theta0);
        theta = theta0;
        phase = sRod > 0 ? "rod" : "pad";
      } else {
        var signAx = (vax * bx + vaz * by) >= 0 ? 1 : -1;
        var Fax = state.thrust - q * area * cd * signAx;
        ax = Fax * bx / state.mass;
        az = Fax * by / state.mass - g;
        var gamma = speed > 0.8 ? Math.atan2(vax, vaz) : theta;
        /* Positive margin matches the old clamped lever and pulls theta
           onto gamma. Negative margin reflects that, so the angle of
           attack grows, and the rate is capped at a tumble. */
        var margin = (analysis.cp || 0) - state.cg;
        var lever = Math.max(0.01, margin);
        var target = gamma;
        if (margin < 0) {
          lever = margin;
          target = 2 * theta - gamma;
        }
        var cna = Math.max(2, analysis.cna || 10);
        var tau = state.inertia * Math.max(speed, 2) / (q * area * cna * lever * lever + 0.02);
        tau = Math.max(0.04, Math.min(1.5, tau));
        var pitchStep = (target - theta) * Math.min(1, dt / tau);
        if (margin < 0) {
          var pitchCap = 12 * dt;
          if (pitchStep > pitchCap) pitchStep = pitchCap;
          else if (pitchStep < -pitchCap) pitchStep = -pitchCap;
        }
        theta += pitchStep;
        phase = thrusting ? "boost" : "coast";
      }

      var aMag = Math.hypot(ax, az);
      if (!contact) {
        if (aMag > amax && phase !== "descent") amax = aMag;
        vx += ax * dt;
        vz += az * dt;
        x += vx * dt;
        z += vz * dt;
        if (onRod) {
          sRod += Math.hypot(vx, vz) * dt;
          /* Keep the CG on the rod line. */
          x = sRod * Math.sin(theta0);
          z = sRod * Math.cos(theta0);
          var vAlong = vx * Math.sin(theta0) + vz * Math.cos(theta0);
          if (vAlong < 0 && sRod <= 0) {
            vAlong = 0;
            sRod = 0;
            x = 0;
            z = 0;
          }
          vx = vAlong * Math.sin(theta0);
          vz = vAlong * Math.cos(theta0);
          if (sRod >= rodLen && vAlong > 0) {
            onRod = false;
            events.push({ t: t, name: "rod clear", detail: sRod.toFixed(2) + " m" });
          }
        }
        if (!onRod && vz < 0 && t > 0.2 && (apogee > 0.4 || seenAbove)) {
          var probe = {
            x: x, z: z, theta: theta,
            length: rocketLen, cgFromNose: state.cg,
            radius: analysis.radius || 0.012
          };
          if (lowestPoint(probe) <= groundZ + 1e-4) {
            contact = true;
            markGround(x);
            endFlight(x);
          }
        }
      }
      thetaPrev = theta;

      var sp = Math.hypot(vx, vz);
      if (sp > vmax) { vmax = sp; vmaxT = t; }
      if (z > apogee) { apogee = z; apogeeT = t; }
      if (z > 5) seenAbove = true;

      /* Burnout and staging. One motor group keeps this clock so a
         single-stage flight does not move. Several groups follow the
         file: the next motor waits for its ignition event, and the
         lower stage leaves on its separation event. */
      if (schedule) {
        syncBurn();
        deployDevices();
        applyDrops();
        stepBoosters();
      } else if (burning) {
        burnClock += dt;
        var dur = burnDuration(groups[groupIndex]);
        if (burnClock >= dur) {
          burning = false;
          events.push({ t: t, name: "burnout", detail: motorLabel(groups[groupIndex]) });
          var finishedStage = groups[groupIndex][0] ? groups[groupIndex][0].stageIndex : null;
          var next = groups[groupIndex + 1];
          if (next && next.length) {
            if (finishedStage != null) separated[finishedStage] = true;
            groupIndex += 1;
            burning = true;
            burnClock = 0;
            events.push({ t: t, name: "stage", detail: "ignition " + motorLabel(next) });
          }
        }
      }

      if (!schedule) deployDevices();

      if (t + 1e-9 >= nextSample) {
        swayPhase += canopyNow > 0 ? 0.02 : 0;
        var swayAmp = 0;
        devices.forEach(function (dev) {
          if ((dev.diameter || 0) * 0.22 > swayAmp) swayAmp = dev.diameter * 0.22;
        });
        if (swayAmp < 0.04) swayAmp = 0.08;
        var sway = canopyNow > 0
          ? Math.sin(swayPhase * 1.7) * swayAmp * canopyNow * Math.exp(-swayPhase * 0.1)
          : 0;
        samples.push({
          t: t, x: x, z: z, vx: vx, vz: vz, speed: sp,
          theta: theta, thrust: state.thrust, mass: state.mass,
          ax: ax, az: az, accel: aMag, phase: phase, cd: cd,
          canopy: canopyNow, sway: sway,
          separated: 0,
          noseX: x, noseZ: z, noseTheta: theta,
          bodyX: x, bodyZ: z, bodyTheta: theta,
          stages: stagePoses(),
          burnStage: burnStageIndex()
        });
        nextSample += 0.02;
      }
      t += dt;
    }

    if (!landed) {
      phase = "stopped";
      events.push({ t: t, name: "stopped", detail: "time limit" });
      if (samples.length) samples[samples.length - 1].phase = "stopped";
    }

    var descentSamples = [];
    for (var di = 0; di < samples.length; di++) {
      if (samples[di].phase === "descent") descentSamples.push(-samples[di].vz);
    }
    var descent = 0;
    if (descentSamples.length) {
      var lo = Math.min(descentSamples.length - 1, Math.floor(descentSamples.length * 0.35));
      var hi = Math.max(lo, Math.floor(descentSamples.length * 0.7));
      var sum = 0;
      for (var dj = lo; dj <= hi; dj++) sum += descentSamples[dj];
      descent = sum / (hi - lo + 1);
    }

    var range = x;
    if (pieces) range = plan.chuteOnNose ? pieces.nose.x : pieces.body.x;

    return {
      engine: "ogive",
      apogee: apogee,
      apogeeTime: apogeeT,
      maxSpeed: vmax,
      maxSpeedTime: vmaxT,
      maxAccel: amax,
      flightTime: t,
      range: range,
      descentRate: descent,
      samples: samples,
      events: events,
      wind: wind,
      rodLength: rodLen,
      rodAngle: rodDeg,
      theta0: theta0,
      motors: groups.map(motorLabel),
      recovery: {
        diameter: plan.diameter,
        lineLength: plan.lineLength,
        lineCount: plan.lineCount,
        cord: plan.cord,
        chuteOnNose: plan.chuteOnNose ? 1 : 0,
        noseOnly: plan.noseOnly ? 1 : 0,
        color: plan.color,
        kind: plan.kind
      },
      sections: pieces ? {
        noseCg: pieces.noseCg,
        bodyCg: pieces.bodyCg,
        noseEnd: plan.noseEnd,
        tail: plan.tail,
        cord: plan.cord,
        chuteOnNose: plan.chuteOnNose ? 1 : 0
      } : null,
      warnings: rocket.warnings.slice(),
      contactSettled: true
    };
  };

  /* Real-time 6DOF. World axes match the view: X downrange, Y up, Z lateral.
     Body +Y is the nose. Quaternion (w, x, y, z) is the Three.js one, so an
     upright rocket is the identity and a positive rotation about body Z
     tips the nose toward -X. */
  Ogive.liveFlight = function (rocket, options) {
    options = options || {};
    var analysis = rocket.analysis || Ogive.analyze(rocket, options.configId, 0.3);
    var cfg = analysis.config;
    var cond = options.conditions || (rocket.simulations[0] && rocket.simulations[0].conditions) || {
      rodLength: 1, rodAngle: 0, wind: 0, launchIntoWind: true, altitude: 0
    };
    var mounts = (cfg && cfg.mounts) ? cfg.mounts.slice() : [];
    var stageCount = rocket.stages.length || 1;
    var order = [];
    var s;
    for (s = stageCount - 1; s >= 0; s--) order.push(s);
    var devices = recoveryDevices(rocket);
    var plan = Ogive.recoveryPlan(rocket);
    if (!plan.tail) plan.tail = analysis.length || 0;
    var wind = options.wind != null ? options.wind : (cond.wind || 0);
    var rodLen = options.rodLength != null ? options.rodLength : (cond.rodLength || 0);
    var rodDeg = options.rodAngle != null ? options.rodAngle : (cond.rodAngle || 0);
    var into = cond.launchIntoWind !== false;
    var theta0 = (into ? -1 : 1) * rodDeg * Math.PI / 180;
    var ground = cond.altitude || 0;
    var g = 9.80665;
    var groups = order.map(function (stageIndex) {
      return mounts.filter(function (m) { return m.stageIndex === stageIndex; });
    }).filter(function (g) { return g.length; });
    if (!groups.length) groups = [[]];
    var schedule = stageSchedule(rocket, groups);

    if (!rocket._staged) {
      function tag(part, index) {
        part.stageIndex = index;
        (part.kids || []).forEach(function (k) { tag(k, index); });
      }
      rocket.stages.forEach(function (st, i) { tag(st, i); });
      rocket._staged = true;
    }

    var flight = {
      engine: "ogive",
      live: true,
      apogee: 0,
      apogeeTime: 0,
      maxSpeed: 0,
      maxSpeedTime: 0,
      maxAccel: 0,
      flightTime: 0,
      range: 0,
      descentRate: 0,
      samples: [],
      events: [],
      wind: wind,
      rodLength: rodLen,
      rodAngle: rodDeg,
      theta0: theta0,
      motors: groups.map(motorLabel),
      recovery: {
        diameter: plan.diameter,
        lineLength: plan.lineLength,
        lineCount: plan.lineCount,
        cord: plan.cord,
        chuteOnNose: plan.chuteOnNose ? 1 : 0,
        noseOnly: plan.noseOnly ? 1 : 0,
        noseEnd: plan.noseEnd,
        color: plan.color,
        kind: plan.kind
      },
      sections: {
        noseCg: plan.noseCg,
        bodyCg: analysis.wetCg || plan.noseCg,
        noseEnd: plan.noseEnd,
        tail: plan.tail,
        cord: plan.cord,
        chuteOnNose: plan.chuteOnNose ? 1 : 0,
        noseOnly: plan.noseOnly ? 1 : 0
      },
      warnings: (rocket.warnings || []).slice()
    };

    var st;
    var descentSum = 0;
    var descentN = 0;

    function motorLabel(group) {
      return group.map(function (m) {
        var n = m.count > 1 ? m.count + "× " : "";
        return n + (m.motor.designation || "motor");
      }).join(", ");
    }

    function clamp(v, a, b) { return Math.max(a, Math.min(b, v)); }
    function hypot3(v) { return Math.hypot(v[0], v[1], v[2]); }

    function qmul(a, b) {
      return [
        a[0] * b[0] - a[1] * b[1] - a[2] * b[2] - a[3] * b[3],
        a[0] * b[1] + a[1] * b[0] + a[2] * b[3] - a[3] * b[2],
        a[0] * b[2] - a[1] * b[3] + a[2] * b[0] + a[3] * b[1],
        a[0] * b[3] + a[1] * b[2] - a[2] * b[1] + a[3] * b[0]
      ];
    }
    function qnorm(q) {
      var n = Math.hypot(q[0], q[1], q[2], q[3]) || 1;
      q[0] /= n; q[1] /= n; q[2] /= n; q[3] /= n;
      return q;
    }
    function qrot(q, v) {
      var x = v[0], y = v[1], z = v[2];
      var qx = q[1], qy = q[2], qz = q[3], qw = q[0];
      var tx = 2 * (qy * z - qz * y);
      var ty = 2 * (qz * x - qx * z);
      var tz = 2 * (qx * y - qy * x);
      return [
        x + qw * tx + (qy * tz - qz * ty),
        y + qw * ty + (qz * tx - qx * tz),
        z + qw * tz + (qx * ty - qy * tx)
      ];
    }
    function qrotInv(q, v) {
      return qrot([q[0], -q[1], -q[2], -q[3]], v);
    }
    function qstep(q, omega, dt) {
      var dq = qmul(q, [1, omega[0] * dt * 0.5, omega[1] * dt * 0.5, omega[2] * dt * 0.5]);
      q[0] = dq[0]; q[1] = dq[1]; q[2] = dq[2]; q[3] = dq[3];
      qnorm(q);
    }
    function cross(a, b) {
      return [
        a[1] * b[2] - a[2] * b[1],
        a[2] * b[0] - a[0] * b[2],
        a[0] * b[1] - a[1] * b[0]
      ];
    }
    function rodQuat() {
      var half = -theta0 * 0.5;
      return [Math.cos(half), 0, 0, Math.sin(half)];
    }

    function burnDuration(group) {
      var burn = 0;
      group.forEach(function (m) { burn = Math.max(burn, m.motor.burn || 0); });
      return burn;
    }
    function activeDelay(group) {
      var delay = null;
      group.forEach(function (m) {
        if (m.motor.plugged || m.motor.delay == null) return;
        delay = delay == null ? m.motor.delay : Math.min(delay, m.motor.delay);
      });
      return delay;
    }
    function massState(timeInBurn, burning) {
      var dry = { mass: 0, moment: 0 };
      (analysis.parts || []).forEach(function (p) {
        if (p.kind === "stage") return;
        if (st.separated[p.stageIndex || 0]) return;
        var m = p.mass || 0;
        dry.mass += m;
        dry.moment += m * (p.cg || 0);
      });
      var thrust = 0;
      var motorMass = 0;
      var motorMoment = 0;
      function addMount(mount, spent) {
        if (st.separated[mount.stageIndex]) return;
        var count = mount.count || 1;
        var sample = spent
          ? { thrust: 0, mass: mount.motor.mass1 || 0 }
          : Ogive.sampleCurve(mount.motor, Math.max(0, timeInBurn));
        if (!spent) thrust += sample.thrust * count;
        var tube = mount.part;
        var aft = (tube.x || 0) + (tube.length || 0) + (mount.overhang || 0);
        var cg = aft - (mount.motor.cgFromAft || mount.motor.length / 2);
        motorMass += sample.mass * count;
        motorMoment += sample.mass * count * cg;
      }
      if (schedule) {
        schedule.forEach(function (row) {
          if (st.separated[row.stageIndex]) return;
          var live = row.lit && !row.spent;
          groups[row.gi].forEach(function (mount) {
            var count = mount.count || 1;
            var sample = live
              ? Ogive.sampleCurve(mount.motor, Math.max(0, st.t - row.ignite))
              : { thrust: 0, mass: row.spent ? (mount.motor.mass1 || 0) : (mount.motor.mass0 || 0) };
            if (live) thrust += sample.thrust * count;
            var tube = mount.part;
            var aft = (tube.x || 0) + (tube.length || 0) + (mount.overhang || 0);
            var cg = aft - (mount.motor.cgFromAft || mount.motor.length / 2);
            motorMass += sample.mass * count;
            motorMoment += sample.mass * count * cg;
          });
        });
      } else if (groups[st.groupIndex]) {
        groups[st.groupIndex].forEach(function (mount) { addMount(mount, !(burning && st.burnClock != null)); });
      }
      var gi;
      if (!schedule) for (gi = 0; gi < st.groupIndex; gi++) {
        groups[gi].forEach(function (mount) { addMount(mount, true); });
      }
      var mass = Math.max(0.001, dry.mass + motorMass);
      var cg = (dry.moment + motorMoment) / mass;
      return { mass: mass, cg: cg, thrust: thrust };
    }

    /* First time the sustainer meets the ground. Landing is that same instant. */
    function markGround(x, z) {
      if (st.groundHit) return;
      st.groundHit = true;
      flight.events.push({
        t: st.t,
        name: "ground hit",
        detail: Math.hypot(x || 0, z || 0).toFixed(1) + " m downrange"
      });
    }

    /* Touchdown freezes the sustainer, both pieces, and every booster.
       A booster that is still in the air stays where it is. */
    function haltFlight(whereX, whereZ) {
      if (st.landed) return;
      st.vx = 0;
      st.vy = 0;
      st.vz = 0;
      st.w[0] = 0;
      st.w[1] = 0;
      st.w[2] = 0;
      st.thrust = 0;
      st.burning = false;
      if (st.pieces) {
        var n = st.pieces.nose;
        var b = st.pieces.body;
        n.vx = 0; n.vy = 0; n.vz = 0;
        n.w[0] = 0; n.w[1] = 0; n.w[2] = 0;
        n.landed = true;
        b.vx = 0; b.vy = 0; b.vz = 0;
        b.w[0] = 0; b.w[1] = 0; b.w[2] = 0;
        b.landed = true;
      }
      var bi;
      for (bi = 0; bi < st.boosters.length; bi++) {
        var bo = st.boosters[bi];
        bo.landed = true;
        bo.vx = 0;
        bo.vy = 0;
        bo.vz = 0;
        bo.w[0] = 0;
        bo.w[1] = 0;
        bo.w[2] = 0;
      }
      st.landed = true;
      st.rocketDone = false;
      st.grounded = true;
      st.phase = "landed";
      flight.events.push({
        t: st.t,
        name: "landing",
        detail: Math.hypot(whereX || 0, whereZ || 0).toFixed(1) + " m downrange"
      });
      record();
    }

    function boot() {
      var q = rodQuat();
      st = {
        t: 0,
        x: 0, y: 0, z: 0,
        vx: 0, vy: 0, vz: 0,
        q: q,
        w: [0, 0, 0],
        sRod: 0,
        onRod: rodLen > 0,
        groupIndex: 0,
        burnClock: groups[0] && groups[0].length ? 0 : null,
        burning: !!(groups[0] && groups[0].length),
        separated: {},
        deployed: {},
        canopy: [],
        inflateFor: [],
        pieces: null,
        landed: false,
        grounded: false,
        restTime: 0,
        contactAge: 0,
        seenAbove: false,
        groundHit: false,
        nextSample: 0,
        gimbalP: 0,
        gimbalY: 0,
        finP: 0,
        finY: 0,
        thrust: 0,
        canopyNow: 0,
        boosters: [],
        phase: groups[0] && groups[0].length ? "boost" : "pad"
      };
      if (schedule) {
        schedule.forEach(function (row) {
          if (!row._base) {
            row._base = {
              ignite: row.ignite,
              burnout: row.burnout,
              ejection: row.ejection,
              separateAt: row.separateAt
            };
          } else {
            row.ignite = row._base.ignite;
            row.burnout = row._base.burnout;
            row.ejection = row._base.ejection;
            row.separateAt = row._base.separateAt;
          }
          row.lit = false;
          row.spent = false;
          row.pendingDrop = false;
        });
        var lit0 = schedule[0].ignite != null && schedule[0].ignite <= 1e-9;
        st.burning = lit0;
        st.burnClock = lit0 ? 0 : null;
        st.phase = lit0 ? "boost" : "pad";
        if (lit0) schedule[0].lit = true;
      }
      flight.samples = [];
      flight.events = [];
      flight.apogee = 0;
      flight.apogeeTime = 0;
      flight.maxSpeed = 0;
      flight.maxSpeedTime = 0;
      flight.maxAccel = 0;
      flight.flightTime = 0;
      flight.range = 0;
      flight.descentRate = 0;
      descentSum = 0;
      descentN = 0;
      if (st.burning) flight.events.push({ t: 0, name: "ignition", detail: motorLabel(groups[0]) });
      record();
    }

    function noseOf(q) { return qrot(q, [0, 1, 0]); }

    function anglesOf(q) {
      var n = noseOf(q);
      var tilt = Math.atan2(Math.hypot(n[0], n[2]), n[1]);
      var sign = Math.abs(n[0]) >= Math.abs(n[2]) ? (n[0] < 0 ? -1 : 1) : (n[2] < 0 ? -1 : 1);
      return {
        theta: tilt * sign,
        yaw: Math.atan2(n[2], n[0] || 1e-6)
      };
    }

    function record() {
      var ang = anglesOf(st.q);
      var speed = Math.hypot(st.vx, st.vy, st.vz);
      /* Samples keep the chart's axes: x downrange, y lateral, z up. */
      var sample = {
        t: st.t,
        x: st.x, y: st.z, z: st.y,
        vx: st.vx, vy: st.vz, vz: st.vy,
        speed: speed,
        theta: ang.theta,
        yaw: ang.yaw,
        roll: 0,
        qw: st.q[0], qx: st.q[1], qy: st.q[2], qz: st.q[3],
        thrust: st.thrust,
        accel: 0,
        phase: st.phase,
        canopy: st.canopyNow,
        sway: 0,
        separated: st.pieces ? 1 : 0,
        gimbalP: st.gimbalP,
        gimbalY: st.gimbalY,
        finP: st.finP,
        finY: st.finY,
        noseX: st.x, noseY: st.z, noseZ: st.y, noseTheta: ang.theta,
        bodyX: st.x, bodyY: st.z, bodyZ: st.y, bodyTheta: ang.theta,
        noseQw: st.q[0], noseQx: st.q[1], noseQy: st.q[2], noseQz: st.q[3],
        bodyQw: st.q[0], bodyQx: st.q[1], bodyQy: st.q[2], bodyQz: st.q[3]
      };
      if (st.pieces) {
        var n = st.pieces.nose;
        var b = st.pieces.body;
        var na = anglesOf(n.q);
        var ba = anglesOf(b.q);
        sample.noseX = n.x; sample.noseY = n.z; sample.noseZ = n.y; sample.noseTheta = na.theta;
        sample.bodyX = b.x; sample.bodyY = b.z; sample.bodyZ = b.y; sample.bodyTheta = ba.theta;
        sample.noseQw = n.q[0]; sample.noseQx = n.q[1]; sample.noseQy = n.q[2]; sample.noseQz = n.q[3];
        sample.bodyQw = b.q[0]; sample.bodyQx = b.q[1]; sample.bodyQy = b.q[2]; sample.bodyQz = b.q[3];
        var track = plan.chuteOnNose ? n : b;
        var ta = plan.chuteOnNose ? na : ba;
        sample.x = track.x; sample.y = track.z; sample.z = track.y;
        sample.vx = track.vx; sample.vy = track.vz; sample.vz = track.vy;
        sample.speed = Math.hypot(track.vx, track.vy, track.vz);
        sample.theta = ta.theta;
        sample.yaw = ta.yaw;
        sample.qw = track.q[0]; sample.qx = track.q[1]; sample.qy = track.q[2]; sample.qz = track.q[3];
      }
      sample.stages = [];
      var si;
      for (si = 0; si < st.boosters.length; si++) {
        var bst = st.boosters[si];
        var bAng = anglesOf(bst.q);
        sample.stages.push({
          stageIndex: bst.stageIndex,
          separated: 1,
          x: bst.x, y: bst.z, z: bst.y,
          theta: bAng.theta,
          axialCg: bst.axialCg,
          qw: bst.q[0], qx: bst.q[1], qy: bst.q[2], qz: bst.q[3]
        });
      }
      sample.burnStage = (st.burning && groups[st.groupIndex] && groups[st.groupIndex][0])
        ? groups[st.groupIndex][0].stageIndex : -1;
      flight.samples.push(sample);
      flight.flightTime = st.t;
      st.nextSample = st.t + 0.02;
    }

    function maybeRecord() {
      if (st.t + 1e-9 >= st.nextSample) record();
    }

    function ejectionDue(time) {
      if (!plan.nose) return false;
      if (schedule) {
        var row = null;
        schedule.forEach(function (r) { if (r.stageIndex === plan.noseStage) row = r; });
        return !!(row && row.ejection != null && time >= row.ejection);
      }
      if (st.ejectAt != null && time >= st.ejectAt) return true;
      var owner = null;
      groups.forEach(function (g) {
        if (g[0] && g[0].stageIndex === plan.noseStage) owner = g;
      });
      if (!owner) return false;
      var delay = activeDelay(owner);
      if (delay == null) return false;
      var burnT = burnDuration(owner);
      var ignT = 0;
      var gi;
      for (gi = 0; gi < groups.length; gi++) {
        if (groups[gi] === owner) break;
        ignT += burnDuration(groups[gi]);
      }
      return time >= ignT + burnT + delay;
    }

    function beginSplit(state) {
      var noseM = Math.max(0.004, Math.min(plan.noseMass || 0.01, state.mass * 0.85));
      var bodyM = Math.max(0.004, state.mass - noseM);
      var bodyCg = (state.cg * state.mass - plan.noseCg * noseM) / bodyM;
      flight.sections.bodyCg = bodyCg;
      flight.sections.noseCg = plan.noseCg;
      var nose = noseOf(st.q);
      var rel = 6;
      var total = noseM + bodyM;
      var tipX = plan.nose ? (plan.nose.x || 0) : 0;
      var noseLen = Math.max(0.05, plan.noseEnd - tipX);
      var bodyLen = Math.max(0.05, plan.tail - plan.noseEnd);
      var noseHasFins = false;
      if ((analysis.finFront || 0) > 0) {
        var finParts = analysis.parts || [];
        var fi;
        for (fi = 0; fi < finParts.length; fi++) {
          var finPart = finParts[fi];
          if (finPart.kind !== "trapezoidfinset" && finPart.kind !== "ellipticalfinset" && finPart.kind !== "freeformfinset") continue;
          if ((finPart.finCp || finPart.x || 0) < plan.noseEnd - 1e-3) noseHasFins = true;
        }
      }
      function piece(mass, axialCg, alongSign, len, finned) {
        len = Math.max(0.05, len || 0.2);
        return {
          x: st.x + nose[0] * -(axialCg - state.cg),
          y: st.y + nose[1] * -(axialCg - state.cg),
          z: st.z + nose[2] * -(axialCg - state.cg),
          vx: st.vx + rel * nose[0] * alongSign,
          vy: st.vy + rel * nose[1] * alongSign,
          vz: st.vz + rel * nose[2] * alongSign,
          q: st.q.slice(),
          w: [0, 0, 0],
          mass: mass,
          len: len,
          finned: !!finned,
          I: Math.max(1e-5, mass * len * len / 12),
          Iroll: Math.max(1e-6, mass * Math.pow(analysis.radius || 0.015, 2) * 0.5),
          landed: false,
          contact: false,
          restTime: 0,
          age: 0
        };
      }
      st.pieces = {
        noseCg: plan.noseCg,
        bodyCg: bodyCg,
        nose: piece(noseM, plan.noseCg, bodyM / total, noseLen, noseHasFins),
        body: piece(bodyM, bodyCg, -noseM / total, bodyLen, (analysis.finFront || 0) > 0 && !noseHasFins)
      };
      st.phase = "descent";
      flight.events.push({
        t: st.t,
        name: "ejection",
        detail: plan.cord > 0 ? ("shock cord " + plan.cord.toFixed(2) + " m") : "no shock cord"
      });
    }

    function jointLocal(which, bodyCg) {
      if (which === "nose") return [0, -Math.max(0, plan.noseEnd - plan.noseCg), 0];
      return [0, Math.max(0, bodyCg - plan.noseEnd), 0];
    }

    function attachWorld(piece, local) {
      var r = qrot(piece.q, local);
      return [piece.x + r[0], piece.y + r[1], piece.z + r[2]];
    }

    function constrainCord() {
      if (!(plan.cord > 0) || !st.pieces) return;
      var n = st.pieces.nose;
      var b = st.pieces.body;
      var an = attachWorld(n, jointLocal("nose"));
      var ab = attachWorld(b, jointLocal("body", st.pieces.bodyCg));
      var dx = an[0] - ab[0];
      var dy = an[1] - ab[1];
      var dz = an[2] - ab[2];
      var dist = Math.hypot(dx, dy, dz);
      if (dist <= plan.cord || dist < 1e-6) return;
      var ux = dx / dist, uy = dy / dist, uz = dz / dist;
      var excess = dist - plan.cord;
      var invN = n.landed ? 0 : 1 / n.mass;
      var invB = b.landed ? 0 : 1 / b.mass;
      var inv = invN + invB;
      if (inv < 1e-8) return;
      if (!n.landed) {
        n.x -= ux * excess * (invN / inv);
        n.y -= uy * excess * (invN / inv);
        n.z -= uz * excess * (invN / inv);
      }
      if (!b.landed) {
        b.x += ux * excess * (invB / inv);
        b.y += uy * excess * (invB / inv);
        b.z += uz * excess * (invB / inv);
      }
      var rv = (n.vx - b.vx) * ux + (n.vy - b.vy) * uy + (n.vz - b.vz) * uz;
      if (rv > 0) {
        var j = rv / inv;
        function yank(piece, scale, attach) {
          if (piece.landed) return;
          piece.vx += scale * j * ux / piece.mass;
          piece.vy += scale * j * uy / piece.mass;
          piece.vz += scale * j * uz / piece.mass;
          var r = [attach[0] - piece.x, attach[1] - piece.y, attach[2] - piece.z];
          var tauB = qrotInv(piece.q, cross(r, [scale * j * ux, scale * j * uy, scale * j * uz]));
          piece.w[0] += tauB[0] / piece.I;
          piece.w[1] += tauB[1] / piece.Iroll;
          piece.w[2] += tauB[2] / piece.I;
        }
        yank(n, -1, an);
        yank(b, 1, ab);
      }
    }

    function separateCylinders() {
      if (!st.pieces) return;
      var n = st.pieces.nose;
      var b = st.pieces.body;
      var rad = (analysis.radius || 0.012) * 2 - 0.001;
      if (!(rad > 0.004)) return;
      var tipX = plan.nose ? (plan.nose.x || 0) : 0;
      var noseFrom = Math.max(0.005, plan.noseCg - tipX);
      var noseLen = Math.max(0.02, plan.noseEnd - tipX);
      var bodyFrom = Math.max(0.005, st.pieces.bodyCg - plan.noseEnd);
      var bodyLen = Math.max(0.02, plan.tail - plan.noseEnd);
      function ends(piece, fromNose, len) {
        var tip = qrot(piece.q, [0, fromNose, 0]);
        var aft = qrot(piece.q, [0, -(len - fromNose), 0]);
        return [
          [piece.x + tip[0], piece.y + tip[1], piece.z + tip[2]],
          [piece.x + aft[0], piece.y + aft[1], piece.z + aft[2]]
        ];
      }
      var ne = ends(n, noseFrom, noseLen);
      var be = ends(b, bodyFrom, bodyLen);
      var hit = tubeContact(ne[0], ne[1], be[0], be[1], rad, [0, 1, 0]);
      if (!hit) return;
      var invN = n.landed ? 0 : 1 / n.mass;
      var invB = b.landed ? 0 : 1 / b.mass;
      var inv = invN + invB;
      if (inv < 1e-9) return;
      var pen = hit.pen > 0.04 ? 0.04 : hit.pen;
      var nn = hit.n;
      if (!n.landed) {
        n.x += nn[0] * pen * (invN / inv);
        n.y += nn[1] * pen * (invN / inv);
        n.z += nn[2] * pen * (invN / inv);
      }
      if (!b.landed) {
        b.x -= nn[0] * pen * (invB / inv);
        b.y -= nn[1] * pen * (invB / inv);
        b.z -= nn[2] * pen * (invB / inv);
      }
      if (n.landed && b.landed) return;
      var surf = hit.surf;
      function vn(piece) {
        var r = [surf[0] - piece.x, surf[1] - piece.y, surf[2] - piece.z];
        var wW = qrot(piece.q, piece.w);
        var vp = cross(wW, r);
        return (piece.vx + vp[0]) * nn[0] + (piece.vy + vp[1]) * nn[1] + (piece.vz + vp[2]) * nn[2];
      }
      var rv = vn(n) - vn(b);
      if (rv >= -0.01) return;
      function rotK(piece) {
        var r = [surf[0] - piece.x, surf[1] - piece.y, surf[2] - piece.z];
        var tauB = qrotInv(piece.q, cross(r, nn));
        var dwB = [tauB[0] / piece.I, tauB[1] / piece.Iroll, tauB[2] / piece.I];
        var dw = qrot(piece.q, dwB);
        var dv = cross(dw, r);
        return dv[0] * nn[0] + dv[1] * nn[1] + dv[2] * nn[2];
      }
      var denom = (n.landed ? 0 : 1 / n.mass + rotK(n)) + (b.landed ? 0 : 1 / b.mass + rotK(b));
      if (denom < 1e-8) return;
      var J = -rv / denom;
      var cap = 6 * Math.min(n.mass, b.mass);
      if (J > cap) J = cap;
      function push(piece, scale) {
        if (piece.landed) return;
        var f = [scale * J * nn[0], scale * J * nn[1], scale * J * nn[2]];
        piece.vx += f[0] / piece.mass;
        piece.vy += f[1] / piece.mass;
        piece.vz += f[2] / piece.mass;
        var r = [surf[0] - piece.x, surf[1] - piece.y, surf[2] - piece.z];
        var tauB = qrotInv(piece.q, cross(r, f));
        piece.w[0] += tauB[0] / piece.I;
        piece.w[1] += tauB[1] / piece.Iroll;
        piece.w[2] += tauB[2] / piece.I;
      }
      push(n, 1);
      push(b, -1);
    }

    function deployDevices(speed) {
      devices.forEach(function (dev, di) {
        if (st.deployed[di]) return;
        if (st.separated[dev.stageIndex]) return;
        if (dev.deploy === "never") return;
        var open = false;
        if (dev.deploy === "apogee") {
          open = st.seenAbove && st.vy < 0 && st.y < flight.apogee - 0.5;
        } else if (dev.deploy === "altitude") {
          open = st.seenAbove && st.y <= dev.deployAltitude && st.vy < 0;
        } else if (schedule) {
          var rowD = null;
          schedule.forEach(function (r) { if (r.stageIndex === dev.stageIndex) rowD = r; });
          if (!rowD || rowD.ejection == null) return;
          open = st.t >= rowD.ejection + (dev.deployDelay || 0);
        } else if (st.ejectAt != null) {
          open = st.t >= st.ejectAt + (dev.deployDelay || 0);
        } else {
          var ownerGroup = null;
          groups.forEach(function (g) {
            if (g[0] && g[0].stageIndex === dev.stageIndex) ownerGroup = g;
          });
          if (!ownerGroup) return;
          var delay = activeDelay(ownerGroup);
          if (delay == null) return;
          var burnT = burnDuration(ownerGroup);
          var ignT = 0;
          var gi;
          for (gi = 0; gi < groups.length; gi++) {
            if (groups[gi] === ownerGroup) break;
            ignT += burnDuration(groups[gi]);
          }
          open = st.t >= ignT + burnT + delay + (dev.deployDelay || 0);
        }
        if (!open) return;
        st.deployed[di] = true;
        st.canopy[di] = 0;
        var diam = Math.sqrt(Math.max(0.02, (dev.area || 0.05) * 4 / Math.PI));
        st.inflateFor[di] = Math.max(0.28, Math.min(1.35, 5.5 * diam / Math.max(4, speed)));
        flight.events.push({
          t: st.t,
          name: dev.kind === "streamer" ? "streamer" : "parachute",
          detail: dev.name + " at " + st.z.toFixed(0) + " m"
        });
        st.phase = "descent";
      });
    }

    function canopyState(dt) {
      var cdA = 0;
      var now = 0;
      var ci;
      for (ci = 0; ci < devices.length; ci++) {
        if (!st.deployed[ci]) continue;
        if (schedule && st.separated[devices[ci].stageIndex]) continue;
        var dur = st.inflateFor[ci] || 0.6;
        st.canopy[ci] = Math.min(1, (st.canopy[ci] || 0) + dt / dur);
        var shaped = st.canopy[ci] * st.canopy[ci] * (3 - 2 * st.canopy[ci]);
        var shock = st.canopy[ci] < 0.35 ? 1.12 + 0.18 * (1 - st.canopy[ci] / 0.35) : 1;
        var dev = devices[ci];
        cdA += (dev.cd || 0.75) * (dev.area || 0) * shaped * shock;
        if (shaped > now) now = shaped;
      }
      st.canopyNow = now;
      return cdA;
    }

    /* Skin contacts in body axes. Nearly vertical, the ends are the
       base disk (centerline, and the stability margin is the radius).
       Once it leans, every station is the downhill rim. A centerline
       sample sits inside the tube and props the piece up. */
    function skinLocals(q, y0, y1, radius) {
      var nose = qrot(q, [0, 1, 0]);
      if (Math.abs(nose[1]) > 0.992 || !(radius > 0)) {
        return [[0, y0, 0], [0, y1, 0]];
      }
      var radial = [nose[0] * nose[1], nose[1] * nose[1] - 1, nose[2] * nose[1]];
      var rl = Math.hypot(radial[0], radial[1], radial[2]);
      if (rl < 1e-4) return [[0, y0, 0], [0, y1, 0]];
      var side = qrotInv(q, [radial[0] / rl * radius, radial[1] / rl * radius, radial[2] / rl * radius]);
      function at(y) { return [side[0], y + side[1], side[2]]; }
      return [
        at(y0),
        at(y1),
        at(y0 * 0.35 + y1 * 0.65),
        at(y0 * 0.65 + y1 * 0.35)
      ];
    }

    /* Flat-ground impulses. Jn is along world up. A point that is only
       resting used to be skipped, so a tube kept its slide and its spin.
       Friction uses the weight on that point, and rolling resistance
       slows a pure roll. groundY is the plane the point may not cross. */
    function solvePlane(obj, mass, I, Iroll, groundY, locals, dt) {
      var supported = false;
      var nLoc = Math.max(1, locals.length);
      var iter;
      var i;
      for (iter = 0; iter < 5; iter++) {
        for (i = 0; i < locals.length; i++) {
          var r = qrot(obj.q, locals[i]);
          var py = obj.y + r[1];
          var pen = groundY - py;
          var wB = qrot(obj.q, obj.w);
          var vn = obj.vy + (wB[2] * r[0] - wB[0] * r[2]);
          if (py - groundY > 0.02 && py + vn * dt > groundY) continue;
          if (pen <= 1e-4 && vn >= -1e-4 && py - groundY > 0.008) continue;
          supported = true;
          var rxnX = -r[2];
          var rxnZ = r[0];
          var denom = 1 / mass + (rxnX * rxnX + rxnZ * rxnZ) / I;
          var Jn = 0;
          if (vn < -1e-4) {
            var e = vn < -1 ? 0.15 : 0;
            Jn = -(1 + e) * vn / denom;
            if (Jn < 0) Jn = 0;
            obj.vy += Jn / mass;
            var angB = qrotInv(obj.q, [Jn * rxnX, 0, Jn * rxnZ]);
            obj.w[0] += angB[0] / I;
            obj.w[1] += angB[1] / Iroll;
            obj.w[2] += angB[2] / I;
          }
          wB = qrot(obj.q, obj.w);
          var vhX = obj.vx + (wB[1] * r[2] - wB[2] * r[1]);
          var vhZ = obj.vz + (wB[0] * r[1] - wB[1] * r[0]);
          var vh = Math.hypot(vhX, vhZ);
          var weightN = mass * g * Math.max(dt, 1e-4) / nLoc;
          var cap = 0.55 * (Jn + (iter === 0 ? weightN : 0));
          if (vh > 1e-4 && cap > 0) {
            var sx = -vhX / vh;
            var sz = -vhZ / vh;
            var arm = qrotInv(obj.q, cross(r, [sx, 0, sz]));
            var rotK = arm[0] * arm[0] / I + arm[1] * arm[1] / Iroll + arm[2] * arm[2] / I;
            var Jt = Math.min(cap, vh / (1 / mass + rotK));
            obj.vx += sx * Jt / mass;
            obj.vz += sz * Jt / mass;
            obj.w[0] += arm[0] * Jt / I;
            obj.w[1] += arm[1] * Jt / Iroll;
            obj.w[2] += arm[2] * Jt / I;
          }
          if (iter === 0) {
            var speedH = Math.hypot(obj.vx, obj.vz);
            if (speedH > 0.015) {
              var Jr = Math.min(0.08 * weightN, speedH * mass);
              var rx = -obj.vx / speedH;
              var rz = -obj.vz / speedH;
              obj.vx += rx * Jr / mass;
              obj.vz += rz * Jr / mass;
              var rollArm = qrotInv(obj.q, cross(r, [rx * Jr, 0, rz * Jr]));
              obj.w[0] += rollArm[0] / I;
              obj.w[1] += rollArm[1] / Iroll;
              obj.w[2] += rollArm[2] / I;
            }
          }
        }
      }
      for (i = 0; i < locals.length; i++) {
        var r2 = qrot(obj.q, locals[i]);
        var pen2 = groundY - (obj.y + r2[1]);
        if (pen2 <= 0.001) continue;
        supported = true;
        var denom2 = 1 / mass + (r2[0] * r2[0] + r2[2] * r2[2]) / I;
        obj.y += Math.min(0.05, pen2 * 0.85) * (1 / mass) / denom2;
      }
      var wi;
      for (wi = 0; wi < 3; wi++) {
        if (obj.w[wi] > 30) obj.w[wi] = 30;
        else if (obj.w[wi] < -30) obj.w[wi] = -30;
      }
      return supported;
    }

    function distSeg(px, pz, a, b) {
      var abx = b[0] - a[0];
      var abz = b[1] - a[1];
      var ab2 = abx * abx + abz * abz;
      var t = ab2 < 1e-12 ? 0 : ((px - a[0]) * abx + (pz - a[1]) * abz) / ab2;
      if (t < 0) t = 0;
      else if (t > 1) t = 1;
      return Math.hypot(px - (a[0] + abx * t), pz - (a[1] + abz * t));
    }

    /* CG over the contacts, expanded by the tube radius. One point under
       the tail only holds a rocket that is still within that radius. */
    function supportStable3(obj, groundY, locals, radius) {
      var pts = [];
      var i;
      var j;
      for (i = 0; i < locals.length; i++) {
        var r = qrot(obj.q, locals[i]);
        if (obj.y + r[1] > groundY + 0.004) continue;
        pts.push([obj.x + r[0], obj.z + r[2]]);
      }
      if (!pts.length) return false;
      var margin = Math.max(0.004, radius || 0);
      for (i = 0; i < pts.length; i++) {
        if (Math.hypot(obj.x - pts[i][0], obj.z - pts[i][1]) <= margin) return true;
      }
      for (i = 0; i < pts.length; i++) {
        for (j = i + 1; j < pts.length; j++) {
          if (distSeg(obj.x, obj.z, pts[i], pts[j]) <= margin) return true;
        }
      }
      return false;
    }

    /* The drawn hill is not the flat plane. While a piece is on the
       ground, gravity along that slope slows a climb and feeds a descent.
       A quiet piece on a moderate slope is held by friction. */
    function coastOnHill(obj, dt, supported, stable) {
      if (!supported) return;
      var hx = 0;
      var hz = 0;
      if (typeof Ogive.groundSample === "function") {
        var hill = Ogive.groundSample(obj.x, obj.z);
        if (hill && isFinite(hill.hx) && isFinite(hill.hz)) {
          hx = hill.hx;
          hz = hill.hz;
        }
      }
      var slope = Math.hypot(hx, hz);
      var speed = Math.hypot(obj.vx, obj.vz);
      var spin = hypot3(obj.w);
      if (stable && slope < 0.5 && speed < 0.05 && spin < 0.4) {
        obj.vx = 0;
        obj.vz = 0;
        obj.w[0] = 0;
        obj.w[1] = 0;
        obj.w[2] = 0;
        return;
      }
      obj.vx -= g * hx * dt;
      obj.vz -= g * hz * dt;
    }

    function touchPiece(piece, localEnds, dt) {
      if (piece.landed) return;
      var tubeR = analysis.radius || 0.012;
      var locals = skinLocals(piece.q, localEnds[0][1], localEnds[1][1], tubeR);
      var leaning = locals.length > 2;
      var supported = solvePlane(piece, piece.mass, piece.I, piece.Iroll, 0, locals, dt);
      var stable = supportStable3(piece, 0, locals, leaning ? 0.004 : tubeR);
      coastOnHill(piece, dt, supported, stable);
      if (supported) {
        if (!piece.contact) markGround(piece.x, piece.z);
        piece.contact = true;
      }
      if (piece.contact) piece.age = (piece.age || 0) + dt;
      var speed = Math.hypot(piece.vx, piece.vy, piece.vz);
      var calm = supported && stable && speed < 0.05 && hypot3(piece.w) < 0.05;
      piece.restTime = calm ? (piece.restTime || 0) + dt : 0;
    }

    function stepPiece(piece, dt, chute, bodyCdA, atm) {
      if (piece.landed) return;
      var va = [piece.vx - wind, piece.vy, piece.vz];
      var sp = hypot3(va);
      var force = [0, -g * piece.mass, 0];
      if (sp > 0.05 && bodyCdA > 0) {
        var D = 0.5 * atm.rho * sp * sp * bodyCdA;
        force[0] -= D * va[0] / sp;
        force[1] -= D * va[1] / sp;
        force[2] -= D * va[2] / sp;
      }
      var torqueW = [0, 0, 0];
      if (chute && chute.cdA > 0 && sp > 0.05) {
        var Dc = 0.5 * atm.rho * sp * sp * chute.cdA;
        var Fc = [-Dc * va[0] / sp, -Dc * va[1] / sp, -Dc * va[2] / sp];
        force[0] += Fc[0]; force[1] += Fc[1]; force[2] += Fc[2];
        var r = qrot(piece.q, chute.local);
        torqueW = cross(r, Fc);
      }
      piece.vx += force[0] / piece.mass * dt;
      piece.vy += force[1] / piece.mass * dt;
      piece.vz += force[2] / piece.mass * dt;
      piece.x += piece.vx * dt;
      piece.y += piece.vy * dt;
      piece.z += piece.vz * dt;
      var torqueB = qrotInv(piece.q, torqueW);
      piece.w[0] += torqueB[0] / piece.I * dt;
      piece.w[1] += torqueB[1] / piece.Iroll * dt;
      piece.w[2] += torqueB[2] / piece.I * dt;
      /* CP versus CG. Positive cpAft is behind the CG (+Y is the nose, so
         the arm is -cpAft). The same cross product as the intact rocket. */
      if (!piece.contact && piece.len) {
        var vaB = qrotInv(piece.q, va);
        var vnB = Math.hypot(vaB[0], vaB[2]);
        var alphaB = Math.atan2(vnB, Math.max(0.4, vaB[1]));
        if (alphaB > 1.2) alphaB = 1.2;
        var alphaUse = alphaB > 0.5 ? 0.5 * (0.5 / alphaB) : alphaB;
        if (vnB > 0.02 && sp > 0.05 && alphaUse > 0) {
          var cpAft = piece.finned ? 0.32 * piece.len : -0.15 * piece.len;
          var cnaP = piece.finned ? clamp(analysis.cna || 8, 4, 12) : 2;
          var areaN = piece.len * (analysis.radius || 0.012) * 2;
          var qB = 0.5 * atm.rho * sp * sp;
          var Fn = qB * areaN * cnaP * alphaUse / vnB;
          var fB = [-vaB[0] * Fn, 0, -vaB[2] * Fn];
          var tauCp = cross([0, -cpAft, 0], fB);
          piece.w[0] += tauCp[0] / piece.I * dt;
          piece.w[2] += tauCp[2] / piece.I * dt;
        }
      }
      var spinDamp = piece.contact ? 0.05 : 1.2;
      piece.w[0] *= Math.max(0, 1 - dt * spinDamp);
      piece.w[1] *= Math.max(0, 1 - dt * (piece.contact ? 0.05 : 0.15));
      piece.w[2] *= Math.max(0, 1 - dt * spinDamp);
      if (!piece.contact) {
        piece.w[0] = clamp(piece.w[0], -12, 12);
        piece.w[1] = clamp(piece.w[1], -12, 12);
        piece.w[2] = clamp(piece.w[2], -12, 12);
      }
      qstep(piece.q, piece.w, dt);
    }

    function stepPieces(dt, chuteCdA) {
      var n = st.pieces.nose;
      var b = st.pieces.body;
      var atm = isa(ground + Math.max(n.y, b.y));
      var radius = analysis.radius || 0.012;
      var small = 0.55 * Math.PI * radius * radius;
      var bodyShape = (analysis.refArea || small) * 0.8;
      var noseLocal = jointLocal("nose");
      var bodyLocal = jointLocal("body", st.pieces.bodyCg);
      var noseChute = plan.chuteOnNose && chuteCdA > 0 && !n.contact ? { local: noseLocal, cdA: chuteCdA } : null;
      var bodyChute = !plan.chuteOnNose && chuteCdA > 0 && !b.contact ? { local: bodyLocal, cdA: chuteCdA } : null;
      stepPiece(n, dt, noseChute, n.contact ? small : small, atm);
      stepPiece(b, dt, bodyChute, bodyShape, atm);
      var pass;
      for (pass = 0; pass < 6; pass++) {
        constrainCord();
        separateCylinders();
      }
      var noseLen = Math.max(0.02, plan.noseCg - (plan.nose ? (plan.nose.x || 0) : 0));
      touchPiece(n, [noseLocal, [0, noseLen, 0]], dt);
      var tail = Math.max(0.02, plan.tail - st.pieces.bodyCg);
      touchPiece(b, [bodyLocal, [0, -tail, 0]], dt);
      separateCylinders();
      var top = Math.max(n.y, b.y);
      if (top > flight.apogee) { flight.apogee = top; flight.apogeeTime = st.t; }
      if (top > 5) st.seenAbove = true;
      if (st.canopyNow > 0.2) {
        var track = plan.chuteOnNose ? n : b;
        descentSum += -track.vy;
        descentN += 1;
        flight.descentRate = descentSum / descentN;
      }
      /* Either piece on the ground ends the flight. The other piece and
         any booster stop with it, including one that is still in the air. */
      if (n.contact || b.contact) {
        var hit = n.contact ? n : b;
        haltFlight(hit.x, hit.z);
      }
      if (!st.landed) st.phase = "descent";
      st.x = (plan.chuteOnNose ? n : b).x;
      st.y = (plan.chuteOnNose ? n : b).y;
      st.z = (plan.chuteOnNose ? n : b).z;
    }

    function launchGroundY() {
      var len = Math.max(0.05, analysis.length || 0.3);
      var cg = analysis.wetCg || len * 0.55;
      return -(len - cg) * Math.cos(theta0);
    }

    function intactLocals(q, cgFromNose) {
      var len = Math.max(0.05, analysis.length || 0.3);
      var cg = cgFromNose;
      if (cg < 0.005) cg = 0.005;
      if (cg > len - 0.005) cg = len - 0.005;
      return skinLocals(q, cg, -(len - cg), analysis.radius || 0.012);
    }

    /* The sustainer is already on the ground. Do not keep integrating. */
    function intactGround(dt) {
      if (st.landed) return;
      markGround(st.x, st.z);
      haltFlight(st.x, st.z);
    }

    function stageGeom(stageIndex) {
      var mass = 0;
      var moment = 0;
      var x0 = Infinity;
      var x1 = -Infinity;
      var radius = 0;
      (analysis.parts || []).forEach(function (p) {
        if (p.kind === "stage" || (p.stageIndex || 0) !== stageIndex) return;
        var m = p.mass || 0;
        mass += m;
        moment += m * (p.cg || 0);
        var a = p.x || 0;
        var b = a + (p.length || 0);
        if (a < x0) x0 = a;
        if (b > x1) x1 = b;
        radius = Math.max(radius, p.outerRadius || p.aftRadius || p.foreRadius || 0);
      });
      groups.forEach(function (g) {
        g.forEach(function (mount) {
          if (mount.stageIndex !== stageIndex) return;
          var tube = mount.part;
          var aft = (tube.x || 0) + (tube.length || 0) + (mount.overhang || 0);
          var motor = mount.motor;
          var mm = (motor.mass1 || 0) * (mount.count || 1);
          var cg = aft - (motor.cgFromAft || motor.length / 2);
          mass += mm;
          moment += mm * cg;
          var fore = aft - (motor.length || 0);
          if (fore < x0) x0 = fore;
          if (aft > x1) x1 = aft;
          radius = Math.max(radius, (motor.diameter || 0) / 2);
        });
      });
      var stage = (rocket.stages || [])[stageIndex];
      if (!isFinite(x0)) {
        x0 = stage ? stage.x || 0 : 0;
        x1 = stage ? x0 + (stage.length || 0.1) : x0 + 0.1;
      }
      if (x1 < x0 + 0.03) x1 = x0 + 0.03;
      if (!(radius > 0)) radius = analysis.radius || 0.012;
      var cg = mass > 1e-6 ? moment / mass : (x0 + x1) / 2;
      var length = x1 - x0;
      var fromNose = cg - x0;
      if (fromNose < 0.005) fromNose = 0.005;
      if (fromNose > length - 0.005) fromNose = length - 0.005;
      return { mass: Math.max(0.004, mass), cg: cg, length: length, cgFromNose: fromNose, radius: radius, drag: 0.75 * Math.PI * radius * radius };
    }

    function dropStage(row) {
      if (!row || row.stageIndex === 0 || st.separated[row.stageIndex]) return;
      var old = massState(st.burnClock == null ? 0 : st.burnClock, st.burning);
      var geom = stageGeom(row.stageIndex);
      var nose = noseOf(st.q);
      var along = old.cg - geom.cg;
      var r = [nose[0] * along, nose[1] * along, nose[2] * along];
      var wW = qrot(st.q, st.w);
      var tang = cross(wW, r);
      st.separated[row.stageIndex] = true;
      var next = massState(st.burnClock == null ? 0 : st.burnClock, st.burning);
      var alongN = old.cg - next.cg;
      var rn = [nose[0] * alongN, nose[1] * alongN, nose[2] * alongN];
      var tangN = cross(wW, rn);
      st.boosters.push({
        stageIndex: row.stageIndex,
        axialCg: geom.cg,
        x: st.x + r[0], y: st.y + r[1], z: st.z + r[2],
        vx: st.vx + tang[0], vy: st.vy + tang[1], vz: st.vz + tang[2],
        q: st.q.slice(),
        w: st.w.slice(),
        mass: geom.mass,
        length: geom.length,
        cgFromNose: geom.cgFromNose,
        radius: geom.radius,
        drag: geom.drag,
        I: Math.max(1e-6, geom.mass * geom.length * geom.length / 12),
        Iroll: Math.max(1e-6, geom.mass * geom.radius * geom.radius * 0.5),
        landed: false,
        restTime: 0,
        apogee: st.y + r[1],
        seenAbove: st.y + r[1] > 5
      });
      st.x += rn[0]; st.y += rn[1]; st.z += rn[2];
      st.vx += tangN[0]; st.vy += tangN[1]; st.vz += tangN[2];
      flight.events.push({ t: st.t, name: "stage", detail: row.name + " separates" });
    }

    function syncBurn() {
      if (!schedule) return;
      var tNext = st.t + 0.002;
      var i;
      for (i = 0; i < schedule.length; i++) {
        var row = schedule[i];
        if (row.ignite == null || row.lit || tNext + 1e-12 < row.ignite) continue;
        row.lit = true;
        row.pendingDrop = true;
        if (!(i === 0 && row.ignite <= 1e-9)) {
          flight.events.push({ t: st.t, name: "ignition", detail: motorLabel(groups[i]) });
        }
      }
      var active = -1;
      var latest = 0;
      for (i = 0; i < schedule.length; i++) {
        var rowB = schedule[i];
        if (!rowB.lit) continue;
        latest = i;
        if (rowB.burnout == null || tNext < rowB.burnout - 1e-12) active = i;
      }
      if (active >= 0) {
        st.groupIndex = active;
        st.burning = true;
        st.burnClock = tNext - schedule[active].ignite;
        if (!st.onRod && !st.grounded) st.phase = "boost";
      } else if (schedule[latest] && schedule[latest].lit) {
        st.groupIndex = latest;
        st.burning = false;
        st.burnClock = schedule[latest].burnout != null ? schedule[latest].burnout - schedule[latest].ignite : 0;
      }
      for (i = 0; i < schedule.length; i++) {
        var rowS = schedule[i];
        if (!rowS.lit || rowS.spent || rowS.burnout == null || tNext + 1e-12 < rowS.burnout) continue;
        rowS.spent = true;
        flight.events.push({ t: st.t, name: "burnout", detail: motorLabel(groups[i]) });
        if (st.groupIndex === i) {
          st.burning = false;
          st.thrust = 0;
        }
      }
    }

    function applyDrops() {
      if (!schedule) return;
      schedule.forEach(function (row) {
        if (!row.pendingDrop) return;
        row.pendingDrop = false;
        var j;
        for (j = 0; j < row.gi; j++) dropStage(schedule[j]);
      });
      schedule.forEach(function (row) {
        if (row.stageIndex === 0 || st.separated[row.stageIndex]) return;
        var due = false;
        if (row.separateAt != null && st.t + 0.002 >= row.separateAt - 1e-12) due = true;
        else if (row.runtime === "up" && st.vy > 0 && st.y >= row.sepAlt) due = true;
        else if (row.runtime === "down" && st.seenAbove && st.vy < 0 && st.y <= row.sepAlt) due = true;
        else if (row.runtime === "apogee" && st.seenAbove && st.vy < 0 && st.y < flight.apogee - 0.5) due = true;
        if (due) dropStage(row);
      });
    }

    function boostersFlying() {
      if (!schedule) return false;
      var i;
      for (i = 0; i < st.boosters.length; i++) if (!st.boosters[i].landed) return true;
      return false;
    }

    function stepBoosters(dt) {
      if (!schedule || !st.boosters.length) return;
      st.boosters.forEach(function (b) {
        if (b.landed) return;
        devices.forEach(function (dev, di) {
          if (dev.stageIndex !== b.stageIndex || st.deployed[di] || dev.deploy === "never") return;
          var open = false;
          if (dev.deploy === "apogee") open = b.seenAbove && b.vy < 0 && b.y < b.apogee - 0.5;
          else if (dev.deploy === "altitude") open = b.seenAbove && b.y <= dev.deployAltitude && b.vy < 0;
          else {
            var row = null;
            schedule.forEach(function (r) { if (r.stageIndex === dev.stageIndex) row = r; });
            open = !!(row && row.ejection != null && st.t >= row.ejection + (dev.deployDelay || 0));
          }
          if (!open) return;
          st.deployed[di] = true;
          st.canopy[di] = 0;
          var diam = Math.sqrt(Math.max(0.02, (dev.area || 0.05) * 4 / Math.PI));
          st.inflateFor[di] = Math.max(0.28, Math.min(1.35, 5.5 * diam / Math.max(4, Math.hypot(b.vx - wind, b.vy, b.vz))));
          flight.events.push({
            t: st.t,
            name: dev.kind === "streamer" ? "streamer" : "parachute",
            detail: dev.name + " at " + b.y.toFixed(0) + " m"
          });
        });
        var cdA = b.drag;
        devices.forEach(function (dev, di) {
          if (dev.stageIndex !== b.stageIndex || !st.deployed[di]) return;
          var durI = st.inflateFor[di] || 0.6;
          st.canopy[di] = Math.min(1, (st.canopy[di] || 0) + dt / durI);
          var shaped = st.canopy[di] * st.canopy[di] * (3 - 2 * st.canopy[di]);
          var shock = st.canopy[di] < 0.35 ? 1.12 + 0.18 * (1 - st.canopy[di] / 0.35) : 1;
          cdA += (dev.cd || 0.75) * (dev.area || 0) * shaped * shock;
        });
        var atmB = isa(ground + b.y);
        var va = [b.vx - wind, b.vy, b.vz];
        var sp = Math.hypot(va[0], va[1], va[2]);
        if (sp > 1e-4 && cdA > 0) {
          var dragF = 0.5 * atmB.rho * sp * sp * cdA;
          b.vx += -dragF * va[0] / (sp * b.mass) * dt;
          b.vy += -dragF * va[1] / (sp * b.mass) * dt;
          b.vz += -dragF * va[2] / (sp * b.mass) * dt;
        }
        b.vy -= g * dt;
        b.x += b.vx * dt;
        b.y += b.vy * dt;
        b.z += b.vz * dt;
        qstep(b.q, b.w, dt);
        if (b.y > b.apogee) b.apogee = b.y;
        if (b.y > 5) b.seenAbove = true;
        var locals = skinLocals(b.q, b.cgFromNose, -(b.length - b.cgFromNose), b.radius);
        var low = 1e9;
        var li;
        for (li = 0; li < locals.length; li++) {
          var yy = b.y + qrot(b.q, locals[li])[1];
          if (yy < low) low = yy;
        }
        /* This booster has met the ground. It stops. The sustainer does not. */
        if (low <= 0.02 && st.t > 0.05) {
          solvePlane(b, b.mass, b.I, b.Iroll, 0, locals, dt);
          b.landed = true;
          b.vx = 0; b.vy = 0; b.vz = 0;
          b.w[0] = 0; b.w[1] = 0; b.w[2] = 0;
        }
      });
    }

    function advanceStages(dt) {
      if (!schedule) return;
      syncBurn();
      deployDevices(Math.hypot(st.vx, st.vy, st.vz));
      applyDrops();
      stepBoosters(dt);
    }

    /* Separation time for one stage, same rules as stageSchedule.
       Altitude and apogee stay on row.runtime and are left alone. */
    function placeSeparation(row, i) {
      if (row.stageIndex === 0 || row.runtime) return;
      var d = row.sepDelay || 0;
      var above = schedule[i + 1];
      var sep = row.sep;
      row.separateAt = null;
      if (sep === "never") return;
      if (sep === "launch") row.separateAt = d;
      else if (sep === "ignition") row.separateAt = row.ignite != null ? row.ignite + d : null;
      else if (sep === "burnout") row.separateAt = row.burnout != null ? row.burnout + d : null;
      else if (sep === "upperignition") row.separateAt = above && above.ignite != null ? above.ignite + d : null;
      else if (sep === "altitudeascending" || sep === "altitudedescending" || sep === "apogee") return;
      else row.separateAt = row.ejection != null ? row.ejection + d : null;
    }

    /* Stages above a charge that just moved. A lit motor keeps its clock.
       Launch ignition stays put. Automatic and ejection follow the new charge. */
    function retieAbove(fromIndex) {
      var i;
      for (i = fromIndex + 1; i < schedule.length; i++) {
        var row = schedule[i];
        if (row.lit) continue;
        var below = schedule[i - 1];
        var ignName = row.ign;
        var ignDelay = row.ignDelay || 0;
        if (ignName === "never") row.ignite = null;
        else if (ignName === "launch") {
          /* scheduled from liftoff; leave ignite */
        } else if (ignName === "burnout") {
          row.ignite = below && below.burnout != null ? below.burnout + ignDelay : null;
        } else {
          row.ignite = below && below.ejection != null ? below.ejection + ignDelay : null;
        }
        row.burnout = row.ignite != null ? row.ignite + (row.burn || 0) : null;
        row.ejection = row.burnout != null && row.motorDelay != null ? row.burnout + row.motorDelay : null;
        placeSeparation(row, i);
      }
    }

    /* One Space press fires the next charge that has not happened yet.
       The same controls object is reused for every 2 ms substep, so the
       flag is cleared here or a stack would dump every stage in one frame.
       The sustainer's own split already logs the ejection. */
    function commandEjection(controls) {
      if (!controls || !controls.eject) return;
      controls.eject = false;
      if (!schedule) {
        if (st.ejectAt == null && !st.pieces) st.ejectAt = st.t;
        return;
      }
      var i;
      for (i = 0; i < schedule.length; i++) {
        var row = schedule[i];
        if (row.stageIndex !== 0 && st.separated[row.stageIndex]) continue;
        if (row.ejection != null && row.ejection <= st.t + 1e-9) continue;
        row.ejection = st.t;
        if (row.stageIndex !== 0 && !row.runtime && (row.sep === "ejection" || row.sep === "ejectioncharge")) {
          row.separateAt = st.t + (row.sepDelay || 0);
        }
        retieAbove(i);
        if (row.stageIndex !== 0) {
          flight.events.push({ t: st.t, name: "ejection", detail: row.name });
        }
        break;
      }
    }

    function substep(dt, controls) {
      if (st.t > 600) {
        st.landed = true;
        return;
      }
      if (st.landed) return;
      controls = controls || {};
      commandEjection(controls);
      if (st.grounded && !st.pieces) {
        if (ejectionDue(st.t)) {
          st.grounded = false;
        } else {
          if (schedule) advanceStages(dt);
          intactGround(dt);
          return;
        }
      }
      var manual = !!controls.manual;
      var chuteCdA = canopyState(dt);
      if (!st.pieces && ejectionDue(st.t)) {
        beginSplit(massState(st.burnClock == null ? 0 : st.burnClock, st.burning));
      }
      if (st.pieces) {
        st.thrust = 0;
        st.gimbalP = 0;
        st.gimbalY = 0;
        st.finP = 0;
        st.finY = 0;
        stepPieces(dt, chuteCdA);
        if (!st.landed) {
          if (schedule) advanceStages(dt);
          else deployDevices(Math.hypot(st.vx, st.vy, st.vz));
        }
        st.t += dt;
        maybeRecord();
        return;
      }

      var timeInBurn = st.burnClock == null ? 0 : st.burnClock;
      var state = massState(timeInBurn, st.burning);
      var throttle = manual ? clamp(controls.throttle == null ? 1 : controls.throttle, 0, 1) : 1;
      var thrustMag = state.thrust * throttle;
      st.thrust = thrustMag;
      var atm = isa(ground + st.y);
      var va = [st.vx - wind, st.vy, st.vz];
      var speed = hypot3(va);
      var qDyn = 0.5 * atm.rho * speed * speed;
      var area = analysis.refArea || 1e-4;
      var vaB = qrotInv(st.q, va);
      var thrusting = st.burning && thrustMag > 0.05;
      /* Same split as the planar loop. An open chute keeps the handbook
         axial coefficient; the canopy force is added on top of it. */
      var cd = chuteCdA === 0
        ? axialCd(rocket, speed, atm.rho, atm.sound, thrusting)
        : Ogive.dragCoefficient(rocket, speed, atm.rho, atm.sound, false);
      var length = Math.max(0.05, analysis.length || 0.3);
      /* rCp uses this signed. Positive (CP aft) weathervanes; negative
         (CP ahead, a finless rocket) increases the angle of attack.
         A non-negative margin keeps the previous minimum lever. */
      var margin = (analysis.cp || length * 0.7) - state.cg;
      var lever = margin < 0 ? margin : Math.max(0.005, margin);
      var cna = Math.max(2, analysis.cna || 10);
      var Ipitch = Math.max(1e-5, state.mass * length * length / 12);
      var Iroll = Math.max(1e-6, state.mass * Math.pow(analysis.radius || 0.015, 2) * 0.5);
      var nose = noseOf(st.q);
      var target;
      if (speed > 4) {
        target = [va[0] / speed, va[1] / speed, va[2] / speed];
      } else {
        target = [Math.sin(theta0), Math.cos(theta0), 0];
      }
      var errB = qrotInv(st.q, cross(nose, target));
      var cmdP = 0;
      var cmdY = 0;
      if (manual) {
        cmdP = clamp(controls.pitch || 0, -1, 1);
        cmdY = clamp(controls.yaw || 0, -1, 1);
      } else if (controls.tvc || controls.fins) {
        cmdP = clamp(errB[2] * 2.5 - st.w[2] * 0.45, -1, 1);
        cmdY = clamp(errB[0] * 2.5 - st.w[0] * 0.45, -1, 1);
      }
      var maxG = 6 * Math.PI / 180;
      var maxF = 12 * Math.PI / 180;
      var gp = controls.tvc && thrusting ? cmdP * maxG : 0;
      var gy = controls.tvc && thrusting ? cmdY * maxG : 0;
      var fp = controls.fins ? cmdP * maxF : 0;
      var fy = controls.fins ? cmdY * maxF : 0;
      st.gimbalP = gp;
      st.gimbalY = gy;
      st.finP = fp;
      st.finY = fy;

      var thrustB = [Math.sin(gp), Math.cos(Math.hypot(gp, gy)), -Math.sin(gy)];
      var tlen = hypot3(thrustB) || 1;
      thrustB[0] /= tlen; thrustB[1] /= tlen; thrustB[2] /= tlen;
      var signAx = vaB[1] >= 0 ? 1 : -1;
      var dragAx = qDyn * area * cd * signAx;
      var forceB = [
        thrustMag * thrustB[0],
        thrustMag * thrustB[1] - dragAx,
        thrustMag * thrustB[2]
      ];
      if (chuteCdA > 0 && speed > 0.05) {
        var D = qDyn * chuteCdA;
        var chuteB = qrotInv(st.q, [-D * va[0] / speed, -D * va[1] / speed, -D * va[2] / speed]);
        forceB[0] += chuteB[0];
        forceB[1] += chuteB[1];
        forceB[2] += chuteB[2];
      }
      var vn = Math.hypot(vaB[0], vaB[2]);
      var alpha = Math.atan2(vn, Math.max(0.4, vaB[1]));
      if (alpha > 1.2) alpha = 1.2;
      var Fn = 0;
      if (vn > 0.02 && chuteCdA === 0) {
        Fn = qDyn * area * cna * alpha / vn;
        forceB[0] -= vaB[0] * Fn;
        forceB[2] -= vaB[2] * Fn;
      }
      var finArea = Math.max((analysis.finFront || 0) * 8, area * 0.35);
      var kFin = qDyn * finArea * 2.2;
      var finB = [kFin * fp, 0, -kFin * fy];
      forceB[0] += finB[0];
      forceB[2] += finB[2];

      var Lnoz = Math.max(0.01, length - state.cg);
      var Lfin = Math.max(0.01, Lnoz * 0.9);
      var torque = [0, 0, 0];
      var rCp = [0, -lever, 0];
      var rNoz = [0, -Lnoz, 0];
      var rFin = [0, -Lfin, 0];
      var tn = cross(rCp, [-vaB[0] * Fn, 0, -vaB[2] * Fn]);
      var tt = cross(rNoz, [thrustMag * thrustB[0], thrustMag * thrustB[1], thrustMag * thrustB[2]]);
      var tf = cross(rFin, finB);
      torque[0] = tn[0] + tt[0] + tf[0];
      torque[1] = tn[1] + tt[1] + tf[1];
      torque[2] = tn[2] + tt[2] + tf[2];
      if (manual) {
        torque[2] += cmdP * Ipitch * 4;
        torque[0] += cmdY * Ipitch * 4;
        torque[1] += clamp(controls.roll || 0, -1, 1) * Iroll * 8;
      }
      if (chuteCdA > 0 && speed > 0.05) {
        /* Same canopy force, taken at the shroud joint instead of a spring
           that stands the nose at world up. +Y is the nose, so a joint
           forward of the CG has a positive Y arm. */
        var alongJ = (state.cg || 0) - plan.noseEnd;
        var chuteW = [-D * va[0] / speed, -D * va[1] / speed, -D * va[2] / speed];
        var tHang = cross([0, alongJ, 0], qrotInv(st.q, chuteW));
        torque[0] += tHang[0];
        torque[1] += tHang[1];
        torque[2] += tHang[2];
      }

      var forceW = qrot(st.q, forceB);
      var ax = forceW[0] / state.mass;
      var ay = forceW[1] / state.mass - g;
      var az = forceW[2] / state.mass;
      var aMag = Math.hypot(ax, ay, az);
      if (aMag > flight.maxAccel && st.phase !== "descent") flight.maxAccel = aMag;

      if (st.onRod && manual) st.onRod = false;
      if (!st.onRod) {
        st.w[0] += torque[0] / Ipitch * dt;
        st.w[1] += torque[1] / Iroll * dt;
        st.w[2] += torque[2] / Ipitch * dt;
        var damp = qDyn * area * cna * lever * lever / Ipitch;
        damp = Math.min(60, damp);
        st.w[0] *= Math.max(0, 1 - Math.min(0.4, damp * dt));
        st.w[2] *= Math.max(0, 1 - Math.min(0.4, damp * dt));
        st.w[1] *= Math.max(0, 1 - dt * 0.2);
        var wi;
        for (wi = 0; wi < 3; wi++) st.w[wi] = clamp(st.w[wi], -30, 30);
        qstep(st.q, st.w, dt);
      } else {
        st.q = rodQuat();
        st.w = [0, 0, 0];
        st.gimbalP = 0;
        st.gimbalY = 0;
      }

      st.vx += ax * dt;
      st.vy += ay * dt;
      st.vz += az * dt;
      st.x += st.vx * dt;
      st.y += st.vy * dt;
      st.z += st.vz * dt;

      if (st.onRod) {
        var rod = [Math.sin(theta0), Math.cos(theta0), 0];
        st.sRod += (st.vx * rod[0] + st.vy * rod[1] + st.vz * rod[2]) * dt;
        if (st.sRod < 0) st.sRod = 0;
        st.x = st.sRod * rod[0];
        st.y = st.sRod * rod[1];
        st.z = st.sRod * rod[2];
        var vAlong = st.vx * rod[0] + st.vy * rod[1] + st.vz * rod[2];
        if (vAlong < 0) vAlong = 0;
        st.vx = vAlong * rod[0];
        st.vy = vAlong * rod[1];
        st.vz = vAlong * rod[2];
        st.phase = st.sRod > 0 ? "rod" : "pad";
        if (st.sRod >= rodLen && vAlong > 0.2) {
          st.onRod = false;
          flight.events.push({ t: st.t, name: "rod clear", detail: st.sRod.toFixed(2) + " m" });
        }
      }

      if (!st.onRod && st.vy < 0 && st.t > 0.05) {
        if (flight.apogee < 0.4 && st.y <= 0) {
          st.y = 0;
          st.vy = 0;
          if (!manual) { st.vx = 0; st.vz = 0; }
        } else if (st.seenAbove || flight.apogee > 0.4) {
          var locals = intactLocals(st.q, state.cg);
          var low = 1e9;
          var li;
          for (li = 0; li < locals.length; li++) {
            var yy = st.y + qrot(st.q, locals[li])[1];
            if (yy < low) low = yy;
          }
          if (low <= launchGroundY() + 1e-4) {
            markGround(st.x, st.z);
            var lenG = Math.max(0.05, analysis.length || 0.3);
            solvePlane(
              st, state.mass,
              Math.max(1e-5, state.mass * lenG * lenG / 12),
              Math.max(1e-6, state.mass * Math.pow(analysis.radius || 0.012, 2) * 0.5),
              launchGroundY(), locals, dt
            );
            haltFlight(st.x, st.z);
          }
        }
      }

      var sp = Math.hypot(st.vx, st.vy, st.vz);
      if (sp > flight.maxSpeed) { flight.maxSpeed = sp; flight.maxSpeedTime = st.t; }
      if (st.y > flight.apogee) { flight.apogee = st.y; flight.apogeeTime = st.t; }
      if (st.y > 5) st.seenAbove = true;
      flight.range = Math.hypot(st.x, st.z);

      if (st.landed) {
        st.phase = "landed";
        st.thrust = 0;
      } else if (schedule) {
        advanceStages(dt);
      } else if (st.burning) {
        st.burnClock += dt;
        var dur = burnDuration(groups[st.groupIndex]);
        if (st.burnClock >= dur) {
          st.burning = false;
          st.thrust = 0;
          flight.events.push({ t: st.t, name: "burnout", detail: motorLabel(groups[st.groupIndex]) });
          var finished = groups[st.groupIndex][0] ? groups[st.groupIndex][0].stageIndex : null;
          var next = groups[st.groupIndex + 1];
          if (next && next.length) {
            if (finished != null) st.separated[finished] = true;
            st.groupIndex += 1;
            st.burning = true;
            st.burnClock = 0;
            flight.events.push({ t: st.t, name: "stage", detail: "ignition " + motorLabel(next) });
          } else {
            st.phase = chuteCdA > 0 ? "descent" : "coast";
          }
        } else if (!st.onRod) {
          st.phase = "boost";
        }
      } else if (!st.onRod && chuteCdA === 0 && st.phase !== "landed") {
        st.phase = "coast";
      }
      if (!st.landed && chuteCdA > 0) st.phase = "descent";

      if (!st.landed && !schedule) deployDevices(speed);
      st.t += dt;
      maybeRecord();
    }

    function step(wallDt, controls) {
      if (st.landed) return flight;
      var remain = Math.max(0, Math.min(1.2, wallDt || 0));
      var h = 0.002;
      while (remain > 1e-8 && !st.landed && st.t < 600) {
        var dt = Math.min(h, remain);
        substep(dt, controls);
        remain -= dt;
      }
      if (st.t >= 600 && !st.landed) {
        st.landed = true;
        st.phase = "stopped";
        if (flight.samples.length) flight.samples[flight.samples.length - 1].phase = "stopped";
        flight.events.push({ t: st.t, name: "stopped", detail: "time limit" });
      }
      return flight;
    }

    boot();
    return {
      flight: flight,
      step: step,
      reset: boot,
      done: function () { return st.landed || st.t >= 600; }
    };
  };

  function finite(v) { return isFinite(v) ? v : 0; }

  function eventName(type) {
    var t = String(type || "").toLowerCase().replace(/_/g, "");
    var map = {
      launch: "launch",
      ignition: "ignition",
      liftoff: "liftoff",
      launchrod: "rod clear",
      burnout: "burnout",
      ejectioncharge: "ejection",
      recoverydevicedeployment: "parachute",
      groundhit: "ground hit",
      apogee: "apogee",
      stageseparation: "stage",
      simulationend: "end",
      simwarn: "warning",
      tumble: "tumble"
    };
    return map[t] || t;
  }

  /* OpenRocket stores nose elevation from the horizontal (π/2 = straight up)
     and a heading phi = atan2(nose.x, nose.y) with +Y north. Ogive's pitch is
     0 nose-up and positive when the nose tips toward +X. */
  function ogivePitch(elev, phi, useY) {
    var horiz = Math.cos(elev);
    var along = useY ? horiz * Math.cos(phi) : horiz * Math.sin(phi);
    var up = Math.sin(elev);
    return Math.atan2(along, up);
  }

  Ogive.flightFromOpenRocket = function (payload, conditions) {
    conditions = conditions || {};
    var rows = payload.rows || [];
    var useY = false;
    if (rows.length) {
      var last = rows[rows.length - 1];
      useY = Math.abs(last[3]) > Math.abs(last[2]) * 1.5;
    }
    var events = (payload.events || []).map(function (ev) {
      return { t: finite(ev.t), name: eventName(ev.type), detail: "" };
    }).filter(function (ev) { return ev.name !== "end" && ev.name !== "launch"; });

    function timeOf(name) {
      var found = null;
      events.forEach(function (ev) {
        if (ev.name === name && (found == null || ev.t < found)) found = ev.t;
      });
      return found;
    }
    var tLiftoff = timeOf("liftoff");
    var tRod = timeOf("rod clear");
    var tBurn = timeOf("burnout");
    var tChute = timeOf("parachute");
    if (tChute == null) tChute = timeOf("ejection");
    var tGround = timeOf("ground hit");
    if (tGround == null) tGround = timeOf("landing");

    function phaseOf(t) {
      if (tGround != null && t >= tGround - 1e-4) return "landed";
      if (tChute != null && t >= tChute) return "descent";
      if (tBurn != null && t >= tBurn) return "coast";
      if (tRod != null && t >= tRod) return "boost";
      if (tLiftoff != null && t >= tLiftoff) return "rod";
      return "pad";
    }

    var samples = [];
    var prevX = 0;
    var prevT = 0;
    rows.forEach(function (row, i) {
      var t = finite(row[0]);
      var alt = finite(row[1]);
      var px = finite(row[2]);
      var py = finite(row[3]);
      var x = useY ? py : px;
      var vz = finite(row[4]);
      var speed = finite(row[5]);
      var theta = ogivePitch(finite(row[6]), finite(row[7]), useY);
      var dt = i === 0 ? 0.02 : Math.max(1e-4, t - prevT);
      var vx = i === 0 ? 0 : (x - prevX) / dt;
      prevX = x;
      prevT = t;
      var canopy = 0;
      var sway = 0;
      if (tChute != null && t >= tChute) {
        var u = Math.min(1, (t - tChute) / 0.7);
        canopy = u * u * (3 - 2 * u);
        sway = Math.sin((t - tChute) * 1.6) * 0.12 * canopy * Math.exp(-(t - tChute) * 0.12);
      }
      samples.push({
        t: t, x: x, z: alt, vx: vx, vz: vz, speed: speed,
        theta: theta, thrust: finite(row[8]), mass: finite(row[9]),
        ax: 0, az: finite(row[11]), accel: finite(row[10]),
        phase: phaseOf(t), cd: 0, canopy: canopy, sway: sway
      });
    });

    var summary = payload.summary || {};
    var apogee = finite(summary.apogee);
    var apogeeT = finite(summary.timeToApogee);
    var vmax = finite(summary.maxVelocity);
    var amax = finite(summary.maxAcceleration);
    if (!apogee) {
      samples.forEach(function (s) { if (s.z > apogee) { apogee = s.z; apogeeT = s.t; } });
    }
    if (!vmax) samples.forEach(function (s) { if (s.speed > vmax) vmax = s.speed; });
    var descentSamples = [];
    samples.forEach(function (s) { if (s.phase === "descent") descentSamples.push(-s.vz); });
    var descent = 0;
    if (descentSamples.length) {
      var lo = Math.min(descentSamples.length - 1, Math.floor(descentSamples.length * 0.35));
      var hi = Math.max(lo, Math.floor(descentSamples.length * 0.7));
      var sum = 0;
      for (var dj = lo; dj <= hi; dj++) sum += descentSamples[dj];
      descent = sum / (hi - lo + 1);
    }
    var end = samples.length ? samples[samples.length - 1] : { t: 0, x: 0, theta: 0 };
    return {
      engine: "openrocket",
      apogee: apogee,
      apogeeTime: apogeeT,
      maxSpeed: vmax,
      maxSpeedTime: 0,
      maxAccel: amax,
      flightTime: finite(summary.flightTime) || end.t,
      range: end.x,
      descentRate: descent,
      samples: samples,
      events: events,
      wind: payload.wind != null ? payload.wind : (conditions.wind || 0),
      rodLength: payload.rodLength != null ? payload.rodLength : (conditions.rodLength || 0),
      rodAngle: payload.rodAngle != null ? payload.rodAngle : (conditions.rodAngle || 0),
      theta0: samples.length ? samples[0].theta : 0,
      motors: [],
      warnings: payload.warnings || []
    };
  };

  /* OpenRocket's table already ends at the ground hit. Leave that pose.
     Apogee, max speed, and flight time stay the values OpenRocket reported. */
  Ogive.settleImpact = function (flight, spec) {
    if (!flight || flight.contactSettled) return flight;
    flight.contactSettled = true;
    return flight;
  };
})();
