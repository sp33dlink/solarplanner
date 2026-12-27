// Solarplaner 3D – UI (Sidebar, Toolbar, Ergebnisse, Auswahl-Panel)
import { VERSION, latestVersion, isNewer, refreshCache } from './version.js';
import { MONTHS, monthColorCSS, shadeColorCSS, declColorCSS } from './solar.js';

const MONTH_FULL = ['Januar', 'Februar', 'März', 'April', 'Mai', 'Juni', 'Juli', 'August', 'September', 'Oktober', 'November', 'Dezember'];
const ROOF_LABEL = { flat: 'Flachdach', gable: 'Satteldach', mono: 'Pultdach (schräg)', hip: 'Walmdach', free: 'Freiform' };
const ROOF_SHORT = { flat: 'Flach', gable: 'Sattel', mono: 'Pult', hip: 'Walm', free: 'Freiform' };

const HINTS = {
  select: 'Ziehen = Ansicht verschieben · Strg/Cmd+Ziehen = drehen/neigen · Objekt ziehen = verschieben · Shift = Mehrfachauswahl · Entf = löschen · R = Hoch/Quer',
  placeModule: 'Klick auf eine Dachfläche setzt ein Modul · Esc = beenden · Ziehen = Ansicht verschieben',
  fillFace: 'Klick auf eine Dachfläche füllt sie mit Modulen · Ziehen = Ansicht verschieben',
  drawRoofRect: '3 Klicks: Ecke 1, Ecke 2 (Traufkante), dann Breite · Esc = abbrechen · Ziehen = Ansicht verschieben',
  drawRoofPoly: 'Punkte klicken · Doppelklick, Enter oder Klick auf ersten Punkt = fertig · Esc = abbrechen · Ziehen = Ansicht verschieben',
  placeTree: 'Klick auf den Boden setzt einen Baum · Ziehen = Ansicht verschieben',
};

const ICONS = {
  select: '<svg viewBox="0 0 24 24"><path d="M5 3l14 8-6 2-2 6z"/></svg>',
  module: '<svg viewBox="0 0 24 24"><rect x="4" y="3" width="16" height="18" rx="1"/><path d="M4 9h16M4 15h16M12 3v18"/></svg>',
  fill: '<svg viewBox="0 0 24 24"><rect x="3" y="3" width="18" height="18" rx="1"/><path d="M3 9h18M3 15h18M9 3v18M15 3v18"/></svg>',
  cam3d: '<svg viewBox="0 0 24 24"><path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z"/><path d="M12 12l8-4.5M12 12v9M12 12L4 7.5"/></svg>',
  top: '<svg viewBox="0 0 24 24"><rect x="4" y="4" width="16" height="16" rx="1"/><path d="M4 12h16M12 4v16"/></svg>',
  heat: '<svg viewBox="0 0 24 24"><path d="M12 3c3 4 6 6 6 10a6 6 0 0 1-12 0c0-2 1-3 2-4 .5 1 1 1.5 2 1.5C10 8 11 5 12 3z"/></svg>',
  sun: '<svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3M5 5l2 2M17 17l2 2M19 5l-2 2M7 17l-2 2"/></svg>',
};

const $ = (s, r = document) => r.querySelector(s);
function el(tag, attrs, ...kids) {
  const e = document.createElement(tag);
  if (attrs) for (const k in attrs) {
    const v = attrs[k];
    if (v == null || v === false) continue;
    if (k === 'class') e.className = v;
    else if (k === 'html') e.innerHTML = v;
    else if (k === 'text') e.textContent = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else e.setAttribute(k, v === true ? '' : v);
  }
  for (const c of kids.flat()) if (c != null) e.append(c.nodeType ? c : document.createTextNode(c));
  return e;
}
const fmt = (n, d = 0) => (Number.isFinite(n) ? n : 0).toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
const pad = n => String(n).padStart(2, '0');
function hhmm(h) { const t = Math.round(h * 60); return pad(Math.floor(t / 60) % 24) + ':' + pad(t % 60); }
function azName(a) {
  const names = ['Nord', 'Nordost', 'Ost', 'Südost', 'Süd', 'Südwest', 'West', 'Nordwest'];
  const i = Math.round((((a % 360) + 360) % 360) / 45) % 8;
  return `${fmt(a, 0)}° = ${names[i]}`;
}
const NO_STATE_FN = () => {};

// Eigener Bestätigungsdialog (statt window.confirm, das in eingebetteten Browsern unterdrückt sein kann).
export function confirmDialog(message, { okLabel = 'OK', cancelLabel = 'Abbrechen', danger = false, title = '' } = {}) {
  return new Promise((resolve) => {
    const prevFocus = document.activeElement;
    const ok = el('button', { class: 'btn ' + (danger ? 'danger-solid' : 'primary'), type: 'button', text: okLabel });
    const cancel = el('button', { class: 'btn', type: 'button', text: cancelLabel });
    const box = el('div', { class: 'dlg', role: 'alertdialog', 'aria-modal': 'true' },
      title ? el('div', { class: 'dlg-title', text: title }) : null,
      el('div', { class: 'dlg-msg', text: message }),
      el('div', { class: 'dlg-actions' }, cancel, ok));
    const overlay = el('div', { class: 'dlg-overlay' }, box);
    const close = (v) => {
      window.removeEventListener('keydown', onKey, true);
      overlay.remove();
      if (prevFocus && prevFocus.focus) prevFocus.focus();
      resolve(v);
    };
    const onKey = (e) => {
      // Tastenkürzler der App blockieren, solange der Dialog offen ist
      e.stopPropagation();
      if (e.key === 'Escape') { e.preventDefault(); close(false); }
      else if (e.key === 'Enter') { e.preventDefault(); close(document.activeElement !== cancel); }
      else if (e.key === 'Tab') { e.preventDefault(); (document.activeElement === ok ? cancel : ok).focus(); }
    };
    ok.addEventListener('click', () => close(true));
    cancel.addEventListener('click', () => close(false));
    overlay.addEventListener('pointerdown', (e) => { if (e.target === overlay) close(false); });
    window.addEventListener('keydown', onKey, true);
    document.body.append(overlay);
    (danger ? cancel : ok).focus();
  });
}

