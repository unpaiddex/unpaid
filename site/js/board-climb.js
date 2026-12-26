// The climb. One meaning only: the higher a coin stands, the closer it is to the bond.
// (pump.fun and Flap have different curves, so the way back from a price to a height differs too)
// Every coin is a normal link that the browser itself moves, so it stays smooth while the page works.
import { el, money, short } from './common.js';
import { isSol, mark } from './chains.js';

const hash = (s) => {
  let h = 7;
  for (let i = 0; i < s.length; i++) h = (h * 31 + s.charCodeAt(i)) >>> 0;
  return h;
};
// A coin's picture. Until there is one: a calm tone of its own, no letters.
export const face = (c, size) => {
  const n = el('span', { class: 'face', 'aria-hidden': 'true' });
  if (size) n.style.setProperty('--s', size + 'px');
  n.style.background = `hsl(${hash(c.mint) % 360} 13% 21%)`;
  paint(n, c);
  return n;
};
export const paint = (n, c) => {
  if (n._src === (c.img || null)) return;
  n._src = c.img || null;
  n.replaceChildren();
  if (!c.img) return;
  const i = new Image();
  i.alt = '';
  i.decoding = 'async';
  i.onload = () => {
    i.className = 'in';
  };
  i.onerror = () => i.remove();
  i.src = c.img;
  if (i.complete) i.className = 'in atonce';
  n.append(i);
};

