// The alerts in a real Chrome. node tools/alerts-check.mjs <part> [url] [folder for pictures]
//   states  every state of the button and the window, with a made-up race and no push service
//   play    a real subscription at the browser's real push service, a played bond, and the message has to arrive. Starts its own copy on 4958.
//   real    follows ten real coins close to their bond and waits until one of them really bonds (up to 25 minutes)
import { spawn } from 'node:child_process';
import { createECDH, randomBytes } from 'node:crypto';
import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright-core';
const [part = 'states', base0 = 'http://localhost:4956', pics = tmpdir()] = process.argv.slice(2),
  root = join(dirname(fileURLToPath(import.meta.url)), '..');
let good = 0,
  bad = 0,
  base = base0;
const ok = (v, t) => {
    v ? good++ : bad++;
    console.log(v ? '  ok  ' : '  BAD ', t);
  },
  wait = (ms) => new Promise((r) => setTimeout(r, ms)),
  until = async (f, ms) => {
    const t = Date.now();
    for (;;) {
      const v = await f();
      if (v || Date.now() - t > ms) return v;
      await wait(400);
    }
  };
// Playwright's own switches cut the line to the push service, so here Chrome starts plain, with an empty profile of its own. The first alert in a
// new profile takes about half a minute, because Chrome signs in at its push service first.
const profile = async (port) => {
  const dir = mkdtempSync(join(tmpdir(), 'alerts-')),
    exe = [process.env.PROGRAMFILES, process.env['PROGRAMFILES(X86)'], process.env.LOCALAPPDATA]
      .map((d) => join(d || '', 'Google/Chrome/Application/chrome.exe'))
      .find(existsSync),
    k = spawn(
      exe,
      [
        '--headless=new',
        `--remote-debugging-port=${port}`,
        `--user-data-dir=${dir}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--window-size=1440,900',
        'about:blank',
      ],
      { stdio: 'ignore' },
    );
  const br = await until(() => chromium.connectOverCDP('http://127.0.0.1:' + port).catch(() => null), 15e3);
  return {
    cx: br.contexts()[0],
    end: async () => {
      const cdp = await br.newBrowserCDPSession();
      await cdp.send('Browser.close').catch(() => {});
      await wait(1500);
      k.kill();
      try {
        rmSync(dir, { recursive: true, force: true, maxRetries: 8, retryDelay: 300 });
      } catch {}
    },
  };
};
const shown = (p) =>
  p.evaluate(async () =>
    (await (await navigator.serviceWorker.getRegistration('/')).getNotifications()).map((n) => ({
      title: n.title,
      body: n.body,
      tag: n.tag,
      icon: new URL(n.icon).pathname,
      m: n.data?.m,
    })),
  );
const label = (p) => p.evaluate(() => document.querySelector('#follow .bell')?.innerText.trim() ?? null);

if (part === 'play' || part === 'real') {
  const kids = [];
  let news = null,
    played = null;
  if (part === 'play') {
    // a copy of our server that gets everything from the live site, only the news of one bond is ours
    const live = 'https://unpaiddex.fun',
      px = createServer(async (q, s) => {
        try {
          const ac = new AbortController();
          s.on('close', () => ac.abort());
          const r = await fetch(live + q.url, { signal: ac.signal });
          if (played && q.url === '/api/coin/' + played.mint) {
            s.writeHead(200, { 'content-type': 'application/json' });
            return s.end(JSON.stringify(played));
          }
          s.writeHead(r.status, { 'content-type': r.headers.get('content-type') || 'text/plain' });
          if (/live\?all/.test(q.url)) news = s;
          for await (const x of r.body) s.write(x);
          s.end();
        } catch {
          s.destroy();
        }
      });
    await new Promise((r) => px.listen(4957, '127.0.0.1', r));
    const data = mkdtempSync(join(tmpdir(), 'alerts-data-')),
      k = spawn(
        process.execPath,
        ['--no-warnings', 'server/server.mjs', '--from', 'http://127.0.0.1:4957', '--port', '4958', '--data', data],
        { cwd: root, windowsHide: true },
      );
    let out = '';
    k.stdout.on('data', (d) => (out += d));
    k.stderr.on('data', (d) => (out += d));
    kids.push(() => {
      k.kill();
      px.closeAllConnections();
      px.close();
      console.log(
        out
          .split('\n')
          .filter((l) => /push|error/i.test(l))
          .join('\n'),
      );
      setTimeout(() => rmSync(data, { recursive: true, force: true, maxRetries: 5 }), 800);
    });
    base = 'http://localhost:4958';
    await until(
      () =>
        fetch(base + '/api/push').then(
          (r) => r.ok,
          () => false,
        ),
      15e3,
    );
    await until(() => news, 8000);
  }
  const { cx, end } = await profile(part === 'play' ? 9371 : 9372);
  await cx.grantPermissions(['notifications'], { origin: base });
  const p = await cx.newPage();
  await p.setViewportSize({ width: 1440, height: 1000 });
  await p.goto(base + '/?view=race');
  await until(() => p.evaluate(() => document.querySelectorAll('.run').length > 2), 15e3);
  await wait(1500);
  const many = part === 'real' ? 10 : 1,
    got = new Map();
  for (let i = 0; i < many * 3 && got.size < many; i++) {
    const m = await p.evaluate(
      (had) => {
        const r = [...document.querySelectorAll('.run:not(.away)')]
          .map((n) => [n.querySelector('.name').getAttribute('href').slice(3), n])
          .find((x) => !had.includes(x[0]));
        r?.[1].querySelector('.go').click();
        return r?.[0];
      },
      [...got.keys()],
    );
    if (!m) {
      await wait(3000);
      continue;
    }
    await wait(200);
    const sym = await p.evaluate(() => document.querySelector('#me b').textContent);
    await p.click('#follow .bell');
    const y = await until(async () => (await label(p)) === 'Alert on', got.size > 1 ? 10e3 : 60e3);
    got.set(m, sym);
    if (!y) {
      ok(false, `alert for ${sym}: ${await p.evaluate(() => document.querySelector('#toast')?.textContent)}`);
      break;
    }
    await p.evaluate(() => document.querySelector('dialog')?.close());
    await wait(300);
  }
  const sub = await p.evaluate(async () => {
    const s = await (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription();
    return s && new URL(s.endpoint).host;
  });
  ok(!!sub, `subscribed at the real push service ${sub}, ${got.size} coins: ${[...got.values()].join(', ')}`);
  if (sub) {
    if (part === 'play') {
      const m = [...got.keys()][0],
        c = await (await fetch(base + '/api/coin/' + m)).json();
      await p.goto('about:blank');
      played = { ...c, dex: true, dexAt: Date.now(), progress: 100, stage: 'pool' };
      const t = Date.now();
      news.write(`event: open\ndata: ${JSON.stringify(played)}\n\n`);
      console.log('      our page is closed, the bond is played');
      await wait(6000);
      console.log(
        `      ${cx.pages().filter((x) => x.url().startsWith(base)).length} of our pages open, ${cx.serviceWorkers().length} helpers seen`,
      );
      await p.goto(base + '/about');
      const l = await until(async () => {
        const x = await shown(p);
        return x.length && x;
      }, 30e3);
      ok(
        l &&
          l.length === 1 &&
          l[0].m === m &&
          l[0].title === got.get(m) + ' bonded.' &&
          l[0].body === 'Its dex is open.',
        `the message arrived while no page of ours was open (looked after ${((Date.now() - t) / 1000).toFixed(1)} s): ${JSON.stringify(l)}`,
      );
      await p.goto(base + '/');
      await wait(2500);
      ok(
        /bonded/.test(await p.evaluate(() => document.querySelector('#me').innerText)) &&
          !(await p.evaluate(() => localStorage.getItem('unpaid.alerts'))),
        'back on the page: it bonded, and the alert is used up',
      );
      news.write(`event: open\ndata: ${JSON.stringify(played)}\n\n`);
      await p.evaluate(async () => {
        for (const n of await (await navigator.serviceWorker.getRegistration('/')).getNotifications()) n.close();
      });
      await wait(6000);
      ok((await shown(p)).length === 0, 'the same news again: no second message');
    } else {
      const t = Date.now();
      let l = null;
      while (Date.now() - t < 25 * 60e3 && !l) {
        await wait(5000);
        const x = await shown(p).catch(() => []);
        if (x.length) l = x;
      }
      const c = l && (await (await fetch('https://unpaiddex.fun/api/coin/' + l[0].m)).json());
      ok(
        !!l && c.dex && got.has(l[0].m),
        l
          ? `${l[0].title} ${l[0].body} After ${((Date.now() - t) / 60e3).toFixed(1)} min. ${l[0].m} bonded ${new Date(c.dexAt).toISOString()}, message seen ${new Date().toISOString()}`
          : 'no coin bonded in this time',
      );
    }
  }
  await end();
  kids.forEach((f) => f());
}

// ---- the page itself. The push service is played, our own server is real.
if (part === 'states') {
  const br = await chromium.launch({ channel: 'chrome' }),
    keys = () => {
      const e = createECDH('prime256v1');
      e.generateKeys();
      return { p256dh: e.getPublicKey('base64url'), auth: randomBytes(16).toString('base64url') };
    };
  const play = (o) => {
    // runs in the page, before everything else
    const st = (window.__st = { perm: sessionStorage.p || o.perm || 'default', asks: 0, subs: 0 }),
      sub = {
        endpoint: o.endpoint,
        options: {},
        toJSON() {
          return { endpoint: o.endpoint, keys: o.keys };
        },
        async unsubscribe() {
          localStorage.removeItem('_sub');
          st.un = true;
          return true;
        },
      };
    if (o.none) {
      delete window.PushManager;
      delete window.Notification;
      return;
    }
    Object.defineProperty(Notification, 'permission', { get: () => st.perm });
    Notification.requestPermission = async () => {
      st.asks++;
      await new Promise((r) => setTimeout(r, 250));
      if (o.say !== 'default') st.perm = sessionStorage.p = o.say || 'granted';
      return o.say || 'granted';
    };
    PushManager.prototype.subscribe = async (x) => {
      st.subs++;
      if (o.broken) throw new DOMException('push service error', 'AbortError');
      localStorage.setItem('_sub', '1');
      sub.options = { applicationServerKey: x.applicationServerKey.buffer };
      st.visible = x.userVisibleOnly;
      return sub;
    };
    PushManager.prototype.getSubscription = async () => (localStorage.getItem('_sub') ? sub : null);
  };
  const IP = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko)',
    UA = {
      safari: IP + ' Version/18.5 Mobile/15E148 Safari/604.1',
      x: IP + ' Mobile/15E148 Twitter for iPhone/10.70',
      app: IP + ' Mobile/15E148',
      droid:
        'Mozilla/5.0 (Linux; Android 15; Pixel 9; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/143.0.0.0 Mobile Safari/537.36',
    };
  const open = async (o = {}, ua, phone = true) => {
    const cx = await br.newContext({
        viewport: phone ? { width: 390, height: 844 } : { width: 1440, height: 900 },
        isMobile: phone,
        hasTouch: phone,
        deviceScaleFactor: 2,
        ...(ua && { userAgent: ua }),
      }),
      p = await cx.newPage();
    p.errs = [];
    p.calls = [];
    p.on('pageerror', (e) => p.errs.push(e.message));
    p.on('request', (r) => /\/api\/push/.test(r.url()) && p.calls.push(new URL(r.url()).pathname));
    await p.addInitScript(
      `(${play})(${JSON.stringify({ keys: keys(), endpoint: 'https://fcm.googleapis.com/fcm/send/check-' + randomBytes(9).toString('hex'), ...o })})`,
    );
    if (o.standalone)
      await p.addInitScript(() => {
        Object.defineProperty(navigator, 'standalone', { value: true });
      });
    await p.goto(base + '/');
    await until(() => p.evaluate(() => document.querySelectorAll('.run').length > 3), 12e3);
    await wait(900);
    return p;
  };
  const go = (p, i) =>
      p.evaluate((i) => {
        const n = [...document.querySelectorAll('.run:not(.away)')][i];
        n.querySelector('.go').click();
        return n.querySelector('.name').getAttribute('href').slice(3);
      }, i),
    tap = async (p, w = 900) => {
      await p.click('#follow .bell');
      await wait(w);
    },
    box = (p) => p.evaluate(() => document.querySelector('dialog')?.innerText.replace(/\s+/g, ' ').trim() ?? null),
    shut = async (p) => {
      await p.evaluate(() => document.querySelector('dialog .btn')?.click());
      await wait(200);
    },
    toast = (p) => p.evaluate(() => document.querySelector('#toast.on')?.textContent ?? null),
    st = (p) => p.evaluate(() => window.__st),
    snap = (p, n) => p.screenshot({ path: join(pics, n + '.png') });
  await Promise.all([
    (async () => {
      for (const phone of [true, false]) {
        const t = phone ? 'phone: ' : '',
          p = await open({}, null, phone);
        const m = await go(p, 1);
        await wait(500);
        let s = await st(p);
        ok(
          s.asks === 0 &&
            s.subs === 0 &&
            !p.calls.length &&
            !(await p.evaluate(async () => (await navigator.serviceWorker.getRegistrations()).length)),
          t + 'nothing is asked or loaded before a tap',
        );
        ok((await label(p)) === (phone ? 'Alert me' : 'Tell me when it bonds'), t + 'button: ' + (await label(p)));
        await snap(p, (phone ? 'p' : 'd') + '-off');
        await p.click('#follow .bell');
        await wait(120);
        ok(/^Allow it/.test(await label(p)), t + 'while the browser asks: ' + (await label(p)));
        await wait(1500);
        s = await st(p);
        ok(
          s.asks === 1 &&
            s.subs === 1 &&
            s.visible === true &&
            (await label(p)) === 'Alert on' &&
            /^You get a message when it bonds.*We keep your browser’s push address and these coins, nothing else/.test(
              await box(p),
            ),
          t + 'on: ' + (await box(p)),
        );
        await snap(p, (phone ? 'p' : 'd') + '-on');
        await shut(p);
        await go(p, 2);
        await wait(300);
        ok(/^(Alert me|Tell me)/.test(await label(p)), t + 'another coin has its own alert');
        await tap(p);
        ok(
          /^You get a message when/.test(await toast(p)) && !(await box(p)),
          t + 'second one: only a short word: ' + (await toast(p)),
        );
        await tap(p, 300);
        ok(
          (await box(p)).match(/Switch off/g)?.length === 2 && /Switch all off/.test(await box(p)),
          t + 'both in the window',
        );
        await snap(p, (phone ? 'p' : 'd') + '-two');
        await p.evaluate(() => document.querySelector('dialog li:last-child button').click());
        await wait(700);
        ok((await box(p)).match(/Switch off/g)?.length === 1, t + 'one switched off');
        await shut(p);
        await p.reload();
        await wait(2600);
        ok(
          (await label(p)) === 'Alert on' &&
            p.calls.includes('/api/push/look') &&
            (await p.evaluate(() =>
              [...document.querySelectorAll('footer .foot')].some((b) => !b.hidden && b.textContent === 'Alerts: 1'),
            )),
          t + 'after a reload it is still on, the server was asked',
        );
        await p.evaluate(() => scrollTo(0, 1600));
        await wait(600);
        const f = await p.evaluate(() => {
          const r = document.querySelector('#me').getBoundingClientRect(),
            l = [...document.querySelectorAll('#me .who,#me .bell,#me .off')].map((n) => n.getBoundingClientRect());
          return (
            document.querySelector('#follow').classList.contains('float') &&
            r.top > 0 &&
            r.bottom <= innerHeight &&
            r.left >= 0 &&
            r.right <= innerWidth &&
            l.every((x, i) => !i || x.left >= l[i - 1].right - 1) &&
            l.at(-1).right <= r.right
          );
        });
        ok(f, t + 'scrolled away it comes along, nothing overlaps');
        await snap(p, (phone ? 'p' : 'd') + '-float');
        await p.evaluate(() => scrollTo(0, 0));
        await wait(400);
        ok(
          await p.evaluate(() => {
            const l = [...document.querySelectorAll('#me .pic,#me .who,#me .bell,#me .off')].map((n) =>
              n.getBoundingClientRect(),
            );
            return (
              l.every((x, i) => !i || x.left >= l[i - 1].right - 1) &&
              document.documentElement.scrollWidth <= innerWidth
            );
          }),
          t + 'the strip fits',
        );
        await p.click('#me .off');
        await wait(800);
        ok(
          /off too/.test(await toast(p)) &&
            (await st(p)).un &&
            !(await p.evaluate(() => localStorage.getItem('unpaid.alerts'))),
          t + 'let go: the alert is off too, the address is thrown away',
        );
        ok(!p.errs.length, t + 'no errors ' + p.errs.slice(0, 2));
        await p.context().close();
      }
    })(),
    (async () => {
      const p = await open({ say: 'denied' });
      await go(p, 0);
      await tap(p);
      ok(
        /^Your browser blocks alerts/.test(await box(p)) && (await label(p)) === 'Blocked',
        'said no: ' + (await box(p)),
      );
      await snap(p, 'p-blocked');
      await shut(p);
      await tap(p, 300);
      ok(/^Your browser blocks alerts/.test(await box(p)) && (await st(p)).asks === 1, 'asked only once');
      await p.context().close();
    })(),
    (async () => {
      const p = await open({ say: 'default' });
      await go(p, 0);
      await tap(p);
      ok(
        (await toast(p)) === 'Not switched on' && (await label(p)) === 'Alert me' && (await st(p)).subs === 0,
        'closed the question: ' + (await toast(p)),
      );
      await p.context().close();
    })(),
    (async () => {
      const p = await open({ broken: 1 });
      await go(p, 0);
      await tap(p, 1200);
      ok(
        /did not set it up. Nothing is saved/.test(await toast(p)) &&
          (await label(p)) === 'Alert me' &&
          !p.calls.includes('/api/push/on'),
        'push service of the browser fails: ' + (await toast(p)),
      );
      await p.context().close();
    })(),
    (async () => {
      const p = await open();
      await p.route('**/api/push/on', (r) =>
        r.fulfill({ status: 409, json: { error: 'That is 10 coins already. Switch one off first.' } }),
      );
      await go(p, 0);
      await tap(p, 1200);
      ok(
        /10 coins already/.test(await toast(p)) && (await st(p)).un && (await label(p)) === 'Alert me',
        'our server says no: ' + (await toast(p)),
      );
      await p.context().close();
    })(),
    (async () => {
      const p = await open();
      await go(p, 0);
      await tap(p, 1300);
      await shut(p);
      await p.route('**/api/push/look', (r) => r.fulfill({ json: { coins: [] } }));
      await p.reload();
      await wait(2600);
      ok((await label(p)) === 'Alert me', 'the server no longer has it: shown as off');
      await p.context().close();
    })(),
    ...[
      [
        'safari',
        { none: 1 },
        /^One step on iPhone Alerts work from your home screen: tap Share, then Add to Home Screen\./,
        'iPhone, Safari',
      ],
      ['x', { none: 1 }, /^Open it in Safari first/, 'iPhone, inside the X app'],
      ['app', { none: 1, standalone: 1 }, /iOS 16\.4/, 'old iPhone, from the home screen'],
      ['droid', { none: 1 }, /^Open it in Chrome first/, 'Android, inside another app'],
      [null, { none: 1 }, /^Not possible in this browser/, 'a browser without push'],
    ].map(async ([ua, o, re, t]) => {
      const p = await open(o, UA[ua]);
      await go(p, 0);
      await wait(300);
      await tap(p, 400);
      ok(re.test(await box(p)), t + ': ' + (await box(p)));
      if (ua === 'safari') {
        await snap(p, 'p-iphone');
        await shut(p);
        await p.evaluate(() => scrollTo(0, 1e6));
        await wait(500);
        ok(
          await p.evaluate(() =>
            [...document.querySelectorAll('footer .foot')].some((b) => !b.hidden && /home screen/.test(b.textContent)),
          ),
          'iPhone: the way to the home screen is in the footer',
        );
        await snap(p, 'p-foot');
      }
      ok(!p.errs.length, t + ': no errors ' + p.errs.slice(0, 2));
      await p.context().close();
    }),
  ]);
  // the app
  const p = await (await br.newContext()).newPage(),
    cdp = await p.context().newCDPSession(p);
  await p.goto(base + '/about');
  await cdp.send('Page.enable');
  const man = await cdp.send('Page.getAppManifest');
  ok(
    !man.errors.length && /app\.webmanifest$/.test(man.url),
    'the browser reads the manifest without a complaint, on other pages too',
  );
  const inst = await cdp.send('Page.getInstallabilityErrors').catch((e) => ({ installabilityErrors: [e.message] }));
  ok(
    !inst.installabilityErrors.filter((e) => e.errorId !== 'in-incognito').length,
    'it can be installed ' + JSON.stringify(inst.installabilityErrors),
  );
  await br.close();
}
console.log(part, good, 'ok', bad, 'bad');
setTimeout(() => process.exit(bad ? 1 : 0), 1200);
