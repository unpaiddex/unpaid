// UNPAID: one program for the data, the pages and the small jobs around them.
import { DatabaseSync } from 'node:sqlite';
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { createHttp, fail } from './http.mjs';
import { isCoin, plain } from './address.mjs';

const here = dirname(fileURLToPath(import.meta.url)),
  root = join(here, '..'),
  site = join(root, 'site');
const arg = (k) => {
  const i = process.argv.indexOf('--' + k);
  return i > 0 ? process.argv[i + 1] : undefined;
};
const settings = JSON.parse(readFileSync(arg('settings') || join(root, 'settings.json'), 'utf8'));
const dataDir = resolve(arg('data') || process.env.UNPAID_DATA || join(root, 'data'));
mkdirSync(dataDir, { recursive: true });
const port = +(arg('port') || process.env.PORT || settings.port),
  from = arg('from');
const log = (...a) => console.log(new Date().toISOString().slice(11, 19), ...a);

const db = new DatabaseSync(join(dataDir, 'unpaid.db'));
db.exec('PRAGMA journal_mode=WAL; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=4000; PRAGMA cache_size=-16000;');
const http = createHttp({ log }),
  mods = {};
const ctx = { settings, dataDir, siteDir: site, db, log, http, mods, port, engine: null };

const load = async (p) => (existsSync(join(here, p)) ? import(pathToFileURL(join(here, p))) : null);
const engineMod = from ? await import('./remote.mjs') : await load('engine/index.mjs');
if (!engineMod) {
  log('no engine yet: start with --from http://127.0.0.1:4941');
  process.exit(1);
}
const sol = await engineMod.create(from ? { from, log } : ctx);
// the other chains; a copy that gets its data from another copy gets them from there too (--chains on: reads them itself)
const engine = (ctx.engine =
  arg('chains') === 'off' || (from ? arg('chains') !== 'on' : settings.chains === false)
    ? sol
    : await (await import('./chains/index.mjs')).create({ ctx, sol, log }));

const need = (m0) => {
  const m = plain(m0);
  if (!isCoin(m)) throw fail(400, 'That is not a coin address.');
  return m;
};
const lim = (v, d, max) => Math.min(max, Math.max(1, Math.floor(+v) || d));
// always a copy, so that the engine's own numbers and texts stay untouched
const deco = (c0) => {
  const c = c0 && { ...c0, chain: c0.chain || 'sol', links: { ...c0.links } };
  if (c) for (const m of Object.values(mods)) m.decorate?.(c);
  return c;
};
const seenBy = (l) => l.map(deco).filter((c) => !c.hidden);
const A = (path, handler, limit) => http.add({ method: 'GET', path, handler, ...(limit && { limit }) });

for (const [k, p] of [
  ['info', 'info/index.mjs'],
  ['money', 'money/index.mjs'],
  ['trade', 'trade/index.mjs'],
  ['launch', 'launch/index.mjs'],
  ['card', 'card/index.mjs'],
  ['locks', 'locks/index.mjs'],
  ['vault', 'vault/index.mjs'],
  ['push', 'push/index.mjs'],
  ['widget', 'widget/index.mjs'],
]) {
  const m = await load(p);
  if (!m) continue;
  try {
    mods[k] = await m.create(ctx);
    for (const r of mods[k].routes || []) http.add(r);
    log('loaded', k);
  } catch (e) {
    log('could not load', k, e.stack);
    if (process.env.STRICT) process.exit(1);
  }
}

