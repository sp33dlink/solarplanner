// PV-Module: Pose, Mesh, Abtastpunkte, Occluder-Dreiecke, Flächenfüllung.
// Koordinaten: x = Osten, y = oben, z = Süden. Reine Mathematik arbeitet mit Arrays [x,y,z].
import * as THREE from 'three';
import { DEG, dirFromAzimuth, azimuthOfNormal } from './solar.js';

const THICK = 0.04;
const ACCENT = 0x3fa9f5;

// ---------------------------------------------------------------- Vektor-Helfer
const add = (a, b) => [a[0] + b[0], a[1] + b[1], a[2] + b[2]];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const mul = (a, s) => [a[0] * s, a[1] * s, a[2] * s];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const len = (a) => Math.hypot(a[0], a[1], a[2]);
function norm(a) {
  const l = len(a) || 1;
  return [a[0] / l, a[1] / l, a[2] / l];
}

// ---------------------------------------------------------------- Pose (rein)

export function modulePose(m, moduleType, surface) {
  const up = [0, 1, 0];
  const portrait = m.orient !== 'landscape';
  const dv = portrait ? moduleType.length : moduleType.width;
  const du = portrait ? moduleType.width : moduleType.length;
  if (m.mount === 'wall') {
    // Wandmontage: surface.point = Modulmitte auf der Wandebene, Normale waagrecht nach außen
    const n = norm(surface.normal), v = up, u = norm(cross(n, v));
    const center = add(surface.point, mul(n, 0.06));
    const corners = [[-1, -1], [1, -1], [1, 1], [-1, 1]].map(([su, sv]) => add(add(center, mul(u, su * du / 2)), mul(v, sv * dv / 2)));
    return { center, normal: n, u, v, du, dv, tilt: 90, azimuth: azimuthOfNormal(n), corners };
  }
  const tilted = m.mount === 'tilted';
  const P = surface.point;
  const SN = norm(surface.normal || up);

  let n, v;
  if (tilted) {
    const t = (m.tilt || 0) * DEG;
    const dirH = dirFromAzimuth(m.azimuth == null ? 180 : m.azimuth);
    n = norm(add(mul(dirH, Math.sin(t)), mul(up, Math.cos(t))));
    v = norm(add(mul(dirH, -Math.cos(t)), mul(up, Math.sin(t))));
  } else {
    n = SN;
    // Hangaufwärts: Projektion von "oben" in die Fläche; bei (fast) ebener Fläche Norden
    let s = sub(up, mul(n, n[1]));
    if (len(s) < 1e-3) s = sub([0, 0, -1], mul(n, n[2]));
    v = norm(s);
  }
  const u = norm(cross(n, v));

  const hu = du / 2, hv = dv / 2;
  const signs = [[-1, -1], [1, -1], [1, 1], [-1, 1]];
  let corners = signs.map(([su, sv]) => add(add(P, mul(u, su * hu)), mul(v, sv * hv)));

  // Anheben: tiefste Ecke muss 'gap' über der Flächenebene liegen
  const ny = Math.abs(SN[1]) > 1e-3 ? SN[1] : 1e-3;
  let minClear = Infinity;
  for (const c of corners) {
    const hs = P[1] - (SN[0] * (c[0] - P[0]) + SN[2] * (c[2] - P[2])) / ny;
    minClear = Math.min(minClear, c[1] - hs);
  }
  const lift = (tilted ? 0.15 : 0.08) - minClear;
  corners = corners.map((c) => [c[0], c[1] + lift, c[2]]);
  const center = [P[0], P[1] + lift, P[2]];

  const tilt = Math.acos(Math.max(-1, Math.min(1, n[1]))) / DEG;
  const azimuth = tilt < 1 ? 180 : azimuthOfNormal(n);
  return { center, normal: n, u, v, du, dv, tilt, azimuth, corners };
}

// ---------------------------------------------------------------- Abtastpunkte & Dreiecke (rein)

