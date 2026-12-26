// A message on somebody's phone or computer the moment a coin they follow bonds: standard Web Push, no account.
// Kept: the browser's push address and the coins, nothing else, in a file of its own that no daily copy picks up. It goes when the alert is
// switched off, when the message is out, and after seven days at the latest.
// The push address comes from a stranger's browser and our server calls it, so only the push services of the browsers themselves are allowed.
import {
  createCipheriv,
  createECDH,
  createHash,
  createHmac,
  createPrivateKey,
  generateKeyPairSync,
  randomBytes,
  sign,
} from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { join } from 'node:path';
import { isCoin, plain } from '../address.mjs';
import { cleanLine } from '../info/text.mjs';

const MIN = 60e3,
  DAY = 864e5,
  b64 = (b) => Buffer.from(b).toString('base64url');
export const MAX = { coins: 10, devices: 20000, rows: 60000, newPerHour: 40, age: 7 * DAY, late: 15 * MIN, once: 60 };

/** Google, Mozilla, Apple, Microsoft. Two of them use many host names, those have to end exactly like this. */
const HOSTS = ['fcm.googleapis.com', 'updates.push.services.mozilla.com'],
  ENDS = ['.push.apple.com', '.notify.windows.com'];
export const pushUrl = (raw) => {
  if (
    typeof raw !== 'string' ||
    raw.length < 20 ||
    raw.length > 1200 ||
    !/^https:\/\/[\x21-\x7e]+$/.test(raw) ||
    raw.includes('\\')
  )
    return null;
  let u;
  try {
    u = new URL(raw);
  } catch {
    return null;
  }
  if (
    u.protocol !== 'https:' ||
    u.port ||
    u.username ||
    u.password ||
    u.hash ||
    raw.slice(8).split('/')[0] !== u.hostname ||
    u.pathname.length < 2
  )
    return null;
  const h = u.hostname;
  return HOSTS.includes(h) ||
    ENDS.some((e) => h.endsWith(e) && /^[a-z0-9-]+(\.[a-z0-9-]+)*$/.test(h.slice(0, -e.length)))
    ? u.href
    : null;
};
const bytes = (s, n) => {
  if (typeof s !== 'string' || s.length > 120 || !/^[A-Za-z0-9_-]+=*$/.test(s)) return null;
  const b = Buffer.from(s, 'base64url');
  return b.length === n ? b : null;
};
/** What a browser gives us for sending to it, checked; null when anything about it is odd. */
export const readSub = (s) => {
  const url = pushUrl(s?.endpoint),
    pub = bytes(s?.keys?.p256dh, 65),
    auth = bytes(s?.keys?.auth, 16);
  if (!url || !pub || !auth || pub[0] !== 4) return null;
  try {
    const e = createECDH('prime256v1');
    e.generateKeys();
    e.computeSecret(pub);
  } catch {
    return null;
  }
  return { url, pub: b64(pub), auth: b64(auth) };
};

const mac = (k, ...d) => {
    const h = createHmac('sha256', k);
    for (const x of d) h.update(x);
    return h.digest();
  },
  ONE = Buffer.from([1]);
/** RFC 8291 with aes128gcm. `priv` and `salt` are only given by the test, which compares with the example in the RFC. */
export const seal = (text, { pub, auth }, { priv, salt = randomBytes(16) } = {}) => {
  const to = Buffer.from(pub, 'base64url'),
    e = createECDH('prime256v1');
  priv ? e.setPrivateKey(priv) : e.generateKeys();
  const mine = e.getPublicKey();
  const ikm = mac(mac(Buffer.from(auth, 'base64url'), e.computeSecret(to)), 'WebPush: info\0', to, mine, ONE),
    prk = mac(salt, ikm);
  const c = createCipheriv(
      'aes-128-gcm',
      mac(prk, 'Content-Encoding: aes128gcm\0', ONE).subarray(0, 16),
      mac(prk, 'Content-Encoding: nonce\0', ONE).subarray(0, 12),
    ),
    size = Buffer.alloc(4);
  size.writeUInt32BE(4096);
  return Buffer.concat([
    salt,
    size,
    Buffer.from([mine.length]),
    mine,
    c.update(text),
    c.update(Buffer.from([2])),
    c.final(),
    c.getAuthTag(),
  ]);
};

