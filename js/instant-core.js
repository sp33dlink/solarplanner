// Gemeinsame Modulrechnung für Ertrag (Worker) und Liveleistung – ohne Worker-Abhängigkeiten, in Node testbar.
import { buildSunSteps, sunVector, dayOfYear, climateProfile, clearSkyGHI, clearSkyDiffuseFraction, ambientTemp, tempFactor, TEMP_DE, ROSS } from './solar.js';
import { prepareOccluders, occluded } from './raytrace.js';

export { prepareOccluders, buildSunSteps };

// Gleichmäßig verteilte Himmelsrichtungen (Fibonacci-Halbkugel) für Diffusstrahlung
function skyDirections(n) {
  const dirs = [];
  const golden = Math.PI * (3 - Math.sqrt(5));
  for (let i = 0; i < n; i++) {
    const y = (i + 0.5) / n;
    const r = Math.sqrt(1 - y * y);
    const phi = i * golden;
    dirs.push([Math.cos(phi) * r, y, Math.sin(phi) * r]);
  }
  return dirs;
}
const SKY = skyDirections(120);
const SKY_Y_SUM = SKY.reduce((a, d) => a + d[1], 0);

export function iam(cosi) {
  // ASHRAE-Einfallswinkelkorrektur
  if (cosi <= 0.05) return 0;
  return Math.max(0, 1 - 0.05 * (1 / cosi - 1));
}

/** Modulzustand: Nutzdaten + Himmelsfaktoren + Reflexionsfaktor + Arbeitspuffer. */
export function prepareModule(ctx, m, params) {
  const [nx, ny, nz] = m.normal;
  const P = m.points.length;
  const origins = m.points.map((p) => [p[0] + nx * 0.03, p[1] + ny * 0.03, p[2] + nz * 0.03]);
  let sky0 = 0;
  const skyP = new Float64Array(P);
  for (const d of SKY) {
    const c = nx * d[0] + ny * d[1] + nz * d[2];
    if (c <= 0) continue;
    sky0 += c;
    for (let i = 0; i < P; i++) {
      const o = origins[i];
      if (!occluded(ctx, o[0], o[1], o[2], d[0], d[1], d[2], m.occ)) skyP[i] += c;
    }
  }
  sky0 /= SKY_Y_SUM;
  for (let i = 0; i < P; i++) skyP[i] /= SKY_Y_SUM;
  return {
    id: m.id, normal: m.normal, points: m.points, substr: m.substr, half: m.half || null, nSub: m.nSub, wp: m.wp, occ: m.occ,
    origins, skyP, sky0, refl: params.albedo * (1 - ny) / 2,
    ross: Number.isFinite(m.ross) ? m.ross : ROSS.flush,
    subMin: new Float64Array(m.nSub), halfMin: new Float64Array(2 * m.nSub), poaP: new Float64Array(P),
  };
}

/**
 * Ein Zeitschritt für ein Modul: schreibt mittlere POA (verschattet, Mittel aller Messpunkte) nach out[0],
 * unverschattet nach out[1] (W/m²). Außer bei Modell 'linear' steht zusätzlich der Strom je Substring in
 * M.subMin (als Einstrahlung): 'fullcell' = schwächste Zelle; 'bypass' = Halbzellenmodul (Standard): jeder Substring besteht
 * aus zwei parallelen Hälften, jede begrenzt durch ihre schwächste Zelle, die Ströme addieren sich (Mittel der Minima).
 * s = Sonnenvektor, G = Globalstrahlung, D = Diffusanteil davon.
 */
export function moduleStep(ctx, M, s, G, D, model, out) {
  const [nx, ny, nz] = M.normal;
  const P = M.points.length, nSub = M.nSub, poaP = M.poaP, subMin = M.subMin;
  const dni = (G - D) / Math.max(s[1], 0.03);
  const cosi = nx * s[0] + ny * s[1] + nz * s[2];
  const beam = cosi > 0 ? dni * cosi * iam(cosi) : 0;
  const gr = G * M.refl;
  out[1] = beam + D * M.sky0 + gr;
  let sum = 0;
  for (let i = 0; i < P; i++) {
    const o = M.origins[i];
    const lit = beam > 0 && !occluded(ctx, o[0], o[1], o[2], s[0], s[1], s[2], M.occ);
    const v = (lit ? beam : 0) + D * M.skyP[i] + gr;
    poaP[i] = v;
    sum += v;
  }
  out[0] = sum / P;
  if (model === 'linear') return;
  if (M.half && model !== 'fullcell') {
    const hm = M.halfMin.fill(Infinity);
    for (let i = 0; i < P; i++) {
      const k = 2 * M.substr[i] + M.half[i];
      if (poaP[i] < hm[k]) hm[k] = poaP[i];
    }
    for (let k = 0; k < nSub; k++) subMin[k] = (hm[2 * k] + hm[2 * k + 1]) / 2;
  } else {
    subMin.fill(Infinity);
    for (let i = 0; i < P; i++) {
      const k = M.substr[i];
      if (poaP[i] < subMin[k]) subMin[k] = poaP[i];
    }
    for (let k = 0; k < nSub; k++) if (subMin[k] === Infinity) subMin[k] = 0;
  }
}

