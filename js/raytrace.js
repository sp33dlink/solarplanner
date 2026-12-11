// Strahlverfolgung gegen Dreiecksmengen (AABB-Culling je Objekt + Möller–Trumbore).
// Reine Funktionen auf einem Kontextobjekt – nutzbar in Workern und Node.

/** occluders: [{tris: Float32Array}] (9 Floats je Dreieck) → ctx */
export function prepareOccluders(occluders) {
  const nObj = occluders.length;
  const objBox = new Float32Array(nObj * 6);
  const objStart = new Int32Array(nObj);
  const objCount = new Int32Array(nObj);
  let total = 0;
  for (const o of occluders) total += o.tris.length;
  const tris = new Float32Array(total);
  let off = 0;
  occluders.forEach((o, i) => {
    tris.set(o.tris, off);
    objStart[i] = off;
    objCount[i] = o.tris.length / 9;
    let mnx = Infinity, mny = Infinity, mnz = Infinity, mxx = -Infinity, mxy = -Infinity, mxz = -Infinity;
    for (let k = 0; k < o.tris.length; k += 3) {
      const x = o.tris[k], y = o.tris[k + 1], z = o.tris[k + 2];
      if (x < mnx) mnx = x; if (y < mny) mny = y; if (z < mnz) mnz = z;
      if (x > mxx) mxx = x; if (y > mxy) mxy = y; if (z > mxz) mxz = z;
    }
    const e = 1e-3;
    objBox.set([mnx - e, mny - e, mnz - e, mxx + e, mxy + e, mxz + e], i * 6);
    off += o.tris.length;
  });
  return { nObj, objBox, objStart, objCount, tris };
}

/** true, wenn der Strahl (Ursprung o, Richtung d) ein Dreieck eines anderen Objekts als `skip` trifft (t > 1e-4). */
export function occluded(ctx, ox, oy, oz, dx, dy, dz, skip) {
  const { nObj, objBox, objStart, objCount, tris } = ctx;
  const ix = 1 / (Math.abs(dx) < 1e-9 ? 1e-9 : dx);
  const iy = 1 / (Math.abs(dy) < 1e-9 ? 1e-9 : dy);
  const iz = 1 / (Math.abs(dz) < 1e-9 ? 1e-9 : dz);
  for (let o = 0; o < nObj; o++) {
    if (o === skip) continue;
    const b = o * 6;
    let t1 = (objBox[b] - ox) * ix, t2 = (objBox[b + 3] - ox) * ix;
    let tmin = t1 < t2 ? t1 : t2, tmax = t1 < t2 ? t2 : t1;
    t1 = (objBox[b + 1] - oy) * iy; t2 = (objBox[b + 4] - oy) * iy;
    tmin = Math.max(tmin, t1 < t2 ? t1 : t2); tmax = Math.min(tmax, t1 < t2 ? t2 : t1);
    t1 = (objBox[b + 2] - oz) * iz; t2 = (objBox[b + 5] - oz) * iz;
    tmin = Math.max(tmin, t1 < t2 ? t1 : t2); tmax = Math.min(tmax, t1 < t2 ? t2 : t1);
    if (tmax < 0 || tmax < tmin) continue;
    const start = objStart[o], end = start + objCount[o] * 9;
    for (let k = start; k < end; k += 9) {
      const ax = tris[k], ay = tris[k + 1], az = tris[k + 2];
      const e1x = tris[k + 3] - ax, e1y = tris[k + 4] - ay, e1z = tris[k + 5] - az;
      const e2x = tris[k + 6] - ax, e2y = tris[k + 7] - ay, e2z = tris[k + 8] - az;
      const px = dy * e2z - dz * e2y, py = dz * e2x - dx * e2z, pz = dx * e2y - dy * e2x;
      const det = e1x * px + e1y * py + e1z * pz;
      if (det > -1e-10 && det < 1e-10) continue;
      const inv = 1 / det;
      const tx = ox - ax, ty = oy - ay, tz = oz - az;
      const u = (tx * px + ty * py + tz * pz) * inv;
      if (u < 0 || u > 1) continue;
      const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
      const v = (dx * qx + dy * qy + dz * qz) * inv;
      if (v < 0 || u + v > 1) continue;
      const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
      if (t > 1e-4) return true;
    }
  }
  return false;
}
