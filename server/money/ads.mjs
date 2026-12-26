// The order book: the two ad places by the hour, and dexes opened before the bond. Knows nothing about Solana: it holds hours, prices, orders and who paid.
import { createHash, randomBytes } from 'node:crypto';
import { cleanText, sameVisitor } from './pay.mjs';
export const HOUR = 3_600_000,
  PLACES = ['board', 'dex'],
  AHEAD = 48;
export const OPENS = 'opens'; // the other product: a coin's dex opens before the bond
export const HOLD = 20 * 60_000,
  GRACE = 3 * 60_000; // a payment made in the last second still has to become final
const LEAD = 10 * 60_000,
  MAX_COIN = 12,
  MAX_HELD = 12,
  OPEN_EACH = 2,
  STRIKES = 3,
  REST = 6 * HOUR,
  LATE_OK = 2 * HOUR,
  MAX_OPEN = 200;
export const DEAL = { priceSol: 0.05, lengths: [1, 3, 6, 12] };

export function adBook({ db, deal = {}, clock = Date.now, makeRef, fail, half = false }) {
  // half: half of a dex payment buys that coin
  const { priceSol, lengths } = { ...DEAL, ...deal },
    each = Math.round(priceSol * 1e9),
    salt = randomBytes(16);
  db.exec(`CREATE TABLE IF NOT EXISTS money_orders(id TEXT PRIMARY KEY, practice INTEGER NOT NULL, place TEXT NOT NULL, hour INTEGER NOT NULL, hours INTEGER NOT NULL, mint TEXT NOT NULL, symbol TEXT, text TEXT NOT NULL,
      lamports INTEGER NOT NULL, ref TEXT UNIQUE NOT NULL, visitor TEXT, made INTEGER NOT NULL, until INTEGER NOT NULL, state TEXT NOT NULL, sent TEXT, sig TEXT, payer TEXT, paid INTEGER, pulled INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS money_slots(practice INTEGER NOT NULL, place TEXT NOT NULL, hour INTEGER NOT NULL, id TEXT NOT NULL, PRIMARY KEY(practice, place, hour)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS money_sigs(sig TEXT PRIMARY KEY, id TEXT NOT NULL, why TEXT NOT NULL, lamports INTEGER NOT NULL, payer TEXT, t INTEGER NOT NULL, open INTEGER NOT NULL, done TEXT, back TEXT, last INTEGER);
    CREATE TABLE IF NOT EXISTS money_dex(practice INTEGER NOT NULL, mint TEXT NOT NULL, t INTEGER NOT NULL, id TEXT NOT NULL, PRIMARY KEY(practice, mint)) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS money_buys(id TEXT PRIMARY KEY, mint TEXT NOT NULL, paysig TEXT NOT NULL, lamports INTEGER NOT NULL, state TEXT NOT NULL, t INTEGER NOT NULL, until INTEGER NOT NULL, due INTEGER NOT NULL, tries INTEGER NOT NULL DEFAULT 0, sig TEXT, last INTEGER, coins TEXT, spent INTEGER, why TEXT, at INTEGER);
    CREATE INDEX IF NOT EXISTS money_by_state ON money_orders(state, until);`);
  if (!db.prepare("SELECT 1 FROM pragma_table_info('money_sigs') WHERE name='last'").get())
    db.exec('ALTER TABLE money_sigs ADD COLUMN last INTEGER');
  db.exec(
    "UPDATE money_sigs SET done='please check' WHERE done='sending'; UPDATE money_buys SET state='please check' WHERE state='sending'",
  ); // the server stopped while it was sending something
  const q = Object.fromEntries(
    Object.entries({
      get: 'SELECT * FROM money_orders WHERE id=?',
      slot: 'SELECT id FROM money_slots WHERE practice=? AND place=? AND hour=?',
      take: 'INSERT INTO money_slots(practice,place,hour,id) VALUES(?,?,?,?)',
      free: 'DELETE FROM money_slots WHERE id=?',
      add: 'INSERT INTO money_orders(id,practice,place,hour,hours,mint,symbol,text,lamports,ref,visitor,made,until,state) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?)',
      state: 'UPDATE money_orders SET state=? WHERE id=?',
      paid: "UPDATE money_orders SET state='paid', sig=?, payer=?, paid=? WHERE id=?",
      stale: "SELECT id FROM money_orders WHERE state='waiting' AND until+?<?",
      watch: "SELECT * FROM money_orders WHERE practice=0 AND made>? AND (state='waiting' OR until>?)",
      openBy: "SELECT count(*) n FROM money_orders WHERE visitor=? AND state='waiting' AND (place='opens')=?",
      missed: "SELECT count(*) n FROM money_orders WHERE visitor=? AND state='expired' AND made>? AND place<>'opens'",
      openAll: "SELECT count(*) n FROM money_orders WHERE state='waiting' AND place='opens'",
      held: "SELECT coalesce(sum(hours),0) n FROM money_orders WHERE practice=? AND place=? AND state='waiting'",
      coin: "SELECT coalesce(sum(hours),0) n FROM money_orders WHERE practice=? AND place=? AND mint=? AND state IN('waiting','paid') AND hour+hours>?",
      range:
        'SELECT s.hour, o.state FROM money_slots s JOIN money_orders o USING(id) WHERE s.practice=? AND s.place=? AND s.hour>=? AND s.hour<?',
      run: "SELECT * FROM money_orders WHERE practice=? AND place=? AND state='paid' AND pulled=0 AND hour<=? AND hour+hours>?",
      sigGet: 'SELECT * FROM money_sigs WHERE sig=?',
      sigAdd: 'INSERT INTO money_sigs(sig,id,why,lamports,payer,t,open) VALUES(?,?,?,?,?,?,?)',
      odd: "SELECT s.*, o.place, o.hour, o.hours, o.mint, o.symbol, o.text FROM money_sigs s JOIN money_orders o USING(id) WHERE s.open=1 OR s.done IN('sending','please check') ORDER BY s.t DESC LIMIT 200",
      settle: 'UPDATE money_sigs SET open=?, done=?, back=? WHERE sig=?',
      claim: "UPDATE money_sigs SET open=0, done='sending', back=NULL, last=NULL WHERE sig=? AND open=1",
      signed: "UPDATE money_sigs SET back=?, last=? WHERE sig=? AND done='sending'",
      loose: "SELECT * FROM money_sigs WHERE done='please check'",
      sold: "SELECT count(*) n, coalesce(sum(hours),0) h, coalesce(sum(lamports),0) l FROM money_orders WHERE practice=0 AND state='paid' AND (place='opens')=?",
      list: "SELECT * FROM money_orders WHERE practice=0 AND state='paid' AND (place='opens')=? ORDER BY paid DESC LIMIT ?",
      all: "SELECT * FROM money_orders WHERE practice=0 AND state='paid' AND place<>'opens' AND hour+hours>? ORDER BY hour",
      keptAds:
        "SELECT coalesce(sum(lamports),0) n FROM money_orders WHERE practice=0 AND state='paid' AND hour+hours>?",
      keptOdd: "SELECT coalesce(sum(lamports),0) n FROM money_sigs WHERE open=1 OR done IN('sending','please check')",
      unpaid: "SELECT coalesce(sum(lamports),0) n FROM money_orders WHERE practice=0 AND state='waiting'",
      pull: 'UPDATE money_orders SET pulled=1 WHERE id=?',
      unsent: 'UPDATE money_orders SET sent=NULL WHERE id=?',
      dexGet: 'SELECT * FROM money_dex WHERE practice=? AND mint=?',
      dexAdd: 'INSERT INTO money_dex(practice,mint,t,id) VALUES(?,?,?,?)',
      dexAll: 'SELECT mint, t FROM money_dex WHERE practice=? ORDER BY t DESC',
      buyAdd: "INSERT INTO money_buys(id,mint,paysig,lamports,state,t,until,due) VALUES(?,?,?,?,'waiting',?,?,?)",
      buyGet: 'SELECT * FROM money_buys WHERE id=?',
      buyOf: 'SELECT * FROM money_buys WHERE mint=?',
      buyDue: "SELECT * FROM money_buys WHERE state='waiting' AND (due<=? OR until<=?) ORDER BY due LIMIT 5",
      buyLoose: "SELECT * FROM money_buys WHERE state='please check'",
      buyWait: "UPDATE money_buys SET state='waiting', why=?, due=? WHERE id=?",
      buyClaim:
        "UPDATE money_buys SET state='sending', sig=NULL, last=NULL, coins=?, spent=?, tries=tries+1 WHERE id=? AND state='waiting'",
      buySigned: "UPDATE money_buys SET sig=?, last=? WHERE id=? AND state='sending'",
      buySet: 'UPDATE money_buys SET state=?, why=?, at=? WHERE id=?',
      buyKept: "SELECT coalesce(sum(lamports),0) n FROM money_buys WHERE state IN('waiting','sending','please check')",
      buySum: "SELECT count(*) n, coalesce(sum(spent),0) l FROM money_buys WHERE state='bought'",
      buyList: "SELECT * FROM money_buys WHERE state='bought' ORDER BY at DESC LIMIT 20",
      dexWipe: 'DELETE FROM money_dex WHERE practice=1 AND t<?',
      wipe: "DELETE FROM money_orders WHERE (practice=1 AND made<?) OR (state='expired' AND made<? AND id NOT IN(SELECT id FROM money_sigs))",
    }).map(([k, s]) => [k, db.prepare(s)]),
  );
  const all = (f) => {
    db.exec('BEGIN IMMEDIATE');
    try {
      const r = f();
      db.exec('COMMIT');
      return r;
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  };
  /** Written so that even a power cut does not forget it. */
  const onDisk = (f) => {
    const { synchronous: was } = db.prepare('PRAGMA synchronous').get();
    db.exec('PRAGMA synchronous=FULL');
    try {
      return f();
    } finally {
      db.exec('PRAGMA synchronous=' + Number(was));
    }
  };
  const hourNow = () => Math.floor(clock() / HOUR),
    visitor = (ip) => createHash('sha256').update(salt).update(sameVisitor(ip)).digest('base64url').slice(0, 16);
  const first = () => Math.ceil((clock() + LEAD) / HOUR);

  /** Orders nobody paid give their hours back. */
  function sweep() {
    const now = clock();
    for (const { id } of q.stale.all(GRACE, now))
      all(() => {
        q.state.run('expired', id);
        q.free.run(id);
      });
    q.wipe.run(now - 2 * 24 * HOUR, now - 14 * 24 * HOUR);
    q.dexWipe.run(now - 2 * 24 * HOUR);
  }
  function hours(practice) {
    const from = first(),
      to = from + AHEAD;
    return Object.fromEntries(
      PLACES.map((p) => {
        const got = new Map(
          q.range.all(practice ? 1 : 0, p, from, to).map((r) => [r.hour, r.state === 'paid' ? 'sold' : 'held']),
        );
        return [
          p,
          Array.from({ length: AHEAD }, (_, i) => ({ start: (from + i) * HOUR, is: got.get(from + i) || 'free' })),
        ];
      }),
    );
  }
  function order({ practice = false, place, start, length, coin, text, ip }) {
    sweep();
    const now = clock(),
      pr = practice ? 1 : 0,
      hour = start / HOUR;
    if (!PLACES.includes(place)) throw fail(400, 'Choose a place first.');
    if (!lengths.includes(length)) throw fail(400, 'Choose how long it should run.');
    if (!Number.isInteger(hour) || hour < first() || hour + length > first() + AHEAD)
      throw fail(400, 'That hour cannot be booked any more. Choose another one.');
    if (!coin?.mint || coin.hidden) throw fail(400, 'This coin cannot be advertised.');
    const t = cleanText(text);
    if (t.error) throw fail(400, t.error);
    const who = visitor(ip);
    if (q.openBy.get(who, 0).n >= OPEN_EACH)
      throw fail(429, 'You have two open orders already. Pay one or let it run out.');
    if (q.missed.get(who, now - REST).n >= STRIKES)
      throw fail(429, 'Three orders were not paid. Please come back in a few hours.');
    if (q.held.get(pr, place).n + length > MAX_HELD)
      throw fail(429, 'Many people are ordering right now. Try again in a few minutes.');
    if (q.coin.get(pr, place, coin.mint, hourNow()).n + length > MAX_COIN)
      throw fail(400, `One coin gets at most ${MAX_COIN} hours at a time in one place.`);
    const id = randomBytes(15).toString('base64url'),
      ref = makeRef(),
      until = Math.min(now + HOLD, start);
    try {
      all(() => {
        for (let i = 0; i < length; i++) q.take.run(pr, place, hour + i, id);
        q.add.run(
          id,
          pr,
          place,
          hour,
          length,
          coin.mint,
          String(coin.symbol || '').slice(0, 32),
          t.text,
          each * length,
          ref,
          who,
          now,
          until,
          'waiting',
        );
      });
    } catch (e) {
      if (/UNIQUE|constraint/i.test(e.message))
        throw fail(409, 'Somebody else just took one of these hours. Choose another one.');
      throw e;
    }
    return q.get.get(id);
  }
  /** Opening a dex before the bond. Nothing is held: many people may have an open order for the same coin, the first payment counts. */
  function opens({ practice = false, coin, lamports, ip }) {
    sweep();
    const now = clock(),
      pr = practice ? 1 : 0,
      who = visitor(ip);
    if (q.dexGet.get(pr, coin.mint)) throw fail(409, 'Its dex is open already. Somebody paid for it.');
    if (q.openBy.get(who, 1).n >= OPEN_EACH)
      throw fail(429, 'You have two open orders already. Pay one or let it run out.');
    if (q.openAll.get().n >= MAX_OPEN)
      throw fail(429, 'Many people are ordering right now. Try again in a few minutes.');
    const id = randomBytes(15).toString('base64url');
    q.add.run(
      id,
      pr,
      OPENS,
      0,
      0,
      coin.mint,
      String(coin.symbol || '').slice(0, 32),
      '',
      lamports,
      makeRef(),
      who,
      now,
      now + HOLD,
      'waiting',
    );
    return q.get.get(id);
  }
  /** One payment has been checked. Every signature counts once, for one order. Gives back what became of it.
   *  `coin` = how the coin stands now (only for opening a dex): { dex, dexAt, hidden }. */
  function payment(id, sig, v, coin) {
    return all(() => {
      const had = q.sigGet.get(sig);
      if (had) return had.id === id ? had.why : 'used';
      const o = q.get.get(id);
      if (!o) return 'unknown';
      const put = (why, open) => {
        q.sigAdd.run(sig, id, why, v.got, v.from, v.time * 1000, open ? 1 : 0);
        return why;
      };
      if (!v.got) {
        if (o.sent === sig) q.unsent.run(id);
        return put(v.why, false);
      } // named the order but brought no money: it can be paid again
      if (o.state === 'paid') return put('double', true);
      if (!v.ok && v.why !== 'late') return put(v.why, true); // too little
      if (o.place === OPENS) {
        const off = (why) => {
          q.state.run('closed', id);
          return put(why, true);
        };
        if (v.why === 'late' && v.time * 1000 > o.until + LATE_OK) return put('late', true); // a little late is fine, days later the price is another one
        if (coin.hidden) return off('hidden');
        if (q.dexGet.get(o.practice, o.mint)) return off('taken');
        // It bonded in the same second or before: the dex was free already, so the money is not ours. Paid before the bond counts for good.
        if (coin.dex && !(coin.dexAt >= (v.time + 1) * 1000)) return off('bonded');
        q.dexAdd.run(o.practice, o.mint, v.time * 1000, id);
        if (half && !o.practice)
          q.buyAdd.run(
            id,
            o.mint,
            sig,
            Math.floor(o.lamports / 2),
            v.time * 1000,
            clock() + HOUR,
            clock() + 3000 + Math.random() * 20_000,
          );
        q.paid.run(sig, v.from, v.time * 1000, id);
        return put('paid', false);
      }
      // Late, or the hours were already given back: it still runs if they are free and have not begun.
      if (o.state === 'expired' || v.why === 'late') {
        if (o.hour * HOUR <= clock()) return put('late', true);
        for (let i = 0; i < o.hours; i++) {
          const s = q.slot.get(o.practice, o.place, o.hour + i);
          if (s && s.id !== id) return put('late', true);
        }
        for (let i = 0; i < o.hours; i++)
          if (!q.slot.get(o.practice, o.place, o.hour + i)) q.take.run(o.practice, o.place, o.hour + i, id);
      }
      q.paid.run(sig, v.from, v.time * 1000, id);
      return put('paid', false);
    });
  }
  /** The one purchase of the coin that goes with each opened dex. */
  const buys = {
    get: (id) => q.buyGet.get(id),
    of: (mint) => q.buyOf.get(mint),
    waiting: (now) => q.buyDue.all(now, now),
    loose: () => q.buyLoose.all(),
    sum: () => q.buySum.get(),
    list: () => q.buyList.all(),
    wait: (id, why, due) => q.buyWait.run(why, Math.round(due), id),
    set: (id, state, why) => q.buySet.run(state, why, clock(), id),
    claim: (id, coins, spent) => q.buyClaim.run(String(coins), Number(spent), id).changes === 1,
    signed: (id, sig, last) =>
      onDisk(() => {
        if (q.buySigned.run(sig, last, id).changes !== 1) throw new Error('not claimed');
      }),
  };
  const running = (place, practice) => q.run.get(practice ? 1 : 0, place, hourNow(), hourNow());
  /** Practice only: play money, no signature. The hours are its own, never the real ones. */
  function play(id) {
    const o = q.get.get(id);
    if (!o?.practice || o.state !== 'waiting' || clock() > o.until) return false;
    if (o.place === OPENS) {
      if (q.dexGet.get(1, o.mint)) return false;
      q.dexAdd.run(1, o.mint, clock(), id);
    }
    q.paid.run(null, 'practice', clock(), id);
    return true;
  }
  return {
    each,
    lengths,
    priceSol,
    sweep,
    hours,
    order,
    opens,
    opened: (practice) => q.dexAll.all(practice ? 1 : 0),
    payment,
    running,
    play,
    get: (id) => q.get.get(id),
    watch: (back) => q.watch.all(clock() - back, clock() - back),
    seen: (sig) => q.sigGet.get(sig),
    sent: (id, sig) => db.prepare('UPDATE money_orders SET sent=? WHERE id=?').run(sig, id),
    odd: () => q.odd.all(),
    settle: (sig, open, done, back = null) => q.settle.run(open ? 1 : 0, done, back, sig),
    pull: (id) => q.pull.run(id).changes > 0,
    sold: (dex = false) => q.sold.get(dex ? 1 : 0),
    list: (dex = false, n = 20) => q.list.all(dex ? 1 : 0, n),
    coming: () => q.all.all(hourNow()),
    // Sending back: closed first, in one step, so that a second click finds nothing to do. Then the signature is on the disk before it goes out.
    claim: (sig) => q.claim.run(sig).changes === 1,
    loose: () => q.loose.all(),
    signed: (sig, back, last) =>
      onDisk(() => {
        if (q.signed.run(back, last, sig).changes !== 1) throw new Error('not claimed');
      }),
    buys,
    /** What people may be paying right now. */
    unpaid: () => BigInt(q.unpaid.get().n),
    /** Money that is not to be spent yet: ads that have not run to their end, payments the owner still has to decide on, what is on its way back, and purchases still to come. */
    kept: () => BigInt(q.keptAds.get(hourNow()).n) + BigInt(q.keptOdd.get().n) + BigInt(q.buyKept.get().n),
  };
}
