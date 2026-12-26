// Which coins have supply locked, all in one place: GET /api/locked
// A slow walk through the bonded Solana coins, one at a time and only when no visitor waits for a lock answer.
// What can be cancelled early never counts as locked here: it is kept and shown apart. A fact, never a judgement, and nobody can pay for a place.
import { isCoin, isEvm } from '../address.mjs';
import { closed, readJup, readStream, sum } from '../locks/index.mjs';

const DAY = 86400e3,
  STREAM = 'strmRqUCoQUgGUan5YhzUZa6KqdzwX5L6FpUxfmKg5m',
  JUP = 'LocpQgucEQHbqNABEYvBvwoxCPsSbG91A1QaQhQQqjn',
  MADE = 1e9;
export const SMALL = 0.1; // percent; less than this is counted, but not shown
const n4 = (v) => (v == null || !isFinite(v) ? null : +(+v).toPrecision(4)),
  short = (s) =>
    String(s ?? '')
      .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2028-\u202e\u2060-\u2069\ufeff]/g, '')
      .slice(0, 40)
      .trim();

// The coin itself on Solana: how many there are now. (PublicNode answers this one, not "getTokenSupply".)
export const readMint = (b64) => {
  const d = Buffer.from(b64 || '', 'base64');
  if (d.length < 82 || d[45] !== 1 || d[44] > 18) return null;
  return { supply: Number(d.readBigUInt64LE(36)) / 10 ** d[44], decimals: d[44] };
};
// How the locked part gets smaller over time: [[seconds, percent still closed, percent of that by the creator], ...]. A part that opens at one moment is two points at the same time.
export const steps = (locks, t, supply, mine = () => false, most = 28) => {
  const of = (l, x) => (l.reduce((a, l) => a + closed(l, x), 0) / supply) * 100,
    own = locks.filter(mine),
    left = (x) => of(locks, x),
    at = new Set();
  if (!locks.length || !supply) return [];
  for (const l of [...locks].sort((a, b) => b.total - a.total).slice(0, 400)) {
    for (const x of [l.cliff, l.end]) if (x > t) at.add(x);
    if (!(l.period > 0) || l.end <= t) continue;
    // the moments at which this one really opens a part, at most a few of them
    const a = Math.max(0, Math.ceil((t - l.cliff) / l.period)),
      n = Math.round((l.end - l.cliff) / l.period) - a,
      k = Math.min(n, locks.length < 5 ? 16 : 8);
    for (let i = 0; i < k; i++) {
      const x = l.cliff + (a + Math.round((n * i) / k)) * l.period;
      if (x > t) at.add(x);
    }
  }
  const all = left(t),
    out = [[Math.round(t), all]],
    times = [...at].sort((a, b) => a - b),
    end = times.at(-1),
    small = all / most;
  let had = all;
  for (const x of times) {
    const before = left(x - 1),
      after = left(x);
    if (Math.abs(had - after) < small && x !== end) continue;
    if (before - after > small / 2 || (x === end && before > 0)) out.push([x, before]);
    out.push([x, after]);
    had = after;
  }
  return out.map(([x, v], i) => [x, n4(Math.max(0, v)), n4(of(own, out[i + 1]?.[0] === x ? x - 1 : x))]);
};
// Everything the page needs to know about one coin, from its locks as they lie on Solana.
export const boil = (locks, t, { supply, creator, decimals = 6 }) => {
  const unit = 10 ** decimals,
    open = locks.filter((l) => l && !l.stopped && closed(l, t) > 0),
    raw = supply * unit,
    amount = (l, f = () => true) => l.filter(f).reduce((a, x) => a + closed(x, t), 0) / unit,
    pct = (n) => (supply ? n4((n / supply) * 100) : null);
  if (!supply || amount(open) > supply * 1.001) return { fixed: null, early: null };
  const firm = open.filter((l) => !l.early),
    soft = open.filter((l) => l.early),
    mine = (l) => !!creator && (l.by === creator || l.to === creator);
  const one = (l) => {
    if (!l.length) return null;
    const n = amount(l),
      all = n * unit,
      st = steps(l, t, raw, mine),
      end = Math.max(...l.map((x) => x.end)),
      left = (s) => l.reduce((a, x) => a + closed(x, s), 0);
    const when = (rest) => {
      let a = Math.floor(t),
        b = Math.ceil(end);
      while (b - a > 1) {
        const m = Math.floor((a + b) / 2);
        if (left(m) <= rest) b = m;
        else a = m;
      }
      return b;
    };
    const first = Math.min(
      ...l.map((x) =>
        x.cliff > t
          ? x.cliff
          : x.period > 0
            ? Math.min(x.end, x.cliff + (Math.floor((t - x.cliff) / x.period) + 1) * x.period)
            : x.end,
      ),
    );
    // until when: the moment from which less than a hundredth is left. One forgotten lock until the year 4878 is not "locked until 4878".
    const most = when(all * 0.01),
      last = when(0);
    // the next big part that opens at one moment; what trickles out every day or every second has no such moment
    let next = null,
      jumps = 0;
    for (let i = 1; i < st.length; i++)
      if (st[i][0] === st[i - 1][0]) {
        const d = st[i - 1][1] - st[i][1];
        if (d > st[0][1] * 0.017) {
          jumps += d;
          next ||= [st[i][0], d];
        }
      }
    return {
      coins: Math.floor(n),
      pct: pct(n),
      own: Math.floor(amount(l, mine)),
      ownPct: pct(amount(l, mine)),
      count: l.length,
      first: first * 1000,
      next: next && next[0] * 1000,
      nextPct: next && n4(next[1]),
      drip: most - first > 86400 && jumps < st[0][1] / 2,
      until: most * 1000,
      last: last * 1000,
      where: [...new Set(l.map((x) => x.at))],
      steps: st,
    };
  };
  return { fixed: one(firm), early: one(soft) };
};

