# Carrera GO Streckenplaner

Streckenplaner für die Carrera GO im Browser, ohne Installation und ohne Anmeldung. Gemacht fürs Handy, läuft auch am Rechner.

## Was er kann

- **Bestand:** eintragen, was in der Kiste liegt, und sehen, was übrig bleibt. Oder erst bauen und danach die Teileliste ansehen
- **Bauen in 3D:** Loopings, Wallrides, Steilkurven, Sprünge und automatische Brücken, bei denen das Neue dem Bestehenden ausweicht
- **Vorschläge:** Strecke schließen, neue Layouts erfinden (bei wenig Platz auf bis zu fünf Etagen), lohnende Zukäufe finden
- **Rennen ansehen:** zwei verschieden starke Computer fahren gegeneinander, dazu Rundenzeit und Spurvergleich
- **Aufbauhilfe:** die Strecke Teil für Teil durchgehen
- **Export:** Auftrag für 3D-gedruckte Stützen (Markdown mit JSON), Streckenmodell (STL) und Foto (PNG)

Gespeichert wird nur im eigenen Browser. Über einen Streckencode lassen sich Strecken auf andere Geräte mitnehmen.

## Starten

`index.html` im Browser öffnen. Es gibt keinen Build-Schritt und keine Abhängigkeiten.

## Aufbau des Codes

| Datei | Aufgabe |
|---|---|
| `index.html` | die App |
| `rechtliches.html` | Impressum und Datenschutzerklärung |
| `js/vectors.js` | Rechenhelfer für Vektoren und Winkel |
| `js/parts.js` | Teilekatalog, Packungen und Beispielzustand |
| `js/state.js` | Zustand, Rückgängig, Speichern und Streckencode |
| `js/geometry.js` | Lage der Teile, Kollisionen und automatische Brücken |
| `js/solver.js` | Strecken schließen, verbessern und erfinden |
| `js/stunts.js` | Stunts, fertige Strecken und deren Einbau |
| `js/supports.js` | Stützstellen finden |
| `js/camera.js` | Kamera und Projektion |
| `js/scene.js` | 3D-Modell aus der Strecke |
| `js/render.js` | Zeichnen auf die Leinwand |
| `js/export.js` | Export als Markdown, STL und PNG |
| `js/physics.js` | geschätzte Fahrphysik |
| `js/race.js` | Rennen und Streckenanalyse |
| `js/build-guide.js` | Aufbau Schritt für Schritt |
| `js/gestures.js` | Finger- und Mausgesten |
| `js/ui.js` | Kiste, Teile-Kacheln, Knöpfe und Anzeigen |
| `js/tabs.js` | Bereiche wechseln und Plan groß zeigen |
| `js/main.js` | Start der App |

Alle Maße sind in Millimetern. Ein neues Teil kommt in `PARTS` in `js/parts.js`, ein neuer Stunt in `STUNTS` in `js/stunts.js`.

## Genauigkeit

Brücken bekommen Rampen mit begrenzter Steigung und begrenztem Biegeradius (`RAMP_STYLES` in `js/geometry.js`). Diese Grenzen, die Fahrphysik und einige Maße (Looping-Radius, Sprung, Spurwechsel, Engstelle) sind Schätzwerte. Abweichende Maße lassen sich in der App eintragen.

## Hinweise

Kein offizielles Produkt von Carrera. Die Schrift [Saira](https://github.com/Omnibus-Type/Saira) steht unter der [SIL Open Font License](fonts/saira-LICENSE.txt).
