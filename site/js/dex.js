// A coin's own dex. It opens when the coin bonds, or before that when somebody pays. Until then the same page shows the climb.
import {
  $,
  el,
  money,
  num,
  pct,
  dir,
  age,
  short,
  api,
  live,
  outLink,
  toast,
  copy,
  coinImg,
  mountTop,
  chainNow,
  bondTag,
} from './common.js';
import { ownColor } from './dex-color.js';
import { dexChart, TFS, priceText } from './dex-chart.js';
import { tradeList } from './dex-trades.js';
import { chainOf, chainSign, isSol, plain, trades, wallet } from './chains.js';

const mint = plain(decodeURIComponent(location.pathname.split('/')[2] || '')),
  M = encodeURIComponent(mint);
const body = document.body,
  root = document.documentElement,
  V = (n) => getComputedStyle(root).getPropertyValue(n).trim();
const top = mountTop({}),
  PLAIN = { own: V('--accent'), up: V('--up'), down: V('--down') };
let C = null,
  chart = null,
  theme = PLAIN,
  own = null,
  pay = null,
  wasLost = false;
const isOpen = (c) => !!(c.dex || c.dexPaid);
const scan = (id, text, cls) => outLink(wallet(C, id), text, cls, { known: chainOf(C).site });
const count = (v) => (v == null ? '–' : v < 1e5 ? Math.round(v).toLocaleString('en') : num(v));
const press = (box, b) => box.querySelectorAll('button').forEach((x) => x.setAttribute('aria-pressed', x === b));
// text and looks are only touched when they change: that keeps the page still and light
const put = (n, text) => {
    if (n._t !== text) {
      n._t = text;
      n.textContent = text;
    }
    return n;
  },
  set = (id, text) => put($('#' + id), text);
const look = (n, cls) => {
    if (n._c !== cls) {
      n._c = cls;
      n.className = cls;
    }
  },
  hide = (n, on) => {
    if (n.hidden !== on) n.hidden = on;
  };
const pc = (v) => (Math.abs(v) < 0.05 ? '0.0%' : pct(v)),
  tone = (v) => (Math.abs(v) < 0.05 ? '' : dir(v)); // no "-0.0%"
const calm = () => new Promise((r) => setTimeout(r)); // a breath between two pieces of work

// ---------- colour of this coin: only a small signal (open tab, buy button, last price, one thin line)
const wear = async () => {
  if (own === null && C.img) own = (await ownColor(C.img)) || false;
  const o = isOpen(C) && own ? own.hex : PLAIN.own;
  if (theme.own === o) return;
  theme = { ...PLAIN, own: o };
  for (const n of [$('#dex'), $('#buybar')]) {
    n.style.setProperty('--coin', o);
    n.style.setProperty('--coin-ink', '#070808');
  }
  chart?.setTheme(theme);
};

