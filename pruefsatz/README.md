# Prüfsatz: bekannte Touren

Zehn Touren, die Ben selbst kennt. Für jede Tour steht in `touren.json`, wo die Schlüsselstellen liegen (mit Quelle) und welche Abschnitte nicht als kritisch gelten dürfen. Bei jedem Push und jedem Pull Request prüft GitHub (`.github/workflows/pruefsatz.yml`), ob die App diese Stellen weiterhin so auswertet. So lässt sich gegenüber Partnern belegen, dass eine Änderung an der App keine bekannte Stelle verliert.

## Was geprüft wird

Die App gibt kein Urteil, sie markiert Stellen, an denen steiles Gelände (über 30°) auf ein Lawinenproblem aus dem Lagebericht trifft. Damit das Ergebnis nicht vom Tagesbericht abhängt, prüft der Prüfsatz mit festen Lagen:

| Lage | Erwartung |
|---|---|
| Altschnee in allen Expositionen und Höhen | Jede erwartete Schlüsselstelle wird markiert, mit der erwarteten Exposition (± ein Sektor). Abschnitte wie Forstwege im Wald werden nicht markiert. |
| Altschnee nur oberhalb des Gipfels | Auf keiner Route wird etwas markiert. |
| Altschnee oberhalb der Waldgrenze | Nichts unterhalb der angenommenen Waldgrenze der Region wird markiert. |

Geprüft wird zweimal: die eingebauten Touren aus `routes.json` und alle Touren so, wie die App eine neu gesuchte Tour auswertet (`tour.js`: Mapzen-Gelände, swisstopo-Hangneigungsklassen, Wald und Wege aus OpenStreetMap).

Ergebnis je Stelle: ✓ wie erwartet, ✗ neue Abweichung (Lauf wird rot), ! bekannte Abweichung (in `touren.json` mit `bekannt` begründet, Lauf bleibt grün), ? offen (Route oder Quelle fehlt). Der letzte Stand steht in `ergebnis.md`.

## Befehle

```
node pruefsatz/pruefen.mjs                 # prüfen, ohne Netz (gespeicherte Punkte)
node pruefsatz/pruefen.mjs --md datei.md   # zusätzlich als Markdown
node pruefsatz/bauen.mjs [tour-id]         # Routen mit tour.js neu rechnen (braucht Netz; hinter einem Proxy mit NODE_USE_ENV_PROXY=1)
```

`bauen.mjs` lädt `logic.js` und `tour.js` unverändert in Node (`umgebung.mjs` bildet nur Canvas und `regions.json` nach). Wald und Wege holt es über die OpenStreetMap-API statt Overpass (`osm.mjs`), damit der Lauf nicht an überlasteten Overpass-Servern scheitert. Die Punkte landen in `punkte/`. Ändert ein Pull Request `tour.js`, rechnet GitHub sie neu.

## Neue Tour oder Schlüsselstelle eintragen

In `touren.json` je Tour:

- `quelle`: woher die Route kommt: `{"typ":"swisstopo","gipfel":…,"ids":[…]}` (Skitourenrouten swisstopo), `{"typ":"osm","relation":…}` (OpenStreetMap-Relation), `{"typ":"camptocamp","route":…}` (Linie einer camptocamp-Route, CC BY-SA) oder `{"typ":"gpx","datei":"gpx/name.gpx"}` (eigene Spur, Datei in `pruefsatz/gpx/`) bzw. `{"typ":"gpx","url":…}` (fremde Spur, wird beim Bauen geladen statt ins Repo kopiert).
- `erwartet`: Liste der Stellen mit `route` (Teil des Routennamens), `hoehe` [von, bis], `steil` (true = muss markiert werden, false = darf nicht markiert werden), optional `expo`, dazu `quelle` (Text und Link) und `status` (`quelle` = aus offener Quelle, `ben` = aus eigener Erfahrung).

## Grenzen

- Die Schlüsselstellen stammen aus offenen Tourenbeschreibungen (vor allem camptocamp.org, dazu Tourismus- und Tourenportale). Die meisten nennen keine Gradzahl, deshalb prüft der Prüfsatz „über 30° und richtige Exposition“, nicht eine genaue Steilheit.
- Gegen die swisstopo-Hangneigungsklassen wird nicht eigens geprüft, weil die App sie selbst verwendet; das wäre ein Zirkelschluss.
- Neu gerechnete Punkte hängen auch an den aktuellen Daten von OpenStreetMap und swisstopo. Ändert sich dort etwas, kann eine Stelle kippen, ohne dass die App geändert wurde.
