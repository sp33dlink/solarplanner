<p align="center"><img src="assets/logo.svg" width="120" alt="Solarplaner 3D Logo"></p>

# Solarplaner 3D

Webbasierter 3D-Planer für PV-Anlagen: Dach modellieren, Module setzen, Verschattung und Monatsertrag live berechnen.

**Online ausprobieren:** https://sp33dlink.github.io/solarplanner/ (neuestes Release; Klimadaten dort über NASA POWER, weil der PVGIS-Proxy aus `serve.py` fehlt)

## Start

```bash
cd ~/solarplanner && python3 serve.py
```

Dann http://localhost:8080 öffnen. Ein Server ist nötig, weil die Ertragsrechnung in einem Web-Worker läuft. `serve.py` schaltet den Browser-Cache ab, damit nach Änderungen ein normales Neuladen reicht. Three.js wird vom CDN geladen.

**Version und Neuladen:** Oben links steht die laufende Version. Ein Klick darauf lädt die App frisch vom Server, ohne Browser-Cache; das Projekt bleibt erhalten, der Undo-Verlauf nicht. Gibt es eine neuere Version, wird der Knopf orange („v… laden“).

## Ablauf

1. **Standort & Klima**: zwei Wege.
   - **Adresse**: Adresse oder Ort suchen und einen Treffer wählen. Fertig. Die Klimadaten des Orts werden automatisch geladen und als Monatsdiagramm angezeigt: Globalstrahlung, Diffusanteil und Temperatur je Monat. Das Diagramm dient zugleich als Bestätigung, dass der richtige Ort gefunden wurde.
     - Quelle ist zuerst PVGIS-SARAH3 (EU-Kommission, 2005–2023, Satellitendaten inkl. Geländehorizont), über den Proxy in `serve.py`.
     - Ohne PVGIS (außerhalb der Abdeckung oder ohne `serve.py`) springt NASA POWER ein (weltweit, 2001–2025, gröberes Raster).
     - Die Suche nutzt OpenStreetMap/Nominatim.
   - **Manuell**: Breitengrad, Längengrad und Jahres-Globalstrahlung eingeben. Monatsverteilung und Temperatur folgen dem Mittel Deutschlands. Beim Wechsel von „Adresse“ werden die Werte des gefundenen Orts übernommen; zurück zu „Adresse“ gelten wieder dessen Klimadaten.
2. **Foto (optional)**: Luftbild/Satellitenbild hochladen (Norden oben), Referenzlinie über eine bekannte Länge ziehen und die Länge in Metern eingeben. Das Bild liegt danach maßstäblich am Boden.
3. **Dach**: Flach, Sattel, Pult (schräg), Walm oder Freiform. Beim Walmdach legt die **Walmlänge** fest, wie weit der Walm waagrecht vom Giebel zum First reicht (gleiche Neigung wie das Hauptdach); kürzer als die halbe Breite ergibt ein Krüppelwalmdach. Entweder „In Mitte einfügen“ oder „Grundriss aufziehen“ (3 Klicks: Traufkante, dann Breite). Bei Freiform ein Polygon zeichnen.
4. **Module**: Maße und kWp eingeben. Mit „Modul setzen“ (M) einzeln setzen oder mit „Fläche füllen“ (F) eine Dachfläche füllen. Füllen ersetzt die vorhandenen Module dieser Fläche, die neuen bleiben ausgewählt. Solange alle Module einer Fläche ausgewählt sind, füllt jede Änderung an Modulmaßen, Hoch/Quer, Aufständerung oder Abständen die Fläche automatisch neu. Neigung, Azimut, Hoch/Quer und dachparallel/aufgeständert lassen sich pro Auswahl einstellen.
5. **Verschattung**: Bäume setzen. Andere Hindernisse wie Nachbarhäuser, Gauben oder Kamine bildest du als weitere Dächer ab.
6. **Sonne & Liveertrag** (schwebendes Panel oben rechts):
   - Ganz oben die Momentanleistung der Anlage zur eingestellten Zeit bei **wolkenlosem Himmel** (21. des Monats, mit Verschattung).
   - Darunter der „Sonnentag“ (Tagesertrag bei klarem Himmel) und der „Ø-Tag“ (mittlerer Tagesertrag laut Klimadaten, inkl. Bewölkung).
   - Sonnenbahnen ein/aus (startet ausgeschaltet) und der Umschalter **Schatten | Heatmap**: entweder echte Schatten oder die Heatmap.
   - Monat und Uhrzeit, „Tag abspielen“. Im Heatmap-Modus hat jede Zeile vorne einen Haken: „ganzes Jahr“ und „ganzer Tag“ kumulieren die Heatmap und blenden den Slider aus. Der Liveertrag zeigt dann passend:
     - Monat + Uhrzeit: Leistung.
     - Monat + ganzer Tag: Sonnentag in kWh.
     - Ganzes Jahr + Uhrzeit: Leistung je Monat als Balken.
     - Ganzes Jahr + ganzer Tag: Jahresprognose.
   - Beim Hover über ein Modul zeigt ein Tooltip dessen Leistung bei klarem Himmel, Sonnentag, Ø-Tag und Jahresertrag.