/**
 * Globaler MPP einer Gruppe aus n Substrings mit Einstrahlung g[k] und Gewicht w[k]:
 * P(I) = I · Σ_{g_k ≥ I} w_k, Kandidaten I ∈ {g_k}. Liefert I* (0 wenn nichts beiträgt).
 * idx ist ein Int32Array(≥ n) als Arbeitspuffer. Leistung der Gruppe = I* · Σ_{g_k ≥ I*} w_k.
 */
export function groupMpp(g, w, n, idx) {
  for (let i = 0; i < n; i++) {
    // Einfügesortierung nach g absteigend (n klein, oft vorsortiert)
    let j = i;
    const gi = g[i];
    while (j > 0 && g[idx[j - 1]] < gi) { idx[j] = idx[j - 1]; j--; }
    idx[j] = i;
  }
  let S = 0, best = 0, bestI = 0;
  for (let j = 0; j < n; j++) {
    const k = idx[j];
    S += w[k];
    const p = g[k] * S;
    if (p > best) { best = p; bestI = g[k]; }
  }
  return bestI;
}

/** Gruppen aus modules[].string: Modul ohne String = eigene Gruppe, gleicher String = gemeinsame Gruppe. Liefert Arrays von Modulindizes. */
// Module ohne String („Einzeln“) laufen über einen Moduloptimierer bzw. Mikro-WR: fester Wandlungsverlust 1 %
export const OPTIMIZER_EFF = 0.99;

export function buildGroups(modules) {
  const groups = [], byName = new Map();
  modules.forEach((m, i) => {
    if (!m.string) { groups.push([i]); return; }
    let g = byName.get(m.string);
    if (!g) { g = []; byName.set(m.string, g); groups.push(g); }
    g.push(i);
  });
  return groups;
}

/** Arbeitspuffer für stepAll (einmal je Modul-/Gruppenlayout anlegen, kein Allocate je Zeitschritt). */
export function makeScratch(mods, groups) {
  let maxSub = 1;
  const gs = groups.map((mi) => {
    let n = 0;
    for (const i of mi) n += mods[i].nSub;
    if (n > maxSub) maxSub = n;
    return { mi, n };
  });
  return {
    out: [0, 0], w: new Float64Array(mods.length), w0: new Float64Array(mods.length),
    wa: new Float64Array(mods.length), // Leistung, wenn das Modul allein am eigenen MPP liefe (nur Schatten, kein Stringverlust)
    poa: new Float64Array(mods.length), tf: new Float64Array(mods.length),
    g: new Float64Array(maxSub), wt: new Float64Array(maxSub), idx: new Int32Array(maxSub), gs,
  };
}

/**
 * Ein Zeitschritt für alle Module samt MPP-Auflösung je Gruppe. Ergebnis in sc.w / sc.w0 (W je Modul, inkl. Systemverluste pr).
 * heat skaliert die für die Zelltemperatur angesetzte Einstrahlung (Ertrag: 1/kt, Klarhimmel: 1).
 */