export function moduleSamplePoints(pose, orient) {
  const portrait = orient !== 'landscape';
  // lange Achse: portrait → v, landscape → u
  const longAx = portrait ? pose.v : pose.u;
  const shortAx = portrait ? pose.u : pose.v;
  const longL = portrait ? pose.dv : pose.du;
  const shortL = portrait ? pose.du : pose.dv;
  const base = add(pose.center, mul(pose.normal, THICK / 2));
  const points = [], substr = [], half = []; // half: Hälfte entlang der langen Seite (Halbzellenmodul)
  for (let i = 0; i < 3; i++) {
    const so = ((i + 0.5) / 3 - 0.5) * shortL;
    for (let j = 0; j < 6; j++) {
      const lo = ((j + 0.5) / 6 - 0.5) * longL;
      points.push(add(add(base, mul(shortAx, so)), mul(longAx, lo)));
      substr.push(i);
      half.push(j < 3 ? 0 : 1);
    }
  }
  return { points, substr, half, nSub: 3 };
}

export function moduleTriangles(pose) {
  const off = mul(pose.normal, THICK / 2);
  const c = pose.corners.map((p) => add(p, off));
  const out = new Float32Array(18);
  [c[0], c[1], c[2], c[0], c[2], c[3]].forEach((p, i) => out.set(p, i * 3));
  return out;
}

// ---------------------------------------------------------------- Mesh

let boxGeo = null, edgeGeo = null, sideMat = null, outlineMat = null;
const textures = { portrait: null, landscape: null };

// String-Badges (Sprite je Modul mit String), Texturen je Buchstabe gecacht
export const STRING_COLORS = { A: '#4ea1ff', B: '#2ecc71', C: '#b07cff', D: '#ff7ab6', E: '#22d3ee', F: '#f59e0b', G: '#a3e635', H: '#f87171' };
// Badge mit fester Bildschirmgröße (sizeAttenuation: false): Anteil der Bildhöhe ≈ 1,2 × BADGE_SIZE
const BADGE_SIZE = 0.028, BADGE_LIFT = 0.15;
const badgeTex = new Map();
function getBadgeTexture(letter) {
  let t = badgeTex.get(letter);
  if (!t) {
    const cv = document.createElement('canvas');
    cv.width = cv.height = 128;
    const g = cv.getContext('2d');
    g.beginPath(); g.arc(64, 64, 58, 0, Math.PI * 2);
    g.fillStyle = STRING_COLORS[letter] || '#888'; g.fill();
    g.lineWidth = 6; g.strokeStyle = 'rgba(0,0,0,0.55)'; g.stroke();
    g.fillStyle = '#fff'; g.font = 'bold 78px sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.shadowColor = 'rgba(0,0,0,0.6)'; g.shadowBlur = 4;
    g.fillText(letter, 64, 70);
    t = new THREE.CanvasTexture(cv);
    t.colorSpace = THREE.SRGBColorSpace;
    badgeTex.set(letter, t);
  }
  return t;
}
function setBadge(mesh, pose, letter) {
  let sp = mesh.userData.badge;
  if (!letter) { if (sp) sp.visible = false; return; }
  if (!sp) {
    sp = new THREE.Sprite(new THREE.SpriteMaterial({ map: getBadgeTexture(letter), depthTest: false, depthWrite: false, transparent: true, sizeAttenuation: false }));
    sp.renderOrder = 998;
    sp.raycast = () => {};   // nie als Treffer für Auswahl/Hover
    sp.castShadow = false;
    sp.receiveShadow = false;
    mesh.add(sp);
    mesh.userData.badge = sp;
  }
  if (mesh.userData.badgeLetter !== letter) {
    sp.material.map = getBadgeTexture(letter);
    sp.material.needsUpdate = true;
    mesh.userData.badgeLetter = letter;
  }
  sp.visible = true;
  // Mesh ist (du, THICK, dv) skaliert: lokale Skalierung kompensieren, Position knapp über der Oberseite
  sp.scale.set(BADGE_SIZE / pose.du, BADGE_SIZE / THICK, 1);
  sp.position.set(0, 0.5 + BADGE_LIFT / THICK, 0);
}

function drawPanelTexture(W, H, nx, ny) {
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const g = cv.getContext('2d');
  g.fillStyle = '#c3c8d0'; // Rahmen
  g.fillRect(0, 0, W, H);
  const f = 9;
  g.fillStyle = '#6f7f9f'; // Fugen (heller)
  g.fillRect(f, f, W - 2 * f, H - 2 * f);
  const cw = (W - 2 * f) / nx, ch = (H - 2 * f) / ny;
  for (let i = 0; i < nx; i++) {
    for (let j = 0; j < ny; j++) {
      const x = f + i * cw + 1.5, y = f + j * ch + 1.5;
      g.fillStyle = '#1b2a4a';
      g.fillRect(x, y, cw - 3, ch - 3);
      g.fillStyle = 'rgba(120,140,185,0.35)'; // Busbars
      g.fillRect(x + (cw - 3) / 3, y, 0.8, ch - 3);
      g.fillRect(x + (2 * (cw - 3)) / 3, y, 0.8, ch - 3);
    }
  }
  const t = new THREE.CanvasTexture(cv);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return t;
}

