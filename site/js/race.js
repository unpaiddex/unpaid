// The race. One meaning only: the further right a coin stands, the closer it is to the bond. The green line is the bond.
// The trail behind a coin is the way it really made in the last five minutes. A coin that lost ground has its trail in front of it.
import { $, el, age, api, chainNow, money, short } from './common.js';
import { CHAINS, COIN, isSol, mark } from './chains.js';
import { face, paint } from './board-climb.js';
import { bell, letGo } from './alerts.js';

const STEPS = [75, 50, 25, 0],
  HEAD = 30,
  LONG = 1000,
  GLIDE = 'cubic-bezier(.3,.1,.1,1)',
  KEY = 'unpaid.run';
const calm = matchMedia('(prefers-reduced-motion:reduce)'),
  phone = matchMedia('(max-width:760px)');
export const nth = (n) => n + (n % 100 > 10 && n % 100 < 14 ? 'th' : ['th', 'st', 'nd', 'rd'][n % 10] || 'th');
/** How far was the coin when it was worth `v`? On a curve the value tells the place (pump.fun and Flap have different curves). */
export const wasAt = (c, v) => {
  if (!(c.mcap > 0) || !(v > 0) || c.progress == null) return null;
  const sol = isSol(c),
    V =
      (sol ? 279.9 + 793.1 * (1 - c.progress / 100) : 1107.04 / (1 + (2.6056 * c.progress) / 100)) *
      Math.sqrt(c.mcap / v);
  return Math.min(100, Math.max(0, 100 * (sol ? 1 - (V - 279.9) / 793.1 : (1107.04 / V - 1) / 2.6056)));
};
/** Where it was five minutes ago, from the change our server counted. Not known: null, and then there is no trail. */
export const before = (c) =>
  c.ch5m == null || c.ch5m <= -100 ? null : c.ch5m === 0 ? c.progress : wasAt(c, c.mcap / (1 + c.ch5m / 100));
/** Who is ahead. Two coins side by side do not swap for a hair: only when one is clearly ahead, or still ahead after four seconds. */
export const places = (list, had, exact) => {
  if (exact || !had.length) return list.map((c) => c.mint);
  const p = new Map(list.map((c) => [c.mint, c.progress])),
    o = had.filter((m) => p.has(m)),
    in_ = new Set(o);
  for (const c of list)
    if (!in_.has(c.mint)) {
      const i = o.findIndex((m) => p.get(m) < c.progress);
      o.splice(i < 0 ? o.length : i, 0, c.mint);
    }
  for (let i = 1; i < o.length; i++)
    for (let k = i; k > 0 && p.get(o[k]) > p.get(o[k - 1]) + 0.2; k--) [o[k - 1], o[k]] = [o[k], o[k - 1]];
  return o;
};
const put = (n, t) => {
  if (n._t !== t) n.textContent = n._t = t;
};
const load = () => {
  try {
    const o = JSON.parse(localStorage.getItem(KEY));
    return o && COIN.test(o.m)
      ? { m: o.m, from: +o.from || null, sym: String(o.sym || '').slice(0, 20), won: +o.won || 0 }
      : null;
  } catch {
    return null;
  }
};

