// Front page: the race to the bond, the lists, and the coins whose dex was paid for.
import { $, el, api, live, money, num, pct, dir, age, short, bondTag, mountTop } from './common.js';
import { face, paint } from './board-climb.js';
import { Race } from './race.js';
import { CHAINS, chainSign, isSol, mark } from './chains.js';

const phone = matchMedia('(max-width:760px)'),
  calm = matchMedia('(prefers-reduced-motion:reduce)');
const keep = (k, v) => {
  try {
    return v === undefined ? localStorage.getItem('unpaid.' + k) : localStorage.setItem('unpaid.' + k, v);
  } catch {
    return null;
  }
};
const stars = () => {
  try {
    return JSON.parse(keep('stars') || '[]')
      .filter((m) => typeof m === 'string' && /^\w{32,44}$/.test(m))
      .slice(0, 40);
  } catch {
    return [];
  }
};
const LISTS = {
  climbing: ['Not bonded', 'Not bonded'],
  open: ['Bonded', 'Bonded'],
  hot: ['Hot', 'Hot'],
  new: ['New', 'New'],
  home: ['Launched here', 'Ours'],
  paid: ['Dex paid', 'Paid'],
  kept: ['Kept', 'Kept'],
};
const TF = { '5m': '5 min', '1h': '1 hour', '24h': '24 hours' };
const EMPTY = {
  climbing: 'No coin is close to bonding right now.',
  open: 'No coin has bonded since we started watching.',
  hot: 'Nothing is hot right now.',
  new: 'No new coins right now.',
  home: 'No coin has been launched here yet.',
  kept: 'Nothing kept yet.',
};
const FIRST = {
  climbing: 'closest first',
  open: 'newest first',
  hot: 'hottest first',
  new: 'newest first',
  kept: 'last kept',
  paid: 'newest first',
};
const cnt = (v) => (v == null ? '–' : v < 1000 ? String(Math.round(v)) : num(v));
// Coins traded against another coin have no sure price in dollars, so they don't run in the race.
// A curve that is really that full is worth a certain amount. Far below it, the curve has been emptied: not on its way to the bond.
let solUsd = null;
const emptied = (c) => {
  if (!solUsd || !(c.mcap >= 0) || !/^(SOL)?$/.test(c.quote || '')) return false;
  const v = 279.9 + 793.1 * (1 - c.progress / 100);
  return c.mcap < ((0.5 * 32190) / v ** 2) * 1000 * solUsd;
};
const priced = (c) =>
  (!isSol(c) || /^(SOL|USDC|USDT)$/.test(c.quote || 'SOL')) && !c.paper && c.toBondUsd != null && !emptied(c);

const store = new Map(),
  lists = { climbing: [], open: [], hot: [], new: [], home: [], kept: [], top: [], paid: [] },
  rows = new Map(),
  loaded = new Set();
let list = LISTS[keep('list')] ? keep('list') : 'climbing',
  tf = TF[keep('tf')] ? keep('tf') : '5m',
  sort = null,
  order = [],
  sel = null,
  many = 30,
  over = false,
  touched = 0,
  ready = false;
// which chain we look at: all of them, or one
const asked = new URLSearchParams(location.search).get('chain');
let chain = CHAINS[asked] ? asked : asked ? 'all' : CHAINS[keep('chain')] ? keep('chain') : 'all',
  era = 0,
  last = null;
const here = (c) => chain === 'all' || (c.chain || 'sol') === chain,
  quiet = () => chain !== 'all' && !!last?.chains?.[chain]?.loose;
const put = (c) => {
  const o = store.get(c.mint);
  if (o) return Object.assign(o, c);
  store.set(c.mint, c);
  return c;
};
if (list === 'paid' && !phone.matches) list = 'climbing';
if (list === 'kept' && !stars().length) list = 'climbing';

/* ---------- the race ---------- */
const wall = $('#wall'),
  box = $('#race');
const race = new Race({ look: (m) => store.get(m), keep: put, where: () => chain, chime: () => chime() });
const climbing = () =>
  lists.climbing
    .map((m) => store.get(m))
    .filter((c) => c && here(c) && !c.dex && c.progress != null && priced(c))
    .sort((a, b) => b.progress - a.progress || b.born - a.born);
