// RYM V4 — fonction serveur unique (aucune clé API requise, tout est gratuit).
// ?op=places&cat=hotel&wil=16&q=nom   -> OpenStreetMap (Overpass)
// ?op=enrich&wikidata=Q123&commons=File:x.jpg -> Wikidata + Wikipédia + Wikimedia Commons
// ?op=health -> état des sources
const UA = 'Mozilla/5.0 (compatible; RYM-tourisme/1.0; +https://rym-darija-alg-rien.vercel.app)';
const ENDPOINTS = [process.env.OVERPASS_URL || 'https://overpass-api.de/api/interpreter', 'https://lz4.overpass-api.de/api/interpreter', 'https://z.overpass-api.de/api/interpreter', 'https://overpass.openstreetmap.fr/api/interpreter', 'https://overpass.osm.jp/api/interpreter', 'https://overpass.private.coffee/api/interpreter'];
const CAT = {
  monument: ['["historic"~"^(monument|memorial|castle|fort|ruins|city_gate|citywalls|tomb)$"]'],
  museum: ['["tourism"="museum"]'],
  beach: ['["natural"="beach"]'],
  park: ['["boundary"="national_park"]', '["leisure"="nature_reserve"]'],
  archaeo: ['["historic"="archaeological_site"]'],
  attraction: ['["tourism"~"^(attraction|viewpoint)$"]'],
  restaurant: ['["amenity"="restaurant"]'],
  cafe: ['["amenity"="cafe"]'],
  hotel: ['["tourism"~"^(hotel|guest_house|hostel|motel)$"]']
};
const hits = new Map(); // limitation simple par IP (au mieux, mémoire de l'instance)
function limited(ip) {
  const now = Date.now(), a = (hits.get(ip) || []).filter(t => now - t < 60000);
  a.push(now); hits.set(ip, a); if (hits.size > 500) hits.clear();
  return a.length > 30;
}
async function getJSON(url, opt = {}, ms = 22000) {
  const c = new AbortController(), t = setTimeout(() => c.abort(), ms);
  try {
    const r = await fetch(url, { ...opt, signal: c.signal, headers: { 'User-Agent': UA, Accept: '*/*', Referer: 'https://rym-darija-alg-rien.vercel.app/', ...(opt.headers || {}) } });
    const txt = await r.text();
    if (!r.ok) { const e = new Error('HTTP ' + r.status + ' ' + txt.replace(/\s+/g, ' ').slice(0, 140)); e.status = r.status; throw e; }
    try { return JSON.parse(txt); } catch (x) { throw new Error('non-JSON ' + txt.replace(/<[^>]*>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 220)); }
  } finally { clearTimeout(t); }
}
const clean = s => String(s || '').replace(/[^\p{L}\p{N} '\-]/gu, '').trim().slice(0, 60);
function norm(s) { return String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9؀-ۿ]/g, ''); }
function build(cat, wil, q, limit) {
  const filters = cat === 'all' ? Object.values(CAT).flat() : CAT[cat];
  const area = wil ? `area["ISO3166-2"="DZ-${wil}"]->.a;` : 'area["ISO3166-1"="DZ"]->.a;';
  const nm = q ? `[~"^name(:fr|:ar)?$"~"${q}",i]` : '["name"]';
  return `[out:json][timeout:25];${area}(${filters.map(f => `nwr${f}${nm}(area.a);`).join('')});out center tags ${limit};`;
}
function dist(a, b) { const k = 111320, dx = (a.lon - b.lon) * k * Math.cos(a.lat * Math.PI / 180), dy = (a.lat - b.lat) * k; return Math.hypot(dx, dy); }
function inferCat(t, def) {
  if (t.amenity === 'restaurant') return 'restaurant'; if (t.amenity === 'cafe') return 'cafe';
  if (/^(hotel|guest_house|hostel|motel)$/.test(t.tourism)) return 'hotel'; if (t.tourism === 'museum') return 'museum';
  if (t.natural === 'beach') return 'beach'; if (t.boundary === 'national_park' || t.leisure === 'nature_reserve') return 'park';
  if (t.historic === 'archaeological_site') return 'archaeo'; if (t.historic) return 'monument';
  if (/^(attraction|viewpoint)$/.test(t.tourism)) return 'attraction'; return def === 'all' ? 'attraction' : def;
}
function normalize(el, cat, now) {
  const t = el.tags || {}; cat = inferCat(t, cat);
  const lat = el.lat ?? el.center?.lat, lon = el.lon ?? el.center?.lon;
  const name = (t['name:fr'] || t.name || '').trim();
  const addr = [t['addr:housenumber'], t['addr:street'], t['addr:city']].filter(Boolean).join(' ');
  const it = {
    id: 'osm:' + el.type[0] + el.id, cat, name, nameAr: t['name:ar'] || '', lat, lon,
    addr, phone: t.phone || t['contact:phone'] || '', website: t.website || t['contact:website'] || '',
    hours: t.opening_hours || '', wikidata: /^Q\d+$/.test(t.wikidata || '') ? t.wikidata : '',
    wikipedia: t.wikipedia || '', commons: /^File:/.test(t.wikimedia_commons || '') ? t.wikimedia_commons : '',
    photo: '', commune: t['addr:city'] || t['addr:municipality'] || '', quartier: t['addr:suburb'] || t['addr:quarter'] || '', coordType: el.type === 'node' ? 'point' : 'centre', osmUrl: `https://www.openstreetmap.org/${el.type}/${el.id}`, source: 'OpenStreetMap', fetchedAt: now
  };
  // validation avant publication : nom + coordonnées obligatoires
  const miss = []; if (!name) miss.push('name'); if (typeof lat !== 'number' || typeof lon !== 'number') miss.push('coords');
  it.valid = miss.length === 0; it.missing = ['addr', 'phone', 'website', 'hours'].filter(k => !it[k]);
  return it;
}
function dedupe(list) {
  const out = [];
  for (const a of list) {
    const d = a.wikidata ? out.find(b => b.wikidata === a.wikidata) : null; // fusion uniquement sur identifiant Wikidata identique
    if (d) { for (const k of ['addr', 'phone', 'website', 'hours', 'wikidata', 'wikipedia', 'commons', 'nameAr', 'photo']) if (!d[k] && a[k]) d[k] = a[k]; d.dups = (d.dups || 0) + 1; }
    else out.push(a);
  }
  return out;
}

