// "Dex paid": one coin, one price, one button. The dex opens as soon as the payment is final on Solana.
import { $, api, coinImg, el, live, mountTop, toast } from './common.js';
import { clockTo, n, oddLine, payNow, picker, scan, trouble, tx } from './ads-pay.js';
const status = mountTop();
live('/live', { status, lost: () => status(null) });
let deal = null,
  coin = null,
  order = null,
  timer,
  turn = 0;
const link = (mint, text) => el('a', { class: 'btn big', href: '/c/' + mint, text });

function draw() {
  const b = $('#go'),
    can = deal && (deal.on || deal.practice),
    say = $('#say'),
    sum = $('#sum'),
    closed =
      coin &&
      (coin.dex
        ? 'It has bonded. Its dex is open, free.'
        : coin.dexPaid
          ? 'Its dex is open already. Somebody paid for it.'
          : coin.progress >= 100
            ? 'Its curve is full. The dex opens by itself in a moment, free.'
            : null);
  sum.classList.toggle('word', !!closed || !deal?.sol);
  sum.replaceChildren(
    ...(closed
      ? [closed]
      : deal?.sol
        ? [
            el('b', { class: 'num', text: `${n(deal.sol)} SOL` }),
            el('span', { class: 'dim', text: `$${deal.usd} at this moment, paid once` }),
          ]
        : [deal ? 'The SOL price is late right now.' : '\u00a0']),
  );
  $('#buys').hidden = !deal?.buys;
  b.type = closed ? 'button' : 'submit';
  b.onclick = closed
    ? () => {
        location.href = '/c/' + coin.mint;
      }
    : null;
  b.disabled = !closed && (!can || !coin || !deal.sol);
  b.textContent = closed
    ? coin.dex || coin.dexPaid
      ? 'Go to its dex'
      : 'Go to its page'
    : deal && !can
      ? 'Opens soon'
      : !coin
        ? 'Choose a coin'
        : `Open the dex of ${coin.symbol}`;
  say.textContent = !deal
    ? '\u00a0'
    : !can
      ? 'Paying opens soon. Until then a dex opens when its coin bonds.'
      : deal.practice && !deal.on
        ? 'Practice on this computer: play money, nothing real is paid.'
        : 'You confirm it in your wallet. The amount then stays fixed for 20 minutes.';
}
const choose = picker($('#pick'), $('#coin'), $('#hits'), async (c) => {
  coin = c;
  const k = ++turn;
  draw();
  if (!c) return history.replaceState(null, '', location.pathname);
  history.replaceState(null, '', '?coin=' + c.mint);
  try {
    const f = await api('/coin/' + c.mint);
    if (k === turn && !order) {
      coin = f;
      $('.chosen')?.tag.set(f);
      draw();
    }
  } catch {
    /* what the search said will do, the server asks again anyway */
  }
});
$('#form').onsubmit = async (e) => {
  e.preventDefault();
  const b = $('#go');
  if (b.disabled) return;
  b.disabled = true;
  try {
    const o = await api('/paid/order', { mint: coin.mint });
    await show(o);
    await pay(o);
  } catch (err) {
    toast(err.message, true);
    await load();
  }
};
async function pay(o) {
  const b = $('#order .btn.big');
  if (b) b.disabled = true;
  try {
    const v = await payNow('/paid', o);
    if (order === o) await show(v);
  } catch (e) {
    toast(...trouble(e));
    if (order === o) {
      const v = await api('/paid/order/' + o.id).catch(() => null);
      if (v && v.state !== 'waiting') await show(v);
      else if (b) b.disabled = false;
    }
  }
}

