// Dachgeometrie: Flach, Pult, Sattel, Walm (auch Krüppelwalm), Freiform.
// roofGeometry ist rein (ohne THREE). Triangulierung/Meshes nutzen THREE.
import * as THREE from 'three';
import { DEG, dirFromAzimuth, azimuthOfNormal } from './solar.js';

export const ROOF_TYPES = {
  flat: 'Flachdach',
  gable: 'Satteldach',
  mono: 'Pultdach (schräg)',
  hip: 'Walmdach',
  free: 'Freiform',
};

const COLOR_SLOPED = 0xb5523b;
const COLOR_FLAT = 0x8a8f98;
const COLOR_WALL = 0xe8e2d6;
const COLOR_ACCENT = 0x3fa9f5;

const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);

// ---------- reine Geometrie ----------

function dedupe(poly) {
  const out = [];
  for (const p of poly) {
    const q = out[out.length - 1];
    if (q && Math.abs(q[0] - p[0]) < 1e-9 && Math.abs(q[1] - p[1]) < 1e-9 && Math.abs(q[2] - p[2]) < 1e-9) continue;
    out.push(p);
  }
  while (out.length > 1) {
    const a = out[0], b = out[out.length - 1];
    if (Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[1] - b[1]) < 1e-9 && Math.abs(a[2] - b[2]) < 1e-9) out.pop();
    else break;
  }
  return out;
}

// Newell-Normale (nicht normiert)
function newell(poly) {
  let nx = 0, ny = 0, nz = 0;
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i], b = poly[(i + 1) % poly.length];
    nx += (a[1] - b[1]) * (a[2] + b[2]);
    ny += (a[2] - b[2]) * (a[0] + b[0]);
    nz += (a[0] - b[0]) * (a[1] + b[1]);
  }
  return [nx, ny, nz];
}

function makeFace(roofId, index, polyIn) {
  let poly = dedupe(polyIn);
  if (poly.length < 3) return null;
  let n = newell(poly);
  if (n[1] < 0) {
    poly = poly.slice().reverse();
    n = newell(poly);
  }
  const len = Math.hypot(n[0], n[1], n[2]);
  if (len < 1e-9 || n[1] <= 0) return null;
  const normal = [n[0] / len, n[1] / len, n[2] / len];
  const pitch = Math.acos(Math.max(-1, Math.min(1, normal[1]))) / DEG;
  let azimuth = 180;
  if (pitch >= 1) {
    azimuth = azimuthOfNormal(normal);
    azimuth = Math.round(azimuth * 1e6) / 1e6;
    if (azimuth >= 360) azimuth -= 360;
  }
  return { roofId, index, poly, normal, pitch, azimuth };
}

function emptyGeo() {
  return { faces: [], walls: [] };
}

