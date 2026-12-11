// Klimadaten & Ortssuche: PVGIS (über lokalen Proxy), NASA POWER (Fallback), Nominatim (Geocoding).
// Die Parser sind reine Funktionen (ohne DOM/fetch) und damit in Node testbar.
import { DAYS_IN_MONTH } from './solar.js';

const TIMEOUT_MS = 25000;
const round2 = (x) => Math.round(x * 100) / 100;

// Kombiniert ein optionales äußeres Signal mit einem Zeitlimit.
function mitZeitlimit(signal, ms = TIMEOUT_MS) {
  const ctrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => { timedOut = true; ctrl.abort(); }, ms);
  const onAbort = () => ctrl.abort();
  if (signal) {
    if (signal.aborted) ctrl.abort();
    else signal.addEventListener('abort', onAbort, { once: true });
  }
  return {
    signal: ctrl.signal,
    timedOut: () => timedOut,
    done() { clearTimeout(timer); if (signal) signal.removeEventListener('abort', onAbort); },
  };
}

async function holeJson(url, signal) {
  const t = mitZeitlimit(signal);
  try {
    const res = await fetch(url, { signal: t.signal });
    let json = null;
    try { json = await res.json(); } catch (_) { /* kein JSON */ }
    if (!res.ok) {
      const msg = json && json.message ? json.message : `HTTP ${res.status}`;
      throw new Error(msg);
    }
    if (json == null) throw new Error('Ungültige Antwort');
    return json;
  } catch (e) {
    if (signal && signal.aborted) throw e;               // vom Aufrufer abgebrochen: durchreichen
    if (t.timedOut()) throw new Error('Zeitüberschreitung');
    throw e;
  } finally {
    t.done();
  }
}

// --- Parser ---------------------------------------------------------------

// PVGIS MRcalc-JSON → { sourceLabel, ghi[12], diffuse[12], temp[12] } (Mittel über alle Jahre)
export function parsePvgis(json) {
  const rows = json && json.outputs && json.outputs.monthly;
  if (!Array.isArray(rows) || !rows.length) throw new Error('PVGIS: keine Monatsdaten');
  const sumG = Array(12).fill(0), sumKdG = Array(12).fill(0), sumKd = Array(12).fill(0);
  const sumT = Array(12).fill(0), nG = Array(12).fill(0), nKd = Array(12).fill(0), nT = Array(12).fill(0);
  for (const r of rows) {
    const m = Number(r.month) - 1;
    if (!(m >= 0 && m < 12)) continue;
    const g = Number(r['H(h)_m']), kd = Number(r.Kd), t = Number(r.T2m);
    if (Number.isFinite(g)) { sumG[m] += g; nG[m]++; }
    if (Number.isFinite(kd)) { sumKd[m] += kd; nKd[m]++; if (Number.isFinite(g)) sumKdG[m] += kd * g; }
    if (Number.isFinite(t)) { sumT[m] += t; nT[m]++; }
  }
  if (nG.some((n) => n === 0)) throw new Error('PVGIS: unvollständige Monatsdaten');
  const ghi = sumG.map((s, m) => round2(s / nG[m]));
  // Diffusanteil: mit Einstrahlung gewichtet (Fallback: einfaches Mittel)
  const diffuse = sumKd.map((s, m) => {
    const v = sumG[m] > 0 && sumKdG[m] > 0 ? sumKdG[m] / sumG[m] : (nKd[m] ? s / nKd[m] : 0.5);
    return round2(Math.min(1, Math.max(0, v)));
  });
  const temp = sumT.map((s, m) => (nT[m] ? round2(s / nT[m]) : 0));
  const md = (json.inputs && json.inputs.meteo_data) || {};
  const sourceLabel = md.radiation_db
    ? (md.year_min && md.year_max ? `${md.radiation_db} ${md.year_min}–${md.year_max}` : md.radiation_db)
    : 'PVGIS';
  return { sourceLabel, ghi, diffuse, temp };
}

const MONATE = ['JAN', 'FEB', 'MAR', 'APR', 'MAY', 'JUN', 'JUL', 'AUG', 'SEP', 'OCT', 'NOV', 'DEC'];

