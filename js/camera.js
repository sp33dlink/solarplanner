// Kameragrenzen und Mausradtempo. Rein, ohne THREE (Test: tests/camera.test.mjs).

const RATE = 0.0007;      // Zoom je Pixel Radweg (logarithmisch): 100 px, eine übliche Raste, ≈ 7 %
const EVENT_MAX = 120;    // px je Ereignis, beschleunigte Mausräder melden sonst mehrere hundert
const WINDOW_MAX = 150;   // px je Zeitfenster
const WINDOW_MS = 100;

/** Liefert wheel(ev, now) → Faktor für den Kameraabstand (> 1 = weiter weg). Tempo ist nach oben begrenzt. */
export function makeWheelZoom() {
  let t0 = -Infinity, used = 0;
  return (ev, now) => {
    let d = ev.deltaY * (ev.deltaMode === 1 ? 16 : ev.deltaMode === 2 ? 100 : 1);
    if (ev.ctrlKey) d *= 10; // Zwei-Finger-Zoom am Trackpad meldet sehr kleine Werte
    if (now - t0 > WINDOW_MS) { t0 = now; used = 0; }
    const a = Math.min(Math.abs(d), EVENT_MAX, WINDOW_MAX - used);
    used += a;
    return Math.exp(Math.sign(d) * a * RATE);
  };
}

/**
 * Grenzen aus der Szene. b = { cx, cz, extent } (Dächer), points = weitere Objekte [{ x, z }].
 * maxDistance: größter Abstand zum Blickpunkt (≈ 1,8 × Startabstand von setCamera), radius: wie weit der Blickpunkt vom Zentrum weg darf (m).
 */
export function cameraLimits(b, points = []) {
  let r = b.extent / 2;
  for (const p of points) r = Math.max(r, Math.hypot(p.x - b.cx, p.z - b.cz));
  return { cx: b.cx, cz: b.cz, radius: r + 3, maxDistance: Math.max(75, 11 * r) };
}

/** Verschiebung [dx, dz], die den Blickpunkt zurück in den erlaubten Kreis bringt. */
export function clampShift(x, z, l) {
  const dx = x - l.cx, dz = z - l.cz, d = Math.hypot(dx, dz);
  if (d <= l.radius) return [0, 0];
  const f = l.radius / d - 1;
  return [dx * f, dz * f];
}