// ---- the order ----
const SAY = {
  checking: ['Your payment is on its way.', 'The dex opens when Solana calls it final. Mostly under a minute.'],
  taken: ['Its dex is open.', 'Somebody else paid a moment before you. Do not pay any more.'],
  bonded: ['It bonded. Its dex is open, free.', 'There is nothing to pay any more.'],
  expired: ['Time is up.', 'No payment came, nothing was opened.'],
  closed: ['This coin cannot be opened here.', 'Its page was taken down. Do not pay any more.'],
};
async function show(o) {
  clearTimeout(timer);
  order = o;
  if (location.hash !== '#' + o.id) history.replaceState(null, '', `?coin=${o.mint}#${o.id}`);
  const box = $('#order'),
    c = coin?.mint === o.mint ? coin : { mint: o.mint, symbol: o.symbol, img: `/img/c/${o.mint}.webp` },
    who = el('p', { class: 'who' }, coinImg(c, 32), el('b', { text: o.symbol })),
    open = o.state === 'taken' || o.state === 'bonded';
  let rows;
  if (o.state === 'waiting') {
    const b = el('button', {
      type: 'button',
      class: 'btn big',
      text: o.practice ? `Pay ${n(o.sol)} SOL of play money` : `Pay ${n(o.sol)} SOL with your wallet`,
      onclick: () => pay(o),
    });
    rows = [
      who,
      el(
        'p',
        { class: 'sum' },
        el('b', { class: 'num', text: `${n(o.sol)} SOL` }),
        el('span', { class: 'dim' }, 'fixed for ', clockTo(o.until)),
      ),
      b,
      o.practice ? '' : await scan(o),
    ];
  } else if (o.state === 'paid')
    rows = [
      who,
      el('p', { class: 'done', text: 'Its dex is open.' }),
      link(o.mint, 'Go to its dex'),
      el(
        'p',
        { class: 'dim', id: 'after' },
        o.practice ? 'Paid with play money, only on this computer.' : 'Paid. ',
        o.sig ? tx(o.sig, 'See the payment on Solana') : '',
      ),
    ];
  else
    rows = [
      who,
      el('p', { class: 'done' + (open ? '' : ' no'), text: SAY[o.state]?.[0] || o.state }),
      el('p', { class: 'dim', text: SAY[o.state]?.[1] || '' }),
      open
        ? link(o.mint, 'Go to its dex')
        : o.state === 'checking' && o.sig
          ? el('p', {}, tx(o.sig, 'See the payment on Solana'))
          : '',
    ];
  if (order !== o) return;
  if (o.state !== 'checking')
    rows.push(
      el('button', {
        type: 'button',
        class: 'other',
        text: o.state === 'waiting' ? 'Leave this order' : 'Open another one',
        onclick: leave,
      }),
    );
  box.replaceChildren(...rows, ...o.problem.map(oddLine));
  $('#form').hidden = true;
  box.hidden = false;
  if (o.state === 'paid' && !o.practice) bought(o);
  if (o.state === 'waiting' || o.state === 'checking') timer = setTimeout(poll, 3000);
}
async function poll() {
  const was = order;
  if (!was) return;
  try {
    const o = await api('/paid/order/' + was.id);
    if (order !== was) return;
    if (o.state !== was.state || o.problem.length !== was.problem.length) return await show(o);
  } catch (e) {
    if (e.status === 404) return leave();
  }
  timer = setTimeout(poll, 3000);
}
/** What happened to the half that buys the coin. */
async function bought(o) {
  let p;
  try {
    p = await api('/paid/' + o.mint);
  } catch {
    p = { state: 'waiting' };
  }
  if (order !== o || p.state === 'none' || p.state === 'unpaid') return;
  const line = $('#bought') || $('#after').insertAdjacentElement('afterend', el('p', { class: 'dim', id: 'bought' }));
  line.replaceChildren(
    ...(p.state === 'bought'
      ? ['$5 of it bought and burned the coin. ', tx(p.buySig, 'See it on Solana')]
      : [
          p.state === 'skipped'
            ? 'The purchase of the coin did not happen: no good moment came within an hour. That half goes to our own coin.'
            : '$5 of it buys and burns the coin next, when the price is calm.',
        ]),
  );
  if (p.state === 'waiting' || p.state === 'please check') timer = setTimeout(() => bought(o), 8000);
}
async function leave() {
  clearTimeout(timer);
  const mint = order?.mint;
  order = null;
  history.replaceState(null, '', location.pathname);
  $('#order').hidden = true;
  $('#order').replaceChildren();
  $('#form').hidden = false;
  await load();
  if (mint && coin?.mint === mint) choose(null);
}

async function load() {
  try {
    deal = await api('/paid');
  } catch {
    /* what we had stays */
  }
  draw();
}
const first = async () => {
  const want = new URLSearchParams(location.search).get('coin');
  if (!want) return;
  try {
    choose(await api('/coin/' + encodeURIComponent(want)));
  } catch (e) {
    $('#coin').value = want.slice(0, 60);
    toast(e.status === 404 ? 'We do not know this coin.' : 'This coin did not load. Try again in a moment.', true);
  }
};
const id = location.hash.slice(1);
await Promise.all([
  load(),
  /^[\w-]{20}$/.test(id)
    ? api('/paid/order/' + id)
        .then(show)
        .catch(first)
    : first(),
]);
setInterval(() => {
  if (!document.hidden && !order) load();
}, 20e3);
