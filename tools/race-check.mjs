// The race on the front page. node tools/race-check.mjs <part> [url]   parts: live (against /api/board), trail (six minutes: was the coin really there?),
// events (made-up news, no network), old (what the front page could do before), frames (alone on the computer, please)
import { chromium } from 'playwright-core';
const [part = 'events', base = 'http://localhost:4952'] = process.argv.slice(2);
let good = 0,
  bad = 0;
const ok = (v, t) => {
    v ? good++ : bad++;
    console.log(v ? '  ok  ' : '  BAD ', t);
  },
  wait = (ms) => new Promise((r) => setTimeout(r, ms));
const br = await chromium.launch({ channel: 'chrome' }),
  errs = [];
const open = async (url, { phone, calm, init, routes, w = 1440, h = 900 } = {}) => {
  const cx = await br.newContext({
      viewport: phone ? { width: 390, height: 844 } : { width: w, height: h },
      isMobile: !!phone,
      hasTouch: !!phone,
      reducedMotion: calm ? 'reduce' : 'no-preference',
    }),
    p = await cx.newPage();
  p.on('pageerror', (e) => errs.push(e.message));
  p.on('console', (m) => m.type() === 'error' && errs.push(m.text()));
  if (init) await p.addInitScript(init);
  if (routes) await routes(p);
  await p.goto(base + url, { waitUntil: 'load' });
  return p;
};
// read from the screen only: where the coin stands between the 90% mark and the line, in percent
const see = (p) =>
  p.evaluate(() => {
    const r = (n) => n.getBoundingClientRect(),
      mid = (n) => {
        const b = r(n);
        return b.left + b.width / 2;
      },
      line = mid(document.querySelector('.finish')),
      at = Object.fromEntries(
        [...document.querySelectorAll('#race .mark:not([hidden])')].map((m) => [parseInt(m.textContent), r(m).left]),
      );
    return [...document.querySelectorAll('.run:not(.away):not(.through)')]
      .map((n) => {
        const f = n.querySelector('.disc .face'),
          end = line - f.offsetWidth / 2 - 3,
          x = mid(f),
          t = n.querySelector('.trail'),
          b = r(t),
          fell = t.classList.contains('fell'),
          pc = (x) => 90 + ((x - at[90]) / (end - at[90])) * 10;
        return {
          m: n.querySelector('.name').getAttribute('href').slice(3),
          y: r(n).top,
          p: pc(x),
          was: b.width < 1 ? pc(x) : pc(fell ? b.right : b.left),
          no: +n.querySelector('.no').textContent,
          sym: n.querySelector('b').textContent,
          val: n.querySelector('.say2').children[0].textContent,
          go: n.querySelector('.left2').textContent,
          mine: n.classList.contains('mine'),
          label: n.querySelector('.go').getAttribute('aria-label'),
        };
      })
      .sort((a, b) => a.y - b.y);
  });
const money = (v) => {
  const a = Math.abs(v);
  for (const [n, u] of [
    [1e9, 'B'],
    [1e6, 'M'],
    [1e3, 'K'],
  ])
    if (a >= n * 0.9995) {
      const x = a / n;
      return `$${x.toFixed(x < 100 ? (x < 10 ? 2 : 1) : 0)}${u}`;
    }
  return `$${a.toFixed(a < 10 && a > 0 ? 2 : 0)}`;
};

// What the board really said, once a second for all pages together (more often runs into the server's own limit), and what the live stream said in between.
// The screen may be a few seconds behind a coin that trades all the time, but it may never show anything that neither of them had.
const seenAt = new Map(),
  stop = new AbortController();
let on = true,
  asked = 0,
  refused = 0;
const line = (c) => [
    Date.now(),
    c.progress,
    money(c.toBondUsd) + ' to go' + (c.dexPaid ? ', dex paid' : ''),
    money(c.mcap),
  ],
  note = (m, c) => {
    const l = m.get(c.mint) || [];
    l.push(line(c));
    m.set(c.mint, l);
  },
  told = new Map();
