// Solarplaner 3D – Szene, State, Interaktion, Undo, Worker-Orchestrierung
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { roofGeometry, buildRoofObject, roofTriangles, translateRoof, roofCentroid } from './roofs.js';
import { buildObstacleObject, obstacleTriangles, translateObstacle } from './obstacles.js';
import { modulePose, createModuleMesh, updateModuleMesh, moduleSamplePoints, moduleTriangles, fillFace } from './modules.js';
import { wallsOf, toWall, fromWall, wallTop, findWall, nearestWall, placeOnWall, layoutForWall } from './walls.js';
import { SunViz } from './sunviz.js';
import { loadPhotoFile, openReferenceDialog, buildPhotoMesh } from './photo.js';
import { lossColorRGB, monthColorRGB, MONTHS, DAYS_IN_MONTH, climateProfile, ROSS } from './solar.js';
import { geocode, fetchClimate } from './climate.js';
import { initUI } from './ui.js';
import { makeWheelZoom, cameraLimits, clampShift } from './camera.js';
import { ShadowFan } from './shadowfan.js';
import { FAN_QUALITY_DEFAULT, FAN_QUALITY_MAX, fanQuality, dayHours } from './shadowfan-core.js';

const DEG = Math.PI / 180;
const ACCENT = 0x3fa9f5;
const STORAGE_KEY = 'solarplanner.v1';

// ---------------------------------------------------------------- State
function defaultState() {
  return {
    site: { locMode: 'address', lat: 51.0, lon: 10.0, place: '', annualGHI: 1100, lossPct: 14, tempCoeff: -0.35, albedo: 0.2, model: 'bypass', climate: null },
    photo: null,
    roofDefaults: { type: 'gable', length: 12, width: 9, eaveHeight: 6, pitch: 35, azimuth: 180 },
    roofs: [],
    moduleType: { length: 1.72, width: 1.13, kwp: 0.43 },
    moduleDefaults: { orient: 'portrait', tiltFlat: 15, azimuthFlat: 180, margin: 0.3, gap: 0.02, rowGap: 0.6 },
    modules: [],
    obstacleDefaults: { height: 1.5, treeHeight: 8, crownRadius: 2.5 },
    obstacles: [],
    view: { showSun: false, month: 5, hour: 12, shadows: false, heatmap: true, allYear: true, allDay: false },
  };
}
const state = defaultState();

let uidCounter = 0;
function uid(p) {
  return p + Math.random().toString(36).slice(2, 7) + (uidCounter++).toString(36);
}

let ui = null;
const U = (name, ...a) => (ui && typeof ui[name] === 'function' ? ui[name](...a) : undefined);

function replaceState(obj) {
  const fresh = defaultState();
  const next = {};
  for (const k of ['site', 'roofDefaults', 'moduleType', 'moduleDefaults', 'obstacleDefaults', 'view']) {
    next[k] = Object.assign({}, fresh[k], obj && obj[k] ? obj[k] : {});
  }
  // Ältere Projekte ohne locMode: mit Klimadaten → Adresse, sonst Manuell
  if (obj && obj.site && !obj.site.locMode) next.site.locMode = obj.site.climate ? 'address' : 'manual';
  next.view.showSun = false; // Sonne startet immer ausgeschaltet
  if (next.view.allYear === false && !next.view.allDay) next.view.allYear = true; // Heatmap braucht einen Zeitraum
  next.photo = obj && obj.photo ? obj.photo : null;
  next.roofs = obj && Array.isArray(obj.roofs) ? obj.roofs : [];
  next.modules = obj && Array.isArray(obj.modules) ? obj.modules : [];
  next.obstacles = obj && Array.isArray(obj.obstacles) ? obj.obstacles : [];
  for (const k of Object.keys(state)) delete state[k];
  Object.assign(state, next);
}

// ---------------------------------------------------------------- Szene
const viewport = document.getElementById('viewport');
const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: false });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.outputColorSpace = THREE.SRGBColorSpace;
const canvas = renderer.domElement;
canvas.style.cssText = 'position:absolute;top:0;left:0;width:100%;height:100%;display:block;z-index:0;touch-action:none;';
viewport.insertBefore(canvas, viewport.firstChild);

const scene = new THREE.Scene();
scene.background = new THREE.Color('#9fc4e8');
const camera = new THREE.PerspectiveCamera(45, 1, 0.1, 2000);
camera.position.set(18, 16, 24);

const controls = new OrbitControls(camera, canvas);
// Wie Google Maps 3D: links ziehen = verschieben, Strg/Cmd+links oder rechts = drehen, Rad/Mitte = Zoom
controls.mouseButtons = { LEFT: THREE.MOUSE.PAN, MIDDLE: THREE.MOUSE.DOLLY, RIGHT: THREE.MOUSE.ROTATE };
controls.screenSpacePanning = false;
controls.maxPolarAngle = Math.PI / 2 - 0.02;
controls.enableDamping = false;
controls.zoomSpeed = 2; // nur noch Ziehen mit der Mitteltaste, das Mausrad rechnet unten selbst
controls.minDistance = 2;
controls.target.set(0, 2, 0);

// Mausrad: eigenes Tempo statt OrbitControls (dort unbegrenzt je Ereignis und von der Pixeldichte abhängig)
const wheelZoom = makeWheelZoom();
let camLimits = null, wheelEnd = 0;
canvas.addEventListener('pointerdown', () => updateCamLimits(), { capture: true });
viewport.addEventListener('wheel', (e) => {
  if (e.target !== canvas) return;
  e.preventDefault();
  e.stopPropagation();
  if (!controls.enabled || e.buttons) return;
  if (e.timeStamp - wheelEnd > 300) updateCamLimits();
  wheelEnd = e.timeStamp;
  const off = camera.position.clone().sub(controls.target);
  const d = THREE.MathUtils.clamp(off.length() * wheelZoom(e, e.timeStamp), controls.minDistance, controls.maxDistance);
  camera.position.copy(controls.target).add(off.setLength(d));
}, { capture: true, passive: false });
/** Grenzen neu setzen, nur zu Beginn einer Kamerabewegung. Steht die Kamera schon weiter draußen, springt sie nicht. */
function updateCamLimits() {
  camLimits = cameraLimits(sceneBounds(), [...state.obstacles, ...state.modules]);
  camLimits.radius = Math.max(camLimits.radius, Math.hypot(controls.target.x - camLimits.cx, controls.target.z - camLimits.cz));
  controls.maxDistance = Math.max(camLimits.maxDistance, camera.position.distanceTo(controls.target));
}
/** Blickpunkt in der Nähe des Modells halten, Kamera wandert mit. */
function keepNearModel() {
  if (!camLimits) return;
  const [dx, dz] = clampShift(controls.target.x, controls.target.z, camLimits);
  if (!dx && !dz) return;
  controls.target.x += dx; controls.target.z += dz;
  camera.position.x += dx; camera.position.z += dz;
}

scene.add(new THREE.HemisphereLight(0xdfeeff, 0x6b7a5a, 0.75));
scene.add(new THREE.AmbientLight(0xffffff, 0.2));

const ground = new THREE.Mesh(
  new THREE.PlaneGeometry(400, 400),
  new THREE.MeshStandardMaterial({ color: 0x5f7f4f, roughness: 1, metalness: 0 })
);
ground.rotation.x = -Math.PI / 2;
ground.receiveShadow = true;
ground.userData = { kind: 'ground' };
scene.add(ground);
ground.updateMatrixWorld(true);

const grid = new THREE.GridHelper(400, 400, 0x000000, 0x000000);
grid.material.transparent = true;
grid.material.opacity = 0.1;
grid.material.depthWrite = false;
grid.position.y = 0.004;
scene.add(grid);

const roofGroup = new THREE.Group();
const obstacleGroup = new THREE.Group();
const moduleGroup = new THREE.Group();
scene.add(roofGroup, obstacleGroup, moduleGroup);

const sunviz = new SunViz(scene);

let fan = null;
try { fan = new ShadowFan(scene); } catch (e) { console.warn('ShadowFan nicht verfügbar', e); fan = null; }

function resize() {
  const w = Math.max(1, viewport.clientWidth), h = Math.max(1, viewport.clientHeight);
  renderer.setSize(w, h, false);
  camera.aspect = w / h;
  camera.updateProjectionMatrix();
}
new ResizeObserver(resize).observe(viewport);
resize();

// ---------------------------------------------------------------- Registries
const roofObjs = new Map();
const obstacleObjs = new Map();
const moduleMeshes = new Map();
const poses = new Map(); // id -> { pose, roofId }
let faceMeshCache = [];
let facesDirty = true;
let results = new Map(); // id -> { monthly, monthly0 }
const heat = new Map();
let photoMesh = null;

let wallMeshCache = [];
function getFaceMeshes() {
  if (facesDirty) {
    faceMeshCache = [];
    wallMeshCache = [];
    for (const g of roofObjs.values()) g.traverse((o) => {
      if (!o.isMesh || !o.userData) return;
      if (o.userData.kind === 'face') faceMeshCache.push(o);
      else if (o.userData.kind === 'roofWall') wallMeshCache.push(o);
    });
    facesDirty = false;
  }
  return faceMeshCache;
}

function disposeObject(obj) {
  // Module teilen Geometrie/Seitenmaterial – nur das eigene Oberseiten-Material freigeben
  if (obj.userData && obj.userData.kind === 'module') {
    if (obj.userData.topMat) obj.userData.topMat.dispose();
    if (obj.userData.badge) obj.userData.badge.material.dispose(); // Textur ist gecacht/geteilt
    return;
  }
  obj.traverse((o) => {
    if (o.geometry) o.geometry.dispose();
    const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
    for (const m of mats) { if (m.map) m.map.dispose(); m.dispose(); }
  });
}

const isSelectedModule = (id) => sel.kind === 'modules' && sel.ids.has(id);
const getModule = (id) => state.modules.find((m) => m.id === id);

// ---------------------------------------------------------------- surfaceAt
const raycaster = new THREE.Raycaster();
raycaster.params.Line.threshold = 0.05;

function surfaceAt(x, z) {
  raycaster.set(new THREE.Vector3(x, 100, z), new THREE.Vector3(0, -1, 0));
  raycaster.far = 300;
  const hits = raycaster.intersectObjects([...getFaceMeshes(), ground], false);
  raycaster.far = Infinity;
  const h = hits[0];
  if (h && h.object.userData.kind === 'face') {
    const f = h.object.userData.face;
    return { point: [h.point.x, h.point.y, h.point.z], normal: f.normal.slice(), pitch: f.pitch, azimuth: f.azimuth, roofId: h.object.userData.roofId ?? f.roofId ?? null, faceIndex: h.object.userData.faceIndex ?? f.index ?? null };
  }
  return { point: [x, h ? h.point.y : 0, z], normal: [0, 1, 0], pitch: 0, azimuth: 180, roofId: null, faceIndex: null };
}

