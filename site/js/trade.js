// Buy and sell right on a coin's page. mountTrade(element, coin). The person's wallet signs, we never hold anything.
import { api, el, money, num, outLink, pct, toast } from './common.js';
import { connect, current, onChange } from './wallet.js';
import { check } from './trade-check.js';
import { float, least, market as counted, quoteBuy, quoteSell, units } from './trade-math.js';

const SLIPS = [200, 500, 1000, 2000],
  SLIP_KEY = 'unpaid-slip';
const bytesOf = (s) => Uint8Array.from(atob(s), (c) => c.charCodeAt(0)),
  textOf = (b) => {
    let s = '';
    for (const x of b) s += String.fromCharCode(x);
    return btoa(s);
  };
const sol = (v) => {
  const x = float(v);
  return x === 0
    ? '0'
    : x < 0.00001
      ? 'under 0.00001'
      : x < 1
        ? String(+x.toFixed(5))
        : x < 100
          ? x.toFixed(3)
          : num(x);
};
const plainNumber = (v, d) => {
  const s = v.toString().padStart(d + 1, '0'),
    f = s.slice(-d).replace(/0+$/, '');
  return s.slice(0, -d) + (f && '.' + f);
};

export function mountTrade(box, coin) {
  let C = coin,
    side = 'buy',
    M = null,
    W = null,
    wallet = current(),
    busy = false,
    dead = false,
    timer,
    seen = true,
    fail = 0,
    all = false;
  let slip = 500,
    stageSeen = coin.stage,
    loadedAt = 0;
  try {
    const s = +localStorage.getItem(SLIP_KEY);
    if (s >= 10 && s <= 5000) slip = s;
  } catch {
    /* private window */
  }
  const tick = () => [...String(C.symbol || 'coins')].slice(0, 12).join('');
  if (!document.querySelector('link[href="/css/trade.css"]'))
    document.head.append(el('link', { rel: 'stylesheet', href: '/css/trade.css' }));

  // ---- the parts ----
  const tab = (s, t) =>
      el('button', { type: 'button', role: 'tab', class: 'tp-side', text: t, 'data-s': s, onclick: () => turn(s) }),
    tabs = [tab('buy', 'Buy'), tab('sell', 'Sell')];
  const input = el('input', {
    id: 'tp-amount',
    inputMode: 'decimal',
    autocomplete: 'off',
    spellcheck: false,
    placeholder: '0',
    maxLength: 24,
    'aria-describedby': 'tp-have',
    oninput: () => {
      all = false;
      if (!busy) say.replaceChildren();
      draw();
    },
    onkeydown: (e) => {
      if (e.key === 'Enter') go();
    },
  });
  const label = el('label', { htmlFor: 'tp-amount' }),
    unit = el('b', { class: 'tp-unit' }),
    have = el('p', { class: 'tp-have num', id: 'tp-have' }),
    quick = el('div', { class: 'tp-quick', role: 'group', 'aria-label': 'Quick amounts' });
  const got = el('strong', { class: 'num' }),
    gotUnit = el('span'),
    gotUsd = el('span', { class: 'dim num' });
  const row = (name, extra) => {
    const v = el('dd', { class: 'num' }),
      t = el('dt', { text: name });
    return { v, t, line: el('div', {}, t, extra ? el('dd', { class: 'num' }, v, extra) : v) };
  };
  const slipBtn = el('button', {
    type: 'button',
    class: 'tp-change',
    text: 'change',
    'aria-expanded': 'false',
    onclick: () => {
      slips.hidden = !slips.hidden;
      slipBtn.setAttribute('aria-expanded', String(!slips.hidden));
    },
  });
  const R = {
    least: row('At least', slipBtn),
    move: row('Your trade moves the price'),
    pump: row('pump.fun’s fee'),
    creator: row('Creator’s fee'),
    net: row('Network'),
    us: row('Our fee'),
  };
  R.us.v.textContent = '0';
  const own = el('input', {
    class: 'num',
    inputMode: 'decimal',
    maxLength: 5,
    'aria-label': 'Own limit in percent',
    placeholder: 'own',
    onchange: () => {
      const v = Math.round(parseFloat(own.value.replace(',', '.')) * 100);
      if (v >= 10 && v <= 5000) setSlip(v);
      else {
        own.value = '';
        toast('Between 0.1 and 50 percent', true);
      }
    },
  });
  const slipPick = el(
    'div',
    { class: 'tp-quick' },
    ...SLIPS.map((s) =>
      el('button', {
        type: 'button',
        text: s / 100 + '%',
        'data-v': s,
        onclick: () => {
          own.value = '';
          setSlip(s);
        },
      }),
    ),
    own,
  );
  const slips = el(
    'div',
    { class: 'tp-slips', hidden: true },
    el('p', {
      class: 'dim',
      text: 'How far the price may run before your trade is called off. A low limit protects your price, a high one goes through more often.',
    }),
    slipPick,
  );
  const note = el('p', { class: 'tp-note', hidden: true }),
    hint = el('p', { class: 'tp-hint', hidden: true }),
    button = el('button', { type: 'button', class: 'btn tp-go', onclick: () => go() }),
    say = el('div', { class: 'tp-say', role: 'status', 'aria-live': 'polite' });
  const who = el('p', { class: 'tp-who dim' });
  const form = el(
    'div',
    { class: 'tp-form' },
    el('div', { class: 'tp-amt' }, label, input, unit),
    have,
    quick,
    el(
      'div',
      { class: 'tp-get' },
      el('span', { class: 'dim', text: 'You get about' }),
      el('p', {}, got, ' ', gotUnit),
      gotUsd,
    ),
    el('dl', { class: 'tp-rows' }, ...Object.values(R).map((r) => r.line)),
    slips,
    hint,
    button,
  );
  const root = el(
    'div',
    { class: 'tp' },
    el('div', { class: 'tp-sides', role: 'tablist', 'aria-label': 'Buy or sell' }, ...tabs),
    note,
    form,
    say,
    who,
  );
  box.replaceChildren(root);
  const pumpLink = (text, cls) => outLink('https://pump.fun/coin/' + C.mint, text, cls, { known: 'pump.fun' });

  const setSlip = (v) => {
    slip = v;
    try {
      localStorage.setItem(SLIP_KEY, v);
    } catch {
      /* private window */
    }
    draw();
  };
  const turn = (s) => {
    if (busy || s === side) return;
    side = s;
    input.value = '';
    all = false;
    say.replaceChildren();
    draw(true);
  };
  const amount = () =>
    side === 'sell' && all && W ? BigInt(W.tokens) : units(input.value, side === 'buy' ? 9 : (M?.decimals ?? 6));
  const room = () => {
    if (!W?.sol) return 0n;
    const x = BigInt(W.sol) - BigInt(W.deposit) - BigInt(W.record) - BigInt(W.passing) - 3_000_000n;
    return x > 0n ? x : 0n;
  };
  const quote = (a) => (side === 'buy' ? quoteBuy(M, a) : quoteSell(M, a));

  // ---- drawing ----
  const WORDS = {
    moving: 'This coin just bonded. Its pool opens in a moment and trading goes on here by itself.',
    else: 'This older coin trades on Raydium, not in pump.fun’s own pool. It cannot be traded on this page.',
    pair: 'This coin trades against another coin, not SOL. It cannot be traded on this page yet.',
    none: 'No pump.fun market found for this coin.',
    off: 'Trading on this page is switched off right now.',
    lost: 'Solana does not answer right now. Trying again by itself.',
  };
  let quickFor = '';
  const drawQuick = () => {
    const key = side + !!W;
    if (quickFor === key) return;
    quickFor = key;
    const put = (v) => {
      all = false;
      if (!busy) say.replaceChildren();
      input.value = v;
      draw();
    };
    quick.replaceChildren(
      ...(side === 'buy'
        ? ['0.1', '0.25', '0.5', '1'].map((v) =>
            el('button', { type: 'button', text: v, onclick: () => put(v), 'aria-label': v + ' SOL' }),
          )
        : [25, 50, 75, 100].map((p) =>
            el('button', {
              type: 'button',
              text: p === 100 ? 'All' : p + '%',
              onclick: () => {
                if (!W?.tokens) return ask();
                const whole = 10n ** BigInt(M.decimals);
                let t = (BigInt(W.tokens) * BigInt(p)) / 100n;
                if (t > 1000n * whole) t -= t % whole;
                put(plainNumber(t, M.decimals));
                all = p === 100 && t > 0n;
                draw();
              },
            }),
          )),
    );
  };
  function draw(fresh) {
    if (dead) return;
    const state = !M ? (fail > 2 ? 'lost' : 'wait') : M.on === false ? 'off' : M.stage,
      ready = state === 'curve' || state === 'pool';
    tabs.forEach((t) => {
      const on = t.dataset.s === side;
      t.setAttribute('aria-selected', on);
      t.tabIndex = on ? 0 : -1;
    });
    root.dataset.side = side;
    form.hidden = !ready && state !== 'wait';
    note.hidden = ready || state === 'wait';
    tabs[0].parentNode.hidden = !note.hidden;
    if (!note.hidden && note.dataset.k !== state) {
      note.dataset.k = state;
      note.replaceChildren(
        WORDS[state] || WORDS.lost,
        ' ',
        ...(state === 'lost' ? [] : [pumpLink('Open it on pump.fun', 'tp-link')]),
      );
    }
    if (form.hidden) {
      who.textContent = '';
      return;
    }
    const buy = side === 'buy';
    label.textContent = buy ? 'You pay' : 'You sell';
    unit.textContent = buy ? 'SOL' : tick();
    gotUnit.textContent = buy ? tick() : 'SOL';
    drawQuick();
    have.replaceChildren(
      ...(W?.sol == null
        ? []
        : buy
          ? [`You have ${sol(BigInt(W.sol))} SOL`]
          : [`You have ${num(float(BigInt(W.tokens), M?.decimals ?? 6))} ${tick()}`]),
    );
    slipPick.querySelectorAll('button').forEach((b) => b.setAttribute('aria-pressed', +b.dataset.v === slip));
    if (!SLIPS.includes(slip) && document.activeElement !== own) own.value = slip / 100;
    const a = ready ? amount() : null,
      q = a ? quote(a) : null,
      d = M?.decimals ?? 6,
      ok = q && q.get > 0n;
    got.textContent = ok ? (buy ? num(float(q.get, d)) : sol(q.get)) : '0';
    root.classList.toggle('tp-zero', !ok);
    const inSol = ready ? float(M.q) / float(M.b, d) : 0,
      usd =
        C.price && inSol ? (buy ? float(q?.get ?? 0n, d) * C.price : (float(q?.get ?? 0n) * C.price) / inSol) : null;
    gotUsd.textContent = ok && usd ? 'worth ' + money(usd) : '';
    R.least.v.textContent = ok
      ? buy
        ? `${num(float(least(q.get, slip), d))} ${tick()}`
        : `${sol(least(q.get, slip))} SOL`
      : `${slip / 100}% less`;
    R.move.v.textContent = !ok ? '–' : Math.abs(q.move) < 0.05 ? 'under 0.1%' : pct(q.move);
    const heavy = ok && Math.abs(q.move) >= 10;
    R.move.line.classList.toggle('warn', heavy);
    const f = M?.fees,
      part = (v) => (f ? `${+(Number(v) / 100).toFixed(2)}%` : '–');
    R.pump.v.textContent = f ? part(f.pump + f.lp) + (ok ? ` · ${sol(q.fees.pump + q.fees.lp)} SOL` : '') : '–';
    R.creator.v.textContent = f ? part(f.creator) + (ok ? ` · ${sol(q.fees.creator)} SOL` : '') : '–';
    const extra = W?.sol != null ? BigInt(W.record) + (buy ? BigInt(W.deposit) : 0n) : 0n;
    R.net.v.textContent = extra ? `about ${sol(extra + 15_000n)} SOL, once` : 'about 0.00002 SOL';
    R.net.line.title = extra
      ? 'Solana asks for a small deposit the first time you hold this coin or trade here. After that it is about 0.00002 SOL.'
      : 'What Solana itself charges. Goes up a little when it is busy.';
    const wrapped = ok && state === 'pool' && W?.wrapped ? BigInt(W.wrapped) : 0n,
      unwraps = wrapped >= 1_000_000n;
    hint.hidden = !(heavy || q?.dry || unwraps || (ok && q.bonds));
    hint.textContent =
      ok && q.dry
        ? `There is only ${sol(M.realQ)} SOL in this market right now, too little to pay that out. Sell a smaller part.`
        : ok && q.bonds
          ? q.tooBig
            ? 'That is more than the curve has left. Take a little less.'
            : `This buy fills the curve. The coin bonds with it.${heavy ? ` You alone move the price by ${pct(q.move)}.` : ''}`
          : heavy
            ? `You alone move the price by ${pct(q.move)}. A smaller trade costs you less.`
            : unwraps
              ? `The ${sol(wrapped)} wrapped SOL in your wallet turns into normal SOL with this trade.`
              : '';
    hint.classList.toggle('warn', heavy);
    let text = `${buy ? 'Buy' : 'Sell'} ${tick()}`,
      can = true;
    if (busy) {
      text = busy;
      can = false;
    } else if (!ready) {
      text = 'Loading the market';
      can = false;
    } else if (!wallet) text = 'Connect wallet';
    else if (!a) {
      text = 'Type an amount';
      can = false;
    } else if (!ok || q.tooBig || q.dry) {
      text = q?.tooBig ? 'Too much for the curve' : q?.dry ? 'Not enough SOL in the market' : 'Too small';
      can = false;
    } else if (W && buy && BigInt(W.sol) < a + BigInt(W.deposit) + BigInt(W.record) + BigInt(W.passing) + 10_000n) {
      text = 'Not enough SOL';
      can = false;
    } else if (W && !buy && BigInt(W.tokens) < a) {
      text = 'More than you have';
      can = false;
    }
    if (button.textContent !== text) button.textContent = text;
    button.disabled = !can;
    who.replaceChildren(
      ...(wallet
        ? [
            `${wallet.name} ${wallet.address.slice(0, 4)}…${wallet.address.slice(-4)} `,
            el('button', {
              type: 'button',
              class: 'tp-change',
              text: 'disconnect',
              onclick: () => current()?.disconnect(),
            }),
          ]
        : ['This page checks every trade before your wallet opens.']),
    );
    if (fresh) button.dataset.side = side;
  }

  // ---- data ----
  const load = async () => {
    try {
      const m = await api(`/trade/${C.mint}/market`);
      if (dead) return;
      const was = M?.stage;
      M = m.on === false ? m : counted(m);
      fail = 0;
      loadedAt = performance.now();
      if (was && was !== M.stage && wallet) await money4();
    } catch {
      if (++fail > 2 && M && performance.now() - loadedAt > 20e3) M = null; // no old prices shown as new
    }
    draw();
  };
  const money4 = async () => {
    const a = wallet?.address;
    if (!a) {
      W = null;
      return;
    }
    try {
      const w = await api(`/trade/${C.mint}/wallet`, { address: a });
      if (wallet?.address === a) W = w;
    } catch {
      /* next time */
    }
  };
  const loop = async () => {
    clearTimeout(timer);
    if (dead) return;
    if (!document.hidden && seen) await load();
    if (!dead && M?.on !== false)
      timer = setTimeout(
        loop,
        M?.stage === 'moving' ? 2000 : ['else', 'pair', 'none'].includes(M?.stage) ? 60e3 : 3000,
      );
  };
  const ask = async () => {
    try {
      await connect();
    } catch (e) {
      if (!e.refused || !/No wallet chosen/.test(e.message)) tell(e.message, !e.refused);
    }
  };
  const tell = (text, bad, sig) =>
    say.replaceChildren(
      el('p', { class: bad ? 'bad' : '', text }),
      ...(sig ? [outLink('https://solscan.io/tx/' + sig, 'See it on Solana', 'tp-link', { known: 'Solscan' })] : []),
    );
  const step = (t) => {
    busy = t;
    draw();
  };

  // ---- the trade ----
  async function go() {
    if (busy) return;
    if (!wallet) return ask();
    const a = amount();
    if (!a || !M?.q || button.disabled) return;
    const s = side,
      q = quote(a),
      low = least(q.get, slip),
      me = wallet,
      name = tick(),
      d = M.decimals,
      buy = s === 'buy',
      show = (v, b) => (b ? `${num(float(v, d))} ${name}` : `${sol(v)} SOL`);
    if (low < 1n) return;
    say.replaceChildren();
    let sig;
    try {
      step('Trying it on Solana');
      const b = await api(`/trade/${C.mint}/build`, {
          side: s,
          address: me.address,
          amount: String(a),
          least: String(low),
        }),
        raw = bytesOf(b.tx);
      await check(raw, { address: me.address, mint: C.mint, tokenProgram: M.token, side: s, amount: a, least: low });
      step('Say yes in your wallet');
      const signed = await me.signTransaction(raw);
      step('Waiting for Solana');
      ({ sig } = await api('/trade/send', { id: b.id, tx: textOf(signed) }));
      let r;
      for (let i = 0; i < 80; i++) {
        await new Promise((x) => setTimeout(x, i < 6 ? 900 : 2000));
        try {
          r = await api('/trade/sent/' + sig);
        } catch (e) {
          if (e.status === 404) throw e;
          continue;
        }
        if (r.state !== 'waiting' && (r.state !== 'landed' || r.got || i > 12)) break;
      }
      if (r?.state === 'landed') {
        const g = r.got,
          t = g ? BigInt(g.tokens) : q.get;
        tell(
          buy
            ? `Done. You got ${show(g ? t : q.get, true)}${g ? '' : ' or close to it'}.`
            : `Done. You sold ${show(a, true)} for ${g ? show(BigInt(g.sol), false) : 'about ' + show(q.get, false)}.`,
          false,
          sig,
        );
        input.value = '';
        all = false;
        box.dispatchEvent(new CustomEvent('traded', { bubbles: true, detail: { side: s, sig } }));
      } else
        tell(
          r?.why || 'We could not find out what happened. Look at the trade on Solana before you try again.',
          true,
          sig,
        );
    } catch (e) {
      tell(
        e.plain || e.status
          ? e.message
          : sig
            ? 'We lost the connection. Look at the trade on Solana before you try again.'
            : 'That did not work. Nothing was traded.',
        !e.refused,
        sig,
      );
      if (!e.plain && !e.status) console.error(e);
    }
    busy = false;
    await Promise.all([money4(), load()]);
    draw();
  }

  // ---- life ----
  const off = onChange(async (w) => {
    wallet = w;
    W = null;
    draw();
    if (w) {
      await money4();
      draw();
    }
  });
  const onCoin = (e) => {
      C = e.detail;
      if (stageSeen !== C.stage) {
        stageSeen = C.stage;
        loop();
      }
    },
    onSide = (e) => {
      if (e.detail === 'buy' || e.detail === 'sell') turn(e.detail);
    };
  box.addEventListener('coin', onCoin);
  box.addEventListener('side', onSide);
  const eye = new IntersectionObserver((l) => {
    const v = l.at(-1).isIntersecting;
    if (v && !seen) {
      seen = v;
      loop();
    }
    seen = v;
  });
  eye.observe(box);
  const back = () => {
    if (!document.hidden) loop();
  };
  document.addEventListener('visibilitychange', back);
  draw(true);
  loop();
  if (wallet) money4().then(() => draw());
  return {
    update: (c) => {
      box.dispatchEvent(new CustomEvent('coin', { detail: c }));
    },
    side: turn,
    stop: () => {
      dead = true;
      clearTimeout(timer);
      off();
      eye.disconnect();
      document.removeEventListener('visibilitychange', back);
      box.removeEventListener('coin', onCoin);
      box.removeEventListener('side', onSide);
      box.replaceChildren();
    },
  };
}