// on a quiet chain every coin of the last day may run, on the others only those that are traded and well on their way
const drawRace = () => {
  const q = quiet(),
    l = climbing().filter(
      (c) => q || c.mint === race.pick?.m || (c.progress >= 30 && (c.vol5m == null || c.vol5m >= 5)),
    );
  race.set(l);
  const on = chain === 'all' ? '' : ' on ' + CHAINS[chain].name,
    st = last?.chains?.[chain],
    say = !loaded.has('climbing')
      ? ''
      : st && !st.live
        ? `Reading ${CHAINS[chain].name}, one moment.`
        : !l.length
          ? `No coin is on its way${on} right now.`
          : '',
    p = $('#quiet');
  if (p._t !== say) {
    p.textContent = p._t = say;
    p.hidden = !say;
  }
  race.hint(
    l.length && q && !l.some((c) => c.vol5m > 0) ? `It is quiet${on}. Nobody traded in the last 5 minutes.` : '',
  );
};
// the race alone in the window, with its own address
const wantsFull = () => new URLSearchParams(location.search).get('view') === 'race';
let full = wantsFull();
const address = () => {
  const q = new URLSearchParams();
  if (full) q.set('view', 'race');
  if (chain !== 'all') q.set('chain', chain);
  return '/' + (q.size ? '?' + q : '');
};
const setFull = () => {
  document.body.classList.toggle('full', full);
  const b = $('#full');
  b.textContent = full ? 'Back to the lists' : 'Full view';
  b.setAttribute('aria-pressed', full);
};
setFull();
const turnFull = () => {
  setFull();
  scrollTo(0, 0);
  race.still(drawRace);
  if (!showing) drawShelf();
  render(true);
};
$('#full').onclick = () => {
  full = !full;
  history.pushState(null, '', address());
  turnFull();
};
addEventListener('popstate', () => {
  if (wantsFull() !== full) {
    full = !full;
    turnFull();
  }
  history.replaceState(null, '', address());
});

/* ---------- behind the line: the newest dexes ---------- */
const shelf = $('#opened'),
  doors = new Map();
const door = (c) => {
  let d = doors.get(c.mint);
  if (!d) {
    d = { f: face(c), b: el('b'), t: el('span', { class: 'dim' }) };
    d.a = el('a', { href: '/c/' + c.mint, class: 'door' }, d.f, mark(c), el('span', { class: 'two' }, d.b, d.t));
    d.a._face = d.f;
    doors.set(c.mint, d);
  }
  paint(d.f, c);
  const n = c.symbol || short(c.mint),
    t = c.dexAt ? age(c.dexAt) + ' ago' : '';
  if (d.n !== n) d.b.textContent = d.n = n;
  if (d.w !== t) d.t.textContent = d.w = t;
  return d.a;
};
const drawShelf = (from) => {
  const cs = lists.open
      .map((m) => store.get(m))
      .filter((c) => c && here(c))
      .slice(0, race.n),
    next =
      cs.length || !loaded.has('open') || chain === 'all'
        ? cs.map(door)
        : ((noDoor.textContent = `No bond on ${CHAINS[chain].short} seen yet.`), [noDoor]);
  if (next.length === shelf.children.length && next.every((n, i) => shelf.children[i] === n)) return;
  const old = new Map([...shelf.children].map((n) => [n, n.offsetTop]));
  shelf.replaceChildren(...next);
  for (const m of doors.keys()) if (!cs.some((c) => c.mint === m)) doors.delete(m);
  if (calm.matches || document.hidden || !old.size) return;
  const move = { duration: 620, easing: 'cubic-bezier(.22,1,.36,1)' },
    seen = [{ opacity: 0 }, { opacity: 1 }];
  for (const n of next)
    if (n === noDoor) continue;
    else if (n === from?.a) {
      const p = n._face.getBoundingClientRect(),
        r = box.getBoundingClientRect();
      n._face.animate(
        [
          {
            transform: `translate(${r.left + from.x - p.left - p.width / 2}px,${r.top + from.y - p.top - p.height / 2}px)`,
          },
          { transform: 'none' },
        ],
        move,
      );
      for (const w of [...n.children].slice(1)) w.animate(seen, move);
    } else if (old.has(n)) {
      const d = old.get(n) - n.offsetTop;
      if (d) n.animate([{ transform: `translateY(${d}px)` }, { transform: 'none' }], move);
    } else n.animate(seen, move);
};
const shelfNow = () => {
  if (!showing) drawShelf();
};
const noDoor = el('span', { class: 'none dim' });
const waiting = [];
let showing = false;
const bonded = async (c) => {
  if (c.mint === race.pick?.m) {
    put(c);
    setTimeout(() => race.won(c), 600);
  }
  if (!here(c)) return;
  put(c);
  if (lists.open.includes(c.mint) || waiting.some((w) => w.mint === c.mint)) return;
  waiting.push(c);
  if (showing) return;
  showing = true;
  while (waiting.length) {
    const c = waiting[0],
      x = waiting.length < 3 || c.mint === race.pick?.m ? await race.bonds(c) : null;
    waiting.shift();
    lists.climbing = lists.climbing.filter((m) => m !== c.mint);
    if (!lists.open.includes(c.mint)) lists.open.unshift(c.mint);
    if (x) chime();
    drawShelf(x && { a: door(c), ...x });
    render();
  }
  showing = false;
};