// ---------------------------------------------------------------- Wände (Wandmontage)
// Wandmodul: mount 'wall', x/z = Modulmitte auf der Wandebene, y = Höhe der Modulmitte, wallRoof = Haus,
// azimuth = Ausrichtung der Wand. repose() hält es auch nach Änderungen am Haus auf der Wand.
const roofWalls = (roof) => (roof ? wallsOf(roof, roofGeometry(roof)) : []);
const allWalls = () => state.roofs.flatMap(roofWalls);
function moduleDims(m) {
  const t = state.moduleType;
  return m.orient === 'landscape' ? { du: t.length, dv: t.width } : { du: t.width, dv: t.length };
}
function wallOfModule(m) {
  return m.mount === 'wall' ? findWall(roofWalls(state.roofs.find((r) => r.id === m.wallRoof)), m.x, m.z, m.azimuth) : null;
}
function setOnWall(m, w, s, y) {
  [m.x, m.z] = fromWall(w, s);
  m.y = y; m.mount = 'wall'; m.wallRoof = w.roofId; m.tilt = 90; m.azimuth = w.azimuth;
}
/** Module als Gruppe an die Wand: s, y = Mittelpunkt des Bezugsmoduls */
function putGroupOnWall(ms, w, s, y, items) {
  placeOnWall(w, s, y, items).forEach((p, i) => { setOnWall(ms[i], w, p.s, p.y); repose(ms[i]); });
}
/** Standard-Montage für die Fläche unter (x, z); entfernt die Wandangaben */
function setOnSurface(m, x, z) {
  const s = surfaceAt(x, z), flat = s.pitch < 5, md = state.moduleDefaults;
  Object.assign(m, { x, z, mount: flat ? 'tilted' : 'flush', tilt: flat ? md.tiltFlat : s.pitch, azimuth: flat ? md.azimuthFlat : s.azimuth });
  delete m.y; delete m.wallRoof;
}

// ---------------------------------------------------------------- Rebuild
function rebuildRoofObj(id) {
  const old = roofObjs.get(id);
  if (old) { roofGroup.remove(old); disposeObject(old); roofObjs.delete(id); }
  const roof = state.roofs.find((r) => r.id === id);
  if (roof) {
    const obj = buildRoofObject(roof, { selected: sel.kind === 'roof' && sel.id === id });
    roofGroup.add(obj);
    obj.updateMatrixWorld(true);
    roofObjs.set(id, obj);
  }
  facesDirty = true;
}
function rebuildRoofs() {
  for (const id of [...roofObjs.keys()]) rebuildRoofObj(id);
  for (const r of state.roofs) rebuildRoofObj(r.id);
}
function rebuildObstacleObj(id) {
  const old = obstacleObjs.get(id);
  if (old) { obstacleGroup.remove(old); disposeObject(old); obstacleObjs.delete(id); }
  const o = state.obstacles.find((r) => r.id === id);
  if (o) {
    const obj = buildObstacleObject(o, { selected: sel.kind === 'obstacle' && sel.id === id });
    obstacleGroup.add(obj);
    obj.updateMatrixWorld(true);
    obstacleObjs.set(id, obj);
  }
}
function rebuildObstacles() {
  for (const id of [...obstacleObjs.keys()]) rebuildObstacleObj(id);
  for (const o of state.obstacles) rebuildObstacleObj(o.id);
}

// String eines Moduls: 'A'–'H'; ohne Angabe Standard 'A' (alle Module in einem String); 'single' = Einzeln (Optimierer) → null
const STRING_DEFAULT = 'A';
const strOf = (m) => (m.string === 'single' ? null : m.string || STRING_DEFAULT);
// Badges nur, wenn es mehr als eine Verschaltung gibt (sonst stünde überall nur „A“)
const multiStrings = () => new Set(state.modules.map((x) => strOf(x) || 'single')).size > 1;
function applyModuleVisual(m) {
  const mesh = moduleMeshes.get(m.id), p = poses.get(m.id);
  if (!mesh || !p) return;
  updateModuleMesh(mesh, p.pose, m.orient, { selected: isSelectedModule(m.id), heatRGB: null, string: multiStrings() ? strOf(m) : null });  // Verschattung zeigt die Heatmap (auch auf den Modulen)
  mesh.updateMatrixWorld(true);
}
function repose(m) {
  if (!moduleMeshes.has(m.id)) {
    const mesh = createModuleMesh(m);
    moduleGroup.add(mesh);
    moduleMeshes.set(m.id, mesh);
  }
  if (m.mount === 'wall') {
    const w = wallOfModule(m);
    if (w) {
      const [p] = placeOnWall(w, toWall(w, m.x, m.z).s, m.y ?? 0, [{ ds: 0, dy: 0, ...moduleDims(m) }]);
      setOnWall(m, w, p.s, p.y);
      poses.set(m.id, { pose: modulePose(m, state.moduleType, { point: [m.x, m.y, m.z], normal: [w.n[0], 0, w.n[1]] }), roofId: w.roofId, faceIndex: null });
      applyModuleVisual(m);
      return;
    }
    setOnSurface(m, m.x, m.z); // Haus oder Wand gibt es nicht mehr
  }
  const s = surfaceAt(m.x, m.z);
  poses.set(m.id, { pose: modulePose(m, state.moduleType, s), roofId: s.roofId, faceIndex: s.faceIndex ?? null });
  applyModuleVisual(m);
}
function syncModules() {
  const ids = new Set(state.modules.map((m) => m.id));
  for (const [id, mesh] of [...moduleMeshes]) {
    if (!ids.has(id)) { moduleGroup.remove(mesh); disposeObject(mesh); moduleMeshes.delete(id); poses.delete(id); results.delete(id); heat.delete(id); }
  }
  for (const m of state.modules) repose(m);
}
function rebuildModules() {
  for (const mesh of moduleMeshes.values()) { moduleGroup.remove(mesh); disposeObject(mesh); }
  moduleMeshes.clear(); poses.clear();
  syncModules();
}
function rebuildPhoto() {
  if (photoMesh) { scene.remove(photoMesh); disposeObject(photoMesh); photoMesh = null; }
  if (state.photo) {
    photoMesh = buildPhotoMesh(state.photo);
    if (photoMesh) { photoMesh.visible = state.photo.visible !== false; scene.add(photoMesh); }
  }
}

function sceneBounds() {
  let minx = Infinity, maxx = -Infinity, minz = Infinity, maxz = -Infinity;
  for (const r of state.roofs) {
    if (r.type === 'free' && r.points && r.points.length) {
      for (const p of r.points) { minx = Math.min(minx, p[0]); maxx = Math.max(maxx, p[0]); minz = Math.min(minz, p[1]); maxz = Math.max(maxz, p[1]); }
    } else {
      const rad = Math.hypot(r.length, r.width) / 2;
      minx = Math.min(minx, r.cx - rad); maxx = Math.max(maxx, r.cx + rad);
      minz = Math.min(minz, r.cz - rad); maxz = Math.max(maxz, r.cz + rad);
    }
  }
  if (!isFinite(minx)) return { cx: 0, cz: 0, extent: 12 };
  return { cx: (minx + maxx) / 2, cz: (minz + maxz) / 2, extent: Math.max(maxx - minx, maxz - minz) };
}
function updateSunCenter() {
  const b = sceneBounds();
  sunviz.setCenter(b.cx, b.cz, Math.max(25, 1.6 * b.extent));
}

function rebuildAll() {
  rebuildRoofs();
  rebuildObstacles();
  rebuildModules();
  rebuildPhoto();
  updateSunCenter();
  U('setLists', state);
}

// ---------------------------------------------------------------- Selection
let sel = { kind: 'none' };

function notifySelection() {
  if (sel.kind === 'modules') {
    const mods = state.modules.filter((m) => sel.ids.has(m.id));
    let annual = 0, annual0 = 0, alone = 0;
    for (const m of mods) {
      const r = results.get(m.id);
      if (r) { annual += r.monthly.reduce((a, b) => a + b, 0); annual0 += r.monthly0.reduce((a, b) => a + b, 0); alone += sum(r.monthlyA || r.monthly); }
    }
    const rf = getRefillFaces();
    U('showSelection', { kind: 'modules', modules: mods, annual, loss: annual0 > 0 ? 1 - annual / annual0 : 0, mismatch: annual0 > 0 ? Math.max(0, alone - annual) / annual0 : 0, refill: rf ? { faces: rf.length, count: sel.ids.size } : null });
  } else if (sel.kind === 'roof') {
    const roof = state.roofs.find((r) => r.id === sel.id);
    U('showSelection', roof ? { kind: 'roof', roof } : { kind: 'none' });
  } else if (sel.kind === 'obstacle') {
    const obstacle = state.obstacles.find((r) => r.id === sel.id);
    U('showSelection', obstacle ? { kind: 'obstacle', obstacle } : { kind: 'none' });
  } else U('showSelection', { kind: 'none' });
}

function setSelection(ns) {
  const old = sel;
  sel = ns;
  if (old.kind === 'roof' && !(ns.kind === 'roof' && ns.id === old.id)) rebuildRoofObj(old.id);
  if (ns.kind === 'roof' && !(old.kind === 'roof' && old.id === ns.id)) rebuildRoofObj(ns.id);
  if (old.kind === 'obstacle' && !(ns.kind === 'obstacle' && ns.id === old.id)) rebuildObstacleObj(old.id);
  if (ns.kind === 'obstacle' && !(old.kind === 'obstacle' && old.id === ns.id)) rebuildObstacleObj(ns.id);
  const ids = new Set();
  if (old.kind === 'modules') old.ids.forEach((i) => ids.add(i));
  if (ns.kind === 'modules') ns.ids.forEach((i) => ids.add(i));
  for (const id of ids) { const m = getModule(id); if (m) applyModuleVisual(m); }
  notifySelection();
}
const selectNone = () => setSelection({ kind: 'none' });
function selectedModules() {
  return sel.kind === 'modules' ? state.modules.filter((m) => sel.ids.has(m.id)) : [];
}

/** Flächen {roofId, faceIndex}, wenn die Auswahl genau aus ALLEN Modulen ganzer Dachflächen besteht, sonst null. */
function getRefillFaces() {
  if (sel.kind !== 'modules' || !sel.ids.size) return null;
  const faces = new Map();
  for (const id of sel.ids) {
    const p = poses.get(id);
    if (!p || p.roofId == null || p.faceIndex == null) return null;
    faces.set(p.roofId + ':' + p.faceIndex, { roofId: p.roofId, faceIndex: p.faceIndex });
  }
  for (const m of state.modules) {
    const p = poses.get(m.id);
    if (p && p.roofId != null && p.faceIndex != null && faces.has(p.roofId + ':' + p.faceIndex) && !sel.ids.has(m.id)) return null;
  }
  return [...faces.values()];
}
function modulesOnFace(roofId, faceIndex) {
  return state.modules.filter((m) => { const p = poses.get(m.id); return p && p.roofId === roofId && p.faceIndex === faceIndex; });
}
/** Entfernt die Module der Flächen und füllt neu; liefert die neuen Modul-IDs. */
function refillFaces(faces) {
  const newIds = new Set();
  for (const f of faces) {
    const roof = state.roofs.find((r) => r.id === f.roofId);
    if (!roof) continue;
    const geo = roofGeometry(roof).faces;
    const face = geo.find((g) => g.index === f.faceIndex) || geo[f.faceIndex];
    if (!face) continue;
    const old = new Set(modulesOnFace(f.roofId, f.faceIndex).map((m) => m.id));
    state.modules = state.modules.filter((m) => !old.has(m.id));
    for (const d of fillFace(face, state.moduleType, state.moduleDefaults) || []) {
      const m = { id: uid('m'), ...d };
      state.modules.push(m);
      newIds.add(m.id);
    }
  }
  syncModules();
  return newIds;
}

// ---------------------------------------------------------------- History / Autosave
let history = [];
let hIndex = -1;
const snapshot = () => JSON.stringify({ roofs: state.roofs, modules: state.modules, obstacles: state.obstacles, moduleType: state.moduleType, moduleDefaults: state.moduleDefaults });

function pushHistory() {
  const s = snapshot();
  if (hIndex >= 0 && history[hIndex] === s) return;
  history.length = hIndex + 1;
  history.push(s);
  if (history.length > 100) history.shift();
  hIndex = history.length - 1;
}

