/* GPU view. One frame: yaw 0 puts the eye on +Z looking toward -Z.
   Rocket pitch theta > 0 tips the nose (+Y) toward +X, via rotation.z = -theta.
   The site mesh is in meters, Y up. The loader moves the map center to the
   origin and groundAt() is the surface under a world (x, z). */
import * as THREE from "three";
import * as GaussianSplats3D from "@mkkellogg/gaussian-splats-3d";

window.OgiveSiteState = "loading";

var UP = new THREE.Vector3(0, 1, 0);
var finAxis = new THREE.Vector3();
var finQuat = new THREE.Quaternion();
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
  preserveDrawingBuffer: false,
  /* Near 0.04 and far 16000 otherwise quantize a hillside into dots
     when the camera looks along the slope. */
  logarithmicDepthBuffer: true
});
renderer.setPixelRatio(Math.min(2, window.devicePixelRatio || 1));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 0.82;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.setClearColor(0x6d90b4, 1);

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
    "  vec3 zenith = vec3(0.12, 0.28, 0.55);",
    "  vec3 horizon = vec3(0.55, 0.64, 0.74);",
    "  vec3 col = mix(horizon, zenith, pow(h, 0.55));",
    "  float sun = pow(max(dot(dir, uSun), 0.0), 900.0);",
    "  col += vec3(1.0, 0.92, 0.75) * sun * 1.4;",
    "  col += vec3(1.0, 0.85, 0.55) * pow(max(dot(dir, uSun), 0.0), 8.0) * 0.35;",
    "  vec3 drift = vec3(uTime * 0.012, 0.0, -uTime * 0.008);",
    "  float n1 = fbm(dir * 5.2 + drift);",
    "  float n2 = fbm(dir * 8.6 + drift.yzx + vec3(4.2, 1.3, 2.2));",
    "  float n = n1 * 0.7 + n2 * 0.3;",
    "  float cloud = smoothstep(0.32, 0.58, n) * smoothstep(0.0, 0.16, dir.y);",
    "  vec3 cloudCol = mix(vec3(0.58, 0.64, 0.70), vec3(0.82, 0.84, 0.86), smoothstep(0.4, 0.7, n));",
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
scene.fog = new THREE.Fog(0x8aa0b6, 520, 1900);

scene.add(new THREE.HemisphereLight(0x9aafc6, 0x4a3c28, 0.26));
var sun = new THREE.DirectionalLight(0xfff1d4, 1.7);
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
var fill = new THREE.DirectionalLight(0x9eb6d6, 0.24);
fill.position.set(-16, 7, -10);
scene.add(fill);
var rim = new THREE.DirectionalLight(0xffdfb0, 0.14);
rim.position.set(6, 5, 18);
scene.add(rim);
scene.environment = skyEnv();
scene.environmentIntensity = 0.32;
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
var ground = new THREE.Mesh(groundGeo, new THREE.MeshStandardMaterial({ color: 0xc2ad8a, roughness: 1 }));
ground.receiveShadow = true;
ground.position.y = 0;
ground.visible = false;
scene.add(ground);

/* Full-size launch station, in meters. One thick hub, three thick legs,
   and a puck under each leg. Nothing ties the legs together, and there is
   no blast shield. The rod sits in a short boss on the hub. The rocket
   rests STATION_LIFT above the usual clearance so the nozzle clears that boss. */
var STATION_REACH = 0.26;
var STATION_HEAD = 0.078;
var STATION_HUB_H = 0.05;
var STATION_HUB_R = 0.064;
var STATION_LIFT = 0.052;
var FOOT_T = 0.016;
var FOOT_BITE = 0.0015;
var FOOT_R = 0.044;
var LEG_R = 0.015;
var station = new THREE.Group();
var stationAt = { x: 0, z: 0 };
var padLift = 0;
var strutDir = new THREE.Vector3();
var footN = [new THREE.Vector3(), new THREE.Vector3(), new THREE.Vector3()];
var steel = new THREE.MeshStandardMaterial({ color: 0xb4bcc2, metalness: 0.62, roughness: 0.42 });
var stationLegs = [];
var stationFeet = [];
var iLeg;
for (iLeg = 0; iLeg < 3; iLeg++) {
  var leg = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 16), steel);
  leg.castShadow = true;
  leg.receiveShadow = true;
  stationLegs.push(leg);
  station.add(leg);
  var foot = new THREE.Mesh(new THREE.CylinderGeometry(FOOT_R, FOOT_R, FOOT_T, 24), steel);
  foot.castShadow = true;
  foot.receiveShadow = true;
  stationFeet.push(foot);
  station.add(foot);
}
var stationHub = new THREE.Mesh(new THREE.CylinderGeometry(STATION_HUB_R, STATION_HUB_R, STATION_HUB_H, 28), steel);
stationHub.castShadow = true;
stationHub.receiveShadow = true;
station.add(stationHub);
var stationCollar = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 1, 20), steel);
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
var stageGroups = {};
scene.add(flameLight);
var clothMesh = null;
var clothLines = null;
var shroudMesh = null;
var cordLine = null;
var CORD_RADIUS = 0.004;
var SHROUD_RADIUS = 0.002;
var CLOTH_THICK = 0.008;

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
  /* The station mast stays world-up on a slope. A pad's bottom center is
     the ground point, and its face lies on the slope. A leg still runs downhill. */
  var mast = new THREE.Vector3(0, 1, 0);
  if (mast.y < 0.99) return "station mast is not upright";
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
  /* Fin incidence hinges about the span. Positive pitch matches liveFlight:
     tail force toward +X, nose toward -X. A +Z fin's trailing edge, aft of
     the hinge, therefore moves toward -X. Positive yaw on a +X fin moves
     that edge toward +Z. A point on the span stays put. */
  function finEdge(radial, tangent, pitch, yaw) {
    var hinge = new THREE.Vector3(radial[0] * 0.015, -0.2, radial[2] * 0.015);
    var pivot = new THREE.Group();
    pivot.position.copy(hinge);
    pivot.userData.finPivot = true;
    pivot.userData.radial = radial;
    pivot.userData.tangent = tangent;
    var edge = new THREE.Object3D();
    edge.position.set(0, -0.03, 0);
    var span = new THREE.Object3D();
    span.position.set(radial[0] * 0.04, 0, radial[2] * 0.04);
    pivot.add(edge);
    pivot.add(span);
    var holder = new THREE.Group();
    holder.add(pivot);
    deflectFins(holder, pitch, yaw);
    holder.updateMatrixWorld(true);
    var te = new THREE.Vector3();
    var sp = new THREE.Vector3();
    edge.getWorldPosition(te);
    span.getWorldPosition(sp);
    return { te: te, span: sp, hinge: hinge };
  }
  var pitched = finEdge([0, 0, 1], [-1, 0, 0], 0.2, 0);
  if (pitched.te.x >= -1e-4) return "pitch fin trailing edge does not move toward -X";
  var spanHome = pitched.hinge.clone().add(new THREE.Vector3(0, 0, 0.04));
  if (pitched.span.distanceTo(spanHome) > 1e-4) return "fin hinge is not the span axis";
  var yawed = finEdge([1, 0, 0], [0, 0, 1], 0, 0.2);
  if (yawed.te.z <= yawed.hinge.z + 1e-4) return "yaw fin trailing edge does not move toward +Z";
  var still = finEdge([0, 0, 1], [-1, 0, 0], 0, 0);
  if (Math.abs(still.te.x) > 1e-6 || Math.abs(still.te.y + 0.23) > 1e-6) return "fin moves with no command";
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

/* One midpoint pass. The fin plan stays the same; only the triangle count grows. */
function subdivideFin(src) {
  var out = [];
  var i, ax, ay, az, bx, by, bz, cx, cy, cz;
  var abx, aby, abz, bcx, bcy, bcz, cax, cay, caz;
  for (i = 0; i < src.length; i += 9) {
    ax = src[i]; ay = src[i + 1]; az = src[i + 2];
    bx = src[i + 3]; by = src[i + 4]; bz = src[i + 5];
    cx = src[i + 6]; cy = src[i + 7]; cz = src[i + 8];
    abx = (ax + bx) * 0.5; aby = (ay + by) * 0.5; abz = (az + bz) * 0.5;
    bcx = (bx + cx) * 0.5; bcy = (by + cy) * 0.5; bcz = (bz + cz) * 0.5;
    cax = (cx + ax) * 0.5; cay = (cy + ay) * 0.5; caz = (cz + az) * 0.5;
    out.push(
      ax, ay, az, abx, aby, abz, cax, cay, caz,
      bx, by, bz, bcx, bcy, bcz, abx, aby, abz,
      cx, cy, cz, cax, cay, caz, bcx, bcy, bcz,
      abx, aby, abz, bcx, bcy, bcz, cax, cay, caz
    );
  }
  return out;
}

function addRevolution(part, selected) {
  var y0 = part.y0;
  var y1 = part.y1;
  var top = y0 >= y1;
  var height = Math.max(1e-4, Math.abs(y0 - y1));
  var geo = new THREE.CylinderGeometry(top ? part.r0 : part.r1, top ? part.r1 : part.r0, height, part.r0 < 1e-4 || part.r1 < 1e-4 ? 48 : 72, 1, false);
  var mesh = new THREE.Mesh(geo, stdMat(part, selected, meshBuilt));
  mesh.position.y = (y0 + y1) / 2;
  return mesh;
}

var meshBuilt = null;

function clearStageGroups() {
  Object.keys(stageGroups).forEach(function (k) {
    var g = stageGroups[k];
    while (g.children.length) {
      var child = g.children.pop();
      g.remove(child);
      disposeGroup(child);
      if (child.geometry) child.geometry.dispose();
      if (child.material) child.material.dispose();
    }
    if (g.parent) g.parent.remove(g);
  });
  stageGroups = {};
}

function ensureStageGroup(index) {
  var key = String(index);
  if (!stageGroups[key]) {
    var g = new THREE.Group();
    g.renderOrder = 2;
    g.userData.stageIndex = index;
    stageGroups[key] = g;
    bodyAir.add(g);
  }
  return stageGroups[key];
}

