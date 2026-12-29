# Ogive

Ogive opens an OpenRocket `.ork` file and shows the flight.

The picture is a GPU view: the airframe is built from the same cones, tubes, and fins as the analytic model. The ground is a mountain mesh in real meters, with the launch at the middle of the map. Drag orbits the rocket and the scroll wheel moves in and out. The exhaust is a fire, sized by thrust, with color and sparks from the motor. The parachute is a cloth of segments, with shroud lines that bend, using the diameter and line length from the file.

Flight defaults to OpenRocket 24.12 when this page is served by `tools/serve.py` and OpenRocket is installed. That flight stays one body, which is what OpenRocket simulates, and the cloth canopy is drawn on it. The Engine menu also keeps Ogive’s own model. In that model the ejection charge separates the nose on the file’s shock cord. With no shock cord the nose flies free. A parachute packed in the nose carries the nose, and the body tube falls on its own.

## Run

From this directory:

```
python3 tools/serve.py
```

Open `http://127.0.0.1:8080`. The server exposes `POST /api/openrocket`. A plain static server still opens the page on the Ogive engine.

The demo rocket loads by itself. Drop another `.ork` on the window, or use Open. Drag to orbit, scroll to zoom, click a part. Play runs the selected simulation.

Motors use a thrust curve embedded in the file when there is one. Otherwise Ogive uses the ThrustCurve.org catalog of commercial motors shipped in `data/motors.json` (Estes, Quest, AeroTech, Cesaroni, and the rest of the certified list). A designation that is not in that catalog gets a generic estimate, and the flight panel says so.
