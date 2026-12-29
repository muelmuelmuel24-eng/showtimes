// Fetches showtimes and upcoming releases, and writes site/data.json.
// Needs SHOWTIMES_TOKEN. TMDB_TOKEN adds posters, credits, trailers and Coming Soon.
// OMDB_KEY adds critic scores. SERPAPI_KEY adds
// AMC premium formats, and times for theaters the showtimes service doesn't carry.
import { readFile, writeFile } from 'node:fs/promises';

const root = new URL('../', import.meta.url);
const DATA = new URL('site/data.json', root), STATE = new URL('state.json', root);
const API = process.env.SHOWTIMES_BASE || 'https://api.showtimes-api.com/v5';
const TMDB = process.env.TMDB_BASE || 'https://api.themoviedb.org/3';
const SERP = process.env.SERP_BASE || 'https://serpapi.com/search.json', SKEY = process.env.SERPAPI_KEY?.trim();
const OMDB = process.env.OMDB_BASE || 'https://www.omdbapi.com', OKEY = process.env.OMDB_KEY?.trim();
const KEY = process.env.SHOWTIMES_TOKEN?.trim(), TKEY = process.env.TMDB_TOKEN?.trim();
const GAP = +(process.env.GAP_MS ?? 1150);          // the free plan allows 1 request a second
const WEEK = 7 * 864e5, WEEKLY = 196, DAILY = 26, FIRST = 40; // the free plan allows 200 a week
const DAYS = 7;
const HOME = { lat: 34.2, lng: -84.11 };            // roughly the middle of 30041

const sleep = ms => new Promise(r => setTimeout(r, ms));
const load = async (u, d) => { try { return JSON.parse(await readFile(u, 'utf8')); } catch { return d; } };
const miles = (a, b) => { const r = Math.PI / 180, s = Math.sin((b.lat - a.lat) * r / 2) ** 2 +
  Math.cos(a.lat * r) * Math.cos(b.lat * r) * Math.sin((b.lng - a.lng) * r / 2) ** 2; return 7918 * Math.asin(Math.sqrt(s)); };
const dayStr = n => { const t = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
  return new Date(Date.parse(t + 'T12:00:00Z') + n * 864e5).toISOString().slice(0, 10); };

if (!KEY) { console.log('::warning::SHOWTIMES_TOKEN is missing, so nothing was updated. Add it under Settings > Secrets and variables > Actions.'); process.exit(0); }

const theaters = JSON.parse(await readFile(new URL('theaters.json', root), 'utf8'));
let old = await load(DATA, {});
if (old.sample) old = {};
const eastern = t => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(t));
if (process.env.SCHEDULED === 'true' && old.updated && eastern(old.updated) === dayStr(0)) {
  console.log('Already updated today, so this backup run has nothing to do.');
  process.exit(0);
}
const state = await load(STATE, { requests: [], ids: {}, idsChecked: 0 });
state.requests = state.requests.filter(t => t > Date.now() - WEEK);
let left = Math.max(0, Math.min(state.requests.length ? DAILY : FIRST, WEEKLY - state.requests.length));
console.log(`Showtimes requests available this run: ${left}`);

class Spent extends Error {}
let last = 0;
async function api(path, params) {
  for (let tries = 0; ; tries++) {
    if (left <= 0) throw new Spent('Request allowance used for this run');
    await sleep(Math.max(0, last + GAP - Date.now()));
    left--; last = Date.now(); state.requests.push(last);
    const r = await fetch(`${API}${path}?${new URLSearchParams(params)}`, { headers: { Authorization: `Bearer ${KEY}` }, signal: AbortSignal.timeout(30000) })
      .catch(e => ({ status: 599, headers: new Headers(), text: async () => String(e) }));
    if (r.ok) return r.json();
    const msg = (await r.text()).slice(0, 300), wait = +(r.headers.get('retry-after') || 2);
    if (r.status === 429 && wait > 60) throw new Spent('The weekly allowance is used up');
    if (tries < 2 && (r.status === 429 || r.status >= 500)) { await sleep(wait * 1000); continue; }
    throw new Error(`Showtimes API ${r.status}: ${msg}`);
  }
}
async function pages(path, params, out, mark = {}) { // mark.cursor remembers where to carry on
  do {
    const j = await api(path, { ...params, per_page: 50, ...(mark.cursor && { cursor: mark.cursor }) });
    out.push(...j.data); mark.cursor = j.meta.next_cursor;
  } while (mark.cursor);
  return out;
}

