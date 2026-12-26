// The alerts, without any network: node tools/push-test.mjs
import { createDecipheriv, createECDH, createHmac, createPublicKey, randomBytes, verify } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { create, MAX, ownKey, pushUrl, readSub, seal } from '../server/push/index.mjs';
import { fail } from '../server/http.mjs';

let good = 0,
  bad = 0;
const ok = (v, t) => {
    v ? good++ : bad++;
    if (!v || process.argv.includes('-v')) console.log(v ? '  ok  ' : '  BAD ', t);
  },
  B = (s) => Buffer.from(s, 'base64url'),
  wait = (ms) => new Promise((r) => setTimeout(r, ms));
const until = async (f, ms = 4000) => {
  const t = Date.now();
  while (Date.now() - t < ms) {
    if (f()) return true;
    await wait(20);
  }
  return !!f();
};
const mac = (k, ...d) => {
    const h = createHmac('sha256', k);
    d.forEach((x) => h.update(x));
    return h.digest();
  },
  ONE = Buffer.from([1]);
// what the browser does with a message, written on its own from RFC 8188 and 8291
const unseal = (body, dev) => {
  const salt = body.subarray(0, 16),
    len = body[20],
    from = body.subarray(21, 21 + len),
    ct = body.subarray(21 + len),
    ikm = mac(mac(dev.auth, dev.e.computeSecret(from)), 'WebPush: info\0', dev.e.getPublicKey(), from, ONE),
    prk = mac(salt, ikm),
    d = createDecipheriv(
      'aes-128-gcm',
      mac(prk, 'Content-Encoding: aes128gcm\0', ONE).subarray(0, 16),
      mac(prk, 'Content-Encoding: nonce\0', ONE).subarray(0, 12),
    );
  d.setAuthTag(ct.subarray(-16));
  const p = Buffer.concat([d.update(ct.subarray(0, -16)), d.final()]);
  if (p.at(-1) !== 2) throw new Error('end');
  return p.subarray(0, -1).toString();
};

// ---- the example in RFC 8291, section 5 and appendix A
{
  const pub = 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4',
    auth = 'BTBZMqHH6r4Tts7J_aSIgg',
    out = seal(
      'When I grow up, I want to be a watermelon',
      { pub, auth },
      { priv: B('yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw'), salt: B('DGv6ra1nlYgDCS1FRnbzlw') },
    );
  ok(
    out.toString('base64url') ===
      'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN',
    'the example in the RFC comes out letter by letter',
  );
  const e = createECDH('prime256v1');
  e.setPrivateKey(B('q1dXpw3UpT5VOmu_cf_v6ih07Aems3njxI-JWgLcM94'));
  ok(
    unseal(out, { e, auth: B(auth) }) === 'When I grow up, I want to be a watermelon',
    'and the browser of the example can read it',
  );
}
// ---- addresses strangers may send
const FINE = [
  'https://fcm.googleapis.com/fcm/send/abc:APA91b',
  'https://updates.push.services.mozilla.com/wpush/v2/gAAAA',
  'https://web.push.apple.com/QGx',
  'https://wns2-par02p.notify.windows.com/w/?token=BQYAAAD%2b',
];
for (const u of FINE) ok(pushUrl(u) === u, 'allowed: ' + u);
for (const u of [
  'http://fcm.googleapis.com/fcm/send/abc',
  'https://localhost/fcm/send/abc',
  'https://127.0.0.1/abcdefgh',
  'https://10.0.0.5/abcdefgh',
  'https://169.254.169.254/latest/meta-data',
  'https://[::1]/abcdefghij',
  'https://2130706433/abcdefghi',
  'https://fcm.googleapis.com:8443/fcm/send/x',
  'https://fcm.googleapis.com:443/fcm/send/x',
  'https://fcm.googleapis.com@evil.com/fcm/send',
  'https://user:pw@fcm.googleapis.com/fcm/send',
  'https://fcm.googleapis.com.evil.com/fcm/send',
  'https://evilfcm.googleapis.com/fcm/send/x',
  'https://x.fcm.googleapis.com/fcm/send/x',
  'https://storage.googleapis.com/fcm/send/x',
  'https://evilpush.apple.com/abcdefg',
  'https://push.apple.com/abcdefghijk',
  'https://web.push.apple.com.evil.com/x',
  'https://notify.windows.com/abcdefg',
  'https://evil-notify.windows.com/abc',
  'https://.notify.windows.com/abcdefg',
  'https://a..b.notify.windows.com/abc',
  'https://fcm.googleapis.com./fcm/send/x',
  'https://fcm.googleapis.com\\@evil.com/x',
  'https://fcm.googleapis.com#@evil.com/x',
  'https://fcm.googleapis.com?x=/fcm/send',
  'https://fcm.googleapis.com/',
  'https://fcm.googleapis.com/a#b',
  'https://FCM.googleapis.com/fcm/send/x',
  'https://fcm.googleapis.com/a b',
  'https://fcm.googleapis.com/a\r\nhost: x',
  'https://fcm.googleаpis.com/fcm/send/x',
  'ftp://fcm.googleapis.com/fcm/send',
  'javascript:alert(1)//fcm.googleapis.com',
  '//fcm.googleapis.com/fcm/send/abc',
  'https://fcm.googleapis.com/' + 'a'.repeat(1300),
  '',
  null,
  5,
  {},
  ['https://fcm.googleapis.com/fcm/send/abc'],
])
  ok(pushUrl(u) === null, 'refused: ' + String(u).slice(0, 70));
