// Tests the launch page's money path. Real Solana is only asked and tried out on, nothing is ever sent, no real key is used.
// node tools/launch-test.mjs
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import web3 from '@solana/web3.js';
import bs58 from 'bs58';
import nacl from 'tweetnacl';
import sharp from 'sharp';
import { createHttp } from '../server/http.mjs';
import { createRpc } from '../server/trade/rpc.mjs';
import * as X from '../server/trade/pump.mjs';
import { create, unlucky } from '../server/launch/index.mjs';
import { createStore } from '../server/launch/store.mjs';
import { createStep, launchTx } from '../server/launch/make.mjs';
import { decode } from '../site/js/trade-check.js';
import { market, quoteBuy } from '../site/js/trade-math.js';
import { checkLaunch } from '../site/js/launch-check.js';
const { Keypair, PublicKey, SystemProgram, Transaction, TransactionInstruction } = web3;

let good = 0,
  bad = 0;
const ok = (name, yes, why = '') => {
  yes ? good++ : bad++;
  console.log(yes ? '  ok   ' : '  BAD  ', name, yes ? '' : String(why).slice(0, 300));
  return yes;
};
const says = async (f) => {
    try {
      await f();
      return null;
    } catch (e) {
      return e.message;
    }
  },
  B = (s) => Uint8Array.from(Buffer.from(s, 'base64'));
const urls = ['https://api.mainnet-beta.solana.com', 'https://solana-rpc.publicnode.com'],
  real = createRpc(urls),
  dirs = [],
  domain = JSON.parse(readFileSync(new URL('../settings.json', import.meta.url), 'utf8')).domain,
  settings = { domain, rpc: urls, launch: { on: true } };
