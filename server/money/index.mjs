// The money part: two ad places by the hour, a dex that opens before the bond, a payment check of our own, and buy back and burn. Nothing else on this site is for sale.
import { ask, freshAddress, isWallet, ownChain, paymentTx, relay, source, wallet } from './chain.mjs';
import { adBook, AHEAD, HOUR, OPENS, PLACES } from './ads.mjs';
import { agree, SYS } from './pay.mjs';
import { burner, KEEP } from './burn.mjs';
import { shower } from './show.mjs';
import { isCoin, plain } from '../address.mjs';

const SETTLED = 30_000; // by then a payment is final on Solana
export async function create(ctx) {
  const { settings, dataDir, db, log, engine, http, mods } = ctx,
    fail = http.fail,
    S = settings.ads || {},
    D = settings.dexPaid || {},
    usd = D.usd > 0 ? D.usd : 10,
    urls = settings.rpc || [],
    clock = ctx.now || Date.now;
  db.exec(`CREATE TABLE IF NOT EXISTS money_burns(sig TEXT PRIMARY KEY, t INTEGER NOT NULL, mint TEXT NOT NULL, lamports INTEGER NOT NULL, coins TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS money_book(k TEXT PRIMARY KEY, v TEXT NOT NULL);`);
  const getK = (k) => {
      const r = db.prepare('SELECT v FROM money_book WHERE k=?').get(k);
      return r && JSON.parse(r.v);
    },
    putK = (k, v) =>
      db
        .prepare('INSERT INTO money_book(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v')
        .run(k, JSON.stringify(v));
  const two = urls.length >= 2 && new URL(urls[0]).host !== new URL(urls[1]).host; // one source alone is never believed
  const adsOn = S.on === true && two,
    dexOn = D.on === true && two,
    direct = settings.payTo || null,
    buyOn = dexOn && D.buy === true && !direct,
    on = adsOn || dexOn,
    burning = settings.burn?.on === true && !!settings.coin && !direct;
  // settings.payTo: everything that is paid goes straight to this wallet. The site has no key for it, so it buys, burns and sends back nothing.
  if (direct && !isWallet(direct)) throw new Error('settings.payTo is not a normal wallet address');
  if ((S.on || D.on) && !two) log('ads and dex paid: stay closed, two different sources are needed');
  const key = direct ? null : wallet(dataDir, { make: on || burning }),
    me = direct || (key?.publicKey.toBase58() ?? null);
  if (me) log('money wallet', me);
  const book = adBook({
    db,
    deal: { ...(S.priceSol && { priceSol: S.priceSol }), ...(S.lengths && { lengths: S.lengths }) },
    makeRef: freshAddress,
    fail,
    clock,
    half: buyOn,
  });
  const sources = urls.slice(0, 2).map(source);

  // Play money only on this computer: a direct call to localhost, not through the web server in front.
  const playing = (P, open) => process.env.NODE_ENV !== 'production' && P.practice === true && !open,
    playAds = playing(S, adsOn),
    playDex = playing(D, dexOn);
  const here = (req) =>
    /^(::1|127\.0\.0\.1|::ffff:127\.0\.0\.1)$/.test(req.socket.remoteAddress || '') &&
    !req.headers['x-forwarded-for'] &&
    !req.headers['x-forwarded-host'] &&
    /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(req.headers.host || '');
  const local = (req) => playAds && here(req),
    localDex = (req) => playDex && here(req),
    isOpen = (o) => (o.place === OPENS ? dexOn : adsOn);
  const deco = (c) => {
    if (c) for (const m of Object.values(mods)) m.decorate?.(c);
    if (c) decorate(c);
    return c;
  };
  const shown = async (mint) => {
    const c = deco(await engine.coin(mint));
    return c && !c.hidden ? c : null;
  };
  const face = (c) => ({ mint: c.mint, symbol: c.symbol, name: c.name, img: c.img, dex: !!c.dex });

  // ---- dexes that opened before the bond ----
  const paid = new Map(book.opened(false).map((r) => [r.mint, r.t])),
    played = new Map(playDex ? book.opened(true).map((r) => [r.mint, r.t]) : []);
  /** Puts it on every coin that leaves the server. Play money counts only where practice is possible, and says so. */
  const decorate = (c) => {
    const p = paid.has(c.mint) ? null : played.get(c.mint);
    c.dexPaidAt = paid.get(c.mint) ?? p ?? null;
    c.dexPaid = c.dexPaidAt !== null;
    if (p != null) c.dexPaidPractice = true;
    else delete c.dexPaidPractice;
  };
  const opened = (o, t) => {
    (o.practice ? played : paid).set(o.mint, t);
    lists.clear();
    Promise.resolve(ctx.push?.(o.mint)).catch(() => {});
  }; // every open page sees it at once
  /** $10 in SOL right now, rounded up to 0.0001. Null when the price is late or cannot be right. */
  const inSol = (s) => (s?.live && s.solUsd > 1 && s.solUsd < 100_000 ? Math.ceil((usd / s.solUsd) * 1e4) / 1e4 : null);
  const inTime = async (f) => {
    try {
      return await f();
    } catch {
      throw fail(503, 'Coin data is late. Try again in a moment.');
    }
  };
  /** Why this coin's dex cannot be paid for, in plain words. */
  const noNeed = (c) =>
    !c
      ? [404, 'We do not know this coin.']
      : c.hidden
        ? [400, 'This coin cannot be opened here.']
        : c.dex
          ? [409, 'It has bonded. Its dex is open, free.']
          : c.dexPaid
            ? [409, 'Its dex is open already. Somebody paid for it.']
            : c.progress >= 100
              ? [409, 'Its curve is full. The dex opens by itself in a moment, free.']
              : null;
  const lists = new Map(),
    last = new Map();
  async function paidList(practice) {
    const had = lists.get(practice);
    if (had && had.until > clock()) return had.v;
    const v = (async () => {
      const l = [...(practice ? played : []), ...paid].sort((a, b) => b[1] - a[1]).slice(0, 80);
      return (
        await Promise.all(
          l.map(([m]) =>
            shown(m).then(
              (c) => {
                last.set(m, c);
                return c;
              },
              () => last.get(m),
            ),
          ),
        )
      )
        .filter(Boolean)
        .map(({ desc, banner, creatorStats, ...c }) => c);
    })();
    lists.set(practice, { v, until: clock() + 5000 });
    v.catch(() => lists.delete(practice));
    return v;
  }

  // ---- payments ----
  const busy = new Set(),
    nextLook = new Map(),
    lookedAt = new Map();
  let had = null,
    grewAt = 0,
    cleared = 0,
    cleanAt = 0,
    backAt = -1e15;
  /** True when both sources answered and agree on everything that names this order. */
  async function look(o) {
    if (busy.has(o.id)) return false;
    busy.add(o.id);
    const from = clock();
    try {
      const lists = await Promise.allSettled(sources.map((s) => s.sigs(o.ref))),
        sigs = new Set(lists.flatMap((r) => (r.status === 'fulfilled' ? r.value : [])));
      let clean = lists.every((r) => r.status === 'fulfilled');
      for (const sig of sigs) {
        if (book.seen(sig)) continue;
        const v = agree(
          (await Promise.allSettled(sources.map((s) => s.tx(sig)))).map((r) =>
            r.status === 'fulfilled' ? r.value : undefined,
          ),
          o,
          me,
        );
        if (v.wait) {
          clean = false;
          continue;
        }
        let coin = null;
        if (o.place === OPENS) {
          // has it bonded? only fresh data can say that
          coin = (await engine.status(o.mint)).live ? deco(await engine.coin(o.mint)) : null;
          if (!coin) {
            clean = false;
            continue;
          }
        }
        const was = book.payment(o.id, sig, v, coin);
        log(o.place === OPENS ? 'dex payment' : 'ad payment', o.id.slice(0, 6), was);
        if (was === 'paid' && o.place === OPENS) opened(o, v.time * 1000);
      }
      if (clean) lookedAt.set(o.id, from);
      return clean;
    } finally {
      busy.delete(o.id);
    }
  }
  // A new order is looked at often, an old one now and then: money that comes too late is found as well.
  async function watch() {
    const now = clock(),
      all = () => book.watch(3 * 24 * HOUR),
      need = grewAt + SETTLED,
      due = grewAt && now >= need;
    book.sweep();
    if (due && cleared !== need) {
      cleared = need;
      nextLook.clear();
    } // new money came in: look whose it is
    const list = all().sort((a, b) => !!b.sent - !!a.sent || (b.state === 'waiting') - (a.state === 'waiting')),
      often = Math.max(15_000, 800 * list.filter((o) => o.state === 'waiting').length); // the free sources do not like many questions
    for (const o of list) {
      const fresh = o.state === 'waiting' || now < o.until + 10 * 60_000;
      if (now < (nextLook.get(o.id) || 0)) continue;
      nextLook.set(o.id, now + (o.state === 'waiting' && o.sent ? 4000 : fresh ? often : 20 * 60_000));
      if (!(await look(o).catch((e) => log('payment check', e.message))))
        nextLook.set(o.id, Math.min(nextLook.get(o.id), now + often));
    }
    if (due && all().every((o) => o.made > now || (lookedAt.get(o.id) || 0) >= need)) cleanAt = need;
    if (nextLook.size > 2000) {
      nextLook.clear();
      lookedAt.clear();
    }
  }

  // ---- buy back and burn ----
  /** How much of the wallet the burner must leave alone. New money stays until we know whose it is, and everything rests for a minute after something went back. */
  const kept = (have) => {
    if (had === null || have > had + 1_000_000n) {
      grewAt = clock();
      had = have;
    } else if (have < had) had = have;
    if (clock() < backAt + 60_000 || (on && cleanAt < grewAt + SETTLED)) return have;
    return book.kept() + book.unpaid();
  };
  let burn = null,
    balance = null;
  const chain = key && two ? ownChain({ urls, key }) : null; // one for all, so that no two requests are ever the same
  if (chain && burning) {
    const mint = settings.coin;
    burn = burner({
      chain,
      me,
      mint,
      clock,
      kept,
      book: getK('burn') || {},
      save: (b) => putK('burn', b),
      prices: async () => {
        const s = await engine.status();
        if (!s.live || !(s.solUsd > 0)) return null;
        const now = clock();
        return (await engine.candles(mint, '1m', undefined, 40)).map((c) => ({
          t: Math.min(now, (c[0] + 60) * 1000),
          price: c[4] / s.solUsd,
        }));
      },
      tell: (e) => {
        had = e.kind === 'burn' && had !== null ? had - e.lamports : null;
        if (e.kind === 'burn')
          db.prepare('INSERT OR IGNORE INTO money_burns(sig,t,mint,lamports,coins) VALUES(?,?,?,?,?)').run(
            e.sig,
            e.t,
            mint,
            Number(e.lamports),
            String(e.coins),
          );
        log('burner', e.kind, e.what || '', e.err ? String(e.err).slice(0, 160) : '');
      },
    });
  }
  /** Did something we sent arrive? Solana knows, and both sources have to say the same: true, false (it did not and never can), or null (not sure).
   *  `older` = a transaction from before it that a source with a good memory must still know. */
  async function arrived(sig, last, older) {
    const l = await Promise.all(
      sources.map(async (o) => {
        const height = await ask(o.url, 'getBlockHeight', [{ commitment: 'finalized' }]);
        return { past: last > 0 && height > last + 150, tx: await o.tx(sig), older: await o.tx(older) };
      }),
    ).catch(() => null);
    if (!l) return null;
    if (l.every((x) => x.tx?.meta && x.tx.meta.err === null)) return true;
    if (l.every((x) => x.tx?.meta?.err)) return false; // refused on Solana, no SOL moved
    return l.every((x) => x.tx === null && x.past && x.older) ? false : null; // too old to arrive any more
  }
  async function checkBacks() {
    for (const s of book.loose()) {
      const ok = s.back ? await arrived(s.back, s.last, s.sig) : false; // without a signature it was never sent
      if (ok === null || book.seen(s.sig)?.done !== 'please check') continue;
      if (ok) {
        backAt = clock();
        book.settle(s.sig, false, 'sent back', s.back);
      } else book.settle(s.sig, true, null);
      log('sending back', s.sig.slice(0, 6), ok ? 'it arrived' : 'it never went out');
    }
  }
  // The one purchase of a coin whose dex was paid for. While it runs, and a minute after, the burner leaves the wallet alone.
  const show = chain
    ? shower({
        chain,
        me,
        urls,
        engine,
        clock,
        log,
        own: settings.coin,
        text: `dex paid on ${settings.domain || 'unpaiddex.fun'}`,
        book: book.buys,
        arrived,
        coin: async (m) => deco(await engine.coin(m)),
        done: (mint, moved) => {
          if (moved) {
            backAt = clock();
            had = null;
          }
          Promise.resolve(ctx.push?.(mint)).catch(() => {});
        },
      })
    : null;
  const jobs = [];
  const every = (ms, f) => {
    let stop = false,
      t;
    const go = async () => {
      try {
        await f();
      } catch (e) {
        log('money job', e.message);
      }
      if (!stop) t = setTimeout(go, ms).unref();
    };
    t = setTimeout(go, 1500).unref();
    jobs.push(() => {
      stop = true;
      clearTimeout(t);
    });
  };
  every(4000, on ? watch : async () => book.sweep());
  if (show)
    every(3000, async () => {
      if (buyOn) await show.round();
      else
        for (const b of book.buys.waiting(0).concat(book.buys.waiting(clock())))
          if (clock() >= b.until) book.buys.set(b.id, 'skipped', 'switched off');
    });
  if (show) every(20_000, show.check);
  let lookAt = 0;
  if (burn)
    every(10_000, async () => {
      if (Date.now() < lookAt) return;
      if ((await burn.round()) === 'no money') lookAt = Date.now() + 60_000;
    }); // the free sources do not like many questions
  if (chain) every(20_000, checkBacks);
  if (me)
    every(60_000, async () => {
      balance = BigInt((await ask(urls[0], 'getBalance', [me, { commitment: 'confirmed' }])).value);
    });

  // ---- what the pages ask ----
  const ID = /^[\w-]{20}$/,
    trouble = (o) =>
      book
        .odd()
        .filter((s) => s.id === o.id)
        .map((s) => ({ why: s.why, sol: s.lamports / 1e9, sig: s.sig }));
  const pay = (o) =>
    o.practice || o.state !== 'waiting'
      ? {}
      : {
          to: me,
          ref: o.ref,
          payUrl: `solana:${me}?amount=${o.lamports / 1e9}&reference=${o.ref}&label=UNPAID&message=${encodeURIComponent(o.place === OPENS ? 'Opens a dex' : `Paid ad, ${o.hours} h`)}`,
        };
  /** waiting, checking, paid, expired; taken = somebody else paid first; bonded = it opened by itself. */
  const viewDex = async (o) => {
    const problem = trouble(o);
    let state = o.state;
    if (state === 'waiting' && o.sent && !problem.length) state = 'checking';
    else if (state === 'waiting' || state === 'closed' || state === 'expired') {
      const c = deco(await engine.coin(o.mint).catch(() => null));
      if (c?.dex) state = 'bonded';
      else if (c?.dexPaid) state = 'taken';
      else if (c?.hidden) state = 'closed';
    }
    return {
      id: o.id,
      product: 'dex',
      state,
      problem,
      practice: !!o.practice,
      mint: o.mint,
      symbol: o.symbol,
      sol: o.lamports / 1e9,
      usd,
      until: o.until,
      sig: o.sig,
      ...(state === 'waiting' ? pay(o) : {}),
    };
  };
  const view = async (o) =>
    o.place === OPENS
      ? viewDex(o)
      : {
          id: o.id,
          product: 'ad',
          state:
            o.state === 'paid'
              ? clock() >= (o.hour + o.hours) * HOUR
                ? 'over'
                : clock() >= o.hour * HOUR
                  ? 'running'
                  : 'paid'
              : o.state === 'waiting' && o.sent
                ? 'checking'
                : o.state,
          problem: trouble(o),
          practice: !!o.practice,
          place: o.place,
          start: o.hour * HOUR,
          hours: o.hours,
          text: o.text,
          mint: o.mint,
          symbol: o.symbol,
          sol: o.lamports / 1e9,
          until: o.until,
          sig: o.sig,
          ...pay(o),
        };
  const find = (id, req) => {
    const o = ID.test(id) && book.get(id);
    if (!o || (o.practice && !(o.place === OPENS ? localDex : local)(req)))
      throw fail(404, 'This order does not exist.');
    return o;
  };
  /** Just before somebody pays: is there still something to pay for? */
  const still = async (o) => {
    if (o.place !== OPENS) return;
    const no = noNeed(await inTime(async () => deco(await engine.coin(o.mint))));
    if (no) throw fail(...no);
  };
  const now = new Map(),
    solAt = { t: -1e15, v: null };
  const orderRoutes = (base) => [
    { method: 'GET', path: base + '/order/:id', handler: (req, res, { params }) => view(find(params.id, req)) },
    {
      method: 'POST',
      path: base + '/order/:id/play',
      limit: [30, 60],
      handler: async (req, res, { params }) => {
        const o = find(params.id, req);
        await still(o);
        if (!book.play(o.id)) throw fail(400, 'This only works in practice.');
        now.clear();
        if (o.place === OPENS) opened(o, clock());
        return view(book.get(o.id));
      },
    },
    {
      method: 'POST',
      path: base + '/order/:id/tx',
      limit: [20, 60],
      handler: async (req, res, { params, body }) => {
        const o = find(params.id, req);
        if (!isOpen(o) || o.practice || o.state !== 'waiting' || clock() > o.until - 30_000)
          throw fail(400, 'This order has run out. Please start again.');
        if (!/^[1-9A-HJ-NP-Za-km-z]{32,44}$/.test(String(body.payer))) throw fail(400, 'Connect your wallet first.');
        await still(o);
        try {
          return { tx: await paymentTx(urls[0], { payer: body.payer, to: me, lamports: o.lamports, ref: o.ref }) };
        } catch {
          throw fail(503, 'Solana did not answer. Try again.');
        }
      },
    },
    {
      method: 'POST',
      path: base + '/order/:id/send',
      limit: [20, 60],
      handler: async (req, res, { params, body }) => {
        const o = find(params.id, req);
        if (!isOpen(o) || o.practice || o.state !== 'waiting')
          throw fail(400, 'This order is not waiting for a payment.');
        await still(o);
        let sig;
        try {
          sig = await relay(urls, String(body.tx || ''), { to: me, ref: o.ref });
        } catch (e) {
          throw fail(
            400,
            /insufficient|0x1\b|debit an account/i.test(e.message + JSON.stringify(e.data?.logs || ''))
              ? 'There is not enough SOL in this wallet. Nothing was sent.'
              : 'Solana did not take the payment. Nothing was sent. Try again.',
          );
        }
        book.sent(o.id, sig);
        nextLook.delete(o.id);
        return view(book.get(o.id));
      },
    },
  ];
  const routes = [
    {
      method: 'GET',
      path: '/api/paid',
      limit: [120, 60],
      handler: async (req) => {
        const practice = localDex(req);
        if (clock() > solAt.t + 5000) {
          solAt.t = clock();
          solAt.v = inSol(await engine.status().catch(() => null));
        }
        return {
          on: dexOn,
          practice,
          usd,
          buys: buyOn || (D.buy === true && practice && !direct),
          direct: !!direct,
          sol: solAt.v,
          coins: await paidList(practice),
        };
      },
    },
    {
      method: 'GET',
      path: '/api/paid/:mint',
      limit: [240, 60],
      handler: (req, res, { params }) => {
        // for the mark on the coin's own chart
        const mint = plain(params.mint),
          at = paid.get(mint),
          b = at != null && book.buys.of(mint),
          p = at == null && localDex(req) ? played.get(mint) : null;
        return {
          paidAt: at ?? p ?? null,
          practice: p != null,
          sig: b ? b.paysig : null,
          buySig: b?.state === 'bought' ? b.sig : null,
          buyAt: b?.state === 'bought' ? b.at : null,
          state: b ? (b.state === 'sending' ? 'waiting' : b.state) : at != null || p != null ? 'none' : 'unpaid',
          why: b?.state === 'skipped' ? b.why : null,
        };
      },
    },
    {
      method: 'POST',
      path: '/api/paid/order',
      limit: [12, 600],
      handler: async (req, res, { body, ip }) => {
        const practice = localDex(req);
        if (!dexOn && !practice) throw fail(403, 'This opens soon. Nothing can be paid yet.');
        const mint = plain(String(body.mint || ''));
        if (!isCoin(mint)) throw fail(400, 'That is not a coin address.');
        const coin = await inTime(async () => deco(await engine.coin(mint))),
          no = noNeed(coin);
        if (no) throw fail(...no);
        const sol = inSol(await inTime(() => engine.status()));
        if (!sol) throw fail(503, 'The SOL price is late right now. Try again in a moment.');
        return view(book.opens({ practice, coin, lamports: Math.round(sol * 1e9), ip }));
      },
    },
    ...orderRoutes('/api/paid'),
    ...orderRoutes('/api/ads'),
    {
      method: 'GET',
      path: '/api/ads',
      handler: async (req) => {
        const practice = local(req);
        return {
          open: adsOn,
          practice,
          priceSol: book.priceSol,
          lengths: book.lengths,
          hours: adsOn || practice ? book.hours(practice) : null,
          ahead: AHEAD,
        };
      },
    },
    {
      method: 'GET',
      path: '/api/ads/now',
      limit: [600, 60],
      handler: async (req, res, { query }) => {
        const place = PLACES.includes(query.place) ? query.place : 'board',
          practice = local(req),
          k = place + practice,
          c = now.get(k);
        if (c && c.until > clock()) return c.v;
        const o = adsOn || practice ? book.running(place, practice) : null,
          coin = o && (await shown(o.mint).catch(() => null));
        const v = { ad: coin ? { ...face(coin), text: o.text, until: (o.hour + o.hours) * HOUR, practice } : null };
        now.set(k, { v, until: clock() + 4000 });
        return v;
      },
    },
    {
      method: 'POST',
      path: '/api/ads/order',
      limit: [12, 600],
      handler: async (req, res, { body, ip }) => {
        const practice = local(req);
        if (!adsOn && !practice) throw fail(403, 'Ads are not open yet.');
        const mint = plain(String(body.mint || ''));
        if (!isCoin(mint)) throw fail(400, 'Choose a coin first.');
        const coin = await shown(mint).catch(() => {
          throw fail(503, 'Coin data is late. Try again in a moment.');
        });
        if (!coin) throw fail(400, 'This coin cannot be advertised.');
        return view(
          book.order({
            practice,
            place: body.place,
            start: body.start,
            length: body.length,
            coin,
            text: body.text,
            ip,
          }),
        );
      },
    },
    {
      method: 'GET',
      path: '/api/money',
      handler: async () => {
        const s = book.sold(),
          x = book.sold(true),
          y = book.buys.sum(),
          rows = db.prepare('SELECT * FROM money_burns ORDER BY t DESC LIMIT 20').all(),
          sum = db.prepare('SELECT count(*) n, coalesce(sum(lamports),0) l FROM money_burns').get();
        const coins = db
            .prepare('SELECT coins FROM money_burns')
            .all()
            .reduce((a, r) => a + BigInt(r.coins), 0n),
          kept = Number(book.kept()),
          free = balance === null ? null : Math.max(0, Number(balance - KEEP) - kept);
        return {
          adsOpen: adsOn,
          dexPaidOn: dexOn,
          half: buyOn,
          direct: !!direct,
          burnOn: burning,
          coin: settings.coin || null,
          wallet: me,
          reserveSol: Number(KEEP) / 1e9,
          ads: {
            sold: s.n,
            hours: s.h,
            sol: s.l / 1e9,
            list: book
              .list()
              .map((o) => ({
                t: o.paid,
                sol: o.lamports / 1e9,
                hours: o.hours,
                place: o.place,
                symbol: o.symbol,
                mint: o.mint,
                sig: o.sig,
              })),
          },
          dexPaid: {
            opened: x.n,
            sol: x.l / 1e9,
            list: book
              .list(true)
              .map((o) => ({ t: o.paid, sol: o.lamports / 1e9, symbol: o.symbol, mint: o.mint, sig: o.sig })),
          },
          coinBuys: {
            times: y.n,
            sol: y.l / 1e9,
            list: book.buys
              .list()
              .map((b) => ({ t: b.at, sol: b.spent / 1e9, coins: Number(b.coins) / 1e6, mint: b.mint, sig: b.sig })),
          },
          burned: {
            times: sum.n,
            sol: sum.l / 1e9,
            coins: Number(coins) / 1e6,
            list: rows.map((r) => ({ t: r.t, sol: r.lamports / 1e9, coins: Number(r.coins) / 1e6, sig: r.sig })),
          },
          waiting: { sol: free === null ? null : free / 1e9, untilAdsRan: kept / 1e9 },
          state: burn?.view.why || (burning ? 'starting' : 'off'),
        };
      },
    },
  ];

  // ---- for the owner page (who may use this is decided there) ----
  const owner = {
    list: () => ({
      open: adsOn,
      dexOpen: dexOn,
      wallet: me,
      odd: book
        .odd()
        .map((s) => ({
          sig: s.sig,
          product: s.place === OPENS ? 'dex' : 'ad',
          why: s.why,
          state: s.open ? 'open' : s.done,
          back: s.back,
          sol: s.lamports / 1e9,
          payer: s.payer,
          t: s.t,
          place: s.place,
          start: s.hour * HOUR,
          hours: s.hours,
          symbol: s.symbol,
          mint: s.mint,
          text: s.text,
        })),
      ads: book
        .coming()
        .map((o) => ({
          id: o.id,
          place: o.place,
          start: o.hour * HOUR,
          hours: o.hours,
          symbol: o.symbol,
          mint: o.mint,
          text: o.text,
          sol: o.lamports / 1e9,
          pulled: !!o.pulled,
        })),
      dexes: book
        .list(true, 50)
        .map((o) => ({ mint: o.mint, symbol: o.symbol, sol: o.lamports / 1e9, t: o.paid, sig: o.sig })),
    }),
    /** Takes an ad off the page at once. */
    pull(id) {
      const ok = book.pull(String(id));
      now.clear();
      return ok;
    },
    backSends: !direct, // 'back' really sends SOL from the server's wallet, and only a click does that; with payTo it only marks what the owner sent back
    /** 'back': the SOL goes back to whoever sent it, less the network fee. 'keep': it goes to the burn with the rest. */
    async settle(sig, what) {
      const s = book.seen(String(sig)),
        loose = s?.done === 'please check';
      if (!s || (!s.open && !loose && s.done !== 'sending')) throw fail(404, 'This payment is settled already.');
      if (what !== 'back' && what !== 'keep') throw fail(400, 'Choose: back or keep.');
      if (s.done === 'sending') throw fail(409, 'This one is on its way back right now.');
      if (what === 'keep') {
        book.settle(s.sig, false, 'kept', s.back);
        return { done: 'kept' };
      }
      if (direct) {
        book.settle(s.sig, false, 'sent back', null);
        return { done: 'sent back' };
      }
      if (loose)
        throw fail(
          409,
          'Please check: it may have gone back already. The site asks Solana by itself, and only if it never went out can you send it again.',
        );
      if (!chain || !on) throw fail(400, 'Real payments are off, so nothing can be sent back now.');
      if (s.lamports < 1_000_000) throw fail(400, 'This is too little to send back.');
      if (!s.payer)
        throw fail(
          400,
          'Nobody can say who sent this, because it did not come straight from one wallet. It cannot be sent back from here.',
        );
      const program = () =>
        fail(
          400,
          'This came from a program and not from a normal wallet. SOL sent there could be lost, so it cannot be sent back from here.',
        );
      if (!isWallet(s.payer)) throw program();
      if (!book.claim(s.sig)) throw fail(409, 'This one is on its way back right now.'); // first closed, then sent
      const open = (e) => {
          book.settle(s.sig, true, null);
          throw e;
        },
        poor = () => fail(400, 'There is not enough SOL in the wallet. Nothing was sent.'),
        give = s.lamports - 10_000;
      let out,
        signed = false;
      const rows = await chain.many([me, s.payer]).catch(() => null);
      if (!rows) open(fail(503, 'Solana did not answer. Nothing was sent. Try again.'));
      if (rows[1] && (rows[1].owner !== SYS || rows[1].data.length)) open(program());
      if ((rows[0]?.lamports ?? 0n) < BigInt(give) + 1_000_000n) open(poor()); // a wallet has to keep a little to exist
      try {
        out = await chain.transfer(s.payer, give, (a, last) => {
          book.signed(s.sig, a, last);
          signed = true;
        });
      } catch {
        out = { err: 'failed', refused: !signed };
      }
      if (out.refused)
        open(
          /insufficient|"Custom":1\b/i.test(out.err + (out.logs || []).join())
            ? poor()
            : fail(502, 'It did not go out. Nothing was sent. Try again.'),
        );
      backAt = clock();
      had = null;
      const done = out.err ? 'please check' : 'sent back',
        back = book.seen(s.sig).back;
      book.settle(s.sig, false, done, back);
      return { done, sig: back };
    },
  };
  return { routes, owner, decorate, check: watch, checkBacks, burn, show, stop: () => jobs.forEach((f) => f()) };
}
