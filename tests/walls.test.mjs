// Node-Test Wandmontage: node tests/walls.test.mjs
import assert from 'node:assert';
import { wallsOf, wallTop, toWall, fromWall, findWall, nearestWall, placeOnWall, layoutForWall } from '../js/walls.js';

const near = (a, b, t = 1e-6) => assert.ok(Math.abs(a - b) <= t, `${a} ≈ ${b}`);
// Haus 10 × 8 m, Traufe 3 m, First 6 m entlang x; Giebel an x = ±5
const roof = { id: 'r', type: 'gable', cx: 0, cz: 0 };
const geo = { walls: [
  [[-5, 0, 4], [5, 0, 4], [5, 3, 4], [-5, 3, 4]],
  [[5, 0, -4], [-5, 0, -4], [-5, 3, -4], [5, 3, -4]],
  [[5, 0, 4], [5, 0, -4], [5, 3, -4], [5, 6, 0], [5, 3, 4]],
  [[-5, 0, -4], [-5, 0, 4], [-5, 3, 4], [-5, 6, 0], [-5, 3, -4]],
] };
const W = wallsOf(roof, geo);
assert.deepEqual(W.map((w) => Math.round(w.azimuth) % 360), [180, 0, 90, 270], 'Normalen zeigen nach außen');
near(W[0].r[0], 1); // Südwand: rechts = Osten
near(wallTop(W[2], 4), 6); near(wallTop(W[2], 2), 4.5); near(wallTop(W[0], 5), 3);
assert.equal(findWall(W, 4.9, 3.9, 90), W[2]);
assert.equal(nearestWall(W, 0, 5, 180), W[0]);
const [x, z] = fromWall(W[2], 1); near(toWall(W[2], x, z).s, 1); near(toWall(W[2], x, z).d, 0);

const one = [{ ds: 0, dy: 0, du: 1.7, dv: 1.1 }];
near(placeOnWall(W[0], 5, 2, one)[0].y, 2);
near(placeOnWall(W[0], 5, 9, one)[0].y, 3 - 0.55);       // Traufe begrenzt
near(placeOnWall(W[0], -3, -1, one)[0].s, 0.85);         // Wandende
near(placeOnWall(W[0], 5, -1, one)[0].y, 0.55);          // Boden
near(placeOnWall(W[2], 4, 9, one)[0].y, 6 - 0.75 * 0.85 - 0.55); // Giebelschräge

// Zwei Reihen à zwei Module auf dem Boden → zwei Reihen an der Wand, ohne Überlappung
const mods = [{ x: 0, z: 5, du: 1.7, dv: 1.1 }, { x: 1.5, z: 5.05, du: 1.7, dv: 1.1 }, { x: 0, z: 6.5, du: 1.7, dv: 1.1 }, { x: 1.72, z: 6.5, du: 1.7, dv: 1.1 }];
const L = layoutForWall(W[0], mods, 0);
near(L[1].ds, 1.72); near(L[1].dy, 0); near(L[2].dy, -1.12); near(L[3].ds, 1.72);
const P = placeOnWall(W[0], 9, 0, L);
near(P[1].s, 10 - 0.85); near(P[0].s, 10 - 0.85 - 1.72); near(P[2].y, 0.55); near(P[0].y, 1.67); // Gruppe bleibt starr
console.log('OK');