/* ---------- sound, only when switched on ---------- */
let ac = null;
const snd = $('#sound');
const setSound = (on) => {
  keep('sound', on ? '1' : '0');
  snd.textContent = on ? 'Sound on' : 'Sound off';
  snd.setAttribute('aria-pressed', on);
  if (on) {
    ac ||= new AudioContext();
    ac.resume();
  } else ac?.suspend();
};
const chime = () => {
  if (!ac || ac.state !== 'running') return;
  const t = ac.currentTime;
  for (const [f, at] of [
    [392, 0],
    [587.3, 0.11],
  ]) {
    const o = ac.createOscillator(),
      v = ac.createGain();
    o.type = 'sine';
    o.frequency.value = f;
    v.gain.setValueAtTime(0, t + at);
    v.gain.linearRampToValueAtTime(0.07, t + at + 0.015);
    v.gain.exponentialRampToValueAtTime(0.0005, t + at + 0.5);
    o.connect(v).connect(ac.destination);
    o.start(t + at);
    o.stop(t + at + 0.55);
  }
};
snd.onclick = () => {
  const on = snd.getAttribute('aria-pressed') !== 'true';
  setSound(on);
  if (on) chime();
};
if (keep('sound') === '1') addEventListener('pointerdown', () => setSound(true), { once: true });

/* ---------- lists ---------- */
// "0 traders" next to a volume cannot be true, then we just don't know it yet
const crowd = (c) => (!c.traders1h && (c.vol5m > 0 || c.vol1h > 0) ? null : c.traders1h);
const COLS = {
  coin: ['Coin'],
  mcap: ['Value', (c) => c.mcap, () => 'mcap'],
  ch: ['Change', (c) => c['ch' + tf], () => 'ch' + tf],
  vol: ['Volume', (c) => c['vol' + tf], () => 'vol' + tf],
  traders: ['Traders, 1 h', (c) => crowd(c), () => 'traders1h'],
  spark: ['Last hour'],
  to: ['Bonded or not'],
};
const head = $('#head'),
  rowbox = $('#rows'),
  sortsel = $('#sortsel'),
  tabs = $('#tabs');