let nr = 0;
const device = (host = 'https://fcm.googleapis.com/fcm/send/') => {
  const e = createECDH('prime256v1');
  e.generateKeys();
  const auth = randomBytes(16);
  return {
    e,
    auth,
    sub: {
      endpoint: host + 'dev' + ++nr + '-' + randomBytes(12).toString('hex'),
      expirationTime: null,
      keys: { p256dh: e.getPublicKey('base64url'), auth: auth.toString('base64url') },
    },
  };
};
{
  const d = device(),
    k = d.sub.keys,
    w = (o) => readSub({ ...d.sub, keys: { ...k, ...o } });
  ok(!!readSub(d.sub), 'a proper browser key');
  ok(
    !w({ p256dh: b(Buffer.concat([ONE, randomBytes(64)])) }) &&
      !w({ p256dh: b(Buffer.concat([Buffer.from([4]), randomBytes(64)])) }) &&
      !w({ p256dh: k.p256dh.slice(0, 40) }) &&
      !w({ auth: 'AAAA' }) &&
      !w({ auth: null }) &&
      !readSub(null) &&
      !readSub({ endpoint: d.sub.endpoint }) &&
      !w({ p256dh: { length: 87 } }),
    'keys that are no keys are refused',
  );
  function b(x) {
    return x.toString('base64url');
  }
}

// ---- a server with coins of our own making
const dir = mkdtempSync(join(tmpdir(), 'push-test-')),
  M = (i) => ('Coin' + i).padEnd(44, 'x').replaceAll('0', 'o'),
  coins = new Map(),
  lines = [];
let clock = Date.now(),
  answer = () => ({ status: 201 }),
  out = [],
  srv,
  subs;
const coin = (m, o = {}) => {
  const c = { mint: m, symbol: 'PEPE', dex: false, dexAt: null, links: {}, img: '/img/c/x.webp', ...o };
  coins.set(m, c);
  return c;
};
const start = (over = {}) => {
  subs = new Set();
  srv = create({
    dataDir: dir,
    siteDir: '.',
    settings: { domain: 'unpaiddex.fun' },
    mods: {
      info: {
        decorate: (c) => {
          c.hidden = c.symbol === 'HIDDEN';
        },
      },
    },
    log: (...a) => lines.push(a.join(' ')),
    http: { fail },
    now: () => clock,
    engine: {
      on: (k, f) => {
        k === 'open' && subs.add(f);
        return () => subs.delete(f);
      },
      coin: async (m) => coins.get(m) || null,
      peek: (m) => coins.get(m) || null,
    },
    pushFetch: async (url, o) => {
      const r = await answer(url, o);
      if (r instanceof Error) throw r;
      out.push({ url, o, at: clock });
      return { headers: new Headers(), body: null, ...r };
    },
    ...over,
  });
};
const ask = async (
  path,
  body,
  { ip = '1.1.1.1', origin = 'https://unpaiddex.fun', type = 'application/json' } = {},
) => {
  const r = srv.routes.find((r) => r.path === path);
  try {
    return await r.handler(
      { headers: { host: 'unpaiddex.fun', ...(origin && { origin }), 'content-type': type } },
      {},
      { body, ip },
    );
  } catch (e) {
    return { error: e.plain ? e.status : e.stack };
  }
};
const bond = (m, o = {}) => {
    const c = Object.assign(coins.get(m), { dex: true, dexAt: clock, ...o });
    for (const f of subs) f(c);
  },
  n = (t) => srv.db.prepare('SELECT count(*) AS n FROM ' + t).get().n;
