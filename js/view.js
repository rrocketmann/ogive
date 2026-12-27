/* GPU view. One frame: yaw 0 puts the eye on +Z looking toward -Z.
   Rocket pitch theta > 0 tips the nose (+Y) toward +X, via rotation.z = -theta.
   The site mesh is in meters, Y up. The loader moves the map center to the
   origin and groundAt() is the surface under a world (x, z). */
import * as THREE from "three";

window.OgiveSiteState = "loading";

var UP = new THREE.Vector3(0, 1, 0);
var canvas = document.getElementById("view");

/* A WebGL context created before the view is on screen stays null, and a
   failed getContext on the real canvas cannot be retried. Probe a throwaway
   canvas first, then build the renderer. */
function contextOf(target) {
  return target.getContext("webgl2") || target.getContext("webgl");
}

function beginView() {
  var gl = contextOf(canvas);
  if (!gl) {
    var next = document.createElement("canvas");
    next.id = "view";
    canvas.removeAttribute("id");
    if (canvas.parentNode) {
      canvas.parentNode.insertBefore(next, canvas);
      canvas.parentNode.removeChild(canvas);
    }
    canvas = next;
    gl = contextOf(canvas);
  }
  if (!gl) throw new Error("WebGL is not available on this view yet");
var renderer = new THREE.WebGLRenderer({
  canvas: canvas,
  context: gl,
  antialias: true,
  alpha: true,
  preserveDrawingBuffer: false
});
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.05;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.setClearColor(0x8eb6dc, 1);

var scene = new THREE.Scene();
var camera = new THREE.PerspectiveCamera(28, 1, 0.04, 16000);
camera.up.copy(UP);

var skyMat = new THREE.ShaderMaterial({
  side: THREE.BackSide,
  depthWrite: false,
  uniforms: {
    uSun: { value: new THREE.Vector3(0.42, 0.84, 0.34).normalize() },
    uTime: { value: 0 }
  },
  vertexShader: [
    "varying vec3 vDir;",
    "void main() {",
    "  vDir = normalize(position);",
    "  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);",
    "}"
  ].join("\n"),
  fragmentShader: [
    "varying vec3 vDir;",
    "uniform vec3 uSun;",
    "uniform float uTime;",
    "float hash(vec3 p) { return fract(sin(dot(p, vec3(127.1, 311.7, 74.7))) * 43758.5453); }",
    "float noise(vec3 p) {",
    "  vec3 i = floor(p); vec3 f = fract(p);",
    "  f = f * f * (3.0 - 2.0 * f);",
    "  float n000 = hash(i);",
    "  float n100 = hash(i + vec3(1.0, 0.0, 0.0));",
    "  float n010 = hash(i + vec3(0.0, 1.0, 0.0));",
    "  float n110 = hash(i + vec3(1.0, 1.0, 0.0));",
    "  float n001 = hash(i + vec3(0.0, 0.0, 1.0));",
    "  float n101 = hash(i + vec3(1.0, 0.0, 1.0));",
    "  float n011 = hash(i + vec3(0.0, 1.0, 1.0));",
    "  float n111 = hash(i + vec3(1.0, 1.0, 1.0));",
    "  float nx00 = mix(n000, n100, f.x);",
    "  float nx10 = mix(n010, n110, f.x);",
    "  float nx01 = mix(n001, n101, f.x);",
    "  float nx11 = mix(n011, n111, f.x);",
    "  return mix(mix(nx00, nx10, f.y), mix(nx01, nx11, f.y), f.z);",
    "}",
    "float fbm(vec3 p) {",
    "  float v = 0.0; float a = 0.5;",
    "  for (int i = 0; i < 5; i++) { v += a * noise(p); p = p * 2.03 + vec3(1.7, 9.2, 3.1); a *= 0.5; }",
    "  return v;",
    "}",
    "void main() {",
    "  vec3 dir = normalize(vDir);",
    "  float h = clamp(dir.y * 0.9 + 0.62, 0.0, 1.0);",
    "  vec3 zenith = vec3(0.20, 0.42, 0.78);",
    "  vec3 horizon = vec3(0.78, 0.86, 0.93);",
    "  vec3 col = mix(horizon, zenith, pow(h, 0.55));",
    "  float sun = pow(max(dot(dir, uSun), 0.0), 900.0);",
    "  col += vec3(1.0, 0.92, 0.75) * sun * 1.4;",
    "  col += vec3(1.0, 0.85, 0.55) * pow(max(dot(dir, uSun), 0.0), 8.0) * 0.35;",
    "  vec3 drift = vec3(uTime * 0.012, 0.0, -uTime * 0.008);",
    "  float n1 = fbm(dir * 5.2 + drift);",
    "  float n2 = fbm(dir * 8.6 + drift.yzx + vec3(4.2, 1.3, 2.2));",
    "  float n = n1 * 0.7 + n2 * 0.3;",
    "  float cloud = smoothstep(0.32, 0.58, n) * smoothstep(0.0, 0.16, dir.y);",
    "  vec3 cloudCol = mix(vec3(0.78, 0.84, 0.90), vec3(1.0, 0.99, 0.98), smoothstep(0.4, 0.7, n));",
    "  col = mix(col, cloudCol, cloud * 0.95);",
    "  float shade = fbm(dir * 11.0 + vec3(5.0, 1.2, 2.4));",
    "  col *= 1.0 - cloud * shade * 0.22;",
    "  gl_FragColor = vec4(col, 1.0);",
    "}"
  ].join("\n")
});
var sky = new THREE.Mesh(new THREE.SphereGeometry(8000, 40, 24), skyMat);
sky.renderOrder = -2;
sky.frustumCulled = false;
scene.add(sky);
scene.fog = new THREE.Fog(0xc3d4e4, 520, 1900);
addCloudLayer();

scene.add(new THREE.HemisphereLight(0xc5d6ee, 0x6b5838, 0.46));
var sun = new THREE.DirectionalLight(0xfff1d4, 3.15);
sun.castShadow = true;
sun.shadow.mapSize.set(4096, 4096);
sun.shadow.camera.near = 1;
sun.shadow.camera.far = 90;
sun.shadow.camera.left = -8;
sun.shadow.camera.right = 8;
sun.shadow.camera.top = 8;
sun.shadow.camera.bottom = -8;
sun.shadow.bias = -0.00008;
sun.shadow.normalBias = 0.006;
sun.shadow.radius = 2;
scene.add(sun);
scene.add(sun.target);
var fill = new THREE.DirectionalLight(0x9eb6d6, 0.62);
fill.position.set(-16, 7, -10);
scene.add(fill);
var rim = new THREE.DirectionalLight(0xffdfb0, 0.38);
rim.position.set(6, 5, 18);
scene.add(rim);
scene.environment = skyEnv();
scene.environmentIntensity = 0.62;
var flameLight = new THREE.PointLight(0xff7a22, 0, 4, 2);

var shadowGeo = new THREE.PlaneGeometry(60, 60);
shadowGeo.rotateX(-Math.PI / 2);
var shadowPlane = new THREE.Mesh(shadowGeo, new THREE.ShadowMaterial({ opacity: 0.38 }));
shadowPlane.receiveShadow = true;
shadowPlane.position.y = 0.015;
shadowPlane.renderOrder = 1;
scene.add(shadowPlane);

var groundGeo = new THREE.CircleGeometry(48, 64);
groundGeo.rotateX(-Math.PI / 2);
var ground = new THREE.Mesh(groundGeo, new THREE.MeshStandardMaterial({ color: 0x6f8b4a, roughness: 1 }));
ground.receiveShadow = true;
ground.position.y = 0;
scene.add(ground);

/* Full-size launch station, in meters. One head: a flange, the blast
   shield seated in its top, and a sleeve the rail runs through. Legs leave
   the underside of that flange and end in pads lying on the slope. The
   rocket rests STATION_LIFT above the usual clearance so the nozzle clears
   the shield. */
var STATION_REACH = 0.27;
var STATION_HEAD = 0.086;
var STATION_HUB_H = 0.048;
var STATION_HUB_R = 0.052;
var STATION_LIFT = 0.1;
var FOOT_T = 0.004;
var FOOT_BITE = 0.0015;
var FOOT_R = 0.036;
var LEG_R = 0.008;
var BRACE_R = 0.0048;
var station = new THREE.Group();
var stationAt = { x: 0, z: 0 };
var padLift = 0;
var strutDir = new THREE.Vector3();
var footN = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
var steel = new THREE.MeshStandardMaterial({ color: 0x8e959c, metalness: 0.86, roughness: 0.38 });
var stationLegs = [];
var stationFeet = [];
var stationBraces = [];
var iLeg;
for (iLeg = 0; iLeg < 3; iLeg++) {
  var leg = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 12), steel);
  leg.castShadow = true;
  leg.receiveShadow = true;
  stationLegs.push(leg);
  station.add(leg);
  var foot = new THREE.Mesh(new THREE.CylinderGeometry(FOOT_R, FOOT_R, FOOT_T, 24), steel);
  foot.castShadow = true;
  foot.receiveShadow = true;
  stationFeet.push(foot);
  station.add(foot);
  var brace = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 8), steel);
  brace.castShadow = true;
  stationBraces.push(brace);
  station.add(brace);
}
var stationHub = new THREE.Mesh(new THREE.CylinderGeometry(STATION_HUB_R, STATION_HUB_R, STATION_HUB_H, 24), steel);
stationHub.castShadow = true;
stationHub.receiveShadow = true;
station.add(stationHub);
var stationShield = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.008, 0.13), blastMaterial());
stationShield.castShadow = true;
stationShield.receiveShadow = true;
/* Tilt dumps the exhaust toward -X. rotation.z = -0.5 leans the plate's +Y normal toward +X. */
stationShield.rotation.z = -0.5;
station.add(stationShield);
var stationCollar = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 16), steel);
stationCollar.castShadow = true;
stationCollar.receiveShadow = true;
station.add(stationCollar);
scene.add(station);

var noseGroup = new THREE.Group();
var bodyGroup = new THREE.Group();
noseGroup.renderOrder = 2;
bodyGroup.renderOrder = 2;
scene.add(bodyGroup);
scene.add(noseGroup);
var noseAir = new THREE.Group();
var bodyAir = new THREE.Group();
noseGroup.add(noseAir);
bodyGroup.add(bodyAir);
scene.add(flameLight);
var clothMesh = null;
var clothLines = null;
var cordLine = null;

var rodMesh = new THREE.Mesh(
  new THREE.CylinderGeometry(1, 1, 1, 10),
  new THREE.MeshStandardMaterial({ color: 0x9a9ea3, metalness: 0.55, roughness: 0.35 })
);
rodMesh.castShadow = true;
rodMesh.visible = false;
scene.add(rodMesh);

var trailGeo = new THREE.BufferGeometry();
var trail = new THREE.Line(trailGeo, new THREE.LineBasicMaterial({ color: 0xf4f7fb, transparent: true, opacity: 0.55 }));
trail.frustumCulled = false;
trail.renderOrder = 2;
scene.add(trail);

var raycaster = new THREE.Raycaster();
var airKey = "";
var plumeKey = "";
var canopyBuilt = false;
var siteName = "Open sky";