const WDC = { monument: ['Q4989906', 'Q23413', 'Q57821', 'Q109607'], museum: ['Q33506'], beach: ['Q40080'], park: ['Q46169', 'Q179049'], archaeo: ['Q839954'], attraction: ['Q570116'], restaurant: ['Q11707'], cafe: ['Q30022'], hotel: ['Q27686'] };
async function wikidataPlaces(cat, wil, name, limit, now) {
  const cats = cat === 'all' ? Object.keys(WDC) : [cat], out = [];
  await Promise.all(cats.map(async c => {
    const cls = WDC[c].map(x => 'wd:' + x).join(' ');
    const scope = wil ? `?w wdt:P300 "DZ-${wil}". ?p wdt:P131* ?w.` : '?p wdt:P17 wd:Q262.';
    const flt = name ? `FILTER(CONTAINS(LCASE(STR(?pLabel)),"${name.toLowerCase()}"))` : '';
    const q = `SELECT DISTINCT ?p ?pLabel ?ar ?c ?t ?img WHERE { VALUES ?t { ${cls} } ${scope} ?p wdt:P31/wdt:P279* ?t. ?p wdt:P625 ?c. OPTIONAL { ?p wdt:P18 ?img } OPTIONAL { ?p rdfs:label ?ar FILTER(LANG(?ar)="ar") } SERVICE wikibase:label { bd:serviceParam wikibase:language "fr,en". } ${flt} } LIMIT ${limit}`;
    const j = await getJSON('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q), { headers: { Accept: 'application/sparql-results+json' } }, 20000);
    for (const b of j.results.bindings) {
      const m = /Point\(([-\d.]+) ([-\d.]+)\)/.exec(b.c.value), id = b.p.value.split('/').pop(), nm = b.pLabel.value;
      if (!m || /^Q\d+$/.test(nm)) continue;
      out.push({ id: 'wd:' + id, cat: c, name: nm, nameAr: b.ar ? b.ar.value : '', lat: +m[2], lon: +m[1], addr: '', phone: '', website: '', hours: '', wikidata: id, wikipedia: '', commons: '', photo: '', coordType: 'wikidata', osmUrl: 'https://www.wikidata.org/wiki/' + id, source: 'Wikidata', fetchedAt: now, valid: true, missing: ['addr', 'phone', 'website', 'hours'] });
    }
  }));
  return out;
}
const DBG = [];
// ===== Bibliothèque photo validée (data/photos.json, construite en WebP par scripts/build-photos.js) =====
// Aucune photo n'est attribuée automatiquement : un lieu n'a de photo que si son identifiant Wikidata figure dans la bibliothèque.
let LIBC = null;
function readJson(p) { try { return JSON.parse(require('fs').readFileSync(require('path').join(__dirname, '..', p), 'utf8')); } catch (e) { return null; } }
async function library() {
  if (LIBC && Date.now() - LIBC.t < 3600000) return LIBC.list;
  let list = readJson('data/photos.built.json');
  if (!list || !list.length) {
    const src = readJson('data/photos.json') || [];
    const strip = h => String(h || '').replace(/<[^>]*>/g, '').trim();
    list = [];
    try {
      const j = await getJSON('https://commons.wikimedia.org/w/api.php?action=query&format=json&prop=imageinfo&iiprop=url|extmetadata&iiurlwidth=1000&titles=' + encodeURIComponent(src.map(x => 'File:' + x.file.replace(/_/g, ' ')).join('|')), {}, 12000);
      const by = {}; Object.values((j.query && j.query.pages) || {}).forEach(pg => { const ii = pg.imageinfo && pg.imageinfo[0]; if (ii) by[(pg.title || '').replace(/^File:/, '').replace(/ /g, '_')] = ii; });
      for (const p of src) { const ii = by[p.file]; if (!ii || !ii.thumburl) continue; const m = ii.extmetadata || {}; list.push({ ...p, local: '', remote: ii.thumburl, author: strip(m.Artist && m.Artist.value).slice(0, 120), license: strip(m.LicenseShortName && m.LicenseShortName.value), licenseUrl: (m.LicenseUrl && m.LicenseUrl.value) || '', source: ii.descriptionurl, verified: '' }); }
    } catch (e) { DBG.push('lib:' + String(e.message).slice(0, 60)); }
  }
  LIBC = { t: Date.now(), list };
  return list;
}
const photoOf = p => ({ id: p.id, url: p.local || p.remote, author: p.author, license: p.license, licenseUrl: p.licenseUrl, source: p.source, name: p.name, local: !!p.local });
async function applyLib(items) {
  const lib = await library(), by = {}; lib.forEach(p => { if (p.qid) by[p.qid] = p; });
  items.forEach(i => { delete i.photo; delete i.photoMeta; const p = i.wikidata && by[i.wikidata]; if (p) { const m = photoOf(p); i.photo = m.url; i.photoMeta = m; } });
  return items;
}
async function withThumbs(items) { await applyLib(items); items.sort((a, b) => (b.photo ? 1 : 0) - (a.photo ? 1 : 0)); return items; }
async function slidesData() {
  const lib = await library();
  return lib.map(p => ({ id: p.id, wil: p.wil, name: p.name, qid: p.qid || '', photo: p.local || p.remote, author: p.author, license: p.license, link: p.source, local: !!p.local }));
}
async function healthCheck() {
  const t = async (n, f) => { const t0 = Date.now(); try { const ok = await f(); return [n, { ok: !!ok, ms: Date.now() - t0 }]; } catch (e) { return [n, { ok: false, ms: Date.now() - t0, error: String(e.message).slice(0, 80) }]; } };
  const r = await Promise.all([
    t('overpass', async () => { const qh = '?data=' + encodeURIComponent('[out:json][timeout:8];node(36.78,3.05,36.79,3.06)["tourism"];out 1;'); const j = await Promise.any(ENDPOINTS.map(ep => getJSON(ep + qh, {}, 8000))); return Array.isArray(j.elements); }),
    t('wikidata', async () => { const j = await getJSON('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent('SELECT ?i WHERE { wd:Q3361082 wdt:P18 ?i } LIMIT 1'), { headers: { Accept: 'application/sparql-results+json' } }, 10000); return j.results.bindings.length > 0; }),
    t('wikipedia', async () => { const j = await getJSON('https://fr.wikipedia.org/w/api.php?action=query&format=json&prop=pageimages&titles=Timgad', {}, 8000); return !!j.query; }),
    t('commons', async () => { const j = await getJSON('https://commons.wikimedia.org/w/api.php?action=query&format=json&prop=imageinfo&iiprop=url&iiurlwidth=200&titles=File:AlgerCasbah.jpg', {}, 8000); return Object.values(j.query.pages).some(p => p.imageinfo); })
  ]);
  const sources = Object.fromEntries(r);
  return { ok: Object.values(sources).every(x => x.ok), sources, google: 'non configuré (clé Google Places absente)', time: new Date().toISOString() };
}
async function itemById(id, cat) {
  const now = new Date().toISOString();
  const w = /^wd:(Q\d+)$/.exec(id || '');
  if (w) {
    try {
      const j = await getJSON('https://www.wikidata.org/w/api.php?action=wbgetentities&format=json&props=labels|claims|sitelinks&languages=fr|ar|en&ids=' + w[1], {}, 10000);
      const e = (j.entities || {})[w[1]]; if (!e || e.missing !== undefined) return [404, { error: 'lieu introuvable' }, false];
      const c = (((e.claims || {}).P625 || [])[0] || {}).mainsnak; const v = c && c.datavalue && c.datavalue.value;
      const nm = (e.labels.fr || e.labels.en || {}).value;
      if (!v || !nm) return [404, { error: 'fiche sans nom ou sans coordonnées' }, false];
      const sl = e.sitelinks && e.sitelinks.frwiki;
      const it = { id, cat: CAT[cat] ? cat : 'attraction', name: nm, nameAr: (e.labels.ar || {}).value || '', lat: v.latitude, lon: v.longitude, addr: '', phone: '', website: '', hours: '', wikidata: w[1], wikipedia: sl ? 'fr:' + sl.title : '', commons: '', photo: '', coordType: 'wikidata', osmUrl: 'https://www.wikidata.org/wiki/' + w[1], source: 'Wikidata', valid: true, missing: ['addr', 'phone', 'website', 'hours'], fetchedAt: now };
      await applyLib([it]);
      return [200, { item: it }, true];
    } catch (e) { return [502, { error: 'source indisponible' }, false]; }
  }
  const m = /^osm:([nwr])(\d+)$/.exec(id || '');
  if (!m) return [404, { error: 'identifiant inconnu' }, false];
  const typ = { n: 'node', w: 'way', r: 'relation' }[m[1]];
  const body = 'data=' + encodeURIComponent(`[out:json][timeout:15];${typ}(${m[2]});out center tags;`);
  for (const ep of ENDPOINTS) {
    try {
      const j = await getJSON(ep + '?' + body, {}, 8000);
      const el = (j.elements || [])[0]; if (!el) return [404, { error: 'lieu introuvable' }, false];
      const it = normalize(el, 'all', now);
      await applyLib([it]);
      return [200, { item: it }, true];
    } catch (e) { }
  }
  return [502, { error: 'source indisponible' }, false];
}
// Préparation Google Places API (New) : actif seulement si GOOGLE_PLACES_KEY est définie dans Vercel.
// Conditions Google : afficher l'attribution Google, ne pas mettre les résultats en cache durable (seul place_id peut être conservé).
async function gplaces(q) {
  const key = process.env.GOOGLE_PLACES_KEY;
  if (!key) return [501, { error: 'Google Places non configuré', setup: 'Ajouter la variable GOOGLE_PLACES_KEY dans Vercel (Places API New activée, clé restreinte au domaine/serveur).' }, false];
  const kind = q.cat === 'hotel' ? 'hôtels' : 'restaurants', wil = clean(q.wilaya || '');
  const r = await fetch('https://places.googleapis.com/v1/places:searchText', { method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Goog-Api-Key': key, 'X-Goog-FieldMask': 'places.id,places.displayName,places.formattedAddress,places.location,places.googleMapsUri,places.rating' }, body: JSON.stringify({ textQuery: kind + ' ' + wil + ' Algérie', languageCode: 'fr', maxResultCount: 20 }) });
  if (!r.ok) return [502, { error: 'Google Places HTTP ' + r.status }, false];
  const j = await r.json();
  const items = (j.places || []).map(p => ({ id: 'gp:' + p.id, cat: q.cat === 'hotel' ? 'hotel' : 'restaurant', name: (p.displayName || {}).text || '', addr: p.formattedAddress || '', lat: p.location && p.location.latitude, lon: p.location && p.location.longitude, mapsUrl: p.googleMapsUri || '', rating: p.rating, coordType: 'google', source: 'Google Maps', photo: '' }));
  return [200, { items, attribution: 'Données © Google Maps', notice: 'Affichage soumis aux conditions Google Maps Platform ; ne pas stocker ces données.' }, false];
}
async function counts(q) {
  const wil = /^(0[1-9]|[1-4]\d|5[0-8])$/.test(q.wil || '') ? q.wil : '';
  if (!wil) return [400, { error: 'wilaya requise' }];
  const keys = Object.keys(CAT);
  const qs = '[out:json][timeout:25];area["ISO3166-2"="DZ-' + wil + '"]->.a;' + keys.map(k => '(' + CAT[k].map(f => 'nwr' + f + '["name"](area.a);').join('') + ');out count;').join('');
  try {
    const j = await Promise.any(ENDPOINTS.map(ep => getJSON(ep + '?data=' + encodeURIComponent(qs), {}, 9000).then(r => { if (!r || !Array.isArray(r.elements) || r.elements.length < keys.length) throw new Error('reponse incomplete'); return r; })));
    const c = {}; keys.forEach((k, i) => { c[k] = parseInt(j.elements[i].tags && j.elements[i].tags.total, 10) || 0; });
    return [200, { counts: c, wil, fetchedAt: new Date().toISOString() }, true];
  } catch (e) { return [503, { error: 'indisponible', retry: true }]; }
}
async function places(q) {
  let cat = q.cat; const wil = /^(0[1-9]|[1-4]\d|5[0-8])$/.test(q.wil || '') ? q.wil : '';
  let name = clean(q.q);
  const KW = { plage: 'beach', plages: 'beach', musee: 'museum', musees: 'museum', monument: 'monument', monuments: 'monument', parc: 'park', parcs: 'park', restaurant: 'restaurant', restaurants: 'restaurant', cafe: 'cafe', cafes: 'cafe', hotel: 'hotel', hotels: 'hotel', site: 'archaeo', sites: 'archaeo' };
  const kw = KW[norm(name)]; if (!wil && kw && CAT[kw]) { cat = kw; name = ''; }
  if (cat !== 'all' && !CAT[cat]) return [400, { error: 'categorie inconnue' }];
  if (!wil && name.length < 3 && cat === 'all') return [400, { error: 'choisir une wilaya ou saisir au moins 3 lettres' }];
  if (!wil && !name) {
    try {
      const nowN = new Date().toISOString(), w = await wikidataPlaces(cat, '', '', Math.min(parseInt(q.limit, 10) || 60, 100), nowN), items = await withThumbs(dedupe(w).sort((a, b) => a.name.localeCompare(b.name, 'fr')));
      return [200, { items, count: items.length, rejected: 0, duplicates: w.length - items.length, truncated: false, fetchedAt: nowN, source: 'Wikidata', national: true, attribution: 'Wikidata (CC0)' }, true];
    } catch (e) { return [503, { error: 'service saturé, réessayez dans une minute', retry: true }]; }
  }
  const limit = Math.min(parseInt(q.limit, 10) || 60, 100);
  let lastErr; const errs = [];
  const now = new Date().toISOString(), qs = build(cat, wil, name, limit);
  const tryEp = ep => getJSON(ep + '?data=' + encodeURIComponent(qs), {}, 6000).then(j => { if (!j || !Array.isArray(j.elements)) throw new Error('reponse sans elements'); return j; }).catch(e => { errs.push(new URL(ep).hostname + ': ' + (e.message || e.name)); lastErr = e; throw e; });
  const wdP = wikidataPlaces(cat, wil, name.replace(/["\\]/g, ''), limit, now); wdP.catch(() => {});
  try {
    const j = await Promise.any(ENDPOINTS.map(tryEp));
    const all = (j.elements || []).map(e => normalize(e, cat, now));
    const ok = all.filter(x => x.valid), items = await withThumbs(dedupe(ok).sort((a, b) => a.name.localeCompare(b.name, 'fr')));
    return [200, { dbg: DBG.slice(), items, count: items.length, rejected: all.length - ok.length, duplicates: ok.length - items.length, truncated: (j.elements || []).length >= limit, fetchedAt: now, source: 'OpenStreetMap', attribution: '© contributeurs OpenStreetMap (ODbL)' }, true];
  } catch (e) { /* tous en echec */ }
  try {
    const w = await wdP, items = await withThumbs(dedupe(w).sort((a, b) => a.name.localeCompare(b.name, 'fr')));
    return [200, { items, count: items.length, rejected: 0, duplicates: w.length - items.length, truncated: false, fetchedAt: now, source: 'Wikidata', fallback: true, attribution: 'Wikidata (CC0)' }, true];
  } catch (e) { errs.push('wikidata: ' + (e.message || e.name)); lastErr = e; }
  const st = lastErr && (lastErr.status === 429 || lastErr.status === 504 || lastErr.name === 'AbortError');
  return [503, { error: st ? 'service saturé, réessayez dans une minute' : 'source OpenStreetMap indisponible', retry: true, detail: errs }];
}
const fp = u => String(u || '').replace(/^http:/, 'https:') + (String(u).includes('?') ? '&' : '?') + 'width=520';
const BAD = /wilaya|province|map|carte|locator|location|blason|flag|drapeau|logo|satellite|landsat/i;
const fileOf = u => { const m = /Special:FilePath\/([^?]+)/.exec(String(u || '')); if (!m) return ''; try { return decodeURIComponent(m[1]).replace(/_/g, ' '); } catch (e) { return ''; } };
async function thumbs(urls, w) {
  const names = [...new Set(urls.map(fileOf).filter(Boolean))], map = {};
  for (let i = 0; i < names.length; i += 40) {
    const part = names.slice(i, i + 40);
    try {
      const j = await getJSON('https://commons.wikimedia.org/w/api.php?action=query&format=json&prop=imageinfo&iiprop=url&iiurlwidth=' + w + '&titles=' + encodeURIComponent(part.map(n => 'File:' + n).join('|')), {}, 12000);
      const pages = (j.query && j.query.pages) || {}, back = {};
      for (const n of (j.query && j.query.normalized) || []) back[n.to] = n.from;
      for (const k in pages) { const pg = pages[k], ii = pg.imageinfo && pg.imageinfo[0]; if (ii && (ii.thumburl || ii.url)) { const t = (pg.title || '').replace(/^File:/, ''), orig = back[pg.title] ? back[pg.title].replace(/^File:/, '') : t; map[t] = map[orig] = ii.thumburl || ii.url; } }
    } catch (e) { /* on garde le lien de repli */ }
  }
  return u => map[fileOf(u)] || (fileOf(u) ? fp(u) : u);
}
async function wilayaPhotos() {
  const lib = await library(), out = {};
  lib.forEach(p => { if (p.wil && !out[p.wil]) out[p.wil] = { photo: p.local || p.remote, source: 'Bibliothèque RYM (photo validée)', name: p.name, author: p.author, license: p.license }; });
  return out;
}
const FREE = /^(CC0|CC BY|CC BY-SA|Public domain|PD)/i;
async function enrich(q) {
  const out = { fetchedAt: new Date().toISOString(), description: null, photo: null, wikidataUrl: '' };
  let file = '', title = '';
  if (/^Q\d+$/.test(q.wikidata || '')) {
    try {
      const j = await getJSON(`https://www.wikidata.org/wiki/Special:EntityData/${q.wikidata}.json`, {}, 12000), e = j.entities[q.wikidata];
      out.wikidataUrl = 'https://www.wikidata.org/wiki/' + q.wikidata;
      file = e.claims?.P18?.[0]?.mainsnak?.datavalue?.value || '';
      title = e.sitelinks?.frwiki?.title || '';
    } catch (e) {}
  }
  if (/^File:[^|<>]{1,200}$/.test(q.commons || '')) file = file || q.commons.slice(5); // lien explicite posé par les contributeurs OSM
  if (/^fr:/.test(q.wikipedia || '') && !title) title = q.wikipedia.slice(3).slice(0, 120);
  const jobs = [];
  if (title) jobs.push(getJSON('https://fr.wikipedia.org/api/rest_v1/page/summary/' + encodeURIComponent(title.replace(/ /g, '_')), {}, 12000).then(s => {
    if (s.extract && s.type === 'standard') out.description = { text: s.extract, source: 'Wikipédia (fr)', url: s.content_urls?.desktop?.page || '', license: 'CC BY-SA 4.0' };
  }).catch(() => {}));
  if (file) jobs.push(getJSON('https://commons.wikimedia.org/w/api.php?action=query&format=json&prop=imageinfo&iiprop=url|extmetadata&iiurlwidth=800&titles=' + encodeURIComponent('File:' + file.replace(/ /g, '_')), {}, 12000).then(j => {
    const p = Object.values(j.query?.pages || {})[0], ii = p?.imageinfo?.[0], m = ii?.extmetadata || {};
    const lic = (m.LicenseShortName?.value || '').trim(), strip = s => String(s || '').replace(/<[^>]*>/g, '').trim();
    if (ii && FREE.test(lic) && !/\b(NC|ND)\b/i.test(lic)) out.photo = { thumb: ii.thumburl, author: strip(m.Artist?.value) || 'Auteur inconnu', license: lic, licenseUrl: m.LicenseUrl?.value || '', pageUrl: ii.descriptionurl, link: 'wikidata P18 / lien Commons explicite' };
  }).catch(() => {}));
  await Promise.all(jobs);
  return [200, out, true];
}
module.exports = async (req, res) => {
  const send = (code, obj, cache) => {
    res.setHeader('Cache-Control', cache ? 'public, s-maxage=86400, stale-while-revalidate=604800' : 'no-store');
    res.status(code).json(obj);
  };
  try {
    const ip = String(req.headers['x-forwarded-for'] || '').split(',')[0] || 'x';
    if (limited(ip)) return send(429, { error: 'trop de requêtes, patientez une minute' });
    const q = req.query || {};
    if (q.op === 'item') { const [c, o, cache] = await itemById(String(q.id || ''), String(q.cat || '')); return send(c, o, cache); }
    if (q.op === 'gplaces') { const [c, o, cache] = await gplaces(q); return send(c, o, cache); }
    if (q.op === 'counts') { const [c, o, cache] = await counts(q); return send(c, o, cache); }
    if (q.op === 'places') { const [c, o, cache] = await places(q); return send(c, o, cache); }
    if (q.op === 'enrich') { const [c, o, cache] = await enrich(q); return send(c, o, cache); }
    if (q.op === 'wilayas') { const w = await wilayaPhotos(); return send(200, { wilayas: w, count: Object.keys(w).length, fetchedAt: new Date().toISOString(), attribution: 'Wikimedia Commons (licences libres) via Wikidata' }, true); }
    if (q.op === 'health') { const h = await healthCheck(); return send(h.ok ? 200 : 503, h); }
    if (q.op === 'slides') { const sl = await slidesData(); return send(200, { slides: sl, count: sl.length }, true); }
    return send(400, { error: 'op inconnue' });
  } catch (e) { return send(500, { error: 'erreur serveur' }); }
};
