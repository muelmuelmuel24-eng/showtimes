// Writes made-up showtimes to site/data.json, for trying the layout without keys.
import { readFile, writeFile } from 'node:fs/promises';
const root = new URL('../', import.meta.url), T = JSON.parse(await readFile(new URL('theaters.json', root)));
const mi = { forsyth: 5, mallofga: 11, avalon: 13, sugarloaf: 15, northpoint: 15, phipps: 28, tara: 30, plaza: 33, midtown: 33 };
const big = ['forsyth', 'mallofga', 'avalon', 'sugarloaf', 'northpoint', 'phipps'];
const F = [['Avengers: Doomsday', 2026, 150, 'PG-13', big, 7], ['Dune: Part Three', 2026, 150, 'PG-13', [...big, 'plaza'], 5], ['Jumanji: Open World', 2026, 126, 'PG-13', big, 4],
 ['The Angry Birds Movie 3', 2026, 98, 'PG', big, 4], ['The Hunger Games: Sunrise on the Reaping', 2026, 158, 'PG-13', big.slice(0, 5), 2], ['The Cat in the Hat', 2026, null, null, ['forsyth', 'mallofga', 'sugarloaf'], 2],
 ['King', 2026, 197, null, ['forsyth', 'sugarloaf'], 2], ['Werwulf', 2026, null, null, ['avalon', 'phipps', 'tara', 'midtown'], 3], ['Possible Love', 2026, null, null, ['tara', 'midtown'], 3],
 ['The Fugitive', 1993, 130, 'PG-13', ['plaza'], 1], ['Black Narcissus', 1947, 101, null, ['tara'], 1], ['From Beyond', 1986, 86, 'R', ['plaza'], 1]];
const INFO = {
  'Avengers: Doomsday': { by: ['Anthony Russo', 'Joe Russo'], cast: ['Robert Downey Jr.', 'Chris Hemsworth', 'Vanessa Kirby', 'Anthony Mackie'], about: 'Heroes from several worlds are drawn together against Doctor Doom.' },
  'Dune: Part Three': { by: ['Denis Villeneuve'], cast: ['Timothée Chalamet', 'Zendaya', 'Florence Pugh', 'Robert Pattinson'], about: 'Years into his reign, Emperor Paul Atreides faces the cost of the war fought in his name.' },
  'The Fugitive': { rt: 96, mc: 87, by: ['Andrew Davis'], cast: ['Harrison Ford', 'Tommy Lee Jones', 'Sela Ward'], about: 'A surgeon wrongly convicted of killing his wife escapes and hunts for the real killer while a U.S. marshal closes in.' },
  'Black Narcissus': { by: ['Michael Powell', 'Emeric Pressburger'], cast: ['Deborah Kerr', 'David Farrar', 'Sabu'], about: 'Nuns setting up a convent high in the Himalayas are unsettled by the place and by each other.' },
  'Werwulf': { by: ['Robert Eggers'], cast: ['Aaron Taylor-Johnson', 'Lily-Rose Depp', 'Willem Dafoe'], about: 'A werewolf tale set in medieval England.' },
};
const format = (k, p, t) => { const f = { forsyth: ['Dolby', 'IMAX'], northpoint: ['Dolby', 'IMAX'], phipps: ['Dolby', 'Dolby'], sugarloaf: ['Dolby', 'Premium'], mallofga: [, 'IMAX'], avalon: ['RPX'] }[k]?.[/Avengers/.test(t) ? 0 : /Dune/.test(t) ? 1 : 2]; return f && p % 3 === 1 ? { fmt: f } : {}; };
const from = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date()), films = {}, shows = [];
F.forEach(([title, year, min, rated, th, per], i) => {
  films[i + 1] = { title, year, min, rated, ...INFO[title] };
  for (let d = 0; d < 7; d++) for (const [j, k] of th.entries()) for (let p = 0; p < per; p++) {
    if (per === 1 && d % 3 !== i % 3) continue;
    const m = per === 1 ? 19 * 60 + 30 : Math.round((11 * 60 + (p + ((i + j) % 4) / 5) * (690 / per)) / 5) * 5;
    const date = new Date(Date.parse(from + 'T12:00:00Z') + d * 864e5).toISOString().slice(0, 10);
    shows.push({ id: shows.length + 1, th: k, f: [i + 1], at: `${date}T${String(m / 60 | 0).padStart(2, 0)}:${String(m % 60).padStart(2, 0)}:00-05:00`, url: null, ...format(k, p, title) });
  }
});
const soon = [['2027-01-15', 'The Beekeeper 2'], ['2027-01-15', 'Children of Blood and Bone'], ['2027-01-22', 'Air Bud Returns'], ['2027-02-05', 'Ice Age: Boiling Point'], ['2027-02-12', "Narnia: The Magician's Nephew"], ['2027-02-19', 'Run Amok', 1], ['2027-03-05', 'The Thomas Crown Affair'], ['2027-03-12', 'The Exorcist: Martyrs'], ['2027-03-19', 'Sonic the Hedgehog 4'], ['2027-03-26', 'Godzilla x Kong: Supernova']].map(([date, title, limited]) => ({ date, title, limited }));
await writeFile(new URL('site/data.json', root), JSON.stringify({ sample: true, from, updated: Date.now(), days: {}, films, shows: shows.sort((a, b) => a.at.localeCompare(b.at)), soon,
  theaters: T.map(({ place, lat, lng, screens, google, ...t }) => ({ ...t, miles: mi[t.key], carried: true, map: `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(t.name)}&query_place_id=${place}` })) }));
