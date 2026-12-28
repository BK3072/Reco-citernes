/* Écrans de l'appli Reco citernes */
(() => {
const $ = s => document.querySelector(s), $$ = s => [...document.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
const jour = (d = new Date()) => new Date(d - d.getTimezoneOffset() * 6e4).toISOString().slice(0, 10);
const fr = s => s ? s.split('-').reverse().join('/') : '';
const heure = t => new Date(t).toLocaleTimeString('fr-FR', {hour: '2-digit', minute: '2-digit'});
const quand = t => `${fr(jour(new Date(t)))} à ${heure(t)}`;
const mem = {get(k){ try { return localStorage.getItem('citernes.' + k); } catch { return null; } }, set(k, v){ try { localStorage.setItem('citernes.' + k, v); } catch {} }};

/* ---------- État ---------- */
let citernes = new Map(), controles = new Map(), annee, sauve = 0, envoi = null, modeleOk = false, pos = null, cap = null, quitter = null, modeGps = null, veille = null, rapport = null, attente = null;
const cle = (n, a = annee) => a + '|' + n;
const ctl = (n, a) => controles.get(cle(n, a));
const tries = () => [...citernes.values()].sort((a, b) => a.numero - b.numero);
const faite = n => !!ctl(n)?.fait;
const aCompleter = n => { const c = ctl(n); return !!(c?.fait && c.aCompleter && !c.complement); };
const modifies = () => [...controles.values(), ...citernes.values()].filter(x => (x.modif || 0) > sauve);
function precedent(c){ // campagne précédente : contrôles gardés par l'appli, sinon tableau Excel
  const p = ctl(c.numero, annee - 1);
  if (p?.fait) return {numero: c.numero, dispo: p.dispo, observations: p.observations};
  return c.precDispo == null && !c.precRemarque ? null : {numero: c.numero, dispo: c.precDispo !== false, observations: c.precRemarque || ''};
}

/* ---------- Messages ---------- */
let tToast;
function toast(m, ms = 3500){ const t = $('#toast'); t.textContent = m; t.hidden = false; clearTimeout(tToast); tToast = setTimeout(() => t.hidden = true, ms); }
function alerte(m){ $('#alerte').textContent = m || ''; $('#alerte').hidden = !m; }
const echec = (quoi, e) => { console.error(e); toast(`❌ ${quoi} : ${e?.message || e}`, 9000); };

/* ---------- Enregistrement immédiat ---------- */
let file = Promise.resolve(), nEchecs = 0;
function enregistrer(c){
  const copie = structuredClone(c); let etat = $('#etat');
  if (etat) etat.textContent = 'Enregistrement…';
  return file = file.then(async () => {
    for (let essai = 0; ; essai++) try { await Base.ecrire('controles', cle(copie.numero, copie.annee), copie); break; } catch (e){
      if (essai < 2){ await new Promise(r => setTimeout(r, 400)); continue; }
      nEchecs++; alerte(`⚠️ La saisie de la ${copie.numero} n'est PAS enregistrée (${e?.message || e}). Libérez de la place sur le téléphone, puis modifiez un champ pour réessayer.`); return false;
    }
    if (nEchecs){ nEchecs = 0; alerte(''); }
    etat = $('#etat'); if (etat) etat.textContent = 'Enregistré à ' + heure(Date.now());
    return true;
  });
}
function noter(n, champs){
  const c = ctl(n) || {numero: n, annee, date: jour(), cree: Date.now(), niveau: null, dispo: null, observations: '', aCompleter: false, complement: null, gps: pos && pos.acc < 60 ? {...pos} : null, fait: false};
  Object.assign(c, champs, {modif: Date.now()}); controles.set(cle(n), c); rapport = null;
  return enregistrer(c);
}
async function enregistrerCiterne(c){ c.modif = Date.now(); await Base.ecrire('citernes', c.numero, c); citernes.set(c.numero, c); rapport = null; }

/* ---------- Position ---------- */
function gps(precis){
  if (modeGps?.precis === precis || !navigator.geolocation) return;
  if (modeGps) navigator.geolocation.clearWatch(modeGps.id);
  modeGps = {precis, id: navigator.geolocation.watchPosition(g => {
    pos = {lat: g.coords.latitude, lon: g.coords.longitude, acc: Math.round(g.coords.accuracy)}; document.dispatchEvent(new Event('position'));
  }, e => { if (e.code === 1) pos = null; document.dispatchEvent(new CustomEvent('position', {detail: e.code})); }, {enableHighAccuracy: precis, maximumAge: precis ? 2000 : 20000, timeout: 30000})};
}
function arretGps(){ if (modeGps) navigator.geolocation.clearWatch(modeGps.id); modeGps = null; }
const RAD = Math.PI / 180;
function metres(a, b){ const x = (b.lat - a.lat) * RAD, y = (b.lon - a.lon) * RAD, h = Math.sin(x / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(y / 2) ** 2; return 12742000 * Math.asin(Math.sqrt(h)); }
function azimut(a, b){ const y = Math.sin((b.lon - a.lon) * RAD) * Math.cos(b.lat * RAD), x = Math.cos(a.lat * RAD) * Math.sin(b.lat * RAD) - Math.sin(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.cos((b.lon - a.lon) * RAD); return (Math.atan2(y, x) / RAD + 360) % 360; }
const dist = m => m < 1000 ? Math.round(m / 10) * 10 + ' m' : (m / 1000).toFixed(1).replace('.', ',') + ' km';
const rose = a => ['N', 'NE', 'E', 'SE', 'S', 'SO', 'O', 'NO'][Math.round(a / 45) % 8];
const fleche = a => `<svg class="fl" viewBox="0 0 24 24" style="transform:rotate(${Math.round(a)}deg)" aria-hidden="true"><path d="M12 2l7 19-7-5-7 5z" fill="#1e3a5f"/></svg>`;
async function eveil(oui){ try { if (oui && !veille){ veille = await navigator.wakeLock?.request('screen'); veille?.addEventListener('release', () => veille = null); } else if (!oui){ await veille?.release(); veille = null; } } catch {} }

/* ---------- Photos ---------- */
const urls = new Set();
const url = b => { const u = URL.createObjectURL(b); urls.add(u); return u; };
async function photoPour(n){ const p = await Base.lire('photos', cle(n)); if (p) return {b: p, a: annee}; const q = await Base.lire('photos', cle(n, annee - 1)); return q ? {b: q, a: annee - 1} : null; }
async function garderPhoto(n, source){
  const b = await Citernes.photo(source, Citernes.RATIO_PHOTO), avant = await Base.lire('photos', cle(n));
  if (avant) await Base.jeter('photo', `Ancienne photo de la ${n} (${annee})`, {cle: cle(n), blob: avant});
  await Base.ecrire('photos', cle(n), b); await noter(n, {photo: Date.now()});
}
let flux = null, camFin = null;
const fermerCam = v => { flux?.getTracks().forEach(t => t.stop()); flux = null; $('#video').srcObject = null; $('#cam').hidden = true; const f = camFin; camFin = null; f?.(v); };
async function prendrePhoto(){ // dans l'appli : pas de changement d'application, donc pas de photo perdue si Android manque de mémoire
  try { flux = await navigator.mediaDevices.getUserMedia({audio: false, video: {facingMode: {ideal: 'environment'}, width: {ideal: 1920}, height: {ideal: 1440}}}); }
  catch { return choisirFichier('#fphoto'); }
  $('#video').srcObject = flux; $('#cam').hidden = false; $('#video').play().catch(() => {});
  return new Promise(ok => camFin = ok);
}
$('#camnon').onclick = () => fermerCam(null);
$('#camoui').onclick = () => { const v = $('#video'); if (!v.videoWidth) return; const c = document.createElement('canvas'); c.width = v.videoWidth; c.height = v.videoHeight; c.getContext('2d').drawImage(v, 0, 0); navigator.vibrate?.(60); c.toBlob(b => fermerCam(b), 'image/jpeg', .95); };
function choisirFichier(id){ return new Promise(ok => { const f = $(id); f.value = ''; f.onchange = () => ok(f.files[0] || null); f.oncancel = () => ok(null); f.click(); }); }
function telecharger(b, nom){ const a = document.createElement('a'); a.href = URL.createObjectURL(b); a.download = nom; document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 12e4); }

/* ---------- Cartes ---------- */
const CoucheIGN = L.GridLayer.extend({createTile(p, fini){
  const t = document.createElement('canvas'); t.width = t.height = 256;
  (async () => { for (let k = 0; k < 6; k++) try { // hors réseau : à défaut, on agrandit le niveau du dessus
    const b = await createImageBitmap(await Base.tuile(p.z - k, p.x >> k, p.y >> k)), s = 256 >> k;
    t.getContext('2d').drawImage(b, (p.x & (1 << k) - 1) * s, (p.y & (1 << k) - 1) * s, s, s, 0, 0, 256, 256); return fini(null, t);
  } catch {} fini(new Error('hors réseau'), t); })();
  return t;
}});
function plan(el, lat, lon, z){
  const m = L.map(el, {zoomControl: false, preferCanvas: true, maxZoom: 18, minZoom: 10, zoomSnap: 1}).setView([lat, lon], z);
  L.control.zoom({position: 'topright', zoomInTitle: 'Zoomer', zoomOutTitle: 'Dézoomer'}).addTo(m); m.attributionControl.setPrefix('');
  new CoucheIGN({attribution: '© IGN', maxZoom: 18}).addTo(m);
  const g = L.layerGroup().addTo(m); let tour = 0;
  const tracer = async () => {
    const b = m.getBounds().pad(.15), moi = ++tour; let l; if (m.getZoom() < 12){ g.clearLayers(); return; }
    try { l = await Base.pistesDans(b.getWest(), b.getSouth(), b.getEast(), b.getNorth()); } catch { return; }
    if (moi !== tour) return; g.clearLayers();
    const vus = new Set(), e = m.getZoom() >= 14 ? 1.4 : .9, trace = (p, o) => L.polyline(p.lignes.map(x => x.map(([a, c]) => [c, a])), {interactive: false, ...o}).addTo(g);
    for (const p of l) if (/^Hors/.test(p.cat)) trace(p, {color: '#111', weight: 3 * e, dashArray: '8 6', lineCap: 'butt'});
    for (const p of l) if (!/^Hors/.test(p.cat)) trace(p, {color: '#e8000b', weight: 5 * e});
    for (const p of l) if (/^1/.test(p.cat)) trace(p, {color: '#fff', weight: 1.6 * e});
    if (m.getZoom() >= 14) for (const p of l){ const x = p.lignes[0], c = x[x.length >> 1]; if (!p.num || vus.has(p.num) || !m.getBounds().contains([c[1], c[0]])) continue; vus.add(p.num);
      L.tooltip({permanent: true, direction: 'center', className: 'piste' + (/^Hors/.test(p.cat) ? ' hc' : ''), interactive: false}).setLatLng([c[1], c[0]]).setContent(esc(p.num)).addTo(g); }
  };
  m.on('moveend', tracer); tracer(); return m;
}

/* ---------- Affichage ---------- */
function vue(h){ $('#vue').innerHTML = h; }
const tete = (t, sous = '', droite = '') => `<header><button class="retour" data-va="retour" aria-label="Retour">‹</button><div class="grand"><h1>${t}</h1>${sous ? `<div class="sous">${sous}</div>` : ''}</div>${droite}</header>`;
const teteCiterne = c => `<header><button class="retour" data-va="retour" aria-label="Retour">‹</button><div class="grand"><span class="num xl">${c.numero}</span></div><div class="puce"><small>DFCI</small>${esc(c.carroyage)}</div><div class="puce v"><small>ATLAS</small>${esc(c.atlas) || '…'}</div></header>`;
const lieu = c => esc([c.lieuDit || c.nom, c.commune].filter(Boolean).join(', '));
function aller(r, remplace){ if (remplace) location.replace('#/' + r); else location.hash = '#/' + r; }
document.addEventListener('click', e => {
  const b = e.target.closest('[data-va]'); if (!b) return;
  if (b.dataset.va === 'retour') aller(PARENT[route()[0]]?.(route()[1]) || 'liste', true); else aller(b.dataset.va);
});
const PARENT = {cadrage: n => 'controle/' + n, citerne: n => 'controle/' + n, complement: () => 'recap', corbeille: () => 'reglages', aller: () => 'liste'};
const route = () => { const [r, n] = location.hash.replace(/^#\/?/, '').split('/'); return [r || 'liste', n ? +n : null]; };

async function afficher(){
  const [r, n] = route(); quitter?.(); quitter = null; urls.forEach(u => URL.revokeObjectURL(u)); urls.clear();
  if (n && !citernes.has(n)) return aller('liste', true);
  mem.set('route', location.hash);
  const precis = ['aller', 'controle', 'nouvelle', 'carte'].includes(r); if (citernes.size || r === 'nouvelle') gps(precis); eveil(precis);
  try { await (VUES[r] || VUES.liste)(n); } catch (e){ echec('Écran indisponible', e); }
}
addEventListener('hashchange', afficher);
const surPosition = f => { document.addEventListener('position', f); quitter = () => document.removeEventListener('position', f); };

const VUES = {
  /* 1. Liste, la plus proche en tête */
  async liste(){
    if (!citernes.size) return VUES.depart();
    const nf = tries().filter(c => faite(c.numero)).length, nc = tries().filter(c => aCompleter(c.numero)).length; let onglet = mem.get('onglet') || 'faire';
    vue(`<header><div class="grand"><h1>Tournée ${annee}</h1><div class="sous">${nf} contrôlée${nf > 1 ? 's' : ''} sur ${citernes.size}</div></div><button class="lien" data-va="recap">Récapitulatif</button><button class="retour" data-va="reglages" aria-label="Réglages">⚙</button></header>
      <main><div class="barre"><i style="width:${nf / citernes.size * 100}%"></i></div><div id="avis"></div>
      <div class="onglets"><button data-o="faire">À faire ${citernes.size - nf}</button><button data-o="faites">Faites ${nf}</button><button data-o="completer">À compléter ${nc}</button></div>
      <div id="premiere"></div><div id="l"></div></main>
      <footer><button class="btn clair" data-va="carte">Carte</button><button class="btn clair" data-va="nouvelle">+ Nouvelle citerne</button></footer>`);
    const vieux = modifies().length, retard = vieux && modifies().some(x => jour(new Date(x.modif)) < jour());
    $('#avis').innerHTML = (attente ? '<div class="note"><b>Mise à jour prête.</b><button class="lien" id="maj">Installer maintenant</button></div>' : '')
      + (vieux ? `<div class="note ${retard ? 'r' : ''}"><b>${vieux} saisie${vieux > 1 ? 's' : ''} non sauvegardée${vieux > 1 ? 's' : ''}</b> hors du téléphone.<button class="lien" id="sv">Sauvegarder</button></div>` : '');
    if ($('#maj')) $('#maj').onclick = () => attente.postMessage('activer'); if ($('#sv')) $('#sv').onclick = sauvegarder;
    let premierNum = null, dernier = 0, situe = false, tard = null;
    let suite = Promise.resolve(); const dessiner = force => suite = suite.then(() => faire(force)).catch(e => echec('Liste', e));   // un dessin à la fois
    const faire = async force => {
      if (!$('#premiere')) return;
      const attendre = 3000 - (Date.now() - dernier);   // au plus un dessin toutes les 3 s, sans jamais perdre la dernière position
      if (!force && situe && attendre > 0){ tard ??= setTimeout(() => { tard = null; dessiner(); }, attendre); return; }
      dernier = Date.now(); situe = !!pos;
      let l = tries().filter(c => onglet === 'faire' ? !faite(c.numero) : onglet === 'faites' ? faite(c.numero) : aCompleter(c.numero));
      if (pos) l = l.map(c => ({c, m: metres(pos, c), a: azimut(pos, c)})).sort((x, y) => x.m - y.m); else l = l.map(c => ({c}));
      $$('.onglets button').forEach(b => b.classList.toggle('on', b.dataset.o === onglet));
      const d = x => x.m == null ? '' : `<span class="dist">${dist(x.m)}<small>${rose(x.a)}</small></span>${fleche(x.a)}`;
      const p = onglet === 'faire' && l[0], cible = n => onglet === 'completer' ? 'complement/' + n : 'controle/' + n;
      if (!p) $('#premiere').innerHTML = '';
      else if (premierNum !== p.c.numero || force){
        premierNum = p.c.numero; const c = p.c, ph = await photoPour(c.numero), enCours = ctl(c.numero);
        $('#premiere').innerHTML = `<div class="carte">${ph ? `<div class="photo" style="aspect-ratio:3"><img alt="Citerne ${c.numero}, photo ${ph.a}" src="${url(ph.b)}"></div>` : ''}<div class="ligne" style="align-items:center"><span class="num xl">${c.numero}</span><span class="grand" id="pd" style="flex:1"></span><span id="pf"></span></div>
          <div>${lieu(c)}<div class="pt">Accès ${esc(c.acces)} · ${esc(c.type)} ${esc(c.capacite)} m³${enCours ? ' · <b class="ko">contrôle commencé</b>' : ''}</div></div>
          <div class="ligne"><button class="btn clair" data-va="aller/${c.numero}">Y aller</button><button class="btn" data-va="controle/${c.numero}">${enCours ? 'Reprendre' : 'Contrôler'}</button></div></div>`;
      }
      if (p && $('#pd')){ $('#pd').innerHTML = p.m == null ? '<span class="pt">Position en attente</span>' : `<b style="font-size:26px;line-height:1">${dist(p.m)}</b><div class="pt">direction ${rose(p.a)}</div>`; $('#pf').innerHTML = p.m == null ? '' : fleche(p.a); }
      const reste = p ? l.slice(1) : l;
      $('#l').innerHTML = reste.length ? `<div class="liste">${reste.map(x => `<button class="item" data-va="${cible(x.c.numero)}"><span class="num">${x.c.numero}</span><span class="txt"><b>${lieu(x.c)}</b><small>${ctl(x.c.numero) && !faite(x.c.numero) ? 'Contrôle commencé' : 'Accès ' + esc(x.c.acces)}</small></span>${d(x)}</button>`).join('')}</div>`
        : p ? '' : `<p class="centre pt">${onglet === 'faire' ? 'Toutes les citernes sont contrôlées. Le rapport est dans le récapitulatif.' : 'Aucune citerne ici.'}</p>`;
    };
    $$('.onglets button').forEach(b => b.onclick = () => { onglet = b.dataset.o; mem.set('onglet', onglet); dessiner(true); });
    surPosition(() => dessiner()); const q0 = quitter; quitter = () => { q0(); clearTimeout(tard); }; await dessiner(true);
  },

  /* Première ouverture */
  async depart(){
    vue(`<header><div class="grand"><h1>Reco citernes</h1><div class="sous">Préparation, une seule fois, avec du réseau</div></div></header><main>
      <div class="carte"><h2>1. Tableau Excel des citernes</h2><p class="pt">Il reste sur ce téléphone.</p><button class="btn" id="x">Importer l'Excel</button></div>
      <div class="carte"><h2>2. Rapport de référence (.pptx)</h2><p class="pt">${modeleOk ? '<span class="ok">✓ Importé</span>' : 'Il fixe le format des fiches.'}</p><button class="btn ${modeleOk ? 'clair' : ''}" id="m">${modeleOk ? 'Remplacer' : 'Importer le rapport'}</button></div>
      <div class="carte"><h2>Déjà une sauvegarde ?</h2><button class="btn clair" id="r">Restaurer une sauvegarde</button></div>
      <div class="carte"><h2>Sans tableau</h2><button class="btn clair" data-va="nouvelle">+ Créer une citerne sur place</button></div></main>`);
    $('#x').onclick = importerExcel; $('#m').onclick = importerModele; $('#r').onclick = restaurer;
  },

  /* Carte dynamique */
  async carte(){
    const l = tries(), c = pos || l[0] || {lat: 43.55, lon: 5.24};
    vue(tete('Carte', 'Pistes DFCI et citernes') + '<div class="plan" id="plan"></div><footer><button class="btn clair" id="moi">Ma position</button><button class="btn clair" id="tout">Tout le secteur</button></footer>');
    const m = plan($('#plan'), c.lat, c.lon, 14), cadrer = () => l.length && m.fitBounds(l.map(x => [x.lat, x.lon]), {padding: [40, 40]});
    for (const x of l){ const n = x.numero, k = ctl(n), cl = aCompleter(n) ? 'c' : k?.fait ? (k.dispo ? 'f' : 'n') : '';
      L.marker([x.lat, x.lon], {title: 'Citerne ' + n, icon: L.divIcon({className: '', iconSize: [44, 28], html: `<div class="pin ${cl}">${n}</div>`})}).on('click', () => aller('controle/' + n)).addTo(m); }
    let pt, cercle; const moi = () => { if (!pos) return; const p = [pos.lat, pos.lon]; if (!pt){ cercle = L.circle(p, {radius: pos.acc, color: '#7c3aed', weight: 1, fillOpacity: .12, interactive: false}).addTo(m); pt = L.circleMarker(p, {radius: 9, color: '#fff', weight: 3, fillColor: '#7c3aed', fillOpacity: 1, interactive: false}).addTo(m); } else { pt.setLatLng(p); cercle.setLatLng(p).setRadius(pos.acc); } };
    surPosition(moi); const q = quitter; quitter = () => { q(); m.remove(); };
    $('#moi').onclick = () => pos ? m.setView([pos.lat, pos.lon], Math.max(15, m.getZoom())) : toast('Position GPS en attente'); $('#tout').onclick = cadrer; moi(); cadrer();
  },

  /* 2. Guidage */
  async aller(n){
    const c = citernes.get(n), q = `${c.lat.toFixed(6)},${c.lon.toFixed(6)}`, geo = `${q}?q=${q}(${n})`, vers = p => `intent:${geo}#Intent;scheme=geo;package=${p};end`;
    const traits = Array.from({length: 24}, (_, i) => `<path d="M100 ${i % 6 ? 8 : 4}V${i % 6 ? 14 : 18}" stroke="${i % 6 ? '#93a0a8' : '#14202b'}" stroke-width="${i % 6 ? 1.2 : 3}" transform="rotate(${i * 15} 100 100)"/>`).join('');
    vue(tete('Aller à la ' + n, lieu(c)) + `<main><svg class="boussole" viewBox="0 0 200 200" aria-hidden="true"><g id="cadran"><circle cx="100" cy="100" r="98" fill="#fff" stroke="#cfd6da" stroke-width="2"/>${traits}<g font-size="15" font-weight="700" text-anchor="middle"><text x="100" y="34" fill="#c8102e">N</text><text x="172" y="105">E</text><text x="100" y="177">S</text><text x="28" y="105">O</text></g><path id="aig" d="M100 42l28 82-28-20-28 20z" fill="#1e3a5f" visibility="hidden"/></g></svg>
      <div class="enorme" id="d">…</div><div class="centre pt" id="s">Position GPS en attente</div>
      <div class="carte"><dl><dt>Voie d'accès</dt><dd>${esc(c.acces) || '…'}</dd><dt>Carroyage DFCI</dt><dd>${esc(c.carroyage)}</dd><dt>Atlas</dt><dd>${esc(c.atlas) || '…'}</dd></dl></div>
      <h2>Suivre les pistes</h2><div class="ligne"><a class="btn clair" href="${vers('app.organicmaps')}">Organic Maps</a><a class="btn clair" href="${vers('net.osmand')}">OsmAnd</a></div><div class="ligne"><a class="btn clair" href="geo:${geo}">Autre appli</a><button class="btn clair" data-va="carte">Carte DFCI</button></div></main>
      <footer><button class="btn" data-va="controle/${n}">Je suis arrivé : contrôler</button></footer>`);
    const maj = () => { if (!pos) return; const m = metres(pos, c), a = azimut(pos, c); $('#d').textContent = dist(m); $('#s').textContent = `à vol d'oiseau, direction ${rose(a)} · GPS à ${pos.acc} m près${cap == null ? ' · nord en haut' : ''}`; $('#aig').setAttribute('visibility', 'visible'); $('#aig').setAttribute('transform', `rotate(${a} 100 100)`); };
    const b = e => { if (e.alpha == null || !e.absolute) return; const x = (360 - e.alpha + (screen.orientation?.angle || 0)) % 360; if (cap != null && Math.abs(x - cap) < 2) return; cap = x; $('#cadran')?.setAttribute('transform', `rotate(${-cap} 100 100)`); };
    addEventListener('deviceorientationabsolute', b); surPosition(maj); const q0 = quitter; quitter = () => { q0(); removeEventListener('deviceorientationabsolute', b); cap = null; }; maj();
  },

  /* 3 et 4. Contrôle */
  async controle(n){
    const c = citernes.get(n), k = () => ctl(n) || {niveau: null, dispo: null, observations: '', date: jour()}, p = precedent(c), ph = await Base.lire('photos', cle(n)), ancienne = !ph && await Base.lire('photos', cle(n, annee - 1));
    const COUL = ['#e30613', '#ee1c1c', '#f4401a', '#fb8c00', '#fbb800', '#fdc500', '#d6c62a', '#a5cf4c', '#92d050', '#9cca80'];
    vue(teteCiterne(c) + `<main>
      ${p ? `<div class="note"><b>${annee - 1} : ${p.dispo ? 'disponible' : '<span class="ko">NON disponible</span>'}</b><p>${esc(p.observations || 'Aucune remarque').replace(/\n/g, '<br>')}</p></div>` : ''}
      <div class="titre"><h2>Photo ${annee}</h2><span class="pt" id="etat" role="status">${ctl(n) ? 'Enregistré à ' + heure(ctl(n).modif) : ''}</span></div>
      <div class="photo ${ph ? '' : 'vide'}" id="photo">${ph ? `<img alt="Photo de la citerne ${n}" src="${url(ph)}">` : ''}<div class="ligne"><button class="btn clair" id="gal">Galerie</button><button class="btn ${ph ? 'clair' : ''}" id="prise">${ph ? 'Reprendre' : 'Prendre la photo'}</button></div></div>
      ${ancienne ? `<details><summary class="lien">Voir la photo ${annee - 1}</summary><div class="photo"><img alt="Photo ${annee - 1}" src="${url(ancienne)}"></div></details>` : ''}
      <h2>Niveau de remplissage estimé</h2>
      <div id="zniv"><div class="jauge" id="jauge"><div class="tri" id="tri"></div><div class="crans">${COUL.map(x => `<i style="background:${x}"></i>`).join('')}</div><span class="rep" style="left:33.3%">1/3</span><span class="rep" style="left:66.6%">2/3</span><span class="rep" style="left:100%">3/3</span></div>
      <div class="ligne"><button class="btn clair pas" id="moins" aria-label="Moins">−</button><span class="niv" id="niv" aria-live="polite"></span><button class="btn clair pas" id="plus" aria-label="Plus">+</button></div></div>
      <h2>Citerne disponible ?</h2><div class="ligne choix" id="dispo"><button class="btn oui">OUI</button><button class="btn non">NON</button></div>
      <label class="case"><input type="checkbox" id="acomp"> À compléter en eau</label>
      <div class="titre"><h2>Observations</h2><span class="pt" id="place"></span></div>
      <textarea id="obs" autocapitalize="sentences" placeholder="Touchez ici, puis le micro du clavier pour dicter">${esc(k().observations)}</textarea><button class="btn clair" id="ras">RAS</button>
      <div class="titre"><h2>Position</h2><span id="prec" class="pt">GPS en attente</span></div>
      <div class="carte"><dl><dt>N</dt><dd>${esc(c.n)}</dd><dt>E</dt><dd>${esc(c.e)}</dd></dl><div id="ecart" class="pt"></div><button class="btn clair" id="gpsici">Remplacer par ma position</button></div>
      <div class="titre"><h2>Infos de la citerne</h2><button class="lien" data-va="citerne/${n}">Modifier</button></div>
      <div class="carte"><dl><dt>Capacité, type</dt><dd>${esc(c.capacite)} m³, ${esc(c.type)}</dd><dt>Massif</dt><dd>${esc(c.massif)}</dd><dt>Commune</dt><dd>${esc(c.commune)}</dd><dt>Lieu-dit</dt><dd>${esc(c.lieuDit) || '…'}</dd><dt>Voie d'accès</dt><dd>${esc(c.acces)}</dd></dl>
      <label>Date du contrôle<input type="date" id="date" value="${k().date}"></label></div>
      <div class="ligne"><button class="btn clair" data-va="cadrage/${n}">Carte de la fiche</button><button class="btn clair" data-va="aller/${n}">Y aller</button></div>
      ${ctl(n) ? '<button class="btn danger" id="vider">Recommencer ce contrôle</button>' : ''}</main>
      <footer><button class="btn" id="fin">${faite(n) ? 'Contrôle terminé ✓' : 'Terminer le contrôle'}</button></footer>`);
    const niveau = v => { $('#tri').hidden = v == null; $('#tri').style.left = (v ?? 0) * 10 + '%'; $('#niv').textContent = v == null ? 'à indiquer' : v + ' / 10'; $$('.crans i').forEach((x, i) => x.style.opacity = v == null || i < v ? 1 : .28); };
    const dispo = v => { $('#dispo .oui').classList.toggle('on', v === true); $('#dispo .non').classList.toggle('on', v === false); $('#dispo .oui').setAttribute('aria-pressed', v === true); $('#dispo .non').setAttribute('aria-pressed', v === false); };
    const place = () => { const l = lignes($('#obs').value), e = $('#place'); e.textContent = `${l} ligne${l > 1 ? 's' : ''} sur 5`; e.className = l > 5 ? 'ko' : 'pt'; if (l > 5) e.textContent += ' : trop long pour la fiche'; };
    const regler = v => { v = Math.max(0, Math.min(10, v)); if (v === k().niveau) return; niveau(v); navigator.vibrate?.(15); noter(n, {niveau: v}); $('#zniv').classList.remove('manque'); };
    niveau(k().niveau); dispo(k().dispo); place(); $('#acomp').checked = !!k().aCompleter;
    const j = $('#jauge'), au = e => { const r = j.getBoundingClientRect(), f = (e.clientX - r.left) / r.width; regler(f < .03 ? 0 : Math.ceil(f * 10)); };
    j.onpointerdown = e => { j.setPointerCapture(e.pointerId); au(e); }; j.onpointermove = e => { if (j.hasPointerCapture(e.pointerId)) au(e); };
    $('#moins').onclick = () => regler((k().niveau ?? 6) - 1); $('#plus').onclick = () => regler((k().niveau ?? 4) + 1);
    $('#dispo .oui').onclick = () => { dispo(true); noter(n, {dispo: true}); $('#dispo').classList.remove('manque'); }; $('#dispo .non').onclick = () => { dispo(false); noter(n, {dispo: false}); $('#dispo').classList.remove('manque'); };
    $('#acomp').onchange = e => noter(n, {aCompleter: e.target.checked});
    let t, sale = false; const ecrireObs = () => { clearTimeout(t); if (!sale) return; sale = false; const v = $('#obs')?.value.trim(); if (v != null && v !== k().observations) noter(n, {observations: v}); };
    $('#obs').oninput = () => { sale = true; place(); clearTimeout(t); t = setTimeout(ecrireObs, 350); $('#obs').classList.remove('manque'); }; $('#obs').onblur = ecrireObs;
    $('#ras').onclick = () => { const v = $('#obs').value.trim(); if (v && v !== 'RAS' && !confirm('Remplacer les observations par « RAS » ?')) return; $('#obs').value = 'RAS'; sale = true; place(); ecrireObs(); $('#obs').classList.remove('manque'); };
    $('#date').onchange = e => e.target.value && noter(n, {date: e.target.value});
    const recevoir = async f => { if (!f) return; const y = $('main').scrollTop; try { await garderPhoto(n, f); toast('Photo enregistrée'); await afficher(); $('main').scrollTop = y; } catch (e){ echec('Photo non enregistrée', e); } };
    $('#prise').onclick = async () => recevoir(await prendrePhoto()); $('#gal').onclick = async () => recevoir(await choisirFichier('#fphoto'));
    const position = () => { if (!pos) return; const m = metres(pos, c); $('#prec').textContent = `Précision ${pos.acc} m`; $('#prec').className = pos.acc <= 15 ? 'ok' : 'pt';
      const loin = m > Math.max(100, pos.acc * 2); $('#ecart').innerHTML = loin ? `<span class="ko">⚠️ Vous êtes à ${dist(m)} de cette position.</span>` : `<span class="ok">✓ Vous êtes à ${Math.round(m)} m de cette position.</span>`;
      const x = ctl(n); if (x && !x.fait && Date.now() - x.cree < 6e5 && (!x.gps || pos.acc < x.gps.acc - 3)) noter(n, {gps: {...pos}}); };
    surPosition(position); const q0 = quitter; quitter = () => { q0(); ecrireObs(); }; position();
    $('#gpsici').onclick = async () => {
      if (!pos) return toast('Position GPS en attente'); if (pos.acc > 30 && !confirm(`Le GPS n'est précis qu'à ${pos.acc} m. Continuer quand même ?`)) return;
      const x = {...c, cadrage: null}; Base.placer(x, pos.lat, pos.lon); x.carroyage = Citernes.dfci(x.lat, x.lon);
      if (!confirm(`Remplacer la position de la ${n} ?\n\nAvant : ${c.n}  ${c.e}  (${c.carroyage})\nAprès : ${x.n}  ${x.e}  (${x.carroyage})`)) return;
      try { await Base.jeter('citerne', `Ancienne position de la ${n}`, c); await enregistrerCiterne(x); toast('Position remplacée'); afficher(); } catch (e){ echec('Position non enregistrée', e); }
    };
    if ($('#vider')) $('#vider').onclick = async () => {
      if (!confirm(`Effacer le contrôle ${annee} de la ${n}, photo comprise ? Il restera récupérable dans la corbeille.`)) return;
      try { ecrireObs(); await file; await Base.jeter('controle', `Contrôle ${annee} de la ${n}`, {controle: ctl(n), blob: await Base.lire('photos', cle(n)) || null}); await Base.oter('controles', cle(n)); await Base.oter('photos', cle(n)); controles.delete(cle(n)); rapport = null; afficher(); } catch (e){ echec('Effacement impossible', e); }
    };
    $('#fin').onclick = async () => {
      ecrireObs(); const x = k(), m = [[!await Base.lire('photos', cle(n)), '#photo', 'la photo'], [x.niveau == null, '#zniv', 'le niveau'], [x.dispo == null, '#dispo', 'la disponibilité'], [!x.observations, '#obs', 'les observations (ou RAS)']].filter(a => a[0]);
      m.forEach(a => $(a[1]).classList.add('manque'));
      if (m.length){ $(m[0][1]).scrollIntoView({block: 'center', behavior: 'smooth'}); return toast(`Il manque ${m.map(a => a[2]).join(', ')}. Ce que vous avez saisi est gardé.`, 6000); }
      if (await noter(n, {fait: true})){ navigator.vibrate?.(80); toast(`✓ ${n} contrôlée`); mem.set('onglet', 'faire'); aller('liste', true); }
    };
  },

  /* Cadrage de la carte de la fiche */
  async cadrage(n){
    const c = citernes.get(n), g = c.cadrage || {lat: c.lat, lon: c.lon, zoom: 15};
    vue(tete('Carte de la fiche', `Citerne ${n} · déplacez, zoomez`) + `<main><div class="cadre"><div id="plan"></div></div><p class="pt">Ce cadre est exactement celui de la fiche. La flèche rouge suit la citerne.</p><button class="btn clair" id="recentre">Recentrer sur la citerne</button></main><footer><button class="btn" id="ok">Garder ce cadrage</button></footer>`);
    const m = plan($('#plan'), g.lat, g.lon, g.zoom); quitter = () => m.remove();
    L.marker([c.lat, c.lon], {interactive: false, icon: L.divIcon({className: '', iconSize: [48, 22], iconAnchor: [44, 11], html: '<svg width="48" height="22"><path d="M2 7h18V1l12 10-12 10v-6H2z" fill="red"/><circle cx="42" cy="11" r="5" fill="#19a0e0" stroke="#fff" stroke-width="1.5"/></svg>'})}).addTo(m);
    $('#recentre').onclick = () => m.setView([c.lat, c.lon], 15);
    $('#ok').onclick = async () => { const x = m.getCenter(), v = {lat: x.lat, lon: x.lng, zoom: m.getZoom(), largeur: m.getSize().x}; if (!m.getBounds().contains([c.lat, c.lon])) return toast('La citerne doit rester visible dans le cadre'); try { await enregistrerCiterne({...c, cadrage: v}); toast('Cadrage enregistré'); aller('controle/' + n, true); } catch (e){ echec('Cadrage non enregistré', e); } };
  },

  /* 5. Nouvelle citerne, et modification des infos */
  async nouvelle(){ formulaire(null); },
  async citerne(n){ formulaire(citernes.get(n)); },

  /* 6. Complément */
  async complement(n){
    const c = citernes.get(n), k = ctl(n); if (!k?.fait) return aller('controle/' + n, true);
    let v = k.complement?.volume ?? 5, d = k.complement ? k.dispo : null; const ph = await Base.lire('photos', cle(n));
    vue(tete('Complément', 'Après passage pour remplir la citerne') + `<main><div class="carte"><div class="ligne" style="align-items:center">${ph ? `<img alt="" src="${url(ph)}" style="width:42%;border-radius:8px">` : ''}<div><span class="num">${n}</span><p><b>Contrôlée le ${fr(k.date)}</b></p><p class="pt">Niveau ${k.niveau}/10, ${esc(c.capacite)} m³</p></div></div></div>
      <h2>Volume complété</h2><div class="ligne"><button class="btn clair pas" id="moins" aria-label="Moins">−</button><span class="niv" id="vol" aria-live="polite"></span><button class="btn clair pas" id="plus" aria-label="Plus">+</button></div>
      <label>Date du complément<input type="date" id="date" value="${k.complement?.iso || jour()}"></label>
      <h2>Citerne disponible maintenant ?</h2><div class="ligne choix" id="dispo"><button class="btn oui">OUI</button><button class="btn non">NON</button></div>
      <div class="carte"><h2>Ajouté aux observations</h2><p id="mention"></p></div>${k.complement ? '<button class="btn danger" id="ote">Retirer ce complément</button>' : ''}</main><footer><button class="btn" id="ok">Enregistrer le complément</button></footer>`);
    const maj = () => { $('#vol').textContent = v + ' m³'; $('#mention').textContent = 'Complément effectué le ' + fr($('#date').value); $('#dispo .oui').classList.toggle('on', d === true); $('#dispo .non').classList.toggle('on', d === false); };
    $('#moins').onclick = () => { v = Math.max(1, v - 1); maj(); }; $('#plus').onclick = () => { v = Math.min(+c.capacite || 200, v + 1); maj(); }; $('#date').onchange = maj; $('#dispo .oui').onclick = () => { d = true; maj(); }; $('#dispo .non').onclick = () => { d = false; maj(); }; maj();
    $('#ok').onclick = async () => { const iso = $('#date').value; if (!iso) return toast('Indiquez la date'); if (d == null){ $('#dispo').classList.add('manque'); return toast('Indiquez si la citerne est disponible'); }
      if (await noter(n, {complement: {volume: v, iso, date: fr(iso)}, dispoAvant: k.complement ? k.dispoAvant : k.dispo, dispo: d})){ toast('Complément enregistré'); aller('recap', true); } };
    if ($('#ote')) $('#ote').onclick = async () => { if (confirm('Retirer le complément ?') && await noter(n, {complement: null, dispo: k.dispoAvant ?? k.dispo})) aller('recap', true); };
  },

  /* 7. Récapitulatif et rapport */
  async recap(){
    const l = tries(), f = l.filter(c => faite(c.numero)), oui = f.filter(c => ctl(c.numero).dispo).length, reste = l.filter(c => !faite(c.numero)), longues = f.filter(c => lignes(ctl(c.numero).observations) > (ctl(c.numero).complement ? 5 : 6)), sansPrec = l.filter(c => !precedent(c));
    const modifEnvoi = envoi && [...controles.values()].some(x => x.annee === annee && x.modif > envoi);
    vue(tete('Récapitulatif', 'Campagne avant saison ' + annee) + `<main><div class="trois"><div class="carte"><strong>${f.length}</strong>contrôlée${f.length > 1 ? 's' : ''} sur ${l.length}</div><div class="carte"><strong>${oui}</strong>disponible${oui > 1 ? 's' : ''}</div><div class="carte"><strong class="${f.length - oui ? 'ko' : ''}">${f.length - oui}</strong>non disponible${f.length - oui > 1 ? 's' : ''}</div></div>
      <div class="liste"><table><thead><tr><th>N°</th><th>Dispo</th><th>Remarques</th></tr></thead><tbody>${l.map(c => { const k = ctl(c.numero); return k?.fait ? `<tr data-n="${c.numero}"><td><b>${c.numero}</b></td><td class="${k.dispo ? '' : 'ko'}"><b>${k.dispo ? 'OUI' : 'NON'}</b></td><td>${esc(k.observations)}${k.complement ? `<br><span class="ok">Complété : ${k.complement.volume} m³ le ${k.complement.date}</span>` : k.aCompleter ? '<br><span class="ko">À compléter</span>' : ''}</td></tr>` : `<tr class="a" data-n="${c.numero}"><td><b>${c.numero}</b></td><td>…</td><td>${k ? 'Contrôle commencé' : 'À contrôler'}</td></tr>`; }).join('')}</tbody></table></div>
      <div class="carte"><h2>Rapport PowerPoint</h2><p>CIT-DFCI-${annee}.pptx</p>
      ${!modeleOk ? '<p class="ko">Importez d\'abord le rapport de référence dans les réglages.</p>' : ''}${reste.length ? `<p class="ko">Il reste à contrôler : ${reste.map(c => c.numero).join(', ')}.</p>` : ''}${longues.length ? `<p class="ko">Observations trop longues pour la fiche : ${longues.map(c => c.numero).join(', ')}.</p>` : ''}${sansPrec.length ? `<p class="pt">Sans remarque ${annee - 1}, donc absentes de la dernière page : ${sansPrec.map(c => c.numero).join(', ')}.</p>` : ''}
      ${envoi ? `<p class="${modifEnvoi ? 'ko' : 'ok'}">${modifEnvoi ? 'Modifié depuis le dernier rapport' : 'Dernier rapport'} (${quand(envoi)})</p>` : ''}<div class="barre" id="pb" hidden><i></i></div>
      <button class="btn" id="gen" ${!modeleOk || !f.length ? 'disabled' : ''}>${reste.length ? 'Rapport provisoire (' + f.length + ' fiche' + (f.length > 1 ? 's' : '') + ')' : 'Créer le rapport'}</button><div id="sortie"></div></div></main>
      <footer><button class="btn clair" id="sv">Sauvegarder mes saisies</button></footer>`);
    $$('tr[data-n]').forEach(r => r.onclick = () => { const n = +r.dataset.n; aller(faite(n) && (ctl(n).aCompleter || ctl(n).complement) ? 'complement/' + n : 'controle/' + n); });
    $('#sv').onclick = sauvegarder; $('#gen').onclick = () => creerRapport(f, reste.length > 0); if (rapport) sortieRapport();
  },

  async reglages(){
    const persiste = await navigator.storage?.persisted?.(), e = await navigator.storage?.estimate?.() || {}, av = await Base.lire('reglages', 'avantRestauration');
    vue(tete('Réglages') + `<main><div class="carte"><h2>Sauvegarde</h2><p class="${modifies().length ? 'ko' : 'ok'}">${modifies().length ? modifies().length + ' saisie(s) non sauvegardée(s)' : 'Tout est sauvegardé'}${sauve ? ` · dernière le ${quand(sauve)}` : ''}</p><button class="btn" id="sv">Sauvegarder mes saisies</button><button class="btn clair" id="rs">Restaurer une sauvegarde</button>${av ? `<button class="btn clair" id="av">Annuler la restauration du ${quand(av.date)}</button>` : ''}<button class="btn clair" data-va="corbeille">Corbeille</button></div>
      <div class="carte"><h2>Cartes hors réseau</h2><p id="ec" class="pt">Vérification…</p><div class="barre" id="bc"><i style="width:0"></i></div><button class="btn clair" id="cart">Télécharger le secteur</button></div>
      <div class="carte"><h2>Campagne</h2><label>Année du rapport<input type="number" id="an" inputmode="numeric" min="2020" max="2100" value="${annee}"></label><p class="pt">Les années précédentes sont conservées.</p></div>
      <div class="carte"><h2>Données</h2><button class="btn clair" id="x">Importer l'Excel des citernes</button><button class="btn clair" id="xe" ${citernes.size ? '' : 'disabled'}>Exporter l'Excel à jour</button><button class="btn clair" id="m">${modeleOk ? 'Remplacer le' : 'Importer le'} rapport de référence</button></div>
      <div class="carte"><h2>Téléphone</h2><p class="${persiste ? 'ok' : 'ko'}">${persiste ? '✓ Android ne peut pas effacer les données de lui-même.' : '⚠️ Stockage non protégé : installez l\'appli sur l\'écran d\'accueil, puis rouvrez-la.'}</p><p class="pt">Espace utilisé : ${((e.usage || 0) / 1048576).toFixed(0)} Mo · <span id="ver"></span></p></div></main>`);
    $('#sv').onclick = sauvegarder; $('#rs').onclick = restaurer; $('#x').onclick = importerExcel; $('#m').onclick = importerModele;
    if (av) $('#av').onclick = async () => { if (!confirm('Revenir aux données d\'avant la restauration ?')) return; try { await Base.restaurer(await Base.lireSauvegarde(av.blob)); await charger(); toast('Données d\'avant la restauration remises en place'); afficher(); } catch (x){ echec('Retour impossible', x); } };
    $('#xe').onclick = async () => { try { telecharger(await Base.ecrireXlsx(tries().map(c => { const k = ctl(c.numero); return k?.fait ? {...c, precDispo: k.dispo, precRemarque: k.observations} : c; })), `citernes-constantes-${jour()}.xlsx`); toast('Excel enregistré dans Téléchargements'); } catch (x){ echec('Export impossible', x); } };
    $('#an').onchange = async x => { const a = +x.target.value; if (!(a >= 2020 && a <= 2100)) return; annee = a; rapport = null; await Base.ecrire('reglages', 'annee', a); toast('Campagne ' + a); };
    navigator.serviceWorker?.controller?.postMessage('version');
    const etat = async () => { const c = await Base.etatCartes(tries()), ok = !c.manque.length && c.pistes; if (!$('#ec')) return; $('#ec').textContent = ok ? '✓ Secteur complet, utilisable sans réseau' : `${c.total - c.manque.length} morceaux sur ${c.total}${c.pistes ? '' : ', pistes à télécharger'}`; $('#ec').className = ok ? 'ok' : 'pt'; $('#bc i').style.width = (c.total ? (1 - c.manque.length / c.total) * 100 : 0) + '%'; $('#cart').disabled = ok; };
    $('#cart').onclick = () => telechargerCartes().then(etat); await etat();
  },

  async corbeille(){
    const k = (await Base.cles('corbeille')).sort((a, b) => b - a), v = []; for (const x of k) v.push([x, await Base.lire('corbeille', x)]);
    vue(tete('Corbeille', 'Les 60 derniers éléments remplacés ou effacés') + `<main>${v.length ? `<div class="liste">${v.map(([x, o]) => `<div class="item"><span class="txt"><b>${esc(o.libelle)}</b><small>${quand(o.ts)}</small></span><button class="lien" data-k="${x}">Remettre</button></div>`).join('')}</div>` : '<p class="pt centre">La corbeille est vide.</p>'}</main>`);
    $$('[data-k]').forEach(b => b.onclick = async () => {
      const x = +b.dataset.k, o = v.find(e => e[0] === x)[1], d = o.donnees; if (!confirm(`Remettre « ${o.libelle} » ? L'élément actuel ira dans la corbeille.`)) return;
      try {
        if (o.type === 'photo'){ const a = await Base.lire('photos', d.cle); if (a) await Base.jeter('photo', 'Photo remplacée depuis la corbeille', {cle: d.cle, blob: a}); await Base.ecrire('photos', d.cle, d.blob); const c = controles.get(d.cle); if (c){ c.modif = Date.now(); await enregistrer(c); } }
        if (o.type === 'citerne'){ const a = citernes.get(d.numero); if (a) await Base.jeter('citerne', `Infos remplacées de la ${d.numero}`, a); await enregistrerCiterne({...d}); }
        if (o.type === 'controle'){ const q = cle(d.controle.numero, d.controle.annee), a = controles.get(q); if (a) await Base.jeter('controle', `Contrôle remplacé de la ${a.numero}`, {controle: a, blob: await Base.lire('photos', q) || null}); if (d.blob) await Base.ecrire('photos', q, d.blob); d.controle.modif = Date.now(); controles.set(q, d.controle); await enregistrer(d.controle); }
        await Base.oter('corbeille', x); rapport = null; toast('Remis en place'); afficher();
      } catch (e){ echec('Impossible de remettre', e); }
    });
  }
};

/* Lignes occupées dans le cadre Observations (gras 28 points, 6 lignes, dont 1 pour la mention du complément) */
const mesure = document.createElement('canvas').getContext('2d');
function lignes(t){
  mesure.font = 'bold 28px Arial, Roboto, sans-serif'; const w = s => mesure.measureText(s).width * .93; let n = 0; if (!t?.trim()) return 0;
  for (const p of t.trim().split('\n')){ let l = ''; n++; for (const m of p.split(/\s+/)){ const x = l ? l + ' ' + m : m; if (w(x) > 715 && l){ n++; l = m; } else l = x; } } return n;
}

function formulaire(c){
  const neuve = !c, d = c ? {...c} : {}, l = (id, t, cl = '', a = '') => `<label class="${cl}">${t}<input type="text" id="f-${id}" value="${esc(d[id])}" ${a}></label>`, choix = k => `<datalist id="dl-${k}">${[...new Set(tries().map(x => x[k]).filter(Boolean))].map(x => `<option value="${esc(x)}">`).join('')}</datalist>`;
  vue(tete(neuve ? 'Nouvelle citerne' : 'Infos de la ' + c.numero) + `<main>${neuve ? '<label>Numéro peint sur la citerne<input type="text" id="f-numero" inputmode="numeric" style="font-size:44px;text-align:center;background:var(--plaque);color:#fff;font-weight:750" autocomplete="off"></label>' : ''}
    <div class="titre"><h2>Position</h2><span id="prec" class="pt">${neuve ? 'GPS en attente' : ''}</span></div><div class="champs">${l('n', 'GPS N')}${l('e', 'GPS E')}${l('carroyage', 'Carroyage DFCI', 'l')}</div><button class="btn clair" id="ici">${neuve ? 'Relever à nouveau' : 'Prendre ma position'}</button>
    <div class="champs">${l('capacite', 'Capacité (m³)', '', 'inputmode="decimal" list="dl-capacite"')}${l('type', 'Type', '', 'list="dl-type"')}${l('massif', 'Massif', '', 'list="dl-massif"')}${l('atlas', 'Atlas', '', 'inputmode="numeric" list="dl-atlas"')}${l('commune', 'Commune', 'l', 'list="dl-commune"')}${l('lieuDit', 'Lieu-dit (facultatif)')}${l('acces', "Voie d'accès")}${l('nom', 'Petit nom au-dessus du numéro (facultatif)', 'l')}</div>${['capacite', 'type', 'massif', 'atlas', 'commune'].map(choix).join('')}
    ${neuve ? '' : '<button class="btn danger" id="sup">Retirer cette citerne</button>'}</main><footer><button class="btn" id="ok">${neuve ? 'Créer et contrôler' : 'Enregistrer'}</button></footer>`);
  let auto = neuve; const poser = () => { if (!pos) return; $('#prec').textContent = `Précision ${pos.acc} m`; if (!auto) return; $('#f-n').value = Citernes.dms(pos.lat); $('#f-e').value = Citernes.dms(pos.lon); $('#f-carroyage').value = Citernes.dfci(pos.lat, pos.lon); if (pos.acc <= 8) auto = false; };
  gps(true); surPosition(poser); poser(); $('#ici').onclick = () => { if (!pos) return toast('Position GPS en attente'); auto = true; poser(); };
  for (const k of ['n', 'e']) $('#f-' + k).oninput = () => { auto = false; try { $('#f-carroyage').value = Citernes.dfci(Citernes.decimal($('#f-n').value), Citernes.decimal($('#f-e').value)); } catch {} };
  $('#ok').onclick = async () => {
    const x = {...d}; for (const k of ['carroyage', 'capacite', 'type', 'massif', 'atlas', 'commune', 'lieuDit', 'acces', 'nom']) x[k] = $('#f-' + k).value.trim(); x.capacite = +x.capacite.replace(',', '.') || x.capacite;
    if (neuve){ x.numero = +$('#f-numero').value.trim(); if (!Number.isInteger(x.numero) || x.numero <= 0) return toast('Tapez le numéro peint sur la citerne'); if (citernes.has(x.numero)){ if (confirm(`La ${x.numero} existe déjà. Ouvrir son contrôle ?`)) aller('controle/' + x.numero, true); return; } }
    try { const a = Citernes.decimal($('#f-n').value), b = Citernes.decimal($('#f-e').value); if (neuve || a !== Citernes.decimal(c.n) || b !== Citernes.decimal(c.e)){ Base.placer(x, a, b); x.cadrage = null; } } catch { return toast('Position absente ou illisible. Exemple : 43°12\'34.5"', 5000); }
    x.carroyage ||= Citernes.dfci(x.lat, x.lon); const vides = [['capacite', 'capacité'], ['type', 'type'], ['massif', 'massif'], ['commune', 'commune'], ['atlas', 'atlas'], ['acces', "voie d'accès"]].filter(([k]) => !x[k]).map(k => k[1]);
    if (vides.length && !confirm(`Vides sur la fiche : ${vides.join(', ')}.\n\nEnregistrer quand même ? Vous pourrez compléter plus tard.`)) return;
    try { if (!neuve) await Base.jeter('citerne', `Anciennes infos de la ${c.numero}`, c); await enregistrerCiterne(x); toast('Infos enregistrées'); aller('controle/' + x.numero, true); } catch (e){ echec('Infos non enregistrées', e); }
  };
  if (!neuve) $('#sup').onclick = async () => { if (!confirm(`Retirer la ${c.numero} de la tournée ? Ses contrôles sont gardés et elle reste récupérable dans la corbeille.`)) return; try { await Base.jeter('citerne', `Citerne ${c.numero} retirée`, c); await Base.oter('citernes', c.numero); citernes.delete(c.numero); rapport = null; aller('liste', true); } catch (e){ echec('Retrait impossible', e); } };
}

/* ---------- Imports ---------- */
async function importerExcel(){
  const f = await choisirFichier('#fexcel'); if (!f) return; let r;
  try { r = await Base.lireConstantes(f); } catch (e){ return echec('Import impossible', e); }
  const neuves = r.citernes.filter(c => !citernes.has(c.numero)), absentes = tries().filter(c => !r.citernes.some(x => x.numero === c.numero)), li = l => `<ul class="simple">${l.map(x => `<li>${esc(x)}</li>`).join('')}</ul>`;
  quitter?.(); quitter = null;
  vue(tete('Vérifier avant d\'importer', esc(f.name)) + `<main><div class="trois"><div class="carte"><strong>${r.citernes.length}</strong>lues</div><div class="carte"><strong>${neuves.length}</strong>nouvelles</div><div class="carte"><strong>${r.citernes.length - neuves.length}</strong>mises à jour</div></div>
    ${r.erreurs.length ? `<div class="note r"><b>Lignes non importées</b>${li(r.erreurs)}</div>` : ''}${r.avis.length ? `<div class="note"><b>À vérifier</b> (importées telles quelles)${li(r.avis)}</div>` : ''}${absentes.length ? `<div class="note"><b>Absentes du tableau, gardées :</b> ${absentes.map(c => c.numero).join(', ')}</div>` : ''}
    <div class="liste">${r.citernes.map(c => `<div class="item"><span class="num">${c.numero}</span><span class="txt"><b>${lieu(c)}</b><small>${esc(c.carroyage)} · ${esc(c.acces)} · ${esc(c.capacite)} m³</small></span></div>`).join('')}</div><p class="pt">Vos contrôles et vos photos ne sont pas touchés.</p></main><footer><button class="btn clair" id="non">Annuler</button><button class="btn" id="ok">Importer</button></footer>`);
  $('#non').onclick = afficher;
  $('#ok').onclick = async () => {
    try {
      const l = r.citernes.map(c => { const a = citernes.get(c.numero); return {...c, modif: 0, cadrage: a && a.lat === c.lat && a.lon === c.lon ? a.cadrage || null : null}; });
      for (const c of l){ const a = citernes.get(c.numero); if (a && ['n', 'e', 'carroyage', 'acces', 'type', 'capacite', 'commune', 'massif', 'lieuDit', 'nom', 'atlas'].some(k => String(a[k] ?? '') !== String(c[k] ?? ''))) await Base.jeter('citerne', `Infos de la ${c.numero} avant import`, a); }
      await Base.tx('citernes', 'readwrite', o => { l.forEach(c => o.put(c, c.numero)); }); l.forEach(c => citernes.set(c.numero, c)); rapport = null; navigator.storage?.persist?.();
      toast(`${l.length} citernes importées`); if (!modeleOk) return suite(); aller('liste', true); afficher(); if (navigator.onLine) telechargerCartes();
    } catch (e){ echec('Import impossible', e); }
  };
}
function suite(){
  vue(tete('Citernes importées') + `<main><div class="carte"><h2>2. Rapport de référence (.pptx)</h2><p class="pt">Le rapport de la dernière campagne : il fixe le format des fiches.</p><button class="btn" id="m">Importer le rapport</button></div><button class="btn clair" id="p">Plus tard</button></main>`);
  $('#m').onclick = importerModele; $('#p').onclick = () => { aller('liste', true); afficher(); if (navigator.onLine) telechargerCartes(); };
}
async function importerModele(){
  const f = await choisirFichier('#fmodele'); if (!f) return; toast('Lecture du rapport…', 60000);
  try { const m = await Citernes.modeleLeger(await f.arrayBuffer()); await Base.ecrire('reglages', 'modele', m); modeleOk = true; rapport = null; toast(`Modèle prêt (${(m.size / 1048576).toFixed(1).replace('.', ',')} Mo)`); if (citernes.size && !(await Base.etatCartes(tries())).pistes && navigator.onLine) telechargerCartes(); if (citernes.size && route()[0] === 'liste') aller('liste', true); afficher(); }
  catch (e){ echec('Ce rapport ne convient pas', e); }
}
let enTelechargement = false;
async function telechargerCartes(){
  if (enTelechargement) return toast('Téléchargement déjà en cours'); enTelechargement = true;
  try { const rate = await Base.preparerCartes(tries(), (a, b) => { toast(`Cartes : ${a} / ${b}`, 60000); const i = $('#bc i'); if (i) i.style.width = a / b * 100 + '%'; }); toast('✓ Cartes prêtes pour le hors réseau' + (rate ? ` (${rate} morceau${rate > 1 ? 'x' : ''} sur le serveur sans réponse : zone un peu floue, sans gêne)` : '')); }
  catch (e){ echec('Cartes incomplètes', e); } finally { enTelechargement = false; }
}

/* ---------- Sauvegarde ---------- */
async function sauvegarder(){
  await file; const t = Date.now(); toast('Préparation de la sauvegarde…', 60000);
  try {
    const b = await Base.sauvegarder(); await Base.lireSauvegarde(b);   // relue avant d'être annoncée
    telecharger(b, `sauvegarde-citernes-${jour()}-${heure(t).replace(':', 'h')}.zip`); sauve = t; await Base.ecrire('reglages', 'sauve', t);
    toast(`✓ Sauvegarde dans Téléchargements (${(b.size / 1048576).toFixed(1).replace('.', ',')} Mo).\nCopiez-la sur Drive ou envoyez-la-vous : si le téléphone casse, elle y est perdue aussi.`, 9000); if (['liste', 'reglages'].includes(route()[0])) afficher();
  } catch (e){ echec('Sauvegarde impossible', e); }
}
async function restaurer(){
  const f = await choisirFichier('#fsauve'); if (!f) return; let s; toast('Vérification du fichier…', 60000);
  try { s = await Base.lireSauvegarde(f); } catch (e){ return echec('Restauration impossible', e); }
  $('#toast').hidden = true; const n = l => l.filter(x => x.fait).length;
  if (!confirm(`Sauvegarde du ${quand(s.date)}\n${s.citernes.length} citernes, ${n(s.controles)} contrôles terminés, ${s.photos.length} photos\n\nElle remplacera ce qui est sur le téléphone :\n${citernes.size} citernes, ${n([...controles.values()])} contrôles terminés\n\nVous pourrez annuler dans les réglages. Continuer ?`)) return;
  try { await file; await Base.restaurer(s, citernes.size > 0); await charger(); navigator.storage?.persist?.(); toast('✓ Sauvegarde restaurée'); aller('liste', true); afficher(); } catch (e){ echec('Rien n\'a été modifié', e); }
}

/* ---------- Rapport ---------- */
async function creerRapport(f, provisoire){
  const b = $('#gen'), avis = []; b.disabled = true; $('#sortie').innerHTML = ''; $('#pb').hidden = false; await file; const t = Date.now();
  try {
    const fiches = []; for (const c of f){ const k = ctl(c.numero); fiches.push({...c, niveau: k.niveau / 10, dispo: k.dispo, date: fr(k.date), observations: k.observations, complement: k.complement, photo: await Base.lire('photos', cle(c.numero))}); }
    const sp = fiches.filter(x => !x.photo); if (sp.length) throw new Error('photo manquante : ' + sp.map(x => x.numero).join(', '));
    const blob = await Citernes.generer(await Base.lire('reglages', 'modele'), fiches, tries().map(precedent).filter(Boolean), {annee, date: fr(jour()), avertir: m => avis.push(m), progres: (i, n, num) => { b.textContent = num ? `Fiche ${num} (${i + 1} sur ${n})` : 'Assemblage…'; const x = $('#pb i'); if (x) x.style.width = i / n * 100 + '%'; }});
    rapport = {blob, nom: `CIT-DFCI-${annee}${provisoire ? '-PROVISOIRE' : ''}.pptx`, avis, provisoire, t}; if (route()[0] === 'recap') afficher();
  } catch (e){ echec('Rapport impossible', e); if (route()[0] === 'recap') afficher(); }
}
function sortieRapport(){
  const r = rapport, fic = new File([r.blob], r.nom, {type: r.blob.type}), partage = !!navigator.canShare?.({files: [fic]}), fait = async () => { if (!r.provisoire){ envoi = r.t; await Base.ecrire('reglages', 'envoi', envoi); } };
  $('#sortie').innerHTML = `<p class="ok">✓ ${esc(r.nom)} prêt (${(r.blob.size / 1048576).toFixed(1).replace('.', ',')} Mo)</p>${r.avis.map(a => `<p class="ko">${esc(a)}</p>`).join('')}<div class="ligne" style="margin-top:8px">${partage ? '<button class="btn" id="part">Envoyer</button>' : ''}<button class="btn ${partage ? 'clair' : ''}" id="tel">Télécharger</button></div>${partage ? '' : '<p class="pt">Ce navigateur ne sait pas joindre un .pptx directement : téléchargez-le, puis joignez-le depuis Gmail ou Drive (dossier Téléchargements).</p>'}`;
  $('#tel').onclick = async () => { telecharger(r.blob, r.nom); await fait(); toast('✓ Rapport dans Téléchargements'); };
  if (partage) $('#part').onclick = async () => { try { await navigator.share({files: [fic], title: r.nom}); await fait(); } catch (e){ if (e.name !== 'AbortError'){ telecharger(r.blob, r.nom); await fait(); toast('Partage refusé par le téléphone : rapport enregistré dans Téléchargements, joignez-le à votre mail.', 8000); } } };
}

/* ---------- Démarrage ---------- */
async function charger(){
  const [c, k, a, s, m, v] = await Promise.all([Base.tous('citernes'), Base.tous('controles'), Base.lire('reglages', 'annee'), Base.lire('reglages', 'sauve'), Base.lire('reglages', 'modele'), Base.lire('reglages', 'envoi')]);
  citernes = new Map(c.map(x => [x.numero, x])); controles = new Map(k.map(x => [cle(x.numero, x.annee), x])); sauve = s || 0; modeleOk = !!m; envoi = v || null; rapport = null;
  const d = new Date(); annee = a || d.getFullYear() + (d.getMonth() >= 8 ? 1 : 0);   // à partir de septembre, on prépare la campagne suivante
}
document.addEventListener('visibilitychange', () => { if (document.hidden){ $('#obs')?.onblur?.(); arretGps(); if (camFin) fermerCam(null); } else { const r = route()[0]; if (citernes.size) gps(['aller', 'controle', 'nouvelle', 'carte'].includes(r)); veille = null; eveil(['aller', 'controle', 'nouvelle', 'carte'].includes(r)); } });
addEventListener('pagehide', () => $('#obs')?.onblur?.());
async function hors(){
  if (!('serviceWorker' in navigator)) return;
  try {
    let premiere = !navigator.serviceWorker.controller; const r = await navigator.serviceWorker.register('sw.js', {updateViaCache: 'none'});
    const pret = w => { if (!w || !navigator.serviceWorker.controller) return; attente = w; if (route()[0] === 'liste') afficher(); };
    pret(r.waiting); r.addEventListener('updatefound', () => { const w = r.installing; w.addEventListener('statechange', () => w.state === 'installed' && pret(w)); });
    navigator.serviceWorker.addEventListener('controllerchange', () => { if (premiere){ premiere = false; return; } location.reload(); });
    navigator.serviceWorker.addEventListener('message', e => { if (e.data.version && $('#ver')) $('#ver').textContent = 'version ' + e.data.version; });
  } catch { toast('⚠️ Ouverture hors réseau non activée', 6000); }
}
(async () => {
  try { await Base.ouvrir(); await charger(); } catch (e){ vue('<main></main>'); return alerte('Stockage du téléphone inaccessible : ' + (e?.message || e) + '. Fermez la navigation privée et rouvrez l\'appli.'); }
  if (!location.hash && mem.get('route')) history.replaceState(null, '', mem.get('route'));   // reprise là où vous étiez
  await afficher(); hors(); if (citernes.size) navigator.storage?.persist?.();
})();
})();