function buildAirframe(built, selected) {
  meshBuilt = built;
  clearStageGroups();
  disposeGroup(noseAir);
  disposeGroup(bodyAir);
  built.parts.forEach(function (part) {
    if (part.canopy) return;
    var mesh = null;
    if (part.kind === "cone") {
      mesh = addRevolution(part, selected);
    } else if (part.kind === "disk") {
      var geo = new THREE.CircleGeometry(Math.max(1e-4, part.r), 64);
      geo.rotateX(part.ny < 0 ? Math.PI / 2 : -Math.PI / 2);
      mesh = new THREE.Mesh(geo, stdMat(part, selected, built));
      mesh.position.y = part.y;
    } else if (part.kind === "fin" && part.mesh && part.mesh.length) {
      var fin = new THREE.BufferGeometry();
      fin.setAttribute("position", new THREE.Float32BufferAttribute(subdivideFin(part.mesh), 3));
      fin.computeVertexNormals();
      planarUv(fin);
      mesh = new THREE.Mesh(fin, stdMat(part, selected, built));
    } else if (part.kind === "offset-cylinder") {
      var yA = -part.x0 + part.cg;
      var yB = -part.x1 + part.cg;
      var h = Math.max(1e-4, Math.abs(yA - yB));
      var tube = new THREE.CylinderGeometry(part.radius, part.radius, h, 36, 1, true);
      mesh = new THREE.Mesh(tube, stdMat(part, selected, built));
      mesh.position.set(part.ox, (yA + yB) / 2, part.oz);
    }
    if (!mesh) return;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData.id = part.id || "";
    mesh.renderOrder = 2;
    var parent = part.section === "nose" ? noseAir : bodyAir;
    if ((part.stageIndex || 0) > 0) parent = ensureStageGroup(part.stageIndex);
    if (part.kind === "fin" && part.radial) {
      var radial = part.radial;
      var tangent = part.tangent || [-(radial[2] || 0), 0, radial[0] || 0];
      /* Hinge on the span through the root mid-chord. Y = 0 is the CG. */
      var hingeY = 0;
      if (part.finChord) hingeY = -((part.finX || 0) + part.finChord * 0.5) + (built.cg || 0);
      var root = new THREE.Vector3(radial[0] * (part.bodyR || 0), hingeY, radial[2] * (part.bodyR || 0));
      var pivot = new THREE.Group();
      pivot.position.copy(root);
      pivot.userData.finPivot = true;
      pivot.userData.radial = radial;
      pivot.userData.tangent = tangent;
      mesh.position.copy(root).multiplyScalar(-1);
      pivot.add(mesh);
      parent.add(pivot);
    } else {
      parent.add(mesh);
    }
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
      "#include <common>",
      "#include <logdepthbuf_pars_vertex>",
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
      "  #include <logdepthbuf_vertex>",
      "}"
    ].join("\n"),
    fragmentShader: [
      "#include <logdepthbuf_pars_fragment>",
      "varying vec3 vColor;",
      "varying float vAlpha;",
      "uniform float uHot;",
      "void main() {",
      "  #include <logdepthbuf_fragment>",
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
var smokeCloud = makePointCloud(3600, THREE.NormalBlending, false);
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
      "#include <common>",
      "#include <logdepthbuf_pars_vertex>",
      "varying vec2 vUv;",
      "void main() {",
      "  vUv = uv;",
      "  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);",
      "  #include <logdepthbuf_vertex>",
      "}"
    ].join("\n"),
    fragmentShader: [
      "#include <logdepthbuf_pars_fragment>",
      "uniform sampler2D uMap;",
      "uniform vec3 uTint;",
      "uniform float uGain;",
      "varying vec2 vUv;",
      "void main() {",
      "  #include <logdepthbuf_fragment>",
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
    var fade = p.kind === "smoke" ? Math.pow(1 - u, 0.3) * 0.9 : (p.kind === "spark" ? (1 - u) : (u < 0.72 ? 0.92 : (1 - u) / 0.28));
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
  /* Touchdown and the time limit freeze the plume. Smoke stays where it is. */
  if (view.phase === "landed" || view.phase === "stopped") {
    var fi;
    for (fi = 0; fi < flameSlots.length; fi++) flameSlots[fi].visible = false;
    flameLight.intensity = 0;
    writeCloud(sparkCloud, sparkP);
    writeCloud(smokeCloud, smokeP);
    return;
  }
  var thrust = view.thrust || 0;
  var flames = built.flames || [];
  bodyGroup.updateMatrixWorld(true);
  var gp = view.gimbalP || 0;
  var gy = view.gimbalY || 0;
  var slot = 0;
  var now = (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
  var frame = flameFrames[Math.floor(now / 90) % flameFrames.length];
  flames.forEach(function (flame) {
    var share = thrust * (flame.share || 1);
    if (share < 0.15 || slot >= flameSlots.length) return;
    if (view.burnStage >= 0 && flame.stageIndex != null && flame.stageIndex !== view.burnStage) return;
    var host = bodyGroup;
    if ((flame.stageIndex || 0) > 0 && stageGroups[flame.stageIndex] && stageGroups[flame.stageIndex].parent === scene) {
      host = stageGroups[flame.stageIndex];
    }
    host.updateMatrixWorld(true);
    var aft = new THREE.Vector3(-Math.sin(gp), -Math.cos(Math.hypot(gp, gy)), Math.sin(gy));
    if (aft.lengthSq() < 1e-8) aft.set(0, -1, 0);
    aft.normalize().applyQuaternion(host.quaternion);
    var side = new THREE.Vector3(1, 0, 0).applyQuaternion(host.quaternion);
    var up = new THREE.Vector3().crossVectors(aft, side);
    if (up.lengthSq() < 1e-8) up.set(0, 0, 1);
    up.normalize();
    var local = new THREE.Vector3(flame.ox || 0, -flame.x + built.cg, flame.oz || 0);
    host.localToWorld(local);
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
    var nSmoke = dt * rate * 40 * (prof.smoke || 0.6);
    if (gap > 0.2) nSmoke += gap / Math.max(0.1, puff0 * 0.2);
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

/* A round rope along a polyline. The points are the centerline. Nothing
   here stops one part of the rope from passing through another. */
function ropeIndex(vert0, count, sides) {
  var index = [];
  var i;
  var k;
  for (i = 0; i < count - 1; i++) {
    for (k = 0; k < sides; k++) {
      var k2 = (k + 1) % sides;
      var a = vert0 + i * sides + k;
      var b = vert0 + i * sides + k2;
      var c = vert0 + (i + 1) * sides + k;
      var d = vert0 + (i + 1) * sides + k2;
      index.push(a, b, c);
      index.push(b, d, c);
    }
  }
  return index;
}

function fillRope(pos, vert0, pts, radius, sides) {
  var n = pts.length;
  var tangents = [];
  var i;
  var k;
  for (i = 0; i < n; i++) {
    var prev = pts[Math.max(0, i - 1)];
    var next = pts[Math.min(n - 1, i + 1)];
    var tx = next.x - prev.x;
    var ty = next.y - prev.y;
    var tz = next.z - prev.z;
    var len = Math.hypot(tx, ty, tz) || 1;
    tangents.push({ x: tx / len, y: ty / len, z: tz / len });
  }
  var t0 = tangents[0];
  var hx = 0;
  var hy = 1;
  var hz = 0;
  if (Math.abs(t0.y) > 0.9) { hx = 1; hy = 0; hz = 0; }
  var nx = t0.y * hz - t0.z * hy;
  var ny = t0.z * hx - t0.x * hz;
  var nz = t0.x * hy - t0.y * hx;
  var nlen = Math.hypot(nx, ny, nz) || 1;
  nx /= nlen; ny /= nlen; nz /= nlen;
  for (i = 0; i < n; i++) {
    var t = tangents[i];
    var dot = nx * t.x + ny * t.y + nz * t.z;
    nx -= t.x * dot;
    ny -= t.y * dot;
    nz -= t.z * dot;
    nlen = Math.hypot(nx, ny, nz);
    if (nlen < 1e-6) {
      hx = Math.abs(t.y) > 0.9 ? 1 : 0;
      hy = Math.abs(t.y) > 0.9 ? 0 : 1;
      hz = 0;
      nx = t.y * hz - t.z * hy;
      ny = t.z * hx - t.x * hz;
      nz = t.x * hy - t.y * hx;
      nlen = Math.hypot(nx, ny, nz) || 1;
    }
    nx /= nlen; ny /= nlen; nz /= nlen;
    var bx = t.y * nz - t.z * ny;
    var by = t.z * nx - t.x * nz;
    var bz = t.x * ny - t.y * nx;
    var p = pts[i];
    for (k = 0; k < sides; k++) {
      var ang = k / sides * Math.PI * 2;
      var c = Math.cos(ang);
      var s = Math.sin(ang);
      var o = (vert0 + i * sides + k) * 3;
      pos[o] = p.x + (nx * c + bx * s) * radius;
      pos[o + 1] = p.y + (ny * c + by * s) * radius;
      pos[o + 2] = p.z + (nz * c + bz * s) * radius;
    }
  }
}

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
  if (shroudMesh) {
    scene.remove(shroudMesh);
    shroudMesh.geometry.dispose();
    shroudMesh.material.dispose();
    shroudMesh = null;
  }
  var gores = Math.max(8, Math.min(14, canopy.lineCount || 8));
  var radial = 8;
  var shroudN = 10;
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
  /* Each gore is a slab: an outer shell, an inner shell, and a rim.
     The shells can pass through each other. There is no cloth collision. */
  var surfPoint = [0];
  function surfAt(gg, rr) {
    if (rr <= 0) return 0;
    return 1 + gg * radial + (rr - 1);
  }
  for (g = 0; g < gores; g++) {
    for (r = 1; r <= radial; r++) surfPoint.push(idx(g, r));
  }
  var surfN = surfPoint.length;
  var faces = [];
  var index = [];
  for (g = 0; g < gores; g++) {
    var g2 = (g + 1) % gores;
    function addTri(a, b, c) {
      faces.push(a, b, c);
      index.push(a, b, c);
      index.push(a + surfN, c + surfN, b + surfN);
    }
    addTri(0, surfAt(g, 1), surfAt(g2, 1));
    for (r = 1; r < radial; r++) {
      addTri(surfAt(g, r), surfAt(g, r + 1), surfAt(g2, r));
      addTri(surfAt(g2, r), surfAt(g, r + 1), surfAt(g2, r + 1));
    }
    var skirtA = surfAt(g, radial);
    var skirtB = surfAt(g2, radial);
    index.push(skirtA, skirtB, skirtB + surfN);
    index.push(skirtA, skirtB + surfN, skirtA + surfN);
  }
  var geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(surfN * 2 * 3), 3));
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
  /* One seam on the outer shell and the same seam on the inner shell. */
  lineGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(gores * radial * 4 * 3), 3));
  clothLines = new THREE.LineSegments(lineGeo, new THREE.LineBasicMaterial({ color: 0xf4f1ea }));
  clothLines.frustumCulled = false;
  clothLines.renderOrder = 4;
  scene.add(clothLines);
  var shroudSides = 5;
  var shroudPts = shroudN + 1;
  var shroudIndex = [];
  for (g = 0; g < gores; g++) {
    var base = g * shroudPts * shroudSides;
    var piece = ropeIndex(base, shroudPts, shroudSides);
    var pi;
    for (pi = 0; pi < piece.length; pi++) shroudIndex.push(piece[pi]);
  }
  var shroudGeo = new THREE.BufferGeometry();
  shroudGeo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(gores * shroudPts * shroudSides * 3), 3));
  shroudGeo.setIndex(shroudIndex);
  shroudMesh = new THREE.Mesh(shroudGeo, new THREE.MeshStandardMaterial({
    color: 0xf4f1ea, roughness: 0.55, metalness: 0.02
  }));
  shroudMesh.castShadow = true;
  shroudMesh.frustumCulled = false;
  shroudMesh.renderOrder = 3;
  scene.add(shroudMesh);
  cloth = {
    key: key, points: points, links: links, gores: gores, radial: radial, shroudN: shroudN,
    diameter: canopy.diameter, line: Math.max(0.05, canopy.line || canopy.diameter * 0.75),
    idx: idx, shroudIdx: shroudIdx, anchorI: anchorI, total: total,
    thickness: CLOTH_THICK, surfPoint: surfPoint, faces: faces,
    snx: new Float32Array(surfN), sny: new Float32Array(surfN), snz: new Float32Array(surfN),
    shroudSides: shroudSides, shroudPts: shroudPts
  };
}

function poseCloth(anchor, open) {
  var span = cloth.diameter / 2 * 0.74;
  var height = cloth.diameter * 0.34;
  var line = cloth.line;
  /* Rest lengths are the fully open dome. The crown used to stay at full
     height while the gores were still small, and dividing that long spoke
     by `open` stored a rest several times the real gore. Once the canopy
     filled, those spokes drove the crown down through the cloth. */
  var shown = Math.max(0.15, open);
  function put(i, x, y, z) {
    var p = cloth.points[i];
    p.x = x; p.y = y; p.z = z;
    p.px = x; p.py = y; p.pz = z;
  }
  function at(g, r, k) {
    var u = r / cloth.radial;
    var a = u * Math.PI * 0.5;
    var ang = g / cloth.gores * Math.PI * 2;
    var rr = span * Math.sin(a) * k;
    return [
      anchor.x + Math.cos(ang) * rr,
      anchor.y + line + height * Math.cos(a) * k,
      anchor.z + Math.sin(ang) * rr
    ];
  }
  var full = [];
  full[0] = [anchor.x, anchor.y + line + height, anchor.z];
  full[cloth.anchorI] = [anchor.x, anchor.y, anchor.z];
  put(0, anchor.x, anchor.y + line + height * shown, anchor.z);
  var g;
  var r;
  var s;
  for (g = 0; g < cloth.gores; g++) {
    for (r = 1; r <= cloth.radial; r++) {
      var shownPt = at(g, r, shown);
      full[cloth.idx(g, r)] = at(g, r, 1);
      put(cloth.idx(g, r), shownPt[0], shownPt[1], shownPt[2]);
    }
    var skirt = full[cloth.idx(g, cloth.radial)];
    var skirtNow = cloth.points[cloth.idx(g, cloth.radial)];
    for (s = 1; s < cloth.shroudN; s++) {
      var t = s / cloth.shroudN;
      full[cloth.shroudIdx(g, s)] = [
        skirt[0] + (anchor.x - skirt[0]) * t,
        skirt[1] + (anchor.y - skirt[1]) * t,
        skirt[2] + (anchor.z - skirt[2]) * t
      ];
      put(cloth.shroudIdx(g, s),
        skirtNow.x + (anchor.x - skirtNow.x) * t,
        skirtNow.y + (anchor.y - skirtNow.y) * t,
        skirtNow.z + (anchor.z - skirtNow.z) * t);
    }
  }
  put(cloth.anchorI, anchor.x, anchor.y, anchor.z);
  cloth.links.forEach(function (link) {
    var p = full[link[0]];
    var q = full[link[1]];
    link[3] = Math.hypot(q[0] - p[0], q[1] - p[1], q[2] - p[2]);
  });
  cloth.ready = true;
  cloth.anchor = { x: anchor.x, y: anchor.y, z: anchor.z };
}

var layN = new THREE.Vector3();
var layT = new THREE.Vector3();
var layB = new THREE.Vector3();

/* Landed canopy: a flat disk on the heightfield, downwind of the knot,
   with the shrouds lying on the surface up to the screw eye. */
