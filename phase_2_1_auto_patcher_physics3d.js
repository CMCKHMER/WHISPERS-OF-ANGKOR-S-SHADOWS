#!/usr/bin/env node
/**
 * Phase 2.1 Auto-Patcher — Physics3D Collision Foundation
 * Project: Whispers of Angkor's Shadows
 *
 * Usage (from repository root):
 *   node apply_phase2_1.js
 *
 * Optional custom paths:
 *   node apply_phase2_1.js <cleanInputHtml> <outputHtml>
 */

const fs = require("fs");
const path = require("path");
const vm = require("vm");

/* ---------- 1. Locate target HTML file ---------- */
const cliIn = process.argv[2];
const cliOut = process.argv[3];

const candidates = cliIn
  ? [cliIn]
  : [
      path.join(process.cwd(), "public", "game3d.html"),
      path.join(process.cwd(), "game3d.html"),
      path.join(process.cwd(), "game3d_2.html")
    ];

const inputPath = candidates.find((p) => fs.existsSync(p));
if (!inputPath) {
  console.error(
    "ERROR: Could not find public/game3d.html (or game3d.html).\n" +
    "Run from your project root or pass the path explicitly:\n" +
    "  node apply_phase2_1.js path/to/game3d.html public/game3d.html"
  );
  process.exit(1);
}
const outputPath = cliOut ? path.resolve(cliOut) : inputPath;

const raw = fs.readFileSync(inputPath, "utf8");
const useCRLF = raw.includes("\r\n");
let html = raw.replace(/\r\n/g, "\n");

/* Guard against accidentally patching a truncated diff file */
if (html.includes("... existing code ...") || html.trimStart().startsWith("```")) {
  console.error(
    `ERROR: ${inputPath} contains diff placeholders ("... existing code ...") or markdown fences.\n` +
    "Restore your clean original game3d.html (or pass game3d_2.html as the first argument):\n" +
    "  node apply_phase2_1.js game3d_2.html public/game3d.html"
  );
  process.exit(1);
}

/* Idempotency guard */
if (html.includes("/* ======== physics3d.js ======== */")) {
  console.log("Phase 2.1 (Physics3D) is already present in " + outputPath + ". Nothing to do.");
  process.exit(0);
}