let saveTimer = 0;
function scheduleSave() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(saveNow, 400);
}
/** Liefert 'ok', 'nophoto' (Foto zu groß für den Speicher) oder 'failed'. */
function saveNow() {
  clearTimeout(saveTimer);
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, state }));
    return 'ok';
  } catch (e) {
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify({ version: 1, state: { ...state, photo: null } }));
      return 'nophoto';
    } catch (e2) { return 'failed'; }
  }
}

/** Bestätigte Änderung: History, Ertragsrechnung, Autosave, Listen. */
function changed() {
  pushHistory();
  scheduleCompute();
  scheduleSave();
  U('setLists', state);
  notifySelection();
}

function restoreSnapshot(s) {
  const o = JSON.parse(s);
  state.roofs = o.roofs; state.modules = o.modules; state.obstacles = o.obstacles;
  // Füllparameter gehören zur Belegung (Neu-Füllen), daher mit rückgängig machen
  if (o.moduleType) state.moduleType = o.moduleType;
  if (o.moduleDefaults) state.moduleDefaults = o.moduleDefaults;
  sel = { kind: 'none' };
  results = new Map(); heat.clear();
  cancelDraw();
  rebuildAll();
  U('refresh', state);
  U('showSelection', { kind: 'none' });
  scheduleCompute();
  scheduleSave();
}

// ---------------------------------------------------------------- Ertragsrechnung
let worker = null;
let jobId = 0;
let busy = false;
let pendingJob = false;
let computeTimer = 0;
let lastTotals = null;

function scheduleCompute() {
  clearTimeout(computeTimer);
  computeTimer = setTimeout(runCompute, 150);
}

function ensureWorker() {
  if (worker) return worker;
  worker = new Worker(new URL('./shading-worker.js', import.meta.url), { type: 'module' });
  worker.onmessage = (e) => {
    const d = e.data;
    if (d.type === 'instant') { applyInstant(d); return; }
    if (d.type === 'instantMonths') { applyInstantMonths(d); return; }
    if (d.progress !== undefined && !d.results) {
      if (d.jobId === jobId) U('setBusy', true, d.progress);
      return;
    }
    if (d.results) {
      busy = false;
      if (d.jobId === jobId && !pendingJob) applyResults(d);
      if (pendingJob) { pendingJob = false; startJob(); }
      else if (!busy) U('setBusy', false);
    }
  };
  worker.onerror = (e) => {
    console.error('Worker-Fehler', e);
    busy = false;
    U('setBusy', false);
    if (pendingJob) { pendingJob = false; startJob(); }
  };
  return worker;
}

// ---------------------------------------------------------------- Schattenfächer
let fanGeo = null; // Cache: Occluder/Faces, bei bestätigter Geometrieänderung verworfen
const MONTH_RGB = Array.from({ length: 12 }, (_, m) => monthColorRGB(m));
/** Wirksame Kumulierung: die Haken „ganzes Jahr“/„ganzer Tag“ gelten nur im Heatmap-Modus. */
function effView() {
  const v = state.view;
  return { allYear: !!v.heatmap && v.allYear !== false, allDay: !!v.heatmap && !!v.allDay };
}
function buildFanGeo() {
  const occluders = [];
  const faces = [];
  for (const r of state.roofs) {
    occluders.push(roofTriangles(r));
    for (const f of roofGeometry(r).faces) faces.push({ poly: f.poly, normal: f.normal });
  }
  for (const o of state.obstacles) occluders.push(obstacleTriangles(o));
  for (const m of state.modules) {
    const p = poses.get(m.id);
    if (!p) continue;
    occluders.push(moduleTriangles(p.pose));
    // Moduloberseite als Fächerfläche (feines Raster), damit der Schatten auf den Modulen sichtbar ist
    const n = p.pose.normal, h = 0.02; // halbe Moduldicke
    faces.push({ poly: p.pose.corners.map((c) => [c[0] + n[0] * h, c[1] + n[1] * h, c[2] + n[2] * h]), normal: n, module: true });
  }
  return { occluders, faces };
}
// Heatmap-Regelung: Die Qualität q (1 … 5, stufenlos) wird je Anlass und Modus so nachgeführt, dass ein
// Heatmap-Bild etwa die Zielzeit braucht (Absenden bis fertig dargestellt):
//   scrub – Slider ziehen / Tag abspielen: 100 ms, danach im Hintergrund in höchster Qualität nachrechnen
//   edit  – Geometrie, Ort, Haken geändert: 300 ms, keine Nachberechnung
const FAN_TARGET_MS = { scrub: 100, edit: 300 };
const fanQ = {}; // `${anlass}|${modus}` → q
const fanModeKey = (e) => (e.allYear ? 'Y' : 'M') + (e.allDay ? 'D' : 'H');
function fanQualityFor(ctx, e) {
  const k = ctx + '|' + fanModeKey(e);
  if (!(k in fanQ)) fanQ[k] = ctx === 'scrub' ? 2 : FAN_QUALITY_DEFAULT;
  return fanQ[k];
}
const fanLog = []; // letzte Heatmap-Zeiten zur Diagnose (window.__fanLog)
function onFanTiming(payload, ms) {
  fanLog.push({ ctx: payload.ctx, mode: payload.modeKey, q: Math.round(payload.quality * 100) / 100, ms: Math.round(ms) });
  if (fanLog.length > 60) fanLog.shift();
  if (!payload.ctx || payload.background) return;
  const k = payload.ctx + '|' + payload.modeKey, q = fanQ[k];
  if (q === undefined) return;
  // Aufwand wächst etwa um den Faktor 5–10 je Stufe (log2 ≈ 2,5–3). Schritt im Log-Raum mit kleiner Verstärkung,
  // weil die Zeit auch mit Uhrzeit/Schattenlänge schwankt und Ergebnisse einen Auftrag verzögert eintreffen.
  const step = Math.max(-0.5, Math.min(0.5, 0.15 * Math.log2(FAN_TARGET_MS[payload.ctx] / Math.max(ms, 1))));
  fanQ[k] = Math.max(1, Math.min(FAN_QUALITY_MAX, q + step));
}
let fanScrubbed = false; // seit dem letzten Loslassen mit reduzierter Qualität gerechnet
/** ctx: 'edit' | 'scrub' | 'final' (Hintergrund, höchste Qualität). */
function updateFan(fresh, ctx = 'edit') {
  if (!fan) return;
  try {
    if (fresh || !fanGeo) fanGeo = buildFanGeo();
    const e = effView();
    const background = ctx === 'final';
    const quality = background ? FAN_QUALITY_MAX : fanQualityFor(ctx, e);
    if (ctx === 'scrub' && quality < FAN_QUALITY_MAX) fanScrubbed = true;
    fan.update({
      quality, ctx, background, modeKey: fanModeKey(e),
      occluders: fanGeo.occluders, faces: fanGeo.faces, bounds: sceneBounds(), lat: state.site.lat, hour: state.view.hour, colors: MONTH_RGB,
      months: e.allYear ? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11] : [state.view.month],
      hours: e.allDay ? dayHours(fanQuality(quality).dt) : null, cumulative: e.allDay,
    });
  } catch (e) { console.warn('ShadowFan-Update fehlgeschlagen', e); }
}
/** Slider losgelassen / Abspielen gestoppt: in höchster Qualität im Hintergrund nachrechnen. */
function fanScrubEnd() {
  if (!fanScrubbed) return;
  fanScrubbed = false;
  updateFan(false, 'final');
}
if (fan) {
  window.__fanQ = fanQ; window.__fanLog = fanLog; // zur Diagnose in der Konsole
  fan.onTiming = onFanTiming;
  fan.onRefining = (on) => U('fanRefining', on);
}

function runCompute() {
  updateFan(true);
  if (!state.modules.length) {
    jobId++; // laufende Ergebnisse verwerfen
    pendingJob = false;
    results = new Map(); heat.clear();
    lastTotals = null;
    requestInstant();
    for (const m of state.modules) applyModuleVisual(m);
    U('showResults', null);
    notifySelection();
    if (!busy) U('setBusy', false);
    return;
  }
  if (busy) { pendingJob = true; return; }
  startJob();
}

function startJob() {
  if (!state.modules.length) { runCompute(); return; }
  const occluders = [];
  for (const r of state.roofs) occluders.push({ tris: roofTriangles(r) });
  for (const o of state.obstacles) occluders.push({ tris: obstacleTriangles(o) });
  const mods = [];
  for (const m of state.modules) {
    const p = poses.get(m.id);
    if (!p) continue;
    const occ = occluders.length;
    occluders.push({ tris: moduleTriangles(p.pose) });
    const sp = moduleSamplePoints(p.pose, m.orient);
    mods.push({ id: m.id, occ, wp: state.moduleType.kwp * 1000, ross: m.mount === 'tilted' ? ROSS.tilted : ROSS.flush, normal: p.pose.normal, points: sp.points, substr: sp.substr, half: sp.half, nSub: sp.nSub, string: strOf(m) });
  }
  const s = state.site;
  jobId++;
  busy = true;
  U('setBusy', true, 0);
  ensureWorker().postMessage({
    jobId,
    params: (() => {
      const prof = climateProfile(s);
      return { lat: s.lat, annualGHI: s.annualGHI, ghi: prof.ghi, diffuse: prof.diffuse, temp: prof.temp, tempCoeff: s.tempCoeff, lossPct: s.lossPct, albedo: s.albedo, model: s.model };
    })(),
    occluders,
    modules: mods,
  });
}

const sum = (a) => a.reduce((x, y) => x + y, 0);

function applyResults(d) {
  results = new Map();
  for (const r of d.results) results.set(r.id, r);
  let annual = 0, annual0 = 0, alone = 0, kwp = 0, count = 0;
  const monthly = new Array(12).fill(0), monthly0 = new Array(12).fill(0);
  for (const m of state.modules) {
    const r = results.get(m.id);
    if (!r) continue;
    count++;
    kwp += state.moduleType.kwp;
    for (let i = 0; i < 12; i++) { monthly[i] += r.monthly[i]; monthly0[i] += r.monthly0[i]; }
    annual += sum(r.monthly); annual0 += sum(r.monthly0); alone += sum(r.monthlyA || r.monthly);
  }
  const sg = new Map();
  for (const m of state.modules) {
    const r = results.get(m.id);
    if (!r) continue;
    const key = strOf(m) || '';
    let e = sg.get(key);
    if (!e) sg.set(key, (e = { name: strOf(m), count: 0, kwp: 0, annual: 0, annual0: 0, loss: 0 }));
    e.count++; e.kwp += state.moduleType.kwp; e.annual += sum(r.monthly); e.annual0 += sum(r.monthly0);
  }
  const strings = [...sg.values()].sort((a, b) => (a.name === null) - (b.name === null) || (a.name || '').localeCompare(b.name || ''));
  for (const e of strings) e.loss = e.annual0 > 0 ? 1 - e.annual / e.annual0 : 0;
  lastTotals = { strings, count, kwp, annual, specific: kwp > 0 ? annual / kwp : 0, loss: annual0 > 0 ? 1 - annual / annual0 : 0, mismatch: annual0 > 0 ? Math.max(0, alone - annual) / annual0 : 0, monthly, monthly0, ms: d.ms };
  updateHeat();
  U('showResults', lastTotals);
  notifySelection();
  U('setBusy', false);
  requestInstant();
}

