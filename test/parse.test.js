import assert from 'node:assert';
import { parseClubSearch, parseTeams, parseGames, parseGameDetails } from '../src/worker.js';

const clubs = parseClubSearch(`<div id="clublist"><ul><li><a href="/verein/test-club-e-v/-/id/001VTR8D8C000000VARTQG41VT4929AS"><img src="//media.fussball.de/x.png"><p class="name">Test Club e.V.</p><p class="sub">12345&nbsp;Teststadt</p></a></li><li><a></a></li></ul></div>`);
assert.equal(clubs.length, 1); assert.equal(clubs[0].id, '001VTR8D8C000000VARTQG41VT4929AS'); assert.equal(clubs[0].city, '12345 Teststadt');

const teams = parseTeams(`<div class="item"><h4><a href="/mannschaft/a/-/mannschaft/AAA">Herren</a></h4><p>Kreisliga A</p></div><div class="item"><h4><a href="/mannschaft/b/-/mannschaft/BBB">D-Junioren</a></h4></div>`);
assert.deepEqual(teams.map(t => t.id), ['AAA', 'BBB']); assert.equal(teams[0].info, 'Kreisliga A');

const games = parseGames(`<tr class="visible-small"><td colspan="3">Sa, 25.05.2024 - 15:30 Uhr | Herren | Kreisliga A</td></tr>
<tr><td class="column-club-left"><span class="club-name">Home 1</span><span data-responsive-image="//l/1.png"></span></td><td class="column-score"><a href="https://www.fussball.de/spiel/x/-/spiel/G1"></a><span data-obfuscation="f">&#xE001;</span></td><td class="column-club-right"><span class="club-name">Away 1</span></td></tr>
<tr class="visible-small"><td>So, 26.05.2024 - 11:00 Uhr | D-Junioren | Kreisklasse</td></tr>
<tr><td class="column-club">H2</td><td class="column-score"><a href="/spiel/G2"></a><span class="info-text">Abgesagt</span></td><td class="column-club">A2</td></tr>`);
assert.equal(games.length, 2);
assert.equal(games[0].date, '2024-05-25'); assert.equal(games[0].time, '15:30'); assert.equal(games[0].ageGroup, 'Herren'); assert.equal(games[0].id, 'G1'); assert.ok(games[0].hasResult);
assert.equal(games[1].status, 'Abgesagt'); assert.equal(games[1].home, 'H2'); assert.equal(games[1].competition, 'Kreisklasse');

const det = parseGameDetails(`<section id="stage"><a class="location" href="https://maps.google.com/?q=x">Rasenplatz, Sportpark Nord, Weg 1, 55116 Mainz</a></section>`);
assert.equal(det.surface, 'Rasenplatz'); assert.ok(det.location.includes('Sportpark Nord'));
console.log('Alle Parser-Tests bestanden');