// NASA-POWER-Klimatologie-JSON → { sourceLabel, ghi[12], diffuse[12], temp[12] }
export function parseNasa(json) {
  const p = json && json.properties && json.properties.parameter;
  if (!p || !p.ALLSKY_SFC_SW_DWN) throw new Error('NASA POWER: keine Daten');
  const dwn = p.ALLSKY_SFC_SW_DWN, diff = p.ALLSKY_SFC_SW_DIFF || {}, t2m = p.T2M || {};
  const gueltig = (v) => typeof v === 'number' && Number.isFinite(v) && v > -900;
  const ghi = [], diffuse = [], temp = [];
  for (let m = 0; m < 12; m++) {
    const d = dwn[MONATE[m]];
    if (!gueltig(d)) throw new Error('NASA POWER: Fehlwerte für diesen Ort');
    ghi.push(round2(d * DAYS_IN_MONTH[m]));
    const f = diff[MONATE[m]];
    diffuse.push(gueltig(f) && d > 0 ? round2(Math.min(1, Math.max(0, f / d))) : 0.5);
    const t = t2m[MONATE[m]];
    temp.push(gueltig(t) ? round2(t) : 0);
  }
  const range = (json.header && json.header.range) || '';
  const y = range.match(/(\d{4})\D+?(\d{4})/);
  const sourceLabel = y ? `NASA POWER ${y[1]}–${y[2]}` : 'NASA POWER';
  return { sourceLabel, ghi, diffuse, temp };
}

// --- Abruf ----------------------------------------------------------------

export async function fetchClimate(lat, lon, { signal } = {}) {
  const la = Number(lat).toFixed(4), lo = Number(lon).toFixed(4);
  let grund = '';
  try {
    const j = await holeJson(`/api/pvgis/MRcalc?lat=${la}&lon=${lo}&horirrad=1&d2g=1&avtemp=1&outputformat=json`, signal);
    return bauClimate('pvgis', parsePvgis(j), lat, lon, '');
  } catch (e) {
    if (signal && signal.aborted) throw e;
    grund = e && e.message ? e.message : 'unbekannter Fehler';
    if (/over the sea/i.test(grund)) grund = 'Ort liegt auf dem Meer';
    else if (/HTTP 404/.test(grund)) grund = 'kein PVGIS-Proxy – App mit serve.py starten';
  }
  try {
    const url = 'https://power.larc.nasa.gov/api/temporal/climatology/point'
      + '?parameters=ALLSKY_SFC_SW_DWN,ALLSKY_SFC_SW_DIFF,T2M&community=RE'
      + `&latitude=${la}&longitude=${lo}&format=JSON`;
    const j = await holeJson(url, signal);
    return bauClimate('nasa', parseNasa(j), lat, lon, `PVGIS nicht verfügbar (${grund}) – NASA POWER verwendet`);
  } catch (e) {
    if (signal && signal.aborted) throw e;
    const g2 = e && e.message ? e.message : 'unbekannter Fehler';
    throw new Error(`Klimadaten konnten nicht geladen werden (PVGIS: ${grund}; NASA POWER: ${g2}).`);
  }
}

function bauClimate(source, p, lat, lon, note) {
  return {
    source, sourceLabel: p.sourceLabel,
    lat: Number(lat), lon: Number(lon),
    ghi: p.ghi, diffuse: p.diffuse, temp: p.temp,
    annual: round2(p.ghi.reduce((a, b) => a + b, 0)),
    note,
  };
}

// --- Geocoding (Nominatim) -------------------------------------------------

// Kurzes Label aus address-Feldern: „Straße Nr., PLZ Ort“; sonst gekürzter display_name.
function kurzLabel(r) {
  const a = r.address || {};
  const ort = a.city || a.town || a.village || a.municipality || a.hamlet || a.suburb || a.county;
  const strasse = a.road ? a.road + (a.house_number ? ' ' + a.house_number : '') : '';
  const plzOrt = [a.postcode, ort].filter(Boolean).join(' ');
  const teile = [strasse, plzOrt].filter(Boolean);
  if (teile.length) {
    let s = teile.join(', ');
    if (!strasse && !plzOrt && r.name) s = r.name;
    if (!strasse && a.country && ort) s += `, ${a.country}`;
    return s;
  }
  return String(r.display_name || r.name || '').split(',').slice(0, 3).map((x) => x.trim()).join(', ');
}

export async function geocode(query, { signal } = {}) {
  const q = String(query || '').trim();
  if (!q) return [];
  const url = 'https://nominatim.openstreetmap.org/search?format=jsonv2&limit=10&accept-language=de&addressdetails=1&q='
    + encodeURIComponent(q);
  const j = await holeJson(url, signal);
  if (!Array.isArray(j)) return [];
  // Mehrere Objekte unter derselben Adresse (Gebäude, Geschäfte …) → nur einmal anzeigen
  const seen = new Set();
  return j.map((r) => ({
    label: kurzLabel(r), lat: Number(Number(r.lat).toFixed(4)),
    lon: Number(Number(r.lon).toFixed(4)),
  })).filter((h) => {
    if (!Number.isFinite(h.lat) || !Number.isFinite(h.lon) || seen.has(h.label)) return false;
    seen.add(h.label);
    return true;
  }).slice(0, 5);
}