const boot = async (more = {}) => {
  const dataDir = mkdtempSync(join(tmpdir(), 'unpaid-lp-'));
  dirs.push(dataDir);
  const http = createHttp({ log: () => {} }),
    known = new Map();
  const engine = {
    coin: async (m) => known.get(m) || null,
    search: async (q) => [
      { mint: 'So11111111111111111111111111111111111111112', name: 'Big Dog', symbol: 'DOG', dex: true, mcap: 9e6 },
      { mint: 'x', name: 'dog', symbol: 'DOG', dex: false, mcap: 5e7 },
    ],
  };
  // the stand-in for Arweave: same addresses, but it only writes down what would have been sent
  const st = createStore(),
    sent = [];
  const store = {
    ...st,
    max: st.max,
    open: async () => store.on,
    on: true,
    send: async (f) => {
      if (store.fails) throw Error('no');
      sent.push(f);
      return f.url;
    },
    warm: async () => {},
  };
  const ctx = {
      settings,
      dataDir,
      db: new DatabaseSync(':memory:'),
      http,
      log: () => {},
      engine,
      store,
      rpc: real,
      mods: {},
      tradePace: 20,
      ...more,
    },
    mod = await create(ctx);
  for (const r of mod.routes) http.add(r);
  await new Promise((r) => http.server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${http.server.address().port}`;
  const post = async (p, body, headers = {}) => {
    const raw = Buffer.isBuffer(body);
    const r = await fetch(base + p, {
      method: 'POST',
      headers: { ...(raw ? {} : { 'content-type': 'application/json' }), ...headers },
      body: raw ? body : JSON.stringify(body),
    });
    return { status: r.status, ...(await r.json()) };
  };
  return {
    ctx,
    mod,
    http,
    base,
    store,
    sent,
    known,
    post,
    get: async (p) => {
      const r = await fetch(base + p);
      return { status: r.status, type: r.headers.get('content-type'), text: await r.text() };
    },
    stop: () => {
      mod.stop();
      http.server.close();
      http.server.closeAllConnections();
    },
  };
};
const photo = (w = 300, h = 300) =>
  sharp(nacl.randomBytes ? Buffer.from(nacl.randomBytes(w * h * 3)) : Buffer.alloc(w * h * 3), {
    raw: { width: w, height: h, channels: 3 },
  })
    .png()
    .toBuffer();
const newMint = () => Keypair.generate(),
  key = (k) => k.publicKey.toBase58();

// ---- 1. real pump.fun, tried out ----
async function realOnes() {
  const T = await boot(),
    who = process.env.BUYER || (await richOne());
  const pic = (await T.post('/api/launch/pic', await photo())).id;
  ok('a picture is taken', /^[0-9a-f]{40}$/.test(pic));
  const setup = JSON.parse((await T.get('/api/launch/setup')).text),
    curve = market(setup.curve);
  ok(
    'a new curve starts with about 28 SOL of market value',
    Math.abs(Number((curve.q * curve.supply) / curve.b) / 1e9 - 28) < 1.5,
    Number((curve.q * curve.supply) / curve.b) / 1e9,
  );
  const cases = [
    [
      'without an own buy',
      {
        name: 'Paper Boat',
        symbol: 'BOAT',
        desc: 'a boat made of paper',
        x: '@paperboat',
        tg: 'https://t.me/paperboat',
      },
      0n,
    ],
    ['with an own buy of 0.5 SOL', { name: 'Paper Boat', symbol: 'BOAT', desc: '' }, 500_000_000n],
    [
      'longest name and ticker, own buy',
      { name: 'A'.repeat(32), symbol: 'B'.repeat(13), desc: 'x'.repeat(400) },
      2_000_000n,
    ],
    [
      'emoji and other scripts',
      { name: '紙の船 🚣 <b>Boat</b>', symbol: '船"&', desc: '<script>alert(1)</script>' },
      0n,
    ],
    ['kept on our own server', { name: 'Paper Boat', symbol: 'BOAT', desc: 'here' }, 10_000_000n, true],
  ];
  await Promise.all(
    cases.map(async ([title, c, buy, here], i) => {
      await new Promise((r) => setTimeout(r, i * 900)); // friendly to the public servers
      const mint = key(newMint()),
        q = buy ? quoteBuy(curve, buy).get : 0n,
        least = (q * 99n) / 100n;
      T.store.on = !here;
      let r;
      try {
        r = await T.mod.build({ mint, address: who, pic, x: null, tg: null, ...c, buy: '' + buy, least: '' + least });
      } catch (e) {
        return ok(title, false, e.message);
      }
      const o = JSON.parse(r.json),
        want = {
          address: who,
          mint,
          name: c.name,
          symbol: c.symbol,
          desc: c.desc,
          x: c.x ? 'https://x.com/paperboat' : null,
          tg: c.tg || null,
          domain,
          uri: r.uri,
          buy,
          least,
        };
      const raw = B(r.tx),
        stop = await says(() => checkLaunch(raw, want, { json: r.json })),
        v = (
          await real.ask('simulateTransaction', [
            r.tx,
            {
              encoding: 'base64',
              sigVerify: false,
              replaceRecentBlockhash: true,
              commitment: 'processed',
              accounts: { encoding: 'base64', addresses: [mint] },
            },
          ])
        ).value;
      const chain = v.accounts?.[0] ? Buffer.from(v.accounts[0].data[0], 'base64') : Buffer.alloc(0);
      ok(
        `${title}: Solana says yes (${raw.length} bytes, ${v.unitsConsumed} units, deposits ${(Number(r.deposit) / 1e9).toFixed(4)} SOL)`,
        !v.err && raw.length <= 1232,
        JSON.stringify(v.err),
      );
      ok(`${title}: the page's guard lets it through`, !stop, stop);
      ok(
        `${title}: the coin on Solana carries our link`,
        chain.includes(Buffer.from(r.uri)) &&
          chain.includes(Buffer.from(c.name)) &&
          o.website === `https://${domain}/c/${mint}`,
        o.website,
      );
      ok(
        `${title}: picture and text stay ${here ? 'here' : 'on Arweave'}`,
        r.kept === (here ? 'here' : 'arweave') &&
          (here
            ? o.image.startsWith(`https://${domain}/lp/`)
            : /^https:\/\/turbo-gateway\.com\/[\w-]{43}$/.test(o.image)),
      );
      if (buy) ok(`${title}: exactly the coins the page shows`, BigInt(r.tokens) === q, `${r.tokens} instead of ${q}`);
    }),
  );
  ok('nothing was uploaded for a launch nobody signed', T.sent.length === 0);
  ok(
    'an empty wallet hears it in plain words',
    /not enough SOL/.test(
      await says(() =>
        T.mod.build({
          mint: key(newMint()),
          address: key(newMint()),
          pic,
          name: 'a',
          symbol: 'b',
          desc: '',
          buy: '0',
          least: '0',
        }),
      ),
    ),
  );
  T.stop();
}
// a public wallet that surely holds SOL and is a normal account
async function richOne() {
  for (const k of [
    '5tzFkiKscXHK5ZXCGbXZxdw7gTjjD1mBwuoFbhUvuAi9',
    '9WzDXwBbmkg8ZTbNMqUxvQRAyrZzDsGYdLVL9zYtAWWM',
    '2ojv9BAiHUrvsm9gxDe7fJSzbNZSJcxZvf8dqmWGHG8S',
  ]) {
    const {
      rows: [a],
    } = await real.accounts([k]);
    if (a?.owner === X.SYS && !a.data.length && a.lamports > 5_000_000_000n) return k;
  }
  throw Error('no public wallet found');
}

