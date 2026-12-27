# Solarplaner 3D – Architektur & Schnittstellen

Statische Web-App, kein Build. Start: `python3 -m http.server 8080` im Projektordner, dann http://localhost:8080.
UI-Sprache: **Deutsch**. Three.js **0.160.0** per Importmap (jsdelivr):

```html
<script type="importmap">
{ "imports": {
  "three": "https://cdn.jsdelivr.net/npm/three@0.160.0/build/three.module.js",
  "three/addons/": "https://cdn.jsdelivr.net/npm/three@0.160.0/examples/jsm/"
} }
</script>
```

Alle JS-Dateien sind ES-Module (`import * as THREE from 'three'`). Keine weiteren Abhängigkeiten.

## Dateien & Verantwortung

| Datei | Inhalt | Status |
|---|---|---|
| `js/solar.js` | Sonnenstand, Klimatabellen, Farbverläufe (Hauptthread + Worker) | fertig |
| `js/shading-worker.js` | Raytracing-Verschattung + Monatsertrag (Web Worker, `type:'module'`) | fertig |
| `js/roofs.js` | Dachgeometrie (Flach, Sattel, Pult, Walm, Freiform) → THREE-Objekte + Dreiecke | Worker A |
| `js/obstacles.js` | Hindernisse (Freiform-Prisma, Baum) → THREE-Objekte + Dreiecke | Worker A |
| `js/modules.js` | Modul-Pose, Mesh, Abtastpunkte, Fläche füllen | Worker B |
| `js/sunviz.js` | Sonnenbahnen, Sonne, DirectionalLight, Kompass | Worker C |
| `js/photo.js` | Foto laden/verkleinern, Referenzlinien-Dialog, Boden-Mesh | Worker C |
| `index.html`, `css/style.css`, `js/ui.js` | Layout, Sidebar, Toolbar, Ergebnis-Panel, Diagramm | Worker D |
| `js/main.js` | Szene, State, Interaktion, Undo, Worker-Orchestrierung | Worker E |

## Konventionen

- Einheiten: Meter, Grad, kWh. Szene: **x = Osten, y = oben, z = Süden** (Norden = −z).
- Azimut: 0 = N, 90 = O, 180 = S, 270 = W. `dirFromAzimuth(az) = [sin az, 0, −cos az]`.
- Vektoren in reinen Datenstrukturen als Arrays `[x,y,z]`; THREE-Typen nur in Render-Code.
- IDs: Strings, erzeugt von `main.js` (`uid('r')`, `uid('m')`, `uid('o')`).
- Alle Geometrie wird in **Weltkoordinaten** erzeugt (Gruppen-Transform = Identität), damit Dreiecke direkt in den Worker gehen.
- Farben: Dachflächen geneigt `#b5523b` (Ziegel), flach `#8a8f98`, Wände `#e8e2d6`, Hindernisse `#7b7f87`, Baumkrone `#3f7d3a`, Stamm `#6b4a2b`. Auswahl-Hervorhebung: Akzent `#3fa9f5` (Emissive oder Outline).
- Alle Meshes: `castShadow = receiveShadow = true` (außer Linien/Helfer).

## State (gehalten in `main.js`, als JSON speicherbar)

```js
state = {
  site: { lat: 51.0, annualGHI: 1100, lossPct: 14, albedo: 0.2, model: 'bypass' /* | 'linear' */ },
  photo: null | { dataUrl, pxWidth, pxHeight, metersPerPx: 0.05, rotation: 0, offsetX: 0, offsetZ: 0,
                  opacity: 0.9, visible: true, refLine: [[x1,y1],[x2,y2]] | null, refLength: null },
  roofDefaults: { type: 'gable', length: 12, width: 9, eaveHeight: 6, pitch: 35, azimuth: 180 },
  roofs: [ Roof ],
  moduleType: { length: 1.72, width: 1.13, kwp: 0.43 },
  moduleDefaults: { orient: 'portrait', tiltFlat: 15, azimuthFlat: 180, margin: 0.3, gap: 0.02, rowGap: 0.6 },
  modules: [ Module ],
  obstacleDefaults: { height: 1.5, treeHeight: 8, crownRadius: 2.5 },
  obstacles: [ Obstacle ],
  view: { showSun: true, month: 5 /*0..11*/, hour: 12, shadows: true, heatmap: true },
}
```

### Roof
```js
{ id, type: 'flat'|'gable'|'mono'|'hip'|'free',
  cx, cz, length, width,        // parametrisch: Grundriss-Mitte, Länge entlang lokal x, Breite entlang lokal z
  eaveHeight, pitch,            // Traufhöhe (m), Neigung (°)
  azimuth,                      // parametrisch: Azimut der Vorderseite (+lz). free: Azimut der Fallrichtung der Fläche
  points: [[x,z], ...] }        // nur free: Grundriss-Polygon in Weltkoordinaten
```
Lokal→Welt (parametrisch): ρ = (azimuth − 180)°, c = cos ρ, s = sin ρ
`toWorld(lx, y, lz) = [cx + lx·c − lz·s, y, cz + lx·s + lz·c]`  (ρ=0 → Vorderseite zeigt nach Süden).

Dachtypen (lokal, L = length, W = width, H = eaveHeight, t = tan(pitch)):
- **flat**: Fläche auf y=H über dem Rechteck.
- **mono** (Pult/„Schräg“): fällt Richtung +lz. y(lz) = H + (W/2 − lz)·t. Vorne H, hinten H + W·t.
- **gable** (Sattel): First entlang lx bei lz=0, Firsthöhe H + (W/2)·t, zwei Flächen.
- **hip** (Walm): bei L ≥ W: run = W/2, First von lx=−L/2+run bis L/2−run auf Höhe H+run·t; 2 Trapeze + 2 Dreiecke. Bei L < W analog mit First entlang lz (run = L/2).
- **free**: Polygon `points`, ebene Fläche. dir = dirFromAzimuth(azimuth); dmax = max(dir·p); Höhe y(p) = H + t·(dmax − dir·p) (also H an der tiefsten Kante, steigt hangaufwärts). Wände vom Boden bis zur Fläche.

### Module
```js
{ id, x, z,                       // Mittelpunkt (Grundriss); Höhe & Orientierung ergeben sich beim „Setzen“ auf die Fläche
  mount: 'flush'|'tilted',        // flush = parallel zur Dachfläche; tilted = aufgeständert mit eigener Neigung/Azimut
  tilt, azimuth,                  // nur für tilted relevant (bei flush = Werte der Fläche, nur Anzeige)
  orient: 'portrait'|'landscape' }
```

### Obstacle
```js
{ id, type: 'prism', points: [[x,z],...], base, height }       // Prisma von y=base bis y=base+height
{ id, type: 'tree', x, z, base: 0, height: 8, crownRadius: 2.5 } // Stamm + Krone (Ikosaeder, Detail 1), Krone oben bündig mit height
```

## Modul-Schnittstellen

### `js/roofs.js` (Worker A)
```js
export const ROOF_TYPES = { flat:'Flachdach', gable:'Satteldach', mono:'Pultdach (schräg)', hip:'Walmdach', free:'Freiform' };
export function roofGeometry(roof)
  // → { faces: [Face], walls: [ [[x,y,z],...] ] }   rein (ohne THREE)
  // Face = { roofId, index, poly: [[x,y,z],...] (CCW von oben), normal: [x,y,z] (y>0, normiert),
  //          pitch: Grad, azimuth: Grad (azimuthOfNormal; bei pitch<1 → 180) }
export function buildRoofObject(roof, { selected = false } = {})
  // → THREE.Group, userData {kind:'roof', id}
  //   Kinder: je Fläche ein Mesh, userData {kind:'face', roofId, faceIndex, face}
  //           Wände als Mesh userData {kind:'roofWall', roofId}; Kanten als LineSegments (dunkel)
  //   selected → Flächen leicht emissiv in Akzentfarbe
export function roofTriangles(roof)   // → Float32Array (9 Floats/Dreieck), Flächen + Wände
export function roofCentroid(roof)    // → [x,z]
export function translateRoof(roof, dx, dz) // → neues Roof-Objekt (cx/cz bzw. points verschoben)
```
Triangulierung: Flächen über xz-Projektion mit `THREE.ShapeUtils.triangulateShape` (Freiform kann konkav sein). Wände: Fächer-Triangulierung (konvex). Material `side: THREE.DoubleSide`, `polygonOffset` für Flächen gegen Z-Fighting.

### `js/obstacles.js` (Worker A)
```js
export function buildObstacleObject(obs, { selected = false } = {}) // → THREE.Group userData {kind:'obstacle', id}; alle Kind-Meshes userData {kind:'obstacle', id}
export function obstacleTriangles(obs)          // → Float32Array
export function translateObstacle(obs, dx, dz)  // → neues Objekt
```