export function initUI(app) {
  const refreshers = [];          // fns(state)
  const left = $('#sidebar-left');
  const get = () => app.state;

  // ---------- generic builders ----------
  function numField(label, unit, o, read, commit, container) {
    const input = el('input', { type: 'number', min: o.min, max: o.max, step: o.step ?? 'any' });
    const labelEl = el('label', { text: label });
    const row = el('div', { class: 'row' }, labelEl, el('div', { class: 'ctl' }, input, el('span', { class: 'unit', text: unit || '' })));
    input.addEventListener('change', () => {
      const v = parseFloat(input.value);
      if (Number.isNaN(v)) { const cur = read(get()); if (cur != null) input.value = cur; return; }
      commit(v);
    });
    refreshers.push(s => {
      if (document.activeElement === input) return;
      const v = read(s);
      if (v != null && v !== '') input.value = Math.round(v * 10000) / 10000;
    });
    container.append(row);
    return { row, input, labelEl };
  }
  function seg(options, read, commit, cls = '') {
    const wrap = el('div', { class: 'seg ' + cls });
    const btns = options.map(([val, text]) => {
      const b = el('button', { type: 'button', text, 'data-val': val, onclick: () => { set(val); commit(val); } });
      wrap.append(b); return b;
    });
    const set = v => btns.forEach(b => b.classList.toggle('active', b.dataset.val === v));
    refreshers.push(s => set(read(s)));
    return { wrap, set, btns };
  }
  function checkField(label, read, commit, container) {
    const input = el('input', { type: 'checkbox' });
    input.addEventListener('change', () => commit(input.checked));
    const row = el('div', { class: 'row' }, el('label', { text: label }), el('div', { class: 'ctl' }, input));
    refreshers.push(s => { input.checked = !!read(s); });
    container.append(row);
    return { row, input };
  }
  function section(num, title, open) {
    const body = el('div', { class: 'sec-body' });
    const head = el('button', { class: 'sec-head', type: 'button' },
      el('span', { class: 'sec-num', text: num }), el('span', { class: 'sec-title', text: title }), el('span', { class: 'sec-chev', text: '›' }));
    const sec = el('div', { class: 'section' + (open ? ' open' : '') }, head, body);
    head.addEventListener('click', () => sec.classList.toggle('open'));
    left.append(sec);
    body.sec = sec; body.titleEl = head.querySelector('.sec-title');
    return body;
  }
  const btn = (text, cls, onclick, attrs) => el('button', { type: 'button', class: 'btn ' + (cls || ''), text, onclick, ...attrs });
  const modeBtns = [];  // sidebar buttons that start a mode
  function modeBtn(text, mode, cls = '') {
    const b = btn(text, cls, () => app.setMode(mode));
    b.dataset.mode = mode; modeBtns.push(b); return b;
  }

  // ---------- 1. Standort & Klima ----------
  // Zwei Wege: Adresse (Suche → Klimadaten automatisch) oder Manuell (Lat/Lng/Jahressumme, Profil Mittel Deutschland)
  let climateStatus = { state: 'idle', message: '' };
  let renderClimate = () => {};
  {
    const b = section(1, 'Standort & Klima', true);
    const up = k => v => app.updateSite({ [k]: v });

    const mode = seg([['address', 'Adresse'], ['manual', 'Manuell']], s => s.site.locMode || 'address', v => app.setLocMode(v));
    b.append(el('div', { class: 'loc-mode' }, mode.wrap));
    const addrWrap = el('div', { class: 'loc-address' });
    const manWrap = el('div', { class: 'loc-manual' });
    b.append(addrWrap, manWrap);
    refreshers.push(s => {
      const manual = s.site.locMode === 'manual';
      addrWrap.hidden = manual; manWrap.hidden = !manual;
    });

    // --- Adresse: Suche + Trefferliste
    const q = el('input', { type: 'text', class: 'place-input', placeholder: 'Adresse oder Ort', autocomplete: 'off', spellcheck: 'false' });
    const goBtn = el('button', { type: 'button', class: 'btn place-go', text: 'Suchen' });
    const hitsEl = el('div', { class: 'place-hits', hidden: true });
    let searchSeq = 0;
    const closeHits = () => { hitsEl.hidden = true; hitsEl.replaceChildren(); };
    const showMsg = (text, err) => { hitsEl.hidden = false; hitsEl.replaceChildren(el('div', { class: 'place-msg' + (err ? ' err' : ''), text })); };
    async function doSearch() {
      const text = q.value.trim();
      if (!text || goBtn.disabled) return;
      const my = ++searchSeq;
      goBtn.disabled = true; goBtn.textContent = 'Suche…';
      try {
        const hits = (await app.searchPlace(text)) || [];
        if (my !== searchSeq) return;
        if (!hits.length) { showMsg('Keine Treffer', false); return; }
        hitsEl.hidden = false;
        hitsEl.replaceChildren(...hits.slice(0, 5).map(h => el('button', {
          type: 'button', class: 'place-hit', text: h.label, title: h.label,
          onclick: () => { closeHits(); q.value = ''; app.setPlace(h); },
        })));
      } catch (err) {
        if (my === searchSeq) showMsg((err && err.message) || 'Suche fehlgeschlagen', true);
      } finally {
        goBtn.disabled = false; goBtn.textContent = 'Suchen';
      }
    }
    goBtn.addEventListener('click', doSearch);
    q.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); doSearch(); }
      else if (e.key === 'Escape') { e.preventDefault(); searchSeq++; closeHits(); }
      e.stopPropagation();   // Tastenkürzel der App nicht auslösen
    });
    q.addEventListener('input', () => { searchSeq++; closeHits(); goBtn.disabled = false; goBtn.textContent = 'Suchen'; });
    addrWrap.append(el('div', { class: 'place-search' }, q, goBtn), hitsEl);

    // --- Adresse: Ergebnis (Ort + Klimadiagramm als Bestätigung)
    const box = el('div', { class: 'climate-box' });
    addrWrap.append(box);
    const coordText = site => `${fmt(Math.abs(site.lat), 4)}° ${site.lat >= 0 ? 'N' : 'S'} · ${fmt(Math.abs(site.lon), 4)}° ${site.lon >= 0 ? 'O' : 'W'}`;
    let lastState = null;
    renderClimate = (s) => {
      s = s || lastState || get();
      if (!s) return;
      lastState = s;
      const site = s.site, c = site.climate;
      const st = climateStatus || { state: 'idle' };
      const hasData = c && Array.isArray(c.ghi) && c.ghi.length === 12;
      const kids = [];
      if (site.place || hasData) {
        kids.push(el('div', { class: 'place-cur', text: '📍 ' + (site.place || coordText(site)), title: coordText(site) }));
      }
      if (st.state === 'loading') {
        kids.push(el('div', { class: 'climate-load' }, el('span', { class: 'spinner' }), el('span', { text: 'Klimadaten werden geladen…' })));
      } else if (st.state === 'error') {
        kids.push(el('div', { class: 'climate-err', text: st.message || 'Klimadaten konnten nicht geladen werden' }));
        kids.push(el('div', { class: 'climate-actions' },
          el('button', { type: 'button', class: 'linkbtn', text: 'Erneut versuchen', onclick: () => app.loadClimate() }),
          el('button', { type: 'button', class: 'linkbtn', text: 'Manuell eingeben', onclick: () => app.setLocMode('manual') })));
      } else if (hasData) {
        kids.push(el('div', { class: 'climate-head' },
          el('span', { class: 'climate-src', text: c.sourceLabel || 'Klimadaten' }),
          el('b', { text: `${fmt(c.annual, 0)} kWh/m²·a` })));
        const mx = Math.max(...c.ghi, 1);
        const bars = el('div', { class: 'climate-bars' });
        const labels = el('div', { class: 'climate-bars labels' });
        for (let m = 0; m < 12; m++) {
          const d = c.diffuse ? c.diffuse[m] : null, t = c.temp ? c.temp[m] : null;
          const tip = `${MONTHS[m]}: ${fmt(c.ghi[m], 0)} kWh/m²` + (d != null ? ` · Diffus ${fmt(d * 100, 0)} %` : '') + (t != null ? ` · ${fmt(t, 1)} °C` : '');
          bars.append(el('div', { class: 'climate-col', title: tip },
            el('div', { class: 'climate-bar', style: `height:${Math.max(2, Math.round(c.ghi[m] / mx * 36))}px;background:${monthColorCSS(m)}` })));
          labels.append(el('span', { text: MONTHS[m][0], title: tip }));
        }
        kids.push(bars, labels);
        if (c.note) kids.push(el('div', { class: 'climate-note', text: c.note }));
      } else {
        kids.push(el('div', { class: 'climate-note first', text: 'Adresse suchen – die Klimadaten für den Ort werden automatisch geladen.' }));
      }
      box.replaceChildren(...kids);
    };
    refreshers.push(s => renderClimate(s));

    // --- Manuell: Koordinaten + Jahressumme, grobes Klimamodell
    numField('Breitengrad', '°', { min: -66, max: 66, step: 0.01 }, s => s.site.lat, up('lat'), manWrap);
    numField('Längengrad', '°', { min: -180, max: 180, step: 0.01 }, s => s.site.lon, up('lon'), manWrap);
    numField('Globalstrahlung', 'kWh/m²a', { min: 300, max: 2800, step: 10 }, s => s.site.annualGHI, up('annualGHI'), manWrap);
    manWrap.append(el('div', { class: 'helper', text: 'Monatsverteilung & Temperatur: Mittel Deutschland' }));
    b.append(el('div', { class: 'loc-sep' }));

    numField('Systemverluste', '%', { min: 0, max: 60, step: 0.5 }, s => s.site.lossPct, up('lossPct'), b);
    numField('Temperaturkoeff.', '%/K', { min: -1, max: 0, step: 0.01 }, s => s.site.tempCoeff, up('tempCoeff'), b);
    b.append(el('div', { class: 'helper', text: 'Datenblatt, typ. −0,30 bis −0,40', title: 'Leistungsverlust je Grad Zelltemperatur über 25 °C. Die Systemverluste enthalten die Temperatur nicht (wie bei PVGIS).' }));
    numField('Albedo', '', { min: 0, max: 1, step: 0.05 }, s => s.site.albedo, up('albedo'), b);
    const sel = el('select', null, el('option', { value: 'bypass', text: 'Halbzellen' }), el('option', { value: 'fullcell', text: 'Vollzellen' }), el('option', { value: 'linear', text: 'Linear' }));
    sel.addEventListener('change', () => app.updateSite({ model: sel.value }));
    refreshers.push(s => { sel.value = s.site.model; });
    b.append(el('div', { class: 'row' }, el('label', { text: 'Teilverschattung' }), el('div', { class: 'ctl' }, sel)));
  }

  // ---------- 2. Foto ----------
  const photoCtl = [];
  {
    const b = section(2, 'Foto (optional)', false);
    const file = el('input', { type: 'file', accept: 'image/*', hidden: true });
    file.addEventListener('change', () => { if (file.files[0]) app.photoUpload(file.files[0]); file.value = ''; });
    b.append(file, btn('Foto laden…', '', () => file.click()));
    const refBtn = btn('Referenzlinie setzen', '', () => app.photoReference());
    b.append(refBtn); photoCtl.push(refBtn);
    const up = k => v => app.updatePhoto({ [k]: v });
    const rd = k => s => s.photo ? s.photo[k] : null;
    const add = f => { photoCtl.push(f.input); return f; };
    // opacity slider
    const op = el('input', { type: 'range', min: 0, max: 1, step: 0.05 });
    op.addEventListener('input', () => app.updatePhoto({ opacity: parseFloat(op.value) }));
    refreshers.push(s => { if (s.photo && document.activeElement !== op) op.value = s.photo.opacity; });
    b.append(el('div', { class: 'row' }, el('label', { text: 'Deckkraft' }), el('div', { class: 'ctl' }, op)));
    photoCtl.push(op);
    add(numField('Drehung', '°', { step: 0.5 }, rd('rotation'), up('rotation'), b));
    add(numField('Versatz X', 'm', { step: 0.1 }, rd('offsetX'), up('offsetX'), b));
    add(numField('Versatz Z', 'm', { step: 0.1 }, rd('offsetZ'), up('offsetZ'), b));
    add(numField('Maßstab', 'm/px', { min: 0.0001, step: 0.001 }, rd('metersPerPx'), up('metersPerPx'), b));
    const vis = checkField('Sichtbar', s => s.photo && s.photo.visible, up('visible'), b);
    photoCtl.push(vis.input);
    const rm = btn('Foto entfernen', 'danger', () => app.removePhoto());
    b.append(rm); photoCtl.push(rm);
    refreshers.push(s => photoCtl.forEach(c => { c.disabled = !s.photo; }));
  }

  // ---------- 3. Dach ----------
  let roofSec;
  let roofListEl, roofBtns = {};
  let curRoof = null;   // ausgewähltes Dach (Snapshot) oder null
  const roofNow = s => (curRoof && (s.roofs || []).find(r => r.id === curRoof.id)) || null;
  {
    const b = section(3, 'Dach', true);
    const banner = el('div', { class: 'edit-banner' });
    b.append(banner);
    const rd = k => s => { const r = roofNow(s); return r ? r[k] : s.roofDefaults[k]; };
    const up = k => v => { const r = roofNow(get()); if (r) app.updateRoof(r.id, { [k]: v }); else app.updateRoofDefaults({ [k]: v }); };
    const type = seg(Object.keys(ROOF_SHORT).map(k => [k, ROOF_SHORT[k]]), s => rd('type')(s), v => up('type')(v), 'wrap');
    b.append(type.wrap);
    const len = numField('Länge', 'm', { min: 1, step: 0.1 }, rd('length'), up('length'), b);
    const wid = numField('Breite', 'm', { min: 1, step: 0.1 }, rd('width'), up('width'), b);
    numField('Traufhöhe', 'm', { min: 0, step: 0.1 }, rd('eaveHeight'), up('eaveHeight'), b);
    numField('Neigung', '°', { min: 0, max: 80, step: 1 }, rd('pitch'), up('pitch'), b);
    // Walmlänge: kürzer als die halbe Breite → Krüppelwalm (gleiche Neigung wie das Hauptdach)
    const hipFull = s => { const r = roofNow(s) || s.roofDefaults; return Math.min(r.length, r.width) / 2; };
    const hipF = numField('Walmlänge', 'm', { min: 0, step: 0.1 }, s => rd('hipRun')(s) ?? hipFull(s), up('hipRun'), b);
    hipF.labelEl.title = 'Waagrecht vom Giebel bis zum Firstende (Draufsicht). Kleiner als die halbe Breite = Krüppelwalm, 0 = Satteldach.';
    const az = numField('Azimut Vorderseite', '°', { min: 0, max: 360, step: 1 }, rd('azimuth'), up('azimuth'), b);
    const helper = el('div', { class: 'helper' });
    b.append(helper);
    // Bearbeiten-Knöpfe (nur bei ausgewähltem Dach)
    const editBox = el('div', { class: 'edit-box' });
    const rotL = btn('⟲ 15°', '', () => { const r = roofNow(get()); if (r) app.rotateRoof(r.id, -15); });
    const rotR = btn('⟳ 15°', '', () => { const r = roofNow(get()); if (r) app.rotateRoof(r.id, 15); });
    const delB = btn('Löschen', 'danger', () => { const r = roofNow(get()); if (r) app.deleteRoof(r.id); });
    const clrB = btn('Auswahl aufheben', '', () => { if (app.clearSelection) app.clearSelection(); else app.selectRoof(null); });
    editBox.append(el('div', { class: 'btn-row' }, rotL, rotR), el('div', { class: 'helper', style: 'margin:0 0 4px', text: 'Q/E = drehen (Shift = 15°)' }),
      el('div', { class: 'btn-row' }, delB, clrB));
    b.append(editBox);
    const rect = modeBtn('Grundriss aufziehen (3 Klicks)', 'drawRoofRect');
    const center = btn('In Mitte einfügen', '', () => app.addRoofCenter());
    const poly = modeBtn('Polygon zeichnen', 'drawRoofPoly');
    const createBox = el('div', { class: 'create-box' }, el('div', { class: 'btn-row' }, rect, center), poly);
    b.append(createBox);
    refreshers.push(s => {
      const r = roofNow(s);
      if (curRoof && !r) curRoof = null;
      const sel = !!r;
      const t = rd('type')(s);
      const free = t === 'free';
      banner.textContent = '';
      banner.append(el('b', { text: sel ? 'Ausgewähltes Dach bearbeiten' : 'Neues Dach' }),
        el('span', { text: sel ? roofLabel(r) : 'Vorlage für neue Dächer' }));
      banner.classList.toggle('editing', sel);
      b.titleEl.textContent = sel ? 'Dach · bearbeiten' : 'Dach';
      type.btns.forEach(bt => {
        const v = bt.dataset.val;
        bt.disabled = sel && (free ? v !== 'free' : v === 'free');
      });
      type.set(t);
      len.row.hidden = wid.row.hidden = free;
      hipF.row.hidden = t !== 'hip';
      editBox.hidden = !sel;
      createBox.hidden = sel;
      rect.hidden = center.hidden = free;
      poly.hidden = !free;
      az.labelEl.textContent = free ? 'Fallrichtung (Azimut)' : 'Azimut Vorderseite';
      helper.textContent = azName(rd('azimuth')(s));
    });
    roofListEl = el('div', { class: 'list' });
    b.append(roofListEl);
    roofSec = b.sec;
  }

  let refillEl;
  // ---------- 4. Module ----------
  {
    const b = section(4, 'Module', true);
    refillEl = el('div', { class: 'edit-banner editing', hidden: true });
    b.append(refillEl);
    const upT = k => v => app.updateModuleType({ [k]: v });
    numField('Länge', 'm', { min: 0.1, step: 0.01 }, s => s.moduleType.length, upT('length'), b);
    numField('Breite', 'm', { min: 0.1, step: 0.01 }, s => s.moduleType.width, upT('width'), b);
    numField('Leistung', 'kWp', { min: 0.05, step: 0.005 }, s => s.moduleType.kwp, upT('kwp'), b);
    b.append(el('div', { class: 'subhead', text: 'Anordnung' }));
    const or = seg([['portrait', 'Hoch'], ['landscape', 'Quer']], s => s.moduleDefaults.orient, v => app.updateModuleDefaults({ orient: v }));
    b.append(el('div', { class: 'row' }, el('label', { text: 'Ausrichtung' }), el('div', { class: 'ctl', style: 'width:150px' }, or.wrap)));
    or.wrap.style.width = '100%';
    const upD = k => v => app.updateModuleDefaults({ [k]: v });
    const rd = k => s => s.moduleDefaults[k];
    numField('Aufständerung Neigung', '°', { min: 0, max: 90, step: 1 }, rd('tiltFlat'), upD('tiltFlat'), b);
    numField('Aufständerung Azimut', '°', { min: 0, max: 360, step: 1 }, rd('azimuthFlat'), upD('azimuthFlat'), b);
    const h = el('div', { class: 'helper' }); b.append(h);
    refreshers.push(s => { h.textContent = azName(s.moduleDefaults.azimuthFlat) + ' (Flachdach)'; });
    numField('Randabstand', 'm', { min: 0, step: 0.05 }, rd('margin'), upD('margin'), b);
    numField('Modulabstand', 'm', { min: 0, step: 0.01 }, rd('gap'), upD('gap'), b);
    numField('Reihenabstand', 'm', { min: 0, step: 0.05 }, rd('rowGap'), upD('rowGap'), b);
    b.append(modeBtn('Modul setzen (M)', 'placeModule', 'primary'), modeBtn('Dachfläche füllen (F)', 'fillFace'),
      btn('Alle Module löschen', 'danger', async () => { if (await confirmDialog('Alle Module werden entfernt. Mit Strg/Cmd+Z lässt sich das rückgängig machen.', { title: 'Alle Module löschen?', okLabel: 'Löschen', danger: true })) app.clearModules(); }));
  }

  // ---------- 5. Verschattung ----------
  let obsListEl;
  {
    const b = section(5, 'Verschattung', false);
    const up = k => v => app.updateObstacleDefaults({ [k]: v });
    b.append(el('div', { class: 'subhead', text: 'Baum' }));
    numField('Baumhöhe', 'm', { min: 0.5, step: 0.5 }, s => s.obstacleDefaults.treeHeight, up('treeHeight'), b);
    numField('Kronenradius', 'm', { min: 0.2, step: 0.1 }, s => s.obstacleDefaults.crownRadius, up('crownRadius'), b);
    b.append(modeBtn('Baum setzen', 'placeTree'));
    obsListEl = el('div', { class: 'list' });
    b.append(obsListEl);
  }

  let liveEl;
  // ---------- Sonne-Panel (schwebend im Viewport) ----------
  let playBtn, playing = false;
  const sunPanel = el('div', { id: 'sun-panel' });
  const sunBody = el('div', { class: 'sp-body' });
  {
    const head = el('button', { type: 'button', class: 'sp-head' }, el('span', { class: 'sp-icon', html: ICONS.sun }), el('span', { class: 'sp-title', text: 'Sonne & Liveertrag' }), el('span', { class: 'sp-chev', text: '›' }));
    head.addEventListener('click', () => sunPanel.classList.toggle('collapsed'));
    sunPanel.append(head, sunBody);
    $('#viewport').append(sunPanel);
    const b = sunBody;
    liveEl = el('div', { class: 'sp-live' });
    b.append(liveEl);
    const uv = k => v => app.updateView({ [k]: v });
    const sw = (label, read, commit) => {
      const input = el('input', { type: 'checkbox' });
      input.addEventListener('change', () => commit(input.checked));
      refreshers.push(s => { input.checked = !!read(s); });
      return el('label', { class: 'sp-switch' }, input, el('i'), el('span', { text: label }));
    };
    // Schatten oder Heatmap: Umschalter wie bei der Dachform
    const view = seg([['shadows', 'Schatten'], ['heatmap', 'Heatmap']], s => s.view.heatmap ? 'heatmap' : 'shadows',
      v => { const heat = v === 'heatmap'; setLegend(get(), heat); app.updateView({ heatmap: heat }); }, 'sp-seg');
    b.append(el('div', { class: 'sp-switches' }, sw('Sonne', s => s.view.showSun, uv('showSun')), view.wrap));
    // Zeilen Monat/Uhrzeit: vorne der Wert, bei Heatmap davor ein Haken (ganzes Jahr / ganzer Tag)
    const effYear = s => !!s.view.heatmap && s.view.allYear !== false;
    const effDay = s => !!s.view.heatmap && !!s.view.allDay;
    const chk = (key, def, read) => {
      const c = el('input', { type: 'checkbox', class: 'sp-chk' });
      c.addEventListener('change', () => app.updateView({ [key]: c.checked }));
      c.addEventListener('keydown', e => e.stopPropagation());   // Tastenkürzel der App nicht auslösen
      refreshers.push(s => { c.checked = read(s); c.hidden = !s.view.heatmap; });
      return c;
    };
    const mSl = el('input', { type: 'range', min: 0, max: 11, step: 1 });
    const mLab = el('span', { class: 'sp-val' });
    mSl.addEventListener('input', () => { mLab.textContent = MONTH_FULL[+mSl.value]; app.updateView({ month: parseInt(mSl.value, 10) }); });
    mSl.addEventListener('change', () => app.scrubEnd());
    const mChk = chk('allYear', true, s => s.view.allYear !== false);
    refreshers.push(s => {
      const all = effYear(s);
      mSl.value = s.view.month; mSl.hidden = all;
      mLab.textContent = all ? 'ganzes Jahr' : MONTH_FULL[s.view.month];
    });
    b.append(el('div', { class: 'sp-row' }, mChk, mLab, mSl));
    const hSl = el('input', { type: 'range', min: 4, max: 22, step: 0.25 });
    const hLab = el('span', { class: 'sp-val' });
    hSl.addEventListener('input', () => { hLab.textContent = hhmm(+hSl.value); app.updateView({ hour: parseFloat(hSl.value) }); });
    hSl.addEventListener('change', () => app.scrubEnd());
    const hChk = chk('allDay', false, s => !!s.view.allDay);
    refreshers.push(s => {
      const all = effDay(s);
      hSl.value = s.view.hour; hSl.hidden = all;
      hLab.textContent = all ? 'ganzer Tag' : hhmm(s.view.hour);
    });
    b.append(el('div', { class: 'sp-row' }, hChk, hLab, hSl));
    playBtn = btn('Tag abspielen', '', () => { playing = !playing; setPlayText(); app.playDay(playing); });
    refreshers.push(s => { playBtn.hidden = effDay(s); });
    b.append(playBtn);
    const legend = el('div', { class: 'legend' });
    MONTHS.forEach((m, i) => legend.append(el('div', { text: m[0], title: MONTH_FULL[i], style: `background:${monthColorCSS(i)}` })));
    b.append(legend, el('div', { class: 'sp-note', text: 'Sonnenbahnen (21. des Monats)' }));
  }
  function setPlayText() { playBtn.textContent = playing ? 'Stopp' : 'Tag abspielen'; playBtn.classList.toggle('active', playing); }

  // ---------- Seitenleisten ein-/ausklappen (Griffe am Rand des Viewports, Zustand bleibt gespeichert) ----------
  {
    const KEY = 'solarplanner.ui';
    let ui = {};
    try { ui = JSON.parse(localStorage.getItem(KEY)) || {}; } catch (e) { ui = {}; }
    const appEl = $('#app');
    const handle = (side) => {
      const cls = side + '-collapsed';
      const b = el('button', { type: 'button', class: 'side-toggle ' + side });
      const sync = () => {
        const off = appEl.classList.contains(cls);
        b.textContent = (side === 'left') === off ? '›' : '‹';
        b.title = (off ? 'Seitenleiste einblenden' : 'Seitenleiste ausblenden');
      };
      b.addEventListener('click', () => {
        appEl.classList.toggle(cls);
        ui[side + 'Collapsed'] = appEl.classList.contains(cls);
        try { localStorage.setItem(KEY, JSON.stringify(ui)); } catch (e) { /* egal */ }
        sync();
      });
      appEl.classList.toggle(cls, !!ui[side + 'Collapsed']);
      sync();
      $('#viewport').append(b);
    };
    handle('left'); handle('right');
  }

  // ---------- Topbar ----------
  $('#btn-new').addEventListener('click', async () => { if (await confirmDialog('Dächer, Module und Bäume werden entfernt. Speichere vorher als JSON, wenn du das Projekt behalten willst.', { title: 'Neues Projekt beginnen?', okLabel: 'Verwerfen', danger: true })) app.newProject(); });
  $('#btn-save').addEventListener('click', () => app.save());
  const fileLoad = $('#file-load');
  $('#btn-load').addEventListener('click', () => fileLoad.click());
  fileLoad.addEventListener('change', () => { if (fileLoad.files[0]) app.load(fileLoad.files[0]); fileLoad.value = ''; });
  $('#btn-undo').addEventListener('click', () => app.undo());
  $('#btn-redo').addEventListener('click', () => app.redo());

  // ---------- Viewport-Toolbar ----------
  const toolBtns = {};
  const tb = $('#toolbar');
  function tool(key, icon, label, key2, onclick, cls = '') {
    const b = el('button', { type: 'button', class: 'tool ' + cls, title: label + (key2 ? ` (${key2})` : ''), onclick, html: icon + `<span>${label}</span>` + (key2 ? `<kbd>${key2}</kbd>` : '') });
    toolBtns[key] = b; tb.append(b); return b;
  }
  const sep = () => tb.append(el('span', { class: 'tsep' }));
  tool('select', ICONS.select, 'Auswählen', 'V', () => { setMode('select'); app.setMode('select'); });
  tool('placeModule', ICONS.module, 'Modul setzen', 'M', () => { setMode('placeModule'); app.setMode('placeModule'); });
  tool('fillFace', ICONS.fill, 'Fläche füllen', 'F', () => { setMode('fillFace'); app.setMode('fillFace'); });
  sep();
  tool('3d', ICONS.cam3d, '3D', '', () => setCam('3d'));
  tool('top', ICONS.top, 'Draufsicht', '', () => setCam('top'));
  function setCam(k) { app.setCamera(k); camKind = k; toolBtns['3d'].classList.toggle('active', k === '3d'); toolBtns.top.classList.toggle('active', k === 'top'); }
  toolBtns['3d'].classList.add('active');
  let camKind = '3d';
  refreshers.push(s => {
    toolBtns['3d'].classList.toggle('active', camKind === '3d');
    toolBtns.top.classList.toggle('active', camKind === 'top');
    setLegend(s, !!s.view.heatmap);
  });

  // Heatmap-Legende: „ganzes Jahr + Uhrzeit“ → Monatsfarben (woher der Schatten kommt),
  // „ganzer Tag“ → Verschattungs-Skala (Anteil der fehlenden direkten Sonne)
  const legendEl = el('div', { id: 'heat-legend', hidden: true });
  const legTitle = el('div', { class: 'hl-title' });
  const monthPart = el('div', null,
    el('div', { class: 'hl-grad', style: `background:linear-gradient(90deg,${[23.45, 12, 0, -12, -23.45].map(d => declColorCSS(d * Math.PI / 180)).join(',')})` }),
    el('div', { class: 'hl-labels' }, el('span', { text: 'Sommer' }), el('span', { text: 'Winter' })),
    el('div', { class: 'hl-note', text: 'Jahreszeit, in der der Schatten fällt' }));
  const sharePart = el('div', null,
    el('div', { class: 'hl-grad', style: `background:linear-gradient(90deg,${[0, 0.3, 0.6, 0.85, 1].map(v => shadeColorCSS(v)).join(',')})` }),
    el('div', { class: 'hl-labels' }, el('span', { text: 'wenig' }), el('span', { text: '100 %' })),
    el('div', { class: 'hl-note', text: 'Anteil der direkten Sonne, die fehlt' }));
  const legBusy = el('div', { class: 'hl-note hl-busy', text: 'wird verfeinert …', hidden: true });
  legendEl.append(legTitle, monthPart, sharePart, legBusy);
  $('#viewport').append(legendEl);
  function setLegend(s, on) {
    legendEl.hidden = !on;
    if (s && s.view) {
      const ey = !!s.view.heatmap && s.view.allYear !== false, ed = !!s.view.heatmap && !!s.view.allDay;
      const byMonth = ey && !ed;
      monthPart.hidden = !byMonth; sharePart.hidden = byMonth;
      legTitle.textContent = `${byMonth ? 'Schatten' : 'Verschattung'} · ${ey ? 'ganzes Jahr' : MONTH_FULL[s.view.month]} · ${ed ? 'ganzer Tag' : hhmm(s.view.hour)}`;
    }
  }

  const hint = $('#hint');
  function setMode(mode) {
    for (const k of ['select', 'placeModule', 'fillFace']) toolBtns[k].classList.toggle('active', k === mode);
    modeBtns.forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
    hint.textContent = HINTS[mode] || '';
  }

  // ---------- Listen ----------
  function roofLabel(r) {
    const half = r.type === 'hip' && r.hipRun != null && r.hipRun < Math.min(r.length, r.width) / 2 - 1e-6;
    const n = half ? (r.hipRun > 0 ? 'Krüppelwalmdach' : 'Satteldach') : (ROOF_LABEL[r.type] || r.type);
    if (r.type === 'free') return `${n} · ${fmt(r.pitch, 0)}°`;
    return `${n} · ${fmt(r.length, 0)}×${fmt(r.width, 0)} m` + (r.type === 'flat' ? '' : ` · ${fmt(r.pitch, 0)}°`);
  }
  function obsLabel(o) {
    return o.type === 'tree' ? `Baum · ${fmt(o.height, 1)} m` : `Hindernis · ${fmt(o.height, 1)} m`;
  }
  let selId = null;
  function listRow(text, id, onSel, onDel) {
    const row = el('div', { class: 'list-row' + (id === selId ? ' selected' : ''), onclick: () => onSel(id) },
      el('span', { text }), el('button', { class: 'x', type: 'button', title: 'Löschen', text: '×', onclick: e => { e.stopPropagation(); onDel(id); } }));
    return row;
  }
  function setLists(state) {
    roofListEl.replaceChildren(...state.roofs.map(r => listRow(roofLabel(r), r.id, id => app.selectRoof(id), id => app.deleteRoof(id))));
    obsListEl.replaceChildren(...state.obstacles.map(o => listRow(obsLabel(o), o.id, id => app.selectObstacle(id), id => app.deleteObstacle(id))));
  }

  // ---------- Ergebnisse ----------
  const resEl = $('#results');
  function showResults(res) {
    if (!res || !res.count) {
      resEl.replaceChildren(el('div', { class: 'panel' }, el('h3', { text: 'Ergebnis' }), el('div', { class: 'empty', text: 'Noch keine Module – setze Module auf ein Dach.' })));
      return;
    }
    const kpi = (v, unit, label, cls = '') => el('div', { class: 'kpi ' + cls }, el('div', { class: 'v' }, v, el('small', { text: unit })), el('div', { class: 'l', text: label }));
    const kpis = el('div', { class: 'kpis' },
      kpi(fmt(res.count), '', 'Module'),
      kpi(fmt(res.kwp, 2), 'kWp', 'Leistung'),
      kpi(fmt(res.annual), 'kWh', 'Jahresertrag', 'hl wide'),
      kpi(fmt(res.specific), 'kWh/kWp', 'Spez. Ertrag'),
      kpi(fmt(res.loss * (res.loss <= 1 ? 100 : 1), 1), '%', res.mismatch >= 0.0005 ? `Verlust: Schatten\u00a0${fmt((res.loss - res.mismatch) * 100, 1)}\u00a0%, String\u00a0${fmt(res.mismatch * 100, 1)}\u00a0%` : 'Verschattungsverlust'));
    const chart = el('div', { html: chartSVG(res.monthly || [], res.monthly0 || []) });
    const legend = el('div', { class: 'chart-legend', html: '<span><i style="background:var(--accent)"></i>verschattet</span><span><i style="background:rgba(255,255,255,.3)"></i>unverschattet</span>' });
    const rows = MONTHS.map((m, i) => `<tr><td>${m}</td><td>${fmt(res.monthly[i])}</td><td>${fmt(res.monthly0[i])}</td></tr>`).join('');
    const table = el('table', { class: 'mt', html: `<thead><tr><th>Monat</th><th>kWh</th><th>unversch.</th></tr></thead><tbody>${rows}</tbody>` });
    const strs = res.strings || [];
    let strPanel = null;
    if (strs.length > 1) { // nur bei mehreren Verschaltungen (Standard: alles in String A)
      const srows = strs.map(x => `<tr><td>${x.name ? 'String ' + esc(x.name) : 'Einzeln'}</td><td>${fmt(x.count)}</td><td>${fmt(x.annual)}</td><td>${fmt(x.loss * (x.loss <= 1 ? 100 : 1), 1)} %</td></tr>`).join('');
      strPanel = el('div', { class: 'panel' }, el('h3', { text: 'Strings' }),
        el('table', { class: 'mt', html: `<thead><tr><th>String</th><th>Module</th><th>kWh</th><th>Verlust</th></tr></thead><tbody>${srows}</tbody>` }));
    }
    resEl.replaceChildren(el('div', { class: 'panel' }, el('h3', { text: 'Ergebnis' }), kpis), ...(strPanel ? [strPanel] : []),
      el('div', { class: 'panel' }, el('h3', { text: 'Monatserträge (kWh)' }), chart, legend, table,
        el('div', { class: 'calc-ms', text: `berechnet in ${fmt(res.ms)} ms` })));
  }
  function chartSVG(m, m0) {
    const W = 290, H = 160, L = 34, R = 6, T = 8, B = 18;
    const pw = W - L - R, ph = H - T - B;
    const maxV = Math.max(1, ...m, ...m0);
    const mag = Math.pow(10, Math.floor(Math.log10(maxV)));
    let step = mag; for (const f of [1, 2, 2.5, 5, 10]) { step = f * mag / 2; if (maxV / step <= 5) break; }
    const top = Math.ceil(maxV / step) * step;
    const y = v => T + ph - (v / top) * ph;
    let s = `<svg class="chart" viewBox="0 0 ${W} ${H}" xmlns="http://www.w3.org/2000/svg">`;
    for (let v = 0; v <= top + 1e-6; v += step) s += `<line class="grid" x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}"/><text x="${L - 4}" y="${y(v) + 3}" text-anchor="end">${fmt(v)}</text>`;
    const bw = pw / 12;
    for (let i = 0; i < 12; i++) {
      const x = L + i * bw;
      const v = m[i] || 0, v0 = m0[i] || 0;
      s += `<g><title>${esc(`${MONTHS[i]}: ${fmt(v)} kWh (unverschattet ${fmt(v0)})`)}</title>` +
        `<rect x="${x}" y="${T}" width="${bw}" height="${ph}" fill="transparent"/>` +
        `<rect class="b0" x="${x + bw * 0.1}" y="${y(v0)}" width="${bw * 0.8}" height="${Math.max(0, T + ph - y(v0))}" rx="1.5"/>` +
        `<rect class="b1" x="${x + bw * 0.24}" y="${y(v)}" width="${bw * 0.52}" height="${Math.max(0, T + ph - y(v))}" rx="1.5"/></g>` +
        `<text x="${x + bw / 2}" y="${H - 5}" text-anchor="middle">${MONTHS[i][0]}</text>`;
    }
    return s + '</svg>';
  }

  // ---------- Auswahl ----------
  const selEl = $('#selection');
  function panel(title, ...kids) { return el('div', { class: 'panel' }, el('h3', { text: title }), ...kids); }
  function localNum(label, unit, value, commit, o = {}, disabled = false) {
    const input = el('input', { type: 'number', step: o.step ?? 'any', min: o.min, max: o.max, disabled });
    input.value = Math.round(value * 10000) / 10000;
    input.addEventListener('change', () => { const v = parseFloat(input.value); if (!Number.isNaN(v)) commit(v); });
    return el('div', { class: 'row' }, el('label', { text: label }), el('div', { class: 'ctl' }, input, el('span', { class: 'unit', text: unit })));
  }
  function localSeg(options, cur, commit) {
    const wrap = el('div', { class: 'seg blue' });
    options.forEach(([v, t]) => wrap.append(el('button', { type: 'button', text: t, 'data-val': v, class: v === cur ? 'active' : '',
      onclick: () => { wrap.querySelectorAll('button').forEach(b => b.classList.toggle('active', b.dataset.val === v)); commit(v); } })));
    return wrap;
  }
  function showSelection(sel) {
    selId = null;
    const rf = sel && sel.kind === 'modules' && sel.refill;
    refillEl.hidden = !rf;
    if (rf) refillEl.textContent = `Belegung von ${rf.faces} Dachfläche${rf.faces === 1 ? '' : 'n'} ausgewählt (${rf.count} Module) — Änderungen an Modul- und Füllparametern füllen die Fläche neu.`;
    curRoof = sel && sel.kind === 'roof' && sel.roof ? sel.roof : null;
    if (curRoof && roofSec) roofSec.classList.add('open');
    if (!sel || sel.kind === 'none') {
      selEl.replaceChildren(panel('Auswahl', el('div', { class: 'sel-none', text: 'Nichts ausgewählt' })));
    } else if (sel.kind === 'modules') {
      const ms = sel.modules || [];
      const m0 = ms[0] || {};
      const wall = m0.mount === 'wall';
      const flush = m0.mount !== 'tilted'; // Neigung/Azimut kommen von der Fläche bzw. Wand
      const mount = el('select', null, el('option', { value: 'flush', text: 'Dachparallel' }), el('option', { value: 'tilted', text: 'Aufgeständert' }), el('option', { value: 'wall', text: 'Wand' }));
      mount.value = wall ? 'wall' : flush ? 'flush' : 'tilted';
      mount.addEventListener('change', () => app.updateSelectedModules({ mount: mount.value }));
      const kids = [
        el('div', { class: 'row' }, el('label', { text: 'Anzahl' }), el('b', { class: 'sel-badge', text: fmt(ms.length) })),
        el('div', { class: 'row' }, el('label', { text: 'Montage' }), el('div', { class: 'ctl' }, mount)),
        localNum('Neigung', '°', m0.tilt ?? 0, v => app.updateSelectedModules({ tilt: v }), { min: 0, max: 90, step: 1 }, flush),
        localNum('Azimut', '°', m0.azimuth ?? 180, v => app.updateSelectedModules({ azimuth: v }), { min: 0, max: 360, step: 1 }, flush),
        el('div', { class: 'helper', text: azName(m0.azimuth ?? 180) }),
        ...(wall ? [localNum('Unterkante', 'm', Math.min(...ms.filter(m => m.mount === 'wall').map(m => m.y - (m.orient === 'landscape' ? get().moduleType.width : get().moduleType.length) / 2)), v => app.updateSelectedModules({ bottom: v }), { min: 0, step: 0.1 }),
          el('div', { class: 'helper', text: 'Höhe über dem Boden. Ziehen oder Pfeiltasten verschieben an der Wand.' })] : []),
        el('div', { class: 'row' }, el('label', { text: 'Ausrichtung' }), el('div', { class: 'ctl', style: 'width:150px' }, localSeg([['portrait', 'Hoch'], ['landscape', 'Quer']], m0.orient, v => app.updateSelectedModules({ orient: v })))),
      ];
      const strVals = new Set(ms.map(m => m.string || 'A')); // ohne Angabe: String A
      const strSel = el('select', null, el('option', { value: 'single', text: 'Einzeln (Optimierer, −1 %)' }),
        ...'ABCDEFGH'.split('').map(c => el('option', { value: c, text: 'String ' + c })));
      if (strVals.size > 1) { const mx = el('option', { value: '__mixed', text: 'gemischt', disabled: true }); strSel.append(mx); strSel.value = '__mixed'; }
      else strSel.value = [...strVals][0] || 'A';
      strSel.addEventListener('change', () => app.updateSelectedModules({ string: strSel.value }));
      kids.push(el('div', { class: 'row' }, el('label', { text: 'String' }), el('div', { class: 'ctl' }, strSel)),
        el('div', { class: 'helper', text: 'Module eines Strings teilen sich den Strom; verschattete Modulteile werden per Bypass-Diode überbrückt.' }));
      if (sel.annual != null) kids.push(el('div', { class: 'row' }, el('label', { text: 'Jahresertrag Auswahl' }), el('b', { text: fmt(sel.annual) + ' kWh' })));
      if (sel.loss != null) { kids.push(el('div', { class: 'row' }, el('label', { text: 'Verschattungsverlust' }), el('b', { text: fmt((sel.loss - (sel.mismatch || 0)) * 100, 1) + ' %' })));
        if (sel.mismatch >= 0.0005) kids.push(el('div', { class: 'row' }, el('label', { text: 'Stringverlust' }), el('b', { text: fmt(sel.mismatch * 100, 1) + ' %' }))); }
      kids.push(btn('Löschen', 'danger', () => app.deleteSelection()));
      selEl.replaceChildren(panel(`Auswahl · ${ms.length} Modul${ms.length === 1 ? '' : 'e'}`, ...kids));
    } else if (sel.kind === 'roof') {
      const r = sel.roof; selId = r.id;
      const kv = (l, v) => el('div', { class: 'row' }, el('label', { text: l }), el('b', { text: v }));
      const kids = [kv('Typ', ROOF_LABEL[r.type] || r.type)];
      if (r.type !== 'free') kids.push(kv('Größe', `${fmt(r.length, 1)} × ${fmt(r.width, 1)} m`));
      kids.push(kv('Neigung', fmt(r.pitch, 0) + ' °'), kv('Azimut', azName(r.azimuth)),
        el('div', { class: 'helper', text: 'Bearbeiten links im Abschnitt Dach' }),
        btn('Löschen', 'danger', () => app.deleteRoof(r.id)));
      selEl.replaceChildren(panel('Auswahl · ' + (ROOF_LABEL[r.type] || 'Dach'), ...kids));
    } else if (sel.kind === 'obstacle') {
      const o = sel.obstacle; selId = o.id;
      const up = k => v => app.updateObstacle(o.id, { [k]: v });
      const kids = o.type === 'tree'
        ? [localNum('Höhe', 'm', o.height, up('height'), { min: 0.5, step: 0.5 }), localNum('Kronenradius', 'm', o.crownRadius, up('crownRadius'), { min: 0.2, step: 0.1 })]
        : [localNum('Höhe', 'm', o.height, up('height'), { min: 0.1, step: 0.1 }), localNum('Basis', 'm', o.base, up('base'), { step: 0.1 })];
      kids.push(btn('Löschen', 'danger', () => app.deleteObstacle(o.id)));
      selEl.replaceChildren(panel('Auswahl · ' + (o.type === 'tree' ? 'Baum' : 'Hindernis'), ...kids));
    }
    if (get()) refreshers.forEach(f => f(get()));
    // Hervorhebung in den Listen
    document.querySelectorAll('.list-row').forEach(r => r.classList.remove('selected'));
    if (selId) {
      const all = [...(get().roofs || []), ...(get().obstacles || [])];
      const idx = (get().roofs || []).findIndex(r => r.id === selId);
      const rows = idx >= 0 ? roofListEl.children : obsListEl.children;
      const i = idx >= 0 ? idx : (get().obstacles || []).findIndex(o => o.id === selId);
      if (rows[i]) rows[i].classList.add('selected');
      void all;
    }
  }

  // ---------- Liveertrag ----------
  function kw(w) { const k = (w || 0) / 1000; return fmt(k, k < 10 ? 2 : 1) + ' kW'; }
  function showLive(live) {
    if (!live) {
      liveEl.title = '';
      liveEl.replaceChildren(el('div', { class: 'sp-big', text: '–' }), el('div', { class: 'sp-sub', text: 'Noch keine Module' }));
      return;
    }
    const kind = live.kind || 'instant';
    if (kind === 'day') {
      const sub = [];
      if (Number.isFinite(live.day0KWh)) sub.push(`unverschattet ${fmt(live.day0KWh, 1)} kWh`);
      if (Number.isFinite(live.avgDayKWh)) sub.push(`Ø-Tag ${fmt(live.avgDayKWh, 1)} kWh`);
      liveEl.title = 'Tagesertrag bei wolkenlosem Himmel am 21. des Monats. Ø-Tag = mittlerer Tagesertrag laut Klimadaten (inkl. Bewölkung).';
      liveEl.replaceChildren(
        el('div', { class: 'sp-big', text: `${fmt(live.dayKWh, 1)} kWh` }),
        sub.length ? el('div', { class: 'sp-sub', text: sub.join(' · ') }) : null,
        el('div', { class: 'sp-mut', text: `Sonnentag (klarer Himmel) · ${MONTH_FULL[Math.max(0, Math.min(11, live.month | 0))]}` }));
      return;
    }
    if (kind === 'yearHour') {
      const w = live.monthsW || [], w0 = live.months0W || [];
      const mx = Math.max(0, ...w, ...w0, 1e-9);
      const bars = el('div', { class: 'sp-bars' });
      for (let m = 0; m < 12; m++) {
        const h = Math.max(0, w[m] || 0);
        bars.append(el('div', { class: 'sp-bar', title: `${MONTHS[m]}: ${kw(h)} (unversch. ${kw(w0[m])})`,
          style: `height:${Math.max(2, Math.round(100 * h / mx))}%;background:${monthColorCSS(m)}` }));
      }
      liveEl.title = 'Leistung zur gewählten Uhrzeit am 21. jedes Monats bei wolkenlosem Himmel.';
      liveEl.replaceChildren(
        el('div', { class: 'sp-big', text: 'bis ' + kw(Math.max(0, ...w)) }),
        bars,
        el('div', { class: 'sp-mut', text: `Leistung um ${hhmm(live.hour)} je Monat · klarer Himmel` }));
      return;
    }
    if (kind === 'year') {
      const sub = [`unverschattet ${fmt(live.annual0KWh, 0)} kWh`];
      if (Number.isFinite(live.loss)) sub.push(`Verschattung ${fmt(live.loss * (live.loss <= 1 ? 100 : 1), 1)} %`);
      liveEl.title = 'Jahresprognose auf Basis der Klimadaten.';
      liveEl.replaceChildren(
        el('div', { class: 'sp-big', text: `${fmt(live.annualKWh, 0)} kWh` }),
        el('div', { class: 'sp-sub', text: sub.join(' · ') }),
        el('div', { class: 'sp-mut', text: 'Jahresprognose (Klimadaten)' }));
      return;
    }
    const mo = MONTH_FULL[Math.max(0, Math.min(11, live.month | 0))];
    const parts = [];
    if (Number.isFinite(live.dayKWh)) parts.push(`Sonnentag ${fmt(live.dayKWh, 1)} kWh`);
    if (Number.isFinite(live.avgDayKWh)) parts.push(`Ø-Tag ${fmt(live.avgDayKWh, 1)} kWh`);
    liveEl.title = 'Leistung bei wolkenlosem Himmel am 21. des Monats. Ø-Tag = mittlerer Tagesertrag laut Klimadaten (inkl. Bewölkung).';
    liveEl.replaceChildren(
      el('div', { class: 'sp-big', text: kw(live.powerW) }),
      el('div', { class: 'sp-sub', text: `unverschattet ${kw(live.power0W)}` }),
      parts.length ? el('div', { class: 'sp-sub', text: parts.join(' · ') }) : null,
      el('div', { class: 'sp-mut', text: `klarer Himmel · ${mo.slice(0, 3)} · ${hhmm(live.hour)}` }));
  }

  // ---------- Klimastatus ----------
  function setClimateStatus(st) {
    climateStatus = { state: 'idle', message: '', ...(st || {}) };
    renderClimate();
  }

  // ---------- Tooltip ----------
  const tipEl = el('div', { id: 'tooltip', hidden: true });
  $('#viewport').append(tipEl);
  function showTooltip(x, y, html) {
    tipEl.innerHTML = html; tipEl.hidden = false;
    const vp = $('#viewport'), W = vp.clientWidth, H = vp.clientHeight;
    const w = tipEl.offsetWidth, h = tipEl.offsetHeight;
    let tx = x + 14, ty = y + 14;
    if (tx + w > W - 4) tx = x - 14 - w;
    if (ty + h > H - 4) ty = y - 14 - h;
    tipEl.style.left = Math.max(4, tx) + 'px'; tipEl.style.top = Math.max(4, ty) + 'px';
  }
  function hideTooltip() { tipEl.hidden = true; }

  // ---------- Busy / Toast ----------
  const busyEl = $('#busy'), busyText = $('#busy-text');
  function setBusy(busy, progress) {
    busyEl.hidden = !busy;
    if (busy) {
      let t = 'Berechne…';
      if (typeof progress === 'number' && progress > 0) t += ' ' + Math.round(progress <= 1 ? progress * 100 : progress) + ' %';
      busyText.textContent = t;
    }
  }
  let toastTimer;
  function toast(msg) {
    const t = $('#toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => t.classList.remove('show'), 2800);
  }

  // ---------- refresh ----------
  function refresh(state) {
    const s = state || get();
    if (!s) return;
    refreshers.forEach(f => f(s));
    setLists(s);
  }

  // ---------- Version und Neuladen ----------
  const verBtn = $('#btn-version');
  const UPDATED_KEY = 'solarplanner.reloaded';
  let newest = null, checkedAt = 0, reloading = false;
  function showVersion() {
    const upd = newest && isNewer(newest, VERSION);
    verBtn.hidden = false;
    verBtn.classList.toggle('new', !!upd);
    verBtn.textContent = upd ? `v${newest} laden` : `v${VERSION} ↻`;
    verBtn.title = upd
      ? `Neue Version verfügbar (du nutzt v${VERSION}). Klicken lädt sie, dein Projekt bleibt erhalten.`
      : 'Klicken lädt die App frisch vom Server, ohne Browser-Cache. Dein Projekt bleibt erhalten.';
  }
  async function checkVersion() {
    if (reloading || Date.now() - checkedAt < 5 * 60e3) return;
    checkedAt = Date.now();
    newest = await latestVersion() || newest;
    if (!reloading) showVersion();
  }
  verBtn.addEventListener('click', async () => {
    if (reloading) return;
    reloading = true;
    verBtn.disabled = true;
    verBtn.textContent = 'Lade neu…';
    const stop = (msg) => { reloading = false; verBtn.disabled = false; showVersion(); if (msg) toast(msg); };
    try { await refreshCache(); } catch (e) {
      console.warn('Neuladen abgebrochen', e);
      return stop('Server nicht erreichbar. Die App läuft unverändert weiter.');
    }
    // Erst jetzt sichern, damit auch Änderungen während des Ladens erhalten bleiben
    const saved = app.saveLocal();
    if (saved !== 'ok') {
      const what = saved === 'nophoto' ? 'Das Foto ist zu groß für den Browser-Speicher und ginge' : 'Dein Projekt lässt sich im Browser nicht sichern und ginge';
      if (!await confirmDialog(`${what} beim Neuladen verloren. Sichere das Projekt vorher mit „Speichern“ als Datei.`, { title: 'Trotzdem neu laden?', okLabel: 'Neu laden', danger: true })) return stop();
    }
    try { sessionStorage.setItem(UPDATED_KEY, VERSION); } catch (e) { /* nur für die Meldung */ }
    location.reload();
  });
  document.addEventListener('visibilitychange', () => { if (!document.hidden) checkVersion(); });
  setInterval(() => { if (!document.hidden) checkVersion(); }, 10 * 60e3);
  showVersion();
  checkVersion();
  try {
    const before = sessionStorage.getItem(UPDATED_KEY);
    sessionStorage.removeItem(UPDATED_KEY);
    if (before) toast(before === VERSION ? `Neu geladen, v${VERSION}` : `Aktualisiert: v${before} → v${VERSION}`);
  } catch (e) { /* nur für die Meldung */ }

  // Initialzustand
  showResults(null);
  showLive(null);
  showSelection({ kind: 'none' });
  setMode('select');
  if (app.state) refresh(app.state);

  function fanRefining(on) { legBusy.hidden = !on; }
  return { refresh, setMode, showSelection, showResults, setBusy, setLists, toast, showLive, setClimateStatus, showTooltip, hideTooltip, fanRefining };
}
