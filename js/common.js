// Partagé par toutes les pages : connexion temps réel, thème, style, titres.
import { spiderTitle } from './spider.js';
import { balatroTitle } from './balatro.js';

const listeners = {};
export const store = { state: null, status: null, style: null };
// ?style=spider force un style sur une page (aperçus de l'accueil).
const FORCED = new URLSearchParams(location.search).get('style');

// ?f=v : format vertical 1080×1920 (Twitch sur téléphone, TikTok). Les éléments évitent les zones
// couvertes par les applis (haut : nom de la chaîne ; bas : commentaires ; droite : boutons TikTok).
// Les placements à la souris et les images sont gardés à part (page « coin-v », « alerts-coin-v »...).
export const VERTICAL = new URLSearchParams(location.search).get('f') === 'v';
export const SW = VERTICAL ? 1080 : 1920;
export const SH = VERTICAL ? 1920 : 1080;
export const pageKey = (page) => (VERTICAL ? `${page}-v` : page);
if (VERTICAL) document.documentElement.dataset.format = 'v';

export function on(evt, fn) { (listeners[evt] ||= []).push(fn); }
function emit(evt, data) { (listeners[evt] || []).forEach((f) => f(data)); }

// Événements du serveur. Toutes les pages d'un navigateur partagent une seule connexion /events
// (voir events-worker.js) ; sans SharedWorker, chaque page ouvre la sienne.
const EVENTS = ['state', 'status', 'chat', 'clear', 'alert', 'music', 'live', 'lol', 'ggst', 'obs'];
// own : la page ouvre sa propre connexion (dock OBS : une seule page, navigateur intégré).
export function events(handler, { own = false } = {}) {
  let direct = false;
  const fallback = () => {
    if (direct) return;
    direct = true;
    const src = new EventSource('/events');
    for (const evt of EVENTS) src.addEventListener(evt, (e) => handler(evt, e.data));
  };
  if (own || typeof SharedWorker !== 'function') return fallback();
  try {
    // ?v= : à augmenter quand events-worker.js change, sinon le navigateur garde l'ancien tant qu'une page est ouverte
    const w = new SharedWorker('./events-worker.js?v=4', { name: 'overlay-events-4' });
    w.onerror = fallback;
    let heard = false;
    let wstate = -1; // état de la connexion du worker (-1 : le worker n'a jamais répondu)
    w.port.onmessage = ({ data: [evt, data] }) => {
      if (evt === '_st') { wstate = data; return; }
      heard = true;
      if (!direct) handler(evt, data);
    };
    w.port.start();
    w.port.postMessage('hello');
    // Certains navigateurs intégrés créent le worker mais il ne transmet rien : la page ouvre alors sa
    // propre connexion. Mais seulement si le worker est vraiment muet ou ouvert sans rien transmettre :
    // quand beaucoup de pages se chargent d'un coup (OBS), sa connexion attend son tour (6 au plus par
    // site) ; passer chacune en connexion directe prendrait toutes les places et bloquerait tout.
    let tries = 0;
    const check = () => {
      if (heard || direct) return;
      tries++;
      // Le worker répond : sa connexion attend son tour ou se rouvre, on patiente (jamais de connexion directe)
      if (wstate !== -1) { w.port.postMessage(wstate === 1 ? 'reopen' : 'status'); wstate = -1; tries = 0; setTimeout(check, 5000); return; }
      // Muet depuis 30 s alors que le serveur répond : worker cassé (navigateur intégré), connexion directe
      if (tries < 6) { w.port.postMessage('status'); setTimeout(check, 5000); return; }
      fetch('/api/state').then((r) => { if (r.ok && !heard) { w.port.postMessage('bye'); fallback(); } }, () => setTimeout(check, 5000));
    };
    w.port.postMessage('status');
    setTimeout(check, 5000);
    addEventListener('pagehide', () => w.port.postMessage('bye'));
    // Page restaurée par le bouton Précédent : elle se réinscrit.
    addEventListener('pageshow', (e) => { if (e.persisted) w.port.postMessage('hello'); });
  } catch {
    fallback();
  }
}

// Une page peut retarder son rechargement (alertes en cours d'affichage ou en attente) :
// il a lieu dès que holdReload() renvoie false.
let holdFn = () => false;
let reloadWait = null;
export function holdReload(fn) { holdFn = fn; }
function reloadWhenFree() {
  if (reloadWait) return;
  const go = () => { if (holdFn()) reloadWait = setTimeout(go, 1000); else location.reload(); };
  go();
}

