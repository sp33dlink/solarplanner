// Foto laden, Referenzlinien-Dialog, Boden-Mesh.
import * as THREE from 'three';

const MAX_EDGE = 2048;

export async function loadPhotoFile(file) {
  let src;
  let w;
  let h;
  if (typeof createImageBitmap === 'function') {
    try {
      src = await createImageBitmap(file);
      w = src.width;
      h = src.height;
    } catch (e) {
      src = null;
    }
  }
  if (!src) {
    const url = await new Promise((res, rej) => {
      const fr = new FileReader();
      fr.onload = () => res(fr.result);
      fr.onerror = () => rej(fr.error || new Error('Datei konnte nicht gelesen werden'));
      fr.readAsDataURL(file);
    });
    src = await new Promise((res, rej) => {
      const img = new Image();
      img.onload = () => res(img);
      img.onerror = () => rej(new Error('Bild konnte nicht geladen werden'));
      img.src = url;
    });
    w = src.naturalWidth;
    h = src.naturalHeight;
  }
  const k = Math.min(1, MAX_EDGE / Math.max(w, h));
  const pxWidth = Math.max(1, Math.round(w * k));
  const pxHeight = Math.max(1, Math.round(h * k));
  const c = document.createElement('canvas');
  c.width = pxWidth;
  c.height = pxHeight;
  const ctx = c.getContext('2d');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, pxWidth, pxHeight);
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(src, 0, 0, pxWidth, pxHeight);
  if (src.close) src.close();
  return { dataUrl: c.toDataURL('image/jpeg', 0.85), pxWidth, pxHeight };
}

// ---------------------------------------------------------------- Dialog

const CSS = `
.ph-overlay{position:fixed;inset:0;z-index:10000;background:rgba(0,0,0,.7);display:flex;align-items:center;justify-content:center;font-family:system-ui,-apple-system,Segoe UI,sans-serif}
.ph-dialog{width:min(1100px,94vw);height:min(820px,92vh);background:#1b1e24;color:#e6e8ec;border:1px solid #3a3f4a;border-radius:10px;display:flex;flex-direction:column;box-shadow:0 10px 40px rgba(0,0,0,.6);overflow:hidden}
.ph-head{padding:12px 16px;border-bottom:1px solid #2c313b}
.ph-title{font-size:16px;font-weight:600;color:#f5a623;margin-bottom:4px}
.ph-hint{font-size:13px;color:#a9afbb}
.ph-stage{flex:1;min-height:0;position:relative;background:#111318}
.ph-canvas{position:absolute;inset:0;width:100%;height:100%;display:block}
.ph-foot{padding:12px 16px;border-top:1px solid #2c313b;display:flex;flex-wrap:wrap;align-items:center;gap:14px}
.ph-field{display:flex;align-items:center;gap:8px;font-size:14px}
.ph-input{width:110px;padding:6px 8px;background:#12151a;color:#e6e8ec;border:1px solid #3a3f4a;border-radius:6px;font-size:14px}
.ph-input:focus{outline:none;border-color:#f5a623}
.ph-info{font-size:13px;color:#a9afbb;flex:1;min-width:200px}
.ph-info b{color:#f5a623;font-weight:600}
.ph-btn{padding:8px 16px;border-radius:6px;border:1px solid #3a3f4a;background:#2a2f39;color:#e6e8ec;font-size:14px;cursor:pointer}
.ph-btn:hover{background:#343a46}
.ph-btn.ph-primary{background:#f5a623;border-color:#f5a623;color:#1b1e24;font-weight:600}
.ph-btn.ph-primary:hover{background:#ffb83d}
.ph-btn:disabled{opacity:.4;cursor:not-allowed}
`;

function injectStyle() {
  if (document.getElementById('ph-style')) return;
  const s = document.createElement('style');
  s.id = 'ph-style';
  s.textContent = CSS;
  document.head.appendChild(s);
}