const watched = (q) => {
  if (!seenAt.has(q)) {
    const had = new Map();
    seenAt.set(q, had);
    (async () => {
      while (on) {
        asked++;
        try {
          const r = await fetch(q);
          if (!r.ok) throw r.status;
          for (const c of (await r.json()).coins) note(had, c);
        } catch {
          refused++;
        }
        await wait(1000);
      }
    })();
  }
  return { had: seenAt.get(q), told };
};
if (part === 'live')
  (async () => {
    const r = await fetch(base + '/api/live', { signal: stop.signal }),
      d = new TextDecoder();
    let b = '';
    for await (const x of r.body) {
      b += d.decode(x, { stream: true });
      for (let i; (i = b.indexOf('\n\n')) >= 0; b = b.slice(i + 2)) {
        const e = b.slice(0, i);
        if (/^event: tick/m.test(e)) for (const c of JSON.parse(/^data: (.*)$/m.exec(e)[1])) note(told, c);
      }
    }
  })().catch((e) => on && console.log('stream', e.message));

if (part === 'live')
  await Promise.all(
    [
      ['/', {}],
      ['/?view=race', {}],
      ['/', { phone: true }],
      ['/?view=race&chain=bnb', {}],
    ].map(async ([url, o]) => {
      const p = await open(url, o),
        name = url + (o.phone ? ' phone' : ''),
        chain = /chain=(\w+)/.exec(url)?.[1],
        q = `${base}/api/board?list=climbing&limit=120${chain ? '&chain=' + chain : ''}`,
        { had, told } = watched(q);
      await wait(9000);
      let between = 0,
        seen = 0,
        order = 0,
        rounds = 0,
        looks = 0,
        late = 0;
      const coins = new Set(),
        off = { p: [], go: [], val: [] };
      for (; rounds < 15; rounds++) {
        const t = Date.now(),
          s = await see(p);
        await wait(700);
        seen = Math.max(seen, s.length);
        for (const x of s) {
          const l = (had.get(x.m) || []).filter((v) => v[0] > t - 7000 && v[0] < t + 700);
          if (!l.length) continue;
          looks++;
          coins.add(x.m);
          const at = [...l, ...(told.get(x.m) || []).filter((v) => v[0] > t - 7000 && v[0] < t + 700)]
              .map((v) => v[1])
              .filter((v) => v != null),
            lo = Math.min(...at) - 0.35,
            hi = Math.max(...at) + 0.35,
            g = l.filter((v) => v[2] === x.go),
            m = l.filter((v) => v[3] === x.val);
          if (x.p < lo || x.p > hi) off.p.push([x.sym, x.p.toFixed(1), lo.toFixed(1), hi.toFixed(1)]);
          const n = (told.get(x.m) || []).filter((v) => v[0] > t - 7000 && v[0] < t + 200),
            same = n.some((v) => v[2] === x.go && v[3] === x.val);
          if (same && (!g.length || !m.length)) {
            between++;
            continue;
          }
          if (!g.length) off.go.push([x.sym, x.go, l.at(-1)[2]]);
          else late = Math.max(late, t - g.at(-1)[0]);
          if (!m.length) off.val.push([x.sym, x.val, l.at(-1)[3]]);
        }
        const ps = s.map((x) => x.p);
        if (ps.every((v, i) => !i || v <= ps[i - 1] + 0.6) && s.every((x, i) => x.no === i + 1)) order++;
        await wait(900);
      }
      ok(coins.size >= 5 || chain, `${name}: ${seen} lanes, ${coins.size} coins, ${looks} looks`);
      for (const [k, t] of [
        ['p', 'places on the track'],
        ['go', 'dollars to go'],
        ['val', 'market values'],
      ])
        ok(
          !off[k].length,
          `${name}: ${t}, all as the board had them ${off[k].length ? off[k].length + ' off: ' + off[k].slice(0, 4).join(' | ') : ''}`,
        );
      console.log(
        `       at most ${(late / 1000).toFixed(1)} s behind the board; ${between} looks fell between two board readings and fit the live stream exactly`,
      );
      ok(order >= rounds - 2, `${name}: order fits in ${order} of ${rounds} looks`);
    }),
  );
if (part === 'live') {
  on = false;
  stop.abort();
  ok(asked > 20 && !refused, `the board answered every time (${asked} asked, ${refused} refused)`);
}