export async function create(ctx) {
  const { db, log, engine, settings, mods } = ctx,
    now = ctx.now || Date.now,
    pace = ctx.vaultPace ?? 12e3,
    hurry = ctx.vaultPace ?? 5e3,
    urls = settings.rpc || [],
    MOST = 500;
  db.exec('CREATE TABLE IF NOT EXISTS va_coins(mint TEXT PRIMARY KEY, at INTEGER NOT NULL, j TEXT)');
  const Q = {
    all: db.prepare('SELECT mint, at, j FROM va_coins ORDER BY at DESC LIMIT 900'),
    put: db.prepare(
      'INSERT INTO va_coins(mint, at, j) VALUES(?,?,?) ON CONFLICT(mint) DO UPDATE SET at=excluded.at, j=excluded.j',
    ),
    old: db.prepare('DELETE FROM va_coins WHERE at<?'),
    many: db.prepare('DELETE FROM va_coins WHERE mint NOT IN (SELECT mint FROM va_coins ORDER BY at DESC LIMIT 900)'),
  };
  const seen = new Map(),
    face = new Map(),
    bad = new Map();
  let wanted = [],
    wait = hurry,
    timer,
    stopped = false,
    tookMs = 0,
    looks = 0,
    asked = 0,
    refused = 0,
    told = 0,
    full = false,
    last = 0,
    text = null,
    made = 0,
    making = null;
  for (const r of Q.all.all())
    try {
      seen.set(r.mint, { at: r.at, ...(r.j ? JSON.parse(r.j) : {}) });
    } catch {}

  // one try and no more: whoever is waiting on a coin's page is more important
  const from = async (url, method, params) => {
    if (!url) throw new Error('nobody to ask');
    asked++;
    const r = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
      signal: AbortSignal.timeout(12e3),
    });
    if (+r.headers.get('content-length') > 4e6) {
      await r.body?.cancel();
      throw Object.assign(new Error('too many locks'), { skip: true });
    }
    const s = await r.text();
    if (s.length > 4e6) throw Object.assign(new Error('too many locks'), { skip: true });
    const o = JSON.parse(s);
    if (o.error) throw new Error(o.error.message || 'rpc');
    return o.result;
  };
  // only some servers give out lists of locks; the small question about the supply may go to the other one when the first is busy
  const lists = urls.find((u) => !/publicnode/.test(u)),
    ask =
      ctx.askVault ||
      ((method, params) =>
        method === 'getProgramAccounts' || urls[0] === lists
          ? from(lists, method, params)
          : from(urls[0], method, params).catch((e) => {
              if (e.skip || !lists) throw e;
              return from(lists, method, params);
            }));
  const find = async (program, offset, mint, length, read) =>
    (
      await ask('getProgramAccounts', [
        program,
        {
          encoding: 'base64',
          commitment: 'confirmed',
          dataSlice: { offset: 0, length },
          filters: [{ memcmp: { offset, bytes: mint } }],
        },
      ])
    )
      .map((a) => {
        try {
          const x = read(Buffer.from(a.account.data[0], 'base64'));
          return x?.mint === mint ? x : null;
        } catch {
          return null;
        }
      })
      .filter(Boolean);
  const look = async (mint) => {
    const c = face.get(mint) || (await engine.coin(mint));
    if (!c) throw Object.assign(new Error('not known'), { skip: true });
    const s = readMint(
      (
        await ask('getAccountInfo', [
          mint,
          { encoding: 'base64', commitment: 'confirmed', dataSlice: { offset: 0, length: 82 } },
        ])
      )?.value?.data?.[0],
    );
    if (!s) throw Object.assign(new Error('not a coin'), { skip: true });
    const { supply } = s;
    const locks = [...(await find(STREAM, 177, mint, 465, readStream)), ...(await find(JUP, 40, mint, 208, readJup))],
      t = now() / 1000,
      o = { supply, creator: c.creator, decimals: s.decimals },
      gone = MADE - supply;
    const burned =
        s.decimals === 6 && supply > 0 && gone >= 1 ? { coins: Math.floor(gone), pct: n4((gone / MADE) * 100) } : null,
      v = { at: now(), burned, ...boil(locks, t, o) };
    // the coin's own page gets the same answer, so it does not have to ask again
    mods.locks?.learn?.(mint, { burned, locked: sum(locks, t, o), at: v.at });
    return v;
  };
  const keep = (mint, v) => {
    const was = seen.get(mint);
    if ((was?.fixed && v.fixed && v.fixed.coins > was.fixed.coins) || (was && !was.fixed && v.fixed)) v.quick = true;
    seen.delete(mint); // somebody is locking right now: look again soon
    seen.set(mint, v.fixed || v.early ? v : { at: v.at });
    while (seen.size > 900) seen.delete(seen.keys().next().value);
    Q.put.run(
      mint,
      v.at,
      v.fixed || v.early ? JSON.stringify({ burned: v.burned, fixed: v.fixed, early: v.early, quick: v.quick }) : null,
    );
  };

  // Who gets looked at: the bonded coins with the most value and the most trading, every coin launched here, our own, and those where we found something before.
  const choose = async () => {
    const [a, b] = await Promise.all(
        ['mcap', 'vol24h'].map((sort) => engine.board({ list: 'top', sort, limit: 200, chain: 'sol' })),
      ),
      out = new Map();
    const add = (c) => {
      if (c && !isEvm(c.mint) && (!c.chain || c.chain === 'sol')) out.set(c.mint, c);
    };
    for (let i = 0; i < 200; i++) for (const c of [a[i], b[i]]) if (c?.dex) add(c);
    const more = [
      settings.coin,
      ...(mods.launch?.made?.(60) || []),
      ...[...seen].filter(([, v]) => (v.fixed || v.early) && now() - v.at < 2 * DAY).map((x) => x[0]),
    ].filter((m) => isCoin(m) && !out.has(m));
    let n = 6;
    for (const m of more) {
      const c = engine.peek?.(m) || face.get(m) || (n-- > 0 ? await engine.coin(m).catch(() => null) : null);
      add(c);
    }
    const l = [...out.values()].slice(0, MOST);
    for (const k of face.keys()) if (!out.has(k)) face.delete(k);
    for (const c of l) face.set(c.mint, c);
    wanted = l.map((c) => c.mint);
    // our own and the ones launched here do not wait behind the big ones the first time
    const early = new Set([settings.coin, ...(mods.launch?.made?.(60) || [])]);
    wanted.sort((x, y) => early.has(y) - early.has(x));
    text = null;
  };
  const due = () => {
    const t = now();
    let best = null,
      most = 0;
    for (const m of wanted) if (seen.get(m)?.quick && t - seen.get(m).at > 5 * 60e3 && (bad.get(m) || 0) <= t) return m; // before the ones never seen
    for (const m of wanted) {
      if ((bad.get(m) || 0) > t) continue;
      const v = seen.get(m);
      if (!v) return m;
      const w = (t - v.at) / (v.quick ? 5 * 60e3 : v.fixed || v.early ? 30 * 60e3 : 3 * 3600e3);
      if (w > 1 && w > most) {
        best = m;
        most = w;
      }
    }
    return best;
  };
  let chosen = 0;
  const step = async () => {
    try {
      if (now() - chosen > 60e3) {
        chosen = now();
        await choose();
      }
      const mint = mods.locks?.idle?.() ? due() : null;
      if (mint)
        try {
          const t = now();
          keep(mint, await look(mint));
          tookMs += now() - t;
          looks++;
          last = now();
          if (!full && wanted.every((m) => seen.has(m) || bad.has(m))) {
            full = true;
            log('locked: every coin read once', JSON.stringify(stats()));
          }
          wait = Math.max(wanted.every((m) => seen.has(m) || bad.has(m)) ? pace : hurry, wait * 0.7);
          text = null;
        } catch (e) {
          bad.set(mint, now() + (e.skip ? DAY : 10 * 60e3));
          if (bad.size > 900) bad.delete(bad.keys().next().value);
          if (!e.skip) {
            refused++;
            if (now() - told > 600e3) {
              told = now();
              log('locked: Solana says no,', e.message, JSON.stringify({ asked, refused }));
            }
            wait = Math.min(Math.max(5 * 60e3, pace), Math.max(wait, 1) * 2);
          }
        }
    } catch (e) {
      if (!stopped) log('locked', e.message);
    }
    if (!stopped) {
      timer = setTimeout(step, wait);
      timer.unref?.();
    }
  };

  const row = (c) => {
    const v = seen.get(c.mint),
      d = { ...c, links: { ...c.links } };
    for (const m of Object.values(mods)) m.decorate?.(d);
    if (d.hidden) return null;
    return {
      mint: d.mint,
      symbol: short(d.symbol),
      name: short(d.name),
      img: d.img,
      mcap: n4(d.mcap),
      burned: v.burned?.pct >= 0.01 ? v.burned : null,
      fixed: v.fixed,
      early: v.early,
      at: v.at,
      own: d.mint === settings.coin || undefined,
    };
  };
  const answer = async () => {
    const t = now(),
      done = wanted.filter((m) => seen.has(m)),
      l = done
        .filter((m) => seen.get(m).fixed || seen.get(m).early)
        .map((m) => row(engine.peek?.(m) || face.get(m)))
        .filter(Boolean);
    // numbers are only as old as the last look; what opened in the meantime does not count any more
    for (const r of l) for (const k of ['fixed', 'early']) if (r[k] && r[k].last <= t) r[k] = null;
    const rows = l
        .filter((r) => r.fixed?.pct >= SMALL)
        .sort((a, b) => b.fixed.pct - a.fixed.pct || b.fixed.coins - a.fixed.coins),
      soft = l.filter((r) => r.early?.pct >= SMALL).sort((a, b) => b.early.pct - a.early.pct);
    return JSON.stringify({
      now: t,
      checked: done.length,
      of: wanted.length,
      some: l.filter((r) => r.fixed || r.early).length,
      small: SMALL,
      oldest: done.length ? Math.min(...done.map((m) => seen.get(m).at)) : null,
      last: last || (done.length ? Math.max(...done.map((m) => seen.get(m).at)) : null),
      rows: rows.slice(0, 80).map((r) => ({ ...r, early: undefined })),
      early: soft.slice(0, 30).map((r) => ({ ...r, fixed: undefined })),
    });
  };
  const get = async () => {
    if (text && now() - made < 10e3) return text;
    return (making ||= answer()
      .then((s) => {
        made = now();
        return (text = s);
      })
      .finally(() => {
        making = null;
      }));
  };
  const stats = () => ({
    wanted: wanted.length,
    seen: seen.size,
    looks,
    asked,
    refused,
    wait: Math.round(wait),
    lookMs: looks ? Math.round(tookMs / looks) : 0,
  });
  timer = setTimeout(step, ctx.vaultStart ?? 6e3);
  timer.unref?.();
  const tidy = setInterval(() => {
    Q.old.run(now() - 7 * DAY);
    Q.many.run();
    log('locked', JSON.stringify(stats()));
  }, 3600e3);
  tidy.unref?.();
  return {
    get,
    step,
    choose,
    stats,
    stop: () => {
      stopped = true;
      clearTimeout(timer);
      clearInterval(tidy);
    },
    routes: [
      {
        method: 'GET',
        path: '/api/locked',
        limit: [60, 60],
        handler: async (q, s) => {
          const t = await get();
          s.writeHead(200, {
            ...ctx.http.HEAD,
            'content-type': 'application/json; charset=utf-8',
            'cache-control': 'no-store',
          });
          s.end(t);
        },
      },
    ],
  };
}