function frameSelfTest() {
  var nose = new THREE.Vector3(0, 1, 0);
  nose.applyAxisAngle(new THREE.Vector3(0, 0, 1), -0.3);
  if (nose.x <= 0.05 || nose.y <= 0) return "nose does not pitch toward +X";
  var eye = new THREE.Vector3(0, 1, 4);
  var cam = new THREE.PerspectiveCamera(28, 1, 0.05, 100);
  cam.up.copy(UP);
  cam.position.copy(eye);
  cam.lookAt(0, 1, 0);
  cam.updateMatrixWorld(true);
  var fwd = new THREE.Vector3();
  cam.getWorldDirection(fwd);
  if (fwd.z > -0.9) return "camera on +Z is not looking toward -Z";
  var right = new THREE.Vector3().crossVectors(fwd, UP);
  if (right.x < 0.9) return "screen right is not +X";
  var disk = new THREE.CircleGeometry(1, 8);
  disk.rotateX(-Math.PI / 2);
  disk.computeVertexNormals();
  if (disk.getAttribute("normal").getY(0) < 0.9) return "ground faces down";
  /* The station mast stays world-up on a slope. The shield's tilt is only
     the blast angle: rotation.z = -0.5 leans its +Y normal toward +X, so
     exhaust is turned toward -X. A pad's bottom center is the ground point,
     and its face lies on the slope. A leg still runs downhill. */
  var mast = new THREE.Vector3(0, 1, 0);
  if (mast.y < 0.99) return "station mast is not upright";
  var shieldN = new THREE.Vector3(0, 1, 0).applyQuaternion(
    new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 0, 1), -0.5)
  );
  if (shieldN.x < 0.3 || shieldN.y < 0.7) return "blast shield does not face the exhaust";
  var slope = new THREE.Vector3(0.28, 0.95, -0.12).normalize();
  var pad = new THREE.Mesh(new THREE.CylinderGeometry(FOOT_R, FOOT_R, FOOT_T, 8));
  var groundPt = new THREE.Vector3(1.5, -0.4, 2.25);
  placeFoot(pad, groundPt.x, groundPt.y, groundPt.z, slope);
  pad.updateMatrixWorld(true);
  var bottom = new THREE.Vector3(0, -FOOT_T * 0.5, 0).applyMatrix4(pad.matrixWorld);
  var sunk = groundPt.clone().addScaledVector(slope, -FOOT_BITE);
  if (bottom.distanceTo(sunk) > 1e-4) return "foot is not flush with the ground";
  var face = new THREE.Vector3(0, 1, 0).applyQuaternion(pad.quaternion);
  if (face.dot(slope) < 0.999) return "foot does not lie on the slope";
  var legAxis = new THREE.Vector3(0, 1, 0).applyQuaternion(
    new THREE.Quaternion().setFromUnitVectors(UP, new THREE.Vector3(0.2, -0.9, 0).normalize())
  );
  if (legAxis.y >= 0 || legAxis.x <= 0) return "leg does not run down from the hub to the foot";
  return "";
}

var frameError = frameSelfTest();
if (frameError) console.error("Ogive frame: " + frameError);

function resize() {
  var rect = canvas.getBoundingClientRect();
  var w = Math.max(2, rect.width);
  var h = Math.max(2, rect.height);
  if (canvas.width !== Math.floor(w * renderer.getPixelRatio()) || canvas.height !== Math.floor(h * renderer.getPixelRatio())) {
    renderer.setSize(w, h, false);
  }
  camera.aspect = w / Math.max(1, h);
  camera.updateProjectionMatrix();
}

function colorOf(rgb) {
  return new THREE.Color(rgb[0], rgb[1], rgb[2]);
}

function canvasTex(canvas, linear) {
  var tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = linear ? THREE.NoColorSpace : THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = 8;
  return tex;
}

function skyEnv() {
  var c = document.createElement("canvas");
  c.width = 128;
  c.height = 64;
  var g = c.getContext("2d");
  var grd = g.createLinearGradient(0, 0, 0, 64);
  grd.addColorStop(0, "#163e86");
  grd.addColorStop(0.38, "#7eafd6");
  grd.addColorStop(0.5, "#f4f0e4");
  grd.addColorStop(0.62, "#6d8b46");
  grd.addColorStop(1, "#3a4630");
  g.fillStyle = grd;
  g.fillRect(0, 0, 128, 64);
  g.fillStyle = "rgba(255, 246, 220, 0.95)";
  g.beginPath();
  g.arc(86, 16, 5, 0, Math.PI * 2);
  g.fill();
  var tex = canvasTex(c, false);
  tex.mapping = THREE.EquirectangularReflectionMapping;
  return tex;
}

function addCloudLayer() {
  var c = document.createElement("canvas");
  c.width = 256;
  c.height = 256;
  var g = c.getContext("2d");
  var puffs = [[78, 118, 58], [150, 96, 72], [112, 156, 48], [186, 138, 44], [64, 78, 36]];
  var i;
  for (i = 0; i < puffs.length; i++) {
    var grd = g.createRadialGradient(puffs[i][0], puffs[i][1], 6, puffs[i][0], puffs[i][1], puffs[i][2]);
    grd.addColorStop(0, "rgba(255,255,255,0.82)");
    grd.addColorStop(0.55, "rgba(248,250,252,0.28)");
    grd.addColorStop(1, "rgba(255,255,255,0)");
    g.fillStyle = grd;
    g.beginPath();
    g.arc(puffs[i][0], puffs[i][1], puffs[i][2], 0, Math.PI * 2);
    g.fill();
  }
  var tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  var mat = new THREE.MeshBasicMaterial({
    map: tex,
    transparent: true,
    depthWrite: false,
    fog: false,
    side: THREE.DoubleSide
  });
  var group = new THREE.Group();
  for (i = 0; i < 18; i++) {
    var s = 420 + (i % 5) * 180;
    var plane = new THREE.Mesh(new THREE.PlaneGeometry(s, s * 0.42), mat);
    var a = i * 0.51 + 0.15;
    var rad = 420 + (i % 7) * 140;
    var elev = 0.08 + (i % 4) * 0.04;
    plane.position.set(Math.cos(a) * rad, Math.max(70, rad * Math.tan(elev)), Math.sin(a) * rad);
    plane.rotation.x = -1.15;
    plane.rotation.z = a * 0.25;
    plane.renderOrder = 1;
    group.add(plane);
  }
  scene.add(group);
}

function blastMaterial() {
  var c = document.createElement("canvas");
  c.width = 128;
  c.height = 96;
  var g = c.getContext("2d");
  g.fillStyle = "#d5dbe2";
  g.fillRect(0, 0, 128, 96);
  var y;
  for (y = 0; y < 96; y += 2) {
    g.strokeStyle = y % 4 === 0 ? "rgba(90,98,108,0.28)" : "rgba(255,255,255,0.2)";
    g.beginPath();
    g.moveTo(0, y);
    g.lineTo(128, y);
    g.stroke();
  }
  var soot = g.createRadialGradient(64, 48, 4, 64, 48, 36);
  soot.addColorStop(0, "rgba(28,26,24,0.82)");
  soot.addColorStop(0.55, "rgba(70,62,54,0.45)");
  soot.addColorStop(1, "rgba(70,62,54,0)");
  g.fillStyle = soot;
  g.beginPath();
  g.ellipse(64, 48, 34, 26, 0, 0, Math.PI * 2);
  g.fill();
  return new THREE.MeshStandardMaterial({
    map: canvasTex(c, false),
    color: 0xffffff,
    metalness: 0.9,
    roughness: 0.28
  });
}

function decalRec(part, built) {
  if (!part.decal || !built || !built.decals) return null;
  var name = part.decal.name || "";
  var img = built.decals[name] || built.decals[name.split("/").pop()];
  if (img) return img;
  var keys = Object.keys(built.decals);
  var i;
  for (i = 0; i < keys.length; i++) {
    if (name && (name.indexOf(keys[i]) >= 0 || keys[i].indexOf(name) >= 0)) return built.decals[keys[i]];
  }
  return null;
}

/* Paint and decals come from the OpenRocket file. Cylinder v=1 is the
   forward end, which is decal v=0, so the canvas is drawn top-first. */
function orkMap(part, built) {
  var img = decalRec(part, built);
  if (!img) return null;
  var w = 128;
  var h = 512;
  var c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  var g = c.getContext("2d");
  var rgb = part.albedo || [0.8, 0.8, 0.8];
  g.fillStyle = "rgb(" + Math.round(rgb[0] * 255) + "," + Math.round(rgb[1] * 255) + "," + Math.round(rgb[2] * 255) + ")";
  g.fillRect(0, 0, w, h);
  var pix = g.getImageData(0, 0, w, h);
  var data = pix.data;
  var du = part.decal;
  var y, x, o, v, ty, tx, px, py, s, a;
  for (y = 0; y < h; y++) {
    v = y / (h - 1);
    ty = v * (du.scaleY || 1) + (du.offsetY || 0);
    var rowOk = true;
    if (du.edge === "repeat") ty = ty - Math.floor(ty);
    else if (ty < 0 || ty > 1) rowOk = false;
    py = rowOk ? Math.max(0, Math.min(img.h - 1, Math.floor(ty * (img.h - 1)))) : 0;
    if (!rowOk) continue;
    for (x = 0; x < w; x++) {
      tx = (x / (w - 1)) * (du.scaleX || 1) + (du.offsetX || 0);
      if (du.edge === "repeat") tx = tx - Math.floor(tx);
      else if (tx < 0 || tx > 1) continue;
      px = Math.max(0, Math.min(img.w - 1, Math.floor(tx * (img.w - 1))));
      s = (py * img.w + px) * 4;
      a = img.data[s + 3] / 255;
      if (a < 0.08) continue;
      o = (y * w + x) * 4;
      data[o] = img.data[s] * a + data[o] * (1 - a);
      data[o + 1] = img.data[s + 1] * a + data[o + 1] * (1 - a);
      data[o + 2] = img.data[s + 2] * a + data[o + 2] * (1 - a);
    }
  }
  g.putImageData(pix, 0, 0);
  var tex = canvasTex(c, false);
  tex.wrapS = du.edge === "repeat" ? THREE.RepeatWrapping : THREE.ClampToEdgeWrapping;
  tex.wrapT = tex.wrapS;
  return tex;
}

function stdMat(part, selected, built) {
  var albedo = part.albedo || [0.7, 0.7, 0.7];
  var rough = part.rough == null ? 0.45 : part.rough;
  var shine = part.shine == null ? 0.2 : part.shine;
  var metal = part.id === "motor" || part.id === "nozzle";
  var hasDecal = !!(part.decal && decalRec(part, built));
  var mat = new THREE.MeshStandardMaterial({
    color: hasDecal ? new THREE.Color(1, 1, 1) : colorOf(albedo),
    map: hasDecal ? orkMap(part, built) : null,
    roughness: metal ? Math.min(rough, 0.42) : rough,
    metalness: metal ? Math.max(0.55, shine) : (shine > 0.6 ? 0.08 : 0.02),
    side: part.kind === "fin" ? THREE.DoubleSide : THREE.FrontSide
  });
  if (selected && part.id === selected) mat.emissive = new THREE.Color(0.05, 0.16, 0.42);
  return mat;
}

function planarUv(geo) {
  var pos = geo.getAttribute("position");
  var arr = pos.array;
  var min = [Infinity, Infinity, Infinity];
  var max = [-Infinity, -Infinity, -Infinity];
  var i, k, v;
  for (i = 0; i < pos.count; i++) {
    for (k = 0; k < 3; k++) {
      v = arr[i * 3 + k];
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    }
  }
  var ext = [max[0] - min[0], max[1] - min[1], max[2] - min[2]];
  var axes = [0, 1, 2].sort(function (a, b) { return ext[b] - ext[a]; });
  var u = axes[0];
  var t = axes[1];
  var uv = new Float32Array(pos.count * 2);
  var su = ext[u] || 1;
  var st = ext[t] || 1;
  for (i = 0; i < pos.count; i++) {
    uv[i * 2] = (arr[i * 3 + u] - min[u]) / su;
    uv[i * 2 + 1] = (arr[i * 3 + t] - min[t]) / st;
  }
  geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
}

function disposeGroup(group) {
  while (group.children.length) {
    var child = group.children.pop();
    group.remove(child);
    if (child.geometry) child.geometry.dispose();
    if (child.material) child.material.dispose();
  }
}

function addRevolution(part, selected) {
  var y0 = part.y0;
  var y1 = part.y1;
  var top = y0 >= y1;
  var height = Math.max(1e-4, Math.abs(y0 - y1));
  var geo = new THREE.CylinderGeometry(top ? part.r0 : part.r1, top ? part.r1 : part.r0, height, part.r0 < 1e-4 || part.r1 < 1e-4 ? 20 : 28, 1, false);
  var mesh = new THREE.Mesh(geo, stdMat(part, selected, meshBuilt));
  mesh.position.y = (y0 + y1) / 2;
  return mesh;
}

var meshBuilt = null;

