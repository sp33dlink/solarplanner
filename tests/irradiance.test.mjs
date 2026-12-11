// Node-Test: node tests/irradiance.test.mjs
import { climateProfile, buildSunSteps, clearSkyGHI, clearSkyDiffuseFraction, GHI_DE, DAYS_IN_MONTH, DEG } from '../js/solar.js';
import { runYield, runInstant } from '../js/instant-core.js';

let fails = 0;
function check(name, cond, info = '') {
  console.log(`${cond ? 'OK  ' : 'FAIL'} ${name} ${info}`);
  if (!cond) fails++;
}

// 1) Fallback-Profil: Σ = annualGHI
const prof = climateProfile({ annualGHI: 1100 });
check('Fallback Σghi = annualGHI', Math.abs(prof.ghi.reduce((a, b) => a + b, 0) - 1100) < 1e-6);
check('Fallback diffuse 12 Werte', prof.diffuse.length === 12);

// 2) Klimaprofil wird übernommen
const ghi = GHI_DE.map((v) => v * 1.1), diffuse = Array(12).fill(0.5);
const p2 = climateProfile({ annualGHI: 900, climate: { ghi, diffuse } });
check('climate gewinnt', p2.ghi[5] === ghi[5] && p2.diffuse[0] === 0.5);

// 3) Σ Tagesenergie × Tage = ghi[m]
for (const [label, p] of [['Profil', p2], ['Zahl', 1100]]) {
  const months = buildSunSteps(51, p, 0.5);
  const ref = typeof p === 'number' ? climateProfile({ annualGHI: p }).ghi : p.ghi;
  let ok = true;
  months.forEach((mo, m) => {
    const sum = mo.steps.reduce((a, st) => a + st.ghi * mo.dt, 0) * DAYS_IN_MONTH[m] / 1000;
    if (Math.abs(sum - ref[m]) > 1e-6 * Math.max(1, ref[m])) ok = false;
  });
  check(`buildSunSteps Monatssumme = ghi (${label})`, ok);
}

// 4) Klarhimmel-Funktionen
check('clearSkyGHI 0 bei Nacht', clearSkyGHI(0.005) === 0 && clearSkyGHI(-0.3) === 0);
const g60 = clearSkyGHI(Math.sin(60 * DEG));
check('clearSkyGHI 60° plausibel', g60 > 800 && g60 < 950, g60.toFixed(0));
const f60 = clearSkyDiffuseFraction(Math.sin(60 * DEG)), f10 = clearSkyDiffuseFraction(Math.sin(10 * DEG));
check('Diffusanteil 60°≈0.12, 10°≈0.33', Math.abs(f60 - 0.12) < 0.01 && Math.abs(f10 - 0.33) < 0.01, `${f60.toFixed(3)} ${f10.toFixed(3)}`);

// 5) Ende-zu-Ende: 1 Modul 1 kWp, 35° nach Süden, ohne Verschatter
const tilt = 35 * DEG;
const normal = [0, Math.cos(tilt), Math.sin(tilt)]; // z = Süden
const points = [[0, 0, 0], [1, 0, 0], [0, 0, 1], [1, 0, 1]];
const mod = { id: 'm1', occ: -1, wp: 1000, normal, points, substr: new Int32Array(4), nSub: 1 };
const occ = [{ tris: new Float32Array([100, 0, 100, 101, 0, 100, 100, 0, 101]) }]; // weit entfernt, harmlos
const params = { lat: 51, annualGHI: 1100, ghi: p2.ghi, diffuse: p2.diffuse, lossPct: 14, tempCoeff: -0.35, albedo: 0.2, model: 'bypass' };
const { results, cache } = runYield({ params, occluders: occ, modules: [mod] });
const annual = results[0].monthly.reduce((a, b) => a + b, 0);
check('Jahresertrag plausibel (700–1300 kWh/kWp)', annual > 700 && annual < 1300, annual.toFixed(0));
const r = runInstant(cache, 5, 12);
check('sky clear + Felder', r.sky === 'clear' && r.modules.length === 1 && 'dayWh' in r.modules[0] && 'day0Wh' in r.modules[0]);
check('Juni 12:00 700–900 W/kWp (inkl. Temperatur)', r.totalW > 700 && r.totalW < 900, r.totalW.toFixed(0));
const dayKwh = r.dayWh / 1000;
check('Junitag 5,5–7,5 kWh/kWp', dayKwh > 5.5 && dayKwh < 7.5, dayKwh.toFixed(2));
check('Summen konsistent', Math.abs(r.dayWh - r.modules[0].dayWh) < 1e-9 && r.day0Wh >= r.dayWh - 1e-9);
const r2 = runInstant(cache, 5, 15);
check('clearDay gecacht', cache.clearDay[5] && r2.dayWh === r.dayWh);
const rn = runInstant(cache, 5, 2);
check('Nachts 0 W', rn.totalW === 0 && rn.dayWh === r.dayWh);
// 6) Temperaturmodell
const yNoT = runYield({ params: { ...params, tempCoeff: 0 }, occluders: occ, modules: [mod] });
const annualNoT = yNoT.results[0].monthly.reduce((a, b) => a + b, 0);
const tLoss = 1 - annual / annualNoT;
check('Temperaturverlust Jahr 1–7 %', tLoss > 0.01 && tLoss < 0.07, (tLoss * 100).toFixed(1) + ' %');
const jan = 1 - results[0].monthly[0] / yNoT.results[0].monthly[0], jul = 1 - results[0].monthly[6] / yNoT.results[0].monthly[6];
check('Sommer verliert mehr als Winter', jul > jan, `Jan ${(jan * 100).toFixed(1)} % · Jul ${(jul * 100).toFixed(1)} %`);
const rNoT = runInstant(yNoT.cache, 5, 12);
check('Live Juni 12:00 mit Temperatur kleiner', r.totalW < rNoT.totalW, `${r.totalW.toFixed(0)} vs ${rNoT.totalW.toFixed(0)} W`);
const modT = { ...mod, ross: 0.025 };
const yTilt = runYield({ params, occluders: occ, modules: [modT] });
check('Aufgeständert (kühler) > dachparallel', yTilt.results[0].monthly.reduce((a, b) => a + b, 0) > annual);

console.log(`Juni 12:00: ${r.totalW.toFixed(0)} W/kWp, Tag: ${dayKwh.toFixed(2)} kWh/kWp, Jahr: ${annual.toFixed(0)} kWh/kWp`);

if (fails) { console.error(`${fails} Fehler`); process.exit(1); }
console.log('Alle Tests bestanden');
