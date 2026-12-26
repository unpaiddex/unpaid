// The ads page: choose, see it, pay, and see where the money went.
import { $, api, el, live, money, mountTop, toast } from './common.js';
import { adView } from './ads.js';
import { clockTo, n, oddLine, payNow, picker, scan, trouble, tx } from './ads-pay.js';
const status = mountTop();
let sol = null;
live('/live', {
  status: (s) => {
    status(s);
    if (s.solUsd) {
      sol = s.solUsd;
      words();
    }
  },
  lost: () => status(null),
});
const HOUR = 3600e3,
  PLACES = { board: 'Board', dex: 'Dex pages' },
  pick = { coin: null, place: 'board', length: 1, start: null };
let deal = null,
  order = null,
  timer;
const usd = (v) => (sol ? ` (${money(v * sol)})` : ''),
  time = (t) => new Date(t).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' }),
  day = (t) => {
    const d = new Date(t),
      a = new Date();
    a.setHours(0, 0, 0, 0);
    const k = Math.floor((new Date(d).setHours(0, 0, 0, 0) - a) / 864e5 + 0.5);
    return k === 0 ? 'Today' : k === 1 ? 'Tomorrow' : d.toLocaleDateString([], { weekday: 'long' });
  };
const low = (d) => (/^To/.test(d) ? d.toLowerCase() : d),
  span = (start, hours) =>
    `${low(day(start))} ${time(start)} to ${day(start + hours * HOUR) === day(start) ? '' : low(day(start + hours * HOUR)) + ' '}${time(start + hours * HOUR)}`;

function words() {
  if (deal) $('#price').textContent = `${n(deal.priceSol)} SOL an hour${usd(deal.priceSol)}.`;
  if (deal) sum();
}
const free = (start, len) => {
  const l = deal?.hours?.[pick.place];
  if (!l) return false;
  const i = l.findIndex((h) => h.start === start);
  return i >= 0 && i + len <= l.length && l.slice(i, i + len).every((h) => h.is === 'free');
};
function seg(box, items, on, set) {
  box.replaceChildren(
    ...items.map(([v, a, b]) =>
      el(
        'button',
        {
          type: 'button',
          'aria-pressed': String(v === on),
          onclick: () => {
            set(v);
            draw();
          },
        },
        el('b', { text: a }),
        b ? el('span', { class: 'num', text: b }) : null,
      ),
    ),
  );
}
function draw() {
  seg($('#place'), Object.entries(PLACES), pick.place, (v) => {
    pick.place = v;
  });
  seg(
    $('#length'),
    deal.lengths.map((h) => [h, `${h} h`, `${n(h * deal.priceSol)} SOL`]),
    pick.length,
    (v) => {
      pick.length = v;
    },
  );
  const l = deal.hours?.[pick.place];
  $('.line.start').hidden = !l;
  if (l) {
    if (pick.start && !free(pick.start, pick.length)) pick.start = null;
    pick.start ??= l.find((h) => free(h.start, pick.length))?.start ?? null;
    const days = [];
    for (const h of l) {
      const d = day(h.start);
      if (days.at(-1)?.d !== d) days.push({ d, hs: [] });
      days.at(-1).hs.push(h);
    }
    const at = document.activeElement?.dataset?.t;
    $('#hours').replaceChildren(
      ...days.map(({ d, hs }) =>
        el(
          'div',
          { class: 'day' },
          el('h3', { text: d }),
          el(
            'div',
            { class: 'cells' },
            hs.map((h) => {
              const on = pick.start && h.start >= pick.start && h.start < pick.start + pick.length * HOUR,
                ok = free(h.start, pick.length);
              const b = el('button', {
                type: 'button',
                class: `cell num ${h.is}${on ? ' on' : ''}`,
                disabled: !ok,
                text: time(h.start).replace(/:00/, ''),
                'aria-label': `${d} ${time(h.start)}, ${on ? 'chosen' : h.is === 'free' ? (ok ? 'free' : 'too short here') : h.is}`,
                onclick: () => {
                  pick.start = h.start;
                  draw();
                },
              });
              b.dataset.t = h.start;
              return b;
            }),
          ),
        ),
      ),
    );
    if (at) $(`[data-t="${at}"]`)?.focus();
  }
  sum();
}
function sum() {
  const text = $('#text').value.replace(/\s+/g, ' ').trim(),
    c = pick.coin;
  $('#count').textContent = `${60 - $('#text').value.length} left`;
  $('#preview').replaceChildren(
    adView(
      {
        ...(c || { symbol: 'COIN', img: null }),
        text: text || 'Your line stands here',
        practice: deal.practice && !deal.open,
      },
      { still: true },
    ),
  );
  $('#preview').classList.toggle('empty', !c || !text);
  const total = pick.length * deal.priceSol,
    ready = c && text.length > 2 && pick.start;
  $('#sum').textContent = pick.start
    ? `${PLACES[pick.place]}, ${span(pick.start, pick.length)}: ${n(total)} SOL${usd(total)}`
    : `${pick.length} h: ${n(total)} SOL${usd(total)}`;
  const b = $('#go');
  b.disabled = !ready || !deal.hours;
  b.textContent = !deal.hours
    ? 'Not open yet'
    : !c
      ? 'Choose a coin'
      : text.length < 3
        ? 'Write a line'
        : !pick.start
          ? 'No free hours'
          : 'Order';
}
const choose = picker($('#pick'), $('#coin'), $('#hits'), (c) => {
  pick.coin = c;
  sum();
});
$('#text').oninput = sum;
$('#form').onsubmit = async (e) => {
  e.preventDefault();
  const b = $('#go');
  b.disabled = true;
  try {
    show(
      await api('/ads/order', {
        mint: pick.coin.mint,
        place: pick.place,
        start: pick.start,
        length: pick.length,
        text: $('#text').value,
      }),
    );
    $('#order').scrollIntoView({ block: 'start', behavior: 'smooth' });
  } catch (err) {
    toast(err.message, true);
    await load();
  }
};

