/* Hopperbuch – Groundhopping-Tagebuch */
{
'use strict';

// ---------- Hilfen ----------
const $ = (s, r = document) => r.querySelector(s);
const esc = (v) => String(v ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const safeUrl = (u) => (/^https:\/\//.test(u || '') ? u : '');
const view = $('#view');
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
const today = () => { const d = new Date(); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
const parseDay = (s) => { const [y, m, d] = (s || '').split('-').map(Number); return new Date(y, (m || 1) - 1, d || 1); };
const WD = ['So', 'Mo', 'Di', 'Mi', 'Do', 'Fr', 'Sa'];
const fmtDay = (s) => { const d = parseDay(s); return `${WD[d.getDay()]}, ${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.${d.getFullYear()}`; };
const km = (m) => (m < 1000 ? `${Math.round(m / 10) * 10} m` : `${(m / 1000).toFixed(1).replace('.', ',')} km`);
function dist(a, b) {
  const R = 6371000, r = Math.PI / 180;
  const dLat = (b.lat - a.lat) * r, dLon = (b.lon - a.lon) * r;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
let toastT;
function toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(toastT); toastT = setTimeout(() => t.classList.remove('show'), 2600); }
const loading = (msg = 'Lädt …') => `<p class="mute"><span class="spin"></span>${esc(msg)}</p>`;
const isYouth = (s) => /junior|jugend|\bU\s?\d{1,2}\b|^[A-G]-|[A-G]-Jun|Bambini|Kinder|Mädchen|Juniorinnen/i.test(s || '');
const lsGet = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const lsSet = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch {} };

// ---------- Datenbank (IndexedDB) ----------
const DB = (() => {
  let p;
  const open = () => p || (p = new Promise((res, rej) => {
    const r = indexedDB.open('hopperbuch', 1);
    r.onupgradeneeded = () => {
      const d = r.result;
      d.createObjectStore('entries', { keyPath: 'id' });
      d.createObjectStore('photos', { keyPath: 'id' }).createIndex('entry', 'entryId');
      d.createObjectStore('planned', { keyPath: 'id' });
      d.createObjectStore('grounds', { keyPath: 'id' });
      d.createObjectStore('clubs', { keyPath: 'id' });
    };
    r.onsuccess = () => res(r.result);
    r.onerror = () => rej(r.error);
  }));
  const tx = async (store, mode, fn) => {
    const d = await open();
    return new Promise((res, rej) => {
      const t = d.transaction(store, mode);
      const out = fn(t.objectStore(store));
      t.oncomplete = () => res(out && 'result' in out ? out.result : out);
      t.onerror = () => rej(t.error);
    });
  };
  return {
    all: (s) => tx(s, 'readonly', (o) => o.getAll()),
    get: (s, k) => tx(s, 'readonly', (o) => o.get(k)),
    put: (s, v) => tx(s, 'readwrite', (o) => o.put(v)),
    del: (s, k) => tx(s, 'readwrite', (o) => o.delete(k)),
    byEntry: (id) => tx('photos', 'readonly', (o) => o.index('entry').getAll(id)),
    clear: (s) => tx(s, 'readwrite', (o) => o.clear()),
  };
})();

// ---------- Externe Daten ----------
async function getJSON(url, opts) {
  const r = await fetch(url, opts);
  if (!r.ok) {
    let msg = `Fehler ${r.status}`;
    try { msg = (await r.json()).error || msg; } catch {}
    throw new Error(msg);
  }
  return r.json();
}
const API = {
  clubs: (q) => getJSON(`/api/clubs?q=${encodeURIComponent(q)}`),
  teams: (id) => getJSON(`/api/club/${encodeURIComponent(id)}/teams`),
  clubGames: (id, w = 'next') => getJSON(`/api/club/${encodeURIComponent(id)}/${w}`),
  teamGames: (id, w = 'next') => getJSON(`/api/team/${encodeURIComponent(id)}/${w}`),
  locations: async (urls) => {
    const id = (u) => (u || '').replace(/\/+$/, '').split('/').pop();
    const r = await getJSON(`/api/locations?ids=${urls.map(id).map(encodeURIComponent).join(',')}`);
    return Object.fromEntries(urls.map((u) => [u, r[id(u)] || null]));
  },
};

async function geocode(q) {
  const r = await getJSON(`https://nominatim.openstreetmap.org/search?format=json&limit=1&countrycodes=de,at,ch,lu,nl,be,dk,pl,cz,fr&accept-language=de&q=${encodeURIComponent(q)}`);
  if (!r.length) throw new Error('Ort nicht gefunden');
  return { lat: +r[0].lat, lon: +r[0].lon, label: r[0].display_name.split(',').slice(0, 2).join(',') };
}
const revCache = new Map();
async function reverse(lat, lon) {
  const k = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  if (revCache.has(k)) return revCache.get(k);
  const r = await getJSON(`https://nominatim.openstreetmap.org/reverse?format=json&zoom=17&accept-language=de&lat=${lat}&lon=${lon}`);
  const a = r.address || {};
  const out = {
    road: a.road || a.pedestrian || a.footway || '',
    postcode: a.postcode || '',
    town: a.city || a.town || a.village || a.municipality || '',
    part: a.suburb || a.city_district || a.hamlet || a.village || '',
  };
  revCache.set(k, out);
  return out;
}

const OVERPASS = ['https://overpass-api.de/api/interpreter', 'https://overpass.kumi.systems/api/interpreter'];
async function findGrounds(center, radius) {
  const q = `[out:json][timeout:30];(
    nwr["leisure"="pitch"]["sport"~"soccer|football"](around:${radius},${center.lat},${center.lon});
    nwr["leisure"~"stadium|sports_centre"](around:${radius + 300},${center.lat},${center.lon});
  );out center tags;`;
  let data, err;
  for (const u of OVERPASS) {
    try { data = await getJSON(u, { method: 'POST', body: 'data=' + encodeURIComponent(q) }); break; } catch (e) { err = e; }
  }
  if (!data) throw err || new Error('Kartendienst nicht erreichbar');
  const pt = (e) => ({ lat: e.lat ?? e.center?.lat, lon: e.lon ?? e.center?.lon });
  const pitches = [], centres = [];
  for (const e of data.elements) {
    const t = e.tags || {};
    const p = pt(e);
    if (p.lat == null) continue;
    if (t.leisure === 'pitch') pitches.push({ ...p, t, osm: `${e.type}/${e.id}` });
    else if (!t.sport || /soccer|football|multi/.test(t.sport)) centres.push({ ...p, t, osm: `${e.type}/${e.id}` });
  }
  // Plätze zu Sportanlagen zusammenfassen
  const groups = [];
  for (const p of pitches) {
    let best = null, bd = 260;
    for (const c of centres) { const d = dist(p, c); if (d < bd) { bd = d; best = c; } }
    let g = best ? groups.find((x) => x.centre === best) : groups.find((x) => !x.centre && dist(x.pitches[0], p) < 150);
    if (!g) { g = { centre: best, pitches: [] }; groups.push(g); }
    g.pitches.push(p);
  }
  // Stadien ohne eingezeichnete Plätze trotzdem zeigen
  for (const c of centres) if (c.t.leisure === 'stadium' && !groups.some((g) => g.centre === c)) groups.push({ centre: c, pitches: [] });

  return groups.map((g) => {
    const all = g.pitches.length ? g.pitches : [g.centre];
    const lat = g.centre ? g.centre.lat : all.reduce((s, x) => s + x.lat, 0) / all.length;
    const lon = g.centre ? g.centre.lon : all.reduce((s, x) => s + x.lon, 0) / all.length;
    const named = g.centre?.t.name || g.pitches.find((x) => x.t.name)?.t.name || '';
    const surfaces = [...new Set(g.pitches.map((x) => x.t.surface).filter(Boolean))];
    const tags = { ...(g.centre?.t || {}) };
    g.pitches.forEach((x) => { for (const k of ['operator', 'club', 'owner']) if (x.t[k] && !tags[k]) tags[k] = x.t[k]; });
    return {
      id: (g.centre?.osm || all[0].osm).replace('/', '-'),
      name: named, lat, lon,
      count: g.pitches.length || 1,
      surfaces,
      stadium: g.centre?.t.leisure === 'stadium',
      operator: tags.operator || tags.club || tags.owner || '',
      street: tags['addr:street'] || '',
      city: tags['addr:city'] || '',
      d: dist(center, { lat, lon }),
    };
  }).filter((g) => g.d <= radius + 150).sort((a, b) => a.d - b.d);
}
const SURF = { grass: 'Rasen', artificial_turf: 'Kunstrasen', 'artificial_grass': 'Kunstrasen', dirt: 'Asche', clay: 'Asche', sand: 'Sand', gravel: 'Hartplatz', asphalt: 'Hartplatz', tartan: 'Tartan' };
const surf = (g) => g.surfaces.map((s) => SURF[s] || s).join(', ');
const groundName = (g) => g.name || (g.street ? `Sportplatz ${g.street}` : g.addr?.road ? `Sportplatz ${g.addr.road}` : 'Sportplatz ohne Namen');

// ---------- Zustand ----------
const S = {
  center: lsGet('hb.center', null),
  radius: lsGet('hb.radius', 10000),
  grounds: [],
  map: null,
};

// ---------- Router ----------
const routes = {};
function nav(hash) { if (location.hash === '#' + hash) render(); else location.hash = hash; }
async function render() {
  const h = location.hash.slice(1) || 'entdecken';
  const [name, ...rest] = h.split('-');
  const arg = rest.join('-');
  const top = ['entdecken', 'merkliste', 'tagebuch', 'statistik'];
  const tab = { platz: 'entdecken', verein: 'entdecken', team: 'entdecken', eintrag: 'tagebuch' }[name] || name;
  document.querySelectorAll('.tabs a').forEach((a) => a.classList.toggle('on', a.dataset.tab === tab));
  $('#back').hidden = top.includes(name);
  if (S.map) { S.map.remove(); S.map = null; }
  window.scrollTo(0, 0);
  try { await (routes[name] || routes.entdecken)(arg); }
  catch (e) { view.innerHTML = `<div class="card"><h3>Das hat nicht geklappt</h3><p class="mute">${esc(e.message)}</p><button class="btn" data-act="retry">Nochmal versuchen</button></div>`; }
}
const setTitle = (t) => { $('#title').textContent = t; document.title = t === 'Hopperbuch' ? t : `${t} · Hopperbuch`; };
$('#back').addEventListener('click', () => (history.length > 1 ? history.back() : nav('entdecken')));
addEventListener('hashchange', render);

function makeMap(el, center, zoom = 13) {
  if (!window.L) { el.innerHTML = '<p class="empty">Karte konnte nicht geladen werden.</p>'; return null; }
  const m = L.map(el, { zoomControl: true, attributionControl: true, zoomAnimation: false }).setView([center.lat, center.lon], zoom);
  L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', { maxZoom: 19, attribution: '© OpenStreetMap' }).addTo(m);
  S.map = m;
  return m;
}
const pin = (cls = '') => L.divIcon({ className: 'pin ' + cls, iconSize: [16, 16] });

// ---------- Entdecken ----------
routes.entdecken = async () => {
  setTitle('Hopperbuch');
  const r = S.radius;
  view.innerHTML = `
    <form class="search" id="sf">
      <input id="q" type="search" placeholder="Ort oder PLZ" autocomplete="off" value="${esc(S.center?.label || '')}" aria-label="Ort oder PLZ">
      <button class="btn pri">Suchen</button>
    </form>
    <div class="row" style="margin-top:8px">
      <button class="btn sm" id="gps" type="button">Mein Standort</button>
      <div class="chips grow" id="rad">${[2000, 5000, 10000, 20000, 30000].map((x) => `<button class="chip ${x === r ? 'on' : ''}" data-r="${x}" type="button">${x / 1000} km</button>`).join('')}</div>
    </div>
    <div class="map" id="map"></div>
    <div id="res">${S.center ? '' : '<p class="empty">Ort eingeben oder Standort nutzen, um Fußballplätze im Umkreis zu finden.</p>'}</div>`;

  $('#sf').addEventListener('submit', async (e) => {
    e.preventDefault();
    const q = $('#q').value.trim();
    if (!q) return;
    $('#res').innerHTML = loading('Suche Ort …');
    try { S.center = await geocode(q); lsSet('hb.center', S.center); search(); }
    catch (err) { $('#res').innerHTML = `<p class="empty">${esc(err.message)}</p>`; }
  });
  $('#gps').addEventListener('click', () => {
    if (!navigator.geolocation) return toast('Standort wird nicht unterstützt');
    $('#res').innerHTML = loading('Bestimme Standort …');
    navigator.geolocation.getCurrentPosition(
      (p) => { S.center = { lat: p.coords.latitude, lon: p.coords.longitude, label: 'Mein Standort' }; lsSet('hb.center', S.center); $('#q').value = 'Mein Standort'; search(); },
      () => { $('#res').innerHTML = '<p class="empty">Standort nicht freigegeben. Bitte Ort eingeben.</p>'; },
      { enableHighAccuracy: true, timeout: 15000 });
  });
  $('#rad').addEventListener('click', (e) => {
    const b = e.target.closest('[data-r]'); if (!b) return;
    S.radius = +b.dataset.r; lsSet('hb.radius', S.radius);
    document.querySelectorAll('#rad .chip').forEach((c) => c.classList.toggle('on', c === b));
    if (S.center) search();
  });

  const m = makeMap($('#map'), S.center || { lat: 51.16, lon: 10.45 }, S.center ? 12 : 5);
  const seen = new Set((await DB.all('entries')).map((x) => x.groundId).filter(Boolean));
  let layer = m && L.layerGroup().addTo(m);

  function draw() {
    if (!m) return;
    layer.clearLayers();
    L.marker([S.center.lat, S.center.lon], { icon: pin('me') }).addTo(layer);
    L.circle([S.center.lat, S.center.lon], { radius: S.radius, color: '#155e43', weight: 1, fillOpacity: 0.05 }).addTo(layer);
    S.grounds.forEach((g) => L.marker([g.lat, g.lon], { icon: pin(seen.has(g.id) ? 'seen' : '') })
      .bindTooltip(groundName(g)).on('click', () => openGround(g)).addTo(layer));
    m.fitBounds(L.circle([S.center.lat, S.center.lon], { radius: S.radius }).addTo(layer).getBounds(), { padding: [10, 10], animate: false });
  }
  function list() {
    const n = S.grounds.length;
    $('#res').innerHTML = `<h2>${n} ${n === 1 ? 'Sportanlage' : 'Sportanlagen'} im Umkreis</h2>
      <div class="list">${S.grounds.map((g, i) => `
        <button class="item" data-i="${i}">
          <div class="grow"><h3>${esc(groundName(g))}</h3>
          <div class="mute small">${[g.count > 1 ? g.count + ' Plätze' : '1 Platz', surf(g), g.stadium ? 'Stadion' : '', seen.has(g.id) ? '✓ besucht' : ''].filter(Boolean).map(esc).join(' · ')}</div></div>
          <div class="dist">${km(g.d)}</div>
        </button>`).join('') || '<p class="empty">Keine Fußballplätze gefunden. Radius vergrößern?</p>'}</div>
      <p class="mute small">Plätze aus OpenStreetMap. Fehlt einer, ist er dort noch nicht eingetragen.</p>`;
    $('#res').querySelectorAll('[data-i]').forEach((b) => b.addEventListener('click', () => openGround(S.grounds[+b.dataset.i])));
  }
  async function search() {
    $('#res').innerHTML = loading('Suche Fußballplätze …');
    try { S.grounds = await findGrounds(S.center, S.radius); S.lastKey = `${S.center.lat},${S.center.lon},${S.radius}`; draw(); list(); }
    catch (err) { $('#res').innerHTML = `<p class="empty">${esc(err.message)}</p>`; }
  }
  if (S.center) {
    if (S.grounds.length && S.lastKey === `${S.center.lat},${S.center.lon},${S.radius}`) { draw(); list(); } else search();
  }
};

async function openGround(g) {
  const stored = await DB.get('grounds', g.id);
  await DB.put('grounds', { ...stored, ...g, clubs: stored?.clubs || [] });
  nav('platz-' + g.id);
}

// ---------- Platz ----------
routes.platz = async (id) => {
  const g = await DB.get('grounds', id);
  if (!g) return nav('entdecken');
  setTitle(groundName(g));
  view.innerHTML = `
    <div class="hero"><h2>${esc(groundName(g))}</h2>
      <div class="mute" id="addr">${esc([g.street, g.city].filter(Boolean).join(', '))}</div>
      <div class="mute">${esc([g.count > 1 ? g.count + ' Plätze' : '1 Platz', surf(g), g.stadium ? 'Stadion' : ''].filter(Boolean).join(' · '))}</div>
    </div>
    <div class="map" id="map" style="height:28vh"></div>
    <div class="btns">
      <a class="btn sm" href="https://www.google.com/maps/dir/?api=1&destination=${g.lat},${g.lon}" target="_blank" rel="noopener">Route</a>
      <a class="btn sm" href="https://www.openstreetmap.org/${esc(g.id.replace('-', '/'))}" target="_blank" rel="noopener">In OpenStreetMap</a>
      <button class="btn sm acc" id="visit">Besuch eintragen</button>
    </div>
    <h2>Vereine auf diesem Platz</h2>
    <div id="mine" class="list"></div>
    <h2>Verein suchen</h2>
    <form class="search" id="cf"><input id="cq" type="search" placeholder="Vereinsname oder Ort" aria-label="Verein suchen"><button class="btn pri">Suchen</button></form>
    <div id="cands" class="list" style="margin-top:10px"></div>
    <p class="mute small">Vorschläge kommen aus dem Ort des Platzes. Mit „Hier zu Hause“ merkst du dir, welcher Verein hier spielt; der Abgleich mit den Spielorten auf fussball.de zeigt, ob er wirklich hier spielt.</p>`;

  const m = makeMap($('#map'), g, 16);
  m && L.marker([g.lat, g.lon], { icon: pin() }).addTo(m);
  $('#visit').addEventListener('click', () => editEntry({ groundId: g.id, ground: groundName(g), lat: g.lat, lon: g.lon, date: today() }));

  let addr = g.addr;
  if (!addr) {
    try { addr = await reverse(g.lat, g.lon); g.addr = addr; await DB.put('grounds', g); } catch { addr = {}; }
  }
  if (addr.road || addr.town) $('#addr').textContent = [g.street || addr.road, [addr.postcode, addr.town].filter(Boolean).join(' ')].filter(Boolean).join(', ');
  if (!g.name && addr.road) { setTitle(groundName(g)); $('.hero h2').textContent = groundName(g); }

  const mine = () => {
    $('#mine').innerHTML = g.clubs.length ? g.clubs.map((c) => clubItem(c, true)).join('') : '<p class="mute">Noch kein Verein zugeordnet. Wähle unten einen aus.</p>';
    bindClubs($('#mine'));
  };
  const clubItem = (c, isMine) => `
    <div class="item" data-club="${esc(c.id)}">
      ${safeUrl(c.logo) ? `<img class="logo" src="${esc(c.logo)}" alt="" loading="lazy">` : '<div class="logo"></div>'}
      <div class="grow"><h3>${esc(c.name)}</h3><div class="mute small">${esc(c.city || '')}</div><div class="small" data-check="${esc(c.id)}"></div></div>
      <button class="btn sm ${isMine ? '' : 'pri'}" data-toggle="${esc(c.id)}">${isMine ? 'Entfernen' : 'Hier zu Hause'}</button>
    </div>`;
  let cands = [];
  function bindClubs(root) {
    root.querySelectorAll('[data-club]').forEach((el) => el.addEventListener('click', async (e) => {
      const id = el.dataset.club;
      const c = g.clubs.find((x) => x.id === id) || cands.find((x) => x.id === id);
      if (e.target.closest('[data-toggle]')) {
        e.stopPropagation();
        if (g.clubs.some((x) => x.id === id)) g.clubs = g.clubs.filter((x) => x.id !== id);
        else { g.clubs.push(c); checkHome(c); }
        await DB.put('grounds', g); mine(); showCands();
        return;
      }
      await DB.put('clubs', { ...c, groundId: g.id });
      nav('verein-' + id);
    }));
  }
  function showCands() {
    const list = cands.filter((c) => !g.clubs.some((x) => x.id === c.id));
    $('#cands').innerHTML = list.map((c) => clubItem(c, false)).join('') || '<p class="mute">Keine weiteren Vereine gefunden.</p>';
    bindClubs($('#cands'));
  }
  // Prüft über die Spielorte der nächsten Spiele, ob der Verein hier spielt
  async function checkHome(c) {
    const out = () => document.querySelector(`[data-check="${CSS.escape(c.id)}"]`);
    try {
      const games = (await API.clubGames(c.id, 'next')).filter((x) => x.url).slice(0, 25);
      if (!games.length) { out() && (out().textContent = 'Keine anstehenden Spiele gefunden'); return; }
      const locs = await API.locations(games.map((x) => x.url));
      const n = games.filter((x) => matchesGround(locs[x.url]?.location, g)).length;
      if (out()) out().innerHTML = n ? `<span class="tag here">${n} der nächsten ${games.length} Spiele hier</span>` : `<span class="tag">Keins der nächsten ${games.length} Spiele hier</span>`;
    } catch { out() && (out().textContent = ''); }
  }
  mine();
  g.clubs.forEach(checkHome);

  async function searchClubs(q) {
    $('#cands').innerHTML = loading('Suche Vereine auf fussball.de …');
    try { cands = await API.clubs(q); showCands(); }
    catch (err) { $('#cands').innerHTML = `<p class="mute">${esc(err.message)}</p>`; }
  }
  $('#cf').addEventListener('submit', (e) => { e.preventDefault(); const q = $('#cq').value.trim(); if (q) searchClubs(q); });
  const guess = g.operator || addr.part || addr.town || g.city;
  if (guess) { $('#cq').value = guess; searchClubs(guess); }
};

function matchesGround(loc, g) {
  if (!loc) return false;
  const L = loc.toLowerCase();
  const words = [g.name, g.street, g.addr?.road].filter(Boolean).join(' ').toLowerCase()
    .replace(/str(\.|aße|asse)\b/g, 'str').split(/[^a-zäöüß0-9]+/)
    .filter((w) => w.length > 3 && !['sportplatz', 'sportanlage', 'stadion', 'platz', 'rasenplatz', 'kunstrasenplatz'].includes(w));
  const L2 = L.replace(/str(\.|aße|asse)\b/g, 'str');
  return words.some((w) => L2.includes(w)) && (!g.addr?.postcode || L.includes(g.addr.postcode) || words.length > 0);
}

// ---------- Verein ----------
routes.verein = async (id) => {
  const c = (await DB.get('clubs', id)) || { id, name: 'Verein' };
  setTitle(c.name);
  const ground = c.groundId ? await DB.get('grounds', c.groundId) : null;
  const f = lsGet('hb.filter', 'alle');
  view.innerHTML = `
    <div class="row">${safeUrl(c.logo) ? `<img class="logo" src="${esc(c.logo)}" alt="" style="width:56px;height:56px">` : ''}
      <div class="grow"><h2 style="margin:0">${esc(c.name)}</h2><div class="mute">${esc(c.city || '')}</div></div></div>
    <div class="chips" id="f" style="margin-top:14px">
      ${['alle', 'senioren', 'jugend'].map((x) => `<button class="chip ${x === f ? 'on' : ''}" data-f="${x}">${x[0].toUpperCase() + x.slice(1)}</button>`).join('')}
      ${ground ? `<button class="chip" data-here="1">Nur ${esc(groundName(ground))}</button>` : ''}
    </div>
    <h2>Nächste Spiele</h2><div id="games" class="list">${loading()}</div>
    <h2>Mannschaften</h2><div id="teams" class="list">${loading()}</div>
    <p class="btns" style="margin-top:16px">${safeUrl(c.url) ? `<a class="btn sm" href="${esc(c.url)}" target="_blank" rel="noopener">Auf fussball.de öffnen</a>` : ''}</p>`;

  let filt = f, onlyHere = false, games = [], teams = [], locs = {};
  const pass = (s) => filt === 'alle' || (filt === 'jugend' ? isYouth(s) : !isYouth(s));
  const drawGames = () => {
    const list = games.filter((x) => pass(x.ageGroup + ' ' + x.home + ' ' + x.away)).filter((x) => !onlyHere || matchesGround(locs[x.url]?.location, ground));
    $('#games').innerHTML = list.length ? list.map((x) => gameCard(x, { loc: locs[x.url], here: ground && matchesGround(locs[x.url]?.location, ground) })).join('') : '<p class="mute">Keine Spiele für diese Auswahl.</p>';
    bindGames($('#games'), list, { ground, club: c, locs });
  };
  const drawTeams = () => {
    const list = teams.filter((t) => pass(t.name + ' ' + t.info));
    const grp = (arr, h) => arr.length ? `<h3 style="margin:8px 0 4px">${h}</h3>` + arr.map((t) => `<button class="item" data-team="${esc(t.id)}"><div class="grow"><h3>${esc(t.name)}</h3><div class="mute small">${esc(t.info)}</div></div><span aria-hidden="true">›</span></button>`).join('') : '';
    $('#teams').innerHTML = (grp(list.filter((t) => !isYouth(t.name + ' ' + t.info)), 'Senioren') + grp(list.filter((t) => isYouth(t.name + ' ' + t.info)), 'Jugend')) || '<p class="mute">Keine Mannschaften gefunden.</p>';
    $('#teams').querySelectorAll('[data-team]').forEach((b) => b.addEventListener('click', async () => {
      const t = teams.find((x) => x.id === b.dataset.team);
      lsSet('hb.team.' + t.id, { ...t, club: c.name, clubId: c.id, groundId: c.groundId });
      nav('team-' + t.id);
    }));
  };
  $('#f').addEventListener('click', (e) => {
    const b = e.target.closest('.chip'); if (!b) return;
    if (b.dataset.here) { onlyHere = !onlyHere; b.classList.toggle('on', onlyHere); }
    else { filt = b.dataset.f; lsSet('hb.filter', filt); document.querySelectorAll('#f [data-f]').forEach((x) => x.classList.toggle('on', x === b)); }
    drawGames(); drawTeams();
  });

  API.teams(id).then((t) => { teams = t; drawTeams(); }).catch((e) => { $('#teams').innerHTML = `<p class="mute">${esc(e.message)}</p>`; });
  try { games = await API.clubGames(id, 'next'); drawGames(); }
  catch (e) { $('#games').innerHTML = `<p class="mute">${esc(e.message)}</p>`; return; }
  const urls = games.map((x) => x.url).filter(Boolean).slice(0, 25);
  if (urls.length) { try { locs = await API.locations(urls); drawGames(); } catch {} }
};

// ---------- Mannschaft ----------
routes.team = async (id) => {
  const t = lsGet('hb.team.' + id, { id, name: 'Mannschaft' });
  setTitle(t.name);
  view.innerHTML = `<h2 style="margin-top:4px">${esc(t.name)}</h2><div class="mute">${esc([t.club, t.info].filter(Boolean).join(' · '))}</div>
    <div class="chips" id="w" style="margin-top:12px"><button class="chip on" data-w="next">Spielplan</button><button class="chip" data-w="prev">Letzte Spiele</button></div>
    <div id="games" class="list" style="margin-top:12px">${loading()}</div>
    <p class="btns" style="margin-top:16px">${safeUrl(t.url) ? `<a class="btn sm" href="${esc(t.url)}" target="_blank" rel="noopener">Tabelle &amp; Details auf fussball.de</a>` : ''}</p>`;
  const ground = t.groundId ? await DB.get('grounds', t.groundId) : null;
  async function load(w) {
    $('#games').innerHTML = loading();
    try {
      const games = await API.teamGames(id, w);
      if (w === 'prev') games.reverse();
      $('#games').innerHTML = games.length ? games.map((x) => gameCard(x, { past: w === 'prev' })).join('') : '<p class="mute">Keine Spiele eingetragen.</p>';
      bindGames($('#games'), games, { ground });
      const urls = games.map((x) => x.url).filter(Boolean).slice(0, 25);
      if (urls.length && w === 'next') {
        const locs = await API.locations(urls);
        $('#games').innerHTML = games.map((x) => gameCard(x, { loc: locs[x.url], here: ground && matchesGround(locs[x.url]?.location, ground) })).join('');
        bindGames($('#games'), games, { ground, locs });
      }
    } catch (e) { $('#games').innerHTML = `<p class="mute">${esc(e.message)}</p>`; }
  }
  $('#w').addEventListener('click', (e) => { const b = e.target.closest('[data-w]'); if (!b) return; document.querySelectorAll('#w .chip').forEach((x) => x.classList.toggle('on', x === b)); load(b.dataset.w); });
  load('next');
};

// ---------- Spielkarte ----------
function gameCard(x, o = {}) {
  const d = parseDay(x.date);
  return `<div class="game" data-g="${esc(x.id)}">
    <div class="when"><b>${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.</b><span>${WD[d.getDay()]} ${esc(x.time)}</span></div>
    <div>
      <div class="vs">${esc(x.home)} – ${esc(x.away)}</div>
      <div>${x.ageGroup ? `<span class="tag">${esc(x.ageGroup)}</span>` : ''}${x.competition ? `<span class="tag">${esc(x.competition)}</span>` : ''}${x.status ? `<span class="tag off">${esc(x.status)}</span>` : ''}${o.here ? '<span class="tag here">auf diesem Platz</span>' : ''}</div>
      ${o.loc?.location ? `<div class="mute small">${esc(o.loc.location)}</div>` : ''}
      <div class="btns" style="margin-top:8px">
        ${o.past ? '' : '<button class="btn sm" data-plan>Merken</button>'}
        <button class="btn sm acc" data-visit>Ich war da</button>
        ${safeUrl(x.url) ? `<a class="btn sm" href="${esc(x.url)}" target="_blank" rel="noopener">fussball.de</a>` : ''}
      </div>
    </div></div>`;
}
function bindGames(root, games, ctx = {}) {
  root.querySelectorAll('[data-g]').forEach((el) => {
    const x = games.find((g) => g.id === el.dataset.g);
    if (!x) return;
    const loc = ctx.locs?.[x.url]?.location || '';
    const useGround = ctx.ground && (!loc || matchesGround(loc, ctx.ground));
    const base = {
      gameId: x.id, date: x.date, time: x.time, home: x.home, away: x.away, homeLogo: x.homeLogo, awayLogo: x.awayLogo,
      competition: x.competition, ageGroup: x.ageGroup, url: x.url,
      ground: useGround ? groundName(ctx.ground) : loc.replace(/^(Rasenplatz|Kunstrasenplatz|Hartplatz),\s*/i, ''),
      groundId: useGround ? ctx.ground.id : '', lat: useGround ? ctx.ground.lat : null, lon: useGround ? ctx.ground.lon : null,
    };
    el.querySelector('[data-plan]')?.addEventListener('click', async () => { await DB.put('planned', { id: x.id, ...base, added: Date.now() }); toast('Zur Merkliste hinzugefügt'); });
    el.querySelector('[data-visit]').addEventListener('click', () => editEntry(base));
  });
}

// ---------- Merkliste ----------
routes.merkliste = async () => {
  setTitle('Geplante Spiele');
  const all = (await DB.all('planned')).sort((a, b) => (a.date + a.time).localeCompare(b.date + b.time));
  const t = today();
  const up = all.filter((x) => x.date >= t), old = all.filter((x) => x.date < t);
  view.innerHTML = `<h2 style="margin-top:4px">Geplant</h2>
    <div class="list" id="up">${up.map(planCard).join('') || '<p class="empty">Noch nichts geplant. Merke dir Spiele über „Entdecken“.</p>'}</div>
    ${old.length ? `<h2>Vorbei – warst du da?</h2><div class="list" id="old">${old.map(planCard).join('')}</div>` : ''}`;
  view.querySelectorAll('[data-p]').forEach((el) => {
    const x = all.find((p) => p.id === el.dataset.p);
    el.querySelector('[data-visit]').addEventListener('click', () => editEntry({ ...x, id: undefined, planned: x.id }));
    el.querySelector('[data-del]').addEventListener('click', async () => { await DB.del('planned', x.id); render(); });
    el.querySelector('[data-ics]').addEventListener('click', () => ics(x));
  });
};
function planCard(x) {
  const d = parseDay(x.date);
  return `<div class="game" data-p="${esc(x.id)}">
    <div class="when"><b>${String(d.getDate()).padStart(2, '0')}.${String(d.getMonth() + 1).padStart(2, '0')}.</b><span>${WD[d.getDay()]} ${esc(x.time || '')}</span></div>
    <div><div class="vs">${esc(x.home)} – ${esc(x.away)}</div>
      <div>${x.ageGroup ? `<span class="tag">${esc(x.ageGroup)}</span>` : ''}${x.competition ? `<span class="tag">${esc(x.competition)}</span>` : ''}</div>
      ${x.ground ? `<div class="mute small">${esc(x.ground)}</div>` : ''}
      <div class="btns" style="margin-top:8px"><button class="btn sm acc" data-visit>Ich war da</button><button class="btn sm" data-ics>In Kalender</button><button class="btn sm" data-del>Entfernen</button></div>
    </div></div>`;
}
function ics(x) {
  const [h, mi] = (x.time || '15:00').split(':');
  const s = x.date.replace(/-/g, '') + 'T' + h.padStart(2, '0') + mi + '00';
  const endD = new Date(parseDay(x.date).setHours(+h + 2, +mi));
  const e = `${endD.getFullYear()}${String(endD.getMonth() + 1).padStart(2, '0')}${String(endD.getDate()).padStart(2, '0')}T${String(endD.getHours()).padStart(2, '0')}${String(endD.getMinutes()).padStart(2, '0')}00`;
  const clean = (v) => String(v || '').replace(/[\\;,\n]/g, ' ');
  const body = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Hopperbuch//DE', 'BEGIN:VEVENT', `UID:${clean(x.id)}@hopperbuch`, `DTSTAMP:${s}`,
    `DTSTART;TZID=Europe/Berlin:${s}`, `DTEND;TZID=Europe/Berlin:${e}`, `SUMMARY:${clean(x.home)} – ${clean(x.away)}`,
    `LOCATION:${clean(x.ground)}`, `DESCRIPTION:${clean([x.ageGroup, x.competition].filter(Boolean).join(' · '))}`, 'END:VEVENT', 'END:VCALENDAR'].join('\r\n');
  download(new Blob([body], { type: 'text/calendar' }), `spiel-${x.date}.ics`);
}
function download(blob, name) {
  const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = name;
  document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 5000);
}

// ---------- Tagebuch ----------
const thumbs = new Map();
async function firstPhotoUrl(id) {
  if (thumbs.has(id)) return thumbs.get(id);
  const ph = await DB.byEntry(id);
  const u = ph.length ? URL.createObjectURL(ph.sort((a, b) => a.n - b.n)[0].blob) : '';
  thumbs.set(id, u); return u;
}
routes.tagebuch = async () => {
  setTitle('Tagebuch');
  const all = (await DB.all('entries')).sort((a, b) => (b.date + (b.time || '')).localeCompare(a.date + (a.time || '')));
  const q = lsGet('hb.q', '');
  view.innerHTML = `
    <div class="row"><input id="tq" type="search" placeholder="Suchen: Verein, Platz, Notiz" value="${esc(q)}" aria-label="Tagebuch durchsuchen"><button class="btn acc" id="new">Neu</button></div>
    <h2 id="cnt"></h2><div class="entries" id="ent"></div>`;
  const draw = async () => {
    const s = $('#tq').value.trim().toLowerCase(); lsSet('hb.q', s);
    const list = all.filter((e) => !s || [e.home, e.away, e.ground, e.notes, e.competition, e.ageGroup].join(' ').toLowerCase().includes(s));
    $('#cnt').textContent = all.length ? `${list.length} ${list.length === 1 ? 'Spiel' : 'Spiele'}` : '';
    const urls = await Promise.all(list.map((e) => firstPhotoUrl(e.id)));
    $('#ent').innerHTML = list.map((e, i) => `
      <button class="entry" data-e="${esc(e.id)}">
        ${urls[i] ? `<img src="${urls[i]}" alt="" loading="lazy">` : `<div class="ph">${esc(scoreText(e) || '⚽')}</div>`}
        <div class="b"><div class="mute small">${esc(fmtDay(e.date))}${e.ageGroup ? ' · ' + esc(e.ageGroup) : ''}</div>
          <h3>${esc(e.home)} ${esc(scoreText(e) || '–')} ${esc(e.away)}</h3>
          <div class="mute small">${esc(e.ground || '')}</div></div>
      </button>`).join('') || `<div class="empty">${all.length ? 'Nichts gefunden.' : 'Dein Tagebuch ist noch leer. Such dir in „Entdecken“ ein Spiel oder trage eins von Hand ein.'}</div>`;
    $('#ent').querySelectorAll('[data-e]').forEach((b) => b.addEventListener('click', () => nav('eintrag-' + b.dataset.e)));
  };
  $('#tq').addEventListener('input', draw);
  $('#new').addEventListener('click', () => editEntry({ date: today() }));
  draw();
};
const scoreText = (e) => (e.hs !== '' && e.hs != null && e.as !== '' && e.as != null ? `${e.hs}:${e.as}` : '');

routes.eintrag = async (id) => {
  const e = await DB.get('entries', id);
  if (!e) return nav('tagebuch');
  setTitle(`${e.home} – ${e.away}`);
  const ph = (await DB.byEntry(id)).sort((a, b) => a.n - b.n);
  const urls = ph.map((p) => URL.createObjectURL(p.blob));
  view.innerHTML = `
    ${urls.length ? `<div class="gallery" id="gal">${urls.map((u) => `<img src="${u}" alt="Foto vom Spiel">`).join('')}</div>
      ${urls.length > 1 ? '<div class="btns" style="justify-content:center;margin-top:8px"><button class="btn sm" id="prev">‹ Zurück</button><button class="btn sm" id="next">Weiter ›</button></div>' : ''}` : ''}
    <div class="hero" style="margin-top:12px">
      <div class="mute">${esc(fmtDay(e.date))}${e.time ? ', ' + esc(e.time) + ' Uhr' : ''}</div>
      <h2>${esc(e.home)} <span style="color:var(--flag)">${esc(scoreText(e) || '–')}</span> ${esc(e.away)}</h2>
      <div class="mute">${esc([e.ageGroup, e.competition].filter(Boolean).join(' · '))}</div>
    </div>
    <div class="stats" style="margin-top:12px">
      ${e.ground ? `<div class="stat"><span class="mute small">Platz</span><div><strong>${esc(e.ground)}</strong></div></div>` : ''}
      ${e.rating ? `<div class="stat"><span class="mute small">Bewertung</span><b>${'★'.repeat(e.rating)}</b></div>` : ''}
      ${e.spectators ? `<div class="stat"><span class="mute small">Zuschauer</span><b>${esc(e.spectators)}</b></div>` : ''}
      ${e.price ? `<div class="stat"><span class="mute small">Eintritt</span><b>${esc(e.price)} €</b></div>` : ''}
    </div>
    ${e.notes ? `<h2>Notizen</h2><div class="card note">${esc(e.notes)}</div>` : ''}
    <div class="btns" style="margin-top:16px"><button class="btn pri" id="ed">Bearbeiten</button>${safeUrl(e.url) ? `<a class="btn" href="${esc(e.url)}" target="_blank" rel="noopener">Spiel auf fussball.de</a>` : ''}</div>`;
  $('#ed').addEventListener('click', () => editEntry(e));
  const gal = $('#gal');
  const step = (d) => gal.scrollBy({ left: d * gal.clientWidth, behavior: 'smooth' });
  $('#prev')?.addEventListener('click', () => step(-1));
  $('#next')?.addEventListener('click', () => step(1));
};

// ---------- Eintrag bearbeiten ----------
async function compress(file) {
  const img = await createImageBitmap(file, { imageOrientation: 'from-image' }).catch(() => null);
  if (!img) return file;
  const max = 1800, s = Math.min(1, max / Math.max(img.width, img.height));
  const c = document.createElement('canvas'); c.width = Math.round(img.width * s); c.height = Math.round(img.height * s);
  c.getContext('2d').drawImage(img, 0, 0, c.width, c.height);
  return new Promise((r) => c.toBlob((b) => r(b || file), 'image/jpeg', 0.82));
}
async function editEntry(init) {
  const isNew = !init.id;
  const e = { id: uid(), home: '', away: '', hs: '', as: '', date: today(), time: '', ground: '', competition: '', ageGroup: '', spectators: '', price: '', rating: 0, notes: '', ...init };
  if (!init.id) e.id = uid();
  const existing = isNew ? [] : (await DB.byEntry(e.id)).sort((a, b) => a.n - b.n);
  let photos = existing.map((p) => ({ ...p, url: URL.createObjectURL(p.blob) }));
  const removed = [];
  const sh = $('#sheet'), si = $('#sheetIn');
  si.innerHTML = `
    <form id="ef" class="list">
      <h2 style="margin:0">${isNew ? 'Besuch eintragen' : 'Eintrag bearbeiten'}</h2>
      <div class="grid2"><label>Heim<input name="home" required value="${esc(e.home)}"></label><label>Gast<input name="away" required value="${esc(e.away)}"></label></div>
      <div class="grid2"><label>Tore Heim<input name="hs" type="number" min="0" inputmode="numeric" value="${esc(e.hs)}"></label><label>Tore Gast<input name="as" type="number" min="0" inputmode="numeric" value="${esc(e.as)}"></label></div>
      <div class="grid2"><label>Datum<input name="date" type="date" required value="${esc(e.date)}"></label><label>Anstoß<input name="time" type="time" value="${esc(e.time)}"></label></div>
      <label>Platz<input name="ground" value="${esc(e.ground)}" placeholder="z. B. Sportpark Nord"></label>
      <div class="grid2"><label>Altersklasse<input name="ageGroup" value="${esc(e.ageGroup)}" placeholder="Herren, C-Junioren …" list="ages"></label><label>Wettbewerb<input name="competition" value="${esc(e.competition)}" placeholder="Kreisliga A"></label></div>
      <datalist id="ages">${['Herren', 'Frauen', 'Alte Herren', 'A-Junioren', 'B-Junioren', 'C-Junioren', 'D-Junioren', 'E-Junioren', 'F-Junioren', 'G-Junioren', 'B-Juniorinnen'].map((x) => `<option value="${x}">`).join('')}</datalist>
      <div class="grid2"><label>Zuschauer<input name="spectators" type="number" min="0" inputmode="numeric" value="${esc(e.spectators)}"></label><label>Eintritt in €<input name="price" inputmode="decimal" value="${esc(e.price)}"></label></div>
      <div><span class="mute small">Bewertung</span><div class="stars" id="stars">${[1, 2, 3, 4, 5].map((n) => `<button type="button" data-s="${n}" aria-label="${n} Sterne">★</button>`).join('')}</div></div>
      <label>Notizen<textarea name="notes" placeholder="Stimmung, Bratwurst, Tore, besondere Momente …">${esc(e.notes)}</textarea></label>
      <div><span class="mute small">Fotos</span><div class="thumbs" id="th"></div>
        <label class="btn sm" style="margin-top:8px;display:inline-flex;color:inherit">Fotos hinzufügen<input type="file" accept="image/*" multiple hidden id="pf"></label></div>
      <div class="btns"><button class="btn pri grow">Speichern</button><button type="button" class="btn" id="cx">Abbrechen</button>${isNew ? '' : '<button type="button" class="btn" id="dl" style="color:var(--flag)">Löschen</button>'}</div>
    </form>`;
  sh.hidden = false;
  let rating = e.rating || 0;
  const drawStars = () => si.querySelectorAll('#stars button').forEach((b) => b.classList.toggle('on', +b.dataset.s <= rating));
  drawStars();
  $('#stars').addEventListener('click', (ev) => { const b = ev.target.closest('[data-s]'); if (b) { rating = +b.dataset.s === rating ? 0 : +b.dataset.s; drawStars(); } });
  const drawThumbs = () => {
    $('#th').innerHTML = photos.map((p, i) => `<figure><img src="${p.url}" alt=""><button type="button" data-rm="${i}" aria-label="Foto entfernen">×</button></figure>`).join('');
    $('#th').querySelectorAll('[data-rm]').forEach((b) => b.addEventListener('click', () => { const [p] = photos.splice(+b.dataset.rm, 1); if (p.id) removed.push(p.id); drawThumbs(); }));
  };
  drawThumbs();
  $('#pf').addEventListener('change', async (ev) => {
    for (const f of ev.target.files) { const b = await compress(f); photos.push({ blob: b, url: URL.createObjectURL(b) }); }
    ev.target.value = ''; drawThumbs();
  });
  const close = () => { sh.hidden = true; si.innerHTML = ''; };
  $('#cx').addEventListener('click', close);
  $('#dl')?.addEventListener('click', async () => {
    if ($('#dl').dataset.sure !== '1') { $('#dl').dataset.sure = '1'; $('#dl').textContent = 'Wirklich löschen?'; return; }
    for (const p of existing) await DB.del('photos', p.id);
    await DB.del('entries', e.id); thumbs.delete(e.id); close(); toast('Eintrag gelöscht'); nav('tagebuch');
  });
  $('#ef').addEventListener('submit', async (ev) => {
    ev.preventDefault();
    const fd = Object.fromEntries(new FormData(ev.target));
    const out = { ...e, ...fd, rating, updated: Date.now(), created: e.created || Date.now() };
    delete out.planned;
    await DB.put('entries', out);
    for (const id of removed) await DB.del('photos', id);
    for (let i = 0; i < photos.length; i++) {
      const p = photos[i];
      await DB.put('photos', { id: p.id || uid(), entryId: out.id, n: i, blob: p.blob });
    }
    if (init.planned) await DB.del('planned', init.planned);
    if (init.gameId) await DB.del('planned', init.gameId);
    thumbs.delete(out.id);
    close(); toast('Im Tagebuch gespeichert');
    nav('eintrag-' + out.id);
  });
}
$('#sheet').addEventListener('click', (e) => { if (e.target.id === 'sheet') { $('#sheet').hidden = true; } });

// ---------- Statistik ----------
const season = (d) => { const x = parseDay(d); const y = x.getMonth() >= 6 ? x.getFullYear() : x.getFullYear() - 1; return `${y}/${String(y + 1).slice(2)}`; };
routes.statistik = async () => {
  setTitle('Statistik');
  const all = await DB.all('entries');
  const goals = all.reduce((s, e) => s + (+e.hs || 0) + (+e.as || 0), 0);
  const withScore = all.filter((e) => scoreText(e)).length;
  const grounds = new Set(all.map((e) => e.groundId || (e.ground || '').toLowerCase()).filter(Boolean));
  const clubs = new Set(all.flatMap((e) => [e.home, e.away]).map((x) => (x || '').replace(/\s+(I{1,3}|IV|V|\d+)$/, '').trim()).filter(Boolean));
  const count = (key) => { const m = {}; all.forEach((e) => { const k = key(e); if (k) m[k] = (m[k] || 0) + 1; }); return Object.entries(m).sort((a, b) => b[1] - a[1]); };
  const bars = (rows, n = 8) => { const mx = rows[0]?.[1] || 1; return rows.slice(0, n).map(([k, v]) => `<div class="bar"><span>${esc(k)}</span><i style="width:${(v / mx) * 100}%"></i><span>${v}</span></div>`).join('') || '<p class="mute">Noch keine Daten.</p>'; };
  const seasons = count((e) => season(e.date)).sort((a, b) => b[0].localeCompare(a[0]));
  const youth = all.filter((e) => isYouth(e.ageGroup + ' ' + e.home + ' ' + e.away)).length;
  view.innerHTML = `
    <div class="hero"><div class="mute">Deine Groundhopping-Bilanz</div><h2>${all.length} ${all.length === 1 ? 'Spiel' : 'Spiele'} auf ${grounds.size} ${grounds.size === 1 ? 'Platz' : 'Plätzen'}</h2>
      <div class="mute">${all.length ? `${all.length - youth} Senioren · ${youth} Jugend` : 'Trag dein erstes Spiel ein.'}</div></div>
    <div class="stats" style="margin-top:12px">
      <div class="stat"><span class="mute small">Grounds</span><b>${grounds.size}</b></div>
      <div class="stat"><span class="mute small">Vereine gesehen</span><b>${clubs.size}</b></div>
      <div class="stat"><span class="mute small">Tore</span><b>${goals}</b></div>
      <div class="stat"><span class="mute small">Tore pro Spiel</span><b>${withScore ? (goals / withScore).toFixed(1).replace('.', ',') : '–'}</b></div>
    </div>
    <div class="map" id="map"></div>
    <h2>Spiele pro Saison</h2><div class="card">${bars(seasons, 12)}</div>
    <h2>Meistbesuchte Plätze</h2><div class="card">${bars(count((e) => e.ground))}</div>
    <h2>Altersklassen</h2><div class="card">${bars(count((e) => e.ageGroup || 'ohne Angabe'))}</div>
    <h2>Meistgesehene Teams</h2><div class="card">${bars(count((e) => e.home).concat(count((e) => e.away)).reduce((m, [k, v]) => { const f = m.find((x) => x[0] === k); f ? f[1] += v : m.push([k, v]); return m; }, []).sort((a, b) => b[1] - a[1]))}</div>
    <h2>Datensicherung</h2>
    <div class="card"><p class="mute" style="margin-top:0">Dein Tagebuch liegt nur auf diesem Gerät. Sichere es regelmäßig als Datei, auch um es auf ein anderes Gerät zu übertragen.</p>
      <div class="btns"><button class="btn pri" id="exp">Sicherung speichern</button><label class="btn">Sicherung laden<input type="file" accept="application/json,.json" hidden id="imp"></label></div></div>`;
  const pts = (await DB.all('grounds')).filter((g) => all.some((e) => e.groundId === g.id));
  all.filter((e) => e.lat && !e.groundId).forEach((e) => pts.push({ lat: e.lat, lon: e.lon, name: e.ground }));
  const m = makeMap($('#map'), pts[0] || { lat: 51.16, lon: 10.45 }, pts.length ? 10 : 5);
  if (m && pts.length) {
    const grp = L.featureGroup(pts.map((g) => L.marker([g.lat, g.lon], { icon: pin('seen') }).bindTooltip(groundName(g)))).addTo(m);
    m.fitBounds(grp.getBounds(), { padding: [30, 30], maxZoom: 14, animate: false });
  }
  $('#exp').addEventListener('click', exportAll);
  $('#imp').addEventListener('change', (ev) => ev.target.files[0] && importAll(ev.target.files[0]));
};

const b64 = (blob) => new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(blob); });
async function exportAll() {
  toast('Sicherung wird erstellt …');
  const photos = await Promise.all((await DB.all('photos')).map(async (p) => ({ ...p, blob: await b64(p.blob) })));
  const data = { app: 'hopperbuch', v: 1, at: new Date().toISOString(), entries: await DB.all('entries'), planned: await DB.all('planned'), grounds: await DB.all('grounds'), clubs: await DB.all('clubs'), photos };
  download(new Blob([JSON.stringify(data)], { type: 'application/json' }), `hopperbuch-${today()}.json`);
}
async function importAll(file) {
  try {
    const data = JSON.parse(await file.text());
    if (data.app !== 'hopperbuch') throw new Error('Keine Hopperbuch-Sicherung');
    for (const s of ['entries', 'planned', 'grounds', 'clubs']) for (const x of data[s] || []) await DB.put(s, x);
    for (const p of data.photos || []) await DB.put('photos', { ...p, blob: await (await fetch(p.blob)).blob() });
    thumbs.clear();
    toast(`${(data.entries || []).length} Einträge geladen`); render();
  } catch (e) { toast('Laden fehlgeschlagen: ' + e.message); }
}

view.addEventListener('click', (e) => { if (e.target.closest('[data-act="retry"]')) render(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js').catch(() => {});
render();
}
