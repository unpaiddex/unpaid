// The live list of trades. At most 60 rows in the page; while the mouse is on the list it stands still.
import { $, el, money, age } from './common.js';
const MAX = 60,
  KEEP = 400,
  id = (t) => t.sig + t.side + t.user + t.tokens;

export const tradeList = ({ who, isCreator, onCreator }) => {
  const body = $('#tbody'),
    none = $('#notrades'),
    news = $('#news'),
    have = new Set(),
    creators = new Map();
  let list = [],
    shown = [],
    filter = 'all',
    big = 100,
    held = false,
    busy = -1e4; // the short flash on a new row only when it is calm
  const pass = (t) => filter === 'all' || (filter === 'big' ? t.usd >= big : isCreator(t));
  const row = (t, fresh) => {
    const cr = isCreator(t),
      ago = document.createTextNode(age(t.t));
    const tr = el(
      'tr',
      { class: `${t.side}${fresh ? ' fresh' : ''}${t.usd >= big ? ' big' : ''}` },
      el('td', { class: 's', text: t.side === 'buy' ? 'Buy' : 'Sell' }),
      el('td', { class: 'r usd num', text: money(t.usd) }),
      el('td', { class: 'r num', text: money(t.mcap) }),
      el(
        'td',
        { class: 'r who2' },
        who(t, cr ? 'creator' : t.user.startsWith('0x') ? t.user.slice(2, 7) : t.user.slice(0, 5), cr ? 'cr' : ''),
      ),
      el('td', { class: 'r dim' }, ago),
    );
    tr._t = t;
    tr._ago = ago;
    return tr;
  };
  const wanted = () => {
    const out = [];
    for (const t of list)
      if (pass(t)) {
        out.push(t);
        if (out.length === MAX) break;
      }
    return out;
  };
  const draw = (all) => {
    const want = wanted();
    if (all) {
      body.replaceChildren(...want.map((t) => row(t)));
      shown = want;
    } else {
      const old = new Set(shown),
        add = want.filter((t) => !old.has(t));
      if (held) {
        news.textContent = add.length ? `${add.length === MAX ? MAX + '+' : add.length} new` : '';
        return;
      }
      if (add.length) {
        const quiet = add.length < 3 && performance.now() - busy > 900;
        if (!quiet) busy = performance.now();
        body.prepend(...add.map((t) => row(t, quiet)));
        while (body.rows.length > MAX) body.lastChild.remove();
        shown = want;
      }
    }
    news.textContent = '';
    none.hidden = shown.length > 0;
    if (shown.length) return;
    none.textContent =
      filter === 'creator'
        ? `The creator is not in the last ${list.length} trades.`
        : filter === 'big'
          ? `No trade over ${money(big)} in the last ${list.length}.`
          : 'No trades seen yet. They show up here the second they happen.';
  };
  const add = (l, live) => {
    let n = 0,
      c = 0;
    for (const t of l) {
      const k = id(t);
      if (have.has(k)) continue;
      have.add(k);
      list.push(t);
      n++;
      if (isCreator(t)) {
        creators.set(k, t);
        c++;
      }
    }
    if (!n) return;
    list.sort((a, b) => b.t - a.t);
    if (list.length > KEEP * 1.5) for (const t of list.splice(KEEP)) have.delete(id(t));
    if (c) onCreator([...creators.values()]);
    draw(!live);
  };
  if (matchMedia('(hover:hover)').matches) {
    body.onpointerenter = () => (held = true);
    body.onpointerleave = () => {
      held = false;
      draw();
    };
  }
  $('#filter').onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    filter = b.dataset.f;
    for (const x of $('#filter').querySelectorAll('button')) x.setAttribute('aria-pressed', x === b);
    draw(true);
  };
  setInterval(() => {
    if (!document.hidden)
      for (const r of body.rows) {
        const a = age(r._t.t);
        if (r._ago.data !== a) r._ago.data = a;
      }
  }, 2000);
  // what counts as big grows with the pool
  const setBig = (liq) => {
    const o = big;
    big = [100, 250, 500, 1000, 5000, 10000].find((x) => x >= (liq || 0) * 0.008) || 10000;
    if (o !== big) {
      $('[data-f=big]').textContent = `Over $${big.toLocaleString('en')}`;
      if (list.length) draw(true);
    }
  };
  return { add, draw, setBig };
};
