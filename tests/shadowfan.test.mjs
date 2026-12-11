// Test Schattenfächer (node tests/shadowfan.test.mjs)
import { computeFan } from '../js/shadowfan-core.js';
import { shadeColorRGB } from '../js/solar.js';
import assert from 'node:assert';

// Quader als Dreiecke (x0..x1, y0..y1, z0..z1), 12 Dreiecke, Float32Array
function box(x0, y0, z0, x1, y1, z1) {
  const v = (x, y, z) => [x, y, z];
  const c = [v(x0,y0,z0), v(x1,y0,z0), v(x1,y1,z0), v(x0,y1,z0), v(x0,y0,z1), v(x1,y0,z1), v(x1,y1,z1), v(x0,y1,z1)];
  const q = [[0,1,2,3],[5,4,7,6],[4,0,3,7],[1,5,6,2],[3,2,6,7],[4,5,1,0]];
  const out = [];
  for (const [a, b, c2, d] of q) out.push(...c[a], ...c[b], ...c[c2], ...c[a], ...c[c2], ...c[d]);
  return new Float32Array(out);
}
const colors = Array.from({ length: 12 }, (_, m) => [m * 20, 100, 255 - m * 20]);
const bounds = { cx: 0, cz: 0, extent: 20 };
const base = { faces: [], bounds, lat: 51, hour: 12.5, colors };
const count = (r) => { let n = 0; for (let i = 0; i < r.ground.rgba.length; i += 4) if (r.ground.rgba[i + 3]) n++; return n; };
const T = (label, fn) => { const t = performance.now(); const r = fn(); console.log(label.padEnd(34), ((performance.now() - t) / 1000).toFixed(2), 's'); return r; };

