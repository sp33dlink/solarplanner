// Kern der Schatten-Heatmap (rein, ohne Worker-/DOM-Abhängigkeiten).
// Boden: Texelzeile j ↔ z = cz0 + (j+0.5)*res (z wächst mit j), Spalte i ↔ x = cx0 + (i+0.5)*res.
import { prepareOccluders, occluded } from './raytrace.js';
import { sunVector, dayOfYear, declination, clearSkyGHI, clearSkyDiffuseFraction, shadeColorRGB, monthColorRGB, DEG } from './solar.js';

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

export function computeFan(payload) {
  const { occluders, faces, bounds, lat, hour, colors } = payload;
  const months = Array.isArray(payload.months) && payload.months.length ? payload.months : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
  const hours = Array.isArray(payload.hours) && payload.hours.length ? payload.hours : [hour];
  const cumulative = payload.cumulative === true;
  const ctx = prepareOccluders(occluders.map((t) => ({ tris: t })));
  const minSin = Math.sin(1 * DEG);

  // Eine Größe für alle Modi: Anteil der fehlenden direkten Sonne im gewählten Zeitraum (Monate × Stunden).
  // Monate mit fast gleicher Deklination (|Δδ| < 1,5°) teilen sich die Sonnenvektoren; ihr Gewicht zählt mehrfach.
  const decl = (m) => declination(dayOfYear(m, 21));
  const groups = []; // { m, mult }
  for (const m of months) {
    const g = groups.find((x) => Math.abs(decl(x.m) - decl(m)) < 1.5 * DEG);
    if (g) g.mult++;
    else groups.push({ m, mult: 1 });
  }
  // Richtungen mit Grundgewicht = Direktnormalstrahlung bei klarem Himmel (W/m²) × Anzahl Monate
  const dirs = [];
  for (const g of groups) {
    for (const h of hours) {
      const s = sunVector(lat, dayOfYear(g.m, 21), h);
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
  if (monthMode) {
    for (const m of months) {
      const s = sunVector(lat, dayOfYear(m, 21), hours[0]);
      if (s[1] > minSin) monthSuns.push({ s, c: colors && colors[m] ? colors[m] : monthColorRGB(m) });
    }
    monthSuns.sort((p, q) => q.s[1] - p.s[1]);
  }

  // Farbe nach Anteil: unter 3 % frei, darüber Skala gelb → rot; bis 10 % sanft eingeblendet
  const shadeColor = (ox, oy, oz, rgba, idx, W) => {
    if (monthMode) {
      for (const ms of monthSuns) {
        // Sonne hinter der Fläche ist kein Schatten
        if (W.n[0] * ms.s[0] + W.n[1] * ms.s[1] + W.n[2] * ms.s[2] <= 0.02) continue;
        if (occluded(ctx, ox, oy, oz, ms.s[0], ms.s[1], ms.s[2], -1)) {
          rgba[idx] = ms.c[0]; rgba[idx + 1] = ms.c[1]; rgba[idx + 2] = ms.c[2]; rgba[idx + 3] = 255;
          return;
        }
      }
      return;
    }
    if (!(W.total > 0)) return;
    let shadedW = 0;
    for (let di = 0; di < dirs.length; di++) {
      const wt = W.w[di];
      if (wt <= 0) continue;
      const d = dirs[di];
      if (occluded(ctx, ox, oy, oz, d.s[0], d.s[1], d.s[2], -1)) shadedW += wt;
    }
    const share = Math.min(1, shadedW / W.total);
    if (share < 0.03) return;
    const c = shadeColorRGB(share);
    rgba[idx] = c[0]; rgba[idx + 1] = c[1]; rgba[idx + 2] = c[2];
    rgba[idx + 3] = Math.round(255 * Math.min(1, 0.4 + 0.6 * (share - 0.03) / 0.07));
  };
  const suns = anySun;

  // Boden
  const half = bounds.extent / 2 + 35;
  const size = half * 2;
  const res = Math.max(0.4, size / (cumulative ? 160 : 220));
  const gw = Math.ceil(size / res), gh = gw;
  const cx0 = bounds.cx - half, cz0 = bounds.cz - half;
  const grgba = new Uint8Array(gw * gh * 4);
  if (suns) {
    for (let j = 0; j < gh; j++) {
      const z = cz0 + (j + 0.5) * res;
      for (let i = 0; i < gw; i++) {
        const x = cx0 + (i + 0.5) * res;
        if (occluded(ctx, x, 0.05, z, 0, 1, 0, -1)) continue; // unter Dach/Hindernis: transparent
        shadeColor(x, 0.05, z, grgba, (j * gw + i) * 4, groundW);
      }
    }
  }
  const ground = { cx0, cz0, size: gw * res, res, w: gw, h: gh, rgba: grgba };

  // Dachflächen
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
    // Feineres Raster für Module (f.res), sonst 0,25 m bzw. max. 200 Zellen je Richtung
    const fres = f.res > 0 ? f.res : Math.max(0.25, (maxA - minA) / 200, (maxB - minB) / 200);
    const w = Math.max(1, Math.ceil((maxA - minA) / fres));
    const h = Math.max(1, Math.ceil((maxB - minB) / fres));
    const rgba = new Uint8Array(w * h * 4);
    if (suns) {
      for (let j = 0; j < h; j++) {
        const bb = minB + (j + 0.5) * fres;
        for (let i = 0; i < w; i++) {
          const aa = minA + (i + 0.5) * fres;
          if (!pointInPoly(p2, aa, bb)) continue;
          const px = o[0] + a[0] * aa + b[0] * bb + n[0] * 0.05;
          const py = o[1] + a[1] * aa + b[1] * bb + n[1] * 0.05;
          const pz = o[2] + a[2] * aa + b[2] * bb + n[2] * 0.05;
          shadeColor(px, py, pz, rgba, (j * w + i) * 4, faceW);
        }
      }
    }
    outFaces.push({ poly: f.poly, origin: [o[0], o[1], o[2]], a, b, n, w, h, res: fres, minA, minB, rgba });
  }
  return { ground, faces: outFaces };
}
