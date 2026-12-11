// Kern der Schatten-Heatmap (rein, ohne Worker-/DOM-Abhängigkeiten).
// Boden: Texelzeile j ↔ z = cz0 + (j+0.5)*res (z wächst mit j), Spalte i ↔ x = cx0 + (i+0.5)*res.
import { sunVector, sunVectorDecl, dayOfYear, declination, clearSkyGHI, clearSkyDiffuseFraction, shadeColorRGB, monthColorRGB, declColorRGB, DEG } from './solar.js';

const norm = (v) => { const l = Math.hypot(v[0], v[1], v[2]) || 1; return [v[0] / l, v[1] / l, v[2] / l]; };
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];

function pointInPoly(poly2, x, y) {
  let inside = false;
  for (let i = 0, j = poly2.length - 1; i < poly2.length; j = i++) {
    const xi = poly2[i][0], yi = poly2[i][1], xj = poly2[j][0], yj = poly2[j][1];
    if ((yi > y) !== (yj > y) && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** In-Ebene-Rahmen: a horizontal, b = Hangaufwärts. */
export function faceFrame(normal) {
  const n = norm(normal);
  let a;
  if (Math.abs(n[1]) > 0.999) a = [1, 0, 0];
  else a = norm(cross([0, 1, 0], n));
  const b = norm(cross(n, a));
  return { n, a, b };
}

// Qualitätsstufen der Heatmap (1 = grob/schnell … 5 = fein/langsam); dazwischen stufenlos (fanQuality).
// Die App regelt q automatisch auf eine Ziel-Rechenzeit (siehe main.js, Heatmap-Regelung).
// decl: „ganzes Jahr + Uhrzeit“ – Anzahl Sonnenhöhen zwischen Winter- und Sommersonnenwende (0 = nur die 12 Monate, gestufte Farben).
// cells: Bodenzellen je Richtung (kumuliert / Einzelzeitpunkt), minRes: kleinste Zelle (m), dt: Zeitschritt ganzer Tag (h),
// days: Stichtage je Monat bei „ganzes Jahr + ganzer Tag“, dDecl: Deklinationen näher als dies teilen sich Sonnenstände (°),
// faceRes: Zelle auf Dächern (m), modRes: Zelle auf Modulen (m).
export const FAN_QUALITY = [
  null,
  { cells: [160, 220], minRes: 0.4, dt: 1, decl: 0, days: 1, dDecl: 1.5, faceRes: 0.25, modRes: 0.08 },
  { cells: [320, 420], minRes: 0.2, dt: 0.5, decl: 24, days: 2, dDecl: 0.8, faceRes: 0.14, modRes: 0.05 },
  { cells: [500, 640], minRes: 0.12, dt: 0.25, decl: 48, days: 2, dDecl: 0.5, faceRes: 0.08, modRes: 0.035 },
  { cells: [700, 900], minRes: 0.08, dt: 1 / 6, decl: 96, days: 3, dDecl: 0.35, faceRes: 0.06, modRes: 0.025 },
  { cells: [1000, 1200], minRes: 0.05, dt: 0.125, decl: 160, days: 4, dDecl: 0.25, faceRes: 0.04, modRes: 0.02 },
]
export const FAN_QUALITY_DEFAULT = 3;
export const FAN_QUALITY_MAX = 5;
/** Parameter zur Qualität q (stufenlos 1 … 5): zwischen zwei Stufen geometrisch interpoliert, Zählgrößen gerundet. */
export function fanQuality(q) {
  q = Math.max(1, Math.min(FAN_QUALITY_MAX, Number(q) || FAN_QUALITY_DEFAULT));
  const i = Math.min(FAN_QUALITY_MAX - 1, Math.floor(q)), f = q - i;
  const A = FAN_QUALITY[i], B = FAN_QUALITY[i + 1];
  if (f <= 0) return A;
  const geo = (a, b) => a * Math.pow(b / a, f);
  const lin = (a, b) => a + (b - a) * f;
  return {
    cells: [Math.round(geo(A.cells[0], B.cells[0])), Math.round(geo(A.cells[1], B.cells[1]))],
    minRes: geo(A.minRes, B.minRes), dt: geo(A.dt, B.dt), decl: Math.round(lin(A.decl, B.decl)),
    days: Math.round(lin(A.days, B.days)), dDecl: geo(A.dDecl, B.dDecl), faceRes: geo(A.faceRes, B.faceRes), modRes: geo(A.modRes, B.modRes),
  };
}
/** Stunden (wahre Ortszeit) für „ganzer Tag“ bei Zeitschritt dt. */
export function dayHours(dt) {
  const n = Math.round(24 / dt);
  return Array.from({ length: n }, (_, i) => (i + 0.5) * dt);
}

export function computeFan(payload) {
  const { occluders, faces, bounds, lat, hour, colors } = payload;
  const Q = fanQuality(payload.quality);
  const months = Array.isArray(payload.months) && payload.months.length ? payload.months : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const hours = Array.isArray(payload.hours) && payload.hours.length ? payload.hours : [hour];
  const cumulative = payload.cumulative === true;
  const objs = prepareObjects(occluders);
  const minSin = Math.sin(1 * DEG);

  // Eine Größe für alle Modi: Anteil der fehlenden direkten Sonne im gewählten Zeitraum (Monate × Stunden).
  // Mehrere Monate kumuliert: je Monat Q.days Stichtage; Tage mit fast gleicher Deklination (|Δδ| < Q.dDecl) teilen sich die Sonnenvektoren.
  // Einzelner Monat bzw. Einzelzeitpunkt: wie überall der 21. des Monats.
  const multiDay = cumulative && months.length > 1 && Q.days > 1;
  const samples = []; // { doy, wt }
  for (const m of months) {
    if (!multiDay) { samples.push({ doy: dayOfYear(m, 21), wt: 1 }); continue; }
    const dim = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31][m];
    for (let k = 0; k < Q.days; k++) samples.push({ doy: dayOfYear(m, Math.max(1, Math.round(((k + 0.5) * dim) / Q.days))), wt: 1 / Q.days });
  }
  const groups = []; // { doy, decl, mult }
  for (const smp of samples) {
    const dl = declination(smp.doy);
    const g = groups.find((x) => Math.abs(x.decl - dl) < Q.dDecl * DEG);
    if (g) g.mult += smp.wt;
    else groups.push({ doy: smp.doy, decl: dl, mult: smp.wt });
  }
  // Richtungen mit Grundgewicht = Direktnormalstrahlung bei klarem Himmel (W/m²) × Anzahl Monate
  const dirs = [];
  for (const g of groups) {
    for (const h of hours) {
      const s = sunVector(lat, g.doy, h);
      if (s[1] <= minSin) continue;
      const ghi = clearSkyGHI(s[1]);
      const dni = (ghi * (1 - clearSkyDiffuseFraction(s[1]))) / s[1];
      if (dni > 0) dirs.push({ s, w: dni * g.mult });
    }
  }
  const anySun = dirs.length > 0; // Monatsmodus: dirs enthält dieselben Sonnenstände

  // Gewichte je Flächennormale: Einfallscosinus × DNI. Sonne hinter der Fläche zählt nicht (kein Schatten, sondern gar keine Sonne).
  const weightsFor = (n) => {
    let total = 0;
    const w = dirs.map((d) => {
      const c = n[0] * d.s[0] + n[1] * d.s[1] + n[2] * d.s[2];
      const v = c > 0.02 ? c * d.w : 0;
      total += v;
      return v;
    });
    return { w, total, n };
  };
  const groundW = weightsFor([0, 1, 0]);

  // Monatsmodus (mehrere Monate, eine Uhrzeit): Farbe = Monat, aus dem der Schatten kommt.
  // Bei Überlagerung gewinnt der Monat mit der höchsten Sonne (Sommer oben), wie beim ursprünglichen Schattenfächer.
  const monthMode = !cumulative && months.length > 1 && hours.length === 1;
  const monthSuns = [];
  // Ab Stufe 2 stufenlos: Q.decl Deklinationen von der Winter- bis zur Sommersonnenwende, Farbe zur Deklination.
  const yearRound = months.length === 12 && Q.decl > 1;
  if (monthMode && yearRound) {
    const dMax = 23.45 * DEG;
    for (let k = 0; k < Q.decl; k++) {
      const d = -dMax + (2 * dMax * k) / (Q.decl - 1);
      const s = sunVectorDecl(lat, d, hours[0]);
      if (s[1] > minSin) monthSuns.push({ s, c: declColorRGB(d) });
    }
    monthSuns.sort((p, q) => q.s[1] - p.s[1]);
  } else if (monthMode) {
    for (const m of months) {
      const s = sunVector(lat, dayOfYear(m, 21), hours[0]);
      if (s[1] > minSin) monthSuns.push({ s, c: colors && colors[m] ? colors[m] : monthColorRGB(m) });
    }
    monthSuns.sort((p, q) => q.s[1] - p.s[1]);
  }

  // Färbt alle Zellen eines Rasters. R = Raster (siehe makeRaster), W = Gewichte zur Flächennormale, mask = Zellen, die gefärbt werden dürfen.
  const paint = (R, W, mask, rgba) => {
    const N = R.w * R.h;
    if (monthMode) {
      const mi = new Int16Array(N).fill(-1);
      monthSuns.forEach((ms, k) => {
        // Sonne hinter der Fläche ist kein Schatten
        if (W.n[0] * ms.s[0] + W.n[1] * ms.s[1] + W.n[2] * ms.s[2] <= 0.02) return;
        R.shadow(ms.s, (c) => { if (mi[c] < 0) mi[c] = k; });
      });
      for (let c = 0; c < N; c++) {
        if (mi[c] < 0 || !mask[c]) continue;
        const col = monthSuns[mi[c]].c;
        rgba[c * 4] = col[0]; rgba[c * 4 + 1] = col[1]; rgba[c * 4 + 2] = col[2]; rgba[c * 4 + 3] = 255;
      }
      return;
    }
    if (!(W.total > 0)) return;
    const acc = new Float64Array(N);
    for (let di = 0; di < dirs.length; di++) {
      const wt = W.w[di];
      if (wt <= 0) continue;
      R.shadow(dirs[di].s, (c) => { acc[c] += wt; });
    }
    // Farbe nach Anteil: unter 3 % frei, darüber Skala gelb → rot; bis 10 % sanft eingeblendet
    for (let c = 0; c < N; c++) {
      if (!mask[c]) continue;
      const share = Math.min(1, acc[c] / W.total);
      if (share < 0.03) continue;
      const col = shadeColorRGB(share);
      rgba[c * 4] = col[0]; rgba[c * 4 + 1] = col[1]; rgba[c * 4 + 2] = col[2];
      rgba[c * 4 + 3] = Math.round(255 * Math.min(1, 0.4 + 0.6 * (share - 0.03) / 0.07));
    }
  };
  const suns = anySun || monthSuns.length > 0;

  // Boden
  const half = bounds.extent / 2 + 35;
  const size = half * 2;
  const res = Math.max(Q.minRes, size / Q.cells[cumulative ? 0 : 1]);
  const gw = Math.ceil(size / res), gh = gw;
  const cx0 = bounds.cx - half, cz0 = bounds.cz - half;
  const grgba = new Uint8Array(gw * gh * 4);
  if (suns) {
    // Ebene y = 0,05; u = x, v = z
    const R = makeRaster(objs, { o: [cx0, 0.05, cz0], n: [0, 1, 0], a: [1, 0, 0], b: [0, 0, 1], u0: 0, v0: 0, res, w: gw, h: gh });
    const mask = new Uint8Array(gw * gh).fill(1);
    R.shadow([0, 1, 0], (c) => { mask[c] = 0; }); // unter Dach/Hindernis: transparent
    paint(R, groundW, mask, grgba);
  }
  const ground = { cx0, cz0, size: gw * res, res, w: gw, h: gh, rgba: grgba };

  // Dachflächen und Module
  const outFaces = [];
  for (const f of faces) {
    const { n, a, b } = faceFrame(f.normal);
    const faceW = weightsFor(n);
    const o = f.poly[0];
    const p2 = f.poly.map((p) => {
      const d = [p[0] - o[0], p[1] - o[1], p[2] - o[2]];
      return [dot(d, a), dot(d, b)];
    });
    let minA = Infinity, minB = Infinity, maxA = -Infinity, maxB = -Infinity;
    for (const q of p2) {
      if (q[0] < minA) minA = q[0]; if (q[0] > maxA) maxA = q[0];
      if (q[1] < minB) minB = q[1]; if (q[1] > maxB) maxB = q[1];
    }
    // Module (f.module) feiner als Dachflächen; höchstens 600 Zellen je Richtung
    const fres = Math.max(f.module ? Q.modRes : f.res > 0 ? f.res : Q.faceRes, (maxA - minA) / 600, (maxB - minB) / 600);
    const w = Math.max(1, Math.ceil((maxA - minA) / fres));
    const h = Math.max(1, Math.ceil((maxB - minB) / fres));
    const rgba = new Uint8Array(w * h * 4);
    if (suns) {
      const mask = new Uint8Array(w * h);
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) mask[j * w + i] = pointInPoly(p2, minA + (i + 0.5) * fres, minB + (j + 0.5) * fres) ? 1 : 0;
      // Ebene 5 cm über der Fläche (wie zuvor der Strahlursprung)
      const R = makeRaster(objs, { o: [o[0] + n[0] * 0.05, o[1] + n[1] * 0.05, o[2] + n[2] * 0.05], n, a, b, u0: minA, v0: minB, res: fres, w, h });
      paint(R, faceW, mask, rgba);
    }
    outFaces.push({ poly: f.poly, origin: [o[0], o[1], o[2]], a, b, n, w, h, res: fres, minA, minB, rgba });
  }
  return { ground, faces: outFaces };
}

// ---------------------------------------------------------------- Schattenprojektion
// Ein Punkt P der Ebene liegt im Schatten, wenn der Strahl P + t·s (t > 0) ein Dreieck trifft – genau dann,
// wenn P in der Projektion (entlang s) des Dreiecksteils oberhalb der Ebene liegt. Statt je Zelle Strahlen zu
// verfolgen, werden die Dreiecke je Sonnenrichtung auf das Zellraster projiziert und ausgefüllt.

/** Verschatter als Objekte mit Dreiecken und Hüllquader. */
function prepareObjects(occluders) {
  return occluders.map((tris) => {
    let x0 = Infinity, y0 = Infinity, z0 = Infinity, x1 = -Infinity, y1 = -Infinity, z1 = -Infinity;
    for (let k = 0; k < tris.length; k += 3) {
      const x = tris[k], y = tris[k + 1], z = tris[k + 2];
      if (x < x0) x0 = x; if (y < y0) y0 = y; if (z < z0) z0 = z;
      if (x > x1) x1 = x; if (y > y1) y1 = y; if (z > z1) z1 = z;
    }
    return { tris, corners: [[x0, y0, z0], [x1, y0, z0], [x0, y1, z0], [x1, y1, z0], [x0, y0, z1], [x1, y0, z1], [x0, y1, z1], [x1, y1, z1]] };
  }).filter((ob) => ob.tris.length >= 9);
}

/**
 * Raster auf einer Ebene: Ursprung o, Normale n, Achsen a/b; Zelle (i, j) hat ihren Mittelpunkt bei
 * u = u0 + (i + 0,5)·res, v = v0 + (j + 0,5)·res. shadow(s, fn) ruft fn(Zellindex) für jede Zelle, die in
 * Richtung s verdeckt ist – je Aufruf höchstens einmal pro Zelle.
 */
function makeRaster(objs, P) {
  const { o, n, a, b, u0, v0, res, w, h } = P;
  const stamp = new Int32Array(w * h);
  let cur = 0;
  const inv = 1 / res;
  const hs = new Float64Array(4), U = new Float64Array(4), V = new Float64Array(4);
  const px = new Float64Array(3), py = new Float64Array(3), pz = new Float64Array(3);
  const cx = new Float64Array(4), cy = new Float64Array(4), cz = new Float64Array(4);

  // Füllt das Dreieck (Rasterkoordinaten) – Zellmittelpunkt innen oder auf der Kante
  const fillTri = (ua, va, ub, vb, uc, vc, fn) => {
    let area = (ub - ua) * (vc - va) - (vb - va) * (uc - ua);
    if (area === 0) return;
    if (area < 0) { let t = ub; ub = uc; uc = t; t = vb; vb = vc; vc = t; area = -area; }
    const i0 = Math.max(0, Math.ceil(Math.min(ua, ub, uc) - 0.5)), i1 = Math.min(w - 1, Math.floor(Math.max(ua, ub, uc) - 0.5));
    const j0 = Math.max(0, Math.ceil(Math.min(va, vb, vc) - 0.5)), j1 = Math.min(h - 1, Math.floor(Math.max(va, vb, vc) - 0.5));
    if (i0 > i1 || j0 > j1) return;
    const e = -1e-9 * area;
    for (let j = j0; j <= j1; j++) {
      const y = j + 0.5;
      for (let i = i0; i <= i1; i++) {
        const x = i + 0.5;
        if ((ub - ua) * (y - va) - (vb - va) * (x - ua) < e) continue;
        if ((uc - ub) * (y - vb) - (vc - vb) * (x - ub) < e) continue;
        if ((ua - uc) * (y - vc) - (va - vc) * (x - uc) < e) continue;
        const c = j * w + i;
        if (stamp[c] !== cur) { stamp[c] = cur; fn(c); }
      }
    }
  };

  return {
    w, h,
    shadow(s, fn) {
      const sn = s[0] * n[0] + s[1] * n[1] + s[2] * n[2];
      if (sn <= 1e-6) return;
      cur++;
      // Punkt (x, y, z) mit Höhe hh über der Ebene → Rasterkoordinaten in U[k], V[k]
      const proj = (x, y, z, hh, k) => {
        const t = hh / sn;
        const qx = x - s[0] * t - o[0], qy = y - s[1] * t - o[1], qz = z - s[2] * t - o[2];
        U[k] = ((qx * a[0] + qy * a[1] + qz * a[2]) - u0) * inv;
        V[k] = ((qx * b[0] + qy * b[1] + qz * b[2]) - v0) * inv;
      };
      for (const ob of objs) {
        // Objekt ganz unter der Ebene oder Schatten außerhalb des Rasters: überspringen
        let any = false, mu = Infinity, Mu = -Infinity, mv = Infinity, Mv = -Infinity;
        for (const p of ob.corners) {
          const hh = (p[0] - o[0]) * n[0] + (p[1] - o[1]) * n[1] + (p[2] - o[2]) * n[2];
          if (hh > 0) any = true;
          proj(p[0], p[1], p[2], Math.max(0, hh), 0);
          if (U[0] < mu) mu = U[0]; if (U[0] > Mu) Mu = U[0]; if (V[0] < mv) mv = V[0]; if (V[0] > Mv) Mv = V[0];
        }
        if (!any || Mu < 0 || mu > w || Mv < 0 || mv > h) continue;
        const T = ob.tris;
        for (let k = 0; k < T.length; k += 9) {
          let above = 0;
          for (let q = 0; q < 3; q++) {
            px[q] = T[k + q * 3]; py[q] = T[k + q * 3 + 1]; pz[q] = T[k + q * 3 + 2];
            hs[q] = (px[q] - o[0]) * n[0] + (py[q] - o[1]) * n[1] + (pz[q] - o[2]) * n[2];
            if (hs[q] > 0) above++;
          }
          if (!above) continue;
          // Teil oberhalb der Ebene (Sutherland-Hodgman an einer Ebene, höchstens 4 Ecken)
          let m = 0;
          for (let q = 0; q < 3; q++) {
            const r = (q + 1) % 3, hq = hs[q], hr = hs[r];
            if (hq > 0) { cx[m] = px[q]; cy[m] = py[q]; cz[m] = pz[q]; m++; }
            if ((hq > 0) !== (hr > 0)) {
              const t = hq / (hq - hr);
              cx[m] = px[q] + (px[r] - px[q]) * t; cy[m] = py[q] + (py[r] - py[q]) * t; cz[m] = pz[q] + (pz[r] - pz[q]) * t; m++;
            }
          }
          if (m < 3) continue;
          for (let q = 0; q < m; q++) {
            const hh = (cx[q] - o[0]) * n[0] + (cy[q] - o[1]) * n[1] + (cz[q] - o[2]) * n[2];
            proj(cx[q], cy[q], cz[q], Math.max(0, hh), q);
          }
          fillTri(U[0], V[0], U[1], V[1], U[2], V[2], fn);
          if (m === 4) fillTri(U[0], V[0], U[2], V[2], U[3], V[3], fn);
        }
      }
    },
  };
}
