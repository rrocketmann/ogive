/* GPU view. One frame: yaw 0 puts the eye on +Z looking toward -Z.
   Rocket pitch theta > 0 tips the nose (+Y) toward +X, via rotation.z = -theta.
   The gaussian site is parked. The ground and the cloudy sky stay. */
import * as THREE from "three";

window.OgiveSiteState = "parked";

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
renderer.toneMapping = THREE.NoToneMapping;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.setClearColor(0x8eb6dc, 1);

var scene = new THREE.Scene();
var camera = new THREE.PerspectiveCamera(28, 1, 0.04, 5000);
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
    "float hash(vec2 p) { return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453); }",
    "float noise(vec2 p) {",
    "  vec2 i = floor(p); vec2 f = fract(p);",
    "  float a = hash(i); float b = hash(i + vec2(1.0, 0.0));",
    "  float c = hash(i + vec2(0.0, 1.0)); float d = hash(i + vec2(1.0, 1.0));",
    "  vec2 u = f * f * (3.0 - 2.0 * f);",
    "  return mix(mix(a, b, u.x), mix(c, d, u.x), u.y);",
    "}",
    "float fbm(vec2 p) {",
    "  float v = 0.0; float a = 0.5;",
    "  for (int i = 0; i < 5; i++) { v += a * noise(p); p *= 2.05; a *= 0.5; }",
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
    "  vec2 uv = vec2(atan(dir.z, dir.x) * 11.0, asin(clamp(dir.y, -1.0, 1.0)) * 9.0);",
    "  float n1 = fbm(uv + vec2(uTime * 0.02, 0.4));",
    "  float n2 = fbm(uv * 2.05 + vec2(-uTime * 0.01, 3.1));",
    "  float n = n1 * 0.68 + n2 * 0.32;",
    "  float cloud = smoothstep(0.40, 0.58, n);",
    "  vec3 cloudCol = mix(vec3(0.72, 0.78, 0.86), vec3(1.0, 0.99, 0.98), smoothstep(0.45, 0.72, n));",
    "  col = mix(col, cloudCol, cloud * 0.96);",
    "  float shade = fbm(uv * 3.2 + 5.0);",
    "  col *= 1.0 - cloud * shade * 0.28;",
    "  gl_FragColor = vec4(col, 1.0);",
    "}"
  ].join("\n")
});
var sky = new THREE.Mesh(new THREE.SphereGeometry(1800, 40, 24), skyMat);
sky.renderOrder = -2;
sky.frustumCulled = false;
scene.add(sky);

scene.add(new THREE.HemisphereLight(0xd5e4f5, 0x6a7848, 1.15));
var sun = new THREE.DirectionalLight(0xfff3dc, 2.6);
sun.castShadow = true;
sun.shadow.mapSize.set(2048, 2048);
sun.shadow.camera.near = 8;
sun.shadow.camera.far = 80;
sun.shadow.camera.left = -6;
sun.shadow.camera.right = 6;
sun.shadow.camera.top = 6;
sun.shadow.camera.bottom = -6;
sun.shadow.bias = -0.0004;
scene.add(sun);
scene.add(sun.target);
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

var pad = new THREE.Mesh(
  new THREE.BoxGeometry(0.2, 0.016, 0.2),
  new THREE.MeshStandardMaterial({ color: 0x8d6b3a, roughness: 0.82 })
);
pad.position.y = 0.008;
pad.castShadow = true;
pad.receiveShadow = true;
scene.add(pad);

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
var splatViewer = null;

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

function stdMat(part, selected) {
  return new THREE.MeshStandardMaterial({
    color: colorOf(part.albedo || [0.7, 0.7, 0.7]),
    roughness: part.rough == null ? 0.48 : part.rough,
    metalness: 0.03,
    emissive: selected && part.id === selected ? new THREE.Color(0.05, 0.16, 0.42) : new THREE.Color(0, 0, 0),
    side: part.kind === "fin" ? THREE.DoubleSide : THREE.FrontSide
  });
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
  var mesh = new THREE.Mesh(geo, stdMat(part, selected));
  mesh.position.y = (y0 + y1) / 2;
  return mesh;
}