// ---- 2. a server that has been broken into ----
async function tampered() {
  const me = newMint(),
    coin = newMint(),
    thief = key(newMint()),
    who = key(me),
    mint = key(coin),
    k = (i) => key(newMint()),
    helper = k(),
    set = { global: { helpers: [helper] } },
    bh = { blockhash: bs58.encode(nacl.randomBytes(32)), lastValidBlockHeight: 1 };
  const uri = 'https://turbo-gateway.com/' + 'a'.repeat(43),
    want = {
      address: who,
      mint,
      name: 'Paper Boat',
      symbol: 'BOAT',
      desc: '',
      x: null,
      tg: null,
      domain,
      uri,
      buy: 500n,
      least: 400n,
    },
    base = {
      who,
      mint,
      name: want.name,
      symbol: want.symbol,
      uri,
      buy: 500n,
      least: 400n,
      units: 300000,
      price: 1000,
      bh,
    };
  const json = JSON.stringify({
      name: want.name,
      symbol: want.symbol,
      description: '',
      website: `https://${domain}/c/${mint}`,
    }),
    raw = (t) => {
      const m = t.compileMessage(),
        b = m.serialize(),
        n = m.header.numRequiredSignatures;
      return Uint8Array.from(Buffer.concat([Buffer.from([n]), Buffer.alloc(64 * n), b]));
    }; // also longer than Solana takes
  const plain = (o) => raw(launchTx(set, { ...base, ...o })),
    plus = (...ix) => {
      const t = launchTx(set, { ...base, name: want.name });
      t.add(...ix);
      return raw(t);
    },
    P = (s) => new PublicKey(s);
  ok('the honest launch passes the guard', !(await says(() => checkLaunch(plain({}), want, { json }))));
  const twist = (f) => {
    const t = launchTx(set, base);
    f(t.instructions);
    return raw(t);
  };
  const cases = {
    'another name': plain({ name: 'Paper Boal' }),
    'another ticker': plain({ symbol: 'BOAR' }),
    'another link': plain({ uri: uri.replace(/a$/, 'b') }),
    'a bigger own buy': plain({ buy: 501n }),
    'fewer coins': plain({ least: 1n }),
    'no own buy inside': plain({ buy: 0n }),
    'a network fee far too high': plain({ price: 400_000_000 }),
    'another new coin': plain({ mint: key(newMint()) }),
    'another payer': plain({ who: thief }),
    'the thief as creator': twist((l) => {
      const d = l[2].data;
      P(thief)
        .toBuffer()
        .copy(d, d.length - 33);
    }),
    'mayhem kind': twist((l) => {
      l[2].data[l[2].data.length - 1] = 1;
    }),
    'coins to the thief': twist((l) => {
      l[4].keys[9].pubkey = P(X.ata(mint, thief, X.T22));
    }),
    'the thief’s coin account': twist((l) => {
      l[3].keys[2].pubkey = P(thief);
    }),
    'something stuck to the coin': twist((l) => {
      l[2].data = Buffer.concat([l[2].data, Buffer.from([1])]);
    }),
    'SOL to the thief': twist((l) => {
      l[3] = SystemProgram.transfer({ fromPubkey: P(who), toPubkey: P(thief), lamports: 1 });
    }),
    'an unknown program': twist((l) => {
      l[3] = new TransactionInstruction({ programId: P(thief), keys: [], data: Buffer.alloc(1) });
    }),
    'the wallet guard, but from our server': twist((l) => {
      l[3] = new TransactionInstruction({
        programId: P('L2TExMFKdjpN9kozasaurPirfHy9P8sbXoAN1qA3S95'),
        keys: [],
        data: Buffer.alloc(1),
      });
    }),
    'cut off': plain({}).slice(0, 700),
    'two coins': twist((l) => {
      l[3] = createStep(who, mint, { name: 'a', symbol: 'b', uri: 'c' });
      l.pop();
    }),
  };
  for (const [n, r] of Object.entries(cases)) {
    const s = await says(() => checkLaunch(r, want, { json }));
    ok('refused: ' + n, /^We stopped/.test(s), s);
  }
  ok(
    'refused: a purchase nobody asked for',
    /^We stopped/.test(await says(() => checkLaunch(plain({}), { ...want, buy: 0n, least: 0n }, { json }))),
  );
  for (const [n, o] of Object.entries({
    'website to another page': { website: 'https://evil.example/' },
    'website of another coin': { website: `https://${domain}/c/${thief}` },
    'no website': { website: undefined },
    'an X link nobody typed': { twitter: 'https://x.com/evil' },
    'another text': { description: 'buy this' },
  }))
    ok(
      'refused: text file with ' + n,
      /^We stopped/.test(
        await says(() => checkLaunch(plain({}), want, { json: JSON.stringify({ ...JSON.parse(json), ...o }) })),
      ),
    );
  ok(
    'the 37 letter rule is known',
    unlucky('a'.repeat(10), 'b'.repeat(4), 'c'.repeat(23)) && !unlucky('a'.repeat(10), 'b'.repeat(4), 'c'.repeat(24)),
  );
  ok(
    'our links are always longer than that rule',
    uri.length > 37 && `https://${domain}/m/${'0'.repeat(20)}`.length > 37,
  );
}

