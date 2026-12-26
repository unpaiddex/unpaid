// X-ray, the data side: who bought a coin first. One small list per coin, at most 30 wallets, written while the coin is born.
// Both engines use it (server/engine for Solana, server/chains for the others). Coins are counted whole, times in seconds.
// Bought = until a wallet sells for the first time. Somebody who buys and sells the same coins ten times has not bought ten times as much.
export const MAX = 30,
  N = 6; // numbers of one wallet, all in one row: time, blocks after the launch, coins bought, dollars paid for them (-1: not known), what it should have by the trades we saw, has it sold
const r3 = (v) => Math.round(v * 1e3) / 1e3;
const flat = (w) => Buffer.from(w, 'latin1').toString('latin1'); // an address straight from the decoder is a chain of 44 little pieces in memory; one plain copy makes 3000 full lists 12 MB instead of 33

// Coins that are sold and bought again must never be counted twice: `top` is the most these wallets held together at one moment, `b0` what was bought in the launch block.
/** s = the block the coin was made in. all = how many coins were made: what somebody bought is a share of those, not of the ones left after burning. end = nobody new is added any more. read = read from the chain afterwards, not seen live. */
export const begin = (s, all = 1e9) => ({
  s,
  all,
  w: [],
  n: [],
  end: false,
  read: false,
  at: 0,
  top: 0,
  b0: 0,
  dirty: true,
});
const peak = (x) => {
  let t = 0;
  for (let k = 4; k < x.n.length; k += N) t += x.n[k];
  if (t > x.top) x.top = t;
  return (x.dirty = true);
};

/** One trade. Gives back true when it changed the list. late = it happened before the list was closed, we only heard of it afterwards. */
export const note = (x, who, buy, t, block, coins, usd, late) => {
  if (!x || x.read || !(coins > 0) || !who) return false;
  const i = x.w.indexOf(who);
  if (buy && block <= x.s && (i >= 0 || !x.end)) x.b0 += coins;
  if (i >= 0) {
    const k = i * N,
      n = x.n;
    if (!buy) {
      n[k + 4] = Math.max(0, n[k + 4] - coins);
      n[k + 5] = 1;
    } else {
      n[k + 4] += coins;
      if (!n[k + 5]) {
        n[k + 2] += coins;
        n[k + 3] = usd == null || n[k + 3] < 0 ? -1 : n[k + 3] + usd;
      }
    }
    return peak(x);
  }
  if (!buy || (x.end && !late)) return false;
  const d = Math.max(0, block - x.s);
  let at = x.w.length;
  while (at > 0 && x.n[(at - 1) * N + 1] > d) at--; // two lines can deliver a block late: the block decides, not the arrival
  if (at >= MAX) return false;
  x.w.splice(at, 0, flat(who));
  x.n.splice(at * N, 0, t, d, coins, usd ?? -1, coins, 0);
  if (x.w.length > MAX) {
    x.w.length = MAX;
    x.n.length = MAX * N;
  }
  return peak(x);
};
/** Something may have been missed: a list that is not full yet stays as it is, so it never leaves somebody out in the middle. */
export const stop = (x) => {
  if (x && !x.end && x.w.length < MAX) {
    x.end = x.dirty = true;
    x.endAt = Date.now();
  }
};
export const save = (x) => {
  x.at = Date.now();
  x.dirty = false;
  return JSON.stringify([x.s, x.w, x.n.map(r3), +x.end, +x.read, x.at, r3(x.top), r3(x.b0), x.all]);
};
export const load = (j) => {
  try {
    const [s, w, n, end, read, at, top, b0, all] = JSON.parse(j);
    return w.length <= MAX && n.length === w.length * N
      ? { s, all: all || 1e9, w, n, end: !!end, read: !!read, at, top: top || 0, b0: b0 || 0, dirty: false }
      : null;
  } catch {
    return null;
  }
};
export const row = (x, i) => {
  const k = i * N,
    n = x.n;
  return {
    w: x.w[i],
    t: n[k] * 1000,
    block: n[k + 1],
    got: r3(n[k + 2]),
    usd: n[k + 3] < 0 ? null : +n[k + 3].toFixed(2),
    net: r3(n[k + 4]),
    sold: x.read ? null : !!n[k + 5],
  };
};