// ---------------------------------------------------------------- Liveleistung
let instantId = 0;
let instantLast = 0, instantTimer = 0;
let liveMap = new Map(); // id -> { w, w0 }
let liveInfo = null;     // { month, hour }
function requestInstant() {
  clearTimeout(instantTimer); instantTimer = 0;
  instantLast = performance.now();
  if (!state.modules.length) { instantId++; liveMap = new Map(); liveInfo = null; U('showLive', null); return; }
  const e = effView();
  if (e.allYear && e.allDay) {
    // ganzes Jahr + ganzer Tag → Jahresprognose aus den Ertragsergebnissen
    instantId++;
    liveMap = new Map(); liveInfo = null;
    if (lastTotals) U('showLive', { kind: 'year', annualKWh: lastTotals.annual, annual0KWh: sum(lastTotals.monthly0), loss: lastTotals.loss });
    return;
  }
  if (!worker || !results.size) return;
  if (e.allYear) {
    liveMap = new Map(); liveInfo = null;
    worker.postMessage({ type: 'instantMonths', jobId: ++instantId, hour: state.view.hour });
    return;
  }
  worker.postMessage({ type: 'instant', jobId: ++instantId, month: state.view.month, hour: state.view.hour });
}
function applyInstantMonths(d) {
  if (d.jobId !== instantId || !state.modules.length) return;
  U('showLive', { kind: 'yearHour', hour: d.hour, monthsW: d.monthsW, months0W: d.months0W });
}
function requestInstantThrottled() {
  const now = performance.now();
  if (now - instantLast >= 150) requestInstant();
  else if (!instantTimer) instantTimer = setTimeout(requestInstant, 150 - (now - instantLast));
}
function applyInstant(d) {
  if (d.jobId !== instantId || !state.modules.length) return;
  liveMap = new Map();
  for (const m of d.modules || []) liveMap.set(m.id, { w: m.w, w0: m.w0, wa: m.wa ?? m.w, dayWh: m.dayWh, day0Wh: m.day0Wh });
  liveInfo = { month: d.month, hour: d.hour };
  // Ø-Tag des Monats laut Klimaprognose (inkl. Bewölkung)
  let avg = 0;
  const dim = DAYS_IN_MONTH[d.month] || 30;
  for (const m of state.modules) {
    const r = results.get(m.id);
    if (r) avg += (r.monthly[d.month] || 0) / dim;
  }
  const avgDayKWh = results.size ? avg : undefined;
  if (effView().allDay) {
    U('showLive', { kind: 'day', month: d.month, dayKWh: (d.dayWh || 0) / 1000, day0KWh: (d.day0Wh || 0) / 1000, avgDayKWh });
    return;
  }
  U('showLive', { kind: 'instant', month: d.month, hour: d.hour, powerW: d.totalW, power0W: d.total0W,
    dayKWh: (d.dayWh || 0) / 1000, day0KWh: (d.day0Wh || 0) / 1000, avgDayKWh });
}

function updateHeat() {
  heat.clear();
  for (const [id, r] of results) {
    const a = sum(r.monthly), a0 = sum(r.monthly0);
    heat.set(id, lossColorRGB(a0 > 0 ? 1 - a / a0 : 0));
  }
  for (const m of state.modules) applyModuleVisual(m);
}

// ---------------------------------------------------------------- Sonne / Ansicht
let appliedShadows = null;
function applyView() {
  const v = state.view;
  if (fan) fan.setVisible(!!v.heatmap);
  sunviz.setLatitude(state.site.lat);
  sunviz.setVisible(v.showSun);
  sunviz.setTime(v.month, v.hour);
  // Schatten und Heatmap schließen sich aus (Umschalter im Sonne-Panel)
  v.shadows = !v.heatmap;
  if (appliedShadows !== v.shadows) {
    appliedShadows = v.shadows;
    renderer.shadowMap.enabled = v.shadows;
    sunviz.setShadows(v.shadows);
    scene.traverse((o) => {
      const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
      for (const m of mats) m.needsUpdate = true;
    });
  }
}

let playing = false, lastFrame = 0, lastUiRefresh = 0;
function tickPlay(now) {
  const dt = Math.min(0.1, (now - lastFrame) / 1000);
  state.view.hour += dt * 2;
  if (state.view.hour > 22) state.view.hour = 4;
  sunviz.setTime(state.view.month, state.view.hour);
  updateFan(false, 'scrub');
  requestInstantThrottled();
  if (now - lastUiRefresh > 100) { lastUiRefresh = now; U('refresh', state); }
}

// ---------------------------------------------------------------- Kamera
let cameraKind = '3d';
function setCamera(kind) {
  const b = sceneBounds();
  const dist = Math.max(32, 2.4 * b.extent);
  cameraKind = kind;
  if (kind === 'top') {
    camera.up.set(0, 0, -1);
    controls.target.set(b.cx, 0, b.cz);
    camera.position.set(b.cx, dist * 1.2, b.cz + 0.001);
    controls.enableRotate = false;
  } else {
    camera.up.set(0, 1, 0);
    controls.enableRotate = true;
    controls.target.set(b.cx, 2, b.cz);
    camera.position.set(b.cx + dist * 0.6, dist * 0.7, b.cz + dist * 0.9);
  }
  camera.lookAt(controls.target);
  camLimits = null; controls.maxDistance = Infinity; // neu bei der nächsten Bewegung
  controls.update();
}

// ---------------------------------------------------------------- Zeichen-Vorschau
const PREVIEW_MAX = 512;
const previewGeo = new THREE.BufferGeometry();
previewGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array(PREVIEW_MAX * 3), 3).setUsage(THREE.DynamicDrawUsage));
previewGeo.setDrawRange(0, 0);
const previewLine = new THREE.Line(previewGeo, new THREE.LineBasicMaterial({ color: ACCENT, depthTest: false, transparent: true }));
const previewPts = new THREE.Points(previewGeo, new THREE.PointsMaterial({ color: ACCENT, size: 7, sizeAttenuation: false, depthTest: false, transparent: true }));
for (const o of [previewLine, previewPts]) { o.renderOrder = 999; o.frustumCulled = false; o.visible = false; scene.add(o); }

function setPreview(pts) {
  const n = Math.min(pts.length, PREVIEW_MAX);
  const arr = previewGeo.attributes.position.array;
  for (let i = 0; i < n; i++) { arr[i * 3] = pts[i][0]; arr[i * 3 + 1] = pts[i][1]; arr[i * 3 + 2] = pts[i][2]; }
  previewGeo.attributes.position.needsUpdate = true;
  previewGeo.setDrawRange(0, n);
  previewLine.visible = previewPts.visible = n > 0;
}

// ---------------------------------------------------------------- Ghost & Hover
let ghost = null;
function updateGhost(x, z, wall = null, y = 0) {
  if (!ghost) {
    ghost = createModuleMesh({ id: '__ghost', x, z });
    ghost.traverse((o) => {
      o.castShadow = false;
      if (!o.material) return;
      // Materialien klonen: Seitenmaterial wird sonst mit allen echten Modulen geteilt
      const clone = (m) => { const c = m.clone(); c.transparent = true; c.opacity = 0.55; c.depthWrite = false; return c; };
      o.material = Array.isArray(o.material) ? o.material.map(clone) : clone(o.material);
    });
    ghost.userData.kind = 'ghost';
    ghost.userData.topMat = ghost.material[2];
    ghost.userData.texKey = null;
    scene.add(ghost);
  }
  if (wall) {
    const gw = { id: '__ghost', orient: state.moduleDefaults.orient };
    const [p] = placeOnWall(wall, toWall(wall, x, z).s, y, [{ ds: 0, dy: 0, ...moduleDims(gw) }]);
    setOnWall(gw, wall, p.s, p.y);
    updateModuleMesh(ghost, modulePose(gw, state.moduleType, { point: [gw.x, gw.y, gw.z], normal: [wall.n[0], 0, wall.n[1]] }), gw.orient, {});
    ghost.visible = true;
    return;
  }
  const s = surfaceAt(x, z);
  const flat = s.pitch < 5;
  const md = state.moduleDefaults;
  const gm = { id: '__ghost', x, z, mount: flat ? 'tilted' : 'flush', tilt: flat ? md.tiltFlat : s.pitch, azimuth: flat ? md.azimuthFlat : s.azimuth, orient: md.orient };
  const pose = modulePose(gm, state.moduleType, s);
  updateModuleMesh(ghost, pose, gm.orient, {});
  ghost.visible = true;
  ghost.updateMatrixWorld(true);
}
function hideGhost() { if (ghost) ghost.visible = false; }

