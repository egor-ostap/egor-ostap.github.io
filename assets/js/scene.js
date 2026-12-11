/* ==========================================================================
   Caret — the real-time 3D layer

   One instanced mesh of rounded blocks, drawn in WebGL on a fixed canvas
   above the page. Block 0 is the caret: it stands wherever the page is
   being written (after a headline, at the end of a typed answer, inside the
   form). The other blocks are what it has built in each section: a shape
   per service, a staircase, a wall of scope, crop marks, stacks, a question
   mark. They all emerge from the caret and collapse back into it.

   World units are CSS pixels: the camera sits so that the z = 0 plane maps
   exactly onto the viewport, which lets a block sit precisely in a slot in
   the DOM typography. Lighting is a hard key light with a real shadow map
   that falls on a transparent catcher, so blocks cast shadows on the page.
   ========================================================================== */
(function () {
  'use strict';

  var App = window.CaretApp;
  var T = window.THREE;
  var canvas = document.getElementById('stage');
  if (!App) return;
  if (!T || !canvas) { App.setWebGL(false); return; }

  var renderer;
  try {
    renderer = new T.WebGLRenderer({ canvas: canvas, antialias: true, alpha: true, powerPreference: 'high-performance' });
  } catch (err) {
    App.setWebGL(false);
    return;
  }

  var clamp = function (v, a, b) { return v < a ? a : v > b ? b : v; };
  var lerp = function (a, b, t) { return a + (b - a) * t; };
  var lowPower = (navigator.hardwareConcurrency || 8) <= 4 || /Mobi|Android/i.test(navigator.userAgent);

  /* ---------- renderer, camera, light ---------- */
  renderer.setClearColor(0x000000, 0);
  renderer.outputColorSpace = T.SRGBColorSpace;
  renderer.toneMapping = T.NeutralToneMapping;
  renderer.toneMappingExposure = 1.0;
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = T.PCFShadowMap;
  // Phones redraw the shadow map every other frame; a one-frame shadow lag is invisible.
  if (lowPower) renderer.shadowMap.autoUpdate = false;

  var scene = new T.Scene();
  var camera = new T.PerspectiveCamera(30, 1, 40, 6000);
  var VW = 1, VH = 1;
  var WALL_Z = -46;   // the "page" plane that receives shadows

  var PAL = {
    cobalt: new T.Color('#2A41FF'),
    sun: new T.Color('#FFC700'),
    vermilion: new T.Color('#FF4B1F'),
    emerald: new T.Color('#00B86B'),
    pink: new T.Color('#FF4D9E'),
    ink: new T.Color('#100E1F'),
    paper: new T.Color('#F5F0E6')
  };

  scene.add(new T.HemisphereLight(0xffffff, 0x8f8aa8, 0.5));

  var key = new T.DirectionalLight(0xffffff, 2.5);
  key.castShadow = true;
  key.shadow.mapSize.set(lowPower ? 1024 : 2048, lowPower ? 1024 : 2048);
  key.shadow.bias = -0.0004;
  key.shadow.normalBias = 0.9;
  key.shadow.radius = 2.2;
  scene.add(key);
  scene.add(key.target);

  var fill = new T.DirectionalLight(0xffe9d6, 0.45);
  fill.position.set(900, -260, 700);
  scene.add(fill);

  // a small procedural studio for reflections: overhead softbox, left window, warm right wall
  function makeEnv() {
    var s = new T.Scene();
    var room = new T.Mesh(
      new T.BoxGeometry(20, 20, 20),
      new T.MeshBasicMaterial({ color: new T.Color(0.4, 0.41, 0.48), side: T.BackSide, toneMapped: false })
    );
    s.add(room);
    var panel = function (w, h, x, y, z, rx, ry, rgb) {
      var m = new T.Mesh(
        new T.PlaneGeometry(w, h),
        new T.MeshBasicMaterial({ color: new T.Color(rgb[0], rgb[1], rgb[2]), side: T.DoubleSide, toneMapped: false })
      );
      m.position.set(x, y, z);
      m.rotation.set(rx, ry, 0);
      s.add(m);
    };
    panel(9, 9, 0, 9, 0, Math.PI / 2, 0, [7, 7, 7]);
    panel(7, 9, -9, 1, 2, 0, Math.PI / 2, [4.6, 4.6, 4.9]);
    panel(6, 8, 9, 0, 1, 0, -Math.PI / 2, [2.4, 2.0, 1.6]);
    panel(8, 5, 0, 1, 9, 0, Math.PI, [2.0, 2.0, 2.2]);
    panel(12, 12, 0, -9, 0, -Math.PI / 2, 0, [0.7, 0.66, 0.62]);
    var pmrem = new T.PMREMGenerator(renderer);
    var tex = pmrem.fromScene(s, 0.03).texture;
    pmrem.dispose();
    s.traverse(function (o) { if (o.isMesh) { o.geometry.dispose(); o.material.dispose(); } });
    return tex;
  }
  scene.environment = makeEnv();
  scene.environmentIntensity = 0.55;

  var catcher = new T.Mesh(
    new T.PlaneGeometry(1, 1),
    new T.ShadowMaterial({ color: 0x0b0920, opacity: 0.3, depthWrite: false })
  );
  catcher.position.z = WALL_Z;
  catcher.receiveShadow = true;
  catcher.renderOrder = -1;
  scene.add(catcher);

  /* ---------- the blocks ---------- */
  var MAX = 176;      // total instances
  var BODY_COUNT = 61; // formations use blocks 0..60; 61..151 stay unused
  var DUST0 = 152;    // instances from here up are dust particles

  var geo = new T.BoxGeometry(2, 2, 2, 8, 8, 8);
  var mat = new T.MeshPhysicalMaterial({ color: 0xffffff, roughness: 0.3, metalness: 0, clearcoat: 0.9, clearcoatRoughness: 0.14 });

  // Rounded box in the vertex shader. The instance matrix carries the block's
  // half extents as scale; we read them back and remap the unit cube so the
  // corner radius is a fixed fraction of the block, whatever its proportions.
  mat.onBeforeCompile = function (shader) {
    shader.vertexShader = shader.vertexShader
      .replace('#include <common>', '#include <common>\n' +
        '// caret: rounded box, constant corner radius per instance\n')
      .replace('#include <beginnormal_vertex>',
        'vec3 h = max(vec3(length(instanceMatrix[0].xyz), length(instanceMatrix[1].xyz), length(instanceMatrix[2].xyz)), vec3(0.0005));\n' +
        'float rr = min(h.x, min(h.y, h.z)) * 0.24;\n' +
        'vec3 inner = h - rr;\n' +
        'vec3 tt = abs(position) * 2.0;\n' +
        'vec3 q = sign(position) * (min(tt, 1.0) * inner + max(tt - 1.0, 0.0) * rr);\n' +
        'vec3 cc = clamp(q, -inner, inner);\n' +
        'vec3 dd = q - cc;\n' +
        'float dl = length(dd);\n' +
        'vec3 caretN = dl > 1e-5 ? dd / dl : normal;\n' +
        'vec3 caretPos = cc + caretN * rr;\n' +
        'vec3 objectNormal = caretN;\n')
      .replace('#include <begin_vertex>', 'vec3 transformed = caretPos / h;');
  };

  var mesh = new T.InstancedMesh(geo, mat, MAX);
  mesh.instanceMatrix.setUsage(T.DynamicDrawUsage);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.frustumCulled = false;
  mesh.count = BODY_COUNT;
  scene.add(mesh);

  // The basketball is the one rounded object: a low-poly sphere built from a
  // PlaneGeometry grid, with black seam boxes, so it does not read as another
  // red cube on the carousel.
  var ballGroup = new T.Group();
  var ballGeo = new T.PlaneGeometry(1, 1, 24, 16);
  (function () {
    var pos = ballGeo.attributes.position, nor = ballGeo.attributes.normal;
    var segX = 24, segY = 16;
    for (var i = 0; i < pos.count; i++) {
      var u = (i % (segX + 1)) / segX;
      var v = Math.floor(i / (segX + 1)) / segY;
      var theta = u * Math.PI * 2, phi = v * Math.PI;
      var x = Math.sin(phi) * Math.cos(theta);
      var y = Math.cos(phi);
      var z = Math.sin(phi) * Math.sin(theta);
      pos.setXYZ(i, x, y, z);
      nor.setXYZ(i, x, y, z);
    }
    pos.needsUpdate = true;
    nor.needsUpdate = true;
    ballGeo.computeBoundingSphere();
  })();
  var ballMat = new T.MeshPhysicalMaterial({
    color: new T.Color('#FF4B1F'), roughness: 0.48, metalness: 0,
    clearcoat: 0.5, clearcoatRoughness: 0.2, envMapIntensity: 0.4, side: T.DoubleSide
  });
  var ball = new T.Mesh(ballGeo, ballMat);
  ball.castShadow = true;
  ball.receiveShadow = true;
  ballGroup.add(ball);
  var seamMat = new T.MeshPhysicalMaterial({
    color: new T.Color('#100E1F'), roughness: 0.45, metalness: 0,
    clearcoat: 0.4, clearcoatRoughness: 0.2
  });
  // All seams live in one instanced draw call instead of 24 separate meshes.
  var seamMesh = new T.InstancedMesh(new T.BoxGeometry(1, 1, 1), seamMat, 24);
  seamMesh.castShadow = true;
  seamMesh.receiveShadow = true;
  seamMesh.frustumCulled = false;
  var seamM = new T.Matrix4(), seamQ = new T.Quaternion(), seamE = new T.Euler();
  var seamP = new T.Vector3(), seamS = new T.Vector3();
  var seamI = 0;
  function seamPart(x, y, z, rx, ry, rz, sx, sy, sz) {
    seamE.set(rx, ry, rz);
    seamQ.setFromEuler(seamE);
    seamP.set(x, y, z);
    seamS.set(sx, sy, sz);
    seamM.compose(seamP, seamQ, seamS);
    seamMesh.setMatrixAt(seamI++, seamM);
  }
  function seamRing(plane) {
    for (var k = 0; k < 12; k++) {
      var a = (k / 12) * Math.PI * 2;
      if (plane === 'xy') {
        seamPart(Math.cos(a) * 1.01, Math.sin(a) * 1.01, 0, 0, 0, a + Math.PI / 2, 0.5, 0.05, 0.05);
      } else if (plane === 'xz') {
        seamPart(Math.cos(a) * 1.01, 0, Math.sin(a) * 1.01, 0, a, 0, 0.05, 0.05, 0.5);
      } else {
        seamPart(0, Math.cos(a) * 1.01, Math.sin(a) * 1.01, a + Math.PI / 2, 0, 0, 0.05, 0.5, 0.05);
      }
    }
  }
  seamRing('xy');
  seamRing('yz');
  seamMesh.instanceMatrix.needsUpdate = true;
  ballGroup.add(seamMesh);
  ballGroup.visible = false;
  ballGroup.scale.setScalar(0.001);
  scene.add(ballGroup);

  var eul = new T.Euler();
  var m4 = new T.Matrix4();
  var qA = new T.Quaternion(), qB = new T.Quaternion();
  var AXIS_Y = new T.Vector3(0, 1, 0);
  var v3 = new T.Vector3();
  var ZERO = new T.Vector3(0.001, 0.001, 0.001);
  var ballOn = false;
  var ballOff = new T.Vector3();

  function Block(i) {
    this.i = i;
    this.p = new T.Vector3(); this.v = new T.Vector3(); this.tp = new T.Vector3();
    this.h = new T.Vector3(0.001, 0.001, 0.001); this.hv = new T.Vector3(); this.th = new T.Vector3(0.001, 0.001, 0.001);
    this.q = new T.Quaternion(); this.tq = new T.Quaternion();
    this.c = new T.Color('#FFC700'); this.tc = new T.Color('#FFC700');
    this.k = 170; this.cdamp = 17; this.kh = 430; this.ch = 31; this.rk = 10;
    this.spin = 0; this.spinV = 0;
    this.used = false; this.want = false; this.wait = 0;
    this.instant = false;
    this.gone = false;        // wall: already deleted, so it only pops once
    this.life = 0; this.max = 1; this.size = 6;   // dust
    this.blink = false; this.typing = false;
  }
  var blocks = [];
  for (var bi = 0; bi < MAX; bi++) blocks.push(new Block(bi));
  var b0 = blocks[0];
  var dust = blocks.slice(DUST0);
  var dustNext = 0;

  function compose(b) {
    qA.copy(b.q);
    if (b.spin) qA.multiply(qB.setFromAxisAngle(AXIS_Y, b.spin));
    m4.compose(b.p, qA, b.h);
    mesh.setMatrixAt(b.i, m4);
    mesh.setColorAt(b.i, b.c);
  }

  function stepBlock(b, dt, snap) {
    if (snap) {
      b.p.copy(b.tp); b.v.set(0, 0, 0);
      b.h.copy(b.th); b.hv.set(0, 0, 0);
      b.q.copy(b.tq); b.c.copy(b.tc);
    } else {
      var n = dt > 0.022 ? 2 : 1, h = dt / n;
      for (var s = 0; s < n; s++) {
        b.v.x += ((b.tp.x - b.p.x) * b.k - b.v.x * b.cdamp) * h;
        b.v.y += ((b.tp.y - b.p.y) * b.k - b.v.y * b.cdamp) * h;
        b.v.z += ((b.tp.z - b.p.z) * b.k - b.v.z * b.cdamp) * h;
        b.p.addScaledVector(b.v, h);
        b.hv.x += ((b.th.x - b.h.x) * b.kh - b.hv.x * b.ch) * h;
        b.hv.y += ((b.th.y - b.h.y) * b.kh - b.hv.y * b.ch) * h;
        b.hv.z += ((b.th.z - b.h.z) * b.kh - b.hv.z * b.ch) * h;
        b.h.addScaledVector(b.hv, h);
      }
      if (b.h.x < 0.001) { b.h.x = 0.001; b.hv.x = 0; }
      if (b.h.y < 0.001) { b.h.y = 0.001; b.hv.y = 0; }
      if (b.h.z < 0.001) { b.h.z = 0.001; b.hv.z = 0; }
      b.c.lerp(b.tc, 1 - Math.exp(-dt * 10));
      b.q.slerp(b.tq, 1 - Math.exp(-dt * b.rk));
    }
    if (b.spin !== 0 || b.spinV !== 0) {
      b.spin += b.spinV * dt;
      b.spinV *= Math.exp(-dt * 4.5);
      if (Math.abs(b.spinV) < 0.4) {
        // come to rest on the nearest half turn, which is the same pose for a box
        var rest = Math.round(b.spin / Math.PI) * Math.PI;
        b.spin += (rest - b.spin) * (1 - Math.exp(-dt * 14));
        if (Math.abs(rest - b.spin) < 0.003) { b.spin = 0; b.spinV = 0; }
      }
    }
    compose(b);
  }

  /* ---------- dust: little cubes that pop off when something lands or is deleted ---------- */
  function spawnDust(x, y, z, color, count, power) {
    for (var k = 0; k < count; k++) {
      var d = dust[dustNext];
      dustNext = (dustNext + 1) % dust.length;
      var a = Math.random() * Math.PI * 2, sp = power * (0.35 + Math.random() * 0.65);
      d.p.set(x - VW / 2, VH / 2 - y, z);
      d.v.set(Math.cos(a) * sp, Math.abs(Math.sin(a)) * sp * 0.9 + power * 0.25, (Math.random() - 0.3) * sp * 0.5);
      d.max = d.life = 0.3 + Math.random() * 0.32;
      d.size = 5 + Math.random() * 7;
      d.c.copy(color); d.tc.copy(color);
      d.spinV = (Math.random() - 0.5) * 34;
    }
  }
  function stepDust(d, dt) {
    if (d.life <= 0) return;
    d.life -= dt;
    if (d.life <= 0) { d.h.copy(ZERO); compose(d); return; }
    d.v.y -= 1500 * dt;
    d.p.addScaledVector(d.v, dt);
    var s = d.size * 0.5 * Math.sqrt(d.life / d.max);
    d.h.set(s, s, s);
    d.spin += d.spinV * dt;
    compose(d);
  }

  /* ---------- placement helpers (screen px, y down) ---------- */
  function put(b, x, y, z, w, h, d, col, yaw, pitch, roll) {
    b.tp.set(x - VW / 2, VH / 2 - y, z);
    b.th.set(Math.max(0.001, w / 2), Math.max(0.001, h / 2), Math.max(0.001, d / 2));
    b.tc.copy(col);
    eul.set(pitch || 0, yaw || 0, roll || 0, 'YXZ');
    b.tq.setFromEuler(eul);
    b.want = true;
  }
  function hide(b) { b.th.copy(ZERO); b.want = false; }

  // a formation can be rotated as a whole around its origin
  var gQ = new T.Quaternion(), gOx = 0, gOy = 0;
  function setGroup(ox, oy, yaw, pitch) {
    eul.set(pitch, yaw, 0, 'YXZ');
    gQ.setFromEuler(eul);
    gOx = ox; gOy = oy;
  }
  function putG(b, lx, ly, lz, w, h, d, col, yaw, pitch, roll) {
    v3.set(lx, ly, lz).applyQuaternion(gQ);
    put(b, gOx + v3.x, gOy - v3.y, v3.z, w, h, d, col);
    eul.set(pitch || 0, yaw || 0, roll || 0, 'YXZ');
    b.tq.copy(gQ).multiply(qB.setFromEuler(eul));
  }

  /* ---------- the caret ---------- */
  var K_TIGHT = 620, C_TIGHT = 36, K_HOP = 52, C_HOP = 10.5;
  var hop = { on: false, t: 0, dur: 0.5, h: 0 };

  function setCaret(box, t, yaw, pitch, motion, px, py) {
    if (!box || box.visible === false) { hide(b0); return; }
    var depth = box.depth || box.w * 0.62;
    var y = (yaw == null ? 0.4 : yaw), p = (pitch == null ? 0.2 : pitch);
    if (motion) { y += Math.sin(t * 0.8) * 0.06 + (px - 0.5) * 0.5; p += (py - 0.5) * 0.3; }
    // keep the block's projection centred in its slot when it is turned
    b0.tp.set(box.x + box.w / 2 + (depth / 2) * Math.sin(y) - VW / 2, VH / 2 - (box.y + box.h / 2), 0);
    b0.th.set(box.w / 2, box.h / 2, depth / 2);
    b0.tc.copy(PAL[box.color] || PAL.sun);
    eul.set(p, y, 0, 'YXZ');
    b0.tq.setFromEuler(eul);
    b0.blink = !!box.blink; b0.typing = !!box.typing;
    b0.want = true;
  }
  function caretAt(x, y, z, w, h, d, col, yaw, pitch, blink) {
    b0.tp.set(x - VW / 2, VH / 2 - y, z);
    b0.th.set(w / 2, h / 2, d / 2);
    b0.tc.copy(col);
    eul.set(pitch, yaw, 0, 'YXZ');
    b0.tq.setFromEuler(eul);
    b0.blink = !!blink; b0.typing = false;
    b0.want = true;
  }

  /* ---------- a frame around the hero portrait ---------- */
  function framePortrait(t, motion) {
    var r = App.frame('portrait');
    if (r.w <= 0) return;
    var tk = clamp(r.w * 0.028, 10, 19), L = clamp(r.w * 0.19, 62, 112);
    var m = tk * 1.5 + (motion ? Math.sin(t * 1.3) * 2 : 0);
    var d = tk * 1.8, B = blocks;
    var x0 = r.x - m, y0 = r.y - m, x1 = r.x + r.w + m, y1 = r.y + r.h + m;
    var lv = L - tk;
    put(B[1], x0 + L / 2, y0, 0, L, tk, d, PAL.cobalt);
    put(B[2], x0, y0 + tk + lv / 2, 0, tk, lv, d, PAL.cobalt);
    put(B[3], x1 - L / 2, y0, 0, L, tk, d, PAL.cobalt);
    put(B[4], x1, y0 + tk + lv / 2, 0, tk, lv, d, PAL.cobalt);
    put(B[5], x0 + L / 2, y1, 0, L, tk, d, PAL.cobalt);
    put(B[6], x0, y1 - tk - lv / 2, 0, tk, lv, d, PAL.cobalt);
    put(B[7], x1 - L / 2, y1, 0, L, tk, d, PAL.cobalt);
    put(B[8], x1, y1 - tk - lv / 2, 0, tk, lv, d, PAL.cobalt);
    var dotY = VW <= 960 ? y0 + tk * 1.35 : y0 - tk * 1.2;
    put(B[9], r.x + r.w / 2, dotY, 0, tk * 2.4, tk * 2.4, tk * 2.4, PAL.emerald, 0, 0, 0.785);
  }

  /* ---------- 00 hero ---------- */
  function fHero(t, st, motion, px, py) {
    setCaret(App.caret(), t, 0.44, 0.22, motion, px, py);
    framePortrait(t, motion);
  }

  /* ---------- 01 what I do: six shapes ---------- */
  function sAI(t, u) {
    var B = blocks, cols = [PAL.vermilion, PAL.cobalt, PAL.pink, PAL.emerald, PAL.sun, PAL.paper];
    putG(B[1], 0, 0, 0, 0.62 * u, 0.62 * u, 0.62 * u, PAL.paper, t * 0.2);
    for (var i = 0; i < 6; i++) {
      var a = t * 0.7 + i * Math.PI / 3;
      putG(B[2 + i], Math.cos(a) * 0.88 * u, Math.sin(a) * 0.56 * u, 0.06 * u * Math.sin(a * 2), 0.2 * u, 0.2 * u, 0.2 * u, cols[i], a * 1.1);
    }
    putG(B[8], 0, 0.62 * u, 0, 0.18 * u, 0.18 * u, 0.18 * u, PAL.sun, t * 0.9);
  }

  function sBackend(t, u) {
    var B = blocks, cols = [PAL.paper, PAL.paper, PAL.cobalt, PAL.paper];
    for (var k = 0; k < 4; k++) {
      putG(B[1 + k], 0, (-0.48 + k * 0.3) * u, 0, 1.42 * u, 0.16 * u, 0.9 * u, cols[k]);
      putG(B[5 + k], 0.58 * u, (-0.48 + k * 0.3) * u, 0.12 * u, 0.09 * u, 0.09 * u, 0.09 * u, k === 2 ? PAL.sun : PAL.emerald, 0, 0, 0.785);
    }
    putG(B[9], 0, 0.78 * u, 0, 0.3 * u, 0.15 * u, 0.3 * u, PAL.sun);
  }

  function sBots(t, u) {
    var B = blocks, cols = [PAL.cobalt, PAL.vermilion, PAL.sun];
    putG(B[1], 0, 0.12 * u, 0, 1.36 * u, 0.82 * u, 0.12 * u, PAL.paper);
    putG(B[2], -0.46 * u, -0.34 * u, 0, 0.34 * u, 0.28 * u, 0.12 * u, PAL.paper, 0.55);
    for (var i = 0; i < 3; i++) {
      putG(B[3 + i], (-0.32 + i * 0.32) * u, 0.12 * u, 0.1 * u, 0.15 * u, 0.15 * u, 0.15 * u, cols[i], 0);
    }
    putG(B[6], 0.72 * u, 0.46 * u, 0, 0.17 * u, 0.5 * u, 0.17 * u, PAL.sun, 0);
  }

  function sAutomation(t, u) {
    var B = blocks, cols = [PAL.vermilion, PAL.cobalt, PAL.pink, PAL.emerald];
    putG(B[1], 0, 0, 0, 0.5 * u, 0.5 * u, 0.5 * u, PAL.paper, t * 0.5);
    for (var i = 0; i < 8; i++) {
      var a = t * 0.85 + i * Math.PI / 4;
      putG(B[2 + i], Math.cos(a) * 0.78 * u, Math.sin(a) * 0.78 * u, 0.03 * u * Math.sin(a * 2), 0.18 * u, 0.18 * u, 0.18 * u, cols[i % 4], a * 1.4);
    }
  }

  function sIntegrations(t, u) {
    var B = blocks;
    for (var i = 0; i < 3; i++) {
      putG(B[1 + i], (-0.95 + (i % 2) * 0.2) * u, (i - 1) * 0.34 * u, 0, 0.34 * u, 0.34 * u, 0.34 * u, PAL.cobalt, 0.2);
      putG(B[4 + i], (0.95 - (i % 2) * 0.2) * u, (i - 1) * 0.34 * u, 0, 0.34 * u, 0.34 * u, 0.34 * u, PAL.vermilion, -0.2);
    }
    for (var k = 0; k < 4; k++) {
      putG(B[7 + k], (-0.45 + k * 0.3) * u, 0.02 * u * Math.sin(t * 2 + k), 0, 0.2 * u, 0.2 * u, 0.2 * u, k % 2 ? PAL.sun : PAL.pink, k * 0.2);
    }
  }

  function sData(t, u) {
    var B = blocks, hs = [0.3, 0.58, 0.42, 0.82, 0.62], cols = [PAL.cobalt, PAL.vermilion, PAL.pink, PAL.emerald, PAL.sun];
    putG(B[1], 0, -0.54 * u, 0, 1.56 * u, 0.08 * u, 0.82 * u, PAL.paper);
    for (var i = 0; i < 5; i++) {
      putG(B[2 + i], (-0.56 + i * 0.28) * u, (-0.5 + hs[i] / 2) * u, 0, 0.16 * u, hs[i] * u, 0.5 * u, cols[i]);
    }
    putG(B[7], 0.62 * u, 0.56 * u, 0, 0.3 * u, 0.3 * u, 0.3 * u, PAL.sun, t * 0.8);
  }

  var SHAPES = [sAI, sBackend, sBots, sAutomation, sIntegrations, sData];

  function fBuild(t, st, motion, px, py) {
    setCaret(App.caret(), t, 0.34, 0.16, motion, px, py);
    if (st.phase !== 'work') return;
    var r = App.stage('capabilities');
    if (r.w <= 0) return;
    var u = Math.min(r.w, r.h * 1.12) / 2 * (r.h < 240 ? 0.84 : 1);
    setGroup(r.x + r.w / 2, r.y + r.h / 2,
      -0.52 + (motion ? (px - 0.5) * 0.3 + Math.sin(t * 0.45) * 0.05 : 0),
      0.3 + (motion ? (py - 0.5) * 0.16 : 0));
    SHAPES[st.capability](t, u);
  }

  /* ---------- 01b about: a carousel of favourite things ---------- */
  // [dx, dy, dz, w, h, d, color, yaw, pitch, roll] in units, y from the plinth top
  var ABOUT = [
    [ // basketball: a separate sphere mesh, positioned in fAbout
    ],
    [ // skateboard
      [0, 0.14, 0, 0.6, 0.07, 0.16, PAL.vermilion],
      [-0.31, 0.155, 0, 0.13, 0.06, 0.14, PAL.vermilion, 0, 0, 0.32],
      [0.31, 0.155, 0, 0.13, 0.06, 0.14, PAL.vermilion, 0, 0, -0.32],
      [-0.18, 0.045, 0, 0.07, 0.09, 0.12, PAL.ink],
      [0.18, 0.045, 0, 0.07, 0.09, 0.12, PAL.ink]
    ],
    [ // music note
      [0, 0.3, 0, 0.06, 0.5, 0.06, PAL.cobalt],
      [-0.08, 0.08, 0, 0.2, 0.16, 0.1, PAL.cobalt],
      [0.1, 0.5, 0, 0.2, 0.08, 0.08, PAL.cobalt, 0, 0, -0.5]
    ],
    [ // sun
      [0, 0.3, 0, 0.36, 0.36, 0.12, PAL.sun],
      [-0.3, 0.3, 0, 0.08, 0.08, 0.08, PAL.sun, 0, 0, 0.785],
      [0.3, 0.3, 0, 0.08, 0.08, 0.08, PAL.sun, 0, 0, 0.785],
      [0, 0.6, 0, 0.08, 0.08, 0.08, PAL.sun, 0, 0, 0.785],
      [0, 0.0, 0, 0.08, 0.08, 0.08, PAL.sun, 0, 0, 0.785],
      [-0.22, 0.52, 0, 0.08, 0.08, 0.08, PAL.sun],
      [0.22, 0.52, 0, 0.08, 0.08, 0.08, PAL.sun],
      [-0.22, 0.08, 0, 0.08, 0.08, 0.08, PAL.sun],
      [0.22, 0.08, 0, 0.08, 0.08, 0.08, PAL.sun]
    ],
    [ // clapperboard
      [0, 0.14, 0, 0.42, 0.32, 0.04, PAL.ink],
      [0, 0.13, 0.03, 0.3, 0.18, 0.02, PAL.paper],
      [-0.08, 0.17, 0.045, 0.1, 0.02, 0.01, PAL.ink],
      [0.04, 0.17, 0.045, 0.16, 0.02, 0.01, PAL.ink],
      [-0.06, 0.11, 0.045, 0.14, 0.02, 0.01, PAL.ink],
      [0.04, 0.07, 0.045, 0.18, 0.02, 0.01, PAL.ink],
      [0, 0.33, 0, 0.46, 0.08, 0.06, PAL.ink],
      [0, 0.4, 0, 0.46, 0.06, 0.06, PAL.ink, 0, 0, 0.06],
      [-0.18, 0.33, 0.035, 0.07, 0.07, 0.02, PAL.paper, 0, 0, 0.6],
      [-0.06, 0.33, 0.035, 0.07, 0.07, 0.02, PAL.paper, 0, 0, 0.6],
      [0.06, 0.33, 0.035, 0.07, 0.07, 0.02, PAL.paper, 0, 0, 0.6],
      [0.18, 0.33, 0.035, 0.07, 0.07, 0.02, PAL.paper, 0, 0, 0.6],
      [-0.18, 0.4, 0.035, 0.07, 0.07, 0.02, PAL.paper, 0, 0, 0.6],
      [-0.06, 0.4, 0.035, 0.07, 0.07, 0.02, PAL.paper, 0, 0, 0.6],
      [0.06, 0.4, 0.035, 0.07, 0.07, 0.02, PAL.paper, 0, 0, 0.6],
      [0.18, 0.4, 0.035, 0.07, 0.07, 0.02, PAL.paper, 0, 0, 0.6],
      [0, 0.3, 0.02, 0.06, 0.06, 0.06, PAL.sun],
      [-0.28, 0.02, 0, 0.06, 0.16, 0.04, PAL.paper]
    ],
    [ // rocket
      [0, 0.2, 0, 0.16, 0.4, 0.16, PAL.paper],
      [0, 0.45, 0, 0.16, 0.12, 0.16, PAL.cobalt],
      [-0.14, 0.1, 0, 0.07, 0.2, 0.12, PAL.cobalt],
      [0.14, 0.1, 0, 0.07, 0.2, 0.12, PAL.cobalt],
      [0, 0.3, 0.09, 0.08, 0.08, 0.03, PAL.cobalt],
      [0, -0.04, 0, 0.12, 0.1, 0.12, PAL.sun],
      [0, -0.07, 0, 0.06, 0.06, 0.06, PAL.vermilion]
    ]
  ];
  var ABOUT_A = [Math.PI / 3, Math.PI * 2 / 3, Math.PI, -Math.PI / 3, -Math.PI / 2, 0];

  function aboutPart(b, ox, oy, oz, yaw, p, u) {
    var c = Math.cos(yaw), s = Math.sin(yaw);
    putG(b,
      ox + (p[0] * c + p[2] * s) * u,
      oy + p[1] * u,
      oz + (-p[0] * s + p[2] * c) * u,
      p[3] * u, p[4] * u, p[5] * u, p[6],
      yaw + (p[7] || 0), p[8] || 0, p[9] || 0);
  }

  function fAbout(t, st, motion, px, py) {
    setCaret(App.caret(), t, 0.36, 0.16, motion, px, py);
    if (st.phase !== 'work') return;
    var r = App.stage('about');
    if (r.w <= 0) return;
    var u = Math.min(r.w / 3.1, r.h / 1.5);
    var sway = motion ? Math.sin(t * 0.24) * 0.55 : 0.2;
    setGroup(r.x + r.w / 2, r.y + r.h / 2 + 0.29 * u,
      -0.12 + sway + (motion ? (px - 0.5) * 0.22 : 0),
      0.26 + (motion ? (py - 0.5) * 0.12 : 0));

    putG(blocks[1], 0, -0.02 * u, 0, 2.22 * u, 0.08 * u, 1.77 * u, PAL.cobalt);
    putG(blocks[2], 0, 0.06 * u, 0, 2.1 * u, 0.12 * u, 1.65 * u, PAL.paper);

    var n = 3, i, j, a, cx, cz, cy, oyaw;
    for (i = 0; i < 6; i++) {
      a = ABOUT_A[i];
      cx = Math.cos(a) * 0.8 * u;
      cz = Math.sin(a) * 0.52 * u;
      if (i === 4) cx -= 0.34 * u; // give the clapperboard room on the left
      cy = 0.12 * u + (motion ? 0.012 * u * (1 + Math.sin(t * 1.5 + i)) : 0);
      oyaw = motion ? Math.sin(t * 0.9 + i) * 0.06 : 0;
      if (i === 5) oyaw += 0.55; // turn the rocket so its fins face the viewer
      var oy = cy + (i === 5 ? 0.1 * u : 0);
      for (j = 0; j < ABOUT[i].length; j++) aboutPart(blocks[n++], cx, oy, cz, oyaw, ABOUT[i][j], u);
    }

    var a0 = ABOUT_A[0];
    var cx0 = Math.cos(a0) * 0.8 * u;
    var cz0 = Math.sin(a0) * 0.52 * u;
    var cy0 = 0.12 * u + (motion ? 0.012 * u * (1 + Math.sin(t * 1.5)) : 0);
    ballOff.set(cx0, cy0 + 0.17 * u - 0.06 * u, cz0);
    ballGroup.scale.setScalar(0.17 * u);
    ballGroup.visible = true;
    ballOn = true;
  }

  /* ---------- 03 projects: three live scenes inside the project frames ---------- */
  var projectsEl = document.getElementById('projects');
  var project3dOn = false;
  function setProject3d(on) {
    on = !!on;
    if (on === project3dOn) return;
    project3dOn = on;
    if (projectsEl) projectsEl.classList.toggle('is-3d', on);
  }

  var pokeSeen = [0, 0, 0], pokeAt = [-10, -10, -10];
  function projectPokeAge(i, t, motion, x, y, col) {
    var serial = (App.state.projectPoke && App.state.projectPoke[i]) || 0;
    if (serial !== pokeSeen[i]) {
      pokeSeen[i] = serial;
      pokeAt[i] = t;
      if (motion) spawnDust(x, y, 10, col, 8, 380);
    }
    return motion ? t - pokeAt[i] : -1;
  }
  function pokeWave(age, delay, dur) {
    var a = age - delay;
    if (a < 0 || a > dur) return 0;
    return Math.sin((a / dur) * Math.PI);
  }

  function projectGroup(r, t, st, motion, px, py, idx) {
    var u = Math.min(r.w / 3.2, r.h / 2.2);
    var sway = motion ? Math.sin(t * 0.32 + idx * 1.7) * 0.04 : 0;
    var tilt = motion ? Math.sin(t * 0.44 + idx) * 0.022 : 0;
    setGroup(
      r.x + r.w / 2,
      r.y + r.h / 2 + u * 0.08,
      -0.3 + sway + (motion ? (px - 0.5) * 0.22 : 0) + (st.project === idx ? 0.03 : 0),
      0.16 + tilt + (motion ? (py - 0.5) * 0.1 : 0)
    );
    return u;
  }

  function sceneGovernment(r, t, st, motion, px, py) {
    var u = projectGroup(r, t, st, motion, px, py, 0);
    var B = blocks;
    var inst = !(r.y + r.h > -80 && r.y < VH + 80);
    var age = projectPokeAge(0, t, motion, r.x + r.w / 2, r.y + r.h / 2, PAL.cobalt);
    var jolt = pokeWave(age, 0, 0.7) * 0.1 * u;
    var br = motion ? 1 + Math.sin(t * 1.3) * 0.008 : 1;
    var flagYaw = motion ? 0.15 + Math.sin(t * 2.2) * 0.12 : 0.15;
    var gy = -0.15 * u, i, j;
    putG(B[10], 0, -0.45 * u + gy + jolt, 0, 2.2 * u, 0.1 * u, 0.8 * u, PAL.paper);
    putG(B[11], 0, -0.53 * u + gy + jolt, 0.5 * u, 1.7 * u, 0.05 * u, 0.2 * u, PAL.paper);
    putG(B[12], 0, -0.58 * u + gy + jolt, 0.62 * u, 1.4 * u, 0.05 * u, 0.18 * u, PAL.paper);
    var colsX = [-0.72, -0.24, 0.24, 0.72];
    for (i = 0; i < 4; i++) {
      putG(B[13 + i], colsX[i] * u, -0.1 * u + gy + jolt, 0, 0.16 * u * br, 0.62 * u, 0.18 * u, PAL.paper);
    }
    putG(B[17], 0, 0.26 * u + gy + jolt, 0, 2.2 * u, 0.12 * u, 0.85 * u, PAL.cobalt);
    putG(B[18], 0, 0.38 * u + gy + jolt, 0, 2.0 * u, 0.12 * u, 0.8 * u, PAL.paper);
    putG(B[19], 0, 0.5 * u + gy + jolt, 0, 1.4 * u, 0.12 * u, 0.7 * u, PAL.paper);
    putG(B[20], 0, 0.62 * u + gy + jolt, 0, 0.8 * u, 0.12 * u, 0.6 * u, PAL.paper);
    putG(B[21], 0, 0.74 * u + gy + jolt, 0, 0.3 * u, 0.12 * u, 0.5 * u, PAL.paper);
    putG(B[22], 0, -0.36 * u + gy + jolt, 0.12 * u, 0.3 * u, 0.4 * u, 0.06 * u, PAL.ink);
    putG(B[23], 0, 0.95 * u + gy + jolt, 0, 0.05 * u, 0.32 * u, 0.05 * u, PAL.paper);
    putG(B[24], 0.16 * u, 1.0 * u + gy + jolt, 0, 0.28 * u, 0.16 * u, 0.04 * u, PAL.sun, flagYaw);
    for (j = 0; j < 15; j++) B[10 + j].instant = inst;
  }

  function sceneShield(r, t, st, motion, px, py) {
    var u = projectGroup(r, t, st, motion, px, py, 1);
    var B = blocks;
    var inst = !(r.y + r.h > -80 && r.y < VH + 80);
    var age = projectPokeAge(1, t, motion, r.x + r.w / 2, r.y + r.h / 2, PAL.pink);
    var jolt = pokeWave(age, 0, 0.7);
    var br = motion ? 1 + Math.sin(t * 1.5) * 0.008 : 1;
    var z = jolt * 0.12 * u, y = jolt * 0.03 * u;
    var rows = [[0.34, 1.2], [0.08, 1.0], [-0.18, 0.7], [-0.44, 0.4]];
    var i, j;
    for (i = 0; i < 4; i++) {
      putG(B[30 + i], 0, rows[i][0] * u + y, z, rows[i][1] * u * br, 0.26 * u * br, 0.2 * u, PAL.pink);
    }
    var cp = motion ? 1 + Math.sin(t * 2.1) * 0.03 : 1;
    putG(B[34], 0, -0.05 * u + y, 0.12 * u + z, 0.12 * u, 0.52 * u * cp, 0.06 * u, PAL.emerald);
    putG(B[35], 0, -0.05 * u + y, 0.13 * u + z, 0.4 * u, 0.12 * u * cp, 0.06 * u, PAL.emerald);
    for (j = 0; j < 6; j++) B[30 + j].instant = inst;
  }

  function sceneSteps(r, t, st, motion, px, py) {
    var u = projectGroup(r, t, st, motion, px, py, 2);
    var B = blocks;
    var inst = !(r.y + r.h > -80 && r.y < VH + 80);
    var age = projectPokeAge(2, t, motion, r.x + r.w / 2, r.y + r.h / 2, PAL.vermilion);
    var cycle = motion ? ((t * 0.18) % 2 + 2) % 2 : 0.42;
    var ph = cycle < 1 ? cycle : 2 - cycle;
    var pos = ph * 4, lit = Math.round(pos);
    var cols = [PAL.cobalt, PAL.emerald, PAL.cobalt, PAL.emerald, PAL.paper];
    var xs = [-0.9, -0.45, 0, 0.45, 0.9];
    var ys = [-0.4, -0.2, 0, 0.2, 0.4];
    var i, x, y;
    for (i = 0; i < 5; i++) {
      x = xs[i] * u;
      y = ys[i] * u + (motion ? Math.sin(t * 1.25 + i * 0.8) * 0.018 * u : 0) + pokeWave(age, i * 0.05, 0.62) * 0.2 * u;
      putG(B[36 + i], x, y, 0, 0.36 * u, 0.36 * u, 0.36 * u, i === lit ? PAL.paper : cols[i]);
    }
    var k = Math.min(3, Math.floor(pos));
    var f = pos - k;
    var rx = lerp(xs[k], xs[k + 1], f) * u;
    var ry = (lerp(ys[k], ys[k + 1], f) + 0.42 + Math.sin(f * Math.PI) * 0.22) * u;
    ry += pokeWave(age, 0.12, 0.6) * 0.24 * u;
    putG(B[41], rx, ry, 0.12 * u, 0.22 * u, 0.22 * u, 0.22 * u, PAL.vermilion, t * 2.6 + f * 1.2);
    for (var j = 0; j < 6; j++) B[36 + j].instant = inst;
  }

  function fProjects(t, st, motion, px, py) {
    setCaret(App.caret(), t, 0.34, 0.14, motion, px, py);
    if (st.phase !== 'work') { setProject3d(false); return; }
    setProject3d(true);
    for (var i = 0; i < 3; i++) {
      var s = App.stage('project-' + i);
      if (!s || s.w <= 0) continue;
      if (i === 0) sceneGovernment(s, t, st, motion, px, py);
      else if (i === 1) sceneShield(s, t, st, motion, px, py);
      else sceneSteps(s, t, st, motion, px, py);
    }
  }

  /* ---------- 05 principles: the scope wall ---------- */
  var WCOL = [PAL.cobalt, PAL.vermilion, PAL.sun, PAL.emerald, PAL.paper];
  var wallOrders = {};
  function wallOrder(cols, rows) {
    var key = cols + 'x' + rows;
    if (wallOrders[key]) return wallOrders[key];
    var o = [];
    for (var r = 0; r < rows; r++) for (var c = 0; c < cols; c++) o.push(r % 2 === 0 ? [c, r] : [cols - 1 - c, r]);
    return (wallOrders[key] = o);
  }
  var lastPop = 0;

  function fWhy(t, st, motion, px, py) {
    if (st.phase === 'land') { setCaret(App.caret(), t, 0.4, 0.2, motion, px, py); return; }
    var w = st.wall, r = App.stage('wall');
    if (r.w <= 0) return;
    var cols = r.w < 560 ? 6 : 10, rows = 6, total = cols * rows;
    var s = Math.min(r.w / (cols + 0.7), (r.h - 22) / (rows + 0.7)), pitch = s * 1.16;
    var cx = r.x + r.w / 2, cy = r.y + (r.h - 22) / 2;
    var ox = cx - (cols - 1) * pitch / 2, oy = cy - (rows - 1) * pitch / 2;
    var order = wallOrder(cols, rows);
    var kept = cols === 10 ? [23, 24, 25] : [13, 14, 15];
    var extras = cols === 10 ? [52, 53, 54, 55, 56] : [31, 32, 33, 34, 35];
    var tidy = w.p > 0.9;
    var sp = Math.min(total, w.p / 0.86 * total);
    var yaw = motion ? -0.16 + (px - 0.5) * 0.3 : -0.16;
    var k, ki, ei;

    for (k = 0; k < total; k++) {
      var b = blocks[1 + k], cell = order[k];
      var x = ox + cell[0] * pitch, y = oy + cell[1] * pitch;
      var col = WCOL[(cell[0] * 2 + cell[1] * 3) % 5];
      ki = kept.indexOf(k); ei = extras.indexOf(k);
      var gone = (ki < 0 && ei < 0 && sp > k + 0.4) || (ei >= 0 && ei < 5 - w.extras);
      if (gone) {
        if (!b.gone) {
          b.gone = true;
          b.spinV = 16;
          if (motion) spawnDust(x, y, 10, col, 2, 250);
        }
        hide(b);
        continue;
      }
      b.gone = false;
      if (tidy) {
        if (ki >= 0) { x = cx + (ki - 1) * pitch * 1.2; y = cy - pitch * 0.7; col = PAL.paper; }
        else if (ei >= 0) { x = cx + (ei - 2) * pitch * 1.08; y = cy + pitch * 0.75; col = WCOL[(ei * 2 + 1) % 5]; }
      }
      put(b, x, y, 0, s, s, s * 0.55, col, yaw, 0.06);
    }

    if (w.popSerial !== lastPop) {
      lastPop = w.popSerial;
      var e = extras[w.popIndex];
      if (e != null && motion) spawnDust(ox + order[e][0] * pitch, oy + order[e][1] * pitch, 10, PAL.vermilion, 8, 380);
    }

    if (w.p >= 0.97) {
      caretAt(cx + 2 * pitch * 1.2 + s * 0.1, cy - pitch * 0.7, 0, s, s, s * 0.55, PAL.paper, yaw, 0.06, true);
    } else {
      var i0 = clamp(Math.floor(sp), 0, total - 1), f = clamp(sp - i0, 0, 1);
      var a = order[i0], c2 = order[Math.min(total - 1, i0 + 1)];
      caretAt(lerp(ox + a[0] * pitch, ox + c2[0] * pitch, f), lerp(oy + a[1] * pitch, oy + c2[1] * pitch, f), s * 0.42, s, s, s * 0.55, PAL.paper, yaw, 0.06, false);
    }
  }

  /* ---------- 06 stack: the cursor holds the section; the cards carry the detail ---------- */
  function fStack(t, st, motion, px, py) {
    setCaret(App.caret(), t, 0.34, 0.14, motion, px, py);
  }

  /* ---------- 07 start + footer ---------- */
  function fStart(t, st, motion, px, py) { setCaret(App.caret(), t, 0.3, 0.12, motion, px, py); }
  function fFooter(t, st, motion, px, py) { setCaret(App.caret(), t, 0.42, 0.2, motion, px, py); }

  var FORMATIONS = { hero: fHero, about: fAbout, build: fBuild, projects: fProjects, why: fWhy, stack: fStack, start: fStart, footer: fFooter };

  /* ---------- poke the blocks ---------- */
  function jiggle() {
    for (var i = 1; i < DUST0; i++) {
      var b = blocks[i];
      if (b.h.x > 2) { b.v.y += 240 + Math.random() * 180; b.spinV += (Math.random() - 0.5) * 9; }
    }
  }
  window.addEventListener('pointerdown', function (e) {
    var st = App.state;
    if (!st.motion || !st.webgl || !st.webglOK || e.pointerType === 'touch') return;
    var x = e.clientX, y = e.clientY, i;
    if (b0.h.x > 1 && Math.abs(x - (b0.p.x + VW / 2)) < b0.h.x + 18 && Math.abs(y - (VH / 2 - b0.p.y)) < b0.h.y + 18) {
      b0.spinV = 28.3;   // one full turn: 2π × the spin's decay rate
      b0.v.y += 430;
      b0.v.x += (Math.random() - 0.5) * 140;
      spawnDust(b0.p.x + VW / 2, VH / 2 - b0.p.y + b0.h.y, 10, b0.c, 7, 380);
      return;
    }
    for (i = 1; i < DUST0; i++) {
      var b = blocks[i];
      if (b.h.x < 2) continue;
      if (Math.abs(x - (b.p.x + VW / 2)) < b.h.x + 12 && Math.abs(y - (VH / 2 - b.p.y)) < b.h.y + 12) {
        jiggle();
        spawnDust(x, y, 20, b.c, 6, 320);
        break;
      }
    }
  });

  /* ---------- frame ---------- */
  var introDone = false;
  var lastSend = 0;
  var shadowTick = 0;

  function update(dt, t) {
    var st = App.state, motion = st.motion;
    var px = st.pointer.x, py = st.pointer.y;
    var i, b;

    ballGroup.visible = false;
    ballOn = false;
    if (st.active !== 'projects') setProject3d(false);

    // everything not used by the current formation collapses into the caret
    for (i = 1; i < DUST0; i++) { blocks[i].want = false; blocks[i].instant = false; blocks[i].tp.copy(b0.tp); }

    (FORMATIONS[st.active] || fHero)(t, st, motion, px, py);

    // blocks that have just been asked for emerge from the caret, one after another
    var n = 0;
    for (i = 1; i < DUST0; i++) {
      b = blocks[i];
      if (b.want && !b.used) {
        b.used = true;
        b.wait = motion ? Math.min(0.55, n * 0.016) : 0;
        n++;
        b.p.copy(b0.p); b.q.copy(b0.q); b.v.set(0, 0, 0);
        if (b.instant) {
          b.wait = 0;
          b.p.copy(b.tp); b.h.copy(b.th); b.q.copy(b.tq); b.c.copy(b.tc);
        }
      } else if (!b.want && b.used) { b.used = false; b.wait = 0; }
      if (b.wait > 0) { b.wait -= dt; b.tp.copy(b0.p); b.th.copy(ZERO); }
      else if (!b.want) b.th.copy(ZERO);
      if (b.want && b.instant) {
        b.wait = 0;
        b.p.copy(b.tp); b.h.copy(b.th); b.q.copy(b.tq); b.c.copy(b.tc); b.v.set(0, 0, 0);
      }
    }

    // the caret hops when its anchor changes
    if (st.caretJump) {
      st.caretJump = false;
      var dist = b0.tp.distanceTo(b0.p);
      if (motion && dist > 36) {
        hop.on = true; hop.t = 0;
        hop.dur = clamp(0.36 + dist / 3400, 0.4, 0.8);
        hop.h = clamp(dist * 0.13, 22, 150);
        b0.k = K_HOP; b0.cdamp = C_HOP;
      }
    }
    if (hop.on) {
      hop.t += dt;
      var u = Math.min(1, hop.t / hop.dur);
      b0.tp.y += hop.h * 4 * u * (1 - u);
      var stretch = clamp(b0.v.length() * 0.00042, 0, 0.3);
      b0.th.y *= 1 + stretch; b0.th.x *= 1 - stretch * 0.45; b0.th.z *= 1 - stretch * 0.45;
      if (u >= 1) {
        hop.on = false;
        b0.k = K_TIGHT; b0.cdamp = C_TIGHT;
        b0.hv.y -= b0.h.y * 7; b0.hv.x += b0.h.x * 3.4; b0.hv.z += b0.h.z * 3.4;
        spawnDust(b0.p.x + VW / 2, VH / 2 - b0.p.y + b0.h.y, 6, b0.c, 6, 300);
        App.landed();
      }
    }
    // the cursor blink: the block ducks flat, then pops back
    if (motion && b0.blink && !b0.typing && !hop.on && (t % 1.12) > 0.56) b0.th.y *= 0.12;

    // "send": the block jumps as the brief is handed to the mail app
    if (st.sendSerial !== lastSend) {
      lastSend = st.sendSerial;
      if (motion && b0.want) { b0.v.y += 620; b0.spinV = 28.3; spawnDust(b0.p.x + VW / 2, VH / 2 - b0.p.y, 10, b0.c, 9, 420); }
    }

    if (!introDone) {
      introDone = true;
      if (motion) {
        // the caret drops into the headline from above
        b0.p.copy(b0.tp); b0.p.y += 520; b0.v.set(0, 0, 0);
        hop.on = true; hop.t = 0; hop.dur = 0.52; hop.h = 0;
        b0.k = K_HOP; b0.cdamp = C_HOP;
      }
    }

    stepBlock(b0, dt, !motion);
    for (i = 1; i < DUST0; i++) stepBlock(blocks[i], dt, !motion);
    var dustAlive = false;
    for (i = 0; i < dust.length; i++) {
      stepDust(dust[i], dt);
      if (dust[i].life > 0) dustAlive = true;
    }
    mesh.count = dustAlive ? MAX : BODY_COUNT;

    // The ball rides the plinth as it is drawn this frame, not the previous one.
    if (ballOn) {
      var plinth = blocks[2];
      ballGroup.position.copy(plinth.p).add(v3.copy(ballOff).applyQuaternion(plinth.q));
      ballGroup.quaternion.copy(plinth.q);
      if (motion) ballGroup.quaternion.multiply(qB.setFromAxisAngle(AXIS_Y, t * 0.5));
    }

    mesh.instanceMatrix.needsUpdate = true;
    if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
    if (lowPower) renderer.shadowMap.needsUpdate = (shadowTick++ & 1) === 0;
    renderer.render(scene, camera);
  }

  /* ---------- sizing ---------- */
  function resize() {
    VW = window.innerWidth;
    VH = window.innerHeight;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, lowPower ? 1.5 : 2));
    renderer.setSize(VW, VH, false);
    camera.aspect = VW / VH;
    var D = (VH / 2) / Math.tan(T.MathUtils.degToRad(camera.fov / 2));
    camera.position.set(0, 0, D);
    camera.near = Math.max(20, D - 900);
    camera.far = D + 900;
    camera.updateProjectionMatrix();

    key.position.set(-0.39, 0.57, 0.72).multiplyScalar(1600);
    key.target.position.set(0, 0, 0);
    var ext = Math.max(VW, VH) * 0.72, sc = key.shadow.camera;
    sc.left = -ext; sc.right = ext; sc.top = ext; sc.bottom = -ext;
    sc.near = 900; sc.far = 2300;
    sc.updateProjectionMatrix();
    catcher.scale.set(VW + 800, VH + 800, 1);
  }
  window.addEventListener('resize', resize);
  window.addEventListener('orientationchange', resize);
  resize();

  canvas.addEventListener('webglcontextlost', function (e) { e.preventDefault(); App.setWebGL(false); });
  canvas.addEventListener('webglcontextrestored', function () { scene.environment = makeEnv(); App.setWebGL(true); });

  App.setWebGL(true);

  var last = 0;
  function loop(now) {
    window.requestAnimationFrame(loop);
    var st = App.state;
    var dt = Math.min(0.05, Math.max(0, (now - last) / 1000));
    last = now;
    if (!st.webgl || !st.webglOK || document.hidden) return;
    update(dt, st.motion ? now / 1000 : 0);
  }
  window.requestAnimationFrame(loop);
})();