// "Just bonded" sorted by a number means all open dexes, sorted by the server
const src = () => (list === 'open' && sort ? 'top' : list);
const setSort = (k) => {
  sort = k && sort !== k ? k : null;
  order = [];
  many = 30;
  heads();
  if (src() === 'top') {
    lists.top = [];
    loaded.delete('top');
    load('top');
  }
  render(true);
};
const heads = () => {
  head.replaceChildren(
    ...Object.entries(COLS).map(([k, [w, v]]) => {
      const t = w;
      return v
        ? el('button', {
            type: 'button',
            class: k + (sort === k ? ' on' : ''),
            text: t,
            'aria-label': `Sort by ${t}`,
            onclick: () => setSort(k),
          })
        : el('span', { class: k, text: t });
    }),
  );
  sortsel.replaceChildren(
    el('option', { value: '', text: FIRST[list] }),
    ...Object.entries(COLS)
      .filter((c) => c[1][1])
      .map(([k, [w]]) => el('option', { value: k, text: w.toLowerCase() })),
  );
  sortsel.value = sort || '';
  const ks = Object.keys(LISTS).filter(
    (k) => (k !== 'kept' || stars().length || list === 'kept') && (k !== 'home' || chain === 'all' || chain === 'sol'),
  ); // coins are launched here on Solana only
  if (tabs._k !== ks.join()) {
    tabs._k = ks.join();
    tabs.replaceChildren(
      ...ks.map((k) =>
        el(
          'button',
          { type: 'button', 'data-k': k, onclick: () => pick(k) },
          el('span', { class: 'long', text: LISTS[k][0] }),
          el('span', { class: 'brief', text: LISTS[k][1] }),
        ),
      ),
    );
  }
  for (const b of tabs.children) b.setAttribute('aria-pressed', b.dataset.k === list);
  for (const b of $('#tf').children) b.setAttribute('aria-pressed', b.dataset.k === tf);
  document.body.dataset.list = list;
};
sortsel.onchange = () => {
  sort = null;
  setSort(sortsel.value || null);
};
$('#tf').append(
  ...Object.entries(TF).map(([k, w]) =>
    el(
      'button',
      {
        type: 'button',
        'data-k': k,
        onclick: () => {
          tf = k;
          keep('tf', k);
          if (src() === 'top') setSort(((sort = null), 'ch'));
          heads();
          render(true);
        },
      },
      el('span', { class: 'long', text: w }),
      el('span', { class: 'brief', text: k }),
    ),
  ),
);
const pick = (k) => {
  if (list === k) return;
  list = k;
  keep('list', k);
  sort = null;
  sel = null;
  order = [];
  many = 30;
  heads();
  render(true);
  load(k);
  const t = $('.under').offsetTop - 56;
  if (scrollY > t) scrollTo({ top: t });
};
$('#more').onclick = () => {
  many += 30;
  render(true);
};

const SVG = 'http://www.w3.org/2000/svg';
const makeRow = (c) => {
  const t = (cls, tag = 'span') => el(tag, { class: cls }),
    r = {
      f: face(c, 36),
      sym: t('', 'b'),
      age: t('dim age'),
      sub: t('dim sub'),
      out: el('span', { class: 'out down', text: 'creator sold all' }),
      mc: t('mcap'),
      ch: t('ch'),
      vol: t('vol'),
      tr: t('traders'),
      to: t('to'),
      tag: bondTag(c),
      left: t('left dim'),
      old: {},
    };
  const svg = document.createElementNS(SVG, 'svg');
  svg.setAttribute('viewBox', '0 0 96 26');
  svg.setAttribute('preserveAspectRatio', 'none');
  r.pl = document.createElementNS(SVG, 'polyline');
  svg.append(r.pl);
  r.a = el(
    'a',
    { class: 'r', href: '/c/' + c.mint, tabIndex: -1 },
    el(
      'span',
      { class: 'coin' },
      r.f,
      mark(c),
      el(
        'span',
        { class: 'two' },
        el('span', { class: 'l1' }, r.sym, r.age),
        el('span', { class: 'l2' }, r.sub, r.out),
      ),
    ),
    r.mc,
    r.ch,
    r.vol,
    r.tr,
    el('span', { class: 'spark' }, svg),
    r.to,
  );
  r.a._face = r.f;
  if (phone.matches) r.sub.before(r.tag);
  else r.to.append(r.tag, r.left);
  return r;
};
const txt = (r, k, n, v) => {
  if (r.old[k] !== v) {
    r.old[k] = v;
    n.textContent = v;
  }
};
const cls = (r, k, n, v) => {
  if (r.old['.' + k] !== v) {
    r.old['.' + k] = v;
    n.className = v;
  }
};
// what we don't know yet stays empty
const val = (r, k, n, v, c = '') => {
  txt(r, k, n, v === '–' ? '' : v);
  cls(r, k, n, k + (c ? ' ' + c : ''));
};
const way = (c, tail = ' to go') =>
  c.dex ? (c.dexAt ? age(c.dexAt) + ' ago' : 'bonded') : c.toBondUsd != null ? money(c.toBondUsd) + tail : '–';