export function connect({ reloadOnStyle = true, own = false } = {}) {
  // Signal de vie : le serveur recharge les sources OBS restées sur une page d'erreur
  // s=1 : la page a reçu l'état du serveur (diagnostic des sources OBS restées vides)
  const ping = () => fetch(`/api/alive?u=${encodeURIComponent(location.pathname + location.search)}&s=${store.state ? 1 : 0}`).catch(() => {});
  ping();
  setInterval(ping, 20000);
  events((evt, raw) => {
    const d = JSON.parse(raw);
    if (evt === 'state') {
      const style = FORCED || d.style || 'persona';
      // Les pages d'overlay se reconstruisent entièrement quand le style change,
      // et se rechargent quand les fichiers de l'overlay ont été modifiés (mise à jour).
      if (reloadWait) return; // rechargement déjà prévu
      if (store.style && style !== store.style && reloadOnStyle) { reloadWhenFree(); return; }
      if (store.state?.build && d.build && d.build !== store.state.build && reloadOnStyle) { reloadWhenFree(); return; }
      store.style = style;
      document.documentElement.dataset.style = style;
      store.state = d;
      store.status = d.status;
      applyTheme(FORCED ? d.themes?.[FORCED] || d.theme : d.theme, d.motion);
    }
    if (evt === 'status') store.status = d;
    emit(evt, d);
  }, { own });
}

