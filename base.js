/* Données de l'appli : stockage sur le téléphone, import/export Excel, sauvegarde, cartes hors réseau. */
const Base = (() => {
  /* ---------- IndexedDB ---------- */
  const MAGASINS = ['reglages', 'citernes', 'controles', 'photos', 'corbeille', 'tuiles'];
  let db;
  const ouvrir = () => new Promise((ok, ko) => {
    const r = indexedDB.open('reco-citernes', 1);
    r.onupgradeneeded = () => MAGASINS.forEach(m => r.result.createObjectStore(m));
    r.onsuccess = () => { db = r.result; db.onversionchange = () => db.close(); ok(); };
    r.onerror = () => ko(r.error);
  });
  /* Une transaction : tout est écrit, ou rien. « strict » : la promesse n'est tenue qu'une fois les données sur le stockage. */
  const tx = (mags, mode, fn) => new Promise((ok, ko) => {
    const t = db.transaction(mags, mode, {durability: 'strict'}), q = fn(...[].concat(mags).map(m => t.objectStore(m)));
    t.oncomplete = () => ok(q?.result); t.onabort = t.onerror = () => ko(t.error || new Error('écriture annulée'));
  });
  const lire = (m, k) => tx(m, 'readonly', o => o.get(k));
  const ecrire = (m, k, v) => tx(m, 'readwrite', o => o.put(v, k));
  const oter = (m, k) => tx(m, 'readwrite', o => o.delete(k));
  const tous = m => tx(m, 'readonly', o => o.getAll());
  const cles = m => tx(m, 'readonly', o => o.getAllKeys());

  /* Corbeille : rien n'est effacé d'un coup */
  async function jeter(type, libelle, donnees){
    const ts = Date.now(), k = await cles('corbeille');
    await tx('corbeille', 'readwrite', o => { o.put({ts, type, libelle, donnees}, ts + Math.random()); k.sort((a, b) => a - b).slice(0, Math.max(0, k.length - 59)).forEach(x => o.delete(x)); });
  }

  /* ---------- Excel ---------- */
  const simple = s => String(s ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const COLONNES = [['numero', 'Numéro'], ['nom', 'Nom'], ['atlas', 'Atlas'], ['carroyage', 'Carroyage DFCI'], ['massif', 'Massif'], ['commune', 'Commune'], ['lieuDit', 'Lieu-dit'], ['acces', "Voie d'accès"],
    ['capacite', 'Capacité (m³)'], ['type', 'Type'], ['n', 'GPS N'], ['e', 'GPS E'], ['precDispo', 'Dispo précédente'], ['precRemarque', 'Remarque précédente']];
  async function lireXlsx(fichier){
    let z; try { z = await JSZip.loadAsync(fichier); } catch { throw new Error("ce fichier n'est pas un Excel (.xlsx)"); }
    const xml = async p => { const f = z.file(p); if (!f) return null; return new DOMParser().parseFromString(await f.async('string'), 'application/xml'); };
    const wb = await xml('xl/workbook.xml'), rel = await xml('xl/_rels/workbook.xml.rels');
    if (!wb || !rel) throw new Error("ce fichier n'est pas un Excel (.xlsx)");
    const N = (n, t) => [...n.getElementsByTagNameNS('*', t)], feuilles = N(wb, 'sheet'), f = feuilles.find(s => simple(s.getAttribute('name')) === 'citernes') || feuilles[0];
    const id = [...f.attributes].find(a => a.localName === 'id' && a.prefix)?.value, cible = N(rel, 'Relationship').find(r => r.getAttribute('Id') === id).getAttribute('Target');
    const txt = n => N(n, 't').filter(t => t.parentNode.localName !== 'rPh').map(t => t.textContent).join('');
    const ss = await xml('xl/sharedStrings.xml'), S = ss ? N(ss, 'si').map(txt) : [], d = await xml(cible.startsWith('/') ? cible.slice(1) : 'xl/' + cible);
    return N(d, 'row').map(r => { const l = []; for (const c of N(r, 'c')){
      const col = [...(c.getAttribute('r') || '').replace(/\d/g, '')].reduce((a, x) => a * 26 + x.charCodeAt(0) - 64, 0) - 1, v = N(c, 'v')[0]?.textContent, t = c.getAttribute('t');
      l[col < 0 ? l.length : col] = (t === 's' ? S[+v] : t === 'inlineStr' ? txt(c) : v ?? '').trim(); } return l; });
  }
  /* Lit le tableau : citernes valables + problèmes à montrer avant d'enregistrer quoi que ce soit */
  async function lireConstantes(fichier){
    const L = await lireXlsx(fichier), iT = L.findIndex(l => l.some(c => simple(c) === 'numero'));
    if (iT < 0) throw new Error('colonne « Numéro » introuvable');
    const pos = {}, erreurs = [], avis = [], citernes = [], vus = new Set();
    for (const [k, t] of COLONNES){ const s = simple(t).replace(/m3$/, ''); pos[k] = [...L[iT]].findIndex(c => simple(c) === s || (s.length > 6 && simple(c).startsWith(s))); }
    if (pos.n < 0 || pos.e < 0) throw new Error('colonnes « GPS N » et « GPS E » introuvables');
    for (const [i, l] of L.slice(iT + 1).entries()){
      if (!l.some(Boolean)) continue;
      const c = {}, ou = `ligne ${iT + i + 2}`; for (const [k] of COLONNES) c[k] = pos[k] < 0 ? '' : l[pos[k]] ?? '';
      c.numero = +c.numero;
      if (!Number.isInteger(c.numero) || c.numero <= 0){ erreurs.push(`${ou} : numéro absent ou illisible, ligne ignorée`); continue; }
      if (vus.has(c.numero)){ erreurs.push(`${c.numero} en double, ${ou} ignorée`); continue; }
      vus.add(c.numero);
      try { placer(c, Citernes.decimal(c.n), Citernes.decimal(c.e)); } catch { erreurs.push(`${c.numero} : GPS absent ou illisible, citerne ignorée`); continue; }
      const calc = Citernes.dfci(c.lat, c.lon); c.carroyage = c.carroyage || calc;
      if (c.carroyage.replace(/\s+/g, ' ').toUpperCase() !== calc) avis.push(`${c.numero} : ${c.carroyage} dans le tableau, ${calc} d'après le GPS`);
      const jumelle = citernes.find(x => x.lat === c.lat && x.lon === c.lon); if (jumelle) avis.push(`${c.numero} : même GPS que la ${jumelle.numero}`);
      c.capacite = +String(c.capacite).replace(',', '.').match(/[\d.]+/)?.[0] || ''; c.precDispo = c.precDispo ? !/^n/i.test(c.precDispo) : null;
      citernes.push(c);
    }
    if (!citernes.length) throw new Error('aucune citerne lisible dans ce tableau');
    return {citernes, erreurs, avis};
  }
  function placer(c, lat, lon){
    if (!(lat > 41 && lat < 52 && lon > -5.5 && lon < 10)) throw new Error('position hors de France');
    c.lat = lat; c.lon = lon; c.n = Citernes.dms(lat); c.e = Citernes.dms(lon); return c;
  }
  async function ecrireXlsx(citernes){
    const x = s => String(s ?? '').replace(/[&<>"]/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;'}[c])), nom = i => String.fromCharCode(65 + i);
    const cel = (v, i, r) => typeof v === 'number' ? `<c r="${nom(i)}${r}"><v>${v}</v></c>` : `<c r="${nom(i)}${r}" t="inlineStr"${r === 1 ? ' s="1"' : ''}><is><t xml:space="preserve">${x(v)}</t></is></c>`;
    const lignes = [COLONNES.map(c => c[1]), ...citernes.map(c => COLONNES.map(([k]) => k === 'precDispo' ? (c[k] == null ? '' : c[k] ? 'OUI' : 'NON') : k === 'atlas' && +c[k] ? +c[k] : c[k] ?? ''))];
    const z = new JSZip(), T = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n', M = 'http://schemas.openxmlformats.org/spreadsheetml/2006/main', O = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships', K = 'http://schemas.openxmlformats.org/package/2006/';
    z.file('[Content_Types].xml', `${T}<Types xmlns="${K}content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/></Types>`);
    z.file('_rels/.rels', `${T}<Relationships xmlns="${K}relationships"><Relationship Id="r1" Type="${O}/officeDocument" Target="xl/workbook.xml"/></Relationships>`);
    z.file('xl/workbook.xml', `${T}<workbook xmlns="${M}" xmlns:r="${O}"><sheets><sheet name="Citernes" sheetId="1" r:id="r1"/></sheets></workbook>`);
    z.file('xl/_rels/workbook.xml.rels', `${T}<Relationships xmlns="${K}relationships"><Relationship Id="r1" Type="${O}/worksheet" Target="worksheets/sheet1.xml"/><Relationship Id="r2" Type="${O}/styles" Target="styles.xml"/></Relationships>`);
    z.file('xl/styles.xml', `${T}<styleSheet xmlns="${M}"><fonts count="2"><font><sz val="10"/><name val="Arial"/></font><font><b/><sz val="10"/><name val="Arial"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs><cellXfs count="2"><xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/><xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs></styleSheet>`);
    z.file('xl/worksheets/sheet1.xml', `${T}<worksheet xmlns="${M}"><sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews><cols>${COLONNES.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${i === 13 ? 50 : i > 3 && i < 10 ? 22 : 14}" customWidth="1"/>`).join('')}</cols><sheetData>${lignes.map((l, r) => `<row r="${r + 1}">${l.map((v, i) => cel(v, i, r + 1)).join('')}</row>`).join('')}</sheetData></worksheet>`);
    return z.generateAsync({type: 'blob', compression: 'DEFLATE', mimeType: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'});
  }

  /* ---------- Sauvegarde et restauration ---------- */
  const cheminPhoto = k => 'photos/' + k.replace('|', '/') + '.jpg';
  async function sauvegarder(){
    const z = new JSZip(), [citernes, controles, annee, modele, kp] = await Promise.all([tous('citernes'), tous('controles'), lire('reglages', 'annee'), lire('reglages', 'modele'), cles('photos')]);
    for (const k of kp) z.file(cheminPhoto(k), await lire('photos', k), {compression: 'STORE'});
    if (modele) z.file('modele.pptx', modele, {compression: 'STORE'});
    z.file('donnees.json', JSON.stringify({appli: 'reco-citernes', format: 1, date: new Date().toISOString(), annee, citernes, controles, photos: kp}));
    return z.generateAsync({type: 'blob', compression: 'DEFLATE'});
  }
  /* Vérifie entièrement le fichier avant de toucher aux données */
  async function lireSauvegarde(fichier){
    let z, d; try { z = await JSZip.loadAsync(fichier, {checkCRC32: true}); d = JSON.parse(await z.file('donnees.json').async('string')); } catch { throw new Error("ce fichier n'est pas une sauvegarde lisible, ou il est abîmé"); }
    if (d.appli !== 'reco-citernes' || d.format !== 1 || !Array.isArray(d.citernes) || !Array.isArray(d.controles)) throw new Error("ce fichier n'est pas une sauvegarde de cette appli");
    const photos = [];
    for (const k of d.photos){ const f = z.file(cheminPhoto(k)); if (!f) throw new Error('sauvegarde incomplète : photo ' + k.replace('|', ' / ')); photos.push([k, new Blob([await f.async('arraybuffer')], {type: 'image/jpeg'})]); }
    const m = z.file('modele.pptx');
    return {...d, photos, modele: m ? new Blob([await m.async('arraybuffer')]) : null};
  }
  async function restaurer(s, garder = true){
    const avant = garder ? await sauvegarder() : null;   // l'état actuel reste récupérable
    await tx(['reglages', 'citernes', 'controles', 'photos'], 'readwrite', (r, c, k, p) => {
      c.clear(); k.clear(); p.clear();
      s.citernes.forEach(x => c.put(x, x.numero)); s.controles.forEach(x => k.put(x, x.annee + '|' + x.numero)); s.photos.forEach(([n, b]) => p.put(b, n));
      if (s.annee) r.put(s.annee, 'annee'); if (s.modele) r.put(s.modele, 'modele');
      if (avant) r.put({date: Date.now(), blob: avant}, 'avantRestauration'); else r.delete('avantRestauration');
    });
  }

  /* ---------- Cartes hors réseau ---------- */
  const limite = (p, ms) => { let t; return Promise.race([p, new Promise((_, ko) => t = setTimeout(() => ko(new Error('délai dépassé')), ms))]).finally(() => clearTimeout(t)); };
  const direct = Citernes.source.tuile, reseau = {...Citernes.source, tuile: (z, x, y) => limite(direct(z, x, y), 8000)};   // jamais d'attente sans fin
  async function tuile(z, x, y){
    const k = `${z}/${x}/${y}`, b = await lire('tuiles', k); if (b) return b;
    const n = await reseau.tuile(z, x, y); ecrire('tuiles', k, n).catch(() => {}); return n;
  }
  let pistes = null;   // {emprise, liste}
  const dedans = (e, o, s, x, n) => e && o >= e[0] && s >= e[1] && x <= e[2] && n <= e[3];
  async function pistesDans(o, s, e, n){
    pistes ??= await lire('reglages', 'pistes') || {emprise: null, liste: []};
    if (!dedans(pistes.emprise, o, s, e, n)) return reseau.pistes(o, s, e, n);
    return pistes.liste.filter(p => p.lignes.some(l => { let a = 999, b = 999, c = -999, d = -999; for (const [x, y] of l){ a = Math.min(a, x); c = Math.max(c, x); b = Math.min(b, y); d = Math.max(d, y); } return a <= e && c >= o && b <= n && d >= s; }));
  }
  async function tuileOuParent(z, x, y){ // morceau manquant : on agrandit celui du dessus, pour que la carte de la fiche existe toujours
    let err; for (let k = 0; ; k++) try {
      const b = await tuile(z - k, x >> k, y >> k); if (!k) return b;
      const i = await createImageBitmap(b), c = document.createElement('canvas'), n = 256 >> k; c.width = c.height = 256;
      c.getContext('2d').drawImage(i, (x & (1 << k) - 1) * n, (y & (1 << k) - 1) * n, n, n, 0, 0, 256, 256);
      return await new Promise(ok => c.toBlob(ok));
    } catch (e){ err ??= e; if (k > 3) throw err; }
  }
  Object.assign(Citernes.source, {tuile: tuileOuParent, pistes: pistesDans});
  const tx_ = (lon, z) => Math.floor((lon + 180) / 360 * 2 ** z), ty = (lat, z) => Math.floor((1 - Math.asinh(Math.tan(lat * Math.PI / 180)) / Math.PI) / 2 * 2 ** z);
  function secteur(citernes, marge = .015){ const la = citernes.map(c => c.lat), lo = citernes.map(c => c.lon); return [Math.min(...lo) - marge, Math.min(...la) - marge, Math.max(...lo) + marge, Math.max(...la) + marge]; }
  function tuilesUtiles(citernes){
    const [o, s, e, n] = secteur(citernes), l = new Set(), bloc = (z, x0, x1, y0, y1) => { for (let x = x0; x <= x1; x++) for (let y = y0; y <= y1; y++) l.add(`${z}/${x}/${y}`); };
    if ((e - o) * (n - s) < .25) for (let z = 10; z <= 15; z++) bloc(z, tx_(o, z), tx_(e, z), ty(n, z), ty(s, z));   // garde-fou si un GPS est faux
    for (const c of citernes) for (const z of [14, 15, 16]) bloc(z, tx_(c.lon, z) - 1, tx_(c.lon, z) + 1, ty(c.lat, z) - 1, ty(c.lat, z) + 1);
    return l;
  }
  async function etatCartes(citernes){
    if (!citernes.length) return {total: 0, manque: [], pistes: true};
    const u = tuilesUtiles(citernes), k = new Set(await cles('tuiles')), p = await lire('reglages', 'pistes');
    return {total: u.size, manque: [...u].filter(x => !k.has(x)), pistes: dedans(p?.emprise, ...secteur(citernes, .012))};
  }
  async function preparerCartes(citernes, progres){
    const e = await etatCartes(citernes); let fait = e.total - e.manque.length, rate = 0;
    if (!e.pistes){ const b = secteur(citernes, .03), liste = await reseau.pistes(...b); pistes = {emprise: b, liste}; await ecrire('reglages', 'pistes', pistes); }
    let file = [...e.manque]; progres(fait, e.total);
    for (let passe = 0; passe < 3 && file.length; passe++){   // un morceau qui ne répond pas est abandonné, puis redemandé à la passe suivante
      const aRefaire = []; let suite = 0;
      await Promise.all([1, 2, 3, 4].map(async () => { while (file.length && suite < 8){
        const k = file.shift(), [z, x, y] = k.split('/').map(Number);
        try { const b = await reseau.tuile(z, x, y); await ecrire('tuiles', k, b); suite = 0; progres(++fait, e.total); } catch { suite++; aRefaire.push(k); }
      } }));
      file = [...file, ...aRefaire]; if (suite >= 8) break;
    }
    rate = file.length;
    if (rate > 5) throw new Error('réseau interrompu : relancez, le téléchargement reprendra où il en était');
    return rate;
  }

  return {ouvrir, tx, lire, ecrire, oter, tous, cles, jeter, lireConstantes, ecrireXlsx, placer, sauvegarder, lireSauvegarde, restaurer, tuile, pistesDans, etatCartes, preparerCartes};
})();