export class Race {
  /** look(mint): what the page knows about a coin. keep(coin): give the page news about one. where(): the chosen chain or 'all'. */
  constructor({ look, keep, where, chime }) {
    Object.assign(this, {
      look,
      keep,
      where,
      chime,
      box: $('#race'),
      lanes: $('#lanes'),
      strip: $('#follow'),
      me: $('#me'),
      said: $('#said'),
      on: new Map(),
      order: [],
      exact: 0,
      low: null,
      floor: 30,
      row: 0,
      side: 'go',
      pick: load(),
    });
    this.marks = [0, 1, 2].map(() => this.box.insertBefore(el('span', { class: 'mark dim' }), this.lanes));
    this.size();
    let t;
    new ResizeObserver(() => {
      if (this.box.clientWidth === this.W && this.box.clientHeight === this.H) return;
      clearTimeout(t);
      t = setTimeout(() => this.still(), 60);
    }).observe(this.box);
    this.lanes.addEventListener('keydown', (e) => this.key(e));
    this.lanes.addEventListener('focusin', (e) => {
      const i = this.rowOf(e.target);
      if (i >= 0) {
        this.row = i;
        this.side = e.target.classList.contains('go') ? 'go' : 'name';
        this.tabs();
      }
    });
    new IntersectionObserver((l) => this.strip.classList.toggle('float', !l.at(-1).isIntersecting)).observe(this.box);
    setInterval(() => {
      if (!document.hidden) this.ask();
    }, 10e3);
    this.tell();
    this.ask();
  }
  size() {
    const b = this.box,
      W = (this.W = b.clientWidth),
      s = (this.small = phone.matches);
    this.H = b.clientHeight;
    this.h = s ? 62 : 56;
    this.d = s ? 32 : 42;
    this.n = Math.max(1, Math.round((this.H - HEAD) / this.h));
    const side = Math.max(0, (W - 1920) / 2) + (s ? 16 : 20);
    this.L = Math.round(W - side - (s ? 46 : W < 1000 ? 62 : 176));
    this.x0 = Math.round(side + (s ? this.d / 2 + 2 : 34 + 178 + this.d / 2));
    this.door = s ? 31 : 38;
    b.style.setProperty('--L', this.L + 'px');
    b.style.setProperty('--side', side + 'px');
    b.style.setProperty('--h', this.h + 'px');
    b.style.setProperty('--d', this.d + 'px');
  }
  /** Put everything where it belongs at once, without a glide: after a new size, or when the page was away. */
  still(f) {
    this.box.classList.add('still');
    this.size();
    this.exact = 0;
    if (f) f();
    else if (this.list) this.set(this.list);
    void this.box.offsetWidth;
    this.box.classList.remove('still');
  }
  // the front of a coin touches the line at 100%
  x(p) {
    return Math.round(this.x0 + ((p - this.low) / (100 - this.low)) * (this.L - this.d / 2 - 3 - this.x0));
  }