// ---------- head
const stars = () => {
  try {
    return JSON.parse(localStorage.getItem('unpaid.stars')) || [];
  } catch {
    return [];
  }
};
const I = {
  // own small icons, 20 x 20
  ray: 'M9 3.6a6.6 6.6 0 100 12.8M9 1.5v17M13 5.2h.01M16 8.4h.01M12.8 10h.01M16 12h.01M13 14.8h.01',
  x: 'M4 4l12 12M16 4L4 16',
  tg: 'M17 4L3 9.6l4.8 1.9L15 6l-5.6 6.8 5.2 3.7L17 4zM7.8 11.5V16l2.1-2.6',
  web: 'M10 3a7 7 0 100 14 7 7 0 000-14zM3 10h14M10 3c2.2 2 3 4.4 3 7s-.8 5-3 7c-2.2-2-3-4.4-3-7s.8-5 3-7z',
  code: 'M7 6l-4 4 4 4M13 6l4 4-4 4',
  share: 'M10 12.5v-9M6.5 6.5L10 3l3.5 3.5M4 11v4.4c0 .6.5 1.1 1.1 1.1h9.8c.6 0 1.1-.5 1.1-1.1V11',
  star: 'M10 3.2l2.1 4.3 4.7.7-3.4 3.3.8 4.7L10 14l-4.2 2.2.8-4.7L3.2 8.2l4.7-.7L10 3.2z',
};
const icon = (name) => {
  const n = document.createElementNS('http://www.w3.org/2000/svg', 'svg'),
    q = document.createElementNS(n.namespaceURI, 'path');
  n.setAttribute('viewBox', '0 0 20 20');
  n.setAttribute('aria-hidden', 'true');
  q.setAttribute('d', I[name]);
  n.append(q);
  return n;
};
const linkRow = () => {
  const L = C.links || {},
    kept = stars().includes(mint);
  const go = (url, k, word) => {
    const a = outLink(url, '', 'ic');
    if (a) {
      a.append(icon(k));
      a.title = word;
      a.setAttribute('aria-label', word);
    }
    return a;
  };
  const tool = (k, word, f) => el('button', { class: 'ic', title: word, 'aria-label': word, onclick: f }, icon(k));
  const star = tool('star', 'Keep this coin in your list on this device', () => {
    const s = stars(),
      has = s.includes(mint);
    try {
      localStorage.setItem(
        'unpaid.stars',
        JSON.stringify(has ? s.filter((m) => m !== mint) : [mint, ...s].slice(0, 200)),
      );
    } catch {}
    star.setAttribute('aria-pressed', String(!has));
    toast(has ? 'Taken off your list' : 'Kept in your list on this device');
  });
  star.setAttribute('aria-pressed', String(kept));
  const ray = el(
    'button',
    { id: 'toxray', type: 'button', title: 'See who bought first and who is still in', onclick: () => toXray(true) },
    icon('ray'),
    'X-ray',
  );
  $('#links').replaceChildren(
    ...[
      ray,
      go(L.x, 'x', 'X'),
      go(L.tg, 'tg', 'Telegram'),
      go(L.web, 'web', 'Website'),
      tool('share', 'Share this page', share),
      el(
        'a',
        {
          class: 'ic',
          href: '/widget?coin=' + mint,
          title: 'Put this chart on your website',
          'aria-label': 'Put this chart on your website',
        },
        icon('code'),
      ),
      star,
    ].filter(Boolean),
  );
};
const share = async () => {
  const url = location.origin + '/c/' + mint,
    text = isOpen(C) ? `$${C.symbol} has its own dex.` : `$${C.symbol} is climbing to its own dex.`;
  if (navigator.share && matchMedia('(pointer:coarse)').matches) {
    try {
      await navigator.share({ title: C.symbol, text, url });
    } catch {}
  } else copy(url, 'Link copied');
};

// What we have counted ourselves so far, for the time before the hour or the day is full. The words always name the true span.
let mine = null,
  young = 0;
const spanWord = (ms) => {
  const m = Math.max(1, Math.floor(ms / 6e4));
  return m < 60 ? `${m} min` : `${Math.floor(m / 60)} h`;
};
const count1 = (r) => {
  if (!r.length) return;
  const from = Math.max(C.seen || 0, r[0][0] * 1e3),
    l = r.filter((x) => x[0] * 1e3 >= from - 6e4);
  mine = { from, first: l[0]?.[1], vol: l.reduce((s, x) => s + (x[5] || 0), 0) };
};

let facts = null;
const some = (x) => (x?.pct >= 0.01 ? x.pct : null); // burned and locked, read from Solana by our server
// The numbers under the chart. Every one has its own fixed place; one we do not know stays away.
const cells = [
  ['n', () => '5 min', (c) => c.ch5m, pc, tone],
  ['n', () => '1 h', (c) => c.ch1h, pc, tone],
  ['n', () => '6 h', (c) => c.ch6h, pc, tone],
  ['n', () => '24 h', (c) => c.ch24h, pc, tone],
  [
    'w',
    (c) => `Volume, ${c.vol24h != null ? '24 h' : c.vol1h != null ? '1 h' : spanWord(young)}`,
    (c) => c.vol24h ?? c.vol1h ?? (mine && young ? mine.vol : null),
    money,
  ],
  ['w', (c) => (c.dex ? 'Money in the pool' : 'Money in the curve'), (c) => c.liq, money],
  ['w', () => 'Traders, 1 h', (c) => c.traders1h, count],
  [
    'w',
    (c) => (c.tax[0] === c.tax[1] ? 'Tax per trade' : 'Tax, buy / sell'),
    (c) => (c.tax?.some((x) => x > 0) ? c.tax : null),
    (t) => (t[0] === t[1] ? `${t[0]}%` : `${t[0]}% / ${t[1]}%`),
  ],
  ['f', () => 'Burned', () => some(facts?.burned), (n) => small(n)],
  ['f', () => 'Locked', () => some(facts?.locked), (n) => small(n)],
].map(([cls, word, get, say, tone]) => {
  const k = el('span'),
    v = el('b', { class: 'num' }),
    box = el('div', { class: cls, hidden: true }, k, v);
  return { word, get, say, tone, k, v, box };
});
$('#stats').append(...cells.map((x) => x.box));

