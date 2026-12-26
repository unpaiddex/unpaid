// Alerts: a message on this device when a coin you follow bonds, also when the page is closed. Off until somebody taps the button, and only
// then the browser asks. No account: our server gets the browser's push address and the coins, and forgets both when the alert is switched off.
import { $, api, el, toast } from './common.js';
import { COIN } from './chains.js';

const KEY = 'unpaid.alerts',
  ua = navigator.userAgent,
  ios = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
const asApp = () => matchMedia('(display-mode:standalone)').matches || navigator.standalone === true,
  can = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;
// apps like X open links in a small browser of their own, which can do none of this
const boxed =
  !asApp() && (ios ? !/Safari\//.test(ua) || /Twitter|FBA[NV]|Instagram|Telegram/.test(ua) : /; wv\)/.test(ua));
/** What this browser can do: ask, blocked, or why not (boxed: inside another app, home: iPhone, first the home screen, old: iPhone too old, never). */
export const able = () =>
  can
    ? Notification.permission === 'denied'
      ? 'blocked'
      : 'ask'
    : boxed
      ? 'boxed'
      : ios
        ? asApp()
          ? 'old'
          : 'home'
        : 'never';

const read = () => {
  try {
    const l = JSON.parse(localStorage.getItem(KEY));
    return Array.isArray(l)
      ? l
          .filter((x) => COIN.test(x?.m))
          .slice(0, 10)
          .map((x) => ({ m: x.m, s: String(x.s || '').slice(0, 20) }))
      : [];
  } catch {
    return [];
  }
};
let list = read(),
  busy = false,
  now = null,
  dlg = null,
  offer = null;
const on = (m) => list.some((x) => x.m === m);
const keep = (l) => {
  list = (Array.isArray(l) ? l : []).filter((x) => COIN.test(x?.m));
  try {
    list.length ? localStorage.setItem(KEY, JSON.stringify(list)) : localStorage.removeItem(KEY);
  } catch {}
  draw();
};
const sub0 = async () => (await navigator.serviceWorker.getRegistration('/'))?.pushManager.getSubscription();

const sign = () => {
  const i = el('i', { class: 'ring2' });
  i.innerHTML =
    '<svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M6 9a6 6 0 0 1 12 0c0 6 2.5 7.5 2.5 7.5h-17S6 15 6 9"/><path d="M10 20.5a2.3 2.3 0 0 0 4 0"/></svg>';
  return i;
};
const draw = () => {
  if (now) {
    const y = on(now.P.m),
      no = able() === 'blocked',
      t =
        busy === 'on'
          ? ['One moment', 'Moment']
          : busy
            ? ['Allow it in your browser', 'Allow it']
            : y
              ? ['Alert on', 'Alert on']
              : no
                ? ['Alerts are blocked', 'Blocked']
                : ['Tell me when it bonds', 'Alert me'];
    now.b.classList.toggle('on', y);
    now.w1.textContent = t[0];
    now.w2.textContent = t[1];
    now.b.setAttribute(
      'aria-label',
      y
        ? `Alert for ${now.P.sym} is on. Show my alerts`
        : no
          ? 'Alerts are blocked in your browser. How to allow them'
          : `Tell me when ${now.P.sym} bonds`,
    );
  }
  if (mine) {
    mine.hidden = !list.length;
    mine.textContent = `Alerts: ${list.length}`;
    app.hidden = asApp() || !(offer || able() === 'home');
  }
  if (dlg?.fill) dlg.fill();
};
/** The button on the strip of the coin you follow. */
export const bell = (P) => {
  const w1 = el('span', { class: 'w1' }),
    w2 = el('span', { class: 'w2' }),
    b = el('button', { type: 'button', class: 'bell', onclick: () => tap(P) }, sign(), w1, w2);
  now = { P, b, w1, w2 };
  draw();
  return b;
};
/** You let a coin go: its alert goes too. */
export const letGo = (m, won) => {
  if (!on(m)) return;
  if (won) return keep(list.filter((x) => x.m !== m));
  off(m).then((ok) => ok && toast('Alert is off too'));
};

const tap = (P) => {
  if (busy) return;
  const k = able();
  k !== 'ask' ? panel(k) : on(P.m) ? panel('on') : start(P);
};
const same = (a, b) => a && a.byteLength === b.length && new Uint8Array(a).every((x, i) => x === b[i]);
const start = async (P) => {
  busy = true;
  draw();
  const free = setTimeout(() => {
      busy = false;
      draw();
    }, 40e3),
    first = !list.length;
  try {
    const say = await Notification.requestPermission();
    if (say !== 'granted') {
      busy = false;
      return able() === 'blocked' ? panel('blocked') : toast('Not switched on');
    }
    busy = 'on';
    draw();
    const { key } = await api('/push');
    if (!key) throw new Error();
    const want = Uint8Array.from(atob(key.replace(/-/g, '+').replace(/_/g, '/')), (c) => c.charCodeAt(0));
    const reg = await navigator.serviceWorker.register('/sw.js', { updateViaCache: 'none' });
    await navigator.serviceWorker.ready;
    let s = await reg.pushManager.getSubscription();
    if (s && !same(s.options.applicationServerKey, want)) {
      await s.unsubscribe();
      s = null;
    }
    const nu = !s;
    s ||= await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: want });
    try {
      keep((await api('/push/on', { sub: s.toJSON(), mint: P.m })).coins);
    } catch (e) {
      if (nu) s.unsubscribe().catch(() => {});
      throw e;
    }
    first ? panel('on') : toast(`You get a message when ${P.sym} bonds`);
  } catch (e) {
    toast(e.status ? e.message : 'Your browser did not set it up. Nothing is saved.', true);
  } finally {
    clearTimeout(free);
    busy = false;
    draw();
  }
};
/** One coin off, or without a coin all of them. With the last one the browser's push address is thrown away as well. */
const off = async (m) => {
  try {
    const s = can && (await sub0());
    if (!s) {
      keep([]);
      return true;
    }
    const r = await api('/push/off', { endpoint: s.endpoint, ...(m && { mint: m }) });
    keep(r.coins);
    if (!list.length) await s.unsubscribe().catch(() => {});
    return true;
  } catch {
    toast('That did not work. The alert is still on.', true);
    return false;
  }
};
// Is it still like that? A coin that bonded is no longer on the server, and somebody may have switched it off in the browser.
let asked = 0;
const check = async () => {
  if (!list.length || !can || busy || document.hidden || (performance.now() - asked < 30e3 && asked)) return;
  asked = performance.now();
  try {
    const s = Notification.permission === 'granted' && (await sub0());
    keep(s ? (await api('/push/look', { endpoint: s.endpoint })).coins : []);
  } catch {
    /* later */
  }
};

