// Talks to the visitor's own wallet (Wallet Standard). No package, no keys here: the wallet signs, we only ask.
import { el, $, toast } from './common.js';

const found = new Map(),
  subs = new Set();
let now = null,
  offEvents = null;
const CHAIN = 'solana:mainnet',
  KEY = 'unpaid-wallet';
const tell = () =>
  subs.forEach((f) => {
    try {
      f(now);
    } catch (e) {
      console.error(e);
    }
  });
const usable = (w) =>
  w?.features?.['standard:connect'] &&
  w.features['solana:signTransaction'] &&
  (w.chains || []).some((c) => String(c).startsWith('solana:'));

const register = (...ws) => {
  for (const w of ws) if (usable(w) && !found.has(w.name)) found.set(w.name, w);
  tell();
  return () => {
    for (const w of ws) if (found.get(w.name) === w) found.delete(w.name);
    tell();
  };
};
const greet = Object.freeze({ register });
window.addEventListener('wallet-standard:register-wallet', (e) => {
  try {
    e.detail(greet);
  } catch (err) {
    console.error(err);
  }
});
try {
  window.dispatchEvent(new CustomEvent('wallet-standard:app-ready', { detail: greet }));
} catch (e) {
  console.error(e);
}

// Wallets say no in many ways; the person reads one plain sentence.
const plain = (e) => {
  const m = String(e?.message || e || ''),
    code = e?.code;
  if (e?.plain) return e;
  const say = (t, no) => Object.assign(new Error(t), { plain: true, refused: !!no });
  if (code === 4001 || /reject|denied|declin|cancel|closed/i.test(m))
    return say('You said no in your wallet. Nothing happened.', true);
  if (code === -32002 || /already pending|pending request/i.test(m))
    return say('Your wallet is already asking you something. Open it and look.');
  if (/locked|unlock/i.test(m)) return say('Your wallet is locked. Open it, unlock it and try again.');
  return say('Your wallet did not answer the way it should. Open it and try again.');
};

export const wallets = () =>
  [...found.values()].map((w) => ({
    name: w.name,
    icon: /^data:image\/(png|webp|jpeg|gif|svg\+xml);/.test(w.icon) ? w.icon : null,
  }));
export const current = () => now;
export const onChange = (f) => {
  subs.add(f);
  return () => subs.delete(f);
};

const wrap = (w, acc) => {
  const same = () => {
    if (!now || now.address !== acc.address)
      throw Object.assign(new Error('Your wallet changed. Look at it and try again.'), { plain: true });
  };
  return {
    address: acc.address,
    name: w.name,
    async signMessage(bytes) {
      same();
      const f = w.features['solana:signMessage'];
      if (!f)
        throw Object.assign(new Error(`${w.name} cannot sign a text. Use another wallet for this.`), { plain: true });
      try {
        const [r] = await f.signMessage({ account: acc, message: bytes });
        return new Uint8Array(r.signature);
      } catch (e) {
        throw plain(e);
      }
    },
    async signTransaction(bytes) {
      same();
      try {
        const [r] = await w.features['solana:signTransaction'].signTransaction({
          account: acc,
          transaction: bytes,
          chain: CHAIN,
        });
        return new Uint8Array(r.signedTransaction);
      } catch (e) {
        throw plain(e);
      }
    },
    async disconnect() {
      try {
        await w.features['standard:disconnect']?.disconnect();
      } catch {
        /* it is gone for us either way */
      }
      drop();
    },
  };
};
const drop = () => {
  offEvents?.();
  offEvents = null;
  now = null;
  try {
    localStorage.removeItem(KEY);
  } catch {
    /* private window */
  }
  tell();
};
const use = (w, acc) => {
  offEvents?.();
  now = wrap(w, acc);
  try {
    localStorage.setItem(KEY, w.name);
  } catch {
    /* private window */
  }
  offEvents =
    w.features['standard:events']?.on('change', ({ accounts }) => {
      if (!accounts) return;
      const a = accounts.find(sol);
      if (!a) return drop();
      if (a.address !== now?.address) {
        now = wrap(w, a);
        tell();
      }
    }) || null;
  tell();
  return now;
};
const sol = (a) => (a.chains || []).some((c) => String(c).startsWith('solana:'));
const open = async (w, silent) => {
  let r;
  try {
    r = await w.features['standard:connect'].connect(silent ? { silent: true } : undefined);
  } catch (e) {
    throw plain(e);
  }
  const a = (r?.accounts?.length ? r.accounts : w.accounts || []).find(sol);
  if (!a) throw Object.assign(new Error('That wallet gave us no Solana address.'), { plain: true, refused: true });
  return use(w, a);
};