let titled = 0,
  tag = null;
const head = () => {
  const c = C,
    on = isOpen(c),
    now = chainNow(),
    moving = body.classList.contains('opening');
  if ($('#name')._t !== c.symbol) {
    set('name', c.symbol || '?');
    fit();
  }
  set('full', c.name && c.name.toLowerCase() !== (c.symbol || '').toLowerCase() ? c.name : '');
  set('age', c.born ? age(c.born) : '');
  if (!isSol(c) && !$('#on')) $('#addr').before(el('span', { id: 'on' }, chainSign(c.chain, 15), chainOf(c).name));
  if (tag) tag.set(c);
  else $('#tag').append((tag = bondTag(c)));
  const early = !!c.dexPaid && !c.dex;
  hide($('#dexpaid'), !early);
  hide(
    set(
      'dexwhy',
      !early
        ? ''
        : c.dexPaidPractice
          ? 'Opened with a practice payment, no real money.'
          : 'Somebody paid $10 on Unpaid to open this early. It says nothing about the coin.',
    ),
    !early,
  );
  young = mine && now - mine.from < 36e5 ? now - mine.from : 0;
  const ownCh = mine?.first && c.price ? (c.price / mine.first - 1) * 100 : null;
  const v = money(c.mcap),
    m = $('#mcap');
  const room = v.replace(/[^.]/g, '').length * 0.27 + v.replace(/[.]/g, '').length * 0.58;
  if (m._n !== room) {
    m._n = room;
    m.style.minWidth = room + 'em';
  }
  put(m, v); // room for the same number of digits, so the change next to it stays put
  set('price', c.paper ? 'Hardly any trading behind this value' : c.price ? `${priceText(c.price)} a coin` : '');
  const ch =
      c.ch24h != null
        ? [c.ch24h, '24 h']
        : c.ch6h != null
          ? [c.ch6h, '6 h']
          : c.ch1h != null
            ? [c.ch1h, '1 h']
            : ownCh != null && young
              ? [ownCh, spanWord(young)]
              : c.ch5m != null
                ? [c.ch5m, '5 min']
                : [null, ''],
    [cb, ci] = $('#mch').children;
  put(cb, ch[0] == null ? '' : pc(ch[0]));
  look(cb, tone(ch[0]));
  put(ci, ch[1]);
  body.classList.toggle('climbing', !c.dex || moving || body.classList.contains('risen'));
  if (!c.dex || moving) {
    const p = c.dex ? 100 : c.progress;
    hide($('#climb'), false);
    $('#climb').style.setProperty('--p', Math.min(1, Math.max(0, (p || 0) / 100)));
    set('cp', c.dex ? 'Bonded' : 'Not bonded yet');
    set('cg', c.dex || c.toBondUsd == null ? '' : `, ${money(c.toBondUsd)} to go`);
    const sell = !on && !!pay;
    hide($('#openit'), !sell);
    look($('#ew'), on && !moving ? 'why' : '');
    set(
      'ew',
      moving
        ? 'Its dex is open.'
        : on
          ? c.dexPaidPractice
            ? 'Practice payment, no real money.'
            : 'Paid $10 here to open early. Says nothing about the coin.'
          : sell
            ? 'free when it bonds'
            : 'Its dex opens free when it bonds.',
    );
  }
  for (const x of cells) {
    const n = x.get(c);
    hide(x.box, n == null);
    if (n == null) continue;
    put(x.k, x.word(c));
    put(x.v, x.say(n));
    if (x.tone) look(x.v, 'num ' + x.tone(n));
  }
  hide(set('note', c.note || ''), !c.note);
  if (now - titled > 1500) {
    titled = now;
    document.title = `${v} ${c.symbol} on UNPAID`;
  }
  list.setBig(c.liq);
};
// a long ticker gets smaller letters, never two lines
const fit = () => {
  const s = $('#name');
  s.style.removeProperty('--f');
  const w = s.clientWidth,
    n = s.scrollWidth;
  if (n > w + 1)
    s.style.setProperty('--f', Math.max(15, Math.floor((parseFloat(getComputedStyle(s).fontSize) * w) / n)) + 'px');
};
let wide = innerWidth;
addEventListener('resize', () => {
  if (innerWidth !== wide) {
    wide = innerWidth;
    if (C) fit();
  }
});
document.fonts?.ready.then(() => C && fit());
const picture = () => {
  const old = $('#logo img');
  if (!C.img || old?.getAttribute('src') !== C.img || (old.complete && !old.naturalWidth))
    $('#logo').replaceChildren(coinImg({ ...C, img: C.img }, 56));
  const art = $('.art'),
    no = () => {
      art.hidden = true;
      body.classList.remove('hasart');
    };
  if (C.banner) {
    const i = el('img', { src: C.banner, alt: '' });
    i.onerror = no;
    art.replaceChildren(i);
    art.hidden = false;
    body.classList.add('hasart');
  } else no();
};

