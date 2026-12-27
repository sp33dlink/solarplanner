// Hauswände als Montageflächen für PV-Module. Reine Mathematik (ohne THREE), testbar in Node.
// Wandkoordinaten: s = Meter entlang der Wand (von außen gesehen nach rechts), y = Höhe über dem Boden.
import { dirFromAzimuth, azimuthOfNormal } from './solar.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

function insidePoly(x, z, pts) {
  let inside = false;
  for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
    const [xi, zi] = pts[i], [xj, zj] = pts[j];
    if (zi > z !== zj > z && x < ((xj - xi) * (z - zi)) / (zj - zi) + xi) inside = !inside;
  }
  return inside;
}

/** Wände eines Dachs: [{ roofId, o:[x,z], r:[x,z], n:[x,z], azimuth, len, poly:[[s,y]] }] (n zeigt nach außen) */
export function wallsOf(roof, geo) {
  const out = [];
  for (const w of geo.walls) {
    const [a, b] = w; // die ersten zwei Punkte liegen am Boden
    const len = Math.hypot(b[0] - a[0], b[2] - a[2]);
    if (len < 0.05) continue;
    let r = [(b[0] - a[0]) / len, (b[2] - a[2]) / len];
    let n = [-r[1], r[0]]; // r = (n.z, −n.x)
    const mx = (a[0] + b[0]) / 2, mz = (a[2] + b[2]) / 2;
    const inward = roof.type === 'free'
      ? insidePoly(mx + n[0] * 0.01, mz + n[1] * 0.01, roof.points || [])
      : n[0] * (mx - roof.cx) + n[1] * (mz - roof.cz) < 0;
    let o = [a[0], a[2]];
    if (inward) { n = [-n[0], -n[1]]; r = [-r[0], -r[1]]; o = [b[0], b[2]]; }
    const poly = w.map((p) => [(p[0] - o[0]) * r[0] + (p[2] - o[1]) * r[1], p[1]]);
    out.push({ roofId: roof.id, o, r, n, azimuth: azimuthOfNormal([n[0], 0, n[1]]), len, poly });
  }
  return out;
}

/** Punkt (x, z) → Wandkoordinate s und Abstand vor der Wandebene */
export function toWall(w, x, z) {
  const dx = x - w.o[0], dz = z - w.o[1];
  return { s: dx * w.r[0] + dz * w.r[1], d: dx * w.n[0] + dz * w.n[1] };
}
export const fromWall = (w, s) => [w.o[0] + w.r[0] * s, w.o[1] + w.r[1] * s];

/** Wandhöhe an der Stelle s (Giebel: schräg) */
export function wallTop(w, s) {
  let top = 0;
  for (let i = 0; i < w.poly.length; i++) {
    const p = w.poly[i], q = w.poly[(i + 1) % w.poly.length];
    const lo = Math.min(p[0], q[0]) - 1e-6, hi = Math.max(p[0], q[0]) + 1e-6;
    if (s < lo || s > hi) continue;
    const dx = q[0] - p[0];
    top = Math.max(top, Math.abs(dx) < 1e-6 ? 0 : p[1] + ((q[1] - p[1]) * (s - p[0])) / dx);
  }
  return top;
}

/** Wand, zu der ein Wandmodul gehört: gleiche Ausrichtung, bei parallelen Wänden die nächstgelegene */
export function findWall(walls, x, z, azimuth) {
  const d = dirFromAzimuth(azimuth);
  let best = null, bs = Infinity;
  for (const w of walls) {
    const p = toWall(w, x, z);
    const out = Math.max(0, -p.s, p.s - w.len);
    const score = (1 - (w.n[0] * d[0] + w.n[1] * d[2])) * 100 + Math.abs(p.d) + out;
    if (score < bs) { bs = score; best = w; }
  }
  return best;
}

/** Wand am nächsten zu (x, z), bevorzugt mit Blickrichtung `azimuth` */
export function nearestWall(walls, x, z, azimuth) {
  const d = dirFromAzimuth(azimuth);
  let best = null, bs = Infinity;
  for (const w of walls) {
    const p = toWall(w, x, z);
    const score = Math.hypot(p.d, Math.max(0, -p.s, p.s - w.len)) + (1 - (w.n[0] * d[0] + w.n[1] * d[2])) * 0.5;
    if (score < bs) { bs = score; best = w; }
  }
  return best;
}

/**
 * Gruppe von Modulen starr auf die Wand legen. s, y = Mittelpunkt des Bezugsmoduls, items = [{ ds, dy, du, dv }].
 * Die ganze Gruppe wird so verschoben, dass sie innerhalb der Wand bleibt → [{ s, y }]
 */
export function placeOnWall(w, s, y, items) {
  let smin = -Infinity, smax = Infinity;
  for (const i of items) { smin = Math.max(smin, i.du / 2 - i.ds); smax = Math.min(smax, w.len - i.du / 2 - i.ds); }
  s = smin <= smax ? clamp(s, smin, smax) : (smin + smax) / 2;
  let ymin = -Infinity, ymax = Infinity;
  for (const i of items) {
    const c = s + i.ds;
    const cap = Math.min(wallTop(w, clamp(c - i.du / 2, 0, w.len)), wallTop(w, clamp(c + i.du / 2, 0, w.len)));
    ymin = Math.max(ymin, i.dv / 2 - i.dy);
    ymax = Math.min(ymax, cap - i.dv / 2 - i.dy);
  }
  y = Math.max(ymin, Math.min(y, ymax)); // passt es nicht, steht die Gruppe unten auf
  return items.map((i) => ({ s: s + i.ds, y: y + i.dy }));
}

/**
 * Anordnung von Modulen, die bisher auf Dach/Boden liegen, für die Wand: Reihen (nach Abstand zur Wand) werden
 * übereinandergesetzt, innerhalb einer Reihe ohne Überlappung. mods = [{ x, z, du, dv }], Bezug = mods[anchor].
 */
export function layoutForWall(w, mods, anchor, gap = 0.02) {
  const it = mods.map((m, i) => ({ i, ...toWall(w, m.x, m.z), du: m.du, dv: m.dv, ds: 0, dy: 0 }));
  const byD = [...it].sort((a, b) => b.d - a.d); // vorderste Reihe nach unten
  const rows = [];
  for (const m of byD) {
    const row = rows[rows.length - 1];
    if (row && row[row.length - 1].d - m.d < 0.5) row.push(m); else rows.push([m]);
  }
  let y = 0;
  for (const row of rows) {
    const h = Math.max(...row.map((m) => m.dv));
    row.sort((a, b) => a.s - b.s);
    let right = -Infinity;
    for (const m of row) {
      m.ds = Math.max(m.s, right + m.du / 2);
      right = m.ds + m.du / 2 + gap;
      m.dy = y + m.dv / 2;
    }
    y += h + gap;
  }
  const A = it[anchor], s0 = A.ds, y0 = A.dy;
  return it.map((m) => ({ ds: m.ds - s0, dy: m.dy - y0, du: m.du, dv: m.dv }));
}