function buildAirframe(built, selected) {
  meshBuilt = built;
  disposeGroup(noseAir);
  disposeGroup(bodyAir);
  built.parts.forEach(function (part) {
    if (part.canopy) return;
    var mesh = null;
    if (part.kind === "cone") {
      mesh = addRevolution(part, selected);
    } else if (part.kind === "disk") {
      var geo = new THREE.CircleGeometry(Math.max(1e-4, part.r), 24);
      geo.rotateX(part.ny < 0 ? Math.PI / 2 : -Math.PI / 2);
      mesh = new THREE.Mesh(geo, stdMat(part, selected, built));
      mesh.position.y = part.y;
    } else if (part.kind === "fin" && part.mesh && part.mesh.length) {
      var fin = new THREE.BufferGeometry();
      fin.setAttribute("position", new THREE.Float32BufferAttribute(part.mesh, 3));
      fin.computeVertexNormals();
      planarUv(fin);
      mesh = new THREE.Mesh(fin, stdMat(part, selected, built));
    } else if (part.kind === "offset-cylinder") {
      var yA = -part.x0 + part.cg;
      var yB = -part.x1 + part.cg;
      var h = Math.max(1e-4, Math.abs(yA - yB));
      var tube = new THREE.CylinderGeometry(part.radius, part.radius, h, 16, 1, true);
      mesh = new THREE.Mesh(tube, stdMat(part, selected, built));
      mesh.position.set(part.ox, (yA + yB) / 2, part.oz);
    }
    if (!mesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.id = part.id || "";
    mesh.renderOrder = 2;
    (part.section === "nose" ? noseAir : bodyAir).add(mesh);
  });
}

function makePointCloud(count, blending, hot) {
  var pos = new Float32Array(count * 3);
  var col = new Float32Array(count * 3);
  var size = new Float32Array(count);
  var alpha = new Float32Array(count);
  var geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("aColor", new THREE.BufferAttribute(col, 3));
  geo.setAttribute("aSize", new THREE.BufferAttribute(size, 1));
  geo.setAttribute("aAlpha", new THREE.BufferAttribute(alpha, 1));
  var mat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    blending: blending,
    uniforms: { uHeight: { value: 800 }, uHot: { value: hot ? 1 : 0 } },
    vertexShader: [
      "attribute float aSize;",
      "attribute vec3 aColor;",
      "attribute float aAlpha;",
      "uniform float uHeight;",
      "varying vec3 vColor;",
      "varying float vAlpha;",
      "void main() {",
      "  vColor = aColor;",
      "  vAlpha = aAlpha;",
      "  vec4 mv = modelViewMatrix * vec4(position, 1.0);",
      "  gl_PointSize = aSize * uHeight * projectionMatrix[1][1] * 0.5 / max(0.2, -mv.z);",
      "  gl_Position = projectionMatrix * mv;",
      "}"
    ].join("\n"),
    fragmentShader: [
      "varying vec3 vColor;",
      "varying float vAlpha;",
      "uniform float uHot;",
      "void main() {",
      "  vec2 p = gl_PointCoord - vec2(0.5);",
      "  float r = length(p);",
      "  if (r > 0.5) discard;",
      "  float soft = smoothstep(0.5, 0.08, r);",
      "  float hot = uHot * smoothstep(0.28, 0.0, r);",
      "  gl_FragColor = vec4(mix(vColor, vec3(1.0, 0.97, 0.92), hot), soft * vAlpha);",
      "}"
    ].join("\n")
  });
  var pts = new THREE.Points(geo, mat);
  pts.frustumCulled = false;
  pts.renderOrder = 4;
  scene.add(pts);
  return { count: count, pos: pos, col: col, size: size, alpha: alpha, geo: geo, mat: mat };
}

var sparkCloud = makePointCloud(260, THREE.AdditiveBlending, true);
var smokeCloud = makePointCloud(960, THREE.NormalBlending, false);
var sparkP = [];
var smokeP = [];
var sparkCursor = 0;
var smokeCursor = 0;
var smokeHold = [];
for (var fi = 0; fi < sparkCloud.count; fi++) sparkP.push({ life: 0 });
for (var si = 0; si < smokeCloud.count; si++) smokeP.push({ life: 0 });
var flameClock = 0;

function flameHash(ix, iy, seed) {
  var n = Math.imul(ix | 0, 374761393) + Math.imul(iy | 0, 668265263) + Math.imul(seed | 0, 1442695041);
  n = Math.imul(n ^ (n >>> 13), 1274126177);
  return ((n ^ (n >>> 16)) & 255) / 255;
}

function flameNoise(x, y, seed) {
  var x0 = Math.floor(x);
  var y0 = Math.floor(y);
  var fx = x - x0;
  var fy = y - y0;
  fx = fx * fx * (3 - 2 * fx);
  fy = fy * fy * (3 - 2 * fy);
  var a = flameHash(x0, y0, seed);
  var b = flameHash(x0 + 1, y0, seed);
  var c = flameHash(x0, y0 + 1, seed);
  var d = flameHash(x0 + 1, y0 + 1, seed);
  return a + (b - a) * fx + (c - a) * fy + (a - b - c + d) * fx * fy;
}

function flameFbm(x, y, seed) {
  var v = 0;
  var a = 0.55;
  var f = 1;
  var o;
  for (o = 0; o < 4; o++) {
    v += a * flameNoise(x * f, y * f, seed + o * 19);
    f *= 2.05;
    a *= 0.5;
  }
  return v;
}

/* Our own fire sheet. Hot core stays white-yellow. Cooler gas takes the motor color. */
function paintFlameFrame(seed) {
  var W = 180;
  var H = 480;
  var c = document.createElement("canvas");
  c.width = W;
  c.height = H;
  var g = c.getContext("2d");
  var img = g.createImageData(W, H);
  var data = img.data;
  var y;
  var x;
  for (y = 0; y < H; y++) {
    var tip = 1 - y / (H - 1);
    var n1 = flameFbm(1.2, tip * 5.5, seed);
    var cx = (n1 - 0.45) * 0.22 * tip;
    var half = 0.50 * Math.pow(1 - tip, 0.62);
    half *= 0.82 + 0.36 * flameFbm(0.4, tip * 7.0, seed + 3);
    if (half < 0.012) half = 0.012;
    for (x = 0; x < W; x++) {
      var u = (x + 0.5) / W * 2 - 1;
      var du = u - cx;
      du += (flameFbm(u * 2.0, tip * 6.0, seed + 8) - 0.5) * 0.10 * (0.25 + tip);
      var radial = Math.abs(du) / half;
      if (radial > 1.05) continue;
      var edge = Math.max(0, 1 - radial);
      var soft = Math.pow(edge, 1.15);
      var tongue = flameFbm(du * 3.5 + 2.0, tip * 9.0, seed + 11);
      if (radial > 0.48 + 0.55 * tongue) soft *= Math.max(0, 1 - (radial - 0.48) * 2.4);
      var body = soft * (0.65 + 0.5 * tongue);
      body *= 1 - Math.pow(tip, 1.15);
      if (body < 0.02) continue;
      var core = Math.exp(-(du * du) / (0.008 + tip * 0.03)) * Math.pow(1 - tip, 0.45);
      var heat = body * 0.55 + core * 0.95;
      if (heat < 0) heat = 0;
      if (heat > 1) heat = 1;
      var cr;
      var cg;
      var cb;
      var k;
      if (heat < 0.28) {
        k = heat / 0.28;
        cr = 0.72 + 0.28 * k; cg = 0.08 + 0.22 * k; cb = 0.01;
      } else if (heat < 0.62) {
        k = (heat - 0.28) / 0.34;
        cr = 1; cg = 0.30 + 0.40 * k; cb = 0.02 + 0.08 * k;
      } else if (heat < 0.86) {
        k = (heat - 0.62) / 0.24;
        cr = 1; cg = 0.70 + 0.18 * k; cb = 0.10 + 0.45 * k;
      } else {
        k = (heat - 0.86) / 0.14;
        cr = 1; cg = 0.88 + 0.10 * k; cb = 0.55 + 0.40 * k;
      }
      var alpha = body * 0.95 + core * 0.35;
      if (alpha > 1) alpha = 1;
      var o = (y * W + x) * 4;
      data[o] = (cr * 255) | 0;
      data[o + 1] = (cg * 255) | 0;
      data[o + 2] = (cb * 255) | 0;
      data[o + 3] = (alpha * 255) | 0;
    }
  }
  g.putImageData(img, 0, 0);
  var tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.NoColorSpace;
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearFilter;
  tex.generateMipmaps = false;
  tex.needsUpdate = true;
  return tex;
}

var flameFrames = [paintFlameFrame(5), paintFlameFrame(11), paintFlameFrame(19)];
var flameGeo = new THREE.PlaneGeometry(1, 1);
var flameSlots = [];
var flameSlotCount = 8;
var fs;
for (fs = 0; fs < flameSlotCount; fs++) {
  var flameMat = new THREE.ShaderMaterial({
    transparent: true,
    depthWrite: false,
    depthTest: true,
    blending: THREE.AdditiveBlending,
    premultipliedAlpha: false,
    side: THREE.DoubleSide,
    uniforms: {
      uMap: { value: flameFrames[0] },
      uTint: { value: new THREE.Vector3(1, 0.45, 0.05) },
      uGain: { value: 1 }
    },
    vertexShader: [
      "varying vec2 vUv;",
      "void main() {",
      "  vUv = uv;",
      "  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);",
      "}"
    ].join("\n"),
    fragmentShader: [
      "uniform sampler2D uMap;",
      "uniform vec3 uTint;",
      "uniform float uGain;",
      "varying vec2 vUv;",
      "void main() {",
      "  vec4 tex = texture2D(uMap, vUv);",
      "  float hot = smoothstep(0.45, 0.92, tex.g);",
      "  vec3 col = mix(uTint, tex.rgb, hot);",
      "  float a = tex.a * uGain;",
      "  if (a < 0.012) discard;",
      "  gl_FragColor = vec4(col, a);",
      "}"
    ].join("\n")
  });
  var sheet = new THREE.Mesh(flameGeo, flameMat);
  sheet.frustumCulled = false;
  sheet.renderOrder = 5;
  sheet.visible = false;
  scene.add(sheet);
  flameSlots.push(sheet);
}

function spawnParticle(list, cursor, count, p) {
  var slot = list[cursor % count];
  slot.x = p.x; slot.y = p.y; slot.z = p.z;
  slot.vx = p.vx; slot.vy = p.vy; slot.vz = p.vz;
  slot.life = p.life; slot.max = p.max; slot.size = p.size;
  slot.kind = p.kind; slot.profile = p.profile;
  slot.life0 = p.life;
  return (cursor + 1) % count;
}

function writeCloud(cloud, list) {
  for (var i = 0; i < cloud.count; i++) {
    var p = list[i];
    var o = i * 3;
    if (!p.life || p.life <= 0) {
      cloud.alpha[i] = 0;
      cloud.size[i] = 0;
      continue;
    }
    cloud.pos[o] = p.x; cloud.pos[o + 1] = p.y; cloud.pos[o + 2] = p.z;
    var u = 1 - p.life / p.max;
    var prof = p.profile || { core: [1, 0.95, 0.8], mid: [1, 0.45, 0.05], spark: [1, 0.8, 0.3] };
    var col = p.kind === "spark" ? prof.spark : (u < 0.25 ? prof.core : prof.mid);
    if (p.kind === "smoke") col = [0.8, 0.79, 0.76];
    cloud.col[o] = col[0]; cloud.col[o + 1] = col[1]; cloud.col[o + 2] = col[2];
    var fade = p.kind === "smoke" ? Math.pow(1 - u, 0.4) * 0.58 : (p.kind === "spark" ? (1 - u) : (u < 0.72 ? 0.92 : (1 - u) / 0.28));
    cloud.alpha[i] = Math.max(0, fade);
    var grow = p.kind === "smoke" ? (1 + u * 3.2) : (p.kind === "spark" ? 0.35 : (0.7 + u * 1.3));
    cloud.size[i] = p.size * grow;
  }
  cloud.geo.attributes.position.needsUpdate = true;
  cloud.geo.attributes.aColor.needsUpdate = true;
  cloud.geo.attributes.aSize.needsUpdate = true;
  cloud.geo.attributes.aAlpha.needsUpdate = true;
  cloud.mat.uniforms.uHeight.value = Math.max(2, canvas.getBoundingClientRect().height);
}