// ---------- the moment it opens: somebody paid, or it bonded
const moments = () =>
  [
    C.dexPaid && C.dexPaidAt && { at: C.dexPaidAt, word: 'dex paid' },
    C.dexAt && { at: C.dexAt, word: C.dexPaid ? 'bonded' : 'dex opened' },
  ].filter(Boolean);
const opened = async () => {
  body.classList.add('opening');
  head();
  chart?.setMoments(moments());
  if (!C.dex) toast(`Dex paid. ${C.symbol} is open.`); // a bond is shown by the top bar
  await wear();
  picture();
  about();
  setTimeout(() => {
    body.classList.remove('opening');
    if (C.dex) body.classList.add('risen');
    head();
  }, 5000);
};
const update = (next) => {
  const { dex, dexAt, dexPaid, dexPaidAt } = C;
  for (const [k, v] of Object.entries(next))
    if ((k !== 'desc' && k !== 'banner' && k !== 'creatorStats') || v != null) C[k] = v;
  if (C.hidden) return missing('hidden');
  chart?.setSupply(C.supply);
  if (C.dexAt !== dexAt || C.dexPaidAt !== dexPaidAt) chart?.setMoments(moments());
  if ((!dex && C.dex) || (!dex && !dexPaid && C.dexPaid)) opened();
  else head();
  if (C.creatorHeldPct !== shownHeld || C.creatorSold !== shownSold) creator();
  $('#trade-in').dispatchEvent(new CustomEvent('coin', { detail: C }));
};

// ---------- everything live goes through here: many trades, one drawing. At most eight times a second, less often on a slow device.
let queue = [],
  news = null,
  asked = false,
  last = 0,
  gap = 125;
const flush = () => {
  asked = false;
  last = performance.now();
  const l = queue,
    n = news;
  queue = [];
  news = null;
  if (!chart) {
    queue = l;
    news = n;
    return;
  }
  if (l.length) {
    chart.trades(l);
    ray?.trades(l);
    if (mine) for (const t of l) mine.vol += t.usd || 0;
    list.add(l, true);
    let t = null;
    for (const x of l) if (x.mcap && (!t || x.t >= t.t)) t = x;
    if (t) {
      C.mcap = t.mcap;
      C.price = t.price;
    }
  }
  if (n) update(n);
  else head();
  const t0 = last;
  requestAnimationFrame(() =>
    setTimeout(() => {
      gap = Math.min(600, Math.max(125, gap * 0.5 + (performance.now() - t0) * 3));
    }),
  ); // how long did the whole picture take?
};
const soon = () => {
  if (asked) return;
  asked = true;
  const wait = gap - (performance.now() - last);
  if (document.hidden) setTimeout(flush, 1000);
  else if (wait > 0) setTimeout(() => requestAnimationFrame(flush), wait);
  else requestAnimationFrame(flush);
};

