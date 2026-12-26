import { isCoin, plain } from '../address.mjs';
// The live chart other websites can put on their page: /e/<coin> is the small page for the frame, /api/e/<coin> its numbers in one short answer.
// Only this one page may be shown inside other websites. It has no wallet, no buttons and nothing to type: a click opens the coin's page here.
const FRESH = 5e3,
  KEEP = 300;
const escH = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`),
  n5 = (v) => (v == null || !isFinite(v) ? null : +(+v).toPrecision(5));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/** The longest candles that still make a full picture, like on the coin's own page. */
export const pick = (five, one, sec) =>
  five.length >= 40 ? ['5m', five] : one.length >= 12 || one.length >= sec.length ? ['1m', one] : ['1s', sec];

export function create(ctx) {
  const { engine, http, mods, siteDir } = ctx,
    fail = http.fail,
    kept = new Map(),
    busy = new Map();
  const coin = async (mint) => {
    if (!isCoin(mint)) throw fail(400, 'That is not a coin address.');
    const c0 = await engine.coin(mint);
    if (!c0) throw fail(404, 'We do not know this coin.');
    const c = { ...c0, links: { ...c0.links } };
    for (const m of Object.values(mods)) m.decorate?.(c);
    if (c.hidden) throw fail(404, 'This page was taken down.');
    return c;
  };
  const make = async (mint) => {
    const c = await coin(mint),
      get = (tf) =>
        Promise.resolve(engine.candles(mint, tf, undefined, 160)).then(
          (l) => l || [],
          () => [],
        ),
      [a, b, d] = await Promise.all(['5m', '1m', '1s'].map(get)),
      [tf, l] = pick(a, b, d),
      st = await engine.status(mint);
    // what we know about burning and locking already; if nothing yet, it is asked for and comes with the next answer
    const f = mods.locks
        ? await Promise.race([mods.locks.get(mint).catch(() => null), wait(250).then(() => null)])
        : null,
      some = (x) => (x?.pct >= 0.01 ? x.pct : null),
      k = c.supply || 1e9;
    const ch = [
      [c.ch24h, '24 h'],
      [c.ch6h, '6 h'],
      [c.ch1h, '1 h'],
      [c.ch5m, '5 min'],
    ].find((x) => x[0] != null) || [null, ''];
    return JSON.stringify({
      mint,
      chain: c.chain || 'sol',
      symbol: c.symbol,
      name: c.name,
      img: c.img,
      mcap: n5(c.mcap),
      ch: [n5(ch[0]), ch[1]],
      dex: !!c.dex,
      progress: n5(c.progress),
      toBondUsd: n5(c.toBondUsd),
      dexPaid: !!c.dexPaid,
      burned: some(f?.burned),
      locked: some(f?.locked),
      tf,
      candles: l.map((x) => [x[0], n5(x[1] * k), n5(x[2] * k), n5(x[3] * k), n5(x[4] * k)]),
      live: !!st.live,
      now: st.now,
    });
  };
  // One answer for all visitors of all websites, a new one at most every five seconds.
  const answer = (mint) => {
    const k = kept.get(mint);
    if (k && k.until > Date.now()) return k.text;
    if (busy.has(mint)) return busy.get(mint);
    const p = make(mint)
      .then((text) => {
        kept.delete(mint);
        kept.set(mint, { text, until: Date.now() + FRESH });
        while (kept.size > KEEP) kept.delete(kept.keys().next().value);
        return text;
      })
      .finally(() => busy.delete(mint));
    busy.set(mint, p);
    return p;
  };
  const FRAME = {
    'x-frame-options': undefined,
    'content-security-policy': http.HEAD['content-security-policy'].replace(
      "frame-ancestors 'none'",
      'frame-ancestors *',
    ),
  };
  return {
    routes: [
      {
        method: 'GET',
        path: '/api/e/:mint',
        limit: [120, 60],
        handler: async (req, res, { params }) => {
          const text = await answer(plain(params.mint));
          res.writeHead(200, {
            ...http.HEAD,
            'content-type': 'application/json',
            'cache-control': 'public, max-age=4',
          });
          res.end(req.method === 'HEAD' ? undefined : text);
        },
      },
      {
        method: 'GET',
        path: '/e/:mint',
        limit: [240, 60],
        handler: async (req, res, { params, query }) => {
          const c = await coin(params.mint).catch(() => null),
            light = query.theme === 'light';
          await http.file(req, res, siteDir, 'embed.html', {
            status: c ? 200 : 404,
            head: FRAME,
            html: (h) =>
              h
                .replace('data-theme="dark"', `data-theme="${light ? 'light' : 'dark'}"`)
                .replace('<!--head-->', () => `<title>${c ? escH(c.symbol) + ' live chart' : 'Unpaid'}</title>`),
          });
        },
      },
    ],
  };
}
