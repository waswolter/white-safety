# White Safety – Testversion

Handy-Web-App für die Tourenplanung: Lagebericht für Bayern, Österreich, Südtirol, Trentino und die Schweiz, Suche nach beliebigen Skitouren (OpenStreetMap, swisstopo) oder GPX-Import, 3D-Fly-over über die Route und markierte Stellen, an denen die Route durch Gelände führt, das der Lagebericht als kritisch beschreibt.

**Die App gibt kein Urteil wie „sicher“ oder „unsicher“.** Sie ist ein Testprojekt und ersetzt weder den offiziellen Lagebericht noch Ausbildung oder Beurteilung vor Ort.

## Aufbau

| Datei | Inhalt |
|---|---|
| `index.html`, `app.js` | App (MapLibre mit 3D-Gelände, fünf Ansichten). Tour antippen öffnet die Tour-Ansicht: Karte mit Route und Infoblatt (eingeklappt, halb, ganz) mit Kennzahlen, Tourinfo, Höhenprofil, kritischen Abschnitten und Navigation zum Start |
| `tour.js` | Neue Tour: Suche (Nominatim, Overpass, swisstopo), GPX-Import, Geländeauswertung im Browser, Zuordnung zur Lagebericht-Region |
| `regions.json` | Vereinfachte Umrisse der EAWS-Mikroregionen (`scripts/build_regions.py`) |
| `logic.js` | Regel für kritische Stellen (Hangneigung > 30°, Exposition und Höhe eines Lawinenproblems; Steilheit im Wald zählt an der Spur nicht) |
| `routes.json` | Vorberechnete Testrouten mit Höhe, Hangneigung und Exposition alle 15 m, auch für das offene Gelände oberhalb, dazu Wald und Forstweg je Punkt |
| `bulletins.js` | Lädt den Lagebericht beim Öffnen der App direkt bei den Warndiensten (EAWS / avalanche.report, SLF); kein fester Zeitplan |
| `data.json` | Rückfall-Stand, falls die Warndienste nicht erreichbar sind; bei Bedarf von Hand per GitHub Action (`.github/workflows/lagebericht.yml`) |
| `manifest.webmanifest`, `sw.js`, Icons | Installierbare App (PWA): Offline-Speicher für App, Lagebericht und angesehene Kartenkacheln |
| `vendor/` | MapLibre GL 4.7.1 (BSD-3), lokal, damit die Karte auch offline startet |
| `pruefsatz/` | Prüfsatz mit zehn bekannten Touren: erwartete Schlüsselstellen mit Quelle, Test bei jedem Push (`pruefsatz/README.md`) |
| `scripts/` | `fetch_bulletins.py` (Lagebericht), `process.py` und `build.py` (Routen und Gelände auswerten), `land.py` und `update_land.py` (Wald und Wege aus OpenStreetMap) |

## Hangneigung an der Spur

Das Mapzen-Gelände glättet steile Stufen weg (Piz Cotschen, 2620–2870 m: 21–27° statt 30–45°). Deshalb liest die App entlang der Spur zusätzlich die Hangneigungsklassen von swisstopo (30/35/40/45/50°, 10-m-Modelle, deckt auch Bayern, Österreich und Norditalien ab). Weil die Routenlinien generalisiert sind, zählt die höchste Klasse, die mindestens ein Viertel der Fläche im Umkreis von etwa 10 m erreicht. Die Klasse hebt den Mapzen-Wert nur an, senkt ihn nie. Die Suche nach steilen Hängen über der Spur bleibt beim Mapzen-Gelände.

## Wald und Forstwege

Das Geländemodell (ca. 13 m Raster) sieht keinen Forstweg. Ohne Korrektur wäre die „Hangneigung an der Spur“ dort die Neigung der Flanke, die der Weg quert (am Schafreuter über 40° auf einem flachen Forstweg). Deshalb lädt die App Wald (`landuse=forest`, `natural=wood`) und befahrbare Wege aus OpenStreetMap:

- Auf einem Weg (bis 12 m entfernt) zählt die Steigung des Wegs.
- Im Wald zählt die Steilheit an der Spur nicht. Die Karte zeigt solche Abschnitte grün gestrichelt.
- „Über der Spur“ wertet nur offenes Gelände (bis 150 m im Freien, insgesamt bis 300 m hangaufwärts). Ein offener Hang über dem Wald bleibt also sichtbar.
- Grenzen: Lichter Wald, Schneisen und Lichtungen fehlen in OpenStreetMap oft und schützen kaum. Fehlen die Daten (Server überlastet), wertet die App wie bisher und sagt das.

## Quellen

- Lageberichte: Lawinenwarndienste Bayern, Österreich, Südtirol, Trentino (über EAWS / avalanche.report), SLF (CC BY 4.0)
- Regionsgrenzen: EAWS-Mikroregionen (CC0)
- Routen, Ortssuche, Wald und Wege: © OpenStreetMap-Mitwirkende (ODbL)
- Routen Schweiz: Skitourenrouten © swisstopo
- Karte: OpenTopoMap (CC-BY-SA), Gelände: Mapzen Terrain Tiles (AWS Open Data)
- Hangneigungsklassen ab 30°: © swisstopo (aus swissALTI3D, DGM10 Österreich, DGM1 Bayern, TINITALY, RGE ALTI)