function getTexture(orient) {
  const key = orient === 'landscape' ? 'landscape' : 'portrait';
  if (!textures[key]) {
    // lokale x-Achse = Modulbreite quer (portrait: 6 Zellen), lokale z = längs (portrait: 10 Zellen)
    textures[key] = key === 'portrait' ? drawPanelTexture(270, 410, 6, 10) : drawPanelTexture(410, 270, 10, 6);
  }
  return textures[key];
}

function ensureShared() {
  if (boxGeo) return;
  boxGeo = new THREE.BoxGeometry(1, 1, 1);
  edgeGeo = new THREE.EdgesGeometry(boxGeo);
  sideMat = new THREE.MeshStandardMaterial({ color: 0x8c929c, roughness: 0.5, metalness: 0.5 });
  outlineMat = new THREE.LineBasicMaterial({ color: ACCENT, depthTest: false, transparent: true });
}

export function createModuleMesh(m) {
  ensureShared();
  const top = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.35, metalness: 0.3 });
  // BoxGeometry-Materialindex: 0 +x, 1 -x, 2 +y (Oberseite), 3 -y, 4 +z, 5 -z
  const mesh = new THREE.Mesh(boxGeo, [sideMat, sideMat, top, sideMat, sideMat, sideMat]);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  mesh.userData = { kind: 'module', id: m.id };
  const outline = new THREE.LineSegments(edgeGeo, outlineMat);
  outline.renderOrder = 999;
  outline.visible = false;
  outline.raycast = () => {};
  outline.castShadow = false;
  outline.receiveShadow = false;
  mesh.add(outline);
  mesh.userData.outline = outline;
  mesh.userData.topMat = top;
  return mesh;
}

const _m4 = new THREE.Matrix4();
const _v3a = new THREE.Vector3(), _v3b = new THREE.Vector3(), _v3c = new THREE.Vector3();

export function updateModuleMesh(mesh, pose, orient, { selected = false, heatRGB = null, string = null } = {}) {
  const top = mesh.userData.topMat;
  const key = orient === 'landscape' ? 'landscape' : 'portrait';
  if (mesh.userData.texKey !== key) {
    top.map = getTexture(key);
    top.needsUpdate = true;
    mesh.userData.texKey = key;
  }
  if (heatRGB) {
    // Farbe multipliziert die dunkle Textur → zusätzlich leicht emissiv, damit der Farbton sichtbar bleibt
    top.color.setRGB(heatRGB[0] / 255, heatRGB[1] / 255, heatRGB[2] / 255, THREE.SRGBColorSpace);
    top.emissive.copy(top.color).multiplyScalar(0.3);
  } else {
    top.color.set(0xffffff);
    top.emissive.set(0x000000);
  }
  _m4.makeBasis(_v3a.fromArray(pose.u), _v3b.fromArray(pose.normal), _v3c.fromArray(pose.v));
  mesh.quaternion.setFromRotationMatrix(_m4);
  mesh.position.fromArray(pose.center);
  mesh.scale.set(pose.du, THICK, pose.dv);
  mesh.updateMatrixWorld(true);
  mesh.userData.outline.visible = !!selected;
  setBadge(mesh, pose, string && STRING_COLORS[string] ? string : null);
}

// ---------------------------------------------------------------- Flächen füllen (rein)

function pointSegDist(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 > 0 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
}

