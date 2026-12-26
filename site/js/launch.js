// The launch page: what you type is what the coin's page shows. The coin's own key is made here, signs once and is thrown away.
import './launch-nacl.js';
import { $, age, bondTag, coinImg, el, api, money, mountTop, short } from './common.js';
import { connect, current, onChange } from './wallet.js';
import { b58 } from './trade-check.js';
import { checkLaunch } from './launch-check.js';
import { float, least, market, quoteBuy, units } from './trade-math.js';
import { ownColor } from './dex-color.js';

const nacl = self.nacl,
  F = Object.fromEntries(['name', 'symbol', 'desc', 'x', 'tg', 'buy'].map((k) => [k, $('#' + k)])),
  go = $('#go'),
  say = $('#say'),
  view = $('#view'),
  KEEP = 'unpaid-launch';
let key = nacl.sign.keyPair(),
  mint = b58(key.publicKey),
  setup = null,
  sol = null,
  busy = false,
  pic = null,
  twice = '';
const SOL = (v) => {
  const n = Number(v) / 1e9;
  return n === 0 ? '0' : n < 0.001 ? n.toFixed(5) : n < 1 ? String(+n.toFixed(4)) : String(+n.toFixed(3));
};
const bytes = (s) => new TextEncoder().encode(s).length,
  B = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)),
  wait = (ms) => new Promise((r) => setTimeout(r, ms));
const tell = (t, kind = '') => {
  say.textContent = t || '';
  say.className = kind;
  say.hidden = !t;
};

// ---- what is typed ----
const link = {
  x: (v) => {
    const m =
      /^(?:(?:https?:\/\/)?(?:www\.|mobile\.)?(?:x|twitter)\.com\/)?@?(\w{1,15}(?:\/status\/\d{1,25})?|i\/communities\/\d{1,25})\/?(?:\?\S*)?$/i.exec(
        v,
      );
    return m ? 'https://x.com/' + m[1] : undefined;
  },
  tg: (v) => {
    const m =
      /^(?:(?:https?:\/\/)?(?:www\.)?(?:t|telegram)\.me\/)?@?(\+[\w-]{4,40}|joinchat\/[\w-]{4,40}|[A-Za-z]\w{2,40})\/?$/i.exec(
        v,
      );
    return m ? 'https://t.me/' + m[1] : undefined;
  },
};
const read = () => {
  const t = (k) => F[k].value.trim().replace(/[ \t]+/g, ' '),
    l = (k) => (t(k) ? link[k](t(k)) : null),
    raw = t('buy').replace(',', '.') || '0';
  return {
    name: t('name'),
    symbol: t('symbol').replace(/^\$+/, '').replace(/\s+/g, ''),
    desc: t('desc').replace(/\n{3,}/g, '\n\n'),
    x: l('x'),
    tg: l('tg'),
    buy: /^0*\.?0*$/.test(raw) ? 0n : units(raw, 9),
  };
};
/** The first thing that is missing or wrong: [field, words]. */
const wrong = (c) =>
  !pic
    ? ['pic', 'Your coin needs a picture.']
    : !c.name
      ? ['name', 'Your coin needs a name.']
      : bytes(c.name) > 32
        ? ['name', 'This name is too long for pump.fun. Emojis count for four letters.']
        : !c.symbol
          ? ['symbol', 'Your coin needs a ticker.']
          : bytes(c.symbol) > 13
            ? ['symbol', 'This ticker is too long for pump.fun. Emojis count for four letters.']
            : c.x === undefined
              ? ['x', 'The X link has to be a name like @unpaid, or a link to x.com.']
              : c.tg === undefined
                ? ['tg', 'The Telegram link has to start with t.me/']
                : c.buy == null
                  ? ['buy', 'Type an amount in SOL, or 0.']
                  : c.buy && c.buy < 1_000_000n
                    ? ['buy', 'Your own buy has to be 0, or at least 0.001 SOL.']
                    : c.buy && setup && quote(c.buy).bonds
                      ? ['buy', 'That would buy the whole curve at once. Take less.']
                      : null;
