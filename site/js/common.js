// Small helpers every page uses.
import { chainSign, isSol } from './chains.js';
export const $ = (s, r = document) => r.querySelector(s);
export const el = (tag, props = {}, ...kids) => {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v == null) continue;
    if (k === 'class') n.className = v;
    else if (k === 'text') n.textContent = v;
    else if (k.startsWith('on')) n.addEventListener(k.slice(2), v);
    else if (k in n && k !== 'list') n[k] = v;
    else n.setAttribute(k, v);
  }
  n.append(...kids.flat().filter((k) => k != null));
  return n;
};
export const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
// $15.2K, $1.4M; small prices keep the digits that matter ($0.0₅123)
export const money = (v, { price } = {}) => {
  if (v == null || !isFinite(v)) return '–';
  const a = Math.abs(v),
    s = v < 0 ? '-' : '';
  if (price && a > 0 && a < 1) {
    let z = Math.max(0, Math.ceil(-Math.log10(a)) - 1),
      d = Math.round(a * 10 ** (z + 4));
    if (d >= 1e4) {
      d = 1000;
      z--;
    }
    if (z < 0) return s + '$1.00';
    const t = String(d).padStart(4, '0').replace(/0+$/, '').padEnd(2, '0');
    return z < 3
      ? `${s}$0.${'0'.repeat(Math.max(0, z))}${t}`
      : `${s}$0.0${[...String(z)].map((c) => '₀₁₂₃₄₅₆₇₈₉'[c]).join('')}${t}`;
  }
  for (const [n, u] of [
    [1e9, 'B'],
    [1e6, 'M'],
    [1e3, 'K'],
  ])
    if (a >= n * 0.9995) {
      const x = a / n;
      return `${s}$${x.toFixed(x < 100 ? (x < 10 ? 2 : 1) : 0)}${u}`;
    }
  return `${s}$${a.toFixed(a < 10 && a > 0 ? 2 : 0)}`;
};
export const num = (v) => (v == null || !isFinite(v) ? '–' : money(v).replace('$', ''));
export const pct = (v) =>
  v == null || !isFinite(v)
    ? '–'
    : `${v > 0 ? '+' : ''}${Math.abs(v) >= 1000 ? num(v) : v.toFixed(Math.abs(v) < 10 ? 1 : 0)}%`;