/** The key our messages are signed with: made here on first need. It stays in this file, it is never shown, sent or logged. */
export const ownKey = (dataDir) => {
  const dir = join(dataDir, 'keys'),
    file = join(dir, 'push.json');
  if (!existsSync(file)) {
    mkdirSync(dir, { recursive: true, mode: 0o700 });
    writeFileSync(
      file,
      JSON.stringify(generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey.export({ format: 'jwk' })),
      { mode: 0o600, flag: 'wx' },
    );
  }
  try {
    chmodSync(dir, 0o700);
    chmodSync(file, 0o600);
  } catch {
    /* Windows has no such rights */
  }
  const k = JSON.parse(readFileSync(file, 'utf8')),
    key = createPrivateKey({ key: k, format: 'jwk' });
  return {
    key,
    pub: b64(Buffer.concat([Buffer.from([4]), Buffer.from(k.x, 'base64url'), Buffer.from(k.y, 'base64url')])),
  };
};

export function create(ctx) {
  const { engine, http, mods, settings, dataDir, siteDir, log } = ctx,
    { fail } = http,
    now = ctx.now || Date.now,
    send = ctx.pushFetch || fetch;
  if (settings.push === false) return {};
  const me = ownKey(dataDir),
    contact = 'https://' + (settings.domain || 'unpaiddex.fun'),
    dir = join(dataDir, 'push');
  mkdirSync(dir, { recursive: true, mode: 0o700 });
  const db = new DatabaseSync(join(dir, 'push.db'));
  db.exec(
    'PRAGMA journal_mode=TRUNCATE; PRAGMA secure_delete=ON; PRAGMA synchronous=NORMAL; PRAGMA busy_timeout=4000; PRAGMA cache_size=-2000;',
  );
  db.exec(`CREATE TABLE IF NOT EXISTS subs(id TEXT PRIMARY KEY, url TEXT NOT NULL, pub TEXT NOT NULL, auth TEXT NOT NULL, at INTEGER NOT NULL) WITHOUT ROWID;
    CREATE TABLE IF NOT EXISTS waits(id TEXT NOT NULL, mint TEXT NOT NULL, sym TEXT NOT NULL, at INTEGER NOT NULL, busy INTEGER NOT NULL DEFAULT 0, tries INTEGER NOT NULL DEFAULT 0, next INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(id, mint)) WITHOUT ROWID;
    CREATE INDEX IF NOT EXISTS waits_mint ON waits(mint); CREATE TABLE IF NOT EXISTS bonds(mint TEXT PRIMARY KEY, at INTEGER NOT NULL, text TEXT NOT NULL) WITHOUT ROWID;`);
  const p = (s) => db.prepare(s),
    Q = {
      sub: p(
        'INSERT INTO subs(id,url,pub,auth,at) VALUES(?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET pub=excluded.pub, auth=excluded.auth',
      ),
      has: p('SELECT 1 AS y FROM subs WHERE id=?'),
      subs: p('SELECT count(*) AS n FROM subs'),
      rows: p('SELECT count(*) AS n FROM waits'),
      add: p('INSERT INTO waits(id,mint,sym,at) VALUES(?,?,?,?) ON CONFLICT DO NOTHING'),
      mine: p('SELECT mint AS m, sym AS s FROM waits WHERE id=? AND busy=0 ORDER BY at DESC'),
      drop: p('DELETE FROM waits WHERE id=? AND mint=?'),
      dropAll: p('DELETE FROM waits WHERE id=?'),
      gone: p('DELETE FROM subs WHERE id=?'),
      any: p('SELECT 1 AS y FROM waits WHERE mint=? LIMIT 1'),
      bond: p('INSERT INTO bonds(mint,at,text) VALUES(?,?,?) ON CONFLICT DO NOTHING'),
      isBond: p('SELECT 1 AS y FROM bonds WHERE mint=?'),
      dropMint: p('DELETE FROM waits WHERE mint=?'),
      due: p(
        'SELECT w.id, w.mint, w.tries, b.at, b.text, s.url, s.pub, s.auth FROM bonds b CROSS JOIN waits w ON w.mint=b.mint CROSS JOIN subs s ON s.id=w.id WHERE w.busy=0 AND w.next<=? LIMIT ?',
      ),
      busy: p('UPDATE waits SET busy=1 WHERE id=? AND mint=?'),
      again: p('UPDATE waits SET busy=0, tries=tries+1, next=? WHERE id=? AND mint=?'),
      soon: p('SELECT min(w.next) AS t FROM bonds b CROSS JOIN waits w ON w.mint=b.mint WHERE w.busy=0'),
      mints: p(
        'SELECT DISTINCT mint FROM waits WHERE mint>? AND mint NOT IN (SELECT mint FROM bonds) ORDER BY mint LIMIT 400',
      ),
      lateW: p('DELETE FROM waits WHERE busy=0 AND mint IN (SELECT mint FROM bonds WHERE at<?)'),
      lateB: p('DELETE FROM bonds WHERE at<? AND mint NOT IN (SELECT mint FROM waits)'),
      old: p('DELETE FROM waits WHERE at<? AND busy=0'),
      empty: p('DELETE FROM subs WHERE id NOT IN (SELECT id FROM waits)'),
      idle: p('DELETE FROM subs WHERE id=? AND NOT EXISTS (SELECT 1 FROM waits WHERE id=?)'),
      move: p('UPDATE OR IGNORE waits SET id=? WHERE id=?'),
    };
  // the server went down while these were on their way: nobody knows whether they arrived, and twice is worse than not at all
  db.exec('DELETE FROM waits WHERE busy=1');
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
  const idOf = (url) => createHash('sha256').update(url).digest('base64url').slice(0, 24),
    mine = (id) => Q.mine.all(id).map((r) => ({ m: r.m, s: r.s }));

  // ---- sending
  const slips = new Map();
  const slip = (aud) => {
    let s = slips.get(aud);
    if (!s || s.until < now() + 3600e3) {
      const until = now() + 12 * 3600e3,
        t =
          b64(JSON.stringify({ typ: 'JWT', alg: 'ES256' })) +
          '.' +
          b64(JSON.stringify({ aud, exp: Math.floor(until / 1000), sub: contact }));
      if (slips.size > 200) slips.clear();
      slips.set(
        aud,
        (s = {
          until,
          text: `vapid t=${t}.${b64(sign('sha256', Buffer.from(t), { key: me.key, dsaEncoding: 'ieee-p1363' }))}, k=${me.pub}`,
        }),
      );
    }
    return s.text;
  };
  const n = { sent: 0, gone: 0, failed: 0 };
  let going = 0,
    timer = null,
    ended = false,
    closing = false;
  const done = [];
  let flushing = null; // finished ones are written together, not one by one
  const flush = () => {
    flushing = null;
    const l = done.splice(0);
    if (l.length && !ended)
      all(() => {
        for (const [what, r, next] of l)
          what === 'again'
            ? Q.again.run(next, r.id, r.mint)
            : what === 'gone'
              ? (Q.dropAll.run(r.id), Q.gone.run(r.id))
              : (Q.drop.run(r.id, r.mint), Q.idle.run(r.id, r.id));
      });
    pump();
  };
  const end = (what, r, next) => {
    done.push([what, r, next]);
    flushing ||= setTimeout(flush, 120);
  };
  const one = async (r) => {
    const left = Math.floor((r.at + MAX.late - now()) / 1000);
    if (left < 5) return end('drop', r);
    let code = 0,
      wait = 0;
    try {
      const url = pushUrl(r.url);
      if (!url) return end('gone', r);
      const a = await send(url, {
        method: 'POST',
        redirect: 'manual',
        signal: AbortSignal.timeout(10e3),
        body: seal(r.text, r),
        headers: {
          ttl: String(left),
          urgency: 'high',
          topic: createHash('sha256').update(r.mint).digest('base64url').slice(0, 32),
          'content-encoding': 'aes128gcm',
          'content-type': 'application/octet-stream',
          authorization: slip(new URL(url).origin),
        },
      });
      code = a.status;
      wait = Math.min(300, +a.headers?.get('retry-after') || 0);
      a.body?.cancel().catch(() => {});
    } catch {
      code = 0;
    }
    if (code >= 200 && code < 300) {
      n.sent++;
      return end('drop', r);
    }
    // the browser threw this address away
    if (code === 404 || code === 410) {
      n.gone++;
      return end('gone', r);
    }
    if (code === 429 || code >= 500 || !code) {
      const next = now() + Math.max(wait * 1000, 4000 * 3 ** r.tries);
      if (r.tries < 5 && next < r.at + MAX.late) return end('again', r, next);
    }
    n.failed++;
    log('push service answered', code);
    end('drop', r);
  };
  const pump = () => {
    if (ended || closing) return;
    clearTimeout(timer);
    timer = null;
    const room = MAX.once - going;
    if (room <= 0) return;
    const l = Q.due.all(now(), room);
    if (l.length)
      all(() => {
        for (const r of l) Q.busy.run(r.id, r.mint);
      });
    for (const r of l) {
      going++;
      one(r)
        .catch((e) => {
          log('push', e.message);
          end('drop', r);
        })
        .finally(() => {
          going--;
          if (!going || going < MAX.once / 2) queueMicrotask(pump);
        });
    }
    if (!l.length) {
      const t = Q.soon.get()?.t;
      if (t != null) (timer = setTimeout(pump, Math.max(250, Math.min(60e3, t - now())))).unref();
    }
  };

  // ---- the bond
  const hidden = (c0) => {
    const c = { ...c0, links: { ...c0.links } };
    for (const m of Object.values(mods)) m.decorate?.(c);
    return c.hidden;
  };
  const word = (c) => {
    const s = cleanLine(c.symbol || '', 40),
      l = [...s];
    return !l.length
      ? `${c.mint.slice(0, 4)}…${c.mint.slice(-4)}`
      : l.length > 14
        ? l.slice(0, 13).join('').trim() + '…'
        : s;
  };
  const bonded = (c) => {
    if (!c?.mint || !c.dex || !Q.any.get(c.mint) || Q.isBond.get(c.mint)) return;
    const at = Math.min(c.dexAt || now(), now());
    if (at < now() - MAX.late || hidden(c)) {
      all(() => {
        Q.dropMint.run(c.mint);
        Q.empty.run();
      });
      return;
    }
    Q.bond.run(c.mint, at, JSON.stringify({ m: c.mint, s: word(c), t: at, i: c.img ? 1 : 0 }));
    log('push: bonded', c.mint, 'told to', db.prepare('SELECT count(*) AS n FROM waits WHERE mint=?').get(c.mint).n);
    pump();
  };
  const off = engine.on('open', (c) => {
    try {
      bonded(c);
    } catch (e) {
      log('push', e.message);
    }
  });
  // Bonds nobody told us about, for instance while the server was starting: every minute a look at the coins somebody waits for.
  // One that bonded at a time we don't know gets a quarter of an hour to find out, then it is dropped without a word.
  let from = '';
  const blind = new Map();
  const look = async () => {
    const l = Q.mints.all(from);
    from = l.length === 400 ? l.at(-1).mint : '';
    for (const { mint } of l) {
      const c = engine.peek ? engine.peek(mint) : await engine.coin(mint).catch(() => null);
      if (ended) return;
      if (!c?.dex) continue;
      if (c.dexAt) {
        blind.delete(mint);
        bonded({ ...c, mint });
      } else if (!blind.has(mint)) blind.set(mint, now());
      else if (now() - blind.get(mint) > MAX.late) {
        blind.delete(mint);
        all(() => {
          Q.dropMint.run(mint);
          Q.empty.run();
        });
      }
    }
  };
  const tidy = () =>
    all(() => {
      const t = now();
      Q.old.run(t - MAX.age);
      Q.lateW.run(t - MAX.late);
      Q.lateB.run(t - DAY);
      Q.empty.run();
    });
  const safe = (f) => async () => {
    try {
      if (!ended) await f();
    } catch (e) {
      log('push', e.message);
    }
  };
  tidy();
  const jobs = [
    setInterval(safe(look), MIN),
    setInterval(safe(tidy), 10 * MIN),
    setTimeout(safe(look), 15e3),
    setTimeout(safe(pump), 3e3),
  ];
  jobs.forEach((j) => j.unref());

  // ---- what our own page may ask
  const fresh = new Map(); // new devices per visitor in this hour, only in memory
  const newOne = (ip) => {
    const t = now();
    let f = fresh.get(ip);
    if (!f || f.until < t) {
      if (fresh.size > 5000) for (const [k, v] of fresh) if (v.until < t) fresh.delete(k);
      if (fresh.size > 20000) return false;
      fresh.set(ip, (f = { n: 0, until: t + 3600e3 }));
    }
    return ++f.n <= MAX.newPerHour;
  };
  const ours = (q) => {
    let h;
    try {
      h = new URL(q.headers.origin).host;
    } catch {}
    if (!h || h !== q.headers.host || !/^application\/json/i.test(q.headers['content-type'] || ''))
      throw fail(403, 'Only from our own page.');
  };
  const need = (m0) => {
    const m = plain(m0);
    if (!isCoin(m)) throw fail(400, 'That is not a coin address.');
    return m;
  };
  const want = (s) => {
    const x = readSub(s);
    if (!x) throw fail(400, 'This browser gave an address we cannot use.');
    return { ...x, id: idOf(x.url) };
  };
  const known = (o) => {
    const u = pushUrl(o);
    if (!u) throw fail(400, 'This browser gave an address we cannot use.');
    return idOf(u);
  };
  const POST = (path, f) => ({
    method: 'POST',
    path,
    limit: [40, 60],
    handler: async (q, s, x) => {
      ours(q);
      return f(x.body, x.ip);
    },
  });
  return {
    // every page of ours can be put on the home screen
    head: '<link rel="manifest" href="/app.webmanifest"><link rel="apple-touch-icon" href="/img/brand/icon-180.png"><meta name="mobile-web-app-capable" content="yes"><meta name="apple-mobile-web-app-title" content="Unpaid"><meta name="apple-mobile-web-app-status-bar-style" content="black">',
    routes: [
      { method: 'GET', path: '/sw.js', handler: (q, s) => http.file(q, s, siteDir, 'sw.js') },
      { method: 'GET', path: '/app.webmanifest', handler: (q, s) => http.file(q, s, siteDir, 'app.webmanifest') },
      { method: 'GET', path: '/api/push', handler: () => ({ key: me.pub, max: MAX.coins }) },
      POST('/api/push/on', async (b, ip) => {
        const s = want(b.sub),
          m = need(b.mint),
          c = await engine.coin(m);
        if (!c || hidden(c)) throw fail(404, 'We do not know this coin.');
        if (c.dex) throw fail(409, 'It has bonded already. Its dex is open.');
        const have = mine(s.id);
        if (have.some((x) => x.m === m)) return { coins: have };
        if (have.length >= MAX.coins) throw fail(409, `That is ${MAX.coins} coins already. Switch one off first.`);
        if (Q.rows.get().n >= MAX.rows || (!Q.has.get(s.id) && Q.subs.get().n >= MAX.devices))
          throw fail(503, 'Too many alerts right now. Try again later.');
        if (!Q.has.get(s.id) && !newOne(ip)) throw fail(429, 'Too many new devices from here. Try again in an hour.');
        all(() => {
          Q.sub.run(s.id, s.url, s.pub, s.auth, now());
          Q.add.run(s.id, m, word(c), now());
        });
        return { coins: mine(s.id) };
      }),
      POST('/api/push/off', (b) => {
        const id = known(b.endpoint);
        all(() => {
          b.mint == null ? Q.dropAll.run(id) : Q.drop.run(id, need(b.mint));
          Q.idle.run(id, id);
        });
        return { coins: mine(id) };
      }),
      POST('/api/push/look', (b) => ({ coins: mine(known(b.endpoint)) })),
      // now and then a browser changes its address by itself
      POST('/api/push/move', (b) => {
        const was = known(b.old),
          s = want(b.sub);
        if (was !== s.id && Q.has.get(was))
          all(() => {
            Q.sub.run(s.id, s.url, s.pub, s.auth, now());
            Q.move.run(s.id, was);
            Q.dropAll.run(was);
            Q.gone.run(was);
          });
        return { coins: mine(s.id) };
      }),
    ],
    stats: () => ({ devices: Q.subs.get().n, coins: Q.rows.get().n, ...n }),
    look,
    tidy,
    pump,
    db,
    stop: async () => {
      closing = true;
      off();
      for (const j of jobs) clearInterval(j);
      clearTimeout(timer);
      for (let i = 0; i < 30 && going; i++) await new Promise((r) => setTimeout(r, 100));
      clearTimeout(flushing);
      if (done.length) flush();
      ended = true;
      clearTimeout(timer);
      db.close();
    },
  };
}