### `js/modules.js` (Worker B)
```js
export function modulePose(m, moduleType, surface)
  // surface = { point:[x,y,z] (Treffer unter (m.x,m.z)), normal:[x,y,z] (Flächennormale; Boden = [0,1,0]), pitch, azimuth }
  // → Pose = { center:[3], normal:[3], u:[3], v:[3], du, dv, tilt, azimuth, corners:[[3]x4] }
  // mount 'flush' ODER Fläche nahezu eben & mount 'flush' → Modulnormale = Flächennormale.
  // mount 'tilted' → n = sin(tilt)·dirFromAzimuth(az) + cos(tilt)·up; v = −cos(tilt)·dirH + sin(tilt)·up
  // flush: v = Hangaufwärts-Richtung in der Fläche (bei ebener Fläche: −dirFromAzimuth(180) = Norden).
  // u = normalize(n × v). portrait: dv = length, du = width; landscape umgekehrt.
  // Anheben: Ecken berechnen (Mitte = surface.point), für jede Ecke Flächenhöhe an deren (x,z) über Ebene(point, normal)
  //   bestimmen, gesamtes Modul so anheben, dass min(ecke.y − flächenhöhe) = Abstand (flush 0.08, tilted 0.15).
export function createModuleMesh(m)   // → THREE.Mesh (Box dünn 0.04), userData {kind:'module', id}; eigene Material-Instanz für Oberseite
export function updateModuleMesh(mesh, pose, orient, { selected=false, heatRGB=null } = {})
  // Transform über Matrix4.makeBasis(u, n, v) + Skalierung (du, 0.04, dv), Position = center.
  // Oberseite: Canvas-Textur mit Zellraster (dunkelblau #1b2a4a, Zellfugen heller, Rahmen silber); portrait/landscape korrekt.
  // heatRGB [r,g,b] 0..255 → Oberseiten-Farbe tönen (material.color); null → weiß.
  // selected → Outline (EdgesGeometry-Kind, Akzentfarbe) sichtbar.
export function moduleSamplePoints(pose, orient)
  // → { points: [[x,y,z]...] (18 = 3 quer × 6 längs, auf Moduloberfläche), substr: [0..2 je Punkt], nSub: 3 }
  // 3 Bypass-Substrings = Streifen ENTLANG der Modul-Längsachse (aufgeteilt über die kurze Seite).
export function moduleTriangles(pose) // → Float32Array, 2 Dreiecke der Oberseite (für Worker-Occluder)
export function fillFace(face, moduleType, defaults)
  // face: Face aus roofGeometry (oder Boden nicht nötig). defaults = state.moduleDefaults.
  // → [{x, z, mount, tilt, azimuth, orient}]
  // Fläche geneigt (pitch ≥ 5°): mount 'flush', Raster in Flächenebene (Achse a = horizontal entlang Fläche, b = hangaufwärts),
  //   Teilung = Maß + gap. Fläche eben: mount 'tilted' mit tiltFlat/azimuthFlat, Reihen quer zum Azimut,
  //   Reihenteilung = dv·cos(tilt) + rowGap.
  // Gültig, wenn alle 4 Ecken der Grundfläche im Polygon liegen UND Abstand zu jeder Kante ≥ margin.
  // Pro Reihe gierig von links füllen (Suchschritt 0.05 m), danach Reihe mittig im freien Bereich zentrieren.
```

### `js/sunviz.js` (Worker C)
```js
export class SunViz {
  constructor(scene)           // fügt Gruppe + DirectionalLight (castShadow, mapSize 4096, bias −0.0005, normalBias 0.02) hinzu
  setLatitude(lat)
  setCenter(x, z, radius)      // Mittelpunkt/Radius der Sonnenbahnen; Schattenkamera auf ±radius·0.8 anpassen
  setVisible(bool)             // Bahnen, Sonne, Labels; Licht bleibt aktiv
  setTime(month /*0..11*/, hour) // Sonne auf Bahn setzen, Licht ausrichten; unter Horizont → Licht-Intensität 0
  setShadows(bool)
  getSunDir()                  // → [x,y,z]
  light                        // THREE.DirectionalLight
}
```
- 12 Bahnen (Tag 21 jedes Monats, `sunVector`, Schritt 0.1 h, nur Elevation ≥ 0), Farbe `monthColorHex(m)` (Juni gelb → Dez dunkelrot).
- Stundenpunkte (kleine Kugeln) auf jeder Bahn bei vollen Stunden.
- Text-Sprites: „21. Jun“, „21. Mär/Sep“, „21. Dez“ am Mittagspunkt; Uhrzeiten 6…18 entlang der Juni-Bahn.
- Sonne: leuchtende Kugel (MeshBasicMaterial) + additiver Glow-Sprite, Farbe des aktuellen Monats.
- Kompassring am Boden (Radius = radius) mit N/O/S/W-Sprites, N rot hervorgehoben.

### `js/photo.js` (Worker C)
```js
export async function loadPhotoFile(file) // → { dataUrl (JPEG 0.85, max 2048 px Kante), pxWidth, pxHeight }
export function openReferenceDialog(photo)
  // Modal (eigenes <style> injizieren, Klassen-Präfix .ph-): Bild auf Canvas einpassen, Mausrad-Zoom + Rechtsklick/Mitteltaste-Pan,
  // Linie per Ziehen (Endpunkte nachträglich verschiebbar), Eingabe „Länge in m“, Anzeige Pixel-Länge & m/px.
  // → Promise<{ metersPerPx, refLine, refLength } | null>  (null = Abbrechen)
export function buildPhotoMesh(photo)  // → THREE.Mesh | null; PlaneGeometry(pxW·mpp, pxH·mpp) liegend bei y=0.02,
  // Position (offsetX, 0.02, offsetZ), Drehung um y = −rotation°, transparent mit opacity, depthWrite false,
  // Bild-Oben = Norden (−z). receiveShadow true. userData {kind:'photo'}.
```

### `js/ui.js`, `index.html`, `css/style.css` (Worker D)
Layout: Topbar (Titel „Solarplaner 3D“, Neu, Speichern, Laden, Undo, Redo) · linke Sidebar 330 px (Akkordeon-Abschnitte) · `#viewport` (Mitte, `position:relative`, hier hängt main.js den Canvas ein) mit überlagerter Werkzeugleiste oben + Hinweisleiste unten · rechte Ergebnis-Sidebar 320 px. Dunkles Theme, Akzent Solar-Amber `#f5a623`.

```js
export function initUI(app)   // → ui
ui.refresh(state)             // alle Eingaben aus dem State befüllen (nach Laden/Undo)
ui.setMode(mode)              // aktiven Werkzeug-Button markieren, Hinweistext setzen
ui.showSelection(sel)         // sel: {kind:'none'} | {kind:'modules', modules:[Module], annual, loss}
                              //      | {kind:'roof', roof} | {kind:'obstacle', obstacle}
ui.showResults(res)           // res: null | { count, kwp, annual, specific, loss, monthly:[12], monthly0:[12], ms }
ui.setBusy(busy, progress)    // „Berechne…“-Anzeige
ui.setLists(state)            // Listen der Dächer und Hindernisse (Klick = auswählen, × = löschen)
ui.toast(msg)
```
Sidebar-Abschnitte:
1. **Standort & Klima**: Breitengrad, Globalstrahlung kWh/m²·a, Systemverluste %, Albedo, Teilverschattungsmodell (Bypass-Dioden / linear) → `app.updateSite`
2. **Foto (optional)**: Datei-Upload → `app.photoUpload(file)`, „Referenzlinie setzen“ → `app.photoReference()`, Deckkraft, Drehung, Versatz X/Z, Maßstab (m/px, editierbar), Sichtbar, Entfernen → `app.updatePhoto`, `app.removePhoto`
3. **Dach**: Typ-Buttons (5 Typen), Länge, Breite, Traufhöhe, Neigung, Azimut (Vorderseite bzw. Fallrichtung) → `app.updateRoofDefaults`; Buttons „In Mitte einfügen“ `app.addRoofCenter()`, „Grundriss aufziehen (3 Klicks)“ `app.setMode('drawRoofRect')`, bei Freiform „Polygon zeichnen“ `app.setMode('drawRoofPoly')`; Liste der Dächer.
4. **Module**: Länge, Breite, Leistung kWp/Modul → `app.updateModuleType`; Hoch/Quer, Aufständerung Neigung & Azimut (Flachdach), Randabstand, Modulabstand, Reihenabstand → `app.updateModuleDefaults`; Buttons „Modul setzen“ `setMode('placeModule')`, „Dachfläche füllen“ `setMode('fillFace')`, „Alle Module löschen“ `app.clearModules()`.
5. **Verschattung**: Höhe, „Freiform-Hindernis zeichnen“ `setMode('drawObstacle')`; Baumhöhe, Kronenradius, „Baum setzen“ `setMode('placeTree')` → `app.updateObstacleDefaults`; Liste.
6. **Sonne**: Sonne anzeigen (Toggle), Schatten, Monat-Slider (Name anzeigen), Uhrzeit-Slider 4–22 Schritt 0.25 (hh:mm), „Tag abspielen“ `app.playDay(bool)`, Legende 12 Monatsfarben (`monthColorCSS`) → `app.updateView`.

Viewport-Werkzeugleiste: Auswählen (V), Modul setzen (M), Fläche füllen (F), 3D/Draufsicht `app.setCamera('3d'|'top')`, Heatmap-Toggle, Sonne-Toggle.
Rechte Sidebar: KPI-Kacheln (Module, kWp, Jahresertrag kWh, spez. Ertrag kWh/kWp, Verschattungsverlust %), Monatsdiagramm (SVG, Balken verschattet in Amber + unverschattet als heller Hintergrundbalken, Tooltip), Monatstabelle, darunter **Auswahl-Panel** (Module: Anzahl, Montage flush/tilted, Neigung, Azimut, Hoch/Quer → `app.updateSelectedModules(partial)`, Ertrag & Verlust, Löschen; Dach: alle Parameter → `app.updateRoof(id, partial)`, Löschen; Hindernis: Höhe/Basis/Kronenradius → `app.updateObstacle(id, partial)`, Löschen).
Eingaben: Änderungen bei `change` (nicht bei jedem Tastendruck) übernehmen; Slider bei `input`.

### `app`-API (bereitgestellt von `js/main.js`, Worker E)
```js
app.state
app.setMode(mode)  // 'select'|'placeModule'|'fillFace'|'drawRoofRect'|'drawRoofPoly'|'drawObstacle'|'placeTree'
app.updateSite(p) app.updateModuleType(p) app.updateModuleDefaults(p) app.updateRoofDefaults(p) app.updateObstacleDefaults(p)
app.addRoofCenter() app.updateRoof(id,p) app.deleteRoof(id) app.selectRoof(id)
app.updateSelectedModules(p) app.deleteSelection() app.clearModules()
app.updateObstacle(id,p) app.deleteObstacle(id) app.selectObstacle(id)
app.photoUpload(file) app.photoReference() app.updatePhoto(p) app.removePhoto()
app.updateView(p) app.playDay(bool) app.setCamera(kind)
app.undo() app.redo() app.save() app.load(file) app.newProject()
```