function updateFlame(built, view, dt) {
  var thrust = view.thrust || 0;
  var flames = built.flames || [];
  bodyGroup.updateMatrixWorld(true);
  var aft = new THREE.Vector3(0, -1, 0).applyQuaternion(bodyGroup.quaternion);
  var side = new THREE.Vector3(1, 0, 0).applyQuaternion(bodyGroup.quaternion);
  var up = new THREE.Vector3().crossVectors(aft, side);
  if (up.lengthSq() < 1e-8) up.set(0, 0, 1);
  up.normalize();
  var slot = 0;
  var now = (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
  var frame = flameFrames[Math.floor(now / 90) % flameFrames.length];
  flames.forEach(function (flame) {
    var share = thrust * (flame.share || 1);
    if (share < 0.15 || slot >= flameSlots.length) return;
    var local = new THREE.Vector3(flame.ox || 0, -flame.x + built.cg, flame.oz || 0);
    bodyGroup.localToWorld(local);
    /* C6 stays on the linear 25 cm scale. Larger motors compress above that. */
    var length = Ogive.flameLength(share);
    var visibleW = Ogive.flameWidth(length, flame.radius);
    var quadW = visibleW / 0.5;
    var prof = flame.profile || Ogive.flameProfile({});
    var sheet = flameSlots[slot];
    slot += 1;
    var flick = 0.94 + 0.06 * Math.sin(now * 0.031 + slot);
    var center = local.clone().addScaledVector(aft, length * 0.46);
    var toCam = new THREE.Vector3().subVectors(camera.position, center);
    var right = new THREE.Vector3().crossVectors(aft, toCam);
    if (right.lengthSq() < 1e-8) right.set(1, 0, 0);
    right.normalize();
    var normal = new THREE.Vector3().crossVectors(right, aft).normalize();
    var basis = new THREE.Matrix4().makeBasis(right, aft, normal);
    sheet.quaternion.setFromRotationMatrix(basis);
    sheet.position.copy(center);
    sheet.scale.set(quadW * flick, length * (0.96 + 0.04 * Math.sin(now * 0.023 + slot)), 1);
    sheet.material.uniforms.uMap.value = frame;
    sheet.material.uniforms.uTint.value.set(prof.mid[0], prof.mid[1], prof.mid[2]);
    sheet.material.uniforms.uGain.value = 0.88 + 0.12 * Math.sin(now * 0.02 + slot);
    sheet.visible = true;
    var speed = length / 0.28;
    /* Birth rate follows the plume, so a C6 is unchanged and a G does not firehose. */
    var rate = length / 0.018;
    var nSpark = dt * rate * 36 * (prof.sparks || 0);
    var born = 0;
    while (born < nSpark) {
      var along = Math.random() * length * 0.8;
      var j = (Math.random() - 0.5) * 2;
      var k = (Math.random() - 0.5) * 2;
      sparkCursor = spawnParticle(sparkP, sparkCursor, sparkCloud.count, {
        x: local.x + aft.x * along,
        y: local.y + aft.y * along,
        z: local.z + aft.z * along,
        vx: aft.x * speed * (0.35 + Math.random() * 0.9) + (side.x * j + up.x * k) * speed * 0.35,
        vy: aft.y * speed * (0.35 + Math.random() * 0.9) + (side.y * j + up.y * k) * speed * 0.35,
        vz: aft.z * speed * (0.35 + Math.random() * 0.9) + (side.z * j + up.z * k) * speed * 0.35,
        life: 0.42 * (0.55 + Math.random() * 0.7),
        max: 0.42,
        size: 0.006 + Math.random() * 0.008,
        kind: "spark",
        profile: prof
      });
      born += 1;
    }
    /* Smoke billows off the plume and fills the path since the last frame,
       so a fast climb still leaves a trail instead of a few dots. */
    var holdIndex = slot - 1;
    var hold = smokeHold[holdIndex];
    if (!hold) {
      hold = local.clone();
      smokeHold[holdIndex] = hold;
    }
    var gap = hold.distanceTo(local);
    if (gap > 8) {
      hold.copy(local);
      gap = 0;
    }
    /* Puffs are sized like a smoke trail, not like the flame width.
       A C leaves a column about half a meter across; a G leaves a wider one. */
    var puff0 = 0.28 + length * 1.15;
    var nSmoke = dt * rate * 16 * (prof.smoke || 0.6);
    if (gap > 0.2) nSmoke += gap / Math.max(0.22, puff0 * 0.38);
    born = 0;
    while (born < nSmoke) {
      var path = gap > 0.02 ? Math.random() : 1;
      var alongS = length * Math.random() * 0.55;
      var ang = Math.random() * Math.PI * 2;
      var rad = Math.sqrt(Math.random()) * puff0 * (0.35 + Math.random() * 0.5);
      var life = 1.5 + Math.random() * 0.9;
      var ox = side.x * Math.cos(ang) + up.x * Math.sin(ang);
      var oy = side.y * Math.cos(ang) + up.y * Math.sin(ang);
      var oz = side.z * Math.cos(ang) + up.z * Math.sin(ang);
      var px = hold.x + (local.x - hold.x) * path + aft.x * alongS + ox * rad;
      var py = hold.y + (local.y - hold.y) * path + aft.y * alongS + oy * rad;
      var pz = hold.z + (local.z - hold.z) * path + aft.z * alongS + oz * rad;
      smokeCursor = spawnParticle(smokeP, smokeCursor, smokeCloud.count, {
        x: px, y: py, z: pz,
        vx: ox * (0.25 + Math.random() * 0.45),
        vy: oy * (0.25 + Math.random() * 0.45) + 0.4,
        vz: oz * (0.25 + Math.random() * 0.45),
        life: life,
        max: life,
        size: puff0 * (0.65 + Math.random() * 0.85),
        kind: "smoke",
        profile: prof
      });
      born += 1;
    }
    hold.copy(local);
    flameLight.color.setRGB(prof.mid[0], prof.mid[1], prof.mid[2]);
    flameLight.position.copy(local).addScaledVector(aft, length * 0.28);
    flameLight.distance = Math.max(0.4, length * 1.6);
  });
  while (slot < flameSlots.length) {
    flameSlots[slot].visible = false;
    smokeHold[slot] = null;
    slot += 1;
  }
  flameLight.intensity = Ogive.flameGlow(thrust);
  function stepList(list) {
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      if (!p.life || p.life <= 0) continue;
      p.life -= dt;
      if (p.kind === "spark") p.vy -= 2.4 * dt;
      if (p.kind === "smoke") {
        var drag = Math.max(0, 1 - 1.4 * dt);
        p.vx *= drag;
        p.vy *= drag;
        p.vz *= drag;
        p.vy += 0.85 * dt;
      }
      p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    }
  }
  stepList(sparkP);
  stepList(smokeP);
  writeCloud(sparkCloud, sparkP);
  writeCloud(smokeCloud, smokeP);
}

function clothTexture(rgb) {
  var c = document.createElement("canvas");
  c.width = 128;
  c.height = 128;
  var g = c.getContext("2d");
  var r = Math.floor(rgb[0] * 255);
  var gc = Math.floor(rgb[1] * 255);
  var b = Math.floor(rgb[2] * 255);
  g.fillStyle = "rgb(" + r + "," + gc + "," + b + ")";
  g.fillRect(0, 0, 128, 128);
  g.strokeStyle = "rgba(255,255,255,0.28)";
  g.lineWidth = 1;
  var i;
  for (i = 4; i < 128; i += 8) {
    g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 128); g.stroke();
    g.beginPath(); g.moveTo(0, i); g.lineTo(128, i); g.stroke();
  }
  g.strokeStyle = "rgba(0,0,0,0.18)";
  for (i = 0; i < 128; i += 16) {
    g.beginPath(); g.moveTo(i, 0); g.lineTo(i + 10, 128); g.stroke();
  }
  var tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

var cloth = null;

function ensureCloth(canopy) {
  var key = canopy.diameter.toFixed(3) + ":" + canopy.line.toFixed(3) + ":" + canopy.lineCount + ":" +
    (canopy.color || []).join(",");
  if (cloth && cloth.key === key) return;
  if (clothMesh) {
    scene.remove(clothMesh);
    clothMesh.geometry.dispose();
    clothMesh.material.dispose();
    clothMesh = null;
  }
  if (clothLines) {
    scene.remove(clothLines);
    clothLines.geometry.dispose();
    clothLines.material.dispose();
    clothLines = null;
  }
  var gores = Math.max(5, Math.min(10, canopy.lineCount || 6));
  var radial = 5;
  var shroudN = 5;
  var crown = 1;
  var clothN = gores * radial;
  var shroudMid = gores * (shroudN - 1);
  var total = crown + clothN + shroudMid + 1;
  var points = [];
  for (var i = 0; i < total; i++) points.push({ x: 0, y: 0, z: 0, px: 0, py: 0, pz: 0, pin: i === total - 1 });
  var links = [];
  function idx(g, r) { return crown + g * radial + (r - 1); }
  function shroudIdx(g, s) { return crown + clothN + g * (shroudN - 1) + (s - 1); }
  var anchorI = total - 1;
  var g;
  for (g = 0; g < gores; g++) {
    links.push([0, idx(g, 1), "cloth"]);
    var r;
    for (r = 1; r < radial; r++) links.push([idx(g, r), idx(g, r + 1), "cloth"]);
    for (r = 1; r <= radial; r++) links.push([idx(g, r), idx((g + 1) % gores, r), "ring"]);
    links.push([idx(g, radial), shroudIdx(g, 1), "shroud"]);
    for (var s = 1; s < shroudN - 1; s++) links.push([shroudIdx(g, s), shroudIdx(g, s + 1), "shroud"]);
    links.push([shroudIdx(g, shroudN - 1), anchorI, "shroud"]);
  }
  var index = [];
  for (g = 0; g < gores; g++) {
    var g2 = (g + 1) % gores;
    index.push(0, idx(g, 1), idx(g2, 1));
    for (r = 1; r < radial; r++) {
      index.push(idx(g, r), idx(g, r + 1), idx(g2, r));
      index.push(idx(g2, r), idx(g, r + 1), idx(g2, r + 1));
    }
  }
  var geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(total * 3), 3));
  geo.setIndex(index);
  var mat = new THREE.MeshStandardMaterial({
    map: clothTexture(canopy.color || [0.86, 0.22, 0.12]),
    roughness: 0.96,
    metalness: 0,
    side: THREE.DoubleSide
  });
  clothMesh = new THREE.Mesh(geo, mat);
  clothMesh.castShadow = true;
  clothMesh.frustumCulled = false;
  clothMesh.renderOrder = 3;
  scene.add(clothMesh);
  var lineGeo = new THREE.BufferGeometry();
  lineGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(gores * (radial + shroudN) * 2 * 3), 3));
  clothLines = new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({ color: 0xf4f1ea }));
  clothLines.frustumCulled = false;
  scene.add(clothLines);
  cloth = {
    key: key, points: points, links: links, gores: gores, radial: radial, shroudN: shroudN,
    diameter: canopy.diameter, line: Math.max(0.05, canopy.line || canopy.diameter * 0.75),
    idx: idx, shroudIdx: shroudIdx, anchorI: anchorI, total: total
  };
}

function poseCloth(anchor, open) {
  var span = cloth.diameter / 2 * 0.74;
  var height = cloth.diameter * 0.34;
  var line = cloth.line;
  function put(i, x, y, z) {
    var p = cloth.points[i];
    p.x = x; p.y = y; p.z = z;
    p.px = x; p.py = y; p.pz = z;
  }
  put(0, anchor.x, anchor.y + line + height, anchor.z);
  var g;
  for (g = 0; g < cloth.gores; g++) {
    var ang = g / cloth.gores * Math.PI * 2;
    var r;
    for (r = 1; r <= cloth.radial; r++) {
      var u = r / cloth.radial;
      var a = u * Math.PI * 0.5;
      var rr = span * Math.sin(a) * Math.max(0.15, open);
      var yy = anchor.y + line + height * Math.cos(a) * Math.max(0.15, open);
      put(cloth.idx(g, r), anchor.x + Math.cos(ang) * rr, yy, anchor.z + Math.sin(ang) * rr);
    }
    var skirt = cloth.points[cloth.idx(g, cloth.radial)];
    for (var s = 1; s < cloth.shroudN; s++) {
      var t = s / cloth.shroudN;
      put(cloth.shroudIdx(g, s),
        skirt.x + (anchor.x - skirt.x) * t,
        skirt.y + (anchor.y - skirt.y) * t,
        skirt.z + (anchor.z - skirt.z) * t);
    }
  }
  put(cloth.anchorI, anchor.x, anchor.y, anchor.z);
  cloth.links.forEach(function (link) {
    var p = cloth.points[link[0]];
    var q = cloth.points[link[1]];
    var dist = Math.hypot(q.x - p.x, q.y - p.y, q.z - p.z);
    link[3] = link[2] === "shroud" ? dist : dist / Math.max(0.15, open);
  });
  cloth.ready = true;
  cloth.anchor = { x: anchor.x, y: anchor.y, z: anchor.z };
}