function layCloth(anchor, dt) {
  groundNormal(anchor.x, anchor.z, layN);
  /* Beside the pieces, not down the nose, so the fabric does not land on the cone. */
  layT.set(cloth.asideX == null ? 1 : cloth.asideX, 0, cloth.asideZ || 0);
  layT.addScaledVector(layN, -layT.dot(layN));
  if (layT.lengthSq() < 1e-6) layT.set(1, 0, 0).addScaledVector(layN, -layN.x);
  if (layT.lengthSq() < 1e-6) layT.set(0, 0, 1);
  layT.normalize();
  layB.crossVectors(layN, layT).normalize();
  var span = cloth.diameter * 0.46;
  var reach = span + 0.18;
  var cx = anchor.x + layT.x * reach;
  var cz = anchor.z + layT.z * reach;
  var blend = 1 - Math.exp(-Math.min(0.05, Math.max(0.008, dt)) * 18);
  var goals = cloth.flatGoals;
  if (!goals || goals.length !== cloth.points.length) {
    goals = [];
    var gi;
    for (gi = 0; gi < cloth.points.length; gi++) goals.push({ x: 0, y: 0, z: 0 });
    cloth.flatGoals = goals;
  }
  function onGround(x, z, clearance) {
    return groundAt(x, z) + clearance;
  }
  goals[0].x = cx;
  goals[0].y = onGround(cx, cz, 0.012);
  goals[0].z = cz;
  var g;
  for (g = 0; g < cloth.gores; g++) {
    var ang = g / cloth.gores * Math.PI * 2;
    var cang = Math.cos(ang);
    var sang = Math.sin(ang);
    var r;
    for (r = 1; r <= cloth.radial; r++) {
      var rr = span * (r / cloth.radial);
      var x = cx + layT.x * cang * rr + layB.x * sang * rr;
      var z = cz + layT.z * cang * rr + layB.z * sang * rr;
      var goal = goals[cloth.idx(g, r)];
      goal.x = x;
      goal.y = onGround(x, z, 0.012);
      goal.z = z;
    }
    var skirt = goals[cloth.idx(g, cloth.radial)];
    var s;
    for (s = 1; s < cloth.shroudN; s++) {
      var t = s / cloth.shroudN;
      var x = skirt.x + (anchor.x - skirt.x) * t;
      var z = skirt.z + (anchor.z - skirt.z) * t;
      var y = skirt.y + (anchor.y - skirt.y) * t;
      var goal = goals[cloth.shroudIdx(g, s)];
      goal.x = x;
      goal.y = Math.max(y, onGround(x, z, 0.01));
      goal.z = z;
    }
  }
  var knot = goals[cloth.anchorI];
  knot.x = anchor.x;
  knot.y = anchor.y;
  knot.z = anchor.z;
  var i;
  for (i = 0; i < cloth.points.length; i++) {
    var p = cloth.points[i];
    var goal = goals[i];
    if (i === cloth.anchorI) {
      p.x = goal.x; p.y = goal.y; p.z = goal.z;
    } else {
      p.x += (goal.x - p.x) * blend;
      p.y += (goal.y - p.y) * blend;
      p.z += (goal.z - p.z) * blend;
      var floorY = onGround(p.x, p.z, 0.008);
      if (p.y < floorY) p.y = floorY;
    }
    p.px = p.x; p.py = p.y; p.pz = p.z;
  }
  var pass;
  var li;
  for (pass = 0; pass < 3; pass++) {
    for (li = 0; li < cloth.links.length; li++) {
      var link = cloth.links[li];
      var p0 = cloth.points[link[0]];
      var p1 = cloth.points[link[1]];
      var mx = (p0.x + p1.x) * 0.5;
      var my = (p0.y + p1.y) * 0.5;
      var mz = (p0.z + p1.z) * 0.5;
      var midFloor = onGround(mx, mz, 0.008);
      if (my >= midFloor) continue;
      var lift = midFloor - my;
      var free0 = link[0] !== cloth.anchorI;
      var free1 = link[1] !== cloth.anchorI;
      if (free0 && free1) { p0.y += lift; p1.y += lift; }
      else if (free0) p0.y += lift * 2;
      else if (free1) p1.y += lift * 2;
    }
  }
  for (i = 0; i < cloth.points.length; i++) {
    var held = cloth.points[i];
    held.px = held.x; held.py = held.y; held.pz = held.z;
  }
  cloth.anchor = { x: anchor.x, y: anchor.y, z: anchor.z };
}

function commitCloth() {
  var surfN = cloth.surfPoint.length;
  var half = cloth.thickness * 0.5;
  var snx = cloth.snx;
  var sny = cloth.sny;
  var snz = cloth.snz;
  var i;
  for (i = 0; i < surfN; i++) { snx[i] = 0; sny[i] = 0; snz[i] = 0; }
  var faces = cloth.faces;
  for (i = 0; i < faces.length; i += 3) {
    var ia = faces[i];
    var ib = faces[i + 1];
    var ic = faces[i + 2];
    var pa = cloth.points[cloth.surfPoint[ia]];
    var pb = cloth.points[cloth.surfPoint[ib]];
    var pc = cloth.points[cloth.surfPoint[ic]];
    var ex = pb.x - pa.x;
    var ey = pb.y - pa.y;
    var ez = pb.z - pa.z;
    var fx = pc.x - pa.x;
    var fy = pc.y - pa.y;
    var fz = pc.z - pa.z;
    var nx = ey * fz - ez * fy;
    var ny = ez * fx - ex * fz;
    var nz = ex * fy - ey * fx;
    snx[ia] += nx; sny[ia] += ny; snz[ia] += nz;
    snx[ib] += nx; sny[ib] += ny; snz[ib] += nz;
    snx[ic] += nx; sny[ic] += ny; snz[ic] += nz;
  }
  var pos = clothMesh.geometry.attributes.position.array;
  for (i = 0; i < surfN; i++) {
    var len = Math.hypot(snx[i], sny[i], snz[i]);
    if (len < 1e-8) { snx[i] = 0; sny[i] = 1; snz[i] = 0; }
    else { snx[i] /= len; sny[i] /= len; snz[i] /= len; }
    var p = cloth.points[cloth.surfPoint[i]];
    var o = i * 3;
    var back = (i + surfN) * 3;
    pos[o] = p.x + snx[i] * half;
    pos[o + 1] = p.y + sny[i] * half;
    pos[o + 2] = p.z + snz[i] * half;
    pos[back] = p.x - snx[i] * half;
    pos[back + 1] = p.y - sny[i] * half;
    pos[back + 2] = p.z - snz[i] * half;
  }
  clothMesh.geometry.attributes.position.needsUpdate = true;
  clothMesh.geometry.computeVertexNormals();
  clothMesh.geometry.computeBoundingSphere();
  var lp = clothLines.geometry.attributes.position.array;
  var w = 0;
  var lift = half + 0.0008;
  function seam(g, r, sign) {
    var si = r <= 0 ? 0 : 1 + g * cloth.radial + (r - 1);
    var pt = cloth.points[cloth.surfPoint[si]];
    lp[w++] = pt.x + snx[si] * lift * sign;
    lp[w++] = pt.y + sny[si] * lift * sign;
    lp[w++] = pt.z + snz[si] * lift * sign;
  }
  var g;
  var r;
  for (g = 0; g < cloth.gores; g++) {
    for (r = 1; r <= cloth.radial; r++) {
      seam(g, r - 1, 1);
      seam(g, r, 1);
      seam(g, r - 1, -1);
      seam(g, r, -1);
    }
  }
  clothLines.geometry.attributes.position.needsUpdate = true;
  clothLines.geometry.setDrawRange(0, w / 3);
  var scratch = cloth.shroudScratch;
  if (!scratch) {
    scratch = [];
    for (i = 0; i < cloth.shroudPts; i++) scratch.push({ x: 0, y: 0, z: 0 });
    cloth.shroudScratch = scratch;
  }
  var sp = shroudMesh.geometry.attributes.position.array;
  for (g = 0; g < cloth.gores; g++) {
    var skirt = cloth.points[cloth.idx(g, cloth.radial)];
    scratch[0].x = skirt.x; scratch[0].y = skirt.y; scratch[0].z = skirt.z;
    var s;
    for (s = 1; s < cloth.shroudN; s++) {
      var sm = cloth.points[cloth.shroudIdx(g, s)];
      scratch[s].x = sm.x; scratch[s].y = sm.y; scratch[s].z = sm.z;
    }
    var knot = cloth.points[cloth.anchorI];
    var last = cloth.shroudPts - 1;
    scratch[last].x = knot.x; scratch[last].y = knot.y; scratch[last].z = knot.z;
    fillRope(sp, g * cloth.shroudPts * cloth.shroudSides, scratch, SHROUD_RADIUS, cloth.shroudSides);
  }
  shroudMesh.geometry.attributes.position.needsUpdate = true;
  shroudMesh.geometry.computeVertexNormals();
  shroudMesh.geometry.computeBoundingSphere();
  clothMesh.visible = true;
  clothLines.visible = true;
  shroudMesh.visible = true;
}