## `js/main.js` – Ablauf (Worker E)
- Renderer (antialias, shadowMap PCFSoft, ACES Tonemapping, sRGB), PerspectiveCamera, OrbitControls (links drehen, rechts verschieben), HemisphereLight + schwaches Ambient, Bodenfläche (Mesh 400×400, Rasen `#5f7f4f`, userData {kind:'ground'}) + GridHelper (1 m, dezent), SunViz.
- **Setzen auf Fläche** (`surfaceAt(x,z)`): Raycaster von (x,100,z) nach unten gegen alle Dachflächen-Meshes + Boden → `{point, normal, pitch, azimuth, roofId}`.
- Rebuild: `rebuildRoofs()`, `rebuildObstacles()`, `rebuildModules()` (Pose je Modul berechnen & cachen), `rebuildPhoto()`.
- **Interaktion** (pointerdown/move/up auf Canvas, Klick = Bewegung < 5 px):
  - `select`: Klick wählt Modul/Dach/Hindernis (Shift = Mehrfachauswahl Module), Leerklick hebt auf. Ziehen auf Modul → alle ausgewählten Module verschieben (Raycast gegen Dachflächen+Boden, Delta in xz, neu setzen, live Mesh-Update). Ziehen auf Dach/Hindernis → in horizontaler Ebene auf Treffer-Höhe verschieben; Module auf einem verschobenen Dach wandern mit. Shift+Ziehen auf leerem Bereich → Rechteck-Auswahl von Modulen. Während Ziehen OrbitControls deaktivieren.
  - `placeModule`: Geister-Modul folgt dem Cursor; Klick setzt Modul (geneigte Fläche → flush; eben → tilted mit tiltFlat/azimuthFlat).
  - `fillFace`: Hover hebt Dachfläche hervor; Klick → `fillFace(...)` hinzufügen.
  - `drawRoofRect`: 3 Klicks auf Boden (y=0): P1, P2 = Traufkante (Länge, Ausrichtung), P3 = Breite (Abstand von Linie P1P2); Vorschau-Linien; erzeugt Dach vom Typ roofDefaults.type (bei 'free' → 'gable'). Vorderseite = Seite von P1P2 abgewandt von P3.
  - `drawRoofPoly` / `drawObstacle`: Klicks fügen Punkte hinzu (Dach: Boden; Hindernis: Raycast Dächer+Boden, base = min. Trefferhöhe), Doppelklick/Enter oder Klick auf ersten Punkt schließt ab, Esc bricht ab. Vorschau-Linie bis Cursor.
  - `placeTree`: Klick auf Boden setzt Baum.
  - Tasten: Entf/Backspace löschen, Esc → Modus 'select'/Auswahl aufheben, R = Hoch/Quer der Auswahl umschalten, Strg/Cmd+A alle Module, Pfeiltasten 5 cm verschieben (Shift 50 cm), Strg/Cmd+Z Undo, Strg/Cmd+Shift+Z Redo, V/M/F Modi. Tasten ignorieren, wenn Fokus in input/select/textarea.
- **Undo/Redo**: Snapshots (JSON von roofs/modules/obstacles) vor jeder bestätigten Änderung, max. 100.
- **Ertragsrechnung**: nach jeder bestätigten Änderung (Maus loslassen, Formular-change, Löschen …) debounced 150 ms → Worker-Job. Läuft schon einer: nur den neuesten merken und danach starten. Occluder = alle Dächer (`roofTriangles`), Hindernisse, Module (`moduleTriangles`); jedes Modul überspringt seinen eigenen Occluder-Index (`occ`). Ergebnis → Modulfarben (Heatmap nach Verlust 1 − annual/annual0 via `lossColorRGB`), `ui.showResults`, Auswahl-Panel.
  Worker-Nachricht: `{ jobId, params: {lat, annualGHI, lossPct, albedo, model}, occluders: [{tris}], modules: [{id, occ, wp: kwp·1000, normal, points, substr, nSub}] }` → Antwort `{jobId, progress}` bzw. `{jobId, results:[{id, monthly[12], monthly0[12]}], ms}`.
- Sonne: `sunviz.setCenter` auf Mittelpunkt der Dächer (Radius max(25, 1.6·Ausdehnung)); Zeit/Monat aus `state.view`. „Tag abspielen“: Uhrzeit per requestAnimationFrame 4→22 h.
- Persistenz: Autosave in localStorage (try/catch; bei Quota-Fehler ohne Foto speichern), Speichern = JSON-Download, Laden = Datei einlesen.
- Kamera: '3d' = schräg von Südosten, 'top' = senkrecht von oben (Norden oben).

---

## Änderungen v2

### Kamera-Steuerung (wie Google Maps 3D) – `main.js`
- **Linke Maustaste ziehen auf leerer Fläche = Verschieben (Pan)** parallel zum Boden (`controls.screenSpacePanning = false`), in allen Modi und beiden Kameraansichten.
- **Strg oder Cmd + links ziehen = Drehen/Neigen.** Hinweis: Bei OrbitControls mit `mouseButtons.LEFT = THREE.MOUSE.PAN` wird bei gedrückter Strg-, Meta- oder Shift-Taste automatisch gedreht. Shift muss deshalb abgefangen werden (Rechteckauswahl), bevor OrbitControls das Ereignis sieht.
- Rechte Maustaste ziehen = Drehen/Neigen, Mausrad = Zoom.
- Links ziehen auf Modul, Dach oder Baum im Modus `select` = Objekt verschieben (wie bisher). Mit Strg/Cmd wird stattdessen die Kamera gedreht.
- Shift+Klick = Mehrfachauswahl, Shift+Ziehen auf leerer Fläche = Rechteckauswahl (wie bisher).
- Draufsicht: Drehen bleibt gesperrt, Pan wie oben.

### Freiform-Hindernisse entfallen (vorerst)
- Modus `drawObstacle` und der UI-Knopf werden entfernt. Bäume bleiben.
- `prism`-Objekte aus alten Projekten werden weiterhin dargestellt und gerechnet (`obstacles.js` bleibt unverändert).

### Dächer nachträglich bearbeiten und drehen
- Neue App-Funktion `app.rotateRoof(id, deltaDeg)`: Bei parametrischen Dächern ändert sich `azimuth` (Drehung um `cx`/`cz`), bei Freiform werden die `points` um den Schwerpunkt gedreht.
- Module auf diesem Dach (Pose `roofId`) drehen starr mit: Ihre x/z-Position wird um denselben Drehpunkt gedreht. Bei `tilted` dreht `azimuth` mit. Danach werden sie neu gesetzt, es gibt einen History-Eintrag und eine Neuberechnung.
- Tasten: Q = −5°, E = +5° (mit Shift ±15°) für das ausgewählte Dach.
- `app.getSelection()` liefert `{kind, ids|id}` (nur lesend, für die UI).
- **Linke Sidebar, Abschnitt Dach:** Ist ein Dach ausgewählt, ändern alle Felder dieses Dach.
  - Felder: Typ, Länge, Breite, Traufhöhe, Neigung, Azimut, dazu die Knöpfe „⟲ 15°“ und „⟳ 15°“, „Löschen“ und „Auswahl aufheben“.
  - Ohne Auswahl gelten die Felder als Vorlage für neue Dächer, mit den Erstell-Knöpfen.
  - Eine Überschrift zeigt an, welcher Modus gerade aktiv ist.
- `ui.showSelection(sel)` aktualisiert die rechte UND die linke Sidebar.

### Sichtbarer Zustand von Auswahlfeldern
- Segment-Buttons (Dachtyp, Hoch/Quer) und Toolbar-Toggles (Heatmap, Sonne, 3D/Draufsicht) zeigen ihren Zustand sofort beim Klick an und werden bei jedem `refresh`/`showSelection` aus dem State gesetzt.
- `main.js` ruft nach jedem `app.update*` außer `updateView` während „Tag abspielen“ `ui.refresh(state)` auf.

### Schatten-Heatmap (Monats-Schattenfächer)
Neue Dateien: `js/raytrace.js`, `js/shadowfan.js`, `js/shadowfan-worker.js`. `js/shading-worker.js` nutzt künftig `raytrace.js`.
- `js/raytrace.js` exportiert `prepareOccluders(occluders) → ctx` und `occluded(ctx, ox,oy,oz, dx,dy,dz, skip) → bool`. Der Code wird aus `shading-worker.js` herausgelöst, das Verhalten bleibt identisch.
- `js/shadowfan.js`:
  ```js
  export class ShadowFan {
    constructor(scene)
    setVisible(bool)                 // sichtbar wenn state.view.heatmap
    update({ occluders: [Float32Array], faces: [{poly:[[x,y,z]..], normal:[x,y,z]}], bounds: {cx, cz, extent}, lat, hour })
    // eigener Worker, nur neuester Job wird abgearbeitet
    dispose()
  }
  ```
- Für jeden der 12 Monate (Tag 21, Sonnenstand zur Stunde `hour`, nur Elevation > 1°) wird geprüft, ob ein Abtastpunkt im Schatten liegt.
  - **Boden:** Raster im Bereich Mittelpunkt ± (extent/2 + 35 m), Auflösung max(0,4 m, Größe/220).
  - **Dachflächen:** Raster in der Flächenebene mit 0,25 m.
