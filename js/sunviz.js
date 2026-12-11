// Sonnenbahnen, Sonne, DirectionalLight und Kompass.
import * as THREE from 'three';
import { sunVector, dayOfYear, monthColorHex, monthColorCSS, MONTHS, DEG } from './solar.js';

function noRaycast(root) {
  root.traverse((o) => {
    o.raycast = () => {};
  });
}

function makeTextSprite(text, { color = '#ffffff', height = 1, bold = true } = {}) {
  const fontPx = 64;
  const c = document.createElement('canvas');
  const ctx = c.getContext('2d');
  ctx.font = `${bold ? 'bold ' : ''}${fontPx}px sans-serif`;
  const w = Math.ceil(ctx.measureText(text).width) + 24;
  const h = fontPx + 24;
  c.width = w;
  c.height = h;
  ctx.font = `${bold ? 'bold ' : ''}${fontPx}px sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.lineJoin = 'round';
  ctx.lineWidth = 10;
  ctx.strokeStyle = 'rgba(0,0,0,0.65)';
  ctx.strokeText(text, w / 2, h / 2 + 2);
  ctx.fillStyle = color;
  ctx.fillText(text, w / 2, h / 2 + 2);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false, depthWrite: false, sizeAttenuation: true });
  const s = new THREE.Sprite(mat);
  s.scale.set((height * w) / h, height, 1);
  s.renderOrder = 10;
  return s;
}

function makeGlowTexture() {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const ctx = c.getContext('2d');
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.25, 'rgba(255,255,255,0.55)');
  g.addColorStop(0.6, 'rgba(255,255,255,0.12)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

export class SunViz {
  constructor(scene) {
    this.scene = scene;
    this.lat = 51;
    this.cx = 0;
    this.cz = 0;
    this.radius = 30;
    this.month = 5;
    this.hour = 12;
    this.visible = true;
    this.sunDir = [0, 1, 0];

    this.group = new THREE.Group();
    this.group.name = 'sunviz';
    scene.add(this.group);
    this.staticGroup = new THREE.Group(); // Bahnen, Labels, Kompass (wird neu gebaut)
    this.group.add(this.staticGroup);

    // Sonne
    this.sunMesh = new THREE.Mesh(new THREE.SphereGeometry(1, 24, 16), new THREE.MeshBasicMaterial({ color: 0xffdd33 }));
    this.glowTex = makeGlowTexture();
    this.glow = new THREE.Sprite(
      new THREE.SpriteMaterial({ map: this.glowTex, color: 0xffdd33, blending: THREE.AdditiveBlending, transparent: true, depthWrite: false, depthTest: true })
    );
    this.group.add(this.sunMesh, this.glow);

    // Licht
    const light = new THREE.DirectionalLight(0xffffff, 2.5);
    light.castShadow = true;
    light.shadow.mapSize.set(4096, 4096);
    light.shadow.bias = -0.0005;
    light.shadow.normalBias = 0.02;
    this.light = light;
    scene.add(light);
    scene.add(light.target);

    this._build();
    this.setTime(this.month, this.hour);
  }

  _disposeStatic() {
    const g = this.staticGroup;
    g.traverse((o) => {
      if (o.geometry && !o.userData.sharedGeo) o.geometry.dispose();
      if (o.material) {
        if (o.material.map) o.material.map.dispose();
        o.material.dispose();
      }
    });
    g.clear();
  }

  _build() {
    this._disposeStatic();
    const g = this.staticGroup;
    const R = this.radius;
    const c = new THREE.Vector3(this.cx, 0, this.cz);
    const dotGeo = new THREE.SphereGeometry(R * 0.004, 8, 6);
    const labelH = R * 0.035;
    const posOf = (d, k = 1) => new THREE.Vector3(c.x + d[0] * R * k, d[1] * R * k, c.z + d[2] * R * k);

    for (let m = 0; m < 12; m++) {
      const doy = dayOfYear(m, 21);
      const color = monthColorHex(m);
      const pts = [];
      for (let i = 0; i <= 240; i++) {
        const h = i * 0.1;
        const d = sunVector(this.lat, doy, h);
        if (d[1] >= 0) pts.push(posOf(d));
      }
      if (pts.length > 1) {
        const line = new THREE.Line(new THREE.BufferGeometry().setFromPoints(pts), new THREE.LineBasicMaterial({ color }));
        g.add(line);
      }
      const dotMat = new THREE.MeshBasicMaterial({ color });
      for (let h = 0; h <= 24; h++) {
        const d = sunVector(this.lat, doy, h);
        if (d[1] < 0) continue;
        const dot = new THREE.Mesh(dotGeo, dotMat);
        dot.userData.sharedGeo = true;
        dot.position.copy(posOf(d));
        g.add(dot);
      }
      // Monatslabels am Mittagspunkt
      let label = null;
      if (m === 5) label = '21. Jun';
      else if (m === 2) label = '21. ' + MONTHS[2] + '/Sep';
      else if (m === 11) label = '21. Dez';
      if (label) {
        const d = sunVector(this.lat, doy, 12);
        if (d[1] > 0) {
          const s = makeTextSprite(label, { color: monthColorCSS(m), height: labelH });
          const p = posOf(d, 1.0);
          p.y += labelH * 1.1;
          s.position.copy(p);
          g.add(s);
        }
      }
    }
    // Uhrzeiten entlang der Juni-Bahn
    const doyJun = dayOfYear(5, 21);
    for (let h = 6; h <= 18; h++) {
      const d = sunVector(this.lat, doyJun, h);
      if (d[1] < 0.02) continue;
      const s = makeTextSprite(String(h), { color: '#ffffff', height: labelH * 0.7, bold: false });
      s.position.copy(posOf(d, 1.045));
      g.add(s);
    }

    // Kompass
    const ring = new THREE.Mesh(
      new THREE.RingGeometry(R * 0.996, R, 128),
      new THREE.MeshBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55, side: THREE.DoubleSide, depthWrite: false })
    );
    ring.rotation.x = -Math.PI / 2;
    ring.position.set(c.x, 0.03, c.z);
    g.add(ring);
    const dirs = [
      ['N', [0, 0, -1], '#ff4d4d'],
      ['O', [1, 0, 0], '#ffffff'],
      ['S', [0, 0, 1], '#ffffff'],
      ['W', [-1, 0, 0], '#ffffff'],
    ];
    for (const [t, d, col] of dirs) {
      const s = makeTextSprite(t, { color: col, height: t === 'N' ? labelH * 1.5 : labelH * 1.1 });
      s.position.set(c.x + d[0] * R * 1.07, 0.1, c.z + d[2] * R * 1.07);
      g.add(s);
    }

    noRaycast(this.group);
    this.group.visible = this.visible;
    this._applySun();
  }

  _applySun() {
    const R = this.radius;
    const d = sunVector(this.lat, dayOfYear(this.month, 21), this.hour);
    this.sunDir = d;
    const up = d[1];
    const col = monthColorHex(this.month);
    this.sunMesh.material.color.setHex(col);
    this.glow.material.color.setHex(col);
    this.sunMesh.scale.setScalar(R * 0.035);
    this.glow.scale.setScalar(R * 0.2);
    this.sunMesh.position.set(this.cx + d[0] * R, d[1] * R, this.cz + d[2] * R);
    this.glow.position.copy(this.sunMesh.position);
    const above = up > 0;
    this.sunMesh.visible = this.glow.visible = above;

    // Licht
    const L = this.light;
    L.position.set(this.cx + d[0] * R * 1.2, d[1] * R * 1.2, this.cz + d[2] * R * 1.2);
    L.target.position.set(this.cx, 0, this.cz);
    L.target.updateMatrixWorld();
    // Flache Sonne beleuchtet waagrechte Flächen kaum – die Szene würde im Winter dunkel. Darum wird die Sonne
    // bei niedrigem Stand verstärkt (bezogen auf Sommer-Mittag, sin h ≈ 0,9; gedämpft und gedeckelt, damit
    // sonnenseitige Wände und Dächer nicht ausbrennen). Schatten bekommen davon nichts ab und bleiben dunkel.
    const boost = Math.min(2.5, Math.pow(0.9 / Math.max(up, 0.05), 0.75));
    L.intensity = 2.5 * Math.max(0, Math.min(1, up / 0.12)) * Math.max(1, boost);
    const cam = L.shadow.camera;
    const e = R * 0.8;
    cam.left = -e;
    cam.right = e;
    cam.top = e;
    cam.bottom = -e;
    cam.near = 0.5;
    cam.far = R * 3;
    cam.updateProjectionMatrix();
  }

  setLatitude(lat) {
    this.lat = lat;
    this._build();
  }

  setCenter(x, z, radius) {
    this.cx = x;
    this.cz = z;
    this.radius = radius;
    this._build();
  }

  setVisible(v) {
    this.visible = !!v;
    this.group.visible = this.visible;
  }

  setTime(month, hour) {
    this.month = month;
    this.hour = hour;
    this._applySun();
  }

  setShadows(on) {
    this.light.castShadow = !!on;
  }

  getSunDir() {
    return [this.sunDir[0], this.sunDir[1], this.sunDir[2]];
  }
}
