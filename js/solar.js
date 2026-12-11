// Sonnenstand, Klimadaten und Farbverläufe – wird von Hauptthread UND Worker genutzt.
// Koordinatensystem der Szene: x = Osten, y = oben, z = Süden (Norden = -z).
// Azimut: 0° = Nord, 90° = Ost, 180° = Süd, 270° = West.
import { CONFIG } from './config.js';

export const DEG = Math.PI / 180;
export const MONTHS = ['Jan', 'Feb', 'Mär', 'Apr', 'Mai', 'Jun', 'Jul', 'Aug', 'Sep', 'Okt', 'Nov', 'Dez'];
export const DAYS_IN_MONTH = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
// Repräsentative Tage (Klein 1977), Tag im Jahr
export const REP_DAY = [17, 47, 75, 105, 135, 162, 198, 228, 258, 288, 318, 344];
// Mittlere monatliche Globalstrahlung Deutschland (kWh/m²), Summe ≈ 1036 – wird auf Jahreswert skaliert
export const GHI_DE = [20, 37, 77, 121, 150, 157, 158, 132, 91, 54, 24, 15];
// Typischer Diffusanteil in Mitteleuropa
export const DIFFUSE_FRACTION = [0.72, 0.65, 0.57, 0.52, 0.5, 0.5, 0.5, 0.5, 0.53, 0.6, 0.7, 0.76];

export function dayOfYear(month, day) {
  let d = 0;
  for (let i = 0; i < month; i++) d += DAYS_IN_MONTH[i];
  return d + day;
}

export function declination(doy) {
  return 23.45 * DEG * Math.sin((2 * Math.PI * (284 + doy)) / 365);
}

/** Sonnenvektor (Einheitsvektor, Szenenkoordinaten) für Breitengrad, Tag im Jahr, wahre Ortszeit (h). */
export function sunVector(latDeg, doy, hour) {
  return sunVectorDecl(latDeg, declination(doy), hour);
}
/** Sonnenvektor für eine Deklination d (Bogenmaß). */
export function sunVectorDecl(latDeg, d, hour) {
  const phi = latDeg * DEG;
  const w = 15 * DEG * (hour - 12);
  const E = -Math.cos(d) * Math.sin(w);
  const N = Math.cos(phi) * Math.sin(d) - Math.sin(phi) * Math.cos(d) * Math.cos(w);
  const U = Math.sin(phi) * Math.sin(d) + Math.cos(phi) * Math.cos(d) * Math.cos(w);
  return [E, U, -N];
}

export function sunAngles(v) {
  const el = Math.asin(Math.max(-1, Math.min(1, v[1]))) / DEG;
  let az = Math.atan2(v[0], -v[2]) / DEG;
  if (az < 0) az += 360;
  return { elevation: el, azimuth: az };
}

export function dirFromAzimuth(azDeg) {
  const a = azDeg * DEG;
  return [Math.sin(a), 0, -Math.cos(a)];
}

/** Azimut der horizontalen Komponente eines Normalenvektors */
export function azimuthOfNormal(n) {
  let az = Math.atan2(n[0], -n[2]) / DEG;
  if (az < 0) az += 360;
  return az;
}

// Mittlere Lufttemperatur Deutschland je Monat (°C, DWD 1991–2020, gerundet) – Fallback ohne Klimadaten
export const TEMP_DE = [0.9, 1.5, 4.6, 8.9, 12.9, 16.3, 18.3, 17.9, 13.8, 9.3, 4.9, 1.8];
// Halbe Tagesschwankung der Lufttemperatur je Monat (K), Mitteleuropa
export const DIURNAL_AMP = [2.5, 3, 4, 5, 5.5, 5.5, 5.5, 5.5, 5, 4, 2.5, 2];
// Ross-Koeffizient (K pro W/m²): Zelltemperatur = Luft + k·Einstrahlung
export const ROSS = { flush: 0.032, tilted: 0.025 };

/** Lufttemperatur zur Stunde (wahre Ortszeit): Tagesmittel + Cosinus mit Maximum um 15 Uhr.
 *  Bei klarem Himmel ist die Tagesschwankung größer (Faktor 1,5). */
export function ambientTemp(month, tMean, hour, clear = false) {
  const amp = DIURNAL_AMP[month] * (clear ? 1.5 : 1);
  return tMean + amp * Math.cos((2 * Math.PI * (hour - 15)) / 24);
}

/** Leistungsfaktor durch Zelltemperatur: 1 + γ·(Ta + k·POA − 25 °C), γ in 1/K (z. B. −0.0035). */
export function tempFactor(poa, ta, ross, gamma) {
  return Math.max(0, 1 + gamma * (ta + ross * poa - 25));
}

function validMonths(a) {
  return Array.isArray(a) && a.length === 12 && a.every((v) => Number.isFinite(v));
}

/** Strahlungsprofil des Standorts: { ghi:[12] kWh/m² (Monatssummen), diffuse:[12] Anteil 0..1, temp:[12] °C }.
 *  Gültige site.climate gewinnt, sonst GHI_DE auf site.annualGHI skaliert + typische Diffusanteile. */
export function climateProfile(site) {
  const c = site && site.climate;
  if (c && site.locMode !== 'manual' && validMonths(c.ghi) && validMonths(c.diffuse)) {
    return { ghi: c.ghi.slice(), diffuse: c.diffuse.slice(), temp: validMonths(c.temp) ? c.temp.slice() : TEMP_DE.slice() };
  }
  const annual = site && Number.isFinite(site.annualGHI) ? site.annualGHI : 1100;
  const scale = annual / GHI_DE.reduce((a, b) => a + b, 0);
  return { ghi: GHI_DE.map((v) => v * scale), diffuse: DIFFUSE_FRACTION.slice(), temp: TEMP_DE.slice() };
}