function buildAirframe(built, selected) {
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
      mesh = new THREE.Mesh(geo, stdMat(part, selected));
      mesh.position.y = part.y;
    } else if (part.kind === "fin" && part.mesh && part.mesh.length) {
      var fin = new THREE.BufferGeometry();
      fin.setAttribute("position", new THREE.Float32BufferAttribute(part.mesh, 3));
      fin.computeVertexNormals();
      mesh = new THREE.Mesh(fin, stdMat(part, selected));
    } else if (part.kind === "offset-cylinder") {
      var yA = -part.x0 + part.cg;
      var yB = -part.x1 + part.cg;
      var h = Math.max(1e-4, Math.abs(yA - yB));
      var tube = new THREE.CylinderGeometry(part.radius, part.radius, h, 16, 1, true);
      mesh = new THREE.Mesh(tube, stdMat(part, selected));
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

function makePointCloud(count, blending) {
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
    uniforms: { uHeight: { value: 800 } },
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
      "void main() {",
      "  vec2 p = gl_PointCoord - vec2(0.5);",
      "  float r = length(p);",
      "  if (r > 0.5) discard;",
      "  float soft = smoothstep(0.5, 0.05, r);",
      "  float hot = smoothstep(0.28, 0.0, r);",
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

var sparkCloud = makePointCloud(260, THREE.AdditiveBlending);
var smokeCloud = makePointCloud(70, THREE.NormalBlending);
var sparkP = [];
var smokeP = [];
var sparkCursor = 0;
var smokeCursor = 0;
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
    if (p.kind === "smoke") col = [0.45, 0.44, 0.42];
    cloud.col[o] = col[0]; cloud.col[o + 1] = col[1]; cloud.col[o + 2] = col[2];
    var fade = p.kind === "smoke" ? (1 - u) * 0.16 : (p.kind === "spark" ? (1 - u) : (u < 0.72 ? 0.92 : (1 - u) / 0.28));
    cloud.alpha[i] = Math.max(0, fade);
    var grow = p.kind === "smoke" ? (0.6 + u * 1.8) : (p.kind === "spark" ? 0.35 : (0.7 + u * 1.3));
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
    var length = share * 0.03;
    var visibleW = Math.max(flame.radius * 2.2, length * 0.2);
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
    var nSpark = dt * share * 36 * (prof.sparks || 0);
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
    var nSmoke = dt * share * 3.5 * (prof.smoke || 0.2);
    born = 0;
    while (born < nSmoke) {
      smokeCursor = spawnParticle(smokeP, smokeCursor, smokeCloud.count, {
        x: local.x + aft.x * length * (0.55 + Math.random() * 0.4),
        y: local.y + aft.y * length * (0.55 + Math.random() * 0.4),
        z: local.z + aft.z * length * (0.55 + Math.random() * 0.4),
        vx: aft.x * speed * 0.12 + (Math.random() - 0.5) * 0.25,
        vy: aft.y * speed * 0.12 + 0.2,
        vz: aft.z * speed * 0.12 + (Math.random() - 0.5) * 0.25,
        life: 0.85,
        max: 0.85,
        size: visibleW * (1.1 + Math.random() * 0.8),
        kind: "smoke",
        profile: prof
      });
      born += 1;
    }
    flameLight.color.setRGB(prof.mid[0], prof.mid[1], prof.mid[2]);
    flameLight.position.copy(local).addScaledVector(aft, length * 0.28);
    flameLight.distance = Math.max(0.4, length * 1.6);
  });
  while (slot < flameSlots.length) {
    flameSlots[slot].visible = false;
    slot += 1;
  }
  flameLight.intensity = thrust > 0.2 ? Math.min(1.8, thrust * 0.055) : 0;
  function stepList(list) {
    for (var i = 0; i < list.length; i++) {
      var p = list[i];
      if (!p.life || p.life <= 0) continue;
      p.life -= dt;
      if (p.kind === "spark") p.vy -= 2.4 * dt;
      if (p.kind === "smoke") p.vy += 0.28 * dt;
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
  if (!cloth.ready) poseCloth(anchor, Math.max(open, 0.2));
  var jump = Math.hypot(anchor.x - cloth.anchor.x, anchor.y - cloth.anchor.y, anchor.z - cloth.anchor.z);
  if (jump > 1.2) poseCloth(anchor, Math.max(open, 0.2));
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
      if (i < 1 + cloth.gores * cloth.radial) {
        var lift = (anchor.y + cloth.line * scale + cloth.diameter * 0.2 * scale - p.y) * 6;
        ay += lift;
      }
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
    for (pass = 0; pass < 4; pass++) {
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

function placeCamera(orbit, look, dist) {
  var cp = Math.cos(orbit.pitch);
  var sp = Math.sin(orbit.pitch);
  camera.position.set(
    look.x + dist * cp * Math.sin(orbit.yaw),
    look.y + dist * sp,
    look.z + dist * cp * Math.cos(orbit.yaw)
  );
  if (camera.position.y < 0.16) camera.position.y = 0.16;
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
  if (!split) {
    var parked = new THREE.Vector3(view.downrange || 0, -built.groundY, 0);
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
      group.position.set(wx - cmY * s, wz - cmY * c, 0);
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
  var anchorGroup = noseGroup;
  var anchorY = built.cg;
  if (split && view.chuteOnNose) {
    anchorGroup = noseGroup;
    anchorY = jointY;
  } else if (split) {
    anchorGroup = bodyGroup;
    anchorY = jointY;
  }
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

  if (built.rod) {
    var axis = new THREE.Vector3(built.rod.axis[0], built.rod.axis[1], built.rod.axis[2]).normalize();
    var base = new THREE.Vector3(
      built.rod.base[0] + (built.downrange || 0),
      built.rod.base[1] - built.groundY,
      built.rod.base[2]
    );
    rodMesh.position.copy(base).addScaledVector(axis, built.rod.length / 2);
    rodMesh.quaternion.setFromUnitVectors(UP, axis);
    rodMesh.scale.set(built.rod.radius, built.rod.length, built.rod.radius);
    rodMesh.visible = true;
  } else {
    rodMesh.visible = false;
  }

  var look;
  var extra = Math.min(40, Math.max(0, (view.altitude || 0) - 1.2) * 0.11);
  if (!split) {
    look = new THREE.Vector3(
      bodyGroup.position.x + built.centerY * Math.sin(view.theta || 0),
      bodyGroup.position.y + built.centerY * Math.cos(view.theta || 0),
      0
    );
  } else {
    look = new THREE.Vector3((view.noseX + view.bodyX) / 2, (view.noseZ + view.bodyZ) / 2, 0);
    extra += Math.hypot(view.noseX - view.bodyX, view.noseZ - view.bodyZ) * 0.7;
  }
  var dist = st.orbit.dist + extra;
  placeCamera(st.orbit, look, dist);

  sun.position.copy(bodyGroup.position).addScaledVector(skyMat.uniforms.uSun.value, 36);
  sun.target.position.copy(look);
  sun.target.updateMatrixWorld();

  var samples = st.flight && st.flight.samples ? st.flight.samples : [];
  var pts = [];
  var stride = Math.max(1, Math.floor(samples.length / 480));
  for (var i = 0; i < samples.length; i += stride) {
    var s = samples[i];
    if (s.t > st.playTime + 1e-3) break;
    pts.push(s.x, s.z - built.contactY, 0);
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
