// Free token info, reports and the owner page.
import { createHash, randomBytes } from 'node:crypto';
import { join } from 'node:path';
import bs58 from 'bs58';
import nacl from 'tweetnacl';
import { cleanContent, cleanLine, cleanLink, cleanText, hostOf } from './text.mjs';
import { creatorReader } from './creator.mjs';
import { createPics, KINDS, MAX_BYTES } from './pics.mjs';
import { isCoin, plain } from '../address.mjs';

const DAY = 86400e3,
  NUMBER_LIFE = 5 * 60e3,
  KEEP = 30,
  SESSION = 2 * 3600e3;
export const REASONS = {
  copy: 'It copies another coin',
  link: 'A link is dangerous',
  picture: 'A picture that must not be here',
  person: 'It shows a private person',
  other: 'Something else',
};

export async function create(ctx) {
  const { settings, dataDir, db, log, engine, http } = ctx,
    now = ctx.now || Date.now,
    { fail } = http;
  db.exec(`CREATE TABLE IF NOT EXISTS info_versions(id INTEGER PRIMARY KEY, mint TEXT NOT NULL, at INTEGER NOT NULL, by TEXT NOT NULL, content TEXT NOT NULL);
    CREATE INDEX IF NOT EXISTS info_versions_mint ON info_versions(mint, id);
    CREATE TABLE IF NOT EXISTS info_coins(mint TEXT PRIMARY KEY, version INTEGER, hidden INTEGER NOT NULL DEFAULT 0, locked INTEGER NOT NULL DEFAULT 0, note TEXT, done INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS info_hosts(host TEXT PRIMARY KEY);
    CREATE TABLE IF NOT EXISTS info_reports(id INTEGER PRIMARY KEY, mint TEXT NOT NULL, reason TEXT NOT NULL, text TEXT, at INTEGER NOT NULL, who TEXT);
    CREATE INDEX IF NOT EXISTS info_reports_mint ON info_reports(mint, id); CREATE INDEX IF NOT EXISTS info_reports_who ON info_reports(who, at);
    CREATE TABLE IF NOT EXISTS info_log(id INTEGER PRIMARY KEY, at INTEGER NOT NULL, kind TEXT NOT NULL, key TEXT NOT NULL, before TEXT, after TEXT, undone INTEGER NOT NULL DEFAULT 0, undo_of INTEGER);
    CREATE TABLE IF NOT EXISTS info_salt(id INTEGER PRIMARY KEY CHECK(id=1), salt TEXT NOT NULL, at INTEGER NOT NULL);`);
  const sql = Object.fromEntries(
    Object.entries({
      addVersion: 'INSERT INTO info_versions(mint, at, by, content) VALUES(?,?,?,?)',
      version: 'SELECT * FROM info_versions WHERE id=?',
      versions: 'SELECT * FROM info_versions WHERE mint=? ORDER BY id DESC LIMIT 40',
      prune:
        'DELETE FROM info_versions WHERE mint=? AND id<>? AND id NOT IN (SELECT id FROM info_versions WHERE mint=? ORDER BY id DESC LIMIT ?)',
      recent: 'SELECT count(*) n FROM info_versions WHERE mint=? AND at>?',
      latest: 'SELECT id, mint, at, by FROM info_versions ORDER BY id DESC LIMIT 30',
      coins: 'SELECT c.*, v.content, v.at AS vat FROM info_coins c LEFT JOIN info_versions v ON v.id=c.version',
      coin: 'SELECT * FROM info_coins WHERE mint=?',
      putCoin:
        'INSERT INTO info_coins(mint, version, hidden, locked, note, done) VALUES(?,?,?,?,?,?) ON CONFLICT(mint) DO UPDATE SET version=excluded.version, hidden=excluded.hidden, locked=excluded.locked, note=excluded.note, done=excluded.done',
      hosts: 'SELECT host FROM info_hosts',
      addHost: 'INSERT OR IGNORE INTO info_hosts(host) VALUES(?)',
      delHost: 'DELETE FROM info_hosts WHERE host=?',
      report: 'INSERT INTO info_reports(mint, reason, text, at, who) VALUES(?,?,?,?,?)',
      same: 'SELECT 1 FROM info_reports WHERE who=? AND mint=? LIMIT 1',
      byWho: 'SELECT count(*) n FROM info_reports WHERE who=? AND at>?',
      allReports: 'SELECT count(*) n FROM info_reports',
      openOf: 'SELECT count(*) n FROM info_reports WHERE mint=? AND id>?',
      openReports:
        'SELECT r.mint, count(*) n, max(r.id) last, max(r.at) at FROM info_reports r LEFT JOIN info_coins c ON c.mint=r.mint WHERE r.id>coalesce(c.done,0) GROUP BY r.mint ORDER BY n DESC, at DESC LIMIT 60',
      reportsOf: 'SELECT id, reason, text, at FROM info_reports WHERE mint=? AND id>? ORDER BY id DESC LIMIT 200',
      forget: 'UPDATE info_reports SET who=NULL WHERE who IS NOT NULL AND at<?',
      dropReports: 'DELETE FROM info_reports WHERE at<?',
      maxReport: 'SELECT coalesce(max(id),0) n FROM info_reports WHERE mint=?',
      log: 'INSERT INTO info_log(at, kind, key, before, after, undo_of) VALUES(?,?,?,?,?,?)',
      history: 'SELECT * FROM info_log ORDER BY id DESC LIMIT 80',
      logRow: 'SELECT * FROM info_log WHERE id=?',
      undone: 'UPDATE info_log SET undone=1 WHERE id=?',
      trimLog: 'DELETE FROM info_log WHERE id < (SELECT coalesce(max(id),0)-3000 FROM info_log)',
      salt: 'SELECT salt, at FROM info_salt WHERE id=1',
      putSalt:
        'INSERT INTO info_salt(id, salt, at) VALUES(1,?,?) ON CONFLICT(id) DO UPDATE SET salt=excluded.salt, at=excluded.at',
    }).map(([k, q]) => [k, db.prepare(q)]),
  );

  // What stands right now, in memory, because it is laid over every coin in every list.
  const state = new Map(),
    hosts = new Set(sql.hosts.all().map((r) => r.host));
  const blank = { version: null, content: null, vat: null, hidden: false, locked: false, note: null, done: 0 };
  for (const r of sql.coins.all())
    state.set(r.mint, {
      version: r.content ? r.version : null,
      content: r.content ? JSON.parse(r.content) : null,
      vat: r.vat,
      hidden: !!r.hidden,
      locked: !!r.locked,
      note: r.note,
      done: r.done,
    });
  const of = (mint) => state.get(mint) || blank;
  const put = (mint, change) => {
    const s = { ...of(mint), ...change };
    sql.putCoin.run(mint, s.version, +s.hidden, +s.locked, s.note, s.done);
    state.set(mint, s);
    linkMemo.clear();
  };

  const pics = createPics({
    dir: join(dataDir, 'info'),
    log,
    inUse: () => {
      const u = new Set();
      for (const r of db.prepare('SELECT content FROM info_versions').all()) {
        const c = JSON.parse(r.content);
        if (c.logo) u.add(c.logo);
        if (c.banner) u.add(c.banner);
      }
      return u;
    },
  });
  const creatorOf = ctx.creatorOf || creatorReader({ rpc: settings.rpc, log });

  // --- laying it over a coin
  const linkMemo = new Map();
  const blocked = (url) => {
    const h = hostOf(url);
    if (!h) return true;
    for (const b of hosts) if (h === b || h.endsWith('.' + b)) return true;
    return false;
  };
  const goodLink = (slot, url) => {
    if (!url) return null;
    const k = slot + url;
    if (linkMemo.has(k)) return linkMemo.get(k);
    let v = null;
    try {
      v = cleanLink(slot, url, false);
      if (v && blocked(v)) v = null;
    } catch {
      /* a bad link from the launch is left out */
    }
    if (linkMemo.size > 20000) linkMemo.clear();
    linkMemo.set(k, v);
    return v;
  };
  const NOLINKS = { x: null, tg: null, web: null };
  const decorate = (c) => {
    const s = of(c.mint),
      i = s.content;
    c.name = cleanLine(c.name, 60);
    c.symbol = cleanLine(c.symbol, 20);
    if ('desc' in c) c.desc = cleanText(c.desc ?? '', 1000) || null;
    c.infoBy = i ? 'creator' : 'launch';
    c.infoAt = i ? s.vat : null;
    if (i) {
      if (i.logo) c.img = `/img/i/${i.logo}.webp`;
      if (i.banner && 'banner' in c) c.banner = `/img/i/${i.banner}.webp`;
      if ('desc' in c) c.desc = i.desc || null;
    }
    const l = i ? i.links : c.links || NOLINKS;
    c.links = { x: goodLink('x', l.x), tg: goodLink('tg', l.tg), web: goodLink('web', l.web) };
    c.hidden = s.hidden;
    c.note = s.note;
    if (s.hidden) {
      c.img = null;
      c.links = { ...NOLINKS };
      if ('banner' in c) c.banner = null;
      if ('desc' in c) c.desc = null;
    }
    return c;
  };

  // --- one-time numbers
  const numbers = new Map();
  const giveNumber = (o) => {
    const n = randomBytes(16).toString('hex');
    if (numbers.size >= 5000) numbers.delete(numbers.keys().next().value);
    numbers.set(n, { ...o, until: now() + NUMBER_LIFE });
    return n;
  };
  const takeNumber = (n, kind) => {
    const o = typeof n === 'string' && numbers.get(n);
    if (!o || o.kind !== kind) throw fail(400, 'This was already used or is too old. Start again.');
    numbers.delete(n);
    if (o.until < now()) throw fail(400, 'You had five minutes to sign. Start again.');
    return o;
  };
  const when = (t) => new Date(t).toISOString().slice(0, 16).replace('T', ' ') + ' UTC';
  const signedBy = (address, message, signature) => {
    try {
      const k = bs58.decode(address),
        s = typeof signature === 'string' ? Buffer.from(signature, 'base64') : null;
      return k.length === 32 && s?.length === 64 && nacl.sign.detached.verify(Buffer.from(message, 'utf8'), s, k);
    } catch {
      return false;
    }
  };
  const mintOk = (m) => {
    if (!isCoin(plain(m))) throw fail(400, 'That is not a coin address.');
    return plain(m);
  };

  // --- who is asking
  // "On this computer" needs a direct line AND the real name localhost AND no sign of a web server in front.
  const local = (req) => {
    if (process.env.NODE_ENV === 'production') return false;
    const a = req.socket.remoteAddress,
      h = req.headers;
    if (!['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(a)) return false;
    if (!/^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/i.test(h.host || '')) return false;
    return (
      !Object.keys(h).some(
        (k) =>
          k.startsWith('x-forwarded') ||
          ['forwarded', 'via', 'x-real-ip', 'cf-connecting-ip', 'true-client-ip'].includes(k),
      ) && !/^(cross-site|same-site)$/.test(h['sec-fetch-site'] || '')
    );
  };
  const https = (req) => req.headers['x-forwarded-proto'] === 'https' || !!req.socket.encrypted;
  const siteName = (req) => (local(req) ? req.headers.host : settings.domain);
  const sessions = new Map(),
    hashOf = (t) => createHash('sha256').update(t).digest('hex'),
    cookieName = (req) => (https(req) ? '__Host-unpaid-owner' : 'unpaid-owner');
  const session = (req) => {
    const c = (req.headers.cookie || '').split(/;\s*/).find((p) => p.startsWith(cookieName(req) + '='));
    if (!c) return false;
    const k = hashOf(c.slice(c.indexOf('=') + 1)),
      s = sessions.get(k);
    if (!s) return false;
    if (s.until < now() || s.owner !== settings.owner) {
      sessions.delete(k);
      return false;
    }
    return true;
  };
  const cookie = (req, v, age) =>
    `${cookieName(req)}=${v}; Path=/; HttpOnly; SameSite=Strict; Max-Age=${age}${https(req) ? '; Secure' : ''}`;
  const isOwner = (req) => (local(req) ? 'computer' : session(req) ? 'wallet' : null);
  const owner = (f) => (req, res, a) => {
    if (!isOwner(req)) throw fail(401, 'Only for the owner. Sign in first.');
    res.setHeader('cache-control', 'no-store');
    return f(req, res, a);
  };

  // --- reports: only a short salted fingerprint of the visitor, a new salt every week, then it is forgotten
  let salt = sql.salt.get();
  const freshSalt = () => {
    if (!salt || now() - salt.at > 7 * DAY) {
      salt = { salt: randomBytes(16).toString('hex'), at: now() };
      sql.putSalt.run(salt.salt, salt.at);
    }
    return salt.salt;
  };
  const who = (ip) =>
    createHash('sha256')
      .update(freshSalt() + (ip.includes(':') && !ip.includes('.') ? ip.split(':').slice(0, 4).join(':') : ip))
      .digest('hex')
      .slice(0, 12);
  const clean = () => {
    sql.forget.run(now() - 7 * DAY);
    sql.dropReports.run(now() - 120 * DAY);
    sql.trimLog.run();
    for (const [k, o] of numbers) if (o.until < now()) numbers.delete(k);
    for (const [k, s] of sessions) if (s.until < now()) sessions.delete(k);
  };
  clean();
  const timer = setInterval(clean, 600e3);
  timer.unref();

  // --- things the owner can do; each one remembers what was before, so each one can be taken back
  const versionOf = (mint, id) => {
    if (id == null) return null;
    const v = sql.version.get(id);
    if (!v || v.mint !== mint) throw fail(409, 'That older page is no longer kept.');
    return v;
  };
  const setInfo = (mint, id) => {
    const v = versionOf(mint, id);
    put(mint, { version: v ? v.id : null, content: v ? JSON.parse(v.content) : null, vat: v ? v.at : null });
  };
  const KIND = {
    hidden: { get: (m) => of(m).hidden, set: (m, v) => put(m, { hidden: !!v }) },
    locked: { get: (m) => of(m).locked, set: (m, v) => put(m, { locked: !!v }) },
    note: { get: (m) => of(m).note, set: (m, v) => put(m, { note: v || null }) },
    done: { get: (m) => of(m).done, set: (m, v) => put(m, { done: +v || 0 }) },
    info: { get: (m) => of(m).version, set: setInfo },
    host: {
      get: (h) => hosts.has(h),
      set: (h, v) => {
        v ? (hosts.add(h), sql.addHost.run(h)) : (hosts.delete(h), sql.delHost.run(h));
        linkMemo.clear();
      },
    },
  };
  const act = (kind, key, after, undoOf = null) => {
    const before = KIND[kind].get(key);
    if (before === after) return null;
    KIND[kind].set(key, after);
    return Number(sql.log.run(now(), kind, key, JSON.stringify(before), JSON.stringify(after), undoOf).lastInsertRowid);
  };
  const undo = (id) => {
    const r = sql.logRow.get(id);
    if (!r || !KIND[r.kind]) throw fail(404, 'That is not in the history.');
    if (r.undone) throw fail(409, 'That was already taken back.');
    if (JSON.stringify(KIND[r.kind].get(r.key)) !== r.after)
      throw fail(409, 'Something newer changed this. Take the newer one back first.');
    const n = act(r.kind, r.key, JSON.parse(r.before), id);
    sql.undone.run(id);
    return n;
  };
  const note = (kind, key, after) => sql.log.run(now(), kind, key, 'null', JSON.stringify(after), null); // things that cannot be taken back
  const face = async (mint) => {
    const c = await engine.coin(mint).catch(() => null),
      s = of(mint);
    const p = c ? { ...c } : { mint, name: null, symbol: null, links: {} };
    const l = s.content?.links || p.links || {};
    return {
      mint,
      name: cleanLine(p.name, 60),
      symbol: cleanLine(p.symbol, 20),
      img: s.content?.logo ? `/img/i/${s.content.logo}.webp` : p.img || null,
      mcap: p.mcap ?? null,
      dex: p.dex ?? null,
      links: { x: l.x || null, tg: l.tg || null, web: l.web || null },
      desc: s.content ? s.content.desc : p.desc || null,
      hidden: s.hidden,
      locked: s.locked,
      note: s.note,
      infoBy: s.content ? 'creator' : 'launch',
      version: s.version,
    };
  };
  const some = async (list, f) => {
    const out = [];
    for (let i = 0; i < list.length; i += 8) out.push(...(await Promise.all(list.slice(i, i + 8).map(f))));
    return out;
  };

  const G = (path, handler, limit = [60, 60]) => ({ method: 'GET', path, handler, limit }),
    P = (path, handler, limit = [30, 60], extra = {}) => ({ method: 'POST', path, handler, limit, ...extra });
  const routes = [
    G(
      '/img/i/:file',
      (req, res, { params }) => {
        const m = /^([0-9a-f]{40})\.webp$/.exec(params.file);
        if (!m || !pics.has(m[1])) throw fail(404, 'Not here.');
        return http.file(req, res, join(dataDir, 'info'), params.file);
      },
      [600, 60],
    ),
    ...Object.keys(KINDS).map((k) =>
      P(
        '/api/info/picture/' + k,
        async (req, res, { body }) => {
          if (!body?.length) throw fail(400, 'No picture came through.');
          const id = await pics.add(k, body);
          return { id, src: `/img/i/${id}.webp` };
        },
        [20, 600],
        { raw: MAX_BYTES },
      ),
    ),

    G(
      '/api/info/:mint',
      async (req, res, { params }) => {
        const mint = mintOk(params.mint),
          c = await creatorOf(mint);
        if (!c) throw fail(404, 'That is not a pump.fun coin.');
        const s = of(mint);
        return {
          mint,
          signer: c.signer,
          shared: c.shared,
          locked: s.locked || s.hidden,
          content: s.content,
          at: s.vat,
        };
      },
      [40, 60],
    ),
    P('/api/info/start', async (req, res, { body }) => {
      const mint = mintOk(body.mint),
        address = String(body.address || '');
      let content;
      try {
        content = cleanContent(body.content);
      } catch (e) {
        throw fail(400, e.message);
      }
      if (of(mint).hidden || of(mint).locked) throw fail(403, 'This page is closed for changes.');
      for (const k of ['x', 'tg', 'web'])
        if (content.links[k] && blocked(content.links[k]))
          throw fail(400, `Links to ${hostOf(content.links[k])} are not allowed here.`);
      for (const k of ['logo', 'banner'])
        if (content[k] && !pics.has(content[k])) throw fail(400, 'A picture is gone. Choose it again.');
      const c = await creatorOf(mint);
      if (!c) throw fail(404, 'That is not a pump.fun coin.');
      if (!c.signer) throw fail(403, 'This coin has no creator wallet that can sign.');
      if (address !== c.signer)
        throw fail(
          403,
          `Only the creator of this coin can change it: ${c.signer.slice(0, 4)}…${c.signer.slice(-4)}. You are here with another wallet.`,
        );
      const print = createHash('sha256').update(JSON.stringify(content)).digest('hex'),
        o = { kind: 'info', mint, address, content },
        number = giveNumber(o);
      const message = `UNPAID coin page\n\nI change the page of my coin. This is free. It is only a signature: it sends nothing and moves no money.\n\nSite: ${siteName(req)}\nCoin: ${mint}\nWallet: ${address}\nNew content (sha256): ${print}\nOne-time number: ${number}\nGood until: ${when(now() + NUMBER_LIFE)}`;
      numbers.get(number).message = message;
      return { number, message, content };
    }),
    P('/api/info/save', async (req, res, { body }) => {
      const o = takeNumber(body.number, 'info'),
        { mint, address, content } = o;
      if (!signedBy(address, o.message, body.signature))
        throw fail(403, 'The signature does not fit. Nothing was changed.');
      const c = await creatorOf(mint, true); // asked again right now, the creator can change
      if (!c || c.signer !== address) throw fail(403, 'This wallet is no longer the creator of this coin.');
      if (of(mint).hidden || of(mint).locked) throw fail(403, 'This page is closed for changes.');
      if (sql.recent.get(mint, now() - 3600e3).n >= 12)
        throw fail(429, 'This page was changed many times in the last hour. Wait a little.');
      for (const k of ['logo', 'banner'])
        if (content[k] && !pics.has(content[k])) throw fail(400, 'A picture is gone. Choose it again.');
      const id = Number(sql.addVersion.run(mint, now(), address, JSON.stringify(content)).lastInsertRowid);
      setInfo(mint, id);
      sql.prune.run(mint, id, mint, KEEP);
      const coin = await engine.coin(mint).catch(() => null);
      return { ok: true, content, coin: coin ? decorate({ ...coin }) : null };
    }),

    P(
      '/api/info/report',
      async (req, res, { body, ip }) => {
        const mint = mintOk(body.mint),
          reason = String(body.reason || '');
        if (!Object.hasOwn(REASONS, reason)) throw fail(400, 'Choose what is wrong.');
        const w = who(ip);
        if (sql.same.get(w, mint)) return { ok: true, again: true };
        if (sql.byWho.get(w, now() - DAY).n >= 10)
          throw fail(429, 'That was a lot of reports for one day. Thank you, we will look at them.');
        if (sql.allReports.get().n >= 20000) throw fail(503, 'We cannot take more reports right now.');
        if (!(await engine.coin(mint).catch(() => null))) throw fail(404, 'We do not have this coin.');
        if (sql.openOf.get(mint, of(mint).done).n < 200)
          sql.report.run(mint, reason, cleanText(body.text ?? '', 300) || null, now(), w);
        return { ok: true };
      },
      [15, 600],
    ),

    G('/api/owner/me', (req) => ({ in: isOwner(req), wallet: settings.owner || null })),
    P(
      '/api/owner/start',
      (req, res, { body }) => {
        if (!settings.owner) throw fail(403, 'No owner wallet is set.');
        if (body.address !== settings.owner) throw fail(403, 'This is not the owner wallet.');
        const o = { kind: 'owner', address: settings.owner },
          number = giveNumber(o);
        const message = `UNPAID owner page\n\nI open the owner page. This is only a signature: it sends nothing and moves no money.\n\nSite: ${siteName(req)}\nWallet: ${settings.owner}\nOne-time number: ${number}\nGood until: ${when(now() + NUMBER_LIFE)}`;
        numbers.get(number).message = message;
        return { number, message };
      },
      [10, 60],
    ),
    P(
      '/api/owner/enter',
      (req, res, { body }) => {
        const o = takeNumber(body.number, 'owner');
        if (o.address !== settings.owner || !signedBy(o.address, o.message, body.signature))
          throw fail(403, 'The signature does not fit.');
        const t = randomBytes(32).toString('hex');
        if (sessions.size > 50) sessions.clear();
        sessions.set(hashOf(t), { until: now() + SESSION, owner: settings.owner });
        res.setHeader('set-cookie', cookie(req, t, SESSION / 1000));
        return { ok: true };
      },
      [10, 60],
    ),
    P('/api/owner/leave', (req, res) => {
      const c = (req.headers.cookie || '').split(/;\s*/).find((p) => p.startsWith(cookieName(req) + '='));
      if (c) sessions.delete(hashOf(c.slice(c.indexOf('=') + 1)));
      res.setHeader('set-cookie', cookie(req, 'x', 0));
      return { ok: true };
    }),
    G(
      '/api/owner/all',
      owner(async () => {
        const marked = [...state]
          .filter(([, s]) => s.hidden || s.note || s.locked)
          .map(([m]) => m)
          .slice(0, 100);
        return {
          reasons: REASONS,
          disk: pics.size(),
          hosts: [...hosts].sort(),
          reports: await some(sql.openReports.all(), async (r) => ({
            n: r.n,
            at: r.at,
            coin: await face(r.mint),
            list: sql.reportsOf
              .all(r.mint, of(r.mint).done)
              .slice(0, 30)
              .map(({ id, ...x }) => x),
          })),
          marked: await some(marked, face),
          changed: await some(
            sql.latest
              .all()
              .filter((r, i, a) => a.findIndex((x) => x.mint === r.mint) === i)
              .slice(0, 15),
            async (r) => ({ at: r.at, coin: await face(r.mint) }),
          ),
          history: await some(sql.history.all(), async (r) => ({
            id: r.id,
            at: r.at,
            kind: r.kind,
            key: r.key,
            before: JSON.parse(r.before),
            after: JSON.parse(r.after),
            undone: !!r.undone,
            undoOf: r.undo_of,
            fixed: !KIND[r.kind],
            name:
              r.kind === 'host'
                ? r.key
                : !KIND[r.kind]
                  ? JSON.parse(r.after)?.symbol || 'Payment'
                  : cleanLine((await engine.coin(r.key).catch(() => null))?.symbol, 20) || null,
          })),
        };
      }),
    ),
    G(
      '/api/owner/coin/:mint',
      owner(async (req, res, { params }) => {
        const mint = mintOk(params.mint);
        return {
          coin: await face(mint),
          versions: sql.versions
            .all(mint)
            .map((v) => ({
              id: v.id,
              at: v.at,
              by: v.by,
              content: JSON.parse(v.content),
              now: v.id === of(mint).version,
            })),
          reports: sql.reportsOf.all(mint, 0).slice(0, 30),
        };
      }),
    ),
    // Paid ads and payments that did not fit. The money module counts and pays, this is only its window for the owner.
    G(
      '/api/owner/money',
      owner(() => {
        const o = ctx.mods.money?.owner;
        return o
          ? {
              here: true,
              back: typeof o.backSends === 'boolean' ? (o.backSends ? 'sends' : 'marks') : null,
              ...o.list(),
            }
          : { here: false };
      }),
    ),
    P(
      '/api/owner/do',
      owner(async (req, res, { body }) => {
        const a = body.action,
          yes = body.value === true;
        let id;
        if (a === 'ad-off' || a === 'payment') {
          const o = ctx.mods.money?.owner;
          if (!o) throw fail(503, 'The ads part is not running.');
          const l = o.list();
          if (a === 'ad-off') {
            const ad = l.ads.find((x) => x.id === body.id);
            if (!ad || ad.pulled || !o.pull(ad.id)) throw fail(409, 'This ad is not running any more.');
            note('ad', ad.id, { symbol: cleanLine(ad.symbol, 20) });
            return { ok: true };
          }
          const p = l.odd.find((x) => x.sig === body.sig),
            what = body.what;
          if (!p) throw fail(409, 'This payment is settled already.');
          if (what !== 'back' && what !== 'keep') throw fail(400, 'Choose: back or keep.');
          if (what === 'back' && typeof o.backSends !== 'boolean')
            throw fail(503, 'Paying back is not connected yet. The money stays where it is.');
          const r = await o.settle(p.sig, what);
          note('payment', p.sig, { what, sol: p.sol, done: r?.done || null });
          return { ok: true, done: r?.done || null, sig: r?.sig || null };
        }
        if (a === 'undo') id = undo(+body.id);
        else if (a === 'host') {
          const h = hostOf(String(body.host || ''));
          if (!h) throw fail(400, 'That is not a website name.');
          if (yes && ['x.com', 'twitter.com', 't.me', 'telegram.me'].includes(h))
            throw fail(400, `That would switch off every ${h} link. Hide the coin instead.`);
          id = act('host', h, yes);
        } else {
          const mint = mintOk(body.mint);
          if (a === 'hidden' || a === 'locked') id = act(a, mint, yes);
          else if (a === 'note') id = act('note', mint, cleanLine(body.text ?? '', 160) || null);
          else if (a === 'done') id = act('done', mint, sql.maxReport.get(mint).n);
          else if (a === 'info')
            id = act('info', mint, body.version == null ? null : versionOf(mint, +body.version).id);
          else throw fail(400, 'Unknown button.');
        }
        return { ok: true, id };
      }),
      [120, 60],
    ),
  ];
  return {
    routes,
    decorate,
    isHidden: (m) => of(m).hidden,
    isOwner,
    blocked,
    stop() {
      clearInterval(timer);
      pics.stop();
    },
  };
}