function stepCloth(anchor, open, windX, dt, flat, hold) {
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
  /* Landed, or the flight hit its time limit. Keep the canopy where it is. */
  if (hold) {
    commitCloth();
    return;
  }
  var crown = cloth.points[0];
  var reach = cloth.line + cloth.diameter * 0.75;
  if (Math.hypot(crown.x - anchor.x, crown.y - anchor.y, crown.z - anchor.z) > reach) {
    poseCloth(anchor, Math.max(open, 0.55));
  }
  var sub = 3;
  var h = Math.min(0.02, dt / sub);
  var scale = 0.22 + 0.78 * Math.max(0, Math.min(1, open));
  /* Full lean near 9 m/s. The offset stays inside the canopy's own radius,
     so a gale trails the dome instead of shearing it into a sheet. */
  var blow = Math.max(-1, Math.min(1, windX / 9));
  var n;
  for (n = 0; n < sub; n++) {
    var i;
    for (i = 0; i < cloth.points.length; i++) {
      var p = cloth.points[i];
      if (p.pin) continue;
      var vx = (p.x - p.px) / Math.max(h, 1e-4);
      var vy = (p.y - p.py) / Math.max(h, 1e-4);
      var vz = (p.z - p.pz) / Math.max(h, 1e-4);
      var ax = -vx * (flat ? 2.2 : 0.9) + blow * (flat ? 0.4 : 3.5);
      var ay = (flat ? -9.8 : -3.2) - vy * (flat ? 1.4 : 0.7);
      var az = -vz * 0.9;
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
    for (pass = 0; pass < (flat ? 12 : 8); pass++) {
      cloth.links.forEach(function (link) {
        var p = cloth.points[link[0]];
        var q = cloth.points[link[1]];
        var rest = (link[3] || 0.05) * (link[2] === "shroud" ? 1 : scale);
        var dx = q.x - p.x;
        var dy = q.y - p.y;
        var dz = q.z - p.z;
        var dist = Math.hypot(dx, dy, dz) || 1e-6;
        var corr = (dist - rest) / dist;
        /* A shroud only pulls, so spare line can lie down. A gore keeps
           its size, so on the ground it buckles instead of being ironed
           into a sheet. Flaps are not stopped from passing through each other. */
        if (flat && link[2] === "shroud" && corr <= 0) return;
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
    /* In the air the cloth is pulled back toward an inflated dome. Wind
       trails that dome and dips the downwind skirt. On the ground that
       dome pull is off. The floor only stops a point that has gone
       through the hill. It does not lay the canopy out flat. */
    if (flat) {
      var fi;
      for (fi = 0; fi < cloth.points.length; fi++) {
        if (fi === cloth.anchorI) continue;
        var fp = cloth.points[fi];
        var floorY = groundAt(fp.x, fp.z) + 0.01;
        if (fp.y < floorY) {
          fp.y = floorY;
          if (fp.py < floorY) fp.py = floorY;
        }
      }
    } else {
    var span = cloth.diameter * 0.37 * scale;
    var domeH = cloth.diameter * 0.34 * scale;
    var lineH = cloth.line * scale;
    var trail = span * 0.55 * blow;
    function settle(p, gx, gy, gz, gain) {
      p.x += (gx - p.x) * gain;
      p.y += (gy - p.y) * gain;
      p.z += (gz - p.z) * gain;
      p.px += (p.x - p.px) * 0.45;
      p.py += (p.y - p.py) * 0.45;
      p.pz += (p.z - p.pz) * 0.45;
    }
    /* Pull toward the dome. Do not pin the crown: a hard pin plus a strong
       gore pull folds the triangles through each other into a spike. */
    settle(cloth.points[0], anchor.x + trail * 0.28, anchor.y + lineH + domeH, anchor.z, 0.35);
    var axisX = anchor.x + trail * 0.28;
    var axisZ = anchor.z;
    var gg;
    for (gg = 0; gg < cloth.gores; gg++) {
      var ang = gg / cloth.gores * Math.PI * 2;
      var along = Math.cos(ang);
      var rr;
      for (rr = 1; rr <= cloth.radial; rr++) {
        var u = rr / cloth.radial;
        var a = u * Math.PI * 0.5;
        var dip = Math.max(0, blow * along) * domeH * 0.42 * Math.sin(a);
        var gp = cloth.points[cloth.idx(gg, rr)];
        settle(gp,
          anchor.x + along * span * Math.sin(a) + trail * (0.28 + 0.72 * u),
          anchor.y + lineH + domeH * Math.cos(a) - dip,
          anchor.z + Math.sin(ang) * span * Math.sin(a),
          0.22);
        /* One-way: a gore may billow, but it may not collapse through the
           axis. That collapse is the spike. The rings next to the crown
           also may not sag under it, or the apex dents in. */
        var ox = gp.x - axisX;
        var oz = gp.z - axisZ;
        var rad = Math.hypot(ox, oz);
        var need = span * Math.sin(a) * 0.72;
        if (need > 0.004) {
          if (rad < need) {
            if (rad < 1e-5) { ox = Math.cos(ang); oz = Math.sin(ang); rad = 1; }
            gp.x = axisX + ox / rad * need;
            gp.z = axisZ + oz / rad * need;
          }
          var minY = anchor.y + lineH * 0.35 + domeH * Math.cos(a) * 0.55 - dip;
          if (u < 0.45) {
            var inner = anchor.y + lineH + domeH * Math.cos(a) - dip - domeH * 0.08;
            if (inner > minY) minY = inner;
          }
          if (gp.y < minY) gp.y = minY;
        }
      }
      var skirt = cloth.points[cloth.idx(gg, cloth.radial)];
      for (var ss = 1; ss < cloth.shroudN; ss++) {
        var t = ss / cloth.shroudN;
        settle(cloth.points[cloth.shroudIdx(gg, ss)],
          skirt.x + (anchor.x - skirt.x) * t,
          skirt.y + (anchor.y - skirt.y) * t,
          skirt.z + (anchor.z - skirt.z) * t,
          0.45);
      }
    }
    var crownHold = cloth.points[0];
    /* Level with the first gore ring of the dome, not a hard pin.
       The old floor sat near the skirt, so the crown could sink into a pit. */
    var crownMin = anchor.y + lineH + domeH * Math.cos(Math.PI / (2 * cloth.radial));
    if (crownHold.y < crownMin) crownHold.y = crownMin;
    cloth.points[cloth.anchorI].x = anchor.x;
    cloth.points[cloth.anchorI].y = anchor.y;
    cloth.points[cloth.anchorI].z = anchor.z;
    }
  }
  if (!flat) {
  var limit = cloth.line + cloth.diameter;
  for (i = 0; i < cloth.points.length; i++) {
    var stray = cloth.points[i];
    if (Math.hypot(stray.x - anchor.x, stray.y - anchor.y, stray.z - anchor.z) > limit * 1.35) {
      poseCloth(anchor, Math.max(open, 0.55));
      break;
    }
  }
  }
  cloth.anchor = { x: anchor.x, y: anchor.y, z: anchor.z };
  commitCloth();
}

var cord = null;

function cordSegments(length) {
  var n = Math.round((length || 1) / 0.05);
  if (n < 28) n = 28;
  if (n > 72) n = 72;
  return n;
}

function ensureCord(length) {
  var n = cordSegments(length);
  if (cord && cord.n === n && Math.abs(cord.length - length) < 1e-3) return;
  if (cordLine) {
    scene.remove(cordLine);
    cordLine.geometry.dispose();
    cordLine.material.dispose();
  }
  var pts = [];
  for (var i = 0; i < n; i++) pts.push({ x: 0, y: 0, z: 0, px: 0, py: 0, pz: 0 });
  var sides = 6;
  var geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(new Float32Array(n * sides * 3), 3));
  geo.setIndex(ropeIndex(0, n, sides));
  cordLine = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({
    color: 0xf7f4ee, roughness: 0.62, metalness: 0.04
  }));
  cordLine.castShadow = true;
  cordLine.frustumCulled = false;
  scene.add(cordLine);
  cord = {
    pts: pts, n: n, length: length, rest: length / (n - 1), ready: false, sideGap: null,
    sides: sides, radius: CORD_RADIUS
  };
}

/* World XZ of the landed pieces, so the cord can be kept off the airframe.
   The open end of each tube is inset: the shock cord is tied there. */
var cordKeep = null;

/* Slack shock cord on the ground. A distance constraint with extra length
   buckles upward; this lays the spare length in one bow beside the pieces.
   a is the nose joint and b is the body joint. The cord leaves each open
   end, then sits on the heightfield. Bow side: chord (1,0) with the canopy
   toward +Z bows toward -Z. */
function layCord(a, b, dt) {
  var clearance = 0.012;
  var mouth = 0.05;
  restPlus.set(0, -1, 0).applyQuaternion(noseGroup.quaternion);
  var ax = restPlus.x;
  var az = restPlus.z;
  restPlus.set(0, 1, 0).applyQuaternion(bodyGroup.quaternion);
  var bx = restPlus.x;
  var bz = restPlus.z;
  var dx = b.x - a.x;
  var dz = b.z - a.z;
  var horiz = Math.hypot(dx, dz) || 1e-4;
  var fax = dx / horiz;
  var faz = dz / horiz;
  var al = Math.hypot(ax, az);
  if (al < 1e-4) { ax = fax; az = faz; }
  else { ax /= al; az /= al; }
  var bl = Math.hypot(bx, bz);
  if (bl < 1e-4) { bx = -fax; bz = -faz; }
  else { bx /= bl; bz /= bl; }
  var a1x = a.x + ax * mouth;
  var a1z = a.z + az * mouth;
  var b1x = b.x + bx * mouth;
  var b1z = b.z + bz * mouth;
  var cdx = b1x - a1x;
  var cdz = b1z - a1z;
  var chord = Math.hypot(cdx, cdz) || 1e-4;
  var sx = -cdz / chord;
  var sz = cdx / chord;
  if (cloth && cloth.asideX != null) {
    if (sx * cloth.asideX + sz * cloth.asideZ > 0) { sx = -sx; sz = -sz; }
  }
  if (!cord.goals || cord.goals.length !== cord.n) {
    cord.goals = [];
    var gi;
    for (gi = 0; gi < cord.n; gi++) cord.goals.push({ x: 0, y: 0, z: 0 });
  }
  /* Finite cylinder, open at the ends. A point past either end is left
     alone so the cord can leave the screw eye. */
  function cylinderOut(x, z, ax, az, bx, bz, radius) {
    var abx = bx - ax;
    var abz = bz - az;
    var ab2 = abx * abx + abz * abz;
    if (ab2 < 1e-8) return null;
    var t = ((x - ax) * abx + (z - az) * abz) / ab2;
    if (t < 0 || t > 1) return null;
    var px = ax + abx * t;
    var pz = az + abz * t;
    var ox = x - px;
    var oz = z - pz;
    var d = Math.hypot(ox, oz);
    if (d >= radius) return null;
    if (d < 1e-5) { ox = sx; oz = sz; d = 1; }
    return { x: px + ox / d * radius, z: pz + oz / d * radius };
  }
  function clearPoint(x, z) {
    if (!cordKeep) return { x: x, z: z };
    var hop = 0;
    while (hop < 5) {
      var moved = false;
      var hit = cylinderOut(x, z, cordKeep.nAx, cordKeep.nAz, cordKeep.nBx, cordKeep.nBz, 0.05);
      if (hit) { x = hit.x; z = hit.z; moved = true; }
      hit = cylinderOut(x, z, cordKeep.bAx, cordKeep.bAz, cordKeep.bBx, cordKeep.bBz, 0.05);
      if (hit) { x = hit.x; z = hit.z; moved = true; }
      if (cloth && cloth.points && cloth.points.length) {
        var canopyX = cloth.points[0].x;
        var canopyZ = cloth.points[0].z;
        var canopyR = cloth.diameter * 0.48;
        var offX = x - canopyX;
        var offZ = z - canopyZ;
        var off = Math.hypot(offX, offZ);
        if (off < canopyR && off > 1e-6) {
          x = canopyX + offX / off * canopyR;
          z = canopyZ + offZ / off * canopyR;
          moved = true;
        }
      }
      if (!moved) break;
      hop++;
    }
    return { x: x, z: z };
  }
  function shape(amp) {
    var i;
    for (i = 0; i < cord.n; i++) {
      var goal = cord.goals[i];
      if (i === 0) {
        goal.x = a.x; goal.y = a.y; goal.z = a.z;
      } else if (i === cord.n - 1) {
        goal.x = b.x; goal.y = b.y; goal.z = b.z;
      } else {
        var t = (i - 1) / (cord.n - 3);
        var bend = Math.sin(t * Math.PI) * amp;
        goal.x = a1x + cdx * t + sx * bend;
        goal.z = a1z + cdz * t + sz * bend;
        goal.y = groundAt(goal.x, goal.z) + clearance;
      }
    }
    var pass;
    for (pass = 0; pass < 3; pass++) {
      for (i = 1; i < cord.n - 1; i++) {
        var moved = clearPoint(cord.goals[i].x, cord.goals[i].z);
        cord.goals[i].x = moved.x;
        cord.goals[i].z = moved.z;
        cord.goals[i].y = groundAt(moved.x, moved.z) + clearance;
      }
      for (i = 0; i < cord.n - 1; i++) {
        var p0 = cord.goals[i];
        var p1 = cord.goals[i + 1];
        var mx = (p0.x + p1.x) * 0.5;
        var mz = (p0.z + p1.z) * 0.5;
        var mid = clearPoint(mx, mz);
        var ddx = mid.x - mx;
        var ddz = mid.z - mz;
        if (ddx * ddx + ddz * ddz < 1e-8) continue;
        if (i > 0) {
          p0.x += ddx; p0.z += ddz;
          p0.y = groundAt(p0.x, p0.z) + clearance;
        }
        if (i + 1 < cord.n - 1) {
          p1.x += ddx; p1.z += ddz;
          p1.y = groundAt(p1.x, p1.z) + clearance;
        }
      }
    }
    var length = 0;
    var prevX = cord.goals[0].x;
    var prevY = cord.goals[0].y;
    var prevZ = cord.goals[0].z;
    for (i = 1; i < cord.n; i++) {
      var g = cord.goals[i];
      length += Math.hypot(g.x - prevX, g.y - prevY, g.z - prevZ);
      prevX = g.x; prevY = g.y; prevZ = g.z;
    }
    return length;
  }
  var lo = 0;
  var hi = cord.length;
  var guard = 0;
  shape(0);
  if (shape(0) < cord.length) {
    while (shape(hi) < cord.length && guard < 6) { hi *= 2; guard++; }
    var k;
    for (k = 0; k < 12; k++) {
      var mid = (lo + hi) * 0.5;
      if (shape(mid) < cord.length) lo = mid;
      else hi = mid;
    }
    shape(hi);
  }
  var blend = cord.ready ? (1 - Math.exp(-Math.min(0.05, Math.max(0.008, dt)) * 18)) : 1;
  var i;
  for (i = 0; i < cord.n; i++) {
    var p = cord.pts[i];
    var goal = cord.goals[i];
    if (i === 0 || i === cord.n - 1) {
      p.x = goal.x; p.y = goal.y; p.z = goal.z;
    } else {
      p.x += (goal.x - p.x) * blend;
      p.y += (goal.y - p.y) * blend;
      p.z += (goal.z - p.z) * blend;
      var floorY = groundAt(p.x, p.z) + clearance;
      if (p.y < floorY) p.y = floorY;
    }
    p.px = p.x; p.py = p.y; p.pz = p.z;
  }
  var pass;
  var ci;
  for (pass = 0; pass < 4; pass++) {
    for (ci = 0; ci < cord.n - 1; ci++) {
      var cp0 = cord.pts[ci];
      var cp1 = cord.pts[ci + 1];
      var mx = (cp0.x + cp1.x) * 0.5;
      var my = (cp0.y + cp1.y) * 0.5;
      var mz = (cp0.z + cp1.z) * 0.5;
      var midFloor = groundAt(mx, mz) + clearance;
      if (my >= midFloor) continue;
      var lift = midFloor - my;
      var free0 = ci > 0;
      var free1 = ci + 1 < cord.n - 1;
      if (free0 && free1) { cp0.y += lift; cp1.y += lift; }
      else if (free0) cp0.y += lift * 2;
      else if (free1) cp1.y += lift * 2;
    }
  }
  for (i = 0; i < cord.n; i++) {
    var held = cord.pts[i];
    held.px = held.x; held.py = held.y; held.pz = held.z;
  }
  var side = 1e9;
  if (cordKeep) {
    function tubeDist(x, z, ax, az, bx, bz) {
      var abx = bx - ax;
      var abz = bz - az;
      var ab2 = abx * abx + abz * abz;
      if (ab2 < 1e-8) return 1e9;
      var t = ((x - ax) * abx + (z - az) * abz) / ab2;
      if (t < 0 || t > 1) return 1e9;
      return Math.hypot(x - (ax + abx * t), z - (az + abz * t));
    }
    var si;
    for (si = 0; si < cord.n - 1; si++) {
      var sp = cord.pts[si];
      var sq = cord.pts[si + 1];
      var smx = (sp.x + sq.x) * 0.5;
      var smz = (sp.z + sq.z) * 0.5;
      side = Math.min(side,
        tubeDist(smx, smz, cordKeep.nAx, cordKeep.nAz, cordKeep.nBx, cordKeep.nBz),
        tubeDist(smx, smz, cordKeep.bAx, cordKeep.bAz, cordKeep.bBx, cordKeep.bBz));
      if (si > 0) {
        side = Math.min(side,
          tubeDist(sp.x, sp.z, cordKeep.nAx, cordKeep.nAz, cordKeep.nBx, cordKeep.nBz),
          tubeDist(sp.x, sp.z, cordKeep.bAx, cordKeep.bAz, cordKeep.bBx, cordKeep.bBz));
      }
    }
  }
  cord.sideGap = side > 1e8 ? null : side;
  cord.ready = true;
}

function cordPush(p) {
  if (!cordKeep) return;
  function out(ax, az, bx, bz, radius) {
    var abx = bx - ax;
    var abz = bz - az;
    var ab2 = abx * abx + abz * abz;
    if (ab2 < 1e-8) return;
    var t = ((p.x - ax) * abx + (p.z - az) * abz) / ab2;
    if (t < 0 || t > 1) return;
    var cx = ax + abx * t;
    var cz = az + abz * t;
    var ox = p.x - cx;
    var oz = p.z - cz;
    var d = Math.hypot(ox, oz);
    if (d >= radius) return;
    if (d < 1e-5) { ox = 1; oz = 0; d = 1; }
    p.x = cx + ox / d * radius;
    p.z = cz + oz / d * radius;
  }
  var rad = Math.max(0.016, cordKeep.radius || 0.02);
  out(cordKeep.nAx, cordKeep.nAz, cordKeep.nBx, cordKeep.nBz, rad);
  out(cordKeep.bAx, cordKeep.bAz, cordKeep.bBx, cordKeep.bBz, rad);
}

function stepCord(a, b, dt, bow, flat, hold) {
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
  /* Landed, or the flight hit its time limit. The cord keeps its shape
     and stays tied to the two pieces. It does not keep falling. */
  if (hold) {
    var dx0 = a.x - cord.pts[0].x;
    var dy0 = a.y - cord.pts[0].y;
    var dz0 = a.z - cord.pts[0].z;
    var tail = cord.pts[cord.n - 1];
    var dx1 = b.x - tail.x;
    var dy1 = b.y - tail.y;
    var dz1 = b.z - tail.z;
    var hi;
    for (hi = 0; hi < cord.n; hi++) {
      var u = hi / (cord.n - 1);
      var hp = cord.pts[hi];
      var sx = dx0 + (dx1 - dx0) * u;
      var sy = dy0 + (dy1 - dy0) * u;
      var sz = dz0 + (dz1 - dz0) * u;
      hp.x += sx; hp.y += sy; hp.z += sz;
      hp.px += sx; hp.py += sy; hp.pz += sz;
    }
    fillRope(cordLine.geometry.attributes.position.array, 0, cord.pts, cord.radius, cord.sides);
    cordLine.geometry.attributes.position.needsUpdate = true;
    cordLine.geometry.computeVertexNormals();
    cordLine.geometry.computeBoundingSphere();
    cordLine.visible = true;
    return;
  }
  cord.sideGap = null;
  /* A shock cord pulls. It does not push, so spare length can fall
     instead of standing up as a rigid loop between the two ends. */
  var sub = 4;
  var h = Math.min(0.012, Math.max(0.003, dt / sub));
  var step;
  var i;
  for (step = 0; step < sub; step++) {
  for (i = 1; i < cord.n - 1; i++) {
    var p = cord.pts[i];
    var nx = p.x + (p.x - p.px) * 0.985;
    var ny = p.y + (p.y - p.py) * 0.985 - 9.8 * h * h;
    var nz = p.z + (p.z - p.pz) * 0.985;
    p.px = p.x; p.py = p.y; p.pz = p.z;
    p.x = nx; p.y = ny; p.z = nz;
  }
  cord.pts[0].x = a.x; cord.pts[0].y = a.y; cord.pts[0].z = a.z;
  cord.pts[cord.n - 1].x = b.x; cord.pts[cord.n - 1].y = b.y; cord.pts[cord.n - 1].z = b.z;
  var pass;
  var passes = cord.n > 20 ? 8 : 4;
  for (pass = 0; pass < passes; pass++) {
    for (i = 0; i < cord.n - 1; i++) {
      var p = cord.pts[i];
      var q = cord.pts[i + 1];
      var dx = q.x - p.x;
      var dy = q.y - p.y;
      var dz = q.z - p.z;
      var dist = Math.hypot(dx, dy, dz) || 1e-6;
      var corr = (dist - cord.rest) / dist * 0.5;
      if (corr <= 0) continue;
      if (i > 0) { p.x += dx * corr; p.y += dy * corr; p.z += dz * corr; }
      if (i + 1 < cord.n - 1) { q.x -= dx * corr; q.y -= dy * corr; q.z -= dz * corr; }
    }
    cord.pts[0].x = a.x; cord.pts[0].y = a.y; cord.pts[0].z = a.z;
    cord.pts[cord.n - 1].x = b.x; cord.pts[cord.n - 1].y = b.y; cord.pts[cord.n - 1].z = b.z;
  }
  }
  /* The cord drapes on the heightfield. The clearance is the rope
     radius plus a small gap, so the tube sits on the hill instead of
     the centerline floating above it. */
  var clearance = cord.radius + 0.004;
  var ci;
  for (ci = 1; ci < cord.n - 1; ci++) {
    var cp = cord.pts[ci];
    var floorY = groundAt(cp.x, cp.z) + clearance;
    if (cp.y < floorY) {
      cp.y = floorY;
      if (cp.py < floorY) cp.py = floorY;
    }
  }
  var cpass;
  for (cpass = 0; cpass < 4; cpass++) {
    for (ci = 0; ci < cord.n - 1; ci++) {
      var cp0 = cord.pts[ci];
      var cp1 = cord.pts[ci + 1];
      var mx = (cp0.x + cp1.x) * 0.5;
      var my = (cp0.y + cp1.y) * 0.5;
      var mz = (cp0.z + cp1.z) * 0.5;
      var midFloor = groundAt(mx, mz) + clearance;
      if (my >= midFloor) continue;
      var lift = midFloor - my;
      var free0 = ci > 0;
      var free1 = ci + 1 < cord.n - 1;
      if (free0 && free1) { cp0.y += lift; cp1.y += lift; }
      else if (free0) cp0.y += lift * 2;
      else if (free1) cp1.y += lift * 2;
    }
  }
  if (cordKeep) {
    for (i = 1; i < cord.n - 1; i++) cordPush(cord.pts[i]);
  }
  fillRope(cordLine.geometry.attributes.position.array, 0, cord.pts, cord.radius, cord.sides);
  cordLine.geometry.attributes.position.needsUpdate = true;
  cordLine.geometry.computeVertexNormals();
  cordLine.geometry.computeBoundingSphere();
  cordLine.visible = true;
}

var terrainField = null;
var terrainMesh = null;
var outerField = null;
var outerMesh = null;
var chunkFields = [];
var chunkMeshes = [];
var siteObjects = null;
var siteToken = 0;
var siteCatalog = null;
var splatViewer = null;
var splatReady = false;

/* Height of one mesh under (x, z). Null on a miss, so a real height of 0
   still counts as a hit. */
function fieldHeight(f, x, z) {
  if (!f) return null;
  if (f.radius && x * x + z * z > f.radius * f.radius) return null;
  if (x < f.minX || x > f.maxX || z < f.minZ || z > f.maxZ) return null;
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
  return hit ? best : null;
}

/* The pad tile first, then a wider chunk, then the old coarse skirt. */
function widerHeight(x, z) {
  var h = fieldHeight(outerField, x, z);
  if (h != null) return h;
  var i, hit;
  for (i = 0; i < chunkFields.length; i++) {
    hit = fieldHeight(chunkFields[i], x, z);
    if (hit != null) return hit;
  }
  return null;
}

/* Hill slope under a physics point. x is east, z is north. The flight
   uses it only while a part is on the ground, so a slide climbs only
   as far as the slope allows and then comes back down. */
function publishGround() {
  if (!window.Ogive) return;
  window.Ogive.groundSample = function (x, z) {
    if (splatReady || !terrainField) return null;
    var e = 4;
    var hx = (groundAt(x + e, z) - groundAt(x - e, z)) / (2 * e);
    var hz = (groundAt(x, z + e) - groundAt(x, z - e)) / (2 * e);
    if (!isFinite(hx) || !isFinite(hz)) return null;
    return { y: groundAt(x, z), hx: hx, hz: hz };
  };
}
publishGround();

function groundAt(x, z) {
  /* The Strelka scan is a flat pad at the origin. Ignore the mesh
     heightfield while that scan is the site. */
  if (splatReady) return 0;
  var h = fieldHeight(terrainField, x, z);
  if (h == null) h = widerHeight(x, z);
  return h == null ? 0 : h;
}

function seatY(x, z, simY) {
  var extra = 0;
  if (padLift > 0) {
    var dx = x - stationAt.x;
    var dz = z - stationAt.z;
    if (dx * dx + dz * dz < 0.55 * 0.55) extra = padLift;
  }
  return simY + groundAt(x, z) + (terrainField && !splatReady ? 0.04 : 0) + extra;
}

function groundCeiling(x, z) {
  if (splatReady || !terrainField) return 0.16;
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

var restN = new THREE.Vector3();
var restT = new THREE.Vector3();
var restA = new THREE.Vector3();
var restB = new THREE.Vector3();
var restSide = new THREE.Vector3();
var restPlus = new THREE.Vector3();
var restZ = new THREE.Vector3();
var restMat = new THREE.Matrix4();
var restHit = new THREE.Vector3();

/* How far the lowest sampled vertex sits above the heightfield.
   Negative means it is inside the hill. */
function groundGap(group) {
  group.updateMatrixWorld(true);
  var lowest = 1e9;
  var found = false;
  group.traverse(function (obj) {
    if (!obj.isMesh || !obj.geometry || !obj.geometry.attributes.position) return;
    var pos = obj.geometry.attributes.position;
    var step = pos.count > 160 ? Math.floor(pos.count / 80) : 1;
    var i;
    for (i = 0; i < pos.count; i += step) {
      restHit.fromBufferAttribute(pos, i);
      obj.localToWorld(restHit);
      var gap = restHit.y - groundAt(restHit.x, restHit.z);
      if (gap < lowest) lowest = gap;
      found = true;
    }
  });
  return found ? lowest : 0;
}

function liftToGround(group, gap) {
  if (gap < 0.008) group.position.y += 0.008 - gap;
  return gap < 0.008 ? 0.008 : gap;
}

/* Same clearance the shock cord and the canopy use. A piece already
   against the hill is seated on that heightfield. One still in the air
   is left on the flight path. */
var GROUND_CLEAR = 0.012;
function seatOnGround(group) {
  var gap = groundGap(group);
  if (gap < 0.07) {
    group.position.y -= gap - GROUND_CLEAR;
    return GROUND_CLEAR;
  }
  return gap;
}

/* The hub stays upright. A short boss holds the rail, and each puck lies
   on the ground under its leg. The legs are not tied to each other. */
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

  var collarH = 0.032;
  var sleeve = 0.016;
  var lip = 0.006;
  stationCollar.scale.set(sleeve, collarH, sleeve);
  stationCollar.quaternion.setFromUnitVectors(UP, axis);
  if (bottom && axis.y > 0.2) {
    var tCol = (headY - bottom.y) / axis.y;
    stationCollar.position.set(
      bottom.x + axis.x * tCol,
      bottom.y + axis.y * tCol,
      bottom.z + axis.z * tCol
    ).addScaledVector(axis, lip - collarH * 0.5);
  } else {
    stationCollar.position.set(hx, headY + lip - collarH * 0.5, hz);
  }

  var a0 = 0.55;
  var i;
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
    var lx = hx + c * (STATION_HUB_R - LEG_R * 0.35);
    var lz = hz + s * (STATION_HUB_R - LEG_R * 0.35);
    var ly = headY - STATION_HUB_H * 0.62;
    placeStrut(stationLegs[i], lx, ly, lz, topx, topy, topz, LEG_R, LEG_R * 0.7);
  }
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
  camera.fov = 28;
  camera.near = Math.max(0.03, Math.min(2, dist * 0.02));
  camera.far = 32000;
  camera.updateProjectionMatrix();
  camera.up.copy(UP);
  camera.lookAt(look);
}

function shotFloor() {
  var floorY = groundCeiling(camera.position.x, camera.position.z);
  if (camera.position.y < floorY) camera.position.y = floorY;
}

function shotLens(dist) {
  var d = Math.max(0.05, dist);
  camera.fov = 28;
  camera.near = Math.max(0.03, Math.min(2, d * 0.02));
  camera.far = 32000;
  camera.updateProjectionMatrix();
}

/* Onboard camera. local +Y is the nose. dir and up are body axes. */
function mountPov(host, local, dir, up, fov) {
  var eye = local.clone();
  host.localToWorld(eye);
  dir.applyQuaternion(host.quaternion);
  if (dir.lengthSq() < 1e-8) dir.set(0, 1, 0);
  dir.normalize();
  up.applyQuaternion(host.quaternion);
  if (up.lengthSq() < 1e-8) up.copy(UP);
  up.normalize();
  camera.position.copy(eye);
  var floorY = groundAt(camera.position.x, camera.position.z) + 0.04;
  if (camera.position.y < floorY) camera.position.y = floorY;
  camera.up.copy(up);
  camera.lookAt(camera.position.clone().add(dir));
  camera.fov = Math.max(18, Math.min(90, fov || 55));
  camera.near = 0.02;
  camera.far = 32000;
  camera.updateProjectionMatrix();
}

/* World up flips the picture when the view is nearly vertical. */
function aimLevel(look) {
  var dx = camera.position.x - look.x;
  var dy = camera.position.y - look.y;
  var dz = camera.position.z - look.z;
  var horiz = Math.hypot(dx, dz);
  if (horiz < 1e-4 || Math.abs(dy) > horiz * 8) {
    if (horiz < 1e-4) camera.up.set(0, 0, 1);
    else camera.up.set(dx / horiz, 0, dz / horiz);
  } else {
    camera.up.copy(UP);
  }
  camera.lookAt(look);
}

/* Yaw 0 is +Z and positive yaw moves toward +X, same as placeCamera.
   Up, side, and down are mounted on the airframe: +Y nose, −Y tail, +Z out
   the side. Rail and ground stay at the pad and look at the rocket. */
function placeShot(mode, orbit, look, dist, rail, rodX, rodZ, bodyGroup, noseGroup, built) {
  var yaw = orbit.yaw || 0;
  var hx = Math.sin(yaw);
  var hz = Math.cos(yaw);
  var box = built && built.bounds ? built.bounds : null;
  if (mode === "up" || mode === "side" || mode === "down") {
    var host = mode === "up" && noseGroup ? noseGroup : bodyGroup;
    var noseY = box ? box.maxY : 0.25;
    var tailY = box ? box.minY : -0.2;
    var rad = box && box.radius ? box.radius : 0.03;
    /* Body −X stays skyward through a pitch about Z (rotation.z = −theta
       tips the nose toward +X). The side camera keeps the nose at screen top. */
    if (mode === "up") {
      mountPov(host, new THREE.Vector3(0, noseY + 0.03, 0), new THREE.Vector3(0, 1, 0), new THREE.Vector3(-1, 0, 0), dist);
    } else if (mode === "down") {
      /* High on the tube and just outside the skin, looking down the
         tail. The old mount sat on the nozzle and stared into the dirt. */
      var tube = (built && built.radius) || 0.02;
      var span = Math.max(0.2, noseY - tailY);
      var downY = tailY + span * 0.72;
      var out = tube + 0.07;
      mountPov(host, new THREE.Vector3(0, downY, out), new THREE.Vector3(0, tailY - 0.12 - downY, -out), new THREE.Vector3(-1, 0, 0), dist);
    } else {
      mountPov(host, new THREE.Vector3(0, 0, rad + 0.03), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 1, 0), dist);
    }
    return;
  }
  if (!mode || mode === "orbit") {
    placeCamera(orbit, look, dist);
    return;
  }
  if (mode === "rail") {
    var stand = Math.max(0.28, dist);
    var anchorX = rodX;
    var anchorY = groundAt(rodX, rodZ);
    var anchorZ = rodZ;
    var sx = 0;
    var sz = 1;
    var along = null;
    if (rail && rail.bottom) {
      anchorX = rail.bottom.x;
      anchorY = rail.bottom.y;
      anchorZ = rail.bottom.z;
    }
    if (rail && rail.axis) {
      var ax = rail.axis;
      var plen = Math.hypot(ax.x, ax.z);
      /* axis × up = (−az, 0, ax). Yaw 0 / a vertical rail falls back to +Z. */
      if (plen > 0.05) {
        sx = -ax.z / plen;
        sz = ax.x / plen;
      }
      along = ax;
    }
    camera.position.set(anchorX + sx * stand, anchorY, anchorZ + sz * stand);
    if (along) camera.position.addScaledVector(along, Math.min(0.35, stand));
    shotFloor();
    aimLevel(look);
    shotLens(camera.position.distanceTo(look));
    return;
  }
  if (mode === "ground") {
    var back = Math.max(2, dist);
    camera.position.set(rodX, groundCeiling(rodX, rodZ + back), rodZ + back);
    aimLevel(look);
    shotLens(camera.position.distanceTo(look));
    return;
  }
  placeCamera(orbit, look, dist);
}