- Punktfarbe: die Farbe des sommernächsten Monats, in dem der Punkt verschattet ist, also des Monats mit der höchsten Sonnenelevation (`monthColorRGB`). Nicht verschattete Punkte sind transparent.
- Darstellung:
  - **Boden:** liegende Plane mit `DataTexture` (RGBA, LinearFilter) bei y=0,03, darunter das Foto.
  - **Dachflächen:** je Fläche ein Mesh aus dem Polygon, 0,03 m entlang der Normale versetzt, UV in Flächenkoordinaten, eigene `DataTexture`.
  - Alle Meshes: transparent mit Opazität ca. 0,75, `depthWrite: false`, `raycast` ohne Wirkung, keine Schatten.
- `main.js` ruft `fan.update(...)` nach jeder bestätigten Geometrieänderung auf (zusammen mit der Ertragsrechnung, gleiche Occluder) sowie bei Änderung von `view.hour` oder `site.lat`, auch während „Tag abspielen“. `fan.setVisible(view.heatmap)`.
- Im Heatmap-Modus zeigt die UI im Viewport eine kleine Legende: Monatsverlauf Jun → Dez (`monthColorCSS`) mit Text „Schatten um hh:mm“.

---

## Änderungen v3

### Sonne-Panel schwebend oben rechts im Viewport – `ui.js`/`css`
- Der bisherige Sidebar-Abschnitt „6 Sonne“ entfällt. Sein Inhalt kommt in ein schwebendes Panel `#sun-panel`, oben rechts in `#viewport` (top 12px, right 12px, Breite ca. 280 px, gleicher Stil wie die Toolbar, einklappbar per Kopfzeile).
- Inhalt: Sonne anzeigen, Schatten, Heatmap, Monat, Uhrzeit, „Tag abspielen“, Monatsfarb-Legende.
- **Oben im Panel** steht der **Liveertrag** (`ui.showLive`): große Zahl „5,2 kW“ (Momentanleistung der Anlage), darunter „unverschattet 5,6 kW · Tag: 24,1 kWh (mittlerer Tag Jun)“. `null` → „–“.
- Toolbar: Die Knöpfe **Heatmap** und **Sonne** werden entfernt.

### Neue UI-API
```js
ui.showLive(live)   // live = null | { month, hour, powerW, power0W, dayKWh, day0KWh }
ui.showTooltip(x, y, html) // x/y relativ zu #viewport (px); Tooltip-Div in #viewport, folgt der Maus, pointer-events:none
ui.hideTooltip()
```
`ui.showSelection(sel)` bekommt bei `kind:'modules'` zusätzlich `sel.refill = { faces: n, count }` oder `null`. Ist es gesetzt, zeigt der Abschnitt „Module“ links ein Banner: „Belegung von n Dachfläche(n) ausgewählt (count Module) – Änderungen an Modul- und Füllparametern füllen neu“.

### Liveleistung im Shading-Worker – `shading-worker.js`
- Der Ertrags-Job (Nachricht ohne `type` oder mit `type:'yield'`) bleibt unverändert. Zusätzlich merkt sich der Worker danach Folgendes: vorbereitete Occluder, Module (inkl. Abtastpunkte, Substrings, `wp`, `occ`), die Himmelsfaktoren je Punkt (`skyP`, `sky0`), `params` und die Monats-Skalierung.
- Neue Nachricht `{ type:'instant', jobId, month, hour }`. Antwort: `{ type:'instant', jobId, month, hour, modules:[{id, w, w0}], totalW, total0W }`.
  - Sonnenrichtung: `sunVector(lat, dayOfYear(month, 21), hour)`, damit sie zur sichtbaren Sonne und zum Schattenfächer passt.
  - Globalstrahlung zu dieser Zeit: Haurwitz(sinh) × Skalierungsfaktor k des Monats (wie in `buildSunSteps`). D = Diffusanteil × G, DNI = (G − D)/max(sinh, 0,03).
  - Die Modulberechnung folgt der Ertragsrechnung: Strahl zur Sonne je Punkt, IAM, Bypass- bzw. lineares Modell, Himmelsfaktoren aus dem Cache.
  - Leistung: `w = POA/1000 · wp · (1 − lossPct/100)`. Sonne unter dem Horizont → 0.
- Ohne Cache (noch kein Ertrags-Job gelaufen) wird mit leeren Modulen und 0 geantwortet.
- Antworten auf Ertrags-Jobs tragen weiterhin kein `type` oder `type:'yield'`, damit main.js sie unterscheiden kann.

### Füllen & Neu-Füllen – `main.js`
- Der Pose-Cache je Modul speichert zusätzlich `faceIndex` (aus `surfaceAt`; Boden → `null`).
- **Fläche füllen (Klick):**
  1. Alle Module entfernen, die auf genau dieser Dachfläche liegen (gleiche `roofId` und `faceIndex`).
  2. `fillFace` ausführen.
  3. Die neuen Module **auswählen**. Sie bleiben ausgewählt, bis etwas anderes gewählt wird; der Modus bleibt `fillFace`.
- **Neu-Füllen:** Liegen alle ausgewählten Module auf Dachflächen und sind für jede dieser Flächen ALLE ihre Module ausgewählt, dann gilt: Jede Änderung über `app.updateModuleDefaults` oder `app.updateModuleType` füllt diese Flächen neu (wie Löschen + Füllen) und wählt das Ergebnis aus. Danach folgen ein History-Eintrag und die Neuberechnung. Das gilt für Hoch/Quer, Neigung/Azimut der Aufständerung, Rand-, Modul- und Reihenabstand sowie Modulmaße.
- `ui.showSelection` erhält `refill` (siehe oben).
- **Liveleistung:** Nach jedem Ertrags-Ergebnis und bei jeder Änderung von `view.month`/`view.hour` (auch während „Tag abspielen“, gedrosselt auf ca. 150 ms) sendet main.js `{type:'instant', …}` an den Shading-Worker.
  - Antwort → `ui.showLive({ month, hour, powerW: totalW, power0W: total0W, dayKWh, day0KWh })`, mit dayKWh = Σ monthly[month] / Tage des Monats aus den Ertragsergebnissen (day0 analog mit monthly0).
  - Die Modulwerte `w`/`w0` je Modul werden für den Hover gespeichert.
  - Keine Module → `ui.showLive(null)`.
- **Hover:** Bei pointermove ohne laufendes Ziehen wird ein Raycast nur gegen Module gemacht (in allen Modi außer beim Zeichnen).
  - Treffer → `ui.showTooltip(x, y, html)`. Inhalt: Modul-Ausrichtung (Hoch/Quer, Neigung, Azimut), „Jetzt: 312 W (unverschattet 340 W)“ für hh:mm im Monat, „Tag: 1,4 kWh“ (monthly[m]/Tage), „Jahr: 412 kWh“, „Verschattung: 3,2 %“.
  - Kein Treffer → `ui.hideTooltip()`.

## Änderungen v4

Ziel: (1) Der Liveertrag zeigt die Leistung bei **klarem Himmel (100 % Sonne)**. (2) Die Monats- und Jahresprognose nutzt **ortsgenaue Klimadaten** über eine API. Der Ort kommt aus der Adresssuche oder aus Lat/Lng.

### State
```js
site: {
  lat: 51.0, lon: 10.0,          // lon neu (nur für Klima-API/Anzeige; Sonnenstand bleibt in wahrer Ortszeit)
  place: '',                     // Anzeigename des gewählten Orts ('' = keiner)
  annualGHI: 1100,               // manueller Wert, gilt nur ohne climate
  lossPct, albedo, model,
  climate: null | Climate,       // wird mit dem Projekt gespeichert (kein erneuter Abruf beim Laden)
}
Climate = {
  source: 'pvgis' | 'nasa',
  sourceLabel: 'PVGIS-SARAH3 2005–2023' | 'NASA POWER 2001–2025',  // aus der API-Antwort gebildet
  lat, lon,                      // Koordinaten, für die abgefragt wurde
  ghi: number[12],               // Globalstrahlung horizontal, Monatssumme kWh/m² (Mittel über alle Jahre)
  diffuse: number[12],           // Diffusanteil 0..1 je Monat
  temp: number[12],              // mittlere Lufttemperatur °C (nur Anzeige)
  annual: number,                // Σ ghi
  note: string,                  // '' oder Hinweis, z. B. 'PVGIS nicht erreichbar – NASA POWER verwendet'
}
```
Alte Projekte ohne `lon`/`climate` → Defaults (`lon: 10`, `place: ''`, `climate: null`).

### `js/solar.js` – Strahlungsprofil & Klarer Himmel (Worker A)
```js
export function climateProfile(site) // → { ghi:[12] kWh/m², diffuse:[12] }
//   site.climate gültig (12 Zahlen) → dessen ghi/diffuse; sonst GHI_DE auf site.annualGHI skaliert + DIFFUSE_FRACTION.
export function buildSunSteps(lat, profile, stepH = 0.5)
//   profile = { ghi, diffuse } wie oben. Ist profile eine Zahl (alt: annualGHI) → climateProfile({annualGHI: profile}).
//   Tagesverlauf Haurwitz, skaliert auf ghi[m]/Tage·1000 Wh/m²; months[m].diffuse = profile.diffuse[m].
export function clearSkyGHI(sinh)             // 1098·sinh·exp(−0.057/sinh); 0 bei sinh ≤ 0.01
export function clearSkyDiffuseFraction(sinh) // min(1, 0.07 + 0.045/sinh)  (≈0.12 bei 60° Sonnenhöhe, ≈0.33 bei 10°)
```