export class Climb {
  constructor(box, { onHover } = {}) {
    Object.assign(this, { box, onHover, on: new Map(), floor: 30, low: null, hot: null, open: null, W: 0 });
    this.marks = [0, 1].map(() => box.appendChild(el('span', { class: 'mark dim' })));
    this.size();
    let t;
    new ResizeObserver(() => {
      if (box.clientWidth === this.W && box.clientHeight === this.H) return;
      clearTimeout(t);
      t = setTimeout(() => {
        this.size();
        this.still(() => this.place(true));
      }, 60);
    }).observe(box);
  }
  size() {
    this.W = this.box.clientWidth;
    this.H = this.box.clientHeight;
    this.small = this.W < 700;
    this.d = this.small ? 36 : this.W > 1700 ? 60 : 54;
    const side = Math.max(0, (this.W - 1920) / 2);
    this.top = this.small ? 26 : 0;
    this.edge = side + (this.small ? 16 : 118);
    const room = this.W - side - this.edge - (this.small ? 16 : 30);
    this.n = this.small ? 10 : Math.max(12, Math.min(26, Math.floor(room / 61)));
    this.step = room / this.n;
  }
  still(f) {
    this.box.classList.add('still');
    f();
    void this.box.offsetWidth;
    this.box.classList.remove('still');
  }
  y(p) {
    const k = Math.min(1, Math.max(0, (p - this.low) / (100 - this.low)));
    return Math.round(this.d / 2 + 5 + this.top + (1 - k ** 1.12) * (this.H - this.d - 14 - this.top));
  }
  grow(p) {
    return +(0.62 + 0.38 * Math.min(1, Math.max(0, (p - this.low) / (100 - this.low)))).toFixed(2);
  }
  // Which coins stand here. One that is in stays in unless it falls well behind, so nothing flickers at the lower end.
  set(coins) {
    const max = this.n,
      ok = coins.filter((c) => c.progress >= this.floor),
      want = new Map();
    if (!this.W) return;
    ok.forEach((c, i) => {
      if (this.on.has(c.mint) && i < max + 7) want.set(c.mint, c);
    });
    for (const c of ok) {
      if (want.size >= max) {
        const last = [...want.values()].reduce((a, b) => (a.progress < b.progress ? a : b));
        if (want.has(c.mint) || c.progress < last.progress + 6) continue;
        want.delete(last.mint);
      }
      want.set(c.mint, c);
    }
    for (const [m, o] of this.on)
      if (!want.has(m) && !o.leaving) {
        this.on.delete(m);
        o.a.classList.add('away');
        setTimeout(() => o.a.remove(), 420);
        if (this.hot === m || this.open === m) this.hover(null, true);
      }
    if (!want.size) return;
    const min = Math.min(...[...want.values()].map((c) => c.progress));
    let fresh = this.low == null;
    if (fresh || min < this.low || min > this.low + 5) this.low = Math.max(this.floor ? 25 : 0, Math.floor(min - 0.5));
    const add = [...want.values()].filter((c) => !this.on.has(c.mint)).sort((a, b) => b.progress - a.progress);
    for (const c of add) this.enter(c);
    for (const [m, c] of want) this.on.get(m).c = c;
    this.place(false);
  }
  slot(c) {
    // the free place farthest from everybody else; a coin keeps it as long as it is here
    const taken = new Set([...this.on.values()].map((o) => o.slot)),
      y = this.y(c.progress),
      h = hash(c.mint);
    let best = 0,
      far = -1;
    for (let s = 0; s < this.n; s++) {
      if (taken.has(s)) continue;
      const x = this.x(s, h);
      let near = 1e9;
      for (const o of this.on.values()) {
        const dx = Math.max(0, Math.abs(this.x(o.slot, o.h) - x) - (o.c.progress > 84 && c.progress > 84 ? 90 : 0));
        near = Math.min(near, Math.hypot(dx, (this.y(o.c.progress) - y) * 0.8));
      }
      near = Math.min(near, 260) + ((h >> (s % 16)) & 31);
      if (near > far) {
        far = near;
        best = s;
      }
    }
    return best;
  }
  x(slot, h) {
    return Math.round(this.edge + this.step * (slot + 0.5 + ((h % 97) / 97 - 0.5) * (this.small ? 0.06 : 0.16)));
  }
  enter(c) {
    const o = { c, h: hash(c.mint) };
    o.slot = this.slot(c);
    o.face = face(c);
    o.b = el('b');
    o.go = el('span');
    o.words = el('span', { class: 'words' }, o.b, o.go);
    o.a = el('a', { class: 'c', href: '/c/' + c.mint, draggable: false }, o.face, mark(c), o.words);
    o.a._face = o.face;
    o.a.style.transform = `translate3d(${this.x(o.slot, o.h)}px,${(o.y = this.y(c.progress))}px,0)`;
    let kind = '';
    o.a.onpointerenter = (e) => {
      if (e.pointerType === 'mouse') this.hover(c.mint);
    };
    o.a.onpointerleave = (e) => {
      if (e.pointerType === 'mouse') this.hover(null);
    };
    o.a.onpointerdown = (e) => {
      kind = e.pointerType;
    };
    o.a.onclick = (e) => {
      if (kind === 'touch' && this.hot !== c.mint) {
        e.preventDefault();
        e.stopPropagation();
        this.hover(c.mint, true);
      }
    };
    o.a.onfocus = () => {
      if (kind === '') this.hover(c.mint, true);
    };
    o.a.onblur = () => this.hover(null);
    this.on.set(c.mint, o);
    this.box.append(o.a);
  }
  place(all) {
    if (this.low == null) return;
    const list = [...this.on.values()].filter((o) => !o.leaving).sort((a, b) => b.c.progress - a.c.progress);
    for (const o of list) {
      const y = this.y(o.c.progress),
        k = this.grow(o.c.progress),
        up = o.y - y;
      paint(o.face, o.c);
      if (all || Math.abs(up) >= 1) {
        const x = this.x(o.slot, o.h);
        o.a.style.transform = `translate3d(${x}px,${y}px,0)`;
        if (up >= 5 && !all && !document.hidden) this.tail(x, o.y, y);
        o.y = y;
      }
      if (o.k !== k) {
        o.face.style.transform = `scale(${(o.k = k)})`;
        o.a.style.setProperty('--k', k);
      }
      o.a.classList.toggle('dexpaid', !!o.c.dexPaid);
    }
    // words only for the closest ones, on a side where nobody stands
    const words = this.small ? 3 : 5,
      boxes = [];
    list.forEach((o, i) => {
      let side = '';
      if (i < words) {
        const t = o.c.symbol || short(o.c.mint),
          g = o.c.toBondUsd != null ? money(o.c.toBondUsd) + ' to go' : '';
        if (o.t !== t) o.b.textContent = o.t = t;
        if (o.g !== g) o.go.textContent = o.g = g;
        const x = this.x(o.slot, o.h),
          w = Math.min(130, Math.max(t.length * 8.8, g.length * 7)),
          r = this.d / 2 + 9;
        const free = (x0, x1, y0, y1) =>
          x0 > 8 &&
          x1 < this.W - 8 &&
          y1 < this.H + 4 &&
          !list.some(
            (p) =>
              p !== o &&
              this.x(p.slot, p.h) + r - 6 > x0 &&
              this.x(p.slot, p.h) - r + 6 < x1 &&
              p.y + r - 6 > y0 &&
              p.y - r + 6 < y1,
          ) &&
          !boxes.some((b) => b[1] > x0 && b[0] < x1 && b[3] > y0 && b[2] < y1);
        const spots = {
          right: [x + r, x + r + w, o.y - 20, o.y + 20],
          left: [x - r - w, x - r, o.y - 20, o.y + 20],
          below: [x - w / 2, x + w / 2, o.y + r - 4, o.y + r + 36],
        };
        side = [o.side, 'right', 'left', 'below'].find((s) => s && free(...spots[s])) || '';
        if (side) boxes.push(spots[side]);
      }
      if (o.side !== side) {
        if (side && o.side) {
          o.words.style.transition = 'none';
          o.a.dataset.side = '';
          void o.words.offsetWidth;
          o.words.style.transition = '';
        }
        o.a.dataset.side = o.side = side;
      }
    });
    const show = [90, 75, 50].filter((v) => v > this.low + 7),
      two = show.length > 2 ? [90, 50] : show;
    this.marks.forEach((m, i) => {
      const v = two[i],
        t = v ? v + '%' : '';
      if (m._t !== t) m.textContent = m._t = t;
      if (v) {
        const y = this.y(v);
        if (m._y !== y) m.style.transform = `translateY(${(m._y = y)}px)`;
      }
    });
    if (this.open) this.tell();
  }
  // a rising coin leaves a short trace of the way it just made
  tail(x, from, to) {
    const t = el('i', { class: 'tail' });
    t.style.cssText = `left:${x - 1}px;top:${to}px;height:${from - to}px`;
    this.box.prepend(t);
    t.animate(
      [
        { transform: 'scaleY(0)', opacity: 0.9 },
        { transform: 'scaleY(1)', opacity: 0.9, offset: 0.4 },
        { transform: 'scaleY(1)', opacity: 0 },
      ],
      { duration: 2400, easing: 'cubic-bezier(.22,1,.36,1)' },
    ).onfinish = () => t.remove();
  }
  // The way a coin came in the last hour, from left to right, ending at the coin. Market value on the curve gives the height.
  way(o) {
    const c = o.c,
      now = c.mcap,
      x0 = this.x(o.slot, o.h),
      s = (c.spark || []).filter((v) => v > 0);
    if (!(now > 0) || s.length < 3) return null;
    const sol = isSol(c),
      V = sol ? 279.9 + 793.1 * (1 - c.progress / 100) : 1107.04 / (1 + (2.6056 * c.progress) / 100),
      back = (V) => (sol ? 1 - (V - 279.9) / 793.1 : (1107.04 / V - 1) / 2.6056),
      gap = Math.min(7, (x0 - 12) / s.length);
    if (gap < 1.5) return null;
    const at = (v) => this.y(100 * back(V * Math.sqrt(now / v))) - o.y,
      pts = s.map((v, i) => `${((i - s.length) * gap).toFixed(1)},${at(v)}`).concat('0,0'),
      NS = 'http://www.w3.org/2000/svg',
      svg = document.createElementNS(NS, 'svg'),
      l = document.createElementNS(NS, 'polyline');
    svg.setAttribute('class', 'way');
    l.setAttribute('points', pts.join(' '));
    l.setAttribute('pathLength', 1);
    if (now < s[0]) l.setAttribute('class', 'fell');
    svg.append(l);
    return svg;
  }
  // Pointing at a coin changes only that coin. Its card and its way come when the pointer rests, and leave a moment after it.
  hover(m, now) {
    if (this.hot === m && !now) return;
    this.on.get(this.hot)?.a.classList.remove('hot');
    this.hot = m && this.on.has(m) ? m : null;
    clearTimeout(this._h);
    this.on.get(this.hot)?.a.classList.add('hot');
    if (this.hot) now ? this.card(this.hot) : (this._h = setTimeout(() => this.card(this.hot), 90));
    else if (this.open) this._h = setTimeout(() => this.card(null), now ? 0 : 120);
  }
  card(m) {
    const was = this.on.get(this.open),
      o = this.on.get(m);
    if (was && was !== o) {
      was.a.classList.remove('card');
      const w = was.way;
      was.way = null;
      if (w) {
        w.classList.add('gone');
        setTimeout(() => w.remove(), 200);
      }
    }
    this.open = o ? m : null;
    if (!o) return this.onHover?.(null);
    if (was !== o) {
      o.a.classList.add('card');
      if ((o.way = this.way(o))) o.a.prepend(o.way);
    }
    this.tell();
  }
  tell() {
    const o = this.on.get(this.open);
    if (o) this.onHover?.(o.c, this.x(o.slot, o.h), o.y);
  }
  ring(m) {
    this.on.get(this._r)?.a.classList.remove('ring');
    this._r = m;
    this.on.get(m)?.a.classList.add('ring');
  }
  // The coin goes through the bond: the line opens, lets it out and closes. Resolves with the place.
  bonds(c) {
    const o = this.on.get(c.mint);
    if (!o || document.hidden) {
      if (o) {
        this.on.delete(c.mint);
        o.a.remove();
      }
      return Promise.resolve(0);
    }
    o.leaving = true;
    if (this.hot === c.mint || this.open === c.mint) this.hover(null, true);
    o.a.dataset.side = '';
    const x = this.x(o.slot, o.h),
      gate = this.box.appendChild(el('i', { class: 'gate' })),
      at = (y) => `translate3d(${x}px,${y}px,0)`;
    gate.style.left = x - this.d * 0.8 + 'px';
    gate.style.width = this.d * 1.6 + 'px';
    gate.animate(
      [
        { transform: 'scaleX(0)' },
        { transform: 'scaleX(1)', offset: 0.35 },
        { transform: 'scaleX(1)', offset: 0.7 },
        { transform: 'scaleX(0)' },
      ],
      { duration: 820, easing: 'ease-in-out' },
    ).onfinish = () => gate.remove();
    const a = o.a.animate([{ transform: at(o.y) }, { transform: at(-this.d * 0.55) }], {
      duration: 640,
      easing: 'cubic-bezier(.5,0,.2,1)',
      fill: 'forwards',
    });
    return a.finished.then(() => {
      this.on.delete(c.mint);
      o.a.remove();
      return x;
    });
  }
}