const list = tradeList({
  who: (t, text, cls) => scan(t.user, text, cls),
  isCreator: (t) => t.user === C?.creator,
  onCreator: (l) => chart?.setMarks(l),
});

// ---------- creator, holders, about
const shortN = (n) =>
  n >= 1e9
    ? +(n / 1e9).toFixed(2) + 'B'
    : n >= 1e6
      ? +(n / 1e6).toFixed(1) + 'M'
      : n >= 1e3
        ? +(n / 1e3).toFixed(1) + 'K'
        : String(n);
const line = (k, v) => el('div', { class: 'kv' }, el('span', { text: k }), el('b', { class: 'num' }, v));
const small = (v) => (v > 0 && v < 0.01 ? 'under 0.01%' : `${+v.toFixed(2)}%`),
  when = (t) =>
    new Date(t).toLocaleString('en', {
      day: 'numeric',
      month: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
let shownHeld, shownSold;
const creator = () => {
  shownHeld = C.creatorHeldPct;
  shownSold = C.creatorSold;
  if (!C.creator)
    return $('#creator-in').replaceChildren(el('p', { class: 'dim', text: 'We do not know who made this coin.' }));
  const s = C.creatorStats,
    more = s?.coins ? s.coins - (C.born >= s.since ? 1 : 0) : 0,
    done = s?.bonded ? s.bonded - (C.dexAt >= s.since ? 1 : 0) : 0; // only what there is to say
  $('#creator-in').replaceChildren(
    ...[
      line('Wallet', scan(C.creator, short(C.creator))),
      C.creatorHeldPct != null &&
        line('Holds now', C.creatorHeldPct ? small(C.creatorHeldPct) + ' of all coins' : 'nothing'),
      C.creatorSold > 0 && line('Sold', small(C.creatorSold) + ' of all coins'),
      more > 0 &&
        line(
          `Other coins since ${new Date(s.since).toLocaleDateString('en', { day: 'numeric', month: 'short' })}`,
          count(more),
        ),
      done > 0 && line('Others that bonded', count(done)),
    ].filter(Boolean),
  );
};
// Burned and locked: only facts from Solana, and only when there is something to say.
const day = (t) => new Date(t).toLocaleDateString('en-GB', { day: 'numeric', month: 'short', year: 'numeric' });
const locks = async () => {
  try {
    facts = await api(`/coin/${mint}/locks`);
  } catch {
    setTimeout(locks, 40e3);
    return;
  }
  const b = facts.burned,
    l = facts.locked,
    has = some(b) != null || some(l) != null;
  hide($('#locks'), !has);
  const much = (x) => `${shortN(x.coins)}, ${small(x.pct)}`,
    one = l && day(l.next) === day(l.until);
  if (has)
    $('#locks-in').replaceChildren(
      ...[
        some(b) != null && line('Burned', much(b)),
        some(l) != null && line('Locked', much(l)),
        some(l) != null &&
          l.creatorPct >= 0.01 &&
          l.creatorPct < l.pct * 0.999 &&
          line('Locked by the creator', small(l.creatorPct)),
        some(l) != null && (one ? line('Opens', day(l.until)) : line('Opens', `${day(l.next)} to ${day(l.until)}`)),
        el('p', {
          class: 'dim small',
          text: [
            `Read from ${chainOf(C).name}.`,
            some(b) != null && 'Burned coins are gone for good.',
            some(l) != null && (l.early ? 'Some locks can be ended early.' : 'Nobody can open the locks early.'),
          ]
            .filter(Boolean)
            .join(' '),
        }),
      ].filter(Boolean),
    );
  if (C) head();
  const again = () =>
    setTimeout(
      () => (document.hidden ? document.addEventListener('visibilitychange', locks, { once: true }) : locks()),
      100e3,
    );
  again();
};
let hT;
const holders = async () => {
  clearTimeout(hT);
  const box = $('#holders');
  let h;
  try {
    h = await api(`/coin/${mint}/holders`);
  } catch {
    if (!box.querySelector('.hold'))
      box.replaceChildren(el('p', { class: 'empty', text: 'Holders are not here yet. Trying again.' }));
    hT = setTimeout(holders, 12e3);
    return;
  }
  const people = h.top.filter((x) => x.tag !== 'pool'),
    ten = people.slice(0, 10).reduce((s, x) => s + (x.pct || 0), 0),
    max = Math.max(...h.top.map((x) => x.pct || 0), 0.0001);
  box.replaceChildren(
    el(
      'p',
      { class: 'sum' },
      h.count != null ? el('span', {}, el('b', { class: 'num', text: count(h.count) }), ' wallets') : null,
      people.length
        ? el(
            'span',
            {},
            'The biggest ten hold ',
            el('b', { class: 'num', text: `${ten.toFixed(1)}%` }),
            ', the pool left out',
          )
        : null,
    ),
    el(
      'ol',
      { class: 'hold' },
      h.top
        .slice(0, 20)
        .map((x, i) =>
          el(
            'li',
            { class: x.tag || '', style: `--w:${((x.pct / max) * 100).toFixed(1)}%` },
            el('i', { class: 'num', text: String(i + 1) }),
            scan(
              x.owner,
              x.tag === 'pool'
                ? C.dex
                  ? 'the pool'
                  : 'the curve'
                : x.tag === 'creator'
                  ? 'the creator'
                  : short(x.owner),
            ),
            el('span', { class: 'share' }),
            el('b', { class: 'num', text: small(x.pct) }),
          ),
        ),
    ),
  );
  hT = setTimeout(
    () => (document.hidden ? document.addEventListener('visibilitychange', holders, { once: true }) : holders()),
    45e3,
  );
};
let edit, rep, forms;
const about = () => {
  if (!edit) {
    edit = el('div', { id: 'edit' });
    rep = el('div', { id: 'rep' });
    forms = import('./info-form.js')
      .then((m) => {
        if (isSol(C)) m.mountInfo(edit, C); // the creator signs with a Solana wallet
        m.mountReport(rep, C);
      })
      .catch(() => {});
  }
  $('#about-in').replaceChildren(
    ...[
      C.desc && el('p', { class: 'desc', text: C.desc }),
      C.dexAt && line('Bonded', when(C.dexAt)),
      C.infoBy === 'creator' &&
        el('p', { class: 'dim small', text: 'The creator changed text, picture or links here.' }),
      edit,
      rep,
    ].filter(Boolean),
  );
};
// the creator saved something new: show it at once
addEventListener('unpaid:info', (e) => {
  if (!C || e.detail?.mint !== mint) return;
  const img = C.img;
  Object.assign(C, e.detail);
  if (C.img !== img) own = null;
  head();
  linkRow();
  picture();
  about();
  wear();
});

// ---------- tabs, the word "dex paid", the buy sheet on the phone
$('#addr').onclick = () => copy(mint, 'Address copied');
// the X-ray is only loaded and kept fresh while somebody looks at it
let ray = null,
  rayAsked = null;
const xray = async (on) => {
  if (!on) return ray?.hide();
  rayAsked ||= import('./xray.js');
  try {
    const m = await rayAsked;
    ray ||= m.mountXray($('#xray'), { mint, coin: () => C });
    if ($('#xray').classList.contains('on')) ray.show();
  } catch {
    rayAsked = null;
    toast('The X-ray did not load. Try once more.', true);
  }
};
const toXray = (go) => {
  $('#tabs [data-t=xray]').click();
  if (go)
    $('#lists').scrollIntoView({
      behavior: matchMedia('(prefers-reduced-motion:reduce)').matches ? 'auto' : 'smooth',
      block: 'start',
    });
};
$('#tabs').onclick = (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (C) xray(b.dataset.t === 'xray');
  for (const x of $('#tabs').children) x.setAttribute('aria-selected', x === b);
  document.querySelectorAll('.tab').forEach((s) => s.classList.toggle('on', s.id === b.dataset.t));
  body.classList.toggle('notrades', b.dataset.t !== 'trades');
};
$('#dexpaid').onclick = (e) => {
  e.stopPropagation();
  $('#dexwhy').classList.toggle('on');
};
document.addEventListener('click', () => $('#dexwhy').classList.remove('on'));
const sheet = (on, side) => {
  body.classList.toggle('sheet', on);
  $('#shade').hidden = !on;
  if (on) {
    $('#trade-in').dispatchEvent(new CustomEvent('side', { detail: side }));
    $('#shut').focus({ preventScroll: true });
  }
};
$('#buybar').onclick = (e) => {
  const b = e.target.closest('button');
  if (b) sheet(true, b.dataset.side);
};
$('#shut').onclick = $('#shade').onclick = () => sheet(false);
addEventListener('keydown', (e) => {
  if (e.key === 'Escape') {
    sheet(false);
    $('#dexwhy').classList.remove('on');
  }
});

const missing = (code) => {
  api('/status')
    .then((s) => top?.(s))
    .catch(() => top?.(null));
  body.classList.remove('loading');
  $('#dex').hidden = $('#buybar').hidden = true;
  $('#none').hidden = false;
  set('noneaddr', mint.slice(0, 60));
  if (code === 'hidden') {
    $('#none h1').textContent = 'This page was taken down.';
    $('#nonewhy').hidden = true;
  } else if (code !== 404 && code !== 400) {
    $('#none h1').textContent = 'No answer right now';
    set('nonewhy', 'Our data did not answer. Load the page again in a moment.');
  }
};

// ---------- the bar over the chart
const legend = (() => {
  const b = [...$('#legend').querySelectorAll('b')];
  return (r) => {
    hide($('#legend'), !r);
    if (!r) return;
    [r.o, r.h, r.l, r.c].forEach((x, i) => put(b[i], r.fmt(x)));
    look(b[3], r.c >= r.o ? 'up' : 'down');
    put(b[4], money(r.v));
  };
})();
const hole = (first) => {
  const n = $('#hole'),
    young = C.born && C.born / 1e3 > first - 90,
    d = new Date((first || 0) * 1e3),
    today = d.toDateString() === new Date().toDateString();
  look(n, first === null ? 'none' : '');
  put(
    n,
    first === null
      ? 'No trades seen yet. The first candle comes with the next trade.'
      : first && !young
        ? `Our chart begins ${d.toLocaleString('en', { ...(!today && { day: 'numeric', month: 'short' }), hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })}`
        : '',
  );
};
const frames = (start) => {
  const few = ['1s', '1m', '5m', '1h', '1d'],
    box = $('#tfs'),
    more = el('button', {
      class: 'more',
      text: 'more',
      'aria-expanded': 'false',
      onclick: (e) => {
        e.stopPropagation();
        const on = $('#chartbox').classList.toggle('all');
        more.textContent = on ? 'less' : 'more';
        more.setAttribute('aria-expanded', String(on));
      },
    });
  box.append(
    ...Object.keys(TFS).map((t) =>
      el('button', { text: t, 'data-tf': t, class: few.includes(t) ? '' : 'x', 'aria-pressed': String(t === start) }),
    ),
    more,
  );
  box.onclick = (e) => {
    const b = e.target.closest('[data-tf]');
    if (b) {
      press(box, b);
      chart.load(b.dataset.tf).catch(() => toast('The chart did not answer.', true));
    }
  };
  $('#mode').onclick = (e) => {
    const b = e.target.closest('button');
    if (b) {
      press($('#mode'), b);
      chart.setMode(b.dataset.m);
    }
  };
};

// ---------- start: ask for everything at once, show the page in one go
(async () => {
  const get = (p, no) => api(p).catch(() => no),
    sizes = ['5m', '1m', '1s'],
    got = sizes.map((t) => get(`/coin/${M}/candles?tf=${t}&limit=240`, [])),
    paying = get('/paid', null);
  try {
    C = await api('/coin/' + M);
  } catch (e) {
    return missing(e.status);
  }
  if (C.hidden) return missing('hidden');
  let heard = Date.now();
  const lost = () => {
    wasLost = true;
    top?.(null);
    const l = $('#late');
    hide(l, false);
    put(l, 'No connection. What you see here is not live right now.');
  };
  const stop = live(`/coin/${M}/live`, {
    trade: (t) => {
      queue.push(t);
      if (queue.length > 400) queue.splice(0, 200);
      soon();
    },
    coin: (c) => {
      if (c.mint === mint) {
        news = Object.assign(news || {}, c);
        soon();
      }
    },
    status: (s) => {
      heard = Date.now();
      top?.(s);
      const l = $('#late');
      hide(l, !!s.live);
      if (!s.live)
        put(
          l,
          `Data is late${s.lagMs ? ` by ${age(chainNow() - s.lagMs)}` : ''}. What you see here is not live right now.`,
        );
      if (wasLost) {
        wasLost = false;
        refresh();
      }
    },
    lost,
  });
  addEventListener('pagehide', stop, { once: true });
  const refresh = async () => {
    if (!chart) return;
    const [, l, c] = await Promise.allSettled([
      chart.load(chart.tf, true),
      api(`/coin/${M}/trades?limit=100`),
      api('/coin/' + M),
    ]);
    if (l.value) list.add(l.value);
    if (c.value) update(c.value);
  };
  const first = get(`/coin/${M}/trades?limit=100`, []);
  if (!isOpen(C)) {
    const p = await paying;
    pay = p && (p.on || p.practice) ? p : null;
  }
  $('#openit').href = '/paid?coin=' + M;
  locks();
  const G = await Promise.all(got),
    n = G.map((r) => r.length);
  count1(G[1]);
  head();
  linkRow();
  picture();
  creator();
  await Promise.race([wear(), new Promise((r) => setTimeout(r, 400))]);
  if (!isSol(C)) {
    const k = chainOf(C);
    $('#trade-in').replaceChildren(
      el('h2', { text: 'Buy or sell' }),
      el('p', { class: 'dim', text: `This coin lives on ${k.name}. You trade it on Flap, where it was made.` }),
      el('div', { class: 'row' }, outLink(trades(C), 'Trade on Flap', 'btn', { known: 'Flap' })),
    );
    $('#buybar .btn').textContent = 'Trade';
  } else
    import('./trade.js')
      .then((m) => m.mountTrade($('#trade-in'), C))
      .catch(() =>
        $('#trade-in').replaceChildren(
          el('h2', { text: 'Buy or sell' }),
          el('p', { class: 'dim', text: 'Trading on this page is not ready yet.' }),
          el(
            'div',
            { class: 'row' },
            outLink(`https://pump.fun/coin/${mint}`, 'Open on pump.fun', 'btn', { known: 'pump.fun' }),
          ),
        ),
      );
  // the longest candles that still make a full picture; a coin with hardly any minutes starts in seconds
  const start = n[0] >= 40 ? '5m' : n[1] >= 12 || n[1] >= n[2] ? '1m' : '1s';
  frames(start);
  body.classList.remove('loading');
  fit();
  await calm();
  const ch = dexChart($('#chart'), {
    mint,
    supply: C.supply || 1e9,
    theme,
    moments: moments(),
    onLegend: legend,
    onHole: hole,
  });
  await calm();
  const early = G[sizes.indexOf(start)];
  await ch.load(start, false, early.length ? early : undefined).catch(() => {});
  // trades that came in meanwhile and are already in the list are in the candles too
  const F = await first,
    known = new Set(F.map((t) => t.sig));
  queue = queue.filter((t) => !known.has(t.sig));
  chart = ch;
  $('#chart').classList.add('on');
  await calm();
  list.add(F);
  list.draw(true);
  soon();
  if (location.pathname.startsWith('/x/')) toXray(true);
  else if ($('#xray').classList.contains('on')) xray(true);
  setInterval(() => {
    if (!document.hidden && Date.now() - heard > 14e3) lost();
  }, 3000); // a stream can also go quiet without an error
  setInterval(() => {
    if (!document.hidden && C.born) set('age', age(C.born));
  }, 5000);
  for (const s of [12, 25, 45]) setTimeout(() => chart.past().catch(() => {}), s * 1e3); // older prices of a coin nobody watched come in a little later
  // the rest is below or beside: it comes in together, after the chart
  await calm();
  about();
  const ad = $('#ad');
  import('./ads.js').then((m) => m.mountAd(ad, 'dex')).catch(() => {});
  await Promise.race([forms, new Promise((r) => setTimeout(r, 1200))]);
  body.classList.add('whole');
  if (isSol(C)) (window.requestIdleCallback || setTimeout)(holders);
})();
