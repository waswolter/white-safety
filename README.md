# White Safety – Testversion

Handy-Web-App für die Tourenplanung: Lagebericht für Bayern, Tirol und Graubünden, 3D-Fly-over über bekannte Skitourenrouten und markierte Stellen, an denen die Route durch Gelände führt, das der Lagebericht als kritisch beschreibt.

**Die App gibt kein Urteil wie „sicher“ oder „unsicher“.** Sie ist ein Testprojekt und ersetzt weder den offiziellen Lagebericht noch Ausbildung oder Beurteilung vor Ort.

## Aufbau

| Datei | Inhalt |
|---|---|
| `index.html`, `app.js` | App (MapLibre mit 3D-Gelände, fünf Ansichten) |
| `logic.js` | Regel für kritische Stellen (Hangneigung > 30°, Exposition und Höhe eines Lawinenproblems) |
| `routes.json` | Vorberechnete Routen mit Höhe, Hangneigung und Exposition alle 15 m, auch für das Gelände oberhalb |
| `data.json` | Aktueller Lagebericht, zweimal täglich per GitHub Action (`.github/workflows/lagebericht.yml`) |
| `scripts/` | `fetch_bulletins.py` (Lagebericht), `process.py` und `build.py` (Routen und Gelände auswerten) |

## Quellen

- Lageberichte: Lawinenwarndienst Bayern, Lawinenwarndienst Tirol (über EAWS / avalanche.report), SLF (CC BY 4.0)
- Routen Bayern: © OpenStreetMap-Mitwirkende (ODbL)
- Routen Graubünden: Skitourenrouten © swisstopo
- Karte: OpenTopoMap (CC-BY-SA), Gelände: Mapzen Terrain Tiles (AWS Open Data)