export const dir = (v) => (v == null ? '' : v > 0 ? 'up' : v < 0 ? 'down' : '');
// Clocks of computers are often wrong, so ages count from the time on Solana once we know it.
let off = 0;
export const chainNow = () => Date.now() + off;
export const age = (ms) => {
  if (ms == null) return '–';
  const s = Math.max(0, (chainNow() - ms) / 1000);
  return s < 60
    ? `${s | 0}s`
    : s < 3600
      ? `${(s / 60) | 0}m`
      : s < 86400
        ? `${(s / 3600) | 0}h`
        : `${(s / 86400) | 0}d`;
};
export const short = (a) => (a ? `${a.slice(0, 4)}…${a.slice(-4)}` : '–');
export const api = async (path, body) => {
  const r = await fetch(
    '/api' + path,
    body === undefined
      ? {}
      : { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) },
  );
  const o = await r.json().catch(() => ({}));
  if (!r.ok) throw Object.assign(new Error(o.error || 'That did not work.'), { status: r.status });
  return o;
};
// Live updates. live('/live', { tick: fn, open: fn, status: fn }) gives back a function that stops it.
export const live = (path, on) => {
  let es,
    dead = false;
  const start = () => {
    es = new EventSource('/api' + path);
    for (const [k, f] of Object.entries(on))
      if (k !== 'lost')
        es.addEventListener(k, (e) => {
          if (e.data != null) f(JSON.parse(e.data));
        });
    es.onerror = () => {
      on.lost?.();
      if (es.readyState === 2 && !dead) setTimeout(start, 4000);
    };
  };
  start();
  return () => {
    dead = true;
    es.close();
  };
};
export const toast = (text, bad) => {
  let t = $('#toast');
  if (!t) document.body.append((t = el('div', { id: 'toast', role: 'status' })));
  t.textContent = text;
  t.className = bad ? 'on bad' : 'on';
  clearTimeout(t._t);
  t._t = setTimeout(() => (t.className = ''), 3200);
};
export const copy = async (text, word = 'Copied') => {
  try {
    await navigator.clipboard.writeText(text);
    toast(word);
  } catch {
    toast('Copy did not work here', true);
  }
};
// A coin's picture, or its first letter when there is none.
export const coinImg = (c, size = 40) => {
  const box = el('span', { class: 'coin-img', style: `--s:${size}px`, 'aria-hidden': 'true' });
  const letter = () => {
    box.textContent = [...(c.symbol || c.name || '?')][0].toUpperCase();
  };
  if (c.img) {
    const i = el('img', { src: c.img, width: size, height: size, alt: '', loading: 'lazy', decoding: 'async' });
    i.onerror = letter;
    box.append(i);
  } else letter();
  return box;
};
// Outside links: only http and https, and always a stop in between that shows where it goes.
export const outLink = (url, text, cls = '', { known } = {}) => {
  let u;
  try {
    u = new URL(url);
  } catch {
    return null;
  }
  if (!/^https?:$/.test(u.protocol) || u.username || u.password) return null;
  return el('a', {
    href: u.href,
    class: cls,
    text,
    rel: 'nofollow noopener noreferrer ugc',
    target: '_blank',
    onclick: (e) => {
      e.preventDefault();
      leave(u, known);
    },
  });
};
export const leave = (u, known) => {
  const d = el(
    'dialog',
    { class: 'leave' },
    el('h2', { text: 'You are leaving UNPAID' }),
    el('p', { class: 'where', text: u.href.slice(0, 300) }),
    el('p', {
      text:
        (known
          ? `This opens ${known}, a site that is not ours.`
          : 'The people behind this coin chose this link. We did not check it.') +
        ' Never type your seed phrase anywhere.',
    }),
    el(
      'div',
      { class: 'row' },
      el('button', { class: 'btn', text: 'Stay here', onclick: () => d.close() }),
      el('a', {
        class: 'btn ghost',
        href: u.href,
        target: '_blank',
        rel: 'nofollow noopener noreferrer',
        text: 'Go there',
        onclick: () => d.close(),
      }),
    ),
  );
  d.onclose = () => d.remove();
  document.body.append(d);
  d.showModal();
};
// Has it bonded or not? The same sign on every page: a green tick with "Bonded", or a small bar with how far it is.
// const t = bondTag(coin); row.append(t); later: t.set(coin)
export const bondTag = (c) => {
  const bar = el('i'),
    word = el('span'),
    t = el('span', { class: 'bond' }, bar, word);
  let was;
  t.set = (c) => {
    const p = c.dex ? 100 : c.progress == null ? null : Math.max(0, Math.min(99, Math.floor(c.progress)));
    if (p === was) return t;
    was = p;
    t.classList.toggle('yes', p === 100);
    t.hidden = p == null;
    if (p == null) return t;
    bar.style.setProperty('--p', p / 100);
    word.textContent = p === 100 ? 'Bonded' : p + '%';
    t.title = p === 100 ? 'Bonded: it trades in its own pool, its dex is open' : `Not bonded yet: ${p}% of the way`;
    return t;
  };
  return t.set(c);
};
// Our own X page.
export const X_URL = 'https://x.com/unpaiddex';
export const xLink = (cls, word) => {
  const a = el('a', { href: X_URL, target: '_blank', rel: 'noopener', class: cls, 'aria-label': 'Unpaid on X' });
  a.innerHTML =
    '<svg viewBox="0 0 24 24" width="17" height="17" fill="currentColor" aria-hidden="true"><path d="M18.24 2.25h3.31l-7.23 8.26 8.5 11.24h-6.66l-5.21-6.82-5.97 6.82H1.67l7.73-8.84L1.25 2.25h6.83l4.71 6.23zm-1.16 17.52h1.83L7.08 4.13H5.12z"/></svg>';
  if (word) a.append(word);
  return a;
};
// Head of every page: logo, search, our X, launch.
export const mountTop = ({ onStatus } = {}) => {
  const box = $('#top');
  if (!box) return;
  const res = el('div', { class: 'found', hidden: true, id: 'found', role: 'listbox' }),
    inp = el('input', {
      type: 'search',
      placeholder: 'Name, ticker or address',
      autocomplete: 'off',
      spellcheck: false,
      maxLength: 60,
      'aria-label': 'Search a coin',
    });
  const dot = el('span', { class: 'livedot', role: 'status', hidden: true });
  let t,
    seq = 0;
  inp.oninput = () => {
    clearTimeout(t);
    const q = inp.value.trim(),
      n = ++seq;
    if (!q) {
      res.hidden = true;
      return;
    }
    t = setTimeout(async () => {
      let list;
      try {
        list = await api('/search?q=' + encodeURIComponent(q));
      } catch (e) {
        list = [];
      }
      if (n !== seq) return;
      res.replaceChildren(
        ...(list.length
          ? list
              .slice(0, 12)
              .map((c) =>
                el(
                  'a',
                  { href: '/c/' + c.mint, role: 'option' },
                  coinImg(c, 28),
                  el('b', { text: c.symbol }),
                  isSol(c) ? null : chainSign(c.chain, 15),
                  el('span', { class: 'dim', text: c.name }),
                  bondTag(c),
                  el('span', { class: 'n', text: money(c.mcap) }),
                ),
              )
          : [el('p', { class: 'dim', text: 'Nothing found.' })]),
      );
      res.hidden = false;
    }, 180);
  };
  inp.onkeydown = (e) => {
    if (e.key === 'Escape') {
      inp.value = '';
      res.hidden = true;
      inp.blur();
    }
    if (e.key === 'Enter') res.querySelector('a')?.click();
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      res.querySelector('a')?.focus();
    }
  };
  res.onkeydown = (e) => {
    const a = document.activeElement;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      a.nextElementSibling?.focus();
    }
    if (e.key === 'ArrowUp') {
      e.preventDefault();
      (a.previousElementSibling || inp).focus();
    }
  };
  document.addEventListener('click', (e) => {
    if (!box.contains(e.target)) res.hidden = true;
  });
  document.addEventListener('keydown', (e) => {
    if (e.key === '/' && !/INPUT|TEXTAREA/.test(document.activeElement.tagName)) {
      e.preventDefault();
      inp.focus();
    }
  });
  box.append(
    el(
      'a',
      { href: '/', class: 'logo', 'aria-label': 'UNPAID, front page' },
      el('img', { src: '/img/brand/logo.svg', alt: 'UNPAID', height: 24 }),
    ),
    box.dataset.coin
      ? el(
          'div',
          { class: 'ourcoin' },
          el('a', { href: '/c/' + box.dataset.coin, text: '$' + box.dataset.ticker, title: 'Our own coin' }),
          el(
            'button',
            {
              type: 'button',
              title: 'Copy the address',
              'aria-label': 'Copy the address of our coin',
              onclick: () => copy(box.dataset.coin, 'Address of $' + box.dataset.ticker + ' copied'),
            },
            short(box.dataset.coin),
          ),
        )
      : '',
    el('div', { class: 'search' }, inp, res),
    dot,
    xLink('topx'),
    el('a', { href: '/launch', class: 'golaunch', text: 'Launch a coin' }),
  );
  // A coin that bonds anywhere drops through the line under the bar, on every page. The board shows it bigger, so not there.
  if (!$('[data-shows-bonds]'))
    setTimeout(() => {
      let busy = Promise.resolve();
      const drop = (c) =>
        new Promise((ok) => {
          const a = el(
            'a',
            { class: 'bonded', href: '/c/' + c.mint },
            coinImg(c, 28),
            el('b', { text: c.symbol }),
            el('span', { text: 'just bonded. Its dex is open.' }),
          );
          box.append(a);
          box.classList.add('lit');
          setTimeout(() => {
            a.classList.add('go');
            box.classList.remove('lit');
            setTimeout(() => {
              a.remove();
              ok();
            }, 400);
          }, 6000);
        });
      live('/live?only=open', {
        open: (c) => {
          busy = busy.then(() => (document.hidden ? 0 : drop(c)));
        },
      });
    }, 1500);
  // Quiet while all is well. It only speaks up when the numbers are old, so that nobody trades on them.
  return (st) => {
    const bad = !st ? 'no connection' : st.live ? '' : 'data is late';
    if (st?.now) off = st.now - Date.now();
    dot.hidden = !bad;
    dot.className = 'livedot late';
    dot.textContent = bad;
    if (st) onStatus?.(st);
  };
};