export function roofGeometry(roof) {
  if (!roof) return emptyGeo();
  const id = roof.id;
  const type = roof.type;
  const H = Math.max(0, num(roof.eaveHeight, 0));
  const pitchDeg = Math.max(0, Math.min(75, num(roof.pitch, 0)));
  const t = Math.tan(pitchDeg * DEG);
  const polys = [];
  const walls = [];

  if (type === 'free') {
    const pts = (roof.points || []).filter((p) => p && isFinite(p[0]) && isFinite(p[1]));
    if (pts.length < 3) return emptyGeo();
    const d = dirFromAzimuth(num(roof.azimuth, 180));
    let dmax = -Infinity;
    for (const p of pts) dmax = Math.max(dmax, d[0] * p[0] + d[2] * p[1]);
    const top = pts.map((p) => [p[0], H + t * (dmax - (d[0] * p[0] + d[2] * p[1])), p[1]]);
    polys.push(top);
    for (let i = 0; i < top.length; i++) {
      const a = top[i], b = top[(i + 1) % top.length];
      if (Math.abs(a[0] - b[0]) < 1e-9 && Math.abs(a[2] - b[2]) < 1e-9) continue;
      walls.push([[a[0], 0, a[2]], [b[0], 0, b[2]], b, a]);
    }
  } else {
    const L = Math.max(0.01, num(roof.length, 10));
    const W = Math.max(0.01, num(roof.width, 8));
    const cx = num(roof.cx, 0), cz = num(roof.cz, 0);
    const rho = (num(roof.azimuth, 180) - 180) * DEG;
    const c = Math.cos(rho), s = Math.sin(rho);
    const tw = (lx, y, lz) => [cx + lx * c - lz * s, y, cz + lx * s + lz * c];
    const hl = L / 2, hw = W / 2;

    // Wand als Polygon aus lokalen (lx, y, lz)
    const wall = (...pts) => walls.push(pts.map((p) => tw(p[0], p[1], p[2])));
    const rectWalls = (h) => {
      wall([-hl, 0, hw], [hl, 0, hw], [hl, h, hw], [-hl, h, hw]);
      wall([hl, 0, -hw], [-hl, 0, -hw], [-hl, h, -hw], [hl, h, -hw]);
      wall([hl, 0, hw], [hl, 0, -hw], [hl, h, -hw], [hl, h, hw]);
      wall([-hl, 0, -hw], [-hl, 0, hw], [-hl, h, hw], [-hl, h, -hw]);
    };

    if (type === 'flat') {
      polys.push([tw(-hl, H, -hw), tw(hl, H, -hw), tw(hl, H, hw), tw(-hl, H, hw)]);
      rectWalls(H);
    } else if (type === 'mono') {
      const yAt = (lz) => H + (hw - lz) * t;
      polys.push([tw(-hl, yAt(-hw), -hw), tw(hl, yAt(-hw), -hw), tw(hl, yAt(hw), hw), tw(-hl, yAt(hw), hw)]);
      wall([-hl, 0, hw], [hl, 0, hw], [hl, yAt(hw), hw], [-hl, yAt(hw), hw]);
      wall([hl, 0, -hw], [-hl, 0, -hw], [-hl, yAt(-hw), -hw], [hl, yAt(-hw), -hw]);
      wall([hl, 0, hw], [hl, 0, -hw], [hl, yAt(-hw), -hw], [hl, yAt(hw), hw]);
      wall([-hl, 0, -hw], [-hl, 0, hw], [-hl, yAt(hw), hw], [-hl, yAt(-hw), -hw]);
    } else if (type === 'hip') {
      // Walmdach. hipRun = Walmlänge (waagrecht vom Giebel bis zum Firstende,
      // gleiche Neigung wie das Hauptdach). Leer oder ≥ halbe Breite = volles Walmdach, kürzer = Krüppelwalm.
      // Volles Walmdach: First entlang der längeren Seite. Krüppelwalm (Walmlänge < halbe Länge): First immer
      // entlang „Länge“, damit „Breite“ die Giebelseite bleibt.
      const hr = num(roof.hipRun, NaN);
      const along = L >= W || hr < hl;
      const A = along ? hl : hw, B = along ? hw : hl;
      const m = (a, y, b) => (along ? tw(a, y, b) : tw(b, y, a));
      const yr = H + B * t;
      const r = Math.max(0, Math.min(isFinite(hr) ? hr : B, B, A));
      const yh = yr - r * t; // Höhe der Walm-Unterkante am Giebel
      polys.push([m(-A, H, B), m(A, H, B), m(A, yh, r), m(A - r, yr, 0), m(-A + r, yr, 0), m(-A, yh, r)]);
      polys.push([m(A, H, -B), m(-A, H, -B), m(-A, yh, -r), m(-A + r, yr, 0), m(A - r, yr, 0), m(A, yh, -r)]);
      if (r > 1e-6) {
        polys.push([m(A, yh, r), m(A, yh, -r), m(A - r, yr, 0)]);
        polys.push([m(-A, yh, -r), m(-A, yh, r), m(-A + r, yr, 0)]);
      }
      const wallM = (...pts) => walls.push(pts.map((q) => m(q[0], q[1], q[2])));
      wallM([-A, 0, B], [A, 0, B], [A, H, B], [-A, H, B]);
      wallM([A, 0, -B], [-A, 0, -B], [-A, H, -B], [A, H, -B]);
      wallM([A, 0, B], [A, 0, -B], [A, H, -B], [A, yh, -r], [A, yh, r], [A, H, B]);
      wallM([-A, 0, -B], [-A, 0, B], [-A, H, B], [-A, yh, r], [-A, yh, -r], [-A, H, -B]);
    } else {
      // gable (Standard)
      const yr = H + hw * t;
      polys.push([tw(-hl, H, hw), tw(hl, H, hw), tw(hl, yr, 0), tw(-hl, yr, 0)]); // vorne (+lz)
      polys.push([tw(hl, H, -hw), tw(-hl, H, -hw), tw(-hl, yr, 0), tw(hl, yr, 0)]); // hinten
      wall([-hl, 0, hw], [hl, 0, hw], [hl, H, hw], [-hl, H, hw]);
      wall([hl, 0, -hw], [-hl, 0, -hw], [-hl, H, -hw], [hl, H, -hw]);
      wall([hl, 0, hw], [hl, 0, -hw], [hl, H, -hw], [hl, yr, 0], [hl, H, hw]);
      wall([-hl, 0, -hw], [-hl, 0, hw], [-hl, H, hw], [-hl, yr, 0], [-hl, H, -hw]);
    }
  }

  const faces = [];
  for (const poly of polys) {
    const f = makeFace(id, faces.length, poly);
    if (f) faces.push(f);
  }
  return { faces, walls: walls.map(dedupe).filter((w) => w.length >= 3) };
}

