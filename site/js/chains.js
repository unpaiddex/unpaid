// The chains we show: names, small signs (drawn by us, simplified), and where to look things up. Solana first.
const S = 'http://www.w3.org/2000/svg';
export const CHAINS = {
  sol: {
    name: 'Solana',
    short: 'Solana',
    at: 'pump.fun',
    bg: '#1E2221',
    art: '<g fill="#14F195"><path d="M5.3 4.2h7L10.7 6H3.7z"/><path fill="#5FA8E8" d="M3.7 7.1h7l1.6 1.8h-7z"/><path fill="#9945FF" d="M5.3 10h7l-1.6 1.8h-7z"/></g>',
    scan: 'https://solscan.io',
    site: 'Solscan',
  },
  bnb: {
    name: 'BNB Chain',
    short: 'BNB',
    at: 'Flap',
    flap: 'bnb',
    bg: '#F0B90B',
    art: '<path fill="#fff" d="M8 3.1 11.3 6.4 10 7.7 8 5.7 6 7.7 4.7 6.4zM8 12.9 4.7 9.6 6 8.3l2 2 2-2 1.3 1.3zM8 6.7 9.3 8 8 9.3 6.7 8zM4 6.7 5.3 8 4 9.3 2.7 8zM12 6.7 13.3 8 12 9.3 10.7 8z"/>',
    scan: 'https://bscscan.com',
    site: 'BscScan',
  },
  base: {
    name: 'Base',
    short: 'Base',
    at: 'Flap',
    flap: 'base',
    bg: '#0052FF',
    art: '<path fill="#fff" d="M8 12.4A4.4 4.4 0 1 0 3.62 7.6h5.8v.8h-5.8A4.4 4.4 0 0 0 8 12.4z"/>',
    scan: 'https://basescan.org',
    site: 'BaseScan',
  },
  robinhood: {
    name: 'Robinhood Chain',
    short: 'Robinhood',
    at: 'Flap',
    flap: 'robinhood',
    bg: '#CCFF00',
    art: '<path fill="#0B0D00" d="M4.9 12.9c.2-3.6 1.4-6.6 4.2-8.7l-1 .2C9.3 3.5 10.8 3.1 12.3 3.2c.1 1.7-.2 3.1-1 4.3l-1.7.2 1 .600c-.8.9-1.8 1.4-3.1 1.6l-.7 0c-.4.9-.7 1.9-.8 3z"/>',
    scan: 'https://robinhoodchain.blockscout.com',
    site: 'Blockscout',
  },
  xlayer: {
    name: 'X Layer',
    short: 'X Layer',
    at: 'Flap',
    flap: 'xlayer',
    bg: '#F3F5F4',
    art: '<path fill="#000" d="M4.1 4.1h2.6v2.6H4.1zM9.3 4.1h2.6v2.6H9.3zM6.7 6.7h2.6v2.6H6.7zM4.1 9.3h2.6v2.6H4.1zM9.3 9.3h2.6v2.6H9.3z"/>',
    scan: 'https://www.oklink.com/xlayer',
    site: 'OKLink',
  },
  monad: {
    name: 'Monad',
    short: 'Monad',
    at: 'Flap',
    flap: 'monad',
    bg: '#836EF9',
    art: '<rect x="5" y="5" width="6" height="6" rx="2" transform="rotate(60 8 8)" fill="none" stroke="#fff" stroke-width="1.9"/>',
    scan: 'https://monadscan.com',
    site: 'Monadscan',
  },
};
export const chainOf = (c) => CHAINS[c?.chain] || CHAINS.sol,
  isSol = (c) => !c?.chain || c.chain === 'sol';
export const chainSign = (id, size = 16, cls = 'chain') => {
  const k = CHAINS[id],
    n = document.createElementNS(S, 'svg');
  n.setAttribute('viewBox', '0 0 16 16');
  n.setAttribute('width', size);
  n.setAttribute('height', size);
  n.setAttribute('class', cls);
  n.setAttribute('aria-hidden', 'true');
  n.innerHTML = `<circle cx="8" cy="8" r="8" fill="${k.bg}"/>${k.art}`;
  return n;
};
/** The small sign on a coin's picture. Solana coins carry none: most coins are from there. */
export const mark = (c) => {
  if (isSol(c) || !CHAINS[c.chain]) return null;
  const n = chainSign(c.chain, 16, 'cm');
  n.setAttribute('role', 'img');
  n.removeAttribute('aria-hidden');
  n.setAttribute('aria-label', 'on ' + CHAINS[c.chain].name);
  return n;
};
/** Where a wallet can be looked up, and where a coin of another chain is traded. */
export const wallet = (c, w) => `${chainOf(c).scan}/${isSol(c) ? 'account' : 'address'}/${w}`,
  trades = (c) => `https://flap.sh/${chainOf(c).flap}/${c.mint}`;
// 0x addresses are written in small and big letters, we always use small ones
export const COIN = /^(0x[0-9a-f]{40}|[1-9A-HJ-NP-Za-km-z]{32,44})$/,
  plain = (m) => (/^0x[0-9a-f]{40}$/i.test(m) ? m.toLowerCase() : m);
