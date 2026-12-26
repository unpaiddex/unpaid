// The owner page: only clicks, and every click can be taken back.
import { $, el, api, age, money, num, short, toast, coinImg, mountTop, copy, outLink } from './common.js';
import { connect } from './wallet.js';
const st = mountTop(),
  look = () =>
    api('/status')
      .then(st)
      .catch(() => st(null));
look();
setInterval(look, 10e3);
const main = $('#owner');
let data = null,
  coin = null,
  filter = 'open';
const b64 = (b) => btoa(String.fromCharCode(...b)),
  btn = (text, onclick, cls = 'btn ghost') => el('button', { type: 'button', class: cls, text, onclick });

const bar = el('div', { class: 'own-bar', role: 'status', hidden: true });
document.body.append(bar);
const done = (text, id) => {
  clearTimeout(bar.t);
  bar.replaceChildren(
    el('span', { text }),
    ...(id ? [btn('Undo', () => act({ action: 'undo', id }, 'Taken back.'))] : []),
  );
  bar.hidden = false;
  bar.t = setTimeout(() => (bar.hidden = true), 12e3);
};
const act = async (body, word) => {
  try {
    const r = await api('/owner/do', body),
      money = ['ad-off', 'payment'].includes(body.action);
    done(
      money || r.id
        ? r.done === 'please check'
          ? 'It is not clear if it went out. Do not pay it again, ask in the chat.'
          : word
        : 'It was like that already.',
      body.action === 'undo' ? null : r.id,
    );
    await load();
  } catch (e) {
    toast(e.message, true);
    if (e.status === 401) start();
  }
};

const ask = (title, value, word, max) =>
  new Promise((ok) => {
    let v = null;
    const i = el('input', { type: 'text', value: value || '', maxLength: max, class: 'own-in', 'aria-label': title }),
      d = el(
        'dialog',
        {},
        el(
          'form',
          {
            onsubmit: (e) => {
              e.preventDefault();
              v = i.value.trim();
              d.close();
            },
          },
          el('h2', { text: title }),
          i,
          el(
            'div',
            { class: 'row' },
            el('button', { class: 'btn', type: 'submit', text: word }),
            btn('Close', () => d.close()),
          ),
        ),
      );
    d.onclose = () => {
      d.remove();
      ok(v);
    };
    document.body.append(d);
    d.showModal();
    i.focus();
  });
// For the few things that cannot be taken back: one question before, in plain words.
const sure = (title, text, word) =>
  new Promise((ok) => {
    let y = false;
    const d = el(
      'dialog',
      {},
      el('h2', { text: title }),
      el('p', { text }),
      el(
        'div',
        { class: 'row' },
        btn(
          word,
          () => {
            y = true;
            d.close();
          },
          'btn',
        ),
        btn('No, close', () => d.close()),
      ),
    );
    d.onclose = () => {
      d.remove();
      ok(y);
    };
    document.body.append(d);
    d.showModal();
  });
const sol = (v) => `${+(+v).toFixed(4)} SOL`,
  hours = (h) => (h === 1 ? '1 hour' : `${h} hours`),
  PLACE = { board: 'board', dex: 'dex pages' },
  clockAt = (t) =>
    new Date(t).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