A('/api/status', (q, s, { query }) => engine.status(isCoin(plain(query.mint)) ? plain(query.mint) : undefined));
// Coins launched on our own page, the most valuable first. Ones we know come from memory, a few unknown ones are looked up.
let homes = { at: 0, l: [] };
const launched = async () => {
  if (Date.now() - homes.at < 10e3) return homes.l;
  homes = { at: Date.now(), l: homes.l };
  const l = [];
  let ask = 4;
  for (const m of mods.launch?.made?.(60) || []) {
    const c = engine.peek?.(m) || (ask-- > 0 ? await engine.coin(m).catch(() => null) : null);
    if (c) l.push(c);
  }
  return (homes.l = l.sort((a, b) => (b.mcap || 0) - (a.mcap || 0)));
};
A('/api/board', async (q, s, { query }) =>
  query.list === 'home'
    ? { status: await engine.status(), coins: seenBy(await launched()) }
    : {
        status: await engine.status(),
        coins: seenBy(
          await engine.board({
            list: query.list || 'climbing',
            sort: query.sort || 'mcap',
            limit: lim(query.limit, 60, 200),
            chain: /^[a-z]{2,12}$/.test(query.chain || '') ? query.chain : undefined,
          }),
        ),
      },
);
A(
  '/api/search',
  async (q, s, { query }) => {
    const t = String(query.q || '')
      .trim()
      .slice(0, 60);
    return t ? seenBy(await engine.search(t)) : [];
  },
  [90, 60],
);
A('/api/coin/:mint', async (q, s, { params }) => {
  const c = deco(await engine.coin(need(params.mint)));
  if (!c) throw fail(404, 'We do not know this coin.');
  return c;
});
A('/api/coin/:mint/candles', (q, s, { params, query }) =>
  engine.candles(need(params.mint), query.tf || '1m', query.to ? +query.to : undefined, lim(query.limit, 500, 1500)),
);
A('/api/coin/:mint/trades', (q, s, { params, query }) => engine.trades(need(params.mint), lim(query.limit, 60, 200)));
A(
  '/api/coin/:mint/holders',
  async (q, s, { params }) => {
    const h = await engine.holders(need(params.mint));
    if (!h) throw fail(503, 'Holders are not here yet.');
    return h;
  },
  [60, 60],
);

// X-ray: the first buyers of a coin and what they still hold. Coins they locked away are still theirs, so those are named too.
ctx.xray = async (mint) => {
  const d = await engine.xray?.(mint);
  if (d?.state !== 'ok' || !d.supply) return d;
  const k = await Promise.race([
      mods.locks?.get(mint).catch(() => null),
      new Promise((r) => setTimeout(r, 1200, null)),
    ]),
    by = new Map(k?.locked?.by || []);
  for (const x of d.list) {
    const n = x.who === 'creator' && k?.locked ? Math.max(by.get(x.w) || 0, k.locked.byCreator) : by.get(x.w);
    if (n > 0) {
      x.locked = n;
      x.lockedPct = (n / d.supply) * 100;
    }
  }
  return d;
};
A(
  '/api/coin/:mint/xray',
  async (q, s, { params }) => {
    const m = need(params.mint),
      c = deco(await engine.coin(m));
    if (!c || c.hidden) throw fail(404, 'We do not know this coin.');
    const d = await ctx.xray(m);
    if (!d) throw fail(503, 'Not here yet.');
    return { ...d, ago: d.at ? Date.now() - d.at : null };
  },
  [60, 60],
);

// One text for all visitors: only what moves, short numbers. Coins that may be new to a page (close to the bond) come whole.
const MOVES = [
  'progress',
  'toBondUsd',
  'mcap',
  'price',
  'liq',
  'ch5m',
  'ch1h',
  'ch6h',
  'ch24h',
  'vol5m',
  'vol1h',
  'vol24h',
  'buys1h',
  'sells1h',
  'traders1h',
  'creatorSold',
  'creatorHeldPct',
  'dexPaid',
  'dexPaidAt',
];
const brief = (v) => (typeof v === 'number' && !Number.isInteger(v) ? +v.toPrecision(5) : v);
const board = new Set(),
  watching = new Set();
