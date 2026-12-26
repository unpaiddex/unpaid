// The live chart inside other websites. It asks every ten seconds, and not at all while nobody can see it.
import { $, el, money, pct, dir, bondTag } from './common.js';

const mint = /^\/e\/(\w+)/.exec(location.pathname)?.[1] || '',
  cv = $('#c'),
  g = cv.getContext('2d'),
  css = getComputedStyle(document.documentElement),
  V = (n) => css.getPropertyValue(n).trim();
const INK = { up: V('--up'), down: V('--down'), dim: V('--dim'), line: V('--line'), text: V('--text'), bg: V('--bg') };
let D = null,
  tag = null,
  over = null,
  seen = true,
  timer,
  last = 0;
$('#w').href = '/c/' + mint;

const clock = (t) => {
  const d = new Date(t * 1e3),
    z = (n) => String(n).padStart(2, '0');
  return `${z(d.getHours())}:${z(d.getMinutes())}`;
};
const day = (t) => new Date(t * 1e3).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' });
const draw = () => {
  const r = cv.getBoundingClientRect(),
    k = Math.min(3, devicePixelRatio || 1),
    W = r.width,
    H = r.height;
  if (!D || W < 60 || H < 40) return;
  const w = Math.round(W * k),
    h = Math.round(H * k);
  if (cv.width !== w || cv.height !== h) {
    cv.width = w;
    cv.height = h;
  }
  g.setTransform(k, 0, 0, k, 0, 0);
  g.clearRect(0, 0, W, H);
  const all = D.candles;
  g.font = "500 12px 'Mona Sans', system-ui, sans-serif";
  g.textBaseline = 'middle';
  if (!all.length) {
    g.fillStyle = INK.dim;
    g.textAlign = 'center';
    g.fillText('The first trade starts the chart', W / 2, H / 2);
    return;
  }
  const right = 54,
    foot = H > 130 ? 22 : 0,
    pw = W - right,
    ph = H - foot,
    step = Math.max(6, Math.min(18, pw / Math.max(all.length, 1))),
    n = Math.min(all.length, Math.floor(pw / step)),
    l = all.slice(-n),
    x0 = pw - n * step,
    body = Math.max(3, Math.round(step * 0.66));
  let lo = Math.min(...l.map((c) => c[3])),
    hi = Math.max(...l.map((c) => c[2]));
  const pad = (hi - lo || hi * 0.02 || 1) * 0.07;
  lo = Math.max(0, lo - pad);
  hi += pad;
  const y = (v) => ph - ((v - lo) / (hi - lo)) * ph,
    x = (i) => x0 + (i + 0.5) * step,
    now = l[n - 1][4],
    Y = Math.min(ph - 9, Math.max(9, y(now)));
  // round steps for the lines
  const raw = (hi - lo) / Math.max(2, Math.floor(ph / 62)),
    m = 10 ** Math.floor(Math.log10(raw)),
    s = [1, 2, 2.5, 5, 10].find((q) => q * m >= raw) * m;
  g.textAlign = 'left';
  g.lineWidth = 1;
  for (let v = Math.ceil(lo / s) * s; v < hi; v += s) {
    const Z = Math.round(y(v)) + 0.5;
    if (Z < 7 || Z > ph - 5) continue;
    g.strokeStyle = INK.line;
    g.beginPath();
    g.moveTo(0, Z);
    g.lineTo(pw, Z);
    g.stroke();
    if (Math.abs(Z - Y) > 18) {
      g.fillStyle = INK.dim;
      g.fillText(money(v), pw + 7, Z);
    }
  }
  l.forEach((c, i) => {
    g.fillStyle = c[4] >= c[1] ? INK.up : INK.down;
    const X = x(i),
      a = y(Math.max(c[1], c[4])),
      b = y(Math.min(c[1], c[4]));
    g.fillRect(Math.round(X) - 0.5, y(c[2]), 1, Math.max(1, y(c[3]) - y(c[2])));
    g.fillRect(Math.round(X - body / 2), a, body, Math.max(1.5, b - a));
  });
  // where it is now
  const col = l[n - 1][4] >= l[n - 1][1] ? INK.up : INK.down;
  g.strokeStyle = col;
  g.setLineDash([1, 3]);
  g.beginPath();
  g.moveTo(0, Y);
  g.lineTo(pw, Y);
  g.stroke();
  g.setLineDash([]);
  g.fillStyle = col;
  g.beginPath();
  g.roundRect(pw + 1, Y - 10, right - 1, 20, 4);
  g.fill();
  g.fillStyle = INK.bg;
  g.font = "600 12px 'Mona Sans', system-ui, sans-serif";
  g.fillText(money(now), pw + 7, Y + 0.5);
  if (foot) {
    g.font = "500 12px 'Mona Sans', system-ui, sans-serif";
    g.fillStyle = INK.dim;
    g.textAlign = 'center';
    const word = l[n - 1][0] - l[0][0] > 1.5 * 86400 ? day : clock,
      many = Math.max(1, Math.floor((n * step) / 130));
    for (let i = 0; i < many; i++) {
      const at = Math.floor(((i + 0.5) * n) / many),
        X = x(at);
      if (X > 18 && X < pw - 18) g.fillText(word(l[at][0]), X, H - 8);
    }
  }
  if (over != null && over < pw) {
    const i = Math.max(0, Math.min(n - 1, Math.floor((over - x0) / step))),
      X = Math.round(x(i)) + 0.5;
    g.strokeStyle = INK.dim;
    g.beginPath();
    g.moveTo(X, 0);
    g.lineTo(X, ph);
    g.stroke();
    say(`${money(l[i][4])} at ${l[n - 1][0] - l[0][0] > 86400 ? day(l[i][0]) + ', ' : ''}${clock(l[i][0])}`);
  } else say();
};
const small = (v) => `${+v.toFixed(2)}%`;
const say = (t) => {
  const w =
      t ||
      (!D.live
        ? 'Data is late'
        : D.dex
          ? [D.burned && small(D.burned) + ' burned', D.locked && small(D.locked) + ' locked']
              .filter(Boolean)
              .join(', ') || 'Market value'
          : `${D.toBondUsd != null ? money(D.toBondUsd) + ' to the bond' : 'Not bonded yet'}${D.dexPaid ? ', dex paid' : ''}`),
    n = $('#say');
  if (n.textContent !== w) n.textContent = w;
};
const show = () => {
  if (!tag) {
    $('#tag').append((tag = bondTag(D)));
    const box = el('span', { class: 'coin-img' }),
      letter = () => {
        box.textContent = [...(D.symbol || '?')][0].toUpperCase();
      };
    if (D.img) {
      const i = el('img', { src: D.img, alt: '' });
      i.onerror = letter;
      box.append(i);
    } else letter();
    $('#logo').append(box);
    $('#name').textContent = D.symbol || '?';
  } else tag.set(D);
  $('#mcap').textContent = money(D.mcap);
  const c = $('#ch');
  c.className = 'num ' + dir(D.ch[0]);
  c.textContent = D.ch[0] == null ? '' : pct(D.ch[0]);
  $('#sp').textContent = D.ch[0] == null ? '' : D.ch[1];
  draw();
};
const load = async () => {
  clearTimeout(timer);
  if (document.hidden || !seen) return;
  last = Date.now();
  try {
    const r = await fetch('/api/e/' + mint);
    if (r.status === 404 || r.status === 400) {
      document.body.classList.add('none');
      $('#w').href = '/';
      return;
    }
    if (!r.ok) throw 0;
    D = await r.json();
    show();
  } catch {
    if (D) {
      D.live = false;
      show();
    }
  }
  timer = setTimeout(load, 10e3 + Math.random() * 1500);
};
const wake = () => {
  if (!document.hidden && seen && Date.now() - last > 4000) load();
};
document.addEventListener('visibilitychange', wake);
new IntersectionObserver((e) => {
  seen = e.at(-1).isIntersecting;
  wake();
}).observe(cv);
new ResizeObserver(() => draw()).observe(cv);
document.fonts?.ready.then(draw);
cv.addEventListener('pointermove', (e) => {
  if (e.pointerType === 'mouse') {
    over = e.offsetX;
    draw();
  }
});
cv.addEventListener('pointerleave', () => {
  over = null;
  if (D) draw();
});
load();
