/* OpenRocket document → laid-out rocket.
   Lengths are metres. Axial x grows from the nose tip toward the tail.
   Component angles in the file are degrees. */
var Ogive = Ogive || {};

(function () {
  var EXTERIOR = { nosecone: 1, bodytube: 1, transition: 1 };

  function num(node, tag, fallback) {
    return Ogive.num(node, tag, fallback);
  }

  function bool(node, tag) {
    return Ogive.text(node, tag) === "true";
  }

  function radiusField(node, tag) {
    var c = Ogive.child(node, tag);
    if (!c) return { auto: true, value: null };
    var parts = c.text.trim().split(/\s+/);
    if (parts[0] === "auto") {
      var cached = parts.length > 1 ? parseFloat(parts[1]) : null;
      return { auto: true, value: isNaN(cached) ? null : cached };
    }
    var v = parseFloat(parts[0]);
    return { auto: false, value: isNaN(v) ? null : v };
  }

  function axial(node) {
    var el = Ogive.child(node, "axialoffset") || Ogive.child(node, "position");
    if (!el) return { method: "after", offset: 0 };
    var method = (el.attrs.method || el.attrs.type || "after").toLowerCase();
    var offset = parseFloat(el.text);
    if (isNaN(offset)) offset = 0;
    return { method: method, offset: offset };
  }

  function angleDeg(node) {
    var el = Ogive.child(node, "angleoffset") || Ogive.child(node, "rotation") || Ogive.child(node, "radialdirection");
    if (!el) return 0;
    var v = parseFloat(el.text);
    return isNaN(v) ? 0 : v;
  }

  function material(node, tag) {
    var el = Ogive.child(node, tag || "material");
    if (!el) return { type: "bulk", density: 700, name: "unknown" };
    var density = parseFloat(el.attrs.density || "0");
    return {
      type: (el.attrs.type || "bulk").toLowerCase(),
      density: isNaN(density) ? 0 : density,
      name: el.text || ""
    };
  }

  function appearance(node) {
    var el = Ogive.child(node, "appearance");
    if (!el) return null;
    var paint = Ogive.child(el, "paint");
    var color = paint ? [
      (+paint.attrs.red || 0) / 255,
      (+paint.attrs.green || 0) / 255,
      (+paint.attrs.blue || 0) / 255
    ] : null;
    var decalEl = Ogive.child(el, "decal");
    var decal = null;
    if (decalEl) {
      var off = Ogive.child(decalEl, "offset");
      var scale = Ogive.child(decalEl, "scale");
      var center = Ogive.child(decalEl, "center");
      decal = {
        name: decalEl.attrs.name || "",
        rotation: parseFloat(decalEl.attrs.rotation || "0") || 0,
        edge: (decalEl.attrs.edgemode || "CLAMP").toLowerCase(),
        offsetX: off ? parseFloat(off.attrs.x || "0") || 0 : 0,
        offsetY: off ? parseFloat(off.attrs.y || "0") || 0 : 0,
        scaleX: scale ? parseFloat(scale.attrs.x || "1") || 1 : 1,
        scaleY: scale ? parseFloat(scale.attrs.y || "1") || 1 : 1,
        centerX: center ? parseFloat(center.attrs.x || "0") || 0 : 0,
        centerY: center ? parseFloat(center.attrs.y || "0") || 0 : 0
      };
    }
    return {
      color: color,
      shine: num(el, "shine", 0.3),
      decal: decal
    };
  }

  function finishRough(node) {
    var f = (Ogive.text(node, "finish") || "normal").toLowerCase();
    if (f === "polished") return 0.08;
    if (f === "smooth") return 0.16;
    if (f === "unfinished" || f === "rough") return 0.72;
    return 0.38;
  }

  function instanceCount(node, fallback) {
    var n = num(node, "instancecount", NaN);
    if (!isNaN(n) && n > 0) return n;
    n = num(node, "fincount", NaN);
    if (!isNaN(n) && n > 0) return n;
    return fallback;
  }

  function clusterCount(name) {
    var s = (name || "single").toLowerCase();
    if (s === "single" || s === "none" || s === "") return 1;
    if (s === "double" || s === "2-inline") return 2;
    var m = /^(\d+)/.exec(s);
    return m ? Math.max(1, parseInt(m[1], 10)) : 1;
  }

  function finPoints(node, kind) {
    if (kind === "freeformfinset") {
      var holder = Ogive.child(node, "finpoints");
      var pts = [];
      if (holder) {
        Ogive.children(holder, "point").forEach(function (p) {
          pts.push({ x: parseFloat(p.attrs.x || "0") || 0, y: parseFloat(p.attrs.y || "0") || 0 });
        });
      }
      return pts;
    }
    if (kind === "ellipticalfinset") {
      var root = num(node, "rootchord", 0.05);
      var height = num(node, "height", 0.04);
      var ptsE = [{ x: 0, y: 0 }];
      var steps = 8;
      for (var i = 0; i <= steps; i++) {
        var a = Math.PI * i / steps;
        ptsE.push({ x: root * 0.5 * (1 - Math.cos(a)), y: height * Math.sin(a) });
      }
      ptsE.push({ x: root, y: 0 });
      return ptsE;
    }
    var cr = num(node, "rootchord", 0.05);
    var ct = num(node, "tipchord", cr);
    var sweep = num(node, "sweeplength", num(node, "sweep", 0));
    var h = num(node, "height", 0.04);
    return [
      { x: 0, y: 0 },
      { x: sweep, y: h },
      { x: sweep + ct, y: h },
      { x: cr, y: 0 }
    ];
  }

  function axialSpan(points) {
    var minX = Infinity;
    var maxX = -Infinity;
    var maxY = 0;
    points.forEach(function (p) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y > maxY) maxY = p.y;
    });
    if (!isFinite(minX)) return { minX: 0, length: 0, height: 0 };
    return { minX: minX, length: Math.max(0, maxX - minX), height: maxY };
  }

  function parseMotor(node) {
    var delayText = Ogive.text(node, "delay").trim();
    var delay = parseFloat(delayText);
    var plugged = /p|none|plugged/i.test(delayText) || delay >= 100;
    return {
      configId: node.attrs.configid || "",
      type: Ogive.text(node, "type") || "single",
      manufacturer: Ogive.text(node, "manufacturer") || "",
      designation: Ogive.text(node, "designation") || "",
      digest: Ogive.text(node, "digest") || "",
      diameter: num(node, "diameter", 0.018),
      length: num(node, "length", 0.07),
      delay: isNaN(delay) ? 0 : delay,
      plugged: plugged
    };
  }

  function parseComponent(node) {
    var kind = node.tag;
    var comp = {
      kind: kind,
      name: Ogive.text(node, "name") || kind,
      id: Ogive.text(node, "id") || "",
      axial: axial(node),
      angle: angleDeg(node),
      count: instanceCount(node, 1),
      material: material(node),
      appearance: appearance(node),
      rough: finishRough(node),
      thickness: num(node, "thickness", kind === "nosecone" || kind === "transition" ? 0.002 : 0.001),
      filled: bool(node, "filled"),
      kids: [],
      overrideMass: Ogive.child(node, "overridemass") ? num(node, "overridemass", 0) : null,
      overrideCg: Ogive.child(node, "overridecg") ? num(node, "overridecg", 0) : null,
      overrideChildren: bool(node, "overridesubcomponentsmass")
    };

    if (kind === "nosecone" || kind === "transition") {
      comp.shape = (Ogive.text(node, "shape") || (kind === "nosecone" ? "ogive" : "conical")).toLowerCase();
      comp.shapeParameter = num(node, "shapeparameter", defaultParam(comp.shape));
      comp.length = num(node, "length", 0.1);
      comp.flipped = bool(node, "isflipped");
      comp.fore = radiusField(node, "foreradius");
      comp.aft = radiusField(node, "aftradius");
      comp.foreShoulder = {
        radius: num(node, "foreshoulderradius", 0),
        length: num(node, "foreshoulderlength", 0),
        thickness: num(node, "foreshoulderthickness", comp.thickness),
        capped: bool(node, "foreshouldercapped")
      };
      comp.aftShoulder = {
        radius: num(node, "aftshoulderradius", 0),
        length: num(node, "aftshoulderlength", 0),
        thickness: num(node, "aftshoulderthickness", comp.thickness),
        capped: bool(node, "aftshouldercapped")
      };
      if (kind === "nosecone" && !comp.flipped) comp.fore = { auto: false, value: 0 };
      if (kind === "nosecone" && comp.flipped) comp.aft = { auto: false, value: 0 };
    } else if (kind === "bodytube") {
      comp.length = num(node, "length", 0.3);
      comp.radius = radiusField(node, "radius");
    } else if (kind === "trapezoidfinset" || kind === "ellipticalfinset" || kind === "freeformfinset") {
      comp.points = finPoints(node, kind);
      var span = axialSpan(comp.points);
      /* OpenRocket places a fin by its root chord, not by the swept tip. */
      var rootLine = 0;
      comp.points.forEach(function (p) {
        if (p.y <= 1e-6) rootLine = Math.max(rootLine, p.x);
      });
      comp.length = kind === "freeformfinset"
        ? Math.max(rootLine - span.minX, span.length)
        : num(node, "rootchord", rootLine || span.length);
      comp.finHeight = span.height;
      comp.finMinX = span.minX;
      comp.rootChord = num(node, "rootchord", comp.length);
      comp.tipChord = num(node, "tipchord", comp.rootChord);
      comp.sweep = num(node, "sweeplength", num(node, "sweep", 0));
      comp.crossSection = (Ogive.text(node, "crosssection") || "square").toLowerCase();
    } else if (kind === "launchlug") {
      comp.length = num(node, "length", 0.03);
      comp.outerRadius = num(node, "radius", 0.003);
    } else if (kind === "innertube" || kind === "tubecoupler" || kind === "centeringring" || kind === "engineblock" || kind === "bulkhead") {
      comp.length = num(node, "length", 0.002);
      comp.outer = radiusField(node, "outerradius");
      comp.inner = radiusField(node, "innerradius");
      if (kind === "innertube") {
        comp.cluster = Ogive.text(node, "clusterconfiguration") || "single";
        comp.clusterN = clusterCount(comp.cluster);
      }
    } else if (kind === "parachute" || kind === "streamer") {
      comp.packedLength = num(node, "packedlength", 0.04);
      comp.packedRadius = num(node, "packedradius", 0.01);
      comp.length = comp.packedLength;
      comp.diameter = num(node, "diameter", 0.3);
      comp.stripLength = num(node, "striplength", 1);
      comp.stripWidth = num(node, "stripwidth", 0.05);
      var cdText = Ogive.text(node, "cd");
      comp.cd = cdText === "auto" || cdText === "" ? (kind === "parachute" ? 0.75 : 0.3) : parseFloat(cdText) || 0.75;
      comp.deploy = (Ogive.text(node, "deployevent") || "ejection").toLowerCase();
      comp.deployAltitude = num(node, "deployaltitude", 200);
      comp.deployDelay = num(node, "deploydelay", 0);
      comp.lineCount = num(node, "linecount", 0);
      comp.lineLength = num(node, "linelength", 0);
      comp.lineMaterial = material(node, "linematerial");
    } else if (kind === "shockcord") {
      comp.cordLength = num(node, "cordlength", 0.3);
      comp.packedLength = num(node, "packedlength", 0.04);
      comp.length = comp.packedLength;
    } else if (kind === "masscomponent") {
      comp.mass = num(node, "mass", 0);
      comp.packedLength = num(node, "packedlength", 0.02);
      comp.length = comp.packedLength;
    } else if (kind === "tubefinset") {
      comp.length = num(node, "length", 0.05);
      comp.outerRadius = num(node, "radius", num(node, "outerradius", 0.01));
      comp.tubeThickness = num(node, "thickness", 0.001);
    } else if (kind === "podset" || kind === "parallelstage") {
      comp.radiusOffset = num(node, "radiusoffset", 0);
      var radEl = Ogive.child(node, "radiusoffset");
      comp.radiusMethod = radEl ? (radEl.attrs.method || "free") : "free";
      comp.length = 0;
    } else if (kind === "railbutton") {
      comp.length = num(node, "length", 0.01);
      comp.outerRadius = num(node, "outerdiameter", 0.01) / 2;
    }

    var mount = Ogive.child(node, "motormount");
    if (mount) {
      comp.motorMount = {
        overhang: num(mount, "overhang", 0),
        ignition: (Ogive.text(mount, "ignitionevent") || "automatic").toLowerCase(),
        ignitionDelay: num(mount, "ignitiondelay", 0),
        motors: Ogive.children(mount, "motor").map(parseMotor)
      };
    }

    var sub = Ogive.child(node, "subcomponents");
    if (sub) comp.kids = sub.children.filter(function (c) { return c.tag !== "motormount"; }).map(parseComponent);
    comp.kids.forEach(function (kid) { kid.parent = comp; });
    return comp;
  }

  function defaultParam(shape) {
    if (shape === "ogive") return 1;
    if (shape === "power") return 0.5;
    if (shape === "parabolic") return 1;
    if (shape === "haack") return 0;
    return 0;
  }

  function placeExterior(parts, origin) {
    var cursor = origin;
    parts.forEach(function (part) {
      var method = part.axial.method;
      var off = part.axial.offset;
      if (method === "after") part.x = cursor + off;
      else if (method === "absolute") part.x = off;
      else if (method === "top") part.x = origin + off;
      else part.deferred = method;
      if (!part.deferred) cursor = Math.max(cursor, part.x + part.length);
    });
    var length = Math.max(0, cursor - origin);
    parts.forEach(function (part) {
      if (part.deferred === "middle") part.x = origin + part.axial.offset + (length - part.length) / 2;
      else if (part.deferred === "bottom") part.x = origin + part.axial.offset + (length - part.length);
      else if (part.deferred) part.x = origin + part.axial.offset;
      if (part.x != null) cursor = Math.max(cursor, part.x + part.length);
    });
    return Math.max(0, cursor - origin);
  }

  function placeRelative(part) {
    var cursor = part.x || 0;
    part.kids.forEach(function (child) {
      var method = child.axial.method || "top";
      var off = child.axial.offset || 0;
      var inner = child.length || 0;
      var parentLen = part.length || 0;
      if (method === "absolute") child.x = off;
      else if (method === "middle") child.x = (part.x || 0) + off + (parentLen - inner) / 2;
      else if (method === "bottom") child.x = (part.x || 0) + off + (parentLen - inner);
      else if (method === "after") {
        child.x = cursor + off;
        cursor = child.x + inner;
      } else child.x = (part.x || 0) + off;
      placeRelative(child);
    });
  }

  function resolveRadii(rocket) {
    var exterior = rocket.exterior;
    function prevAft(index) {
      for (var i = index - 1; i >= 0; i--) if (exterior[i].aftRadius > 0) return exterior[i].aftRadius;
      return null;
    }
    function nextFore(index) {
      for (var i = index + 1; i < exterior.length; i++) {
        if (exterior[i].kind === "bodytube" && !exterior[i].radius.auto && exterior[i].radius.value) return exterior[i].radius.value;
        if (exterior[i].kind !== "bodytube" && exterior[i].fore && !exterior[i].fore.auto && exterior[i].fore.value) return exterior[i].fore.value;
      }
      return null;
    }
    exterior.forEach(function (part, index) {
      if (part.kind === "bodytube") {
        var r = part.radius.auto ? (prevAft(index) || nextFore(index) || part.radius.value || 0.0125) : part.radius.value;
        part.foreRadius = r;
        part.aftRadius = r;
        part.outerRadius = r;
      } else {
        var fore = part.fore.auto ? (prevAft(index) || part.fore.value || 0) : (part.fore.value || 0);
        var aft = part.aft.auto ? (nextFore(index) || part.aft.value || fore) : (part.aft.value || 0);
        part.foreRadius = Math.max(0, fore);
        part.aftRadius = Math.max(0, aft);
        part.outerRadius = Math.max(part.foreRadius, part.aftRadius);
      }
    });
    function walk(part) {
      part.kids.forEach(function (child) {
        if (child.kind === "innertube" || child.kind === "tubecoupler" || child.kind === "centeringring" || child.kind === "engineblock" || child.kind === "bulkhead") {
          var parentInner = Math.max(0, (part.outerRadius || part.aftRadius || 0) - (part.thickness || 0));
          if (child.kind === "innertube" || child.kind === "tubecoupler") {
            child.outerRadius = child.outer.auto ? (child.outer.value || parentInner * 0.8) : child.outer.value;
          } else if (child.outer) {
            child.outerRadius = child.outer.auto ? parentInner : child.outer.value;
          }
          walk(child);
        } else {
          walk(child);
        }
      });
      part.kids.forEach(function (child) {
        if (child.kind === "centeringring" || child.kind === "engineblock") {
          if (child.inner && child.inner.auto) {
            var mount = null;
            part.kids.forEach(function (sib) {
              if ((sib.kind === "innertube" || sib.kind === "tubecoupler") && sib.motorMount) mount = sib;
            });
            if (!mount) {
              part.kids.forEach(function (sib) {
                if (sib.kind === "innertube" && !mount) mount = sib;
              });
            }
            var parentInner2 = Math.max(0, (part.outerRadius || 0) - (part.thickness || 0));
            if (child.kind === "engineblock") {
              child.innerRadius = Math.max(0, (child.outerRadius || parentInner2) - child.thickness);
            } else {
              child.innerRadius = mount ? mount.outerRadius : parentInner2 * 0.5;
            }
          } else if (child.inner) {
            child.innerRadius = child.inner.value || 0;
          }
          if (child.kind === "bulkhead") child.innerRadius = 0;
        }
        if ((child.kind === "innertube" || child.kind === "tubecoupler") && child.thickness) {
          child.innerRadius = Math.max(0, child.outerRadius - child.thickness);
        }
      });
    }
    exterior.forEach(walk);
  }

  function attachMotors(rocket) {
    var byDigest = rocket.curves;
    function resolve(spec) {
      var motor = null;
      if (spec.digest && byDigest[spec.digest]) motor = cloneMotor(byDigest[spec.digest]);
      if (!motor) motor = Ogive.lookupBuiltin(spec.designation, spec);
      if (!motor) {
        motor = Ogive.genericMotor(spec.designation, spec.diameter, spec.length);
        rocket.warnings.push("No thrust curve for " + (spec.designation || "motor") + ". Using a generic class estimate.");
      } else if (!spec.digest || !byDigest[spec.digest]) {
        if (motor.source === "builtin") {
          /* quiet: known Estes motor */
        }
      }
      motor.delay = spec.plugged ? null : spec.delay;
      motor.plugged = spec.plugged;
      motor.designation = spec.designation || motor.designation;
      motor.manufacturer = spec.manufacturer || motor.manufacturer;
      motor.diameter = spec.diameter || motor.diameter;
      motor.length = spec.length || motor.length;
      if (!motor.cgFromAft) motor.cgFromAft = motor.length / 2;
      return motor;
    }
    rocket.configs.forEach(function (cfg) {
      cfg.mounts = [];
    });
    function walk(part, stageIndex) {
      if (part.motorMount) {
        part.motorMount.motors.forEach(function (spec) {
          var cfg = null;
          rocket.configs.forEach(function (c) { if (c.id === spec.configId) cfg = c; });
          if (!cfg && rocket.configs[0]) cfg = rocket.configs[0];
          if (!cfg) return;
          var motor = resolve(spec);
          var n = part.clusterN || 1;
          cfg.mounts.push({
            stageIndex: stageIndex,
            part: part,
            motor: motor,
            count: n,
            overhang: part.motorMount.overhang,
            ignition: part.motorMount.ignition,
            ignitionDelay: part.motorMount.ignitionDelay
          });
        });
      }
      part.kids.forEach(function (k) { walk(k, stageIndex); });
    }
    rocket.stages.forEach(function (stage, si) { walk(stage, si); });
  }

  function cloneMotor(m) {
    return {
      manufacturer: m.manufacturer,
      designation: m.designation,
      diameter: m.diameter,
      length: m.length,
      curve: m.curve,
      burn: m.burn,
      impulse: m.impulse,
      mass0: m.mass0,
      mass1: m.mass1,
      cgFromAft: m.cgFromAft,
      source: m.source,
      generic: m.generic,
      propellant: m.propellant
    };
  }

  function parseConditions(sim) {
    var c = Ogive.child(sim, "conditions") || { children: [], attrs: {}, text: "" };
    function txt(tag, fallback) {
      var el = Ogive.child(c, tag);
      if (!el || el.text === "") return fallback;
      var v = parseFloat(el.text);
      return isNaN(v) ? fallback : v;
    }
    var windDir = txt("winddirection", Math.PI / 2);
    if (Math.abs(windDir) > Math.PI * 2 + 0.01) windDir = windDir * Math.PI / 180;
    var into = Ogive.text(c, "launchintowind");
    return {
      configId: Ogive.text(c, "configid"),
      rodLength: txt("launchrodlength", 1),
      rodAngle: txt("launchrodangle", 0),
      rodDirection: txt("launchroddirection", 0),
      wind: txt("windaverage", 0),
      windDirection: windDir,
      launchIntoWind: into === "" ? true : into === "true",
      altitude: txt("launchaltitude", 0),
      timeStep: txt("timestep", 0.05)
    };
  }

  function numAt(cols, idx, name) {
    var i = idx[name];
    if (i == null) return 0;
    var v = parseFloat(cols[i]);
    return isFinite(v) ? v : 0;
  }

  function readStoredFlight(sim) {
    var fd = Ogive.child(sim, "flightdata");
    if (!fd) return null;
    var branches = Ogive.children(fd, "databranch");
    if (!branches.length) return null;
    var branch = branches[0];
    var bestEnd = -1;
    branches.forEach(function (b) {
      var pts = Ogive.children(b, "datapoint");
      if (!pts.length) return;
      var t = parseFloat(pts[pts.length - 1].text.split(",")[0]);
      if (isFinite(t) && t > bestEnd) {
        bestEnd = t;
        branch = b;
      }
    });
    var types = (branch.attrs.types || "").split(",");
    var idx = {};
    types.forEach(function (name, i) { idx[name.trim()] = i; });
    var rows = [];
    Ogive.children(branch, "datapoint").forEach(function (pt) {
      var cols = (pt.text || "").trim().split(",");
      if (cols.length < 4) return;
      rows.push([
        numAt(cols, idx, "time"),
        numAt(cols, idx, "altitude"),
        numAt(cols, idx, "position_x"),
        numAt(cols, idx, "position_y"),
        numAt(cols, idx, "velocity_z"),
        numAt(cols, idx, "velocity_total"),
        numAt(cols, idx, "orientation_theta"),
        numAt(cols, idx, "orientation_phi"),
        numAt(cols, idx, "thrust_force"),
        numAt(cols, idx, "mass"),
        numAt(cols, idx, "acceleration_total"),
        numAt(cols, idx, "acceleration_z")
      ]);
    });
    if (rows.length > 3500) {
      var stride = Math.ceil(rows.length / 3000);
      var thin = [];
      for (var i = 0; i < rows.length; i += stride) thin.push(rows[i]);
      if (thin[thin.length - 1] !== rows[rows.length - 1]) thin.push(rows[rows.length - 1]);
      rows = thin;
    }
    var events = Ogive.children(branch, "event").map(function (ev) {
      return { t: parseFloat(ev.attrs.time) || 0, type: ev.attrs.type || "" };
    });
    function attr(name) {
      var v = parseFloat(fd.attrs[name]);
      return isFinite(v) ? v : 0;
    }
    return {
      name: Ogive.text(sim, "name") || "Simulation",
      summary: {
        apogee: attr("maxaltitude"),
        maxVelocity: attr("maxvelocity"),
        maxAcceleration: attr("maxacceleration"),
        flightTime: attr("flighttime"),
        timeToApogee: attr("timetoapogee")
      },
      events: events,
      rows: rows,
      status: fd.attrs.status || ""
    };
  }

  Ogive.parseOrkXml = function (xmlText, curveMap) {
    var root = Ogive.parseXml(xmlText);
    if (root.tag !== "openrocket") throw new Error("Not an OpenRocket document.");
    var rocketNode = Ogive.child(root, "rocket");
    if (!rocketNode) throw new Error("The file has no rocket.");

    var configs = Ogive.children(rocketNode, "motorconfiguration").map(function (node) {
      return { id: node.attrs.configid || "", isDefault: node.attrs["default"] === "true", mounts: [] };
    });
    if (!configs.length) configs.push({ id: "", isDefault: true, mounts: [] });

    var stageNodes = [];
    var sub = Ogive.child(rocketNode, "subcomponents");
    if (sub) stageNodes = Ogive.children(sub, "stage");

    var stages = stageNodes.map(function (node) {
      var kids = [];
      var inner = Ogive.child(node, "subcomponents");
      if (inner) kids = inner.children.map(parseComponent);
      var sepRaw = (Ogive.text(node, "separationevent") || "ejection").toLowerCase().replace(/[_\s-]/g, "");
      var stage = {
        kind: "stage",
        name: Ogive.text(node, "name") || "Stage",
        id: Ogive.text(node, "id") || "",
        kids: kids,
        /* OpenRocket's default is ejection of this stage, not burnout.
           The sustainer (file order 0) never carries a separation. */
        separation: sepRaw || "ejection",
        separationDelay: num(node, "separationdelay", 0),
        separationAltitude: num(node, "separationaltitude", 200)
      };
      kids.forEach(function (kid) { kid.parent = stage; });
      return stage;
    });

    var warnings = [];
    var rocket = {
      name: Ogive.text(rocketNode, "name") || "Rocket",
      designer: Ogive.text(rocketNode, "designer") || "",
      version: root.attrs.version || "",
      creator: root.attrs.creator || "",
      configs: configs,
      stages: stages,
      curves: curveMap || {},
      warnings: warnings,
      exterior: [],
      simulations: []
    };

    var x = 0;
    stages.forEach(function (stage) {
      var exterior = stage.kids.filter(function (k) { return EXTERIOR[k.kind]; });
      var len = placeExterior(exterior, x);
      stage.x = x;
      stage.length = len;
      stage.kids.forEach(function (child) {
        if (!EXTERIOR[child.kind] && child.x == null) {
          var off = child.axial.offset || 0;
          var method = child.axial.method || "top";
          if (method === "bottom") child.x = x + off + (len - (child.length || 0));
          else if (method === "middle") child.x = x + off + (len - (child.length || 0)) / 2;
          else if (method === "absolute") child.x = off;
          else child.x = x + off;
        }
        placeRelative(child);
      });
      exterior.forEach(function (part) {
        part.stageName = stage.name;
        rocket.exterior.push(part);
      });
      x += len;
    });

    resolveRadii(rocket);
    attachMotors(rocket);

    var sims = Ogive.child(root, "simulations") || Ogive.child(rocketNode, "simulations");
    if (sims) {
      Ogive.children(sims, "simulation").forEach(function (sim) {
        var stored = readStoredFlight(sim);
        rocket.simulations.push({
          name: Ogive.text(sim, "name") || "Simulation",
          conditions: parseConditions(sim),
          stored: stored,
          status: stored ? stored.status : ""
        });
      });
    }
    if (!rocket.simulations.length) {
      rocket.simulations.push({
        name: "Simulation",
        conditions: {
          configId: (configs.filter(function (c) { return c.isDefault; })[0] || configs[0]).id,
          rodLength: 1, rodAngle: 0, rodDirection: 90, wind: 0,
          windDirection: Math.PI / 2, launchIntoWind: true, altitude: 0, timeStep: 0.05
        }
      });
    }

    rocket.defaultConfigId = (configs.filter(function (c) { return c.isDefault; })[0] || configs[0]).id;
    return rocket;
  };

  Ogive.loadOrkBuffer = function (buffer) {
    var files = Ogive.unzip(buffer);
    var xmlFile = null;
    var rseFiles = [];
    var images = [];
    files.forEach(function (f) {
      var lower = f.name.toLowerCase();
      if (lower.endsWith(".rse")) rseFiles.push(f);
      else if (/\.(png|jpg|jpeg|gif|webp)$/.test(lower)) images.push(f);
      else if (!xmlFile && lower.indexOf("preview") < 0 && lower.indexOf("thumbnail") < 0 && !lower.endsWith("/")) {
        if (lower.endsWith(".ork") || lower.endsWith(".xml") || lower.indexOf("rocket") >= 0) xmlFile = f;
      }
    });
    if (!xmlFile) {
      files.forEach(function (f) {
        if (!xmlFile && f.name.indexOf("/") < 0 && !/\.(png|jpg|rse)$/i.test(f.name)) xmlFile = f;
      });
    }
    if (!xmlFile) return Promise.reject(new Error("No rocket XML inside this .ork file."));

    return Ogive.decodeZipText(xmlFile).then(function (xml) {
      var curveJobs = rseFiles.map(function (f) {
        return Ogive.decodeZipText(f).then(function (text) {
          var motors = Ogive.parseRse(text);
          var digest = f.name.split("/").pop().replace(/\.rse$/i, "");
          return { digest: digest, motors: motors };
        });
      });
      var imageJobs = images.map(function (f) {
        return Ogive.decodeZipBytes(f).then(function (bytes) {
          return { name: f.name.replace(/\\/g, "/"), bytes: bytes };
        });
      });
      return Promise.all([Promise.all(curveJobs), Promise.all(imageJobs)]).then(function (both) {
        var curveMap = {};
        both[0].forEach(function (entry) {
          if (entry.motors[0]) curveMap[entry.digest] = entry.motors[0];
        });
        var rocket = Ogive.parseOrkXml(xml, curveMap);
        rocket.images = {};
        both[1].forEach(function (img) { rocket.images[img.name] = img.bytes; });
        rocket.fileXmlName = xmlFile.name;
        return rocket;
      });
    });
  };
})();
