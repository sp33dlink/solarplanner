// Hindernisse: Freiform-Prisma und Baum -> THREE-Objekte + Dreiecke (Weltkoordinaten).
import * as THREE from 'three';

const COLOR_PRISM = 0x7b7f87;
const COLOR_CROWN = 0x3f7d3a;
const COLOR_TRUNK = 0x6b4a2b;
const COLOR_ACCENT = 0x3fa9f5;

const num = (v, d) => (typeof v === 'number' && isFinite(v) ? v : d);

function prismGeometry(obs) {
  const pts = (obs.points || []).filter((p) => p && isFinite(p[0]) && isFinite(p[1]));
  if (pts.length < 3) return null;
  const base = num(obs.base, 0);
  const top = base + Math.max(0.01, num(obs.height, 1));
  const pos = [];
  // Deckel
  const idx = THREE.ShapeUtils.triangulateShape(pts.map((p) => new THREE.Vector2(p[0], p[1])), []);
  for (const [i, j, k] of idx) {
    const a = pts[i], b = pts[j], c = pts[k];
    let tri = [i, j, k];
    if ((b[1] - a[1]) * (c[0] - a[0]) - (b[0] - a[0]) * (c[1] - a[1]) < 0) tri = [i, k, j];
    for (const q of tri) pos.push(pts[q][0], top, pts[q][1]);
  }
  // Seitenwände
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i], b = pts[(i + 1) % pts.length];
    pos.push(a[0], base, a[1], b[0], base, b[1], b[0], top, b[1]);
    pos.push(a[0], base, a[1], b[0], top, b[1], a[0], top, a[1]);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(pos), 3));
  g.computeVertexNormals();
  return g;
}

// → [{ geom (nicht indiziert, Weltkoordinaten), color, name }]
function obstacleParts(obs) {
  if (!obs) return [];
  if (obs.type === 'tree') {
    const x = num(obs.x, 0), z = num(obs.z, 0), base = num(obs.base, 0);
    const R = Math.max(0.1, num(obs.crownRadius, 2.5));
    const height = Math.max(0.2, num(obs.height, 8));
    const trunkH = Math.max(0.1, height - 2 * R * 0.9);
    const trunk = new THREE.CylinderGeometry(0.2, 0.2, trunkH, 8, 1).toNonIndexed();
    trunk.translate(x, base + trunkH / 2, z);
    let crown = new THREE.IcosahedronGeometry(R, 1).toNonIndexed();
    crown.computeBoundingBox();
    // Krone oben exakt bündig mit base+height
    crown.translate(x, base + height - crown.boundingBox.max.y, z);
    return [
      { geom: trunk, color: COLOR_TRUNK, name: 'trunk' },
      { geom: crown, color: COLOR_CROWN, name: 'crown' },
    ];
  }
  const g = prismGeometry(obs);
  return g ? [{ geom: g, color: COLOR_PRISM, name: 'prism' }] : [];
}

export function buildObstacleObject(obs, { selected = false } = {}) {
  const group = new THREE.Group();
  group.userData = { kind: 'obstacle', id: obs && obs.id };
  for (const part of obstacleParts(obs)) {
    const mat = new THREE.MeshStandardMaterial({
      color: part.color,
      roughness: 0.9,
      metalness: 0,
      side: THREE.DoubleSide,
      flatShading: part.name === 'crown',
    });
    if (selected) {
      mat.emissive = new THREE.Color(COLOR_ACCENT);
      mat.emissiveIntensity = 0.35;
    }
    const mesh = new THREE.Mesh(part.geom, mat);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    mesh.userData = { kind: 'obstacle', id: obs.id };
    group.add(mesh);
  }
  return group;
}

export function obstacleTriangles(obs) {
  const arrs = obstacleParts(obs).map((p) => p.geom.getAttribute('position').array);
  const out = new Float32Array(arrs.reduce((s, a) => s + a.length, 0));
  let o = 0;
  for (const a of arrs) {
    out.set(a, o);
    o += a.length;
  }
  return out;
}

export function translateObstacle(obs, dx, dz) {
  const r = { ...obs };
  if (Array.isArray(obs.points)) r.points = obs.points.map((p) => [p[0] + dx, p[1] + dz]);
  if (typeof obs.x === 'number') r.x = obs.x + dx;
  if (typeof obs.z === 'number') r.z = obs.z + dz;
  return r;
}
