// TEST ONLY: the info module on a real web server, with a small invented engine and invented creators.
import { DatabaseSync } from 'node:sqlite';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import nacl from 'tweetnacl';
import bs58 from 'bs58';
import { createHttp } from '../server/http.mjs';
import { create } from '../server/info/index.mjs';
export const key = () => {
  const k = nacl.sign.keyPair();
  return {
    address: bs58.encode(k.publicKey),
    sign: (m) => Buffer.from(nacl.sign.detached(Buffer.from(m), k.secretKey)).toString('base64'),
  };
};
export async function lab(port, settings = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'unpaid-info-')),
    db = new DatabaseSync(join(dir, 't.db')),
    errors = [];
  const http = createHttp({ log: (...a) => errors.push(a.join(' ')) }),
    clock = { skip: 0 },
    makers = new Map(),
    coins = new Map();
  const engine = { coin: async (m) => (coins.has(m) ? structuredClone(coins.get(m)) : null) };
  const ctx = {
    settings: { domain: 'unpaiddex.com', rpc: [], owner: null, ...settings },
    dataDir: dir,
    db,
    log: () => {},
    engine,
    http,
    mods: {},
    now: () => Date.now() + clock.skip,
    creatorOf: async (m) => makers.get(m) ?? null,
  };
  const start = async () => {
    const m = await create(ctx);
    return m;
  };
  const mod = await start();
  for (const r of mod.routes) http.add(r);
  http.add({
    method: 'GET',
    path: '/api/coin/:mint',
    handler: async (q, s, { params }) => mod.decorate(await engine.coin(params.mint)),
  });
  const site = join(dirname(fileURLToPath(import.meta.url)), '..', 'site');
  http.setFallback((q, s, p) => http.file(q, s, site, p.slice(1)));
  await new Promise((ok) => http.server.listen(port, '127.0.0.1', ok));
  const coin = (o = {}) => {
    const mint = key().address,
      k = o.key || key();
    coins.set(mint, {
      mint,
      name: 'Test coin',
      symbol: 'TEST',
      img: null,
      mcap: 9000,
      dex: false,
      desc: 'from the launch',
      banner: null,
      links: { x: 'https://x.com/launch', tg: null, web: null },
      creator: k.address,
      infoBy: 'launch',
      ...o.coin,
    });
    makers.set(mint, { signer: k.address, shared: false });
    return { mint, ...k };
  };
  return {
    ctx,
    mod,
    coin,
    coins,
    makers,
    clock,
    errors,
    dir,
    db,
    again: start,
    close: () =>
      new Promise((ok) => {
        mod.stop();
        http.server.closeAllConnections();
        http.server.close(() => {
          db.close();
          rmSync(dir, { recursive: true, force: true });
          ok();
        });
      }),
  };
}
// An invented money module, so that the owner's buttons can be tried without any payment.
export function playMoney(L, mint) {
  const did = [],
    t = Date.now(),
    who = key().address,
    s = {
      odd: [
        {
          sig: 'late1' + 'A'.repeat(80),
          why: 'late',
          sol: 0.15,
          payer: who,
          t: t - 3e6,
          place: 'board',
          start: t - 36e5,
          hours: 3,
          symbol: 'BOAT',
          mint,
          text: 'It floats',
        },
        {
          sig: 'little2' + 'B'.repeat(78),
          why: 'little',
          sol: 0.02,
          payer: who,
          t: t - 9e6,
          place: 'dex',
          start: t,
          hours: 1,
          symbol: 'BOAT',
          mint,
          text: '<b>hi</b>',
        },
      ],
      ads: [
        {
          id: 'ad_1',
          place: 'board',
          start: t,
          hours: 6,
          symbol: 'BOAT',
          mint,
          text: 'It floats <i>anyway</i>',
          sol: 0.3,
          pulled: false,
        },
      ],
    };
  const owner = {
    list: () => structuredClone({ open: true, wallet: who, ...s }),
    pull: (id) => {
      const a = s.ads.find((x) => x.id === id);
      if (!a) return false;
      a.pulled = true;
      did.push('pull');
      return true;
    },
    settle: async (sig, what) => {
      s.odd = s.odd.filter((o) => o.sig !== sig);
      did.push(what);
      return { done: what === 'keep' ? 'kept' : 'sent back' };
    },
  };
  L.ctx.mods.money = { owner };
  return { did, owner };
}
