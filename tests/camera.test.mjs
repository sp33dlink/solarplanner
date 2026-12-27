// node tests/camera.test.mjs
import assert from 'node:assert/strict';
import { makeWheelZoom, cameraLimits, clampShift } from '../js/camera.js';
const ev = (deltaY, o = {}) => ({ deltaY, deltaMode: 0, ctrlKey: false, ...o });

let z = makeWheelZoom();
assert.ok(Math.abs(z(ev(100), 0) - 1.0725) < 0.001);
assert.ok(Math.abs(z(ev(100), 200) * z(ev(-100), 400) - 1) < 1e-9, 'rein und raus hebt sich auf');
// drei kräftige, beschleunigte Rasten: höchstens 30 % weiter weg
z = makeWheelZoom();
let f = 1; for (let i = 0; i < 3; i++) f *= z(ev(900), i * 150);
assert.ok(f > 1.2 && f < 1.3, 'drei Rasten ' + f);
// Dauerfeuer eine Sekunde lang: höchstens Faktor 3,2
z = makeWheelZoom(); f = 1; for (let t = 0; t < 1000; t += 8) f *= z(ev(400), t);
assert.ok(f < 3.2, 'Dauerscrollen ' + f);
assert.ok(z(ev(3, { deltaMode: 1 }), 5000) > 1.03, 'Zeilenmodus (Firefox)');

const l = cameraLimits({ cx: 5, cz: 0, extent: 20 }, [{ x: 35, z: 0 }]);
assert.deepEqual([l.radius, l.maxDistance], [33, 330]);
assert.equal(cameraLimits({ cx: 0, cz: 0, extent: 12 }).maxDistance, 75);
assert.deepEqual(clampShift(20, 0, l), [0, 0]);
const [dx, dz] = clampShift(105, 0, l);
assert.ok(Math.abs(105 + dx - 38) < 1e-9 && Math.abs(dz) < 1e-9);
console.log('Alle Tests bestanden');
