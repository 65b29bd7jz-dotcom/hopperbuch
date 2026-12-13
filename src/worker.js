// Hopperbuch – Cloudflare Worker
// Liefert die App aus (public/) und holt Vereins-, Mannschafts- und Spieldaten von fussball.de.
// fussball.de hat keine offene Schnittstelle: Der Worker liest die öffentlichen Seiten,
// speichert sie zwischen (Cache) und gibt sie als JSON an die App weiter.

import { parseHTML } from 'linkedom';

const BASE = 'https://www.fussball.de';
const UA = 'Mozilla/5.0 (compatible; Hopperbuch/1.0; private groundhopping diary)';

const json = (data, status = 200, maxAge = 0) =>
  new Response(JSON.stringify(data), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': maxAge ? `public, max-age=${maxAge}` : 'no-store',
    },
  });

const txt = (el) => (el ? el.textContent.replace(/\s+/g, ' ').trim() : '');
const abs = (href) => (!href ? '' : href.startsWith('//') ? 'https:' + href : href.startsWith('/') ? BASE + href : href);
const lastSeg = (href) => (href || '').replace(/\/+$/, '').split('/').pop();

// Holt eine fussball.de-Seite, mit Cloudflare-Cache (ttl Sekunden)
async function grab(url, ttl, ctx) {
  const cache = caches.default;
  const key = new Request(url);
  const hit = await cache.match(key);
  if (hit) return hit.text();
  const res = await fetch(url, { headers: { 'user-agent': UA, 'accept-language': 'de-DE,de' } });
  if (!res.ok) throw new Error(`fussball.de antwortet mit ${res.status} (${url.replace(BASE, '')})`);
  const body = await res.text();
  const copy = new Response(body, { headers: { 'cache-control': `public, max-age=${ttl}` } });
  ctx.waitUntil(cache.put(key, copy));
  return body;
}

const doc = (html) => parseHTML(`<!doctype html><html><body>${html}</body></html>`).document;

// ---------- Parser ----------

function parseClubSearch(html) {
  const d = parseHTML(html).document;
  const list = d.querySelector('#clublist');
  if (!list) return [];
  return [...list.querySelectorAll('li a[href]')].map((a) => ({
    id: lastSeg(a.getAttribute('href')),
    name: txt(a.querySelector('.name')) || txt(a),
    city: txt(a.querySelector('.sub')),
    logo: abs(a.querySelector('img')?.getAttribute('src') || ''),
    url: abs(a.getAttribute('href')),
  })).filter((c) => c.id && c.name);
}

function parseTeams(html) {
  const d = doc(html);
  return [...d.querySelectorAll('.item h4 a[href]')].map((a) => {
    const item = a.closest('.item');
    const sub = [...(item?.querySelectorAll('p, span.sub, .sub') || [])].map(txt).filter(Boolean);
    return {
      id: lastSeg(a.getAttribute('href')),
      name: txt(a),
      info: sub.join(' · '),
      url: abs(a.getAttribute('href')),
    };
  }).filter((t) => t.id && t.name);
}

// "Sa, 25.05.2024 - 15:30 Uhr | Herren | Kreisliga A"
function parseHeadline(s) {
  const m = s.match(/(\d{2})\.(\d{2})\.(\d{4})\s*-\s*(\d{1,2}):(\d{2})/);
  if (!m) return null;
  const parts = s.split('|').map((x) => x.trim());
  return {
    date: `${m[3]}-${m[2]}-${m[1]}`,
    time: `${m[4].padStart(2, '0')}:${m[5]}`,
    ageGroup: parts.length >= 3 ? parts[1] : '',
    competition: parts.length >= 3 ? parts[2] : parts[1] || '',
  };
}

function parseGames(html) {
  const d = doc(`<table>${html}</table>`);
  const games = [];
  let head = null;
  for (const row of d.querySelectorAll('tr')) {
    const cls = row.getAttribute('class') || '';
    if (cls.includes('visible-small') || cls.includes('row-headline')) {
      head = parseHeadline(txt(row));
      continue;
    }
    const score = row.querySelector('td.column-score');
    if (!score || !head) continue;
    let left = row.querySelector('td.column-club-left');
    let right = row.querySelector('td.column-club-right');
    if (!left || !right) {
      const cells = row.querySelectorAll('td.column-club');
      if (cells.length === 2) [left, right] = cells;
    }
    if (!left || !right) continue;
    const link = score.querySelector('a[href]') || row.querySelector('td.column-detail a[href]');
    const href = link?.getAttribute('href') || '';
    const logo = (c) => abs(c.querySelector('[data-responsive-image]')?.getAttribute('data-responsive-image') || '');
    games.push({
      ...head,
      id: href ? lastSeg(href) : `${head.date}_${txt(left)}_${txt(right)}`,
      home: txt(left.querySelector('.club-name')) || txt(left),
      away: txt(right.querySelector('.club-name')) || txt(right),
      homeLogo: logo(left),
      awayLogo: logo(right),
      status: txt(score.querySelector('.info-text')),
      // Ergebnisse sind auf fussball.de per Schrift verschleiert – wir zeigen sie nicht an.
      hasResult: !!score.querySelector('[data-obfuscation]'),
      url: abs(href),
    });
  }
  return games;
}