export function stepAll(ctx, mods, sc, s, G, D, ta, heat, gamma, pr, model) {
  const n = mods.length, out = sc.out;
  const bypass = model !== 'linear';
  for (let i = 0; i < n; i++) {
    const M = mods[i];
    moduleStep(ctx, M, s, G, D, model, out);
    const tf = tempFactor(out[0] * heat, ta, M.ross, gamma);
    sc.tf[i] = tf; sc.poa[i] = out[0];
    const eff = M.opt ? OPTIMIZER_EFF : 1;
    sc.w[i] = out[0] / 1000 * M.wp * pr * tf * eff;
    sc.w0[i] = out[1] / 1000 * M.wp * pr * tempFactor(out[1] * heat, ta, M.ross, gamma) * eff;
  }
  if (!bypass) { sc.wa.set(sc.w); return; }
  for (let i = 0; i < n; i++) {
    const M = mods[i], sub = M.subMin, nSub = M.nSub;
    let p = 0;
    for (let k = 0; k < nSub; k++) {
      let c = 0;
      for (let q = 0; q < nSub; q++) if (sub[q] >= sub[k]) c++;
      p = Math.max(p, sub[k] * c);
    }
    sc.wa[i] = p / 1000 * sc.tf[i] * M.wp / nSub * pr * (M.opt ? OPTIMIZER_EFF : 1);
  }
  const { g, wt, idx } = sc;
  for (const grp of sc.gs) {
    const mi = grp.mi;
    let c = 0;
    for (const i of mi) {
      const M = mods[i], nSub = M.nSub, wk = sc.tf[i] * M.wp / nSub;
      for (let k = 0; k < nSub; k++) { g[c] = M.subMin[k]; wt[c] = wk; c++; }
    }
    const I = groupMpp(g, wt, c, idx);
    c = 0;
    for (const i of mi) {
      const M = mods[i], nSub = M.nSub;
      let S = 0;
      for (let k = 0; k < nSub; k++) { if (g[c] >= I) S += wt[c]; c++; }
      sc.w[i] = I / 1000 * S * pr * (M.opt ? OPTIMIZER_EFF : 1);
    }
  }
}

/** Temperaturkoeffizient γ in 1/K aus params.tempCoeff (%/K, z. B. −0.35); 0 = Temperatur aus. */
function gammaOf(params) {
  const c = Number(params.tempCoeff);
  return Number.isFinite(c) ? c / 100 : -0.0035;
}

/** Vollständiger Ertragsjob. Liefert { results, cache }. onProgress(frac) optional. */
export function runYield(data, onProgress) {
  const { params, occluders, modules } = data;
  const ctx = prepareOccluders(occluders);
  // Monatsprofil aus params.ghi/diffuse (je 12 Zahlen), sonst Fallback auf annualGHI
  const ok = (a) => Array.isArray(a) && a.length === 12;
  const profile = ok(params.ghi) && ok(params.diffuse)
    ? { ghi: params.ghi, diffuse: params.diffuse, temp: ok(params.temp) ? params.temp : TEMP_DE }
    : climateProfile({ annualGHI: params.annualGHI });
  const months = buildSunSteps(params.lat, profile, 0.5);
  const prepared = modules.map((m) => Object.assign(prepareModule(ctx, m, params), { opt: !m.string }));
  const groups = buildGroups(modules);
  const scratch = makeScratch(prepared, groups);
  const n = prepared.length;
  const pr = 1 - params.lossPct / 100;
  const gamma = gammaOf(params);
  const results = prepared.map((M) => ({ id: M.id, monthly: [], monthly0: [], monthlyA: [] }));
  months.forEach((mon, mi) => {
    const E = new Float64Array(n), E0 = new Float64Array(n), EA = new Float64Array(n);
    const tMean = Number.isFinite(mon.temp) ? mon.temp : TEMP_DE[mi];
    // Der mittlere Tag mischt sonnige und trübe Tage. Die Energie stammt aber überwiegend aus sonnigen
    // Stunden, in denen die Module deutlich wärmer werden. Deshalb wird die Erwärmung mit der Einstrahlung
    // eines klaren Tages gerechnet (POA / kt), begrenzt auf Faktor 2,5.
    const heat = 1 / Math.min(1, Math.max(0.4, Number.isFinite(mon.kt) ? mon.kt : 1));
    for (const st of mon.steps) {
      const ta = ambientTemp(mi, tMean, st.h);
      stepAll(ctx, prepared, scratch, st.s, st.ghi, st.ghi * mon.diffuse, ta, heat, gamma, pr, params.model);
      for (let i = 0; i < n; i++) { E[i] += scratch.w[i]; E0[i] += scratch.w0[i]; EA[i] += scratch.wa[i]; }
    }
    // W-Summe der Schritte → kWh pro Monat
    const f = mon.dt * mon.days / 1000;
    for (let i = 0; i < n; i++) { results[i].monthly.push(E[i] * f); results[i].monthly0.push(E0[i] * f); results[i].monthlyA.push(EA[i] * f); }
    if (onProgress) onProgress((mi + 1) / 12);
  });
  const cache = { ctx, modules: prepared, groups, scratch, params, temp: profile.temp || TEMP_DE, clearDay: {} };
  return { results, cache };
}

