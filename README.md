# White Safety – Testversion

Handy-Web-App für die Tourenplanung: Lagebericht für Bayern, Österreich, Südtirol, Trentino und die Schweiz, Suche nach beliebigen Skitouren (OpenStreetMap, swisstopo) oder GPX-Import, 3D-Fly-over über die Route und markierte Stellen, an denen die Route durch Gelände führt, das der Lagebericht als kritisch beschreibt.

**Die App gibt kein Urteil wie „sicher“ oder „unsicher“.** Sie ist ein Testprojekt und ersetzt weder den offiziellen Lagebericht noch Ausbildung oder Beurteilung vor Ort.

## Aufbau

| Datei | Inhalt |
|---|---|
| `index.html`, `app.js` | App (MapLibre mit 3D-Gelände, fünf Ansichten). Tour antippen öffnet die Tour-Ansicht: Karte mit Route und Infoblatt (eingeklappt, halb, ganz) mit Kennzahlen, Tourinfo, Höhenprofil, kritischen Abschnitten und Navigation zum Start |
| `tour.js` | Neue Tour: Suche (Nominatim, Overpass, swisstopo), GPX-Import, Geländeauswertung im Browser, Zuordnung zur Lagebericht-Region |
| `regions.json` | Vereinfachte Umrisse der EAWS-Mikroregionen (`scripts/build_regions.py`) |
| `logic.js` | Regel für kritische Stellen (Hangneigung > 30°, Exposition und Höhe eines Lawinenproblems) |
| `routes.json` | Vorberechnete Testrouten mit Höhe, Hangneigung und Exposition alle 15 m, auch für das Gelände oberhalb |
| `bulletins.js` | Lädt den Lagebericht beim Öffnen der App direkt bei den Warndiensten (EAWS / avalanche.report, SLF); kein fester Zeitplan |
| `data.json` | Rückfall-Stand, falls die Warndienste nicht erreichbar sind; bei Bedarf von Hand per GitHub Action (`.github/workflows/lagebericht.yml`) |
| `manifest.webmanifest`, `sw.js`, Icons | Installierbare App (PWA): Offline-Speicher für App, Lagebericht und angesehene Kartenkacheln |
| `vendor/` | MapLibre GL 4.7.1 (BSD-3), lokal, damit die Karte auch offline startet |
| `scripts/` | `fetch_bulletins.py` (Lagebericht), `process.py` und `build.py` (Routen und Gelände auswerten) |

## Quellen

- Lageberichte: Lawinenwarndienste Bayern, Österreich, Südtirol, Trentino (über EAWS / avalanche.report), SLF (CC BY 4.0)
- Regionsgrenzen: EAWS-Mikroregionen (CC0)
- Routen und Ortssuche: © OpenStreetMap-Mitwirkende (ODbL)
- Routen Schweiz: Skitourenrouten © swisstopo
- Karte: OpenTopoMap (CC-BY-SA), Gelände: Mapzen Terrain Tiles (AWS Open Data)