  /** All coins on their way, the closest first. */
  set(list) {
    this.list = list;
    const now = performance.now(),
      sure = now - this.exact > 4000,
      by = new Map(list.map((c) => [c.mint, c]));
    if (sure) this.exact = now;
    const had = this.order;
    this.order = places(list, had, sure);
    // who really passed somebody (moving up because the leader bonded is no overtaking)
    {
      const n = new Set(this.order),
        o = new Set(had),
        was = new Map(had.filter((m) => n.has(m)).map((m, i) => [m, i]));
      this.rose = new Set(this.order.filter((m) => o.has(m)).filter((m, i) => i < was.get(m)));
    }
    if (!this.W) return this.tell();
    const at = (this.at = new Map(this.order.map((m, i) => [m, i]))),
      show = this.order.slice(0, this.n),
      mine = this.pick?.m;
    if (at.get(mine) >= this.n) show[this.n - 1] = mine; // the one you follow is always here
    for (const [m, o] of this.on) if (!o.through && !show.includes(m)) this.drop(m, o);
    if (show.length) {
      const min = Math.min(...show.map((m) => by.get(m).progress)),
        step = STEPS.find((s) => min >= s) ?? 0;
      if (this.low == null || step < this.low || min >= step + 6) this.low = step;
      show.forEach((m, i) => this.place(by.get(m), i, at.get(m)));
      this.sort(show);
    }
    this.shown = show;
    this.scale();
    this.tabs();
    this.tell();
  }
  scale() {
    [75, 90, 50].forEach((v, i) => {
      const m = this.marks[i],
        on = this.low != null && this.on.size && (v === 50 ? this.low === 0 : v > this.low);
      m.hidden = !on;
      if (on) {
        put(m, v + '%');
        const x = this.x(v);
        if (m._x !== x) m.style.transform = `translateX(${(m._x = x)}px)`;
      }
    });
  }
  enter(c) {
    const o = { m: c.mint };
    o.face = face(c);
    o.disc = el('span', { class: 'disc' }, o.face, mark(c));
    o.b = el('b');
    o.a = el('a', { class: 'name', href: '/c/' + c.mint, draggable: false }, o.b);
    o.a._face = o.face;
    o.v = el('span');
    o.g = el('span', { class: 'left2' });
    o.tow = el('span', { class: 'tow' }, o.a, el('span', { class: 'say2' }, o.v, o.g));
    o.no = el('span', { class: 'no num', 'aria-hidden': 'true' });
    o.trail = el('i', { class: 'trail' });
    o.go = el('button', { type: 'button', class: 'go', onclick: () => this.follow(c.mint) });
    o.li = el('li', { class: 'run' }, el('i', { class: 'way2' }), o.trail, o.disc, o.no, o.go, o.tow);
    this.on.set(c.mint, o);
    this.lanes.append(o.li);
    return o;
  }
  drop(m, o) {
    this.on.delete(m);
    o.li.classList.add('away');
    o.li.inert = true;
    setTimeout(() => o.li.remove(), 420);
    if (o.li.contains(document.activeElement)) requestAnimationFrame(() => this.focus());
  }
  place(c, i, rank) {
    let o = this.on.get(c.mint);
    if (o?.through) return;
    const nu = !o;
    if (nu) o = this.enter(c);
    const x = this.x(c.progress),
      w = before(c),
      xw = w == null ? x : Math.max(this.x0 - this.d, this.x(w)),
      y = i * this.h;
    o.c = c;
    paint(o.face, c);
    if (o.y !== y) o.li.style.transform = `translate3d(0,${(o.y = y)}px,0)`;
    if (o.x !== x) {
      o.x = x;
      o.disc.style.transform = `translate3d(${x}px,0,0)`;
      o.tow.style.transform = `translate3d(${x}px,0,0)`;
    }
    if (o.t !== xw + '/' + x) {
      o.t = xw + '/' + x;
      o.xw = xw;
      o.trail.style.transform = `translate3d(${xw}px,0,0) scaleX(${((x - xw) / LONG).toFixed(4)})`;
    }
    const fell = x < xw - 1;
    if (o.fell !== fell) o.trail.classList.toggle('fell', (o.fell = fell));
    put(o.b, c.symbol || short(c.mint));
    put(o.v, money(c.mcap));
    put(o.g, money(c.toBondUsd) + ' to go' + (c.dexPaid ? ', dex paid' : ''));
    put(o.no, String(rank + 1));
    if (this.rose.has(c.mint) && !nu && !document.hidden)
      o.no.animate([{ color: '#22E584' }, { color: '#22E584', offset: 0.6 }, {}], 2400);
    const mine = this.pick?.m === c.mint;
    if (o.mine !== mine) {
      o.li.classList.toggle('mine', (o.mine = mine));
      o.go.setAttribute('aria-pressed', mine);
    }
    // what a screen reader hears; not under somebody's finger all the time
    const t = performance.now();
    if (!o.told || (t - o.told > 5000 && document.activeElement !== o.go)) {
      o.told = t;
      o.go.setAttribute(
        'aria-label',
        `Follow ${o.b._t}${isSol(c) ? '' : ' on ' + CHAINS[c.chain].name}, ${nth(rank + 1)}, ${Math.floor(c.progress)}% of the way, ${o.g._t}`,
      );
    }
  }
  // the same order for eyes and for screen readers, where the browser can move a row without disturbing it
  sort(show) {
    if (!this.lanes.moveBefore) return;
    let at = this.lanes.firstElementChild;
    for (const m of show) {
      const n = this.on.get(m)?.li;
      if (!n) continue;
      while (at && at !== n && at.classList.contains('away')) at = at.nextElementSibling;
      if (n === at) at = at.nextElementSibling;
      else this.lanes.moveBefore(n, at);
    }
  }

