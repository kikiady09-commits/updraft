/* UPDRAFT — a voxel sandbox with inverted gravity.
   Everything is a static file: open index.html and it runs (no server, no build).
   Classic script on purpose, so file:// needs no CORS-friendly module loading. */
(function () {
  'use strict';

  /* ------------------------------------------------------------- config */

  var SEED = 20261129;
  var SX = 64, SY = 40, SZ = 64;
  var SXZ = SX * SZ;
  var REACH = 6.5;
  var LOOSE_CAP = 120;
  var GRAVITY = 26, JUMP = 8.4, WALK = 5.4, SPRINT = 8.6, ACCEL = 14;

  /* -------------------------------------------------------------- blocks */

  var AIR = 0;
  var BLOCKS = [
    null,
    { name: 'Turf',  color: 0x5aa84a },
    { name: 'Loam',  color: 0x8a5a34 },
    { name: 'Slate', color: 0x7f8797 },
    { name: 'Amber', color: 0xdca23f }
  ];
  var TURF = 1, LOAM = 2, SLATE = 3, AMBER = 4;

  var world = new Uint8Array(SX * SY * SZ);

  function idxOf(x, y, z) { return y * SXZ + z * SX + x; }
  function inBounds(x, y, z) {
    return x >= 0 && x < SX && y >= 0 && y < SY && z >= 0 && z < SZ;
  }
  function getBlock(x, y, z) { return inBounds(x, y, z) ? world[idxOf(x, y, z)] : AIR; }
  function setBlock(x, y, z, t) { if (inBounds(x, y, z)) world[idxOf(x, y, z)] = t; }
  function solid(x, y, z) { return getBlock(x, y, z) !== AIR; }

  /* ---------------------------------------------------------------- noise */

  function hash2(x, y, seed) {
    // Math.imul keeps this in 32-bit integer space; plain multiplication loses the
    // low bits to float precision and the whole field collapses to one value.
    var h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(seed | 0, 1442695041);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    h = h ^ (h >>> 16);
    return (h >>> 0) / 4294967295;
  }
  function smoothStep(t) { return t * t * (3 - 2 * t); }
  function noise2(x, y, seed) {
    var xi = Math.floor(x), yi = Math.floor(y);
    var xf = x - xi, yf = y - yi;
    var a = hash2(xi, yi, seed), b = hash2(xi + 1, yi, seed);
    var c = hash2(xi, yi + 1, seed), d = hash2(xi + 1, yi + 1, seed);
    var u = smoothStep(xf), v = smoothStep(yf);
    return (a * (1 - u) + b * u) * (1 - v) + (c * (1 - u) + d * u) * v;
  }
  function fbm(x, y, seed, octaves) {
    var sum = 0, amp = 0.5, freq = 1, norm = 0;
    for (var i = 0; i < octaves; i++) {
      sum += noise2(x * freq, y * freq, seed + i * 97) * amp;
      norm += amp; amp *= 0.5; freq *= 2;
    }
    return sum / norm;
  }

  /* -------------------------------------------------------------- terrain */

  function terrainHeight(x, z) {
    var broad = fbm(x * 0.014 + 4.2, z * 0.014 - 9.1, SEED, 3);
    var detail = fbm(x * 0.06, z * 0.06, SEED + 31, 4);
    var ridge = 1 - Math.abs(fbm(x * 0.021, z * 0.021, SEED + 77, 2) * 2 - 1);
    var h = 4 + broad * 12 + detail * 6 + ridge * ridge * 7;
    return Math.max(3, Math.min(SY - 12, Math.round(h)));
  }

  function generateWorld() {
    world.fill(AIR);
    for (var x = 0; x < SX; x++) {
      for (var z = 0; z < SZ; z++) {
        var h = terrainHeight(x, z);
        var rough = Math.max(
          Math.abs(h - terrainHeight(x + 1, z)),
          Math.abs(h - terrainHeight(x - 1, z)),
          Math.abs(h - terrainHeight(x, z + 1)),
          Math.abs(h - terrainHeight(x, z - 1))
        );
        var cap = rough >= 2 ? SLATE : (h <= 9 ? AMBER : TURF);
        for (var y = 0; y <= h; y++) {
          var t;
          if (y === h) t = cap;
          else if (y > h - 4) t = rough >= 2 ? SLATE : LOAM;
          else t = SLATE;
          setBlock(x, y, z, t);
        }
      }
    }
    // a few loose boulders, so the silhouette isn't pure noise
    for (var i = 0; i < 26; i++) {
      var bx = 3 + Math.floor(hash2(i, 7, SEED) * (SX - 6));
      var bz = 3 + Math.floor(hash2(i, 19, SEED + 5) * (SZ - 6));
      var by = terrainHeight(bx, bz);
      var r = 2 + Math.floor(hash2(i, 33, SEED) * 2);
      for (var ox = -r; ox <= r; ox++) {
        for (var oz = -r; oz <= r; oz++) {
          for (var oy = 0; oy <= r; oy++) {
            if (ox * ox + oz * oz + oy * oy > r * r + 1) continue;
            setBlock(bx + ox, by + oy, bz + oz, hash2(i, oy, SEED) > 0.35 ? SLATE : LOAM);
          }
        }
      }
    }
  }

  function topSolidY(x, z) {
    for (var y = SY - 1; y >= 0; y--) if (solid(x, y, z)) return y;
    return 0;
  }

  /* ------------------------------------------------------------ renderer */

  var appEl = document.getElementById('app');
  var renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.setSize(window.innerWidth, window.innerHeight);
  renderer.shadowMap.enabled = true;
  renderer.shadowMap.type = THREE.PCFSoftShadowMap;
  if (THREE.SRGBColorSpace && 'outputColorSpace' in renderer) {
    renderer.outputColorSpace = THREE.SRGBColorSpace;
  }
  if (THREE.ACESFilmicToneMapping) {
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.15;
  }
  appEl.appendChild(renderer.domElement);

  var scene = new THREE.Scene();
  scene.background = new THREE.Color(0x9dc6ea);
  scene.fog = new THREE.Fog(0x9dc6ea, 60, 145);

  var camera = new THREE.PerspectiveCamera(72, window.innerWidth / window.innerHeight, 0.08, 420);
  camera.rotation.order = 'YXZ';

  scene.add(new THREE.HemisphereLight(0xcfe6ff, 0x46536a, 0.62));

  var sun = new THREE.DirectionalLight(0xfff2d4, 1.5);
  sun.position.set(78, 54, 10);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -52;
  sun.shadow.camera.right = 52;
  sun.shadow.camera.top = 52;
  sun.shadow.camera.bottom = -52;
  sun.shadow.camera.near = 1;
  sun.shadow.camera.far = 240;
  sun.shadow.bias = -0.0009;
  sun.shadow.camera.updateProjectionMatrix();
  sun.target.position.set(SX / 2, 8, SZ / 2);
  scene.add(sun);
  scene.add(sun.target);

  /* ------------------------------------------------------------ textures */

  var rand = (function (s) {
    return function () { s = (s * 1664525 + 1013904223) % 4294967296; return s / 4294967296; };
  })(1337);

  function blockTexture(type) {
    var S = 32;
    var c = document.createElement('canvas');
    c.width = c.height = S;
    var g = c.getContext('2d');
    var base = new THREE.Color(BLOCKS[type].color);
    var col = new THREE.Color();

    g.fillStyle = '#' + base.getHexString();
    g.fillRect(0, 0, S, S);

    function dot(x, y, w, h, dl, ds) {
      col.copy(base).offsetHSL((rand() - 0.5) * 0.015, ds || 0, dl);
      g.fillStyle = '#' + col.getHexString();
      g.fillRect(x, y, w, h);
    }

    if (type === TURF) {
      for (var i = 0; i < 150; i++) {
        dot(Math.floor(rand() * S), Math.floor(rand() * S), 1, 2 + (rand() < 0.45 ? 1 : 0), (rand() - 0.4) * 0.17, -0.05);
      }
      for (var j = 0; j < 30; j++) {
        dot(Math.floor(rand() * S), Math.floor(rand() * S), 1, 1, 0.11, 0.05);
      }
    } else if (type === LOAM) {
      for (var k = 0; k < 160; k++) {
        dot(Math.floor(rand() * S), Math.floor(rand() * S), 1 + (rand() < 0.3 ? 1 : 0), 1, (rand() - 0.5) * 0.17, 0);
      }
      for (var m = 0; m < 10; m++) {
        dot(Math.floor(rand() * S), Math.floor(rand() * S), 2, 1, 0.07, 0.03);
      }
    } else if (type === SLATE) {
      for (var n = 0; n < 110; n++) {
        dot(Math.floor(rand() * S), Math.floor(rand() * S), 1, 1, (rand() - 0.5) * 0.13, 0);
      }
      for (var s1 = 0; s1 < 5; s1++) {
        var yy = Math.floor(rand() * S);
        g.fillStyle = 'rgba(0,0,0,' + (0.05 + rand() * 0.09).toFixed(3) + ')';
        g.fillRect(0, yy, S, 1);
      }
    } else {
      for (var b = -S; b < S * 2; b += 5 + Math.floor(rand() * 4)) {
        g.strokeStyle = 'rgba(110,55,0,' + (0.05 + rand() * 0.11).toFixed(3) + ')';
        g.beginPath();
        g.moveTo(b, 0);
        g.lineTo(b + S, S);
        g.stroke();
      }
      for (var p = 0; p < 80; p++) {
        dot(Math.floor(rand() * S), Math.floor(rand() * S), 1, 1, (rand() - 0.5) * 0.15, 0);
      }
    }

    g.strokeStyle = 'rgba(0,0,0,0.12)';
    g.lineWidth = 1;
    g.strokeRect(0.5, 0.5, S - 1, S - 1);

    var tex = new THREE.CanvasTexture(c);
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    if (THREE.SRGBColorSpace && 'colorSpace' in tex) tex.colorSpace = THREE.SRGBColorSpace;
    return tex;
  }

  var CAP_PER_TYPE = 40000;
  var boxGeo = new THREE.BoxGeometry(1, 1, 1);
  var blockMats = new Array(BLOCKS.length).fill(null);
  var meshes = new Array(BLOCKS.length).fill(null);

  for (var bt = 1; bt < BLOCKS.length; bt++) {
    var mat = new THREE.MeshLambertMaterial({ map: blockTexture(bt) });
    blockMats[bt] = mat;
    var im = new THREE.InstancedMesh(boxGeo, mat, CAP_PER_TYPE);
    im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    im.count = 0;
    im.castShadow = true;
    im.receiveShadow = true;
    im.frustumCulled = false;
    scene.add(im);
    meshes[bt] = im;
  }

  var _m4 = new THREE.Matrix4();
  var dirty = true;

  function exposedAt(x, y, z) {
    return !solid(x + 1, y, z) || !solid(x - 1, y, z) ||
           !solid(x, y + 1, z) || !solid(x, y - 1, z) ||
           !solid(x, y, z + 1) || !solid(x, y, z - 1);
  }

  function rebuild() {
    var counts = [0, 0, 0, 0, 0];
    for (var y = 0; y < SY; y++) {
      for (var z = 0; z < SZ; z++) {
        var row = y * SXZ + z * SX;
        for (var x = 0; x < SX; x++) {
          var t = world[row + x];
          if (!t) continue;
          if (!exposedAt(x, y, z)) continue;
          var mesh = meshes[t];
          var i = counts[t];
          if (!mesh || i >= CAP_PER_TYPE) continue;
          _m4.makeTranslation(x + 0.5, y + 0.5, z + 0.5);
          mesh.setMatrixAt(i, _m4);
          counts[t] = i + 1;
        }
      }
    }
    for (var ti = 1; ti < meshes.length; ti++) {
      meshes[ti].count = counts[ti];
      meshes[ti].instanceMatrix.needsUpdate = true;
    }
  }

  /* --------------------------------------------------------- target outline */

  var outline = new THREE.LineSegments(
    new THREE.EdgesGeometry(new THREE.BoxGeometry(1.006, 1.006, 1.006)),
    new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.9 })
  );
  outline.visible = false;
  scene.add(outline);

  /* ----------------------------------------------------------- voxel raycast */

  function raycastVoxels(ox, oy, oz, dx, dy, dz, maxDist) {
    var x = Math.floor(ox), y = Math.floor(oy), z = Math.floor(oz);
    var stepX = dx > 0 ? 1 : -1, stepY = dy > 0 ? 1 : -1, stepZ = dz > 0 ? 1 : -1;
    var tDeltaX = dx !== 0 ? Math.abs(1 / dx) : Infinity;
    var tDeltaY = dy !== 0 ? Math.abs(1 / dy) : Infinity;
    var tDeltaZ = dz !== 0 ? Math.abs(1 / dz) : Infinity;
    var tMaxX = dx !== 0 ? (dx > 0 ? (x + 1 - ox) : (ox - x)) / Math.abs(dx) : Infinity;
    var tMaxY = dy !== 0 ? (dy > 0 ? (y + 1 - oy) : (oy - y)) / Math.abs(dy) : Infinity;
    var tMaxZ = dz !== 0 ? (dz > 0 ? (z + 1 - oz) : (oz - z)) / Math.abs(dz) : Infinity;

    var nx = 0, ny = 0, nz = 0, t = 0, guard = 0;

    while (t <= maxDist && guard++ < 600) {
      if (x >= 0 && x < SX && y >= 0 && y < SY && z >= 0 && z < SZ && world[idxOf(x, y, z)]) {
        return { x: x, y: y, z: z, nx: nx, ny: ny, nz: nz };
      }
      if (tMaxX < tMaxY && tMaxX < tMaxZ) {
        x += stepX; t = tMaxX; tMaxX += tDeltaX; nx = -stepX; ny = 0; nz = 0;
      } else if (tMaxY < tMaxZ) {
        y += stepY; t = tMaxY; tMaxY += tDeltaY; nx = 0; ny = -stepY; nz = 0;
      } else {
        z += stepZ; t = tMaxZ; tMaxZ += tDeltaZ; nx = 0; ny = 0; nz = -stepZ;
      }
    }
    return null;
  }

  /* --------------------------------------------------------------- player */

  var player = {
    pos: new THREE.Vector3(SX / 2 + 0.5, 0, SZ / 2 + 0.5),
    vel: new THREE.Vector3(0, 0, 0),
    yaw: 0.6,
    pitch: -0.1,
    onGround: false,
    height: 1.75,
    half: 0.3,
    eye: 1.62
  };

  /* The goal is a height above the ground the player spawns on, in blocks.
     Measuring from the player's feet instead added the 1-block standing offset,
     which put the winning cell one block above the top of any tower you can
     reach: standing on your tower, that cell is the one your own body fills, so
     tryPlace() refuses it and the HUD stalls one short forever. */
  var GOAL_BLOCKS = 5;
  var groundTop = 8;
  var skyline = 8 + GOAL_BLOCKS;
  var topPlaced = 0;

  function respawn() {
    var tx = Math.floor(SX / 2), tz = Math.floor(SZ / 2);
    var y = topSolidY(tx, tz);
    player.pos.set(tx + 0.5, y + 1.2, tz + 0.5);
    player.vel.set(0, 0, 0);
    player.onGround = false;
  }

  function computeSkyline() {
    groundTop = topSolidY(Math.floor(SX / 2), Math.floor(SZ / 2));
    skyline = groundTop + GOAL_BLOCKS;
    return skyline;
  }

  function collidesAt(px, py, pz) {
    var x0 = Math.floor(px - player.half), x1 = Math.floor(px + player.half);
    var y0 = Math.floor(py), y1 = Math.floor(py + player.height - 0.02);
    var z0 = Math.floor(pz - player.half), z1 = Math.floor(pz + player.half);
    for (var x = x0; x <= x1; x++)
      for (var y = y0; y <= y1; y++)
        for (var z = z0; z <= z1; z++)
          if (solid(x, y, z)) return true;
    return false;
  }

  function moveAxis(axis, amount) {
    if (amount === 0) return true;
    var p = player.pos;
    var before = p[axis];
    p[axis] = before + amount;
    if (!collidesAt(p.x, p.y, p.z)) return true;

    if (axis !== 'y' && player.onGround) {          // step up small ledges
      p.y += 1.02;
      if (!collidesAt(p.x, p.y, p.z)) return true;
      p.y -= 1.02;
    }

    p[axis] = before;
    if (axis === 'y') {
      if (amount < 0) player.onGround = true;
      player.vel.y = 0;
    } else {
      player.vel[axis] = 0;
    }
    return false;
  }

  function updatePlayer(dt) {
    var fx = -Math.sin(player.yaw), fz = -Math.cos(player.yaw);
    var rx = Math.cos(player.yaw), rz = -Math.sin(player.yaw);

    var ix = 0, iz = 0;
    if (keys.KeyW || keys.ArrowUp) { ix += fx; iz += fz; }
    if (keys.KeyS || keys.ArrowDown) { ix -= fx; iz -= fz; }
    if (keys.KeyD || keys.ArrowRight) { ix += rx; iz += rz; }
    if (keys.KeyA || keys.ArrowLeft) { ix -= rx; iz -= rz; }

    var len = Math.hypot(ix, iz);
    var speed = (keys.ShiftLeft || keys.ShiftRight) ? SPRINT : WALK;
    var tx = 0, tz = 0;
    if (len > 0.0001) { tx = (ix / len) * speed; tz = (iz / len) * speed; }

    var a = 1 - Math.exp(-ACCEL * dt);
    player.vel.x += (tx - player.vel.x) * a;
    player.vel.z += (tz - player.vel.z) * a;

    if (player.onGround && keys.Space) {
      player.vel.y = JUMP;
      player.onGround = false;
    }

    player.vel.y -= GRAVITY * dt;
    if (player.vel.y < -60) player.vel.y = -60;

    moveAxis('x', player.vel.x * dt);
    moveAxis('z', player.vel.z * dt);
    player.onGround = false;
    moveAxis('y', player.vel.y * dt);

    if (player.pos.y < -24) {
      stats.falls++;
      toast('You fell out of the world');
      respawn();
    }
  }

  function syncCamera() {
    camera.position.set(player.pos.x, player.pos.y + player.eye, player.pos.z);
    camera.rotation.set(player.pitch, player.yaw, 0);
  }

  /* -------------------------------------------------------- loose blocks */

  var loose = [];
  var looseGeo = new THREE.BoxGeometry(0.9, 0.9, 0.9);

  function spawnLoose(type, x, y, z, restY) {
    var mesh = new THREE.Mesh(looseGeo, blockMats[type]);
    mesh.castShadow = true;
    mesh.position.set(x, y, z);
    scene.add(mesh);
    loose.push({
      mesh: mesh, type: type,
      x: x, y: y, z: z,
      vy: 0, restY: restY, phase: Math.random() * Math.PI * 2,
      state: 'rise', tx: 0, alignY: 0, landY: 0,
      cell: null
    });
  }

  function stockOf(type) {
    var n = 0;
    for (var i = 0; i < loose.length; i++) {
      if (loose[i].type === type && (loose[i].state === 'rise' || loose[i].state === 'hover')) n++;
    }
    return n;
  }

  function landBlock(b) {
    setBlock(b.cell.x, b.cell.y, b.cell.z, b.type);
    dirty = true;
    stats.placed++;
    puffAt(b.cell.x + 0.5, b.cell.y + 0.04, b.cell.z + 0.5, BLOCKS[b.type].color);
    if (b.cell.y > topPlaced) topPlaced = b.cell.y;
    checkGoal();
  }

  /* The single place that decides the run is over. It is called when a block
     lands and again from every frame, so the card cannot be missed if a landing
     happens while the player is paused or if the height is reached another way. */
  function checkGoal() {
    if (!won && topPlaced >= skyline) win();
  }

  function updateLoose(dt) {
    for (var i = loose.length - 1; i >= 0; i--) {
      var b = loose[i];

      if (b.state === 'rise') {
        b.vy += 10 * dt;
        b.y += b.vy * dt;
        if (b.y >= b.restY) { b.y = b.restY; b.vy = 0; b.state = 'hover'; }
      } else if (b.state === 'hover') {
        b.phase += dt * 1.7;
        b.y = b.restY + Math.sin(b.phase) * 0.18;
        b.mesh.rotation.y += dt * 0.7;
      } else if (b.state === 'align') {
        var k = Math.min(1, dt * 7);
        b.x += (b.tx - b.x) * k;
        b.z += (b.tz - b.z) * k;
        b.y += (b.alignY - b.y) * Math.min(1, dt * 5);
        if (Math.abs(b.x - b.tx) < 0.07 && Math.abs(b.z - b.tz) < 0.07 && b.y > b.alignY - 0.4) {
          b.state = 'fall';
          b.vy = 0;
        }
      } else if (b.state === 'fall') {
        b.vy += 34 * dt;
        b.y -= b.vy * dt;
        if (b.y <= b.landY) {
          scene.remove(b.mesh);
          landBlock(b);
          loose.splice(i, 1);
          continue;
        }
      }

      b.mesh.position.set(b.x, b.y, b.z);
    }
  }

  /* ------------------------------------------------------------- effects */

  var puffs = [];
  var puffGeo = new THREE.RingGeometry(0.22, 0.42, 20);

  function puffAt(x, y, z, color) {
    var material = new THREE.MeshBasicMaterial({
      color: color, transparent: true, opacity: 0.8,
      side: THREE.DoubleSide, depthWrite: false
    });
    var mesh = new THREE.Mesh(puffGeo, material);
    mesh.rotation.x = -Math.PI / 2;
    mesh.position.set(x, y, z);
    scene.add(mesh);
    puffs.push({ mesh: mesh, t: 0 });
    if (puffs.length > 24) {
      var old = puffs.shift();
      scene.remove(old.mesh);
      old.mesh.material.dispose();
    }
  }

  function updatePuffs(dt) {
    for (var i = puffs.length - 1; i >= 0; i--) {
      var p = puffs[i];
      p.t += dt;
      var k = p.t / 0.42;
      if (k >= 1) {
        scene.remove(p.mesh);
        p.mesh.material.dispose();
        puffs.splice(i, 1);
        continue;
      }
      var s = 1 + k * 3.6;
      p.mesh.scale.set(s, s, 1);
      p.mesh.material.opacity = 0.8 * (1 - k);
    }
  }

  /* ---------------------------------------------------------- interaction */

  var stats = { mined: 0, placed: 0, falls: 0 };
  var selected = SLATE;
  var targeted = null;
  var playing = false;
  var won = false;
  var startTime = 0;
  var elapsed = 0;

  function cellIntersectsPlayer(cx, cy, cz) {
    return (player.pos.x + player.half > cx) && (player.pos.x - player.half < cx + 1) &&
           (player.pos.y + player.height > cy) && (player.pos.y < cy + 1) &&
           (player.pos.z + player.half > cz) && (player.pos.z - player.half < cz + 1);
  }

  function tryMine() {
    if (!targeted) { toast('Aim at a block to break it'); return; }
    var t = getBlock(targeted.x, targeted.y, targeted.z);
    if (!t) return;

    setBlock(targeted.x, targeted.y, targeted.z, AIR);
    dirty = true;
    stats.mined++;
    puffAt(targeted.x + 0.5, targeted.y + 0.04, targeted.z + 0.5, BLOCKS[t].color);

    if (loose.length < LOOSE_CAP) {
      var restY = Math.min(SY - 2.5, targeted.y + 8.5 + Math.random() * 3.5);
      spawnLoose(t, targeted.x + 0.5, targeted.y + 0.6, targeted.z + 0.5, restY);
    } else {
      toast('The sky is full — that block drifted off');
    }
  }

  function tryPlace() {
    if (!targeted) { toast('Aim at a block to drop onto it'); return; }
    var cx = targeted.x + targeted.nx;
    var cy = targeted.y + targeted.ny;
    var cz = targeted.z + targeted.nz;

    if (!inBounds(cx, cy, cz) || solid(cx, cy, cz)) return;
    if (cellIntersectsPlayer(cx, cy, cz)) { toast('You are standing there'); return; }

    var type = selected;
    if (stockOf(type) === 0) {
      toast('No ' + BLOCKS[type].name + ' in the sky — break some first');
      return;
    }

    var pick = null, best = Infinity;
    for (var i = 0; i < loose.length; i++) {
      var b = loose[i];
      if (b.type !== type) continue;
      if (b.state !== 'hover' && b.state !== 'rise') continue;
      var d = (b.x - cx) * (b.x - cx) + (b.z - cz) * (b.z - cz) + (b.y - cy) * (b.y - cy) * 0.3;
      if (d < best) { best = d; pick = b; }
    }
    if (!pick) return;

    // drop from just below the first ceiling over the target, or 10 above in open sky
    var ceiling = cy + 1;
    while (ceiling < SY - 1 && !solid(cx, ceiling, cz)) ceiling++;
    var dropFrom = Math.min(ceiling - 0.5, cy + 10);

    pick.state = 'align';
    pick.tx = cx + 0.5;
    pick.tz = cz + 0.5;
    pick.alignY = Math.max(dropFrom, pick.y);
    pick.landY = cy + 0.5;
    pick.cell = { x: cx, y: cy, z: cz };
  }

  function updateTarget() {
    if (!playing) { targeted = null; outline.visible = false; return; }
    var dir = new THREE.Vector3();
    camera.getWorldDirection(dir);
    var hit = raycastVoxels(
      camera.position.x, camera.position.y, camera.position.z,
      dir.x, dir.y, dir.z, REACH
    );
    targeted = hit;
    if (hit) {
      outline.visible = true;
      outline.position.set(hit.x + 0.5, hit.y + 0.5, hit.z + 0.5);
    } else {
      outline.visible = false;
    }
  }

  /* --------------------------------------------------------------- input */

  var keys = Object.create(null);
  var locked = false;
  var fallbackLook = false;
  var dragLook = false;
  var dragDist = 0;
  var miningHeld = false;
  var lastMine = 0;

  var overlayEl = document.getElementById('overlay');
  var endcardEl = document.getElementById('endcard');
  var startBtn = document.getElementById('startBtn');
  var againBtn = document.getElementById('againBtn');
  var toastEl = document.getElementById('toast');
  var toastTimer = 0;

  function toast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { toastEl.classList.remove('show'); }, 1900);
  }

  function requestLock() {
    var el = renderer.domElement;
    if (!el.requestPointerLock) { fallbackLook = true; return; }
    try { el.requestPointerLock(); } catch (e) { fallbackLook = true; }
  }

  document.addEventListener('pointerlockerror', function () { fallbackLook = true; });
  document.addEventListener('pointerlockchange', function () {
    locked = document.pointerLockElement === renderer.domElement;
    if (!locked) {
      for (var k in keys) keys[k] = false;
      miningHeld = false;
      if (playing && !won) { playing = false; overlayEl.classList.remove('hidden'); }
    }
  });

  window.addEventListener('keydown', function (e) {
    keys[e.code] = true;
    if (e.code === 'Space' || e.code.indexOf('Arrow') === 0) e.preventDefault();
    if (e.code === 'KeyR') { restart(); return; }
    if (e.code >= 'Digit1' && e.code <= 'Digit4') {
      selected = Number(e.code.slice(5));
    }
  });
  window.addEventListener('keyup', function (e) { keys[e.code] = false; });
  window.addEventListener('blur', function () {
    for (var k in keys) keys[k] = false;
    miningHeld = false;
  });

  window.addEventListener('mousemove', function (e) {
    if (!playing) return;
    if (!locked && !dragLook) return;
    player.yaw -= e.movementX * 0.0022;
    player.pitch -= e.movementY * 0.0022;
    var lim = Math.PI / 2 - 0.02;
    if (player.pitch > lim) player.pitch = lim;
    if (player.pitch < -lim) player.pitch = -lim;
    dragDist += Math.abs(e.movementX) + Math.abs(e.movementY);
  });

  renderer.domElement.addEventListener('contextmenu', function (e) { e.preventDefault(); });

  renderer.domElement.addEventListener('mousedown', function (e) {
    if (!playing) return;
    if (e.button === 2) { e.preventDefault(); tryPlace(); return; }
    if (e.button !== 0) return;

    if (locked) {
      tryMine();
      miningHeld = true;
    } else if (!fallbackLook) {
      requestLock();
      tryMine();
      miningHeld = true;
    } else {
      dragLook = true;
      dragDist = 0;
    }
  });

  window.addEventListener('mouseup', function (e) {
    if (e.button === 0) {
      miningHeld = false;
      if (dragLook) {
        dragLook = false;
        if (dragDist < 8) tryMine();
      }
    }
  });

  window.addEventListener('wheel', function (e) {
    if (!playing) return;
    selected += e.deltaY > 0 ? 1 : -1;
    if (selected > 4) selected = 1;
    if (selected < 1) selected = 4;
  }, { passive: true });

  window.addEventListener('resize', function () {
    camera.aspect = window.innerWidth / window.innerHeight;
    camera.updateProjectionMatrix();
    renderer.setSize(window.innerWidth, window.innerHeight);
  });

  /* ---------------------------------------------------------------- HUD */

  var hotbarEl = document.getElementById('hotbar');
  var slotEls = [];
  for (var si = 1; si <= 4; si++) {
    var slot = document.createElement('div');
    slot.className = 'slot';
    slot.innerHTML =
      '<span class="kk">' + si + '</span>' +
      '<div class="sw" style="background:' + '#' + new THREE.Color(BLOCKS[si].color).getHexString() + '"></div>' +
      '<div class="nm">' + BLOCKS[si].name + '</div>' +
      '<div class="ct">0</div>';
    hotbarEl.appendChild(slot);
    slotEls.push(slot);
  }

  var goalText = document.getElementById('goalText');
  var goalMax = document.getElementById('goalMax');
  var goalBar = document.getElementById('goalBar');
  var minedText = document.getElementById('minedText');
  var placedText = document.getElementById('placedText');
  var fallsText = document.getElementById('fallsText');
  var timeText = document.getElementById('timeText');
  var endTime = document.getElementById('endTime');
  var endMined = document.getElementById('endMined');
  var endPlaced = document.getElementById('endPlaced');

  function fmtTime(sec) {
    var m = Math.floor(sec / 60);
    var s = Math.floor(sec % 60);
    return m + ':' + (s < 10 ? '0' : '') + s;
  }

  function updateHud() {
    // height above the ground surface, so the number means blocks stacked
    var built = Math.max(0, topPlaced - groundTop);
    goalText.textContent = built;
    goalMax.textContent = '/ ' + GOAL_BLOCKS;
    goalBar.style.width = Math.min(100, (built / GOAL_BLOCKS) * 100) + '%';

    minedText.textContent = stats.mined;
    placedText.textContent = stats.placed;
    fallsText.textContent = stats.falls;
    timeText.textContent = fmtTime(elapsed);

    for (var i = 0; i < slotEls.length; i++) {
      var type = i + 1;
      var n = stockOf(type);
      var el = slotEls[i];
      el.className = 'slot' + (type === selected ? ' sel' : '') + (n === 0 ? ' empty' : '');
      el.lastChild.textContent = n;
    }
  }

  /* --------------------------------------------------------- game states */

  function startPlaying() {
    if (won) return;
    playing = true;
    overlayEl.classList.add('hidden');
    requestLock();
    // some browsers refuse pointer lock (embedded frames); fall back to drag-look
    setTimeout(function () {
      if (playing && !locked) fallbackLook = true;
    }, 700);
  }

  function win() {
    if (won) return;
    won = true;
    playing = false;
    miningHeld = false;
    if (document.exitPointerLock) document.exitPointerLock();
    endTime.textContent = fmtTime(elapsed);
    endMined.textContent = stats.mined;
    endPlaced.textContent = stats.placed;
    endcardEl.classList.remove('hidden');
  }

  function restart() {
    for (var i = 0; i < loose.length; i++) scene.remove(loose[i].mesh);
    loose.length = 0;
    for (var p = puffs.length - 1; p >= 0; p--) {
      scene.remove(puffs[p].mesh);
      puffs[p].mesh.material.dispose();
    }
    puffs.length = 0;

    generateWorld();
    rebuild();
    dirty = false;

    player.yaw = 0.6;
    player.pitch = -0.1;
    respawn();

    startTime = performance.now();
    computeSkyline();
    topPlaced = 0;
    stats.mined = 0;
    stats.placed = 0;
    stats.falls = 0;
    elapsed = 0;
    won = false;
    playing = false;
    selected = SLATE;

    if (document.exitPointerLock) document.exitPointerLock();
    endcardEl.classList.add('hidden');
    overlayEl.classList.remove('hidden');
    updateHud();
  }

  startBtn.addEventListener('click', startPlaying);
  againBtn.addEventListener('click', restart);

  /* ---------------------------------------------------------------- boot */

  generateWorld();
  rebuild();
  dirty = false;
  respawn();
  computeSkyline();
  startTime = performance.now();
  syncCamera();
  updateHud();

  var clock = new THREE.Clock();
  var hudTimer = 1;

  function frame() {
    requestAnimationFrame(frame);
    var dt = Math.min(clock.getDelta(), 0.05);

    if (dirty) { rebuild(); dirty = false; }

    if (playing) {
      updatePlayer(dt);
      elapsed += dt;
      if (miningHeld && locked && performance.now() - lastMine > 200) {
        lastMine = performance.now();
        tryMine();
      }
    }

    updateLoose(dt);
    checkGoal();
    updatePuffs(dt);
    syncCamera();
    updateTarget();

    hudTimer += dt;
    if (hudTimer > 0.1) { hudTimer = 0; updateHud(); }

    renderer.render(scene, camera);
  }

  frame();

  /* a tiny hook so the game can be inspected from the console during development */
  window.__updraft = {
    player: player, stats: stats, loose: loose,
    renderer: renderer, scene: scene, sun: sun, camera: camera, meshes: meshes,
    mine: tryMine, place: tryPlace, startPlaying: startPlaying,
    get world() { return world; }, get targeted() { return targeted; },
    get skyline() { return skyline; }, get groundTop() { return groundTop; },
    get topPlaced() { return topPlaced; }, get won() { return won; }
  };
})();
