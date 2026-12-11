// Verschattungs- und Ertragsberechnung im Hintergrund (Raytracing gegen alle Dreiecke der Szene).
// Nachrichten: Ertragsjob (ohne type oder type:'yield') und Liveleistung (type:'instant').
// Die Rechenlogik liegt in instant-core.js.
import { runYield, runInstant, runInstantMonths } from './instant-core.js';

let cache = null;

self.onmessage = (e) => {
  const d = e.data;
  if (d.type === 'instantMonths') {
    const r = runInstantMonths(cache, d.hour);
    self.postMessage({ type: 'instantMonths', jobId: d.jobId, hour: d.hour, monthsW: r.monthsW, months0W: r.months0W });
    return;
  }
  if (d.type === 'instant') {
    const r = runInstant(cache, d.month, d.hour);
    self.postMessage({ type: 'instant', jobId: d.jobId, month: d.month, hour: d.hour, sky: r.sky, modules: r.modules, totalW: r.totalW, total0W: r.total0W, dayWh: r.dayWh, day0Wh: r.day0Wh });
    return;
  }
  const { jobId } = d;
  const t0 = performance.now();
  const { results, cache: c } = runYield(d, (p) => self.postMessage({ type: 'yield', jobId, progress: p }));
  cache = c;
  self.postMessage({ type: 'yield', jobId, results, ms: performance.now() - t0 });
};