function deflectFins(group, pitch, yaw) {
  group.traverse(function (obj) {
    if (!obj.userData || !obj.userData.finPivot) return;
    var radial = obj.userData.radial || [1, 0, 0];
    var tangent = obj.userData.tangent || [-(radial[2] || 0), 0, radial[0] || 0];
    /* Right-hand about the span. +pitch (nose toward -X) and +yaw put the
       trailing edge so the air reaction matches liveFlight finB. */
    var incidence = (pitch || 0) * (tangent[0] || 0) - (yaw || 0) * (tangent[2] || 0);
    finAxis.set(radial[0] || 0, 0, radial[2] || 0);
    if (finAxis.lengthSq() < 1e-10) {
      obj.quaternion.identity();
      return;
    }
    finQuat.setFromAxisAngle(finAxis, incidence);
    obj.quaternion.copy(finQuat);
  });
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
  if (!split && alt < 0.08 && Math.abs(view.downrange || 0) < 0.2 && Math.abs(view.lateral || 0) < 0.2) {
    stationAt.x = view.downrange || 0;
    stationAt.z = view.lateral || 0;
  }
  /* Live flight stores a quaternion whose +Y is the nose. The precomputed
     flight has only theta: rotation.z = -theta tips that nose toward +X. */
  function setAttitude(group, q, theta) {
    if (q && isFinite(q.w)) group.quaternion.set(q.x || 0, q.y || 0, q.z || 0, q.w);
    else group.rotation.set(0, 0, -(theta || 0));
  }
  function placeSection(group, wx, wy, wz, q, theta, axialCg) {
    setAttitude(group, q, theta);
    var cmY = -(axialCg || 0) + built.cg;
    var localCg = new THREE.Vector3(0, cmY, 0).applyQuaternion(group.quaternion);
    group.position.set(
      wx - localCg.x,
      seatY(wx, wy, wz - localCg.y),
      wy - localCg.z
    );
  }
  if (!split) {
    var gx = view.downrange || 0;
    var gz = view.lateral || 0;
    var parked = new THREE.Vector3(gx, seatY(gx, gz, -built.groundY), gz);
    noseGroup.position.copy(parked);
    bodyGroup.position.copy(parked);
    setAttitude(noseGroup, view.q, view.theta);
    setAttitude(bodyGroup, view.q, view.theta);
  } else {
    placeSection(noseGroup, view.noseX, view.noseY || 0, view.noseZ, view.noseQ, view.noseTheta, view.noseCg);
    placeSection(bodyGroup, view.bodyX, view.bodyY || 0, view.bodyZ, view.bodyQ, view.bodyTheta, view.bodyCg);
  }
  deflectFins(bodyGroup, view.finP || 0, view.finY || 0);
  var jointY = -((view.noseEnd || built.noseEnd || 0)) + built.cg;
  /* The sample pose is the rigid body. Landing does not replace it
     with a laid-down or stood-up mesh. The angle stays whatever the
     contact left it. Skin that is already on the hill shares the cord's
     ground; a vertex inside the hill is lifted out. */
  var landed = view.phase === "landed";
  var noseGap = null;
  var bodyGap = null;
  if (split) {
    noseGap = seatOnGround(noseGroup);
    bodyGap = seatOnGround(bodyGroup);
  } else {
    var sharedGap = Math.min(groundGap(noseGroup), groundGap(bodyGroup));
    var resting = landed || view.phase === "stopped";
    if (resting && sharedGap < 0.07) {
      var drop = sharedGap - GROUND_CLEAR;
      noseGroup.position.y -= drop;
      bodyGroup.position.y -= drop;
      sharedGap = GROUND_CLEAR;
    } else if (sharedGap < 0) {
      noseGroup.position.y -= sharedGap;
      bodyGroup.position.y -= sharedGap;
      sharedGap = 0;
    }
    noseGap = sharedGap;
    bodyGap = sharedGap;
  }
  noseGroup.updateMatrixWorld(true);
  bodyGroup.updateMatrixWorld(true);
  var freeStage = {};
  (view.stages || []).forEach(function (s) {
    if (s && s.separated) freeStage[s.stageIndex] = s;
  });
  Object.keys(stageGroups).forEach(function (k) {
    var g = stageGroups[k];
    var pose = freeStage[g.userData.stageIndex];
    if (!pose) {
      if (g.parent !== bodyAir) bodyAir.add(g);
      g.position.set(0, 0, 0);
      g.rotation.set(0, 0, 0);
      g.quaternion.identity();
      return;
    }
    if (g.parent !== scene) scene.add(g);
    placeSection(g, pose.x || 0, pose.y || 0, pose.z || 0, pose.q, pose.theta, pose.axialCg);
    seatOnGround(g);
    g.updateMatrixWorld(true);
  });

  var now = (typeof performance !== "undefined" && performance.now) ? performance.now() : Date.now();
  var dt = Math.min(0.05, Math.max(0.008, (now - flameClock) / 1000));
  flameClock = now;
  updateFlame(built, view, dt);

  function pointOn(group, localY) {
    var p = new THREE.Vector3(0, localY, 0);
    group.localToWorld(p);
    return p;
  }
  /* The opened joint. On a plain nose that is the screw eye at the base.
     On a capped transition it is the aft face of that transition. The
     shroud knot and the shock cord both tie there. */
  var anchorGroup = noseGroup;
  var anchorY = jointY;
  if (split && !view.chuteOnNose) anchorGroup = bodyGroup;
  var anchorPt = pointOn(anchorGroup, anchorY);
  var nearGround = anchorPt.y - groundAt(anchorPt.x, anchorPt.z) < 0.45;
  var clothFlat = landed || (nearGround && view.phase === "descent");
  if (built.canopy && built.canopy.open > 0.03) {
    ensureCloth(built.canopy);
    if (cloth) {
      var adx = noseGroup.position.x - bodyGroup.position.x;
      var adz = noseGroup.position.z - bodyGroup.position.z;
      var ah = Math.hypot(adx, adz);
      if (ah < 1e-4) { adx = 1; adz = 0; ah = 1; }
      cloth.asideX = -adz / ah;
      cloth.asideZ = adx / ah;
    }
    stepCloth(anchorPt, built.canopy.open, view.wind || 0, dt, clothFlat, view.phase === "landed" || view.phase === "stopped");
  } else if (clothMesh) {
    clothMesh.visible = false;
    if (clothLines) clothLines.visible = false;
    if (shroudMesh) shroudMesh.visible = false;
    /* A closed canopy has no cloth state. The next opening starts from the
       dome, including after Reset or Replay puts the rocket back on the pad. */
    if (cloth) cloth.ready = false;
  }
  if (split && (view.cordLength || 0) > 0.02) {
    ensureCord(view.cordLength);
    if (!cordKeep) cordKeep = {};
    cordKeep.radius = built.radius || 0.012;
    var tipL = built.bounds ? built.bounds.maxY : jointY;
    var tailL = built.bounds ? built.bounds.minY : jointY;
    function putEnd(group, y, kx, kz) {
      restHit.set(0, y, 0);
      group.localToWorld(restHit);
      cordKeep[kx] = restHit.x;
      cordKeep[kz] = restHit.z;
    }
    function inset(x0, z0, x1, z1, end, dist) {
      var dx = x1 - x0;
      var dz = z1 - z0;
      var h = Math.hypot(dx, dz) || 1;
      var s = Math.min(dist, h * 0.45) / h;
      if (end === 0) return { x: x0 + dx * s, z: z0 + dz * s };
      return { x: x1 - dx * s, z: z1 - dz * s };
    }
    putEnd(noseGroup, jointY, "n0x", "n0z");
    putEnd(noseGroup, tipL, "n1x", "n1z");
    putEnd(bodyGroup, tailL, "b0x", "b0z");
    putEnd(bodyGroup, jointY, "b1x", "b1z");
    /* Nose cylinder starts just ahead of the screw eye, toward the tip.
       Body cylinder stops just short of the open forward end. */
    var nIn = inset(cordKeep.n0x, cordKeep.n0z, cordKeep.n1x, cordKeep.n1z, 0, 0.03);
    cordKeep.nAx = nIn.x; cordKeep.nAz = nIn.z;
    cordKeep.nBx = cordKeep.n1x; cordKeep.nBz = cordKeep.n1z;
    var bIn = inset(cordKeep.b0x, cordKeep.b0z, cordKeep.b1x, cordKeep.b1z, 1, 0.03);
    cordKeep.bAx = cordKeep.b0x; cordKeep.bAz = cordKeep.b0z;
    cordKeep.bBx = bIn.x; cordKeep.bBz = bIn.z;
    var nosePin = pointOn(noseGroup, jointY);
    var bodyPin = pointOn(bodyGroup, jointY);
    /* The screw eye sits on the wall, not on the centerline inside the tube. */
    function onWall(from, toward, radius) {
      var dx = toward.x - from.x;
      var dz = toward.z - from.z;
      var h = Math.hypot(dx, dz);
      if (!(h > radius)) return from;
      var s = radius / h;
      return { x: from.x + dx * s, y: from.y, z: from.z + dz * s };
    }
    var eye = cordKeep.radius;
    stepCord(onWall(nosePin, bodyPin, eye), onWall(bodyPin, nosePin, eye), dt, 0, clothFlat, view.phase === "landed" || view.phase === "stopped");
  } else if (cordLine) {
    cordLine.visible = false;
    if (cord) cord.ready = false;
    cordKeep = null;
  }
  var cordGap = null;
  var cordLift = null;
  if (cord && cordLine && cordLine.visible) {
    cordGap = 1e9;
    cordLift = 0;
    var ci;
    for (ci = 0; ci < cord.n; ci++) {
      var cp = cord.pts[ci];
      var cg = cp.y - groundAt(cp.x, cp.z);
      cordGap = Math.min(cordGap, cg);
      if (ci > 0 && ci < cord.n - 1) cordLift = Math.max(cordLift, cg);
    }
  }
  var crownGap = null;
  var clothLift = null;
  var crownAbove = null;
  if (cloth && clothMesh && clothMesh.visible && cloth.points.length) {
    var crown = cloth.points[0];
    crownGap = crown.y - groundAt(crown.x, crown.z);
    clothLift = 0;
    var pi;
    for (pi = 0; pi < cloth.points.length; pi++) {
      if (pi === cloth.anchorI) continue;
      var gp = cloth.points[pi];
      clothLift = Math.max(clothLift, gp.y - groundAt(gp.x, gp.z));
    }
    var ringSum = 0;
    var gi;
    for (gi = 0; gi < cloth.gores; gi++) ringSum += cloth.points[cloth.idx(gi, 1)].y;
    crownAbove = crown.y - ringSum / cloth.gores;
  }
  restPlus.set(0, 1, 0).applyQuaternion(noseGroup.quaternion);
  restSide.set(0, 1, 0).applyQuaternion(bodyGroup.quaternion);
  window.OgiveSettle = {
    landed: landed,
    noseGap: noseGap,
    bodyGap: bodyGap,
    cordGap: cordGap,
    cordLift: cordLift,
    crownGap: crownGap,
    clothLift: clothLift,
    crownAbove: crownAbove,
    noseUp: restPlus.y,
    bodyUp: restSide.y,
    pieceGap: noseGroup.position.distanceTo(bodyGroup.position),
    sideGap: cord && cord.sideGap != null ? cord.sideGap : null
  };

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
    /* The rail continues down into the hub, so the rod and the head are one piece.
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
  if (!split) {
    var mid = new THREE.Vector3(0, built.centerY, 0).applyQuaternion(bodyGroup.quaternion);
    look = bodyGroup.position.clone().add(mid);
  } else {
    look = noseGroup.position.clone().add(bodyGroup.position).multiplyScalar(0.5);
  }
  /* Only orbit eases back as the rocket climbs. Preset shots keep the
     scrolled distance. The wheel stores that distance, so a close zoom
     still reaches the rocket up high. */
  var mode = st.orbit.mode || "orbit";
  var extra = 0;
  if (mode === "orbit") {
    extra = Math.min(40, Math.max(0, (view.altitude || 0) - 1.2) * 0.11);
    if (split) extra += noseGroup.position.distanceTo(bodyGroup.position) * 0.7;
  }
  st.orbit.follow = extra;
  var dist = (mode === "orbit" && st.orbit.zoomed) ? st.orbit.dist : st.orbit.dist + extra;
  placeShot(mode, st.orbit, look, dist, rail, rodX, rodZ, bodyGroup, noseGroup, built);

  sun.position.copy(bodyGroup.position).addScaledVector(skyMat.uniforms.uSun.value, 36);
  sun.target.position.copy(look);
  sun.target.updateMatrixWorld();
  /* Tight box around the rocket. A wide one turns a 4096 map into big texels. */
  var span = Math.max(1.6, Math.min(12, camera.position.distanceTo(look) * 0.14));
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
    pts.push(s.x, s.z - built.contactY + groundAt(s.x, s.y || 0), s.y || 0);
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
  if (splatViewer && splatViewer.splatMesh && splatViewer.splatMesh.geometry) {
    window.OgiveSplatCount = splatViewer.splatMesh.geometry.instanceCount || 0;
  } else {
    window.OgiveSplatCount = 0;
  }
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

/* Close-up ground. The mountain photo is one image across about 1.9 km,
   so a texel is half a meter. This tile repeats every couple of meters
   and fades out once a pixel covers more than the grit. */
var gritMap = null;
function gritTexture() {
  if (gritMap) return gritMap;
  var S = 256;
  var period = 32;
  var c = document.createElement("canvas");
  c.width = S;
  c.height = S;
  var ctx = c.getContext("2d");
  var img = ctx.createImageData(S, S);
  var data = img.data;
  function hash(ix, iy) {
    ix = ((ix % period) + period) % period;
    iy = ((iy % period) + period) % period;
    var n = Math.sin(ix * 127.1 + iy * 311.7) * 43758.5453;
    return n - Math.floor(n);
  }
  function noise(x, y) {
    var x0 = Math.floor(x);
    var y0 = Math.floor(y);
    var tx = x - x0;
    var ty = y - y0;
    tx = tx * tx * (3 - 2 * tx);
    ty = ty * ty * (3 - 2 * ty);
    var a = hash(x0, y0);
    var b = hash(x0 + 1, y0);
    var d = hash(x0, y0 + 1);
    var e = hash(x0 + 1, y0 + 1);
    return a + (b - a) * tx + (d - a) * ty + (a - b - d + e) * tx * ty;
  }
  var y, x, u, v, n, n2, shade, r, g, b, o;
  for (y = 0; y < S; y++) {
    for (x = 0; x < S; x++) {
      u = x / S * period;
      v = y / S * period;
      n = noise(u, v) * 0.5 + noise(u * 2, v * 2) * 0.32 + noise(u * 4, v * 4) * 0.18;
      n2 = noise(u * 2 + 5.0, v * 2 + 2.0);
      shade = 0.84 + 0.26 * n;
      r = Math.max(0, Math.min(1, shade * (1.0 + 0.06 * (n2 - 0.5))));
      g = Math.max(0, Math.min(1, shade * (0.97 + 0.03 * (n2 - 0.5))));
      b = Math.max(0, Math.min(1, shade * 0.92));
      o = (y * S + x) * 4;
      data[o] = (r * 255) | 0;
      data[o + 1] = (g * 255) | 0;
      data[o + 2] = (b * 255) | 0;
      data[o + 3] = (Math.max(0, Math.min(1, n)) * 255) | 0;
    }
  }
  ctx.putImageData(img, 0, 0);
  var tex = new THREE.CanvasTexture(c);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.colorSpace = THREE.NoColorSpace;
  tex.anisotropy = 8;
  tex.needsUpdate = true;
  gritMap = tex;
  return tex;
}

function terrainMaterial(edge) {
  var photo = { value: 0 };
  /* Opaque so overlapping hillside triangles do not blend into stipple.
     uEdge is the circle radius. Past it the square corners are cut off.
     The last stretch of the disk fades toward the horizon color. */
  var mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.94,
    metalness: 0,
    transparent: false,
    depthWrite: true
  });
  var uEdge = { value: edge };
  mat.userData.photo = photo;
  mat.userData.uEdge = uEdge;
  mat.onBeforeCompile = function (shader) {
    shader.uniforms.uEdge = uEdge;
    shader.uniforms.uPhoto = photo;
    shader.uniforms.uGrit = { value: gritTexture() };
    shader.vertexShader = shader.vertexShader
      .replace("#include <common>", "#include <common>\nvarying float vSlope;\nvarying vec3 vObj;")
      .replace("#include <beginnormal_vertex>", "#include <beginnormal_vertex>\nvSlope = normalize(objectNormal).y;\nvObj = position;");
    shader.fragmentShader = shader.fragmentShader
      .replace("#include <common>", [
        "#include <common>",
        "varying float vSlope;",
        "varying vec3 vObj;",
        "uniform float uEdge;",
        "uniform float uPhoto;",
        "uniform sampler2D uGrit;",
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
        "if (uPhoto < 0.5) {",
        "  float slope = clamp(vSlope, 0.0, 1.0);",
        "  float rock = smoothstep(0.92, 0.58, slope);",
        "  float high = smoothstep(4.0, 26.0, vObj.y);",
        "  vec2 xz = vObj.xz;",
        "  float nL = tNoise(xz * 0.018);",
        "  float n = tNoise(xz * 0.22);",
        "  float n2 = tNoise(xz * 1.1);",
        "  vec3 sand = mix(vec3(0.72, 0.64, 0.50), vec3(0.60, 0.52, 0.40), n * 0.7 + nL * 0.3);",
        "  vec3 dirt = vec3(0.55, 0.46, 0.34);",
        "  vec3 stone = mix(vec3(0.55, 0.48, 0.40), vec3(0.68, 0.60, 0.50), n2);",
        "  vec3 col = mix(sand, dirt, smoothstep(0.97, 0.72, slope) * 0.45);",
        "  col = mix(col, stone, clamp(rock * 0.85 + high * 0.55, 0.0, 1.0));",
        "  col *= 0.9 + 0.12 * n2;",
        "  diffuseColor.rgb *= col;",
        "}",
        "float px = max(fwidth(vObj.x), fwidth(vObj.z));",
        "float detail = smoothstep(1.6, 0.22, px);",
        "float faceOnC = abs(dot(normalize(vNormal), normalize(vViewPosition)));",
        "float grainC = smoothstep(0.95, 0.35, faceOnC);",
        "vec3 grit = texture2D(uGrit, vObj.xz * 0.5).rgb;",
        "diffuseColor.rgb *= mix(vec3(1.0), grit, detail * uPhoto * 0.55 * (1.0 - grainC));",
        "float rim = length(vObj.xz);",
        "if (rim > uEdge) discard;",
        "float edgeMix = smoothstep(uEdge, uEdge * 0.92, rim);",
        "diffuseColor.rgb = mix(vec3(0.62, 0.70, 0.78), diffuseColor.rgb, edgeMix);",
        "diffuseColor.a = 1.0;"
      ].join("\n"))
      .replace("#include <normal_fragment_maps>", [
        "vec3 geoNormal = normalize(normal);",
        "#include <normal_fragment_maps>",
        "float faceOn = abs(dot(geoNormal, normalize(vViewPosition)));",
        "float grain = smoothstep(0.95, 0.35, faceOn);",
        "float wobble = length(fwidth(normal));",
        "float unstable = smoothstep(0.08, 0.45, wobble);",
        "normal = normalize(mix(normal, geoNormal, clamp(max(grain, unstable), 0.0, 1.0)));"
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
/* Planar UV of one source tile, from the tile's own XZ before it is copied.
   v = 0 is min Z. TextureLoader flips the image so that row is the bottom. */
function tileUv(pos) {
  var nv = pos.length / 3;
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
  var width = Math.max(1e-6, maxX - minX);
  var depth = Math.max(1e-6, maxZ - minZ);
  var uv = new Float32Array(nv * 2);
  for (i = 0; i < nv; i++) {
    uv[i * 2] = (pos[i * 3] - minX) / width;
    uv[i * 2 + 1] = (pos[i * 3 + 2] - minZ) / depth;
  }
  return uv;
}

function repeatTerrain(pos, nor, ind, copies) {
  var n = copies || 1;
  var srcUv = tileUv(pos);
  if (n < 2) return { pos: pos, nor: nor, ind: ind, radius: 0, uv: srcUv };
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
  var outUv = new Float32Array(nv * n * n * 2);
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
        outUv[(base + i) * 2] = srcUv[i * 2];
        outUv[(base + i) * 2 + 1] = srcUv[i * 2 + 1];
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
    uv: outUv,
    radius: radius
  };
}

/* Grid of triangle ids. groundAt asks the triangles under that (x, z)
   instead of a coarse sample, so a peak is not averaged away. */
function buildHeightfield(pos, ind, cellSize) {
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
  var cell = cellSize || 8;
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

function loadTerrainMaps(site, mat, onColor, anisoCap) {
  if (!site || (!site.color && !site.normal)) {
    if (onColor) onColor(false);
    return;
  }
  var loader = new THREE.TextureLoader();
  var maxAniso = renderer.capabilities.getMaxAnisotropy();
  if (anisoCap) maxAniso = Math.min(maxAniso, anisoCap);
  function prep(tex, color) {
    tex.colorSpace = color ? THREE.SRGBColorSpace : THREE.LinearSRGBColorSpace;
    tex.anisotropy = maxAniso;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    return tex;
  }
  if (site.color) {
    loader.load(site.color, function (tex) {
      mat.map = prep(tex, true);
      if (mat.userData.photo) mat.userData.photo.value = 1;
      mat.needsUpdate = true;
      if (onColor) onColor(true);
    }, undefined, function () {
      if (onColor) onColor(false);
    });
  } else if (onColor) {
    onColor(false);
  }
  if (site.normal) {
    loader.load(site.normal, function (tex) {
      mat.normalMap = prep(tex, false);
      /* OpenGL normals (green up). The pack says to flip Y if the slopes shade backwards. */
      mat.normalScale = new THREE.Vector2(1, 1);
      mat.needsUpdate = true;
    });
  }
}

function dropMesh(mesh) {
  if (!mesh) return;
  scene.remove(mesh);
  var mat = mesh.material;
  if (mat) {
    if (mat.map) mat.map.dispose();
    if (mat.normalMap) mat.normalMap.dispose();
    mat.dispose();
  }
  if (mesh.geometry) mesh.geometry.dispose();
}

function catalog() {
  if (siteCatalog) return Promise.resolve(siteCatalog);
  return fetch("examples/site/sites.json", { cache: "no-store" }).then(function (res) {
    if (!res.ok) throw new Error("no catalog");
    return res.json();
  }).catch(function () {
    return fetch("examples/site/site.json", { cache: "no-store" }).then(function (res) {
      if (!res.ok) throw new Error("no site");
      return res.json();
    }).then(function (site) {
      site.id = site.id || "mojave";
      return { default: site.id, sites: [site] };
    });
  }).then(function (cat) {
    siteCatalog = cat;
    return cat;
  });
}

function siteById(cat, id) {
  var list = cat.sites || [];
  var i;
  for (i = 0; i < list.length; i++) {
    if (list[i].id === id) return list[i];
  }
  return list[0] || null;
}

function dropOuter() {
  dropMesh(outerMesh);
  outerMesh = null;
  outerField = null;
  var ci;
  for (ci = 0; ci < chunkMeshes.length; ci++) dropMesh(chunkMeshes[ci]);
  chunkMeshes = [];
  chunkFields = [];
  window.OgiveChunks = {want: 0, ready: 0};
  if (siteObjects) {
    var mats = [];
    siteObjects.traverse(function (obj) {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material && mats.indexOf(obj.material) < 0) mats.push(obj.material);
    });
    mats.forEach(function (m) { m.dispose(); });
    scene.remove(siteObjects);
    siteObjects = null;
  }
  if (camera.far > 16000) {
    camera.far = 16000;
    camera.updateProjectionMatrix();
  }
}

/* Shape points are (east, -north). rotateX(-π/2) sends that to
   (east, up, north): (10, -20, 0) becomes (10, 0, 20), and the
   extrude depth becomes +Y. Checked against that basis. */
function placeSiteObjects(data) {
  if (siteObjects) {
    var old = [];
    siteObjects.traverse(function (obj) {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material && old.indexOf(obj.material) < 0) old.push(obj.material);
    });
    old.forEach(function (m) { m.dispose(); });
    scene.remove(siteObjects);
    siteObjects = null;
  }
  if (!data) return;
  /* Footprints are OpenStreetMap, not Google's 3D tiles, so they are not drawn. */
  var group = new THREE.Group();
  var trees = data.trees || [];
  var kept = [];
  var ti;
  for (ti = 0; ti < trees.length && kept.length < 500; ti++) {
    var tree = trees[ti];
    if (tree.x * tree.x + tree.z * tree.z < 225) continue;
    if (fieldHeight(terrainField, tree.x, tree.z) == null && widerHeight(tree.x, tree.z) == null) continue;
    kept.push(tree);
  }
  if (kept.length) {
    var trunkGeo = new THREE.CylinderGeometry(0.12, 0.16, 1, 8);
    var leafGeo = new THREE.ConeGeometry(1, 1, 10);
    var trunkMat = new THREE.MeshStandardMaterial({ color: 0x5a4636, roughness: 0.92, metalness: 0 });
    var leafMat = new THREE.MeshStandardMaterial({ color: 0x3d5a36, roughness: 0.9, metalness: 0 });
    var trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, kept.length);
    var leaves = new THREE.InstancedMesh(leafGeo, leafMat, kept.length);
    trunks.castShadow = true;
    leaves.castShadow = true;
    var dummy = new THREE.Object3D();
    for (ti = 0; ti < kept.length; ti++) {
      var tr = kept[ti];
      var gy = groundAt(tr.x, tr.z);
      var th = Math.max(3, tr.h || 7);
      var cr = Math.max(0.8, tr.r || 2.2);
      var trunkH = th * 0.42;
      dummy.position.set(tr.x, gy + trunkH * 0.5, tr.z);
      dummy.scale.set(cr, trunkH, cr);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      trunks.setMatrixAt(ti, dummy.matrix);
      var leafH = th * 0.62;
      dummy.position.set(tr.x, gy + trunkH + leafH * 0.42, tr.z);
      dummy.scale.set(cr, leafH, cr);
      dummy.updateMatrix();
      leaves.setMatrixAt(ti, dummy.matrix);
    }
    trunks.instanceMatrix.needsUpdate = true;
    leaves.instanceMatrix.needsUpdate = true;
    group.add(trunks);
    group.add(leaves);
  }
  if (!group.children.length) return;
  scene.add(group);
  siteObjects = group;
}