export function openReferenceDialog(photo) {
  injectStyle();
  return new Promise((resolve) => {
    const overlay = document.createElement('div');
    overlay.className = 'ph-overlay';
    overlay.innerHTML = `
      <div class="ph-dialog" role="dialog" aria-modal="true">
        <div class="ph-head">
          <div class="ph-title">Referenzlinie setzen</div>
          <div class="ph-hint">Ziehe eine Linie entlang einer bekannten Länge, z. B. Dachkante. Mausrad = Zoom, rechte Maustaste = verschieben</div>
        </div>
        <div class="ph-stage"><canvas class="ph-canvas"></canvas></div>
        <div class="ph-foot">
          <label class="ph-field">Länge in m <input class="ph-input" type="text" inputmode="decimal" placeholder="z. B. 12,5"></label>
          <div class="ph-info"></div>
          <button class="ph-btn ph-cancel" type="button">Abbrechen</button>
          <button class="ph-btn ph-primary ph-ok" type="button" disabled>Übernehmen</button>
        </div>
      </div>`;
    document.body.appendChild(overlay);
    const stage = overlay.querySelector('.ph-stage');
    const canvas = overlay.querySelector('.ph-canvas');
    const ctx = canvas.getContext('2d');
    const input = overlay.querySelector('.ph-input');
    const info = overlay.querySelector('.ph-info');
    const okBtn = overlay.querySelector('.ph-ok');
    const cancelBtn = overlay.querySelector('.ph-cancel');

    const img = new Image();
    let imgReady = false;
    const IW = photo.pxWidth;
    const IH = photo.pxHeight;

    let line = photo.refLine ? [[...photo.refLine[0]], [...photo.refLine[1]]] : null;
    if (photo.refLength) input.value = String(photo.refLength).replace('.', ',');

    // View-Transform: screen = off + img * scale (CSS-Pixel)
    let scale = 1;
    let offX = 0;
    let offY = 0;
    let cw = 1;
    let ch = 1;
    let fitted = false;

    function resize() {
      const dpr = window.devicePixelRatio || 1;
      const r = stage.getBoundingClientRect();
      const nw = Math.max(1, Math.floor(r.width));
      const nh = Math.max(1, Math.floor(r.height));
      if (nw === cw && nh === ch && fitted) return;
      cw = nw;
      ch = nh;
      canvas.width = Math.round(cw * dpr);
      canvas.height = Math.round(ch * dpr);
      if (!fitted) {
        scale = Math.min(cw / IW, ch / IH) * 0.98;
        offX = (cw - IW * scale) / 2;
        offY = (ch - IH * scale) / 2;
        fitted = true;
      }
      draw();
    }

    const toScreen = (p) => [offX + p[0] * scale, offY + p[1] * scale];
    const toImg = (sx, sy) => [(sx - offX) / scale, (sy - offY) / scale];
    const pxLen = () => (line ? Math.hypot(line[1][0] - line[0][0], line[1][1] - line[0][1]) : 0);
    const parseLen = () => {
      const v = parseFloat(input.value.trim().replace(',', '.'));
      return Number.isFinite(v) && v > 0 ? v : null;
    };

    function draw() {
      const dpr = window.devicePixelRatio || 1;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, cw, ch);
      ctx.imageSmoothingQuality = 'high';
      if (imgReady) ctx.drawImage(img, offX, offY, IW * scale, IH * scale);
      if (line) {
        const a = toScreen(line[0]);
        const b = toScreen(line[1]);
        ctx.lineCap = 'round';
        ctx.strokeStyle = 'rgba(0,0,0,.7)';
        ctx.lineWidth = 5;
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
        ctx.stroke();
        ctx.strokeStyle = '#f5a623';
        ctx.lineWidth = 2.5;
        ctx.beginPath();
        ctx.moveTo(a[0], a[1]);
        ctx.lineTo(b[0], b[1]);
        ctx.stroke();
        for (const p of [a, b]) {
          ctx.beginPath();
          ctx.arc(p[0], p[1], 7, 0, Math.PI * 2);
          ctx.fillStyle = '#1b1e24';
          ctx.fill();
          ctx.lineWidth = 2.5;
          ctx.strokeStyle = '#f5a623';
          ctx.stroke();
        }
      }
    }

    function updateInfo() {
      const pl = pxLen();
      const len = parseLen();
      const parts = [];
      parts.push(line ? `Linie: <b>${pl.toFixed(1)} px</b>` : 'Noch keine Linie gezogen');
      if (line && len && pl > 0) parts.push(`Maßstab: <b>${(len / pl).toFixed(4)} m/px</b>`);
      info.innerHTML = parts.join(' &nbsp;·&nbsp; ');
      okBtn.disabled = !(line && pl >= 2 && len);
    }

    // ---- Interaktion
    let drag = null; // {type:'pan'|'handle'|'new', ...}
    const HIT = 11;
    const local = (e) => {
      const r = canvas.getBoundingClientRect();
      return [e.clientX - r.left, e.clientY - r.top];
    };
    function handleAt(sx, sy) {
      if (!line) return -1;
      for (let i = 0; i < 2; i++) {
        const p = toScreen(line[i]);
        if (Math.hypot(p[0] - sx, p[1] - sy) <= HIT) return i;
      }
      return -1;
    }

    canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    canvas.addEventListener('pointerdown', (e) => {
      const [sx, sy] = local(e);
      canvas.setPointerCapture(e.pointerId);
      if (e.button === 1 || e.button === 2) {
        e.preventDefault();
        drag = { type: 'pan', sx, sy, offX, offY };
        canvas.style.cursor = 'grabbing';
      } else if (e.button === 0) {
        const hi = handleAt(sx, sy);
        if (hi >= 0) {
          drag = { type: 'handle', idx: hi };
        } else {
          const p = toImg(sx, sy);
          drag = { type: 'new', prev: line, start: p };
          line = [p, [...p]];
        }
      }
    });
    canvas.addEventListener('pointermove', (e) => {
      const [sx, sy] = local(e);
      if (!drag) {
        canvas.style.cursor = handleAt(sx, sy) >= 0 ? 'move' : 'crosshair';
        return;
      }
      if (drag.type === 'pan') {
        offX = drag.offX + (sx - drag.sx);
        offY = drag.offY + (sy - drag.sy);
      } else if (drag.type === 'handle') {
        line[drag.idx] = toImg(sx, sy);
      } else if (drag.type === 'new') {
        line[1] = toImg(sx, sy);
      }
      draw();
      updateInfo();
    });
    const endDrag = (e) => {
      if (!drag) return;
      if (drag.type === 'new' && pxLen() < 3) line = drag.prev; // Klick ohne Ziehen
      drag = null;
      canvas.style.cursor = 'crosshair';
      try {
        canvas.releasePointerCapture(e.pointerId);
      } catch (_) {}
      draw();
      updateInfo();
    };
    canvas.addEventListener('pointerup', endDrag);
    canvas.addEventListener('pointercancel', endDrag);
    canvas.addEventListener(
      'wheel',
      (e) => {
        e.preventDefault();
        const [sx, sy] = local(e);
        const f = Math.exp(-e.deltaY * 0.0015);
        const ns = Math.max(0.02, Math.min(60, scale * f));
        const k = ns / scale;
        offX = sx - (sx - offX) * k;
        offY = sy - (sy - offY) * k;
        scale = ns;
        draw();
      },
      { passive: false }
    );

    // ---- Abschluss
    let closed = false;
    function close(result) {
      if (closed) return;
      closed = true;
      document.removeEventListener('keydown', onKey, true);
      ro.disconnect();
      window.removeEventListener('resize', resize);
      overlay.remove();
      resolve(result);
    }
    function accept() {
      const len = parseLen();
      const pl = pxLen();
      if (!line || !len || pl < 2) return;
      close({ metersPerPx: len / pl, refLine: [[...line[0]], [...line[1]]], refLength: len });
    }
    function onKey(e) {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        close(null);
      } else if (e.key === 'Enter' && !okBtn.disabled) {
        e.preventDefault();
        e.stopPropagation();
        accept();
      }
    }
    document.addEventListener('keydown', onKey, true);
    okBtn.addEventListener('click', accept);
    cancelBtn.addEventListener('click', () => close(null));
    input.addEventListener('input', updateInfo);

    const ro = new ResizeObserver(resize);
    ro.observe(stage);
    window.addEventListener('resize', resize);

    img.onload = () => {
      imgReady = true;
      draw();
    };
    img.src = photo.dataUrl;
    canvas.style.cursor = 'crosshair';
    resize();
    updateInfo();
    input.focus();
  });
}

// ---------------------------------------------------------------- Mesh

export function buildPhotoMesh(photo) {
  if (!photo || !photo.visible || !photo.dataUrl) return null;
  const mpp = photo.metersPerPx || 0.05;
  const geo = new THREE.PlaneGeometry(photo.pxWidth * mpp, photo.pxHeight * mpp);
  const mat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 1,
    metalness: 0,
    transparent: true,
    opacity: photo.opacity ?? 0.9,
    depthWrite: false,
  });
  const tex = new THREE.TextureLoader().load(photo.dataUrl, () => {
    mat.needsUpdate = true;
  });
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = 8;
  mat.map = tex;
  const mesh = new THREE.Mesh(geo, mat);
  // YXZ: erst flach legen (x = -90°, Bild-Oben = -z = Norden), dann um die Welt-y-Achse drehen
  mesh.rotation.set(-Math.PI / 2, -(photo.rotation || 0) * (Math.PI / 180), 0, 'YXZ');
  mesh.position.set(photo.offsetX || 0, 0.02, photo.offsetZ || 0);
  mesh.receiveShadow = true;
  mesh.castShadow = false;
  mesh.renderOrder = 1;
  mesh.userData = { kind: 'photo' };
  mesh.raycast = () => {};
  return mesh;
}