function pointInPoly(px, py, poly) {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

function segCross(p1, p2, p3, p4) {
  const o = (a, b, c) => (b[0] - a[0]) * (c[1] - a[1]) - (b[1] - a[1]) * (c[0] - a[0]);
  const d1 = o(p3, p4, p1), d2 = o(p3, p4, p2), d3 = o(p1, p2, p3), d4 = o(p1, p2, p4);
  return d1 * d2 < 0 && d3 * d4 < 0;
}

/** Rechteck [a0,a1]×[b0,b1] in 2D gültig innerhalb poly mit Randabstand margin? */
export function rectFits(poly, a0, a1, b0, b1, margin) {
  const EPS = 1e-6;
  const cs = [[a0, b0], [a1, b0], [a1, b1], [a0, b1]];
  const n = poly.length;
  for (const c of cs) {
    let dmin = Infinity;
    for (let i = 0; i < n; i++) {
      const p = poly[i], q = poly[(i + 1) % n];
      dmin = Math.min(dmin, pointSegDist(c[0], c[1], p[0], p[1], q[0], q[1]));
    }
    if (dmin < margin - EPS) return false;
    if (dmin > EPS && !pointInPoly(c[0], c[1], poly)) return false;
  }
  for (let i = 0; i < n; i++) {
    const p = poly[i], q = poly[(i + 1) % n];
    for (let k = 0; k < 4; k++) if (segCross(cs[k], cs[(k + 1) % 4], p, q)) return false;
    // Polygonecke nahe am Rechteck (Konkavitäten, spitze Ecken)
    const dx = Math.max(a0 - p[0], 0, p[0] - a1), dy = Math.max(b0 - p[1], 0, p[1] - b1);
    if (Math.hypot(dx, dy) < margin - EPS) return false;
  }
  return true;
}

/** Reihenweise Füllung im 2D-Polygon. Rückgabe: Rechteck-Mittelpunkte [[ca, cb]]. */
export function fillPolygon2D(poly, da, db, pitchA, pitchB, margin) {
  const STEP = 0.05, EPS = 1e-9;
  let amin = Infinity, amax = -Infinity, bmin = Infinity, bmax = -Infinity;
  for (const p of poly) {
    amin = Math.min(amin, p[0]); amax = Math.max(amax, p[0]);
    bmin = Math.min(bmin, p[1]); bmax = Math.max(bmax, p[1]);
  }
  const out = [];
  for (let k = 0; ; k++) {
    const b0 = bmin + margin + k * pitchB, b1 = b0 + db;
    if (b1 > bmax - margin + EPS) break;
    // gierig von links
    const placed = [];
    let a = amin + margin;
    while (a + da <= amax - margin + EPS) {
      if (rectFits(poly, a, a + da, b0, b1, margin)) {
        placed.push(a);
        a += pitchA;
      } else a += STEP;
    }
    if (!placed.length) continue;
    // Reihe im freien Bereich zentrieren
    const fitsShift = (s) => placed.every((x) => rectFits(poly, x + s, x + s + da, b0, b1, margin));
    let right = 0, left = 0;
    for (let i = 1; i < 400 && fitsShift((right + 1) * STEP); i++) right++;
    for (let i = 1; i < 400 && fitsShift(-(left + 1) * STEP); i++) left++;
    const shift = ((right - left) / 2) * STEP;
    for (const x of placed) out.push([x + shift + da / 2, (b0 + b1) / 2]);
  }
  return out;
}

export function fillFace(face, moduleType, defaults) {
  const orient = defaults.orient || 'portrait';
  const portrait = orient !== 'landscape';
  const dv = portrait ? moduleType.length : moduleType.width;
  const du = portrait ? moduleType.width : moduleType.length;
  const gap = defaults.gap ?? 0.02, margin = defaults.margin ?? 0.3, rowGap = defaults.rowGap ?? 0.6;
  const up = [0, 1, 0];
  const poly3 = face.poly;
  const o = poly3[0];

  let a, b, mount, tilt, azimuth, db, pitchB;
  const flush = face.pitch >= 5;
  if (flush) {
    const n = norm(face.normal);
    a = norm([n[2], 0, -n[0]]);
    b = norm(sub(up, mul(n, n[1])));
    mount = 'flush'; tilt = face.pitch; azimuth = face.azimuth;
    db = dv; pitchB = dv + gap;
  } else {
    tilt = defaults.tiltFlat ?? 15; azimuth = defaults.azimuthFlat ?? 180;
    const dirH = dirFromAzimuth(azimuth);
    a = dirFromAzimuth(azimuth + 90);
    b = mul(dirH, -1);
    mount = 'tilted';
    db = dv * Math.cos(tilt * DEG);
    pitchB = db + rowGap;
  }
  const poly2 = poly3.map((p) => {
    const d = sub(p, o);
    return [dot(d, a), dot(d, b)];
  });
  const rects = fillPolygon2D(poly2, du, db, du + gap, pitchB, margin);
  return rects.map(([ca, cb]) => ({
    x: o[0] + ca * a[0] + cb * b[0],
    z: o[2] + ca * a[2] + cb * b[2],
    mount, tilt, azimuth, orient, string: null,
  }));
}