if (part === 'trail') {
  // note where every coin is, and look six minutes later whether its trail starts where it was
  const p = await open('/?view=race', { h: 1200 }),
    log = [];
  await wait(4000);
  const t0 = Date.now();
  while (Date.now() - t0 < 400e3) {
    const t = Date.now();
    for (const c of (await (await fetch(base + '/api/board?list=climbing&limit=120')).json()).coins)
      log.push([t, c.mint, c.progress]);
    await wait(6000);
  }
  await wait(1200);
  const now = Date.now(),
    s = await see(p);
  let n = 0,
    off = [];
  for (const x of s) {
    const h = log.filter((l) => l[1] === x.m && now - l[0] > 235e3 && now - l[0] < 375e3).map((l) => l[2]);
    if (h.length < 10) continue;
    n++;
    const lo = Math.min(...h) - 0.8,
      hi = Math.max(...h) + 0.8,
      edge = x.was < 74 && lo < 75;
    if (!edge && (x.was < lo || x.was > hi)) off.push([x.sym, x.was.toFixed(1), lo.toFixed(1), hi.toFixed(1)]);
  }
  ok(n >= 3, `${n} coins were seen for long enough`);
  ok(!off.length, `their trails start where they were five minutes ago ${JSON.stringify(off)}`);
}

// ---- made-up coins: a stream we hold in our own hands
const fake = () => {
  window.EventSource = class extends EventTarget {
    constructor(u) {
      super();
      this.readyState = 1;
      if (/\/live$/.test(u)) window.es = this;
    }
    close() {
      this.readyState = 2;
    }
  };
  window.news = (k, d) => window.es.dispatchEvent(new MessageEvent(k, { data: JSON.stringify(d) }));
};
const mk = (i, progress, more = {}) => {
  const V = 279.9 + 793.1 * (1 - progress / 100);
  return {
    mint: String.fromCharCode(65 + i).repeat(40) + 'pump',
    chain: 'sol',
    name: 'Coin ' + i,
    symbol: 'C' + i,
    img: null,
    mcap: (32190 / V ** 2) * 1000 * 60,
    price: 1e-5,
    supply: 1e9,
    quote: 'SOL',
    stage: 'curve',
    dex: false,
    progress,
    toBondUsd: Math.round((100 - progress) * 170),
    born: Date.now() - 9e5,
    ch5m: 0,
    vol5m: 900,
    vol1h: 5000,
    links: {},
    spark: [],
    creatorHeldPct: 1,
    creatorSold: 0,
    ...more,
  };
};
const st = (more = {}) => ({
  now: Date.now(),
  live: true,
  lagMs: 300,
  solUsd: 60,
  since: Date.now() - 7e6,
  coins: 9,
  climbing: 9,
  bonded24h: 1,
  chains: {
    bnb: { live: true, since: Date.now() - 7e6, climbing: 0, there: 0, bonded24h: 0 },
    base: { live: true, loose: true, since: Date.now() - 7e6, climbing: 0, there: 2, bonded24h: 0 },
  },
  ...more,
});
const world = () => ({
  coins: Array.from({ length: 12 }, (_, i) => mk(i, 96 - i * 3)),
  done: [mk(20, 100, { dex: true, dexAt: Date.now() - 6e4 })],
  gone: new Set(),
  base: [
    mk(21, 12, { chain: 'base', mint: '0x' + 'a'.repeat(40), vol5m: 0 }),
    mk(22, 4, { chain: 'base', mint: '0x' + 'b'.repeat(40), vol5m: 0 }),
  ],
});
const routes = (W) => (p) =>
  p.route('**/api/**', (r) => {
    const u = new URL(r.request().url()),
      js = (o, s = 200) => r.fulfill({ status: s, json: o }),
      ch = u.searchParams.get('chain');
    if (u.pathname === '/api/board') {
      const k = u.searchParams.get('list');
      return js({
        status: st(),
        coins:
          ch === 'base' && k === 'climbing'
            ? W.base
            : ch && ch !== 'sol'
              ? []
              : ch === 'base'
                ? []
                : k === 'open'
                  ? W.done
                  : [...W.coins].sort((a, b) => b.progress - a.progress),
      });
    }
    const m = /^\/api\/coin\/([^/]+)$/.exec(u.pathname)?.[1];
    if (m) {
      const c = [...W.coins, ...W.done].find((c) => c.mint === m);
      return W.gone.has(m) || !c ? js({ error: 'We do not know this coin.' }, 404) : js(c);
    }
    return js(u.pathname === '/api/paid' ? { coins: [] } : {});
  });