start();
const key = (await ask('/api/push')).key;
ok(B(key).length === 65 && B(key)[0] === 4, 'our public key is there');
ok(ownKey(dir).pub === key, 'and stays the same');

// who may ask
{
  const d = device();
  coin(M(1));
  for (const [o, t] of [
    [{ origin: null }, 'without a page'],
    [{ origin: 'https://evil.com' }, 'from another page'],
    [{ origin: 'null' }, 'from a page that hides'],
    [{ type: 'text/plain' }, 'as plain text'],
  ])
    for (const p of ['on', 'off', 'look', 'move'])
      ok(
        (await ask('/api/push/' + p, { sub: d.sub, endpoint: d.sub.endpoint, mint: M(1) }, o)).error === 403,
        `refused ${t}: ${p}`,
      );
  ok(
    (await ask('/api/push/on', { sub: { ...d.sub, endpoint: 'https://127.0.0.1/x/y/z/abcdef' }, mint: M(1) })).error ===
      400 &&
      (await ask('/api/push/on', { sub: d.sub, mint: '../../etc' })).error === 400 &&
      (await ask('/api/push/on', { sub: d.sub })).error === 400 &&
      (await ask('/api/push/on', {})).error === 400,
    'odd things are refused',
  );
  ok((await ask('/api/push/on', { sub: d.sub, mint: M(99) })).error === 404, 'a coin nobody knows');
  coin(M(2), { dex: true, dexAt: clock });
  ok((await ask('/api/push/on', { sub: d.sub, mint: M(2) })).error === 409, 'a coin that has bonded');
  coin(M(3), { symbol: 'HIDDEN' });
  ok((await ask('/api/push/on', { sub: d.sub, mint: M(3) })).error === 404, 'a page that was taken down');
  ok(n('subs') === 0 && n('waits') === 0, 'nothing of that was kept');
}
// one message: right device, right words, right headers
{
  const d = device(),
    other = device(),
    r = await ask('/api/push/on', { sub: d.sub, mint: M(1) });
  await ask('/api/push/on', { sub: d.sub, mint: M(1) });
  coin(M(4));
  await ask('/api/push/on', { sub: other.sub, mint: M(4) });
  ok(r.coins?.[0]?.m === M(1) && r.coins[0].s === 'PEPE' && n('waits') === 2, 'switched on, twice is once');
  ok(
    JSON.stringify((await ask('/api/push/look', { endpoint: d.sub.endpoint })).coins) === JSON.stringify(r.coins),
    'the device can look',
  );
  const cols = srv.db
    .prepare("SELECT name FROM pragma_table_info('subs')")
    .all()
    .map((x) => x.name)
    .join();
  ok(cols === 'id,url,pub,auth,at', 'kept per device: ' + cols);
  bond(M(1));
  bond(M(1));
  await until(() => out.length);
  await wait(300);
  ok(out.length === 1 && out[0].url === d.sub.endpoint, 'one bond, one message, to the one who asked');
  const { o } = out[0],
    h = o.headers,
    msg = JSON.parse(unseal(o.body, d));
  ok(msg.m === M(1) && msg.s === 'PEPE' && msg.t === clock, 'the device can read it: ' + JSON.stringify(msg));
  const [, t, k] = /^vapid t=([^,]+), k=(.+)$/.exec(h.authorization),
    [a, b, sig] = t.split('.'),
    c = JSON.parse(B(b)),
    pk = createPublicKey({
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: B(k).subarray(1, 33).toString('base64url'),
        y: B(k).subarray(33).toString('base64url'),
      },
      format: 'jwk',
    });
  ok(
    k === key &&
      verify('sha256', Buffer.from(a + '.' + b), { key: pk, dsaEncoding: 'ieee-p1363' }, B(sig)) &&
      JSON.parse(B(a)).alg === 'ES256',
    'signed with our key',
  );
  ok(
    c.aud === 'https://fcm.googleapis.com' &&
      c.sub === 'https://unpaiddex.fun' &&
      c.exp * 1000 > clock &&
      c.exp * 1000 <= clock + 24 * 3600e3,
    'for this push service, less than a day, contact is our address, no email',
  );
  ok(
    +h.ttl > 850 &&
      +h.ttl <= 900 &&
      h.urgency === 'high' &&
      h.topic.length === 32 &&
      o.redirect === 'manual' &&
      o.method === 'POST',
    'lives a quarter of an hour, no redirects',
  );
  ok(n('waits') === 1 && n('subs') === 1, 'afterwards nothing of that device is left');
}
// restarts
{
  out = [];
  const d = device();
  coin(M(5));
  coin(M(6));
  await ask('/api/push/on', { sub: d.sub, mint: M(5) });
  await ask('/api/push/on', { sub: d.sub, mint: M(6) });
  bond(M(5));
  await until(() => out.length);
  await srv.stop();
  start();
  bond(M(5));
  await srv.look();
  srv.pump();
  await wait(300);
  ok(out.length === 1, 'the same bond again after a restart: no second message');
  ok((await ask('/api/push')).key === key, 'the key is the same after a restart');
  // it bonded while the server was away: found by looking
  await srv.stop();
  Object.assign(coins.get(M(6)), { dex: true, dexAt: clock - 5 * 60e3 });
  start();
  await srv.look();
  await until(() => out.length > 1);
  ok(
    out.length === 2 && JSON.parse(unseal(out[1].o.body, d)).m === M(6) && +out[1].o.headers.ttl <= 600,
    'bonded while we were away: told, with what is left of the time',
  );
  await srv.look();
  await wait(200);
  ok(out.length === 2, 'and only once');
  // killed in the middle of sending
  out = [];
  coin(M(7));
  await ask('/api/push/on', { sub: d.sub, mint: M(7) });
  let free;
  answer = () =>
    new Promise((r) => {
      free = () => r({ status: 201 });
    });
  bond(M(7));
  await until(() => free);
  const half = srv.db.prepare('SELECT busy FROM waits WHERE mint=?').get(M(7))?.busy;
  free();
  await until(() => out.length);
  await wait(200);
  ok(half === 1, 'marked before it goes out');
  answer = () => ({ status: 201 });
  coin(M(8));
  await ask('/api/push/on', { sub: d.sub, mint: M(8) });
  srv.db.exec('UPDATE waits SET busy=1');
  await srv.stop();
  start();
  out = [];
  bond(M(8));
  await wait(250);
  ok(!out.length, 'killed while sending: rather none than two');
  // too late
  coin(M(9));
  await ask('/api/push/on', { sub: d.sub, mint: M(9) });
  Object.assign(coins.get(M(9)), { dex: true, dexAt: clock - 3600e3 });
  await srv.look();
  await wait(200);
  ok(!out.length && n('waits') === 0, 'an hour later nobody is told');
  coin(M(10));
  await ask('/api/push/on', { sub: d.sub, mint: M(10) });
  Object.assign(coins.get(M(10)), { dex: true, dexAt: null });
  await srv.look();
  await wait(100);
  ok(!out.length && n('waits') === 1, 'bonded, but nobody knows when: not told as if it were new');
  clock += 16 * 60e3;
  await srv.look();
  ok(n('waits') === 0 && !out.length, 'and dropped after a quarter of an hour');
}
// push services that say no
{
  out = [];
  const D = [404, 410, 302, 403, 400].map((s) => ({ s, ...device() })),
    code = new Map(D.map((d) => [d.sub.endpoint, d.s]));
  coin(M(11));
  coin(M(12));
  for (const d of D) {
    await ask('/api/push/on', { sub: d.sub, mint: M(11) });
    await ask('/api/push/on', { sub: d.sub, mint: M(12) });
  }
  answer = (u) => ({ status: code.get(u), headers: new Headers({ location: 'http://127.0.0.1/secret' }) });
  bond(M(11));
  await until(() => out.length === 5);
  await wait(300);
  ok(out.length === 5 && out.every((x) => x.url.startsWith('https://fcm.')), 'a redirect is not followed');
  ok(
    n('subs') === 3 && n('waits') === 3,
    'gone devices (404, 410) are forgotten with all their coins, the others keep the other coin',
  );
  out = [];
  let turn = 0;
  answer = () =>
    ++turn === 1
      ? new Error('no line')
      : turn === 2
        ? { status: 500 }
        : turn === 3
          ? { status: 429, headers: new Headers({ 'retry-after': '20' }) }
          : { status: 201 };
  srv.db.exec('DELETE FROM waits; DELETE FROM subs');
  const d = device();
  coin(M(13));
  await ask('/api/push/on', { sub: d.sub, mint: M(13) });
  bond(M(13));
  await until(() => turn === 1);
  await wait(250);
  srv.pump();
  await wait(100);
  ok(turn === 1, 'not again at once');
  clock += 5e3;
  srv.pump();
  await until(() => turn === 2);
  await wait(250);
  clock += 13e3;
  srv.pump();
  await until(() => turn === 3);
  await wait(250);
  clock += 15e3;
  srv.pump();
  await wait(150);
  ok(turn === 3, 'waits as long as the push service says');
  clock += 25e3;
  srv.pump();
  await until(() => turn === 4);
  await wait(250);
  ok(turn === 4 && n('waits') === 0, 'no line, 500, 429: tried again until it is out');
  answer = () => ({ status: 500 });
  out = [];
  coin(M(14));
  await ask('/api/push/on', { sub: d.sub, mint: M(14) });
  bond(M(14));
  for (let i = 0; i < 12; i++) {
    await wait(170);
    clock += 200e3;
    srv.pump();
  }
  ok(out.length >= 3 && out.length <= 6 && n('waits') === 0, `never answers: given up after ${out.length} tries`);
  answer = () => ({ status: 201 });
}
// limits, switching off, age
{
  const d = device();
  for (let i = 20; i < 31; i++) coin(M(i));
  const l = [];
  for (let i = 20; i < 31; i++) l.push(await ask('/api/push/on', { sub: d.sub, mint: M(i) }));
  ok(l[9].coins?.length === 10 && l[10].error === 409, 'ten coins per device');
  ok((await ask('/api/push/off', { endpoint: d.sub.endpoint, mint: M(20) })).coins.length === 9, 'one off');
  const file = join(dir, 'push', 'push.db');
  ok(readFileSync(file).includes(d.sub.endpoint), '(the address stands in the file)');
  ok(
    (await ask('/api/push/off', { endpoint: d.sub.endpoint })).coins.length === 0 && n('subs') === 0,
    'all off: the row is gone',
  );
  ok(
    !readFileSync(file).includes(d.sub.endpoint) && !readFileSync(file).includes(d.sub.keys.auth),
    'and its letters are gone from the file too',
  );
  let no = 0;
  for (let i = 0; i < 45; i++)
    if ((await ask('/api/push/on', { sub: device().sub, mint: M(20) }, { ip: '9.9.9.9' })).error === 429) no++;
  ok(no === 45 - MAX.newPerHour, `new devices per visitor: ${45 - no} in an hour`);
  ok(
    !(await ask('/api/push/on', { sub: device().sub, mint: M(20) }, { ip: '9.9.9.8' })).error,
    'somebody else still can',
  );
  const was = MAX.devices;
  MAX.devices = n('subs');
  ok(
    (await ask('/api/push/on', { sub: device().sub, mint: M(20) }, { ip: '8.8.8.8' })).error === 503,
    'a limit for all together',
  );
  MAX.devices = was;
  clock += 8 * 864e5;
  srv.tidy();
  ok(n('subs') === 0 && n('waits') === 0 && n('bonds') === 0, 'after seven days everything is deleted');
  const a = device(),
    b = device();
  await ask('/api/push/on', { sub: a.sub, mint: M(21) });
  await ask('/api/push/move', { old: a.sub.endpoint, sub: b.sub });
  ok(
    (await ask('/api/push/look', { endpoint: a.sub.endpoint })).coins.length === 0 &&
      (await ask('/api/push/look', { endpoint: b.sub.endpoint })).coins.length === 1 &&
      n('subs') === 1,
    'a browser that changes its address keeps its coins',
  );
  ok(
    (await ask('/api/push/move', { old: device().sub.endpoint, sub: device().sub })).coins.length === 0 &&
      n('subs') === 1,
    'an unknown one gets nothing',
  );
}
// strangers' names, pages taken down
{
  out = [];
  const d = device();
  const words = [
    ['\u202Eevil\u200B\n\nPEPE', 'evil PEPE'],
    ['<img src=x>', '<img src=x>'],
    ['A'.repeat(60), 'A'.repeat(13) + '…'],
    ['', M(43).slice(0, 4) + '…' + M(43).slice(-4)],
  ];
  for (const [i, [s]] of words.entries()) {
    coin(M(40 + i), { symbol: s });
    await ask('/api/push/on', { sub: d.sub, mint: M(40 + i) });
    bond(M(40 + i));
    await until(() => out.length === i + 1);
    const got = JSON.parse(unseal(out[i].o.body, d)).s;
    ok(got === words[i][1], `name: ${JSON.stringify(got)}`);
  }
  coin(M(50));
  await ask('/api/push/on', { sub: d.sub, mint: M(50) });
  bond(M(50), { symbol: 'HIDDEN' });
  await wait(200);
  ok(
    out.length === words.length && !srv.db.prepare('SELECT 1 FROM waits WHERE mint=?').get(M(50)),
    'a page that was taken down is not announced',
  );
}
// many at once
{
  out = [];
  srv.db.exec('DELETE FROM waits; DELETE FROM subs');
  const L = Array.from({ length: 1500 }, () => device());
  coin(M(60));
  srv.db.exec('BEGIN');
  for (const d of L) {
    const s = readSub(d.sub);
    srv.db.prepare('INSERT INTO subs VALUES(?,?,?,?,?)').run(d.sub.endpoint.slice(-24), s.url, s.pub, s.auth, clock);
    srv.db
      .prepare('INSERT INTO waits(id,mint,sym,at) VALUES(?,?,?,?)')
      .run(d.sub.endpoint.slice(-24), M(60), 'PEPE', clock);
  }
  srv.db.exec('COMMIT');
  let at = 0,
    most = 0,
    block = 0,
    last = performance.now();
  const tick = setInterval(() => {
    const t = performance.now();
    block = Math.max(block, t - last - 5);
    last = t;
  }, 5);
  answer = async () => {
    most = Math.max(most, ++at);
    await wait(30);
    at--;
    return { status: 201 };
  };
  const t = performance.now();
  bond(M(60));
  await until(() => n('waits') === 0, 30e3);
  clearInterval(tick);
  const s = (performance.now() - t) / 1000;
  ok(
    out.length === 1500 && new Set(out.map((x) => x.url)).size === 1500 && most <= MAX.once,
    `1500 devices, each once, ${s.toFixed(1)} s, at most ${most} at a time, longest pause for everybody else ${block.toFixed(0)} ms`,
  );
  console.log(`      1500 devices in ${s.toFixed(1)} s, longest pause ${block.toFixed(0)} ms`);
}
// the helper in the browser: what it shows, where a tap goes, and that it keeps nothing
{
  const code = readFileSync(new URL('../site/sw.js', import.meta.url), 'utf8'),
    on = {},
    did = [];
  let windows = [];
  const reg = {
    showNotification: async (t, o) => did.push(['show', t, o]),
    pushManager: { subscribe: async (o) => (did.push(['subscribe', o.userVisibleOnly]), { endpoint: 'new' }) },
  };
  new Function('self', 'fetch', code)(
    {
      addEventListener: (k, f) => {
        on[k] = f;
      },
      skipWaiting() {},
      registration: reg,
      clients: { claim() {}, matchAll: async () => windows, openWindow: async (u) => did.push(['open', u]) },
    },
    async (u, o) => did.push(['fetch', u, JSON.parse(o.body)]),
  );
  const run = async (k, e) => {
      did.length = 0;
      const w = [];
      on[k]({ ...e, waitUntil: (p) => w.push(p) });
      await Promise.all(w);
      return did;
    },
    push = (d) =>
      run('push', {
        data: {
          json: () => {
            if (d === null) throw new Error('x');
            return d;
          },
        },
      }),
    tap = async (m) => {
      let shut = 0;
      const r = await run('notificationclick', { notification: { data: { m }, close: () => shut++ } });
      return shut === 1 && r[0]?.join(' ');
    };
  ok(!on.fetch && !/caches|indexedDB/.test(code), 'the helper keeps no pages and no files');
  let [[, t, o]] = await push({ m: M(1), s: 'PEPE', t: 5, i: 1 });
  ok(
    t === 'PEPE bonded.' && o.body === 'Its dex is open.' && o.icon === `/img/c/${M(1)}.webp` && o.data.m === M(1),
    'message: ' + t + ' ' + o.body,
  );
  for (const d of [null, {}, { m: 'https://evil.com', s: 'X', i: 1 }]) {
    [[, t, o]] = await push(d);
    ok(
      t === 'A coin you follow bonded.' && o.icon === '/img/brand/icon-192.png' && o.data.m === null,
      'a broken message still shows something harmless',
    );
  }
  const evm = '0x' + 'ab'.repeat(20);
  ok(
    (await tap(M(1))) === 'open /c/' + M(1) && (await tap(evm)) === 'open /c/' + evm,
    'a tap opens the dex of the coin',
  );
  ok((await tap('//evil.com')) === 'open /' && (await tap(null)) === 'open /', 'and never another site');
  windows = [
    { url: 'https://unpaiddex.fun/' },
    { url: 'https://unpaiddex.fun/c/' + M(1), focus: async () => did.push(['focus']) },
  ];
  ok((await tap(M(1))) === 'focus', 'already open: that window comes to the front');
  let r = await run('pushsubscriptionchange', { oldSubscription: { endpoint: 'old', options: {} } });
  ok(
    r[0][0] === 'subscribe' && r[1][1] === '/api/push/move' && r[1][2].old === 'old' && r[1][2].sub.endpoint === 'new',
    'a new push address is handed to our server',
  );
  r = await run('pushsubscriptionchange', {});
  ok(!r.length, 'nothing known: nothing sent');
  const man = JSON.parse(readFileSync(new URL('../site/app.webmanifest', import.meta.url)));
  ok(
    man.name === 'Unpaid' &&
      man.display === 'standalone' &&
      man.start_url === '/' &&
      man.icons.every((i) => readFileSync(new URL('../site' + i.src, import.meta.url)).length > 500),
    'name, icons and full screen for the home screen',
  );
}
await srv.stop();
const text = lines.join('\n'),
  secret = JSON.parse(readFileSync(join(dir, 'keys', 'push.json'))).d;
ok(
  !text.includes(secret) && !/googleapis|APA91b|https:/.test(text),
  'neither the key nor a push address is ever in the log',
);
ok(!lines.some((l) => /TypeError|SQLITE|BEGIN/i.test(l)), 'no stumbling in the log');
ok(
  !create({ ...{ dataDir: dir, engine: {}, http: {}, mods: {} }, settings: { push: false } }).routes,
  'can be switched off in the settings',
);
rmSync(dir, { recursive: true, force: true });
console.log(`push ${good} ok, ${bad} bad`);
process.exit(bad ? 1 : 0);