### `js/instant-core.js` / `js/shading-worker.js` (Worker A)
- Ertrags-Job: `params` bekommt zusätzlich `ghi:[12]` und `diffuse:[12]` (main.js füllt sie über `climateProfile(state.site)`). Fehlen sie → Fallback `annualGHI`. `runYield` ruft `buildSunSteps(lat, {ghi, diffuse})`.
- **Liveleistung = klarer Himmel.** `runInstant(cache, month, hour)`:
  - Sonne wie bisher `sunVector(lat, dayOfYear(month,21), hour)`.
  - G = `clearSkyGHI(sinh)` (keine Monatsskalierung mehr), D = `clearSkyDiffuseFraction(sinh)`·G. Dann `moduleStep` wie bisher.
  - Zusätzlich **Sonnentag**: die Energie desselben Tags bei klarem Himmel, je Modul `dayWh`/`day0Wh` (Wh, verschattet/unverschattet, inkl. `lossPct`). Integration in 0,25-h-Schritten über den Tag (21. des Monats). Ergebnis je Monat im Cache merken (`cache.clearDay[month]`), damit das Scrubben der Uhrzeit nicht neu integriert.
  - Antwort: `{ type:'instant', jobId, month, hour, sky:'clear', modules:[{id, w, w0, dayWh, day0Wh}], totalW, total0W, dayWh, day0Wh }`.
- `monthScaling` entfällt (oder bleibt ungenutzt).
- Node-Test `tests/irradiance.test.mjs` (ohne Framework, `node tests/irradiance.test.mjs`, Exit-Code ≠ 0 bei Fehler):
  - Plausible POA-Werte bei klarem Himmel (Juni, 12 Uhr, 51° N, Süddach 35°).
  - Σ Tagesenergie aus `buildSunSteps` × Tage = `ghi[m]`.
  - `climateProfile`-Fallback ergibt Σ = `annualGHI`.

### `js/climate.js` (neu) + `serve.py` (Worker B)
```js
export async function geocode(query, { signal } = {}) // → [{ label, lat, lon }] (max. 5)
//   Nominatim: https://nominatim.openstreetmap.org/search?format=jsonv2&limit=5&accept-language=de&q=…
//   label kurz halten (z. B. Straße Hausnr., PLZ Ort – aus display_name gekürzt bzw. address-Feldern mit addressdetails=1).
//   Nur auf ausdrückliche Suche (Enter/Knopf) aufrufen, kein Autocomplete (Nominatim-Nutzungsregeln).
export async function fetchClimate(lat, lon, { signal } = {}) // → Climate (siehe State)
//   1. PVGIS über den lokalen Proxy: GET /api/pvgis/MRcalc?lat=…&lon=…&horirrad=1&d2g=1&avtemp=1&outputformat=json
//      outputs.monthly[] = {year, month, 'H(h)_m', Kd, T2m} → je Monat Mittel über alle Jahre (ghi=H(h)_m, diffuse=Kd, temp=T2m).
//      sourceLabel aus inputs.meteo_data: `${radiation_db} ${year_min}–${year_max}`.
//   2. Schlägt das fehl (Netzwerk, Status ≠ 200, kein Proxy → 404, PVGIS-Fehler wie „Location over the sea“),
//      → NASA POWER direkt (CORS erlaubt):
//      https://power.larc.nasa.gov/api/temporal/climatology/point?parameters=ALLSKY_SFC_SW_DWN,ALLSKY_SFC_SW_DIFF,T2M&community=RE&latitude=…&longitude=…&format=JSON
//      Werte sind kWh/m²/Tag → ghi[m] = Wert·Tage des Monats; diffuse = DIFF/DWN; Fehlwert −999 → Fehler.
//      sourceLabel 'NASA POWER ' + Zeitraum aus header.range (falls auffindbar, sonst 'NASA POWER').
//      note = 'PVGIS nicht verfügbar (<Grund>) – NASA POWER verwendet'.
//   3. Beide fehlgeschlagen → throw new Error('<deutsche Meldung>').
//   Zeitlimit je Anfrage 25 s (AbortSignal kombinieren mit dem übergebenen signal). Zahlen auf 2 Nachkommastellen runden.
```
`serve.py`: zusätzliche Route `GET /api/pvgis/MRcalc?…`. Sie leitet an `https://re.jrc.ec.europa.eu/api/v5_3/MRcalc?…` weiter: nur dieser Endpunkt, nur die Parameter `lat, lon, horirrad, d2g, avtemp, outputformat, startyear, endyear`, Zeitlimit 40 s. Statuscode und JSON-Body werden durchgereicht, Netzwerkfehler → 502 mit `{"message": …}`. Alles andere bleibt statische Auslieferung ohne Cache. Grund: PVGIS erlaubt keine Browser-Anfragen (kein CORS).

### UI – `js/ui.js`, `css/style.css` (Worker C)
**Abschnitt 1 „Standort & Klima“** (neu aufgebaut, in dieser Reihenfolge):
1. Ortssuche: Textfeld „Adresse oder Ort“ + Knopf „Suchen“ (auch Enter) → `await app.searchPlace(q)` → Trefferliste (max. 5) direkt darunter.
   - Klick auf einen Treffer → `app.setPlace(hit)`.
   - Kein Treffer → „Keine Treffer“. Fehler → Meldung in Rot. Während der Suche ist der Knopf deaktiviert („Suche…“).
   - Escape oder ein neuer Suchtext schließt die Liste.
2. Zeile mit dem aktuellen Ort (`site.place`, gedämpft, mit 📍), leer → ausgeblendet.
3. Breitengrad (−66…66, step 0.01) und **Längengrad** (−180…180, step 0.01) → `app.updateSite({lat})` / `({lon})`.
4. **Klimadaten-Block** (`.climate-box`):
   - Status `loading` → Spinner „Klimadaten werden geladen…“.
   - `site.climate` vorhanden → `sourceLabel` und Jahressumme „1.131 kWh/m²·a“.
     - Darunter ein Mini-Balkendiagramm der 12 Monatswerte ghi: Höhe ca. 36 px, Balken in `monthColorCSS(m)`, `title` je Balken „Jun: 175 kWh/m² · Diffus 45 % · 17,9 °C“, Monatsinitialen darunter.
     - Ggf. `note` (gedämpft, klein).
     - Knöpfe „Neu laden“ → `app.loadClimate()` und „Manuell“ → `app.clearClimate()`.
     - Weicht `climate.lat/lon` um mehr als 0,02° von `site.lat/lon` ab → Hinweis „Daten gelten für andere Koordinaten – neu laden“.
   - Ohne Klimadaten → Text „Monatsverteilung: Mittel Deutschland“ + Knopf „Klimadaten für Standort laden“ → `app.loadClimate()`.
   - Status `error` → Meldung in Rot (zusätzlich zu Obigem).
5. Globalstrahlung: Bei vorhandenem `site.climate` ist das Feld deaktiviert und zeigt `Math.round(climate.annual)` (Hinweis „aus Klimadaten“), sonst wie bisher editierbar.
6. Systemverluste, Albedo, Teilverschattung wie bisher.

**Neue UI-API:**
```js
ui.setClimateStatus({ state: 'idle'|'loading'|'ok'|'error', message?: string })
```

**Liveertrag** `ui.showLive(live)`: `live = null | { month, hour, powerW, power0W, dayKWh, day0KWh, avgDayKWh }`. dayKWh/day0KWh = Sonnentag bei klarem Himmel; avgDayKWh = Ø-Tag des Monats aus der Klimaprognose.
- Groß: „4,07 kW“.
- Darunter: „unverschattet 4,55 kW“.
- Darunter: „Sonnentag 58,3 kWh · Ø-Tag 42,7 kWh“.
- Gedämpft: „klarer Himmel · Jun · 15:00“. `title` am Block: „Leistung bei wolkenlosem Himmel am 21. des Monats. Ø-Tag = mittlerer Tagesertrag laut Klimadaten (inkl. Bewölkung).“

### `js/main.js` (Integration, Orchestrator)
- State-Defaults/Migration (s. o.). Ertrags-`params` + `ghi`/`diffuse` aus `climateProfile(state.site)`.
- app-API:
  - `app.searchPlace(q)` → `geocode(q)`.
  - `app.setPlace(hit)` → setzt lat/lon/place und ruft dann `loadClimate()`.
  - `app.loadClimate()` → Status loading → `fetchClimate` → `site.climate`, Neuberechnung, Speichern, Status ok. Fehler → Status error; dabei bleiben alte Daten erhalten, sofern vorhanden.
  - `app.clearClimate()`.
  - `updateSite({lat|lon})` lädt die Klimadaten nach 800 ms Pause automatisch neu.
- `applyInstant`: `dayKWh = d.dayWh/1000`, `day0KWh = d.day0Wh/1000`, `avgDayKWh` = Σ monthly[month]/Tage.
- Tooltip: „Jetzt (klarer Himmel): 312 W (unverschattet 340 W)“, „Sonnentag: 2,4 kWh · Ø-Tag: 1,8 kWh“, „Jahr: 412 kWh“, „Verschattung: 3,2 %“.

## Änderungen v5 – Temperaturmodell

- `site.tempCoeff` (%/K, Standard −0.35) → Ertrags-`params.tempCoeff`; `params.temp[12]` aus `climateProfile(site).temp` (Klimadaten, sonst `TEMP_DE`).
- Ertrags-Job: Jedes Modul bekommt `ross` (K pro W/m²): `ROSS.flush` 0.032 bzw. `ROSS.tilted` 0.025 nach `m.mount`.
- `solar.js`: `TEMP_DE`, `DIURNAL_AMP`, `ROSS`, `ambientTemp(month, tMean, hour, clear)`, `tempFactor(poa, ta, ross, gamma)`. `buildSunSteps` liefert je Monat `temp` und `kt` (mittlerer/klarer Tag), je Schritt `h`.
- `instant-core.js`:
  - Prognose: Leistung × `tempFactor(POA/kt, Ta(h), ross, γ)`. kt ist auf 0,4–1 begrenzt; Erwärmung aus sonnigen Stunden.
  - Live und Sonnentag: `tempFactor(POA, Ta_klar(h), …)` mit 1,5-fachem Tagesgang.
  - `tempCoeff: 0` schaltet die Temperatur aus.
- UI: Feld „Temperaturkoeff.“ (%/K) unter Systemverluste.
- Test: `tests/irradiance.test.mjs` (Temperaturverlust im Jahr 1–7 %, Sommer > Winter, aufgeständert > dachparallel).