/* ---------- 2. Define exact, verified patches ---------- */
const PATCHES = [
  {
    name: "1/13 Add centralized Physics3D engine after core3d.js",
    find: `function addMomentaryFlash(alpha = 0.5) {
  const el = document.getElementById("flash");
  el.style.transition = "none"; el.style.opacity = alpha;
  requestAnimationFrame(() => { el.style.transition = "opacity .3s"; el.style.opacity = 0; });
}


/* ======== toon3d.js ======== */`,
    replace: `function addMomentaryFlash(alpha = 0.5) {
  const el = document.getElementById("flash");
  el.style.transition = "none"; el.style.opacity = alpha;
  requestAnimationFrame(() => { el.style.transition = "opacity .3s"; el.style.opacity = 0; });
}


/* ======== physics3d.js ======== */
/* ============================================================
   PHYSICS3D — hybrid 3D collision & ray/segment query layer.
   - Rotated OBBs (local-space X/Z + minY..maxY) for houses,
     porches, fences, walls, and architectural blocks.
   - Finite vertical Cylinders (X/Z + r + minY..maxY) for tree
     trunks, pillars, actors, and round props.
   - Bitmask categories (SOLID, ACTOR, FENCE, CAMERA_BLOCKER,
     TRIGGER) + 8m spatial cell grid for O(1) nearby/ray queries.
   - Coexists with analytic groundY(x,z) and legacy World.colliders
     during incremental world migration.
   ============================================================ */
const Physics3D = (() => {
  const CAT = Object.freeze({
    NONE:           0,
    SOLID:          1 << 0,   /* walls, house bodies, stone blocks, trunks */
    ACTOR:          1 << 1,   /* dynamic characters / NPC blockers */
    FENCE:          1 << 2,   /* thin barriers: block characters, not camera */
    CAMERA_BLOCKER: 1 << 3,   /* solid geometry that obstructs camera sightlines */
    TRIGGER:        1 << 4    /* non-solid overlap volumes */
  });
  const MASK = Object.freeze({
    PLAYER: CAT.SOLID | CAT.FENCE | CAT.ACTOR,
    ACTOR:  CAT.SOLID | CAT.FENCE,
    CAMERA: CAT.CAMERA_BLOCKER
  });

  const CELL = 8;
  const colliders = [];
  const byId = new Map();
  const grid = new Map();
  let nextId = 1;
  let queryStamp = 0;
  let debugOn = false;
  let debugGroup = null;

  const cellKey = (cx, cz) => ((cx + 512) << 10) | ((cz + 512) & 1023);

  function _insertGrid(col) {
    const r = col.boundR;
    const x0 = Math.floor((col.x - r) / CELL), x1 = Math.floor((col.x + r) / CELL);
    const z0 = Math.floor((col.z - r) / CELL), z1 = Math.floor((col.z + r) / CELL);
    col._cells = [];
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const k = cellKey(cx, cz);
        let bucket = grid.get(k);
        if (!bucket) { bucket = []; grid.set(k, bucket); }
        bucket.push(col);
        col._cells.push(k);
      }
    }
  }

  function _removeGrid(col) {
    if (!col._cells) return;
    for (const k of col._cells) {
      const bucket = grid.get(k);
      if (!bucket) continue;
      const idx = bucket.indexOf(col);
      if (idx !== -1) bucket.splice(idx, 1);
      if (!bucket.length) grid.delete(k);
    }
    col._cells = null;
  }

  /* ---------- debug wireframe helpers (OFF by default) ---------- */
  function _debugColor(cat) {
    if (cat & CAT.TRIGGER) return 0xe879f9;
    if (cat & CAT.FENCE) return 0xffb347;
    if (cat & CAT.CAMERA_BLOCKER) return 0x38f8b0;
    return 0x70e8ff;
  }

  function _buildDebugWire(col) {
    const h = Math.max(0.05, col.maxY - col.minY);
    let srcGeo, edges;
    if (col.type === "box") {
      srcGeo = new THREE.BoxGeometry(col.hx * 2, h, col.hz * 2);
      edges = new THREE.EdgesGeometry(srcGeo, 15);
    } else {
      srcGeo = new THREE.CylinderGeometry(col.r, col.r, h, 16, 1);
      edges = new THREE.EdgesGeometry(srcGeo, 12);
    }
    srcGeo.dispose();
    const mat = new THREE.LineBasicMaterial({
      color: _debugColor(col.category),
      transparent: true,
      opacity: 0.88,
      depthTest: true
    });
    const line = new THREE.LineSegments(edges, mat);
    line.position.set(col.x, (col.minY + col.maxY) * 0.5, col.z);
    if (col.type === "box") line.rotation.y = col.rotY;
    line.frustumCulled = false;
    line.raycast = () => {};
    col._debugMesh = line;
    if (debugGroup) debugGroup.add(line);
  }

  function _disposeDebugWire(col) {
    if (!col._debugMesh) return;
    if (debugGroup) debugGroup.remove(col._debugMesh);
    col._debugMesh.geometry.dispose();
    col._debugMesh.material.dispose();
    col._debugMesh = null;
  }

  /* ---------- registration API ---------- */
  function registerBox(opts) {
    const hx = Math.max(0.01, Math.abs(opts.hx ?? (opts.w ? opts.w * 0.5 : 0.5)));
    const hz = Math.max(0.01, Math.abs(opts.hz ?? (opts.d ? opts.d * 0.5 : 0.5)));
    const rotY = opts.rotY ?? 0;
    const minY = opts.minY ?? -10;
    const maxY = Math.max(minY + 0.05, opts.maxY ?? 10);
    const col = {
      id: nextId++,
      type: "box",
      x: opts.x || 0,
      z: opts.z || 0,
      hx,
      hz,
      minY,
      maxY,
      rotY,
      cos: Math.cos(rotY),
      sin: Math.sin(rotY),
      boundR: Math.hypot(hx, hz),
      category: opts.category ?? (CAT.SOLID | CAT.CAMERA_BLOCKER),
      enabled: opts.enabled !== false,
      owner: opts.owner ?? null,
      label: opts.label || "",
      _stamp: 0,
      _cells: null,
      _debugMesh: null
    };
    colliders.push(col);
    byId.set(col.id, col);
    _insertGrid(col);
    if (debugOn) _buildDebugWire(col);
    return col;
  }

  function registerCylinder(opts) {
    const r = Math.max(0.01, Math.abs(opts.r ?? 0.35));
    const minY = opts.minY ?? -10;
    const maxY = Math.max(minY + 0.05, opts.maxY ?? 10);
    const col = {
      id: nextId++,
      type: "cylinder",
      x: opts.x || 0,
      z: opts.z || 0,
      r,
      minY,
      maxY,
      boundR: r,
      category: opts.category ?? (CAT.SOLID | CAT.CAMERA_BLOCKER),
      enabled: opts.enabled !== false,
      owner: opts.owner ?? null,
      label: opts.label || "",
      _stamp: 0,
      _cells: null,
      _debugMesh: null
    };
    colliders.push(col);
    byId.set(col.id, col);
    _insertGrid(col);
    if (debugOn) _buildDebugWire(col);
    return col;
  }

  function removeCollider(colOrId) {
    const col = typeof colOrId === "number" ? byId.get(colOrId) : colOrId;
    if (!col || !byId.has(col.id)) return false;
    _removeGrid(col);
    _disposeDebugWire(col);
    byId.delete(col.id);
    const idx = colliders.indexOf(col);
    if (idx !== -1) colliders.splice(idx, 1);
    return true;
  }

  function clear() {
    for (const col of colliders) _disposeDebugWire(col);
    colliders.length = 0;
    byId.clear();
    grid.clear();
  }

  /* ---------- spatial queries ---------- */
  function _collectAABB(minX, maxX, minZ, maxZ, mask, out) {
    const stamp = ++queryStamp;
    const x0 = Math.floor(minX / CELL), x1 = Math.floor(maxX / CELL);
    const z0 = Math.floor(minZ / CELL), z1 = Math.floor(maxZ / CELL);
    for (let cx = x0; cx <= x1; cx++) {
      for (let cz = z0; cz <= z1; cz++) {
        const bucket = grid.get(cellKey(cx, cz));
        if (!bucket) continue;
        for (let i = 0; i < bucket.length; i++) {
          const c = bucket[i];
          if (c._stamp === stamp) continue;
          c._stamp = stamp;
          if (!c.enabled || (c.category & mask) === 0) continue;
          out.push(c);
        }
      }
    }
    return out;
  }

  const _nearBuf = [];
  function queryNearby(x, z, radius = 1, mask = 0xFFFF) {
    const hits = [];
    _nearBuf.length = 0;
    _collectAABB(x - radius, x + radius, z - radius, z + radius, mask, _nearBuf);
    for (let i = 0; i < _nearBuf.length; i++) {
      const c = _nearBuf[i];
      const dx = x - c.x, dz = z - c.z, rr = radius + c.boundR;
      if (dx * dx + dz * dz <= rr * rr) hits.push(c);
    }
    return hits;
  }

  /* placement check used by procedural tree / fence / NPC anchor builders */
  function overlapsXZ(x, z, pad = 0, mask = MASK.ACTOR) {
    _nearBuf.length = 0;
    _collectAABB(x - pad, x + pad, z - pad, z + pad, mask, _nearBuf);
    for (let i = 0; i < _nearBuf.length; i++) {
      const c = _nearBuf[i];
      if (c.type === "cylinder") {
        const dx = x - c.x, dz = z - c.z, rr = c.r + pad;
        if (dx * dx + dz * dz < rr * rr) return true;
      } else {
        const wx = x - c.x, wz = z - c.z;
        const lx = wx * c.cos - wz * c.sin;
        const lz = wx * c.sin + wz * c.cos;
        if (Math.abs(lx) <= c.hx && Math.abs(lz) <= c.hz) return true;
        const ox = Math.max(0, Math.abs(lx) - c.hx);
        const oz = Math.max(0, Math.abs(lz) - c.hz);
        if (ox * ox + oz * oz < pad * pad) return true;
      }
    }
    return false;
  }

  /* ---------- horizontal X/Z character resolution ----------
     Three.js Y-rotation convention (matches Object3D.rotation.y & env3d):
       Local -> World: wx = cx + lx*cos + lz*sin,  wz = cz - lx*sin + lz*cos
       World -> Local: lx = (wx-cx)*cos - (wz-cz)*sin, lz = (wx-cx)*sin + (wz-cz)*cos */
  const _solveBuf = [];
  function resolveBody(pos, radius = 0.42, height = 1.66, mask = MASK.PLAYER, skipOwner = null) {
    let contacts = 0;
    const footY = pos.y || 0;
    const headY = footY + height;
    /* 2 passes prevent residual corner pinch where two OBBs meet (e.g. house + porch) */
    for (let pass = 0; pass < 2; pass++) {
      _solveBuf.length = 0;
      const qR = radius + 0.25;
      _collectAABB(pos.x - qR, pos.x + qR, pos.z - qR, pos.z + qR, mask, _solveBuf);
      if (!_solveBuf.length) break;
      let moved = false;
      for (let i = 0; i < _solveBuf.length; i++) {
        const c = _solveBuf[i];
        if (skipOwner && (c === skipOwner || c.owner === skipOwner)) continue;
        /* vertical span check: allow walking on top of decks (0.12m step grace)
           and walking beneath elevated lintels/roofs */
        if (headY <= c.minY + 0.02 || footY >= c.maxY - 0.12) continue;

        if (c.type === "cylinder") {
          const dx = pos.x - c.x, dz = pos.z - c.z;
          const rr = c.r + radius;
          const d2 = dx * dx + dz * dz;
          if (d2 >= rr * rr) continue;
          let nx, nz, d;
          if (d2 > 1e-8) {
            d = Math.sqrt(d2);
            nx = dx / d; nz = dz / d;
          } else {
            const a = (c.id * 2.39996) % TAU;
            nx = Math.sin(a); nz = Math.cos(a); d = 0;
          }
          const push = rr - d;
          pos.x += nx * push;
          pos.z += nz * push;
          contacts++; moved = true;
        } else {
          /* OBB resolution in collider's rotated local frame */
          const wx = pos.x - c.x, wz = pos.z - c.z;
          const lx = wx * c.cos - wz * c.sin;
          const lz = wx * c.sin + wz * c.cos;
          if (Math.abs(lx) >= c.hx + radius || Math.abs(lz) >= c.hz + radius) continue;

          const cx = clamp(lx, -c.hx, c.hx);
          const cz = clamp(lz, -c.hz, c.hz);
          const dx = lx - cx, dz = lz - cz;
          const d2 = dx * dx + dz * dz;
          if (d2 >= radius * radius) continue;

          let pushXL = 0, pushZL = 0;
          if (d2 > 1e-8) {
            const d = Math.sqrt(d2);
            const pen = radius - d;
            pushXL = (dx / d) * pen;
            pushZL = (dz / d) * pen;
          } else {
            const ox = c.hx - Math.abs(lx);
            const oz = c.hz - Math.abs(lz);
            if (ox < oz) pushXL = (lx >= 0 ? 1 : -1) * (ox + radius);
            else pushZL = (lz >= 0 ? 1 : -1) * (oz + radius);
          }
          pos.x += pushXL * c.cos + pushZL * c.sin;
          pos.z += -pushXL * c.sin + pushZL * c.cos;
          contacts++; moved = true;
        }
      }
      if (!moved) break;
    }
    return contacts;
  }

  function resolvePlayer(pos, radius = 0.42, height = 1.66) {
    return resolveBody(pos, radius, height, MASK.PLAYER, typeof P_player !== "undefined" ? P_player : null);
  }

  /* ---------- 3D segment / ray obstruction query (for Phase 2.2 camera) ---------- */
  const _segBuf = [];
  function _intersectBoxSeg(A, B, c, maxT) {
    const ax = (A.x - c.x) * c.cos - (A.z - c.z) * c.sin;
    const az = (A.x - c.x) * c.sin + (A.z - c.z) * c.cos;
    const ay = A.y;
    const bx = (B.x - c.x) * c.cos - (B.z - c.z) * c.sin;
    const bz = (B.x - c.x) * c.sin + (B.z - c.z) * c.cos;
    const by = B.y;

    const vx = bx - ax, vy = by - ay, vz = bz - az;
    let tMin = 0, tMax = maxT;
    let nxL = 0, nyL = 0, nzL = 0;

    if (Math.abs(vx) < 1e-8) {
      if (ax < -c.hx || ax > c.hx) return null;
    } else {
      let t1 = (-c.hx - ax) / vx, t2 = (c.hx - ax) / vx, s = -1;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; s = 1; }
      if (t1 > tMin) { tMin = t1; nxL = s; nyL = 0; nzL = 0; }
      if (t2 < tMax) tMax = t2;
      if (tMin > tMax) return null;
    }
    if (Math.abs(vy) < 1e-8) {
      if (ay < c.minY || ay > c.maxY) return null;
    } else {
      let t1 = (c.minY - ay) / vy, t2 = (c.maxY - ay) / vy, s = -1;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; s = 1; }
      if (t1 > tMin) { tMin = t1; nxL = 0; nyL = s; nzL = 0; }
      if (t2 < tMax) tMax = t2;
      if (tMin > tMax) return null;
    }
    if (Math.abs(vz) < 1e-8) {
      if (az < -c.hz || az > c.hz) return null;
    } else {
      let t1 = (-c.hz - az) / vz, t2 = (c.hz - az) / vz, s = -1;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; s = 1; }
      if (t1 > tMin) { tMin = t1; nxL = 0; nyL = 0; nzL = s; }
      if (t2 < tMax) tMax = t2;
      if (tMin > tMax) return null;
    }
    if (nxL === 0 && nyL === 0 && nzL === 0) {
      const dx = c.hx - Math.abs(ax), dy = Math.min(ay - c.minY, c.maxY - ay), dz = c.hz - Math.abs(az);
      if (dx <= dy && dx <= dz) nxL = ax >= 0 ? 1 : -1;
      else if (dz <= dy) nzL = az >= 0 ? 1 : -1;
      else nyL = (c.maxY - ay) < (ay - c.minY) ? 1 : -1;
    }
    return {
      t: tMin,
      nx: nxL * c.cos + nzL * c.sin,
      ny: nyL,
      nz: -nxL * c.sin + nzL * c.cos
    };
  }

  function _intersectCylSeg(A, B, c, maxT) {
    const ox = A.x - c.x, oz = A.z - c.z, oy = A.y;
    const vx = B.x - A.x, vz = B.z - A.z, vy = B.y - A.y;

    let tyMin = 0, tyMax = maxT, capS = 0;
    if (Math.abs(vy) < 1e-8) {
      if (oy < c.minY || oy > c.maxY) return null;
    } else {
      let t1 = (c.minY - oy) / vy, t2 = (c.maxY - oy) / vy, s = -1;
      if (t1 > t2) { const tmp = t1; t1 = t2; t2 = tmp; s = 1; }
      if (t1 > tyMin) { tyMin = t1; capS = s; }
      if (t2 < tyMax) tyMax = t2;
      if (tyMin > tyMax) return null;
    }

    const qa = vx * vx + vz * vz;
    const qb = 2 * (ox * vx + oz * vz);
    const qc = ox * ox + oz * oz - c.r * c.r;

    if (qa < 1e-10) {
      if (qc > 0) return null;
      return { t: tyMin, nx: 0, ny: capS || 1, nz: 0 };
    }
    const disc = qb * qb - 4 * qa * qc;
    if (disc < 0) return null;
    const sq = Math.sqrt(disc);
    const t1 = (-qb - sq) / (2 * qa);
    const t2 = (-qb + sq) / (2 * qa);
    const tEnter = Math.max(t1, tyMin);
    const tExit = Math.min(t2, tyMax);
    if (tEnter > tExit || tExit < 0 || tEnter > maxT) return null;

    const tHit = Math.max(0, tEnter);
    if (tyMin > t1 && capS !== 0 && tHit > 0) {
      return { t: tHit, nx: 0, ny: capS, nz: 0 };
    }
    const hx = ox + vx * tHit, hz = oz + vz * tHit;
    const hl = Math.hypot(hx, hz);
    return hl > 1e-6
      ? { t: tHit, nx: hx / hl, ny: 0, nz: hz / hl }
      : { t: tHit, nx: 0, ny: 1, nz: 0 };
  }

  function querySegment(start, end, mask = MASK.CAMERA) {
    const segLen = Math.hypot(end.x - start.x, end.y - start.y, end.z - start.z);
    if (segLen < 1e-7) {
      return { hit: false, collider: null, point: null, normal: null, distance: 0, t: 1 };
    }
    _segBuf.length = 0;
    const minX = Math.min(start.x, end.x) - 0.1, maxX = Math.max(start.x, end.x) + 0.1;
    const minZ = Math.min(start.z, end.z) - 0.1, maxZ = Math.max(start.z, end.z) + 0.1;
    _collectAABB(minX, maxX, minZ, maxZ, mask, _segBuf);

    let bestT = 1, bestCol = null, bestN = null;
    for (let i = 0; i < _segBuf.length; i++) {
      const c = _segBuf[i];
      const res = c.type === "box"
        ? _intersectBoxSeg(start, end, c, bestT)
        : _intersectCylSeg(start, end, c, bestT);
      if (res && res.t <= bestT) {
        bestT = res.t;
        bestCol = c;
        bestN = res;
      }
    }
    if (!bestCol) {
      return { hit: false, collider: null, point: null, normal: null, distance: segLen, t: 1 };
    }
    return {
      hit: true,
      collider: bestCol,
      point: new THREE.Vector3(
        lerp(start.x, end.x, bestT),
        lerp(start.y, end.y, bestT),
        lerp(start.z, end.z, bestT)
      ),
      normal: new THREE.Vector3(bestN.nx, bestN.ny, bestN.nz),
      distance: segLen * bestT,
      t: bestT
    };
  }

  /* ---------- debug visualization control ---------- */
  function setDebug(on) {
    debugOn = !!on;
    if (debugOn) {
      if (!debugGroup) {
        debugGroup = new THREE.Group();
        debugGroup.name = "Physics3D_Debug";
      }
      if (W3.scene && debugGroup.parent !== W3.scene) W3.scene.add(debugGroup);
      debugGroup.visible = true;
      for (const c of colliders) {
        if (!c._debugMesh) _buildDebugWire(c);
      }
    } else if (debugGroup) {
      debugGroup.visible = false;
    }
    return debugOn;
  }

  function toggleDebug() { return setDebug(!debugOn); }
  function isDebug() { return debugOn; }

  function stats() {
    let boxes = 0, cylinders = 0;
    for (const c of colliders) { if (c.type === "box") boxes++; else cylinders++; }
    return { total: colliders.length, boxes, cylinders, cells: grid.size, debug: debugOn };
  }

  return {
    CAT, MASK, colliders,
    registerBox, registerCylinder, removeCollider, clear,
    queryNearby, overlapsXZ,
    resolveBody, resolvePlayer, querySegment,
    setDebug, toggleDebug, isDebug, stats
  };
})();


/* ======== toon3d.js ======== */`
  },
  {
    name: "2/13 Hook Physics3D.resolvePlayer into updateBopha()",
    find: `  /* -------- hard collision — houses, stalls, well, props, villagers,
     ward wall: she moves AROUND the village, never through it -------- */
  if (p.mode !== "dead") collide(a.root.position, .42);
  a.root.rotation.y = p.yaw;`,
    replace: `  /* -------- hard collision — houses, stalls, well, props, villagers,
     ward wall: she moves AROUND the village, never through it -------- */
  if (p.mode !== "dead") {
    collide(a.root.position, .42, null, true);
    Physics3D.resolvePlayer(a.root.position, .42);
  }
  a.root.rotation.y = p.yaw;`
  },
  {
    name: "3/13 Coexist legacy collide() with Physics3D for NPCs & foes",
    find: `function collide(pos, radius, skip) {
  for (const c of World.colliders) {
    if (c === skip) continue;
    if (c.above !== undefined && pos.y > c.above) continue;   /* decks yield to who's on them */
    const dx = pos.x - c.x, dz = pos.z - c.z;
    const d2 = dx * dx + dz * dz, rr = c.r + radius;
    if (d2 < rr * rr) {
      /* dead-centre landing has no push direction — nudge along a
         stable per-collider angle so nobody gets trapped inside */
      let d = Math.sqrt(d2), nx, nz;
      if (d2 > 1e-6) { nx = dx / d; nz = dz / d; }
      else { const a = (c.x * 13.73 + c.z * 7.91) % TAU; nx = Math.sin(a); nz = Math.cos(a); d = 0; }
      const push = rr - d;
      pos.x += nx * push; pos.z += nz * push;
    }
  }
  const dWall = Math.sqrt(pos.x * pos.x + pos.z * pos.z);`,
    replace: `function collide(pos, radius, skip, skipPhysics = false) {
  for (const c of World.colliders) {
    if (c === skip) continue;
    if (c.above !== undefined && pos.y > c.above) continue;   /* decks yield to who's on them */
    const dx = pos.x - c.x, dz = pos.z - c.z;
    const d2 = dx * dx + dz * dz, rr = c.r + radius;
    if (d2 < rr * rr) {
      /* dead-centre landing has no push direction — nudge along a
         stable per-collider angle so nobody gets trapped inside */
      let d = Math.sqrt(d2), nx, nz;
      if (d2 > 1e-6) { nx = dx / d; nz = dz / d; }
      else { const a = (c.x * 13.73 + c.z * 7.91) % TAU; nx = Math.sin(a); nz = Math.cos(a); d = 0; }
      const push = rr - d;
      pos.x += nx * push; pos.z += nz * push;
    }
  }
  if (!skipPhysics) {
    Physics3D.resolveBody(pos, radius, 1.66, Physics3D.MASK.ACTOR, skip);
  }
  const dWall = Math.sqrt(pos.x * pos.x + pos.z * pos.z);`
  },
  {
    name: "4/13 Check Physics3D.overlapsXZ in npcSpotClear()",
    find: `const NPC_LIST = [];
function npcSpotClear(x, z, pad = .45) {
  for (const c of World.colliders)
    if (Math.hypot(x - c.x, z - c.z) < c.r + pad) return false;
  return true;
}`,
    replace: `const NPC_LIST = [];
function npcSpotClear(x, z, pad = .45) {
  for (const c of World.colliders)
    if (Math.hypot(x - c.x, z - c.z) < c.r + pad) return false;
  if (Physics3D.overlapsXZ(x, z, pad, Physics3D.MASK.ACTOR)) return false;
  return true;
}`
  },
  {
    name: "5/13 Add Physics3D trunk cylinder support to treeBroad()",
    find: `/* ---------- broadleaf: bent trunk, root flare, blob canopy ---------- */
function treeBroad(bk, x, z, s) {
  let gy = groundY(x, z) - 0.05;`,
    replace: `/* ---------- broadleaf: bent trunk, root flare, blob canopy ---------- */
function treeBroad(bk, x, z, s, opts = {}) {
  let gy = groundY(x, z) - 0.05;`
  },
  {
    name: "6/13 Register trunk cylinder in treeBroad() when opts.physics3d is set",
    find: `      bk.leaf.push(g1, g2);
    }
  }
  pushCollider(x, z, 0.5 * s);
}

/* ---------- sugar palm: tall ringed trunk + fan of drooping fronds ---------- */`,
    replace: `      bk.leaf.push(g1, g2);
    }
  }
  if (opts.physics3d) {
    Physics3D.registerCylinder({
      x, z, r: rb * 1.35, minY: gy - 0.2, maxY: topY,
      category: Physics3D.CAT.SOLID | Physics3D.CAT.CAMERA_BLOCKER,
      label: opts.label || "tree-broad"
    });
  } else {
    pushCollider(x, z, 0.5 * s);
  }
}

/* ---------- sugar palm: tall ringed trunk + fan of drooping fronds ---------- */`
  },
  {
    name: "7/13 Migrate Proving-Ground Tree #1 ([6.5, -10.5]) & update villageSpot()",
    find: `  FOREST_TREES.push(...placed);
  /* village-edge trees (kept clear of the plaza) */
  for (const [x, z, s] of [[6.5, -10.5, 1.05], [-7.5, -11, 0.9], [18.5, 8.5, 1.15], [-14.5, 16.5, 1.0], [-4.5, 20.5, 0.8], [20, -2, 0.95]]) {
    treeBroad(bk, x, z, s);
    FOREST_TREES.push({ x, z });
  }

  /* ---------- Cambodian village flora — every yard keeps its fruit trees,
     the lanes carry coconuts, the shrines get their frangipani ---------- */
  const villageSpot = (x, z, r = 0.55) => {
    if (Math.abs(x) < 4.2 && z > 19 && z < 33) return false;   /* gate road */
    if (pathDist(x, z) < 1.7) return false;
    if (Math.hypot(x, z) < 8.6) return false;                 /* commons stays open */
    for (const f of FLATS) if (Math.hypot(x - f.x, z - f.z) < f.r - 0.9) return false;
    for (const p of PADIES) if (rectDist(x, z, p) < 2.4) return false;
    for (const c of World.colliders) if (Math.hypot(x - c.x, z - c.z) < c.r + r + 0.35) return false;
    return true;
  };`,
    replace: `  FOREST_TREES.push(...placed);
  /* village-edge trees (kept clear of the plaza) — index 0 is Phase 2.1 test tree */
  const villageEdgeTrees = [[6.5, -10.5, 1.05], [-7.5, -11, 0.9], [18.5, 8.5, 1.15], [-14.5, 16.5, 1.0], [-4.5, 20.5, 0.8], [20, -2, 0.95]];
  villageEdgeTrees.forEach(([x, z, s], idx) => {
    treeBroad(bk, x, z, s, idx === 0 ? { physics3d: true, label: "test-tree-village-broadleaf" } : undefined);
    FOREST_TREES.push({ x, z });
  });

  /* ---------- Cambodian village flora — every yard keeps its fruit trees,
     the lanes carry coconuts, the shrines get their frangipani ---------- */
  const villageSpot = (x, z, r = 0.55) => {
    if (Math.abs(x) < 4.2 && z > 19 && z < 33) return false;   /* gate road */
    if (pathDist(x, z) < 1.7) return false;
    if (Math.hypot(x, z) < 8.6) return false;                 /* commons stays open */
    for (const f of FLATS) if (Math.hypot(x - f.x, z - f.z) < f.r - 0.9) return false;
    for (const p of PADIES) if (rectDist(x, z, p) < 2.4) return false;
    for (const c of World.colliders) if (Math.hypot(x - c.x, z - c.z) < c.r + r + 0.35) return false;
    if (Physics3D.overlapsXZ(x, z, r + 0.35, Physics3D.MASK.ACTOR)) return false;
    return true;
  };`
  },
  {
    name: "8/13 Add rotated OBB fence span registration to bambooFence & picketFence",
    find: `/* weathered bamboo fence line — leaning stakes, sagging double rails,
   gaps where a stake rotted away, a splint where it was patched */
function bambooFence(x1, z1, x2, z2, opts = {}) {
  const len = Math.hypot(x2 - x1, z2 - z1);
  const n = Math.max(2, Math.round(len / (opts.gap ?? 0.62)));
  let lastS = null;
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    const fx = lerp(x1, x2, f) + rand(-.07, .07), fz = lerp(z1, z2, f) + rand(-.07, .07);
    const gy = groundY(fx, fz);
    if (opts.block && opts.block(fx, fz)) { lastS = null; continue; }
    const missing = Math.random() < (opts.missing ?? 0.16);
    const h = missing ? 0 : (Math.random() < 0.12 ? rand(.3, .5) : rand(.95, 1.32));
    if (!missing) {
      const st = cylGeo(.028, .036, h, tint(0x9aa060, .68, 1.05).getHex(), 5);
      st.translate(0, h / 2, 0);
      st.rotateZ(rand(-.17, .17));
      st.rotateY(rand(0, TAU));
      st.translate(fx, gy, fz);
      BAMBOO_BK.culm.push(st);
    }
    /* rails tie standing stakes together; skip where a stake is gone */
    if (lastS && !missing && Math.random() < 0.85) {
      const dx2 = fx - lastS.x, dz2 = fz - lastS.z;
      const rl = Math.hypot(dx2, dz2);
      if (rl > 0.14) {
        const ry = (lastS.gy + gy) / 2 + rand(.52, .62);
        const nl = Math.random() < 0.7 ? 2 : 1;
        for (let rI = 0; rI < nl; rI++) {
          const rY2 = ry + rI * rand(.34, .44);
          const rg = cylGeo(.02, .026, rl, tint(0x8a9455, .7, 1.05).getHex(), 5);
          const dir = new THREE.Vector3(dx2 / rl, 0, dz2 / rl).normalize();
          const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
          q.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(rand(-.05, .05), 0, rand(-.06, .06))));
          rg.applyMatrix4(new THREE.Matrix4().compose(
            new THREE.Vector3((fx + lastS.x) / 2, rY2, (fz + lastS.z) / 2), q, new THREE.Vector3(1, 1, 1)));
          BAMBOO_BK.culm.push(rg);
        }
        /* splint patch where the fence was mended */
        if (Math.random() < 0.18) {
          const sg = cylGeo(.016, .02, rl * .8, tint(0x6a7440, .8, 1.1).getHex(), 4);
          const q2 = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.atan2(dx2, dz2), rand(.5, .8)));
          sg.applyMatrix4(new THREE.Matrix4().compose(
            new THREE.Vector3((fx + lastS.x) / 2, ry - .25, (fz + lastS.z) / 2), q2, new THREE.Vector3(1, 1, 1)));
          BAMBOO_BK.culm.push(sg);
        }
      }
    }
    lastS = missing ? null : { x: fx, z: fz, gy };
  }
}

/* hand-split picket fence — the old kind, silvered by weather */
function picketFence(x1, z1, x2, z2, opts = {}) {
  const len = Math.hypot(x2 - x1, z2 - z1);
  const n = Math.max(2, Math.round(len / (opts.gap ?? 0.42)));
  let lastS = null;
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    const fx = lerp(x1, x2, f) + rand(-.05, .05), fz = lerp(z1, z2, f) + rand(-.05, .05);
    const gy = groundY(fx, fz);
    if (opts.block && opts.block(fx, fz)) { lastS = null; continue; }
    const missing = Math.random() < (opts.missing ?? 0.2);
    const h = missing ? 0 : rand(.72, 1.02);
    if (!missing) {
      const col = tint(0x8a8272, .72, 1.08).getHex();
      /* split picket: tapered, faceted, pointed top */
      const pk = coneGeo(rand(.05, .07), h, col, 4);
      pk.scale(1, 1, .42);
      pk.translate(0, h / 2, 0);
      pk.rotateZ(rand(-.14, .14));
      pk.rotateY(Math.atan2(x2 - x1, z2 - z1) + rand(-.1, .1));
      pk.translate(fx, gy, fz);
      BAMBOO_BK.culm.push(pk);
    }
    if (lastS && !missing && Math.random() < 0.8) {
      const dx2 = fx - lastS.x, dz2 = fz - lastS.z;
      const rl = Math.hypot(dx2, dz2);
      if (rl > 0.1) {
        const ry = (lastS.gy + gy) / 2 + rand(.5, .6);
        const rg = hewnGeo(rl, .024, .03, tint(0x7a7262, .75, 1.05).getHex(), (fx * 7) | 0);
        const q = new THREE.Quaternion().setFromUnitVectors(
          new THREE.Vector3(0, 1, 0), new THREE.Vector3(dx2 / rl, 0, dz2 / rl).normalize());
        rg.applyMatrix4(new THREE.Matrix4().compose(
          new THREE.Vector3((fx + lastS.x) / 2, ry, (fz + lastS.z) / 2), q, new THREE.Vector3(1, 1, 1)));
        BAMBOO_BK.culm.push(rg);
      }
    }
    lastS = missing ? null : { x: fx, z: fz, gy };
  }
}`,
    replace: `/* register a fitted rotated OBB for a contiguous standing fence span */
function registerFenceSpan(s0, s1, topH, label) {
  if (!s0 || !s1 || s0 === s1) return;
  const dx = s1.x - s0.x, dz = s1.z - s0.z;
  const span = Math.hypot(dx, dz);
  if (span < 0.15) return;
  Physics3D.registerBox({
    x: (s0.x + s1.x) * 0.5,
    z: (s0.z + s1.z) * 0.5,
    hx: 0.09,
    hz: span * 0.5 + 0.05,
    minY: Math.min(s0.gy, s1.gy) - 0.2,
    maxY: Math.max(s0.gy, s1.gy) + topH,
    rotY: Math.atan2(dx, dz),
    category: Physics3D.CAT.FENCE,
    label: label || "fence-span"
  });
}

/* weathered bamboo fence line — leaning stakes, sagging double rails,
   gaps where a stake rotted away, a splint where it was patched */
function bambooFence(x1, z1, x2, z2, opts = {}) {
  const len = Math.hypot(x2 - x1, z2 - z1);
  const n = Math.max(2, Math.round(len / (opts.gap ?? 0.62)));
  let lastS = null, spanStart = null;
  const flushSpan = () => {
    if (opts.physics3d && spanStart && lastS && spanStart !== lastS) {
      registerFenceSpan(spanStart, lastS, 1.28, opts.label || "bamboo-fence");
    }
    spanStart = null;
  };
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    const fx = lerp(x1, x2, f) + rand(-.07, .07), fz = lerp(z1, z2, f) + rand(-.07, .07);
    const gy = groundY(fx, fz);
    if (opts.block && opts.block(fx, fz)) { flushSpan(); lastS = null; continue; }
    const missing = Math.random() < (opts.missing ?? 0.16);
    const h = missing ? 0 : (Math.random() < 0.12 ? rand(.3, .5) : rand(.95, 1.32));
    if (!missing) {
      const st = cylGeo(.028, .036, h, tint(0x9aa060, .68, 1.05).getHex(), 5);
      st.translate(0, h / 2, 0);
      st.rotateZ(rand(-.17, .17));
      st.rotateY(rand(0, TAU));
      st.translate(fx, gy, fz);
      BAMBOO_BK.culm.push(st);
    } else {
      flushSpan();
    }
    /* rails tie standing stakes together; skip where a stake is gone */
    const railOk = opts.physics3d ? true : Math.random() < 0.85;
    if (lastS && !missing && railOk) {
      const dx2 = fx - lastS.x, dz2 = fz - lastS.z;
      const rl = Math.hypot(dx2, dz2);
      if (rl > 0.14) {
        if (!spanStart) spanStart = lastS;
        const ry = (lastS.gy + gy) / 2 + rand(.52, .62);
        const nl = Math.random() < 0.7 ? 2 : 1;
        for (let rI = 0; rI < nl; rI++) {
          const rY2 = ry + rI * rand(.34, .44);
          const rg = cylGeo(.02, .026, rl, tint(0x8a9455, .7, 1.05).getHex(), 5);
          const dir = new THREE.Vector3(dx2 / rl, 0, dz2 / rl).normalize();
          const q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), dir);
          q.multiply(new THREE.Quaternion().setFromEuler(new THREE.Euler(rand(-.05, .05), 0, rand(-.06, .06))));
          rg.applyMatrix4(new THREE.Matrix4().compose(
            new THREE.Vector3((fx + lastS.x) / 2, rY2, (fz + lastS.z) / 2), q, new THREE.Vector3(1, 1, 1)));
          BAMBOO_BK.culm.push(rg);
        }
        /* splint patch where the fence was mended */
        if (Math.random() < 0.18) {
          const sg = cylGeo(.016, .02, rl * .8, tint(0x6a7440, .8, 1.1).getHex(), 4);
          const q2 = new THREE.Quaternion().setFromEuler(new THREE.Euler(0, Math.atan2(dx2, dz2), rand(.5, .8)));
          sg.applyMatrix4(new THREE.Matrix4().compose(
            new THREE.Vector3((fx + lastS.x) / 2, ry - .25, (fz + lastS.z) / 2), q2, new THREE.Vector3(1, 1, 1)));
          BAMBOO_BK.culm.push(sg);
        }
      }
    } else if (!missing) {
      flushSpan();
    }
    lastS = missing ? null : { x: fx, z: fz, gy };
    if (lastS && !spanStart) spanStart = lastS;
  }
  flushSpan();
}

/* hand-split picket fence — the old kind, silvered by weather */
function picketFence(x1, z1, x2, z2, opts = {}) {
  const len = Math.hypot(x2 - x1, z2 - z1);
  const n = Math.max(2, Math.round(len / (opts.gap ?? 0.42)));
  let lastS = null, spanStart = null;
  const flushSpan = () => {
    if (opts.physics3d && spanStart && lastS && spanStart !== lastS) {
      registerFenceSpan(spanStart, lastS, 1.05, opts.label || "picket-fence");
    }
    spanStart = null;
  };
  for (let i = 0; i <= n; i++) {
    const f = i / n;
    const fx = lerp(x1, x2, f) + rand(-.05, .05), fz = lerp(z1, z2, f) + rand(-.05, .05);
    const gy = groundY(fx, fz);
    if (opts.block && opts.block(fx, fz)) { flushSpan(); lastS = null; continue; }
    const missing = Math.random() < (opts.missing ?? 0.2);
    const h = missing ? 0 : rand(.72, 1.02);
    if (!missing) {
      const col = tint(0x8a8272, .72, 1.08).getHex();
      /* split picket: tapered, faceted, pointed top */
      const pk = coneGeo(rand(.05, .07), h, col, 4);
      pk.scale(1, 1, .42);
      pk.translate(0, h / 2, 0);
      pk.rotateZ(rand(-.14, .14));
      pk.rotateY(Math.atan2(x2 - x1, z2 - z1) + rand(-.1, .1));
      pk.translate(fx, gy, fz);
      BAMBOO_BK.culm.push(pk);
    } else {
      flushSpan();
    }
    const railOk = opts.physics3d ? true : Math.random() < 0.8;
    if (lastS && !missing && railOk) {
      const dx2 = fx - lastS.x, dz2 = fz - lastS.z;
      const rl = Math.hypot(dx2, dz2);
      if (rl > 0.1) {
        if (!spanStart) spanStart = lastS;
        const ry = (lastS.gy + gy) / 2 + rand(.5, .6);
        const rg = hewnGeo(rl, .024, .03, tint(0x7a7262, .75, 1.05).getHex(), (fx * 7) | 0);
        const q = new THREE.Quaternion().setFromUnitVectors(
          new THREE.Vector3(0, 1, 0), new THREE.Vector3(dx2 / rl, 0, dz2 / rl).normalize());
        rg.applyMatrix4(new THREE.Matrix4().compose(
          new THREE.Vector3((fx + lastS.x) / 2, ry, (fz + lastS.z) / 2), q, new THREE.Vector3(1, 1, 1)));
        BAMBOO_BK.culm.push(rg);
      }
    } else if (!missing) {
      flushSpan();
    }
    lastS = missing ? null : { x: fx, z: fz, gy };
    if (lastS && !spanStart) spanStart = lastS;
  }
  flushSpan();
}`
  },
  {
    name: "9/13 Add accurate rotated OBB footprint support to stiltHouse()",
    find: `  /* access: ladder or notched log stair */
  if (!mini) {
    const ld = d / 2 + porchD;
    if (Math.random() < 0.55) {`,
    replace: `  /* access: ladder or notched log stair */
  const isLadder = Math.random() < 0.55;
  if (!mini) {
    const ld = d / 2 + porchD;
    if (isLadder) {`
  },
  {
    name: "10/13 Register stiltHouse() OBBs when opts.physics3d is enabled",
    find: `  g.position.set(x, gy, z);
  g.rotation.y = rot;
  scene.add(g);
  if (!mini) {
    /* two hugging colliders (body + porch) — one big circle overestimated
       the footprint by a metre and walled off half the lane */
    pushCollider(x, z, Math.max(w, d) / 2 + 0.18);
    pushCollider(x + Math.sin(rot) * (d / 2 + porchD / 2),
                 z + Math.cos(rot) * (d / 2 + porchD / 2), porchD / 2 + 0.22);
    /* clothesline with fluttering scraps */`,
    replace: `  g.position.set(x, gy, z);
  g.rotation.y = rot;
  scene.add(g);
  if (!mini) {
    if (opts.physics3d) {
      const tag = opts.label || "stilt-house";
      /* main stilt-house footprint (stilts + woven/plank walls + lower roof) */
      Physics3D.registerBox({
        x, z, hx: w / 2, hz: d / 2,
        minY: gy - 0.25, maxY: gy + wallTopY + riseH * 0.55, rotY: rot,
        category: Physics3D.CAT.SOLID | Physics3D.CAT.CAMERA_BLOCKER,
        label: tag + "-body"
      });
      /* full-width front porch + railing */
      const pOffZ = d / 2 + porchD / 2;
      Physics3D.registerBox({
        x: x + Math.sin(rot) * pOffZ,
        z: z + Math.cos(rot) * pOffZ,
        hx: w / 2, hz: porchD / 2,
        minY: gy - 0.25, maxY: gy + lift + 0.48, rotY: rot,
        category: Physics3D.CAT.SOLID | Physics3D.CAT.CAMERA_BLOCKER,
        label: tag + "-porch"
      });
      /* front access ladder or notched log stair */
      const stairD = isLadder ? 0.50 : 0.85;
      const sOffZ = d / 2 + porchD + stairD / 2;
      Physics3D.registerBox({
        x: x + Math.sin(rot) * sOffZ,
        z: z + Math.cos(rot) * sOffZ,
        hx: isLadder ? 0.24 : 0.18, hz: stairD / 2,
        minY: gy - 0.15, maxY: gy + lift, rotY: rot,
        category: Physics3D.CAT.SOLID,
        label: tag + "-stair"
      });
      if (opts.leanTo) {
        const side = winSide === -1 ? 1 : -1;
        const shedW = d * 0.62, shedD = 1.25;
        const cxL = side * (w / 2 + shedD / 2 + 0.05);
        Physics3D.registerBox({
          x: x + cxL * Math.cos(rot),
          z: z - cxL * Math.sin(rot),
          hx: shedD / 2, hz: shedW / 2,
          minY: gy - 0.2, maxY: gy + lift * 0.85, rotY: rot,
          category: Physics3D.CAT.SOLID | Physics3D.CAT.CAMERA_BLOCKER,
          label: tag + "-leanto"
        });
      }
    } else {
      /* legacy two-circle footprint (unmigrated houses) */
      pushCollider(x, z, Math.max(w, d) / 2 + 0.18);
      pushCollider(x + Math.sin(rot) * (d / 2 + porchD / 2),
                   z + Math.cos(rot) * (d / 2 + porchD / 2), porchD / 2 + 0.22);
    }
    /* clothesline with fluttering scraps */`
  },
  {
    name: "11/13 Migrate Proving-Ground House #0 ([-10.6, 2.3]) & Picket Fence in buildVillage()",
    find: `  HOUSE_SPOTS.forEach(([x, z, r], i) => {
    const v = { ...VARIANTS[i % VARIANTS.length], pal: HOUSE_PALS[(Math.random() * HOUSE_PALS.length) | 0] };
    if (Math.random() < .25) v.wallStyle = ["weave", "plank", "mixed"][(Math.random() * 3) | 0];
    if (Math.random() < .3) v.winSide = -v.winSide;
    if (Math.random() < .15) v.tattered = true;
    stiltHouse(scene, x, z, r, v);
  });`,
    replace: `  HOUSE_SPOTS.forEach(([x, z, r], i) => {
    const v = {
      ...VARIANTS[i % VARIANTS.length],
      pal: HOUSE_PALS[(Math.random() * HOUSE_PALS.length) | 0],
      ...(i === 0 ? { physics3d: true, label: "test-house-plaza-west" } : {})
    };
    if (Math.random() < .25) v.wallStyle = ["weave", "plank", "mixed"][(Math.random() * 3) | 0];
    if (Math.random() < .3) v.winSide = -v.winSide;
    if (Math.random() < .15) v.tattered = true;
    stiltHouse(scene, x, z, r, v);
  });`
  },
  {
    name: "12/13 Enable Physics3D on Herb-Hut Picket Fence & fenceBlock()",
    find: `  /* ---------- yard fences: patched, leaning, mostly bamboo ---------- */
  const fenceBlock = (x, z) => {
    if (pathDist(x, z) < 1.15) return true;
    for (const c of World.colliders) if (Math.hypot(x - c.x, z - c.z) < c.r + .45) return true;
    return false;
  };`,
    replace: `  /* ---------- yard fences: patched, leaning, mostly bamboo ---------- */
  const fenceBlock = (x, z) => {
    if (pathDist(x, z) < 1.15) return true;
    for (const c of World.colliders) if (Math.hypot(x - c.x, z - c.z) < c.r + .45) return true;
    if (Physics3D.overlapsXZ(x, z, .45, Physics3D.CAT.SOLID)) return true;
    return false;
  };`
  },
  {
    name: "12b/13 Tag Herb-Hut Picket Fence with physics3d: true",
    find: `  picketFence(-12.4, -8.2, -8.9, -10.4, { block: fenceBlock, missing: .3 });`,
    replace: `  /* Phase 2.1 test fence: diagonal split-picket run beside Kru Sokha's herb hut */
  picketFence(-12.4, -8.2, -8.9, -10.4, { block: fenceBlock, missing: 0, physics3d: true, label: "test-fence-herb-picket" });`
  },
  {
    name: "13/13 Migrate Proving-Ground Sunken Temple South Gallery Wall & wire F2/` debug toggle",
    find: `  /* ---- gallery walls: bas relief + inscriptions, doorways broken ---- */
  const wallRun = (x0, x1, z, h, gapAt) => {
    for (let x = x0; x < x1; x += 3.4) {
      const cx = Math.min(x + 1.7, x1 - 1.7);
      if (Math.abs(cx - gapAt) < 1.5) continue;               /* doorway */
      const seg = sb(3.4, h, .42);
      seg.translate(cx, terraceY + h / 2, z);
      put("sand", seg);
      const rel = new THREE.PlaneGeometry(2.2, h * .62);
      rel.rotateY(z > TZ ? Math.PI : 0);
      setVertColor(rel, 0xe6dfc8);
      rel.translate(cx, terraceY + h * .44, z + (z > TZ ? -.24 : .24));
      put("relief", rel);
      const insc = new THREE.PlaneGeometry(.9, h * .5);
      insc.rotateY(z > TZ ? Math.PI : 0);
      setVertColor(insc, 0xded6bc);
      insc.translate(cx - 1.35, terraceY + h * .38, z + (z > TZ ? -.24 : .24));
      put("insc", insc);
    }
    /* doorway jambs + a continuous collider line so nothing clips walls */
    if (gapAt >= x0 + 1.6 && gapAt <= x1 - 1.6) {
      for (const jx of [gapAt - 1.55, gapAt + 1.55]) {
        const jb = sb(.55, h + .35, .6);
        jb.translate(jx, terraceY + (h + .35) / 2, z);
        put("sand", jb);
        pushCollider(jx, z, .5);
      }
    }
    for (let xx = x0 + .6; xx < x1; xx += 1.15) {
      const bx = Math.min(xx, x1 - .6);
      if (Math.abs(bx - gapAt) < 1.35) continue;
      pushCollider(bx, z, .68);
    }
  };
  /* south gallery: x 16.4→29.2, doorway at x 21.6 */
  wallRun(16.4, 29.2, TZ + 4.9, 2.7, 21.6);`,
    replace: `  /* ---- gallery walls: bas relief + inscriptions, doorways broken ---- */
  const wallRun = (x0, x1, z, h, gapAt, usePhysics = false) => {
    for (let x = x0; x < x1; x += 3.4) {
      const cx = Math.min(x + 1.7, x1 - 1.7);
      if (Math.abs(cx - gapAt) < 1.5) continue;               /* doorway */
      const seg = sb(3.4, h, .42);
      seg.translate(cx, terraceY + h / 2, z);
      put("sand", seg);
      const rel = new THREE.PlaneGeometry(2.2, h * .62);
      rel.rotateY(z > TZ ? Math.PI : 0);
      setVertColor(rel, 0xe6dfc8);
      rel.translate(cx, terraceY + h * .44, z + (z > TZ ? -.24 : .24));
      put("relief", rel);
      const insc = new THREE.PlaneGeometry(.9, h * .5);
      insc.rotateY(z > TZ ? Math.PI : 0);
      setVertColor(insc, 0xded6bc);
      insc.translate(cx - 1.35, terraceY + h * .38, z + (z > TZ ? -.24 : .24));
      put("insc", insc);
    }
    /* doorway jambs + a continuous collider line so nothing clips walls */
    if (gapAt >= x0 + 1.6 && gapAt <= x1 - 1.6) {
      for (const jx of [gapAt - 1.55, gapAt + 1.55]) {
        const jb = sb(.55, h + .35, .6);
        jb.translate(jx, terraceY + (h + .35) / 2, z);
        put("sand", jb);
        if (usePhysics) {
          Physics3D.registerBox({
            x: jx, z, hx: 0.275, hz: 0.30,
            minY: terraceY - 0.2, maxY: terraceY + h + 0.35, rotY: 0,
            category: Physics3D.CAT.SOLID | Physics3D.CAT.CAMERA_BLOCKER,
            label: "test-temple-south-jamb"
          });
        } else {
          pushCollider(jx, z, .5);
        }
      }
    }
    if (usePhysics) {
      /* contiguous OBBs matching the carved sandstone wall wings */
      let spanMin = null, spanMax = null;
      const flushWall = (wing) => {
        if (spanMin === null) return;
        Physics3D.registerBox({
          x: (spanMin + spanMax) * 0.5,
          z,
          hx: (spanMax - spanMin) * 0.5,
          hz: 0.24,
          minY: terraceY - 0.2,
          maxY: terraceY + h,
          rotY: 0,
          category: Physics3D.CAT.SOLID | Physics3D.CAT.CAMERA_BLOCKER,
          label: "test-temple-south-wall-" + wing
        });
        spanMin = spanMax = null;
      };
      for (let x = x0; x < x1; x += 3.4) {
        const cx = Math.min(x + 1.7, x1 - 1.7);
        if (Math.abs(cx - gapAt) < 1.5) { flushWall("west"); continue; }
        if (spanMin === null) spanMin = cx - 1.7;
        spanMax = Math.max(spanMax ?? -1e9, cx + 1.7);
      }
      flushWall("east");
    } else {
      for (let xx = x0 + .6; xx < x1; xx += 1.15) {
        const bx = Math.min(xx, x1 - .6);
        if (Math.abs(bx - gapAt) < 1.35) continue;
        pushCollider(bx, z, .68);
      }
    }
  };
  /* south gallery: x 16.4→29.2, doorway at x 21.6 (Phase 2.1 Physics3D test wall) */
  wallRun(16.4, 29.2, TZ + 4.9, 2.7, 21.6, true);`
  },
  {
    name: "13b/13 Expose window.__Physics3D & ?physdebug=1 in boot()",
    find: `  window.__questRespawnFoes = questRespawnFoes; window.__courtArena = COURT_ARENA;
  window.__hudRespawn = hudRespawn;
  requestAnimationFrame(() => { fader.style.opacity = 0; });`,
    replace: `  window.__questRespawnFoes = questRespawnFoes; window.__courtArena = COURT_ARENA;
  window.__hudRespawn = hudRespawn;
  window.__Physics3D = Physics3D;
  if (new URLSearchParams(location.search).get("physdebug") === "1") Physics3D.setDebug(true);
  requestAnimationFrame(() => { fader.style.opacity = 0; });`
  },
  {
    name: "13c/13 Add Physics3D to __DEBUG3D & F2 / Backtick toggle in loop()",
    find: `  window.__DEBUG3D = { W3, QUEST, spawnFoe, storyMoment, setLang, BLOOD, VOICE,
  playerPos: () => bopha.root.position.clone(), playerYaw: () => P_player.yaw,
  playerMode: () => P_player.mode, playerDead: () => P_player.dead };
  loop();`,
    replace: `  window.__DEBUG3D = { W3, QUEST, Physics3D, spawnFoe, storyMoment, setLang, BLOOD, VOICE,
  playerPos: () => bopha.root.position.clone(), playerYaw: () => P_player.yaw,
  playerMode: () => P_player.mode, playerDead: () => P_player.dead };
  loop();`
  },
  {
    name: "13d/13 Wire F2 / Backtick (`) debug wireframe toggle in loop()",
    find: `    if (W3.keysOnce.m) {
      if (W3.state !== "dead") MAPSYS.toggle();
    }
  }

  /* AI-painted chapter cutscenes pause the night until dismissed */`,
    replace: `    if (W3.keysOnce.m) {
      if (W3.state !== "dead") MAPSYS.toggle();
    }
  }
  if ((W3.state === "play" || W3.state === "pause") && (W3.keysOnce.F2 || W3.keysOnce["\\x60"])) {
    const on = Physics3D.toggleDebug();
    const st = Physics3D.stats();
    console.log("Physics3D debug:", on ? "ON" : "OFF", st);
    if (typeof hudQuote === "function") {
      hudQuote("Collider wireframes " + (on ? "ENABLED" : "HIDDEN") + " (" + st.boxes + " OBBs, " + st.cylinders + " cylinders).", "PHYSICS3D DEBUG");
    }
  }

  /* AI-painted chapter cutscenes pause the night until dismissed */`
  }
];