function stepCloth(anchor, open, windX, dt) {
  /* The shroud knot is tied to the payload. Move the cloth with that knot
     before the Verlet step, or a fast descent leaves the crown in the sky
     and draws one endless line. */
  if (!cloth.ready) poseCloth(anchor, Math.max(open, 0.55));
  var dx = anchor.x - cloth.anchor.x;
  var dy = anchor.y - cloth.anchor.y;
  var dz = anchor.z - cloth.anchor.z;
  var i;
  if (dx || dy || dz) {
    for (i = 0; i < cloth.points.length; i++) {
      var p = cloth.points[i];
      p.x += dx; p.y += dy; p.z += dz;
      p.px += dx; p.py += dy; p.pz += dz;
    }
    cloth.anchor = { x: anchor.x, y: anchor.y, z: anchor.z };
  }
  var crown = cloth.points[0];
  var reach = cloth.line + cloth.diameter * 0.75;
  if (Math.hypot(crown.x - anchor.x, crown.y - anchor.y, crown.z - anchor.z) > reach) {
    poseCloth(anchor, Math.max(open, 0.55));
  }
  var sub = 3;
  var h = Math.min(0.02, dt / sub);
  var scale = 0.22 + 0.78 * Math.max(0, Math.min(1, open));
  var n;
  for (n = 0; n < sub; n++) {
    var i;
    for (i = 0; i < cloth.points.length; i++) {
      var p = cloth.points[i];
      if (p.pin) continue;
      var vx = (p.x - p.px) / Math.max(h, 1e-4);
      var vy = (p.y - p.py) / Math.max(h, 1e-4);
      var vz = (p.z - p.pz) / Math.max(h, 1e-4);
      var ax = (windX - vx) * 1.6;
      var ay = -9.8 + (0 - vy) * 1.2;
      var az = (0 - vz) * 1.6;
      var nx = p.x + (p.x - p.px) + ax * h * h;
      var ny = p.y + (p.y - p.py) + ay * h * h;
      var nz = p.z + (p.z - p.pz) + az * h * h;
      p.px = p.x; p.py = p.y; p.pz = p.z;
      p.x = nx; p.y = ny; p.z = nz;
    }
    cloth.points[cloth.anchorI].x = anchor.x;
    cloth.points[cloth.anchorI].y = anchor.y;
    cloth.points[cloth.anchorI].z = anchor.z;
    var pass;
    for (pass = 0; pass < 8; pass++) {
      cloth.links.forEach(function (link) {
        var p = cloth.points[link[0]];
        var q = cloth.points[link[1]];
        var rest = (link[3] || 0.05) * (link[2] === "shroud" ? 1 : scale);
        var dx = q.x - p.x;
        var dy = q.y - p.y;
        var dz = q.z - p.z;
        var dist = Math.hypot(dx, dy, dz) || 1e-6;
        var corr = (dist - rest) / dist;
        var w1 = p.pin ? 0 : 1;
        var w2 = q.pin ? 0 : 1;
        var w = w1 + w2;
        if (!w) return;
        p.x += dx * corr * (w1 / w);
        p.y += dy * corr * (w1 / w);
        p.z += dz * corr * (w1 / w);
        q.x -= dx * corr * (w2 / w);
        q.y -= dy * corr * (w2 / w);
        q.z -= dz * corr * (w2 / w);
      });
      cloth.points[cloth.anchorI].x = anchor.x;
      cloth.points[cloth.anchorI].y = anchor.y;
      cloth.points[cloth.anchorI].z = anchor.z;
    }
    /* Pull the cloth back toward a dome. The crown stays the highest
       point, so a seam cannot run off above the canopy. */
    var span = cloth.diameter * 0.37 * scale;
    var domeH = cloth.diameter * 0.34 * scale;
    var lineH = cloth.line * scale;
    function domeAt(x, y, z) { return { x: x, y: y, z: z }; }
    var crownG = domeAt(anchor.x + windX * 0.02, anchor.y + lineH + domeH, anchor.z);
    cloth.points[0].x = crownG.x;
    cloth.points[0].y = crownG.y;
    cloth.points[0].z = crownG.z;
    var gg;
    for (gg = 0; gg < cloth.gores; gg++) {
      var ang = gg / cloth.gores * Math.PI * 2;
      var rr;
      for (rr = 1; rr <= cloth.radial; rr++) {
        var u = rr / cloth.radial;
        var a = u * Math.PI * 0.5;
        var goal = domeAt(
          anchor.x + Math.cos(ang) * span * Math.sin(a) + windX * 0.03 * u,
          anchor.y + lineH + domeH * Math.cos(a),
          anchor.z + Math.sin(ang) * span * Math.sin(a)
        );
        var cp = cloth.points[cloth.idx(gg, rr)];
        cp.x += (goal.x - cp.x) * 0.45;
        cp.y += (goal.y - cp.y) * 0.45;
        cp.z += (goal.z - cp.z) * 0.45;
      }
      var skirt = cloth.points[cloth.idx(gg, cloth.radial)];
      for (var ss = 1; ss < cloth.shroudN; ss++) {
        var t = ss / cloth.shroudN;
        var spn = cloth.points[cloth.shroudIdx(gg, ss)];
        var gx = skirt.x + (anchor.x - skirt.x) * t;
        var gy = skirt.y + (anchor.y - skirt.y) * t;
        var gz = skirt.z + (anchor.z - skirt.z) * t;
        spn.x += (gx - spn.x) * 0.65;
        spn.y += (gy - spn.y) * 0.65;
        spn.z += (gz - spn.z) * 0.65;
      }
    }
    cloth.points[cloth.anchorI].x = anchor.x;
    cloth.points[cloth.anchorI].y = anchor.y;
    cloth.points[cloth.anchorI].z = anchor.z;
  }
  cloth.anchor = { x: anchor.x, y: anchor.y, z: anchor.z };
  var pos = clothMesh.geometry.attributes.position.array;
  for (i = 0; i < cloth.points.length; i++) {
    pos[i * 3] = cloth.points[i].x;
    pos[i * 3 + 1] = cloth.points[i].y;
    pos[i * 3 + 2] = cloth.points[i].z;
  }
  clothMesh.geometry.attributes.position.needsUpdate = true;
  clothMesh.geometry.computeVertexNormals();
  clothMesh.geometry.computeBoundingSphere();
  var lp = clothLines.geometry.attributes.position.array;
  var w = 0;
  var g;
  var r;
  for (g = 0; g < cloth.gores; g++) {
    var prev = 0;
    for (r = 1; r <= cloth.radial; r++) {
      var a = cloth.points[prev];
      var b = cloth.points[cloth.idx(g, r)];
      lp[w++] = a.x; lp[w++] = a.y; lp[w++] = a.z;
      lp[w++] = b.x; lp[w++] = b.y; lp[w++] = b.z;
      prev = cloth.idx(g, r);
    }
    prev = cloth.idx(g, cloth.radial);
    for (var s = 1; s < cloth.shroudN; s++) {
      a = cloth.points[prev];
      b = cloth.points[cloth.shroudIdx(g, s)];
      lp[w++] = a.x; lp[w++] = a.y; lp[w++] = a.z;
      lp[w++] = b.x; lp[w++] = b.y; lp[w++] = b.z;
      prev = cloth.shroudIdx(g, s);
    }
    a = cloth.points[prev];
    b = cloth.points[cloth.anchorI];
    lp[w++] = a.x; lp[w++] = a.y; lp[w++] = a.z;
    lp[w++] = b.x; lp[w++] = b.y; lp[w++] = b.z;
  }
  clothLines.geometry.attributes.position.needsUpdate = true;
  clothLines.geometry.setDrawRange(0, w / 3);
  clothMesh.visible = true;
  clothLines.visible = true;
}

var cord = null;

function ensureCord(length) {
  var n = 8;
  if (cord && Math.abs(cord.length - length) < 1e-3) return;
  if (cordLine) {
    scene.remove(cordLine);
    cordLine.geometry.dispose();
    cordLine.material.dispose();
  }
  var pts = [];
  for (var i = 0; i < n; i++) pts.push({ x: 0, y: 0, z: 0, px: 0, py: 0, pz: 0 });
  var geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * 3), 3));
  cordLine = new THREE.Line(geo, new THREE.LineBasicMaterial({ color: 0xf7f4ee }));
  cordLine.frustumCulled = false;
  scene.add(cordLine);
  cord = { pts: pts, n: n, length: length, rest: length / (n - 1), ready: false };
}

function stepCord(a, b, dt) {
  if (!cord.ready) {
    for (var i = 0; i < cord.n; i++) {
      var t = i / (cord.n - 1);
      var p = cord.pts[i];
      p.x = a.x + (b.x - a.x) * t;
      p.y = a.y + (b.y - a.y) * t - Math.sin(t * Math.PI) * Math.min(0.15, cord.length * 0.2);
      p.z = a.z + (b.z - a.z) * t;
      p.px = p.x; p.py = p.y; p.pz = p.z;
    }
    cord.ready = true;
  }
  var h = Math.min(0.02, dt);
  var i;
  for (i = 1; i < cord.n - 1; i++) {
    var p = cord.pts[i];
    var nx = p.x + (p.x - p.px);
    var ny = p.y + (p.y - p.py) - 9.8 * h * h;
    var nz = p.z + (p.z - p.pz);
    p.px = p.x; p.py = p.y; p.pz = p.z;
    p.x = nx; p.y = ny; p.z = nz;
  }
  cord.pts[0].x = a.x; cord.pts[0].y = a.y; cord.pts[0].z = a.z;
  cord.pts[cord.n - 1].x = b.x; cord.pts[cord.n - 1].y = b.y; cord.pts[cord.n - 1].z = b.z;
  var pass;
  for (pass = 0; pass < 6; pass++) {
    for (i = 0; i < cord.n - 1; i++) {
      var p = cord.pts[i];
      var q = cord.pts[i + 1];
      var dx = q.x - p.x;
      var dy = q.y - p.y;
      var dz = q.z - p.z;
      var dist = Math.hypot(dx, dy, dz) || 1e-6;
      var corr = (dist - cord.rest) / dist * 0.5;
      if (i > 0) { p.x += dx * corr; p.y += dy * corr; p.z += dz * corr; }
      if (i + 1 < cord.n - 1) { q.x -= dx * corr; q.y -= dy * corr; q.z -= dz * corr; }
    }
    cord.pts[0].x = a.x; cord.pts[0].y = a.y; cord.pts[0].z = a.z;
    cord.pts[cord.n - 1].x = b.x; cord.pts[cord.n - 1].y = b.y; cord.pts[cord.n - 1].z = b.z;
  }
  var arr = cordLine.geometry.attributes.position.array;
  for (i = 0; i < cord.n; i++) {
    arr[i * 3] = cord.pts[i].x;
    arr[i * 3 + 1] = cord.pts[i].y;
    arr[i * 3 + 2] = cord.pts[i].z;
  }
  cordLine.geometry.attributes.position.needsUpdate = true;
  cordLine.geometry.computeBoundingSphere();
  cordLine.visible = true;
}

var terrainField = null;

/* Height of the mesh triangle under (x, z). Outside the map this is 0.
   The rocket sits on this, and the camera stays a fixed clearance above it. */
function groundAt(x, z) {
  var f = terrainField;
  if (!f) return 0;
  if (f.radius && x * x + z * z > f.radius * f.radius) return 0;
  if (x < f.minX || x > f.maxX || z < f.minZ || z > f.maxZ) return 0;
  var ix = Math.floor((x - f.minX) / f.cell);
  var iz = Math.floor((z - f.minZ) / f.cell);
  var best = -1e9;
  var hit = false;
  var dx, dz, cx, cz, k, s, e, t, h;
  for (dz = -1; dz <= 1; dz++) {
    cz = iz + dz;
    if (cz < 0 || cz >= f.nz) continue;
    for (dx = -1; dx <= 1; dx++) {
      cx = ix + dx;
      if (cx < 0 || cx >= f.nx) continue;
      k = cz * f.nx + cx;
      s = f.start[k];
      e = f.start[k + 1];
      for (t = s; t < e; t++) {
        h = triHeight(f, f.list[t], x, z);
        if (h == null) continue;
        hit = true;
        if (h > best) best = h;
      }
    }
  }
  return hit ? best : 0;
}