// What both engines do when somebody opens an X-ray: take the list (or have it read), ask the chain what those wallets hold right now.
// fill(c) reads the start of a coin we did not see; it gives back a list, a word that says why not, or { more } when there is a lot to read:
// that part waits in a line of its own, so that one huge coin does not hold up all the small ones. hold(c, wallets) gives the coins of each wallet.
export const createXray = ({ open, fill, hold, supply, log, wait = 1500 }) => {
  const held = new Map(),
    busy = new Map(),
    no = new Map(),
    lines = { quick: Promise.resolve(), slow: Promise.resolve() };
  let waiting = 0;
  const turn = (l, f) => {
    const p = lines[l].then(f);
    lines[l] = p.catch(() => {});
    return p;
  };
  const read = (c) => {
    if (busy.has(c.mint)) return busy.get(c.mint);
    const n = no.get(c.mint);
    if (n?.until > Date.now()) return Promise.resolve(n.why);
    if (waiting >= 30) return Promise.resolve('busy');
    waiting++;
    const p = turn('quick', () => fill(c))
      .then((v) => (v?.more ? turn('slow', v.more) : v))
      .catch((e) => {
        log('x-ray', c.mint, e.message);
        return 'failed';
      })
      .then((v) => {
        if (typeof v === 'string') no.set(c.mint, { why: v, until: Date.now() + (v === 'failed' ? 20e3 : 10 * 60e3) });
        else if (c.x && (c.x.read ? v.w.length < c.x.w.length : v.w.length <= c.x.w.length))
          no.set(c.mint, { why: 'short', until: Date.now() + 10 * 60e3 }); // what we saw ourselves reaches further than what we could read: keep it
        else {
          v.dirty = true;
          v.readAt = Date.now();
          c.x = v;
        }
        if (no.size > 500) no.delete(no.keys().next().value);
        return v;
      })
      .finally(() => {
        busy.delete(c.mint);
        waiting--;
      });
    busy.set(c.mint, p);
    return p;
  };
  const balances = async (c, w) => {
    const h = held.get(c.mint);
    if (h && Date.now() - h.at < 15e3 && w.every((a) => h.v.has(a))) return h;
    const at = Date.now();
    let l;
    try {
      l = await hold(c, w);
    } catch (e) {
      log('x-ray, what they hold', c.mint, e.message);
      return h && Date.now() - h.at < 6e4 && w.every((a) => h.v.has(a)) ? h : null;
    }
    const v = { at, v: new Map(w.map((a, i) => [a, l[i]])) };
    if (l.supply > 0) v.v.supply = l.supply;
    held.delete(c.mint);
    held.set(c.mint, v);
    if (held.size > 200) held.delete(held.keys().next().value);
    return v;
  };
  return async (mint) => {
    const c = await open(mint);
    if (!c) return null;
    const again = c.x?.read && !c.dex && c.x.w.length < MAX && Date.now() - (c.x.readAt || c.x.at) > 3 * 60e3;
    if (fill && (!c.x || again || (c.x.end && !c.x.read && c.x.w.length < MAX))) {
      const v = await Promise.race([read(c), new Promise((r) => setTimeout(r, wait, 'reading'))]);
      if (!c.x) return { state: typeof v === 'string' ? v : 'reading' };
    }
    const x = c.x;
    if (!x) return { state: 'unseen' };
    const b = x.w.length ? await balances(c, x.w) : { at: Date.now(), v: new Map() },
      all = b?.v.supply || supply(c),
      pc = (v, of) => (of ? Math.min(100, (v / of) * 100) : null);
    if (!b && x.read) return { state: 'failed' }; // without the chain we only know what we saw them sell, and here we saw nothing
    return {
      state: 'ok',
      at: b?.at ?? null,
      chain: !!b,
      born: c.born,
      block: x.s,
      dex: !!c.dex,
      supply: all,
      made: x.all,
      max: MAX,
      open: !x.end && x.w.length < MAX,
      read: x.read,
      topPct: pc(x.top, x.all),
      samePct: pc(x.b0, x.all),
      list: x.w.map((w, i) => {
        const r = row(x, i),
          now = b ? (b.v.get(w) ?? 0) : r.net;
        delete r.net;
        return {
          ...r,
          who: w === c.creator ? 'creator' : w === c.launcher ? 'launcher' : null,
          now: r3(now),
          pct: pc(r.got, x.all),
          nowPct: pc(now, all),
        };
      }),
    };
  };
};
