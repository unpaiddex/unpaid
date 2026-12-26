<p align="center">
  <a href="https://unpaiddex.fun"><img src="docs/img/race.png" alt="The race to the bond on unpaiddex.fun" width="100%"></a>
</p>

# unpaid

**Every coin that bonds gets its own dex. Free.**

unpaid is a live memecoin screener and launchpad. It watches new coins on six chains, and the moment one bonds, its own dex page opens by itself: live chart, trades, holders, locks. Nobody has to apply and nobody has to pay for it.

[**unpaiddex.fun**](https://unpaiddex.fun) · [X](https://x.com/unpaiddex) · [Check us yourself](docs/VERIFY.md) · [How the numbers are made](docs/NUMBERS.md) · [Architecture](docs/ARCHITECTURE.md)

## Why this is public

Screeners ask you to trust their numbers. We would rather have you check them.

- **Read it.** This is the code that runs the site: the server, every page, the tests.
- **Compare it.** `npm run verify:site` downloads the files of the live website and compares them byte by byte with this repository.
- **Recount it.** `npm run verify:dev` reads what the dev wallet bought, locked and burned straight from Solana. It does not ask our server.
- **Run it.** Start your own copy. It reads the chains itself and needs nothing from us.

[docs/VERIFY.md](docs/VERIFY.md) goes through all of it, and says what can **not** be proven from the outside.

## What it does

|                     |                                                                                                                          |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------ |
| **The race**        | The front page. Coins closest to their bond run live towards the line. Follow one with a tap.                            |
| **A dex per coin**  | Opens when the coin bonds. Chart from one second to one day, trades, holders, what is locked and burned.                 |
| **X-ray**           | The first 30 buyers of a coin: what they bought, who is still in and who left.                                           |
| **Locked supply**   | [Which coins have supply locked](https://unpaiddex.fun/locked), how much of it the creator locked, and the day it opens. |
| **Alerts**          | A message from your browser when a coin you follow bonds, also when the page is closed. No account.                      |
| **Six chains**      | Solana (pump.fun), and coins of the launchpad Flap on BNB Chain, Base, Robinhood Chain, X Layer and Monad.               |
| **Buy and sell**    | On Solana, straight with pump.fun's own programs. We add no fee and never see a key. Your page checks every trade first. |
| **Launch a coin**   | Your own wallet makes it on pump.fun. Its page here is there from the first second. We take nothing.                     |
| **Dex paid**        | Before the bond, $10 opens the dex early. It is always marked as paid and never moves a coin up in any list.             |
| **Charts to embed** | One line of code puts a live chart on any website.                                                                       |

## Run your own

You need [Node.js](https://nodejs.org) 22.13 or newer. No build step, no API key, no database server.

```sh
git clone https://github.com/unpaiddex/unpaid.git
cd unpaid
npm ci
npm start
```

Open <http://localhost:4940>. The first coins appear within seconds. Sums over an hour or a day show a dash until your copy has watched that long.

`settings.json` is empty on purpose: no coin, no wallet, nothing for sale. The free public chain servers are good for one small site. For a bigger one, put your own RPC address first in the list.

> Listening to Solana is a lot of data: 50 to 140 GB a day, depending on the source. Don't leave it running on a phone plan.

## Tests

```sh
npm test              # everything that needs no network, under a minute
npm run test:chain    # also trades and launches against the real Solana, tried out only, nothing is ever sent
npm run test:attack   # plays the bad guy against a server on your computer: forged signatures, hostile texts, poisoned pictures
```

The tests use real recorded chain data and sums done by hand, and they try to cheat: fake payments, payments for another coin, the same payment twice.

## What it does not do

- It does not tell you whether a coin is good. A dex page, a lock or "dex paid" says nothing about that.
- It never asks for a private key or a seed phrase. If a page that looks like ours does, it is not ours.
- It invents nothing. A number we don't know is a dash.

## Status

The project is young: the first version went online on 26 December 2026. The code was written before this repository was made, so the history starts with one big commit. What changed since is in the [changelog](CHANGELOG.md), and the known weak spots are [written down](docs/NUMBERS.md#weak-spots).

Found a mistake in a number? [Tell us](https://github.com/unpaiddex/unpaid/issues/new/choose). Found a security hole? Please [read this first](SECURITY.md).

## License

[AGPL-3.0](LICENSE). Use it, change it, run it. If you run a changed version for other people, you have to publish your changes too. The name "unpaid" and the logo are not part of the license.

Charts by [Lightweight Charts™](https://github.com/tradingview/lightweight-charts) from TradingView (Apache 2.0). Font: [Mona Sans](https://github.com/github/mona-sans) (OFL).
