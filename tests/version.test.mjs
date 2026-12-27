// node tests/version.test.mjs
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { VERSION, parseVersion, isNewer, localRefs } from '../js/version.js';

const js = new URL('../js/', import.meta.url);
const read = (u) => readFileSync(new URL(u), 'utf8');
assert.equal(parseVersion(read(new URL('version.js', js))), VERSION);
assert.equal(parseVersion('<html>404</html>'), null);
assert.ok(isNewer('0.3.1', '0.3') && isNewer('0.10', '0.9.9') && isNewer('1.0', '0.9'));
assert.ok(!isNewer('0.3', '0.3.0') && !isNewer('0.3', '0.3.1'));

// Von main.js aus müssen alle Dateien in js/ gefunden werden, sonst bliebe eine alte im Cache
const seen = new Set();
const walk = (u) => { if (!seen.has(u)) { seen.add(u); localRefs(read(u), u).forEach(walk); } };
walk(new URL('main.js', js).href);
assert.deepEqual([...seen].map((u) => u.split('/').pop()).sort(), readdirSync(js).filter((f) => f.endsWith('.js')).sort());
console.log('Alle Tests bestanden');