let hoverMesh = null, hoverKey = null;
function setHoverFace(face) {
  const key = face ? face.roofId + ':' + face.index : null;
  if (key === hoverKey) return;
  hoverKey = key;
  if (hoverMesh) { scene.remove(hoverMesh); disposeObject(hoverMesh); hoverMesh = null; }
  if (!face) return;
  const poly = face.poly;
  const tri = THREE.ShapeUtils.triangulateShape(poly.map((p) => new THREE.Vector2(p[0], p[2])), []);
  const n = face.normal, off = 0.04;
  const pos = [];
  for (const p of poly) pos.push(p[0] + n[0] * off, p[1] + n[1] * off, p[2] + n[2] * off);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(tri.flat());
  hoverMesh = new THREE.Mesh(g, new THREE.MeshBasicMaterial({ color: ACCENT, transparent: true, opacity: 0.45, side: THREE.DoubleSide, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
  hoverMesh.renderOrder = 5;
  scene.add(hoverMesh);
}

// ---------------------------------------------------------------- Pointer-Hilfen
const ndc = new THREE.Vector2();
function setRay(e) {
  const r = canvas.getBoundingClientRect();
  ndc.set(((e.clientX - r.left) / r.width) * 2 - 1, -((e.clientY - r.top) / r.height) * 2 + 1);
  raycaster.setFromCamera(ndc, camera);
}
function hitSurface(e) {
  setRay(e);
  const h = raycaster.intersectObjects([...getFaceMeshes(), ground], false)[0];
  return h ? h.point.clone() : null;
}
/** Vorderste Fläche unter dem Zeiger: { point, distance, face } oder bei einer Hauswand zusätzlich { wall } */
function hitAny(e) {
  setRay(e);
  const h = raycaster.intersectObjects([...getFaceMeshes(), ...wallMeshCache, ground], false)[0];
  if (!h) return null;
  const out = { point: h.point.clone(), distance: h.distance, face: h.object.userData.kind === 'face', wall: null };
  if (h.object.userData.kind === 'roofWall') {
    let bd = 0.05;
    for (const w of roofWalls(state.roofs.find((r) => r.id === h.object.userData.roofId))) {
      const p = toWall(w, h.point.x, h.point.z);
      if (Math.abs(p.d) < bd && p.s > -0.05 && p.s < w.len + 0.05) { bd = Math.abs(p.d); out.wall = w; }
    }
  }
  return out;
}
/** Zeigerstrahl auf der (unbegrenzten) Wandebene, nur von außen: { s, y, distance } */
function hitWallPlane(e, w) {
  setRay(e);
  const { origin: o, direction: d } = raycaster.ray;
  const dn = d.x * w.n[0] + d.z * w.n[1];
  if (dn > -1e-3) return null;
  const t = -toWall(w, o.x, o.z).d / dn;
  return t > 0 ? { s: toWall(w, o.x + d.x * t, o.z + d.z * t).s, y: o.y + d.y * t, distance: t } : null;
}
function toClient(p) {
  const v = new THREE.Vector3(p[0], p[1], p[2]).project(camera), r = canvas.getBoundingClientRect();
  return { clientX: r.left + ((v.x + 1) / 2) * r.width, clientY: r.top + ((1 - v.y) / 2) * r.height };
}
function hitPlane(e, y) {
  setRay(e);
  const p = new THREE.Vector3();
  return raycaster.ray.intersectPlane(new THREE.Plane(new THREE.Vector3(0, 1, 0), -y), p) ? p : null;
}
function pick(e) {
  setRay(e);
  const targets = [...moduleMeshes.values(), ...roofObjs.values(), ...obstacleObjs.values()];
  const hits = raycaster.intersectObjects(targets, true);
  const g = raycaster.intersectObject(ground, false)[0];
  for (const h of hits) {
    if (h.object.isLine || h.object.isPoints) continue;
    if (g && g.distance < h.distance) break;
    let o = h.object;
    while (o && !(o.userData && o.userData.kind)) o = o.parent;
    if (!o) continue;
    const k = o.userData.kind;
    if (k === 'module') return { kind: 'module', id: o.userData.id, point: h.point };
    if (k === 'face' || k === 'roofWall' || k === 'roof') return { kind: 'roof', id: o.userData.roofId ?? o.userData.id, point: h.point };
    if (k === 'obstacle') return { kind: 'obstacle', id: o.userData.id, point: h.point };
  }
  return null;
}
function pickFace(e) {
  setRay(e);
  const h = raycaster.intersectObjects(getFaceMeshes(), false)[0];
  return h ? h.object.userData.face : null;
}

// ---------------------------------------------------------------- Modi
let mode = 'select';
let draw = null; // { pts:[[x,z]], ys:[], cursor:[x,y,z]|null }
let drag = null;
let down = null;
let rubber = null;

function cancelDraw() {
  draw = null;
  setPreview([]);
}
function setMode(m) {
  if (m === 'drawObstacle') m = 'select';
  cancelDraw();
  hideGhost();
  setHoverFace(null);
  mode = m;
  canvas.style.cursor = m === 'select' ? 'default' : 'crosshair';
  if (m.startsWith('draw')) draw = { pts: [], ys: [], cursor: null };
  U('setMode', m);
}

function rectFromPoints(P1, P2, P3) {
  const dx = P2[0] - P1[0], dz = P2[1] - P1[1];
  const L = Math.hypot(dx, dz);
  if (L < 1e-6) return null;
  const ux = dx / L, uz = dz / L;
  const n0 = [-uz, ux];
  const side = (P3[0] - P1[0]) * n0[0] + (P3[1] - P1[1]) * n0[1];
  const s = side >= 0 ? 1 : -1;
  const w = Math.abs(side);
  const toward = [n0[0] * s, n0[1] * s];
  const mid = [(P1[0] + P2[0]) / 2, (P1[1] + P2[1]) / 2];
  const nx = -toward[0], nz = -toward[1]; // vom P3 weg
  let az = Math.atan2(nx, -nz) / DEG;
  if (az < 0) az += 360;
  return { cx: mid[0] + toward[0] * w / 2, cz: mid[1] + toward[1] * w / 2, length: L, width: w, azimuth: az, toward };
}

function updateDrawPreview() {
  if (!draw) return;
  const pts = draw.pts, c = draw.cursor;
  const y = (i) => (draw.ys[i] ?? 0) + 0.06;
  const out = [];
  if (mode === 'drawRoofRect') {
    if (pts.length === 1 && c) out.push([pts[0][0], 0.06, pts[0][1]], [c[0], 0.06, c[2]]);
    else if (pts.length === 2) {
      out.push([pts[0][0], 0.06, pts[0][1]], [pts[1][0], 0.06, pts[1][1]]);
      if (c) {
        const r = rectFromPoints(pts[0], pts[1], [c[0], c[2]]);
        if (r) {
          const ox = r.toward[0] * r.width, oz = r.toward[1] * r.width;
          out.push([pts[1][0] + ox, 0.06, pts[1][1] + oz], [pts[0][0] + ox, 0.06, pts[0][1] + oz], [pts[0][0], 0.06, pts[0][1]]);
        }
      }
    }
  } else if (mode === 'drawRoofPoly') {
    pts.forEach((p, i) => out.push([p[0], y(i), p[1]]));
    if (c && pts.length) out.push([c[0], c[1] + 0.06, c[2]]);
  }
  setPreview(out);
}

function drawCursor(e) {
  const p = hitPlane(e, 0);
  return p ? [p.x, 0, p.z] : null;
}

function addRoofFromDefaults(extra) {
  const d = state.roofDefaults;
  const roof = { id: uid('r'), type: d.type, cx: 0, cz: 0, length: d.length, width: d.width, eaveHeight: d.eaveHeight, pitch: d.pitch, azimuth: d.azimuth, ...(d.hipRun != null ? { hipRun: d.hipRun } : {}), points: [], ...extra };
  state.roofs.push(roof);
  rebuildRoofObj(roof.id);
  updateSunCenter();
  return roof;
}

function finishPoly() {
  if (!draw || draw.pts.length < 3) return;
  const pts = draw.pts.map((p) => [p[0], p[1]]);
  if (mode === 'drawRoofPoly') {
    const d = state.roofDefaults;
    const roof = addRoofFromDefaults({ type: 'free', points: pts, azimuth: d.azimuth });
    setMode('select');
    changed();
    setSelection({ kind: 'roof', id: roof.id });
  }
}

function nearFirst(e) {
  if (!draw || !draw.pts.length || !draw.cursor) return false;
  const f = draw.pts[0], c = draw.cursor;
  if (Math.hypot(f[0] - c[0], f[1] - c[2]) <= 0.4) return true;
  const v = new THREE.Vector3(f[0], draw.ys[0] ?? 0, f[1]).project(camera);
  const r = canvas.getBoundingClientRect();
  const sx = r.left + ((v.x + 1) / 2) * r.width, sy = r.top + ((1 - v.y) / 2) * r.height;
  return Math.hypot(sx - e.clientX, sy - e.clientY) <= 12;
}

function handleClick(e) {
  if (mode === 'placeModule') {
    const h = hitAny(e);
    const p = h && h.wall ? h.point : hitSurface(e);
    if (!p) return;
    const m = { id: uid('m'), x: p.x, z: p.z, orient: state.moduleDefaults.orient, string: null };
    if (h.wall) setOnWall(m, h.wall, toWall(h.wall, p.x, p.z).s, p.y);
    else setOnSurface(m, p.x, p.z);
    state.modules.push(m);
    repose(m);
    changed();
  } else if (mode === 'fillFace') {
    const face = pickFace(e);
    if (!face) return;
    const newIds = refillFaces([{ roofId: face.roofId, faceIndex: face.index }]);
    setSelection(newIds.size ? { kind: 'modules', ids: newIds } : { kind: 'none' });
    changed();
    R();
  } else if (mode === 'placeTree') {
    const p = hitPlane(e, 0);
    if (!p) return;
    const od = state.obstacleDefaults;
    const o = { id: uid('o'), type: 'tree', x: p.x, z: p.z, base: 0, height: od.treeHeight, crownRadius: od.crownRadius };
    state.obstacles.push(o);
    rebuildObstacleObj(o.id);
    changed();
  } else if (mode === 'drawRoofRect') {
    const p = hitPlane(e, 0);
    if (!p) return;
    const pts = draw.pts;
    const last = pts[pts.length - 1];
    if (last && Math.hypot(last[0] - p.x, last[1] - p.z) < 0.05) return;
    pts.push([p.x, p.z]);
    if (pts.length === 3) {
      const r = rectFromPoints(pts[0], pts[1], pts[2]);
      cancelDraw();
      if (r && r.length >= 0.5 && r.width >= 0.5) {
        const type = state.roofDefaults.type === 'free' ? 'gable' : state.roofDefaults.type;
        const roof = addRoofFromDefaults({ type, cx: r.cx, cz: r.cz, length: r.length, width: r.width, azimuth: r.azimuth });
        setMode('select');
        changed();
        setSelection({ kind: 'roof', id: roof.id });
      } else draw = { pts: [], ys: [], cursor: null };
    }
    updateDrawPreview();
  } else if (mode === 'drawRoofPoly') {
    draw.cursor = drawCursor(e) || draw.cursor;
    const c = draw.cursor;
    if (!c) return;
    if (draw.pts.length >= 3 && nearFirst(e)) { finishPoly(); return; }
    const last = draw.pts[draw.pts.length - 1];
    if (last && Math.hypot(last[0] - c[0], last[1] - c[2]) < 0.05) return;
    draw.pts.push([c[0], c[2]]);
    draw.ys.push(c[1]);
    updateDrawPreview();
  }
}

// ---------------------------------------------------------------- Pointer-Events
function roofModuleStarts(roofId) {
  const out = [];
  for (const m of state.modules) {
    const p = poses.get(m.id);
    if (p && p.roofId === roofId) out.push({ m, x: m.x, z: m.z });
  }
  return out;
}
function applyRoofMove(startRoof, starts, dx, dz) {
  const i = state.roofs.findIndex((r) => r.id === startRoof.id);
  if (i < 0) return;
  const nr = translateRoof(startRoof, dx, dz);
  nr.id = startRoof.id;
  state.roofs[i] = nr;
  rebuildRoofObj(nr.id);
  for (const s of starts) { s.m.x = s.x + dx; s.m.z = s.z + dz; }
  for (const s of starts) repose(s.m);
}
function applyObstacleMove(startObs, dx, dz) {
  const i = state.obstacles.findIndex((r) => r.id === startObs.id);
  if (i < 0) return;
  const no = translateObstacle(startObs, dx, dz);
  no.id = startObs.id;
  state.obstacles[i] = no;
  rebuildObstacleObj(no.id);
}

// Module ziehen: Bezugspunkt ist der Fuß des angefassten Moduls (Aufstandspunkt bzw. Mitte der Unterkante an der
// Wand). Wandert der Fuß auf eine Hauswand, hängen die Module dort; an der Wand gilt die Wandebene, bis der Fuß
// deutlich über den Wandrand hinaus ist oder eine andere Fläche davor liegt.
const WALL_LEAVE = 0.6;
function startModuleDrag(e, m) {
  const starts = selectedModules().map((q) => ({ m: q, orig: { ...q }, ...moduleDims(q) }));
  const wall = wallOfModule(m), ps = poses.get(m.id).pose;
  const foot = wall ? [ps.center[0], ps.center[1] - ps.dv / 2, ps.center[2]] : surfaceAt(m.x, m.z).point;
  const c = toClient(foot), h = hitAny(c);
  const base = { starts, wall, anchor: starts.findIndex((s) => s.m === m) };
  // Fuß verdeckt (z. B. von einem Dach): wie bisher relativ zum Zeiger auf Dach/Boden schieben
  if (!wall && !(h && h.point.distanceTo(new THREE.Vector3(...foot)) < 0.5)) return { ...base, off: null, p0: hitSurface(e) };
  return { ...base, off: { x: e.clientX - c.clientX, y: e.clientY - c.clientY }, p0: { x: m.x, z: m.z } };
}
function dragModules(e) {
  const { starts, anchor, off, p0 } = drag;
  const A = starts[anchor], ms = starts.map((s) => s.m);
  let surf = null;
  if (off) {
    const ev = { clientX: e.clientX - off.x, clientY: e.clientY - off.y };
    const h = hitAny(ev);
    let hit = null;
    if (drag.wall) {
      const p = hitWallPlane(ev, drag.wall);
      if (p) {
        const cs = Math.max(0, Math.min(drag.wall.len, p.s)), cy = Math.max(0, Math.min(wallTop(drag.wall, cs), p.y));
        const blocked = h && (h.face || h.wall) && h.distance < p.distance - 0.1;
        if (!blocked && Math.hypot(p.s - cs, p.y - cy) <= WALL_LEAVE) hit = p;
      }
    }
    if (!hit && h && h.wall) { drag.wall = h.wall; hit = hitWallPlane(ev, h.wall); }
    if (hit) {
      const w = drag.wall;
      let items;
      if (starts.every((s) => s.orig.mount === 'wall')) {
        const a = wallOfModule(A.orig);
        items = starts.map((s) => ({ ds: (s.orig.x - A.orig.x) * a.r[0] + (s.orig.z - A.orig.z) * a.r[1], dy: s.orig.y - A.orig.y, du: s.du, dv: s.dv }));
      } else items = layoutForWall(w, starts.map((s) => ({ x: s.orig.x, z: s.orig.z, du: s.du, dv: s.dv })), anchor);
      putGroupOnWall(ms, w, hit.s, hit.y + A.dv / 2, items);
      return true;
    }
    drag.wall = null;
    surf = h && !h.wall ? h.point : hitSurface(ev);
  } else surf = hitSurface(e);
  if (!surf || !p0) return false;
  const aw = A.orig.mount === 'wall' ? wallOfModule(A.orig) : null;
  for (const s of starts) {
    const o = s.orig;
    if (o.mount === 'wall') {
      // Von der Wand genommen: Reihenfolge bleibt, höhere Reihen liegen weiter hinten (zur Wand hin)
      const w = aw || wallOfModule(o);
      const ds = (o.x - A.orig.x) * w.r[0] + (o.z - A.orig.z) * w.r[1], up = aw ? o.y - A.orig.y : 0;
      setOnSurface(s.m, surf.x + w.r[0] * ds - w.n[0] * up, surf.z + w.r[1] * ds - w.n[1] * up);
    } else {
      delete s.m.y; delete s.m.wallRoof;
      Object.assign(s.m, o, { x: o.x + surf.x - p0.x, z: o.z + surf.z - p0.z });
    }
    repose(s.m);
  }
  return true;
}
function onPointerDown(e) {
  if (camSwitching) return; // künstliches Ereignis beim Umschalten Verschieben/Drehen
  if (e.button !== 0) return;
  const ctrl = e.ctrlKey || e.metaKey;
  down = { x: e.clientX, y: e.clientY, moved: false, ctrl };
  hideTip();
  drag = null;
  // Shift darf OrbitControls nie erreichen (würde drehen) – Rechteckauswahl hat Vorrang
  if (e.shiftKey && !ctrl && mode !== 'select') { controls.enabled = false; return; }
  if (mode !== 'select') return;
  if (ctrl) return; // Strg/Cmd: Kamera drehen, kein Objekt-Drag
  const hit = pick(e);
  if (e.shiftKey && (!hit || hit.kind !== 'module')) {
    drag = { type: 'rubber' };
    controls.enabled = false;
    return;
  }
  if (!hit) return;
  if (hit.kind === 'module') {
    let toggle = false;
    if (!isSelectedModule(hit.id)) {
      const ids = e.shiftKey && sel.kind === 'modules' ? new Set(sel.ids) : new Set();
      ids.add(hit.id);
      setSelection({ kind: 'modules', ids });
    } else toggle = true;
    drag = { type: 'module', id: hit.id, toggle, shift: e.shiftKey, ...startModuleDrag(e, getModule(hit.id)) };
    controls.enabled = false;
  } else if (hit.kind === 'roof') {
    setSelection({ kind: 'roof', id: hit.id });
    const roof = state.roofs.find((r) => r.id === hit.id);
    drag = { type: 'roof', y: hit.point.y, p0: hit.point.clone(), startRoof: JSON.parse(JSON.stringify(roof)), starts: roofModuleStarts(hit.id) };
    controls.enabled = false;
  } else if (hit.kind === 'obstacle') {
    setSelection({ kind: 'obstacle', id: hit.id });
    const o = state.obstacles.find((r) => r.id === hit.id);
    drag = { type: 'obstacle', y: hit.point.y, p0: hit.point.clone(), startObs: JSON.parse(JSON.stringify(o)) };
    controls.enabled = false;
  }
}

function updateRubber(e) {
  if (!rubber) {
    rubber = document.createElement('div');
    rubber.style.cssText = 'position:absolute;border:1px dashed #3fa9f5;background:rgba(63,169,245,0.15);pointer-events:none;z-index:20;';
    viewport.appendChild(rubber);
  }
  const vr = viewport.getBoundingClientRect();
  const x0 = Math.min(down.x, e.clientX), x1 = Math.max(down.x, e.clientX);
  const y0 = Math.min(down.y, e.clientY), y1 = Math.max(down.y, e.clientY);
  rubber.style.left = x0 - vr.left + 'px';
  rubber.style.top = y0 - vr.top + 'px';
  rubber.style.width = x1 - x0 + 'px';
  rubber.style.height = y1 - y0 + 'px';
}

// ---------------------------------------------------------------- Hover-Tooltip
const fmt = (v, d = 0) => v.toLocaleString('de-DE', { minimumFractionDigits: d, maximumFractionDigits: d });
const COMPASS = ['N', 'NO', 'O', 'SO', 'S', 'SW', 'W', 'NW'];
let hoverEv = null, hoverRaf = 0, tipShown = false;
function hideTip() {
  hoverEv = null;
  if (tipShown) { tipShown = false; U('hideTooltip'); }
}
function moduleTipHtml(id) {
  const m = getModule(id);
  if (!m) return null;
  // Tatsächliche Lage aus der Pose (dachparallele Module übernehmen Neigung/Azimut der Fläche)
  const pc = poses.get(id);
  const tilt = pc && pc.pose ? pc.pose.tilt : Number(m.tilt) || 0;
  const az = (((pc && pc.pose ? pc.pose.azimuth : Number(m.azimuth)) || 0) % 360 + 360) % 360;
  const dir = COMPASS[Math.round(az / 45) % 8];
  const r = results.get(id), lv = liveMap.get(id);
  const month = liveInfo ? liveInfo.month : state.view.month, hour = liveInfo ? liveInfo.hour : state.view.hour;
  const hh = Math.floor(hour), mm = Math.round((hour - hh) * 60);
  const t = String(mm === 60 ? hh + 1 : hh).padStart(2, '0') + ':' + String(mm === 60 ? 0 : mm).padStart(2, '0');
  // Modulleistung als DC am Modul: ohne Systemverluste (die stecken nur in den Energiesummen)
  const pr = 1 - (Number(state.site.lossPct) || 0) / 100;
  // Modul: was es bei diesem Licht selbst liefern kann (wa); der gemeinsame Strom zeigt sich nur in der Stringleistung
  const now = lv && pr > 0 ? `<b>${fmt(lv.wa / pr)} W DC</b> (max. ${fmt(lv.w0 / pr)} W)` : '–';
  const sunDay = lv && lv.dayWh != null ? fmt(lv.dayWh / 1000, 1) + ' kWh' : '–';
  let day = '–', year = '–', shade = '–', mis = 0;
  if (r) {
    const a = sum(r.monthly), a0 = sum(r.monthly0);
    day = fmt(r.monthly[month] / DAYS_IN_MONTH[month], 1) + ' kWh';
    year = fmt(a) + ' kWh';
    // Schatten = Verlust, den das Modul auch allein hätte; Stringverlust = zusätzlich durch den gemeinsamen Strom
    const al = Math.max(a, sum(r.monthlyA || r.monthly));
    shade = a0 > 0 ? fmt((1 - al / a0) * 100, 1) + ' %' : '–';
    mis = a0 > 0 ? (al - a) / a0 : 0;
  }
  // Zeilen je nach Modus: „Jetzt“ nur bei Monat + Uhrzeit, „Sonnentag“ nur bei festem Monat
  const e = effView();
  const lines = [`<b>Modul</b>${strOf(m) ? ' · String ' + strOf(m) : ' · Einzeln'} · ${m.orient === 'landscape' ? 'Quer' : 'Hoch'} · ${fmt(Math.round(tilt))}° · ${fmt(Math.round(az))}° (${dir})`];
  if (!e.allYear && !e.allDay) lines.push(`Jetzt (klarer Himmel, ${MONTHS[month]} ${t}): ${now}`);
  if (!e.allYear && !e.allDay && strOf(m) && lv && pr > 0) {
    let w = 0, wa = 0, n = 0;
    for (const q of state.modules) {
      const l = strOf(q) === strOf(m) ? liveMap.get(q.id) : null;
      if (l) { w += l.w; wa += l.wa; n++; }
    }
    if (n > 1) lines.push(`String ${strOf(m)} (${n} Module): <b>${fmt(w / pr)} W DC</b>${wa - w > 0.01 * wa ? ` (Summe der Module ${fmt(wa / pr)} W)` : ''}`);
  }
  if (!e.allYear) lines.push(`Sonnentag ${MONTHS[month]}: ${sunDay} · Ø-Tag: ${day}`);
  lines.push(`Jahr: ${year} · Verschattung: ${shade}${mis >= 0.005 ? ` · Stringverlust: ${fmt(mis * 100, 1)} %` : ''}`);
  return lines.join('<br>');
}
function runHover() {
  hoverRaf = 0;
  const e = hoverEv;
  if (!e) return;
  setRay(e);
  const hits = raycaster.intersectObjects([...moduleMeshes.values()], true);
  let id = null;
  for (const h of hits) {
    if (h.object.isLine || h.object.isPoints) continue;
    let o = h.object;
    while (o && !(o.userData && o.userData.kind)) o = o.parent;
    if (o && o.userData.kind === 'module') { id = o.userData.id; break; }
  }
  // Boden/Dach davor verdeckt das Modul?
  if (id != null && hits.length) {
    const g = raycaster.intersectObjects([...getFaceMeshes(), ground], false)[0];
    const mh = hits.find((h) => !h.object.isLine && !h.object.isPoints);
    if (g && mh && g.distance < mh.distance - 0.01) id = null;
  }
  const html = id != null ? moduleTipHtml(id) : null;
  if (html) {
    const vr = viewport.getBoundingClientRect();
    tipShown = true;
    U('showTooltip', e.clientX - vr.left, e.clientY - vr.top, html);
  } else if (tipShown) { tipShown = false; U('hideTooltip'); }
}
function updateHover(e) {
  if (drag || (down && down.moved) || mode === 'drawRoofRect' || mode === 'drawRoofPoly' || e.target !== canvas) { hideTip(); return; }
  hoverEv = e;
  if (!hoverRaf) hoverRaf = requestAnimationFrame(runHover);
}

function onPointerMove(e) {
  lastPointer = e;
  updateHover(e);
  if (down && !down.moved && Math.hypot(e.clientX - down.x, e.clientY - down.y) >= 5) down.moved = true;
  if (drag && down && down.moved) {
    if (drag.type === 'rubber') updateRubber(e);
    else if (drag.type === 'module') {
      if (dragModules(e)) drag.did = true;
    } else if (drag.type === 'roof') {
      const p = hitPlane(e, drag.y);
      if (!p) return;
      applyRoofMove(drag.startRoof, drag.starts, p.x - drag.p0.x, p.z - drag.p0.z);
      drag.did = true;
    } else if (drag.type === 'obstacle') {
      const p = hitPlane(e, drag.y);
      if (!p) return;
      applyObstacleMove(drag.startObs, p.x - drag.p0.x, p.z - drag.p0.z);
      drag.did = true;
    }
    return;
  }
  if (e.target !== canvas || drag) return;
  if (mode === 'placeModule') {
    const h = hitAny(e);
    const p = h && h.wall ? h.point : hitSurface(e);
    if (p) updateGhost(p.x, p.z, h && h.wall, p.y);
  } else if (mode === 'fillFace') {
    setHoverFace(pickFace(e));
  } else if (draw) {
    draw.cursor = drawCursor(e);
    updateDrawPreview();
  }
}

function onPointerUp(e) {
  if (!down) return;
  const d = drag, dn = down;
  down = null; drag = null;
  controls.enabled = true;
  const click = !dn.moved && Math.hypot(e.clientX - dn.x, e.clientY - dn.y) < 5;
  if (d) {
    if (d.type === 'rubber') {
      if (rubber) { rubber.remove(); rubber = null; }
      if (!click) {
        const r = canvas.getBoundingClientRect();
        const x0 = Math.min(dn.x, e.clientX), x1 = Math.max(dn.x, e.clientX), y0 = Math.min(dn.y, e.clientY), y1 = Math.max(dn.y, e.clientY);
        const ids = new Set();
        for (const m of state.modules) {
          const p = poses.get(m.id);
          if (!p) continue;
          const v = new THREE.Vector3(...p.pose.center).project(camera);
          if (v.z > 1) continue;
          const sx = r.left + ((v.x + 1) / 2) * r.width, sy = r.top + ((1 - v.y) / 2) * r.height;
          if (sx >= x0 && sx <= x1 && sy >= y0 && sy <= y1) ids.add(m.id);
        }
        setSelection(ids.size ? { kind: 'modules', ids } : { kind: 'none' });
      } else selectNone();
      return;
    }
    if (d.type === 'module' && click && d.toggle) {
      if (d.shift) {
        const ids = new Set(sel.ids);
        ids.delete(d.id);
        setSelection(ids.size ? { kind: 'modules', ids } : { kind: 'none' });
      } else setSelection({ kind: 'modules', ids: new Set([d.id]) });
      return;
    }
    if (d.did) {
      if (d.type === 'roof') updateSunCenter();
      changed();
    }
    return;
  }
  if (!click) return;
  if (dn.ctrl && mode === 'select') return;
  if (mode === 'select') {
    if (!pick(e)) selectNone();
  } else handleClick(e);
}

canvas.addEventListener('pointerdown', onPointerDown, { capture: true });
window.addEventListener('pointermove', onPointerMove);
window.addEventListener('pointerup', onPointerUp);
canvas.addEventListener('pointerleave', () => { hideGhost(); hideTip(); });
canvas.addEventListener('dblclick', () => {
  if (draw && mode === 'drawRoofPoly' && draw.pts.length >= 3) finishPoly();
});
canvas.addEventListener('contextmenu', (e) => e.preventDefault());

// ---------------------------------------------------------------- Tastatur
/** Wandmodule je Wand als starre Gruppe um ds (entlang) und dy (Höhe) verschieben */
function shiftOnWalls(ms, ds, dy) {
  const groups = new Map();
  for (const m of ms) {
    const w = wallOfModule(m), k = w.roofId + '|' + w.o.join() + '|' + w.azimuth;
    if (!groups.has(k)) groups.set(k, { w, ms: [] });
    groups.get(k).ms.push(m);
  }
  for (const { w, ms: g } of groups.values()) {
    const s0 = toWall(w, g[0].x, g[0].z).s, y0 = g[0].y;
    putGroupOnWall(g, w, s0 + ds, y0 + dy, g.map((m) => ({ ds: toWall(w, m.x, m.z).s - s0, dy: m.y - y0, ...moduleDims(m) })));
  }
}
function moveSelection(dx, dz) {
  if (sel.kind === 'modules') {
    const ms = selectedModules(), onWall = ms.filter((m) => m.mount === 'wall');
    for (const m of ms) if (m.mount !== 'wall') { m.x += dx; m.z += dz; repose(m); }
    // An der Wand: Pfeile hoch/runter = Höhe, links/rechts = entlang der Wand (von außen gesehen)
    shiftOnWalls(onWall, dx, -dz);
  } else if (sel.kind === 'roof') {
    const roof = state.roofs.find((r) => r.id === sel.id);
    if (!roof) return;
    applyRoofMove(JSON.parse(JSON.stringify(roof)), roofModuleStarts(roof.id), dx, dz);
    updateSunCenter();
  } else if (sel.kind === 'obstacle') {
    const o = state.obstacles.find((r) => r.id === sel.id);
    if (!o) return;
    applyObstacleMove(JSON.parse(JSON.stringify(o)), dx, dz);
  } else return;
  changed();
}

// Strg/Cmd während einer Kamerabewegung drücken oder loslassen: sofort zwischen Verschieben und Drehen wechseln.
// OrbitControls legt die Art nur beim Drücken der Maustaste fest – darum die Bewegung künstlich neu ansetzen.
let lastPointer = null, camSwitching = false;
function switchCameraDrag(e) {
  const mod = e.ctrlKey || e.metaKey;
  if (!down || drag || !controls.enabled || mod === !!down.ctrl || !lastPointer || !(lastPointer.buttons & 1)) return;
  const p = lastPointer;
  const init = { pointerId: p.pointerId, pointerType: p.pointerType, isPrimary: true, clientX: p.clientX, clientY: p.clientY,
    screenX: p.screenX, screenY: p.screenY, button: 0, buttons: 1, ctrlKey: mod, metaKey: false, shiftKey: false, bubbles: false };
  camSwitching = true;
  try {
    canvas.dispatchEvent(new PointerEvent('pointerup', { ...init, buttons: 0 }));
    canvas.dispatchEvent(new PointerEvent('pointerdown', init));
  } finally { camSwitching = false; }
  down.ctrl = mod;
}
window.addEventListener('keydown', (e) => { if (e.key === 'Control' || e.key === 'Meta') switchCameraDrag(e); });
window.addEventListener('keyup', (e) => { if (e.key === 'Control' || e.key === 'Meta') switchCameraDrag(e); });

window.addEventListener('keydown', (e) => {
  const t = e.target;
  if (t && (t.tagName === 'INPUT' || t.tagName === 'SELECT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return;
  const k = e.key;
  const mod = e.ctrlKey || e.metaKey;
  if (mod && (k === 'z' || k === 'Z')) { e.preventDefault(); e.shiftKey ? redo() : undo(); return; }
  if (mod && (k === 'y' || k === 'Y')) { e.preventDefault(); redo(); return; }
  if (mod && (k === 'a' || k === 'A')) {
    e.preventDefault();
    if (state.modules.length) setSelection({ kind: 'modules', ids: new Set(state.modules.map((m) => m.id)) });
    return;
  }
  if (mod) return;
  if (k === 'Delete' || k === 'Backspace') { e.preventDefault(); deleteSelection(); }
  else if (k === 'Escape') {
    if (draw && draw.pts.length) { draw.pts = []; draw.ys = []; setPreview([]); }
    else { setMode('select'); selectNone(); }
  } else if (k === 'Enter') { if (draw) finishPoly(); }
  else if (k === 'r' || k === 'R') {
    const ms = selectedModules();
    if (ms.length) {
      for (const m of ms) { m.orient = m.orient === 'portrait' ? 'landscape' : 'portrait'; repose(m); }
      changed();
    }
  } else if ((k === 'q' || k === 'Q' || k === 'e' || k === 'E') && sel.kind === 'roof') {
    const step = e.shiftKey ? 15 : 5;
    rotateRoof(sel.id, (k === 'q' || k === 'Q') ? -step : step);
  } else if (k === 'v' || k === 'V') setMode('select');
  else if (k === 'm' || k === 'M') setMode('placeModule');
  else if (k === 'f' || k === 'F') setMode('fillFace');
  else if (k.startsWith('Arrow')) {
    e.preventDefault();
    const st = e.shiftKey ? 0.5 : 0.05;
    moveSelection(k === 'ArrowLeft' ? -st : k === 'ArrowRight' ? st : 0, k === 'ArrowUp' ? -st : k === 'ArrowDown' ? st : 0);
  }
});

// ---------------------------------------------------------------- Aktionen
function deleteRoof(id) {
  state.roofs = state.roofs.filter((r) => r.id !== id);
  const onRoof = new Set(roofModuleStarts(id).map((s) => s.m.id));
  state.modules = state.modules.filter((m) => !onRoof.has(m.id));
  if (sel.kind === 'roof' && sel.id === id) sel = { kind: 'none' };
  rebuildRoofObj(id);
  syncModules();
  updateSunCenter();
  U('showSelection', { kind: 'none' });
  changed();
  R();
}
function deleteObstacle(id) {
  state.obstacles = state.obstacles.filter((o) => o.id !== id);
  if (sel.kind === 'obstacle' && sel.id === id) sel = { kind: 'none' };
  rebuildObstacleObj(id);
  changed();
  R();
}
function deleteSelection() {
  if (sel.kind === 'modules') {
    const ids = sel.ids;
    state.modules = state.modules.filter((m) => !ids.has(m.id));
    sel = { kind: 'none' };
    syncModules();
    changed();
    R();
  } else if (sel.kind === 'roof') deleteRoof(sel.id);
  else if (sel.kind === 'obstacle') deleteObstacle(sel.id);
}

function undo() {
  if (hIndex <= 0) return;
  hIndex--;
  restoreSnapshot(history[hIndex]);
}
function redo() {
  if (hIndex >= history.length - 1) return;
  hIndex++;
  restoreSnapshot(history[hIndex]);
}

function loadState(obj) {
  replaceState(obj);
  sel = { kind: 'none' };
  results = new Map(); heat.clear();
  cancelDraw();
  rebuildAll();
  applyView();
  U('refresh', state);
  U('showSelection', { kind: 'none' });
  U('showResults', null);
}

function buildDemo() {
  const d = state.roofDefaults;
  const roof = { id: uid('r'), type: 'gable', cx: 0, cz: 0, length: 12, width: 9, eaveHeight: d.eaveHeight, pitch: 35, azimuth: 180, points: [] };
  state.roofs.push(roof);
  rebuildRoofObj(roof.id);
  const geo = roofGeometry(roof);
  let best = null, bs = -Infinity;
  for (const f of geo.faces) {
    if (f.pitch >= 5 && f.normal[2] > bs) { bs = f.normal[2]; best = f; } // +z = Süden
  }
  if (best) {
    for (const m of fillFace(best, state.moduleType, state.moduleDefaults) || []) state.modules.push({ id: uid('m'), ...m });
  }
  // Hoher Baum südwestlich neben dem Giebel: verschattet nachmittags einen Teil der Module (ca. 16 % Verlust)
  const tree = { id: uid('o'), type: 'tree', x: -10, z: 5.5, base: 0, height: 14, crownRadius: 3.5 };
  state.view.hour = 15; // Beispiel startet nachmittags, damit der Baumschatten auf den Modulen sichtbar ist
  state.obstacles.push(tree);
  rebuildObstacleObj(tree.id);
}

function rotateRoof(id, deltaDeg) {
  const roof = state.roofs.find((r) => r.id === id);
  if (!roof || !deltaDeg) return;
  const a = deltaDeg * DEG, c = Math.cos(a), s = Math.sin(a);
  const [px, pz] = roofCentroid(roof); // parametrisch: (cx, cz)
  const rot = (x, z) => [px + (x - px) * c - (z - pz) * s, pz + (x - px) * s + (z - pz) * c];
  const starts = roofModuleStarts(id);
  const wrap = (v) => ((v % 360) + 360) % 360;
  if (roof.type === 'free') {
    roof.points = (roof.points || []).map((q) => rot(q[0], q[1]));
    if (typeof roof.cx === 'number' && typeof roof.cz === 'number') { const q = rot(roof.cx, roof.cz); roof.cx = q[0]; roof.cz = q[1]; }
  }
  roof.azimuth = wrap((Number(roof.azimuth) || 0) + deltaDeg);
  for (const st of starts) {
    const q = rot(st.x, st.z);
    st.m.x = q[0]; st.m.z = q[1];
    if (st.m.mount !== 'flush') st.m.azimuth = wrap((Number(st.m.azimuth) || 0) + deltaDeg);
  }
  rebuildRoofObj(id);
  for (const st of starts) repose(st.m);
  updateSunCenter();
  changed();
  U('refresh', state);
}

function getSelection() {
  if (sel.kind === 'modules') return { kind: 'modules', ids: [...sel.ids] };
  if (sel.kind === 'roof' || sel.kind === 'obstacle') return { kind: sel.kind, id: sel.id };
  return { kind: 'none' };
}

const R = () => U('refresh', state);

function finishRefill(faces) {
  const newIds = refillFaces(faces);
  setSelection(newIds.size ? { kind: 'modules', ids: newIds } : { kind: 'none' });
  changed();
  R();
}

// ---------------------------------------------------------------- Klimadaten
let climateTimer = 0, climateAbort = null;
async function loadClimate() {
  clearTimeout(climateTimer);
  if (climateAbort) climateAbort.abort();
  const ctl = climateAbort = new AbortController();
  const { lat, lon } = state.site;
  U('setClimateStatus', { state: 'loading' });
  try {
    const c = await fetchClimate(lat, lon, { signal: ctl.signal });
    if (ctl.signal.aborted) return;
    state.site.climate = c;
    U('setClimateStatus', { state: 'ok' });
    scheduleCompute(); scheduleSave(); R();
  } catch (err) {
    if (ctl.signal.aborted) return;
    U('setClimateStatus', { state: 'error', message: (err && err.message) || 'Klimadaten konnten nicht geladen werden' });
  } finally {
    if (climateAbort === ctl) climateAbort = null;
  }
}

const app = {
  state,
  get mode() { return mode; },
  setMode,
  updateSite(p) {
    Object.assign(state.site, p);
    sunviz.setLatitude(state.site.lat);
    sunviz.setTime(state.view.month, state.view.hour);
    scheduleCompute(); scheduleSave();
    updateFan(false);
    R();
  },
  searchPlace(q) { return geocode(q); },
  setPlace(hit) {
    if (!hit) return;
    clearTimeout(climateTimer);
    // Neuer Ort: alte Klimadaten verwerfen, damit nie Daten eines anderen Orts gelten
    Object.assign(state.site, { locMode: 'address', lat: Math.round(hit.lat * 1e4) / 1e4, lon: Math.round(hit.lon * 1e4) / 1e4, place: hit.label || '', climate: null });
    scheduleCompute();
    sunviz.setLatitude(state.site.lat);
    sunviz.setTime(state.view.month, state.view.hour);
    updateFan(false);
    scheduleSave(); R();
    return loadClimate();
  },
  loadClimate() { return loadClimate(); },
  setLocMode(mode) {
    const s = state.site;
    if (mode !== 'address' && mode !== 'manual') return;
    if (s.locMode === mode) return;
    // Manuell startet mit den Werten des gefundenen Orts
    if (mode === 'manual' && s.climate && Number.isFinite(s.climate.annual)) s.annualGHI = Math.round(s.climate.annual);
    s.locMode = mode;
    U('setClimateStatus', { state: 'idle' });
    scheduleCompute(); scheduleSave(); R();
  },
  clearClimate() {
    if (climateAbort) climateAbort.abort();
    state.site.climate = null;
    U('setClimateStatus', { state: 'idle' });
    scheduleCompute(); scheduleSave(); R();
  },
  updateModuleType(p) {
    const faces = getRefillFaces();
    Object.assign(state.moduleType, p);
    if (faces) { finishRefill(faces); return; }
    for (const m of state.modules) repose(m);
    scheduleCompute(); scheduleSave();
    R();
  },
  updateModuleDefaults(p) {
    const faces = getRefillFaces();
    Object.assign(state.moduleDefaults, p);
    if (faces) { finishRefill(faces); return; }
    scheduleSave(); R();
  },
  updateRoofDefaults(p) { Object.assign(state.roofDefaults, p); scheduleSave(); R(); },
  updateObstacleDefaults(p) { Object.assign(state.obstacleDefaults, p); scheduleSave(); R(); },
  addRoofCenter() {
    const d = state.roofDefaults;
    const cx = Math.round(controls.target.x), cz = Math.round(controls.target.z);
    const extra = { cx, cz };
    if (d.type === 'free') {
      const hl = d.length / 2, hw = d.width / 2;
      extra.points = [[cx - hl, cz - hw], [cx + hl, cz - hw], [cx + hl, cz + hw], [cx - hl, cz + hw]];
    }
    const roof = addRoofFromDefaults(extra);
    changed();
    setSelection({ kind: 'roof', id: roof.id });
  },
  updateRoof(id, p) {
    const r = state.roofs.find((x) => x.id === id);
    if (!r) return;
    Object.assign(r, p);
    rebuildRoofObj(id);
    for (const m of state.modules) repose(m);
    updateSunCenter();
    changed();
    R();
  },
  rotateRoof,
  getSelection,
  deleteRoof,
  selectRoof(id) { if (id == null) { app.clearSelection(); return; } setSelection({ kind: 'roof', id }); R(); },
  clearSelection() { selectNone(); U('showSelection', { kind: 'none' }); R(); },
  updateSelectedModules(p) {
    const ms = selectedModules();
    if (p.mount === 'wall') {
      // An die nächste Hauswand hängen (Reihen übereinander)
      const free = ms.filter((m) => m.mount !== 'wall');
      if (!free.length) return;
      const w = nearestWall(allWalls(), free[0].x, free[0].z, free[0].azimuth);
      if (!w) { U('toast', 'Keine Hauswand vorhanden – zuerst ein Dach anlegen.'); notifySelection(); return; }
      const it = layoutForWall(w, free.map((m) => ({ x: m.x, z: m.z, ...moduleDims(m) })), 0);
      putGroupOnWall(free, w, toWall(w, free[0].x, free[0].z).s, 0, it);
    } else if ('bottom' in p) {
      // Höhe der Unterkante; mehrere Reihen behalten ihren Abstand
      const wm = ms.filter((m) => m.mount === 'wall');
      if (wm.length) shiftOnWalls(wm, 0, p.bottom - Math.min(...wm.map((m) => m.y - moduleDims(m).dv / 2)));
    } else for (const m of ms) {
      if (p.mount && m.mount === 'wall') { // von der Wand: davor auf den Boden stellen
        const w = wallOfModule(m);
        setOnSurface(m, m.x + w.n[0], m.z + w.n[1]);
      }
      Object.assign(m, p);
      repose(m);
    }
    if ('string' in p) for (const m of state.modules) applyModuleVisual(m); // Badges aller Module (an/aus)
    changed();
    R();
  },
  deleteSelection,
  clearModules() {
    state.modules = [];
    if (sel.kind === 'modules') sel = { kind: 'none' };
    syncModules();
    changed();
    R();
  },
  updateObstacle(id, p) {
    const o = state.obstacles.find((x) => x.id === id);
    if (!o) return;
    Object.assign(o, p);
    rebuildObstacleObj(id);
    changed();
    R();
  },
  deleteObstacle,
  selectObstacle(id) { if (id == null) { app.clearSelection(); return; } setSelection({ kind: 'obstacle', id }); R(); },
  async photoUpload(file) {
    try {
      const img = await loadPhotoFile(file);
      state.photo = { dataUrl: img.dataUrl, pxWidth: img.pxWidth, pxHeight: img.pxHeight, metersPerPx: 0.05, rotation: 0, offsetX: 0, offsetZ: 0, opacity: 0.9, visible: true, refLine: null, refLength: null };
      rebuildPhoto();
      U('refresh', state);
      scheduleSave();
      await app.photoReference();
    } catch (err) {
      console.error(err);
      U('toast', 'Foto konnte nicht geladen werden.');
    }
  },
  async photoReference() {
    if (!state.photo) return;
    const res = await openReferenceDialog(state.photo);
    if (res && state.photo) {
      Object.assign(state.photo, res);
      rebuildPhoto();
      U('refresh', state);
      scheduleSave();
    }
  },
  updatePhoto(p) {
    if (!state.photo) return;
    const keys = Object.keys(p);
    Object.assign(state.photo, p);
    if (photoMesh && keys.every((k) => k === 'opacity' || k === 'visible')) {
      photoMesh.visible = state.photo.visible !== false;
      const mats = Array.isArray(photoMesh.material) ? photoMesh.material : [photoMesh.material];
      for (const m of mats) m.opacity = state.photo.opacity;
    } else rebuildPhoto();
    scheduleSave();
  },
  removePhoto() {
    state.photo = null;
    rebuildPhoto();
    U('refresh', state);
    scheduleSave();
  },
  updateView(p) {
    const wasHeat = !!state.view.heatmap;
    Object.assign(state.view, p);
    const v = state.view;
    // Heatmap braucht einen Zeitraum: ohne „ganzes Jahr“ und ohne „ganzer Tag“ ergibt sie keinen Sinn → aus.
    // Beim nächsten Einschalten startet sie wieder mit „ganzes Jahr“.
    if (v.heatmap && v.allYear === false && !v.allDay) {
      if ('heatmap' in p) v.allYear = true;          // gerade eingeschaltet → Standardzeitraum
      else { v.heatmap = false; v.allYear = true; }  // letzter Haken entfernt → Heatmap aus
    }
    const heatChanged = !!v.heatmap !== wasHeat;
    if (heatChanged) p = { ...p, heatmap: v.heatmap };
    applyView();
    if (heatChanged) for (const m of state.modules) applyModuleVisual(m);
    if (fan && 'heatmap' in p) fan.setVisible(!!state.view.heatmap);
    // Fächer nur neu rechnen, wenn sich etwas Wirksames ändert (im Tagesmodus ist die Uhrzeit egal, im Jahresmodus der Monat)
    const e = effView();
    if ('allYear' in p || 'allDay' in p || 'heatmap' in p) updateFan(false);
    else if (('hour' in p && !e.allDay) || ('month' in p && !e.allYear)) updateFan(false, 'scrub');
    if (['hour', 'month', 'allYear', 'allDay', 'heatmap'].some((k) => k in p)) requestInstantThrottled();
    scheduleSave();
    if (!playing) R();
  },
  playDay(on) {
    playing = !!on;
    lastFrame = performance.now();
    if (!playing) { U('refresh', state); fanScrubEnd(); }
  },
  /** Monats-/Uhrzeit-Slider losgelassen */
  scrubEnd() { fanScrubEnd(); },
  setCamera,
  undo, redo,
  /** Autosave sofort schreiben (vor dem Neuladen der Seite). */
  saveLocal: saveNow,
  save() {
    const blob = new Blob([JSON.stringify({ app: 'solarplanner', version: 1, state }, null, 1)], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = 'solarplanner-projekt.json';
    document.body.appendChild(a);
    a.click();
    setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1000);
  },
  async load(file) {
    try {
      const obj = JSON.parse(await file.text());
      const s = obj && obj.state ? obj.state : obj;
      if (!s || !Array.isArray(s.roofs) || !Array.isArray(s.modules) || !Array.isArray(s.obstacles)) throw new Error('Ungültiges Projekt');
      loadState(s);
      changed();
      U('toast', 'Projekt geladen.');
    } catch (err) {
      console.error(err);
      U('toast', 'Datei konnte nicht geladen werden.');
    }
  },
  newProject() {
    loadState(defaultState());
    changed();
    setCamera('3d');
  },
  // Debug-Zugriff
  surfaceAt,
};
window.app = app;

// ---------------------------------------------------------------- Start
ui = initUI(app);

let loaded = false;
try {
  const raw = localStorage.getItem(STORAGE_KEY);
  if (raw) {
    const obj = JSON.parse(raw);
    const s = obj && obj.state ? obj.state : null;
    if (s && Array.isArray(s.roofs) && Array.isArray(s.modules) && Array.isArray(s.obstacles)) {
      loadState(s);
      loaded = true;
    }
  }
} catch (e) { console.warn('Autosave konnte nicht geladen werden', e); }

if (!loaded) {
  rebuildAll();
  buildDemo();
  rebuildAll();
  applyView();
  U('refresh', state);
}
pushHistory();
U('setLists', state);
U('setMode', mode);
setCamera('3d');
scheduleCompute();

renderer.setAnimationLoop((now) => {
  if (playing) { tickPlay(now); lastFrame = now; }
  controls.update();
  keepNearModel();
  renderer.render(scene, camera);
});
