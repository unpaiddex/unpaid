// The one paid place. Shows nothing when nobody booked it. The words "paid ad" come from us, never from the buyer.
import { api, coinImg, el } from './common.js';
if (!document.querySelector('link[href="/css/ads.css"]'))
  document.head.append(el('link', { rel: 'stylesheet', href: '/css/ads.css' }));
export const adView = (ad, { still } = {}) =>
  el(
    still ? 'div' : 'a',
    { class: 'ad', ...(still ? {} : { href: '/c/' + ad.mint }) },
    el('span', { class: 'ad-mark', text: ad.practice ? 'practice ad' : 'paid ad' }),
    coinImg(ad, 32),
    el('b', { text: ad.symbol }),
    el('span', { class: 'ad-text', text: ad.text }),
    el('span', { class: 'ad-go', text: ad.dex ? 'Open its dex' : 'Open its page' }),
  );
export const mountAd = (box, place) => {
  if (!box) return () => {};
  let last = null,
    t;
  const draw = async () => {
    try {
      const { ad } = await api('/ads/now?place=' + (place === 'dex' ? 'dex' : 'board'));
      const k = JSON.stringify(ad);
      if (k !== last) {
        last = k;
        box.replaceChildren(...(ad ? [adView(ad)] : []));
        box.hidden = !ad;
      }
    } catch {
      /* no answer, no ad */
    }
    t = setTimeout(draw, document.hidden ? 120e3 : 30e3);
  };
  draw();
  return () => clearTimeout(t);
};
