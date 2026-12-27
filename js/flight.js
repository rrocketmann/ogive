/* Point-mass flight in the vertical plane of the wind.
   Thrust follows the body axis. Drag opposes the air-relative velocity.
   After the launch rod, a stable rocket weathervanes: its nose lags the
   airflow with a time constant set by the Barrowman restoring moment. */
var Ogive = Ogive || {};

(function () {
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
     The chute stays with the part that contains it. No shock cord means
     the nose is free when the ejection charge fires. */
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
    var noseMass = 0;
    var noseMoment = 0;
    if (nose) {
      each(nose, noseStage, function (part) {
        if (part.kind === "stage") return;
        var m = part.mass || 0;
        noseMass += m;
        noseMoment += m * (part.cg || 0);
      });
    }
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
      noseCg: nose && noseMass > 0 ? noseMoment / noseMass : (nose ? (nose.cg || 0) : 0),
      noseEnd: nose ? (nose.x || 0) + (nose.length || 0) : 0,
      tail: analysis.length || 0,
      cord: cordFound ? cord : 0,
      hasCord: cordFound && cord > 0,
      chute: chute,
      chuteOnNose: !!(chute && nose && belongsTo(chute, nose)),
      diameter: diameter,
      lineLength: lineLength,
      lineCount: lineCount,
      cd: chute ? (chute.cd || 0.75) : 0.75,
      color: color,
      kind: chute ? chute.kind : ""
    };
  };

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

    var dt = 0.002;
    var t = 0;
    var x = 0;
    var z = 0;
    var vx = 0;
    var vz = 0;
    var theta = theta0;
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
      if (burning && groups[groupIndex]) {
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
      /* Spent motors of earlier groups that are still attached. */
      for (var gi = 0; gi < groupIndex; gi++) {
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

    function easeAngle(current, target, rate) {
      var d = target - current;
      while (d > Math.PI) d -= Math.PI * 2;
      while (d < -Math.PI) d += Math.PI * 2;
      return current + d * Math.min(1, rate);
    }

    function ejectionDue(time) {
      if (!plan.nose) return false;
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
      pieces = {
        noseCg: plan.noseCg,
        bodyCg: bodyCg,
        nose: {
          x: x + alongX * -(plan.noseCg - state.cg),
          z: z + alongZ * -(plan.noseCg - state.cg),
          vx: vx + rel * alongX * (bodyM / total),
          vz: vz + rel * alongZ * (bodyM / total),
          theta: theta,
          mass: noseM,
          landed: false,
          pad: Math.max(0.012, plan.noseEnd - plan.noseCg)
        },
        body: {
          x: x + alongX * -(bodyCg - state.cg),
          z: z + alongZ * -(bodyCg - state.cg),
          vx: vx - rel * alongX * (noseM / total),
          vz: vz - rel * alongZ * (noseM / total),
          theta: theta,
          mass: bodyM,
          landed: false,
          pad: Math.max(0.02, plan.tail - bodyCg)
        }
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
        if (!n.landed) {
          n.vx -= j * invN * ux;
          n.vz -= j * invN * uz;
        }
        if (!b.landed) {
          b.vx += j * invB * ux;
          b.vz += j * invB * uz;
        }
      }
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

    function stepPieces() {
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
      var na = accel(n, n.landed ? 0 : noseCdA);
      var ba = accel(b, b.landed ? 0 : bodyCdA);
      if (!n.landed) {
        n.vx += na.ax * dt;
        n.vz += na.az * dt;
        n.x += n.vx * dt;
        n.z += n.vz * dt;
      }
      if (!b.landed) {
        b.vx += ba.ax * dt;
        b.vz += ba.az * dt;
        b.x += b.vx * dt;
        b.z += b.vz * dt;
      }
      var pass;
      for (pass = 0; pass < 6; pass++) constrainCord();
      /* A finned tube stands only when it touches already straight, with
         almost no sideways speed and the cord not pulling off to one side.
         Anything else falls onto its side, pivoting about the tail. */
      var lieRadius = Math.max(0.012, analysis.radius || 0.016);
      function touch(p, other) {
        if (p.landed || !(p.z < p.pad) || t <= 0.05) return;
        p.landed = true;
        p.lie = 0;
        if (Math.abs(p.theta) > 0.1) p.lie = Math.sign(p.theta);
        else if (Math.abs(p.vx) > 0.25) p.lie = Math.sign(p.vx) || 1;
        else if (other && Math.abs(other.x - p.x) > 0.2) p.lie = Math.sign(other.x - p.x) || 1;
        p.tailX = p.x - Math.sin(p.theta) * p.pad;
        p.vx = 0;
        p.vz = 0;
        if (!p.lie) p.z = p.pad;
      }
      function tip(p) {
        if (!p.landed) return;
        if (!p.lie) {
          p.z = p.pad;
          return;
        }
        p.theta = easeAngle(p.theta, p.lie * Math.PI * 0.5, dt / 0.28);
        p.z = Math.max(lieRadius, p.pad * Math.cos(p.theta));
        p.x = p.tailX + Math.sin(p.theta) * p.pad;
      }
      function down(p) {
        return p.landed && (!p.lie || Math.abs(Math.abs(p.theta) - Math.PI * 0.5) < 0.05);
      }
      touch(n, b);
      touch(b, n);
      tip(n);
      tip(b);
      var dx = n.x - b.x;
      var dz = n.z - b.z;
      var hang = Math.atan2(dx, dz);
      /* Under a canopy the shroud knot is up. The other piece hangs from the
         shock cord, forward end toward the knot, fins down. Once a piece has
         touched, this no longer holds it upright. */
      if (!n.landed) {
        if (canopyNow > 0.15 && plan.chuteOnNose) n.theta = easeAngle(n.theta, 0, dt / 0.45);
        else if (canopyNow > 0.15 && plan.cord > 0) n.theta = easeAngle(n.theta, hang, dt / 0.45);
        else if (Math.hypot(n.vx, n.vz) > 3) n.theta = easeAngle(n.theta, Math.atan2(n.vx - wind, n.vz), dt / 0.3);
        else n.theta = easeAngle(n.theta, hang, dt / 0.35);
      }
      if (!b.landed) {
        if (canopyNow > 0.15 && !plan.chuteOnNose) b.theta = easeAngle(b.theta, 0, dt / 0.45);
        else if (canopyNow > 0.15 && plan.cord > 0 && plan.chuteOnNose) b.theta = easeAngle(b.theta, hang, dt / 0.45);
        else if (canopyNow > 0.15 && plan.cord > 0) b.theta = easeAngle(b.theta, 0, dt / 0.45);
        else if (Math.hypot(b.vx, b.vz) > 3) b.theta = easeAngle(b.theta, Math.atan2(b.vx - wind, b.vz), dt / 0.3);
        else b.theta = easeAngle(b.theta, hang, dt / 0.35);
      }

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
      if (down(n) && down(b)) {
        landed = true;
        phase = "landed";
        events.push({ t: t, name: "landing", detail: Math.abs(x).toFixed(1) + " m downrange" });
      }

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
          bodyX: b.x, bodyZ: b.z, bodyTheta: b.theta
        });
        nextSample += 0.02;
      }
      t += dt;
    }

    while (!landed && steps < maxSteps && t < 600) {
      steps++;
      chuteCdA = 0;
      canopyNow = 0;
      for (var ci = 0; ci < devices.length; ci++) {
        if (!deployed[ci]) continue;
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
      var state = massState(timeInBurn, burning);
      var atm = isa(ground + z);
      var vax = vx - wind;
      var vaz = vz;
      var speed = Math.hypot(vax, vaz);
      var thrusting = burning && state.thrust > 0.05;
      var cd = Ogive.dragCoefficient(rocket, speed, atm.rho, atm.sound, thrusting && chuteCdA === 0);
      var q = 0.5 * atm.rho * speed * speed;
      var area = analysis.refArea || 1e-4;

      var bx = Math.sin(theta);
      var by = Math.cos(theta);
      var ax;
      var az;

      if (chuteCdA > 0) {
        var spd = speed + 1e-6;
        var D = q * chuteCdA;
        ax = spd > 0 ? -D * vax / spd / state.mass : 0;
        az = (spd > 0 ? -D * vaz / spd / state.mass : 0) - g;
        /* The canopy hangs the nose toward vertical. Drag stays along the
           velocity, so this only changes the picture, not the apogee. */
        if (canopyNow > 0.2) {
          var hang = Math.min(1, (canopyNow - 0.2) / 0.55);
          theta += (0 - theta) * Math.min(1, dt / 0.4) * hang;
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
        var lever = Math.max(0.01, (analysis.cp || 0) - state.cg);
        var cna = Math.max(2, analysis.cna || 10);
        var tau = state.inertia * Math.max(speed, 2) / (q * area * cna * lever * lever + 0.02);
        tau = Math.max(0.04, Math.min(1.5, tau));
        var target = gamma;
        theta += (target - theta) * Math.min(1, dt / tau);
        phase = thrusting ? "boost" : "coast";
      }

      var aMag = Math.hypot(ax, az);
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

      if (z < 0 && t > 0.05) {
        z = 0;
        vx = 0;
        vz = 0;
        landed = true;
        phase = "landed";
        events.push({ t: t, name: "landing", detail: Math.abs(x).toFixed(1) + " m downrange" });
      }

      var sp = Math.hypot(vx, vz);
      if (sp > vmax) { vmax = sp; vmaxT = t; }
      if (z > apogee) { apogee = z; apogeeT = t; }
      if (z > 5) seenAbove = true;

      /* Burnout and staging. */
      if (burning) {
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

      deployDevices();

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
          bodyX: x, bodyZ: z, bodyTheta: theta
        });
        nextSample += 0.02;
      }
      t += dt;
    }

    if (!landed) {
      events.push({ t: t, name: "stopped", detail: "time limit" });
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
      warnings: rocket.warnings.slice()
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
      groundhit: "landing",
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
    var tGround = timeOf("landing");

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
})();
