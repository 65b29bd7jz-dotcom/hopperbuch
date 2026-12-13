# Hopperbuch – dein Groundhopping-Tagebuch

Web-App fürs Handy (installierbar auf dem Startbildschirm), angelehnt an den Funktionsumfang von Futbology.

## Was die App kann

- **Entdecken:** Umkreissuche (Ort/PLZ oder GPS, 2–30 km) nach Fußballplätzen aus OpenStreetMap, auf Karte und als Liste. Einzelne Plätze werden zu Sportanlagen zusammengefasst, mit Belag (Rasen, Kunstrasen, Asche).
- **Platz:** Adresse, Route, Vorschläge für Vereine aus dem Ort (Suche auf fussball.de). Mit „Hier zu Hause“ ordnest du Vereine dem Platz zu; die App prüft über die Spielorte der nächsten Spiele, ob der Verein wirklich dort spielt.
- **Verein:** alle nächsten Spiele aller Mannschaften, filterbar nach Senioren / Jugend / „nur dieser Platz“, dazu die Liste der Mannschaften.
- **Mannschaft:** Spielplan und letzte Spiele.
- **Geplant:** gemerkte Spiele, als Kalendertermin (.ics) exportierbar.
- **Tagebuch:** „Ich war da“ übernimmt Spieldaten; dazu Ergebnis, Zuschauer, Eintritt, Sterne-Bewertung, Notizen und beliebig viele Fotos (werden verkleinert gespeichert). Suchbar.
- **Statistik:** Spiele, Grounds, Vereine, Tore, Tore pro Spiel, Karte der besuchten Plätze, Spiele pro Saison, Top-Plätze, Altersklassen, meistgesehene Teams.
- **Datensicherung:** Export/Import als Datei (inkl. Fotos).

## Wichtig zu wissen

- Das Tagebuch liegt **nur auf dem Gerät** (Browser-Speicher). Regelmäßig unter Statistik → „Sicherung speichern“ sichern.
- fussball.de hat keine offizielle Schnittstelle. Der Server-Teil liest die öffentlichen Seiten (mit Zwischenspeicher, damit möglichst wenige Abrufe anfallen). Ändert fussball.de seine Seiten, muss der Parser in `src/worker.js` angepasst werden. Nutze die App nur privat; die Nutzungsbedingungen von fussball.de schränken automatisierte Abrufe ein.
- Ergebnisse vergangener Spiele verschlüsselt fussball.de per Schriftart; die App zeigt sie deshalb nicht an. Im Tagebuch trägst du das Ergebnis selbst ein.

## Einrichtung (einmalig, kostenlos)

Voraussetzung: [Node.js](https://nodejs.org) und ein kostenloses [Cloudflare-Konto](https://dash.cloudflare.com/sign-up).

```bash
cd hopperbuch
npm install
npx wrangler login      # öffnet den Browser für die Cloudflare-Anmeldung
npm test                # prüft die fussball.de-Parser
npx wrangler deploy     # veröffentlicht die App
```

Am Ende steht eine Adresse wie `https://hopperbuch.<dein-name>.workers.dev`. Diese auf dem Handy öffnen und „Zum Home-Bildschirm“ wählen (iPhone: Teilen-Menü; Android: Menü → App installieren).

Lokal testen: `npx wrangler dev` und `http://localhost:8787` öffnen.

## Aufbau

- `src/worker.js` – Cloudflare Worker: liefert die App aus und stellt `/api/clubs`, `/api/club/:id/teams|next|prev`, `/api/team/:id/next|prev` und `/api/locations` bereit.
- `public/` – die App (HTML, CSS, JavaScript, Service Worker für Offline-Start, Icons).
- Kartendaten: OpenStreetMap (Overpass, Nominatim) direkt aus der App.