// ---- 3. strangers at the door, and one whole launch on a made-up chain ----
async function door() {
  const chain = { lamports: 2_000_000_000n, err: null, status: null, seen: [] },
    g = (await real.accounts([X.GLOBAL, X.CONFIG, X.CURVE_FEES, X.POOL_FEES])).rows;
  const fake = {
    urls: ['a'],
    accounts: async (ks) => ({
      slot: 1,
      rows: ks.map(
        (k) =>
          ({ [X.GLOBAL]: g[0], [X.CONFIG]: g[1], [X.CURVE_FEES]: g[2], [X.POOL_FEES]: g[3] })[k] ?? {
            owner: X.SYS,
            lamports: chain.lamports,
            data: Buffer.alloc(0),
          },
      ),
    }),
    one: async (u, m, p) => {
      chain.seen.push(p[0]);
      return 'x';
    },
    ask: async (m, p) =>
      m === 'getLatestBlockhash'
        ? { value: { blockhash: bs58.encode(nacl.randomBytes(32)), lastValidBlockHeight: 100 } }
        : m === 'simulateTransaction'
          ? {
              value: {
                err: chain.err,
                unitsConsumed: 200000,
                logs: [],
                accounts: [{ lamports: Number(chain.lamports - 20_000_000n), data: ['', 'base64'] }, null],
              },
            }
          : m === 'getSignatureStatuses'
            ? { value: [chain.status] }
            : m === 'getBlockHeight'
              ? (chain.height ?? 1)
              : null,
  };
  const hide = new Set(),
    T = await boot({ rpc: fake, mods: { info: { isHidden: (m) => hide.has(m) } } }),
    png = await photo();
  // each check comes from "another visitor", so that the limits do not get in the way
  let n = 0;
  const as = () => ({ 'x-forwarded-for': `9.9.${n >> 8}.${n++ & 255}` }),
    post = (p, b, h) => T.post(p, b, { ...as(), ...h }),
    pic = (await post('/api/launch/pic', png)).id;
  const big = await sharp({ create: { width: 9000, height: 9000, channels: 3, background: '#000' } })
    .png()
    .toBuffer();
  for (const [t, b] of Object.entries({
    'an SVG': Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>'),
    'HTML called a picture': Buffer.from('<html><script>alert(1)</script></html>'.padEnd(400)),
    'a cut-off picture': png.subarray(0, 900),
    'far too many pixels': big,
    nothing: Buffer.alloc(0),
  })) {
    const r = await post('/api/launch/pic', b);
    ok('picture refused: ' + t, r.status === 400 && r.error, JSON.stringify(r));
  }
  {
    const r = await post('/api/launch/pic', Buffer.alloc(1.6e6)).catch(() => ({ status: 413 }));
    ok('picture refused: too big', r.status === 413, r.status);
  }
  const got = await sharp(Buffer.from(await (await fetch(`${T.base}/lp/${pic}.webp`)).arrayBuffer())).metadata();
  ok('a picture is drawn again as webp', got.format === 'webp' && got.width === 512 && !got.exif);
  for (const p of ['/lp/..%2f..%2funpaid.db', '/lp/x.webp', '/m/..%2fx', '/m/00000000000000000000'])
    ok('nothing behind ' + p, (await T.get(p)).status === 404);
  const me = newMint(),
    order = (o = {}) => {
      const coin = newMint();
      return {
        coin,
        body: {
          mint: key(coin),
          address: key(me),
          name: 'Paper Boat',
          symbol: 'BOAT',
          desc: 'hi',
          x: null,
          tg: null,
          pic,
          buy: '0',
          least: '0',
          ...o,
        },
      };
    },
    build = async (o, h) => post('/api/launch/build', order(o).body, h);
  for (const [t, o] of Object.entries({
    'no name': { name: '' },
    'invisible name': { name: '\u200b\u200b' },
    'no ticker': { symbol: '$' },
    'long name': { name: '🚣'.repeat(9) },
    'javascript link': { x: 'javascript:alert(1)' },
    'X link to somewhere else': { x: 'https://evil.example/x.com' },
    'Telegram link with a script': { tg: 'https://t.me/<script>' },
    'name as a list': { name: ['a'] },
    'wrong address': { address: 'abc' },
    'coin address = wallet': { mint: key(me) },
    'picture of nobody': { pic: 'f'.repeat(40) },
    'picture path': { pic: '../../unpaid.db' },
    'negative buy': { buy: '-5' },
    'tiny buy': { buy: '5' },
    'the whole curve': { buy: '59000000000000' },
    'least of zero with a buy': { buy: '10000000', least: '0' },
  })) {
    const r = await build(o);
    ok('refused: ' + t, r.status >= 400 && r.status < 500 && !r.tx, JSON.stringify(r).slice(0, 200));
  }
  {
    const r = await build({ name: 'Paper\u202e Boat' });
    ok('hidden letters are taken out and shown first', r.changed?.name === 'Paper Boat' && !r.tx, JSON.stringify(r));
  }
  ok('refused: from another website', (await build({}, { origin: 'https://evil.example' })).status === 403);
  {
    const same = JSON.parse((await T.get('/api/launch/same?symbol=dog')).text).same;
    ok('a ticker that already bonded is named', same?.name === 'Big Dog');
  }
  {
    let last;
    const h = { 'x-forwarded-for': '7.7.7.7' };
    for (let i = 0; i < 14; i++) last = await T.post('/api/launch/build', {}, h);
    ok('too many tries are slowed down', last.status === 429);
  }

  const signed = (r, coin, f = (x) => x) => {
    const t = decode(B(r.tx)),
      msg = f(Uint8Array.from(t.message));
    return Buffer.concat([
      Buffer.from([2]),
      nacl.sign.detached(msg, me.secretKey),
      nacl.sign.detached(msg, coin.secretKey),
      msg,
    ]).toString('base64');
  };
  const go = async () => {
      const o = order();
      return { ...o, r: await post('/api/launch/build', o.body) };
    },
    wait = async (sig) => {
      for (let i = 0; i < 100; i++) {
        const s = JSON.parse((await T.get('/api/launch/sent/' + sig)).text);
        if (s.state !== 'waiting' && (s.state !== 'landed' || s.ready)) return s;
        await new Promise((r) => setTimeout(r, 30));
      }
    };
  {
    const a = await go(),
      other = newMint();
    ok(
      'refused: coin key did not sign',
      (await post('/api/launch/send', { id: a.r.id, tx: signed(a.r, other) })).status === 400,
    );
    ok(
      'refused: changed after building',
      (
        await post('/api/launch/send', {
          id: a.r.id,
          tx: signed(a.r, a.coin, (m) => {
            const i = Buffer.from(m).indexOf('Paper');
            m[i] = 88;
            return m;
          }),
        })
      ).status === 400,
    );
    ok(
      'refused: unknown number',
      (await post('/api/launch/send', { id: 'nope', tx: signed(a.r, a.coin) })).status === 410,
    );
    chain.err = { InstructionError: [2, { Custom: 6046 }] };
    const r = await post('/api/launch/send', { id: a.r.id, tx: signed(a.r, a.coin) });
    chain.err = null;
    ok(
      'pump.fun says no: plain words, nothing uploaded, nothing sent',
      /switched off/.test(r.error) && !T.sent.length && !chain.seen.length,
      r.error,
    );
    T.store.fails = true;
    const f = await post('/api/launch/send', { id: a.r.id, tx: signed(a.r, a.coin) });
    T.store.fails = false;
    ok('Arweave is down: nothing is sent', f.status === 503 && !chain.seen.length, JSON.stringify(f));
  }
  {
    const a = await go(),
      mint = a.body.mint;
    chain.status = { confirmationStatus: 'confirmed', err: null };
    setTimeout(() => T.known.set(mint, { mint }), 60);
    const r = await post('/api/launch/send', { id: a.r.id, tx: signed(a.r, a.coin) }),
      s = await wait(r.sig);
    ok(
      'a launch lands and our page knows the coin',
      s?.state === 'landed' && s.mint === mint && s.ready,
      JSON.stringify([r, s]),
    );
    ok(
      'picture and text went up before it was sent',
      T.sent.length === 2 &&
        JSON.parse(T.sent[1].bytes.subarray(T.sent[1].bytes.indexOf('{"name"'))).website ===
          `https://${domain}/c/${mint}`,
    );
    const c = { mint, links: { web: `https://${domain}/c/${mint}` }, img: null, infoBy: 'launch' };
    T.mod.decorate(c);
    ok(
      'the coin is marked as launched here, with its picture at once',
      c.home === true && c.img === `/lp/${pic}.webp` && c.links.web === null,
    );
    const own = { mint, links: {}, img: '/i/own.webp', infoBy: 'creator', name: 'N' };
    T.mod.decorate(own);
    ok('what the creator set later stays', own.img === '/i/own.webp' && own.links.x === undefined);
    const l = JSON.parse((await T.get('/api/launched')).text).coins;
    ok('it stands in the list of coins made here', l.length === 1 && l[0].mint === mint);
    hide.add(mint);
    ok(
      'a hidden coin leaves the list and its picture',
      JSON.parse((await T.get('/api/launched')).text).coins.length === 0 &&
        (await T.get(`/lp/${pic}.webp`)).status === 404,
    );
    hide.clear();
  }
  {
    const a = await go();
    chain.status = { confirmationStatus: 'confirmed', err: { InstructionError: [2, { Custom: 6000 }] } };
    const r = await post('/api/launch/send', { id: a.r.id, tx: signed(a.r, a.coin) }),
      s = await wait(r.sig);
    ok(
      'a failed launch is called failed and not listed',
      s?.state === 'failed' && !T.mod.coins.has(a.body.mint),
      JSON.stringify(s),
    );
  }
  {
    const a = await go();
    chain.status = null;
    chain.height = 999;
    const r = await post('/api/launch/send', { id: a.r.id, tx: signed(a.r, a.coin) }),
      s = await wait(r.sig);
    ok(
      'a launch nobody took runs out honestly',
      s?.state === 'expired' && !T.mod.coins.has(a.body.mint),
      JSON.stringify(s),
    );
  }
  {
    T.store.on = false;
    const a = await go();
    chain.status = { confirmationStatus: 'confirmed', err: null };
    T.known.set(a.body.mint, {});
    const r = await post('/api/launch/send', { id: a.r.id, tx: signed(a.r, a.coin) });
    await wait(r.sig);
    const f = await T.get(new URL(a.r.uri).pathname);
    ok(
      'without Arweave the text file is served here',
      a.r.kept === 'here' && f.type === 'application/json' && JSON.parse(f.text).website.endsWith(a.body.mint),
      JSON.stringify(f),
    );
  }
  settings.launch.on = false;
  ok('switched off means off', (await build({})).status === 403 && (await post('/api/launch/pic', png)).status === 403);
  T.stop();
}

const t0 = Date.now(),
  run = async (n, f) => {
    try {
      await f();
    } catch (e) {
      ok(n + ' ran to the end', false, e.stack);
    }
  };
await run('tampered', tampered);
await run('real', realOnes);
await run('door', door);
for (const d of dirs)
  try {
    rmSync(d, { recursive: true, force: true });
  } catch {
    /* temp folder */
  }
console.log(`\n${good} passed, ${bad} failed, ${((Date.now() - t0) / 1000).toFixed(0)} s`);
process.exit(bad ? 1 : 0);