function scratchOf(cache) {
  if (!cache.groups) cache.groups = cache.modules.map((_, i) => [i]);
  if (!cache.scratch) cache.scratch = makeScratch(cache.modules, cache.groups);
  return cache.scratch;
}

/** Klarhimmel-Tagesenergie (Wh je Modul, verschattet/unverschattet, inkl. Verluste) am 21. des Monats, 0,25-h-Schritte. */
function clearDayEnergy(cache, month) {
  const { ctx, modules, params } = cache;
  const sc = scratchOf(cache);
  const pr = 1 - params.lossPct / 100;
  const gamma = gammaOf(params);
  const tMean = (cache.temp || TEMP_DE)[month];
  const doy = dayOfYear(month, 21);
  const dt = 0.25;
  const n = modules.length;
  const acc = new Float64Array(n), acc0 = new Float64Array(n);
  for (let h = dt / 2; h < 24; h += dt) {
    const s = sunVector(params.lat, doy, h);
    const G = clearSkyGHI(s[1]);
    if (G <= 0) continue;
    const D = clearSkyDiffuseFraction(s[1]) * G;
    const ta = ambientTemp(month, tMean, h, true);
    stepAll(ctx, modules, sc, s, G, D, ta, 1, gamma, pr, params.model);
    for (let i = 0; i < n; i++) { acc[i] += sc.w[i]; acc0[i] += sc.w0[i]; }
  }
  const mods = [];
  let dayWh = 0, day0Wh = 0;
  for (let i = 0; i < n; i++) {
    mods.push({ dayWh: acc[i] * dt, day0Wh: acc0[i] * dt });
    dayWh += acc[i] * dt; day0Wh += acc0[i] * dt;
  }
  return { mods, dayWh, day0Wh };
}

/** Momentanleistung bei klarem Himmel zu Monat (0–11, Tag 21) und Uhrzeit, plus Sonnentag-Energie. */
export function runInstant(cache, month, hour) {
  if (!cache) return { modules: [], totalW: 0, total0W: 0, dayWh: 0, day0Wh: 0, sky: 'clear' };
  const { ctx, modules, params } = cache;
  if (!cache.clearDay) cache.clearDay = {};
  const day = cache.clearDay[month] || (cache.clearDay[month] = clearDayEnergy(cache, month));
  const sc = scratchOf(cache);
  const s = sunVector(params.lat, dayOfYear(month, 21), hour);
  const res = [];
  let totalW = 0, total0W = 0;
  const G = clearSkyGHI(s[1]);
  const sunUp = G > 0;
  if (sunUp) {
    const D = clearSkyDiffuseFraction(s[1]) * G;
    const ta = ambientTemp(month, (cache.temp || TEMP_DE)[month], hour, true);
    stepAll(ctx, modules, sc, s, G, D, ta, 1, gammaOf(params), 1 - params.lossPct / 100, params.model);
  }
  modules.forEach((M, i) => {
    const w = sunUp ? sc.w[i] : 0, w0 = sunUp ? sc.w0[i] : 0, wa = sunUp ? sc.wa[i] : 0;
    res.push({ id: M.id, w, w0, wa, dayWh: day.mods[i].dayWh, day0Wh: day.mods[i].day0Wh });
    totalW += w; total0W += w0;
  });
  return { modules: res, totalW, total0W, dayWh: day.dayWh, day0Wh: day.day0Wh, sky: 'clear' };
}

/** Leistung bei klarem Himmel zur Uhrzeit hour für alle 12 Monate (Summe aller Module, W). */
export function runInstantMonths(cache, hour) {
  const monthsW = new Array(12).fill(0), months0W = new Array(12).fill(0);
  if (!cache) return { monthsW, months0W };
  const { ctx, modules, params } = cache;
  const sc = scratchOf(cache);
  const pr = 1 - params.lossPct / 100;
  const gamma = gammaOf(params);
  const n = modules.length;
  for (let m = 0; m < 12; m++) {
    const s = sunVector(params.lat, dayOfYear(m, 21), hour);
    const G = clearSkyGHI(s[1]);
    if (G <= 0) continue;
    const D = clearSkyDiffuseFraction(s[1]) * G;
    const ta = ambientTemp(m, (cache.temp || TEMP_DE)[m], hour, true);
    stepAll(ctx, modules, sc, s, G, D, ta, 1, gamma, pr, params.model);
    for (let i = 0; i < n; i++) { monthsW[m] += sc.w[i]; months0W[m] += sc.w0[i]; }
  }
  return { monthsW, months0W };
}