export async function api(path, data) {
  const r = await fetch(`/api/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data || {}) });
  return r.json();
}

// ---------- Couleurs ----------
function hexToRgb(hex) {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.replace(/./g, '$&$&') : h, 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}
export function luminance(hex) {
  const [r, g, b] = hexToRgb(hex).map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

let themed = false;
export function applyTheme(t, motion = 1) {
  if (!t) return;
  const root = document.documentElement;
  const s = root.style;
  // Première application : pas de fondu depuis les couleurs par défaut (sinon flash).
  if (!themed) {
    themed = true;
    root.classList.add('no-trans');
    requestAnimationFrame(() => requestAnimationFrame(() => root.classList.remove('no-trans')));
  }
  s.setProperty('--c-main', t.main);
  s.setProperty('--c-dark', t.dark);
  s.setProperty('--c-light', t.light);
  s.setProperty('--c-accent', t.accent);
  s.setProperty('--c-on-main', luminance(t.main) > 0.4 ? t.dark : t.light);
  s.setProperty('--c-on-accent', luminance(t.accent) > 0.4 ? t.dark : t.light);
  s.setProperty('--speed', String(1 / Math.max(0.2, motion || 1)));
}

// ---------- Hasard reproductible ----------
function hash(str) {
  let h = 1779033703 ^ str.length;
  for (let i = 0; i < str.length; i++) { h = Math.imul(h ^ str.charCodeAt(i), 3432918353); h = (h << 13) | (h >>> 19); }
  return h >>> 0;
}
export function rng(seed = Math.random() * 1e9) {
  let a = typeof seed === 'string' ? hash(seed) : seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
export const pickR = (r, arr) => arr[Math.floor(r() * arr.length)];

export function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text != null) e.textContent = text;
  return e;
}

// ---------- Lettres découpées façon lettre anonyme ----------
const FONTS = ['fa', 'fb', 'fc', 'fd', 'fe', 'ff'];
const SKINS = ['sk-l', 'sk-d', 'sk-m', 'sk-l', 'sk-d', 'sk-o', 'sk-l'];
const CUTS = ['cut1', 'cut2', 'cut3', 'cut4'];

function styleLetter(l, r, prevSkin, first) {
  let skin;
  do { skin = pickR(r, SKINS); } while (skin === prevSkin);
  l.className = `rl ${pickR(r, FONTS)} ${skin} ${pickR(r, CUTS)}${first ? ' big' : ''}${r() < 0.22 ? ' lc' : ''}`;
  l.style.setProperty('--r', `${(r() * 16 - 8).toFixed(1)}deg`);
  l.style.setProperty('--s', (0.86 + r() * 0.3).toFixed(2));
  l.style.setProperty('--y', `${((r() - 0.5) * 0.16).toFixed(2)}em`);
  return skin;
}

export function ransom(text, { seed = text, pop = true, delay = 0 } = {}) {
  const r = rng(String(seed));
  const root = el('span', 'ransom');
  let i = 0;
  let prev = '';
  for (const part of String(text).split(/(\s+)/)) {
    if (!part) continue;
    if (/^\s+$/.test(part)) { root.append(el('span', 'rsp')); continue; }
    const w = el('span', 'rw');
    for (const ch of part) {
      const l = el('span', '', ch);
      prev = styleLetter(l, r, prev, i === 0);
      l.style.setProperty('--i', i);
      l.style.setProperty('--d', `${delay}ms`);
      w.append(l);
      i++;
    }
    root.append(w);
  }
  if (pop) root.classList.add('pop');
  return root;
}

// Titre décoratif selon le style actif.
export function fancyTitle(text, opts = {}) {
  if (store.style === 'spider') return spiderTitle(text, opts);
  if (store.style === 'balatro') return balatroTitle(text, opts);
  return ransom(text, opts);
}

// Fait « clignoter » une lettre de temps en temps en changeant son style.
export function jitter(root, every = 700) {
  const r = rng();
  const id = setInterval(() => {
    const letters = root.querySelectorAll('.rl');
    if (!letters.length || document.hidden) return;
    const l = letters[Math.floor(r() * letters.length)];
    // Seuls la couleur, la découpe et l'angle changent : la police et la taille
    // restent, pour que la lettre garde sa place et ne pousse pas les autres.
    const skin = [...l.classList].find((c) => c.startsWith('sk-'));
    const cut = [...l.classList].find((c) => c.startsWith('cut'));
    let nextSkin;
    do { nextSkin = pickR(r, SKINS); } while (nextSkin === skin);
    l.classList.replace(skin, nextSkin);
    l.classList.replace(cut, pickR(r, CUTS));
    l.style.setProperty('--r', `${(r() * 16 - 8).toFixed(1)}deg`);
    l.style.setProperty('--s', (0.9 + r() * 0.2).toFixed(2));
    l.classList.add('flick', 'settled');
    setTimeout(() => l.classList.remove('flick'), 300);
  }, every);
  return () => clearInterval(id);
}

// ---------- Formes ----------
export function starSVG({ spikes = 14, inner = 0.6, seed = 'star', cls = '' } = {}) {
  const r = rng(seed);
  const pts = [];
  for (let i = 0; i < spikes * 2; i++) {
    const a = (Math.PI * i) / spikes - Math.PI / 2;
    const rad = i % 2 ? 100 * inner * (0.85 + r() * 0.3) : 100 * (0.8 + r() * 0.2);
    pts.push(`${(100 + Math.cos(a) * rad).toFixed(1)},${(100 + Math.sin(a) * rad).toFixed(1)}`);
  }
  const svg = `<svg class="${cls}" viewBox="0 0 200 200" aria-hidden="true"><polygon points="${pts.join(' ')}"/></svg>`;
  const t = document.createElement('template');
  t.innerHTML = svg;
  return t.content.firstElementChild;
}

// Étoile vivante : même forme au repos que starSVG, mais des pulsations naissent à un endroit
// du contour. Les pointes proches s'allongent selon la puissance, et l'onde s'élargit en
// s'éteignant. svg.pulse(puissance, angle?) en déclenche une à la main (ex. sur le beat).
// zone : angles à l'écran (radians, 0 = droite, -π/2 = haut) d'où partent les pulsations,
// rotation CSS de l'étoile comprise, pour viser la partie qui n'est pas cachée.
// force : allongement des pointes à pleine puissance (0.4 = +40 %).
// life : durée d'une pulsation en ms, retour à la forme d'origine compris.
export function pulseStar({ spikes = 14, inner = 0.6, seed = 'star', cls = '', every = [500, 1400], zone = null, force = 0.4, life = 750 } = {}) {
  const svg = starSVG({ spikes, inner, seed, cls });
  svg.style.overflow = 'visible';
  const poly = svg.firstElementChild;
  const r = rng(seed);
  const base = [];
  for (let i = 0; i < spikes * 2; i++) {
    const a = (Math.PI * i) / spikes - Math.PI / 2;
    const rad = i % 2 ? 100 * inner * (0.85 + r() * 0.3) : 100 * (0.8 + r() * 0.2);
    base.push({ a, rad, out: !(i % 2) });
  }
  // Un creux tiré trop loin du centre aplatit les pointes voisines (le contour paraît cassé) :
  // chaque creux reste nettement en retrait de ses deux pointes.
  base.forEach((v, i) => {
    if (v.out) return;
    const n = base.length;
    v.rad = Math.min(v.rad, 0.8 * Math.min(base[i - 1].rad, base[(i + 1) % n].rad));
  });
  const pr = rng(seed + 'pulse');
  const LIFE = life;
  const pulses = [];
  let next = 0;
  const pickAngle = () => {
    if (!zone) return pr() * Math.PI * 2;
    const rot = (parseFloat(getComputedStyle(svg).rotate) || 0) * Math.PI / 180;
    return zone[0] + pr() * (zone[1] - zone[0]) - rot;
  };
  svg.pulse = (p = 0.45 + pr() * 0.55, at = pickAngle()) => pulses.push({ at, p, t0: performance.now() });

  const frame = (now) => {
    requestAnimationFrame(frame);
    if (document.hidden || !svg.isConnected || !svg.getClientRects().length) return;
    if (now > next) { svg.pulse(); next = now + every[0] + pr() * (every[1] - every[0]); }
    while (pulses.length && now - pulses[0].t0 > LIFE) pulses.shift();
    const pts = base.map(({ a, rad, out }) => {
      let d = 0, twist = 0;
      for (const q of pulses) {
        const age = (now - q.t0) / LIFE;
        const env = age < 0.08 ? age / 0.08 : (1 - (age - 0.08) / 0.92) ** 3; // attaque sèche, retour rapide
        const width = 0.3 + age * 1.1; // l'onde s'étale autour de son point de départ
        let dist = Math.atan2(Math.sin(a - q.at), Math.cos(a - q.at));
        const k = q.p * env * Math.exp(-((dist / width) ** 2));
        d += k;
        twist += k * Math.sign(dist) * 0.08; // les pointes s'écartent du centre de l'impulsion
      }
      d = Math.min(d, 1.8);
      const rr = rad * (out ? 1 + force * d : 1 - 0.35 * force * d);
      const aa = a + twist;
      return `${(100 + Math.cos(aa) * rr).toFixed(1)},${(100 + Math.sin(aa) * rr).toFixed(1)}`;
    });
    poly.setAttribute('points', pts.join(' '));
  };
  requestAnimationFrame(frame);
  return svg;
}

export function shard(r) {
  const p = () => `${Math.round(r() * 100)}% ${Math.round(r() * 100)}%`;
  return `polygon(${p()}, ${p()}, ${p()})`;
}

// Garde une scène 1920x1080 à l'échelle de la fenêtre.
export function fitStage(stage) {
  const f = () => {
    const s = Math.min(innerWidth / SW, innerHeight / SH);
    stage.style.transform = `translate(-50%, -50%) scale(${s})`;
  };
  f();
  addEventListener('resize', f);
}

// ---------- Icônes de rôle ----------
export const BADGES = {
  broadcaster: '<svg viewBox="0 0 24 24"><path d="M2 7l5 4 5-7 5 7 5-4-2 12H4z"/></svg>',
  moderator: '<svg viewBox="0 0 24 24"><path d="M20 2l2 2-9.5 9.5 2 2-1.5 1.5-2-2L7 19l1 1-2 2-4-4 2-2 1 1 4-4-2-2L8.5 9.5l2 2z"/></svg>',
  vip: '<svg viewBox="0 0 24 24"><path d="M6 3h12l4 6-10 12L2 9z"/></svg>',
  subscriber: '<svg viewBox="0 0 24 24"><path d="M12 1l3.2 7 7.6.7-5.8 5 1.8 7.5L12 17.3 5.2 21.2 7 13.7l-5.8-5L8.8 8z"/></svg>',
  founder: '<svg viewBox="0 0 24 24"><path d="M12 1l3.2 7 7.6.7-5.8 5 1.8 7.5L12 17.3 5.2 21.2 7 13.7l-5.8-5L8.8 8z"/></svg>',
  artist: '<svg viewBox="0 0 24 24"><path d="M3 21c3 0 5-2 5-4.5S6.5 13 5 14c-1.6 1-1 4-2 7zM21 3L9.5 12.5l2 2z"/></svg>',
};

// ---------- Images ajoutées aux overlays ----------
// state.images[page] = [{ id, file }]. Chaque image devient un élément data-el="img-<id>"
// que l'on peut déplacer, redimensionner et cacher comme les autres (à appeler avant toggles()).
export function userImages(stage, page) {
  page = pageKey(page);
  const wrap = el('div', 'user-images');
  let key = '';
  on('state', (st) => {
    if (!wrap.isConnected) stage.append(wrap); // la page a pu reconstruire sa scène
    const list = st.images?.[page] || [];
    const k = JSON.stringify(list);
    if (k === key) return;
    key = k;
    wrap.replaceChildren(...list.map((im) => {
      const img = el('img', 'uimg');
      img.src = `/images/${encodeURIComponent(im.file)}`;
      img.dataset.el = `img-${im.id}`;
      img.draggable = false;
      return img;
    }));
  });
}

// ---------- Éléments affichables / masquables / déplaçables ----------
// Les éléments marqués data-el="clé" se cachent selon state.hidden[page][clé]
// et se décalent / redimensionnent / tournent selon state.moves[page][clé] = { x, y, s, r } (r en degrés).
// w / h (px, avant l'échelle s) : largeur / hauteur imposées par les poignées des côtés.
// Avec ?edit=1 (aperçu du panneau) : glisser pour déplacer, poignée du coin pour redimensionner,
// poignées des côtés pour élargir ou allonger (double-clic : taille d'origine),
// poignée ronde du haut pour tourner (Maj : par pas de 15°), double-clic pour cacher ou réafficher.
// hide: false = pas de double-clic pour cacher (alertes : on ne veut pas les faire disparaître par erreur).
// Échelle donnée par la propriété CSS scale (pas par transform) : 1 si aucune
const indScale = (n) => (n && parseFloat(getComputedStyle(n).scale)) || 1;

export function toggles(page, { hide = true } = {}) {
  page = pageKey(page);
  const edit = new URLSearchParams(location.search).has('edit');
  if (edit) { document.documentElement.classList.add('editing'); undoKeys(); }
  // Lus par la carte « Éléments » du panneau pour lister ce qu'on peut afficher / cacher
  document.documentElement.dataset.elPage = page;
  if (hide) document.documentElement.dataset.elHide = '1';
  const moveOf = (key) => store.state?.moves?.[page]?.[key] || null;
  // Rotation autour du centre de l'élément, quel que soit son transform-origin (souvent un bord ou un coin
  // dans les styles) : on se place au centre, on tourne, puis on revient. Les % de translate() se rapportent
  // à la taille de l'élément, donc le pivot reste au centre même si son contenu change de taille.
  const spin = (n, r) => {
    if (!r) return '';
    const w = n.offsetWidth;
    const h = n.offsetHeight;
    if (!w || !h) return ` rotate(${r}deg)`;
    const [ox, oy] = getComputedStyle(n).transformOrigin.split(' ').map(parseFloat);
    const px = 50 - (ox / w) * 100;
    const py = 50 - (oy / h) * 100;
    if (Math.abs(px) < 0.01 && Math.abs(py) < 0.01) return ` rotate(${r}deg)`;
    return ` translate(${px.toFixed(3)}%, ${py.toFixed(3)}%) rotate(${r}deg) translate(${(-px).toFixed(3)}%, ${(-py).toFixed(3)}%)`;
  };
  const place = (n, m) => {
    // Largeur / hauteur imposées : la classe el-w / el-h permet à chaque widget d'adapter son contenu
    n.style.width = m?.w ? `${m.w}px` : '';
    n.style.minHeight = m?.h ? `${m.h}px` : '';
    n.classList.toggle('el-w', !!m?.w);
    n.classList.toggle('el-h', !!m?.h);
    n.style.transform = m && (m.x || m.y || (m.s && m.s !== 1) || m.r)
      ? `translate(${m.x || 0}px, ${m.y || 0}px) scale(${m.s || 1})${spin(n, m.r)}` : '';
  };
  let dragging = null;
  let nudge = null; // déplacement aux flèches en cours
  const apply = () => {
    const h = store.state?.hidden?.[page] || {};
    document.querySelectorAll('[data-el]').forEach((n) => {
      n.classList.toggle('is-off', !!h[n.dataset.el]);
      const busy = (dragging && dragging.key === n.dataset.el) || (nudge && nudge.key === n.dataset.el);
      if (!busy) place(n, moveOf(n.dataset.el));
    });
  };
  on('state', apply);
  if (!edit) return apply;

  const snap = (m) => {
    const wh = {};
    if (m.w) wh.w = Math.round(m.w);
    if (m.h) wh.h = Math.round(m.h);
    return { x: Math.round(m.x), y: Math.round(m.y), s: Math.round(m.s * 100) / 100, r: m.r || 0, ...wh };
  };
  // Échelle de la page (la scène 1920x1080 est réduite à la taille de la fenêtre)
  const pageScale = () => {
    const st = document.querySelector('.stage');
    return st ? st.getBoundingClientRect().width / SW : 1;
  };
  const all = (key) => document.querySelectorAll(`[data-el="${key}"]`);

  // Sélection : un clic sur un élément l'entoure et affiche 4 poignées de redimensionnement.
  // Il faut le sélectionner avant de pouvoir le déplacer.
  const box = document.createElement('div');
  box.className = 'el-select';
  const handles = ['nw', 'ne', 'sw', 'se'].map((c) => {
    const h = document.createElement('i');
    h.className = `el-handle ${c}`;
    box.append(h);
    return h;
  });
  // Poignées des côtés : largeur (e, w) ou hauteur (n, s) seule
  const sides = ['n', 's', 'e', 'w'].map((c) => {
    const h = document.createElement('i');
    h.className = `el-handle side ${c}`;
    h.title = 'Étirer (double-clic : taille d’origine)';
    box.append(h);
    return h;
  });
  // Poignée de rotation, au-dessus du cadre
  const rotHandle = document.createElement('i');
  rotHandle.className = 'el-handle rot';
  rotHandle.title = 'Tourner (Maj : pas de 15°, double-clic : remettre droit)';
  box.append(rotHandle);
  document.body.append(box);
  let selected = null;
  const showBox = () => {
    const n = selected && document.querySelector(`[data-el="${selected}"]`);
    if (!n || n.classList.contains('is-off')) { box.style.display = 'none'; return; }
    const r = n.getBoundingClientRect();
    Object.assign(box.style, { display: 'block', left: `${r.left}px`, top: `${r.top}px`, width: `${r.width}px`, height: `${r.height}px` });
  };
  const select = (key) => {
    selected = key;
    document.querySelectorAll('[data-el]').forEach((n) => n.classList.toggle('is-selected', !!key && n.dataset.el === key));
    showBox();
  };
  on('state', () => requestAnimationFrame(showBox));
  addEventListener('resize', showBox);
  setInterval(showBox, 500); // suit les éléments animés
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape') select(null); });

  // Flèches : déplacer l'élément sélectionné de 1 px de la scène (Maj : 10 px).
  // Affiché tout de suite, enregistré quand on lâche les touches (un seul pas d'annulation).
  const DIRS = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] };
  document.addEventListener('keydown', (e) => {
    const dir = DIRS[e.key];
    if (!dir || !selected || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.target.matches?.('input, textarea, select, [contenteditable]')) return;
    e.preventDefault();
    const step = e.shiftKey ? 10 : 1;
    if (!nudge) {
      const m = moveOf(selected) || {};
      nudge = { key: selected, m: { ...m, x: m.x || 0, y: m.y || 0, s: m.s || 1, r: m.r || 0 } };
    }
    const ind = indScale(document.querySelector(`[data-el="${nudge.key}"]`));
    nudge.m.x += (dir[0] * step) / ind;
    nudge.m.y += (dir[1] * step) / ind;
    all(nudge.key).forEach((n) => place(n, nudge.m));
    showBox();
    clearTimeout(nudge.t);
    nudge.t = setTimeout(() => {
      const { key, m } = nudge;
      nudge = null;
      api('state', { moves: { [page]: { [key]: m } } });
    }, 300);
  });

  // ---------- Magnétisme : aligne sur les bords / centres des autres éléments et de l'écran ----------
  // Maintenir Alt pendant le déplacement pour l'ignorer.
  const SNAP = 10; // distance d'accroche, en px de la scène
  const guideX = document.createElement('div');
  const guideY = document.createElement('div');
  guideX.className = 'el-guide x';
  guideY.className = 'el-guide y';
  document.body.append(guideX, guideY);
  const hideGuides = () => { guideX.style.display = 'none'; guideY.style.display = 'none'; };
  // Repère de la scène : origine et échelle à l'écran
  const frameRect = () => {
    const st = document.querySelector('.stage');
    const r = st ? st.getBoundingClientRect() : { left: 0, top: 0, width: innerWidth, height: innerHeight };
    return { left: r.left, top: r.top, k: st ? r.width / SW : 1, w: st ? SW : innerWidth, h: st ? SH : innerHeight };
  };
  function snapTargets(key, F) {
    const xs = [0, F.w / 2, F.w];
    const ys = [0, F.h / 2, F.h];
    const mine = [...all(key)];
    document.querySelectorAll('[data-el]').forEach((o) => {
      if (o.dataset.el === key || o.classList.contains('is-off') || mine.some((m) => m.contains(o) || o.contains(m))) return;
      const r = o.getBoundingClientRect();
      if (!r.width || !r.height) return;
      const l = (r.left - F.left) / F.k;
      const t = (r.top - F.top) / F.k;
      const w = r.width / F.k;
      const h = r.height / F.k;
      xs.push(l, l + w / 2, l + w);
      ys.push(t, t + h / 2, t + h);
    });
    return { xs, ys };
  }
  function snapDelta(d, dx, dy) {
    const best = (edges, targets) => {
      let pick = null;
      for (const e of edges) for (const t of targets) {
        const diff = t - e;
        if (Math.abs(diff) <= SNAP && (!pick || Math.abs(diff) < Math.abs(pick.diff))) pick = { diff, line: t };
      }
      return pick;
    };
    const r = d.r0;
    const bx = best([r.l + dx, r.l + r.w / 2 + dx, r.l + r.w + dx], d.targets.xs);
    const by = best([r.t + dy, r.t + r.h / 2 + dy, r.t + r.h + dy], d.targets.ys);
    const F = d.F;
    guideX.style.display = bx ? 'block' : 'none';
    guideY.style.display = by ? 'block' : 'none';
    if (bx) guideX.style.left = `${F.left + bx.line * F.k}px`;
    if (by) guideY.style.top = `${F.top + by.line * F.k}px`;
    return { x: bx ? bx.diff : 0, y: by ? by.diff : 0 };
  }

  // Coin opposé à la poignée tirée : il reste fixe pendant le redimensionnement
  const OPP = { nw: [1, 1], ne: [0, 1], sw: [1, 0], se: [0, 0], n: [0.5, 1], s: [0.5, 0], e: [0, 0.5], w: [1, 0.5] };
  const cornerOf = (r, c) => [r.left + r.width * OPP[c][0], r.top + r.height * OPP[c][1]];

  const start = (e, n, mode, corner = 'se') => {
    const m = moveOf(n.dataset.el) || { x: 0, y: 0, s: 1 };
    const r = n.getBoundingClientRect();
    const anchor = cornerOf(r, corner);
    const F = frameRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    dragging = {
      key: n.dataset.el, mode, corner, anchor, node: n, sx: e.clientX, sy: e.clientY, cx, cy,
      d0: Math.hypot(e.clientX - anchor[0], e.clientY - anchor[1]) || 1,
      m0: { ...m, x: m.x || 0, y: m.y || 0, s: m.s || 1, r: m.r || 0 }, moved: false, cur: null,
      // Échelle propre de l'élément (propriété CSS scale, ex. taille des alertes) : elle agrandit aussi
      // le décalage, on la retire pour que l'élément suive exactement le pointeur
      ind: indScale(n),
      w0: n.offsetWidth, h0: n.offsetHeight,
      a0: Math.atan2(e.clientY - cy, e.clientX - cx),
      F, r0: { l: (r.left - F.left) / F.k, t: (r.top - F.top) / F.k, w: r.width / F.k, h: r.height / F.k },
      targets: mode === 'move' ? snapTargets(n.dataset.el, F) : null,
    };
    e.preventDefault();
    e.stopPropagation();
  };
  document.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    if (e.target === rotHandle && selected) return start(e, document.querySelector(`[data-el="${selected}"]`), 'rotate');
    if (sides.includes(e.target) && selected) return start(e, document.querySelector(`[data-el="${selected}"]`), 'stretch', e.target.classList[2]);
    if (handles.includes(e.target) && selected) return start(e, document.querySelector(`[data-el="${selected}"]`), 'resize', e.target.classList[1]);
    const n = e.target.closest('[data-el]');
    if (!n || n.classList.contains('is-off')) return select(null);
    // Premier clic : sélectionne seulement. On ne déplace qu'un élément déjà sélectionné.
    if (n.dataset.el !== selected) { e.preventDefault(); e.stopPropagation(); return select(n.dataset.el); }
    start(e, n, 'move');
  }, true);
  document.addEventListener('pointermove', (e) => {
    if (!dragging) return;
    const k = pageScale();
    const dx = (e.clientX - dragging.sx) / k;
    const dy = (e.clientY - dragging.sy) / k;
    if (Math.abs(dx) + Math.abs(dy) > 3) dragging.moved = true;
    if (!dragging.moved) return;
    const m0 = dragging.m0;
    if (dragging.mode === 'rotate') {
      // Tourner : angle du pointeur autour du centre de l'élément, depuis le début du geste
      let r = m0.r + (Math.atan2(e.clientY - dragging.cy, e.clientX - dragging.cx) - dragging.a0) * 180 / Math.PI;
      r = ((r % 360) + 540) % 360 - 180; // entre -180 et 180
      if (e.shiftKey) r = Math.round(r / 15) * 15;
      else {
        r = Math.round(r);
        const q = Math.round(r / 90) * 90; // s'accroche aux angles droits (Alt pour l'ignorer)
        if (!e.altKey && Math.abs(r - q) <= 3) r = q;
      }
      if (r === -180) r = 180;
      hideGuides();
      dragging.cur = { ...snap(m0), r };
      all(dragging.key).forEach((n) => place(n, dragging.cur));
      showBox();
      return;
    }
    if (dragging.mode === 'stretch') {
      // Étirer : le côté tiré suit le pointeur, le côté opposé reste en place
      const c = dragging.corner;
      const k2 = m0.s || 1;
      const m = { ...m0 };
      if (c === 'e' || c === 'w') m.w = Math.max(80, dragging.w0 + ((c === 'e' ? dx : -dx) / k2 / dragging.ind));
      else m.h = Math.max(40, dragging.h0 + ((c === 's' ? dy : -dy) / k2 / dragging.ind));
      hideGuides();
      place(dragging.node, m);
      const p = cornerOf(dragging.node.getBoundingClientRect(), c);
      m.x += (dragging.anchor[0] - p[0]) / k / dragging.ind;
      m.y += (dragging.anchor[1] - p[1]) / k / dragging.ind;
      dragging.cur = snap(m);
      all(dragging.key).forEach((n) => place(n, dragging.cur));
      showBox();
      return;
    }
    // Redimensionner : rapport des distances au centre de l'élément (n'importe quel coin)
    const adj = dragging.mode === 'move' && !e.altKey ? snapDelta(dragging, dx, dy) : (hideGuides(), { x: 0, y: 0 });
    const m = dragging.mode === 'move'
      ? { ...m0, x: m0.x + (dx + adj.x) / dragging.ind, y: m0.y + (dy + adj.y) / dragging.ind }
      : { ...m0, s: Math.max(0.2, Math.min(4, m0.s * Math.hypot(e.clientX - dragging.anchor[0], e.clientY - dragging.anchor[1]) / dragging.d0)) };
    if (dragging.mode === 'resize') {
      // On applique la nouvelle taille, puis on décale pour remettre le coin opposé à sa place
      place(dragging.node, m);
      const p = cornerOf(dragging.node.getBoundingClientRect(), dragging.corner);
      m.x += (dragging.anchor[0] - p[0]) / k / dragging.ind;
      m.y += (dragging.anchor[1] - p[1]) / k / dragging.ind;
    }
    dragging.cur = snap(m);
    all(dragging.key).forEach((n) => place(n, dragging.cur));
    showBox();
  });
  document.addEventListener('pointerup', () => {
    hideGuides();
    if (!dragging) return;
    const d = dragging;
    dragging = null;
    if (d.moved && d.cur) api('state', { moves: { [page]: { [d.key]: d.cur } } });
    select(d.key); // un simple clic sélectionne l'élément
  });
  // Double-clic : cacher / réafficher
  document.addEventListener('dblclick', (e) => {
    // Sur la poignée de rotation : remet l'élément droit
    if (e.target === rotHandle && selected) {
      e.preventDefault();
      const m = moveOf(selected);
      if (m?.r) api('state', { moves: { [page]: { [selected]: { ...m, r: 0 } } } });
      return;
    }
    // Sur une poignée de côté : remet la largeur ou la hauteur d'origine
    if (sides.includes(e.target) && selected) {
      e.preventDefault();
      const m = moveOf(selected);
      const axis = /[ew]/.test(e.target.classList[2]) ? 'w' : 'h';
      if (m?.[axis]) api('state', { moves: { [page]: { [selected]: { [axis]: null } } } });
      return;
    }
    const n = e.target.closest('[data-el]');
    if (!n || !hide) return;
    e.preventDefault();
    const cur = !!store.state?.hidden?.[page]?.[n.dataset.el];
    api('state', { hidden: { [page]: { [n.dataset.el]: !cur } } });
  }, true);
  return apply;
}

// ---------- Ctrl+Z / Ctrl+Maj+Z (ou Ctrl+Y) : annuler / rétablir les modifications ----------
// Hors des champs de texte, où le navigateur garde sa propre annulation.
let undoKeysOn = false;
export function undoKeys() {
  if (undoKeysOn) return;
  undoKeysOn = true;
  document.addEventListener('keydown', (e) => {
    if (!(e.ctrlKey || e.metaKey) || e.altKey) return;
    if (e.target.matches?.('input[type=text], input:not([type]), textarea, [contenteditable]')) return;
    const k = e.key.toLowerCase();
    if (k === 'z' && !e.shiftKey) { e.preventDefault(); api('undo'); }
    else if ((k === 'z' && e.shiftKey) || k === 'y') { e.preventDefault(); api('redo'); }
  });
}