function parseGameDetails(html) {
  // Regex statt DOM: Spielseiten sind groß und enthalten Vorlagen-Reste, die Parser stören können.
  const m = html.match(/<a[^>]*class="[^"]*\blocation\b[^"]*"[^>]*>([\s\S]*?)<\/a>/i);
  const href = m ? (m[0].match(/href="([^"]*)"/i) || [])[1] : '';
  const location = m ? m[1].replace(/<[^>]+>/g, ' ').replace(/&amp;/g, '&').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim() : '';
  const kind = (location.match(/^(Rasenplatz|Kunstrasenplatz|Hartplatz|Ascheplatz|Halle|Kunstrasen|Kleinfeld)[^,]*/i) || [''])[0];
  return { location, surface: kind, mapsUrl: abs(href || '') };
}

// ---------- Routen ----------

async function api(path, url, ctx) {
  const p = path.split('/').filter(Boolean); // ['api', ...]
  const q = url.searchParams;

  // /api/clubs?q=Mainz
  if (p[1] === 'clubs') {
    const term = (q.get('q') || '').trim();
    if (term.length < 2) return json({ error: 'Suchbegriff zu kurz' }, 400);
    const html = await grab(`${BASE}/suche/-/text/${encodeURIComponent(term)}/restriction/CLUB_AND_TEAM`, 86400, ctx);
    return json(parseClubSearch(html), 200, 3600);
  }

  // /api/club/:id/teams | /api/club/:id/next | /api/club/:id/prev
  if (p[1] === 'club' && p[2]) {
    const id = encodeURIComponent(p[2]);
    if (p[3] === 'teams') {
      const html = await grab(`${BASE}/ajax.club.teams/-/action/search/id/${id}`, 86400, ctx);
      return json(parseTeams(html), 200, 3600);
    }
    if (p[3] === 'next' || p[3] === 'prev') {
      const html = await grab(`${BASE}/ajax.club.${p[3]}.games/-/id/${id}/mode/PAGE`, 3600, ctx);
      return json(parseGames(html), 200, 900);
    }
  }

  // /api/team/:id/next | /api/team/:id/prev
  if (p[1] === 'team' && p[2] && (p[3] === 'next' || p[3] === 'prev')) {
    const id = encodeURIComponent(p[2]);
    const html = await grab(`${BASE}/ajax.team.${p[3]}.games/-/mode/PAGE/team-id/${id}`, 3600, ctx);
    return json(parseGames(html), 200, 900);
  }

  // /api/game?url=https://www.fussball.de/spiel/...
  if (p[1] === 'game') {
    const u = q.get('url') || '';
    if (!/^https:\/\/www\.fussball\.de\/spiel\//.test(u)) return json({ error: 'Ungültige Spiel-Adresse' }, 400);
    const html = await grab(u, 86400, ctx);
    return json(parseGameDetails(html), 200, 3600);
  }

  // /api/locations?ids=ID1,ID2 – Spielorte für bis zu 25 Spiele auf einmal (Spiel-IDs von fussball.de)
  if (p[1] === 'locations') {
    const ids = (q.get('ids') || '').split(',').map((x) => x.trim()).filter((x) => /^[A-Z0-9]{10,40}$/i.test(x)).slice(0, 25);
    const out = {};
    await Promise.all(ids.map(async (id) => {
      try { out[id] = parseGameDetails(await grab(`${BASE}/spiel/-/-/spiel/${id}`, 86400, ctx)); }
      catch (e) { out[id] = { location: '', error: String(e.message || e) }; }
    }));
    return json(out, 200, 3600);
  }

  return json({ error: 'Unbekannte Anfrage' }, 404);
}

export default {
  async fetch(request, env, ctx) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      try {
        return await api(url.pathname, url, ctx);
      } catch (e) {
        return json({ error: String(e.message || e) }, 502);
      }
    }
    return env.ASSETS.fetch(request);
  },
};

export { parseClubSearch, parseTeams, parseGames, parseGameDetails };
