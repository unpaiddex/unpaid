# API

The pages use a small JSON API. You may use it too, for small things. There is no promise that it stays the same, and there is a limit per visitor (most answers 240 a minute, some fewer). For anything bigger, [run your own copy](../README.md#run-your-own).

| Address                                     | Answer                                                                               |
| ------------------------------------------- | ------------------------------------------------------------------------------------ |
| `GET /api/status`                           | Is the data live, how far behind, how many coins, per chain                          |
| `GET /api/board?list=&sort=&limit=&chain=`  | Lists of coins: `climbing`, `open`, `new`, `hot`, `top`, `home` (launched here)      |
| `GET /api/search?q=`                        | By address, ticker or name                                                           |
| `GET /api/coin/:address`                    | One coin                                                                             |
| `GET /api/coin/:address/candles?tf=&limit=` | `[time, open, high, low, close, usd]`, old to new. `tf`: `1s 15s 1m 5m 15m 1h 4h 1d` |
| `GET /api/coin/:address/trades?limit=`      | Last trades, newest first                                                            |
| `GET /api/coin/:address/holders`            | Biggest holders (Solana)                                                             |
| `GET /api/coin/:address/locks`              | Burned and locked                                                                    |
| `GET /api/paid`                             | Coins that are "dex paid"                                                            |
| `GET /api/live`                             | Live stream (server-sent events): `tick`, `open` (a coin bonded), `status`           |
| `GET /api/coin/:address/live`               | Live stream of one coin: `trade`, `coin`, `status`                                   |

Money is in US dollars, times are in milliseconds (candles: seconds), changes in percent. **Unknown is `null`.**

An error is `{ "error": "..." }` with a fitting status. The API can only be read from our own pages in a browser; programs can ask it directly.

To put a chart on a website, use [unpaiddex.fun/widget](https://unpaiddex.fun/widget).
