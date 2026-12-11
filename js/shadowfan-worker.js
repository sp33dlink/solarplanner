// Worker: Monats-Schattenfächer (siehe shadowfan-core.js)
import { computeFan } from './shadowfan-core.js';

self.onmessage = (e) => {
  const jobId = e.data.jobId;
  try {
    const r = computeFan(e.data);
    const transfer = [r.ground.rgba.buffer, ...r.faces.map((f) => f.rgba.buffer)];
    self.postMessage({ jobId, ground: r.ground, faces: r.faces }, transfer);
  } catch (err) {
    self.postMessage({ jobId, error: String(err && err.message || err) });
  }
};