// ---------- Triangulierung ----------

// Fläche: Dreiecke als Index-Tripel, alle mit Normale y>0
function triangulateFace(poly) {
  // Earcut (hinter ShapeUtils) verarbeitet beide Windungen; Indizes bleiben die des Polygons.
  const contour = poly.map((p) => new THREE.Vector2(p[0], p[2]));
  const idx = THREE.ShapeUtils.triangulateShape(contour, []);
  const tris = [];
  for (const tri of idx) {
    let [i, j, k] = tri;
    const a = poly[i], b = poly[j], c = poly[k];
    const ux = b[0] - a[0], uz = b[2] - a[2], vx = c[0] - a[0], vz = c[2] - a[2];
    if (uz * vx - ux * vz < 0) [j, k] = [k, j]; // Normale y>0 erzwingen
    tris.push([i, j, k]);
  }
  return tris;
}

function faceArrays(face) {
  const pos = [];
  const nor = [];
  for (const [i, j, k] of triangulateFace(face.poly)) {
    for (const q of [i, j, k]) {
      pos.push(...face.poly[q]);
      nor.push(...face.normal);
    }
  }
  return { pos: new Float32Array(pos), nor: new Float32Array(nor) };
}

function wallArray(walls) {
  const pos = [];
  for (const w of walls) {
    for (let i = 1; i < w.length - 1; i++) pos.push(...w[0], ...w[i], ...w[i + 1]);
  }
  return new Float32Array(pos);
}

function toGeometry(pos, nor) {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  if (nor) g.setAttribute('normal', new THREE.BufferAttribute(nor, 3));
  else g.computeVertexNormals();
  return g;
}

export function roofTriangles(roof) {
  const geo = roofGeometry(roof);
  const parts = geo.faces.map((f) => {
    const { pos, nor } = faceArrays(f);
    return toGeometry(pos, nor).getAttribute('position').array;
  });
  parts.push(toGeometry(wallArray(geo.walls)).getAttribute('position').array);
  const total = parts.reduce((s, p) => s + p.length, 0);
  const out = new Float32Array(total);
  let o = 0;
  for (const p of parts) {
    out.set(p, o);
    o += p.length;
  }
  return out;
}