  // ---- keyboard: one stop for the whole race, the arrow keys move inside it
  rowOf(n) {
    const li = n.closest('.run');
    return (this.shown || []).findIndex((m) => this.on.get(m)?.li === li);
  }
  tabs() {
    const s = this.shown || [],
      r = Math.min(this.row, s.length - 1);
    s.forEach((m, i) => {
      const o = this.on.get(m);
      if (o) {
        o.go.tabIndex = i === r ? 0 : -1;
        o.a.tabIndex = i === r ? 0 : -1;
      }
    });
  }
  focus() {
    const s = this.shown || [],
      o = this.on.get(s[Math.min(this.row, s.length - 1)]);
    (this.side === 'go' ? o?.go : o?.a)?.focus({ preventScroll: true });
  }
  key(e) {
    const d = { ArrowDown: 1, ArrowUp: -1 }[e.key];
    if (d) {
      e.preventDefault();
      this.row = Math.max(0, Math.min((this.shown?.length || 1) - 1, this.row + d));
      this.focus();
    }
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      this.side = this.side === 'go' ? 'name' : 'go';
      this.focus();
    }
  }
  /** One line in place of the usual hint, for instance that a chain is quiet. */
  hint(t) {
    if (this.line !== t) {
      this.line = t;
      if (!this.pick) {
        if (this.s) this.s.id = null;
        this.tell();
      }
    }
  }
  ring(m) {
    this.on.get(this._r)?.li.classList.remove('ring');
    this._r = m;
    this.on.get(m)?.li.classList.add('ring');
  }

  // ---- the one you follow. It stays on this device: no account, no wallet, nothing to win.
  store() {
    try {
      this.pick ? localStorage.setItem(KEY, JSON.stringify(this.pick)) : localStorage.removeItem(KEY);
    } catch {}
  }
  follow(m) {
    const c = this.look(m),
      off = this.pick?.m === m;
    if (off) letGo(m, this.pick.won);
    this.pick = off || !c ? null : { m, from: Math.floor(c.progress), sym: c.symbol || short(m), won: 0 };
    this.gone = false;
    this.place_ = null;
    this.store();
    if (this.list) {
      this.exact = 0;
      this.set(this.list);
    }
    this.hear(this.pick ? `Following ${this.pick.sym}` : 'Not following a coin');
  }
  hear(t) {
    this.said.textContent = t;
    this.heard = performance.now();
  }
  won(c) {
    const P = this.pick;
    if (!P || P.m !== c.mint || P.won) return;
    P.won = c.dexAt || chainNow();
    if (c.symbol) P.sym = c.symbol;
    this.store();
    this.tell();
    if (!document.hidden) this.chime?.();
    this.hear(`${P.sym} bonded. Its dex is open.`);
  }
  // news about the followed coin when it is not in the lists any more
  async ask() {
    const P = this.pick;
    if (!P || P.won || this.at?.has(P.m)) return;
    try {
      const c = await api('/coin/' + P.m);
      if (this.pick !== P) return;
      this.keep(c);
      this.gone = false;
      c.dex ? this.won(c) : this.tell();
    } catch (e) {
      if (this.pick === P && e.status === 404) {
        this.gone = true;
        this.tell();
      }
    }
  }
  tell() {
    const P = this.pick,
      c = P && this.look(P.m),
      kind = !P ? 'none' : P.won ? 'won' : this.gone ? 'gone' : 'run',
      s = (this.s ||= {}),
      id = kind + (P?.m || '');
    if (s.id !== id) {
      s.id = id;
      this.strip.classList.toggle('won', kind === 'won');
      this.strip.classList.toggle('has', !!P);
      s.face = null;
      const off = () => {
        this.pick && this.follow(this.pick.m);
      };
      if (!P)
        this.me.replaceChildren(
          el('span', { class: 'dim', text: this.line || 'Tap a coin to follow it. The trail is its last 5 minutes.' }),
        );
      else {
        s.b = el('b', { text: P.sym });
        s.t = el('span', { class: 'how' });
        s.more = el('span', { class: 'more' });
        s.pic = el('span', { class: 'pic' });
        s.open = el(
          'a',
          { class: 'open', href: '/c/' + P.m, 'aria-label': kind === 'won' ? 'Open its dex' : 'Open its page' },
          'Open',
          el('i', { text: kind === 'won' ? ' its dex' : ' its page' }),
        );
        this.me.replaceChildren(
          s.pic,
          el('span', { class: 'who' }, s.b, s.t, s.more),
          s.open,
          ...(kind === 'run' ? [bell(P)] : []),
          el('button', { type: 'button', class: 'off', text: kind === 'won' ? 'Done' : 'Let go', onclick: off }),
        );
        if (kind === 'won' && !calm.matches && !document.hidden)
          this.me.animate(
            [
              { transform: 'translateY(8px)', opacity: 0 },
              { transform: 'none', opacity: 1 },
            ],
            { duration: 420, easing: 'cubic-bezier(.2,.8,.2,1)' },
          );
      }
    }
    if (!P) return;
    if (c) {
      if (!s.face) {
        s.face = face(c, 30);
        s.pic.replaceChildren(s.face, ...[mark(c)].filter(Boolean));
        s.open._face = s.face;
      }
      paint(s.face, c);
      put(s.b, c.symbol || P.sym);
    }
    if (kind === 'won') {
      put(s.t, 'bonded');
      return put(s.more, `${age(P.won)} ago.${P.from ? ` You followed it from ${P.from}%.` : ''}`);
    }
    if (kind === 'gone') return put(s.t, 'is not to be found any more');
    const i = this.at?.get(P.m),
      togo = c?.toBondUsd != null ? money(c.toBondUsd) + ' to go' : '',
      where = this.where(),
      id2 = c?.chain || 'sol';
    if (i != null) {
      put(s.t, `${nth(i + 1)}, ${togo}`);
      if (this.place_ != null && this.place_ !== i && performance.now() - (this.heard || 0) > 10e3)
        this.hear(`${s.b._t} is ${nth(i + 1)}, ${togo}`);
      this.place_ = i;
    } else
      put(
        s.t,
        !c
          ? 'one moment'
          : [where !== 'all' && where !== id2 ? 'runs on ' + CHAINS[id2].name : 'hardly any trades right now', togo]
              .filter(Boolean)
              .join(', '),
      );
  }

  // ---- the bond: the coin runs through the line. Gives back where it stands then, or null when nobody sees it.
  async bonds(c) {
    const o = this.on.get(c.mint),
      mine = this.pick?.m === c.mint;
    if (!o || document.hidden || calm.matches) {
      if (o) this.drop(c.mint, o);
      return null;
    }
    o.through = true;
    o.li.classList.add('through');
    o.li.inert = true;
    const X = this.L + this.door,
      move = { duration: 760, easing: 'cubic-bezier(.45,0,.2,1)', fill: 'forwards' },
      y = HEAD + o.y + this.h / 2;
    o.tow.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, fill: 'forwards' });
    o.no.animate([{ opacity: 1 }, { opacity: 0 }], { duration: 260, fill: 'forwards' });
    o.trail.animate(
      [
        { opacity: 1 },
        {
          transform: `translate3d(${Math.min(o.xw, o.x)}px,0,0) scaleX(${(X - Math.min(o.xw, o.x)) / LONG})`,
          opacity: 1,
          offset: 0.8,
        },
        { transform: `translate3d(${X}px,0,0) scaleX(0)`, opacity: 0 },
      ],
      { ...move, duration: 1000 },
    );
    setTimeout(() => {
      $('.finish', this.box).animate(
        [{ transform: 'scaleX(1)' }, { transform: 'scaleX(3)' }, { transform: 'scaleX(1)' }],
        { duration: 520, easing: 'ease-out' },
      );
      const w = el('i', { class: mine ? 'wave big' : 'wave' });
      w.style.left = this.L + 'px';
      w.style.top = y + 'px';
      this.box.append(w);
      w.animate(
        [
          { transform: 'translate(-50%,-50%) scale(.1)', opacity: 0.9 },
          { transform: 'translate(-50%,-50%) scale(1)', opacity: 0 },
        ],
        { duration: mine ? 1300 : 700, easing: 'cubic-bezier(.1,.7,.3,1)' },
      ).onfinish = () => w.remove();
    }, 330);
    await o.disc
      .animate([{ transform: `translate3d(${o.x}px,0,0)` }, { transform: `translate3d(${X}px,0,0)` }], move)
      .finished.catch(() => {});
    this.on.delete(c.mint);
    o.li.remove();
    return { x: X, y };
  }
}