function seatY(x, z, simY) {
  var extra = 0;
  if (padLift > 0) {
    var dx = x - stationAt.x;
    var dz = z - stationAt.z;
    if (dx * dx + dz * dz < 0.55 * 0.55) extra = padLift;
  }
  return simY + groundAt(x, z) + (terrainField ? 0.04 : 0) + extra;
}

function groundCeiling(x, z) {
  if (!terrainField) return 0.16;
  return groundAt(x, z) + 0.45;
}

/* A unit cylinder's +Y runs from the first point to the second.
   bury sinks each end into the part it meets, so the joint is one piece. */
function placeStrut(mesh, x0, y0, z0, x1, y1, z1, radius, bury) {
  var dx = x1 - x0;
  var dy = y1 - y0;
  var dz = z1 - z0;
  var len = Math.hypot(dx, dy, dz) || 0.001;
  var ux = dx / len;
  var uy = dy / len;
  var uz = dz / len;
  var extra = bury || 0;
  var ax = x0 - ux * extra;
  var ay = y0 - uy * extra;
  var az = z0 - uz * extra;
  var bx = x1 + ux * extra;
  var by = y1 + uy * extra;
  var bz = z1 + uz * extra;
  mesh.position.set((ax + bx) * 0.5, (ay + by) * 0.5, (az + bz) * 0.5);
  mesh.scale.set(radius, len + extra * 2, radius);
  strutDir.set(ux, uy, uz);
  mesh.quaternion.setFromUnitVectors(UP, strutDir);
}

/* The pad face lies on the slope. It bites FOOT_BITE into the surface so the
   rim does not show daylight where the hill curves. */
function placeFoot(mesh, x, gy, z, normal) {
  mesh.quaternion.setFromUnitVectors(UP, normal);
  mesh.position.set(x, gy, z).addScaledVector(normal, FOOT_T * 0.5 - FOOT_BITE);
  mesh.scale.set(1, 1, 1);
}

function groundNormal(x, z, out) {
  var e = 0.05;
  var dx = groundAt(x + e, z) - groundAt(x - e, z);
  var dz = groundAt(x, z + e) - groundAt(x, z - e);
  return out.set(-dx / (2 * e), 1, -dz / (2 * e)).normalize();
}

/* The head stays upright. The shield is seated in the flange, the sleeve
   wraps the rail, and each pad lies on the ground under its foot. */
function seatStation(x, z, rail) {
  var axis = rail ? rail.axis : UP;
  var bottom = rail ? rail.bottom : null;
  var gy = groundAt(x, z);
  var headY = gy + STATION_HEAD;
  var hx = x;
  var hz = z;
  if (bottom && axis.y > 0.2) {
    var tPlane = (headY - bottom.y) / axis.y;
    hx = bottom.x + axis.x * tPlane;
    hz = bottom.z + axis.z * tPlane;
    gy = groundAt(hx, hz);
    headY = gy + STATION_HEAD;
    tPlane = (headY - bottom.y) / axis.y;
    hx = bottom.x + axis.x * tPlane;
    hz = bottom.z + axis.z * tPlane;
  }
  stationHub.position.set(hx, headY - STATION_HUB_H * 0.5, hz);
  stationHub.quaternion.identity();
  var shieldN = new THREE.Vector3(0, 1, 0).applyAxisAngle(new THREE.Vector3(0, 0, 1), -0.5);
  stationShield.rotation.set(0, 0, -0.5);
  /* Seat the plate in the flange. The center is below the rim, so the
     deflector grows out of the head instead of resting on it. */
  stationShield.position.set(hx, headY - 0.004, hz).addScaledVector(shieldN, 0.001);

  var collarH = 0.055;
  var sleeve = rail && rail.radius ? Math.max(0.012, rail.radius + 0.005) : 0.012;
  stationCollar.scale.set(sleeve, collarH, sleeve);
  stationCollar.quaternion.setFromUnitVectors(UP, axis);
  if (bottom && axis.y > 0.2) {
    var tCol = (headY - bottom.y) / axis.y;
    stationCollar.position.set(
      bottom.x + axis.x * tCol,
      bottom.y + axis.y * tCol,
      bottom.z + axis.z * tCol
    ).addScaledVector(axis, collarH * 0.5 - 0.022);
  } else {
    stationCollar.position.set(hx, headY + collarH * 0.5 - 0.022, hz);
  }

  var a0 = 0.55;
  var i;
  var prev = null;
  var first = null;
  for (i = 0; i < 3; i++) {
    var ang = a0 + i * Math.PI * 2 / 3;
    var c = Math.cos(ang);
    var s = Math.sin(ang);
    var fx = hx + c * STATION_REACH;
    var fz = hz + s * STATION_REACH;
    var fg = groundAt(fx, fz);
    groundNormal(fx, fz, footN[i]);
    placeFoot(stationFeet[i], fx, fg, fz, footN[i]);
    var topx = stationFeet[i].position.x + footN[i].x * FOOT_T * 0.5;
    var topy = stationFeet[i].position.y + footN[i].y * FOOT_T * 0.5;
    var topz = stationFeet[i].position.z + footN[i].z * FOOT_T * 0.5;
    var lx = hx + c * (STATION_HUB_R * 0.62);
    var lz = hz + s * (STATION_HUB_R * 0.62);
    var ly = headY - STATION_HUB_H + 0.008;
    placeStrut(stationLegs[i], lx, ly, lz, topx, topy, topz, LEG_R, 0.003);
    var mx = lx + (topx - lx) * 0.4;
    var my = ly + (topy - ly) * 0.4;
    var mz = lz + (topz - lz) * 0.4;
    if (prev) placeStrut(stationBraces[i], prev.x, prev.y, prev.z, mx, my, mz, BRACE_R, 0.008);
    else first = { x: mx, y: my, z: mz };
    prev = { x: mx, y: my, z: mz };
  }
  placeStrut(stationBraces[0], prev.x, prev.y, prev.z, first.x, first.y, first.z, BRACE_R, 0.008);
}

function stationFootGap() {
  var worst = 0;
  var i, mesh, n, bx, by, bz, g;
  for (i = 0; i < 3; i++) {
    mesh = stationFeet[i];
    n = new THREE.Vector3(0, 1, 0).applyQuaternion(mesh.quaternion);
    bx = mesh.position.x - n.x * FOOT_T * 0.5;
    by = mesh.position.y - n.y * FOOT_T * 0.5;
    bz = mesh.position.z - n.z * FOOT_T * 0.5;
    g = groundAt(bx, bz);
    worst = Math.max(worst, by - g);
  }
  return worst;
}

function placeCamera(orbit, look, dist) {
  var cp = Math.cos(orbit.pitch);
  var sp = Math.sin(orbit.pitch);
  camera.position.set(
    look.x + dist * cp * Math.sin(orbit.yaw),
    look.y + dist * sp,
    look.z + dist * cp * Math.cos(orbit.yaw)
  );
  var floorY = groundCeiling(camera.position.x, camera.position.z);
  if (camera.position.y < floorY) camera.position.y = floorY;
  camera.near = Math.max(0.03, Math.min(2, dist * 0.02));
  camera.far = 32000;
  camera.updateProjectionMatrix();
  camera.up.copy(UP);
  camera.lookAt(look);
}

function sync(st) {
  var view = st.view;
  var built = Ogive.buildScene(st.rocket, view);
  var selected = st.selected || "";
  var key = built.parts.filter(function (p) { return !p.canopy; }).map(function (p) {
    return (p.id || "") + p.kind + ":" + (p.y0 || p.y || 0).toFixed(4);
  }).join("|") + "#" + selected;
  if (key !== airKey) {
    airKey = key;
    buildAirframe(built, selected);
  }

  var split = (view.separated || 0) > 0.5 && isFinite(view.noseX) && isFinite(view.bodyX);
  var alt = view.altitude || 0;
  var climb = Math.max(0, Math.min(1, alt / 0.7));
  padLift = split ? 0 : STATION_LIFT * (1 - climb) * (1 - climb);
  if (!split && alt < 0.08 && Math.abs(view.downrange || 0) < 0.2) {
    stationAt.x = view.downrange || 0;
    stationAt.z = 0;
  }
  if (!split) {
    var gx = view.downrange || 0;
    var parked = new THREE.Vector3(gx, seatY(gx, 0, -built.groundY), 0);
    var yaw = -(view.theta || 0);
    noseGroup.position.copy(parked);
    bodyGroup.position.copy(parked);
    noseGroup.rotation.set(0, 0, yaw);
    bodyGroup.rotation.set(0, 0, yaw);
  } else {
    function placeSection(group, wx, wz, theta, axialCg) {
      var cmY = -(axialCg || 0) + built.cg;
      var s = Math.sin(theta || 0);
      var c = Math.cos(theta || 0);
      group.rotation.set(0, 0, -(theta || 0));
      group.position.set(wx - cmY * s, seatY(wx, 0, wz - cmY * c), 0);
    }
    placeSection(noseGroup, view.noseX, view.noseZ, view.noseTheta, view.noseCg);
    placeSection(bodyGroup, view.bodyX, view.bodyZ, view.bodyTheta, view.bodyCg);
  }
  noseGroup.updateMatrixWorld(true);
  bodyGroup.updateMatrixWorld(true);

  var now = (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
  var dt = Math.min(0.05, Math.max(0.008, (now - flameClock) / 1000));
  flameClock = now;
  updateFlame(built, view, dt);

  function pointOn(group, localY) {
    var p = new THREE.Vector3(0, localY, 0);
    group.localToWorld(p);
    return p;
  }
  var jointY = -((view.noseEnd || built.noseEnd || 0)) + built.cg;
  /* The screw eye is the aft face of the nose. A chute packed in the nose
     ties there, and so does the shock cord. A body-mounted chute ties to
     the mouth of the tube. */
  var anchorGroup = noseGroup;
  var anchorY = jointY;
  if (split && !view.chuteOnNose) anchorGroup = bodyGroup;
  if (built.canopy && built.canopy.open > 0.03) {
    ensureCloth(built.canopy);
    stepCloth(pointOn(anchorGroup, anchorY), built.canopy.open, view.wind || 0, dt);
  } else if (clothMesh) {
    clothMesh.visible = false;
    if (clothLines) clothLines.visible = false;
  }
  if (split && (view.cordLength || 0) > 0.02) {
    ensureCord(view.cordLength);
    stepCord(pointOn(noseGroup, jointY), pointOn(bodyGroup, jointY), dt);
  } else if (cordLine) {
    cordLine.visible = false;
    if (cord) cord.ready = false;
  }

  var rodX = stationAt.x;
  var rodZ = stationAt.z;
  var rail = null;
  if (built.rod) {
    var axis = new THREE.Vector3(built.rod.axis[0], built.rod.axis[1], built.rod.axis[2]).normalize();
    rodX = built.rod.base[0] + (built.downrange || 0);
    rodZ = built.rod.base[2];
    var rodBottom = seatY(rodX, rodZ, built.rod.base[1] - built.groundY);
    var base = new THREE.Vector3(rodX, rodBottom, rodZ);
    var top = base.clone().addScaledVector(axis, built.rod.length);
    /* The rail continues down into the sleeve, so the rod and the head are one piece.
       The top stays where the file puts it. Angle 0 keeps the rail world-up. */
    var socket = base.clone();
    if (axis.y > 0.2) {
      var gyR = groundAt(rodX, rodZ);
      var drop = (rodBottom - (gyR + STATION_HEAD - STATION_HUB_H + 0.012)) / axis.y;
      if (drop > 0) socket.addScaledVector(axis, -drop);
    }
    var full = Math.max(0.05, socket.distanceTo(top));
    rodMesh.position.copy(socket).addScaledVector(axis, full * 0.5);
    rodMesh.quaternion.setFromUnitVectors(UP, axis);
    rodMesh.scale.set(built.rod.radius, full, built.rod.radius);
    rodMesh.visible = true;
    rail = { axis: axis, bottom: base, radius: built.rod.radius };
  } else {
    rodMesh.visible = false;
  }
  seatStation(rodX, rodZ, rail);

  var look;
  /* Untouched camera eases back as the rocket climbs. The wheel stores the
     real distance, so a close zoom still reaches the rocket up high. */
  var extra = Math.min(40, Math.max(0, (view.altitude || 0) - 1.2) * 0.11);
  if (!split) {
    look = new THREE.Vector3(
      bodyGroup.position.x + built.centerY * Math.sin(view.theta || 0),
      bodyGroup.position.y + built.centerY * Math.cos(view.theta || 0),
      0
    );
  } else {
    var mx = (view.noseX + view.bodyX) / 2;
    look = new THREE.Vector3(mx, (view.noseZ + view.bodyZ) / 2 + groundAt(mx, 0), 0);
    extra += Math.hypot(view.noseX - view.bodyX, view.noseZ - view.bodyZ) * 0.7;
  }
  st.orbit.follow = extra;
  var dist = st.orbit.zoomed ? st.orbit.dist : st.orbit.dist + extra;
  placeCamera(st.orbit, look, dist);

  sun.position.copy(bodyGroup.position).addScaledVector(skyMat.uniforms.uSun.value, 36);
  sun.target.position.copy(look);
  sun.target.updateMatrixWorld();
  /* Tight box around the rocket. A wide one turns a 4096 map into big texels. */
  var span = Math.max(1.6, Math.min(12, dist * 0.14));
  sun.shadow.camera.left = -span;
  sun.shadow.camera.right = span;
  sun.shadow.camera.top = span;
  sun.shadow.camera.bottom = -span;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 90;
  sun.shadow.camera.updateProjectionMatrix();

  var samples = st.flight && st.flight.samples ? st.flight.samples : [];
  var pts = [];
  var stride = Math.max(1, Math.floor(samples.length / 480));
  for (var i = 0; i < samples.length; i += stride) {
    var s = samples[i];
    if (s.t > st.playTime + 1e-3) break;
    pts.push(s.x, s.z - built.contactY + groundAt(s.x, 0), 0);
  }
  if (pts.length >= 6) {
    trailGeo.setAttribute("position", new THREE.Float32BufferAttribute(pts, 3));
    trailGeo.computeBoundingSphere();
    trail.visible = true;
  } else {
    trail.visible = false;
  }
  sky.position.copy(camera.position);
  skyMat.uniforms.uTime.value = (view.time || 0);
}

function loop() {
  resize();
  var st = window.OgiveApp && window.OgiveApp.getState ? window.OgiveApp.getState() : null;
  if (st && st.rocket && st.rocket.analysis && st.view && st.orbit) {
    try { sync(st); } catch (err) { console.error(err); }
  }
  renderer.render(scene, camera);
  schedule(loop);
}

var creditEl = document.getElementById("site-credit");
if (creditEl) creditEl.textContent = "";

function terrainMaterial(edge) {
  var mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.94,
    metalness: 0,
    transparent: true,
    depthWrite: true
  });
  mat.onBeforeCompile = function (shader) {
    shader.uniforms.uEdge = { value: edge };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vSlope;\nvarying vec3 vObj;")
      .replace("#include <beginnormal_vertex>", "#include <beginnormal_vertex>\nvSlope = normalize(objectNormal).y;\nvObj = position;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", [
        "#include <common>",
        "varying float vSlope;",
        "varying vec3 vObj;",
        "uniform float uEdge;",
        "float tHash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }",
        "float tNoise(vec2 p) {",
        "  vec2 i = floor(p); vec2 f = fract(p);",
        "  f = f * f * (3.0 - 2.0 * f);",
        "  float a = tHash(i); float b = tHash(i + vec2(1.0, 0.0));",
        "  float c = tHash(i + vec2(0.0, 1.0)); float d = tHash(i + vec2(1.0, 1.0));",
        "  return mix(mix(a, b, f.x), mix(c, d, f.x), f.y);",
        "}"
      ].join("\n"))
      .replace("#include <color_fragment>", [
        "#include <color_fragment>",
        "float slope = clamp(vSlope, 0.0, 1.0);",
        "float rock = smoothstep(0.92, 0.58, slope);",
        "float high = smoothstep(4.0, 26.0, vObj.y);",
        "vec2 xz = vObj.xz;",
        "float nL = tNoise(xz * 0.018);",
        "float n = tNoise(xz * 0.22);",
        "float n2 = tNoise(xz * 1.1);",
        "vec3 grass = mix(vec3(0.22, 0.36, 0.13), vec3(0.48, 0.54, 0.22), n * 0.7 + nL * 0.3);",
        "vec3 dirt = vec3(0.46, 0.35, 0.20);",
        "vec3 stone = mix(vec3(0.40, 0.35, 0.30), vec3(0.62, 0.56, 0.48), n2);",
        "vec3 col = mix(grass, dirt, smoothstep(0.97, 0.72, slope) * 0.5);",
        "col = mix(col, stone, clamp(rock * 0.92 + high * 0.7, 0.0, 1.0));",
        "col *= 0.9 + 0.12 * n2;",
        "diffuseColor.rgb *= col;",
        "float rim = length(vObj.xz);",
        "float edgeMix = smoothstep(uEdge, uEdge * 0.55, rim);",
        "diffuseColor.rgb = mix(vec3(0.765, 0.831, 0.894), diffuseColor.rgb, clamp(edgeMix * 1.35, 0.0, 1.0));",
        "diffuseColor.a *= edgeMix;"
      ].join("\n"));
  };
  return mat;
}