const WHY = {
  little: 'Paid too little.',
  late: 'Paid too late, the hours were gone.',
  double: 'Paid twice for the same ad.',
  early: 'Paid before the order was made.',
};
const oddLine = (o, back) =>
  el(
    'article',
    { class: 'own-pay' },
    el(
      'div',
      {},
      el('h3', { text: sol(o.sol) }),
      el(
        'p',
        {},
        WHY[o.why] || 'It did not fit the order.',
        ' ',
        el('span', {
          class: 'dim',
          text: `Ad for ${o.symbol || short(o.mint)}, ${PLACE[o.place] || o.place}, ${hours(o.hours)}. Paid ${age(o.t)} ago.`,
        }),
      ),
      el(
        'p',
        { class: 'dim own-links' },
        'From ',
        el('button', {
          type: 'button',
          class: 'own-addr',
          title: 'Copy the address',
          text: o.payer || 'unknown',
          onclick: () => o.payer && copy(o.payer, 'Address copied'),
        }),
        ' ',
        outLink('https://solscan.io/tx/' + encodeURIComponent(o.sig), 'See the payment', 'own-link', {
          known: 'Solscan',
        }),
      ),
    ),
    el(
      'div',
      { class: 'own-do' },
      back === 'sends'
        ? btn(
            'Send it back',
            async () => {
              if (
                await sure(
                  `Send ${sol(o.sol)} back?`,
                  `It goes from the site's wallet to ${o.payer}, less a tiny network fee. This cannot be taken back.`,
                  'Send it back',
                )
              )
                act({ action: 'payment', sig: o.sig, what: 'back' }, 'It went back.');
            },
            'btn',
          )
        : null,
      back === 'marks'
        ? btn(
            'I paid it back',
            async () => {
              if (
                await sure(
                  'Did you pay it back?',
                  `The site does not send it. Only click yes when you have sent ${sol(o.sol)} to ${o.payer} from your own wallet.`,
                  'Yes, I did',
                )
              )
                act({ action: 'payment', sig: o.sig, what: 'back' }, 'Marked as paid back.');
            },
            'btn',
          )
        : null,
      btn('Keep it', async () => {
        if (await sure(`Keep ${sol(o.sol)}?`, 'The buyer gets nothing for it. This cannot be taken back.', 'Keep it'))
          act({ action: 'payment', sig: o.sig, what: 'keep' }, 'Kept.');
      }),
    ),
  );
const adLine = (a) =>
  el(
    'article',
    { class: 'own-pay' + (a.pulled ? ' off' : '') },
    el(
      'div',
      {},
      el('h3', {}, el('a', { href: '/c/' + a.mint, target: '_blank', text: a.symbol || short(a.mint) })),
      el('p', { text: a.text }),
      el('p', {
        class: 'dim',
        text: `${PLACE[a.place] || a.place}, ${hours(a.hours)} from ${clockAt(a.start)}, paid ${sol(a.sol)}`,
      }),
    ),
    el(
      'div',
      { class: 'own-do' },
      a.pulled
        ? el('p', { class: 'dim', text: 'You took it off.' })
        : btn('Take it off', async () => {
            if (
              await sure(
                `Take the ad for ${a.symbol || 'this coin'} off?`,
                'It disappears at once and cannot be put back. The buyer does not get the money back by itself.',
                'Take it off',
              )
            )
              act({ action: 'ad-off', id: a.id }, 'The ad is off.');
          }),
    ),
  );
const moneyPart = (m, pub) => {
  if (!m?.here) return [];
  const b = pub?.burned,
    line =
      !b || pub.direct
        ? null
        : el('p', {
            class: 'dim',
            text: [
              b.times
                ? `Burned so far: ${num(b.coins)} coins for ${sol(b.sol)}, in ${b.times} ${b.times === 1 ? 'purchase' : 'purchases'}.`
                : 'Nothing has been burned yet.',
              pub.burnOn ? null : 'Buying back is switched off.',
              pub.ads.sold ? `Ads sold: ${pub.ads.sold}, for ${sol(pub.ads.sol)}.` : null,
              pub.waiting.sol != null
                ? `Ready for the burn: ${sol(pub.waiting.sol)}. Waiting until ads have run: ${sol(pub.waiting.untilAdsRan)}.`
                : null,
            ]
              .filter(Boolean)
              .join(' '),
          });
  return [
    m.odd.length
      ? part(
          'Payments that did not fit',
          m.odd.length,
          el('p', {
            class: 'dim own-lead',
            text:
              'This SOL waits. The site spends none of it until you choose.' +
              (m.back ? '' : ' Paying back is not connected yet.'),
          }),
          m.odd.map((o) => oddLine(o, m.back)),
        )
      : null,
    part(
      'Paid ads',
      m.ads.length,
      m.ads.length
        ? m.ads.map(adLine)
        : el('p', {
            class: 'dim',
            text: m.open ? 'No ad is booked right now.' : 'Ads are switched off, nobody can buy one.',
          }),
      line,
    ),
  ].filter(Boolean);
};
// Coins launched on our own site, once that part is there.
const launchedPart = (list) =>
  !list?.length
    ? []
    : [
        part(
          'Launched here',
          list.length,
          list.slice(0, 12).map((c) =>
            el(
              'article',
              { class: 'own-small' },
              coinImg(c, 40),
              el(
                'div',
                {},
                el('b', { text: c.symbol || short(c.mint) }),
                ' ',
                el('span', { class: 'dim', text: c.name || '' }),
                c.t || c.at || c.born ? el('p', { class: 'dim', text: `${age(c.t || c.at || c.born)} ago` }) : null,
              ),
              btn('Open', async () => {
                coin = c.mint;
                await load();
                $('.own-find')?.scrollIntoView({ block: 'center' });
              }),
            ),
          ),
        ),
      ];
