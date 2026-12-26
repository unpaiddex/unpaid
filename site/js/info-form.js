// The creator changes the coin's page by hand, right on the page itself, and signs it. Also: the report button.
import { el, api, money, short, toast, coinImg } from './common.js';
import { connect } from './wallet.js';

const SIZE = { logo: [256, 256], banner: [1500, 500] };
// Shrinks a picture here first, so that big phone photos work too. The server draws it again anyway.
const shrink = async (file, [w, h]) => {
  if (!/^image\/(png|jpeg|webp|gif)$/.test(file.type)) throw new Error('Only PNG, JPG, WEBP or GIF pictures.');
  if (file.size > 40e6) throw new Error('That picture is too big.');
  let b;
  try {
    b = await createImageBitmap(file);
  } catch {
    throw new Error('That picture could not be read.');
  }
  const k = Math.max(w / b.width, h / b.height),
    c = el('canvas', { width: w, height: h }),
    x = c.getContext('2d');
  x.imageSmoothingQuality = 'high';
  x.drawImage(b, (w - b.width * k) / 2, (h - b.height * k) / 2, b.width * k, b.height * k);
  b.close();
  const out = (t) => new Promise((ok) => c.toBlob(ok, t, 0.92));
  let r = await out('image/webp');
  if (!r || r.size > 1.4e6) r = await out('image/jpeg');
  return r;
};
const upload = async (kind, blob) => {
  const r = await fetch('/api/info/picture/' + kind, { method: 'POST', body: blob }),
    o = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(o.error || 'The picture did not get through.');
  return o;
};
const bytes64 = (b) => {
  let s = '';
  for (const x of b) s += String.fromCharCode(x);
  return btoa(s);
};
const handle = (slot, url) => {
  if (!url) return '';
  try {
    const u = new URL(url);
    return slot === 'x' && /^\/\w{1,15}\/?$/.test(u.pathname)
      ? '@' + u.pathname.replace(/\//g, '')
      : (u.host + u.pathname + u.search).replace(/\/$/, '');
  } catch {
    return '';
  }
};

export function mountInfo(box, coin, { open = false } = {}) {
  box.classList.add('inf');
  const closed = () =>
    box.replaceChildren(
      el(
        'div',
        { class: 'inf-line' },
        el('p', {}, el('b', { text: 'Is this your coin?' }), ' Change its logo, links and text. Free, you only sign.'),
        el('button', { class: 'btn ghost', type: 'button', text: 'Change this page', onclick: () => edit() }),
      ),
    );

  const edit = async () => {
    box.replaceChildren(el('p', { class: 'dim inf-wait', text: 'Asking Solana who made this coin…' }));
    let who;
    try {
      who = await api('/info/' + coin.mint);
    } catch (e) {
      box.replaceChildren(el('p', { class: 'inf-err', role: 'alert', text: e.message }));
      return;
    }
    if (!who.signer) {
      box.replaceChildren(
        el('p', {
          class: 'inf-err',
          text: 'This coin has no creator wallet that can sign, so nobody can change its page.',
        }),
      );
      return;
    }
    if (who.locked) {
      box.replaceChildren(el('p', { class: 'inf-err', text: 'This page is closed for changes.' }));
      return;
    }
    const had = who.content,
      now = { logo: had?.logo || null, banner: had?.banner || null },
      busy = new Set();

    const err = el('p', { class: 'inf-err', role: 'alert', hidden: true }),
      say = (t) => {
        err.textContent = t || '';
        err.hidden = !t;
      };
    const picker = (kind) => {
      const inp = el('input', { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif', hidden: true });
      const b = el('button', {
        type: 'button',
        class: 'inf-pic ' + kind,
        'aria-label': kind === 'logo' ? 'Choose a logo' : 'Choose a banner',
      });
      const show = (src) => {
        b.replaceChildren(
          ...(src ? [el('img', { src, alt: '' })] : []),
          el('span', {
            class: 'inf-hint',
            text: busy.has(kind)
              ? 'One moment…'
              : src
                ? 'Change'
                : kind === 'logo'
                  ? 'Logo'
                  : 'Add a banner, 1500 × 500',
          }),
        );
        b.classList.toggle('has', !!src);
      };
      let src = now[kind] ? `/img/i/${now[kind]}.webp` : (kind === 'logo' ? coin.img : coin.banner) || null;
      const take = async (f) => {
        if (!f || busy.has(kind)) return;
        say();
        busy.add(kind);
        show(src);
        try {
          const r = await upload(kind, await shrink(f, SIZE[kind]));
          now[kind] = r.id;
          src = r.src;
        } catch (e) {
          say(e.message);
        }
        busy.delete(kind);
        show(src);
        draw();
      };
      b.onclick = () => inp.click();
      inp.onchange = () => {
        take(inp.files[0]);
        inp.value = '';
      };
      b.ondragover = (e) => {
        e.preventDefault();
        b.classList.add('over');
      };
      b.ondragleave = () => b.classList.remove('over');
      b.ondrop = (e) => {
        e.preventDefault();
        b.classList.remove('over');
        take(e.dataTransfer.files[0]);
      };
      show(src);
      return { b, inp, src: () => src };
    };
    const logo = picker('logo'),
      banner = picker('banner');
    const text = el('textarea', {
        class: 'inf-text',
        rows: 3,
        maxLength: 400,
        placeholder: 'What is this coin about?',
        'aria-label': 'Text',
        value: (had ? had.desc : coin.desc || '').slice(0, 400),
      }),
      left = el('span', { class: 'num dim inf-left' });
    const link = (slot, word, ph) => {
      const i = el('input', {
        type: 'text',
        maxLength: 300,
        placeholder: ph,
        autocapitalize: 'none',
        autocomplete: 'off',
        spellcheck: false,
        inputMode: 'url',
        value: handle(slot, (had ? had.links : coin.links || {})[slot]),
      });
      return { slot, word, i, row: el('label', { class: 'inf-link' }, el('span', { class: 'dim', text: word }), i) };
    };
    const links = [
      link('x', 'X', '@yourcoin'),
      link('tg', 'Telegram', 't.me/yourgroup'),
      link('web', 'Website', 'yourcoin.com'),
    ];

    const row = el('div', { class: 'inf-row' });
    const draw = () => {
      const l = 400 - [...text.value].length;
      left.textContent = l < 80 ? `${l} letters left` : '';
      text.style.height = 'auto';
      text.style.height = Math.max(76, text.scrollHeight) + 'px';
      const on = links.filter((k) => k.i.value.trim());
      row.replaceChildren(
        coinImg({ ...coin, img: logo.src() }, 40),
        el(
          'span',
          { class: 'inf-who' },
          el('b', { text: coin.symbol || '?' }),
          el('span', { class: 'dim', text: coin.name || '' }),
        ),
        el('span', { class: 'inf-on dim', text: on.length ? on.map((k) => k.word).join(', ') : 'no links' }),
        el('span', { class: 'num', text: coin.mcap == null ? '' : money(coin.mcap) }),
      );
    };
    const go = el('button', { class: 'btn', type: 'submit', text: 'Sign and put it up' });
    const form = el(
      'form',
      { class: 'inf-form', noValidate: true },
      el(
        'div',
        { class: 'inf-stage' },
        banner.b,
        banner.inp,
        el(
          'div',
          { class: 'inf-id' },
          logo.b,
          logo.inp,
          el(
            'div',
            {},
            el('h3', {}, coin.symbol || '?', ' ', el('span', { class: 'dim', text: coin.name || '' })),
            el('p', { class: 'dim', text: 'Name and ticker are fixed on Solana.' }),
          ),
        ),
        el(
          'div',
          { class: 'inf-body' },
          el('div', { class: 'inf-textbox' }, text, left),
          el(
            'div',
            { class: 'inf-links' },
            links.map((k) => k.row),
          ),
        ),
      ),
      el(
        'div',
        { class: 'inf-side' },
        el('p', { class: 'dim', text: 'In the lists it looks like this' }),
        row,
        el(
          'p',
          { class: 'inf-only' },
          'Only the creator can sign: ',
          el('b', { class: 'num', text: short(who.signer), title: who.signer }),
        ),
        el('p', {
          class: 'dim',
          text:
            coin.dex === false
              ? 'You can do this before the coin bonds. It waits here and is ready when the dex opens.'
              : 'It shows on the dex the moment you sign.',
        }),
        err,
        el(
          'div',
          { class: 'row' },
          go,
          open ? null : el('button', { class: 'btn ghost', type: 'button', text: 'Close', onclick: closed }),
        ),
        el('p', {
          class: 'dim inf-small',
          text: 'Your wallet shows you a text, never a payment. If it shows a transaction, close it: that is not us.',
        }),
      ),
    );
    form.oninput = () => {
      say();
      draw();
    };
    form.onsubmit = async (e) => {
      e.preventDefault();
      if (go.disabled) return;
      if (busy.size) return say('A picture is still on its way.');
      say();
      go.disabled = true;
      const word = (t) => (go.textContent = t);
      try {
        word('Open your wallet…');
        const w = await connect();
        if (w.address !== who.signer) {
          await w.disconnect?.();
          throw new Error(`This wallet did not make the coin. You need ${short(who.signer)}.`);
        }
        const raw = Object.fromEntries(links.map((k) => [k.slot, k.i.value.trim()]));
        word('Sign in your wallet…');
        const s = await api('/info/start', {
          mint: coin.mint,
          address: w.address,
          content: { desc: text.value, links: raw, logo: now.logo, banner: now.banner },
        });
        const sig = await w.signMessage(new TextEncoder().encode(s.message));
        word('Putting it up…');
        const r = await api('/info/save', { number: s.number, signature: bytes64(sig) });
        if (r.coin) Object.assign(coin, r.coin);
        window.dispatchEvent(new CustomEvent('unpaid:info', { detail: coin }));
        toast('Your page is up.');
        done();
      } catch (x) {
        say(x.message || 'That did not work.');
      } finally {
        go.disabled = false;
        word('Sign and put it up');
      }
    };
    const done = () =>
      box.replaceChildren(
        el(
          'div',
          { class: 'inf-line' },
          el('p', {}, el('b', { text: 'Your page is up.' }), ' It cost nothing.'),
          el(
            'div',
            { class: 'row' },
            open
              ? el('a', { class: 'btn', href: '/c/' + coin.mint, text: coin.dex ? 'See the dex' : 'See the coin' })
              : null,
            el('button', { class: 'btn ghost', type: 'button', text: 'Change more', onclick: edit }),
          ),
        ),
      );
    box.replaceChildren(form);
    draw();
  };
  open ? edit() : closed();
}

const REASONS = [
  ['copy', 'It copies another coin'],
  ['link', 'A link is dangerous'],
  ['picture', 'A picture that must not be here'],
  ['person', 'It shows a private person'],
  ['other', 'Something else'],
];
export function mountReport(box, coin) {
  box.append(
    el('button', {
      type: 'button',
      class: 'rep-open',
      text: 'Report',
      onclick: () => {
        const err = el('p', { class: 'inf-err', role: 'alert', hidden: true }),
          text = el('textarea', {
            rows: 2,
            maxLength: 300,
            placeholder: 'Anything we should know? (you can leave this empty)',
            'aria-label': 'More about it',
          }),
          go = el('button', { class: 'btn', type: 'submit', text: 'Send report' });
        const form = el(
          'form',
          {},
          el('h2', { text: `What is wrong with ${coin.symbol || 'this coin'}?` }),
          el(
            'div',
            { class: 'rep-list' },
            REASONS.map(([v, t]) =>
              el('label', {}, el('input', { type: 'radio', name: 'why', value: v }), el('span', { text: t })),
            ),
          ),
          text,
          el('p', { class: 'dim inf-small', text: 'A person reads this. We do not keep your address.' }),
          err,
          el(
            'div',
            { class: 'row' },
            go,
            el('button', { class: 'btn ghost', type: 'button', text: 'Close', onclick: () => d.close() }),
          ),
        );
        form.onsubmit = async (e) => {
          e.preventDefault();
          const reason = form.elements.why.value;
          if (!reason) {
            err.textContent = 'Choose what is wrong.';
            err.hidden = false;
            return;
          }
          go.disabled = true;
          try {
            const r = await api('/info/report', { mint: coin.mint, reason, text: text.value });
            d.close();
            toast(r.again ? 'You already told us about this coin.' : 'Thank you. We will look at it.');
          } catch (x) {
            err.textContent = x.message;
            err.hidden = false;
            go.disabled = false;
          }
        };
        const d = el('dialog', { class: 'rep' }, form);
        d.onclose = () => d.remove();
        d.onclick = (e) => {
          if (e.target === d) d.close();
        };
        document.body.append(d);
        d.showModal();
      },
    }),
  );
}
