/* Ogive. One orbit frame: yaw 0 puts the eye on +Z, positive yaw moves it toward +X.
   Screen right at that pose is world +X, from cameraBasis (forward × up). */
var Ogive = Ogive || {};

(function () {
  var rocket = null;
  var flight = null;
  var decals = {};
  var selected = null;
  var playing = false;
  var playTime = 0;
  var quality = "draft";
  var interacting = false;
  var traceGen = 0;
  var tracing = false;
  var lastTick = 0;
  var fileName = "";
  var fileBuffer = null;
  var orToken = 0;
  var orTimer = 0;
  var orServer = false;
  var lastGroundY = 0;
  var live = null;
  var keys = {};
  var stickThrottle = 1;
  var hintText = "Drag to orbit. Scroll to zoom. Click a part.";

  var orbit = { yaw: 0.72, pitch: 0.22, dist: 1.15, targetY: 0.04, mode: "orbit" };

  var canvas = document.getElementById("view");
  var stage = canvas.parentElement || canvas;
  // The 2D context is only the raytracer fallback. Taking it now would block
  // WebGL on this canvas, and the GPU view would swap in a new one while
  // these listeners stayed on the detached canvas.
  var ctx = null;
  function view2d() {
    if (!ctx) ctx = canvas.getContext("2d");
    return ctx;
  }
  var chart = document.getElementById("chart");
  var chartCtx = chart.getContext("2d");
  var pixels = null;
  var imageData = null;
  var W = 0;
  var H = 0;

  var el = {
    status: document.getElementById("status"),
    name: document.getElementById("rocket-name"),
    meta: document.getElementById("rocket-meta"),
    mass: document.getElementById("mass-stats"),
    caliber: document.getElementById("caliber"),
    caliberFill: document.getElementById("caliber-fill"),
    tree: document.getElementById("tree"),
    config: document.getElementById("config"),
    wind: document.getElementById("wind"),
    windOut: document.getElementById("wind-out"),
    rod: document.getElementById("rod"),
    rodOut: document.getElementById("rod-out"),
    angle: document.getElementById("angle"),
    angleOut: document.getElementById("angle-out"),
    readout: document.getElementById("readout"),
    play: document.getElementById("play"),
    reset: document.getElementById("reset"),
    rate: document.getElementById("rate"),
    scrub: document.getElementById("scrub"),
    events: document.getElementById("events"),
    warnings: document.getElementById("warnings"),
    hint: document.getElementById("hint"),
    engine: document.getElementById("engine"),
    sim: document.getElementById("sim"),
    note: document.getElementById("engine-note"),
    hud: document.getElementById("hud"),
    controls: document.getElementById("control-checks"),
    cameraMode: document.getElementById("camera"),
    tvc: document.getElementById("tvc"),
    fins: document.getElementById("fins"),
    manual: document.getElementById("manual")
  };

  function status(text) { el.status.textContent = text || ""; }

  function orbitEye() {
    var cp = Math.cos(orbit.pitch);
    var sp = Math.sin(orbit.pitch);
    var cy = Math.cos(orbit.yaw);
    var sy = Math.sin(orbit.yaw);
    return [
      orbit.dist * cp * sy,
      orbit.targetY + orbit.dist * sp,
      orbit.dist * cp * cy
    ];
  }

  function camera() {
    var eye = orbitEye();
    var floorY = lastGroundY + 0.05;
    if (eye[1] < floorY) eye[1] = floorY;
    return { eye: eye, target: [0, orbit.targetY, 0], up: [0, 1, 0], fov: 28 };
  }

  function currentSim() {
    if (!rocket || !rocket.simulations.length) return null;
    var i = parseInt(el.sim.value, 10);
    if (!isFinite(i) || i < 0 || i >= rocket.simulations.length) i = 0;
    return rocket.simulations[i];
  }

  function conditions() {
    var base = (currentSim() && currentSim().conditions) || {};
    return {
      configId: el.config.value || base.configId || (rocket && rocket.defaultConfigId) || "",
      rodLength: parseFloat(el.rod.value),
      rodAngle: parseFloat(el.angle.value),
      wind: parseFloat(el.wind.value),
      launchIntoWind: base.launchIntoWind !== false,
      altitude: base.altitude || 0,
      windDirection: base.windDirection
    };
  }

  function chuteSpec() {
    if (rocket && Ogive.recoveryPlan) return Ogive.recoveryPlan(rocket);
    return {
      diameter: 0.42, lineLength: 0.3, lineCount: 6, cord: 0,
      chuteOnNose: 0, color: [0.86, 0.22, 0.12]
    };
  }

  function gpuOn() {
    return !!(window.OgiveView || window.OgiveViewPending);
  }

  function sampleAt(t) {
    var idleTheta = flight ? flight.theta0 : 0;
    if (!flight || !flight.samples.length) {
      return { t: 0, x: 0, z: 0, theta: idleTheta, thrust: 0, speed: 0, accel: 0, phase: "pad" };
    }
    var s = flight.samples;
    if (t <= s[0].t) return s[0];
    if (t >= s[s.length - 1].t) return s[s.length - 1];
    var lo = 0;
    var hi = s.length - 1;
    while (hi - lo > 1) {
      var mid = (lo + hi) >> 1;
      if (s[mid].t < t) lo = mid;
      else hi = mid;
    }
    var a = s[lo];
    var b = s[hi];
    var u = (t - a.t) / Math.max(1e-6, b.t - a.t);
    function lerp(k) { return a[k] + (b[k] - a[k]) * u; }
    function opt(sample, key) {
      var v = sample[key];
      return v == null || !isFinite(v) ? 0 : v;
    }
    function mix(key) { return opt(a, key) + (opt(b, key) - opt(a, key)) * u; }
    function quatOf(prefix) {
      var aw = a[prefix + "w"];
      var bw = b[prefix + "w"];
      if (aw == null || bw == null || !isFinite(aw) || !isFinite(bw)) return null;
      var ax = a[prefix + "x"] || 0, ay = a[prefix + "y"] || 0, az = a[prefix + "z"] || 0;
      var bx = b[prefix + "x"] || 0, by = b[prefix + "y"] || 0, bz = b[prefix + "z"] || 0;
      if (aw * bw + ax * bx + ay * by + az * bz < 0) {
        bw = -bw; bx = -bx; by = -by; bz = -bz;
      }
      var w = aw + (bw - aw) * u;
      var x = ax + (bx - ax) * u;
      var y = ay + (by - ay) * u;
      var z = az + (bz - az) * u;
      var n = Math.hypot(w, x, y, z) || 1;
      return { w: w / n, x: x / n, y: y / n, z: z / n };
    }
    return {
      t: t,
      x: lerp("x"),
      y: mix("y"),
      z: lerp("z"),
      speed: lerp("speed"),
      theta: lerp("theta"),
      thrust: lerp("thrust"),
      accel: lerp("accel"),
      canopy: mix("canopy"),
      sway: mix("sway"),
      separated: (u < 0.5 ? a.separated : b.separated) || 0,
      noseX: mix("noseX"),
      noseY: mix("noseY"),
      noseZ: mix("noseZ"),
      noseTheta: mix("noseTheta"),
      bodyX: mix("bodyX"),
      bodyY: mix("bodyY"),
      bodyZ: mix("bodyZ"),
      bodyTheta: mix("bodyTheta"),
      q: quatOf("q"),
      noseQ: quatOf("noseQ"),
      bodyQ: quatOf("bodyQ"),
      gimbalP: mix("gimbalP"),
      gimbalY: mix("gimbalY"),
      finP: mix("finP"),
      finY: mix("finY"),
      phase: u < 0.5 ? a.phase : b.phase,
      burnStage: u < 0.5 ? a.burnStage : b.burnStage,
      stages: mixStages(a.stages, b.stages, u)
    };
  }

  function mixStages(listA, listB, u) {
    if (!listA && !listB) return null;
    var byIndex = {};
    function take(list, side) {
      (list || []).forEach(function (s) {
        if (!s || s.stageIndex == null) return;
        if (!byIndex[s.stageIndex]) byIndex[s.stageIndex] = {};
        byIndex[s.stageIndex][side] = s;
      });
    }
    take(listA, "a");
    take(listB, "b");
    var out = [];
    Object.keys(byIndex).forEach(function (key) {
      var pair = byIndex[key];
      var sa = pair.a || pair.b;
      var sb = pair.b || pair.a;
      var shown = u < 0.5 ? pair.a : pair.b;
      if (!shown || !shown.separated) return;
      function lv(k) {
        var av = sa[k];
        var bv = sb[k];
        if (av == null || !isFinite(av)) return bv;
        if (bv == null || !isFinite(bv)) return av;
        return av + (bv - av) * u;
      }
      var pose = {
        stageIndex: sa.stageIndex,
        separated: 1,
        x: lv("x"),
        y: lv("y"),
        z: lv("z"),
        theta: lv("theta"),
        axialCg: sa.axialCg != null ? sa.axialCg : sb.axialCg
      };
      if (isFinite(sa.qw) && isFinite(sb.qw)) {
        var aw = sa.qw, ax = sa.qx || 0, ay = sa.qy || 0, az = sa.qz || 0;
        var bw = sb.qw, bx = sb.qx || 0, by = sb.qy || 0, bz = sb.qz || 0;
        if (aw * bw + ax * bx + ay * by + az * bz < 0) {
          bw = -bw; bx = -bx; by = -by; bz = -bz;
        }
        var w = aw + (bw - aw) * u;
        var x = ax + (bx - ax) * u;
        var y = ay + (by - ay) * u;
        var z = az + (bz - az) * u;
        var n = Math.hypot(w, x, y, z) || 1;
        pose.q = { w: w / n, x: x / n, y: y / n, z: z / n };
      }
      out.push(pose);
    });
    return out.length ? out : null;
  }

  function quatFrom(sample, prefix) {
    if (!sample) return null;
    if (prefix === "q" && sample.q) return sample.q;
    if (prefix === "noseQ" && sample.noseQ) return sample.noseQ;
    if (prefix === "bodyQ" && sample.bodyQ) return sample.bodyQ;
    var w = sample[prefix + "w"];
    if (w == null || !isFinite(w)) return null;
    return {
      w: w,
      x: sample[prefix + "x"] || 0,
      y: sample[prefix + "y"] || 0,
      z: sample[prefix + "z"] || 0
    };
  }

  function currentView() {
    var s = sampleAt(playTime);
    var cond = conditions();
    var rec = (flight && flight.recovery) || chuteSpec();
    var showThrust = playTime > 0.02 ? s.thrust : 0;
    return {
      altitude: Math.max(0, s.z || 0),
      theta: s.theta || 0,
      thrust: showThrust,
      downrange: s.x || 0,
      lateral: s.y || 0,
      q: quatFrom(s, "q"),
      gimbalP: s.gimbalP || 0,
      gimbalY: s.gimbalY || 0,
      finP: s.finP || 0,
      finY: s.finY || 0,
      rodLength: flight ? flight.rodLength : cond.rodLength,
      rodTheta: flight ? flight.theta0 : (cond.launchIntoWind !== false ? -1 : 1) * cond.rodAngle * Math.PI / 180,
      selected: selected,
      decals: decals,
      canopy: s.canopy || 0,
      sway: s.sway || 0,
      time: s.t || playTime || 0,
      canopyDiameter: rec.diameter,
      lineLength: rec.lineLength,
      lineCount: rec.lineCount || 6,
      cordLength: rec.cord || 0,
      chuteOnNose: rec.chuteOnNose ? 1 : 0,
      noseOnly: rec.noseOnly ? 1 : 0,
      clothColor: rec.color || [0.86, 0.22, 0.12],
      separated: s.separated || 0,
      noseX: s.noseX || 0,
      noseY: s.noseY || 0,
      noseZ: s.noseZ || 0,
      noseTheta: s.noseTheta || 0,
      noseQ: quatFrom(s, "noseQ"),
      bodyX: s.bodyX || 0,
      bodyY: s.bodyY || 0,
      bodyZ: s.bodyZ || 0,
      bodyTheta: s.bodyTheta || 0,
      bodyQ: quatFrom(s, "bodyQ"),
      noseCg: flight && flight.sections ? flight.sections.noseCg : 0,
      bodyCg: flight && flight.sections ? flight.sections.bodyCg : 0,
      noseEnd: flight && flight.sections ? flight.sections.noseEnd : (rec.noseEnd || 0),
      tail: flight && flight.sections ? flight.sections.tail : (rec.tail || 0),
      wind: flight ? (flight.wind || 0) : cond.wind,
      phase: s.phase || "",
      stages: s.stages || null,
      burnStage: s.burnStage
    };
  }

  function fmt(n, digits, unit) {
    if (n == null || !isFinite(n)) return "—";
    return n.toFixed(digits) + (unit || "");
  }

  function configLabel(cfg) {
    var mounts = cfg.mounts || [];
    if (!mounts.length) return "Empty";
    return mounts.map(function (m) {
      var des = (m.motor && m.motor.designation) || "motor";
      var delay = m.motor && !m.motor.plugged ? m.motor.delay : null;
      if (delay != null && des.indexOf(String(delay)) < 0) des += "-" + delay;
      if (m.motor && m.motor.plugged && !/p$/i.test(des)) des += "-P";
      return (m.count > 1 ? m.count + "× " : "") + des;
    }).join(" + ");
  }

  function fillConfigs() {
    el.config.innerHTML = "";
    rocket.configs.forEach(function (cfg) {
      var opt = document.createElement("option");
      opt.value = cfg.id;
      opt.textContent = configLabel(cfg);
      if (cfg.isDefault || cfg.id === rocket.defaultConfigId) opt.selected = true;
      el.config.appendChild(opt);
    });
  }

  function fillSims() {
    el.sim.innerHTML = "";
    rocket.simulations.forEach(function (sim, i) {
      var opt = document.createElement("option");
      opt.value = String(i);
      opt.textContent = sim.name || ("Simulation " + (i + 1));
      el.sim.appendChild(opt);
    });
  }

  function raiseMax(input, value) {
    var max = parseFloat(input.max);
    if (value > max) input.max = String(value);
    var min = parseFloat(input.min);
    if (value < min) input.min = String(value);
  }

  function fillConditions() {
    var cond = (currentSim() && currentSim().conditions) || {};
    raiseMax(el.wind, cond.wind || 0);
    raiseMax(el.rod, cond.rodLength != null ? cond.rodLength : 1);
    raiseMax(el.angle, cond.rodAngle || 0);
    el.wind.value = cond.wind || 0;
    el.rod.value = cond.rodLength != null ? cond.rodLength : 1;
    el.angle.value = cond.rodAngle || 0;
    if (cond.configId) el.config.value = cond.configId;
    syncOutputs();
  }

  function syncOutputs() {
    el.windOut.textContent = parseFloat(el.wind.value).toFixed(1);
    el.rodOut.textContent = parseFloat(el.rod.value).toFixed(2);
    el.angleOut.textContent = parseFloat(el.angle.value).toFixed(1);
  }

  function frameCamera() {
    var scene = Ogive.buildScene(rocket, {
      altitude: 0, theta: 0, thrust: 0, downrange: 0, canopy: 0, rodLength: 0
    });
    lastGroundY = scene.groundY;
    var height = Math.max(0.25, (scene.bounds.maxY - scene.bounds.minY) || rocket.analysis.length || 0.4);
    orbit.targetY = scene.centerY;
    var fit = (height * 1.45) / Math.tan(14 * Math.PI / 180);
    orbit.rocketFit = Math.max(fit, height * 2.4);
    if (orbit.mode && orbit.mode !== "orbit") {
      applyCameraMode(orbit.mode);
      return;
    }
    orbit.dist = orbit.rocketFit;
    orbit.yaw = 0.85;
    orbit.pitch = 0.32;
    // The pad is the middle of the map. Pull back enough to read the slope.
    if (window.OgiveSiteState === "ready") {
      orbit.dist = Math.max(orbit.dist, 36);
      orbit.pitch = 0.14;
      orbit.yaw = 0.85;
    }
    orbit.zoomed = false;
    orbit.saved = { yaw: orbit.yaw, pitch: orbit.pitch, dist: orbit.dist };
  }

  /* Orbit is the drag camera. Up, side, and down are lenses on the rocket,
     so their distance is a field of view. Rail and ground stay at the pad.
     Scroll still changes the distance or the lens. */
  function applyCameraMode(mode) {
    var prev = orbit.mode || "orbit";
    if (prev === "orbit" && mode !== "orbit") {
      orbit.saved = { yaw: orbit.yaw, pitch: orbit.pitch, dist: orbit.dist };
    }
    orbit.mode = mode || "orbit";
    if (orbit.mode === "orbit") {
      if (orbit.saved) {
        orbit.yaw = orbit.saved.yaw;
        orbit.pitch = orbit.saved.pitch;
        orbit.dist = orbit.saved.dist;
      }
      syncControlVisibility();
      return;
    }
    var pov = orbit.mode === "up" || orbit.mode === "side" || orbit.mode === "down";
    var remembered = orbit.modeZoom && orbit.modeZoom[orbit.mode];
    if (remembered != null) orbit.dist = remembered;
    else if (orbit.mode === "rail") orbit.dist = 0.55;
    else if (orbit.mode === "ground") orbit.dist = 10;
    else if (pov) orbit.dist = 55;
    else orbit.dist = 4.5;
    syncControlVisibility();
  }

  function stat(label, value) {
    var wrap = document.createElement("div");
    var dt = document.createElement("dt");
    var dd = document.createElement("dd");
    dt.textContent = label;
    dd.textContent = value;
    wrap.appendChild(dt);
    wrap.appendChild(dd);
    return wrap;
  }

  function renderIdentity() {
    var a = rocket.analysis;
    el.name.textContent = rocket.name || "Rocket";
    var bits = [];
    if (rocket.designer) bits.push(rocket.designer);
    if (fileName) bits.push(fileName);
    el.meta.textContent = bits.join(" · ");
    el.mass.innerHTML = "";
    el.mass.appendChild(stat("Length", fmt(a.length * 100, 1, " cm")));
    el.mass.appendChild(stat("Diameter", fmt(a.diameter * 100, 2, " cm")));
    el.mass.appendChild(stat("Dry", fmt(a.dryMass * 1000, 1, " g")));
    el.mass.appendChild(stat("Wet", fmt(a.wetMass * 1000, 1, " g")));
    el.mass.appendChild(stat("CG", fmt(a.wetCg * 100, 1, " cm")));
    el.mass.appendChild(stat("CP", fmt(a.cp * 100, 1, " cm")));
    var cal = a.caliber;
    el.caliber.textContent = isFinite(cal) ? cal.toFixed(2) + " cal" : "—";
    var pct = Math.max(0, Math.min(100, (cal / 4) * 100));
    el.caliberFill.style.width = pct + "%";
  }

  function buildTree() {
    el.tree.innerHTML = "";
    function add(part, depth) {
      var btn = document.createElement("button");
      btn.type = "button";
      btn.className = "part";
      btn.style.paddingLeft = (8 + depth * 12) + "px";
      var id = part.id || part.name;
      if (id && id === selected) btn.className += " on";
      var label = document.createElement("b");
      label.textContent = part.name || part.kind;
      label.style.fontWeight = "500";
      var mass = document.createElement("span");
      if (part.mass > 0.00005) mass.textContent = (part.mass * 1000).toFixed(1) + " g";
      btn.appendChild(label);
      btn.appendChild(mass);
      btn.addEventListener("click", function () {
        selected = selected === id ? null : id;
        buildTree();
        restartTrace();
      });
      el.tree.appendChild(btn);
      (part.kids || []).forEach(function (kid) { add(kid, depth + 1); });
    }
    rocket.stages.forEach(function (stage) { add(stage, 0); });
  }

  function readoutCard(label, value) {
    var div = document.createElement("div");
    var strong = document.createElement("strong");
    var span = document.createElement("span");
    strong.textContent = value;
    span.textContent = label;
    div.appendChild(strong);
    div.appendChild(span);
    return div;
  }

  function renderFlight() {
    var s = sampleAt(playTime);
    el.readout.innerHTML = "";
    if (!flight) {
      el.readout.appendChild(readoutCard("Apogee", "—"));
      return;
    }
    el.readout.appendChild(readoutCard("Apogee", fmt(flight.apogee, 0, " m")));
    el.readout.appendChild(readoutCard("Max speed", fmt(flight.maxSpeed, 1, " m/s")));
    el.readout.appendChild(readoutCard("Max accel", fmt(flight.maxAccel, 0, " m/s²")));
    el.readout.appendChild(readoutCard("Now", fmt(s.z, 0, " m · ") + fmt(s.speed, 0, " m/s")));
    el.readout.appendChild(readoutCard("Range", fmt(Math.abs(flight.range), 0, " m")));
    el.readout.appendChild(readoutCard("Descent", fmt(flight.descentRate, 1, " m/s")));
    var hitAt = null;
    (flight.events || []).forEach(function (ev) {
      if (ev.name !== "ground hit" && ev.name !== "landing") return;
      if (hitAt == null || ev.t < hitAt) hitAt = ev.t;
    });
    el.readout.appendChild(readoutCard("Ground hit", hitAt == null ? "—" : fmt(hitAt, 2, " s")));
    el.scrub.max = String(Math.max(0.001, flight.flightTime));
    el.scrub.value = String(Math.min(playTime, flight.flightTime));
    el.events.innerHTML = "";
    flight.events.forEach(function (ev) {
      var li = document.createElement("li");
      var name = document.createElement("span");
      name.textContent = ev.name + (ev.detail ? " · " + ev.detail : "");
      var time = document.createElement("b");
      time.textContent = ev.t.toFixed(2) + " s";
      li.appendChild(name);
      li.appendChild(time);
      el.events.appendChild(li);
    });
    var warns = (rocket.warnings || []).filter(function (w, i, arr) { return arr.indexOf(w) === i; });
    el.warnings.textContent = warns.join(" ");
    el.play.textContent = playing ? "Pause" : (playbackEnded() ? "Replay" : "Play");
    if (el.hud) {
      var eng = flight.engine === "openrocket" ? "OpenRocket" : "Ogive";
      el.hud.textContent = eng + "   " + fmt(playTime, 1, " s") + "   " + fmt(s.z, 0, " m") + "   " + fmt(s.speed, 0, " m/s");
    }
  }

  function drawChart() {
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var rect = chart.getBoundingClientRect();
    var w = Math.max(10, Math.round(rect.width * dpr));
    var h = Math.max(10, Math.round(rect.height * dpr));
    if (chart.width !== w || chart.height !== h) {
      chart.width = w;
      chart.height = h;
    }
    var g = chartCtx;
    g.clearRect(0, 0, w, h);
    g.fillStyle = "#ffffff";
    g.fillRect(0, 0, w, h);
    if (!flight || flight.samples.length < 2) return;
    var samples = flight.samples;
    var tmax = Math.max(0.001, flight.flightTime);
    var zmax = Math.max(1, flight.apogee * 1.08);
    var vmax = Math.max(1, flight.maxSpeed * 1.08);
    function xOf(t) { return (t / tmax) * (w - 8) + 4; }
    function yAlt(z) { return h - 8 - (z / zmax) * (h - 16); }
    function yVel(v) { return h - 8 - (v / vmax) * (h - 16); }

    g.strokeStyle = "#e6e6e6";
    g.lineWidth = dpr;
    g.beginPath();
    for (var gi = 0; gi <= 4; gi++) {
      var gy = 8 + (h - 16) * gi / 4;
      g.moveTo(4, gy);
      g.lineTo(w - 4, gy);
    }
    g.stroke();

    g.beginPath();
    samples.forEach(function (s, i) {
      var x = xOf(s.t);
      var y = yAlt(s.z);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    });
    g.strokeStyle = "#1a5fb4";
    g.lineWidth = 1.5 * dpr;
    g.stroke();

    g.beginPath();
    samples.forEach(function (s, i) {
      var x = xOf(s.t);
      var y = yVel(s.speed);
      if (i === 0) g.moveTo(x, y);
      else g.lineTo(x, y);
    });
    g.strokeStyle = "#c01c28";
    g.lineWidth = 1.2 * dpr;
    g.stroke();

    var px = xOf(playTime);
    g.strokeStyle = "#222222";
    g.lineWidth = dpr;
    g.beginPath();
    g.moveTo(px, 4);
    g.lineTo(px, h - 4);
    g.stroke();
  }

  function layoutCanvas() {
    var rect = canvas.getBoundingClientRect();
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    var scale = quality === "fine" && !playing && !interacting ? 1 : 0.58;
    var w = Math.max(64, Math.round(rect.width * dpr * scale));
    var h = Math.max(64, Math.round(rect.height * dpr * scale));
    var longEdge = Math.max(w, h);
    var cap = quality === "fine" && !playing && !interacting ? 900 : 520;
    if (longEdge > cap) {
      var k = cap / longEdge;
      w = Math.round(w * k);
      h = Math.round(h * k);
    }
    if (w === W && h === H && pixels) return;
    W = w;
    H = h;
    canvas.width = W;
    canvas.height = H;
    pixels = new Uint8ClampedArray(W * H * 4);
    imageData = new ImageData(pixels, W, H);
  }

  var pendingTrace = false;

  function presentNow(buffer, samples, y0, y1) {
    Ogive.present(buffer, W, H, samples, pixels, y0, y1);
    view2d().putImageData(imageData, 0, 0);
  }

  function restartTrace() {
    if (gpuOn()) return;
    if (tracing) {
      pendingTrace = true;
      return;
    }
    beginTrace();
  }

  function beginTrace() {
    pendingTrace = false;
    if (!rocket) return;
    tracing = true;
    traceGen += 1;
    var gen = traceGen;
    layoutCanvas();
    var scene = Ogive.buildScene(rocket, currentView());
    var cam = camera();
    var samples = quality === "fine" && !playing && !interacting ? 3 : 1;
    var buffer = new Float64Array(W * H * 3);
    var y = 0;
    var sample = 0;
    var band = Math.max(18, Math.round(H / 6));
    function step(schedule) {
      if (gen !== traceGen) {
        tracing = false;
        return;
      }
      try {
        var y0 = y;
        var y1 = Math.min(H, y + band);
        Ogive.traceBand(scene, cam, W, H, y0, y1, buffer, sample, samples);
        y = y1;
        presentNow(buffer, sample + 1, y0, y1);
      } catch (err) {
        tracing = false;
        status(err && err.message ? err.message : String(err));
        return;
      }
      if (y >= H) {
        sample += 1;
        y = 0;
        if (sample >= samples) {
          tracing = false;
          if (pendingTrace) beginTrace();
          return;
        }
      }
      if (schedule) requestAnimationFrame(function () { step(true); });
    }
    if (!playing && !interacting && samples === 1) {
      while (tracing) step(false);
    } else {
      step(true);
    }
  }

  function near(a, b, tol) {
    return Math.abs((a || 0) - (b || 0)) <= tol;
  }

  function embeddedFlight(cond) {
    var sim = currentSim();
    if (!sim || !sim.stored || !sim.stored.rows || sim.stored.rows.length < 2) return null;
    var sc = sim.conditions || {};
    if (!near(cond.wind, sc.wind, 0.051)) return null;
    if (!near(cond.rodLength, sc.rodLength, 0.021)) return null;
    if (!near(cond.rodAngle, sc.rodAngle, 0.21)) return null;
    if (cond.configId && sc.configId && cond.configId !== sc.configId) return null;
    var next = Ogive.flightFromOpenRocket(sim.stored, cond);
    next.recovery = chuteSpec();
    settleOpenRocket(next);
    return next;
  }

  function ogiveFlight(cond) {
    var next = Ogive.simulate(rocket, {
      configId: cond.configId,
      conditions: cond,
      wind: cond.wind,
      rodLength: cond.rodLength,
      rodAngle: cond.rodAngle
    });
    next.recovery = chuteSpec();
    return next;
  }

  function settleOpenRocket(next) {
    if (!next || !rocket || !rocket.analysis || !Ogive.settleImpact) return next;
    var a = rocket.analysis;
    return Ogive.settleImpact(next, {
      length: a.length,
      cg: a.dryCg || a.wetCg,
      wetCg: a.wetCg,
      radius: a.radius,
      mass: a.dryMass || a.wetMass
    });
  }

  function applyFlight(next) {
    flight = next;
    if (flight && playTime > flight.flightTime) playTime = 0;
    renderIdentity();
    renderFlight();
    drawChart();
    setEngineNote();
    restartTrace();
  }

  function setEngineNote() {
    if (!el.note) return;
    el.note.textContent = "";
  }

  function requestOpenRocket(cond, token) {
    if (!fileBuffer || !orServer) return;
    var sim = el.sim.value || "0";
    var q = "sim=" + encodeURIComponent(sim)
      + "&wind=" + encodeURIComponent(String(cond.wind))
      + "&rod=" + encodeURIComponent(String(cond.rodLength))
      + "&angle=" + encodeURIComponent(String(cond.rodAngle))
      + "&config=" + encodeURIComponent(cond.configId || "-");
    status("OpenRocket…");
    fetch("/api/openrocket?" + q, {
      method: "POST",
      headers: { "Content-Type": "application/octet-stream" },
      body: fileBuffer.slice(0)
    }).then(function (res) {
      return res.text().then(function (text) { return { ok: res.ok, text: text }; });
    }).then(function (res) {
      if (token !== orToken) return;
      var payload = null;
      try { payload = JSON.parse(res.text); } catch (err) { payload = null; }
      if (!res.ok || !payload || payload.error || !payload.rows) {
        status(payload && payload.error ? String(payload.error) : "OpenRocket did not return a flight.");
        setEngineNote();
        return;
      }
      var next = Ogive.flightFromOpenRocket(payload, cond);
      next.recovery = chuteSpec();
      settleOpenRocket(next);
      applyFlight(next);
      status("");
    }).catch(function () {
      if (token !== orToken) return;
      status("OpenRocket is not reachable. Showing the built-in flight.");
      setEngineNote();
    });
  }

  function ogiveEngine() {
    return !!(el.engine && el.engine.value === "ogive");
  }

  function syncControlVisibility() {
    var on = ogiveEngine();
    if (el.controls) el.controls.hidden = !on;
    var manual = !!(on && el.manual && el.manual.checked);
    if (el.tvc) el.tvc.disabled = !manual;
    if (el.fins) el.fins.disabled = !manual;
    if (!el.hint) return;
    if (manual) el.hint.textContent = "W/S pitch, A/D yaw, Q/E roll";
    else if (orbit.mode && orbit.mode !== "orbit") el.hint.textContent = "Scroll to zoom.";
    else el.hint.textContent = hintText;
  }

  function stickNow() {
    var manual = !!(ogiveEngine() && el.manual && el.manual.checked);
    if (!manual) stickThrottle = 1;
    else if (keys.KeyZ) stickThrottle = 1;
    else if (keys.KeyX) stickThrottle = 0;
    return {
      pitch: manual ? ((keys.KeyW ? 1 : 0) - (keys.KeyS ? 1 : 0)) : 0,
      yaw: manual ? ((keys.KeyA ? 1 : 0) - (keys.KeyD ? 1 : 0)) : 0,
      roll: manual ? ((keys.KeyQ ? 1 : 0) - (keys.KeyE ? 1 : 0)) : 0,
      throttle: stickThrottle,
      tvc: !!(manual && el.tvc && el.tvc.checked),
      fins: !!(manual && el.fins && el.fins.checked),
      manual: manual
    };
  }

  function beginLive() {
    live = Ogive.liveFlight(rocket, conditions());
    flight = live.flight;
    playTime = 0;
  }

  function runSim() {
    if (!rocket) return;
    live = null;
    playing = false;
    var cond = conditions();
    Ogive.analyze(rocket, cond.configId, 0.3);
    orToken += 1;
    var token = orToken;
    if (orTimer) clearTimeout(orTimer);
    if (el.engine.value === "ogive") {
      applyFlight(ogiveFlight(cond));
      status("");
      return;
    }
    var embedded = embeddedFlight(cond);
    applyFlight(embedded || ogiveFlight(cond));
    if (!orServer || !fileBuffer) {
      status(embedded ? "" : "OpenRocket needs tools/serve.py. Showing the Ogive model.");
      return;
    }
    orTimer = setTimeout(function () { requestOpenRocket(cond, token); }, 280);
  }

  function decodeDecals(rk) {
    decals = {};
    var names = Object.keys(rk.images || {});
    return Promise.all(names.map(function (name) {
      var bytes = rk.images[name];
      var blob = new Blob([bytes]);
      var url = URL.createObjectURL(blob);
      return new Promise(function (resolve) {
        var img = new Image();
        img.onload = function () {
          var c = document.createElement("canvas");
          c.width = img.naturalWidth || img.width;
          c.height = img.naturalHeight || img.height;
          var g = c.getContext("2d");
          g.drawImage(img, 0, 0);
          var data = g.getImageData(0, 0, c.width, c.height);
          var rec = { w: c.width, h: c.height, data: data.data };
          decals[name] = rec;
          decals[name.split("/").pop()] = rec;
          URL.revokeObjectURL(url);
          resolve();
        };
        img.onerror = function () {
          URL.revokeObjectURL(url);
          resolve();
        };
        img.src = url;
      });
    }));
  }

  function loadBuffer(buffer, name) {
    var ready = Ogive.motorCatalogReady || Promise.resolve();
    ready.then(function () { openBuffer(buffer, name); });
  }

  function openBuffer(buffer, name) {
    status("Reading " + name);
    playing = false;
    fileBuffer = buffer.slice(0);
    Ogive.loadOrkBuffer(buffer).then(function (rk) {
      rocket = rk;
      fileName = name;
      selected = null;
      playTime = 0;
      return decodeDecals(rk);
    }).then(function () {
      fillConfigs();
      fillSims();
      fillConditions();
      var cond = conditions();
      Ogive.analyze(rocket, cond.configId, 0.3);
      frameCamera();
      buildTree();
      runSim();
    }).catch(function (err) {
      status(err && err.message ? err.message : "Could not read that file.");
    });
  }

  /* The playhead is on a finished flight. A live Ogive run that is still
     integrating sits on its own tip the whole time, and that is not the end. */
  function playbackEnded() {
    if (!flight || flight.flightTime <= 0.05) return false;
    if (live && ogiveEngine() && !live.done()) return false;
    return playTime >= flight.flightTime - 0.05;
  }

  function resetFlight() {
    playing = false;
    if (live && ogiveEngine() && !live.done()) {
      live.reset();
      flight = live.flight;
    }
    playTime = 0;
    renderFlight();
    drawChart();
    restartTrace();
  }

  /* A finished Ogive run has stopped integrating. Play and Replay start
     another one from the pad instead of scrubbing the recorded samples. */
  function startOgive() {
    if (live) {
      live.reset();
      flight = live.flight;
    } else {
      beginLive();
    }
    playTime = 0;
  }

  function togglePlay() {
    if (!rocket || !flight) return;
    if (playing) {
      playing = false;
      restartTrace();
      renderFlight();
      drawChart();
      return;
    }
    if (ogiveEngine()) {
      if (!live || live.done()) startOgive();
    } else if (playbackEnded()) {
      playTime = 0;
    }
    playing = true;
    lastTick = performance.now();
    requestAnimationFrame(tick);
    renderFlight();
    drawChart();
  }

  function tick(now) {
    if (!playing || !flight) return;
    var dt = Math.min(0.05, (now - lastTick) / 1000);
    lastTick = now;
    var liveRunning = !!(live && ogiveEngine() && !live.done());
    if (liveRunning) {
      live.step(dt * parseFloat(el.rate.value || "1"), stickNow());
      playTime = flight.flightTime;
      if (live.done()) playing = false;
    } else {
      playTime += dt * parseFloat(el.rate.value || "1");
      if (playTime >= flight.flightTime) {
        playTime = flight.flightTime;
        playing = false;
      }
    }
    renderFlight();
    drawChart();
    if (tracing) pendingTrace = true;
    else restartTrace();
    if (playing) requestAnimationFrame(tick);
    else restartTrace();
  }

  function saveImage() {
    if (!rocket) return;
    if (window.OgiveView) {
      var link = document.createElement("a");
      var live = document.getElementById("view") || canvas;
      link.href = live.toDataURL("image/png");
      link.download = (rocket.name || "ogive").replace(/\s+/g, "-").toLowerCase() + ".png";
      link.click();
      return;
    }
    status("Rendering image…");
    var rect = canvas.getBoundingClientRect();
    var w = 640;
    var h = Math.max(480, Math.round(w * rect.height / Math.max(1, rect.width)));
    if (h > 900) { w = Math.round(w * 900 / h); h = 900; }
    var scene = Ogive.buildScene(rocket, currentView());
    var cam = camera();
    var buffer = new Float64Array(w * h * 3);
    var y = 0;
    var sample = 0;
    var samples = 2;
    var band = 28;
    var out = new Uint8ClampedArray(w * h * 4);
    function step() {
      var y1 = Math.min(h, y + band);
      Ogive.traceBand(scene, cam, w, h, y, y1, buffer, sample, samples);
      y = y1;
      if (y >= h) {
        sample += 1;
        y = 0;
        if (sample >= samples) {
          Ogive.present(buffer, w, h, samples, out);
          var c = document.createElement("canvas");
          c.width = w;
          c.height = h;
          var g = c.getContext("2d");
          g.putImageData(new ImageData(out, w, h), 0, 0);
          c.toBlob(function (blob) {
            var a = document.createElement("a");
            a.href = URL.createObjectURL(blob);
            a.download = (rocket.name || "ogive").replace(/\s+/g, "-").toLowerCase() + ".png";
            a.click();
            status("");
          }, "image/png");
          return;
        }
      }
      requestAnimationFrame(step);
    }
    requestAnimationFrame(step);
  }

  document.getElementById("open").addEventListener("click", function () {
    document.getElementById("file").click();
  });
  document.getElementById("file").addEventListener("change", function (e) {
    var file = e.target.files && e.target.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () { loadBuffer(reader.result, file.name); };
    reader.readAsArrayBuffer(file);
  });
  document.getElementById("save").addEventListener("click", saveImage);

  window.addEventListener("dragover", function (e) { e.preventDefault(); });
  window.addEventListener("drop", function (e) {
    e.preventDefault();
    var file = e.dataTransfer && e.dataTransfer.files && e.dataTransfer.files[0];
    if (!file) return;
    var reader = new FileReader();
    reader.onload = function () { loadBuffer(reader.result, file.name); };
    reader.readAsArrayBuffer(file);
  });

  ["wind", "rod", "angle"].forEach(function (id) {
    document.getElementById(id).addEventListener("input", function () {
      syncOutputs();
      runSim();
    });
  });
  el.config.addEventListener("change", function () {
    playTime = 0;
    playing = false;
    runSim();
    buildTree();
  });
  if (el.cameraMode) {
    el.cameraMode.addEventListener("change", function () {
      applyCameraMode(el.cameraMode.value || "orbit");
      restartTrace();
    });
  }
  el.engine.addEventListener("change", function () {
    playTime = 0;
    playing = false;
    stickThrottle = 1;
    if (ogiveEngine()) el.rate.value = "1";
    syncControlVisibility();
    runSim();
  });
  ["tvc", "fins", "manual"].forEach(function (id) {
    if (!el[id]) return;
    el[id].addEventListener("change", function () {
      if (!el.manual.checked) stickThrottle = 1;
      syncControlVisibility();
    });
  });
  syncControlVisibility();
  el.sim.addEventListener("change", function () {
    playTime = 0;
    playing = false;
    fillConditions();
    runSim();
    buildTree();
  });
  el.play.addEventListener("click", togglePlay);
  if (el.reset) el.reset.addEventListener("click", resetFlight);
  el.scrub.addEventListener("input", function () {
    playing = false;
    playTime = parseFloat(el.scrub.value) || 0;
    renderFlight();
    drawChart();
    restartTrace();
  });
  el.rate.addEventListener("change", function () {});

  chart.addEventListener("pointerdown", function (e) {
    if (!flight) return;
    var rect = chart.getBoundingClientRect();
    var u = (e.clientX - rect.left) / rect.width;
    playing = false;
    playTime = Math.max(0, Math.min(flight.flightTime, u * flight.flightTime));
    renderFlight();
    drawChart();
    restartTrace();
  });

  var drag = null;
  var orbitTouched = false;
  // Listen on the stage. The GPU view may replace #view, and a listener on
  // the old canvas would never see a drag or a wheel.
  stage.addEventListener("pointerdown", function (e) {
    if (e.button !== 0) return;
    drag = { x: e.clientX, y: e.clientY, yaw: orbit.yaw, pitch: orbit.pitch, moved: false };
    try { stage.setPointerCapture(e.pointerId); } catch (err) {}
    interacting = true;
  });
  stage.addEventListener("pointermove", function (e) {
    if (!drag) return;
    var dx = e.clientX - drag.x;
    var dy = e.clientY - drag.y;
    if (Math.hypot(dx, dy) > 3) drag.moved = true;
    if (!drag.moved) return;
    if (orbit.mode && orbit.mode !== "orbit") return;
    orbitTouched = true;
    orbit.yaw = drag.yaw - dx * 0.007;
    orbit.pitch = Math.max(-0.45, Math.min(1.4, drag.pitch - dy * 0.005));
    restartTrace();
  });
  stage.addEventListener("pointerup", function (e) {
    var wasClick = drag && !drag.moved;
    drag = null;
    interacting = false;
    if (wasClick && rocket) {
      var id = null;
      if (window.OgiveView) {
        id = window.OgiveView.pick(e.clientX, e.clientY);
      } else {
        var rect = canvas.getBoundingClientRect();
        var px = (e.clientX - rect.left) / rect.width * W;
        var py = (e.clientY - rect.top) / rect.height * H;
        var scene = Ogive.buildScene(rocket, currentView());
        id = Ogive.pick(scene, camera(), W, H, px, py);
      }
      selected = id && id !== "rod" ? id : null;
      buildTree();
    }
    restartTrace();
  });
  stage.addEventListener("wheel", function (e) {
    e.preventDefault();
    var preset = orbit.mode && orbit.mode !== "orbit";
    if (!preset) {
      orbitTouched = true;
      if (!orbit.zoomed) {
        orbit.zoomed = true;
        orbit.dist += orbit.follow || 0;
      }
    }
    orbit.dist *= Math.exp(e.deltaY * 0.0011);
    orbit.dist = Math.max(0.25, Math.min(14000, orbit.dist));
    if (preset) {
      if (orbit.mode === "up" || orbit.mode === "side" || orbit.mode === "down") {
        orbit.dist = Math.max(18, Math.min(90, orbit.dist));
      }
      orbit.modeZoom = orbit.modeZoom || {};
      orbit.modeZoom[orbit.mode] = orbit.dist;
    }
    restartTrace();
  }, { passive: false });

  document.addEventListener("keydown", function (e) {
    var onField = e.target && e.target.matches && e.target.matches("input, select, textarea");
    if (onField) return;
    keys[e.code] = true;
    if (e.code === "Space") {
      e.preventDefault();
      togglePlay();
      return;
    }
    if (ogiveEngine() && el.manual && el.manual.checked) {
      if (e.code === "KeyW" || e.code === "KeyA" || e.code === "KeyS" || e.code === "KeyD" || e.code === "KeyQ" || e.code === "KeyE" || e.code === "KeyZ" || e.code === "KeyX") {
        e.preventDefault();
      }
    }
  });
  document.addEventListener("keyup", function (e) {
    keys[e.code] = false;
  });

  window.addEventListener("resize", function () {
    drawChart();
    restartTrace();
  });

  window.OgiveApp = {
    getState: function () {
      if (!rocket || !rocket.analysis) return null;
      return {
        rocket: rocket,
        view: currentView(),
        orbit: orbit,
        flight: flight,
        playTime: playTime,
        selected: selected
      };
    },
    status: status,
    frameSite: function () {
      if (orbitTouched) return;
      if (orbit.mode && orbit.mode !== "orbit") return;
      orbit.dist = Math.max(orbit.dist, 36);
      orbit.pitch = 0.14;
      orbit.yaw = 0.85;
      orbit.saved = { yaw: orbit.yaw, pitch: orbit.pitch, dist: orbit.dist };
    }
  };

  setTimeout(function () {
    if (!window.OgiveView) {
      window.OgiveViewPending = false;
      status("GPU view did not start. Using the raytracer.");
      restartTrace();
    }
  }, 8000);

  fetch("/api/openrocket").then(function (res) {
    if (!res.ok) throw new Error("no server");
    return res.json();
  }).then(function (info) {
    orServer = !!(info && info.ok && info.java);
    setEngineNote();
    if (orServer && rocket && el.engine.value === "openrocket") runSim();
  }).catch(function () {
    orServer = false;
    setEngineNote();
  });

  fetch("examples/demo.ork", { cache: "no-store" }).then(function (res) {
    if (!res.ok) throw new Error("missing demo");
    return res.arrayBuffer();
  }).then(function (buf) {
    loadBuffer(buf, "demo.ork");
  }).catch(function () {
    status("Open an .ork file to begin.");
    el.hint.textContent = "Drop an OpenRocket file here.";
  });
})();