## Änderungen v6 – Standort: Adresse oder Manuell

- `site.locMode: 'address' | 'manual'`. Alte Projekte ohne den Wert: mit `climate` → `'address'`, sonst `'manual'`.
- `climateProfile(site)` nutzt `site.climate` nur, wenn `locMode !== 'manual'`. Sonst gilt `annualGHI` mit `GHI_DE`/`DIFFUSE_FRACTION`/`TEMP_DE`.
- `app.setLocMode(mode)`: Beim Wechsel zu Manuell wird `annualGHI = round(climate.annual)` gesetzt, falls Klimadaten da sind. Diese bleiben gespeichert und gelten wieder beim Zurückwechseln.
- `app.setPlace(hit)` setzt `locMode:'address'` und verwirft die alten Klimadaten vor dem Laden. Lat/Lng-Änderungen laden nicht mehr automatisch nach (nur noch im Modus Manuell editierbar).
- UI Abschnitt 1:
  - Segment „Adresse | Manuell“.
  - Adresse: Suche und Box mit 📍 Ort (Koordinaten im `title`) und Diagramm. Keine Knöpfe; nur im Fehlerfall die Links „Erneut versuchen“ und „Manuell eingeben“.
  - Manuell: Breitengrad, Längengrad, Globalstrahlung, Hinweis „Mittel Deutschland“.
  - Danach Systemverluste, Temperaturkoeff., Albedo, Teilverschattung.

## Änderungen v7 – Farbskala & Schatten auf Modulen (umschaltbar)

- Neu `js/config.js` → `CONFIG.summerRed`, `CONFIG.fanOnModules` (Standard true). URL `?farben=alt` bzw. `?module=alt` setzt den jeweiligen Wert auf false.
- `monthColorRGB`:
  - `summerRed` → Winter Gelb → Sommer Rot (`STOPS_SUMMER_RED`, endet bei kräftigem Rot statt Dunkelrot).
  - Sonst wie bisher.
  - Gilt überall: Sonnenbahnen, Legenden, Klimadiagramm, Schattenfächer.
- Schattenfächer:
  - main.js übergibt `colors` (12 RGB) im Payload. Der Worker liest keine URL, so wirkt `?farben=alt` auch dort.
  - Bei Überlagerung gewinnt weiterhin der Monat mit der höchsten Sonne (Sommer = Rot oben).
- `fanOnModules`:
  - Jede Moduloberseite wird eine Fächerfläche (`res: 0.08` m; `computeFan` nutzt `f.res`, wenn gesetzt).
  - Die Verlustfarben (`lossColorRGB`) zeigen die Module nur bei **ausgeschalteter** Heatmap.
  - Legende: Heatmap an → nur „Schatten um hh:mm“. Heatmap aus → nur „Module: Verschattungsverlust“.

## Änderungen v8 – Kumulierte Heatmap (ganzes Jahr / ganzer Tag), Sonne standardmäßig aus

### State (`state.view`)
```js
view: { showSun: false, month, hour, shadows, heatmap,
        allYear: true,   // Heatmap über alle Monate (entspricht dem bisherigen Fächer)
        allDay: false }  // Heatmap über alle Stunden des Tages
```
- `showSun` startet bei jedem Laden mit `false`, unabhängig vom gespeicherten Projekt.
- Die Haken wirken **nur im Heatmap-Modus**: `effAllYear = view.heatmap && view.allYear`, `effAllDay = view.heatmap && view.allDay`. Ohne Heatmap verhält sich alles wie zuvor (Monat + Uhrzeit).

### Schattenfächer – `js/shadowfan-core.js` (+ `shadowfan.js`, `shadowfan-worker.js` durchreichen) (Worker A)
Neue Payload-Felder (zusätzlich zu `occluders, faces, bounds, lat, hour, colors`):
```js
months: number[]   // zu berücksichtigende Monate 0–11 (alle 12 oder genau einer)
hours:  number[] | null  // null → nur `hour`; sonst Liste wahrer Ortszeiten (z. B. 0.5 … 23.5 in 1-h-Schritten)
cumulative: boolean // true, wenn hours eine Tagesliste ist
```
- **Sonnenrichtungen:** alle Kombinationen Monat × Stunde mit Sonnenhöhe > 1°.
- **Farbe:** der Monat mit der **höchsten Deklination** (Sommer zuerst; wie bisher, Rot liegt oben), in dem der Punkt zu **irgendeiner** berücksichtigten Richtung verschattet ist. Farbe aus `colors[m]`.
- **Deckkraft (Alpha):**
  - `cumulative === false` → 255, wie bisher.
  - `cumulative === true` → `a = 0.3 + 0.7·sqrt(share)`, mit `share = Σ_{verschattet} sinh / Σ_{alle} sinh` über alle Richtungen. Das ist der Anteil der direkten Sonne, die fehlt. Alpha = round(255·a).
- **Leistung:**
  - Monate mit (fast) gleicher Deklination zusammenfassen (Mai/Jul, Apr/Aug, Mär/Sep, Feb/Okt, Jan/Nov; |Δδ| < 1,5°). Die Sonnenvektoren des sommerlicheren Monats nehmen. Die Farbe ist die des Monats mit der höheren Deklination, die Gewichte zählen doppelt.
  - Im kumulierten Modus bleibt die Bodenauflösung bei max. 160 Zellen je Achse (sonst 220). Ziel: kumulierter Ganzjahres-Tagesfächer der Demo-Szene < ~2 s im Worker.
  - Die Rays je Probe über alle Richtungen laufen lassen. Für die Farbe genügt ein Treffer, für `share` braucht es alle.
- Rückgabe unverändert (`ground`, `faces` mit RGBA).
- Node-Test `tests/shadowfan.test.mjs`:
  - Einzelner senkrechter Pfahl (Quader), 51° N.
  - Prüft: (a) Einzelmonat/Einzelstunde färbt nur in der Monatsfarbe; (b) kumuliert ergibt mehr verschattete Zellen als Einzelstunde; (c) Alpha < 255 für Zellen, die nur kurz verschattet sind; (d) Laufzeit ausgeben.

### Sonne-Panel – `js/ui.js`, `css/style.css` (Worker B)
**Zeilen Monat/Uhrzeit:** Die Beschriftungen „Monat“ und „Uhrzeit“ entfallen. Vorne steht der tatsächliche Wert.
- Heatmap an:
  - `[☐] Juni ——slider——`. Mit Haken: `[☑] ganzes Jahr`, ohne Slider.
  - `[☐] 18:06 ——slider——`. Mit Haken: `[☑] ganzer Tag`, ohne Slider.
  - Checkbox → `app.updateView({ allYear })` bzw. `({ allDay })`.
- Heatmap aus: keine Checkboxen; `Juni ——slider——` und `18:06 ——slider——`.
- „Tag abspielen“ ist ausgeblendet, solange `effAllDay` gilt.
- Alles wird aus `ui.refresh(state)` neu gesetzt (Checkbox-Zustand, Sichtbarkeit).

**Liveertrag** `ui.showLive(live)`, `live.kind` neu:
```js
null
{ kind:'instant', month, hour, powerW, power0W, dayKWh, day0KWh, avgDayKWh } // wie bisher (fehlt kind → 'instant')
{ kind:'day',  month, dayKWh, day0KWh, avgDayKWh }
//   groß „41,9 kWh“, darunter „unverschattet 45,2 kWh · Ø-Tag 25,6 kWh“, gedämpft „Sonnentag (klarer Himmel) · Juni“
{ kind:'yearHour', hour, monthsW:[12], months0W:[12] }
//   groß max(monthsW) als „bis 7,0 kW“, darunter Mini-Balken (12, Farbe monthColorCSS(m), Höhe ∝ W, title „Jun: 7,01 kW (unversch. 7,63 kW)“), gedämpft „Leistung um 13:00 je Monat · klarer Himmel“
{ kind:'year', annualKWh, annual0KWh, loss }
//   groß „9.524 kWh“, darunter „unverschattet 11.360 kWh · Verschattung 16,1 %“, gedämpft „Jahresprognose (Klimadaten)“
```
**Heatmap-Legende** (`#heat-legend`, Schattenteil): Der Titel lautet „Schatten · {Juni|ganzes Jahr} · {13:00|ganzer Tag}“. Bei `effAllDay` kommt eine Zusatzzeile hinzu: „Deckkraft = Anteil der Sonne im Schatten“.

### `js/main.js`, `instant-core.js`, `shading-worker.js` (Orchestrator)
- Defaults und `showSun=false` beim Laden.
- `updateView`: Bei `allYear`/`allDay`/`heatmap`/`month`/`hour` den Fächer passend neu anstoßen (im kumulierten Tagesmodus löst `hour` keine Neuberechnung aus) und den Liveertrag aktualisieren.
- Fächer-Payload:
  - `months`: effAllYear ? [0..11] : [month].
  - `hours`: effAllDay ? [0.5, 1.5, …, 23.5] : null; `cumulative = effAllDay`.
- Liveertrag nach effektivem Modus:
  - (Monat, Stunde) → `instant`.
  - (Monat, Tag) → `day`, aus der instant-Antwort.
  - (Jahr, Stunde) → `yearHour`, über die neue Worker-Nachricht `{type:'instantMonths', jobId, hour}` → `{type:'instantMonths', jobId, hour, monthsW, months0W}`.
  - (Jahr, Tag) → `year`, aus den Ertragsergebnissen.
- Tooltip: Die Zeile „Jetzt“ nur im Modus (Monat, Stunde), „Sonnentag“ nur bei festem Monat, „Jahr“ und „Verschattung“ immer.

**Nachtrag v8 (Integration):** Im kumulierten Modus gilt:
- Sonnenrichtungen erst ab 5° Höhe.
- Gewichte je Flächennormale: max(0, n·s) × mult. Sonne hinter der Fläche zählt nicht, das gilt auch im nicht kumulierten Modus.
- Ein Monat färbt erst ab 20 % fehlender Sonne in diesem Monat; insgesamt unter 5 % bleibt die Stelle transparent.