const older = async (c) => {
  let r;
  try {
    r = await api('/owner/coin/' + c.mint);
  } catch (e) {
    return toast(e.message, true);
  }
  const d = el(
    'dialog',
    { class: 'own-old' },
    el('h2', { text: `Pages of ${c.symbol || short(c.mint)}` }),
    el('p', { class: 'dim', text: 'Choose which one people see.' }),
    el(
      'div',
      { class: 'own-vers' },
      r.versions.map((v) =>
        el(
          'div',
          { class: 'own-ver' },
          v.content.logo
            ? el('img', { src: `/img/i/${v.content.logo}.webp`, width: 44, height: 44, alt: '' })
            : el('span', { class: 'own-nopic' }),
          el(
            'div',
            {},
            el('b', { text: age(v.at) + ' ago' }),
            el('p', { class: 'dim', text: v.content.desc.slice(0, 120) || 'no text' }),
            el('p', { class: 'dim', text: Object.values(v.content.links).filter(Boolean).join('  ') || 'no links' }),
          ),
          v.now
            ? el('span', { class: 'up', text: 'shown now' })
            : btn('Put back', () => {
                d.close();
                act({ action: 'info', mint: c.mint, version: v.id }, 'Older page is back.');
              }),
        ),
      ),
      el(
        'div',
        { class: 'own-ver' },
        el('span', { class: 'own-nopic' }),
        el(
          'div',
          {},
          el('b', { text: 'As it was launched' }),
          el('p', { class: 'dim', text: 'without anything the creator wrote here' }),
        ),
        c.infoBy === 'launch'
          ? el('span', { class: 'up', text: 'shown now' })
          : btn('Put back', () => {
              d.close();
              act({ action: 'info', mint: c.mint, version: null }, 'The page is empty again.');
            }),
      ),
    ),
    btn('Close', () => d.close()),
  );
  d.onclose = () => d.remove();
  document.body.append(d);
  d.showModal();
};
const siteOf = (l) => {
  try {
    return new URL(l).hostname.replace(/^www\./, '');
  } catch {
    return null;
  }
};
// One coin with all its buttons. `more` = what people reported.
const line = (c, more, extra) => {
  const web = siteOf(c.links.web);
  return el(
    'article',
    { class: 'own-coin' + (c.hidden ? ' off' : '') },
    coinImg(c, 56),
    el(
      'div',
      { class: 'own-what' },
      el(
        'h3',
        {},
        el('a', { href: '/c/' + c.mint, target: '_blank', text: c.symbol || short(c.mint) }),
        ' ',
        el('span', { class: 'dim', text: c.name || '' }),
      ),
      el(
        'p',
        { class: 'dim' },
        [
          c.hidden ? 'hidden' : 'visible',
          c.infoBy === 'creator' ? 'page set by the creator' : 'page from the launch',
          c.locked ? 'closed for changes' : null,
          c.mcap != null ? 'market value ' + money(c.mcap) : null,
        ]
          .filter(Boolean)
          .join(', '),
      ),
      c.note ? el('p', { class: 'down', text: 'Your warning: ' + c.note }) : null,
      c.desc ? el('p', { class: 'own-desc', text: c.desc.slice(0, 220) }) : null,
      Object.values(c.links).some(Boolean)
        ? el('p', { class: 'dim own-links', text: Object.values(c.links).filter(Boolean).join('   ') })
        : null,
      more || null,
    ),
    el(
      'div',
      { class: 'own-do' },
      c.hidden
        ? btn(
            'Show again',
            () => act({ action: 'hidden', mint: c.mint, value: false }, `${c.symbol || 'Coin'} is visible again.`),
            'btn',
          )
        : btn(
            'Hide coin',
            () => act({ action: 'hidden', mint: c.mint, value: true }, `${c.symbol || 'Coin'} is hidden.`),
            'btn own-red',
          ),
      extra || null,
      btn(c.note ? 'Change warning' : 'Add warning', async () => {
        const t = await ask('Warning people see on the coin (empty takes it away)', c.note, 'Save', 160);
        if (t !== null)
          act({ action: 'note', mint: c.mint, text: t }, t ? 'The warning is up.' : 'The warning is gone.');
      }),
      btn('Pages', () => older(c)),
      btn(c.locked ? 'Allow changes' : 'Stop changes', () =>
        act(
          { action: 'locked', mint: c.mint, value: !c.locked },
          c.locked ? 'The creator can change it again.' : 'The creator cannot change it now.',
        ),
      ),
      web && !['x.com', 't.me'].includes(web)
        ? btn('Block ' + web.slice(0, 26), () =>
            act({ action: 'host', host: web, value: true }, `All links to ${web} are gone.`),
          )
        : null,
    ),
  );
};
const WORDS = {
  hidden: (r) => (r.after ? 'hidden' : 'shown again'),
  locked: (r) => (r.after ? 'closed for changes' : 'open for changes'),
  note: (r) => (r.after ? `warning: ${r.after}` : 'warning taken away'),
  done: () => 'reports ticked off',
  info: (r) => (r.after == null ? 'page emptied' : 'older page put back'),
  host: (r) => (r.after ? 'website blocked' : 'website allowed again'),
  ad: () => 'ad taken off',
  payment: (r) =>
    `${sol(r.after.sol)} ${r.after.what === 'keep' ? 'kept' : r.after.done === 'please check' ? 'sent back, please check' : 'paid back'}`,
};
const part = (title, count, ...kids) =>
  el(
    'section',
    {},
    el('h2', {}, title, count == null ? null : el('span', { class: 'num dim', text: ' ' + count })),
    kids.flat(),
  );