/* The bin is already in meters, with a flat shelf at its own origin.
   Move the bbox center to the world origin, stretch the ground, and
   soften the slopes. Normals use the inverse scale so lighting matches. */
function fitTerrain(pos, nor, nv, xzS, yS) {
  var i, x, y, z, dx, dz, d;
  var minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
  for (i = 0; i < nv; i++) {
    x = pos[i * 3];
    z = pos[i * 3 + 2];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  var cx = (minX + maxX) * 0.5;
  var cz = (minZ + maxZ) * 0.5;
  var yFoot = 0;
  var bestD = 1e9;
  for (i = 0; i < nv; i++) {
    dx = pos[i * 3] - cx;
    dz = pos[i * 3 + 2] - cz;
    d = dx * dx + dz * dz;
    if (d < bestD) { bestD = d; yFoot = pos[i * 3 + 1]; }
  }
  var nx, ny, nz, len;
  for (i = 0; i < nv; i++) {
    x = (pos[i * 3] - cx) * xzS;
    y = (pos[i * 3 + 1] - yFoot) * yS;
    z = (pos[i * 3 + 2] - cz) * xzS;
    pos[i * 3] = x;
    pos[i * 3 + 1] = y;
    pos[i * 3 + 2] = z;
    nx = nor[i * 3] / xzS;
    ny = nor[i * 3 + 1] / yS;
    nz = nor[i * 3 + 2] / xzS;
    len = Math.hypot(nx, ny, nz) || 1;
    nor[i * 3] = nx / len;
    nor[i * 3 + 1] = ny / len;
    nor[i * 3 + 2] = nz / len;
  }
}

function triHeight(f, tri, x, z) {
  var pos = f.pos;
  var ind = f.ind;
  var ia = ind[tri] * 3;
  var ib = ind[tri + 1] * 3;
  var ic = ind[tri + 2] * 3;
  var ax = pos[ia], ay = pos[ia + 1], az = pos[ia + 2];
  var bx = pos[ib], by = pos[ib + 1], bz = pos[ib + 2];
  var cx = pos[ic], cy = pos[ic + 1], cz = pos[ic + 2];
  var denom = (bz - cz) * (ax - cx) + (cx - bx) * (az - cz);
  if (denom > -1e-8 && denom < 1e-8) return null;
  var w0 = ((bz - cz) * (x - cx) + (cx - bx) * (z - cz)) / denom;
  var w1 = ((cz - az) * (x - cx) + (ax - cx) * (z - cz)) / denom;
  var w2 = 1 - w0 - w1;
  if (w0 < -1e-3 || w1 < -1e-3 || w2 < -1e-3) return null;
  return w0 * ay + w1 * by + w2 * cy;
}

function hermite(t) {
  if (t <= 0) return 0;
  if (t >= 1) return 1;
  return t * t * (3 - 2 * t);
}

/* One height per 8 m, so a copied edge can meet the copy beside it. */
function heightGrid(src, minX, maxX, minZ, maxZ) {
  var cell = 8;
  var nx = Math.max(2, Math.ceil((maxX - minX) / cell) + 1);
  var nz = Math.max(2, Math.ceil((maxZ - minZ) / cell) + 1);
  var sum = new Float32Array(nx * nz);
  var cnt = new Uint16Array(nx * nz);
  var n = src.length / 3;
  var i, ix, iz, k;
  for (i = 0; i < n; i++) {
    ix = Math.round((src[i * 3] - minX) / cell);
    iz = Math.round((src[i * 3 + 2] - minZ) / cell);
    if (ix < 0) ix = 0;
    if (iz < 0) iz = 0;
    if (ix >= nx) ix = nx - 1;
    if (iz >= nz) iz = nz - 1;
    k = iz * nx + ix;
    sum[k] += src[i * 3 + 1];
    cnt[k]++;
  }
  var grid = new Float32Array(nx * nz);
  var fill = new Uint8Array(nx * nz);
  for (k = 0; k < grid.length; k++) {
    if (!cnt[k]) continue;
    grid[k] = sum[k] / cnt[k];
    fill[k] = 1;
  }
  var pass, s, c, changed;
  for (pass = 0; pass < 16; pass++) {
    changed = 0;
    for (iz = 0; iz < nz; iz++) {
      for (ix = 0; ix < nx; ix++) {
        k = iz * nx + ix;
        if (fill[k]) continue;
        s = 0;
        c = 0;
        if (ix > 0 && fill[k - 1]) { s += grid[k - 1]; c++; }
        if (ix + 1 < nx && fill[k + 1]) { s += grid[k + 1]; c++; }
        if (iz > 0 && fill[k - nx]) { s += grid[k - nx]; c++; }
        if (iz + 1 < nz && fill[k + nx]) { s += grid[k + nx]; c++; }
        if (!c) continue;
        grid[k] = s / c;
        fill[k] = 1;
        changed++;
      }
    }
    if (!changed) break;
  }
  return function (x, z) {
    var fx = (x - minX) / cell;
    var fz = (z - minZ) / cell;
    if (fx < 0) fx = 0;
    if (fz < 0) fz = 0;
    if (fx > nx - 1.001) fx = nx - 1.001;
    if (fz > nz - 1.001) fz = nz - 1.001;
    var x0 = Math.floor(fx);
    var z0 = Math.floor(fz);
    var tx = fx - x0;
    var tz = fz - z0;
    var i00 = z0 * nx + x0;
    var y00 = grid[i00];
    var y10 = grid[i00 + 1];
    var y01 = grid[i00 + nx];
    var y11 = grid[i00 + nx + 1];
    return (y00 * (1 - tx) + y10 * tx) * (1 - tz) + (y01 * (1 - tx) + y11 * tx) * tz;
  };
}

function recomputeNormals(pos, nor, ind) {
  nor.fill(0);
  var i, a, b, c, ax, ay, az, bx, by, bz, nx, ny, nz, len;
  for (i = 0; i < ind.length; i += 3) {
    a = ind[i] * 3;
    b = ind[i + 1] * 3;
    c = ind[i + 2] * 3;
    ax = pos[b] - pos[a];
    ay = pos[b + 1] - pos[a + 1];
    az = pos[b + 2] - pos[a + 2];
    bx = pos[c] - pos[a];
    by = pos[c + 1] - pos[a + 1];
    bz = pos[c + 2] - pos[a + 2];
    nx = ay * bz - az * by;
    ny = az * bx - ax * bz;
    nz = ax * by - ay * bx;
    nor[a] += nx;
    nor[a + 1] += ny;
    nor[a + 2] += nz;
    nor[b] += nx;
    nor[b + 1] += ny;
    nor[b + 2] += nz;
    nor[c] += nx;
    nor[c + 1] += ny;
    nor[c + 2] += nz;
  }
  for (i = 0; i < nor.length; i += 3) {
    len = Math.hypot(nor[i], nor[i + 1], nor[i + 2]);
    if (len < 1e-8) {
      nor[i + 1] = 1;
      continue;
    }
    nor[i] /= len;
    nor[i + 1] /= len;
    nor[i + 2] /= len;
  }
}

/* Lay copies on a grid, then keep the inscribed circle. The center copy
   stays on the origin, so the pad does not move. Shared edges blend so
   the nine copies meet instead of standing as cliffs. */
function repeatTerrain(pos, nor, ind, copies) {
  var n = copies || 1;
  if (n < 2) return { pos: pos, nor: nor, ind: ind, radius: 0 };
  var nv = pos.length / 3;
  var ni = ind.length;
  var minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9;
  var i, x, z;
  for (i = 0; i < nv; i++) {
    x = pos[i * 3];
    z = pos[i * 3 + 2];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
  }
  var width = maxX - minX;
  var depth = maxZ - minZ;
  var radius = (n * Math.min(width, depth)) * 0.5;
  var limit = radius * radius;
  var span = (n - 1) * 0.5;
  var margin = Math.min(width, depth) * 0.24;
  var sample = heightGrid(pos, minX, maxX, minZ, maxZ);
  var corner = 0.25 * (
    sample(maxX, maxZ) + sample(minX, maxZ) + sample(maxX, minZ) + sample(minX, minZ)
  );
  var outPos = new Float32Array(nv * n * n * 3);
  var outNor = new Float32Array(nv * n * n * 3);
  var outInd = new Uint32Array(ni * n * n);
  var written = 0;
  var g, h, gx, gz, ox, oz, base, vi, ax, az, bx, bz, cx, cz;
  var lx, lz, y0, wx, wz, dL, dR, dB, dT, px, pz;
  var tile = 0;
  for (h = 0; h < n; h++) {
    for (g = 0; g < n; g++) {
      gx = g - span;
      gz = h - span;
      ox = gx * width;
      oz = gz * depth;
      base = tile * nv;
      tile += 1;
      for (i = 0; i < nv; i++) {
        vi = (base + i) * 3;
        lx = pos[i * 3];
        lz = pos[i * 3 + 2];
        y0 = pos[i * 3 + 1];
        wx = 0;
        wz = 0;
        dL = lx - minX;
        dR = maxX - lx;
        if (gx > -span && dL < margin) wx = hermite(1 - dL / margin);
        if (gx < span && dR < margin) wx = Math.max(wx, hermite(1 - dR / margin));
        dB = lz - minZ;
        dT = maxZ - lz;
        if (gz > -span && dB < margin) wz = hermite(1 - dB / margin);
        if (gz < span && dT < margin) wz = Math.max(wz, hermite(1 - dT / margin));
        if (wx > 0 || wz > 0) {
          /* Both copies share one edge height, so the join is a slope. */
          px = 0.5 * (sample(maxX, lz) + sample(minX, lz));
          pz = 0.5 * (sample(lx, maxZ) + sample(lx, minZ));
          y0 = (1 - wx) * (1 - wz) * y0 + wx * (1 - wz) * px + (1 - wx) * wz * pz + wx * wz * corner;
        }
        outPos[vi] = lx + ox;
        outPos[vi + 1] = y0;
        outPos[vi + 2] = lz + oz;
      }
      for (i = 0; i < ni; i += 3) {
        ax = outPos[(base + ind[i]) * 3];
        az = outPos[(base + ind[i]) * 3 + 2];
        bx = outPos[(base + ind[i + 1]) * 3];
        bz = outPos[(base + ind[i + 1]) * 3 + 2];
        cx = outPos[(base + ind[i + 2]) * 3];
        cz = outPos[(base + ind[i + 2]) * 3 + 2];
        if (ax * ax + az * az > limit && bx * bx + bz * bz > limit && cx * cx + cz * cz > limit) continue;
        outInd[written++] = base + ind[i];
        outInd[written++] = base + ind[i + 1];
        outInd[written++] = base + ind[i + 2];
      }
    }
  }
  var kept = outInd.subarray(0, written);
  recomputeNormals(outPos, outNor, kept);
  return {
    pos: outPos,
    nor: outNor,
    ind: kept,
    radius: radius
  };
}

/* Grid of triangle ids. groundAt asks the triangles under that (x, z)
   instead of a coarse sample, so a peak is not averaged away. */
function buildHeightfield(pos, ind) {
  var n = pos.length / 3;
  var minX = 1e9, maxX = -1e9, minZ = 1e9, maxZ = -1e9, minY = 1e9, maxY = -1e9;
  var i, x, y, z;
  for (i = 0; i < n; i++) {
    x = pos[i * 3];
    y = pos[i * 3 + 1];
    z = pos[i * 3 + 2];
    if (x < minX) minX = x;
    if (x > maxX) maxX = x;
    if (z < minZ) minZ = z;
    if (z > maxZ) maxZ = z;
    if (y < minY) minY = y;
    if (y > maxY) maxY = y;
  }
  var cell = 8;
  var nx = Math.max(2, Math.ceil((maxX - minX) / cell) + 1);
  var nz = Math.max(2, Math.ceil((maxZ - minZ) / cell) + 1);
  var ncell = nx * nz;
  var counts = new Uint32Array(ncell);
  function cover(tri, passList) {
    var ia = ind[tri] * 3;
    var ib = ind[tri + 1] * 3;
    var ic = ind[tri + 2] * 3;
    var ax = pos[ia], az = pos[ia + 2];
    var bx = pos[ib], bz = pos[ib + 2];
    var cx = pos[ic], cz = pos[ic + 2];
    var minTX = ax < bx ? (ax < cx ? ax : cx) : (bx < cx ? bx : cx);
    var maxTX = ax > bx ? (ax > cx ? ax : cx) : (bx > cx ? bx : cx);
    var minTZ = az < bz ? (az < cz ? az : cz) : (bz < cz ? bz : cz);
    var maxTZ = az > bz ? (az > cz ? az : cz) : (bz > cz ? bz : cz);
    var ix0 = Math.floor((minTX - minX) / cell);
    var ix1 = Math.floor((maxTX - minX) / cell);
    var iz0 = Math.floor((minTZ - minZ) / cell);
    var iz1 = Math.floor((maxTZ - minZ) / cell);
    if (ix0 < 0) ix0 = 0;
    if (iz0 < 0) iz0 = 0;
    if (ix1 >= nx) ix1 = nx - 1;
    if (iz1 >= nz) iz1 = nz - 1;
    if (ix1 - ix0 > 12 || iz1 - iz0 > 12) {
      ix0 = ix1 = Math.max(0, Math.min(nx - 1, Math.floor(((ax + bx + cx) / 3 - minX) / cell)));
      iz0 = iz1 = Math.max(0, Math.min(nz - 1, Math.floor(((az + bz + cz) / 3 - minZ) / cell)));
    }
    var ix, iz, k;
    for (iz = iz0; iz <= iz1; iz++) {
      for (ix = ix0; ix <= ix1; ix++) {
        k = iz * nx + ix;
        if (passList) passList[cursor[k]++] = tri;
        else counts[k]++;
      }
    }
  }
  var tri;
  for (tri = 0; tri < ind.length; tri += 3) cover(tri, null);
  var start = new Uint32Array(ncell + 1);
  var k;
  for (k = 0; k < ncell; k++) start[k + 1] = start[k] + counts[k];
  var list = new Uint32Array(start[ncell]);
  var cursor = new Uint32Array(start);
  for (tri = 0; tri < ind.length; tri += 3) cover(tri, list);
  return {
    minX: minX, maxX: maxX, minZ: minZ, maxZ: maxZ,
    minY: minY, maxY: maxY,
    cell: cell, nx: nx, nz: nz,
    pos: pos, ind: ind, list: list, start: start,
    half: Math.min(maxX - minX, maxZ - minZ) * 0.5
  };
}

function loadSite() {
  fetch("examples/site/site.json", { cache: "no-store" }).then(function (res) {
    if (!res.ok) throw new Error("no site");
    return res.json();
  }).then(function (site) {
    return fetch(site.file, { cache: "no-store" }).then(function (res) {
      if (!res.ok) throw new Error("no mesh");
      return res.arrayBuffer();
    }).then(function (buf) {
      var head = new DataView(buf);
      if (head.getUint32(0, true) !== 0x5254474f) throw new Error("bad terrain");
      var nv = head.getUint32(8, true);
      var ni = head.getUint32(12, true);
      var pos = new Float32Array(buf, 16, nv * 3);
      var nor = new Float32Array(buf, 16 + nv * 12, nv * 3);
      var ind = new Uint32Array(buf, 16 + nv * 24, ni);
      var xzS = site.xzScale || 6;
      var yS = site.yScale || 2;
      fitTerrain(pos, nor, nv, xzS, yS);
      var tiled = repeatTerrain(pos, nor, ind, site.repeat || 1);
      pos = tiled.pos;
      nor = tiled.nor;
      ind = tiled.ind;
      terrainField = buildHeightfield(pos, ind);
      if (tiled.radius) terrainField.radius = tiled.radius;
      var edge = terrainField.radius || Math.max(80, terrainField.half * 0.92);
      scene.fog.near = Math.max(2200, terrainField.half * 0.9);
      scene.fog.far = Math.max(18000, terrainField.half * 7.5);
      var geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      geo.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
      geo.setIndex(new THREE.BufferAttribute(ind, 1));
      geo.computeBoundingSphere();
      var mesh = new THREE.Mesh(geo, terrainMaterial(edge));
      mesh.position.y = 0;
      mesh.receiveShadow = true;
      /* The mountain's own shadow was a blocky pattern. The rocket and the
         station still cast onto the ground. */
      mesh.castShadow = false;
      scene.add(mesh);
      ground.visible = false;
      shadowPlane.visible = false;
      window.OgiveTerrain = {
        y0: groundAt(0, 0),
        half: terrainField.half,
        minY: terrainField.minY,
        maxY: terrainField.maxY,
        edge: edge,
        radius: terrainField.radius || 0
      };
      window.OgiveSiteState = "ready";
      window.OgiveSiteName = site.name || "";
      if (window.OgiveApp && window.OgiveApp.frameSite) window.OgiveApp.frameSite();
      if (creditEl) {
        creditEl.textContent = site.credit ? (site.name + " · " + site.credit) : (site.name || "");
      }
    });
  }).catch(function (err) {
    console.error(err);
    window.OgiveSiteState = "fallback";
  });
}
loadSite();

window.OgiveViewPending = false;
window.OgiveView = {
  frameOk: frameError === "",
  pick: function (clientX, clientY) {
    var rect = canvas.getBoundingClientRect();
    var ndc = new THREE.Vector2(
      ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
      -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1
    );
    raycaster.setFromCamera(ndc, camera);
    var hits = raycaster.intersectObjects(noseAir.children.concat(bodyAir.children), false);
    if (!hits.length) return null;
    return hits[0].object.userData.id || null;
  },
  sample: function () {
    var flameLen = 0;
    var flameW = 0;
    var fi;
    for (fi = 0; fi < flameSlots.length; fi++) {
      if (!flameSlots[fi].visible) continue;
      flameLen = flameSlots[fi].scale.y;
      flameW = flameSlots[fi].scale.x * 0.5;
      break;
    }
    return {
      camX: camera.position.x,
      camY: camera.position.y,
      camZ: camera.position.z,
      ground: groundAt(camera.position.x, camera.position.z),
      pad: groundAt(0, 0),
      bodyY: bodyGroup.position.y,
      plateX: new THREE.Vector3(1, 0, 0).applyQuaternion(station.quaternion).x,
      plateUp: new THREE.Vector3(0, 1, 0).applyQuaternion(station.quaternion).y,
      rodUp: rodMesh.quaternion ? new THREE.Vector3(0, 1, 0).applyQuaternion(rodMesh.quaternion).y : 1,
      footGap: stationFootGap(),
      headY: stationHub.position.y + STATION_HUB_H * 0.5,
      flameLen: flameLen,
      flameW: flameW
    };
  }
};

loop();
}

function schedule(fn) {
  var done = false;
  function run() {
    if (done) return;
    done = true;
    fn();
  }
  requestAnimationFrame(run);
  setTimeout(run, 80);
}

function glReady() {
  var probe = document.createElement("canvas");
  probe.width = 8;
  probe.height = 8;
  var test = probe.getContext("webgl2") || probe.getContext("webgl");
  if (!test) return false;
  var lose = test.getExtension("WEBGL_lose_context");
  if (lose) lose.loseContext();
  return true;
}

var glTries = 0;
function bootView() {
  window.OgiveGLTries = glTries;
  glTries += 1;
  window.OgiveGLTries = glTries;
  try {
    beginView();
  } catch (err) {
    console.error(err);
    if (glTries > 12) {
      window.OgiveViewPending = false;
      window.OgiveViewFailed = true;
      return;
    }
    setTimeout(bootView, 250);
  }
}
setTimeout(bootView, 250);
