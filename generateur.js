/* Générateur du rapport citernes : remplit une copie de la référence .pptx (XML/zip), sans la recréer.
   Aucune donnée de citerne ici : la référence et la base sont importées localement. Dépend de JSZip. */
const Citernes = (() => {
  const A = 'http://schemas.openxmlformats.org/drawingml/2006/main';
  const P = 'http://schemas.openxmlformats.org/presentationml/2006/main';
  const R = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships';
  const REL = 'http://schemas.openxmlformats.org/package/2006/relationships';
  const CM = 360000;
  const tous = (n, ns, nom) => [...n.getElementsByTagNameNS(ns, nom)];
  const enfants = (n, nom) => [...n.children].filter(c => c.localName === nom);
  const texte = n => tous(n, A, 'p').map(p => tous(p, A, 't').map(t => t.textContent).join('')).join('\n').trim();
  const exige = (v, quoi) => { if (!v) throw new Error('Référence inattendue : ' + quoi + ' introuvable'); return v; };

  /* ---------- GPS et carroyage DFCI ---------- */
  function decimal(s){ // 43°12'34.5" ou 43.2096 -> degrés
    const v = String(s).replace(/,/g, '.').match(/\d+(?:\.\d+)?/g);
    if (v?.length === 1 && /\./.test(v[0])) return +v[0];
    if (!v || v.length !== 3 || v[1] >= 60 || v[2] >= 60) throw new Error('GPS illisible : ' + s);
    return +v[0] + v[1] / 60 + v[2] / 3600;
  }
  function dms(v){ // degrés -> 43°12'34.5"
    const t = Math.round(v * 36000), d = Math.floor(t / 36000), m = Math.floor(t % 36000 / 600), s = (t % 600) / 10;
    return `${d}°${String(m).padStart(2, '0')}'${s.toFixed(1).padStart(4, '0')}"`;
  }
  function lambert2e(lat, lon){ // WGS84 -> NTF -> Lambert II étendu
    const rad = Math.PI / 180, {sin, cos, sqrt, log, tan, exp, hypot, atan2} = Math;
    let f = lat * rad, l = lon * rad, a = 6378137, k = 1 / 298.257223563, e2 = 2 * k - k * k;
    let N = a / sqrt(1 - e2 * sin(f) ** 2);
    const X = N * cos(f) * cos(l) + 168, Y = N * cos(f) * sin(l) + 60, Z = N * (1 - e2) * sin(f) - 320;
    a = 6378249.2; e2 = 1 - (6356515 / a) ** 2;
    const e = sqrt(e2), p = hypot(X, Y); l = atan2(Y, X); f = atan2(Z, p * (1 - e2));
    for (let i = 0; i < 9; i++){ N = a / sqrt(1 - e2 * sin(f) ** 2); f = atan2(Z, p * (1 - e2 * N / (p / cos(f)))); }
    const n = .7289686274, L = log(tan(Math.PI / 4 + f / 2) * ((1 - e * sin(f)) / (1 + e * sin(f))) ** (e / 2));
    const r = 11745793.39 * exp(-n * L), g = n * (l - (2 + 20 / 60 + 14.025 / 3600) * rad);
    return [600000 + r * sin(g), 8199695.768 - r * cos(g)];
  }
  function dfci(lat, lon, rayon = 500){
    const T = 'ABCDEFGHKLMN', [x, y] = lambert2e(lat, lon), q = Math.floor;
    const dx = x % 1e5, dy = y % 1e5, u = x % 2000 - 1000, v = y % 2000 - 1000;
    const zone = Math.hypot(u, v) < rayon ? 5 : v >= 0 ? (u < 0 ? 1 : 2) : (u >= 0 ? 3 : 4);
    return `${T[q(x / 1e5)]}${T[q(y / 1e5) - 15]}${q(dx / 2e4) * 2}${q(dy / 2e4) * 2} ${T[q(dx % 2e4 / 2000)]}${q(dy % 2e4 / 2000)}.${zone}`;
  }

  /* ---------- Images ---------- */
  const jpeg = (c, q) => new Promise((ok, ko) => c.toBlob(b => b ? ok(b) : ko(new Error('image non convertie')), 'image/jpeg', q));
  function toile(w, h){ const c = document.createElement('canvas'); c.width = Math.round(w); c.height = Math.round(h); const x = c.getContext('2d'); x.fillStyle = '#fff'; x.fillRect(0, 0, c.width, c.height); return [c, x]; }
  async function photo(blob, ratio){ // recadrée aux proportions du cadre, 1000 px, JPEG 70 %
    const b = await createImageBitmap(blob, {imageOrientation: 'from-image'});
    const w = Math.min(b.width, b.height * ratio), h = w / ratio, W = Math.min(1000, w), [c, x] = toile(W, W / ratio);
    if (blob.type === 'image/jpeg' && b.width <= 1000 && Math.abs(b.width / b.height / ratio - 1) < .01){ b.close(); return blob; }   // déjà prête
    x.drawImage(b, (b.width - w) / 2, (b.height - h) / 2, w, h, 0, 0, c.width, c.height); b.close();
    return jpeg(c, .70);
  }
  /* Origine des cartes : le réseau par défaut ; l'appli la remplace par sa réserve hors réseau */
  const source = {
    async tuile(z, x, y){
      const r = await fetch(`https://data.geopf.fr/wmts?SERVICE=WMTS&REQUEST=GetTile&VERSION=1.0.0&LAYER=GEOGRAPHICALGRIDSYSTEMS.PLANIGNV2&STYLE=normal&TILEMATRIXSET=PM&TILEMATRIX=${z}&TILEROW=${y}&TILECOL=${x}&FORMAT=image/png`);
      if (!r.ok) throw new Error('carte IGN indisponible (' + r.status + ')');
      return r.blob();
    },
    pistes: (...b) => pistes(...b)
  };
  /* Pistes DFCI (BD TOPO de l'IGN) : tracé et numéro, dans une emprise en degrés */
  async function pistes(o, s, e, n){
    const q = new URLSearchParams({SERVICE: 'WFS', VERSION: '2.0.0', REQUEST: 'GetFeature', TYPENAMES: 'BDTOPO_V3:troncon_de_route', OUTPUTFORMAT: 'application/json', SRSNAME: 'EPSG:4326', COUNT: 5000,
      PROPERTYNAME: 'geometrie,cpx_numero,categorie_dfci', CQL_FILTER: `piste_dfci=true AND BBOX(geometrie,${o},${s},${e},${n},'EPSG:4326')`});
    const r = await fetch('https://data.geopf.fr/wfs/ows?' + q);
    if (!r.ok) throw new Error('pistes DFCI indisponibles (' + r.status + ')');
    return (await r.json()).features.map(f => ({num: f.properties.cpx_numero || '', cat: f.properties.categorie_dfci || '',
      lignes: f.geometry.type === 'MultiLineString' ? f.geometry.coordinates : [f.geometry.coordinates]}));
  }
  function tracerPistes(x, liste, w, h, enPx, centre = [w / 2, h / 2]){
    const L = liste.map(p => ({...p, hc: /^Hors/.test(p.cat), px: p.lignes.map(l => l.map(enPx))})), trace = (p, larg, coul, tirets = []) => {
      x.lineWidth = larg; x.strokeStyle = coul; x.setLineDash(tirets); for (const l of p.px){ x.beginPath(); l.forEach((c, i) => x[i ? 'lineTo' : 'moveTo'](...c)); x.stroke(); } };
    x.save(); x.lineJoin = 'round'; x.lineCap = 'butt';
    for (const p of L) if (p.hc) trace(p, 3, '#111', [9, 5]);
    x.lineCap = 'round';
    for (const p of L) if (!p.hc) trace(p, 6, '#e8000b');
    for (const p of L) if (/^1/.test(p.cat)) trace(p, 1.8, '#fff');
    x.setLineDash([]); x.font = 'bold 14px Arial'; x.textAlign = 'center'; x.textBaseline = 'middle';
    const poses = [centre];
    for (const num of new Set(L.map(p => p.num).filter(Boolean))){    // un numéro par piste, le plus loin possible des autres
      let best = null;
      for (const p of L) if (p.num === num) for (const l of p.px) for (let i = 1; i < l.length; i++){
        const [a, b] = [l[i - 1], l[i]], m = [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];
        if (m[0] < 34 || m[1] < 24 || m[0] > w - 34 || m[1] > h - 24) continue;
        const d = Math.min(...poses.map(q => Math.hypot(q[0] - m[0], q[1] - m[1]))), v = Math.min(d, 90) + Math.min(Math.hypot(b[0] - a[0], b[1] - a[1]), 40) / 2;
        if (d > 45 && (!best || v > best.v)) best = {v, m, t: Math.atan2(b[1] - a[1], b[0] - a[0]), hc: p.hc};
      }
      if (!best) continue;
      poses.push(best.m); let t = best.t; if (t > Math.PI / 2) t -= Math.PI; if (t < -Math.PI / 2) t += Math.PI;
      x.save(); x.translate(...best.m); x.rotate(t); x.lineWidth = 4; x.strokeStyle = '#fff'; x.fillStyle = best.hc ? '#111' : '#d00000';
      x.strokeText(num, 0, -12); x.fillText(num, 0, -12); x.restore();
    }
    x.restore();
    return poses.length > 1;
  }
  /* Carte IGN + pistes. cadrage {lat, lon, zoom, largeur} : la vue choisie dans l'appli ; sinon centrée sur la citerne.
     Rend l'image et la position de la citerne dans l'image (0 à 1) : la flèche est la forme d'origine de la fiche. */
  async function carte(lat, lon, ratio, acces, cadrage){
    const c0 = cadrage || {lat, lon, zoom: 15, largeur: 420}, zoom = c0.zoom, w = c0.largeur, h = Math.round(w / ratio), k = 840 / w, n = 2 ** zoom * 256, [c, x] = toile(w * k, h * k);
    x.scale(k, k);
    const X = v => (v + 180) / 360 * n, Y = v => (1 - Math.asinh(Math.tan(v * Math.PI / 180)) / Math.PI) / 2 * n;
    const x0 = Math.round(X(c0.lon) - w / 2), y0 = Math.round(Y(c0.lat) - h / 2), cx = X(lon) - x0, cy = Y(lat) - y0, l = [];
    if (cx < 0 || cy < 0 || cx > w || cy > h) return carte(lat, lon, ratio, acces);   // cadrage devenu faux (GPS corrigé)
    for (let i = Math.floor(x0 / 256); i * 256 < x0 + w; i++) for (let j = Math.floor(y0 / 256); j * 256 < y0 + h; j++) l.push([i, j]);
    await Promise.all(l.map(async ([i, j]) => x.drawImage(await createImageBitmap(await source.tuile(zoom, i, j)), i * 256 - x0, j * 256 - y0, 256, 256)));
    const lonDe = v => v / n * 360 - 180, latDe = v => Math.atan(Math.sinh(Math.PI * (1 - 2 * v / n))) * 180 / Math.PI;
    const P0 = await source.pistes(lonDe(x0), latDe(y0 + h), lonDe(x0 + w), latDe(y0)), sansEspace = t => String(t || '').replace(/\s/g, '').toUpperCase();
    tracerPistes(x, P0, w, h, ([lo, la]) => [X(lo) - x0, Y(la) - y0], [cx, cy]);
    if (P0.some(p => sansEspace(p.num) === sansEspace(acces))) acces = '';   // déjà écrit le long de la piste
    x.fillStyle = '#19a0e0'; x.strokeStyle = '#fff'; x.lineWidth = 2;
    x.beginPath(); x.arc(cx, cy, 6, 0, 7); x.fill(); x.stroke();
    x.textBaseline = 'middle'; x.lineJoin = 'round';
    if (acces){ const m = Math.max(60, w - cx - 16); x.font = 'bold 18px Arial'; x.lineWidth = 4; x.strokeText(acces, cx + 12, cy, m); x.fillStyle = '#e00000'; x.fillText(acces, cx + 12, cy, m); }
    x.font = '9px Arial'; x.textAlign = 'right'; x.lineWidth = 2; x.strokeText('© IGN', w - 4, h - 8); x.fillStyle = '#333'; x.fillText('© IGN', w - 4, h - 8);
    return {blob: await jpeg(c, .85), px: cx / w, py: cy / h};
  }
  async function carteVide(ratio){
    const [c, x] = toile(840, 840 / ratio); x.fillStyle = '#eef1f2'; x.fillRect(0, 0, c.width, c.height);
    x.fillStyle = '#555'; x.font = '40px Arial'; x.textAlign = 'center'; x.fillText('Carte à ajouter', c.width / 2, c.height / 3);
    return {blob: await jpeg(c, .85), px: .5, py: .5};
  }

  /* ---------- Texte : on garde la mise en forme du premier segment ---------- */
  function ecrirePar(p, t){
    const d = p.ownerDocument, runs = enfants(p, 'r'), fin = enfants(p, 'endParaRPr')[0];
    let r = runs[0];
    if (!r){
      if (!t) return;
      r = d.createElementNS(A, 'a:r'); const pr = d.createElementNS(A, 'a:rPr');
      for (const a of fin ? [...fin.attributes] : []) if (a.name !== 'baseline') pr.setAttribute(a.name, a.value);
      for (const c of fin ? [...fin.children] : []) pr.append(c.cloneNode(true));
      r.append(pr, d.createElementNS(A, 'a:t')); p.insertBefore(r, fin || null);
    }
    runs.slice(1).forEach(x => x.remove());
    if (t) enfants(r, 't')[0].textContent = t; else r.remove();
  }
  function ecrire(corps, t){ // une ligne = un paragraphe
    const ps = enfants(corps, 'p'), l = String(t ?? '').split('\n');
    ps.slice(1).forEach(p => p.remove());
    const m = ps[0].cloneNode(true); ecrirePar(ps[0], l[0]);
    for (const s of l.slice(1)){ const p = m.cloneNode(true); ecrirePar(p, s); corps.append(p); }
  }

  /* ---------- Formes repérées par contenu et position, pas par nom ---------- */
  const boite = f => { const o = tous(f, A, 'off')[0], e = tous(f, A, 'ext').find(x => x.hasAttribute('cx')); return o && e ? {o, e, x: +o.getAttribute('x'), y: +o.getAttribute('y'), w: +e.getAttribute('cx'), h: +e.getAttribute('cy')} : null; };
  const place = (f, x, y) => { const b = boite(f); b.o.setAttribute('x', Math.round(x)); b.o.setAttribute('y', Math.round(y)); };
  const corps = f => enfants(f, 'txBody')[0];
  function cellules(d){
    const m = {};
    for (const tr of tous(d, A, 'tr')){ const c = enfants(tr, 'tc'); if (c.length === 2) m[texte(c[0]).toLowerCase().replace('’', "'")] = enfants(c[1], 'txBody')[0]; }
    return m;
  }

  async function remplirFiche(modele, f, annee, sortie, avertir){
    const d = modele.cloneNode(true), sp = tous(d, P, 'sp'), pics = tous(d, P, 'pic').sort((a, b) => boite(a).x - boite(b).x);
    const quoi = (test, nom) => exige(sp.find(s => { const b = boite(s); return b && test(texte(s), b, tous(s, A, 'prstGeom')[0]?.getAttribute('prst')); }), nom);
    const lat = decimal(f.n), lon = decimal(f.e);
    // entête
    ecrirePar(enfants(corps(quoi(t => t.startsWith('DFCI'), 'carroyage')), 'p')[1], f.carroyage || dfci(lat, lon));
    ecrirePar(enfants(corps(quoi(t => t.startsWith('ATLAS'), 'atlas')), 'p')[1], String(f.atlas ?? ''));
    ecrire(corps(quoi((t, b) => /^\d+$/.test(t) && b.h > 3 * CM, 'numéro')), String(f.numero));
    const nom = quoi((t, b) => t && !/^\d+$/.test(t) && b.y > 3.3 * CM && b.y < 4.5 * CM && b.h < 1.5 * CM, 'nom');
    ecrire(corps(nom), f.nom || '');
    const np = enfants(corps(nom), 'p')[0]; let pr = enfants(np, 'pPr')[0];
    if (!pr){ pr = d.createElementNS(A, 'a:pPr'); np.prepend(pr); } pr.setAttribute('algn', 'ctr');
    // tableaux
    const c = cellules(d), exposant = c['capacité'].cloneNode(true);
    const m3 = (dest, v) => { const m = exposant.cloneNode(true); enfants(enfants(m, 'p')[0], 'r')[0].getElementsByTagNameNS(A, 't')[0].textContent = v + 'm'; dest.replaceWith(m); };
    m3(c['capacité'], f.capacite);
    for (const [k, v] of [['type', f.type], ['massif', f.massif], ['commune', f.commune], ['lieu dit', f.lieuDit], ["voie d'accès", f.acces], ['n', f.n], ['e', f.e]]) ecrire(exige(c[k], 'case ' + k), v);
    if (f.complement){ m3(c['volume complété'], f.complement.volume); ecrire(c['date'], f.complement.date); }
    // jauge : la pointe du triangle suit la barre
    const barre = boite(quoi((t, b) => b.w > 25 * CM && b.h > 1.5 * CM && b.h < 3 * CM && b.x, 'barre')), grp = boite(exige(tous(d, P, 'grpSp').find(g => boite(g).w > 25 * CM), 'jauge'));
    const tri = quoi((t, b, g) => g === 'triangle', 'triangle'), tb = boite(tri);
    const palier = Math.round(Math.max(0, Math.min(1, f.niveau)) * 10) / 10;   // 10 paliers
    place(tri, grp.x + palier * barre.w - tb.w / 2, tb.y);
    const titre = quoi(t => t.startsWith('Niveau de remplissage'), 'titre de la jauge');   // remonté : le triangle reste visible quand la jauge est basse
    place(titre, boite(titre).x, 16.8 * CM);
    // contrôle
    ecrirePar(enfants(corps(quoi(t => t.startsWith('Date du contr'), 'date')), 'p')[1], f.date);
    ecrire(corps(quoi((t, b) => b.w > 25 * CM && b.h > 7 * CM, 'observations')), [f.observations, f.complement && `Complément effectué le ${f.complement.date}`].filter(Boolean).join('\n'));
    for (const t of tous(d, A, 't')) if (/^20\d\d$/.test(t.textContent)) t.textContent = annee;
    // images
    exige(pics.length === 2, 'photo et carte');
    const ids = pics.map(p => tous(p, A, 'blip')[0].getAttributeNS(R, 'embed')), bp = boite(pics[0]), bc = boite(pics[1]);
    tous(pics[0], A, 'srcRect').forEach(s => s.remove());
    sortie[ids[0]] = await photo(f.photo, bp.w / bp.h);
    const ratio = bc.w / bc.h;
    const plan = await carte(lat, lon, ratio, f.acces, f.cadrage).catch(e => { avertir(`Carte de la ${f.numero} absente : ${e.message}`); return carteVide(ratio); });
    sortie[ids[1]] = plan.blob;
    const fl = quoi((t, b, g) => g === 'rightArrow', 'flèche'), fb = boite(fl);
    place(fl, Math.max(bc.x, bc.x + bc.w * plan.px - fb.w - .16 * CM), bc.y + bc.h * plan.py - fb.h / 2);
    return d;
  }

  function remplirRecap(d, fiches, annee, nonSecours){
    const tr = tous(d, A, 'tr'), cel = (r, i) => enfants(enfants(r, 'tc')[i], 'txBody')[0];
    const lignes = tr.slice(1), rouge = r => texte(cel(r, 2)) !== 'RAS' && /FF0000/.test(new XMLSerializer().serializeToString(cel(r, 2))) && tous(cel(r, 2), A, 'rPr')[0].getAttribute('b') === '1';
    const mRas = exige(lignes.find(r => texte(cel(r, 2)) === 'RAS'), 'ligne RAS').cloneNode(true), mRem = exige(lignes.find(r => rouge(r) && texte(cel(r, 1)) === 'OUI') || lignes.find(r => !['', 'RAS'].includes(texte(cel(r, 2)))), 'ligne remarque').cloneNode(true);
    const ligneNon = lignes.find(r => texte(cel(r, 1)) === 'NON'), mNon = ligneNon ? enfants(ligneNon, 'tc')[1].cloneNode(true) : d.importNode(exige(nonSecours, 'case NON'), true);
    const base = lignes[0].parentNode, ids = lignes.map(r => r.getElementsByTagName('a16:rowId')[0]?.getAttribute('val')); lignes.forEach(r => r.remove());
    fiches.forEach((f, i) => {
      const obs = (f.observations || '').trim(), r = (obs === 'RAS' || !obs ? mRas : mRem).cloneNode(true);
      ecrire(cel(r, 0), String(f.numero)); ecrire(cel(r, 2), obs || 'RAS');
      if (!f.dispo) enfants(r, 'tc')[1].replaceWith(mNon.cloneNode(true));
      const id = r.getElementsByTagName('a16:rowId')[0]; if (id) id.setAttribute('val', ids[i] || String(1000000000 + i));
      base.append(r);
    });
    for (const t of tous(d, A, 't')) t.textContent = t.textContent.replace(/(^|Dispo |Remarques )20\d\d$/, '$1' + annee);
    return mNon;
  }

  /* ---------- Paquet .pptx ---------- */
  async function ouvrir(donnees){
    const z = await JSZip.loadAsync(donnees), lire = async p => new DOMParser().parseFromString(await exige(z.file(p), p).async('string'), 'application/xml');
    const ecrireXml = (p, d) => z.file(p, '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n' + new XMLSerializer().serializeToString(d).replace(/^<\?xml[^>]*\?>\s*/, ''));
    const relDe = p => p.replace(/([^/]+)$/, '_rels/$1.rels'), pres = 'ppt/presentation.xml';
    const dp = await lire(pres), dr = await lire(relDe(pres)), ct = await lire('[Content_Types].xml');
    const rels = new Map(tous(dr, REL, 'Relationship').map(r => [r.getAttribute('Id'), r])), liste = tous(dp, P, 'sldId');
    exige(liste.length >= 4, 'page de garde, récapitulatif, fiches et dernière page');
    const chemin = s => 'ppt/' + rels.get(s.getAttributeNS(R, 'id')).getAttribute('Target');
    // modèle : première fiche à deux images, avec le petit nom au-dessus du numéro et sans étiquette d'année cachée
    let sModele, modele, modeleRels; const anciennes = liste.slice(2, -1);
    for (const s of anciennes){
      const d = await lire(chemin(s)), t = tous(d, P, 'sp').map(x => [texte(x), boite(x)]);
      if (tous(d, P, 'pic').length === 2 && t.filter(([x]) => /^20\d\d$/.test(x)).length === 1 && t.some(([x, b]) => /[A-Z]/.test(x) && b && b.y > 3.3 * CM && b.y < 4.5 * CM)){ sModele = s; modele = d; modeleRels = await lire(relDe(chemin(s))); break; }
    }
    exige(modele, 'fiche modèle');
    const sections = () => [...dp.getElementsByTagName('p14:sldId')], secFiches = sections().find(s => s.getAttribute('id') === sModele.getAttribute('id'))?.parentNode;
    function retirer(s){
      const c = chemin(s); z.remove(c); z.remove(relDe(c)); rels.get(s.getAttributeNS(R, 'id')).remove();
      sections().filter(x => x.getAttribute('id') === s.getAttribute('id')).forEach(x => x.remove()); s.remove();
    }
    async function fermer(){
      ecrireXml(pres, dp); ecrireXml(relDe(pres), dr);
      // images orphelines supprimées, PNG restants en JPEG 85 (sauf transparence)
      const utiles = new Set();
      for (const p of Object.keys(z.files).filter(n => /_rels\/[^/]+\.rels$/.test(n))){
        const d = await lire(p); let change = false;
        for (const r of tous(d, REL, 'Relationship')){
          const m = /media\/([^/]+)$/.exec(r.getAttribute('Target')); if (!m) continue;
          const src = 'ppt/media/' + m[1]; let dest = src;
          if (/\.png$/i.test(src) && z.file(src)){
            const b = await createImageBitmap(await z.file(src).async('blob')), [k, x] = toile(b.width, b.height); x.clearRect(0, 0, k.width, k.height); x.drawImage(b, 0, 0); b.close();
            const px = x.getImageData(0, 0, k.width, k.height).data; let opaque = true; for (let i = 3; i < px.length; i += 4) if (px[i] < 255){ opaque = false; break; }
            if (opaque){ dest = src.replace(/\.png$/i, '-c.jpeg'); z.file(dest, await jpeg(k, .85)); r.setAttribute('Target', r.getAttribute('Target').replace(/[^/]+$/, dest.split('/').pop())); change = true; }
          }
          utiles.add(dest);
        }
        if (change) ecrireXml(p, d);
      }
      for (const n of Object.keys(z.files)) if (/^ppt\/media\/./.test(n) && !utiles.has(n)) z.remove(n);
      for (const o of [...ct.documentElement.children]) if (o.localName === 'Override' && !z.file(o.getAttribute('PartName').slice(1))) o.remove();
      ecrireXml('[Content_Types].xml', ct);
      return z.generateAsync({type: 'blob', compression: 'DEFLATE', mimeType: 'application/vnd.openxmlformats-officedocument.presentationml.presentation'});
    }
    async function alleger(){ // copie haute définition cachée de la page de garde
      const c = chemin(liste[0]), d = await lire(c), r = await lire(relDe(c));
      for (const p of tous(d, A, 'ext')) if (/imgProps/.test(p.firstElementChild?.nodeName || '')) p.remove();
      for (const x of tous(r, REL, 'Relationship')) if (/\.wdp$/.test(x.getAttribute('Target'))) x.remove();
      ecrireXml(c, d); ecrireXml(relDe(c), r);
    }
    return {z, lire, ecrireXml, relDe, dp, dr, ct, liste, chemin, anciennes, sModele, modele, modeleRels, sections, secFiches, retirer, alleger, fermer};
  }
  /* Modèle léger tiré de la référence (page de garde, récapitulatif, une fiche, dernière page) : c'est lui qui reste sur le téléphone */
  async function modeleLeger(reference){
    const o = await ouvrir(reference);
    for (const s of o.anciennes) if (s !== o.sModele) o.retirer(s);
    o.z.remove('ppt/notesSlides'); await o.alleger();
    return o.fermer();
  }

  /* precedents : [{numero, dispo, observations}] de la campagne précédente, pour la dernière page */
  async function generer(reference, fiches, precedents, {annee, date, progres = () => {}, avertir = () => {}}){
    const o = await ouvrir(reference), {z, lire, ecrireXml, relDe, dr, ct, liste, chemin} = o;
    fiches = [...fiches].sort((a, b) => a.numero - b.numero); annee = String(annee);
    const cGarde = chemin(liste[0]), garde = await lire(cGarde);
    for (const t of tous(garde, A, 't')) t.textContent = t.textContent.replace(/^20\d\d$/, annee).replace(/^Le \d\d\/\d\d\/20\d\d$/, 'Le ' + date);
    ecrireXml(cGarde, garde); await o.alleger();
    const cRecap = chemin(liste[1]), recap = await lire(cRecap);
    const caseNon = remplirRecap(recap, fiches, annee); ecrireXml(cRecap, recap);
    const cFin = chemin(liste.at(-1)), derniere = await lire(cFin);
    remplirRecap(derniere, [...precedents].sort((a, b) => a.numero - b.numero), String(annee - 1), caseNon); ecrireXml(cFin, derniere);
    for (const s of o.anciennes) o.retirer(s);
    z.remove('ppt/notesSlides');
    const fin = liste.at(-1); let idMax = Math.max(...liste.map(s => +s.getAttribute('id')));
    for (const [i, f] of fiches.entries()){
      progres(i, fiches.length, f.numero);
      const c = `ppt/slides/fiche${i + 1}.xml`, imgs = {}, d = await remplirFiche(o.modele, f, annee, imgs, avertir), r = o.modeleRels.cloneNode(true);
      for (const [k, [id, blob]] of Object.entries(imgs).entries()){
        const m = `fiche${i + 1}-${k ? 'carte' : 'photo'}.jpeg`; z.file('ppt/media/' + m, blob);
        tous(r, REL, 'Relationship').find(x => x.getAttribute('Id') === id).setAttribute('Target', '../media/' + m);
      }
      ecrireXml(c, d); ecrireXml(relDe(c), r);
      const rid = 'rIdFiche' + (i + 1), n = dr.createElementNS(REL, 'Relationship');
      n.setAttribute('Id', rid); n.setAttribute('Type', R + '/slide'); n.setAttribute('Target', c.slice(4)); dr.documentElement.append(n);
      const s = fin.cloneNode(false); s.setAttribute('id', ++idMax); s.setAttributeNS(R, 'r:id', rid); fin.before(s);
      if (o.secFiches){ const q = o.sections()[0].cloneNode(false); q.setAttribute('id', idMax); o.secFiches.append(q); }
      const v = ct.createElementNS(ct.documentElement.namespaceURI, 'Override'); v.setAttribute('PartName', '/' + c); v.setAttribute('ContentType', 'application/vnd.openxmlformats-officedocument.presentationml.slide+xml'); ct.documentElement.append(v);
    }
    progres(fiches.length, fiches.length);
    return o.fermer();
  }
  return {generer, modeleLeger, dfci, decimal, dms, photo, pistes, source, RATIO_PHOTO: 5111340 / 3182237, RATIO_CARTE: 3400424 / 3150801};
})();