const same = (s) =>
  String(s || '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
const fill = (r, c) => {
  const ch = c['ch' + tf],
    small = phone.matches;
  paint(r.f, c);
  txt(r, 'sym', r.sym, c.symbol || short(c.mint));
  txt(r, 'age', r.age, c.born ? age(c.born) : '');
  txt(r, 'sub', r.sub, small ? (c.dex && !c.dexAt ? '' : way(c)) : same(c.name) === same(c.symbol) ? '' : c.name || '');
  const out = c.creatorHeldPct != null && c.creatorHeldPct <= 0.005 && c.creatorSold > 0;
  if (r.old.out !== out) r.out.hidden = !(r.old.out = out);
  val(r, 'mcap', r.mc, money(c.mcap));
  val(r, 'ch', r.ch, pct(ch), dir(ch));
  val(r, 'vol', r.vol, money(c['vol' + tf]));
  val(r, 'traders', r.tr, cnt(crowd(c)));
  r.tag.set(c);
  if (!small) txt(r, 'left', r.left, c.dex && !c.dexAt ? '' : way(c));
  const sp = c.spark || [],
    key = sp.length + ':' + sp[sp.length - 1] + ':' + sp[0];
  if (!small && r.old.sp !== key) {
    r.old.sp = key;
    const v = sp.filter((x) => x > 0),
      lo = Math.min(...v),
      hi = Math.max(...v);
    r.pl.setAttribute(
      'points',
      v.length > 2
        ? v
            .map(
              (x, i) =>
                `${((i / (v.length - 1)) * 94 + 1).toFixed(1)},${(23 - (hi > lo ? (x - lo) / (hi - lo) : 0.5) * 20).toFixed(1)}`,
            )
            .join(' ')
        : '',
    );
  }
};
const wanted = () => {
  let l = (list === 'climbing' ? climbing().map((c) => c.mint) : lists[src()]).filter(
    (m) => store.has(m) && (list === 'kept' || here(store.get(m))),
  );
  if (list === 'open' && !sort) l = [...l].sort((a, b) => (store.get(b).dexAt || 0) - (store.get(a).dexAt || 0));
  if (sort) {
    const f = COLS[sort][1];
    l = [...l].sort((a, b) => {
      const x = f(store.get(a)),
        y = f(store.get(b));
      return x == null ? (y == null ? 0 : 1) : y == null ? -1 : y - x;
    });
  }
  return l;
};
let turned = 0;
// Only the rows on the screen (and a few more) are made and kept fresh, the others wait until they come near.
const render = (force) => {
  if (!ready || document.hidden) return;
  const top = rowbox.getBoundingClientRect().top,
    all = wanted(),
    next = all.slice(0, many),
    now = performance.now(),
    hold = !force && order.length && (over || now - touched < 2500 || now - turned < 2500);
  if (!hold) {
    order = next;
    turned = now;
  }
  const rh = phone.matches ? 64 : 56,
    from = -top / rh - 5,
    to = (innerHeight - top) / rh + 5,
    shown = new Set(order);
  for (const [m, r] of rows)
    if (!shown.has(m)) {
      r.a.remove();
      rows.delete(m);
    }
  const frag = document.createDocumentFragment();
  order.forEach((m, i) => {
    const c = store.get(m);
    let r = rows.get(m);
    const near = i > from && i < to;
    if (!c || (!r && !near && m !== sel)) return;
    const nu = !r;
    if (nu) rows.set(m, (r = makeRow(c)));
    if (nu || near)
      try {
        fill(r, c);
      } catch (e) {
        console.warn('row', m, e.message);
      }
    if (r.i !== i || r.rh !== rh) r.a.style.transform = `translateY(${i * rh}px)`;
    r.i = i;
    r.rh = rh;
    if (r.sel !== (m === sel)) r.a.classList.toggle('sel', (r.sel = m === sel));
    if (nu) frag.append(r.a);
  });
  if (frag.childNodes.length) rowbox.append(frag);
  const h = Math.max(order.length, loaded.has(src()) ? 1 : 12) * rh + 'px';
  if (rowbox._h !== h) rowbox.style.height = rowbox._h = h;
  const e = $('#empty'),
    et =
      order.length || list === 'paid'
        ? ''
        : loaded.has(src())
          ? chain !== 'all' && last?.chains?.[chain] && !last.chains[chain].live
            ? `Reading ${CHAINS[chain].name}, one moment.`
            : quiet() && list !== 'open' && list !== 'kept'
              ? `No coins on ${CHAINS[chain].name} right now. New ones show up here by themselves.`
              : EMPTY[list] || ''
          : '';
  e.hidden = !et;
  if (e._t !== et) e.textContent = e._t = et;
  $('#more').hidden = all.length <= many || list === 'paid';
};
// One thing per picture: first the race, then the list, so no picture has to wait long.
let turn = 0;
const todo = new Set(),
  soon = (what) => {
    if (document.hidden) return;
    todo.add(what);
    turn ||= requestAnimationFrame(step);
  };
const step = () => {
  turn = 0;
  const f = todo.values().next().value;
  if (!f) return;
  todo.delete(f);
  f();
  if (todo.size) turn = requestAnimationFrame(step);
};
rowbox.addEventListener('pointerover', (e) => {
  if (e.pointerType === 'mouse') over = true;
});
rowbox.addEventListener('pointerleave', () => {
  over = false;
  setTimeout(render, 250);
});
for (const ev of ['touchstart', 'touchmove'])
  rowbox.addEventListener(
    ev,
    () => {
      touched = performance.now();
    },
    { passive: true },
  );
addEventListener(
  'scroll',
  () => {
    touched = performance.now();
    soon(render);
  },
  { passive: true },
);
const go = (d) => {
  const i = order.indexOf(sel),
    n = Math.max(0, Math.min(order.length - 1, i < 0 ? 0 : i + d));
  sel = order[n];
  touched = performance.now();
  render();
  rows.get(sel)?.a.scrollIntoView({ block: 'nearest' });
  race.ring(sel);
};
addEventListener('keydown', (e) => {
  if (
    /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) ||
    e.ctrlKey ||
    e.metaKey ||
    e.altKey ||
    $('dialog[open]')
  )
    return;
  const k = e.key,
    here = document.activeElement === rowbox;
  if (/^[1-6]$/.test(k)) return tabs.children[k - 1]?.offsetWidth && pick(tabs.children[k - 1].dataset.k);
  if (k === 'j' || (k === 'ArrowDown' && here)) {
    e.preventDefault();
    go(1);
  }
  if (k === 'k' || (k === 'ArrowUp' && here)) {
    e.preventDefault();
    go(-1);
  }
  if (k === 'Enter' && sel && (here || document.activeElement === document.body)) rows.get(sel)?.a.click();
  if (k === 'Escape') {
    sel = null;
    race.ring(null);
    render();
  }
});
rowbox.addEventListener('blur', () => {
  sel = null;
  race.ring(null);
  soon(render);
});

