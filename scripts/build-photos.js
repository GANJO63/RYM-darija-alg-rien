// Build Vercel : copie le site dans public/ puis télécharge les photos validées (data/photos.json)
// depuis Wikimedia Commons, les convertit en WebP local (public/photos/) et écrit public/photos/index.json
// (auteur, licence, URL source). Ne fait JAMAIS échouer le build : en cas de problème, l'API retombe sur Commons.
const fs = require('fs'), path = require('path');
const root = path.join(__dirname, '..'), pub = path.join(root, 'public');
const UA = 'RYM-Algerie/1.0 (https://rym-darija-alg-rien.vercel.app; contact via GitHub GANJO63)';
const SKIP = new Set(['vercel.json', 'package.json', 'package-lock.json', 'README.md', '.gitignore', 'public', 'api', 'data', 'scripts', 'darija', 'node_modules', '.git', 'photos']);
fs.mkdirSync(pub, { recursive: true });
for (const f of fs.readdirSync(root)) {
  if (SKIP.has(f) || f.startsWith('.')) continue;
  const s = path.join(root, f); if (fs.statSync(s).isFile()) fs.copyFileSync(s, path.join(pub, f));
}
fs.cpSync(path.join(root, 'darija'), path.join(pub, 'darija'), { recursive: true });
const out = path.join(pub, 'photos'); fs.mkdirSync(out, { recursive: true });
const sleep = ms => new Promise(r => setTimeout(r, ms));
const strip = h => String(h || '').replace(/<[^>]*>/g, '').trim();
async function get(url, bin) {
  for (let k = 0; k < 4; k++) {
    const r = await fetch(url, { headers: { 'User-Agent': UA } });
    if (r.ok) return bin ? Buffer.from(await r.arrayBuffer()) : r.json();
    if (r.status === 429 || r.status >= 500) { await sleep(2000 * (k + 1)); continue; }
    throw new Error('HTTP ' + r.status);
  }
  throw new Error('trop de tentatives');
}
(async () => {
  let sharp; try { sharp = require('sharp'); } catch (e) { console.log('[photos] sharp absent, bibliothèque non convertie'); return; }
  const lib = JSON.parse(fs.readFileSync(path.join(root, 'data', 'photos.json'), 'utf8')), index = [];
  for (const p of lib) {
    try {
      const j = await get('https://commons.wikimedia.org/w/api.php?action=query&format=json&prop=imageinfo&iiprop=url|extmetadata&iiurlwidth=1200&titles=' + encodeURIComponent('File:' + p.file));
      const ii = Object.values(j.query.pages)[0].imageinfo[0], m = ii.extmetadata || {};
      const buf = await get(ii.thumburl, true);
      await sharp(buf).rotate().resize({ width: 1200, withoutEnlargement: true }).webp({ quality: 78 }).toFile(path.join(out, p.id + '.webp'));
      index.push({ ...p, local: '/photos/' + p.id + '.webp', author: strip(m.Artist && m.Artist.value).slice(0, 120), license: strip(m.LicenseShortName && m.LicenseShortName.value), licenseUrl: (m.LicenseUrl && m.LicenseUrl.value) || '', source: ii.descriptionurl, verified: new Date().toISOString().slice(0, 10) });
      console.log('[photos] ok', p.id);
    } catch (e) { console.log('[photos] échec', p.id, e.message); }
    await sleep(400);
  }
  fs.writeFileSync(path.join(out, 'index.json'), JSON.stringify(index));
  fs.mkdirSync(path.join(root, 'data'), { recursive: true });
  fs.writeFileSync(path.join(root, 'data', 'photos.built.json'), JSON.stringify(index));
  console.log('[photos]', index.length + '/' + lib.length, 'photos WebP');
})().catch(e => console.log('[photos] erreur', e.message));