const curve = () => market(setup.curve),
  quote = (v) => quoteBuy(curve(), v);

// ---- its page, while you type ----
const V = {
  logo: el('span', { class: 'v-logo' }),
  name: el('h2'),
  sym: el('b'),
  links: el('span', { class: 'v-links' }),
  desc: el('p', { class: 'v-desc' }),
  cap: el('strong', { class: 'num', text: '–' }),
  bar: el('i'),
  prog: el('span', { class: 'num' }),
  to: el('span', { class: 'dim', text: 'to its own dex' }),
  url: el('code'),
  wear: el('b'),
};
view.append(
  el('p', { class: 'v-is dim', text: 'Its page, from the first second' }),
  el('div', { class: 'v-head' }, V.logo, el('div', {}, V.name, el('p', { class: 'dim' }, V.sym, V.links))),
  V.desc,
  el('p', { class: 'v-cap' }, el('span', { class: 'dim', text: 'Market value at the start' }), V.cap),
  el(
    'div',
    { class: 'v-chart', 'aria-hidden': 'true' },
    el('span', { class: 'dim', text: 'The first trade starts the chart' }),
  ),
  el('div', { class: 'v-climb' }, el('p', {}, V.prog, V.to, V.wear), el('div', { class: 'track' }, V.bar)),
  el('div', { class: 'v-url' }, el('span', { class: 'dim', text: 'Website, written into the coin' }), V.url),
);
const draw = () => {
  const c = read();
  V.name.textContent = c.name || 'Paper Boat';
  V.name.classList.toggle('ghost', !c.name);
  V.sym.textContent = c.symbol || 'BOAT';
  V.sym.classList.toggle('ghost', !c.symbol);
  V.name.style.setProperty('--f', Math.max(22, 38 - Math.max(0, [...c.name].length - 12)) + 'px');
  V.desc.textContent = c.desc;
  V.desc.hidden = !c.desc;
  V.links.textContent = [c.x && 'X', c.tg && 'Telegram'].filter(Boolean).join('  ');
  const dom = setup?.domain || location.host;
  V.url.replaceChildren(dom + '/c/', el('wbr'), mint);
  go.textContent = busy || (!current() ? 'Connect wallet' : c.symbol ? 'Launch ' + c.symbol : 'Launch it');
  for (const b of document.querySelectorAll('.quick button'))
    b.setAttribute('aria-pressed', String(c.buy != null && units(b.textContent, 9) === c.buy));
  if (!setup) return;
  const q = c.buy ? quote(c.buy) : null,
    m = curve(),
    q1 = m.q + (q?.net ?? 0n),
    b1 = m.b - (q?.get ?? 0n),
    cap = Number((q1 * m.supply) / b1) / 1e9,
    all = m.supply,
    prog = q ? Number((q.get * 10000n) / m.left) / 100 : 0;
  V.cap.textContent = sol ? money(cap * sol) : cap.toFixed(1) + ' SOL';
  V.prog.textContent = `${prog < 10 ? +prog.toFixed(1) : Math.round(prog)} %`;
  V.bar.style.transform = `scaleX(${Math.min(1, prog / 100)})`;
  const early = wantsPaid();
  view.classList.toggle('paid', early);
  V.to.textContent = early ? 'to the bond, its dex is already open' : 'to its own dex';
  V.wear.hidden = early;
  $('#get').textContent =
    c.buy == null
      ? 'Type an amount in SOL, or 0.'
      : !c.buy
        ? 'You can start with nothing of your own.'
        : q.bonds
          ? 'That would buy the whole curve at once.'
          : `You get ${money(float(q.get, 6)).slice(1)} ${c.symbol || 'coins'}, ${+(Number((q.get * 100000n) / all) / 1000).toFixed(2)} % of all coins.`;
  cost(c);
};
// What it costs, before anything is signed. `exact` comes from the try-out on Solana.
let exact = null,
  price = null;