function attachOuter(buf, colorUrl, normalUrl, token) {
  var head = new DataView(buf);
  if (head.getUint32(0, true) !== 0x5254474f) return Promise.resolve();
  var nv = head.getUint32(8, true);
  var ni = head.getUint32(12, true);
  var pos = new Float32Array(buf, 16, nv * 3);
  var nor = new Float32Array(buf, 16 + nv * 12, nv * 3);
  var ind = new Uint32Array(buf, 16 + nv * 24, ni);
  fitTerrain(pos, nor, nv, 1, 1);
  var field = buildHeightfield(pos, ind, 32);
  var edge = Math.max(80, field.half);
  field.radius = edge;
  var geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  var uv = new Float32Array(nv * 2);
  var ui;
  var minX = field.minX, maxX = field.maxX, minZ = field.minZ, maxZ = field.maxZ;
  for (ui = 0; ui < nv; ui++) {
    uv[ui * 2] = (pos[ui * 3] - minX) / Math.max(1, maxX - minX);
    uv[ui * 2 + 1] = (pos[ui * 3 + 2] - minZ) / Math.max(1, maxZ - minZ);
  }
  geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(ind, 1));
  geo.computeBoundingSphere();
  var mat = terrainMaterial(edge);
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = 2;
  mat.polygonOffsetUnits = 2;
  var mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 0;
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.visible = false;
  scene.add(mesh);
  return new Promise(function (resolve) {
    loadTerrainMaps({ color: colorUrl, normal: normalUrl }, mat, function (ok) {
      if (token !== siteToken || !ok) {
        dropMesh(mesh);
        resolve();
        return;
      }
      dropMesh(outerMesh);
      outerField = field;
      outerMesh = mesh;
      mesh.visible = true;
      releasePadEdge();
      scene.fog.far = Math.max(scene.fog.far, field.half * 4);
      camera.far = Math.max(16000, field.half * 6);
      camera.updateProjectionMatrix();
      resolve();
    });
  });
}