// Pfahl 0,5 x 0,5 x 8 m
const pole = [box(-0.25, 0, -0.25, 0.25, 8, 0.25)];
const all = [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
const day = Array.from({ length: 24 }, (_, i) => i + 0.5);

// (a) Einzelmonat/-stunde: Schatten ist komplett (100 %) → dunkelrot, volle Deckkraft
const full = shadeColorRGB(1);
const single = computeFan({ ...base, occluders: pole, months: [11], hours: null, cumulative: false, quality: 1 });
const n1 = count(single);
assert(n1 > 0, 'Schatten vorhanden');
for (let i = 0; i < single.ground.rgba.length; i += 4) {
  if (!single.ground.rgba[i + 3]) continue;
  assert.deepStrictEqual([...single.ground.rgba.subarray(i, i + 4)], [...full, 255]);
}

// (a2) Ganzes Jahr, eine Uhrzeit: Farben kommen aus dem Monat (colors[m]), volle Deckkraft, Dezember-Schatten am längsten
const yearHour = computeFan({ ...base, occluders: pole, months: all, hours: null, cumulative: false, quality: 1 });
const seen = new Set();
for (let i = 0; i < yearHour.ground.rgba.length; i += 4) {
  if (!yearHour.ground.rgba[i + 3]) continue;
  assert.strictEqual(yearHour.ground.rgba[i + 3], 255);
  const k = colors.findIndex((c) => c[0] === yearHour.ground.rgba[i] && c[1] === yearHour.ground.rgba[i + 1] && c[2] === yearHour.ground.rgba[i + 2]);
  assert(k >= 0, 'Farbe ist eine Monatsfarbe');
  seen.add(k);
}
assert(seen.has(5) && seen.has(11), 'Juni und Dezember sichtbar');
assert(count(yearHour) > n1, 'alle Monate verschatten mehr als Dezember allein');
// ohne months/hours (alter Aufruf) = ganzes Jahr zur Uhrzeit
assert.strictEqual(count(computeFan({ ...base, occluders: pole, quality: 1 })), count(yearHour));
// ab Stufe 2 stufenlos: viele verschiedene Farben statt 7 Monatsstufen, Sommerfarbe nahe am Pfahl
const smooth = computeFan({ ...base, occluders: pole, months: all, hours: null, cumulative: false, quality: 3 });
const cols = new Set();
for (let i = 0; i < smooth.ground.rgba.length; i += 4) if (smooth.ground.rgba[i + 3]) cols.add(smooth.ground.rgba.subarray(i, i + 3).join(','));
assert(cols.size > 20, `stufenlos: ${cols.size} Farben`);
console.log('Jahr+Uhrzeit Stufe 3:', cols.size, 'Farben');

// (b) Juni, ganzer Tag, Schuppen 4 x 3 x 4 m: Anteile zwischen wenig und viel, mehr Zellen als zur Mittagsstunde
const shed = [box(-2, 0, -1.5, 2, 4, 1.5)];
const shedHour = computeFan({ ...base, occluders: shed, months: [5], hours: null, cumulative: false });
const junDay = computeFan({ ...base, occluders: shed, months: [5], hours: day, cumulative: true });
assert(count(junDay) > count(shedHour), 'ganzer Tag > eine Stunde');
// Direkt an der Nordwand (z = -2) fehlt fast die ganze Sonne, weiter weg weniger → Rotanteil sinkt nach außen
const g = junDay.ground;
const at = (x, z) => { const i = Math.floor((x - g.cx0) / g.res), j = Math.floor((z - g.cz0) / g.res); return [...g.rgba.subarray((j * g.w + i) * 4, (j * g.w + i) * 4 + 4)]; };
const near = at(0, -1.8), far = at(0, -6);
console.log('Nordseite nah', near, '· weiter', far);
assert(near[3] > 0 && near[1] < (far[3] ? far[1] : 255), 'nah stärker verschattet (weniger Grün) als weiter weg');

// (c) Ganzes Jahr, ganzer Tag: tiefe Sonne färbt nicht alles – Rasterecken (> 40 m) bleiben frei
const cum = computeFan({ ...base, occluders: shed, months: all, hours: day, cumulative: true });
const c2 = cum.ground, corner = (i, j) => c2.rgba[(j * c2.w + i) * 4 + 3];
assert(!corner(0, 0) && !corner(c2.w - 1, 0) && !corner(0, c2.h - 1) && !corner(c2.w - 1, c2.h - 1), 'Ecken frei');
console.log('Zellen: Juni 12:30', count(shedHour), '· Juni Tag', count(junDay), '· Jahr+Tag', count(cum));

// Laufzeiten, Demo-Szene
const house = [box(-6, 0, -4.5, 6, 6, 4.5), box(14, 0, 2, 14.4, 8, 2.4), box(12.5, 7, 0.5, 16, 12, 4)];
const mods = [];
for (let r = 0; r < 3; r++) for (let c = 0; c < 8; c++) {
  const x = -5 + c * 1.2, z = -3 + r * 2;
  mods.push({ normal: [0, 1, 0], poly: [[x, 6.1, z], [x, 6.1, z + 1.7], [x + 1.1, 6.1, z + 1.7], [x + 1.1, 6.1, z]], res: 0.08 });
}
const roof = { normal: [0, 1, 0], poly: [[-6, 6, -4.5], [-6, 6, 4.5], [6, 6, 4.5], [6, 6, -4.5]] };
const scene = { ...base, occluders: house, faces: [roof, ...mods] };
T('Einzelmonat/Einzelstunde', () => computeFan({ ...scene, months: [5], hours: null, cumulative: false }));
T('alle Monate/eine Stunde', () => computeFan({ ...scene, months: all, hours: null, cumulative: false }));
T('ein Monat/ganzer Tag', () => computeFan({ ...scene, months: [5], hours: day, cumulative: true }));
const t0 = performance.now();
T('alle Monate/ganzer Tag', () => computeFan({ ...scene, months: all, hours: day, cumulative: true }));
console.log('OK');