const early = $('#early'),
  box2 = $('#paid'),
  wantsPaid = () => !early.hidden && box2.checked;
box2.onchange = () => draw();
const guess = (c) => BigInt(setup.deposit[c.buy ? 'buy' : 'plain']) + 120_000n;
const cost = (c) => {
  const net = exact ?? guess(c),
    row = (k, v, cls) => el('div', { class: cls }, el('dt', { text: k }), el('dd', { class: 'num', text: v })),
    d = (v) => (sol ? ` · ${money((Number(v) / 1e9) * sol)}` : '');
  $('#cost').replaceChildren(
    ...(c.buy ? [row('Your own buy', SOL(c.buy) + ' SOL')] : []),
    row('Solana, to open the coin', (exact ? '' : 'about ') + SOL(net) + ' SOL'),
    row('UNPAID, for the launch', '0'),
    ...(wantsPaid() ? [row('Dex paid, on the next page', '$' + price)] : []),
    row(
      'Together',
      wantsPaid() && sol
        ? `${SOL((c.buy || 0n) + net)} SOL + $${price}`
        : SOL((c.buy || 0n) + net) + ' SOL' + d((c.buy || 0n) + net),
      'all',
    ),
  );
};

// ---- the picture: cut to a square here, so that big photos from a phone work too ----
const box = $('#pic'),
  file = $('#file');
const take = async (f) => {
  if (!f) return;
  tell('');
  if (!/^image\/(png|jpeg|webp|gif)$/.test(f.type)) return tell('Only PNG, JPG, WEBP or GIF pictures.', 'bad');
  let img;
  try {
    img = await createImageBitmap(f);
  } catch {
    return tell('This picture could not be opened. Try another one.', 'bad');
  }
  const n = Math.min(img.width, img.height),
    c = document.createElement('canvas');
  c.width = c.height = 512;
  const g = c.getContext('2d');
  g.imageSmoothingQuality = 'high';
  g.drawImage(img, (img.width - n) / 2, (img.height - n) / 2, n, n, 0, 0, 512, 512);
  img.close();
  const blob = await new Promise((r) => c.toBlob(r, 'image/webp', 0.92));
  if (pic) URL.revokeObjectURL(pic.src);
  pic = { blob, src: URL.createObjectURL(blob), id: null, at: 0 };
  box.replaceChildren(el('img', { src: pic.src, alt: 'Your picture' }), el('span', { text: 'Change' }));
  box.classList.add('has');
  V.logo.replaceChildren(el('img', { src: pic.src, alt: '' }));
  draw();
  const col = await ownColor(pic.src);
  V.wear.textContent = col ? ', in its own colour' : '';
  view.style.setProperty('--own', col ? col.hex : 'var(--text)'); // like its real page: green until the bond, then this
};
box.onclick = () => file.click();
file.onchange = () => {
  take(file.files[0]);
  file.value = '';
};
for (const [k, on] of [
  ['dragenter', 1],
  ['dragover', 1],
  ['dragleave', 0],
  ['drop', 0],
])
  document.addEventListener(k, (e) => {
    e.preventDefault();
    box.classList.toggle('over', !!on);
    if (k === 'drop') take(e.dataTransfer.files[0]);
  });
document.addEventListener('paste', (e) => {
  const f = [...(e.clipboardData?.files || [])][0];
  if (f) {
    e.preventDefault();
    take(f);
  }
});
const upload = async () => {
  if (pic.id && Date.now() - pic.at < 40 * 60e3) return pic.id;
  const r = await fetch('/api/launch/pic', { method: 'POST', body: pic.blob }),
    o = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(o.error || 'The picture did not arrive. Try again.'), { plain: true });
  pic.at = Date.now();
  return (pic.id = o.id);
};

// ---- a known ticker is only said, never forbidden ----
let st,
  sq = 0;