// ---- the order ----
const SAY = {
  checking:
    'Your payment is on its way. We wait until Solana calls it final and two sources agree. Mostly under a minute.',
  paid: 'Paid. Your ad is booked.',
  running: 'Your ad is running now.',
  over: 'Your ad has run.',
  expired: 'Time is up and no payment came. The hours are free again.',
};
async function show(o) {
  clearTimeout(timer);
  order = o;
  if (location.hash !== '#' + o.id) history.replaceState(null, '', '#' + o.id);
  const box = $('#order'),
    open = o.state === 'waiting' || o.state === 'checking';
  $('#form').hidden = true;
  box.hidden = false;
  const head = [
      el('p', { class: 'o-what num', text: `${PLACES[o.place]}, ${span(o.start, o.hours)}` }),
      el(
        'div',
        { class: 'preview' },
        adView(
          {
            mint: o.mint,
            symbol: o.symbol,
            text: o.text,
            dex: pick.coin?.mint === o.mint && pick.coin.dex,
            img: pick.coin?.mint === o.mint ? pick.coin.img : `/img/c/${o.mint}.webp`,
            practice: o.practice,
          },
          { still: true },
        ),
      ),
    ],
    tail = [],
    again = el('button', {
      type: 'button',
      class: 'btn ghost',
      text: open ? 'Leave this order' : 'Order another one',
      onclick: leave,
    });
  tail.push(...o.problem.map(oddLine));
  if (o.state === 'waiting') {
    const pay = el('button', {
      type: 'button',
      class: 'btn big',
      text: o.practice ? `Pay ${n(o.sol)} SOL of play money` : `Pay ${n(o.sol)} SOL with your wallet`,
    });
    pay.onclick = async () => {
      pay.disabled = true;
      try {
        await show(await payNow('/ads', o));
      } catch (e) {
        toast(...trouble(e));
        pay.disabled = false;
      }
    };
    head.push(
      el(
        'p',
        { class: 'o-price' },
        el('b', { class: 'num', text: `${n(o.sol)} SOL` }),
        el('span', { class: 'dim', text: `${usd(o.sol).trim()} The hours are yours for ` }),
        clockTo(o.until),
      ),
      el('div', { class: 'row' }, pay, again),
    );
    if (!o.practice) head.push(await scan(o));
    if (order !== o) return;
  } else {
    head.push(
      el('p', {
        class: 'o-say ' + o.state,
        text:
          o.practice && o.state === 'paid'
            ? 'Paid with play money. On this computer your ad runs at that time.'
            : SAY[o.state] || o.state,
      }),
      o.sig ? el('p', {}, tx(o.sig, 'See the payment on Solana')) : '',
      el('div', { class: 'row' }, again),
    );
  }
  box.replaceChildren(...head, ...tail);
  if (open || o.state === 'paid') timer = setTimeout(poll, o.state === 'paid' ? 30e3 : 3000);
}
async function poll() {
  const was = order;
  if (!was) return;
  try {
    const o = await api('/ads/order/' + was.id);
    if (order !== was) return;
    if (o.state !== was.state || o.problem.length !== was.problem.length) return show(o);
  } catch (e) {
    if (e.status === 404) return leave();
  }
  timer = setTimeout(poll, was.state === 'paid' ? 30e3 : 3000);
}
async function leave() {
  clearTimeout(timer);
  order = null;
  history.replaceState(null, '', location.pathname);
  $('#order').hidden = true;
  $('#order').replaceChildren();
  $('#form').hidden = false;
  await load();
}

