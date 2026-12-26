// Make a coin here. It is made on pump.fun by the visitor's own wallet, and its website link is always its page on our site.
// The coin's own key is made in the visitor's browser and never comes here. We build, try out and pass on, nothing more.
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import bs58 from 'bs58';
import nacl from 'tweetnacl';
import sharp from 'sharp';
import { createRpc } from '../trade/rpc.mjs';
import { createMarkets } from '../trade/market.mjs';
import * as X from '../trade/pump.mjs';
import { createPics, KINDS, MAX_BYTES } from '../info/pics.mjs';
import { cleanLine, cleanLink, cleanText } from '../info/text.mjs';
import { decode, MAX_TIP } from '../../site/js/trade-check.js';
import { market as toMath, quoteBuy } from '../../site/js/trade-math.js';
import { GUARD } from '../../site/js/launch-check.js';
import { createStore } from './store.mjs';
import { bytesOf, launchTx, newCurve, plain, POOR } from './make.mjs';

KINDS.coin ??= { w: 512, h: 512 };
const ADDRESS = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/,
  DAY = 864e5,
  LEAST_BUY = 1_000_000n,
  MOST_BUY = 60_000_000_000n,
  size = (s) => Buffer.byteLength(s);

/** pump.fun once refused every launch whose name, ticker and link had exactly 37 letters together. */
export const unlucky = (name, symbol, uri) => [...(name + symbol + uri)].length === 37;

/** What people typed -> what goes into the coin. Throws plain sentences. `changed` says that something had to be taken out. */
export function cleanCoin(b, fail) {
  const say = (f) => {
      try {
        return f();
      } catch (e) {
        throw e.plain ? e : fail(400, e.message);
      }
    },
    T = (v) => (typeof v === 'string' ? v : '');
  const name = cleanLine(T(b.name), 32),
    symbol = cleanLine(T(b.symbol), 20).replace(/^\$+/, '').replace(/\s+/g, ''),
    desc = cleanText(T(b.desc), 400);
  if (!name || !/[\p{L}\p{N}\p{S}\p{P}]/u.test(name)) throw fail(400, 'Your coin needs a name.');
  if (!symbol) throw fail(400, 'Your coin needs a ticker.');
  if (size(name) > 32) throw fail(400, 'The name is too long. pump.fun takes 32 letters, and emojis count for four.');
  if (size(symbol) > 13)
    throw fail(400, 'The ticker is too long. pump.fun takes 13 letters, and emojis count for four.');
  const x = say(() => cleanLink('x', b.x)),
    tg = say(() => cleanLink('tg', b.tg));
  return { name, symbol, desc, x, tg, changed: name !== T(b.name) || symbol !== T(b.symbol) || desc !== T(b.desc) };
}
/** The text file every coin has. The website is not a question: it is the coin's page here. */
export const metadata = (c, { site, mint, image }) => ({
  name: c.name,
  symbol: c.symbol,
  description: c.desc,
  image,
  showName: true,
  createdOn: site,
  ...(c.x && { twitter: c.x }),
  ...(c.tg && { telegram: c.tg }),
  website: `${site}/c/${mint}`,
});

