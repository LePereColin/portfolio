// Style « Spider-Verse » : comics animé. Trame de points, impression décalée cyan/magenta,
// cases de BD, cartouches, glitchs et animation saccadée (comme en « animation sur deux images »).
import { rng, el } from './common.js';

// Titre : gros lettrage BD avec deux copies décalées (cyan / magenta) qui glitchent par moments.
export function spiderTitle(text, { seed = text, delay = 0 } = {}) {
  const r = rng(String(seed));
  const root = el('span', 'sv');
  root.style.setProperty('--d', `${delay}ms`);
  // Mots légèrement inclinés, alternés
  String(text).split(/(\s+)/).forEach((part, i) => {
    if (!part) return;
    if (/^\s+$/.test(part)) { root.append(' '); return; }
    const w = el('span', 'sv-w', part);
    w.dataset.t = part;
    w.style.setProperty('--r', `${((i % 4 ? 1 : -1) * (1 + r() * 3)).toFixed(1)}deg`);
    w.style.setProperty('--g', `${(2 + r() * 4).toFixed(1)}s`);
    root.append(w);
  });
  return root;
}

const SOUNDS = ['BAM!', 'POW!', 'ZAP!', 'WHAM!', 'BOOM!', 'KRAK!'];

// Décor : trois cases de BD (trame, hachures, lignes de vitesse), onomatopée, glitchs.
export function spiderDecor(root, seed = 's') {
  const r = rng(String(seed));
  const panel = (cls, pts) => {
    const p = el('div', `sv-panel ${cls}`);
    p.style.clipPath = `polygon(${pts})`;
    root.append(p);
    return p;
  };
  panel('p1', '0 0, 1180px 0, 1020px 100%, 0 100%');
  panel('p2', '1220px 0, 100% 0, 100% 500px, 1135px 565px');
  const p3 = panel('p3', '1127px 605px, 100% 545px, 100% 100%, 1064px 100%');
  p3.append(el('div', 'sv-speed'));
  // Onomatopée dans une explosion
  const boom = el('div', 'sv-boom');
  boom.innerHTML = `<svg viewBox="0 0 200 200" aria-hidden="true"><polygon points="${burst(r)}"/></svg><span>${SOUNDS[Math.floor(r() * SOUNDS.length)]}</span>`;
  root.append(boom);
  // Blocs de glitch qui clignotent
  for (let i = 0; i < 9; i++) {
    const g = el('i', 'sv-glitch');
    g.style.cssText = `left:${(r() * 1800).toFixed(0)}px;top:${(r() * 1040).toFixed(0)}px;width:${(30 + r() * 220).toFixed(0)}px;height:${(6 + r() * 26).toFixed(0)}px;--dl:-${(r() * 6).toFixed(1)}s;--t:${(3 + r() * 5).toFixed(1)}s;--c:${['var(--c-main)', 'var(--c-accent)', 'var(--c-light)'][i % 3]}`;
    root.append(g);
  }
  root.append(el('div', 'sv-print'));
}

function burst(r) {
  const pts = [];
  const n = 18;
  for (let i = 0; i < n * 2; i++) {
    const a = (Math.PI * i) / n;
    const rad = i % 2 ? 55 + r() * 12 : 88 + r() * 12;
    pts.push(`${(100 + Math.cos(a) * rad).toFixed(1)},${(100 + Math.sin(a) * rad).toFixed(1)}`);
  }
  return pts.join(' ');
}