Grund: Ohne diese Schwellen färbte die tiefe Morgen- und Abendsonne nahezu den ganzen Boden und alle Module rot.

## Änderungen v9 – Heatmap mit einer Skala

- `solar.js`: `shadeColorRGB(share)`/`shadeColorCSS(share)`, Skala Hellgelb (0) → Dunkelrot (1). Die Monatsfarben stehen wieder auf Sommer Gelb/Winter Dunkelrot (`CONFIG.summerRed` nur per `?farben=sommerrot`).
- `computeFan`:
  - Für alle Modi gilt `share` = Σ verschattete Gewichte / Σ Gewichte über die Richtungen Monate × Stunden (Sonnenhöhe > 1°).
  - Gewicht = DNI (klarer Himmel, Haurwitz + `clearSkyDiffuseFraction`) × max(0, n·s) × Anzahl zusammengefasster Monate.
  - Unter 3 % transparent; sonst Farbe `shadeColorRGB(share)`, Deckkraft von 40 % auf 100 % bis 10 % Anteil.
  - `colors` im Payload wird ignoriert. Die Monatsschwellen und die 5°-Grenze aus v8 entfallen; die DNI-Gewichtung macht sie überflüssig.
- Module: keine Verlustfarben mehr (`heatRGB: null`). Die Heatmap zeichnet immer auch auf den Moduloberseiten. `CONFIG.fanOnModules` entfällt.
- Legende: „Verschattung · {Monat|ganzes Jahr} · {Uhrzeit|ganzer Tag}“, Verlauf wenig → 100 %, Hinweis „Anteil der direkten Sonne, die fehlt“.

## Änderungen v10 – Heatmap je Zeitraum

- `computeFan`:
  - **Monatsmodus**, wenn mehrere Monate und genau eine Uhrzeit (nicht kumuliert): Farbe `colors[m]` des Monats mit der höchsten Sonne, dessen Strahl verdeckt ist; Alpha 255. Sonne hinter der Fläche zählt nicht. Ein Aufruf ohne `months`/`hours` landet ebenfalls hier.
  - Sonst (ganzer Tag, oder ein Monat und eine Uhrzeit) gilt die Anteils-Skala aus v9.
- `updateView`:
  - `heatmap && !allYear && !allDay` nach einem Haken-Wechsel → `heatmap = false`, `allYear = true`.
  - Beim Einschalten der Heatmap ohne Zeitraum → `allYear = true`.
  - Beim Laden wird derselbe Zustand korrigiert.
- Legende:
  - Ganzes Jahr + Uhrzeit → Monatsbalken „Schatten · ganzes Jahr · hh:mm“, „Monat, in dem der Schatten fällt“.
  - Ganzer Tag → Verlauf „Verschattung · … · ganzer Tag“, „Anteil der direkten Sonne, die fehlt“.

## Änderungen v11 – Stringberechnung (Bypass-Dioden + String-MPP)

### Datenmodell
- `module.string`: `'A' … 'H'` oder `null`/fehlend = „Einzeln“ (Optimierer/Mikro-WR, jedes Modul hat seinen eigenen MPP). Bestehende Projekte bleiben damit unverändert gültig.
- Neue Module bekommen `string: null`.
- Ertragsjob (`main.js startJob` → Worker): Jedes Moduleintrag erhält zusätzlich `string: m.string || null`. Sonst ändert sich der Payload nicht.
- **Ergebnisformate bleiben gleich:**
  - `runYield` liefert `results[] = {id, monthly[12], monthly0[12]}`.
  - `runInstant` liefert `modules[] = {id, w, w0, dayWh, day0Wh}`, `totalW`, `total0W`, `dayWh`, `day0Wh`.
  - `runInstantMonths` liefert `{monthsW, months0W}`.
  - Die Werte je Modul sind der Anteil des Moduls an der Stringleistung (siehe unten). Die Summe über die Module eines Strings ist die Stringleistung.

### Physik (instant-core.js), Modell `bypass`
- Jedes Modul hat `nSub = 3` Substrings mit je einer Bypass-Diode. Die Einstrahlung eines Substrings `g_k` ist das Minimum seiner Messpunkte (`subMin`, die schwächste Zelle begrenzt den Strom).
- Gewicht je Substring: `w_k = tf_mod · wp_mod/1000 / nSub`.
  - `tf_mod = tempFactor(poaMean_mod · heat, ta, ross, γ)`.
  - `poaMean_mod` ist das Mittel aller Messpunkte des Moduls (verschattet). Davon hängt die Erwärmung ab.
- **MPP-Gruppe** = alle Substrings eines Strings bzw. eines einzelnen Moduls („Einzeln“).
  - Strom `I` (∝ W/m²) wird über die Kandidaten `I ∈ {g_k}` gewählt. Substrings mit `g_k ≥ I` tragen bei, schwächere werden per Diode überbrückt (Diodenverlust vernachlässigt).
  - `P(I) = I · Σ_{g_k ≥ I} w_k`, `P* = max P(I)` (globaler MPP).
  - Umsetzung: Substrings nach `g` absteigend sortieren, kumulierte Gewichte bilden, Maximum von `g_j · S_j` suchen.
  - Anteil eines Moduls = `I* · Σ_{k∈Modul, g_k ≥ I*} w_k`.
- Unverschattete Referenz `w0` je Modul = `poaUnshaded · tf0 · wp/1000` mit `tf0 = tempFactor(poaUnshaded · heat, …)`, wie bisher, ohne Stringkopplung.
- Modell `linear`: Modulleistung = `poaMean · tf · wp/1000`. Strings spielen dort keine Rolle (kein Mismatch).
- Folge: Auch „Einzeln“ rechnet nun den echten Modul-MPP statt des Mittels der Substring-Minima. Bei abgestufter Teilverschattung ist das etwas niedriger als v10 und korrekt.
- Gemeinsame Funktion `stepAll(...)`: ein Zeitschritt für alle Module plus Gruppen-MPP. Genutzt von `runYield`, `clearDayEnergy`, `runInstant` und `runInstantMonths`.
  - Gruppen werden in `runYield` aus `modules[].string` gebildet und in `cache.groups` abgelegt.
  - Die Schleifenreihenfolge in `runYield` wird Monat → Zeitschritt → alle Module (statt Modul → Monat).
  - Fortschritt wird je Monat gemeldet: `onProgress((m+1)/12)`.
- Spannungsfenster des Wechselrichters und „hängender“ lokaler MPP werden nicht modelliert.

### Oberfläche (main.js, ui.js, modules.js, CSS)
- Auswahl (Module): Zeile „String“ mit Select. Optionen: „Einzeln (Optimierer)“, „String A“ … „String H“, bei gemischter Auswahl zusätzlich „gemischt“ (disabled).
  - Ändern: `app.updateSelectedModules({ string: v || null })`. `changed()` rechnet automatisch neu.
  - Darunter steht ein Hilfetext, z. B. „Module eines Strings teilen sich den Strom; verschattete Modulteile werden per Bypass-Diode überbrückt.“
- 3D: Module mit String zeigen einen kleinen Buchstaben-Badge (Sprite, CanvasTexture, Farbe je String) knapp über der Modulmitte. Er hat eine feste Bildschirmgröße (`sizeAttenuation: false`, ≈ 2,8 % × 1,2 der Bildhöhe), `raycast` ist ein No-op. Einzelne Module haben keinen Badge.
  - Farben: `STRING_COLORS` in modules.js. A #4ea1ff, B #2ecc71, C #b07cff, D #ff7ab6, E #22d3ee, F #f59e0b, G #a3e635, H #f87171.
- Ergebnis: `lastTotals.strings = [{ name, count, kwp, annual, annual0, loss }]`, nach Name sortiert. „Einzeln“ zählt als eigener Eintrag mit `name: null`, falls vorhanden.
  - `showResults` zeigt die Tabelle „Strings“ (String · Module · kWh · Verlust %) nur, wenn mindestens ein Modul einen String hat.
- Tooltip: Kopfzeile erhält ` · String A` (bzw. nichts bei „Einzeln“).

### Umsetzung v11 (Nachtrag)
- `instant-core.js`:
  - Neue Exporte: `groupMpp`, `buildGroups`, `makeScratch`, `stepAll`. `computeModule` entfällt.
  - `moduleStep.out[0]` ist jetzt das Mittel aller Punkte; die Substring-Minima liegen in `M.subMin`.
- Test `tests/strings.test.mjs`:
  - Gruppen-MPP: 3 besonnte + 6 verschattete Module; abgestuft 3000 statt 4800.
  - Reihe mit Pfahl: Jahr einzeln 2164,5 kWh, String 2120,4 kWh.
  - Momentanleistung: Summe der Modulanteile = Stringleistung.
  - `linear` ist ohne Stringeinfluss.
- Demo-Projekt (24 Module, München):
  - Einzeln: 9.468 kWh in v10, jetzt 9.325 kWh (echter Modul-MPP statt Mittel der Substring-Minima).
  - Alle 24 Module als String A: 8.496 kWh (25,2 % Verlust).

### v11.1 – Standard-String und Optimiererverlust
- `module.string`:
  - Fehlt der Wert oder ist er `null`, gilt `'A'` (Standard: alle Module in einem String). Alte Projekte wandern damit automatisch in String A.
  - `'single'` = Einzeln (Optimierer).
  - `main.js strOf(m)` übersetzt das für den Rechenkern: `'single'` → `null`, sonst Buchstabe.
- `instant-core.js`:
  - `OPTIMIZER_EFF = 0.99` gilt für Module ohne String (`M.opt`) auf `w` und `w0`. Der Verschattungsverlust bleibt dadurch unverändert.