// A module changed something about a coin (paid, new info, hidden): show it on every open page at once.
ctx.push = async (mint) => {
  const c = deco(await engine.coin(mint));
  if (!c) return;
  for (const s of board) if (!c.hidden) s.send('tick', [{ ...c, spark: undefined }]);
  for (const w of watching) if (w.mint === mint) w.s.send('coin', c);
};
engine.on('tick', (cs) => {
  if (!board.size) return;
  const out = JSON.stringify(
    seenBy(cs).map((c) => {
      const o = { mint: c.mint, dex: c.dex, stage: c.stage };
      for (const k of MOVES) o[k] = brief(c[k]);
      return !c.dex && c.progress > 60 ? { ...c, ...o, spark: undefined } : o;
    }),
  );
  for (const s of board) s.send('tick', out);
});
let copies = 0;
A(
  '/api/live',
  async (req, res, { query }) => {
    const full = query.all === '1';
    if (full && copies >= 4) throw fail(503, 'Too many copies are listening.');
    const s = http.sse(req, res);
    if (full) {
      copies++;
      s.onEnd(() => copies--);
    }
    s.send('status', await engine.status());
    s.onEnd(
      engine.on('open', (c) => {
        const d = deco(c);
        if (!d.hidden) s.send('open', d);
      }),
    );
    if (query.only === 'open') return; // the top bar of every page only wants to know when a coin bonds
    // ?all=1 is for a second copy of this program while building
    {
      const t = setInterval(async () => s.send('status', await engine.status()), 4000);
      s.onEnd(() => clearInterval(t));
    }
    if (query.all === '1') {
      s.onEnd(engine.on('trade', (t) => s.send('trade', t)));
      s.onEnd(engine.on('tick', (cs) => s.send('tick', cs)));
    } else {
      board.add(s);
      s.onEnd(() => board.delete(s));
    }
  },
  [60, 60],
);
A(
  '/api/coin/:mint/live',
  async (req, res, { params }) => {
    const m = need(params.mint),
      s = http.sse(req, res),
      w = { mint: m, s };
    watching.add(w);
    s.onEnd(() => watching.delete(w));
    s.send('status', await engine.status(m));
    s.onEnd(engine.on('trade', (t) => t.mint === m && s.send('trade', t.trade)));
    s.onEnd(
      engine.on('tick', (cs) => {
        const c = cs.find((c) => c.mint === m);
        if (c) s.send('coin', deco(c));
      }),
    );
    s.onEnd(engine.on('open', (c) => c.mint === m && s.send('coin', deco(c))));
    const t = setInterval(async () => s.send('status', await engine.status(m)), 4000);
    s.onEnd(() => clearInterval(t));
  },
  [120, 60],
);

// Our own coin stands in the bar on every page, with its real address, so that nobody buys a copy.
const OWN = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(settings.coin || '')
  ? `<header id="top" data-coin="${settings.coin}" data-ticker="${String(settings.ticker || 'unpaid').replace(/[^\w]/g, '')}">`
  : '<header id="top">';
const withOwn = (h) =>
  h.replace('<header id="top">', () => OWN).replace('</head>', () => (mods.push?.head || '') + '</head>');
const page = (f) => (req, res) => http.file(req, res, site, f, { html: withOwn });
for (const [p, f] of [
  ['/', 'index.html'],
  ['/info', 'info.html'],
  ['/ads', 'ads.html'],
  ['/paid', 'paid.html'],
  ['/launch', 'launch.html'],
  ['/widget', 'widget.html'],
  ['/locked', 'locked.html'],
  ['/owner', 'owner.html'],
  ['/about', 'about.html'],
])
  A(p, page(f), [600, 60]);
const escH = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => '&#' + c.charCodeAt(0) + ';');
const coinPage =
  (x) =>
  async (req, res, { params }) => {
    const c = deco(await engine.coin(need(params.mint)).catch(() => null));
    await http.file(req, res, site, 'coin.html', {
      status: c ? 200 : 404,
      html: (h) =>
        withOwn(h).replace('<!--head-->', () =>
          c
            ? `<title>${escH(c.symbol)} on UNPAID</title><meta name="coin:img" content="${escH(c.img || '')}">${mods.card?.head?.(c, x) || ''}`
            : '<title>UNPAID</title>',
        ),
    });
  };