/* ---------- dex paid ---------- */
const paidRows = new Map();
let paidOk = false;
const drawPaid = () => {
  if (document.hidden) return;
  const cs = lists.paid
      .map((m) => store.get(m))
      .filter((c) => c && here(c))
      .slice(0, phone.matches ? 40 : 12),
    b = $('#paid-list');
  $('#paid-say').textContent = cs.length
    ? 'Paid $10 here to open early. Says nothing about the coin.'
    : paidOk
      ? "Pay $10 and a coin's dex opens before it bonds."
      : '\u00a0';
  const next = cs.map((c) => {
    let r = paidRows.get(c.mint);
    if (!r) {
      r = { f: face(c, 32), b: el('b'), s: bondTag(c), v: el('span'), t: el('span', { class: 'dim' }), old: {} };
      r.a = el(
        'a',
        { class: 'p', href: '/c/' + c.mint },
        r.f,
        mark(c),
        el('span', { class: 'two' }, r.b, r.s),
        el('span', { class: 'end' }, r.v, r.t),
      );
      r.a._face = r.f;
      paidRows.set(c.mint, r);
    }
    paint(r.f, c);
    txt(r, 'b', r.b, c.symbol || short(c.mint));
    r.s.set(c);
    txt(r, 'v', r.v, money(c.mcap));
    txt(r, 't', r.t, c.dexPaidAt ? `paid ${age(c.dexPaidAt)} ago` : 'paid');
    return r.a;
  });
  if (next.length !== b.children.length || next.some((n, i) => b.children[i] !== n)) b.replaceChildren(...next);
};
const loadPaid = async () => {
  const o = await api('/paid').catch(() => null);
  paidOk = true;
  if (o?.coins) {
    o.coins.forEach(put);
    lists.paid = o.coins.map((c) => c.mint);
    $('#paid-mode').textContent = o.practice ? 'practice' : '';
  }
  drawPaid();
};

