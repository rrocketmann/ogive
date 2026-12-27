var root = (typeof XML === "string") ? Ogive.parseOrkXml(XML, CURVES || {}) : null;
if (!root) throw new Error("XML fixture missing");

var cfg = root.configs.filter(function (c) { return c.isDefault; })[0] || root.configs[0];
var a = Ogive.analyze(root, cfg.id, 0.3);
print("name " + root.name);
print("length " + a.length.toFixed(4));
print("diameter " + (a.diameter * 100).toFixed(2) + " cm");
print("dry " + (a.dryMass * 1000).toFixed(2) + " g");
print("wet " + (a.wetMass * 1000).toFixed(2) + " g");
print("cg " + (a.wetCg * 100).toFixed(2) + " cm");
print("cp " + (a.cp * 100).toFixed(2) + " cm");
print("cal " + a.caliber.toFixed(2));
print("cna " + a.cna.toFixed(2));
print("parts " + a.parts.filter(function (p) { return p.mass > 0; }).map(function (p) {
  return p.name + " " + (p.mass * 1000).toFixed(2) + "g @" + ((p.cg || 0) * 100).toFixed(1);
}).join(" | "));

var simCond = root.simulations[0].conditions;
var flight = Ogive.simulate(root, { configId: cfg.id, conditions: simCond, wind: simCond.wind });
print("apogee " + flight.apogee.toFixed(1));
print("vmax " + flight.maxSpeed.toFixed(1));
print("amax " + flight.maxAccel.toFixed(1));
print("time " + flight.flightTime.toFixed(1));
print("range " + flight.range.toFixed(1));
print("events " + flight.events.map(function (e) { return e.t.toFixed(2) + " " + e.name; }).join(", "));

var expect = (typeof EXPECT !== "undefined") ? EXPECT : null;
if (expect) {
  function near(name, got, want, tol) {
    if (Math.abs(got - want) > tol) {
      throw new Error(name + " " + got + " wanted " + want + " ± " + tol);
    }
  }
  near("dry", a.dryMass * 1000, expect.dry, expect.dryTol || 1.5);
  near("wet", a.wetMass * 1000, expect.wet, expect.wetTol || 1.5);
  near("cg", a.wetCg * 100, expect.cg, expect.cgTol || 1.2);
  near("cp", a.cp * 100, expect.cp, expect.cpTol || 1.5);
  near("apogee", flight.apogee, expect.apogee, expect.apogeeTol || 40);
  near("vmax", flight.maxSpeed, expect.vmax, expect.vmaxTol || 12);
}
print("ok");
