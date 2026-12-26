// Copy one line, get the coin's live chart on your own website.
import { $, el, api, copy, coinImg, bondTag, mountTop, short } from './common.js';
import { COIN as MINT, plain } from './chains.js';

const st = mountTop(),
  up = () =>
    api('/status')
      .then(st)
      .catch(() => st(null));
up();
setInterval(up, 20e3);
const own = $('#top').dataset.coin || '',
  asked = plain(new URLSearchParams(location.search).get('coin') || '');
let mint = MINT.test(asked) ? asked : own,
  theme = 'dark',
  high = 420,
  name = '';
const src = () => `/e/${mint}${theme === 'light' ? '?theme=light' : ''}`;
const line = () =>
  `<iframe src="https://${location.hostname === 'localhost' || location.hostname === '127.0.0.1' ? 'unpaiddex.fun' : location.host}${src()}" width="100%" height="${high}" style="border:0;border-radius:16px" loading="lazy" title="Live chart"></iframe>`;
const show = () => {
  $('#code').textContent = mint ? line() : '';
  $('#copy').disabled = !mint;
  const old = $('#see iframe');
  if (!mint) return;
  if (old?.getAttribute('src') === src()) {
    old.height = high;
    return;
  }
  $('#see').replaceChildren(el('iframe', { src: src(), height: String(high), title: 'How it looks: the live chart' }));
};
const choose = (box, f) => {
  box.onclick = (e) => {
    const b = e.target.closest('button');
    if (!b) return;
    for (const x of box.children) x.setAttribute('aria-pressed', x === b);
    f(b.dataset.v);
    show();
  };
};
choose($('#theme'), (v) => {
  theme = v;
});
choose($('#size'), (v) => {
  high = +v;
});
$('#copy').onclick = () => copy(line(), 'Copied. Paste it into your website.');

const q = $('#q'),
  hits = $('#hits');
let t,
  seq = 0;
const take = (c) => {
  mint = c.mint;
  name = c.symbol || short(c.mint);
  q.value = name;
  hits.hidden = true;
  try {
    history.replaceState(null, '', '/widget?coin=' + mint);
  } catch {}
  show();
};
const look = async () => {
  const w = plain(q.value.trim()),
    n = ++seq;
  if (!w) {
    hits.hidden = true;
    return;
  }
  let l = [];
  try {
    l = await api('/search?q=' + encodeURIComponent(w));
  } catch {
    /* shown as nothing found */
  }
  if (n !== seq) return;
  if (MINT.test(w) && l[0]?.mint === w) return take(l[0]);
  hits.replaceChildren(
    ...(l.length
      ? l
          .slice(0, 5)
          .map((c) =>
            el(
              'button',
              { type: 'button', onclick: () => take(c) },
              coinImg(c, 32),
              el('b', { text: c.symbol || short(c.mint) }),
              el('span', { class: 'dim', text: c.name }),
              bondTag(c),
            ),
          )
      : [el('p', { text: "Nothing found. Try the coin's address." })]),
  );
  hits.hidden = false;
};
q.oninput = () => {
  clearTimeout(t);
  t = setTimeout(look, 200);
};
q.onfocus = () => q.select();
q.onkeydown = (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    hits.querySelector('button')?.click();
  }
  if (e.key === 'Escape') hits.hidden = true;
};
if (mint)
  api('/coin/' + mint)
    .then((c) => {
      if (!q.value) q.value = c.symbol || '';
    })
    .catch(() => {});
show();