const set = async (p, W, ...l) => {
  for (const [i, progress] of l) Object.assign(W.coins[i], mk(i, progress));
  await p.evaluate(
    (l) => window.news('tick', l),
    l.map(([i]) => W.coins[i]),
  );
};
const syms = async (p) => (await see(p)).map((x) => x.sym).join(' '),
  strip = (p) => p.evaluate(() => document.querySelector('#me').innerText.replace(/\s+/g, ' ').trim());

if (part === 'events')
  await Promise.all(
    [{}, { phone: true }, { calm: true }].map(async (o) => {
      const tag = o.phone ? 'phone: ' : o.calm ? 'calm: ' : '',
        W = world(),
        p = await open('/', { ...o, init: fake, routes: routes(W) }),
        say = (v, t) => ok(v, tag + t);
      await p.evaluate((s) => window.news('status', s), st());
      await wait(1500);
      let s = await see(p);
      const n = s.length;
      say(
        s.map((x) => x.sym).join() === Array.from({ length: n }, (_, i) => 'C' + i).join(),
        `${n} coins start in order: ${await syms(p)}`,
      );
      say(
        s.every((x, i) => Math.abs(x.p - (96 - i * 3)) < 0.35),
        'and stand where they are',
      );
      // follow
      await p
        .locator('.run', { hasText: 'C3' })
        .locator('.go')
        .click({ position: { x: 60, y: 28 } });
      await wait(300);
      say(/^C3 4th, \$2\.2\dK to go/.test(await strip(p)), 'one tap follows: ' + (await strip(p)));
      say((await p.evaluate(() => JSON.parse(localStorage.getItem('unpaid.run')).sym)) === 'C3', 'kept on this device');
      // overtake: C3 passes two coins, with the trail of what it made
      const from = 87;
      await set(p, W, [3, 94.5]);
      await wait(1400);
      s = await see(p);
      say(s[1].sym === 'C3' && s[1].no === 2, `overtakes: ${await syms(p)}`);
      say(/2nd/.test(await strip(p)), 'its place follows: ' + (await strip(p)));
      Object.assign(W.coins[3], {
        ch5m: +((((279.9 + 793.1 * (1 - from / 100)) / (279.9 + 793.1 * (1 - 94.5 / 100))) ** 2 - 1) * 100).toFixed(1),
      });
      await p.evaluate((c) => window.news('tick', [c]), W.coins[3]);
      await wait(1300);
      s = await see(p);
      say(Math.abs(s[1].was - from) < 0.5, `trail starts where it was: ${s[1].was.toFixed(1)} for ${from}`);
      // a hair ahead does not swap at once, but it does after four seconds
      await set(p, W, [1, 94.6]);
      await wait(500);
      const at1 = (await see(p)).findIndex((x) => x.sym === 'C3');
      await wait(4300);
      await set(p, W, [1, 94.6]);
      await wait(900);
      const at2 = (await see(p)).findIndex((x) => x.sym === 'C3');
      say(at1 <= 2 && at2 === 2, `side by side: no flicker, then the true order (${at1}, ${at2})`);
      // fall back, below everybody who is shown: the followed one stays in view with its true place
      await set(p, W, [3, 61]);
      await wait(1400);
      s = await see(p);
      const me = s.find((x) => x.mine);
      say(
        me && me.no === 12 && Math.abs(me.p - 61) < 0.5,
        `falls back and stays in view: ${me?.no}th at ${me?.p.toFixed(1)}%`,
      );
      say(s.length === n, 'as many lanes as before');
      W.coins[3].ch5m = -40;
      await p.evaluate((c) => window.news('tick', [c]), W.coins[3]);
      await wait(1200);
      say(
        await p.evaluate(() => document.querySelector('.run.mine .trail').classList.contains('fell')),
        'lost ground is shown in front of it',
      );
      // out of sight, it comes along
      if (!o.calm) {
        await p.evaluate(() => {
          document.querySelector('footer').style.marginTop = '1200px';
          scrollTo(0, 900);
        });
        await wait(500);
        const b = await p.evaluate(() => {
          const r = document.querySelector('#me').getBoundingClientRect();
          return (
            document.querySelector('#follow').classList.contains('float') &&
            r.top > 0 &&
            r.bottom <= innerHeight &&
            r.left >= 0 &&
            r.right <= innerWidth
          );
        });
        say(b, 'scrolled away: the followed coin comes along');
        await p.evaluate(() => scrollTo(0, 0));
        await wait(400);
      }
      // another coin bonds
      const B = Object.assign(W.coins[0], { dex: true, progress: 100, dexAt: Date.now(), stage: 'pool' });
      W.coins = W.coins.filter((c) => c !== B);
      W.done.unshift(B);
      await p.evaluate((c) => window.news('open', c), B);
      await wait(2300);
      say(
        (await p.evaluate(() => document.querySelector('#opened a')?.getAttribute('href'))) === '/c/' + B.mint,
        'a bond: it stands behind the line',
      );
      say(!(await syms(p)).split(' ').includes('C0'), 'and runs no more');
      // a coin nobody sees any more
      const lost = W.coins.find((c) => c.symbol === 'C2');
      W.coins = W.coins.filter((c) => c !== lost);
      // reload: the followed one is still followed, then it bonds
      await p.reload();
      await p.evaluate((s) => window.news('status', s), st());
      await wait(1500);
      say(/^C3 /.test(await strip(p)), 'after a reload it is still followed: ' + (await strip(p)));
      say(!(await syms(p)).split(' ').includes('C2'), 'the coin that is gone is gone');
      const c3 = W.coins.find((c) => c.symbol === 'C3');
      Object.assign(c3, { dex: true, progress: 100, dexAt: Date.now(), stage: 'pool' });
      W.coins = W.coins.filter((c) => c !== c3);
      W.done.unshift(c3);
      await p.evaluate((c) => window.news('open', c), c3);
      await wait(2400);
      say(
        (o.phone ? /^C3 bonded Open its dex/ : /^C3 bonded \d+s ago\. You followed it from 87%\./).test(
          await strip(p),
        ) &&
          (await p.evaluate(() => {
            const l = [...document.querySelectorAll('#me .who, #me .open, #me .off')].map((n) =>
              n.getBoundingClientRect(),
            );
            return l.every((r, i) => !i || r.left >= l[i - 1].right);
          })),
        'the followed one bonds: ' + (await strip(p)),
      );
      say(
        (await p.evaluate(() => document.querySelector('#me .open').getAttribute('href'))) === '/c/' + c3.mint,
        'with the way to its dex',
      );
      say(
        /C3 bonded/.test(await p.evaluate(() => document.querySelector('#said').textContent)),
        'and it is said aloud',
      );
      await p.click('#me .off');
      await wait(300);
      say(
        /^Tap a coin/.test(await strip(p)) && !(await p.evaluate(() => localStorage.getItem('unpaid.run'))),
        'done: nothing followed',
      );
      // the followed coin disappears altogether, and one that bonded while the page was closed
      await p.evaluate(
        (m) => localStorage.setItem('unpaid.run', JSON.stringify({ m, from: 70, sym: 'OLD', won: 0 })),
        'Z'.repeat(44),
      );
      await p.reload();
      await wait(1500);
      say(/^OLD is not to be found/.test(await strip(p)), 'a followed coin that is gone: ' + (await strip(p)));
      await p.evaluate(
        (m) => localStorage.setItem('unpaid.run', JSON.stringify({ m, from: 70, sym: 'C0', won: 0 })),
        B.mint,
      );
      await p.reload();
      await wait(1500);
      say(/^C0 bonded/.test(await strip(p)), 'bonded while the page was closed: ' + (await strip(p)));
      await p.click('#me .off');
      // lost connection and back
      await p.evaluate(() => {
        window.es.readyState = 0;
        window.es.onerror();
      });
      await wait(400);
      say(
        await p.evaluate(
          () =>
            document.querySelector('#wall').classList.contains('old') &&
            /No connection/.test(document.querySelector('#count').textContent) &&
            !document.querySelector('.livedot').hidden,
        ),
        'no connection is said, and the line is grey',
      );
      await p.evaluate((s) => window.news('status', s), st());
      await wait(300);
      say(!(await p.evaluate(() => document.querySelector('#wall').classList.contains('old'))), 'and it comes back');
      // chains
      await p.click('#chains [data-k=base]');
      await wait(1300);
      say(/quiet on Base/.test(await strip(p)), 'quiet chain: ' + (await strip(p)));
      s = await see(p).catch(() => []);
      say((await syms(p)) === 'C21 C22', 'with the coins that are there');
      await p.click('#chains [data-k=bnb]');
      await wait(900);
      say(
        (await p.evaluate(
          () => !document.querySelector('#quiet').hidden && document.querySelector('#quiet').textContent,
        )) === 'No coin is on its way on BNB Chain right now.',
        'empty chain: ' + (await p.evaluate(() => document.querySelector('#quiet').textContent)),
      );
      say(/chain=bnb/.test(p.url()), 'the address knows the chain');
      await p.click('#chains [data-k=all]');
      await wait(1200);
      // keyboard
      if (!o.phone) {
        await p.focus('.run .go[tabindex="0"]');
        await p.keyboard.press('ArrowDown');
        await p.keyboard.press('ArrowDown');
        await p.keyboard.press('Enter');
        await wait(300);
        const t = await strip(p),
          third = (await see(p))[2].sym;
        say(t.startsWith(third + ' 3rd'), 'keyboard: two down, Enter follows: ' + t);
        await p.keyboard.press('ArrowLeft');
        say(await p.evaluate(() => document.activeElement.classList.contains('name')), 'left: its page');
        say(
          (await p.evaluate(() => document.querySelectorAll('#lanes [tabindex="0"]').length)) === 2,
          'one stop for the whole race',
        );
      }
      // hidden: nothing moves, afterwards everything is right
      await p.evaluate(() => {
        Object.defineProperty(document, 'hidden', { value: true, configurable: true });
      });
      const low = W.coins.find((c) => c.symbol === 'C5');
      let was = await syms(p);
      await set(p, W, [W.coins.indexOf(low), 98]).catch(() => {});
      Object.assign(low, mk(5, 98));
      await p.evaluate((c) => window.news('tick', [c]), low);
      await wait(700);
      say((await syms(p)) === was, 'hidden: nothing is drawn');
      await p.evaluate(() => {
        delete document.hidden;
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await wait(500);
      say((await see(p))[0].sym === 'C5', 'back again: all is right at once');
      const wide = await p.evaluate(() => document.documentElement.scrollWidth - innerWidth);
      say(wide <= 0, 'nothing sticks out');
    }),
  );

if (part === 'old')
  await Promise.all(
    [{}, { phone: true }].map(async (o) => {
      const p = await open('/', o),
        say = (v, t) => ok(v, (o.phone ? 'phone: ' : '') + t),
        n = () => p.evaluate(() => document.querySelectorAll('#rows .r').length),
        first = () =>
          p.evaluate(() =>
            [...document.querySelectorAll('#rows .r')]
              .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)[0]
              ?.getAttribute('href'),
          );
      await wait(4500);
      say((await n()) > 5, `list has rows (${await n()})`);
      for (const k of ['open', 'hot', 'new']) {
        await p.click(`#tabs [data-k=${k}]`);
        await wait(2200);
        say(
          (await n()) > 3 &&
            (await p.evaluate((k) => document.querySelector(`#tabs [data-k=${k}]`).getAttribute('aria-pressed'), k)) ===
              'true',
          `list ${k} (${await n()} rows)`,
        );
      }
      await p.click('#tabs [data-k=open]');
      await wait(800);
      if (o.phone) {
        await p.selectOption('#sortsel', 'mcap');
        await wait(2500);
        say((await n()) > 3, 'sorting');
        await p.click('#tabs [data-k=paid]');
        await wait(500);
        say(await p.isVisible('#paid'), 'paid list');
        await p.click('#tabs [data-k=climbing]');
      } else {
        await p.click('#head .mcap');
        await wait(2500);
        const v = await p.evaluate(() =>
          [...document.querySelectorAll('#rows .r')]
            .sort((a, b) => a.getBoundingClientRect().top - b.getBoundingClientRect().top)
            .slice(0, 5)
            .map((r) => r.querySelector('.mcap').textContent),
        );
        say(v.length === 5 && /[MBK]$/.test(v[0]), 'sorting by value ' + v);
        await p.click('#tf [data-k="1h"]');
        await wait(1500);
        say(
          (await p.evaluate(() => document.querySelector('#tf [data-k="1h"]').getAttribute('aria-pressed'))) === 'true',
          'time frame',
        );
        await p.keyboard.press('1');
        await wait(800);
        say((await p.evaluate(() => document.body.dataset.list)) === 'climbing', 'key 1');
        await p.keyboard.press('j');
        await p.keyboard.press('j');
        await wait(300);
        say(await p.evaluate(() => !!document.querySelector('#rows .r.sel')), 'keys j and k');
        await p.keyboard.press('Escape');
        say(!(await p.evaluate(() => document.querySelector('#rows .r.sel'))), 'Escape');
      }
      await p.fill('.search input', 'unpaid');
      await wait(2500);
      say((await p.evaluate(() => document.querySelectorAll('#found a').length)) > 0, 'search');
      await p.fill('.search input', '');
      await p.click('#sound');
      say((await p.evaluate(() => document.querySelector('#sound').textContent)) === 'Sound on', 'sound button');
      await p.evaluate(() => scrollTo(0, 0));
      await p.click('#chains [data-k=bnb]');
      await wait(2500);
      const ms = await p.evaluate(() =>
        [...document.querySelectorAll('.run .name,#rows .r,#opened a')].map((a) => a.getAttribute('href')),
      );
      say(ms.length > 0 && ms.every((h) => h.startsWith('/c/0x')), `chain choice: ${ms.length} coins, all on BNB`);
      await p.click('#chains [data-k=all]');
      await wait(1500);
      await p.click('#full');
      await wait(1200);
      say(/view=race/.test(p.url()) && !(await p.isVisible('.under')), 'full view with its own address');
      await p.goBack();
      await wait(1200);
      say(!/view=race/.test(p.url()) && (await p.isVisible('.under')), 'back to the lists');
      await p.evaluate(() => scrollTo(0, 0));
      const h = await p.evaluate(() => document.querySelector('.run .name').getAttribute('href'));
      await p.evaluate(() => document.querySelector('.run .name').click());
      await p.waitForURL('**' + h, { timeout: 8000 }).catch(() => {});
      say(p.url().endsWith(h), 'the name opens its page');
      await p.goBack();
      await wait(3000);
      say((await p.evaluate(() => document.querySelectorAll('.run').length)) > 3, 'back: the race runs again');
    }),
  );

if (part === 'frames')
  for (const [name, o, slow] of [
    ['desktop', {}, 1],
    ['desktop, full view', { full: 1, w: 1920, h: 1080 }, 1],
    ['phone, 4 x slower', { phone: true }, 4],
    ['phone, 4 x slower, full view', { phone: true, full: 1 }, 4],
  ]) {
    const W = world();
    W.coins = Array.from({ length: 26 }, (_, i) =>
      mk(i % 26, 96 - i * 1.6, { mint: (i + 'x').padEnd(44, 'A').replaceAll('0', 'o') }),
    );
    const p = await open(o.full ? '/?view=race' : '/', { ...o, init: fake, routes: routes(W) });
    await p.evaluate((s) => window.news('status', s), st());
    await wait(2500);
    const cdp = await p.context().newCDPSession(p);
    await cdp.send('Emulation.setCPUThrottlingRate', { rate: slow });
    const r = await p.evaluate(async (coins) => {
      // ten bursts a second, every coin moves in each of them
      const d = [];
      let last = performance.now(),
        on = true;
      const f = (t) => {
        d.push(t - last);
        last = t;
        if (on) requestAnimationFrame(f);
      };
      requestAnimationFrame(f);
      const long = [];
      new PerformanceObserver((l) => long.push(...l.getEntries().map((e) => e.duration))).observe({ type: 'longtask' });
      const t = setInterval(() => {
        for (const c of coins) {
          c.progress = Math.min(98, Math.max(52, c.progress + (Math.random() - 0.48) * 3));
          c.ch5m = +((Math.random() - 0.3) * 40).toFixed(1);
          c.toBondUsd = (100 - c.progress) * 170;
        }
        window.news('tick', coins);
      }, 100);
      await new Promise((r) => setTimeout(r, 8000));
      clearInterval(t);
      on = false;
      const s = d.slice(5).sort((a, b) => a - b);
      return {
        frames: s.length,
        typical: +s[s.length >> 1].toFixed(1),
        p95: +s[Math.floor(s.length * 0.95)].toFixed(1),
        worst: +s.at(-1).toFixed(1),
        over50: s.filter((x) => x > 50).length,
        long: long.length,
      };
    }, W.coins);
    ok(r.p95 <= (slow > 1 ? 50 : 25), `${name}: ${JSON.stringify(r)}`);
    await p.context().close();
  }
const noise = errs.filter((e) => !/404/.test(e));
ok(!noise.length, 'no errors in the console ' + noise.slice(0, 4));
console.log(part, good, 'ok', bad, 'bad');
await br.close();
process.exit(bad ? 1 : 0);
