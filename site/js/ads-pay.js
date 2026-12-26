// What /ads and /paid share: choosing a coin, paying an order, and saying what happened to the money.
import { chainSign, isSol } from './chains.js';
import { $, api, bondTag, coinImg, copy, el, money, outLink } from './common.js';
export const n = (v) => String(+(+v).toFixed(4)),
  tx = (sig, text) => outLink('https://solscan.io/tx/' + sig, text, 'tx', { known: 'Solscan' });
export const ODD = {
  late: 'it came too late',
  little: 'it was less than the price',
  double: 'this order was paid already',
  early: 'it is older than the order',
  inside: 'it did not come as a plain payment straight from your wallet',
  taken: 'somebody else paid for this coin a moment before',
  bonded: 'the coin bonded first, so its dex opened free',
  hidden: 'the page of this coin was taken down',
};
export const oddLine = (p) =>
  el(
    'p',
    { class: 'odd' },
    `We got ${n(p.sol)} SOL that does not fit: ${ODD[p.why] || 'something is off'}. It is kept aside and the owner of this site sees it. `,
    tx(p.sig, 'See it on Solana'),
  );

/** The field that finds a coin. `found(coin)` is called with a choice, or null when it is taken back. */
export const picker = (box, input, hits, found) => {
  let wait,
    seq = 0;
  const choose = (c) => {
    seq++;
    hits.hidden = true;
    box.querySelector('.chosen')?.remove();
    input.hidden = !!c;
    if (c) {
      const tag = bondTag(c),
        row = el(
          'button',
          {
            type: 'button',
            class: 'chosen',
            'aria-label': `${c.symbol}. Choose another coin`,
            onclick: () => {
              choose(null);
              input.value = '';
              input.focus();
            },
          },
          coinImg(c, 32),
          el('b', { text: c.symbol }),
          isSol(c) ? null : chainSign(c.chain, 15),
          el('span', { class: 'dim', text: c.name }),
          tag,
          el('span', { class: 'swap', text: 'Change' }),
        );
      row.tag = tag;
      box.append(row);
    }
    found(c);
  };
  input.oninput = () => {
    clearTimeout(wait);
    const q = input.value.trim(),
      k = ++seq;
    if (!q) {
      hits.hidden = true;
      return;
    }
    wait = setTimeout(async () => {
      let l;
      try {
        l = await api('/search?q=' + encodeURIComponent(q));
      } catch {
        l = [];
      }
      if (k !== seq) return;
      hits.replaceChildren(
        ...(l.length
          ? l
              .slice(0, 6)
              .map((c) =>
                el(
                  'button',
                  { type: 'button', onclick: () => choose(c) },
                  coinImg(c, 28),
                  el('b', { text: c.symbol }),
                  isSol(c) ? null : chainSign(c.chain, 15),
                  el('span', { class: 'dim', text: c.name }),
                  bondTag(c),
                  el('span', { class: 'num', text: money(c.mcap) }),
                ),
              )
          : [el('p', { class: 'dim', text: 'Nothing found. Paste the address.' })]),
      );
      hits.hidden = false;
    }, 180);
  };
  input.onkeydown = (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      $('button', hits)?.click();
    }
    if (e.key === 'Escape') hits.hidden = true;
  };
  return choose;
};
/** Minutes and seconds until `until`, ticking until it leaves the page. */
export const clockTo = (until) => {
  const s = el('span', { class: 'num' }),
    go = () => {
      const l = Math.max(0, Math.round((until - Date.now()) / 1000));
      s.textContent = `${(l / 60) | 0}:${String(l % 60).padStart(2, '0')}`;
    };
  go();
  const t = setInterval(() => (s.isConnected ? go() : clearInterval(t)), 1000);
  return s;
};
/** Paying with a phone: a code to scan, or a link when this is the phone. */
export const scan = async (o) => {
  const { qrSvg } = await import('./ads-qr.js');
  return el(
    'div',
    { class: 'scan' },
    el('a', { class: 'btn ghost app', href: o.payUrl, text: 'Open in your wallet app' }),
    qrSvg(o.payUrl),
    el(
      'div',
      {},
      el('p', { class: 'by-scan', text: 'Or scan this with the wallet on your phone.' }),
      el('p', {
        class: 'dim',
        text: 'Do not send the SOL by hand or from an exchange. Without the code inside this payment we cannot tell that it is yours.',
      }),
      el(
        'p',
        { class: 'dim' },
        'It goes to ',
        el('button', { type: 'button', class: 'addr num', text: o.to, title: 'Copy', onclick: () => copy(o.to) }),
      ),
    ),
  );
};
/** `base` = '/ads' or '/paid'. The wallet signs, our server passes it on. Gives back the order as it is then. */
export const payNow = async (base, o) => {
  if (o.practice) return api(`${base}/order/${o.id}/play`, {});
  const { connect } = await import('./wallet.js'),
    w = await connect(),
    { tx: raw } = await api(`${base}/order/${o.id}/tx`, { payer: w.address }),
    signed = await w.signTransaction(Uint8Array.from(atob(raw), (c) => c.charCodeAt(0)));
  let s = '';
  for (const b of signed) s += String.fromCharCode(b);
  return api(`${base}/order/${o.id}/send`, { tx: btoa(s) });
};
export const trouble = (e) => [e.plain || e.status ? e.message : 'That did not work. Nothing was sent.', !e.refused];