// ---- where the money went ----
async function moneyPart() {
  let m;
  try {
    m = await api('/money');
  } catch {
    $('#where').textContent = 'These numbers are not here right now.';
    return;
  }
  if (m.direct) {
    $('#where').textContent = 'What is paid here goes straight to the wallet of the people who run Unpaid.';
    $('#nums').replaceChildren();
    $('#lists').replaceChildren();
    return;
  }
  $('#where').textContent =
    `After an ad has run, all of its SOL buys our own coin and burns it, in small steps at random times. ${m.dexPaidOn ? `The $10 for a dex goes the same way${m.half ? ', but half of it first buys and burns the coin it was paid for' : ''}. ` : ''}Only ${n(m.reserveSol)} SOL stays in the wallet for network fees.${m.coin ? '' : ' Our coin is not out yet, so nothing has been bought or burned.'}`;
  const num = (v) => (+v).toLocaleString('en', { maximumFractionDigits: v < 10 ? 4 : 0 }),
    row = (a, b) => el('div', {}, el('dt', { text: a }), el('dd', { class: 'num', text: b }));
  $('#nums').replaceChildren(
    row('Ads sold', num(m.ads.sold)),
    row('SOL paid for ads', num(m.ads.sol)),
    ...(m.dexPaid.opened
      ? [row('Dexes paid for', num(m.dexPaid.opened)), row('SOL paid for them', num(m.dexPaid.sol))]
      : []),
    row('SOL spent on our coin', num(m.burned.sol)),
    row('Coins burned', num(m.burned.coins)),
    ...(m.wallet && m.waiting.sol != null ? [row('SOL waiting to buy', num(m.waiting.sol))] : []),
  );
  const list = (title, rows) =>
    rows.length
      ? el(
          'div',
          { class: 'proofs' },
          el('h3', { text: title }),
          el(
            'ul',
            {},
            rows.map(([t, text, sig]) =>
              el(
                'li',
                {},
                el('span', {
                  class: 'dim num',
                  text: new Date(t).toLocaleString([], {
                    month: 'short',
                    day: 'numeric',
                    hour: '2-digit',
                    minute: '2-digit',
                  }),
                }),
                el('span', { class: 'num', text }),
                sig ? tx(sig, 'Proof') : '',
              ),
            ),
          ),
        )
      : null;
  $('#lists').replaceChildren(
    ...[
      list(
        'Last burns',
        m.burned.list.map((b) => [b.t, `${num(b.coins)} coins for ${n(b.sol)} SOL`, b.sig]),
      ),
      list(
        'Dexes paid for',
        m.dexPaid.list.map((d) => [d.t, `${d.symbol}, ${n(d.sol)} SOL`, d.sig]),
      ),
      list(
        'Last ads',
        m.ads.list.map((a) => [a.t, `${a.symbol}, ${a.hours} h, ${n(a.sol)} SOL`, a.sig]),
      ),
    ].filter(Boolean),
  );
}
async function load() {
  try {
    deal = await api('/ads');
  } catch (e) {
    const s = $('#state');
    s.hidden = false;
    s.textContent = 'The prices are not here right now. Try again in a moment.';
    return;
  }
  const s = $('#state');
  s.hidden = deal.open;
  s.className = 'state' + (deal.practice ? ' practice' : '');
  s.textContent = deal.practice
    ? 'Practice on this computer: play money only, nothing real is paid or sold.'
    : 'Not open yet. These are the prices, nothing can be bought today.';
  words();
  draw();
}
await load();
moneyPart();
setInterval(() => {
  if (!document.hidden) {
    moneyPart();
    if (!order) load();
  }
}, 60e3);
if (/^#[\w-]{20}$/.test(location.hash))
  api('/ads/order/' + location.hash.slice(1))
    .then(show)
    .catch(() => history.replaceState(null, '', location.pathname));
else {
  const want = new URLSearchParams(location.search).get('coin');
  if (want)
    api('/coin/' + encodeURIComponent(want))
      .then(choose)
      .catch(() => {});
}