/* ---------- data ---------- */
const top = mountTop(),
  count = $('#count'),
  chainbox = $('#chains');
const drawChains = () => {
  for (const b of chainbox.children) b.setAttribute('aria-pressed', b.dataset.k === chain);
  chainbox.classList.toggle('one', chain !== 'all');
  const b = chainbox.querySelector('[aria-pressed=true]');
  if (b && chainbox.scrollWidth > chainbox.clientWidth)
    chainbox.scrollLeft = b.offsetLeft - (chainbox.clientWidth - b.offsetWidth) / 2;
};
const toChain = (k) => {
  if (chain === k) return;
  chain = k;
  era++;
  keep('chain', k);
  history.replaceState(null, '', address());
  drawChains();
  loaded.clear();
  sel = null;
  order = [];
  many = 30;
  if (list === 'home') {
    list = 'climbing';
    keep('list', list);
  }
  if (last) onStatus(last);
  heads();
  race.low = null;
  race.still(drawRace);
  if (!showing) drawShelf();
  render(true);
  drawPaid();
  load('climbing');
  load('open');
  if (src() !== 'climbing' && src() !== 'open') load(src());
};
chainbox.append(
  ...['all', ...Object.keys(CHAINS)].map((k) =>
    el(
      'button',
      { type: 'button', 'data-k': k, onclick: () => toChain(k) },
      k === 'all' ? null : chainSign(k),
      el('span', {
        text: k === 'all' ? 'All chains' : CHAINS[k].short,
        'data-w': k === 'all' ? 'All chains' : CHAINS[k].short,
      }),
    ),
  ),
);
drawChains();
const load = async (k) => {
  if (k === 'paid') return loadPaid();
  if (k === 'kept') {
    const all = stars();
    (await Promise.all(all.map((m) => api('/coin/' + m).catch(() => null)))).forEach((c) => c && put(c));
    lists.kept = all.filter((m) => store.has(m));
    loaded.add(k);
    return render();
  }
  const e = era,
    s = (k === 'top' && sort ? '&sort=' + COLS[sort][2]() : '') + (chain === 'all' ? '' : '&chain=' + chain),
    o = await api(`/board?list=${k}&limit=${k === 'climbing' ? 120 : k === 'open' ? 60 : 90}${s}`).catch(() => null);
  if (!o || e !== era || (k === 'top' && src() !== 'top')) return;
  o.coins.forEach(put);
  const w = waiting.map((c) => c.mint),
    before = lists[k];
  lists[k] = o.coins.map((c) => c.mint).filter((m) => !w.includes(m));
  if (k === 'climbing') lists[k].push(...before.filter((m) => w.includes(m)));
  loaded.add(k);
  if (o.status) onStatus(o.status);
  if (k === 'climbing') soon(drawRace);
  if (k === 'open' && !showing) soon(shelfNow);
  if (k === src()) soon(render);
};
const say = (t, bad) => {
  if (count._t !== t) {
    count.textContent = count._t = t;
    count.className = bad ? 'down' : '';
    count.setAttribute('aria-live', bad ? 'polite' : 'off');
  }
};
const onStatus = (s) => {
  top?.(s);
  last = s;
  if (s.solUsd) solUsd = s.solUsd;
  const cs = s.chains || {},
    one = cs[chain];
  for (const b of chainbox.children) b.hidden = !!s.chains && !/^(all|sol)$/.test(b.dataset.k) && !cs[b.dataset.k];
  if (one) {
    wall.classList.toggle('old', !one.live);
    if (!one.live) return say(`Reading ${CHAINS[chain].name}, one moment`);
  } else wall.classList.toggle('old', !s.live);
  if (!one && !s.live)
    return say(s.lagMs ? `Data is late by ${age((s.now || Date.now()) - s.lagMs)}` : 'Data is late', true);
  const sum = (k) =>
      one ? one[k] : s[k] + (chain === 'all' ? Object.values(cs).reduce((a, x) => a + (x.live ? x[k] : 0), 0) : 0),
    since = one ? one.since : s.since,
    day = since && (s.now || Date.now()) - since > 864e5;
  say(
    `${one?.loose ? cnt(one.there) + ' not bonded' : cnt(sum('climbing')) + ' climbing'}, ${cnt(sum('bonded24h'))} bonded ${day ? 'in 24 h' : 'since ' + new Date(since || Date.now()).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}`,
  );
};
let stop = null;
const start = () => {
  stop = live('/live', {
    status: onStatus,
    lost: () => {
      top?.(null);
      wall.classList.add('old');
      say('No connection, trying again', true);
    },
    open: bonded,
    tick: (cs) => {
      for (const c of cs) {
        const o = store.get(c.mint);
        if (!o && (c.dex || !here(c) || !(c.progress > 60) || !c.name)) continue;
        put(c);
        if (!o) lists.climbing.push(c.mint);
      }
      soon(drawRace);
      soon(render);
    },
  });
};
const every = (ms, f) =>
  setInterval(() => {
    if (!document.hidden && stop) f();
  }, ms);