**Heatmap-Modus**: Färbt Boden, Dächer und Module ein. Was die Farbe bedeutet, hängt vom Zeitraum ab, den du mit „ganzes Jahr“ und „ganzer Tag“ wählst:
- **Ganzes Jahr + Uhrzeit**: Die Farbe zeigt, *zu welcher Jahreszeit* der Schatten zu dieser Uhrzeit fällt, stufenlos von Hochsommer (gelb) bis Wintersonnenwende (dunkelrot); Sommer liegt oben. Das ist der Schattenfächer. Auf Qualität „grob“ wie früher in 7 Monatsstufen.
- **Ganzer Tag** (fester Monat oder ganzes Jahr): Die Skala zeigt, *wie viel* direkte Sonne im Zeitraum fehlt, von Hellgelb (wenig) bis Dunkelrot (komplett verschattet).
  - Gewichtet wird mit der Direktstrahlung bei klarem Himmel und dem Einfallswinkel. Sonne hinter einer Fläche zählt nicht.
  - Stellen unter 3 % bleiben frei.
- **Ohne beide Haken** ergibt die Heatmap keinen Sinn. Sie schaltet sich dann aus und startet beim nächsten Einschalten mit „ganzes Jahr“.
- **Qualität** regelt sich selbst: Beim Ziehen von Monat/Uhrzeit und bei „Tag abspielen“ rechnet die Heatmap so fein, dass ein Bild etwa 100 ms braucht. Nach dem Loslassen bzw. Stoppen wird sie im Hintergrund in höchster Qualität nachgerechnet (Legende: „wird verfeinert …“); weiteres Ziehen bricht das sofort ab. Nach Änderungen an Dächern, Modulen, Bäumen, Ort oder Haken zielt sie auf etwa 300 ms, ohne Nachberechnung. Die Feinheit reicht von ca. 0,5 m bis 5 cm Rasterweite, bei „ganzer Tag“ von 1 h bis 7,5 min Zeitschritt.

Der Verschattungsverlust je Modul steht im Tooltip und in der Auswahl.

Umgedrehte Monatsfarben (Sommer Rot) per URL: `?farben=sommerrot` bzw. Schalter in [js/config.js](js/config.js).

**Dach bearbeiten**: Ein Dach anklicken, dann links im Abschnitt Dach Höhe, Neigung, Maße und Azimut ändern oder um ±15° drehen (Tasten Q/E, mit Shift 15°). Die Module drehen mit.

Nach jedem Loslassen der Maus bzw. jeder Änderung wird der Ertrag pro Monat neu berechnet: verschattet und unverschattet, pro Modul als Heatmap.

**Bedienung** (wie in Google Maps 3D):
- Ziehen verschiebt die Ansicht.
- Strg/Cmd+Ziehen oder rechte Maustaste dreht und neigt.
- Das Mausrad zoomt. Abstand und Verschieben sind begrenzt, damit das Modell immer in der Nähe bleibt; „3D“ oder „Draufsicht“ zentriert die Ansicht neu.
- Die Griffe ‹ › am linken und rechten Rand der 3D-Ansicht klappen die Seitenleisten ein und aus (der Zustand bleibt gespeichert).
- Ein Modul, Dach oder Baum ziehen verschiebt das Objekt.
- **Wand-PV**: Ein Modul auf eine Hauswand ziehen (oder mit „Modul setzen“ auf die Wand klicken, oder unter Auswahl „Montage: Wand“ wählen) hängt es dort senkrecht auf. An der Wand verschieben Ziehen und Pfeiltasten es nach oben/unten und seitlich; die Höhe lässt sich als „Unterkante“ eingeben. Mehrere ausgewählte Module bleiben als Gruppe zusammen. Über den Wandrand hinausziehen nimmt sie wieder ab.
- Shift+Klick wählt mehrere aus, Shift+Ziehen wählt per Rechteck aus. Entf löscht, R wechselt Hoch/Quer, die Pfeiltasten verschieben, Strg/Cmd+Z macht rückgängig.

