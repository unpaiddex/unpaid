// /info: paste the address of your coin, change its page.
import { $, el, api, mountTop } from './common.js';
import { mountInfo } from './info-form.js';
const st = mountTop(),
  look = () =>
    api('/status')
      .then(st)
      .catch(() => st(null));
look();
setInterval(look, 10e3);
const form = $('#find'),
  inp = $('#mint'),
  box = $('#form'),
  err = $('#err');
let seq = 0;
const say = (t) => {
  err.textContent = t || '';
  err.hidden = !t;
};
const open = async (raw) => {
  const m = /0x[0-9a-f]{40}/i.test(raw) ? null : /[1-9A-HJ-NP-Za-km-z]{32,44}/.exec(raw)?.[0],
    n = ++seq;
  say();
  if (!m) {
    box.replaceChildren();
    if (raw.trim())
      say(/0x[0-9a-f]{40}/i.test(raw) ? 'So far this works for coins on Solana only.' : 'That is not a coin address.');
    return;
  }
  inp.value = m;
  box.className = '';
  box.replaceChildren(el('p', { class: 'dim inf-wait', text: 'Looking for your coin…' }));
  try {
    const c = await api('/coin/' + m);
    if (n !== seq) return;
    history.replaceState(null, '', '/info?coin=' + m);
    box.replaceChildren();
    mountInfo(box, c, { open: true });
  } catch (e) {
    if (n === seq) {
      box.replaceChildren();
      say(e.message);
    }
  }
};
form.onsubmit = (e) => {
  e.preventDefault();
  open(inp.value);
};
inp.onpaste = () => setTimeout(() => open(inp.value));
const q = new URLSearchParams(location.search).get('coin');
if (q) open(q);
else if (matchMedia('(pointer:fine)').matches) inp.focus();