every(15000, () => load('climbing'));
every(7000, () => {
  if (!['climbing', 'kept', 'paid', 'open'].includes(list) || src() === 'top') load(src());
});
every(20000, () => {
  loadPaid();
  if (list === 'kept') load('kept');
  if (!showing) load('open');
});
every(5000, () => {
  drawShelf();
  for (const n of lists.open.slice(0, 12)) store.has(n) && doors.has(n) && door(store.get(n));
  drawPaid();
});
every(30000, () => {
  const used = new Set(Object.values(lists).flat());
  if (store.size > 900)
    for (const m of store.keys()) if (!used.has(m) && !rows.has(m) && m !== race.pick?.m) store.delete(m);
});
document.addEventListener('visibilitychange', () => {
  if (!document.hidden && stop) {
    race.still(drawRace);
    race.ask();
    load('climbing');
    if (!showing) load('open');
    render(true);
    drawPaid();
  }
});
phone.addEventListener('change', () => {
  rows.forEach((r) => r.a.remove());
  rows.clear();
  if (list === 'paid' && !phone.matches) pick('climbing');
  heads();
  render(true);
});
// The clicked coin's logo glides into its dex. The page is kept while you are away, so going back is instant.
document.addEventListener('click', (e) => {
  const f = e.target.closest?.('a')?._face;
  if (f && !e.defaultPrevented && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.button === 0)
    f.style.viewTransitionName = 'coin-logo';
});
addEventListener('pagehide', () => {
  stop?.();
  stop = null;
});
addEventListener('pageshow', (e) => {
  if (!e.persisted) return;
  start();
  heads();
  load('climbing');
  load('open');
  if (list !== 'climbing' && list !== 'open') load(src());
  setTimeout(
    () =>
      document.querySelectorAll('[style*="coin-logo"]').forEach((n) => {
        n.style.viewTransitionName = '';
      }),
    700,
  );
});

heads();
start();
// the ad, if there is one, takes its place before the lists show, so nothing moves afterwards
const ad = $('#ad'),
  adDone = new Promise((ok) => {
    new MutationObserver((_, o) => {
      o.disconnect();
      ok();
    }).observe(ad, { childList: true, attributes: true });
    setTimeout(ok, 600);
  });
import('/js/ads.js').then((m) => m.mountAd(ad, 'board')).catch(() => {});
adDone.then(() => {
  ready = true;
  document.body.classList.add('ready');
  render(true);
});
load('climbing');
load('open');
loadPaid();
if (list !== 'climbing' && list !== 'open' && list !== 'paid') load(list);