const draw = () => {
  const d = data,
    shown = new Set([...d.reports.map((r) => r.coin.mint), ...d.marked.map((c) => c.mint)]),
    fresh = d.changed.filter((x) => !shown.has(x.coin.mint)),
    marked = d.marked.filter((c) => !d.reports.some((r) => r.coin.mint === c.mint)),
    find = el(
      'form',
      {
        class: 'own-find',
        onsubmit: async (e) => {
          e.preventDefault();
          const m =
            /0x[0-9a-f]{40}/i.exec(find.elements.q.value)?.[0].toLowerCase() ||
            /[1-9A-HJ-NP-Za-km-z]{32,44}/.exec(find.elements.q.value)?.[0];
          if (!m) return toast('Paste the address of a coin.', true);
          try {
            coin = m;
            await load();
          } catch (x) {
            toast(x.message, true);
          }
        },
      },
      el('input', {
        name: 'q',
        type: 'text',
        placeholder: 'Paste the address of a coin',
        class: 'own-in',
        spellcheck: false,
        'aria-label': 'Address of a coin',
        value: coin || '',
      }),
      el('button', { class: 'btn', type: 'submit', text: 'Find' }),
    );
  main.replaceChildren(
    part(
      'Reports',
      d.reports.length,
      d.reports.length
        ? d.reports.map((r) => {
            const n = {};
            r.list.forEach((x) => (n[x.reason] = (n[x.reason] || 0) + 1));
            return line(
              r.coin,
              el(
                'div',
                { class: 'own-rep' },
                el(
                  'p',
                  {},
                  el('b', { class: 'num', text: `${r.n} ${r.n === 1 ? 'person' : 'people'}` }),
                  `, last one ${age(r.at)} ago. `,
                  Object.entries(n)
                    .map(([k, v]) => `${d.reasons[k]} (${v})`)
                    .join(', '),
                ),
                r.list
                  .filter((x) => x.text)
                  .slice(0, 4)
                  .map((x) => el('blockquote', { text: x.text })),
              ),
              btn('It is fine', () => act({ action: 'done', mint: r.coin.mint }, 'Ticked off.')),
            );
          })
        : el('p', { class: 'dim', text: 'Nobody has reported anything.' }),
    ),
    ...moneyPart(d.money, d.pub),
    part('Find a coin', null, find, d.found ? line(d.found) : null),
    ...launchedPart(d.launched),
    part(
      'Hidden, warned or closed',
      marked.length,
      marked.length ? marked.map((c) => line(c)) : el('p', { class: 'dim', text: 'None.' }),
    ),
    part(
      'Pages creators changed last',
      null,
      fresh.length
        ? fresh.map((x) => line(x.coin, el('p', { class: 'dim', text: `changed ${age(x.at)} ago` })))
        : el('p', {
            class: 'dim',
            text: d.changed.length ? 'Only the coins above.' : 'No creator has changed a page yet.',
          }),
    ),
    part(
      'Blocked websites',
      d.hosts.length,
      el(
        'div',
        { class: 'own-hosts' },
        d.hosts.map((h) =>
          el(
            'div',
            {},
            el('span', { text: h }),
            btn('Allow', () => act({ action: 'host', host: h, value: false }, `${h} is allowed again.`)),
          ),
        ),
        btn('Block a website', async () => {
          const h = await ask('Which website? Every link to it disappears.', '', 'Block it', 200);
          if (h) act({ action: 'host', host: h, value: true }, 'Blocked.');
        }),
      ),
    ),
    part(
      'What you did',
      null,
      d.history.length
        ? el(
            'ol',
            { class: 'own-hist' },
            d.history.map((r) =>
              el(
                'li',
                { class: r.undone ? 'gone' : '' },
                el('span', { class: 'num dim', text: age(r.at) }),
                el(
                  'span',
                  {},
                  el('b', { text: r.name || short(r.key) }),
                  ' ',
                  WORDS[r.kind]?.(r) || r.kind,
                  r.undoOf ? ' (undo)' : '',
                ),
                r.fixed
                  ? el('span')
                  : r.undone
                    ? el('span', { class: 'dim', text: 'taken back' })
                    : btn('Undo', () => act({ action: 'undo', id: r.id }, 'Taken back.')),
              ),
            ),
          )
        : el('p', { class: 'dim', text: 'Nothing yet.' }),
    ),
    el(
      'p',
      { class: 'dim own-foot' },
      `Pictures from creators: ${d.disk.files}, ${(d.disk.bytes / 1e6).toFixed(1)} MB. `,
      d.how === 'wallet'
        ? btn('Sign out', async () => {
            await api('/owner/leave', {}).catch(() => {});
            start();
          })
        : 'You are in because this is the computer it runs on.',
    ),
  );
};
const load = async () => {
  const y = scrollY,
    me = data?.how,
    soft = (p) => api(p).catch(() => null),
    [all, money, pub, launched] = await Promise.all([
      api('/owner/all'),
      soft('/owner/money'),
      soft('/money'),
      soft('/launched'),
    ]);
  data = all;
  data.how = me;
  data.money = money;
  data.pub = pub;
  data.launched = (Array.isArray(launched) ? launched : launched?.coins || launched?.list || []).filter((c) => c?.mint);
  if (coin) {
    try {
      data.found = (await api('/owner/coin/' + coin)).coin;
    } catch (e) {
      toast(e.message, true);
    }
  }
  draw();
  scrollTo(0, y);
};
const start = async () => {
  let me;
  try {
    me = await api('/owner/me');
  } catch (e) {
    main.replaceChildren(el('p', { class: 'inf-err', text: e.message }));
    return;
  }
  if (me.in) {
    data = { how: me.in };
    return load();
  }
  const err = el('p', { class: 'inf-err', role: 'alert', hidden: true });
  const go = el('button', {
    class: 'btn',
    type: 'button',
    text: 'Sign in with your wallet',
    onclick: async () => {
      go.disabled = true;
      err.hidden = true;
      try {
        const w = await connect();
        const s = await api('/owner/start', { address: w.address }),
          sig = await w.signMessage(new TextEncoder().encode(s.message));
        await api('/owner/enter', { number: s.number, signature: b64(sig) });
        await start();
      } catch (e) {
        err.textContent = e.message;
        err.hidden = false;
      }
      go.disabled = false;
    },
  });
  main.replaceChildren(
    el(
      'div',
      { class: 'own-door' },
      el('h1', { text: 'Owner page' }),
      me.wallet
        ? el('p', {
            class: 'dim',
            text: `Only the wallet ${short(me.wallet)} gets in. It signs a text, nothing is sent.`,
          })
        : el('p', {
            class: 'dim',
            text: 'No owner wallet is set yet. Send your wallet address in the chat, then this page opens for it.',
          }),
      me.wallet ? go : null,
      err,
    ),
  );
};
start();
setInterval(() => {
  if (
    data &&
    !document.hidden &&
    !document.querySelector('dialog') &&
    !/INPUT|TEXTAREA/.test(document.activeElement.tagName)
  )
    load().catch(() => {});
}, 30e3);