/** Klarhimmel-Globalstrahlung (Haurwitz) in W/m² für den Sinus der Sonnenhöhe. */
export function clearSkyGHI(sinh) {
  if (!(sinh > 0.01)) return 0;
  return 1098 * sinh * Math.exp(-0.057 / sinh);
}

/** Diffusanteil bei klarem Himmel (≈0.12 bei 60° Sonnenhöhe, ≈0.33 bei 10°). */
export function clearSkyDiffuseFraction(sinh) {
  return Math.min(1, 0.07 + 0.045 / Math.max(sinh, 0.01));
}

/**
 * Zeitschritte pro Monat: Sonnenrichtung + Globalstrahlung (W/m²) für den repräsentativen Tag.
 * Tagesverlauf nach Haurwitz-Clear-Sky, skaliert auf die Monatssumme.
 * profile = { ghi:[12], diffuse:[12] }; eine Zahl gilt als annualGHI (Abwärtskompatibilität).
 */
export function buildSunSteps(lat, profile, stepH = 0.5) {
  if (typeof profile === 'number') profile = climateProfile({ annualGHI: profile });
  const months = [];
  for (let m = 0; m < 12; m++) {
    const doy = REP_DAY[m];
    const raw = [];
    let sum = 0;
    for (let h = stepH / 2; h < 24; h += stepH) {
      const s = sunVector(lat, doy, h);
      if (s[1] <= 0.01) continue;
      const cs = clearSkyGHI(s[1]);
      raw.push({ s, cs, h });
      sum += cs * stepH;
    }
    const dailyWh = (profile.ghi[m] / DAYS_IN_MONTH[m]) * 1000;
    const k = sum > 0 ? dailyWh / sum : 0;
    months.push({
      days: DAYS_IN_MONTH[m],
      diffuse: profile.diffuse[m],
      temp: validMonths(profile.temp) ? profile.temp[m] : TEMP_DE[m],
      kt: k, // Verhältnis mittlerer Tag / klarer Tag (für die Modulerwärmung)
      dt: stepH,
      steps: raw.map((r) => ({ s: r.s, ghi: r.cs * k, h: r.h })),
    });
  }
  return months;
}

// Farbverlauf über die Deklination. CONFIG.summerRed: Winter Gelb → Sommer Rot, sonst Sommer Gelb → Winter Dunkelrot.
const STOPS_SUMMER_RED = [
  [0.0, [255, 230, 40]],
  [0.35, [255, 160, 20]],
  [0.7, [240, 80, 30]],
  [1.0, [210, 20, 20]],
];
const STOPS = [
  [0.0, [255, 230, 40]],
  [0.35, [255, 160, 20]],
  [0.7, [215, 50, 25]],
  [1.0, [110, 0, 0]],
];
function lerpStops(t, STOPS) {
  t = Math.max(0, Math.min(1, t));
  for (let i = 1; i < STOPS.length; i++) {
    if (t <= STOPS[i][0]) {
      const [t0, c0] = STOPS[i - 1];
      const [t1, c1] = STOPS[i];
      const f = (t - t0) / (t1 - t0);
      return c0.map((v, j) => Math.round(v + (c1[j] - v) * f));
    }
  }
  return STOPS[STOPS.length - 1][1];
}
// Verschattungs-Skala der Heatmap: 0 = keine (hellgelb) → 1 = komplett verschattet (dunkelrot)
const SHADE_STOPS = [
  [0.0, [255, 236, 110]],
  [0.3, [255, 190, 40]],
  [0.6, [240, 110, 25]],
  [0.85, [205, 35, 20]],
  [1.0, [140, 0, 0]],
];
export function shadeColorRGB(share) {
  return lerpStops(share, SHADE_STOPS);
}
export function shadeColorCSS(share) {
  const [r, g, b] = shadeColorRGB(share);
  return `rgb(${r},${g},${b})`;
}

/** Farbe zur Sonnendeklination (Bogenmaß): Hochsommer gelb → Winter dunkelrot, stufenlos. */
export function declColorRGB(decl) {
  const winter = (23.45 - decl / DEG) / 46.9; // 0 = Hochsommer, 1 = tiefste Sonne
  return CONFIG.summerRed ? lerpStops(1 - winter, STOPS_SUMMER_RED) : lerpStops(winter, STOPS);
}
export function declColorCSS(decl) {
  const [r, g, b] = declColorRGB(decl);
  return `rgb(${r},${g},${b})`;
}
export function monthColorRGB(month) {
  return declColorRGB(declination(dayOfYear(month, 21)));
}
export function monthColorHex(month) {
  const [r, g, b] = monthColorRGB(month);
  return (r << 16) | (g << 8) | b;
}
export function monthColorCSS(month) {
  const [r, g, b] = monthColorRGB(month);
  return `rgb(${r},${g},${b})`;
}

/** Heatmap für Verschattungsverlust 0 … 0.3+ : grün → gelb → rot */
export function lossColorRGB(loss) {
  const t = Math.max(0, Math.min(1, loss / 0.3));
  const stops = [
    [0, [46, 204, 113]],
    [0.4, [241, 196, 15]],
    [1, [231, 60, 40]],
  ];
  for (let i = 1; i < stops.length; i++) {
    if (t <= stops[i][0]) {
      const [t0, c0] = stops[i - 1];
      const [t1, c1] = stops[i];
      const f = (t - t0) / (t1 - t0);
      return c0.map((v, j) => Math.round(v + (c1[j] - v) * f));
    }
  }
  return stops[2][1];
}
