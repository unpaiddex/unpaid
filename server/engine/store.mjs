// What stays on the disk: coins with a dex (and those close to it), their candles, their last trades.
export function createStore(db, log) {
  db.exec(`CREATE TABLE IF NOT EXISTS eng_coins(id INTEGER PRIMARY KEY, mint TEXT UNIQUE NOT NULL, dex INT NOT NULL, dex_at INT, sym TEXT, name TEXT, at INT NOT NULL, j TEXT NOT NULL);
  CREATE INDEX IF NOT EXISTS eng_coins_dex ON eng_coins(dex, dex_at); CREATE INDEX IF NOT EXISTS eng_coins_sym ON eng_coins(sym COLLATE NOCASE);
  CREATE TABLE IF NOT EXISTS eng_c1(id INT, t INT, o REAL, h REAL, l REAL, c REAL, v REAL, b INT, s INT, PRIMARY KEY(id,t)) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS eng_c15(id INT, t INT, o REAL, h REAL, l REAL, c REAL, v REAL, b INT, s INT, PRIMARY KEY(id,t)) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS eng_trades(id INTEGER PRIMARY KEY, j TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS eng_users(id INTEGER PRIMARY KEY, b BLOB NOT NULL);
  CREATE TABLE IF NOT EXISTS eng_first(id INTEGER PRIMARY KEY, j TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS eng_sol(t INTEGER PRIMARY KEY, usd REAL);
  CREATE TABLE IF NOT EXISTS eng_creators(creator TEXT PRIMARY KEY, coins INT, bonded INT, at INT) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS eng_pools(pool TEXT PRIMARY KEY, mint TEXT) WITHOUT ROWID;
  CREATE TABLE IF NOT EXISTS eng_kv(k TEXT PRIMARY KEY, v TEXT) WITHOUT ROWID;`);
  const q = (s) => db.prepare(s);
  const S = {
    put: q(
      'INSERT INTO eng_coins(mint,dex,dex_at,sym,name,at,j) VALUES(?,?,?,?,?,?,?) ON CONFLICT(mint) DO UPDATE SET dex=max(dex,excluded.dex),dex_at=coalesce(eng_coins.dex_at,excluded.dex_at),sym=excluded.sym,name=excluded.name,at=excluded.at,j=excluded.j RETURNING id',
    ),
    get: q('SELECT * FROM eng_coins WHERE mint=?'),
    c1: q('INSERT OR REPLACE INTO eng_c1 VALUES(?,?,?,?,?,?,?,?,?)'),
    c15: q('INSERT OR REPLACE INTO eng_c15 VALUES(?,?,?,?,?,?,?,?,?)'),
    g1: q('SELECT t,o,h,l,c,v,b,s FROM eng_c1 WHERE id=? AND t>=? AND t<? ORDER BY t'),
    g15: q('SELECT t,o,h,l,c,v,b,s FROM eng_c15 WHERE id=? AND t>=? AND t<? ORDER BY t'),
    tr: q('INSERT OR REPLACE INTO eng_trades VALUES(?,?)'),
    gtr: q('SELECT j FROM eng_trades WHERE id=?'),
    us: q('INSERT OR REPLACE INTO eng_users VALUES(?,?)'),
    gus: q('SELECT b FROM eng_users WHERE id=?'),
    fi: q('INSERT OR REPLACE INTO eng_first VALUES(?,?)'),
    gfi: q('SELECT j FROM eng_first WHERE id=?'),
    sol: q('INSERT OR REPLACE INTO eng_sol VALUES(?,?)'),
    gsol: q('SELECT t,usd FROM eng_sol WHERE t<=? ORDER BY t DESC LIMIT 1'),
    cr: q(
      'INSERT INTO eng_creators VALUES(?,?,?,?) ON CONFLICT(creator) DO UPDATE SET coins=coins+excluded.coins,bonded=bonded+excluded.bonded,at=excluded.at',
    ),
    gcr: q('SELECT coins,bonded FROM eng_creators WHERE creator=?'),
    pool: q('INSERT OR REPLACE INTO eng_pools VALUES(?,?)'),
    kv: q('INSERT OR REPLACE INTO eng_kv VALUES(?,?)'),
    gkv: q('SELECT v FROM eng_kv WHERE k=?'),
    find: q(
      "SELECT mint,j FROM eng_coins WHERE sym LIKE ? ESCAPE '\\' OR name LIKE ? ESCAPE '\\' ORDER BY dex DESC, at DESC LIMIT 40",
    ),
    recent: q('SELECT * FROM eng_coins WHERE at>=? ORDER BY at DESC LIMIT ?'),
    dexes: q('SELECT count(*) n FROM eng_coins WHERE dex=1'),
    bonded: q('SELECT count(*) n FROM eng_coins WHERE dex=1 AND dex_at>=?'),
    opened: q('SELECT * FROM eng_coins WHERE dex=1 AND dex_at IS NOT NULL ORDER BY dex_at DESC LIMIT ?'),
  };
  const all = (f) => {
    db.exec('BEGIN');
    try {
      f();
      db.exec('COMMIT');
    } catch (e) {
      db.exec('ROLLBACK');
      throw e;
    }
  };
  const size = () => {
    const a = db.prepare('PRAGMA page_count').get().page_count,
      b = db.prepare('PRAGMA page_size').get().page_size;
    return (a * b) / 1e6;
  };
  // clean-up: 1-minute candles 4 days, 15-minute candles 60 days, coins that never bonded 2 days, pool list 200 000
  const tidy = (now) => {
    const s = now / 1000;
    let d1 = 4 * 86400;
    if (size() > 700) d1 = 86400; // too full: keep less
    const some = (sql, ...a) => {
      let n,
        r = 0;
      do {
        n = db.prepare(sql).run(...a).changes;
        r++;
      } while (n >= 20000 && r < 10);
    };
    some('DELETE FROM eng_c1 WHERE (id,t) IN (SELECT id,t FROM eng_c1 WHERE t<? LIMIT 20000)', s - d1);
    some('DELETE FROM eng_c15 WHERE (id,t) IN (SELECT id,t FROM eng_c15 WHERE t<? LIMIT 20000)', s - 60 * 86400);
    for (const t of ['eng_trades', 'eng_first'])
      db.prepare(`DELETE FROM ${t} WHERE id IN (SELECT id FROM eng_coins WHERE (dex=0 AND at<?) OR at<?)`).run(
        now - 2 * 864e5,
        now - 60 * 864e5,
      );
    db.prepare('DELETE FROM eng_users WHERE id NOT IN (SELECT id FROM eng_coins WHERE at>=?)').run(now - 2 * 36e5); // only the last hour counts
    db.prepare('DELETE FROM eng_coins WHERE dex=0 AND at<?').run(now - 2 * 864e5);
    db.prepare('DELETE FROM eng_sol WHERE t<?').run(s - 90 * 86400);
    db.prepare('DELETE FROM eng_creators WHERE bonded=0 AND at<?').run(now - 14 * 864e5);
    if (db.prepare('SELECT count(*) n FROM eng_pools').get().n > 200000) db.exec("DELETE FROM eng_pools WHERE mint=''");
  };
  return { S, all, size, tidy, kv: (k, v) => (v === undefined ? S.gkv.get(k)?.v : S.kv.run(k, String(v))) };
}