- Anzeige:
  - Badges und die Tabelle „Strings“ erscheinen nur, wenn es mehr als eine Verschaltung gibt (`multiStrings()`, `strs.length > 1`).
  - Der Tooltip nennt „String X“ bzw. „Einzeln“.
- Demo-Projekt (24 Module): String A 8.496 kWh, Einzeln 9.232 kWh (= 9.325 × 0,99).

## Änderungen v12 – Heatmap-Qualität und Schattenprojektion

- `computeFan` färbt nicht mehr per Strahl je Zelle und Sonnenrichtung, sondern projiziert je Richtung alle Verschatter-Dreiecke entlang s auf die Zielebene (Boden y = 0,05; Dach-/Modulfläche + 5 cm) und füllt die Zellen aus (`makeRaster` in `shadowfan-core.js`). Dreiecke werden an der Ebene geclippt (nur der Teil darüber zählt); ein Stempel-Array verhindert Doppelzählung je Richtung. Ergebnis zellgenau identisch mit dem Strahlverfahren (geprüft), Aufwand proportional zur Schattenfläche statt zur Rasterfläche.
- „Unter Dach“ am Boden = Projektion mit s = (0, 1, 0).
- `FAN_QUALITY[1..5]` (Standard 3, `view.fanQuality`): Bodenzellen je Richtung, kleinste Zelle, Zeitschritt `dt` für „ganzer Tag“ (`dayHours(dt)`), Stichtage je Monat und Deklinations-Toleranz für „ganzes Jahr + ganzer Tag“, Zellgröße auf Dächern und Modulen (`face.module = true`). Stufe 1 entspricht dem bisherigen Verhalten.
- Laufzeit Demo-Szene, „ganzes Jahr + ganzer Tag“: Stufe 3 ≈ 0,4 s, Stufe 5 ≈ 5 s (Worker).
- Beispielprojekt: Baum 13 m hoch, Krone 3,5 m, südwestlich vor dem Haus (x = −9, z = 9) – ca. 15 % Verschattungsverlust.
- „Ganzes Jahr + Uhrzeit“ ab Stufe 2 stufenlos: `Q.decl` Deklinationen gleichmäßig zwischen −23,45° und +23,45° (`sunVectorDecl`), Farbe `declColorRGB(d)`; Legende als Verlauf. Stufe 1 = 12 Monate wie bisher.

## Änderungen v13 – Automatische Heatmap-Qualität

- Kein Qualitätsregler mehr (`view.fanQuality` entfällt). `fanQuality(q)` ist stufenlos (q = 1 … 5, zwischen den Tabellenzeilen geometrisch interpoliert).
- Regelung in `main.js`: q je Anlass und Modus (`scrub|YH`, `edit|YD` …, Modus = ganzes Jahr ja/nein × ganzer Tag ja/nein) in `fanQ`. Nach jedem fertigen Bild: q += 0,15 · log2(Ziel / gemessene Zeit), Schritt ±0,5, Grenzen 1 … 5. Gemessen wird vom Absenden an den Worker bis zur fertigen Textur; der erste Auftrag nach Worker-Start zählt nicht.
- Ziele: `scrub` (Slider ziehen, Tag abspielen) 100 ms; `edit` (Geometrie, Ort, Haken) 300 ms.
- `scrubEnd` (Slider-`change`, Abspielen gestoppt): falls mit q < 5 gerechnet wurde, ein Auftrag `final` mit q = 5 und `background: true`. `ShadowFan` beendet einen laufenden Hintergrundauftrag per `worker.terminate()`, sobald ein neuer Auftrag kommt, und meldet den Zustand über `onRefining` (Legende „wird verfeinert …“).
- Diagnose in der Konsole: `__fanQ` (aktuelle q) und `__fanLog` (letzte 60 Bilder mit Anlass, Modus, q, ms).
- Gemessen (Demo-Projekt): Uhrzeit ziehen bei „ganzes Jahr“ Median ≈ 80 ms bei q ≈ 3,5–4,1; Verfeinerung 0,3–0,6 s; Änderungen bei „ganzes Jahr + ganzer Tag“ pendeln sich bei ≈ 300 ms ein (q ≈ 2,4).


## Änderungen v13.1 – Kamera
- Strg/Cmd während einer Kamerabewegung drücken/loslassen wechselt sofort zwischen Verschieben und Drehen: `switchCameraDrag` setzt die OrbitControls-Bewegung mit künstlichem `pointerup`/`pointerdown` an der letzten Zeigerposition neu an (`camSwitching` hält diese Ereignisse von der App-Auswahl fern).
- `controls.zoomSpeed = 2` (Mausrad/Trackpad doppelt so schnell).

## Änderungen v13.2 – Bedienung & Beispiel
- Sonne-Panel: „Schatten“ und „Heatmap“ sind ein Umschalter (`seg`). `applyView` leitet `view.shadows = !view.heatmap` ab; schaltet sich die Heatmap mangels Zeitraum ab, kommen die Schatten zurück.
- Seitenleisten: Griffe `.side-toggle` am Rand von `#viewport` setzen `#app.left-collapsed` / `.right-collapsed`; gespeichert unter `localStorage['solarplanner.ui']`. Der Renderer passt sich über den vorhandenen `ResizeObserver` an.
- Beispielprojekt: Baum (14 m, Krone r 3,5 m) südwestlich neben dem Giebel bei (−10, 5,5), ca. 16 % Verschattungsverlust; das Beispiel startet um 15:00, damit der Schatten auf den Modulen zu sehen ist.

## Änderungen v13.3 – Krüppelwalm
- Walmdach (`type: 'hip'`) hat optional `hipRun` = Walmlänge (waagrecht vom Giebel bis zum Firstende, gleiche Neigung). Leer oder ≥ halbe Breite = volles Walmdach; kleiner = Krüppelwalm (Giebelwand bis zur Walm-Unterkante). Bei Krüppelwalm läuft der First immer entlang `length`.
- Eine abgeflachte Traufe (Knick) bildet man als eigenes Pultdach mit geringerer Neigung ab, dessen hohe Kante an der Traufe des Hauptdachs liegt.

## Änderungen v13.4 – Wandmontage
- Neue Montageart `mount: 'wall'`: `x`/`z` = Modulmitte auf der Wandebene, `y` = Höhe der Modulmitte, `wallRoof` = Dach-ID, `tilt` = 90, `azimuth` = Wandausrichtung. `repose` sucht die Wand bei jeder Änderung neu (`findWall`) und hält das Modul innerhalb der Wand; gibt es sie nicht mehr, kommt es auf Dach/Boden.
- `js/walls.js` (rein, ohne THREE, Test `tests/walls.test.mjs`): Wände mit Außennormale aus `roofGeometry().walls`, Wandhöhe je Stelle (Giebel), Gruppe starr platzieren (`placeOnWall`), Reihen übereinander anordnen (`layoutForWall`).
- Ziehen (`startModuleDrag`/`dragModules`): Bezug ist der Fuß des angefassten Moduls, nicht der Zeiger. Trifft er eine Wand, hängt die Gruppe dort; sie löst sich, wenn der Fuß > 0,6 m über den Wandrand hinaus ist oder eine andere Fläche davor liegt.
- Die Wände selbst zeigen keine Heatmap, nur die Module darauf. Temperaturmodell wie dachparallel.

## Änderungen v13.5 – Halbzellenmodule
- `site.model`: `'bypass'` = Halbzellen (Standard, auch für gespeicherte Projekte), `'fullcell'` = Vollzellen (bisheriges Verhalten), `'linear'`. `moduleSamplePoints` liefert zusätzlich `half` (0/1 entlang der langen Seite); Substring-Strom = Mittel der Minima beider Hälften.

## Änderungen v13.6 – Schatten- und Stringverlust getrennt
- `stepAll` liefert zusätzlich `sc.wa` = Leistung am eigenen MPP des Moduls (ohne gemeinsamen Stringstrom); daraus `monthlyA` (Jahr) und `wa` (Moment). Schattenverlust = 1 − allein/unverschattet, Stringverlust = (allein − tatsächlich)/unverschattet. Tooltip, Auswahl und Ergebnis zeigen beides getrennt.

## Änderungen v13.7 – Versionsanzeige und Neuladen
- `js/version.js`: `VERSION` (im Repo von Hand pflegen, der Pages-Workflow überschreibt sie mit dem Release-Tag), `latestVersion()` liest `version.js` am Cache vorbei, `refreshCache()` holt Seite, CSS und alle über `localRefs` gefundenen Module/Worker mit `cache: 'reload'`; danach genügt `location.reload()`. Grund: GitHub Pages sendet `max-age=600` je Datei.
- Neue Module müssen als String-Literal `'./name.js'` importiert werden, sonst werden sie nicht aufgefrischt (`tests/version.test.mjs` prüft das).
- UI (`#btn-version`): prüft beim Start, bei Rückkehr in den Tab (höchstens alle 5 min) und alle 10 min. Vor dem Neuladen `app.saveLocal()`; passt das Foto nicht in den Speicher, wird nachgefragt.

## Änderungen v13.8 – Kameragrenzen und Mausradtempo
- `js/camera.js` (rein, Test `tests/camera.test.mjs`): `makeWheelZoom` begrenzt den Radweg je Ereignis (120 px) und je 100 ms (150 px), 100 px ≈ 7 %. Der `wheel`-Listener in `main.js` fängt das Ereignis vor OrbitControls ab. `zoomSpeed = 2` (v13.1) gilt nur noch für die Mitteltaste.
- `cameraLimits`: Abstand höchstens max(75 m, 11 × Szenenradius), also ≈ 1,8 × Startabstand, Blickpunkt höchstens Szenenradius + 3 m vom Zentrum. Grenzen werden nur zu Beginn einer Kamerabewegung neu gesetzt und nie enger als der aktuelle Stand, damit die Kamera beim Bearbeiten nicht springt.
