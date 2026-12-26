# How the numbers are made

Everything is read from the chains themselves: on Solana the log lines of pump.fun and PumpSwap, live, on the other chains the events of the launchpad Flap and of the pools its coins move to. No other screener is asked, ever. Coins of other launchpads are not here.

## Solana

- **Price:** what is in the curve or the pool after the last trade, times the price of SOL. That price is the middle one of three big SOL/USDC pools, straight from the chain.
- **Market value:** price times the coins that exist now. Burned coins are gone from it.
- **Way to the bond:** how many of its coins the curve has sold. "To go" is what the curve itself still asks for the rest, without pump.fun's fee.
- **Traders:** different wallets in the same trades and minutes as the volume.
- **Several pools of one coin** are added up. The price comes from the one with the most money. A pool made by a stranger only counts if its price is close to the real one.
- **Coins traded against another coin** that can't be priced for sure have no market value and are in no list.
- **Coins that look nearly full with a few dollars inside** (pump.fun's own "Mayhem" bot can empty a curve) stay out of the race: it takes $100 of real money in the curve, and a value that fits the progress.
- **"Paper" coins** stay out of the top and hot lists: a market value over $1M with almost nothing traded or almost no money in the pools. Their page still works.

## The other chains

Flap uses the same contract on BNB Chain, Base, Robinhood Chain, X Layer and Monad. We read its events and do the sums of its curve ourselves. Dollar prices of BNB, ETH, OKB and MON come from two sources that have to agree within 3 %, or the price is unknown. `node tools/chains-test.mjs live` compares our answers with the contracts.

## Burned and locked

- **Burned:** the coins a normal pump.fun coin starts with, minus the coins that exist now. For unusual coins nothing is said.
- **Locked:** every lock of the coin at Streamflow and Jupiter Lock, read from their accounts on Solana, at its state right now. Locks elsewhere are not seen.
- **The page of locked supply** goes through the coins one after the other. After a fresh start that takes about an hour, and the page says how many it has checked. Only what is still closed at this moment counts.
- A lock says nothing about whether a coin is good.

## X-ray

- **First buyers:** the first 30 wallets that bought, in the order of their transactions. For coins we saw from birth we watched them ourselves; for older Solana coins we read the first 400 transactions from the chain, so the list can be shorter, and the page says so.
- **Bought** counts until a wallet sells for the first time, as a share of all coins that were made.
- **Together** is the most these wallets held at one moment, not the sum of all they ever bought.
- **Left** means the wallet no longer holds the coins. It may have sold them or passed them on.
- On the other chains, coins made before we started to watch have no list.

## Unknown is unknown

After a fresh start the sums over an hour or a day are a dash until we watched that long. If a source goes silent, another one takes over; if all are late, the page says so and nothing is shown as live.

## Weak spots

- Trades on Raydium, Meteora or Orca are not seen, so coins that mostly trade there have too little volume here, or no price.
- While the server restarts, a few seconds of trades can be missing from the volume. Prices are right again with the next trade.
- For a coin nobody watched before, the chart of the last day is made of about 80 single moments with today's SOL price. Fine for the shape, not exact to the percent.
- Somebody with many wallets and real money can still push a coin up in the hot list. It costs them real fees.
- Coins a creator sends to another wallet are not seen as sold.
- Search by name only finds coins we have seen. An address always works.
- The free public chain servers can say no at busy times. Then holders and locks arrive a bit later.