const same = $('#same');
const look = () => {
  clearTimeout(st);
  const n = ++sq,
    s = read().symbol;
  if (!s) {
    same.hidden = true;
    return;
  }
  st = setTimeout(async () => {
    const r = await api('/launch/same?symbol=' + encodeURIComponent(s)).catch(() => ({}));
    if (n !== sq) return;
    same.hidden = !r.same;
    if (r.same)
      same.replaceChildren(
        `There already is a ${r.same.symbol} that bonded: `,
        el('a', { href: '/c/' + r.same.mint, target: '_blank', text: r.same.name }),
        `, worth ${money(r.same.mcap)}. People may mix them up.`,
      );
  }, 400);
};

const grow = () => {
  F.desc.style.height = 'auto';
  F.desc.style.height = F.desc.scrollHeight + 'px';
};
for (const [k, f] of Object.entries(F))
  f.oninput = () => {
    exact = null;
    if (!busy) tell('');
    f.closest('label').classList.remove('bad');
    if (k === 'desc') grow();
    if (k === 'symbol') look();
    draw();
  };
F.buy.onfocus = () => F.buy.select();
for (const b of document.querySelectorAll('.quick button'))
  b.onclick = () => {
    F.buy.value = b.textContent;
    F.buy.oninput();
  };

// ---- the launch ----
const lock = (w) => {
  busy = w || false;
  for (const f of Object.values(F)) f.disabled = !!w;
  box.disabled = box2.disabled = go.disabled = !!w;
  document.querySelectorAll('.quick button').forEach((b) => {
    b.disabled = !!w;
  });
  draw();
};
const follow = async (sig, paid) => {
  for (;;) {
    let s;
    try {
      s = await api('/launch/sent/' + sig);
    } catch (e) {
      if (e.status === 404) {
        sessionStorage.removeItem(KEEP);
        throw Object.assign(new Error('We lost sight of this launch. Look into your wallet before you try again.'), {
          plain: true,
        });
      }
      await wait(2500);
      continue;
    }
    if (s.state === 'landed') {
      tell(paid ? 'Your coin is live. Opening the page for dex paid…' : 'Your coin is live. Opening its page…', 'good');
      if (s.ready) {
        sessionStorage.removeItem(KEEP);
        location.href = paid ? '/paid?coin=' + s.mint : '/c/' + s.mint;
        return;
      }
    } else if (s.state !== 'waiting') {
      sessionStorage.removeItem(KEEP);
      throw Object.assign(new Error(s.why || 'That did not work.'), { plain: true, unsure: s.state === 'unknown' });
    }
    await wait(1000);
  }
};
const run = async () => {
  if (busy) return;
  tell('');
  const c = read();
  if (!current()) {
    try {
      await connect();
    } catch (e) {
      if (!e.refused) tell(e.message, 'bad');
    }
    draw();
    return;
  }
  const w = wrong(c);
  if (w) {
    tell(w[1], 'bad');
    if (w[0] === 'pic') box.focus();
    else {
      F[w[0]].closest('label').classList.add('bad');
      F[w[0]].focus();
    }
    return;
  }
  if (!setup) return tell('Solana did not answer yet. Try again in a moment.', 'bad');
  if (!setup.on) return tell('Launching here is not open yet.', 'bad');
  const me = current(),
    shown = exact ?? guess(c),
    low = c.buy ? least(quote(c.buy).get, 100) : 0n;
  try {
    lock('Trying it out on Solana…');
    const id = await upload(),
      body = {
        mint,
        address: me.address,
        name: c.name,
        symbol: c.symbol,
        desc: c.desc,
        x: c.x,
        tg: c.tg,
        pic: id,
        buy: '' + c.buy,
        least: '' + low,
      };
    const b = await api('/launch/build', body);
    if (b.changed) {
      for (const k of ['name', 'symbol', 'desc']) F[k].value = b.changed[k];
      grow();
      return tell('We took out letters that nobody can see. Look at it again, then press once more.', 'bad');
    }
    const want = {
      address: me.address,
      mint,
      name: c.name,
      symbol: c.symbol,
      desc: c.desc,
      x: c.x,
      tg: c.tg,
      domain: setup.domain,
      uri: b.uri,
      buy: c.buy,
      least: low,
    };
    await checkLaunch(B(b.tx), want, { json: b.json });
    exact = BigInt(b.network) + BigInt(b.deposit);
    if (exact > shown + 500_000n && twice !== '' + exact) {
      twice = '' + exact;
      return tell(
        'Solana asks for a little more than shown before. The numbers above are right now. Press once more.',
        'bad',
      );
    }
    lock('Say yes in your wallet…');
    const back = await me.signTransaction(B(b.tx)),
      t = await checkLaunch(back, want, { json: b.json, wallet: true });
    const sig = nacl.sign.detached(Uint8Array.from(t.message), key.secretKey),
      out = Uint8Array.from(back);
    out.set(sig, 1 + 64);
    lock('Launching…');
    const r = await api('/launch/send', { id: b.id, tx: btoa(String.fromCharCode(...out)) });
    try {
      sessionStorage.setItem(KEEP, JSON.stringify({ sig: r.sig, at: Date.now(), paid: wantsPaid() }));
    } catch {
      /* private window */
    }
    key.secretKey.fill(0);
    key = null;
    await follow(r.sig, wantsPaid());
  } catch (e) {
    tell(e.plain || e.status ? e.message : 'Something broke on this page. Nothing was sent. Load it again.', 'bad');
    if (!e.plain && !e.status) console.error(e);
    if (!key) {
      key = nacl.sign.keyPair();
      mint = b58(key.publicKey);
    }
  } finally {
    if (!/Opening/.test(say.textContent)) lock(false);
  }
};
$('#make').onsubmit = (e) => {
  e.preventDefault();
  run();
};

