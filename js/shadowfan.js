// Rendert den Monats-Schattenfächer (Ergebnisse aus shadowfan-worker.js) als Texturen auf Boden und Dachflächen.
import * as THREE from 'three';

export class ShadowFan {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.group.name = 'shadowFan';
    this.group.visible = false;
    scene.add(this.group);
    this.visible = false;
    this.worker = null;
    this.cold = true;         // erster Job nach Worker-Start (Modul laden) – Zeit nicht werten
    this.busy = null;         // laufender Job { id, payload, t0, background }
    this.pending = null;      // neuester wartender Payload
    this.latest = null;       // letzter Payload (für verzögerte Berechnung)
    this.dirty = false;       // latest wurde noch nicht berechnet
    this.jobId = 0;
    this.disposed = false;
    this.onTiming = null;     // (payload, ms) – Dauer vom Absenden bis zur fertigen Darstellung
    this.onRefining = null;   // (bool) – Hintergrund-Verfeinerung läuft
  }

  setVisible(v) {
    this.visible = !!v;
    this.group.visible = this.visible;
    if (this.visible && this.dirty && this.latest) this._submit(this.latest);
  }

  /** payload.background = true: Verfeinerung, wird abgebrochen, sobald ein neuer Auftrag kommt. */
  update(payload) {
    if (this.disposed || !payload) return;
    this.latest = payload;
    this.dirty = true;
    if (this.visible) this._submit(payload);
  }

  _ensureWorker() {
    if (this.worker) return true;
    try {
      this.worker = new Worker(new URL('./shadowfan-worker.js', import.meta.url), { type: 'module' });
      this.cold = true;
      this.worker.onmessage = (e) => this._onResult(e.data);
      this.worker.onerror = (e) => {
        console.warn('ShadowFan-Worker Fehler:', e.message || e);
        this._setBusy(null);
        this._next();
      };
      return true;
    } catch (err) {
      console.warn('ShadowFan-Worker nicht startbar:', err);
      return false;
    }
  }

  _setBusy(job) {
    const was = !!(this.busy && this.busy.background), now = !!(job && job.background);
    this.busy = job;
    if (was !== now && this.onRefining) this.onRefining(now);
  }

  _submit(payload) {
    if (this.busy) {
      // Laufende Verfeinerung sofort abbrechen, wenn ein neuer Auftrag kommt (Worker neu starten)
      if (this.busy.background) {
        this.worker.terminate();
        this.worker = null;
        this._setBusy(null);
      } else {
        this.pending = payload;
        return;
      }
    }
    if (!this._ensureWorker()) return;
    const id = ++this.jobId;
    this._setBusy({ id, payload, t0: performance.now(), background: !!payload.background, cold: this.cold });
    this.cold = false;
    this.dirty = false;
    try {
      // Kopien, damit die Occluder des Hauptthreads nicht übertragen (geleert) werden
      const occ = payload.occluders.map((t) => new Float32Array(t));
      this.worker.postMessage(
        { jobId: id, occluders: occ, faces: payload.faces, bounds: payload.bounds, lat: payload.lat, hour: payload.hour, colors: payload.colors,
          months: payload.months, hours: payload.hours, cumulative: payload.cumulative, quality: payload.quality },
        occ.map((t) => t.buffer)
      );
    } catch (err) {
      console.warn('ShadowFan postMessage fehlgeschlagen:', err);
      this._setBusy(null);
    }
  }

  _next() {
    if (this.pending && this.visible) {
      const p = this.pending;
      this.pending = null;
      this._submit(p);
    } else if (this.pending) {
      this.pending = null;
      this.dirty = true;
    }
  }

  _onResult(d) {
    const job = this.busy;
    this._setBusy(null);
    try {
      if (d.error) console.warn('ShadowFan-Berechnung fehlgeschlagen:', d.error);
      else if (job && d.jobId === job.id) {
        // Veraltetes Ergebnis nicht zeigen, wenn schon ein neuerer Auftrag wartet – aber Zeit trotzdem melden
        if (!this.pending) this._build(d);
        const ms = performance.now() - job.t0;
        if (!job.cold && this.onTiming) this.onTiming(job.payload, ms);
      }
    } catch (err) {
      console.warn('ShadowFan-Darstellung fehlgeschlagen:', err);
    }
    this._next();
  }

  _clear() {
    for (const m of [...this.group.children]) {
      this.group.remove(m);
      m.geometry.dispose();
      if (m.material.map) m.material.map.dispose();
      m.material.dispose();
    }
  }

  _material(w, h, rgba) {
    const tex = new THREE.DataTexture(rgba, w, h, THREE.RGBAFormat);
    tex.magFilter = THREE.LinearFilter;
    tex.minFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.flipY = false;
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.needsUpdate = true;
    return new THREE.MeshBasicMaterial({
      map: tex, transparent: true, opacity: 0.75, depthWrite: false, side: THREE.DoubleSide,
      polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
    });
  }

  _finish(mesh) {
    mesh.renderOrder = 2;
    mesh.raycast = () => {};
    mesh.castShadow = false;
    mesh.receiveShadow = false;
    this.group.add(mesh);
  }

  _build(d) {
    this._clear();
    const g = d.ground;
    // Texelzeile j ↔ z = cz0 + (j+.5)*res (v wächst mit +z). rotateX(+90°) bildet lokal +y auf +z ab.
    const geo = new THREE.PlaneGeometry(g.size, g.size);
    geo.rotateX(Math.PI / 2);
    const gm = new THREE.Mesh(geo, this._material(g.w, g.h, g.rgba));
    gm.position.set(g.cx0 + g.size / 2, 0.03, g.cz0 + g.size / 2);
    this._finish(gm);

    for (const f of d.faces) {
      const wA = f.w * f.res, hB = f.h * f.res;
      const pos = [], uv = [];
      const poly = f.poly;
      if (!poly) continue;
      const pts2 = poly.map((p) => {
        const dx = p[0] - f.origin[0], dy = p[1] - f.origin[1], dz = p[2] - f.origin[2];
        return new THREE.Vector2(dx * f.a[0] + dy * f.a[1] + dz * f.a[2], dx * f.b[0] + dy * f.b[1] + dz * f.b[2]);
      });
      const tris = THREE.ShapeUtils.triangulateShape(pts2.slice(), []);
      for (let i = 0; i < poly.length; i++) {
        pos.push(poly[i][0] + f.n[0] * 0.03, poly[i][1] + f.n[1] * 0.03, poly[i][2] + f.n[2] * 0.03);
        uv.push((pts2[i].x - f.minA) / wA, (pts2[i].y - f.minB) / hB);
      }
      const fg = new THREE.BufferGeometry();
      fg.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
      fg.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
      fg.setIndex(tris.flat());
      this._finish(new THREE.Mesh(fg, this._material(f.w, f.h, f.rgba)));
    }
  }

  dispose() {
    this.disposed = true;
    this._clear();
    this.scene.remove(this.group);
    if (this.worker) { this.worker.terminate(); this.worker = null; }
  }
}
