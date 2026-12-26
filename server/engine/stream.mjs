// Listens to pump.fun and PumpSwap on Solana. One source at a time (it is a lot of data); the next one takes over when it goes silent.
import WebSocket from 'ws';
import { AMM, PUMP } from './pump.mjs';

export function createStream(urls, { onTx, accounts = [], onAccount, late = () => 0, onGap = () => {}, log }) {
  const src = urls.map((url, i) => ({
    url,
    i,
    ws: null,
    last: 0,
    fails: 0,
    retry: 0,
    first: 0,
    slot: 0,
    bad: 0,
    wire: 0,
    plain: 0,
    n: 0,
  }));
  const seen = new Set();
  let old = new Set(),
    main = 0,
    dead = false,
    failedTx = 0,
    switched = Date.now(),
    slowAt = 0,
    slow = false,
    calm = 0;
  const open = (s) => {
    if (s.ws || dead || Date.now() < s.retry) return;
    const ws = (s.ws = new WebSocket(s.url, { perMessageDeflate: true, handshakeTimeout: 10e3, maxPayload: 5e6 }));
    s.last = Date.now();
    s.opened = Date.now();
    s.first = 0;
    s.slot = 0;
    let bytes = 0;
    ws.on(
      'open',
      () =>
        [PUMP, AMM].forEach((p, i) =>
          ws.send(
            JSON.stringify({
              jsonrpc: '2.0',
              id: i + 1,
              method: 'logsSubscribe',
              params: [{ mentions: [p] }, { commitment: 'confirmed' }],
            }),
          ),
        ) ||
        accounts.forEach((k, i) =>
          ws.send(
            JSON.stringify({
              jsonrpc: '2.0',
              id: 100 + i,
              method: 'accountSubscribe',
              params: [k, { encoding: 'base64', commitment: 'confirmed' }],
            }),
          ),
        ),
    );
    const acc = new Map();
    ws.on('message', (d) => {
      s.plain += d.length;
      const b = ws._socket?.bytesRead || 0;
      s.wire += b - bytes;
      bytes = b;
      let m;
      try {
        m = JSON.parse(d);
      } catch {
        return;
      }
      if (m.id >= 100) {
        if (m.result) acc.set(m.result, accounts[m.id - 100]);
        return;
      }
      if (m.method === 'accountNotification') {
        const k = acc.get(m.params.subscription),
          d = m.params.result?.value?.data?.[0];
        if (k && d) onAccount(k, Buffer.from(d, 'base64'));
        return;
      }
      if (m.error) {
        log('stream refused', new URL(s.url).host, m.error.message);
        return ws.terminate();
      }
      const v = m.params?.result?.value;
      if (!v) return;
      s.last = Date.now();
      if (!s.first && s.i === main) onGap(0);
      s.first ||= s.last;
      s.slot = Math.max(s.slot, m.params.result.context.slot);
      s.n++;
      s.fails = 0;
      if (slow && s.i !== main) return; // only comparing: old and new trades must not get mixed
      if (v.err) {
        failedTx++;
        return;
      }
      if (seen.has(v.signature) || old.has(v.signature)) return;
      seen.add(v.signature);
      if (seen.size > 30000) {
        old = new Set(seen);
        seen.clear();
      }
      onTx(v.signature, v.logs, m.params.result.context.slot);
    });
    const gone = (why) => {
      if (s.ws !== ws) return;
      s.ws = null;
      s.fails++;
      s.retry = Date.now() + Math.min(60e3, 1000 * 2 ** Math.min(s.fails, 6));
      ws.removeAllListeners();
      ws.on('error', () => {});
      ws.terminate();
      if (!dead) log('stream closed', new URL(s.url).host, why || '');
    };
    ws.on('close', (c) => gone(c));
    ws.on('error', (e) => gone(e.message));
    s.close = gone;
  };
  const watch = () => {
    const m = src[main];
    open(m);
    const quiet = Date.now() - m.last;
    if (m.ws && quiet > 15e3) m.close('silent');
    // Not silent, but further and further behind (happens when the server lets only a trickle through): for 3 s more than 12 s late.
    // Then the next source has to show that it is really ahead (10 blocks), and takes over; the slow one is closed at once.
    const lag = late();
    if (m.ws && m.first && Date.now() - m.first > 3000 && quiet < 4000 && lag > 12e3 && Date.now() > calm)
      slowAt ||= Date.now();
    else slowAt = 0;
    slow = slowAt > 0 && Date.now() - slowAt > 3000;
    if (slow) {
      const go = () => {
        m.bad = Date.now() + 18e5;
        slow = false;
        slowAt = 0;
        m.close('too slow, ' + Math.round(lag / 1000) + ' s behind');
        onGap(lag);
      };
      for (const s of src)
        if (s !== m) {
          open(s);
          if (s.ws && s.first && Date.now() - s.first > 1500) {
            if (s.slot > m.slot + 10) {
              main = s.i;
              switched = Date.now();
              log('stream now from', new URL(s.url).host);
              go();
            } else {
              calm = Date.now() + 6e4;
              slow = false;
              slowAt = 0;
            }
            break;
          }
        }
      if (slow && Date.now() - slowAt > 15e3) go(); // no other one there: start this one anew
      return;
    }
    // silent for 4 s: bring in the next one, both may run for a moment, doubles are thrown away
    if (!m.ws || quiet > 4000)
      for (const s of src)
        if (s !== m) {
          open(s);
          if (s.ws && s.n && Date.now() - s.last < 2000 && (!m.ws || quiet > 4000)) {
            log('stream now from', new URL(s.url).host);
            main = s.i;
            switched = Date.now();
            onGap(0);
            break;
          }
        }
    // back to the first one (it packs its data) when the reserve has run for five minutes (half an hour when the first one was too slow)
    if (main !== 0 && Date.now() - switched > 3e5 && Date.now() > src[0].bad) {
      open(src[0]);
      if (src[0].ws && Date.now() - src[0].last < 1000 && src[0].n && Date.now() - src[0].opened > 3000) {
        main = 0;
        switched = Date.now();
        log('stream back to', new URL(src[0].url).host);
      }
    }
    for (const s of src)
      if (
        s.i !== main &&
        s.ws &&
        Date.now() - src[main].last < 1500 &&
        Date.now() - switched > 5000 &&
        !(s.i === 0 && Date.now() - switched > 3e5 && Date.now() > s.bad)
      ) {
        const w = s.ws;
        s.ws = null;
        w.removeAllListeners();
        w.on('error', () => {});
        w.close();
      }
  };
  watch();
  const t = setInterval(watch, 500);
  return {
    stats: () => ({
      from: new URL(src[main].url).host,
      wire: src.reduce((a, s) => a + s.wire, 0),
      plain: src.reduce((a, s) => a + s.plain, 0),
      messages: src.reduce((a, s) => a + s.n, 0),
      failedTx,
      silentMs: Date.now() - src[main].last,
    }),
    stop: () => {
      dead = true;
      clearInterval(t);
      for (const s of src) s.ws?.terminate();
    },
  };
}