const st0 = mountTop({
    onStatus: (s) => {
      if (s.solUsd) sol = s.solUsd;
    },
  }),
  status = () =>
    api('/status')
      .then((s) => {
        st0(s);
        if (!busy) draw();
      })
      .catch(() => st0(null));
status();
setInterval(status, 15e3);
onChange(() => draw());
const prepare = () =>
  api('/launch/setup')
    .then((s) => {
      setup = s;
      if (!s.on) tell('Launching here is not open yet. You can already look around.');
      else if (s.kept === 'here')
        $('.fine').append(
          ' Right now its picture and text are kept on our own server, because the free lasting store is full.',
        );
      draw();
    })
    .catch(() => setTimeout(prepare, 5000));
prepare();
draw();
// Opening the dex before the bond is MONEY's page. The switch is only here while that page really takes it.
api('/paid')
  .then((p) => {
    if (!p.on && !p.practice) return;
    price = p.usd;
    $('#usd').textContent = '$' + p.usd + (p.practice ? ' (practice)' : '');
    early.hidden = false;
    draw();
  })
  .catch(() => {});
// Coins made here before, the most valuable first. Nothing is shown while there is none.
const made = () =>
  api('/board?list=home')
    .then((o) => {
      const l = o.coins.slice(0, 8);
      $('#made').hidden = !l.length;
      $('#made-list').replaceChildren(
        ...l.map((c) => {
          const t = bondTag(c);
          return el(
            'a',
            { href: '/c/' + c.mint },
            coinImg(c, 40),
            el('span', {}, el('b', { text: c.symbol || short(c.mint) }), t),
            el('b', { class: 'num', text: money(c.mcap) }),
          );
        }),
      );
    })
    .catch(() => {});
made();
setInterval(() => document.hidden || made(), 30e3);
// The page was closed while a launch was on its way: look what became of it.
try {
  const k = JSON.parse(sessionStorage.getItem(KEEP));
  if (k && Date.now() - k.at < 20 * 60e3) {
    lock('Launching…');
    follow(k.sig, k.paid).catch((e) => {
      tell(e.message, 'bad');
      lock(false);
    });
  }
} catch {
  /* nothing kept */
}
addEventListener('beforeunload', (e) => {
  if (busy && !/Opening/.test(say.textContent)) e.preventDefault();
});
