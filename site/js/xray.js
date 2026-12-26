// X-ray of a coin: who bought first, who is still in, who left. A coin is scanned, the wallets inside are circles: area = share bought,
// green = what is still there, grey ring = gone. Only facts from the chain, no judgement. Loaded when somebody opens it.
import { api, copy, el, money, outLink, short, toast } from './common.js';
import { chainOf, isSol, wallet } from './chains.js';
import { after, CUT, headline, holding, isIn, pack, part, plain, share, sums } from './xray-pack.js';

const S = 'http://www.w3.org/2000/svg',
  s = (t, a = {}, ...k) => {
    const n = document.createElementNS(S, t);
    for (const [x, v] of Object.entries(a)) n.setAttribute(x, v);
    n.append(...k);
    return n;
  };
const put = (n, t) => {
  if (n._t !== t) {
    n._t = t;
    n.textContent = t;
  }
  return n;
};

export function mountXray(box, { mint, coin }) {
  let D = null,
    on = false,
    timer = 0,
    again = 0,
    picked = null,
    places = [],
    scanned = false,
    asked = 0;
  const marks = new Map(),
    rows = new Map(),
    late = [];
  const M = encodeURIComponent(mint);
  // ---- what stands there from the start
  const num = el('b', { class: 'num' }),
    rest = el('span'),
    head = el('h2', { class: 'xh' }, num, ' ', rest),
    facts = el('div', { class: 'xf' }),
    say = el('p', { class: 'xs', role: 'status' }),
    foot = el('p', { class: 'dim small xn' });
  const word = {},
    line = (k, name) => {
      const v = el('b', { class: 'num' }),
        r = el('div', { class: 'kv' }, el('span', { text: name }), v);
      word[k] = { r, v };
      return r;
    };
  facts.append(
    line('top', 'At most they held'),
    line('hold', 'They hold now'),
    line('same', 'Bought in the launch block'),
    line('creator', 'The creator'),
  );
  const inside = s('g', { 'clip-path': 'url(#xopen)' }),
    face = s('g', { 'clip-path': 'url(#xshut)' }),
    beam = s('g', { class: 'beam' }, s('rect', { x: -1.4, y: -118, width: 2.8, height: 236, rx: 1.4 }));
  const shut = s('rect', { x: -110, y: -120, width: 220, height: 240 }),
    open = s('rect', { x: -110, y: -120, width: 220, height: 240 }),
    pic = el('div', { class: 'xpic' });
  const svg = s(
    'svg',
    { viewBox: '-106 -122 212 244', role: 'img' },
    s(
      'defs',
      {},
      s('clipPath', { id: 'xshut' }, shut),
      s('clipPath', { id: 'xopen' }, open),
      s('clipPath', { id: 'xround' }, s('circle', { r: 100 })),
    ),
    face,
    inside,
    beam,
  );
  pic.append(svg);
  inside.append(s('circle', { r: 98.7, class: 'shell' }));
  const bubbles = s('g');
  inside.append(bubbles);
  const btn = el('button', { class: 'btn', text: 'Share this X-ray', onclick: () => tell() }),
    save = el('a', {
      class: 'btn ghost',
      text: 'Get the picture',
      href: `/card/x/${M}.png`,
      target: '_blank',
      rel: 'noopener',
    });
  const tbody = el('tbody'),
    table = el(
      'table',
      { class: 'xt' },
      el(
        'thead',
        {},
        el(
          'tr',
          {},
          ...[
            ['', 'i'],
            ['Wallet', ''],
            ['Came in', ''],
            ['Paid', 'r paid'],
            ['Bought', 'r'],
            ['Holds now', 'r'],
          ].map(([t, c]) => el('th', { class: c, text: t })),
        ),
      ),
      tbody,
    );
  const main = el(
      'div',
      { class: 'xr', hidden: true },
      pic,
      el('div', { class: 'xw' }, head, facts, el('div', { class: 'row' }, btn, save)),
      say,
    ),
    wait = el('p', { class: 'empty', role: 'status' });
  box.replaceChildren(wait, main, table, foot);
  table.hidden = true;

  const scanAt = (x) => {
    shut.setAttribute('width', x + 110);
    open.setAttribute('x', x);
    open.setAttribute('width', 110 - x);
    beam.setAttribute('transform', `translate(${x} 0)`);
  };
  const cover = () => {
    const c = coin();
    face.replaceChildren(s('circle', { r: 100, class: 'coinface' }));
    if (c.img) {
      const i = s('image', {
        href: c.img,
        x: -100,
        y: -100,
        width: 200,
        height: 200,
        preserveAspectRatio: 'xMidYMid slice',
        'clip-path': 'url(#xround)',
      });
      i.onerror = () => i.remove();
      face.append(i);
    } else
      face.append(
        Object.assign(s('text', { y: 32, 'text-anchor': 'middle', class: 'letter' }), {
          textContent: [...(c.symbol || '?')][0].toUpperCase(),
        }),
      );
  };
  // the line runs over the coin once and stops where the open half begins
  const scan = () => {
    if (scanned) return scanAt(CUT);
    scanned = true;
    if (matchMedia('(prefers-reduced-motion:reduce)').matches) return scanAt(CUT);
    const t0 = performance.now(),
      D1 = 1150,
      step = (t) => {
        const p = Math.min(1, Math.max(0, (t - t0) / D1)),
          e = p < 0.5 ? 4 * p ** 3 : 1 - (-2 * p + 2) ** 3 / 2;
        scanAt(100 + (CUT - 100) * e);
        if (p < 1) requestAnimationFrame(step);
      };
    scanAt(100);
    requestAnimationFrame(step);
    setTimeout(() => scanAt(CUT), D1 + 200);
  };

  // ---- one wallet: its circle and its row
  const holds = (x) =>
    x.now == null
      ? '–'
      : !isIn(x)
        ? 'nothing'
        : x.lockedPct
          ? `${share(x.nowPct + x.lockedPct)}, ${x.nowPct < 0.005 ? 'all' : share(x.lockedPct)} locked`
          : share(x.nowPct);
  const about = (x) =>
    `${x.who === 'creator' ? 'The creator' : short(x.w)} bought ${share(x.pct)}${x.usd ? ` for ${money(x.usd)}` : ''}${x.block === 0 ? ' in the launch block' : `, ${after(x, D.born)} after the launch`}. ${!isIn(x) ? 'Holds nothing now.' : x.lockedPct ? `Has ${share(x.lockedPct)} locked${x.nowPct >= 0.005 ? ` and holds ${share(x.nowPct)}` : ''}.` : `Holds ${share(x.nowPct)} now.`}`;
  const pick = (w) => {
    if (picked === w) return;
    for (const m of [marks, rows]) {
      m.get(picked)?.g?.classList.remove('on');
      m.get(w)?.g?.classList.add('on');
    }
    picked = w;
    hint();
  };
  const hint = () => {
    const x = D?.list.find((x) => x.w === picked);
    put(say, x ? about(x) : 'Green is still in, a grey ring has left. The size is how much a wallet bought.');
  };
  const bubble = (x) => {
    let m = marks.get(x.w);
    if (m) return m;
    const disc = s('circle', { r: 100, class: 'disc' }),
      g = s('g', { class: 'b' }, s('circle', { r: 100, class: 'ring' }), disc);
    g.onpointerenter = (e) => e.pointerType === 'mouse' && pick(x.w);
    g.onclick = (e) => {
      e.stopPropagation();
      pick(x.w);
    };
    m = { g, disc };
    marks.set(x.w, m);
    bubbles.append(g);
    return m;
  };
  const row = (x) => {
    let r = rows.get(x.w);
    if (r) return r;
    const c = coin(),
      cells = {
        i: el('td', { class: 'i num' }),
        t: el('td'),
        paid: el('td', { class: 'r paid num' }),
        got: el('td', { class: 'r num' }),
        now: el('td', { class: 'r num now' }),
      };
    r = {
      ...cells,
      g: el(
        'tr',
        {
          onpointerenter: (e) => e.pointerType === 'mouse' && pick(x.w),
          onfocusin: () => pick(x.w),
          onclick: () => pick(x.w),
        },
        cells.i,
        el(
          'td',
          { class: x.who ? 'cr' : '' },
          outLink(wallet(c, x.w), x.who === 'creator' ? 'the creator' : x.who ? 'the launcher' : short(x.w), '', {
            known: chainOf(c).site,
          }),
        ),
        cells.t,
        cells.paid,
        cells.got,
        cells.now,
      ),
    };
    rows.set(x.w, r);
    return r;
  };
  const paint = (x) => {
    const m = bubble(x),
      r = row(x),
      p = part(x),
      inn = isIn(x);
    m.disc.style.transform = `scale(${p ? Math.max(0.12, Math.sqrt(p)) : 0})`;
    m.g.classList.toggle('full', p > 0.985);
    m.g.classList.toggle('in', inn);
    put(r.got, share(x.pct));
    put(r.now, holds(x));
    put(r.paid, x.usd == null ? '–' : money(x.usd));
    r.now.classList.toggle('up', inn);
  };
  const totals = () => {
    const t = sums(D),
      [n, w] = headline(D, t);
    put(num, n);
    put(rest, w);
    put(word.top.r.firstChild, D.read ? 'At the start they held' : 'At most they held');
    put(word.top.v, `${plain(t.top)} of all coins`);
    put(word.hold.v, holding(t));
    put(word.same.v, t.same ? `${t.same} ${t.same === 1 ? 'wallet' : 'wallets'}, ${plain(t.samePct)}` : 'nobody');
    const c = D.list.find((x) => x.who === 'creator') || D.list.find((x) => x.who);
    word.creator.r.hidden = !coin().creator && !c;
    put(word.creator.r.firstChild, c?.who === 'launcher' ? 'The launcher' : 'The creator');
    put(
      word.creator.v,
      c
        ? isIn(c)
          ? c.lockedPct
            ? `has ${plain(c.lockedPct)} locked${c.nowPct >= 0.005 ? `, holds ${plain(c.nowPct)}` : ''}`
            : `holds ${plain(c.nowPct)}`
          : 'holds nothing of what it bought'
        : 'is not one of them',
    );
    svg.setAttribute('aria-label', `${n} ${w}`);
    hint();
  };
  const layout = () => {
    places = pack(D.list);
    D.list.forEach((x, i) => {
      const p = places[i],
        m = bubble(x);
      if (p) {
        m.g.style.transform = `translate(${p.x.toFixed(2)}px,${p.y.toFixed(2)}px) scale(${(p.r / 100).toFixed(4)})`;
        m.g.style.setProperty('--r', p.r.toFixed(2));
      }
      m.size = x.pct;
    });
  };
  const draw = () => {
    const know = new Set(D.list.map((x) => x.w));
    let moved = !places.length || places.length !== D.list.length;
    for (const m of [marks, rows])
      for (const [w, o] of m)
        if (!know.has(w)) {
          o.g.remove();
          m.delete(w);
          moved = true;
        }
    D.list.forEach((x, i) => {
      const r = row(x);
      put(r.i, String(i + 1));
      put(r.t, after(x, D.born));
      if (tbody.children[i] !== r.g) tbody.insertBefore(r.g, tbody.children[i] || null);
      const m = marks.get(x.w);
      if (!m || Math.abs(m.size / x.pct - 1) > 0.15) moved = true;
      paint(x);
    });
    if (moved) layout();
    box.classList.toggle(
      'nopaid',
      D.list.every((x) => x.usd == null),
    );
    totals();
    const k = chainOf(coin()).name;
    put(
      foot,
      [
        `Read from ${k}${D.at ? ' at ' + new Date(D.at).toLocaleTimeString('en', { hourCycle: 'h23' }) : ''}.`,
        D.read &&
          'We read the start of this coin from the chain afterwards, so only what they bought at the start counts.',
        !D.read && 'Bought counts until a wallet sells for the first time.',
        D.supply < D.made * 0.999 &&
          'What they bought is a share of all coins made, what they hold is a share of the coins left after burning.',
        !D.chain && 'The chain did not answer just now. What they hold is counted from the trades we saw.',
        D.list.length < D.max &&
          !D.open &&
          (D.read ? 'Later buyers are not in this list.' : 'Our line broke after these buyers, so the list ends here.'),
        'Left means a wallet holds less than 1% of what it bought. It sold, or sent the coins somewhere else.',
      ]
        .filter(Boolean)
        .join(' '),
    );
  };

  // ---- asking, and what happens in between
  const words = {
    reading: 'Reading the first trades of this coin from the chain. That can take a minute.',
    busy: 'Many coins are being read right now. This one comes soon.',
    many: 'This coin has too many trades to read back to its start.',
    unseen: 'We did not see this coin being made, so we do not know who bought first.',
    failed: 'The chain does not answer right now. Trying again.',
    empty: 'Nobody has bought this coin yet.',
  };
  const load = async () => {
    clearTimeout(timer);
    clearTimeout(again);
    again = 0;
    if (!on) return;
    if (document.hidden) {
      document.addEventListener('visibilitychange', load, { once: true });
      return;
    }
    asked = Date.now();
    let d;
    try {
      d = await api(`/coin/${M}/xray`);
    } catch {
      d = { state: 'failed' };
    }
    if (!on) return;
    const next = (ms) => {
      clearTimeout(timer);
      timer = setTimeout(load, ms);
    };
    if (d.state !== 'ok' || !d.list.length) {
      if (!D) {
        put(wait, words[d.state === 'ok' ? 'empty' : d.state] || words.failed);
        wait.hidden = false;
        wait.classList.toggle('busy', d.state === 'reading' || d.state === 'busy');
      }
      return next({ reading: 3e3, busy: 8e3, many: 6e5, unseen: 6e5 }[d.state] || 12e3);
    }
    const first = !D;
    D = d;
    if (d.at && d.ago != null) {
      const cut = Date.now() - d.ago - 1500;
      for (const [at, t] of late) if (at > cut) apply(t);
    } // trades that are newer than what the chain just told us
    if (first) {
      cover();
      wait.hidden = true;
      main.hidden = table.hidden = false;
    }
    draw();
    if (first) scan();
    next(35e3);
  };
  const apply = (t) => {
    const x = D.list.find((x) => x.w === t.user);
    if (!x) return null;
    const n = t.side === 'buy' ? t.tokens : -t.tokens;
    x.now = Math.max(0, x.now + n);
    x.nowPct = D.supply ? (x.now / D.supply) * 100 : null;
    if (n < 0) x.sold = true;
    else if (!D.read && !x.sold) {
      x.got += n;
      x.pct = (x.got / D.supply) * 100;
      if (x.usd != null) x.usd += t.usd || 0;
    }
    return x;
  };
  const trades = (l) => {
    const at = Date.now();
    for (const t of l) late.push([at, t]);
    while (late.length > 400 || (late.length && at - late[0][0] > 9e4)) late.shift();
    if (!on || !D) return;
    const hit = new Set();
    let more = false;
    for (const t of l) {
      const x = apply(t);
      if (x) hit.add(x);
      else if (D.open && t.side === 'buy') more = true;
    }
    if (hit.size) {
      for (const x of hit) paint(x);
      totals();
    }
    if (more && !again) again = setTimeout(load, Math.max(2500, 6000 - (at - asked)));
  };
  const tell = async () => {
    const c = coin(),
      t = sums(D),
      [n, w] = headline(D, t),
      url = `${location.origin}/x/${mint}`,
      text = `$${c.symbol}: ${n} ${w}`;
    if (navigator.share && matchMedia('(pointer:coarse)').matches) {
      try {
        await navigator.share({ title: `X-ray of $${c.symbol}`, text, url });
      } catch {}
    } else copy(`${text} ${url}`, 'Text and link copied');
  };
  svg.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && pick(null));
  tbody.addEventListener('pointerleave', (e) => e.pointerType === 'mouse' && pick(null));
  svg.addEventListener('click', () => pick(null));
  put(wait, 'Taking the X-ray.');
  wait.classList.add('busy');
  return {
    show: () => {
      if (on) return;
      on = true;
      load();
    },
    hide: () => {
      on = false;
      clearTimeout(timer);
      clearTimeout(again);
      again = 0;
    },
    trades,
  };
}
