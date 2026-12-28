/* Animation d'ouverture. Dans un fichier à part, car la page interdit le code écrit en ligne.
   Chargé dans <head> : la décision est prise avant le premier affichage, donc sans flash.
   Elle joue à une vraie ouverture. Pas au réveil (la page est encore là), ni après un crash, une recharge,
   une reprise en pleine saisie, en plein soleil ou si le téléphone demande moins d'animations. */
(() => {
  const h = document.documentElement, lire = k => { try { return localStorage.getItem('citernes.' + k); } catch { return null; } }, poser = (k, v) => { try { localStorage.setItem('citernes.' + k, v); } catch {} };
  let dejaVue = false; try { dejaVue = !!sessionStorage.getItem('citernes.intro'); sessionStorage.setItem('citernes.intro', '1'); } catch {}
  const crash = lire('ouvert') === '1';   // l'appli était à l'écran et n'a pas eu le temps de se refermer
  poser('ouvert', '1');
  document.addEventListener('visibilitychange', () => poser('ouvert', document.hidden ? '0' : '1')); addEventListener('pagehide', () => poser('ouvert', '0'));
  const enCours = /^#\/(controle|aller|complement|nouvelle|citerne|cadrage)/.test(location.hash || lire('route') || '');
  if (dejaVue || crash || enCours || lire('soleil') === '1' || matchMedia('(prefers-reduced-motion: reduce)').matches){ h.classList.add('sans-intro'); return; }
  h.classList.add('avec-intro'); const n = parseFloat(lire('niveau')); if (n >= 0) h.style.setProperty('--niveau0', n * 100 + '%');
  let ok = false, appui = false;
  const fin = () => {
    if (ok) return; ok = true; const i = document.getElementById('intro'), t = Date.now(); h.classList.remove('avec-intro');
    document.dispatchEvent(new Event('intro-finie')); if (!i) return h.classList.add('sans-intro');
    i.classList.add('rc-fin', 'rc-sortie');   // fondu ; l'écran, invisible, retient encore l'appui pour qu'aucun bouton ne le reçoive
    const retirer = () => { if (Date.now() - t < 350 || appui && Date.now() - t < 3000) return setTimeout(retirer, 50); i.remove(); }; retirer();
  };
  const leve = () => setTimeout(() => { appui = false; }, 80);
  document.addEventListener('pointerdown', e => { if (e.target.closest?.('#intro')){ appui = true; fin(); } }, true);
  document.addEventListener('pointerup', leve, true); document.addEventListener('pointercancel', leve, true);
  document.addEventListener('keydown', fin); document.addEventListener('animationend', e => { if (e.animationName === 'rc-hublot') fin(); });
  setTimeout(fin, 4000);   // quoi qu'il arrive, l'appli apparaît
})();