// ---------- THREE-Objekt ----------

export function buildRoofObject(roof, { selected = false } = {}) {
  const group = new THREE.Group();
  group.userData = { kind: 'roof', id: roof && roof.id };
  const geo = roofGeometry(roof);
  const edgePos = [];
  const addEdges = (poly) => {
    for (let i = 0; i < poly.length; i++) {
      const a = poly[i], b = poly[(i + 1) % poly.length];
      edgePos.push(...a, ...b);
    }
  };

  for (const face of geo.faces) {
    const { pos, nor } = faceArrays(face);
    const g = toGeometry(pos, nor);
    const mat = new THREE.MeshStandardMaterial({
      color: face.pitch < 1 ? COLOR_FLAT : COLOR_SLOPED,
      roughness: 0.85,
      metalness: 0,
      side: THREE.DoubleSide,
      polygonOffset: true,
      polygonOffsetFactor: 1,
      polygonOffsetUnits: 1,
    });
    if (selected) {
      mat.emissive = new THREE.Color(COLOR_ACCENT);
      mat.emissiveIntensity = 0.35;
    }
    const mesh = new THREE.Mesh(g, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData = { kind: 'face', roofId: roof.id, faceIndex: face.index, face };
    group.add(mesh);
    addEdges(face.poly);
  }

  if (geo.walls.length) {
    const g = toGeometry(wallArray(geo.walls));
    const mat = new THREE.MeshStandardMaterial({
      color: COLOR_WALL,
      roughness: 0.95,
      metalness: 0,
      side: THREE.DoubleSide,
    });
    if (selected) {
      mat.emissive = new THREE.Color(COLOR_ACCENT);
      mat.emissiveIntensity = 0.15;
    }
    const mesh = new THREE.Mesh(g, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData = { kind: 'roofWall', roofId: roof.id };
    group.add(mesh);
    for (const w of geo.walls) addEdges(w);
  }

  if (edgePos.length) {
    const lg = new THREE.BufferGeometry();
    lg.setAttribute('position', new THREE.BufferAttribute(new Float32Array(edgePos), 3));
    const line = new THREE.LineSegments(
      lg,
      new THREE.LineBasicMaterial({ color: selected ? COLOR_ACCENT : 0x2a2622 }),
    );
    line.raycast = () => {};
    line.castShadow = false;
    line.receiveShadow = false;
    group.add(line);
  }
  return group;
}

// ---------- Hilfsfunktionen ----------

export function roofCentroid(roof) {
  if (roof && roof.type === 'free') {
    const pts = roof.points || [];
    if (!pts.length) return [num(roof.cx, 0), num(roof.cz, 0)];
    let a = 0, cx = 0, cz = 0;
    for (let i = 0; i < pts.length; i++) {
      const p = pts[i], q = pts[(i + 1) % pts.length];
      const cr = p[0] * q[1] - q[0] * p[1];
      a += cr;
      cx += (p[0] + q[0]) * cr;
      cz += (p[1] + q[1]) * cr;
    }
    if (Math.abs(a) < 1e-9) {
      const n = pts.length;
      return [pts.reduce((s, p) => s + p[0], 0) / n, pts.reduce((s, p) => s + p[1], 0) / n];
    }
    return [cx / (3 * a), cz / (3 * a)];
  }
  return [num(roof && roof.cx, 0), num(roof && roof.cz, 0)];
}

export function translateRoof(roof, dx, dz) {
  const r = { ...roof };
  if (typeof roof.cx === 'number') r.cx = roof.cx + dx;
  if (typeof roof.cz === 'number') r.cz = roof.cz + dz;
  if (Array.isArray(roof.points)) r.points = roof.points.map((p) => [p[0] + dx, p[1] + dz]);
  return r;
}
