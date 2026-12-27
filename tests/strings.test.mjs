// Node-Test Stringmodell: node tests/strings.test.mjs
import assert from 'node:assert';
import { runYield, runInstant, runInstantMonths, groupMpp, moduleStep, OPTIMIZER_EFF } from '../js/instant-core.js';
import { clearSkyGHI, clearSkyDiffuseFraction, sunVector, dayOfYear, ambientTemp, tempFactor, TEMP_DE, DEG } from '../js/solar.js';

const near = (a, b, tol = 1e-9) => Math.abs(a - b) <= tol * Math.max(1, Math.abs(a), Math.abs(b));
// Gruppenleistung aus g/w: I*·Σ_{g≥I*} w
function mpp(g, w) {
  const I = groupMpp(g, w, g.length, new Int32Array(g.length));
  let S = 0;
  g.forEach((x, k) => { if (x >= I) S += w[k]; });
  return { I, P: I * S };
}

// (a) Gruppen-MPP auf synthetischen Werten
{
  // 3 besonnte + 6 verschattete Module, je 3 Substrings à Gewicht 1
  const g = [], w = [];
  for (let m = 0; m < 9; m++) for (let k = 0; k < 3; k++) { g.push(m < 3 ? 1000 : 100); w.push(1); }
  const r = mpp(g, w);
  assert.strictEqual(r.I, 1000, 'MPP bei hohem Strom');
  assert(near(r.P, 1000 * 9), 'String ≈ besonnter Strom × besonnte Substrings');
  // abgestuft: Module mit 1000, 500, 100 (alle 3 Substrings gleich)
  const g2 = [], w2 = [];
  for (const v of [1000, 500, 100]) for (let k = 0; k < 3; k++) { g2.push(v); w2.push(1); }
  const r2 = mpp(g2, w2);
  const einzeln = 3 * (1000 + 500 + 100);
  assert(r2.P < einzeln, 'String < Einzeln bei Abstufung');
  assert(near(r2.P, 1000 * 3), 'Maximum bei I=1000 (3000) vs 500·6=3000 vs 100·9=900');
  // gleichmäßig: kein Verlust
  assert(near(mpp([800, 800, 800], [1, 1, 1]).P, 2400));
  // alles dunkel
  assert.strictEqual(mpp([0, 0], [1, 1]).P, 0);
  // Reihenfolgeunabhängig
  const a = mpp([100, 1000, 500, 1000], [1, 2, 3, 1]), b = mpp([1000, 1000, 500, 100], [2, 1, 3, 1]);
  assert(near(a.P, b.P), 'Reihenfolgeunabhängig');
  console.log('OK   (a) Gruppen-MPP', r.P, r2.P, einzeln);
}

// (b) Ende-zu-Ende: Modulreihe mit Mast als Verschatter
function box(x0, y0, z0, x1, y1, z1) {
  const v = (x, y, z) => [x, y, z];
  const c = [v(x0,y0,z0), v(x1,y0,z0), v(x1,y1,z0), v(x0,y1,z0), v(x0,y0,z1), v(x1,y0,z1), v(x1,y1,z1), v(x0,y1,z1)];
  const q = [[0,1,2,3],[5,4,7,6],[4,0,3,7],[1,5,6,2],[3,2,6,7],[4,5,1,0]];
  const out = [];
  for (const [a, b, c2, d] of q) out.push(...c[a], ...c[b], ...c[c2], ...c[a], ...c[c2], ...c[d]);
  return new Float32Array(out);
}
const tilt = 35 * DEG, N = 6;
const normal = [0, Math.cos(tilt), Math.sin(tilt)];
function row(string) {
  const mods = [];
  for (let m = 0; m < N; m++) {
    const pts = [], sub = [];
    for (let i = 0; i < 6; i++) for (let j = 0; j < 4; j++) {
      const u = (i + 0.5) / 6, v = (j + 0.5) / 4 * 1.7;
      pts.push([m * 1.05 + u, 2 - v * Math.sin(tilt), v * Math.cos(tilt)]);
      sub.push(Math.floor(i / 2)); // 3 Substrings längs der Breite
    }
    mods.push({ id: 'm' + m, occ: -1, wp: 400, normal, points: pts, substr: Int32Array.from(sub), nSub: 3, string: string });
  }
  return mods;
}
const modBoxes = () => [];
const far = { tris: box(200, 0, 200, 201, 1, 201) };
const pole = { tris: box(2.3, 0, 3.0, 2.5, 5, 3.2) }; // Mast südlich der Reihe: wirft Schatten auf Modul 2/3
const params = { lat: 51, annualGHI: 1100, lossPct: 14, tempCoeff: -0.35, albedo: 0.2, model: 'bypass' };
const sum = (a) => a.reduce((x, y) => x + y, 0);
const ann = (res) => sum(res.map((r) => sum(r.monthly)));

