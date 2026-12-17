// Style « Balatro » : ambiance de jeu de cartes rétro (sans logo, image ni personnage du jeu).
// Fond de peinture qui tourbillonne en gros pixels, écran cathodique, cartes à jouer qui se balancent,
// panneaux arrondis ardoise, boutons à rebord, cases bleue et rouge, texte pixel qui ondule.
import { rng, el } from './common.js';

// Titre : lettres pixel qui surgissent puis ondulent doucement, comme une vague.
export function balatroTitle(text, { seed = text, delay = 0 } = {}) {
  const r = rng(String(seed));
  const root = el('span', 'ba');
  let i = 0;
  for (const part of String(text).split(/(\s+)/)) {
    if (!part) continue;
    if (/^\s+$/.test(part)) { root.append(' '); continue; } // vraie espace : disparaît en fin de ligne
    const w = el('span', 'ba-w');
    for (const ch of part) {
      const l = el('span', 'ba-l', ch);
      l.style.setProperty('--i', i);
      l.style.setProperty('--d', `${delay}ms`);
      l.style.setProperty('--r', `${(r() * 6 - 3).toFixed(1)}deg`);
      w.append(l);
      i++;
    }
    root.append(w);
  }
  return root;
}

// Couleur CSS (#rgb, #rrggbb, nom...) → [r, g, b]
const probe = document.createElement('canvas').getContext('2d');
function rgbOf(css, fallback) {
  probe.fillStyle = fallback;
  probe.fillStyle = css || fallback;
  const h = probe.fillStyle;
  if (h[0] === '#') return [1, 3, 5].map((k) => parseInt(h.slice(k, k + 2), 16));
  const m = h.match(/\d+/g) || [0, 0, 0];
  return m.slice(0, 3).map(Number);
}
const mix = (a, b, t) => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

// Fond : peinture rouge / bleue qui tourbillonne, calculée en basse résolution puis agrandie en gros pixels.
export function swirl(canvas) {
  const W = 192;
  const H = 108;
  canvas.width = W;
  canvas.height = H;
  const ctx = canvas.getContext('2d');
  const img = ctx.createImageData(W, H);
  const root = document.documentElement;
  let cols = null;
  let colKey = null;
  // Couleurs lues sur la page (inline ou feuille de style : CV, portfolio, overlay)
  const cs = getComputedStyle(root);
  let t = Math.random() * 100;
  let last = performance.now();
  let acc = 0;
  const frame = (now) => {
    requestAnimationFrame(frame);
    const dt = Math.min(0.1, (now - last) / 1000);
    last = now;
    if (document.hidden || !canvas.isConnected) return;
    acc += dt;
    if (acc < 1 / 24) return; // 24 images/s suffisent pour de la peinture qui tourne
    const speed = parseFloat(root.style.getPropertyValue('--speed')) || 1;
    t += acc / speed;
    acc = 0;
    const st = cs;
    const key = st.getPropertyValue('--c-main') + st.getPropertyValue('--c-accent') + st.getPropertyValue('--c-dark');
    if (key !== colKey) {
      colKey = key;
      const main = rgbOf(st.getPropertyValue('--c-main').trim(), '#fe5f55');
      const acc2 = rgbOf(st.getPropertyValue('--c-accent').trim(), '#009dff');
      const dark = rgbOf(st.getPropertyValue('--c-dark').trim(), '#1e2b2d');
      cols = { a: mix(main, dark, 0.38), b: mix(acc2, dark, 0.42), d: mix(dark, [0, 0, 0], 0.15) };
    }
    const d = img.data;
    let p = 0;
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        const nx = (x - W / 2) / (H / 2);
        const ny = (y - H / 2) / (H / 2);
        const r = Math.hypot(nx, ny);
        const ang = Math.atan2(ny, nx) + t * 0.12 - r * 1.6;
        let u = Math.cos(ang) * r * 2.6;
        let v = Math.sin(ang) * r * 2.6;
        for (let k = 0; k < 3; k++) {
          const u2 = u + 0.7 * Math.sin(v * 1.3 + t * 0.35 + k);
          v += 0.7 * Math.cos(u * 1.1 - t * 0.27 + k * 1.7);
          u = u2;
        }
        const f = 0.5 + 0.5 * Math.sin(u * 1.3 + v * 0.9);
        // Trois teintes de peinture aux bords nets, avec un liseré un peu plus clair entre elles
        let c;
        if (f < 0.4) c = cols.a;
        else if (f < 0.44) c = mix(cols.a, cols.d, 0.5);
        else if (f < 0.6) c = cols.d;
        else if (f < 0.64) c = mix(cols.d, cols.b, 0.5);
        else c = cols.b;
        d[p] = c[0]; d[p + 1] = c[1]; d[p + 2] = c[2]; d[p + 3] = 255;
        p += 4;
      }
    }
    ctx.putImageData(img, 0, 0);
  };
  requestAnimationFrame(frame);
}

// Carte à jouer (sans figure) : valeur dans les coins, symbole au centre, ou dos de carte.
const SUITS = [['♥', 'h'], ['♠', 's'], ['♦', 'd'], ['♣', 'c']];
const RANKS = ['A', 'K', 'Q', 'J', '10', '9', '7'];
export function card(r, back = false) {
  const c = el('div', back ? 'ba-card back' : 'ba-card');
  if (back) return c;
  const [suit, cls] = SUITS[Math.floor(r() * 4)];
  const rank = RANKS[Math.floor(r() * RANKS.length)];
  c.classList.add(cls);
  c.append(el('span', 'rk', `${rank}\n${suit}`), el('span', 'st', suit), el('span', 'rk b', `${rank}\n${suit}`));
  return c;
}

// Décor : peinture qui tourbillonne, une main de cartes en éventail derrière l'heure, jetons, écran cathodique.
export function balatroDecor(root, seed = 'b') {
  const r = rng(String(seed));
  const cv = el('canvas', 'ba-swirl');
  root.append(cv);
  swirl(cv);
  const hand = el('div', 'ba-hand');
  const n = 5;
  for (let k = 0; k < n; k++) {
    const c = card(r, k === n - 1 && r() < 0.5);
    const a = (k - (n - 1) / 2) * 12;
    c.style.cssText = `--a:${a}deg;--x:${a * 6}px;--y:${Math.abs(k - (n - 1) / 2) * 18}px;--dl:-${(k * 0.45).toFixed(2)}s`;
    hand.append(c);
  }
  root.append(hand);
  // Quelques cartes et jetons qui flottent sur la gauche
  for (let k = 0; k < 3; k++) {
    const c = card(r, r() < 0.3);
    c.classList.add('float');
    c.style.cssText = `left:${(40 + k * 330 + r() * 80).toFixed(0)}px;top:${(800 + r() * 50).toFixed(0)}px;--a:${(r() * 40 - 20).toFixed(0)}deg;--t:${(5 + r() * 3).toFixed(1)}s;--dl:-${(r() * 5).toFixed(1)}s`;
    root.append(c);
  }
  for (let k = 0; k < 6; k++) {
    const j = el('i', `ba-chip ${k % 2 ? 'b' : 'a'}`);
    j.style.cssText = `left:${(80 + r() * 1100).toFixed(0)}px;top:${(80 + r() * 900).toFixed(0)}px;--t:${(4 + r() * 4).toFixed(1)}s;--dl:-${(r() * 6).toFixed(1)}s;--s:${(0.6 + r() * 0.6).toFixed(2)}`;
    root.append(j);
  }
  root.append(el('div', 'ba-crt'));
}
