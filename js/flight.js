/* Point-mass flight in the vertical plane of the wind.
   Thrust follows the body axis. Drag opposes the air-relative velocity.
   After the launch rod, a stable rocket weathervanes: its nose lags the
   airflow with a time constant set by the Barrowman restoring moment.
   Ogive.liveFlight is the real-time 6DOF sibling. It does not replace
   Ogive.simulate, which stays the precomputed table. */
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
     The chute stays with the part that contains it. A hollow transition
     lets the ejection charge through, and the nose cone is what leaves.
     A capped shoulder or a solid fill is a bulkhead: the charge opens the
     joint on the motor side of that bulkhead, and the transition leaves
     with everything fastened ahead of it. No shock cord means that piece
     flies free. */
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
    var cut = plug ? (plug.x || 0) + (plug.length || 0) : noseFace;
    var noseOnly = !plug || Math.abs(cut - noseFace) < 1e-3;
    function owner(part) {
      var p = part;
      while (p && p.parent && p.parent.kind !== "stage") p = p.parent;
      return p;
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
          pad: plan.pad || Math.max(0.012, plan.noseEnd - plan.noseCg)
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
        /* A section that descended nose-down is already past vertical.
           The nose-only piece never is, and its topple stays on cos. */
        var upright = Math.cos(p.theta);
        if (!plan.noseOnly && upright < 0) upright = -upright;
        p.z = Math.max(lieRadius, p.pad * upright);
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
        if (canopyNow > 0.15 && plan.chuteOnNose && plan.noseOnly) n.theta = easeAngle(n.theta, 0, dt / 0.45);
        else if (canopyNow > 0.15 && plan.chuteOnNose) n.theta = easeAngle(n.theta, Math.PI, dt / 0.45);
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

      /* A long ejected section hangs from the joint at its top. If the fin
         can stays on that same line, the cord runs down through the tube
         and looks tied to the nose tip. Spread them across the cord. */
      if (canopyNow > 0.15 && plan.cord > 0 && !plan.noseOnly && !n.landed && !b.landed) {
        var sep = n.x - b.x;
        var sign = Math.abs(sep) < 0.02 ? 1 : (sep > 0 ? 1 : -1);
        var gap = 0.42 - Math.abs(sep);
        if (gap > 0) {
          var push = gap * 6;
          n.vx += sign * push * dt;
          b.vx -= sign * push * dt;
        }
        for (pass = 0; pass < 4; pass++) constrainCord();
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
      warnings: rocket.warnings.slice()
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
      if (groups[st.groupIndex]) {
        groups[st.groupIndex].forEach(function (mount) { addMount(mount, !(burning && st.burnClock != null)); });
      }
      var gi;
      for (gi = 0; gi < st.groupIndex; gi++) {
        groups[gi].forEach(function (mount) { addMount(mount, true); });
      }
      var mass = Math.max(0.001, dry.mass + motorMass);
      var cg = (dry.moment + motorMoment) / mass;
      return { mass: mass, cg: cg, thrust: thrust };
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
        seenAbove: false,
        nextSample: 0,
        gimbalP: 0,
        gimbalY: 0,
        finP: 0,
        finY: 0,
        thrust: 0,
        canopyNow: 0,
        phase: groups[0] && groups[0].length ? "boost" : "pad"
      };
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
      flight.samples.push(sample);
      flight.flightTime = st.t;
      st.nextSample = st.t + 0.02;
    }

    function maybeRecord() {
      if (st.t + 1e-9 >= st.nextSample) record();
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
      function piece(mass, axialCg, alongSign, len) {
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
          I: Math.max(1e-5, mass * len * len / 12),
          Iroll: Math.max(1e-6, mass * Math.pow(analysis.radius || 0.015, 2) * 0.5),
          landed: false
        };
      }
      st.pieces = {
        noseCg: plan.noseCg,
        bodyCg: bodyCg,
        nose: piece(noseM, plan.noseCg, bodyM / total, plan.noseEnd),
        body: piece(bodyM, bodyCg, -noseM / total, plan.tail - plan.noseEnd)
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
        if (!n.landed) { n.vx -= j * invN * ux; n.vy -= j * invN * uy; n.vz -= j * invN * uz; }
        if (!b.landed) { b.vx += j * invB * ux; b.vy += j * invB * uy; b.vz += j * invB * uz; }
      }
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

    function touchPiece(piece, localEnds) {
      var i;
      for (i = 0; i < localEnds.length; i++) {
        var r = qrot(piece.q, localEnds[i]);
        var py = piece.y + r[1];
        if (py >= 0) continue;
        piece.y -= py;
        var omegaW = qrot(piece.q, piece.w);
        var vendY = piece.vy + (omegaW[2] * r[0] - omegaW[0] * r[2]);
        if (vendY < 0) {
          var rxnX = -r[2];
          var rxnZ = r[0];
          var denom = 1 / piece.mass + (rxnX * rxnX + rxnZ * rxnZ) / piece.I;
          var J = -vendY / denom;
          piece.vy += J / piece.mass;
          var angW = [J * rxnX, 0, J * rxnZ];
          var angB = qrotInv(piece.q, angW);
          piece.w[0] += angB[0] / piece.I;
          piece.w[1] += angB[1] / piece.Iroll;
          piece.w[2] += angB[2] / piece.I;
          piece.vx *= 0.9;
          piece.vz *= 0.9;
        }
      }
      var low = true;
      for (i = 0; i < localEnds.length; i++) {
        if (piece.y + qrot(piece.q, localEnds[i])[1] > 0.03) low = false;
      }
      var slow = Math.hypot(piece.vx, piece.vy, piece.vz) < 0.45 && hypot3(piece.w) < 0.6;
      if (low && slow) {
        piece.landed = true;
        piece.vx = 0; piece.vy = 0; piece.vz = 0;
        piece.w[0] = 0; piece.w[1] = 0; piece.w[2] = 0;
      }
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
      piece.w[0] *= Math.max(0, 1 - dt * 0.4);
      piece.w[1] *= Math.max(0, 1 - dt * 0.15);
      piece.w[2] *= Math.max(0, 1 - dt * 0.4);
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
      var noseChute = plan.chuteOnNose && chuteCdA > 0 ? { local: noseLocal, cdA: chuteCdA } : null;
      var bodyChute = !plan.chuteOnNose && chuteCdA > 0 ? { local: bodyLocal, cdA: chuteCdA } : null;
      stepPiece(n, dt, noseChute, small, atm);
      stepPiece(b, dt, bodyChute, bodyShape, atm);
      var pass;
      for (pass = 0; pass < 6; pass++) constrainCord();
      var noseLen = Math.max(0.02, plan.noseCg - (plan.nose ? (plan.nose.x || 0) : 0));
      touchPiece(n, [noseLocal, [0, noseLen, 0]]);
      var tail = Math.max(0.02, plan.tail - st.pieces.bodyCg);
      touchPiece(b, [bodyLocal, [0, -tail, 0]]);
      var top = Math.max(n.y, b.y);
      if (top > flight.apogee) { flight.apogee = top; flight.apogeeTime = st.t; }
      if (top > 5) st.seenAbove = true;
      if (st.canopyNow > 0.2) {
        var track = plan.chuteOnNose ? n : b;
        descentSum += -track.vy;
        descentN += 1;
        flight.descentRate = descentSum / descentN;
      }
      st.phase = "descent";
      if (n.landed && b.landed) {
        st.landed = true;
        st.phase = "landed";
        st.nextSample = st.t;
        flight.events.push({
          t: st.t,
          name: "landing",
          detail: Math.hypot(n.x, n.z).toFixed(1) + " m downrange"
        });
      }
      st.x = (plan.chuteOnNose ? n : b).x;
      st.y = (plan.chuteOnNose ? n : b).y;
      st.z = (plan.chuteOnNose ? n : b).z;
    }

    function substep(dt, controls) {
      if (st.landed || st.t > 600) {
        st.landed = true;
        return;
      }
      controls = controls || {};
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
        deployDevices(Math.hypot(st.vx, st.vy, st.vz));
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
      var cd = Ogive.dragCoefficient(rocket, speed, atm.rho, atm.sound, thrusting && chuteCdA === 0);
      var length = Math.max(0.05, analysis.length || 0.3);
      var lever = Math.max(0.005, (analysis.cp || length * 0.7) - state.cg);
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
      if (chuteCdA > 0) {
        var hang = qrotInv(st.q, [0, 1, 0]);
        torque[0] += hang[2] * Ipitch * 1.5;
        torque[2] += -hang[0] * Ipitch * 1.5;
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

      if (st.y <= 0 && !st.onRod) {
        if (flight.apogee < 0.5 && st.vy <= 0) {
          st.y = 0;
          st.vy = 0;
          if (!manual) { st.vx = 0; st.vz = 0; }
        } else if (st.t > 0.05) {
          st.y = 0;
          st.vx = 0; st.vy = 0; st.vz = 0;
          st.w[0] = 0; st.w[1] = 0; st.w[2] = 0;
          st.landed = true;
          st.phase = "landed";
          st.nextSample = st.t;
          flight.events.push({ t: st.t, name: "landing", detail: Math.hypot(st.x, st.z).toFixed(1) + " m downrange" });
        }
      }

      var sp = Math.hypot(st.vx, st.vy, st.vz);
      if (sp > flight.maxSpeed) { flight.maxSpeed = sp; flight.maxSpeedTime = st.t; }
      if (st.y > flight.apogee) { flight.apogee = st.y; flight.apogeeTime = st.t; }
      if (st.y > 5) st.seenAbove = true;
      flight.range = Math.hypot(st.x, st.z);

      if (st.burning) {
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
      if (chuteCdA > 0) st.phase = "descent";

      deployDevices(speed);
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