const phone = () =>
  /Android|iPhone|iPad|iPod/i.test(navigator.userAgent) ||
  (navigator.maxTouchPoints > 1 && /Mac/.test(navigator.platform));
const inApp = [
  [
    'Phantom',
    (u) => `https://phantom.app/ul/browse/${encodeURIComponent(u)}?ref=${encodeURIComponent(location.origin)}`,
  ],
  [
    'Solflare',
    (u) => `https://solflare.com/ul/v1/browse/${encodeURIComponent(u)}?ref=${encodeURIComponent(location.origin)}`,
  ],
];

// The little window that asks which wallet. Gives back the chosen name, or null when it was closed.
const choose = () =>
  new Promise((ok) => {
    let picked = null,
      off;
    const list = el('div', { class: 'wlist' });
    const draw = () => {
      const ws = wallets();
      if (ws.length)
        list.replaceChildren(
          ...ws.map((w) =>
            el(
              'button',
              {
                class: 'wbtn',
                type: 'button',
                onclick: () => {
                  picked = w.name;
                  d.close();
                },
              },
              w.icon ? el('img', { src: w.icon, alt: '', width: 28, height: 28 }) : null,
              el('span', { text: w.name }),
            ),
          ),
        );
      else if (phone())
        list.replaceChildren(
          el('p', { class: 'dim', text: 'Open this page inside your wallet app:' }),
          ...inApp.map(([n, f]) =>
            el(
              'a',
              { class: 'wbtn', href: f(location.href), rel: 'noopener noreferrer' },
              el('span', { text: 'Open in ' + n }),
            ),
          ),
        );
      else
        list.replaceChildren(
          el('p', {
            class: 'dim',
            text: 'No Solana wallet found in this browser. Install one (Phantom, Solflare or Backpack), then load this page again.',
          }),
        );
    };
    const d = el(
      'dialog',
      { class: 'wdlg' },
      el('h2', { text: 'Your wallet' }),
      list,
      el('p', {
        class: 'dim small',
        text: 'We only see your address. Your wallet asks you before anything is signed.',
      }),
      el('button', { class: 'btn ghost', type: 'button', text: 'Close', onclick: () => d.close() }),
    );
    d.onclose = () => {
      off?.();
      d.remove();
      ok(picked);
    };
    d.onclick = (e) => {
      if (e.target === d) d.close();
    };
    off = onChange(draw);
    draw();
    document.body.append(d);
    d.showModal();
  });

export const connect = async (name) => {
  if (now && (!name || now.name === name)) return now;
  if (!name) {
    const ws = wallets();
    name = ws.length === 1 ? ws[0].name : await choose();
  }
  const w = found.get(name);
  if (!w) throw Object.assign(new Error('No wallet chosen.'), { plain: true, refused: true });
  return open(w);
};

// Back on the page: connect again without a question, if the wallet still allows it.
let last;
try {
  last = localStorage.getItem(KEY);
} catch {
  /* private window */
}
if (last) {
  let tries = 0;
  const again = () => {
    const w = found.get(last);
    if (now) return;
    if (w) open(w, true).catch(() => {});
    else if (tries++ < 10) setTimeout(again, 200);
  };
  again();
}

export { plain as plainError };
