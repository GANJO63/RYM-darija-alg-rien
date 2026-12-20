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
    photo: /^File:/.test(t.wikimedia_commons || '') ? fp('https://commons.wikimedia.org/wiki/Special:FilePath/' + encodeURIComponent(t.wikimedia_commons.slice(5))) : '', osmUrl: `https://www.openstreetmap.org/${el.type}/${el.id}`, source: 'OpenStreetMap', fetchedAt: now
  };
  // validation avant publication : nom + coordonnées obligatoires
  const miss = []; if (!name) miss.push('name'); if (typeof lat !== 'number' || typeof lon !== 'number') miss.push('coords');
  it.valid = miss.length === 0; it.missing = ['addr', 'phone', 'website', 'hours'].filter(k => !it[k]);
  return it;
}
function dedupe(list) {
  const out = [];
  for (const a of list) {
    const d = out.find(b => norm(b.name) === norm(a.name) && dist(a, b) < 150);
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
      out.push({ id: 'wd:' + id, cat: c, name: nm, nameAr: b.ar ? b.ar.value : '', lat: +m[2], lon: +m[1], addr: '', phone: '', website: '', hours: '', wikidata: id, wikipedia: '', commons: '', photo: b.img ? fp(b.img.value) : '', osmUrl: 'https://www.wikidata.org/wiki/' + id, source: 'Wikidata', fetchedAt: now, valid: true, missing: ['addr', 'phone', 'website', 'hours'] });
    }
  }));
  return out;
}
const DBG = [];
async function wikiImages(items) {
  const by = {};
  items.filter(i => !i.photo && /^[a-z]{2,3}:/.test(i.wikipedia || '')).forEach(i => { const l = i.wikipedia.split(':')[0]; (by[l] = by[l] || []).push(i); });
  await Promise.all(Object.keys(by).map(async l => {
    const list = by[l].slice(0, 40);
    try {
      const j = await getJSON('https://' + l + '.wikipedia.org/w/api.php?action=query&format=json&prop=pageimages&piprop=thumbnail&pithumbsize=480&redirects=1&titles=' + encodeURIComponent(list.map(i => i.wikipedia.slice(l.length + 1)).join('|')), {}, 8000);
      const q = j.query || {}, map = {};
      (q.pages ? Object.values(q.pages) : []).forEach(pg => { if (pg.thumbnail && !BAD.test(pg.thumbnail.source)) map[pg.title] = pg.thumbnail.source; });
      const alias = {};
      [...(q.normalized || []), ...(q.redirects || [])].forEach(x => { alias[x.from] = x.to; });
      list.forEach(i => { let t = i.wikipedia.slice(l.length + 1); for (let k = 0; k < 3 && alias[t]; k++) t = alias[t]; if (map[t]) i.photo = map[t]; });
    } catch (e) { DBG.push('wp:' + String(e.message).slice(0, 80)); }
  }));
}
const GEN = new Set('fort fontaine citadelle mosquee mosque palais musee monument monuments tombeau mausolee place porte bordj chateau ruines ruine plage plages parc site statue memorial cafe restaurant hotel hammam marabout zaouia zawiya jardin pont barrage grotte cimetiere eglise cathedrale gare phare theatre stade ancien ancienne vieux vieille grand grande petit petite sidi saint sainte village centre cite'.split(' '));
async function nameImages(items) {
  const todo = items.filter(i => !i.photo && i.name).map(i => {
    const toks = norm2(i.name).split(' ').filter(t => t.length >= 4 && !GEN.has(t));
    return { i, toks };
  }).filter(x => x.toks.length).slice(0, 30);
  await Promise.all(todo.map(async ({ i, toks }) => {
    try {
      const j = await getJSON('https://commons.wikimedia.org/w/api.php?action=query&format=json&generator=search&gsrnamespace=6&gsrlimit=4&gsrsearch=' + encodeURIComponent(i.name.replace(/["()]/g, ' ') + ' filetype:bitmap') + '&prop=imageinfo&iiprop=url&iiurlwidth=480', {}, 7000);
      const pg = Object.values((j.query && j.query.pages) || {}).filter(x => /\.jpe?g$/i.test(x.title || '') && !BAD.test(x.title) && x.imageinfo && x.imageinfo[0] && x.imageinfo[0].thumburl && toks.every(t => norm2(x.title).includes(t))).sort((a, b) => (a.index || 0) - (b.index || 0))[0];
      if (pg) i.photo = pg.imageinfo[0].thumburl;
    } catch (e) { DBG.push('nm:' + String(e.message).slice(0, 60)); }
  }));
}
const norm2 = s => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/[^a-z0-9]+/g, ' ').trim();
async function wdImages(items) {
  const ids = [...new Set(items.filter(i => !i.photo && /^Q\d+$/.test(i.wikidata || '')).map(i => i.wikidata))].slice(0, 120);
  if (!ids.length) return;
  try {
    const q = 'SELECT ?i ?img WHERE { VALUES ?i { ' + ids.map(x => 'wd:' + x).join(' ') + ' } ?i wdt:P18 ?img }';
    const j = await getJSON('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q), { headers: { Accept: 'application/sparql-results+json' } }, 9000);
    const m = {};
    for (const b of j.results.bindings) { const k = b.i.value.split('/').pop(); if (!m[k]) m[k] = b.img.value; }
    items.forEach(i => { if (!i.photo && m[i.wikidata]) i.photo = fp(m[i.wikidata]); });
  } catch (e) { DBG.push('wd:' + String(e.message).slice(0, 80)); }
}
const CUR = {
 'AlgerCasbah.jpg':['casbah','casbahdalger','lacasbahdalger','lacasbah'],
 "Alger-Notre-Dame-D'Afrique_Basilique.jpg":['notredamedafrique','basiliquenotredamedafrique'],
 'Timgad,_Algeria_-_panoramio_(30).jpg':['timgad','thamugadi'],
 'Hippo_Regius,_Africa_Proconsularis,_Algeria_-_52575435338.jpg':['hippone','hipporegius','sitearcheologiquedhippone'],
 'Royal_Mausoleum_of_Mauretania_2014.jpg':['tombeaudelachretienne','mausoleeroyaldemauretanie','kbourroumia'],
 'Roman_Ruins_of_Djemila_in_Sétif,_Algeria.jpg':['djemila','djemilaruines','cuicul'],
 'Praetorium_(Lambaesis)_01.jpg':['lambese','lambaesis'],
 '28-2_Kalâa_de_Beni_Hammad_(3).jpg':['kalaadesbenihammad','kalaabenihammad'],
 'Tipaza_archeologique_site.jpg':['tipasa','tipaza','sitearcheologiquedetipaza'],
 'Cathédrale_du_Sacré-Coeur,_Alger.jpg':['cathedraledusacrecoeur','sacrecoeurdalger'],
 'Murailles_de_la_Médina_de_Mansourah_datant_du_14ème_siècle.jpg':['mansourah','mansouraah'],
 'Ketchaoua_Mosque_-_Architectural_and_Cultural_Heritage_of_the_Casbah_of_Algiers_1.jpg':['mosqueeketchaoua','ketchaoua','djamaaketchaoua'],
 'The_Test_Garden_Hamma.jpg':['jardindessai','jardindessaidhamma','jardindessaidu hamma','jardindessaiduhamma'],
 'Palais_des_Rais_(Es\'hine)_-_Alger.JPG':['palaisdesrais','bastion23'],
 'La_Grande_Poste_d\'Alger.jpg':['grandeposte','grandeposted alger','grandepostedalger'],
 'Basilique_saint_augustin_annaba_4.jpg':['basiliquesaintaugustin','basiliquesaintaugustindannaba'],
 'Cap_Carbon_(Béjaïa).jpg':['capcarbon'],
 'Djamaâ_El-Djazaïr_-_20240405_200416206.jpg':['djamaaeldjazair','grandemosqueedalger','mosqueedalger'],
 'Théâtre_oran.jpg':['theatreregionaldoran','theatredoran'],
 'Balustrade._Interieur_du_palais_Hassan_Pacha_-_Alger_-_Algérie.JPG':['darhassanpacha','palaishassanpacha'],
 'Fonds_André_Raymond_(1925-2011)_-_Algérie_-_Alger_-_Vue_sur_une_cour_intérieure_dans_le_palais_Dar_Mustafa_Pacha_(MédiHAL_4447210).jpg':['palaismustaphapacha','darmustaphapacha'],
 'Mosquée_de_Sidi_Abderrahmane,_Alger_c.1858.jpg':['mausoleesidiabderrahmane','mosqueesidiabderrahmane','sidiabderrahmane'],
 'Patio_de_Dar_Aziza.jpg':['daraziza','palaisdaraziza'],
 'Théâtre_National_Algérien.jpg':['theatrenationalalgerien','tna'],
 'Grande_Mosquée_de_Tlemcen.jpg':['grandemosqueedetlemcen'],
 'Entrée_du_tombeau_de_Sidi_Boumediene,_El_Eubbad,_Tlemcen.jpg':['sidiboumediene','sidiboumedienne','mosqueesidiboumediene','mosqueesidiboumedienne'],
 'Palais_machouar.jpg':['palaisdumechouar','mechouar','palaiselmechouar'],
 '31-4_Chapelle_de_Santa-Cruz_(7).jpg':['santacruz','sanctuairedesantacruz','chapelledesantacruz'],
 'Cathédrale_du_Sacré-Cœur_d\'Oran_01.jpg':['cathedraledusacrecoeurdoran'],
 '1_Pont_de_Sidi_M\'Cid.JPG':['pontdesidimcid','pontsidimcid'],
 'Monument_aux_morts_-_Constantine_معلم_تذكاري_-_قسنطينة.jpg':['monumentauxmortsdeconstantine'],
 'Place_des_martyrs_Alger_Algérie.jpg':['placedesmartyrs','placedesmartyrsalger'],
 'Tikjda_015.jpg':['parcnationaldudjurdjura','djurdjura']
};
const CURMAP = {}; Object.keys(CUR).forEach(f => CUR[f].forEach(k => { CURMAP[k.replace(/ /g, '')] = f; }));
function curate(items) { items.forEach(i => { const f = CURMAP[norm(i.name)]; if (f) i.photo = fp('https://commons.wikimedia.org/wiki/Special:FilePath/' + encodeURIComponent(f.replace(/ /g, '_'))); }); }
async function geoNear(items) {
  const list = items.filter(i => !i.photo && i.lat && i.lon && i.name).slice(0, 45);
  await Promise.all(list.map(async i => {
    try {
      const j = await getJSON('https://commons.wikimedia.org/w/api.php?action=query&format=json&list=geosearch&gsnamespace=6&gsradius=50&gslimit=6&gscoord=' + i.lat + '%7C' + i.lon, {}, 5000);
      const r = ((j.query || {}).geosearch || []).find(x => /\.jpe?g$/i.test(x.title) && !BAD.test(x.title));
      if (r) i.photo = fp('https://commons.wikimedia.org/wiki/Special:FilePath/' + encodeURIComponent(r.title.replace(/^File:/, '').replace(/ /g, '_')));
    } catch (e) { }
  }));
}
async function withThumbs(items) { const r = await withThumbs0(items); r.sort((a, b) => (b.photo ? 1 : 0) - (a.photo ? 1 : 0)); return r; }
async function withThumbs0(items) { curate(items); await wdImages(items); const pre = items.filter(i => i.photo).length; await wikiImages(items); await geoNear(items); const cnt = {}; items.forEach(i => { if (i.photo) cnt[i.photo] = (cnt[i.photo] || 0) + 1; }); items.forEach(i => { if (i.photo && (cnt[i.photo] > 1 || /wilaya|province|map|carte|locator|location|blason|flag|drapeau|logo|satellite|landsat/i.test(fileOf(i.photo)))) delete i.photo; }); const ph = items.filter(i => i.photo); if (ph.length) { const rs = await thumbs(ph.map(i => i.photo), 480); ph.forEach(i => { i.photo = rs(i.photo); }); } return items; }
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
  const q = 'SELECT ?code ?img ?ci WHERE { ?w wdt:P300 ?code. FILTER(STRSTARTS(?code,"DZ-")) OPTIONAL{?w wdt:P18 ?img} OPTIONAL{?w wdt:P36 ?cap. ?cap wdt:P18 ?ci} }';
  const j = await getJSON('https://query.wikidata.org/sparql?format=json&query=' + encodeURIComponent(q), { headers: { Accept: 'application/sparql-results+json' } }, 20000), out = {};
  for (const b of j.results.bindings) {
    const c = b.code.value.slice(3), u = (b.img && b.img.value) || (b.ci && b.ci.value);
    if (/^(0[1-9]|[1-4]\d|5[0-8])$/.test(c) && u && !out[c]) out[c] = { photo: u, source: 'Wikimedia Commons via Wikidata' };
  }
  const rs = await thumbs(Object.values(out).map(o => o.photo), 480);
  for (const c in out) out[c].photo = rs(out[c].photo);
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
    if (q.op === 'places') { const [c, o, cache] = await places(q); return send(c, o, cache); }
    if (q.op === 'enrich') { const [c, o, cache] = await enrich(q); return send(c, o, cache); }
    if (q.op === 'wilayas') { const w = await wilayaPhotos(); return send(200, { wilayas: w, count: Object.keys(w).length, fetchedAt: new Date().toISOString(), attribution: 'Wikimedia Commons (licences libres) via Wikidata' }, true); }
    if (q.op === 'health') return send(200, { ok: true, sources: { overpass: 'aucune clé requise', wikidata: 'aucune clé requise', wikipedia: 'aucune clé requise', commons: 'aucune clé requise', google: 'non utilisé (payant)' }, time: new Date().toISOString() });
    return send(400, { error: 'op inconnue' });
  } catch (e) { return send(500, { error: 'erreur serveur' }); }
};