const SAFARI = ios ? 'Safari' : 'Chrome';
const WHY = {
  blocked: [
    'Your browser blocks alerts',
    'Allow notifications for this site in your browser’s settings, then tap again. In a private window alerts do not work.',
  ],
  home: [
    'One step on iPhone',
    'Alerts work from your home screen: tap Share, then Add to Home Screen. Open Unpaid there and follow the coin again.',
  ],
  boxed: [
    `Open it in ${SAFARI} first`,
    `This app shows our page in a small browser of its own. That one cannot do alerts. Open unpaiddex.fun in ${SAFARI}.`,
  ],
  old: ['Not possible on this iPhone', 'Alerts need iOS 16.4 or newer.'],
  never: ['Not possible in this browser', 'This browser cannot show alerts from a website.'],
};
const panel = (kind) => {
  dlg?.d.close();
  const d = el('dialog', { class: 'alerts' }),
    close = el('button', { type: 'button', class: 'btn', text: 'Fine', onclick: () => d.close() });
  dlg = { d };
  d.onclose = () => {
    d.remove();
    if (dlg?.d === d) dlg = null;
  };
  d.addEventListener('click', (e) => e.target === d && d.close());
  if (kind !== 'on')
    d.append(el('h2', { text: WHY[kind][0] }), el('p', { text: WHY[kind][1] }), el('div', { class: 'row' }, close));
  else {
    const h = el('h2'),
      ul = el('ul'),
      say = el('p'),
      note = el('p', {
        class: 'dim',
        text: 'We keep your browser’s push address and these coins, nothing else. Both are deleted when you switch it off, and after 7 days at the latest.',
      }),
      all = el('button', {
        type: 'button',
        class: 'btn ghost',
        text: 'Switch all off',
        onclick: async () => {
          all.disabled = true;
          if (await off()) (d.close(), toast('All alerts are off'));
          all.disabled = false;
        },
      });
    dlg.fill = () => {
      if (!list.length) return d.close();
      h.textContent = 'You get a message';
      say.textContent =
        list.length > 1
          ? 'when one of these bonds, also when this page is closed.'
          : 'when it bonds, also when this page is closed.';
      ul.replaceChildren(
        ...list.map((x) =>
          el(
            'li',
            {},
            el('a', { href: '/c/' + x.m, text: x.s }),
            el('button', {
              type: 'button',
              text: 'Switch off',
              'aria-label': `Switch the alert for ${x.s} off`,
              onclick: (e) => {
                e.target.disabled = true;
                off(x.m).then(() => {
                  e.target.disabled = false;
                });
              },
            }),
          ),
        ),
      );
      all.hidden = list.length < 2;
    };
    d.append(h, say, ul, note, el('div', { class: 'row' }, close, all));
    dlg.fill();
  }
  document.body.append(d);
  d.showModal();
};

// Down in the footer: your alerts, and the site as an app where the browser offers it.
const foot = $('footer'),
  mine = foot && el('button', { type: 'button', class: 'foot', hidden: true, onclick: () => panel('on') }),
  app =
    foot &&
    el('button', {
      type: 'button',
      class: 'foot',
      hidden: true,
      text: matchMedia('(pointer:coarse)').matches ? 'Put it on your home screen' : 'Get it as an app',
      onclick: async () => {
        if (!offer) return panel('home');
        const o = offer;
        offer = null;
        await o.prompt();
        draw();
      },
    });
foot?.append(mine, app);
addEventListener('beforeinstallprompt', (e) => {
  e.preventDefault();
  offer = e;
  draw();
});
addEventListener('appinstalled', () => {
  offer = null;
  draw();
});
addEventListener('storage', (e) => {
  if (e.key === KEY) {
    list = read();
    draw();
  }
});
document.addEventListener('visibilitychange', check);
draw();
setTimeout(check, 1200);