const days = { ...(old.days || {}) }, films = { ...(old.films || {}) };
let shows = (old.shows || []).filter(s => s.at.slice(0, 10) >= dayStr(0));
for (const d in days) if (d < dayStr(0)) delete days[d];

try {
  // 1. Match theaters to the service's IDs. Unmatched ones are looked for again each week.
  const missing = theaters.filter(t => !state.ids[t.key]);
  if (missing.length && (Date.now() - state.idsChecked > 6.5 * 864e5 || process.env.RECHECK === 'true')) {
    const mid = { lat: 33.98, lng: -84.2 };
    const radius = Math.ceil(Math.max(...theaters.map(t => miles(mid, t))) * 1.61 + 3);
    const all = await pages('/cinemas', { country: 'US', latitude: mid.lat, longitude: mid.lng, radius_km: Math.min(100, radius) }, []);
    for (const t of missing) {
      const open = all.filter(c => !c.closed);
      const near = open.map(c => [miles(t, { lat: c.latitude, lng: c.longitude }), c]).sort((a, b) => a[0] - b[0])[0];
      const hit = open.find(c => c.google_place_id === t.place) || (near && near[0] < 0.25 ? near[1] : null);
      if (hit) state.ids[t.key] = hit.id;
      console.log(`${t.name}: ${hit ? `found (${hit.name})` : 'not carried'}`);
    }
    state.idsChecked = Date.now();
  }
  const byId = Object.fromEntries(theaters.filter(t => state.ids[t.key]).map(t => [state.ids[t.key], t.key]));
  const ids = Object.keys(byId).join(',');
  if (!ids) throw new Error('None of the theaters were found');

  // 2. Tomorrow every run, then whichever days were checked longest ago. A day that
  //    didn't fit in the allowance is finished on the next run.
  const premium = s => theaters.find(t => t.key === byId[s.cinema_id])?.screens?.[(s.auditorium || '').replace(/\D+/g, '')];
  const labels = new Map(shows.filter(s => s.fmt).map(s => [s.id, s.fmt])); // found by step 4, kept when a day is fetched again
  const age = d => days[d] || Date.now() - 2.5 * 864e5;
  const rest = Array.from({ length: DAYS }, (_, i) => dayStr(i)).filter((d, i) => i > 1 || (i === 0 && !(days[d] > Date.now() - 1.6 * 864e5)))
    .sort((a, b) => (a === dayStr(0) ? -1 : b === dayStr(0) ? 1 : age(a) - age(b) || a.localeCompare(b)));
  let half = state.half?.day > dayStr(1) ? state.half : null;
  const queue = [...new Set([...(rest[0] === dayStr(0) ? [rest.shift()] : []), dayStr(1), ...(half ? [half.day] : []), ...rest])];
  const reserve = 3; // kept back for film titles
  left -= Math.min(reserve, left);
  try {
    for (const d of queue) {
      const next = new Date(Date.parse(d + 'T12:00:00Z') + 864e5).toISOString().slice(0, 10), got = [];
      const mark = { cursor: half?.day === d ? half.cursor : null }, seen = new Set(half?.day === d ? half.seen : []);
      if (half?.day === d) state.half = half = null;
      let done = false;
      try { await pages('/showtimes', { cinema_id: ids, from: d, to: next }, got, mark); done = true; }
      finally {
        const fresh = got.filter(s => byId[s.cinema_id] && s.film_ids?.length)
          .map(s => ({ id: s.id, th: byId[s.cinema_id], f: s.film_ids, at: s.starts_at, url: s.booking_link || s.listing_page_link || null, ...(s.sold_out && { sold: 1 }), ...((premium(s) || labels.get(s.id)) && { fmt: premium(s) || labels.get(s.id) }) }));
        const have = new Set(fresh.map(s => s.id));
        fresh.forEach(s => seen.add(s.id));
        shows = shows.filter(s => !have.has(s.id) && !(done && s.at.slice(0, 10) === d && !seen.has(s.id))).concat(fresh);
        if (done) { days[d] = Date.now(); console.log(`${d}: ${seen.size} showtimes`); }
        else if (mark.cursor && d > dayStr(1)) state.half = { day: d, cursor: mark.cursor, seen: [...seen] };
      }
    }
  } catch (e) { if (!(e instanceof Spent)) throw e; console.log(e.message); }
  left += reserve;

  // 3. Titles for films not seen before.
  if (shows.some(s => s.f.some(f => !films[f])))
    for (const f of await pages('/films', { cinema_id: ids }, []))
      films[f.id] = { ...films[f.id], title: f.title, year: f.release_year, min: f.runtime, tmdb: f.tmdb_id, imdb: f.imdb_id || films[f.id]?.imdb || null };
} catch (e) {
  if (!(e instanceof Spent)) { await writeFile(STATE, JSON.stringify(state)); console.error(e.message); process.exit(1); }
  console.log(e.message);
}
// 4. Google's listings, through SerpApi: premium formats at the AMCs, and all times at
//    theaters the showtimes service doesn't carry. One search per theater per day.
const plain = t => String(t || '').toLowerCase().normalize('NFKD').replace(/[^a-z0-9]/g, '');
const kind = t => /imax/i.test(t) ? 'IMAX' : /dolby/i.test(t) ? 'Dolby' : /prime|xl|premium|large format/i.test(t) ? 'Premium' : /3d/i.test(t) ? '3D' : '';
function times(list) { // "3:15", "6:45pm" -> minutes; a time with no am/pm takes the next one's
  let half = null; const out = [];
  for (const t of [...list].reverse()) {
    const m = /(\d{1,2}):(\d{2})\s*([ap])?/i.exec(t); if (!m) continue;
    half = m[3]?.toLowerCase() || half || (+m[1] >= 9 && +m[1] < 12 ? 'a' : 'p');
    out.unshift((+m[1] % 12 + (half === 'p' ? 12 : 0)) * 60 + +m[2]);
  }
  return out;
}
function when(d) {
  const next = Array.from({ length: 14 }, (_, i) => dayStr(i));
  if (!d.date) return /today/i.test(d.day || '') ? next[0] : /tomorrow/i.test(d.day || '') ? next[1] : null;
  return next.find(x => new Date(x + 'T12:00:00Z').toLocaleDateString('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }) === d.date.replace(/^\w+, /, '').trim()) || null;
}
const offset = (d, m) => { // Eastern time, with daylight saving
  const z = new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', timeZoneName: 'longOffset' }).formatToParts(new Date(Date.parse(d + 'T05:00:00Z') + m * 6e4)).find(p => p.type === 'timeZoneName').value.slice(3);
  return `${d}T${String(m / 60 | 0).padStart(2, 0)}:${String(m % 60).padStart(2, 0)}:00${z}`;
};
const hash = t => 2e9 + [...t].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 1e9, 7);
const month = dayStr(0).slice(0, 7);
if (state.serp?.month !== month) state.serp = { month, used: 0, last: state.serp?.last || {} };
if (SKEY) for (const t of theaters.filter(t => t.name.startsWith('AMC ') || !state.ids[t.key])) {
  if (state.serp.used >= 240 || state.serp.last[t.key] > Date.now() - 18 * 36e5) continue; // the free plan allows 250 a month
  try {
    const r = await fetch(`${SERP}?${new URLSearchParams({ engine: 'google', q: `${t.google || t.name} showtimes`, location: 'Atlanta, Georgia, United States', hl: 'en', gl: 'us', api_key: SKEY })}`, { signal: AbortSignal.timeout(60000) });
    if (!r.ok) throw new Error(`SerpApi ${r.status}`);
    state.serp.used++; state.serp.last[t.key] = Date.now();
    const found = ((await r.json()).showtimes || []).filter(d => d.movies);
    let hits = 0, listed = 0;
    const known = ((state.formats ||= {})[t.key] || []).filter(d => d >= dayStr(0));
    for (const d of found) {
      const day = when(d); if (!day) continue;
      const add = [], before = hits;
      for (const m of d.movies) for (const g of m.showing || []) for (const min of times([g.time || []].flat())) {
        const at = offset(day, min), fmt = kind(g.type || ''), name = m.name.replace(/\s*\((\d{4})\)$/, ''), title = plain(name);
        listed++;
        if (state.ids[t.key]) {
          const same = shows.filter(s => s.th === t.key && s.at.slice(0, 16) === at.slice(0, 16) && s.f.some(f => { const o = plain(films[f]?.title); return o && title && (o.startsWith(title) || title.startsWith(o)); }));
          // Two rooms can start the same film at once; label only as many as Google lists.
          const s = same.find(s => !s.fmt || s.fmt === fmt);
          if (s) { hits++; if (fmt) s.fmt = fmt; }
        } else {
          let id = Object.keys(films).find(f => plain(films[f].title) === title);
          if (!id) { id = hash(title); films[id] = { title: name, year: +/\((\d{4})\)$/.exec(m.name)?.[1] || null, find: 1 }; }
          add.push({ id: `${t.key}-${id}-${at}`, th: t.key, f: [+id], at, url: t.site || null, ...(fmt && { fmt }) }); hits++;
        }
      }
      if (hits > before && !known.includes(day)) known.push(day);
      if (!state.ids[t.key] && add.length) { shows = shows.filter(s => !(s.th === t.key && s.at.startsWith(day))).concat(add); }
    }
    state.formats[t.key] = known;
    console.log(`${t.name}: Google listed ${listed} times over ${found.length} days, ${hits} used`);
  } catch (e) { console.warn(`${t.name}: Google listings failed. ${e.message}`); }
}
else console.log('No SERPAPI_KEY, so AMC formats, the Tara and the Plaza are left out.');

const used = new Set(shows.flatMap(s => s.f));
for (const id in films) if (!used.has(+id)) delete films[id];

// 5. Posters, trailers and upcoming releases.
async function tmdb(path, params = {}) {
  const v4 = TKEY.length > 60;
  const r = await fetch(`${TMDB}${path}?${new URLSearchParams({ language: 'en-US', ...params, ...(!v4 && { api_key: TKEY }) })}`,
    { headers: v4 ? { Authorization: `Bearer ${TKEY}` } : {}, signal: AbortSignal.timeout(30000) });
  if (!r.ok) throw new Error(`TMDB ${r.status} for ${path}`);
  return r.json();
}
async function details(id) {
  const m = await tmdb(`/movie/${id}`, { append_to_response: 'release_dates,videos,credits' });
  const us = m.release_dates?.results?.find(x => x.iso_3166_1 === 'US')?.release_dates || [];
  const vids = (m.videos?.results || []).filter(v => v.site === 'YouTube' && v.type === 'Trailer');
  const v = vids.find(x => x.official) || vids[0];
  return { title: m.title, year: +(m.release_date || '').slice(0, 4) || null, min: m.runtime || null, poster: m.poster_path || null, about: m.overview || '',
    imdb: m.imdb_id || null, genres: (m.genres || []).slice(0, 3).map(g => g.name), rated: us.map(x => x.certification).find(Boolean) || null,
    by: (m.credits?.crew || []).filter(c => c.job === 'Director').slice(0, 3).map(c => c.name), cast: (m.credits?.cast || []).slice(0, 5).map(c => c.name),
    trailer: v ? `https://www.youtube.com/watch?v=${v.key}` : null,
    dates: us.filter(x => x.type === 2 || x.type === 3).map(x => ({ d: x.release_date.slice(0, 10), limited: x.type === 2 })).sort((a, b) => a.d.localeCompare(b.d)) };
}
async function each(list, fn) { // six at a time
  const q = [...list]; let bad = 0;
  await Promise.all(Array.from({ length: 6 }, async () => { while (q.length) { const x = q.shift(); try { await fn(x); } catch (e) { bad++; console.warn(e.message); } } }));
  if (bad) console.warn(`${bad} movie lookups failed`);
}
let soon = old.soon || [];
if (TKEY) try {
  await each(Object.values(films).filter(f => f.find && !f.tmdb), async f => { // films known only by title
    const j = await tmdb('/search/movie', { query: f.title, region: 'US', ...(f.year && { year: f.year }) });
    const m = j.results.filter(m => plain(m.title) === plain(f.title)).sort((a, b) => b.popularity - a.popularity)[0];
    if (m) { f.tmdb = m.id; f.year ||= +(m.release_date || '').slice(0, 4) || null; }
  });
  await each(Object.values(films).filter(f => f.tmdb && !(f.checked > Date.now() - 5 * 864e5)), async f => {
    const { dates, title, year, min, ...x } = await details(f.tmdb);
    Object.assign(f, x, { imdb: f.imdb || x.imdb, min: f.min || min, checked: Date.now() });
  });
  const found = new Map();
  for (let page = 1; page <= 4; page++) {
    const j = await tmdb('/discover/movie', { region: 'US', with_release_type: '2|3', 'release_date.gte': dayStr(1), 'release_date.lte': dayStr(150), sort_by: 'popularity.desc', page });
    j.results.forEach(m => found.set(m.id, m));
    if (page >= j.total_pages) break;
  }
  const playing = new Set(Object.values(films).map(f => f.tmdb)), next = [];
  await each([...found.keys()].filter(id => !playing.has(id)), async id => {
    const { dates, imdb, ...x } = await details(id), on = dates.find(r => r.d > dayStr(0));
    if (on) next.push({ id, ...x, date: on.d, ...(on.limited && { limited: 1 }) });
  });
  soon = next.sort((a, b) => a.date.localeCompare(b.date) || a.title.localeCompare(b.title));
  console.log(`Coming soon: ${soon.length}`);
} catch (e) { console.warn(`Posters and releases were not updated. ${e.message}`); }
else console.warn('TMDB_TOKEN is missing, so there are no posters or upcoming releases.');

// 6. Critic scores, checked daily because they move while a movie is new.
if (OKEY) {
  let got = 0;
  await each(Object.values(films).filter(f => /^tt\d+$/.test(f.imdb || '')), async f => {
    const r = await fetch(`${OMDB}/?${new URLSearchParams({ apikey: OKEY, i: f.imdb })}`, { signal: AbortSignal.timeout(30000) });
    if (!r.ok) throw new Error(`OMDb ${r.status}`);
    const j = await r.json();
    if (j.Response === 'False') return;
    const rt = parseInt((j.Ratings || []).find(x => x.Source === 'Rotten Tomatoes')?.Value), mc = parseInt(j.Metascore);
    if (rt >= 0) f.rt = rt;
    if (mc >= 0) f.mc = mc;
    if (rt >= 0 || mc >= 0) got++;
  });
  console.log(`Critic scores: found for ${got} of ${Object.keys(films).length} movies`);
} else console.log('No OMDB_KEY, so critic scores are left out.');

await writeFile(DATA, JSON.stringify({
  updated: Date.now(), days, films, soon: soon.filter(m => m.date > dayStr(0)),
  shows: shows.sort((a, b) => a.at.localeCompare(b.at)),
  theaters: theaters.map(({ place, lat, lng, screens, google, ...t }) => ({ ...t, miles: Math.round(miles(HOME, { lat, lng })), map: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(t.name)}&query_place_id=${place}`, ...(t.name.startsWith('AMC ') && { formats: state.formats?.[t.key] || [] }), carried: !!state.ids[t.key] || shows.some(s => s.th === t.key) })),
}));
await writeFile(STATE, JSON.stringify(state));
console.log(`Saved ${shows.length} showtimes for ${Object.keys(films).length} movies. ${state.requests.length} of 200 requests used in the last 7 days.`);