/* ---------- 3. Apply all patches with strict uniqueness verification ---------- */
for (const p of PATCHES) {
  const occurrences = html.split(p.find).length - 1;
  if (occurrences !== 1) {
    console.error(`PATCH FAILED [${p.name}]: expected 1 match, found ${occurrences}. Aborting without modifying files.`);
    process.exit(1);
  }
  html = html.replace(p.find, p.replace);
  console.log("  [OK] " + p.name);
}

/* ---------- 4. Syntax-check the entire <script type="module"> block ---------- */
const modStart = html.indexOf('<script type="module">');
const modEnd = html.lastIndexOf("</script>");
if (modStart === -1 || modEnd === -1 || modEnd <= modStart) {
  console.error("ERROR: Could not locate <script type=\"module\"> block for syntax validation.");
  process.exit(1);
}
const moduleJS = html
  .slice(modStart + '<script type="module">'.length, modEnd)
  .replace(/^\s*import\s+\*\s+as\s+THREE\s+from\s+["']three["'];?/m, "const THREE = {};");

try {
  new vm.Script(moduleJS, { filename: "game3d.module.js" });
  console.log("  [OK] JavaScript syntax check passed (0 errors across all 3,550+ lines).");
} catch (syntaxErr) {
  console.error("SYNTAX VALIDATION FAILED — file was NOT written:\n", syntaxErr);
  process.exit(1);
}

/* ---------- 5. Backup original & write patched HTML ---------- */
const backupPath = outputPath.replace(/\.html$/i, ".phase1.bak.html");
if (fs.existsSync(outputPath) && !fs.existsSync(backupPath)) {
  fs.copyFileSync(outputPath, backupPath);
  console.log("  [OK] Backed up original file to " + path.relative(process.cwd(), backupPath));
}

const finalOut = useCRLF ? html.replace(/\n/g, "\r\n") : html;
fs.mkdirSync(path.dirname(outputPath), { recursive: true });
fs.writeFileSync(outputPath, finalOut, "utf8");

console.log("\nSUCCESS: Phase 2.1 (Physics3D) cleanly applied to " + path.relative(process.cwd(), outputPath));
console.log("Tip: Press F2 or ` (backtick) in-game to toggle Physics3D collider wireframes.");