## Rechenmodell (vereinfacht)

- **Sonnenstand**: in wahrer Ortszeit, ein repräsentativer Tag pro Monat, halbstündlich.
- **Einstrahlung (Prognose)**: Monatssummen der Globalstrahlung und Diffusanteile aus den Klimadaten des Orts (PVGIS bzw. NASA POWER). Ohne Klimadaten gilt das deutsche Mittelwertprofil, skaliert auf den eingegebenen Jahreswert. Der Tagesverlauf folgt dem Haurwitz-Modell, skaliert auf die Monatssumme.
- **Einstrahlung (Liveertrag)**: Klarer Himmel nach Haurwitz, ohne Skalierung. Der Diffusanteil hängt von der Sonnenhöhe ab (ca. 12 % bei 60°, 33 % bei 10°).
- **Verschattung**: Raytracing von 18 Punkten je Modul zur Sonne und über 120 Himmelsrichtungen (Diffus), gegen Dächer, Wände, Hindernisse und andere Module.
- **Teilverschattung**: Gerechnet wird mit **Halbzellenmodulen** (Standard): 3 Substrings mit Bypass-Diode, jeder aus zwei parallelen Hälften. In jeder Hälfte begrenzt die schwächste Zelle den Strom, die Ströme beider Hälften addieren sich. Umschaltbar auf Vollzellen (ohne Hälften) oder ein lineares Modell ohne Mismatch.
- **Strings**: Standardmäßig hängen alle Module in **String A**. In der Auswahl verteilst du Module auf die Strings A–H oder stellst sie auf „Einzeln (Optimierer)“.
  - Module eines Strings teilen sich den Strom. Verschattete Substrings werden per Diode überbrückt, und der Wechselrichter wählt den besten Arbeitspunkt (globaler MPP).
  - „Einzeln“ rechnet jedes Modul an seinem eigenen MPP, wie mit Optimierern oder Mikro-Wechselrichtern. Dabei gilt ein fester Wandlungsverlust von 1 %.
  - Erst wenn es mehr als eine Verschaltung gibt, tragen die Module farbige Buchstaben und unter „Ergebnis“ erscheint eine Tabelle je String.
  - Nicht modelliert sind das Spannungsfenster des Wechselrichters und ein Tracker, der bei einem schlechteren Arbeitspunkt hängen bleibt.
- **Tooltip**: Die Momentanleistung steht als DC am Modul, ohne Systemverluste („max.“ = unverschattet). Sie gilt für das Modul allein, unabhängig vom String; darunter steht die tatsächliche Leistung des ganzen Strings. Beim Jahresertrag sind Verschattung und Stringverlust getrennt ausgewiesen. Energien (Tag, Jahr) enthalten die Systemverluste.
- **Temperatur**: Zelltemperatur nach Ross = Lufttemperatur + k·Einstrahlung (k = 0,032 K/(W/m²) dachparallel, 0,025 aufgeständert). Die Leistung ändert sich um den Temperaturkoeffizienten (Standard −0,35 %/K) je Grad über bzw. unter 25 °C.
  - Lufttemperatur: Monatsmittel aus den Klimadaten (ohne Daten: Mittel Deutschland) mit Tagesgang (Maximum 15 Uhr).
  - Für die Prognose wird die Erwärmung mit der Einstrahlung sonniger Stunden gerechnet, weil daraus der Großteil der Energie stammt.
  - Ergebnis: typisch −3 % im Jahr, im Sommer −6 bis −7 %, im Winter ein leichter Gewinn.
  - Die Systemverluste enthalten die Temperatur nicht (wie bei PVGIS).
  - Abgleich München, 35° Süd, 1 kWp, 14 % Verluste: Solarplaner 1.123 kWh/kWp; PVGIS 1.137 (freistehend) bzw. 1.096 (gebäudeintegriert).
- **Nicht modelliert**: Mismatch zwischen Modulen eines Strings, Schwachlichtverhalten, Wind. Bäume sind lichtundurchlässig.

Architektur und Schnittstellen: siehe [ARCHITECTURE.md](ARCHITECTURE.md).

## Lizenz

GNU Affero General Public License v3.0, siehe [LICENSE](LICENSE).