A('/c/:mint', coinPage(false), [600, 60]);
A('/x/:mint', coinPage(true), [600, 60]); // the same page, opened at its X-ray

http.setFallback(async (req, res, path) => {
  if (req.method !== 'GET' && req.method !== 'HEAD') throw fail(404, 'Not here.');
  const pic = /^\/img\/c\/(0x[0-9a-f]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})(?:-b)?\.webp$/.exec(path);
  if (path.startsWith('/img/c/')) {
    if (!pic) throw fail(404, 'Not here.');
    const probe = { mint: pic[1], links: {} };
    for (const m of Object.values(mods)) m.decorate?.(probe);
    if (probe.hidden) throw fail(404, 'Not here.');
  }
  // pictures of coins are kept by the engine; while building they come from the running copy
  if (from && path.startsWith('/img/c/') && !(pic && existsSync(join(dataDir, 'img', path.slice(7))))) {
    const r = await fetch(new URL(path, from));
    res.writeHead(r.status, { ...http.HEAD, 'content-type': r.headers.get('content-type') || 'image/webp' });
    return res.end(Buffer.from(await r.arrayBuffer()));
  }
  if (path === '/lib/lightweight-charts.js')
    return http.file(
      req,
      res,
      join(root, 'node_modules/lightweight-charts/dist'),
      'lightweight-charts.standalone.production.mjs'.replace('.mjs', '.mjs'),
    );
  if (path.startsWith('/img/c/')) return http.file(req, res, join(dataDir, 'img'), path.slice(7));
  if (/^\/(js|css|img|fonts)\//.test(path) || /^\/(robots\.txt|favicon\.ico)$/.test(path))
    return http.file(req, res, site, path.slice(1));
  throw fail(404, 'Not here.');
});

// Once a day a copy of the database (paid orders, what creators wrote, launched coins), the last three are kept.
const backup = () => {
  const dir = join(dataDir, 'copies'),
    f = join(dir, `unpaid-${new Date().toISOString().slice(0, 10)}.db`);
  if (from || existsSync(f) || statSync(join(dataDir, 'unpaid.db')).size > 300e6) return;
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const t = Date.now();
  db.exec(`VACUUM INTO '${f.replaceAll("'", "''")}'`);
  for (const o of readdirSync(dir)
    .filter((n) => /^unpaid-[\d-]+\.db$/.test(n))
    .sort()
    .slice(0, -3))
    rmSync(join(dir, o));
  log('copy of the database made in', Date.now() - t, 'ms');
};
const daily = () => {
  try {
    backup();
  } catch (e) {
    log('no copy of the database:', e.message);
  }
};
setTimeout(daily, 5 * 60e3).unref();
setInterval(daily, 3600e3).unref();
// Running but without live data for six minutes: start again (systemd does it), at most once in fifteen minutes.
let dark = 0;
if (!from && process.env.NODE_ENV === 'production')
  setInterval(async () => {
    const s = await engine.status().catch(() => null);
    dark = s?.live ? 0 : dark + 1;
    if (dark >= 12 && process.uptime() > 900) {
      log('no live data for six minutes, starting again');
      await stop();
    }
  }, 30e3).unref();
http.server.listen(port, from || !process.env.LAN ? '127.0.0.1' : '0.0.0.0', () =>
  log(`UNPAID on http://localhost:${port}`),
);
const stop = async () => {
  log('stopping');
  for (const m of [...Object.values(mods), engine])
    try {
      await m.stop?.();
    } catch (e) {
      log(e.message);
    }
  db.close();
  process.exit(0);
};
process.on('SIGINT', stop);
process.on('SIGTERM', stop);
process.on('unhandledRejection', (e) => log('unhandled', e?.stack || e));
