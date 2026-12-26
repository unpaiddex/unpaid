// Which addresses are coins: Solana's, or 0x and 40 signs on the other chains (always kept in small letters).
export const SOL = /^[1-9A-HJ-NP-Za-km-z]{32,44}$/,
  EVM = /^0x[0-9a-f]{40}$/;
export const isCoin = (m) => typeof m === 'string' && (SOL.test(m) || EVM.test(m)),
  isEvm = (m) => EVM.test(m);
export const plain = (m) => (typeof m === 'string' && /^0x[0-9a-fA-F]{40}$/i.test(m) ? m.toLowerCase() : m);