export async function create(ctx) {
  const { settings, http, log, db, dataDir, mods = {} } = ctx,
    fail = http.fail,
    site = 'https://' + settings.domain,
    isOn = () => settings.launch?.on === true;
  const rpc = mods.trade?.rpc || ctx.rpc || createRpc(settings.rpc, { log }),
    markets = mods.trade?.markets || createMarkets(rpc);
  db.exec(`CREATE TABLE IF NOT EXISTS lp_coins(mint TEXT PRIMARY KEY, at INTEGER, creator TEXT, name TEXT, symbol TEXT, descr TEXT, x TEXT, tg TEXT, uri TEXT, pic TEXT, sig TEXT, state TEXT) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS lp_set(k TEXT PRIMARY KEY, v TEXT) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS lp_meta(id TEXT PRIMARY KEY, at INTEGER, mint TEXT, json TEXT) WITHOUT ROWID;`);
  // The name tag we upload with. It holds nothing; it stays the same, so that the free room is counted honestly as one user.
  const tag = () => {
    const have = db.prepare("SELECT v FROM lp_set WHERE k='tag'").get()?.v;
    if (have) return have;
    const v = randomBytes(32).toString('hex');
    db.prepare("INSERT INTO lp_set VALUES('tag',?)").run(v);
    return v;
  };
  const store = ctx.store || createStore({ log, tag: tag() });
  const Q = {
    add: db.prepare('INSERT OR REPLACE INTO lp_coins VALUES(?,?,?,?,?,?,?,?,?,?,?,?)'),
    state: db.prepare('UPDATE lp_coins SET state=? WHERE mint=?'),
    meta: db.prepare('INSERT OR REPLACE INTO lp_meta VALUES(?,?,?,?)'),
    oneMeta: db.prepare('SELECT json,mint FROM lp_meta WHERE id=?'),
  };
  const coins = new Map(
      db
        .prepare('SELECT * FROM lp_coins')
        .all()
        .map((r) => [r.mint, r]),
    ),
    here = new Set(
      db
        .prepare('SELECT mint FROM lp_meta')
        .all()
        .map((r) => r.mint),
    );
  const built = new Map(),
    sent = new Map(),
    hidden = (mint) => !!mods.info?.isHidden?.(mint);
  // Pictures that also lie on Arweave may go after 60 days, the ones that only we have stay.
  const pics = createPics({
    dir: join(dataDir, 'launch'),
    log,
    maxTotal: 200e6,
    maxWaiting: 30e6,
    inUse: () => {
      const s = new Set();
      for (const c of coins.values()) if (c.pic && (here.has(c.mint) || Date.now() - c.at < 60 * DAY)) s.add(c.pic);
      for (const b of built.values()) s.add(b.row.pic);
      return s;
    },
  });
  const tidy = setInterval(() => {
    const now = Date.now();
    for (const [k, b] of built) if (now - b.at > 180e3) built.delete(k);
    for (const [k, s] of sent) if (now - s.at > 1800e3) sent.delete(k);
  }, 15e3);
  tidy.unref();

  const need = (v) => {
    if (typeof v !== 'string' || !ADDRESS.test(v)) throw fail(400, 'That is not an address.');
    let b;
    try {
      b = bs58.decode(v);
    } catch {
      b = [];
    }
    if (b.length !== 32) throw fail(400, 'That is not an address.');
    return v;
  };
  const open = () => {
    if (!isOn()) throw fail(403, 'Launching here is not open yet.');
  };
  // the free Solana servers sometimes say no for a second: one more try before the visitor has to
  const late = (f, again = 0) =>
    f().catch(async (e) => {
      if (e.plain) throw e;
      if (again) {
        await new Promise((r) => setTimeout(r, 3200));
        return late(f, again - 1);
      }
      log('launch', e.message);
      throw fail(503, 'Solana did not answer just now. Try again in a moment.');
    });
  const tryOut = async (tx, addresses, opts = {}) =>
    (
      await rpc.ask('simulateTransaction', [
        tx,
        {
          encoding: 'base64',
          sigVerify: false,
          replaceRecentBlockhash: true,
          commitment: 'processed',
          accounts: { encoding: 'base64', addresses },
          ...opts,
        },
      ])
    ).value;

  // ---- what a new coin starts with, and what Solana asks for its accounts ----
  let birth,
    birthAt = 0;
  const start = async () => {
    if (birth && Date.now() - birthAt < 600e3) return birth;
    const set = await markets.settings(),
      {
        rows: [g],
      } = await rpc.accounts([X.GLOBAL], 'confirmed'),
      curve = newCurve(g.data, set);
    birthAt = Date.now();
    return (birth = { set, curve });
  };
  // Depends only a little on the length of name and link. Measured at every try-out and shown on the page before anybody signs.
  const deposit = { plain: 3_100_000n, buy: 4_600_000n };

  const pack = async (c, mint, pic) => {
    let img = await readFile(join(dataDir, 'launch', pic + '.webp'));
    const ark = await store.open();
    if (!ark) {
      const image = `${site}/lp/${pic}.webp`,
        json = JSON.stringify(metadata(c, { site, mint, image })),
        id = createHash('sha256').update(json).digest('hex').slice(0, 20);
      return { uri: `${site}/m/${id}`, json, kept: 'here', id };
    }
    for (const q of [70, 55, 40]) {
      if (img.length <= 60_000) break;
      img = await sharp(img).webp({ quality: q, effort: 5 }).toBuffer();
    }
    if (img.length > store.max) img = await sharp(img).resize(256, 256).webp({ quality: 50 }).toBuffer();
    const p = store.wrap(img, 'image/webp'),
      json = JSON.stringify(metadata(c, { site, mint, image: p.url })),
      j = store.wrap(json, 'application/json');
    return { uri: j.url, json, kept: 'arweave', files: [p, j] };
  };

  async function build(b) {
    const mint = need(b.mint),
      who = need(b.address);
    if (mint === who) throw fail(400, 'That is not a new coin address.');
    if (coins.get(mint)?.state === 'landed') throw fail(409, 'This coin is already made.');
    const c = cleanCoin(b, fail);
    if (c.changed) return { changed: { name: c.name, symbol: c.symbol, desc: c.desc } };
    if (typeof b.pic !== 'string' || !/^[0-9a-f]{40}$/.test(b.pic) || !pics.has(b.pic))
      throw fail(400, 'Your coin needs a picture.');
    if (!/^\d{1,12}$/.test(String(b.buy)) || !/^\d{1,19}$/.test(String(b.least)))
      throw fail(400, 'That amount is not right.');
    const buy = BigInt(b.buy),
      least = BigInt(b.least);
    if (buy && buy < LEAST_BUY) throw fail(400, 'Your own first buy is too small. Take 0 or at least 0.001 SOL.');
    if (buy > MOST_BUY) throw fail(400, 'That is more than a new curve takes at once.');
    const [
      { set, curve },
      { value: bh },
      {
        rows: [me],
      },
      k,
    ] = await Promise.all([
      start(),
      rpc.ask('getLatestBlockhash', [{ commitment: 'confirmed' }]),
      rpc.accounts([who]),
      pack(c, mint, b.pic),
    ]);
    if (buy) {
      const q = quoteBuy(toMath(curve), buy);
      if (q.bonds) throw fail(400, 'That would buy the whole curve at once. Take less.');
      if (q.get < least || least < 1n) throw fail(409, 'You would get fewer coins than the page showed. Try again.');
    }
    if (!me || me.lamports < buy + 1_000_000n) throw fail(400, POOR);
    if (unlucky(c.name, c.symbol, k.uri))
      throw fail(400, 'pump.fun does not take this exact length of name and ticker. Add or remove one letter.');
    const one = (units, price) => {
      const tx = launchTx(set, { who, mint, name: c.name, symbol: c.symbol, uri: k.uri, buy, least, units, price, bh }),
        raw = bytesOf(tx);
      if (!raw || raw.length > 1232)
        throw fail(400, 'Name and ticker are too long together. Take two or three letters away.');
      return raw;
    };
    const probe = one(600_000, 0),
      programs = decode(probe).steps.map((s) => s.program),
      bag = X.ata(mint, who, X.T22),
      v = await tryOut(probe.toString('base64'), [who, bag]);
    if (v.err) {
      log('launch refused', JSON.stringify(v.err), (v.logs || []).slice(-3).join(' | '));
      throw fail(409, plain(v.err, programs));
    }
    const units = Math.min(1_400_000, Math.ceil(v.unitsConsumed * 1.25) + 8000),
      most = (MAX_TIP * 1_000_000n) / BigInt(units),
      micro = Number(most < 400_000n ? most - 1n : 400_000n),
      raw = one(units, micro);
    const network = 10_000n + (BigInt(units) * BigInt(micro) + 999_999n) / 1_000_000n,
      after = v.accounts.map((a) => a && { lamports: BigInt(a.lamports), data: Buffer.from(a.data[0], 'base64') }),
      paid = me.lamports - (after[0]?.lamports ?? 0n) - buy - 10_000n;
    if (paid > 0n && paid < 50_000_000n) deposit[buy ? 'buy' : 'plain'] = paid;
    const id = randomUUID();
    if (built.size > 1000) built.delete(built.keys().next().value);
    built.set(id, {
      at: Date.now(),
      who,
      mint,
      steps: decode(raw).steps.filter((s) => s.program === X.PUMP),
      programs,
      until: bh.lastValidBlockHeight,
      k,
      row: {
        mint,
        creator: who,
        name: c.name,
        symbol: c.symbol,
        descr: c.desc,
        x: c.x,
        tg: c.tg,
        uri: k.uri,
        pic: b.pic,
      },
    });
    return {
      id,
      tx: raw.toString('base64'),
      uri: k.uri,
      json: k.json,
      kept: k.kept,
      network: '' + network,
      deposit: '' + (paid > 0n ? paid : 0n),
      tokens: '' + (X.tokenAmount(after[1]) ?? 0n),
    };
  }

  const pass = (raw) =>
    Promise.allSettled(
      rpc.urls.map((u) =>
        rpc.one(u, 'sendTransaction', [raw, { encoding: 'base64', skipPreflight: true, maxRetries: 0 }]),
      ),
    );
  const mark = (mint, state) => {
    const c = coins.get(mint);
    if (!c) return;
    if (state === 'gone') {
      coins.delete(mint);
      here.delete(mint);
      db.prepare('DELETE FROM lp_coins WHERE mint=?').run(mint);
      db.prepare('DELETE FROM lp_meta WHERE mint=?').run(mint);
      return;
    }
    c.state = state;
    Q.state.run(state, mint);
  };
  // Follow a launch until Solana has it, refuses it, or its time is over. Then wait until our own page knows the coin.
  async function follow(sig, s) {
    let turn = 0;
    while (s.state === 'waiting') {
      try {
        const st = (await rpc.ask('getSignatureStatuses', [[sig]])).value[0];
        if (st && (st.confirmationStatus === 'confirmed' || st.confirmationStatus === 'finalized')) {
          s.state = st.err ? 'failed' : 'landed';
          if (st.err) s.why = plain(st.err, s.programs) + ' Only the network fee was paid.';
          break;
        }
        if (!st && turn % 3 === 2 && (await rpc.ask('getBlockHeight', [{ commitment: 'confirmed' }])) > s.until + 5) {
          s.state = 'expired';
          s.why = 'Solana did not take the launch in time. No coin was made and nothing was paid. Try again.';
          break;
        }
      } catch {
        /* asked again below */
      }
      if (turn++ % 2 === 1) pass(s.raw);
      if (Date.now() - s.at > 180e3) {
        s.state = 'unknown';
        s.why = 'We could not find out what happened. Look into your wallet before you try again.';
        break;
      }
      await new Promise((r) => setTimeout(r, ctx.tradePace || 1500));
    }
    s.raw = null;
    if (s.state === 'landed') {
      mark(s.mint, 'landed');
      log('coin launched here', s.mint);
      ctx.engine.keep?.(s.mint);
      for (let i = 0; i < 15 && !s.ready; i++) {
        s.ready = !!(await ctx.engine.coin(s.mint).catch(() => null));
        if (!s.ready) await new Promise((r) => setTimeout(r, 1000));
      }
      s.ready = true;
      ctx.push?.(s.mint);
    } else if (s.state === 'failed' || s.state === 'expired') mark(s.mint, 'gone');
  }

  async function send({ id, tx }) {
    const b = built.get(id);
    if (!b) throw fail(410, 'That took too long. Press the button again.');
    if (typeof tx !== 'string' || tx.length > 1700) throw fail(400, 'That is not a launch.');
    let t;
    try {
      t = decode(Buffer.from(tx, 'base64'));
    } catch {
      throw fail(400, 'That is not a launch.');
    }
    const at = t.keys.indexOf(b.mint),
      good = (i, k) => nacl.sign.detached.verify(t.message, t.signatures[i], bs58.decode(k));
    if (t.keys[0] !== b.who || t.signers !== 2 || at !== 1 || !good(0, b.who) || !good(1, b.mint))
      throw fail(400, 'A signature is missing on this launch.');
    const now = t.steps.filter((s) => s.program === X.PUMP),
      same = (p, q) =>
        p && !Buffer.compare(Buffer.from(p.data), Buffer.from(q.data)) && p.accounts.join() === q.accounts.join();
    if (
      t.tables ||
      now.length !== b.steps.length ||
      !b.steps.every((s, i) => same(now[i], s)) ||
      t.steps.some((s) => ![X.PUMP, X.ATA, GUARD, 'ComputeBudget111111111111111111111111111111'].includes(s.program))
    )
      throw fail(400, 'This is not the launch we built.');
    const sig = bs58.encode(t.signatures[0]);
    if (sent.has(sig)) return { sig };
    if (b.busy) throw fail(409, 'This launch is already on its way.');
    b.busy = true;
    try {
      try {
        const v = await tryOut(tx, [b.who], { sigVerify: true, replaceRecentBlockhash: false });
        if (v.err)
          throw fail(
            409,
            plain(
              v.err,
              t.steps.map((s) => s.program),
            ),
          );
      } catch (e) {
        if (e.plain) throw e; /* no try-out possible right now: Solana itself decides */
      }
      if (b.k.files) {
        try {
          await Promise.all(b.k.files.map((f) => store.send(f)));
        } catch (e) {
          store.close(600e3);
          throw fail(
            503,
            'The place for the picture did not answer. No coin was made. Press the button again, we take another place.',
          );
        }
        await store.warm(b.k.files.map((f) => f.url));
      } else {
        Q.meta.run(b.k.id, Date.now(), b.mint, b.k.json);
        here.add(b.mint);
      }
      const r = { ...b.row, at: Date.now(), sig, state: 'sent' };
      coins.set(b.mint, r);
      Q.add.run(r.mint, r.at, r.creator, r.name, r.symbol, r.descr, r.x, r.tg, r.uri, r.pic, r.sig, r.state);
    } catch (e) {
      b.busy = false;
      throw e;
    }
    const s = {
      at: Date.now(),
      state: 'waiting',
      raw: tx,
      until: b.until,
      programs: t.steps.map((x) => x.program),
      mint: b.mint,
    };
    built.delete(id);
    sent.set(sig, s);
    const out = await pass(tx);
    if (out.every((o) => o.status === 'rejected')) log('nobody took the launch', out[0].reason?.message);
    follow(sig, s).catch((e) => log('follow', e.message));
    return { sig };
  }
  for (const c of coins.values()) if (c.state === 'landed') ctx.engine.keep?.(c.mint);
  // After a restart: launches that were on their way.
  const waiting = [...coins.values()].filter((c) => c.state === 'sent');
  if (waiting.length)
    (async () => {
      for (const c of waiting)
        try {
          const {
            rows: [a],
          } = await rpc.accounts([X.curveOf(c.mint)], 'confirmed');
          mark(c.mint, a ? 'landed' : Date.now() - c.at > 600e3 ? 'gone' : 'sent');
        } catch {
          /* at the next start */
        }
    })();

  const same = async (symbol) => {
    const s = cleanLine(String(symbol || ''), 20).replace(/^\$+/, '');
    if (!s) return { same: null };
    const l = (await ctx.engine.search(s))
      .filter((c) => c.dex && String(c.symbol).toLowerCase() === s.toLowerCase() && !hidden(c.mint))
      .sort((a, b) => (b.mcap ?? 0) - (a.mcap ?? 0))[0];
    return { same: l ? { mint: l.mint, name: l.name, symbol: l.symbol, mcap: l.mcap } : null };
  };
  const G = (path, handler, limit = [240, 60]) => ({ method: 'GET', path, handler, limit }),
    O = (path, handler, limit, raw) => ({ method: 'POST', path, handler, limit, ...(raw && { raw }) });
  const file = (res, type, body) => {
    res.writeHead(200, {
      ...http.HEAD,
      'content-type': type,
      'cache-control': 'public, max-age=86400',
      'access-control-allow-origin': '*',
      'cross-origin-resource-policy': 'cross-origin',
    });
    res.end(body);
  };
  return {
    build,
    send,
    sent,
    coins,
    start,
    // the newest coins made here that Solana really has
    made: (n) =>
      [...coins.values()]
        .filter((c) => c.state === 'landed')
        .sort((a, b) => b.at - a.at)
        .slice(0, n)
        .map((c) => c.mint),
    stop: () => {
      clearInterval(tidy);
      pics.stop();
    },
    decorate(c) {
      const r = coins.get(c.mint);
      if (!r || r.state !== 'landed') return;
      c.home = true;
      c.links ||= {};
      // the website of a coin made here is the page you are on
      if (c.infoBy !== 'creator') {
        if (!c.img && pics.has(r.pic)) c.img = `/lp/${r.pic}.webp`;
        c.name ??= r.name;
        c.symbol ??= r.symbol;
        if (c.desc == null) c.desc = r.descr || null;
        c.links.x ??= r.x;
        c.links.tg ??= r.tg;
        c.creator ??= r.creator;
      }
      if (c.links.web === `${site}/c/${c.mint}`) c.links.web = null;
    },
    routes: [
      G(
        '/api/launch/setup',
        () =>
          late(async () => {
            const { curve } = await start();
            return {
              on: isOn(),
              domain: settings.domain,
              curve,
              deposit: { plain: '' + deposit.plain, buy: '' + deposit.buy },
              kept: (await store.open()) ? 'arweave' : 'here',
            };
          }),
        [60, 60],
      ),
      O(
        '/api/launch/pic',
        async (q, s, { body }) => {
          open();
          const id = await pics.add('coin', body);
          return { id, src: `/lp/${id}.webp` };
        },
        [12, 60],
        MAX_BYTES,
      ),
      G('/api/launch/same', (q, s, { query }) => same(query.symbol).catch(() => ({ same: null })), [60, 60]),
      O(
        '/api/launch/build',
        (q, s, { body }) => {
          open();
          return late(() => build(body), 2);
        },
        [12, 60],
      ),
      O(
        '/api/launch/send',
        (q, s, { body }) => {
          open();
          return late(() => send(body));
        },
        [10, 600],
      ),
      G(
        '/api/launch/sent/:sig',
        (q, s, { params }) => {
          const x = sent.get(params.sig);
          if (!x) throw fail(404, 'We do not know this launch.');
          return { state: x.state, why: x.why, mint: x.mint, ready: !!x.ready };
        },
        [120, 60],
      ),
      G('/api/launched', () => ({
        coins: [...coins.values()]
          .filter((c) => c.state === 'landed' && !hidden(c.mint))
          .sort((a, b) => b.at - a.at)
          .slice(0, 50)
          .map((c) => ({
            mint: c.mint,
            at: c.at,
            creator: c.creator,
            name: c.name,
            symbol: c.symbol,
            img: pics.has(c.pic) ? `/lp/${c.pic}.webp` : null,
          })),
      })),
      G(
        '/lp/:file',
        async (q, res, { params }) => {
          const id = /^([0-9a-f]{40})\.webp$/.exec(params.file)?.[1];
          if (!id || !pics.has(id)) throw fail(404, 'Not here.');
          const of = [...coins.values()].filter((c) => c.pic === id);
          if (of.length && of.every((c) => hidden(c.mint))) throw fail(404, 'Not here.');
          file(res, 'image/webp', await readFile(join(dataDir, 'launch', id + '.webp')));
        },
        [600, 60],
      ),
      G(
        '/m/:id',
        (q, res, { params }) => {
          const r = /^[0-9a-f]{20}$/.test(params.id) && Q.oneMeta.get(params.id);
          if (!r) throw fail(404, 'Not here.');
          file(res, 'application/json', r.json);
        },
        [600, 60],
      ),
    ],
  };
}
