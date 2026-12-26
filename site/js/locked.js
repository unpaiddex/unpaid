// Locked supply: every coin is a block on one line of time. Its height is how much is locked (bent a little, so that small ones can be seen next to big ones; the number stands beside it), its length is until when. The slider moves everything to a later day.
import { $, age, api, chainNow, coinImg, el, money, mountTop, num } from './common.js';
const top = mountTop(),
  DAY = 86400,
  CAP = 4.2 * 365.25 * DAY,
  calm = matchMedia('(prefers-reduced-motion:reduce)'),
  NS = 'http://www.w3.org/2000/svg';
const chart = $('#chart'),
  list = $('#rows'),
  soft = $('#softrows'),
  at = $('#at'),
  when = $('#when'),
  rows = new Map(),
  softs = new Map();
let data = null,
  t0 = 0,
  span = 365 * DAY,
  width = 0,
  moved = false,
  more = false;
const FEW = 20;

const date = (s) => new Date(s * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const share = (v) =>
  v >= 99.95 ? '100%' : v >= 10 ? v.toFixed(1) + '%' : v >= 0.1 ? v.toFixed(2) + '%' : v > 0 ? 'under 0.1%' : '0%';
// the near future gets more room than the far one; the marks on top say how much
const BEND = 0.5,
  x = (s) => Math.min(1, Math.max(0, (s - t0) / span)) ** BEND,
  back = (f) => t0 + span * f ** (1 / BEND);
// what is still locked at a moment, read from the steps
const still = (st, s, k = 1) => {
  if (!st.length || s <= st[0][0]) return st[0]?.[k] || 0;
  let a = st[0];
  for (const b of st) {
    if (b[0] > s) return a[0] === b[0] ? b[k] : a[k] + ((b[k] - a[k]) * (s - a[0])) / (b[0] - a[0]);
    a = b;
  }
  return 0;
};

const words = (r, f) => {
  const n = f.first / 1000,
    u = f.until / 1000,
    rest = f.last - f.until > 30 * 864e5 ? ', a small rest later' : '',
    by =
      f.ownPct >= f.pct * 0.995 ? ', locked by the creator' : f.ownPct >= 0.01 ? `, ${num(f.own)} by the creator` : '';
  return [
    u - n < DAY
      ? `Opens ${date(n)}${rest}`
      : f.drip
        ? `Opens little by little until ${date(u)}${rest}`
        : `Opens ${date(n).replace(new RegExp(` ${new Date(u * 1000).getFullYear()}$`), '')} to ${date(u)}${rest}`,
    `${num(f.coins)} coins${by}`,
    r.burned?.pct >= 0.1 ? `${share(r.burned.pct)} burned` : '',
  ].filter(Boolean);
};
const svg = (t, a = {}) => {
  const n = document.createElementNS(NS, t);
  for (const k in a) n.setAttribute(k, a[k]);
  return n;
};
const make = (r, k) => {
  const o = { was: '' },
    a = (o.a = el('a', { class: 'coin', href: '/c/' + r.mint }));
  o.face = coinImg(r, 44);
  o.sym = el('b');
  o.val = el('span', { class: 'dim' });
  a.append(o.face, el('span', { class: 'who' }, o.sym, o.val));
  o.pct = el('span', { class: 'pct' });
  o.svg = svg('svg', { 'aria-hidden': 'true' });
  o.gone = svg('path', { class: 'gone' });
  o.all = svg('path', { class: 'all' });
  o.own = svg('path', { class: 'own' });
  const g = svg('g', { class: 'live' });
  g.append(o.all, o.own);
  o.svg.append(o.gone, g);
  o.cap = el('p', { class: 'cap' });
  o.clock = el('p', { class: 'clock' });
  o.li = el(
    'li',
    { class: 'lrow' },
    a,
    o.pct,
    el('div', { class: 'block' }, o.svg),
    el('div', { class: 'under' }, o.clock, o.cap),
  );
  return o;
};
const shape = (st, k, thick, H) => {
  if (!st.some((p) => p[k] > 0)) return '';
  const pts = st.map((p) => [+(x(p[0]) * width).toFixed(1), p[k] > 0 ? Math.max(3, thick(p[k])) : 0]);
  let last = pts.length - 1;
  while (last > 0 && pts[last][1] === 0) last--;
  const l = pts.slice(0, last + 1);
  if (st.at(-1)[0] > t0 + span) l.push([width, l.at(-1)[1]]);
  return `M0 ${H}L${l.map(([a, b]) => `${a} ${(H - b).toFixed(1)}`).join('L')}L${l.at(-1)[0]} ${H}Z`;
};
const draw = (o, r, f, i, thick, H, big) => {
  o.r = r;
  o.f = f;
  const h = Math.ceil(Math.max(3, thick(f.pct)));
  o.li.classList.toggle('big', !!big);
  o.svg.setAttribute('height', h);
  o.svg.style.height = h + 'px';
  const all = shape(f.steps, 1, thick, h),
    own = shape(f.steps, 2, thick, h);
  o.all.setAttribute('d', all);
  o.gone.setAttribute('d', all);
  o.own.setAttribute('d', own);
  const sym = r.symbol || '?';
  if (o.sym.textContent !== sym) o.sym.textContent = sym;
  o.sym.title = r.name || '';
  o.val.textContent = r.mcap ? money(r.mcap) : '–';
  const w = words(r, f),
    t = w.join('. ');
  if (o.said !== t) {
    o.said = t;
    o.cap.replaceChildren(...w.map((t) => el('span', { text: t })));
    o.a.setAttribute('aria-label', `${r.symbol}: ${share(f.pct)} locked. ${t}.`);
  }
  o.clock.hidden = !big;
};
const sync = (map, box, l, key, big) => {
  const most = Math.max(...l.map((r) => r[key].pct), 0.5),
    H = innerWidth < 760 ? 52 : 84,
    thick = (v) => H * (v / most) ** 0.6,
    had = new Map([...map].map(([m, o]) => [m, o.li.offsetTop]));
  l.forEach((r, i) => {
    let o = map.get(r.mint);
    const fresh = !o;
    if (fresh) {
      map.set(r.mint, (o = make(r)));
      if (!calm.matches) {
        o.li.style.setProperty('--i', Math.min(i, 14));
        o.li.classList.add('in');
        setTimeout(() => o.li.classList.remove('in'), 1800);
      }
    }
    if (box.children[i] !== o.li) box.insertBefore(o.li, box.children[i] || null);
    draw(o, r, r[key], i, thick, H, big && i === 0);
  });
  for (const [m, o] of map)
    if (!l.some((r) => r.mint === m)) {
      o.li.remove();
      map.delete(m);
    }
  if (!calm.matches)
    for (const [m, o] of map) {
      const d = had.get(m) - o.li.offsetTop;
      if (d)
        o.li.animate([{ transform: `translateY(${d}px)` }, { transform: 'none' }], {
          duration: 420,
          easing: 'cubic-bezier(.2,.7,.2,1)',
        });
    }
};
const ticks = () => {
  const M = 30.44 * DAY,
    Y = 365.25 * DAY,
    want = [
      [M, '1 month'],
      [3 * M, '3 months'],
      [6 * M, '6 months'],
      [Y, '1 year'],
      [2 * Y, '2 years'],
      [3 * Y, '3 years'],
      [4 * Y, '4 years'],
      [5 * Y, '5 years'],
    ],
    gap = width < 520 ? 66 : 92,
    put = [];
  // the years matter most, the months fill the gaps
  for (const w of [...want.slice(3), want[2], want[1], want[0]]) {
    if (w[0] >= span * 0.985) continue;
    const px = x(t0 + w[0]) * width;
    if (px > 84 && px < width - 26 && put.every((p) => Math.abs(p[0] - px) >= gap)) put.push([px, w[1]]);
  }
  put.push([0, 'Today']);
  $('#ticks').replaceChildren(
    ...put.map(([p, t]) => el('span', { text: t, style: `left:${p}px`, class: p ? '' : 'zero' })),
  );
  $('#grid').replaceChildren(...put.filter((p) => p[0]).map(([p]) => el('i', { style: `left:${p}px` })), line);
};
const line = el('b');
// the slider: every number is what is still locked on that day
const move = () => {
  const f = at.value / 1000,
    s = f ? back(f) : t0,
    on = (moved = f > 0);
  chart.style.setProperty('--x', x(s) * width + 'px');
  chart.classList.toggle('moved', on);
  when.textContent = on ? `Still locked on ${date(s)}` : 'Locked today';
  at.setAttribute('aria-valuetext', on ? date(s) : 'Today');
  for (const o of rows.values()) {
    const v = on ? still(o.f.steps, s) : o.f.pct,
      t = on && v < o.f.pct * 0.0005 ? '0%' : share(v);
    if (o.pct.textContent !== t) o.pct.textContent = t;
    o.pct.classList.toggle('none', t === '0%');
  }
};
const paint = () => {
  if (!data) return;
  const l = data.rows.filter((r) => r.fixed?.steps?.length),
    e = data.early.filter((r) => r.early?.steps?.length);
  const shown = more ? l : l.slice(0, FEW),
    b = $('#all');
  b.hidden = shown.length === l.length;
  b.textContent = `Show all ${l.length}`;
  chart.hidden = !l.length;
  $('#soft').hidden = !e.length;
  const ends = [...shown.map((r) => r.fixed), ...e.map((r) => r.early)].map((f) => f.until / 1000 - t0);
  span = Math.min(CAP, Math.max(30 * DAY, ...ends)) * 1.02;
  if (l.length) {
    width = $('#scale').clientWidth;
    ticks();
    sync(rows, list, shown, 'fixed', true);
    move();
  }
  if (e.length) {
    width = soft.querySelector('.block')?.clientWidth || width || innerWidth - 32;
    sync(softs, soft, e, 'early');
    if (l.length) width = $('#scale').clientWidth;
    for (const o of softs.values()) o.pct.textContent = share(o.f.pct);
  }
  const w = $('#wait'),
    busy = data.checked < Math.min(data.of, 40) || !data.of;
  w.hidden = l.length > 0 && !busy;
  if (!w.hidden)
    w.textContent =
      data.of && data.checked >= data.of
        ? 'None of the coins we checked has supply locked right now.'
        : `Reading the locks from Solana, one coin after the other. ${data.checked} of ${data.of || '…'} so far.`;
  $('#read').textContent = data.checked
    ? `Read from Solana, the locks at Streamflow and Jupiter Lock. ${data.checked} of the ${data.of} busiest and biggest bonded coins checked${data.last ? `, the last one ${age(data.last)} ago` : ''}${data.oldest && data.checked > 1 ? `, all within the last ${age(data.oldest)}` : ''}. Shown from ${data.small}% up. Locks on other chains are not read.`
    : 'Only Solana: locks on other chains are not read.';
  tick();
};
const tick = () => {
  const o = rows.get(data?.rows[0]?.mint);
  if (!o?.f) return;
  let s = Math.max(0, Math.floor(((o.f.next || 0) - chainNow()) / 1000));
  const d = (s / 86400) | 0,
    p = (n) => String(n).padStart(2, '0');
  s %= 86400;
  const what =
      o.f.nextPct > o.f.pct * 0.98 || o.f.until - o.f.first < 864e5 ? 'Opens in' : `${share(o.f.nextPct)} opens in`,
    t = !o.f.next
      ? ''
      : `${what} ${d ? d + (d === 1 ? ' day ' : ' days ') : ''}${p((s / 3600) | 0)}:${p(((s % 3600) / 60) | 0)}:${p(s % 60)}`;
  if (o.clock.textContent !== t) o.clock.textContent = t;
  o.clock.hidden = !t || !o.li.classList.contains('big');
};
const load = async () => {
  try {
    const o = await api('/locked');
    data = o;
    if (!moved || !t0) t0 = o.now / 1000;
    top?.({ live: true, now: o.now });
    paint();
  } catch {
    if (!data) {
      $('#wait').hidden = false;
      $('#wait').textContent = 'The list is not here right now. It comes back by itself.';
    }
  }
};
$('#all').onclick = () => {
  more = true;
  paint();
};
at.oninput = move;
at.ondblclick = () => {
  at.value = 0;
  move();
};
at.onkeydown = (e) => {
  const d = { ArrowRight: 12, ArrowUp: 12, ArrowLeft: -12, ArrowDown: -12 }[e.key];
  if (!d) return;
  e.preventDefault();
  at.value = +at.value + d;
  move();
};
new ResizeObserver(() => {
  const w = $('#scale').clientWidth;
  if (w && w !== width) paint();
}).observe($('main'));
setInterval(tick, 1000);
setInterval(() => {
  if (!document.hidden) load();
}, 20e3);
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) load();
});
load();