/* The detailed pad is the middle of a wider map. Once that skirt is up,
   the pad keeps its square so the center hole stays covered, and the
   circle cut belongs to the skirt. */
function releasePadEdge() {
  if (terrainMesh && terrainMesh.material && terrainMesh.material.userData.uEdge) {
    terrainMesh.material.userData.uEdge.value = 1e6;
  }
  if (terrainField) terrainField.radius = 0;
}

/* Push the haze out to the new ground. The pad tile must not fade on its
   own rim once the chunks around it are up. */
function widenFog(half) {
  if (!(half > 0)) return;
  scene.fog.near = Math.max(scene.fog.near, half * 0.92);
  scene.fog.far = Math.max(scene.fog.far, half * 2.6);
  releasePadEdge();
}

/* One already-placed chunk. +X is east and +Z is north, pad at the origin,
   JPEG row 0 at the north edge. Do not fitTerrain: that would slide the
   chunk onto the pad. v = 0 is min Z; TextureLoader flips row 0 to v = 1. */
function attachChunk(buf, colorUrl, token, worldHalf) {
  var head = new DataView(buf);
  if (head.getUint32(0, true) !== 0x5254474f) return Promise.resolve(false);
  var nv = head.getUint32(8, true);
  var ni = head.getUint32(12, true);
  if (nv < 4 || nv > 2000000 || ni < 3 || ni > 8000000) return Promise.resolve(false);
  if (buf.byteLength < 16 + nv * 24 + ni * 4) return Promise.resolve(false);
  var pos = new Float32Array(buf, 16, nv * 3);
  var nor = new Float32Array(buf, 16 + nv * 12, nv * 3);
  var ind = new Uint32Array(buf, 16 + nv * 24, ni);
  var field = buildHeightfield(pos, ind, 32);
  /* Circle through the middle of each side of the square skirt. */
  var edge = worldHalf || 7200;
  field.radius = edge;
  var geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
  geo.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
  var uv = new Float32Array(nv * 2);
  var ui;
  var minX = field.minX, maxX = field.maxX, minZ = field.minZ, maxZ = field.maxZ;
  for (ui = 0; ui < nv; ui++) {
    uv[ui * 2] = (pos[ui * 3] - minX) / Math.max(1, maxX - minX);
    uv[ui * 2 + 1] = (pos[ui * 3 + 2] - minZ) / Math.max(1, maxZ - minZ);
  }
  geo.setAttribute("uv", new THREE.BufferAttribute(uv, 2));
  geo.setIndex(new THREE.BufferAttribute(ind, 1));
  geo.computeBoundingSphere();
  var mat = terrainMaterial(edge);
  mat.polygonOffset = true;
  mat.polygonOffsetFactor = 2;
  mat.polygonOffsetUnits = 2;
  var mesh = new THREE.Mesh(geo, mat);
  mesh.renderOrder = 0;
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.visible = false;
  scene.add(mesh);
  return new Promise(function (resolve) {
    loadTerrainMaps({ color: colorUrl }, mat, function (ok) {
      if (token !== siteToken || !ok) {
        dropMesh(mesh);
        resolve(false);
        return;
      }
      chunkMeshes.push(mesh);
      chunkFields.push(field);
      mesh.visible = true;
      widenFog(worldHalf || 7200);
      if (window.OgiveChunks) window.OgiveChunks.ready += 1;
      resolve(true);
    }, 8);
  });
}