// (b1) unverschattet: identisch
{
  const occ = [...modBoxes(), far];
  const e = runYield({ params, occluders: occ, modules: row(null) });
  const s = runYield({ params, occluders: occ, modules: row('A') });
  // Einzeln läuft über Optimierer: fester Verlust 1 %
  assert(near(ann(e.results), ann(s.results) * OPTIMIZER_EFF, 1e-9), 'unverschattet: Einzeln = String × 0,99');
  assert(near(sum(e.results.map((r) => sum(r.monthly0))), ann(e.results), 1e-6), 'unverschattet: w = w0');
  console.log('OK   (b1) unverschattet: String', ann(s.results).toFixed(1), '· Einzeln', ann(e.results).toFixed(1), 'kWh (−1 % Optimierer)');
}
// (b2) verschattet
{
  const occ = [...modBoxes(), pole];
  const e = runYield({ params, occluders: occ, modules: row(null) });
  const s = runYield({ params, occluders: occ, modules: row('A') });
  const aE = ann(e.results), aS = ann(s.results), a0 = sum(e.results.map((r) => sum(r.monthly0)));
  assert(aE < a0 * 0.999, 'Verschattung wirkt');
  assert(aS < aE / OPTIMIZER_EFF, 'String < Einzeln ohne Optimiererverlust (Teilverschattung)');
  for (const k of [0, 1]) for (let i = 0; i < N; i++) { /* Ergebnisformat */
    assert.strictEqual(s.results[i].monthly.length, 12); assert.strictEqual(s.results[i].monthly0.length, 12);
  }
  assert(near(sum(e.results.map((r) => sum(r.monthly0))), sum(s.results.map((r) => sum(r.monthly0))) * OPTIMIZER_EFF, 1e-9), 'w0: nur Optimiererverlust');
  // Momentanwert: Summe der Modulanteile = Stringleistung (unabhängig aus subMin nachgerechnet)
  let found = false;
  for (const mo of [0, 2, 11]) for (let h = 8; h <= 17 && !found; h += 0.5) {
    const ri = runInstant(e.cache, mo, h), rs = runInstant(s.cache, mo, h);
    assert(rs.totalW <= ri.totalW / OPTIMIZER_EFF + 1e-9);
    if (rs.totalW < ri.totalW * 0.97) {
      found = true;
      const c = s.cache, st = sunVector(51, dayOfYear(mo, 21), h);
      const G = clearSkyGHI(st[1]), D = clearSkyDiffuseFraction(st[1]) * G, out = [0, 0];
      const g = [], wt = [], out2 = [0, 0];
      const pr = 1 - params.lossPct / 100, ta = ambientTemp(mo, c.temp[mo], h, true);
      assert(near(sum(rs.modules.map((m) => m.w)), rs.totalW), 'Anteile summieren sich');
      assert(rs.modules.some((m, i) => m.w < ri.modules[i].w / OPTIMIZER_EFF - 1e-6), 'Anteile einzelner Module kleiner');
      c.modules.forEach((M) => {
        moduleStep(c.ctx, M, st, G, D, 'bypass', out2);
        const tf = tempFactor(out2[0], ta, M.ross, -0.0035);
        for (let k = 0; k < 3; k++) { g.push(M.subMin[k]); wt.push(tf * M.wp / 3 * pr); }
      });
      const P = mpp(g, wt).P / 1000;
      assert(near(P, rs.totalW, 1e-9), `Stringleistung ${P.toFixed(1)} ≈ Summe Anteile ${rs.totalW.toFixed(1)}`);
      console.log(`OK   (b2) Mo ${mo} h ${h}: einzeln ${ri.totalW.toFixed(0)} W, String ${rs.totalW.toFixed(0)} W (Nachrechnung ${P.toFixed(0)} W)`);
    }
  }
  assert(found, 'Zeitpunkt mit Teilverschattung gefunden');
  console.log(`OK   (b2) Jahr: einzeln ${aE.toFixed(1)}, String ${aS.toFixed(1)}, unverschattet ${a0.toFixed(1)} kWh`);
}
// (c) Form von runInstant / runInstantMonths
{
  const occ = [...modBoxes(), pole];
  const s = runYield({ params, occluders: occ, modules: row('A') });
  const r = runInstant(s.cache, 5, 12);
  assert.strictEqual(r.sky, 'clear'); assert.strictEqual(r.modules.length, N);
  for (const k of ['id', 'w', 'w0', 'dayWh', 'day0Wh']) assert(k in r.modules[0], k);
  assert(['totalW', 'total0W', 'dayWh', 'day0Wh'].every((k) => Number.isFinite(r[k])));
  assert(near(r.dayWh, sum(r.modules.map((m) => m.dayWh))));
  assert.strictEqual(runInstant(s.cache, 5, 2).totalW, 0);
  const mm = runInstantMonths(s.cache, 12);
  assert.strictEqual(mm.monthsW.length, 12); assert.strictEqual(mm.months0W.length, 12);
  assert(near(mm.monthsW[5], r.totalW));
  assert.deepStrictEqual(runInstant(null, 0, 12).modules, []);
  // Modell linear: String ändert nichts
  const lp = { ...params, model: 'linear' };
  const a = runYield({ params: lp, occluders: occ, modules: row(null) }), b = runYield({ params: lp, occluders: occ, modules: row('A') });
  assert(near(ann(a.results), ann(b.results) * OPTIMIZER_EFF), 'linear: nur Optimiererverlust');
  console.log('OK   (c) runInstant/runInstantMonths Form, linear ohne Stringeinfluss');
}
// Halbzellen: halb verschattetes Modul (quer zur langen Seite) liefert allein etwa die Hälfte, Vollzellen fast nichts
{
  const half = [], substr = [], points = [];
  for (let i = 0; i < 3; i++) for (let j = 0; j < 6; j++) { points.push([(j - 2.5) * 0.28, 3, (i - 1) * 0.37]); substr.push(i); half.push(j < 3 ? 0 : 1); }
  const wall = new Float32Array([0.05, 0, 1, 9, 0, 1, 9, 30, 1, 0.05, 0, 1, 9, 30, 1, 0.05, 30, 1]); // südlich, verdeckt x > 0
  const run = (model, half) => {
    const { cache } = runYield({ params: { ...params, model }, occluders: [{ tris: wall }], modules: [{ id: 'h', occ: -1, wp: 400, normal: [0, 1, 0], points, substr, half, nSub: 3, string: null }] });
    const m = runInstant(cache, 2, 12).modules[0];
    return m.w / m.w0;
  };
  const h = run('bypass', half), f = run('fullcell', half);
  assert.ok(h > 0.45 && h < 0.7, 'Halbzellen ' + h);
  assert.ok(f < 0.25, 'Vollzellen ' + f);
  assert.ok(near(run('bypass', undefined), f), 'ohne Hälften = Vollzelle');
}
// Leistung „allein“ (wa): schwächer bestrahltes Modul begrenzt den String, wa zeigt die Leistung ohne String
{
  const tilt = (a) => [0, Math.cos(a), Math.sin(a)];
  const mk = (id, a, string) => ({ id, occ: -1, wp: 400, normal: tilt(a), points: [[0, 3, 0]], substr: [0], nSub: 1, string });
  const run = (str) => runInstant(runYield({ params, occluders: [], modules: [mk('steil', 1.3, str), mk('f1', 0.26, 'B'), mk('f2', 0.26, 'B'), mk('f3', 0.26, 'B')] }).cache, 11, 12).modules[0];
  const inB = run('B'), own = run('D');
  assert.ok(inB.w < 0.85 * inB.w0, 'String begrenzt');
  assert.ok(near(inB.wa, own.w) && near(own.w, own.wa), 'wa = Leistung im eigenen String');
}
console.log('Alle Tests bestanden');