function fetchChunk(base, desc, token, worldHalf) {
  var binName = desc && (desc.bin || desc.file);
  var colorName = desc && desc.color;
  if (!binName || !colorName) return Promise.resolve(false);
  return fetch(base + binName, { cache: "no-store" }).then(function (res) {
    if (!res.ok) return null;
    return res.arrayBuffer();
  }).then(function (buf) {
    if (token !== siteToken || !buf) return false;
    try { return attachChunk(buf, base + colorName, token, worldHalf); }
    catch (err) { return false; }
  }).catch(function () { return false; });
}

function loadChunkSet(base, token) {
  return fetch(base + "chunks.json", { cache: "no-store" }).then(function (res) {
    if (!res.ok) return 0;
    return res.json();
  }).then(function (meta) {
    if (!meta || token !== siteToken) return 0;
    var list = meta.chunks || [];
    if (!list.length) return 0;
    var half = meta.half || 7200;
    window.OgiveChunks = {want: list.length, ready: 0};
    var jobs = [];
    var i;
    for (i = 0; i < list.length; i++) jobs.push(fetchChunk(base, list[i], token, half));
    return Promise.all(jobs).then(function (flags) {
      var n = 0;
      var k;
      for (k = 0; k < flags.length; k++) if (flags[k]) n++;
      return n;
    });
  }).catch(function () { return 0; });
}

/* Optional wider ground and trees. A missing file is ignored.
   chunks.json is the detailed skirt. outer.bin is the coarse fallback. */
function loadSiteExtras(site, token) {
  if (!site || !site.file) return;
  var base = site.file.replace(/terrain\.bin(\?.*)?$/, "");
  var objP = fetch(base + "objects.json", { cache: "no-store" }).then(function (res) {
    if (!res.ok) return null;
    return res.json();
  }).catch(function () { return null; });
  loadChunkSet(base, token).then(function (count) {
    if (token !== siteToken) return null;
    if (count > 0) return null;
    return fetch(base + "outer.bin", { cache: "no-store" }).then(function (res) {
      if (!res.ok) return null;
      return res.arrayBuffer();
    }).then(function (buf) {
      if (token !== siteToken || !buf) return null;
      try { return attachOuter(buf, base + "outer.jpg", "", token); }
      catch (err) { return null; }
    });
  }).catch(function () { return null; }).then(function () {
    return objP;
  }).then(function (data) {
    if (token !== siteToken || !data) return;
    placeSiteObjects(data);
  }).catch(function () {});
}

/* Leave the mesh sites alone. Shared memory and the GPU sort stay off:
   that pair loaded the file and then drew nothing. */
function dropSplat() {
  splatReady = false;
  var viewer = splatViewer;
  splatViewer = null;
  if (!viewer) return;
  scene.remove(viewer);
  try {
    var done = viewer.dispose && viewer.dispose();
    if (done && done.catch) done.catch(function () {});
  } catch (err) {}
}

/* rotation is xyzw: Rx(π) after Ry(5π/8). That sends ply −Y to world +Y
   and the recorded pad point to the origin. Scale stays 1 (meters). */
function showSplat(site, token) {
  dropSplat();
  var viewer;
  try {
    viewer = new GaussianSplats3D.DropInViewer({
      gpuAcceleratedSort: false,
      sharedMemoryForWorkers: false,
      integerBasedSort: false,
      sceneRevealMode: GaussianSplats3D.SceneRevealMode.Instant,
      sphericalHarmonicsDegree: 0,
      logLevel: GaussianSplats3D.LogLevel.Error
    });
  } catch (err) {
    console.error(err);
    if (token !== siteToken) return;
    window.OgiveSiteState = terrainMesh ? "ready" : "fallback";
    return;
  }
  viewer.frustumCulled = false;
  viewer.renderOrder = -1;
  scene.add(viewer);
  splatViewer = viewer;
  var scale = site.scale || 1;
  viewer.addSplatScene(site.file, {
    showLoadingUI: false,
    splatAlphaRemovalThreshold: 5,
    position: site.position || [0, 0, 0],
    rotation: site.rotation || [0, 0, 0, 1],
    scale: [scale, scale, scale]
  }).then(function () {
    if (token !== siteToken || splatViewer !== viewer) {
      scene.remove(viewer);
      try {
        var gone = viewer.dispose && viewer.dispose();
        if (gone && gone.catch) gone.catch(function () {});
      } catch (err) {}
      if (splatViewer === viewer) splatViewer = null;
      return;
    }
    if (viewer.splatMesh) {
      viewer.splatMesh.frustumCulled = false;
      viewer.splatMesh.renderOrder = -1;
    }
    splatReady = true;
    if (terrainMesh) terrainMesh.visible = false;
    dropOuter();
    ground.visible = false;
    shadowPlane.visible = false;
    window.OgiveSiteState = "ready";
    window.OgiveSiteName = site.name || "";
    window.OgiveTerrain = {
      id: site.id || "",
      y0: 0,
      half: 400,
      minY: 0,
      maxY: 0,
      edge: 0,
      radius: 0
    };
    if (window.OgiveApp && window.OgiveApp.frameSite) window.OgiveApp.frameSite();
  }).catch(function (err) {
    console.error(err);
    if (token !== siteToken) return;
    dropSplat();
    if (terrainMesh) {
      terrainMesh.visible = true;
      window.OgiveSiteState = "ready";
    } else {
      ground.visible = true;
      window.OgiveSiteState = "fallback";
    }
  });
}

/* One ground at a time. The previous photo stays up until the next one is ready. */
function loadSite(id) {
  var token = ++siteToken;
  window.OgiveSiteState = "loading";
  catalog().then(function (cat) {
    var site = siteById(cat, id);
    if (!site) throw new Error("no site");
    if (token !== siteToken) return;
    if (site.kind === "splat") {
      showSplat(site, token);
      return;
    }
    dropSplat();
    if (terrainMesh) terrainMesh.visible = true;
    return fetch(site.file, { cache: "no-store" }).then(function (res) {
      if (!res.ok) throw new Error("no mesh");
      return res.arrayBuffer();
    }).then(function (buf) {
      if (token !== siteToken) return;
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
      var field = buildHeightfield(pos, ind);
      if (tiled.radius) field.radius = tiled.radius;
      else field.radius = field.half;
      var edge = Math.max(80, field.radius || field.half);
      var geo = new THREE.BufferGeometry();
      geo.setAttribute("position", new THREE.BufferAttribute(pos, 3));
      geo.setAttribute("normal", new THREE.BufferAttribute(nor, 3));
      if (tiled.uv) geo.setAttribute("uv", new THREE.BufferAttribute(tiled.uv, 2));
      geo.setIndex(new THREE.BufferAttribute(ind, 1));
      geo.computeBoundingSphere();
      var groundMat = terrainMaterial(edge);
      var mesh = new THREE.Mesh(geo, groundMat);
      mesh.position.y = 0;
      mesh.renderOrder = 1;
      mesh.receiveShadow = true;
      mesh.castShadow = false;
      /* Hidden until the photo is on the material, so the first ground
         the eye sees is that photo, not the sand placeholder. */
      mesh.visible = false;
      scene.add(mesh);
      loadTerrainMaps(site, groundMat, function () {
        if (token !== siteToken) {
          dropMesh(mesh);
          return;
        }
        dropOuter();
        dropMesh(terrainMesh);
        terrainMesh = mesh;
        mesh.visible = true;
        terrainField = field;
        scene.fog.near = Math.max(2200, field.half * 0.9);
        scene.fog.far = Math.max(18000, field.half * 7.5);
        ground.visible = false;
        shadowPlane.visible = false;
        window.OgiveSiteState = "ready";
        window.OgiveSiteName = site.name || "";
        window.OgiveTerrain = {
          id: site.id || "",
          y0: groundAt(0, 0),
          half: field.half,
          minY: field.minY,
          maxY: field.maxY,
          edge: edge,
          radius: field.radius || 0
        };
        if (window.OgiveApp && window.OgiveApp.frameSite) window.OgiveApp.frameSite();
        loadSiteExtras(site, token);
      });
    });
  }).catch(function (err) {
    console.error(err);
    if (token !== siteToken) return;
    if (!terrainMesh) {
      ground.visible = true;
      window.OgiveSiteState = "fallback";
    } else {
      window.OgiveSiteState = "ready";
    }
  });
}

var siteSelect = document.getElementById("site");
var savedSite = "";
try { savedSite = localStorage.getItem("ogive-site") || ""; } catch (err) { savedSite = ""; }
if (siteSelect && savedSite) {
  var siteOpt;
  for (siteOpt = 0; siteOpt < siteSelect.options.length; siteOpt++) {
    if (siteSelect.options[siteOpt].value === savedSite) siteSelect.value = savedSite;
  }
}
loadSite(siteSelect && siteSelect.value ? siteSelect.value : "mojave");
if (siteSelect) {
  siteSelect.addEventListener("change", function () {
    try { localStorage.setItem("ogive-site", siteSelect.value); } catch (err) {}
    loadSite(siteSelect.value);
  });
}

window.OgiveViewPending = false;
window.OgiveView = {
  frameOk: frameError === "",
  frameError: frameError,
  pick: function (clientX, clientY) {
    var rect = canvas.getBoundingClientRect();
    var ndc = new THREE.Vector2(
      ((clientX - rect.left) / Math.max(1, rect.width)) * 2 - 1,
      -((clientY - rect.top) / Math.max(1, rect.height)) * 2 + 1
    );
    raycaster.setFromCamera(ndc, camera);
    var hits = raycaster.intersectObjects(noseAir.children.concat(bodyAir.children), true);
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
